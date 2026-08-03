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
| DecisionEngine | 0.3.0 | `src/lib/decision/decisionEngine.ts` | `DECISION_ENGINE_VERSION` |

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

### DecisionEngine v0.1
A reusable EVALUATION layer (deliberately named "Decision", not
"Recommendation": the same pattern will serve future trade / waiver /
start-sit / dynasty / best-ball decision products — given the current
state and objectives, score every option). `evaluateDecisions(draft,
league, forecast, config)` scores every available player with weighted
additive components: Player Value (value over replacement: PlayerValueEngine
points above the replacement level set by the league's REMAINING starter
demand — flex appetite approximated as an even RB/WR/TE split — and, for
players who are pure depth for the user's roster, above the user's weakest
incumbent at the position; normalized over the pool), Forecast Urgency (DraftForecastEngine: chance drafted
before the user's next pick), Roster Fit (a tunable
composition of the MarketBehaviorEngine's own need/starter/flex/balance
component outputs — no roster policy of its own), and Market Pressure
(earliness-weighted draft probability blended with demand from only the
opponents actually picking inside the forecast window; blend tunable).
Two-phase API: computeDecisionInputs() gathers engine outputs once;
combineDecisions() recombines cached scores under new weights instantly.
Weight keys are an open map, so
future components (scarcity, tier break, replacement value, bye week,
risk — reserved at weight 0) plug in without interface changes.
Re-weighting is a pure recomputation — no simulations re-run.
Explanations are STRUCTURED factor objects (deviation from pool-average
contribution), never natural language. It never knows HOW a metric was
produced, never recalculates one, never highlights a best player.
**Depends on:** League settings, DraftEngine state, PlayerValueEngine,
MarketBehaviorEngine, DraftForecastEngine (a Forecast is an input).
**Depended on by:** Decision Lab (`/decisions`); future user-facing
decision products.
- v0.1 — developer milestone: scoring architecture + Decision Lab; not
  user-facing, weights untuned.
- v0.2 — value became user-conditioned value-over-replacement (fixes raw
  fantasy points inflating backup QB/TE value over real roster needs);
  rosterFitMix gained the engine's premature-backup timing signal.
- v0.3 — new User Preference component (configurable userPreferenceMix of
  rank/tier/favorite/fade signals from the User Draft Profile; only signals
  the user actually set are blended). Outer weight is driven by the User
  Preference Strength slider (off/light/balanced/strong/absolute — see
  PREFERENCE_STRENGTH_WEIGHTS). Preferences influence recommendations,
  never CPU drafting, simulations, or forecasts.

## Market Data Layer v1.0 (src/lib/market/)

ADP and projections are INDEPENDENT datasets per provider (DraftIQu
Default, Sleeper, ESPN, Yahoo; future Underdog/FFPC) and league format
(Standard / Half PPR / Full PPR / Superflex). The resolver
(marketDataProvider.ts) resolves each source independently: linked league
platform → manual selection → DraftIQu Default. buildPlayerPool() emits an
ordinary PlayerSeed[] so every engine consumes resolved values without
knowing their origin; the Simulation Engine keeps using market ADP only.
Platform datasets are imported via the admin-only /admin/market page
(CSV → preview → replace, localStorage). DraftIQu Default is built in.

## User Draft Profile v1.0 (src/lib/profile/)

Reusable, persistent (localStorage) profile: rank overrides, tiers,
favorites, fades, notes, and preference strength. Edited at /profile;
consumed by the Decision Engine's User Preference component and surfaced
in the Recommendation Panel (badges + "your rankings say" disagreement
note). Future: projection overrides, draft strategy.

## Live Draft Layer v1.0 (src/lib/live/)

Synchronizes an external platform draft (Sleeper v1) with the Draft Engine.
Contains NO recommendation logic — it only maps provider pick events onto
the existing draft state.

- `liveDraftModels.ts` — provider-agnostic interface (`LiveDraftProvider`:
  connect / disconnect / subscribe / fetchLeagues / fetchLeague / fetchDraft),
  `LivePick`, sync status, league import payload. ESPN/Yahoo can be added by
  implementing the interface only.
- `liveDraftProvider.ts` — `SleeperProvider` (public REST polling, 3s with
  backoff; reconnecting ≥1 failure, disconnected ≥3) and `MockSleeperProvider`
  (scripted picks, dropped connection + reconnect, late and duplicate events).
- `liveDraftEngine.ts` — pure `syncProviderPicks`: dedupes by overall pick,
  applies only the pick on the clock (gaps/late events wait), matches players
  by normalized name+position then unique name, reports unmatched picks as
  warnings, detects conflicts vs local history and applies nothing past one;
  `resolvedThroughPick` implements "Keep Local".
- `liveDraftSync.ts` — `LiveDraftSession`: connection lifecycle, feed, pause
  on conflict, Accept Provider (undo back across keepers, re-apply) / Keep
  Local. Talks to React through a `DraftHost` (getDraft/setDraft) so no side
  effects ever run inside React state updaters.
- `mockScript.ts` — demo league + full-draft pick script precomputed via the
  Simulation Engine (engines untouched during live sync).

Recommendations still recompute only via the existing revision key
(currentOverallPick + history length) — the live layer adds no extra
recomputation.

## Versioning policy
- **Patch** (1.0.x): bug fixes with no intended behavior change.
- **Minor** (1.x.0): new capability or internal restructuring that preserves
  observable behavior (e.g. SimulationEngine 1.1).
- **Major** (x.0.0): intended behavior/interface change. Before shipping,
  run the Validation Lab study and the balance/alignment suites against the
  previous version's numbers.
