import { Pill } from './ui';
import { scoreStatus } from './status';
import type { Doc } from './lib';

/** Live/final score from the shared score_status source. Model projections stay separate. */
export function ScoreLine({ g, away, home, testid }: { g?: Doc; away: string; home: string; testid?: string }) {
  const s = g ? scoreStatus(g) : null;
  if (!s || s.state === 'Scheduled') return null;
  const score = s.away_score !== null && s.home_score !== null ? `${away} ${s.away_score} - ${home} ${s.home_score}` : 'score pending';
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 mt-1.5" data-testid={testid}>
      <Pill v={`${s.state === 'Live' ? 'Live' : 'Final'}${s.provisional ? ' (provisional)' : ''} · ${score}`} t={s.state === 'Live' ? 'warn' : 'lock'} />
      {s.discrepancy && <Pill v="score discrepancy" t="bad" />}
    </span>
  );
}
