import type { PublicGame } from '@workspace/sims-api-client-react';
import { ct, fmt1, logoCode, num, pct, price, str, type Row } from '@/lib/ledger';

/** ESPN's logos are 500px files (about 30 KB each); the page shows them at 20 to 52px, so a small copy is asked for. */
const logoUrl = (team: string, px: number) => `https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/${logoCode(team)}.png&h=${px}&w=${px}`;
export function TeamLogo({ team, size = 37 }: { team: string; size?: number }) {
  const full = `https://a.espncdn.com/i/teamlogos/nfl/500/${logoCode(team)}.png`;
  return (
    <img src={logoUrl(team, size > 48 ? 160 : 96)} alt={`${team} logo`} loading="lazy" decoding="async"
      width={size} height={size} style={{ width: size, height: size, objectFit: 'contain', flex: `0 0 ${size}px` }}
      onError={(e) => {
        const img = e.currentTarget as HTMLImageElement;
        // The small copy failed: try the original once, then leave the space empty.
        if (img.src !== full) img.src = full; else img.style.visibility = 'hidden';
      }} />
  );
}

export function Leans({ game, max }: { game: PublicGame; max?: number }) {
  const leans = ((game.leans ?? []) as Row[]).filter((l) => l && typeof l === 'object');
  const shown = max ? leans.slice(0, max) : leans;
  if (!shown.length) return <div className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No published leans for this game.</div>;
  return (
    <div className="space-y-[.45rem]">
      {shown.map((l, i) => {
        const edge = num(l.edge);
        const strength = edge !== null && Math.abs(edge) < 0.5 ? 'No lean' : str(l.strength) ?? 'No lean';
        const pe = num(l.probability_edge);
        return (
          <div key={i} className="sl-lean" data-testid={`lean-${game.game_id}-${i}`}>
            <div className="flex justify-between items-start gap-2">
              <div>
                <div className="sl-label !mb-0">{str(l.market) ?? '-'}</div>
                <div className="text-[.82rem] font-bold">{str(l.pick) ?? '-'}</div>
              </div>
              <span className="sl-mono text-[.65rem] uppercase shrink-0" style={{ color: 'var(--sl-teal)' }}>{strength}</span>
            </div>
            <div className="sl-mono flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-[.68rem]" style={{ color: 'var(--sl-muted)' }}>
              <span>Sim {pct(l.probability)}</span>
              {edge !== null && <span>Edge {edge.toFixed(1)}</span>}
              {str(l.book) && <span>{str(l.book)}</span>}
              {num(l.price) !== null && <span>Price {price(l.price)}</span>}
              {pe !== null && <span>Prob. edge {Math.abs(pe) <= 1 ? `${(pe * 100).toFixed(1)}%` : `${pe.toFixed(1)}%`}</span>}
            </div>
            <div className="sl-mono mt-1.5 text-[.62rem]" style={{ color: '#778985' }}>
              {str(l.timestamp) ? ct(l.timestamp) : 'Timestamp unavailable'}
            </div>
          </div>
        );
      })}
      {max && leans.length > max && <div className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>+{leans.length - max} more on game page</div>}
    </div>
  );
}

export function Stamps({ game }: { game: PublicGame }) {
  return (
    <div className="sl-mono flex flex-wrap gap-x-4 gap-y-1 text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>
      <span data-testid={`text-simulated-${game.game_id}`}>Simulated {ct(game.simulated_at)}</span>
      <span>Published {ct(game.published_at)}</span>
    </div>
  );
}

export const scoreText = (v: unknown) => fmt1(v);
