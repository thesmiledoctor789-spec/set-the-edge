import type { Request } from "express";
import { pool } from "@workspace/dih-db";
import { authenticated } from "./auth";
import { InputError } from "./season";
import { suiteUser } from "./suite-auth";
export async function creatorIdentity(req:Request,requested?:number) {
  if(await authenticated(req)){
    if(!requested)return {admin:true,creator:null};
    const creator=(await pool.query("SELECT * FROM creators WHERE id=$1 AND active",[requested])).rows[0];
    if(!creator)throw new InputError("Choose an active creator.",404);
    return {admin:true,creator};
  }
  // A creator can be signed in through the original Replit login or through their
  // Set the Edge account. Suite ids are prefixed so the two can never collide.
  const suite=req.user?null:await suiteUser(req);
  const who=req.user??(suite?{id:`clerk:${suite.id}`,email:suite.email}:null);
  if(!who)throw new InputError("Log in to your creator account.",401);
  const email=who.email?.toLowerCase().trim();
  if(!email)return {admin:false,creator:null};
  // Re-check the allowlist every request: revocation takes effect immediately,
  // even for an existing session. A previously linked identity cannot be replaced.
  const creator=(await pool.query(`SELECT c.* FROM creators c JOIN creator_emails e ON e.creator_id=c.id
    WHERE e.email=$1 AND c.active AND c.creator_access_enabled AND (e.user_id IS NULL OR e.user_id=$2)`,
    [email,who.id])).rows[0];
  if(requested&&creator&&creator.id!==requested)throw new InputError("You cannot access another creator.",403);
  if(creator){
    const bound=await pool.query("UPDATE creator_emails SET user_id=$2 WHERE email=$1 AND (user_id IS NULL OR user_id=$2) RETURNING email",[email,who.id]);
    if(!bound.rowCount)throw new InputError("Creator access is linked to another account.",403);
  }
  return {admin:false,creator:creator||null};
}
export async function requireCreatorIdentity(req:Request,requested?:number) {
  const value=await creatorIdentity(req,requested);
  if(!value.creator)throw new InputError("Creator access has not been granted. Ask the admin to add your verified email.",403);
  return value;
}
