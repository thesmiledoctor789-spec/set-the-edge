# The Iron Throne — post-fix real-league identity and value audit

## Product clarification after this audit

StatsGuy remains the approved authoritative market-value source. League Hub adds
independent league and roster-context calculations on top of its market signal.
The earlier recommendation below for a separate numerical valuation source is
superseded: no replacement provider or independent market model is required.
References to that source being absent are historical findings, not outstanding
acceptance blockers. Continue using successful cached compatible values during
cooldown or provider failure. Unavailable market-linked tiers must remain
explicit rather than being inferred from unrelated data. No valuation code,
provider configuration, or deployed application was changed by this clarification.

**Result:** Development database `heliumdb`, 2026 Sleeper league `lg_1e09cb4f87260a71378d5caa6f484adc`, 14 teams. Authorized normal sync `sync_84e4d691163340778c34fec5ffd372a0` finished **SUCCESS at 2026-09-29 05:40:06.810 UTC** with **12 canonical identities and 12 active Sleeper mappings created**, zero unresolved/ambiguous among its 14 changed roster rows. One team received a newly captured snapshot; the other 13 latest team snapshots are retained from 04:09:23.881 UTC. Selecting **the latest snapshot for each of the 14 teams**, not only rows written by the final run, gives **217** players. The earlier 218-row, 206-mapped/12-unresolved and 194-ESPN-mapped audits are **historical pre-reconciliation states**, not current counts. De'Von Achane is no longer on TDs Are For Chumps. Nine verified ESPN mappings were subsequently attached to existing canonicals in development; this final report and CSV reflect them. This documentation refresh made no additional sync, market refresh, provider request, cooldown bypass, database write, production query, deployment or value fabrication.

**Every one of the 217 current roster rows is in [the post-fix CSV](iron-throne-player-coverage-2026-09-29.csv).** The CSV distinguishes canonical League Hub identity, raw Sleeper metadata, canonical ESPN mapping, persisted raw market evidence, read-only identity projection, adapted calculation value, independent numerical League Hub value, linked tier, replacement eligibility and exact missing-field reasons. Empty independent-value and tier fields are intentional, not zeroes.

## Exact latest-roster counts

| Coverage | Rows | Explanation |
|---|---:|---|
| Teams / roster players | **14 / 217** | **139 STARTER, 70 BENCH, 8 IR**; all 217 audited, including IR (which cannot be selected as active trade assets). |
| Canonical ID and unique active Sleeper mapping | **217 / 217** | All latest rows `RESOLVED`; one active mapping in each direction, no duplicate provider ID or duplicate canonical ID on the latest league rosters. **Unresolved: 0.** |
| Canonical position + NFL team | **217 / 217** | All agree with retained Sleeper metadata. DEF has an NFL team and canonical team name even where raw Sleeper `full_name` is null. |
| Active canonical ESPN ID | **203 / 203 applicable** | All non-DEF roster players are mapped; **14 DEF are not applicable**. **Zero applicable ESPN gaps** or conflicting raw Sleeper ESPN IDs. The earlier nine gaps were subsequently repaired with verified mappings to existing canonicals; ESPN coverage is independent of Sleeper identity. |
| Raw **numeric Stats Guy** quote, roster | **178** | **174** provider rows persisted as `RESOLVED` with numeric values; **four** originally persisted `UNRESOLVED` numeric rows are now *read-projected* via unique active Sleeper mappings. The historical raw rows remain unchanged. |
| Raw Stats Guy quote absent but usable non-factor | **11** | Seven persisted `RESOLVED` and four read-projected formerly `UNRESOLVED` provider rows with raw `market_value = NULL`. With a compatible snapshot and valid identity, the calculator interprets these as **zero only in its calculation layer**; do not rewrite raw evidence or claim a numeric provider quote. |
| K/DEF excluded from selected market format | **28** | 14 K + 14 DEF, all canonically mapped; no QB/RB/WR/TE replacement or numeric trade quote is inferred for them. |
| QB/RB/WR/TE replacement-compatible roster assets | **189** | 178 raw numeric market quotes + 11 identity-valid non-factors. This means eligibility in the selected-format value pool, not known waiver availability. |
| 2026 custom ranking-set entries | **181** | Across unrelated user-defined sets; an ordinal ranking entry is **not** an independent trade value. Eight newly mapped, market-projectable skill-position roster players lack these entries. |
| Independent numerical League Hub trade value | **0 available** | No independent numerical source, schema, or approved scoring model; calculator currently uses an adapted Stats Guy market map. |
| Market-linked trade tier | **0 available** | Calculator explicitly returns null; unrelated custom tiers cannot be attached to this league market. |

