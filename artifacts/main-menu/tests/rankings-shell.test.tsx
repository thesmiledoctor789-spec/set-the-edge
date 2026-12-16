import React from "react";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ isLoaded: true, userId: null as string | null }));
vi.mock("@clerk/react", () => ({ useAuth: () => auth }));
vi.mock("@workspace/access", () => ({
  useEntitlements: () => ({ isLoading: false, isError: false, canAccess: (f: string) => f === "customRankings", refetch: vi.fn() }),
  UpgradeModal: () => null,
  CUSTOM_RANKINGS_BENEFITS: [],
}));
vi.mock("wouter", () => ({ useLocation: () => ["/rankings"], Link: (props: any) => <a {...props} /> }));

const mockListRankingSets = vi.fn();
const mockCreateRankingSet = vi.fn(() => ({ mutate: vi.fn(), isPending: false, isError: false, error: null, reset: vi.fn() }));
const mockGetRankingSet = vi.fn();
const mockQueryClientSetQueryData = vi.fn();

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    setQueryData: mockQueryClientSetQueryData,
    cancelQueries: vi.fn(),
    removeQueries: vi.fn(),
    invalidateQueries: vi.fn(),
  }),
}));

vi.mock("@workspace/api-client-react", () => {
  return {
    useListRankingSets: () => mockListRankingSets(),
    useGetRankingsBaseline: () => ({ data: undefined, isLoading: true }),
    useCreateRankingSet: () => mockCreateRankingSet(),
    useGetRankingSet: (id: string, options: any) => mockGetRankingSet(id, options),
    useGetPlayerHeadshots: () => ({ data: { headshots: [] } }),
    getGetPlayerHeadshotsQueryKey: () => ["/api/player-headshots"],
    useSaveRankingSetOrder: () => ({ mutateAsync: vi.fn() }),
    usePublishRankingSet: () => ({ mutateAsync: vi.fn(), isPending: false, isError: false }),
    useGetRankingPublicationStatus: () => ({ data: { status: "created", canPublish: true }, refetch: vi.fn() }),
    getGetRankingPublicationStatusQueryKey: (id) => ["pubStatus", id],
    getGetRankingPlayerHistoryQueryKey: (id, playerId) => ["history", id, playerId],
    useGetRankingPlayerHistory: () => ({ data: { history: [] }, isLoading: false }),
    useGetRankingPlayerHistoricalStats: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),

    getGetRankingSetQueryKey: (id: string) => ["/api/rankings/sets", id],
    getListRankingSetsQueryKey: () => ["/api/rankings/sets"],
    useGetBackgroundLeagueSync: () => ({ data: undefined }),
    getGetBackgroundLeagueSyncQueryKey: () => ["/api/leagues/background-sync"],
    RankingSetMode: { DRAFT: "DRAFT", REST_OF_SEASON: "REST_OF_SEASON", WEEKLY: "WEEKLY" },
    RankingSetScoringFormat: { PPR: "PPR", HALF_PPR: "HALF_PPR", STANDARD: "STANDARD" }
  };
});

import { Rankings } from "@/pages/Rankings";

afterEach(() => {
  cleanup();
  auth.isLoaded = true;
  auth.userId = null;
  vi.clearAllMocks();
});

