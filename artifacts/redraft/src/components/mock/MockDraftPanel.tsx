// In-site mock draft — quick settings, no saved league required. Builds a
// throwaway League and hands it to the app; the draft is archived (not
// saved to the League Library) when it ends.
import { useState } from "react";
import { Swords } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  defaultLeague,
  leagueFormSchema,
  leagueSizes,
  scoringOptions,
  type League,
  type ScoringOption,
} from "@/lib/league";

interface MockDraftPanelProps {
  onStart: (league: League) => void;
}

/** Starter slots implied by the default roster shape (+1 for superflex). */
function starterSlots(superflex: boolean): number {
  const d = defaultLeague;
  return (
    d.qbSlots +
    d.rbSlots +
    d.wrSlots +
    d.teSlots +
    d.flexSlots +
    d.kSlots +
    d.defSlots +
    (superflex ? 1 : 0)
  );
}

export function MockDraftPanel({ onStart }: MockDraftPanelProps) {
  const [size, setSize] = useState<number>(12);
  const [scoring, setScoring] = useState<ScoringOption>("Half PPR");
  const [superflex, setSuperflex] = useState(false);
  const [rounds, setRounds] = useState(15);

  const minRounds = starterSlots(superflex);

  const start = () => {
    const receptionPoints =
      scoring === "Full PPR" ? 1 : scoring === "Half PPR" ? 0.5 : 0;
    const league = leagueFormSchema.parse({
      ...defaultLeague,
      name: "Mock Draft",
      size,
      scoring,
      superflex,
      receptionPoints,
      benchSpots: Math.max(0, rounds - starterSlots(superflex)),
    });
    onStart(league);
  };

  return (
    <div
      className="w-full max-w-3xl rounded-xl border border-primary/30 bg-card p-6 space-y-4"
      data-testid="mock-draft-panel"
    >
      <div className="flex items-center gap-2">
        <Swords className="h-5 w-5 text-primary" />
        <h3 className="font-display text-lg font-bold">Start a Mock Draft</h3>
      </div>
      <p className="text-sm text-muted-foreground">
        Practice against simulated drafters — no league setup needed. The
        finished draft lands in your Draft Archive automatically.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <label className="space-y-1.5 text-sm">
          <span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Teams</span>
          <select
            className="w-full h-10 rounded-md border border-border bg-background px-2"
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            data-testid="mock-size"
          >
            {leagueSizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Scoring</span>
          <select
            className="w-full h-10 rounded-md border border-border bg-background px-2"
            value={scoring}
            onChange={(e) => setScoring(e.target.value as ScoringOption)}
            data-testid="mock-scoring"
          >
            {scoringOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Rounds</span>
          <input
            type="number"
            min={minRounds}
            max={25}
            className="w-full h-10 rounded-md border border-border bg-background px-2"
            value={rounds}
            onChange={(e) => setRounds(Number(e.target.value))}
            data-testid="mock-rounds"
          />
        </label>
        <label className="space-y-1.5 text-sm cursor-pointer">
          <span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Superflex</span>
          <span className="flex h-10 items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={superflex}
              onChange={(e) => setSuperflex(e.target.checked)}
              data-testid="mock-superflex"
            />
            <span>2nd QB slot</span>
          </span>
        </label>
      </div>

      <Button
        onClick={start}
        disabled={!Number.isFinite(rounds) || rounds < minRounds || rounds > 25}
        className="w-full h-12 font-display font-bold"
        data-testid="mock-start"
      >
        Set Up Mock Draft
      </Button>
      {(!Number.isFinite(rounds) || rounds < minRounds) && (
        <p className="text-xs text-destructive" data-testid="mock-rounds-error">
          At least {minRounds} rounds needed to fill the starting lineup.
        </p>
      )}
      {Number.isFinite(rounds) && rounds > 25 && (
        <p className="text-xs text-destructive" data-testid="mock-rounds-error">
          Mock drafts are capped at 25 rounds.
        </p>
      )}
    </div>
  );
}
