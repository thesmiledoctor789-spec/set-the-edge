export interface GradedPick {
  units?: number;
  result: string;
  verified_odds: number | null;
  line_status?: string;
  record_excluded?: boolean;
  posted_at?: string | Date;
  settled_at?: string | Date | null;
}
export function decimalOdds(odds: number): number {
  return odds > 0 ? 1 + odds / 100 : 1 + 100 / Math.abs(odds);
}
export function americanOdds(decimal: number): number {
  if (decimal <= 1) return 100;
  return decimal >= 2 ? (decimal - 1) * 100 : -100 / (decimal - 1);
}
export function profit(result: string, odds: number | null, stake = 1) {
  if (odds == null) return 0;
  return result === "win" ? stake * (decimalOdds(odds) - 1) : result === "loss" ? -stake : 0;
}
export function implied(odds: number) { return 1 / decimalOdds(odds); }
export const isPriced = (b: GradedPick) => !b.record_excluded && b.verified_odds != null && Number.isFinite(b.verified_odds) && b.line_status === "found";
export function metrics(bets: GradedPick[]) {
  bets = bets.filter(b=>!b.record_excluded);
  const settled = bets.filter(b => b.result !== "pending");
  const priced = bets.filter(isPriced);
  const pricedSettled = settled.filter(isPriced);
  const risked = pricedSettled.filter(b => b.result === "win" || b.result === "loss" || b.result === "push");
  const wins = settled.filter(b => b.result === "win").length;
  const losses = settled.filter(b => b.result === "loss").length;
  const pnl = pricedSettled.reduce((n,b) => n + profit(b.result,b.verified_odds),0);
  const sizedPnl=pricedSettled.reduce((n,b)=>n+profit(b.result,b.verified_odds,b.units??1),0);
  const sizedStaked=risked.reduce((n,b)=>n+(b.units??1),0);
  return {
    sized_profit:sizedPnl,sized_staked:sizedStaked,sized_roi:sizedStaked?sizedPnl/sizedStaked*100:0,
    bets: bets.length, settled: settled.length, wins, losses,
    pushes: settled.filter(b=>b.result==="push").length,
    voids: settled.filter(b=>b.result==="void").length,
    pending: bets.length-settled.length, profit: pnl, staked: risked.length,
    roi: risked.length ? pnl/risked.length*100 : 0,
    hit_rate: wins+losses ? wins/(wins+losses)*100 : 0,
    avg_odds: priced.length ? priced.reduce((n,b)=>n+b.verified_odds!,0)/priced.length : 0,
    awaiting_lines: bets.length-priced.length, priced_bets:priced.length, priced_settled:pricedSettled.length,
  };
}
export function trend(bets: GradedPick[]) {
  let official = 0;
  return bets.filter(b=>!b.record_excluded && b.result!=="pending" && isPriced(b))
    .sort((a,b)=>+new Date(a.settled_at || a.posted_at!)-+new Date(b.settled_at || b.posted_at!))
    .map(b => {
      official += profit(b.result,b.verified_odds);
      return { date: new Date(b.settled_at || b.posted_at!).toISOString(), official };
    });
}
export function parlayResult(legs: GradedPick[]) {
  if (legs.some(l=>l.result==="pending")) return "pending";
  if (legs.some(l=>l.result==="loss")) return "loss";
  if (legs.every(l=>l.result==="void")) return "void";
  if (legs.every(l=>l.result==="void"||l.result==="push")) return "push";
  return "win";
}
export function parlayOdds(legs: GradedPick[]) {
  return americanOdds(legs.filter(l=>l.result!=="push" && l.result!=="void").reduce((n,l)=>n*decimalOdds(l.verified_odds!),1));
}
