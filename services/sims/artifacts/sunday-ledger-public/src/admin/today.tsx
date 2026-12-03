import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { Check, ChevronDown, ChevronRight, CircleDashed, Lock, OctagonAlert, Play, RefreshCw, RotateCcw, Save, Wand2, X } from 'lucide-react';
import type { AdminState } from '@workspace/sims-api-client-react';
import { arr, jobActive, num, obj, str, useRunCommand, when, type Doc } from './lib';
import { ConfirmButton, Pill } from './ui';
import { BatchPublish } from './batch-publish';
import { gameStatus, groupFailures, isFinalGame, jobKind, jobName, matchup, stageStatus, type GameStatus } from './status';

type StepState = 'done' | 'todo' | 'blocked' | 'running';
type Step = { n: number; title: string; state: StepState; detail: ReactNode; fix?: ReactNode; action?: ReactNode; games?: Doc[] };

const latest = (jobs: Doc[], kind: string, gid?: string) => jobs.filter((j) => jobKind(j) === kind && (gid === undefined || str(j.game_id) === gid)).sort((a, b) => (num(b.id) ?? 0) - (num(a.id) ?? 0))[0];
const ok = (j?: Doc) => !!j && ['done', 'completed', 'succeeded'].includes(str(j.status).toLowerCase());

function GameLinks({ games, why }: { games: Doc[]; why?: (g: Doc) => ReactNode }) {
  return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      {games.map((g) => (
        <Link key={str(g.game_id)} href={`/game/${encodeURIComponent(str(g.game_id))}`} className="adm-chiplink" data-testid={`link-today-game-${str(g.game_id)}`}>
          <b>{matchup(g)}</b>{why && <span>{why(g)}</span>}<ChevronRight size={12} />
        </Link>
      ))}
    </div>
  );
}

