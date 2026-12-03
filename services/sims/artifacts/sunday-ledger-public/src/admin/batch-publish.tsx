import { useRef, useState } from 'react';
import { Send } from 'lucide-react';
import type { AdminState } from '@workspace/sims-api-client-react';
import { arr, jobActive, num, obj, str, useRunCommand, when, type Doc } from './lib';
import { Modal, Pill } from './ui';
import { jobKind } from './status';

const MARKETS = ['spread', 'total', 'winner'];

export function BatchPublish({ st, disabled }: { st: AdminState; disabled?: boolean }) {
  const { run } = useRunCommand();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<Doc | null>(null);
  const [typed, setTyped] = useState('');
  const [jobId, setJobId] = useState<number | null>(null);
  const sending = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const jobs = arr(st.jobs).filter((j) => jobKind(j) === 'publish_all_ready').sort((a, b) => (num(b.id) ?? 0) - (num(a.id) ?? 0));
  const job = jobId !== null ? jobs.find((j) => num(j.id) === jobId) : jobs[0];
  const busy = submitting || (!!job && jobActive(job));

  const openPreview = async () => {
    setOpen(true); setPreview(null); setTyped(''); setLoading(true);
    const r = await run({ action: 'preview_publish_all', season: st.selected_season, week: st.selected_week }, undefined, { quiet: true });
    setPreview(r ? (r as Doc) : null); setLoading(false);
  };
  const phrase = str(preview?.confirmation_phrase);
  const ready = arr(preview?.ready);
  const blocked = arr(preview?.not_ready);
  const canSubmit = !!preview && ready.length > 0 && !!phrase && typed === phrase && !busy;

  const submit = async () => {
    if (sending.current || !canSubmit) return;
    sending.current = true; setSubmitting(true);
    try {
      const r = await run({ action: 'publish_all_ready', preview_id: str(preview!.preview_id), confirmation: typed, confirmed: true }, 'Batch publish started');
      const id = num(obj(r).job_id);
      if (r) { setJobId(id); setOpen(false); }
    } finally { sending.current = false; setSubmitting(false); }
  };

  const res = obj(job?.result);
  const rows = arr(res.games);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2 flex-wrap items-center">
        <button className="adm-btn rust lg" disabled={disabled || busy || loading} onClick={openPreview} data-testid="button-publish-all-preview"><Send size={15} />{busy ? 'Publishing…' : 'Publish all ready picks'}</button>
        <span className="text-[.72rem]" style={{ color: 'var(--sl-muted)' }}>Opens a read-only preview first. Nothing publishes until you type the phrase.</span>
      </div>
      {job && (
        <div className="adm-alert flex flex-col gap-1.5" data-testid="status-batch-result">
          <div className="flex items-center gap-2 flex-wrap text-[.8rem]">
            <b>Batch publish #{str(job.id)}</b>
            <Pill v={str(job.status, 'unknown')} testid="status-batch-job" />
            {num(res.published) !== null && <span>{num(res.published)} published</span>}
            {num(res.failed) ? <b className="adm-neg">{num(res.failed)} failed</b> : null}
            <span className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>{when(job.finished_at ?? job.updated_at ?? job.created_at)}</span>
          </div>
          {str(res.message) && <div className="text-[.76rem]">{str(res.message)}</div>}
          {jobActive(job) && <div className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }}>Publishing now. Results appear per game when it finishes.</div>}
          {rows.length > 0 && <ul className="text-[.76rem] flex flex-col gap-0.5">
            {rows.map((g) => <li key={str(g.game_id)} className="flex gap-2 items-baseline" data-testid={`row-batch-result-${str(g.game_id)}`}>
              <Pill v={str(g.status)} t={g.status === 'published' ? 'ok' : 'bad'} /><span className="sl-mono">{str(g.game_id)}</span><span className={g.status === 'failed' ? 'adm-neg' : ''}>{str(g.message)}</span>
            </li>)}
          </ul>}
        </div>
      )}
      <Modal open={open} onClose={() => !submitting && setOpen(false)} title="Publish all ready picks (official)"
        footer={<>
          <button className="adm-btn" disabled={submitting} onClick={() => setOpen(false)} data-testid="button-publish-all-cancel">Cancel</button>
          <button className="adm-btn rust" disabled={!canSubmit} onClick={submit} data-testid="button-publish-all-confirm">{submitting ? 'Starting…' : `Publish ${ready.length} official pick${ready.length === 1 ? '' : 's'}`}</button>
        </>}>
        {loading && <div className="sl-skel" style={{ height: 120 }} />}
        {!loading && !preview && <div className="adm-alert bad">The preview could not be loaded. Close and try again.</div>}
        {preview && <>
          <span className="sl-label">Will publish ({ready.length})</span>
          {ready.length ? <div className="adm-scroll"><table className="sl-table" data-testid="table-publish-preview">
            <thead><tr><th>Game</th><th>Kickoff</th><th>QBs</th><th>Spread</th><th>Total</th><th>Winner</th><th>Final time</th></tr></thead>
            <tbody>{ready.map((g) => {
              const picks = arr(g.picks);
              const qbs = g.qbs;
              return <tr key={str(g.game_id)} data-testid={`row-preview-${str(g.game_id)}`}>
                <td><b>{str(g.away_team)} at {str(g.home_team)}</b></td>
                <td>{when(g.kickoff)}</td>
                <td>{Array.isArray(qbs) ? qbs.map((q) => typeof q === 'object' && q ? Object.values(q).map(String).join(' ') : String(q)).join(' / ') : typeof qbs === 'object' && qbs ? Object.entries(qbs).map(([k, v]) => `${k}: ${str(v)}`).join(' / ') : str(qbs, '–')}</td>
                {MARKETS.map((m) => { const p = picks.find((x) => str(x.market).toLowerCase() === m); return <td key={m}>{p ? <><b>{str(p.pick)}</b>{p.line !== undefined && p.line !== null ? <span className="sl-mono"> {str(p.line)}</span> : null}{str(p.tag) ? <div className="text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>{str(p.tag)}</div> : null}</> : '–'}</td>; })}
                <td>{when(g.final_time)}</td>
              </tr>;
            })}</tbody></table></div> : <div className="text-[.8rem]">No game is ready to publish.</div>}
          {blocked.length > 0 && <>
            <span className="sl-label">Not ready, will be skipped ({blocked.length})</span>
            <ul className="text-[.78rem] flex flex-col gap-1" data-testid="list-preview-blocked">
              {blocked.map((g) => <li key={str(g.game_id)}><b>{str(g.away_team)} at {str(g.home_team)}:</b> <span className="adm-neg">{(Array.isArray(g.reasons) ? g.reasons.map(String) : []).join('; ') || 'no reason given'}</span></li>)}
            </ul>
          </>}
          {ready.length > 0 && <label className="flex flex-col gap-1"><span className="sl-label">Type <span className="sl-mono">{phrase}</span> exactly to confirm</span>
            <input className="adm-in" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" data-testid="input-publish-all-phrase" /></label>}
        </>}
      </Modal>
    </div>
  );
}
