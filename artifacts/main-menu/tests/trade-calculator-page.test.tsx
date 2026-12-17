import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), premium: false, sets: [] as Array<{ id: string; name: string }> }));
vi.mock("@workspace/api-client-react", () => ({
  customFetch: (...args: unknown[]) => mocks.fetch(...args),
  getListRankingSetsQueryKey: () => ["/api/rankings/sets"],
  useListRankingSets: () => ({ data: { sets: mocks.sets } }),
}));
vi.mock("@workspace/access", () => ({
  useEntitlements: () => ({ isPremium: mocks.premium }),
  PremiumBadge: () => <span>Premium</span>,
}));
vi.mock("@/components/leagues/LeagueAuthBoundary", () => ({ LeagueAuthBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { TradeCalculatorExperience, judge } from "@/pages/TradeCalculator";

const board = {
  freeAgentValue: 1500,
  players: [
    { id: "a", name: "Star Back", position: "RB", team: "DAL", value: 9000 },
    { id: "b", name: "Solid Wideout", position: "WR", team: "SEA", value: 5200 },
    { id: "c", name: "Depth Wideout", position: "WR", team: "ARI", value: 4500 },
    { id: "d", name: "Other Wideout", position: "WR", team: "NYG", value: 5100 },
  ],
};

describe("trade calculator page", () => {
  afterEach(cleanup);
  beforeEach(() => { mocks.fetch.mockReset().mockResolvedValue(board); mocks.premium = false; mocks.sets = []; });

  it("judges on value above a free agent", () => {
    const [a, b, c, d] = board.players;
    const result = judge(board, [a], [b, c]);
    expect(result.b.value).toBeGreaterThan(result.a.value);
    expect(result.winner).toBe("A");
    expect(judge(board, [b], [d]).winner).toBeNull();
  });

  it("prices players for the chosen league and names the winner", async () => {
    render(<TradeCalculatorExperience />);
    await screen.findByTestId("calc-side-A");
    expect(String(mocks.fetch.mock.calls[0][0])).toContain("scoring=PPR");
    fireEvent.change(screen.getByLabelText("Add a player to side A"), { target: { value: "star" } });
    fireEvent.click(screen.getByText("Star Back"));
    fireEvent.change(screen.getByLabelText("Add a player to side B"), { target: { value: "solid" } });
    fireEvent.click(screen.getByText("Solid Wideout"));
    expect(screen.getByTestId("calc-result").textContent).toContain("Side A wins");
    // A player already in the trade is not offered to the other side.
    fireEvent.change(screen.getByLabelText("Add a player to side B"), { target: { value: "star" } });
    expect(screen.queryAllByText("Star Back")).toHaveLength(1);
    fireEvent.change(screen.getByTestId("calc-scoring"), { target: { value: "STANDARD" } });
    await waitFor(() => expect(String(mocks.fetch.mock.calls.at(-1)![0])).toContain("scoring=STANDARD"));
    expect(document.body.textContent).toContain("Stats Guy Fantasy");
  });

  it("keeps my-rankings grading behind premium", async () => {
    const { unmount } = render(<TradeCalculatorExperience />);
    await screen.findByTestId("calc-side-A");
    expect(screen.getByTestId("values-source-locked").getAttribute("href")).toBe("/pricing");
    unmount();
    mocks.premium = true; mocks.sets = [{ id: "set-1", name: "My board" }];
    render(<TradeCalculatorExperience />);
    await screen.findByTestId("calc-side-A");
    fireEvent.click(screen.getByRole("button", { name: "My rankings" }));
    await waitFor(() => expect(String(mocks.fetch.mock.calls.at(-1)![0])).toContain("rankingSetId=set-1"));
  });
});
