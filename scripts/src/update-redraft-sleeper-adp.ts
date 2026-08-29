import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

interface LocalPlayer {
  playerId: string;
  name: string;
  position: string;
}

interface SleeperRow {
  player?: {
    first_name?: string;
    last_name?: string;
    position?: string;
  };
  stats?: Record<string, number | null>;
}

const workspaceRoot = fileURLToPath(new URL("../../", import.meta.url));
const poolPath = `${workspaceRoot}artifacts/redraft/src/lib/draft/mockPlayers.ts`;
const snapshotPath = `${workspaceRoot}artifacts/redraft/src/lib/market/sleeperAdpSnapshot.ts`;

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\.?$/g, "")
    .replace(/[^a-z]/g, "");
}

function initialLastKey(name: string): string | null {
  const tokens = name
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\.?$/g, "")
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z]/g, ""))
    .filter(Boolean);
  return tokens.length < 2
    ? null
    : `${tokens[0][0]}.${tokens[tokens.length - 1]}`;
}

function addUnambiguous(
  map: Map<string, string | null>,
  key: string,
  playerId: string,
): void {
  map.set(key, map.has(key) ? null : playerId);
}

const poolSource = await readFile(poolPath, "utf8");
const players: LocalPlayer[] = [
  ...poolSource.matchAll(
    /\{ playerId: "([^"]+)", name: "([^"]+)", position: "([^"]+)"/g,
  ),
].map((match) => ({
  playerId: match[1],
  name: match[2],
  position: match[3],
}));

const exact = new Map<string, string | null>();
const initialLast = new Map<string, string | null>();
for (const player of players) {
  addUnambiguous(
    exact,
    `${normalizeName(player.name)}|${player.position}`,
    player.playerId,
  );
  const shortName = initialLastKey(player.name);
  if (shortName) {
    addUnambiguous(
      initialLast,
      `${shortName}|${player.position}`,
      player.playerId,
    );
  }
}

const params = new URLSearchParams({
  season_type: "regular",
  order_by: "adp_ppr",
});
for (const position of ["QB", "RB", "WR", "TE"]) {
  params.append("position[]", position);
}
const response = await fetch(
  `https://api.sleeper.com/projections/nfl/2026?${params}`,
);
if (!response.ok) {
  throw new Error(`Sleeper projections request failed (${response.status})`);
}
const rows = (await response.json()) as SleeperRow[];
const values = new Map<string, number>();
for (const row of rows) {
  const providerPlayer = row.player;
  const position = providerPlayer?.position?.toUpperCase();
  const name =
    `${providerPlayer?.first_name ?? ""} ${providerPlayer?.last_name ?? ""}`.trim();
  const adp = row.stats?.adp_ppr;
  if (!position || !name || typeof adp !== "number" || adp <= 0 || adp >= 900) {
    continue;
  }
  const exactMatch = exact.get(`${normalizeName(name)}|${position}`);
  const shortName = initialLastKey(name);
  const playerId =
    exactMatch ??
    (shortName ? initialLast.get(`${shortName}|${position}`) : null);
  if (playerId && !values.has(playerId)) values.set(playerId, adp);
}

const tupleBlock = [
  "const FRESH_SLEEPER_PPR_ADP: ReadonlyArray<readonly [string, number]> = [",
  ...players.flatMap((player) => {
    const adp = values.get(player.playerId);
    return adp === undefined
      ? []
      : [`  [${JSON.stringify(player.playerId)}, ${adp}],`];
  }),
  "];",
].join("\n");

const today = new Date().toISOString().slice(0, 10);
let snapshot = await readFile(snapshotPath, "utf8");
snapshot = snapshot
  .replace(
    /export const SLEEPER_PPR_SNAPSHOT_UPDATED = "[^"]+";/,
    `export const SLEEPER_PPR_SNAPSHOT_UPDATED = "${today}";`,
  )
  .replace(
    /const FRESH_SLEEPER_PPR_ADP:[\s\S]*?\n\];/,
    tupleBlock,
  );
await writeFile(snapshotPath, snapshot);
console.log(`Updated ${values.size} Sleeper PPR ADP entries (${today}).`);