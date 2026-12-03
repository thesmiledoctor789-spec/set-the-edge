export function resolveAlias(
  alias:{player_id:string}|undefined,
  season:string,
  week:number,
  roster:Record<string,string>[],
) {
  return alias?roster.find(x=>x.season===season&&Number(x.week)===week&&x.gsis_id===alias.player_id):undefined;
}
