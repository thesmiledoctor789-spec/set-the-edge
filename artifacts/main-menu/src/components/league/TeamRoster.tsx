import type { LeagueOverviewRoster, LeagueOverviewRosterPlayer, LeagueTeam } from "@workspace/api-client-react";
import { LeaguePlayerValue, money } from "./LeaguePlayerValue";
import { Panel } from "./LeagueUi";
import { PlayerAvatar, PlayerName, RankTag } from "./LeaguePlayers";

interface TeamRosterProps {
  roster: LeagueOverviewRoster;
  team?: LeagueTeam | null;
}

function PlayerLine({ player, slot }: { player: LeagueOverviewRosterPlayer; slot: string }) {
  return (
    <li data-testid={`player-${player.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
      <span className="w-10 shrink-0 rounded-md bg-muted/50 py-0.5 text-center text-[10px] font-bold uppercase text-muted-foreground">{slot}</span>
      <PlayerAvatar player={player} />
      <span className="min-w-0 flex-1">
        <PlayerName player={player} className="block max-w-full truncate font-medium text-foreground" />
        <span className="block text-xs text-muted-foreground">{[player.position, player.nflTeam].filter(Boolean).join(" · ") || "-"}</span>
      </span>
      <RankTag player={player} />
      <span className="w-16 shrink-0 text-right text-muted-foreground"><LeaguePlayerValue player={player} /></span>
      <span className="w-14 shrink-0 text-right tabular-nums text-foreground">{player.points == null || !Number.isFinite(player.points) ? "-" : player.points.toFixed(1)}</span>
    </li>
  );
}

export function TeamRoster({ roster, team }: TeamRosterProps) {
  const matched = new Set<string>();
  const slots = roster.slots.map(slot => {
    const exact = roster.players.filter(player => slot.playerId ? player.id === slot.playerId : !!slot.providerPlayerId && player.providerPlayerId === slot.providerPlayerId);
    const player = exact.length === 1 && !matched.has(exact[0]!.id) ? exact[0] : undefined;
    if (player) matched.add(player.id);
    return { slot, player };
  });
  const remaining = roster.players.filter(player => !matched.has(player.id));
  const extraStarters = remaining.filter(player => player.lineupStatus === "STARTER" && !["IR", "TAXI"].includes(player.rosterStatus));
  const rest = remaining.filter(player => !extraStarters.includes(player));
  const ir = rest.filter(player => player.rosterStatus === "IR");
  const taxi = rest.filter(player => player.rosterStatus === "TAXI");
  const bench = rest.filter(player => !ir.includes(player) && !taxi.includes(player));

  const group = (label: string, players: LeagueOverviewRosterPlayer[], slot: string) => players.length === 0 ? null : (
    <section key={label}>
      <h4 className="border-y border-border/40 bg-muted/20 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</h4>
      <ul className="divide-y divide-border/30">{players.map(player => <PlayerLine key={player.id} player={player} slot={slot} />)}</ul>
    </section>
  );

  return (
    <Panel className="overflow-hidden">
      <header className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="truncate font-display text-xl font-bold text-foreground">{team?.name || "Unknown team"}</h3>
          {team?.managerName && <p className="truncate text-sm text-muted-foreground">{team.managerName}</p>}
        </div>
        <dl className="flex gap-6 text-right">
          <div><dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Starters</dt><dd className="font-display text-xl font-bold tabular-nums text-primary">{money(roster.startingMarketValue)}</dd></div>
          <div><dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Bench</dt><dd className="font-display text-xl font-bold tabular-nums text-foreground">{money(roster.benchMarketValue)}</dd></div>
        </dl>
      </header>
      <div className="flex items-center gap-3 border-t border-border/40 bg-muted/20 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="w-10 shrink-0">Slot</span><span className="flex-1">Starters</span><span className="w-16 shrink-0 text-right">Value</span><span className="w-14 shrink-0 text-right">Pts</span>
      </div>
      <ul className="divide-y divide-border/30">
        {slots.map(({ slot, player }) => player
          ? <PlayerLine key={slot.slotIndex} player={player} slot={slot.slotName || "ST"} />
          : <li key={slot.slotIndex} className="flex items-center gap-3 px-4 py-2.5 text-sm text-muted-foreground"><span className="w-10 shrink-0 rounded-md bg-muted/50 py-0.5 text-center text-[10px] font-bold uppercase">{slot.slotName || "ST"}</span>Empty</li>)}
        {extraStarters.map(player => <PlayerLine key={player.id} player={player} slot="ST" />)}
      </ul>
      {group("Bench", bench, "BN")}
      {group("Injured reserve", ir, "IR")}
      {group("Taxi squad", taxi, "TAXI")}
    </Panel>
  );
}
