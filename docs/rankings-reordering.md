# Rankings List View reordering (Phase 5)

## Architecture

- `ranking-order.ts` owns the pure, validated permutation operation and save-response validation.
- `use-ranking-order.ts` owns the set-scoped draft (canonical IDs, expected revision, pending/dirty/error state), generated `useSaveRankingSetOrder` mutation, retry and explicit reload. A dirty draft retains references to its baseline rendering metadata so a background response removing players cannot erase local rows. No player metadata is sent in ordering requests.
- `RankingsBoard` derives filter/search results from the full draft order and connects rows to the shared operation.
- `PlayerRow` supplies native HTML desktop drag/drop, permanently visible grip and labeled, keyboard-focusable Move up/down buttons. Both paths use the same operation.
- `RankingsWorkspace` confirms before switching sets or opening creation when a draft is dirty or pending. Detail caches remain independent; no global navigation interception or beforeunload listener was added.

## Ordering and persistence

A filtered or searched subset is a view, not a replacement ranking. Moving a visible player reorders that visible sequence, then replaces **only its original slots** in the full permutation. Every hidden ID retains its exact slot. Ranks are regenerated from the full order, starting at one. The request sends all canonical IDs and the original expected revision, never player metadata or market values.

Rows update immediately on a completed drop or move action. Dragover is visual only. Editing and reload are disabled while a request runs; a synchronous ref guard prevents rapid clicks from producing overlapping saves. A polite live region reports saving/loading, unsaved changes, or saved order.

A successful save must return the same set, the exact submitted order with no duplicate/missing IDs, contiguous ranks, and the next revision. Invalid success responses are treated as failures. Failed saves (network, server, unauthorized, deleted, invalid/now-ineligible player, conflict or malformed response) retain the full local order and expected revision. Retry uses that same revision, since guessing a newer one could overwrite someone else's work. A lost successful response may therefore lead to a subsequent conflict; explicit reload resolves this without pretending a retry succeeded.

Background detail refreshes never replace a dirty draft's IDs or revision. If the incoming player universe changes, all draft rows retain their original names, positions and market values; an explicit conflict message disables further editing/retry until confirmed reload. This conflict remains latched even if another background refresh restores the old universe. Error refreshes leave a loaded board visible. A 409 explains that the set changed elsewhere. “Reload saved order” requires confirmation if dirty, fetches the server, validates the response and discards the draft only on success. Canceling or a failed reload keeps the draft. Switching/creating after confirmation explicitly discards the local draft; an already-submitted request may still complete (the confirmation explains this). Unmounted requests cannot update the next board's unsaved-warning status; set-ID generations also isolate completions if the hook is reused without a keyed remount.

Stats Guy market evidence, canonical records, providers and other products are untouched. The existing copy endpoint is unchanged: copying uses the server's **saved** order, not an unsaved browser draft. Backend copy persistence verification is handled by the API test suite.

## Drag and mobile behavior

The entire row is draggable with native HTML drag/drop. The drop line indicates before/after the hovered row; the source remains readable, with a subtle background highlight. Only short color transitions are used, with reduced-motion support.

Native touch drag is not guaranteed and is intentionally not polyfilled. `touch-action: pan-y` preserves normal vertical scrolling. Explicit arrow buttons are the guaranteed touch and keyboard alternative. The compact mobile row hides the decorative avatar, keeps the grip visible and stacks the move controls. Browser verification at approximately 390px is a separate main-agent verification step; automated DOM tests do not establish real touch behavior.

## Verification and known boundaries

Focused tests cover permutation boundaries/repeated moves, invalid inputs, exact hidden slots, generated request payloads, keyboard-focusable controls, contiguous ranks, revision advancement, unchanged market values, dragover without requests, rapid actions, failures (including 409/401/404/422/500), malformed success, dirty refetch protection, reload confirmation, set-switch/create warnings, independent caches and reload persistence. Existing authentication/navigation tests remain in the full frontend suite.

No Tier View, movement history, sharing, exporting, new endpoints or dependencies were introduced. There is intentionally no reconciliation UI: conflict recovery is explicit reload/discard. No workflow restart, deployment or browser automation is performed by this frontend implementation task.

Implementation verification: both Rankings test files pass (53 tests, including follow-up malformed-entry, background-universe-change and request-isolation coverage); the full main-menu suite passed before the additional focused cases were added (221 Vitest tests plus 17 Node tests). Main-menu TypeScript passes. The production build passes with `PORT=3000 BASE_PATH=/`; existing UI sourcemap warnings and the large-bundle advisory remain nonfatal. API/PostgreSQL suites and authenticated desktop/mobile browser verification belong to the main agent's cross-stack verification.