**Raw versus projected market provenance.** The compatible 14-team, full-PPR, non-superflex redraft snapshot remains `mvs_65f3bc730394a2e75c4a2c78cf6e8416`, retrieved 04:09:22.974 UTC, provider values as of 2026-09-28 13:00:54.853 UTC. Its **immutable 396 provider rows** still have 216 `RESOLVED`, 180 `UNRESOLVED`, zero `AMBIGUOUS`. The active read-only projection makes **11** of those 180 formerly unresolved market rows safely usable across the full market (six numeric and five null), of which **eight** are on this league's latest rosters (four numeric and four null). Do **not** report the immutable snapshot itself as rewritten or its other 169 unresolved identities as accepted. The old snapshot run's `valued: 212` counted provider numbers regardless of identity and is **not** a canonical valuation-coverage count.

**Eight roster quotes projected from formerly unresolved rows:** C.J. Stroud (raw **663**), Bryce Young (**1091**), Emanuel Wilson (**442**), Germie Bernard (**27**); Geno Smith, Kalif Raymond, Eli Heidenreich and Xavier Hutchinson have raw **null** quotes and interpreted calculation-layer zeros. The other seven known-identity raw-null rows are Kaytron Allen, George Holani, Mason Taylor, Justice Hill, Demond Claiborne, Seth McGowan and Ted Hurst. None should be assigned an invented raw quote. All 28 K/DEF rows are identity-complete but position-excluded, not unresolved or null-market non-factors.

## Replacement pool and remaining limitations

The **full compatible market**, after the safe read projection, includes **QB 24, RB 66, WR 82, TE 28** numeric quotations and **QB 2, RB 15, WR 8, TE 1** valid null-quote non-factors (calculation-layer zeros). The persisted snapshot also contains one DB quote, not a supported replacement position. The QB/RB/WR/TE/FLEX replacement thresholds are computed over the full compatible pool, not just the 217 roster observations; estimates are not confirmed free-agent availability. This league has **no superflex** and therefore does not establish superflex-specific acceptance for another league. The 75%-raw / 25%-fit trade weights remain unchanged.

All **203 applicable non-DEF players** now have active ESPN mappings, and all **14 DEF** are intentionally marked not applicable. Three new mappings were corroborated by Sleeper ESPN IDs and individual ESPN athlete endpoints; six used the existing resolver's unique ESPN full/display name **with position and NFL team**, never name alone. See the provenance table below. ESPN remains optional for the exact Sleeper-ID-to-canonical path. All current canonical teams and positions are populated and agree with Sleeper; no provider/team mismatch was observed.

## Actual read-only trade-calculator executions

Called **the current `getTradeEvaluation` backend function** against `heliumdb` through an existing league member's saved association (no credentials printed), using actual current roster-owned canonical IDs. This calls `getLeagueOverview`, the selected persisted snapshot's safe read projection, and `calculateTrade`; it submits no transaction or roster mutation. Team A = **TDs Are For Chumps**, team B = **Average Fantasy Team**. Metrics are the function's output in model value units, not independent League Hub prices. All **six** cases returned numeric raw, roster-fit and overall results on both sides, with 0.75/0.25 weights and the same compatible snapshot. Each returned the warning that market-linked trade tiers are unavailable; none returned a missing-coverage/fit/stale warning.

