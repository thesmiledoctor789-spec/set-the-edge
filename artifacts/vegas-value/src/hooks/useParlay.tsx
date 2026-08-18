// Parlay slip state, lifted above the weekly view via React context so it
// PERSISTS across game expand/collapse, filter changes, discrepancy panel
// interactions and board rerenders. In-memory only (no localStorage) — the slip
// is a working set, not a saved bet. Duplicate legs are prevented by leg
// identity; adding the exact same leg again toggles it off (remove).
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  identityOf,
  type ParlayLeg,
  type ParlayLegInput,
  type PropSnapshotMap,
} from "@/lib/weekly/parlay/parlayModels";
import type { EventProps } from "@/lib/weekly/weeklyModels";

export interface ParlayContextValue {
  legs: ParlayLeg[];
  /** Toggle a leg: add if absent, remove if the exact identity is present. */
  toggleLeg: (input: ParlayLegInput) => void;
  addLeg: (input: ParlayLegInput) => void;
  removeLeg: (id: string) => void;
  clear: () => void;
  /** True when a leg with this exact identity is in the slip. */
  has: (input: {
    eventId: string;
    marketKey: string;
    selection: string;
    providerPlayerId: string | null;
    line: number | null;
    book: string;
    isPlayerProp?: boolean;
    playerName?: string | null;
  }) => boolean;
  /**
   * Already-fetched per-event prop payloads, retained so the slip can re-verify
   * prop legs (line change / removed / stale) WITHOUT any new fetch.
   */
  propSnapshots: PropSnapshotMap;
  /** Record the props payload captured when a game's props were fetched. */
  recordPropSnapshot: (props: EventProps) => void;
}

const ParlayContext = createContext<ParlayContextValue | null>(null);

export function ParlayProvider({ children }: { children: ReactNode }) {
  const [legs, setLegs] = useState<ParlayLeg[]>([]);
  const [propSnapshots, setPropSnapshots] = useState<PropSnapshotMap>({});

  const recordPropSnapshot = useCallback((props: EventProps) => {
    if (!props?.eventId) return;
    setPropSnapshots((cur) => {
      const prev = cur[props.eventId];
      // Only replace when the payload actually changed (avoid render churn).
      if (prev === props) return cur;
      return { ...cur, [props.eventId]: props };
    });
  }, []);

  const addLeg = useCallback((input: ParlayLegInput) => {
    const id = identityOf(input);
    setLegs((cur) =>
      cur.some((l) => l.id === id) ? cur : [...cur, { ...input, id }],
    );
  }, []);

  const removeLeg = useCallback((id: string) => {
    setLegs((cur) => cur.filter((l) => l.id !== id));
  }, []);

  const toggleLeg = useCallback((input: ParlayLegInput) => {
    const id = identityOf(input);
    setLegs((cur) =>
      cur.some((l) => l.id === id)
        ? cur.filter((l) => l.id !== id)
        : [...cur, { ...input, id }],
    );
  }, []);

  const clear = useCallback(() => setLegs([]), []);

  const has = useCallback(
    (input: {
      eventId: string;
      marketKey: string;
      selection: string;
      providerPlayerId: string | null;
      line: number | null;
      book: string;
      isPlayerProp?: boolean;
      playerName?: string | null;
    }) => {
      const id = identityOf(input);
      return legs.some((l) => l.id === id);
    },
    [legs],
  );

  const value = useMemo<ParlayContextValue>(
    () => ({
      legs,
      toggleLeg,
      addLeg,
      removeLeg,
      clear,
      has,
      propSnapshots,
      recordPropSnapshot,
    }),
    [legs, toggleLeg, addLeg, removeLeg, clear, has, propSnapshots, recordPropSnapshot],
  );

  return (
    <ParlayContext.Provider value={value}>{children}</ParlayContext.Provider>
  );
}

export function useParlay(): ParlayContextValue {
  const ctx = useContext(ParlayContext);
  if (!ctx) {
    throw new Error("useParlay must be used within a ParlayProvider");
  }
  return ctx;
}

/**
 * A no-op fallback used by add-to-parlay affordances that may render inside an
 * isolation test (or any subtree) WITHOUT a ParlayProvider. In the real app the
 * whole weekly view is wrapped in a provider, so this fallback is never hit at
 * runtime — it simply keeps a standalone-rendered button/card from crashing.
 */
const NOOP_PARLAY: ParlayContextValue = {
  legs: [],
  toggleLeg: () => {},
  addLeg: () => {},
  removeLeg: () => {},
  clear: () => {},
  has: () => false,
  propSnapshots: {},
  recordPropSnapshot: () => {},
};

/** Context-optional variant: returns the provider value or a safe no-op. */
export function useParlayOptional(): ParlayContextValue {
  return useContext(ParlayContext) ?? NOOP_PARLAY;
}
