# Phase 4 Sleeper season synchronization

Phase 4 makes an imported Sleeper league a server-authoritative season data
source. It deliberately does not add analytics, valuations, waivers, or
provider integrations beyond Sleeper.

## API contract

`POST /api/leagues/:leagueId/sync` requires the authenticated Clerk session and
an empty JSON body (or no body). The server uses the persisted league provider
and native league ID; browser-supplied user IDs and provider IDs are rejected.
The response is HTTP 200 even when the provider attempt is recorded as
`FAILED`:

```ts
{
  leagueId: string;
  run: {
    id: string;
    status: "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";
    startedAt: string;
    completedAt: string | null;
    season: string;
    week: number | null;
    counts: Record<string, number>;
    warnings: string[];
    error: string | null;
  };
  sync: {
    lastSuccessfulSyncAt: string | null;
    lastAttempt: LeagueSyncRun | null;
    isStale: boolean;
    staleReason: string | null;
  };
}
```

League detail adds the same `sync` object for Sleeper leagues. Local SavedLeague
imports retain their existing behavior and do not expose misleading Sleeper
controls.

The default freshness TTL is 15 minutes. It can be changed for the API server
with `LEAGUE_SYNC_FRESHNESS_TTL_MS`. A `PARTIAL` attempt is never considered
fresh, even if it completed recently; `lastSuccessfulSyncAt` only advances for
a fully successful run. A failed attempt leaves the last accepted roster,
standings, and matchup records intact.

## Ingestion and failure rules

Metadata, settings, users, and rosters are critical. A failure in those
sections records a failed run without changing accepted season data. Matchups,
the NFL player catalog, and season-state discovery are ancillary. Empty or
incomplete historical matchup responses produce warnings and do not delete
previous valid participants.

For the active season, synchronization fetches every regular-season week from
the configured league start week through the current Sleeper week (not only the
current week). Historical seasons use the provider league season and regular
season horizon; trailing empty historical weeks are ignored, while interior
gaps remain `PARTIAL`. The reported run week is the latest observed matchup
coverage week, and is `null` when no coverage was observed—week `0` is never
invented.

Sleeper's `roster_id` is the stable team identity. Ownerless teams remain
persisted, while provider manager IDs are retained in `league_members` metadata.
Teams and settings are upserted by stable identities. Settings revisions compare
only material roster/scoring configuration, not names, IDs, timestamps, or
other cosmetic provider metadata.

The player catalog is fetched at most once per process per 24 hours. No provider
player identity is auto-created. Existing provider mappings and controlled
aliases resolve players; unresolved and ambiguous players retain the Sleeper
ID, resolution status, and raw provider metadata in the roster snapshot.
Starter slots are stored separately, including empty Sleeper sentinel `0`
slots (`slot_status = EMPTY`). IR and taxi rows retain their provider roster
state. Player IDs found only in historical matchup payloads are resolved once
per sync and retain narrow resolution/provider metadata in matchup raw metadata
when they cannot be represented by a roster snapshot.

Matchup points prefer non-null `custom_points` (Sleeper's commissioner
override) while preserving both values and the raw response. Standings retain
Sleeper's decimal `fpts_decimal`/`ppts_decimal` values rather than deriving or
rounding records. Matchup lifecycle state remains `UNKNOWN` unless Sleeper
explicitly supplies a conservative status; points alone do not imply live or
final.

The sync operation takes a per-league PostgreSQL advisory lock, never holds a
database transaction while calling Sleeper, and finalizes accepted data,
`lastSuccessfulSyncAt`, and the terminal run state in one persistence
transaction. A failed attempt is recorded outside a rolled-back transaction
only while that run is still `RUNNING`; an unknown commit outcome cannot
overwrite a committed terminal run. A stale `RUNNING` lease is marked failed
before a new attempt begins.

## Development schema

`lib/db/migrations/phase4-sleeper-sync.sql` is the reviewable additive SQL
reference. It extends Phase 3 with nullable roster canonical IDs and
resolution/raw metadata, content fingerprints, starter slots, provider
members, matchup participants, standings, and richer sync-run metadata. Apply
it to the development database through the normal Drizzle development workflow;
do not run it against production manually.