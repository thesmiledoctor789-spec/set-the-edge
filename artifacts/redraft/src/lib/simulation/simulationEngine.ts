// Draft Simulation Engine — emulates how an average fantasy league drafts.
//
// This is NOT the recommendation engine. It never optimizes fantasy points;
// CPU picks are driven purely by MARKET VALUE (ADP) plus simple roster
// awareness, with controlled randomness so every simulation differs.
//
// Independence contract:
// - Knows nothing about projections, fantasy points, VORP, scarcity, tiers,
//   or rankings — it reads only playerId/position/adp from players.
// - The Draft Engine (and UI) simply ask simulateNextPick(draft) and receive
//   a selection; the engine stays a pure function of the draft state.
// - Future versions (platform-specific ADP, positional runs, team
//   tendencies, risk tolerance, ADP distributions, Monte Carlo) plug in via
//   SimulationConfig without any Draft Engine changes.
import type { League } from "@/lib/league";
import type { Draft, Team } from "@/lib/draft/models";
import { rosterSpotsPerTeam } from "@/lib/draft/models";

// ── Market value view ──────────────────────────────────────────────────────────

/** The ONLY player fields the simulation engine is allowed to read. */
interface MarketPlayer {
  playerId: string;
  name: string;
  position: string;
  adp: number;
  // Future market metadata: ADP variance, platform ADPs, draft trends.
}

// ── Config ─────────────────────────────────────────────────────────────────────

export interface SimulationConfig {
  /** How many ADP-eligible players are considered per pick. */
  candidatePoolSize: number;
  /** Geometric decay applied down the candidate list (0-1; lower = chalkier). */
  weightDecay: number;
  /**
   * With this many rounds left, teams with unfilled starting slots draft
   * only starters (prevents impossible roster construction).
   */
  starterUrgencyBuffer: number;
  /** Rounds from the end where backup QB/TE picks become acceptable. */
  backupTailRounds: number;
  /** Random source — inject for deterministic tests / future Monte Carlo. */
  rng: () => number;
}

export const defaultSimulationConfig: SimulationConfig = {
  candidatePoolSize: 7,
  weightDecay: 0.55,
  starterUrgencyBuffer: 1,
  backupTailRounds: 5,
  rng: Math.random,
};

// ── Result ─────────────────────────────────────────────────────────────────────

/** Debug/tuning record for a single simulated pick. */
export interface SimulatedPickDebug {
  teamId: string;
  teamName: string;
  playerId: string;
  playerName: string;
  position: string;
  adp: number;
  overallPick: number;
  /** Positive = drafted ahead of ADP, negative = fell past ADP. */
  adpDiff: number;
  reason: string;
}

export interface SimulatedPick {
  playerId: string;
  debug: SimulatedPickDebug;
}

// ── Roster awareness helpers ───────────────────────────────────────────────────

interface RosterNeeds {
  /** Unfilled dedicated starting slots per position. */
  starterNeeds: Record<string, number>;
  /** Unfilled flex/superflex starting slots. */
  flexNeeds: number;
  superflexNeeds: number;
  /** Positions at their useful roster cap (hard-excluded). */
  cappedPositions: Set<string>;
  /** Positions where a backup would be premature (soft-excluded until late). */
  backupPositions: Set<string>;
  /** Picks this team still gets to make (excluding pending keepers). */
  remainingPicks: number;
  totalStarterNeeds: number;
}

function countByPosition(team: Team): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const p of team.roster) {
    const pos = p.position.toUpperCase();
    counts[pos] = (counts[pos] ?? 0) + 1;
  }
  return counts;
}

function assessRoster(
  draft: Draft,
  team: Team,
  backupTailRounds: number,
): RosterNeeds {
  const league: League = draft.leagueSettings;
  const counts = countByPosition(team);
  const starterSlots: Record<string, number> = {
    QB: league.qbSlots,
    RB: league.rbSlots,
    WR: league.wrSlots,
    TE: league.teSlots,
  };

  // Fill dedicated slots first, overflow spills into flex, then superflex.
  const starterNeeds: Record<string, number> = {};
  let flexUsed = 0;
  let superflexUsed = 0;
  for (const pos of ["RB", "WR", "TE", "QB"]) {
    const have = counts[pos] ?? 0;
    const dedicated = starterSlots[pos];
    starterNeeds[pos] = Math.max(0, dedicated - have);
    let overflow = Math.max(0, have - dedicated);
    if (pos !== "QB") {
      const toFlex = Math.min(overflow, league.flexSlots - flexUsed);
      flexUsed += toFlex;
      overflow -= toFlex;
    }
    if (league.superflex && overflow > 0) {
      superflexUsed += Math.min(overflow, 1 - superflexUsed);
    }
  }
  const flexNeeds = Math.max(0, league.flexSlots - flexUsed);
  const superflexNeeds = league.superflex ? Math.max(0, 1 - superflexUsed) : 0;

  // Pending keepers still consume this team's future picks.
  const pendingKeeperCount = Object.values(draft.pendingKeepers).filter(
    (k) => k.teamId === team.id,
  ).length;
  const remainingPicks =
    rosterSpotsPerTeam(league) - team.roster.length - pendingKeeperCount;

  // Useful roster caps — real managers don't hoard onesie positions.
  const caps: Record<string, number> = {
    QB: league.qbSlots + (league.superflex ? 2 : 1),
    TE: league.teSlots + 1 + (league.flexSlots > 0 ? 1 : 0),
    RB: Number.POSITIVE_INFINITY,
    WR: Number.POSITIVE_INFINITY,
  };
  const cappedPositions = new Set<string>();
  const backupPositions = new Set<string>();
  const totalRounds = rosterSpotsPerTeam(league);
  const lateDraft = draft.currentRound > totalRounds - backupTailRounds;
  for (const pos of ["QB", "TE"]) {
    const have = counts[pos] ?? 0;
    if (have >= caps[pos]) cappedPositions.add(pos);
    // Starters filled (incl. superflex appetite for QBs) → it's a backup.
    const starterAppetite =
      starterSlots[pos] +
      (pos === "QB" && league.superflex ? 1 : 0);
    if (have >= starterAppetite && !lateDraft) backupPositions.add(pos);
  }

  const totalStarterNeeds =
    starterNeeds.QB +
    starterNeeds.RB +
    starterNeeds.WR +
    starterNeeds.TE +
    flexNeeds +
    superflexNeeds;

  return {
    starterNeeds,
    flexNeeds,
    superflexNeeds,
    cappedPositions,
    backupPositions,
    remainingPicks,
    totalStarterNeeds,
  };
}

