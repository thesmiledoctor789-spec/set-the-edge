import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  entitlements: {} as any,
  listSets: vi.fn(),
  baseline: vi.fn(),
  headshots: vi.fn(),
  removeQueries: vi.fn(),
  cancelQueries: vi.fn(),
}));

vi.mock("@clerk/react", () => ({ useAuth: () => ({ isLoaded: true, userId: "u1" }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/rankings"], Link: (props: any) => <a {...props} /> }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ setQueryData: vi.fn(), removeQueries: state.removeQueries, cancelQueries: state.cancelQueries }),
}));
vi.mock("@workspace/access", () => ({
  useEntitlements: () => state.entitlements,
  UpgradeModal: ({ open, features }: any) => (open ? <div data-testid="upgrade-modal">{features.join("|")}</div> : null),
  CUSTOM_RANKINGS_BENEFITS: ["Drag-and-drop player ordering and Tier View editing"],
}));
vi.mock("@/components/rankings/RankingsWorkspace", () => ({
  RankingsWorkspace: () => { state.listSets(); return <div data-testid="custom-workspace" />; },
}));
vi.mock("@workspace/api-client-react", () => ({
  getListRankingSetsQueryKey: () => ["/api/rankings/sets"],
  useGetRankingsBaseline: (params: any) => state.baseline(params),
  getGetPlayerHeadshotsQueryKey: () => ["/api/player-headshots"],
  useGetPlayerHeadshots: (options: any) => state.headshots(options),
}));

import { Rankings } from "@/pages/Rankings";

const ready = {
  data: {
    status: "READY",
    baseline: { sourceAsOf: "2026-07-14T00:00:00Z" },
    players: [
      { rank: 1, canonicalPlayerId: "a", playerName: "Bijan Robinson", position: "RB", team: "ATL" },
      { rank: 2, canonicalPlayerId: "b", playerName: "Ja'Marr Chase", position: "WR", team: "CIN" },
    ],
  },
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
};

const refetchEnt = vi.fn();
const setPremium = (v: boolean, isError = false) => { state.entitlements = { isLoading: false, isError, refetch: refetchEnt, canAccess: (f: string) => v && f === "customRankings" }; };

beforeEach(() => {
  state.baseline.mockReturnValue(ready);
  state.headshots.mockReturnValue({ data: { headshots: [] } });
  setPremium(false);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Rankings premium access", () => {
  it("free users see Market Rankings from the baseline and no custom queries", () => {
    render(<Rankings />);
    expect(screen.getByTestId("market-rankings")).toBeTruthy();
    expect(screen.getByText("Bijan Robinson")).toBeTruthy();
    expect(screen.queryByText(/PPR settings do not change these rankings/)).toBeNull();
    expect(screen.getByTestId("headshot-a").textContent).toContain("BR");
    expect(state.headshots).toHaveBeenCalledOnce();
    expect(state.baseline).toHaveBeenCalledWith({ mode: "DRAFT", scoringFormat: "PPR" });
    expect(screen.queryByTestId("custom-workspace")).toBeNull();
    expect(state.listSets).not.toHaveBeenCalled();
  });

  it("free users can filter and change format on the market", () => {
    render(<Rankings />);
    fireEvent.click(screen.getByRole("button", { name: "WR" }));
    expect(screen.queryByText("Bijan Robinson")).toBeNull();
    expect(screen.getByText("Ja'Marr Chase")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Half PPR" }));
    expect(state.baseline).toHaveBeenLastCalledWith({ mode: "DRAFT", scoringFormat: "HALF_PPR" });
  });

  it("loads matching photos for free users and falls back when an image fails", () => {
    state.headshots.mockReturnValue({ data: { headshots: [
      { canonicalPlayerId: "a", url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/123.png" },
    ] } });
    render(<Rankings />);
    const photo = screen.getByTestId("headshot-image-a");
    expect(photo.getAttribute("src")).toContain("/123.png");
    expect(screen.queryByTestId("headshot-image-b")).toBeNull();
    expect(screen.getByTestId("headshot-b").textContent).toContain("JC");
    fireEvent.error(photo);
    expect(screen.queryByTestId("headshot-image-a")).toBeNull();
    expect(screen.getByTestId("headshot-a").textContent).toContain("BR");
    expect(screen.queryByTestId("upgrade-modal")).toBeNull();
  });

  it("keeps free rankings and initials visible when photo metadata fails", () => {
    state.headshots.mockReturnValue({ data: undefined, isError: true });
    render(<Rankings />);
    expect(screen.getByText("Bijan Robinson")).toBeTruthy();
    expect(screen.getByTestId("headshot-a").textContent).toContain("BR");
    expect(screen.queryByTestId("headshot-image-a")).toBeNull();
  });

  it("free users get the upgrade prompt with ranking benefits from custom actions", () => {
    render(<Rankings />);
    fireEvent.click(screen.getByRole("tab", { name: /My Rankings/ }));
    expect(screen.getByTestId("upgrade-modal").textContent).toContain("Drag-and-drop");
    expect(screen.queryByTestId("custom-workspace")).toBeNull();
  });

  it("premium users keep the custom workspace and can switch to market", () => {
    setPremium(true);
    render(<Rankings />);
    expect(screen.getByTestId("custom-workspace")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Market Rankings" }));
    expect(screen.getByTestId("market-rankings")).toBeTruthy();
    expect(screen.queryByTestId("button-customize-rankings")).toBeNull();
  });

  it("losing premium hides custom UI and clears only the client cache", () => {
    setPremium(true);
    const { rerender } = render(<Rankings />);
    expect(screen.getByTestId("custom-workspace")).toBeTruthy();
    setPremium(false);
    rerender(<Rankings />);
    expect(screen.queryByTestId("custom-workspace")).toBeNull();
    expect(screen.getByTestId("market-rankings")).toBeTruthy();
    expect(state.cancelQueries).toHaveBeenCalled();
  });

  it("gaining premium unlocks the workspace", () => {
    const { rerender } = render(<Rankings />);
    setPremium(true);
    rerender(<Rankings />);
    expect(screen.getByTestId("custom-workspace")).toBeTruthy();
  });

  it("entitlement errors fail closed with an explicit retry", () => {
    setPremium(true, true);
    render(<Rankings />);
    expect(screen.queryByTestId("custom-workspace")).toBeNull();
    expect(screen.getByTestId("market-rankings")).toBeTruthy();
    fireEvent.click(screen.getByRole("alert").querySelector("button")!);
    expect(refetchEnt).toHaveBeenCalled();
  });

  it("shows retry on market error", () => {
    const refetch = vi.fn();
    state.baseline.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch });
    render(<Rankings />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });
});
