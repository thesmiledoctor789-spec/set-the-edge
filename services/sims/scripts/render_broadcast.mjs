#!/usr/bin/env node
// Sunday Ledger Phase 11c broadcast replay capture (private, opt-in).
// Usage: node scripts/render_broadcast.mjs [all|full|highlight|square|stills] [--data PATH] [--out DIR] [--seconds N]
// Deterministic: each frame = SLBroadcast.renderAt(i/30); screenshots piped to ffmpeg (libx264, yuv420p, faststart).
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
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
const CAPTURE = opt("--capture", "canvas"); // canvas (toDataURL in one evaluate) | screenshot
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
  await page.goto(scene);
  const meta = await page.evaluate(o => window.SLBroadcast.setup(o), { data, mode: job.mode, width: job.w, height: job.h });
  return { page, meta };
}

async function encode(name) {
  const job = JOBS[name]; const t0 = Date.now(); const startedAt = new Date().toISOString();
  const { page, meta } = await openScene(job);
  const duration = maxSeconds ? Math.min(maxSeconds, meta.duration) : meta.duration;
  const frames = Math.round(duration * FPS);
  const dest = path.join(outDir, job.file);
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
    "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS), "-movflags", "+faststart", dest], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((res, rej) => ff.on("close", c => c === 0 ? res() : rej(new Error("ffmpeg exit " + c))));
  for (let i = 0; i < frames; i++) {
    let buf;
    if (CAPTURE === "canvas") {
      const b64 = await page.evaluate(t => { window.SLBroadcast.renderAt(t); return document.getElementById("stage").toDataURL("image/jpeg", 0.92).slice(23); }, i / FPS);
      buf = Buffer.from(b64, "base64");
    } else {
      await page.evaluate(t => window.SLBroadcast.renderAt(t), i / FPS);
      buf = await page.screenshot({ type: "jpeg", quality: 92 });
    }
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once("drain", r));
    if (i % 300 === 0) process.stdout.write(`${name}: frame ${i}/${frames} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);
  }
  ff.stdin.end(); await done; await page.close();
  const wall = (Date.now() - t0) / 1000;
  fs.writeFileSync(path.join(outDir, `${tag}_${name}_timeline.json`), JSON.stringify({ fps: FPS, frames, ...meta, sources: { data: path.relative(ROOT, dataPath), scene: "src/pbp_sim/broadcast/scene.html" } }, null, 1));
  timings[name] = { file: path.relative(ROOT, dest), started_at: startedAt, wall_seconds: +wall.toFixed(2), video_seconds: +(frames / FPS).toFixed(3), frames, fps: FPS, capture: CAPTURE, width: job.w, height: job.h, truncated: !!maxSeconds, bytes: fs.statSync(dest).size };
  console.log(`${name}: ${frames} frames in ${wall.toFixed(1)}s -> ${dest}`);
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
