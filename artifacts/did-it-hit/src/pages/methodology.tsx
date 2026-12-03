import { type ReactNode } from "react";
import { useGetConfig } from "@workspace/dih-api-client-react";
import { LeagueBadge } from "@/components/bits";

function Block({ n, title, children }: { n: string; title: string; children: ReactNode }) {
  return (
    <section className="rise grid gap-3 border-t py-8 md:grid-cols-[10rem_1fr]">
      <div>
        <div className="num text-xs font-bold text-primary">{n}</div>
        <h2 className="display mt-1 text-xl font-extrabold">{title}</h2>
      </div>
      <div className="space-y-3 text-sm leading-relaxed text-foreground/85">{children}</div>
    </section>
  );
}

function Formula({ children }: { children: ReactNode }) {
  return <pre className="num overflow-x-auto rounded-[5px] border bg-card p-3 text-xs leading-relaxed">{children}</pre>;
}

export default function Methodology() {
  const { data: config } = useGetConfig();
  return (
    <div className="mx-auto max-w-3xl">
      <div className="rise pb-6">
        <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">Methodology</div>
        <h1 className="display mt-2 text-4xl font-extrabold leading-[0.95] sm:text-6xl">
          How {config?.name ?? "the ledger"} <span className="font-serif font-normal italic text-primary">keeps score</span>
        </h1>
        <p className="mt-4 text-muted-foreground">Short version: one unit on every priced pick, with recorded market evidence, final-game grading and a public change history. Missing evidence is never invented.</p>
      </div>

      <Block n="01" title="What gets recorded">
        <p>Each pick is entered manually from a creator's public post: the time it was posted (UTC), the event, its start time, the market, the selection, any line, and the price.</p>
        <p>
          A price labeled <strong>manual</strong> is entered by an admin, is not independently verified, and is not eligible for units or ROI. A price labeled <strong>found</strong> comes from a cached Odds API response, with its bookmaker and snapshot time recorded. New picks posted within the last ten minutes use live odds captured on entry; older posts use historical snapshots at or before the requested time. A live capture is not proof of the exact price at the original post time.
        </p>
        <p>A source link and an optional HTTPS screenshot link are attached when available. Uploads are not supported yet.</p>
      </Block>

      <Block n="02" title="Flat 1 unit">
        <p>Every pick risks exactly 1 unit on the ledger regardless of what the creator said they bet. This makes records comparable across people who size wildly differently.</p>
        <Formula>{`American price  +150  ->  win pays 1.50u
American price  -110  ->  win pays 100/110 = 0.909u
Loss            ->  -1.00u
Push / Void     ->   0.00u, excluded from hit rate`}</Formula>
        <Formula>{`Units   = sum of profit over settled picks
Staked  = count of settled picks that were not void
ROI     = Units / Staked
Hit     = Wins / (Wins + Losses)`}</Formula>
      </Block>

      <Block n="03" title="Verified prices only">
        <p>Units and ROI are computed only from prices found in a recorded market snapshot. Manual prices are shown on the pick record for reference but are labeled unverified and never count toward units. Picks without a verified price still count toward win-loss record and hit rate.</p>
        <p>Found prices identify their bookmaker and historical snapshot. A later snapshot is flagged and is not proof of availability at the original post time. If the line moved, the pick is flagged as line-adjusted to market.</p>
      </Block>

      <Block n="04" title="Parlays">
        <p>A parlay is 2 to 20 legs posted together, and legs may cross leagues. Each leg carries its own league, season and regular/postseason tag. The parlay is graded from its legs:</p>
        <Formula>{`any leg pending      -> parlay remains pending
all settled, any loss -> parlay loses
otherwise, any win   -> wins at product of non-push/non-void legs
all void             -> parlay is void
only push/void       -> parlay is a push`}</Formula>
        <p>Once a parlay is recorded, its legs cannot be added or removed. Each leg is graded individually.</p>
        <p>Pushes and voids drop out of the combined price.</p>
      </Block>

      <Block n="05" title="Grading and edits">
        <p>NFL moneyline, spread, total and anytime-touchdown picks can settle automatically once nflverse final-game data is available. Anytime TD counts rushing, receiving, special-teams and fumble-recovery touchdowns, not passing touchdowns. No offense, defense or special-teams snaps in a final game means void, only after complete game coverage and the player's identity are established. Missing or conflicting data stays ungraded for review.</p>
        <p>Settlement runs daily at 9am America/Chicago and additionally Tuesday at 6am, with a manual Settle now control. Automatic grades that disagree with an original reference or manual grade are held for admin review, never silently substituted. Other leagues and unsupported markets require manual grading with a public reason.</p>
        <p>After an event starts, any edit, void or removal requires a public reason. Every change is written to the pick record's audit log with the old value, new value and time.</p>
        <p>Removed picks leave the leaderboard but their pick record stays public, marked as removed, with the reason shown.</p>
      </Block>

      <Block n="06" title="Season rules">
        <p>Tracking begins with the 2026 seasons. Picks from earlier seasons are rejected.</p>
        <p>Manually entered games use documented UTC calendar windows: NFL September–February; NBA October–June; NHL September–June; MLB March–November; WNBA May–November. Within overlapping regular/playoff months, the admin must confirm the season type. Imported NFL picks instead match the season, week and regular/postseason type from the nflverse schedule, using that week's roster rather than a current roster. Preseason, offseason and earlier seasons are excluded.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {(config?.leagues ?? []).map((l) => (
            <div key={l.code} className="flex items-center justify-between rounded-[5px] border bg-card px-3 py-2">
              <LeagueBadge league={l.code} />
              <span className="num text-xs">from {l.earliest_season} · {l.earliest_season_start_date}</span>
            </div>
          ))}
        </div>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>NBA and NHL seasons span two years and start with 2026-27. An NBA game in March 2026 belongs to 2025-26 and is excluded.</li>
          <li>NFL, MLB and WNBA seasons are named by their starting year. NFL playoff games in January and February 2027 belong to the 2026 season.</li>
          <li>Every pick and every parlay leg is tagged regular season or postseason.</li>
        </ul>
      </Block>

      <Block n="07" title="Imported picks and line lookups">
        <p>
          Some records arrive as a CSV of a creator's posted picks, currently NFL regular-season anytime-touchdown props for weeks 1 to 18. Each row keeps the creator's posting time and the importing administrator's original hand grade as a read-only reference. Later result corrections never change that reference.
        </p>
        <p>
          These picks are marked <strong>awaiting line verification</strong>. They carry no game, start time, price or profit, because none of those have been matched yet. An admin may grade one by hand so it counts toward win-loss, but it does not touch units, ROI or the trend line, and nothing is shown as zero in place of a missing price.
        </p>
        <p>
          Saving picks automatically queues matching and line verification. NFL matching uses nflverse weekly rosters and game-season metadata; other leagues use schedule season metadata before provider event matching. Fuzzy or ambiguous names require admin review. Picks posted after kickoff are excluded from the entire record. Entry batches have a 300-credit automatic ceiling, bounded by the saved opening cap; larger estimated batches or exhausted budgets pause for explicit approval. Cached requests are shared. Historical hourly retries are permitted only when the whole market is absent, never merely because one player is missing. Missing prices never enter units or ROI.
        </p>
      </Block>

      <Block n="08" title="Closing lines and remaining limits">
        <p>
          The closing scheduler checks every five minutes for games starting in the next ten minutes. One shared live snapshot serves a game's picks; missed kickoffs are backfilled historically at kickoff minus five minutes. The saved closing credit cap applies. CLV% = (entry decimal odds / closing decimal odds − 1) × 100; positive is a better entry price. Same-book comparisons are preferred and different books are disclosed. Missing closing prices show "Not available", never zero.
        </p>
        <p>
          Optional hourly line-movement tracking is off by default. Admin sees its estimated weekly credits before enabling it. It refreshes open picks only until kickoff and shows the current book, price and capture time. Both movement and CLV percentages use the formula above; movement from a different book is not a same-book comparison.
        </p>
        <p>
          Times are displayed in {config?.timezone ?? "America/Chicago"} by default. You can change the display zone from settings.
        </p>
      </Block>
    </div>
  );
}
