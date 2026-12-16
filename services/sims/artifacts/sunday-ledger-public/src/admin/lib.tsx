import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useCommandAdmin, useGetAdminState, getGetAdminStateQueryKey, getGetAdminSessionQueryKey,
  getGetAdminGameQueryKey, type AdminGame,
  type AdminCommand, type AdminDocument, type AdminState, type GetAdminStateParams,
} from '@workspace/sims-api-client-react';

export type Doc = Record<string, unknown>;

export const isObj = (v: unknown): v is Doc => !!v && typeof v === 'object' && !Array.isArray(v);
export const obj = (v: unknown): Doc => (isObj(v) ? v : {});
export const arr = (v: unknown): Doc[] => (Array.isArray(v) ? v.filter(isObj) : []);
export const str = (v: unknown, d = ''): string => (v === null || v === undefined ? d : String(v));
export const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};

export function fmt(v: unknown): string {
  if (v === null || v === undefined || v === '') return '–';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : Math.abs(v) < 1 ? v.toFixed(3) : v.toFixed(1);
  if (Array.isArray(v)) return v.length && v.every((x) => !isObj(x)) ? v.map(fmt).join(', ') : `${v.length} items`;
  if (isObj(v)) {
    const e = Object.entries(v);
    if (e.length <= 3 && e.every(([, x]) => !isObj(x) && !Array.isArray(x))) return e.map(([k, x]) => `${k}: ${fmt(x)}`).join(' · ');
    return `{${e.length} fields}`;
  }
  const s = String(v);
  return s;
}

export function when(v: unknown): string {
  if (!v) return '–';
  const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const LABELS: Record<string, string> = {
  projected_margin: 'Model Spread', model_spread: 'Model Spread', market_spread: 'Market Spread', spread: 'Market Spread',
  projected_total: 'Model Total', model_total: 'Model Total', market_total: 'Market Total',
  win_probability_home: 'Home Win %', home_points_median: 'Home Pts (median)', away_points_median: 'Away Pts (median)',
};
export const label = (k: string) => LABELS[k] ?? k.replace(/_/g, ' ');

/** projected_margin > 0 means home favored. Betting-style: favored team -abs(margin), PK at zero. */
export { formatSpread } from '../lib/spread-format.mjs';
import { formatSpread } from '../lib/spread-format.mjs';
export function spreadText(margin: unknown, home: string, away: string): string {
  return formatSpread(home, away, margin);
}
export const totalText = (t: unknown) => { const n = num(t); return n === null ? '–' : n.toFixed(1); };
export const winPct = (p: unknown) => { const n = num(p); return n === null ? '–' : `${Math.round(n <= 1 ? n * 100 : n)}%`; };

export function errText(e: unknown): string {
  if (!e) return '';
  const data = (e as { data?: unknown }).data;
  if (isObj(data)) {
    const d = data.detail ?? data.error ?? data.message;
    if (d) return typeof d === 'string' ? d : JSON.stringify(d);
  }
  if (typeof data === 'string' && data) return data;
  return e instanceof Error ? e.message : String(e);
}
export const errStatus = (e: unknown): number | undefined => (e as { status?: number })?.status;

export const ACTIVE = new Set(['queued', 'pending', 'running', 'started', 'in_progress']);
export const jobActive = (j: Doc) => ACTIVE.has(str(j.status).toLowerCase());

/** Shared admin state query: 2s while any durable job is active, 15s idle. */
export function useAdminState(params?: GetAdminStateParams) {
  const p = params && (params.season !== undefined || params.week !== undefined) ? params : undefined;
  return useGetAdminState(p, {
    query: {
      queryKey: getGetAdminStateQueryKey(p),
      refetchInterval: (q) => {
        const d = q.state.data as AdminState | undefined;
        return d && arr(d.jobs).some(jobActive) ? 2000 : 15000;
      },
    },
  });
}

/* ---------- image downloads that can fail with a reason ---------- */
/** Fetch a generated image and save it; a refusal (for example "no TD odds yet") is shown instead of a broken download. */
export function useDownload() {
  const flash = useFlash();
  const [busy, setBusy] = useState<string | null>(null);
  const download = useCallback(async (url: string, fallbackName: string) => {
    setBusy(url);
    try {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) {
        let reason = `HTTP ${res.status}`;
        try { const body = await res.json(); reason = String(body?.error ?? body?.detail ?? reason); } catch { /* not JSON */ }
        flash('bad', reason);
        return;
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
      const href = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    } catch (e) {
      flash('bad', `Download failed: ${errText(e)}`);
    } finally { setBusy(null); }
  }, [flash]);
  return { download, busy };
}

/* ---------- flash messages ---------- */
type Flash = { id: number; tone: 'ok' | 'bad' | 'warn'; text: string };
const FlashCtx = createContext<(tone: Flash['tone'], text: string) => void>(() => {});
export function FlashProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Flash[]>([]);
  const n = useRef(0);
  const push = useCallback((tone: Flash['tone'], text: string) => {
    const id = ++n.current;
    setItems((x) => [...x.slice(-3), { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'bad' ? 9000 : 4500);
  }, []);
  return (
    <FlashCtx.Provider value={push}>
      {children}
      <div className="fixed z-[70] right-3 left-3 sm:left-auto top-14 lg:top-3 flex flex-col gap-2 sm:w-96" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className={`adm-alert ${i.tone} adm-flash shadow-sm`} data-testid={`flash-${i.tone}`}>{i.text}</div>
        ))}
      </div>
    </FlashCtx.Provider>
  );
}
export const useFlash = () => useContext(FlashCtx);

