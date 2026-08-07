/**
 * One-time utility: download NFL season-long player betting props from
 * FanDuel's public site JSON, merge manually-entered DraftKings lines,
 * and export season_player_props.xlsx.
 *
 * - Offensive players only (defensive players excluded).
 * - Prop LINE totals only (no over/under odds). Award futures keep odds.
 *
 * Run: node --experimental-strip-types scripts/downloadSeasonProps.ts
 *   or: npm run download-season-props
 */
import { writeFileSync } from "node:fs";
import * as XLSX from "xlsx";

const FD_URL =
  "https://sbapi.nj.sportsbook.fanduel.com/api/content-managed-page?page=CUSTOM&customPageId=nfl&pbHorizontal=false&_ak=FhMFpcPWXMeyZxOx&timezone=America%2FNew_York";
const SLEEPER_PLAYERS_URL = "https://api.sleeper.app/v1/players/nfl";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

const OFFENSIVE_POSITIONS = new Set(["QB", "RB", "FB", "WR", "TE", "K"]);

// ---------------------------------------------------------------------------
// Manually entered DraftKings season props (user-provided, Aug 2026).
// null = market not offered (NA).
// ---------------------------------------------------------------------------
type DkPassing = [name: string, passYds: number | null, passTds: number | null];
const DK_PASSING: DkPassing[] = [
  ["Matthew Stafford", 3950, 30.5],
  ["C.J. Stroud", 3600, 22.5],
  ["Trevor Lawrence", 3775, 25.5],
  ["Jared Goff", 4100, 29.5],
  ["Baker Mayfield", 3600, 25.5],
  ["Tyler Shough", 3450, 20.5],
  ["Brock Purdy", 3800, 27.5],
  ["Sam Darnold", 3700, 23.5],
  ["Cam Ward", 3300, 19.5],
  ["Bryce Young", 3000, 20.5],
  ["Malik Willis", 2950, 14.5],
  ["Jaxson Dart", 3150, 19.5],
  ["Aaron Rodgers", 3150, 21.5],
  ["Dak Prescott", 4000, 27.5],
  ["Jayden Daniels", 3250, 21.5],
  ["Bo Nix", 3500, 24.5],
  ["Joe Burrow", 4000, 32.5],
  ["Lamar Jackson", 3250, 24.5],
  ["Caleb Williams", 3650, 24.5],
  ["Drake Maye", 3800, 26.5],
  ["Josh Allen", 3600, 24.5],
  ["Justin Herbert", 3650, 25.5],
  ["Jordan Love", 3550, 24.5],
  ["Jalen Hurts", 3250, 22.5],
  ["Fernando Mendoza", 2300, 12.5],
];