export function TodayChecklist({ st }: { st: AdminState }) {
  const { run, isBusy } = useRunCommand();
  const games = arr(st.games);
  const jobs = arr(st.jobs);
  const status = new Map<Doc, GameStatus>(games.map((g) => [g, gameStatus(g)]));
  const open = games.filter((g) => !['Published', 'Live', 'Final'].includes(status.get(g)!));
  const qbBlocked = open.filter(g => Array.isArray(g.lock_blockers) && g.lock_blockers.length > 0);
  const legacy = st.lock_owner !== 'web';

  const mk = latest(jobs, 'market');
  const ms = obj((st as unknown as Doc).market_schedule);
  const lastOk = ms.last_success_at;
  const nextPull = arr(ms.next_pulls)[0];
  const msStale = ms.stale === true;
  const lastErr = str(ms.last_error);
  const lines: Step = {
    n: 1, title: 'Update lines',
    state: mk && jobActive(mk) ? 'running' : msStale || !lastOk ? (lastErr ? 'blocked' : 'todo') : 'done',
    detail: <>
      {mk && jobActive(mk) ? 'Pulling current lines now. ' : ''}
      {lastOk ? `Lines last pulled ${when(lastOk)}.` : 'No successful line pull yet.'}
      {msStale && <b className="adm-neg"> Stale{num(ms.max_publish_age_hours) !== null ? ` (older than ${num(ms.max_publish_age_hours)}h; publishing needs fresh lines)` : ''}.</b>}
      {' '}{ms.enabled === false ? 'Automatic pulls are disabled.' : nextPull ? `Next automatic pull ${when(nextPull.at)}${str(nextPull.reason) ? ` (${str(nextPull.reason)})` : ''}.` : 'No automatic pull scheduled.'}
      {lastErr && <span className="block adm-neg" data-testid="text-market-error">Last error: {lastErr}</span>}
    </>,
    fix: msStale || lastErr ? 'Press Update lines. If it fails twice, check odds credits in Operations.' : undefined,
    action: <button className="adm-btn teal lg" disabled={isBusy('market')} onClick={() => run({ action: 'market' }, 'Line update started')} data-testid="button-today-lines"><RefreshCw size={15} />Update lines</button>,
  };
  // Sim day = Final stage (injuries, market, props, official sim, shadow). Never simulate_week here.
  const finalState = (g: Doc) => stageStatus(g, 'final');
  const finalRunning = (g: Doc) => ['queued', 'running', 'pending', 'started'].includes(finalState(g));
  const needSim = open.filter((g) => !finalRunning(g) && (g.final_current === false || g.stale_bundle || g.final_due || !['done', 'needs_review', 'completed'].includes(finalState(g))));
  const stale = needSim.filter((g) => g.stale_bundle);
  const due = needSim.filter((g) => g.final_due);
  const anyFinalRunning = open.some(finalRunning);
  const sims: Step = {
    n: 2, title: stale.length ? `Re-run Final for ${stale.length} games` : 'Run sims', games: needSim,
    state: needSim.length ? 'todo' : anyFinalRunning ? 'running' : 'done',
    detail: needSim.length ? `${needSim.length} game${needSim.length > 1 ? 's have' : ' has'} no finished sim-day run${due.length ? ` (${due.length} due now)` : ''}. Each run refreshes shared injury and prop sources and uses fresh lines, then sims.` : anyFinalRunning ? 'Sim-day runs in progress.' : open.length ? 'Every open game has its sim-day run.' : 'No open games left this week.',
    action: needSim.length ? <div className="flex flex-wrap gap-2">
      {needSim.map((g) => (
        <button key={str(g.game_id)} className="adm-btn teal lg" disabled={isBusy('stage', str(g.game_id))} onClick={() => run({ action: 'stage', game_id: str(g.game_id), stage: 'final' }, `Sim day started for ${matchup(g)}`)} data-testid={`button-today-sim-${str(g.game_id)}`}><Play size={15} />Run sim: {str(g.away_team)} at {str(g.home_team)}</button>
      ))}</div> : undefined,
  };
  const review = open.filter((g) => status.get(g) === 'Needs your review');
  const rev: Step = {
    n: 3, title: 'Review changes', games: review,
    state: review.length ? 'todo' : 'done',
    detail: review.length ? 'These games changed since the early read: QB change, key player in or out, line moved 1.5+, or a lean flipped.' : 'No game has a flagged change.',
  };
  const ready = open.filter((g) => g.publish_ready === true && !g.locked);
  const notReady = open.filter((g) => g.publish_ready !== true && !g.locked);
  const lock: Step = {
    n: 4, title: 'Publish picks (official)', games: ready,
    state: !ready.length ? (open.length ? 'todo' : 'done') : legacy ? 'blocked' : 'todo',
    detail: ready.length ? `${ready.length} game${ready.length > 1 ? 's are' : ' is'} ready to publish (official).` : open.length ? 'Nothing is ready yet. Finish the steps above first.' : 'Every pick is published (official).',
    fix: ready.length && legacy ? 'Only /admin can publish official picks. Reload and check Diagnostics; pick writer is unavailable.' : !ready.length && notReady.some((g) => Array.isArray(g.publish_blockers) && g.publish_blockers.length) ? <GameLinks games={notReady.filter((g) => Array.isArray(g.publish_blockers) && g.publish_blockers.length)} why={(g) => (g.publish_blockers as unknown[]).map(String).join('; ')} /> : undefined,
    action: <BatchPublish st={st} disabled={legacy || !ready.length} />,
  };
  const locked = games.filter((g) => g.locked);
  const noKit = locked.filter((g) => !ok(latest(jobs, 'kit', str(g.game_id))) && !isFinalish(g));
  const kits: Step = {
    n: 5, title: 'Generate kits', games: noKit,
    state: !locked.length ? 'blocked' : noKit.some((g) => jobActive(latest(jobs, 'kit', str(g.game_id)) ?? {})) ? 'running' : noKit.length ? 'todo' : 'done',
    detail: noKit.length ? `${noKit.length} official pick${noKit.length > 1 ? 's' : ''} without a post kit.` : locked.length ? 'Every official pick has a kit.' : 'No pick is published (official) yet.',
    fix: !locked.length ? 'Publish picks (official) first (step 4). Kits are built from the official pick.' : undefined,
    action: noKit.length ? <div className="flex flex-wrap gap-2">{noKit.map((g) => (
      <button key={str(g.game_id)} className="adm-btn" disabled={isBusy('kit', str(g.game_id))} onClick={() => run({ action: 'kit', game_id: str(g.game_id) }, `Kit started for ${matchup(g)}`)} data-testid={`button-today-kit-${str(g.game_id)}`}><Wand2 size={13} />Kit: {str(g.away_team)} at {str(g.home_team)}</button>
    ))}</div> : undefined,
  };
  const unpub = locked.filter((g) => !g.published_at);
  const pub: Step = {
    n: 6, title: 'Public ledger write', games: unpub,
    state: !locked.length ? 'blocked' : unpub.length ? 'todo' : 'done',
    detail: unpub.length ? `${unpub.length} official pick${unpub.length > 1 ? 's' : ''} not on the public ledger yet. Use Maintenance, Retry publications.` : locked.length ? 'Public ledger is current.' : 'No official picks yet.',
    fix: !locked.length ? 'Publish picks (official) first (step 4).' : undefined,
    // Old unguarded Publish removed (Phase 16): official picks publish only through the guarded review.
  };
  const steps = [lines, sims, rev, lock, kits, pub];
  const nextIdx = steps.findIndex((s) => s.state !== 'done');
  return (
    <section className="adm-panel" data-testid="panel-today">
      <div className="adm-ph"><h2>Today</h2><span className="sl-mono text-[.66rem]" style={{ color: 'var(--sl-muted)' }}>{steps.filter((s) => s.state === 'done').length} of 6 done</span></div>
      {qbBlocked.length > 0 && <div className="adm-alert bad m-3" data-testid="status-qb-blockers">
        <b>QB validation must be fixed before locking these games.</b>
        <GameLinks games={qbBlocked} why={g => (g.lock_blockers as string[]).join('; ')} />
      </div>}
      <ol className="flex flex-col">
        {steps.map((s, i) => <StepRow key={s.n} s={s} next={i === nextIdx} />)}
      </ol>
    </section>
  );
}
const isFinalish = (g: Doc) => isFinalGame(g);

