import assert from "node:assert/strict";
import test from "node:test";

// The module reaches the database only inside getLeagueTradeReviews; a placeholder lets the pure parts load.
process.env.DATABASE_URL ??= "postgres://unused:unused@localhost:5432/unused";
const { reviewTrades, firstWeekAfter, shapeFromSettings } = await import("../src/lib/valuation/tradeReview");

const settings = { scoringFormat: "PPR", pprValue: 1, teamCount: 4, qbSlots: 1, rbSlots: 1, wrSlots: 1, teSlots: 0, flexSlots: 0, superflex: false, kSlots: 0, defSlots: 0, benchSpots: 3, values: {} };
const lineup = (team: number, week: number, extra: Array<[string, string, number, boolean]> = []) => [
  [`T${team}QB1`, "QB", 22 - team, true], [`T${team}QB2`, "QB", 16, false],
  [`T${team}RB1`, "RB", 16 - team, true], [`T${team}RB2`, "RB", 9, false],
  [`T${team}WR1`, "WR", 15 - team, true], [`T${team}WR2`, "WR", 8, false], ...extra,
].map(([id, position, points, start]) => ({ providerPlayerId: id as string, canonicalPlayerId: null, displayName: `Player ${id}`, position: position as string, lineupStatus: start ? "STARTER" as const : "BENCH" as const, points: points as number }));

function overview(weeksPlayed = 10, completion = "COMPLETE") {
  const matchups = [];
  for (let week = 1; week <= weeksPlayed; week += 1) {
    const got = week >= 6;
    matchups.push({ week, matchupId: "1", completionState: completion, participants: [
      { teamId: "A", providerTeamId: "1", teamName: "Alpha", points: 0, customPoints: null, score: 0, lineup: lineup(0, week, got ? [["X", "QB", 24, true]] : []) },
      { teamId: "B", providerTeamId: "2", teamName: "Bravo", points: 0, customPoints: null, score: 0, lineup: lineup(1, week, got ? [["Y", "WR", 30, week <= 8]] : []) },
    ] }, { week, matchupId: "2", completionState: completion, participants: [
      { teamId: "C", providerTeamId: "3", teamName: "C", points: 0, customPoints: null, score: 0, lineup: lineup(2, week) },
      { teamId: "D", providerTeamId: "4", teamName: "D", points: 0, customPoints: null, score: 0, lineup: lineup(3, week) },
    ] });
  }
  const asset = (id: string, position: string) => ({ kind: "PLAYER" as const, providerPlayerId: id, displayName: `Player ${id}`, position });
  return {
    league: { season: "2026", settings },
    matchups,
    tradeHistory: { availability: "AVAILABLE" as const, capturedAt: null, trades: [
      { id: "t1", occurredAt: "2026-10-14T15:00:00Z", week: 6, status: "complete", warnings: [], teams: [
        { teamId: "A", providerTeamId: "1", teamName: "Alpha", sent: [asset("Y", "WR")], received: [asset("X", "QB")] },
        { teamId: "B", providerTeamId: "2", teamName: "Bravo", sent: [asset("X", "QB")], received: [asset("Y", "WR"), { kind: "DRAFT_PICK" as const, season: "2027", round: 3 }] },
      ] },
      { id: "t3", occurredAt: null, week: 7, status: "complete", warnings: [], teams: [
        { teamId: "A", providerTeamId: "1", teamName: "Alpha", sent: [], received: [] }, { teamId: "B", providerTeamId: "2", teamName: "Bravo", sent: [], received: [] }, { teamId: "C", providerTeamId: "3", teamName: "C", sent: [], received: [] },
      ] },
    ] },
  } as never;
}

test("league shape comes from the saved settings", () => {
  assert.deepEqual(shapeFromSettings({ ...settings, superflex: true, flexSlots: 2 } as never), { teams: 4, qb: 1, rb: 1, wr: 1, te: 0, flex: 2, superflex: 1, bench: 3 });
});

test("a trade before that week's first kickoff counts the week; after it, the next week", () => {
  const kick = new Map([[6, new Date("2026-10-15T23:15:00Z")]]);
  assert.equal(firstWeekAfter({ week: 6, occurredAt: "2026-10-14T15:00:00Z" }, kick), 6);
  assert.equal(firstWeekAfter({ week: 6, occurredAt: "2026-10-18T22:00:00Z" }, kick), 7);
  assert.equal(firstWeekAfter({ week: 6, occurredAt: "2026-10-18T22:00:00Z" }, new Map()), 6);
  assert.equal(firstWeekAfter({ week: null, occurredAt: null }, kick), null);
});

test("a graded trade names the winner by starters' points over replacement", () => {
  const [review, three] = reviewTrades(overview(), new Map([[6, new Date("2026-10-15T23:15:00Z")]]));
  assert.equal(review.status, "GRADED");
  assert.deepEqual([review.fromWeek, review.weeksCounted], [6, 5]);
  const [alpha, bravo] = review.teams;
  assert.deepEqual([alpha.players[0].displayName, alpha.players[0].weeksStarted, alpha.startedPoints], ["Player X", 5, 120]);
  assert.deepEqual([bravo.players[0].weeksStarted, bravo.players[0].weeksRostered, bravo.startedPoints, bravo.picksReceived], [3, 5, 90, 1]);
  // Alpha's QB outscored Bravo's WR 120 to 90 as starters, but over replacement the WR was worth far more.
  assert.equal(review.winnerTeamId, "B");
  assert.ok(bravo.overReplacement > alpha.overReplacement);
  assert.equal(review.note, "Draft picks in this trade are not graded.");
  assert.equal(three.status, "NOT_GRADED");
  assert.equal(three.note, "Only two-team trades are graded.");
});

test("weeks that are not final are ignored, and no final weeks means too early", () => {
  const [review] = reviewTrades(overview(10, "IN_PROGRESS"));
  assert.equal(review.status, "TOO_EARLY");
  const [early] = reviewTrades(overview(5));
  assert.equal(early.status, "TOO_EARLY");
  assert.equal(early.weeksCounted, 0);
});

test("a week the sync judged final counts even when the raw state says otherwise", () => {
  const league = overview(10, "UNKNOWN") as unknown as { matchups: Array<Record<string, unknown>> };
  for (const matchup of league.matchups) matchup.effectiveFinalization = { completionState: "COMPLETE", structurallyValid: true, sameSeason: true };
  const [review] = reviewTrades(league as never);
  assert.equal(review.status, "GRADED");
  assert.equal(review.weeksCounted, 5);
});
