import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import type { PublicGame } from '@workspace/sims-api-client-react';
import { Empty, ErrorState, PageHead, Section, Skeleton } from '@/components/shell';
import { PropRecord } from '@/components/prop-record';
import { ResultChip, TagChip } from '@/components/official-card';
import { grade, num, setMeta, str } from '@/lib/ledger';
import { useLedger as useGetLedgerSafe, MARKETS, TAG_META, add, officialOf, pctText, recText, statusOfGame, t3, type T3, type Tag } from '@/lib/official';

/** Week 8 pre-launch: existing grades, shown separately, never in official totals. */
const winnerResult = (g: PublicGame): string | null => {
  const gr = grade(g), home = num(gr?.home_score), away = num(gr?.away_score);
  const prob = num(g.summary?.win_probability_home), margin = num(g.summary?.projected_margin);
  if (home === null || away === null || (prob === null && margin === null)) return null;
  if (home === away) return 'P';
  const homeFav = prob !== null ? prob > 0.5 : (margin ?? 0) > 0;
  return (home > away) === homeFav ? 'W' : 'L';
};
const norm = (r: unknown) => { const x = String(r ?? '').toLowerCase(); return x.startsWith('w') ? 'W' : x.startsWith('l') ? 'L' : x === 'p' || x === 'push' ? 'P' : null; };

function Line({ k, t, big }: { k: string; t: T3; big?: boolean }) {
  return (
    <div data-testid={`stat-record-${k.toLowerCase().replace(/\W+/g, '-')}`}>
      <span className="sl-label">{k}</span>
      <span className={`sl-mono block ${big ? 'text-[1.6rem]' : 'text-[1rem]'}`} style={{ color: 'var(--sl-forest)' }}>{recText(t)}</span>
      <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{pctText(t)}{t.pending ? ` · ${t.pending} pending` : ''}</span>
    </div>
  );
}