type DkReceiving = [name: string, rec: number | null, recYds: number | null, recTds: number | null];
const DK_RECEIVING: DkReceiving[] = [
  ["Mike Evans", 62.5, 825, 6.5],
  ["Romeo Doubs", null, 650, 4.5],
  ["DJ Moore", 59.5, 825, 6.5],
  ["Jahmyr Gibbs", 60.5, 450, 4.5],
  ["Michael Pittman", 70.5, 750, 4.5],
  ["Chris Olave", 82.5, 1025, 5.5],
  ["Tetairoa McMillan", 72.5, 950, 6.5],
  ["Garrett Wilson", 84.5, 1000, 4.5],
  ["Luther Burden", 64.5, 900, null],
  ["Khalil Shakir", null, 625, null],
  ["Jameson Williams", null, 900, 5.5],
  ["Rome Odunze", null, 800, 5.5],
  ["Courtland Sutton", null, 775, 6.5],
  ["Mark Andrews", null, 500, 6.5],
  ["Trey McBride", 97.5, 1000, 6.5],
  ["George Pickens", 75.5, 1000, 6.5],
  ["Puka Nacua", 109.5, 1325, 7.5],
  ["Terry McLaurin", 71.5, 925, 5.5],
  ["Dalton Kincaid", null, 550, 3.5],
  ["Nico Collins", 70.5, 1075, 6.5],
  ["Zay Flowers", 74.5, 1000, 5.5],
  ["Ladd McConkey", 70.5, 900, 5.5],
  ["DK Metcalf", 58.5, 825, 5.5],
  ["Christian Watson", 50.5, 775, 6.5],
  ["Colston Loveland", 69.5, 825, 5.5],
  ["Tyler Warren", 74.5, 775, 5.5],
  ["Jake Ferguson", 66.5, 525, 4.5],
  ["Emeka Egbuka", 70.5, 925, 6.5],
  ["Tee Higgins", 64.5, 875, 8.5],
  ["Davante Adams", 60.5, 775, 9.5],
  ["Kyle Pitts", 69.5, 775, 4.5],
  ["Marvin Harrison", null, 825, 5.5],
  ["Sam LaPorta", 61.5, 625, 4.5],
  ["George Kittle", null, null, 5.5],
  ["Tucker Kraft", null, 700, null],
  ["Harold Fannin", 71.5, 700, null],
  ["Jakobi Meyers", null, 700, null],
  ["Calvin Ridley", null, 575, 3.5],
  ["Dallas Goedert", null, 575, 4.5],
  ["Brian Thomas", null, 725, 4.5],
  ["Juwan Johnson", null, 575, null],
  ["Quentin Johnston", null, 650, null],
  ["Jayden Reed", null, 650, null],
  ["Tre Tucker", null, 575, null],
  ["Chris Godwin", null, 700, 4.5],
  ["Josh Downs", 67.5, 825, null],
  ["Jordan Addison", null, 675, null],
  ["DeVonta Smith", 79.5, 1050, 5.5],
  ["A.J. Brown", 78.5, 1125, 7.5],
  ["Michael Wilson", null, 725, null],
  ["Xavier Worthy", null, 650, null],
  ["Rashid Shaheed", null, 500, null],
  ["Wan'Dale Robinson", null, 700, null],
  ["Jayden Higgins", null, 575, null],
  ["Matthew Golden", null, 650, null],
  ["Parker Washington", null, 775, null],
  ["Jerry Jeudy", null, 625, null],
  ["De'Von Achane", 57.5, null, null],
  ["Brock Bowers", 82.5, 925, 7.5],
  ["Drake London", 89.5, 1100, 7.5],
  ["Jaxon Smith-Njigba", 101.5, 1325, 8.5],
  ["Justin Jefferson", 92.5, 1150, 6.5],
  ["Ja'Marr Chase", 108.5, 1325, 10.5],
  ["Amon-Ra St. Brown", 104.5, 1250, 9.5],
  ["Bijan Robinson", 65.5, 575, 3.5],
  ["Christian McCaffrey", 68.5, 575, 4.5],
  ["CeeDee Lamb", 91.5, 1200, 7.5],
  ["Makai Lemon", null, 650, null],
  ["Denzel Boston", null, 500, null],
  ["Jordyn Tyson", 58.5, 775, 4.5],
  ["Carnell Tate", 61.5, 775, 4.5],
  ["Omar Cooper", null, 500, null],
  ["KC Concepcion", null, 600, null],
  ["Stefon Diggs", null, 800, 4.5],
  ["Jaylen Waddle", 68.5, 900, 5.5],
  ["Travis Kelce", 66.5, 675, 4.5],
];

type DkRushing = [name: string, rushYds: number | null, rushTds: number | null];
const DK_RUSHING: DkRushing[] = [
  ["David Montgomery", 825, 7.5],
  ["Kenneth Walker", 950, 7.5],
  ["Jahmyr Gibbs", 1200, 12.5],
  ["Javonte Williams", 950, 9.5],
  ["Omarion Hampton", 950, 7.5],
  ["Kyren Williams", 1000, 9.5],
  ["Breece Hall", 900, 5.5],
  ["Chase Brown", 825, 5.5],
  ["D'Andre Swift", 800, 6.5],
  ["Jaxson Dart", 450, 5.5],
  ["Bhayshul Tuten", 725, null],
  ["Tony Pollard", 800, 5.5],
  ["Chuba Hubbard", 700, null],
  ["Blake Corum", 675, null],
  ["Aaron Jones", 550, null],
  ["Travis Etienne", 800, null],
  ["Jordan Mason", 650, null],
  ["Rhamondre Stevenson", 625, 5.5],
  ["Jacory Croskey-Merritt", 600, null],
  ["Quinshon Judkins", 900, null],
  ["Jaylen Warren", 625, null],
  ["Rico Dowdle", 625, null],
  ["De'Von Achane", 975, 5.5],
  ["TreVeyon Henderson", 700, 6.5],
  ["Kyle Monangai", 650, null],
  ["Cam Skattebo", 825, 6.5],
  ["J.K. Dobbins", 675, null],
  ["Ashton Jeanty", 975, 7.5],
  ["James Cook", 1250, 10.5],
  ["Jayden Daniels", 550, null],
  ["Jonathan Taylor", 1250, 11.5],
  ["Lamar Jackson", 575, 3.5],
  ["Drake Maye", 425, 3.5],
  ["Josh Allen", 500, 11.5],
  ["Saquon Barkley", 1100, 7.5],
  ["Derrick Henry", 1250, 12.5],
  ["Bijan Robinson", 1175, 8.5],
  ["Jalen Hurts", 425, 8.5],
  ["Christian McCaffrey", 975, 8.5],
  ["Jadarian Price", 725, null],
  ["Jeremiyah Love", 825, 5.5],
];

