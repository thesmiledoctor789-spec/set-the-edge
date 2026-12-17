# Set the Edge suite: one-repo layout

Working name: **Set the Edge** (settheedge.net). This repo started as DraftIQu
and now also holds Did It Hit? and Sims (formerly Sunday Ledger). Phase 2 of the
migration plan put the three codebases side by side without changing how any of
them behaves. Shared data, one login, one look and one database come later.

The three original repos remain the source of git history and stay deployed
until cutover. Nothing in this branch changes a live site.

## Where things live

| Tool | Front end | Back end | Libraries |
| --- | --- | --- | --- |
| DraftIQu (draft tools, League Hub, Rankings) | `artifacts/main-menu`, `draft-assistant`, `redraft`, `record-predictor` | `artifacts/api-server` at `/api` | `lib/db`, `lib/api-*`, `lib/brand`, `lib/access` |
| Did It Hit? | `artifacts/did-it-hit` at `/did-it-hit/` | `artifacts/did-it-hit-api` at `/api/dih`, port 8090 | `lib/dih-db`, `lib/dih-api-*`, `lib/replit-auth-web` |
| Sims | `services/sims/artifacts/sunday-ledger-public` | Python in `services/sims/src`, public reader in `services/sims/artifacts/api-server` | `services/sims/lib/*` |

`services/sims` is Sunday Ledger's repo moved in whole, taken from its active
`core-rebuild` branch (the `main` branch there is an older build). Its internal layout is
unchanged so every relative path in the Python pipeline still resolves; only the
Node package names were prefixed (`@workspace/sims-*`). Read
`services/sims/SIMS-RULES.md` before touching it: the model code is not ported,
published picks and grades are append-only, and no schema push ever runs against its
database.

## Databases stay separate until cutover

Each tool keeps its own database for now. Two of them hold records that are
immutable by design, so nothing may attach to the wrong one by accident.

| Variable | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | DraftIQu only | Unchanged |
| `DIH_DATABASE_URL` | Did It Hit? API and `lib/dih-db` | Required. No fallback to `DATABASE_URL` |
| `SIMS_DATABASE_URL` | Sims, through `scripts/run-sims.sh` | The launcher maps it to the `DATABASE_URL` the Python code reads and refuses to start without it |

Run Sims commands through the launcher:

```bash
scripts/run-sims.sh python -m src.admin_server
scripts/run-sims.sh python -m pytest tests
```

## Where Sims runs for now

Sims stays on its existing Sunday Ledger deployment at sundayledger.net until
the season ends. The suite links to it from the shared navigation
(`SIMS_URL` in `lib/brand/src/suiteLinks.ts`) and opens it in a new tab.

The end state is Sims at `/sims` inside this deployment. Replit routes this
repo's apps by path, and Sims assumes it owns the top of a domain in about 45
places, so mounting it means editing its site, web server and admin. That is
planned for after cutover, when Sunday Ledger's code stops moving, and should
be made in the Sunday Ledger repo so the sync script still reproduces it.

## Keeping Sims current

Sunday Ledger is still developed in its own repo until cutover, so
`services/sims` is never edited by hand. To refresh it:

```bash
git -C /path/to/sunday-ledger fetch origin core-rebuild
scripts/sync-sims.sh /path/to/sunday-ledger
pnpm install && pnpm run typecheck
```

`services/sims/UPSTREAM` records which Sunday Ledger commit the copy came from.
Anything Sims needs changed for the suite goes in the sync script or outside
`services/sims`, never as a hand edit inside it.

## What changed in the imported code

Did It Hit?
- Package names prefixed; API mounted at `/api/dih` instead of `/api` (routes,
  generated client, cookie path, sign-in callback, share links).
- Site served under `/did-it-hit/`; manifest and icon links follow the base path.
- Reads `DIH_DATABASE_URL`.

Sims
- Package names prefixed. No Python changes.
- Push scripts removed from the unused scaffold package `services/sims/lib/db`.
- Replit service definitions parked as `.replit-artifact.pending`, because they
  claim `/`, `/api` and `/admin/`, which belong to DraftIQu in this repo.
- The original Replit config is kept as `services/sims/replit-config.original.toml`.

## Not done yet

- Sims is not registered as a Replit service in this repo. It needs a path
  prefix for its site, admin and admin API, Python 3.13 and its Nix packages in
  the root `.replit`, and its object storage bucket.
