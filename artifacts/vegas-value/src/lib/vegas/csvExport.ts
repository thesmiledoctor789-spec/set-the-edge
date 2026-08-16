// Vegas Value rankings CSV export (PREMIUM).
//
// Header + columns:
//   rank,name,position,team,vegasFantasyPoints,vegasOverallRank,
//   vegasPositionRank,platformAdp,adpDifference,tier
//
// IMPORTANT: the header must import cleanly into Redraft Assistant's
// parseRankingsCsv (artifacts/redraft/src/lib/profile/rankingsCsv.ts), which
// requires a `rank` column (RANK_HEADERS) and a `name`/`player` column
// (NAME_HEADERS), and disambiguates by `position`/`team`. Our header uses
// exactly `rank`, `name`, `position`, `team`, so Redraft re-sorts by `rank`
// and matches by normalized name (+ pos/team). Extra columns are ignored by
// the importer.
import type { BoardPlayer } from "@/lib/vegas/board";
import type { PlatformId } from "@/lib/market/marketModels";

export const CSV_HEADERS = [
  "rank",
  "name",
  "position",
  "team",
  "vegasFantasyPoints",
  "vegasOverallRank",
  "vegasPositionRank",
  "platformAdp",
  "adpDifference",
  "tier",
] as const;

function escape(value: string | number | null): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Serialize a board to CSV rows for the premium Draft Profile. Export order is
 * VEGAS DRAFT VALUE (VOR) — the "how should I draft?" ordering — not the pure
 * Vegas projection rank. The `rank` column is a fresh 1..N sequence in that
 * draft-value order so Redraft imports a clean ordering; the pure Vegas
 * projection ranks are preserved in the vegasOverallRank/vegasPositionRank
 * columns. `platformAdp`/`adpDifference` come from the focus platform.
 */
export function buildRankingsCsv(
  board: BoardPlayer[],
  focusPlatform: PlatformId,
): string {
  const ordered = [...board].sort(
    (a, b) => a.draftValueOverallRank - b.draftValueOverallRank,
  );
  const rows: (string | number | null)[][] = ordered.map((p, i) => {
    const cmp = p.comparisons[focusPlatform];
    return [
      i + 1,
      p.name,
      p.position,
      p.nflTeam,
      Math.round(p.fantasyPoints * 10) / 10,
      p.overallRank,
      p.positionRank,
      cmp?.platformAdp ?? "",
      cmp?.difference ?? "",
      cmp?.tier ?? "",
    ];
  });
  return [CSV_HEADERS, ...rows]
    .map((row) => row.map(escape).join(","))
    .join("\n");
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
