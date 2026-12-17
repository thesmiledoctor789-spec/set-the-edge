import { createHash } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { pool } from "@workspace/db";
import { buildSleeperFacts } from "./leagueProviderNormalization";
import { LeagueDomainError } from "./leagueErrors";
import { getLeagueSyncState } from "./leagueSync";

export type LeagueProvider = "sleeper" | "local";
export type ImportStatus = "IMPORTED" | "SYNCED";
export { LeagueDomainError } from "./leagueErrors";
export type JsonObject = Record<string, unknown>;

export interface ImportInput {
  provider: LeagueProvider;
  providerLeagueId?: string;
  season?: string;
  idempotencyKey: string;
  selectedTeamKey?: string;
  snapshot?: JsonObject;
}

export interface SettingsFacts {
  scoringFormat: string;
  pprValue: number | null;
  teamCount: number;
  qbSlots: number;
  rbSlots: number;
  wrSlots: number;
  teSlots: number;
  flexSlots: number;
  superflex: boolean;
  kSlots: number;
  defSlots: number;
  benchSpots: number;
  values: JsonObject;
}

export interface TeamFacts {
  teamKey: string;
  providerTeamId: string | null;
  name: string;
  managerName: string | null;
  /** The team's photo in this league, when the provider has one. */
  avatarUrl?: string | null;
}

export interface LeagueFacts {
  provider: LeagueProvider;
  providerLeagueId: string;
  season: string;
  name: string;
  settings: SettingsFacts;
  teams: TeamFacts[];
  localIdentityNamespace: string | null;
}

interface ExistingImport {
  league_id: string;
  provider: LeagueProvider;
  provider_league_id: string;
  season: string;
  request_fingerprint: string | null;
  raw_snapshot: JsonObject | null;
}

type LeagueRow = QueryResultRow & {
  id: string;
  provider: LeagueProvider;
  provider_league_id: string;
  season: string;
  name: string;
  status: ImportStatus;
  last_successful_import_at: Date | string | null;
};

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new LeagueDomainError(`"${field}" must be a non-empty string`, 422, "INVALID_FIELD", {
      field,
    });
  }
  return value;
}

function requiredInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new LeagueDomainError(
      `"${field}" must be an integer; values are never coerced`,
      422,
      "INVALID_EXACT_VALUE",
      { field },
    );
  }
  return value;
}

function requiredNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new LeagueDomainError(
      `"${field}" must be a finite number; values are never coerced`,
      422,
      "INVALID_EXACT_VALUE",
      { field },
    );
  }
  return value;
}

function requiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new LeagueDomainError(`"${field}" must be a boolean`, 422, "INVALID_FIELD", {
      field,
    });
  }
  return value;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isObject(value)) return value;
  return Object.keys(value)
    .sort()
    .reduce<JsonObject>((result, key) => {
      result[key] = canonicalize(value[key]);
      return result;
    }, {});
}

function requestFingerprint(input: ImportInput): string {
  return digest(JSON.stringify(canonicalize(input)));
}

function valueFingerprint(value: unknown): string {
  return digest(JSON.stringify(canonicalize(value)));
}

function linkedSleeperInput(input: ImportInput): ImportInput | null {
  if (input.provider !== "local" || !isObject(input.snapshot)) return null;
  const link = input.snapshot.link;
  if (!isObject(link) || link.provider === undefined) return null;
  if (link.provider === "sleeper") {
    if (typeof link.leagueId !== "string" || link.leagueId.trim().length === 0) {
      throw new LeagueDomainError(
        "A linked Sleeper league must include its native league id",
        422,
        "INVALID_PROVIDER_LINK",
      );
    }
    return {
      ...input,
      provider: "sleeper",
      providerLeagueId: link.leagueId,
    };
  }
  if (link.provider !== "espn") {
    throw new LeagueDomainError(
      `Unsupported live league link provider "${String(link.provider)}"`,
      422,
      "UNSUPPORTED_PROVIDER_LINK",
    );
  }
  // ESPN is not implemented as a live server provider in this phase. Keep
  // that SavedLeague explicitly private/local rather than pretending it is
  // an authoritative provider import.
  return null;
}

