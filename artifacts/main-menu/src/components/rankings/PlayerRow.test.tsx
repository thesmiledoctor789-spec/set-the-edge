import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlayerRow, getPositionColorClass } from "./PlayerRow";

afterEach(cleanup);

describe("PlayerRow", () => {
  it("shows market positional badge and signed positional difference", () => {
    render(<PlayerRow entry={{ ...mockEntry, rank: 10, marketRank: 25, marketPositionRank: 6 }}
      posRank="RB3" compareMode comparisonBasis="position" isMarketSort={false} />);
    expect(screen.getAllByText("RB6").length).toBeGreaterThan(0);
    expect(screen.getAllByTitle("You: RB3 · Market: RB6")[0].textContent).toBe("+3");
  });
  it("does not score untiered players as targets", () => {
    render(<PlayerRow entry={{ ...mockEntry, tierId: null, marketRank: 200 }}
      posRank="RB1" compareMode isMarketSort />);
    expect(screen.getAllByTitle("Untiered — not scored as a trade target")[0].textContent).toBe("—");
  });
  const mockEntry = {
    canonicalPlayerId: "1",
    playerName: "Test Player",
    position: "RB",
    team: "BUF",
    rank: 1,
    marketRank: 3,
    marketValue: 15.0,
    tierId: "a",
    note: null,
    valueStatus: "PROVIDER_VALUE"
  } as any;

  it("renders exact position class equality for badge and positional rank", () => {
    const { container } = render(
      <PlayerRow 
        entry={mockEntry}
        posRank="RB1"
        compareMode={false}
        isMarketSort={false}
      />
    );
    const posClass = getPositionColorClass("RB");
    const badges = Array.from(container.querySelectorAll("span")).filter(
      badge => posClass.split(" ").every(token => badge.classList.contains(token)),
    );
    // One for the position below name, one for the Positional Rank on the right
    expect(badges.length).toBe(2);
    expect(badges[0].textContent).toBe("RB");
    expect(badges[1].textContent).toBe("RB1");
    expect(badges[0].className).toBe(badges[1].className);
  });

  it.each([
    ["QB", "#ff2a6d"],
    ["RB", "#00ceb8"],
    ["WR", "#58a7ff"],
    ["TE", "#ffae58"],
  ])("matches the reference color for %s", (position, color) => {
    expect(getPositionColorClass(position)).toBe(
      `bg-[${color}] text-[#022047] border-transparent`,
    );
  });

  it("displays the tier correctly and handles compact comparison mode", () => {
    const { container, rerender } = render(
      <PlayerRow 
        entry={mockEntry}
        tierName="Super Tier"
        posRank="RB1"
        compareMode={true}
        isMarketSort={false}
      />
    );
    expect(screen.queryByText("Super Tier")).not.toBeNull();
    
    // Now render compact mode with compareMode true
    rerender(
      <PlayerRow 
        compact
        entry={mockEntry}
        tierName="Super Tier"
        posRank="RB1"
        compareMode={true}
        isMarketSort={false}
      />
    );
    // Should display 'Mkt #3' inside the compact view
    expect(screen.queryByText("Mkt #3")).not.toBeNull();
    // And diff display '+2'
    expect(screen.queryByText("+2")).not.toBeNull();
  });

  it.each([
    ["List", false],
    ["Tier", true],
  ])("keeps canonical identity and opens from the player name in %s mode", (_mode, compact) => {
    const onOpenPlayer = vi.fn();
    const { container } = render(
      <PlayerRow
        compact={compact}
        entry={{ ...mockEntry, canonicalPlayerId: "canonical-player-123" }}
        posRank="RB1"
        compareMode={false}
        isMarketSort={false}
        onOpenPlayer={onOpenPlayer}
      />,
    );

    expect(container.querySelector('[data-player-id="canonical-player-123"]')).not.toBeNull();
    expect(screen.getByTestId("headshot-canonical-player-123")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Test Player" }));
    expect(onOpenPlayer).toHaveBeenCalledOnce();
    expect(container.querySelector("button button")).toBeNull();
  });

  it.each([
    ["List", false, "canonical-list-player"],
    ["Tier", true, "canonical-tier-player"],
  ])("opens a %s player from the headshot with its canonical ID and no nested buttons", (_mode, compact, canonicalPlayerId) => {
    const onOpenPlayer = vi.fn();
    const { container } = render(
      <PlayerRow
        compact={compact}
        entry={{ ...mockEntry, canonicalPlayerId }}
        posRank="RB1"
        compareMode={false}
        isMarketSort={false}
        onOpenPlayer={onOpenPlayer}
      />,
    );

    const headshot = screen.getByTestId(`headshot-${canonicalPlayerId}`);
    expect(headshot.closest("button")).not.toBeNull();
    expect(container.querySelector(`[data-player-id="${canonicalPlayerId}"]`)).not.toBeNull();
    fireEvent.click(headshot);
    expect(onOpenPlayer).toHaveBeenCalledOnce();
    expect(container.querySelector("button button")).toBeNull();
  });

  it("renders a compact list row that keeps all info and opens details", () => {
    const onOpen = vi.fn();
    render(<PlayerRow entry={mockEntry} tierName="S" posRank="RB1" compareMode={true} isMarketSort={false} onOpenPlayer={onOpen} />);
    const row = screen.getByTestId("ranking-list-row");
    expect(row.className).toContain("py-1");
    expect(row.className).not.toContain("sm:p-4");
    expect(row.textContent).toContain("Test Player");
    expect(row.textContent).toContain("BUF");
    expect(row.textContent).toContain("RB1");
    expect(row.textContent).toContain("S");
    expect(row.textContent).toContain("#3");
    expect(row.textContent).toContain("+2");
    fireEvent.click(screen.getByRole("button", { name: "View Test Player details" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Move Test Player up" })).toBeTruthy();
  });
});
