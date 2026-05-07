import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from "react";
import type { DraftStateRequest, DraftPick, DraftPickPosition } from "@workspace/api-client-react/schemas";
import { upsertDraftHistory, deleteDraftFromHistory } from "@/lib/draftHistory";

const TOTAL_ROUNDS = 18;
const DRAFT_POSITION = 1;
const TOTAL_TEAMS = 12;

interface DraftContextType {
  state: DraftStateRequest;
  isStarted: boolean;
  draftId: string;
  startDraft: () => void;
  addPick: (position: DraftPickPosition, playerName?: string) => void;
  undoLastPick: () => void;
  resetDraft: () => void;
  resumeDraft: (id: string) => void;
}

const defaultState: DraftStateRequest = {
  picks: [],
  currentRound: 1,
  draftPosition: DRAFT_POSITION,
  totalTeams: 12,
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
    });
  }, [state, isStarted, draftId]);

  const startDraft = () => {
    startedAtRef.current = new Date().toISOString();
    const fresh: DraftStateRequest = {
      picks: [],
      currentRound: 1,
      draftPosition: DRAFT_POSITION,
      totalTeams: TOTAL_TEAMS,
      totalRounds: TOTAL_ROUNDS,
    };
    localStorage.setItem(storageKey(draftId), JSON.stringify(fresh));
    setState(fresh);
    setIsStarted(true);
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
    // Leave the old draft's localStorage + history intact so it appears in Past Drafts.
    // The new draft gets a fresh UUID via onNewDraft → DraftProvider remounts.
    setState(defaultState);
    setIsStarted(false);
    onNewDraft();
  };

  return (
    <DraftContext.Provider value={{ state, isStarted, draftId, startDraft, addPick, undoLastPick, resetDraft, resumeDraft: onResumeDraft }}>
      {children}
    </DraftContext.Provider>
  );
}

export function useDraft() {
  const context = useContext(DraftContext);
  if (!context) throw new Error("useDraft must be used within DraftProvider");
  return context;
}
