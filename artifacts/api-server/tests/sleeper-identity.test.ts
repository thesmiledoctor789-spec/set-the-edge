import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

const hasDatabase = Boolean(process.env.DATABASE_URL);

after(async () => {
  if (hasDatabase) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

test("Sleeper identity population is exact-ID, idempotent, and preserves conflicts", async (t) => {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return;
  }
  const db = await import("@workspace/db");
  const suffix = randomUUID().replace(/-/g, "");
  const knownId = `phase6-known-${suffix}`;
  const sameNameId = `phase6-same-name-${suffix}`;
  const conflictingId = `phase6-conflict-${suffix}`;
  const disabledId = `phase6-disabled-${suffix}`;
  const duplicateProviderId = `phase6-duplicate-${suffix}`;
  const canonicalId = `phase6-established-${suffix}`;
  const { populateSleeperPlayerIdentities, sleeperCanonicalId } = await import(
    "../src/lib/sleeperIdentity"
  );
  const { resolveCanonicalPlayer } = await import("../src/lib/playerIdentity");
  try {
    await db.pool.query(
      `INSERT INTO canonical_players (id, display_name, position, nfl_team, identity_source)
       VALUES ($1, 'Established Player', 'WR', 'TST', 'manual')`,
      [canonicalId],
    );
    await db.pool.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id, is_active)
       VALUES ($1, $2, 'sleeper', $3, TRUE),
              ($4, $2, 'sleeper', $5, FALSE)`,
      [`${canonicalId}-provider`, canonicalId, conflictingId, `${canonicalId}-disabled`, disabledId],
    );

    const catalog = new Map([
      [
        knownId,
        {
          full_name: "Authoritative Sleeper Player",
          first_name: "Authoritative",
          last_name: "Sleeper Player",
          position: "RB",
          team: "TST",
        },
      ],
      [
        sameNameId,
        {
          full_name: "Authoritative Sleeper Player",
          position: "RB",
          team: "TST",
        },
      ],
      [
        conflictingId,
        {
          full_name: "Different Provider Metadata",
          position: "QB",
          team: "BAD",
        },
      ],
      [disabledId, { full_name: "Disabled Existing Mapping", position: "WR", team: "TST" }],
    ]);

    const first = await populateSleeperPlayerIdentities(catalog);
    assert.equal(first.populatedCanonicalPlayers, 2);
    assert.equal(first.populatedProviderMappings, 2);
    assert.equal(first.disabledMappings, 1);
    assert.equal(first.conflicts, 0);

    const exact = await resolveCanonicalPlayer({
      provider: "sleeper",
      providerPlayerId: knownId,
      displayName: "Not the catalog name",
    }, { allowNameFallback: false });
    assert.equal(exact.status, "RESOLVED");

    await db.pool.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id)
       VALUES ($1, $2, 'sleeper', $3)`,
      [`${duplicateProviderId}-mapping`, sleeperCanonicalId(knownId), duplicateProviderId],
    );
    const reverseCollision = await resolveCanonicalPlayer(
      {
        provider: "sleeper",
        providerPlayerId: knownId,
        displayName: "Authoritative Sleeper Player",
      },
      { allowNameFallback: false },
    );
    assert.equal(reverseCollision.status, "AMBIGUOUS");
    if (reverseCollision.status === "AMBIGUOUS") {
      assert.deepEqual(reverseCollision.candidates, [
        {
          canonicalPlayerId: sleeperCanonicalId(knownId),
          displayName: "Authoritative Sleeper Player",
        },
      ]);
    }

    const unknown = await resolveCanonicalPlayer(
      {
        provider: "sleeper",
        providerPlayerId: `phase6-unknown-${suffix}`,
        displayName: "Authoritative Sleeper Player",
      },
      { allowNameFallback: false },
    );
    assert.deepEqual(unknown, {
      status: "UNRESOLVED",
      canonicalPlayerId: null,
      candidates: [],
    });

    const second = await populateSleeperPlayerIdentities(catalog);
    assert.equal(second.populatedCanonicalPlayers, 0);
    assert.equal(second.populatedProviderMappings, 0);
    assert.equal(second.alreadyMapped, 3);
    assert.equal(second.disabledMappings, 1);
    assert.equal(second.conflicts, 0);

    const rows = await db.pool.query<{
      mappings: string;
      canonical: string;
      established: string;
      conflicting_canonical: string;
    }>(
      `SELECT
         (SELECT count(*) FROM player_provider_ids
           WHERE provider = 'sleeper' AND provider_player_id = $1) AS mappings,
         (SELECT count(*) FROM player_provider_ids
           WHERE provider = 'sleeper' AND provider_player_id = $2) AS canonical,
         (SELECT count(*) FROM canonical_players
           WHERE id = $3
             AND display_name = 'Authoritative Sleeper Player') AS established,
         (SELECT count(*) FROM player_provider_ids
           WHERE provider = 'sleeper' AND provider_player_id = $2
             AND canonical_player_id = $4) AS conflicting_canonical`,
      [knownId, conflictingId, sleeperCanonicalId(knownId), canonicalId],
    );
    assert.deepEqual(rows.rows[0], {
      mappings: "1",
      canonical: "1",
      established: "1",
      conflicting_canonical: "1",
    });
    const sameNameMappings = await db.pool.query<{
      provider_player_id: string;
      canonical_player_id: string;
    }>(
      `SELECT provider_player_id, canonical_player_id
         FROM player_provider_ids
        WHERE provider = 'sleeper'
          AND provider_player_id = ANY($1::text[])
        ORDER BY provider_player_id`,
      [[knownId, sameNameId]],
    );
    assert.equal(sameNameMappings.rows.length, 2);
    assert.notEqual(
      sameNameMappings.rows[0]?.canonical_player_id,
      sameNameMappings.rows[1]?.canonical_player_id,
      "same-name provider identities remain distinct",
    );
  } finally {
    await db.pool.query(
      "DELETE FROM player_provider_ids WHERE provider = 'sleeper' AND provider_player_id = ANY($1::text[])",
      [[knownId, sameNameId, conflictingId, disabledId, duplicateProviderId]],
    );
    await db.pool.query(
      "DELETE FROM canonical_players WHERE id = ANY($1::text[])",
      [[canonicalId, sleeperCanonicalId(knownId), sleeperCanonicalId(sameNameId)]],
    );
  }
});