- Did It Hit? creator sign-in uses Replit login; its callback is now
  `/api/dih/callback`. It moves to the suite login in phase 4.
- Did It Hit? share pages still build links from `https://didithit.net`.
- No shared odds puller, shared tables, shared navigation or shared theme yet.

## Checks run on this branch

- `pnpm install`, then `pnpm run typecheck`: all 13 app packages pass.
- Did It Hit? API tests against a scratch database: 51 of 51 pass.
- Did It Hit? site and API production builds succeed.
- Sims public site and public reader build; reader tests 11 of 11 pass.
- Sims Python tests: 905 pass, 10 fail, 19 skipped, identical to the same run
  in the original Sunday Ledger repo in the same environment.

## Large files left behind

Two Git LFS files from the DraftIQu repo are not in this repo:
`artifacts/bbm-explorer/bbm_data.db` (268 MB) and
`attached_assets/bbm_data.csv_1774925002852.gz` (71 MB). Only the old Streamlit
experiment in `artifacts/bbm-explorer` reads them, and it is not part of the
product. They are still in the DraftIQu repo. Older commits in this repo's
history still point at them, so checking out a commit from before the merge
with Git LFS enabled will report them missing.

## Shared look

One palette and one logo across the suite: cream background, deep green text,
orange accent, and the slanted "SE" mark with the SetTheEdge wordmark.

- **Colors** live in `lib/brand/src/theme.css` (`--brand-*` tokens). Home, Best
  Ball, Redraft and Analysis all read them. Did It Hit? keeps its own
  stylesheet (`artifacts/did-it-hit/src/index.css`) with the same values; it
  now opens in light mode, and its dark-mode switch still works.
- **Older dark-page classes** (`bg-slate-900`, `text-amber-500`, pale `-400`
  tints) are re-aimed in one `@theme` block near the top of `theme.css` rather
  than rewritten file by file. New code should use `bg-card`,
  `text-muted-foreground`, `text-primary` and friends.
- **Logo** is `BrandLogo` / `BrandWordmark` in `lib/brand/src/BrandLogo.tsx`.
  `BrandPlayMark` in the same file is the X's and O's diagram.
- **Icons**: `python3 scripts/brand/build-icons.py` writes them into every
  app's `public/` folder and into `lib/brand/assets/se-mark.svg`. Browser tab
  icons are the SE mark on a transparent background (green on light tabs,
  cream on dark; orange in the PNG fallbacks). Home-screen icons are the X's
  and O's on solid green, because phones need an opaque icon. Re-run the
  script after changing either mark.
- **Sims** is not restyled here; it still runs from the Sunday Ledger repo.

## Generated graphics

Every downloadable graphic carries the app icon and the Set the Edge name.

- Suite graphics (luck report, rankings export, season predictor PNG, Did It
  Hit? social cards) draw the icon, wordmark and credit line from
  `lib/brand/src/canvas.ts`, and their colors from `GRAPHIC_PALETTE` in the
  same file (cream page, green bands, orange accent). The credit line is
  `BRAND_CREDIT` (`settheedge.app`).
- Sims graphics (recap, game, prop, TD cards, story video, broadcast replay)
  are changed in the Sunday Ledger repo and arrive here through
  `scripts/sync-sims.sh`. They still print `sundayledger.net`, because that is
  where Sims lives until it moves to `/sims`.

## Names, titles and domain

- Browser tabs read `Set The Edge`, or `Set The Edge - <Tool>` inside a tool
  (League Hub, Rankings, Best Ball, Redraft, Season Predictor, Did It Hit?,
  Sims).
- On-screen copy says "Set the Edge". "DraftIQu" remains only where it is an
  identifier: Stripe product names in `artifacts/api-server/src/lib/billing.ts`,
  browser storage keys, and internal variable names. Do not rename those
  without a data migration.
- The site address is `settheedge.app`: link previews, canonical links, share
  links, the API's allowed origins, and Did It Hit?'s `site_url`.

Not yet changed: the social preview images (`opengraph.jpg`, Did It Hit?'s
`og-image`) still show the old artwork.

## Shared football data (`/api/shared/nfl`)

One copy of the schedule, results, game lines and player identities for every
tool. Read-only and public; nothing under it calls a provider.

