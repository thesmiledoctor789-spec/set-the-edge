import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pool } from "@workspace/db";
import type { QueryResult, QueryResultRow } from "pg";
import type { SleeperPlayer, SleeperPlayerCatalog } from "./sleeperIdentity";

const ESPN_TEAMS_URL =
  "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams";
const SUCCESS_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const ROSTER_CONCURRENCY = 6;
const DEFAULT_CACHE_PATH = join(tmpdir(), "draftiqu-espn-nfl-rosters.json");

type QueryRunner = {
  query<T extends QueryResultRow = QueryResultRow>(
    ...args: any[]
  ): Promise<QueryResult<T>>;
};

export interface EspnAthlete {
  id: string;
  aliases: readonly string[];
  position: string;
  team: string;
}

export interface EspnCatalog {
  source: string;
  fetchedAt: string;
  athletes: readonly EspnAthlete[];
  supplementedEspnIds?: readonly string[];
  formatVersion?: 2;
}

interface CanonicalIdentity {
  id: string;
  displayName: string;
  position: string | null;
  nflTeam: string | null;
  sleeperProviderIds: readonly string[];
  aliases?: readonly string[];
}

export interface EspnIdentityProposal {
  canonicalPlayerId: string;
  espnPlayerId: string;
  matchedBy: "sleeper_espn_id" | "exact_name_position_team";
}

export interface EspnIdentityPlan {
  considered: number;
  resolvedBySleeperLink: number;
  resolvedByStrictIdentity: number;
  ambiguousEspn: number;
  ambiguousCanonical: number;
  unmatched: number;
  proposals: EspnIdentityProposal[];
  unresolved: Array<{
    canonicalPlayerId: string;
    displayName: string;
    position: string | null;
    nflTeam: string | null;
    hasSleeperEspnId: boolean;
    reason:
      | "ambiguous_espn"
      | "ambiguous_canonical"
      | "non_nfl_team"
      | "missing_team"
      | "sleeper_espn_id_not_corroborated"
      | "no_exact_match";
    exactNameCandidates: Array<{
      espnPlayerId: string;
      aliases: readonly string[];
      position: string;
      team: string;
    }>;
  }>;
}

export interface EspnIdentityPopulationResult extends Omit<EspnIdentityPlan, "proposals"> {
  existingActive: number;
  existingInactive: number;
  conflicts: number;
  wouldInsert: number;
  inserted: number;
  dryRun: boolean;
}

type CacheEnvelope =
  | { status: "success"; fetchedAt: string; catalog: EspnCatalog }
  | { status: "failure"; fetchedAt: string; error: string };

