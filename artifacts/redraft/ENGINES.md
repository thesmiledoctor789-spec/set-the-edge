# DraftIQu Redraft — Engine Registry

Every engine is versioned with an exported constant and a doc header in its
source file. Bump the version whenever an engine's observable behavior or
public interface changes, and record what changed here.

| Engine | Version | Source | Constant |
| --- | --- | --- | --- |
| DraftEngine | 1.0.0 | `src/lib/draft/engine.ts` | `DRAFT_ENGINE_VERSION` |
| SimulationEngine | 1.1.0 | `src/lib/simulation/simulationEngine.ts` | `SIMULATION_ENGINE_VERSION` |
| MarketBehaviorEngine | 1.0.0 | `src/lib/simulation/marketBehaviorEngine.ts` | `MARKET_BEHAVIOR_ENGINE_VERSION` |
| ProjectionEngine | 1.0.0 | `src/lib/projections/projectionService.ts` | `PROJECTION_ENGINE_VERSION` |
| PlayerValueEngine | 1.0.0 | `src/lib/values/playerValueService.ts` | `PLAYER_VALUE_ENGINE_VERSION` |
| DraftForecastEngine | 1.0.0 | `src/lib/forecast/draftForecastEngine.ts` | `DRAFT_FORECAST_ENGINE_VERSION` |

## Responsibilities & dependencies

### DraftEngine v1.0
Pure snake draft state machine: draft creation, pick application, keepers,
undo-friendly immutable state. Knows nothing about ADP heuristics,
projections, or scoring. **Depends on:** nothing (league settings only).
**Depended on by:** UI, SimulationEngine consumers, Validation Lab.

### SimulationEngine v1.1
Owns simulation FLOW: candidate selection (eligibility tiers: caps, backup
suppression, hoarding cap, mono-position rule, depth rule, flex gate, the
value guard), randomness (weighted random roll), and returning the pick.
Reads only `playerId/name/position/adp`. Never optimizes fantasy points.
**Depends on:** MarketBehaviorEngine (scoring), DraftEngine types.
**Depended on by:** draft UI (CPU picks), Validation Lab.
- v1.0 — original engine with internal multiplicative scoring.
- v1.1 — scoring extracted to MarketBehaviorEngine; behavior preserved
  (selection weight = `exp(totalScore)` reproduces v1.0's geometric decay ×
  balance factor). Debug output now includes total + component scores.

### MarketBehaviorEngine v1.0
Answers exactly one question: *"How attractive is this player for this team
at this point in the draft?"* — `evaluateCandidate()` returns a weighted-sum
`totalScore` plus all normalized (0–1) `componentScores`: ADP, Need,
Starter, Flex, Balance, QB Timing, TE Timing, Random. All weights live in
`MarketBehaviorConfig` (nothing hardcoded). It does not run drafts, pick
candidates, or roll dice.
**Depends on:** DraftEngine types (roster assessment).
**Depended on by:** SimulationEngine, Developer Debug panel, Validation Lab
(Engine Diagnostics tab).
- v1.0 calibration: `adpWeight`/`balanceWeight` reproduce SimulationEngine
  v1.0 selection exactly; need/starter/flex/timing/random weights default to
  0 (diagnostic-only). Tuning those weights is how a future
  MarketBehaviorEngine v2 changes CPU tendencies without touching the
  SimulationEngine.

### ProjectionEngine v1.0
Supplies raw season stat projections via pluggable providers (current
provider: deterministic DraftIQu Mock). Consumers only ever ask the
projection resolver for the ACTIVE projection, so swapping providers changes
nothing downstream. **Depends on:** nothing. **Depended on by:**
PlayerValueEngine (via projection resolver).

### PlayerValueEngine v1.0
Turns projections + league scoring settings into fantasy points, overall
rank, and positional rank. Pure and league-driven. **Depends on:**
ProjectionEngine (active projection), scoring rules. **Depended on by:**
player value UI. Never consulted by the SimulationEngine (market-only
contract).

### DraftForecastEngine v1.0
Forecasts what is likely to happen between the user's current pick and
their next pick: clones the current draft (free — DraftEngine state is
immutable), advances each clone with the SimulationEngine, stops
immediately before the user's next pick, and aggregates many runs into
probability data — player availability/distributions, positional outlook
(expected remaining, runs), and opponent roster constructions. Contains no
draft logic and never modifies the production draft. If the user is on the
clock, their current pick is simulated with market behavior as a proxy
(flagged via `userProxyPickIncluded`). The Forecast object is a set of
independent products so future outputs (tier survival, position cliffs,
market pressure, ...) are added as new fields without changing the API.
Explicitly NOT a recommendation engine: no VORP, no scarcity, no advice.
**Depends on:** SimulationEngine (CPU picks), DraftEngine (state).
**Depended on by:** Draft Forecast Lab (`/forecast`), future
recommendation features.

## Versioning policy
- **Patch** (1.0.x): bug fixes with no intended behavior change.
- **Minor** (1.x.0): new capability or internal restructuring that preserves
  observable behavior (e.g. SimulationEngine 1.1).
- **Major** (x.0.0): intended behavior/interface change. Before shipping,
  run the Validation Lab study and the balance/alignment suites against the
  previous version's numbers.
