// K / D-ST simulation helper.
//
// The core Simulation Engine (and the recommendation/forecast/decision
// engines) stay QB/RB/WR/TE-only. Kickers and defenses are drafted through
// the Draft Engine's PLACEHOLDER mechanism instead. This helper decides, for
// the team currently on the clock, whether it should draft a K/DST placeholder
// right now — and which named seed pick to take — so simulated teams fill
// their K/DST slots during the FINAL rounds of a draft, never earlier.
import type { Draft, Team } from "@/lib/draft/models";
import {
  availableKdst,
  DST_POSITION,
  isKdstPosition,
  KICKER_POSITION,
} from "@/lib/draft/kdstSeed";
import { rosterSpotsPerTeam } from "@/lib/draft/models";

export interface KdstPlaceholderPick {
  name: string;
  position: string;
}

/** How many K / D-ST placeholder picks a team still needs. */
function unfilledKdst(
  team: Team,
  kSlots: number,
  defSlots: number,
): { k: number; dst: number } {
  let k = 0;
  let dst = 0;
  for (const p of team.roster) {
    const pos = p.position.toUpperCase();
    if (pos === KICKER_POSITION) k += 1;
    else if (pos === DST_POSITION || pos === "DEF" || pos === "D/ST") dst += 1;
  }
  return { k: Math.max(0, kSlots - k), dst: Math.max(0, defSlots - dst) };
}

/** Remaining picks the team on the clock still gets (including this one). */
function remainingPicksFor(draft: Draft, team: Team): number {
  const total = rosterSpotsPerTeam(draft.leagueSettings);
  return Math.max(0, total - team.roster.length);
}

/** Names of K/DST already taken across the draft (placeholder picks). */
export function takenKdstNames(draft: Draft): Set<string> {
  const set = new Set<string>();
  for (const pick of draft.draftHistory) {
    if (isKdstPosition(pick.player.position)) set.add(pick.player.name);
  }
  return set;
}

export interface KdstSimOptions {
  /** Never force a K/DST pick earlier than this many rounds from the end. */
  latestRounds?: number;
  /** Random source (0-1). Adds jitter to which late round the pick lands in. */
  rng?: () => number;
}

/**
 * Decide whether the team on the clock should draft a K/DST placeholder now.
 *
 * A team MUST draft a K/DST when its remaining picks equal its unfilled K+DST
 * slots (otherwise it can't finish a legal roster). To avoid every team taking
 * K/DST at the exact same pick, a little randomness lets a team grab one up to
 * `latestRounds` from the end once it's "safe" (i.e. it still has enough picks
 * left to cover its other needs). Returns the seed pick to take, or null when
 * the team should draft a normal player this pick.
 */
export function chooseKdstPlaceholder(
  draft: Draft,
  options: KdstSimOptions = {},
): KdstPlaceholderPick | null {
  const { kSlots, defSlots } = draft.leagueSettings;
  if (kSlots === 0 && defSlots === 0) return null;
  const teamId = draft.currentTeamOnClock;
  if (teamId === null || draft.draftComplete) return null;
  const team = draft.teams.find((t) => t.id === teamId);
  if (!team) return null;

  const need = unfilledKdst(team, kSlots, defSlots);
  const needTotal = need.k + need.dst;
  if (needTotal === 0) return null;

  const remaining = remainingPicksFor(draft, team);
  if (remaining <= 0) return null;

  const latestRounds = Math.max(1, options.latestRounds ?? 3);
  const rng = options.rng ?? Math.random;

  // Hard requirement: if the team can't fit its remaining K/DST needs into its
  // remaining picks any longer, it must draft one now.
  const mustDraftNow = remaining <= needTotal;

  // Otherwise only consider a K/DST once we're within the last few rounds AND
  // there's slack (remaining picks exceed remaining K/DST needs), with a small
  // random chance so teams don't all pick on the same round.
  const withinTail = remaining <= latestRounds;
  const opportunistic = withinTail && rng() < 0.5;

  if (!mustDraftNow && !opportunistic) return null;

  const taken = takenKdstNames(draft);

  // Prefer whichever slot is scarcer relative to remaining picks; default to K.
  const wantK = need.k > 0;
  const wantDst = need.dst > 0;
  const order: string[] =
    wantK && wantDst
      ? need.k >= need.dst
        ? [KICKER_POSITION, DST_POSITION]
        : [DST_POSITION, KICKER_POSITION]
      : wantK
        ? [KICKER_POSITION]
        : [DST_POSITION];

  for (const pos of order) {
    const options = availableKdst(pos, taken);
    if (options.length > 0) {
      return { name: options[0].name, position: pos };
    }
  }
  return null;
}
