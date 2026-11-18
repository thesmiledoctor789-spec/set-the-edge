import React from "react";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initializeTiers, moveList, moveTierPlayer, readTierOrder, validateTierResponse, type TierOrder } from "@/components/rankings/ranking-tiers";
import { RankingsBoard } from "@/components/rankings/RankingsBoard";

const api = vi.hoisted(() => ({ save: vi.fn(), get: vi.fn() }));
vi.mock("@workspace/api-client-react", () => ({
  useGetPlayerHeadshots: () => ({ data: { headshots: [] } }),
  getGetPlayerHeadshotsQueryKey: () => ["/api/player-headshots"],
  useSaveRankingSetOrder: () => ({ mutateAsync: api.save }),
    usePublishRankingSet: () => ({ mutateAsync: vi.fn(), isPending: false, isError: false }),
    useGetRankingPublicationStatus: () => ({ data: { status: "created", canPublish: true }, refetch: vi.fn() }),
    getGetRankingPublicationStatusQueryKey: (id) => ["pubStatus", id],
    getGetRankingPlayerHistoryQueryKey: (id, playerId) => ["history", id, playerId],
    useGetRankingPlayerHistory: () => ({ data: { history: [] }, isLoading: false }),
    useGetRankingPlayerHistoricalStats: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),

  getGetRankingSetQueryKey: (id: string) => ["ranking", id],
  useGetRankingSet: (id: string) => useQuery({ queryKey: ["ranking", id], queryFn: () => api.get(id) }),
}));
const fixture = (tiers: any = [{ id: "s", name: "S" }, { id: "a", name: "A" }, { id: "empty", name: "Empty" }]) => ({
  set: { id: "one", name: "Rankings", mode: "DRAFT", season: 2026, scoringFormat: "PPR", revision: 1, tiers },
  entries: ["q", "r", "w", "b", "t"].map((id, i) => ({
    canonicalPlayerId: id, playerName: `Player ${id}`, rank: i + 1,
    position: ["QB", "RB", "WR", "RB", "TE"][i], team: "DET", marketValue: 24,
    tierId: tiers === null || !tiers.length ? null : i < 3 ? "s" : "a",
  })),
});
let client: QueryClient;
let saved: any;
const ids = () => [...document.querySelectorAll("[data-player-id]")].map(e => e.getAttribute("data-player-id"));
const done = async () => waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved order"));
async function setup(value = fixture()) {
  saved = value;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  render(<QueryClientProvider client={client}><RankingsBoard setId="one" /></QueryClientProvider>);
  await screen.findByText("Player q");
}
const tiers = () => fireEvent.click(screen.getByRole("button", { name: "Tiers", exact: true }));
beforeEach(() => {
  api.get.mockImplementation(async () => saved);
  api.save.mockImplementation(async ({ data }: any) => {
    saved = {
      set: { ...saved.set, revision: data.expectedRevision + 1, ...(data.tiers ? { tiers: data.tiers } : {}) },
      entries: data.canonicalPlayerIds.map((id: string, index: number) => ({
        ...saved.entries.find((e: any) => e.canonicalPlayerId === id), rank: index + 1,
        tierId: data.tierAssignments?.find((a: any) => a.canonicalPlayerId === id).tierId ?? null,
      })),
    };
    return saved;
  });
});
afterEach(() => { cleanup(); client?.clear(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("shared tier order policy", () => {
  const base = (): TierOrder => readTierOrder(fixture() as any);
  it("creates deterministic five contiguous groups once and does not mutate input", () => {
    const value = readTierOrder(fixture(null) as any);
    const initialized = initializeTiers(value);
    expect(initialized.tiers?.map(t => t.name)).toEqual(["S", "A", "B", "C", "D"]);
    expect(initialized.ids.map(id => initialized.assignments[id])).toEqual([null, null, null, null, null]);
    expect(initializeTiers(initialized)).toBe(initialized);
    expect(value.tiers).toBeNull();
  });
  it("never recreates deliberately empty tiers, including empty rankings", () => {
    const empty = { ids: [], tiers: [], assignments: {} };
    expect(initializeTiers(empty)).toBe(empty);
    expect(initializeTiers({ ...empty, tiers: null }).tiers).toHaveLength(5);
  });
  it("treats orphan incoming assignments as unassigned", () => {
    const data = fixture(null); data.entries[0].tierId = "orphan";
    expect(readTierOrder(data as any).assignments.q).toBeNull();
  });
  it("same-tier filtered moves preserve hidden exact slots", () => {
    const state = base();
    expect(moveTierPlayer(state, ["q", "w"], "w", "s", "q").ids).toEqual(["w", "r", "q", "b", "t"]);
    expect(moveTierPlayer(state, ["q", "w"], "q", "s").ids).toEqual(["w", "r", "q", "b", "t"]);
    expect(state.ids).toEqual(["q", "r", "w", "b", "t"]);
  });
  it("cross-tier insertion has deterministic before, after and full-tier append", () => {
    const state = base();
    expect(moveTierPlayer(state, ["r", "b"], "b", "s", "r").ids).toEqual(["q", "b", "r", "w", "t"]);
    expect(moveTierPlayer(state, ["r", "b"], "b", "s", "r", true).ids).toEqual(["q", "r", "b", "w", "t"]);
    const moved = moveTierPlayer(state, ["r", "b"], "b", "s");
    expect(moved.ids).toEqual(["q", "r", "w", "b", "t"]);
    expect(moved.assignments).toEqual({ q: "s", r: "s", w: "s", b: "s", t: "a" });
  });
  it("moves to empty tiers and unassigned tail without losing players", () => {
    const moved = moveTierPlayer(base(), base().ids, "q", "empty");
    expect(moved.ids).toEqual(["r", "w", "b", "t", "q"]);
    expect(moveTierPlayer(base(), base().ids, "q", null).ids).toEqual(moved.ids);
  });
  it("List cross-tier moves change only the moved player's membership under filtering", () => {
    const moved = moveList(base(), ["r", "b"], "b", 0);
    expect(moved.ids).toEqual(["q", "b", "r", "w", "t"]);
    expect(moved.assignments).toEqual({ q: "s", b: "s", w: "s", r: "s", t: "a" });
    const down = moveList(base(), ["r", "b"], "r", 1);
    expect(down.ids).toEqual(["q", "w", "b", "r", "t"]);
    expect(down.assignments).toEqual({ q: "s", r: "a", w: "s", b: "a", t: "a" });
  });
  it("List same-tier moves keep hidden slots and all assignments", () => {
    const state = base();
    const moved = moveList(state, ["q", "w"], "w", 0);
    expect(moved.ids).toEqual(["w", "r", "q", "b", "t"]);
    expect(moved.assignments).toEqual(state.assignments);
  });
  it("List transfers to and from the unassigned tail without changing other assignments", () => {
    const state = base();
    state.assignments.t = null;
    const intoTier = moveList(state, state.ids, "t", 3);
    expect(intoTier.assignments).toEqual({ ...state.assignments, t: "a" });
    const intoTail = moveList(state, state.ids, "b", 4);
    expect(intoTail.assignments).toEqual({ ...state.assignments, b: null });
  });
  it("rejects invalid moves and malformed tier save echoes", () => {
    expect(() => moveTierPlayer(base(), ["r"], "r", "missing")).toThrow();
    expect(() => moveTierPlayer(base(), ["r"], "q", "s")).toThrow();
    const bad = fixture(); bad.entries[0].tierId = null;
    expect(() => validateTierResponse(bad as any, base())).toThrow(/invalid tier/);
    expect(() => validateTierResponse(fixture([]) as any, base())).toThrow(/invalid tier/);
  });
});

describe("tier editor integrated with the one ranking draft", () => {
  it("List arrow promotion grows the destination tier and survives reload without demoting anyone", async () => {
    await setup();
    fireEvent.click(screen.getByLabelText("Move Player b up")); await done();
    expect(saved.entries.map((e: any) => [e.canonicalPlayerId, e.tierId])).toEqual([
      ["q", "s"], ["r", "s"], ["b", "s"], ["w", "s"], ["t", "a"],
    ]);
    fireEvent.click(screen.getByText("Reload saved order")); await done();
    tiers();
    expect(within(screen.getByRole("region", { name: "Tier S" })).getByText("Player w")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Tier S" })).getByText("Player b")).toBeTruthy();
  });
  it.each([false, true])("List boundary drag transfers membership without changing order (demote=%s)", async (demote) => {
    await setup();
    const source = document.querySelector(`[data-player-id="${demote ? "w" : "b"}"]`)!;
    const target = document.querySelector(`[data-player-id="${demote ? "b" : "w"}"]`)!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 100, height: 40 } as DOMRect);
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(source, { dataTransfer: transfer });
    const over = createEvent.dragOver(target, { dataTransfer: transfer });
    Object.defineProperty(over, "clientY", { value: demote ? 105 : 135 });
    fireEvent(target, over);
    fireEvent.drop(target, { dataTransfer: transfer });
    await waitFor(() => expect(api.save).toHaveBeenCalledOnce()); await done();
    expect(ids()).toEqual(["q", "r", "w", "b", "t"]);
    expect(saved.entries.map((e: any) => e.tierId)).toEqual(demote
      ? ["s", "s", "a", "a", "a"] : ["s", "s", "s", "s", "a"]);
    fireEvent.click(screen.getByText("Reload saved order")); await done();
    expect(ids()).toEqual(["q", "r", "w", "b", "t"]);
  });
  it("toggles without reloading, preserves search and default initializes only once", async () => {
    await setup(fixture(null));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Player r" } });
    tiers(); await done();
    expect(api.save).toHaveBeenCalledOnce();
    expect(ids()).toEqual(["r"]);
    fireEvent.click(screen.getByRole("button", { name: "List", exact: true }));
    tiers(); await done();
    expect(api.get).toHaveBeenCalledOnce(); expect(api.save).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Reload saved order")); await done();
    expect(api.save).toHaveBeenCalledOnce();
    expect(saved.set.tiers.map((t: any) => t.name)).toEqual(["S", "A", "B", "C", "D"]);
  });
  it("does not initialize intentionally empty configuration", async () => {
    await setup(fixture([])); tiers();
    expect(api.save).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Tier Unassigned" })).toBeTruthy();
  });
  it("adds, renames and deletes an empty tier, preserving config after reload", async () => {
    await setup(); tiers();
    fireEvent.click(screen.getByRole("button", { name: "Add Tier" })); await done();
    vi.spyOn(window, "prompt").mockReturnValue("Flex");
    fireEvent.click(screen.getByLabelText("Rename tier New tier")); await done();
    fireEvent.click(screen.getByText("Reload saved order")); await done();
    expect(screen.getByRole("region", { name: "Tier Flex" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Delete tier Flex")); await done();
    expect(screen.queryByRole("region", { name: "Tier Flex" })).toBeNull();
  });
  it("prevents deleting populated tiers even when every member is hidden", async () => {
    await setup(); tiers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "No match" } });
    expect(screen.getByLabelText("Delete tier S").hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Add Tier" }).hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByLabelText("Delete tier S"));
    expect(api.save).not.toHaveBeenCalled();
  });
  it("moves whole tiers including hidden players and persists order", async () => {
    await setup(); tiers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "RB" } });
    fireEvent.click(screen.getByLabelText("Move tier A up")); await done();
    expect(saved.entries.map((e: any) => e.canonicalPlayerId)).toEqual(["q", "r", "w", "b", "t"]);
    expect(saved.set.tiers.map((t: any) => t.name)).toEqual(["A", "S", "Empty"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Reload saved order")); await done();
    expect(ids()).toEqual(["q", "r", "w", "b", "t"]);
  });
  it("same-tier accessible arrows and cross-tier select share canonical order with List", async () => {
    await setup(); tiers();
    fireEvent.click(screen.getByLabelText("Move Player w up")); await done();
    expect(ids()).toEqual(["q", "w", "r", "b", "t"]);
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(document.querySelector('[data-player-id="t"]')!, { dataTransfer: transfer });
    fireEvent.drop(screen.getByText("S").closest('.group')!, { dataTransfer: transfer }); await done();
    expect(ids()).toEqual(["q", "w", "r", "t", "b"]);
    fireEvent.click(screen.getByRole("button", { name: "List", exact: true }));
    expect(ids()).toEqual(["q", "w", "r", "t", "b"]);
    expect(ids()).toHaveLength(5);
    fireEvent.click(screen.getByLabelText("Move Player b up")); await done();
    tiers();
    expect(within(screen.getByRole("region", { name: "Tier S" })).getByText("Player b")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Tier S" })).getByText("Player t")).toBeTruthy();
    expect(saved.entries.every((e: any) => e.tierId === "s")).toBe(true);
    expect(saved.entries.map((e: any) => e.rank)).toEqual([1, 2, 3, 4, 5]);
  });
  it("filtered RB cross-tier moves preserve QB WR TE membership and market values", async () => {
    await setup(); tiers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "RB" } });
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(document.querySelector('[data-player-id="b"]')!, { dataTransfer: transfer });
    fireEvent.drop(screen.getByText("S").closest('.group')!, { dataTransfer: transfer }); await done();
    expect(saved.entries.filter((e: any) => ["q", "w", "t"].includes(e.canonicalPlayerId)).map((e: any) => [e.canonicalPlayerId, e.tierId, e.marketValue])).toEqual([["q", "s", 24], ["w", "s", 24], ["t", "a", 24]]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    expect(ids()).toHaveLength(5);
  });
  it.each([[409, /changed elsewhere/], [403, /access was denied/], [500, /Unable to save/]])("retains ALL tier state after %s and retries same revision", async (status, message) => {
    await setup(); tiers(); api.save.mockRejectedValue({ status });
    vi.spyOn(window, "prompt").mockReturnValue("Elite");
    fireEvent.click(screen.getByLabelText("Rename tier S"));
    await screen.findByText(message as RegExp);
    expect(screen.getByRole("region", { name: "Tier Elite" })).toBeTruthy();
    fireEvent.click(screen.getByText("Retry save"));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    expect(api.save.mock.calls[1][0].data.expectedRevision).toBe(1);
    expect(api.save.mock.calls[1][0].data.tiers[0].name).toBe("Elite");
  });
  it("failed initialization stays local and switching views does not reinitialize", async () => {
    await setup(fixture(null)); api.save.mockRejectedValue(new Error("Offline"));
    tiers(); await screen.findByText("Offline");
    const first = api.save.mock.calls[0][0].data;
    fireEvent.click(screen.getByRole("button", { name: "List", exact: true })); tiers();
    expect(api.save).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Retry save"));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    expect(api.save.mock.calls[1][0].data).toEqual(first);
  });
  it("rejects a success response that loses tier names even when IDs match", async () => {
    await setup(); tiers();
    api.save.mockImplementation(async ({ data }: any) => ({ ...saved, set: { ...saved.set, revision: data.expectedRevision + 1 } }));
    vi.spyOn(window, "prompt").mockReturnValue("Elite");
    fireEvent.click(screen.getByLabelText("Rename tier S"));
    await screen.findByText(/invalid tier configuration/);
    expect(screen.getByRole("region", { name: "Tier Elite" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Unsaved changes");
  });
  it("keeps one save in flight and leaves the board editable while saving", async () => {
    await setup(); tiers();
    api.save.mockReturnValue(new Promise(() => {}));
    const add = screen.getByRole("button", { name: "Add Tier" });
    act(() => { add.click(); add.click(); add.click(); });
    expect(api.save).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-player-id="q"]')?.getAttribute("draggable")).toBe("true");
  });
  it("native card drop shows an edge, saves only on drop, and appends on the end zone", async () => {
    await setup(); tiers();
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(document.querySelector('[data-player-id="b"]')!, { dataTransfer: transfer });
    const target = document.querySelector('[data-player-id="r"]')!;
    const over = createEvent.dragOver(target, { dataTransfer: transfer });
    Object.defineProperty(over, "clientX", { value: 0 });
    fireEvent(target, over);
    // UI edge highlighted
    expect(target.style.boxShadow).toContain("inset 3px 0");
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.drop(target, { dataTransfer: transfer }); await done();
    expect(ids()).toEqual(["q", "b", "r", "w", "t"]);
    fireEvent.dragStart(document.querySelector('[data-player-id="q"]')!, { dataTransfer: transfer });
    fireEvent.drop(screen.getByText("A").closest('.group')!, { dataTransfer: transfer }); await done();
    expect(ids()).toEqual(["b", "r", "w", "t", "q"]);
  });
  it("waits for a pending List save before first initialization", async () => {
    await setup(fixture(null));
    let resolve!: (value: any) => void;
    api.save.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    fireEvent.click(screen.getByLabelText("Move Player q down")); tiers();
    expect(api.save).toHaveBeenCalledOnce();
    const next = fixture(null);
    next.entries = [next.entries[1], next.entries[0], ...next.entries.slice(2)].map((entry, i) => ({ ...entry, rank: i + 1 }));
    next.set.revision = 2;
    saved = next;
    await act(async () => resolve(next)); await done();
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(saved.entries[0].canonicalPlayerId).toBe("r");
    expect(saved.set.tiers).toHaveLength(5);
  });
  it("renders backend-copied tier configuration and assignments without reinitializing", async () => {
    const copy = fixture([{ id: "s", name: "Elite" }, { id: "a", name: "Flex" }, { id: "empty", name: "Avoid" }]);
    copy.set.name = "Saved copy";
    await setup(copy); tiers();
    expect(within(screen.getByRole("region", { name: "Tier Elite" })).getByText("Player q")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Tier Flex" })).getByText("Player t")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Tier Avoid" })).toBeTruthy();
    expect(api.save).not.toHaveBeenCalled();
    expect(ids()).toEqual(["q", "r", "w", "b", "t"]);
  });
  it("preserves local tier config and assignments across background refresh and failed reload", async () => {
    await setup(); tiers();
    api.save.mockRejectedValue(new Error("Offline"));
    const transfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(document.querySelector('[data-player-id="t"]')!, { dataTransfer: transfer });
    fireEvent.drop(screen.getByText("S").closest('.group')!, { dataTransfer: transfer });
    await screen.findByText("Offline");
    const background = fixture(); background.set.tiers[0].name = "Remote";
    await act(async () => client.setQueryData(["ranking", "one"], background));
    expect(screen.queryByRole("region", { name: "Tier Remote" })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Tier S" })).getByText("Player t")).toBeTruthy();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    api.get.mockRejectedValue(new Error("Reload failed"));
    fireEvent.click(screen.getByText("Reload saved order"));
    await screen.findByText("Reload failed");
    expect(within(screen.getByRole("region", { name: "Tier S" })).getByText("Player t")).toBeTruthy();
  });
});