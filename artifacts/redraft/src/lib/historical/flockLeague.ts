import type { League } from "@/lib/league";
import type { Draft, PlayerSeed } from "@/lib/draft/models";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { KICKER_PLAYERS, DST_PLAYERS } from "@/lib/draft/kdstSeed";
import { byeWeekForTeam } from "@/lib/draft/byeWeeks";
import { EMPTY_PROJECTION_STATS } from "@/lib/projections/types";
import {
  resolveYahooAdp,
  type YahooAdpImportReport,
} from "@/lib/market/yahooAdp";
import { draftMarketContext, resolveMarketData } from "@/lib/market/marketDataProvider";

export const FLOCK_LEAGUE_ID = "built-in-flock-league";
export const FLOCK_IMPORT_TIMESTAMP = "2026-08-23T19:51:48.000Z";

export const FLOCK_TEAM_NAMES: Record<number, string> = {
  1: "Sal Vetri",
  2: "Rome Fan #2",
  3: "Zoofuh Fan #1",
  4: "Corey FSE",
  5: "Jynxzi",
  6: "Devs / FlockFantasy",
  7: "Avery Domain",
  8: "Mason Flock",
  9: "Zach Land",
  10: "Nathan Domain",
  11: "Thomas & Nick Editors",
  12: "Sammy & Danny",
};

export const FLOCK_LEAGUE: League = {
  name: "Flock League",
  size: 12,
  scoring: "Full PPR",
  qbSlots: 1,
  rbSlots: 2,
  wrSlots: 2,
  teSlots: 1,
  flexSlots: 1,
  kSlots: 1,
  defSlots: 1,
  superflex: false,
  benchSpots: 6,
  passingTds: 4,
  passingYards: 25,
  rushYards: 10,
  receivingYards: 10,
  receptionPoints: 1,
  rushingTds: 6,
  receivingTds: 6,
  interceptions: -1,
  fumblesLost: -2,
  tePremium: false,
  tePremiumBonus: 0,
};

type FixtureCell = readonly [
  name: string,
  position: string,
  nflTeam: string,
];

