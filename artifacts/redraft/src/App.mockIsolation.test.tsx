// Mock-flow isolation: entering either mock flow (in-site mock, Sleeper mock
// link) must leave the saved-league library (`draftiqu.leagues.v2`) byte
// identical, and mock drafts must land in the Draft Archive — never the
// League Library — on completion or abandonment.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import App from "@/App";
import DraftProfilePage from "@/pages/DraftProfilePage";
import {
  deleteSavedLeague,
  listSavedLeagues,
  saveLeague,
  setActiveLeagueId,
} from "@/lib/league/leagueStore";
import {
  deleteArchivedDraft,
  listArchivedDrafts,
} from "@/lib/archive/draftArchiveStore";
import { leagueFormSchema, defaultLeague, type League } from "@/lib/league";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import { serializeDraft } from "@/lib/draft/serialization";
import {
  buildPlayerPool,
  resolveMarketData,
  formatFromLeague,
} from "@/lib/market/marketDataProvider";
import type { LiveImportResult } from "@/components/live/SleeperConnectPanel";

const LEAGUES_KEY = "draftiqu.leagues.v2";

// ── Heavy/networked modules stubbed out ─────────────────────────────────────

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
// The Sleeper mock connect panel does real network I/O; replace it with a
// button that reports a canned import result through the same callback.
vi.mock("@/components/live/SleeperMockConnectPanel", () => ({
  SleeperMockConnectPanel: (props: {
    onImported: (r: LiveImportResult) => void;
  }) => (
    <button
      data-testid="stub-sleeper-mock-import"
      onClick={() =>
        props.onImported(
          (globalThis as Record<string, unknown>)
            .__sleeperMockResult as LiveImportResult,
        )
      }
    >
      import mock
    </button>
  ),
}));
// The full draft board is irrelevant here — expose just enough controls to
// make picks and finish the draft through the real App handlers.
vi.mock("@/components/draft/DraftBoard", () => ({
  DraftBoard: (props: {
    draft: { draftHistory: unknown[]; draftComplete: boolean };
    onSimulateNextPick: () => void;
    onSimulateEntireDraft: () => void;
  }) => (
    <div>
      <span data-testid="board-picks">{props.draft.draftHistory.length}</span>
      <span data-testid="board-complete">
        {String(props.draft.draftComplete)}
      </span>
      <button data-testid="board-sim-next" onClick={props.onSimulateNextPick}>
        sim next
      </button>
      <button data-testid="board-sim-all" onClick={props.onSimulateEntireDraft}>
        sim all
      </button>
    </div>
  ),
}));

// ── Fixtures / helpers ───────────────────────────────────────────────────────

const savedLeagueSettings: League = leagueFormSchema.parse({
  ...defaultLeague,
  name: "My Real League",
  size: 10,
});

function makeSleeperMockResult(): LiveImportResult {
  const league = leagueFormSchema.parse({
    ...defaultLeague,
    name: "Sleeper Mock Lobby",
    size: 12,
  });
  return {
    provider: {
      id: "sleeper",
      label: "Sleeper",
      disconnect: () => {},
      // Entering the draft room starts a LiveDraftSession, which subscribes
      // to provider events; a no-op subscription keeps that path inert.
      subscribe: () => () => {},
    } as unknown as LiveImportResult["provider"],
    league,
    imported: {
      leagueId: "mock-league-1",
      draftId: "mock-draft-1",
      name: "Sleeper Mock Lobby",
      size: 12,
      scoring: "Half PPR",
      rosterSlots: {
        qbSlots: 1,
        rbSlots: 2,
        wrSlots: 2,
        teSlots: 1,
        flexSlots: 1,
        superflex: false,
        kSlots: 0,
        defSlots: 0,
        benchSpots: 6,
      },
      scoringSettings: {
        passingTds: 4,
        passingYards: 25,
        rushYards: 10,
        receivingYards: 10,
        receptionPoints: 0.5,
        rushingTds: 6,
        receivingTds: 6,
        interceptions: -2,
        fumblesLost: -2,
        tePremium: false,
        tePremiumBonus: 0,
      },
      teamNames: Array.from({ length: 12 }, (_, i) => `Team ${i + 1}`),
      managerNames: Array.from({ length: 12 }, () => null),
      userDraftSlot: 3,
      keepers: [],
      rounds: 15,
    },
  };
}

/** Let the debounced persistence effects (300/400ms) fire (or prove they
 *  were correctly suppressed). */
async function settlePersistence() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 700));
  });
}

