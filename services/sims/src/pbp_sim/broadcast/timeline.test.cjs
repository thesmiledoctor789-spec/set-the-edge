// node --test src/pbp_sim/broadcast/timeline.test.cjs
const test = require("node:test"); const assert = require("node:assert");
const fs = require("node:fs"); const path = require("node:path"); const vm = require("node:vm"); const TL = require("./timeline.js");
const REAL = "generated-artifacts/phase11c/LV_SF_broadcast.json";
const real = fs.existsSync(REAL) ? JSON.parse(fs.readFileSync(REAL, "utf8")) : null;
const rs = (o) => ({ SF: o });
const data = { home: "SF", away: "LV", official_home_win_probability: 0.6, players: [{ player_id: "q", player_name: "Q Back", team: "SF", position: "QB" }, { player_id: "a", player_name: "A Runner", team: "SF" }, { player_id: "b", player_name: "B Catch", team: "LV" }], panel_players: [], plays: [
  { step: 0, quarter: 1, team: "SF", clock_before: 3600, down: 1, distance: 10, yardline: 75, event: "run", yards: 4, home_score: 0, away_score: 0, rusher_id: "a", home_wp_before: 0.6, home_wp_after: 0.61,
    running_stats_before: {}, running_stats: rs({ a: { player_name: "A Runner", carries: 1, rushing_yards: 4 } }), involved_player_ids: ["a"] },
  { step: 1, quarter: 1, team: "SF", clock_before: 3560, down: 2, distance: 6, yardline: 71, event: "run", yards: 12, home_score: 0, away_score: 0, rusher_id: "a", home_wp_before: 0.61, home_wp_after: 0.63,
    running_stats_before: rs({ a: { player_name: "A Runner", carries: 1, rushing_yards: 4 } }), running_stats: rs({ a: { player_name: "A Runner", carries: 2, rushing_yards: 16 } }), involved_player_ids: ["a"] },
  { step: 2, quarter: 2, team: "SF", clock_before: 2600, down: 4, distance: 2, yardline: 30, event: "run", yards: 1, home_score: 0, away_score: 0, rusher_id: "a", home_wp_before: 0.63, home_wp_after: 0.55,
    running_stats_before: rs({ a: { player_name: "A Runner", carries: 2, rushing_yards: 16 } }), running_stats: rs({ a: { player_name: "A Runner", carries: 3, rushing_yards: 17 } }), involved_player_ids: ["a", "x", "y", "z"] },
  { step: 3, quarter: 3, team: "LV", clock_before: 1500, down: 1, distance: 10, yardline: 25, event: "touchdown", yards: 25, home_score: 0, away_score: 7, home_score_before: 0, away_score_before: 0, receiver_id: "b", home_wp_before: 0.55, home_wp_after: 0.4 },
  { step: 4, quarter: 3, team: "SF", clock_before: 1400, down: 4, distance: 5, yardline: 20, event: "field_goal_made", yards: 0, home_score: 3, away_score: 7, home_score_before: 0, away_score_before: 7, home_wp_before: 0.4, home_wp_after: 0.45 },
  { step: 5, quarter: 3, team: "LV", clock_before: 1390, down: 1, distance: 10, yardline: 75, event: "penalty_no_play", yards: 0, home_score: 3, away_score: 7, home_wp_before: 0.45, home_wp_after: 0.45 },
  { step: 6, quarter: 3, team: "LV", clock_before: 1380, down: 3, distance: 10, yardline: 75, event: "incomplete", yards: 0, home_score: 3, away_score: 7, home_wp_before: 0.45, home_wp_after: 0.46 },
  { step: 7, quarter: 3, team: "LV", clock_before: 1370, down: 1, distance: 10, yardline: 75, event: "extra_point", yards: 0, home_score: 3, away_score: 8, home_score_before: 3, away_score_before: 7, home_wp_before: 0.46, home_wp_after: 0.44 },
  { step: 8, quarter: 4, team: "SF", clock_before: 400, down: 1, distance: 10, yardline: 75, event: "sack", yards: -7, home_score: 3, away_score: 8, home_wp_before: 0.44, home_wp_after: 0.3 },
  { step: 9, quarter: 4, team: "SF", clock_before: 30, down: 1, distance: 10, yardline: 75, event: "kneel", yards: -1, home_score: 3, away_score: 8, home_wp_before: 0.3, home_wp_after: 0.2 },
], drive_summaries: [{ end_play_index: 2, team: "SF", plays: 3, yards: 17, elapsed_seconds: 1000, outcome: "DOWNS" }, { end_play_index: 3, team: "LV", plays: 1, yards: 25, elapsed_seconds: 7, outcome: "TD" }] };
const near = (a, b) => Math.abs(a - b) < 1e-6;
const plays = tl => tl.segments.filter(s => s.type === "play");

