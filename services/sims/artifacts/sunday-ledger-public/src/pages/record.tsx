import { useEffect, useMemo, useState } from 'react';
import { Empty, ErrorState, PageHead, Section, Skeleton } from '@/components/shell';
import { TagChip } from '@/components/official-card';
import { setMeta } from '@/lib/ledger';
import { isLotto, resultOf, type PropRow } from '@/lib/props';
import { useLedger, officialOf, officialPropRecord, officialTdRecord, type Market, type Tag } from '@/lib/official';

/** One line of the record: a kind of bet, its W-L, and what a unit on every play has returned. */
type Row = { w: number; l: number; p: number; pending: number; units: number; risk: number; unpriced: number };
const blank = (): Row => ({ w: 0, l: 0, p: 0, pending: 0, units: 0, risk: 0, unpriced: 0 });
function count(t: Row, result: string | null, units: number | null, risk: number | null) {
  if (result === 'W') t.w++; else if (result === 'L') t.l++; else if (result === 'P') t.p++; else { t.pending++; return; }
  if (units === null || risk === null) t.unpriced++; else { t.units += units; t.risk += risk; }
}
const plays = (rows: PropRow[]) => { const t = blank(); for (const r of rows) count(t, resultOf(r), r.units, r.risk); return t; };
const rec = (t: Row) => `${t.w}-${t.l}${t.p ? `-${t.p}` : ''}`;
const hit = (t: Row) => (t.w + t.l ? `${((t.w / (t.w + t.l)) * 100).toFixed(1)}%` : '-');
const graded = (t: Row) => t.w + t.l + t.p > 0;
const up = (t: Row) => t.units > -0.005;
const money = (t: Row) => (!graded(t) || t.unpriced ? '-' : `${up(t) ? '+' : '−'}${Math.abs(t.units).toFixed(2)}u`);
const roi = (t: Row) => (!t.risk || t.unpriced ? '-' : `${up(t) ? '+' : '−'}${Math.abs((t.units / t.risk) * 100).toFixed(1)}%`);
const tone = (t: Row) => (!graded(t) || t.unpriced ? 'var(--sl-muted)' : up(t) ? '#1d5a33' : '#9a4826');

const GAME: { key: Market; label: string }[] = [{ key: 'winner', label: 'Moneyline' }, { key: 'spread', label: 'Spread' }, { key: 'total', label: 'Total' }];
const TAGS: Tag[] = ['strong', 'lean', 'close'];

