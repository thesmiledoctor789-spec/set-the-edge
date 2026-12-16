/**
 * Public result process. NO imports from admin/model code or @workspace/sims-db.
 * Sole DB access is a dedicated restricted login, verified before any read.
 */
import pg from "pg";
import http from "node:http";
import net from "node:net";
import { mkdir, chmod, unlink, readFile, readdir, stat } from "node:fs/promises";
import { gzip, gzipSync, brotliCompress, constants as zlib } from "node:zlib";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import path from "node:path";
import { mediaResponse } from "./public-media.mjs";

let pool;
let pending;
let state;            // last good read: { revision, at, games: Map, list, value, views: Map }
let failureUntil = 0;
// One slow first query used to lock the site out for a minute. A short pause is
// enough to stop a pile-up, and the last good data keeps being served meanwhile.
const RETRY_AFTER = 5_000;
const ROLE_CHECK_TTL = 60_000;
// A read that has not answered in this long is abandoned and its connection
// dropped. Without a limit one dead connection held every visitor forever.
const QUERY_TIMEOUT = 12_000;
const READ_DEADLINE = 20_000;
const FRESH_FOR = 20_000;
let roleCheckedAt = 0;
const MAX_ROWS = 1200;
// A first visit is about forty small files (pages, logos, data). Phones on one carrier can share an address.
const PER_CLIENT = 600;
const visits = new Map();
const clients = new Map();
const salt = String(Math.random()); // ephemeral abuse key, never logged/persisted
let globalWindow = { at: 0, count: 0 };
const gzipAsync = promisify(gzip), brotliAsync = promisify(brotliCompress);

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
  // Connections stay open between visits so a quiet minute does not cost the
  // next visitor a new connection. Keepalive and a client-side query limit
  // mean a connection the network has silently dropped is noticed and replaced.
  pool = new pg.Pool({ ...login, max: 2, min: 0,
    idleTimeoutMillis: 300000, connectionTimeoutMillis: 8000, statement_timeout: 15000,
    query_timeout: QUERY_TIMEOUT, keepAlive: true, keepAliveInitialDelayMillis: 10000,
    application_name: "sunday-ledger-public" });
  pool.on("error", () => {}); // an idle connection dropped; never log connection material
  return pool;
}

async function read() {
  const client = await connection().connect();
  // A checked-out client that errors with no listener would stop the process.
  const quiet = () => {};
  client.on("error", quiet);
  let broken = false;
  try {
    if (Date.now()-roleCheckedAt > ROLE_CHECK_TTL) {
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
      roleCheckedAt = Date.now();
    }
    // An appended grading/publication revision invalidates data immediately.
    // Never serve a time-only cached Record after recap generation.
    const { rows: [revision] } = await client.query("SELECT max(id)::text AS id FROM ledger_public_versions");
    if (state && state.revision === revision.id) { state.at = Date.now(); return state; }
    // Which version each game is on now. Only games whose version changed are
    // read again; the whole season used to be re-read on every score update.
    const { rows: latest } = await client.query(
      "SELECT game_id,id::text AS id FROM (SELECT DISTINCT ON (game_id) game_id,id " +
      "FROM ledger_public_versions ORDER BY game_id,id DESC) latest ORDER BY game_id LIMIT $1", [MAX_ROWS]);
    const previous = state?.games ?? new Map();
    const wanted = latest.filter(r => previous.get(r.game_id)?.id !== r.id).map(r => r.id);
    const fresh = new Map();
    for (let i = 0; i < wanted.length; i += 40) {
      const { rows } = await client.query(
        "SELECT id::text AS id,game_id,payload FROM ledger_public_versions WHERE id=ANY($1::bigint[])",
        [wanted.slice(i, i+40)]);
      for (const r of rows) fresh.set(r.game_id, { id: r.id, payload: r.payload });
    }
    const games = new Map();
    for (const r of latest) {
      const entry = fresh.get(r.game_id) ?? previous.get(r.game_id);
      if (entry && entry.id === r.id) games.set(r.game_id, entry);
    }
    const list = [...games.values()].filter(e => e.payload.tier !== "Retro");
    // Prepared answers for games that did not change are kept.
    const views = new Map();
    if (state) for (const [key, view] of state.views) if (view.versions && view.versions === versionsOf(key, games)) views.set(key, view);
    state = { revision: revision.id, at: Date.now(), games, list, value: { games: list.map(e => e.payload) }, views };
    return state;
  } catch (error) {
    broken = true;
    throw error;
  } finally {
    client.removeListener("error", quiet);
    // A connection that failed or timed out is closed, not reused.
    try { client.release(broken); } catch { /* already released */ }
  }
}

