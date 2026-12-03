import { useEffect, useMemo, useState } from 'react';
import type { PublicGame } from '@workspace/sims-api-client-react';
import { Empty, ErrorState, PageHead, Skeleton } from '@/components/shell';
import { OfficialCard } from '@/components/official-card';
import { setMeta } from '@/lib/ledger';
import { useLedger } from '@/lib/official';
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
  useEffect(() => { setMeta('Sunday Ledger · Games', 'NFL model picks for every game: spread, total and winner, published before kickoff.'); }, []);
  const period = activePeriod(games);
  const current = sel || (period ? `${period[0]}-${period[1]-(lastWeek ? 1 : 0)}` : '');
  const shown = games
    .filter((g) => `${g.season}-${g.week}` === current)
    .sort((a, b) => String(a.kickoff ?? '').localeCompare(String(b.kickoff ?? '')) || a.game_id.localeCompare(b.game_id));

  return (
    <>
      <PageHead kicker={current ? `Season ${current.split('-')[0]} · Week ${current.split('-')[1]}` : 'Games'} title={lastWeek ? "Last week's picks" : "This week's picks"}>
        First picks publish Tuesday at 8 AM CT. Entry lines stay fixed unless a material change authorizes a new side; picks freeze before kickoff.
      </PageHead>
      <div className="flex flex-wrap gap-3 mb-3 text-[.7rem] sl-mono" style={{ color: 'var(--sl-muted)' }} data-testid="text-tag-legend">
        <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full" style={{ background: '#9aa5a1' }} />Close, no lean</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full" style={{ background: '#d9a91c' }} />Lean</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full" style={{ background: '#2f8a4f' }} />Strong</span>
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