function authoritativeImportProvider(input: ImportInput): LeagueProvider {
  return linkedSleeperInput(input) ? "sleeper" : input.provider;
}

function assertIdempotencyCompatible(
  existing: ExistingImport,
  input: ImportInput,
): void {
  if (
    existing.provider !== authoritativeImportProvider(input) ||
    (input.providerLeagueId !== undefined &&
      existing.provider_league_id !== input.providerLeagueId) ||
    (input.season !== undefined && existing.season !== input.season) ||
    (existing.request_fingerprint !== null &&
      existing.request_fingerprint !== requestFingerprint(input)) ||
    (existing.request_fingerprint === null &&
      existing.raw_snapshot !== null &&
      valueFingerprint(existing.raw_snapshot) !==
        valueFingerprint(input.snapshot ?? null))
  ) {
    throw new LeagueDomainError(
      "idempotencyKey was already used for a different import request",
      409,
      "IDEMPOTENCY_KEY_CONFLICT",
    );
  }
}

function leagueIdFor(facts: LeagueFacts): string {
  return `lg_${digest(
    `${facts.provider}\u0000${facts.providerLeagueId}\u0000${facts.season}`,
  ).slice(0, 32)}`;
}

function teamIdFor(leagueId: string, teamKey: string): string {
  return `${leagueId}_tm_${digest(teamKey).slice(0, 20)}`;
}

function settingsIdFor(leagueId: string): string {
  return `${leagueId}_settings_1`;
}

function importIdFor(userId: string, key: string): string {
  return `imp_${digest(`${userId}\u0000${key}`).slice(0, 32)}`;
}

function namespaceFor(userId: string, key: string): string {
  return `session_${digest(`${userId}\u0000${key}`).slice(0, 32)}`;
}

function settingsResponse(
  row: QueryResultRow & Record<string, unknown>,
  source: LeagueProvider,
) {
  const pprRaw = row.ppr_value;
  const pprValue =
    pprRaw === null || pprRaw === undefined
      ? null
      : Number(pprRaw);
  return {
    id: String(row.id),
    revision: Number(row.revision),
    scoringFormat: String(row.scoring_format),
    pprValue: Number.isFinite(pprValue) ? pprValue : null,
    teamCount: Number(row.team_count),
    qbSlots: Number(row.qb_slots),
    rbSlots: Number(row.rb_slots),
    wrSlots: Number(row.wr_slots),
    teSlots: Number(row.te_slots),
    flexSlots: Number(row.flex_slots),
    superflex: Boolean(row.superflex),
    kSlots: Number(row.k_slots),
    defSlots: Number(row.def_slots),
    benchSpots: Number(row.bench_spots),
    values: isObject(row.values) ? row.values : {},
    source,
  };
}

export function leagueTeamDisplayName(name: unknown, manager: unknown, providerTeamId?: unknown): string {
  const saved = typeof name === "string" ? name.trim() : "";
  const owner = typeof manager === "string" ? manager.trim() : "";
  if (saved && !/^Roster \d+$/i.test(saved)) return saved;
  return owner || saved || (providerTeamId ? `Roster ${providerTeamId}` : "Unknown team");
}

export function teamResponse(
  row: QueryResultRow & Record<string, unknown>,
  selectedTeamId: string | null,
) {
  return {
    id: String(row.id),
    providerTeamId:
      typeof row.provider_team_id === "string" ? row.provider_team_id : null,
    teamKey: String(row.team_key),
    name: leagueTeamDisplayName(row.name, row.manager_name, row.provider_team_id),
    managerName:
      typeof row.manager_name === "string" ? row.manager_name : null,
    source: row.source === "sleeper" ? "sleeper" : "local",
    isSelected: selectedTeamId === String(row.id),
    ownershipVerified: false,
  };
}

function localLeagueObject(snapshot: JsonObject): JsonObject {
  return isObject(snapshot.league) ? snapshot.league : snapshot;
}

