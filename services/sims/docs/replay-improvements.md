# Private replay improvements

## Scope

Presentation changes, personal usage inputs, and outcome-neutral instrumentation.
No score-target fitting, frozen parameter changes, lock changes, or publication.
Existing locked picks and approved public kits are not rewritten.

## Renderer

- Coordinates remain 120 × 53⅓ yards including both end zones. Projection now
  uses equal local yard scales at midfield instead of an unrelated height stretch.
- Pass/run ticker wording uses plain football language. Run direction is
  illustrative (left/right/middle), not an observed blocking gap.
- Non-quick play actions are 10% slower. Pass flight adds exactly one second;
  FG/punt flight is reduced by 25% after that base adjustment. Holds are unchanged.
- Interceptions have a defender converging at the ball's catch point with the
  intended receiver nearby. Coverage and motion remain illustrative, not tracking.
- A two-second receiving-order card precedes the first snap. Opening/second-half
  receiver come from trace metadata (old traces use first actual possession in
  the respective half). Coin-flip winner and choice are NOT modeled or inferred.
- New traces expose actual remaining timeouts on the scoreboard. No timeout
  indicators are invented for older traces lacking that observation.

## Personal usage

WR/TE carries, red-zone carries, goal-line carries and designed-run shares use
personal pregame weighted counts shrunk toward a 0.00001 share prior with 50
team-opportunity equivalents. At most **two observed career carries** is the
explicit near-zero threshold: default share is zero. The career window begins
with the available 2017 history; it is not a claim about unobserved earlier years.

WR3/depth WRs, TE2, RB2/depth RBs and non-skill target shares use personal targets shrunk toward
the same near-zero prior; no observed career targets gives zero. Established
primary receiving roles and rookie RB carry priors are not replaced by WR priors.

The official player layer and engine personnel allocation use these inputs.
Directional efficiency distributions remain unchanged. Out-player redistribution
cannot reintroduce suppressed no-history carries/targets.

An explicit share multiplier greater than one opts into a personal usage
increase, seeding a zero value only from the same individual near-zero posterior,
not a generic positional carry share. The new no-career-carry replay filter
honors that explicit usage override; existing season-high and depth-back limits
still apply. Status/tier overrides or multipliers at/below one do not opt in.

The offline before/after audit uses the trusted cached 2026 Week 9 bundle:
`python -m scripts.review_replay_improvements`. It does not refresh sources,
make paid calls, save simulations, lock picks, or publish.
Detailed output: `generated-artifacts/replay-improvements/usage-report.json`.

## Trace-only observations

Only opt-in `trace_index` runs collect:

- Opening, after-score, second-half and OT kickoff samples actually used to
  establish possession, receiving team, touchback flag, and starting field position.
- PAT/two-point choice and result/points when the engine attempts a conversion.
  Touchdown rows retain their existing bundled score update: never score twice.
- Timeout use, pre-play and post-play remaining counts, with half/OT resets
  reflected in the next play's pre-snap snapshot.
- The existing modeled net-punt sample (not claimed as gross kick distance).
- Intended receiver and passer identity on incompletions/interceptions.

The replay includes sourced auxiliary kickoff/conversion/timeout descriptions
in result tickers, opening receiving order, and timeout counts on the scoreboard.
Auxiliary observations do not create new simulated clock consumption.

**Not modeled:** gross punt distance versus separate punt return yards;
kickoff returner identity, flight distance or separately sampled return yards;
coin-flip winner/decision; individual defensive interception identity/coordinates.
Kickoff returns are represented by their sampled destination, not invented
return-yard figures. Terminal/half-expiry kick samples discarded by the engine
are not shown as executed kickoffs.

The parameter checksum is unchanged. The code checksum is updated in the
approved trace exception; semantic engine version is unchanged. Same-seed
regressions compare complete score/team/player arrays with tracing on/off.
