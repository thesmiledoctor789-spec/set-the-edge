import { Link } from 'wouter';
import { TeamLogo } from '@/components/game-bits';
import {
  americanText, edgeText, evText, kickoffText, lineText, probText, resultOf, roleOf, statLabel, statusOf, strengthOf, type PropRow,
} from '@/lib/props';

const resTone: Record<string, string> = { W: 'sl-chip lock', L: 'sl-chip rust', P: 'sl-chip' };

export function PropsTable({ rows, idPrefix = 'prop', admin = false }: { rows: PropRow[]; idPrefix?: string; admin?: boolean }) {
  return (
    <div className="overflow-x-auto -mx-4 px-4">
      <table className="sl-table" data-testid={`table-${idPrefix}`}>
        <thead><tr>
          <th>Player</th><th>Matchup</th><th>Kickoff</th><th>Prop</th><th>Line</th><th>Book</th><th>Price</th><th>Sim prob</th><th>Edge</th><th>EV</th>{admin && <th>Strength</th>}<th>Status</th>{admin && <th>Result</th>}
          {admin && <><th>Qualified</th><th>Shadow prob</th></>}
        </tr></thead>
        <tbody>{rows.map((r, i) => {
          const st = statusOf(r), res = resultOf(r), str = strengthOf(r), role = roleOf(r);
          return (
            <tr key={`${r.game_id}-${r.player_id ?? r.player_name}-${r.stat}-${r.side}-${i}`} data-testid={`row-${idPrefix}-${i}`} style={admin && r.qualified === false ? { opacity: 0.62 } : undefined}>
              <td>
                <div className="flex items-center gap-2">
                  <TeamLogo team={r.team} size={20} />
                  <div className="leading-tight">
                    <div className="font-sans font-semibold text-[.8rem]" style={{ color: 'var(--sl-ink)' }}>{r.player_name}</div>
                    <div className="text-[.6rem]" style={{ color: 'var(--sl-muted)' }}>{r.position ?? '-'} · {role}</div>
                  </div>
                </div>
              </td>
              <td>{admin ? `${r.team} vs ${r.opponent}` : <Link href={`/game/${encodeURIComponent(r.game_id)}`} className="underline decoration-dotted" style={{ color: 'var(--sl-teal)' }}>{r.team} vs {r.opponent}</Link>}</td>
              <td>{kickoffText(r.kickoff)}</td>
              <td>{statLabel(r.stat)}</td>
              <td className="font-semibold">{lineText(r)}</td>
              <td>{r.book ?? '-'}</td>
              <td>{americanText(r.price)}</td>
              <td>{probText(r.probability)}</td>
              <td style={{ color: (r.probability_edge ?? 0) >= 0 ? 'var(--sl-teal)' : 'var(--sl-rust)' }}>{edgeText(r.probability_edge)}</td>
              <td>{evText(r.ev)}</td>
              {admin && <td>{str ? <span className={str === 'Strong' ? 'sl-chip lock' : str === 'Lean' ? 'sl-chip' : 'sl-chip rust'}>{str}</span> : '-'}</td>}
              <td><span className="sl-chip" style={st === 'open' ? { background: '#dcece8', color: 'var(--sl-teal)' } : undefined}>{!admin && st === 'locked' ? 'started' : st}</span></td>
              {admin && <td>{res ? <span className={resTone[res]}>{res === 'W' ? 'Hit' : res === 'L' ? 'Miss' : 'Push'}</span> : st === 'final' ? (r.result ?? '-') : '-'}</td>}
              {admin && <><td>{r.qualified === false ? 'no' : r.qualified ? 'yes' : '-'}</td><td>{probText(r.shadow_probability ?? null)}</td></>}
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}
