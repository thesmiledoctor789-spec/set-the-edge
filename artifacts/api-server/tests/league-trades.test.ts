import { strict as assert } from "node:assert";
import { test } from "node:test";
import { projectLeagueTrades } from "../src/lib/leagueTrades";

test("projects only explicit trades with newest-first ordering and transfer direction", () => {
  const teams = new Map([
    ["1", { teamId: "team-1", teamName: "Alpha" }],
    ["2", { teamId: "team-2", teamName: "Beta" }],
    ["3", { teamId: "team-3", teamName: "Gamma" }],
  ]);
  const trades = projectLeagueTrades(
    [
      {
        week: 2,
        transactionId: "older",
        transaction: {
          type: "trade",
          status: "complete",
          created: 1700000000000,
          roster_ids: [1, 2],
          adds: { player_received: 1 },
          drops: { player_sent: 2 },
          draft_picks: [
            {
              season: "2027",
              round: 2,
              roster_id: 3,
              previous_owner_id: 2,
              owner_id: 1,
            },
          ],
        },
      },
      {
        week: 3,
        transactionId: "newer",
        transaction: {
          type: "trade",
          status: "pending",
          created: 1701000000000,
          roster_ids: [1, 2, 3],
          adds: { player_multi: 3 },
          drops: { player_multi_sent: 1 },
        },
      },
      {
        week: 4,
        transactionId: "waiver",
        transaction: { type: "waiver", created: 1800000000000 },
      },
    ],
    teams,
  );
  assert.deepEqual(trades.map((trade) => trade.id), ["newer", "older"]);
  assert.equal(trades.length, 2);
  assert.equal(trades[0]?.status, "pending");
  assert.ok(trades[0]?.warnings.some((warning) => warning.includes("pending")));
  const older = trades[1]!;
  const alpha = older.teams.find((team) => team.providerTeamId === "1")!;
  const beta = older.teams.find((team) => team.providerTeamId === "2")!;
  assert.equal(alpha.received[0]?.providerPlayerId, "player_received");
  assert.equal(beta.sent[0]?.providerPlayerId, "player_sent");
  assert.equal(alpha.received[1]?.kind, "DRAFT_PICK");
  assert.equal(beta.sent[1]?.kind, "DRAFT_PICK");
  assert.equal(alpha.received[1]?.originalProviderTeamId, "3");
  assert.equal(alpha.received[1]?.originalTeamName, "Gamma");
});

test("keeps unresolved player identity and unavailable values explicit", () => {
  const [trade] = projectLeagueTrades(
    [
      {
        week: 1,
        transactionId: "identity",
        transaction: {
          type: "trade",
          roster_ids: ["1", "2"],
          adds: { unknown: "1" },
          drops: { known: "2" },
        },
      },
    ],
    new Map([["1", { teamId: "team-1", teamName: "Alpha" }]]),
    new Map([
      [
        "known",
        {
          canonicalPlayerId: "canonical-known",
          displayName: "Known",
          position: "WR",
        },
      ],
    ]),
  );
  assert.equal(trade?.teams[0]?.received[0]?.canonicalPlayerId, null);
  assert.equal(trade?.teams[1]?.sent[0]?.canonicalPlayerId, "canonical-known");
  assert.equal(trade?.teams[1]?.teamId, null);
});