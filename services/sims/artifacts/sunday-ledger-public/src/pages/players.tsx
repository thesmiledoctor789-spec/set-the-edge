import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { Search } from 'lucide-react';
import { Empty, ErrorState, PageHead, Skeleton } from '@/components/shell';
import { TeamLogo } from '@/components/game-bits';
import { setMeta } from '@/lib/ledger';
import { usePlayers } from '@/lib/official';

const POSITIONS = ['All', 'QB', 'RB', 'WR', 'TE'] as const;

/** Look a player up by name. Each one opens his page: projection, every line, the model's chance and the edge. */
export default function PlayersPage() {
  const q = usePlayers();
  const [name, setName] = useState('');
  const [pos, setPos] = useState<(typeof POSITIONS)[number]>('All');
  const [shown, setShown] = useState(60);
  useEffect(() => { setMeta('Players · Sunday Ledger', "Look up any NFL player: this week's projection, every line, the model's chance to hit it and the edge."); }, []);
  const needle = name.trim().toLowerCase();
  const rows = useMemo(() => (q.data?.players ?? [])
    .filter((p) => (pos === 'All' || p.position === pos) && (!needle || p.player_name.toLowerCase().includes(needle) || p.team.toLowerCase() === needle))
    // With no search, the players who have lines come first.
    .sort((a, b) => (needle ? 0 : (b.lines > 0 ? 1 : 0) - (a.lines > 0 ? 1 : 0)) || a.player_name.localeCompare(b.player_name)), [q.data, needle, pos]);
  const chip = (on: boolean) => (on ? { background: 'var(--sl-forest)', color: '#fbfcf7', borderColor: 'var(--sl-forest)' } : { borderColor: 'var(--sl-line)', color: 'var(--sl-muted)', background: 'var(--sl-panel)' });
  return (
    <>
      <PageHead kicker={q.data ? `Week ${q.data.week}` : 'This week'} title="Players">Search a player to see his projection, every line the books have posted, how often the sim hits it, and the edge.</PageHead>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <label className="flex items-center gap-2 rounded-full border px-3 py-2 flex-1 min-w-[12rem]" style={{ borderColor: 'var(--sl-line)', background: 'var(--sl-panel)', maxWidth: 360 }}>
          <Search size={14} style={{ color: 'var(--sl-muted)' }} />
          <input className="bg-transparent outline-none text-[.86rem] w-full" placeholder="Player or team (JAX)" value={name} onChange={(e) => { setName(e.target.value); setShown(60); }} data-testid="input-player-search" autoFocus />
        </label>
        <div className="flex gap-1">
          {POSITIONS.map((p) => <button key={p} className="sl-mono rounded-full border px-2.5 py-1.5 text-[.7rem]" style={chip(pos === p)} onClick={() => { setPos(p); setShown(60); }} data-testid={`chip-pos-${p}`}>{p}</button>)}
        </div>
      </div>
      {q.isLoading ? <Skeleton /> : q.isError ? (q.error instanceof Error && /404/.test(q.error.message)
        ? <Empty title="No players yet">Players appear here once the week's games are simulated.</Empty> : <ErrorState onRetry={() => q.refetch()} />)
        : !rows.length ? <Empty title="No player found">Check the spelling, or try the team code.</Empty> : (
          <div className="sl-card" data-testid="list-players">
            <ol>
              {rows.slice(0, shown).map((p) => (
                <li key={p.player_id} className="border-t first:border-t-0" style={{ borderColor: 'var(--sl-line)' }}>
                  <Link href={`/player/${p.player_id}`} className="flex items-center gap-3 px-4 py-2.5 sl-hover" data-testid={`row-player-${p.player_id}`}>
                    <TeamLogo team={p.team} size={26} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[.92rem] font-semibold truncate">{p.player_name}</span>
                      <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>{p.position ?? ''} · {p.team} vs {p.opponent}</span>
                    </span>
                    <span className="sl-mono text-[.66rem] text-right" style={{ color: 'var(--sl-muted)' }}>{p.lines ? `${p.lines} line${p.lines === 1 ? '' : 's'}` : 'projection'}</span>
                  </Link>
                </li>
              ))}
            </ol>
            {rows.length > shown && <button className="w-full border-t py-3 text-[.8rem] font-semibold" style={{ borderColor: 'var(--sl-line)', color: 'var(--sl-teal)' }} onClick={() => setShown(shown + 120)} data-testid="button-players-more">Show more ({rows.length - shown} left)</button>}
          </div>
        )}
    </>
  );
}
