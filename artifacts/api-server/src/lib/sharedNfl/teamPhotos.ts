/** League team photos, kept apart from the league tables so nothing else depends on them. */
import { pool } from "@workspace/db";
import { ensureSharedNflSchema } from "./schema.js";

export async function saveTeamPhoto(teamId: string, leagueId: string, url: string): Promise<void> {
  try {
    if (!(await ensureSharedNflSchema())) return;
    await pool.query(
      `INSERT INTO league_team_photos (team_id, league_id, photo_url, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (team_id) DO UPDATE SET photo_url = EXCLUDED.photo_url, updated_at = now()`, [teamId, leagueId, url]);
  } catch { /* a missing photo is not worth an error */ }
}

/** teamId to photo URL for a league. Empty when none are stored. */
export async function teamPhotos(leagueId: string): Promise<Record<string, string>> {
  try {
    const rows = await pool.query<{ team_id: string; photo_url: string }>("SELECT team_id, photo_url FROM league_team_photos WHERE league_id = $1", [leagueId]);
    return Object.fromEntries(rows.rows.map((row) => [row.team_id, row.photo_url]));
  } catch {
    return {};
  }
}
