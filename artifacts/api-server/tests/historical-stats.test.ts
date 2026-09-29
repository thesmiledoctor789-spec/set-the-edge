import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  calculateFantasyPoints,
  clearHistoricalStatsCacheForTests,
  ESPNHistoricalStatsProvider,
  loadHistoricalStatsCached,
  normalizeEspnBoxscoreAthleteStats,
  normalizeEspnCoreSeasonStats,
  normalizeEspnGameLog,
  normalizeEspnSchedule,
  type HistoricalStatsResult,
  type RawFantasyStats,
} from "../src/lib/historicalStats";

const complete: RawFantasyStats = {
  completions: 20,
  passingAttempts: 30,
  passingYards: 250,
  passingTouchdowns: 2,
  interceptions: 1,
  rushingAttempts: 5,
  rushingYards: 40,
  rushingTouchdowns: 1,
  receptions: 4,
  receivingTargets: 5,
  receivingYards: 60,
  receivingTouchdowns: 1,
  fumbles: 1,
  fumblesLost: 1,
};

test("calculates standard, half-PPR, and PPR from raw components", () => {
  assert.equal(calculateFantasyPoints(complete, "STANDARD", "RB"), 36);
  assert.equal(calculateFantasyPoints(complete, "HALF_PPR", "RB"), 38);
  assert.equal(calculateFantasyPoints(complete, "PPR", "RB"), 40);
  assert.equal(calculateFantasyPoints(complete, "STANDARD", "QB"), 36);
  assert.equal(
    calculateFantasyPoints({
      ...complete,
      passingYards: 20,
      passingTouchdowns: 1,
      interceptions: 0,
    }, "STANDARD", "RB"),
    24.8,
  );
  assert.equal(
    calculateFantasyPoints({
      ...complete,
      receptions: 1,
      receivingYards: 12,
      receivingTouchdowns: 1,
    }, "PPR", "QB"),
    32.2,
  );
});

test("does not score a completed game with missing critical statistics", () => {
  assert.equal(calculateFantasyPoints({ ...complete, fumblesLost: null }, "PPR", "RB"), null);
  assert.equal(calculateFantasyPoints({ ...complete, interceptions: null }, "PPR", "QB"), null);
});

const names = [
  "rushingAttempts", "rushingYards", "rushingTouchdowns", "receptions",
  "receivingTargets", "receivingYards", "receivingTouchdowns", "fumbles", "fumblesLost",
];
const values = ["12", "75", "1", "5", "7", "40", "0", "1", "1"];

test("normalizes ESPN game logs and season totals without name matching", () => {
  const normalized = normalizeEspnGameLog({
    names,
    events: {
      game1: {
        week: 3, gameDate: "2026-09-27T17:00:00Z", atVs: "@",
        gameResult: "W", score: "24-17",
        opponent: { abbreviation: "DAL" },
      },
    },
    seasonTypes: [{
      displayTeam: "DET",
      categories: [{ type: "event", splitType: "2", events: [{ eventId: "game1", stats: values }], totals: values }],
    }],
    filters: [{ name: "season", options: [{ value: "2026" }, { value: "2025" }] }],
  }, 2026, "PPR", "RB");
  assert.equal(normalized.games[0].eventId, "game1");
  assert.equal(normalized.games[0].opponent, "DAL");
  assert.equal(normalized.games[0].homeAway, "AWAY");
  assert.equal(normalized.games[0].status, "COMPLETED");
  assert.equal(normalized.games[0].fantasyPoints, 20.5);
  assert.equal(normalized.totals?.rushingYards, 75);
  assert.deepEqual(normalized.availableSeasons, [2026, 2025]);
});

