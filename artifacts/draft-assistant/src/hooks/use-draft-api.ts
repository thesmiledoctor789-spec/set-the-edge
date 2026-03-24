import { useQuery } from "@tanstack/react-query";
import { 
  calculateAdvanceRates, 
  getPositionOptions, 
  getDraftPreview,
  getHistoricalData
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
