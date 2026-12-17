import type { PublicGame } from '@workspace/sims-api-client-react';

/** Scalar prop row contract (public props / prop_record, admin props). Local until codegen. */
export type PropRow = {
  game_id: string; season: number; week: number; home_team: string; away_team: string; team: string; opponent: string;
  kickoff: string | null; player_id: string | null; player_name: string; position: string | null; role: string | null;
  stat: string; side: string; line: number | null; book: string | null; price: number | null; probability: number | null;
  probability_edge: number | null; ev: number | null; strength: string | null; status: string | null; result: string | null;
  units: number | null; risk: number | null; tier: string | null;
  qualified?: boolean | null; shadow_probability?: number | null;
  /** Closing line value, set once after kickoff (src/prop_clv.py). */
  closing_line?: number | null; clv_line?: number | null; clv_ev?: number | null; clv_price?: number | null; beat_close?: number | null; closing_minutes?: number | null;
};
export type GameWithProps = PublicGame & { props?: unknown[]; prop_record?: unknown[] };

const n = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const s = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

export function toProp(r: unknown): PropRow | null {
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  if (!s(o.player_name) || !s(o.stat)) return null;
  return {
    game_id: String(o.game_id ?? ''), season: n(o.season) ?? 0, week: n(o.week) ?? 0,
    home_team: String(o.home_team ?? ''), away_team: String(o.away_team ?? ''), team: String(o.team ?? ''), opponent: String(o.opponent ?? ''),
    kickoff: s(o.kickoff), player_id: s(o.player_id), player_name: String(o.player_name), position: s(o.position), role: s(o.role),
    stat: String(o.stat), side: String(o.side ?? ''), line: n(o.line), book: s(o.book), price: n(o.price), probability: n(o.probability),
    probability_edge: n(o.probability_edge), ev: n(o.ev), strength: s(o.strength), status: s(o.status), result: s(o.result),
    units: n(o.units), risk: n(o.risk), tier: s(o.tier),
    qualified: typeof o.qualified === 'boolean' ? o.qualified : null, shadow_probability: n(o.shadow_probability),
    closing_line: n(o.closing_line), clv_line: n(o.clv_line), clv_ev: n(o.clv_ev), clv_price: n(o.clv_price), beat_close: n(o.beat_close), closing_minutes: n(o.closing_minutes),
  };
}
// First TD is not a market the site shows; rows published before it was removed are dropped here.
// An edge over 30 points is not an edge: the book still lists a player the model has out or limited.
// New publications leave those rows out (public_publish); this hides the ones already published.
export const MAX_TRUSTED_EDGE = 0.30;
/** For reference lists only. Official picks are a frozen record and are never filtered. */
export const plausible = (rows: PropRow[]): PropRow[] => rows.filter((r) => (r.probability_edge ?? 0) <= MAX_TRUSTED_EDGE);
export const toProps = (v: unknown): PropRow[] => (Array.isArray(v) ? v.map(toProp).filter((x): x is PropRow => !!x && statKey(x.stat) !== 'first_td') : []);

