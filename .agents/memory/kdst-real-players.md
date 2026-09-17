---
name: K/DST as real pool players
description: How kickers and team defenses are modeled in the redraft pool and engines.
---

Rule: K and DST are real pool players (ids `k-<team>` / `dst-<team>`), included league-conditionally (only when kSlots/defSlots > 0) at the pool-build choke point. They carry all-zero-but-complete projection stat lines (finite points under any scoring, never NaN); their ordering/value comes from late-round ADP plus dedicated-slot demand.

**Why:** the shared scoring model has no K/DST stat categories; zero-stat lines keep every engine numerically safe while demand (unfilled dedicated slots) makes them draftable exactly when the league needs them. Hard positional caps and "never before round X" rules are prohibited by the beta spec — scarcity must be emergent (filled slot → near-zero marginal value → no backups drafted).

**How to apply:** any new engine or UI surface must treat K/DST as flex-INELIGIBLE (FLEX = RB/WR/TE, superflex adds QB only), pull demand from league kSlots/defSlots, and never special-case them by name or round. Placeholder picks (`placeholder-` ids) remain only as the live-sync fallback for unmatched provider picks; provider positions normalize D/ST|DEF|D→DST, PK→K. Bye weeks always derive from the canonical team map (`byeWeeks.ts`), never per-player data.

Power Rankings has a different valuation policy: K/DEF retain their legal lineup
slots but are outside starting/bench market-value totals and coverage. Exclusion
is not a provider-assigned value of zero.

**Why:** The user explicitly excludes K/DEF from market valuation while requiring
the full legal lineup and unchanged component weights. Draft projection zeros
must not be confused with provider market prices.

**How to apply:** Keep slot eligibility and completeness checks, distinguish
non-valued starters from numeric-zero skill players (provider-assigned or
calculation-interpreted), and never exempt mixed skill-position eligibility from
market-value identity and validity checks.
