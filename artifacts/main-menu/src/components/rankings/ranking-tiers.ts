import type { RankingSetResponse } from "@workspace/api-client-react";
import { reorderVisible } from "./ranking-order";

export interface Tier { id: string; name: string }
export interface TierOrder { ids: string[]; tiers: Tier[] | null; assignments: Record<string, string | null> }

export function readTierOrder(data: RankingSetResponse): TierOrder {
  const tiers = data.set.tiers ?? null;
  const known = new Set(tiers?.map(t => t.id));
  return { ids: data.entries.map(e => e.canonicalPlayerId), tiers,
    assignments: Object.fromEntries(data.entries.map(e => [e.canonicalPlayerId, e.tierId && known.has(e.tierId) ? e.tierId : null])) };
}

/** Create empty separators once; the user deliberately chooses every boundary. */
export function initializeTiers(base: TierOrder): TierOrder {
  if (base.tiers !== null) return base;
  const tiers = ["S", "A", "B", "C", "D"].map(name => ({ id: crypto.randomUUID(), name }));
  return { ...base, tiers, assignments: Object.fromEntries(base.ids.map(id => [id, null])) };
}

/** Replace assignments with roughly equal contiguous groups in configured tier order. */
export function generateTierAssignments(base: TierOrder): TierOrder {
  if (!base.tiers?.length) {
    throw new Error("Cannot generate tier assignments without configured tiers.");
  }
  const size = Math.floor(base.ids.length / base.tiers.length);
  const remainder = base.ids.length % base.tiers.length;
  const assignments: Record<string, string | null> = {};
  let player = 0;
  base.tiers.forEach((tier, tierIndex) => {
    const tierSize = size + (tierIndex < remainder ? 1 : 0);
    for (let count = 0; count < tierSize; count++) {
      assignments[base.ids[player++]] = tier.id;
    }
  });
  return { ...base, assignments };
}

export function flattenTiers(base: TierOrder): string[] {
  return [...(base.tiers ?? []).map(t => t.id), null].flatMap(tier => base.ids.filter(id => base.assignments[id] === tier));
}

interface Boundaries {
  positions: number[];
  unassigned: number;
}

/** Decode the persisted contiguous tier segments into separator slots. */
function readBoundaries(base: TierOrder): Boundaries {
  if (!base.tiers) throw new Error("Initialize tiers before moving a boundary.");
  const tierIndex = new Map(base.tiers.map((tier, index) => [tier.id, index]));
  const first = Array<number | undefined>(base.tiers.length);
  let previous = -1;
  let unassigned = base.ids.length;
  let reachedTail = false;
  for (let index = 0; index < base.ids.length; index++) {
    const assignment = base.assignments[base.ids[index]] ?? null;
    if (assignment === null) {
      if (!reachedTail) unassigned = index;
      reachedTail = true;
      continue;
    }
    const current = tierIndex.get(assignment);
    if (reachedTail || current === undefined || current < previous) {
      throw new Error("Tier assignments must be contiguous before moving a boundary.");
    }
    previous = current;
    first[current] ??= index;
  }
  let next = unassigned;
  const positions = Array<number>(base.tiers.length);
  for (let index = base.tiers.length - 1; index >= 0; index--) {
    positions[index] = first[index] ?? next;
    next = positions[index];
  }
  if (base.tiers.length && positions[0] !== 0 && unassigned !== 0) {
    throw new Error("Tier assignments cannot have an unassigned prefix.");
  }
  return { positions, unassigned };
}

function assignBoundarySegments(base: TierOrder, tiers: Tier[], positions: number[], unassigned: number): TierOrder {
  const assignments: Record<string, string | null> = {};
  let tier = 0;
  for (let index = 0; index < base.ids.length; index++) {
    while (tier + 1 < tiers.length && positions[tier + 1] <= index) tier++;
    assignments[base.ids[index]] = index < unassigned && tiers.length ? tiers[tier].id : null;
  }
  return { ...base, tiers, assignments };
}

/**
 * Move one tier separator without moving the canonical player permutation.
 * Separators crossed by the move retain their slots and tier identities reorder.
 * The implicit unassigned-tail boundary only advances when a separator is moved
 * into it, so a move from the all-empty initial state immediately assigns the
 * preceding segment. A separator is inserted after separators already in the
 * target slot. Persistence cannot encode an unassigned prefix: the leading
 * separator is therefore clamped to slot zero until it crosses another
 * separator, at which point that crossed separator becomes the slot-zero tier.
 */
export function moveTierBoundary(base: TierOrder, tierId: string, beforePlayerId: string | null): TierOrder {
  if (!base.tiers?.some(tier => tier.id === tierId) ||
      (beforePlayerId !== null && !base.ids.includes(beforePlayerId))) {
    throw new Error("Invalid tier boundary move.");
  }
  const boundary = readBoundaries(base);
  const target = beforePlayerId === null ? base.ids.length : base.ids.indexOf(beforePlayerId);
  const movedIndex = base.tiers.findIndex(tier => tier.id === tierId);
  if (boundary.positions[movedIndex] === target) return base;

  const markers = base.tiers.map((tier, index) => ({
    tier,
    position: index === movedIndex ? target : boundary.positions[index],
    order: index,
    moved: index === movedIndex,
  })).sort((left, right) =>
    left.position - right.position || Number(left.moved) - Number(right.moved) || left.order - right.order);
  if (markers.length) markers[0].position = 0;
  const unassigned = Math.max(boundary.unassigned, target);
  return assignBoundarySegments(base, markers.map(marker => marker.tier),
    markers.map(marker => marker.position), unassigned);
}

