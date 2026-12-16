/* Sunday Ledger broadcast replay — Canvas renderer (Phase 11c revision).
 * window.SLBroadcast.setup({data, mode:'full'|'highlight', width, height}) -> Promise<meta>
 * window.SLBroadcast.renderAt(seconds)  (pure function of t; deterministic)
 * Overlay sync comes from SLTimeline.syncAt: badge/ticker/stats/WP/score switch exactly at play result.
 * Player dots, routes, ball flight fractions are ILLUSTRATIVE. Camera is fixed: full field always visible. */
(function () {
  "use strict";
  const TL = window.SLTimeline;
  const BASE = { forest: "#1E3A2F", forest2: "#16301F", cream: "#F3F1E7", cream2: "#E8E4D3", orange: "#C8643B",
    ink: "#1B2A22", mute: "#6B7466", los: "#3B82D6", first: "#F2D21B", grass1: "#3E6A47", grass2: "#447350", line: "rgba(243,241,231,0.86)" };
  // A holiday or primetime game swaps these (data.theme, from src/game_theme.py); every other game keeps BASE.
  const C = Object.assign({}, BASE);
  const rgba = (hex, a) => { const n = parseInt(String(hex).slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
  const ca = a => rgba(C.cream, a), fa = a => rgba(C.forest, a), oa = a => rgba(C.orange, a);
  const TEAM_COLORS = { ARI: "#97233F", ATL: "#A71930", BAL: "#241773", BUF: "#00338D", CAR: "#0085CA", CHI: "#0B162A", CIN: "#FB4F14", CLE: "#311D00", DAL: "#041E42", DEN: "#FB4F14", DET: "#0076B6", GB: "#203731", HOU: "#03202F", IND: "#002C5F", JAX: "#006778", KC: "#E31837", LV: "#2B2B2B", LAC: "#0080C6", LA: "#003594", LAR: "#003594", MIA: "#008E97", MIN: "#4F2683", NE: "#002244", NO: "#9F8958", NYG: "#0B2265", NYJ: "#125740", PHI: "#004C54", PIT: "#2B2B2B", SF: "#AA0000", SEA: "#002244", TB: "#D50A0A", TEN: "#0C2340", WAS: "#5A1414" };
  const TEAM_ALT = { LV: "#A5ACAF", SF: "#B3995D", PIT: "#FFB612", CHI: "#C83803", CLE: "#FF3C00" };
  const SERIF = '"DejaVu Serif", Georgia, serif', SANS = '"DejaVu Sans", system-ui, sans-serif', MONO = '"DejaVu Sans Mono", monospace';
  const OUTCOME = { TD: "Touchdown", TOUCHDOWN: "Touchdown", FG: "Field goal", FIELD_GOAL: "Field goal", MISSED_FG: "Missed field goal", FG_MISSED: "Missed field goal",
    PUNT: "Punt", INT: "Interception", INTERCEPTION: "Interception", FUMBLE: "Fumble lost", DOWNS: "Turnover on downs", TURNOVER_ON_DOWNS: "Turnover on downs",
    END_HALF: "End of half", HALF: "End of half", END_GAME: "End of game", GAME: "End of game", SAFETY: "Safety" };

  let S = null;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, f) => a + (b - a) * f;
  const ease = f => { f = clamp(f, 0, 1); return f * f * (3 - 2 * f); };
  const easeOut = f => { f = clamp(f, 0, 1); return 1 - (1 - f) * (1 - f); };
  const seg01 = (f, a, b) => clamp((f - a) / (b - a), 0, 1);
  const color = t => TEAM_COLORS[t] || "#3D4A3F";
  const alt = t => TEAM_ALT[t] || C.cream;
  function loadImg(src) { return new Promise(res => { if (!src || typeof src !== "string") return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }); }
  // ---------- field ----------
  function quad(ctx, P, pts, fill) { ctx.beginPath(); pts.forEach((p, i) => { const q = P(p[0], p[1], p[2]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
  function line3(ctx, P, a, b, stroke, w) { const p = P(a[0], a[1], a[2]), q = P(b[0], b[1], b[2]); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.strokeStyle = stroke; ctx.lineWidth = w * (p[2] + q[2]) / 2; ctx.stroke(); }

  function drawField(ctx, L, P, owners, play) {
    // apron
    quad(ctx, P, [[-16, -6], [116, -6], [116, 59.3], [-16, 59.3]], "#2F5639");
    for (let x = 0; x < 100; x += 5) quad(ctx, P, [[x, 0], [x + 5, 0], [x + 5, 53.333], [x, 53.333]], (x / 5) % 2 ? C.grass2 : C.grass1);
    [["left", -10, 0], ["right", 100, 110]].forEach(([side, a, b]) => {
      const team = owners[side];
      quad(ctx, P, [[a, 0], [b, 0], [b, 53.333], [a, 53.333]], color(team));
      // diagonal stripes for texture
      ctx.save(); ctx.globalAlpha = 0.08;
      for (let y = 0; y < 53; y += 4) line3(ctx, P, [a, y], [b, y + 4], C.cream, 2);
      ctx.restore();
      drawEndZoneLabel(ctx, P, team, (a + b) / 2);
    });
    // outline + yard lines
    ctx.save();
    for (let x = 0; x <= 100; x += 5) line3(ctx, P, [x, 0], [x, 53.333], C.line, x % 10 === 0 ? 3.2 : 2.2);
    line3(ctx, P, [-10, 0], [110, 0], C.cream, 5); line3(ctx, P, [-10, 53.333], [110, 53.333], C.cream, 5);
    line3(ctx, P, [-10, 0], [-10, 53.333], C.cream, 4); line3(ctx, P, [110, 0], [110, 53.333], C.cream, 4);
    for (let x = 1; x < 100; x++) {
      if (x % 5 === 0) continue;
      [[0.4, 1.2], [52.1, 52.9], [22.9, 23.6], [29.7, 30.4]].forEach(([y0, y1]) => line3(ctx, P, [x, y0], [x, y1], C.line, 1.8));
    }
    // two-point marks
    line3(ctx, P, [2, 26.4], [2, 26.9], C.line, 2); line3(ctx, P, [98, 26.4], [98, 26.9], C.line, 2);
    ctx.restore();
    // yard numbers (near & far)
    for (let x = 10; x <= 90; x += 10) {
      const n = String(Math.min(x, 100 - x));
      [[9, true], [44.3, false]].forEach(([y, flip]) => {
        const p = P(x, y); const s = p[2] * L.field.ppy * 2.0;
        ctx.save(); ctx.translate(p[0], p[1]); ctx.scale(1, 0.62 + 0.38 * p[2]); if (flip) ctx.rotate(Math.PI);
        ctx.fillStyle = ca(0.82); ctx.font = `bold ${s.toFixed(1)}px ${SANS}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(n, 0, 0);
        if (x !== 50) { const ar = (x < 50) !== flip ? -1 : 1; const w = ctx.measureText(n).width / 2 + s * 0.28; ctx.beginPath(); ctx.moveTo(ar * w, -s * 0.12); ctx.lineTo(ar * (w + s * 0.24), 0); ctx.lineTo(ar * w, s * 0.12); ctx.fill(); }
        ctx.restore();
      });
    }
    // midfield ledger mark
    const m = P(50, 26.667), art = S.theme && S.theme.midfield && S.art.hero;
    if (art) { const h = L.field.ppy * 9 * m[2], w = h * art.width / art.height; ctx.save(); ctx.globalAlpha = 0.92; ctx.translate(m[0], m[1]); ctx.scale(1, 0.62); ctx.drawImage(art, -w / 2, -h / 2, w, h); ctx.restore(); }
    else drawMarkFlat(ctx, m[0], m[1], L.field.ppy * 4.2 * m[2], 0.45);
  }
  function drawEndZoneLabel(ctx, P, team, x) {
    const p = P(x, 26.667); const logo = S.logos[team];
    ctx.save(); ctx.translate(p[0], p[1]); ctx.scale(1, 0.55 + 0.45 * p[2]);
    const h = S.L.field.ppy * 7.2 * p[2];
    if (logo) { const r = logo.width / logo.height; ctx.globalAlpha = 0.95; ctx.drawImage(logo, -h * r / 2, -h / 2, h * r, h); }
    else { ctx.rotate(x < 50 ? -Math.PI / 2 : Math.PI / 2); ctx.fillStyle = C.cream; ctx.font = `bold ${(h * 0.95).toFixed(1)}px ${SERIF}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(team, 0, 0); }
    ctx.restore();
  }
  function drawGoalpost(ctx, P, x) {
    const gy = 26.667, half = 3.08, cb = 3.33, top = 11.5;
    line3(ctx, P, [x, gy, 0], [x, gy, cb], "#E9C93A", 4);
    line3(ctx, P, [x, gy - half, cb], [x, gy + half, cb], "#E9C93A", 4);
    line3(ctx, P, [x, gy - half, cb], [x, gy - half, top], "#E9C93A", 3.4);
    line3(ctx, P, [x, gy + half, cb], [x, gy + half, top], "#E9C93A", 3.4);
  }

  // ---------- mark ----------
  function markPath(ctx, x, y, s) {
    const k = s / 64; const q = (a, b, c) => [x + a * k, y + b * k, x + c * k];
    ctx.beginPath(); ctx.moveTo(x + 13.16 * k, y + 45.19 * k);
    ctx.quadraticCurveTo(x + 18.81 * k, y + 13.16 * k, x + 50.84 * k, y + 18.81 * k);
    ctx.quadraticCurveTo(x + 45.19 * k, y + 50.84 * k, x + 13.16 * k, y + 45.19 * k); ctx.closePath(); void q;
  }
  // The Set the Edge app icon: cream X's and O's and an orange route arrow on a green square with an
  // orange edge (the edge keeps it visible on the dark footer). Same drawing as
  // artifacts/sunday-ledger-public/public/set-the-edge-icon.svg.
  function drawMark(ctx, x, y, s) {
    const k = s / 40, GREEN = "#163F33", CREAM = "#FCF9F1", ORANGE = "#D9652A"; ctx.save(); ctx.translate(x, y);
    rr(ctx, 0, 0, s, s, 9 * k); ctx.fillStyle = GREEN; ctx.fill();
    rr(ctx, 0.8 * k, 0.8 * k, s - 1.6 * k, s - 1.6 * k, 8.2 * k); ctx.strokeStyle = ORANGE; ctx.lineWidth = 1.6 * k; ctx.stroke();
    ctx.translate(4.5 * k, 4.5 * k); ctx.scale(0.775 * k, 0.775 * k); ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = CREAM; ctx.lineWidth = 2.7;
    [[6.5, 18.5], [14.5, 10.5], [25, 6.5]].forEach(c => { ctx.beginPath(); ctx.moveTo(c[0] - 2.7, c[1] - 2.7); ctx.lineTo(c[0] + 2.7, c[1] + 2.7); ctx.moveTo(c[0] + 2.7, c[1] - 2.7); ctx.lineTo(c[0] - 2.7, c[1] + 2.7); ctx.stroke(); });
    [[8.5, 29], [17, 22.5], [26, 18]].forEach(c => { ctx.beginPath(); ctx.arc(c[0], c[1], 3.1, 0, Math.PI * 2); ctx.stroke(); });
    ctx.strokeStyle = ORANGE; ctx.lineWidth = 3.2; ctx.beginPath(); ctx.moveTo(13, 36.5); ctx.quadraticCurveTo(31, 35.5, 34, 14); ctx.stroke();
    ctx.fillStyle = ORANGE; ctx.beginPath(); ctx.moveTo(34.2, 5.5); ctx.lineTo(39.2, 15.1); ctx.lineTo(28, 13.7); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function drawMarkFlat(ctx, cx, cy, s, a) { ctx.save(); ctx.globalAlpha = a; ctx.translate(cx, cy); ctx.scale(1, 0.55); markPath(ctx, -s / 2, -s / 2, s); ctx.fillStyle = C.cream; ctx.fill(); ctx.restore(); }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

  // ---------- formations (illustrative) ----------
  function formation(p) {
    if (S.forms[p.i]) return S.forms[p.i];
    const r = p.row, h = TL.hash(r.step), yl = +r.yardline, dist = +r.distance;
    const heavy = yl <= 3 || (dist <= 1 && +r.down >= 3);
    const passy = p.kind === "scramble" || p.kind === "pass" || p.kind === "incomplete" || p.kind === "int" || p.kind === "sack";
    const gun = !heavy && (passy || dist >= 7) && p.kind !== "punt" && p.kind !== "fg";
    const M = 26.667, off = [], def = [];
    // offense: [dxBehind, y, role]
    [-2.6, -1.3, 0, 1.3, 2.6].forEach(d => off.push([0.9, M + d, "OL"]));
    if (p.kind === "punt") { off.push([14, M, "P"], [1, M - 4.2, "TE"], [1, M + 4.2, "TE"], [0.5, 3, "WR"], [0.5, 50.3, "WR"], [5, M + 2, "RB"]); }
    else if (p.kind === "fg") { off.push([7, M, "K"], [7, M + 1.2, "QB"], [1, M - 4.2, "TE"], [1, M + 4.2, "TE"], [1.2, M - 5.4, "TE"], [1.2, M + 5.4, "TE"]); }
    else {
      off.push([gun ? 5 : 1.2, M, "QB"]);
      if (heavy) off.push([1, M - 4, "TE"], [1, M + 4, "TE"], [4, M, "FB"], [7, M, "RB"], [1, 12, "WR"]);
      else off.push([1, M + 4, "TE"], [gun ? 5 : 7, gun ? M - 2 : M, "RB"], [1, 6 + (h % 3), "WR"], [1.2, 47 - (h % 4), "WR"], [1.4, 38, "WR"]);
    }
    // defense coverage profile
    const defTeam = r.team === S.data.home ? S.data.away : S.data.home;
    const cov = (S.data.coverage || {})[defTeam] || {};
    const shr = Number.isFinite(+cov.single_high_rate) && cov.single_high_rate !== null ? +cov.single_high_rate : null;
    const bc = Number.isFinite(+cov.box_count) && cov.box_count !== null ? +cov.box_count : null;
    const single = shr === null ? (h % 2 === 0) : ((h % 1000) / 1000 < shr);
    let box = bc === null ? (gun ? 6 : 7) : Math.round(bc + (gun ? -0.4 : 0.4) + ((h >> 3) % 3 - 1) * 0.34);
    if (heavy) box = 8; box = clamp(box, 5, 8);
    if (p.kind === "punt") { box = 6; }
    [-3.2, -1.1, 1.1, 3.2].forEach(d => def.push([-1, M + d, "DL"]));
    const lbs = box - 4; for (let k = 0; k < lbs; k++) def.push([-4.5, M + (k - (lbs - 1) / 2) * 3.4, "LB"]);
    const saf = single ? 1 : 2; const dbs = 11 - box - saf;
    if (single) def.push([-13, M, "S"]); else def.push([-12, M - 9, "S"], [-12, M + 9, "S"]);
    const cs = [[-6, 7], [-6, 46.3], [-5, 38], [-5, 15], [-4, 30]];
    for (let k = 0; k < dbs; k++) def.push([cs[k][0], cs[k][1], "CB"]);
    if (p.kind === "punt") def[def.length - 1] = [-(clamp(p.nextLos != null ? Math.abs(p.nextLos - p.los) : 42, 30, 55)), M, "PR"];
    const f = { off, def, gun, heavy, single, box, covSourced: shr !== null || bc !== null };
    // target receiver / carrier index
    const wr = off.map((o, k) => [o, k]).filter(([o]) => o[2] === "WR" || o[2] === "TE");
    f.target = wr.length ? wr[h % wr.length][1] : 6;
    f.rb = Math.max(0, off.findIndex(o => o[2] === "RB"));
    f.qb = Math.max(0, off.findIndex(o => o[2] === "QB"));
    f.lane = M + [0, 2.5, -2.5, 6, -6, 9, -9][h % 7];
    S.forms[p.i] = f; return f;
  }

  // ball + carrier positions for a play at action fraction f (0..1)
  function playState(p, f) {
    const F = formation(p), d = p.dir, los = p.los, PH = p.phases || TL.PHASE, M = 26.667;
    const toAbs = o => [los - d * o[0], o[1]];
    const offPos = F.off.map(toAbs), defPos = F.def.map(o => [los - d * o[0], o[1]]);
    const snap = seg01(f, 0, PH.snap), act = seg01(f, PH.snap, PH.end);
    const ys = +p.row.yards || 0;
    let ball = [los, M, 0.3], carrier = null, carrierName = null, target = null, air = null;
    const names = S.idx.names;
    const nm = id => (names[String(id)] || {}).player_name;
    let interceptionPoint = null;
    if (f >= PH.snap) {
      if (p.kind === "pass" || p.kind === "int" || p.kind === "incomplete") {
        const qb = offPos[F.qb]; const tr = offPos[F.target];
        const drop = F.gun ? 1.5 : 5;
        const qbx = qb[0] - d * drop * ease(seg01(f, PH.snap, PH.throw));
        offPos[F.qb] = [qbx, qb[1]];
        // illustrative flight fraction of measured result yards; not observed air yards
        const airY = p.kind === "pass" ? (p.row.event === "touchdown" ? Math.min(Math.abs(p.endX - los), Math.max(6, ys * 0.7)) : Math.max(3, ys * 0.62)) : 14 + (TL.hash(p.row.step) % 9);
        const cx = los + d * airY, cy = clamp(tr[1] + (M - tr[1]) * 0.35, 4, 49);
        const rf = ease(seg01(f, PH.snap, PH.catch));
        let rx = lerp(tr[0], cx, rf), ry = lerp(tr[1], cy, rf);
        if (p.kind === "pass" && f > PH.catch) { const yf = easeOut(seg01(f, PH.catch, PH.end)); rx = lerp(cx, p.endX, yf); ry = lerp(cy, clamp(cy + (M - cy) * 0.3, 3, 50), yf); }
        offPos[F.target] = [rx, ry];
        if (f < PH.throw) ball = [qbx, qb[1], 1.6];
        else if (f < PH.catch) { const a = seg01(f, PH.throw, PH.catch); const h = 3 + airY * 0.18; ball = [lerp(qbx, cx, a), lerp(qb[1], cy, a), 1.8 + Math.sin(a * Math.PI) * h]; air = { from: [qbx, qb[1]], to: [cx, cy], a, h }; }
        else if (p.kind === "incomplete") { const a = seg01(f, PH.catch, PH.end); ball = [cx + d * a * 2, cy, Math.max(0, 1.6 - a * 2)]; }
        else ball = [offPos[F.target][0], offPos[F.target][1], 1.2];
        carrier = F.target; carrierName = nm(p.row.receiver_id); target = [cx, cy];
        if (p.kind === "int") {
          carrier = null; carrierName = "INT";
          interceptionPoint = [cx, cy];
          if (f >= PH.catch) ball = [cx, cy, 1.2];
        }
        if (p.kind === "incomplete") carrierName = null;
      } else if (p.kind === "penalty") {
        ball = [los, M, 0.3]; carrierName = null;
      } else if (p.kind === "sack" || p.kind === "kneel" || p.kind === "scramble") {
        const qb = offPos[F.qb]; const bx = lerp(qb[0], p.endX, ease(act)); offPos[F.qb] = [bx, qb[1]]; ball = [bx, qb[1], 1.3]; carrier = F.qb; if (p.kind === "scramble") carrierName = S.idx.qb[p.row.team];
      } else if (p.kind === "punt" || p.kind === "fg") {
        const kx = los - d * (p.kind === "punt" ? 14 : 7);
        const land = p.kind === "fg" ? (d > 0 ? 110 : -10) : (p.nextLos != null ? p.nextLos : los + d * 42);
        const a = seg01(f, PH.throw - 0.08, PH.end); const H = p.kind === "fg" ? 16 : 22;
        ball = f < PH.throw - 0.08 ? [lerp(los, kx, ease(seg01(f, PH.snap, PH.throw - 0.1))), M, 0.6] : [lerp(kx, land, a), M + (p.kind === "fg" && p.row.event === "field_goal_missed" ? a * 5 : 0), Math.max(0.3, Math.sin(a * Math.PI * (p.kind === "fg" ? 0.62 : 1)) * H + (p.kind === "fg" ? a * 6 : 0))];
        air = f >= PH.throw - 0.08 ? { from: [kx, M], to: [land, M], a, h: H, kick: true } : null;
      } else { // run
        const rb = offPos[F.rb], hand = seg01(f, PH.snap, PH.snap + 0.1);
        const qb = offPos[F.qb];
        const rf = seg01(f, PH.snap + 0.06, PH.end);
        const mx = lerp(rb[0], los + d * 0.8, ease(seg01(rf, 0, 0.35)));
        let x, y;
        if (rf < 0.35) { x = mx; y = lerp(rb[1], F.lane, ease(rf / 0.35)); }
        else { const k = easeOut(seg01(rf, 0.35, 1)); x = lerp(los + d * 0.8, p.endX, k); y = lerp(F.lane, F.lane + (F.lane - M) * 0.4, k); }
        offPos[F.rb] = [x, y]; offPos[F.qb] = [qb[0] - d * 1.2 * hand, qb[1]];
        ball = hand < 1 ? [lerp(qb[0], x, hand), lerp(qb[1], y, hand), 1.2] : [x, y, 1.1];
        carrier = F.rb; carrierName = nm(p.row.rusher_id);
      }
      // blockers & routes
      offPos.forEach((o, k) => {
        const role = F.off[k][2]; if (k === carrier || k === F.qb) return;
        if (role === "OL") offPos[k] = [o[0] + d * (p.kind === "run" ? 1.2 : -1.4) * ease(act), o[1]];
        if ((role === "WR" || role === "TE") && k !== F.target) offPos[k] = [o[0] + d * (role === "TE" ? 4 : 11) * ease(act), o[1] + (M - o[1]) * 0.18 * ease(act)];
        if (role === "FB" || role === "RB") offPos[k] = [o[0] + d * 3 * ease(act), o[1]];
      });
      // defense: read, pursue, tackle at the result spot
      const bx = ball[0], by = ball[1];
      const dists = defPos.map((q, k) => [Math.hypot(q[0] - bx, q[1] - by), k]).sort((a, b) => a[0] - b[0]);
      const tacklers = new Set([dists[0][1], dists[1] && dists[1][1]]);
      defPos.forEach((q, k) => {
        const pf = ease(seg01(f, PH.snap + 0.08, PH.end));
        const w = tacklers.has(k) ? 0.92 : (F.def[k][2] === "DL" ? 0.4 : 0.55);
        const tx = lerp(q[0], bx, w * pf), ty = lerp(q[1], by + (k % 2 ? 0.9 : -0.9), w * pf);
        defPos[k] = [tx, ty];
      });
      if (target && ["pass", "int", "incomplete"].includes(p.kind)) {
        // Coverage is illustrative; keep a DB matched to the intended receiver,
        // with a second defender closing according to single/two-high spacing.
        const cover = F.def.map((q,k) => [q,k]).filter(([q]) => ["CB","S"].includes(q[2]))
          .sort((a,b) => Math.abs(a[0][1]-target[1])-Math.abs(b[0][1]-target[1]));
        cover.slice(0,2).forEach(([q,k], rank) => {
          const initial = toAbs(q), close = ease(seg01(f, PH.snap, rank ? PH.end : PH.catch));
          const offset = p.kind === "int" && !rank ? 0 : (rank ? (F.single ? 3 : 2) : 1.2);
          defPos[k] = [lerp(initial[0], target[0], close), lerp(initial[1], target[1]+offset, close)];
        });
        if (interceptionPoint && cover.length && f >= PH.catch) {
          defPos[cover[0][1]] = interceptionPoint;
          offPos[F.target] = [interceptionPoint[0] - d * 1.2, interceptionPoint[1]+1.2];
        }
      }
    } else {
      // pre-snap motion: settle into stance
      const s = f < 0 ? 0 : 1 - ease(snap); // f<0: settled stance (next-setup / cards / quick beats)
      offPos.forEach((o, k) => { offPos[k] = [o[0] - d * s * 2.5, o[1]]; });
      defPos.forEach((o, k) => { defPos[k] = [o[0] + d * s * 2.0, o[1]]; });
    }
    return { offPos, defPos, ball, carrier, carrierName, target, air, F };
  }

  // ---------- overlay helpers ----------
  function text(ctx, s, x, y, font, fill, align, base) { ctx.font = font; ctx.fillStyle = fill; ctx.textAlign = align || "left"; ctx.textBaseline = base || "alphabetic"; ctx.fillText(s, x, y); }
  function fitFont(ctx, s, w, size, weight, fam) { let z = size; ctx.font = `${weight} ${z}px ${fam}`; while (z > 11 && ctx.measureText(s).width > w) { z -= 1; ctx.font = `${weight} ${z}px ${fam}`; } return ctx.font; }
  // A team logo with a thin light outline that follows its shape, made once per logo. The logos used to
  // sit on a cream square; the outline keeps a dark logo readable on a dark panel with no box behind it.
  const OUTLINE_PAD = 0.07;
  function outlined(img) {
    const side = 320, pad = Math.round(side * OUTLINE_PAD), fit = side - 2 * pad;
    const cv = document.createElement("canvas"); cv.width = side; cv.height = side;
    const g = cv.getContext("2d"), r = img.width / img.height, w = r >= 1 ? fit : fit * r, h = r >= 1 ? fit / r : fit;
    g.shadowColor = "rgba(255,255,255,0.95)"; g.shadowBlur = side * 0.022;
    for (let i = 0; i < 4; i++) g.drawImage(img, (side - w) / 2, (side - h) / 2, w, h);   // repeated: a firm edge, not a glow
    g.shadowColor = "transparent"; g.shadowBlur = 0; g.drawImage(img, (side - w) / 2, (side - h) / 2, w, h);
    return cv;
  }
  function teamChip(ctx, team, x, y, s) {
    const logo = S.logos[team];
    if (logo) {
      const mark = S.outlined[team] || (S.outlined[team] = outlined(logo));
      const d = s * 1.06; ctx.drawImage(mark, x + s / 2 - d / 2, y + s / 2 - d / 2, d, d);
    } else {
      rr(ctx, x, y, s, s, s * 0.18); ctx.fillStyle = color(team); ctx.fill(); ctx.strokeStyle = alt(team); ctx.lineWidth = 2; rr(ctx, x + 3, y + 3, s - 6, s - 6, s * 0.14); ctx.stroke(); text(ctx, team, x + s / 2, y + s / 2 + 1, `bold ${Math.round(s * 0.38)}px ${SERIF}`, C.cream, "center", "middle"); }
  }
  function shadowBoxDirect(ctx, x, y, w, h, r, fill) { ctx.save(); ctx.shadowColor = "rgba(20,30,22,0.22)"; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4; rr(ctx, x, y, w, h, r); ctx.fillStyle = fill; ctx.fill(); ctx.restore(); }
  // The soft shadow under the scoreboard, panels and ticker was most of the cost of drawing a frame, and
  // those boxes never move. Each shadow is drawn once on its own (the box itself is pushed off the sprite,
  // its shadow offset back onto it) and stamped on later frames at whole-pixel offsets, so nothing is
  // resampled; the box is then filled as before. Anything drawn faded or transformed takes the direct path.
  const SHADOW_PAD = 40, SHADOW_FAR = 8192, shadowCache = new Map();
  function shadowBox(ctx, x, y, w, h, r, fill) {
    if (typeof fill !== "string" || ctx.globalAlpha !== 1 || !ctx.getTransform().isIdentity) return shadowBoxDirect(ctx, x, y, w, h, r, fill);
    const key = [x, y, w, h, r, fill].join("|"), ox = Math.floor(x) - SHADOW_PAD, oy = Math.floor(y) - SHADOW_PAD;
    let sprite = shadowCache.get(key);
    if (!sprite) {
      if (shadowCache.size > 64) shadowCache.clear();
      sprite = document.createElement("canvas"); sprite.width = Math.ceil(w) + 2 * SHADOW_PAD + 1; sprite.height = Math.ceil(h) + 2 * SHADOW_PAD + 1;
      const sc = sprite.getContext("2d");
      sc.shadowColor = "rgba(20,30,22,0.22)"; sc.shadowBlur = 14; sc.shadowOffsetX = SHADOW_FAR; sc.shadowOffsetY = 4;
      rr(sc, x - ox - SHADOW_FAR, y - oy, w, h, r); sc.fillStyle = fill; sc.fill();
      shadowCache.set(key, sprite);
    }
    ctx.drawImage(sprite, ox, oy);
    rr(ctx, x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
  }
  function drawScoreboard(ctx, L, st) {
    const b = L.board, D = S.data, sq = L.sq;
    shadowBox(ctx, b.x, b.y, b.w, b.h, 14, C.forest);
    const cw = sq ? 170 : 200, mid = b.x + b.w / 2;
    rr(ctx, mid - cw / 2, b.y + 8, cw, b.h - 16, 9); ctx.fillStyle = C.cream; ctx.fill();
    text(ctx, st.qLabel, mid, b.y + b.h * 0.36, `bold ${sq ? 20 : 22}px ${SANS}`, C.orange, "center", "middle");
    text(ctx, st.clock, mid, b.y + b.h * 0.68, `bold ${sq ? 26 : 30}px ${MONO}`, C.forest, "center", "middle");
    [[D.away, st.away, -1], [D.home, st.home, 1]].forEach(([team, score, side]) => {
      const chip = b.h - 20; const x0 = side < 0 ? b.x + 12 : b.x + b.w - 12 - chip;
      teamChip(ctx, team, x0, b.y + 10, chip);
      const ax = side < 0 ? x0 + chip + 14 : x0 - 14;
      text(ctx, team, ax, b.y + b.h / 2 + 1, `bold ${sq ? 32 : 36}px ${SERIF}`, C.cream, side < 0 ? "left" : "right", "middle");
      if (st.timeouts && st.timeouts[team] != null)
        text(ctx, "TO " + st.timeouts[team], ax, b.y + b.h - 10,
          `bold ${sq ? 11 : 13}px ${SANS}`, C.cream, side < 0 ? "left" : "right", "middle");
      const sx = side < 0 ? mid - cw / 2 - 20 : mid + cw / 2 + 20;
      if (st.flash && st.flashTeam === team) { ctx.save(); ctx.globalAlpha = st.flash; rr(ctx, side < 0 ? sx - 100 : sx - 8, b.y + 8, 108, b.h - 16, 8); ctx.fillStyle = C.orange; ctx.fill(); ctx.restore(); }
      text(ctx, String(score), sx, b.y + b.h / 2 + 2, `bold ${sq ? 50 : 58}px ${MONO}`, C.cream, side < 0 ? "right" : "left", "middle");
      if (st.poss === team) {
        const px = side < 0 ? sx - (sq ? 96 : 110) : sx + (sq ? 96 : 110), py = b.y + b.h / 2;
        ctx.save(); ctx.translate(px, py); ctx.rotate(-0.5); ctx.beginPath(); ctx.ellipse(0, 0, 11, 6.5, 0, 0, Math.PI * 2); ctx.fillStyle = C.orange; ctx.fill();
        ctx.strokeStyle = C.cream; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(4, 0); ctx.stroke(); ctx.restore();
      }
    });
    ctx.fillStyle = color(D.away); ctx.fillRect(b.x + 14, b.y + b.h - 5, b.w / 2 - 28, 3);
    ctx.fillStyle = color(D.home); ctx.fillRect(mid + 14, b.y + b.h - 5, b.w / 2 - 28, 3);
  }

  function drawWP(ctx, L, st) {
    const w = L.wp, D = S.data, plays = S.allPlays, sq = L.sq;
    shadowBox(ctx, w.x, w.y, w.w, w.h, 12, ca(0.97));
    const lead = st.wp >= 0.5 ? D.home : D.away, lv = st.wp >= 0.5 ? st.wp : 1 - st.wp;
    const hw = sq ? 0 : 210;
    if (!sq) {
      text(ctx, "WIN PROBABILITY", w.x + 18, w.y + 30, `bold 15px ${SANS}`, C.mute, "left", "middle");
      text(ctx, lead, w.x + 18, w.y + 68, `bold 30px ${SERIF}`, color(lead), "left", "middle");
      text(ctx, (lv * 100).toFixed(1) + "%", w.x + 18, w.y + 112, `bold 42px ${MONO}`, C.orange, "left", "middle");
    } else {
      text(ctx, "WIN PROB", w.x + 12, w.y + 18, `bold 13px ${SANS}`, C.mute, "left", "middle");
      text(ctx, lead + " " + (lv * 100).toFixed(1) + "%", w.x + w.w - 12, w.y + 18, `bold 20px ${MONO}`, C.orange, "right", "middle");
    }
    const lx = w.x + hw + 34, rx = w.x + w.w - 18, ty = w.y + (sq ? 36 : 16), by = w.y + w.h - (sq ? 20 : 22);
    const yOf = v => by - v * (by - ty);
    ctx.fillStyle = fa(0.05); ctx.fillRect(lx, ty, rx - lx, by - ty);
    ctx.setLineDash([4, 5]); ctx.strokeStyle = fa(0.35); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(lx, yOf(0.5)); ctx.lineTo(rx, yOf(0.5)); ctx.stroke(); ctx.setLineDash([]);
    text(ctx, D.home, lx - 6, ty + 2, `bold 13px ${SANS}`, color(D.home), "right", "top");
    text(ctx, D.away, lx - 6, by, `bold 13px ${SANS}`, color(D.away), "right", "bottom");
    const n = plays.length, xOf = k => lx + (rx - lx) * (k / Math.max(1, n));
    for (let k = 1; k < n; k++) if (+plays[k].quarter !== +plays[k - 1].quarter) {
      const x = xOf(k); ctx.fillStyle = fa(0.25); ctx.fillRect(x, ty, 1, by - ty);
      text(ctx, +plays[k].quarter >= 5 ? "OT" : "Q" + plays[k].quarter, x + 4, by + 3, `13px ${SANS}`, C.mute, "left", "top");
    }
    text(ctx, "Q1", lx + 4, by + 3, `13px ${SANS}`, C.mute, "left", "top");
    const pts = [[xOf(0), yOf(+D.official_home_win_probability || 0.5)]];
    for (let k = 0; k < st.wpUpto; k++) pts.push([xOf(k + 1), yOf(+plays[k].home_wp_after)]);
    pts.push([st.wpUpto === 0 && st.wpFrac === 0 ? xOf(0) : lerp(xOf(st.wpUpto), xOf(st.wpUpto + 1), st.wpFrac), yOf(st.wp)]);
    ctx.save(); ctx.beginPath(); ctx.moveTo(pts[0][0], yOf(0.5)); pts.forEach(p => ctx.lineTo(p[0], p[1])); ctx.lineTo(pts[pts.length - 1][0], yOf(0.5)); ctx.closePath();
    ctx.fillStyle = oa(0.18); ctx.fill();
    ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.strokeStyle = C.forest; ctx.lineWidth = sq ? 2.2 : 2.8; ctx.lineJoin = "round"; ctx.stroke();
    const e = pts[pts.length - 1]; ctx.beginPath(); ctx.arc(e[0], e[1], 5.5, 0, Math.PI * 2); ctx.fillStyle = C.orange; ctx.fill(); ctx.strokeStyle = C.cream; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
  }

  const GROUPS = [
    { key: "passing", label: "PASSING", cols: [["C/ATT", r => Math.round(r.passing_completions) + "/" + Math.round(r.passing_attempts), 1.5], ["YDS", r => Math.round(r.passing_yards), 1.1], ["TD", r => Math.round(r.passing_tds), 0.8], ["INT", r => Math.round(r.interceptions), 0.8], ["SK", r => Math.round(r.sacks_taken), 0.8]], empty: "No dropbacks yet" },
    { key: "rushing", label: "RUSHING", cols: [["CAR", r => Math.round(r.carries), 1], ["YDS", r => Math.round(r.rushing_yards), 1], ["TD", r => Math.round(r.rushing_tds), 1]], empty: "No carries yet" },
    { key: "receiving", label: "RECEIVING", cols: [["REC/TGT", r => Math.round(r.receptions) + "/" + Math.round(r.targets), 1.4], ["YDS", r => Math.round(r.receiving_yards), 1], ["TD", r => Math.round(r.receiving_tds), 0.8]], empty: "No targets yet" },
  ];
  function drawPanel(ctx, L, box, team, st) {
    const D = S.data, sq = L.sq, lines = TL.teamLines(st.table, team);
    shadowBox(ctx, box.x, box.y, box.w, box.h, 14, ca(0.97));
    const hh = sq ? 44 : 56;
    ctx.save(); rr(ctx, box.x, box.y, box.w, box.h, 14); ctx.clip(); ctx.fillStyle = color(team); ctx.fillRect(box.x, box.y, box.w, hh); ctx.fillStyle = C.orange; ctx.fillRect(box.x, box.y + hh, box.w, 3); ctx.restore();
    teamChip(ctx, team, box.x + 8, box.y + 6, hh - 12);
    text(ctx, team, box.x + hh + 6, box.y + hh / 2 + 1, `bold ${sq ? 24 : 28}px ${SERIF}`, C.cream, "left", "middle");
    text(ctx, team === D.home ? "HOME · LIVE BOX" : "AWAY · LIVE BOX", box.x + box.w - 12, box.y + hh / 2 + 1, `bold ${sq ? 11 : 14}px ${SANS}`, ca(0.85), "right", "middle");
    const pad = sq ? 10 : 16, gH = sq ? 26 : 34, rowH = sq ? 62 : 64, gap = sq ? 10 : 18;
    let y = box.y + hh + (sq ? 10 : 16);
    const nameF = sq ? 16 : 21, valF = sq ? 18 : 24, hdrF = sq ? 10 : 12;
    GROUPS.forEach(G => {
      const rows = lines[G.key];
      text(ctx, G.label, box.x + pad, y + gH / 2, `bold ${sq ? 13 : 16}px ${SANS}`, C.orange, "left", "middle");
      ctx.fillStyle = fa(0.2); ctx.fillRect(box.x + pad, y + gH - 2, box.w - 2 * pad, 1);
      y += gH;
      if (!rows.length) { text(ctx, G.empty, box.x + pad, y + rowH * 0.4, `italic ${sq ? 14 : 17}px ${SERIF}`, C.mute, "left", "middle"); y += rowH * 0.8 + gap; return; }
      const tw = box.w - 2 * pad, wsum = G.cols.reduce((s, c) => s + c[2], 0);
      rows.forEach(r => {
        const hot = st.hot.includes(String(r.player_id));
        if (hot) { rr(ctx, box.x + 4, y + 2, box.w - 8, rowH - 4, 8); ctx.fillStyle = oa(0.18); ctx.fill(); ctx.fillStyle = C.orange; ctx.fillRect(box.x + 4, y + 7, 5, rowH - 14); }
        const nm = TL.shortName(r.player_name || r.player_id);
        text(ctx, nm, box.x + pad + 2, y + rowH * 0.28, fitFont(ctx, nm, tw - 10, nameF, "bold", SANS), hot ? C.orange : C.ink, "left", "middle");
        let cx = box.x + pad + 2;
        G.cols.forEach(([h, fn, wt]) => {
          const cwid = tw * wt / wsum;
          if (sq) { text(ctx, h, cx, y + rowH * 0.5, `bold ${hdrF}px ${SANS}`, C.mute, "left", "middle");
            text(ctx, String(fn(r)), cx, y + rowH * 0.77, fitFont(ctx, String(fn(r)), cwid - 4, valF, "bold", MONO), C.forest, "left", "middle"); }
          else { text(ctx, h, cx, y + rowH * 0.56, `bold ${hdrF}px ${SANS}`, C.mute, "left", "middle");
            text(ctx, String(fn(r)), cx + (h.length + 0.6) * hdrF * 0.68, y + rowH * 0.6, fitFont(ctx, String(fn(r)), cwid - (h.length + 0.8) * hdrF * 0.68, valF, "bold", MONO), C.forest, "left", "middle"); }
          cx += cwid;
        });
        y += rowH;
      });
      y += gap;
    });
  }

  function drawTicker(ctx, L, st) {
    const b = L.ticker, sq = L.sq;
    shadowBox(ctx, b.x, b.y, b.w, b.h, 12, C.forest);
    let x = b.x + 14;
    if (!sq) { // down & distance badge inline
      ctx.font = `bold 36px ${SANS}`; const ddw = ctx.measureText(st.dd).width + 44;
      rr(ctx, b.x + 10, b.y + 10, ddw, b.h - 20, 9); ctx.fillStyle = C.orange; ctx.fill();
      text(ctx, st.dd, b.x + 32, b.y + b.h / 2 + 1, `bold 36px ${SANS}`, C.cream, "left", "middle");
      if (st.nextSnap) { ctx.font = `bold 13px ${SANS}`; const nw = ctx.measureText("NEXT SNAP").width + 14; rr(ctx, b.x + 22, b.y - 9, nw, 20, 5); ctx.fillStyle = C.forest; ctx.fill(); ctx.strokeStyle = C.orange; ctx.lineWidth = 1.5; ctx.stroke(); text(ctx, "NEXT SNAP", b.x + 29, b.y + 1, ctx.font, C.cream, "left", "middle"); }
      x = b.x + 10 + ddw + 22;
    }
    const lab = st.tickerDim ? "LAST PLAY" : "PLAY";
    const lf = `bold ${sq ? 14 : 17}px ${SANS}`; ctx.font = lf; const lw = ctx.measureText(lab).width;
    ctx.save(); ctx.globalAlpha = st.tickerDim ? 0.5 : 1;
    text(ctx, lab, x, b.y + b.h / 2 + 1, lf, st.tickerDim ? C.cream : C.orange, "left", "middle");
    const tx = x + lw + 18, tw = b.x + b.w - 18 - tx;
    text(ctx, st.ticker, tx, b.y + b.h / 2 + 1, fitFont(ctx, st.ticker, tw, sq ? 24 : 30, st.tickerDim ? "normal" : "bold", SANS), C.cream, "left", "middle");
    ctx.restore();
  }
  function quickLabel(p) {
    const k = p.kind; if (k === "penalty") return p.text.toUpperCase(); if (k === "kneel") return "QB KNEEL"; if (k === "spike") return "SPIKE";
    if (k === "xp") return "EXTRA POINT"; if (k === "two_point") return "TWO-POINT TRY"; return p.text.toUpperCase();
  }
  function drawChip(ctx, L, label, a) {
    if (a <= 0) return; const R = colRect(L); ctx.save(); ctx.globalAlpha = a;
    ctx.font = `bold ${L.sq ? 18 : 26}px ${SANS}`; const w = ctx.measureText(label).width + 36, h = L.sq ? 36 : 48;
    const x = R.x + R.w / 2 - w / 2, y = R.y + 16; rr(ctx, x, y, w, h, 8); ctx.fillStyle = C.forest; ctx.fill(); ctx.fillStyle = C.orange; ctx.fillRect(x, y + h - 4, w, 4);
    text(ctx, label, R.x + R.w / 2, y + h / 2, ctx.font, C.cream, "center", "middle"); ctx.restore();
  }
  function drawLowerThird(ctx, L, d, a) {
    if (a <= 0) return; const R = colRect(L), sq = L.sq; ctx.save(); ctx.globalAlpha = a;
    const h = sq ? 50 : 62, w = Math.min(R.w - 24, sq ? 520 : 900), x = R.x + 12, y = R.y + R.h - h - 12;
    rr(ctx, x, y, w, h, 10); ctx.fillStyle = fa(0.92); ctx.fill(); ctx.fillStyle = color(d.team); ctx.fillRect(x, y, 8, h);
    teamChip(ctx, d.team, x + 16, y + 7, h - 14);
    const t1 = `${d.team} DRIVE`, t2 = `${Math.round(+d.plays)} plays · ${Math.round(+d.yards)} yds · ${TL.fmtClock(+d.elapsed_seconds)} · ${fmtOutcome(d.outcome)}`;
    text(ctx, t1, x + h + 10, y + h * 0.32, `bold ${sq ? 13 : 15}px ${SANS}`, C.orange, "left", "middle");
    text(ctx, t2, x + h + 10, y + h * 0.68, fitFont(ctx, t2, w - h - 24, sq ? 18 : 24, "bold", SANS), C.cream, "left", "middle");
    ctx.restore();
  }
  function drawDDBox(ctx, L, st) { // square only: big down & distance in the centre column
    const b = L.ddBadge; if (!b) return;
    shadowBox(ctx, b.x, b.y, b.w, 70, 12, C.orange);
    text(ctx, st.dd, b.x + b.w / 2, b.y + 36, fitFont(ctx, st.dd, b.w - 30, 34, "bold", SANS), C.cream, "center", "middle");
    const note = "Player positions are illustrative";
    text(ctx, note, b.x + b.w / 2, b.y + 92, `14px ${SANS}`, C.mute, "center", "middle");
    if (st.phaseLabel) text(ctx, st.phaseLabel, b.x + b.w / 2, b.y + 128, `bold 15px ${SANS}`, C.forest, "center", "middle");
  }

  function drawFooter(ctx, L) {
    const y = L.footer.y, h = L.H - y; ctx.fillStyle = C.forest; ctx.fillRect(0, y, L.W, h);
    ctx.fillStyle = C.orange; ctx.fillRect(0, y, L.W, 3);
    const s = Math.min(48, h - 18); drawMark(ctx, 18, y + (h - s) / 2 + 1, s);
    text(ctx, "Set the Edge", 18 + s + 12, y + h / 2 + 2, `bold ${L.sq ? 24 : 32}px ${SERIF}`, C.cream, "left", "middle");
    if (S.theme) { const lab = S.theme.label.toUpperCase(), f = `bold ${L.sq ? 12 : 16}px ${SANS}`; ctx.font = `bold ${L.sq ? 24 : 32}px ${SERIF}`; const x = 18 + s + 12 + ctx.measureText("Set the Edge").width + 16;
      ctx.font = f; const w = ctx.measureText(lab).width + 22, bh = L.sq ? 22 : 28; rr(ctx, x, y + (h - bh) / 2 + 1, w, bh, bh / 2); ctx.fillStyle = C.orange; ctx.fill(); text(ctx, lab, x + w / 2, y + h / 2 + 2, f, C.cream, "center", "middle"); }
    text(ctx, "One representative simulated game · a replay, not a forecast", L.W - 22, y + h * (L.sq ? 0.38 : 0.36), `${L.sq ? 15 : 21}px ${SANS}`, C.cream, "right", "middle");
    text(ctx, "Win prob: display-only in-game model · start = official pregame", L.W - 22, y + h * (L.sq ? 0.74 : 0.72), `${L.sq ? 12 : 15}px ${SANS}`, ca(0.62), "right", "middle");
  }

  function drawDot(ctx, P, x, y, fill, ring, r) {
    const p = P(x, y); const rad = r * p[2];
    ctx.beginPath(); ctx.ellipse(p[0], p[1] + rad * 0.55, rad * 1.05, rad * 0.4, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(10,20,12,0.32)"; ctx.fill();
    ctx.beginPath(); ctx.arc(p[0], p[1] - rad * 0.2, rad, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = Math.max(1.2, rad * 0.24); ctx.strokeStyle = ring; ctx.stroke();
    return p;
  }

  function drawPlayers(ctx, L, P, p, f) {
    const st = playState(p, f), D = S.data, off = p.row.team, def = off === D.home ? D.away : D.home;
    const r = Math.max(3.4, L.field.ppy * 0.82);
    const items = [];
    st.defPos.forEach(q => items.push([q, color(def), alt(def), false]));
    st.offPos.forEach((q, k) => items.push([q, color(off), alt(off), k === st.carrier]));
    items.sort((a, b) => a[0][1] - b[0][1]);
    S.lastDrawn = items.length; let carrierPt = null;
    items.forEach(([q, fill, ring, isC]) => { const pt = drawDot(ctx, P, q[0], q[1], fill, ring, r); if (isC) carrierPt = pt; });
    if (st.air) {
      ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = ca(0.8); ctx.lineWidth = 2; ctx.beginPath();
      for (let k = 0; k <= 24; k++) { const a = k / 24 * st.air.a; const x = lerp(st.air.from[0], st.air.to[0], a), y = lerp(st.air.from[1], st.air.to[1], a);
        const z = st.air.kick ? Math.max(0.3, Math.sin(a * Math.PI * (p.kind === "fg" ? 0.62 : 1)) * st.air.h + (p.kind === "fg" ? a * 6 : 0)) : 1.8 + Math.sin(a * Math.PI) * st.air.h; const q = P(x, y, z); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
      ctx.stroke(); ctx.restore();
    }
    const b = P(st.ball[0], st.ball[1], st.ball[2]); const g = P(st.ball[0], st.ball[1], 0); const bs = L.field.ppy / 10;
    ctx.beginPath(); ctx.ellipse(g[0], g[1], 6 * bs * g[2], 2.4 * bs * g[2], 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.fill();
    ctx.save(); ctx.translate(b[0], b[1]); ctx.rotate(-0.4); ctx.beginPath(); ctx.ellipse(0, 0, 8 * bs * b[2] + 2, 5 * bs * b[2] + 1.5, 0, 0, Math.PI * 2); ctx.fillStyle = "#8A4A26"; ctx.fill(); ctx.strokeStyle = C.cream; ctx.lineWidth = 1.3; ctx.stroke(); ctx.restore();
    if (carrierPt && st.carrierName && f > TL.PHASE.snap) {
      const pt = carrierPt, rad = r * pt[2] * 1.9;
      ctx.beginPath(); ctx.arc(pt[0], pt[1] - r * pt[2] * 0.2, rad, 0, Math.PI * 2); ctx.strokeStyle = C.first; ctx.lineWidth = 2.5; ctx.stroke();
      const label = TL.shortName(st.carrierName).toUpperCase(); ctx.font = `bold ${L.sq ? 14 : 18}px ${SANS}`; const w = ctx.measureText(label).width + 16, h = L.sq ? 22 : 28;
      const lx = clamp(pt[0] - w / 2, L.col.x0 + 4, L.col.x1 - w - 4), ly = pt[1] - rad - h - 8;
      rr(ctx, lx, ly, w, h, 6); ctx.fillStyle = C.cream; ctx.fill(); ctx.fillStyle = color(off); ctx.fillRect(lx, ly + h - 4, w, 4);
      text(ctx, label, lx + w / 2, ly + h / 2 - 1, ctx.font, C.forest, "center", "middle");
    }
    return st;
  }

  function colRect(L) { return { x: L.col.x0, y: L.field.clipTop, w: L.col.x1 - L.col.x0, h: L.field.clipBottom - L.field.clipTop }; }
  function drawCallout(ctx, L, label, a, team) {
    if (!label || a <= 0) return;
    const R = colRect(L), cx = R.x + R.w / 2, cy = R.y + R.h / 2;
    const s = 0.88 + 0.12 * easeOut(Math.min(1, a * 3));
    ctx.save(); ctx.globalAlpha = Math.min(1, a * 4); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.font = fitFont(ctx, label, R.w - 120, L.sq ? 56 : 92, "bold", SERIF); const fs = parseInt(ctx.font.match(/(\d+)px/)[1], 10);
    const w = ctx.measureText(label).width + 80, h = fs * 1.55;
    ctx.fillStyle = C.forest; rr(ctx, -w / 2, -h / 2, w, h, 12); ctx.fill();
    ctx.fillStyle = color(team); ctx.fillRect(-w / 2, h / 2 - 10, w, 10);
    ctx.fillStyle = C.orange; ctx.fillRect(-w / 2, -h / 2, w, 6);
    text(ctx, label, 0, 2, ctx.font, C.cream, "center", "middle"); ctx.restore();
  }
  function cardBase(ctx, L, a) {
    const R = colRect(L); ctx.save(); ctx.globalAlpha = a; rr(ctx, R.x + 6, R.y + 6, R.w - 12, R.h - 12, 14); ctx.fillStyle = fa(0.86); ctx.fill();
    ctx.fillStyle = C.orange; ctx.fillRect(R.x + 6, R.y + 6, R.w - 12, 5); return R;
  }
  // Holiday / primetime line on the intro and final cards, with the theme's art above it on the intro.
  function themeKicker(ctx, L, cx, y, withArt) {
    const T = S.theme; if (!T) return; const sq = L.sq, art = withArt && S.art.hero;
    if (art) { const h = sq ? 62 : 104, w = h * art.width / art.height; ctx.drawImage(art, cx - w / 2, y - h - (sq ? 16 : 24), w, h); }
    const lab = T.label.toUpperCase() + (T.tagline && T.tagline !== "Primetime" ? "  ·  " + T.tagline.toUpperCase() : T.tagline ? "  ·  PRIMETIME" : "");
    text(ctx, lab, cx, y, fitFont(ctx, lab, colRect(L).w - 80, sq ? 15 : 24, "bold", SANS), C.orange, "center", "middle");
  }
  function drawIntro(ctx, L, D, a, hl) {
    const R = cardBase(ctx, L, a), cx = R.x + R.w / 2, cy = R.y + R.h / 2, sq = L.sq;
    themeKicker(ctx, L, cx, cy - (sq ? 90 : 134), true);
    text(ctx, `${D.away} at ${D.home}`, cx, cy - (sq ? 40 : 60), `bold ${sq ? 52 : 84}px ${SERIF}`, C.cream, "center", "middle");
    text(ctx, `Official pregame: ${D.home} ${(100 * D.official_home_win_probability).toFixed(1)}% to win` + (D.official_pregame_spread != null ? ` · spread ${D.official_pregame_spread}` : ""), cx, cy + (sq ? 16 : 24), fitFont(ctx, "x".repeat(60), R.w - 40, sq ? 18 : 26, "normal", SANS), C.orange, "center", "middle");
    text(ctx, hl ? "HIGHLIGHTS · one representative simulated game" : "FULL REPLAY · one representative simulated game", cx, cy + (sq ? 52 : 74), `${sq ? 14 : 20}px ${SANS}`, ca(0.75), "center", "middle");
    ctx.restore();
  }
  function fmtOutcome(o) { const k = String(o || "").toUpperCase().replace(/[\s-]+/g, "_"); return OUTCOME[k] || String(o || "").replace(/_/g, " ").toLowerCase().replace(/^\w/, c => c.toUpperCase()); }
  function drawDriveCard(ctx, L, d, a) {
    const R = cardBase(ctx, L, a), sq = L.sq, cx = R.x + R.w / 2;
    const chip = sq ? 46 : 70; teamChip(ctx, d.team, R.x + 30, R.y + 34, chip);
    text(ctx, d.team + " DRIVE", R.x + 30 + chip + 18, R.y + 34 + chip * 0.36, `bold ${sq ? 28 : 46}px ${SERIF}`, C.cream, "left", "middle");
    text(ctx, "DRIVE SUMMARY", R.x + 30 + chip + 18, R.y + 34 + chip * 0.86, `bold ${sq ? 12 : 16}px ${SANS}`, C.orange, "left", "middle");
    const cells = [["PLAYS", String(Math.round(+d.plays))], ["YARDS", String(Math.round(+d.yards))], ["TIME", TL.fmtClock(+d.elapsed_seconds)], ["RESULT", fmtOutcome(d.outcome)]];
    const top = R.y + 34 + chip + (sq ? 30 : 50), cols = sq ? 2 : 4, cw = (R.w - 60) / cols, ch = sq ? 92 : 150;
    cells.forEach(([k, v], i) => {
      const x = R.x + 30 + (i % cols) * cw, y = top + Math.floor(i / cols) * (ch + 10);
      rr(ctx, x + 6, y, cw - 12, ch, 10); ctx.fillStyle = ca(0.08); ctx.fill();
      text(ctx, k, x + 22, y + (sq ? 22 : 32), `bold ${sq ? 12 : 16}px ${SANS}`, C.orange, "left", "middle");
      text(ctx, v, x + 22, y + ch * 0.64, fitFont(ctx, v, cw - 44, sq ? 34 : (i === 3 ? 36 : 64), "bold", i === 3 ? SERIF : MONO), C.cream, "left", "middle");
    });
    void cx; ctx.restore();
  }
  function drawScorecard(ctx, L, q, a, title) {
    const R = cardBase(ctx, L, a), sq = L.sq, D = S.data, cx = R.x + R.w / 2;
    text(ctx, title, cx, R.y + (sq ? 46 : 70), `bold ${sq ? 36 : 62}px ${SERIF}`, C.cream, "center", "middle");
    const qs = S.qScores, maxQ = Math.max(4, ...Object.keys(qs[D.home] || {}).map(Number)), cols = [];
    for (let k = 1; k <= maxQ; k++) cols.push(k);
    const tx = R.x + (sq ? 20 : 60), tw = R.w - (sq ? 40 : 120), lab = sq ? 70 : 140, cw = (tw - lab) / (cols.length + 1);
    const y0 = R.y + (sq ? 100 : 150), rh = sq ? 52 : 80;
    cols.concat(["T"]).forEach((c, i) => text(ctx, c === "T" ? "TOT" : (c >= 5 ? "OT" : "Q" + c), tx + lab + cw * (i + 0.5), y0, `bold ${sq ? 14 : 18}px ${SANS}`, C.orange, "center", "middle"));
    [D.away, D.home].forEach((team, r) => {
      const y = y0 + 22 + r * rh; const ch = rh - 14;
      ctx.fillStyle = ca(0.08); rr(ctx, tx, y, tw, ch, 8); ctx.fill();
      teamChip(ctx, team, tx + 8, y + 6, ch - 12);
      text(ctx, team, tx + ch + 2, y + ch / 2, `bold ${sq ? 20 : 30}px ${SERIF}`, C.cream, "left", "middle");
      let tot = 0;
      cols.forEach((c, i) => { const v = c <= q ? ((qs[team] || {})[c] || 0) : null; if (v != null) tot += v;
        text(ctx, v == null ? "–" : String(v), tx + lab + cw * (i + 0.5), y + ch / 2, `${sq ? 22 : 34}px ${MONO}`, v == null ? ca(0.35) : C.cream, "center", "middle"); });
      text(ctx, String(tot), tx + lab + cw * (cols.length + 0.5), y + ch / 2, `bold ${sq ? 24 : 38}px ${MONO}`, C.orange, "center", "middle");
    });
    ctx.restore();
  }
  function drawFinal(ctx, L, st, a) {
    const R = cardBase(ctx, L, a), sq = L.sq, D = S.data, cx = R.x + R.w / 2, cy = R.y + R.h / 2;
    themeKicker(ctx, L, cx, cy - (sq ? 104 : 160), false);
    text(ctx, "FINAL", cx, cy - (sq ? 70 : 110), `bold ${sq ? 22 : 30}px ${SANS}`, C.orange, "center", "middle");
    text(ctx, `${D.away} ${st.away}  –  ${D.home} ${st.home}`, cx, cy - (sq ? 20 : 30), `bold ${sq ? 50 : 88}px ${SERIF}`, C.cream, "center", "middle");
    text(ctx, `${+st.home > +st.away ? D.home : D.away} win this replay`, cx, cy + (sq ? 34 : 56), `${sq ? 20 : 30}px ${SANS}`, C.cream, "center", "middle");
    text(ctx, "One representative simulated game · not a prediction", cx, cy + (sq ? 70 : 104), `${sq ? 14 : 20}px ${SANS}`, ca(0.7), "center", "middle");
    ctx.restore();
  }

  // ---------- state at t ----------
  function stateAt(t) {
    const tl = S.tl, D = S.data, plays = tl.plays, sy = TL.syncAt(tl, t), seg = sy.seg;
    const sp = sy.state.play, p = sp >= 0 ? plays[sp] : null;
    const animP = plays[sy.formation && sy.formation.play >= 0 ? sy.formation.play : 0];
    const after = sy.state.after && sp >= 0;
    const home = p ? (after ? p.homeAfter : p.homeBefore) : 0, away = p ? (after ? p.awayAfter : p.awayBefore) : 0;
    const r0 = D.official_home_win_probability;
    let wp = +r0, wpUpto = 0, wpFrac = 0;
    if (p) {
      const wb = +(p.row.home_wp_before ?? r0), wa = +(p.row.home_wp_after ?? wb);
      if (!after) { wp = wb; wpUpto = sp; wpFrac = 0; if (sp > 0) wp = wb; }
      else { const k = seg.type === "play" ? ease(sy.sinceResult / 0.35) : 1; wp = lerp(wb, wa, k); wpUpto = sp; wpFrac = k; }
    }
    const badgeP = sy.badge >= 0 ? plays[sy.badge] : null;
    const tickP = sy.ticker >= 0 ? plays[sy.ticker] : null;
    const table = sp < 0 ? {} : (after ? S.stats.after[sp] : S.stats.before[sp]);
    const row = (badgeP || plays[0]).row, q = +row.quarter;
    let qLabel = q >= 5 ? "OT" : "Q" + q, clock = TL.fmtClock(badgeP ? badgeP.qClock : 900);
    if (seg.type === "quarter") { qLabel = "END " + (q >= 5 ? "OT" : "Q" + q); clock = "0:00"; }
    if (seg.type === "final") { qLabel = "FINAL"; clock = q >= 5 ? "OT" : "0:00"; }
    let flash = 0, flashTeam = null;
    if (seg.type === "play" && after && p.score) { flash = clamp(1 - sy.sinceResult / 2.2, 0, 1) * 0.9; flashTeam = p.homeAfter !== p.homeBefore ? D.home : D.away; }
    return { sy, seg, animP, f: sy.formation ? sy.formation.f : sy.f, nextSnap: sy.nextSnap, home, away, wp, wpUpto, wpFrac, qLabel, clock, table, hot: seg.type === "play" ? sy.hot : [],
      poss: seg.type === "final" || !badgeP ? null : badgeP.row.team, flash, flashTeam,
      dd: seg.type === "final" ? "FINAL" : (badgeP ? badgeP.dd : "KICKOFF"),
      timeouts: sy.nextSnap && badgeP ? badgeP.row.timeouts_before :
        p ? (after ? p.row.timeouts_after : p.row.timeouts_before) : (plays[0] && plays[0].row.timeouts_before),
      ticker: tickP ? tickP.text + ((after && !sy.nextSnap && tickP.row.special_events &&
        tickP.row.special_events.some(e => e.context !== "opening")) ?
        " · " + tickP.row.special_events.filter(e => e.context !== "opening").map(e =>
          e.event === "timeout" ? "Timeout " + e.team :
          TL.describe(e, S.idx)).join(" · ") : "") : `${D.away} at ${D.home} · kickoff`, tickerDim: sy.tickerDim,
      phaseLabel: sy.nextSnap ? "NEXT SNAP" : (seg.type === "play" ? (sy.phase === "action" ? "LIVE" : "RESULT") : "") };
  }

  // The part of a frame that is the same for every play: cream page, the field column with its stands,
  // and the field itself. Drawn with the same commands in the same order as before, onto a full-size
  // opaque canvas, then copied 1:1, so frames are unchanged.
  function backdrop(L, P, owners) {
    const key = owners ? owners.left + "|" + owners.right : "";
    let cv = S.backdrops[key];
    if (cv) return cv;
    cv = document.createElement("canvas"); cv.width = L.W; cv.height = L.H;
    const ctx = cv.getContext("2d", { alpha: false });
    ctx.fillStyle = C.cream; ctx.fillRect(0, 0, L.W, L.H);
    const g = ctx.createLinearGradient(0, 0, 0, L.H); g.addColorStop(0, C.cream); g.addColorStop(1, C.cream2); ctx.fillStyle = g; ctx.fillRect(0, 0, L.W, L.H);
    // field column (clipped strictly between side panels)
    const R = colRect(L);
    ctx.save(); rr(ctx, R.x, R.y, R.w, R.h, 14); ctx.clip();
    ctx.fillStyle = C.forest2; ctx.fillRect(R.x, R.y, R.w, R.h);
    ctx.save(); ctx.globalAlpha = 0.12; for (let x = R.x; x < R.x + R.w; x += 12) for (let y = R.y + 6; y < L.field.top - 14; y += 12) { ctx.fillStyle = ((x + y) / 12) % 3 ? C.cream : C.orange; ctx.fillRect(x + ((y * 7) % 5), y, 5, 5); } ctx.restore();
    if (owners) drawField(ctx, L, P, owners);
    ctx.restore();
    return (S.backdrops[key] = cv);
  }

  function renderAt(t) {
    const ctx = S.ctx, L = S.L, D = S.data;
    const st = stateAt(t), seg = st.seg, p = st.animP;
    const P = S.P;
    // Page background, stands and field never change during a quarter: painted once per end-zone
    // arrangement (see backdrop) and copied onto each frame.
    const R = colRect(L);
    ctx.drawImage(backdrop(L, P, p ? p.owners : null), 0, 0);
    ctx.save(); rr(ctx, R.x, R.y, R.w, R.h, 14); ctx.clip();
    if (p) {
      if (seg.type !== "final" && seg.type !== "quarter") {
        line3(ctx, P, [p.los, 0], [p.los, 53.333], C.los, 4);
        if (p.fdX != null && p.kind !== "punt" && p.kind !== "fg" && p.fdX > 0 && p.fdX < 100) line3(ctx, P, [p.fdX, 0], [p.fdX, 53.333], C.first, 4);
      }
      drawGoalpost(ctx, P, -10);
      drawPlayers(ctx, L, P, p, st.f); // always 22 players
      drawGoalpost(ctx, P, 110);
    }
    if (!L.sq) { const lab = "Player positions are illustrative"; ctx.font = `14px ${SANS}`; const lw = ctx.measureText(lab).width + 18;
      rr(ctx, R.x + R.w - lw - 10, R.y + 10, lw, 24, 6); ctx.fillStyle = fa(0.8); ctx.fill(); text(ctx, lab, R.x + R.w - lw - 1, R.y + 23, ctx.font, C.cream, "left", "middle"); }
    ctx.restore();
    const lt = t - seg.start, dur = seg.end - seg.start, fade = clamp(Math.min(lt / 0.25, (dur - lt) / 0.25), 0, 1);
    if (seg.type === "intro") drawIntro(ctx, L, D, clamp((dur - lt) / 0.4, 0, 1), seg.highlight);
    if (seg.type === "coin") {
      const opening = D.plays[0] && (D.plays[0].opening_receiver || D.plays[0].team);
      const second = (D.plays[0] && D.plays[0].second_half_receiver) ||
        ((D.plays.find(p => +p.quarter === 3) || {}).team);
      const R = cardBase(ctx, L, 1), cx = R.x + R.w/2, cy = R.y + R.h/2;
      text(ctx, "COIN FLIP · RECEIVING ORDER", cx, cy - 60, `bold ${L.sq ? 20 : 30}px ${SANS}`, C.orange, "center");
      text(ctx, opening + " receives the opening kick", cx, cy, `bold ${L.sq ? 21 : 36}px ${SANS}`, C.cream, "center");
      if (second) text(ctx, second + " receives the second-half kick", cx, cy + 48, `${L.sq ? 18 : 28}px ${SANS}`, C.cream, "center");
      const kick = ((D.plays[0] || {}).special_events || []).find(e => e.context === "opening");
      if (kick) text(ctx, kick.touchback ? "Opening kickoff · touchback" :
        "Opening return · starts at own " + Math.round(100 - kick.receiving_yardline),
        cx, cy + 80, `${L.sq ? 14 : 22}px ${SANS}`, C.orange, "center");
      text(ctx, "Receiving order from trace · coin winner / choice not modeled", cx, cy + 115, `${L.sq ? 11 : 17}px ${SANS}`, C.cream, "center");
      ctx.restore();
    }
    if (seg.type === "drive") drawDriveCard(ctx, L, seg.drive, fade);
    if (seg.type === "quarter") drawScorecard(ctx, L, seg.quarter, fade, seg.quarter >= 5 ? "END OF OVERTIME" : "END OF Q" + seg.quarter);
    if (seg.type === "cut") drawChip(ctx, L, "LATER IN THE GAME", clamp(Math.min(lt, dur - lt) / 0.12, 0, 1));
    if (seg.type === "play" && seg.driveLT) drawLowerThird(ctx, L, seg.driveLT, clamp(Math.min(lt / 0.25, (dur - lt) / 0.25), 0, 1));
    if (seg.type === "final") drawFinal(ctx, L, st, clamp(lt / 0.5, 0, 1));
    { const cp = seg.type === "play" ? S.tl.plays[seg.playIndex] : null;
      if (cp && cp.callout && st.sy.sinceResult >= 0) drawCallout(ctx, L, cp.callout, Math.min(st.sy.sinceResult, seg.hold - st.sy.sinceResult) + 0.001, cp.row.team); }
    drawScoreboard(ctx, L, st); drawWP(ctx, L, st);
    drawPanel(ctx, L, L.panelL, D.away, st); drawPanel(ctx, L, L.panelR, D.home, st);
    drawDDBox(ctx, L, st); drawTicker(ctx, L, st); drawFooter(ctx, L);
  }

  async function setup(o) {
    const data = o.data, W = o.width || 1920, H = o.height || 1080;
    const cv = document.getElementById("stage"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d", { alpha: false });
    const tl = TL.build(data, o.mode || "full");
    const logos = {}; const missing = [];
    for (const t of [data.home, data.away]) { const src = data.logos && data.logos[t]; logos[t] = await loadImg(src); if (!logos[t]) missing.push(t); }
    const ann = TL.annotate(data), stats = TL.statTables(data, ann.idx);
    const qScores = { [data.home]: {}, [data.away]: {} };
    ann.plays.forEach(p => { const q = +p.row.quarter; qScores[data.home][q] = (qScores[data.home][q] || 0) + (p.homeAfter - p.homeBefore); qScores[data.away][q] = (qScores[data.away][q] || 0) + (p.awayAfter - p.awayBefore); });
    const L = TL.layout(W, H);
    const theme = data.theme && data.theme.video ? data.theme : null;
    Object.assign(C, BASE, theme ? theme.video : {});
    const art = { hero: theme ? await loadImg((theme.art || {}).hero) : null };
    S = { data, tl, ctx, L, P: TL.project(L), logos, outlined: {}, idx: ann.idx, forms: {}, backdrops: {}, stats, qScores, allPlays: data.plays || [], theme, art };
    renderAt(0);
    return { mode: tl.mode, width: W, height: H, duration: tl.duration, missing_logos: missing, stats_sourced: stats.sourced,
      drive_summaries_sourced: !tl.drives.some(d => d.derived), field_bounds: TL.fieldBounds(L),
      segments: tl.segments.map(s => ({ type: s.type, start: +s.start.toFixed(3), end: +s.end.toFixed(3), result_at: s.resultAt != null ? +s.resultAt.toFixed(3) : null, step: s.playIndex != null && tl.plays[s.playIndex] ? tl.plays[s.playIndex].row.step : null, key: !!s.key, quick: !!s.quick, setup_next_step: s.setupNext != null ? tl.plays[s.setupNext].row.step : null, setup_at: s.setupAt != null ? +s.setupAt.toFixed(3) : null, drive_lower_third: !!s.driveLT, callout: s.type === "play" ? tl.plays[s.playIndex].callout : null })),
      stills: TL.stillTimes(tl), phase_breakdown: tl.phase_breakdown, quick_beats: TL.describeQuick(data) };
  }
  function debugFrame(t) {
    S.lastDrawn = 0; renderAt(t);
    const st = stateAt(t), p = st.animP, ps = playState(p, st.f);
    return { players_drawn: S.lastDrawn, kind:p.kind, ball:ps.ball, defenders:ps.defPos,
      target:ps.offPos[ps.F.target], phase:st.sy.phase, ticker:st.ticker, timeouts:st.timeouts };
  }
  window.SLBroadcast = { setup, renderAt, debugFrame };
})();