test("malformed and metadata-free Sleeper rows are refused", async (t) => {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return;
  }
  const db = await import("@workspace/db");
  const suffix = randomUUID().replace(/-/g, "");
  const validId = `phase6-valid-${suffix}`;
  const { populateSleeperPlayerIdentities, sleeperCanonicalId } = await import(
    "../src/lib/sleeperIdentity"
  );
  try {
    const result = await populateSleeperPlayerIdentities(
      new Map([
        ["", { full_name: "Blank ID" }],
        ["0", { full_name: "Sentinel" }],
        [`bad\n${suffix}`, { full_name: "Control Character" }],
        [validId, { position: "WR", team: "TST" }],
        [`phase6-mismatch-${suffix}`, { player_id: validId, full_name: "Wrong ID" }],
      ]),
    );
    assert.equal(result.populatedCanonicalPlayers, 0);
    assert.equal(result.populatedProviderMappings, 0);
    assert.equal(result.skippedMalformed, 3);
    assert.equal(result.skippedMissingMetadata, 1);
    assert.equal(result.skippedIdMismatch, 1);
  } finally {
    await db.pool.query(
      "DELETE FROM canonical_players WHERE id = $1",
      [sleeperCanonicalId(validId)],
    );
  }
});

test("verified ESPN mapping reuses canonical across team changes; names alone never merge", async (t) => {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return;
  }
  const db = await import("@workspace/db");
  const { populateSleeperPlayerIdentities, sleeperCanonicalId } = await import("../src/lib/sleeperIdentity");
  const suffix = randomUUID().replace(/-/g, "");
  const known = `verified-${suffix}`;
  const nameOnly = `name-only-${suffix}`;
  const conflict = `conflicting-${suffix}`;
  const legacy = `legacy-${suffix}`;
  const espnId = `9${suffix.replace(/\D/g, "").slice(0, 15)}12345`;
  try {
    await db.pool.query(
      `INSERT INTO canonical_players (id, display_name, position, nfl_team, identity_source)
       VALUES ($1, 'D''Andre Test Jr.', 'RB', 'NYJ', 'manual')`,
      [legacy],
    );
    await db.pool.query(
      `INSERT INTO player_provider_ids (id, canonical_player_id, provider, provider_player_id)
       VALUES ($1, $2, 'espn', $3)`,
      [`espn-${suffix}`, legacy, espnId],
    );
    const populated = await populateSleeperPlayerIdentities(new Map([
      [known, { player_id: known, full_name: "D’Andre Test", position: "RB", team: "SEA", espn_id: espnId }],
      [nameOnly, { player_id: nameOnly, full_name: "D'Andre Test Jr.", position: "RB", team: "NYJ" }],
    ]), { providerPlayerIds: [known, nameOnly] });
    assert.equal(populated.reusedVerifiedCanonicals, 1);
    assert.equal(populated.populatedCanonicalPlayers, 1);
    const mappings = await db.pool.query<{ provider_player_id: string; canonical_player_id: string }>(
      `SELECT provider_player_id, canonical_player_id FROM player_provider_ids
       WHERE provider = 'sleeper' AND provider_player_id = ANY($1::text[])`,
      [[known, nameOnly]],
    );
    assert.equal(mappings.rows.find((row) => row.provider_player_id === known)?.canonical_player_id, legacy);
    assert.equal(mappings.rows.find((row) => row.provider_player_id === nameOnly)?.canonical_player_id,
      sleeperCanonicalId(nameOnly));
    const refused = await populateSleeperPlayerIdentities(new Map([
      [conflict, { player_id: conflict, full_name: "Other Athlete", position: "RB", team: "NYJ", espn_id: espnId }],
    ]), { providerPlayerIds: [conflict] });
    assert.equal(refused.conflicts, 1);
    assert.match(refused.reasons[0], /ESPN/);
    assert.equal(refused.populatedProviderMappings, 0);
  } finally {
    await db.pool.query("DELETE FROM player_provider_ids WHERE provider = 'sleeper' AND provider_player_id = ANY($1::text[])",
      [[known, nameOnly, conflict]]);
    await db.pool.query("DELETE FROM canonical_players WHERE id = ANY($1::text[])",
      [[legacy, sleeperCanonicalId(nameOnly), sleeperCanonicalId(conflict)]]);
  }
});

