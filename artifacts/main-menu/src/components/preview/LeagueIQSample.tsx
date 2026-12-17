import { ArrowDown, ArrowUp, Minus } from "lucide-react";

/**
 * Illustrative League Hub sample for signed-out visitors.
 *
 * Every team and number here is invented for demonstration and is labelled
 * as a sample in the UI. No real league or provider data is shown.
 */
const SAMPLE_TEAMS = [
  { rank: 1, name: "Touchdown Syndicate", record: "8-2", score: 91.4, move: 1 },
  { rank: 2, name: "Waiver Wire Wizards", record: "7-3", score: 88.9, move: -1 },
  { rank: 3, name: "Bye Week Bandits", record: "7-3", score: 84.2, move: 2 },
  { rank: 4, name: "Red Zone Rebels", record: "6-4", score: 79.6, move: 0 },
  { rank: 5, name: "Fourth & Long", record: "5-5", score: 73.1, move: -2 },
  { rank: 6, name: "The Flex Spot", record: "4-6", score: 66.8, move: 0 },
] as const;

const SAMPLE_MATCHUP = [
  { name: "Touchdown Syndicate", score: 124.6, won: true },
  { name: "Bye Week Bandits", score: 117.9, won: false },
];

const SAMPLE_ACTIVITY = [
  "Trade: Red Zone Rebels and The Flex Spot swapped a WR for an RB, with current values on both sides.",
  "Waivers: Fourth & Long won the week's top claim.",
  "Standings: Bye Week Bandits moved up two spots after Week 10.",
];

function Movement({ move }: { move: number }) {
  if (move > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-400">
        <ArrowUp className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">Up </span>{move}
      </span>
    );
  }
  if (move < 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-red-400">
        <ArrowDown className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">Down </span>{Math.abs(move)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center text-xs text-muted-foreground">
      <Minus className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">No change</span>
    </span>
  );
}

export function LeagueIQSample() {
  return (
    <section
      className="mx-auto w-full max-w-5xl px-4 pb-16"
      aria-label="League Hub sample"
      data-testid="league-iq-sample"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-bold">What League Hub looks like</h2>
        <span className="rounded-full border border-border/60 bg-secondary/40 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Sample league · illustrative data
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="rounded-2xl border border-border/50 bg-card/40 lg:col-span-3">
          <div className="border-b border-border/40 px-4 py-3">
            <h3 className="font-display font-bold">Power Rankings</h3>
            <p className="text-xs text-muted-foreground">Where every team stands, with week-over-week movement.</p>
          </div>
          <ol>
            {SAMPLE_TEAMS.map((team) => (
              <li key={team.rank} className="flex items-center gap-3 border-b border-border/30 px-4 py-2.5 last:border-0">
                <span className="w-5 shrink-0 text-right font-mono text-sm tabular-nums text-muted-foreground">{team.rank}</span>
                <span className="w-8 shrink-0"><Movement move={team.move} /></span>
                <span className="min-w-0 flex-1 truncate font-medium">{team.name}</span>
                <span className="w-10 shrink-0 text-xs text-muted-foreground">{team.record}</span>
                <span className="hidden h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-secondary sm:block" aria-hidden="true">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${team.score}%` }} />
                </span>
                <span className="w-10 shrink-0 text-right font-mono text-sm tabular-nums">{team.score.toFixed(1)}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-2">
          <div className="rounded-2xl border border-border/50 bg-card/40 p-4">
            <h3 className="font-display font-bold">Matchups</h3>
            <p className="text-xs text-muted-foreground">Week 10 · final, with full lineups one click away.</p>
            <div className="mt-3 space-y-2">
              {SAMPLE_MATCHUP.map((side) => (
                <div key={side.name} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-medium">{side.name}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    {side.won ? (
                      <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-bold text-primary-foreground" title="Winner">W</span>
                    ) : null}
                    <span className="font-mono text-base font-bold tabular-nums">{side.score.toFixed(1)}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-border/50 bg-card/40 p-4">
            <h3 className="font-display font-bold">League activity</h3>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              {SAMPLE_ACTIVITY.map((item) => (
                <li key={item} className="flex gap-2">
                  <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-primary/30 bg-primary/5 p-5 text-center">
        <p className="text-sm text-foreground">
          Connect your own league to see this for your real teams. Power Rankings, Matchups,
          Rosters, Trades and Waivers are free.
        </p>
        <a
          href="/sign-up?redirect_url=%2Fleagues%2Fadd"
          className="mt-3 inline-flex rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
        >
          Connect your league free
        </a>
      </div>
    </section>
  );
}
