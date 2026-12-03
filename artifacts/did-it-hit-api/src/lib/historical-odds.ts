import { createHash } from "node:crypto";
import { pool } from "@workspace/dih-db";
import { normalizePlayer, similarity } from "./nfl-adapter";
import { InputError } from "./season";
import type { Usage } from "./verification-types";
import { oddsKey } from "./odds-key";

export class CreditLimitError extends InputError {
  constructor(cap:number){super(`Credit cap reached (${cap}). Paused before the next paid request; cached responses and completed picks are retained.`,409);}
}

export interface Outcome { name:string; description?:string; price:number; point?:number }
export interface Book { key:string; title:string; markets:{key:string; outcomes:Outcome[]}[] }
export interface OddsEvent { id:string; home_team:string; away_team:string; commence_time:string; bookmakers?:Book[] }
export interface Snapshot<T> { timestamp:string; data:T; previous_timestamp?:string; next_timestamp?:string }
export interface Price { book:string; title:string; player:string; odds:number; fuzzy:boolean }
export function parsePrices(event:OddsEvent,player:string):{prices:Price[];marketPresent:boolean;ambiguous:boolean} {
  const prices:Price[]=[];let marketPresent=false,ambiguous=false;
  for(const book of event.bookmakers||[]){
    const markets=book.markets.filter(m=>m.key==="player_anytime_td");if(markets.length)marketPresent=true;
    const outcomes=markets.flatMap(m=>m.outcomes).filter(o=>o.name.toLowerCase()==="yes"&&o.description&&Number.isFinite(o.price)&&Math.abs(o.price)>=100);
    const exact=outcomes.filter(o=>normalizePlayer(o.description!)===normalizePlayer(player));
    const matches=exact.length?exact:outcomes.filter(o=>similarity(o.description!,player)>=.85);
    if(matches.length>1){ambiguous=true;continue;}
    if(matches.length===1)prices.push({book:book.key,title:book.title,player:matches[0].description!,odds:matches[0].price,fuzzy:!exact.length});
  }
  return {prices,marketPresent,ambiguous};
}
export function preferredPrice(prices:Price[],preferred:string[]) {
  return [...prices].sort((a,b)=>{
    const ai=preferred.indexOf(a.book),bi=preferred.indexOf(b.book);
    return (ai<0?1e6:ai)-(bi<0?1e6:bi)||a.book.localeCompare(b.book);
  })[0];
}
export interface CreditContext { approved:number; usage:Usage; onProgress?:()=>Promise<void>; store?:CacheStore; transport?:typeof fetch; cacheNamespace?:string; capturedAt?:string }
export interface CacheStore {
  get(key:string):Promise<{body:unknown;usage:unknown}|null>;
  set(key:string,endpoint:string,body:unknown,usage:unknown):Promise<void>;
}
const dbStore:CacheStore={
  async get(key){const r=(await pool.query("SELECT raw_json,usage FROM odds_cache WHERE params_hash=$1",[key])).rows[0];return r?{body:r.raw_json,usage:r.usage}:null;},
  async set(key,endpoint,body,usage){await pool.query("INSERT INTO odds_cache(params_hash,endpoint,raw_json,usage) VALUES($1,$2,$3,$4) ON CONFLICT(params_hash) DO UPDATE SET raw_json=EXCLUDED.raw_json,usage=EXCLUDED.usage",[key,endpoint,JSON.stringify(body),JSON.stringify(usage)]);},
};
export const cacheKey=(path:string)=>createHash("sha256").update(path).digest("hex");
/** Called only while the verification session advisory lock is held in production. */
export async function cachedRequest<T>(path:string,cost:number,ctx:CreditContext,store:CacheStore=ctx.store||dbStore,transport:typeof fetch=ctx.transport||fetch):Promise<T> {
  const key=cacheKey(path+(ctx.cacheNamespace?`|${ctx.cacheNamespace}`:"")),cached=await store.get(key);
  if(cached){
    ctx.usage.cache_hits++;
    const envelope=cached.body as {http_status:number;response:T;captured_at?:string};
    ctx.capturedAt=envelope.captured_at;
    if(envelope.http_status>=400)throw new InputError(`Cached Odds API response: HTTP ${envelope.http_status}. No credits spent on this retry.`,502);
    return envelope.response;
  }
  if(ctx.usage.spent+cost>ctx.approved)throw new CreditLimitError(ctx.approved);
  const keyValue=oddsKey();
  if(!keyValue && transport===fetch)throw new InputError("ODDS_API_KEY is not configured. Free matching works without it.",503);
  // Reserve worst-case cost BEFORE transmission, including transport failures.
  ctx.usage.spent+=cost;await ctx.onProgress?.();
  // Persist a fail-closed reservation before sending: a process crash or timeout
  // must not cause an unknown, possibly charged request to be sent twice.
  await store.set(key,path,{http_status:599,response:{error:"Request interrupted or transport outcome uncertain. Check provider usage; automatic retransmission is disabled."}},{reserved:cost});
  let response:Response;
  try{
    response=await transport(`https://api.the-odds-api.com${path}&apiKey=${encodeURIComponent(keyValue||"fixture")}`,{signal:AbortSignal.timeout(45000)});
  }catch{throw new InputError("Odds API transport failed. Reserved credits and a fail-closed cache entry are retained; check provider usage. This request will not be retransmitted automatically.",502);}
  const integerHeader=(key:string)=>{const v=response.headers.get(key);return v!==null&&/^\d+$/.test(v)?Number(v):null;};
  const last=integerHeader("x-requests-last");
  if(last!==null)ctx.usage.spent+=last-cost;
  ctx.usage.used=integerHeader("x-requests-used");ctx.usage.remaining=integerHeader("x-requests-remaining");
  let body:unknown;
  try{body=await response.json();}catch{body={error:"Provider returned non-JSON data."};}
  if(keyValue)body=JSON.parse(JSON.stringify(body).split(keyValue).join("[REDACTED]"));
  // Cache even HTTP failures: repeating an action must not repeat a charged request.
  ctx.capturedAt=new Date().toISOString();
  await store.set(key,path,{http_status:response.status,response:body,captured_at:ctx.capturedAt},{used:ctx.usage.used,remaining:ctx.usage.remaining,last:last??cost});
  await ctx.onProgress?.();
  if(!response.ok)throw new InputError(`Odds API returned HTTP ${response.status}; response cached. No provider credentials are exposed.`,502);
  if(ctx.usage.spent>ctx.approved)throw new InputError("Provider charged more than its documented request cost; stopped. Check provider quota.",502);
  return body as T;
}
