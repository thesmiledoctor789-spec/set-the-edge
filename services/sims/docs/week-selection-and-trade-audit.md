# Selected week repair and trade audit — 2026-11-10

## Confirmed production diagnosis

The two most recent successful Sim week jobs carried season 2026/week 10 in
their request payloads, but the queue columns were season 2026/week 9. Both
returned an empty completed-game list. They simulated **zero games**, not Week
9's games. An earlier Week 9 job completed 14 Week 9 games.

The UI already sends its selected season/week. The server used the currently
loaded bundle's period when enqueueing. The worker skipped started games and
reported success even when none ran.

The repair requires explicit selection, rejects a different loaded bundle,
checks the queued period against the payload again in the worker, filters
fixtures by both season and week, rejects an empty eligible slate, and retains
game IDs, count and a period-specific completion message in the result/log.
Past games remain ineligible; this does not introduce historical re-simulation
or modify public versions, grades or locks.

The earlier failed job also exposed a Python local-import scoping error for
`name_key` in player preparation. The redundant inner import was removed;
the existing module-level import is now used consistently.

The requested weekly refresh completed on November 10 at 22:13 UTC and uploaded
a ready 2026 Week 10 bundle with no readiness errors. This happened before the
trade-policy code was added. The new code deliberately rejects that older bundle
for new Week 10 simulations rather than silently omitting trade corrections.

**Activation:** publish the updated Python service and frontend together, then
run the existing **injury/source refresh** for Week 10 (no model refit). This
creates a new immutable bundle containing the corrections and fitted usage
policy. Save the current-week QB choices for BAL, ARI, MIN and LV before running
automatic simulations. No starter is inferred merely from a trade announcement.

## Trade verification: partial, not a complete transaction audit

Sources checked:

- NFL season tracker:
  https://www.nfl.com/news/nfl-trade-deadline-track-every-move-since-start-of-2026-regular-season
- CBS transactions: https://www.cbssports.com/nfl/transactions/
- nflverse trade file:
  https://github.com/nflverse/nflverse-data/releases/download/trades/trades.csv
- Refreshed nflverse 2026 rosters through the existing source adapter.

| Date | Player | Move | Refreshed nflverse roster |
|---|---|---|---|
| Sep 28 | J.J. McCarthy | MIN → NYG | NYG |
| Oct 12 | Marvin Harrison Jr. | ARI → HOU | HOU |
| Nov 6 | Jacoby Brissett | ARI → BAL | BAL |
| Nov 10 | Keenan Allen | IND → SF | Still IND |
| Nov 10 | Kirk Cousins | LV → MIN | Still LV |
| Nov 10 | Josh Downs | IND → KC | Still IND |

These are the skill/QB trades listed by the NFL tracker, not a claim that all
in-season releases/signings have been reconciled. CBS additionally shows recent
practice-squad moves and releases; that work remains incomplete. The downloaded
nflverse trade file stops at April 17, 2026 and cannot corroborate these in-season
2026 transactions. A traded QB is not automatically a confirmed starter.

The official monthly signing/waiver/termination pages were also inspected for
September, October and November. Their next-page URLs returned the same first
page and cursor on a direct retry. The audit script fails on that repetition
instead of claiming complete coverage. The separate transaction CSV is therefore
**partial**, and releases/signings are not automatically applied from that partial
ledger. This remains an outstanding part of the request.

## Empirical research and regularized policy

`python -m scripts.trade_usage_research` produces observations, cohort exclusions,
and a grouped summary under `generated-artifacts/trade-research/`.

- 2016–2025 regular seasons; confirmed player-trade rows in nflverse.
- Excludes draft-pick assets, even when they contain eventual draftee IDs.
- Cross-checks observed old/new-team opportunities; unobserved transitions are
  censored, not treated as zero-usage evidence.
- Pre-trade baseline: median of the old team's preceding four games.
- New-team game counter: team games after the trade, not appearances only.
- Steady-state comparison: retrospective median of games 4–8; requires at
  least six observable new-team schedule games.
- Reports WR/TE/RB shares by position and pre-trade role. Lead means target
  share ≥20%, or RB carry share ≥40%; all others are depth.
- Snap share is the explicitly labeled **route proxy**, not measured routes.
- Ratios with a zero/missing denominator are omitted; each summary reports n.
- Missing snap records remain unknown. Target/carry shares use complete team
  statistical totals and zero player counts where no statistical row exists.

This is a selected cohort, not a complete all-trades estimate:
some IDs are missing, nonparticipants are censored, and steady-state eligibility
selects players traded early enough. There are 48 observable transitions:
25 WR, 17 RB, four TE and two QB in the usage cohort. The separate QB first-start
study includes four starts across three quarterbacks, plus one no-start case.
Its raw first-start EPA/dropback and retained pre-trade adjusted rating are
reported separately; their difference is not an opponent-adjusted causal effect.
No QB efficiency penalty/bonus is fitted from this small, selected sample.

The skill-player policy uses the log median ratio to games 4–8, shrunk toward
1.0 with 20 neutral pseudo-observations and weight `(4-game)/3`. Those shrinkage
constants are explicit modeling choices, not fitted results. Ratios are bounded
before fitting; applied multipliers are bounded to 0.5–1.5. Cells with fewer
than five observations pool within position. Missing evidence gives 1.0.
Pre-trade role is calculated from the old team's preceding four observed weeks,
not the player's new-team depth-chart label. The prior expires after game 3.

The empirical log interquartile spread widens role-specific allocation
uncertainty by reducing concentration; generalized Dirichlet allocation keeps
expected shares and team totals intact. Existing **Usage ×** controls remain
per-player multiplicative overrides on top of the prior.

Six dated roster corrections and the fitted policy are baked into new bundles.
Old bundle bytes, prior-week roster rows and personal usage history are untouched.
The old team's remaining players are normalized through existing redistribution.
New-team depth rank is left unknown unless that team's source chart supplies it;
an old team's WR1 rank is not copied as a claimed new-team rank.
The player layer and engine input preparation share the same corrected player
snapshot. Admin inputs show **New team, game N**. Medical status and QB starter
confirmation are not inferred from that badge.

Offline preparation verified each player on the destination roster, absent from
the former team's current roster, and visible to the availability layer.
Prepared values are in `prepared-values.csv`; these are **not activated in the
published service yet**. The full Python suite passed before the last guard
refinements; focused checks cover those refinements separately.