function buildLocalFacts(
  input: ImportInput,
  localIdentityNamespace: string,
): LeagueFacts {
  if (!input.snapshot) {
    throw new LeagueDomainError(
      "A complete local snapshot is required",
      422,
      "LOCAL_SNAPSHOT_REQUIRED",
    );
  }
  const league = localLeagueObject(input.snapshot);
  const name = requiredString(league.name, "league.name");
  const season = requiredString(
    league.season ?? input.season,
    "league.season",
  );
  const teamCount = requiredInteger(league.size ?? league.teamCount, "league.size");
  if (teamCount < 1) {
    throw new LeagueDomainError(
      "Team count must be greater than zero and is never coerced",
      422,
      "INVALID_EXACT_VALUE",
    );
  }
  const scoringFormat = requiredString(league.scoring, "league.scoring");
  if (!["Standard", "Half PPR", "Full PPR"].includes(scoringFormat)) {
    throw new LeagueDomainError(
      `Unsupported scoring format "${scoringFormat}"`,
      422,
      "UNSUPPORTED_SCORING_FORMAT",
    );
  }
  const field = (name: string, fallback?: number) =>
    league[name] === undefined && fallback !== undefined
      ? fallback
      : requiredInteger(league[name], `league.${name}`);
  const settings: SettingsFacts = {
    scoringFormat,
    pprValue:
      league.receptionPoints === undefined
        ? scoringFormat === "Standard"
          ? 0
          : scoringFormat === "Half PPR"
            ? 0.5
            : 1
        : requiredNumber(league.receptionPoints, "league.receptionPoints"),
    teamCount,
    qbSlots: field("qbSlots"),
    rbSlots: field("rbSlots"),
    wrSlots: field("wrSlots"),
    teSlots: field("teSlots"),
    flexSlots: field("flexSlots"),
    superflex: requiredBoolean(league.superflex, "league.superflex"),
    kSlots: field("kSlots", 0),
    defSlots: field("defSlots", 0),
    benchSpots: field("benchSpots"),
    values: league,
  };
  const imported = isObject(input.snapshot.imported)
    ? input.snapshot.imported
    : {};
  const draftSetup = isObject(input.snapshot.draftSetup)
    ? input.snapshot.draftSetup
    : {};
  const names = Array.isArray(imported.teamNames)
    ? imported.teamNames
    : Array.isArray(draftSetup.teamNames)
      ? draftSetup.teamNames
      : [];
  const managers = Array.isArray(imported.managerNames)
    ? imported.managerNames
    : [];
  const teams: TeamFacts[] = names.flatMap((teamName, index) => {
    if (typeof teamName !== "string" || teamName.trim().length === 0) return [];
    const managerName =
      typeof managers[index] === "string" ? managers[index] : null;
    const teamKey = `local:${index + 1}`;
    return [{ teamKey, providerTeamId: null, name: teamName, managerName }];
  });
  return {
    provider: "local",
    providerLeagueId: `local:${localIdentityNamespace}`,
    season,
    name,
    settings,
    teams: teams.map((team) => ({
      ...team,
      teamKey: `${localIdentityNamespace}:${team.teamKey}`,
    })),
    localIdentityNamespace,
  };
}

async function buildFacts(input: ImportInput, userId: string): Promise<LeagueFacts> {
  if (input.provider === "sleeper") return buildSleeperFacts(input);
  const linked = linkedSleeperInput(input);
  if (linked) return buildSleeperFacts(linked);
  // A local identity is stable across retries. Prefer the SavedLeague id;
  // older snapshots without one use a deterministic content digest. Neither
  // value can cross the authenticated user's namespace.
  const snapshotId =
    isObject(input.snapshot) && typeof input.snapshot.id === "string"
      ? input.snapshot.id
      : digest(JSON.stringify(input.snapshot ?? {}));
  return buildLocalFacts(input, namespaceFor(userId, snapshotId));
}

function settingsForPreview(facts: LeagueFacts) {
  const leagueId = leagueIdFor(facts);
  return {
    id: settingsIdFor(leagueId),
    revision: 1,
    ...facts.settings,
    source: facts.provider,
  };
}