const ICON: Record<StepState, ReactNode> = {
  done: <Check size={14} />, todo: <CircleDashed size={14} />, blocked: <OctagonAlert size={14} />, running: <RefreshCw size={14} className="animate-spin" />,
};
const WORD: Record<StepState, { t: string; tone: string }> = { done: { t: 'Done', tone: 'ok' }, todo: { t: 'To do', tone: 'warn' }, blocked: { t: 'Blocked', tone: 'bad' }, running: { t: 'Running', tone: 'run' } };

function StepRow({ s, next }: { s: Step; next: boolean }) {
  return (
    <li className={`adm-step ${s.state} ${next ? 'next' : ''}`} data-testid={`step-${s.n}`}>
      <div className="adm-step-n">{s.state === 'done' ? ICON.done : s.n}</div>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center gap-2 flex-wrap">
          <b className="sl-serif text-[1.15rem] leading-tight">{s.title}</b>
          <Pill v={<>{s.state !== 'done' && ICON[s.state]}{WORD[s.state].t}</>} t={WORD[s.state].tone} testid={`status-step-${s.n}`} />
        </div>
        <p className="text-[.8rem]" style={{ color: 'var(--sl-muted)' }}>{s.detail}</p>
        {s.fix && <p className="text-[.78rem] adm-fix"><b>Fix:</b> {s.fix}</p>}
        {s.games && s.games.length > 0 && s.state !== 'done' && <GameLinks games={s.games} why={s.n === 3 ? (g) => (Array.isArray(g.review_flags) && g.review_flags.length ? g.review_flags.map(String).join(', ') : 'open to review') : undefined} />}
        {s.action && (s.state !== 'done' || s.n === 4) && <div className="mt-2">{s.action}</div>}
      </div>
    </li>
  );
}

