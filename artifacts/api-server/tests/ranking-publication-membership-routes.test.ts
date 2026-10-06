import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import { RankingSetError, RankingSetsService } from "../src/lib/rankingSets";
import { createRankingSetsRouter } from "../src/routes/rankingSets";

test("publication browsing, restore and canonical-confirmation API contracts, validation, auth and errors", async () => {
  const service = new RankingSetsService();
  let owner: string | null = "owner";
  const calls: unknown[][] = [];
  const summary = { snapshotId: "snapshot", publicationDate: "2026-09-24", publishedAt: "2026-09-24T09:00:00Z", sourceRevision: 1, playerCount: 1 };
  const result: Awaited<ReturnType<RankingSetsService["create"]>> = {
    set: {
      id: "set", name: "Rankings", season: 2026, mode: "DRAFT", scoringFormat: "PPR", week: null,
      revision: 2, baselineSnapshotId: "baseline", tiers: [{ id: "s", name: "S" }], source: "statsguy",
      sourceAsOf: null, createdAt: "2026-09-24T09:00:00Z", updatedAt: "2026-09-24T10:00:00Z",
    },
    entries: [{ canonicalPlayerId: "canonical", rank: 1, tierId: "s", note: "historical note", playerName: "Same Name", position: "RB", team: "BUF", marketRank: null, marketValue: null, valueStatus: "UNAVAILABLE" }],
  };
  const candidates = {
    candidates: [
      { canonicalPlayerId: "canonical", sleeperId: "1", playerName: "Same Name", position: "RB", team: "BUF", espnId: null },
      { canonicalPlayerId: "other-canonical", sleeperId: "2", playerName: "Same Name", position: "RB", team: "KC", espnId: "1234" },
    ],
    ambiguous: true,
  };
  service.restore = async (user, set, snapshot, body) => {
    calls.push(["restore", user, set, snapshot, body]);
    if (set === "missing") throw new RankingSetError(404, "Ranking set not found.");
    if ((body as { expectedRevision: number }).expectedRevision !== 1) throw new RankingSetError(409, "Revision conflict.");
    return result;
  };
  service.candidates = async (user, set, query) => { calls.push(["search", user, set, query]); return candidates; };
  let added = false;
  service.addPlayer = async (user, set, body) => {
    calls.push(["add", user, set, body]);
    if (added) throw new RankingSetError(409, "Player already belongs to this ranking set.");
    if ((body as { canonicalPlayerId: string }).canonicalPlayerId !== "canonical") throw new RankingSetError(409, "Player identity is ambiguous.");
    added = true;
    return result;
  };
  const app = express();
  app.use(express.json());
  app.use("/api/rankings/sets", createRankingSetsRouter({
    service, getAuthenticatedUserId: () => owner, requireCustomRankings: (_req, _res, next) => next(),
    listRankingSetPublications: async (user, set) => {
      calls.push(["list", user, set]);
      if (set === "missing") throw new RankingSetError(404, "Ranking set not found.");
      return { rankingSetId: set, publications: [summary] };
    },
    getRankingSetPublication: async (user, set, snapshot) => {
      calls.push(["detail", user, set, snapshot]);
      if (snapshot === "missing") throw new RankingSetError(404, "Publication not found.");
      if (snapshot === "broken") throw new Error("sensitive database connection detail");
      return { rankingSetId: set, publication: summary, tiers: result.set.tiers ?? [], entries: result.entries };
    },
  }));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/rankings/sets`;
    const request = (path: string, method = "GET", body?: unknown) => fetch(`${base}${path}`, {
      method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    owner = null;
    for (const [path, method, body] of [
      ["/set/publications", "GET"], ["/set/publications/snapshot", "GET"],
      ["/set/publications/snapshot/restore", "POST", { expectedRevision: 1 }],
      ["/set/player-candidates?name=Same%20Name&position=RB", "GET"],
      ["/set/players", "POST", { expectedRevision: 1, canonicalPlayerId: "canonical" }],
    ] as [string, string, unknown?][]) assert.equal((await request(path, method, body)).status, 401);
    assert.equal(calls.length, 0, "unauthenticated requests never invoke any service");
    owner = "owner";
    assert.deepEqual(await (await request("/set/publications")).json(), { rankingSetId: "set", publications: [summary] });
    const detail = await request("/set/publications/snapshot");
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).entries[0].note, "historical note");
    assert.equal((await request("/missing/publications")).status, 404);
    assert.equal((await request("/set/publications/missing")).status, 404);
    const broken = await request("/set/publications/broken");
    assert.equal(broken.status, 503);
    assert.deepEqual(await broken.json(), { error: "Ranking sets unavailable" });
    for (const body of [undefined, null, {}, { expectedRevision: 0 }, { expectedRevision: 1.5 }, { expectedRevision: "1" }, { expectedRevision: 1, deletePublication: true }]) {
      assert.equal((await request("/set/publications/snapshot/restore", "POST", body)).status, 400);
    }
    assert.equal((await request("/set/publications/snapshot/restore", "POST", { expectedRevision: 99 })).status, 409);
    assert.equal((await request("/missing/publications/snapshot/restore", "POST", { expectedRevision: 1 })).status, 404);
    const restore = await request("/set/publications/snapshot/restore", "POST", { expectedRevision: 1 });
    assert.equal(restore.status, 200);
    assert.equal((await restore.json()).set.revision, 2);
    for (const path of ["/set/player-candidates", "/set/player-candidates?name=Name", "/set/player-candidates?name=Name&position=K", "/set/player-candidates?name=Name&position=RB&fuzzy=true"]) {
      assert.equal((await request(path)).status, 400);
    }
    const searched = await request("/set/player-candidates?name=Same%20Name&position=RB");
    assert.equal(searched.status, 200);
    assert.deepEqual(await searched.json(), candidates);
    assert.equal(calls.filter(call => call[0] === "add").length, 0, "ambiguous search never adds any candidate");
    for (const body of [null, {}, { expectedRevision: 1, name: "Same Name", position: "RB" }, { expectedRevision: 1, canonicalPlayerId: "" }, { expectedRevision: 1, canonicalPlayerId: "canonical", name: "spoof" }]) {
      assert.equal((await request("/set/players", "POST", body)).status, 400);
    }
    assert.equal((await request("/set/players", "POST", { expectedRevision: 1, canonicalPlayerId: "ambiguous" })).status, 409);
    const addition = await request("/set/players", "POST", { expectedRevision: 1, canonicalPlayerId: "canonical" });
    assert.equal(addition.status, 200);
    assert.equal((await addition.json()).entries[0].canonicalPlayerId, "canonical");
    assert.equal((await request("/set/players", "POST", { expectedRevision: 2, canonicalPlayerId: "canonical" })).status, 409);
    assert.ok(calls.every(call => call[1] === "owner"), "identity always comes from authentication");
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
