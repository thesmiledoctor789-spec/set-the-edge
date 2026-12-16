import { useEffect, useMemo, useState } from 'react';
import type { PublicGame } from '@workspace/sims-api-client-react';
import { Empty, ErrorState, PageHead, Skeleton } from '@/components/shell';
import { OfficialCard } from '@/components/official-card';
import { setMeta } from '@/lib/ledger';
import { Link } from 'wouter';
import { useLedger, officialProps, officialPropRecord, officialTds } from '@/lib/official';
import { OfficialTop, OfficialTds } from '@/components/official-props';
import { isLotto } from '@/lib/props';
import { activePeriod } from '@/lib/public-week';

export function periods(games: PublicGame[]) {
  const keys = Array.from(new Set(games.map((g) => `${g.season}-${g.week}`)));
  return keys.map((k) => k.split('-').map(Number) as [number, number]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
}

export default function Board({lastWeek = false}: {lastWeek?:boolean}) {
  const q = useLedger();
  const games = useMemo(() => q.data?.games ?? [], [q.data]);
  const list = useMemo(() => periods(games), [games]);
  const [sel, setSel] = useState<string>('');
  useEffect(() => { setMeta('Sunday Ledger', 'The ten best NFL player props of the week from 10,000 simulations a game, plus a pick on every spread, total and winner. Posted before kickoff, graded after.'); }, []);
  const period = activePeriod(games);
  const current = sel || (period ? `${period[0]}-${period[1]-(lastWeek ? 1 : 0)}` : '');
  const shown = games
    .filter((g) => `${g.season}-${g.week}` === current)
    .sort((a, b) => String(a.kickoff ?? '').localeCompare(String(b.kickoff ?? '')) || a.game_id.localeCompare(b.game_id));

  // The week's official props lead the page: they are what the model is built for.
  const top = shown.flatMap((g) => { const rec = officialPropRecord(g); return rec.length ? rec : officialProps(g); }).filter((r) => !isLotto(r.stat));

  const tds = shown.flatMap(officialTds);

  return (
    <>
      <PageHead kicker={current ? `Season ${current.split('-')[0]} · Week ${current.split('-')[1]}` : 'Games'} title={lastWeek ? 'Last week' : 'This week'}>
        Every game is simulated 10,000 times. The ten best player props and ten anytime TD plays of the week come first, then each game's projected score and the model's three picks. Everything is posted before kickoff and graded after.
      </PageHead>
      {!q.isLoading && !q.isError && shown.length > 0 && (
        <div className="mb-6" data-testid="section-top-props">
          {top.length ? <OfficialTop rows={top} title="Top 10 player props" /> : (
            <div className="sl-card top p-4">
              <h2 className="sl-serif text-[1.4rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>Top 10 player props</h2>
              <p className="text-[.78rem] mt-1" style={{ color: 'var(--sl-muted)' }}>Not locked yet. Each day's plays are posted about an hour before its first kickoff.</p>
            </div>
          )}
          <Link href="/props" className="sl-mono text-[.7rem] underline decoration-dotted inline-block mt-2" style={{ color: 'var(--sl-teal)' }} data-testid="link-all-props">Every prop the model likes</Link>
          {tds.length > 0 && <div className="mt-5"><OfficialTds rows={tds} /></div>}
        </div>
      )}
      <h2 className="sl-serif text-[1.4rem] font-semibold mb-2" style={{ color: 'var(--sl-forest)' }}>Game picks</h2>
      <div className="flex flex-wrap gap-3 mb-3 text-[.7rem] sl-mono" style={{ color: 'var(--sl-muted)' }} data-testid="text-tag-legend">
        <span>How sure the model is:</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full" style={{ background: '#2f8a4f' }} />Strong</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full" style={{ background: '#d9a91c' }} />Lean</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full" style={{ background: '#9aa5a1' }} />Close</span>
      </div>
      {list.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-3 mb-2 -mx-4 px-4" data-testid="select-week">
          {list.filter(([s,w]) => !period || s < period[0] || w <= period[1]).map(([s, w]) => {
            const k = `${s}-${w}`;
            const on = k === current;
            return (
              <button key={k} onClick={() => setSel(k)} data-testid={`button-week-${k}`}
                className="sl-mono shrink-0 rounded-full px-3 py-1.5 text-[.7rem] border transition-colors"
                style={on ? { background: 'var(--sl-forest)', color: '#fbfcf7', borderColor: 'var(--sl-forest)' } : { borderColor: 'var(--sl-line)', color: 'var(--sl-muted)', background: 'var(--sl-panel)' }}>
                {s} · Wk {w}
              </button>
            );
          })}
        </div>
      )}
      {q.isLoading ? <Skeleton /> : q.isError ? <ErrorState onRetry={() => q.refetch()} /> : !shown.length ? (
        <Empty title="Nothing published yet">Picks appear here once they are published. Each one carries its publish time.</Empty>
      ) : (
        <div className="grid gap-3 md:gap-4 md:grid-cols-2">
          {shown.map((g, i) => <OfficialCard key={g.game_id} g={g} i={i} />)}
        </div>
      )}
    </>
  );
}