let memoryCache: { expiresAt: number; value: EspnCatalog | Error } | null = null;
let fetchInFlight: Promise<EspnCatalog> | null = null;

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function normalizeEspnName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’‘ʻʼ`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+(?:jr|sr|ii|iii|iv)$/, "");
}

/** Explicit provider abbreviation equivalences only; this does not infer teams. */
export function normalizeEspnTeam(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const team = value.trim().toUpperCase();
  const aliases: Record<string, string> = {
    JAC: "JAX",
    WSH: "WAS",
    LAR: "LAR",
    LA: "LAR",
  };
  return aliases[team] ?? team;
}

function normalizePosition(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const position = value.trim().toUpperCase();
  if (position === "D/ST" || position === "DEF") return "DST";
  return position === "PK" ? "K" : position;
}

function validEspnId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d*$/.test(value);
}

const NFL_TEAMS = new Set([
  "ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE",
  "DAL", "DEN", "DET", "GB", "HOU", "IND", "JAX", "KC",
  "LAC", "LAR", "LV", "MIA", "MIN", "NE", "NO", "NYG",
  "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WAS",
]);

function joinedStructuredName(value: Record<string, unknown>): string | null {
  const firstName = text(value.firstName);
  const lastName = text(value.lastName);
  return firstName && lastName ? `${firstName} ${lastName}` : null;
}

function athleteKeys(athlete: EspnAthlete): string[] {
  const position = normalizePosition(athlete.position);
  const team = normalizeEspnTeam(athlete.team);
  if (!position || !team) return [];
  return [...new Set(athlete.aliases.map(normalizeEspnName).filter(Boolean))]
    .map((name) => `${name}\u0000${position}\u0000${team}`);
}

export function identityKey(
  name: string,
  position: string | null | undefined,
  team: string | null | undefined,
): string | null {
  const normalizedName = normalizeEspnName(name);
  const normalizedPosition = normalizePosition(position);
  const normalizedTeam = normalizeEspnTeam(team);
  return normalizedName && normalizedPosition && normalizedTeam
    ? `${normalizedName}\u0000${normalizedPosition}\u0000${normalizedTeam}`
    : null;
}

function sleeperEspnId(player: SleeperPlayer | undefined): string | null {
  const raw = player?.espn_id;
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) return String(raw);
  return validEspnId(raw) ? raw : null;
}

function namePositionKey(
  name: string,
  position: string | null | undefined,
): string | null {
  const normalizedName = normalizeEspnName(name);
  const normalizedPosition = normalizePosition(position);
  return normalizedName && normalizedPosition
    ? `${normalizedName}\u0000${normalizedPosition}`
    : null;
}

function sleeperNamePositionKey(player: SleeperPlayer | undefined): string | null {
  if (!player) return null;
  const fullName = text(player.full_name)
    ?? [text(player.first_name), text(player.last_name)].filter(Boolean).join(" ");
  return fullName ? namePositionKey(fullName, text(player.position)) : null;
}

/**
 * Plan links using only a corroborated provider ID or a normalized name plus
 * position and team. Name normalization is deliberately limited to
 * punctuation, whitespace, case, apostrophes, and generational suffixes. Any
 * duplicate on the ESPN side, or two canonicals claiming one athlete on the
 * canonical side, rejects every affected link.
 */
export function planEspnIdentityMappings(
  canonicals: readonly CanonicalIdentity[],
  catalog: EspnCatalog,
  sleeperCatalog: SleeperPlayerCatalog,
): EspnIdentityPlan {
  const eligibleCanonicals = canonicals.filter((canonical) => {
    const team = normalizeEspnTeam(canonical.nflTeam);
    const hasAuthoritativeLink = canonical.sleeperProviderIds.some((id) =>
      Boolean(sleeperEspnId(sleeperCatalog.get(id))),
    );
    return (team !== null && NFL_TEAMS.has(team)) || hasAuthoritativeLink;
  });
  const athletesById = new Map<string, EspnAthlete[]>();
  const athletesByKey = new Map<string, EspnAthlete[]>();
  const athletesByName = new Map<string, EspnAthlete[]>();
  for (const athlete of catalog.athletes) {
    if (!validEspnId(athlete.id)) continue;
    const byId = athletesById.get(athlete.id) ?? [];
    byId.push(athlete);
    athletesById.set(athlete.id, byId);
    for (const key of athleteKeys(athlete)) {
      const matches = athletesByKey.get(key) ?? [];
      matches.push(athlete);
      athletesByKey.set(key, matches);
    }
    for (const name of new Set(athlete.aliases.map(normalizeEspnName).filter(Boolean))) {
      const matches = athletesByName.get(name) ?? [];
      matches.push(athlete);
      athletesByName.set(name, matches);
    }
  }

  let ambiguousEspn = 0;
  let unmatched = 0;
  const tentative: EspnIdentityProposal[] = [];
  for (const canonical of eligibleCanonicals) {
    let proposal: EspnIdentityProposal | null = null;
    let sawAmbiguity = false;

    const corroboratedSleeperIds = new Set<string>();
    let sleeperCandidateAmbiguous = false;
    for (const sleeperId of canonical.sleeperProviderIds) {
      const sleeper = sleeperCatalog.get(sleeperId);
      const espnId = sleeperEspnId(sleeper);
      if (!espnId) continue;
      const athletes = athletesById.get(espnId) ?? [];
      const sourceKey = sleeperNamePositionKey(sleeper);
      if (
        athletes.length === 1
        && sourceKey
        && athletes[0].aliases.some(
          (name) => namePositionKey(name, athletes[0].position) === sourceKey,
        )
      ) {
        corroboratedSleeperIds.add(espnId);
      }
      if (athletes.length > 1) sleeperCandidateAmbiguous = true;
    }
    if (corroboratedSleeperIds.size === 1 && !sleeperCandidateAmbiguous) {
      proposal = {
        canonicalPlayerId: canonical.id,
        espnPlayerId: [...corroboratedSleeperIds][0],
        matchedBy: "sleeper_espn_id",
      };
    } else if (corroboratedSleeperIds.size > 1 || sleeperCandidateAmbiguous) {
      sawAmbiguity = true;
    }

    if (!proposal && !sawAmbiguity) {
      const canonicalNames = [canonical.displayName, ...(canonical.aliases ?? [])];
      const athletes = canonicalNames.flatMap((name) => {
        const key = identityKey(name, canonical.position, canonical.nflTeam);
        return key ? (athletesByKey.get(key) ?? []) : [];
      });
      const uniqueIds = new Map(athletes.map((athlete) => [athlete.id, athlete]));
      if (uniqueIds.size === 1) {
        proposal = {
          canonicalPlayerId: canonical.id,
          espnPlayerId: [...uniqueIds.keys()][0],
          matchedBy: "exact_name_position_team",
        };
      } else if (uniqueIds.size > 1) {
        sawAmbiguity = true;
      }
    }

    if (proposal) tentative.push(proposal);
    else if (sawAmbiguity) ambiguousEspn += 1;
    else unmatched += 1;
  }

  const claims = new Map<string, EspnIdentityProposal[]>();
  for (const proposal of tentative) {
    const current = claims.get(proposal.espnPlayerId) ?? [];
    current.push(proposal);
    claims.set(proposal.espnPlayerId, current);
  }
  const proposals = tentative.filter(
    (proposal) => claims.get(proposal.espnPlayerId)?.length === 1,
  );
  const ambiguousCanonical = tentative.length - proposals.length;
  const proposalCanonicalIds = new Set(proposals.map((proposal) => proposal.canonicalPlayerId));
  const tentativeCanonicalIds = new Set(tentative.map((proposal) => proposal.canonicalPlayerId));
  const unresolved = eligibleCanonicals
    .filter((canonical) => !proposalCanonicalIds.has(canonical.id))
    .map((canonical) => ({
      canonicalPlayerId: canonical.id,
      displayName: canonical.displayName,
      position: canonical.position,
      nflTeam: canonical.nflTeam,
      hasSleeperEspnId: canonical.sleeperProviderIds.some((id) =>
        Boolean(sleeperEspnId(sleeperCatalog.get(id))),
      ),
      reason: tentativeCanonicalIds.has(canonical.id)
        ? "ambiguous_canonical" as const
        : (() => {
            const key = identityKey(canonical.displayName, canonical.position, canonical.nflTeam);
            if (key && (athletesByKey.get(key) ?? []).length > 1) {
              return "ambiguous_espn" as const;
            }
            if (normalizeEspnTeam(canonical.nflTeam) === "TST") return "non_nfl_team" as const;
            if (!canonical.nflTeam) return "missing_team" as const;
            if (canonical.sleeperProviderIds.some((id) =>
              Boolean(sleeperEspnId(sleeperCatalog.get(id))),
            )) return "sleeper_espn_id_not_corroborated" as const;
            return "no_exact_match" as const;
          })(),
      exactNameCandidates: [
        ...new Map(
          [canonical.displayName, ...(canonical.aliases ?? [])]
            .flatMap((name) => athletesByName.get(normalizeEspnName(name)) ?? [])
            .map((athlete) => [athlete.id, athlete]),
        ).values(),
      ].map((athlete) => ({
        espnPlayerId: athlete.id,
        aliases: athlete.aliases,
        position: athlete.position,
        team: athlete.team,
      })),
    }));
  return {
    considered: eligibleCanonicals.length,
    resolvedBySleeperLink: proposals.filter((p) => p.matchedBy === "sleeper_espn_id").length,
    resolvedByStrictIdentity: proposals.filter(
      (p) => p.matchedBy === "exact_name_position_team",
    ).length,
    ambiguousEspn,
    ambiguousCanonical,
    unmatched,
    proposals,
    unresolved,
  };
}

export function parseEspnRosterAthletes(payload: unknown, team: string): EspnAthlete[] {
  const root = object(payload);
  if (!root || !Array.isArray(root.athletes)) throw new Error(`Invalid ESPN ${team} roster`);
  const result: EspnAthlete[] = [];
  for (const groupValue of root.athletes) {
    const group = object(groupValue);
    if (!group || !Array.isArray(group.items)) continue;
    for (const itemValue of group.items) {
      const item = object(itemValue);
      const position = object(item?.position);
      const id = text(item?.id);
      const aliases = [
        text(item?.fullName),
        text(item?.displayName),
        item ? joinedStructuredName(item) : null,
      ]
        .filter((value): value is string => Boolean(value));
      const abbreviation = text(position?.abbreviation);
      if (id && validEspnId(id) && aliases.length && abbreviation) {
        result.push({ id, aliases: [...new Set(aliases)], position: abbreviation, team });
      }
    }
  }
  return result;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { accept: "application/json", "user-agent": "DraftIQu ESPN identity importer" },
  });
  if (!response.ok) throw new Error(`ESPN request failed with HTTP ${response.status}`);
  return response.json();
}

async function fetchIndividualAthlete(id: string): Promise<unknown | null> {
  const response = await fetch(
    `https://site.api.espn.com/apis/common/v3/sports/football/nfl/athletes/${id}`,
    {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { accept: "application/json", "user-agent": "DraftIQu ESPN identity importer" },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`ESPN athlete ${id} request failed with HTTP ${response.status}`);
  }
  return response.json();
}