test("direction alternates each quarter and end zones follow", () => {
  assert.equal(TL.attackDir(data.plays[0], data), 1); assert.equal(TL.attackDir(data.plays[2], data), -1);
  assert.deepEqual(TL.endZoneOwners(1, data), { left: "SF", right: "LV" });
});
test("all priorities: holds, actions, no presnap", () => {
  const ps = plays(TL.buildFull(data)), dur = s => +(s.end - s.start).toFixed(6);
  ps.forEach(s => { assert.equal(s.presnap, 0); assert.ok(near(s.resultAt, s.start + s.action)); });
  assert.ok(near(ps[0].action, TL.ROUTINE * 1.1)); assert.equal(ps[0].hold, 1.2, "routine");
  assert.equal(ps[1].hold, 2, "first down / 10+");
  assert.equal(ps[2].key, true); assert.ok(near(ps[2].action, 3.3)); assert.equal(ps[2].hold, 3, "4th attempt callout");
  assert.equal(ps[3].hold, 3); assert.ok(near(ps[3].action, 4.3), "pass TD +10% and extra airtime");
  assert.equal(ps[4].hold, 2, "made FG 2s even on 4th down"); assert.ok(ps[4].action < 3.3);
  assert.equal(dur(ps[5]), 1.2); assert.ok(ps[5].quick, "penalty quick beat");
  assert.equal(ps[6].hold, 2, "3rd-down incompletion");
  assert.equal(dur(ps[7]), 1.2); assert.ok(ps[7].quick, "xp quick beat");
  assert.equal(ps[8].hold, 2, "sack"); assert.equal(dur(ps[9]), 1.2, "kneel quick");
  assert.ok(TL.ROUTINE >= 1.2 && TL.ROUTINE <= 1.5);
});
test("quick beat keeps score update at result", () => {
  const tl = TL.buildFull(data), s = plays(tl)[7], p = tl.plays[7];
  assert.equal(p.awayBefore, 7); assert.equal(p.awayAfter, 8);
  assert.equal(TL.syncAt(tl, s.resultAt - 0.01).state.after, false);
  assert.equal(TL.syncAt(tl, s.resultAt + 0.01).state.after, true);
  assert.equal(TL.syncAt(tl, s.start + 0.1).formation.f, -1, "no full animation");
});
test("no drive stop segments; drive lower third on first snap of next drive; quarter cards 2s incl Q4", () => {
  const tl = TL.buildFull(data), types = tl.segments.map(s => s.type + (s.quarter || ""));
  assert.ok(!types.includes("drive"));
  assert.deepEqual(types.filter(t => t.startsWith("quarter")), ["quarter1", "quarter2", "quarter3", "quarter4"]);
  assert.equal(types[types.length - 2], "quarter4"); assert.equal(types[types.length - 1], "final");
  tl.segments.filter(s => s.type === "quarter").forEach(s => assert.equal(s.end - s.start, 2));
  const lt = plays(tl).filter(s => s.driveLT).map(s => s.playIndex); assert.deepEqual(lt, [3, 4]);
  for (let i = 1; i < tl.segments.length; i++) assert.ok(near(tl.segments[i].start, tl.segments[i - 1].end));
});
test("boundary samples: overlap render states", () => {
  const tl = TL.buildFull(data), s0 = plays(tl)[0];
  assert.equal(s0.setupNext, 1); assert.ok(near(s0.end - s0.setupAt, 0.8));
  const res = TL.syncAt(tl, s0.setupAt - 0.01), su = TL.syncAt(tl, s0.setupAt + 0.01), nx = TL.syncAt(tl, s0.end + 0.01);
  assert.equal(res.phase, "result"); assert.equal(res.badge, 0); assert.equal(res.ticker, 0); assert.equal(res.tickerDim, false); assert.equal(res.formation.play, 0);
  assert.equal(su.phase, "next_setup"); assert.equal(su.nextSnap, true); assert.equal(su.badge, 1); assert.equal(su.formation.play, 1); assert.equal(su.formation.f, -1);
  assert.equal(su.ticker, 0, "LAST PLAY = just resolved"); assert.equal(su.tickerDim, true); assert.deepEqual(su.state, { play: 0, after: true });
  assert.equal(nx.phase, "action"); assert.equal(nx.ticker, 0); assert.deepEqual(nx.state, { play: 1, after: false });
  const st = TL.statTables(data); assert.deepEqual(st.after[0], st.before[1], "setup stats == next pre-play");
  // no setup across quarter card
  const s1 = plays(tl)[1]; assert.equal(s1.setupNext, null); assert.equal(TL.syncAt(tl, s1.end - 0.1).phase, "result");
  // callout persists through overlap (full 3s)
  const s3 = plays(tl)[3]; assert.equal(s3.setupNext, 4); const c = TL.syncAt(tl, s3.end - 0.1); assert.equal(c.phase, "next_setup"); assert.ok(c.sinceResult > 2.8);
  const q = tl.segments.find(s => s.type === "quarter"); assert.equal(TL.syncAt(tl, q.start + 1).formation.play, q.playIndex);
  assert.equal(TL.syncAt(tl, 1).formation.play, 0, "intro shows first formation");
});
test("breakdown sums and overlap subset", () => {
  for (const tl of [TL.buildFull(data), TL.buildHighlight(data)]) {
    const b = tl.phase_breakdown, sum = b.play_animation + b.routine_holds + b.key_play_callouts + b.quick_beats + b.cards;
    assert.ok(Math.abs(sum - tl.duration) < 0.01, sum + " vs " + tl.duration);
    const holds = plays(tl).reduce((a, s) => a + (s.end - s.start), 0); assert.ok(b.overlap_seconds <= holds);
  }
});
test("highlight: identical pacing, under 140s, no opaque cut, setup only for actual next play", () => {
  const h = TL.buildHighlight(data), f = TL.buildFull(data);
  assert.ok(h.duration < 140);
  plays(h).forEach(s => { const g = plays(f).find(x => x.playIndex === s.playIndex); assert.equal(s.action, g.action); assert.equal(s.hold, g.hold);
    if (s.setupNext != null) assert.equal(s.setupNext, s.playIndex + 1); });
  h.segments.filter(s => s.type === "cut").forEach(c => {
    const sy = TL.syncAt(h, c.start + 0.1);
    assert.equal(sy.formation.play, c.playIndex);
    assert.equal(sy.state.play, c.playIndex);
    assert.equal(sy.state.after, false);
    assert.equal(sy.ticker, c.playIndex - 1);
  });
});
test("penalty text never infers yards; xp note truthful", () => {
  const idx = TL.buildIndex(data);
  assert.equal(TL.describe(data.plays[5], idx), "Penalty, no play");
  assert.equal(TL.describe(Object.assign({}, data.plays[5], { penalty_team: "SF", penalty_yards: 5 }), idx), "Penalty on SF, 5 yards, no play");
  assert.equal(TL.describeQuick(data).extra_point_events_in_trace, 1);
});
test("real data: revised animation timing, highlight <140s, stats sourced", { skip: !real }, () => {
  const f = TL.buildFull(real), h = TL.buildHighlight(real);
  for (const seg of plays(h)) {
    const ending = real.drive_summaries.find(d => +d.end_play_index === seg.playIndex - 1);
    assert.equal(Boolean(seg.driveLT), Boolean(ending));
  }
  assert.ok(f.duration > 420, "full " + f.duration);
  assert.ok(h.duration >= 60 && h.duration < 140, "hl " + h.duration);
  assert.equal(f.segments.filter(s => s.type === "quarter").length, new Set(real.plays.map(p => +p.quarter)).size);
  assert.equal(plays(f).filter(s => s.driveLT).length, real.drive_summaries.filter(d => +d.end_play_index < real.plays.length - 1).length);
  assert.ok(TL.statTables(real).sourced);
  const q = TL.describeQuick(real); assert.equal(q.extra_point_events_in_trace, 0); assert.match(q.xp_note, /bundled/);
  for (const tl of [f, h]) for (const s of plays(tl)) { const sy = TL.syncAt(tl, s.start); assert.equal(sy.ticker, s.playIndex - 1); }
  const fin = TL.syncAt(h, h.duration - 0.5); assert.equal(fin.state.play, h.plays.length - 1);
});
test("field bounds: both end zones strictly between side panels", () => {
  for (const [W, H] of [[1920, 1080], [1080, 1080]]) {
    const L = TL.layout(W, H), b = TL.fieldBounds(L);
    assert.ok(b.left >= L.panelL.x + L.panelL.w && b.right <= L.panelR.x && b.bottom <= L.field.clipBottom && b.top >= L.field.clipTop);
  }
});
test("field has equal yard scales at midfield in the perspective view", () => {
  for (const [W,H] of [[1920,1080],[1080,1080]]) {
    const L=TL.layout(W,H), P=TL.project(L), a=P(50,26.6665), x=P(51,26.6665), y=P(50,27.6665);
    assert.ok(Math.abs((y[1]-a[1])/(x[0]-a[0])-1)<.02);
  }
});
test("pass and kicking airtime revisions are exact, coin intro precedes first play", () => {
  const tl=TL.buildFull(data), ps=plays(tl), coin=tl.segments.find(s=>s.type==="coin");
  assert.equal(coin.end-coin.start,2); assert.equal(coin.end,ps[0].start);
  for (const p of tl.plays) {
    if (p.quick) continue;
    const timing=TL.playTiming(p), base=(p.key?TL.KEY:TL.ROUTINE)*1.1;
    if (["pass","int","incomplete"].includes(p.kind))
      assert.ok(near((p.phases.catch-p.phases.throw)*timing.action, .3*base+1));
    if (["fg","punt"].includes(p.kind))
      assert.ok(near((1-(p.phases.throw-.08))*timing.action, .72*base*.75));
  }
  const idx=TL.buildIndex(data);
  assert.match(TL.describe({...data.plays[0], event:"complete", receiver_id:"b", rusher_id:null},idx),/pass complete to/);
});
test("renderer draws 22 players in every phase (stub canvas)", async () => {
  const noop = new Proxy(function () {}, { get: (t, k) => k === "measureText" ? () => ({ width: 50 }) : (k === "createLinearGradient" ? () => ({ addColorStop() {} }) : (k === "font" ? "bold 20px x" : noop)), set: () => true, apply: () => noop });
  const ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k === "measureText" ? () => ({ width: 50 }) : k === "createLinearGradient" ? () => ({ addColorStop() {} }) : k === "getTransform" ? () => ({ isIdentity: true }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  void noop;
  const canvas = { getContext: () => ctx };
  // createElement: the renderer paints its static backdrop and box shadows onto spare canvases.
  const win = { document: { getElementById: () => canvas, createElement: () => ({ getContext: () => ctx }) }, Image: class { set src(v) { setTimeout(() => this.onerror && this.onerror(), 0); } } };
  win.window = win; win.SLTimeline = TL; win.Math = Math;
  vm.createContext(win); vm.runInContext(fs.readFileSync(path.join(__dirname, "renderer.js"), "utf8"), win);
  for (const mode of ["full", "highlight"]) {
    await win.SLBroadcast.setup({ data, mode, width: 1920, height: 1080 });
    const tl = TL.build(data, mode);
    for (let t = 0; t < tl.duration; t += 0.25) assert.equal(win.SLBroadcast.debugFrame(t).players_drawn, 22, mode + " t=" + t);
  }
  const intercepted = {...data, plays:[{...data.plays[0], event:"interception", receiver_id:"b", rusher_id:null}]};
  await win.SLBroadcast.setup({data:intercepted, mode:"full", width:1920, height:1080});
  const itl=TL.buildFull(intercepted), ip=plays(itl)[0];
  const caught=win.SLBroadcast.debugFrame(ip.resultAt-.001);
  assert.ok(caught.defenders.some(d=>Math.hypot(d[0]-caught.ball[0],d[1]-caught.ball[1])<.01));
  assert.ok(Math.hypot(caught.target[0]-caught.ball[0],caught.target[1]-caught.ball[1])<2);
});
