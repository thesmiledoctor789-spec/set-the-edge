import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DraftProfilePage from "@/pages/DraftProfilePage";
import { TierListView } from "./TierListView";
import {
  getDraftProfile,
  replaceProfileLibrary,
  setProfileLibraryAccount,
} from "@/lib/profile/draftProfileStore";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";

beforeEach(() => {
  localStorage.clear();
  setProfileLibraryAccount(null);
  replaceProfileLibrary({
    version: 2,
    byLeague: {},
    saved: {},
    deletedByLeague: {},
    deletedSaved: {},
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === "(max-width: 639px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

describe("mobile Draft Profile editor", () => {
  it("reorders the complete ranking with touch-friendly move buttons", () => {
    render(<DraftProfilePage />);

    fireEvent.click(screen.getByTestId("profile-move-up-p002"));

    expect(getDraftProfile().rankings.slice(0, 2)).toEqual(["p002", "p001"]);
    expect(screen.getByText("Bijan Robinson")).toBeTruthy();
  });

  it("assigns tiers through the mobile tap dialog without drag-and-drop", () => {
    const onSetTier = vi.fn();
    render(
      <TierListView
        orderedPlayers={MOCK_PLAYERS.slice(0, 2)}
        profile={{
          version: 2,
          updatedAt: "2026-08-19T12:00:00.000Z",
          preferenceStrength: "balanced",
          players: {},
          rankings: MOCK_PLAYERS.slice(0, 2).map((player) => player.playerId),
        }}
        onSetTier={onSetTier}
      />,
    );

    fireEvent.click(screen.getByTestId("tier-card-p001"));
    fireEvent.click(screen.getByRole("button", { name: "Tier 2" }));

    expect(onSetTier).toHaveBeenCalledWith("p001", 2);
  });
});