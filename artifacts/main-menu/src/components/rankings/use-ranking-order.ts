import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetRankingSetQueryKey, useSaveRankingSetOrder, type RankingSetResponse, type RankingSetEntry } from "@workspace/api-client-react";
import { getApiErrorMessage } from "@/lib/api-errors";
import { validateOrderResponse } from "./ranking-order";
import { readTierOrder, initializeTiers, generateTierAssignments, moveList, moveTierPlayer, moveTierBoundary, shiftTierBoundary, reorderTierSeparator, validateTierResponse, type TierOrder, type Tier } from "./ranking-tiers";

export interface OrderStatus { dirty: boolean; pending: boolean }
interface Draft extends OrderStatus, TierOrder {
  /** True only while the saved order is being reloaded; saves never lock editing. */
  locked?: boolean;
  ids: string[];
  revision: number;
  error: string | null;
  // Retain the draft's rendering baseline: a background query can remove players.
  metadata: ReadonlyMap<string, RankingSetEntry>;
}

export function useRankingOrder(setId: string, data: RankingSetResponse | undefined,
  refetch: () => Promise<{ data?: RankingSetResponse; error?: unknown }>,
  onStatus?: (status: OrderStatus) => void) {
  const client = useQueryClient();
  const mutation = useSaveRankingSetOrder();
  const [state, setState] = useState<{ setId: string; generation: number; draft: Draft | null }>({ setId, generation: 0, draft: null });
  const current = useRef<Draft | null>(null);
  const owner = useRef({ setId, generation: 0 });
  const universeConflict = useRef(false);
  if (owner.current.setId !== setId) {
    owner.current = { setId, generation: owner.current.generation + 1 };
    current.current = null;
    universeConflict.current = false;
  }
  const generation = owner.current.generation;
  const draft = state.setId === setId && state.generation === generation ? state.draft : null;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const update = (next: Draft | null) => {
    if (!mounted.current || owner.current.setId !== setId || owner.current.generation !== generation) return;
    current.current = next;
    if (!next) universeConflict.current = false;
    setState({ setId, generation, draft: next });
    onStatus?.(next ?? { dirty: false, pending: false });
  };
  // Saves run in the background so the board never freezes between moves.
  // While one save is in flight, later edits stay local and are sent as one
  // follow-up save against the revision the server just returned.
  const inFlight = useRef<number | null>(null);
  const queued = useRef<number | null>(null);
  const errorMessage = (error: unknown) => {
    const status = (error as { status?: number })?.status;
    return status === 409
      ? "This ranking changed elsewhere. Your local order is unsaved. Reload the saved order to use the latest revision; reloading discards your local changes."
      : status === 401 || status === 403
        ? "Your session expired or access was denied. Sign in again, then retry. Your local order is unsaved."
        : status === 404
          ? "This ranking set was deleted or is no longer available. Your local order is unsaved."
          : getApiErrorMessage(error, "Unable to save the ranking. Please retry.");
  };
  const save = async (next: Draft) => {
    update({ ...next, pending: true, locked: false, error: null });
    if (inFlight.current === generation) {
      queued.current = generation;
      return;
    }
    inFlight.current = generation;
    const stillOwner = () => mounted.current && owner.current.setId === setId && owner.current.generation === generation;
    try {
      while (stillOwner() && current.current) {
        queued.current = null;
        const snapshot = current.current;
        try {
          const response = await mutation.mutateAsync({
            id: setId, data: { expectedRevision: snapshot.revision, canonicalPlayerIds: snapshot.ids,
              ...(snapshot.tiers !== null ? { tiers: snapshot.tiers, tierAssignments: snapshot.ids.map(canonicalPlayerId => ({ canonicalPlayerId, tierId: snapshot.assignments[canonicalPlayerId] })) } : {}) },
          });
          validateOrderResponse(response, setId, snapshot.ids, snapshot.revision);
          validateTierResponse(response, snapshot);
          if (owner.current.generation === generation && universeConflict.current) {
            throw new Error("The player list changed while saving. Reload saved order to verify the server order.");
          }
          if (!stillOwner()) return;
          client.setQueryData(getGetRankingSetQueryKey(setId), response);
          if (queued.current === generation && current.current && current.current !== snapshot) {
            // More moves happened while saving: send them on top of the new revision.
            update({ ...current.current, revision: response.set.revision, pending: true });
            continue;
          }
          update(null);
          return;
        } catch (error) {
          update({ ...(current.current ?? snapshot), pending: false, locked: false, dirty: true, error: errorMessage(error) });
          return;
        }
      }
    } finally {
      if (inFlight.current === generation) inFlight.current = null;
      if (queued.current === generation) queued.current = null;
    }
  };
  const move = (visible: string[], id: string, target: number) => {
    if (current.current?.locked || universeConflict.current || !data) return;
    const base = current.current ?? {
      ...readTierOrder(data), revision: data.set.revision,
      dirty: false, pending: false, error: null,
      metadata: new Map(data.entries.map(entry => [entry.canonicalPlayerId, entry])),
    };
    // A click handled before React re-rendered still carries the previous
    // visible order. Skip it rather than reporting an invalid reorder.
    const shown = new Set(visible);
    const visibleNow = base.ids.filter(item => shown.has(item));
    if (visibleNow.length === visible.length && visibleNow.some((item, index) => item !== visible[index])) return;
    try {
      const next = moveList(base, visible, id, target);
      const { ids } = next;
      if (ids.every((value, index) => value === base.ids[index])) return;
      void save({ ...base, ...next, dirty: true });
    } catch (error) {
      update({ ...base, error: getApiErrorMessage(error, "Invalid order.") });
    }
  };
  const editTiers = (operation: (base: TierOrder) => TierOrder) => {
    if (current.current?.locked || universeConflict.current || !data) return;
    const base: Draft = current.current ?? { ...readTierOrder(data), revision: data.set.revision,
      dirty: false, pending: false, error: null, metadata: new Map(data.entries.map(e => [e.canonicalPlayerId, e])) };
    try {
      const next = operation(base);
      if (JSON.stringify([next.ids, next.tiers, next.assignments]) === JSON.stringify([base.ids, base.tiers, base.assignments])) return;
      void save({ ...base, ...next, dirty: true });
    } catch (error) { update({ ...base, error: getApiErrorMessage(error, "Invalid tier edit.") }); }
  };
  const manageTier = (action: "add" | "rename" | "delete" | "up" | "down", id?: string, name?: string) => editTiers(base => {
    const tiers: Tier[] = [...(base.tiers ?? [])];
    const index = tiers.findIndex(t => t.id === id);
    if (action === "add") tiers.push({ id: crypto.randomUUID(), name: name?.trim() || "New tier" });
    else {
      if (index < 0) throw new Error("Tier not found.");
      if (action === "rename") {
        if (!name?.trim()) throw new Error("Tier name cannot be empty.");
        tiers[index] = { ...tiers[index], name: name.trim() };
      } else if (action === "delete") {
        if (base.ids.some(player => base.assignments[player] === id)) throw new Error("Move all players out before deleting this tier.");
        tiers.splice(index, 1);
      } else {
        return reorderTierSeparator(base, id!, action === "up" ? -1 : 1);
      }
    }
    return { ...base, tiers };
  });
  const reload = async () => {
    if (current.current?.pending) return;
    if (current.current?.dirty && !window.confirm("Reload saved order? Your local unsaved changes will be lost.")) return;
    const previous = current.current;
    if (!data) return;
    update({ ...(previous ?? {
      ...readTierOrder(data), revision: data.set.revision, dirty: false, error: null,
      metadata: new Map(data.entries.map(entry => [entry.canonicalPlayerId, entry])),
    }), pending: true, locked: true });
    try {
      const response = await refetch();
      if (response.error) throw response.error;
      validateOrderResponse(response.data, setId);
      client.setQueryData(getGetRankingSetQueryKey(setId), response.data);
      update(null);
    } catch (error) {
      update({ ...current.current!, ...previous, pending: false, locked: false, error: getApiErrorMessage(error, "Unable to reload saved order.") });
    }
  };
  if (draft?.dirty && data) {
    const incoming = Array.isArray(data.entries) ? data.entries : [];
    const incomingIds = new Set(incoming.map(entry => entry?.canonicalPlayerId));
    if (data.set?.id !== setId || incoming.length !== draft.ids.length ||
        incomingIds.size !== draft.ids.length || draft.ids.some(id => !incomingIds.has(id))) {
      universeConflict.current = true;
    }
  }
  const entries = draft
    ? draft.ids.map((id, index) => ({ ...draft.metadata.get(id)!, canonicalPlayerId: id, rank: index + 1, tierId: draft.assignments[id] }))
    : data?.entries ?? [];
  return {
    tiers: draft ? draft.tiers : data?.set.tiers ?? null,
    initialize: () => editTiers(initializeTiers),
    generateTiers: () => editTiers(generateTierAssignments),
    manageTier,
    moveTier: (visible: string[], id: string, tier: string | null, target: string | null = null, after = false) =>
      editTiers(base => moveTierPlayer(base, visible, id, tier, target, after)),
    moveBoundary: (tierId: string, beforePlayerId: string | null) =>
      editTiers(base => moveTierBoundary(base, tierId, beforePlayerId)),
    shiftBoundary: (tierId: string, direction: -1 | 1) =>
      editTiers(base => shiftTierBoundary(base, tierId, direction)),
    entries, dirty: draft?.dirty ?? false, pending: draft?.pending ?? false,
    /** Editing is only blocked while the saved order reloads, never during a save. */
    locked: draft?.locked ?? false, conflict: universeConflict.current,
    error: universeConflict.current
      ? "The players in this ranking changed elsewhere. Your complete local order has been retained. Reload saved order to use the current player list; reloading discards your local changes."
      : draft?.error,
    /** Live, read-only check for async callers holding an older render's order object. */
    isCleanAndIdle: () => !current.current?.dirty && !current.current?.pending && !universeConflict.current,
    move, reload, retry: () => { if (current.current?.dirty && !current.current.pending && !universeConflict.current) void save(current.current); },
  };
}