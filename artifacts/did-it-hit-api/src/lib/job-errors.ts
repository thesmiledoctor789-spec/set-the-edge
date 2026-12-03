export interface JobFailure {
  message: string;
  stack: string;
  step: string;
  pick_id: number | null;
  player: string | null;
}

export function jobFailure(error: unknown, step: string, pick?: { id: number; player_name?: string | null }): JobFailure {
  const message = error instanceof Error ? error.message || error.name
    : typeof error === "string" ? error
    : error == null ? `Thrown ${String(error)} (not an Error)` : JSON.stringify(error);
  return {
    message, stack: error instanceof Error && error.stack ? error.stack : new Error(message).stack!,
    step, pick_id: pick?.id ?? null, player: pick?.player_name ?? null,
  };
}

export function failureText(failure: JobFailure): string {
  return `${failure.step}${failure.pick_id == null ? "" : ` · Pick ${failure.pick_id}${failure.player ? ` (${failure.player})` : ""}`}: ${failure.message}\n${failure.stack}`;
}

export const JOB_TIMEOUT_MS = 15 * 60_000;

export function runAnchor(lastRun: Date, now = new Date()) {
  return new Date(Math.max(+lastRun, +now));
}