function purgeStores() {
  setActiveLeagueId(null);
  for (const l of [...listSavedLeagues()]) deleteSavedLeague(l.id);
  for (const a of [...listArchivedDrafts()]) deleteArchivedDraft(a.id);
}

/** Seed one saved league (left active, as after a real session) and return
 *  the raw byte snapshot of the library. */
async function seedSavedLeague(): Promise<string> {
  saveLeague(savedLeagueSettings, {});
  const raw = localStorage.getItem(LEAGUES_KEY);
  expect(raw).toBeTruthy();
  return raw!;
}

/** From a freshly rendered App with an open saved league: leave it and get
 *  to the provider grid (New League screen). */
async function goToProviderGrid() {
  // Leave the open league (Dismiss on the summary card).
  fireEvent.click(screen.getByText("Dismiss"));
  // Library screen → New League → provider grid.
  fireEvent.click(await screen.findByTestId("new-league"));
}

/** A fresh install still contains the built-in Flock historical fixture, so
 *  tests that are not opening a user-saved league enter New League directly. */
async function goFromLibraryToProviderGrid() {
  fireEvent.click(await screen.findByTestId("new-league"));
}

beforeEach(() => {
  cleanup();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  purgeStores();
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe("mock flows never touch the League Library", () => {
  it("in-site mock: setup + draft leave draftiqu.leagues.v2 byte-identical", async () => {
    await seedSavedLeague();
    render(<App />);
    await settlePersistence(); // absorb any open-league transitional writes
    const before = localStorage.getItem(LEAGUES_KEY)!;

    await goToProviderGrid();
    fireEvent.click(screen.getByRole("button", { name: "Mock Draft" }));
    fireEvent.click(await screen.findByTestId("mock-start"));

    // Mock setup screen is showing; enter the draft room and make picks.
    fireEvent.click(await screen.findByText("Enter Draft Room"));
    fireEvent.click(await screen.findByTestId("board-sim-next"));
    fireEvent.click(screen.getByTestId("board-sim-next"));
    await waitFor(() =>
      expect(Number(screen.getByTestId("board-picks").textContent)).toBeGreaterThan(0),
    );
    await settlePersistence();

    expect(localStorage.getItem(LEAGUES_KEY)).toBe(before);
    // The mock league itself must not have been saved either.
    expect(listSavedLeagues()).toHaveLength(1);
  });

  it("Sleeper mock link: import + draft leave draftiqu.leagues.v2 byte-identical", async () => {
    (globalThis as Record<string, unknown>).__sleeperMockResult =
      makeSleeperMockResult();
    await seedSavedLeague();
    render(<App />);
    await settlePersistence();
    const before = localStorage.getItem(LEAGUES_KEY)!;

    await goToProviderGrid();
    fireEvent.click(screen.getByRole("button", { name: "Sleeper Mock Link" }));
    fireEvent.click(await screen.findByTestId("stub-sleeper-mock-import"));

    // Imported mock setup screen; enter the room and pick.
    fireEvent.click(await screen.findByText("Enter Draft Room"));
    fireEvent.click(await screen.findByTestId("board-sim-next"));
    await waitFor(() =>
      expect(Number(screen.getByTestId("board-picks").textContent)).toBeGreaterThan(0),
    );
    await settlePersistence();

    expect(localStorage.getItem(LEAGUES_KEY)).toBe(before);
    expect(listSavedLeagues()).toHaveLength(1);
  });

  it("editing the mock's setup never patches the saved league", async () => {
    await seedSavedLeague();
    render(<App />);
    await settlePersistence();
    const before = localStorage.getItem(LEAGUES_KEY)!;

    await goToProviderGrid();
    fireEvent.click(screen.getByRole("button", { name: "Mock Draft" }));
    fireEvent.click(await screen.findByTestId("mock-start"));

    // Edit a team name on the mock's setup panel — the debounced setup
    // persistence must not write it onto the previously active league.
    const inputs = screen.getAllByRole("textbox");
    fireEvent.change(inputs[0], { target: { value: "Sneaky Mock Team" } });
    await settlePersistence();

    expect(localStorage.getItem(LEAGUES_KEY)).toBe(before);
    expect(JSON.stringify(listSavedLeagues())).not.toContain("Sneaky Mock Team");
  });
});

describe("mock drafts land in the Draft Archive", () => {
  it("abandoning a mock with picks archives it exactly once", async () => {
    render(<App />);
    await goFromLibraryToProviderGrid();
    fireEvent.click(await screen.findByRole("button", { name: "Mock Draft" }));
    fireEvent.click(await screen.findByTestId("mock-start"));
    fireEvent.click(await screen.findByText("Enter Draft Room"));
    fireEvent.click(await screen.findByTestId("board-sim-next"));
    await waitFor(() =>
      expect(Number(screen.getByTestId("board-picks").textContent)).toBeGreaterThan(0),
    );

    // Exit the draft (confirm() is stubbed to accept).
    fireEvent.click(screen.getByTestId("exit-draft"));
    await waitFor(() => expect(listArchivedDrafts()).toHaveLength(1));
    expect(listArchivedDrafts()[0].source).toBe("mock");
    expect(listArchivedDrafts()[0].complete).toBe(false);
    expect(listSavedLeagues()).toHaveLength(0);
  });

  it("completing a mock then exiting archives exactly one entry", async () => {
    render(<App />);
    await goFromLibraryToProviderGrid();
    fireEvent.click(await screen.findByRole("button", { name: "Mock Draft" }));
    fireEvent.click(await screen.findByTestId("mock-start"));
    fireEvent.click(await screen.findByText("Enter Draft Room"));
    fireEvent.click(await screen.findByTestId("board-sim-all"));
    await waitFor(
      () =>
        expect(screen.getByTestId("board-complete").textContent).toBe("true"),
      { timeout: 25000 },
    );
    // Completion auto-archives…
    await waitFor(() => expect(listArchivedDrafts()).toHaveLength(1));
    // …and exiting afterwards must not add a second entry.
    fireEvent.click(screen.getByTestId("exit-draft"));
    await settlePersistence();
    expect(listArchivedDrafts()).toHaveLength(1);
    expect(listArchivedDrafts()[0].complete).toBe(true);
    expect(listSavedLeagues()).toHaveLength(0);
  });

  it("abandoning a mock with no picks archives nothing", async () => {
    render(<App />);
    await goFromLibraryToProviderGrid();
    fireEvent.click(await screen.findByRole("button", { name: "Mock Draft" }));
    fireEvent.click(await screen.findByTestId("mock-start"));
    fireEvent.click(await screen.findByText("Enter Draft Room"));
    fireEvent.click(screen.getByTestId("exit-draft"));
    await settlePersistence();
    expect(listArchivedDrafts()).toHaveLength(0);
  });
});

describe("re-opening a completed league draft does not duplicate its archive", () => {
  it("mount → archive; remount (reopen) → still exactly one entry", async () => {
    // Build a genuinely completed draft for the saved league.
    const pool = buildPlayerPool(
      resolveMarketData({
        linkedPlatform: null,
        selection: null,
        format: formatFromLeague(savedLeagueSettings),
      }),
      savedLeagueSettings,
    );
    let d = createDraft(savedLeagueSettings, pool, { userDraftSlot: 1 });
    while (!d.draftComplete) d = draftPlayer(d, d.availablePlayers[0].playerId);
    saveLeague(savedLeagueSettings, { draft: serializeDraft(d) });

    // First open: the completion effect auto-archives once.
    const first = render(<App />);
    await waitFor(() => expect(listArchivedDrafts()).toHaveLength(1));
    await settlePersistence();
    first.unmount();

    // Reopen (fresh mount, same persisted state): dedupe must hold.
    render(<App />);
    await settlePersistence();
    expect(listArchivedDrafts()).toHaveLength(1);
    expect(listArchivedDrafts()[0].source).toBe("league");
  });
});

describe("restoring linked market context", () => {
  it("keeps the saved linked provider authoritative after a fresh mount", async () => {
    saveLeague(
      { ...savedLeagueSettings, scoring: "Full PPR" },
      {
        link: {
          provider: "sleeper",
          leagueId: "linked-league",
          draftId: "linked-draft",
        },
        marketSelection: {
          adpProviderId: "espn",
          projectionProviderId: null,
          format: "Full PPR",
        },
      },
    );

    render(<App />);

    expect(
      (await screen.findByTestId("market-resolved-summary")).textContent,
    ).toContain("Resolved: ADP Sleeper");
  });

  it("carries a manual source change into Rankings without waiting for debounce", async () => {
    saveLeague(
      { ...savedLeagueSettings, scoring: "Full PPR" },
      {
        marketSelection: {
          adpProviderId: null,
          projectionProviderId: null,
          format: "Full PPR",
        },
      },
    );
    const app = render(<App />);
    fireEvent.change(await screen.findByTestId("market-adp-select"), {
      target: { value: "sleeper" },
    });

    app.unmount();
    render(<DraftProfilePage />);

    expect(screen.getByTestId("profile-adp-source").textContent).toContain(
      "Sleeper · Full PPR",
    );
    expect(screen.getByTestId("profile-row-p069").textContent).toContain(
      "ADP 75.8",
    );
  });
});
