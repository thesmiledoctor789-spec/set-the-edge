/**
 * One-time utility: download NFL season-long player betting props from
 * FanDuel's public site JSON and export season_player_props.xlsx.
 *
 * NOTE: DraftKings blocks datacenter IPs (Akamai 403) — FanDuel only.
 *
 * Run: node --experimental-strip-types scripts/downloadSeasonProps.ts
 */
import { writeFileSync } from "node:fs";
import * as XLSX from "xlsx";

const FD_URL =
  "https://sbapi.nj.sportsbook.fanduel.com/api/content-managed-page?page=CUSTOM&customPageId=nfl&pbHorizontal=false&_ak=FhMFpcPWXMeyZxOx&timezone=America%2FNew_York";
const SLEEPER_PLAYERS_URL = "https://api.sleeper.app/v1/players/nfl";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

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

  // Sleeper lookup for position/team by normalized name.
  const byName = new Map<string, any[]>();
  for (const p of Object.values(sleeperPlayers)) {
    if (!p.full_name || !p.position) continue;
    const key = normName(p.full_name);
    const arr = byName.get(key) ?? [];
    arr.push(p);
    byName.set(key, arr);
  }
  const byLastName = new Map<string, any[]>();
  for (const p of Object.values(sleeperPlayers)) {
    if (!p.full_name || !p.position) continue;
    const parts = normName(p.full_name).split(" ");
    const last = parts[parts.length - 1];
    if (!last) continue;
    const arr = byLastName.get(last) ?? [];
    arr.push(p);
    byLastName.set(last, arr);
  }
  const pickActive = (cands: any[]): any | undefined => {
    if (cands.length === 1) return cands[0];
    const active = cands.filter((p) => p.status === "Active" && p.team);
    return active.length === 1 ? active[0] : undefined;
  };
  const lookupPlayer = (name: string): any | undefined => {
    const cands = byName.get(normName(name));
    if (cands && cands.length > 0) {
      return pickActive(cands) ?? cands[0];
    }
    // Fallback: FD sometimes uses nickname first names ("Pat Surtain", "Riq Woolen")
    // or spelling variants — match by last name when it resolves to one active player.
    const parts = normName(name).split(" ");
    const last = parts[parts.length - 1];
    const lastCands = byLastName.get(last);
    if (lastCands) return pickActive(lastCands);
    return undefined;
  };

  type PlayerRow = Record<string, string | number>;
  const rows = new Map<string, PlayerRow>(); // key: normalized name
  const errors: Array<Record<string, string>> = [];
  const marketTypesSeen = new Set<string>();
  const ouColumns = new Set<string>();
  const awardColumns = new Set<string>();

  const getRow = (playerName: string): PlayerRow => {
    const key = normName(playerName);
    let row = rows.get(key);
    if (!row) {
      const sp = lookupPlayer(playerName);
      if (!sp) {
        errors.push({ Player: playerName, Issue: "No Sleeper match for position/team" });
      }
      row = {
        "Player Name": playerName,
        Position: sp?.position ?? "",
        Team: sp?.team ?? "",
        Sportsbook: "FanDuel",
      };
      rows.set(key, row);
    }
    return row;
  };

  // 1) Per-player Over/Under season markets: "<Player> Regular Season <Stat> 2026-27"
  const ouRe = /^(.+?)\s+Regular Season\s+(.+?)\s+(\d{4}-\d{2})$/;
  // 2) Award/list futures where each runner is a player.
  const awardNames = [
    "AP NFL Regular Season MVP",
    "AP NFL Offensive Player Of The Year",
    "AP NFL Defensive Player Of The Year",
    "AP NFL Offensive Rookie Of The Year",
    "AP NFL Defensive Rookie Of The Year",
    "AP NFL Comeback Player of the Year",
    "Regular Season MVP",
  ];

  for (const m of Object.values(markets)) {
    const name = m.marketName ?? "";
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
    if (ou) {
      const [, playerName, stat] = ou;
      const runners = m.runners ?? [];
      const isOuMarket = runners.some((r) => /\b(Over|Under)\s+[\d.]+$/.test(r.runnerName));
      if (!isOuMarket) {
        // List-style season market (e.g. "Most Regular Season Rookie Receiving Yards"):
        // each runner is a player.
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
      // Skip team/rookie aggregate markets that aren't a single player (heuristic: runner names start with player name)
      marketTypesSeen.add(`Regular Season ${stat}`);
      const row = getRow(playerName);
      let line = "";
      let over = "";
      let under = "";
      for (const r of m.runners ?? []) {
        const rm = /\b(Over|Under)\s+([\d.]+)$/.exec(r.runnerName);
        if (!rm) {
          errors.push({ Player: playerName, Issue: `Unparsed runner "${r.runnerName}" in "${name}"` });
          continue;
        }
        line = rm[2];
        const odds = fmtAmerican(r.winRunnerOdds?.americanDisplayOdds?.americanOdds);
        if (rm[1] === "Over") over = odds;
        else under = odds;
      }
      const base = `FanDuel ${stat}`;
      row[`${base} Line`] = line;
      row[`${base} Over Odds`] = over;
      row[`${base} Under Odds`] = under;
      ouColumns.add(`${base} Line`);
      ouColumns.add(`${base} Over Odds`);
      ouColumns.add(`${base} Under Odds`);
      continue;
    }

  }

  if (rows.size === 0) {
    throw new Error("No season-long player markets found on the FanDuel NFL page — layout may have changed.");
  }

  // Build Season Props sheet.
  const fixedCols = ["Player Name", "Position", "Team", "Sportsbook"];
  const statCols = [...ouColumns].sort();
  const awdCols = [...awardColumns].sort();
  const header = [...fixedCols, ...statCols, ...awdCols];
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
      ["API Used", "FanDuel site JSON (sbapi.nj.sportsbook.fanduel.com content-managed-page)"],
      ["Sportsbooks Downloaded", "FanDuel (DraftKings unreachable: Akamai 403 blocks datacenter IPs)"],
      ["Markets Downloaded", [...marketTypesSeen].sort().join("; ")],
      ["Total Players", rows.size],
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

  const buf = XLSX.write(wb, { bookType: "xlsx", type: "buffer" });
  writeFileSync("season_player_props.xlsx", buf);
  console.log(
    `Wrote season_player_props.xlsx — ${rows.size} players, ${header.length} columns, ${errors.length} error rows`
  );
  console.log("Market types:", [...marketTypesSeen].sort().join(" | "));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
