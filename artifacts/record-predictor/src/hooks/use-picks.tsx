import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo, ReactNode } from 'react';
import { PickMap, PlayoffPicks, computeSeeding, prunePlayoffPicks, computeRecords } from '@/lib/season';
import { AnalyticsEvents, track } from '@workspace/access';
import { useQuery } from '@tanstack/react-query';
import { applyFinalResults, fetchFinalResults, SEASON_YEAR, type FinalResults } from '@/lib/results';

interface PicksContextType {
  finalResults: FinalResults;
  resultsError: string | null;
  resultsLoading: boolean;
  picks: PickMap;
  playoffPicks: PlayoffPicks;
  setPick: (gameId: string, winnerAbbr: string) => void;
  setAllPicks: (next: PickMap) => void;
  setPlayoffPick: (matchupId: string, winnerAbbr: string) => void;
  resetAll: () => void;
}

const PicksContext = createContext<PicksContextType | null>(null);

const STORAGE_KEY = `draftiqu_season_picks_${SEASON_YEAR}`;
const PLAYOFF_STORAGE_KEY = `draftiqu_playoff_picks_${SEASON_YEAR}`;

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
  // The legacy unscoped keys belong to this shipped 2026 schedule only.
  const [picks, setPicks] = useState<PickMap>(() => safeLoad<PickMap>(STORAGE_KEY) ?? (SEASON_YEAR === 2026 ? safeLoad<PickMap>('draftiqu_season_picks') : null) ?? {});
  const [finalResults, setFinalResults] = useState<FinalResults>({});
  const resultsQuery = useQuery({
    queryKey: ['nfl-final-results', SEASON_YEAR],
    queryFn: () => fetchFinalResults(),
    staleTime: 30000,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (resultsQuery.data) setFinalResults(prev => ({ ...prev, ...resultsQuery.data.results }));
  }, [resultsQuery.data]);
  const effectivePicks = useMemo(() => applyFinalResults(picks, finalResults), [picks, finalResults]);
  useEffect(() => {
    setPlayoffPicks(prev => pruneAgainst(applyFinalResults(picks, finalResults), prev));
  }, [picks, finalResults]);

  // Normalize persisted playoff picks against current seeding on hydration,
  // so stale picks from an earlier session never survive.
  const [playoffPicks, setPlayoffPicks] = useState<PlayoffPicks>(() => {
    const saved = safeLoad<PlayoffPicks>(PLAYOFF_STORAGE_KEY) ?? (SEASON_YEAR === 2026 ? safeLoad<PlayoffPicks>('draftiqu_playoff_picks') : null) ?? {};
    const initialPicks = picks;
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
    if (finalResults[gameId]) return;
    reportUsedOnce();
    setPicks((prev) => {
      const next = applyFinalResults({ ...prev, [gameId]: winnerAbbr }, finalResults);
      setPlayoffPicks((prevPlayoffs) => pruneAgainst(next, prevPlayoffs));
      return next;
    });
  }, [reportUsedOnce, finalResults]);

  const setAllPicks = useCallback((next: PickMap) => {
    next = applyFinalResults(next, finalResults);
    reportUsedOnce();
    setPicks(() => {
      setPlayoffPicks((prevPlayoffs) => pruneAgainst(next, prevPlayoffs));
      return next;
    });
  }, [reportUsedOnce, finalResults]);

  const setPlayoffPick = useCallback((matchupId: string, winnerAbbr: string) => {
    reportUsedOnce();
    // Apply the pick, then re-validate the whole bracket so any downstream
    // picks invalidated by this change (e.g. changing a Wild Card winner
    // after picking the Divisional round) are dropped.
    setPicks((currentPicks) => {
      setPlayoffPicks((prev) => pruneAgainst(applyFinalResults(currentPicks, finalResults), { ...prev, [matchupId]: winnerAbbr }));
      return currentPicks;
    });
  }, [reportUsedOnce, finalResults]);

  const resetAll = useCallback(() => {
    setPicks({});
    setPlayoffPicks({});
  }, []);

  return (
    <PicksContext.Provider value={{ picks: effectivePicks, finalResults, resultsLoading: resultsQuery.isPending, resultsError: resultsQuery.data?.error ?? (resultsQuery.isError ? 'Completed game results unavailable; retrying automatically.' : null), playoffPicks, setPick, setAllPicks, setPlayoffPick, resetAll }}>
      {children}
    </PicksContext.Provider>
  );
}

export function usePicks() {
  const ctx = useContext(PicksContext);
  if (!ctx) throw new Error('usePicks must be used within a PicksProvider');
  return ctx;
}
