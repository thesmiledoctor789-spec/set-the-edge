import { useCallback, useRef, useState, type ReactElement } from "react";
import { useAuth } from "@clerk/react";
import { SignupPromptModal } from "./SignupPromptModal";

const DISMISS_KEY_PREFIX = "draftiqu.gate.dismissed.v1:";

function wasDismissed(reason: string): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY_PREFIX + reason) === "1";
  } catch {
    return false;
  }
}

function markDismissed(reason: string): void {
  try {
    sessionStorage.setItem(DISMISS_KEY_PREFIX + reason, "1");
  } catch {
    /* ignore */
  }
}

export interface AccountGate {
  isSignedIn: boolean;
  /**
   * Soft-gate an action. If the visitor is signed in, `onContinueAsGuest` is a
   * no-op and callers proceed. If they're a guest, a {@link SignupPromptModal}
   * opens (unless already dismissed this session for the same reason) and
   * `onContinueAsGuest` runs when they dismiss it / continue as guest.
   *
   * Returns `true` if the caller may proceed immediately (already signed in).
   */
  requireAccount: (reason: string, onContinueAsGuest?: () => void) => boolean;
  /** Render this once in the component tree to surface the gate modal. */
  gateModal: ReactElement | null;
}

/**
 * Soft authentication gate. Opens a {@link SignupPromptModal} instead of
 * redirecting. Respects a per-session, per-reason dismissal: once a visitor
 * dismisses a given gate reason, it won't auto-reopen for that reason during
 * the session (an explicit call after user intent still reopens it).
 */
export function useAccountGate(): AccountGate {
  const { isSignedIn } = useAuth();
  const [state, setState] = useState<{ open: boolean; reason: string }>({
    open: false,
    reason: "",
  });
  const continueAsGuestRef = useRef<(() => void) | undefined>(undefined);

  const requireAccount = useCallback(
    (reason: string, onContinueAsGuest?: () => void): boolean => {
      if (isSignedIn) return true;

      // Already dismissed this reason this session: let them proceed as guest
      // without nagging again.
      if (wasDismissed(reason)) {
        onContinueAsGuest?.();
        return false;
      }

      continueAsGuestRef.current = onContinueAsGuest;
      setState({ open: true, reason });
      return false;
    },
    [isSignedIn],
  );

  const onClose = useCallback(() => {
    markDismissed(state.reason);
    setState((s) => ({ ...s, open: false }));
    const cb = continueAsGuestRef.current;
    continueAsGuestRef.current = undefined;
    cb?.();
  }, [state.reason]);

  const gateModal = state.open ? (
    <SignupPromptModal open={state.open} onClose={onClose} reason={state.reason} />
  ) : null;

  return { isSignedIn: !!isSignedIn, requireAccount, gateModal };
}
