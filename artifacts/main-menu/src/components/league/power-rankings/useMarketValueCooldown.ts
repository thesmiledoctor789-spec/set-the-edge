import { useEffect, useRef, useState } from "react";
import { MarketValueAttempt } from "@workspace/api-client-react";

type CooldownOptions = {
  /**
   * Unsupported Stats Guy contexts still have a persisted diagnostic run,
   * but no provider request was made for that run.  Callers can therefore
   * explicitly keep that diagnostic from consuming the provider interval.
   */
  providerRequestMade?: boolean;
};

function retryAfterFromError(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const value = (error as {
    data?: { details?: { retryAfterSeconds?: unknown } };
  }).data?.details?.retryAfterSeconds;
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.ceil(value)
    : null;
}

function errorEventKey(error: unknown, retryAfterSeconds: number | null): string | null {
  if (retryAfterSeconds === null) return null;
  if (!error || typeof error !== "object") return null;
  const typed = error as { status?: unknown; data?: { error?: unknown } };
  return `${String(typed.status ?? "")}:${String(typed.data?.error ?? "")}:${retryAfterSeconds}`;
}

function attemptKey(attempt: MarketValueAttempt | null | undefined): string | null {
  if (!attempt?.id || !attempt.startedAt) return null;
  return [
    attempt.id,
    new Date(attempt.startedAt).getTime(),
    attempt.retryAfterSeconds ?? "",
  ].join(":");
}

/**
 * Keep one absolute deadline for each error event and one provider deadline
 * for each actual provider attempt.  In particular, a fresh query object for
 * the same attempt must not move an already-established error deadline.
 */
export function useMarketValueCooldown(
  latestAttempt: MarketValueAttempt | null | undefined,
  apiError: unknown,
  identityKey: string,
  options: CooldownOptions = {},
) {
  const [secondsLeft, setSecondsLeft] = useState(0);
  const deadlineRef = useRef<number>(0);
  const errorEventKeyRef = useRef<string | null>(null);
  const providerAttemptKeyRef = useRef<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(false);
  const identityRef = useRef(identityKey);
  const previousIdentityRef = useRef(identityKey);
  const identityChanged = previousIdentityRef.current !== identityKey;
  previousIdentityRef.current = identityKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    identityRef.current = identityKey;
    deadlineRef.current = 0;
    errorEventKeyRef.current = null;
    providerAttemptKeyRef.current = null;
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (mountedRef.current) setSecondsLeft(0);
  }, [identityKey]);

  useEffect(() => {
    if (!mountedRef.current || identityRef.current !== identityKey) return;

    const now = Date.now();
    // A component may reset its mutation error in a later effect.  Do not
    // briefly carry that previous identity's error into this identity during
    // the render in between.
    const currentIdentityError = identityChanged ? null : apiError;
    const retryAfterSeconds = retryAfterFromError(currentIdentityError);
    const nextErrorKey = errorEventKey(currentIdentityError, retryAfterSeconds);

    // The same server error can be represented by a new object after a
    // render/query update.  Only the first object for that error event gets a
    // deadline, so a changed attempt cannot extend a 429 indefinitely.
    if (nextErrorKey !== null && nextErrorKey !== errorEventKeyRef.current) {
      errorEventKeyRef.current = nextErrorKey;
      deadlineRef.current = Math.max(
        deadlineRef.current,
        now + retryAfterSeconds! * 1000,
      );
    } else if (nextErrorKey === null) {
      errorEventKeyRef.current = null;
    }

    if (options.providerRequestMade !== false) {
      const nextAttemptKey = attemptKey(latestAttempt);
      if (
        nextAttemptKey !== null &&
        nextAttemptKey !== providerAttemptKeyRef.current
      ) {
        providerAttemptKeyRef.current = nextAttemptKey;
        const startedAt = new Date(latestAttempt!.startedAt).getTime();
        const retryAfter = latestAttempt!.retryAfterSeconds;
        if (
          Number.isFinite(startedAt) &&
          typeof retryAfter === "number" &&
          Number.isFinite(retryAfter) &&
          retryAfter > 0
        ) {
          // The server owns the effective provider cooldown. Do not invent a
          // client-side baseline when an attempt has no retry hint.
          deadlineRef.current = Math.max(
            deadlineRef.current,
            startedAt + retryAfter * 1000,
          );
        }
      }
    } else {
      providerAttemptKeyRef.current = null;
    }

    const update = () => {
      if (
        !mountedRef.current ||
        identityRef.current !== identityKey
      ) {
        return;
      }
      const remaining = Math.ceil((deadlineRef.current - Date.now()) / 1000);
      setSecondsLeft(remaining > 0 ? remaining : 0);
      if (remaining <= 0 && intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };

    update();
    if (deadlineRef.current > now && intervalRef.current === null) {
      intervalRef.current = setInterval(update, 1000);
    }

    return () => {
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [apiError, identityKey, latestAttempt, options.providerRequestMade]);

  return secondsLeft;
}