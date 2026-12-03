import { useMemo } from 'react';
import { PROP_TYPES, bestBook, kickoffText, roleOf, sideFilter, statKey, strengthOf, type PropRow } from '@/lib/props';

export type PropFilter = { game: string; team: string; position: string; role: string; type: string; side: string; strength: string; sort: string; qualified?: string };
export const EMPTY_FILTER: PropFilter = { game: '', team: '', position: '', role: '', type: '', side: '', strength: '', sort: 'edge', qualified: '' };

export const SORTS = [
  { key: 'edge', label: 'Edge' }, { key: 'prob', label: 'Sim probability' }, { key: 'ev', label: 'EV' }, { key: 'kickoff', label: 'Kickoff' },
];

export function applyFilter(rows: PropRow[], f: PropFilter, dedupe = true): PropRow[] {
  const base = dedupe ? bestBook(rows) : rows;
  const out = base.filter((r) =>
    (!f.game || r.game_id === f.game) && (!f.team || r.team === f.team) && (!f.position || (r.position ?? '').toUpperCase() === f.position) &&
    (!f.role || roleOf(r) === f.role) && (!f.type || statKey(r.stat) === f.type) && (!f.side || sideFilter(r) === f.side) &&
    (!f.strength || strengthOf(r) === f.strength) &&
    (!f.qualified || (f.qualified === 'yes' ? r.qualified !== false : r.qualified === false)));
  const v = (x: number | null) => x ?? -Infinity;
  const kt = (r: PropRow) => (r.kickoff ? new Date(r.kickoff).getTime() : Infinity);
  return out.sort((a, b) =>
    f.sort === 'prob' ? v(b.probability) - v(a.probability)
      : f.sort === 'ev' ? v(b.ev) - v(a.ev)
        : f.sort === 'kickoff' ? kt(a) - kt(b) || a.game_id.localeCompare(b.game_id)
          : v(b.probability_edge) - v(a.probability_edge));
}

export function PropFilters({ rows, f, set, cls, admin = false }: { rows: PropRow[]; f: PropFilter; set: (f: PropFilter) => void; cls: string; admin?: boolean }) {
  const games = useMemo(() => {
    const m = new Map<string, PropRow>();
    for (const r of rows) if (!m.has(r.game_id)) m.set(r.game_id, r);
    return [...m.values()].sort((a, b) => (a.kickoff ?? '').localeCompare(b.kickoff ?? ''));
  }, [rows]);
  const teams = useMemo(() => [...new Set(rows.map((r) => r.team).filter(Boolean))].sort(), [rows]);
  const sel = (k: keyof PropFilter, label: string, opts: [string, string][], all = 'All') => (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="sl-label !mb-0">{label}</span>
      <select className={cls} value={f[k] ?? ''} onChange={(e) => set({ ...f, [k]: e.target.value })} data-testid={`select-prop-${k}`}>
        {k !== 'sort' && <option value="">{all}</option>}
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
      {sel('game', 'Game', games.map((g) => [g.game_id, `${g.away_team} @ ${g.home_team} · ${kickoffText(g.kickoff)}`]))}
      {sel('team', 'Team', teams.map((t) => [t, t]))}
      {sel('position', 'Position', ['QB', 'RB', 'WR', 'TE'].map((p) => [p, p]))}
      {sel('role', 'Role', [['Starter', 'Starter'], ['Backup', 'Backup'], ['Unknown', 'Unknown']])}
      {sel('type', 'Prop type', PROP_TYPES.map((t) => [t.key, t.label]))}
      {sel('side', 'Side', [['over', 'Over'], ['under', 'Under']])}
      {sel('strength', 'Strength', [['Strong', 'Strong'], ['Lean', 'Lean'], ['Slight', 'Slight']])}
      {sel('sort', 'Sort by', SORTS.map((s) => [s.key, s.label]))}
      {admin && sel('qualified', 'Threshold', [['yes', 'Qualified'], ['no', 'Sub-threshold']])}
      <div className="flex items-end">
        <button type="button" className={`${cls} font-semibold`} onClick={() => set({ ...EMPTY_FILTER })} data-testid="button-prop-clear">Clear filters</button>
      </div>
    </div>
  );
}
