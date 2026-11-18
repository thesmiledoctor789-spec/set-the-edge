import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import type { QueryResult, QueryResultRow } from "pg";
import { sleeperJson } from "./leagueProviderNormalization";
import { normalizeEspnName } from "./espnIdentity";

/**
 * The bulk NFL player catalog is Sleeper's authoritative provider identity
 * source. Keep this type deliberately narrow: fields not represented by the
 * canonical-player schema are not copied into canonical identity.
 */
export interface SleeperPlayer {
  player_id?: string | number | null;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  position?: string | null;
  team?: string | null;
  [key: string]: unknown;
}

export type SleeperPlayerCatalog = ReadonlyMap<string, SleeperPlayer>;

type QueryRunner = {
  query<T extends QueryResultRow = QueryResultRow>(
    ...args: any[]
  ): Promise<QueryResult<T>>;
};

const PLAYERS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
let playersCache:
  | { fetchedAt: number; players: Map<string, SleeperPlayer>; available: boolean }
  | null = null;
let playersFetchInFlight: Promise<Map<string, SleeperPlayer>> | null = null;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Sleeper player IDs are opaque provider values. Do not narrow them to a
 * guessed numeric format; instead reject values that cannot be a stable ID.
 */
export function validSleeperPlayerId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value === value.trim() &&
    value !== "0" &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

export interface NormalizedSleeperPlayer {
  providerPlayerId: string;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  position: string | null;
  nflTeam: string | null;
}

/**
 * A catalog row is safe to materialize only when Sleeper supplies a usable
 * display name. Position/team are optional schema fields and are retained only
 * when supplied by the provider. No identity is inferred from a name.
 */
export function normalizeSleeperPlayer(
  providerPlayerId: unknown,
  player: unknown,
): NormalizedSleeperPlayer | null {
  if (!validSleeperPlayerId(providerPlayerId) || !isObject(player)) return null;
  const firstName = nonEmptyString(player.first_name);
  const lastName = nonEmptyString(player.last_name);
  const displayName = nonEmptyString(player.full_name) ?? [firstName, lastName].filter(Boolean).join(" ");
  if (!displayName) return null;
  return {
    providerPlayerId,
    displayName,
    firstName,
    lastName,
    position: nonEmptyString(player.position),
    nflTeam: nonEmptyString(player.team),
  };
}

export function sleeperCanonicalId(providerPlayerId: string): string {
  return `sleeper_player_${createHash("sha256").update(providerPlayerId).digest("hex").slice(0, 32)}`;
}

export function sleeperProviderMappingId(providerPlayerId: string): string {
  return `sleeper_provider_${createHash("sha256").update(providerPlayerId).digest("hex").slice(0, 32)}`;
}

/**
 * Fetch the same bulk dataset used by season sync. The cache is process-wide
 * and intentionally bounded to one fetch per day, matching sync behavior.
 */
export async function fetchSleeperPlayerCatalog(): Promise<Map<string, SleeperPlayer>> {
  if (playersCache && Date.now() - playersCache.fetchedAt <
      (playersCache.available ? PLAYERS_CACHE_TTL_MS : 5 * 60 * 1000)) {
    if (!playersCache.available) {
      throw new Error("Sleeper player catalog was unavailable");
    }
    return playersCache.players;
  }
  if (playersFetchInFlight) return playersFetchInFlight;
  playersFetchInFlight = (async () => {
    try {
      const payload = await sleeperJson<Record<string, SleeperPlayer>>("/players/nfl");
      if (!isObject(payload)) {
        throw new Error("Sleeper returned an invalid player catalog");
      }
      const players = new Map<string, SleeperPlayer>();
      for (const [providerPlayerId, player] of Object.entries(payload)) {
        if (validSleeperPlayerId(providerPlayerId) && isObject(player)) {
          players.set(providerPlayerId, player as SleeperPlayer);
        }
      }
      playersCache = { fetchedAt: Date.now(), players, available: true };
      return players;
    } catch (error) {
      // A transient outage must not pin newly encountered roster identities to
      // UNRESOLVED for a full day. Keep bounded failure backoff; successful
      // catalog data still uses the normal daily TTL.
      playersCache = { fetchedAt: Date.now(), players: new Map(), available: false };
      throw error;
    } finally {
      playersFetchInFlight = null;
    }
  })();
  return playersFetchInFlight;
}