function teamsForPreview(facts: LeagueFacts) {
  const leagueId = leagueIdFor(facts);
  return facts.teams.map((team) => ({
    id: teamIdFor(leagueId, team.teamKey),
    providerTeamId: team.providerTeamId,
    teamKey: team.teamKey,
    name: team.name,
    managerName: team.managerName,
    source: facts.provider,
    isSelected: false,
    ownershipVerified: false,
  }));
}

export async function previewLeagueImport(
  userId: string,
  input: ImportInput,
) {
  const facts = await buildFacts(input, userId);
  const linkedProvider =
    input.provider === "local" && isObject(input.snapshot?.link)
      ? input.snapshot.link.provider
      : null;
  return {
    provider: facts.provider,
    providerLeagueId: facts.providerLeagueId,
    name: facts.name,
    season: facts.season,
    teamCount: facts.settings.teamCount,
    settings: settingsForPreview(facts),
    teams: teamsForPreview(facts),
    status: "PREVIEW" as const,
    warnings:
      facts.provider === "sleeper"
        ? [
            "Sleeper league/team facts are public provider data; selecting a team does not verify ownership.",
            "This foundation imports metadata only; it is not a full season synchronization.",
          ]
        : [
            "This local snapshot is private to your account and uses a session-namespaced identity.",
            "Local imports are not provider-synchronized.",
            ...(linkedProvider === "espn"
              ? [
                  "This ESPN-linked snapshot remains private local configuration; live ESPN synchronization is not supported.",
                ]
              : []),
          ],
  };
}

async function ensureUser(client: PoolClient, userId: string): Promise<void> {
  await client.query(
    `INSERT INTO users (clerk_user_id) VALUES ($1) ON CONFLICT (clerk_user_id) DO NOTHING`,
    [userId],
  );
}

export async function authorizeLeague(
  client: PoolClient,
  userId: string,
  leagueId: string,
): Promise<void> {
  const league = await client.query<{ id: string }>(
    `SELECT id FROM leagues WHERE id = $1`,
    [leagueId],
  );
  if (league.rowCount === 0) {
    throw new LeagueDomainError("League not found", 404, "LEAGUE_NOT_FOUND");
  }
  const access = await client.query(
    `SELECT 1 FROM user_leagues WHERE clerk_user_id = $1 AND league_id = $2`,
    [userId, leagueId],
  );
  if (access.rowCount === 0) {
    throw new LeagueDomainError(
      "You do not have access to this league",
      403,
      "LEAGUE_ACCESS_DENIED",
    );
  }
}

export async function loadLeagueDetail(
  client: PoolClient,
  userId: string,
  leagueId: string,
) {
  await authorizeLeague(client, userId, leagueId);
  const leagueResult = await client.query<LeagueRow>(
    `SELECT id, provider, provider_league_id, season, name, status, last_successful_import_at
       FROM leagues WHERE id = $1`,
    [leagueId],
  );
  const league = leagueResult.rows[0];
  const settingsResult = await client.query(
    `SELECT id, revision, scoring_format, ppr_value, team_count, qb_slots,
            rb_slots, wr_slots, te_slots, flex_slots, superflex, k_slots,
            def_slots, bench_spots, values
       FROM league_settings_versions
      WHERE league_id = $1
      ORDER BY revision DESC
      LIMIT 1`,
    [leagueId],
  );
  if (!league || settingsResult.rowCount === 0) {
    throw new LeagueDomainError(
      "League settings are unavailable",
      404,
      "LEAGUE_SETTINGS_NOT_FOUND",
    );
  }
  const accessResult = await client.query(
    `SELECT role, selected_team_id, ownership_verified
       FROM user_leagues
      WHERE clerk_user_id = $1 AND league_id = $2`,
    [userId, leagueId],
  );
  const access = accessResult.rows[0];
  const teamsResult = await client.query(
    `SELECT id, provider_team_id, team_key, name, manager_name, source
       FROM league_teams WHERE league_id = $1 ORDER BY team_key`,
    [leagueId],
  );
  const selectedTeamId =
    typeof access?.selected_team_id === "string" ? access.selected_team_id : null;
  const selectedRow = teamsResult.rows.find(
    (row) => String(row.id) === selectedTeamId,
  );
  return {
    id: league.id,
    name: league.name,
    provider: league.provider,
    providerLeagueId: league.provider_league_id,
    season: league.season,
    status: league.status,
    teamCount: Number(settingsResult.rows[0].team_count),
    settings: settingsResponse(settingsResult.rows[0], league.provider),
    access: {
      role: access.role === "member" ? "member" : "owner",
      selectedTeamId,
      selectedTeam: selectedRow
        ? teamResponse(selectedRow, selectedTeamId)
        : null,
      ownershipVerified: false,
    },
    lastSuccessfulImport: league.last_successful_import_at
      ? new Date(league.last_successful_import_at).toISOString()
      : null,
    ...(league.provider === "sleeper"
      ? { sync: await getLeagueSyncState(client, leagueId) }
      : {}),
  };
}

