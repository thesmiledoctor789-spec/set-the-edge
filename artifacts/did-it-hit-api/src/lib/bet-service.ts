import { pool, type StoredBet, type PoolClient } from "@workspace/dih-db";
import type { BetInput, BetUpdate, LegInput } from "@workspace/dih-api-zod";
import { checkEligible } from "./records";
import { InputError } from "./season";
import { parlayOdds, parlayResult } from "./math";
import { enqueueEntry } from "./entry-queue";

type Client = PoolClient;
export async function transaction<T>(work: (client: Client) => Promise<T>) {
  const client = await pool.connect();
  try { await client.query("BEGIN"); const value = await work(client); await client.query("COMMIT"); return value; }
  catch (e) { await client.query("ROLLBACK"); throw e; }
  finally { client.release(); }
}
export async function audit(client: Client, id: number, field: string, oldValue: unknown, newValue: unknown, reason: string, changedBy = "admin") {
  const stringify = (v: unknown) => v == null ? null : typeof v === "string" ? v : JSON.stringify(v);
  await client.query("INSERT INTO bet_audit_log(bet_id,field,old_value,new_value,reason,changed_by) VALUES($1,$2,$3,$4,$5,$6)",[id,field,stringify(oldValue),stringify(newValue),reason,changedBy]);
}
function validUrl(value: string | null | undefined) {
  if (!value) return null;
  let url: URL;
  try { url = new URL(value); } catch { throw new InputError("Source links must be valid HTTPS URLs."); }
  if (url.protocol!=="https:" || url.username || url.password) throw new InputError("Source links must be public HTTPS URLs without credentials.");
  return url.toString();
}
function checkPrice(price: number | null | undefined, required=false) {
  if (price==null && !required) return;
  if (price==null || !Number.isFinite(price) || Math.abs(price)<100 || Math.abs(price)>1e9) throw new InputError("American odds must be +100 or higher, or -100 or lower (for example -110 or +150).");
}
const isoWithZone = (s: string) => /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(s) && Number.isFinite(+new Date(s));
export async function normalize(input: BetInput, isDemo=false, parentId: number | null=null, allowUnpriced=false) {
  if (!isoWithZone(input.posted_at)||!isoWithZone(input.commence_time)) throw new InputError("Posted and game times must be ISO timestamps with an explicit timezone (Z for UTC).");
  const eligible = await checkEligible(input.league,input);
  checkPrice(input.verified_odds,isDemo&&!allowUnpriced);
  if (!input.event_name.trim()||!input.selection.trim()||!input.market_key.trim()) throw new InputError("Game, market and selection cannot be blank.");
  if (input.bet_type==="parlay" && parentId!=null) throw new InputError("A parlay leg cannot itself be a parlay.");
  const result=input.result||"pending";
  if (result!=="pending" && +new Date(input.commence_time)>Date.now() && !isDemo) throw new InputError("A future game cannot be graded before it starts.");
  return {
    creator_id:input.creator_id, league:input.league, ...eligible, season_type:input.season_type,
    event_name:input.event_name.trim(), commence_time:new Date(input.commence_time),
    posted_at:new Date(input.posted_at), bet_type:input.bet_type, market_key:input.market_key.trim(),
    selection:input.selection.trim(), verified_odds:input.verified_odds??null,
    player_name:input.player_name?.trim()||null, line_point:input.line_point??null,side:input.side||null,
    source_url:validUrl(input.source_url),source_screenshot:validUrl(input.source_screenshot),
    notes:input.notes||"", is_parlay:input.bet_type==="parlay",parent_bet_id:parentId,
    line_status:"manual",result,settled_at:result==="pending"?null:new Date(),
    settlement_source:result==="pending"?null:"manual",is_demo:isDemo,
  };
}
export async function insertRow(client: Client, row: Awaited<ReturnType<typeof normalize>>) {
  // Columns originate exclusively in normalize(), never from request keys.
  const keys=Object.keys(row) as (keyof typeof row)[];
  const { rows }=await client.query<StoredBet>(`INSERT INTO bets(${keys.join(",")}) VALUES(${keys.map((_,i)=>`$${i+1}`).join(",")}) RETURNING *`,keys.map(k=>row[k]));
  return rows[0]!;
}
async function requireCreator(client: Client,id:number) {
  if (!Number.isSafeInteger(id)||id<1) throw new InputError("Choose a valid creator.");
  const found=await client.query("SELECT id FROM creators WHERE id=$1 AND active FOR SHARE",[id]);
  if (!found.rowCount) throw new InputError("Choose an active creator.");
}
export async function createPick(input: BetInput, isDemo=false) {
  let legs=input.legs||[];
  if (input.bet_type==="parlay" && (legs.length<2||legs.length>20)) throw new InputError("A parlay needs between 2 and 20 legs.");
  if (input.bet_type!=="parlay" && legs.length) throw new InputError("Only parlays can contain legs.");
  if (!isDemo && ((input.result && input.result!=="pending") || legs.some(l=>l.result && l.result!=="pending")) && !input.reason?.trim()) throw new InputError("Manual grading requires a public reason.");
  if (input.bet_type==="parlay") {
    // Validate the caller's parent fields too, even though canonical parent
    // timing/season is subsequently derived from the first/earliest leg.
    await normalize(input,isDemo);
    for (const leg of legs) if (leg.bet_type==="parlay") throw new InputError("Nested parlays are not supported.");
    legs=[...legs].sort((a,b)=>+new Date(a.commence_time)-+new Date(b.commence_time));
    const first=legs[0]!;
    input={...input,league:first.league,season:first.season,season_type:first.season_type,
      commence_time:first.commence_time,event_name:legs.map(l=>l.event_name).join(" / ").slice(0,300),
      verified_odds:parlayOdds(legs.map(l=>({...l,verified_odds:l.verified_odds??null,result:l.result||"pending"}))),
      result:parlayResult(legs.map(l=>({...l,verified_odds:l.verified_odds??null,result:l.result||"pending"}))) as BetInput["result"]};
  }
  const row=await normalize(input,isDemo);
  const childRows=await Promise.all(legs.map(leg=>normalize({...leg,creator_id:input.creator_id,posted_at:input.posted_at,reason:input.reason,
    source_url:input.source_url,source_screenshot:input.source_screenshot},isDemo,1)));
  return transaction(async client=>{
    await requireCreator(client,input.creator_id);
    const parent=await insertRow(client,row);
    const ids=parent.is_parlay?[]:[parent.id];
    await audit(client,parent.id,"created",null,{selection:row.selection,result:row.result,odds:row.verified_odds,posted_at:row.posted_at},input.reason?.trim()||(isDemo?"Fictional demonstration data; no API verification.":"Manual pick entry."));
    for (const childRow of childRows) {
      const child=await insertRow(client,{...childRow,parent_bet_id:parent.id});
      ids.push(child.id);
      await audit(client,child.id,"created",null,{selection:child.selection,result:child.result,odds:child.verified_odds},input.reason?.trim()||"Manual parlay leg entry.");
    }
    if(!isDemo)await enqueueEntry(client,ids);
    return parent.id;
  });
}
const editFields = ["creator_id","league","sport_key","season","season_type","event_name","commence_time","posted_at",
  "bet_type","market_key","selection","verified_odds","player_name","line_point","side",
  "source_url","source_screenshot","notes","result"] as const;