function deadline(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Public read timed out")), ms); timer.unref?.();
  })]).finally(() => clearTimeout(timer));
}

/** One read at a time. Fails in bounded time, never hangs. */
function load() {
  if (pending) return pending;
  const run = deadline(read(), READ_DEADLINE);
  pending = run;
  const clear = () => { if (pending === run) pending = undefined; };
  run.then(clear, () => { failureUntil = Date.now()+RETRY_AFTER; roleCheckedAt = 0; clear(); });
  return run;
}

/**
 * The published data. Once one read has succeeded, a visitor is always answered
 * from memory at once; the database is checked in the background. Only the very
 * first read after a start waits on the database.
 */
async function current() {
  if (state) {
    if (Date.now()-state.at > FRESH_FOR && Date.now() >= failureUntil) load().catch(() => {});
    return state;
  }
  if (Date.now() < failureUntil) throw new Error("Public reader temporarily unavailable");
  return load();
}
export async function published() { return (await current()).value; }

/* ---- what each page asks for ---- */
const QUANTILE = /_(?:mean|median|p10|p90)$/;
const CORE = ["game_id", "season", "week", "home_team", "away_team", "kickoff", "tier", "grade", "status",
  "official", "official_props", "official_prop_record", "official_tds", "official_td_record"];
const DETAIL = [...CORE, "simulated_at", "published_at", "players", "replay", "team_stats"];
const take = (payload, keys) => Object.fromEntries(keys.filter(k => payload[k] !== undefined).map(k => [k, payload[k]]));
/** The board, record and props pages: scores, picks, grades and the official plays. No player tables. */
function coreGame(p) {
  const summary = Object.fromEntries(Object.entries(p.summary ?? {}).filter(([k]) => !QUANTILE.test(k)));
  return { ...take(p, CORE), summary, prop_count: Array.isArray(p.props) ? p.props.length : 0 };
}
const weekEntries = (games, season, week) => [...games.values()].filter(e =>
  e.payload.tier !== "Retro" && String(e.payload.season) === season && String(e.payload.week) === week);
/** The versions a prepared answer was built from; it is rebuilt only when they change. */
function versionsOf(key, games) {
  const [kind, a, b] = key.split(":");
  if (kind === "game") return games.get(a)?.id;
  if (kind === "props") return weekEntries(games, a, b).map(e => e.id).join(",");
  return undefined; // whole-season answers are rebuilt on every revision
}
function build(key, s) {
  const [kind, a, b] = key.split(":");
  if (kind === "ledger") return s.value;
  if (kind === "core") return { games: s.list.map(e => coreGame(e.payload)) };
  if (kind === "game") {
    const entry = s.games.get(a);
    if (!entry || entry.payload.tier === "Retro") return null;
    return { game: { ...take(entry.payload, DETAIL), summary: entry.payload.summary ?? {} } };
  }
  if (kind === "props") {
    const entries = weekEntries(s.games, a, b);
    if (!entries.length) return null;
    return { season: Number(a), week: Number(b), games: entries.map(e => ({ game_id: e.payload.game_id, props: e.payload.props ?? [] })) };
  }
  if (kind === "players") return playerIndex(s);
  if (kind === "player") return playerPage(s, a);
  return null;
}

