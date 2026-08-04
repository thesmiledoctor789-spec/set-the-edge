---
name: Anonymous upload hardening
description: Security bar for user file uploads (esp. anonymous ones) in this project — presigned PUT alone fails review.
---

Rule: for user uploads reachable by anonymous visitors, stream the bytes through the API server with an express.raw byte limit and magic-byte sniffing (PNG `89 50 4E 47...`, JPEG `FF D8 FF`); do not hand out bare presigned PUT URLs.

**Why:** Completion review rejected a presigned-URL flow three times: (1) serving private uploads from an unguessable-UUID public route is broken access control — serve via an authorized route (admin fetches with token → blob URL, since `<img>` can't send Authorization); (2) presigned PUTs can't enforce size/type, and post-hoc metadata checks read attacker-controlled fields; (3) abandoned uploads need a cleanup sweep (delete unreferenced objects older than 24h), and issuing an upload URL must use a separate rate-limit bucket from submission.

**How to apply:** Any future upload feature (avatars, attachments): API-streamed upload + sniffed content type on write, private ACL metadata, auth-gated serving proxy, orphan sweep. See feedback screenshot flow for the reference implementation.
