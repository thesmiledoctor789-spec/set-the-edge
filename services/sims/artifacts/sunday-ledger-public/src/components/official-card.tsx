import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import type { PublicGame } from '@workspace/sims-api-client-react';
import { TeamLogo } from '@/components/game-bits';
import { ct, fmt1, summary, teamColor } from '@/lib/ledger';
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

export function StatusChip({ s, away, home }: { s: GameStatus; away: string; home: string }) {
  if (s.state === 'Scheduled') return <span className="sl-chip">Scheduled</span>;
  const score = s.away_score !== null && s.home_score !== null ? ` · ${away} ${s.away_score}, ${home} ${s.home_score}` : '';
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

export function OfficialCard({ g, i = 0, detail = false }: { g: PublicGame; i?: number; detail?: boolean }) {
  const s = summary(g), st = statusOfGame(g), off = officialOf(g);
  const scored = st.state !== 'Scheduled' && st.away_score !== null && st.home_score !== null;
  const sz = detail ? 48 : 36;
  return (
    <article className="sl-card top flex flex-col" data-testid={`card-game-${g.game_id}`}
      style={{ ['--away' as string]: teamColor(g.away_team, '#1e3a2f'), ['--home' as string]: teamColor(g.home_team, '#176a62'), animationDelay: `${i * 40}ms` }}>
      <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2.5">
        <span className="sl-mono text-[.7rem] uppercase tracking-[.08em]" style={{ color: 'var(--sl-muted)' }} data-testid={`text-kickoff-${g.game_id}`}>{g.kickoff ? ct(g.kickoff) : 'Kickoff TBD'}</span>
        <span data-testid={`status-game-${g.game_id}`}><StatusChip s={st} away={g.away_team} home={g.home_team} /></span>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pb-3">
        {[{ t: g.away_team, proj: s.away_projected_score, sc: st.away_score, right: false }, null, { t: g.home_team, proj: s.home_projected_score, sc: st.home_score, right: true }].map((x, k) => x === null
          ? <span key={k} className="sl-mono text-[.64rem] tracking-[.12em]" style={{ color: '#91a19a' }}>AT</span>
          : (
            <div key={k} className={`flex items-center gap-2 min-w-0 ${x.right ? 'flex-row-reverse text-right' : ''}`}>
              <TeamLogo team={x.t} size={sz} />
              <div className="min-w-0">
                <div className="font-bold text-[.9rem]">{x.t}</div>
                <div className="sl-mono text-[.62rem]" style={{ color: 'var(--sl-muted)' }}>Proj {fmt1(x.proj)}</div>
              </div>
              {scored && <span className={`sl-mono text-[1.5rem] ${x.right ? 'mr-auto' : 'ml-auto'}`} style={{ color: 'var(--sl-forest)' }}>{x.sc}</span>}
            </div>
          ))}
      </div>
      {st.discrepancy && <div className="mx-4 mb-2 rounded-md px-2.5 py-1.5 text-[.7rem]" style={{ background: '#f7ecc4', color: '#7a5b06' }} data-testid={`status-discrepancy-${g.game_id}`}>Score under review: the official stats feed disagrees with the live final. Grades may change.</div>}
      <div className="border-t px-4 py-3.5 flex-1" style={{ borderColor: 'var(--sl-line)' }}>
        <h3 className="sl-serif text-[1.08rem] font-semibold mb-2.5" style={{ color: 'var(--sl-forest)' }}>Model picks</h3>
        {off ? (
          <div className="divide-y" style={{ borderColor: 'var(--sl-line)' }}>
            {MARKETS.map(({ key, label }) => { const p = off.picks[key]; return p ? <PickRow key={key} m={key} label={label} p={p} gid={g.game_id} /> : null; })}
          </div>
        ) : <div className="text-[.78rem]" style={{ color: 'var(--sl-muted)' }} data-testid={`status-not-official-${g.game_id}`}>Not published before kickoff. No official picks for this game.</div>}
      </div>
      <div className="border-t px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[.72rem]" style={{ borderColor: 'var(--sl-line)' }}>
        <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }} data-testid={`text-published-${g.game_id}`}>{off ? `Published ${ct(off.published_at)}` : ''}</span>
        <span className="flex gap-3">
          <Link href={`/props?game=${encodeURIComponent(g.game_id)}`} className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--sl-teal)' }} data-testid={`link-props-${g.game_id}`}>See props for this game <ArrowRight className="w-3 h-3" /></Link>
          {!detail && <Link href={`/game/${encodeURIComponent(g.game_id)}`} className="font-semibold" style={{ color: 'var(--sl-forest)' }} data-testid={`link-game-${g.game_id}`}>Details</Link>}
        </span>
      </div>
    </article>
  );
}