/* ---- player pages ---- */
const PROJECTION = /^(?:passing_yards|rushing_yards|receiving_yards|receptions|pass_attempts|rush_attempts)_(?:median|p10|p90)$/;
const sameId = (row, id) => row && String(row.player_id ?? "") === id;
/** The newest week that has any published game. */
function currentWeek(s) {
  let best = null;
  for (const e of s.list) {
    const key = Number(e.payload.season) * 100 + Number(e.payload.week);
    if (best === null || key > best) best = key;
  }
  return best;
}
/** Everyone the model projects this week: the search list for the Players page. */
export function playerIndex(s) {
  const week = currentWeek(s);
  if (week === null) return null;
  const players = new Map();
  for (const e of s.list) {
    const p = e.payload;
    if (Number(p.season) * 100 + Number(p.week) !== week) continue;
    const priced = new Map();
    for (const row of p.player_lines ?? []) priced.set(String(row.player_id), (priced.get(String(row.player_id)) ?? 0) + 1);
    for (const row of p.props ?? []) if (!priced.has(String(row.player_id))) priced.set(String(row.player_id), 1);
    for (const person of p.players ?? []) {
      const id = String(person.player_id ?? "");
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || players.has(id)) continue;
      players.set(id, { player_id: id, player_name: person.player_name, team: person.team, position: person.position ?? null,
        opponent: person.team === p.home_team ? p.away_team : p.home_team, game_id: p.game_id, kickoff: p.kickoff ?? null,
        lines: priced.get(id) ?? 0 });
    }
  }
  return { season: Math.floor(week / 100), week: week % 100,
    players: [...players.values()].sort((a, b) => String(a.player_name).localeCompare(String(b.player_name))) };
}
/** One player: this week's projection and every priced line, then the plays the model flagged before. */
export function playerPage(s, id) {
  const games = [];
  let identity = null;
  for (const e of s.list) {
    const p = e.payload;
    const mine = (p.players ?? []).filter(row => sameId(row, id));
    // One row per player (stat_median ...) or one per stat: both become stat_median, stat_p10, stat_p90.
    const person = mine.length ? Object.assign({}, ...mine.map(row => row.stat ? {
      player_name: row.player_name, team: row.team, position: row.position,
      [`${row.stat}_median`]: row.median, [`${row.stat}_p10`]: row.p10, [`${row.stat}_p90`]: row.p90 } : row)) : null;
    const lines = (p.player_lines ?? []).filter(row => sameId(row, id));
    // After kickoff a game's props are its graded record.
    const plays = (p.prop_record ?? p.props ?? []).filter(row => sameId(row, id));
    const official = [...(p.official_prop_record ?? p.official_props ?? []), ...(p.official_td_record ?? p.official_tds ?? [])]
      .filter(row => sameId(row, id));
    if (!person && !lines.length && !plays.length && !official.length) continue;
    const any = person ?? lines[0] ?? plays[0] ?? official[0];
    const team = any.team ?? null;
    games.push({ game_id: p.game_id, season: p.season, week: p.week, kickoff: p.kickoff ?? null, home_team: p.home_team,
      away_team: p.away_team, team, opponent: team === p.home_team ? p.away_team : p.home_team,
      simulated_at: p.simulated_at ?? null, status: p.status ?? null, final: !!(p.grade && p.grade.home_score != null),
      projection: person ? Object.fromEntries(Object.entries(person).filter(([k]) => PROJECTION.test(k) || k === "projected_snap_share")) : null,
      has_lines: Array.isArray(p.player_lines), lines, plays, official });
    const key = Number(p.season) * 100 + Number(p.week);
    if (!identity || key >= identity.key) identity = { key, player_id: id, player_name: any.player_name, team, position: any.position ?? null };
  }
  if (!identity) return null;
  games.sort((a, b) => (Number(b.season) * 100 + Number(b.week)) - (Number(a.season) * 100 + Number(a.week)));
  const { key, ...player } = identity;
  return { player, games: games.slice(0, 24) };
}
/** Serialized and compressed once per change, not once per visitor, off the request path for large answers. */
function view(key, s) {
  let ready = s.views.get(key);
  if (!ready) {
    ready = (async () => {
      const data = build(key, s);
      if (data === null) return null;
      const body = Buffer.from(JSON.stringify(data));
      const [gz, br] = await Promise.all([gzipAsync(body, { level: 6 }),
        brotliAsync(body, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5, [zlib.BROTLI_PARAM_SIZE_HINT]: body.length } })]);
      return { body, gzip: gz, br, etag: `"${createHash("sha1").update(body).digest("base64url")}"` };
    })();
    ready.versions = versionsOf(key, s.games);
    ready.catch(() => s.views.delete(key));
    s.views.set(key, ready);
  }
  return ready;
}

