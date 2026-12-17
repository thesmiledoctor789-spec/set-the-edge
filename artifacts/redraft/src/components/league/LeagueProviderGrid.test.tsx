// Provider copy tests — capability messaging must be accurate and honest.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LeagueProviderGrid } from "./LeagueProviderGrid";

afterEach(() => cleanup());

function renderGrid() {
  return render(
    <LeagueProviderGrid selectedProvider={null} onSelectProvider={() => {}} />,
  );
}

describe("LeagueProviderGrid provider copy", () => {
  it("Sleeper card states live sync is supported", () => {
    renderGrid();
    expect(screen.getByTestId("provider-name-sleeper").textContent).toBe(
      "Sleeper - Live Sync",
    );
    expect(screen.getByTestId("provider-desc-sleeper").textContent).toContain(
      "automatically sync picks as the draft happens",
    );
    expect(screen.getByTestId("provider-status-sleeper").textContent).toBe(
      "Live Sync Supported",
    );
  });

  it("ESPN card states live picks are unavailable (not an error)", () => {
    renderGrid();
    expect(screen.getByTestId("provider-name-espn").textContent).toBe(
      "ESPN - Draft Sync",
    );
    expect(screen.getByTestId("provider-desc-espn").textContent).toContain(
      "does not provide live pick-by-pick data",
    );
    expect(screen.getByTestId("provider-status-espn").textContent).toBe(
      "Live Picks Unavailable",
    );
  });

  it("Yahoo card is coming-soon/disabled with accurate copy (no claims)", () => {
    renderGrid();
    const btn = screen.getByTestId("provider-yahoo") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByTestId("provider-desc-yahoo").textContent).toContain(
      "Yahoo integration is coming soon",
    );
    expect(screen.getByTestId("provider-desc-yahoo").textContent).toContain(
      "Live pick synchronization is not currently available",
    );
    expect(screen.getByTestId("provider-status-yahoo").textContent).toBe(
      "Live Sync Unavailable",
    );
  });

  it("keeps Manual / Sleeper Mock / Mock cards present and enabled", () => {
    renderGrid();
    for (const id of ["manual", "sleeper-mock", "mock"]) {
      const btn = screen.getByTestId(`provider-${id}`) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
    }
  });

  it("never uses the generic 'Sync Supported' wording for ESPN/Yahoo", () => {
    renderGrid();
    const espn = screen.getByTestId("provider-status-espn").textContent!;
    const yahoo = screen.getByTestId("provider-status-yahoo").textContent!;
    expect(espn).not.toBe("Sync Supported");
    expect(yahoo).not.toBe("Sync Supported");
  });
});