// The rows below are the screenshot's displayed board rows, left-to-right by
// manager column. Even-numbered rounds are converted to chronological order by
// the builder, preserving the snake coordinates printed on the screenshot.
const FLOCK_BOARD_ROWS: readonly (readonly FixtureCell[])[] = [
  [
    ["Jahmyr Gibbs", "RB", "DET"],
    ["Bijan Robinson", "RB", "ATL"],
    ["Ja'Marr Chase", "WR", "CIN"],
    ["Puka Nacua", "WR", "LAR"],
    ["Jaxon Smith-Njigba", "WR", "SEA"],
    ["Christian McCaffrey", "RB", "SF"],
    ["Amon-Ra St. Brown", "WR", "DET"],
    ["Jonathan Taylor", "RB", "IND"],
    ["James Cook III", "RB", "BUF"],
    ["Chase Brown", "RB", "CIN"],
    ["CeeDee Lamb", "WR", "DAL"],
    ["Justin Jefferson", "WR", "MIN"],
  ],
  [
    ["Malik Nabers", "WR", "NYG"],
    ["Jeremiyah Love", "RB", "ARI"],
    ["Brock Bowers", "TE", "LV"],
    ["Nico Collins", "WR", "HOU"],
    ["Drake London", "WR", "ATL"],
    ["A.J. Brown", "WR", "NE"],
    ["Derrick Henry", "RB", "BAL"],
    ["Kenneth Walker III", "RB", "KC"],
    ["Saquon Barkley", "RB", "PHI"],
    ["De'Von Achane", "RB", "MIA"],
    ["Omarion Hampton", "RB", "LAC"],
    ["Ashton Jeanty", "RB", "LV"],
  ],
  [
    ["Breece Hall", "RB", "NYJ"],
    ["Trey McBride", "TE", "ARI"],
    ["Rashee Rice", "WR", "KC"],
    ["Kyren Williams", "RB", "LAR"],
    ["Javonte Williams", "RB", "DAL"],
    ["DeVonta Smith", "WR", "PHI"],
    ["George Pickens", "WR", "DAL"],
    ["Chris Olave", "WR", "NO"],
    ["Zay Flowers", "WR", "BAL"],
    ["Ladd McConkey", "WR", "LAC"],
    ["Tee Higgins", "WR", "CIN"],
    ["Colston Loveland", "TE", "CHI"],
  ],
  [
    ["Terry McLaurin", "WR", "WAS"],
    ["D'Andre Swift", "RB", "CHI"],
    ["David Montgomery", "RB", "HOU"],
    ["Garrett Wilson", "WR", "NYJ"],
    ["Bhayshul Tuten", "RB", "JAX"],
    ["Josh Allen", "QB", "BUF"],
    ["Tetairoa McMillan", "WR", "CAR"],
    ["Emeka Egbuka", "WR", "TB"],
    ["Bucky Irving", "RB", "TB"],
    ["Cam Skattebo", "RB", "NYG"],
    ["Josh Jacobs", "RB", "GB"],
    ["Jaylen Waddle", "WR", "DEN"],
  ],
  [
    ["Mike Evans", "WR", "SF"],
    ["Travis Etienne Jr.", "RB", "NO"],
    ["TreVeyon Henderson", "RB", "NE"],
    ["Quinshon Judkins", "RB", "CLE"],
    ["Lamar Jackson", "QB", "BAL"],
    ["Jadarian Price", "RB", "SEA"],
    ["Davante Adams", "WR", "LAR"],
    ["Jameson Williams", "WR", "DET"],
    ["Luther Burden III", "WR", "CHI"],
    ["Rome Odunze", "WR", "CHI"],
    ["Brian Thomas Jr.", "WR", "JAX"],
    ["Carnell Tate", "WR", "TEN"],
  ],
  [
    ["DK Metcalf", "WR", "PIT"],
    ["Courtland Sutton", "WR", "DEN"],
    ["Joe Burrow", "QB", "CIN"],
    ["Michael Pittman Jr.", "WR", "PIT"],
    ["Jonathon Brooks", "RB", "CAR"],
    ["Quentin Johnston", "WR", "LAC"],
    ["Parker Washington", "WR", "JAX"],
    ["Christian Watson", "WR", "GB"],
    ["DJ Moore", "WR", "BUF"],
    ["Marvin Harrison Jr.", "WR", "ARI"],
    ["Tyler Warren", "TE", "IND"],
    ["Jaylen Warren", "RB", "PIT"],
  ],
  [
    ["Jayden Daniels", "QB", "WAS"],
    ["Wan'Dale Robinson", "WR", "TEN"],
    ["Chris Godwin Jr.", "WR", "TB"],
    ["Sam LaPorta", "TE", "DET"],
    ["Josh Downs", "WR", "IND"],
    ["RJ Harvey", "RB", "DEN"],
    ["Tony Pollard", "RB", "TEN"],
    ["Drake Maye", "QB", "NE"],
    ["Rhamondre Stevenson", "RB", "NE"],
    ["Makai Lemon", "WR", "PHI"],
    ["Rachaad White", "RB", "WAS"],
    ["Jordan Mason", "RB", "MIN"],
  ],
  [
    ["Jayden Reed", "WR", "GB"],
    ["Romeo Doubs", "WR", "NE"],
    ["Blake Corum", "RB", "LAR"],
    ["Kyle Monangai", "RB", "CHI"],
    ["Stefon Diggs", "WR", "WAS"],
    ["Michael Wilson", "WR", "ARI"],
    ["J.K. Dobbins", "RB", "DEN"],
    ["Jordyn Tyson", "WR", "NO"],
    ["Jordan Addison", "WR", "MIN"],
    ["Tucker Kraft", "TE", "GB"],
    ["Alec Pierce", "WR", "IND"],
    ["Caleb Williams", "QB", "CHI"],
  ],
  [
    ["Jacory Croskey-Merritt", "RB", "WAS"],
    ["Brandon Aubrey", "K", "DAL"],
    ["Rico Dowdle", "RB", "PIT"],
    ["Kenneth Gainwell", "RB", "TB"],
    ["Matthew Golden", "WR", "GB"],
    ["Chuba Hubbard", "RB", "CAR"],
    ["George Kittle", "TE", "SF"],
    ["Kyle Pitts Sr.", "TE", "ATL"],
    ["Harold Fannin Jr.", "TE", "CLE"],
    ["Aaron Jones Sr.", "RB", "MIN"],
    ["Chris Rodriguez Jr.", "RB", "JAX"],
    ["Travis Hunter", "WR", "JAX"],
  ],
  [
    ["Khalil Shakir", "WR", "BUF"],
    ["De'Zhaun Stribling", "WR", "SF"],
    ["Keaton Mitchell", "RB", "LAC"],
    ["Justin Herbert", "QB", "LAC"],
    ["Tank Bigsby", "RB", "PHI"],
    ["Jakobi Meyers", "WR", "JAX"],
    ["KC Concepcion", "WR", "CLE"],
    ["Xavier Worthy", "WR", "KC"],
    ["Dak Prescott", "QB", "DAL"],
    ["Deebo Samuel Sr.", "WR", "FA"],
    ["Jalen Hurts", "QB", "PHI"],
    ["Jonah Coleman", "RB", "DEN"],
  ],
  [
    ["Rashid Shaheed", "WR", "SEA"],
    ["Ja'Kobi Lane", "WR", "BAL"],
    ["Jalen Coker", "WR", "CAR"],
    ["Denzel Boston", "WR", "CLE"],
    ["Woody Marks", "RB", "HOU"],
    ["Tyrone Tracy Jr.", "RB", "NYG"],
    ["Trevor Lawrence", "QB", "JAX"],
    ["Jayden Higgins", "WR", "HOU"],
    ["Caleb Douglas", "WR", "MIA"],
    ["Tyler Allgeier", "RB", "ARI"],
    ["Patrick Mahomes II", "QB", "KC"],
    ["Brian Robinson Jr.", "RB", "ATL"],
  ],
  [
    ["Tre' Harris", "WR", "LAC"],
    ["Juwan Johnson", "TE", "NO"],
    ["Dontayvion Wicks", "WR", "PHI"],
    ["Emmett Johnson", "RB", "KC"],
    ["Dallas Goedert", "TE", "PHI"],
    ["Oronde Gadsden II", "TE", "LAC"],
    ["Tyjae Spears", "RB", "TEN"],
    ["Dalton Kincaid", "TE", "BUF"],
    ["Zach Charbonnet", "RB", "SEA"],
    ["Alvin Kamara", "RB", "NO"],
    ["Cyrus Allen", "WR", "CIN"],
    ["MarShawn Lloyd", "RB", "GB"],
  ],
  [
    ["Jaydon Blue", "RB", "DAL"],
    ["Matthew Stafford", "QB", "LAR"],
    ["Pat Bryant", "WR", "DEN"],
    ["Bo Nix", "QB", "DEN"],
    ["Broncos D/ST", "DST", "DEN"],
    ["Malik Washington", "WR", "MIA"],
    ["Brock Purdy", "QB", "SF"],
    ["Rams D/ST", "DST", "LAR"],
    ["Jaguars D/ST", "DST", "JAX"],
    ["Jared Goff", "QB", "DET"],
    ["Isiah Pacheco", "RB", "DET"],
    ["Ryan Flournoy", "WR", "DAL"],
  ],
  [
    ["Jordan James", "RB", "SF"],
    ["Tyler Shough", "QB", "NO"],
    ["Texans D/ST", "DST", "HOU"],
    ["Cameron Dicker", "K", "LAC"],
    ["Braelon Allen", "RB", "NYJ"],
    ["Seahawks D/ST", "DST", "SEA"],
    ["Mark Andrews", "TE", "BAL"],
    ["Ray Davis", "RB", "BUF"],
    ["Isaiah Likely", "TE", "NYG"],
    ["Travis Kelce", "TE", "KC"],
    ["Nick Singleton", "RB", "TEN"],
    ["Chargers D/ST", "DST", "LAC"],
  ],
  [
    ["Brenton Strange", "TE", "JAX"],
    ["Kaelon Black", "RB", "SF"],
    ["Justice Hill", "RB", "BAL"],
    ["Kaytron Allen", "RB", "WAS"],
    ["James Conner", "RB", "ARI"],
    ["Kenyon Sadiq", "TE", "NYJ"],
    ["Eagles D/ST", "DST", "PHI"],
    ["Tre Tucker", "WR", "LV"],
    ["Dylan Sampson", "RB", "CLE"],
    ["Jaylen Wright", "RB", "MIA"],
    ["N. Schmidt", "WR", "FA"],
    ["Kayshon Boutte", "WR", "NE"],
  ],
] as const;