test("non-final game-log rows have no visible result, raw stats, or fantasy points even without a schedule", () => {
  const normalized = normalizeEspnGameLog({
    names,
    events: {
      live: { week: 2, gameDate: "2026-09-20T17:00:00Z", atVs: "vs", opponent: { abbreviation: "GB" } },
    },
    seasonTypes: [{
      categories: [{
        type: "event", splitType: "2",
        events: [{ eventId: "live", stats: values }],
        totals: values,
      }],
    }],
  }, 2026, "PPR", "RB");
  assert.equal(normalized.games[0].status, "IN_PROGRESS");
  assert.equal(normalized.games[0].stats, null);
  assert.equal(normalized.games[0].fantasyPoints, null);
  assert.equal(normalized.games[0].result, null);
});

test("normalizes upcoming, postponed, cancelled, and completed schedule games with blank stats", () => {
  const event = (id: string, name: string, state: string, completed = false) => ({
    id, date: "2026-10-01T00:00:00Z", week: { number: Number(id) },
    competitions: [{
      status: { type: { name, state, completed, description: name } },
      competitors: [
        { homeAway: "home", team: { abbreviation: "DET" } },
        { homeAway: "away", team: { abbreviation: "GB" } },
      ],
    }],
  });
  const games = normalizeEspnSchedule({ events: [
    event("1", "STATUS_SCHEDULED", "pre"),
    event("2", "STATUS_POSTPONED", "pre"),
    event("3", "STATUS_CANCELED", "post"),
    event("4", "STATUS_FINAL", "post", true),
  ] }, "DET", 2026);
  assert.deepEqual(games.map((game) => game.status), ["UPCOMING", "POSTPONED", "CANCELLED", "COMPLETED"]);
  assert.ok(games.every((game) => game.stats === null && game.fantasyPoints === null));
  assert.deepEqual(normalizeEspnSchedule({
    events: [{ ...event("5", "STATUS_SCHEDULED", "pre"), date: "not-a-date" }],
  }, "DET", 2026), []);
});

test("fills omitted ESPN fields from athlete-ID box score and Core season statistics", () => {
  const boxscore = normalizeEspnBoxscoreAthleteStats({
    boxscore: {
      players: [{
        statistics: [
          {
            name: "passing", labels: ["C/ATT", "YDS", "TD", "INT"],
            athletes: [{ athlete: { id: "42" }, stats: ["20/30", "250", "2", "1"] }],
          },
          {
            name: "fumbles", labels: ["FUM", "LOST"],
            athletes: [{ athlete: { id: "other" }, stats: ["1", "1"] }],
          },
        ],
      }],
    },
  }, "42");
  assert.equal(boxscore.completions, 20);
  assert.equal(boxscore.passingAttempts, 30);
  assert.equal(boxscore.passingYards, 250);
  assert.equal(boxscore.fumblesLost, null);
  const verifiedFinal = normalizeEspnBoxscoreAthleteStats({
    header: { competitions: [{ status: { type: { completed: true } } }] },
    boxscore: {
      players: [{
        statistics: [
          {
            name: "passing", labels: ["C/ATT", "YDS", "TD", "INT"],
            athletes: [{ athlete: { id: "42" }, stats: ["20/30", "250", "2", "1"] }],
          },
          {
            name: "fumbles", labels: ["FUM", "LOST"],
            athletes: [],
          },
        ],
      }],
    },
  }, "42");
  assert.equal(verifiedFinal.fumblesLost, 0);

  const season = normalizeEspnCoreSeasonStats({
    splits: { categories: [{ stats: [
      { name: "fumbles", value: 4 },
      { name: "fumblesLost", value: 2 },
    ] }] },
  });
  assert.deepEqual(season, { fumbles: 4, fumblesLost: 2 });
});

