# Rankings synthetic-player prevention and completed DEV cleanup

## Provenance

`artifacts/api-server/tests/power-rankings-api.test.ts` created two active
RB/TST canonical fixtures per execution (`Dual Eligible Player` and
`Second Player`) but originally removed only its league and users. Canonical
players are not league-owned, so 22 executions left 44 rows behind. The
Rankings baseline admitted every active QB/RB/WR/TE canonical, including rows
without provider identity evidence, and persisted them into Ranking Sets as
missing-value zeroes.

The exact contaminated IDs are the `canonical-a` and `canonical-b` IDs under
each of these test-run roots:

```
66751d77-3ffc-405b-8ed3-c3474c5e3db9
9aef7656-a710-41d1-ba6a-593ef2ffedc9
43d135a7-3aa1-441a-8a6a-5df7c9f7ee47
40f53987-a3fe-4ca1-9c61-64d15d386806
0dfc0574-7c48-4bb2-8e2c-d99fadc3d9be
3bd15233-1a2b-4717-9a3c-bd7dacf021a1
cf7819c6-6b62-498b-831b-eebcadac2474
c815de44-b07d-46f9-9581-15c4705adb1d
add15737-04f0-4c18-81cf-1c9fa8c81fd2
390d537a-a867-40a2-bf9e-425e9f049cd8
5ae9156e-c51e-46ef-ba62-ad2687779c18
20400c0b-a5fd-46be-adea-e6bd496cc513
413fc9d9-fcba-4add-b6dd-e275ee96d5a6
0df51d8c-709f-43d7-ba6a-36df613edadd
e1fcce6e-486e-47e5-a3ce-a5b96ca35a3c
5d31f70e-5979-40c8-9bc7-54ed783f8142
d4fb9cfa-cd47-41cc-8356-a49788b5f319
2872cc8c-12e9-4983-a06e-aa7930b7e14e
df8a18e5-310f-4920-8417-531ffd16241c
18b6671d-9dd2-45cf-ae7b-6e47c2164ac0
07365e89-165f-4eb0-a67b-76e7e0fb0463
2d2fec51-8295-4796-95cf-00be7e313be3
```

The complete ID form is
`power-rankings-league-<root>-canonical-{a,b}`. Creation began on
2026-09-15, before the first retained Stats Guy snapshot and before ESPN
headshot/identity work. The Stats Guy snapshots contain no matching canonical
or raw provider rows.

## Prevention

- The source test now deletes both owned canonical fixtures in `finally`, after
  deleting its league so roster foreign keys have already cascaded.
- Rankings eligibility now requires exactly one active Sleeper mapping for a
  canonical and requires that provider ID to resolve uniquely back to it.
- A legitimately identified player with no selected-format Stats Guy value
  remains eligible with `marketValue: null`, `baselineValue: 0`, and
  `MISSING_AS_ZERO`. No name or team blacklist is used.
- Regression tests cover missing identity, synthetic-looking names/team,
  legitimate missing-value zero behavior, multiple mappings, and ambiguous
  provider mappings.

## Reviewed cleanup impact

The final authoritative development read identified and the user approved
exactly:

- 44 canonical fixtures
- 9 Ranking Sets
- 396 Ranking Set entries (44 in each set)
- 216 legitimate entries retained in each set
- no provider mappings, aliases, legacy IDs, roster rows, or Stats Guy snapshot
  rows associated with the 44 canonical IDs

Affected Ranking Set IDs:

```
17ef9e68-c265-4128-aceb-9bf6be3b3d9b
760474e6-f9a4-4c78-8763-9ff98aad9e66
7a5ea603-e84a-4f24-ba06-dd3810a73afb
a5aa888c-b72c-4fe9-ae12-8c417fa646b3
ec71a248-eabc-463f-9281-fbe7b6c14029
155b5910-4f64-4200-9bdd-3d3494a776f1
f18560c1-c3c9-478d-929d-71f0150cf310
90a3bd4b-2dda-4c38-8d0d-aa9eb22a8b0e
3cb1784b-92cc-4a8c-a615-55480f8cee9a
```

