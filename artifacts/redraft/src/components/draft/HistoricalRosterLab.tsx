import { useMemo, useState } from "react";
import { ArrowRightLeft, RotateCcw, TrendingUp } from "lucide-react";
import type { Draft, Player, Team } from "@/lib/draft/models";
import { optimalLineupPoints } from "@/lib/analysis/draftGrade";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface ScenarioState {
  teams: Team[];
  availablePlayers: Player[];
  moves: Array<{
    outName: string;
    inName: string;
    sourceLabel: string;
  }>;
}

interface TeamMetric {
  id: string;
  name: string;
  points: number;
  rank: number;
  isUserTeam: boolean;
}

function lineupMetrics(teams: Team[], draft: Draft): TeamMetric[] {
  const ranked = teams
    .map((team) => ({
      id: team.id,
      name: team.name,
      points: optimalLineupPoints(team.roster, draft.leagueSettings),
      isUserTeam: team.isUserTeam,
    }))
    .sort((a, b) => b.points - a.points);
  return ranked.map((team, index) => ({ ...team, rank: index + 1 }));
}

function playerPoints(player: Player, draft: Draft): number {
  return calculateFantasyPoints(
    player.activeProjection.stats,
    draft.leagueSettings,
    player.position,
  );
}

export function HistoricalRosterLab({ draft }: { draft: Draft }) {
  const [scenario, setScenario] = useState<ScenarioState>(() => ({
    teams: draft.teams,
    availablePlayers: draft.availablePlayers,
    moves: [],
  }));
  const [outgoingId, setOutgoingId] = useState("");
  const [incomingId, setIncomingId] = useState("");

  const originalUser = draft.teams.find((team) => team.isUserTeam);
  const scenarioUser = scenario.teams.find((team) => team.isUserTeam);

  const originalMetrics = useMemo(
    () => lineupMetrics(draft.teams, draft),
    [draft],
  );
  const scenarioMetrics = useMemo(
    () => lineupMetrics(scenario.teams, draft),
    [draft, scenario.teams],
  );

  const outgoingOptions = useMemo(
    () =>
      [...(scenarioUser?.roster ?? [])].sort(
        (a, b) => playerPoints(a, draft) - playerPoints(b, draft),
      ),
    [draft, scenarioUser?.roster],
  );

  const incomingOptions = useMemo(() => {
    const candidates = [
      ...scenario.availablePlayers.map((player) => ({
        player,
        sourceTeamId: null as string | null,
        sourceLabel: "Free agent",
      })),
      ...scenario.teams
        .filter((team) => !team.isUserTeam)
        .flatMap((team) =>
          team.roster.map((player) => ({
            player,
            sourceTeamId: team.id,
            sourceLabel: team.name,
          })),
        ),
    ];
    return candidates.sort(
      (a, b) => playerPoints(b.player, draft) - playerPoints(a.player, draft),
    );
  }, [draft, scenario.availablePlayers, scenario.teams]);

  const selectedIncoming = incomingOptions.find(
    ({ player }) => player.playerId === incomingId,
  );
  const selectedOutgoing = outgoingOptions.find(
    (player) => player.playerId === outgoingId,
  );

  const applyMove = () => {
    if (!scenarioUser || !selectedOutgoing || !selectedIncoming) return;
    const incoming = selectedIncoming.player;
    const outgoing = selectedOutgoing;
    const sourceTeamId = selectedIncoming.sourceTeamId;

    setScenario((current) => ({
      teams: current.teams.map((team) => {
        if (team.id === scenarioUser.id) {
          return {
            ...team,
            roster: team.roster.map((player) =>
              player.playerId === outgoing.playerId ? incoming : player,
            ),
          };
        }
        if (team.id === sourceTeamId) {
          return {
            ...team,
            roster: team.roster.map((player) =>
              player.playerId === incoming.playerId ? outgoing : player,
            ),
          };
        }
        return team;
      }),
      availablePlayers:
        sourceTeamId === null
          ? current.availablePlayers.map((player) =>
              player.playerId === incoming.playerId ? outgoing : player,
            )
          : current.availablePlayers,
      moves: [
        ...current.moves,
        {
          outName: outgoing.name,
          inName: incoming.name,
          sourceLabel: selectedIncoming.sourceLabel,
        },
      ],
    }));
    setOutgoingId("");
    setIncomingId("");
  };

  const reset = () => {
    setScenario({
      teams: draft.teams,
      availablePlayers: draft.availablePlayers,
      moves: [],
    });
    setOutgoingId("");
    setIncomingId("");
  };

  if (!originalUser || !scenarioUser) return null;

  const originalUserMetric = originalMetrics.find((team) => team.isUserTeam);
  const scenarioUserMetric = scenarioMetrics.find((team) => team.isUserTeam);
  const scenarioById = new Map(scenarioMetrics.map((team) => [team.id, team]));
  const pointDelta =
    (scenarioUserMetric?.points ?? 0) - (originalUserMetric?.points ?? 0);
  const rankDelta =
    (originalUserMetric?.rank ?? 0) - (scenarioUserMetric?.rank ?? 0);

  return (
    <section
      className="rounded-xl border border-primary/30 bg-primary/[0.035] p-4 space-y-4"
      data-testid="historical-roster-lab"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="h-4 w-4 text-primary" />
            <h2 className="font-display font-extrabold">Historical Roster Lab</h2>
            <Badge variant="outline">Jynxzi</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground max-w-2xl">
            Model free-agent adds or one-for-one trades without changing the
            imported Yahoo board. Every scenario is ranked against all 12
            original teams using the same optimal-lineup projection method.
          </p>
        </div>
        {scenario.moves.length > 0 && (
          <Button variant="outline" size="sm" onClick={reset}>
            <RotateCcw className="mr-2 h-3.5 w-3.5" />
            Reset original
          </Button>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr_auto] md:items-end">
        <label className="space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Replace on Jynxzi
          </span>
          <select
            className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
            value={outgoingId}
            onChange={(event) => setOutgoingId(event.target.value)}
            data-testid="historical-outgoing-player"
          >
            <option value="">Choose a player</option>
            {outgoingOptions.map((player) => (
              <option key={player.playerId} value={player.playerId}>
                {player.name} · {player.position} ·{" "}
                {Math.round(playerPoints(player, draft))} pts
              </option>
            ))}
          </select>
        </label>
        <ArrowRightLeft className="hidden h-4 w-4 text-muted-foreground md:block md:mb-2.5" />
        <label className="space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Add or trade for
          </span>
          <select
            className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
            value={incomingId}
            onChange={(event) => setIncomingId(event.target.value)}
            data-testid="historical-incoming-player"
          >
            <option value="">Choose a player</option>
            {incomingOptions.map(({ player, sourceLabel }) => (
              <option key={player.playerId} value={player.playerId}>
                {player.name} · {player.position} · {sourceLabel} ·{" "}
                {Math.round(playerPoints(player, draft))} pts
              </option>
            ))}
          </select>
        </label>
        <Button
          onClick={applyMove}
          disabled={!selectedIncoming || !selectedOutgoing}
          data-testid="apply-historical-roster-move"
        >
          Apply move
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border/60 bg-background/70 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Original Jynxzi
          </p>
          <p className="mt-1 text-xl font-extrabold">
            #{originalUserMetric?.rank ?? "—"}{" "}
            <span className="text-sm font-medium text-muted-foreground">
              · {Math.round(originalUserMetric?.points ?? 0)} pts
            </span>
          </p>
        </div>
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
            Scenario Jynxzi
          </p>
          <p className="mt-1 text-xl font-extrabold">
            #{scenarioUserMetric?.rank ?? "—"}{" "}
            <span className="text-sm font-medium text-muted-foreground">
              · {Math.round(scenarioUserMetric?.points ?? 0)} pts
            </span>
          </p>
        </div>
        <div className="rounded-lg border border-border/60 bg-background/70 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Change
          </p>
          <p
            className={`mt-1 text-xl font-extrabold ${
              pointDelta > 0 ? "text-emerald-500" : "text-foreground"
            }`}
          >
            {pointDelta >= 0 ? "+" : ""}
            {Math.round(pointDelta)} pts
          </p>
          <p className="text-xs text-muted-foreground">
            {rankDelta > 0
              ? `${rankDelta} rank${rankDelta === 1 ? "" : "s"} better`
              : rankDelta < 0
                ? `${Math.abs(rankDelta)} rank${rankDelta === -1 ? "" : "s"} lower`
                : "Same league rank"}
          </p>
        </div>
      </div>

      {scenario.moves.length > 0 && (
        <div className="space-y-1" data-testid="historical-roster-moves">
          {scenario.moves.map((move, index) => (
            <p key={`${move.outName}-${move.inName}-${index}`} className="text-xs">
              <TrendingUp className="mr-1 inline h-3.5 w-3.5 text-primary" />
              <span className="font-semibold">{move.inName}</span> in for{" "}
              {move.outName}
              <span className="text-muted-foreground">
                {" "}
                · from {move.sourceLabel}
              </span>
            </p>
          ))}
        </div>
      )}

      <details className="rounded-lg border border-border/60 bg-background/50">
        <summary className="cursor-pointer px-3 py-2 text-xs font-bold">
          Compare all 12 teams
        </summary>
        <div className="max-h-64 overflow-auto border-t border-border/60">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-background">
              <tr className="text-left text-muted-foreground">
                <th className="px-3 py-2">Team</th>
                <th className="px-3 py-2 text-right">Original</th>
                <th className="px-3 py-2 text-right">Scenario</th>
              </tr>
            </thead>
            <tbody>
              {originalMetrics.map((original) => {
                const changed = scenarioById.get(original.id);
                return (
                  <tr
                    key={original.id}
                    className={`border-t border-border/40 ${
                      original.isUserTeam ? "bg-primary/5 font-bold" : ""
                    }`}
                  >
                    <td className="px-3 py-2">{original.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      #{original.rank} · {Math.round(original.points)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      #{changed?.rank ?? "—"} · {Math.round(changed?.points ?? 0)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}