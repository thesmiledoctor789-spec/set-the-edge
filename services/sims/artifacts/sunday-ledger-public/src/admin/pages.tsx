import { useMemo, useState } from 'react';
import { Play, RefreshCw, CloudDownload, HeartPulse, Trophy, Boxes } from 'lucide-react';
import { useGetAdminRecord, getGetAdminRecordQueryKey, useGetAdminMarket, getGetAdminMarketQueryKey } from '@workspace/sims-api-client-react';
import { arr, isObj, jobActive, label, num, obj, str, when, useAdminState, useRunCommand, type Doc } from './lib';
import { AutoTable, ConfirmButton, DocView, Empty, Fold, JobsList, KV, LoadState, PageHead, Panel, Pill, Stat, tone } from './ui';
import { ScheduleEditor } from './schedule';
import { TdRecord } from './phase14';
import { clvSummary, isLotto, tallyProps, toProps, unitsText, wlp } from '@/lib/props';
import { ManualScore, SourceUploads } from './maintenance';

export function StageStrip({ stages, testid }: { stages: unknown; testid?: string }) {
  const s = obj(stages);
  const keys = Object.keys(s);
  if (!keys.length) return <span className="text-[.72rem]" style={{ color: 'var(--sl-muted)' }}>No stage data</span>;
  return (
    <div className="flex flex-wrap gap-1" data-testid={testid}>
      {keys.map((k) => {
        const v = s[k];
        const st = isObj(v) ? str(v.status, 'pending') : str(v, 'pending');
        const at = isObj(v) && v.scheduled_at ? ` · ${when(v.scheduled_at)}` : '';
        return <Pill key={k} v={`${k === 'initial' ? 'First sim' : label(k)}: ${st}${at}`} t={tone(st)} />;
      })}
    </div>
  );
}

/* ---------------- Record ---------------- */
function firstRows(doc: Doc, prefer: string[]): { key: string; rows: Doc[] } {
  for (const k of prefer) if (arr(doc[k]).length) return { key: k, rows: arr(doc[k]) };
  for (const [k, v] of Object.entries(doc)) if (arr(v).length) return { key: k, rows: arr(v) };
  return { key: '', rows: [] };
}
const pickKey = (rows: Doc[], cands: string[]) => cands.find((c) => rows.some((r) => r[c] !== undefined && r[c] !== null));