function isPrivate(address) {
  const a = String(address || "").replace(/^::ffff:/, "");
  return a === "" || a === "::1" || a === "unknown" || /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|f[cd]|fe80)/i.test(a);
}
/**
 * Who to count a request against. In production every request reaches this
 * process from the hosting proxy, so the connection's own address is the same
 * for all visitors: counting by it cut the whole site off at 120 requests a
 * minute. The proxy's forwarded address is used instead. null = cannot tell
 * visitors apart, so only the site-wide ceiling applies.
 */
export function clientKey(req) {
  const peer = req.socket?.remoteAddress;
  const forwarded = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  // A made-up forwarded address only dodges the per-visitor count; the site-wide ceiling still holds.
  if (forwarded && forwarded.length <= 64) return forwarded;
  return isPrivate(peer) ? null : peer;
}

export function permit(address = "unknown") {
  const now = Date.now();
  if (now-globalWindow.at >= 60_000) globalWindow = { at: now, count: 0 };
  if (++globalWindow.count > 6000) return false;
  if (address === null) return true;
  const key = createHash("sha256").update(salt+address).digest("hex");
  if (clients.size >= 10000) {
    for (const [key, value] of clients) if (now-value.at > 60_000) clients.delete(key);
    if (clients.size >= 10000 && !clients.has(key)) return true; // table full: site-wide ceiling only
  }
  let value = clients.get(key);
  if (!value || now-value.at >= 60_000) value = { at: now, count: 0 };
  clients.set(key, value);
  return ++value.count <= PER_CLIENT;
}

export function countPage(url) {
  const clean = url.replace(/^\/ledger/, "").replace(/\/$/, "") || "/";
  if (!/^\/(?:|last-week|props|players|record|about|player\/[A-Za-z0-9_-]{1,40}|game\/[A-Za-z0-9_-]{1,80})$/.test(clean)) return;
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
    socket.on("error", () => {});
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
  server.on("error", () => {});
  server.listen(sock, () => chmod(sock, 0o600).catch(() => {}));
}

function viewKey(pathname) {
  if (pathname === "/api/public/ledger") return "ledger";
  if (pathname === "/api/public/core") return "core";
  let m = /^\/api\/public\/game\/([A-Za-z0-9_-]{1,80})$/.exec(pathname);
  if (m) return `game:${m[1]}`;
  m = /^\/api\/public\/props\/(\d{4})\/(\d{1,2})$/.exec(pathname);
  if (m) return `props:${m[1]}:${m[2]}`;
  if (pathname === "/api/public/players") return "players";
  m = /^\/api\/public\/player\/([A-Za-z0-9_-]{1,40})$/.exec(pathname);
  if (m) return `player:${m[1]}`;
  return null;
}
/** True when this is one of the public data addresses (answered here). */
export const isPublicData = pathname => viewKey(pathname) !== null;

