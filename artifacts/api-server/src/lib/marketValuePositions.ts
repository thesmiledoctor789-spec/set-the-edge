/**
 * Market-value exclusion is separate from lineup eligibility. Unknown or mixed
 * skill-position eligibility must not accidentally exempt a required value.
 */
export function isMarketValueExcludedPosition(player: {
  position?: string | null;
  eligiblePositions?: readonly string[] | null;
}): boolean {
  const positions = [player.position, ...(player.eligiblePositions ?? [])]
    .filter((position): position is string => typeof position === "string" && position.trim().length > 0)
    .map((position) => position.trim().toUpperCase());
  return positions.length > 0 && positions.every((position) =>
    ["K", "PK", "DEF", "DST", "D/ST", "D-ST"].includes(position),
  );
}