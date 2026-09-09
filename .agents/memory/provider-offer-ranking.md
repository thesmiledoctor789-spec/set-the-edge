---
name: Provider offer ranking
description: Deterministic selection when providers return canonical, explicit-main, alternate, and ambiguous offers.
---

Group all provider offers by the identity that will be persisted, determine the highest evidence rank across the complete group, and assess ambiguity only among offers at that rank. Explicit alternate metadata rejects; explicit main metadata outranks canonical-shape fallback.

**Why:** A one-pass ambiguity set lets lower-ranked conflicts permanently poison a later higher-ranked main offer, making output depend on provider row order. Lexical tie-breaks are deterministic but do not prove which betting line is authoritative.

**How to apply:** Select only from the complete group's maximum rank. Collapse semantically equivalent top-ranked quotes by newest provider timestamp, and fail closed on conflicting top-ranked quotes so the prior known-good dataset survives.