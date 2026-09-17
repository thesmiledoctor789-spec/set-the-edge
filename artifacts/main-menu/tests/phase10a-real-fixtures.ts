import type {
  LeagueOverview,
  LeagueOverviewMatchup,
  LeagueOverviewMatchupLineupPlayer,
  LeagueOverviewRoster,
  LeagueOverviewRosterPlayer,
  LeagueTeam,
} from "@workspace/api-client-react";

/**
 * This is a deliberately small projection of the captured Iron Throne
 * responses.  It keeps provider-owned team/player IDs and persisted values,
 * while dropping manager/account/access metadata from the capture.
 */
const teamPrefix = "lg_1e09cb4f87260a71378d5caa6f484adc_tm_";

export const ironThroneTeams: LeagueTeam[] = [
  ["a4f7766dc9de2e55b0ba", "1", "TDs Are For Chumps", true],
  ["1da690904da20df51f2e", "10", "Average Fantasy Team", false],
  ["39580228a5e583d17fd9", "11", "Chaos Is Olave", false],
  ["027047b02f45c7a73b11", "12", "Roster 12", false],
  ["b092db52f9e3ad6379cc", "13", "Roster 13", false],
  ["503db554ad325f1059e6", "14", "Roster 14", false],
  ["d3a07b5daba9429f5efc", "2", "Roster 2", false],
  ["eb895174b6657f822a33", "3", "Professional Fanatics", false],
  ["9ebf9b9096f6a27ed48d", "4", "HartmanFF", false],
  ["84118839d33128d6df92", "5", "☣️The Toxic Tower🗼", false],
  ["3dc2433496f1fb18baf4", "6", "Roster 6", false],
  ["894ccbc297cb820ef96a", "7", "Nice & Blunt", false],
  ["bf260f6727d696a0a878", "8", "Hoohames", false],
  ["b17569103587e6889361", "9", "Joe Pickem", false],
].map(([suffix, providerTeamId, name, isSelected]) => ({
  id: `${teamPrefix}${suffix}`,
  providerTeamId,
  teamKey: `sleeper-roster:${providerTeamId}`,
  name,
  managerName: null,
  source: "sleeper",
  isSelected,
  ownershipVerified: false,
}));

type PlayerTuple = [
  id: string,
  canonicalPlayerId: string,
  providerPlayerId: string,
  displayName: string,
  position: string,
  rosterStatus: string,
  lineupStatus: string,
  marketValue: number | null,
  marketValueStatus: string,
];

function player([
  id,
  canonicalPlayerId,
  providerPlayerId,
  displayName,
  position,
  rosterStatus,
  lineupStatus,
  marketValue,
  marketValueStatus,
]: PlayerTuple): LeagueOverviewRosterPlayer {
  const isValue = marketValueStatus === "VALUE";
  const isNonFactor = marketValueStatus === "NON_FACTOR";
  return {
    id,
    canonicalPlayerId,
    providerPlayerId,
    displayName,
    position,
    nflTeam: null,
    rosterStatus,
    lineupStatus,
    resolutionStatus: "RESOLVED",
    points: null,
    marketValue,
    providerMarketValue: isValue ? marketValue : null,
    draftIquMarketValue: isValue ? marketValue : isNonFactor ? 0 : null,
    marketValueStatus: marketValueStatus as LeagueOverviewRosterPlayer["marketValueStatus"],
    marketValueValuesAsOf: "2026-09-16T13:01:06.433Z",
    eligiblePositions: [position],
  };
}

