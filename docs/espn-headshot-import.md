# ESPN headshot identity import

## Verification of the headshot fix

Automated verification: 12 backend tests (identity import and headshot resolver),
29 frontend tests (headshots, query cache, player rows, tier board) passed.
Both application TypeScript checks passed. No schema changes or migrations.

Authenticated browser traversal of the then-current 260-entry development
Draft/PPR ranking observed 193 actual loaded images (complete, positive naturalWidth,
visible opacity), four mapped images that failed to load, and 63 entries
without a mapped URL. Total initials fallbacks: 67. These are observed browser
results, not a guarantee of CDN availability in other sessions.

The four failed images were J.K. Dobbins (4241985), Dallas Goedert (3121023),
Alvin Kamara (3054850), and Seth McGowan (4686468).
Gibbs rendered the exact combiner URL for 4429795 at natural dimensions 600×436.
List, generated Tier View, and 390px mobile showed actual headshots.
Repeated browser-worker disconnections prevented finishing explicit QB/TE
filter assertions, Compare-ON, image-loaded native drag, and reload checks.
Both disposable test sets and their entries were cleaned up.

Implementation files:
- `artifacts/api-server/src/lib/espnIdentity.ts`
- `artifacts/api-server/scripts/populate-espn-identities.ts`
- `artifacts/api-server/tests/espn-identity.test.ts`
- `artifacts/api-server/src/lib/headshots.ts`
- `artifacts/api-server/tests/player-headshots.test.ts`
- `artifacts/main-menu/src/components/rankings/PlayerHeadshot.tsx`
- `artifacts/main-menu/src/components/rankings/PlayerHeadshotsQueryProvider.tsx`
- `artifacts/main-menu/src/components/rankings/player-headshot-config.ts`
- `artifacts/main-menu/tests/player-headshots-query.test.tsx`
- `artifacts/main-menu/tests/player-headshots.test.tsx`

Documentation: this file, `.agents/memory/espn-headshot-identity.md`, and its
index entry in `.agents/memory/MEMORY.md`. No publication or production import
was performed.

Rankings headshots use persisted `player_provider_ids` rows with provider
`espn`. The importer does not create canonical players, alter canonical player
fields, fetch images, or perform request-time athlete lookups.

The source is ESPN's public NFL teams endpoint and each current team roster
endpoint under `site.api.espn.com`. Authoritative ESPN IDs supplied by Sleeper
but absent from current rosters are retrieved from ESPN's individual athlete
endpoint; this never performs a name search. Requests have a ten-second timeout
and at most six requests run concurrently. A complete successful catalog is
cached in memory and in a temporary JSON file for 24 hours. A failed fetch is
cached for five minutes. Partial roster fetches are rejected rather than
imported.

Resolution first considers a Sleeper catalog `espn_id`, but accepts it only
when that exact ESPN record corroborates the Sleeper full name and position.
Team is not used for this authoritative-ID path because trades can make stored
team metadata stale. Otherwise it requires a unique normalized ESPN
full/display/structured first-plus-last name (or an existing controlled
canonical alias) plus position plus explicitly normalized team. Name
normalization is limited to case, punctuation, apostrophes, whitespace, and
terminal Jr./Sr./II/III/IV suffixes; canonical names are not modified. ESPN
`shortName` values are not identity aliases, so an initial and last name cannot
create a link. There is no fuzzy match. Duplicate normalized candidates on
either the ESPN or canonical side, including multiple active Sleeper mappings
that corroborate different ESPN IDs, are rejected.
Existing active, inactive, and conflicting mappings are never redirected or
reactivated.

Run a read-only report from `artifacts/api-server`:

```sh
node --import tsx scripts/populate-espn-identities.ts
```

Persistence requires explicit operator intent:

```sh
node --import tsx scripts/populate-espn-identities.ts --apply
```

Apply mode uses one transaction and a PostgreSQL advisory transaction lock.
Deterministic mapping IDs, uniqueness constraints, conflict rechecks, and
`ON CONFLICT DO NOTHING` make retries idempotent. The output includes source
provenance and resolution, ambiguity, conflict, and insert counts. The importer
also refuses to proceed unless the fetched catalog uniquely contains Jahmyr
Gibbs as ESPN athlete `4429795`.

## Development import result

The verified development-only import added 214 active ESPN mappings. Its 233
eligible canonical players were: 17 K (17 mapped), 22 QB (22 mapped), 80 RB
(71 mapped), 28 TE (26 mapped), and 86 WR (78 mapped). Of the mappings, 62 used
a corroborated Sleeper ESPN ID and 152 used the strict unique identity tuple.
There were no ambiguities, inactive mappings, or conflicts. Jahmyr Gibbs mapped
to ESPN athlete `4429795`.

The 19 safe fallbacks were:

- RB: LeQuint Allen, Kenneth Walker, Chris Rodriguez, Brian Robinson, Travis
  Etienne, Aaron Jones, Mike Washington, James Cook, and Tyrone Tracy.
- TE: Kyle Pitts and Harold Fannin.
- WR: Michael Pittman, Ted Hurst, Deebo Samuel, Luther Burden, Chris Godwin,
  Marvin Harrison, Brian Thomas, and Omar Cooper.

Fifteen had no authoritative Sleeper ESPN ID and no exact ESPN identity tuple.
Four had a Sleeper ESPN ID but could not be corroborated without prohibited
suffix removal. A post-import dry-run found all 214 mappings active, zero
additional inserts, zero conflicts, and the same 19 fallbacks. At that time the
development 2026 Draft/PPR ranking-set baseline contained 260 eligible players
(22 QB, 124 RB, 86 WR, 28 TE); that broader baseline count is independent of
headshot eligibility and includes canonical records without a recognized
current NFL team.

After suffix normalization was authorized, the development import considered
the same 233 canonical players and resolved all 233: 66 by a corroborated
Sleeper ESPN ID and 167 by normalized name, position, and team. It retained 214
existing active mappings and inserted the 19 newly safe mappings, with zero
unmatched players, ambiguities, inactive mappings, or conflicts. A post-import
dry-run found all 233 mappings active, zero additional inserts, and zero
unresolved players or conflicts. ESPN's current team roster sources
corroborated Kenneth Walker III (`4567048`), Travis Etienne Jr. (`4239996`),
Luther Burden III (`4685278`), and Jahmyr Gibbs (`4429795`).

The later approved synthetic-player cleanup removed 44 unrelated leaked test
canonicals from Rankings. The clean Draft/PPR eligible pool is 216 players:
22 QB, 80 RB, 86 WR, and 28 TE. This did not modify any ESPN mapping or Stats
Guy snapshot row.

No schema or migration was added. The development import created only ESPN
provider mappings; it did not create or modify canonical players, ranking sets,
or production data.