/* ---------------- Failed work, grouped ---------------- */
export function FailedWork({ jobs }: { jobs: Doc[] }) {
  const { run, isBusy } = useRunCommand();
  const [open, setOpen] = useState<string | null>(null);
  const groups = groupFailures(jobs);
  if (!groups.length) return <div className="adm-alert ok" data-testid="status-no-failures">Nothing failed. Background work is healthy.</div>;
  const ids = (g: { jobs: Doc[] }) => g.jobs.map((j) => num(j.id)).filter((x): x is number => x !== null);
  const all = async (action: 'retry' | 'dismiss', list: number[]) => { for (const id of list) await run({ action, job_id: id }, action === 'retry' ? 'Retry started' : 'Dismissed'); };
  return (
    <div className="flex flex-col divide-y" style={{ borderColor: 'var(--sl-line)' }} data-testid="list-failures">
      {groups.map((g) => {
        const games = [...new Set(g.jobs.map((j) => str(j.away_team && j.home_team ? `${str(j.away_team)} at ${str(j.home_team)}` : '')).filter(Boolean))];
        return (
          <div key={g.key} className="py-2.5 flex flex-col gap-1.5" data-testid={`row-failure-${g.name.replace(/\s+/g, '-').toLowerCase()}`}>
            <div className="flex items-start gap-2 flex-wrap">
              <div className="flex-1 min-w-[12rem] text-[.84rem]"><b>{g.name} failed{g.jobs.length > 1 ? ` (${g.jobs.length} times)` : ''}:</b> {g.why}{games.length ? <span style={{ color: 'var(--sl-muted)' }}> {games.join(', ')}</span> : null}</div>
              <button className="adm-btn sm" disabled={isBusy('retry')} onClick={() => all('retry', ids(g))} data-testid={`button-retry-group-${g.name}`}><RotateCcw size={12} />Retry{g.jobs.length > 1 ? ' all' : ''}</button>
              <button className="adm-btn sm" disabled={isBusy('dismiss')} onClick={() => all('dismiss', ids(g))} data-testid={`button-dismiss-group-${g.name}`}><X size={12} />Dismiss</button>
              <button className="adm-btn sm" onClick={() => setOpen(open === g.key ? null : g.key)} data-testid={`button-details-group-${g.name}`}>{open === g.key ? <ChevronDown size={12} /> : <ChevronRight size={12} />}Details</button>
            </div>
            {open === g.key && (
              <div className="flex flex-col gap-1 pl-2 border-l-2" style={{ borderColor: 'var(--sl-line)' }}>
                {g.jobs.map((j) => (
                  <div key={str(j.id)} className="text-[.72rem]">
                    <span className="sl-mono" style={{ color: 'var(--sl-muted)' }}>{jobName(j)} #{str(j.id)} {str(j.game_id)} · {when(j.updated_at ?? j.created_at)}</span>
                    {j.error ? <pre className="mt-0.5 p-1.5 rounded max-h-40 overflow-auto" style={{ background: '#eef3ec' }}>{str(j.error)}</pre> : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Schedule (Operations) ---------------- */
type Sched = Record<string, string>;
const SCHED_FIELDS: { k: string; l: string; hint: string; type: 'time' | 'number' }[] = [
  { k: 'thursday_time', l: 'Thursday games: sim day', hint: 'Runs Wednesday at this time', type: 'time' },
  { k: 'sunday_time', l: 'Sunday games: sim day', hint: 'Runs Saturday at this time (includes international)', type: 'time' },
  { k: 'monday_time', l: 'Monday games: sim day', hint: 'Runs Sunday at this time', type: 'time' },
  { k: 'freeze_hours', l: 'Freeze hours before kickoff', hint: 'No public pick or projection changes after this', type: 'number' },
  { k: 'availability_change', l: 'Availability index change', hint: 'Minimum unit-index change for a material injury trigger', type: 'number' },
  { k: 'wind_change_mph', l: 'Wind change in MPH', hint: 'Minimum change in forecast wind; roof changes always qualify', type: 'number' },
  { k: 'spread_flip_points', l: 'Spread flip edge', hint: 'Points toward the new side, plus a material trigger', type: 'number' },
  { k: 'total_flip_points', l: 'Total flip edge', hint: 'Points toward the new side, plus a material trigger', type: 'number' },
  { k: 'winner_flip_probability', l: 'Winner flip edge', hint: 'Probability fraction: 0.06 = 6 percentage points', type: 'number' },
  { k: 'game_day_hours', l: 'Game day: hours before kickoff', hint: 'Line update and post kit', type: 'number' },
  { k: 'early_cutoff', l: 'Early kickoff cutoff', hint: 'Kickoffs before this get kits the night before', type: 'time' },
  { k: 'early_kit_time', l: 'Early games: kit night before at', hint: 'For 9:30 AM international games', type: 'time' },
];
const toForm = (s: Doc): Sched => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, str(v)]));

export function ScheduleEditor({ schedule }: { schedule: unknown }) {
  const { run, isBusy } = useRunCommand();
  const server = obj(schedule);
  const sig = JSON.stringify(server);
  const [f, setF] = useState<Sched>(() => toForm(server));
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setF(toForm(JSON.parse(sig) as Doc)); }, [sig, dirty]);
  if (!Object.keys(server).length) return <div className="text-[.78rem]" style={{ color: 'var(--sl-muted)' }}>Schedule settings are not available from the server yet.</div>;
  const payload = (): Doc => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof server[k] === 'boolean' ? v === 'true' : typeof server[k] === 'number' ? Number(v) : v]));
  const valid = SCHED_FIELDS.every((x) => f[x.k] === undefined || (x.type === 'number' ? Number.isFinite(Number(f[x.k])) && Number(f[x.k]) >= 0 : /^\d{1,2}:\d{2}$/.test(f[x.k])));
  return (
    <div className="flex flex-col gap-3" data-testid="form-schedule">
      <label className="flex items-center gap-2"><input type="checkbox" checked={f.first_manual_approval === 'true'} onChange={e => { setF({...f, first_manual_approval:String(e.target.checked)}); setDirty(true); }} />Require my approval before First picks publish</label>
      <div className="grid sm:grid-cols-2 gap-3">
        {SCHED_FIELDS.filter((x) => server[x.k] !== undefined).map((x) => (
          <label key={x.k} className="flex flex-col gap-0.5"><span className="sl-label !mb-0">{x.l}</span>
            <input className="adm-in" type={x.type} step={x.type === 'number' ? 'any' : undefined} min={0} value={f[x.k] ?? ''} onChange={(e) => { setF({ ...f, [x.k]: e.target.value }); setDirty(true); }} data-testid={`input-schedule-${x.k}`} />
            <span className="text-[.68rem]" style={{ color: 'var(--sl-muted)' }}>{x.hint}</span></label>
        ))}
      </div>
      <p className="text-[.74rem]" style={{ color: 'var(--sl-muted)' }}>All times Central. First sims run after the prior week is final and nflverse is complete. First picks publish Tuesday at 8 AM; review candidates on each game's timeline. A material change and the opposite-side edge are both required for a flip.</p>
      <div className="flex gap-2 flex-wrap">
        <button className="adm-btn" disabled={!dirty} onClick={() => { setDirty(false); setF(toForm(server)); }} data-testid="button-schedule-discard">Discard</button>
        <ConfirmButton className="adm-btn pri" disabled={!dirty || !valid || isBusy('save_schedule')} title="Save schedule" confirmLabel="Save schedule"
          body="Future automatic runs move to these times. Runs already queued are not changed."
          onConfirm={async () => { const r = await run({ action: 'save_schedule', schedule: payload(), confirmed: true }, 'Schedule saved'); if (r) setDirty(false); }}
          testid="button-schedule-save"><Save size={13} />Save schedule</ConfirmButton>
      </div>
    </div>
  );
}

export function LockOwnerNote({ owner }: { owner?: string }) {
  if (owner === 'web') return null;
  return <div className="adm-alert warn flex items-start gap-2" data-testid="status-legacy-writer"><Lock size={14} className="mt-0.5 shrink-0" /><span><b>Pick writer is unavailable.</b> Only /admin can publish official picks. Reload and check Diagnostics.</span></div>;
}
