import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import { RankingSetError, RankingSetsService } from "../src/lib/rankingSets";
import { createRankingSetsRouter } from "../src/routes/rankingSets";

const publication = {
  snapshotId: "snapshot-1",
  publicationDate: "2026-09-24",
  publishedAt: "2026-09-24T17:00:00.000Z",
  sourceRevision: 7,
  status: "created" as const,
};

const history = {
  rankingSetId: "set-1",
  canonicalPlayerId: "player-1",
  timezone: "UTC" as const,
  history: [{
    snapshotId: "snapshot-1",
    publicationDate: "2026-09-24",
    publishedAt: "2026-09-24T17:00:00.000Z",
    sourceRevision: 7,
    overallRank: 1,
    positionalRank: 1,
    tier: { id: "s", name: "S", color: "#123456" },
    overallMovement: null,
    positionalMovement: null,
  }],
};

const publicationStatus = {
  rankingSetId: "set-1",
  currentRevision: 7,
  publicationDate: "2026-09-24",
  publishedAt: "2026-09-24T17:00:00.000Z",
  sourceRevision: 7,
  status: "PUBLISHED_TODAY" as const,
  canPublish: false,
  timezone: "UTC" as const,
};

async function withServer(
  owner: string | null,
  overrides: {
    publishRankingSet?: (owner: string, setId: string, expectedRevision?: number) => Promise<typeof publication>;
    getRankingPublicationStatus?: (owner: string, setId: string) => Promise<typeof publicationStatus>;
    getRankingPlayerHistory?: (owner: string, setId: string, playerId: string) => Promise<typeof history>;
  },
  run: (base: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use("/api/rankings/sets", createRankingSetsRouter({
    service: new RankingSetsService(),
    getAuthenticatedUserId: () => owner,
    requireCustomRankings: (_req, _res, next) => next(),
    ...overrides,
  }));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await run(`http://127.0.0.1:${address.port}/api/rankings/sets`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("ranking history routes reject unauthenticated requests without calling services", async () => {
  let calls = 0;
  await withServer(null, {
    publishRankingSet: async () => { calls += 1; return publication; },
    getRankingPublicationStatus: async () => { calls += 1; return publicationStatus; },
    getRankingPlayerHistory: async () => { calls += 1; return history; },
  }, async base => {
    const publish = await fetch(`${base}/set-1/publish`, { method: "POST" });
    assert.equal(publish.status, 401);
    assert.deepEqual(await publish.json(), { error: "Unauthorized" });
    const read = await fetch(`${base}/set-1/players/player-1/history`);
    assert.equal(read.status, 401);
    assert.deepEqual(await read.json(), { error: "Unauthorized" });
    const status = await fetch(`${base}/set-1/publication-status`);
    assert.equal(status.status, 401);
    assert.equal(calls, 0);
  });
});

test("ranking history routes scope publish and reads to the authenticated owner", async () => {
  const calls: string[][] = [];
  await withServer("owner-1", {
    publishRankingSet: async (owner, setId, expectedRevision) => {
      calls.push(["publish", owner, setId, String(expectedRevision)]);
      return publication;
    },
    getRankingPublicationStatus: async (owner, setId) => {
      calls.push(["status", owner, setId]);
      return publicationStatus;
    },
    getRankingPlayerHistory: async (owner, setId, playerId) => {
      calls.push(["history", owner, setId, playerId]);
      return history;
    },
  }, async base => {
    const publish = await fetch(`${base}/set-1/publish`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: 7 }),
    });
    assert.equal(publish.status, 200);
    assert.deepEqual(await publish.json(), publication);
    const status = await fetch(`${base}/set-1/publication-status`);
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), publicationStatus);
    const read = await fetch(`${base}/set-1/players/player-1/history`);
    assert.equal(read.status, 200);
    assert.deepEqual(await read.json(), history);
  });
  assert.deepEqual(calls, [
    ["publish", "owner-1", "set-1", "7"],
    ["status", "owner-1", "set-1"],
    ["history", "owner-1", "set-1", "player-1"],
  ]);
});

test("ranking history routes preserve owner-scoped 404 errors", async () => {
  const missing = async (): Promise<never> => {
    throw new RankingSetError(404, "Ranking set not found.");
  };
  await withServer("owner-1", {
    publishRankingSet: missing,
    getRankingPublicationStatus: missing,
    getRankingPlayerHistory: missing,
  }, async base => {
    for (const [path, method] of [
      ["/missing/publish", "POST"],
      ["/missing/publication-status", "GET"],
      ["/missing/players/player-1/history", "GET"],
    ]) {
      const response = await fetch(`${base}${path}`, { method });
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { error: "Ranking set not found." });
    }
  });
});

test("publish remains body-optional and rejects invalid revision bodies", async () => {
  const revisions: Array<number | undefined> = [];
  await withServer("owner-1", {
    publishRankingSet: async (_owner, _setId, expectedRevision) => {
      revisions.push(expectedRevision);
      return publication;
    },
  }, async base => {
    assert.equal((await fetch(`${base}/set-1/publish`, { method: "POST" })).status, 200);
    for (const body of [
      { expectedRevision: 0 },
      { expectedRevision: 1.5 },
      { expectedRevision: 7, publicationDate: "2026-09-24" },
    ]) {
      const invalid = await fetch(`${base}/set-1/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(invalid.status, 400);
      assert.deepEqual(await invalid.json(), { error: "Invalid publication request." });
    }
  });
  assert.deepEqual(revisions, [undefined]);
});

test("publish exposes revision conflicts without sanitizing them", async () => {
  await withServer("owner-1", {
    publishRankingSet: async () => {
      throw new RankingSetError(409, "Ranking set revision conflict; reload before publishing.");
    },
  }, async base => {
    const response = await fetch(`${base}/set-1/publish`, { method: "POST" });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: "Ranking set revision conflict; reload before publishing.",
    });
  });
});

test("ranking history routes do not leak unexpected backend errors", async () => {
  await withServer("owner-1", {
    publishRankingSet: async () => { throw new Error("sensitive database detail"); },
  }, async base => {
    const response = await fetch(`${base}/set-1/publish`, { method: "POST" });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Ranking sets unavailable" });
  });
});