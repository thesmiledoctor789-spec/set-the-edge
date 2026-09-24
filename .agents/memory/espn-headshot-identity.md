---
name: ESPN headshot identity safety
description: Headshot imports must not borrow live-draft fuzzy matching rules.
---

Headshot provider imports must fail closed unless an authoritative provider link
or unique exact full-name, position, and team evidence establishes identity.
Do not apply the live-draft nickname/initial matching rules to this import.

**Why:** The user explicitly prioritizes correct athlete identity over coverage.
ESPN includes suffixes missing from some canonical names; an initials fallback
is preferable to inventing a mapping or stripping names to force coverage.

**How to apply:** Use existing canonical/provider identity records, preserve
conflicting or inactive mappings, and report unresolved players honestly.
Distinguish saved ID coverage from actual browser image-load counts.