// Player Comparison — two players side by side, advantages highlighted.
// Pure presentation over existing Player Value / Forecast / Decision data.
import { useMemo, useState } from "react";
import type { Draft, Player } from "@/lib/draft/models";
import type { PlayerValue } from "@/lib/values/playerValueService";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import type { Forecast } from "@/lib/forecast/forecastModels";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";
import { factorLabel } from "@/lib/room/presentation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const pct = (x: number) => `${Math.round(x * 100)}%`;

interface ComparePlayersDialogProps {
  draft: Draft;
  /** First player, chosen from the detail panel. */
  playerAId: string | null;
  values: Map<string, PlayerValue>;
  evaluations: ReadonlyMap<string, DecisionEvaluation>;
  topEvaluation: DecisionEvaluation | undefined;
  forecast: Forecast | null;
  profile: UserDraftProfile;
  onClose: () => void;
}

export function ComparePlayersDialog({
  draft,
  playerAId,
  values,
  evaluations,
  topEvaluation,
  forecast,
  profile,
  onClose,
}: ComparePlayersDialogProps) {
  // Default opponent: the current recommendation (or the best-ADP other player).
  const defaultB =
    topEvaluation && topEvaluation.playerId !== playerAId
      ? topEvaluation.playerId
      : (draft.availablePlayers.find((p) => p.playerId !== playerAId)
          ?.playerId ?? null);
  const [playerBId, setPlayerBId] = useState<string | null>(null);
  const effectiveB = playerBId ?? defaultB;

  const byId = useMemo(
    () => new Map(draft.availablePlayers.map((p) => [p.playerId, p])),
    [draft.availablePlayers],
  );
  const forecastById = useMemo(
    () => new Map((forecast?.players ?? []).map((p) => [p.playerId, p])),
    [forecast],
  );

  const a = playerAId ? byId.get(playerAId) : undefined;
  const b = effectiveB ? byId.get(effectiveB) : undefined;
  if (!playerAId) return null;

  const candidates = [...draft.availablePlayers]
    .sort((x, y) => x.adp - y.adp)
    .slice(0, 60)
    .filter((p) => p.playerId !== playerAId);

  const rows =
    a && b
      ? buildRows(a, b, values, evaluations, forecastById, profile)
      : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className="max-w-2xl max-h-[85vh] overflow-y-auto custom-scrollbar"
        data-testid="compare-dialog"
      >
        <DialogHeader>
          <DialogTitle className="font-display">Compare Players</DialogTitle>
        </DialogHeader>
        {a && (
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <PlayerHead player={a} />
            <span className="text-xs font-bold text-muted-foreground">vs</span>
            <Select
              value={effectiveB ?? undefined}
              onValueChange={setPlayerBId}
            >
              <SelectTrigger data-testid="compare-select-b">
                <SelectValue placeholder="Pick a player" />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((p) => (
                  <SelectItem key={p.playerId} value={p.playerId}>
                    {p.name} ({p.position})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {a && b && (
          <>
            <table className="w-full text-sm" data-testid="compare-table">
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className="border-t border-border/40">
                    <td
                      className={`py-2 pr-2 font-mono font-bold text-right w-[30%] ${
                        row.winner === "a" ? "text-success" : ""
                      }`}
                      data-testid={`compare-a-${row.key}`}
                    >
                      {row.a}
                      {row.winner === "a" && " ◂"}
                    </td>
                    <td className="py-2 text-center text-xs text-muted-foreground font-bold uppercase tracking-wide w-[40%]">
                      {row.label}
                    </td>
                    <td
                      className={`py-2 pl-2 font-mono font-bold w-[30%] ${
                        row.winner === "b" ? "text-success" : ""
                      }`}
                      data-testid={`compare-b-${row.key}`}
                    >
                      {row.winner === "b" && "▸ "}
                      {row.b}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="grid grid-cols-2 gap-4 pt-1 border-t border-border/40">
              <Reasons evaluation={evaluations.get(a.playerId)} name={a.name} />
              <Reasons evaluation={evaluations.get(b.playerId)} name={b.name} />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface CompareRow {
  key: string;
  label: string;
  a: string;
  b: string;
  winner: "a" | "b" | null;
}

function buildRows(
  a: Player,
  b: Player,
  values: Map<string, PlayerValue>,
  evaluations: ReadonlyMap<string, DecisionEvaluation>,
  forecastById: Map<string, { chanceAvailable: number }>,
  profile: UserDraftProfile,
): CompareRow[] {
  const row = (
    key: string,
    label: string,
    va: number | undefined,
    vb: number | undefined,
    fmt: (x: number) => string,
    higherBetter: boolean,
  ): CompareRow => {
    const winner =
      va !== undefined && vb !== undefined && va !== vb
        ? (va > vb) === higherBetter
          ? "a"
          : "b"
        : null;
    return {
      key,
      label,
      a: va !== undefined ? fmt(va) : "-",
      b: vb !== undefined ? fmt(vb) : "-",
      winner,
    };
  };
  const ev = (p: Player) => evaluations.get(p.playerId);
  const fc = (p: Player) =>
    forecastById.get(p.playerId)?.chanceAvailable ??
    ev(p)?.inputs.chanceAvailable;
  const pref = (p: Player) => profile.players[p.playerId];
  return [
    row(
      "projection", "Projection",
      values.get(a.playerId)?.fantasyPoints,
      values.get(b.playerId)?.fantasyPoints,
      (x) => `${x.toFixed(1)} pts`, true,
    ),
    row("adp", "Market ADP", a.adp, b.adp, (x) => x.toFixed(1), false),
    row(
      "availability", "Available Next Pick",
      fc(a), fc(b), pct, true,
    ),
    row(
      "rank", "Your Rank",
      pref(a)?.rankOverride, pref(b)?.rankOverride,
      (x) => `#${x}`, false,
    ),
    row(
      "tier", "Tier",
      pref(a)?.tier, pref(b)?.tier,
      (x) => `Tier ${x}`, false,
    ),
    row(
      "score", "Recommendation Score",
      ev(a)?.overallScore, ev(b)?.overallScore,
      (x) => x.toFixed(2), true,
    ),
  ];
}

function PlayerHead({ player }: { player: Player }) {
  return (
    <div>
      <span className="font-display font-extrabold">{player.name}</span>
      <span
        className={`ml-2 text-xs font-bold uppercase text-pos-${player.position.toLowerCase()}`}
      >
        {player.position}
      </span>
      <div className="text-xs text-muted-foreground">{player.nflTeam}</div>
    </div>
  );
}

function Reasons({
  evaluation,
  name,
}: {
  evaluation: DecisionEvaluation | undefined;
  name: string;
}) {
  if (!evaluation)
    return (
      <p className="text-xs text-muted-foreground">
        Analysis for {name} appears when you're on the clock.
      </p>
    );
  return (
    <div>
      <p className="text-xs font-bold text-muted-foreground mb-1">
        Why {name.split(" ").slice(-1)[0]}?
      </p>
      <ul className="space-y-0.5 text-xs">
        {evaluation.explanation.topPositiveFactors.slice(0, 3).map((f) => (
          <li key={f.component} className="flex gap-1.5">
            <span className="text-success">✓</span>
            <span>{factorLabel(f)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
