---
name: Live advisor per-pick confidence signal
description: Why per-option confidence is sample-size based but forced low in the thin-cohort regime, and why auto-lock to a single build is rare.
---

# Per-pick confidence is sample-size based, but the thin regime overrides it

Each pick option carries a `confidence` of high/medium/low driven by the option's
historical cohort size, with a hard override: whenever the build cohort is too thin
to trust per-position rates, confidence is forced to **low** for every option.

**Why:** in the thin regime the engine already tells the user to pick by target
build, not by per-position rate. In that same regime the raw per-option sample count
can be a population-fallback artifact — an essentially dead option (0% advance rate)
can report a huge cohort and would otherwise read "high", directly contradicting the
"small sample" messaging on the same card. Tying the override to the existing
thin-cohort flag keeps the confidence badge consistent with the rest of the card.

**How to apply:** keep confidence derived from the option cohort size for the normal
case, but gate it through the thin-cohort flag first. If you ever expose a new "rate"
that has its own fallback path, make sure its confidence/sample wording can't claim a
fallback population as evidence for the shown rate.

# Auto-lock to a single build is genuinely rare

`autoLocked` is true exactly when only one build remains viable. Empirically the
viable-build count tends to step from several straight down to zero as a roster
fills (the relaxed reachability tiers backfill to the cap, then collapse), so the
single-build window is narrow and data-dependent — do not expect to reproduce
`autoLocked === true` by sweeping arbitrary near-complete rosters. The UI must still
handle it: when auto-locked, show the single build as the locked target (not a
one-card chooser) and drop the "reveal lottery ticket" affordance, since there is no
longer a choice to reveal.

**Why:** the lottery-reveal interaction only makes sense when the user is choosing
among multiple builds; with one build left it is redundant noise.

The auto-lock banner/indicator must defer to an explicit user target lock when both
could apply (manual lock messaging wins), so the two lock concepts never show
conflicting status at once.
