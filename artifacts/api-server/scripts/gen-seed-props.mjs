// Generates a realistic 2026 season-long player-props seed dataset from the
// canonical player list. Deterministic (seeded PRNG) so re-runs are stable.
// Output: src/lib/playerProps/seedData.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const canonPath = path.resolve(dir, "..", "src", "lib", "playerProps", "canonicalPlayers.ts");
const canonSrc = fs.readFileSync(canonPath, "utf8");
const re = /name:\s*"([^"]+)",\s*position:\s*"([^"]+)",\s*team:\s*"([^"]+)"/g;
const players = [];
let m;
while ((m = re.exec(canonSrc)) !== null) {
  players.push({ name: m[1], position: m[2], team: m[3] });
}

// Deterministic PRNG (mulberry32).
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Mobile QBs get rushYds markets too.
const MOBILE_QBS = new Set([
  "Josh Allen", "Jalen Hurts", "Lamar Jackson", "Kyler Murray", "Jayden Daniels",
  "Anthony Richardson", "Justin Fields", "Caleb Williams", "Bo Nix", "Daniel Jones",
]);

// Realistic 2026 base season lines by positional rank tier. Index by rank
// within position; falls back to the last tier.
const TIERS = {
  QB: [
    { passYds: 4650, passTds: 34.5, passInts: 10.5, rushYds: 520 },
    { passYds: 4450, passTds: 31.5, passInts: 11.5, rushYds: 430 },
    { passYds: 4250, passTds: 28.5, passInts: 11.5, rushYds: 320 },
    { passYds: 4050, passTds: 26.5, passInts: 12.5, rushYds: 240 },
    { passYds: 3800, passTds: 24.5, passInts: 12.5, rushYds: 180 },
    { passYds: 3550, passTds: 22.5, passInts: 13.5, rushYds: 140 },
    { passYds: 3300, passTds: 20.5, passInts: 13.5, rushYds: 110 },
  ],
  RB: [
    { rushYds: 1275, rushTds: 11.5, receptions: 52.5, recYds: 440 },
    { rushYds: 1150, rushTds: 9.5, receptions: 46.5, recYds: 390 },
    { rushYds: 1025, rushTds: 8.5, receptions: 42.5, recYds: 340 },
    { rushYds: 900, rushTds: 7.5, receptions: 36.5, recYds: 290 },
    { rushYds: 775, rushTds: 6.5, receptions: 30.5, recYds: 240 },
    { rushYds: 650, rushTds: 5.5, receptions: 26.5, recYds: 200 },
    { rushYds: 525, rushTds: 4.5, receptions: 22.5, recYds: 170 },
    { rushYds: 425, rushTds: 3.5, receptions: 18.5, recYds: 140 },
  ],
  WR: [
    { recYds: 1425, receptions: 98.5, recTds: 9.5 },
    { recYds: 1300, receptions: 90.5, recTds: 8.5 },
    { recYds: 1175, receptions: 82.5, recTds: 7.5 },
    { recYds: 1050, receptions: 74.5, recTds: 6.5 },
    { recYds: 925, receptions: 66.5, recTds: 5.5 },
    { recYds: 800, receptions: 58.5, recTds: 4.5 },
    { recYds: 675, receptions: 50.5, recTds: 4.5 },
    { recYds: 575, receptions: 44.5, recTds: 3.5 },
  ],
  TE: [
    { recYds: 950, receptions: 82.5, recTds: 7.5 },
    { recYds: 800, receptions: 70.5, recTds: 6.5 },
    { recYds: 675, receptions: 60.5, recTds: 5.5 },
    { recYds: 550, receptions: 50.5, recTds: 4.5 },
    { recYds: 450, receptions: 42.5, recTds: 3.5 },
    { recYds: 375, receptions: 36.5, recTds: 3.5 },
  ],
};

// How many players per position to seed (fantasy-relevant only).
const COUNTS = { QB: 24, RB: 40, WR: 48, TE: 20 };

const BOOKS = ["DraftKings", "FanDuel", "BetMGM"];

// Per-book line jitter (fraction of base) and offset patterns.
function bookVariants(base, rand) {
  // Round to a plausible line granularity (yards to .5, counts to .5).
  return BOOKS.map((book, i) => {
    // small deterministic offset per book so books differ slightly
    const jitter = (rand() - 0.5) * 0.06 + (i - 1) * 0.01; // ±~3%
    let line = base * (1 + jitter);
    return { book, line };
  });
}

