---
name: ESPN headshot identity safety
description: Headshot imports must not borrow live-draft fuzzy matching rules.
---

Headshot provider imports must fail closed unless an authoritative provider link
or a unique normalized full-name plus position and team establishes identity.
The user explicitly authorizes normalization of case, punctuation, apostrophes,
whitespace, and terminal Jr./Sr./II/III/IV suffixes. Do not apply broader
live-draft nickname, initial, or fuzzy matching rules to this import.

**Why:** The user explicitly prioritizes correct athlete identity over coverage.
ESPN and canonical names can legitimately differ only by an authorized
generational suffix or formatting. Normalized name alone is never sufficient,
and an initials fallback is preferable to inventing a mapping.

**How to apply:** Use existing canonical/provider identity records, preserve
conflicting or inactive mappings, require supporting position plus team unless a
provider ID is independently corroborated, and reject ambiguity on both the
provider and canonical sides. Never modify canonical names. Report unresolved
players honestly and distinguish saved ID coverage from actual browser
image-load counts.

## Cross-environment photo coverage

Treat photo identity imports as environment-local data, not something a code
release necessarily carries to the live database. A reviewed bundled catalog
may supply missing read-time mappings, but must match current full-name,
position, and team and must never override a persisted identity or tombstone.

**Why:** Development photo coverage previously hid an empty production ESPN
mapping set. Matching development canonical IDs in production would be unsafe.

**How to apply:** Check coverage against production identities read-only before
claiming a photo rollout is ready. Preserve existing mappings and fail closed
for ambiguous or stale catalog identities; do not loosen identity rules to
reach a coverage target.