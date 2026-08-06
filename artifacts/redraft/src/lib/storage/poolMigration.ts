// One-time localStorage migration: the Aug 2026 consensus ADP refresh
// rebuilt the player pool and reassigned playerIds (p001..p373), so any
// persisted data keyed by the OLD ids (draft profile preferences, saved
// profile templates, imported/synced market datasets) must be remapped by
// player name before anything reads it. Runs once, guarded by a flag key.
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";

const FLAG_KEY = "draftiqu.poolMigration.2026adp";
const PROFILES_KEY = "draftiqu.draftProfiles.v2";
const MARKET_KEY = "draftiqu.marketData.v1";

/** Old playerId -> player name (2025 curated pool, pre-refresh). */
const LEGACY_POOL: Record<string, string> = {
  p001: "Bijan Robinson",
  p002: "Jahmyr Gibbs",
  p003: "Ja'Marr Chase",
  p004: "Puka Nacua",
  p005: "Jaxon Smith-Njigba",
  p006: "Jonathan Taylor",
  p007: "Christian McCaffrey",
  p008: "Amon-Ra St. Brown",
  p009: "CeeDee Lamb",
  p010: "Justin Jefferson",
  p011: "James Cook III",
  p012: "Ashton Jeanty",
  p013: "De'Von Achane",
  p014: "Saquon Barkley",
  p015: "Kenneth Walker III",
  p016: "Omarion Hampton",
  p017: "Malik Nabers",
  p018: "Derrick Henry",
  p019: "Chase Brown",
  p020: "Rashee Rice",
  p021: "Drake London",
  p022: "Brock Bowers",
  p023: "Jeremiyah Love",
  p024: "Trey McBride",
  p025: "George Pickens",
  p026: "Nico Collins",
  p027: "Josh Jacobs",
  p028: "A.J. Brown",
  p029: "Josh Allen",
  p030: "Travis Etienne Jr.",
  p031: "Breece Hall",
  p032: "DeVonta Smith",
  p033: "Chris Olave",
  p034: "Tetairoa McMillan",
  p035: "Kyren Williams",
  p036: "Tee Higgins",
  p037: "Javonte Williams",
  p038: "Garrett Wilson",
  p039: "Zay Flowers",
  p040: "Emeka Egbuka",
  p041: "Ladd McConkey",
  p042: "Bucky Irving",
  p043: "Luther Burden III",
  p044: "Mike Evans",
  p045: "TreVeyon Henderson",
  p046: "Colston Loveland",
  p047: "Cam Skattebo",
  p048: "Jameson Williams",
  p049: "David Montgomery",
  p050: "Jaylen Waddle",
  p051: "Terry McLaurin",
  p052: "Davante Adams",
  p053: "DJ Moore",
  p054: "Lamar Jackson",
  p055: "Quinshon Judkins",
  p056: "D'Andre Swift",
  p057: "Rome Odunze",
  p058: "Jadarian Price",
  p059: "Christian Watson",
  p060: "Bhayshul Tuten",
  p061: "Carnell Tate",
  p062: "Joe Burrow",
  p063: "Jordyn Tyson",
  p064: "Brian Thomas Jr.",
  p065: "Jayden Daniels",
  p066: "Marvin Harrison Jr.",
  p067: "Tyler Warren",
  p068: "Chuba Hubbard",
  p069: "Jalen Hurts",
  p070: "Caleb Williams",
  p071: "Drake Maye",
  p072: "Alec Pierce",
  p073: "Makai Lemon",
  p074: "Rhamondre Stevenson",
  p075: "Parker Washington",
  p076: "Tony Pollard",
  p077: "DK Metcalf",
  p078: "Dak Prescott",
  p079: "Tucker Kraft",
  p080: "Courtland Sutton",
  p081: "Jaylen Warren",
  p082: "Jordan Addison",
  p083: "RJ Harvey",
  p084: "Jayden Reed",
  p085: "Trevor Lawrence",
  p086: "Michael Wilson",
  p087: "Justin Herbert",
  p088: "Jaxson Dart",
  p089: "Chris Godwin Jr.",
  p090: "Kyle Monangai",
  p091: "Rico Dowdle",
  p092: "Harold Fannin Jr.",
  p093: "Jakobi Meyers",
  p094: "Patrick Mahomes II",
  p095: "Quentin Johnston",
  p096: "Blake Corum",
  p097: "Brock Purdy",
  p098: "Sam LaPorta",
  p099: "Ricky Pearsall",
  p100: "Bo Nix",
  p101: "Josh Downs",
  p102: "J.K. Dobbins",
  p103: "Kyle Pitts Sr.",
  p104: "Matthew Stafford",
  p105: "Jared Goff",
  p106: "Kyler Murray",
  p107: "Matthew Golden",
  p108: "Jordan Love",
  p109: "Michael Pittman Jr.",
  p110: "Chris Rodriguez Jr.",
  p111: "Romeo Doubs",
  p112: "Tyler Shough",
  p113: "Jacory Croskey-Merritt",
  p114: "Xavier Worthy",
  p115: "KC Concepcion",
  p116: "Baker Mayfield",
  p117: "George Kittle",
  p118: "Wan'Dale Robinson",
  p119: "Oronde Gadsden II",
  p120: "Kenneth Gainwell",
  p121: "Jordan Mason",
  p122: "Aaron Jones Sr.",
  p123: "Rachaad White",
  p124: "Jayden Higgins",
  p125: "Jake Ferguson",
  p126: "Jonathon Brooks",
  p127: "Travis Kelce",
  p128: "Khalil Shakir",
  p129: "Mark Andrews",
  p130: "Jalen Coker",
  p131: "Tyrone Tracy Jr.",
  p132: "Malik Willis",
  p133: "Dalton Kincaid",
  p134: "Isaiah Likely",
  p135: "Dallas Goedert",
  p136: "Sam Darnold",
  p137: "Rashid Shaheed",
  p138: "Cam Ward",
  p139: "Omar Cooper Jr.",
  p140: "Jalen McMillan",
  p141: "Jonah Coleman",
  p142: "C.J. Stroud",
  p143: "Stefon Diggs",
  p144: "Jauan Jennings",
  p145: "Kenyon Sadiq",
  p146: "Daniel Jones",
  p147: "Keaton Mitchell",
  p148: "Woody Marks",
  p149: "Hunter Henry",
  p150: "Travis Hunter",
  p151: "Zach Charbonnet",
  p152: "Brenton Strange",
  p153: "Bryce Young",
  p154: "Chig Okonkwo",
  p155: "Isiah Pacheco",
  p156: "Denzel Boston",
  p157: "Juwan Johnson",
  p158: "Tyler Allgeier",
  p159: "Jalen Nailor",
  p160: "Tre Tucker",
  p161: "Tyjae Spears",
  p162: "T.J. Hockenson",
  p163: "Antonio Williams",
  p164: "De'Zhaun Stribling",
  p165: "Fernando Mendoza",
  p166: "Brian Robinson Jr.",
  p167: "Isaac TeSlaa",
  p168: "Brandon Aiyuk",
  p169: "Dylan Sampson",
  p170: "AJ Barner",
  p171: "Dalton Schultz",
  p172: "Deebo Samuel Sr.",
  p173: "Nick Singleton",
  p174: "Jacoby Brissett",
  p175: "Jerry Jeudy",
  p176: "Mike Washington Jr.",
  p177: "Geno Smith",
  p178: "Calvin Ridley",
  p179: "Tank Bigsby",
  p180: "Tre' Harris",
  p181: "Emmett Johnson",
  p182: "Gunnar Helm",
  p183: "Germie Bernard",
  p184: "Alvin Kamara",
  p185: "Cade Otton",
  p186: "Ryan Flournoy",
  p187: "Tyreek Hill",
  p188: "Chris Bell",
  p189: "Eli Stowers",
  p190: "Kaytron Allen",
  p191: "Aaron Rodgers",
  p192: "Emanuel Wilson",
  p193: "Pat Freiermuth",
  p194: "Kayshon Boutte",
  p195: "Braelon Allen",
  p196: "Tank Dell",
  p197: "Malik Washington",
  p198: "Zachariah Branch",
  p199: "Ray Davis",
  p200: "David Njoku",
};

