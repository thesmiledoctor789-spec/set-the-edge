import { useMemo } from 'react';
import type { PublicGame } from '@workspace/sims-api-client-react';
import { Section } from '@/components/shell';
import {
  americanText, hitRate, isLotto, lineText, probText, resultOf, roiText, statLabel, roleOf,
  tallyProps, toProps, unitsText, wlp, type GameWithProps, type PropRow, type Seg,
} from '@/lib/props';
import { officialPropRecord } from '@/lib/official';

function SegCard({ s, note, testid }: { s: Seg; note: string; testid: string }) {
  return (
    <div className="sl-card top p-4" data-testid={testid}>
      <div className="flex justify-between items-baseline mb-2">
        <h3 className="sl-serif text-[1.15rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>{s.label}</h3>
        <span className="sl-mono text-[.6rem]" style={{ color: 'var(--sl-muted)' }}>{note}</span>
      </div>
      <span className="sl-mono text-[1.4rem] block" style={{ color: 'var(--sl-forest)' }}>{wlp(s)}</span>
      <div className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>Hit {hitRate(s)} · {unitsText(s)} · ROI {roiText(s)}{s.pending ? ` · ${s.pending} pending` : ''}</div>
    </div>
  );
}

/** Official props = frozen weekly Top 10 Starters + Top 10 Backups. TD lottos keep their own record (prop_record). */
export function PropRecord({ games, season, week }: { games: PublicGame[]; season: string; week: string }) {
  const scoped = useMemo(() => games.filter((g) => (season === 'all' || String(g.season) === season) && (week === 'all' || String(g.week) === week)), [games, season, week]);
  const off = useMemo(() => scoped.flatMap(officialPropRecord).filter((r) => !isLotto(r.stat)), [scoped]);
  const tds = useMemo(() => scoped.flatMap((g) => toProps((g as GameWithProps).prop_record)).filter((r) => isLotto(r.stat)), [scoped]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="sl-serif text-[1.3rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>Official props</h2>
        <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>Weekly Top 10 Starters + Top 10 Backups, frozen at publish</span>
      </div>
      {off.length ? (
        <div className="grid gap-3 md:grid-cols-3">
          <SegCard s={tallyProps('All official', off)} note={`${off.length} props`} testid="card-prop-official" />
          <SegCard s={tallyProps('Starters', off.filter((r) => roleOf(r) === 'Starter'))} note="Top 10 each week" testid="card-prop-starters" />
          <SegCard s={tallyProps('Backups', off.filter((r) => roleOf(r) === 'Backup'))} note="Top 10 each week" testid="card-prop-backups" />
        </div>
      ) : <div className="sl-empty !py-6 text-[.78rem]" data-testid="status-prop-record-empty">No official props graded for this filter yet.</div>}
      <TdTable rows={tds} />
    </div>
  );
}

function TdTable({ rows }: { rows: PropRow[] }) {
  const s = tallyProps('TD lottos', rows);
  return (
    <Section title="TD lottos" aside={rows.length ? `${wlp(s)} · ${unitsText(s)} · separate record` : 'Separate record'}>
      {rows.length ? (
        <div className="overflow-x-auto -mx-4 px-4"><table className="sl-table" data-testid="table-td-lottos">
          <thead><tr><th>Wk</th><th>Player</th><th>Market</th><th>Price</th><th>Sim prob</th><th>Result</th><th>Units</th></tr></thead>
          <tbody>{rows.map((r, i) => { const g = resultOf(r); return (
            <tr key={i}><td>{r.season}·{r.week}</td><td>{r.player_name} <span style={{ color: 'var(--sl-muted)' }}>{r.team}</span></td><td>{statLabel(r.stat)} {lineText(r)}</td><td>{americanText(r.price)}</td><td>{probText(r.probability)}</td><td>{g ? (g === 'W' ? 'Hit' : g === 'L' ? 'Miss' : 'Push') : 'Pending'}</td><td>{r.units === null ? '—' : r.units.toFixed(2)}</td></tr>
          ); })}</tbody>
        </table></div>
      ) : <div className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No TD lottos graded for this filter.</div>}
    </Section>
  );
}
