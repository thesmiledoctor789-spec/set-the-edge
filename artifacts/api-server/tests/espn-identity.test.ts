import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import {
  parseEspnRosterAthletes,
  planEspnIdentityMappings,
  populateEspnPlayerIdentities,
  type EspnCatalog,
} from "../src/lib/espnIdentity";

const catalog: EspnCatalog = {
  source: "test",
  fetchedAt: "2026-01-01T00:00:00.000Z",
  athletes: [
    { id: "4429795", aliases: ["Jahmyr Gibbs", "J. Gibbs"], position: "RB", team: "DET" },
    { id: "100", aliases: ["Exact Player"], position: "WR", team: "JAC" },
    { id: "101", aliases: ["Duplicate Name"], position: "QB", team: "WAS" },
    { id: "102", aliases: ["Duplicate Name"], position: "QB", team: "WSH" },
  ],
};

test("strict planner corroborates links, normalizes explicit teams, and rejects both-side ambiguity", () => {
  const sleeper = new Map([
    ["gibbs", { espn_id: 4429795, full_name: "Jahmyr Gibbs", position: "RB", team: "DET" }],
    ["bad-link", { espn_id: 4429795, full_name: "Someone Else", position: "RB", team: "DET" }],
  ]);
  const plan = planEspnIdentityMappings([
    {
      id: "gibbs",
      displayName: "Jahmyr Gibbs",
      position: "RB",
      nflTeam: "DET",
      sleeperProviderIds: ["gibbs"],
    },
    {
      id: "exact",
      displayName: "Exact Player",
      position: "WR",
      nflTeam: "JAX",
      sleeperProviderIds: [],
    },
    {
      id: "duplicate-espn",
      displayName: "Duplicate Name",
      position: "QB",
      nflTeam: "WAS",
      sleeperProviderIds: [],
    },
    {
      id: "second-gibbs",
      displayName: "Jahmyr Gibbs",
      position: "RB",
      nflTeam: "DET",
      sleeperProviderIds: ["bad-link"],
    },
  ], catalog, sleeper);

  assert.equal(plan.ambiguousEspn, 1);
  assert.equal(plan.ambiguousCanonical, 2);
  assert.deepEqual(plan.proposals, [{
    canonicalPlayerId: "exact",
    espnPlayerId: "100",
    matchedBy: "exact_name_position_team",
  }]);
});

test("authoritative Sleeper ID corroboration tolerates a stale team but not name or position", () => {
  const plan = planEspnIdentityMappings([{
    id: "traded",
    displayName: "Traded Player",
    position: "RB",
    nflTeam: "OLD",
    sleeperProviderIds: ["traded"],
  }], {
    source: "test",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    athletes: [{
      id: "301",
      aliases: ["Traded Player"],
      position: "RB",
      team: "NEW",
    }],
  }, new Map([
    ["traded", { espn_id: "301", full_name: "Traded Player", position: "RB", team: "OLD" }],
  ]));
  assert.deepEqual(plan.proposals, [{
    canonicalPlayerId: "traded",
    espnPlayerId: "301",
    matchedBy: "sleeper_espn_id",
  }]);
});

