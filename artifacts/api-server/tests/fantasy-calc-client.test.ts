import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  DEFAULT_FANTASY_CALC_MAX_RESPONSE_BYTES,
  fetchFantasyCalcValues,
  parseFantasyCalcRetryAfter,
  type FantasyCalcContext,
  type FantasyCalcTransport,
} from "../src/lib/fantasyCalcClient";

const context: FantasyCalcContext = {
  season: 2025,
  isDynasty: true,
  numQbs: "1",
  numTeams: "12",
  ppr: "0.5",
  tep: "none",
  version: "fantasycalc-context-v1",
  contextKey: "fixture-context",
};

const config = {
  enabled: true,
  currentSeason: 2025,
  timeoutMs: 100,
  maxResponseBytes: DEFAULT_FANTASY_CALC_MAX_RESPONSE_BYTES,
};

function transport(
  response: {
    status?: number;
    body?: string | Uint8Array | ReadableStream<Uint8Array> | null;
    headers?: Record<string, string>;
  },
  onRequest?: (url: string) => void,
): FantasyCalcTransport {
  return async (request) => {
    onRequest?.(request.url);
    return {
      status: response.status ?? 200,
      body: response.body ?? "",
      headers: response.headers,
    };
  };
}

test("fetches and normalizes current values using the documented query", async () => {
  let requestedUrl = "";
  const result = await fetchFantasyCalcValues(context, {
    config,
    transport: transport(
      {
        body: JSON.stringify([
          {
            player: {
              id: 101,
              name: "Fixture Player",
              position: "WR",
              sleeperId: "fixture-sleeper-id",
            },
            value: 123.5,
            adp: 1,
          },
        ]),
      },
      (url) => {
        requestedUrl = url;
      },
    ),
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rows[0]?.value, 123.5);
  assert.equal(result.rows[0]?.player.id, 101);
  assert.equal(result.rows[0]?.player.sleeperId, "fixture-sleeper-id");
  assert.match(requestedUrl, /^https:\/\/api\.fantasycalc\.com\/values\/current\?/);
  const query = new URL(requestedUrl).searchParams;
  assert.equal(query.get("isDynasty"), "true");
  assert.equal(query.get("numQbs"), "1");
  assert.equal(query.get("numTeams"), "12");
  assert.equal(query.get("ppr"), "0.5");
  assert.equal(query.get("tep"), "none");
  assert.equal(query.has("season"), false);
});

test("is disabled by default and does not invoke transport", async () => {
  let called = false;
  const result = await fetchFantasyCalcValues(context, {
    config: { enabled: false, currentSeason: null },
    transport: async () => {
      called = true;
      return { status: 200, body: "[]" };
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "DISABLED");
  assert.equal(called, false);
});

test("returns safe metadata for timeout, rate-limit, and authorization faults", async () => {
  const timeout = await fetchFantasyCalcValues(context, {
    config: { ...config, timeoutMs: 10 },
    transport: async () => new Promise(() => undefined),
  });
  assert.equal(timeout.ok, false);
  assert.equal(timeout.error.code, "TIMEOUT");
  assert.equal(timeout.error.contextKey, context.contextKey);

  const limited = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({
      status: 429,
      body: "provider internals omitted",
      headers: { "Retry-After": "7200" },
    }),
  });
  assert.equal(limited.ok, false);
  assert.equal(limited.error.code, "RATE_LIMITED");
  assert.equal(limited.error.httpStatus, 429);
  assert.equal(limited.error.retryAfterSeconds, 7200);

  const unauthorized = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({ status: 401, body: "secret should not leak" }),
  });
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.error.code, "UNAUTHORIZED");
  assert.equal(unauthorized.error.message.includes("secret"), false);
});

test("parses Retry-After seconds and HTTP dates without an hourly cap", () => {
  assert.equal(
    parseFantasyCalcRetryAfter({ "retry-after": "7200" }, 1_700_000_000_000),
    7200,
  );
  const now = Date.parse("2030-01-01T00:00:00.000Z");
  assert.equal(
    parseFantasyCalcRetryAfter(
      { "Retry-After": "Mon, 01 Jan 2030 02:00:00 GMT" },
      now,
    ),
    7200,
  );
  assert.equal(
    parseFantasyCalcRetryAfter({ "retry-after": "not-a-date" }, now),
    undefined,
  );
});

test("returns typed errors for malformed, empty, and oversized responses", async () => {
  const malformed = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({
      body: JSON.stringify([
        { player: { id: 1, name: "Bad Value", position: "RB" }, value: -1 },
      ]),
    }),
  });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error.code, "MALFORMED_RESPONSE");

  const empty = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({ body: JSON.stringify([]) }),
  });
  assert.equal(empty.ok, false);
  assert.equal(empty.error.code, "EMPTY_RESPONSE");

  const oversized = await fetchFantasyCalcValues(context, {
    config: { ...config, maxResponseBytes: 8 },
    transport: transport({
      body: JSON.stringify([{ player: { id: 1 }, value: 1 }]),
    }),
  });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.error.code, "RESPONSE_TOO_LARGE");
});

test("rejects unusable huge values without inventing a provider maximum", async () => {
  const exponent = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({
      body: JSON.stringify([
        { player: { id: 1, name: "Huge", position: "RB" }, value: 1e308 },
      ]),
    }),
  });
  assert.equal(exponent.ok, false);
  assert.equal(exponent.error.code, "MALFORMED_RESPONSE");

  const aboveSafeRange = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({
      body: JSON.stringify([
        {
          player: { id: 2, name: "Too Large", position: "WR" },
          value: Number.MAX_SAFE_INTEGER + 1,
        },
      ]),
    }),
  });
  assert.equal(aboveSafeRange.ok, false);
  assert.equal(aboveSafeRange.error.code, "MALFORMED_RESPONSE");
});

test("bounds streamed response reads and validates stable IDs", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("123456789"));
      controller.close();
    },
  });
  const oversized = await fetchFantasyCalcValues(context, {
    config: { ...config, maxResponseBytes: 8 },
    transport: transport({ body: stream }),
  });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.error.code, "RESPONSE_TOO_LARGE");

  const badId = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({
      body: JSON.stringify([
        { player: { id: "101", name: "Bad ID", position: "QB" }, value: 1 },
      ]),
    }),
  });
  assert.equal(badId.ok, false);
  assert.equal(badId.error.code, "MALFORMED_RESPONSE");
});

test("retains PICK values for coverage without carrying player crosswalk IDs", async () => {
  const result = await fetchFantasyCalcValues(context, {
    config,
    transport: transport({
      body: JSON.stringify([
        {
          player: {
            id: 9001,
            name: "2026 Early 1st",
            position: "PICK",
            sleeperId: "not-a-player-crosswalk",
          },
          value: 75,
        },
      ]),
    }),
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rows[0]?.player.position, "PICK");
  assert.equal(result.rows[0]?.player.sleeperId, undefined);
});
