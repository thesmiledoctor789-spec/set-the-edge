/** UTC instants derived from America/Chicago wall time: DST is never hard-coded. */
export function nextSettlement(after=new Date()) {
  if(!Number.isFinite(+after))throw new Error("Settlement last-run time must be a valid UTC instant.");
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const candidates:Date[]=[];
  for(let min=1;min<=8*24*60;min++){
    const d=new Date(Math.floor(+after/60000)*60000+min*60000);
    const p=Object.fromEntries(fmt.formatToParts(d).map(x=>[x.type,x.value]));
    if(p.minute==="00"&&(p.hour==="09"||(p.weekday==="Tue"&&p.hour==="06")))candidates.push(d);
    if(candidates.length)break;
  }
  if(!candidates.length)throw new Error("Unable to calculate next Central settlement.");
  return candidates[0];
}
export const nextInterval=(minutes:number,after=new Date())=>{
  if(!Number.isFinite(+after)||!Number.isFinite(minutes)||minutes<=0)throw new Error("Interval requires a positive duration and valid UTC last-run time.");
  return new Date((Math.floor(+after/(minutes*60000))+1)*minutes*60000);
};