function parseIndividualAthlete(payload: unknown): EspnAthlete | null {
  const athlete = object(object(payload)?.athlete);
  const position = object(athlete?.position);
  const team = object(athlete?.team);
  const id = text(athlete?.id);
  const aliases = [
    text(athlete?.fullName),
    text(athlete?.displayName),
    athlete ? joinedStructuredName(athlete) : null,
  ]
    .filter((value): value is string => Boolean(value));
  const abbreviation = text(position?.abbreviation);
  const teamAbbreviation = normalizeEspnTeam(text(team?.abbreviation));
  return id && validEspnId(id) && aliases.length && abbreviation && teamAbbreviation
    ? { id, aliases: [...new Set(aliases)], position: abbreviation, team: teamAbbreviation }
    : null;
}

async function fetchFreshEspnCatalog(providerEspnIds: readonly string[]): Promise<EspnCatalog> {
  const teamsPayload = object(await fetchJson(ESPN_TEAMS_URL));
  const sports = teamsPayload && Array.isArray(teamsPayload.sports) ? teamsPayload.sports : [];
  const sport = object(sports[0]);
  const leagues = sport && Array.isArray(sport.leagues) ? sport.leagues : [];
  const league = object(leagues[0]);
  const teamEntries = league && Array.isArray(league.teams) ? league.teams : [];
  const teams = teamEntries
    .map((entry) => object(object(entry)?.team))
    .map((team) => text(team?.abbreviation))
    .filter((team): team is string => Boolean(team));
  if (teams.length < 32) throw new Error("ESPN returned an incomplete NFL team catalog");

  const athletes: EspnAthlete[] = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: ROSTER_CONCURRENCY }, async () => {
      while (cursor < teams.length) {
        const team = teams[cursor++];
        const payload = await fetchJson(
          `${ESPN_TEAMS_URL}/${encodeURIComponent(team.toLowerCase())}/roster`,
        );
        athletes.push(...parseEspnRosterAthletes(payload, normalizeEspnTeam(team) ?? team));
      }
    }),
  );
  const rosterIds = new Set(athletes.map((athlete) => athlete.id));
  const missingProviderIds = [...new Set(providerEspnIds)]
    .filter(validEspnId)
    .filter((id) => !rosterIds.has(id));
  let individualCursor = 0;
  await Promise.all(
    Array.from({ length: ROSTER_CONCURRENCY }, async () => {
      while (individualCursor < missingProviderIds.length) {
        const id = missingProviderIds[individualCursor++];
        const payload = await fetchIndividualAthlete(id);
        const athlete = payload ? parseIndividualAthlete(payload) : null;
        if (athlete && athlete.id === id) athletes.push(athlete);
      }
    }),
  );
  return {
    source: "ESPN site API NFL teams, team rosters, and authoritative Sleeper-linked athlete endpoints",
    fetchedAt: new Date().toISOString(),
    athletes,
    supplementedEspnIds: missingProviderIds,
    formatVersion: 2,
  };
}

