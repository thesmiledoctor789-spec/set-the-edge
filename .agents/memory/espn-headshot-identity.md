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