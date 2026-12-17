import type {
  ImportInput,
  LeagueFacts,
  SettingsFacts,
} from "./leagueFoundation";
import { LeagueDomainError } from "./leagueErrors";

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new LeagueDomainError(
      `"${field}" must be a non-empty string`,
      422,
      "INVALID_FIELD",
      { field },
    );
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

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function scoringFormatFromPpr(pprValue: number | null): string {
  if (pprValue === 0) return "Standard";
  if (pprValue === 0.5) return "Half PPR";
  if (pprValue === 1) return "Full PPR";
  return "Custom";
}

/**
 * The single Sleeper HTTP client used by league import and season sync. Keep
 * provider requests here so timeout/error semantics stay identical.
 */
export async function sleeperJson<T>(path: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`https://api.sleeper.app/v1${path}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new LeagueDomainError(
        `Sleeper returned HTTP ${response.status}`,
        422,
        "SLEEPER_UNAVAILABLE",
      );
    }
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof LeagueDomainError) throw error;
    throw new LeagueDomainError(
      "Sleeper could not be reached",
      422,
      "SLEEPER_UNAVAILABLE",
    );
  } finally {
    clearTimeout(timeout);
  }
}

export interface SleeperLeague {
  league_id?: string;
  sport?: string | null;
  name?: string;
  season?: string;
  total_rosters?: number;
  roster_positions?: unknown;
  scoring_settings?: Record<string, unknown>;
  settings?: Record<string, unknown> | null;
}

export interface SleeperUser {
  user_id?: string;
  display_name?: string | null;
  avatar?: string | null;
  metadata?: { team_name?: string | null; avatar?: string | null };
}

/**
 * The photo a manager set for this league, falling back to their Sleeper profile photo.
 * Only Sleeper's own image hosts are accepted.
 */
export function sleeperTeamPhoto(owner: SleeperUser | undefined): string | null {
  const league = owner?.metadata?.avatar;
  if (typeof league === "string" && /^https:\/\/sleepercdn\.com\/[\w\-./]+$/.test(league)) return league;
  const profile = owner?.avatar;
  return typeof profile === "string" && /^[a-z0-9]{8,64}$/i.test(profile) ? `https://sleepercdn.com/avatars/thumbs/${profile}` : null;
}