| Scenario — A sends / B sends | A raw | A fit | A overall | B raw | B fit | B overall |
|---|---:|---:|---:|---:|---:|---:|
| Position need / starter upgrade: Saquon Barkley / Puka Nacua | +2116 | -39.60 | +1577.10 | -2116 | 0 | -1587 |
| Bench addition: Denzel Boston / Brian Robinson | -325 | +153.90 | -205.27 | +325 | -173.70 | +200.33 |
| 2-for-1 consolidation: Saquon Barkley + Kyle Monangai / Puka Nacua | +1228 | +644.40 | +1082.10 | -1228 | -845.80 | -1132.45 |
| Large raw mismatch: Saquon Barkley / Brian Robinson | -3693 | +159.30 | -2729.92 | +3693 | -173.70 | +2726.33 |
| QB exchange: Dak Prescott / Jayden Daniels | -563 | 0 | -422.25 | +563 | 0 | +422.25 |
| WR starter upgrade: Emeka Egbuka / Puka Nacua | +4372 | 0 | +3279 | -4372 | 0 | -3279 |

The fit model is slot/roster dependent; **zero fit is a legitimate computed result**, not missing coverage. For example, Saquon/Puka returned A starter delta +1996 and bench delta +804; 2-for-1 A starter delta +1792, bench +804; Saquon/Brian's large raw loss remained negative overall. Opposite raw signs confirm accounting symmetry; fit is evaluated independently for both real rosters. TreVeyon Henderson is now on a third team (Roster 14), so the old Saquon + TreVeyon versus Puka case would fail unique two-team ownership and was **not** reused.

## Pipeline, duplicate check, and remaining independent-value gap

- `artifacts/api-server/src/lib/leagueSync.ts:790-845,1106-1111` collects Sleeper IDs from the incoming roster, populates authoritative catalog identities **inside the same sync transaction**, resolves by exact active provider ID, and reconciles retained nullable identities. `sleeperIdentity.ts:180-420,504-590` enforces provider-ID/ESPN-linked provenance and collision guards; it does not merge unlinked legacy rows merely because names look alike. `playerIdentity.ts:49-99` disallows name fallback on this Sleeper path. The successful run recorded **12/12** canonical/mapping creations; no manual market refresh was required.
- `marketValues.ts:110-154,683-707` projects only historical `UNRESOLVED` rows that now have one unique active Sleeper-to-canonical mapping, using active canonical metadata; it does **not** persist new market rows or project `AMBIGUOUS` evidence. `marketValues.ts:193-250` preserves provider null and invalid/duplicate evidence before deriving an adapted map. `tradeCalculator.ts:57-105,149-182,344-355` checks unique roster ownership and selected-roster coverage, estimates compatible full-market replacement, and computes the weighted evaluation.
- **Current duplicate counts:** zero duplicates among the 217 latest roster canonical IDs and zero among their Sleeper IDs; every one has exactly one active forward and reverse Sleeper mapping. The immutable 396-row snapshot has zero duplicate non-null canonical IDs. Across old and new snapshots, the *same* player legitimately appears repeatedly; repeated historical observations are not duplicate canonical identities. There is no evidence of a many-to-one provider mapping causing this case. The original 12 unresolved were a sync-order bootstrap gap (market refresh preceded their roster arrival); the successful post-fix sync closed it. The global catalog now has **267** canonicals and **267** active Sleeper mappings; the individual sync reports 12 new pairs (global totals may include unrelated concurrent population).
- `rankings.ts:9-30` builds its baseline from Stats Guy. `rankingsBaseline.ts:104-107` explicitly documents that ranking modes share that seed-only provider baseline. `rankingSets.ts:192-197` seeds custom ordinal ranks from it; ranking-set entries store ranks/nullable tier IDs/notes, **not** independent numeric values. `tradeCalculator.ts:162-177` takes raw player values and market quote ranks from the adapted Stats Guy map, and explicitly returns `tier: null`. **No Stats Guy-independent League Hub numerical value source is implemented.** A saved compatible market snapshot remains usable during the provider's 24-hour cooldown, but that does not make it independent. If no compatible snapshot exists, do not invent an independent price, positional replacement, tier or roster fit.

