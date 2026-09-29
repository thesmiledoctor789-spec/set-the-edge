import { pool } from "@workspace/db";
import { identityKey } from "./espnIdentity";
import { VERIFIED_ESPN_HEADSHOTS } from "./verifiedEspnHeadshots";
import {
  HEADSHOT_PROVIDER_CONFIG,
  type HeadshotProvider,
  type HeadshotProviderConfig,
} from "./headshotConfig";

export interface TrustedHeadshotMapping {
  canonicalPlayerId: string;
  provider: string;
  providerPlayerId: string;
  mappingIsActive: boolean;
  canonicalIsActive: boolean;
}

export interface HeadshotIdentityRow {
  canonicalPlayerId: string;
  displayName: string;
  position: string | null;
  nflTeam: string | null;
  canonicalIsActive: boolean;
  provider: string | null;
  providerPlayerId: string | null;
  mappingIsActive: boolean | null;
}

export interface ResolvedHeadshot {
  canonicalPlayerId: string;
  url: string;
}

type ProviderConfiguration = Readonly<Record<HeadshotProvider, HeadshotProviderConfig>>;

const SUPPORTED_PROVIDERS = new Set<HeadshotProvider>(["espn", "nfl"]);
const NUMERIC_PROVIDER_ID = /^[1-9][0-9]{0,19}$/;

function isAllowedUrl(url: URL, config: HeadshotProviderConfig): boolean {
  return url.protocol === "https:"
    && url.hostname === config.allowedHost
    && url.port === ""
    && url.username === ""
    && url.password === "";
}