// ---------------------------------------------------------------------------

interface Runner {
  runnerName: string;
  runnerStatus: string;
  winRunnerOdds?: { americanDisplayOdds?: { americanOdds?: number } };
}
interface FdMarket {
  marketId: string;
  marketName: string;
  marketStatus: string;
  runners?: Runner[];
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json() as Promise<T>;
}

/** Normalize a player name for matching: lowercase, strip suffixes/periods/extra spaces. */
function normName(name: string): string {
  return name
    .replace(/\s*\([^)]*\)\s*/g, " ") // strip parentheticals like "(Rams)"
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/'/g, "")
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?$/g, "")
    .replace(/[^a-z ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function fmtAmerican(odds: number | undefined): string {
  if (odds === undefined || odds === null) return "";
  return odds > 0 ? `+${odds}` : String(odds);
}

async function main() {
  console.log("Fetching FanDuel NFL page + Sleeper player DB...");
  const [fdPage, sleeperPlayers] = await Promise.all([
    fetchJson<any>(FD_URL),
    fetchJson<Record<string, any>>(SLEEPER_PLAYERS_URL),
  ]);
  const markets: Record<string, FdMarket> = fdPage?.attachments?.markets ?? {};
  console.log(`FanDuel markets on page: ${Object.keys(markets).length}`);

  // Sleeper lookups for position/team.
  const byName = new Map<string, any[]>();
  const byLastName = new Map<string, any[]>();
  for (const p of Object.values(sleeperPlayers)) {
    if (!p.full_name || !p.position) continue;
    const key = normName(p.full_name);
    (byName.get(key) ?? byName.set(key, []).get(key)!).push(p);
    const parts = key.split(" ");
    const last = parts[parts.length - 1];
    if (last) (byLastName.get(last) ?? byLastName.set(last, []).get(last)!).push(p);
  }
  const pickActive = (cands: any[]): any | undefined => {
    if (cands.length === 1) return cands[0];
    const active = cands.filter((p) => p.status === "Active" && p.team);
    return active.length === 1 ? active[0] : undefined;
  };
  const lookupPlayer = (name: string): any | undefined => {
    const cands = byName.get(normName(name));
    if (cands && cands.length > 0) return pickActive(cands) ?? cands[0];
    const parts = normName(name).split(" ");
    const lastCands = byLastName.get(parts[parts.length - 1]);
    if (lastCands) return pickActive(lastCands);
    return undefined;
  };

  type PlayerRow = Record<string, string | number>;
  const rows = new Map<string, PlayerRow>();
  const errors: Array<Record<string, string>> = [];
  const marketTypesSeen = new Set<string>();
  const lineColumns = new Set<string>();
  const awardColumns = new Set<string>();

  const getRow = (playerName: string): PlayerRow => {
    const key = normName(playerName);
    let row = rows.get(key);
    if (!row) {
      const sp = lookupPlayer(playerName);
      if (!sp) errors.push({ Player: playerName, Issue: "No Sleeper match for position/team" });
      row = {
        "Player Name": playerName,
        Position: sp?.position ?? "",
        Team: sp?.team ?? "",
      };
      rows.set(key, row);
    }
    return row;
  };

  // ---- FanDuel: per-player Over/Under season markets + award list futures ----
  const ouRe = /^(.+?)\s+Regular Season\s+(.+?)\s+(\d{4}-\d{2})$/;
  const awardNames = [
    "AP NFL Regular Season MVP",
    "AP NFL Offensive Player Of The Year",
    "AP NFL Offensive Rookie Of The Year",
    "AP NFL Comeback Player of the Year",
    "Regular Season MVP",
  ];
  // Defensive awards are intentionally excluded (defensive players removed).
  const skipAwards = ["AP NFL Defensive Player Of The Year", "AP NFL Defensive Rookie Of The Year", "AP NFL Coach of the Year"];

  for (const m of Object.values(markets)) {
    const name = m.marketName ?? "";
    if (skipAwards.some((a) => name.startsWith(a))) continue;
    const award = awardNames.find((a) => name.startsWith(a));
    if (award) {
      marketTypesSeen.add(award);
      const col = `FanDuel ${award} Odds`;
      awardColumns.add(col);
      for (const r of m.runners ?? []) {
        if (r.runnerStatus !== "ACTIVE") continue;
        const row = getRow(r.runnerName);
        row[col] = fmtAmerican(r.winRunnerOdds?.americanDisplayOdds?.americanOdds);
      }
      continue;
    }
    const ou = ouRe.exec(name);
    if (!ou) continue;
    const [, playerName, stat] = ou;
    const runners = m.runners ?? [];
    const isOuMarket = runners.some((r) => /\b(Over|Under)\s+[\d.]+$/.test(r.runnerName));
    if (!isOuMarket) {
      // List-style season market (e.g. "Most Regular Season Rookie Receiving Yards").
      const listLabel = name.replace(/\s+\d{4}-\d{2}$/, "");
      marketTypesSeen.add(listLabel);
      const col = `FanDuel ${listLabel} Odds`;
      awardColumns.add(col);
      for (const r of runners) {
        if (r.runnerStatus !== "ACTIVE") continue;
        const row = getRow(r.runnerName);
        row[col] = fmtAmerican(r.winRunnerOdds?.americanDisplayOdds?.americanOdds);
      }
      continue;
    }
    marketTypesSeen.add(`Regular Season ${stat}`);
    const row = getRow(playerName);
    let line: string | number = "";
    for (const r of runners) {
      const rm = /\b(Over|Under)\s+([\d.]+)$/.exec(r.runnerName);
      if (!rm) {
        errors.push({ Player: playerName, Issue: `Unparsed runner "${r.runnerName}" in "${name}"` });
        continue;
      }
      line = Number(rm[2]);
    }
    const col = `FanDuel ${stat}`;
    row[col] = line;
    lineColumns.add(col);
  }

  // ---- DraftKings: manually entered lines ----
  const dkSet = (name: string, col: string, val: number | null) => {
    if (val === null) return;
    const row = getRow(name);
    row[col] = val;
    lineColumns.add(col);
  };
  for (const [name, yds, tds] of DK_PASSING) {
    dkSet(name, "DraftKings Passing Yards", yds);
    dkSet(name, "DraftKings Passing TDs", tds);
  }
  for (const [name, rec, yds, tds] of DK_RECEIVING) {
    dkSet(name, "DraftKings Receptions", rec);
    dkSet(name, "DraftKings Receiving Yards", yds);
    dkSet(name, "DraftKings Receiving TDs", tds);
  }
  for (const [name, yds, tds] of DK_RUSHING) {
    dkSet(name, "DraftKings Rushing Yards", yds);
    dkSet(name, "DraftKings Rushing TDs", tds);
  }
  marketTypesSeen.add("DraftKings season lines (manual entry)");

  // ---- Filter: offensive players only; drop rows with no data ----
  const fixedCols = ["Player Name", "Position", "Team"];
  for (const [key, row] of [...rows]) {
    const pos = String(row.Position ?? "");
    if (pos && !OFFENSIVE_POSITIONS.has(pos)) {
      rows.delete(key);
      continue;
    }
    const hasData = Object.keys(row).some((k) => !fixedCols.includes(k) && row[k] !== "");
    if (!hasData) rows.delete(key);
  }

  if (rows.size === 0) throw new Error("No season-long player markets found.");

  // Column order: FanDuel lines, DraftKings lines, awards.
  const fdCols = [...lineColumns].filter((c) => c.startsWith("FanDuel")).sort();
  const dkCols = [
    "DraftKings Passing Yards",
    "DraftKings Passing TDs",
    "DraftKings Rushing Yards",
    "DraftKings Rushing TDs",
    "DraftKings Receptions",
    "DraftKings Receiving Yards",
    "DraftKings Receiving TDs",
  ].filter((c) => lineColumns.has(c));
  const awdCols = [...awardColumns].sort();
  const header = [...fixedCols, ...fdCols, ...dkCols, ...awdCols];
  const dataRows = [...rows.values()].sort((a, b) =>
    String(a["Player Name"]).localeCompare(String(b["Player Name"]))
  );
  const aoa = [header, ...dataRows.map((r) => header.map((h) => r[h] ?? ""))];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Season Props");
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Export Time", new Date().toISOString()],
      ["API Used", "FanDuel site JSON (sbapi.nj.sportsbook.fanduel.com content-managed-page); DraftKings lines entered manually"],
      ["Sportsbooks Downloaded", "FanDuel (live), DraftKings (manual entry)"],
      ["Markets Downloaded", [...marketTypesSeen].sort().join("; ")],
      ["Total Players", rows.size],
      ["Notes", "Offensive players only; prop line totals only (no O/U odds); award futures show American odds"],
    ]),
    "Metadata"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet(
      errors.length
        ? [["Player", "Issue"], ...errors.map((e) => [e.Player, e.Issue])]
        : [["Player", "Issue"], ["(none)", ""]]
    ),
    "Errors"
  );

  writeFileSync("season_player_props.xlsx", XLSX.write(wb, { bookType: "xlsx", type: "buffer" }));
  console.log(
    `Wrote season_player_props.xlsx — ${rows.size} players, ${header.length} columns, ${errors.length} error rows`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
