import { strict as assert } from "node:assert";
import { after, test } from "node:test";

// The route module only creates a Pool; these tests exercise its request
// parsing without making a database connection.
process.env.DATABASE_URL ??= "postgres://route-unit-test.invalid/draftiqu";

after(async () => {
  const db = await import("@workspace/db");
  await db.pool.end();
});

const {
  parseLeagueImportBody,
  parseLeaguePreviewBody,
  parseTeamSelectionBody,
} = await import("../src/routes/leagues.ts");

const localSnapshot = {
  id: "local_snapshot_1",
  league: {
    name: "Unit League",
    size: 12,
    scoring: "Half PPR",
    qbSlots: 1,
    rbSlots: 2,
    wrSlots: 2,
    teSlots: 1,
    flexSlots: 1,
    superflex: false,
    benchSpots: 6,
  },
};

test("league route parser accepts a complete local import", () => {
  const parsed = parseLeagueImportBody({
    provider: "local",
    idempotencyKey: "retry-1",
    snapshot: localSnapshot,
  });
  assert.equal(parsed.success, true);
});

test("league route parser rejects missing idempotency keys", () => {
  const parsed = parseLeaguePreviewBody({
    provider: "local",
    snapshot: localSnapshot,
  });
  assert.equal(parsed.success, false);
});

test("league route parser preserves explicit null team selection", () => {
  const parsed = parseTeamSelectionBody({ teamId: null });
  assert.equal(parsed.success, true);
  if (parsed.success) assert.equal(parsed.data.teamId, null);
});

test("league route parser does not accept a browser user id", () => {
  const parsed = parseLeagueImportBody({
    provider: "local",
    idempotencyKey: "retry-1",
    userId: "attacker",
    snapshot: localSnapshot,
  });
  // OpenAPI additionalProperties:false is enforced by route validation.
  assert.equal(parsed.success, false);
});