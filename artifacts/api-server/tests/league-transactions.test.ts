import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  projectLeagueWaiverTransactions,
  transactionType,
} from "../src/lib/leagueTransactions";

const teams = new Map([
  ["1", { teamId: "team-1", teamName: "Alpha" }],
  ["2", { teamId: "team-2", teamName: "Beta" }],
]);

test("classifies only explicit provider transaction types", () => {
  assert.equal(transactionType("waiver"), "WAIVER");
  assert.equal(transactionType("free_agent"), "FREE_AGENT");
  assert.equal(transactionType("add"), "ADD");
  assert.equal(transactionType("drop"), "DROP");
  assert.equal(transactionType(""), "UNKNOWN");
  assert.equal(transactionType(undefined), "UNKNOWN");
});

test("retains a known-status transaction with no provider type as UNKNOWN", () => {
  const [transaction] = projectLeagueWaiverTransactions(
    [
      {
        week: 1,
        transactionId: "missing-type",
        transaction: { status: "pending", adds: null, drops: null },
      },
    ],
    teams,
  );
  assert.equal(transaction?.type, "UNKNOWN");
  assert.equal(transaction?.providerType, null);
  assert.equal(transaction?.status, "pending");
});

test("projects pure add, pure drop, combined unknown, pending, and failed transactions", () => {
  const projected = projectLeagueWaiverTransactions(
    [
      {
        week: 0,
        transactionId: "pure-add",
        transaction: {
          type: "add",
          status: "pending",
          created: 1700000000000,
          adds: { "p-add": 1 },
          drops: null,
        },
      },
      {
        week: 2,
        transactionId: "pure-drop",
        transaction: {
          type: "drop",
          status: "failed",
          created: 1700000001000,
          adds: null,
          drops: { "p-drop": 2 },
        },
      },
      {
        week: 3,
        transactionId: "combined",
        transaction: {
          type: "unrecognized",
          status: "complete",
          created: 1700000002000,
          adds: { "p-in": 1 },
          drops: { "p-out": 1 },
        },
      },
    ],
    teams,
  );
  assert.deepEqual(projected.map((transaction) => transaction.id), [
    "combined",
    "pure-drop",
    "pure-add",
  ]);
  assert.equal(projected[2]?.type, "ADD");
  assert.equal(projected[2]?.week, 0);
  assert.equal(projected[2]?.status, "pending");
  assert.equal(projected[2]?.teams[0]?.added[0]?.providerPlayerId, "p-add");
  assert.equal(projected[1]?.type, "DROP");
  assert.equal(projected[1]?.status, "failed");
  assert.equal(projected[1]?.teams[0]?.dropped[0]?.providerPlayerId, "p-drop");
  assert.equal(projected[0]?.type, "UNKNOWN");
  assert.equal(projected[0]?.teams[0]?.added[0]?.providerPlayerId, "p-in");
  assert.equal(projected[0]?.teams[0]?.dropped[0]?.providerPlayerId, "p-out");
});

test("preserves zero and missing FAAB, dates, unresolved identity, and malformed movement warnings", () => {
  const [zero] = projectLeagueWaiverTransactions(
    [
      {
        week: 1,
        transactionId: "zero",
        transaction: {
          type: "waiver",
          status: "complete",
          created: "not-a-date",
          status_updated: 1700000000000,
          settings: { waiver_bid: 0 },
          adds: { unknown: 1 },
          drops: null,
        },
      },
      {
        week: 1,
        transactionId: "missing-bid",
        transaction: {
          type: "free_agent",
          settings: null,
          adds: { "p-free": 1 },
        },
      },
    ],
    teams,
  );
  assert.equal(zero?.waiverBid, 0);
  assert.equal(zero?.occurredAt, new Date(1700000000000).toISOString());
  assert.equal(zero?.teams[0]?.added[0]?.canonicalPlayerId, null);
  const missingBid = projectLeagueWaiverTransactions(
    [
      {
        week: 1,
        transactionId: "missing-bid",
        transaction: {
          type: "free_agent",
          settings: null,
          adds: { "p-free": 1 },
        },
      },
    ],
    teams,
  )[0]!;
  assert.equal(missingBid.waiverBid, null);
  const malformed = projectLeagueWaiverTransactions(
    [
      {
        week: 1,
        transactionId: "malformed",
        transaction: { type: "waiver", settings: { waiver_bid: -1 }, adds: ["bad"] },
      },
    ],
    teams,
  )[0]!;
  assert.equal(malformed.teams.length, 0);
  assert.equal(malformed.waiverBid, null);
  assert.ok(malformed.warnings.some((warning) => warning.includes("malformed")));
});

test("does not assign a multi-team waiver bid to a team", () => {
  const [transaction] = projectLeagueWaiverTransactions(
    [
      {
        week: 4,
        transactionId: "multi",
        transaction: {
          type: "waiver",
          settings: { waiver_bid: 8 },
          roster_ids: [1, 2],
          adds: { p: 1 },
        },
      },
    ],
    teams,
  );
  assert.equal(transaction?.waiverBid, 8);
  assert.equal(transaction?.teams.length, 2);
  assert.ok(transaction?.warnings.some((warning) => warning.includes("multiple teams")));
});

test("retains the explicitly listed team when movements are unavailable", () => {
  const [transaction] = projectLeagueWaiverTransactions(
    [{ transactionId: "unknown-team", transaction: {
      type: "unfamiliar", roster_ids: [1], adds: null, drops: null,
    } }],
    teams,
  );
  assert.equal(transaction?.type, "UNKNOWN");
  assert.equal(transaction?.teams[0]?.providerTeamId, "1");
  assert.deepEqual(transaction?.teams[0]?.added, []);
  assert.deepEqual(transaction?.teams[0]?.dropped, []);
});