import { useCallback, useEffect, useRef, useState } from "react";

const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 20_000;
const PENDING_MARKERS = new Set(["pending", "success"]);
const CANCELED_MARKERS = new Set(["canceled", "cancelled"]);

function readBillingMarker() {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("billing");
}

export function clearBillingMarker() {
  const params = new URLSearchParams(window.location.search);
  params.delete("billing");
  const query = params.toString();
  window.history.replaceState(
    {},
    document.title,
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
  );
}

interface BillingReturnState {
  identity: string;
  pending: boolean;
  timedOut: boolean;
  canceled: boolean;
}

export function useBillingReturn({
  identityKey,
  isSignedIn,
  hasPremiumAccess,
  refetch,
}: {
  identityKey: string | null | undefined;
  isSignedIn: boolean;
  hasPremiumAccess: boolean;
  refetch: () => unknown | Promise<unknown>;
}) {
  const scope = isSignedIn ? identityKey || "__signed-in__" : "__guest__";
  const initialMarker = readBillingMarker();
  const [state, setState] = useState<BillingReturnState>(() => ({
    identity: scope,
    pending: isSignedIn && PENDING_MARKERS.has(initialMarker ?? ""),
    timedOut: false,
    canceled: CANCELED_MARKERS.has(initialMarker ?? ""),
  }));
  const startedAt = useRef<number | null>(state.pending ? Date.now() : null);

  useEffect(() => {
    const marker = readBillingMarker();
    const pending = isSignedIn && PENDING_MARKERS.has(marker ?? "");
    setState({
      identity: scope,
      pending,
      timedOut: false,
      canceled: CANCELED_MARKERS.has(marker ?? ""),
    });
    startedAt.current = pending ? Date.now() : null;
    if (CANCELED_MARKERS.has(marker ?? "")) clearBillingMarker();
  }, [scope, isSignedIn]);

  const stateForIdentity = state.identity === scope ? state : {
    identity: scope,
    pending: false,
    timedOut: false,
    canceled: false,
  };

  useEffect(() => {
    if (!hasPremiumAccess || (!stateForIdentity.pending && !stateForIdentity.timedOut)) return;
    startedAt.current = null;
    setState((current) => current.identity === scope
      ? { ...current, pending: false, timedOut: false }
      : current);
    clearBillingMarker();
  }, [hasPremiumAccess, scope, stateForIdentity.pending, stateForIdentity.timedOut]);

  useEffect(() => {
    if (!stateForIdentity.pending || !isSignedIn || hasPremiumAccess) return;
    if (startedAt.current === null) startedAt.current = Date.now();

    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped) return;
      if (Date.now() - (startedAt.current ?? Date.now()) >= POLL_TIMEOUT_MS) {
        setState((current) => current.identity === scope
          ? { ...current, pending: false, timedOut: true }
          : current);
        return;
      }
      try {
        await refetch();
      } catch {
        // A later poll or the explicit recovery action can still succeed.
      }
      if (!stopped) timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    timer = setTimeout(poll, POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [hasPremiumAccess, isSignedIn, refetch, scope, stateForIdentity.pending]);

  const refreshStatus = useCallback(() => {
    if (!isSignedIn || hasPremiumAccess) return;
    startedAt.current = Date.now();
    setState((current) => current.identity === scope
      ? { ...current, pending: true, timedOut: false }
      : current);
    void refetch();
  }, [hasPremiumAccess, isSignedIn, refetch, scope]);

  return {
    pendingBilling: hasPremiumAccess ? false : stateForIdentity.pending,
    pollTimeout: hasPremiumAccess ? false : stateForIdentity.timedOut,
    checkoutCanceled: stateForIdentity.canceled,
    refreshStatus,
  };
}

export function hasNonTerminalSubscription(status: string | null | undefined) {
  return !!status && status !== "canceled" && status !== "incomplete_expired";
}