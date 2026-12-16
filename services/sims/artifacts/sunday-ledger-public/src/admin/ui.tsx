import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, X, AlertTriangle } from 'lucide-react';
import { jobName } from './status';
import { arr, errStatus, errText, fmt, isObj, jobActive, label, num, obj, str, when, useRunCommand, type Doc } from './lib';

export function Panel({ title, right, children, className = '', pad = true, testid }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; pad?: boolean; testid?: string }) {
  return (
    <section className={`adm-panel ${className}`} data-testid={testid}>
      {(title || right) && <div className="adm-ph"><h2>{title}</h2><div className="flex items-center gap-2 flex-wrap justify-end">{right}</div></div>}
      <div className={pad ? 'p-3' : ''}>{children}</div>
    </section>
  );
}

export function PageHead({ kicker, title, right }: { kicker: string; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
      <div><span className="sl-label">{kicker}</span><h1 className="sl-serif text-[1.7rem] leading-none font-semibold" style={{ color: 'var(--sl-forest)' }}>{title}</h1></div>
      {right && <div className="flex flex-wrap gap-2 items-center">{right}</div>}
    </div>
  );
}

export function tone(status: unknown): string {
  const s = str(status).toLowerCase();
  if (['done', 'complete', 'completed', 'succeeded', 'success', 'ok', 'pass', 'passed', 'true', 'posted', 'published', 'locked'].includes(s)) return 'ok';
  if (['failed', 'error', 'fail', 'false', 'cancelled', 'canceled'].includes(s)) return 'bad';
  if (['queued', 'pending', 'running', 'started', 'in_progress'].includes(s)) return 'run';
  if (['due', 'stale', 'warn', 'warning', 'dismissed', 'skipped'].includes(s)) return 'warn';
  return '';
}
export function Pill({ v, t, testid }: { v: ReactNode; t?: string; testid?: string }) {
  const tt = t ?? tone(v);
  return <span className={`adm-pill ${tt}`} data-testid={testid}>{tt === 'run' && <span className="adm-dot" />}{v}</span>;
}

export function Skel({ h = 80, n = 1 }: { h?: number; n?: number }) {
  return <div className="flex flex-col gap-2">{Array.from({ length: n }).map((_, i) => <div key={i} className="sl-skel" style={{ height: h }} />)}</div>;
}

