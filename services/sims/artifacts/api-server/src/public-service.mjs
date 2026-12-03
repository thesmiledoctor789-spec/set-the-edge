/**
 * Public result process. NO imports from admin/model code or @workspace/sims-db.
 * Sole DB access is a dedicated restricted login, verified before any read.
 */
import pg from "pg";
import http from "node:http";
import net from "node:net";
import { mkdir, chmod, unlink, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { mediaResponse } from "./public-media.mjs";

let pool;
let pending;
let cache;
let failureUntil = 0;
const TTL = 60_000;
const MAX_ROWS = 1200;
const visits = new Map();
const clients = new Map();
const salt = String(Math.random()); // ephemeral abuse key, never logged/persisted
let globalWindow = { at: 0, count: 0 };

function connection() {
  if (pool) return pool;
  const url = process.env.PUBLIC_DATABASE_URL;
  const password = process.env.PUBLIC_READER_PASSWORD;
  if (!url && !(password && process.env.PUBLIC_DB_HOST && process.env.PUBLIC_DB_NAME)) {
    throw new Error("Public reader connection is not configured");
  }
  const login = url ? {connectionString: url} : {
    host: process.env.PUBLIC_DB_HOST, port: Number(process.env.PUBLIC_DB_PORT || 5432),
    database: process.env.PUBLIC_DB_NAME, user: "ledger_public_reader", password,
    ssl: process.env.PUBLIC_DB_SSL === "true" ? {rejectUnauthorized: true} : undefined,
  };
  pool = new pg.Pool({ ...login, max: 2, min: 0,
    idleTimeoutMillis: 10000, connectionTimeoutMillis: 2000, statement_timeout: 1500,
    application_name: "sunday-ledger-public" });
  pool.on("error", () => { cache = undefined; }); // never log connection material
  return pool;
}

export async function published() {
  if (Date.now() < failureUntil) throw new Error("Public reader temporarily unavailable");
  if (pending) return pending;
  pending = (async () => {
    const client = await connection().connect();
    try {
      const { rows: [role] } = await client.query(
        "SELECT current_user AS name, rolsuper, rolcreaterole, rolcreatedb, rolinherit, " +
        "has_schema_privilege(current_user,'public','CREATE') AS can_create " +
        "FROM pg_roles WHERE rolname=current_user");
      if (role.name !== "ledger_public_reader" || role.rolsuper || role.rolcreaterole ||
          role.rolcreatedb || role.rolinherit || role.can_create) throw new Error("Not a restricted public login");
      const { rows: forbidden } = await client.query(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace " +
        "WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND (" +
        "(c.relname<>'ledger_public_versions' AND has_table_privilege(current_user,c.oid,'SELECT')) " +
        "OR has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES'))");
      if (forbidden.length) throw new Error("Public role has excessive privileges");
      // An appended grading/publication revision invalidates data immediately.
      // Never serve a time-only cached Record after recap generation.
      const { rows: [revision] } = await client.query("SELECT max(id)::text AS id FROM ledger_public_versions");
      if (cache && cache.revision === revision.id) return cache.value;
      const result = await client.query(
        "SELECT payload FROM (SELECT DISTINCT ON (game_id) game_id,payload,id " +
        "FROM ledger_public_versions ORDER BY game_id,id DESC) latest ORDER BY game_id LIMIT $1",
        [MAX_ROWS]);
      const value = { games: result.rows.map(r => r.payload).filter(p => p.tier !== "Retro") };
      cache = { at: Date.now(), revision: revision.id, value };
      return value;
    } finally { client.release(); }
  })();
  try { return await pending; }
  catch (error) { failureUntil = Date.now()+TTL; throw error; }
  finally { pending = undefined; }
}

export function permit(address = "unknown") {
  const now = Date.now();
  if (now-globalWindow.at >= 60_000) globalWindow = { at: now, count: 0 };
  if (++globalWindow.count > 6000) return false;
  const key = createHash("sha256").update(salt+address).digest("hex");
  if (clients.size >= 10000) {
    for (const [key, value] of clients) if (now-value.at > 60_000) clients.delete(key);
    if (clients.size >= 10000 && !clients.has(key)) return false;
  }
  let value = clients.get(key);
  if (!value || now-value.at >= 60_000) value = { at: now, count: 0 };
  clients.set(key, value);
  return ++value.count <= 120;
}

export function countPage(url) {
  const clean = url.replace(/^\/ledger/, "").replace(/\/$/, "") || "/";
  if (!/^\/(?:|last-week|props|record|about|game\/[A-Za-z0-9_-]{1,80})$/.test(clean)) return;
  const day = new Date().toISOString().slice(0, 10);
  const key = day+"|"+clean;
  if (!visits.has(key) && visits.size >= 2000) return;
  visits.set(key, Math.min((visits.get(key)||0)+1, 100_000_000));
}

export async function telemetrySocket() {
  const dir = "/tmp/sunday-ledger-telemetry";
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const sock = path.join(dir, "views.sock");
  await unlink(sock).catch(() => {});
  const server = net.createServer(socket => {
    socket.setTimeout(2000, () => socket.destroy());
    socket.once("data", data => {
      if (data.toString() !== "drain\n") { socket.destroy(); return; }
      const rows = [...visits].map(([key, views]) => {
        const [day, path] = key.split("|"); return { day, path, views };
      });
      visits.clear();
      socket.end(JSON.stringify(rows));
    });
  });
  server.listen(sock, () => chmod(sock, 0o600));
}

export async function publicResponse(req, res) {
  if (!["GET", "HEAD"].includes(req.method)) {
    res.setHeader("Allow", "GET, HEAD"); res.statusCode = 405; res.end(); return;
  }
  try {
    const data = await published();
    res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(req.method === "HEAD" ? undefined : JSON.stringify(data));
  } catch {
    res.statusCode = 503;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Published results are temporarily unavailable. No private data is served." }));
  }
}

const escape = value => String(value).replace(/[&<>"']/g, c =>
  ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);

export async function pageMetadata(url) {
  let title = "NFL Board · Sunday Ledger";
  let description = "Reviewed NFL simulations, every game. Scores, probabilities, timestamped picks and transparent records.";
  let image;
  if (url === "/last-week") { title = "Last Week · Sunday Ledger"; description = "Last week’s published NFL picks and final results."; }
  if (url === "/record") { title = "Record · Sunday Ledger"; description = "Locked, Unlocked and Retro NFL records with exact lines and timestamps."; }
  if (url === "/about") { title = "Methodology · Sunday Ledger"; description = "How Sunday Ledger uses play-by-play efficiency, roster availability and 10,000 simulations."; }
  if (url.startsWith("/game/")) {
    const id = url.slice(6);
    const game = (await published()).games.find(g => g.game_id === id);
    if (!game) return null;
    title = `${game.away_team} @ ${game.home_team} · Sunday Ledger`;
    description = `${game.away_team} at ${game.home_team}: reviewed NFL simulation, probabilities, player projections and timestamped lines.`;
    const still = game.replay?.assets?.find(a => a.name === "link_preview.png" && /^[0-9a-f]{64}$/.test(a.sha256));
    if (still) image = `api/public/replay/${encodeURIComponent(id)}/${still.sha256}/link_preview.png`;
  }
  return { title, description, image };
}

export function metaTags(metadata, base) {
  const image = `${base}${metadata.image || "share-preview.png"}`;
  return `<title>${escape(metadata.title)}</title>
<meta name="description" content="${escape(metadata.description)}">
<meta property="og:site_name" content="Sunday Ledger">
<meta property="og:title" content="${escape(metadata.title)}">
<meta property="og:description" content="${escape(metadata.description)}">
<meta property="og:type" content="website">
<meta property="og:image" content="${escape(image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escape(metadata.title)}">
<meta name="twitter:description" content="${escape(metadata.description)}">
<meta name="twitter:image" content="${escape(image)}">`;
}

export async function startPublicServer() {
  await telemetrySocket();
  const root = path.resolve("artifacts/sunday-ledger-public/dist/public");
  const mime = { ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml", ".png":"image/png",
    ".ico":"image/x-icon", ".woff2":"font/woff2", ".html":"text/html; charset=utf-8" };
  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!permit(req.socket.remoteAddress)) {
      res.statusCode=429; res.setHeader("Retry-After", "60"); res.end("Too many requests"); return;
    }
    let url;
    try { url = decodeURIComponent(new URL(req.url, "http://local").pathname); }
    catch { res.statusCode=400; res.end(); return; }
    if (url === "/view.gif" && req.method === "GET") {
      const page = new URL(req.url, "http://local").searchParams.get("page") || "";
      countPage(page);
      res.statusCode=204; res.setHeader("Cache-Control", "no-store"); res.end(); return;
    }
    if (url === "/api/public/ledger") return publicResponse(req, res);
    if (url.startsWith("/api/public/replay/")) {
      try { return await mediaResponse(req, res, (await published()).games, url); }
      catch { res.statusCode=503;res.end();return; }
    }
    if (!["GET","HEAD"].includes(req.method)) { res.statusCode=405; res.end(); return; }
    if (/^\/(?:admin|api|internal)(?:\/|$)/.test(url)) { res.statusCode=404; res.end(); return; }
    const page = /^\/(?:|last-week\/?|props\/?|record\/?|about\/?|game\/[A-Za-z0-9_-]{1,80}\/?)$/.test(url);
    try {
      if (page) {
        const clean = url.replace(/\/$/, "") || "/";
        const metadata = await pageMetadata(clean);
        if (!metadata) { res.statusCode=404; res.end("Game not published"); return; }
        let template = await readFile(path.join(root, "index.html"), "utf8");
        template = template.replace(/<title>.*?<\/title>/s, "").replace(/<meta name="description"[^>]*>/g, "");
        const base = process.env.PUBLIC_ORIGIN ? process.env.PUBLIC_ORIGIN.replace(/\/$/, "")+"/" : "/";
        template = template.replace("</head>", metaTags(metadata, base)+"</head>");
        res.setHeader("Content-Type", mime[".html"]);
        res.setHeader("Cache-Control", "public, max-age=30");
        res.end(req.method==="HEAD" ? undefined : template);
      } else {
        const relative = url.replace(/^\/+/, "");
        const filename = path.resolve(root, relative);
        if (!filename.startsWith(root+path.sep) || relative.startsWith(".")) {
          res.statusCode=404; res.end(); return;
        }
        const bytes = await readFile(filename);
        res.setHeader("Content-Type", mime[path.extname(filename)] || "application/octet-stream");
        res.setHeader("Cache-Control", relative.startsWith("assets/") ? "public,max-age=31536000,immutable" : "public,max-age=3600");
        res.end(req.method==="HEAD" ? undefined : bytes);
      }
    } catch {
      res.statusCode=page ? 503 : 404; res.end(page ? "Published results temporarily unavailable" : "Not found");
    }
  });
  server.listen(Number(process.env.PORT || 5002), "0.0.0.0");
  return server;
}
