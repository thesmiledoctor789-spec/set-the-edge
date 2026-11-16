import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import {
  cachedPublicPreview,
  createRankingsRouter,
  publicPreviewEnabled,
  toPublicRankingsPreview,
  type PublicRankingsPreview,
} from "../src/routes/rankings";

const fullPlayer = (rank: number) => ({
  rank,
  canonicalPlayerId: `canonical-${rank}`,
  playerName: `Player ${rank}`,
  position: "WR",
  team: rank % 2 ? "KC" : null,
  marketValue: 9000 - rank,
  baselineValue: 9000 - rank,
  valueStatus: "PROVIDER_VALUE",
  source: "statsguy",
  sourceAsOf: "2026-11-01T00:00:00.000Z",
});

test("public preview keeps only the first players and drops values and ids", () => {
  const preview = toPublicRankingsPreview({
    status: "READY",
    baseline: { sourceAsOf: "2026-11-01T00:00:00.000Z" },
    players: Array.from({ length: 40 }, (_, i) => fullPlayer(i + 1)),
  } as never, 25);
  assert.equal(preview.players.length, 25);
  assert.equal(preview.totalPlayers, 40);
  assert.equal(preview.sourceAsOf, "2026-11-01T00:00:00.000Z");
  assert.deepEqual(Object.keys(preview.players[0]).sort(), ["playerName", "position", "rank", "team"]);
  assert.doesNotMatch(JSON.stringify(preview), /canonical-|marketValue|baselineValue/);
});

test("public preview tolerates a not-ready baseline", () => {
  const preview = toPublicRankingsPreview({ status: "NOT_READY", players: [] } as never);
  assert.equal(preview.status, "NOT_READY");
  assert.deepEqual(preview.players, []);
});

test("preview loader is cached and shared between concurrent callers", async () => {
  let loads = 0;
  let time = 0;
  const value: PublicRankingsPreview = {
    status: "READY", sourceAsOf: null, limit: 25, totalPlayers: 1,
    players: [{ rank: 1, playerName: "A", position: "RB", team: null }],
  };
  const cached = cachedPublicPreview(async () => { loads += 1; return value; }, 1000, () => time);
  await Promise.all([cached(), cached()]);
  await cached();
  assert.equal(loads, 1);
  time = 1001;
  await cached();
  assert.equal(loads, 2);
});

test("PUBLIC_RANKINGS_PREVIEW=off disables the preview", () => {
  assert.equal(publicPreviewEnabled({}), true);
  assert.equal(publicPreviewEnabled({ PUBLIC_RANKINGS_PREVIEW: "off" }), false);
  assert.equal(publicPreviewEnabled({ PUBLIC_RANKINGS_PREVIEW: "FALSE" }), false);
});

async function withPreviewRouter(
  options: { enabled?: boolean; fail?: boolean },
  run: (base: string) => Promise<void>,
) {
  const app = express();
  app.use("/api/rankings", createRankingsRouter({
    getAuthenticatedUserId: () => null,
    getBaseline: async () => { throw new Error("baseline must not be read for the preview"); },
    getPreview: async () => {
      if (options.fail) throw new Error("private database failure");
      return { status: "READY", sourceAsOf: null, limit: 25, totalPlayers: 1, players: [{ rank: 1, playerName: "A", position: "RB", team: "KC" }] };
    },
    previewEnabled: () => options.enabled ?? true,
  }));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try { await run(`http://127.0.0.1:${address.port}/api/rankings`); }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}

test("signed-out visitors can read the preview but not the full baseline", async () => {
  await withPreviewRouter({}, async base => {
    const preview = await fetch(`${base}/preview`);
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).players[0].playerName, "A");
    assert.equal((await fetch(`${base}/baseline`)).status, 401);
  });
});

test("preview is hidden when disabled and never leaks failure details", async () => {
  await withPreviewRouter({ enabled: false }, async base => {
    assert.equal((await fetch(`${base}/preview`)).status, 404);
  });
  await withPreviewRouter({ fail: true }, async base => {
    const response = await fetch(`${base}/preview`);
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /private database failure/);
  });
});