export default function RecordPage() {
  const q = useLedger();
  const all = useMemo(() => q.data?.games ?? [], [q.data]);
  const seasons = useMemo(() => Array.from(new Set(all.map((g) => g.season))).sort((a, b) => b - a), [all]);
  const [season, setSeason] = useState('all');
  const [week, setWeek] = useState('all');
  useEffect(() => { setMeta('Sunday Ledger · Record', 'The graded record for every kind of bet the model posts: props, touchdowns, moneyline, spread and total, with profit and loss.'); }, []);
  const inSeason = all.filter((g) => season === 'all' || String(g.season) === season);
  const weeks = Array.from(new Set(inSeason.map((g) => g.week))).sort((a, b) => a - b);
  const scoped = inSeason.filter((g) => week === 'all' || String(g.week) === week);

  const game: Record<Market, Row> = { winner: blank(), spread: blank(), total: blank() };
  const byTag = Object.fromEntries(TAGS.map((t) => [t, { winner: blank(), spread: blank(), total: blank() }])) as Record<Tag, Record<Market, Row>>;
  for (const g of scoped) {
    const o = officialOf(g);
    if (!o) continue;
    for (const { key } of GAME) {
      const p = o.picks[key];
      if (!p) continue;
      const r = p.result === 'pending' ? null : p.result;
      count(game[key], r, p.units, p.risk); count(byTag[p.tag][key], r, p.units, p.risk);
    }
  }
  const lines: { label: string; note: string; t: Row }[] = [
    { label: 'Props', note: 'Top 10 a week', t: plays(scoped.flatMap(officialPropRecord).filter((r) => !isLotto(r.stat))) },
    { label: 'TDs', note: 'Top 10 a week', t: plays(scoped.flatMap(officialTdRecord)) },
    ...GAME.map(({ key, label }) => ({ label, note: 'Every game', t: game[key] })),
  ];
  const sel = 'sl-mono rounded-full border px-3 py-1.5 text-[.72rem] bg-[var(--sl-panel)] border-[var(--sl-line)]';
  const sum = (rows: Row[]) => rows.reduce((a, x) => ({ w: a.w + x.w, l: a.l + x.l, p: a.p + x.p, pending: a.pending + x.pending, units: a.units + x.units, risk: a.risk + x.risk, unpriced: a.unpriced + x.unpriced }), blank());

  return (
    <>
      <PageHead kicker="Graded results" title="The record">Every pick posted before kickoff, graded. One unit on each prop and TD play.</PageHead>
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : !all.length ? (
        <Empty title="Nothing published yet">The record starts with the first pick published before kickoff.</Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex gap-2">
            <select className={sel} value={season} onChange={(e) => { setSeason(e.target.value); setWeek('all'); }} data-testid="select-season">
              <option value="all">All seasons</option>{seasons.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className={sel} value={week} onChange={(e) => setWeek(e.target.value)} data-testid="select-week">
              <option value="all">All weeks</option>{weeks.map((w) => <option key={w} value={w}>Week {w}</option>)}
            </select>
          </div>

          <div className="sl-card top p-4" data-testid="card-record">
            <table className="w-full" data-testid="table-record">
              <thead><tr className="sl-mono text-[.6rem] uppercase tracking-[.08em]" style={{ color: 'var(--sl-muted)' }}>
                <th className="text-left font-normal pb-2">Bet</th><th className="text-right font-normal pb-2 pl-3">Record</th>
                <th className="text-right font-normal pb-2 pl-3">Hit</th><th className="text-right font-normal pb-2 pl-3">Profit</th><th className="text-right font-normal pb-2 pl-3 hidden min-[420px]:table-cell">ROI</th>
              </tr></thead>
              <tbody>{lines.map(({ label, note, t }) => (
                <tr key={label} className="border-t" style={{ borderColor: 'var(--sl-line)' }} data-testid={`row-record-${label.toLowerCase()}`}>
                  <td className="py-3 pr-2">
                    <span className="sl-serif text-[1.15rem] font-semibold block leading-tight" style={{ color: 'var(--sl-forest)' }}>{label}</span>
                    <span className="sl-mono text-[.6rem]" style={{ color: 'var(--sl-muted)' }}>{note}{t.pending ? ` · ${t.pending} pending` : ''}</span>
                  </td>
                  <td className="sl-mono text-right text-[1.05rem] pl-3 whitespace-nowrap" style={{ color: 'var(--sl-ink)' }}>{graded(t) ? rec(t) : '-'}</td>
                  <td className="sl-mono text-right text-[.82rem] pl-3" style={{ color: 'var(--sl-muted)' }}>{hit(t)}</td>
                  <td className="sl-mono text-right text-[1.05rem] font-semibold pl-3 whitespace-nowrap" style={{ color: tone(t) }}>{money(t)}</td>
                  <td className="sl-mono text-right text-[.82rem] pl-3 hidden min-[420px]:table-cell" style={{ color: tone(t) }}>{roi(t)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>

          <Section title="By confidence" aside="Game picks">
            <div className="overflow-x-auto -mx-4 px-4"><table className="sl-table" data-testid="table-record-tags">
              <thead><tr><th>Tag</th>{GAME.map(({ key, label }) => <th key={key}>{label}</th>)}<th>All</th></tr></thead>
              <tbody>{TAGS.map((t) => {
                const cells = [...GAME.map(({ key }) => byTag[t][key]), sum(GAME.map(({ key }) => byTag[t][key]))];
                return <tr key={t}><td><TagChip tag={t} /></td>{cells.map((c, i) => <td key={i}>{graded(c) ? rec(c) : '-'} <span style={{ color: 'var(--sl-muted)' }}>{graded(c) ? hit(c) : ''}</span></td>)}</tr>;
              })}</tbody>
            </table></div>
            <p className="mt-3 text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Moneyline picks risk 2 units when Strong, 1 when Lean and half a unit when Close. Spread and total picks risk 1 unit.</p>
          </Section>
        </div>
      )}
    </>
  );
}