export interface FlockDraftFixturePick {
  pickNumber: string;
  overallPick: number;
  round: number;
  pickInRound: number;
  teamSlot: number;
  teamName: string;
  playerName: string;
  position: string;
  nflTeam: string;
  unresolvedName: boolean;
}

export const FLOCK_DRAFT_PICKS: readonly FlockDraftFixturePick[] =
  FLOCK_BOARD_ROWS.flatMap((row, roundIndex) => {
    const round = roundIndex + 1;
    return row.map(([playerName, position, nflTeam], columnIndex) => {
      const teamSlot = columnIndex + 1;
      const pickInRound =
        round % 2 === 1 ? teamSlot : FLOCK_LEAGUE.size - teamSlot + 1;
      const overallPick = (round - 1) * FLOCK_LEAGUE.size + pickInRound;
      return {
        pickNumber: `${round}.${String(pickInRound).padStart(2, "0")}`,
        overallPick,
        round,
        pickInRound,
        teamSlot,
        teamName: FLOCK_TEAM_NAMES[teamSlot],
        playerName,
        position,
        nflTeam,
        unresolvedName: playerName === "N. Schmidt",
      };
    });
  }).sort((a, b) => a.overallPick - b.overallPick);

export interface FlockFixtureValidation {
  pickCount: number;
  teamCount: number;
  playerCount: number;
  missingPicks: number[];
  duplicatePicks: number[];
  duplicatePlayers: string[];
  unresolvedNames: string[];
}

