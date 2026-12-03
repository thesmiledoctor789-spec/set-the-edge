/* Sunday Ledger broadcast replay — deterministic timeline builder (Phase 11c revision).
 * Pure functions only (no DOM). Usable in browser (window.SLTimeline) and Node (module.exports).
 * Positions/animations derived from this are ILLUSTRATIVE; only fields present in the traced
 * play log (yardline, yards, event, down, distance, scores, clock, running_stats) are sourced.
 *
 * Per-play pacing (Phase 11c pacing revision; both modes, highlight picks a subset at identical pacing):
 *   ACTION 1.3s routine (was 1.5; trimmed only to land 420-480s) | 3.0s key (full speed). No separate pre-snap segment.
 *   HOLD   1.2s routine | 2.0s notable (1st down, 10+ gain, sack, 3rd/4th-down incompletion) | 2.0s made FG
 *          | 3.0s callout (TD, turnover, 4th-down attempt, missed FG). Stats/WP/score/ticker switch to AFTER at result.
 *   NEXT SETUP: the last 0.8s of a hold overlaps the NEXT play's formation + down/distance badge (labelled NEXT SNAP),
 *          while the ticker shows the just-resolved play dimmed as LAST PLAY and stats stay at the AFTER values of the
 *          resolved play (== BEFORE values of the next). Only when the next segment is the actual next play.
 *   QUICK BEAT 1.2s total, no full animation: penalty_no_play, kneel, spike, extra point / two-point (if traced).
 *   Drive summaries render as a lower third during the first play of the next drive (no stop segment).
 *   Quarter cards 2.0s incl. Q4. */
