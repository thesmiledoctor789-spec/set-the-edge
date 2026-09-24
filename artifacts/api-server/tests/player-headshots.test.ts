import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import {
  espnHeadshotUrl,
  getPlayerHeadshots,
  resolvePlayerHeadshots,
  type TrustedHeadshotMapping,
} from "../src/lib/headshots";
import { createPlayerHeadshotsRouter } from "../src/routes/playerHeadshots";

const active = (
  canonicalPlayerId: string,
  provider: string,
  providerPlayerId: string,
): TrustedHeadshotMapping => ({
  canonicalPlayerId,
  provider,
  providerPlayerId,
  mappingIsActive: true,
  canonicalIsActive: true,
});

test("resolves Jahmyr Gibbs to the exact ESPN combiner URL without encoding its image path", () => {
  assert.deepEqual(resolvePlayerHeadshots([active("jahmyr-gibbs", "espn", "4429795")]), [{
    canonicalPlayerId: "jahmyr-gibbs",
    url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/4429795.png",
  }]);
});

test("no mapping, inactive mappings, malformed IDs, and NFL without asset metadata return no URL", () => {
  assert.deepEqual(resolvePlayerHeadshots([]), []);
  assert.deepEqual(resolvePlayerHeadshots([
    { ...active("inactive-map", "espn", "1"), mappingIsActive: false },
    { ...active("inactive-player", "espn", "2"), canonicalIsActive: false },
    active("malformed", "espn", "../3139477"),
    active("nfl-only", "nfl", "12345"),
  ]), []);
});

test("disabled providers fail closed and unsafe hosts or identifier injection cannot form URLs", () => {
  const disabled = {
    espn: { enabled: false, allowedHost: "a.espncdn.com" },
    nfl: { enabled: false, allowedHost: "static.www.nfl.com" },
  } as const;
  assert.deepEqual(resolvePlayerHeadshots([active("one", "espn", "3139477")], disabled), []);
  assert.equal(espnHeadshotUrl("3139477?next=https://evil.example", {
    enabled: true,
    allowedHost: "a.espncdn.com",
  }), null);
  assert.equal(espnHeadshotUrl("3139477", {
    enabled: true,
    allowedHost: "a.espncdn.com/evil",
  }), null);
  assert.equal(espnHeadshotUrl("3139477", {
    enabled: true,
    allowedHost: "a.espncdn.com@evil.example",
  }), null);
});

test("ambiguous identities fail closed while exact duplicate rows are deduplicated", () => {
  const duplicate = active("safe", "espn", "10");
  const result = resolvePlayerHeadshots([
    duplicate,
    { ...duplicate },
    active("multiple-provider-ids", "espn", "20"),
    active("multiple-provider-ids", "espn", "21"),
    active("owner-a", "espn", "30"),
    active("owner-b", "espn", "30"),
  ]);
  assert.deepEqual(result, [{
    canonicalPlayerId: "safe",
    url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/10.png",
  }]);
});

test("resolver is synchronous, network-free, deterministic, and does not mutate its input", () => {
  const rows = Array.from({ length: 5_000 }, (_, index) =>
    active(`canonical-${index}`, "espn", String(index + 1)));
  const snapshot = structuredClone(rows);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error("network access is forbidden"); }) as typeof fetch;
  try {
    const started = performance.now();
    const first = resolvePlayerHeadshots(rows);
    const second = resolvePlayerHeadshots(rows);
    assert.equal(first.length, rows.length);
    assert.deepEqual(second, first);
    assert.deepEqual(rows, snapshot);
    assert.ok(performance.now() - started < 2_000);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("database service performs one bounded active mapping batch query", async () => {
  const calls: unknown[] = [];
  const client = {
    query: async (config: unknown) => {
      calls.push(config);
      return { rows: [active("one", "espn", "3139477")] };
    },
  };
  const response = await getPlayerHeadshots(client);
  assert.equal(calls.length, 1);
  const config = calls[0] as { text: string; query_timeout: number };
  assert.match(config.text, /INNER JOIN canonical_players/);
  assert.match(config.text, /p\.is_active = true/);
  assert.match(config.text, /c\.is_active = true/);
  assert.equal(config.query_timeout, 1500);
  assert.equal(response.headshots.length, 1);
});

async function withRoute(
  authenticated: boolean,
  getHeadshots: () => Promise<{ headshots: { canonicalPlayerId: string; url: string }[] }>,
  run: (url: string) => Promise<void>,
) {
  const app = express();
  app.use("/api/player-headshots", createPlayerHeadshotsRouter({
    getAuthenticatedUserId: () => authenticated ? "verified-user" : null,
    getHeadshots,
  }));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await run(`http://127.0.0.1:${address.port}/api/player-headshots`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()));
  }
}

test("route uses ranking-read authentication and does not query when unauthorized", async () => {
  let calls = 0;
  await withRoute(false, async () => {
    calls += 1;
    return { headshots: [] };
  }, async url => {
    const response = await fetch(url, {
      headers: { authorization: "Bearer fake", "x-user-id": "spoof" },
    });
    assert.equal(response.status, 401);
    assert.equal(calls, 0);
  });
});

test("route returns the contract and contains database failures", async () => {
  await withRoute(true, async () => ({ headshots: [] }), async url => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { headshots: [] });
  });
  await withRoute(true, async () => {
    throw new Error("private database detail");
  }, async url => {
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Player headshots unavailable" });
  });
});
