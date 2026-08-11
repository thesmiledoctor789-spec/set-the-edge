import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from "react";
import type { DraftStateRequest, DraftPick, DraftPickPosition } from "@workspace/api-client-react/schemas";
import { upsertDraftHistory, deleteDraftFromHistory } from "@/lib/draftHistory";
import { AnalyticsEvents, track } from "@workspace/access";

const TOTAL_ROUNDS = 18;
const TOTAL_TEAMS = 12;

function parsePickerName(raw: string): string {
  const idx = raw.indexOf(" - ");
  return idx !== -1 ? raw.slice(idx + 3) : raw;
}

function computeDraftLabel(picks: DraftPick[]): string {
  const named = picks.filter(p => {
    if (!p.playerName) return false;
    const name = parsePickerName(p.playerName);
    return !!name && !/^(QB|RB|WR|TE)\d*$/.test(name.trim());
  });
  const names = named.slice(0, 2).map(p => {
    const full = parsePickerName(p.playerName!).trim();
    const parts = full.split(/\s+/);
    return parts[parts.length - 1];
  });
  return names.join(", ");
}

export type AdvisorMode = "auto" | "manual";
export type QBPlan = "1QB" | "2QB" | "early" | "balanced" | "late" | "punt" | "open";
export type RBPlan = "zero" | "hero" | "balanced" | "anchor" | "open";
export type WRPlan = "heavy" | "balanced" | "robust" | "open";
export type TEPlan = "elite" | "balanced" | "late" | "punt" | "open";
export type ManualConstraints = {
  positionFloors?:   Partial<Record<"QB"|"RB"|"WR"|"TE", number>>;
  positionCeilings?: Partial<Record<"QB"|"RB"|"WR"|"TE", number>>;
  qbPlan?: QBPlan;
  rbPlan?: RBPlan;
  wrPlan?: WRPlan;
  tePlan?: TEPlan;
  qb2ByRound?: number;
  te1ByRound?: number;
};

interface DraftContextType {
  state: DraftStateRequest;
  isStarted: boolean;
  draftId: string;
  startDraft: (draftPosition?: number) => void;
  addPick: (position: DraftPickPosition, playerName?: string) => void;
  undoLastPick: () => void;
  resetDraft: () => void;
  discardDraft: () => void;
  goHome: () => void;
  resumeDraft: (id: string) => void;
  // Advisor state (per-session)
  advisorMode: AdvisorMode;
  setAdvisorMode: (m: AdvisorMode) => void;
  targetBuild: string | null;
  setTargetBuild: (b: string | null) => void;
  manualConstraints: ManualConstraints | null;
  setManualConstraints: (c: ManualConstraints | null) => void;
}

const defaultState: DraftStateRequest = {
  picks: [],
  currentRound: 1,
  draftPosition: 1,
  totalTeams: TOTAL_TEAMS,
  totalRounds: TOTAL_ROUNDS,
};

const DraftContext = createContext<DraftContextType | undefined>(undefined);

interface DraftProviderProps {
  children: ReactNode;
  draftId: string;
  onNewDraft: () => void;
  onResumeDraft: (id: string) => void;
}

function storageKey(id: string) {
  return `draft-${id}`;
}

export function DraftProvider({ children, draftId, onNewDraft, onResumeDraft }: DraftProviderProps) {
  const [state, setState] = useState<DraftStateRequest>(() => {
    try {
      const saved = localStorage.getItem(storageKey(draftId));
      return saved ? JSON.parse(saved) : defaultState;
    } catch {
      return defaultState;
    }
  });

  const [isStarted, setIsStarted] = useState<boolean>(() => {
    return !!localStorage.getItem(storageKey(draftId));
  });

  const [advisorMode, setAdvisorMode] = useState<AdvisorMode>("auto");
  const [targetBuild, setTargetBuild] = useState<string | null>(null);
  const [manualConstraints, setManualConstraints] = useState<ManualConstraints | null>(null);

  const startedAtRef = useRef<string>(new Date().toISOString());

  useEffect(() => {
    if (!isStarted) return;
    localStorage.setItem(storageKey(draftId), JSON.stringify(state));
    upsertDraftHistory({
      id: draftId,
      startedAt: startedAtRef.current,
      lastUpdatedAt: new Date().toISOString(),
      teams: state.totalTeams,
      picksCount: state.picks.length,
      label: computeDraftLabel(state.picks),
    });
  }, [state, isStarted, draftId]);

  const startDraft = (draftPosition = 1) => {
    startedAtRef.current = new Date().toISOString();
    const fresh: DraftStateRequest = {
      picks: [],
      currentRound: 1,
      draftPosition,
      totalTeams: TOTAL_TEAMS,
      totalRounds: TOTAL_ROUNDS,
    };
    localStorage.setItem(storageKey(draftId), JSON.stringify(fresh));
    setState(fresh);
    setIsStarted(true);
    track(AnalyticsEvents.guestDraftStarted, { tool: "best-ball" });
  };

  const addPick = (position: DraftPickPosition, playerName?: string) => {
    setState(prev => {
      const posCount = prev.picks.filter(p => p.position === position).length + 1;
      const ordinalLabel = `${position}${posCount}`;
      const displayName = playerName ? `${ordinalLabel} - ${playerName}` : ordinalLabel;

      const newPick: DraftPick = {
        round: prev.currentRound,
        pick: prev.currentRound,
        position,
        playerName: displayName,
      };

      const newPicks = [...prev.picks, newPick];

      return {
        ...prev,
        picks: newPicks,
        currentRound: Math.min(newPicks.length + 1, prev.totalRounds),
      };
    });
  };

  const undoLastPick = () => {
    setState(prev => {
      if (prev.picks.length === 0) return prev;
      const newPicks = prev.picks.slice(0, -1);
      return {
        ...prev,
        picks: newPicks,
        currentRound: newPicks.length + 1,
      };
    });
  };

  const resetDraft = () => {
    setState(defaultState);
    setIsStarted(false);
    onNewDraft();
  };

  const discardDraft = () => {
    localStorage.removeItem(storageKey(draftId));
    deleteDraftFromHistory(draftId);
    setState(defaultState);
    setIsStarted(false);
    onNewDraft();
  };

  // Save current draft in place and open a fresh session (shows setup screen).
  const goHome = () => {
    onNewDraft();
  };

  return (
    <DraftContext.Provider value={{
      state, isStarted, draftId, startDraft, addPick, undoLastPick, resetDraft, discardDraft, goHome, resumeDraft: onResumeDraft,
      advisorMode, setAdvisorMode,
      targetBuild, setTargetBuild,
      manualConstraints, setManualConstraints,
    }}>
      {children}
    </DraftContext.Provider>
  );
}

export function useDraft() {
  const context = useContext(DraftContext);
  if (!context) throw new Error("useDraft must be used within DraftProvider");
  return context;
}