export default function RecordPage() {
  const q = useGetLedgerSafe();
  const all = useMemo(() => q.data?.games ?? [], [q.data]);
  const seasons = useMemo(() => Array.from(new Set(all.map((g) => g.season))).sort((a, b) => b - a), [all]);
  const [season, setSeason] = useState('all');
  const [week, setWeek] = useState('all');
  useEffect(() => { setMeta('Sunday Ledger · Record', 'Every pick published before kickoff, graded: winner, spread and total, with a breakdown by close, lean and strong.'); }, []);
  const inSeason = all.filter((g) => season === 'all' || String(g.season) === season);
  const weeks = Array.from(new Set(inSeason.map((g) => g.week))).sort((a, b) => a - b);
  const scoped = inSeason.filter((g) => week === 'all' || String(g.week) === week);
  const official = scoped.filter((g) => officialOf(g)).sort((a, b) => b.season - a.season || b.week - a.week || String(a.kickoff ?? '').localeCompare(String(b.kickoff ?? '')));
  const wk8 = scoped.filter((g) => g.season === 2026 && g.week === 8 && !officialOf(g) && grade(g));

  const totals: Record<string, T3> = { winner: t3(), spread: t3(), total: t3() };
  const byTag: Record<Tag, Record<string, T3>> = { close: { winner: t3(), spread: t3(), total: t3() }, lean: { winner: t3(), spread: t3(), total: t3() }, strong: { winner: t3(), spread: t3(), total: t3() } };
  const overall = t3();
  const returns = Object.fromEntries(MARKETS.map(({key}) => [key, {units: 0, risk: 0, missing: 0}]));
  for (const g of official) {
    const o = officialOf(g)!;
    for (const { key } of MARKETS) { const p = o.picks[key]; if (!p) continue; add(totals[key], p.result); add(byTag[p.tag][key], p.result); add(overall, p.result); }
    for (const {key} of MARKETS) {
      const p = o.picks[key];
      if (!p || p.result === 'pending') continue;
      if (p.units === null || p.risk === null) returns[key].missing++;
      else { returns[key].units += p.units; returns[key].risk += p.risk; }
    }
  }
  const w8 = { winner: t3(), spread: t3(), total: t3() };
  for (const g of wk8) { add(w8.winner, winnerResult(g)); add(w8.spread, norm(str(grade(g)?.ats_result))); add(w8.total, norm(str(grade(g)?.ou_result))); }

  const sel = 'sl-mono rounded-full border px-3 py-1.5 text-[.72rem] bg-[var(--sl-panel)] border-[var(--sl-line)]';
  return (
    <>
      <PageHead kicker="Graded results" title="The record">Every pick published before kickoff counts: winner, spread and total, close calls included.</PageHead>
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : !all.length ? (
        <Empty title="Nothing published yet">The record starts with the first pick published before kickoff.</Empty>
      ) : (
        <>
          <div className="flex gap-2 mb-4">
            <select className={sel} value={season} onChange={(e) => { setSeason(e.target.value); setWeek('all'); }} data-testid="select-season">
              <option value="all">All seasons</option>{seasons.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className={sel} value={week} onChange={(e) => setWeek(e.target.value)} data-testid="select-week">
              <option value="all">All weeks</option>{weeks.map((w) => <option key={w} value={w}>Week {w}</option>)}
            </select>
          </div>

          <div className="sl-card top p-5 mb-4" data-testid="card-official-record">
            <div className="flex flex-wrap justify-between items-baseline gap-2 mb-4">
              <h2 className="sl-serif text-[1.4rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>Official record</h2>
              <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>{official.length} games published before kickoff</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Line k="All picks" t={overall} big />
              <Line k="Winner" t={totals.winner} big />
              <Line k="Spread" t={totals.spread} big />
              <Line k="Total" t={totals.total} big />
            </div>
            <div className="grid grid-cols-3 gap-3 mt-4 text-sm">
              {MARKETS.map(({key, label}) => { const r = returns[key]; return <div key={key}>
                <b>{label}</b>: {r.missing ? 'Accounting refresh pending' : r.risk ? `${r.units >= 0 ? '+' : ''}${r.units.toFixed(2)}u · ${(100*r.units/r.risk).toFixed(1)}% ROI` : 'pending'}
              </div>; })}
            </div>
            <p className="mt-3 text-xs">Missing spread/total prices assume -110; missing winner prices use estimated entry-market moneylines. Winners risk Strong 2u / Lean 1u / Close 0.5u; spread/total risk 1u. Week 8 is excluded.</p>
          </div>

          <Section title="By tag" aside="Same picks, split by how far model and market disagreed">
            <div className="overflow-x-auto -mx-4 px-4"><table className="sl-table" data-testid="table-record-tags">
              <thead><tr><th>Tag</th><th>Winner</th><th>Spread</th><th>Total</th><th>All</th></tr></thead>
              <tbody>{(Object.keys(TAG_META) as Tag[]).map((t) => {
                const a = t3(); for (const k of ['winner', 'spread', 'total']) { const x = byTag[t][k]; a.w += x.w; a.l += x.l; a.p += x.p; a.pending += x.pending; }
                return <tr key={t}><td><TagChip tag={t} /></td>{['winner', 'spread', 'total'].map((k) => <td key={k}>{recText(byTag[t][k])} <span style={{ color: 'var(--sl-muted)' }}>{pctText(byTag[t][k])}</span></td>)}<td>{recText(a)} <span style={{ color: 'var(--sl-muted)' }}>{pctText(a)}</span></td></tr>;
              })}</tbody>
            </table></div>
          </Section>

          {wk8.length > 0 && (
            <div className="mt-4 rounded-[13px] border border-dashed p-4" style={{ borderColor: '#cbd8cc', background: 'rgba(251,252,247,.65)' }} data-testid="card-week8-prelaunch">
              <div className="flex flex-wrap justify-between items-baseline gap-2 mb-3">
                <h2 className="sl-serif text-[1.1rem] font-semibold" style={{ color: 'var(--sl-ink)' }}>Week 8 · pre-launch, not published before kickoff</h2>
                <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>Excluded from official totals · {wk8.length} games</span>
              </div>
              <div className="grid grid-cols-3 gap-4"><Line k="Winner" t={w8.winner} /><Line k="Spread" t={w8.spread} /><Line k="Total" t={w8.total} /></div>
            </div>
          )}

          <div className="my-4"><PropRecord games={all} season={season} week={week} /></div>

          <Section title="Game log" aside={`${official.length} official`}>
            {official.length ? (
              <div className="overflow-x-auto -mx-4 px-4"><table className="sl-table" data-testid="table-game-log">
                <thead><tr><th>Wk</th><th>Game</th><th>Spread</th><th>Total</th><th>Winner</th><th>Final</th><th>Published</th></tr></thead>
                <tbody>{official.map((g) => {
                  const o = officialOf(g)!, st = statusOfGame(g);
                  return (
                    <tr key={g.game_id} data-testid={`row-game-${g.game_id}`}>
                      <td>{g.season}·{g.week}</td>
                      <td><Link href={`/game/${encodeURIComponent(g.game_id)}`} className="underline decoration-dotted" style={{ color: 'var(--sl-teal)' }}>{g.away_team} @ {g.home_team}</Link></td>
                      {(['spread', 'total', 'winner'] as const).map((k) => { const p = o.picks[k]; return <td key={k}>{p ? <span className="inline-flex items-center gap-1.5"><i className="w-1.5 h-1.5 rounded-full" style={{ background: TAG_META[p.tag].dot }} />{p.pick} {p.result === 'pending' ? <span style={{ color: 'var(--sl-muted)' }}>pending</span> : <ResultChip r={p.result} />}</span> : '—'}</td>; })}
                      <td>{st.state === 'Final' && st.away_score !== null ? `${st.away_score}-${st.home_score}${st.provisional ? ' (prov.)' : ''}` : st.state}</td>
                      <td>{new Date(o.published_at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' })} CT</td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
            ) : <div className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>No picks were published before kickoff for this filter.</div>}
          </Section>
        </>
      )}
    </>
  );
}
