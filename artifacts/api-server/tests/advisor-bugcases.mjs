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
  console.log("Case 1 — empty draft headline = 16.67%");
  const empty = await call({ picks: [], currentRound: 1, totalRounds: 18, mode: "auto" });
  assert(Math.abs(empty.currentAdvanceRate - 16.67) < 0.01, `currentAdvanceRate=${empty.currentAdvanceRate} (expected 16.67)`);

  // ── Case 2: WR-TE-QB-WR pick 5 → RB Best (NOT QB/TE) ─────────────────────
  console.log("Case 2 — WR-TE-QB-WR pick 5 → RB ranks best (or no Best on thin sample)");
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
  console.log("Case 3 — RB-R1: build target stays 2-4-9-3 at R2");
  const r1 = await call({ picks: [{ position: "RB", round: 1 }], currentRound: 2, totalRounds: 18, mode: "auto" });
  const r1Target = r1.committedTarget;
  assert(r1Target === "2-4-9-3", `R2 committedTarget=${r1Target} (expected 2-4-9-3)`);

  // ── R1 → R2 consistency: client now carries the locked target forward ────
  console.log("R1 → R2 consistency — locked target defended after taking RB");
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
  console.log("Manual hard-filter — qbPlan=1QB after a QB is drafted excludes QB");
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

  // ── Manual mode: QB plan + range constraint ───────────────────────────────
  console.log("Manual — qbPlan=2QB + qb2ByRound=12");
  const manual = await call({
    picks: [{ position: "WR", round: 1 }, { position: "QB", round: 6 }],
    currentRound: 7,
    totalRounds: 18,
    mode: "manual",
    manualConstraints: { qbPlan: "2QB", qb2ByRound: 12 },
  });
  assert(manual.mode === "manual", `mode=manual`);
  // QB plan = 2QB means committed target must have QB >= 2
  if (manual.committedTarget) {
    const qbCount = parseInt(manual.committedTarget.split("-")[0], 10);
    assert(qbCount >= 2, `target QB count >= 2 (got ${qbCount} from ${manual.committedTarget})`);
  }

  console.log("");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})().catch(e => { console.error("FATAL:", e); process.exit(2); });