async function readCache(path: string): Promise<EspnCatalog | Error | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as CacheEnvelope;
    const age = Date.now() - Date.parse(parsed.fetchedAt);
    if (parsed.status === "success" && age < SUCCESS_TTL_MS) return parsed.catalog;
    if (parsed.status === "failure" && age < FAILURE_TTL_MS) return new Error(parsed.error);
  } catch {
    // Missing, stale, and malformed caches are replaced by a provider fetch.
  }
  return null;
}

async function writeCache(path: string, envelope: CacheEnvelope): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(envelope), "utf8");
  await rename(temporary, path);
}

export async function fetchEspnNflCatalog(
  options: { cachePath?: string; providerEspnIds?: readonly string[] } = {},
): Promise<EspnCatalog> {
  const requestedIds = [...new Set(options.providerEspnIds ?? [])].filter(validEspnId);
  if (memoryCache && memoryCache.expiresAt > Date.now()) {
    if (memoryCache.value instanceof Error) throw memoryCache.value;
    if (memoryCache.value.formatVersion === 2 && requestedIds.every((id) =>
      memoryCache!.value instanceof Error
        ? false
        : memoryCache!.value.athletes.some((athlete) => athlete.id === id)
          || memoryCache!.value.supplementedEspnIds?.includes(id),
    )) return memoryCache.value;
  }
  if (fetchInFlight) return fetchInFlight;
  const cachePath = options.cachePath ?? process.env.ESPN_IDENTITY_CACHE_PATH ?? DEFAULT_CACHE_PATH;
  fetchInFlight = (async () => {
    const cached = await readCache(cachePath);
    if (
      cached
      && (
        cached instanceof Error
        || (cached.formatVersion === 2 && requestedIds.every((id) =>
          cached.athletes.some((athlete) => athlete.id === id)
            || cached.supplementedEspnIds?.includes(id),
        ))
      )
    ) {
      memoryCache = {
        expiresAt: Date.now() + (cached instanceof Error ? FAILURE_TTL_MS : SUCCESS_TTL_MS),
        value: cached,
      };
      if (cached instanceof Error) throw cached;
      return cached;
    }
    try {
      const catalog = await fetchFreshEspnCatalog(requestedIds);
      await writeCache(cachePath, {
        status: "success",
        fetchedAt: catalog.fetchedAt,
        catalog,
      });
      memoryCache = { expiresAt: Date.now() + SUCCESS_TTL_MS, value: catalog };
      return catalog;
    } catch (error) {
      const message = error instanceof Error ? error.message : "ESPN catalog fetch failed";
      await writeCache(cachePath, {
        status: "failure",
        fetchedAt: new Date().toISOString(),
        error: message,
      }).catch(() => undefined);
      const failure = new Error(message);
      memoryCache = { expiresAt: Date.now() + FAILURE_TTL_MS, value: failure };
      throw failure;
    }
  })().finally(() => {
    fetchInFlight = null;
  });
  return fetchInFlight;
}

