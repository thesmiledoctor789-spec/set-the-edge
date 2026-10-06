import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import type { Pool, PoolClient } from "pg";
import { getRankingsBaseline } from "./rankings";
import { rankingRecord, rankingTimestamp, type RankingsQuery } from "./rankingsBaseline";
import { publicationSnapshotsSql, readRankingPublication } from "./rankingHistory";
import { resolveCanonicalPlayer } from "./playerIdentity";
import { fetchSleeperPlayerCatalog } from "./sleeperIdentity";
import { bootstrapRankingMarketIdentities, enrichRankingCandidateEspn, matchingSleeperCandidateIds, materializeRankingCandidates } from "./rankingPlayerCandidates";
import { logger } from "./logger";

export class RankingSetError extends Error {
  constructor(public status: 400 | 404 | 409, message: string) { super(message); }
}
const bad = (message: string): never => { throw new RankingSetError(400, message); };
export const rankingModes = new Set(["DRAFT", "REST_OF_SEASON", "WEEKLY"]);
export const rankingScoringFormats = new Set(["PPR", "HALF_PPR", "STANDARD"]);
type Context = RankingsQuery & { name: string };
type Body = Record<string, unknown>;

export function rankingSetBody(value: unknown, allowed: string[]): Body {
  if (!value || typeof value !== "object" || Array.isArray(value)) bad("A JSON object is required.");
  const body = value as Body;
  if (Object.keys(body).some(key => !allowed.includes(key))) bad("Unsupported ranking set field.");
  return body;
}
export function expectedRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) bad("expectedRevision must be a positive integer.");
  return value as number;
}
export function rankingSetContext(body: Body, previous?: Context): Context {
  const merged = { ...previous, ...body };
  if (previous && body.mode !== undefined && body.mode !== previous.mode && body.mode !== "WEEKLY" && body.week === undefined) merged.week = null;
  if (typeof merged.name !== "string" || !merged.name.trim() || merged.name.trim().length > 120) bad("name must contain 1–120 characters.");
  if (typeof merged.season !== "number" || !Number.isInteger(merged.season) || merged.season < 2000 || merged.season > 2100) bad("season must be an integer from 2000 through 2100.");
  if (typeof merged.mode !== "string" || !rankingModes.has(merged.mode)) bad("Unsupported ranking mode.");
  if (typeof merged.scoringFormat !== "string" || !rankingScoringFormats.has(merged.scoringFormat)) bad("Unsupported scoring format.");
  const week = merged.week ?? null;
  if (merged.mode === "WEEKLY") {
    if (typeof week !== "number" || !Number.isInteger(week) || week < 1 || week > 18) bad("WEEKLY requires week from 1 through 18.");
  } else if (week !== null) bad("week is only supported for WEEKLY mode.");
  return { name: (merged.name as string).trim(), season: merged.season as number, mode: merged.mode as Context["mode"], scoringFormat: merged.scoringFormat as Context["scoringFormat"], week: week as number | null };
}
export function validateRankingOrder(value: unknown, existing: readonly string[]): string[] {
  if (!Array.isArray(value) || value.some(id => typeof id !== "string" || !id.trim())) bad("canonicalPlayerIds must be an array of canonical IDs.");
  const ids = value as string[];
  const allowed = new Set(existing);
  if (ids.length !== existing.length || new Set(ids).size !== ids.length || ids.some(id => !allowed.has(id))) bad("Ordering must be an exact permutation of the existing entries.");
  return ids;
}

