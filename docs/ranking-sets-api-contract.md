# Ranking Sets API contract (Phase 3)

All paths below are under `/api/rankings`. All require existing Clerk authentication.
Owner identity is never accepted from callers or exposed in responses.

- `GET /sets` → 200 `{sets: RankingSetMetadata[]}`
- `POST /sets` body `{name,season:number,mode,scoringFormat,week?:number|null}` → 201 detail
- `GET /sets/:id` → 200 detail
- `PATCH /sets/:id` body `{expectedRevision:number,name?,season?,mode?,scoringFormat?,week?:number|null}` → 200 detail
- `DELETE /sets/:id?expectedRevision=N` → 204
- `POST /sets/:id/copy` body `{name,expectedRevision:number,season?,mode?,scoringFormat?,week?:number|null}` → 201 detail
- `PUT /sets/:id/order` body `{expectedRevision:number,canonicalPlayerIds:string[]}` → 200 detail

Detail is `{set: RankingSetMetadata,entries: RankingSetEntry[]}`.
Metadata is `{id,name,season,mode,scoringFormat,week,revision,baselineSnapshotId,source:"statsguy",sourceAsOf,createdAt,updatedAt}`.
Entry is `{canonicalPlayerId,rank,tierId:string|null,note:string|null,playerName,position,team:string|null,marketValue:number|null,valueStatus:"PROVIDER_VALUE"|"MISSING_AS_ZERO"|"UNAVAILABLE"}`.
IDs are strings; timestamps are ISO datetime strings. Week and sourceAsOf are nullable. Entry position is nullable (saved GET truthfully returns changed canonical metadata, including a now-null position). Revision starts at 1.

Modes: DRAFT, REST_OF_SEASON, WEEKLY. Scoring: PPR, HALF_PPR, STANDARD.
Season is required on create, integer 2000–2100. Name is trimmed, 1–120 characters.
WEEKLY requires integer week 1–18. Nonweekly contexts require null/omitted week.
Copy and patch inherit unspecified context; switching away from WEEKLY clears an omitted week.
Switching to WEEKLY requires an explicit week unless already WEEKLY.
Order must be an exact permutation of existing canonical IDs (no additions/removals/duplicates).

Errors use `{error:string}`: 400 validation, 401 unauthenticated, 404 missing/not owned,
409 revision conflict/ineligible existing canonical player/missing baseline, 503 backend failure.
Tier editing uses the existing order endpoint (Phase 6); there is no second persistence mechanism and notes remain unchanged.
Metadata includes `tiers: Array<{id:string,name:string}> | null`. Null means uninitialized;
`[]` is an intentionally initialized empty configuration. GET never initializes tiers.
The nullable JSONB column `ranking_sets.tiers` stores tier names and order; existing
entry `tier_id` stores membership. Player rank remains the only player ordering.
Order requests may include `tiers` AND `tierAssignments: Array<{canonicalPlayerId,tierId:string|null}>`.
Both fields must be present together or absent together. IDs are unique, 1–120 characters,
without surrounding whitespace; names are trimmed, 1–60 characters. Assignments cover every
current player exactly once and reference configured tiers or null. The submitted canonical
order must flatten configured tiers in order, with unassigned players at the tail.
Empty tiers are allowed. Removing a populated tier in the UI is blocked; the API requires a
complete valid reassignment so no operation can delete players.
Legacy list ordering with initialized tiers preserves the previous rank slots' tier memberships:
a player crossing a tier boundary takes the destination slot's tier. Within-tier moves do not
change membership. Uninitialized legacy sets retain existing per-player reserved tier IDs.
Full saves atomically update order, memberships, configuration, and one revision under the
existing owner lock and eligibility checks. Copies inherit configuration and memberships
independently; metadata patches do not change them. Invalid/stale writes roll back entirely.
Default S/A/B/C/D initialization is client-owned, saved once through this endpoint, not a
provider opinion or an automatic backend data migration.
Baseline source and as-of are derived from the immutable snapshot reference.
Entry market values are also projected from that original pinned snapshot, never
from the latest snapshot. They do not affect saved rank/order. A raw provider
null stays null with `MISSING_AS_ZERO`; a saved entry that is no longer eligible
or resolvable remains visible with null and `UNAVAILABLE`. `set.sourceAsOf`
provides the value provenance timestamp.
