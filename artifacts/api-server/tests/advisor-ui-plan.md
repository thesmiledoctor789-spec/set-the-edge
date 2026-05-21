# Live Advisor UI test plan

End-to-end UI coverage for the Auto/Manual recommendation rework. Run this
plan via the Replit testing skill (`runTest`) — it drives a real Playwright
browser against the `artifacts/draft-assistant: web` workflow.

```js
await runTest({
  testPlan: <contents of the "Test plan" section below>,
  relevantTechnicalDocumentation: <contents of the "Technical context" section below>,
});
```

## Test plan

1. `[New Context]` Create a new browser context.
2. `[Browser]` Navigate to the Assistant page (path: `/`).
3. `[Verify]` The Live Advisor panel is visible. Four `PickOptionCard`s for
   QB / RB / WR / TE are rendered. `data-testid="btn-mode-auto"` exists.

### Auto ↔ Manual toggle
4. `[Browser]` Click `data-testid="btn-mode-manual"`.
5. `[Verify]` `data-testid="manual-constraints-panel"` appears.
6. `[Browser]` Click `data-testid="btn-mode-auto"`.
7. `[Verify]` `manual-constraints-panel` is no longer rendered.

### Manual stepper updates constraints
8. `[Browser]` Click `btn-mode-manual` again.
9. `[Verify]` `val-qb2-by-round` shows `—`.
10. `[Browser]` Click `btn-qb2-by-round-inc` once.
11. `[Verify]` `val-qb2-by-round` shows a number; a new `POST /api/draft/live-advisor`
    fires with `manualConstraints.qb2ByRound` set.
12. `[Browser]` Click `btn-qb-plan-2QB`.
13. `[Verify]` Next request body contains `manualConstraints.qbPlan = "2QB"`;
    the committed target on screen has `QB >= 2`.

### Target lock + unlock (one-shot auto-commit)
14. `[Browser]` Return to Auto mode (`btn-mode-auto`). Use the draft input UI
    to add an RB pick in round 1.
15. `[Verify]` After refetch, a "Target locked: 2-4-9-3" badge with
    `data-testid="btn-unlock-target"` is visible.
16. `[Browser]` Click `btn-unlock-target`.
17. `[Verify]` The lock badge disappears and does NOT reappear on subsequent
    advisor refetches (auto-commit happens at most once per session unless a
    retarget event re-arms it).

### Retarget banner
18. `[Browser]` Add three QB picks in rounds 2–4 (the previously locked
    `2-4-9-3` target requires QB=2, so 3 QBs makes it unreachable).
19. `[Verify]` `data-testid="banner-retargeted"` becomes visible and names a
    new committed target.
20. `[Browser]` Click `data-testid="btn-accept-retarget"`.
21. `[Verify]` The retarget banner is dismissed; the new target is now the
    locked target.

### Sample-too-small + lottery reveal
22. `[Browser]` Continue adding QB picks (or any uncommon sequence) until the
    cohort drops below `MIN_BUILD_TEAMS` (2,500).
23. `[Verify]` `data-testid="banner-sample-small"` appears with the
    "Small sample size" copy. `data-testid="btn-reveal-lottery"` is visible.
24. `[Browser]` Click `btn-reveal-lottery`.
25. `[Verify]` `data-testid="card-lottery-build"` appears with a build string
    and an advance-rate percentage.

## Technical context

- App: React + wouter SPA mounted at preview path `/`.
- Auth: this artifact uses Clerk. If a sign-in wall blocks the Assistant
  page, see `clerk-auth.md` in the testing skill for programmatic login.
- Component under test:
  `artifacts/draft-assistant/src/components/draft/LiveAdvisorPanel.tsx`
- API endpoint (proxied through the app's BASE_URL):
  `POST /api/draft/live-advisor` with body
  `{ picks: [{position, round}], currentRound, totalRounds,
     mode: "auto"|"manual", targetBuild?, manualConstraints? }`.
- Auto-commit behavior: the client auto-locks the server's `committedTarget`
  exactly once (`userUnlockedRef` blocks re-lock). A `retargeted: true`
  response re-arms auto-commit.
- Relevant `data-testid`s:
  - `btn-mode-auto`, `btn-mode-manual`
  - `manual-constraints-panel`
  - `btn-qb-plan-open|1QB|2QB`, `btn-rb-plan-open|zero|hero|balanced`
  - `val-qb2-by-round`, `btn-qb2-by-round-inc|dec`
  - `val-te1-by-round`, `btn-te1-by-round-inc|dec`
  - `btn-unlock-target`
  - `banner-retargeted`, `btn-accept-retarget`
  - `banner-sample-small`, `btn-reveal-lottery`, `card-lottery-build`

## Latest run

Most recent execution via `runTest` (Task 7) reported `status: success` for
steps 1–17 and 22–25. Steps 18–21 (the retarget banner) are tracked as a
follow-up — the underlying engine behavior is locked by the
`Retarget — unreachable targetBuild forces retargeted=true` assertion in
`advisor-bugcases.mjs`.
