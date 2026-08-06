/**
 * One-time utility: download latest NFL season projections from Sleeper
 * and export sleeper_projections.csv (Excel-ready).
 *
 * Run: npx tsx scripts/downloadSleeperProjections.ts
 */
import { writeFileSync } from "node:fs";

const SEASON = new Date().getFullYear(); // latest season
const PLAYERS_URL = "https://api.sleeper.app/v1/players/nfl";
const PROJECTIONS_URL = `https://api.sleeper.com/projections/nfl/${SEASON}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE&position[]=K&position[]=DEF&order_by=adp_ppr`;

interface ProjectionRow {
  player_id: string;
  player?: {
    first_name?: string;
    last_name?: string;
    position?: string;
    team?: string;
    age?: number;
    status?: string;
    metadata?: Record<string, unknown>;
  };
  stats?: Record<string, number>;
  team?: string;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json() as Promise<T>;
}

// Friendly names for the "at minimum" required stat columns; every other
// Sleeper stat key gets its own raw-named column appended after these.
const NAMED_STATS: Array<[header: string, key: string]> = [
  ["Projected Fantasy Points", "pts_ppr"],
  ["Passing Attempts", "pass_att"],
  ["Passing Completions", "pass_cmp"],
  ["Passing Yards", "pass_yd"],
  ["Passing TD", "pass_td"],
  ["Interceptions", "pass_int"],
  ["Rushing Attempts", "rush_att"],
  ["Rushing Yards", "rush_yd"],
  ["Rushing TD", "rush_td"],
  ["Receptions", "rec"],
  ["Receiving Targets", "rec_tgt"],
  ["Receiving Yards", "rec_yd"],
  ["Receiving TD", "rec_td"],
  ["Fumbles Lost", "fum_lost"],
  ["Two Point Conversions", "pass_2pt"],
  ["Field Goals", "fgm"],
  ["Extra Points", "xpm"],
  ["Defensive Sacks", "sack"],
  ["Defensive INT", "int"],
  ["Defensive Fumble Recoveries", "fum_rec"],
  ["Defensive TD", "def_td"],
  ["Defensive Points Allowed", "pts_allow"],
];

function csvEscape(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function main() {
  console.log(`Fetching Sleeper ${SEASON} season projections...`);
  const [projections, players] = await Promise.all([
    fetchJson<ProjectionRow[]>(PROJECTIONS_URL),
    fetchJson<Record<string, any>>(PLAYERS_URL),
  ]);
  console.log(`Projections: ${projections.length} rows; player DB: ${Object.keys(players).length} entries`);

  // Collect every stat key Sleeper exposes.
  const namedKeys = new Set(NAMED_STATS.map(([, k]) => k));
  const extraKeys = new Set<string>();
  for (const row of projections) {
    for (const k of Object.keys(row.stats ?? {})) {
      if (!namedKeys.has(k) && !k.startsWith("adp_")) extraKeys.add(k);
    }
  }
  const sortedExtras = [...extraKeys].sort();

  const header = [
    "Player ID",
    "First Name",
    "Last Name",
    "Full Name",
    "Position",
    "Team",
    "Bye Week",
    "Age",
    "Status",
    "ADP",
    ...NAMED_STATS.map(([h]) => h),
    ...sortedExtras,
  ];

  const lines = [header.map(csvEscape).join(",")];

  for (const row of projections) {
    const stats = row.stats ?? {};
    const dbPlayer = players[row.player_id] ?? {};
    const p = row.player ?? {};
    const first = p.first_name ?? dbPlayer.first_name ?? "";
    const last = p.last_name ?? dbPlayer.last_name ?? "";
    const fullName = dbPlayer.full_name ?? [first, last].filter(Boolean).join(" ");
    const team = row.team ?? p.team ?? dbPlayer.team ?? "";
    const byeWeek =
      (p.metadata as any)?.bye_week ??
      dbPlayer.metadata?.bye_week ??
      "";
    const adp = stats.adp_ppr ?? stats.adp_half_ppr ?? stats.adp_std ?? stats.adp_2qb ?? "";

    const cells = [
      row.player_id,
      first,
      last,
      fullName,
      p.position ?? dbPlayer.position ?? "",
      team,
      byeWeek,
      p.age ?? dbPlayer.age ?? "",
      p.status ?? dbPlayer.status ?? "",
      adp,
      ...NAMED_STATS.map(([, k]) => stats[k] ?? ""),
      ...sortedExtras.map((k) => stats[k] ?? ""),
    ];
    lines.push(cells.map(csvEscape).join(","));
  }

  // BOM so Excel opens it with correct encoding immediately.
  writeFileSync("sleeper_projections.csv", "\uFEFF" + lines.join("\r\n"));
  console.log(`Wrote sleeper_projections.csv (${lines.length - 1} players, ${header.length} columns)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