/**
 * Command runner. Server returns quickly with {job_id} or {review}; we never claim
 * completion here, only that the job was queued. A confirmed input save patches
 * its game, not every dashboard. Other commands retain broad invalidation.
 */
export function useRunCommand() {
  const qc = useQueryClient();
  const flash = useFlash();
  const m = useCommandAdmin();
  const mutateRef = useRef(m.mutateAsync);
  mutateRef.current = m.mutateAsync;
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async (cmd: AdminCommand, okText?: string, opts?: { quiet?: boolean }): Promise<AdminDocument | null> => {
    const key = `${cmd.action}:${cmd.game_id ?? ''}:${cmd.stage ?? ''}:${cmd.job_id ?? ''}`;
    setBusy(key);
    try {
      const res = await mutateRef.current({ data: cmd });
      const jid = (res as Doc).job_id;
      if (opts?.quiet) return res; // read-only maintenance queries: no toast, no invalidation
      flash('ok', okText ?? (jid !== undefined ? `${label(cmd.action)} queued as job #${jid}` : `${label(cmd.action)} accepted`));
      if (cmd.action === 'save_inputs' && cmd.game_id && cmd.inputs) {
        const queryKey = getGetAdminGameQueryKey(cmd.game_id);
        const inputs = cmd.inputs;
        // A poll started before the write must not overwrite its acknowledgement.
        await qc.cancelQueries({ queryKey });
        qc.setQueryData<AdminGame>(queryKey, (previous) => previous ? {
          ...previous, inputs,
        } : previous);
        // Stale on the next visit; active views retain their finite polling path.
        void qc.invalidateQueries({ queryKey, refetchType: 'none' });
      } else {
        const sk = getGetAdminSessionQueryKey()[0];
        void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== sk });
      }
      return res;
    } catch (e) {
      flash('bad', `${label(cmd.action)} failed: ${errText(e)}`);
      return null;
    } finally {
      setBusy(null);
    }
  }, [qc, flash]);
  const isBusy = (action: string, gameId?: string) => !!busy && busy.startsWith(`${action}:${gameId ?? ''}`);
  return { run, busy, isBusy };
}

export async function copyText(t: string) {
  try { await navigator.clipboard.writeText(t); return true; } catch { return false; }
}
