# Trade Calculator real-league verification

Verified 2026-09-28 (America/Chicago) against the development application using
an authenticated existing member of the real synced Sleeper league **The Iron
Throne**. No mocked rosters, new memberships, league sync, or production writes.
Nothing was published or deployed.

## League and settings

- 2026, 14 teams, Full PPR, TE premium 0.
- QB 1, RB 2, WR 3, TE 1, FLEX 1, K 1, DEF 1, bench 5.
- No Superflex: absence confirmed; a live Superflex league was not tested.
- Teams: TDs Are For Chumps (A), Average Fantasy Team (B).
- Both selected rosters had 15 players. The league showed its last successful
  sync as 11 days ago; this warning remained visible. Results describe the saved
  synchronized rosters, not newly fetched provider rosters.

## Real trade results

Numbers are model value units, not money exchanged.

| A sends / B sends | A raw | A fit | A overall | B raw | B fit | B overall |
|---|---:|---:|---:|---:|---:|---:|
| Saquon Barkley / Puka Nacua | +2190 | 0 | +1642.50 | -2190 | -260.60 | -1707.65 |
| Denzel Boston / Brian Robinson | +250 | -250 | +125 | -250 | +250 | -125 |
| Saquon Barkley + TreVeyon Henderson / Puka Nacua | +305 | +1201 | +529 | -305 | -1891 | -701.50 |
| Saquon Barkley / Brian Robinson | -4173 | +15.30 | -3125.92 | +4173 | -245.70 | +3068.33 |

An initial Dak Prescott (2009) / Jayden Daniels (2064) trade also confirmed raw
net +55/-55 and mirrored sent/received totals before the replacement-pool fix.

Each completed scenario had symmetric raw value and opposite sent/received
totals. Fit and overall are independently calculated for each roster. Overall
uses 75% raw and 25% fit. The major loss stayed negative despite positive fit.

Position need/starter evidence: Puka entered A's optimized WR lineup, displaced
Emeka Egbuka, and increased usable WR depth 3→4 while RB depth fell 3→2.
Saquon entered B's optimized lineup and displaced Breece Hall. Bench evidence:
Denzel/Brian explanations described bench changes rather than starter upgrades.
The 2-for-1 explanations described actual RB/FLEX replacements and consolidation.
Observed provider STARTER/BENCH roles are labeled separately from optimized roles.

## Issues found and fixed

1. Roster-only replacement coverage withheld numeric fit/overall. The calculator
   now uses full compatible market values joined to canonical positions, without
   creating a second valuation source. Corrected the replacement-rank index.
2. Added name/position searches, observed roster role labels, and regression
   coverage. After browser recheck, fixed exact RB search matching Fairbairn;
   confirmed by a focused regression test.
3. Added explicit failed league-query retry states. A targeted browser abort of
   only trade-evaluation produced “Failed to fetch” and Retry; removing the fault
   and clicking Retry restored the real evaluation.
4. Moved mobile Feedback into page flow after the recheck found overlap.
   Desktop placement and other apps remain unchanged.

The initial broad network interruption blocked Clerk loading; it was not
interpreted as a league-query failure or used to bypass authentication.

## Browser and integrity results

Desktop and 390×844 mobile were exercised with actual teams and values.
Document/body width was 384px within the 390px viewport. League tabs are
intentionally horizontally scrollable. Search, add/remove, selected-player
exclusion, empty/loading states, error and Retry were verified. Removing players
returned them to available options.

Read-only comparison of the saved selected-roster baseline was byte-for-byte
unchanged (15 rows); trade history remained at two records. The calculator was
left empty, and no roster or trade transaction was submitted.

Normal browser logs showed no application errors. Clerk development warnings
and the deliberately induced network error were expected.

## Final automated verification

- Main-menu Vitest: 401 passed.
- Main-menu Node tests: 17 passed.
- Shared access: 123 passed.
- Relevant backend trade/optimizer/stats/headshot/trade-history tests: 73 passed.
- Total: 614 passed, including the original trade and statistics regression scope.
- Frontend and backend typechecks passed.
- Frontend and backend production builds passed; existing frontend
  sourcemap/chunk-size warnings remain.

The last search/Feedback refinements were confirmed by tests, typecheck, and
build, not another authenticated browser pass.

## Remaining data limitations

Market-linked tiers are unavailable and explicitly labeled; unrelated custom
ranking-set tiers are not substituted. Replacement values remain estimates, not
confirmed free-agent availability. Stale roster/market warnings remain visible.