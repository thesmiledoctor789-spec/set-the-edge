import { TeamLogo } from '@/components/game-bits';
import { americanText, isLotto, probText, resultOf, type PropRow } from '@/lib/props';
import { pickText } from '@/components/prop-list';
import { PlayerLink } from '@/components/player-link';

const kickoffShort = (v: string | null) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }) : '';
};

function Col({ title, rows, id }: { title: string; rows: PropRow[]; id: string }) {
  // In kickoff order, so the list reads down the week's schedule; best expected return first within a game time.
  const worth = (r: PropRow) => r.ev ?? r.probability_edge ?? -1;
  const at = (r: PropRow) => { const t = r.kickoff ? new Date(r.kickoff).getTime() : NaN; return Number.isNaN(t) ? Infinity : t; };
  const ranked = [...rows].sort((a, b) => at(a) - at(b) || worth(b) - worth(a));
  return (
    <div className="sl-card top p-4" data-testid={`panel-official-${id}`}>
      <div className="flex items-baseline justify-between mb-2">
        <h3 className="sl-serif text-[1.15rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>{title}</h3>
        <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{ranked.length} official</span>
      </div>
      {ranked.length ? <ol className="flex flex-col">
        {ranked.map((r, i) => {
          const res = resultOf(r);
          return (
            <li key={`${r.game_id}-${r.player_name}-${r.stat}-${i}`} className="flex items-center gap-2.5 py-2 border-t first:border-t-0" style={{ borderColor: 'var(--sl-line)' }} data-testid={`row-official-${id}-${i}`}>
              <span className="sl-mono text-[.66rem] w-5 text-right" style={{ color: 'var(--sl-muted)' }}>{i + 1}</span>
              <TeamLogo team={r.team} size={22} />
              <div className="min-w-0 flex-1">
                <div className="text-[.86rem] leading-snug"><b><PlayerLink id={r.player_id}>{r.player_name}</PlayerLink></b> {isLotto(r.stat) ? `to score · sim ${probText(r.probability)}` : pickText(r)}</div>
                <div className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{r.team} vs {r.opponent}{kickoffShort(r.kickoff) ? ` · ${kickoffShort(r.kickoff)}` : ''} · {r.book ?? '-'} {americanText(r.price)}</div>
              </div>
              {res ? <span className="sl-mono rounded-md px-1.5 py-[2px] text-[.66rem] font-semibold" style={res === 'W' ? { background: 'var(--sl-forest)', color: '#fbfcf7' } : res === 'L' ? { background: '#f6e6dc', color: '#9a4826' } : { background: '#eceee8', color: '#5d6a66' }}>{res}</span>
                : <span className="sl-mono text-[.6rem]" style={{ color: 'var(--sl-muted)' }}>pending</span>}
            </li>
          );
        })}
      </ol> : <div className="text-[.76rem] py-3" style={{ color: 'var(--sl-muted)' }}>Not published yet for this slate.</div>}
    </div>
  );
}

/** The week's official plays: the top 10 player props. */
export function OfficialTop({ rows, title = 'Top 10 props' }: { rows: PropRow[]; title?: string }) {
  return (
    <section className="mb-2">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h2 className="sl-serif text-[1.4rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>{title}</h2>
        <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>Locked before kickoff · 1 unit each · graded</span>
      </div>
      <Col title="Props" rows={rows} id="props" />
      <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }} data-testid="text-official-prop-rule">The ten best player props of the week by expected return at the best price, one per player. Listed in kickoff order.</p>
    </section>
  );
}

/** The week's ten anytime TD plays: a separate list and record from the top 10 props. */
export function OfficialTds({ rows }: { rows: PropRow[] }) {
  return (
    <section className="mb-2" data-testid="section-official-tds">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h2 className="sl-serif text-[1.4rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>Top 10 TDs</h2>
        <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>Locked before kickoff · 1 unit each · graded</span>
      </div>
      <Col title="Anytime TD" rows={rows} id="tds" />
      <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }} data-testid="text-official-td-rule">Ten players to score, by expected return at the best price. No longshots (sim chance 25% or more), nobody the sim has more than 10 points above the price, one per team. Listed in kickoff order.</p>
    </section>
  );
}