test("ESPN box-score values never borrow or overwrite a player's stats from the opposing team", () => {
  const own = {
    team: { abbreviation: "DET" },
    statistics: [
      { name: "rushing", labels: ["CAR", "YDS", "TD"], athletes: [
        { athlete: { id: "42" }, stats: ["12", "75", "1"] },
      ] },
      { name: "receiving", labels: ["REC", "YDS", "TD", "TGTS"], athletes: [
        { athlete: { id: "42" }, stats: ["5", "40", "0", "7"] },
      ] },
      { name: "fumbles", labels: ["FUM", "LOST"], athletes: [
        { athlete: { id: "42" }, stats: ["1", "1"] },
      ] },
    ],
  };
  const opposing = {
    team: { abbreviation: "GB" },
    statistics: [
      { name: "rushing", labels: ["CAR", "YDS", "TD"], athletes: [
        { athlete: { id: "99" }, stats: ["21", "101", "2"] },
      ] },
      { name: "receiving", labels: ["REC", "YDS", "TD", "TGTS"], athletes: [
        { athlete: { id: "99" }, stats: ["10", "130", "1", "12"] },
      ] },
      { name: "fumbles", labels: ["FUM", "LOST"], athletes: [
        { athlete: { id: "99" }, stats: ["0", "0"] },
      ] },
    ],
  };
  for (const players of [[own, opposing], [opposing, own]]) {
    const stats = normalizeEspnBoxscoreAthleteStats({
      header: { competitions: [{ status: { type: { completed: true } } }] },
      boxscore: { players },
    }, "42");
    assert.equal(stats.rushingYards, 75);
    assert.equal(stats.rushingTouchdowns, 1);
    assert.equal(stats.receptions, 5);
    assert.equal(stats.receivingYards, 40);
    assert.equal(stats.fumbles, 1);
    assert.equal(stats.fumblesLost, 1);
    assert.equal(calculateFantasyPoints(stats, "PPR", "RB"), 20.5);
    assert.equal(normalizeEspnBoxscoreAthleteStats({
      header: { competitions: [{ status: { type: { completed: true } } }] },
      boxscore: { players },
    }, "not-on-either-team", true).fumblesLost, null);
  }
  const missingOwnCategory = {
    ...own,
    statistics: [own.statistics[0], own.statistics[1], {
      name: "fumbles", labels: ["FUM", "LOST"], athletes: [] as typeof own.statistics[0]["athletes"],
    }],
  };
  for (const players of [[missingOwnCategory, opposing], [opposing, missingOwnCategory]]) {
    assert.equal(normalizeEspnBoxscoreAthleteStats({
      header: { competitions: [{ status: { type: { completed: true } } }] },
      boxscore: { players },
    }, "42").fumblesLost, 0);
  }
  const absentOwn = {
    ...own,
    statistics: own.statistics.map((category) => ({
      ...category,
      athletes: [{ athlete: { id: "not-42" }, stats: category.athletes[0].stats }],
    })),
  };
  for (const players of [[absentOwn, opposing], [opposing, absentOwn]]) {
    const payload = {
      header: { competitions: [{ status: { type: { completed: true } } }] },
      boxscore: { players },
    };
    assert.equal(normalizeEspnBoxscoreAthleteStats(payload, "42", true).fumblesLost, null);
    assert.equal(normalizeEspnBoxscoreAthleteStats(payload, "42", true, "DET").fumblesLost, 0);
    assert.equal(normalizeEspnBoxscoreAthleteStats(payload, "42", true, "DET").rushingYards, 0);
  }
});

