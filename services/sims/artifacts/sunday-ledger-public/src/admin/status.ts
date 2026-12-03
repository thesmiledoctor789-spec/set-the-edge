import { arr, isObj, jobActive, obj, str, type Doc } from './lib';

/** Plain-English vocabulary for the owner. No snake_case or job jargon leaves this file. */
export type GameStatus = 'Scheduled' | 'Running' | 'Needs your review' | 'Ready to publish' | 'Published' | 'Live' | 'Final' | 'Failed';
export const STATUS_TONE: Record<GameStatus, string> = {
  Scheduled: '', Running: 'run', 'Needs your review': 'warn', 'Ready to publish': 'ok', Published: 'lock', Live: 'warn', Final: 'lock', Failed: 'bad',
};
const KNOWN: GameStatus[] = ['Scheduled', 'Running', 'Needs your review', 'Ready to publish', 'Published', 'Live', 'Final', 'Failed'];
const ALIAS: Record<string, GameStatus> = { locked: 'Published', 'ready to lock': 'Ready to publish' };

/** Shared live/final score source (same as public game.status). */
export type ScoreStatus = { state: 'Scheduled' | 'Live' | 'Final'; home_score: number | null; away_score: number | null; provisional: boolean; discrepancy: boolean };
const nn = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export function scoreStatus(g: Doc): ScoreStatus | null {
  const s = g.score_status;
  if (!isObj(s)) return null;
  const state = s.state === 'Live' || s.state === 'Final' ? s.state : 'Scheduled';
  return { state, home_score: nn(s.home_score), away_score: nn(s.away_score), provisional: s.provisional === true, discrepancy: s.discrepancy === true };
}

export const stageStatus = (g: Doc, k: string) => { const v = obj(g.stages)[k]; return str(isObj(v) ? v.status : v).toLowerCase(); };
export const isFinalGame = (g: Doc) => { const ss = scoreStatus(g); return ss ? ss.state === 'Final' : g.home_score !== null && g.home_score !== undefined && g.away_score !== null && g.away_score !== undefined; };
export const reviewFlags = (g: Doc): string[] => (Array.isArray(g.review_flags) ? g.review_flags.map((x) => str(x)).filter(Boolean) : []);

/** Server display_status wins; otherwise derived from real stage/lock state. */
export function gameStatus(g: Doc): GameStatus {
  const ss = scoreStatus(g);
  if (ss?.state === 'Final') return 'Final';
  if (ss?.state === 'Live') return 'Live';
  const match = (v: string): GameStatus | undefined => ALIAS[v.toLowerCase()] ?? KNOWN.find((k) => k.toLowerCase() === v.toLowerCase());
  const ds = str(g.display_status);
  if (g.locked && !g.published_at && !['Final', 'Live'].includes(ds)) return 'Needs your review';
  if (!g.locked && g.publish_ready === true) return 'Ready to publish';
  // A Scheduled score/display status describes the clock, not the workflow; workflow wins.
  const wf = match(str(g.workflow_status));
  const dsHit = match(ds);
  if (wf && wf !== 'Scheduled' && (!dsHit || dsHit === 'Scheduled')) return wf;
  if (dsHit && dsHit !== 'Scheduled') return dsHit;
  if (wf) return wf;
  if (isFinalGame(g)) return 'Final';
  if (g.locked) return 'Published';
  const st = Object.values(obj(g.stages)).map((v) => str(isObj(v) ? v.status : v).toLowerCase());
  if (st.some((s) => ['queued', 'running', 'pending', 'started'].includes(s))) return 'Running';
  if (stageStatus(g, 'final') === 'failed') return 'Failed';
  if (stageStatus(g, 'final') === 'needs_review' || reviewFlags(g).length) return 'Needs your review';
  if (g.simmed_at && stageStatus(g, 'final') === 'done') return 'Ready to publish';
  return 'Scheduled';
}

