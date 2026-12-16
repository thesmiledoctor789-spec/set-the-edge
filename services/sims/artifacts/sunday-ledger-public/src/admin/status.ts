import { arr, isObj, jobActive, obj, str, type Doc } from './lib';

/** Plain-English vocabulary for the owner. No snake_case or job jargon leaves this file. */
export type GameStatus = 'Not published' | 'Running' | 'Published' | 'Live' | 'Final' | 'Failed';
export const STATUS_TONE: Record<GameStatus, string> = {
  'Not published': 'warn', Running: 'run', Published: 'ok', Live: 'warn', Final: 'lock', Failed: 'bad',
};
const KNOWN: GameStatus[] = ['Not published', 'Running', 'Published', 'Live', 'Final', 'Failed'];

/** Shared live/final score source (same as public game.status). */
export type ScoreStatus = { state: 'Scheduled' | 'Live' | 'Final'; home_score: number | null; away_score: number | null; provisional: boolean; discrepancy: boolean };
const nn = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export function scoreStatus(g: Doc): ScoreStatus | null {
  const s = g.score_status;
  if (!isObj(s)) return null;
  const state = s.state === 'Live' || s.state === 'Final' ? s.state : 'Scheduled';
  return { state, home_score: nn(s.home_score), away_score: nn(s.away_score), provisional: s.provisional === true, discrepancy: s.discrepancy === true };
}

export const isFinalGame = (g: Doc) => { const ss = scoreStatus(g); return ss ? ss.state === 'Final' : g.home_score !== null && g.home_score !== undefined && g.away_score !== null && g.away_score !== undefined; };

/** The server decides: score state first, then run state, then whether anything is public. */
export function gameStatus(g: Doc): GameStatus {
  const ss = scoreStatus(g);
  if (ss?.state === 'Final') return 'Final';
  if (ss?.state === 'Live') return 'Live';
  const hit = KNOWN.find((k) => k.toLowerCase() === str(g.display_status).toLowerCase());
  if (hit) return hit;
  return g.published_at ? 'Published' : 'Not published';
}

export const STAGE_NAME: Record<string, string> = { initial: 'First sim', final: 'Update run', news: 'Re-run', game_day: 'Game day' };

export const JOB_NAME: Record<string, string> = {
  market: 'Line refresh', props: 'Props pull', scores: 'Scores and grading', weekly: 'Weekly rebuild', injuries: 'Injury news',
  simulate: 'Game sim', simulate_week: 'Week sim', initial: 'First sim', final: 'Update run', news: 'Re-run',
  game_day: 'Game-day lines', kit: 'Kit', reload_bundle: 'Model reload', admin: 'Admin task', posted: 'Posted mark',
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
  if (/sim this game first/.test(raw)) return 'the kit needs this game to be simmed first.';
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