export interface RankingTier { id: string; name: string }
export function validateRankingTiers(value: unknown, assignments: unknown, ids: readonly string[]) {
  if (!Array.isArray(value)) bad("tiers must be an array.");
  const tiers: RankingTier[] = (value as unknown[]).map(item => {
    const tier = rankingSetBody(item, ["id", "name"]);
    if (typeof tier.id !== "string" || !tier.id.trim() || tier.id !== tier.id.trim() || tier.id.length > 120) bad("Tier IDs must contain 1–120 characters without surrounding whitespace.");
    if (typeof tier.name !== "string" || !tier.name.trim() || tier.name.trim().length > 60) bad("Tier names must contain 1–60 characters.");
    return { id: tier.id as string, name: (tier.name as string).trim() };
  });
  if (new Set(tiers.map(tier => tier.id)).size !== tiers.length) bad("Tier IDs must be unique.");
  if (!Array.isArray(assignments)) bad("tierAssignments must be an array.");
  const mapped = (assignments as unknown[]).map(item => {
    const assignment = rankingSetBody(item, ["canonicalPlayerId", "tierId"]);
    if (assignment.tierId !== null && (typeof assignment.tierId !== "string" || !tiers.some(tier => tier.id === assignment.tierId))) bad("Each tier assignment must reference a configured tier or null.");
    return assignment;
  });
  validateRankingOrder(mapped.map(item => item.canonicalPlayerId), ids);
  const byId = new Map(mapped.map(item => [item.canonicalPlayerId, item.tierId as string | null]));
  const tierIds = ids.map(id => byId.get(id)!);
  const positions = new Map(tiers.map((tier, index) => [tier.id, index]));
  let previous = -1;
  for (const tierId of tierIds) {
    const position = tierId === null ? tiers.length : positions.get(tierId)!;
    if (position < previous) bad("Order must flatten configured tiers in order, followed by unassigned players.");
    previous = position;
  }
  return { tiers, tierIds };
}

interface SetRow extends Context {
  tiers: RankingTier[] | null;
  id: string; revision: number; baselineSnapshotId: string;
  createdAt: Date; updatedAt: Date; context: unknown; baselineSeason: number;
}
const selectSet = `SELECT r.id,r.name,r.season,r.mode,r.scoring_format AS "scoringFormat",r.week,r.revision,r.tiers,
  r.baseline_snapshot_id AS "baselineSnapshotId",r.created_at AS "createdAt",r.updated_at AS "updatedAt",
  s.context,s.season AS "baselineSeason" FROM ranking_sets r
  JOIN market_value_snapshots s ON s.id=r.baseline_snapshot_id`;
const metadata = (row: SetRow) => ({
  id: row.id, name: row.name, season: row.season, mode: row.mode, scoringFormat: row.scoringFormat,
  week: row.week, revision: row.revision, baselineSnapshotId: row.baselineSnapshotId, tiers: row.tiers,
  source: "statsguy" as const, sourceAsOf: rankingTimestamp(rankingRecord(row.context).providerValueAsOf),
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
});
export interface Entry {
  canonicalPlayerId: string; rank: number; tierId: string | null; note: string | null;
  playerName: string; position: string | null; team: string | null;
}
type RankingsBaseline = Awaited<ReturnType<typeof getRankingsBaseline>>;
type ProjectedEntry = Entry & {
  marketRank: number | null;
  marketPositionRank: number | null;
  marketValue: number | null;
  valueStatus: "PROVIDER_VALUE" | "MISSING_AS_ZERO" | "UNAVAILABLE";
};

export function projectRankingSetEntries(entries: readonly Entry[], baseline: RankingsBaseline): ProjectedEntry[] {
  const values = new Map(baseline.players.map(player => [player.canonicalPlayerId, player] as const));
  const counts = new Map<string, number>();
  const positionRanks = new Map<string, number>();
  for (const player of [...baseline.players].sort((a, b) => a.rank - b.rank)) {
    if (!player.position) continue;
    const rank = (counts.get(player.position) ?? 0) + 1;
    counts.set(player.position, rank);
    positionRanks.set(player.canonicalPlayerId, rank);
  }
  return entries.map(entry => {
    const value = values.get(entry.canonicalPlayerId);
    return {
      ...entry,
      marketRank: value?.rank ?? null,
      marketPositionRank: positionRanks.get(entry.canonicalPlayerId) ?? null,
      marketValue: value?.marketValue ?? null,
      valueStatus: value?.valueStatus ?? "UNAVAILABLE",
    };
  });
}

/** Append-only reconciliation. Eligibility changes never remove or reorder saved rows. */
export function missingEligibleRankingPlayers(entries: readonly Pick<Entry, "canonicalPlayerId">[], baseline: RankingsBaseline) {
  const existing = new Set(entries.map(entry => entry.canonicalPlayerId));
  return baseline.baseline ? baseline.players.filter(player =>
    player.valueStatus === "PROVIDER_VALUE" && player.marketValue !== null && player.marketValue > 0
    && !existing.has(player.canonicalPlayerId)) : [];
}

