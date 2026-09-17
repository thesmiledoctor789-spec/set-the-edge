import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  DEFAULT_STATS_GUY_MAX_RESPONSE_BYTES,
  fetchStatsGuyPlayers,
  parseStatsGuyRetryAfter,
  type StatsGuyTransport,
} from "../src/lib/statsGuyClient";
import type { MarketValueContext } from "../src/lib/marketValueContext";

const context: MarketValueContext = {
  season: 2025, isDynasty: true, numQbs: 2, numTeams: 12, ppr: 0.5, tep: 0,
  format: "sf_dynasty", version: "market-value-context-v2", contextKey: "fixture",
};
const payload = {
  total: 1,
  valuesAsOf: {
    sf_dynasty: "2025-08-04T13:01:35.221Z",
    non_sf_dynasty: "2025-08-04T13:01:35.221Z",
    sf_redraft: "2025-07-04T13:01:35.221Z",
    non_sf_redraft: "2025-07-04T13:01:35.221Z",
  },
  players: [{
    id: "7564", name: "Fixture Player", team: "TST", position: "WR",
    value: { sf_dynasty: 9466, non_sf_dynasty: 9117, sf_redraft: 9794, non_sf_redraft: 8680 },
  }],
};
function reply(input: { status?: number; headers?: Record<string, string>; body?: string | Uint8Array | ReadableStream<Uint8Array> | null }, requested?: (url: string) => void): StatsGuyTransport {
  return async (request) => {
    requested?.(request.url);
    return { status: input.status ?? 200, headers: input.headers, body: input.body ?? JSON.stringify(payload) };
  };
}

test("uses the parameterless documented Stats Guy bulk endpoint and parses all formats", async () => {
  let url = "";
  const result = await fetchStatsGuyPlayers(context, { transport: reply({}, (value) => { url = value; }) });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(url, "https://api.statsguyfantasy.com/api/v1/players");
  assert.equal(new URL(url).search, "");
  assert.equal(result.dataset.players[0]?.id, "7564");
  assert.equal(result.dataset.players[0]?.value[context.format], 9466);
  assert.equal(result.dataset.valuesAsOf.sf_redraft, "2025-07-04T13:01:35.221Z");
});

test("preserves an explicit numeric zero as valid provider data", async () => {
  const zeroPayload = {
    ...payload,
    players: [{
      ...payload.players[0],
      value: { ...payload.players[0].value, sf_dynasty: 0 },
    }],
  };
  const result = await fetchStatsGuyPlayers(context, {
    transport: reply({ body: JSON.stringify(zeroPayload) }),
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.dataset.players[0]?.value.sf_dynasty, 0);
});

test("accepts sparse format maps and treats a present null format value as missing", async () => {
  const sparse = {
    ...payload,
    players: [{ ...payload.players[0], value: { sf_dynasty: 9466 } }],
  };
  const accepted = await fetchStatsGuyPlayers(context, {
    transport: reply({ body: JSON.stringify(sparse) }),
  });
  assert.equal(accepted.ok, true);
  if (accepted.ok) assert.equal(accepted.dataset.players[0]?.value.non_sf_redraft, undefined);

  const nullValue = {
    ...payload,
    players: [{ ...payload.players[0], value: { sf_dynasty: 9466, non_sf_redraft: null } }],
  };
  const acceptedNull = await fetchStatsGuyPlayers(context, {
    transport: reply({ body: JSON.stringify(nullValue) }),
  });
  assert.equal(acceptedNull.ok, true);
  if (acceptedNull.ok) assert.equal(acceptedNull.dataset.players[0]?.value.non_sf_redraft, undefined);
});

test("rejects malformed/empty player datasets and unsafe values", async () => {
  for (const body of [
    "{",
    "{}",
    JSON.stringify({ ...payload, players: [] }),
    JSON.stringify({ ...payload, total: 2 }),
    JSON.stringify({ ...payload, total: "1" }),
    JSON.stringify({ ...payload, valuesAsOf: { ...payload.valuesAsOf, sf_dynasty: "not-a-date" } }),
    JSON.stringify({ ...payload, players: [{ ...payload.players[0], value: { ...payload.players[0].value, sf_dynasty: "9466" } }] }),
  ]) {
    const result = await fetchStatsGuyPlayers(context, { transport: reply({ body }) });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, "MALFORMED_RESPONSE");
  }
});

test("returns typed transport, timeout, HTTP, Retry-After, and bounded-body errors", async () => {
  const timeout = await fetchStatsGuyPlayers(context, { config: { timeoutMs: 5 }, transport: async () => new Promise(() => undefined) });
  assert.equal(timeout.ok, false);
  if (!timeout.ok) assert.equal(timeout.error.code, "TIMEOUT");
  for (const status of [400, 404, 500]) {
    const result = await fetchStatsGuyPlayers(context, { transport: reply({ status, body: "provider detail" }) });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, "HTTP_ERROR");
  }
  const limited = await fetchStatsGuyPlayers(context, { transport: reply({ status: 429, headers: { "Retry-After": "7200" } }) });
  assert.equal(limited.ok, false);
  if (!limited.ok) assert.equal(limited.error.retryAfterSeconds, 7200);
  const large = await fetchStatsGuyPlayers(context, { config: { maxResponseBytes: 8 }, transport: reply({ body: JSON.stringify(payload) }) });
  assert.equal(large.ok, false);
  if (!large.ok) assert.equal(large.error.code, "RESPONSE_TOO_LARGE");
  assert.equal(DEFAULT_STATS_GUY_MAX_RESPONSE_BYTES > 8, true);
  assert.equal(parseStatsGuyRetryAfter({ "retry-after": "7200" }), 7200);
  const network = await fetchStatsGuyPlayers(context, { transport: async () => { throw new Error("network unavailable"); } });
  assert.equal(network.ok, false);
  if (!network.ok) assert.equal(network.error.code, "TRANSPORT_ERROR");
  assert.equal(
    parseStatsGuyRetryAfter(
      { "Retry-After": "Mon, 01 Jan 2030 02:00:00 GMT" },
      Date.parse("2030-01-01T00:00:00.000Z"),
    ),
    7200,
  );
});