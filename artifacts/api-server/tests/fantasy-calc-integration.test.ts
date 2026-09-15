import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, test } from "node:test";
import {
  FANTASY_CALC_VALUES_URL,
  type FantasyCalcContext,
  type FantasyCalcErrorCode,
  type FantasyCalcFetchResult,
  type FantasyCalcValueRow,
} from "../src/lib/fantasyCalcClient";
import {
  GetLeagueMarketValuesResponse,
  GetPowerRankingsResponse,
} from "@workspace/api-zod";

const hasDatabase = Boolean(process.env.DATABASE_URL);

after(async () => {
  if (hasDatabase) {
    const db = await import("@workspace/db");
    await db.pool.end();
  }
});

type TestDatabase = Awaited<typeof import("@workspace/db")>;
type JsonObject = Record<string, unknown>;
type AttemptBody = JsonObject | null;

function objectBody(value: unknown): JsonObject {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as JsonObject;
}

function dateValue(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  assert.equal(typeof value, "string");
  const parsed = new Date(value as string);
  assert.equal(Number.isNaN(parsed.valueOf()), false);
  return parsed;
}

function normalizeAttempt(value: unknown): AttemptBody {
  if (value === null) return null;
  const attempt = objectBody(value);
  return {
    ...attempt,
    startedAt: dateValue(attempt.startedAt),
    completedAt: dateValue(attempt.completedAt),
  };
}

function normalizeMarketMetadata(value: unknown): JsonObject {
  const body = objectBody(value);
  return {
    ...body,
    retrievedAt: dateValue(body.retrievedAt),
    lastObservedAt: dateValue(body.lastObservedAt),
    lastSuccessfulRetrieval: dateValue(body.lastSuccessfulRetrieval),
    latestAttempt: normalizeAttempt(body.latestAttempt),
    latestFailure: normalizeAttempt(body.latestFailure),
  };
}

function parseMarketMetadata(value: unknown) {
  return GetLeagueMarketValuesResponse.parse(normalizeMarketMetadata(value));
}