test("ESPN provider uses athlete game logs plus team schedule and excludes current season from Career", async () => {
  const urls: string[] = [];
  const gamelog = (season: number) => ({
    names,
    events: season === 2026 ? {
      played: {
        week: 1, gameDate: "2026-09-01T00:00:00Z", atVs: "vs",
        gameResult: "W", score: "20-10", opponent: { abbreviation: "GB" },
      },
    } : {},
    seasonTypes: [{
      displayTeam: "DET",
      categories: [{
        type: "event", splitType: "2",
        events: season === 2026 ? [{ eventId: "played", stats: values }] : [],
        totals: values,
      }],
    }],
    filters: [{ name: "season", options: [{ value: "2026" }, { value: "2025" }] }],
  });
  const provider = new ESPNHistoricalStatsProvider(async (url) => {
    urls.push(url);
    if (url.includes("/schedule?")) {
      return {
        events: [
          {
            id: "played", date: "2026-09-01T00:00:00Z", week: { number: 1 },
            competitions: [{
              status: { type: { name: "STATUS_FINAL", state: "post", completed: true, description: "Final" } },
              competitors: [
                { homeAway: "home", team: { abbreviation: "DET" } },
                { homeAway: "away", team: { abbreviation: "GB" } },
              ],
            }],
          },
          {
            id: "future", date: "2026-09-08T00:00:00Z", week: { number: 2 },
            competitions: [{
              status: { type: { name: "STATUS_SCHEDULED", state: "pre", completed: false, description: "Scheduled" } },
              competitors: [
                { homeAway: "away", team: { abbreviation: "DET" } },
                { homeAway: "home", team: { abbreviation: "CHI" } },
              ],
            }],
          },
        ],
      };
    }
    return gamelog(url.includes("season=2025") ? 2025 : 2026);
  });
  const normalized = await provider.getPlayerHistory({
    espnPlayerId: "4429795",
    canonicalPlayerId: "canonical-gibbs",
    position: "RB",
    team: "DET",
    season: 2026,
    scoringFormat: "PPR",
  });
  assert.deepEqual(normalized.games.map((game) => [game.eventId, game.status]), [
    ["played", "COMPLETED"],
    ["future", "UPCOMING"],
  ]);
  assert.deepEqual(normalized.career.map((season) => season.season), [2025]);
  assert.ok(urls.every((url) => !url.toLowerCase().includes("fantasy")));
  assert.ok(urls.some((url) => url.includes("/athletes/4429795/gamelog?season=2026")));
  assert.ok(urls.some((url) => url.includes("/teams/det/schedule?season=2026")));
});

test("schedule status is authoritative and an individual box-score failure preserves usable data", async () => {
  const qbNames = [
    "completions", "passingAttempts", "passingYards", "passingTouchdowns", "interceptions",
    "rushingAttempts", "rushingYards", "rushingTouchdowns",
  ];
  const qbValues = ["20", "30", "250", "2", "1", "5", "40", "1"];
  const provider = new ESPNHistoricalStatsProvider(async (url) => {
    if (url.includes("/summary?")) throw new Error("box score unavailable");
    if (url.includes("/schedule?")) {
      const event = (id: string, week: number, status: Record<string, unknown>) => ({
        id, date: `2026-09-0${week}T00:00:00Z`, week: { number: week },
        competitions: [{
          status: { type: status },
          competitors: [
            { homeAway: "home", team: { abbreviation: "BUF" } },
            { homeAway: "away", team: { abbreviation: "MIA" } },
          ],
        }],
      });
      return { events: [
        event("live", 1, { name: "STATUS_IN_PROGRESS", state: "in", description: "3rd Quarter" }),
        event("final", 2, { name: "STATUS_FINAL", state: "post", completed: true, description: "Final" }),
      ] };
    }
    return {
      names: qbNames,
      events: {
        live: {
          week: 1, gameDate: "2026-09-01T00:00:00Z", atVs: "vs",
          gameResult: "W", score: "20-10", opponent: { abbreviation: "MIA" },
        },
        final: {
          week: 2, gameDate: "2026-09-02T00:00:00Z", atVs: "vs",
          gameResult: "W", score: "24-10", opponent: { abbreviation: "MIA" },
        },
      },
      seasonTypes: [{
        categories: [{
          type: "event", splitType: "2",
          events: [
            { eventId: "live", stats: qbValues },
            { eventId: "final", stats: qbValues },
          ],
          totals: qbValues,
        }],
      }],
      filters: [{ name: "season", options: [{ value: "2026" }] }],
    };
  });
  const normalized = await provider.getPlayerHistory({
    espnPlayerId: "3918298",
    canonicalPlayerId: "canonical-allen",
    position: "QB",
    team: "BUF",
    season: 2026,
    scoringFormat: "PPR",
  });
  assert.equal(normalized.games[0].status, "IN_PROGRESS");
  assert.equal(normalized.games[0].stats, null);
  assert.equal(normalized.games[0].fantasyPoints, null);
  assert.equal(normalized.games[1].status, "COMPLETED");
  assert.equal(normalized.games[1].stats?.passingYards, 250);
  assert.equal(normalized.games[1].fantasyPoints, null);
  assert.match(normalized.warning ?? "", /box scores/);
});