/**
 * Keyboard/mobile adjustment keeps tier order stable. Moving down pushes any
 * coincident following separators to the same new slot; moving up clamps at
 * the preceding separator. The first separator remains the slot-zero anchor.
 */
export function shiftTierBoundary(base: TierOrder, tierId: string, direction: -1 | 1): TierOrder {
  if (direction !== -1 && direction !== 1) throw new Error("Invalid tier boundary direction.");
  const index = base.tiers?.findIndex(tier => tier.id === tierId) ?? -1;
  if (index < 0) throw new Error("Tier not found.");
  const boundary = readBoundaries(base);
  // Arrow controls adjust slots without changing tier configuration order.
  // The first separator is the persistence-required slot-zero anchor.
  if (index === 0) return base;
  const target = Math.max(boundary.positions[index - 1],
    Math.min(base.ids.length, boundary.positions[index] + direction));
  if (target === boundary.positions[index]) return base;
  const positions = [...boundary.positions];
  positions[index] = target;
  if (direction === 1) {
    for (let following = index + 1; following < positions.length && positions[following] < target; following++) {
      positions[following] = target;
    }
  }
  return assignBoundarySegments(base, base.tiers!, positions,
    Math.max(boundary.unassigned, ...positions));
}

/** Swap separator identities at their current slots; player order and slots stay fixed. */
export function reorderTierSeparator(base: TierOrder, tierId: string, direction: -1 | 1): TierOrder {
  if (direction !== -1 && direction !== 1) throw new Error("Invalid tier direction.");
  if (!base.tiers) throw new Error("Initialize tiers before reordering them.");
  const index = base.tiers.findIndex(tier => tier.id === tierId);
  const destination = index + direction;
  if (index < 0) throw new Error("Tier not found.");
  if (destination < 0 || destination >= base.tiers.length) return base;
  const boundary = readBoundaries(base);
  const tiers = [...base.tiers];
  [tiers[index], tiers[destination]] = [tiers[destination], tiers[index]];
  return assignBoundarySegments(base, tiers, boundary.positions, boundary.unassigned);
}

/** Crossing a tier boundary transfers only the moved player, never a displaced neighbor. */
export function moveList(base: TierOrder, visible: string[], id: string, target: number): TierOrder {
  // Validate the visible permutation even when the cross-tier path uses insertion.
  const ids = reorderVisible(base.ids, visible, id, target);
  const anchor = visible[target];
  const destinationTier = base.assignments[anchor] ?? null;
  if (base.tiers !== null && destinationTier !== (base.assignments[id] ?? null)) {
    return moveTierPlayer(base, visible, id, destinationTier, anchor, target > visible.indexOf(id));
  }
  return { ...base, ids };
}

/** A null target is an explicit append. Same-tier moves replace visible slots only. */
export function moveTierPlayer(base: TierOrder, visible: string[], id: string, tierId: string | null, targetId: string | null = null, after = false): TierOrder {
  if (!base.ids.includes(id) || !visible.includes(id) || (tierId !== null && !base.tiers?.some(t => t.id === tierId)) ||
      (targetId !== null && (!visible.includes(targetId) || base.assignments[targetId] !== tierId))) throw new Error("Invalid tier move.");
  if (targetId === id) return base;
  const same = base.assignments[id] === tierId;
  if (same) {
    const members = base.ids.filter(player => visible.includes(player) && base.assignments[player] === tierId);
    const remaining = members.filter(player => player !== id);
    const index = targetId === null ? remaining.length : remaining.indexOf(targetId) + (after ? 1 : 0);
    return { ...base, ids: reorderVisible(base.ids, members, id, index) };
  }
  const ids = base.ids.filter(player => player !== id);
  const members = ids.filter(player => base.assignments[player] === tierId);
  const anchor = targetId ?? members.at(-1);
  const insertion = anchor ? ids.indexOf(anchor) + (targetId === null || after ? 1 : 0) : ids.length;
  ids.splice(insertion, 0, id);
  const next = { ...base, ids, assignments: { ...base.assignments, [id]: tierId } };
  return { ...next, ids: flattenTiers(next) };
}

export function validateTierResponse(response: RankingSetResponse, expected: TierOrder) {
  const tiers = response.set.tiers ?? null;
  if ((tiers === null) !== (expected.tiers === null) || tiers?.length !== expected.tiers?.length ||
      tiers?.some((tier, index) => tier.id !== expected.tiers?.[index]?.id || tier.name !== expected.tiers?.[index]?.name) ||
      response.entries.some(e => (e.tierId ?? null) !== expected.assignments[e.canonicalPlayerId])) {
    throw new Error("The server returned invalid tier configuration or assignments. Your local changes have not been discarded.");
  }
}