export function restoredRankingEntries(
  historical: readonly Pick<Entry, "canonicalPlayerId" | "rank" | "tierId" | "note">[],
  current: readonly Pick<Entry, "canonicalPlayerId" | "rank" | "tierId" | "note">[],
  legacy: boolean,
) {
  const notes = new Map(current.map(entry => [entry.canonicalPlayerId, entry.note]));
  const historicalIds = new Set(historical.map(entry => entry.canonicalPlayerId));
  const restored = historical.map(entry => ({
    ...entry, note: legacy ? notes.get(entry.canonicalPlayerId) ?? null : entry.note,
  }));
  let rank = Math.max(0, ...restored.map(entry => entry.rank));
  // Preserve all current-only rows and notes, but never carry a nonhistorical
  // tier assignment into the historical configuration.
  return restored.concat(current.filter(entry => !historicalIds.has(entry.canonicalPlayerId))
    .map(entry => ({ ...entry, rank: ++rank, tierId: null })));
}

/** Every write locks its owner-scoped parent, checks revision, and commits all-or-nothing.
 * An injected Pool allows persistence tests to use a private search_path, never public fixtures.
 */
export class RankingSetsService {
  constructor(private database: Pool = pool, private dependencies = {
    baseline: getRankingsBaseline,
    bootstrap: bootstrapRankingMarketIdentities,
  }) {}