test("missing all available career seasons without current logs returns a partial warning", async () => {
  const provider = new ESPNHistoricalStatsProvider(async (url) => {
    if (url.includes("season=2025")) throw new Error("season unavailable");
    if (url.includes("/schedule?")) return { events: [] };
    return {
      names,
      events: {},
      seasonTypes: [{
        displayTeam: "DET",
        categories: [{ type: "event", splitType: "2", events: [], totals: values }],
      }],
      filters: [{ name: "season", options: [{ value: "2026" }, { value: "2025" }] }],
    };
  });
  const result = await provider.getPlayerHistory({
    espnPlayerId: "4429795", canonicalPlayerId: "canonical-gibbs",
    position: "RB", team: "DET", season: 2026, scoringFormat: "PPR",
  });
  assert.deepEqual(result.games, []);
  assert.deepEqual(result.career, []);
  assert.match(result.warning ?? "", /2025 career statistics are temporarily unavailable/);
});

test("malformed ESPN game logs report a parse failure rather than an empty season", () => {
  assert.throws(() => normalizeEspnGameLog({ names: [], events: {} }, 2025, "PPR", "RB"),
    { status: 502 });
});

test("ESPN filter-only response for a season without appearances is valid empty data", () => {
  const parsed = normalizeEspnGameLog({
    filters: [
      { name: "league", value: "nfl", options: [{ value: "nfl" }] },
      { name: "season", value: "2022", options: [{ value: "2023" }, { value: "2024" }] },
    ],
  }, 2022, "PPR", "RB");
  assert.deepEqual(parsed.games, []);
  assert.equal(parsed.totals, null);
  assert.deepEqual(parsed.availableSeasons, [2023, 2024]);
  assert.throws(() => normalizeEspnGameLog({
    filters: [{ name: "season", value: "2024", options: [] }],
  }, 2022, "PPR", "RB"), { status: 502 });
});

test("future-only rookie schedule and true-empty valid ESPN payload remain successful", async () => {
  const provider = new ESPNHistoricalStatsProvider(async (url) => {
    if (url.includes("/schedule?")) return { events: [{
      id: "future-rookie", date: "2026-09-08T00:00:00Z", week: { number: 1 },
      competitions: [{
        status: { type: { state: "pre", name: "STATUS_SCHEDULED" } },
        competitors: [
          { homeAway: "home", team: { abbreviation: "ARI" } },
          { homeAway: "away", team: { abbreviation: "SEA" } },
        ],
      }],
    }] };
    return { names: [], events: {}, seasonTypes: [], filters: [
      { name: "season", value: "2026", options: [{ value: "2026" }] },
    ] };
  });
  const input = {
    espnPlayerId: "4870808", canonicalPlayerId: "rookie",
    position: "RB", team: "ARI", season: 2026, scoringFormat: "PPR" as const,
  };
  const future = await provider.getPlayerHistory(input);
  assert.equal(future.games[0].status, "UPCOMING");
  assert.equal(future.games[0].stats, null);
  assert.deepEqual(future.career, []);
  const emptyProvider = new ESPNHistoricalStatsProvider(async (url) =>
    url.includes("/schedule?") ? { events: [] } : {
      names: [], events: {}, seasonTypes: [],
      filters: [{ name: "season", value: "2026", options: [{ value: "2026" }] }],
    });
  const empty = await emptyProvider.getPlayerHistory(input);
  assert.deepEqual(empty.games, []);
  assert.deepEqual(empty.career, []);
  assert.equal(empty.warning, null);
});

