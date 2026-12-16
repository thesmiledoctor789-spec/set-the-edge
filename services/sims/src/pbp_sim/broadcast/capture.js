/* Sunday Ledger replay capture helper. Loaded by scripts/render_broadcast.mjs before the scene's own scripts.
 * It does not change what a frame looks like: frame i is still SLBroadcast.renderAt(i / fps).
 *
 * Two things made the old capture slow, and both are handled here:
 *
 * 1. Every frame was turned into a JPEG inside the page, sent to Node as text, and decoded again by
 *    ffmpeg. Where the browser can encode H.264 itself (WebCodecs), frames are now compressed in the page
 *    on a separate thread and only the small compressed stream is sent to ffmpeg, which still writes the
 *    final file with the same settings as before. H.264 is tried first, then VP9 (every Chromium has it);
 *    a browser with neither uses the JPEG route.
 *
 * 2. A replay holds on still pictures a lot (result holds, cards, the pause before the next snap). The
 *    stage's 2D context is wrapped so a frame can first be listed as canvas commands only, with no pixels
 *    drawn. Two frames with the same command list are the same picture, so the second is not drawn again;
 *    the encoder is handed the previous picture.
 *
 * window.SLCapture.open({fps, width, height, prefer}) -> {mode: "h264" | "vp9" | "jpeg", reason}
 * window.SLCapture.pump(first, last, budgetMs)        -> {next, data, sizes, frames, drawn}   (h264, vp9)
 * window.SLCapture.run(first, last, quality, cap)     -> {jpeg, n, drawn}                 (jpeg)
 */