export async function listLeagues(userId: string) {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT l.id, l.name, l.provider, l.provider_league_id, l.season,
              l.status, l.last_successful_import_at,
              s.scoring_format, s.ppr_value, s.team_count,
              ul.selected_team_id,
              t.id AS selected_id, t.provider_team_id AS selected_provider_team_id,
              t.team_key AS selected_team_key, t.name AS selected_name,
              t.manager_name AS selected_manager_name, t.source AS selected_source
         FROM user_leagues ul
         JOIN leagues l ON l.id = ul.league_id
         LEFT JOIN LATERAL (
           SELECT * FROM league_settings_versions
            WHERE league_id = l.id
            ORDER BY revision DESC LIMIT 1
         ) s ON TRUE
         LEFT JOIN league_teams t ON t.id = ul.selected_team_id
        WHERE ul.clerk_user_id = $1
        ORDER BY l.updated_at DESC, l.id`,
      [userId],
    );
    return {
      leagues: await Promise.all(
        result.rows.map(async (row) => ({
          id: row.id,
          name: row.name,
          provider: row.provider,
          providerLeagueId: row.provider_league_id,
          season: row.season,
          teamCount: Number(row.team_count),
          scoringFormat: row.scoring_format,
          pprValue: row.ppr_value === null ? null : Number(row.ppr_value),
          selectedTeam:
            row.selected_id === null || row.selected_id === undefined
              ? null
              : teamResponse(
                  {
                    id: row.selected_id,
                    provider_team_id: row.selected_provider_team_id,
                    team_key: row.selected_team_key,
                    name: row.selected_name,
                    manager_name: row.selected_manager_name,
                    source: row.selected_source,
                  },
                  String(row.selected_id),
                ),
          syncStatus: row.status,
          lastSuccessfulImport: row.last_successful_import_at
            ? new Date(row.last_successful_import_at).toISOString()
            : null,
          ...(row.provider === "sleeper"
            ? { sync: await getLeagueSyncState(client, row.id) }
            : {}),
        })),
      ),
    };
  } finally {
    client.release();
  }
}

export async function getLeague(
  userId: string,
  leagueId: string,
) {
  const client = await pool.connect();
  try {
    return await loadLeagueDetail(client, userId, leagueId);
  } finally {
    client.release();
  }
}

export async function listLeagueTeams(userId: string, leagueId: string) {
  const client = await pool.connect();
  try {
    await authorizeLeague(client, userId, leagueId);
    const accessResult = await client.query(
      `SELECT selected_team_id FROM user_leagues
        WHERE clerk_user_id = $1 AND league_id = $2`,
      [userId, leagueId],
    );
    const selectedTeamId = accessResult.rows[0]?.selected_team_id ?? null;
    const result = await client.query(
      `SELECT id, provider_team_id, team_key, name, manager_name, source
         FROM league_teams WHERE league_id = $1 ORDER BY team_key`,
      [leagueId],
    );
    return { teams: result.rows.map((row) => teamResponse(row, selectedTeamId)) };
  } finally {
    client.release();
  }
}

export async function getLeagueSettings(userId: string, leagueId: string) {
  const client = await pool.connect();
  try {
    await authorizeLeague(client, userId, leagueId);
    const result = await client.query(
      `SELECT l.provider, s.id, s.revision, s.scoring_format, s.ppr_value,
              s.team_count, s.qb_slots, s.rb_slots, s.wr_slots, s.te_slots,
              s.flex_slots, s.superflex, s.k_slots, s.def_slots, s.bench_spots,
              s.values
         FROM leagues l
         JOIN league_settings_versions s ON s.league_id = l.id
        WHERE l.id = $1
        ORDER BY s.revision DESC LIMIT 1`,
      [leagueId],
    );
    if (result.rowCount === 0) {
      throw new LeagueDomainError("League settings not found", 404, "LEAGUE_SETTINGS_NOT_FOUND");
    }
    return settingsResponse(result.rows[0], result.rows[0].provider);
  } finally {
    client.release();
  }
}

async function loadLeagueAccess(
  client: PoolClient,
  userId: string,
  leagueId: string,
) {
  await authorizeLeague(client, userId, leagueId);
  const result = await client.query(
    `SELECT ul.role, ul.selected_team_id,
            t.id, t.provider_team_id, t.team_key, t.name, t.manager_name, t.source
       FROM user_leagues ul
       LEFT JOIN league_teams t ON t.id = ul.selected_team_id
      WHERE ul.clerk_user_id = $1 AND ul.league_id = $2`,
    [userId, leagueId],
  );
  const row = result.rows[0];
  const selectedTeamId = row.selected_team_id ?? null;
  return {
    role: row.role === "member" ? "member" : "owner",
    selectedTeamId,
    selectedTeam:
      row.id === null || row.id === undefined
        ? null
        : teamResponse(row, selectedTeamId),
    ownershipVerified: false,
  };
}

export async function getLeagueAccess(userId: string, leagueId: string) {
  const client = await pool.connect();
  try {
    return await loadLeagueAccess(client, userId, leagueId);
  } finally {
    client.release();
  }
}

export async function selectLeagueTeam(
  userId: string,
  leagueId: string,
  teamId: string | null,
) {
  const client = await pool.connect();
  try {
    await authorizeLeague(client, userId, leagueId);
    if (teamId !== null) {
      const team = await client.query(
        `SELECT 1 FROM league_teams WHERE id = $1 AND league_id = $2`,
        [teamId, leagueId],
      );
      if (team.rowCount === 0) {
        throw new LeagueDomainError(
          "Selected team does not belong to this league",
          422,
          "TEAM_LEAGUE_MISMATCH",
        );
      }
    }
    await client.query(
      `UPDATE user_leagues
          SET selected_team_id = $1, updated_at = NOW()
        WHERE clerk_user_id = $2 AND league_id = $3`,
      [teamId, userId, leagueId],
    );
    // Reuse the checked-out connection. Calling getLeagueAccess here would
    // check out a second client while this one is still held, which can
    // deadlock when the pool is at capacity.
    return await loadLeagueAccess(client, userId, leagueId);
  } finally {
    client.release();
  }
}

async function insertFacts(
  client: PoolClient,
  userId: string,
  input: ImportInput,
  facts: LeagueFacts,
) {
  const leagueId = leagueIdFor(facts);
  const importId = importIdFor(userId, input.idempotencyKey);
  await ensureUser(client, userId);
  await client.query(
    `INSERT INTO leagues
      (id, provider, provider_league_id, season, name, status, last_successful_import_at)
     VALUES ($1, $2, $3, $4, $5, 'IMPORTED', NOW())
     ON CONFLICT (provider, provider_league_id, season) DO NOTHING`,
    [leagueId, facts.provider, facts.providerLeagueId, facts.season, facts.name],
  );
  await client.query(
    `INSERT INTO league_settings_versions
      (id, league_id, revision, scoring_format, ppr_value, team_count,
       qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
       k_slots, def_slots, bench_spots, values, source)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT (league_id, revision) DO NOTHING`,
    [
      settingsIdFor(leagueId),
      leagueId,
      facts.settings.scoringFormat,
      facts.settings.pprValue,
      facts.settings.teamCount,
      facts.settings.qbSlots,
      facts.settings.rbSlots,
      facts.settings.wrSlots,
      facts.settings.teSlots,
      facts.settings.flexSlots,
      facts.settings.superflex,
      facts.settings.kSlots,
      facts.settings.defSlots,
      facts.settings.benchSpots,
      facts.settings.values,
      facts.provider,
    ],
  );
  for (const team of facts.teams) {
    await client.query(
      `INSERT INTO league_teams
        (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (league_id, team_key) DO NOTHING`,
      [
        teamIdFor(leagueId, team.teamKey),
        leagueId,
        team.providerTeamId,
        team.teamKey,
        team.name,
        team.managerName,
        facts.provider,
      ],
    );
  }
  const selectedTeamId = input.selectedTeamKey
    ? teamIdFor(leagueId, input.selectedTeamKey)
    : null;
  if (input.selectedTeamKey && !facts.teams.some((t) => t.teamKey === input.selectedTeamKey)) {
    throw new LeagueDomainError(
      "Selected team key was not present in the imported league",
      422,
      "TEAM_NOT_FOUND",
    );
  }
  await client.query(
    `INSERT INTO user_leagues
      (clerk_user_id, league_id, selected_team_id, role, ownership_verified)
     VALUES ($1, $2, $3, $4, FALSE)
     ON CONFLICT (clerk_user_id, league_id)
     DO UPDATE SET
       selected_team_id = COALESCE(EXCLUDED.selected_team_id, user_leagues.selected_team_id),
       updated_at = NOW()`,
    [userId, leagueId, selectedTeamId, facts.provider === "local" ? "owner" : "member"],
  );
  await client.query(
    `INSERT INTO league_imports
      (id, clerk_user_id, league_id, idempotency_key, provider, raw_snapshot, local_identity_namespace, request_fingerprint)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      importId,
      userId,
      leagueId,
      input.idempotencyKey,
      facts.provider,
      input.snapshot ?? null,
      facts.localIdentityNamespace,
      requestFingerprint(input),
    ],
  );
  return leagueId;
}

