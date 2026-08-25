import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AdminVideoNavLink } from "./AdminVideoNavLink";
import { VideoRedraftPage } from "@/pages/admin/VideoRedraftPage";
import {
  FLOCK_FIXED_LEAGUE_ID,
  fixedPickCount,
} from "@/lib/historical/fixedFlockLeague";
import {
  deleteSavedLeague,
  getSavedLeague,
  patchSavedLeague,
  saveLeagueWithId,
} from "@/lib/league/leagueStore";
import { deserializeDraft, serializeDraft } from "@/lib/draft/serialization";
import { createFlockFixedDraft } from "@/lib/historical/fixedFlockLeague";

const access = vi.hoisted(() => ({
  status: "denied" as "loading" | "allowed" | "denied",
  isAdmin: false,
}));

vi.mock("@/hooks/useAdminAccess", () => ({
  useAdminAccess: () => access,
}));
vi.mock("@/components/admin/VideoDraftRoom", () => ({
  VideoDraftRoom: () => <div data-testid="video-draft-room-stub" />,
}));
vi.mock("@/components/admin/VideoCompletionBoard", () => ({
  VideoCompletionBoard: () => <div data-testid="video-completion-stub" />,
}));

beforeEach(() => {
  cleanup();
  deleteSavedLeague(FLOCK_FIXED_LEAGUE_ID);
  access.status = "denied";
  access.isAdmin = false;
});
afterEach(() => cleanup());

describe("Video admin access", () => {
  it("does not expose the Video tab or workflow to a non-admin", () => {
    const nav = render(<AdminVideoNavLink />);
    expect(screen.queryByTestId("nav-video")).toBeNull();
    nav.unmount();

    render(<VideoRedraftPage />);
    expect(screen.getByText("Clearance Denied")).toBeTruthy();
    expect(screen.queryByTestId("video-flock-card")).toBeNull();
  });

  it("shows the tab and creates one resumable Fixed version for an admin", () => {
    access.status = "allowed";
    access.isAdmin = true;
    const nav = render(<AdminVideoNavLink />);
    expect(screen.getByTestId("nav-video")).toBeTruthy();
    nav.unmount();

    const page = render(<VideoRedraftPage />);
    expect(screen.getByTestId("video-flock-card")).toBeTruthy();
    fireEvent.click(screen.getByTestId("create-fixed-version"));
    expect(screen.getByTestId("video-draft-room-stub")).toBeTruthy();
    const saved = getSavedLeague(FLOCK_FIXED_LEAGUE_ID);
    const draft = deserializeDraft(saved?.draft);
    expect(saved?.league.name).toBe("Flock League — Fixed");
    expect(draft && fixedPickCount(draft)).toBe(0);

    page.unmount();
    render(<VideoRedraftPage />);
    expect(screen.getByTestId("open-fixed-version")).toBeTruthy();
  });

  it("refuses a corrupted Fixed snapshot and recreates it from the canonical source", () => {
    access.status = "allowed";
    access.isAdmin = true;
    const corrupted = createFlockFixedDraft();
    if (corrupted.source?.kind !== "historical-fixed") {
      throw new Error("Expected Fixed metadata.");
    }
    corrupted.source.editablePickOveralls[0] = 1;
    const saved = getSavedLeague(FLOCK_FIXED_LEAGUE_ID);
    if (saved) {
      patchSavedLeague(FLOCK_FIXED_LEAGUE_ID, {
        draft: serializeDraft(corrupted),
      });
    } else {
      saveLeagueWithId(
        FLOCK_FIXED_LEAGUE_ID,
        corrupted.leagueSettings,
        { draft: serializeDraft(corrupted) },
      );
    }

    render(<VideoRedraftPage />);
    expect(screen.getByTestId("create-fixed-version")).toBeTruthy();
    fireEvent.click(screen.getByTestId("create-fixed-version"));
    expect(screen.getByTestId("video-draft-room-stub")).toBeTruthy();
    const repaired = deserializeDraft(
      getSavedLeague(FLOCK_FIXED_LEAGUE_ID)?.draft,
    );
    expect(
      repaired?.source?.kind === "historical-fixed"
        ? repaired.source.editablePickOveralls[0]
        : null,
    ).toBe(5);
  });
});