const realPlayers: Record<string, LeagueOverviewRosterPlayer[]> = {
  [`${teamPrefix}a4f7766dc9de2e55b0ba`]: [
    player(["rsp_00b4ac9adb316ff8851dd59e4c9cace9", "sleeper_player_2f1d5eed0e931e79469de4be1677deee", "13346", "Denzel Boston", "WR", "BENCH", "BENCH", 973, "VALUE"]),
    player(["rsp_1265d45a72c0549ca88046ffd64abef1", "sleeper_player_0fed38e1777b86ba7da6f368e8d0e2f1", "12529", "TreVeyon Henderson", "RB", "STARTER", "FLEX", 1931, "VALUE"]),
    player(["rsp_65f69ce81b6b3c5f3e2040f8dff7bb25", "sleeper_player_d34b606b0eee7396361f45f6fff6748f", "12048", "George Holani", "RB", "BENCH", "BENCH", 0, "NON_FACTOR"]),
  ],
  [`${teamPrefix}1da690904da20df51f2e`]: [
    player(["rsp_0141b4522b562397460c09ad78431b43", "sleeper_player_2378926a9bcc79f385034655e9f4e102", "7002", "Juwan Johnson", "TE", "STARTER", "TE", 1049, "VALUE"]),
    player(["rsp_0444c4094305b7a4606015f711faabdd", "sleeper_player_7092ffd5d866d79c31d80f2c7dc184b6", "NYJ", "New York Jets", "DEF", "STARTER", "DEF", null, "EXCLUDED_POSITION"]),
  ],
  [`${teamPrefix}39580228a5e583d17fd9`]: [
    player(["rsp_02fbe43768a675271eeffe29cba768b4", "sleeper_player_943c38349fda64a0f765d20e70ad334f", "11575", "Ray Davis", "RB", "BENCH", "BENCH", 598, "VALUE"]),
    player(["rsp_153b724957d66dcd2eb08ad5a82612d4", "sleeper_player_c3aee2052f262f6007a4f046902f97c0", "11610", "Malik Washington", "WR", "BENCH", "BENCH", 871, "VALUE"]),
  ],
  [`${teamPrefix}3dc2433496f1fb18baf4`]: [
    player(["rsp_193d9d64fc4d354aaf46173c3627faea", "sleeper_player_e652f858555f02e614aed5e5f43d39d7", "13417", "De'Zhaun Stribling", "WR", "IR", "IR", 1144, "VALUE"]),
    player(["rsp_27e6c6b90422b6c5fa99a47a8966f815", "sleeper_player_0275fc3093876f5b17477ae4e148c4eb", "11539", "Jake Bates", "K", "STARTER", "K", null, "EXCLUDED_POSITION"]),
  ],
  [`${teamPrefix}503db554ad325f1059e6`]: [
    player(["rsp_141cb9e3a52940fe7b0cd4bfaa05a4d0", "sleeper_player_07db210da33517bc7f3cdaf76894fcd8", "9484", "Tucker Kraft", "TE", "STARTER", "FLEX", 2211, "VALUE"]),
    player(["rsp_14cf0d9f738c0be8a801d9e2747d1794", "sleeper_player_1dce0fdeb3a530efb720b672255f7b38", "8180", "Jalen Nailor", "WR", "BENCH", "BENCH", 895, "VALUE"]),
  ],
  [`${teamPrefix}84118839d33128d6df92`]: [
    player(["rsp_1a2f275c1c6f862b38f8a1302688df1a", "sleeper_player_e6fd7e66c9602a122c58650778868155", "10236", "Dalton Kincaid", "TE", "STARTER", "TE", 1640, "VALUE"]),
    player(["rsp_1af4fc122b3be702d22388da91f4b793", "sleeper_player_d3a2b33bd3aaa6f1d674856903033ea6", "LAC", "Los Angeles Chargers", "DEF", "STARTER", "DEF", null, "EXCLUDED_POSITION"]),
  ],
  [`${teamPrefix}894ccbc297cb820ef96a`]: [
    player(["rsp_13b5479e5e844a7ea7ff111601d3f23e", "sleeper_player_ed452f910894722c24edfb9acb20bf19", "13545", "Trey Smack", "K", "STARTER", "K", null, "EXCLUDED_POSITION"]),
    player(["rsp_161546ce854a2355e078dae5aaa4bce3", "sleeper_player_36e9bae8ed048434788a4e34d0004a82", "12509", "Tre' Harris", "WR", "BENCH", "BENCH", 543, "VALUE"]),
  ],
  [`${teamPrefix}9ebf9b9096f6a27ed48d`]: [
    player(["rsp_00653a908c91782412b29e1d8185d969", "sleeper_player_6dc32ae01ea2417f37f28b4acb7079d3", "7564", "Ja'Marr Chase", "WR", "STARTER", "WR", 7970, "VALUE"]),
    player(["rsp_095549062150e67a68abe96c270caac8", "sleeper_player_bfac4f010cec6625829e29e6a48fe1a2", "12508", "Jaxson Dart", "QB", "STARTER", "QB", 1788, "VALUE"]),
  ],
  [`${teamPrefix}027047b02f45c7a73b11`]: [
    player(["rsp_13beecd14f65e459d2a162e0bb63179e", "sleeper_player_2539b1fe79aca4da764702e784f5324d", "8121", "Romeo Doubs", "WR", "STARTER", "WR", 1128, "VALUE"]),
  ],
  [`${teamPrefix}b092db52f9e3ad6379cc`]: [
    player(["rsp_0a26da8c0d9b1d9417b87adcd2288ee8", "sleeper_player_38f1dde10d586d75e5cbeb76ea665e27", "11783", "Ryan Flournoy", "WR", "BENCH", "BENCH", 419, "VALUE"]),
    player(["rsp_14303a0a967502320a606ed3e8e4ac66", "sleeper_player_d84bb10153445b7ec3a56adb1e2f3329", "12533", "Jacory Croskey-Merritt", "RB", "BENCH", "BENCH", 1363, "VALUE"]),
  ],
  [`${teamPrefix}b17569103587e6889361`]: [
    player(["rsp_2dad3dd015bf80b536448b8cabb88f18", "sleeper_player_1f854d9f8fc80e6d3aa3d0f57aebcab3", "7569", "Nico Collins", "WR", "STARTER", "WR", 4434, "VALUE"]),
    player(["rsp_4f53175a9fae8b28b27df0cbd12e268d", "sleeper_player_cc3b02a1d33c8770569ce864b253d728", "10213", "Tre Tucker", "WR", "BENCH", "BENCH", 880, "VALUE"]),
  ],
  [`${teamPrefix}bf260f6727d696a0a878`]: [
    player(["rsp_173edbcad5956d100e99889e62efdae5", "sleeper_player_6eef362598bc0d76139d3c4df61347a7", "5022", "Dallas Goedert", "TE", "STARTER", "TE", 1341, "VALUE"]),
    player(["rsp_209fd1c95fc786c8673734d6dc6290f9", "sleeper_player_8c40a6d264e529987be355b303cb0818", "1479", "Keenan Allen", "WR", "BENCH", "BENCH", 684, "VALUE"]),
  ],
  [`${teamPrefix}d3a07b5daba9429f5efc`]: [
    player(["rsp_1e93412535436092de11e5b46db8ad44", "sleeper_player_67175aa0ed7362d6fce7c6cc8e2b1aeb", "6083", "Matt Gay", "K", "STARTER", "K", null, "EXCLUDED_POSITION"]),
    player(["rsp_2c48b36934527e0258c71c395ad948d4", "sleeper_player_67b8516149c1b17ce1c346981a94f1d8", "10229", "Rashee Rice", "WR", "STARTER", "WR", 3394, "VALUE"]),
  ],
  [`${teamPrefix}eb895174b6657f822a33`]: [
    player(["rsp_05625e425b5422302ac5da120667e300", "sleeper_player_913de1781a2e4c779725e14445335a0", "13311", "Chris Bell", "WR", "BENCH", "BENCH", 665, "VALUE"]),
    player(["rsp_1f2988ac71eeb3970c8027030763860d", "sleeper_player_29c28643a7f81021f6487527a9b3c47f", "5927", "Terry McLaurin", "WR", "STARTER", "WR", 2089, "VALUE"]),
  ],
};

