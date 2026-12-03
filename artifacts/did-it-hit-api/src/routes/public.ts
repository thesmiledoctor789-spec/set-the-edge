import { Router } from "express";
import { pool } from "@workspace/dih-db";
import { brand } from "../lib/brand";
import { betDetail, breakdown, filteredBets, leagueConfigs, publicBet, summary, visiblePick } from "../lib/records";
import { InputError } from "../lib/season";
import { sharePage } from "../lib/share-page";
import { publicCreator } from "../lib/creator-profile";

const router = Router();
router.use((_req,res,next)=>{ res.set("Cache-Control","no-store"); next(); });
router.get("/config", async (_req,res)=>{
  const demo = await pool.query(`SELECT count(*)::int AS count FROM bets b WHERE b.is_demo AND b.parent_bet_id IS NULL AND b.deleted_at IS NULL AND ${visiblePick}`);
  res.json({...brand, leagues:await leagueConfigs(),demo_count:demo.rows[0].count});
});
router.get("/share/creators/:slug",async (req,res)=>{
  const creator=(await pool.query("SELECT id,name,slug FROM creators WHERE slug=$1",[req.params.slug])).rows[0];
  if(!creator) throw new InputError("Creator not found.",404);
  const bets=await filteredBets({creator_id:creator.id});
  const summaryText=`${bets.length} tracked pick${bets.length===1?"":"s"} in the public record.`;
  const canonical=`/creators/${encodeURIComponent(creator.slug)}`;
  res.set("Cache-Control","public, max-age=300");
  res.type("html").send(sharePage({
    title:`${creator.name} — ${brand.name}`,
    description:`${summaryText} View the picks, results, and verified prices for ${creator.name}.`,
    canonical:canonical,
    request:req,
  }));
});
router.get("/share/weeks/:league/:season/:seasonType/:week",async (req,res)=>{
  const {league,season,seasonType}=req.params;
  const week=Number(req.params.week);
  if(!["NFL","NBA","MLB","NHL","WNBA"].includes(league)) throw new InputError("Unsupported league.");
  if(!/^\d{4}(-\d{2})?$/.test(season)) throw new InputError("Invalid season.");
  if(!["regular","postseason"].includes(seasonType)) throw new InputError("Invalid season type.");
  if(!Number.isSafeInteger(week)||week<1||week>60) throw new InputError("Week must be a whole number from 1 to 60.");
  const bets=await filteredBets({league,season,season_type:seasonType,week});
  const phase=seasonType==="postseason"?"postseason":"regular season";
  const canonical=`/weeks/${encodeURIComponent(league)}/${encodeURIComponent(season)}/${seasonType}/${week}`;
  res.set("Cache-Control","public, max-age=300");
  res.type("html").send(sharePage({
    title:`${league} ${season} ${phase}, Week ${week} — ${brand.name}`,
    description:`${bets.length} public pick${bets.length===1?"":"s"} for ${league} ${season} ${phase}, Week ${week}. View records, results, and recorded prices.`,
    canonical,
    request:req,
  }));
});
router.get("/share/bets/:id",async (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1) throw new InputError("Invalid pick ID.");
  const detail=await betDetail(id);
  const bet=detail.bet;
  const description=[bet.creator_name,bet.event_name,bet.verified_odds==null?"price pending":`price ${bet.verified_odds>0?"+":""}${bet.verified_odds}`]
    .filter(Boolean).join(" · ");
  res.set("Cache-Control","public, max-age=300").type("html").send(sharePage({
    title:`${bet.selection} — ${brand.name}`,
    description:`${description}. Public pick record with result, source, and change history.`,
    canonical:`/bets/${id}`,
    request:req,
  }));
});
router.get("/creators",async (_req,res)=>{
  res.json((await pool.query("SELECT * FROM creators ORDER BY name")).rows.map(publicCreator));
});
router.get("/leaderboard",async (req,res)=>{
  const rows = await filteredBets(req.query);
  const creators = (await pool.query("SELECT * FROM creators WHERE active ORDER BY name")).rows;
  const minimum = Number(req.query.min_bets||0);
  if (!Number.isSafeInteger(minimum)||minimum<0) throw new InputError("Minimum picks must be a nonnegative integer.");
  res.json(creators.map(creator=>({creator:publicCreator(creator),...summary(rows.filter(b=>b.creator_id===creator.id))}))
    .filter(r=>r.metrics.settled>=minimum).sort((a,b)=>b.metrics.profit-a.metrics.profit));
});
router.get("/creators/:slug",async (req,res)=>{
  const creator = (await pool.query("SELECT * FROM creators WHERE slug=$1",[req.params.slug])).rows[0];
  if (!creator) throw new InputError("Creator not found.",404);
  const bets = await filteredBets({...req.query, creator_id:creator.id});
  res.json({creator:publicCreator(creator),...summary(bets),bets:bets.map(publicBet),by_league:breakdown(bets,"league"),by_type:breakdown(bets,"bet_type"),monthly:breakdown(bets,"month")});
});
router.get("/bets",async (req,res)=>res.json((await filteredBets(req.query)).map(publicBet)));
router.get("/bets/:id",async (req,res)=>{
  const id=Number(req.params.id);
  if (!Number.isSafeInteger(id)||id<1) throw new InputError("Invalid pick ID.");
  res.json(await betDetail(id));
});
export default router;
