import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { Play, RefreshCw, Flag, CloudDownload, HeartPulse, Trophy, Boxes } from 'lucide-react';
import {
  useGetAdminRecord, getGetAdminRecordQueryKey, useGetAdminShadow, getGetAdminShadowQueryKey,
  useGetAdminDiagnostics, getGetAdminDiagnosticsQueryKey, useGetAdminMarket, getGetAdminMarketQueryKey,
} from '@workspace/sims-api-client-react';
import { arr, fmt, formatSpread, isObj, jobActive, label, num, obj, spreadText, str, totalText, when, winPct, useAdminState, useRunCommand, type Doc } from './lib';
import { AutoTable, ConfirmButton, DocView, Empty, ErrorBox, Fold, JobsList, KV, LoadState, PageHead, Panel, Pill, Skel, Stat, tone } from './ui';
import { FailedWork, LockOwnerNote, ScheduleEditor, TodayChecklist } from './today';
import { STATUS_TONE, gameStatus } from './status';
import { ScoreLine } from './score-line';
import { TeamLogo } from '@/components/game-bits';
import { AssetHealth } from './asset-health';
import { TdRecord } from './phase14';
import { Cutover, ManualScore, RetryPublications, SourceUploads } from './maintenance';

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

function WeekPicker({ season, week, seasons, weeks, onChange }: { season?: number; week?: number; seasons: number[]; weeks: number[]; onChange: (s?: number, w?: number) => void }) {
  return (
    <div className="flex gap-2">
      <select className="adm-in" value={season ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined, week)} data-testid="select-season">
        {season === undefined && <option value="">Season</option>}
        {seasons.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <select className="adm-in" value={week ?? ''} onChange={(e) => onChange(season, e.target.value ? Number(e.target.value) : undefined)} data-testid="select-week">
        {week === undefined && <option value="">Week</option>}
        {weeks.map((w) => <option key={w} value={w}>Week {w}</option>)}
      </select>
    </div>
  );
}

function FinalDueBanner({ games }: { games: Doc[] }) {
  const { run, isBusy } = useRunCommand();
  const due = games.filter((g) => g.final_due);
  if (!due.length) return null;
  return (
    <div className="adm-final p-3 sm:p-4 flex flex-col gap-2 adm-flash" data-testid="banner-final-due">
      <div className="flex items-center gap-2"><Flag size={16} /><b className="sl-serif text-[1.15rem]">Final stage due for {due.length} game{due.length > 1 ? 's' : ''}</b></div>
      <div className="flex flex-wrap gap-2">
        {due.map((g) => (
          <button key={str(g.game_id)} className="adm-btn !bg-[#fbfcf7] !text-[#7c2f1c] !border-transparent" disabled={isBusy('stage', str(g.game_id))}
            onClick={() => run({ action: 'stage', game_id: str(g.game_id), stage: 'final' })} data-testid={`button-run-final-${str(g.game_id)}`}>
            <Play size={13} />Run Final now: {str(g.away_team)} @ {str(g.home_team)}
          </button>
        ))}
      </div>
    </div>
  );
}