function mappingId(canonicalPlayerId: string, espnPlayerId: string): string {
  return `espn_provider_${createHash("sha256")
    .update(`${canonicalPlayerId}\u0000${espnPlayerId}`)
    .digest("hex")
    .slice(0, 32)}`;
}

async function loadCanonicals(runner: QueryRunner): Promise<CanonicalIdentity[]> {
  const players = await runner.query<{
    id: string;
    display_name: string;
    position: string | null;
    nfl_team: string | null;
  }>(
    `SELECT id, display_name, position, nfl_team
       FROM canonical_players
      WHERE is_active = TRUE
       AND position IN ('QB', 'RB', 'WR', 'TE', 'K')
      ORDER BY id`,
  );
  const sleeper = await runner.query<{
    canonical_player_id: string;
    provider_player_id: string;
  }>(
    `SELECT canonical_player_id, provider_player_id
       FROM player_provider_ids
      WHERE provider = 'sleeper' AND is_active = TRUE
      ORDER BY canonical_player_id, provider_player_id`,
  );
  const aliases = await runner.query<{
    canonical_player_id: string;
    alias: string;
  }>(
    `SELECT canonical_player_id, alias
       FROM player_aliases
      WHERE provider IS NULL OR provider = 'espn'
      ORDER BY canonical_player_id, alias`,
  );
  const ids = new Map<string, string[]>();
  for (const row of sleeper.rows) {
    const values = ids.get(row.canonical_player_id) ?? [];
    values.push(row.provider_player_id);
    ids.set(row.canonical_player_id, values);
  }
  const controlledAliases = new Map<string, string[]>();
  for (const row of aliases.rows) {
    const values = controlledAliases.get(row.canonical_player_id) ?? [];
    values.push(row.alias);
    controlledAliases.set(row.canonical_player_id, values);
  }
  return players.rows.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    position: row.position,
    nflTeam: row.nfl_team,
    sleeperProviderIds: ids.get(row.id) ?? [],
    aliases: controlledAliases.get(row.id) ?? [],
  }));
}

