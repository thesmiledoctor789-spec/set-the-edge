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
  /** Platform used for stat-level fallback. */
  focusPlatform: PlatformId;
  tiers?: TierThresholds;
}

export function useVegasBoard(options: UseVegasBoardOptions): VegasValueBoard {
  const { props, datasets, scoring, tePremium, focusPlatform, tiers } = options;
  return useMemo(() => {
    if (!props) return EMPTY_BOARD;
    const league = buildLeague({ scoring, tePremium });
    // Pass the focus platform as the fallback source. When it has no
    // projections (e.g. Yahoo), the board falls back to the base-pool default
    // projection at the STAT level — never to a fabricated player projection.
    return buildVegasValueBoard({
      props: props.players,
      datasets,
      fallbackPlatform: focusPlatform,
      league,
      tiers,
    });
  }, [props, datasets, scoring, tePremium, focusPlatform, tiers]);
}
