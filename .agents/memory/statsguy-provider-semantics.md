---
name: Stats Guy provider semantics
description: Live API sparsity and value-run timestamps must remain distinct from retrieval and metadata freshness.
---

StatsGuy remains the authoritative market-value source. League IQ's independent
intelligence is league/roster context, replacement, scarcity, lineup impact,
bench utility, and trade fit—not a separate numerical market valuation.

**Why:** The user explicitly clarified that the earlier request for
"independence" did not authorize replacing StatsGuy or introducing another
provider. Absence of a separate numerical League IQ source is not a blocker.

**How to apply:** Use the latest successful compatible persisted StatsGuy values
during cooldown and after refresh failures; preserve the daily successful-pull
gate and immutable evidence. Never fabricate quotes or substitute another
provider without explicit approval. Market-linked tiers must use compatible
StatsGuy evidence, not unrelated custom ranks; otherwise show unavailable.

Preserve omitted/null per-player format values as missing in raw provider data.
With a compatible selected-format snapshot and valid player identity, interpret
that absence as $0/non-factor only in DraftIQu market-value calculations.
Explicit numeric zero is also valid; malformed values and identity ambiguity
remain blockers. A missing snapshot is not evidence that every player is zero.

**Why:** The live API has sparse format maps, especially for redraft. The user
explicitly established absence as an insignificant trade-data signal for the
product, while requiring the stored provider evidence to remain accurate.

**How to apply:** Validate present numbers strictly and keep raw absence distinct
from interpreted zero. Apply the same interpretation to coverage, starting
optimization, and bench totals. Never insert fake provider records, use
name-based overrides, or repeat a provider request to implement this rule.

Sharing the optimizer is not enough: all read projections must preserve the
same invalid/ambiguous-value evidence before optimization.

**Why:** A missing entry is intentionally a non-factor. Dropping malformed or
duplicate evidence while constructing a value map can therefore make blocked
data look like a valid zero and produce apparently complete totals.

**How to apply:** Reuse the established persisted-value adaptation rather than
independently filtering to numeric rows for a new UI read.

Use each format's provider calculation timestamp as snapshot identity and
freshness evidence, not request time or player metadata update time.

**Why:** Stats Guy explicitly documents that unchanged valuesAsOf means an
unchanged dataset, and that redraft calculations can freeze outside the season.
Old redraft values may be stale without indicating a failed provider request.

**How to apply:** Keep provider and retrieval timestamps separate, reuse the
same value-run snapshot, and distinguish age warnings from refresh failures.

Keeper valuation is a Redraft economic policy, not an inference from keeper
count, horizon, or a persisted dynasty flag.

**Why:** The user explicitly treats limited-horizon Keeper leagues as Redraft
markets. A provider's lack of a separate Keeper lens must not reject them or
silently move them to Dynasty.

**How to apply:** Keep this product distinction when extending format selection.
TE-premium adjustments are likewise DraftIQu league-relative policy, not revised
provider quotes or new Power Rankings weights; preserve raw values separately
and avoid applying the premium again to an already-adjusted read projection.

Changes that introduce fractional market values need end-to-end optimizer
regressions, not only tests of the adjustment formula.

**Why:** TE-premium decimals exposed a residual-path cycle in an otherwise
unchanged optimizer. Bounded shortest-path relaxation did not bound predecessor
reconstruction, and the synchronous loop could block the entire API.

**How to apply:** Preserve decimal distinctions in optimization rather than
rounding market values to currency cents. Treat invalid reconstruction as an
explicit unavailable result, never as an infeasible roster or a zero score.