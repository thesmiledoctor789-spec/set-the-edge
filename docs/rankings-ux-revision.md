# Rankings UX revision

## Personal rankings and comparison

The canonical saved order is always the user's ranking. Positional rank counts
each position over that entire order, before search or position filtering. It is
derived on render, never stored independently.

Compare to Market defaults to off. It compares ranks, not dollar values:

`difference = marketRank - userRank`

Positive means the user ranks the player earlier than the market; zero displays
as a dash. Missing comparison ranks are unavailable, not zero. Market ranks come
from the Ranking Set's attached Stats Guy snapshot, not a fresh provider request.
The existing snapshot age/staleness indication remains available.

My Rankings preserves canonical order. Market sorts ascending by market rank;
Difference sorts descending (largest positive difference first). Ties retain
canonical order and unavailable values sort last. These are presentation-only
arrays: toggling comparison, sorting, searching, and filtering do not invoke a
save. Turning comparison off restores My Rankings immediately.

Temporary Market/Difference sorting is available only in List View. Tier View
keeps canonical order and can still show comparison values. Reordering is
disabled while a temporary List sort is active to avoid confusing display
positions with saved rank positions.

## Persistence and migration

No database columns or second player-order system are introduced. The existing
canonical player order, ordered tier definitions, player-to-tier assignments,
revision checks, and atomic save route remain authoritative.

Existing tier assignments and canonical order are not regenerated. Contiguous
assignments are rendered as separators at their existing boundaries, including
empty tiers. Previously uninitialized sets initialize only when Tiers is opened.

New Ranking Sets have S/A/B/C/D definitions with no assigned players. All five
empty separators are initially visible before the unassigned list. This is a
manual starting point, not a fantasy methodology or evenly sized classification.
Copying preserves the source order, tier configuration, and assignments.

Player movement may change canonical order and tier membership. Moving a
separator changes membership and/or separator order, never relative player
order. Empty tiers remain until explicitly removed.

Separators are decoded from the existing contiguous assignments, not persisted
as separate offsets. Dragging across other separators changes their order.
Tier-order arrow controls swap separator identities at the existing slots;
boundary arrows move a separator by one full-ranking player slot. Hidden
players remain part of those slots when a filter is active.
Boundary arrows preserve tier-name order, pushing following coincident
boundaries forward when needed and clamping upward moves at the previous
boundary. For example, A-down from the initial empty configuration assigns
the first player to S while A/B/C/D remain empty.

The existing model supports an unassigned tail, not an unassigned prefix. The
leading separator stays at slot zero until moved across another separator;
the crossed separator then becomes the leading one. Moving a separator into
the unassigned tail advances the start of that tail, assigning the preceding
segment immediately. Unassigned players after that point stay unassigned.

## Scope

The Home screen gains a Rankings entry without removing existing products.
List and Tier rows share the existing headshot component and position coloring.
Compact mobile comparison data uses a secondary line rather than a wide table.
No ranking history, movers, sharing, export, expert rankings, provider
methodology changes, or new headshot mappings are included. Nothing is published.

## Exact changed files

Backend and contract:
- `artifacts/api-server/src/lib/rankingSets.ts`
- `artifacts/api-server/tests/ranking-sets.test.ts`
- `artifacts/api-server/tests/ranking-sets-postgres.test.ts`
- `lib/api-spec/openapi.yaml`
- `lib/api-client-react/src/generated/api.schemas.ts`
- `lib/api-zod/src/generated/api.ts`
- `lib/api-zod/src/generated/types/rankingSetEntry.ts`

Frontend:
- `artifacts/main-menu/src/pages/Home.tsx`
- `artifacts/main-menu/src/components/rankings/RankingsWorkspace.tsx`
- `artifacts/main-menu/src/components/rankings/RankingsBoard.tsx`
- `artifacts/main-menu/src/components/rankings/PlayerRow.tsx`
- `artifacts/main-menu/src/components/rankings/TierBoard.tsx`
- `artifacts/main-menu/src/components/rankings/ranking-tiers.ts`
- `artifacts/main-menu/src/components/rankings/use-ranking-order.ts`
- `artifacts/main-menu/src/components/rankings/ranking-presentation.ts`

Frontend tests:
- `artifacts/main-menu/tests/rankings-shell.test.tsx`
- `artifacts/main-menu/tests/rankings-reordering.test.tsx`
- `artifacts/main-menu/tests/rankings-tiers.test.tsx`
- `artifacts/main-menu/src/components/rankings/ranking-tier-boundary-state.test.ts`
- `artifacts/main-menu/src/components/rankings/TierBoard.test.tsx`

Documentation:
- `docs/rankings-ux-revision.md`
- `.agents/memory/rankings-tier-boundaries.md`

The attached request is an input file, not an implementation change.

## Automated verification

- Frontend Vitest: 288 tests passed across 19 files.
- Backend Rankings suites: 30 tests passed, including isolated PostgreSQL
  persistence/copy/revision tests.
- Frontend/backend typechecks, API generation, shared library declarations,
  and diff whitespace checks passed.

## Authenticated browser verification

Using isolated test accounts and real development API data:
- Home's My Rankings entry navigated to Rankings; a set contained 260 players.
- Normal rows contained no dollar values. Native List drag updated overall and
  positional ranks correctly.
- Empty S–D initialization, tier rename, and adding an empty tier were verified.
- Market and Difference displays used real snapshot ranks. Sorting left the
  saved revision and tier configuration unchanged; comparison did not issue an
  order save. Returning to My Rankings restored canonical presentation.
- RB/WR filters and search retained full-ranking positional and overall ranks.
- At 390px, document width was 384px, with no page-level horizontal overflow.
- An initial tier drag check failed. After correcting drag payload/state handling
  and making boundary-arrow semantics order-preserving, a targeted native-drag
  retest passed: A-down assigned the first player to S; dragging the second
  player into empty A worked; dragging A's boundary after that player moved
  membership to S without changing canonical IDs/order.
- Reload preserved the exact player order, assignments, tier IDs/order and
  revision after the successful tier interactions.
- All ranking sets created for these checks were deleted afterward. Existing
  user rankings were not modified.

Browser copy/switch isolation and simulated 409/failed-save scenarios were not
separately exercised in this pass; those protections are covered by automated
tests. The existing floating Feedback control overlaps a small portion of
lower-right mobile content without causing horizontal overflow.