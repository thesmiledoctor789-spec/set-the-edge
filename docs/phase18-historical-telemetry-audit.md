# Phase 18 — Gate 5: historical telemetry audit

## Finding

**No confirmed production bearer-credential retention was found in the database surfaces or available production log samples examined. No destructive production purge is justified by these results.**

Development does retain **63 analytics landing-page records containing truncated, credential-shaped Clerk handshake material**, plus an opaque Clerk browser parameter. An authorized parent-agent inspection also found **5 credential-shaped Clerk handshake JWT occurrences in one saved development API log capture**. This is distinct from harmless test labels. It is not evidence of a production leak or proof of a currently usable credential.

This is a bounded database/source audit with parent-supplied aggregate log evidence, **not certification that all historical logs, browser profiles, provider systems, or backups are clean**. Those limitations must remain visible in the release decision. Gate 5 identifies **no confirmed production-credential release blocker**.

## Scope and handling

- Reviewed the Phase 18 Gate 5 brief and `docs/phase17-auth-url-redaction.md`.
- Queried both managed development and production databases using `executeSql`; production queries used its read-only production-replica mode. All statements were SELECTs.
- Database results contained only schema/key names, aggregate counts, structural classifications, and month-level date ranges. No row contents, identifiers, URLs, token values, emails, or other PII were exported.
- No secret environment values were read. No users, memberships, analytics, feedback, deployments, or settings were modified. No data was deleted. The only authored artifact is this sanitized report.
- Counts are point-in-time observations during this audit, not a transactionally frozen snapshot; normal application activity can subsequently change them.
- Deployment metadata confirmed an existing **public autoscale deployment with a successful current build**. The parent agent confirmed that this is an older deployed build and **Phase 17 has not yet been published**.
- Local and hosted-log findings below are aggregate evidence supplied by the parent agent after its authorized inspection. This subagent did not perform additional log scans or read raw log values.

## Storage inventory

| Surface | Storage and exposure | Retention / repair |
|---|---|---|
| Analytics | PostgreSQL `public.analytics_events`, in both development and production. `recordAnalyticsEvent` also emits structured application log records. Admin analytics routes require authentication and admin authorization in current source. | No analytics TTL or scheduled historical purge was found in the audited application source. Targeted column/JSON sanitation is technically possible with separately authorized write access. |
| Feedback page context | PostgreSQL `public.feedback.page`. Browser-generated page context is pathname-only; current server code also sanitizes incoming page values. Admin feedback reads are authenticated/admin-only in current source. | No general feedback TTL was found. Selective page-context repair is possible without deleting messages or accounts. |
| Feedback user content | `message`, `reply_message`, and screenshot references are separate from automatic page telemetry. Intentional user text is not automatically scrubbed by Phase 17. Screenshot objects use private ACLs and an admin read path in current source. | An orphan-upload cleanup exists for unreferenced objects older than 24 hours, running every six hours. It is not retention enforcement for attached feedback or database rows. |
| Browser attribution | Same-origin localStorage key `draftiqu.attribution.v1`; first/last touches contain attribution fields, landing page and timestamps. Development and production origins have separate browser storage. | No attribution TTL. Phase 17 sanitizes on read/write and repairs this key when a browser next runs the updated application. Dormant/offline profiles cannot be centrally enumerated or retroactively cleared from the server. |
| Analytics browser identifiers | `draftiqu.visitor.v1` and `draftiqu.converted.v1` in localStorage; `draftiqu.session.v1` and `draftiqu.session.lastActive.v1` in sessionStorage. | Analytics session inactivity rollover is 30 minutes. These identifiers are not authentication bearer credentials and must not be indiscriminately purged. |
| Local runtime logs | The parent scanned all ten current saved files under `/tmp/logs` in memory. One development API capture contained five credential-shaped Clerk handshake JWT occurrences; the other nine files had no such findings. Separate historical build/test log files also exist under `/tmp` and are not covered by that ten-file scan. | Targeted owner-authorized scrubbing of the affected API capture is recommended. No log content was printed and no files were changed or deleted. |
| Hosted runtime/proxy/provider logs and backups | The parent inspected the available filtered production runtime sample and a saved production log capture; neither yielded the audited credential candidates. Platform/provider-controlled storage may contain additional unreturned history, exports or backups. | Full retention and selective removal require owner/platform verification. No log purge, provider change, or backup operation was performed. |

Application database clients use the `DATABASE_URL` configuration name. No alternate analytics backend was found in the reviewed paths; Phase 17 likewise found no configured external analytics/error SDK. This subagent did not inspect the environment value or deployed connection target. The parent completed the live database source/catalog cross-check, confirming the inspected managed production database as the relevant live store.

### Database columns inventoried

Both environments have the same inspected column inventory:

- `analytics_events`: `id`, `event`, `clerk_user_id`, `props`, `created_at`, `anonymous_visitor_id`, `session_id`, `source`, `medium`, `campaign`, `content`, `term`, `landing_page`, `tool`, `account_state`, `referrer_host`.
- `feedback`: `id`, `clerk_user_id`, `email`, `message`, `submitted_at`, `rating`, `category`, `page`, `browser`, `app_version`, `screenshot_url`, `reviewed`, `reply_message`, `replied_at`.

The primary historical query-bearing analytics columns are `landing_page` and `props`. Attribution strings and other analytics fields were included in the aggregate pattern scan, rather than assuming credentials could only occur in those two columns. Feedback inspection covered page, message, reply, browser and screenshot-reference text without exposing any of it.

## Aggregate database evidence

| Observation | Development | Production |
|---|---:|---:|
| Analytics rows | 1,624 | 28,077 |
| Analytics date range, month granularity | 2026-08–2026-09 | 2026-08–2026-09 |
| Analytics rows with a query marker in landing page | 129 | 7,504 |
| Analytics rows with a query marker in props | 15 | 2,121 |
| Analytics rows requiring percent-decoding inspection | 5 | 860 |
| Analytics rows containing Clerk-prefixed parameter names | 63 | 0 |
| Analytics rows containing redirect-context names | 9 | 860 |
| Complete JWT-shaped strings matched | 0 | 0 |
| Nonempty common credential query values matched, excluding separately examined Clerk parameters | 0 | 0 |
| Credential-valued JSON fields matched by the audited key patterns | 0 | 0 |
| Bearer-shaped or tested provider-secret-prefix values matched | 0 | 0 |
| Feedback rows | 0 | 36 |
| Feedback date range, month granularity | — | 2026-05–2026-09 |
| Feedback pages containing query markers | 0 | 0 |

These are row counts within each category, not mutually exclusive populations. Do not add landing-page and props counts to infer unique affected records.

### Production: ordinary navigation versus credentials

- The **860** encoded/redirect-context analytics rows contain redirect parameter context, not a confirmed credential. After decoding, the query-key inventory included `redirect_url`, `sign_in_fallback_redirect_url`, and `sign_up_fallback_redirect_url`. Their respective distinct-row counts were **731**, **99**, and **141**, with overlap.
- **7,481** rows contain a `d` query value with UUID structure. Source inspection of `artifacts/draft-assistant/src/App.tsx` establishes that `d` is a generated draft identifier, not an authentication token.
- **2** rows contain `createdSessionId` in query context with Clerk session-identifier structure. A session identifier is authentication-related metadata, **not itself a bearer JWT or proof that authentication can be replayed**. Treat it as privacy-minimization context; do not label it a confirmed retained credential. Session revocation or mass analytics deletion is not warranted solely by this name/shape.
- Other observed ordinary query keys were `billing`, `ref`, `fbclid` and `scrlybrkr`. Key presence alone was not classified as credential exposure.
- **5** analytics rows matched password-related vocabulary but did not match a password query/JSON value. **1** feedback message matched authorization-related vocabulary but did not match a bearer/credential-value pattern. These broad keyword hits do not establish secret retention.
- Production feedback contains **23** populated page fields and **2** screenshot references. **10** feedback rows contain question-mark punctuation somewhere in the scanned text; this is not evidence of a credential-bearing URL. No feedback page contains a query marker. Screenshot image contents were not inspected.
- No Clerk-prefixed handshake/ticket/JWT query values, complete JWT-shaped values, nonempty authorization-code query values, audited token/nonce/ticket forms, bearer strings or URL-userinfo shapes were found in the inspected production database fields.

### Development: genuine credential-shaped material versus fixtures

- **63** records contain both `__clerk_handshake` and `__clerk_db_jwt` in `landing_page`; **0** contain these handshake copies in `props`.
- All **63** landing pages are at the **512-character ingestion cap**. Their handshake values have a JSON-base64 prefix and at least two token segments; headers decode structurally to include `alg`, `typ`, and `kid`. There are **4 distinct retained handshake prefixes**. No complete JWT matched, consistent with truncation.
- The accompanying `__clerk_db_jwt` parameter has **22 distinct opaque values**, not JWT-shaped values. Its name does not by itself make each value a bearer JWT.
- These retained handshake prefixes are **credential-shaped historical authentication material**, not the isolated Phase 17 test label. They should be minimized in development with owner-authorized targeted remediation. This audit did not replay them, validate signatures, expose claims, or establish present validity.
- Separately, **1** analytics record contained a recognizable Phase 17 test label/query key. That label did not match a credential-value shape. It is **not** a production credential-retention finding and is not a release blocker.
- The observed historical Clerk-bearing records span **2026-08–2026-09**. Broad date ranges and counts were retained instead of record identifiers or exact authentication timestamps.

