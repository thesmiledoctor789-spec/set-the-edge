import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import type { Pool, PoolClient } from "pg";
import { getRankingsBaseline } from "./rankings";
import { rankingRecord, rankingTimestamp, type RankingsQuery } from "./rankingsBaseline";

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

interface SetRow extends Context {
  id: string; revision: number; baselineSnapshotId: string;
  createdAt: Date; updatedAt: Date; context: unknown; baselineSeason: number;
}
const selectSet = `SELECT r.id,r.name,r.season,r.mode,r.scoring_format AS "scoringFormat",r.week,r.revision,
  r.baseline_snapshot_id AS "baselineSnapshotId",r.created_at AS "createdAt",r.updated_at AS "updatedAt",
  s.context,s.season AS "baselineSeason" FROM ranking_sets r
  JOIN market_value_snapshots s ON s.id=r.baseline_snapshot_id`;
const metadata = (row: SetRow) => ({
  id: row.id, name: row.name, season: row.season, mode: row.mode, scoringFormat: row.scoringFormat,
  week: row.week, revision: row.revision, baselineSnapshotId: row.baselineSnapshotId,
  source: "statsguy" as const, sourceAsOf: rankingTimestamp(rankingRecord(row.context).providerValueAsOf),
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
});
interface Entry {
  canonicalPlayerId: string; rank: number; tierId: string | null; note: string | null;
  playerName: string; position: string | null; team: string | null;
}
type RankingsBaseline = Awaited<ReturnType<typeof getRankingsBaseline>>;
type ProjectedEntry = Entry & {
  marketValue: number | null;
  valueStatus: "PROVIDER_VALUE" | "MISSING_AS_ZERO" | "UNAVAILABLE";
};

export function projectRankingSetEntries(entries: readonly Entry[], baseline: RankingsBaseline): ProjectedEntry[] {
  const values = new Map(baseline.players.map(player => [player.canonicalPlayerId, player] as const));
  return entries.map(entry => {
    const value = values.get(entry.canonicalPlayerId);
    return {
      ...entry,
      marketValue: value?.marketValue ?? null,
      valueStatus: value?.valueStatus ?? "UNAVAILABLE",
    };
  });
}

/** Every write locks its owner-scoped parent, checks revision, and commits all-or-nothing.
 * An injected Pool allows persistence tests to use a private search_path, never public fixtures.
 */
export class RankingSetsService {
  constructor(private database: Pool = pool) {}

  private async transaction<T>(run: (client: PoolClient) => Promise<T>, protectEligibility = false): Promise<T> {
    const client = await this.database.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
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
    const baseline = knownBaseline ?? await getRankingsBaseline(
      { ...row, season: row.baselineSeason },
      client,
      row.baselineSnapshotId,
    );
    return { set: metadata(row), entries: projectRankingSetEntries(entries, baseline) };
  }
  private checkRevision(row: SetRow, revision: unknown) {
    if (row.revision !== expectedRevision(revision)) throw new RankingSetError(409, "Ranking set revision conflict; reload before saving.");
  }
  private async eligible(client: PoolClient, row: SetRow, entries: Entry[]) {
    // Caller acquired eligibility table locks before its first snapshot-bearing query.
    const baseline = await getRankingsBaseline({ ...row, season: row.baselineSeason }, client, row.baselineSnapshotId);
    if (!baseline.baseline) throw new RankingSetError(409, "Original baseline is unavailable.");
    const ids = new Set(baseline.players.map(player => player.canonicalPlayerId));
    if (entries.some(entry => !ids.has(entry.canonicalPlayerId))) throw new RankingSetError(409, "Ranking set contains ineligible canonical players; no changes were saved.");
    return baseline;
  }
  private async insert(client: PoolClient, owner: string, context: Context, snapshotId: string, entries: Pick<Entry, "canonicalPlayerId" | "rank" | "tierId" | "note">[], baseline: RankingsBaseline) {
    const id = randomUUID();
    // Match leagueFoundation's ensureUser convention; authenticated identity only.
    await client.query("INSERT INTO users (clerk_user_id) VALUES ($1) ON CONFLICT (clerk_user_id) DO NOTHING", [owner]);
    await client.query(`INSERT INTO ranking_sets(id,owner_user_id,name,season,mode,scoring_format,week,baseline_snapshot_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id, owner, context.name, context.season, context.mode, context.scoringFormat, context.week, snapshotId]);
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
    return this.transaction(client => this.detail(client, owner, id));
  }
  async create(owner: string, input: unknown) {
    const context = rankingSetContext(rankingSetBody(input, ["name", "season", "mode", "scoringFormat", "week"]));
    return this.transaction(async client => {
      const baseline = await getRankingsBaseline(context, client);
      if (!baseline.baseline) throw new RankingSetError(409, "No compatible Stats Guy baseline is available.");
      return this.insert(client, owner, context, baseline.baseline.snapshotId,
        baseline.players.map(player => ({ canonicalPlayerId: player.canonicalPlayerId, rank: player.rank, tierId: null, note: null })),
        baseline);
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
      return this.insert(client, owner, context, row.baselineSnapshotId, entries, baseline);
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
    const body = rankingSetBody(input, ["expectedRevision", "canonicalPlayerIds"]);
    return this.transaction(async client => {
      const row = await this.owned(client, owner, id, true);
      this.checkRevision(row, body.expectedRevision);
      const entries = await this.entries(client, owner, id);
      const ids = validateRankingOrder(body.canonicalPlayerIds, entries.map(entry => entry.canonicalPlayerId));
      const baseline = await this.eligible(client, row, entries);
      // Positive temporary offset avoids UNIQUE collisions without deferred constraints.
      const offset = Math.max(0, ...entries.map(entry => entry.rank)) + 1;
      await client.query(`UPDATE ranking_set_entries e SET rank=e.rank+$3 FROM ranking_sets r
        WHERE r.id=e.ranking_set_id AND r.owner_user_id=$1 AND r.id=$2`, [owner, id, offset]);
      await client.query(`UPDATE ranking_set_entries e SET rank=x.ordinality::integer
        FROM unnest($3::text[]) WITH ORDINALITY x(id,ordinality),ranking_sets r
        WHERE e.canonical_player_id=x.id AND r.id=e.ranking_set_id AND r.owner_user_id=$1 AND r.id=$2`, [owner, id, ids]);
      await client.query("UPDATE ranking_sets SET revision=revision+1,updated_at=clock_timestamp() WHERE owner_user_id=$1 AND id=$2", [owner, id]);
      return this.detail(client, owner, id, undefined, baseline);
    }, true);
  }
  async delete(owner: string, id: string, revision: unknown) {
    return this.transaction(async client => {
      this.checkRevision(await this.owned(client, owner, id, true), revision);
      await client.query("DELETE FROM ranking_sets WHERE owner_user_id=$1 AND id=$2", [owner, id]);
    });
  }
}