import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { logger } from "./logger";

export class SourceUnavailableError extends Error {}
export class SourceNotPublishedError extends SourceUnavailableError {}
export type SourceTrace = (step:string, detail:{status:string;ms:number;attempt?:number;rows?:number})=>Promise<void>|void;
export interface SourceOptions { signal?:AbortSignal; trace?:SourceTrace; transport?:typeof fetch; timeoutMs?:number; backoffMs?:number }
const flights=new Map<string,Promise<{path:string;at:string}>>();

/** The timeout covers response headers AND consuming the body. Never use stale
 * data when revalidation fails, and never turn provider unavailability into a crash. */
export async function sourceRequest<T>(url:string,consume:(r:Response,signal:AbortSignal)=>Promise<T>,options:SourceOptions={}) {
  const label=new URL(url).pathname.split("/").pop()||"source";
  let last:unknown;
  for(let attempt=1;attempt<=3;attempt++){
    options.signal?.throwIfAborted();
    const signal=AbortSignal.any([AbortSignal.timeout(options.timeoutMs??30000),...(options.signal?[options.signal]:[])]);
    const start=Date.now();
    await options.trace?.(`download ${label}`,{status:"started",ms:0,attempt});
    try{
      const response=await (options.transport||fetch)(url,{signal});
      if(response.status===404)throw new SourceNotPublishedError(`${label} has not been published yet.`);
      if(!response.ok&&response.status!==304){await response.body?.cancel();throw new SourceUnavailableError(`${label}: HTTP ${response.status}`);}
      const value=await consume(response,signal);
      await options.trace?.(`download ${label}`,{status:response.status===304?"not modified":"complete",ms:Date.now()-start,attempt});
      return value;
    }catch(error){
      if(options.signal?.aborted)throw error;
      last=error;
      logger.warn({source:label,attempt,elapsed_ms:Date.now()-start,error:error instanceof Error?error.message:String(error)},"Settlement source unavailable");
      await options.trace?.(`download ${label}`,{status:error instanceof Error?error.message:String(error),ms:Date.now()-start,attempt});
      if(error instanceof SourceNotPublishedError)throw error;
      if(attempt<3)await delay((options.backoffMs??500)*2**(attempt-1),undefined,{signal:options.signal});
    }
  }
  throw new SourceUnavailableError(`${label}: source unavailable, retry later (${last instanceof Error?last.message:String(last)})`);
}

export async function cachedSource(name:string,url:string,maxAge=0,options:SourceOptions={}) {
  const key=createHash("sha256").update(url).digest("hex").slice(0,20);
  // Runs with an abort signal never inherit an unrelated run's cancelled request.
  if(!options.signal&&flights.has(key))return flights.get(key)!;
  const task=(async()=>{
    const dir=resolve(tmpdir(),"didithit-source-cache");
    await mkdir(dir,{recursive:true});
    const path=resolve(dir,`${key}-${name}`);
    let metadata:{etag?:string;modified?:string;checked?:number;at?:string}={};
    let exists=false;
    try{await stat(path);exists=true;metadata=JSON.parse(await readFile(path+".json","utf8"));}catch{/* cold cache */}
    if(exists&&metadata.checked&&Date.now()-metadata.checked<maxAge)return {path,at:metadata.at!};
    const headers:Record<string,string>={};
    if(exists&&metadata.etag)headers["If-None-Match"]=metadata.etag;
    if(exists&&metadata.modified)headers["If-Modified-Since"]=metadata.modified;
    const transport=options.transport||fetch;
    const result=await sourceRequest(url,async(response,signal)=>{
      if(response.status===304){
        if(!exists)throw new SourceUnavailableError("304 without cached source.");
      }else{
        if(!response.body)throw new SourceUnavailableError("Empty source response.");
        const temp=path+"."+randomUUID()+".tmp";
        try{
          await pipeline(Readable.fromWeb(response.body as never),createWriteStream(temp),{signal});
          const info=await stat(temp);
          if(info.size<50)throw new SourceUnavailableError("Source file is empty or incomplete.");
          await rename(temp,path);
        }finally{await unlink(temp).catch(()=>{});}
        metadata={etag:response.headers.get("etag")||undefined,modified:response.headers.get("last-modified")||undefined,at:new Date().toISOString()};
      }
      metadata.checked=Date.now();
      await writeFile(path+".json",JSON.stringify(metadata));
      return {path,at:metadata.at||new Date().toISOString()};
    },{...options,transport:(input,init)=>transport(input,{...init,headers})});
    return result;
  })();
  if(!options.signal)flights.set(key,task);
  try{return await task;}finally{if(!options.signal)flights.delete(key);}
}

function columns(line:string) {
  const out:string[]=[];let value="",quoted=false;
  for(let i=0;i<line.length;i++){
    const c=line[i];
    if(c==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(c===","&&!quoted){out.push(value);value="";}else value+=c;
  }
  out.push(value);return out;
}
/** Retain only requested weeks. CSV files can have escaped quotes and embedded
 * newlines; only the current record is buffered, never all season rows. */
export async function sourceRows(name:string,url:string,keep:(row:Record<string,string>)=>boolean,options:SourceOptions={}) {
  const file=await cachedSource(name,url,0,options);
  const start=Date.now(), rows:Record<string,string>[]=[];
  const stream=createReadStream(file.path,{encoding:"utf8",signal:options.signal});
  const lines=createInterface({input:stream,crlfDelay:Infinity});
  let header:string[]|undefined,record="",quoted=false;
  try{
    for await(const line of lines){
      options.signal?.throwIfAborted();
      record+=(record?"\n":"")+line;
      for(let i=0;i<line.length;i++)if(line[i]==='"'){if(quoted&&line[i+1]==='"')i++;else quoted=!quoted;}
      if(record.length>2_000_000)throw new SourceUnavailableError(`${name}: oversized CSV record.`);
      if(quoted)continue;
      if(!header){header=columns(record).map(h=>h.replace(/^\uFEFF/,""));if(!header.includes("season"))throw new SourceUnavailableError(`${name}: invalid CSV header.`);}
      else if(record){const values=columns(record);const row=Object.fromEntries(header.map((h,i)=>[h,values[i]??""]));if(keep(row))rows.push(row);}
      record="";
    }
    if(quoted)throw new SourceUnavailableError(`${name}: truncated CSV record.`);
  }finally{lines.close();stream.destroy();}
  await options.trace?.(`read ${name}`,{status:"complete",ms:Date.now()-start,rows:rows.length});
  return rows;
}
