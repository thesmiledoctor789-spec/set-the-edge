/** Only assets explicitly retained inside reviewed public snapshots can be read.
 * No private bucket key, arbitrary URL, or admin API is accepted from a caller.
 */
import { Storage } from "@google-cloud/storage";
import { pipeline } from "node:stream/promises";

let storage;
function client() {
  storage ??= new Storage({ projectId:"", credentials:{
    audience:"replit", subject_token_type:"access_token", type:"external_account",
    token_url:"http://127.0.0.1:1106/token",
    credential_source:{url:"http://127.0.0.1:1106/credential",
      format:{type:"json",subject_token_field_name:"access_token"}},
    universe_domain:"googleapis.com",
  }});
  return storage;
}

export function selectedAsset(games, gameId, digest, name) {
  if (!/^[0-9a-f]{64}$/.test(digest) || !/^[A-Za-z0-9_.-]+$/.test(name)) return undefined;
  const g = games.find(g => g.game_id === gameId);
  return g?.replay?.assets?.find(a => a.sha256 === digest && a.name === name &&
    a.object === `sunday-ledger/workflow/kits/${digest}/${name}` &&
    ((a.mime === "video/mp4" && name.includes("_highlight_")) ||
      (a.mime === "image/png" && name === "link_preview.png")));
}

export async function mediaResponse(req, res, games, path) {
  if (!["GET","HEAD"].includes(req.method)) { res.statusCode=405;res.end();return; }
  const match = /^\/api\/public\/replay\/([A-Za-z0-9_-]{1,80})\/([0-9a-f]{64})\/([A-Za-z0-9_.-]+)$/.exec(path);
  const asset = match && selectedAsset(games, match[1], match[2], match[3]);
  if (!asset) { res.statusCode=404;res.end();return; }
  const bucket = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  if (!bucket) { res.statusCode=503;res.end();return; }
  const bytes = Number(asset.bytes);
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 200_000_000) {
    res.statusCode=404;res.end();return;
  }
  let start=0,end=bytes-1;
  if (req.headers.range) {
    const r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (!r || Number(r[1])>=bytes || (r[2] && Number(r[2])<Number(r[1]))) {
      res.statusCode=416;res.setHeader("Content-Range",`bytes */${bytes}`);res.end();return;
    }
    start=Number(r[1]);end=r[2]?Math.min(Number(r[2]),end):end;
    res.statusCode=206;res.setHeader("Content-Range",`bytes ${start}-${end}/${bytes}`);
  }
  res.setHeader("Accept-Ranges","bytes");
  res.setHeader("Content-Type",asset.mime);
  res.setHeader("Content-Length",String(end-start+1));
  res.setHeader("Cache-Control","public, max-age=3600");
  res.setHeader("X-Content-Type-Options","nosniff");
  if (req.method === "HEAD") {res.end();return;}
  try { await pipeline(client().bucket(bucket).file(asset.object).createReadStream({start,end}),res); }
  catch { if (!res.headersSent) {res.statusCode=503;res.removeHeader("Content-Length");res.end();} else res.destroy(); }
}