export const PROP_TYPES: { key: string; label: string; group: 'Passing' | 'Rushing' | 'Receiving' | 'TDs' }[] = [
  { key: 'pass_yds', label: 'Pass yds', group: 'Passing' },
  { key: 'pass_att', label: 'Pass att', group: 'Passing' },
  { key: 'completions', label: 'Completions', group: 'Passing' },
  { key: 'pass_tds', label: 'Pass TDs', group: 'Passing' },
  { key: 'ints', label: 'INTs', group: 'Passing' },
  { key: 'rush_yds', label: 'Rush yds', group: 'Rushing' },
  { key: 'rush_att', label: 'Rush att', group: 'Rushing' },
  { key: 'rec_yds', label: 'Rec yds', group: 'Receiving' },
  { key: 'receptions', label: 'Receptions', group: 'Receiving' },
  { key: 'rush_rec_yds', label: 'Rush+rec yds', group: 'Rushing' },
  { key: 'pass_rush_yds', label: 'Pass+rush yds', group: 'Passing' },
  { key: 'anytime_td', label: 'Anytime TD', group: 'TDs' },
  { key: 'last_td', label: 'Last TD', group: 'TDs' },
  { key: 'two_plus_td', label: '2+ TD', group: 'TDs' },
];
const ALIAS: Record<string, string> = {
  passing_yards: 'pass_yds', pass_yards: 'pass_yds', player_pass_yds: 'pass_yds',
  passing_attempts: 'pass_att', pass_attempts: 'pass_att', player_pass_attempts: 'pass_att',
  pass_completions: 'completions', player_pass_completions: 'completions', cmp: 'completions',
  passing_tds: 'pass_tds', pass_td: 'pass_tds', player_pass_tds: 'pass_tds',
  interceptions: 'ints', int: 'ints', pass_interceptions: 'ints', player_pass_interceptions: 'ints',
  rushing_yards: 'rush_yds', rush_yards: 'rush_yds', player_rush_yds: 'rush_yds',
  rushing_attempts: 'rush_att', rush_attempts: 'rush_att', carries: 'rush_att', player_rush_attempts: 'rush_att',
  receiving_yards: 'rec_yds', rec_yards: 'rec_yds', player_reception_yds: 'rec_yds',
  rec: 'receptions', player_receptions: 'receptions',
  rush_rec_yards: 'rush_rec_yds', rush_reception_yds: 'rush_rec_yds', player_rush_reception_yds: 'rush_rec_yds', rushing_receiving_yards: 'rush_rec_yds',
  pass_rush_yards: 'pass_rush_yds', player_pass_rush_yds: 'pass_rush_yds', passing_rushing_yards: 'pass_rush_yds', pass_rush_reception_yds: 'pass_rush_yds',
  anytime_td_scorer: 'anytime_td', player_anytime_td: 'anytime_td', atd: 'anytime_td',
  first_td_scorer: 'first_td', player_1st_td: 'first_td', '1st_td': 'first_td',
  last_td_scorer: 'last_td', player_last_td: 'last_td',
  '2_td': 'two_plus_td', '2plus_td': 'two_plus_td', two_td: 'two_plus_td', player_2_td: 'two_plus_td', multi_td: 'two_plus_td',
};
export function statKey(stat: string): string {
  const k = stat.toLowerCase().replace(/\+/g, '_').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (PROP_TYPES.some((t) => t.key === k)) return k;
  return ALIAS[k] ?? k;
}
export const statLabel = (stat: string) => PROP_TYPES.find((t) => t.key === statKey(stat))?.label ?? stat.replace(/_/g, ' ');
export const statGroup = (stat: string) => PROP_TYPES.find((t) => t.key === statKey(stat))?.group ?? null;
export const isTd = (stat: string) => statGroup(stat) === 'TDs';
export const isLotto = (stat: string) => ['anytime_td', 'first_td', 'last_td', 'two_plus_td'].includes(statKey(stat));

export const ROLE_RULE = 'Starter = projected snap share of 60% or more, or listed depth-chart starter. Everyone else with a known role is Backup.';
/** Missing role is Unknown, never assumed Backup. */
export function roleOf(r: PropRow): 'Starter' | 'Backup' | 'Unknown' {
  const x = (r.role ?? '').toLowerCase();
  if (x.startsWith('start')) return 'Starter';
  if (x.startsWith('back') || x === 'reserve') return 'Backup';
  return 'Unknown';
}
export const sideOf = (r: PropRow): 'Over' | 'Under' | 'Yes' | 'No' | string => {
  const x = r.side.toLowerCase();
  if (x.startsWith('o')) return 'Over'; if (x.startsWith('u')) return 'Under';
  if (x === 'yes') return 'Yes'; if (x === 'no') return 'No';
  return r.side;
};
export const sideFilter = (r: PropRow): 'over' | 'under' => (['Under', 'No'].includes(sideOf(r)) ? 'under' : 'over');
export const strengthOf = (r: PropRow): 'Strong' | 'Lean' | 'Slight' | null => {
  const x = (r.strength ?? '').toLowerCase();
  return x.startsWith('strong') ? 'Strong' : x.startsWith('lean') ? 'Lean' : x.startsWith('slight') ? 'Slight' : null;
};
export function statusOf(r: PropRow): 'open' | 'locked' | 'final' {
  const x = (r.status ?? '').toLowerCase();
  if (r.result && !/pend/i.test(r.result)) return 'final';
  if (x.includes('final') || x.includes('graded')) return 'final';
  if (x.includes('lock')) return 'locked';
  if (r.kickoff && new Date(r.kickoff).getTime() <= Date.now()) return 'locked';
  return 'open';
}
export const resultOf = (r: PropRow): 'W' | 'L' | 'P' | null => {
  const x = (r.result ?? '').toLowerCase();
  if (x.startsWith('w')) return 'W'; if (x.startsWith('l')) return 'L';
  // Void (player did not play) is no action: shown like a push, never a win or a loss.
  if ((x.startsWith('p') && x !== 'pending') || x === 'void' || x === 'v' || x === 'push') return 'P';
  return null;
};