export interface SleeperRoster {
  roster_id?: number | string;
  owner_id?: string | null;
  players?: unknown;
  starters?: unknown;
  reserve?: unknown;
  taxi?: unknown;
  settings?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

export interface SleeperCoreData {
  league: SleeperLeague;
  users: SleeperUser[];
  rosters: SleeperRoster[];
}

export async function fetchSleeperCore(
  providerLeagueId: string,
): Promise<SleeperCoreData> {
  // The three core reads are independent, so request them together instead
  // of waiting on each round trip in turn.
  const [league, users, rosters] = await Promise.all([
    sleeperJson<SleeperLeague>(
      `/league/${encodeURIComponent(providerLeagueId)}`,
    ),
    sleeperJson<SleeperUser[]>(
      `/league/${encodeURIComponent(providerLeagueId)}/users`,
    ),
    sleeperJson<SleeperRoster[]>(
      `/league/${encodeURIComponent(providerLeagueId)}/rosters`,
    ),
  ]);
  if (!Array.isArray(users) || !Array.isArray(rosters)) {
    throw new LeagueDomainError(
      "Sleeper returned invalid league users or rosters",
      422,
      "INVALID_PROVIDER_DATA",
    );
  }
  return { league, users, rosters };
}

/**
 * Provider normalization owns all external API semantics. It returns facts
 * that persistence can store without trusting browser-provided Sleeper data.
 */
export async function buildSleeperFacts(
  input: ImportInput,
): Promise<LeagueFacts> {
  const providerLeagueId = requiredString(
    input.providerLeagueId,
    "providerLeagueId",
  );
  if (!/^[0-9]+$/.test(providerLeagueId)) {
    throw new LeagueDomainError(
      "Sleeper providerLeagueId must be the exact numeric native league id",
      422,
      "INVALID_PROVIDER_LEAGUE_ID",
    );
  }
  return buildSleeperFactsFromCore(input, await fetchSleeperCore(providerLeagueId));
}

export function buildSleeperFactsFromCore(
  input: ImportInput,
  core: SleeperCoreData,
): LeagueFacts {
  const providerLeagueId = requiredString(
    input.providerLeagueId,
    "providerLeagueId",
  );
  if (!/^[0-9]+$/.test(providerLeagueId)) {
    throw new LeagueDomainError(
      "Sleeper providerLeagueId must be the exact numeric native league id",
      422,
      "INVALID_PROVIDER_LEAGUE_ID",
    );
  }
  const { league, users, rosters } = core;
  if (league.league_id && league.league_id !== providerLeagueId) {
    throw new LeagueDomainError(
      "Sleeper returned a different league identity",
      422,
      "SLEEPER_IDENTITY_MISMATCH",
    );
  }
  const name = requiredString(league.name, "name");
  const season = requiredString(league.season, "season");
  if (input.season !== undefined && input.season !== season) {
    throw new LeagueDomainError(
      "Requested season does not match Sleeper's authoritative season",
      422,
      "SEASON_MISMATCH",
    );
  }
  const teamCount = requiredInteger(league.total_rosters, "total_rosters");
  if (teamCount < 1) {
    throw new LeagueDomainError(
      "Sleeper returned no teams",
      422,
      "INVALID_PROVIDER_DATA",
    );
  }
  if (
    !Array.isArray(league.roster_positions) ||
    !league.roster_positions.every((position) => typeof position === "string")
  ) {
    throw new LeagueDomainError(
      "Sleeper returned invalid roster positions",
      422,
      "INVALID_PROVIDER_DATA",
    );
  }
  const positions = league.roster_positions as string[];
  const count = (position: string) =>
    positions.filter((candidate) => candidate === position).length;
  const scoring = league.scoring_settings ?? {};
  const pprValue = nullableNumber(scoring.rec);
  const settings: SettingsFacts = {
    scoringFormat: scoringFormatFromPpr(pprValue),
    pprValue,
    teamCount,
    qbSlots: count("QB"),
    rbSlots: count("RB"),
    wrSlots: count("WR"),
    teSlots: count("TE"),
    flexSlots:
      count("FLEX") + count("WRRB_FLEX") + count("REC_FLEX"),
    superflex: count("SUPER_FLEX") > 0,
    kSlots: count("K"),
    defSlots: count("DEF"),
    benchSpots: count("BN"),
    values: {
      // Keep all provider settings, not only the fields normalized above.
      ...league,
      rosterPositions: positions,
      scoringSettings: scoring,
    },
  };
  const userById = new Map(
    users
      .filter((user) => typeof user.user_id === "string")
      .map((user) => [user.user_id as string, user]),
  );
  const rosterIds = new Set<string>();
  const teams = rosters.map((roster) => {
    const rosterId =
      typeof roster.roster_id === "number" && Number.isInteger(roster.roster_id)
        ? String(roster.roster_id)
        : typeof roster.roster_id === "string" &&
            roster.roster_id.trim().length > 0
          ? roster.roster_id
          : null;
    if (!rosterId || rosterIds.has(rosterId)) {
      throw new LeagueDomainError(
        "Sleeper returned a missing or duplicate roster_id",
        422,
        "INVALID_PROVIDER_TEAM_ID",
      );
    }
    rosterIds.add(rosterId);
    const owner =
      typeof roster.owner_id === "string"
        ? userById.get(roster.owner_id)
        : undefined;
    const managerName =
      typeof owner?.display_name === "string" &&
      owner.display_name.trim().length > 0
        ? owner.display_name
        : null;
    const displayName =
      typeof owner?.metadata?.team_name === "string" &&
      owner.metadata.team_name.trim().length > 0
        ? owner.metadata.team_name
        : `Roster ${rosterId}`;
    return {
      teamKey: `sleeper-roster:${rosterId}`,
      providerTeamId: rosterId,
      name: displayName,
      managerName,
      avatarUrl: sleeperTeamPhoto(owner),
    };
  });
  return {
    provider: "sleeper",
    providerLeagueId,
    season,
    name,
    settings,
    teams,
    localIdentityNamespace: null,
  };
}
