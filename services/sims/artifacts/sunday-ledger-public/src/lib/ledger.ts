import type { PublicGame } from '@workspace/sims-api-client-react';

export type Row = Record<string, unknown>;

const TEAM_COLORS: Record<string, string> = {
  ARI: '#97233F', ATL: '#A71930', BAL: '#241773', BUF: '#00338D', CAR: '#0085CA', CHI: '#0B162A',
  CIN: '#FB4F14', CLE: '#311D00', DAL: '#003594', DEN: '#FB4F14', DET: '#0076B6', GB: '#203731',
  HOU: '#03202F', IND: '#002C5F', JAX: '#006778', KC: '#E31837', LV: '#A5ACAF', LAC: '#0080C6',
  LAR: '#003594', LA: '#003594', MIA: '#008E97', MIN: '#4F2683', NE: '#002244', NO: '#D3BC8D',
  NYG: '#0B2265', NYJ: '#125740', PHI: '#004C54', PIT: '#FFB612', SF: '#AA0000', SEA: '#002244',
  TB: '#D50A0A', TEN: '#0C2340', WAS: '#5A1414', WSH: '#5A1414',
};
export const teamColor = (t: string, fb: string) => TEAM_COLORS[t?.toUpperCase()] ?? fb;
export const logoCode = (t: string) => {
  const c = (t || '').toLowerCase();
  return c === 'la' ? 'lar' : c === 'was' ? 'wsh' : c;
};

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export const str = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : String(v);

export const fmt1 = (v: unknown) => {
  const n = num(v);
  return n === null ? '-' : n.toFixed(1);
};
export const pct = (v: unknown) => {
  const n = num(v);
  if (n === null) return 'Unavailable';
  return `${Math.round((Math.abs(n) <= 1 ? n * 100 : n))}%`;
};
export const price = (v: unknown) => {
  const n = num(v);
  return n === null ? '-' : `${n > 0 ? '+' : ''}${Math.round(n)}`;
};

/** Home-positive margin → "HOME -3.5" (admin `spread`). */
export { formatSpread as spreadLabel } from './spread-format.mjs';

export function ct(value: unknown, withDay = true): string {
  const s = str(value);
  if (!s) return 'Unavailable';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const opts: Intl.DateTimeFormatOptions = {
    timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit',
    ...(withDay ? { weekday: 'short', month: 'numeric', day: 'numeric' } : {}),
  };
  return `${new Intl.DateTimeFormat('en-US', opts).format(d)} CT`;
}

export const summary = (g: PublicGame) => (g.summary ?? {}) as Row;
export const lineOf = (l: unknown) => (l && typeof l === 'object' ? (l as Row) : {}) as Row;
export const lineSpread = (l: Row) => num(l.spread ?? l.consensus_spread ?? l.line_spread);
export const lineTotal = (l: Row) => num(l.total ?? l.consensus_total ?? l.line_total);
export const lineTime = (l: Row) => str(l.quoted_at ?? l.pulled_at ?? l.timestamp ?? l.captured_at);

export const grade = (g: PublicGame) => (g.grade && Object.keys(g.grade).length ? (g.grade as Row) : null);
export const isFinal = (g: PublicGame) => {
  const gr = grade(g);
  return !!gr && str(gr.status) !== 'pending' && (!!str(gr.ats_result) || !!str(gr.ou_result));
};
export function clv(gr: Row | null) {
  if (!gr) return { ats: null as number | null, ou: null as number | null };
  return { ats: num(gr.ats_clv ?? gr.spread_clv), ou: num(gr.ou_clv ?? gr.total_clv) };
}

export const hasGrade = (g: PublicGame) => !!grade(g);

export type PlayerRow = { name: string; team: string; pos: string; stat: string; mean: number | null; p10: number | null; median: number | null; p90: number | null };
const QS = ['mean', 'median', 'p10', 'p90'] as const;
export function playerRows(rows: Row[]): PlayerRow[] {
  const out: PlayerRow[] = [];
  for (const r of rows) {
    const base = { name: str(r.player_name) ?? '-', team: str(r.team) ?? '-', pos: str(r.position) ?? '-' };
    if (str(r.stat)) {
      out.push({ ...base, stat: String(r.stat), mean: num(r.mean), p10: num(r.p10), median: num(r.median), p90: num(r.p90) });
      continue;
    }
    const stats = new Set<string>();
    for (const k of Object.keys(r)) for (const q of QS) if (k.endsWith(`_${q}`)) stats.add(k.slice(0, -q.length - 1));
    for (const st of stats) out.push({ ...base, stat: st, mean: num(r[`${st}_mean`]), p10: num(r[`${st}_p10`]), median: num(r[`${st}_median`]), p90: num(r[`${st}_p90`]) });
  }
  return out;
}
export const plain = (k: string) => {
  const t = k.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function gradeText(gr: Row | null, home: string) {
  if (!gr) return null;
  const side = str(gr.ats_pick_team);
  const sp = num(gr.line_spread);
  const h = sp === null ? null : side === home ? -sp : sp;
  const ats = !side || h === null ? 'No pick' : h === 0 ? 'PK' : `${side} ${h > 0 ? '+' : ''}${h.toFixed(1)}`;
  const tot = num(gr.line_total);
  const ou = tot !== null ? `${str(gr.ou_direction) ?? 'No pick'} ${tot.toFixed(1)}` : 'Missing total';
  return { ats, atsResult: str(gr.ats_result) ?? '-', ou, ouResult: str(gr.ou_result) ?? '-' };
}

export function histogram(d: unknown): { value: number; p: number }[] | null {
  const h = d && typeof d === 'object' ? (d as Row) : null;
  if (!h) return null;
  const values = Array.isArray(h.values) ? h.values : null;
  const counts = Array.isArray(h.counts) ? h.counts : null;
  if (!values || !counts || !values.length) return null;
  const total = counts.reduce((a: number, c) => a + (num(c) ?? 0), 0);
  if (!total) return null;
  return values.map((v, i) => ({ value: num(v) ?? 0, p: (num(counts[i]) ?? 0) / total }));
}

// The tab always reads as the suite name plus this tool. The page-specific title
// passed in is kept as a parameter so callers do not change, but is not shown.
const TAB_TITLE = 'Set The Edge - Sims';

export function setMeta(_title: string, description: string) {
  document.title = TAB_TITLE;
  let m = document.querySelector('meta[name="description"]');
  if (!m) {
    m = document.createElement('meta');
    m.setAttribute('name', 'description');
    document.head.appendChild(m);
  }
  m.setAttribute('content', description);
}