/** Provider adapter: public CDN construction is accepted only for an exact numeric ESPN ID. */
export function espnHeadshotUrl(
  providerPlayerId: string,
  config: HeadshotProviderConfig,
): string | null {
  if (!config.enabled || !NUMERIC_PROVIDER_ID.test(providerPlayerId)) return null;
  try {
    const configuredOrigin = new URL(`https://${config.allowedHost}`);
    if (
      configuredOrigin.protocol !== "https:"
      || configuredOrigin.hostname !== config.allowedHost
      || configuredOrigin.port
      || configuredOrigin.pathname !== "/"
      || configuredOrigin.username
      || configuredOrigin.password
    ) return null;
    const url = new URL(
      `/combiner/i?img=/i/headshots/nfl/players/full/${providerPlayerId}.png`,
      configuredOrigin,
    );
    return isAllowedUrl(url, config) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * No NFL URL is synthesized from an NFL identifier. The current identity table
 * has no trusted NFL asset metadata, so this adapter deliberately fails closed.
 */
export function nflHeadshotUrl(
  _providerPlayerId: string,
  _config: HeadshotProviderConfig,
): null {
  return null;
}

function providerUrl(
  provider: HeadshotProvider,
  providerPlayerId: string,
  config: ProviderConfiguration,
): string | null {
  if (!config[provider].enabled) return null;
  return provider === "espn"
    ? espnHeadshotUrl(providerPlayerId, config.espn)
    : nflHeadshotUrl(providerPlayerId, config.nfl);
}

/**
 * Pure canonical resolver over one trusted mapping batch. It never mutates the
 * input and rejects either side of a non-unique provider identity.
 */
export function resolvePlayerHeadshots(
  mappings: readonly TrustedHeadshotMapping[],
  config: ProviderConfiguration = HEADSHOT_PROVIDER_CONFIG,
): ResolvedHeadshot[] {
  const uniqueRows = new Map<string, TrustedHeadshotMapping>();
  for (const mapping of mappings) {
    if (!mapping.mappingIsActive || !mapping.canonicalIsActive) continue;
    if (!mapping.canonicalPlayerId || !mapping.providerPlayerId) continue;
    if (!SUPPORTED_PROVIDERS.has(mapping.provider as HeadshotProvider)) continue;
    const provider = mapping.provider as HeadshotProvider;
    if (!config[provider].enabled) continue;
    const key = `${provider}\0${mapping.providerPlayerId}\0${mapping.canonicalPlayerId}`;
    if (!uniqueRows.has(key)) uniqueRows.set(key, mapping);
  }

  const rows = [...uniqueRows.values()];
  const providerIdentityOwners = new Map<string, Set<string>>();
  const canonicalProviderIds = new Map<string, Set<string>>();
  for (const row of rows) {
    const identityKey = `${row.provider}\0${row.providerPlayerId}`;
    const canonicalProviderKey = `${row.canonicalPlayerId}\0${row.provider}`;
    const owners = providerIdentityOwners.get(identityKey) ?? new Set<string>();
    owners.add(row.canonicalPlayerId);
    providerIdentityOwners.set(identityKey, owners);
    const ids = canonicalProviderIds.get(canonicalProviderKey) ?? new Set<string>();
    ids.add(row.providerPlayerId);
    canonicalProviderIds.set(canonicalProviderKey, ids);
  }

  const rowsByCanonical = new Map<string, TrustedHeadshotMapping[]>();
  for (const row of rows) {
    const identityKey = `${row.provider}\0${row.providerPlayerId}`;
    const canonicalProviderKey = `${row.canonicalPlayerId}\0${row.provider}`;
    if (providerIdentityOwners.get(identityKey)?.size !== 1) continue;
    if (canonicalProviderIds.get(canonicalProviderKey)?.size !== 1) continue;
    const candidates = rowsByCanonical.get(row.canonicalPlayerId) ?? [];
    candidates.push(row);
    rowsByCanonical.set(row.canonicalPlayerId, candidates);
  }

  const results: ResolvedHeadshot[] = [];
  for (const [canonicalPlayerId, candidates] of rowsByCanonical) {
    candidates.sort((a, b) => (a.provider === "espn" ? -1 : b.provider === "espn" ? 1 : 0));
    for (const candidate of candidates) {
      const url = providerUrl(
        candidate.provider as HeadshotProvider,
        candidate.providerPlayerId,
        config,
      );
      if (url) {
        results.push({ canonicalPlayerId, url });
        break;
      }
    }
  }
  return results.sort((a, b) => a.canonicalPlayerId.localeCompare(b.canonicalPlayerId));
}

/**
 * Match the vetted snapshot to CURRENT canonical identities, never to dev IDs.
 * Persisted ESPN rows (even inactive ones) reserve both sides before fallback
 * matching. Duplicates on either side of the strict identity key fail closed.
 */
export function resolveEspnIdentitiesWithCatalog(
  rows: readonly HeadshotIdentityRow[],
  catalog: Readonly<Record<string, string>> = VERIFIED_ESPN_HEADSHOTS,
): TrustedHeadshotMapping[] {
  const occupiedCanonicals = new Set<string>();
  const occupiedEspnIds = new Set<string>();
  const mappings: TrustedHeadshotMapping[] = [];
  const canonicalByKey = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.provider === "espn") {
      occupiedCanonicals.add(row.canonicalPlayerId);
      if (row.providerPlayerId) occupiedEspnIds.add(row.providerPlayerId);
    }
    if (row.provider && row.providerPlayerId) {
      mappings.push({
        canonicalPlayerId: row.canonicalPlayerId,
        provider: row.provider,
        providerPlayerId: row.providerPlayerId,
        mappingIsActive: row.mappingIsActive === true,
        canonicalIsActive: row.canonicalIsActive,
      });
    }
    const key = identityKey(row.displayName, row.position, row.nflTeam);
    if (key) {
      const owners = canonicalByKey.get(key) ?? new Set<string>();
      owners.add(row.canonicalPlayerId);
      canonicalByKey.set(key, owners);
    }
  }

  const catalogByKey = new Map<string, Set<string>>();
  const keysByEspnId = new Map<string, Set<string>>();
  for (const [position, entries] of Object.entries(catalog)) {
    for (const entry of entries.split(";")) {
      const [name, team, id, extra] = entry.split("|");
      if (extra !== undefined || !id || !NUMERIC_PROVIDER_ID.test(id)) continue;
      const key = identityKey(name, position, team);
      if (!key) continue;
      const ids = catalogByKey.get(key) ?? new Set<string>();
      ids.add(id);
      catalogByKey.set(key, ids);
      const keys = keysByEspnId.get(id) ?? new Set<string>();
      keys.add(key);
      keysByEspnId.set(id, keys);
    }
  }
  // Also disallow a canonical from borrowing an ID with competing claims
  // through a different name/position/team in the current canonical catalog.
  for (const row of rows) {
    if (!row.canonicalIsActive || occupiedCanonicals.has(row.canonicalPlayerId)) continue;
    const key = identityKey(row.displayName, row.position, row.nflTeam);
    if (!key || canonicalByKey.get(key)?.size !== 1) continue;
    const ids = catalogByKey.get(key);
    if (ids?.size !== 1) continue;
    const id = [...ids][0];
    if (occupiedEspnIds.has(id) || keysByEspnId.get(id)?.size !== 1) continue;
    mappings.push({
      canonicalPlayerId: row.canonicalPlayerId,
      provider: "espn",
      providerPlayerId: id,
      canonicalIsActive: true,
      mappingIsActive: true,
    });
  }
  // Return only unambiguous ESPN identities; NFL mappings are not ESPN IDs.
  // The same identity resolution is used for photos and statistics.
  const active = mappings.filter((row) =>
    row.provider === "espn" && row.mappingIsActive && row.canonicalIsActive
    && NUMERIC_PROVIDER_ID.test(row.providerPlayerId));
  const byCanonical = new Map<string, Set<string>>();
  const byId = new Map<string, Set<string>>();
  for (const row of active) {
    const ids = byCanonical.get(row.canonicalPlayerId) ?? new Set<string>();
    ids.add(row.providerPlayerId);
    byCanonical.set(row.canonicalPlayerId, ids);
    const owners = byId.get(row.providerPlayerId) ?? new Set<string>();
    owners.add(row.canonicalPlayerId);
    byId.set(row.providerPlayerId, owners);
  }
  return active.filter((row) =>
    byCanonical.get(row.canonicalPlayerId)?.size === 1
    && byId.get(row.providerPlayerId)?.size === 1);
}