const rosterValues: Record<string, [number, number, number]> = {
  [`${teamPrefix}a4f7766dc9de2e55b0ba`]: [23166, 3035, 26201],
  [`${teamPrefix}1da690904da20df51f2e`]: [23316, 4926, 28242],
  [`${teamPrefix}39580228a5e583d17fd9`]: [23007, 5155, 28162],
  [`${teamPrefix}3dc2433496f1fb18baf4`]: [25747, 3702, 29449],
  [`${teamPrefix}503db554ad325f1059e6`]: [25586, 5425, 31011],
  [`${teamPrefix}84118839d33128d6df92`]: [22476, 3202, 25678],
  [`${teamPrefix}894ccbc297cb820ef96a`]: [22555, 3983, 26538],
  [`${teamPrefix}9ebf9b9096f6a27ed48d`]: [22632, 5121, 27753],
  [`${teamPrefix}b092db52f9e3ad6379cc`]: [22166, 3260, 25426],
  [`${teamPrefix}b17569103587e6889361`]: [24832, 4254, 29086],
  [`${teamPrefix}bf260f6727d696a0a878`]: [23193, 656, 23849],
  [`${teamPrefix}d3a07b5daba9429f5efc`]: [26079, 5821, 31900],
  [`${teamPrefix}eb895174b6657f822a33`]: [23891, 3890, 27781],
};

