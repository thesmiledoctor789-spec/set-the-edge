import React from "react";
import { act, cleanup, createEvent, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reorderVisible, validateOrderResponse } from "@/components/rankings/ranking-order";
import { useRankingOrder } from "@/components/rankings/use-ranking-order";

const api = vi.hoisted(() => ({ save: vi.fn(), get: vi.fn(), sets: [] as any[] }));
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
  getListRankingSetsQueryKey: () => ["rankings"],
  useGetRankingSet: (id: string) => useQuery({ queryKey: ["ranking", id], queryFn: () => api.get(id) }),
  useListRankingSets: () => ({ data: { sets: api.sets }, refetch: vi.fn() }),
  useGetBackgroundLeagueSync: () => ({ data: undefined }),
  getGetBackgroundLeagueSyncQueryKey: () => ["/api/leagues/background-sync"],
}));
vi.mock("@clerk/react", () => ({ useAuth: () => ({ userId: "u1", isLoaded: true }) }));
vi.mock("@/components/rankings/CreateRankingDialog", () => ({
  CreateRankingDialog: ({ open }: any) => open ? <div>Create dialog</div> : null,
}));
vi.mock("@/components/rankings/RankingSetSelector", () => ({
  RankingSetSelector: ({ activeSetId, onChange, sets }: any) => <select aria-label="Ranking set" value={activeSetId} onChange={e => onChange(e.target.value)}>
    {sets.map((set: any) => <option key={set.id} value={set.id}>{set.name}</option>)}
  </select>,
}));
import { RankingsWorkspace } from "@/components/rankings/RankingsWorkspace";