/** A locked or final game shows every earlier stage as complete. */
export function stageWord(g: Doc, k: string): { t: string; tone: string } {
  if (g.locked || isFinalGame(g)) return { t: 'Done', tone: 'ok' };
  const s = stageStatus(g, k);
  if (s === 'done' || s === 'completed' || s === 'succeeded') return { t: 'Done', tone: 'ok' };
  if (s === 'needs_review') return { t: 'Needs your review', tone: 'warn' };
  if (['queued', 'running', 'pending', 'started'].includes(s)) return { t: 'Running', tone: 'run' };
  if (s === 'failed' || s === 'error') return { t: 'Failed', tone: 'bad' };
  if (s === 'dismissed') return { t: 'Dismissed', tone: '' };
  return { t: 'Scheduled', tone: '' };
}
export const STAGE_NAME: Record<string, string> = { initial: 'First sim', final: 'Sim day', news: 'News update', game_day: 'Game day' };

export const JOB_NAME: Record<string, string> = {
  market: 'Line update', props: 'Props pull', scores: 'Score pull', weekly: 'Weekly pull', injuries: 'Injury update',
  simulate: 'Game sim', simulate_week: 'Week sim', initial: 'First sim', final: 'Sim day run', news: 'News update',
  game_day: 'Game-day run', kit: 'Post kit', publish: 'Publish', reload_bundle: 'Model reload', admin: 'Admin task', lock: 'Publish pick (official)', posted: 'Posted mark',
};
/** Admin commands are queued as kind=admin with payload.admin_action. */
export const jobKind = (j: Doc) => { const k = str(j.kind); return k === 'admin' ? str(obj(j.payload).admin_action, 'admin') : k; };
export const jobName = (j: Doc) => JOB_NAME[jobKind(j)] ?? jobKind(j).replace(/_/g, ' ') ?? 'Task';

/** One plain line for why a job failed. Raw text stays in technical details. */
export function explainJob(j: Doc): string {
  const raw = `${str(j.error)} ${str(j.message)}`.toLowerCase();
  if (/exit(ed)?\s*(code)?\s*-?9|sigkill|killed|out of memory/.test(raw)) return 'stopped by the server (ran out of memory or time). Retry when nothing else is running.';
  if (/interrupt|worker (lost|restart|died)|heartbeat|abandon/.test(raw)) return 'the background worker restarted mid-run. Retry it.';
  if (/cooldown|too soon|rate.?limit|wait \d+/.test(raw)) return 'paid odds requests are spaced five minutes apart. It will run on the next try.';
  if (/no prop|no markets?/.test(raw)) return 'the book returned no prop markets for this game yet.';
  if (/final/.test(raw) && /kit|requires|missing|without/.test(raw)) return 'the post kit needs the Sim day run to finish first.';
  if (/qb|quarterback|unavailable/.test(raw)) return 'a starting quarterback is unavailable. Pick the starter on the game page, then rerun.';
  if (/credit|quota/.test(raw)) return 'not enough odds credits left for this request.';
  if (/timeout|timed out/.test(raw)) return 'a data source took too long to answer. Retry.';
  const first = (str(j.error) || str(j.message)).split('\n')[0].replace(/[a-z]+_[a-z_]+/g, (w) => w.replace(/_/g, ' ')).trim();
  return first ? first.slice(0, 140) : 'no reason was recorded. Open details for the log.';
}

export type FailGroup = { key: string; name: string; why: string; jobs: Doc[] };
export function groupFailures(jobs: Doc[]): FailGroup[] {
  const m = new Map<string, FailGroup>();
  for (const j of jobs) {
    if (j.kind === 'initial') continue;
    const s = str(j.status).toLowerCase();
    if (!['failed', 'error'].includes(s)) continue;
    const why = explainJob(j);
    const key = `${jobName(j)}|${why}`;
    const g = m.get(key) ?? { key, name: jobName(j), why, jobs: [] };
    g.jobs.push(j);
    m.set(key, g);
  }
  return [...m.values()];
}

export const matchup = (g: Doc) => `${str(g.away_team)} at ${str(g.home_team)}`;
export const anyActive = (jobs: unknown) => arr(jobs).some(jobActive);