## Parent-supplied aggregate log evidence

The parent completed the authorized log inspection in memory, with percent-decoding for up to three rounds and no raw values printed:

| Inspected surface | Coverage | Result |
|---|---|---|
| Current saved local logs | All **10** current `/tmp/logs/*.log` files | One development API capture contained **5** `__clerk_handshake=` credential-shaped JWT occurrences. The other **9** files had zero candidates. |
| Saved production log capture | **106,042 bytes**, included in the local-file inspection | **0** JWT-shaped, Clerk-handshake or opaque authentication-query candidates. |
| Available hosted production runtime logs | `fetchDeploymentLogs` filter `(__clerk\|landingPage\|analytics_event\|[?&](code\|token\|state)=)`; **100 returned lines / 26,120 characters** | **0** decoded JWT-shaped, Clerk-handshake or opaque credential-query candidates. |

Log occurrence counts are not distinct-credential counts and are not additive with database records; overlap was not established. No validity, expiry, signature or replay checks were performed. No logs were deleted or changed. The hosted result is **only the available returned filtered sample**, not full historical production log retention. Unreturned history, provider/proxy logs and backups remain unverified.

## Detection method and confidence

Queries scanned analytics records internally and returned only aggregate results. Percent-encoded ASCII URL syntax and key names were decoded inside SELECT CTEs for up to three passes; after those passes, **0** inspected records retained percent-hex sequences. Literal and decoded query syntax, nested URL text, JSON credential fields, JWT-like segments, Clerk names, bearer/provider-secret shapes, common OAuth codes/tokens, extended session/JWT/SAML/CSRF names, URL userinfo and escaped-delimiter indicators were checked. The escaped-delimiter checks returned **0** matches.

Interpretation used parameter role and source code, not simply a substring such as “token,” “authorization,” or a test label. JWT-prefix classification was added because a complete-JWT regex alone would miss the truncated development handshake material.

**Confidence:** high for the reported database counts and recognizable URL/credential shapes in the queried managed databases; parent-supplied log counts describe the stated saved files and returned sample only. Confidence is moderate for concluding that no recognizable production credential values were present in the inspected text, not for all retained production history. Regex inspection cannot establish that every arbitrary opaque string is harmless, detect every proprietary encoding, or validate credential usability. This is not a full arbitrary-secret/PII detector.

**Not verified here:**

- Unreturned historical production runtime logs and historical local files outside the ten current saved log files. This subagent did not independently repeat the parent's authorized scan.
- Other hosting/proxy/CDN/Clerk/email-provider logs, external exports, historical deployment revisions, and database/provider backups.
- Actual persisted attribution in every browser profile. Current repair behavior was verified in source; Phase 17's browser result is prior evidence, not a census.
- Screenshot image content or credential signature/expiry validity. Parent verification establishes that the live build remains older and Phase 17 is unpublished; it is not evidence that production already has the sanitizer.

No unexamined surface is being reported as clean, and lack of log evidence is not converted into either a leak finding or a false pass.

## Recommended disposition

### Confirmed production-credential blockers

**None identified by this audit.** Do not purge production analytics merely because ordinary redirects, draft IDs, session identifiers or test labels exist.

### Owner verification / targeted remediation

1. The parent has confirmed the live database source/catalog and older deployed build. Ensure the intended release includes Phase 17's preventive sanitizer; it is not yet published. Nothing was deployed here.
2. The authorized current-local-log and available-production-sample inspections are complete; no repeat scan is required for those surfaces. Owner verification of platform log/backup retention and access, and any unreturned historical coverage, remains separate. Do not dump records or create sensitive evidence copies.
3. For development's 63 credential-shaped landing pages **and the affected local API capture family under `/tmp/logs`**, obtain authorization for narrowly scoped sanitation of the affected URL/token copies, preserving useful analytics and diagnostics. Prefer deterministic application-sanitizer semantics with before/after aggregate checks over deleting whole rows or log files. No existing development data was changed, and no cleanup was performed or scripted in this audit.
4. If a later inspection confirms production-retained credentials, identify the exact storage and aggregate scope, assess whether any retained value remains usable, and request explicit authorization for selective sanitation/deletion and any warranted provider-side revocation. Include log exports/backups in the owner-approved retention plan; avoid generating a new sensitive backup just for this audit.
5. Consider minimizing historical `createdSessionId` query metadata as a privacy follow-up, separate from credential incident handling. Any future prevention refinement belongs in the shared sanitizer, not an independent audit-only filter.

### Non-blocking retention work

Document owners and retention periods for analytics, feedback, runtime logs, browser attribution and backups. Browser repair can occur only as updated clients revisit; targeted attribution-key clearing is technically possible with user/owner consent, but clearing all browser storage would unnecessarily disrupt unrelated state. No broad purge, account changes, or new infrastructure is recommended.