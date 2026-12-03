import { TeamLogo } from '@/components/game-bits';
import { ROLE_RULE, americanText, edgeText, kickoffText, lineText, resultOf, roleOf, statLabel, type PropRow } from '@/lib/props';

function Col({ title, rows, id }: { title: string; rows: PropRow[]; id: string }) {
  const ranked = [...rows].sort((a, b) => (b.probability_edge ?? -1) - (a.probability_edge ?? -1));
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
                <div className="text-[.84rem] font-semibold truncate">{r.player_name} <span className="font-normal" style={{ color: 'var(--sl-muted)' }}>{statLabel(r.stat)} {lineText(r)}</span></div>
                <div className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{r.team} vs {r.opponent} · {kickoffText(r.kickoff)} · {r.book ?? '—'} {americanText(r.price)} · {edgeText(r.probability_edge)}</div>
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

export function OfficialTop({ rows }: { rows: PropRow[] }) {
  return (
    <section className="mb-2">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h2 className="sl-serif text-[1.4rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>Official Top 10s</h2>
        <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>Ranked by edge at publish · frozen · graded</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Col title="Starters" rows={rows.filter((r) => roleOf(r) === 'Starter')} id="starters" />
        <Col title="Backups" rows={rows.filter((r) => roleOf(r) === 'Backup')} id="backups" />
      </div>
      <p className="mt-2 text-[.7rem]" style={{ color: 'var(--sl-muted)' }} data-testid="text-official-role-rule"><span className="sl-mono uppercase text-[.6rem] tracking-[.07em] mr-1.5" style={{ color: 'var(--sl-rust)' }}>Starter rule</span>{ROLE_RULE}</p>
    </section>
  );
}