export function validateFlockFixture(): FlockFixtureValidation {
  const pickCounts = new Map<number, number>();
  const playerCounts = new Map<string, number>();
  for (const pick of FLOCK_DRAFT_PICKS) {
    pickCounts.set(pick.overallPick, (pickCounts.get(pick.overallPick) ?? 0) + 1);
    const key = pick.playerName.toLowerCase();
    playerCounts.set(key, (playerCounts.get(key) ?? 0) + 1);
  }
  const expected = FLOCK_LEAGUE.size * 15;
  const report: FlockFixtureValidation = {
    pickCount: FLOCK_DRAFT_PICKS.length,
    teamCount: new Set(FLOCK_DRAFT_PICKS.map((pick) => pick.teamSlot)).size,
    playerCount: playerCounts.size,
    missingPicks: Array.from({ length: expected }, (_, index) => index + 1).filter(
      (pick) => !pickCounts.has(pick),
    ),
    duplicatePicks: [...pickCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([pick]) => pick),
    duplicatePlayers: [...playerCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([name]) => name),
    unresolvedNames: FLOCK_DRAFT_PICKS.filter((pick) => pick.unresolvedName).map(
      (pick) => `${pick.pickNumber} - ${pick.playerName}`,
    ),
  };
  if (
    report.pickCount !== expected ||
    report.teamCount !== FLOCK_LEAGUE.size ||
    report.playerCount !== expected ||
    report.missingPicks.length > 0 ||
    report.duplicatePicks.length > 0 ||
    report.duplicatePlayers.length > 0
  ) {
    throw new Error(`Invalid Flock League fixture: ${JSON.stringify(report)}`);
  }
  return report;
}

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);
function playerNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .split(/\s+/)
    .filter((part) => part.length > 0 && !SUFFIXES.has(part))
    .join("");
}