/** Does drafting this position fill an unfilled starting slot? */
function fillsStarter(pos: string, needs: RosterNeeds): boolean {
  if (needs.starterNeeds[pos] > 0) return true;
  if (pos !== "QB" && needs.flexNeeds > 0) return true;
  if (needs.superflexNeeds > 0) return true;
  return false;
}

// ── Core simulation ────────────────────────────────────────────────────────────

/**
 * Picks the player the team on the clock would realistically draft.
 * Market-driven (ADP + controlled randomness) with simple roster awareness.
 * Pure: does not mutate or advance the draft — callers apply the returned
 * playerId through the Draft Engine's draftPlayer().
 */
export function simulateNextPick(
  draft: Draft,
  config: Partial<SimulationConfig> = {},
): SimulatedPick {
  const cfg: SimulationConfig = { ...defaultSimulationConfig, ...config };
  // Guard against pathological config values.
  cfg.candidatePoolSize = Math.max(1, Math.floor(cfg.candidatePoolSize));
  cfg.weightDecay = Math.min(1, Math.max(0.01, cfg.weightDecay));
  if (draft.draftComplete || draft.currentTeamOnClock === null) {
    throw new Error("Cannot simulate a pick — the draft is complete.");
  }
  const team = draft.teams.find((t) => t.id === draft.currentTeamOnClock);
  if (!team) throw new Error("Team on the clock not found.");
  if (draft.availablePlayers.length === 0) {
    throw new Error("Cannot simulate a pick — no players are available.");
  }

  const pool: MarketPlayer[] = draft.availablePlayers.map((p) => ({
    playerId: p.playerId,
    name: p.name,
    position: p.position.toUpperCase(),
    adp: p.adp,
  }));
  // Draft-state pool is ADP-sorted, but don't rely on it.
  pool.sort((a, b) => a.adp - b.adp);

  const needs = assessRoster(draft, team, cfg.backupTailRounds);

  // Urgency: when remaining picks barely cover unfilled starters, draft
  // starters only — this is what prevents impossible roster construction.
  const mustFillStarters =
    needs.totalStarterNeeds > 0 &&
    needs.remainingPicks <= needs.totalStarterNeeds + cfg.starterUrgencyBuffer;

  const eligible = pool.filter((p) => {
    if (needs.cappedPositions.has(p.position)) return false;
    if (needs.backupPositions.has(p.position)) return false;
    if (mustFillStarters && !fillsStarter(p.position, needs)) return false;
    return true;
  });
  // Graceful degradation: never dead-end, relax filters in order.
  const candidatesBase =
    eligible.length > 0
      ? eligible
      : pool.filter((p) => !needs.cappedPositions.has(p.position));
  const candidates = (candidatesBase.length > 0 ? candidatesBase : pool).slice(
    0,
    cfg.candidatePoolSize,
  );

  // Weighted random selection, geometrically favoring the best ADP so top
  // players usually leave near their ADP but never deterministically.
  const weights = candidates.map((_, i) => Math.pow(cfg.weightDecay, i));
  const total = weights.reduce((s, w) => s + w, 0);
  let roll = cfg.rng() * total;
  let chosenIndex = 0;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll <= 0) {
      chosenIndex = i;
      break;
    }
  }
  const chosen = candidates[chosenIndex];

  // Reason (for the developer debug panel).
  let reason: string;
  if (mustFillStarters && fillsStarter(chosen.position, needs)) {
    reason = needs.starterNeeds[chosen.position] > 0
      ? `Filled starting ${chosen.position} slot.`
      : `Filled starting FLEX slot.`;
  } else if (chosenIndex === 0 && chosen.playerId === pool[0].playerId) {
    reason = "Highest ADP remaining.";
  } else if (needs.starterNeeds[chosen.position] > 0) {
    reason = `${chosen.position} need with value near ADP.`;
  } else {
    reason = `${chosen.position} value near ADP.`;
  }

  return {
    playerId: chosen.playerId,
    debug: {
      teamId: team.id,
      teamName: team.name,
      playerId: chosen.playerId,
      playerName: chosen.name,
      position: chosen.position,
      adp: chosen.adp,
      overallPick: draft.currentOverallPick,
      adpDiff: Math.round(chosen.adp - draft.currentOverallPick),
      reason,
    },
  };
}
