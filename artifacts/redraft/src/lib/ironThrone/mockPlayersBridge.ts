// Iron Throne bridge to the canonical Set the Edge player pool.
//
// Keep this as a projection of the shared sources instead of duplicating rows:
// additions and ADP/projection updates in the main draft engine must become
// available to Iron Throne automatically.

import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { DST_PLAYERS, KICKER_PLAYERS } from "@/lib/draft/kdstSeed";
import type { ProjectionSource } from "@/lib/projections/types";

export interface BridgeRow {
  playerId: string;
  name: string;
  position: string;
  adp: number;
  defaultProjection: ProjectionSource;
}

export const ROWS: BridgeRow[] = [
  ...MOCK_PLAYERS,
  ...KICKER_PLAYERS,
  ...DST_PLAYERS,
].map(({ playerId, name, position, adp, defaultProjection }) => ({
  playerId,
  name,
  position,
  adp,
  defaultProjection,
}));