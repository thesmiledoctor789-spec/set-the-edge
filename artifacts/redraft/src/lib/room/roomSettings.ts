// Draft Room display settings — persisted UI preferences ONLY. These
// toggles never affect any engine computation; they change what is shown.
import { useSyncExternalStore } from "react";
import { createLocalStore } from "@/lib/storage/localStore";

export interface RoomSettings {
  /** Show the Decision Score column in the player table. */
  showDecisionScore: boolean;
  /** Show raw engine component scores inside Full Analysis. */
  showEngineScores: boolean;
  /** Show the confidence category on the recommendation. */
  showConfidence: boolean;
  /** Show the top recommendation reasons. */
  showReasons: boolean;
  /** Tighter spacing for smaller screens / dense scanning. */
  compactMode: boolean;
  /** Larger base text for long draft sessions. */
  largeText: boolean;
}

export const ROOM_SETTING_LABELS: Record<keyof RoomSettings, string> = {
  showDecisionScore: "Show Decision Score",
  showEngineScores: "Show Engine Scores",
  showConfidence: "Show Confidence",
  showReasons: "Show Recommendation Reasons",
  compactMode: "Compact Mode",
  largeText: "Large Text",
};

const defaults = (): RoomSettings => ({
  showDecisionScore: false,
  showEngineScores: false,
  showConfidence: true,
  showReasons: true,
  compactMode: false,
  largeText: false,
});

const store = createLocalStore<RoomSettings>(
  "draftiqu:roomSettings:v1",
  defaults,
);

export function setRoomSetting(key: keyof RoomSettings, value: boolean): void {
  store.write({ ...store.read(), [key]: value });
}

export function useRoomSettings(): RoomSettings {
  return useSyncExternalStore(store.subscribe, store.read, store.read);
}
