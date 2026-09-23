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

/** Broad contiguous groups only, not a fantasy-football methodology. */
export function initializeTiers(base: TierOrder): TierOrder {
  if (base.tiers !== null) return base;
  const tiers = ["S", "A", "B", "C", "D"].map(name => ({ id: crypto.randomUUID(), name }));
  return { ...base, tiers, assignments: Object.fromEntries(base.ids.map((id, i) => [id, tiers[Math.floor(i * 5 / base.ids.length)].id])) };
}

export function flattenTiers(base: TierOrder): string[] {
  return [...(base.tiers ?? []).map(t => t.id), null].flatMap(tier => base.ids.filter(id => base.assignments[id] === tier));
}

/** List positions own tier slots; crossing a boundary adopts its destination tier. */
export function moveList(base: TierOrder, visible: string[], id: string, target: number): TierOrder {
  const ids = reorderVisible(base.ids, visible, id, target);
  return { ...base, ids, assignments: Object.fromEntries(ids.map((player, i) => [player, base.assignments[base.ids[i]]])) };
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