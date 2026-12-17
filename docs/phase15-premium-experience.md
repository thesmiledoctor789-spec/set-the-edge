# Phase 15 — Premium discovery and product-status cleanup

## 1. Beta removal

No live user-facing Beta badges or product-status copy remain in the audited
application sources. Early-access Founder wording was also removed.
Internal identifiers, historical documents, and test fixture names were retained.
The shared legacy `BetaBadge` export returns null for compatibility.

## 2. Beta/status files changed

- `lib/access/src/badges.tsx`, `constants.ts`: retired badge presentation and
  removed the feedback metadata version suffix.
- `lib/access/src/FounderCountdown.tsx`, `ShareDraftIQu.tsx`,
  `SignupPromptModal.tsx`: removed countdown/prelaunch solicitation.
- `lib/brand/src/BrandHeader.tsx`, `theme.css`: removed badge examples/styles.
- Main-menu: `src/components/Layout.tsx`, `src/pages/FAQ.tsx`,
  `Pricing.tsx`, `AdminEmail.tsx`.
- Best Ball: `src/components/layout/Navbar.tsx`, `BottomBar.tsx`.
- Record Predictor: `src/components/layout.tsx`, `patch-notes.tsx`.
- Redraft: `src/App.tsx`; pages `AdminMarketData.tsx`, `BoardPopout.tsx`,
  `DecisionLab.tsx`, `DraftForecastLab.tsx`, `DraftProfilePage.tsx`,
  `IronThroneLab.tsx`, `SimulationLab.tsx`; admin components
  `VideoCompletionBoard.tsx`, `VideoDraftRoom.tsx`, `VideoLaunchpad.tsx`.
- `artifacts/api-server/src/lib/email/launchNewsletter.ts`: current-product
  email prefill. No email was sent.
- Admin audience remains internally `beta` with its original filter; its
  visible label is now “Launch cohort.” Segmentation was not deleted.

## 3. Landing Premium section

“Take DraftIQu Further” remains below League Hub, Draft Tools, and Analysis.
Guest/free discovery links to `/premium`. Entitled members see account access,
not an upgrade solicitation. Loading/unknown status does not assert a free plan.

## 4. League Hub surfaces

Power Rankings, Trades, and Waivers have restrained contextual prompts after
their existing content. Trade/waiver copy explicitly distinguishes future
advanced analytics from current free history. No specific future grading,
forecasting, or recommendation feature is promised. Missing-data/error states
continue to prioritize the existing data message rather than an upsell.
Overview, Matchups, and Rosters remain uncluttered.

## 5–7. Tool surfaces

- Redraft: nonblocking setup prompt, absent from the active draft.
- Best Ball: nonblocking Draft Setup prompt.
- Season Record Predictor: advanced-analysis discovery below the tiers view.

Each uses the shared `UpgradePrompt`, says “Explore Premium,” and links to
`/premium`. Prompts hide for Premium/Founder members and unresolved signed-in
entitlement states. No tool has been newly locked.

## 8. Account and Premium destination

The global Account page shows the real Free, Premium, or Founder state, plus
loading/error states with retry. Free users receive an Explore Premium link.
Existing Premium management and Founder recognition remain. The retained
Best Ball account component also has a discovery link; its route still redirects
to the global account.

The new public `/premium` page is informational: no payment form, checkout,
subscription activation, new prices, or fabricated success state. It explains
the product areas and that additional Premium capabilities are not finalized.
Members with access receive an account destination instead.

The existing `/pricing` page and billing architecture remain; this phase did not
activate billing. The global free account section now favors discovery rather
than immediate monthly/annual checkout buttons.

## 9. Loading/entry experience

The existing inline entry cards remain nonblocking. No new popup, modal, loading
delay, countdown, forced action, or sales overlay was added.

## 10. Free access and enforcement

No feature-registry tier, backend guard, entitlement API, or Stripe behavior was
changed. Existing Premium gates remain intact. Existing free League Hub and tool
workflows remain accessible.

## 11. Vegas Value

No new links, cards, counts, account listings, or Premium listings expose Vegas
Value. The dormant implementation and server response filters remain intact.
Record Predictor’s separate Vegas Verdicts feature was not removed.

## 12. Verification

Targeted checks, not the previous full 317-test audit:

| Check | Result |
| --- | --- |
| Main-menu existing UI suites | 148 passed |
| New Premium/account plan-state suites | 11 passed |
| Main-menu static contracts | 15 passed |
| Shared access presentation/features/entitlements | 18 passed |
| Redraft quick-pick/mock-isolation regression | 10 passed |
| API entitlement enforcement/semantics, retired-product predicates, email copy | 14 passed |

The new plan-state tests initially needed explicit DOM cleanup and standard
Vitest assertions; after correction all 11 passed.

Browser assertions at 390px and 1280px passed for Home, `/premium`, Redraft setup,
Best Ball setup, and Record Predictor tiers: Premium entry visible, correct
discovery href, no Beta/retired-product text, and no horizontal overflow.
The Premium page was also visually checked on mobile.
Account and League state coverage used component tests; an authenticated
end-to-end billing journey was intentionally not performed.

## 13. Typecheck, builds, and runtime

Workspace typecheck passed. Main-menu, Best Ball, Redraft, Record Predictor,
and API server builds passed. Their development workflows restarted successfully.
Only expected development-auth and existing upstream data warnings were observed.

## 14. Decisions before future billing/gating

- Approve the exact additional Premium feature list and availability.
- Decide which individual capabilities should become paid, without implicitly
  locking today's free functionality.
- Approve final pricing and the billing rollout policy before any activation.

No publishing/deployment, production changes, new infrastructure, or live billing
activation was performed for this phase.