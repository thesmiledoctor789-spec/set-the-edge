import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { PlayerOverlay } from "../PlayerOverlay";
import { getPositionColorClass } from "../PlayerRow";
import type { RankingSetEntry, RankingPlayerHistoryEntry } from "@workspace/api-client-react";

window.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.hasPointerCapture = vi.fn();
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.scrollIntoView = vi.fn();

const matchMedia = vi.fn(() => ({
  matches: false,
  media: "(prefers-reduced-motion: reduce)",
  onchange: null,
  addListener: vi.fn(),
  removeListener: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));
Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia });

const historyState = vi.hoisted(() => ({
  records: [] as RankingPlayerHistoryEntry[],
}));

vi.mock("../PlayerHeadshot", () => ({
  PlayerHeadshot: ({ canonicalPlayerId, playerName }: { canonicalPlayerId: string; playerName: string }) => (
    <span data-testid={`headshot-${canonicalPlayerId}`} data-player-id={canonicalPlayerId}>{playerName}</span>
  ),
}));

vi.mock("@workspace/api-client-react", async () => {
  const actual = await vi.importActual<typeof import("@workspace/api-client-react")>("@workspace/api-client-react");
  return {
    ...actual,
    useGetRankingPlayerHistory: vi.fn(() => ({
      data: { history: historyState.records },
      isLoading: false,
      error: null,
    })),
  };
});

const entries: RankingSetEntry[] = [
  {
    canonicalPlayerId: "canonical-qb",
    playerName: "Player One",
    position: "QB",
    rank: 1,
    marketRank: 4,
    tierId: "tier-elite",
    marketValue: null,
    valueStatus: "PROVIDER_VALUE",
    note: null,
    team: "BUF",
  },
  {
    canonicalPlayerId: "canonical-rb",
    playerName: "Player Two",
    position: "RB",
    rank: 2,
    marketRank: 2,
    tierId: null,
    marketValue: null,
    valueStatus: "PROVIDER_VALUE",
    note: null,
    team: null,
  },
];

const baseProps = {
  setId: "set-1",
  season: 2024,
  scoringFormat: "HALF_PPR",
  entries,
  posRanks: { "canonical-qb": "QB1", "canonical-rb": "RB1" },
  compareMode: false,
  tiers: [{ id: "tier-elite", name: "Elite" }],
};

function ControlledOverlay({
  initialIds = ["canonical-qb", "canonical-rb"],
  compareMode = false,
  onClosePlayer = vi.fn(),
  onCloseAll = vi.fn(),
}: {
  initialIds?: string[];
  compareMode?: boolean;
  onClosePlayer?: (id: string) => void;
  onCloseAll?: () => void;
}) {
  const [openIds, setOpenIds] = useState(initialIds);
  const [activeId, setActiveId] = useState<string | null>(initialIds[0] ?? null);

  const closePlayer = (id: string) => {
    onClosePlayer(id);
    setOpenIds(current => {
      const remaining = current.filter(candidate => candidate !== id);
      setActiveId(active => active === id ? (remaining[0] ?? null) : active);
      return remaining;
    });
  };

  return (
    <PlayerOverlay
      {...baseProps}
      compareMode={compareMode}
      openPlayerIds={openIds}
      activePlayerId={activeId}
      onClosePlayer={closePlayer}
      onCloseAll={() => {
        onCloseAll();
        setOpenIds([]);
        setActiveId(null);
      }}
      onSwitchPlayer={setActiveId}
      onAddPlayer={(id) => {
        setOpenIds(current => current.includes(id) ? current : [...current, id]);
        setActiveId(id);
      }}
    />
  );
}

const sectionOffsets = {
  overview: 0,
  logs: 300,
  career: 600,
  history: 900,
};

function mockScrollGeometry() {
  const scroller = screen.getByTestId("player-details-scroll");
  Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 300 });
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 1_200 });
  scroller.getBoundingClientRect = vi.fn(() => ({
    top: 100, bottom: 400, left: 0, right: 800, width: 800, height: 300, x: 0, y: 100, toJSON: vi.fn(),
  }));

  for (const [id, offset] of Object.entries(sectionOffsets)) {
    const section = screen.getByTestId(`section-player-${id}`);
    section.getBoundingClientRect = vi.fn(() => ({
      top: 100 + offset - scroller.scrollTop,
      bottom: 100 + offset - scroller.scrollTop + 300,
      left: 0,
      right: 800,
      width: 800,
      height: 300,
      x: 0,
      y: 100 + offset - scroller.scrollTop,
      toJSON: vi.fn(),
    }));
  }

  const scrollTo = vi.fn(({ top }: ScrollToOptions) => {
    scroller.scrollTop = top ?? 0;
  });
  Object.defineProperty(scroller, "scrollTo", { configurable: true, value: scrollTo });
  return { scroller, scrollTo };
}

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  historyState.records = [];
  matchMedia.mockReturnValue({
    matches: false,
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
});

