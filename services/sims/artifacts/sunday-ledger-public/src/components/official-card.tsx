import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import type { PublicGame } from '@workspace/sims-api-client-react';
import { TeamLogo } from '@/components/game-bits';
import { ct, summary, teamColor } from '@/lib/ledger';
import { MARKETS, TAG_META, compareText, officialOf, statusOfGame, type GameStatus, type OfficialPick, type Market, type Tag } from '@/lib/official';

export function TagChip({ tag }: { tag: Tag }) {
  const m = TAG_META[tag];
  return <span className="sl-mono inline-flex items-center gap-1.5 rounded-full px-2 py-[3px] text-[.6rem] uppercase tracking-[.06em]" style={{ background: m.bg, color: m.fg }}>
    <span className="w-1.5 h-1.5 rounded-full" style={{ background: m.dot }} />{m.label}</span>;
}

export function ResultChip({ r }: { r: OfficialPick['result'] }) {
  if (r === 'pending') return null;
  const s = r === 'W' ? { background: 'var(--sl-forest)', color: '#fbfcf7' } : r === 'L' ? { background: '#f6e6dc', color: '#9a4826' } : { background: '#eceee8', color: '#5d6a66' };
  return <span className="sl-mono rounded-md px-1.5 py-[2px] text-[.66rem] font-semibold" style={s}>{r}</span>;
}

export function StatusChip({ s, away, home, bare = false }: { s: GameStatus; away: string; home: string; bare?: boolean }) {
  if (s.state === 'Scheduled') return <span className="sl-chip">Scheduled</span>;
  // `bare` when the score is already printed large beside the chip.
  const score = !bare && s.away_score !== null && s.home_score !== null ? ` · ${away} ${s.away_score}, ${home} ${s.home_score}` : '';
  if (s.state === 'Live') return <span className="sl-chip inline-flex items-center gap-1.5" style={{ background: '#fbe3d6', color: '#9a4826' }}>
    <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: 'var(--sl-rust)' }} />Live{score}</span>;
  return <span className="sl-chip rust">Final{s.provisional ? ' (provisional)' : ''}{score}</span>;
}

