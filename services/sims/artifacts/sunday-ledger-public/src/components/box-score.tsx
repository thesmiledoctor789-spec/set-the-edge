import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { fmt1, num, playerRows, type Row } from '@/lib/ledger';
import { PlayerLink } from '@/components/player-link';

/**
 * Projected box score shared by admin and public game pages. It only pivots the
 * player projection rows already produced by the sim; missing stats render as a dash.
 */
type Q = { mean: number | null; p10: number | null; median: number | null; p90: number | null };
type P = { name: string; team: string; pos: string; id?: string; s: Record<string, Q> };

const ALIAS: Record<string, string[]> = {
  comp: ['completions', 'passing_completions', 'pass_completions'],
  att: ['pass_attempts', 'passing_attempts', 'attempts'],
  pyds: ['passing_yards', 'pass_yards'],
  ptd: ['passing_tds', 'pass_tds', 'passing_touchdowns'],
  int: ['interceptions', 'ints', 'passing_interceptions'],
  sack: ['sacks', 'sacked', 'times_sacked'],
  car: ['carries', 'rush_attempts', 'rushing_attempts'],
  ryds: ['rushing_yards', 'rush_yards'],
  rtd: ['rushing_tds', 'rush_tds', 'rushing_touchdowns'],
  rec: ['receptions'],
  tgt: ['targets'],
  wyds: ['receiving_yards', 'rec_yards'],
  wtd: ['receiving_tds', 'rec_tds', 'receiving_touchdowns'],
};

function pivot(rows: Row[]): P[] {
  const m = new Map<string, P>();
  for (const r of playerRows(rows)) {
    const k = `${r.team}|${r.name}`;
    const p = m.get(k) ?? { name: r.name, team: r.team, pos: r.pos, s: {} };
    p.s[r.stat] = { mean: r.mean, p10: r.p10, median: r.median, p90: r.p90 };
    m.set(k, p);
  }
  // The player's id, when the sim row carries one, links his name to his page.
  for (const r of rows) {
    const p = m.get(`${String(r.team ?? '—')}|${String(r.player_name ?? '—')}`);
    if (p && typeof r.player_id === 'string') p.id = r.player_id;
  }
  return [...m.values()];
}
const get = (p: P, k: string): Q | null => { for (const a of ALIAS[k]) if (p.s[a]) return p.s[a]; return null; };
const med = (p: P, k: string) => { const q = get(p, k); return q ? q.median ?? q.mean : null; };
const v = (p: P, k: string) => fmt1(med(p, k));
const range = (p: P, k: string) => { const q = get(p, k); return q && q.p10 !== null && q.p90 !== null ? `${fmt1(q.p10)}–${fmt1(q.p90)}` : '–'; };

type Col = { h: string; k: string; pair?: string };
const PASS: Col[] = [{ h: 'C/Att', k: 'comp', pair: 'att' }, { h: 'Yds', k: 'pyds' }, { h: 'TD', k: 'ptd' }, { h: 'Int', k: 'int' }, { h: 'Sk', k: 'sack' }];
const RUSH: Col[] = [{ h: 'Car', k: 'car' }, { h: 'Yds', k: 'ryds' }, { h: 'TD', k: 'rtd' }];
const RECV: Col[] = [{ h: 'Rec/Tgt', k: 'rec', pair: 'tgt' }, { h: 'Yds', k: 'wyds' }, { h: 'TD', k: 'wtd' }];

function Block({ title, rows, cols, wide }: { title: string; rows: P[]; cols: Col[]; wide: boolean }) {
  return (
    <div className="min-w-0">
      <div className="sl-label">{title}</div>
      {rows.length ? (
        <div className="overflow-x-auto"><table className="sl-table">
          <thead><tr><th>Player</th>{cols.map((c) => <th key={c.h} className="!text-right">{c.h}</th>)}</tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.name}>
              <td className="!whitespace-normal"><PlayerLink id={p.id}>{p.name}</PlayerLink> <span className="text-[.6rem]" style={{ color: 'var(--sl-muted)' }}>{p.pos}</span></td>
              {cols.map((c) => (
                <td key={c.h} className="!text-right">
                  {c.pair ? `${v(p, c.k)}/${v(p, c.pair)}` : v(p, c.k)}
                  {wide && <div className="text-[.58rem]" style={{ color: 'var(--sl-muted)' }}>{c.pair ? `${range(p, c.k)} / ${range(p, c.pair)}` : range(p, c.k)}</div>}
                </td>
              ))}
            </tr>
          ))}</tbody>
        </table></div>
      ) : <div className="text-[.72rem] py-1" style={{ color: 'var(--sl-muted)' }}>Not projected.</div>}
    </div>
  );
}

export function BoxScore({ players, away, home, summary = {}, idPrefix = 'box' }: { players: unknown; away: string; home: string; summary?: Row; idPrefix?: string }) {
  const [wide, setWide] = useState(false);
  const all = useMemo(() => {
    const rows = pivot((Array.isArray(players) ? players : []).filter((x): x is Row => !!x && typeof x === 'object'));
    for (const [side, team] of [['away',away],['home',home]]) {
      const qb = rows.filter(p=>p.team===team && get(p,'pyds')).sort((a,b)=>(med(b,'pyds')??0)-(med(a,'pyds')??0))[0];
      if (qb && num(summary[`${side}_sacks_median`]) !== null) qb.s.sacks = {
        mean:num(summary[`${side}_sacks_mean`]), median:num(summary[`${side}_sacks_median`]),
        p10:num(summary[`${side}_sacks_p10`]), p90:num(summary[`${side}_sacks_p90`])
      };
    }
    return rows;
  }, [players,summary,away,home]);
  if (!all.length) return <div className="text-[.78rem]" style={{ color: 'var(--sl-muted)' }} data-testid={`${idPrefix}-empty`}>Projected box score unavailable: no player projections in this sim.</div>;
  const top = (team: string, k: string, n: number, filter?: (p: P) => boolean) =>
    all.filter((p) => p.team === team && get(p, k) && (!filter || filter(p))).sort((a, b) => (med(b, k) ?? 0) - (med(a, k) ?? 0)).slice(0, n);
  return (
    <div className="flex flex-col gap-3" data-testid={idPrefix}>
      <div className="flex items-center justify-between gap-2">
        <span className="sl-mono text-[.64rem]" style={{ color: 'var(--sl-muted)' }}>Sim medians{wide ? ', with p10–p90 range' : ''}. Sk = team sacks taken.</span>
        <button type="button" onClick={() => setWide(!wide)} className="sl-mono text-[.64rem] uppercase tracking-[.06em] inline-flex items-center gap-1" style={{ color: 'var(--sl-teal)' }} data-testid={`${idPrefix}-toggle-range`}>
          {wide ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{wide ? 'Hide ranges' : 'Show p10–p90'}
        </button>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        {[away, home].map((t) => (
          <div key={t} className="flex flex-col gap-3 min-w-0" data-testid={`${idPrefix}-team-${t}`}>
            <div className="font-bold text-[.9rem]" style={{ color: 'var(--sl-forest)' }}>{t}</div>
            <Block title="Passing" rows={top(t, 'pyds', 1)} cols={PASS} wide={wide} />
            <Block title="Rushing" rows={top(t, 'ryds', 3)} cols={RUSH} wide={wide} />
            <Block title="Receiving" rows={top(t, 'wyds', 5)} cols={RECV} wide={wide} />
          </div>
        ))}
      </div>
    </div>
  );
}
