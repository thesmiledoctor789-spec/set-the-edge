import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, Download, RotateCcw, Save, FolderOpen, ShieldCheck, RefreshCw, PenLine } from 'lucide-react';
import { useGetAdminGame, getGetAdminGameQueryKey } from '@workspace/sims-api-client-react';
import { arr, fmt, isObj, obj, str, when, useAdminState, useRunCommand, type Doc } from './lib';
import { ConfirmButton, Empty, Panel, Pill, Skel } from './ui';

const MAX_FILE = 2 * 1024 * 1024;
const MAX_ENCODED = 450 * 1024; // HTTP body limit is ~524KB; keep headroom until the backend raises it
const bytes = (s: string) => new TextEncoder().encode(s).length;
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------------- Operations: source uploads + audit ---------------- */
export function SourceUploads() {
  const { run, isBusy } = useRunCommand();
  const [files, setFiles] = useState<{ coverage?: { name: string; text: string }; dc?: { name: string; text: string } }>({});
  const [err, setErr] = useState('');
  const [audit, setAudit] = useState<Doc | null>(null);
  const [auditErr, setAuditErr] = useState('');
  const pick = async (kind: 'coverage' | 'dc', f?: File) => {
    setErr('');
    if (!f) { setFiles((x) => ({ ...x, [kind]: undefined })); return; }
    if (f.size > MAX_FILE) { setErr(`${f.name} is ${kb(f.size)}; each file must be 2 MB or less.`); return; }
    const text = await f.text();
    setFiles((x) => ({ ...x, [kind]: { name: f.name, text } }));
  };
  const payload: Doc = { operation: 'upload_sources' };
  if (files.coverage) payload.coverage_csv = files.coverage.text;
  if (files.dc) payload.dc_csv = files.dc.text;
  const size = bytes(JSON.stringify(payload));
  const tooBig = size > MAX_ENCODED;
  const none = !files.coverage && !files.dc;
  const getAudit = async () => {
    setAuditErr('');
    const res = await run({ action: 'maintenance', confirmed: true, maintenance: { operation: 'source_audit' } }, undefined, { quiet: true });
    if (!res) { setAuditErr('Audit request failed. Nothing was downloaded.'); return; }
    const a = obj(res).audit;
    if (!isObj(a)) { setAuditErr('Server returned no audit record.'); return; }
    setAudit(a);
    download(`source-audit-${str(a.uploaded_at, 'latest').replace(/[^\w-]/g, '_')}.json`, a);
  };
  return (
    <Panel title="Coverage & depth chart sources" testid="panel-source-uploads" right={<Pill v={`${kb(size)} / ${kb(MAX_ENCODED)}`} t={tooBig ? 'bad' : none ? '' : 'ok'} testid="status-upload-size" />}>
      <div className="grid sm:grid-cols-2 gap-3">
        <label><span className="sl-label">Coverage CSV</span><input className="adm-in w-full" type="file" accept=".csv,text/csv" onChange={(e) => pick('coverage', e.target.files?.[0])} data-testid="input-coverage-csv" />
          <span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>{files.coverage ? `${files.coverage.name} · ${kb(bytes(files.coverage.text))}` : 'No file chosen'}</span></label>
        <label><span className="sl-label">Depth chart (DC) CSV</span><input className="adm-in w-full" type="file" accept=".csv,text/csv" onChange={(e) => pick('dc', e.target.files?.[0])} data-testid="input-dc-csv" />
          <span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>{files.dc ? `${files.dc.name} · ${kb(bytes(files.dc.text))}` : 'No file chosen'}</span></label>
      </div>
      {err && <div className="adm-alert bad mt-2" role="alert" data-testid="error-upload">{err}</div>}
      {tooBig && <div className="adm-alert bad mt-2" role="alert" data-testid="error-upload-size">Combined upload is {kb(size)} encoded; the current limit is {kb(MAX_ENCODED)}. Upload one file at a time or trim it.</div>}
      <div className="flex flex-wrap gap-2 mt-3">
        <ConfirmButton className="adm-btn pri" disabled={none || tooBig || isBusy('maintenance')} title="Replace source files"
          body={<>Uploads {[files.coverage && 'coverage', files.dc && 'depth chart'].filter(Boolean).join(' and ')} CSV. The server validates and records an audit entry. Existing sources of the same kind are replaced.</>}
          confirmLabel="Upload" testid="button-upload-sources"
          onConfirm={async () => { const r = await run({ action: 'maintenance', confirmed: true, maintenance: payload }, 'Sources uploaded'); if (r) setFiles({}); }}>
          <Upload size={13} />Upload sources</ConfirmButton>
        <button className="adm-btn" disabled={isBusy('maintenance')} onClick={getAudit} data-testid="button-download-audit"><Download size={13} />Download source audit</button>
      </div>
      {auditErr && <div className="adm-alert bad mt-2" role="alert" data-testid="error-audit">{auditErr}</div>}
      {audit && <div className="text-[.74rem] mt-2" data-testid="text-audit-summary">Last audit: uploaded {when(audit.uploaded_at)} · {Object.keys(obj(audit.files)).join(', ') || 'no files'}</div>}
    </Panel>
  );
}

