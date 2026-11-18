import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

type SaveArgs = { id: string; data: { expectedRevision: number; canonicalPlayerIds: string[] } };
const calls: Array<{ args: SaveArgs; resolve: (value: unknown) => void; reject: (error: unknown) => void }> = [];
const mutateAsync = vi.fn((args: SaveArgs) => new Promise((resolve, reject) => { calls.push({ args, resolve, reject }); }));

vi.mock("@workspace/api-client-react", () => ({
  getGetRankingSetQueryKey: (id: string) => ["ranking-set", id],
  useSaveRankingSetOrder: () => ({ mutateAsync }),
}));

import { useRankingOrder } from "../use-ranking-order";

function response(ids: string[], revision: number) {
  return {
    set: { id: "set-1", revision, tiers: null },
    entries: ids.map((canonicalPlayerId, index) => ({ canonicalPlayerId, rank: index + 1, tierId: null, playerName: canonicalPlayerId })),
  };
}

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const data = response(["a", "b", "c", "d"], 1);
  return renderHook(() => useRankingOrder("set-1", data as never, async () => ({ data: data as never })), { wrapper });
}

describe("useRankingOrder background saves", () => {
  beforeEach(() => { calls.length = 0; mutateAsync.mockClear(); });

  it("keeps editing unlocked while a save is in flight", () => {
    const { result } = setup();
    act(() => result.current.move(["a", "b", "c", "d"], "d", 0));
    expect(result.current.pending).toBe(true);
    expect(result.current.locked).toBe(false);
    expect(result.current.entries.map(e => e.canonicalPlayerId)).toEqual(["d", "a", "b", "c"]);

    // A second move is applied immediately instead of being ignored.
    act(() => result.current.move(["d", "a", "b", "c"], "c", 1));
    expect(result.current.entries.map(e => e.canonicalPlayerId)).toEqual(["d", "c", "a", "b"]);
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("sends queued moves as one follow-up save on the new revision", async () => {
    const { result } = setup();
    act(() => result.current.move(["a", "b", "c", "d"], "d", 0));
    act(() => result.current.move(["d", "a", "b", "c"], "c", 1));
    act(() => result.current.move(["d", "c", "a", "b"], "b", 2));

    await act(async () => { calls[0].resolve(response(["d", "a", "b", "c"], 2)); });
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
    expect(calls[1].args.data).toMatchObject({ expectedRevision: 2, canonicalPlayerIds: ["d", "c", "b", "a"] });
    expect(result.current.pending).toBe(true);

    await act(async () => { calls[1].resolve(response(["d", "c", "b", "a"], 3)); });
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.dirty).toBe(false);
    expect(mutateAsync).toHaveBeenCalledTimes(2);
  });

  it("keeps the latest local order when a save fails", async () => {
    const { result } = setup();
    act(() => result.current.move(["a", "b", "c", "d"], "d", 0));
    act(() => result.current.move(["d", "a", "b", "c"], "c", 1));
    await act(async () => { calls[0].reject(Object.assign(new Error("conflict"), { status: 409 })); });
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.dirty).toBe(true);
    expect(result.current.error).toMatch(/changed elsewhere/);
    expect(result.current.entries.map(e => e.canonicalPlayerId)).toEqual(["d", "c", "a", "b"]);
  });
});
