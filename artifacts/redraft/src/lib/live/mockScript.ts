// Demo script for the Mock Sleeper provider — lets Live Draft Mode be
// exercised end-to-end without an active Sleeper draft. Simulates staggered
// picks, a dropped connection + reconnect, one late event, and duplicates.
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { simulateNextPick } from "@/lib/simulation/simulationEngine";
import { createDraft } from "@/lib/draft/engine";
import { draftPlayer } from "@/lib/draft/engine";
import type { League } from "@/lib/league";
import type { LiveLeagueImport, LivePick } from "./liveDraftModels";
import { MockSleeperProvider } from "./liveDraftProvider";

export const DEMO_LEAGUE_IMPORT: LiveLeagueImport = {
  leagueId: "demo-league",
  draftId: "demo-draft",
  name: "Sleeper Demo League",
  size: 12,
  scoring: "Half PPR",
  rosterSlots: {
    qbSlots: 1,
    rbSlots: 2,
    wrSlots: 2,
    teSlots: 1,
    flexSlots: 1,
    superflex: false,
    kSlots: 0,
    defSlots: 0,
    benchSpots: 6,
  },
  scoringSettings: {
    passingTds: 4,
    passingYards: 25,
    rushYards: 10,
    receivingYards: 10,
    receptionPoints: 0.5,
    rushingTds: 6,
    receivingTds: 6,
    interceptions: -2,
    fumblesLost: -2,
    tePremium: false,
    tePremiumBonus: 0,
  },
  teamNames: [
    "Your Team",
    "Gridiron Gurus",
    "Waiver Wire Warriors",
    "The Comeback Kids",
    "End Zone Elite",
    "Blitz Brigade",
    "Hail Mary Heroes",
    "Pocket Presence",
    "Red Zone Raiders",
    "Fourth & Long",
    "Chain Movers",
    "Two Minute Drill",
  ],
  managerNames: [
    null,
    "gguru22",
    "waiverking",
    "cbk_hq",
    "ez_elite",
    "blitz55",
    "hailmary9",
    "qb_whisperer",
    "rzraider",
    "punt_it",
    "chains",
    "clockdrainer",
  ],
  userDraftSlot: 1,
  keepers: [],
  rounds: 15,
};

/**
 * Build a realistic pick script by running the Market Behavior Simulation
 * over a demo draft (the script is precomputed — the live layer replays it
 * as provider events; no engine is called during sync).
 */
// Script the ENTIRE draft so a conflict can occur at any point.
export function buildDemoScript(league: League, pickCount = Infinity): LivePick[] {
  let draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
  const picks: LivePick[] = [];
  while (picks.length < pickCount && !draft.draftComplete) {
    const { playerId } = simulateNextPick(draft);
    const before = draft;
    draft = draftPlayer(draft, playerId);
    const made = draft.draftHistory[draft.draftHistory.length - 1];
    const team = before.teams.find((t) => t.id === made.teamId);
    const slot = team?.draftSlot ?? 1;
    picks.push({
      overallPick: made.overallPick,
      round: made.round,
      draftSlot: slot,
      playerName: made.player.name,
      position: made.player.position,
      nflTeam: made.player.nflTeam,
      providerPlayerId: `sleeper-${made.player.playerId}`,
      isKeeper: false,
      pickedBy:
        DEMO_LEAGUE_IMPORT.managerNames[slot - 1] ??
        DEMO_LEAGUE_IMPORT.teamNames[slot - 1],
    });
  }
  return picks;
}

export function createDemoProvider(league: League): MockSleeperProvider {
  const picks = buildDemoScript(league);
  return new MockSleeperProvider({
    picks,
    league: DEMO_LEAGUE_IMPORT,
    intervalMs: 2500,
    dropAfter: [7], // connection drops after the 8th pick, then reconnects
    lateIndices: [3], // 4th pick arrives late/out of order
    duplicateIndices: [5, 11], // duplicated events
  });
}