  private async transaction<T>(run: (client: PoolClient) => Promise<T>, protectEligibility = false): Promise<T> {
    const client = await this.database.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      // LOCK is a utility command: acquire both table locks before any SELECT/DML
      // establishes our repeatable-read snapshot. SHARE conflicts with import
      // INSERT/UPDATE/DELETE RowExclusive locks, including phantom identity inserts.
      // Existing importers need no changes; locks are held through commit/rollback.
      if (protectEligibility) await client.query("LOCK TABLE canonical_players, player_provider_ids IN SHARE MODE");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (["40001", "40P01"].includes((error as { code?: string }).code ?? "")) throw new RankingSetError(409, "Concurrent change detected; reload and retry.");
      throw error;
    } finally { client.release(); }
  }
  private async owned(client: PoolClient, owner: string, id: string, lock = false): Promise<SetRow> {
    const result = await client.query<SetRow>(`${selectSet} WHERE r.owner_user_id=$1 AND r.id=$2${lock ? " FOR UPDATE OF r" : ""}`, [owner, id]);
    if (!result.rows[0]) throw new RankingSetError(404, "Ranking set not found.");
    return result.rows[0];
  }
  private async entries(client: PoolClient, owner: string, id: string): Promise<Entry[]> {
    return (await client.query<Entry>(`SELECT e.canonical_player_id AS "canonicalPlayerId",e.rank,e.tier_id AS "tierId",e.note,
      p.display_name AS "playerName",p.position,p.nfl_team AS team FROM ranking_set_entries e
      JOIN ranking_sets r ON r.id=e.ranking_set_id JOIN canonical_players p ON p.id=e.canonical_player_id
      WHERE r.owner_user_id=$1 AND r.id=$2 ORDER BY e.rank`, [owner, id])).rows;
  }
  private async detail(client: PoolClient, owner: string, id: string, knownRow?: SetRow, knownBaseline?: RankingsBaseline) {
    const row = knownRow ?? await this.owned(client, owner, id);
    const entries = await this.entries(client, owner, id);
    const baseline = knownBaseline ?? await this.dependencies.baseline(
      { ...row, season: row.baselineSeason },
      client,
    );
    return { set: metadata(row), entries: projectRankingSetEntries(entries, baseline) };
  }
  private checkRevision(row: SetRow, revision: unknown) {
    if (row.revision !== expectedRevision(revision)) throw new RankingSetError(409, "Ranking set revision conflict; reload before saving.");
  }
  private async eligible(client: PoolClient, row: SetRow, entries: Entry[]) {
    // Provider outages, manual players, inactive identities and changed market
    // eligibility are not permission to reject or discard a saved working row.
    // Original baseline metadata remains pinned; current market evidence is live.
    return this.dependencies.baseline({ ...row, season: row.baselineSeason }, client);
  }
  private async appendEligible(client: PoolClient, row: SetRow, entries: readonly Pick<Entry, "canonicalPlayerId" | "rank">[], baseline: RankingsBaseline) {
    const missing = missingEligibleRankingPlayers(entries, baseline);
    if (!missing.length) return false;
    let rank = Math.max(0, ...entries.map(entry => entry.rank));
    await client.query(`INSERT INTO ranking_set_entries(ranking_set_id,canonical_player_id,rank,tier_id,note)
      SELECT $1,x."canonicalPlayerId",x.rank,NULL,NULL FROM jsonb_to_recordset($2::jsonb)
      AS x("canonicalPlayerId" text,rank integer)`,
    [row.id, JSON.stringify(missing.map(player => ({ canonicalPlayerId: player.canonicalPlayerId, rank: ++rank })))]);
    return true;
  }
  private async insert(client: PoolClient, owner: string, context: Context, snapshotId: string, entries: Pick<Entry, "canonicalPlayerId" | "rank" | "tierId" | "note">[], baseline: RankingsBaseline, tiers: RankingTier[] | null = null) {
    const id = randomUUID();
    // Match leagueFoundation's ensureUser convention; authenticated identity only.
    await client.query("INSERT INTO users (clerk_user_id) VALUES ($1) ON CONFLICT (clerk_user_id) DO NOTHING", [owner]);
    await client.query(`INSERT INTO ranking_sets(id,owner_user_id,name,season,mode,scoring_format,week,baseline_snapshot_id,tiers)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`, [id, owner, context.name, context.season, context.mode, context.scoringFormat, context.week, snapshotId, tiers === null ? null : JSON.stringify(tiers)]);
    if (entries.length) await client.query(`INSERT INTO ranking_set_entries(ranking_set_id,canonical_player_id,rank,tier_id,note)
      SELECT $1,x."canonicalPlayerId",x.rank,x."tierId",x.note
      FROM jsonb_to_recordset($2::jsonb) AS x("canonicalPlayerId" text,rank integer,"tierId" text,note text)`, [id, JSON.stringify(entries)]);
    return this.detail(client, owner, id, undefined, baseline);
  }
  async list(owner: string) {
    const result = await this.database.query<SetRow>(`${selectSet} WHERE r.owner_user_id=$1 ORDER BY r.updated_at DESC,r.id`, [owner]);
    return { sets: result.rows.map(metadata) };
  }
  async get(owner: string, id: string) {
    // Check ownership before any provider IO or identity side effect.
    await this.database.query(`${selectSet} WHERE r.owner_user_id=$1 AND r.id=$2`, [owner, id]).then(result => {
      if (!result.rows[0]) throw new RankingSetError(404, "Ranking set not found.");
    });
    const warnings = await this.dependencies.bootstrap(this.database);
    return this.transaction(async client => {
      const row = await this.owned(client, owner, id, true);
      const entries = await this.entries(client, owner, id);
      const baseline = await this.eligible(client, row, entries);
      if (await this.appendEligible(client, row, entries, baseline)) {
        await client.query("UPDATE ranking_sets SET revision=revision+1,updated_at=clock_timestamp() WHERE owner_user_id=$1 AND id=$2", [owner, id]);
      }
      const result = await this.detail(client, owner, id, undefined, baseline);
      return warnings.length ? { ...result, warnings } : result;
    }, true);
  }
  async create(owner: string, input: unknown) {
    const context = rankingSetContext(rankingSetBody(input, ["name", "season", "mode", "scoringFormat", "week"]));
    return this.transaction(async client => {
      const baseline = await this.dependencies.baseline(context, client);
      if (!baseline.baseline) throw new RankingSetError(409, "No compatible Stats Guy baseline is available.");
      const tiers = ["S", "A", "B", "C", "D"].map(name => ({ id: randomUUID(), name }));
      return this.insert(client, owner, context, baseline.baseline.snapshotId,
        baseline.players.map(player => ({ canonicalPlayerId: player.canonicalPlayerId, rank: player.rank, tierId: null, note: null })),
        baseline,
        tiers);
    }, true);
  }
  async copy(owner: string, id: string, input: unknown) {
    const body = rankingSetBody(input, ["name", "season", "mode", "scoringFormat", "week", "expectedRevision"]);
    return this.transaction(async client => {
      const row = await this.owned(client, owner, id, true);
      this.checkRevision(row, body.expectedRevision);
      if (body.name === undefined) bad("name is required for a copy.");
      const context = rankingSetContext(body, row);
      const entries = await this.entries(client, owner, id);
      const baseline = await this.eligible(client, row, entries);
      return this.insert(client, owner, context, row.baselineSnapshotId, entries, baseline, row.tiers);
    }, true);
  }
  async update(owner: string, id: string, input: unknown) {
    const body = rankingSetBody(input, ["name", "season", "mode", "scoringFormat", "week", "expectedRevision"]);
    return this.transaction(async client => {
      const row = await this.owned(client, owner, id, true);
      this.checkRevision(row, body.expectedRevision);
      const context = rankingSetContext(body, row);
      const baseline = await this.eligible(client, row, await this.entries(client, owner, id));
      await client.query(`UPDATE ranking_sets SET name=$3,season=$4,mode=$5,scoring_format=$6,week=$7,
        revision=revision+1,updated_at=clock_timestamp() WHERE owner_user_id=$1 AND id=$2`,
      [owner, id, context.name, context.season, context.mode, context.scoringFormat, context.week]);
      return this.detail(client, owner, id, undefined, baseline);
    }, true);
  }
  async order(owner: string, id: string, input: unknown) {
    const body = rankingSetBody(input, ["expectedRevision", "canonicalPlayerIds", "tiers", "tierAssignments"]);
    const fullTiers = Object.hasOwn(body, "tiers");
    if (fullTiers !== Object.hasOwn(body, "tierAssignments")) bad("tiers and tierAssignments must both be supplied or both omitted.");
    return this.transaction(async client => {
      const row = await this.owned(client, owner, id, true);
      this.checkRevision(row, body.expectedRevision);
      const entries = await this.entries(client, owner, id);
      const ids = validateRankingOrder(body.canonicalPlayerIds, entries.map(entry => entry.canonicalPlayerId));
      const state = fullTiers ? validateRankingTiers(body.tiers, body.tierAssignments, ids) : null;
      // Legacy list saves preserve existing tier boundary slots, not independent tier ordering.
      const oldById = new Map(entries.map(entry => [entry.canonicalPlayerId, entry.tierId]));
      const tierIds = state?.tierIds ?? (row.tiers !== null ? entries.map(entry => entry.tierId) : ids.map(id => oldById.get(id)!));
      const baseline = await this.eligible(client, row, entries);
      // Positive temporary offset avoids UNIQUE collisions without deferred constraints.
      const offset = Math.max(0, ...entries.map(entry => entry.rank)) + 1;
      await client.query(`UPDATE ranking_set_entries e SET rank=e.rank+$3 FROM ranking_sets r
        WHERE r.id=e.ranking_set_id AND r.owner_user_id=$1 AND r.id=$2`, [owner, id, offset]);
      await client.query(`UPDATE ranking_set_entries e SET rank=x.ordinality::integer,tier_id=x.tier_id
        FROM unnest($3::text[],$4::text[]) WITH ORDINALITY x(id,tier_id,ordinality),ranking_sets r
        WHERE e.canonical_player_id=x.id AND r.id=e.ranking_set_id AND r.owner_user_id=$1 AND r.id=$2`, [owner, id, ids, tierIds]);
      await client.query("UPDATE ranking_sets SET tiers=$3::jsonb,revision=revision+1,updated_at=clock_timestamp() WHERE owner_user_id=$1 AND id=$2", [owner, id, (state?.tiers ?? row.tiers) === null ? null : JSON.stringify(state?.tiers ?? row.tiers)]);
      return this.detail(client, owner, id, undefined, baseline);
    }, true);
  }
  async delete(owner: string, id: string, revision: unknown) {
    return this.transaction(async client => {
      this.checkRevision(await this.owned(client, owner, id, true), revision);
      const publications = await client.query(`SELECT 1 FROM ${publicationSnapshotsSql} h WHERE ranking_set_id=$1 LIMIT 1`, [id]);
      if (publications.rows.length) throw new RankingSetError(409, "Published rankings cannot be deleted. Keep this set to retain its publications.");
      await client.query("DELETE FROM ranking_sets WHERE owner_user_id=$1 AND id=$2", [owner, id]);
    });
  }

  async restore(owner: string, id: string, snapshotId: string, input: unknown) {
    const body = rankingSetBody(input, ["expectedRevision"]);
    expectedRevision(body.expectedRevision);
    return this.transaction(async client => {
      const row = await this.owned(client, owner, id, true);
      this.checkRevision(row, body.expectedRevision);
      const publication = await readRankingPublication(client, id, snapshotId);
      const current = await this.entries(client, owner, id);
      const restored = restoredRankingEntries(publication.entries, current, publication.row.legacy);
      const baseline = await this.eligible(client, row, current);
      // Working-state replacement only, serialized with autosave and publication.
      await client.query("DELETE FROM ranking_set_entries WHERE ranking_set_id=$1", [id]);
      if (restored.length) await client.query(`INSERT INTO ranking_set_entries(ranking_set_id,canonical_player_id,rank,tier_id,note)
        SELECT $1,x."canonicalPlayerId",x.rank,x."tierId",x.note FROM jsonb_to_recordset($2::jsonb)
        AS x("canonicalPlayerId" text,rank integer,"tierId" text,note text)`, [id, JSON.stringify(restored)]);
      await this.appendEligible(client, row, restored, baseline);
      await client.query(`UPDATE ranking_sets SET tiers=$3::jsonb,revision=revision+1,updated_at=clock_timestamp()
        WHERE owner_user_id=$1 AND id=$2`, [owner, id, publication.tiers === null ? null : JSON.stringify(publication.tiers)]);
      return this.detail(client, owner, id, undefined, baseline);
    }, true);
  }

  async candidates(owner: string, id: string, query: unknown) {
    const body = rankingSetBody(query, ["name", "position"]);
    if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 120) bad("name must contain 2–120 characters.");
    if (typeof body.position !== "string" || !["QB", "RB", "WR", "TE"].includes(body.position)) bad("position must be QB, RB, WR or TE.");
    await this.transaction(client => this.owned(client, owner, id));
    const catalog = await fetchSleeperPlayerCatalog();
    const ids = matchingSleeperCandidateIds(catalog, body.name as string, body.position as string);
    const candidates = await materializeRankingCandidates(this.database, catalog, ids);
    const warnings: string[] = [];
    try { await enrichRankingCandidateEspn(this.database, catalog, candidates); }
    catch (err) {
      logger.warn({ err }, "Ranking candidate ESPN enrichment unavailable");
      warnings.push("ESPN identity provider unavailable; candidates remain verified by Sleeper, but photos and historical statistics may be unavailable.");
    }
    return { candidates, ambiguous: candidates.length > 1, ...(warnings.length ? { warnings } : {}) };
  }

  async addPlayer(owner: string, id: string, input: unknown) {
    const body = rankingSetBody(input, ["expectedRevision", "canonicalPlayerId"]);
    if (typeof body.canonicalPlayerId !== "string" || !body.canonicalPlayerId.trim()
      || body.canonicalPlayerId.length > 200 || body.canonicalPlayerId !== body.canonicalPlayerId.trim()) bad("A confirmed canonicalPlayerId is required.");
    return this.transaction(async client => {
      const row = await this.owned(client, owner, id, true);
      this.checkRevision(row, body.expectedRevision);
      const player = (await client.query<{ id: string }>(`SELECT id FROM canonical_players
        WHERE id=$1 AND is_active=true AND position IN ('QB','RB','WR','TE')`, [body.canonicalPlayerId])).rows[0];
      if (!player) throw new RankingSetError(404, "Eligible canonical player not found.");
      const mappings = (await client.query<{ provider_player_id: string }>(`SELECT provider_player_id
        FROM player_provider_ids WHERE provider='sleeper' AND is_active=true AND canonical_player_id=$1`, [player.id])).rows;
      if (mappings.length !== 1) throw new RankingSetError(409, "Player identity is unresolved or ambiguous. Search and confirm a unique Sleeper candidate.");
      const resolution = await resolveCanonicalPlayer({ provider: "sleeper", providerPlayerId: mappings[0].provider_player_id }, {
        client, allowNameFallback: false,
      });
      if (resolution.status !== "RESOLVED" || resolution.canonicalPlayerId !== player.id) throw new RankingSetError(409, "Player identity is ambiguous; no player was added.");
      const entries = await this.entries(client, owner, id);
      if (entries.some(entry => entry.canonicalPlayerId === player.id)) throw new RankingSetError(409, "Player already belongs to this ranking set.");
      await client.query(`INSERT INTO ranking_set_entries(ranking_set_id,canonical_player_id,rank,tier_id,note)
        VALUES($1,$2,$3,NULL,NULL)`, [id, player.id, Math.max(0, ...entries.map(entry => entry.rank)) + 1]);
      await client.query("UPDATE ranking_sets SET revision=revision+1,updated_at=clock_timestamp() WHERE owner_user_id=$1 AND id=$2", [owner, id]);
      return this.detail(client, owner, id);
    }, true);
  }
}