async function populateWithRunner(
  runner: QueryRunner,
  catalog: EspnCatalog,
  sleeperCatalog: SleeperPlayerCatalog,
  apply: boolean,
  canonicalPlayerIds?: readonly string[],
): Promise<EspnIdentityPopulationResult> {
  const plan = planEspnIdentityMappings(await loadCanonicals(runner), catalog, sleeperCatalog);
  let existingActive = 0;
  let existingInactive = 0;
  let conflicts = 0;
  let wouldInsert = 0;
  let inserted = 0;

  for (const proposal of plan.proposals) {
    // Plan against the full canonical universe to reject competing claims, but
    // targeted manual additions may persist only their confirmed identities.
    if (canonicalPlayerIds && !canonicalPlayerIds.includes(proposal.canonicalPlayerId)) continue;
    const canonicalMappings = await runner.query<{
      provider_player_id: string;
      is_active: boolean;
    }>(
      `SELECT provider_player_id, is_active FROM player_provider_ids
        WHERE provider = 'espn' AND canonical_player_id = $1`,
      [proposal.canonicalPlayerId],
    );
    if (canonicalMappings.rowCount) {
      if (canonicalMappings.rows.some((row) => row.is_active)) existingActive += 1;
      else existingInactive += 1;
      continue;
    }
    const providerMapping = await runner.query<{ canonical_player_id: string }>(
      `SELECT canonical_player_id FROM player_provider_ids
        WHERE provider = 'espn' AND provider_player_id = $1`,
      [proposal.espnPlayerId],
    );
    if (providerMapping.rowCount) {
      conflicts += 1;
      continue;
    }
    wouldInsert += 1;
    if (apply) {
      const result = await runner.query(
        `INSERT INTO player_provider_ids
          (id, canonical_player_id, provider, provider_player_id, is_active)
         VALUES ($1, $2, 'espn', $3, TRUE)
         ON CONFLICT DO NOTHING`,
        [
          mappingId(proposal.canonicalPlayerId, proposal.espnPlayerId),
          proposal.canonicalPlayerId,
          proposal.espnPlayerId,
        ],
      );
      if ((result.rowCount ?? 0) === 1) inserted += 1;
      else conflicts += 1;
    }
  }
  return {
    considered: plan.considered,
    resolvedBySleeperLink: plan.resolvedBySleeperLink,
    resolvedByStrictIdentity: plan.resolvedByStrictIdentity,
    ambiguousEspn: plan.ambiguousEspn,
    ambiguousCanonical: plan.ambiguousCanonical,
    unmatched: plan.unmatched,
    existingActive,
    existingInactive,
    conflicts,
    wouldInsert,
    inserted,
    dryRun: !apply,
    unresolved: plan.unresolved,
  };
}

export async function populateEspnPlayerIdentities(
  catalog: EspnCatalog,
  sleeperCatalog: SleeperPlayerCatalog,
  options: { apply?: boolean; client?: QueryRunner; canonicalPlayerIds?: readonly string[] } = {},
): Promise<EspnIdentityPopulationResult> {
  const apply = options.apply === true;
  if (options.client) return populateWithRunner(options.client, catalog, sleeperCatalog, apply, options.canonicalPlayerIds);
  if (!apply) return populateWithRunner(pool, catalog, sleeperCatalog, false, options.canonicalPlayerIds);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('espn-player-identity-population'))",
    );
    const result = await populateWithRunner(client, catalog, sleeperCatalog, true, options.canonicalPlayerIds);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}