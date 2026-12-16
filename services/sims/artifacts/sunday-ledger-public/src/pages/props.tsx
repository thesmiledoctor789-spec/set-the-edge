import { useEffect, useMemo, useState } from 'react';
import { useSearch } from 'wouter';
import { Empty, ErrorState, PageHead, Skeleton } from '@/components/shell';
import { PropList } from '@/components/prop-list';
import { EMPTY_FILTER, applyFilter } from '@/components/prop-filters';
import { kickoffText, plausible, statGroup, toProps } from '@/lib/props';
import { setMeta } from '@/lib/ledger';
import { useLedger, useWeekProps, officialProps, officialPropRecord, officialTds } from '@/lib/official';
import { OfficialTop, OfficialTds } from '@/components/official-props';

const GROUPS = ['All', 'Passing', 'Rushing', 'Receiving', 'TDs'] as const;

export default function PropsPage() {
  const q = useLedger();
  const search = useSearch();
  const games = useMemo(() => q.data?.games ?? [], [q.data]);
  const official = useMemo(() => games.flatMap((g) => { const rec = officialPropRecord(g); return rec.length ? rec : officialProps(g); }), [games]);
  // Weeks that have anything to show: props the model likes (counted in the board data) or official plays.
  const weeks = useMemo(() => [...new Set([
    ...games.filter((g) => Number((g as { prop_count?: number }).prop_count ?? 0) > 0).map((g) => `${g.season}-${g.week}`),
    ...official.map((r) => `${r.season}-${r.week}`),
  ])].sort((a, b) => {
    const [as, aw] = a.split('-').map(Number), [bs, bw] = b.split('-').map(Number); return bs - as || bw - aw;
  }), [games, official]);
  const urlGame = new URLSearchParams(search).get('game') ?? '';
  const urlWeek = useMemo(() => { const g = games.find((x) => x.game_id === urlGame); return g ? `${g.season}-${g.week}` : ''; }, [games, urlGame]);
  const [week, setWeek] = useState('');
  const [game, setGame] = useState(urlGame);
  const [group, setGroup] = useState<(typeof GROUPS)[number]>('All');
  const [name, setName] = useState('');
  useEffect(() => { setGame(urlGame); }, [urlGame]);
  useEffect(() => { setMeta('Props · Sunday Ledger', 'NFL player props the model likes: the bet, the best price, how often it hits in 10,000 sims, and the edge.'); }, []);
  const wk = week || urlWeek || weeks[0] || '';
  // Only the chosen week's props are downloaded.
  const [wkSeason, wkWeek] = wk ? wk.split('-').map(Number) : [null, null];
  const wp = useWeekProps(wkSeason, wkWeek);
  const loaded = wp.data && `${wp.data.season}-${wp.data.week}` === wk ? wp.data : undefined;
  const inWeek = useMemo(() => plausible((loaded?.games ?? []).flatMap((g) => toProps(g.props))), [loaded]);
  const weekGames = games.filter((g) => `${g.season}-${g.week}` === wk && inWeek.some((r) => r.game_id === g.game_id))
    .sort((a, b) => String(a.kickoff ?? '').localeCompare(String(b.kickoff ?? '')));
  const needle = name.trim().toLowerCase();
  // Best price per play, biggest edge first.
  const rows = applyFilter(inWeek, { ...EMPTY_FILTER, game }).filter((r) =>
    (group === 'All' || statGroup(r.stat) === group) && (!needle || r.player_name.toLowerCase().includes(needle)));
  const offWeek = official.filter((r) => `${r.season}-${r.week}` === wk && (!game || r.game_id === game));
  const tdWeek = games.flatMap(officialTds).filter((r) => `${r.season}-${r.week}` === wk && (!game || r.game_id === game));
  const cls = 'sl-mono rounded-full border px-3 py-2 text-[.74rem] bg-[var(--sl-panel)] border-[var(--sl-line)] min-w-0';
  const chip = (on: boolean) => (on ? { background: 'var(--sl-forest)', color: '#fbfcf7', borderColor: 'var(--sl-forest)' } : { borderColor: 'var(--sl-line)', color: 'var(--sl-muted)', background: 'var(--sl-panel)' });

  return (
    <>
      <PageHead kicker="Player props" title="Player props">The model's ten official plays each week, then every other prop where it sees an edge. "Model says" is how often the bet hits in 10,000 simulations; edge is that minus what the price implies.</PageHead>
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : !weeks.length ? (
        <Empty title="No props published yet">Props appear here once the week's games are simulated.</Empty>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mb-4">
            <select className={cls} value={wk} onChange={(e) => { setWeek(e.target.value); setGame(''); }} data-testid="select-prop-week">
              {weeks.map((w) => { const [s, n] = w.split('-'); return <option key={w} value={w}>{s} · Week {n}</option>; })}
            </select>
            <select className={`${cls} flex-1`} style={{ maxWidth: 320 }} value={game} onChange={(e) => setGame(e.target.value)} data-testid="select-prop-game">
              <option value="">All games</option>
              {weekGames.map((g) => <option key={g.game_id} value={g.game_id}>{g.away_team} @ {g.home_team} · {kickoffText(g.kickoff ?? null)}</option>)}
            </select>
          </div>
          <OfficialTop rows={offWeek} />
          {tdWeek.length > 0 && <div className="mt-5"><OfficialTds rows={tdWeek} /></div>}
          <h2 className="sl-serif text-[1.3rem] font-semibold mt-6 mb-1" style={{ color: 'var(--sl-forest)' }}>More edges</h2>
          <p className="text-[.76rem] mb-3" style={{ color: 'var(--sl-muted)' }} data-testid="text-not-graded">Every other prop where the model sees an edge, biggest first. Only the official plays above count in the record.</p>
          <div className="flex flex-wrap items-center gap-1.5 mb-3">
            {GROUPS.map((x) => <button key={x} className="sl-mono rounded-full border px-3 py-1.5 text-[.7rem]" style={chip(group === x)} onClick={() => setGroup(x)} data-testid={`button-prop-group-${x}`}>{x}</button>)}
            <input className={`${cls} flex-1`} style={{ minWidth: 150, maxWidth: 260 }} placeholder="Find a player" value={name} onChange={(e) => setName(e.target.value)} data-testid="input-prop-player" />
            <span className="sl-mono text-[.66rem] ml-auto" style={{ color: 'var(--sl-muted)' }} data-testid="text-prop-count">{rows.length} plays</span>
          </div>
          {!loaded && wp.isError ? <ErrorState onRetry={() => wp.refetch()} /> : !loaded ? <Skeleton /> : rows.length ? <PropList rows={rows} /> : <Empty title="Nothing matches">No props match. Try another game or clear the search.</Empty>}
        </>
      )}
    </>
  );
}
