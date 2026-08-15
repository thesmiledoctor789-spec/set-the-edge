// Assembles the full Vegas Value board from props + platform datasets +
// scoring format + focus (fallback) platform. Memoized so the pure engine
// only re-runs when an input actually changes.
import { useMemo } from "react";
import type { PlayerPropsResponse } from "@/lib/props/propsModels";
import type { PlatformDataset, PlatformId } from "@/lib/market/marketModels";
import type { ScoringOption } from "@/lib/scoring/league";
import { buildLeague } from "@/lib/scoring/league";
import { buildVegasValueBoard, type VegasValueBoard } from "@/lib/vegas/board";
import type { TierThresholds } from "@/lib/vegas/comparison";

const EMPTY_BOARD: VegasValueBoard = { players: [], noMarketPlayers: [] };

export interface UseVegasBoardOptions {
  props: PlayerPropsResponse | null;
  datasets: Partial<Record<PlatformId, PlatformDataset>>;
  scoring: ScoringOption;
  tePremium: boolean;
  /** Platform used for stat-level fallback. Yahoo has no data → default DraftIQu. */
  focusPlatform: PlatformId;
  tiers?: TierThresholds;
}

export function useVegasBoard(options: UseVegasBoardOptions): VegasValueBoard {
  const { props, datasets, scoring, tePremium, focusPlatform, tiers } = options;
  return useMemo(() => {
    if (!props) return EMPTY_BOARD;
    const league = buildLeague({ scoring, tePremium });
    // Yahoo (or any platform without projections) can't be a fallback source;
    // fall back to DraftIQu default projections in that case.
    const fallback: PlatformId = datasets[focusPlatform]?.projections.length
      ? focusPlatform
      : "draftiqu";
    return buildVegasValueBoard({
      props: props.players,
      datasets,
      fallbackPlatform: fallback,
      league,
      tiers,
    });
  }, [props, datasets, scoring, tePremium, focusPlatform, tiers]);
}
