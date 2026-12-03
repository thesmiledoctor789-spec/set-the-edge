import { summary, type BetRow } from "./records";
import { isPriced } from "./math";

export function socialCardStats(bets: BetRow[], week: number) {
  const weekBets = bets.filter(b => b.week === week);
  const closing = bets.filter(b => isPriced(b) && b.clv_pct != null && Number.isFinite(b.clv_pct));
  const beaten = closing.filter(b => b.clv_pct! > 0).length;
  return {
    season_summary: summary(bets),
    week_summary: summary(weekBets),
    week_bets: weekBets,
    closing: { samples: closing.length, beaten, beat_pct: closing.length ? beaten / closing.length * 100 : null },
  };
}