| Endpoint | Returns | Kept fresh by |
|---|---|---|
| `GET /api/shared/nfl/games?season=&seasonType=&week=` | Schedule and results (`nfl_games`) | `lib/sharedNfl/refresh.ts`: full pass twice a day, live weeks every 5 minutes, from ESPN's scoreboard |
| `GET /api/shared/nfl/lines?week=&season=&weekType=` | Moneyline, spread and total per book, plus the median | The existing weekly odds puller (`weekly_odds_lines`); still the only paid odds calls |
| `GET /api/shared/nfl/players/resolve?name=&team=` | The canonical player and every provider id known for them | The existing canonical player, alias and provider-id tables |

- Team codes are the 32 in `artifacts/api-server/src/lib/sharedNfl/teams.ts`;
  provider spellings (WAS, JAC, LA …) fold to them.
- `SHARED_NFL_SYNC=off` stops the schedule puller.
- Using it today: the season predictor (results). Next: Did It Hit? game
  matching and Sims, which still call The Odds API themselves, and Sims and
  Did It Hit? player ids, which are not in the provider-id table yet.
- `nfl_games` is created by the API itself at startup (additive, safe to repeat), because `drizzle-kit push` stops on unrelated differences in a database that already has data. No manual step. Old note, no longer needed: after pulling, run
  `pnpm --filter @workspace/db run push-force` in development. Publish
  migrates production.

## One sign-in

Did It Hit? accepts the suite's Clerk account as well as its original logins
(`artifacts/did-it-hit-api/src/lib/suite-auth.ts`):

- **Admin**: the suite account whose verified primary email equals
  `ADMIN_EMAIL`, the same rule as the main site's admin pages. The admin
  password still works.
- **Creators**: a suite account whose verified primary email is on the
  creator's allowlist. The Replit login still works.
- It fails closed: no Clerk keys, an outage or an unverified email reads as
  signed out. `DIH_SUITE_LOGIN=off` turns it off.
- Not yet done: retiring the password and Replit logins (cutover), and Sims
  admin, which stays on its own login until Sims moves in.

## League-aware values and trade grading

Market values come in as one list with no scoring split. The suite treats that
list as PPR values in a 12-team, one-quarterback league (the superflex list as
the same league with a superflex spot) and re-prices it from there.

- **Stat lines.** `artifacts/api-server/src/lib/sharedNfl/playerStats.ts` pulls
  season totals for skill players from ESPN once a day into
  `nfl_player_season_stats` (created at API start, like `nfl_games`). Players
  are matched to ours by name and position; a name shared by two players at one
  position is left unmatched. Fewer than 4 games is treated as no stat line.
- **The equation** (`lib/valuation/engine.ts`). Points per game under a
  scoring -> the replacement level at each position, found by filling every
  team's lineup (dedicated spots, flex, superflex, then a share of the bench)
  -> a player's edge over replacement. His value is multiplied by
  `(edge in this league + 3) / (edge in the market's league + 3)`, held between
  0.5 and 1.75. No position is moved as a block: a TE premium only helps tight
  ends who out-catch the replacement tight end.
- **Rankings.** Half-PPR and standard boards are the PPR board re-scored this
  way (`lib/valuation/rankingAdjust.ts`). PPR is the market list as is.
- **League trade calculator.** Redraft leagues use values re-priced for the
  league's scoring settings, size and starting lineup
  (`lib/valuation/leagueValues.ts`), starting from quotes without the old flat
  1.149 tight-end multiplier. Dynasty leagues are unchanged for now.
- **Completed trades.** `GET /api/leagues/:id/trade-reviews` grades each
  two-team trade by the points each received player scored in weeks he started
  for his new team, over the league's replacement at his position. Draft picks
  are listed but not graded.
- Players with no stat line move with the typical player at their position.
- The market value credit line must stay wherever these values are shown.

### Trade calculator and "My rankings"

- `/trade-calculator` (sign-in required) prices any trade for a league setup the
  user picks; `GET /api/trade-calculator/players` returns the values and
  `POST /api/trade-calculator/evaluate` gives the same verdict server-side.
- The Market / My rankings switch (`components/trade/ValuesSource.tsx`) is on
  both the standalone and the League Hub calculator. My rankings is premium and
  is enforced on the server (`rankingOrderFor`): the Nth player on the user's
  ranking set gets the Nth highest value; unranked players keep theirs.
- Main pages carry no method notes. The explanation lives in the FAQ. The
  market value credit line is the one exception and stays.
- `GET /api/shared/nfl/player-stats/status` shows how many stat lines are stored.
