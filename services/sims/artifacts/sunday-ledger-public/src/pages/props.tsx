import { useEffect, useMemo, useState } from 'react';
import { useSearch } from 'wouter';
import { Empty, ErrorState, PageHead, Skeleton } from '@/components/shell';
import { PropsTable } from '@/components/props-table';
import { EMPTY_FILTER, PropFilters, applyFilter, type PropFilter } from '@/components/prop-filters';
import { ROLE_RULE, toProps, type GameWithProps } from '@/lib/props';
import { setMeta } from '@/lib/ledger';
import { useLedger, officialProps, officialPropRecord } from '@/lib/official';
import { OfficialTop } from '@/components/official-props';

export default function PropsPage() {
  const q = useLedger();
  const search = useSearch();
  const games = (q.data?.games ?? []) as GameWithProps[];
  const all = useMemo(() => games.flatMap((g) => toProps(g.props)), [games]);
  const official = useMemo(() => games.flatMap((g) => { const rec = officialPropRecord(g); return rec.length ? rec : officialProps(g); }), [games]);
  const weeks = useMemo(() => [...new Set([...all, ...official].map((r) => `${r.season}-${r.week}`))].sort((a, b) => {
    const [as, aw] = a.split('-').map(Number), [bs, bw] = b.split('-').map(Number); return bs - as || bw - aw;
  }), [all, official]);
  const urlGame = new URLSearchParams(search).get('game') ?? '';
  const urlWeek = useMemo(() => { const r = [...all, ...official].find((x) => x.game_id === urlGame); return r ? `${r.season}-${r.week}` : ''; }, [all, official, urlGame]);
  const [week, setWeek] = useState('');
  const [f, setF] = useState<PropFilter>({ ...EMPTY_FILTER, game: urlGame });
  useEffect(() => { setF((x) => ({ ...x, game: urlGame })); }, [urlGame]);
  useEffect(() => { setMeta('Props · Sunday Ledger', 'Reviewed NFL player props above lean thresholds, with sim probability, edge, best book and graded results.'); }, []);
  const wk = week || urlWeek || weeks[0] || '';
  const inWeek = all.filter((r) => `${r.season}-${r.week}` === wk);
  const rows = applyFilter(inWeek, f);
  const offWeek = official.filter((r) => `${r.season}-${r.week}` === wk && (!f.game || r.game_id === f.game));
  const cls = 'sl-mono rounded-full border px-3 py-1.5 text-[.7rem] bg-[var(--sl-panel)] border-[var(--sl-line)] w-full truncate';

  return (
    <>
      <PageHead kicker="Player props" title="The prop sheet">Each week the official props are the Top 10 Starters and Top 10 Backups, ranked by edge and frozen when published. The full list below is for reference and is not graded.</PageHead>
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : !all.length && !official.length ? (
        <Empty title="No props published yet">Props appear here once the week's player layer is simulated and reviewed.</Empty>
      ) : (
        <>
          <OfficialTop rows={offWeek} />
          <h2 className="sl-serif text-[1.3rem] font-semibold mt-6 mb-1" style={{ color: 'var(--sl-forest)' }}>Full list <span className="sl-mono text-[.62rem] uppercase tracking-[.07em] align-middle ml-1.5 px-2 py-1 rounded-full" style={{ background: '#eceee8', color: '#5d6a66' }} data-testid="text-not-graded">not graded</span></h2>
          <p className="text-[.76rem] mb-3" style={{ color: 'var(--sl-muted)' }}>Every qualifying prop. These are not official picks and do not count in the record.</p>
          <div className="sl-card p-4 mb-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select className={`${cls} !w-auto`} value={wk} onChange={(e) => { setWeek(e.target.value); setF({ ...EMPTY_FILTER }); }} data-testid="select-prop-week">
                {weeks.map((w) => { const [s, n] = w.split('-'); return <option key={w} value={w}>{s} · Week {n}</option>; })}
              </select>
              <span className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }} data-testid="text-prop-count">{rows.length} of {inWeek.length} shown</span>
            </div>
              <PropFilters rows={[...inWeek,...official.filter((r) => `${r.season}-${r.week}` === wk)].map((r) => {
                const game=games.find((g) => g.game_id===r.game_id);
                return {...r,home_team:r.home_team || game?.home_team || '—',away_team:r.away_team || game?.away_team || '—'};
              })} f={f} set={setF} cls={cls} />
            <p className="text-[.72rem] leading-snug" style={{ color: 'var(--sl-muted)' }} data-testid="text-role-rule"><span className="sl-mono uppercase text-[.6rem] tracking-[.07em] mr-1.5" style={{ color: 'var(--sl-rust)' }}>Role rule</span>{ROLE_RULE} Missing roles show as Unknown.</p>
          </div>
          {rows.length ? (
            <div className="sl-card p-4"><PropsTable rows={rows} idPrefix="prop" /></div>
          ) : <Empty title="Nothing matches">No published props match these filters. Clear a filter or pick another week.</Empty>}
          <p className="mt-3 text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Combo props use joint per-sim draws from the player layer, never added medians. Status turns started at kickoff. Only the official Top 10s above are graded.</p>
        </>
      )}
    </>
  );
}
