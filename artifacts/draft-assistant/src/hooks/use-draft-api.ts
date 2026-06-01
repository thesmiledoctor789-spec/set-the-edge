import { useQuery } from "@tanstack/react-query";
import { 
  calculateAdvanceRates, 
  getPositionOptions, 
  getDraftPreview,
} from "@workspace/api-client-react";
import type { DraftStateRequest, DraftPreviewRequestNextPosition } from "@workspace/api-client-react/schemas";
import { useDraft } from "../context/DraftContext";

// We wrap the POST API calls in useQuery to make them reactive to DraftState changes.
// The generated Orval hooks default to useMutation for POSTs, but for an analytical tool
// where state dictates output, reactive queries are much better.

export function useReactiveAdvanceRates() {
  const { state, isStarted } = useDraft();
  
  return useQuery({
    queryKey: ['advance-rates', state.picks.length, state],
    queryFn: () => calculateAdvanceRates(state),
    enabled: isStarted,
    staleTime: Infinity, // Data is deterministic based on payload
  });
}

export function useReactivePositionOptions() {
  const { state, isStarted } = useDraft();
  
  return useQuery({
    queryKey: ['position-options', state.picks.length, state],
    queryFn: () => getPositionOptions(state),
    enabled: isStarted,
    staleTime: Infinity,
  });
}

export function useReactiveDraftPreview(nextPosition: DraftPreviewRequestNextPosition | null) {
  const { state, isStarted } = useDraft();
  
  return useQuery({
    queryKey: ['draft-preview', state.picks.length, nextPosition, state],
    queryFn: () => {
      if (!nextPosition) throw new Error("Next position required");
      return getDraftPreview({
        ...state,
        nextPosition
      });
    },
    enabled: isStarted && nextPosition !== null,
    staleTime: Infinity,
  });
}

// ─── Filter Engine Hooks ───────────────────────────────────────────────────────
// These hooks send the actual picks (with round numbers) to the filter-engine
// endpoints which query historical BBM data directly, rather than using the
// pre-computed composition lookup table.

type FilterPick = { position: string; round: number };

function picksForFilter(state: DraftStateRequest): FilterPick[] {
  return (state.picks ?? []).map(p => ({
    position: p.position as string,
    round: p.round,
  }));
}

export type FilterAdvanceRateResponse = {
  predictedAdvanceRate: number;
  advanceRate: number;
  populationSize: number;
  advancingCount: number;
  totalTeams: number;
  seasonsUsed: string[];
  lowSample: boolean;
  filterDataAvailable: boolean;
  conditionsApplied: number;
  baseline: number;
};

export type FilterPositionOption = {
  position: string;
  advanceRateIfTaken: number;
  delta: number;
  label: string;
  reason: string;
  populationSize: number;
  roundSpecific: boolean;
};

export type FilterPositionOptionsResponse = {
  options: FilterPositionOption[];
  currentAdvanceRate: number;
  populationSize: number;
  totalTeams: number;
  seasonsUsed: string[];
  lowSample: boolean;
  filterDataAvailable: boolean;
  baseline: number;
};

export type FilterTopBuildsResponse = {
  topCompositions: Array<{
    QB: number; RB: number; WR: number; TE: number;
    build: string;
    advanceRate: number;
    teams: number;
    advancing: number;
  }>;
  currentCombo: { QB: number; RB: number; WR: number; TE: number };
  populationSize: number;
  totalTeams?: number;
  seasonsUsed?: string[];
  lowSample?: boolean;
  filterDataAvailable: boolean;
  baseline?: number;
};

// Stable serialization of picks for use as a React Query cache key.
// Includes position+round for each pick so undo-and-re-pick at the same
// pick count produces a different key and triggers a fresh fetch.
function picksKey(picks: FilterPick[]): string {
  return picks.map(p => `${p.position}${p.round}`).join(",");
}