const ALL_CANONICAL_SEEDS = [
  ...MOCK_PLAYERS,
  ...KICKER_PLAYERS,
  ...DST_PLAYERS,
];

const YAHOO_ADP_RESOLUTION = resolveYahooAdp(ALL_CANONICAL_SEEDS);
export const FLOCK_YAHOO_ADP_REPORT: YahooAdpImportReport =
  YAHOO_ADP_RESOLUTION.report;
const YAHOO_ADP_BY_PLAYER_ID = new Map(
  YAHOO_ADP_RESOLUTION.dataset.entries.map((entry) => [
    entry.playerId,
    entry.adp,
  ]),
);
export const FLOCK_MARKET_CONTEXT = draftMarketContext(
  resolveMarketData({
    selection: {
      adpProviderId: "yahoo",
      projectionProviderId: "draftiqu",
      format: "Full PPR",
    },
    format: "Full PPR",
  }),
);

function seedForFixturePick(pick: FlockDraftFixturePick): PlayerSeed {
  const canonical = ALL_CANONICAL_SEEDS.find(
    (seed) => playerNameKey(seed.name) === playerNameKey(pick.playerName),
  );
  if (canonical) {
    return {
      ...canonical,
      name: pick.playerName,
      position: pick.position,
      nflTeam: pick.nflTeam,
      byeWeek: byeWeekForTeam(pick.nflTeam),
      // A missing Yahoo value is deliberately placed at the end of the
      // scenario pool. It is never presented as a valid Yahoo ADP by grading.
      adp: YAHOO_ADP_BY_PLAYER_ID.get(canonical.playerId) ?? 999,
    };
  }
  if (!pick.unresolvedName) {
    throw new Error(
      `Resolved Flock fixture player is absent from canonical pool: ${pick.pickNumber} ${pick.playerName}`,
    );
  }
  return {
    playerId: `historical-flock-${pick.overallPick}`,
    name: pick.playerName,
    position: pick.position,
    nflTeam: pick.nflTeam,
    adp: 999,
    byeWeek: byeWeekForTeam(pick.nflTeam),
    defaultProjection: {
      source: "Yahoo screenshot (name unresolved)",
      stats: { ...EMPTY_PROJECTION_STATS },
    },
  };
}

export function createFlockLeagueDraft(): Draft {
  validateFlockFixture();
  const selectedSeeds = FLOCK_DRAFT_PICKS.map(seedForFixturePick);
  const selectedIds = new Set(selectedSeeds.map((seed) => seed.playerId));
  const playerPool = [
    ...selectedSeeds,
    ...ALL_CANONICAL_SEEDS
      .filter((seed) => !selectedIds.has(seed.playerId))
      .map((seed) => ({
        ...seed,
        adp: YAHOO_ADP_BY_PLAYER_ID.get(seed.playerId) ?? 999,
      })),
  ];
  let draft = createDraft(FLOCK_LEAGUE, playerPool, {
    userDraftSlot: 5,
    teamNames: FLOCK_TEAM_NAMES,
  });
  for (const pick of FLOCK_DRAFT_PICKS) {
    const seed = selectedSeeds.find(
      (candidate) =>
        playerNameKey(candidate.name) === playerNameKey(pick.playerName),
    );
    if (!seed) throw new Error(`Missing seed for ${pick.pickNumber}`);
    draft = draftPlayer(draft, seed.playerId);
  }
  if (!draft.draftComplete || draft.draftHistory.length !== 180) {
    throw new Error("Flock League historical draft did not finish at 180 picks.");
  }
  return {
    ...draft,
    marketContext: FLOCK_MARKET_CONTEXT,
    source: {
      kind: "historical-import",
      provider: "yahoo",
      label: "Historical Draft · Imported from Yahoo screenshot",
    },
  };
}

export const FLOCK_DRAFT = createFlockLeagueDraft();