function roster(teamId: string): LeagueOverviewRoster {
  const [startingMarketValue, benchMarketValue, totalMarketValue] =
    rosterValues[teamId] ?? [null, null, null];
  const players = realPlayers[teamId] ?? [];
  const base = {
    teamId,
    snapshotId: `snapshot-${teamId}`,
    capturedAt: "2026-09-17T13:37:23.719Z",
    scoringPeriod: 2,
    source: "sleeper",
    players,
    slots: players
      .filter((p) => p.rosterStatus === "STARTER")
      .map((p, slotIndex) => ({
        slotIndex,
        slotName: p.lineupStatus,
        slotStatus: "STARTER",
        providerPlayerId: p.providerPlayerId,
        playerId: p.id,
      })),
    startingMarketValue,
    benchMarketValue,
    totalMarketValue,
    marketValueCalculationStatus: "READY",
    marketValueSnapshotAvailable: true,
    marketValueAttribution: {
      provider: "STATS_GUY",
      description: "External player market values derived from trade data.",
    },
    marketValueSnapshotFreshness: {
      providerValueAsOf: "2026-09-16T13:01:06.433Z",
      retrievedAt: "2026-09-17T13:37:59.333Z",
      lastObservedAt: "2026-09-17T13:37:59.333Z",
    },
  };
  if (teamId === `${teamPrefix}a4f7766dc9de2e55b0ba`) {
    return {
      ...base,
      historicalLineups: [
        {
          week: 1,
          players: [
            {
              providerPlayerId: "12514",
              canonicalPlayerId: "sleeper_player_89646000c155c2e268e66be4bd9cdf5a",
              displayName: "Emeka Egbuka",
              position: "WR",
              lineupStatus: "STARTER",
              points: 11.3,
              marketValue: 2966,
              marketValueStatus: "VALUE",
              providerMarketValue: 2966,
              draftIquMarketValue: 2966,
              marketValueValuesAsOf: "2026-09-16T13:01:06.433Z",
            },
            {
              providerPlayerId: "12529",
              canonicalPlayerId: "sleeper_player_0fed38e1777b86ba7da6f368e8d0e2f1",
              displayName: "TreVeyon Henderson",
              position: "RB",
              lineupStatus: "BENCH",
              points: 0,
              marketValue: 1931,
              marketValueStatus: "VALUE",
              providerMarketValue: 1931,
              draftIquMarketValue: 1931,
              marketValueValuesAsOf: "2026-09-16T13:01:06.433Z",
            },
            {
              providerPlayerId: "13294",
              canonicalPlayerId: null,
              displayName: null,
              position: null,
              lineupStatus: "BENCH",
              points: 2.5,
              marketValue: null,
              marketValueStatus: "UNRESOLVED",
              providerMarketValue: null,
              draftIquMarketValue: null,
              marketValueValuesAsOf: "2026-09-16T13:01:06.433Z",
            },
          ],
        },
      ],
    } as LeagueOverviewRoster;
  }
  return base;
}

const weekOnePairs = [
  ["2ffaac7525275b93ed8c19c6d08766ee", "1", "84118839d33128d6df92", "5", "894ccbc297cb820ef96a", "7", 114.52, 118.66, "LOSS", "WIN"],
  ["6954046691cfb1109d84aa1715126b20", "2", "b092db52f9e3ad6379cc", "13", "3dc2433496f1fb18baf4", "6", 133.66, 131.16, "WIN", "LOSS"],
  ["9998aec1f697f07c322fe73cd8aec7bb", "3", "1da690904da20df51f2e", "10", "eb895174b6657f822a33", "3", 131.86, 134.46, "LOSS", "WIN"],
  ["00cdbb996106acdb9f6b570b332819a1", "4", "503db554ad325f1059e6", "14", "bf260f6727d696a0a878", "8", 147.04, 145.42, "WIN", "LOSS"],
  ["59d98c0e37389d1032952970255dfcb5", "5", "39580228a5e583d17fd9", "11", "d3a07b5daba9429f5efc", "2", 123.2, 108.6, "WIN", "LOSS"],
  ["25475ba9820b38cb2d4e4ba48f86928c", "6", "a4f7766dc9de2e55b0ba", "1", "b17569103587e6889361", "9", 75.2, 138.26, "LOSS", "WIN"],
  ["36a2dbdd86a497d5d6b103f44b34fe0d", "7", "9ebf9b9096f6a27ed48d", "4", "027047b02f45c7a73b11", "12", 126.7, 157.36, "LOSS", "WIN"],
] as const;