function GameRow({ g }: { g: Doc }) {
  const sum = obj(g.summary);
  const id = str(g.game_id);
  const away = str(g.away_team), home = str(g.home_team);
  const status = gameStatus(g);
  const ms = num(g.market_spread), mt = num(g.market_total); // captured sim-time market, home spread
  const lean = obj(g.top_lean);
  return (
    <Link href={`/game/${encodeURIComponent(id)}`} className="adm-panel sl-hover block p-3 transition-transform" data-testid={`card-game-${id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>{when(g.kickoff)}</div>
        <Pill v={status} t={STATUS_TONE[status]} testid={`status-game-${id}`} />
      </div>
      <ScoreLine g={g} away={away} home={home} testid={`text-score-${id}`} />
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 mt-2">
        <div className="flex items-center gap-2 min-w-0"><TeamLogo team={away} size={30} /><div><b className="text-[.9rem]">{away}</b><div className="sl-serif text-[1.4rem] leading-none font-semibold" style={{ color: 'var(--sl-forest)' }}>{fmt(sum.away_points_median)}</div></div></div>
        <span className="sl-mono text-[.6rem]" style={{ color: 'var(--sl-muted)' }}>AT</span>
        <div className="flex items-center gap-2 justify-end text-right min-w-0"><div><b className="text-[.9rem]">{home}</b><div className="sl-serif text-[1.4rem] leading-none font-semibold" style={{ color: 'var(--sl-forest)' }}>{fmt(sum.home_points_median)}</div></div><TeamLogo team={home} size={30} /></div>
      </div>
      <div className="grid grid-cols-2 gap-2 mt-2.5 pt-2 border-t" style={{ borderColor: 'var(--sl-line)' }}>
        <div><span className="sl-label">Spread model / market</span><span className="sl-value" data-testid={`text-spread-${id}`}>{spreadText(sum.projected_margin, home, away)} / {formatSpread(home, away, ms, home)}</span></div>
        <div><span className="sl-label">Total model / market</span><span className="sl-value" data-testid={`text-total-${id}`}>{totalText(sum.projected_total)} / {mt === null ? 'n/a' : mt.toFixed(1)}</span></div>
      </div>
      <div className="mt-2 text-[.74rem]" style={{ color: 'var(--sl-muted)' }}>{lean.pick ? <><b style={{ color: 'var(--sl-ink)' }}>{str(lean.pick)}</b> · {str(lean.strength)}</> : g.simmed_at ? `${winPct(sum.win_probability_home)} ${home} win · top lean on game page` : 'Not simulated yet'}</div>
    </Link>
  );
}

export function OverviewPage() {
  const q = useAdminState();
  const { run, isBusy } = useRunCommand();
  if (q.isLoading) return <Skel h={90} n={4} />;
  if (q.isError || !q.data) return <ErrorBox error={q.error} retry={() => q.refetch()} what="admin state" />;
  const st = q.data;
  const games = arr(st.games);
  const jobs = arr(st.jobs);
  const b = obj(st.bundle);
  const active = jobs.filter(jobActive);
  const errs = Array.isArray(b.errors) ? b.errors : b.errors ? [b.errors] : [];
  const fails = jobs.filter((j) => ['failed', 'error'].includes(str(j.status).toLowerCase())).length;
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker={`Season ${fmt(st.selected_season ?? b.season)} · Week ${fmt(st.selected_week ?? b.week)}`} title="Today" />
      <FinalDueBanner games={games} />
      {errs.length > 0 && <div className="adm-alert bad" data-testid="status-bundle-errors"><b>The model reported {errs.length} problem(s):</b> {errs.map((e) => fmt(e)).join('; ')}</div>}
      <LockOwnerNote owner={st.lock_owner} />
      {arr(st.stale_overrides).map((r) => <div className="adm-alert bad" key={`${r.kind}:${r.team}:${r.player_name}`} data-testid="stale-override">
        <b>{str(r.message)}</b>
        <div>This saved override is retained and blocks affected sims until resolved.</div>
        <div className="flex flex-wrap gap-2 mt-2">
          {r.kind === 'player' && !!r.new_team && <button className="adm-btn sm" disabled={isBusy('maintenance')} onClick={() => run({ action: 'maintenance', confirmed: true, maintenance: { operation: 'resolve_stale_override', ...r, resolution: 'fix' } }, 'Override moved to current team')}>Move override to {str(r.new_team)}</button>}
          <button className="adm-btn sm" disabled={isBusy('maintenance')} onClick={() => run({ action: 'maintenance', confirmed: true, maintenance: { operation: 'resolve_stale_override', ...r, resolution: 'clear' } }, 'Stale override cleared')}>Clear override</button>
        </div>
      </div>)}
      <div className="grid lg:grid-cols-[1.5fr_1fr] gap-4 items-start">
        <TodayChecklist st={st} />
        <div className="flex flex-col gap-3">
          <Stat k="Model" v={str(b.model_version, 'unknown')} sub={`${b.bundle_id ? `Bundle ${str(b.bundle_id).slice(0, 12)} · ` : ''}${b.published_at ? `built ${when(b.published_at)}` : 'build time unavailable'}`} testid="stat-bundle" />
          <Stat k="Games this week" v={games.length} sub={`${games.filter((g) => g.simmed_at).length} simulated · ${games.filter((g) => g.locked).length} locked`} testid="stat-games" />
          <Stat k="Background work" v={active.length ? `${active.length} running` : 'Idle'} sub={fails ? `${fails} need attention below` : 'Nothing failed'} testid="stat-jobs" />
        </div>
      </div>
      <Panel title="Needs attention" right={fails ? <Pill v={`${fails} failed`} t="bad" /> : <Pill v="clear" t="ok" />}>
        <FailedWork jobs={jobs} />
      </Panel>
      <Panel title="This week" right={<Link href="/games" className="adm-btn sm" data-testid="link-all-games">All games</Link>}>
        {games.length ? (
          <div className="adm-scroll"><table className="sl-table">
            <thead><tr><th>Game</th><th>Kickoff</th><th>Status</th></tr></thead>
            <tbody>{games.map((g) => { const s = gameStatus(g); return (
              <tr key={str(g.game_id)}>
                <td><Link href={`/game/${encodeURIComponent(str(g.game_id))}`} className="underline decoration-dotted" data-testid={`link-game-${str(g.game_id)}`}>{str(g.away_team)} at {str(g.home_team)}</Link></td>
                <td>{when(g.kickoff)}</td><td><Pill v={s} t={STATUS_TONE[s]} /></td>
              </tr>); })}</tbody>
          </table></div>
        ) : <Empty title="No games on this slate">Run the weekly pull in Operations to load the schedule.</Empty>}
      </Panel>
      {st.credits && <Fold id="credits" title="Odds credits">{() => <DocView doc={st.credits} testid="doc-credits" />}</Fold>}
      <Fold id="all-jobs" title="All background work" summary={`${jobs.length} runs this week`}>{() => <JobsList jobs={jobs} limit={20} testid="jobs-overview" />}</Fold>
    </div>
  );
}

export function GamesPage() {
  const [sel, setSel] = useState<{ season?: number; week?: number }>({});
  const q = useAdminState(sel);
  const { run, isBusy } = useRunCommand();
  const st = q.data;
  const season = sel.season ?? st?.selected_season;
  const week = sel.week ?? st?.selected_week;
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Board" title="Games" right={<>
        {st && <WeekPicker season={season} week={week} seasons={st.seasons ?? []} weeks={st.weeks ?? []} onChange={(s, w) => setSel({ season: s, week: w })} />}
        <button className="adm-btn teal" disabled={isBusy('simulate_week')} onClick={() => run({ action: 'simulate_week', season, week })} data-testid="button-sim-week"><Play size={13} />Sim week</button>
      </>} />
      {q.isLoading ? <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3"><Skel h={170} n={1} /><Skel h={170} /><Skel h={170} /></div>
        : q.isError || !st ? <ErrorBox error={q.error} retry={() => q.refetch()} what="games" />
        : <>
          <FinalDueBanner games={arr(st.games)} />
          {arr(st.games).length ? <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">{arr(st.games).map((g) => <GameRow key={str(g.game_id)} g={g} />)}</div>
            : <Empty title={`Nothing on week ${fmt(week)}`}>Pick another week or pull the weekly schedule.</Empty>}
        </>}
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
      {q.isLoading || q.isError || !q.data ? <LoadState q={q} what="record" /> : <>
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
        {Object.entries(meta).map(([k, v]) => <Fold key={k} id={`record-${k}`} title={k === 'clv' ? 'Closing line value' : label(k)}>{() => <DocView doc={v} testid={`doc-record-${k}`} />}</Fold>)}
      </>}
    </div>
  );
}

const SHADOW_ORDER = ['summary', 'errors', 'bets', 'calibration', 'prop_summary', 'prop_by_week', 'prop_by_stat', 'prop_by_edge', 'prop_calibration', 'prop_results', 'props', 'runs'];
const SHADOW_NAME: Record<string, string> = { summary: 'Bet summary', errors: 'Margin and total errors vs actual', bets: 'Graded bets', calibration: 'Calibration', prop_summary: 'Prop summary', prop_by_week: 'Props by week', prop_by_stat: 'Props by stat', prop_by_edge: 'Props by edge', prop_calibration: 'Prop calibration', prop_results: 'Graded props', props: 'Prop quotes', runs: 'Shadow runs' };

export function ShadowPage() {
  const q = useGetAdminShadow({ query: { queryKey: getGetAdminShadowQueryKey(), refetchInterval: 60_000 } });
  const doc = useMemo(() => obj(q.data), [q.data]);
  const keys = Object.keys(doc).filter((k) => !['private', 'backfill'].includes(k));
  const ordered = [...SHADOW_ORDER.filter((k) => keys.includes(k)), ...keys.filter((k) => !SHADOW_ORDER.includes(k))];
  const size = (v: unknown) => (Array.isArray(v) ? `${v.length} rows` : isObj(v) ? `${Object.keys(v).length} fields` : fmt(v));
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Private, never published" title="Shadow comparisons" right={<button className="adm-btn" onClick={() => q.refetch()} disabled={q.isFetching} data-testid="button-refresh-shadow"><RefreshCw size={13} className={q.isFetching ? 'animate-spin' : ''} />Refresh</button>} />
      <div className="adm-alert warn">Shadow runs test candidate models against the market. Nothing here reaches the public ledger.</div>
      {q.isLoading || q.isError || !q.data ? <LoadState q={q} what="shadow report" />
        : ordered.length ? <div className="flex flex-col gap-2">
          {ordered.map((k) => <Fold key={k} id={`shadow-${k}`} title={SHADOW_NAME[k] ?? label(k)} summary={size(doc[k])} defaultOpen={k === 'summary'}>{() => <DocView doc={doc[k]} testid={`doc-shadow-${k}`} />}</Fold>)}
        </div>
        : <Empty title="No shadow runs">Add shadow props from a game page to start a comparison.</Empty>}
    </div>
  );
}

function passOf(r: Doc): boolean | null {
  for (const k of ['Status', 'pass', 'passed', 'ok', 'healthy', 'status', 'result']) {
    const v = r[k];
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') { const t = tone(v); if (t === 'ok') return true; if (t === 'bad') return false; }
  }
  return null;
}

function advice(name: string, detail: string): string {
  const t = `${name} ${detail}`.toLowerCase();
  if (/queue kind|kind_check|schema|ddl|migration/.test(t)) return 'The database is missing a schema update. Ship it through Publish (deploy), never by hand; the check passes after the next deploy.';
  if (/trigger|function|grant|privilege|role|permission|rls|row level|policy/.test(t)) return 'Database safety setup is missing or differs from the reviewed definition. Review scripts/database-security-production.sql with the owner and run the approved setup in the correct database, then refresh these checks. Publish does not install these security objects. Do not bypass this check.';
  if (/lock|cutover|writer/.test(t)) return 'Only /admin can write locks. Check the failed guard below; do not bypass lock safety checks.';
  if (/bundle|model/.test(t)) return 'The model files did not load. Use Reload bundle in Operations; if it fails again, the newest model build is broken.';
  if (/worker|runtime|heartbeat/.test(t)) return 'The background worker is not answering. Restart the app; queued work resumes on its own.';
  if (/secret|password|key|env/.test(t)) return 'A required secret is missing. Add it in the Secrets panel and restart.';
  return 'Open the detail below. If it mentions a table or role, a deploy usually fixes it.';
}

export function DiagnosticsPage() {
  const q = useGetAdminDiagnostics({ query: { queryKey: getGetAdminDiagnosticsQueryKey(), refetchInterval: 30_000 } });
  const doc = obj(q.data);
  const checks: { name: string; pass: boolean | null; detail: unknown }[] = [];
  for (const [k, v] of Object.entries(doc)) {
    if (Array.isArray(v)) arr(v).forEach((r, i) => checks.push({ name: r.Requirement !== undefined ? `${str(r.Category)}: ${str(r.Requirement)}` : str(r.name ?? r.check ?? r.id, `${label(k)} ${i + 1}`), pass: passOf(r), detail: r.Details ?? r.detail ?? r.message ?? r.error ?? r.value ?? '' }));
    else if (isObj(v)) checks.push({ name: label(k), pass: passOf(v), detail: v.detail ?? v.message ?? v });
    else if (typeof v === 'boolean') checks.push({ name: label(k), pass: v, detail: '' });
  }
  const failing = checks.filter((c) => c.pass === false);
  const rest = [...checks.filter((c) => c.pass === true), ...checks.filter((c) => c.pass === null)];
  const [assets, setAssets] = useState<{ ok: boolean; at: number | null }>({ ok: false, at: null });
  const jump = () => document.getElementById('diag-failing')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker="Database safety" title="Diagnostics" right={<button className="adm-btn" onClick={() => q.refetch()} disabled={q.isFetching} data-testid="button-refresh-diagnostics"><RefreshCw size={13} className={q.isFetching ? 'animate-spin' : ''} />Re-run checks</button>} />
      <AssetHealth onResult={(ok, at) => setAssets({ ok, at })} />
      <ResourceHealth resources={obj(doc.resources)} />
      <Cutover assetsOk={assets.ok} assetsAt={assets.at} />
      {q.isLoading || q.isError ? <LoadState q={q} what="diagnostics" h={40} n={5} /> : <>
        {failing.length
          ? <button type="button" onClick={jump} className="adm-alert bad text-left flex items-center gap-2" data-testid="status-diagnostics"><b className="flex-1">{failing.length} check{failing.length > 1 ? 's' : ''} failing. Do not lock or publish until fixed.</b><span className="underline">Show them</span></button>
          : <div className="adm-alert ok" data-testid="status-diagnostics">All {checks.filter((c) => c.pass).length} checks pass.</div>}
        {failing.length > 0 && <section id="diag-failing" className="adm-panel scroll-mt-16" data-testid="panel-failing">
          <div className="adm-ph"><h2>Failing</h2><Pill v={`${failing.length} failing`} t="bad" /></div>
          {failing.map((c, i) => (
            <div key={i} className="adm-check fail border-b last:border-0" style={{ borderColor: 'var(--sl-line)' }} data-testid={`row-check-fail-${i}`}>
              <Pill v="fail" t="bad" />
              <div className="min-w-0 flex-1 flex flex-col gap-1"><b className="text-[.86rem]">{c.name}</b>
                <p className="text-[.8rem] adm-fix"><b>How to fix:</b> {advice(c.name, fmt(c.detail))}</p>
                <div className="text-[.72rem] sl-mono break-words" style={{ color: 'var(--sl-muted)' }}>{fmt(c.detail)}</div></div>
            </div>
          ))}
        </section>}
        <Fold id="diag-passing" title="Passing and informational" summary={`${rest.length} checks`}>{() => (
          <div className="divide-y" style={{ borderColor: 'var(--sl-line)' }}>
            {rest.map((c, i) => (
              <div key={i} className="flex items-start gap-3 py-2" data-testid={`row-check-${i}`}>
                <Pill v={c.pass === null ? 'info' : 'pass'} t={c.pass === null ? '' : 'ok'} />
                <div className="min-w-0 flex-1"><b className="text-[.82rem]">{c.name}</b><div className="text-[.74rem] sl-mono break-words" style={{ color: 'var(--sl-muted)' }}>{fmt(c.detail)}</div></div>
              </div>
            ))}
            {!checks.length && <DocView doc={doc} />}
          </div>
        )}</Fold>
      </>}
    </div>
  );
}

function ResourceHealth({ resources }: { resources: Doc }) {
  if (!resources.current) return null;
  const current = obj(resources.current);
  const history = arr(resources.history);
  const rows = arr(resources.processes).sort((a,b) => (num(b.rss_mib) ?? 0)-(num(a.rss_mib) ?? 0));
  return <Panel title="Memory & processes">
    <div className={resources.warning ? 'adm-alert bad' : 'adm-alert ok'} data-testid="status-memory">
      {resources.warning ? arrText(resources.warnings) : 'Below configured warning thresholds'}
    </div>
    <p className="text-sm my-2">Process RSS: {fmt(current.rss_mib)} MiB · Active Chromium: {fmt(current.chromium_count)} · Defunct Chromium: {fmt(current.chromium_zombie_count)} · Warning: {fmt(resources.warning_mib)} MiB / {fmt(resources.chromium_warning_count)} active Chromium processes</p>
    <p className="text-xs mb-2">{str(resources.note)} Sampling every 30 seconds. Retained samples: {history.length}.</p>
    <div className="overflow-x-auto"><table className="w-full text-sm">
      <thead><tr><th className="text-left">Process</th><th>PID</th><th>RSS MiB</th><th>Uptime</th><th>State</th></tr></thead>
      <tbody>{rows.map(r=><tr key={str(r.pid)}><td>{str(r.role)}</td><td className="text-center">{str(r.pid)}</td><td className="text-center">{fmt(r.rss_mib)}</td><td className="text-center">{Math.round((num(r.uptime_seconds) ?? 0)/60)} min</td><td className="text-center">{str(r.state)}</td></tr>)}</tbody>
    </table></div>
    <Fold id="memory-history" title="Memory over time" summary={`${history.length} samples`}>{() => <DocView doc={{ samples: history.slice(-120) }} />}</Fold>
  </Panel>;
}

function arrText(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join(' · ') : '';
}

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
      <PageHead kicker="Market, publish, weekly jobs" title="Operations" />
      <Panel title="Worker status"><DocView doc={obj(d?.worker)} testid="worker-status" /></Panel>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Weekly pulls">
          <div className="flex flex-wrap gap-2 items-end mb-3">
            <label><span className="sl-label">Season</span><input className="adm-in w-24" type="number" placeholder={str(d?.selected_season)} value={sw.season} onChange={(e) => setSw({ ...sw, season: e.target.value })} data-testid="input-ops-season" /></label>
            <label><span className="sl-label">Week</span><input className="adm-in w-20" type="number" placeholder={str(d?.selected_week)} value={sw.week} onChange={(e) => setSw({ ...sw, week: e.target.value })} data-testid="input-ops-week" /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            <ConfirmButton className="adm-btn pri" disabled={!season || !week || isBusy('weekly')} title={`Weekly pull: ${season} week ${week}`} body="Rebuilds schedule, rosters and baseline inputs for this week. Unsaved edits on game pages are unaffected; saved inputs may be refreshed by the server." onConfirm={() => run({ action: 'weekly', season, week, confirmed: true })} testid="button-weekly"><CloudDownload size={13} />Weekly pull</ConfirmButton>
            <ConfirmButton className="adm-btn" disabled={!season || !week || isBusy('injuries')} title={`Injury pull: ${season} week ${week}`} body="Fetches current injury reports and updates availability." onConfirm={() => run({ action: 'injuries', season, week, confirmed: true })} testid="button-injuries"><HeartPulse size={13} />Injuries</ConfirmButton>
            <button className="adm-btn" disabled={isBusy('simulate_week')} onClick={() => run({ action: 'simulate_week', season, week })} data-testid="button-ops-sim-week"><Play size={13} />Sim week</button>
          </div>
        </Panel>
        <Panel title="Market & data">
          <div className="flex flex-wrap gap-2">
            <button className="adm-btn teal" disabled={isBusy('market')} onClick={() => run({ action: 'market' })} data-testid="button-market"><RefreshCw size={13} />Refresh lines</button>
            <button className="adm-btn" disabled={isBusy('scores')} onClick={() => run({ action: 'scores' })} data-testid="button-scores"><Trophy size={13} />Pull scores</button>
            <button className="adm-btn" disabled={isBusy('reload_bundle')} onClick={() => run({ action: 'reload_bundle' })} data-testid="button-reload-bundle"><Boxes size={13} />Reload bundle</button>
          </div>
          {d?.credits && <div className="mt-3"><KV data={obj(d.credits)} testid="kv-credits" /></div>}
        </Panel>
      </div>
      <Panel title="Automatic schedule" right={<span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>Central time</span>}>
        <ScheduleEditor schedule={(d as unknown as Doc | undefined)?.schedule} />
      </Panel>
      <Panel title="Publishing" testid="panel-publish-note">
        <p className="text-[.8rem]" style={{ color: 'var(--sl-muted)' }}>The old one-click Publish is retired. Picks become official only through <b>Publish pick (official)</b> on each game, after review and QB confirmation, before kickoff. Props publish by slate on the Props page.</p>
      </Panel>
      <SourceUploads />
      <div className="grid lg:grid-cols-2 gap-4"><ManualScore /><RetryPublications /></div>
      <Fold id="market-plan" title="Market plan & credit schedule">{() => <MarketPlan />}</Fold>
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
