// Integration test: a REAL Quick Pick (through the actual DraftBoard, not a
// mocked board) must mutate draft state via the existing draftPlayer() path —
// applying the pick, removing the player from availability, and advancing the
// clock. This exercises App.handleDraftPlayer end-to-end.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import App from "@/App";
import {
  deleteSavedLeague,
  listSavedLeagues,
  setActiveLeagueId,
} from "@/lib/league/leagueStore";
import {
  deleteArchivedDraft,
  listArchivedDrafts,
} from "@/lib/archive/draftArchiveStore";

// Heavy/networked modules stubbed (same approach as App.mockIsolation.test).
// NOTE: DraftBoard is intentionally NOT mocked here — we drive the real
// Quick Pick UI so the assertion covers genuine state mutation.
vi.mock("@workspace/access", () => ({
  track: () => {},
  BetaBadge: () => null,
  AnalyticsEvents: {
    guestDraftStarted: "guest_draft_started",
    guestDraftCompleted: "guest_draft_completed",
    recommendationViewed: "recommendation_viewed",
    premiumFeatureClicked: "premium_feature_clicked",
    toolViewed: "tool_viewed",
  },
  UpgradeModal: () => null,
  UpgradePrompt: () => <a href="/pricing">View pricing</a>,
  useEntitlements: () => ({ isPremium: false, isSignedIn: false }),
  useAccountGate: () => ({
    isSignedIn: false,
    requireAccount: () => false,
    gateModal: null,
  }),
}));
vi.mock("@/lib/live/sleeperMarketData", () => ({
  syncSleeperMarketData: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/live/espnMarketData", () => ({
  syncEspnMarketData: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/components/admin/AdminVideoNavLink", () => ({
  AdminVideoNavLink: () => null,
}));

function purgeStores() {
  setActiveLeagueId(null);
  for (const l of [...listSavedLeagues()]) deleteSavedLeague(l.id);
  for (const a of [...listArchivedDrafts()]) deleteArchivedDraft(a.id);
}

beforeEach(() => {
  cleanup();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  purgeStores();
});
afterEach(() => cleanup());

describe("Quick Pick mutates real draft state", () => {
  it("records an opponent pick: player removed from availability + clock advances", async () => {
    render(<App />);
    const applicationHeader = document.querySelector(
      '[data-brand-variant="application"]',
    );
    expect(applicationHeader).toBeTruthy();
    expect(screen.getByTestId("nav-lab").className).toContain(
      "brand-nav__link",
    );
    expect(screen.getByTestId("redraft-premium-entry")).toBeTruthy();

    // The built-in Flock historical league keeps the library non-empty, so
    // intentionally switch to New League before starting a mock.
    fireEvent.click(await screen.findByTestId("new-league"));
    fireEvent.click(await screen.findByRole("button", { name: /Mock Draft/i }));
    fireEvent.click(await screen.findByTestId("mock-start"));
    fireEvent.click(await screen.findByText("Enter Draft Room"));

    // Real draft room is up.
    const room = await screen.findByTestId("draft-room");
    expect(
      document.querySelector('[data-brand-variant="compact"]'),
    ).toBeTruthy();
    expect(screen.queryByTestId("redraft-premium-entry")).toBeNull();

    // The user drafts on slot 1, so pick 1.01 is the user's turn — Quick Pick
    // blocks entry there. Simulate ONE pick to move the clock to an opponent.
    fireEvent.click(await screen.findByTestId("simulate-next-pick"));
    await waitFor(() =>
      expect(within(room).getByText(/Pick 2/)).toBeTruthy(),
    );

    // Open Quick Pick and record a specific opponent player.
    fireEvent.click(screen.getByTestId("quick-pick-trigger"));
    const input = await screen.findByTestId("quick-pick-input");

    // Pick a mid-board player very unlikely to be auto-simmed at 1.02:
    // search by an unambiguous name and grab the first available result's id.
    fireEvent.change(input, { target: { value: "mccaffrey" } });
    const results = await screen.findByTestId("quick-pick-results");
    const firstResult = within(results).getAllByRole("button")[0];
    const testId = firstResult.getAttribute("data-testid")!;
    const playerId = testId.replace("quick-pick-result-", "");

    // Record the pick via Enter (keyboard-first path → App.handleDraftPlayer).
    fireEvent.keyDown(input, { key: "Enter" });

    // Clock advanced to pick 3 (1.01 sim + 1.02 quick pick).
    await waitFor(() =>
      expect(within(room).getByText(/Pick 3/)).toBeTruthy(),
    );

    // The drafted player is no longer selectable as an AVAILABLE quick-pick
    // result (proves it left the availability pool). Re-search the same name.
    fireEvent.change(input, { target: { value: "mccaffrey" } });
    await waitFor(() =>
      expect(screen.queryByTestId(`quick-pick-result-${playerId}`)).toBeNull(),
    );
    // …and it now appears as a disabled already-drafted row instead.
    expect(screen.getByTestId(`quick-pick-drafted-${playerId}`)).toBeTruthy();

    // Undo (existing Undo button, no quick-pick-specific undo) rolls it back:
    // the player becomes available/selectable again and the clock retreats.
    fireEvent.click(screen.getByTestId("undo-last-pick"));
    await waitFor(() =>
      expect(within(room).getByText(/Pick 2/)).toBeTruthy(),
    );
    fireEvent.change(input, { target: { value: "mccaffrey" } });
    await waitFor(() =>
      expect(screen.getByTestId(`quick-pick-result-${playerId}`)).toBeTruthy(),
    );
  }, 20000);
});