describe("PlayerOverlay", () => {
  it("renders canonical identity, all four sections, and all six overview fields simultaneously", () => {
    const { container } = render(<ControlledOverlay />);

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Player One" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Player Two" })).toBeTruthy();
    expect(screen.getByTestId("headshot-canonical-qb").getAttribute("data-player-id")).toBe("canonical-qb");
    expect(screen.getByText("2024")).toBeTruthy();
    expect(screen.getByText("HALF_PPR")).toBeTruthy();
    expect(screen.getAllByText("BUF").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Elite").length).toBeGreaterThan(0);
    expect(screen.getByTestId("section-player-overview")).toBeTruthy();
    expect(screen.getByTestId("section-player-logs")).toBeTruthy();
    expect(screen.getByTestId("section-player-career")).toBeTruthy();
    expect(screen.getByTestId("section-player-history")).toBeTruthy();
    const overview = within(screen.getByTestId("section-player-overview"));
    for (const field of ["Season", "Scoring", "Team", "Tier", "Overall rank", "Positional rank"]) {
      expect(overview.getByText(field)).toBeTruthy();
    }
    expect(screen.getByText("Game Logs Unavailable")).toBeTruthy();
    expect(screen.getByText("Career Stats Unavailable")).toBeTruthy();
    expect(container.querySelector("button button")).toBeNull();
  });

  it("scrolls the internal content to every section and respects reduced motion", () => {
    render(<ControlledOverlay />);
    const { scrollTo } = mockScrollGeometry();

    for (const [name, top] of [["Overview", 0], ["Game Logs", 300], ["Career", 600], ["Ranking History", 900]] as const) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(scrollTo).toHaveBeenLastCalledWith({ top, behavior: "smooth" });
    }

    matchMedia.mockReturnValueOnce({
      matches: true,
      media: "(prefers-reduced-motion: reduce)",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    fireEvent.click(screen.getByRole("tab", { name: "Career" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 600, behavior: "auto" });
  });

  it("updates active navigation from real section geometry, including the scroll bottom", () => {
    render(<ControlledOverlay />);
    const { scroller } = mockScrollGeometry();

    scroller.scrollTop = 500;
    fireEvent.scroll(scroller);
    expect(screen.getByRole("tab", { name: "Game Logs" }).getAttribute("aria-selected")).toBe("true");

    scroller.scrollTop = 650;
    fireEvent.scroll(scroller);
    expect(screen.getByRole("tab", { name: "Career" }).getAttribute("aria-selected")).toBe("true");

    scroller.scrollTop = 900;
    fireEvent.scroll(scroller);
    expect(screen.getByRole("tab", { name: "Ranking History" }).getAttribute("aria-selected")).toBe("true");
  });

  it("restores independent scroll positions by canonical player identity across switches", () => {
    render(<ControlledOverlay />);
    let scroller = screen.getByTestId("player-details-scroll");
    scroller.scrollTop = 147;
    fireEvent.scroll(scroller);

    fireEvent.click(screen.getByRole("tab", { name: "Player Two" }));
    scroller = screen.getByTestId("player-details-scroll");
    expect(scroller.scrollTop).toBe(0);
    scroller.scrollTop = 283;
    fireEvent.scroll(scroller);

    fireEvent.click(screen.getByRole("tab", { name: "Player One" }));
    expect(screen.getByTestId("player-details-scroll").scrollTop).toBe(147);
    expect(screen.getAllByTestId("headshot-canonical-qb")).toHaveLength(1);

    fireEvent.click(screen.getByRole("tab", { name: "Player Two" }));
    expect(screen.getByTestId("player-details-scroll").scrollTop).toBe(283);
    expect(screen.getAllByTestId("headshot-canonical-rb")).toHaveLength(1);
  });

  it("closes players individually, including the final player, and closes all", () => {
    const onClosePlayer = vi.fn();
    const onCloseAll = vi.fn();
    const first = render(
      <ControlledOverlay onClosePlayer={onClosePlayer} onCloseAll={onCloseAll} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close Player One" }));
    expect(onClosePlayer).toHaveBeenCalledWith("canonical-qb");
    expect(screen.queryByText("Player One")).toBeNull();
    expect(screen.getAllByText("Player Two").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Close Player Two" }));
    expect(onClosePlayer).toHaveBeenCalledWith("canonical-rb");
    expect(screen.queryByRole("dialog")).toBeNull();

    first.unmount();
    render(<ControlledOverlay initialIds={["canonical-qb", "canonical-rb"]} onCloseAll={onCloseAll} />);
    fireEvent.click(screen.getByRole("button", { name: "Close player details overlay" }));
    expect(onCloseAll).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows unavailable Game Logs and Career sections without fabricated numeric stats", () => {
    render(<ControlledOverlay initialIds={["canonical-qb"]} />);

    expect(screen.getByText("Game Logs Unavailable")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "FPTS" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Week" })).toBeNull();

    expect(screen.getByText("Career Stats Unavailable")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "FPTS" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "G" })).toBeNull();
  });

  it("renders only actual publication dates, ranks, movement, positional rank, and tier history", () => {
    historyState.records = [
      {
        snapshotId: "snapshot-old",
        publicationDate: "2024-08-20",
        publishedAt: "2024-08-20T12:00:00Z",
        sourceRevision: 1,
        overallRank: 20,
        positionalRank: 8,
        overallMovement: null,
        positionalMovement: null,
        tier: null,
      },
      {
        snapshotId: "snapshot-new",
        publicationDate: "2024-09-03",
        publishedAt: "2024-09-03T12:00:00Z",
        sourceRevision: 2,
        overallRank: 5,
        positionalRank: 2,
        overallMovement: 15,
        positionalMovement: 6,
        tier: { id: "tier-risers", name: "Risers", color: "#12ab34" },
      },
      {
        snapshotId: "snapshot-undated",
        publicationDate: null,
        publishedAt: "2024-09-10T12:00:00Z",
        sourceRevision: 3,
        overallRank: 7,
        positionalRank: 3,
        overallMovement: -2,
        positionalMovement: -1,
        tier: null,
      } as unknown as RankingPlayerHistoryEntry,
    ];
    render(<ControlledOverlay initialIds={["canonical-qb"]} />);

    const table = screen.getByRole("table");
    expect(within(table).getByText("2024-08-20")).toBeTruthy();
    expect(within(table).getByText("2024-09-03")).toBeTruthy();
    expect(within(table).getByText("+15")).toBeTruthy();
    expect(within(table).getByText("-2")).toBeTruthy();
    expect(within(table).getByText("8")).toBeTruthy();
    expect(within(table).getByText("Risers")).toBeTruthy();
    expect(screen.queryByText("2024-09-10")).toBeNull();
    expect(screen.queryByText(/Invalid Date|1970-01-01/)).toBeNull();
  });

  it("plots a better (lower numeric) overall rank higher on the chart", () => {
    historyState.records = [
      { snapshotId: "rank-20", publicationDate: "2024-08-20", publishedAt: "2024-08-20T00:00:00Z", sourceRevision: 1, overallRank: 20, positionalRank: 8, overallMovement: null, positionalMovement: null, tier: null },
      { snapshotId: "rank-5", publicationDate: "2024-09-03", publishedAt: "2024-09-03T00:00:00Z", sourceRevision: 2, overallRank: 5, positionalRank: 2, overallMovement: 15, positionalMovement: 6, tier: null },
    ];
    render(<ControlledOverlay initialIds={["canonical-qb"]} />);

    const circles = document.querySelectorAll('svg[aria-label="Ranking History Chart"] circle');
    expect(circles).toHaveLength(2);
    expect(Number(circles[1].getAttribute("cy"))).toBeLessThan(Number(circles[0].getAttribute("cy")));
  });

  it("hides market fields when comparison is off and shows them when it is on", () => {
    const { rerender } = render(<ControlledOverlay initialIds={["canonical-qb"]} />);
    expect(screen.queryByText("Market")).toBeNull();
    expect(screen.queryByText("Diff")).toBeNull();

    rerender(<ControlledOverlay initialIds={["canonical-qb"]} compareMode />);
    expect(screen.getByText("Market")).toBeTruthy();
    expect(screen.getByText("Diff")).toBeTruthy();
    expect(screen.getByText("+3")).toBeTruthy();
  });

  it("uses the authoritative ranking position classes in the Add Player picker", () => {
    render(<ControlledOverlay initialIds={["canonical-qb"]} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Player" }));

    const rbBadge = screen.getByTestId("badge-player-picker-position-canonical-rb");
    for (const className of getPositionColorClass("RB").split(" ")) {
      expect(rbBadge.classList.contains(className)).toBe(true);
    }
    expect(within(screen.getByRole("option", { name: /Player Two/ })).getByText("RB")).toBe(rbBadge);
  });

  it("keeps the fixed header controls usable and clips horizontal page overflow at mobile width", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    render(<ControlledOverlay initialIds={["canonical-qb", "canonical-rb"]} />);

    expect(screen.getByRole("button", { name: "Close player details overlay" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Player One" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Ranking History" })).toBeTruthy();
    expect(screen.getByTestId("player-details-scroll").classList.contains("overflow-x-hidden")).toBe(true);
  });
});