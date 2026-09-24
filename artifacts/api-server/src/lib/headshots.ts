import { pool } from "@workspace/db";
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

export interface HeadshotQueryClient {
  query<T>(config: {
    text: string;
    query_timeout: number;
  }): Promise<{ rows: T[] }>;
}

/** One bounded database read; no external request occurs on the API request path. */
export async function getPlayerHeadshots(
  client: HeadshotQueryClient = pool as unknown as HeadshotQueryClient,
): Promise<{ headshots: ResolvedHeadshot[] }> {
  const result = await client.query<TrustedHeadshotMapping>({
    text: `SELECT p.canonical_player_id AS "canonicalPlayerId",
                  p.provider,
                  p.provider_player_id AS "providerPlayerId",
                  p.is_active AS "mappingIsActive",
                  c.is_active AS "canonicalIsActive"
             FROM player_provider_ids p
             INNER JOIN canonical_players c ON c.id = p.canonical_player_id
            WHERE p.provider IN ('espn', 'nfl')
              AND p.is_active = true
              AND c.is_active = true`,
    query_timeout: 1500,
  });
  return { headshots: resolvePlayerHeadshots(result.rows) };
}
