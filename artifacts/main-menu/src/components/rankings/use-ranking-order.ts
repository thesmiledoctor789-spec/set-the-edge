import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetRankingSetQueryKey, useSaveRankingSetOrder, type RankingSetResponse, type RankingSetEntry } from "@workspace/api-client-react";
import { getApiErrorMessage } from "@/lib/api-errors";
import { reorderVisible, validateOrderResponse } from "./ranking-order";

export interface OrderStatus { dirty: boolean; pending: boolean }
interface Draft extends OrderStatus {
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
  const save = async (next: Draft) => {
    update({ ...next, pending: true, error: null });
    try {
      const response = await mutation.mutateAsync({
        id: setId, data: { expectedRevision: next.revision, canonicalPlayerIds: next.ids },
      });
      validateOrderResponse(response, setId, next.ids, next.revision);
      if (owner.current.generation === generation && universeConflict.current) {
        throw new Error("The player list changed while saving. Reload saved order to verify the server order.");
      }
      client.setQueryData(getGetRankingSetQueryKey(setId), response);
      update(null);
    } catch (error) {
      const status = (error as { status?: number })?.status;
      const message = status === 409
        ? "This ranking changed elsewhere. Your local order is unsaved. Reload the saved order to use the latest revision; reloading discards your local changes."
        : status === 401 || status === 403
          ? "Your session expired or access was denied. Sign in again, then retry. Your local order is unsaved."
          : status === 404
            ? "This ranking set was deleted or is no longer available. Your local order is unsaved."
            : getApiErrorMessage(error, "Unable to save the ranking. Please retry.");
      update({ ...next, pending: false, dirty: true, error: message });
    }
  };
  const move = (visible: string[], id: string, target: number) => {
    if (current.current?.pending || universeConflict.current || !data) return;
    const base = current.current ?? {
      ids: data.entries.map(entry => entry.canonicalPlayerId), revision: data.set.revision,
      dirty: false, pending: false, error: null,
      metadata: new Map(data.entries.map(entry => [entry.canonicalPlayerId, entry])),
    };
    try {
      const ids = reorderVisible(base.ids, visible, id, target);
      if (ids.every((value, index) => value === base.ids[index])) return;
      void save({ ...base, ids, dirty: true });
    } catch (error) {
      update({ ...base, error: getApiErrorMessage(error, "Invalid order.") });
    }
  };
  const reload = async () => {
    if (current.current?.pending) return;
    if (current.current?.dirty && !window.confirm("Reload saved order? Your local unsaved changes will be lost.")) return;
    const previous = current.current;
    if (!data) return;
    update({ ...(previous ?? {
      ids: data.entries.map(e => e.canonicalPlayerId), revision: data.set.revision, dirty: false, error: null,
      metadata: new Map(data.entries.map(entry => [entry.canonicalPlayerId, entry])),
    }), pending: true });
    try {
      const response = await refetch();
      if (response.error) throw response.error;
      validateOrderResponse(response.data, setId);
      client.setQueryData(getGetRankingSetQueryKey(setId), response.data);
      update(null);
    } catch (error) {
      update({ ...current.current!, ...previous, pending: false, error: getApiErrorMessage(error, "Unable to reload saved order.") });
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
    ? draft.ids.map((id, index) => ({ ...draft.metadata.get(id)!, canonicalPlayerId: id, rank: index + 1 }))
    : data?.entries ?? [];
  return {
    entries, dirty: draft?.dirty ?? false, pending: draft?.pending ?? false, conflict: universeConflict.current,
    error: universeConflict.current
      ? "The players in this ranking changed elsewhere. Your complete local order has been retained. Reload saved order to use the current player list; reloading discards your local changes."
      : draft?.error,
    move, reload, retry: () => { if (current.current?.dirty && !current.current.pending && !universeConflict.current) void save(current.current); },
  };
}