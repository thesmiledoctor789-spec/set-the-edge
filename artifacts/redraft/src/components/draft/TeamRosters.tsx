import { useEffect, useState } from "react";
import { PanelRightClose } from "lucide-react";
import { Team } from "@/lib/draft/models";
import { League } from "@/lib/league";
import { assignRosterSlots } from "@/lib/room/rosterSlots";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface TeamRostersProps {
  teams: Team[];
  leagueSettings: League;
  currentTeamOnClock: string | null;
  /** When provided, shows a collapse control that hides the panel. */
  onCollapse?: () => void;
}

const getPositionColor = (pos: string) => {
  switch (pos.toUpperCase()) {
    case "QB":
      return "text-pos-qb";
    case "RB":
      return "text-pos-rb";
    case "WR":
      return "text-pos-wr";
    case "TE":
      return "text-pos-te";
    case "K":
      return "text-pos-k";
    case "DST":
    case "DEF":
    case "D/ST":
      return "text-pos-dst";
    default:
      return "text-muted-foreground";
  }
};

/** Single-team lineup view: starters by slot, then bench — like the platform. */
function TeamLineup({
  teams,
  leagueSettings,
  currentTeamOnClock,
}: TeamRostersProps) {
  const userTeam = teams.find((t) => t.isUserTeam);
  const [teamId, setTeamId] = useState<string>(
    userTeam?.id ?? teams[0]?.id ?? "",
  );
  // Keep the selection valid if the team list changes (new draft).
  useEffect(() => {
    if (!teams.some((t) => t.id === teamId)) {
      setTeamId(userTeam?.id ?? teams[0]?.id ?? "");
    }
  }, [teams, teamId, userTeam]);

  const team = teams.find((t) => t.id === teamId);
  if (!team) return null;
  const slots = assignRosterSlots(team.roster, leagueSettings);
  const firstBenchIdx = slots.findIndex((s) => s.bench);
  const isOnClock = currentTeamOnClock === team.id;

  return (
    <div className="flex flex-col gap-3 h-full">
      <Select value={teamId} onValueChange={setTeamId}>
        <SelectTrigger className="h-9" data-testid="roster-team-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {teams.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
              {t.isUserTeam ? " (You)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Card
        className={`overflow-hidden ${isOnClock ? "border-primary ring-1 ring-primary/50" : "border-border/50"}`}
        data-testid="roster-lineup"
      >
        <CardHeader
          className={`py-3 px-4 ${isOnClock ? "bg-primary/10" : "bg-secondary/30"} flex flex-row items-center justify-between space-y-0`}
        >
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            {team.name}
            {team.isUserTeam && (
              <Badge variant="default" className="text-[10px] h-4 px-1">
                YOU
              </Badge>
            )}
          </CardTitle>
          <div className="text-xs font-mono text-muted-foreground">
            Slot {team.draftSlot}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-border/30">
            {slots.map((slot, i) => (
              <div key={i}>
                {i === firstBenchIdx && (
                  <div className="px-4 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground bg-secondary/30">
                    Bench
                  </div>
                )}
                <div
                  className="px-4 py-2 flex items-center gap-3 text-sm"
                  data-testid={`roster-slot-${i}`}
                >
                  <span
                    className={`w-10 shrink-0 text-[10px] font-bold uppercase ${
                      slot.bench
                        ? "text-muted-foreground"
                        : getPositionColor(slot.label)
                    }`}
                  >
                    {slot.label}
                  </span>
                  {slot.player ? (
                    <div className="flex items-center justify-between flex-1 min-w-0">
                      <span className="font-medium truncate">
                        {slot.player.name}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase ml-2 ${getPositionColor(slot.player.position)}`}
                      >
                        {slot.player.position}
                        {slot.player.nflTeam ? ` · ${slot.player.nflTeam}` : ""}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground/60">
                      Empty
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** All-teams stacked view (original card list). */
function AllTeams({ teams, currentTeamOnClock }: TeamRostersProps) {
  return (
    <div className="flex flex-col gap-4">
      {teams.map((team) => {
        const isOnClock = currentTeamOnClock === team.id;
        return (
          <Card
            key={team.id}
            className={`overflow-hidden transition-all duration-300 ${isOnClock ? "border-primary ring-1 ring-primary/50 shadow-[0_0_15px_rgba(var(--primary),0.15)]" : "border-border/50"}`}
          >
            <CardHeader
              className={`py-3 px-4 ${isOnClock ? "bg-primary/10" : "bg-secondary/30"} flex flex-row items-center justify-between space-y-0`}
            >
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                {team.name}
                {team.isUserTeam && (
                  <Badge variant="default" className="text-[10px] h-4 px-1">
                    YOU
                  </Badge>
                )}
              </CardTitle>
              <div className="text-xs font-mono text-muted-foreground">
                Slot {team.draftSlot}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {team.roster.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted-foreground">
                  No players drafted
                </div>
              ) : (
                <div className="divide-y divide-border/30">
                  {team.roster.map((player, i) => (
                    <div
                      key={player.playerId}
                      className="px-4 py-2 flex items-center justify-between text-sm"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground text-xs font-mono w-4">
                          {i + 1}.
                        </span>
                        <span className="font-medium">{player.name}</span>
                      </div>
                      <span
                        className={`text-[10px] font-bold uppercase ${getPositionColor(player.position)}`}
                      >
                        {player.position}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function TeamRosters(props: TeamRostersProps) {
  return (
    <div className="flex flex-col h-full bg-background border border-border/50 rounded-xl overflow-hidden glass-panel">
      <Tabs defaultValue="team" className="flex flex-col h-full">
        <div className="p-3 border-b border-border/50 bg-background/50 flex items-center justify-between gap-2">
          <h3 className="font-display font-bold text-lg">Teams</h3>
          <div className="flex items-center gap-1.5">
            <TabsList className="h-8">
              <TabsTrigger value="team" className="text-xs" data-testid="rosters-tab-team">
                Team
              </TabsTrigger>
              <TabsTrigger value="all" className="text-xs" data-testid="rosters-tab-all">
                All Teams
              </TabsTrigger>
            </TabsList>
            {props.onCollapse && (
              <button
                type="button"
                data-testid="rosters-collapse"
                title="Collapse teams panel"
                onClick={props.onCollapse}
                className="p-1.5 rounded-lg border border-border/50 text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
        <ScrollArea className="flex-1 p-4 custom-scrollbar">
          <TabsContent value="team" className="mt-0">
            <TeamLineup {...props} />
          </TabsContent>
          <TabsContent value="all" className="mt-0">
            <AllTeams {...props} />
          </TabsContent>
        </ScrollArea>
      </Tabs>
    </div>
  );
}
