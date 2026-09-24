# Rankings synthetic-player prevention and proposed DEV cleanup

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

## Current dry-run impact

The original prepared script identified 8 sets and 352 entries. Before its
guarded apply could run, a new contaminated set was created. The authoritative
development read now identifies exactly:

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

## Prepared cleanup (not applied)

Dry-run is the default:

```sh
pnpm --filter @workspace/api-server rankings:cleanup-synthetic
```

Apply mode is intentionally development-only and requires both an explicit
flag and an independently supplied exact database-name confirmation:

```sh
RANKINGS_CLEANUP_TARGET_DATABASE="$PGDATABASE" \
  pnpm --filter @workspace/api-server rankings:cleanup-synthetic -- \
  --apply --confirm-development
```

Do not run apply mode without explicit user authorization. `NODE_ENV` alone
never authorizes it. Apply mode also refuses deployment/production signals and
refuses any impact drift from 44 canonical players, 8 sets, and 352 entries.

The script guard remains unchanged and must not be bypassed. Because the
platform runtime guard rejected apply and the impact drifted, an equivalent
reviewed SQL artifact now exists at
`docs/cleanup-rankings-synthetic-development.sql`. It is restricted internally
to `current_database() = 'heliumdb'` and is intended only for the platform
`executeSql({ environment: "development" })` route. It expects the exact 44
canonical IDs, the exact 9 Ranking Set IDs, and exactly 396 entries. It has not
been executed. The ninth set, `3cb1784b-92cc-4a8c-a615-55480f8cee9a`
(`test 3`), requires explicit user consent before execution.

The SQL artifact repeats the transaction locks, drift assertions, temporary
rank plan, high-rank uniqueness-safe compaction, revision increments, and
rollback-on-error behavior. It additionally hashes provider mappings and Stats
Guy snapshots before/after, verifies exact legitimate ID order plus tier/note
state, and checks every affected set ends with 216 contiguous entries.

The proposed operation uses one serializable transaction and locks canonical,
provider-identity, Ranking Set, and entry tables against concurrent writers.
It:

1. Re-audits the explicit 44-ID allowlist and dependencies.
2. Plans every legitimate row's compact rank and retains its exact note/tier.
3. Deletes only the 352 allowlisted entries.
4. Uses a temporary high-rank offset before assigning contiguous ranks, avoiding
   the immediate unique rank constraint.
5. Increments each affected Ranking Set revision to reject stale browser saves.
6. Deletes only the 44 allowlisted canonical rows.
7. Verifies contiguous ranks, revision increments, exact note/tier preservation,
   and absence of synthetic references.
8. Verifies provider mapping and Stats Guy snapshot row counts did not change
   before committing; any failure rolls back the entire transaction.

Legitimate relative order is preserved: ranks 1–193 remain unchanged and the
legitimate rows formerly at 238–260 compact to 194–216. Tier definitions,
legitimate tier assignments, notes, baseline snapshots, market evidence, and
Stats Guy data are not changed.

## Files

- `artifacts/api-server/src/lib/rankingsBaseline.ts`
- `artifacts/api-server/tests/rankings-baseline.test.ts`
- `artifacts/api-server/tests/power-rankings-api.test.ts`
- `artifacts/api-server/scripts/cleanup-rankings-synthetic-players.ts`
- `artifacts/api-server/package.json`
- `docs/rankings-player-data-cleanup.md`
- `docs/cleanup-rankings-synthetic-development.sql`