function buildIdMap(): Map<string, string> {
  const nameToNewId = new Map<string, string>(
    MOCK_PLAYERS.map((p) => [p.name, p.playerId]),
  );
  const idMap = new Map<string, string>();
  for (const [oldId, name] of Object.entries(LEGACY_POOL)) {
    const newId = nameToNewId.get(name);
    // Same id for the same player is a no-op but harmless to record.
    if (newId) idMap.set(oldId, newId);
  }
  return idMap;
}

type Json = Record<string, unknown>;

function remapPlayersRecord(
  players: unknown,
  idMap: Map<string, string>,
): Json {
  if (!players || typeof players !== "object") return {};
  const out: Json = {};
  for (const [oldId, pref] of Object.entries(players as Json)) {
    const newId = idMap.get(oldId);
    // Drop prefs for players no longer in the pool.
    if (newId) out[newId] = pref;
  }
  return out;
}

/** Remap an ordered ranking list of playerIds; drop ids no longer in pool. */
function remapRankings(rankings: unknown, idMap: Map<string, string>): string[] {
  if (!Array.isArray(rankings)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const oldId of rankings) {
    if (typeof oldId !== "string") continue;
    const newId = idMap.get(oldId);
    if (newId && !seen.has(newId)) {
      seen.add(newId);
      out.push(newId);
    }
  }
  return out;
}

