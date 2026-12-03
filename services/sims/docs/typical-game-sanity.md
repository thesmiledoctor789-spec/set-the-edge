# Typical-game screening

Part A changes candidate selection and kit delivery, not frozen engine physics,
parameters, official forecasts, picks, props, locks, or shadow probabilities.

Only representative-game/kit generation runs the observer. Ordinary 5,000/10,000
simulation calls do not import or enable it. It reads all pre-play kick masks
using a thread-local Python trace and restores tracing even on failure. Same-seed
regression compares scores, all team draws, player arrays, and flow audits.

Early-down kicks require a final-half clock situation (at most 7 seconds, or at
most 15 with no offensive timeouts), and the recorded elapsed time must actually
reach the half boundary. In Q4/OT's last 120 seconds, FGs while behind by more
than three and punts while behind are rejected. These are editorial filters,
not changes to the engine's decision policy.

Current-season regular-season highs use only weeks before the selected week.
Carries, targets and receptions each default to a two-event allowance. Set
`TYPICAL_CARRIES_MARGIN`, `TYPICAL_TARGETS_MARGIN`, and
`TYPICAL_RECEPTIONS_MARGIN` to nonnegative integers to configure them.
Backs outside the active official carry-share top two cannot exceed six carries.
Missing highs remain unknown: candidates with positive usage for that unknown
player/stat are rejected, never assigned a fabricated zero high.

All failed rules are combined before distance minimization. Zero survivors fails
closed; no unfiltered replay is substituted. Counts overlap between rules.
The selected index, survivor count, rule counts, caps, and prior pick's rejected
rules are retained in kit metadata.

Regeneration may use the exact official medians/SDs already retained by a kit
from the same official job and timestamp. Feature populations and medians must
match the retained official forecast. This avoids rerunning a historical Final
against time-sensitive availability context. Existing conditional thread copy is
retained from that same kit; no synthetic joint draws are constructed. Without
such a reference, the existing strict deterministic reproduction guard applies.

Completed highlights and the thread become available on the private kit page
while the full replay renders. This does not approve public publication, lock
picks, or permit an incomplete job to be marked posted.
