# Fantasy-week finalization for Power Rankings

DraftIQu—not Sleeper—defines the cutoff for including a persisted NFL fantasy
matchup in historical strength of schedule. This is a scoring-period policy,
not a claim about an authoritative final whistle or immutable statistics.

## Rule and clock

- Reuse the application rollover convention: Tuesday 02:00 America/Chicago.
- The 2026 schedule is taken from the existing ESPN-sourced schedule bundled
  with the Season Record Predictor. The cutoff module retains each week's
  latest scheduled kickoff so the API does not depend on frontend modules.
- Normally finalize at the Tuesday boundary after that kickoff. For unusual
  scheduling, never finalize earlier than six hours after the latest scheduled
  kickoff. The helper supports a supplied last-kickoff override; known schedule
  changes must be incorporated centrally.
- Chicago daylight-saving rules determine the UTC instant; server timezone,
  viewer timezone, standings, score magnitude, and the current NFL week do not.
- Unsupported seasons/weeks and explicitly non-regular-season/non-NFL contexts
  do not receive automatic cutoff-based finalization.

For 2026, Week 1 finalizes on September 15 at 07:00 UTC. Week 2 finalizes on
September 22 at 07:00 UTC. A September 17 read therefore uses Week 1 only.

## Derivation, not persistence

The Power Rankings service captures one clock instant for the calculation.
Its internal clock option permits controlled tests; it is not an HTTP query
parameter. The pure engine derives cutoffs only when passed that explicit
clock. No cron, new table, sync change, or database status update is required.

The overview and database retain their provider-derived completion state.
Effective completion is computed only for Power Rankings. The response's
existing SOS methodology description attributes this rule to DraftIQu.

## Pairing and SOS

A finalized matchup must have a valid positive numeric matchup ID, the matching
league season, and exactly two distinct, unambiguous league-team identities.
Malformed post-cutoff games remain uncompleted and invalidate affected SOS
samples rather than being silently omitted. Existing malformed provider-COMPLETE
games are also invalid inputs.

SOS remains the arithmetic mean of opponents' persisted season Points For,
with one observation per game, including repeated opponents. Missing opponent
PF invalidates the sample. The six weights, normalization, PA inversion,
tie-breakers, and calculation version 1.0 are unchanged.

## Limitations

The schedule is bundled, not live. Reschedules, postponements, and tentative
late-season kickoff times require a central schedule update. The six-hour
buffer is a conservative policy cushion, not live game-status evidence.
Other seasons need verified schedule entries before automatic finalization.

Crossing a cutoff does not refresh persisted scores, standings, or rosters.
Calculations continue to use the saved data and existing freshness warnings.
In a controlled post–Week 2 test, including Week 2 validates time-based
eligibility; it does not claim that the saved Week 2 snapshot contains final
scores or newly synchronized season totals.