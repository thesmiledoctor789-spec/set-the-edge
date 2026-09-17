# Phase 6A: authoritative Sleeper identity population

## Existing foundation

The database already separates canonical players from provider-ID mappings.
Before this phase, the application could resolve existing mappings but had no
production population path for either table. The static player-props catalog is
not a database canonical-player bootstrap. The origin of the development
database's original 30 canonical rows cannot be established from application
code; an `identity_source` label alone does not establish a provider identity.

Season synchronization already retrieved Sleeper's authoritative
`https://api.sleeper.app/v1/players/nfl` catalog through `sleeperJson`.
The same client and process-wide 24-hour success/failure cache now serve the
internal population path, with concurrent fetches shared.

## Internal operation

From the workspace root, with the intended development database configured:

```sh
pnpm --filter @workspace/api-server run identity:populate -- <DraftIQu-league-id>
```

The argument is an existing DraftIQu league ID, not a native Sleeper league ID.
The command rejects missing, unknown, or non-Sleeper leagues. It materializes
only provider IDs already present in that league's persisted roster snapshots,
not the entire NFL catalog. This is an explicit operator action, not a scheduled
job, startup seed, user-facing endpoint, or automatic league-import side effect.
The cache is process-local: separate CLI executions do not share it.

Only authoritative catalog IDs and metadata populate supported canonical
fields. Names describe a player; they are never used to attach a provider ID
to an unrelated existing canonical row. Matching display names alone must not
merge old canonical records. Existing mappings, including disabled mappings,
are preserved. Malformed IDs, missing metadata, embedded-ID mismatches, and
identity conflicts are not guessed around.

Deterministic IDs, database uniqueness constraints, a transaction, and an
advisory lock make repeated population safe. Exact-only Sleeper resolution
returns ambiguity for reverse mapping collisions rather than assigning multiple
provider identities to one person. Other callers retain their existing resolver
behavior.

The operation also reconciles nullable roster identities using exact active
Sleeper mappings. It preserves established roster identities, raw provider
observations, slots, snapshot IDs, and roster fingerprints. A later accepted
season sync uses the same reconciliation once within its acceptance transaction,
including when unchanged roster snapshots are reused.

## Real development validation — September 17, 2026

Used only the already-imported Fantasy Bros league:

- Native Sleeper league: `1312697302846046208`
- DraftIQu league: `lg_204cb3857d931d97ad3e3d33f3e2645b`
- Scoped roster IDs: 186; all present in the live 12,228-entry catalog
- Canonical rows added: 186; original 30 rows preserved unchanged
- Sleeper mappings added: 186
- Roster identities reconciled: 186
- After population: 186 resolved, 0 unresolved, 0 ambiguous
- Exact roster-to-provider mapping mismatches: 0

A second population pass in the same process reused the fetched catalog:
0 new canonical rows, 0 new mappings, and 0 roster updates. All 12 snapshot rows
and all 186 raw roster observations remained unchanged. Authorized overview
and Power Rankings service reads confirmed the updated identities.

No Stats Guy request was made. The league remains unsupported because of keeper
mode and nonzero TE premium. Its 12 matchup groups remain `UNKNOWN`, so SOS is
still unavailable. Power Rankings remains `NOT_READY`, version 1.0, with no
fabricated scores or ranks. See `phase6a-matchup-evidence.md` for lifecycle evidence.

No schema migration, frontend change, production operation, or additional league
import was performed.