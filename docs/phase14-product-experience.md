# Phase 14 — DraftIQu product experience

## Scope

This phase changes product presentation and navigation only. No deployment,
production change, new pricing, entitlement redesign, payment flow, or new
premium paywall is included.

## 1. Public landing page

The root route is a shared product landing page for guests and signed-in users:

1. DraftIQu hero with season-long positioning and clear entry actions.
2. Flagship League Hub presentation covering Overview, Power Rankings, Matchups,
   Rosters, Trades, and Waivers.
3. Two secondary Draft Tools: Redraft and Best Ball.
4. Analysis: Season Record Predictor.
5. Restrained Premium introduction linking to existing pricing.
6. Compact product, account, and existing supporting links.

There are no invented performance statistics, testimonials, or real-looking
fictional league records. Signed-in calls to action lead to My Leagues rather
than asking the user to create another account.

## 2. League Hub branding

Visible League Hub product labels become League Hub. Internal identifiers,
services, database tables, and `/leagues` API/application routes are preserved.
My Leagues remains the saved-league library.

## 3. Navigation

Shared product navigation exposes Home, League Hub, Draft Tools, and Analysis
across the main application and supporting tools. Existing account controls and
tool-specific controls remain available. Cross-product links use existing
artifact routes rather than adding navigation layers or duplicate products.

## 4. Draft Tools

Redraft Draft Assistant and Best Ball Draft Assistant receive equal secondary
presentation below League Hub. Their setup, draft state, synchronization, and
recommendation logic are unchanged.

## 5. Analysis

Season Record Predictor remains the supporting analysis product. Its current
predictor and analysis behavior is preserved, including Vegas Verdicts, which is
not the retired Vegas Value product.

## 6. Premium promotion

Existing Premium primitives and server-owned entitlement state are reused.
Promotions appear only in approved, non-blocking contexts:

- The landing page.
- Draft entry/setup experiences, not active draft rooms.
- A contextual League Hub analytics location.
- Season Record Predictor analysis.
- Existing account upgrade/plan entry.

There are no new forced modals, timed interruptions, pricing changes, or claims
that currently free functionality requires Premium. Entry promotions do not
delay loading or navigation.

## 7. Vegas Value visibility

- Removed from the active landing-page product catalog.
- Suppressed in the admin analytics tool/source responses and the admin feedback
  response, so retired rows never reach the browser, and also excluded from the
  admin selectors, filters, and displayed counts.
- Direct entry shows a neutral unavailable page, including nested URLs.
- The retired entry no longer mounts its App, Clerk, entitlements, analytics,
  provider-facing hooks, or admin controls.
- Public entry metadata is neutral and marked noindex; installable manifest
  advertising is disconnected from that page.

Underlying product implementation, provider APIs, stored data, internal feature
keys, and dormant assets remain available for a future explicit reactivation
decision. They are not advertised or exposed as an active product.

## 8. Preserved personalized functionality

The existing dashboard components and their data logic remain reusable rather
than being discarded. They no longer replace the landing page for signed-in
users. My Leagues continues to own saved-league entry; League Hub continues to
provide team selection, freshness, synchronization, and detailed analytics.

Visiting Home does not select a league, change a saved team, or create a new
global remembered-league state.

## 9. Verification

Targeted checks only; the previous 317-test production audit was not repeated.

- Main application UI tests, including landing structure, preserved dashboard
  logic, League Hub labels, library, power rankings, and navigation behavior.
- Static contract tests for auth routes, brand assets, landing-page section
  order, and hero coverage.
- Shared Premium promotion tests covering neutral product copy, the preserved
  default and feature-lock copy, and the existing pricing destination.
- Retired-product tests covering the neutral entry page and admin suppression.
- Draft-tool regression tests for unaffected drafting behavior.

Browser pass on desktop 1280x900 and mobile 390x844 with a real existing
member and an anonymous visitor: landing sections, calls to action, product
routes, saved-league entry into League Hub with the saved team unchanged, and
the retired entry all behaved as intended. Two issues found there were fixed and
re-verified:

- The narrow-width header crowded the identity and account controls, so the
  product links now occupy their own wrapping row below the header.
- Collapsed product-submenu links stayed exposed to assistive technology after
  Escape because presentation rules reopened the menu on hover and focus.
  Open state is now owned by the component, with hover, click, keyboard, and
  Escape all resolving to the same state.

A review pass produced four further corrections:

- Navigation rows no longer scroll horizontally around the submenu, which could
  clip it; the links wrap instead, and the desktop header row does not clip.
- The current product is derived from the route, and the active link exposes
  `aria-current`.
- Retired-product suppression moved from the admin screens into the admin API
  responses, with tests for the response predicates and nested routes.
- Landing copy now describes the trade and waiver history the product actually
  provides, and the League Hub promotion is hidden for Premium and Founder
  members.

Final narrow-screen check: Best Ball at 320px and 360px has no document overflow;
the open Draft Tools submenu stays within the viewport, both links are visible,
and Escape hides the submenu. Its product links wrap inside the available width.

## 10. Typecheck and builds

Full workspace typecheck passes. The four active frontends and the API server
build. Main-menu UI tests: 148 passed; static contracts: 15 passed; shared access
tests: 57 passed; Redraft tests: 398 passed; retired-product predicate tests:
4 passed. Record Predictor has no local Vitest executable; its build and browser
route checks passed instead. The predicate tests do not constitute HTTP-level
coverage of the admin endpoints.

The API server was rebuilt and restarted in development for admin-response
filtering only. No database migrations, provider-persistence redesign, billing
activation changes, or publishing actions were performed for this phase.

## 11. Product decisions

- League Hub is the flagship; supporting tools do not receive equal prominence.
- The root is the same product experience regardless of authentication.
- Premium promotes advanced capabilities without defining a new feature list.
- Existing pricing is retained.
- Retired-product entry is neutral rather than redirecting visitors into a
  potentially unrelated tool.

Final pricing and the future Premium feature list remain deliberately undecided.
No additional product decision is required to use the implemented navigation
and landing experience.