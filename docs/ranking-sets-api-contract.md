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
No tier/note editing endpoint. Copy and reorder preserve existing tiers/notes.
Baseline source and as-of are derived from the immutable snapshot reference.
Entry market values are also projected from that original pinned snapshot, never
from the latest snapshot. They do not affect saved rank/order. A raw provider
null stays null with `MISSING_AS_ZERO`; a saved entry that is no longer eligible
or resolvable remains visible with null and `UNAVAILABLE`. `set.sourceAsOf`
provides the value provenance timestamp.
