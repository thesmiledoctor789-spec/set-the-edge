import React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { AlertCircle, Info } from "lucide-react";
import { MarketValueMetadata, PowerRankingsResponse, LeagueOverview } from "@workspace/api-client-react";
import { MarketValueCoverageInfo } from "./MarketValueCoverageInfo";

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
          genericMissingMessage,
          ...serverReasons,
        ]
      : serverReasons.length > 0
        ? serverReasons
        : marketValues?.latestAttempt?.error || marketValues?.latestFailure?.error
          ? [
              `The latest market-value refresh failed: ${marketValues.latestAttempt?.error || marketValues.latestFailure?.error}`,
            ]
          : [];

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

function formatWeight(val: number) {
  if (val <= 1) return (val * 100).toFixed(0);
  return val.toFixed(0);
}