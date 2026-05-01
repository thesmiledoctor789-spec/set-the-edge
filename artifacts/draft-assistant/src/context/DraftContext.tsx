import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import type { DraftStateRequest, DraftPick, DraftPickPosition } from "@workspace/api-client-react/schemas";

interface DraftContextType {
  state: DraftStateRequest;
  isStarted: boolean;
  draftId: string;
  startDraft: (position: number, teams: number, rounds: number) => void;
  addPick: (position: DraftPickPosition, playerName?: string) => void;
  undoLastPick: () => void;
  resetDraft: () => void;
}

const defaultState: DraftStateRequest = {
  picks: [],
  currentRound: 1,
  draftPosition: 1,
  totalTeams: 12,
  totalRounds: 18,
};

const DraftContext = createContext<DraftContextType | undefined>(undefined);

interface DraftProviderProps {
  children: ReactNode;
  draftId: string;
  onNewDraft: () => void;
}

function storageKey(id: string) {
  return `draft-${id}`;
}

export function DraftProvider({ children, draftId, onNewDraft }: DraftProviderProps) {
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

  useEffect(() => {
    if (isStarted) {
      localStorage.setItem(storageKey(draftId), JSON.stringify(state));
    } else {
      localStorage.removeItem(storageKey(draftId));
    }
  }, [state, isStarted, draftId]);

  const startDraft = (position: number, teams: number, rounds: number) => {
    setState({
      picks: [],
      currentRound: 1,
      draftPosition: position,
      totalTeams: teams,
      totalRounds: rounds,
    });
    setIsStarted(true);
  };

  const addPick = (position: DraftPickPosition, playerName?: string) => {
    setState(prev => {
      const isEvenRound = prev.currentRound % 2 === 0;
      const pickNum = isEvenRound
        ? (prev.totalTeams - prev.draftPosition + 1)
        : prev.draftPosition;

      const posCount = prev.picks.filter(p => p.position === position).length + 1;
      const ordinalLabel = `${position}${posCount}`;
      const displayName = playerName
        ? `${ordinalLabel} - ${playerName}`
        : ordinalLabel;

      const newPick: DraftPick = {
        round: prev.currentRound,
        pick: pickNum,
        position,
        playerName: displayName,
      };

      const newPicks = [...prev.picks, newPick];
      const nextRound = newPicks.length + 1;

      return {
        ...prev,
        picks: newPicks,
        currentRound: Math.min(nextRound, prev.totalRounds),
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
    localStorage.removeItem(storageKey(draftId));
    setState(defaultState);
    setIsStarted(false);
    onNewDraft();
  };

  return (
    <DraftContext.Provider value={{ state, isStarted, draftId, startDraft, addPick, undoLastPick, resetDraft }}>
      {children}
    </DraftContext.Provider>
  );
}

export function useDraft() {
  const context = useContext(DraftContext);
  if (!context) throw new Error("useDraft must be used within DraftProvider");
  return context;
}