(function () {
  "use strict";
  const original = HTMLCanvasElement.prototype.getContext;
  let real = null, proxy = null, dry = false, log = [], made = 0;
  const ids = new WeakMap(); let nextId = 1;
  const PASS = new Set(["save", "restore", "measureText", "getLineDash", "getTransform", "getContextAttributes"]);
  const MAKE = new Set(["createLinearGradient", "createRadialGradient", "createConicGradient", "createPattern"]);

  function word(v) {
    const t = typeof v;
    if (t === "number") return String(v);
    if (t === "string") return "'" + v + "'";
    if (v == null || t === "boolean") return String(v);
    if (Array.isArray(v)) return "[" + v.map(word).join(",") + "]";
    if (v.__sl) return v.__sl;
    let id = ids.get(v); if (!id) { id = nextId++; ids.set(v, id); }
    return "#" + id; // images and canvases: the same object is the same picture
  }
  function stub(name, args) {
    // A gradient or pattern made while only listing commands: named by its order within the frame.
    const tag = "<" + name + made++ + ">";
    log.push(name + "(" + args.map(word).join(",") + ")=" + tag);
    return { __sl: tag, addColorStop(a, b) { log.push(tag + ".stop(" + a + ",'" + b + "')"); }, setTransform() { log.push(tag + ".transform"); } };
  }
  const wrappers = new Map();
  function wrapper(name) {
    let fn = wrappers.get(name);
    if (!fn) {
      fn = function (...args) {
        if (!dry) return real[name](...args);
        if (MAKE.has(name)) return stub(name, args);
        log.push(name + "(" + args.map(word).join(",") + ")");
        if (PASS.has(name)) return real[name](...args);
        return undefined;
      };
      wrappers.set(name, fn);
    }
    return fn;
  }
  const handler = {
    get(_, name) { const v = real[name]; return typeof v === "function" ? wrapper(name) : v; },
    set(_, name, v) {
      if (dry) { log.push(String(name) + "=" + word(v)); if (v === null || typeof v !== "object") real[name] = v; }
      else real[name] = v;
      return true;
    },
  };
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const ctx = original.call(this, kind, ...rest);
    if (this.id !== "stage" || kind !== "2d" || !ctx) return ctx;
    if (real !== ctx) { real = ctx; proxy = new Proxy(ctx, handler); }
    return proxy;
  };

  let fps = 30, ahead = null;
  function commandsAt(t) {
    dry = true; log = []; made = 0;
    try { window.SLBroadcast.renderAt(t); } finally { dry = false; }
    return log.join("\n");
  }
  function commands(i) { // remembers the one frame looked at beyond the current picture
    if (ahead && ahead.i === i) return ahead.sig;
    ahead = { i, sig: commandsAt(i / fps) };
    return ahead.sig;
  }
  const stage = () => document.getElementById("stage");

  // ---------- JPEG route ----------
  function run(first, last, quality, cap) {
    const sig = commands(first);
    window.SLBroadcast.renderAt(first / fps);
    const jpeg = stage().toDataURL("image/jpeg", quality).slice(23);
    let n = 1;
    while (first + n < last && n < cap && commands(first + n) === sig) n++;
    return { jpeg, n, drawn: 1 };
  }

  // ---------- in-page encoder route (H.264 or VP9) ----------
  let enc = null, parts = [], out = 0, failed = null, held = null, heldSig = null, sent = 0;
  const GOP = 150;
  const ROUTES = [
    { mode: "h264", codecs: ["avc1.640033", "avc1.640028", "avc1.4D4028", "avc1.42E028"], extra: { avc: { format: "annexb" } } },
    { mode: "vp9", codecs: ["vp09.00.40.08"], extra: {} },
  ];
  async function open(o) {
    fps = o.fps || 30; ahead = null;
    const prefer = o.prefer || "auto";
    if (prefer === "jpeg") return { mode: "jpeg", reason: "JPEG capture requested" };
    if (typeof VideoEncoder !== "function" || typeof VideoFrame !== "function") return { mode: "jpeg", reason: "This browser has no in-page video encoder" };
    const base = { width: o.width, height: o.height, framerate: fps, bitrate: 40e6, bitrateMode: "variable", latencyMode: "realtime" };
    let config = null, mode = null;
    for (const route of ROUTES) {
      if (prefer !== "auto" && prefer !== route.mode) continue;
      for (const codec of route.codecs) {
        try { const s = await VideoEncoder.isConfigSupported({ ...base, ...route.extra, codec }); if (s && s.supported) { config = { ...base, ...route.extra, codec }; mode = route.mode; break; } } catch (e) { /* try the next one */ }
      }
      if (config) break;
    }
    if (!config) return { mode: "jpeg", reason: "This browser cannot encode " + (prefer === "auto" ? "H.264 or VP9" : prefer) + " in the page" };
    parts = []; out = 0; failed = null; sent = 0; held = null; heldSig = null;
    enc = new VideoEncoder({
      output(chunk) { const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); parts.push(b); out++; },
      error(e) { failed = String(e && e.message || e); },
    });
    enc.configure(config);
    return { mode, reason: config.codec };
  }
  function base64(list) {
    let size = 0; for (const b of list) size += b.length;
    const all = new Uint8Array(size); let at = 0; for (const b of list) { all.set(b, at); at += b.length; }
    let s = ""; for (let i = 0; i < all.length; i += 32768) s += String.fromCharCode.apply(null, all.subarray(i, i + 32768));
    return btoa(s);
  }
  const tick = () => new Promise(r => setTimeout(r, 0));
  async function pump(first, last, budgetMs) {
    const t0 = performance.now(); let i = first, drawn = 0;
    while (i < last && performance.now() - t0 < budgetMs) {
      const sig = commands(i);
      if (!held || sig !== heldSig) {
        window.SLBroadcast.renderAt(i / fps);
        if (held) held.close();
        held = new VideoFrame(stage(), { timestamp: Math.round(i * 1e6 / fps) }); heldSig = sig; drawn++;
      }
      const frame = new VideoFrame(held, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      enc.encode(frame, { keyFrame: sent % GOP === 0 }); frame.close(); sent++; i++;
      if (failed) throw new Error("In-page video encoder failed: " + failed);
      while (enc.encodeQueueSize > 6 && !failed) await tick(); // do not let frames pile up in memory
    }
    if (i >= last) { await enc.flush(); if (held) { held.close(); held = null; } } else await tick();
    if (failed) throw new Error("In-page video encoder failed: " + failed);
    const list = parts; parts = [];
    return { next: i, data: base64(list), sizes: list.map(b => b.length), frames: out, sent, drawn };
  }
  function close() { try { if (held) held.close(); if (enc && enc.state !== "closed") enc.close(); } catch (e) { /* already closed */ } enc = null; held = null; }

  window.SLCapture = { open, pump, run, close, commandsAt };
})();