test("reconciliation resolves exact IDs once and leaves canonical collisions ambiguous", async (t) => {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return;
  }
  const db = await import("@workspace/db");
  const ready = await db.pool.query<{ snapshots: string | null }>(
    "SELECT to_regclass('public.roster_snapshots') AS snapshots",
  );
  if (!ready.rows[0]?.snapshots) {
    t.skip("league Phase 4 schema has not been applied yet");
    return;
  }
  const suffix = randomUUID().replace(/-/g, "");
  const leagueId = `phase6-reconcile-league-${suffix}`;
  const teamId = `phase6-reconcile-team-${suffix}`;
  const snapshotId = `phase6-reconcile-snapshot-${suffix}`;
  const canonicalA = `phase6-reconcile-canonical-a-${suffix}`;
  const canonicalB = `phase6-reconcile-canonical-b-${suffix}`;
  const canonicalC = `phase6-reconcile-canonical-c-${suffix}`;
  const providerSuccess = `phase6-reconcile-success-${suffix}`;
  const providerCollisionA = `phase6-reconcile-collision-a-${suffix}`;
  const providerCollisionB = `phase6-reconcile-collision-b-${suffix}`;
  const providerEstablished = `phase6-reconcile-established-${suffix}`;
  const providerIds = [
    providerSuccess,
    providerCollisionA,
    providerCollisionB,
    providerEstablished,
  ];
  try {
    await db.pool.query(
      `INSERT INTO leagues (id, provider, provider_league_id, season, name)
       VALUES ($1, 'sleeper', $2, '2025', 'Phase 6 Reconciliation Fixture')`,
      [leagueId, `phase6-provider-league-${suffix}`],
    );
    await db.pool.query(
      `INSERT INTO league_teams
        (id, league_id, provider_team_id, team_key, name, source)
       VALUES ($1, $2, '1', 'sleeper-roster:1', 'Fixture Team', 'sleeper')`,
      [teamId, leagueId],
    );
    await db.pool.query(
      `INSERT INTO roster_snapshots
        (id, league_id, team_id, scoring_period, source, content_fingerprint)
       VALUES ($1, $2, $3, 1, 'sleeper', 'phase6-fingerprint')`,
      [snapshotId, leagueId, teamId],
    );
    await db.pool.query(
      `INSERT INTO canonical_players (id, display_name, identity_source)
       VALUES ($1, 'Canonical A', 'manual'),
              ($2, 'Canonical B', 'manual'),
              ($3, 'Canonical C', 'manual')`,
      [canonicalA, canonicalB, canonicalC],
    );
    await db.pool.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id)
       VALUES
        ($1, $2, 'sleeper', $3),
        ($4, $5, 'sleeper', $6),
        ($7, $5, 'sleeper', $8),
        ($9, $10, 'sleeper', $11)`,
      [
        `${providerSuccess}-mapping`,
        canonicalC,
        providerSuccess,
        `${providerCollisionA}-mapping`,
        canonicalB,
        providerCollisionA,
        `${providerCollisionB}-mapping`,
        providerCollisionB,
        `${providerEstablished}-mapping`,
        canonicalA,
        providerEstablished,
      ],
    );
    await db.pool.query(
      `INSERT INTO roster_snapshot_players
        (id, snapshot_id, league_id, team_id, canonical_player_id,
         roster_status, provider_player_id, resolution_status,
         resolution_metadata, raw_metadata)
       VALUES
        ($1, $2, $3, $4, NULL, 'BENCH', $5, 'UNRESOLVED', '{}'::jsonb, '{"source":"fixture"}'),
        ($6, $2, $3, $4, NULL, 'BENCH', $7, 'UNRESOLVED', '{}'::jsonb, '{"source":"fixture"}'),
        ($8, $2, $3, $4, NULL, 'BENCH', $9, 'UNRESOLVED', '{"candidates":[{"canonicalPlayerId":"stale"}]}'::jsonb, '{"source":"fixture"}'),
        ($10, $2, $3, $4, $11, 'STARTER', $12, 'RESOLVED', '{"matchedBy":"provider_id"}', '{"source":"fixture"}')`,
      [
        `${providerSuccess}-row`,
        snapshotId,
        leagueId,
        teamId,
        providerSuccess,
        `${providerCollisionA}-row`,
        providerCollisionA,
        `${providerCollisionB}-row`,
        providerCollisionB,
        `${providerEstablished}-row`,
        canonicalA,
        providerEstablished,
      ],
    );

    const { reconcileSleeperRosterIdentities } = await import("../src/lib/sleeperIdentity");
    const first = await reconcileSleeperRosterIdentities(db.pool, leagueId);
    assert.equal(first, 1);
    const rows = await db.pool.query<{
      provider_player_id: string;
      canonical_player_id: string | null;
      resolution_status: string;
      resolution_metadata: Record<string, unknown>;
    }>(
      `SELECT provider_player_id, canonical_player_id, resolution_status, resolution_metadata
         FROM roster_snapshot_players
        WHERE snapshot_id = $1
        ORDER BY provider_player_id`,
      [snapshotId],
    );
    const byProvider = new Map(rows.rows.map((row) => [row.provider_player_id, row]));
    assert.equal(byProvider.get(providerSuccess)?.canonical_player_id, canonicalC);
    assert.equal(byProvider.get(providerSuccess)?.resolution_status, "RESOLVED");
    assert.deepEqual(byProvider.get(providerSuccess)?.resolution_metadata, {
      matchedBy: "provider_id",
    });
    for (const providerId of [providerCollisionA, providerCollisionB]) {
      assert.equal(byProvider.get(providerId)?.canonical_player_id, null);
      assert.equal(byProvider.get(providerId)?.resolution_status, "AMBIGUOUS");
      assert.equal(
        (byProvider.get(providerId)?.resolution_metadata as { reason?: string }).reason,
        "multiple_provider_ids_same_canonical",
      );
    }
    assert.equal(byProvider.get(providerEstablished)?.canonical_player_id, canonicalA);
    assert.equal(byProvider.get(providerEstablished)?.resolution_status, "RESOLVED");

    const second = await reconcileSleeperRosterIdentities(db.pool, leagueId);
    assert.equal(second, 0);
    const fingerprint = await db.pool.query<{ content_fingerprint: string }>(
      "SELECT content_fingerprint FROM roster_snapshots WHERE id = $1",
      [snapshotId],
    );
    assert.equal(fingerprint.rows[0]?.content_fingerprint, "phase6-fingerprint");
  } finally {
    await db.pool.query("DELETE FROM leagues WHERE id = $1", [leagueId]);
    await db.pool.query(
      "DELETE FROM player_provider_ids WHERE provider = 'sleeper' AND provider_player_id = ANY($1::text[])",
      [providerIds],
    );
    await db.pool.query(
      "DELETE FROM canonical_players WHERE id = ANY($1::text[])",
      [[canonicalA, canonicalB, canonicalC]],
    );
  }
});
