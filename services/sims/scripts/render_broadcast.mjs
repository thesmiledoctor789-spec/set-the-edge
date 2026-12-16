#!/usr/bin/env node
// Sunday Ledger Phase 11c broadcast replay capture (private, opt-in).
// Usage: node scripts/render_broadcast.mjs [all|full|highlight|square|stills] [--data PATH] [--out DIR] [--seconds N] [--workers N] [--capture auto|h264|vp9|jpeg]
// Deterministic: each frame = SLBroadcast.renderAt(i/30), written by ffmpeg (libx264, yuv420p, faststart).
// Speed: see src/pbp_sim/broadcast/capture.js (in-page encoding, repeated pictures drawn once) and WORKERS below.
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const mode = args.find(a => !a.startsWith("--") && !args[args.indexOf(a) - 1]?.startsWith("--")) || "all";
const dataPath = path.resolve(ROOT, opt("--data", "generated-artifacts/phase11c/LV_SF_broadcast.json"));
const outDir = path.resolve(ROOT, opt("--out", "generated-artifacts/phase11c"));
const maxSeconds = opt("--seconds") ? Number(opt("--seconds")) : null;
const FPS = 30;
const CAPTURE = opt("--capture", process.env.KIT_RENDER_CAPTURE || "auto"); // auto (in-page H.264, else in-page VP9, else JPEG) | h264 | vp9 | jpeg
if (!["auto", "h264", "vp9", "jpeg"].includes(CAPTURE)) throw new Error("--capture must be auto, h264, vp9 or jpeg");
// Pages drawing at the same time. One is the default: each extra page adds about 650 MB (RENDER_MAX_RSS_MIB
// allows 2048 in all) and only helps when there are spare CPU cores, two per page.
const WORKERS = Math.max(1, Math.min(8, Number(opt("--workers", process.env.KIT_RENDER_WORKERS)) || 1));
const scene = pathToFileURL(path.join(ROOT, "src/pbp_sim/broadcast/scene.html")).href;
const data = JSON.parse(fs.readFileSync(dataPath, "utf8"));
const tag = `${data.away}_${data.home}`;
fs.mkdirSync(outDir, { recursive: true });

const JOBS = {
  full: { mode: "full", w: 1920, h: 1080, file: `${tag}_full_1920x1080.mp4` },
  highlight: { mode: "highlight", w: 1920, h: 1080, file: `${tag}_highlight_1920x1080.mp4` },
  square: { mode: "highlight", w: 1080, h: 1080, file: `${tag}_highlight_1080x1080.mp4` },
};
const order = mode === "all" ? ["stills", "highlight", "square", "full"] : [mode];

// Workspace helpers are not present in deployments. Prefer the packaged Nix
// Chromium, with an explicit operator override and Playwright cache as fallbacks.
const chromiumPath = process.env.CHROMIUM_PATH ||
  spawnSync("which", ["chromium"], {encoding:"utf8"}).stdout?.trim() ||
  spawnSync("which", ["chromium-browser"], {encoding:"utf8"}).stdout?.trim() ||
  (fs.existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined);
const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
const timingsPath = path.join(outDir, "render_timings.json");
const timings = fs.existsSync(timingsPath) ? JSON.parse(fs.readFileSync(timingsPath, "utf8")) : {};
timings.input = { path: path.relative(ROOT, dataPath), plays: data.plays.length, frozen_sha256: data.frozen_sha256 ?? null, missing_logos: data.missing_logos ?? [] };

async function openScene(job) {
  const page = await browser.newPage({ viewport: { width: job.w, height: job.h } });
  await page.route(/^https?:/, r => r.abort()); // no network
  await page.addInitScript({ path: path.join(ROOT, "src/pbp_sim/broadcast/capture.js") });
  await page.goto(scene);
  const meta = await page.evaluate(o => window.SLBroadcast.setup(o), { data, mode: job.mode, width: job.w, height: job.h });
  return { page, meta };
}

