import type { PublicGame } from '@workspace/sims-api-client-react';
import { useGetPublicLedger, getGetPublicLedgerQueryKey } from '@workspace/sims-api-client-react';
import { toProps, type PropRow } from '@/lib/props';

/* Runtime-parsed view of the Phase 16 payload fields (official, status, official props). */
export type Tag = 'close' | 'lean' | 'strong';
export type Res = 'W' | 'L' | 'P' | 'pending';
export type OfficialPick = { pick: string; units: number | null; risk: number | null; line_note?: string; changed_at?: string; was?: string; probability_source?: string; price?: number | null; model: number | null; market: number | null; model_label?: string; market_label?: string; value: number | null; tag: Tag; result: Res };
export type Market = 'winner' | 'spread' | 'total';
export type Official = { eligible: boolean; published_at: string; picks: Partial<Record<Market, OfficialPick>> };
export type GameStatus = { state: 'Scheduled' | 'Live' | 'Final'; home_score: number | null; away_score: number | null; provisional: boolean; discrepancy: boolean };
export type Phase16Game = PublicGame & { official?: unknown; status?: unknown; official_props?: unknown; official_prop_record?: unknown };

const n = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const TAGS: Tag[] = ['close', 'lean', 'strong'];
const RES: Res[] = ['W', 'L', 'P', 'pending'];

function pickOf(v: unknown): OfficialPick | undefined {
  if (!isObj(v) || typeof v.pick !== 'string' || !v.pick) return undefined;
  return {
    units: n(v.units), risk: n(v.risk),
    pick: v.pick, line_note:typeof v.line_note === 'string' ? v.line_note : undefined, changed_at:typeof v.changed_at === 'string' ? v.changed_at : undefined, was:typeof v.was === 'string' ? v.was : undefined, probability_source:typeof v.probability_source === 'string' ? v.probability_source : undefined, price:n(v.price), model: n(v.model), market: n(v.market), value: n(v.value),
    model_label:typeof v.model_label==='string'?v.model_label:undefined,
    market_label:typeof v.market_label==='string'?v.market_label:undefined,
    tag: TAGS.includes(v.tag as Tag) ? (v.tag as Tag) : 'close',
    result: RES.includes(v.result as Res) ? (v.result as Res) : 'pending',
  };
}

/** Absent or malformed official block = not eligible. Never invented. */
export function officialOf(g: PublicGame): Official | null {
  if (g.season === 2026 && g.week === 8) return null;
  const o = (g as Phase16Game).official;
  if (!isObj(o) || o.eligible !== true || typeof o.published_at !== 'string') return null;
  const p = isObj(o.picks) ? o.picks : {};
  return { eligible: true, published_at: o.published_at, picks: { winner: pickOf(p.winner), spread: pickOf(p.spread), total: pickOf(p.total) } };
}

export function statusOfGame(g: PublicGame): GameStatus {
  const s = (g as Phase16Game).status;
  if (!isObj(s)) return { state: 'Scheduled', home_score: null, away_score: null, provisional: false, discrepancy: false };
  const st = s.state === 'Live' || s.state === 'Final' ? s.state : 'Scheduled';
  return { state: st, home_score: n(s.home_score), away_score: n(s.away_score), provisional: s.provisional === true, discrepancy: s.discrepancy === true };
}

export const officialProps = (g: PublicGame): PropRow[] => toProps((g as Phase16Game).official_props);
export const officialPropRecord = (g: PublicGame): PropRow[] => toProps((g as Phase16Game).official_prop_record);

export const MARKETS: { key: Market; label: string }[] = [
  { key: 'spread', label: 'Spread' }, { key: 'total', label: 'Total' }, { key: 'winner', label: 'Winner' },
];
export const TAG_META: Record<Tag, { label: string; bg: string; fg: string; dot: string }> = {
  close: { label: 'Close', bg: '#eceee8', fg: '#5d6a66', dot: '#9aa5a1' },
  lean: { label: 'Lean', bg: '#f7ecc4', fg: '#7a5b06', dot: '#d9a91c' },
  strong: { label: 'Strong', bg: '#d6ecd9', fg: '#1d5a33', dot: '#2f8a4f' },
};

const signed = (x: number) => (Math.abs(x) < 0.05 ? 'PK' : `${x > 0 ? '+' : ''}${x.toFixed(1)}`);
/** Plain-words comparison. Spread/winner numbers are read from the picked side's perspective. */
export function compareText(m: Market, p: OfficialPick): string {
  if (m === 'winner') {
    const pct = (v: number | null) => v === null ? 'unavailable' : `${Math.round(v * 100)}%`;
    return `Model ${pct(p.model)} · Market ${pct(p.market)}${p.market === null ? ' (unavailable)' : p.probability_source === 'Spread-implied estimate' ? ' (spread-implied estimate)' : ' (de-vigged)'}`;
  }
  const team = p.pick.split(' ')[0];
  const fmt = (x: number | null) => (x === null ? '—' : m === 'total' ? x.toFixed(1) : `${team} ${signed(x)}`);
  const val = p.value === null ? null : p.value < 0 ? `${Math.abs(p.value).toFixed(1)} pts against the published pick` : `${p.value.toFixed(1)} pts of value${p.tag === 'close' ? ' · close, no lean' : ''}`;
  return [`Model ${p.model_label ?? fmt(p.model)}`, `Market ${p.market_label ?? fmt(p.market)}`, val].filter(Boolean).join(' · ');
}

/** Finite live polling: 30s only while a game is live or within its kickoff window. */
export function useLedger() {
  return useGetPublicLedger({
    query: {
      queryKey: getGetPublicLedgerQueryKey(),
      refetchInterval: (q) => {
        const games = q.state.data?.games ?? [];
        const now = Date.now();
        const active = games.some((g) => {
          const st = statusOfGame(g).state;
          if (st === 'Live') return true;
          if (st === 'Final' || !g.kickoff) return false;
          const k = new Date(g.kickoff).getTime();
          return now >= k - 10 * 60_000 && now <= k + 5 * 3600_000;
        });
        return active ? 30_000 : 60_000; // Tuesday rollover and revised publications without a reload.
      },
    },
  });
}

export type T3 = { w: number; l: number; p: number; pending: number };
export const t3 = (): T3 => ({ w: 0, l: 0, p: 0, pending: 0 });
export function add(t: T3, r: Res | string | null | undefined) {
  const x = String(r ?? '').toUpperCase();
  if (x.startsWith('W')) t.w++; else if (x.startsWith('L')) t.l++; else if (x === 'P' || x === 'PUSH') t.p++; else t.pending++;
}
export const recText = (t: T3) => `${t.w}-${t.l}${t.p ? `-${t.p}` : ''}`;
export const pctText = (t: T3) => (t.w + t.l ? `${((t.w / (t.w + t.l)) * 100).toFixed(1)}%` : '—');
