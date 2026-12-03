import { Router } from "express";
import { pool } from "@workspace/dih-db";
import { CreateBetBody, UpdateBetBody, DeleteBetBody, CreateCreatorBody, UpdateCreatorBody, ClearDemoBody } from "@workspace/dih-api-zod";
import { requireAdmin, sameOrigin } from "../lib/auth";
import { betDetail,joinBets,publicBet,type BetRow } from "../lib/records";
import { InputError } from "../lib/season";
import { createPick, updatePick, deletePick, transaction } from "../lib/bet-service";
import { PreviewCsvImportBody, CommitCsvImportBody } from "@workspace/dih-api-zod";
import { previewImport, commitImport } from "../lib/csv-import";
import { CorrectVerificationBody, RunVerificationBody, UpdateVerificationLimitsBody } from "@workspace/dih-api-zod";
import { saveCreditLimits } from "../lib/verification-limits";
import { correctMatch, dryRun, latestReport } from "../lib/game-matching";
import { cachedDetails, startVerification } from "../lib/line-verification";
import { ApproveJobBody, ReviewSettlementBody, UpdateMovementBody } from "@workspace/dih-api-zod";
import { approveJob, jobsState, queueSettlement, setMovement } from "../lib/jobs-store";
import { reviewSettlement } from "../lib/settlement";
import { publicCreator } from "../lib/creator-profile";