function comparable(v:unknown) { return v instanceof Date?v.toISOString():JSON.stringify(v); }
export async function updatePick(id:number, patch:BetUpdate) {
  return transaction(async client=>{
    const locked=(await client.query<StoredBet>("SELECT * FROM bets WHERE id=$1 OR id=(SELECT parent_bet_id FROM bets WHERE id=$1) ORDER BY id FOR UPDATE",[id])).rows;
    const old=locked.find(b=>b.id===id);
    if (!old) throw new InputError("Pick record not found.",404);
    if (old.deleted_at) throw new InputError("This pick was removed. Its public record is retained.",409);
    const parent=old.parent_bet_id ? locked.find(b=>b.id===old.parent_bet_id) : undefined;
    const isLocked=old.locked||Boolean(old.commence_time && +old.commence_time<=Date.now())||Boolean(parent?.commence_time && +parent.commence_time<=Date.now());
    const reason=patch.reason?.trim()||"";
    if(patch.units!==undefined){
      if(!reason||Math.abs(patch.units*10-Math.round(patch.units*10))>1e-8)throw new InputError("Changing units requires a public reason and one-decimal stake.");
      await audit(client,id,"units",old.units,patch.units,reason);
      await client.query("UPDATE bets SET units=$2 WHERE id=$1",[id,patch.units]);
    }
    if ((isLocked||patch.result!==undefined)&&!reason) throw new InputError("A public reason is required for grading or changing a locked pick.");
    if (old.import_key) {
      if(Object.keys(patch).some(k=>!["result","notes","reason","units"].includes(k)))throw new InputError("Imported picks allow only result/notes/units corrections. Use matching review for game corrections; verified prices and the original reference result cannot be edited manually.");
      for(const field of ["result","notes"] as const)if(patch[field]!==undefined && patch[field]!==old[field]){
        await audit(client,id,field,old[field],patch[field],reason);
        await client.query(`UPDATE bets SET ${field}=$2 WHERE id=$1`,[id,patch[field]]);
      }
      if(patch.result!==undefined) await client.query("UPDATE bets SET settled_at=$2,settlement_source='manual import' WHERE id=$1",[id,patch.result==="pending"?null:new Date()]);
      return id;
    }
    if(old.automation_status!=="manual"&&patch.verified_odds!==undefined)
      throw new InputError("API-verified prices cannot be edited manually. Edit the selection to queue a fresh lookup.");
    if ((patch.bet_type==="parlay")!==old.is_parlay && patch.bet_type!==undefined) throw new InputError("A single bet cannot be converted to/from a parlay; create a new pick.");
    if (old.parent_bet_id && (patch.creator_id!==undefined||patch.posted_at!==undefined)) throw new InputError("Parlay legs share their creator and posted time with the parent.");
    if (old.is_parlay) {
      const structural=["league","season","season_type","commence_time","event_name","market_key","verified_odds","result","posted_at","creator_id"];
      if (structural.some(k=>k in patch && comparable(patch[k as keyof BetUpdate])!==comparable(old[k as keyof StoredBet]))) throw new InputError("Edit or grade the individual parlay legs. Parent timing, season, odds and result are derived from its legs.");
    }
    const candidate={...old,...patch,posted_at:patch.posted_at||old.posted_at.toISOString(),commence_time:patch.commence_time||old.commence_time?.toISOString()} as BetInput;
    const normalized=await normalize(candidate,false,old.parent_bet_id,true);
    if (patch.creator_id!==undefined) await requireCreator(client,patch.creator_id);
    const changes: Record<string,unknown>={};
    for (const key of editFields) {
      if (comparable(old[key])!==comparable(normalized[key])) {
        changes[key]=normalized[key];
        await audit(client,id,key,old[key],normalized[key],reason||"Manual correction before game start.");
      }
    }
    if (Object.keys(changes).length===0) return id;
    if ("result" in changes) {
      changes.settled_at=normalized.settled_at; changes.settlement_source=normalized.settlement_source;
    }
    const keys=Object.keys(changes);
    await client.query(`UPDATE bets SET ${keys.map((k,i)=>`${k}=$${i+2}`).join(",")} WHERE id=$1`,[id,...keys.map(k=>changes[k])]);
    if(!old.is_demo&&!old.is_parlay&&["league","season","season_type","event_name","commence_time","posted_at","market_key","selection","player_name","line_point","side"].some(k=>k in changes)){
      await client.query("UPDATE bets SET event_id=NULL,closing_odds=NULL,clv_pct=NULL,automatic_result=NULL,settlement_review_status=NULL WHERE id=$1",[id]);
      await enqueueEntry(client,[id]);
    }
    if (old.parent_bet_id) {
      const legs=(await client.query<StoredBet>("SELECT * FROM bets WHERE parent_bet_id=$1 ORDER BY commence_time,id",[old.parent_bet_id])).rows;
      const first=legs[0]!;
      const parentOld=parent!;
      const result=parlayResult(legs), odds=parlayOdds(legs);
      const updates={result, verified_odds:odds, commence_time:first.commence_time,league:first.league,sport_key:first.sport_key,season:first.season,season_type:first.season_type,
        event_name:legs.map(l=>l.event_name).join(" / ").slice(0,300)};
      for (const [key,value] of Object.entries(updates)) if (comparable(parentOld[key as keyof StoredBet])!==comparable(value)) {
        await audit(client,parentOld.id,key,parentOld[key as keyof StoredBet],value,reason||"Recalculated from parlay legs.","system");
      }
      await client.query("UPDATE bets SET result=$2,verified_odds=$3,commence_time=$4,league=$5,sport_key=$6,season=$7,season_type=$8,event_name=$9,settled_at=$10,settlement_source=$11 WHERE id=$1",
        [parentOld.id,result,odds,first.commence_time,first.league,first.sport_key,first.season,first.season_type,updates.event_name,result==="pending"?null:new Date(),result==="pending"?null:"manual legs"]);
    }
    return id;
  });
}
export async function deletePick(id:number,reason:string) {
  if (!reason.trim()) throw new InputError("A public reason is required to remove a pick.");
  await transaction(async client=>{
    const old=(await client.query<StoredBet>("SELECT * FROM bets WHERE id=$1 FOR UPDATE",[id])).rows[0];
    if (!old) throw new InputError("Pick record not found.",404);
    if (old.parent_bet_id) throw new InputError("Void a parlay leg instead of removing it, or remove the entire parlay.");
    if (old.deleted_at) throw new InputError("This pick was already removed.",409);
    const rows=(await client.query<StoredBet>("UPDATE bets SET deleted_at=now() WHERE id=$1 OR parent_bet_id=$1 RETURNING *",[id])).rows;
    for (const row of rows) await audit(client,row.id,"deleted_at",null,row.deleted_at,reason);
  });
}
export type { LegInput };
