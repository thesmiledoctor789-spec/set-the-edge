import { Router } from "express";
import { pool } from "@workspace/dih-db";
import { PostCreatorPickBody, UpdateOwnProfileBody, SaveCreatorAccessBody, RequestAvatarUploadBody } from "@workspace/dih-api-zod";
import { sameOrigin, requireAdmin } from "../lib/auth";
import { creatorIdentity, requireCreatorIdentity } from "../lib/creator-access";
import { entryData, entryMarkets, entryBooks, entryRoster, postLivePick } from "../lib/creator-entry";
import { InputError } from "../lib/season";
import { joinBets, publicBet, betDetail, type BetRow } from "../lib/records";
import { transaction } from "../lib/bet-service";
import { ObjectStorageService } from "../lib/objectStorage";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { publicCreator } from "../lib/creator-profile";

const router=Router(),storage=new ObjectStorageService();
const id=(v:unknown)=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<1)throw new InputError("Invalid creator.");return n;};
router.use("/creator",sameOrigin,(_req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.get("/creator/workspace",async(req,res)=>{
  const {admin,creator}=await creatorIdentity(req,req.query.creator_id?id(req.query.creator_id):undefined);
  const picks=creator?(await pool.query<BetRow>(`${joinBets} WHERE b.creator_id=$1 AND b.parent_bet_id IS NULL ORDER BY b.posted_at DESC,b.id DESC`,[creator.id])).rows.map(publicBet):[];
  res.json({admin,creator:creator?publicCreator(creator):null,picks});
});
router.get("/creator/schedule",async(req,res)=>{
  const identity=await creatorIdentity(req);
  if(!identity.admin&&!identity.creator)throw new InputError("Creator access required.",403);
  const data=await entryData(),week=req.query.week?Number(req.query.week):data.current_week;
  if(!Number.isInteger(week)||week<1||week>22)throw new InputError("Choose a valid week.");
  res.json({season:data.season,current_week:data.current_week,games:data.games.filter(g=>g.week===week),markets:entryMarkets,books:entryBooks});
});
router.get("/creator/roster",async(req,res)=>{
  const identity=await creatorIdentity(req);
  if(!identity.admin&&!identity.creator)throw new InputError("Creator access required.",403);
  res.json(await entryRoster(String(req.query.game_id||"")));
});
router.post("/creator/picks",async(req,res)=>{
  const input=PostCreatorPickBody.parse(req.body),identity=await requireCreatorIdentity(req,input.creator_id);
  const pickId=await postLivePick(identity.creator.id,input,identity.admin?"admin":`creator:${identity.creator.id}`,
    identity.admin?undefined:{userId:req.user!.id,email:req.user!.email!.toLowerCase().trim()});
  res.status(201).json((await betDetail(pickId,true)).bet);
});
router.get("/admin/creators/:id/access",sameOrigin,requireAdmin,async(req,res)=>{
  const cid=id(req.params.id),creator=(await pool.query("SELECT creator_access_enabled FROM creators WHERE id=$1",[cid])).rows[0];
  if(!creator)throw new InputError("Creator not found.",404);
  res.set("Cache-Control","no-store").json({enabled:creator.creator_access_enabled,emails:(await pool.query("SELECT email FROM creator_emails WHERE creator_id=$1 ORDER BY email",[cid])).rows.map(r=>r.email)});
});
router.put("/admin/creators/:id/access",sameOrigin,requireAdmin,async(req,res)=>{
  const cid=id(req.params.id),input=SaveCreatorAccessBody.parse(req.body);
  const emails=[...new Set(input.emails.map(e=>e.trim().toLowerCase()))];
  await transaction(async c=>{
    if(!(await c.query("SELECT id FROM creators WHERE id=$1 FOR UPDATE",[cid])).rowCount)throw new InputError("Creator not found.",404);
    if((await c.query("SELECT 1 FROM creator_emails WHERE email=ANY($1::text[]) AND creator_id<>$2",[emails,cid])).rowCount)throw new InputError("An email is already assigned to another creator.",409);
    await c.query("DELETE FROM creator_emails WHERE creator_id=$1 AND NOT(email=ANY($2::text[]))",[cid,emails]);
    for(const email of emails)await c.query("INSERT INTO creator_emails(email,creator_id) VALUES($1,$2) ON CONFLICT(email) DO NOTHING",[email,cid]);
    await c.query("UPDATE creators SET creator_access_enabled=$2 WHERE id=$1",[cid,input.enabled&&emails.length>0]);
  });
  res.set("Cache-Control","no-store").json({emails,enabled:input.enabled&&emails.length>0});
});
router.post("/creator/avatar-upload",async(req,res)=>{
  const input=RequestAvatarUploadBody.parse(req.body),{creator}=await requireCreatorIdentity(req,input.creator_id);
  const upload_url=await storage.getObjectEntityUploadURL(),object_path=storage.normalizeObjectEntityPath(upload_url.split("?")[0]);
  await pool.query("INSERT INTO creator_avatar_uploads(object_path,creator_id) VALUES($1,$2)",[object_path,creator.id]);
  res.json({upload_url,object_path});
});
router.patch("/creator/profile",async(req,res)=>{
  const input=UpdateOwnProfileBody.parse(req.body),{creator}=await requireCreatorIdentity(req,input.creator_id);
  if(!input.name.trim())throw new InputError("Display name cannot be blank.");
  let avatar=creator.avatar;
  if(input.avatar_path){
    if(!(await pool.query("SELECT 1 FROM creator_avatar_uploads WHERE object_path=$1 AND creator_id=$2 AND NOT completed AND created_at>now()-interval '1 hour'",[input.avatar_path,creator.id])).rowCount)
      throw new InputError("Upload not found for this creator.",403);
    const file=await storage.getObjectEntityFile(input.avatar_path),[meta]=await file.getMetadata();
    if(Number(meta.size)>5*1024*1024)throw new InputError("Profile pictures must be 5MB or smaller.");
    const [bytes]=await file.download();
    const processor=sharp(bytes,{limitInputPixels:25000000}).rotate();
    const metadata=await processor.metadata();
    if(!["jpeg","png","webp"].includes(metadata.format||""))throw new InputError("Choose a JPG, PNG, or WebP image.");
    const resized=await processor.resize(400,400,{fit:"cover"}).webp({quality:85}).toBuffer();
    // Final bytes have a new name: the original presigned URL cannot overwrite them.
    const target=file.bucket.file(`${file.name}-final-${randomUUID()}.webp`);
    await target.save(resized,{resumable:false,metadata:{contentType:"image/webp"}});
    avatar=storage.normalizeObjectEntityPath(`https://storage.googleapis.com/${target.bucket.name}/${target.name}`);
    await pool.query("UPDATE creator_avatar_uploads SET completed=true WHERE object_path=$1",[input.avatar_path]);
    await file.delete().catch(()=>{});
  }
  res.json(publicCreator((await pool.query("UPDATE creators SET name=$2,avatar=$3 WHERE id=$1 RETURNING *",[creator.id,input.name.trim(),avatar])).rows[0]));
});
router.get("/creator/avatar/:id",async(req,res)=>{
  const creator=(await pool.query("SELECT avatar FROM creators WHERE id=$1",[id(req.params.id)])).rows[0];
  if(!creator?.avatar?.startsWith("/objects/"))throw new InputError("Profile picture not found.",404);
  const file=await storage.getObjectEntityFile(creator.avatar);
  res.set("Cache-Control","public,max-age=300").type("webp");
  file.createReadStream().on("error",()=>res.destroy()).pipe(res);
});
export default router;
