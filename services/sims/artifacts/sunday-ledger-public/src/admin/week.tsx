import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Download, Play, RefreshCw, RotateCcw, X } from 'lucide-react';
import { arr, errText, fmt, jobActive, num, obj, str, useAdminState, useDownload, useRunCommand, when, type Doc } from './lib';
import { ConfirmButton, Empty, Fold, JobsList, PageHead, Panel, Pill, Skel } from './ui';
import { jobName } from './status';

/**
 * Core flow. There is no review, lock or publish step: a finished sim is
 * published automatically under the change rules. This page shows what is
 * public for each game and offers one action per game: Re-run now.
 */

const TAG_TONE: Record<string, string> = { strong: 'ok', lean: 'warn', close: '' };
const STATE_TONE: Record<string, string> = { Published: 'ok', 'Not published': 'warn', Running: 'run', Failed: 'bad', Live: 'warn', Final: 'lock' };

function Picks({ g }: { g: Doc }) {
  const pub = obj(g.published);
  const picks = obj(pub.picks);
  const started = ['Final', 'Live'].includes(str(g.display_status));
  if (!g.published) return <span className="text-[.78rem]" style={{ color: 'var(--sl-muted)' }}>{started ? 'No picks were published for this game before kickoff.' : 'Nothing published yet. Re-run to sim and publish.'}</span>;
  const rows: [string, Doc][] = [['Spread', obj(picks.spread)], ['Total', obj(picks.total)], ['Winner', obj(picks.winner)]];
  return (
    <div className="flex flex-col gap-1">
      {rows.map(([name, p]) => (
        <div key={name} className="flex items-center gap-2 text-[.82rem] flex-wrap" data-testid={`pick-${str(g.game_id)}-${name.toLowerCase()}`}>
          <span className="sl-mono text-[.62rem] uppercase w-14" style={{ color: 'var(--sl-muted)' }}>{name}</span>
          <b>{str(p.pick, 'n/a')}</b>
          {!!p.tag && <Pill v={str(p.tag)} t={TAG_TONE[str(p.tag)] ?? ''} />}
          {['W', 'L', 'P'].includes(str(p.result)) && <Pill v={str(p.result)} t={p.result === 'W' ? 'ok' : p.result === 'L' ? 'bad' : ''} />}
          {!!p.was && <span className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>changed from {str(p.was)}</span>}
        </div>
      ))}
      <span className="text-[.68rem]" style={{ color: 'var(--sl-muted)' }}>Public since {when(g.published_at)}{pub.updated_at && pub.updated_at !== g.published_at ? ` · updated ${when(pub.updated_at)}` : ''}</span>
    </div>
  );
}

