# DraftIQu docs

Start with `replit.md` in the repository root for the current architecture.
This folder holds deeper design notes and the release audits written while
each phase shipped. Files are kept at their original paths because other
docs and tooling link to them.

## Current reference (kept up to date)

| Topic | File |
|---|---|
| League Hub data model and import | `league-foundation.md`, `league-sync-phase4.md`, `league-hub-phase5a.md` |
| Power Rankings | `phase5b-power-rankings.md` |
| Market values (Stats Guy), attribution rules | `phase5f-statsguy.md`, `global-statsguy-market-sync.md` |
| FantasyCalc usage terms | `fantasycalc-api-verification.md`, `phase5c-fantasycalc.md` |
| Player identity and headshots | `phase6a-sleeper-identities.md`, `player-headshots.md`, `espn-headshot-import.md` |
| Rankings and ranking sets | `rankings-foundation.md`, `rankings-data-layer.md`, `ranking-sets.md`, `ranking-sets-api-contract.md`, `ranking-history-foundation.md`, `rankings-reordering.md`, `rankings-player-details.md`, `player-historical-statistics.md` |
| Trade calculator | `trade-calculator-real-league-verification.md` |
| Billing and Premium | `production-readiness-monetization-foundation.md`, `phase16-premium-activation.md` |

## Historical (point-in-time audits; do not treat as current state)

- Release gates and audits: `phase12-production-readiness-audit.md`,
  `phase13-release-gate-validation.md`, `phase14-product-experience.md`,
  `phase15-premium-experience.md`, `phase17-auth-url-redaction.md`,
  `phase18-*.md`, `league-iq-release-*.md`,
  `premium-rankings-release-verification.md`
- One-off clean-ups and data checks: `rankings-player-data-cleanup.md`,
  `cleanup-rankings-synthetic-development.sql`, `rankings-ux-revision.md`,
  `iron-throne-player-coverage-2026-09-29.*`, `phase6a-matchup-evidence.md`
- Retired product: `vegas-live-market-architecture-audit.md`
- Pending production schema reference: `phase18-pending-production-schema.sql`