// One worker = one page drawing its share of the frames into its own ffmpeg. Frames are a pure function
// of the frame number, so the shares can be drawn side by side and joined without re-encoding.
const X264 = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS)];
function ffmpeg(input, dest) {
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", ...input, "-i", "-", ...X264, "-movflags", "+faststart", dest], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((res, rej) => { ff.on("error", rej); ff.on("close", c => c === 0 ? res() : rej(new Error("ffmpeg exit " + c))); });
  ff.stdin.on("error", () => {}); // a dead ffmpeg is reported by `done`, not by a broken pipe
  const write = async buf => { if (buf.length && !ff.stdin.write(buf)) await new Promise(r => ff.stdin.once("drain", r)); };
  return { write, finish: async () => { ff.stdin.end(); await done; }, kill: () => ff.kill("SIGKILL") };
}
async function capturePart(job, first, last, dest, prefer, report) {
  const { page } = await openScene(job);
  let out = null;
  try {
    const mode = await page.evaluate(o => window.SLCapture.open(o), { fps: FPS, width: job.w, height: job.h, prefer });
    let drawn = 0;
    if (mode.mode === "h264" || mode.mode === "vp9") {
      const ivf = mode.mode === "vp9"; // VP9 has no raw stream format; ffmpeg reads it as IVF
      out = ffmpeg(ivf ? ["-f", "ivf"] : ["-f", "h264", "-framerate", String(FPS)], dest);
      if (ivf) { const h = Buffer.alloc(32); h.write("DKIF", 0); h.writeUInt16LE(32, 6); h.write("VP90", 8); h.writeUInt16LE(job.w, 12); h.writeUInt16LE(job.h, 14); h.writeUInt32LE(FPS, 16); h.writeUInt32LE(1, 20); await out.write(h); }
      let i = first, encoded = 0;
      while (i < last) {
        const r = await page.evaluate(a => window.SLCapture.pump(a[0], a[1], 400), [i, last]);
        const bytes = Buffer.from(r.data, "base64");
        if (ivf) { let at = 0; for (const size of r.sizes) { const h = Buffer.alloc(12); h.writeUInt32LE(size, 0); h.writeBigUInt64LE(BigInt(encoded++), 4); await out.write(h); await out.write(bytes.subarray(at, at + size)); at += size; } }
        else await out.write(bytes);
        drawn += r.drawn; encoded = r.frames; report(r.next - i); i = r.next;
      }
      // The in-page encoder must hand back exactly one picture per frame, or the video would run short.
      if (encoded !== last - first) throw new Error(`in-page encoder returned ${encoded} of ${last - first} frames`);
    } else {
      out = ffmpeg(["-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg"], dest);
      for (let i = first; i < last;) {
        const r = await page.evaluate(a => window.SLCapture.run(a[0], a[1], 0.92, 900), [i, last]);
        const buf = Buffer.from(r.jpeg, "base64");
        for (let k = 0; k < r.n; k++) await out.write(buf);
        drawn += r.drawn; report(r.n); i += r.n;
      }
    }
    await out.finish();
    return { mode: mode.mode, reason: mode.reason, drawn };
  } catch (e) { if (out) out.kill(); throw e; }
  finally { await page.evaluate(() => window.SLCapture.close()).catch(() => {}); await page.close().catch(() => {}); }
}
async function capturePartSafely(job, first, last, dest, report) {
  if (CAPTURE !== "auto") return capturePart(job, first, last, dest, CAPTURE, report);
  let counted = 0; const count = n => { counted += n; report(n); };
  try { return await capturePart(job, first, last, dest, "auto", count); }
  catch (e) {
    // Never lose a kit to the fast route: draw this share again the proven way.
    console.log(`in-page encoder unavailable for frames ${first}-${last} (${String(e.message || e).split("\n")[0]}); using JPEG capture`);
    report(-counted);
    const r = await capturePart(job, first, last, dest, "jpeg", report);
    return { ...r, reason: "fell back: " + String(e.message || e).split("\n")[0] };
  }
}
function countFrames(file) {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file], { encoding: "utf8" });
  const n = parseInt(r.stdout, 10); return Number.isFinite(n) ? n : null; // null: no ffprobe here
}