function PickRow({ m, label, p, gid }: { m: Market; label: string; p: OfficialPick; gid: string }) {
  return (
    <div className="py-2.5 first:pt-0 last:pb-0" data-testid={`pick-${m}-${gid}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="sl-label !mb-0 w-[3.6rem] shrink-0">{label}</span>
          <span className="font-bold text-[.95rem] truncate" style={{ color: 'var(--sl-ink)' }}>{p.pick}{p.price != null ? ` (${p.price > 0 ? '+' : ''}${p.price})` : ''}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0"><TagChip tag={p.tag} /><ResultChip r={p.result} /></div>
      </div>
      <div className="sl-mono text-[.68rem] mt-1 pl-[4.1rem]" style={{ color: 'var(--sl-muted)' }}>{compareText(m, p)}</div>
      {p.changed_at && <div className="text-xs mt-1 pl-[4.1rem]">Changed {ct(p.changed_at)}. Was {p.was}.</div>}
      {p.line_note && <div className="text-xs mt-1 pl-[4.1rem]">{p.line_note}</div>}
    </div>
  );
}

/** One pick as a tile: what it is, the pick in large type, how strong, and the result once graded. */
function PickTile({ m, label, p, gid }: { m: Market; label: string; p: OfficialPick; gid: string }) {
  const t = TAG_META[p.tag];
  return (
    <div className="rounded-[10px] px-1.5 py-2.5 text-center flex flex-col items-center gap-1 min-w-0" style={{ background: '#f5f7f0', border: '1px solid var(--sl-line)' }} data-testid={`pick-${m}-${gid}`}>
      <span className="sl-label !mb-0">{label}</span>
      <span className="font-bold text-[.9rem] sm:text-[1.02rem] leading-tight whitespace-nowrap" style={{ color: 'var(--sl-ink)' }}>{p.pick}</span>
      {p.result === 'pending'
        ? <span className="sl-mono inline-flex items-center gap-1 text-[.6rem] uppercase tracking-[.06em]" style={{ color: t.fg }}><i className="w-1.5 h-1.5 rounded-full" style={{ background: t.dot }} />{t.label}</span>
        : <ResultChip r={p.result} />}
    </div>
  );
}

/** Who the model has winning and how often, as one bar in the two teams' colours. */
function WinBar({ away, home, homeWin }: { away: string; home: string; homeWin: number }) {
  const h = Math.round(homeWin * 100), a = 100 - h;
  return (
    <div className="px-4 pb-3" data-testid={`win-bar-${away}-${home}`}>
      <div className="flex justify-between sl-mono text-[.66rem] mb-1" style={{ color: 'var(--sl-muted)' }}>
        <span style={a > h ? { color: 'var(--sl-ink)', fontWeight: 600 } : undefined}>{away} wins {a}%</span>
        <span style={h >= a ? { color: 'var(--sl-ink)', fontWeight: 600 } : undefined}>{home} wins {h}%</span>
      </div>
      <div className="flex h-2 rounded-full overflow-hidden" style={{ background: 'var(--sl-line)' }}>
        <span style={{ width: `${a}%`, background: 'var(--away)' }} /><span style={{ width: 2, background: 'var(--sl-panel)' }} /><span style={{ flex: 1, background: 'var(--home)' }} />
      </div>
    </div>
  );
}

/**
 * The game card. On the board it answers three things at a glance: the projected score, who wins
 * how often, and the three picks. The numbers behind each pick (model line, market line, price,
 * line changes) are on the game page, where `detail` shows them in full.
 */
export function OfficialCard({ g, i = 0, detail = false }: { g: PublicGame; i?: number; detail?: boolean }) {
  const s = summary(g), st = statusOfGame(g), off = officialOf(g);
  const scored = st.state !== 'Scheduled' && st.away_score !== null && st.home_score !== null;
  const sz = detail ? 52 : 44;
  const homeWin = typeof s.win_probability_home === 'number' ? s.win_probability_home : null;
  const whole = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : '—');
  const side = (t: string, proj: unknown, sc: number | null, right: boolean) => (
    <div className={`flex items-center gap-2.5 min-w-0 ${right ? 'flex-row-reverse text-right' : ''}`}>
      <TeamLogo team={t} size={sz} />
      <div className="min-w-0">
        <div className="font-bold text-[.95rem] leading-none mb-1">{t}</div>
        <div className="sl-serif font-semibold leading-none" style={{ fontSize: detail ? '2.3rem' : '2rem', color: 'var(--sl-forest)' }} data-testid={`text-score-${g.game_id}-${t}`}>{scored ? sc : whole(proj)}</div>
      </div>
    </div>
  );
  return (
    <article className="sl-card top flex flex-col" data-testid={`card-game-${g.game_id}`}
      style={{ ['--away' as string]: teamColor(g.away_team, '#1e3a2f'), ['--home' as string]: teamColor(g.home_team, '#176a62'), animationDelay: `${i * 40}ms` }}>
      <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3">
        <span className="sl-mono text-[.7rem] uppercase tracking-[.08em]" style={{ color: 'var(--sl-muted)' }} data-testid={`text-kickoff-${g.game_id}`}>{g.kickoff ? ct(g.kickoff) : 'Kickoff TBD'}</span>
        <span data-testid={`status-game-${g.game_id}`}><StatusChip s={st} away={g.away_team} home={g.home_team} bare /></span>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pb-3">
        {side(g.away_team, s.away_projected_score, st.away_score, false)}
        <span className="sl-mono text-[.6rem] tracking-[.1em] uppercase text-center leading-tight" style={{ color: '#91a19a' }}>{scored ? (st.state === 'Final' ? 'Final' : 'Live') : <>Projected<br />score</>}</span>
        {side(g.home_team, s.home_projected_score, st.home_score, true)}
      </div>
      {scored && <div className="sl-mono text-[.66rem] text-center pb-2.5 -mt-1" style={{ color: 'var(--sl-muted)' }}>Model had it {g.away_team} {whole(s.away_projected_score)}, {g.home_team} {whole(s.home_projected_score)}</div>}
      {!scored && homeWin !== null && <WinBar away={g.away_team} home={g.home_team} homeWin={homeWin} />}
      {st.discrepancy && <div className="mx-4 mb-2 rounded-md px-2.5 py-1.5 text-[.7rem]" style={{ background: '#f7ecc4', color: '#7a5b06' }} data-testid={`status-discrepancy-${g.game_id}`}>Score under review: the official stats feed disagrees with the live final. Grades may change.</div>}
      <div className="border-t px-4 py-3.5 flex-1" style={{ borderColor: 'var(--sl-line)' }}>
        {!off ? <div className="text-[.78rem]" style={{ color: 'var(--sl-muted)' }} data-testid={`status-not-official-${g.game_id}`}>Not published before kickoff. No official picks for this game.</div>
          : detail ? (
            <>
              <h3 className="sl-serif text-[1.08rem] font-semibold mb-2.5" style={{ color: 'var(--sl-forest)' }}>Model picks</h3>
              <div className="divide-y" style={{ borderColor: 'var(--sl-line)' }}>
                {MARKETS.map(({ key, label }) => { const p = off.picks[key]; return p ? <PickRow key={key} m={key} label={label} p={p} gid={g.game_id} /> : null; })}
              </div>
            </>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {MARKETS.map(({ key, label }) => { const p = off.picks[key]; return p ? <PickTile key={key} m={key} label={label} p={p} gid={g.game_id} /> : null; })}
            </div>
          )}
      </div>
      <div className="border-t px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[.74rem]" style={{ borderColor: 'var(--sl-line)' }}>
        {detail ? <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }} data-testid={`text-published-${g.game_id}`}>{off ? `Published ${ct(off.published_at)}` : ''}</span>
          : <Link href={`/game/${encodeURIComponent(g.game_id)}`} className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--sl-forest)' }} data-testid={`link-game-${g.game_id}`}>Full breakdown <ArrowRight className="w-3 h-3" /></Link>}
        <Link href={`/props?game=${encodeURIComponent(g.game_id)}`} className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--sl-teal)' }} data-testid={`link-props-${g.game_id}`}>Player props <ArrowRight className="w-3 h-3" /></Link>
      </div>
    </article>
  );
}