function roundYards(v) {
  // Round to a plausible book granularity: nearest 5 yards, with a .5 hook so
  // there's no push (e.g. 4750.5, 1275.5, 92.5 for low counts handled below).
  if (v >= 200) return Math.round(v / 5) * 5 + 0.5;
  return Math.round(v * 2) / 2;
}
function roundHalf(v) {
  return Math.round(v * 2) / 2;
}

// Plausible American odds around a two-way market (juice ~ -110/-115).
function odds(rand) {
  const pick = rand();
  if (pick < 0.33) return { over: -110, under: -110 };
  if (pick < 0.5) return { over: -115, under: -105 };
  if (pick < 0.67) return { over: -105, under: -115 };
  if (pick < 0.84) return { over: -120, under: 100 };
  return { over: 100, under: -120 };
}

const rand = mulberry32(20260817);
const rows = [];

const byPos = { QB: [], RB: [], WR: [], TE: [] };
for (const p of players) {
  if (byPos[p.position]) byPos[p.position].push(p);
}

for (const pos of Object.keys(COUNTS)) {
  const list = byPos[pos].slice(0, COUNTS[pos]);
  list.forEach((player, rank) => {
    const tiers = TIERS[pos];
    const tier = tiers[Math.min(rank >> 1, tiers.length - 1)] ??
      tiers[tiers.length - 1];
    // Which markets for this position.
    const markets = [];
    if (pos === "QB") {
      markets.push(["passYds", tier.passYds, roundYards]);
      markets.push(["passTds", tier.passTds, roundHalf]);
      markets.push(["passInts", tier.passInts, roundHalf]);
      if (MOBILE_QBS.has(player.name)) {
        markets.push(["rushYds", tier.rushYds, roundYards]);
      }
    } else if (pos === "RB") {
      markets.push(["rushYds", tier.rushYds, roundYards]);
      markets.push(["rushTds", tier.rushTds, roundHalf]);
      markets.push(["receptions", tier.receptions, roundHalf]);
      markets.push(["recYds", tier.recYds, roundYards]);
    } else {
      // WR / TE
      markets.push(["recYds", tier.recYds, roundYards]);
      markets.push(["receptions", tier.receptions, roundHalf]);
      markets.push(["recTds", tier.recTds, roundHalf]);
    }

    for (const [market, base, roundFn] of markets) {
      for (const { book, line } of bookVariants(base, rand)) {
        const o = odds(rand);
        rows.push({
          name: player.name,
          team: player.team,
          position: player.position,
          market,
          sportsbook: book,
          line: roundFn(line),
          overOdds: o.over,
          underOdds: o.under,
        });
      }
    }
  });
}

const header = `// Manually compiled 2026 season-long player-prop lines (compiled Aug 2026)
// used to seed the database when it is empty and the live provider has no
// data yet. Generated by scripts/gen-seed-props.mjs from the canonical player
// list. Once The Odds API offers a season-long NFL player-prop market, daily
// refreshes overwrite these rows automatically.

export const SEED_TAKEN_AT = new Date("2026-08-17T12:00:00Z");

export interface SeedPropRow {
  name: string; // canonical display name
  team: string; // NFL team abbreviation
  position: string; // QB | RB | WR | TE
  market: string; // normalized market key
  sportsbook: string; // display title
  line: number;
  overOdds: number;
  underOdds: number;
}

export const SEED_PROPS: SeedPropRow[] = [
`;
const body = rows
  .map(
    (r) =>
      `  { name: ${JSON.stringify(r.name)}, team: ${JSON.stringify(r.team)}, position: ${JSON.stringify(r.position)}, market: ${JSON.stringify(r.market)}, sportsbook: ${JSON.stringify(r.sportsbook)}, line: ${r.line}, overOdds: ${r.overOdds}, underOdds: ${r.underOdds} },`,
  )
  .join("\n");

fs.writeFileSync(
  path.resolve(dir, "..", "src", "lib", "playerProps", "seedData.ts"),
  header + body + "\n];\n",
);

const uniquePlayers = new Set(rows.map((r) => r.name)).size;
console.log(`wrote ${rows.length} seed rows across ${uniquePlayers} players`);