export async function publicResponse(req, res, pathname = "/api/public/ledger") {
  if (!["GET", "HEAD"].includes(req.method)) {
    res.setHeader("Allow", "GET, HEAD"); res.statusCode = 405; res.end(); return;
  }
  const key = viewKey(pathname);
  try {
    const ready = key ? await view(key, await current()) : null;
    if (!ready) {
      res.statusCode = 404; res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Not published" })); return;
    }
    res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("ETag", ready.etag);
    // A returning visitor whose copy is still current downloads nothing.
    if (req.headers?.["if-none-match"] === ready.etag) { res.statusCode = 304; res.end(); return; }
    const accepts = String(req.headers?.["accept-encoding"] || "");
    const kind = /\bbr\b/.test(accepts) ? "br" : /\bgzip\b/.test(accepts) ? "gzip" : null;
    if (kind) res.setHeader("Content-Encoding", kind);
    const body = kind ? ready[kind] : ready.body;
    res.setHeader("Content-Length", body.length);
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.statusCode = 503;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Published results are temporarily unavailable. No private data is served." }));
  }
}

/** Keeps the published data in memory current whether or not anyone is visiting. */
export function keepWarm() {
  const warm = () => { if (Date.now() >= failureUntil) load().catch(() => {}); };
  warm();
  setInterval(warm, FRESH_FOR).unref();
}
/** One bad request or dropped connection must never stop the public process. */
export function stayUp(name) {
  const note = kind => error => console.error(`${name}: ${kind} (${error?.code || error?.name || "error"})`);
  process.on("uncaughtException", note("uncaught error"));
  process.on("unhandledRejection", note("unhandled rejection"));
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
  if (url === "/props") { title = "Props · Sunday Ledger"; description = "NFL player props the model likes: the bet, the best price, how often it hits in 10,000 sims, and the edge."; }
  if (url === "/players") { title = "Players · Sunday Ledger"; description = "Look up any NFL player: this week's projection, every line, the model's chance to hit it and the edge."; }
  if (url.startsWith("/player/")) {
    const id = url.slice(8);
    let found = null;
    for (const game of (await published()).games) {
      found = (game.players ?? []).find(row => String(row.player_id ?? "") === id) ?? found;
      if (found) break;
    }
    if (found) {
      title = `${found.player_name} props and projection · Sunday Ledger`;
      description = `${found.player_name}: this week's simulated projection, every line, the model's chance to hit it and the edge.`;
    } else { title = "Player · Sunday Ledger"; }
  }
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

const files = new Map();
const COMPRESSIBLE = new Set([".js", ".css", ".svg", ".html"]);
/** A built file, read and compressed once and reused until it changes on disk. */
export async function staticFile(filename) {
  const info = await stat(filename);
  let entry = files.get(filename);
  if (!entry || entry.mtime !== info.mtimeMs) {
    const body = await readFile(filename);
    entry = { mtime: info.mtimeMs, body, gzip: COMPRESSIBLE.has(path.extname(filename)) && body.length > 1024 ? gzipSync(body) : null };
    if (files.size > 400) files.clear();
    files.set(filename, entry);
  }
  return entry;
}
function send(req, res, entry, text) {
  const gz = entry?.gzip && /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
  const body = text !== undefined ? Buffer.from(text) : gz ? entry.gzip : entry.body;
  if (text === undefined) res.setHeader("Vary", "Accept-Encoding");
  if (gz && text === undefined) res.setHeader("Content-Encoding", "gzip");
  res.setHeader("Content-Length", body.length);
  res.end(req.method === "HEAD" ? undefined : body);
}

export async function startPublicServer() {
  stayUp("public site");
  await telemetrySocket().catch(() => {});
  const root = path.resolve("artifacts/sunday-ledger-public/dist/public");
  const mime = { ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml", ".png":"image/png",
    ".ico":"image/x-icon", ".woff2":"font/woff2", ".html":"text/html; charset=utf-8" };
  // The public pages' script is loaded by the entry script; naming it in the page
  // lets the browser fetch both at once instead of one after the other.
  let preload = "";
  try {
    const app = (await readdir(path.join(root, "assets"))).find(f => /^App-[\w-]+\.js$/.test(f));
    if (app) preload = `<link rel="modulepreload" crossorigin href="/assets/${app}">`;
  } catch { /* not built yet */ }
  const pages = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!permit(clientKey(req))) {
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
    if (isPublicData(url)) return publicResponse(req, res, url);
    if (url.startsWith("/api/public/replay/")) {
      try { return await mediaResponse(req, res, (await published()).games, url); }
      catch { res.statusCode=503;res.end();return; }
    }
    if (!["GET","HEAD"].includes(req.method)) { res.statusCode=405; res.end(); return; }
    if (/^\/(?:admin|api|internal)(?:\/|$)/.test(url)) { res.statusCode=404; res.end(); return; }
    const page = /^\/(?:|last-week\/?|props\/?|players\/?|record\/?|about\/?|player\/[A-Za-z0-9_-]{1,40}\/?|game\/[A-Za-z0-9_-]{1,80}\/?)$/.test(url);
    try {
      if (page) {
        const clean = url.replace(/\/$/, "") || "/";
        const metadata = await pageMetadata(clean);
        if (!metadata) { res.statusCode=404; res.end("Game not published"); return; }
        const shell = await staticFile(path.join(root, "index.html"));
        // The board data rides in the page, so the first paint needs no second request.
        const core = state ? await view("core", state).catch(() => null) : null;
        const key = `${clean}|${shell.mtime}|${core?.etag ?? ""}`;
        let entry = pages.get(key);
        if (!entry) {
          let template = shell.body.toString("utf8");
          template = template.replace(/<title>.*?<\/title>/s, "").replace(/<meta name="description"[^>]*>/g, "");
          const base = process.env.PUBLIC_ORIGIN ? process.env.PUBLIC_ORIGIN.replace(/\/$/, "")+"/" : "/";
          const data = core ? `<script>window.__SL_CORE__=${core.body.toString("utf8").replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, "")}</script>` : "";
          template = template.replace("</head>", () => metaTags(metadata, base)+preload+data+"</head>");
          const html = Buffer.from(template);
          entry = { html, gzip: gzipSync(html) };
          if (pages.size > 300) pages.clear();
          pages.set(key, entry);
        }
        res.setHeader("Content-Type", mime[".html"]);
        res.setHeader("Cache-Control", "public, max-age=30");
        const zipped = /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
        res.setHeader("Vary", "Accept-Encoding");
        if (zipped) res.setHeader("Content-Encoding", "gzip");
        const body = zipped ? entry.gzip : entry.html;
        res.setHeader("Content-Length", body.length);
        res.end(req.method==="HEAD" ? undefined : body);
      } else {
        const relative = url.replace(/^\/+/, "");
        const filename = path.resolve(root, relative);
        if (!filename.startsWith(root+path.sep) || relative.startsWith(".")) {
          res.statusCode=404; res.end(); return;
        }
        const entry = await staticFile(filename);
        res.setHeader("Content-Type", mime[path.extname(filename)] || "application/octet-stream");
        res.setHeader("Cache-Control", relative.startsWith("assets/") ? "public,max-age=31536000,immutable" : "public,max-age=3600");
        send(req, res, entry);
      }
    } catch {
      res.statusCode=page ? 503 : 404; res.end(page ? "Published results temporarily unavailable" : "Not found");
    }
  });
  server.listen(Number(process.env.PORT || 5002), "0.0.0.0");
  // Read the published data before the first visitor asks, and again every 20
  // seconds, so nobody waits on a cold database after a restart or republish.
  keepWarm();
  return server;
}