function GameCard({ g }: { g: Doc }) {
  const { run, isBusy } = useRunCommand();
  const id = str(g.game_id);
  const state = str(g.display_status, 'Not published');
  const last = obj(g.last_run);
  const score = obj(g.score_status);
  const sum = obj(obj(g.published).summary);
  const over = state === 'Final' || state === 'Live';
  const { download, busy: tdBusy } = useDownload();
  const tdUrl = `/api/admin/games/${encodeURIComponent(id)}/td-card.png`;
  const propUrl = `/api/admin/games/${encodeURIComponent(id)}/prop-sheet.png`;
  const recapUrl = `/api/admin/games/${encodeURIComponent(id)}/prop-sheet-recap.png`;
  const busy = isBusy('stage', id) || state === 'Running';
  const why = g.frozen ? 'Too close to kickoff to re-run' : state === 'Running' ? 'A run is in progress' : '';
  return (
    <div className="adm-panel p-3 flex flex-col gap-2.5" data-testid={`card-game-${id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/game/${encodeURIComponent(id)}`} className="sl-serif text-[1.2rem] font-semibold leading-tight hover:underline" data-testid={`link-game-${id}`}>
            {str(g.away_team)} <span style={{ color: 'var(--sl-muted)' }}>@</span> {str(g.home_team)}
          </Link>
          <div className="text-[.72rem]" style={{ color: 'var(--sl-muted)' }}>
            {when(g.kickoff)}
            {over && num(score.home_score) !== null ? ` · ${str(g.away_team)} ${fmt(score.away_score)}, ${str(g.home_team)} ${fmt(score.home_score)}` : ''}
            {!over && num(sum.away_points_median) !== null ? ` · proj ${str(g.away_team)} ${fmt(sum.away_points_median)}, ${str(g.home_team)} ${fmt(sum.home_points_median)}` : ''}
          </div>
        </div>
        <Pill v={state} t={STATE_TONE[state] ?? ''} testid={`status-game-${id}`} />
      </div>
      {!!g.row_error && <div className="adm-alert bad text-[.74rem]">This game could not be read: {str(g.row_error)}</div>}
      {Array.isArray(g.needs_qb) && g.needs_qb.length > 0 && !over && <div className="adm-alert warn text-[.74rem]" data-testid={`needs-qb-${id}`}><b>Confirm the starting QB for {g.needs_qb.map(String).join(' and ')}.</b> A trade changed that team's quarterback room. Open Edit inputs, pick the starter and save; the game cannot sim until then.</div>}
      <Picks g={g} />
      {!!g.publication_error && <div className="adm-alert bad text-[.74rem]" data-testid={`error-publish-${id}`}><b>Not published:</b> {str(g.publication_error)}</div>}
      {last.status === 'failed' && <div className="adm-alert bad text-[.74rem]" data-testid={`error-run-${id}`}><b>Last run failed:</b> {str(last.error ?? last.message)}</div>}
      <div className="flex items-center gap-2 flex-wrap mt-auto pt-1">
        {!over && (
          <button className="adm-btn teal" disabled={busy || !g.can_rerun} title={why}
            onClick={() => run({ action: 'stage', game_id: id, stage: 'news', confirmed: true }, `Re-run queued for ${str(g.away_team)} @ ${str(g.home_team)}`)}
            data-testid={`button-rerun-${id}`}>
            {state === 'Running' ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}{state === 'Running' ? 'Running' : 'Re-run now'}
          </button>
        )}
        <Link href={`/game/${encodeURIComponent(id)}`} className="adm-btn" data-testid={`link-edit-${id}`}>Open game<ChevronRight size={12} /></Link>
        {!!g.published && <a className="adm-btn" href={`/api/admin/games/${encodeURIComponent(id)}/card.png`} download title="Download the game card image" data-testid={`link-card-${id}`}><Download size={12} />Card</a>}
        {!!g.published && <button className="adm-btn" disabled={tdBusy === tdUrl} onClick={() => download(tdUrl, `${str(g.away_team)}_${str(g.home_team)}_td_card.png`)} title="Download the TD scorers image: Anytime and 2+ TDs, top five by edge" data-testid={`button-td-card-${id}`}>{tdBusy === tdUrl ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />}TD card</button>}
        {!!g.published && <button className="adm-btn" disabled={tdBusy === propUrl} onClick={() => download(propUrl, `${str(g.away_team)}_${str(g.home_team)}_prop_sheet.png`)} title="Download the prop sheet image: Passing, Rushing and Receiving, top five by edge" data-testid={`button-prop-sheet-${id}`}>{tdBusy === propUrl ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />}Prop sheet</button>}
        {!!g.published && state === 'Final' && <button className="adm-btn" disabled={tdBusy === recapUrl} onClick={() => download(recapUrl, `${str(g.away_team)}_${str(g.home_team)}_prop_sheet_recap.png`)} title="Download the prop sheet recap: the posted plays with finals and units. Uses the lines saved when the kit was marked posted. With no saved lines, open the game and choose the odds pull." data-testid={`button-prop-sheet-recap-${id}`}>{tdBusy === recapUrl ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />}Props recap</button>}
        <span className="text-[.68rem] ml-auto text-right" style={{ color: 'var(--sl-muted)' }}>
          {last.id ? <>Last run {when(last.finished_at)}<br />{str(last.message)}</> : 'Never run'}{why && !over ? <><br />{why}</> : null}
        </span>
      </div>
    </div>
  );
}

function StatusStrip({ st }: { st: Doc }) {
  const { run, isBusy } = useRunCommand();
  const jobs = arr(st.jobs);
  const ms = obj(st.market_schedule);
  const next = arr(ms.next_pulls)[0];
  const newest = (test: (j: Doc) => boolean) => jobs.find(test); // newest first from the server
  const nw = obj(obj(st.news_watch).status);
  const newsEvents = arr(obj(st.news_watch).events);
  const rows: { name: string; job?: Doc; extra?: string; ok?: boolean; action?: Doc; label?: string }[] = [
    { name: 'Lines', extra: `${ms.last_success_at ? `Last pulled ${when(ms.last_success_at)}` : 'No pull yet'}${next ? ` · next ${when(next.at)}` : ''}${str(ms.last_error) ? ` · ${str(ms.last_error)}` : ''}`,
      ok: !!ms.last_success_at && ms.stale !== true, action: { action: 'market' }, label: 'Refresh lines' },
    { name: 'Weekly data', job: st.weekly_job ? obj(st.weekly_job) : newest((j) => str(j.kind) === 'weekly') },
    { name: 'Injury report', job: newest((j) => str(j.kind) === 'injuries') },
    { name: 'News watch', ok: nw.ok === true, extra: !nw.checked_at ? 'Has not checked yet. It starts on its own within a minute of a republish'
      : `Checked ${when(nw.checked_at)}${nw.every_minutes ? ` · every ${fmt(nw.every_minutes)} min` : ''}${nw.ok === false ? ` · ${str(nw.error)}` : ` · ${newsEvents.length ? `${newsEvents.length} change${newsEvents.length === 1 ? '' : 's'} this week` : 'no changes this week'}`}` },
    { name: 'Game sims', job: newest((j) => ['initial', 'final', 'news'].includes(str(j.kind))) },
  ];
  return (
    <Panel title="Automation" testid="panel-automation" pad={false}>
      <div className="flex flex-col divide-y" style={{ borderColor: 'var(--sl-line)' }}>
        {rows.map((r) => {
          const s = r.job ? str(r.job.status) : '';
          const good = r.job ? ['done', 'needs_review'].includes(s) : r.ok;
          const running = r.job ? jobActive(r.job) : false;
          const failed = s === 'failed';
          return (
            <div key={r.name} className="flex items-center gap-x-2 gap-y-1 px-3 py-2 text-[.8rem] flex-wrap" data-testid={`automation-${r.name.toLowerCase().replace(/\s+/g, '-')}`}>
              <b className="w-24 sm:w-28">{r.name}</b>
              <Pill v={running ? 'Running' : failed ? 'Failed' : good ? 'OK' : r.job || r.extra ? 'Check' : 'No run yet'} t={running ? 'run' : failed ? 'bad' : good ? 'ok' : 'warn'} />
              <span className="basis-full sm:basis-0 sm:flex-1 min-w-0 order-last sm:order-none" style={{ color: 'var(--sl-muted)', overflowWrap: 'anywhere' }}>
                {r.extra ?? (r.job ? `${when(r.job.finished_at ?? r.job.started_at ?? r.job.planned_at)} · ${str(r.job.message ?? r.job.error)}` : 'Runs automatically')}
              </span>
              {failed && r.job && str(r.job.kind) !== 'weekly' && <button className="adm-btn sm" disabled={isBusy('retry')} onClick={() => run({ action: 'retry', job_id: num(r.job!.id) ?? 0 }, 'Retry started')}><RotateCcw size={12} />Retry</button>}
              {r.action && <button className="adm-btn sm" disabled={isBusy(str(r.action.action))} onClick={() => run(r.action as never, `${r.label} started`)} data-testid="button-refresh-lines"><RefreshCw size={12} />{r.label}</button>}
            </div>
          );
        })}
        {newsEvents.length > 0 && (
          <details className="px-3 py-2 text-[.78rem]" data-testid="news-watch-events">
            <summary className="cursor-pointer font-semibold">Injury and status changes picked up this week ({newsEvents.length})</summary>
            <ul className="mt-1.5 flex flex-col gap-1">
              {newsEvents.slice(0, 25).map((e, i) => (
                <li key={i} className={e.alert ? 'adm-alert warn' : ''} style={e.alert ? undefined : { color: 'var(--sl-muted)' }}>
                  <b style={{ color: 'var(--sl-ink)' }}>{str(e.team)}</b> {str(e.text)} <span className="sl-mono text-[.66rem]">· {when(e.at)}{e.material && !e.alert ? ' · re-simmed' : ''}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <NextWeek st={st} />
      </div>
    </Panel>
  );
}

/**
 * The rebuild that loads next week is a next-week job, so it never appeared in
 * this week's list: a rebuild that kept failing looked like nothing had run.
 * Shown once every game of this week is final.
 */
function NextWeek({ st }: { st: Doc }) {
  const { run, isBusy } = useRunCommand();
  const r = obj(st.rollover);
  const week = num(r.week);
  if (!st.rollover || r.ready !== true || week === null) return null;
  const job = r.job ? obj(r.job) : null;
  const s = job ? str(job.status) : '';
  const running = job ? jobActive(job) : false;
  const failed = s === 'failed';
  const done = s === 'done';
  const text = !job ? 'Every game is final. The rebuild has not been queued yet; it is checked every 5 minutes.'
    : running ? `${s === 'queued' ? 'Queued' : 'Started'} ${when(job.started_at ?? job.planned_at)}${str(job.message) ? ` · ${str(job.message)}` : ''}`
    : failed ? `${when(job.finished_at)} · ${str(job.error ?? job.message)} · tries again on its own every hour`
    : done ? `${when(job.finished_at)} · Built. Reload the page if it still shows Week ${fmt(st.selected_week)}.`
    : `${when(job.finished_at ?? job.planned_at)} · ${str(job.message ?? job.error)}`;
  return (
    <div className="flex items-center gap-x-2 gap-y-1 px-3 py-2 text-[.8rem] flex-wrap" data-testid="automation-next-week">
      <b className="w-24 sm:w-28">Week {week}</b>
      <Pill v={running ? (s === 'queued' ? 'Queued' : 'Running') : failed ? 'Failed' : done ? 'OK' : 'Not started'} t={running ? 'run' : failed ? 'bad' : done ? 'ok' : 'warn'} />
      <span className="basis-full sm:basis-0 sm:flex-1 min-w-0 order-last sm:order-none" style={{ color: 'var(--sl-muted)', overflowWrap: 'anywhere' }}>{text}</span>
      {!running && !done && (
        <ConfirmButton className="adm-btn sm teal" disabled={isBusy('weekly')} title={`Start Week ${week} now`} confirmLabel={`Start Week ${week}`}
          body={`Rebuilds the model data and loads Week ${week}. It needs last week's final scores and player stats from nflverse; if they are not posted yet it stops and says so. Game sims wait while it runs.`}
          onConfirm={() => run({ action: 'weekly', season: num(r.season) ?? undefined, week, confirmed: true }, `Week ${week} rebuild started`)} testid="button-start-next-week">
          <Play size={12} />Start Week {week} now
        </ConfirmButton>
      )}
    </div>
  );
}

function Failures({ jobs, season, week }: { jobs: Doc[]; season: number | null; week: number | null }) {
  const { run, isBusy } = useRunCommand();
  const qc = useQueryClient();
  const all = jobs.filter((j) => str(j.status) === 'failed' && !obj(j.payload).dismissed && j.dismissed !== true);
  const failed = all.slice(0, 8);
  if (!failed.length) return null;
  // The rows leave the page the moment the server confirms, not on the next 15-second refresh.
  const hide = (ids: Set<number>) => qc.setQueriesData({ predicate: (x) => String(x.queryKey[0]).includes('/api/admin/state') }, (old: unknown) => {
    if (!old || typeof old !== 'object') return old;
    const st = old as Doc;
    return { ...st, jobs: arr(st.jobs).map((j) => (ids.has(num(j.id) ?? -1) ? { ...j, payload: { ...obj(j.payload), dismissed: true } } : j)) };
  });
  const dismissAll = async () => {
    const res = await run({ action: 'dismiss_failed', season: season ?? undefined, week: week ?? undefined } as never, undefined, { quiet: true });
    if (!res) return;
    hide(new Set(all.map((j) => num(j.id) ?? -1)));
    void qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).includes('/api/admin/state') });
  };
  const dismissOne = async (id: number) => {
    const res = await run({ action: 'dismiss', job_id: id }, undefined, { quiet: true });
    if (!res) return;
    hide(new Set([id]));
    void qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).includes('/api/admin/state') });
  };
  return (
    <Panel title="Failed runs" right={<span className="flex items-center gap-2">
      {all.length > 1 && <button className="adm-btn sm" disabled={isBusy('dismiss_failed')} onClick={dismissAll} data-testid="button-dismiss-all"><X size={12} />{isBusy('dismiss_failed') ? 'Dismissing...' : `Dismiss all ${all.length}`}</button>}
      <Pill v={`${all.length}`} t="bad" /></span>} testid="panel-failures">
      <div className="flex flex-col gap-2">
        {failed.map((j) => (
          <div key={str(j.id)} className="flex items-start gap-2 text-[.78rem] flex-wrap">
            <div className="flex-1 min-w-[12rem]" style={{ overflowWrap: 'anywhere' }}>{str(j.kind) === 'weekly' && <div className="text-[.7rem]" style={{ color: 'var(--sl-muted)' }}>The weekly rebuild blocks every game sim while it runs. Start it from Operations, not on a game day.</div>}<b>{jobName(j)}{j.game_id ? ` · ${str(j.game_id).split('_').slice(2).join(' @ ')}` : ''}</b> <span style={{ color: 'var(--sl-muted)' }}>{when(j.finished_at)}</span><div className="break-words">{str(j.error ?? j.message)}</div></div>
            {str(j.kind) !== 'weekly' && <button className="adm-btn sm" disabled={isBusy('retry')} onClick={() => run({ action: 'retry', job_id: num(j.id) ?? 0 }, 'Retry started')}><RotateCcw size={12} />Retry</button>}
            <button className="adm-btn sm" disabled={isBusy('dismiss')} onClick={() => dismissOne(num(j.id) ?? 0)}><X size={12} />Dismiss</button>
          </div>
        ))}
        {all.length > failed.length && <div className="text-[.72rem]" style={{ color: 'var(--sl-muted)' }} data-testid="text-more-failures">and {all.length - failed.length} more. Dismiss all clears every one of them.</div>}
      </div>
    </Panel>
  );
}

