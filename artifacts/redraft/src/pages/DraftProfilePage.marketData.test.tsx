import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DraftProfilePage from "./DraftProfilePage";
import {
  replaceProfileLibrary,
  setMarketSelection,
  setProfileLibraryAccount,
} from "@/lib/profile/draftProfileStore";
import { setActiveLeagueId } from "@/lib/league/leagueStore";

beforeEach(() => {
  localStorage.clear();
  setActiveLeagueId(null);
  setMarketSelection({
    adpProviderId: "sleeper",
    projectionProviderId: null,
    format: "Full PPR",
  });
  setProfileLibraryAccount(null);
  replaceProfileLibrary({
    version: 2,
    byLeague: {},
    saved: {},
    deletedByLeague: {},
    deletedSaved: {},
  });
});

afterEach(cleanup);

describe("Draft Profile market ADP", () => {
  it("shows the resolved Sleeper source and the same Marvin ADP as drafting", () => {
    render(<DraftProfilePage />);

    expect(screen.getByTestId("profile-adp-source").textContent).toContain(
      "Sleeper · Full PPR",
    );
    expect(screen.getByTestId("profile-row-p069").textContent).toContain(
      "ADP 75.8",
    );
  });

  it("updates the ADP delta immediately from the current user rank", () => {
    render(<DraftProfilePage />);
    const initialRank = Number(
      screen.getByTestId("profile-user-rank-p002").textContent,
    );
    const initialDelta = Math.round(2.9 - initialRank);

    expect(screen.getByTestId("profile-rank-delta-p002").textContent).toContain(
      initialDelta > 0 ? `▲${initialDelta}` : `▼${-initialDelta}`,
    );

    fireEvent.click(screen.getByTestId("profile-move-up-p002"));

    expect(screen.getByTestId("profile-user-rank-p002").textContent).toBe("1");
    expect(screen.getByTestId("profile-rank-delta-p002").textContent).toContain(
      "▲2",
    );
  });
});