async function existingImport(
  client: PoolClient,
  userId: string,
  key: string,
) {
  const result = await client.query<ExistingImport>(
    `SELECT li.league_id, li.provider, li.request_fingerprint, li.raw_snapshot,
            l.provider_league_id, l.season
       FROM league_imports li
       JOIN leagues l ON l.id = li.league_id
      WHERE li.clerk_user_id = $1 AND li.idempotency_key = $2`,
    [userId, key],
  );
  return result.rows[0] ?? null;
}

export async function importLeague(userId: string, input: ImportInput) {
  const firstClient = await pool.connect();
  try {
    const existing = await existingImport(firstClient, userId, input.idempotencyKey);
    if (existing) {
      assertIdempotencyCompatible(existing, input);
      return {
        league: await loadLeagueDetail(firstClient, userId, existing.league_id),
        status: "IMPORTED" as const,
        idempotent: true,
      };
    }
  } finally {
    firstClient.release();
  }
  const facts = await buildFacts(input, userId);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingInsideTransaction = await existingImport(
      client,
      userId,
      input.idempotencyKey,
    );
    if (existingInsideTransaction) {
      assertIdempotencyCompatible(existingInsideTransaction, input);
      await client.query("COMMIT");
      return {
        league: await loadLeagueDetail(
          client,
          userId,
          existingInsideTransaction.league_id,
        ),
        status: "IMPORTED" as const,
        idempotent: true,
      };
    }
    const leagueId = await insertFacts(client, userId, input, facts);
    await client.query("COMMIT");
    return {
      league: await loadLeagueDetail(client, userId, leagueId),
      status: "IMPORTED" as const,
      idempotent: false,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: string }).code === "23505"
    ) {
      const retryClient = await pool.connect();
      try {
        const existing = await existingImport(
          retryClient,
          userId,
          input.idempotencyKey,
        );
        if (existing) {
          assertIdempotencyCompatible(existing, input);
          return {
            league: await loadLeagueDetail(
              retryClient,
              userId,
              existing.league_id,
            ),
            status: "IMPORTED" as const,
            idempotent: true,
          };
        }
      } finally {
        retryClient.release();
      }
    }
    throw error;
  } finally {
    client.release();
  }
}