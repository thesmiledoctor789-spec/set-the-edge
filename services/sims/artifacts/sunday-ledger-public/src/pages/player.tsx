import { useEffect } from 'react';
import { Link, useParams } from 'wouter';
import { ArrowLeft } from 'lucide-react';
import { Empty, ErrorState, Section, Skeleton } from '@/components/shell';
import { TeamLogo } from '@/components/game-bits';
import { PropList } from '@/components/prop-list';
import { setMeta } from '@/lib/ledger';
import { americanText, kickoffText, statKey, statLabel, toProps } from '@/lib/props';
import { usePlayer, type PlayerGame, type PlayerLine } from '@/lib/official';

const pct = (p: number | null | undefined) => (p === null || p === undefined ? '-' : `${Math.round(p * 100)}%`);
const edgeTone = (e: number) => (e >= 0.05 ? { background: '#d6ecd9', color: '#1d5a33' } : e >= 0.02 ? { background: '#f7ecc4', color: '#7a5b06' } : { background: '#eceee8', color: '#5d6a66' });
const Edge = ({ e }: { e: number | null | undefined }) => (e === null || e === undefined ? <span /> : (
  <span className="sl-mono text-[.74rem] rounded-full px-2 py-0.5 text-center" style={edgeTone(e)}>{e >= 0 ? '+' : '−'}{Math.abs(e * 100).toFixed(1)}</span>
));
// The order a bettor reads them in.
const ORDER = ['pass_yds', 'pass_att', 'completions', 'pass_tds', 'ints', 'rush_yds', 'rush_att', 'receptions', 'rec_yds', 'rush_rec_yds', 'pass_rush_yds', 'anytime_td', 'two_plus_td'];
const rank = (stat: string) => { const i = ORDER.indexOf(statKey(stat)); return i < 0 ? 99 : i; };
const isTd = (l: PlayerLine) => ['anytime_td', 'two_plus_td'].includes(statKey(l.stat));

function Side({ label, chance, price, book, edge, best }: { label: string; chance: number | null | undefined; price: number | null | undefined; book: string | null | undefined; edge: number | null | undefined; best: boolean }) {
  return (
    <div className="grid grid-cols-[4.6rem_3rem_1fr_auto] items-center gap-2 py-1">
      <span className="text-[.84rem]" style={{ fontWeight: best ? 700 : 400 }}>{label}</span>
      <span className="sl-mono text-[.84rem] text-right" style={{ fontWeight: best ? 700 : 400 }}>{pct(chance)}</span>
      <span className="sl-mono text-[.66rem] truncate" style={{ color: 'var(--sl-muted)' }}>{book ? `${book} ${americanText(price ?? null)}` : ''}</span>
      <Edge e={edge} />
    </div>
  );
}

function Lines({ lines }: { lines: PlayerLine[] }) {
  const sorted = [...lines].sort((a, b) => rank(a.stat) - rank(b.stat));
  return (
    <div className="flex flex-col" data-testid="list-player-lines">
      <div className="grid grid-cols-[4.6rem_3rem_1fr_auto] gap-2 pb-1">
        <span className="sl-label !mb-0">Bet</span><span className="sl-label !mb-0 text-right">Model</span><span className="sl-label !mb-0">Best price</span><span className="sl-label !mb-0 text-right">Edge</span>
      </div>
      {sorted.map((l) => (
        <div key={l.stat} className="border-t py-2" style={{ borderColor: 'var(--sl-line)' }} data-testid={`line-${statKey(l.stat)}`}>
          <div className="flex items-baseline justify-between gap-2">
            <b className="text-[.88rem]">{statLabel(l.stat)}{isTd(l) || l.line === null ? '' : ` ${l.line}`}</b>
            {!isTd(l) && l.median !== null && l.median !== undefined && <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>sim median {l.median}</span>}
          </div>
          {isTd(l) ? <Side label="Yes" chance={l.probability} price={l.price} book={l.book} edge={l.edge} best={(l.edge ?? 0) > 0} /> : (
            <>
              <Side label="Over" chance={l.over_probability} price={l.over_price} book={l.over_book} edge={l.over_edge} best={(l.over_edge ?? 0) > (l.under_edge ?? 0)} />
              <Side label="Under" chance={l.under_probability} price={l.under_price} book={l.under_book} edge={l.under_edge} best={(l.under_edge ?? 0) > (l.over_edge ?? 0)} />
            </>
          )}
          {l.check && <div className="text-[.68rem]" style={{ color: '#9a4826' }}>The sim has him in a small role. Check his status before trusting this edge.</div>}
        </div>
      ))}
    </div>
  );
}