test("multiple corroborated Sleeper ESPN IDs and initial-only ESPN aliases are rejected", () => {
  const parsed = parseEspnRosterAthletes({
    athletes: [{
      items: [{
        id: "203",
        fullName: "John Initial Jr.",
        displayName: "John Initial Jr.",
        firstName: "John",
        lastName: "Initial",
        shortName: "J. Initial",
        position: { abbreviation: "WR" },
      }],
    }],
  }, "BUF");
  assert.deepEqual(parsed[0].aliases, ["John Initial Jr.", "John Initial"]);
  const multiCatalog: EspnCatalog = {
    source: "test",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    athletes: [
      { id: "201", aliases: ["Same Player"], position: "RB", team: "DET" },
      { id: "202", aliases: ["Same Player"], position: "RB", team: "DET" },
      ...parsed,
    ],
  };
  const sleeper = new Map([
    ["one", { espn_id: "201", full_name: "Same Player", position: "RB", team: "DET" }],
    ["two", { espn_id: "202", full_name: "Same Player", position: "RB", team: "DET" }],
  ]);
  const plan = planEspnIdentityMappings([
    {
      id: "multiple-links",
      displayName: "Same Player",
      position: "RB",
      nflTeam: "DET",
      sleeperProviderIds: ["one", "two"],
    },
    {
      id: "initial-name",
      displayName: "J. Initial",
      position: "WR",
      nflTeam: "BUF",
      sleeperProviderIds: [],
    },
    {
      id: "structured-name",
      displayName: "John Initial",
      position: "WR",
      nflTeam: "BUF",
      sleeperProviderIds: [],
    },
  ], multiCatalog, sleeper);
  assert.equal(plan.ambiguousEspn, 1);
  assert.equal(plan.unmatched, 1);
  assert.deepEqual(plan.proposals, [{
    canonicalPlayerId: "structured-name",
    espnPlayerId: "203",
    matchedBy: "exact_name_position_team",
  }]);
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
after(async () => {
  if (hasDatabase) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

test("population is idempotent and never overwrites inactive or conflicting mappings", async (t) => {
  if (!hasDatabase) return t.skip("DATABASE_URL is not configured");
  const db = await import("@workspace/db");
  const suffix = randomUUID().replace(/-/g, "");
  const ids = {
    candidate: `espn-candidate-${suffix}`,
    inactive: `espn-inactive-${suffix}`,
    conflict: `espn-conflict-${suffix}`,
    owner: `espn-owner-${suffix}`,
  };
  const numericSuffix = suffix.replace(/[a-f]/g, "1").slice(0, 12);
  const localCatalog: EspnCatalog = {
    ...catalog,
    athletes: [
      { id: `7${numericSuffix}`, aliases: ["Idempotent Test"], position: "RB", team: "DET" },
      { id: `8${numericSuffix}`, aliases: ["Inactive Player"], position: "WR", team: "BUF" },
      { id: `9${numericSuffix}`, aliases: ["Conflict Player"], position: "TE", team: "DAL" },
    ],
  };
  const candidateEspnId = localCatalog.athletes[0].id;
  const inactiveEspnId = localCatalog.athletes[1].id;
  const conflictEspnId = localCatalog.athletes[2].id;
  try {
    await db.pool.query(
      `INSERT INTO canonical_players (id, display_name, position, nfl_team, identity_source)
       VALUES ($1, 'Idempotent Test', 'RB', 'DET', 'test'),
              ($2, 'Inactive Player', 'WR', 'BUF', 'test'),
              ($3, 'Conflict Player', 'TE', 'DAL', 'test'),
              ($4, 'Established Owner', 'TE', 'DAL', 'test')`,
      [ids.candidate, ids.inactive, ids.conflict, ids.owner],
    );
    await db.pool.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id, is_active)
       VALUES ($1, $2, 'espn', $3, FALSE),
              ($4, $5, 'espn', $6, TRUE)`,
      [
        `inactive-${suffix}`, ids.inactive, inactiveEspnId,
        `conflict-${suffix}`, ids.owner, conflictEspnId,
      ],
    );

    const dryRun = await populateEspnPlayerIdentities(localCatalog, new Map(), { apply: false });
    assert.equal(dryRun.inserted, 0);
    assert.ok(dryRun.wouldInsert >= 1);
    assert.ok(dryRun.existingInactive >= 1);
    assert.ok(dryRun.conflicts >= 1);

    const first = await populateEspnPlayerIdentities(localCatalog, new Map(), { apply: true });
    assert.equal(first.inserted, 1);
    const second = await populateEspnPlayerIdentities(localCatalog, new Map(), { apply: true });
    assert.equal(second.inserted, 0);
    assert.ok(second.existingActive >= 1);

    const rows = await db.pool.query<{ canonical_player_id: string; is_active: boolean }>(
      `SELECT canonical_player_id, is_active FROM player_provider_ids
        WHERE provider = 'espn' AND provider_player_id = ANY($1::text[])
        ORDER BY provider_player_id`,
      [[candidateEspnId, inactiveEspnId, conflictEspnId]],
    );
    assert.equal(rows.rows.find((row) => row.canonical_player_id === ids.inactive)?.is_active, false);
    assert.ok(rows.rows.some((row) => row.canonical_player_id === ids.owner));
    assert.ok(rows.rows.some((row) => row.canonical_player_id === ids.candidate));
  } finally {
    await db.pool.query(
      "DELETE FROM player_provider_ids WHERE canonical_player_id = ANY($1::text[])",
      [Object.values(ids)],
    );
    await db.pool.query("DELETE FROM canonical_players WHERE id = ANY($1::text[])", [
      Object.values(ids),
    ]);
  }
});