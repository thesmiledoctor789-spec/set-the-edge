---
name: Provider player-name matching
description: Why live-draft provider picks must survive nickname first names, and the guarded matching-tier design.
---

Rule: never assume a provider's player name equals the pool's formal name. Sleeper reports nickname first names ("Kenny Gainwell" for pool "Kenneth Gainwell", Mike/Michael, Cam/Cameron, Josh/Joshua). A full-name-only matcher silently misses, the sync drafts a greyed placeholder, and the real player stays in availablePlayers — still recommended and CPU-auto-picked (the reported "glitched player" symptom).

**Why:** Sleeper's players API is the source of these nicknames; the pool has no provider IDs to key on, so name matching is the only bridge.

**How to apply:** matching tiers, each refusing to guess on ambiguity (ambiguous = null, stop): exact normalized name+position → name-only → first-initial+last-token+position. EVERY tier's index must mark duplicate keys ambiguous (a plain Map's last-write-wins drafts the WRONG real player — worse than a placeholder; this failed review once). Verify a suspect player's provider-side name with `curl api.sleeper.app/v1/players/nfl` before theorizing about state bugs.