function ScoreConflicts({ games }: { games: Doc[] }) {
  const { run, isBusy } = useRunCommand();
  const runRef = useRef(run); runRef.current = run;
  const [list, setList] = useState<Doc[] | null>(null);
  const [err, setErr] = useState('');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    setErr('');
    const r = await runRef.current({ action: 'maintenance', confirmed: true, maintenance: { operation: 'score_conflicts' } }, undefined, { quiet: true });
    if (!r) { setErr('Could not load score conflicts.'); setList([]); return; }
    setList(arr(obj(r).conflicts));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const name = (gid: string) => { const g = games.find((x) => str(x.game_id) === gid); return g ? { a: str(g.away_team), h: str(g.home_team) } : { a: 'Away', h: 'Home' }; };
  return (
    <div className="mt-4 pt-3 border-t flex flex-col gap-2" style={{ borderColor: 'var(--sl-line)' }} data-testid="panel-score-conflicts">
      <div className="flex items-center gap-2"><b className="text-[.86rem] flex-1">Score conflicts</b>
        {list && <Pill v={`${list.length} pending`} t={list.length ? 'warn' : 'ok'} testid="status-score-conflicts" />}
        <button className="adm-btn sm" onClick={load} disabled={list === null && !err} data-testid="button-refresh-conflicts"><RefreshCw size={12} />Refresh</button></div>
      <p className="text-[.72rem]" style={{ color: 'var(--sl-muted)' }}>A candidate score that disagrees with the accepted final. Accepting it re-grades under the existing grading rules.</p>
      {err && <div className="adm-alert bad" role="alert" data-testid="error-score-conflicts">{err}</div>}
      {list === null ? <Skel h={36} n={1} /> : !list.length ? !err && <span className="text-[.76rem]" style={{ color: 'var(--sl-muted)' }} data-testid="text-no-conflicts">No conflicts awaiting review.</span> : list.map((c) => {
        const gid = str(c.game_id), pid = str(c.pending_id), t = name(gid), key = `${gid}:${pid}`;
        const reason = reasons[key] ?? '';
        return (
          <div key={key} className="adm-panel p-2 flex flex-col gap-2" data-testid={`row-conflict-${pid}`}>
            <div className="grid grid-cols-2 gap-2 text-[.8rem]">
              <div><span className="sl-label">Accepted</span><b data-testid={`text-conflict-accepted-${pid}`}>{t.a} {fmt(c.away_score)} @ {t.h} {fmt(c.home_score)}</b></div>
              <div><span className="sl-label">Candidate ({str(c.pending_source, 'unknown source')})</span><b style={{ color: 'var(--sl-rust)' }} data-testid={`text-conflict-candidate-${pid}`}>{t.a} {fmt(c.pending_away_score)} @ {t.h} {fmt(c.pending_home_score)}</b></div>
            </div>
            <div className="flex flex-wrap gap-2 items-end">
              <label className="flex-1 min-w-[12rem]"><span className="sl-label">Reason (recorded in audit)</span><input className="adm-in w-full" value={reason} onChange={(e) => setReasons({ ...reasons, [key]: e.target.value })} data-testid={`input-conflict-reason-${pid}`} /></label>
              <ConfirmButton className="adm-btn rust sm" disabled={reason.trim().length < 5 || isBusy('maintenance', gid)} title={`Accept candidate: ${t.a} ${fmt(c.pending_away_score)} @ ${t.h} ${fmt(c.pending_home_score)}`}
                body={<>Replaces the accepted score {t.a} {fmt(c.away_score)} @ {t.h} {fmt(c.home_score)} and re-grades this game. The reason is written to the audit log.</>} requireText="SCORE" confirmLabel="Accept candidate" testid={`button-confirm-score-${pid}`}
                onConfirm={async () => { const r = await run({ action: 'maintenance', game_id: gid, confirmed: true, maintenance: { operation: 'confirm_score', pending_id: c.pending_id, reason: reason.trim() } }, 'Candidate score accepted'); if (r) { setReasons(({ [key]: _, ...rest }) => rest); void load(); } }}>
                Accept candidate</ConfirmButton>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Operations: manual score + retry publications ---------------- */
export function ManualScore() {
  const st = useAdminState();
  const { run, isBusy } = useRunCommand();
  const [f, setF] = useState({ game: '', home: '', away: '', reason: '' });
  const games = arr(st.data?.games);
  const g = games.find((x) => str(x.game_id) === f.game);
  const valid = !!f.game && /^\d+$/.test(f.home) && /^\d+$/.test(f.away) && f.reason.trim().length >= 5;
  return (
    <Panel title="Manual score correction" testid="panel-manual-score" right={<span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Audited</span>}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <label className="col-span-2"><span className="sl-label">Game</span>
          <select className="adm-in w-full" value={f.game} onChange={(e) => setF({ ...f, game: e.target.value })} data-testid="select-score-game">
            <option value="">Choose game</option>
            {games.map((x) => <option key={str(x.game_id)} value={str(x.game_id)}>{str(x.away_team)} @ {str(x.home_team)}</option>)}
          </select></label>
        <label><span className="sl-label">Away {g ? str(g.away_team) : ''}</span><input className="adm-in w-full" type="number" min="0" value={f.away} onChange={(e) => setF({ ...f, away: e.target.value })} data-testid="input-score-away" /></label>
        <label><span className="sl-label">Home {g ? str(g.home_team) : ''}</span><input className="adm-in w-full" type="number" min="0" value={f.home} onChange={(e) => setF({ ...f, home: e.target.value })} data-testid="input-score-home" /></label>
        <label className="col-span-2 sm:col-span-4"><span className="sl-label">Reason (recorded in audit)</span><input className="adm-in w-full" value={f.reason} placeholder="e.g. Feed missed OT field goal" onChange={(e) => setF({ ...f, reason: e.target.value })} data-testid="input-score-reason" /></label>
      </div>
      <div className="mt-3">
        <ConfirmButton className="adm-btn rust" disabled={!valid || isBusy('maintenance', f.game)} title={`Correct score: ${g ? `${str(g.away_team)} ${f.away} @ ${str(g.home_team)} ${f.home}` : ''}`}
          body="Overrides the pulled final score and re-grades this game. The correction and reason are written to the audit log." requireText="SCORE" confirmLabel="Save correction" testid="button-manual-score"
          onConfirm={async () => { const r = await run({ action: 'maintenance', game_id: f.game, confirmed: true, maintenance: { operation: 'manual_score', home_score: Number(f.home), away_score: Number(f.away), reason: f.reason.trim() } }, 'Score correction saved'); if (r) setF({ game: '', home: '', away: '', reason: '' }); }}>
          <PenLine size={13} />Correct score</ConfirmButton>
        {!valid && <span className="text-[.7rem] ml-2" style={{ color: 'var(--sl-muted)' }}>Needs game, both whole-number scores and a reason.</span>}
      </div>
      <p className="text-[.72rem] mt-2" style={{ color: 'var(--sl-muted)' }} data-testid="text-manual-score-note">Manual correction is a fallback and is refused when a known nflverse final exists. To replace a known final, use the conflict review below.</p>
      <ScoreConflicts games={games} />
    </Panel>
  );
}

export function Scenarios({ id, dirty, getVersion, onApplied }: { id: string; dirty: boolean; getVersion: () => number; onApplied: (inputs: Doc | undefined, version: number) => void | Promise<void> }) {
  const { run, isBusy } = useRunCommand();
  const runRef = useRef(run); runRef.current = run;
  const [list, setList] = useState<Doc[] | null>(null);
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  const load = useCallback(async () => {
    setErr('');
    const r = await runRef.current({ action: 'maintenance', game_id: id, confirmed: true, maintenance: { operation: 'scenarios' } }, undefined, { quiet: true });
    if (!r) { setErr('Could not load saved scenarios.'); setList([]); return; }
    setList(arr(obj(r).scenarios));
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  const warn = dirty ? ' Your unsaved edits on this page will be discarded.' : '';
  return (
    <div className="flex flex-col gap-3" data-testid="panel-scenarios">
      <div className="flex flex-wrap gap-2 items-end">
        <label className="flex-1 min-w-[12rem]"><span className="sl-label">Scenario name</span><input className="adm-in w-full" value={name} maxLength={80} placeholder="e.g. Backup QB, 15 mph wind" onChange={(e) => setName(e.target.value)} data-testid="input-scenario-name" /></label>
        <button className="adm-btn teal" disabled={!name.trim() || isBusy('maintenance', id)} data-testid="button-save-scenario"
          onClick={async () => { const r = await run({ action: 'maintenance', game_id: id, confirmed: true, maintenance: { operation: 'save_scenario', name: name.trim() } }, 'Scenario saved'); if (r) { setName(''); void load(); } }}>
          <Save size={13} />Save last sim as scenario</button>
        <ConfirmButton className="adm-btn" disabled={isBusy('maintenance', id)} title="Reset inputs to published defaults" body={<>Replaces the saved inputs for this game with the published default inputs.{warn}</>} requireText="RESET" confirmLabel="Reset" testid="button-reset-defaults"
          onConfirm={async () => { const v = getVersion(); const r = await run({ action: 'maintenance', game_id: id, confirmed: true, maintenance: { operation: 'reset_inputs' } }, 'Inputs reset to defaults'); if (r) await onApplied(isObj(obj(r).inputs) ? obj(obj(r).inputs) : undefined, v); }}>
          <RotateCcw size={13} />Reset to defaults</ConfirmButton>
      </div>
      <p className="text-[.72rem]" style={{ color: 'var(--sl-muted)' }}>Saving stores the inputs of the latest completed sim that matches the current bundle.</p>
      {err && <div className="adm-alert bad flex items-center gap-2" role="alert" data-testid="error-scenarios"><span className="flex-1">{err}</span><button className="adm-btn sm" onClick={load}>Retry</button></div>}
      {list === null ? <Skel h={36} n={2} /> : !list.length ? <Empty title="No scenarios yet">Run a sim, name it, and save it here.</Empty> : (
        <div className="adm-scroll"><table className="sl-table"><thead><tr><th>Name</th><th>Saved</th><th>Bundle</th><th></th></tr></thead><tbody>
          {list.map((s) => { const sid = str(s.id); return (
            <tr key={sid} data-testid={`row-scenario-${sid}`}>
              <td>{str(s.name)}</td><td>{when(s.created_at)}</td><td>{str(s.bundle_id).slice(0, 12) || '–'}</td>
              <td className="num"><ConfirmButton className="adm-btn sm" disabled={isBusy('maintenance', id)} title={`Load scenario: ${str(s.name)}`} body={<>Replaces this game's saved inputs with the scenario's validated inputs.{warn}</>} confirmLabel="Load" testid={`button-load-scenario-${sid}`}
                onConfirm={async () => { const v = getVersion(); const r = await run({ action: 'maintenance', game_id: id, confirmed: true, maintenance: { operation: 'load_scenario', scenario_id: s.id } }, `Loaded ${str(s.name)}`); if (r) await onApplied(isObj(obj(r).inputs) ? obj(obj(r).inputs) : undefined, v); }}>
                <FolderOpen size={12} />Load</ConfirmButton></td>
            </tr>); })}
        </tbody></table></div>
      )}
    </div>
  );
}

/* ---------------- Diagnostics: cutover ---------------- */