function migrateProfileRecord(profile: Json, idMap: Map<string, string>): void {
  profile.players = remapPlayersRecord(profile.players, idMap);
  if ("rankings" in profile) {
    profile.rankings = remapRankings(profile.rankings, idMap);
  }
}

function migrateProfiles(idMap: Map<string, string>): void {
  const raw = localStorage.getItem(PROFILES_KEY);
  if (!raw) return;
  const lib = JSON.parse(raw) as Json;
  const byLeague = lib.byLeague as Json | undefined;
  if (byLeague && typeof byLeague === "object") {
    for (const profile of Object.values(byLeague)) {
      if (profile && typeof profile === "object") {
        migrateProfileRecord(profile as Json, idMap);
      }
    }
  }
  const saved = lib.saved as Json | undefined;
  if (saved && typeof saved === "object") {
    for (const tpl of Object.values(saved)) {
      const profile = (tpl as Json | null)?.profile as Json | undefined;
      if (profile && typeof profile === "object") {
        migrateProfileRecord(profile, idMap);
      }
    }
  }
  localStorage.setItem(PROFILES_KEY, JSON.stringify(lib));
}

function migrateMarketData(idMap: Map<string, string>): void {
  const raw = localStorage.getItem(MARKET_KEY);
  if (!raw) return;
  const store = JSON.parse(raw) as Json;
  const nameById = new Map(MOCK_PLAYERS.map((p) => [p.playerId, p.name]));
  for (const dataset of Object.values(store)) {
    const entries = (dataset as Json | null)?.entries;
    if (!Array.isArray(entries)) continue;
    (dataset as Json).entries = entries.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const oldId = (entry as Json).playerId;
      const newId = typeof oldId === "string" ? idMap.get(oldId) : undefined;
      if (!newId) return []; // player left the pool — drop the row
      return [{ ...(entry as Json), playerId: newId, name: nameById.get(newId) }];
    });
  }
  localStorage.setItem(MARKET_KEY, JSON.stringify(store));
}

/** Idempotent; safe to call on every boot. Must run before any store reads. */
export function runPoolMigration(): void {
  try {
    if (localStorage.getItem(FLAG_KEY)) return;
    const idMap = buildIdMap();
    try {
      migrateProfiles(idMap);
    } catch {
      // Malformed store — the sanitizers will rebuild it; nothing to remap.
    }
    try {
      migrateMarketData(idMap);
    } catch {
      // Same: never block boot on a corrupt record.
    }
    localStorage.setItem(FLAG_KEY, new Date().toISOString());
  } catch {
    // localStorage unavailable (SSR/tests) — nothing persisted to migrate.
  }
}
