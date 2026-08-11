import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { PickMap, PlayoffPicks, computeSeeding, prunePlayoffPicks, computeRecords } from '@/lib/season';
import { AnalyticsEvents, track } from '@workspace/access';

interface PicksContextType {
  picks: PickMap;
  playoffPicks: PlayoffPicks;
  setPick: (gameId: string, winnerAbbr: string) => void;
  setAllPicks: (next: PickMap) => void;
  setPlayoffPick: (matchupId: string, winnerAbbr: string) => void;
  resetAll: () => void;
}

const PicksContext = createContext<PicksContextType | null>(null);

const STORAGE_KEY = 'draftiqu_season_picks';
const PLAYOFF_STORAGE_KEY = 'draftiqu_playoff_picks';

function pruneAgainst(picks: PickMap, playoffPicks: PlayoffPicks): PlayoffPicks {
  const records = computeRecords(picks);
  const seeding = computeSeeding(picks, records);
  return prunePlayoffPicks(seeding, playoffPicks);
}

function safeLoad<T>(key: string): T | null {
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : null;
  } catch {
    return null;
  }
}

function safeSave(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable (quota/private mode) — picks still work in-memory.
  }
}

export function PicksProvider({ children }: { children: ReactNode }) {
  const [picks, setPicks] = useState<PickMap>(() => safeLoad<PickMap>(STORAGE_KEY) ?? {});

  // Normalize persisted playoff picks against current seeding on hydration,
  // so stale picks from an earlier session never survive.
  const [playoffPicks, setPlayoffPicks] = useState<PlayoffPicks>(() => {
    const saved = safeLoad<PlayoffPicks>(PLAYOFF_STORAGE_KEY) ?? {};
    const initialPicks = safeLoad<PickMap>(STORAGE_KEY) ?? {};
    return pruneAgainst(initialPicks, saved);
  });

  useEffect(() => {
    safeSave(STORAGE_KEY, picks);
  }, [picks]);

  useEffect(() => {
    safeSave(PLAYOFF_STORAGE_KEY, playoffPicks);
  }, [playoffPicks]);

  // Fire season_predictor_used once, on the first meaningful pick interaction.
  const usedFiredRef = useRef(false);
  const reportUsedOnce = useCallback(() => {
    if (usedFiredRef.current) return;
    usedFiredRef.current = true;
    track(AnalyticsEvents.seasonPredictorUsed, { tool: 'season-predictor' });
  }, []);

  const setPick = useCallback((gameId: string, winnerAbbr: string) => {
    reportUsedOnce();
    setPicks((prev) => {
      const next = { ...prev, [gameId]: winnerAbbr };
      setPlayoffPicks((prevPlayoffs) => pruneAgainst(next, prevPlayoffs));
      return next;
    });
  }, [reportUsedOnce]);

  const setAllPicks = useCallback((next: PickMap) => {
    reportUsedOnce();
    setPicks(() => {
      setPlayoffPicks((prevPlayoffs) => pruneAgainst(next, prevPlayoffs));
      return next;
    });
  }, [reportUsedOnce]);

  const setPlayoffPick = useCallback((matchupId: string, winnerAbbr: string) => {
    reportUsedOnce();
    // Apply the pick, then re-validate the whole bracket so any downstream
    // picks invalidated by this change (e.g. changing a Wild Card winner
    // after picking the Divisional round) are dropped.
    setPicks((currentPicks) => {
      setPlayoffPicks((prev) => pruneAgainst(currentPicks, { ...prev, [matchupId]: winnerAbbr }));
      return currentPicks;
    });
  }, [reportUsedOnce]);

  const resetAll = useCallback(() => {
    setPicks({});
    setPlayoffPicks({});
  }, []);

  return (
    <PicksContext.Provider value={{ picks, playoffPicks, setPick, setAllPicks, setPlayoffPick, resetAll }}>
      {children}
    </PicksContext.Provider>
  );
}

export function usePicks() {
  const ctx = useContext(PicksContext);
  if (!ctx) throw new Error('usePicks must be used within a PicksProvider');
  return ctx;
}