function result(points: number | null): Omit<HistoricalStatsResult, "sourceStatus"> {
  return {
    canonicalPlayerId: "canonical-1", season: 2026, scoringFormat: "PPR",
    source: "ESPN", fetchedAt: "2026-09-24T00:00:00Z", warning: null,
    games: [{
      eventId: "1", season: 2026, week: 1, date: "2026-09-01T00:00:00Z",
      opponent: "GB", homeAway: "HOME", status: "COMPLETED", statusDetail: "Final",
      result: "W 20-10", stats: points === null ? null : complete, fantasyPoints: points,
    }],
    career: [],
  };
}

afterEach(clearHistoricalStatsCacheForTests);

test("coalesces concurrent cache misses and respects finite freshness", async () => {
  let calls = 0;
  const loader = async () => { calls += 1; await Promise.resolve(); return result(10); };
  const options = { freshTtlMs: 100, staleTtlMs: 1_000, now: 10 };
  const [a, b] = await Promise.all([
    loadHistoricalStatsCached("same", loader, options),
    loadHistoricalStatsCached("same", loader, options),
  ]);
  assert.equal(calls, 1);
  assert.equal(a.games[0].fantasyPoints, 10);
  assert.equal(b.sourceStatus, "FRESH");
  await loadHistoricalStatsCached("same", loader, { ...options, now: 50 });
  assert.equal(calls, 1);
});

test("partial ESPN responses use a short retry freshness window", async () => {
  let calls = 0;
  const loader = async () => {
    calls += 1;
    return { ...result(10), warning: "Some ESPN data is temporarily unavailable." };
  };
  await loadHistoricalStatsCached("partial", loader, {
    freshTtlMs: 5 * 60_000, staleTtlMs: 1_000_000, now: 0,
  });
  await loadHistoricalStatsCached("partial", loader, {
    freshTtlMs: 5 * 60_000, staleTtlMs: 1_000_000, now: 61_000,
  });
  assert.equal(calls, 2);
});

test("refresh replaces incomplete post-game data with finalized statistics", async () => {
  await loadHistoricalStatsCached("finalize", async () => result(null), {
    freshTtlMs: 1, staleTtlMs: 1_000, now: 0,
  });
  const finalized = await loadHistoricalStatsCached("finalize", async () => result(24), {
    freshTtlMs: 100, staleTtlMs: 1_000, now: 2,
  });
  assert.equal(finalized.games[0].fantasyPoints, 24);
});

test("returns stale cached data on ESPN failure and throws when no cache exists", async () => {
  await loadHistoricalStatsCached("stale", async () => result(10), {
    freshTtlMs: 1, staleTtlMs: 1_000, now: 0,
  });
  const stale = await loadHistoricalStatsCached("stale", async () => { throw new Error("ESPN down"); }, {
    freshTtlMs: 1, staleTtlMs: 1_000, now: 2,
  });
  assert.equal(stale.sourceStatus, "STALE");
  assert.match(stale.warning ?? "", /cached statistics/);
  await assert.rejects(
    loadHistoricalStatsCached("empty", async () => { throw new Error("ESPN down"); }, {
      freshTtlMs: 1, staleTtlMs: 1_000, now: 2,
    }),
    /ESPN down/,
  );
});

test("an initial provider failure is not cached and retry can load fresh player data", async () => {
  let attempts = 0;
  const loader = async () => {
    if (++attempts === 1) throw new Error("network unavailable");
    return result(18);
  };
  const options = { freshTtlMs: 10_000, staleTtlMs: 20_000, now: 100 };
  await assert.rejects(loadHistoricalStatsCached("retry", loader, options), /network unavailable/);
  const retried = await loadHistoricalStatsCached("retry", loader, options);
  assert.equal(attempts, 2);
  assert.equal(retried.sourceStatus, "FRESH");
  assert.equal(retried.games[0].fantasyPoints, 18);
});