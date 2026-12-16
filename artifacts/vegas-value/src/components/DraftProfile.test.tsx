import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// ── Mocks ───────────────────────────────────────────────────────────────────
const requireAccount = vi.fn(() => false);
const track = vi.fn();
let entitlements = { isPremium: false, isSignedIn: false };

vi.mock("@workspace/access", () => ({
  track: (...args: unknown[]) => track(...args),
  AnalyticsEvents: { premiumFeatureClicked: "premium_feature_clicked" },
  UpgradeModal: ({ open }: { open: boolean }) =>
    open ? <div data-testid="upgrade-modal">upgrade</div> : null,
  useEntitlements: () => entitlements,
  useAccountGate: () => ({
    isSignedIn: entitlements.isSignedIn,
    requireAccount,
    gateModal: null,
  }),
}));

const downloadCsv = vi.fn();
vi.mock("@/lib/vegas/csvExport", async () => {
  const actual = await vi.importActual<typeof import("@/lib/vegas/csvExport")>(
    "@/lib/vegas/csvExport",
  );
  return { ...actual, downloadCsv: (...a: unknown[]) => downloadCsv(...a) };
});

import { DraftProfile } from "@/components/DraftProfile";
import { FIXTURE_RESPONSE } from "@/lib/props/propsFixture";
import type { PlatformDataset, PlatformId } from "@/lib/market/marketModels";

// No platform datasets wired: the board ranks players from their sportsbook
// markets and fills missing stats from the base-pool default projection (the
// stat-level fallback). Set the Edge ADP has been removed entirely.
const datasets: Partial<Record<PlatformId, PlatformDataset>> = {};

function renderProfile() {
  return render(
    <DraftProfile props={FIXTURE_RESPONSE} datasets={datasets} />,
  );
}

beforeEach(() => {
  requireAccount.mockClear();
  track.mockClear();
  downloadCsv.mockClear();
});
afterEach(cleanup);

describe("DraftProfile — premium gating on CSV export", () => {
  it("guest: opens the signup gate + tracks, does NOT download", () => {
    entitlements = { isPremium: false, isSignedIn: false };
    renderProfile();
    fireEvent.click(screen.getByTestId("export-csv"));
    expect(requireAccount).toHaveBeenCalledWith("vegas-value-profile-csv");
    expect(track).toHaveBeenCalled();
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it("free (signed in, not premium): shows UpgradeModal, does NOT download", () => {
    entitlements = { isPremium: false, isSignedIn: true };
    renderProfile();
    expect(screen.queryByTestId("upgrade-modal")).toBeNull();
    fireEvent.click(screen.getByTestId("export-csv"));
    expect(screen.getByTestId("upgrade-modal")).toBeTruthy();
    expect(requireAccount).not.toHaveBeenCalled();
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it("premium: downloads the CSV", () => {
    entitlements = { isPremium: true, isSignedIn: true };
    renderProfile();
    fireEvent.click(screen.getByTestId("export-csv"));
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    const [filename, csv] = downloadCsv.mock.calls[0];
    expect(String(filename)).toMatch(/^vegas-value-sleeper-half-ppr\.csv$/);
    expect(String(csv).split("\n")[0]).toMatch(/^rank,name,position,team,/);
  });
});

describe("DraftProfile — research preview is free", () => {
  it("renders the preview table for guests without gating", () => {
    entitlements = { isPremium: false, isSignedIn: false };
    renderProfile();
    // At least one fixture player is visible in the preview.
    expect(screen.getAllByText(/Bijan Robinson/).length).toBeGreaterThan(0);
    expect(requireAccount).not.toHaveBeenCalled();
  });
});