## Completed development cleanup

The runtime script guard remains unchanged and was not bypassed. After the user
explicitly approved the ninth set, the main agent executed the equivalent
reviewed artifact `docs/cleanup-rankings-synthetic-development.sql` through the
platform `executeSql({ environment: "development" })` route. Its internal
`current_database() = 'heliumdb'` assertion, exact 44-canonical allowlist, exact
9-set allowlist, 396-entry impact assertion, and every pre/postflight invariant
passed. PostgreSQL returned `COMMIT`.

The completed operation used one serializable transaction and locked canonical,
provider-identity, Ranking Set, and entry tables against concurrent writers. It:

1. Re-audited the explicit 44-ID allowlist and dependencies.
2. Planned every legitimate row's compact rank and retained its exact note/tier.
3. Deleted only the 396 allowlisted entries.
4. Used a temporary high-rank offset before assigning contiguous ranks, avoiding
   the immediate unique rank constraint.
5. Incremented each of the 9 affected Ranking Set revisions once.
6. Deleted only the 44 allowlisted canonical rows.
7. Verified contiguous ranks, revision increments, exact note/tier preservation,
   and absence of synthetic references.
8. Verified provider mapping and Stats Guy snapshot counts and content hashes
   did not change before committing.

Legitimate relative order is preserved: ranks 1–193 remain unchanged and the
legitimate rows formerly at 238–260 compact to 194–216. Tier definitions,
legitimate tier assignments, notes, baseline snapshots, market evidence, and
Stats Guy data are not changed.

The transaction deleted 44 canonical fixtures and 396 Ranking Set entries,
updated 1,944 legitimate rows to their compact ranks, and incremented 9
revisions. Independent post-cleanup reads confirmed:

- zero `TST`, `Second Player`, or `Dual Eligible Player` canonical/ranking rows
- all 9 affected sets contain exactly 216 entries with ranks 1–216
- QB/RB/WR/TE eligible counts are 22/80/86/28
- no duplicate active canonical groups or provider IDs
- provider mappings and both Stats Guy snapshots remain unchanged

## Verification results

- Automated: ESPN identity 8 tests, baseline 11 tests, full Ranking Sets suite
  32 tests, source-contamination integration test 1 test passed (baseline tests
  overlap the full Ranking Sets suite). API typecheck and whitespace check passed.
- Authenticated fresh Draft/PPR set had 216 entries and no synthetic players;
  positional ranks were contiguous QB1–22, RB1–80, WR1–86, TE1–28.
- Actual rendered 600×436 ESPN images verified for Walker (4567048),
  Etienne (4239996), Burden (4685278), Gibbs (4429795), Pitts (4360248),
  and Cook (4379399). Minshew/Bennett exist in the ESPN catalog but not in
  this canonical Rankings pool, so no Rankings image claim is made for them.
- All position filters, List, generated Tiers, Compare ON, native player drag,
  restored order/reload, and 390px mobile passed. Mobile width was 384px inside
  the 390px viewport. Comparison reset to OFF on reload is intentional UI-only
  state, not a regression.
- The disposable browser set and entries were removed; the nine existing sets
  were not modified during browser testing.
- No production changes, schema changes, publishing, or deployment.

## Exact changed files

- `.agents/memory/database-test-connections.md`
- `.agents/memory/espn-headshot-identity.md`
- `artifacts/api-server/package.json`
- `artifacts/api-server/scripts/cleanup-rankings-synthetic-players.ts`
- `artifacts/api-server/src/lib/espnIdentity.ts`
- `artifacts/api-server/src/lib/rankingsBaseline.ts`
- `artifacts/api-server/tests/espn-identity.test.ts`
- `artifacts/api-server/tests/rankings-baseline.test.ts`
- `artifacts/api-server/tests/power-rankings-api.test.ts`
- `docs/espn-headshot-import.md`
- `docs/rankings-player-data-cleanup.md`
- `docs/cleanup-rankings-synthetic-development.sql`