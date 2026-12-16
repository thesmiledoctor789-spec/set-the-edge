import { PlayerSeed } from "@/lib/draft/models";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";

/**
 * ADP provider abstraction for the Simulation Validation Lab.
 * A provider simply supplies a Market ADP player pool; all analytics
 * consume the pool without caring where it came from. Adding a new
 * provider means adding one entry here.
 */
export interface AdpProvider {
  id: string;
  label: string;
  available: boolean;
  getPlayerPool: () => PlayerSeed[];
}

export const ADP_PROVIDERS: AdpProvider[] = [
  {
    id: "draftiqu-mock",
    label: "Set the Edge Mock",
    available: true,
    getPlayerPool: () => MOCK_PLAYERS,
  },
  {
    id: "sleeper",
    label: "Sleeper (Coming Soon)",
    available: false,
    getPlayerPool: () => [],
  },
  {
    id: "espn",
    label: "ESPN (Coming Soon)",
    available: false,
    getPlayerPool: () => [],
  },
  {
    id: "yahoo",
    label: "Yahoo (Coming Soon)",
    available: false,
    getPlayerPool: () => [],
  },
];

export function getProvider(id: string): AdpProvider {
  const provider = ADP_PROVIDERS.find((p) => p.id === id);
  if (!provider) throw new Error(`Unknown ADP provider: ${id}`);
  return provider;
}
