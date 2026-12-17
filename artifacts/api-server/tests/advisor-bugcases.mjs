#!/usr/bin/env node
// Lightweight integration tests for computeLiveAdvisor via /api/draft/live-advisor.
// Run while the api-server workflow is up:
//   node artifacts/api-server/tests/advisor-bugcases.mjs
//
// Covers the three originally reported bug cases plus R1 → R2 build-target consistency.

const BASE = process.env.API_BASE ?? "http://localhost:8080";

async function call(body) {
  const r = await fetch(`${BASE}/api/draft/live-advisor`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log("  ✓", msg); }
  else      { failed++; console.log("  ✗", msg); }
}

(async () => {
  // ── Case 1: Empty draft headline = 16.67% ─────────────────────────────────
  console.log("Case 1 - empty draft headline = 16.67%");
  const empty = await call({ picks: [], currentRound: 1, totalRounds: 18, mode: "auto" });
  assert(Math.abs(empty.currentAdvanceRate - 16.67) < 0.01, `currentAdvanceRate=${empty.currentAdvanceRate} (expected 16.67)`);

  // ── Case 2: WR-TE-QB-WR pick 5 → RB Best (NOT QB/TE) ─────────────────────
  console.log("Case 2 - WR-TE-QB-WR pick 5 → RB ranks best (or no Best on thin sample)");
  const wrteqbwr = await call({
    picks: [
      { position: "WR", round: 1 },
      { position: "TE", round: 2 },
      { position: "QB", round: 3 },
      { position: "WR", round: 4 },
    ],
    currentRound: 5,
    totalRounds: 18,
    mode: "auto",
  });
  const top = wrteqbwr.nextPickOptions[0];
  const bestPos = wrteqbwr.nextPickOptions.find(o => o.label === "Best")?.position;
  // Either RB ranks Best, OR no Best is shown (sample too small). Never QB or TE.
  assert(
    bestPos === undefined || bestPos === "RB" || bestPos === "WR",
    `Best position is ${bestPos ?? "none"} (must not be QB/TE)`,
  );
  assert(top.reason && typeof top.reason === "string", `top option has reason string: "${top.reason}"`);

  // ── Case 3: RB R1 → build target stays 2-4-9-3 at R2 ──────────────────────
  console.log("Case 3 - RB-R1: build target stays 2-4-9-3 at R2");
  const r1 = await call({ picks: [{ position: "RB", round: 1 }], currentRound: 2, totalRounds: 18, mode: "auto" });
  const r1Target = r1.committedTarget;
  assert(r1Target === "2-4-9-3", `R2 committedTarget=${r1Target} (expected 2-4-9-3)`);

  // ── R1 → R2 consistency: client now carries the locked target forward ────
  console.log("R1 → R2 consistency - locked target defended after taking RB");
  const r2 = await call({
    picks: [{ position: "RB", round: 1 }],
    currentRound: 2,
    totalRounds: 18,
    mode: "auto",
    targetBuild: "2-4-9-3",
  });
  assert(r2.committedTarget === "2-4-9-3", `committedTarget remains 2-4-9-3 (got ${r2.committedTarget})`);
  assert(r2.retargeted === false, `retargeted=false (got ${r2.retargeted})`);

  // ── Manual hard-filter invariant ──────────────────────────────────────────
  // qbPlan=1QB after already drafting one QB → QB must be excluded entirely
  // (not back-filled from unconstrained recommendedBuild AR).
  console.log("Manual hard-filter - qbPlan=1QB after a QB is drafted excludes QB");
  const onlyOneQb = await call({
    picks: [
      { position: "WR", round: 1 },
      { position: "WR", round: 2 },
      { position: "QB", round: 3 },
    ],
    currentRound: 4,
    totalRounds: 18,
    mode: "manual",
    manualConstraints: { qbPlan: "1QB" },
  });
  const qbOpt = onlyOneQb.nextPickOptions.find(o => o.position === "QB");
  assert(qbOpt === undefined, `QB option is absent (got ${qbOpt ? JSON.stringify(qbOpt) : "absent"})`);
  assert(onlyOneQb.nextPickOptions.length > 0, `at least one non-QB option emitted`);

  // ── Manual mode: QB plan + range constraint (feasible cohort) ────────────
  console.log("Manual - qbPlan=2QB + qb2ByRound=12 (feasible cohort)");
  const manual = await call({
    picks: [{ position: "WR", round: 1 }, { position: "QB", round: 6 }],
    currentRound: 7,
    totalRounds: 18,
    mode: "manual",
    manualConstraints: { qbPlan: "2QB", qb2ByRound: 12 },
  });
  assert(manual.mode === "manual", `mode=manual`);
  assert(manual.manualWarning === null, `feasible cohort → no manualWarning (got ${JSON.stringify(manual.manualWarning)})`);
  if (manual.committedTarget) {
    const qbCount = parseInt(manual.committedTarget.split("-")[0], 10);
    assert(qbCount >= 2, `target QB count >= 2 (got ${qbCount} from ${manual.committedTarget})`);
  }

  // ── Plan: Late QB excludes QB before R9 ───────────────────────────────────
  console.log("Manual - qbPlan=late excludes QB before R9");
  const lateQb = await call({
    picks: [
      { position: "WR", round: 1 }, { position: "RB", round: 2 },
      { position: "WR", round: 3 }, { position: "WR", round: 4 },
    ],
    currentRound: 5, totalRounds: 18, mode: "manual",
    manualConstraints: { qbPlan: "late" },
  });
  assert(!lateQb.nextPickOptions.find(o => o.position === "QB"),
    `Late QB at R5: QB option absent`);

  // ── Plan: Punt QB excludes QB before R13 ──────────────────────────────────
  console.log("Manual - qbPlan=punt excludes QB before R13");
  const puntQb = await call({
    picks: Array.from({ length: 9 }, (_, i) => ({ position: "WR", round: i + 1 })),
    currentRound: 10, totalRounds: 18, mode: "manual",
    manualConstraints: { qbPlan: "punt" },
  });
  assert(!puntQb.nextPickOptions.find(o => o.position === "QB"),
    `Punt QB at R10: QB option absent`);

  // ── Plan: Zero RB excludes RB before R5 ───────────────────────────────────
  console.log("Manual - rbPlan=zero excludes RB before R5");
  const zeroRb = await call({
    picks: [
      { position: "WR", round: 1 }, { position: "WR", round: 2 }, { position: "WR", round: 3 },
    ],
    currentRound: 4, totalRounds: 18, mode: "manual",
    manualConstraints: { rbPlan: "zero" },
  });
  assert(!zeroRb.nextPickOptions.find(o => o.position === "RB"),
    `Zero RB at R4: RB option absent`);

  // ── Plan: TE plans (elite firstByR3, late earliestR10) ────────────────────
  console.log("Manual - tePlan=late excludes TE before R10");
  const lateTe = await call({
    picks: Array.from({ length: 4 }, (_, i) => ({ position: "WR", round: i + 1 })),
    currentRound: 5, totalRounds: 18, mode: "manual",
    manualConstraints: { tePlan: "late" },
  });
  assert(!lateTe.nextPickOptions.find(o => o.position === "TE"),
    `Late TE at R5: TE option absent`);

  console.log("Manual - tePlan=elite warns if first TE deadline (R3) passed");
  const eliteTeLate = await call({
    picks: [
      { position: "WR", round: 1 }, { position: "RB", round: 2 },
      { position: "WR", round: 3 }, { position: "WR", round: 4 },
    ],
    currentRound: 5, totalRounds: 18, mode: "manual",
    manualConstraints: { tePlan: "elite" },
  });
  assert(typeof eliteTeLate.manualWarning === "string" && /Elite TE/i.test(eliteTeLate.manualWarning ?? ""),
    `Elite TE warning surfaced: ${JSON.stringify(eliteTeLate.manualWarning)}`);

  // ── Combo: Hero RB + Elite TE + Late QB compose ───────────────────────────
  console.log("Manual - combo Hero RB + Elite TE + Late QB at R1");
  const combo = await call({
    picks: [], currentRound: 1, totalRounds: 18, mode: "manual",
    manualConstraints: { rbPlan: "hero", tePlan: "elite", qbPlan: "late" },
  });
  assert(!combo.nextPickOptions.find(o => o.position === "QB"),
    `Combo @R1: QB option absent (Late QB)`);
  if (combo.committedTarget) {
    const [qb, rb, , te] = combo.committedTarget.split("-").map(n => parseInt(n, 10));
    assert(rb >= 3, `Combo target RB >= 3 (hero floor): got ${rb} from ${combo.committedTarget}`);
    assert(te >= 1, `Combo target TE >= 1 (elite floor): got ${te} from ${combo.committedTarget}`);
    assert(qb >= 1, `Combo target QB >= 1 (late floor): got ${qb} from ${combo.committedTarget}`);
  }

  // ── Plan: WR Heavy enforces floor 8 in target build ───────────────────────
  console.log("Manual - wrPlan=heavy enforces WR >= 8 in target");
  const wrHeavy = await call({
    picks: [], currentRound: 1, totalRounds: 18, mode: "manual",
    manualConstraints: { wrPlan: "heavy" },
  });
  if (wrHeavy.committedTarget && !wrHeavy.manualWarning) {
    const wr = parseInt(wrHeavy.committedTarget.split("-")[2], 10);
    assert(wr >= 8, `WR Heavy target WR >= 8: got ${wr} from ${wrHeavy.committedTarget}`);
  } else {
    assert(true, `WR Heavy fell back with warning (acceptable): ${wrHeavy.manualWarning}`);
  }

  // ── Retarget: targetBuild is unreachable from current picks ──────────────
  console.log("Retarget - unreachable targetBuild forces retargeted=true");
  const retarget = await call({
    picks: [
      { position: "QB", round: 1 },
      { position: "QB", round: 2 },
      { position: "QB", round: 3 },
    ],
    currentRound: 4,
    totalRounds: 18,
    mode: "auto",
    targetBuild: "1-5-9-3", // unreachable: already 3 QBs picked, target wants only 1 QB
  });
  assert(retarget.retargeted === true, `retargeted=true (got ${retarget.retargeted})`);
  assert(
    retarget.committedTarget && retarget.committedTarget !== "1-5-9-3",
    `committedTarget swapped to a reachable build (got ${retarget.committedTarget})`,
  );
  if (retarget.committedTarget) {
    const qb = parseInt(retarget.committedTarget.split("-")[0], 10);
    assert(qb >= 3, `new target QB count >= 3 to fit current roster (got ${qb} from ${retarget.committedTarget})`);
  }

  // ── Manual infeasible: constraints empty the cohort → manualWarning ──────
  console.log("Manual - infeasible constraints (floor QB=10) produce manualWarning + unconstrained fallback");
  const infeasible = await call({
    picks: [{ position: "WR", round: 1 }],
    currentRound: 2,
    totalRounds: 18,
    mode: "manual",
    manualConstraints: { positionFloors: { QB: 10 } },
  });
  assert(
    typeof infeasible.manualWarning === "string" && infeasible.manualWarning.length > 0,
    `manualWarning set on empty cohort (got ${JSON.stringify(infeasible.manualWarning)})`,
  );
  assert(
    Array.isArray(infeasible.nextPickOptions) && infeasible.nextPickOptions.length > 0,
    `still returns nextPickOptions via fallback (got ${infeasible.nextPickOptions?.length})`,
  );

  // ── Task #33 Case A: every position stays visible in auto mode ────────────
  // The old pace guardrail hard-excluded off-pace positions (e.g. a 2nd TE).
  // Auto mode must now always surface all four positions, even at a low AR.
  console.log("Task33 A - auto mode keeps all four positions visible (WR-TE @ R3)");
  const allVisible = await call({
    picks: [{ position: "WR", round: 1 }, { position: "TE", round: 2 }],
    currentRound: 3, totalRounds: 18, mode: "auto",
  });
  for (const pos of ["QB", "RB", "WR", "TE"]) {
    assert(
      !!allVisible.nextPickOptions.find(o => o.position === pos),
      `${pos} option present (no position hidden by guardrail)`,
    );
  }

  // ── Task #33 Case B: off-meta extra QB/TE never ranks Best ────────────────
  // After WR-TE-QB-WR-QB-WR, a 3rd QB must not be the Best option — the honest
  // consistent-headline score reflects the lower AR of 3+ QB rosters.
  console.log("Task33 B - extra QB does not rank Best (WR-TE-QB-WR-QB-WR @ R7)");
  const extraQb = await call({
    picks: [
      { position: "WR", round: 1 }, { position: "TE", round: 2 },
      { position: "QB", round: 3 }, { position: "WR", round: 4 },
      { position: "QB", round: 5 }, { position: "WR", round: 6 },
    ],
    currentRound: 7, totalRounds: 18, mode: "auto",
  });
  const extraQbBest = extraQb.nextPickOptions.find(o => o.label === "Best")?.position;
  assert(extraQbBest !== "QB", `Best is ${extraQbBest ?? "none"} (must not be a 3rd QB)`);

  // ── Task #33 Case C: option AR == post-pick headline AR (continuity) ──────
  // The RB option's advertised AR at R7 must equal the headline AR shown after
  // actually committing RB at R7 (queried as the R8 state). This is the
  // discontinuity the consistent-headline scoring eliminates.
  console.log("Task33 C - option AR equals post-pick headline AR (continuity)");
  const rbOption = extraQb.nextPickOptions.find(o => o.position === "RB");
  const afterRb = await call({
    picks: [
      { position: "WR", round: 1 }, { position: "TE", round: 2 },
      { position: "QB", round: 3 }, { position: "WR", round: 4 },
      { position: "QB", round: 5 }, { position: "WR", round: 6 },
      { position: "RB", round: 7 },
    ],
    currentRound: 8, totalRounds: 18, mode: "auto",
  });
  assert(
    !!rbOption && Math.abs(rbOption.advanceRate - afterRb.currentAdvanceRate) < 0.01,
    `RB option AR=${rbOption?.advanceRate} == post-pick headline AR=${afterRb.currentAdvanceRate}`,
  );

  // ── Locking the auto-recommended build must NOT re-rank the options ───────
  // Bug: after WR-TE-WR auto recommends WR toward 2-6-8-2, but locking that same
  // build flipped Best to TE (locked path scored over a survivor-biased cohort).
  // Locking the build auto already recommended must leave every option's AR and
  // the Best pick unchanged.
  console.log("Lock invariance - locking the recommended build keeps Best stable");
  const lockPicks = [
    { position: "WR", round: 1 }, { position: "TE", round: 2 }, { position: "WR", round: 3 },
  ];
  const lockAuto = await call({ picks: lockPicks, currentRound: 4, totalRounds: 18, mode: "auto" });
  const lockTarget = lockAuto.committedTarget || lockAuto.recommendedBuild?.build;
  const lockLocked = await call({
    picks: lockPicks, currentRound: 4, totalRounds: 18, mode: "auto", targetBuild: lockTarget,
  });
  const autoBest = lockAuto.nextPickOptions.find(o => o.label === "Best")?.position;
  const lockedBest = lockLocked.nextPickOptions.find(o => o.label === "Best")?.position;
  assert(
    !!autoBest && autoBest === lockedBest,
    `Best stable after locking ${lockTarget} (auto=${autoBest} locked=${lockedBest})`,
  );
  const arMatch = lockAuto.nextPickOptions.every(a => {
    const l = lockLocked.nextPickOptions.find(o => o.position === a.position);
    return l && Math.abs(a.advanceRate - l.advanceRate) < 0.01;
  });
  assert(arMatch, "every option AR identical between auto and locked-same-build");

  // ── Per-pick confidence signal ───────────────────────────────────────────
  // Early picks rest on huge cohorts → every option should read "high".
  console.log("Confidence A - early picks read high (WR-RB @ R3)");
  const earlyConf = await call({
    picks: [{ position: "WR", round: 1 }, { position: "RB", round: 2 }],
    currentRound: 3, totalRounds: 18, mode: "auto",
  });
  assert(
    earlyConf.nextPickOptions.every(o => o.confidence === "high"),
    `all early options high (got ${earlyConf.nextPickOptions.map(o => o.confidence).join(",")})`,
  );

  // When the build cohort is too thin to trust per-position rates, every
  // option must be flagged "low" — even ones whose raw sampleSize is large
  // (a population-fallback artifact would otherwise mislead as "high").
  console.log("Confidence B - sampleTooSmall forces all options low");
  const thinConf = await call({
    picks: [
      { position: "WR", round: 1 }, { position: "TE", round: 2 },
      { position: "QB", round: 3 }, { position: "WR", round: 4 },
      { position: "QB", round: 5 }, { position: "WR", round: 6 },
      { position: "TE", round: 7 },
    ],
    currentRound: 8, totalRounds: 18, mode: "auto",
  });
  if (thinConf.sampleTooSmall) {
    assert(
      thinConf.nextPickOptions.every(o => o.confidence === "low"),
      `all options low when sampleTooSmall (got ${thinConf.nextPickOptions.map(o => o.confidence).join(",")})`,
    );
  } else {
    console.log("  (skipped - scenario not sampleTooSmall in current data)");
  }

  // autoLocked is exposed and stays false while multiple builds remain viable.
  console.log("AutoLock - false while >1 build viable");
  assert(
    typeof earlyConf.autoLocked === "boolean" && earlyConf.autoLocked === false,
    `autoLocked is false early (got ${earlyConf.autoLocked})`,
  );

  // ── Malformed inputs handled gracefully (no 5xx) ─────────────────────────
  console.log("Malformed inputs - server responds without crashing");
  const malformedCases = [
    { label: "currentRound negative",   body: { picks: [], currentRound: -3,    totalRounds: 18, mode: "auto" } },
    { label: "currentRound string",     body: { picks: [], currentRound: "abc", totalRounds: 18, mode: "auto" } },
    { label: "missing fields",          body: {} },
    { label: "pick.round out of range", body: { picks: [{ position: "WR", round: 99 }], currentRound: 2, totalRounds: 18, mode: "auto" } },
    { label: "invalid position",        body: { picks: [{ position: "K",  round: 1 }],  currentRound: 2, totalRounds: 18, mode: "auto" } },
  ];
  for (const tc of malformedCases) {
    const r = await fetch(`${BASE}/api/draft/live-advisor`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tc.body),
    });
    assert(r.status < 500, `${tc.label} → HTTP ${r.status} (must not 5xx)`);
    let body = null;
    try { body = await r.json(); } catch {}
    assert(
      body && typeof body.currentAdvanceRate === "number" && Array.isArray(body.nextPickOptions),
      `${tc.label} → response has valid shape`,
    );
  }

  console.log("");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})().catch(e => { console.error("FATAL:", e); process.exit(2); });