export function WeekPage() {
  const q = useAdminState();
  const { run, busy } = useRunCommand();
  const { download, busy: fileBusy } = useDownload();
  // Keep showing the last good data through a failed refresh; never blank the page.
  if (!q.data) {
    if (q.isLoading) return <Skel h={110} n={4} />;
    return <div className="adm-alert warn" data-testid="status-reconnecting">Reconnecting to the server. <button className="adm-btn sm ml-2" onClick={() => q.refetch()}>Try now</button><div className="text-[.72rem] mt-1">{errText(q.error)}</div></div>;
  }
  const st = q.data as unknown as Doc;
  const games = arr(st.games);
  const jobs = arr(st.jobs);
  const b = obj(st.bundle);
  const open = games.filter((g) => g.can_rerun === true);
  const errs = Array.isArray(b.errors) ? b.errors : [];
  const tdPricesUrl = `/api/admin/td-prices.png?season=${encodeURIComponent(fmt(st.selected_season ?? b.season))}&week=${encodeURIComponent(fmt(st.selected_week ?? b.week))}`;
  const rerunAll = async () => { for (const g of open) await run({ action: 'stage', game_id: str(g.game_id), stage: 'news', confirmed: true }, `Re-run queued for ${str(g.away_team)} @ ${str(g.home_team)}`); };
  return (
    <div className="flex flex-col gap-4">
      <PageHead kicker={`Season ${fmt(st.selected_season ?? b.season)} · Week ${fmt(st.selected_week ?? b.week)}`} title="This week"
        right={<>
          {q.isError && <Pill v="reconnecting" t="warn" testid="status-reconnecting" />}
          <button className="adm-btn" disabled={fileBusy === tdPricesUrl} onClick={() => download(tdPricesUrl, 'td_prices.png')} title="Download the TD price check image: the 40 likeliest anytime TD scorers of the next game day, model against the best price" data-testid="button-td-prices">{fileBusy === tdPricesUrl ? <RefreshCw size={13} className="animate-spin" /> : <Download size={13} />}TD price check</button>
          <button className="adm-btn" disabled={!!busy || !open.length} onClick={rerunAll} data-testid="button-rerun-all"><Play size={13} />Re-run all open games ({open.length})</button>
        </>} />
      <p className="text-[.8rem] -mt-2" style={{ color: 'var(--sl-muted)' }}>Sims run and publish on their own. Re-run now pulls fresh lines and props, sims with your saved inputs and updates the public picks, which always follow the model's side of the current line. Open a game to change inputs, check the sim or post.</p>
      {errs.length > 0 && <div className="adm-alert bad" data-testid="status-bundle-errors"><b>The model data has {errs.length} problem(s):</b> {errs.map((e) => fmt(e)).join('; ')}</div>}
      {arr(st.stale_overrides).map((r) => <div className="adm-alert warn" key={`${str(r.kind)}:${str(r.team)}:${str(r.player_name)}`} data-testid="stale-override">
        <b>{str(r.message)}</b>
        <div className="flex flex-wrap gap-2 mt-2">
          {r.kind === 'player' && !!r.new_team && <button className="adm-btn sm" onClick={() => run({ action: 'maintenance', confirmed: true, maintenance: { operation: 'resolve_stale_override', ...r, resolution: 'fix' } } as never, 'Override moved to current team')}>Move override to {str(r.new_team)}</button>}
          <button className="adm-btn sm" onClick={() => run({ action: 'maintenance', confirmed: true, maintenance: { operation: 'resolve_stale_override', ...r, resolution: 'clear' } } as never, 'Override cleared')}>Clear override</button>
        </div>
      </div>)}
      <StatusStrip st={st} />
      <Failures jobs={jobs} season={num(st.selected_season ?? b.season)} week={num(st.selected_week ?? b.week)} />
      {games.length ? <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3" data-testid="grid-games">{games.map((g) => <GameCard key={str(g.game_id)} g={g} />)}</div>
        : <Empty title="No games loaded for this week">The weekly data run loads the schedule. Check Automation above.</Empty>}
      <Fold id="all-jobs" title="Technical log" summary={`${jobs.length} runs this week`}>{() => <JobsList jobs={jobs} limit={30} testid="jobs-overview" />}</Fold>
    </div>
  );
}