async function encode(name) {
  const job = JOBS[name]; const t0 = Date.now(); const startedAt = new Date().toISOString();
  const { page, meta } = await openScene(job); await page.close();
  const duration = maxSeconds ? Math.min(maxSeconds, meta.duration) : meta.duration;
  const frames = Math.round(duration * FPS);
  const dest = path.join(outDir, job.file);
  const workers = Math.max(1, Math.min(WORKERS, Math.ceil(frames / 600)));
  const cuts = Array.from({ length: workers + 1 }, (_, k) => Math.round(frames * k / workers));
  const parts = cuts.slice(0, -1).map((_, k) => workers === 1 ? dest : path.join(outDir, `.${tag}_${name}_part${k}.mp4`));
  let finished = 0, shown = 0;
  const report = n => { finished += n; if (finished - shown >= 900 || finished === frames) { shown = finished; process.stdout.write(`${name}: frame ${finished}/${frames} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`); } };
  let results;
  try {
    results = await Promise.all(parts.map((file, k) => capturePartSafely(job, cuts[k], cuts[k + 1], file, report)));
    if (workers > 1) {
      const list = path.join(outDir, `.${tag}_${name}_parts.txt`);
      fs.writeFileSync(list, parts.map(f => `file '${f.replace(/'/g, "'\\''")}'\n`).join(""));
      const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", dest], { stdio: "inherit" });
      fs.rmSync(list, { force: true });
      if (r.status !== 0) throw new Error("ffmpeg could not join the rendered parts (exit " + r.status + ")");
    }
  } finally { if (workers > 1) for (const f of parts) fs.rmSync(f, { force: true }); }
  const written = countFrames(dest);
  if (written != null && written !== frames) throw new Error(`Replay video has ${written} frames, expected ${frames}`);
  const wall = (Date.now() - t0) / 1000;
  const drawn = results.reduce((a, r) => a + r.drawn, 0);
  fs.writeFileSync(path.join(outDir, `${tag}_${name}_timeline.json`), JSON.stringify({ fps: FPS, frames, ...meta, sources: { data: path.relative(ROOT, dataPath), scene: "src/pbp_sim/broadcast/scene.html" } }, null, 1));
  timings[name] = { file: path.relative(ROOT, dest), started_at: startedAt, wall_seconds: +wall.toFixed(2), video_seconds: +(frames / FPS).toFixed(3), frames, fps: FPS,
    capture: [...new Set(results.map(r => r.mode))].join("+"), capture_notes: [...new Set(results.map(r => r.reason))], workers, cpu_cores: os.availableParallelism(), frames_drawn: drawn, frames_repeated: frames - drawn,
    frames_checked: written, width: job.w, height: job.h, truncated: !!maxSeconds, bytes: fs.statSync(dest).size };
  console.log(`${name}: ${frames} frames (${drawn} drawn, ${frames - drawn} repeats) in ${wall.toFixed(1)}s, ${workers} worker(s), ${timings[name].capture} -> ${dest}`);
}

async function stills() {
  timings.stills = {};
  for (const [sz, job] of [["1920x1080", JOBS.full], ["1080x1080", { mode: "full", w: 1080, h: 1080 }], ["hl_1920x1080", JOBS.highlight], ["hl_1080x1080", JOBS.square]]) {
  const { page, meta } = await openScene(job);
  timings.stills["phase_breakdown_" + sz] = { duration: meta.duration, ...meta.phase_breakdown, quick_beats: meta.quick_beats };
  for (const [k0, s] of Object.entries(meta.stills)) { if (sz.startsWith("hl") && !["highlight_cut", "callout_result", "result_hold", "next_setup"].includes(k0)) continue; const k = `${k0}_${sz}`;
    const t0 = Date.now(); const t = Math.round(s.t * FPS) / FPS;
    await page.evaluate(x => window.SLBroadcast.renderAt(x), t);
    const file = path.join(outDir, `${tag}_still_${k}.png`);
    await page.screenshot({ path: file, type: "png" });
    timings.stills[k] = { file: path.relative(ROOT, file), step: s.step, t_seconds: t, frame: Math.round(t * FPS), wall_seconds: +((Date.now() - t0) / 1000).toFixed(3) };
    console.log(`still ${k}: step ${s.step} @ ${t.toFixed(2)}s -> ${file}`);
  }
  await page.close();
  }
}

try {
  for (const n of order) { if (n === "stills") await stills(); else if (JOBS[n]) await encode(n); else throw new Error("unknown mode " + n); }
  fs.writeFileSync(timingsPath, JSON.stringify(timings, null, 1));
  console.log("timings ->", timingsPath);
} finally { await browser.close(); }
