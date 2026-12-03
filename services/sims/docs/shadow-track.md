# Private Shadow: PBP Engine

This is prospectively collected research evidence, not official picks. It has
no public toggle. Public publication, leans, threads and post kits do not read
shadow state. Official lock formats and model parameters are unchanged.

## Start and lifecycle

- The next new Final stage records 10,000 raw, unanchored frozen-engine draws.
  No completed workflow jobs, existing picks or historical games are backfilled.
- A subsequent explicitly confirmed News stage records a separate observation.
  Every run and manual prop entry is append-only immediately. The database
  rejects new evidence after kickoff, including a run that finishes too late.
- Stage completion, official history and shadow insertion commit together.
  A failed shadow calculation fails the stage visibly; retrying cannot overwrite
  existing evidence. The new job must have started after track activation.
- The comparison defaults to First Final. The optional Latest Final or News
  view still counts each game only once and never rewrites the original.
- Publish applies the additive schema in `migrations/009_shadow_track.sql`.
  On production, the activation row can be initialized with DML by the next
  Final; no startup/build DDL or production migration workaround is used.

## Reference, markets and grading

The **Team Model** comparison row uses the exact retained Final/News forecast
and the same captured consensus as the engine. It is explicitly not a fabricated
official lock. The existing official record above it remains unchanged.

The **Blend** is the arithmetic average of engine and team margin, total and
home-win probability. Its cover/over distribution is the equal-weight mixture.
No team-model targets or actual scores enter the raw engine.

ATS and total sides follow projected points versus the captured consensus.
Moneyline picks compare engine/model probability to median same-book de-vigged
market probabilities. Prices use an actual captured quote at the lower-median
implied probability, avoiding invalid American prices when signs differ.
Missing moneylines are unavailable, not invented.
Recorded spread/total prices default to -110 only if missing; this is tagged.
Every settled wager risks one unit, pushes return zero; ROI is units divided by
settled wagers including pushes. Straight-up winner accuracy is separate.

CLV uses the last **observed pre-kickoff** consensus: points toward the selected
spread/total side; moneyline uses de-vigged probability points. It stays missing
before kickoff or without captured evidence. These are observed closes, not
claims of a true market close. Data sources and actual timestamps are retained.

## Manual props

Game → Simulation → **Private Shadow Props** accepts roster-validated player,
stat, line, paired American prices and book. Entry time is server-recorded,
not editable. A Final/News shadow simulation must already exist.

Existing raw player draws supply yards, receptions, carries, targets and
completions. Shadow-only outcome-neutral counters capture passing, rushing
and receiving touchdowns. Anytime TD is at least one rushing or receiving TD
(line 0.5), not passing TDs. Existing official allocations are observed privately
to supply the same stat comparisons, with no new RNG calls or normal-output
changes. Unsupported player/stat combinations remain explicitly unavailable.
Props retain the chosen Final/News distribution rather than silently re-simming.

Prop edges compare conditional non-push probabilities to paired de-vigged
prices. Stored win/push probabilities remain unconditional; calibration
excludes pushes and uses conditional probabilities. Missing nflverse rows
stay pending, never zero-filled. Score refresh separately updates private
nflverse player actuals for games with shadow props; failures leave official
scores/grades intact and expose an admin warning.

## Scheduled API props

With `MARKET_PLAYER_PROPS_ENABLED=true`, Final and game-day stages request
passing yards, rushing yards, receiving yards, receptions and anytime TD.
Initial, News and kit jobs never automatically request player props. An extra
per-game **Pull props now** request requires confirmation of its credit estimate
and uses the same quota guard and private capture path. Five markets × one US
region costs up to **5 credits per game per pull**, or **10 per game across
Final and game-day**, excluding the existing team-market requests. Actual
charges come from the provider's `x-requests-last` header.

The shared market advisory lock, fresh quota check and reserve remain active;
the reserve must also cover the estimated request cost. A stage's team-line
request and per-event prop request may run in the same batch. Repeated prop
requests for that event within five minutes are refused.

Each successful pull stores the book quotes, a consensus paired quote at the
lower-median implied Over probability, and best available prices at each exact
line. Consensus retains its contributing books and representative book; best
prices retain separate Over and Under books. Quotes with different lines are
not blended. Server entry time and provider quote time are distinct.

Private comparisons use the retained Final/News engine and official player
distributions, not a new simulation on game-day. Rows are marked **API**.
Anytime TD Yes/No maps to Over/Under 0.5. If only Yes is offered, the Under
price stays missing and the offered side is compared with break-even probability,
explicitly **not de-vigged**. A missing opposite side is never invented.

Manual entries override API evidence for the same game/player/stat/book, even
if a later API pull arrives. The evidence itself remains immutable; effective
rows are selected on read. Only the latest API quote for a key is graded when
there is no manual override. Without a prospective Final/News run, quotes do not
create or backfill a shadow run.

## Freeze and checksums

Frozen parameter/model SHA-256 is unchanged:
`0e2c333df3261989a249730a1bf538878010f6c56b1a6bdb24af74e244af1e10`.

The user approved shadow-only outcome-neutral touchdown capture. New core code
SHA-256:
`a0faf4ead41124e10f6fb4735480063aa5aaafff1550510bc57ffc10e38b1520`.

The original freeze manifest stays immutable. This specific code checksum is an
explicit observational exception alongside the prior trace-only exception.
Normal simulations, replays and kits do not enable touchdown capture.
Run `python scripts/verify_shadow_capture.py` to compare capture off/on on a
10,000-draw LV @ SF technical sample. This benchmark never writes picks.

## Verification boundaries

- Regression tests assert identical scores, all team statistics, existing player
  arrays and summaries with capture off/on, and touchdown conservation.
- Database tests run inside rolled-back development transactions. They verify
  immutable rows, past-kickoff rejection, no historical-start inserts and public
  reader permission denial. These isolated tests create no real Final or pick.
- Streamlit tests exercise the private prop form and record tables using mocks.
- Production verification of the new tables requires publishing the schema/code;
  development tests must not be presented as production deployment evidence.
