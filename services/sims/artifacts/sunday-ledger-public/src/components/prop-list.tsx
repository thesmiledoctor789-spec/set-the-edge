import { useState } from 'react';
import { Link } from 'wouter';
import { TeamLogo } from '@/components/game-bits';
import { PlayerLink } from '@/components/player-link';
import { americanText, isTd, lineText, probText, resultOf, statLabel, type PropRow } from '@/lib/props';

/** "Over 5.5 receptions", "Anytime TD": the bet in the words a book uses. */
export const pickText = (r: PropRow) => (isTd(r.stat) ? statLabel(r.stat) : `${lineText(r)} ${statLabel(r.stat).toLowerCase()}`);

const edgeTone = (e: number) => (e >= 0.1 ? { background: '#d6ecd9', color: '#1d5a33' } : e >= 0.05 ? { background: '#f7ecc4', color: '#7a5b06' } : { background: '#eceee8', color: '#5d6a66' });

/**
 * The public prop list: one line per play. Who, the bet, where the best price is, how often the
 * model has it hitting, and the edge. Everything else the old table carried (role, EV, status,
 * kickoff) is left to the game page.
 */
export function PropList({ rows, step = 25, idPrefix = 'prop' }: { rows: PropRow[]; step?: number; idPrefix?: string }) {
  const [shown, setShown] = useState(step);
  return (
    <div className="sl-card" data-testid={`list-${idPrefix}`}>
      <div className="grid grid-cols-[1fr_auto_auto] sm:grid-cols-[1fr_5.5rem_5rem] gap-3 px-4 pt-3 pb-2">
        <span className="sl-label !mb-0">Play</span><span className="sl-label !mb-0 text-right">Model says</span><span className="sl-label !mb-0 text-right" style={{ minWidth: '3.4rem' }}>Edge</span>
      </div>
      <ol>
        {rows.slice(0, shown).map((r, i) => {
          const e = r.probability_edge ?? 0, res = resultOf(r);
          return (
            <li key={`${r.game_id}-${r.player_id ?? r.player_name}-${r.stat}-${r.side}-${i}`} className="grid grid-cols-[1fr_auto_auto] sm:grid-cols-[1fr_5.5rem_5rem] items-center gap-3 px-4 py-2.5 border-t" style={{ borderColor: 'var(--sl-line)' }} data-testid={`row-${idPrefix}-${i}`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <TeamLogo team={r.team} size={26} />
                <div className="min-w-0">
                  <div className="text-[.9rem] leading-tight truncate"><b><PlayerLink id={r.player_id}>{r.player_name}</PlayerLink></b> <span style={{ color: 'var(--sl-ink)' }}>{pickText(r)}</span></div>
                  <div className="sl-mono text-[.64rem] mt-0.5 truncate" style={{ color: 'var(--sl-muted)' }}>
                    <Link href={`/game/${encodeURIComponent(r.game_id)}`} className="underline decoration-dotted">{r.team} vs {r.opponent}</Link>
                    {r.book ? ` · ${r.book} ${americanText(r.price)}` : ''}{res ? ` · ${res === 'W' ? 'hit' : res === 'L' ? 'missed' : 'no action'}` : ''}
                  </div>
                </div>
              </div>
              <span className="sl-mono text-[.86rem] text-right" style={{ color: 'var(--sl-ink)' }}>{probText(r.probability).replace(/\.\d%/, '%')}</span>
              <span className="sl-mono text-[.78rem] rounded-full px-2 py-1 text-center justify-self-end" style={edgeTone(e)}>{e >= 0 ? '+' : '−'}{Math.abs(e * 100).toFixed(1)}</span>
            </li>
          );
        })}
      </ol>
      {rows.length > shown && (
        <button className="w-full border-t py-3 text-[.8rem] font-semibold" style={{ borderColor: 'var(--sl-line)', color: 'var(--sl-teal)' }} onClick={() => setShown(shown + step * 2)} data-testid={`button-${idPrefix}-more`}>
          Show more ({rows.length - shown} left)
        </button>
      )}
    </div>
  );
}