export async function fetchSleeperPlayerCatalogOptional(
  warnings: string[],
): Promise<Map<string, SleeperPlayer>> {
  try {
    return await fetchSleeperPlayerCatalog();
  } catch {
    warnings.push("Sleeper player catalog was unavailable; unresolved roster players were retained");
    return new Map();
  }
}

export interface SleeperIdentityPopulationResult {
  considered: number;
  populatedCanonicalPlayers: number;
  populatedProviderMappings: number;
  alreadyMapped: number;
  disabledMappings: number;
  skippedMalformed: number;
  skippedMissingMetadata: number;
  skippedIdMismatch: number;
  conflicts: number;
  reconciledRosterRows: number;
  reusedVerifiedCanonicals: number;
  reasons: string[];
}

function emptyResult(): SleeperIdentityPopulationResult {
  return {
    considered: 0,
    populatedCanonicalPlayers: 0,
    populatedProviderMappings: 0,
    alreadyMapped: 0,
    disabledMappings: 0,
    skippedMalformed: 0,
    skippedMissingMetadata: 0,
    skippedIdMismatch: 0,
    conflicts: 0,
    reconciledRosterRows: 0,
    reusedVerifiedCanonicals: 0,
    reasons: [],
  };
}

async function populateInTransaction(
  client: QueryRunner,
  catalog: SleeperPlayerCatalog,
  providerPlayerIds: readonly string[] | null,
  leagueId: string | null,
): Promise<SleeperIdentityPopulationResult> {
  const result = emptyResult();
  const requested = providerPlayerIds ? new Set(providerPlayerIds) : null;
  const entries = [...catalog.entries()].filter(([providerPlayerId]) =>
    requested ? requested.has(providerPlayerId) : true,
  );
  result.considered = entries.length;

  // Nearly every player on a synced league is already mapped. Look all of
  // them up in one round trip instead of one query per player; each loop
  // iteration only ever inserts a mapping for its own ID, so this snapshot
  // stays accurate for the rest of the loop.
  const existingMappings = new Map<string, { is_active: boolean }>();
  if (entries.length) {
    const mappingRows = await client.query<{
      provider_player_id: string;
      is_active: boolean;
    }>(
      `SELECT provider_player_id, is_active
         FROM player_provider_ids
        WHERE provider = 'sleeper' AND provider_player_id = ANY($1::text[])`,
      [entries.map(([providerPlayerId]) => providerPlayerId)],
    );
    for (const row of mappingRows.rows) {
      if (!existingMappings.has(row.provider_player_id)) {
        existingMappings.set(row.provider_player_id, row);
      }
    }
  }

  for (const [providerPlayerId, player] of entries) {
    const embeddedPlayerId =
      isObject(player) && player.player_id !== undefined && player.player_id !== null
        ? typeof player.player_id === "number" && Number.isInteger(player.player_id)
          ? String(player.player_id)
          : typeof player.player_id === "string"
            ? player.player_id
            : null
        : null;
    if (
      isObject(player) &&
      player.player_id !== undefined &&
      (!embeddedPlayerId ||
        !validSleeperPlayerId(providerPlayerId) ||
        embeddedPlayerId !== providerPlayerId)
    ) {
      result.skippedIdMismatch += 1;
      continue;
    }
    const normalized = normalizeSleeperPlayer(providerPlayerId, player);
    if (!validSleeperPlayerId(providerPlayerId)) {
      result.skippedMalformed += 1;
      continue;
    }
    if (!normalized) {
      result.skippedMissingMetadata += 1;
      continue;
    }

    // An existing ESPN link is stronger evidence than a display name. Reuse
    // its canonical only when the catalog's ESPN ID agrees with the canonical
    // name/position and that canonical is not already claimed by another
    // active Sleeper ID. Team is intentionally not an identity key: players
    // move teams. Unlinked same-name legacy rows are never merged.
    const rawEspn = player.espn_id;
    const espnId = typeof rawEspn === "number" && Number.isSafeInteger(rawEspn) && rawEspn > 0
      ? String(rawEspn)
      : typeof rawEspn === "string" && /^[1-9]\d*$/.test(rawEspn) ? rawEspn : null;

    const existingMapping = existingMappings.get(providerPlayerId);
    if (existingMapping) {
      if (existingMapping.is_active) result.alreadyMapped += 1;
      else result.disabledMappings += 1;
      continue;
    }

    let canonicalId = sleeperCanonicalId(providerPlayerId);
    let reusedVerified = false;
    if (espnId) {
      const linked = await client.query<{
        canonical_player_id: string;
        display_name: string;
        position: string | null;
        other_sleeper_ids: string;
      }>(
        `SELECT mapping.canonical_player_id, p.display_name, p.position,
                (SELECT COUNT(*) FROM player_provider_ids s
                  WHERE s.canonical_player_id = p.id AND s.provider = 'sleeper'
                    AND s.is_active = TRUE AND s.provider_player_id <> $2) AS other_sleeper_ids
           FROM player_provider_ids mapping
           JOIN canonical_players p ON p.id = mapping.canonical_player_id
          WHERE mapping.provider = 'espn' AND mapping.provider_player_id = $1
            AND mapping.is_active = TRUE`,
        [espnId, providerPlayerId],
      );
      if (linked.rowCount) {
        const match = linked.rows[0];
        if (
          linked.rowCount !== 1 ||
          normalizeEspnName(match.display_name) !== normalizeEspnName(normalized.displayName) ||
          match.position?.toUpperCase() !== normalized.position?.toUpperCase() ||
          Number(match.other_sleeper_ids) > 0
        ) {
          result.conflicts += 1;
          result.reasons.push(`${providerPlayerId}: ESPN ${espnId} conflicts with an established canonical identity`);
          continue;
        }
        canonicalId = match.canonical_player_id;
        reusedVerified = true;
      }
    }
    const existingCanonical = await client.query<{
      id: string;
      display_name: string;
      first_name: string | null;
      last_name: string | null;
      position: string | null;
      nfl_team: string | null;
    }>(
      `SELECT id, display_name, first_name, last_name, position, nfl_team
         FROM canonical_players
        WHERE id = $1`,
      [canonicalId],
    );
    if (
      existingCanonical.rowCount && !reusedVerified &&
      (existingCanonical.rows[0].display_name !== normalized.displayName ||
        existingCanonical.rows[0].first_name !== normalized.firstName ||
        existingCanonical.rows[0].last_name !== normalized.lastName ||
        existingCanonical.rows[0].position !== normalized.position ||
        existingCanonical.rows[0].nfl_team !== normalized.nflTeam)
    ) {
      // A deterministic ID collision is not permission to overwrite an
      // established canonical identity.
      result.conflicts += 1;
      continue;
    }
    const occupied = await client.query<{ provider_player_id: string }>(
      `SELECT provider_player_id FROM player_provider_ids
        WHERE canonical_player_id = $1 AND provider = 'sleeper' AND is_active = TRUE`,
      [canonicalId],
    );
    if (occupied.rows.some((row) => row.provider_player_id !== providerPlayerId)) {
      result.conflicts += 1;
      result.reasons.push(`${providerPlayerId}: canonical ${canonicalId} already has an active Sleeper ID`);
      continue;
    }

    let insertedCanonical = false;
    if (!existingCanonical.rowCount) {
      const inserted = await client.query(
        `INSERT INTO canonical_players
          (id, display_name, first_name, last_name, position, nfl_team,
           identity_source)
         VALUES ($1, $2, $3, $4, $5, $6, 'sleeper')
         ON CONFLICT (id) DO NOTHING`,
        [
          canonicalId,
          normalized.displayName,
          normalized.firstName,
          normalized.lastName,
          normalized.position,
          normalized.nflTeam,
        ],
      );
      insertedCanonical = (inserted.rowCount ?? 0) === 1;
      if (!insertedCanonical) {
        // Another writer may have created the same deterministic identity.
        const concurrent = await client.query<{
          display_name: string;
          first_name: string | null;
          last_name: string | null;
          position: string | null;
          nfl_team: string | null;
        }>(
          `SELECT display_name, first_name, last_name, position, nfl_team
             FROM canonical_players WHERE id = $1`,
          [canonicalId],
        );
        const row = concurrent.rows[0];
        if (
          !row ||
          row.display_name !== normalized.displayName ||
          row.first_name !== normalized.firstName ||
          row.last_name !== normalized.lastName ||
          row.position !== normalized.position ||
          row.nfl_team !== normalized.nflTeam
        ) {
          result.conflicts += 1;
          continue;
        }
      } else {
        result.populatedCanonicalPlayers += 1;
      }
    }

    const mappingId = sleeperProviderMappingId(providerPlayerId);
    const mappingIdConflict = await client.query<{ id: string }>(
      `SELECT id FROM player_provider_ids WHERE id = $1`,
      [mappingId],
    );
    if (mappingIdConflict.rowCount) {
      result.conflicts += 1;
      if (insertedCanonical) {
        await client.query(
          `DELETE FROM canonical_players
            WHERE id = $1
              AND NOT EXISTS (
                SELECT 1 FROM player_provider_ids WHERE canonical_player_id = $1
              )`,
          [canonicalId],
        );
        result.populatedCanonicalPlayers -= 1;
      }
      continue;
    }

    const insertedMapping = await client.query(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id, is_active)
       VALUES ($1, $2, 'sleeper', $3, TRUE)
       ON CONFLICT DO NOTHING`,
      [mappingId, canonicalId, providerPlayerId],
    );
    if ((insertedMapping.rowCount ?? 0) === 1) {
      result.populatedProviderMappings += 1;
      if (reusedVerified) result.reusedVerifiedCanonicals += 1;
    } else {
      // A concurrent/established provider mapping wins. Never redirect it.
      result.conflicts += 1;
      if (insertedCanonical) {
        await client.query(
          `DELETE FROM canonical_players
            WHERE id = $1
              AND NOT EXISTS (
                SELECT 1 FROM player_provider_ids WHERE canonical_player_id = $1
              )`,
          [canonicalId],
        );
        result.populatedCanonicalPlayers -= 1;
      }
    }
  }

  if (leagueId) {
    result.reconciledRosterRows = await reconcileSleeperRosterIdentities(client, leagueId);
  }
  return result;
}

/**
 * Scope an explicit league refresh to retained roster and transaction IDs.
 * Reading these envelopes never rewrites, reimports, or duplicates activity.
 */
export async function getLeagueSleeperIdentityIds(client: QueryRunner, leagueId: string): Promise<string[]> {
  const roster = await client.query<{ provider_player_id: string }>(
    `SELECT DISTINCT rsp.provider_player_id FROM roster_snapshot_players rsp
       JOIN leagues l ON l.id = rsp.league_id
      WHERE rsp.league_id = $1 AND l.provider = 'sleeper' AND rsp.provider_player_id IS NOT NULL`,
    [leagueId],
  );
  const ids = new Set(roster.rows.map((row) => row.provider_player_id));
  const snapshots = await client.query(
    `SELECT s.trades FROM league_trade_snapshots s JOIN leagues l ON l.id = s.league_id
      WHERE s.league_id = $1 AND l.provider = 'sleeper'`, [leagueId],
  );
  for (const row of snapshots.rows) {
    const payload = row.trades;
    const entries = Array.isArray(payload) ? payload
      : isObject(payload) && payload.version === 2 && Array.isArray(payload.transactions) ? payload.transactions : [];
    for (const entry of entries) {
      if (!isObject(entry)) continue;
      const transaction = isObject(entry.transaction) ? entry.transaction : entry;
      for (const key of ["adds", "drops"]) {
        if (isObject(transaction[key])) {
          for (const id of Object.keys(transaction[key])) if (validSleeperPlayerId(id)) ids.add(id);
        }
      }
    }
  }
  return [...ids];
}

/**
 * Populate only requested catalog identities. The standalone path owns a
 * transaction and advisory lock; callers supplying a client own that boundary.
 * Existing active and disabled mappings are never rewritten.
 */
export async function populateSleeperPlayerIdentities(
  catalog: SleeperPlayerCatalog,
  options: {
    providerPlayerIds?: readonly string[];
    leagueId?: string | null;
    client?: QueryRunner;
  } = {},
): Promise<SleeperIdentityPopulationResult> {
  if (options.client) {
    return populateInTransaction(
      options.client,
      catalog,
      options.providerPlayerIds ?? null,
      options.leagueId ?? null,
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('sleeper-player-identity-population'))",
    );
    const result = await populateInTransaction(
      client,
      catalog,
      options.providerPlayerIds ?? null,
      options.leagueId ?? null,
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Reconcile an accepted league without creating snapshots or changing roster
 * fingerprints. Only an exact active Sleeper provider mapping can change a
 * previously unresolved/ambiguous row.
 */
export async function reconcileSleeperRosterIdentities(
  client: QueryRunner,
  leagueId: string,
): Promise<number> {
  // If two distinct provider IDs in the same snapshot point at one canonical
  // identity, neither row can safely occupy the snapshot's unique canonical
  // slot. Mark both ambiguous before the resolving update; otherwise PostgreSQL
  // could evaluate NOT EXISTS against the pre-update table and let both rows
  // through in one statement.
  await client.query(
    `UPDATE roster_snapshot_players AS rsp
        SET resolution_status = 'AMBIGUOUS',
            resolution_metadata = jsonb_build_object(
              'candidates',
              jsonb_build_array(jsonb_build_object(
                'canonicalPlayerId', mapping.canonical_player_id
              )),
              'reason', 'multiple_provider_ids_same_canonical'
            ),
            updated_at = NOW()
       FROM player_provider_ids AS mapping
      WHERE rsp.league_id = $1
        AND EXISTS (
          SELECT 1
            FROM leagues AS league
           WHERE league.id = rsp.league_id
             AND league.provider = 'sleeper'
        )
        AND rsp.provider_player_id = mapping.provider_player_id
        AND mapping.provider = 'sleeper'
        AND mapping.is_active = TRUE
        AND rsp.canonical_player_id IS NULL
        AND EXISTS (
          SELECT 1
            FROM roster_snapshot_players AS candidate
            JOIN player_provider_ids AS candidate_mapping
              ON candidate_mapping.provider = 'sleeper'
             AND candidate_mapping.is_active = TRUE
             AND candidate_mapping.provider_player_id = candidate.provider_player_id
           WHERE candidate.snapshot_id = rsp.snapshot_id
             AND candidate.id <> rsp.id
             AND candidate.canonical_player_id IS NULL
             AND candidate_mapping.canonical_player_id = mapping.canonical_player_id
        )`,
    [leagueId],
  );

  const result = await client.query(
    `UPDATE roster_snapshot_players AS rsp
        SET canonical_player_id = mapping.canonical_player_id,
            resolution_status = 'RESOLVED',
            resolution_metadata = jsonb_build_object('matchedBy', 'provider_id'),
            updated_at = NOW()
       FROM player_provider_ids AS mapping
      WHERE rsp.league_id = $1
        AND EXISTS (
          SELECT 1
            FROM leagues AS league
           WHERE league.id = rsp.league_id
             AND league.provider = 'sleeper'
        )
        AND rsp.provider_player_id = mapping.provider_player_id
        AND mapping.provider = 'sleeper'
        AND mapping.is_active = TRUE
        AND rsp.canonical_player_id IS NULL
        AND rsp.resolution_status <> 'RESOLVED'
        AND NOT EXISTS (
          SELECT 1
            FROM roster_snapshot_players AS occupied
           WHERE occupied.snapshot_id = rsp.snapshot_id
             AND occupied.canonical_player_id = mapping.canonical_player_id
        )
        AND NOT EXISTS (
          SELECT 1
            FROM roster_snapshot_players AS candidate
            JOIN player_provider_ids AS candidate_mapping
              ON candidate_mapping.provider = 'sleeper'
             AND candidate_mapping.is_active = TRUE
             AND candidate_mapping.provider_player_id = candidate.provider_player_id
           WHERE candidate.snapshot_id = rsp.snapshot_id
             AND candidate.id <> rsp.id
             AND candidate.canonical_player_id IS NULL
             AND candidate_mapping.canonical_player_id = mapping.canonical_player_id
        )`,
    [leagueId],
  );
  return result.rowCount ?? 0;
}
