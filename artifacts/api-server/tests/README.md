# Advisor regression tests

Two complementary test surfaces lock in the Auto/Manual recommendation rework
(Task 7). Both target the live advisor and its UI in
`artifacts/draft-assistant/src/components/draft/LiveAdvisorPanel.tsx`.

## 1. API tests — `advisor-bugcases.mjs`

Integration tests that exercise `POST /api/draft/live-advisor` against a
running `api-server` workflow. Cases:

- Empty draft headline = 16.67%
- WR-TE-QB-WR pick-5: Best is RB (never QB/TE) on thin sample
- RB-R1 pick-2 target = `2-4-9-3`
- Committed target defended when reachable (R1 → R2 consistency)
- Manual `qbPlan=1QB` after drafting a QB excludes QB from options
- Manual feasible cohort: `qbPlan=2QB` + `qb2ByRound=12` → no `manualWarning`
- Retarget: unreachable `targetBuild` → `retargeted: true` + swapped target
- Manual infeasible cohort: `positionFloors.QB=10` → `manualWarning` set,
  unconstrained `nextPickOptions` returned as fallback
- Malformed inputs (negative/string `currentRound`, empty body, out-of-range
  `pick.round`, invalid position) never 5xx; response shape stays valid

### Run

```bash
# from repo root, with the api-server workflow running on :8080
pnpm --filter @workspace/api-server run test:advisor
# or explicitly:
API_BASE=http://localhost:8080 node artifacts/api-server/tests/advisor-bugcases.mjs
```

Exits non-zero on any failure.

## 2. UI tests — `advisor-ui-plan.md`

A persisted Playwright-style test plan executed through the Replit testing
skill (`runTest`). It covers Auto↔Manual toggle, lock/unlock behavior, the
sample-too-small banner, the lottery-build reveal, and the manual stepper
updating `manualConstraints`. See `advisor-ui-plan.md` in this directory for
the full plan and how to run it.