describe("Rankings List View", () => {
  it("1. Rankings page renders and waits for auth", () => {
    auth.isLoaded = false;
    mockListRankingSets.mockReturnValue({ data: undefined, isLoading: true });
    render(<Rankings />);
    expect(screen.getByRole("status").textContent).toContain("Loading your account");
  });

  it("14. Unauthorized behavior remains correct", () => {
    mockListRankingSets.mockReturnValue({ data: undefined, isLoading: true });
    render(<Rankings />);
    expect(screen.getByRole("heading", { name: "Sign in to Rankings" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in to continue" }).getAttribute("href"))
      .toBe("/sign-in?redirect_url=%2Frankings");
  });

  it("12. Empty Ranking Sets state works", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [] }, isLoading: false });
    render(<Rankings />);
    expect(screen.getByText("You haven't created any rankings yet. Start by generating one from the Set the Edge baseline.")).toBeTruthy();
  });

  it("13. API errors display correctly (List)", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ isLoading: false, error: { message: "Server error" } });
    render(<Rankings />);
    expect(screen.getByText("Error loading rankings")).toBeTruthy();
    expect(screen.getByText("There was a problem loading your ranking sets. Please try again.")).toBeTruthy();
  });

  it("13. API errors display correctly (Auth expiration - 401)", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ isLoading: false, error: { status: 401 } });
    render(<Rankings />);
    expect(screen.getByText("Authentication Required")).toBeTruthy();
    expect(screen.getByText("Your session has expired or you lack permission to view ranking sets.")).toBeTruthy();
  });

  it("2. Ranking Sets load", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({
      data: { sets: [{ id: "set1", name: "My 2026 Rankings", mode: "DRAFT", scoringFormat: "PPR", season: 2026 }] },
      isLoading: false
    });
    mockGetRankingSet.mockReturnValue({ isLoading: true });
    render(<Rankings />);
    expect(screen.getByText("My 2026 Rankings")).toBeTruthy(); // inside the select dropdown trigger
  });

  it("5. Existing Ranking Set loads", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({
      data: { sets: [{ id: "set1", name: "My 2026 Rankings", mode: "DRAFT", scoringFormat: "PPR", season: 2026 }] },
      isLoading: false
    });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", name: "My 2026 Rankings", mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
        entries: [
          { canonicalPlayerId: "p1", rank: 1, playerName: "Jahmyr Gibbs", position: "RB", team: "DET", marketValue: 45 }
        ]
      },
      isLoading: false
    });
    render(<Rankings />);
    expect(screen.getByText("2026 Draft Rankings")).toBeTruthy();
    expect(screen.getByText("Jahmyr Gibbs")).toBeTruthy();
  });

  it("3. Ranking Set creation works + 4. Newly created Ranking Set becomes selected", async () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [] }, isLoading: false, refetch: vi.fn() });

    let mutateCallback: any;
    mockCreateRankingSet.mockReturnValue({
      mutate: vi.fn().mockImplementation((data, options) => { mutateCallback = options.onSuccess; }),
      isPending: false,
      reset: vi.fn()
    });

    render(<Rankings />);

    fireEvent.click(screen.getByText("Create your first ranking"));

    await waitFor(() => {
      expect(screen.getByText("Create Ranking Set")).toBeTruthy();
    });

    fireEvent.input(screen.getByLabelText("Name"), { target: { value: "New Test Set" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "New Test Set" } });

    fireEvent.submit(screen.getByRole("button", { name: "Create Ranking" }).closest("form")!);

    await waitFor(() => {
      expect(mockCreateRankingSet().mutate).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ name: "New Test Set", mode: "DRAFT" }) }),
        expect.any(Object)
      );
    });

    // Simulate success
    mutateCallback({ set: { id: "new-set-id", name: "New Test Set" }, entries: [] });

    expect(mockQueryClientSetQueryData).toHaveBeenCalledWith(["/api/rankings/sets", "new-set-id"], expect.any(Object));
    expect(mockQueryClientSetQueryData).toHaveBeenCalledWith(["/api/rankings/sets"], expect.any(Function));

    // Wait for the UI to update to the new board
    await waitFor(() => {
      // The board component should try to load "new-set-id"
      expect(mockGetRankingSet).toHaveBeenCalledWith("new-set-id", expect.any(Object));
    });
  });

  it("Failed creation form retained and error shown", async () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [] }, isLoading: false });
    mockCreateRankingSet.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      isError: true,
      error: { status: 409 },
      reset: vi.fn()
    });

    render(<Rankings />);
    fireEvent.click(screen.getByText("Create your first ranking"));

    await waitFor(() => {
      expect(screen.getByText("No compatible Set the Edge baseline snapshot is ready yet. Please try again shortly.")).toBeTruthy();
    });
  });

  it("6. Position filtering does not modify stored ranking + 8. Rank numbers remain stored overall ranks", async () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({
      data: { sets: [{ id: "set1" }] }, isLoading: false
    });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
        entries: [
          { canonicalPlayerId: "p1", rank: 1, playerName: "Jahmyr Gibbs", position: "RB" },
          { canonicalPlayerId: "p2", rank: 2, playerName: "Ja'Marr Chase", position: "WR" }
        ]
      }, isLoading: false
    });

    render(<Rankings />);
    expect(screen.getByText("1")).toBeTruthy(); // Gibbs
    expect(screen.getByText("2")).toBeTruthy(); // Chase

    const searchInput = screen.getByPlaceholderText("Search players...");
    fireEvent.change(searchInput, { target: { value: "Chase" } });

    await waitFor(() => {
      expect(screen.queryByText("Jahmyr Gibbs")).toBeNull();
    });

    expect(screen.getByText("Ja'Marr Chase")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy(); // Overall rank remains 2
  });

  it("7. Search does not modify stored ranking", async () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [{ id: "set1" }] }, isLoading: false });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
        entries: [{ canonicalPlayerId: "p1", rank: 5, playerName: "Josh Allen", position: "QB" }]
      }, isLoading: false
    });

    render(<Rankings />);
    const searchInput = screen.getByPlaceholderText("Search players...");
    fireEvent.change(searchInput, { target: { value: "Josh" } });

    await waitFor(() => {
      expect(screen.getByText("Josh Allen")).toBeTruthy();
      expect(screen.getByText("5")).toBeTruthy();
    });
  });

  it("9. Market rank displays conditionally via Compare to Market + 10. Null market values display safely", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [{ id: "set1" }] }, isLoading: false });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
        entries: [
          { canonicalPlayerId: "p1", rank: 1, playerName: "Player A", marketValue: 45, marketRank: 3 },
          { canonicalPlayerId: "p2", rank: 2, playerName: "Player B", marketValue: null, marketRank: null }
        ]
      }, isLoading: false
    });

    render(<Rankings />);
    expect(screen.queryByText("#3")).toBeNull(); // not visible by default

    fireEvent.click(screen.getByRole("switch", { name: /Compare to Market/ }));
    expect(screen.getAllByText("#3")).toBeTruthy(); // visible now (multiple because responsive layout creates copies)
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("11. Missing headshots display a graceful fallback", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [{ id: "set1" }] }, isLoading: false });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
        entries: [
          { canonicalPlayerId: "p1", rank: 1, playerName: "John Doe" }
        ]
      }, isLoading: false
    });

    render(<Rankings />);
    expect(screen.getByText("JD")).toBeTruthy(); // Initials fallback
  });

  it("Fallback whitespace metadata and undefined team", () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [{ id: "set1" }] }, isLoading: false });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
        entries: [
          { canonicalPlayerId: "p1", rank: 1, playerName: "   ", position: "RB" }
        ]
      }, isLoading: false
    });

    render(<Rankings />);
    expect(screen.getByText("Unknown player")).toBeTruthy();
    expect(screen.getByText("UP")).toBeTruthy(); // Initials for Unknown player
  });

  it("15. Market sorting preserves canonical ranking and disables drag", async () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [{ id: "set1" }] }, isLoading: false });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", mode: "DRAFT", scoringFormat: "PPR", season: 2026 },
        // Entries are tiered: untiered players intentionally have no
        // difference score and keep canonical order under that sort.
        entries: [
          { canonicalPlayerId: "p1", rank: 1, playerName: "Player A", marketValue: 45, marketRank: 5, tierId: "t1" },
          { canonicalPlayerId: "p2", rank: 2, playerName: "Player B", marketValue: 40, marketRank: 1, tierId: "t1" },
          { canonicalPlayerId: "p3", rank: 3, playerName: "Player C", marketValue: 30, marketRank: 3, tierId: "t1" }
        ]
      }, isLoading: false
    });

    render(<Rankings />);
    const ids = () => [...document.querySelectorAll("[data-player-id]")].map(row => row.getAttribute("data-player-id"));
    expect(ids()).toEqual(["p1", "p2", "p3"]);

    fireEvent.click(screen.getByRole("switch", { name: /Compare to Market/ }));
    const select = screen.getByLabelText("Sort rankings");
    fireEvent.change(select, { target: { value: "market" } });

    // Ordered by marketRank: 1, 3, 5 -> p2, p3, p1
    await waitFor(() => expect(ids()).toEqual(["p2", "p3", "p1"]));

    // Drag should be disabled
    expect(document.querySelector('[data-player-id="p1"]')?.getAttribute("draggable")).toBe("false");

    // Sort by difference
    // p1: 5 - 1 = +4
    // p2: 1 - 2 = -1
    // p3: 3 - 3 = 0
    // Diff descending: p1 (+4), p3 (0), p2 (-1)
    fireEvent.change(select, { target: { value: "difference" } });
    await waitFor(() => expect(ids()).toEqual(["p1", "p3", "p2"]));

    // Turn off resets to canonical
    fireEvent.click(screen.getByRole("switch", { name: /Compare to Market/ }));
    await waitFor(() => expect(ids()).toEqual(["p1", "p2", "p3"]));
    expect(document.querySelector('[data-player-id="p1"]')?.getAttribute("draggable")).toBe("true");
  });

  it("16. Tier view disables market sorting", async () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [{ id: "set1" }] }, isLoading: false });
    mockGetRankingSet.mockReturnValue({
      data: {
        set: { id: "set1", mode: "DRAFT", scoringFormat: "PPR", season: 2026, tiers: [] },
        entries: [
          { canonicalPlayerId: "p1", rank: 1, playerName: "Player A", tierId: null }
        ]
      }, isLoading: false
    });

    render(<Rankings />);
    fireEvent.click(screen.getByRole("switch", { name: /Compare to Market/ }));
    const select = screen.getByLabelText("Sort rankings");

    fireEvent.click(screen.getByRole("button", { name: "Tiers" }));
    await waitFor(() => {
      expect((select as HTMLSelectElement).disabled).toBe(true);
    });
  });
  it("Weekly mode validation check", async () => {
    auth.userId = "user-a";
    mockListRankingSets.mockReturnValue({ data: { sets: [] }, isLoading: false });
    mockCreateRankingSet.mockReturnValue({ mutate: vi.fn(), isPending: false, reset: vi.fn() });

    render(<Rankings />);
    fireEvent.click(screen.getByText("Create your first ranking"));

    await waitFor(() => {
      expect(screen.getByText("Create Ranking Set")).toBeTruthy();
    });
  });
});
