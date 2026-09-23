import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { createRankingsRouter } from "../src/routes/rankings";
import { buildRankingsBaseline, type RankingsQuery } from "../src/lib/rankingsBaseline";

async function withRouter(authenticated: boolean, run: (base: string, calls: RankingsQuery[]) => Promise<void>, fail = false) {
  const calls: RankingsQuery[] = [];
  const app = express();
  app.use("/api/rankings", createRankingsRouter({
    getAuthenticatedUserId: () => authenticated ? "verified-clerk-user" : null,
    getBaseline: async query => {
      calls.push(query);
      if (fail) throw new Error("private database failure");
      return buildRankingsBaseline({ query, snapshot: null, canonicalPlayers: [], rows: [] });
    },
  }));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try { await run(`http://127.0.0.1:${address.port}/api/rankings/baseline`, calls); }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}

test("unauthenticated users cannot spoof identity via query or headers", async () => {
  await withRouter(false, async (base, calls) => {
    const response = await fetch(`${base}?userId=spoof&leagueId=anything`, { headers: { "x-user-id": "spoof", authorization: "Bearer fake" } });
    assert.equal(response.status, 401);
    assert.equal(calls.length, 0);
  });
});
test("authenticated baseline requires no league or membership; defaults and weekly accepted", async () => {
  await withRouter(true, async (base, calls) => {
    assert.equal((await fetch(base)).status, 200);
    assert.equal(calls[0].mode, "DRAFT");
    assert.equal(calls[0].scoringFormat, "PPR");
    assert.equal(calls[0].week, null);
    assert.equal((await fetch(`${base}?mode=WEEKLY&week=1&season=2026&scoringFormat=STANDARD`)).status, 200);
    assert.equal(calls[1].week, 1);
  });
});
test("invalid enums, years, week scope, repeated/object parameters and identity parameters rejected before service", async () => {
  const invalid = [
    "mode=weekly", "scoringFormat=0.5", "season=26", "season=0202", "season=2026.0", "season=2026x",
    "season=", "season=2026&season=2025", "mode=WEEKLY", "mode=WEEKLY&week=0",
    "mode=WEEKLY&week=19", "mode=WEEKLY&week=1.5", "mode=WEEKLY&week=1&week=2",
    "week=1", "mode=REST_OF_SEASON&week=1", "mode[x]=DRAFT", "userId=spoof", "leagueId=other",
  ];
  await withRouter(true, async (base, calls) => {
    for (const query of invalid) assert.equal((await fetch(`${base}?${query}`)).status, 400, query);
    assert.equal(calls.length, 0);
  });
});
test("database failure is 503 and does not leak database details or synthesize NOT_READY", async () => {
  await withRouter(true, async base => {
    const response = await fetch(base);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Rankings baseline unavailable" });
  }, true);
});