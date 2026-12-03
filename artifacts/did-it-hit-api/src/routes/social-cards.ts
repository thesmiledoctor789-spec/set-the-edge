import { Router } from "express";
import { pool } from "@workspace/dih-db";
import { requireAdmin, sameOrigin } from "../lib/auth";
import { brand } from "../lib/brand";
import { filteredBets, publicBet } from "../lib/records";
import { InputError } from "../lib/season";
import { socialCardStats } from "../lib/social-cards";

const router = Router();
router.use(sameOrigin, requireAdmin);
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

router.get("/options", async (_req, res) => {
  const [creators, seasons] = await Promise.all([
    pool.query("SELECT id,name,slug FROM creators ORDER BY name"),
    pool.query(`SELECT season,season_type,
      array_agg(DISTINCT week ORDER BY week) FILTER (WHERE week IS NOT NULL) AS weeks
      FROM bets WHERE league='NFL' AND parent_bet_id IS NULL AND deleted_at IS NULL
      GROUP BY season,season_type ORDER BY season DESC,season_type DESC`),
  ]);
  res.json({ creators: creators.rows, seasons: seasons.rows.map(s => ({ ...s, weeks: s.weeks ?? [] })), site_url: brand.site_url });
});

router.get("/", async (req, res) => {
  const creatorId = Number(req.query.creator_id);
  const season = req.query.season;
  const seasonType = req.query.season_type;
  const week = Number(req.query.week);
  if (!Number.isSafeInteger(creatorId) || creatorId < 1) throw new InputError("Choose a creator.");
  if (typeof season !== "string" || !/^\d{4}$/.test(season)) throw new InputError("Choose an NFL season.");
  if (seasonType !== "regular" && seasonType !== "postseason") throw new InputError("Choose regular season or postseason.");
  if (!Number.isSafeInteger(week) || week < 1 || week > 60) throw new InputError("Choose a valid week.");
  const creator = (await pool.query("SELECT id,name,slug FROM creators WHERE id=$1", [creatorId])).rows[0];
  if (!creator) throw new InputError("Creator not found.", 404);
  // One query/snapshot for both summaries. These are the creator page's exact
  // filters and calculations, not a separate approximation of ledger returns.
  const bets = await filteredBets({ creator_id: creatorId, league: "NFL", season, season_type: seasonType });
  const stats = socialCardStats(bets, week);
  res.json({
    creator, season, season_type: seasonType, week, site_url: brand.site_url,
    ...stats, week_bets: stats.week_bets.map(publicBet),
  });
});

export default router;
