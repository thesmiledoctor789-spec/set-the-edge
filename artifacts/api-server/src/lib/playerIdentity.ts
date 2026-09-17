import { pool } from "@workspace/db";
import type { QueryResult, QueryResultRow } from "pg";

export type PlayerResolution =
  | {
      status: "RESOLVED";
      canonicalPlayerId: string;
      matchedBy: "provider_id" | "alias" | "name";
    }
  | {
      status: "UNRESOLVED";
      canonicalPlayerId: null;
      candidates: [];
    }
  | {
      status: "AMBIGUOUS";
      canonicalPlayerId: null;
      candidates: Array<{ canonicalPlayerId: string; displayName: string }>;
    };

export interface ResolvePlayerInput {
  provider: string;
  providerPlayerId: string;
  displayName?: string;
  position?: string | null;
  nflTeam?: string | null;
}

type QueryRunner = {
  query<T extends QueryResultRow = QueryResultRow>(
    ...args: any[]
  ): Promise<QueryResult<T>>;
};

function normalizeAlias(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Resolve in the safe order required by the foundation:
 * exact provider ID, then an existing controlled alias/name candidate. This
 * function never creates a player or provider mapping as a side effect.
 */
export async function resolveCanonicalPlayer(
  input: ResolvePlayerInput,
  options: { client?: QueryRunner; allowNameFallback?: boolean } = {},
): Promise<PlayerResolution> {
  const runner = options.client ?? pool;
  const providerMapping = await runner.query<{
    id: string;
  }>(
    `SELECT canonical_player_id AS id
       FROM player_provider_ids
      WHERE provider = $1 AND provider_player_id = $2 AND is_active = TRUE`,
    [input.provider, input.providerPlayerId],
  );
  if (providerMapping.rowCount === 1) {
    if (options.allowNameFallback === false && input.provider === "sleeper") {
      const reverseMappings = await runner.query<{
        id: string;
        display_name: string;
        mapping_count: string;
      }>(
        `SELECT p.id, p.display_name, COUNT(*) OVER () AS mapping_count
           FROM player_provider_ids mapping
           JOIN canonical_players p ON p.id = mapping.canonical_player_id
          WHERE mapping.provider = $1
            AND mapping.canonical_player_id = $2
            AND mapping.is_active = TRUE`,
        [input.provider, providerMapping.rows[0].id],
      );
      if (Number(reverseMappings.rows[0]?.mapping_count ?? 0) > 1) {
        const candidates = new Map(
          reverseMappings.rows.map((candidate) => [
            candidate.id,
            { canonicalPlayerId: candidate.id, displayName: candidate.display_name },
          ]),
        );
        return {
          status: "AMBIGUOUS",
          canonicalPlayerId: null,
          candidates: [...candidates.values()],
        };
      }
    }
    return {
      status: "RESOLVED",
      canonicalPlayerId: providerMapping.rows[0].id,
      matchedBy: "provider_id",
    };
  }
  if (!input.displayName || options.allowNameFallback === false) {
    return { status: "UNRESOLVED", canonicalPlayerId: null, candidates: [] };
  }
  const normalized = normalizeAlias(input.displayName);
  const candidates = await runner.query<{
    id: string;
    display_name: string;
  }>(
    `SELECT p.id, p.display_name
       FROM canonical_players p
      WHERE (
        lower(regexp_replace(p.display_name, '[^a-zA-Z0-9]+', ' ', 'g')) = $1
        OR EXISTS (
          SELECT 1
            FROM player_aliases a
           WHERE a.canonical_player_id = p.id
             AND a.normalized_alias = $1
             AND (a.provider = $4 OR a.provider IS NULL)
        )
      )
        AND ($2::text IS NULL OR p.position = $2)
        AND ($3::text IS NULL OR p.nfl_team = $3)
      ORDER BY p.id`,
    [
      normalized,
      input.position ?? null,
      input.nflTeam ?? null,
      input.provider,
    ],
  );
  if (candidates.rowCount === 1) {
    return {
      status: "RESOLVED",
      canonicalPlayerId: candidates.rows[0].id,
      matchedBy: "alias",
    };
  }
  if (candidates.rowCount === 0) {
    return { status: "UNRESOLVED", canonicalPlayerId: null, candidates: [] };
  }
  return {
    status: "AMBIGUOUS",
    canonicalPlayerId: null,
    candidates: candidates.rows.map((candidate) => ({
      canonicalPlayerId: candidate.id,
      displayName: candidate.display_name,
    })),
  };
}

export { normalizeAlias };