export function useFilterAdvanceRate() {
  const { state, isStarted } = useDraft();
  const picks = picksForFilter(state);

  return useQuery<FilterAdvanceRateResponse>({
    queryKey: ['filter-advance-rate', picksKey(picks), state.currentRound, state.totalRounds],
    queryFn: async () => {
      const res = await fetch('/api/draft/filter-advance-rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          picks,
          currentRound: state.currentRound,
          totalRounds: state.totalRounds,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    enabled: isStarted,
    staleTime: Infinity,
  });
}

export function useFilterPositionOptions() {
  const { state, isStarted } = useDraft();
  const picks = picksForFilter(state);

  return useQuery<FilterPositionOptionsResponse>({
    queryKey: ['filter-position-options', picksKey(picks), state.currentRound, state.totalRounds],
    queryFn: async () => {
      const res = await fetch('/api/draft/filter-position-options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          picks,
          currentRound: state.currentRound,
          totalRounds: state.totalRounds,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    enabled: isStarted,
    staleTime: Infinity,
  });
}

export function useFilterTopBuilds() {
  const { state, isStarted } = useDraft();
  const picks = picksForFilter(state);

  return useQuery<FilterTopBuildsResponse>({
    queryKey: ['filter-top-builds', picksKey(picks), state.currentRound, state.totalRounds],
    queryFn: async () => {
      const res = await fetch('/api/draft/filter-top-builds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          picks,
          currentRound: state.currentRound,
          totalRounds: state.totalRounds,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    enabled: isStarted,
    staleTime: Infinity,
  });
}

// Player list — cached for the session (Sleeper NFL snapshot)
export type AdpPlayer = {
  rank: number;
  name: string;
  position: string;
  team: string | null;
  adp: number;
};

export function useAdpData() {
  return useQuery({
    queryKey: ['adp-data'],
    queryFn: async () => {
      const res = await fetch('/api/draft/adp');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<{
        players: AdpPlayer[];
        total: number;
        source: string;
        updatedAt: string | null;
      }>;
    },
    staleTime: 1000 * 60 * 60 * 24,
  });
}

// Lightweight ADP freshness metadata — refreshed every 10 minutes so the
// "ADP updated" indicator stays current without re-downloading the full list.
export function useAdpMeta() {
  return useQuery({
    queryKey: ['adp-meta'],
    queryFn: async () => {
      const res = await fetch('/api/draft/adp/meta');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<{
        updatedAt: string | null;
        total: number;
        source: string;
        ageDays: number | null;
        stale: boolean;
        staleThresholdDays: number;
      }>;
    },
    staleTime: 1000 * 60 * 10,
    refetchOnWindowFocus: true,
  });
}

// Top 3 reachable compositions based on current picks (legacy composition-lookup)
export function useTopCompositions() {
  const { state } = useDraft();
  return useQuery({
    queryKey: ['top-compositions', state.picks.length, state.totalRounds],
    queryFn: async () => {
      const res = await fetch('/api/draft/top-compositions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ picks: state.picks, totalRounds: state.totalRounds }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<{
        topCompositions: Array<{ QB: number; RB: number; WR: number; TE: number; build: string; advanceRate: number; teams: number }>;
        currentCombo: { QB: number; RB: number; WR: number; TE: number };
      }>;
    },
    staleTime: 0,
  });
}

// ─── Live Advisor Hook ────────────────────────────────────────────────────────

export type LiveAdvisorNextPickOption = {
  position: string;
  advanceRate: number;
  delta: number;       // vs 16.67% baseline
  label: "Best" | "Above Average" | "Average" | "Below Average";
  sampleSize: number;
  confidence: "low" | "medium" | "high";
  topBuild: string;
  topBuildAdvanceRate: number;
  compositionNeeded: { QB: number; RB: number; WR: number; TE: number };
  reason: string;
};

export type LiveAdvisorRecommendedBuild = {
  build: string;
  advanceRate: number;
  teams: number;
  currentCounts: { QB: number; RB: number; WR: number; TE: number };
  targetCounts:  { QB: number; RB: number; WR: number; TE: number };
  remaining:     { QB: number; RB: number; WR: number; TE: number };
  guidance: string;
  isOnTrack: boolean;
};

export type LiveAdvisorFilterMode = "exact" | "smart" | "first-only" | "unconstrained";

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

export type LiveAdvisorResponse = {
  phase: "round-specific" | "composition-guide";
  filterMode: LiveAdvisorFilterMode;
  matchingTeams: number;
  currentAdvanceRate: number;
  baseline: number;
  isGenericFiltering: boolean;
  recommendedBuild: LiveAdvisorRecommendedBuild | null;
  topBuilds: LiveAdvisorRecommendedBuild[];
  buildMatchingTeams: number;
  nextPickOptions: LiveAdvisorNextPickOption[];
  mode: AdvisorMode;
  committedTarget: string | null;
  autoLocked: boolean;
  retargeted: boolean;
  sampleTooSmall: boolean;
  lotteryBuild: LiveAdvisorRecommendedBuild | null;
  manualWarning: string | null;
  lockedExclusions: LiveAdvisorLockedExclusion[];
};

export type LiveAdvisorLockedExclusion = {
  position: "QB" | "RB" | "WR" | "TE";
  lockedBuild: string;
  lockedCount: number;
  currentCount: number;
  reason: string;
};

function constraintsKey(c: ManualConstraints | null | undefined): string {
  if (!c) return "";
  return JSON.stringify({
    f: c.positionFloors   ?? {},
    c: c.positionCeilings ?? {},
    qbPlan: c.qbPlan ?? "open",
    rbPlan: c.rbPlan ?? "open",
    wrPlan: c.wrPlan ?? "open",
    tePlan: c.tePlan ?? "open",
    qb2: c.qb2ByRound ?? null,
    te1: c.te1ByRound ?? null,
  });
}

export function useLiveAdvisor() {
  const { state, isStarted, advisorMode, targetBuild, manualConstraints } = useDraft();
  const picks = picksForFilter(state);

  return useQuery<LiveAdvisorResponse>({
    queryKey: [
      'live-advisor',
      picksKey(picks),
      state.currentRound,
      state.totalRounds,
      advisorMode,
      targetBuild,
      constraintsKey(manualConstraints),
    ],
    queryFn: async () => {
      const res = await fetch('/api/draft/live-advisor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          picks,
          currentRound: state.currentRound,
          totalRounds: state.totalRounds,
          mode: advisorMode,
          targetBuild: targetBuild ?? undefined,
          manualConstraints: advisorMode === "manual" ? manualConstraints ?? undefined : undefined,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    enabled: isStarted,
    staleTime: Infinity,
  });
}

// This is a standard GET endpoint, we can use the generated query or standard useQuery
export function useHistoricalDataRates(seasons?: string[]) {
  // Build query string if seasons are specified
  const seasonsParam = seasons && seasons.length > 0 && seasons.length < 4
    ? `?seasons=${seasons.join(",")}`
    : "";
  const url = `/api/draft/historical-data${seasonsParam}`;

  return useQuery({
    queryKey: ['historical-data', seasonsParam],
    queryFn: async ({ signal }) => {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 1000 * 60 * 60, // 1 hour
  });
}