const PROJ: [string, string][] = [['passing_yards', 'Pass yds'], ['pass_attempts', 'Pass att'], ['rushing_yards', 'Rush yds'], ['rush_attempts', 'Carries'], ['receptions', 'Receptions'], ['receiving_yards', 'Rec yds']];
function Projection({ g }: { g: PlayerGame }) {
  const p = g.projection ?? {};
  const cells = PROJ.map(([k, label]) => ({ label, median: p[`${k}_median`], lo: p[`${k}_p10`], hi: p[`${k}_p90`] }))
    .filter((c) => typeof c.median === 'number' && (c.median as number) > 0.5);
  if (!cells.length) return <div className="text-[.78rem]" style={{ color: 'var(--sl-muted)' }}>No projection for him in this sim.</div>;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3" data-testid="grid-player-projection">
      {cells.map((c) => (
        <div key={c.label}>
          <span className="sl-label">{c.label}</span>
          <span className="sl-value block">{(c.median as number).toFixed(1).replace(/\.0$/, '')}</span>
          {typeof c.lo === 'number' && typeof c.hi === 'number' && <span className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>{Math.round(c.lo)} to {Math.round(c.hi)} most games</span>}
        </div>
      ))}
    </div>
  );
}

export default function PlayerPage() {
  const { id } = useParams<{ id: string }>();
  const q = usePlayer(id);
  const d = q.data;
  useEffect(() => {
    setMeta(d ? `${d.player.player_name} props and projection · Sunday Ledger` : 'Player · Sunday Ledger',
      d ? `${d.player.player_name}: this week's simulated projection, every line, the model's chance to hit it and the edge.` : 'NFL player projections and props.');
  }, [d]);
  const back = <Link href="/players" className="inline-flex items-center gap-1.5 text-[.78rem] font-semibold mb-4 transition-colors hover:opacity-70" style={{ color: 'var(--sl-teal)' }} data-testid="link-back-players"><ArrowLeft className="w-3.5 h-3.5" />Players</Link>;
  if (q.isLoading) return <>{back}<Skeleton /></>;
  if (q.isError || !d) return <>{back}{q.error instanceof Error && /404/.test(q.error.message) ? <Empty title="Player not found">He is not in a published sim yet, or the link is incorrect.</Empty> : <ErrorState onRetry={() => q.refetch()} />}</>;
  const now = d.games.find((g) => !g.final && g.kickoff && new Date(g.kickoff).getTime() > Date.now()) ?? null;
  const flagged = now ? toProps(now.plays) : [];
  const earlier = d.games.filter((g) => g !== now).flatMap((g) => toProps(g.official.length ? g.official : g.plays)).filter((r) => r.result);
  const team = d.player.team ?? '';
  return (
    <>
      {back}
      <div className="max-w-2xl mx-auto flex flex-col gap-4">
        <div className="sl-card p-4 flex items-center gap-3.5" data-testid="card-player-head">
          {team && <TeamLogo team={team} size={52} />}
          <div className="min-w-0">
            <h1 className="sl-serif text-[1.8rem] leading-tight font-semibold" style={{ color: 'var(--sl-forest)' }} data-testid="text-player-name">{d.player.player_name}</h1>
            <div className="sl-mono text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>
              {[d.player.position, team].filter(Boolean).join(' · ')}
              {now && <> · <Link href={`/game/${encodeURIComponent(now.game_id)}`} className="underline decoration-dotted">vs {now.opponent}, {kickoffText(now.kickoff)}</Link></>}
            </div>
          </div>
        </div>
        {!now ? <Empty title="No game on the board">His next game has not been simulated yet. Lines appear here once it is.</Empty> : (
          <>
            <Section title="Projection" aside={`Week ${now.week} · 10,000 sims`}><Projection g={now} /></Section>
            <Section title="His lines" aside="Model chance, best price, edge">
              {now.lines.length ? <Lines lines={now.lines} />
                : !now.has_lines && flagged.length ? <PropList rows={flagged} idPrefix="player-flagged" />
                : <div className="text-[.8rem]" style={{ color: 'var(--sl-muted)' }} data-testid="text-no-lines">{now.has_lines ? 'No book has posted a line for him yet. Most Sunday props go up Wednesday or Thursday.' : "His full list of lines appears after this game's next update."}</div>}
              <p className="mt-3 text-[.68rem]" style={{ color: 'var(--sl-muted)' }}>Model is how often the bet hits in 10,000 simulations. Edge is that minus what the market implies, in points. Green is 5 or more.</p>
            </Section>
          </>
        )}
        {earlier.length > 0 && <Section title="Earlier this season" aside="Plays the model flagged, graded"><PropList rows={earlier} step={10} idPrefix="player-history" /></Section>}
      </div>
    </>
  );
}