**Recommendation (not implemented):** Keep exact provider-ID reconciliation, verified ESPN provenance, immutable raw/projection separation, zero-only-with-valid-identity semantics, and explicit K/DEF exclusion. Separately specify and approve a genuinely independent, versioned League Hub numerical value methodology and source before promising calculator independence from Stats Guy. The real-league identity/market projection and the six calculator cases above are verified; independent valuation and market-linked tiers remain explicitly unavailable.

## Subsequent development-only ESPN reconciliation (2026-09-29)

The counts and linked CSV **above are the final post-ESPN-reconciliation export**, not the earlier 194-ESPN-mapped audit. On development `heliumdb` (confirmed via explicit `executeSql(environment: "development")` reads and the importer's database connection), nine missing active ESPN provider mappings were subsequently inserted for the **existing** canonical players. No canonical identity, Sleeper mapping, roster snapshot, raw market row, production data, or app code was changed. The existing headshot identity resolver's complete ESPN NFL team-roster catalog and Sleeper catalog produced nine unique proposals with zero ambiguity; its full-catalog dry run reported zero conflicts. For the first three, ESPN's exact individual NFL athlete endpoint also independently returned the same ID, name and QB/WR/PK position (PK normalizes to K). For the other six, the resolver required a unique ESPN roster full/display name **plus position and NFL team**, not a name-only/fuzzy merge:

| Player (Sleeper ID) | ESPN ID | Verified evidence |
|---|---:|---|
| Geno Smith (1373) | 15864 | Sleeper ESPN ID; exact ESPN NFL athlete endpoint: Geno Smith, QB |
| Kalif Raymond (3634) | 2973405 | Sleeper ESPN ID; exact ESPN NFL athlete endpoint: Kalif Raymond, WR |
| Chase McLaughlin (6650) | 3150744 | Sleeper ESPN ID; exact ESPN NFL athlete endpoint: Chase McLaughlin, PK/K |
| Bryce Young (9228) | 4685720 | Unique ESPN roster name + QB + CAR |
| C.J. Stroud (9758) | 4432577 | Unique ESPN roster name + QB + HOU |
| Xavier Hutchinson (10218) | 4686422 | Unique ESPN roster name + WR + HOU |
| Emanuel Wilson (11435) | 4887558 | Unique ESPN roster name + RB + SEA |
| Germie Bernard (13274) | 4685261 | Unique ESPN roster name + WR + PIT |
| Eli Heidenreich (13423) | 5081508 | Unique ESPN roster name + RB + PIT |

The single guarded, parameterized development-only insertion required `current_database() = 'heliumdb'`, all nine exact active Sleeper-to-canonical/name/position/team matches, distinct IDs and no pre-existing canonical/ESPN mapping conflicts; it used the service's deterministic ESPN mapping-ID format. It returned exactly nine inserts. A subsequent read of the latest snapshot per team confirms **14 teams, 217 roster rows, 217 resolved with matching active Sleeper mappings, 217 distinct canonical and Sleeper IDs, and 203 active ESPN mappings**; the remaining **14 DEF are not applicable**, leaving **zero non-DEF ESPN gaps** on this roster. No provider-ID merge or history rewrite was performed. ESPN provider mapping availability does not imply a guaranteed CDN image load. Independent numerical values and market-linked tiers remain unavailable as described above.

## Final verification status

The completed automated verification supplied for this documentation refresh reports **1,063 passing, zero skipped**: **512 backend + 411 frontend Vitest + 17 frontend Node + 123 shared access**. The Stats Guy integration was isolated for deterministic verification rather than bypassing the live provider cooldown. The reported authenticated browser follow-up passed its **remaining three real-league trade scenarios**, with **no document overflow**. Those browser observations supplement the **six direct real-data backend evaluations** documented above; this documentation-only refresh did **not** rerun tests or browser checks. No production verification or independent League Hub valuation is implied.