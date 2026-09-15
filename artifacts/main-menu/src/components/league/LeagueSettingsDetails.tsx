import type { LeagueOverview } from "@workspace/api-client-react";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function numeric(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

export function LeagueSettingsDetails({ league }: { league: LeagueOverview["league"] }) {
  const settings = league.settings;
  const values = object(settings.values);
  const scoring = object(values.scoringSettings ?? values.scoring_settings);
  const rawPositions = values.rosterPositions ?? values.roster_positions;
  const positions = Array.isArray(rawPositions)
    ? rawPositions.filter((position): position is string => typeof position === "string")
    : [];
  const starters = positions.filter(position =>
    !["BN", "BENCH", "IR", "RESERVE", "TAXI"].includes(position.toUpperCase()));
  const flexPositions = starters.filter(position => position.includes("FLEX") || position === "OP");
  const normalizedSlots = [
    ["QB", settings.qbSlots], ["RB", settings.rbSlots], ["WR", settings.wrSlots],
    ["TE", settings.teSlots], ["FLEX", settings.flexSlots],
    ["K", settings.kSlots], ["DST", settings.defSlots],
  ].filter(([, count]) => typeof count === "number" && count > 0)
    .map(([position, count]) => `${position} × ${count}`);
  const teBonus = numeric(scoring.bonus_rec_te);
  const rows: Array<[string, string | number | null | undefined]> = [
    ["Teams", league.teamCount],
    ["Scoring", settings.scoringFormat],
    ["PPR", settings.pprValue],
    ["Superflex", typeof settings.superflex === "boolean" ? (settings.superflex ? "Yes" : "No") : null],
    ["Starting lineup", positions.length ? (starters.join(" · ") || "No starting slots recorded") : normalizedSlots.join(" · ") || null],
    ["Bench size", settings.benchSpots],
    ["Flex configuration", flexPositions.length ? flexPositions.join(" · ") : settings.flexSlots > 0 ? `${settings.flexSlots} flexible slots` : null],
    ["TE reception bonus", teBonus],
    ["Provider", league.provider],
    ["Provider ID", league.providerLeagueId],
  ];
  const scoringRules = Object.entries(scoring).filter(([, value]) => numeric(value) !== null);

  return (
    <div className="space-y-4">
      <dl className="space-y-3">
        {rows.filter(([, value]) => value !== null && value !== undefined && value !== "").map(([label, value]) => (
          <div key={label} className="flex items-start justify-between gap-3 text-sm">
            <dt className="text-muted-foreground shrink-0">{label}</dt>
            <dd className="font-medium text-right min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {scoringRules.length > 0 && (
        <details className="border-t pt-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Stored scoring rules</summary>
          <dl className="mt-3 space-y-2">
            {scoringRules.map(([key, value]) => (
              <div key={key} className="flex justify-between gap-3">
                <dt className="min-w-0 break-all font-mono text-xs">{key}</dt>
                <dd className="font-mono shrink-0">{String(value)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}