export function resolveHeadshotsWithCatalog(
  rows: readonly HeadshotIdentityRow[],
  catalog: Readonly<Record<string, string>> = VERIFIED_ESPN_HEADSHOTS,
): ResolvedHeadshot[] {
  return resolvePlayerHeadshots([
    ...resolveEspnIdentitiesWithCatalog(rows, catalog),
    ...rows.filter((row) => row.provider === "nfl" && row.providerPlayerId).map((row) => ({
      canonicalPlayerId: row.canonicalPlayerId,
      provider: "nfl",
      providerPlayerId: row.providerPlayerId!,
      mappingIsActive: row.mappingIsActive === true,
      canonicalIsActive: row.canonicalIsActive,
    })),
  ]);
}

export interface HeadshotQueryClient {
  query<T>(config: {
    text: string;
    query_timeout: number;
  }): Promise<{ rows: T[] }>;
}

/** One bounded database read; no external request occurs on the API request path. */
export async function getPlayerHeadshotIdentityRows(
  client: HeadshotQueryClient = pool as unknown as HeadshotQueryClient,
): Promise<HeadshotIdentityRow[]> {
  const result = await client.query<HeadshotIdentityRow>({
    text: `SELECT c.id AS "canonicalPlayerId",
                   c.display_name AS "displayName",
                   c.position,
                   c.nfl_team AS "nflTeam",
                   c.is_active AS "canonicalIsActive",
                   p.provider,
                   p.provider_player_id AS "providerPlayerId",
                   p.is_active AS "mappingIsActive"
              FROM canonical_players c
              LEFT JOIN player_provider_ids p ON p.canonical_player_id = c.id
                   AND p.provider IN ('espn', 'nfl')
             WHERE c.position IN ('QB', 'RB', 'WR', 'TE', 'K')
                OR p.provider IS NOT NULL`,
    query_timeout: 1500,
  });
  return result.rows;
}

export async function getPlayerHeadshots(
  client: HeadshotQueryClient = pool as unknown as HeadshotQueryClient,
): Promise<{ headshots: ResolvedHeadshot[] }> {
  return { headshots: resolveHeadshotsWithCatalog(await getPlayerHeadshotIdentityRows(client)) };
}