const weekTwoPairs = [
  ["43a5e838e2e7cfec04524da0044a7ea5", "1", "b092db52f9e3ad6379cc", "13", "894ccbc297cb820ef96a", "7"],
  ["03e13cb434f819205e4536b4b4abbb7f", "2", "84118839d33128d6df92", "5", "eb895174b6657f822a33", "3"],
  ["03e446401eb16c68e83348de1e83c197", "3", "3dc2433496f1fb18baf4", "6", "503db554ad325f1059e6", "14"],
  ["a6e34d82063f850823c666688e2eaed8", "4", "39580228a5e583d17fd9", "11", "1da690904da20df51f2e", "10"],
  ["4580ff4fc4c8eac8046aca88da22ffc6", "5", "bf260f6727d696a0a878", "8", "a4f7766dc9de2e55b0ba", "1"],
  ["98972a6590523136858be5f979f404c7", "6", "9ebf9b9096f6a27ed48d", "4", "d3a07b5daba9429f5efc", "2"],
  ["887016820aa08f6ad7a4751e92b80bc8", "7", "027047b02f45c7a73b11", "12", "b17569103587e6889361", "9"],
] as const;

function matchup(
  week: number,
  [
    id,
    matchupId,
    leftSuffix,
    leftProviderId,
    rightSuffix,
    rightProviderId,
    leftScore,
    rightScore,
    leftResult,
    rightResult,
  ]: readonly [
    string,
    string,
    string,
    string,
    string,
    string,
    number?,
    number?,
    string?,
    string?,
  ],
): LeagueOverviewMatchup {
  const left = ironThroneTeams.find((team) => team.id === `${teamPrefix}${leftSuffix}`)!;
  const right = ironThroneTeams.find((team) => team.id === `${teamPrefix}${rightSuffix}`)!;
  const isFinal = week === 1;
  const lineupFor = (teamId: string): LeagueOverviewMatchupLineupPlayer[] =>
    (realPlayers[teamId] ?? []).map((rosterPlayer) => ({
      providerPlayerId: rosterPlayer.providerPlayerId!,
      canonicalPlayerId: rosterPlayer.canonicalPlayerId,
      displayName: rosterPlayer.displayName,
      position: rosterPlayer.position,
      lineupStatus: rosterPlayer.rosterStatus === "STARTER" ? "STARTER" : "BENCH",
      points: 0,
    }));
  return {
    id: `mu_${id}`,
    season: 2026,
    week,
    matchupId,
    completionState: isFinal ? "UNKNOWN" : "UNKNOWN",
    rawCompletionState: "UNKNOWN",
    effectiveFinalization: {
      completionState: isFinal ? "COMPLETE" : "UNKNOWN",
      cutoffPassed: isFinal,
      sameSeason: true,
      structurallyValid: true,
      invalidatesSos: !isFinal,
      invalidReason: isFinal ? null : null,
    },
    participants: [
      {
        teamId: left.id,
        providerTeamId: leftProviderId,
        teamName: left.name,
        points: leftScore ?? 0,
        customPoints: null,
        score: leftScore ?? 0,
        result: (leftResult ?? "UNDECIDED") as "WIN" | "LOSS" | "TIE" | "UNDECIDED",
        lineupSource: "PERSISTED_MATCHUP",
        lineup: lineupFor(left.id),
      },
      {
        teamId: right.id,
        providerTeamId: rightProviderId,
        teamName: right.name,
        points: rightScore ?? 0,
        customPoints: null,
        score: rightScore ?? 0,
        result: (rightResult ?? "UNDECIDED") as "WIN" | "LOSS" | "TIE" | "UNDECIDED",
        lineupSource: "PERSISTED_MATCHUP",
        lineup: lineupFor(right.id),
      },
    ],
  };
}

export const ironThroneMatchups: LeagueOverviewMatchup[] = [
  ...weekOnePairs.map((pair) => matchup(1, pair)),
  ...weekTwoPairs.map((pair) => matchup(2, pair)),
];

export const ironThroneOverview = {
  league: {
    id: "lg_1e09cb4f87260a71378d5caa6f484adc",
    name: "The Iron Throne",
    provider: "sleeper",
    providerLeagueId: "1385204614550265856",
    season: "2026",
    status: "SYNCED",
    teamCount: 14,
    access: {
      role: "member",
      selectedTeamId: `${teamPrefix}a4f7766dc9de2e55b0ba`,
      selectedTeam: null,
      ownershipVerified: false,
    },
    sync: {
      lastSuccessfulSyncAt: "2026-09-17T13:37:37.420Z",
      lastAttempt: null,
      isStale: true,
      staleReason: "The last fully successful synchronization is older than the freshness TTL",
    },
  },
  teams: ironThroneTeams,
  observedWeek: 2,
  standings: { rankSource: "PROVIDER", rows: [] },
  matchups: ironThroneMatchups,
  rosters: ironThroneTeams.map((team) => roster(team.id)),
} as unknown as LeagueOverview;

export function cloneIronThroneOverview() {
  return structuredClone(ironThroneOverview) as LeagueOverview;
}