/** One unique best-book row per game/player/stat/side: best price wins, ties keep higher edge. */
export function bestBook(rows: PropRow[]): PropRow[] {
  const m = new Map<string, PropRow>();
  for (const r of rows) {
    const k = `${r.game_id}|${r.player_id ?? r.player_name}|${statKey(r.stat)}|${sideFilter(r)}`;
    const cur = m.get(k);
    const dec = (p: number | null) => (p === null ? -Infinity : p > 0 ? 1 + p / 100 : 1 + 100 / Math.abs(p));
    if (!cur || dec(r.price) > dec(cur.price) || (dec(r.price) === dec(cur.price) && (r.probability_edge ?? -1) > (cur.probability_edge ?? -1))) m.set(k, r);
  }
  return [...m.values()];
}

export const americanText = (p: number | null) => (p === null ? '-' : p > 0 ? `+${Math.round(p)}` : `${Math.round(p)}`);
export const probText = (p: number | null) => (p === null ? '-' : `${(p <= 1 ? p * 100 : p).toFixed(1)}%`);
export const edgeText = (p: number | null) => (p === null ? '-' : `${p >= 0 ? '+' : ''}${(Math.abs(p) <= 1 ? p * 100 : p).toFixed(1)} pts`);
// EV is profit per unit staked, always a fraction: a +340 price at 49% is +1.15, shown as +115%.
// (It used to be read as a percent already once it passed 1, so +115% showed as +1.1%.)
export const evText = (p: number | null) => (p === null ? '-' : `${p >= 0 ? '+' : ''}${(p * 100).toFixed(Math.abs(p) >= 1 ? 0 : 1)}%`);
export const lineText = (r: PropRow) => (isTd(r.stat) && r.line === null ? sideOf(r) : `${sideOf(r)} ${r.line ?? '-'}`);

export type Seg = { label: string; w: number; l: number; p: number; pending: number; units: number; risk: number };
export function tallyProps(label: string, rows: PropRow[]): Seg {
  const t: Seg = { label, w: 0, l: 0, p: 0, pending: 0, units: 0, risk: 0 };
  for (const r of rows) {
    const g = resultOf(r);
    if (g === 'W') t.w++; else if (g === 'L') t.l++; else if (g === 'P') t.p++; else { t.pending++; continue; }
    t.units += r.units ?? 0; t.risk += r.risk ?? 0;
  }
  return t;
}
/** Closing line value over props that have a closing price on file. */
export function clvSummary(rows: PropRow[]) {
  const seen = rows.filter((r) => r.beat_close !== null && r.beat_close !== undefined);
  const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
  const ev = seen.map((r) => r.clv_ev).filter((v): v is number => typeof v === 'number');
  return {
    price: avg(seen.map((r) => r.clv_price).filter((v): v is number => typeof v === 'number')),
    props: seen.length, beat: seen.filter((r) => (r.beat_close ?? 0) > 0).length, lost: seen.filter((r) => (r.beat_close ?? 0) < 0).length,
    same: seen.filter((r) => r.beat_close === 0).length,
    line: avg(seen.map((r) => r.clv_line).filter((v): v is number => typeof v === 'number')), ev: avg(ev), priced: ev.length,
  };
}
export const hitRate = (t: Seg) => (t.w + t.l ? `${((t.w / (t.w + t.l)) * 100).toFixed(1)}%` : '-');
export const roiText = (t: Seg) => (t.risk ? `${t.units >= 0 ? '+' : ''}${((t.units / t.risk) * 100).toFixed(1)}%` : '-');
export const unitsText = (t: Seg) => (t.w + t.l + t.p ? `${t.units >= 0 ? '+' : ''}${t.units.toFixed(2)}u` : '-');
export const wlp = (t: Seg) => `${t.w}-${t.l}${t.p ? `-${t.p}` : ''}`;

/** Fixed segments, identical every week. */
export function fixedSegments(rows: PropRow[]): Seg[] {
  const nonTd = rows.filter((r) => !isTd(r.stat));
  const out = [
    tallyProps('Starters', rows.filter((r) => roleOf(r) === 'Starter')),
    tallyProps('Backups', rows.filter((r) => roleOf(r) === 'Backup')),
    tallyProps('Overs', nonTd.filter((r) => sideFilter(r) === 'over')),
    tallyProps('Unders', nonTd.filter((r) => sideFilter(r) === 'under')),
    tallyProps('Receiving', rows.filter((r) => statGroup(r.stat) === 'Receiving')),
    tallyProps('Rushing', rows.filter((r) => statGroup(r.stat) === 'Rushing')),
    tallyProps('Passing', rows.filter((r) => statGroup(r.stat) === 'Passing')),
    tallyProps('TDs', rows.filter((r) => isTd(r.stat))),
  ];
  const unk = rows.filter((r) => roleOf(r) === 'Unknown');
  if (unk.length) out.splice(2, 0, tallyProps('Role unknown', unk));
  return out;
}

export function kickoffText(v: string | null) {
  if (!v) return '-';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }) + ' CT';
}
