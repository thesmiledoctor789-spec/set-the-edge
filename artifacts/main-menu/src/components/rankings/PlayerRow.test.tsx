import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlayerRow, getPositionColorClass } from "./PlayerRow";

describe("PlayerRow", () => {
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
    // Escape slashes for querySelectorAll
    const selector = `span.${posClass.replace(/ /g, '.').replace(/\//g, '\\/')}`;
    const badges = container.querySelectorAll(selector);
    // One for the position below name, one for the Positional Rank on the right
    expect(badges.length).toBe(2);
    expect(badges[0].textContent).toBe("RB");
    expect(badges[1].textContent).toBe("RB1");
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
});