(function (root) {
  "use strict";
  const PRESNAP = 0, ROUTINE = 1.3, KEY = 3.0; // routine 1.5 -> 1.3 only to land 420-480s (holds untouched)
  const HOLD = 1.2, HOLD_NOTABLE = 2.0, HOLD_FG = 2.0, CALLOUT_HOLD = 3.0;
  const QUICK = 1.2, QUICK_ACTION = 0.3, OVERLAP = 0.8, QUICK_OVERLAP = 0.4;
  const DRIVE_CARD = 0, QUARTER_CARD = 2.0;
  const INTRO = 3.0, FINAL_HOLD = 5.0;
  const HL_INTRO = 3.0, HL_FINAL = 5.0, HL_MAX = 139.0, HL_CUT = 0.5;
  const HOT_CAP = 3;
  const STAT_FIELDS = ["passing_completions", "passing_attempts", "passing_yards", "passing_tds", "interceptions", "sacks_taken",
    "carries", "rushing_yards", "rushing_tds", "receptions", "targets", "receiving_yards", "receiving_tds"];

  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  const has = v => v != null && v !== "";

  function kindOf(r) {
    const e = String(r.event || "").toLowerCase();
    if (e.includes("punt")) return "punt";
    if (e === "kickoff") return "kickoff";
    if (e.includes("penalty")) return "penalty";
    if (e.includes("kneel")) return "kneel";
    if (e.includes("spike")) return "spike";
    if (e.includes("extra_point") || e === "xp" || e.includes("pat")) return "xp";
    if (e.includes("two_point") || e.includes("2pt")) return "two_point";
    if (e.includes("scramble")) return "scramble";
    if (e.startsWith("field_goal")) return "fg";
    if (e.includes("interception")) return "int";
    if (e.includes("sack")) return "sack";
    if (e.includes("incomplete")) return "incomplete";
    if (has(r.receiver_id)) return "pass";
    if (e === "pass" || e.includes("pass") || e === "complete") return "pass";
    return "run";
  }

  function homeAttacksRight(quarter) { const q = num(quarter, 1); return q >= 5 ? true : q % 2 === 1; }
  function attackDir(row, data) { return (row.team === data.home) === homeAttacksRight(row.quarter) ? 1 : -1; }
  function absX(yardline, dir) { const y = num(yardline, 50); return dir > 0 ? 100 - y : y; }
  function endZoneOwners(quarter, data) {
    return homeAttacksRight(quarter) ? { left: data.home, right: data.away } : { left: data.away, right: data.home };
  }
  function quarterClock(row) {
    const c = num(row.clock_before, 0), q = num(row.quarter, 1);
    if (q >= 5) return Math.max(0, Math.round(c));
    return Math.max(0, Math.round(c - (4 - q) * 900));
  }
  function fmtClock(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
  function ordinal(d) { return ["", "1ST", "2ND", "3RD", "4TH"][num(d, 1)] || (d + "TH"); }
  function sideLabel(yardline, team, data) {
    const y = Math.round(num(yardline, 50));
    if (y === 50) return "50";
    const opp = team === data.home ? data.away : data.home;
    return y < 50 ? opp + " " + y : team + " " + (100 - y);
  }
  function downDistance(r, data) {
    const dist = num(r.distance, 10), yl = num(r.yardline, 50);
    const goal = dist >= yl;
    return ordinal(r.down) + " & " + (goal ? "GOAL" : (Math.round(dist * 10) / 10)) + " · " + sideLabel(yl, r.team, data);
  }
  function isScore(r, prev) {
    return num(r.home_score, 0) !== num(r.home_score_before, num(prev && prev.home_score, 0)) ||
           num(r.away_score, 0) !== num(r.away_score_before, num(prev && prev.away_score, 0));
  }
  function isTurnover(r) { const e = String(r.event || "").toLowerCase(); return kindOf(r) === "int" || e.includes("fumble_lost") || (e.includes("fumble") && !e.includes("recovered_by_offense")); }
  function isFourthAttempt(r) { const k = kindOf(r); return num(r.down, 1) === 4 && k !== "punt" && k !== "fg" && !QUICK_KINDS.includes(k); }
  function isMissedFG(r) { return String(r.event || "").toLowerCase() === "field_goal_missed"; }
  function isKey(r, prev) { return isScore(r, prev) || isTurnover(r) || isFourthAttempt(r) || isMissedFG(r); }
  const QUICK_KINDS = ["penalty", "kneel", "spike", "xp", "two_point"];
  function isQuick(r) { return QUICK_KINDS.includes(kindOf(r)); }
  function isFirstDown(r) {
    const k = kindOf(r);
    if (k === "punt" || k === "fg" || k === "penalty" || k === "kneel" || k === "int" || k === "incomplete" || k === "sack") return false;
    return num(r.yards, 0) >= num(r.distance, 10);
  }
  function isNotable(r) { const k = kindOf(r); return isFirstDown(r) || num(r.yards, 0) >= 10 || k === "sack" || (k === "incomplete" && num(r.down, 1) >= 3); }

  function callout(r, prev) {
    const e = String(r.event || "").toLowerCase(), k = kindOf(r);
    if (e.includes("touchdown")) return "TOUCHDOWN";
    if (k === "int") return "INTERCEPTION";
    if (e.includes("fumble")) return "FUMBLE";
    if (e.includes("safety")) return "SAFETY";
    if (e === "field_goal_made") return "FIELD GOAL";
    if (e === "field_goal_missed") return "NO GOOD";
    if (isFourthAttempt(r)) return (num(r.yards, 0) >= num(r.distance, 10) || isScore(r, prev)) ? "4TH DOWN CONVERTED" : "4TH DOWN STOP";
    if (isScore(r, prev)) return "SCORE";
    return null;
  }

  function buildIndex(data) {
    const names = {};
    (data.players || []).forEach(p => { names[String(p.player_id)] = p; });
    (data.panel_players || []).forEach(p => { if (!names[String(p.player_id)]) names[String(p.player_id)] = p; });
    (data.plays || []).forEach(r => ["running_stats", "running_stats_before"].forEach(k => {
      const rs = r[k]; if (!rs) return;
      Object.keys(rs).forEach(team => Object.keys(rs[team] || {}).forEach(id => { if (!names[id] && rs[team][id].player_name) names[id] = { player_id: id, player_name: rs[team][id].player_name, team }; }));
    }));
    const qb = {}, qbId = {};
    (data.panel_players || []).forEach(p => { if (p.stat === "passing_yards" && !qb[p.team]) { qb[p.team] = p.player_name; qbId[p.team] = String(p.player_id); } });
    (data.players || []).forEach(p => { if (p.position === "QB" && !qb[p.team]) { qb[p.team] = p.player_name; qbId[p.team] = String(p.player_id); } });
    return { names, qb, qbId };
  }
  function shortName(n) { if (!n) return n; const parts = String(n).split(" "); return parts.length > 1 ? parts[0][0] + ". " + parts.slice(1).join(" ") : n; }
  function hash(v) { let h = 2166136261; const s = String(v); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  function passerId(r, idx) { return has(r.passer_id) ? String(r.passer_id) : (idx.qbId[r.team] || null); }
  function passerName(r, idx) { const id = passerId(r, idx); return (id && idx.names[id] && idx.names[id].player_name) || idx.qb[r.team] || r.team; }

  function describe(r, idx) {
    const k = kindOf(r), e = String(r.event || ""), y = num(r.yards, 0), team = r.team;
    const rec = idx.names[String(r.receiver_id)], rush = idx.names[String(r.rusher_id)];
    const qb = passerName(r, idx);
    const yd = Math.abs(Math.round(y)) === 1 ? "yard" : "yards";
    let t;
    if (k === "punt") return team + " punts" + (has(r.punt_net_yards) ? " · modeled net " + Math.round(r.punt_net_yards) + " yards" : "");
    if (k === "kickoff") return team + " receives the kickoff" + (r.touchback ? " · touchback" : " · return to own " + Math.round(100 - num(r.receiving_yardline, 65)));
    if (k === "penalty") {
      const pt = r.penalty_team, py = r.penalty_yards;
      if (has(pt) && has(py)) return "Penalty on " + pt + ", " + Math.abs(Math.round(num(py, 0))) + " yards, no play";
      if (has(pt)) return "Penalty on " + pt + ", no play";
      return "Penalty, no play";
    }
    if (k === "spike") return qb + " spikes the ball";
    if (k === "xp") return team + " extra point" + (r.result === "made" ? " is good" : r.result === "missed" ? " is no good" : " attempt");
    if (k === "two_point") return team + " two-point try" + (r.result === "made" ? " is good" : " fails");
    if (k === "kneel") return (rush ? rush.player_name : qb) + " takes a knee";
    if (k === "scramble") return (rush ? rush.player_name : qb) + " scrambles for " + Math.round(y) + " " + yd;
    if (k === "fg") return team + (e.endsWith("made") ? " makes" : " misses") + " a " + Math.round(num(r.yardline, 0) + 17) + "-yard field goal";
    if (k === "int") return qb + " is intercepted";
    if (k === "incomplete") return qb + " pass incomplete" + (rec ? " intended for " + rec.player_name : "");
    if (k === "sack") return qb + " is sacked" + (y < 0 ? " for a loss of " + Math.abs(Math.round(y)) + " " + yd : "");
    if (k === "pass" && rec) t = qb + " pass complete to " + rec.player_name + " for " + Math.round(y) + " " + yd;
    else if (rush) {
      const dirs = ["up the middle", "right", "left"];
      t = rush.player_name + " runs " + dirs[hash(r.step) % dirs.length] + " for " + Math.round(y) + " " + yd;
    } else t = team + ": " + e.replace(/_/g, " ");
    if (e.includes("touchdown")) t += ", touchdown";
    if (e.includes("fumble")) t += " and fumbles";
    if (num(r.down, 1) === 4) t += " on fourth down";
    return t;
  }

  /* ---------- cumulative stats ----------
   * Preferred: row.running_stats / row.running_stats_before (team -> player_id -> fields).
   * Fallback (legacy data without running_stats): accumulate from the play log events. */
  function blankLine(name) { const o = { player_name: name || null }; STAT_FIELDS.forEach(f => { o[f] = 0; }); return o; }
  function normTable(rs, idx) {
    const out = {};
    Object.keys(rs || {}).forEach(team => {
      out[team] = {};
      Object.keys(rs[team] || {}).forEach(id => {
        const src = rs[team][id] || {}; const o = blankLine(src.player_name || (idx.names[id] || {}).player_name);
        STAT_FIELDS.forEach(f => { o[f] = num(src[f], 0); });
        out[team][id] = o;
      });
    });
    return out;
  }
  function cloneTable(t) { const o = {}; Object.keys(t).forEach(team => { o[team] = {}; Object.keys(t[team]).forEach(id => { o[team][id] = Object.assign({}, t[team][id]); }); }); return o; }
  function accumulate(tab, r, idx) {
    const k = kindOf(r), e = String(r.event || "").toLowerCase(), y = num(r.yards, 0), team = r.team;
    const line = id => { tab[team] = tab[team] || {}; if (!tab[team][id]) tab[team][id] = blankLine((idx.names[id] || {}).player_name); return tab[team][id]; };
    const td = e.includes("touchdown");
    const qid = passerId(r, idx);
    if (k === "pass" && has(r.receiver_id)) {
      const rc = line(String(r.receiver_id)); rc.targets++; rc.receptions++; rc.receiving_yards += y; if (td) rc.receiving_tds++;
      if (qid) { const q = line(qid); q.passing_attempts++; q.passing_completions++; q.passing_yards += y; if (td) q.passing_tds++; }
    } else if (k === "incomplete") {
      if (has(r.receiver_id)) line(String(r.receiver_id)).targets++;
      if (qid) line(qid).passing_attempts++;
    } else if (k === "int") {
      if (has(r.receiver_id)) line(String(r.receiver_id)).targets++;
      if (qid) { const q = line(qid); q.passing_attempts++; q.interceptions++; }
    } else if (k === "sack") {
      if (qid) line(qid).sacks_taken++;
    } else if (k === "run" || k === "scramble" || k === "kneel") {
      const id = has(r.rusher_id) ? String(r.rusher_id) : qid;
      if (id) { const ru = line(id); ru.carries++; ru.rushing_yards += y; if (td) ru.rushing_tds++; }
    }
  }
  function statTables(data, idx) {
    idx = idx || buildIndex(data);
    const plays = data.plays || []; const before = [], after = []; let run = {};
    plays.forEach((r, i) => {
      const b = r.running_stats_before ? normTable(r.running_stats_before, idx) : (i > 0 ? after[i - 1] : {});
      let a;
      if (r.running_stats) a = normTable(r.running_stats, idx);
      else { run = cloneTable(b); accumulate(run, r, idx); a = run; }
      before.push(b); after.push(a);
    });
    const sourced = plays.length > 0 && plays.every(r => r.running_stats);
    return { before, after, sourced };
  }
  /* Grouped stat lines for one team from a table. */
  function teamLines(table, team) {
    const rows = Object.keys((table || {})[team] || {}).map(id => Object.assign({ player_id: id }, table[team][id]));
    const byName = (a, b) => String(a.player_name || a.player_id).localeCompare(String(b.player_name || b.player_id));
    const passers = rows.filter(r => r.passing_attempts > 0 || r.sacks_taken > 0)
      .sort((a, b) => b.passing_attempts - a.passing_attempts || b.passing_yards - a.passing_yards || byName(a, b));
    const rushing = rows.filter(r => r.carries > 0).sort((a, b) => b.carries - a.carries || b.rushing_yards - a.rushing_yards || byName(a, b)).slice(0, 3);
    const receiving = rows.filter(r => r.targets > 0 || r.receptions > 0).sort((a, b) => b.receiving_yards - a.receiving_yards || b.receptions - a.receptions || byName(a, b)).slice(0, 4);
    return { passing: passers.slice(0, 1), rushing, receiving };
  }
  /* Participant ids for the current play (passer, rusher, receiver), capped. */
  function participants(r, idx) {
    const k = kindOf(r), out = [];
    const add = v => { if (has(v) && !out.includes(String(v)) && out.length < HOT_CAP) out.push(String(v)); };
    if (Array.isArray(r.involved_player_ids)) { r.involved_player_ids.forEach(add); return out; }
    if (k === "pass" || k === "incomplete" || k === "int" || k === "sack") add(passerId(r, idx));
    add(r.rusher_id); add(r.receiver_id);
    return out;
  }

  /* ---------- drives ---------- */
  function deriveDrives(plays) {
    const out = []; let start = 0;
    for (let i = 0; i < plays.length; i++) {
      const r = plays[i], n = plays[i + 1];
      const halfEnd = n && num(r.quarter, 1) === 2 && num(n.quarter, 1) === 3;
      if (!n || n.team !== r.team || halfEnd || isScore(r, plays[i - 1])) {
        const seg = plays.slice(start, i + 1);
        const e = String(r.event || "").toLowerCase(), k = kindOf(r);
        let outcome = "End of half";
        if (e.includes("touchdown")) outcome = "Touchdown";
        else if (e === "field_goal_made") outcome = "Field goal";
        else if (e === "field_goal_missed") outcome = "Missed field goal";
        else if (k === "punt") outcome = "Punt";
        else if (k === "int") outcome = "Interception";
        else if (e.includes("fumble")) outcome = "Fumble";
        else if (isFourthAttempt(r) && n && n.team !== r.team) outcome = "Turnover on downs";
        else if (!n) outcome = "End of game";
        else if (!halfEnd && n.team !== r.team) outcome = "Change of possession";
        const yards = seg.filter(x => { const kk = kindOf(x); return kk !== "punt" && kk !== "fg" && kk !== "penalty"; }).reduce((s, x) => s + num(x.yards, 0), 0);
        const endClock = n && !halfEnd ? num(n.clock_before, 0) : (halfEnd ? 1800 : 0);
        out.push({ end_play_index: i, team: r.team, plays: seg.filter(x => kindOf(x) !== "penalty").length, yards: Math.round(yards),
          elapsed_seconds: Math.max(0, Math.round(num(seg[0].clock_before, 0) - endClock)), outcome, derived: true });
        start = i + 1;
      }
    }
    return out;
  }

  function annotate(data) {
    const idx = buildIndex(data);
    const rows = data.plays || [];
    const plays = rows.map((r, i, a) => {
      const prev = a[i - 1], next = a[i + 1];
      const dir = attackDir(r, data), los = absX(r.yardline, dir), k = kindOf(r);
      let endX = Math.max(-5, Math.min(105, los + dir * num(r.yards, 0)));
      if (String(r.event || "").includes("touchdown")) endX = dir > 0 ? 103 : -3;
      if (k === "incomplete" || k === "fg" || k === "penalty") endX = los;
      let nextLos = null;
      if (next && num(next.quarter, 1) === num(r.quarter, 1)) nextLos = absX(next.yardline, attackDir(next, data));
      const goal = num(r.distance, 10) >= num(r.yardline, 50);
      const fdX = goal ? null : los + dir * num(r.distance, 10);
      const quick = isQuick(r);
      const key = !quick && isKey(r, prev);
      return {
        i, row: r, dir, los, endX, kind: k, fdX, nextLos, key, quick, madeFG: String(r.event || "").toLowerCase() === "field_goal_made",
        notable: !key && !quick && isNotable(r),
        callout: key ? callout(r, prev) : null,
        score: isScore(r, prev),
        dd: downDistance(r, data), text: describe(r, idx),
        qClock: quarterClock(r), owners: endZoneOwners(r.quarter, data),
        homeBefore: num(r.home_score_before, num(prev && prev.home_score, 0)),
        awayBefore: num(r.away_score_before, num(prev && prev.away_score, 0)),
        homeAfter: num(r.home_score, 0), awayAfter: num(r.away_score, 0),
        hot: participants(r, idx),
      };
    });
    const drives = Array.isArray(data.drive_summaries) && data.drive_summaries.length ? data.drive_summaries.map(d => Object.assign({ derived: false }, d)) : deriveDrives(rows);
    return { plays, idx, drives };
  }

  function playTiming(p) {
    if (p.quick) return { presnap: 0, action: QUICK_ACTION, hold: QUICK - QUICK_ACTION, total: QUICK, overlap: QUICK_OVERLAP };
    const base = (p.key ? KEY : ROUTINE) * 1.1;
    const pass = ["pass", "int", "incomplete"].includes(p.kind), kick = ["fg", "punt"].includes(p.kind);
    const action = pass ? base + 1 : kick ? base * (1 - .25 * (1 - (PHASE.throw - .08))) : base;
    p.phases = { snap: PHASE.snap * base / action, throw: PHASE.throw * base / action,
      catch: (PHASE.catch * base + (pass ? 1 : 0)) / action, end: 1 };
    if (kick) p.phases.throw = .08 + (PHASE.throw - .08) * base / action;
    const hold = p.madeFG ? HOLD_FG : (p.key ? CALLOUT_HOLD : (p.notable ? HOLD_NOTABLE : HOLD));
    return { presnap: 0, action, hold, total: action + hold, overlap: OVERLAP };
  }
  function playSeg(p, t, extra) {
    const pt = playTiming(p);
    return Object.assign({ type: "play", playIndex: p.i, key: p.key, notable: p.notable, quick: p.quick, madeFG: p.madeFG, presnap: 0, action: pt.action, hold: pt.hold,
      actionStart: t, resultAt: t + pt.action, start: t, end: t + pt.total, setupNext: null, setupAt: null, overlap: 0, _ov: pt.overlap }, extra || {});
  }
  /* Next-setup overlap only when the very next segment is the actual next play (no card/cut between). */
  function linkSetups(segs) {
    for (let k = 0; k < segs.length - 1; k++) {
      const s = segs[k], n = segs[k + 1];
      if (s.type === "play" && n.type === "play" && n.playIndex === s.playIndex + 1) { s.setupNext = n.playIndex; s.overlap = s._ov; s.setupAt = s.end - s._ov; }
      if (s.type === "play") delete s._ov;
    }
    const l = segs[segs.length - 1]; if (l && l._ov != null) delete l._ov;
    segs.forEach(s => { if (s._ov != null) delete s._ov; });
  }

  function buildFull(data) {
    const { plays, drives } = annotate(data);
    const driveAt = new Map(drives.map(d => [num(d.end_play_index, -1), d]));
    const segs = [{ type: "intro", playIndex: 0, start: 0, end: INTRO },
      { type: "coin", playIndex: 0, start: INTRO, end: INTRO + 2 }]; let t = INTRO + 2;
    plays.forEach((p, i) => {
      const s = playSeg(p, t, driveAt.has(i - 1) ? { driveLT: driveAt.get(i - 1) } : null); segs.push(s); t = s.end;
      const next = plays[i + 1];
      const q = num(p.row.quarter, 1);
      if (!next || num(next.row.quarter, 1) !== q) { segs.push({ type: "quarter", quarter: q, playIndex: i, start: t, end: t + QUARTER_CARD }); t += QUARTER_CARD; }
    });
    segs.push({ type: "final", playIndex: plays.length - 1, start: t, end: t + FINAL_HOLD }); t += FINAL_HOLD;
    linkSetups(segs);
    const tl = { mode: "full", plays, drives, segments: segs, duration: t };
    tl.phase_breakdown = phaseBreakdown(tl); return tl;
  }

  function buildHighlight(data) {
    const { plays, drives } = annotate(data);
    const driveAt = new Map(drives.map(d => [num(d.end_play_index, -1), d]));
    const prio = p => { const c = p.callout || ""; if (p.score) return 0; if (/INTERCEPTION|FUMBLE/.test(c)) return 1; if (/4TH|NO GOOD/.test(c)) return 2; if (p.key) return 3; if (num(p.row.yards, 0) >= 20) return 4; if (p.notable && num(p.row.yards, 0) >= 10) return 5; return 9; };
    const cands = plays.filter(p => prio(p) < 9).sort((a, b) => prio(a) - prio(b) || Math.abs(num(b.row.yards, 0)) - Math.abs(num(a.row.yards, 0)) || a.i - b.i);
    let budget = HL_MAX - HL_INTRO - HL_FINAL; const chosen = new Set();
    for (const p of cands) { const c = playTiming(p).total + HL_CUT; if (c <= budget) { chosen.add(p.i); budget -= c; } }
    const order = [...chosen].sort((a, b) => a - b);
    const segs = [{ type: "intro", playIndex: order.length ? order[0] : 0, start: 0, end: HL_INTRO, highlight: true }]; let t = HL_INTRO; let last = -2;
    order.forEach(i => {
      if (i !== last + 1 && last >= 0) { segs.push({ type: "cut", playIndex: i, prevPlay: last, start: t, end: t + HL_CUT }); t += HL_CUT; }
      const s = playSeg(plays[i], t, { highlight: true, driveLT: driveAt.get(i - 1) || null }); segs.push(s); t = s.end; last = i;
    });
    segs.push({ type: "final", playIndex: plays.length - 1, start: t, end: t + HL_FINAL }); t += HL_FINAL;
    linkSetups(segs);
    const tl = { mode: "highlight", plays, drives, segments: segs, duration: t };
    tl.phase_breakdown = phaseBreakdown(tl); return tl;
  }

  /* Non-overlapping phase breakdown; categories sum to duration. overlap_seconds is a SUBSET of the holds. */
  function phaseBreakdown(tl) {
    const r3 = v => Math.round(v * 1000) / 1000;
    const o = { play_animation: 0, routine_holds: 0, key_play_callouts: 0, quick_beats: 0, cards: 0 };
    const sub = { routine_n: 0, routine_s: 0, notable_n: 0, notable_s: 0, made_fg_n: 0, made_fg_s: 0, callout_n: 0, quick_n: 0, intro_s: 0, quarter_cards_n: 0, quarter_cards_s: 0, final_s: 0, cuts_n: 0, cuts_s: 0, drive_lower_thirds_n: 0 };
    let overlap = 0, overlapN = 0;
    tl.segments.forEach(s => {
      const d = s.end - s.start;
      if (s.type === "play") {
        if (s.driveLT) sub.drive_lower_thirds_n++;
        if (s.overlap) { overlap += s.overlap; overlapN++; }
        if (s.quick) { o.quick_beats += d; sub.quick_n++; return; }
        o.play_animation += s.action;
        if (s.madeFG) { o.routine_holds += s.hold; sub.made_fg_n++; sub.made_fg_s += s.hold; }
        else if (s.key) { o.key_play_callouts += s.hold; sub.callout_n++; }
        else if (s.notable) { o.routine_holds += s.hold; sub.notable_n++; sub.notable_s += s.hold; }
        else { o.routine_holds += s.hold; sub.routine_n++; sub.routine_s += s.hold; }
      } else {
        o.cards += d;
        if (s.type === "intro") sub.intro_s += d; else if (s.type === "final") sub.final_s += d;
        else if (s.type === "quarter") { sub.quarter_cards_n++; sub.quarter_cards_s += d; } else if (s.type === "cut") { sub.cuts_n++; sub.cuts_s += d; }
      }
    });
    Object.keys(o).forEach(k => { o[k] = r3(o[k]); }); Object.keys(sub).forEach(k => { sub[k] = r3(sub[k]); });
    const sum = r3(Object.values(o).reduce((a, b) => a + b, 0));
    return Object.assign(o, { total: sum, duration: r3(tl.duration), overlap_seconds: r3(overlap), overlap_count: overlapN,
      overlap_note: "overlap_seconds is the last part of holds during which the next play's formation/badge is set; already inside routine_holds/key_play_callouts/quick_beats, not extra time",
      routine_holds_subcounts: sub });
  }

  /* Truthful note about quick beats + scoring tries present in the trace. */
  function describeQuick(data) {
    const rows = data.plays || []; const c = {};
    rows.forEach(r => { const k = kindOf(r); if (QUICK_KINDS.includes(k)) c[k] = (c[k] || 0) + 1; });
    const tds = rows.filter(r => String(r.event || "").includes("touchdown"));
    const deltas = tds.map(r => Math.max(num(r.home_score, 0) - num(r.home_score_before, 0), num(r.away_score, 0) - num(r.away_score_before, 0)));
    const pen = rows.filter(r => kindOf(r) === "penalty");
    return { quick_beat_counts: c, quick_beat_seconds_each: QUICK,
      extra_point_events_in_trace: (c.xp || 0) + (c.two_point || 0),
      xp_note: (c.xp || c.two_point) ? "Extra-point / two-point rows rendered as 1.2s quick beats with score update."
        : "Trace has no separate extra-point or two-point rows; touchdown rows carry bundled score changes (" + deltas.join(", ") + " points). No XP beat is rendered; the score updates once at the touchdown result.",
      penalty_note: pen.length ? (pen.some(r => has(r.penalty_yards)) ? "Penalty yards shown where logged." : "Trace logs " + pen.length + " penalty_no_play rows without penalized team or yardage; text reads 'Penalty, no play' and never infers yards.") : "No penalties in trace." };
  }

  function segmentAt(tl, t) {
    const s = tl.segments; let lo = 0, hi = s.length - 1;
    if (t <= 0) return s[0];
    if (t >= tl.duration) return s[s.length - 1];
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m].start <= t) lo = m; else hi = m - 1; }
    return s[lo];
  }

  /* Phase fractions inside a play's ACTION window. Result lands at f=1. */
  const PHASE = { snap: 0.14, throw: 0.36, catch: 0.66, end: 1.0 };

  /* Synchronization contract: what every overlay shows at time t. Pure.
   * phase: intro | action | result | next_setup | quick | quarter | final | cut
   * formation: { play, f } — play whose 22 players are drawn and its action fraction (-1 = settled pre-snap stance). */
  function syncAt(tl, t) {
    const seg = segmentAt(tl, t);
    const pi = seg.playIndex != null ? seg.playIndex : -1;
    const base = { seg, nextSnap: false, quickLabel: null };
    if (seg.type === "play") {
      const result = t >= seg.resultAt;
      const setup = seg.setupNext != null && t >= seg.setupAt;
      const f = result ? 1 : Math.max(0, Math.min(1, (t - seg.actionStart) / seg.action));
      const phase = setup ? "next_setup" : (seg.quick ? "quick" : (result ? "result" : "action"));
      return Object.assign(base, { phase, f, play: pi, badge: setup ? seg.setupNext : pi, state: { play: pi, after: result },
        ticker: result ? pi : pi - 1, tickerDim: setup || !result, nextSnap: setup,
        formation: setup ? { play: seg.setupNext, f: -1 } : (seg.quick ? { play: pi, f: -1 } : { play: pi, f }),
        sinceResult: result ? t - seg.resultAt : -1, hot: setup ? [] : tl.plays[pi].hot });
    }
    if (seg.type === "intro" || seg.type === "coin") return Object.assign(base, { phase: seg.type, f: 0, play: -1, badge: -1, state: { play: -1, after: true }, ticker: -1, tickerDim: true,
      formation: { play: Math.max(0, pi), f: -1 }, sinceResult: -1, hot: [] });
    if (seg.type === "cut") {
      return Object.assign(base, { phase: "cut", f: 0, play: pi, badge: pi, state: { play: pi, after: false }, ticker: pi - 1, tickerDim: true, nextSnap: true,
        formation: { play: pi, f: -1 }, sinceResult: -1, hot: [] }); }
    // quarter / final: hold on the last resolved play, its end-of-play positions
    return Object.assign(base, { phase: seg.type, f: 1, play: pi, badge: pi, state: { play: pi, after: true }, ticker: pi, tickerDim: false,
      formation: { play: pi, f: 1 }, sinceResult: -1, hot: [] });
  }

  function stillTimes(tl) {
    const segs = tl.segments.filter(s => s.type === "play"), out = {};
    const st = (k, t) => { const sy = syncAt(tl, t); out[k] = { t, step: sy.formation && tl.plays[sy.formation.play] ? tl.plays[sy.formation.play].row.step : null, phase: sy.phase }; };
    const pick = segs.find(s => tl.plays[s.playIndex].kind === "pass" && s.notable && s.playIndex > 10 && s.setupNext != null) || segs[Math.floor(segs.length / 3)];
    if (pick) { st("action_mid", pick.start + pick.action * 0.5); st("result_hold", pick.resultAt + 0.3); st("next_setup", pick.end - 0.4); }
    const key = segs.find(s => s.key && !s.madeFG && s.setupNext != null); if (key) { st("callout_result", key.resultAt + 1.0); st("callout_next_setup", key.end - 0.3); }
    const q = segs.find(s => s.quick); if (q) { st("quick_beat", q.start + 0.15); st("quick_result", q.resultAt + 0.2); }
    const lt = segs.find(s => s.driveLT); if (lt) st("drive_lowerthird", lt.start + 0.6);
    const qc = tl.segments.find(s => s.type === "quarter"); if (qc) st("quarter_card", qc.start + 1.0);
    const cut = tl.segments.find(s => s.type === "cut"); if (cut) st("highlight_cut", cut.start + 0.25);
    st("intro", 1.5); st("final", tl.duration - 1.0);
    return out;
  }

  /* ---------- layout + projection (pure; tested for field bounds) ----------
   * Fixed camera at midfield: both end zones (x -10..110) always visible, strictly between the side panels. */
  function layout(W, H) {
    const sq = Math.abs(W - H) < 4;
    if (!sq) {
      const pw = 404, g = 14, x0 = g + pw + g, x1 = W - g - pw - g, cw = x1 - x0;
      return { sq, W, H,
        panelL: { x: g, y: g, w: pw, h: 872 }, panelR: { x: W - g - pw, y: g, w: pw, h: 872 },
        board: { x: x0, y: g, w: cw, h: 92 }, wp: { x: x0, y: 114, w: cw, h: 150 },
        col: { x0, x1 }, field: { top: 846 - ((cw - 20) / 120) * 53.333 * 1.31 / 1.62, bottom: 846, ppy: (cw - 20) / 120, clipTop: 272, clipBottom: 886 },
        ddBadge: null, ticker: { x: g, y: 898, w: W - 2 * g, h: 92 }, footer: { y: 1004 } };
    }
    const pw = 262, g = 10, x0 = g + pw + 10, x1 = W - g - pw - 10, cw = x1 - x0;
    return { sq, W, H,
      panelL: { x: g, y: 98, w: pw, h: 842 }, panelR: { x: W - g - pw, y: 98, w: pw, h: 842 },
      board: { x: g, y: g, w: W - 2 * g, h: 80 }, wp: { x: x0, y: 98, w: cw, h: 132 },
      col: { x0, x1 }, field: { top: 700 - ((cw - 12) / 120) * 53.333 * 1.31 / 1.62, bottom: 700, ppy: (cw - 12) / 120, clipTop: 238, clipBottom: 736 },
      ddBadge: { x: x0, y: 748, w: cw, h: 192 }, ticker: { x: g, y: 950, w: W - 2 * g, h: 64 }, footer: { y: 1024 } };
  }
  const CAM = 50, PERSP = 0.62;
  function project(L, camX) {
    const K = PERSP, top = L.field.top, bot = L.field.bottom;
    const A = (bot - top) * (1 + K) / K, hor = bot - A, cx = (L.col.x0 + L.col.x1) / 2, ppy = L.field.ppy;
    const cam = camX == null ? CAM : camX;
    return function (x, y, z) {
      const v = Math.max(-0.5, Math.min(1.6, y / 53.333)), d = 1 + (1 - v) * K;
      return [cx + (x - cam) * ppy / d, hor + A / d - (z || 0) * ppy / d * 0.92, 1 / d];
    };
  }
  /* Screen rectangle covered by the full playing surface incl. both end zones. */
  function fieldBounds(L) {
    const P = project(L); const pts = [[-10, 0], [110, 0], [-10, 53.333], [110, 53.333]].map(q => P(q[0], q[1]));
    return { left: Math.min(...pts.map(p => p[0])), right: Math.max(...pts.map(p => p[0])), top: Math.min(...pts.map(p => p[1])), bottom: Math.max(...pts.map(p => p[1])) };
  }

  function build(data, mode) { return mode === "full" ? buildFull(data) : buildHighlight(data); }

  const api = { phaseBreakdown, describeQuick, isQuick, QUICK, OVERLAP, QUICK_OVERLAP, HOLD_FG, layout, project, fieldBounds, build, buildFull, buildHighlight, segmentAt, syncAt, stillTimes, annotate, statTables, teamLines, participants, deriveDrives,
    kindOf, attackDir, absX, homeAttacksRight, endZoneOwners, quarterClock, fmtClock, describe, callout, hash, playTiming, buildIndex,
    PHASE, PRESNAP, ROUTINE, KEY, HOLD, HOLD_NOTABLE, CALLOUT_HOLD, DRIVE_CARD, QUARTER_CARD, HL_MAX, HOT_CAP, STAT_FIELDS, shortName };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.SLTimeline = api;
})(typeof window !== "undefined" ? window : globalThis);