function parsePowerRankings(value: unknown) {
  const body = objectBody(value);
  const freshness = objectBody(body.freshness);
  const marketValues = normalizeMarketMetadata(body.marketValues);
  return GetPowerRankingsResponse.parse({
    ...body,
    freshness: {
      ...freshness,
      lastSuccessfulSyncAt: dateValue(freshness.lastSuccessfulSyncAt),
      latestFailedAttempt: normalizeAttempt(freshness.latestFailedAttempt),
    },
    marketValues,
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function success(
  context: FantasyCalcContext,
  rows: FantasyCalcValueRow[],
): FantasyCalcFetchResult {
  return {
    ok: true,
    rows,
    context,
    metadata: {
      provider: "fantasycalc",
      endpoint: FANTASY_CALC_VALUES_URL,
      contextKey: context.contextKey,
      season: context.season,
      requestedAt: new Date().toISOString(),
      rowCount: rows.length,
    },
    error: null,
  };
}

function failure(
  context: FantasyCalcContext,
  code: FantasyCalcErrorCode,
  message: string,
  retryAfter?: number,
): FantasyCalcFetchResult {
  return {
    ok: false,
    rows: [],
    context,
    metadata: {
      provider: "fantasycalc",
      endpoint: FANTASY_CALC_VALUES_URL,
      contextKey: context.contextKey,
      season: context.season,
      requestedAt: new Date().toISOString(),
      rowCount: 0,
    },
    error: {
      code,
      message,
      provider: "fantasycalc",
      endpoint: FANTASY_CALC_VALUES_URL,
      contextKey: context.contextKey,
      retryable: true,
      ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter }),
    } as FantasyCalcFetchResult extends { error: infer Error }
      ? Error
      : never,
  };
}

function row(
  id: number,
  name: string,
  position: FantasyCalcValueRow["player"]["position"],
  value: number,
  extra: Partial<FantasyCalcValueRow["player"]> = {},
): FantasyCalcValueRow {
  return {
    player: { id, name, position, ...extra },
    value,
  };
}

function cloneRows(rows: FantasyCalcValueRow[]): FantasyCalcValueRow[] {
  return rows.map((item) => ({
    player: { ...item.player },
    value: item.value,
  }));
}

async function requiredSchema(
  db: TestDatabase,
  t: { skip: (reason?: string) => void },
): Promise<boolean> {
  if (!hasDatabase) {
    t.skip("DATABASE_URL is not configured");
    return false;
  }
  const tables = [
    "users",
    "leagues",
    "league_settings_versions",
    "league_teams",
    "user_leagues",
    "league_sync_runs",
    "roster_snapshots",
    "roster_snapshot_players",
    "roster_snapshot_slots",
    "league_matchups",
    "league_standings",
    "canonical_players",
    "player_provider_ids",
    "player_aliases",
    "market_value_snapshots",
    "market_value_snapshot_players",
    "market_value_sync_runs",
  ];
  const result = await db.pool.query<{ table_name: string; present: string | null }>(
    `SELECT table_name, to_regclass('public.' || table_name) AS present
       FROM unnest($1::text[]) AS required(table_name)`,
    [tables],
  );
  const missing = result.rows.filter((item) => !item.present).map((item) => item.table_name);
  if (missing.length > 0) {
    t.skip(`FantasyCalc integration schema has not been applied: ${missing.join(", ")}`);
    return false;
  }
  return true;
}

async function ageLatestMarketRun(db: TestDatabase, leagueId: string): Promise<void> {
  // Test-only timestamp control makes refreshes deterministic without changing
  // the production one-hour provider limit.
  await db.pool.query(
    `UPDATE market_value_sync_runs
        SET started_at = NOW() - INTERVAL '2 hours'
      WHERE id = (
        SELECT id
          FROM market_value_sync_runs
         WHERE league_id = $1
         ORDER BY started_at DESC, id DESC
         LIMIT 1
      )`,
    [leagueId],
  );
}

async function marketCounts(
  db: TestDatabase,
  contextKeys: string[],
): Promise<{ snapshots: number; players: number }> {
  const result = await db.pool.query<{ snapshots: string; players: string }>(
    `SELECT
       (SELECT count(*) FROM market_value_snapshots
         WHERE provider = 'fantasycalc' AND context_key = ANY($1::text[])) AS snapshots,
       (SELECT count(*)
          FROM market_value_snapshot_players p
          JOIN market_value_snapshots s ON s.id = p.snapshot_id
         WHERE s.provider = 'fantasycalc' AND s.context_key = ANY($1::text[])) AS players`,
    [contextKeys],
  );
  return {
    snapshots: Number(result.rows[0]?.snapshots ?? 0),
    players: Number(result.rows[0]?.players ?? 0),
  };
}

test("FantasyCalc market values integrate with persisted Sleeper fixtures", async (t) => {
  const db = await import("@workspace/db");
  if (!(await requiredSchema(db, t))) return;

  const suffix = randomUUID();
  const ownerId = `fantasycalc-owner-${suffix}`;
  const nonmemberId = `fantasycalc-nonmember-${suffix}`;
  const leagueA = `fantasycalc-league-a-${suffix}`;
  const leagueB = `fantasycalc-league-b-${suffix}`;
  const leagueC = `fantasycalc-league-c-${suffix}`;
  const leagueATeams = Array.from({ length: 8 }, (_, index) => `${leagueA}-team-${index}`);
  const canonicalIds = [
    ...Array.from({ length: 16 }, (_, index) => `${suffix}-canonical-active-${index}`),
    `${suffix}-canonical-ir`,
    `${suffix}-canonical-taxi`,
    `${suffix}-canonical-alias`,
    `${suffix}-canonical-ambiguous-a`,
    `${suffix}-canonical-ambiguous-b`,
    `${suffix}-canonical-name-only`,
  ];
  const contextKeys = new Set<string>();
  const snapshotIds = new Set<string>();
  const originalFetch = globalThis.fetch;
  const originalEnabled = process.env.FANTASYCALC_ENABLED;
  const originalSeason = process.env.FANTASYCALC_CURRENT_SEASON;
  let server: Server | undefined;
  let serverStarted = false;
  let fetchCalls = 0;

  const valuesForActivePlayers: Array<{
    canonicalId: string;
    position: "QB" | "RB";
    providerId: number;
    value: number;
  }> = canonicalIds.slice(0, 16).map((canonicalId, index) => {
    const position: "QB" | "RB" = index % 2 === 0 ? "QB" : "RB";
    const providerId = 1001 + index;
    return { canonicalId, position, providerId, value: 100 + index };
  });
  const inactiveValues: Array<{
    canonicalId: string;
    position: FantasyCalcValueRow["player"]["position"];
    providerId: number;
    value: number;
  }> = [
    { canonicalId: `${suffix}-canonical-ir`, position: "RB" as const, providerId: 2001, value: 12 },
    { canonicalId: `${suffix}-canonical-taxi`, position: "RB" as const, providerId: 2002, value: 11 },
  ];
  const fullRows = (): FantasyCalcValueRow[] => [
    row(1001, "Active Player 0", "QB", 100),
    row(1002, "Crosswalk Player", "RB", 101, { sleeperId: "sleeper-crosswalk" }),
    row(1003, "Active Player 2", "QB", 102),
    ...valuesForActivePlayers.slice(3).map((player, index) =>
      row(
        player.providerId,
        `Active Player ${index + 3}`,
        player.position,
        player.value,
      ),
    ),
    ...inactiveValues.map((player) =>
      row(player.providerId, "Inactive Player", player.position, player.value),
    ),
    // Unknown external IDs must not fall back to an old global alias.
    row(3001, "Twin Alias", "RB", 50, { sleeperId: "unknown-sleeper-twin" }),
    // This ambiguity is deliberately provider-specific, not global.
    row(3002, "Provider Twin", "RB", 49),
    row(3003, "Name Only Target", "RB", 48),
    row(3004, "Unknown Provider Player", "RB", 47),
    row(3005, "Future Pick", "PICK", 5),
    row(3006, "Alias Runner", "RB", 46),
  ];

  try {
    await db.pool.query(
      "INSERT INTO users (clerk_user_id) VALUES ($1), ($2)",
      [ownerId, nonmemberId],
    );
    const leagueRows = [
      [leagueA, `provider-a-${suffix}`, "Shared Context League A", 8],
      [leagueB, `provider-b-${suffix}`, "Shared Context League B", 8],
      [leagueC, `provider-c-${suffix}`, "Isolated Context League C", 10],
    ] as const;
    for (const [leagueId, providerId, name] of leagueRows) {
      await db.pool.query(
        `INSERT INTO leagues
          (id, provider, provider_league_id, season, name, status)
         VALUES ($1, 'sleeper', $2, '2025', $3, 'SYNCED')`,
        [leagueId, providerId, name],
      );
      await db.pool.query(
        `INSERT INTO league_settings_versions
          (id, league_id, revision, scoring_format, ppr_value, team_count,
           qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
           k_slots, def_slots, bench_spots, values, source)
         VALUES ($1, $2, 1, 'Half PPR', 0.5, $3, 1, 1, 0, 0, 0, FALSE,
                 0, 0, 1, $4::jsonb, 'sleeper')`,
        [
          `${leagueId}-settings`,
          leagueId,
          leagueId === leagueC ? 10 : 8,
          JSON.stringify({
            type: 2,
            rosterPositions: ["QB", "RB", "BN"],
            scoringSettings: { rec: 0.5 },
          }),
        ],
      );
    }
    for (const [index, teamId] of leagueATeams.entries()) {
      await db.pool.query(
        `INSERT INTO league_teams
          (id, league_id, provider_team_id, team_key, name, manager_name, source)
         VALUES ($1, $2, $3, $4, $5, $6, 'sleeper')`,
        [
          teamId,
          leagueA,
          `sleeper-roster-${index + 1}`,
          `sleeper:${index + 1}`,
          `Fixture Team ${index + 1}`,
          `Fixture Manager ${index + 1}`,
        ],
      );
    }
    await db.pool.query(
      `INSERT INTO user_leagues (clerk_user_id, league_id, selected_team_id, role)
       VALUES ($1, $2, $3, 'owner'),
              ($1, $4, NULL, 'owner'),
              ($1, $5, NULL, 'owner')`,
      [ownerId, leagueA, leagueATeams[0], leagueB, leagueC],
    );

    for (const [index, canonicalId] of canonicalIds.entries()) {
      const position = index < 16 ? (index % 2 === 0 ? "QB" : "RB") : "RB";
      const displayName =
        canonicalId.endsWith("name-only") ? "Name Only Target" :
          canonicalId.endsWith("alias") ? "Alias Canonical" :
            canonicalId.endsWith("ambiguous-a") ? "Ambiguous A" :
              canonicalId.endsWith("ambiguous-b") ? "Ambiguous B" :
                `Canonical Player ${index}`;
      await db.pool.query(
        `INSERT INTO canonical_players
          (id, display_name, position, nfl_team, identity_source)
         VALUES ($1, $2, $3, 'TST', 'fantasycalc-integration')`,
        [canonicalId, displayName, position],
      );
    }

    const exactMappings = [
      [1001, canonicalIds[0]],
      [1003, canonicalIds[2]],
      ...valuesForActivePlayers.slice(3).map((player) => [player.providerId, player.canonicalId] as const),
      [2001, inactiveValues[0]!.canonicalId],
      [2002, inactiveValues[1]!.canonicalId],
    ] as Array<readonly [number, string]>;
    for (const [providerId, canonicalId] of exactMappings) {
      await db.pool.query(
        `INSERT INTO player_provider_ids
          (id, canonical_player_id, provider, provider_player_id)
         VALUES ($1, $2, 'fantasycalc', $3)`,
        [`${suffix}-fc-${providerId}`, canonicalId, String(providerId)],
      );
    }
    await db.pool.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id)
       VALUES
        ($1, $2, 'sleeper', 'sleeper-crosswalk'),
        ($3, $4, 'sleeper', 'sleeper-alias'),
        ($5, $6, 'sleeper', 'sleeper-ambiguous-a'),
        ($7, $8, 'sleeper', 'sleeper-ambiguous-b')`,
      [
        `${suffix}-sleeper-crosswalk`,
        canonicalIds[1],
        `${suffix}-sleeper-alias`,
        `${suffix}-canonical-alias`,
        `${suffix}-sleeper-ambiguous-a`,
        `${suffix}-canonical-ambiguous-a`,
        `${suffix}-sleeper-ambiguous-b`,
        `${suffix}-canonical-ambiguous-b`,
      ],
    );
    await db.pool.query(
      `INSERT INTO player_aliases
        (id, canonical_player_id, provider, alias, normalized_alias)
       VALUES
        ($1, $2, 'fantasycalc', 'Alias Runner', 'alias runner'),
        ($3, $4, NULL, 'Twin Alias', 'twin alias'),
        ($5, $6, 'fantasycalc', 'Provider Twin', 'provider twin'),
        ($7, $8, 'fantasycalc', 'Provider Twin', 'provider twin')`,
      [
        `${suffix}-alias`,
        `${suffix}-canonical-alias`,
        `${suffix}-old-global-alias`,
        `${suffix}-canonical-name-only`,
        `${suffix}-ambiguous-alias-a`,
        `${suffix}-canonical-ambiguous-a`,
        `${suffix}-ambiguous-alias-b`,
        `${suffix}-canonical-ambiguous-b`,
      ],
    );

    for (const [index, teamId] of leagueATeams.entries()) {
      const snapshotId = `${leagueA}-snapshot-${index}`;
      const capturedAt = `2025-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`;
      await db.pool.query(
        `INSERT INTO roster_snapshots
          (id, league_id, team_id, settings_revision, scoring_period,
           content_fingerprint, source, captured_at, updated_at)
         VALUES ($1, $2, $3, 1, 1, $4, 'sleeper', $5, $5)`,
        [snapshotId, leagueA, teamId, `${snapshotId}-fingerprint`, capturedAt],
      );
      const qbIndex = index * 2;
      const rbIndex = qbIndex + 1;
      const rosterPlayers: Array<[string, string, string, string]> = [
        [valuesForActivePlayers[qbIndex]!.canonicalId, `sleeper-qb-${index}`, "QB", "STARTER"],
        [valuesForActivePlayers[rbIndex]!.canonicalId, `sleeper-rb-${index}`, "RB", "STARTER"],
      ];
      if (index === 0) {
        rosterPlayers.push(
          [`${suffix}-canonical-ir`, "sleeper-ir", "RB", "IR"],
          [`${suffix}-canonical-taxi`, "sleeper-taxi", "RB", "TAXI"],
        );
      }
      for (const [playerIndex, [canonicalId, providerPlayerId, position, rosterStatus]] of rosterPlayers.entries()) {
        await db.pool.query(
          `INSERT INTO roster_snapshot_players
            (id, snapshot_id, league_id, team_id, canonical_player_id,
             provider_player_id, roster_status, lineup_status, resolution_status, raw_metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'RESOLVED', $9::jsonb)`,
          [
            `${snapshotId}-player-${playerIndex}`,
            snapshotId,
            leagueA,
            teamId,
            canonicalId,
            providerPlayerId,
            rosterStatus,
            rosterStatus === "STARTER" ? "STARTER" : rosterStatus,
            JSON.stringify({
              providerPlayer: {
                full_name: canonicalId,
                position,
                fantasy_positions: [position],
              },
            }),
          ],
        );
      }
      for (const [slotIndex, [canonicalId, providerPlayerId, position]] of [
        rosterPlayers[0]!,
        rosterPlayers[1]!,
      ].entries()) {
        await db.pool.query(
          `INSERT INTO roster_snapshot_slots
            (id, snapshot_id, league_id, team_id, slot_index, slot_name,
             provider_player_id, slot_status, raw_metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'STARTER', '{}'::jsonb)`,
          [
            `${snapshotId}-slot-${slotIndex}`,
            snapshotId,
            leagueA,
            teamId,
            slotIndex,
            position,
            providerPlayerId,
          ],
        );
        void canonicalId;
      }
    }

    for (const [index, teamId] of leagueATeams.entries()) {
      await db.pool.query(
        `INSERT INTO league_standings
          (id, league_id, season, week, team_id, provider_team_id,
           wins, losses, ties, points_for, points_against,
           content_fingerprint, raw_metadata)
         VALUES ($1, $2, '2025', 1, $3, $4, 4, 3, 0, $5, $6, $7, $8::jsonb)`,
        [
          `${leagueA}-standing-${index}`,
          leagueA,
          teamId,
          `sleeper-roster-${index + 1}`,
          100 + index,
          90 + index,
          `${leagueA}-standing-fingerprint-${index}`,
          JSON.stringify({
            settings: {
              fpts: 100 + index,
              fpts_decimal: 0,
              fpts_against: 90 + index,
              fpts_against_decimal: 0,
            },
          }),
        ],
      );
    }
    for (let index = 0; index < leagueATeams.length; index += 2) {
      const matchupId = `${leagueA}-matchup-${index}`;
      for (const [offset, teamIndex] of [0, 1].entries()) {
        const actualIndex = index + teamIndex;
        await db.pool.query(
          `INSERT INTO league_matchups
            (id, league_id, season, week, matchup_id, team_id, provider_team_id,
             points, custom_points, completion_state, content_fingerprint, raw_metadata)
           VALUES ($1, $2, '2025', 1, $3, $4, $5, $6, NULL, 'COMPLETE', $7, '{}'::jsonb)`,
          [
            `${matchupId}-${offset}`,
            leagueA,
            matchupId,
            leagueATeams[actualIndex],
            `sleeper-roster-${actualIndex + 1}`,
            100 + actualIndex,
            `${matchupId}-fingerprint-${offset}`,
          ],
        );
      }
    }
    await db.pool.query(
      `INSERT INTO league_sync_runs
        (id, league_id, provider, season, week, status, started_at, completed_at,
         counts, warnings, error)
       VALUES ($1, $2, 'sleeper', '2025', 1, 'SUCCESS',
               '2025-01-02T00:00:00.000Z', '2025-01-02T00:01:00.000Z',
               '{"rosters":8,"standings":8}'::jsonb, '[]'::jsonb, NULL)`,
      [`${leagueA}-sync-success`, leagueA],
    );

    process.env.FANTASYCALC_ENABLED = "true";
    process.env.FANTASYCALC_CURRENT_SEASON = "2025";

    const {
      getMarketValueMetadata,
      syncFantasyCalcMarketValues,
    } = await import("../src/lib/fantasyCalcMarketValues");
    const { getPowerRankings } = await import("../src/lib/powerRankings");
    const { resolveFantasyCalcContext } = await import("../src/lib/fantasyCalcContext");
    const resolvedContext = resolveFantasyCalcContext({
      league: {
        season: "2025",
        settings: {
          pprValue: 0.5,
          teamCount: 8,
          qbSlots: 1,
          superflex: false,
          values: {
            type: 2,
            rosterPositions: ["QB", "RB", "BN"],
            scoringSettings: { rec: 0.5 },
          },
        },
      },
    });
    assert.equal(resolvedContext.status, "SUPPORTED");
    assert.equal(resolvedContext.context?.isDynasty, true);
    assert.equal(resolvedContext.context?.numQbs, "1");
    assert.equal(resolvedContext.context?.numTeams, "8");
    assert.equal(resolvedContext.context?.ppr, "0.5");
    assert.equal(resolvedContext.context?.tep, "none");
    const expectedContextA = resolvedContext.context!;
    contextKeys.add(expectedContextA.contextKey);

    const syncRows = async (
      leagueId: string,
      rows: FantasyCalcValueRow[],
    ): Promise<Awaited<ReturnType<typeof syncFantasyCalcMarketValues>>> => {
      const result = await syncFantasyCalcMarketValues(ownerId, leagueId, {
        fetchValues: async (context) => success(context, cloneRows(rows)),
      });
      if (result.snapshotId) snapshotIds.add(result.snapshotId);
      return result;
    };

    const first = await syncRows(leagueA, fullRows());
    assert.equal(first.status, "STALE");
    assert.deepEqual(first.context && {
      season: first.context.season,
      isDynasty: first.context.isDynasty,
      numQbs: first.context.numQbs,
      numTeams: first.context.numTeams,
      ppr: first.context.ppr,
      tep: first.context.tep,
    }, {
      season: 2025,
      isDynasty: true,
      numQbs: "1",
      numTeams: "8",
      ppr: "0.5",
      tep: "none",
    });
    assert.equal(first.coverage.activeRosterPlayers, 16);
    assert.equal(first.coverage.activeCanonicalPlayers, 16);
    assert.equal(first.coverage.valuedActiveCanonicalPlayers, 16);
    assert.equal(first.coverage.missingActiveCanonicalPlayers, 0);
    assert.equal(first.coverage.excludedInactivePlayers, 2);
    assert.equal(first.coverage.excludedPickRows, 1);
    assert.deepEqual(first.coverage.unresolvedActiveProviderPlayerIds, []);
    assert.deepEqual(first.coverage.ambiguousActiveProviderPlayerIds, []);
    assert.equal(first.latestAttempt?.status, "PARTIAL");
    assert.equal(first.latestAttempt?.recordsFetched, fullRows().length);
    assert.equal(first.context?.contextKey, expectedContextA.contextKey);

    const initialCounts = await marketCounts(db, [...contextKeys]);
    // The valid baseline has one provider identity per row. A conflicting
    // duplicate is exercised separately below and must fail closed.
    assert.equal(initialCounts.snapshots, 1);
    assert.equal(initialCounts.players, fullRows().length);
    const initialMappings = await db.pool.query<{
      provider_player_id: string;
      matched_by: string | null;
    }>(
      `SELECT provider_player_id, resolution_metadata->>'matchedBy' AS matched_by
         FROM market_value_snapshot_players
        WHERE snapshot_id = $1 AND provider_player_id IN ('1002', '3006')`,
      [first.snapshotId],
    );
    const initialMethods = new Map(initialMappings.rows.map(
      (item) => [item.provider_player_id, item.matched_by],
    ));
    assert.equal(initialMethods.get("1002"), "external_id");
    assert.equal(initialMethods.get("3006"), "controlled_alias");
    const firstPlayers = await db.pool.query<{ market_value: string; provider_player_id: string }>(
      `SELECT market_value, provider_player_id
         FROM market_value_snapshot_players
        WHERE snapshot_id = $1 AND provider_player_id = '1001'`,
      [first.snapshotId],
    );
    assert.equal(firstPlayers.rowCount, 1);
    assert.equal(Number(firstPlayers.rows[0]?.market_value), 100);

    // An identical A retry is idempotent while updating observation metadata.
    const observedAtBeforeRetry = first.lastObservedAt;
    await ageLatestMarketRun(db, leagueA);
    const same = await syncRows(leagueA, fullRows());
    assert.equal(same.snapshotId, first.snapshotId);
    assert.equal(same.latestAttempt?.counts.returned, first.latestAttempt?.counts.returned);
    assert.equal(same.latestAttempt?.counts.resolved, first.latestAttempt?.counts.resolved);
    assert.equal(same.latestAttempt?.counts.unresolved, first.latestAttempt?.counts.unresolved);
    assert.equal(same.latestAttempt?.counts.ambiguous, first.latestAttempt?.counts.ambiguous);
    const sameCounts = await marketCounts(db, [...contextKeys]);
    assert.deepEqual(sameCounts, initialCounts);
    assert.ok(
      observedAtBeforeRetry === null ||
        same.lastObservedAt === null ||
        new Date(same.lastObservedAt).getTime() >= new Date(observedAtBeforeRetry).getTime(),
    );

    // B shares the exact settings context and therefore reuses A's persisted
    // snapshot, but its per-league attempt history remains empty.
    const shared = await getMarketValueMetadata(ownerId, leagueB);
    assert.equal(shared.context?.contextKey, first.context?.contextKey);
    assert.equal(shared.snapshotId, first.snapshotId);
    assert.equal(shared.latestAttempt, null);
    assert.equal(shared.coverage.activeRosterPlayers, 0);
    assert.equal(shared.coverage.valuedActiveCanonicalPlayers, 0);
    await assert.rejects(
      () => syncRows(leagueB, fullRows()),
      (error: unknown) =>
        error instanceof Error &&
        "status" in error &&
        (error as { status?: number }).status === 429,
      "a shared format request key rate-limits another league immediately",
    );

    const isolated = await syncRows(leagueC, [row(1001, "Active Player 0", "QB", 100)]);
    if (isolated.context) contextKeys.add(isolated.context.contextKey);
    assert.notEqual(isolated.context?.contextKey, first.context?.contextKey);
    assert.notEqual(isolated.snapshotId, first.snapshotId);
    assert.equal(isolated.coverage.activeRosterPlayers, 0);
    assert.equal(isolated.coverage.activeCanonicalPlayers, 0);
    assert.equal(isolated.coverage.missingActiveCanonicalPlayers, 0);
    // Historical state is A -> B -> A, not last-write-wins. The original A
    // snapshot is selected again after its content is observed.
    await ageLatestMarketRun(db, leagueA);
    const changedRows = fullRows().map((item, index) =>
      index === 0 ? { ...item, value: 202 } : item,
    );
    const changed = await syncRows(leagueA, changedRows);
    assert.notEqual(changed.snapshotId, first.snapshotId);
    assert.equal(changed.coverage.valuedActiveCanonicalPlayers, 16);
    const afterB = await marketCounts(db, [...contextKeys]);
    assert.equal(afterB.snapshots, 3);
    await ageLatestMarketRun(db, leagueA);
    const restored = await syncRows(leagueA, fullRows());
    assert.equal(restored.snapshotId, first.snapshotId);
    const afterAAgain = await marketCounts(db, [...contextKeys]);
    assert.equal(afterAAgain.snapshots, afterB.snapshots);
    const restoredValue = await db.pool.query<{ market_value: string }>(
      `SELECT market_value
         FROM market_value_snapshot_players
        WHERE snapshot_id = $1 AND provider_player_id = '1001'`,
      [restored.snapshotId],
    );
    assert.equal(Number(restoredValue.rows[0]?.market_value), 100);

    // A provider failure records the failed attempt and preserves the good
    // snapshot. The failed attempt itself also participates in rate limiting.
    await ageLatestMarketRun(db, leagueA);
    const failed = await syncFantasyCalcMarketValues(ownerId, leagueA, {
      fetchValues: async (context) =>
        failure(context, "HTTP_ERROR", "FantasyCalc returned HTTP 503."),
    });
    assert.equal(failed.snapshotId, restored.snapshotId);
    assert.equal(failed.latestAttempt?.status, "FAILED");
    assert.equal(failed.latestFailure?.status, "FAILED");
    assert.equal(failed.latestFailure?.error, "FantasyCalc returned HTTP 503.");
    assert.equal((await marketCounts(db, [...contextKeys])).snapshots, afterB.snapshots);
    await assert.rejects(
      () => syncRows(leagueA, fullRows()),
      (error: unknown) =>
        error instanceof Error &&
        "status" in error &&
        (error as { status?: number }).status === 429,
    );
    await ageLatestMarketRun(db, leagueA);

    // Provider-declared retry windows longer than one hour are honored.
    const longRetry = await syncFantasyCalcMarketValues(ownerId, leagueA, {
      fetchValues: async (context) =>
        failure(context, "RATE_LIMITED", "FantasyCalc rate limit.", 7_200),
    });
    assert.equal(longRetry.latestAttempt?.status, "FAILED");
    await assert.rejects(
      () => syncRows(leagueA, fullRows()),
      (error: unknown) =>
        error instanceof Error &&
        "details" in error &&
        Number((error as { details?: { retryAfterSeconds?: number } }).details?.retryAfterSeconds) >= 7_190,
    );
    await ageLatestMarketRun(db, leagueA);

    // The explicit refresh path can report partial and zero value coverage;
    // IR/TAXI and PICK rows remain excluded from active-roster requirements.
    const partialRows = fullRows().filter(
      (item) => !(item.player.id === 1004 && item.player.position !== "PICK"),
    );
    const partial = await syncRows(leagueA, partialRows);
    assert.equal(partial.coverage.activeRosterPlayers, 16);
    assert.equal(partial.coverage.valuedActiveCanonicalPlayers, 15);
    assert.equal(partial.coverage.missingActiveCanonicalPlayers, 1);
    assert.deepEqual(partial.coverage.missingCanonicalPlayerIds, [valuesForActivePlayers[3]!.canonicalId]);
    assert.equal(partial.coverage.excludedInactivePlayers, 2);
    assert.equal(partial.coverage.excludedPickRows, 1);
    assert.equal(partial.latestAttempt?.status, "PARTIAL");
    const partialRankings = await getPowerRankings(ownerId, leagueA);
    assert.notEqual(partialRankings.status, "READY");
    assert.ok(
      partialRankings.rankings.some((team) => team.status !== "READY"),
      "a missing active market value must block a complete Power Rankings result",
    );

    await ageLatestMarketRun(db, leagueA);
    const zeroCoverage = await syncRows(leagueA, [
      row(3004, "Unknown Provider Player", "RB", 47),
      row(3005, "Future Pick", "PICK", 5),
    ]);
    assert.equal(zeroCoverage.coverage.activeRosterPlayers, 16);
    assert.equal(zeroCoverage.coverage.activeCanonicalPlayers, 16);
    assert.equal(zeroCoverage.coverage.valuedActiveCanonicalPlayers, 0);
    assert.equal(zeroCoverage.coverage.missingActiveCanonicalPlayers, 16);
    assert.equal(zeroCoverage.coverage.excludedInactivePlayers, 2);
    assert.equal(zeroCoverage.coverage.excludedPickRows, 1);
    assert.equal(zeroCoverage.latestAttempt?.status, "PARTIAL");
    const zeroRankings = await getPowerRankings(ownerId, leagueA);
    assert.equal(zeroRankings.status, "NOT_READY");
    assert.ok(
      zeroRankings.rankings.every((team) => team.powerScore === null && team.rank === null),
    );

    // Restore a complete snapshot before exercising the authorized HTTP read
    // and READY Power Rankings contract.
    await ageLatestMarketRun(db, leagueA);
    const completeAgain = await syncRows(leagueA, fullRows());
    assert.equal(completeAgain.coverage.valuedActiveCanonicalPlayers, 16);
    assert.equal(completeAgain.coverage.missingActiveCanonicalPlayers, 0);

    const expressModule = await import("express");
    const { default: leaguesRouter } = await import("../src/routes/leagues.ts");
    const express = expressModule.default;
    const app = express();
    app.use((req, _res, next) => {
      const header = req.headers["x-test-clerk-user"];
      const requestedUser =
        typeof header === "string" && header.trim().length > 0 ? header : null;
      Object.defineProperty(req, "auth", {
        configurable: true,
        value: (_options?: unknown) => ({
          tokenType: "session_token",
          isAuthenticated: requestedUser !== null,
          userId: requestedUser,
          sessionClaims: requestedUser ? { sub: requestedUser, userId: requestedUser } : null,
          sessionId: requestedUser ? `test-session-${requestedUser}` : null,
          sessionStatus: null,
          actor: null,
          orgId: null,
          orgRole: null,
          orgSlug: null,
          orgPermissions: null,
          factorVerificationAge: null,
          getToken: async () => null,
          has: () => false,
          debug: () => ({}),
        }),
      });
      next();
    });
    app.use(express.json({ limit: "5mb" }));
    app.use(express.urlencoded({ extended: true }));
    app.use("/api/leagues", leaguesRouter);
    server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(0, "127.0.0.1", () => resolve());
    });
    serverStarted = true;
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const request = async (
      userId: string | null,
      method: string,
      path: string,
      body?: unknown,
    ) => {
      const headers: Record<string, string> = {};
      if (userId) headers["x-test-clerk-user"] = userId;
      if (body !== undefined) headers["content-type"] = "application/json";
      const response = await originalFetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return {
        status: response.status,
        body: text.length > 0 ? JSON.parse(text) : null,
      };
    };

    globalThis.fetch = (async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.startsWith(FANTASY_CALC_VALUES_URL)) {
        fetchCalls += 1;
        throw new Error(`provider request forbidden for read-only integration test: ${url}`);
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    const beforeReadonlyGets = await marketCounts(db, [...contextKeys]);

    const unauthorized = await request(null, "GET", `/api/leagues/${leagueA}/market-values`);
    assert.equal(unauthorized.status, 401);
    assert.equal((unauthorized.body as JsonObject).code, "UNAUTHORIZED");
    const forbidden = await request(nonmemberId, "GET", `/api/leagues/${leagueA}/market-values`);
    assert.equal(forbidden.status, 403);
    assert.equal((forbidden.body as JsonObject).code, "LEAGUE_ACCESS_DENIED");

    const marketRead = await request(
      ownerId,
      "GET",
      `/api/leagues/${leagueA}/market-values?userId=${encodeURIComponent(nonmemberId)}`,
    );
    assert.equal(marketRead.status, 200, JSON.stringify(marketRead.body));
    const parsedMarket = parseMarketMetadata(marketRead.body);
    assert.equal(parsedMarket.status, "STALE");
    assert.equal(parsedMarket.snapshotId, completeAgain.snapshotId);
    assert.equal(parsedMarket.coverage.activeRosterPlayers, 16);
    assert.equal(parsedMarket.coverage.excludedInactivePlayers, 2);
    assert.equal(parsedMarket.coverage.excludedPickRows, 1);

    const rankingsRead = await request(
      ownerId,
      "GET",
      `/api/leagues/${leagueA}/power-rankings?userId=${encodeURIComponent(nonmemberId)}`,
    );
    assert.equal(rankingsRead.status, 200, JSON.stringify(rankingsRead.body));
    const parsedRankings = parsePowerRankings(rankingsRead.body);
    assert.equal(parsedRankings.status, "READY");
    assert.deepEqual(parsedRankings.configuration.weights, {
      startingRosterValue: 0.35,
      record: 0.2,
      pointsFor: 0.15,
      strengthOfSchedule: 0.15,
      pointsAgainst: 0.1,
      benchValue: 0.05,
    });
    assert.ok(parsedRankings.rankings.every((team) => team.status === "READY"));
    assert.equal(fetchCalls, 0, "GET market values and Power Rankings must not call FantasyCalc");
    assert.deepEqual(
      await marketCounts(db, [...contextKeys]),
      beforeReadonlyGets,
      "market-value and Power Rankings GETs must not mutate snapshots",
    );

    const undefinedBodyRejected = await request(
      ownerId,
      "POST",
      `/api/leagues/${leagueA}/market-values/sync`,
    );
    assert.equal(undefinedBodyRejected.status, 400);
    assert.equal((undefinedBodyRejected.body as JsonObject).code, "INVALID_REQUEST");
    const formRejected = await originalFetch(
      `${baseUrl}/api/leagues/${leagueA}/market-values/sync`,
      {
        method: "POST",
        headers: {
          "x-test-clerk-user": ownerId,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "&",
      },
    );
    assert.equal(formRejected.status, 400);
    assert.equal((await formRejected.json() as JsonObject).code, "INVALID_REQUEST");
    assert.equal(fetchCalls, 0, "non-JSON bodies must not trigger provider requests");
    const browserFieldsRejected = await request(
      ownerId,
      "POST",
      `/api/leagues/${leagueA}/market-values/sync`,
      { context: { numTeams: "14" }, values: [{ playerId: "browser-forgery" }] },
    );
    assert.equal(browserFieldsRejected.status, 400);
    assert.equal((browserFieldsRejected.body as JsonObject).code, "INVALID_REQUEST");

    // The route's provider transport is also fixed to a local response. No
    // live FantasyCalc request is made while testing the actual router.
    await ageLatestMarketRun(db, leagueA);
    globalThis.fetch = (async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.startsWith(FANTASY_CALC_VALUES_URL)) {
        fetchCalls += 1;
        const deduped = fullRows().filter(
          (item, index, all) =>
            all.findIndex((candidate) => candidate.player.id === item.player.id) === index,
        );
        deduped.push(
          row(
            Number.MAX_SAFE_INTEGER,
            "Max Safe Unknown",
            "RB",
            Number.MAX_SAFE_INTEGER,
          ),
        );
        return new Response(JSON.stringify(deduped), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    const routeSync = await request(
      ownerId,
      "POST",
      `/api/leagues/${leagueA}/market-values/sync`,
      {},
    );
    assert.equal(routeSync.status, 200, JSON.stringify(routeSync.body));
    assert.equal(fetchCalls, 1);
    parseMarketMetadata(routeSync.body);
    const routeSnapshotId = (routeSync.body as JsonObject).snapshotId;
    if (typeof routeSnapshotId === "string") snapshotIds.add(routeSnapshotId);

    const readAfterSync = await request(ownerId, "GET", `/api/leagues/${leagueA}/market-values`);
    assert.equal(readAfterSync.status, 200);
    parseMarketMetadata(readAfterSync.body);
    assert.equal(fetchCalls, 1, "read-only GET after sync must not call FantasyCalc");

    // The source mapping contract is asserted directly in persisted rows:
    // exact FantasyCalc ID, exact Sleeper crosswalk, controlled alias, and
    // explicit ambiguous/unresolved/name-only states.
    const mappingRows = await db.pool.query<{
      provider_player_id: string;
      canonical_player_id: string | null;
      market_value: string | null;
      resolution_status: string;
      matched_by: string | null;
      candidates: unknown;
    }>(
      `SELECT provider_player_id, canonical_player_id, market_value, resolution_status,
              resolution_metadata->>'matchedBy' AS matched_by,
              resolution_metadata->'candidates' AS candidates
         FROM market_value_snapshot_players
        WHERE snapshot_id = $1
        ORDER BY provider_player_id`,
      [routeSync.body && (routeSync.body as JsonObject).snapshotId],
    );
    const byProvider = new Map(mappingRows.rows.map((item) => [item.provider_player_id, item]));
    assert.equal(byProvider.get("1001")?.canonical_player_id, canonicalIds[0]);
    assert.equal(byProvider.get("1001")?.matched_by, "fantasycalc_id");
    assert.equal(byProvider.get("1002")?.canonical_player_id, canonicalIds[1]);
    assert.equal(byProvider.get("1002")?.matched_by, "fantasycalc_id");
    assert.equal(byProvider.get("3006")?.canonical_player_id, `${suffix}-canonical-alias`);
    assert.equal(byProvider.get("3006")?.matched_by, "fantasycalc_id");
    assert.equal(byProvider.get("3001")?.resolution_status, "UNRESOLVED");
    assert.equal(byProvider.get("3001")?.canonical_player_id, null);
    assert.equal(byProvider.get("3002")?.resolution_status, "AMBIGUOUS");
    assert.equal(byProvider.get("3002")?.canonical_player_id, null);
    assert.equal((byProvider.get("3002")?.candidates as string[] | undefined)?.length, 2);
    assert.equal(byProvider.get("3003")?.resolution_status, "UNRESOLVED");
    assert.equal(byProvider.get("3003")?.canonical_player_id, null);
    assert.equal(byProvider.get("3004")?.resolution_status, "UNRESOLVED");
    assert.equal(byProvider.get("3004")?.canonical_player_id, null);
    assert.equal(byProvider.get("3005")?.resolution_status, "UNRESOLVED");
    assert.equal(byProvider.get("3005")?.canonical_player_id, null);
    assert.equal(
      byProvider.get(String(Number.MAX_SAFE_INTEGER))?.resolution_status,
      "UNRESOLVED",
    );
    assert.equal(
      Number(byProvider.get(String(Number.MAX_SAFE_INTEGER))?.market_value),
      Number.MAX_SAFE_INTEGER,
      "the DB numeric safety bound must match the client safe-integer bound",
    );

    // A conflicting provider duplicate is not a first-wins or last-wins
    // merge. Both source identities are marked ambiguous, and persistence
    // retains no trusted canonical value for the duplicated provider ID.
    await ageLatestMarketRun(db, leagueA);
    const baselineRows = fullRows();
    const conflictingDuplicateRows = [
      baselineRows[0]!,
      row(1001, "Active Player 0 conflicting source", "QB", 999),
      ...baselineRows.slice(1),
    ];
    const duplicateAttempt = await syncRows(leagueA, conflictingDuplicateRows);
    assert.equal(duplicateAttempt.latestAttempt?.status, "PARTIAL");
    assert.equal(duplicateAttempt.coverage.activeRosterPlayers, 16);
    assert.equal(duplicateAttempt.coverage.valuedActiveCanonicalPlayers, 15);
    assert.equal(duplicateAttempt.coverage.missingActiveCanonicalPlayers, 1);
    const duplicatePersistence = await db.pool.query<{
      canonical_player_id: string | null;
      resolution_status: string;
    }>(
      `SELECT canonical_player_id, resolution_status
         FROM market_value_snapshot_players
        WHERE snapshot_id = $1 AND provider_player_id = '1001'`,
      [duplicateAttempt.snapshotId],
    );
    assert.equal(duplicatePersistence.rowCount, 1);
    assert.equal(duplicatePersistence.rows[0]?.canonical_player_id, null);
    assert.equal(duplicatePersistence.rows[0]?.resolution_status, "AMBIGUOUS");

    const postCounts = await marketCounts(db, [...contextKeys]);
    assert.ok(postCounts.snapshots >= 4);
    assert.ok(postCounts.players >= fullRows().length);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalEnabled === undefined) delete process.env.FANTASYCALC_ENABLED;
    else process.env.FANTASYCALC_ENABLED = originalEnabled;
    if (originalSeason === undefined) delete process.env.FANTASYCALC_CURRENT_SEASON;
    else process.env.FANTASYCALC_CURRENT_SEASON = originalSeason;
    if (server && serverStarted) await closeServer(server);
    // Deleting the leagues first removes their attempts and roster fixtures.
    // Content-addressed snapshots are shared across leagues, so remove only
    // this test's contexts before canonical identities.
    await db.pool.query(
      "DELETE FROM leagues WHERE id = ANY($1::text[])",
      [[leagueA, leagueB, leagueC]],
    );
    const fixtureSnapshots = await db.pool.query<{ id: string }>(
      `SELECT DISTINCT s.id
         FROM market_value_snapshots s
         JOIN market_value_snapshot_players p ON p.snapshot_id = s.id
        WHERE p.canonical_player_id = ANY($1::text[])`,
      [canonicalIds],
    );
    for (const snapshot of fixtureSnapshots.rows) snapshotIds.add(snapshot.id);
    if (snapshotIds.size > 0) {
      await db.pool.query(
        "DELETE FROM market_value_snapshots WHERE id = ANY($1::text[])",
        [[...snapshotIds]],
      );
    }
    await db.pool.query(
      "DELETE FROM canonical_players WHERE id = ANY($1::text[])",
      [canonicalIds],
    );
    await db.pool.query(
      "DELETE FROM users WHERE clerk_user_id = ANY($1::text[])",
      [[ownerId, nonmemberId]],
    );
  }
});