export function ErrorBox({ error, retry, what }: { error: unknown; retry?: () => void; what: string }) {
  const s = errStatus(error);
  return (
    <div className="adm-alert bad flex items-start gap-2" data-testid="status-error">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div className="flex-1 min-w-0"><b>Could not load {what}{s ? ` (HTTP ${s})` : ''}.</b><div className="break-words">{errText(error)}</div></div>
      {retry && <button className="adm-btn sm" onClick={retry} data-testid="button-retry-load">Retry</button>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="sl-empty" style={{ padding: '1.4rem 1rem' }}><strong style={{ fontSize: '1.15rem' }}>{title}</strong>{children}</div>;
}

export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  if (!open) return null;
  return (
    <div className="adm-modal-bg" onClick={onClose}>
      <div className="adm-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="adm-ph sticky top-0" style={{ background: 'var(--sl-panel)' }}>
          <h2>{title}</h2>
          <button className="adm-btn sm" onClick={onClose} aria-label="Close" data-testid="button-close-modal"><X size={14} /></button>
        </div>
        <div className="p-4 flex flex-col gap-3">{children}</div>
        {footer && <div className="px-4 pb-4 flex justify-end gap-2 flex-wrap">{footer}</div>}
      </div>
    </div>
  );
}

/** Confirmation wrapper: explicit second step for anything costly or public. */
export function ConfirmButton({ children, title, body, onConfirm, className = 'adm-btn', confirmLabel = 'Confirm', disabled, testid, requireText }: {
  children: ReactNode; title: string; body: ReactNode; onConfirm: () => void | Promise<unknown>; className?: string; confirmLabel?: string; disabled?: boolean; testid?: string; requireText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const ok = !requireText || typed.trim().toUpperCase() === requireText.toUpperCase();
  return (
    <>
      <button className={className} disabled={disabled} onClick={() => { setTyped(''); setOpen(true); }} data-testid={testid}>{children}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}
        footer={<>
          <button className="adm-btn" onClick={() => setOpen(false)} data-testid={`${testid}-cancel`}>Cancel</button>
          <button className="adm-btn rust" disabled={!ok} onClick={async () => { setOpen(false); await onConfirm(); }} data-testid={`${testid}-confirm`}>{confirmLabel}</button>
        </>}>
        <div className="text-[.84rem] leading-relaxed">{body}</div>
        {requireText && (
          <label className="flex flex-col gap-1"><span className="sl-label">Type {requireText} to confirm</span>
            <input className="adm-in" value={typed} onChange={(e) => setTyped(e.target.value)} data-testid={`${testid}-type`} /></label>
        )}
      </Modal>
    </>
  );
}

function cell(v: unknown, k: string): ReactNode {
  if (typeof v === 'boolean') return <Pill v={v ? 'yes' : 'no'} t={v ? 'ok' : ''} />;
  if (['status', 'result', 'state', 'outcome', 'pass'].includes(k) && v !== null && v !== undefined && !isObj(v)) return <Pill v={str(v)} />;
  if (/(_at|time|kickoff|date)$/.test(k) && v) return when(v);
  return fmt(v);
}

/** Generic structured table for unknown-shaped server rows. */
export function AutoTable({ rows, cols, max = 400, testid, highlight }: { rows: Doc[]; cols?: string[]; max?: number; testid?: string; highlight?: (r: Doc) => boolean }) {
  const columns = useMemo(() => {
    if (cols) return cols;
    const seen: string[] = [];
    for (const r of rows.slice(0, 50)) for (const k of Object.keys(r)) if (!seen.includes(k)) seen.push(k);
    return seen.slice(0, 16);
  }, [rows, cols]);
  const [limit, setLimit] = useState(Math.min(max, 60));
  if (!rows.length) return <div className="text-[.78rem] py-2" style={{ color: 'var(--sl-muted)' }}>No rows.</div>;
  return (
    <div className="adm-scroll" data-testid={testid}>
      <table className="sl-table">
        <thead><tr>{columns.map((c) => <th key={c} className={rows.some((r) => num(r[c]) !== null && typeof r[c] === 'number') ? 'num' : ''}>{label(c)}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, limit).map((r, i) => (
            <tr key={i} style={highlight?.(r) ? { background: '#f6ecd6' } : undefined}>
              {columns.map((c) => <td key={c} className={typeof r[c] === 'number' ? 'num' : ''}>{cell(r[c], c)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > limit && <button className="adm-btn sm mt-2" onClick={() => setLimit((l) => l + 100)} data-testid={`${testid}-more`}>Show {Math.min(100, rows.length - limit)} more of {rows.length - limit}</button>}
    </div>
  );
}

export function KV({ data, testid }: { data: Doc; testid?: string }) {
  const entries = Object.entries(data).filter(([, v]) => !Array.isArray(v) || v.every((x) => !isObj(x)));
  if (!entries.length) return null;
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-2" data-testid={testid}>
      {entries.map(([k, v]) => (
        <div key={k} className="min-w-0"><dt className="sl-label">{label(k)}</dt><dd className="sl-value break-words">{isObj(v) ? fmt(v) : cell(v, k)}</dd></div>
      ))}
    </dl>
  );
}

/** Renders any admin document as tables/KV blocks; raw JSON only as a collapsed fallback. */
export function DocView({ doc, depth = 0, testid }: { doc: unknown; depth?: number; testid?: string }) {
  if (Array.isArray(doc)) {
    const rows = arr(doc);
    return rows.length ? <AutoTable rows={rows} testid={testid} /> : <span className="sl-value">{fmt(doc)}</span>;
  }
  if (!isObj(doc)) return <span className="sl-value">{fmt(doc)}</span>;
  const scalars: Doc = {};
  const nested: [string, unknown][] = [];
  for (const [k, v] of Object.entries(doc)) {
    if (isObj(v) || (Array.isArray(v) && v.some(isObj))) nested.push([k, v]); else scalars[k] = v;
  }
  return (
    <div className="flex flex-col gap-3" data-testid={testid}>
      {Object.keys(scalars).length > 0 && <KV data={scalars} />}
      {nested.map(([k, v]) => depth >= 2 ? <RawJson key={k} title={label(k)} data={v} /> : (
        <Section key={k} title={label(k)} count={Array.isArray(v) ? v.length : undefined}>
          <DocView doc={v} depth={depth + 1} testid={testid ? `${testid}-${k}` : undefined} />
        </Section>
      ))}
    </div>
  );
}

export function Section({ title, count, children, open: o = true }: { title: string; count?: number; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(o);
  return (
    <div className="border-t pt-2" style={{ borderColor: 'var(--sl-line)' }}>
      <button className="flex items-center gap-1 sl-label !mb-1" onClick={() => setOpen(!open)} data-testid={`toggle-section-${title.replace(/\s+/g, '-')}`}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{title}{count !== undefined && ` (${count})`}
      </button>
      {open && children}
    </div>
  );
}

export function RawJson({ data, title = 'raw' }: { data: unknown; title?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button className="sl-label flex items-center gap-1" onClick={() => setOpen(!open)} data-testid="toggle-raw-json">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{title}</button>
      {open && <pre className="p-2 rounded-md max-h-80 overflow-auto" style={{ background: '#eef3ec' }}>{JSON.stringify(data, null, 2)}</pre>}
    </div>
  );
}

export function Progress({ v }: { v: unknown }) {
  const n = num(v);
  if (n === null) return null;
  const pct = Math.max(0, Math.min(100, n <= 1 ? n * 100 : n));
  return <div className="h-1 rounded-full overflow-hidden w-full" style={{ background: '#e3eae1' }}><div className="h-full" style={{ width: `${pct}%`, background: 'var(--sl-teal)', transition: 'width .6s ease' }} /></div>;
}

/** Durable job rows with retry/dismiss and expandable logs. */
export function JobsList({ jobs, limit = 30, testid = 'jobs' }: { jobs: Doc[]; limit?: number; testid?: string }) {
  const { run, isBusy } = useRunCommand();
  const [openId, setOpenId] = useState<unknown>(null);
  const [n, setN] = useState(limit);
  const [showDismissed, setShowDismissed] = useState(false);
  // A dismissed job keeps its status and gains payload.dismissed; it leaves the list at once.
  const isDismissed = (j: Doc) => obj(j.payload).dismissed === true || j.dismissed === true || str(j.status) === 'dismissed';
  const hidden = jobs.filter(isDismissed).length;
  jobs = showDismissed ? jobs : jobs.filter((j) => !isDismissed(j));
  // The newest finished run for a game is what the site shows; it cannot be dismissed.
  const canDismiss = (j: Doc) => !jobActive(j) && !isDismissed(j) && !['done', 'needs_review'].includes(str(j.status).toLowerCase());
  if (!jobs.length) return <Empty title={hidden ? 'Nothing left in the log' : 'No jobs yet'}>{hidden ? <button className="adm-btn sm" onClick={() => setShowDismissed(true)} data-testid="button-show-dismissed">Show {hidden} dismissed</button> : 'Queued work appears here the moment you trigger it.'}</Empty>;
  return (
    <div className="flex flex-col divide-y" style={{ borderColor: 'var(--sl-line)' }} data-testid={testid}>
      {jobs.slice(0, n).map((j) => {
        const id = num(j.id);
        const failed = tone(j.status) === 'bad';
        const open = openId === j.id;
        return (
          <div key={str(j.id)} className="py-2 flex flex-col gap-1" data-testid={`row-job-${str(j.id)}`}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="sl-mono text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>#{str(j.id)}</span>
              <b className="text-[.8rem]">{jobName(j)}</b>
              {j.game_id ? <span className="sl-mono text-[.68rem]" style={{ color: 'var(--sl-muted)' }}>{str(j.game_id)}</span> : null}
              <Pill v={str(j.status, 'unknown')} testid={`status-job-${str(j.id)}`} />
              <span className="flex-1" />
              {(failed || tone(j.status) === 'warn') && id !== null && (
                <button className="adm-btn sm" disabled={isBusy('retry')} onClick={() => run({ action: 'retry', job_id: id })} data-testid={`button-retry-${id}`}><RotateCcw size={12} />Retry</button>
              )}
              {id !== null && canDismiss(j) && (
                <button className="adm-btn sm" disabled={isBusy('dismiss')} onClick={() => run({ action: 'dismiss', job_id: id }, 'Dismissed')} data-testid={`button-dismiss-${id}`}>Dismiss</button>
              )}
              {isDismissed(j) && <span className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>dismissed</span>}
              <button className="adm-btn sm" onClick={() => setOpenId(open ? null : j.id)} data-testid={`button-logs-${str(j.id)}`}>{open ? 'Hide' : 'Details'}</button>
            </div>
            {jobActive(j) && <Progress v={j.progress} />}
            {j.message ? <div className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>{str(j.message)}</div> : null}
            {j.failure_reason || j.error ? <div className="text-[.76rem] adm-neg break-words" role="alert">{fmt(j.failure_reason || j.error)}</div> : null}
            {failed && <details className="text-[.74rem]" data-testid={`failure-logs-${str(j.id)}`}>
              <summary>Last log lines</summary>
              <pre className="p-2 rounded-md max-h-48 overflow-auto whitespace-pre-wrap" style={{ background: '#eef3ec' }}>
                {Array.isArray(j.log_tail) && j.log_tail.length ? j.log_tail.map(String).join('\n') : 'No output was captured. The failure reason above is retained.'}
              </pre>
              {j.error && j.failure_reason !== j.error ? <p className="break-words">Exact error: {str(j.error)}</p> : null}
            </details>}
            {open && (
              <div className="flex flex-col gap-2 mt-1">
                {j.logs ? <pre className="p-2 rounded-md max-h-64 overflow-auto" style={{ background: '#eef3ec' }}>{Array.isArray(j.logs) ? j.logs.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') : str(j.logs)}</pre> : <span className="text-[.74rem]" style={{ color: 'var(--sl-muted)' }}>No logs recorded.</span>}
                {isObj(j.payload) && <RawJson title="payload" data={j.payload} />}
                {j.result !== undefined && j.result !== null && <RawJson title="result" data={j.result} />}
              </div>
            )}
          </div>
        );
      })}
      {jobs.length > n && <button className="adm-btn sm mt-2 self-start" onClick={() => setN(n + 50)} data-testid={`${testid}-more`}>Older jobs ({jobs.length - n})</button>}
      {hidden > 0 && <button className="adm-btn sm mt-2 self-start" onClick={() => setShowDismissed(!showDismissed)} data-testid={`${testid}-dismissed`}>{showDismissed ? 'Hide dismissed' : `Show ${hidden} dismissed`}</button>}
    </div>
  );
}

export function Stat({ k, v, sub, testid }: { k: string; v: ReactNode; sub?: ReactNode; testid?: string }) {
  return (
    <div className="adm-panel px-3 py-2.5 min-w-0" data-testid={testid}>
      <span className="sl-label">{k}</span>
      <div className="sl-serif text-[1.45rem] leading-tight font-semibold" style={{ color: 'var(--sl-forest)' }}>{v}</div>
      {sub && <div className="text-[.72rem] truncate" style={{ color: 'var(--sl-muted)' }}>{sub}</div>}
    </div>
  );
}

/** Collapsed-by-default section. Children mount on first open and stay mounted (state survives collapse). */
export function Fold({ id, title, summary, right, children, defaultOpen = false, tone: t }: { id: string; title: ReactNode; summary?: ReactNode; right?: ReactNode; children: () => ReactNode; defaultOpen?: boolean; tone?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const [seen, setSeen] = useState(defaultOpen);
  return (
    <section className={`adm-fold ${open ? 'open' : ''} ${t ?? ''}`} id={id} data-testid={`fold-${id}`}>
      <div className="adm-fold-h">
        <button type="button" className="adm-fold-btn" aria-expanded={open} onClick={() => { setOpen(!open); setSeen(true); }} data-testid={`toggle-fold-${id}`}>
          <ChevronRight size={15} className="adm-fold-chev" />
          <span className="sl-serif text-[1.05rem] font-semibold whitespace-nowrap">{title}</span>
          {summary && <span className="adm-fold-sum">{summary}</span>}
        </button>
        {right && <div className="flex items-center gap-2 pr-2">{right}</div>}
      </div>
      {seen && <div className="adm-fold-b" hidden={!open}>{children()}</div>}
    </section>
  );
}

/** Loading that never hangs silently: after 8s say so and offer a retry. */
export function LoadState({ q, what, h = 60, n = 3 }: { q: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown }; what: string; h?: number; n?: number }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { if (!q.isLoading) { setSlow(false); return; } const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, [q.isLoading]);
  if (q.isError) return <ErrorBox error={q.error} retry={() => q.refetch()} what={what} />;
  return (
    <div className="flex flex-col gap-2" data-testid="status-loading">
      {slow && <div className="adm-alert warn flex items-center gap-2" data-testid="status-slow"><span className="flex-1">The {what} is taking longer than usual. The server builds it from the full season; it should arrive shortly.</span><button className="adm-btn sm" onClick={() => q.refetch()} data-testid="button-retry-slow">Retry</button></div>}
      <Skel h={h} n={n} />
    </div>
  );
}
