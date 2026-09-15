import React from "react";
import { useRoute } from "wouter";
import { 
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { useAuth } from "@clerk/react";
import {
  useGetLeague,
  useListLeagueTeams,
  useSelectLeagueTeam,
  LeagueTeam,
  getGetLeagueQueryKey,
  getListLeagueTeamsQueryKey,
  getListLeaguesQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertCircle, RefreshCw, Trophy, Settings, Users, Activity, BarChart, FileText, CheckCircle2, Loader2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { userQueryKey } from "@/lib/query-keys";
import { getApiErrorMessage } from "@/lib/api-errors";

const NO_TEAM_SELECTION = "__none__";

export function LeagueDetail() {
  const [match, params] = useRoute("/leagues/:id");
  const id = params?.id || "";
  const { userId, isLoaded } = useAuth();
  const queryClient = useQueryClient();

  const { data: league, isLoading, error } = useGetLeague(id, {
    query: {
      enabled: isLoaded && !!userId && !!id,
      queryKey: userQueryKey(userId, getGetLeagueQueryKey(id)),
    },
  });
  const {
    data: teamsData,
    isLoading: isLoadingTeams,
    error: teamsError,
    refetch: refetchTeams,
  } = useListLeagueTeams(id, {
    query: {
      enabled: isLoaded && !!userId && !!league,
      queryKey: userQueryKey(userId, getListLeagueTeamsQueryKey(id)),
    },
  });
  const selectTeam = useSelectLeagueTeam();

  const [isTeamDialogOpen, setIsTeamDialogOpen] = useState(false);
  const [draftSelectedTeamId, setDraftSelectedTeamId] = useState<string>("");
  const [teamError, setTeamError] = useState<string | null>(null);

  const handleSelectTeam = async () => {
    if (!draftSelectedTeamId) return;
    setTeamError(null);
    try {
      await selectTeam.mutateAsync({
        leagueId: id,
        data: {
          teamId:
            draftSelectedTeamId === NO_TEAM_SELECTION
              ? null
              : draftSelectedTeamId,
        },
      });
      // Invalidate generated detail/list/team keys, scoped to this Clerk user.
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getGetLeagueQueryKey(id)),
          exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getListLeaguesQueryKey()),
          exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getListLeagueTeamsQueryKey(id)),
          exact: true,
        }),
      ]);
      setIsTeamDialogOpen(false);
    } catch (e) {
      setTeamError(
        getApiErrorMessage(e, "We couldn't save your team preference. Please try again."),
      );
    }
  };

  if (isLoading) {
    return (
      <div className="container mx-auto py-8 max-w-6xl">
        <Skeleton className="h-12 w-64 mb-4" />
        <Skeleton className="h-6 w-96 mb-8" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <Skeleton className="h-32 col-span-1" />
          <Skeleton className="h-32 col-span-1" />
          <Skeleton className="h-32 col-span-1" />
          <Skeleton className="h-32 col-span-1" />
        </div>
      </div>
    );
  }

  if (error || !league) {
    return (
      <div className="container mx-auto py-16 max-w-3xl text-center">
        <div className="mx-auto w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center mb-4">
          <AlertCircle className="h-8 w-8 text-destructive" />
        </div>
        <h2 className="text-2xl font-bold mb-2">League not found</h2>
        <p className="text-muted-foreground">The league you are looking for doesn't exist or you don't have access to it.</p>
      </div>
    );
  }

  return (
    <div className="container mx-auto py-8 max-w-6xl">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <Badge variant="outline" className="capitalize">{league.provider}</Badge>
            <Badge variant="secondary">{league.season}</Badge>
            <Badge variant={league.status === "SYNCED" ? "default" : "secondary"}>
              {league.status}
            </Badge>
          </div>
          <h1 className="text-3xl md:text-4xl font-display font-bold text-foreground">
            {league.name}
          </h1>
          <div className="flex items-center gap-2 mt-3 text-sm text-muted-foreground">
            <RefreshCw className="h-3.5 w-3.5" />
            <span>
              Last successful sync:{" "}
              {league.lastSuccessfulImport ? formatDistanceToNow(new Date(league.lastSuccessfulImport), { addSuffix: true }) : "Never"}
            </span>
          </div>
        </div>
        <Button variant="outline" className="gap-2">
          <RefreshCw className="h-4 w-4" />
          Sync Now
        </Button>
      </div>

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="mb-8 w-full justify-start overflow-x-auto border-b rounded-none p-0 h-auto bg-transparent">
          <TabsTrigger 
            value="overview" 
            className="data-[state=active]:bg-transparent data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-4 py-3"
          >
            Overview
          </TabsTrigger>
          <TabsTrigger 
            value="power-rankings" 
            disabled 
            className="data-[state=active]:bg-transparent border-b-2 border-transparent rounded-none px-4 py-3 opacity-50"
          >
            Power Rankings <Badge variant="secondary" className="ml-2 text-[10px] px-1.5 py-0">Coming Soon</Badge>
          </TabsTrigger>
          <TabsTrigger 
            value="matchups" 
            disabled 
            className="data-[state=active]:bg-transparent border-b-2 border-transparent rounded-none px-4 py-3 opacity-50"
          >
            Matchups <Badge variant="secondary" className="ml-2 text-[10px] px-1.5 py-0">Coming Soon</Badge>
          </TabsTrigger>
          <TabsTrigger 
            value="rosters" 
            disabled 
            className="data-[state=active]:bg-transparent border-b-2 border-transparent rounded-none px-4 py-3 opacity-50"
          >
            Rosters <Badge variant="secondary" className="ml-2 text-[10px] px-1.5 py-0">Coming Soon</Badge>
          </TabsTrigger>
          <TabsTrigger 
            value="trades" 
            disabled 
            className="data-[state=active]:bg-transparent border-b-2 border-transparent rounded-none px-4 py-3 opacity-50"
          >
            Trades <Badge variant="secondary" className="ml-2 text-[10px] px-1.5 py-0">Coming Soon</Badge>
          </TabsTrigger>
          <TabsTrigger 
            value="waivers" 
            disabled 
            className="data-[state=active]:bg-transparent border-b-2 border-transparent rounded-none px-4 py-3 opacity-50"
          >
            Waivers <Badge variant="secondary" className="ml-2 text-[10px] px-1.5 py-0">Coming Soon</Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-0 outline-none">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-6">
              {/* Context Panel */}
              <div className="rounded-xl border border-border bg-card p-6">
                <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                  <Trophy className="h-5 w-5 text-primary" />
                  Your Team
                </h3>
                {league.access?.selectedTeam ? (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="w-16 h-16 rounded-full bg-accent flex items-center justify-center text-xl font-bold text-accent-foreground border-2 border-primary/20">
                        {league.access.selectedTeam.name.substring(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <h4 className="text-xl font-bold">{league.access.selectedTeam.name}</h4>
                        <Badge variant="outline" className="mt-1">Unverified Preferences</Badge>
                      </div>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => {
                      setDraftSelectedTeamId(league.access.selectedTeam!.id);
                      setIsTeamDialogOpen(true);
                    }}>
                      Change Team
                    </Button>
                  </div>
                ) : (
                  <div className="bg-muted/50 border border-dashed rounded-lg p-6 text-center">
                    <p className="text-muted-foreground mb-4">No team has been linked to your account yet.</p>
                     <Button
                       variant="outline"
                       size="sm"
                       onClick={() => {
                         setDraftSelectedTeamId(NO_TEAM_SELECTION);
                         setIsTeamDialogOpen(true);
                       }}
                     >
                       Select Your Team
                     </Button>
                  </div>
                )}
              </div>

              {/* Status Warning Panel if imported but not synced */}
              {league.status === "IMPORTED" && (
                <div className="rounded-xl border border-warning/50 bg-warning/10 p-6 flex items-start gap-4">
                  <AlertCircle className="h-6 w-6 text-warning shrink-0" />
                  <div>
                    <h3 className="font-semibold text-warning-foreground">League Imported (Not Synchronized)</h3>
                    <p className="text-sm text-warning-foreground/80 mt-1">
                      This league was imported from your local library or a provider snapshot. Features like live matchups and accurate power rankings will not be available until a live sync is configured.
                    </p>
                    <Button variant="outline" size="sm" className="mt-3 bg-background">Configure Sync</Button>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-6">
              {/* Settings Summary */}
              <div className="rounded-xl border border-border bg-card p-6">
                <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                  <Settings className="h-5 w-5 text-muted-foreground" />
                  League Settings
                </h3>
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">Teams</span>
                    <span className="font-medium">{league.teamCount}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">Scoring</span>
                    <span className="font-medium">{league.settings.scoringFormat}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">Provider</span>
                    <span className="font-medium capitalize">{league.provider}</span>
                  </div>
                  {league.providerLeagueId && (
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-muted-foreground">Provider ID</span>
                      <span className="font-medium font-mono text-xs">{league.providerLeagueId}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>
      <Dialog
        open={isTeamDialogOpen}
        onOpenChange={(open) => {
          setIsTeamDialogOpen(open);
          if (open) setTeamError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Select Your Team</DialogTitle>
            <DialogDescription>
              Choose a team preference to highlight your rosters and matchups.
              This selection does not verify ownership.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[300px] overflow-y-auto pr-2 py-4">
            {isLoadingTeams ? (
              <div className="flex flex-col items-center justify-center p-8 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin mb-4" />
                <p>Loading teams...</p>
              </div>
            ) : teamsError ? (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-center">
                <p className="text-sm text-destructive">
                  {getApiErrorMessage(teamsError, "We couldn't load the teams for this league.")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => void refetchTeams()}
                >
                  Try again
                </Button>
              </div>
            ) : teamsData?.teams.length === 0 ? (
              <div className="text-center text-muted-foreground">
                <p>No teams found.</p>
                <p className="mt-2 text-xs">You can still save “Choose later” as your preference.</p>
              </div>
            ) : (
              <RadioGroup value={draftSelectedTeamId} onValueChange={setDraftSelectedTeamId} className="gap-2">
                <div>
                  <RadioGroupItem
                    value={NO_TEAM_SELECTION}
                    id="dialog-team-none"
                    className="peer sr-only"
                  />
                  <Label
                    htmlFor="dialog-team-none"
                    className="flex flex-col rounded-md border-2 border-muted bg-transparent p-3 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                  >
                    <span className="font-semibold text-base">Choose later</span>
                    <span className="text-xs text-muted-foreground">
                      Save this as a preference without selecting a team.
                    </span>
                  </Label>
                </div>
                {teamsData?.teams.map((t: LeagueTeam) => (
                  <div key={t.id}>
                    <RadioGroupItem value={t.id} id={`dialog-team-${t.id}`} className="peer sr-only" />
                    <Label
                      htmlFor={`dialog-team-${t.id}`}
                      className="flex flex-col rounded-md border-2 border-muted bg-transparent p-3 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                    >
                      <span className="font-semibold text-base">{t.name}</span>
                      <span className="text-xs text-muted-foreground">Managed by {t.managerName || "Unknown"}</span>
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            )}
          </div>
          {teamError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              <p>{teamError}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={handleSelectTeam}
                disabled={selectTeam.isPending}
              >
                Try again
              </Button>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsTeamDialogOpen(false)} disabled={selectTeam.isPending}>Cancel</Button>
            <Button onClick={handleSelectTeam} disabled={!draftSelectedTeamId || selectTeam.isPending}>
              {selectTeam.isPending ? "Saving..." : "Save Selection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
