import { createHash, randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import type { Pool, PoolClient } from "pg";
import { RankingSetError } from "./rankingSets";

/** No trusted account or ranking-set timezone exists. Publication days are therefore UTC.
 * The service intentionally accepts no request-selected date or timezone.
 */
export const RANKING_HISTORY_TIMEZONE = "UTC" as const;

const TIER_COLORS = [
  "#ef4444", "#f97316", "#eab308", "#22c55e",
  "#3b82f6", "#6366f1", "#a855f7", "#ec4899",
] as const;

export interface PublishedTier {
  id: string;
  name: string;
  color: string;
  order: number;
}

export interface PublishedEntry {
  canonicalPlayerId: string;
  overallRank: number;
  positionalRank: number;
  tier: PublishedTier | null;
  note?: string | null;
}

interface WorkingEntry {
  canonicalPlayerId: string;
  rank: number;
  tierId: string | null;
  position: string | null;
  note?: string | null;
}

interface WorkingTier {
  id: string;
  name: string;
}

export function utcPublicationDate(instant: Date): string {
  if (!Number.isFinite(instant.getTime())) throw new Error("Publication time must be valid.");
  return instant.toISOString().slice(0, 10);
}

/** Matches the current Rankings presentation: count the full canonical order by exact
 * position value, with missing positions sharing the UNK bucket.
 */
export function buildPublishedEntries(
  entries: readonly WorkingEntry[],
  tiers: readonly WorkingTier[] | null,
): PublishedEntry[] {
  const counts = new Map<string, number>();
  const tierSnapshots = new Map((tiers ?? []).map((tier, order) => [
    tier.id,
    { id: tier.id, name: tier.name, color: TIER_COLORS[order % TIER_COLORS.length], order },
  ]));
  return entries.map(entry => {
    const position = entry.position || "UNK";
    const positionalRank = (counts.get(position) ?? 0) + 1;
    counts.set(position, positionalRank);
    return {
      canonicalPlayerId: entry.canonicalPlayerId,
      overallRank: entry.rank,
      positionalRank,
      tier: entry.tierId === null ? null : tierSnapshots.get(entry.tierId) ?? null,
      ...(entry.note !== undefined ? { note: entry.note } : {}),
    };
  });
}

export function publishedContentHash(entries: readonly PublishedEntry[], tiers?: readonly WorkingTier[] | null): string {
  return createHash("sha256").update(JSON.stringify(tiers === undefined ? entries : { entries, tiers })).digest("hex");
}
const legacyContentHash = (entries: readonly PublishedEntry[]) =>
  publishedContentHash(entries.map(({ note: _note, ...entry }) => entry));

/** Preserve all legacy data. New writes never target the daily-overwrite tables. */
export const publicationSnapshotsSql = `(SELECT id,ranking_set_id,publication_date,published_at,
  source_revision,content_hash,NULL::jsonb AS tiers,true AS legacy FROM ranking_set_history
  UNION ALL SELECT id,ranking_set_id,publication_date,published_at,
  source_revision,content_hash,tiers,false AS legacy FROM ranking_publications)`;
export const publicationEntriesSql = `(SELECT history_snapshot_id AS publication_id,canonical_player_id,
  overall_rank,positional_rank,tier_id,tier_name,tier_color,tier_order,NULL::text AS note
  FROM ranking_set_history_entries UNION ALL SELECT publication_id,canonical_player_id,
  overall_rank,positional_rank,tier_id,tier_name,tier_color,tier_order,note FROM ranking_publication_entries)`;

export interface PublicationRow {
  snapshotId: string;
  publicationDate: string;
  publishedAt: Date;
  sourceRevision: number;
  playerCount: number;
  tiers: WorkingTier[] | null;
  legacy: boolean;
}

export const publicationSummary = (row: PublicationRow) => ({
  snapshotId: row.snapshotId, publicationDate: row.publicationDate,
  publishedAt: row.publishedAt.toISOString(), sourceRevision: row.sourceRevision,
  playerCount: row.playerCount,
});

export async function readRankingPublication(client: PoolClient, setId: string, snapshotId: string) {
  const row = (await client.query<PublicationRow>(`SELECT h.id AS "snapshotId",
    h.publication_date::text AS "publicationDate",h.published_at AS "publishedAt",
    h.source_revision AS "sourceRevision",h.tiers,h.legacy,
    (SELECT count(*)::integer FROM ${publicationEntriesSql} e WHERE e.publication_id=h.id) AS "playerCount"
    FROM ${publicationSnapshotsSql} h WHERE h.ranking_set_id=$1 AND h.id=$2`, [setId, snapshotId])).rows[0];
  if (!row) throw new RankingSetError(404, "Publication not found.");
  const entries = (await client.query<{
    canonicalPlayerId: string; rank: number; tierId: string | null; note: string | null;
    playerName: string; position: string | null; team: string | null;
    tierName: string | null; tierOrder: number | null;
  }>(`SELECT e.canonical_player_id AS "canonicalPlayerId",e.overall_rank AS rank,
    e.tier_id AS "tierId",e.note,p.display_name AS "playerName",p.position,p.nfl_team AS team,
    e.tier_name AS "tierName",e.tier_order AS "tierOrder"
    FROM ${publicationEntriesSql} e JOIN canonical_players p ON p.id=e.canonical_player_id
    WHERE e.publication_id=$1 ORDER BY e.overall_rank`, [snapshotId])).rows;
  // Legacy tables never captured empty/unused tiers. Reconstruct only recorded tier evidence.
  const legacyTiers = [...new Map(entries.filter(e => e.tierId !== null).map(e => [
    e.tierId!, { id: e.tierId!, name: e.tierName!, order: e.tierOrder! },
  ])).values()].sort((a, b) => a.order - b.order).map(({ id, name }) => ({ id, name }));
  return { row, tiers: row.legacy ? legacyTiers : row.tiers, entries };
}

export interface RankingHistoryPoint {
  snapshotId: string;
  publicationDate: string;
  publishedAt: string;
  sourceRevision: number;
  overallRank: number;
  positionalRank: number;
  tier: { id: string; name: string; color: string } | null;
  overallMovement: number | null;
  positionalMovement: number | null;
}

interface SnapshotPlayerRow {
  snapshotId: string;
  publicationDate: string;
  publishedAt: Date;
  sourceRevision: number;
  overallRank: number | null;
  positionalRank: number | null;
  tierId: string | null;
  tierName: string | null;
  tierColor: string | null;
}

/** Movement compares only with the immediately preceding published SET snapshot.
 * If the player was absent from that snapshot, both movement values are null.
 */
export function projectPlayerHistory(rows: readonly SnapshotPlayerRow[]): RankingHistoryPoint[] {
  const history: RankingHistoryPoint[] = [];
  let previous: SnapshotPlayerRow | undefined;
  for (const row of rows) {
    if (row.overallRank !== null && row.positionalRank !== null) {
      const priorPresent = previous !== undefined
        && previous.overallRank !== null
        && previous.positionalRank !== null;
      history.push({
        snapshotId: row.snapshotId,
        publicationDate: row.publicationDate,
        publishedAt: row.publishedAt.toISOString(),
        sourceRevision: row.sourceRevision,
        overallRank: row.overallRank,
        positionalRank: row.positionalRank,
        tier: row.tierId !== null && row.tierName !== null && row.tierColor !== null
          ? { id: row.tierId, name: row.tierName, color: row.tierColor }
          : null,
        overallMovement: priorPresent ? previous!.overallRank! - row.overallRank : null,
        positionalMovement: priorPresent ? previous!.positionalRank! - row.positionalRank : null,
      });
    }
    previous = row;
  }
  return history;
}

export interface RankingHistoryServiceDependencies {
  database: Pool;
  now: () => Date;
  createId: () => string;
}

export class RankingHistoryService {
  constructor(private readonly dependencies: RankingHistoryServiceDependencies) {}

  private async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.dependencies.database.connect();
    try {
      // READ COMMITTED is intentional: after waiting on the parent row lock, a
      // concurrent publisher must observe the snapshot committed by its predecessor.
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (["40001", "40P01"].includes((error as { code?: string }).code ?? "")) {
        throw new RankingSetError(409, "Concurrent change detected; reload and retry.");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async ownedSet(client: PoolClient, ownerUserId: string, setId: string, lock: boolean | "share") {
    const result = await client.query<{
      id: string;
      revision: number;
      tiers: WorkingTier[] | null;
    }>(`SELECT id,revision,tiers FROM ranking_sets
      WHERE owner_user_id=$1 AND id=$2${lock === "share" ? " FOR SHARE" : lock ? " FOR UPDATE" : ""}`, [ownerUserId, setId]);
    if (!result.rows[0]) throw new RankingSetError(404, "Ranking set not found.");
    return result.rows[0];
  }

  private async currentPublishedState(client: PoolClient, setId: string, rankingSet: {
    revision: number;
    tiers: WorkingTier[] | null;
  }) {
    const working = (await client.query<WorkingEntry>(`SELECT
      e.canonical_player_id AS "canonicalPlayerId",e.rank,e.tier_id AS "tierId",e.note,p.position
      FROM ranking_set_entries e
      JOIN canonical_players p ON p.id=e.canonical_player_id
      WHERE e.ranking_set_id=$1
      ORDER BY e.rank`, [setId])).rows;
    return {
      entries: buildPublishedEntries(working, rankingSet.tiers),
      revision: rankingSet.revision,
    };
  }

  async getRankingPublicationStatus(ownerUserId: string, setId: string) {
    return this.transaction(async client => {
      // A shared parent lock gives one consistent view of revision, tiers and entries,
      // and waits for autosave/publish writers without mutating the set.
      const rankingSet = await this.ownedSet(client, ownerUserId, setId, "share");
      const current = await this.currentPublishedState(client, setId, rankingSet);
      const latest = (await client.query<{
        publicationDate: string;
        publishedAt: Date;
        sourceRevision: number;
        contentHash: string;
        legacy: boolean;
      }>(`SELECT publication_date::text AS "publicationDate",published_at AS "publishedAt",
        source_revision AS "sourceRevision",content_hash AS "contentHash",legacy
        FROM ${publicationSnapshotsSql} h WHERE ranking_set_id=$1
        ORDER BY published_at DESC,source_revision DESC,id DESC LIMIT 1`, [setId])).rows[0];

      if (!latest) {
        return {
          rankingSetId: setId,
          currentRevision: current.revision,
          publicationDate: null,
          publishedAt: null,
          sourceRevision: null,
          status: "NO_PUBLICATION" as const,
          canPublish: true,
          timezone: RANKING_HISTORY_TIMEZONE,
        };
      }

      const changed = latest.contentHash !== (latest.legacy
        ? legacyContentHash(current.entries) : publishedContentHash(current.entries, rankingSet.tiers));
      const sameUtcDay = latest.publicationDate === utcPublicationDate(this.dependencies.now());
      const status = changed
        ? "UNPUBLISHED_CHANGES" as const
        : sameUtcDay
          ? "PUBLISHED_TODAY" as const
          : "PUBLISHED_OTHER_DAY" as const;
      return {
        rankingSetId: setId,
        currentRevision: current.revision,
        publicationDate: latest.publicationDate,
        publishedAt: latest.publishedAt.toISOString(),
        sourceRevision: latest.sourceRevision,
        status,
        canPublish: status !== "PUBLISHED_TODAY",
        timezone: RANKING_HISTORY_TIMEZONE,
      };
    });
  }

  async publishRankingSet(ownerUserId: string, setId: string, expectedRevision?: number) {
    return this.transaction(async client => {
      // This is the same parent-row lock used by autosave writes. It serializes the
      // persisted working-state read with autosave and all concurrent publishes.
      const rankingSet = await this.ownedSet(client, ownerUserId, setId, true);
      if (expectedRevision !== undefined && rankingSet.revision !== expectedRevision) {
        throw new RankingSetError(409, "Ranking set revision conflict; reload before publishing.");
      }
      const entries = (await this.currentPublishedState(client, setId, rankingSet)).entries;
      const contentHash = publishedContentHash(entries, rankingSet.tiers);
      const publishedAt = this.dependencies.now();
      const publicationDate = utcPublicationDate(publishedAt);
      const existing = (await client.query<{
        id: string;
        publishedAt: Date;
        sourceRevision: number;
        contentHash: string;
        legacy: boolean;
      }>(`SELECT id,published_at AS "publishedAt",source_revision AS "sourceRevision",
        content_hash AS "contentHash",legacy FROM ${publicationSnapshotsSql} h
        WHERE ranking_set_id=$1 ORDER BY published_at DESC,source_revision DESC,id DESC LIMIT 1`, [setId])).rows[0];

      if (existing && existing.contentHash === (existing.legacy ? legacyContentHash(entries) : contentHash)
        && utcPublicationDate(existing.publishedAt) === publicationDate) {
        return {
          snapshotId: existing.id,
          publicationDate,
          publishedAt: existing.publishedAt.toISOString(),
          sourceRevision: existing.sourceRevision,
          status: "unchanged" as const,
        };
      }

      const snapshotId = this.dependencies.createId();
      await client.query(`INSERT INTO ranking_publications
        (id,ranking_set_id,publication_date,published_at,source_revision,content_hash,tiers)
        VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [snapshotId, setId, publicationDate, publishedAt, rankingSet.revision, contentHash,
        rankingSet.tiers === null ? null : JSON.stringify(rankingSet.tiers)]);
      if (entries.length) {
        await client.query(`INSERT INTO ranking_publication_entries
          (publication_id,canonical_player_id,overall_rank,positional_rank,tier_id,tier_name,tier_color,tier_order,note)
          SELECT $1,x."canonicalPlayerId",x."overallRank",x."positionalRank",
            x."tierId",x."tierName",x."tierColor",x."tierOrder",x.note
          FROM jsonb_to_recordset($2::jsonb) AS x(
            "canonicalPlayerId" text,"overallRank" integer,"positionalRank" integer,
            "tierId" text,"tierName" text,"tierColor" text,"tierOrder" integer,note text
          )`, [snapshotId, JSON.stringify(entries.map(entry => ({
          canonicalPlayerId: entry.canonicalPlayerId,
          overallRank: entry.overallRank,
          positionalRank: entry.positionalRank,
          tierId: entry.tier?.id ?? null,
          tierName: entry.tier?.name ?? null,
          tierColor: entry.tier?.color ?? null,
          tierOrder: entry.tier?.order ?? null,
          note: entry.note ?? null,
        })))]);
      }
      return {
        snapshotId,
        publicationDate,
        publishedAt: publishedAt.toISOString(),
        sourceRevision: rankingSet.revision,
        status: "created" as const,
      };
    });
  }

  async getRankingPlayerHistory(ownerUserId: string, setId: string, playerId: string) {
    return this.transaction(async client => {
      await this.ownedSet(client, ownerUserId, setId, false);
      const rows = (await client.query<SnapshotPlayerRow>(`SELECT
        h.id AS "snapshotId",h.publication_date::text AS "publicationDate",
        h.published_at AS "publishedAt",h.source_revision AS "sourceRevision",
        e.overall_rank AS "overallRank",e.positional_rank AS "positionalRank",
        e.tier_id AS "tierId",e.tier_name AS "tierName",e.tier_color AS "tierColor"
        FROM ${publicationSnapshotsSql} h
        LEFT JOIN ${publicationEntriesSql} e
          ON e.publication_id=h.id AND e.canonical_player_id=$3
        WHERE h.ranking_set_id=$2
          AND EXISTS (SELECT 1 FROM ranking_sets r WHERE r.id=h.ranking_set_id AND r.owner_user_id=$1)
        ORDER BY h.published_at,h.source_revision,h.id`,
      [ownerUserId, setId, playerId])).rows;
      return {
        rankingSetId: setId,
        canonicalPlayerId: playerId,
        timezone: RANKING_HISTORY_TIMEZONE,
        history: projectPlayerHistory(rows),
      };
    });
  }

  async listPublications(ownerUserId: string, setId: string) {
    return this.transaction(async client => {
      await this.ownedSet(client, ownerUserId, setId, "share");
      const rows = (await client.query<PublicationRow>(`SELECT h.id AS "snapshotId",
        h.publication_date::text AS "publicationDate",h.published_at AS "publishedAt",
        h.source_revision AS "sourceRevision",
        (SELECT count(*)::integer FROM ${publicationEntriesSql} e WHERE e.publication_id=h.id) AS "playerCount"
        FROM ${publicationSnapshotsSql} h WHERE h.ranking_set_id=$1
        ORDER BY h.published_at DESC,h.source_revision DESC,h.id DESC`, [setId])).rows;
      return { rankingSetId: setId, publications: rows.map(publicationSummary) };
    });
  }

  async getPublication(ownerUserId: string, setId: string, snapshotId: string) {
    return this.transaction(async client => {
      await this.ownedSet(client, ownerUserId, setId, "share");
      const publication = await readRankingPublication(client, setId, snapshotId);
      return {
        rankingSetId: setId, publication: publicationSummary(publication.row),
        tiers: publication.tiers ?? [],
        entries: publication.entries.map(({ tierName: _name, tierOrder: _order, ...entry }) => ({
          ...entry, marketRank: null, marketValue: null, valueStatus: "UNAVAILABLE" as const,
        })),
      };
    });
  }
}

export function createRankingHistoryService(
  dependencies: Partial<RankingHistoryServiceDependencies> = {},
): RankingHistoryService {
  return new RankingHistoryService({
    database: dependencies.database ?? pool,
    now: dependencies.now ?? (() => new Date()),
    createId: dependencies.createId ?? randomUUID,
  });
}

const rankingHistoryService = createRankingHistoryService();

export const publishRankingSet = (ownerUserId: string, setId: string, expectedRevision?: number) =>
  rankingHistoryService.publishRankingSet(ownerUserId, setId, expectedRevision);

export const getRankingPublicationStatus = (ownerUserId: string, setId: string) =>
  rankingHistoryService.getRankingPublicationStatus(ownerUserId, setId);

export const getRankingPlayerHistory = (ownerUserId: string, setId: string, playerId: string) =>
  rankingHistoryService.getRankingPlayerHistory(ownerUserId, setId, playerId);

export const listRankingSetPublications = (owner: string, setId: string) =>
  rankingHistoryService.listPublications(owner, setId);
export const getRankingSetPublication = (owner: string, setId: string, snapshotId: string) =>
  rankingHistoryService.getPublication(owner, setId, snapshotId);