import { createHash } from "node:crypto";
import { pool, type PoolClient } from "@workspace/dih-db";
import { InputError, type LeagueConfig } from "./season";
import { leagueConfigs } from "./records";
import { audit, transaction } from "./bet-service";
import { enqueueEntry } from "./entry-queue";
import { entryMarkets } from "./creator-entry";

export const csvColumns = ["creator","league","season","season_type","week","posted_at","player","bet_type","market_key","side","reference_result"] as const;
type CsvRow = Record<typeof csvColumns[number], string> & Partial<Record<"game"|"line"|"book"|"odds_taken"|"units",string>>;
export interface ImportInput { file_name: string; csv_text: string; skip_rows?: number[] }
const results: Record<string,string> = {hit:"win",miss:"loss",win:"win",loss:"loss",push:"push",void:"void",pending:"pending"};
const norm = (s:string) => s.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();

/** RFC 4180 quoting, CRLF, embedded newlines, and BOM; no silent malformed-row repair. */
export function parseCsv(text:string): CsvRow[] {
  const rows:string[][]=[]; let row:string[]=[], cell="", quoted=false, closed=false;
  text=text.replace(/^\uFEFF/,"");
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(c==='"' && text[i+1]==='"'){cell+='"';i++;}
      else if(c==='"'){quoted=false;closed=true;} else cell+=c;
    } else if(c==='"'){
      if(cell || closed) throw new InputError("Malformed CSV quote. Quote the whole field and double embedded quotes.");
      quoted=true;
    } else if(c==="," || c==="\n" || c==="\r"){
      row.push(cell);cell="";closed=false;
      if(c!==","){if(c==="\r" && text[i+1]==="\n")i++;if(row.some(v=>v.trim()))rows.push(row);row=[];}
    } else {
      if(closed) throw new InputError("Unexpected characters after a closing CSV quote.");
      cell+=c;
    }
  }
  if(quoted) throw new InputError("CSV has an unterminated quoted field.");
  row.push(cell);if(row.some(v=>v.trim()))rows.push(row);
  const headers=rows.shift()?.map(v=>v.trim()) || [];
  const modern=["creator","league","season","week","posted_at","game","player","market","line","side","book","odds_taken"];
  if(new Set(headers).size!==headers.length || (!csvColumns.every(c=>headers.includes(c))&&!modern.every(c=>headers.includes(c))))
    throw new InputError(`CSV needs the legacy headers (${csvColumns.join(", ")}) or backlog headers (${modern.join(", ")}). Units and result are optional.`);
  if(!rows.length || rows.length>1000) throw new InputError("Import between 1 and 1,000 rows at a time.");
  return rows.map((r,i)=>{
    if(r.length!==headers.length) throw new InputError(`CSV data row ${i+1} has ${r.length} fields, expected ${headers.length}. Fix its quoting or column count.`);
    const get=(h:string)=>headers.includes(h)?r[headers.indexOf(h)].trim():"";
    const values=Object.fromEntries(csvColumns.map(h=>[h,get(h)])) as CsvRow;
    values.season_type ||= "regular";
    const market=get("market");
    const aliases:Record<string,string>={"anytime td":"player_anytime_td","pass yds":"player_pass_yds","pass tds":"player_pass_tds","rush yds":"player_rush_yds","rec yds":"player_reception_yds","receptions":"player_receptions","rush+rec yds":"player_rush_reception_yds","pass attempts":"player_pass_attempts","completions":"player_pass_completions","interceptions":"player_pass_interceptions","longest reception":"player_reception_longest","spread":"spreads","total":"totals","moneyline":"h2h","team total":"team_totals"};
    values.market_key ||= aliases[market.toLowerCase()]||market;
    values.bet_type ||= values.market_key.startsWith("player_")?"player_prop":({spreads:"spread",totals:"total",h2h:"moneyline",team_totals:"team_total"}[values.market_key]||"");
    values.reference_result ||= get("result").toLowerCase()||"pending";
    values.side=values.side.toLowerCase();
    for(const key of ["game","line","book","odds_taken","units"] as const)values[key]=get(key);
    return values;
  });
}
export function validateImportRow(row:CsvRow, config:LeagueConfig) {
  const errors:string[]=[];
  if(!row.creator || row.creator.length>120)errors.push("Creator is required (maximum 120 characters).");
  if((row.market_key.startsWith("player_")&&!row.player)||row.player.length>150)errors.push("Player props need a player (maximum 150 characters).");
  if(row.league!=="NFL" || row.season_type!=="regular")errors.push("This week-based CSV format supports NFL regular-season picks only.");
  const season=Number(row.season);
  if(!/^\d{4}$/.test(row.season) || season<Number(config.earliest_season))errors.push(`NFL: only seasons starting in ${config.earliest_season} or later are allowed (earliest ${config.earliest_season}).`);
  if(!/^\d+$/.test(row.week)||Number(row.week)<1||Number(row.week)>18)errors.push("NFL regular-season week must be 1–18.");
  let posted:Date|null=null;
  const parts=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.exec(row.posted_at);
  if(parts) {
    const [y,m,d,h,minute,second]=parts.slice(1,7).map(Number);
    const days=new Date(Date.UTC(y,m,0)).getUTCDate();
    if(m>=1&&m<=12&&d>=1&&d<=days&&h<24&&minute<60&&(!second||second<60)&&Number.isFinite(+new Date(row.posted_at)))posted=new Date(row.posted_at);
  }
  if(!posted) errors.push("Posted time must be a real ISO 8601 date with an explicit timezone.");
  else {
    if(+posted>Date.now())errors.push("Posted time cannot be in the future.");
    if(+posted<+new Date(config.earliest_season_start_date+"T00:00:00Z"))errors.push(`Posted time precedes the earliest NFL season start (${config.earliest_season_start_date}).`);
    // This is an unmatched season/week claim, not an invented game date.
    // Authoritative event-season and posted-before-kickoff checks happen on matching.
    const y=posted.getUTCFullYear(),m=posted.getUTCMonth()+1;
    if(!((y===season && m>=9)||(y===season+1&&m===1)))errors.push("Posted time contradicts the stated NFL regular season (September–January).");
  }
  if(row.market_key==="player_anytime_td"&&row.side!=="yes")errors.push("Anytime TD side must be yes.");
  if(!entryMarkets.some(m=>m.key===row.market_key))errors.push("Unsupported market.");
  if(!["player_anytime_td","h2h"].includes(row.market_key)&&!row.line)errors.push("A line is required for this market.");
  if(row.market_key!=="player_anytime_td"&&!row.game)errors.push("A game is required for other markets.");
  if(!Number.isFinite(Number(row.units||1))||Number(row.units||1)<.1||Number(row.units||1)>10||Math.abs(Number(row.units||1)*10-Math.round(Number(row.units||1)*10))>1e-8)errors.push("Units must be 0.1–10, with one decimal.");
  if(row.odds_taken&&(!Number.isFinite(Number(row.odds_taken))||Math.abs(Number(row.odds_taken))<100))errors.push("Invalid American odds taken.");
  if(row.line&&!Number.isFinite(Number(row.line)))errors.push("Line must be numeric.");
  if(!Object.hasOwn(results,row.reference_result))errors.push("Reference result must be hit, miss, void, or pending.");
  const partsKey=[norm(row.creator),row.league,row.season,Number(row.week),row.market_key,norm(row.player),row.side,posted?.toISOString()];
  if(row.market_key!=="player_anytime_td")partsKey.push(row.game,row.line);
  const key=posted ? createHash("sha256").update(JSON.stringify(partsKey)).digest("hex"):null;
  return {errors,posted,key};
}
async function buildPreview(input:ImportInput, client:Pick<PoolClient,"query">=pool) {
  const config=(await leagueConfigs()).find(l=>l.code==="NFL")!;
  const records=parseCsv(input.csv_text);
  const floors=(await client.query("SELECT name,backfill_floor FROM creators")).rows;
  const keys=new Set<string>();
  const existing=new Set((await client.query<{import_key:string}>("SELECT import_key FROM bets WHERE import_key IS NOT NULL")).rows.map(r=>r.import_key));
  const skip=new Set(input.skip_rows||[]);
  if([...skip].some(n=>!Number.isInteger(n)||n<1||n>records.length))throw new InputError("Skipped row numbers must refer to rows in this preview.");
  const rows=records.map((values,i)=>{
    const floor=floors.find(c=>norm(c.name)===norm(values.creator))?.backfill_floor||2026;
    const {errors,posted,key}=validateImportRow(values,floor===2024?{...config,earliest_season:"2024",earliest_season_start_date:"2024-09-01"}:config);
    let status:"ready"|"invalid"|"duplicate"|"skipped"=skip.has(i+1)?"skipped":errors.length?"invalid":"ready";
    if(status==="ready"&&key){
      if(existing.has(key)||keys.has(key))status="duplicate";
      else keys.add(key);
    }
    return {row_number:i+1,values,status,errors,posted_at_utc:posted?.toISOString()??null};
  });
  const weeks=[...new Set(rows.map(r=>r.values.week))].sort((a,b)=>Number(a)-Number(b)).map(week=>{
    const set=rows.filter(r=>r.values.week===week);
    return {week,total:set.length,ready:set.filter(r=>r.status==="ready").length,invalid:set.filter(r=>r.status==="invalid").length,duplicates:set.filter(r=>r.status==="duplicate").length,skipped:set.filter(r=>r.status==="skipped").length};
  });
  return {rows,weeks,total:rows.length,ready:rows.filter(r=>r.status==="ready").length,invalid:rows.filter(r=>r.status==="invalid").length,duplicates:rows.filter(r=>r.status==="duplicate").length,skipped:rows.filter(r=>r.status==="skipped").length};
}
export const previewImport=(input:ImportInput)=>buildPreview(input);
export async function commitImport(input:ImportInput){
  return transaction(async client=>{
    // Serializes concurrent import confirmations, including creator creation and dedupe.
    await client.query("SELECT pg_advisory_xact_lock(76202601)");
    const preview=await buildPreview(input,client);
    if(preview.invalid)throw new InputError("Fix or explicitly skip every invalid row, then preview again before importing.");
    const batch=(await client.query("INSERT INTO import_batches(file_name,rows_total,rows_imported,rows_skipped,imported_by) VALUES($1,$2,$3,$4,'admin') RETURNING *",
      [input.file_name,preview.total,preview.ready,preview.total-preview.ready])).rows[0];
    const config=(await leagueConfigs()).find(l=>l.code==="NFL")!;
    const ids:number[]=[];
    for(const r of preview.rows.filter(r=>r.status==="ready")){
      const v=r.values;
      let creator=(await client.query("SELECT id FROM creators WHERE lower(regexp_replace(trim(name),'\\s+',' ','g'))=$1 ORDER BY id LIMIT 1",[norm(v.creator)])).rows[0];
      if(!creator){
        const slug=norm(v.creator).replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"creator";
        const taken=await client.query("SELECT 1 FROM creators WHERE slug=$1",[slug]);
        creator=(await client.query("INSERT INTO creators(name,slug) VALUES($1,$2) RETURNING id",[v.creator,taken.rowCount?`${slug}-${createHash("sha256").update(v.creator).digest("hex").slice(0,10)}`:slug])).rows[0];
      }
      const {key}=validateImportRow(v,config);
      const result=results[v.reference_result];
      const pick=(await client.query(`INSERT INTO bets
        (creator_id,league,sport_key,season,season_type,week,posted_at,player_name,bet_type,market_key,side,selection,
         line_status,result,reference_result,settlement_source,settled_at,locked,import_key,import_batch_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending_lookup',$13,$14,'manual import',$15,true,$16,$17) RETURNING id`,
        [creator.id,v.league,config.sport_key,v.season,v.season_type,Number(v.week),r.posted_at_utc,v.player,v.bet_type,v.market_key,v.side,`${v.player} anytime TD - Yes`,result,v.reference_result,result==="pending"?null:new Date(),key,batch.id])).rows[0];
      await client.query(`UPDATE bets SET units=$2,odds_taken=$3,taken_book=$4,event_name=$5,line_point=$6,entry_origin='imported',selection=$7 WHERE id=$1`,
        [pick.id,Number(v.units||1),v.odds_taken?Number(v.odds_taken):null,v.book||null,v.game||null,v.line?Number(v.line):null,
          v.market_key==="player_anytime_td"?`${v.player} anytime TD - Yes`:[v.player||v.game,v.market_key,v.side,v.line].filter(Boolean).join(" ")]);
      await audit(client,pick.id,"imported",null,{batch_id:batch.id,file_name:input.file_name,row:r.row_number,reference_result:v.reference_result,posted_at:r.posted_at_utc},
        "CSV manual import; game and odds unmatched. Reference grade preserved; excluded from units/ROI until line verification.");
      ids.push(pick.id);
    }
    await enqueueEntry(client,ids);
    return batch;
  });
}