/** Tracking that used to sit on the public record page (removed there Dec 7 2026): prop closing line and the TD reference list. */
function PublicExtras({ doc, week }: { doc: Doc; week: string }) {
  const rows = useMemo(() => toProps(doc.public_prop_record).filter((r) => !week || String(r.week) === week), [doc.public_prop_record, week]);
  const props = rows.filter((r) => !isLotto(r.stat)), tds = rows.filter((r) => isLotto(r.stat));
  const c = clvSummary(props), t = tallyProps('TD reference', tds);
  const signed = (v: number, d: number, unit: string) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}${unit}`;
  return (
    <>
      <Panel title="Official props · closing line">
        {c.props ? <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat k="Beat-lost-same" v={`${c.beat}-${c.lost}-${c.same}`} sub={`${c.props} props with a closing price`} testid="stat-prop-clv" />
          <Stat k="Line moved our way" v={c.line === null ? '–' : signed(c.line, 2, '')} sub="average" />
          <Stat k="Against no-vig close" v={c.ev === null ? '–' : signed(c.ev * 100, 1, '%')} sub={`a unit · ${c.priced} still at our line`} />
          <Stat k="Price vs best close" v={c.price === null ? '–' : signed(c.price * 100, 1, ' pts')} />
        </div> : <Empty title="No closing prices on file">Tracking began Nov 28, 2026.</Empty>}
      </Panel>
      <Fold id="record-td-reference" title="TD reference list" summary={tds.length ? `${wlp(t)} · ${unitsText(t)} · not the top 10 · ${tds.length} plays` : 'No plays'}>{() => (
        <AutoTable rows={tds as unknown as Doc[]} cols={['season', 'week', 'player_name', 'team', 'stat', 'book', 'price', 'probability', 'result', 'units']} max={2000} testid="table-td-reference" />
      )}</Fold>
    </>
  );
}

export function RecordPage() {
  const q = useGetAdminRecord({ query: { queryKey: getGetAdminRecordQueryKey(), refetchInterval: 30_000 } });
  const [f, setF] = useState({ tier: '', week: '', edge: '', version: '' });
  const doc = useMemo(() => obj(q.data), [q.data]);
  const { key, rows } = useMemo(() => firstRows(doc, ['rows']), [doc]);
  const kTier = pickKey(rows, ['tier', 'confidence_tier']);
  const kWeek = pickKey(rows, ['week']);
  const kEdge = pickKey(rows, ['ats_edge', 'ou_edge', 'edge', 'edge_pts', 'model_edge']);
  const kVer = pickKey(rows, ['model_version', 'version']);
  const kClv = pickKey(rows, ['clv', 'clv_pts', 'closing_line_value']);
  const kRes = pickKey(rows, ['ats_result', 'result', 'outcome', 'grade']);
  const fromDoc = (k: string, rk?: string) => rk ? [...new Set(rows.map((r) => str(r[rk])).filter(Boolean))].sort((a, b) => (num(a) ?? 0) - (num(b) ?? 0) || a.localeCompare(b)) : k === 'edges' ? ['0', '1', '2', '3', '5'] : [];
  const uniq = (k?: string) => fromDoc(k === kTier ? 'tiers' : k === kWeek ? 'weeks' : 'versions', k);
  const edgeOpts = fromDoc('edges');
  const filtered = rows.filter((r) =>
    (!f.tier || !kTier || str(r[kTier]) === f.tier) && (!f.week || !kWeek || str(r[kWeek]) === f.week) &&
    (!f.version || !kVer || str(r[kVer]) === f.version) && (!f.edge || !kEdge || Math.max(Math.abs(num(r.ats_edge ?? r[kEdge]) ?? 0),Math.abs(num(r.ou_edge) ?? 0)) >= Number(f.edge)));
  const tally = (() => {
    if (!kRes) return null;
    const c = { w: 0, l: 0, p: 0 };
    for (const r of filtered) { const s = str(r[kRes]).toLowerCase(); if (s.startsWith('w')) c.w++; else if (s.startsWith('l')) c.l++; else if (s.startsWith('p') && s !== 'pending') c.p++; }
    return c;
  })();
  const ids = new Set(filtered.map(r => str(r.game_id)));
  const clvs = (kClv ? filtered.map(r => r[kClv]) : arr(doc.clv).map(obj).filter(r => ids.has(str(r.game_id))).map(r => r.clv)).map(num).filter((x): x is number => x !== null);
  const avgClv = clvs.length ? clvs.reduce((a, b) => a + b, 0) / clvs.length : null;
  const meta: Doc = Object.fromEntries(Object.entries(doc).filter(([k]) => !['td_record', 'props', 'private_prop_record', 'public_prop_record', 'recaps', 'rows', 'tiers', 'weeks', 'versions', 'edges', key].includes(k)));
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Official" title="Record" />
      {!q.data ? <LoadState q={q} what="record" /> : <>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <Stat k="Picks in view" v={filtered.length} sub={`of ${rows.length}`} testid="stat-record-count" />
          <Stat k="ATS W-L-P" v={tally ? `${tally.w}-${tally.l}-${tally.p}` : '–'} sub={tally && tally.w + tally.l ? `${((tally.w / (tally.w + tally.l)) * 100).toFixed(1)}% decided` : 'no graded rows'} testid="stat-record-wl" />
          <Stat k="Avg CLV" v={avgClv === null ? '–' : <span className={avgClv >= 0 ? 'adm-pos' : 'adm-neg'}>{avgClv >= 0 ? '+' : ''}{avgClv.toFixed(2)}</span>} sub={`${clvs.length} rows with closing line`} testid="stat-record-clv" />
          <Stat k="Beat close" v={clvs.length ? `${clvs.filter((x) => x > 0).length}/${clvs.length}` : '–'} testid="stat-record-beat" />
        </div>
        <Panel title="Filters" right={<button className="adm-btn sm" onClick={() => setF({ tier: '', week: '', edge: '', version: '' })} data-testid="button-clear-filters">Clear</button>}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <label><span className="sl-label">Tier</span><select className="adm-in w-full" disabled={!kTier} value={f.tier} onChange={(e) => setF({ ...f, tier: e.target.value })} data-testid="select-tier"><option value="">All</option>{uniq(kTier).map((v) => <option key={v}>{v}</option>)}</select></label>
            <label><span className="sl-label">Week</span><select className="adm-in w-full" disabled={!kWeek} value={f.week} onChange={(e) => setF({ ...f, week: e.target.value })} data-testid="select-record-week"><option value="">All</option>{uniq(kWeek).map((v) => <option key={v}>{v}</option>)}</select></label>
            <label><span className="sl-label">Min |edge|</span>{edgeOpts.length ? <select className="adm-in w-full" disabled={!kEdge} value={f.edge} onChange={(e) => setF({ ...f, edge: e.target.value })} data-testid="input-edge"><option value="">All</option>{edgeOpts.filter((v) => num(v) !== null).map((v) => <option key={v} value={v}>{v}+</option>)}</select>
              : <input className="adm-in w-full" type="number" step="0.5" min="0" disabled={!kEdge} value={f.edge} onChange={(e) => setF({ ...f, edge: e.target.value })} data-testid="input-edge" />}</label>
            <label><span className="sl-label">Model version</span><select className="adm-in w-full" disabled={!kVer} value={f.version} onChange={(e) => setF({ ...f, version: e.target.value })} data-testid="select-version"><option value="">All</option>{uniq(kVer).map((v) => <option key={v}>{v}</option>)}</select></label>
          </div>
        </Panel>
        <Panel title="Published pick CLV · first publication to close"><AutoTable rows={arr(doc.publication_clv).filter(r => !f.week || str(r.week) === f.week)} testid="table-publication-clv" /></Panel>
        <Panel title={key ? label(key) : 'Rows'} pad>
          {rows.length ? <AutoTable rows={filtered} testid="table-record" /> : <Empty title="No official picks yet">Official picks appear here once graded or pending.</Empty>}
        </Panel>
        {doc.td_record !== undefined && <TdRecord doc={doc.td_record} />}
        <PublicExtras doc={doc} week={f.week} />
        {Object.entries(meta).map(([k, v]) => <Fold key={k} id={`record-${k}`} title={k === 'clv' ? 'Closing line value' : label(k)}>{() => <DocView doc={v} testid={`doc-record-${k}`} />}</Fold>)}
      </>}
    </div>
  );
}

/* ---------------- Operations ---------------- */
export function OperationsPage() {
  const st = useAdminState();
  const { run, isBusy } = useRunCommand();
  const [sw, setSw] = useState<{ season: string; week: string }>({ season: '', week: '' });
  const d = st.data;
  const season = sw.season ? Number(sw.season) : d?.selected_season;
  const week = sw.week ? Number(sw.week) : d?.selected_week;
  const jobs = arr(d?.jobs);
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Manual controls" title="Operations" />
      <p className="text-[.8rem] -mt-2" style={{ color: 'var(--sl-muted)' }}>Everything here also runs on its own schedule. Use these buttons only when you want something sooner.</p>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Lines, scores and news">
          <div className="flex flex-wrap gap-2">
            <button className="adm-btn teal" disabled={isBusy('market')} onClick={() => run({ action: 'market' }, 'Line refresh started')} data-testid="button-market"><RefreshCw size={13} />Refresh lines</button>
            <button className="adm-btn" disabled={isBusy('scores')} onClick={() => run({ action: 'scores' }, 'Score pull and grading started')} data-testid="button-scores"><Trophy size={13} />Pull scores and grade</button>
            <ConfirmButton className="adm-btn" disabled={!season || !week || isBusy('injuries')} title={`Injury news: ${season} week ${week}`} body="Fetches current injury reports, rosters and depth charts. Game sims wait while it runs (a few minutes)." onConfirm={() => run({ action: 'injuries', season, week, confirmed: true })} testid="button-injuries"><HeartPulse size={13} />Pull injury news</ConfirmButton>
          </div>
          {d?.credits && <div className="mt-3"><KV data={Object.fromEntries(Object.entries(obj(d.credits)).filter(([k]) => k !== 'singleton'))} testid="kv-credits" /></div>}
        </Panel>
        <Panel title="Model data">
          <div className="flex flex-wrap gap-2 items-end mb-3">
            <label><span className="sl-label">Season</span><input className="adm-in w-24" type="number" placeholder={str(d?.selected_season)} value={sw.season} onChange={(e) => setSw({ ...sw, season: e.target.value })} data-testid="input-ops-season" /></label>
            <label><span className="sl-label">Week</span><input className="adm-in w-20" type="number" placeholder={str(d?.selected_week)} value={sw.week} onChange={(e) => setSw({ ...sw, week: e.target.value })} data-testid="input-ops-week" /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            <ConfirmButton className="adm-btn pri" disabled={!season || !week || isBusy('weekly')} title={`Weekly rebuild: ${season} week ${week}`} requireText="REBUILD"
              body="Rebuilds the model data for this week from scratch. It is slow and every game sim waits until it finishes, so do not start it on a game day. It normally runs on its own after Monday night's game." onConfirm={() => run({ action: 'weekly', season, week, confirmed: true })} testid="button-weekly"><CloudDownload size={13} />Weekly rebuild</ConfirmButton>
            <button className="adm-btn" disabled={isBusy('simulate_week')} onClick={() => run({ action: 'simulate_week', season, week }, 'Sim of every unstarted game queued; each one publishes when it finishes')} data-testid="button-ops-sim-week"><Play size={13} />Sim every game this week</button>
            <button className="adm-btn" disabled={isBusy('reload_bundle')} onClick={() => run({ action: 'reload_bundle' })} data-testid="button-reload-bundle"><Boxes size={13} />Reload model data</button>
          </div>
        </Panel>
      </div>
      <Panel title="Automatic schedule and change rules" right={<span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Central time</span>}>
        <ScheduleEditor schedule={(d as unknown as Doc | undefined)?.schedule} />
      </Panel>
      <SourceUploads />
      <ManualScore />
      <Fold id="worker" title="Worker status" summary="Background job runner">{() => <DocView doc={obj(d?.worker)} testid="worker-status" />}</Fold>
      <Fold id="market-plan" title="Line pull plan and credits">{() => <MarketPlan />}</Fold>
      <Fold id="ops-jobs" title="Technical log" summary={jobs.some(jobActive) ? 'work running' : `${jobs.length} runs`}>{() => <JobsList jobs={jobs} limit={40} testid="jobs-ops" />}</Fold>
    </div>
  );
}

/** Mounted only when its fold opens, so the market plan is fetched on demand. */
function MarketPlan() {
  const mk = useGetAdminMarket({ query: { queryKey: getGetAdminMarketQueryKey(), refetchInterval: 60_000 } });
  return (
    <div className="flex flex-col gap-2">
      <button className="adm-btn sm self-start" onClick={() => mk.refetch()} data-testid="button-refresh-market"><RefreshCw size={12} />Refresh</button>
      {mk.isLoading || mk.isError ? <LoadState q={mk} what="market plan" h={40} /> : <DocView doc={mk.data} testid="doc-market" />}
    </div>
  );
}
