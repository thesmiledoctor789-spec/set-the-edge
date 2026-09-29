import React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { AlertCircle, Info } from "lucide-react";
import { MarketValueMetadata, PowerRankingsResponse, LeagueOverview } from "@workspace/api-client-react";
import { MarketValueCoverageInfo } from "./MarketValueCoverageInfo";

const componentLabels = {
  startingRosterValue: "Starting Roster Market Value",
  record: "Record",
  pointsFor: "Points For",
  strengthOfSchedule: "Strength of Schedule",
  pointsAgainst: "Points Against",
  benchValue: "Bench Market Value",
} as const;

type PowerRankingComponentKey = keyof typeof componentLabels;

export function PowerRankingsReadiness({
  prResponse,
  marketValues,
  overview
}: {
  prResponse: PowerRankingsResponse;
  marketValues: MarketValueMetadata | undefined;
  overview: LeagueOverview;
}) {
  const isNotReady = prResponse.status === "NOT_READY";
  const isPartial = prResponse.status === "PARTIAL";

  if (!isNotReady && !isPartial) return null;

  const hasNeverLoadedMarketMetadata =
    !marketValues ||
    (marketValues.status === "UNAVAILABLE" &&
      !marketValues.snapshotId &&
      !marketValues.providerValueAsOf &&
      !marketValues.lastSuccessfulRetrieval &&
      !marketValues.latestAttempt &&
      !marketValues.latestFailure);
  const hasUnsupportedMarketContext = marketValues?.status === "UNSUPPORTED";
  const genericMissingMessage =
    "Stats Guy Fantasy market values haven't been loaded for this league yet.";
  const globalMissingMessage =
    "The global StatsGuy market snapshot is not available yet. League data remains available while it updates.";
  const serverReasons = prResponse.reasons.filter(
    (reason) => reason !== genericMissingMessage,
  );
  const readinessReasons = hasUnsupportedMarketContext
    ? [
        marketValues.staleReason ||
          "This league's settings are not supported by the market-value context.",
      ]
    : hasNeverLoadedMarketMetadata
      ? [
           globalMissingMessage,
          ...serverReasons,
        ]
      : serverReasons.length > 0
        ? serverReasons
        : marketValues?.latestAttempt?.error || marketValues?.latestFailure?.error
          ? [
              `The latest market-value refresh failed: ${marketValues.latestAttempt?.error || marketValues.latestFailure?.error}`,
            ]
          : [];
  const blockedComponents = getBlockedComponents(prResponse);
  const marketCalculationReady =
    prResponse.rankings.length > 0 &&
    prResponse.rankings.every((team) =>
      (["startingRosterValue", "benchValue"] as const).every(
        (key) => team.components[key].status === "READY" &&
          team.components[key].raw !== null &&
          team.components[key].normalized !== null,
      ),
    );

  return (
    <Card className="border-warning/50 bg-warning/5 shadow-none mb-8">
      <CardHeader>
        <CardTitle className="text-warning flex items-center gap-2 text-lg">
          {isNotReady ? <AlertCircle className="h-5 w-5" /> : <Info className="h-5 w-5" />} 
          {hasUnsupportedMarketContext
            ? "Power Rankings Context Unsupported"
            : isNotReady
              ? "Power Rankings Aren't Ready Yet"
              : "Partial Data"}
        </CardTitle>
        <CardDescription className="text-foreground/80 space-y-1">
          {readinessReasons.length > 0 ? (
            readinessReasons.map((r, i) => <div key={i}>{r}</div>)
          ) : (
            <div>
              {isNotReady
                ? "Power Rankings inputs are not available for a baseline calculation."
                : "Power Rankings cannot be fully calculated because some inputs are missing."}
            </div>
          )}
          {marketValues?.warnings?.map((w, i) => <div key={`w-${i}`} className="mt-1">{w}</div>)}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {marketCalculationReady && (
          <p className="mb-4 text-sm text-foreground" data-testid="market-calculation-ready">
            Starting and bench market-value calculations are available for all{" "}
            {prResponse.rankings.length} teams. Final scores and ranks require all
            six components; unavailable components are not treated as zero and
            their weights are not redistributed.
          </p>
        )}
        {blockedComponents.length > 0 && (
          <div
            className="mb-5 rounded-md border border-warning/20 bg-warning/5 p-3 text-sm"
            data-testid="power-rankings-blocked-components"
          >
            <div className="font-semibold text-foreground">Blocked components</div>
            <ul className="mt-2 space-y-2">
              {blockedComponents.map(({ key, label, teamCount, reasons }) => (
                <li
                  key={key}
                  className="text-foreground/80"
                  data-testid={`blocked-component-${key}`}
                >
                  <div>
                    <span className="font-medium text-foreground">{label}</span>
                    <span className="ml-2 text-muted-foreground">
                      ({teamCount} {teamCount === 1 ? "team" : "teams"} affected)
                    </span>
                  </div>
                  {reasons.map((reason) => (
                    <div key={reason} className="mt-1 text-muted-foreground">
                      {reason}
                    </div>
                  ))}
                  {key === "strengthOfSchedule" && (
                    <div className="mt-1 text-muted-foreground">
                      SOS uses valid matchups finalized under DraftIQu's scoring-week
                      cutoff, or supported provider completion evidence. UNKNOWN
                      matchups are excluded. Score magnitude and standings do not
                      determine completion; the cutoff is not a Sleeper-provided flag.
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {marketValues?.coverage && (
          <MarketValueCoverageInfo coverage={marketValues.coverage} overview={overview} />
        )}
        {isNotReady && !hasUnsupportedMarketContext && (
          <div className="text-sm mt-5 bg-warning/10 p-3 rounded-md text-warning border border-warning/20">
            <strong>Why this is required:</strong> Starting roster market value represents {formatWeight(prResponse.configuration.weights.startingRosterValue)}% of the Power Score, and bench market value represents {formatWeight(prResponse.configuration.weights.benchValue)}%.
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function getBlockedComponents(prResponse: PowerRankingsResponse) {
  return (Object.keys(componentLabels) as PowerRankingComponentKey[])
    .map((key) => {
      const affectedTeams = prResponse.rankings.filter((team) =>
        team.missingComponents.includes(key),
      );
      const reasons = Array.from(
        new Set(
          affectedTeams
            .flatMap((team) => team.components[key].reasons)
            .map((reason) =>
              reason.startsWith("Missing market value for potential starter or bench player")
                ? "Market values are missing for active roster players."
                : reason.trim(),
            )
            .filter((reason) => reason.length > 0 && isNonIdentifierReason(reason)),
        ),
      );

      return {
        key,
        label: componentLabels[key],
        teamCount: new Set(affectedTeams.map((team) => team.teamId)).size,
        reasons,
      };
    })
    .filter(({ teamCount }) => teamCount > 0);
}

function isNonIdentifierReason(reason: string) {
  // Market coverage already identifies missing players. Keep this panel focused
  // on component-level causes instead of exposing player/canonical identifiers.
  return (
    !/\b(?:id|ids|identifier|identifiers)\b/i.test(reason) &&
    !/(?:canonical|provider|player)[\s_-]*(?:player[\s_-]*)?id(?:s)?\b/i.test(reason)
  );
}

function formatWeight(val: number) {
  if (val <= 1) return (val * 100).toFixed(0);
  return val.toFixed(0);
}