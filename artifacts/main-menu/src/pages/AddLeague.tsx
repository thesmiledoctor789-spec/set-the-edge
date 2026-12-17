import React, { useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { getLocalLeagues, SavedLeague } from "../hooks/use-leagues";
import { useImportLeague, usePreviewLeagueImport, LeagueProvider, LeaguePreview } from "@workspace/api-client-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, CheckCircle2, ChevronRight, Server, Database } from "lucide-react";
import { getApiErrorMessage } from "@/lib/api-errors";

type Step = "provider" | "identify" | "preview" | "team" | "importing" | "success";
const NO_TEAM_SELECTION = "__none__";

export function AddLeague() {
  const [, setLocation] = useLocation();
  const previewImport = usePreviewLeagueImport();
  const importLeague = useImportLeague();

  const [step, setStep] = useState<Step>("provider");
  const [provider, setProvider] = useState<LeagueProvider>("sleeper");
  const [leagueId, setLeagueId] = useState("");
  const [localLeagues, setLocalLeagues] = useState<SavedLeague[]>([]);
  const [selectedLocalLeague, setSelectedLocalLeague] = useState<string>("");
  const [previewData, setPreviewData] = useState<LeaguePreview | null>(null);
  const [localRawData, setLocalRawData] = useState<SavedLeague | null>(null);
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [seasonConfirmation, setSeasonConfirmation] = useState<string>("");
  const [importedLeagueId, setImportedLeagueId] = useState<string>("");
  const [idempotencyKey] = useState(() => Math.random().toString(36).substring(2, 15));
  const [error, setError] = useState<string | null>(null);
  const [localLibraryError, setLocalLibraryError] = useState<string | null>(null);

  const handleProviderNext = () => {
    setError(null);
    if (provider === "local") {
      setLocalLibraryError(null);
      try {
        const leagues = getLocalLeagues();
        setLocalLeagues(leagues);
      } catch (e) {
        setLocalLeagues([]);
        setLocalLibraryError(
          getApiErrorMessage(
            e,
            "Your saved league library could not be read.",
          ),
        );
      }
      setStep("identify");
    } else {
      setStep("identify");
    }
  };

  const handleIdentifyNext = async () => {
    setError(null);
    if (
      seasonConfirmation.length > 0 &&
      !/^\d{4}$/.test(seasonConfirmation)
    ) {
      setError("Enter a four-digit season, or leave it blank to use the provider's season.");
      return;
    }

    const season = seasonConfirmation || undefined;
    try {
      if (provider === "sleeper") {
        const preview = await previewImport.mutateAsync({
          data: {
            provider: "sleeper",
            providerLeagueId: leagueId,
            ...(season ? { season } : {}),
            idempotencyKey,
          }
        });
        setPreviewData(preview);
        setStep("preview");
      } else {
        const ll = localLeagues.find(l => l.id === selectedLocalLeague);
        if (ll) {
          setLocalRawData(ll);
          const preview = await previewImport.mutateAsync({
            data: {
              provider: "local",
              ...(season ? { season } : {}),
              snapshot: ll,
              idempotencyKey,
            }
          });
          setPreviewData(preview);
          setStep("preview");
        }
      }
    } catch (e: any) {
      setError(
        getApiErrorMessage(
          e,
          "Failed to preview league. Please check the ID and try again.",
        ),
      );
    }
  };

  const handlePreviewNext = () => {
    setStep("team");
  };

  const handleImport = async () => {
    setStep("importing");
    try {
      const payload: any = {
        provider,
        idempotencyKey,
      };
      if (seasonConfirmation) payload.season = seasonConfirmation;

      if (provider === "sleeper") {
        payload.providerLeagueId = leagueId;
      } else {
        payload.snapshot = localRawData;
      }

      if (selectedTeamId) {
        if (selectedTeamId !== NO_TEAM_SELECTION) {
          payload.selectedTeamKey = selectedTeamId;
        }
      }

      const res = await importLeague.mutateAsync({ data: payload });
      setImportedLeagueId(res.league.id);
      setStep("success");
    } catch (e: any) {
      setError(getApiErrorMessage(e, "Failed to import league."));
      setStep("team");
    }
  };

  return (
    <div className="container mx-auto py-12 max-w-2xl">
      <div className="mb-8">
        <h1 className="text-3xl font-display font-bold text-foreground mb-2">Import League</h1>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className={step === "provider" ? "text-primary font-medium" : ""}>Source</span>
          <ChevronRight className="h-4 w-4" />
          <span className={step === "identify" ? "text-primary font-medium" : ""}>Identify</span>
          <ChevronRight className="h-4 w-4" />
          <span className={step === "preview" ? "text-primary font-medium" : ""}>Review</span>
          <ChevronRight className="h-4 w-4" />
          <span className={step === "team" ? "text-primary font-medium" : ""}>Team</span>
        </div>
      </div>

      {step === "provider" && (
        <Card>
          <CardHeader>
            <CardTitle>Select Source</CardTitle>
            <CardDescription>Where would you like to import your league from?</CardDescription>
          </CardHeader>
          <CardContent>
            <RadioGroup value={provider} onValueChange={(v) => setProvider(v as any)} className="gap-4">
              <div>
                <RadioGroupItem value="sleeper" id="sleeper" className="peer sr-only" />
                <Label
                  htmlFor="sleeper"
                  className="flex flex-col items-center justify-between rounded-md border-2 border-muted bg-transparent p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                >
                  <div className="flex items-center gap-4 w-full">
                    <Server className="h-6 w-6 text-blue-500" />
                    <div className="text-left flex-1">
                      <div className="font-semibold text-lg">Sleeper</div>
                      <div className="text-sm text-muted-foreground font-normal">Import a league directly from Sleeper using your League ID.</div>
                    </div>
                  </div>
                </Label>
              </div>
              <div>
                <RadioGroupItem value="local" id="local" className="peer sr-only" />
                <Label
                  htmlFor="local"
                  className="flex flex-col items-center justify-between rounded-md border-2 border-muted bg-transparent p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                >
                  <div className="flex items-center gap-4 w-full">
                    <Database className="h-6 w-6 text-yellow-500" />
                    <div className="text-left flex-1">
                      <div className="font-semibold text-lg">Local Redraft Library</div>
                      <div className="text-sm text-muted-foreground font-normal">Read from your browser's existing Set the Edge saved leagues. (Does not modify local data)</div>
                    </div>
                  </div>
                </Label>
              </div>
            </RadioGroup>
          </CardContent>
          <CardFooter className="justify-end">
            <Button onClick={handleProviderNext}>Continue</Button>
          </CardFooter>
        </Card>
      )}

      {step === "identify" && provider === "sleeper" && (
        <Card>
          <CardHeader>
            <CardTitle>Identify Sleeper League</CardTitle>
            <CardDescription>Enter your Sleeper League ID to fetch league details.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="league-id">Sleeper League ID</Label>
              <Input 
                id="league-id" 
                placeholder="e.g. 913330000000000000" 
                value={leagueId} 
                onChange={(e) => setLeagueId(e.target.value)} 
                disabled={previewImport.isPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="season">Season (optional override)</Label>
              <Input
                id="season"
                type="number"
                min="1900"
                max="2100"
                step="1"
                inputMode="numeric"
                placeholder="Leave blank for Sleeper's season"
                value={seasonConfirmation}
                onChange={(e) => setSeasonConfirmation(e.target.value)}
                disabled={previewImport.isPending}
              />
              <p className="text-xs text-muted-foreground">
                Sleeper's season is authoritative. Only enter a four-digit override when you need to verify a historical league.
              </p>
            </div>
            {error && (
              <div className="p-3 text-sm text-destructive bg-destructive/10 rounded-md">
                {error}
              </div>
            )}
          </CardContent>
          <CardFooter className="justify-between">
            <Button variant="ghost" onClick={() => setStep("provider")} disabled={previewImport.isPending}>Back</Button>
            <Button onClick={handleIdentifyNext} disabled={!leagueId || previewImport.isPending}>
              {previewImport.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Fetch League
            </Button>
          </CardFooter>
        </Card>
      )}

      {step === "identify" && provider === "local" && (
        <Card>
          <CardHeader>
            <CardTitle>Select Local League</CardTitle>
            <CardDescription>Choose a league from your browser's saved Set the Edge library.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {localLeagues.length === 0 ? (
              localLibraryError ? (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
                  <p>{localLibraryError}</p>
                  <p className="mt-2 text-xs text-destructive/80">
                    Your saved library was not changed.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={handleProviderNext}
                  >
                    Retry reading library
                  </Button>
                </div>
              ) : (
                <div className="p-4 bg-muted text-center rounded-md text-sm text-muted-foreground">
                  No local leagues found in this browser.
                </div>
              )
            ) : (
              <div className="space-y-2">
                <Label>Saved Leagues</Label>
                <Select value={selectedLocalLeague} onValueChange={setSelectedLocalLeague}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a saved league" />
                  </SelectTrigger>
                  <SelectContent>
                    {localLeagues.map(l => (
                      <SelectItem key={l.id} value={l.id}>{l.league?.name || "Unnamed League"} ({l.league?.season || "Unknown"})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="local-season">Season (optional override)</Label>
              <Input
                id="local-season"
                type="number"
                min="1900"
                max="2100"
                step="1"
                inputMode="numeric"
                placeholder="Use the saved league's season"
                value={seasonConfirmation}
                onChange={(e) => setSeasonConfirmation(e.target.value)}
                disabled={previewImport.isPending}
              />
              <p className="text-xs text-muted-foreground">
                Leave blank to use the season stored in this snapshot.
              </p>
            </div>
            {error && (
              <div className="p-3 text-sm text-destructive bg-destructive/10 rounded-md">
                {error}
              </div>
            )}
            <p className="text-xs text-muted-foreground bg-accent/50 p-3 rounded border border-border">
              Note: Importing will create a persistent copy of this league on your account. Your local draftiqu.leagues.v2 library will not be altered or deleted.
            </p>
          </CardContent>
          <CardFooter className="justify-between">
            <Button variant="ghost" onClick={() => setStep("provider")} disabled={previewImport.isPending}>Back</Button>
             <Button onClick={handleIdentifyNext} disabled={!selectedLocalLeague || !!localLibraryError || previewImport.isPending}>
              {previewImport.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Preview Import
            </Button>
          </CardFooter>
        </Card>
      )}

      {step === "preview" && previewData && (
        <Card>
          <CardHeader>
            <CardTitle>Review League</CardTitle>
            <CardDescription>Verify this is the correct league before continuing.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4 bg-muted/30 p-4 rounded-lg border border-border/50">
              <div>
                <span className="text-xs text-muted-foreground uppercase">Name</span>
                <p className="font-semibold">{previewData.name}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground uppercase">Provider</span>
                <p className="font-semibold capitalize">{provider}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground uppercase">Season</span>
                <p className="font-semibold">{previewData.season}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground uppercase">Teams</span>
                <p className="font-semibold">{previewData.teamCount}</p>
              </div>
            </div>
            
            <div>
              <h4 className="text-sm font-medium mb-2">Teams in this League</h4>
              <div className="max-h-48 overflow-y-auto border border-border rounded-md">
                {previewData.teams.map((t: any) => (
                  <div key={t.id} className="p-2 border-b border-border/50 last:border-0 text-sm flex justify-between">
                    <span className="font-medium">{t.name}</span>
                    <span className="text-muted-foreground text-xs">{t.managerName}</span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
          <CardFooter className="justify-between">
            <Button variant="ghost" onClick={() => setStep("identify")}>Back</Button>
            <Button onClick={handlePreviewNext}>Looks Good</Button>
          </CardFooter>
        </Card>
      )}

      {step === "team" && previewData && (
        <Card>
          <CardHeader>
            <CardTitle>Choose a Team Preference</CardTitle>
            <CardDescription>
              Which team should Set the Edge highlight? This does not verify ownership.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Selecting a team is optional. It is a display preference, not proof of ownership.
            </p>
            <RadioGroup value={selectedTeamId} onValueChange={setSelectedTeamId} className="max-h-80 overflow-y-auto pr-2 gap-2">
              <div>
                <RadioGroupItem value={NO_TEAM_SELECTION} id="team-none" className="peer sr-only" />
                <Label
                  htmlFor="team-none"
                  className="flex flex-col rounded-md border-2 border-muted bg-transparent p-3 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                >
                  <span className="font-semibold text-base">Choose later</span>
                  <span className="text-xs text-muted-foreground">
                    Import the league without choosing a team preference.
                  </span>
                </Label>
              </div>
              {previewData.teams.map((t: any) => (
                <div key={t.teamKey}>
                  <RadioGroupItem value={t.teamKey} id={`team-${t.teamKey}`} className="peer sr-only" />
                  <Label
                    htmlFor={`team-${t.teamKey}`}
                    className="flex flex-col rounded-md border-2 border-muted bg-transparent p-3 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                  >
                    <span className="font-semibold text-base">{t.name}</span>
                    <span className="text-xs text-muted-foreground">Managed by {t.managerName || "Unknown"}</span>
                  </Label>
                </div>
              ))}
            </RadioGroup>
            {error && (
              <div className="p-3 text-sm text-destructive bg-destructive/10 rounded-md">
                {error}
              </div>
            )}
            <p className="text-xs text-muted-foreground italic mt-4">
              This sets your team preference so we can highlight your matchups and rosters; it does not verify ownership.
            </p>
          </CardContent>
          <CardFooter className="justify-between">
            <Button variant="ghost" onClick={() => setStep("preview")} disabled={importLeague.isPending}>Back</Button>
            <Button onClick={handleImport} disabled={!selectedTeamId || importLeague.isPending}>
              {importLeague.isPending ? "Importing..." : "Finalize Import"}
            </Button>
          </CardFooter>
        </Card>
      )}

      {step === "importing" && (
        <Card>
          <CardContent className="py-16 flex flex-col items-center justify-center text-center space-y-4">
            <Loader2 className="h-12 w-12 text-primary animate-spin" />
            <h3 className="text-xl font-semibold">Importing League...</h3>
            <p className="text-muted-foreground max-w-sm">
              We are establishing the canonical record for your league and mapping players. This may take a moment.
            </p>
          </CardContent>
        </Card>
      )}

      {step === "success" && (
        <Card>
          <CardContent className="py-12 flex flex-col items-center justify-center text-center space-y-6">
            <div className="w-20 h-20 rounded-full bg-green-500/20 flex items-center justify-center">
              <CheckCircle2 className="h-10 w-10 text-green-500" />
            </div>
            <div>
              <h3 className="text-2xl font-bold mb-2">Import Successful!</h3>
              <p className="text-muted-foreground">Your league has been added to Set the Edge.</p>
            </div>
            <div className="flex gap-4 w-full justify-center">
              <Button variant="outline" onClick={() => setLocation("/leagues")}>Return to Leagues</Button>
              <Button onClick={() => setLocation(`/leagues/${importedLeagueId}`)}>Go to League Hub</Button>
            </div>
          </CardContent>
        </Card>
      )}

    </div>
  );
}