const response = (ids = ["a", "b", "c", "d"], revision = 1, id = "one") => ({
  set: { id, name: id, revision, mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
  entries: ids.map((canonicalPlayerId, index) => ({
    canonicalPlayerId, rank: index + 1, playerName: `Player ${canonicalPlayerId}`,
    position: canonicalPlayerId === "a" || canonicalPlayerId === "c" ? "RB" : canonicalPlayerId === "b" ? "QB" : "WR",
    team: canonicalPlayerId === "a" || canonicalPlayerId === "c" ? "DET" : "BUF",
    marketValue: 24, tierId: null, note: null, valueStatus: "PROVIDER_VALUE",
  })),
});
let client: QueryClient;
const rows = () => [...document.querySelectorAll("[data-player-id]")].map(row => row.getAttribute("data-player-id"));
async function setup(onRender: React.ProfilerOnRenderCallback = () => {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  render(<React.Profiler id="rankings" onRender={onRender}><QueryClientProvider client={client}><RankingsWorkspace /></QueryClientProvider></React.Profiler>);
  await screen.findByText("Player a");
}
beforeEach(() => {
  api.sets = [response().set, response(["d", "c", "b", "a"], 1, "two").set];
  api.get.mockImplementation(async (id: string) => id === "one" ? response() : response(["d", "c", "b", "a"], 1, "two"));
  api.save.mockImplementation(async ({ id, data }: any) => response(data.canonicalPlayerIds, data.expectedRevision + 1, id));
});
afterEach(() => { cleanup(); client?.clear(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("switches market comparison to positional ranks without search renumbering", async () => {
  const fixture = response();
  fixture.entries.forEach((entry, i) => Object.assign(entry, { tierId: "s", marketRank: 10 + i, marketPositionRank: 6 }));
  api.get.mockResolvedValue(fixture);
  await setup();
  fireEvent.click(screen.getByRole("switch", { name: /Compare to Market/ }));
  fireEvent.change(screen.getByLabelText("Market comparison basis"), { target: { value: "position" } });
  fireEvent.change(screen.getByLabelText("Search players"), { target: { value: "Player c" } });
  expect(screen.getAllByTitle("You: RB2 · Market: RB6")[0].textContent).toBe("+4");
  fireEvent.change(screen.getByLabelText("Sort rankings"), { target: { value: "difference" } });
  expect(rows()).toEqual(["c"]);
  expect(api.save).not.toHaveBeenCalled();
});

describe("filter-safe order helper", () => {
  it("moves top-bottom, bottom-top, middle, repeatedly without mutating source", () => {
    const full = ["a", "b", "c", "d"];
    const bottom = reorderVisible(full, full, "a", 3);
    expect(bottom).toEqual(["b", "c", "d", "a"]);
    const top = reorderVisible(bottom, bottom, "a", 0);
    expect(top).toEqual(full);
    expect(reorderVisible(top, top, "d", 1)).toEqual(["a", "d", "b", "c"]);
    expect(full).toEqual(["a", "b", "c", "d"]);
  });
  it("preserves all hidden slots under position and search subsets", () => {
    expect(reorderVisible(["q", "a", "w", "b", "t"], ["a", "b"], "b", 0)).toEqual(["q", "b", "w", "a", "t"]);
    expect(reorderVisible(["a", "b", "c", "d"], ["a", "d"], "a", 1)).toEqual(["d", "b", "c", "a"]);
  });
  it.each([
    [["a", "a"], ["a"], "a", 0], [["a", "b"], ["a", "a"], "a", 0],
    [["a"], ["x"], "x", 0], [["a"], ["a"], "x", 0],
    [["a"], ["a"], "a", 1], [["a", "b"], ["b", "a"], "a", 0],
  ])("rejects invalid operation %j", (full, visible, id, target) => {
    expect(() => reorderVisible(full as string[], visible as string[], id as string, target as number)).toThrow();
  });
  it("rejects duplicate, wrong order, wrong set, wrong revision and noncontiguous response", () => {
    for (const invalid of [response(["a", "a"]), response(["b", "a"], 2), response(["a", "b"], 2, "other"), response(["a", "b"], 1),
      { ...response(["a", "b"], 2), entries: response(["a", "b"], 2).entries.map(e => ({ ...e, rank: 9 })) }]) {
      expect(() => validateOrderResponse(invalid, "one", ["a", "b"], 1)).toThrow();
    }
  });
  it.each([null, undefined, "invalid", {}, [null], [undefined], ["a"], [42], [[]]])("rejects malformed entries %j with an explicit validation error", entries => {
    expect(() => validateOrderResponse({ ...response(), entries }, "one"))
      .toThrow("The server returned an invalid ranking order");
  });
});

describe("rankings autosave UI", () => {
  it("click a player, then click another to drop them in that spot (up, down, cancel)", async () => {
    await setup();
    // Move down: a takes d's spot.
    fireEvent.click(screen.getByRole("button", { name: "Pick up Player a to move" }));
    expect(screen.getByTestId("ranking-move-banner").textContent).toContain("Moving Player a");
    fireEvent.click(screen.getByRole("button", { name: "Place Player a at Player d's spot" }));
    await waitFor(() => expect(rows()).toEqual(["b", "c", "d", "a"]));
    expect(screen.queryByTestId("ranking-move-banner")).toBeNull();
    await waitFor(() => expect(api.save).toHaveBeenLastCalledWith({ id: "one", data: { expectedRevision: 1, canonicalPlayerIds: ["b", "c", "d", "a"] } }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved order"));
    // Move up: a takes b's spot. Clicking the name of a target row places instead of opening details.
    fireEvent.click(screen.getByRole("button", { name: "Pick up Player a to move" }));
    fireEvent.click(screen.getByRole("button", { name: "Player b" }));
    await waitFor(() => expect(rows()).toEqual(["a", "b", "c", "d"]));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved order"));
    // Clicking the same player again, or pressing Escape, cancels.
    const calls = api.save.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Pick up Player c to move" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel moving Player c" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick up Player c to move" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("ranking-move-banner")).toBeNull();
    expect(rows()).toEqual(["a", "b", "c", "d"]);
    expect(api.save.mock.calls.length).toBe(calls);
  });
  it("moves down/up, sends full permutation with advancing revision and preserves market values", async () => {
    await setup();
    const down = screen.getByRole("button", { name: "Move Player a down" });
    down.focus(); expect(document.activeElement).toBe(down);
    fireEvent.click(down);
    await waitFor(() => expect(rows()).toEqual(["b", "a", "c", "d"]));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved order"));
    expect(api.save).toHaveBeenLastCalledWith({ id: "one", data: { expectedRevision: 1, canonicalPlayerIds: ["b", "a", "c", "d"] } });
    fireEvent.click(screen.getByRole("button", { name: "Move Player a up" }));
    await waitFor(() => expect(api.save).toHaveBeenLastCalledWith({ id: "one", data: { expectedRevision: 2, canonicalPlayerIds: ["a", "b", "c", "d"] } }));
    expect(client.getQueryData<any>(["ranking", "one"]).entries.map((e: any) => e.rank)).toEqual([1, 2, 3, 4]);
  });
  it.each([
    ["a", "d", 10, ["b", "c", "d", "a"]],
    ["d", "a", 0, ["d", "a", "b", "c"]],
    ["a", "c", 0, ["b", "a", "c", "d"]],
  ])("dragover never saves; drop moves %s onto %s", async (source, destination, clientY, expected) => {
    await setup();
    const first = document.querySelector(`[data-player-id="${source}"]`)!;
    const last = document.querySelector(`[data-player-id="${destination}"]`)!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(first, { dataTransfer });
    const over = createEvent.dragOver(last, { dataTransfer });
    Object.defineProperty(over, "clientY", { value: clientY });
    fireEvent(last, over);
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.drop(last, { dataTransfer });
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    expect(api.save.mock.calls[0][0].data.canonicalPlayerIds).toEqual(expected);
    expect(rows()).toEqual(expected);
  });
  it.each(["RB", "DET"])("saves all IDs after filtering by %s", async filter => {
    await setup();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: filter } });
    expect(rows()).toEqual(["a", "c"]);
    fireEvent.click(screen.getByRole("button", { name: "Move Player c up" }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith({ id: "one", data: { expectedRevision: 1, canonicalPlayerIds: ["c", "b", "a", "d"] } }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    expect(rows()).toEqual(["c", "b", "a", "d"]);
  });
  it("repeated dragover within the same drop zone does not rerender the board", async () => {
    const commits = vi.fn();
    await setup(commits);
    const source = document.querySelector('[data-player-id="a"]')!;
    const target = document.querySelector('[data-player-id="d"]')!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(source, { dataTransfer });
    const over = (clientY: number) => {
      const event = createEvent.dragOver(target, { dataTransfer });
      Object.defineProperty(event, "clientY", { value: clientY });
      fireEvent(target, event);
    };
    over(0);
    const count = commits.mock.calls.length;
    for (let i = 0; i < 20; i++) over(0);
    expect(commits).toHaveBeenCalledTimes(count);
    expect(api.save).not.toHaveBeenCalled();
    over(10);
    expect(commits.mock.calls.length).toBeGreaterThan(count);
    fireEvent.drop(target, { dataTransfer });
    await waitFor(() => expect(api.save).toHaveBeenCalledOnce());
    expect(api.save.mock.calls[0][0].data.canonicalPlayerIds).toEqual(["b", "c", "d", "a"]);
  });
  it.each([
    [new Error("Network unavailable"), "Network unavailable"],
    [{ status: 409 }, "changed elsewhere"],
    [{ status: 401 }, "session expired"],
    [{ status: 404 }, "deleted"],
    [{ status: 422, data: { error: "Player no longer eligible" } }, "Player no longer eligible"],
    [{ status: 500 }, "Unable to save"],
  ])("retains draft after failure %j and retries original revision", async (failure, text) => {
    api.save.mockRejectedValue(failure);
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Move Player a down" }));
    await screen.findByText(new RegExp(text as string));
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    expect(screen.getByRole("status").textContent).toBe("Unsaved changes");
    await act(async () => { client.setQueryData(["ranking", "one"], response(["d", "c", "b", "a"], 9)); });
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    expect(api.save.mock.calls[1][0].data.expectedRevision).toBe(1);
  });
  it("retains draft for malformed success and confirms before explicit server reload", async () => {
    api.save.mockResolvedValue(response(["a", "a"], 2));
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Move Player a down" }));
    await screen.findByText(/invalid ranking order/);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByText("Reload saved order"));
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    expect(api.get).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    api.get.mockResolvedValue(response(["d", "c", "b", "a"], 7));
    fireEvent.click(screen.getByText("Reload saved order"));
    await waitFor(() => expect(rows()).toEqual(["d", "c", "b", "a"]));
    expect(screen.getByRole("status").textContent).toBe("Saved order");
  });
  it("ignores stale same-tick clicks but keeps editing open while a save is pending", async () => {
    let resolve!: (value: any) => void;
    api.save.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    await setup();
    const button = screen.getByRole("button", { name: "Move Player a down" });
    // Clicks dispatched before React re-renders carry a stale order: only the first applies.
    act(() => { button.click(); button.click(); button.click(); });
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    expect(screen.queryByRole("alert")).toBeNull();
    // The board is not locked while the save runs.
    const again = screen.getByRole("button", { name: "Move Player a down" });
    expect(again.hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("Saving…");
    fireEvent.click(again);
    expect(rows()).toEqual(["b", "c", "a", "d"]);
    expect(api.save).toHaveBeenCalledTimes(1);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.change(screen.getByLabelText("Ranking set"), { target: { value: "two" } });
    expect(confirm).toHaveBeenCalledOnce();
    expect(rows()).toEqual(["b", "c", "a", "d"]);
    // The queued move is sent once the first save returns, on the new revision.
    await act(async () => resolve(response(["b", "a", "c", "d"], 2)));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    expect(api.save.mock.calls[1][0].data).toMatchObject({ expectedRevision: 2, canonicalPlayerIds: ["b", "c", "a", "d"] });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved order"));
    expect(rows()).toEqual(["b", "c", "a", "d"]);
  });
  it("failed explicit reload retains the unsaved order", async () => {
    api.save.mockRejectedValue(new Error("Offline"));
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Move Player a down" }));
    await screen.findByText("Offline");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    api.get.mockRejectedValue(new Error("Reload failed"));
    fireEvent.click(screen.getByText("Reload saved order"));
    await screen.findByText("Reload failed");
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    expect(screen.getByRole("status").textContent).toBe("Unsaved changes");
  });
  it("retains complete names, positions and values when the background player universe changes", async () => {
    api.save.mockRejectedValue(new Error("Offline"));
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Move Player a down" }));
    await screen.findByText("Offline");
    await act(async () => { client.setQueryData(["ranking", "one"], response(["b", "c", "d", "new"], 8)); });
    await screen.findByText(/players in this ranking changed elsewhere/);
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    expect(screen.getByText("Player a")).toBeTruthy();
    expect(screen.queryByText("Player new")).toBeNull();
    expect(screen.getByText(/players in this ranking changed elsewhere/)).toBeTruthy();
    expect(screen.getByText("Retry save").hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Move Player a up" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "RB" } });
    expect(rows()).toEqual(["a", "c"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    // Conflict remains latched even if another refresh restores the original universe.
    await act(async () => { client.setQueryData(["ranking", "one"], response()); });
    expect(screen.getByText(/players in this ranking changed elsewhere/)).toBeTruthy();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    api.get.mockResolvedValue(response(["b", "c", "d", "new"], 8));
    fireEvent.click(screen.getByText("Reload saved order"));
    await waitFor(() => expect(rows()).toEqual(["b", "c", "d", "new"]));
    expect(screen.getByRole("status").textContent).toBe("Saved order");
  });
  it("retains dirty metadata if a background response contains null player entries", async () => {
    api.save.mockRejectedValue(new Error("Offline"));
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Move Player a down" }));
    await screen.findByText("Offline");
    await act(async () => { client.setQueryData(["ranking", "one"], { ...response(), entries: [null] }); });
    await screen.findByText(/players in this ranking changed elsewhere/);
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    expect(screen.getByText("Player a")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Unsaved changes");
    expect(screen.getByText(/players in this ranking changed elsewhere/)).toBeTruthy();
  });
  it("isolates pending request completion when the hook setId changes without a keyed remount", async () => {
    client = new QueryClient();
    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    api.save.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
    const onStatus = vi.fn();
    const { result, rerender } = renderHook(({ id }) => useRankingOrder(id, response(["a", "b"], 1, id) as any, vi.fn(), onStatus), {
      initialProps: { id: "one" },
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    act(() => result.current.move(["a", "b"], "a", 1));
    rerender({ id: "two" });
    expect(result.current.dirty).toBe(false);
    act(() => result.current.move(["a", "b"], "b", 0));
    expect(result.current.pending).toBe(true);
    const calls = onStatus.mock.calls.length;
    await act(async () => resolveFirst(response(["b", "a"], 2, "one")));
    expect(result.current.pending).toBe(true);
    expect(result.current.dirty).toBe(true);
    expect(onStatus).toHaveBeenCalledTimes(calls);
    await act(async () => resolveSecond(response(["b", "a"], 2, "two")));
    expect(result.current.pending).toBe(false);
    expect(result.current.dirty).toBe(false);
    rerender({ id: "one" });
    expect(result.current.dirty).toBe(false);
  });
  it("warns before dirty set switching and creation; switching preserves independent caches", async () => {
    api.save.mockRejectedValue(new Error("Offline"));
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Move Player a down" }));
    await screen.findByText("Offline");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.change(screen.getByLabelText("Ranking set"), { target: { value: "two" } });
    expect(rows()).toEqual(["b", "a", "c", "d"]);
    fireEvent.click(screen.getByTitle("Create Ranking"));
    expect(screen.queryByText("Create dialog")).toBeNull();
    expect(confirm).toHaveBeenCalledTimes(2);
    confirm.mockReturnValue(true);
    fireEvent.change(screen.getByLabelText("Ranking set"), { target: { value: "two" } });
    await waitFor(() => expect(rows()).toEqual(["d", "c", "b", "a"]));
    fireEvent.change(screen.getByLabelText("Ranking set"), { target: { value: "one" } });
    await waitFor(() => expect(rows()).toEqual(["a", "b", "c", "d"]));
    expect(client.getQueryData(["ranking", "two"])).toBeTruthy();
  });
  it("saved order survives explicit reload", async () => {
    api.save.mockImplementation(async ({ data }: any) => {
      const saved = response(data.canonicalPlayerIds, 2);
      api.get.mockResolvedValue(saved);
      return saved;
    });
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Move Player d up" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved order"));
    fireEvent.click(screen.getByText("Reload saved order"));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(rows()).toEqual(["a", "b", "d", "c"]);
  });
});

describe("publish stale-revision recovery boundary", () => {
  it("a stale render's order object reports live dirty/pending state so edits during publish are never reloaded away", async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    let resolveSave: (value: unknown) => void = () => {};
    api.save.mockImplementation(() => new Promise(resolve => { resolveSave = resolve; }));
    const data = response(["a", "b"], 1, "one");
    const { result } = renderHook(() => useRankingOrder("one", data as any, vi.fn(), vi.fn()), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    const capturedAtPublishClick = result.current;
    expect(capturedAtPublishClick.isCleanAndIdle()).toBe(true);
    act(() => result.current.move(["a", "b"], "a", 1));
    // The old object's render-time flags are stale, but the live check is not.
    expect(capturedAtPublishClick.dirty).toBe(false);
    expect(capturedAtPublishClick.isCleanAndIdle()).toBe(false);
    await act(async () => resolveSave(response(["b", "a"], 2, "one")));
    expect(capturedAtPublishClick.isCleanAndIdle()).toBe(true);
  });
});