const router=Router();
router.use(sameOrigin,requireAdmin);
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.get("/bets",async(_req,res)=>res.json((await pool.query<BetRow>(`${joinBets} WHERE b.parent_bet_id IS NULL AND b.deleted_at IS NULL ORDER BY b.posted_at DESC,b.id DESC`)).rows.map(publicBet)));
router.get("/jobs",async(_req,res)=>res.json(await jobsState()));
router.post("/jobs/:id/approve",async(req,res)=>res.json(await approveJob(idOf(req.params.id),ApproveJobBody.parse(req.body).approved_credits)));
router.post("/jobs/settle",async(_req,res)=>res.json(await queueSettlement()));
router.post("/jobs/regrade",async(_req,res)=>res.json(await queueSettlement(true)));
router.put("/jobs/movement",async(req,res)=>res.json(await setMovement(UpdateMovementBody.parse(req.body).enabled)));
router.post("/settlement/:id/review",async(req,res)=>{
  const input=ReviewSettlementBody.parse(req.body);
  res.json(await reviewSettlement(idOf(req.params.id),input.result,input.reason));
});
router.get("/verification",async(_req,res)=>res.json(await latestReport()));
router.put("/verification/limits",async(req,res)=>res.json(await saveCreditLimits(UpdateVerificationLimitsBody.parse(req.body))));
router.post("/verification/dry-run",async(_req,res)=>res.json(await dryRun()));
router.post("/verification/correct",async(req,res)=>res.json(await correctMatch(CorrectVerificationBody.parse(req.body))));
router.post("/verification/run",async(req,res)=>res.json(await startVerification(RunVerificationBody.parse(req.body))));
router.get("/verification/cache/:betId",async(req,res)=>res.json(await cachedDetails(idOf(req.params.betId))));
router.post("/imports/preview",async(req,res)=>res.json(await previewImport(PreviewCsvImportBody.parse(req.body))));
router.post("/imports",async(req,res)=>res.status(201).json(await commitImport(CommitCsvImportBody.parse(req.body))));
router.get("/imports",async(_req,res)=>res.json((await pool.query("SELECT * FROM import_batches ORDER BY imported_at DESC,id DESC LIMIT 100")).rows));
function idOf(raw:unknown) {
  const id=Number(raw);
  if (!Number.isSafeInteger(id)||id<1) throw new InputError("Invalid ID.");
  return id;
}
function platformUrl(raw:string|undefined) {
  if (!raw) return "";
  try { const url=new URL(raw); if(url.protocol==="https:"&&!url.username&&!url.password) return url.toString(); } catch { /* Invalid URLs return a specific error. */ }
  throw new InputError("Platform link must be a valid HTTPS URL.");
}
router.post("/creators",async (req,res)=>{
  const parsed=CreateCreatorBody.parse(req.body);
  if (!parsed.name.trim()) throw new InputError("Creator name cannot be blank.");
  const creator=(await pool.query("INSERT INTO creators(name,slug,handle,platform_url,bio,active,youtube_url,patreon_url,x_url,backfill_floor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
    [parsed.name.trim(),parsed.slug,parsed.handle||"",platformUrl(parsed.platform_url),parsed.bio||"",parsed.active??true,platformUrl(parsed.youtube_url),platformUrl(parsed.patreon_url),platformUrl(parsed.x_url),parsed.backfill_floor??2026])).rows[0];
  res.status(201).json(publicCreator(creator));
});
router.patch("/creators/:id",async (req,res)=>{
  const data=UpdateCreatorBody.parse(req.body);
  if (!data.name.trim()) throw new InputError("Creator name cannot be blank.");
  const creator=(await pool.query("UPDATE creators SET name=$2,slug=$3,handle=$4,platform_url=$5,bio=$6,active=$7,youtube_url=$8,patreon_url=$9,x_url=$10,backfill_floor=$11 WHERE id=$1 RETURNING *",
    [idOf(req.params.id),data.name.trim(),data.slug,data.handle||"",platformUrl(data.platform_url),data.bio||"",data.active??true,platformUrl(data.youtube_url),platformUrl(data.patreon_url),platformUrl(data.x_url),data.backfill_floor??2026])).rows[0];
  if (!creator) throw new InputError("Creator not found.",404);
  res.json(publicCreator(creator));
});
router.delete("/creators/:id",async (req,res)=>{
  const id=idOf(req.params.id);
  const message=await transaction(async client=>{
    const creator=(await client.query("SELECT * FROM creators WHERE id=$1 FOR UPDATE",[id])).rows[0];
    if (!creator) throw new InputError("Creator not found.",404);
    const count=await client.query("SELECT 1 FROM bets WHERE creator_id=$1 LIMIT 1",[id]);
    if (count.rowCount) {
      await client.query("UPDATE creators SET active=false WHERE id=$1",[id]);
      return "Creator deactivated. Existing pick records and edit history are preserved.";
    }
    await client.query("DELETE FROM creators WHERE id=$1",[id]);
    return "Empty creator removed.";
  });
  res.json({message});
});
router.post("/bets",async (req,res)=>{
  const id=await createPick(CreateBetBody.parse(req.body));
  res.status(201).json(await betDetail(id,true));
});
router.patch("/bets/:id",async (req,res)=>{
  const id=await updatePick(idOf(req.params.id),UpdateBetBody.parse(req.body));
  res.json(await betDetail(id,true));
});
router.delete("/bets/:id",async (req,res)=>{
  await deletePick(idOf(req.params.id),DeleteBetBody.parse(req.body).reason);
  res.json({message:"Pick removed from records. The original record and public edit history are retained."});
});
router.delete("/demo",async (req,res)=>{
  ClearDemoBody.parse(req.body);
  await transaction(async client=>{
    await client.query("DELETE FROM bet_audit_log WHERE bet_id IN (SELECT id FROM bets WHERE is_demo)");
    await client.query("DELETE FROM bets WHERE is_demo");
    await client.query("DELETE FROM creators c WHERE is_demo AND NOT EXISTS(SELECT 1 FROM bets b WHERE b.creator_id=c.id)");
    await client.query("UPDATE creators SET is_demo=false WHERE is_demo");
    await client.query("INSERT INTO settings(key,value) VALUES('demo_cleared','true'::jsonb) ON CONFLICT(key) DO UPDATE SET value='true'::jsonb");
  });
  res.json({message:"Demo picks removed. Real picks and their creators were not deleted."});
});
export default router;
