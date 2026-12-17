import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Controls } from "@/components/Controls";
import type { PlayerPropsResponse } from "@/lib/props/propsModels";

function baseProps(
  overrides: Partial<PlayerPropsResponse>,
): PlayerPropsResponse {
  return {
    season: 2026,
    lastUpdated: new Date().toISOString(),
    sourceMode: "live",
    staleAfterHours: 36,
    players: [],
    ...overrides,
  };
}

function renderControls(
  props: PlayerPropsResponse | null,
  usingFixture = false,
) {
  return render(
    <Controls
      scoring="Half PPR"
      onScoringChange={() => {}}
      tePremium={false}
      onTePremiumChange={() => {}}
      focusPlatform="sleeper"
      onFocusPlatformChange={() => {}}
      props={props}
      usingFixture={usingFixture}
      onRefresh={() => {}}
      refreshing={false}
      bookStatus={null}
      bookStatusLoading={false}
    />,
  );
}

afterEach(cleanup);

const DAY = 24 * 60 * 60 * 1000;

describe("Controls - freshness display", () => {
  it("seed data: shows sample badge, suppresses stale warning even when old", () => {
    // Fixed sample date 14 days ago — would be 'stale' if flagged.
    const old = new Date(Date.now() - 14 * DAY).toISOString();
    renderControls(
      baseProps({ sourceMode: "seed", lastUpdated: old, staleAfterHours: 36 }),
    );
    expect(screen.getByText(/Sample lines/i)).toBeTruthy();
    expect(screen.queryByText(/Stale/i)).toBeNull();
  });

  it("usingFixture fallback is treated as seed (no stale warning)", () => {
    const old = new Date(Date.now() - 14 * DAY).toISOString();
    renderControls(
      baseProps({ sourceMode: "live", lastUpdated: old }),
      /* usingFixture */ true,
    );
    expect(screen.getByText(/Sample lines/i)).toBeTruthy();
    expect(screen.queryByText(/Stale/i)).toBeNull();
  });

  it("live data older than staleAfterHours: shows stale warning, no sample badge", () => {
    const old = new Date(Date.now() - 2 * DAY).toISOString();
    renderControls(
      baseProps({ sourceMode: "live", lastUpdated: old, staleAfterHours: 36 }),
    );
    expect(screen.getByText(/Stale/i)).toBeTruthy();
    expect(screen.queryByText(/Sample lines/i)).toBeNull();
  });

  it("fresh live data: neither badge", () => {
    renderControls(
      baseProps({ sourceMode: "live", lastUpdated: new Date().toISOString() }),
    );
    expect(screen.queryByText(/Stale/i)).toBeNull();
    expect(screen.queryByText(/Sample lines/i)).toBeNull();
  });

  it('shows "updated X ago" from the top-level lastUpdated', () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    renderControls(baseProps({ sourceMode: "live", lastUpdated: threeHoursAgo }));
    expect(screen.getByText(/3h ago/)).toBeTruthy();
  });
});
