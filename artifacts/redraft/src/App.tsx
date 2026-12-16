import { useEffect, useMemo, useRef, useState } from "react";
import {
  getSavedLeague,
  patchSavedLeague,
  saveLeague,
  setActiveLeagueId,
  useActiveLeagueId,
  useSavedLeagues,
  type SavedDraftSetup,
  type SavedLeague,
} from "@/lib/league/leagueStore";
import { serializeDraft } from "@/lib/draft/serialization";
import { setMarketSelection } from "@/lib/profile/draftProfileStore";
import { defaultMarketSelection } from "@/lib/market/marketModels";
import type { SavedImportedInfo } from "@/lib/league/leagueStore";
import { SavedLeaguesList } from "@/components/league/SavedLeaguesList";
import { UserRound, Plus, ArrowLeft, FlaskConical } from "lucide-react";
import {
  BrandHeader,
  BrandIdentity,
  ProductNavigation,
} from "@workspace/brand";
import { LeagueProviderGrid, Provider } from "@/components/league/LeagueProviderGrid";
import { LeagueSetupForm } from "@/components/league/LeagueSetupForm";
import { LeagueSummary } from "@/components/league/LeagueSummary";
import { League } from "@/lib/league";
import {
  createDraft,
  draftPlayer,
  undoLastPick,
} from "@/lib/draft/engine";
import {
  SimulatedPickDebug,
  simulateNextPick,
} from "@/lib/simulation/simulationEngine";
import {
  buildPlayerPool,
  draftMarketContext,
  formatFromLeague,
  resolveMarketData,
} from "@/lib/market/marketDataProvider";
import { syncSleeperMarketData } from "@/lib/live/sleeperMarketData";
import { syncEspnMarketData } from "@/lib/live/espnMarketData";
import { EspnConnectPanel } from "@/components/live/EspnConnectPanel";
import { MarketSourcePanel } from "@/components/league/MarketSourcePanel";
import { useMarketSelection } from "@/lib/profile/draftProfileStore";
import type { Draft, PickDecisionSnapshot } from "@/lib/draft/models";
import { DraftBoard } from "@/components/draft/DraftBoard";
import {
  DraftSetup,
  DraftSetupPanel,
  defaultDraftSetup,
  validateDraftSetup,
} from "@/components/draft/DraftSetupPanel";
import { Button } from "@/components/ui/button";
import {
  SleeperConnectPanel,
  type LiveImportResult,
} from "@/components/live/SleeperConnectPanel";
import { SleeperMockConnectPanel } from "@/components/live/SleeperMockConnectPanel";
import { MockDraftPanel } from "@/components/mock/MockDraftPanel";
import { DraftArchivePanel } from "@/components/archive/DraftArchivePanel";
import {
  archiveDraft,
  useArchivedDrafts,
  type DraftArchiveSource,
} from "@/lib/archive/draftArchiveStore";
import { LiveDraftBanner } from "@/components/live/LiveDraftBanner";
import { LiveDraftSession } from "@/lib/live/liveDraftSync";
import { buildPlayerMatcher } from "@/lib/live/liveDraftEngine";
import {
  AnalyticsEvents,
  UpgradePrompt,
  track,
  useEntitlements,
} from "@workspace/access";
import { AdminVideoNavLink } from "@/components/admin/AdminVideoNavLink";

function PremiumSetupPrompt() {
  const { entitlements, isSignedIn, isPremium, isFounder, isLoading } =
    useEntitlements();

  if (
    isLoading ||
    (isSignedIn && !entitlements) ||
    isPremium ||
    isFounder
  ) {
    return null;
  }

  return (
    <section
      className="w-full max-w-3xl"
      aria-label="Set the Edge Premium"
      data-testid="redraft-premium-entry"
    >
      <UpgradePrompt
        title="Build your own rankings"
        description="Set the Edge Premium adds a custom rankings workspace: your own ranking sets, tiers, history and exports. The draft tools stay free."
        href="/premium"
        ctaLabel="Explore Premium"
        className="border-amber-400/20 bg-card/80 shadow-sm [&_h3]:text-sm [&_p]:text-xs [&_a]:mt-3 [&_a]:py-1.5"
      />
    </section>
  );
}

/**
 * Rebuild a live DraftSetup from a persisted snapshot, defensively clamping
 * to the current league size (a v1 record has no setup; a stale one may have
 * a different size). Falls back to the default setup shape when needed.
 */
function restoreDraftSetup(saved: SavedDraftSetup, league: League): DraftSetup {
  const base = defaultDraftSetup(league);
  const teamNames = base.teamNames.map(
    (fallback, i) => saved.teamNames[i] ?? fallback,
  );
  const userSlot =
    saved.userSlot >= 1 && saved.userSlot <= league.size
      ? saved.userSlot
      : base.userSlot;
  const keepers = saved.keepers
    .filter((k) => k.slot >= 1 && k.slot <= league.size)
    .map((k) => ({ slot: k.slot, playerId: k.playerId, round: k.round }));
  const tradedPicks = (saved.tradedPicks ?? [])
    .filter(
      (t) =>
        t.fromSlot >= 1 &&
        t.fromSlot <= league.size &&
        (t.toSlot === null || (t.toSlot >= 1 && t.toSlot <= league.size)),
    )
    .map((t) => ({ round: t.round, fromSlot: t.fromSlot, toSlot: t.toSlot }));
  return { teamNames, userSlot, keepers, tradedPicks };
}

/** DraftSetup → persisted SavedDraftSetup (structurally identical plain data). */
function toSavedDraftSetup(setup: DraftSetup): SavedDraftSetup {
  return {
    teamNames: setup.teamNames,
    userSlot: setup.userSlot,
    keepers: setup.keepers.map((k) => ({
      slot: k.slot,
      playerId: k.playerId,
      round: k.round,
    })),
    tradedPicks: (setup.tradedPicks ?? []).map((t) => ({
      round: t.round,
      fromSlot: t.fromSlot,
      toSlot: t.toSlot,
    })),
  };
}

function App() {
  // Fire once when the tool mounts.
  useEffect(() => {
  }, []);

  const activeLeagueId = useActiveLeagueId();
  const savedLeagues = useSavedLeagues();
  const [provider, setProvider] = useState<Provider | null>(() =>
    activeLeagueId ? "manual" : null,
  );
  // Landing view when no league is open: the League Library is primary once
  // any saved leagues exist; "new" drops the user into provider/Manual Setup.
  const [landingView, setLandingView] = useState<"library" | "new">("library");
  const marketSelection = useMarketSelection();
  // Resume the active saved league across visits.
  const [savedLeague, setSavedLeague] = useState<League | null>(
    () => (activeLeagueId ? getSavedLeague(activeLeagueId)?.league : null) ?? null,
  );
  const [draftSetup, setDraftSetup] = useState<DraftSetup | null>(() => {
    if (!activeLeagueId) return null;
    const saved = getSavedLeague(activeLeagueId);
    if (!saved) return null;
    return saved.draftSetup
      ? restoreDraftSetup(saved.draftSetup, saved.league)
      : defaultDraftSetup(saved.league);
  });
  const [draft, setDraft] = useState<Draft | null>(
    () =>
      (activeLeagueId ? getSavedLeague(activeLeagueId)?.draft : null) ?? null,
  );
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  const [simLog, setSimLog] = useState<SimulatedPickDebug[]>([]);
  // Live Draft Mode: provider + import from a connected platform draft.
  const [liveImport, setLiveImport] = useState<LiveImportResult | null>(null);
  const [liveSession, setLiveSession] = useState<LiveDraftSession | null>(null);
  const liveSessionRef = useRef<LiveDraftSession | null>(null);
  // Mock draft mode: a draft with no saved league behind it. "sleeper-mock"
  // is a linked Sleeper mock lobby; "mock" is a purely local practice draft.
  // Mock drafts are never written to the League Library — they land in the
  // Draft Archive when they finish (or are abandoned).
  const [mockMode, setMockMode] = useState<"sleeper-mock" | "mock" | null>(null);
  const archivedDrafts = useArchivedDrafts();
  // Guards against double auto-archiving the same draft (complete + exit).
  const draftArchivedRef = useRef(false);

  // Imported team/member metadata (team names, manager names, user slot) for
  // the active league. Populated from a fresh platform import AND restored
  // from a saved snapshot on Open League, so member info survives a reload
  // even though the live provider connection itself does not.
  const [restoredImport, setRestoredImport] = useState<SavedImportedInfo | null>(
    () =>
      (activeLeagueId ? getSavedLeague(activeLeagueId)?.imported : null) ?? null,
  );

  // Restore gating: the debounced persistence effects must NOT fire the
  // transitional write that happens while a freshly opened league is being
  // restored (otherwise the previous league's still-global market selection
  // could leak into the newly opened league). Each flag skips exactly the
  // first effect run after a restore, after which normal auto-persist resumes.
  const skipSetupPersistRef = useRef(false);
  const skipDraftPersistRef = useRef(false);
  // Mirrors activeLeagueId synchronously so already-scheduled (debounced)
  // persistence callbacks can detect the league they captured is no longer
  // active and bail instead of writing stale state onto it. Updated in
  // render AND set eagerly by detachActiveLeague (before React re-renders).
  const activeLeagueIdRef = useRef(activeLeagueId);
  activeLeagueIdRef.current = activeLeagueId;

  // Platform of the linked league — set once a Sleeper league is imported.
  // The market resolver then prefers Sleeper ADP/projections IF such
  // datasets exist, falling back per-source otherwise.
  const persistedLinkedPlatform = activeLeagueId
    ? getSavedLeague(activeLeagueId)?.link?.provider ?? null
    : null;
  const linkedPlatform = liveImport
    ? liveImport.provider.id === "espn"
      ? "espn"
      : "sleeper"
    : persistedLinkedPlatform
      ? persistedLinkedPlatform
    : provider === "sleeper" || provider === "espn"
      ? provider
      : provider === "sleeper-mock"
        ? "sleeper"
        : null;

  // Bumped after a linked-platform market sync so the pool memo re-reads
  // the freshly saved datasets from the registry.
  const [marketVersion, setMarketVersion] = useState(0);
  // Generation counter guarding in-flight Sleeper market syncs: bumped on
  // every import/reset/provider change so a stale response never saves
  // datasets or bumps marketVersion for a no-longer-active import.
  const marketSyncGenRef = useRef(0);

  // Resolve market data (ADP and projections INDEPENDENTLY) and build the
  // draft player pool. Simulation keeps using market ADP only — user
  // preferences never enter here.
  const resolvedMarket = useMemo(() => {
    if (!savedLeague) return null;
    return resolveMarketData({
      linkedPlatform,
      selection: marketSelection,
      format: formatFromLeague(savedLeague),
    });
    // marketVersion re-resolves after a linked-platform data sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedLeague, linkedPlatform, marketSelection, marketVersion]);
  const playerPool = useMemo(
    () =>
      savedLeague && resolvedMarket
        ? buildPlayerPool(resolvedMarket, savedLeague)
        : null,
    [resolvedMarket, savedLeague],
  );

  // The Library is the primary landing screen whenever saved leagues exist
  // and the user hasn't chosen to create a new one.
  const showLibrary =
    landingView === "library" &&
    (savedLeagues.length > 0 || archivedDrafts.length > 0);

  const handleNewLeague = () => {
    marketSyncGenRef.current++;
    setLandingView("new");
    setProvider(null);
    setRestoredImport(null);
    setMockMode(null);
    if (liveImport) {
      liveImport.provider.disconnect();
      setLiveImport(null);
    }
  };

  const handleShowLibrary = () => {
    setLandingView("library");
    setProvider(null);
    setRestoredImport(null);
    setMockMode(null);
    if (liveImport) {
      liveImport.provider.disconnect();
      setLiveImport(null);
    }
  };

  const handleProviderSelect = (selected: Provider) => {
    marketSyncGenRef.current++;
    setProvider(selected);
    setLandingView("new");
    setMockMode(null);
    if (savedLeague) {
      setSavedLeague(null);
    }
    if (liveImport) {
      liveImport.provider.disconnect();
      setLiveImport(null);
    }
  };

  /** Archive the given draft (once) into the Draft Archive. */
  const archiveCurrentDraft = (d: Draft | null, source: DraftArchiveSource) => {
    if (
      !d ||
      d.source?.kind === "historical-import" ||
      d.draftHistory.length === 0 ||
      draftArchivedRef.current
    )
      return;
    draftArchivedRef.current = true;
    archiveDraft({ draft: d, source });
  };

  const currentArchiveSource: DraftArchiveSource = mockMode ?? "league";

  /** A Sleeper mock lobby was linked: set up a live draft WITHOUT saving a
   *  league to the library. The draft is archived when it ends. */
  /** Mock flows must never write to the League Library: detach any active
   *  saved league and suppress the persistence effects' transitional run so
   *  the mock's setup/draft can't be patched onto a saved league. */
  const detachActiveLeague = () => {
    skipSetupPersistRef.current = true;
    skipDraftPersistRef.current = true;
    // Eagerly invalidate any debounced persistence callback that is already
    // scheduled for the outgoing league — it checks this ref when it fires,
    // so the mock's state can never be patched onto the saved league even
    // if the timer beats React's cleanup.
    activeLeagueIdRef.current = null;
    setActiveLeagueId(null);
  };

  const handleMockImported = (result: LiveImportResult) => {
    detachActiveLeague();
    setLiveImport(result);
    const setup = defaultDraftSetup(result.league);
    setup.teamNames = result.imported.teamNames.slice(0, result.league.size);
    setRestoredImport({
      teamNames: result.imported.teamNames,
      managerNames: result.imported.managerNames,
      userDraftSlot: result.imported.userDraftSlot,
    });
    setSavedLeague(result.league);
    setDraftSetup(setup);
    setMockMode("sleeper-mock");
    // Pull live Sleeper ADP + projections for this format (best effort).
    const gen = ++marketSyncGenRef.current;
    const isActive = () => marketSyncGenRef.current === gen;
    syncSleeperMarketData(formatFromLeague(result.league), { isActive })
      .then(() => {
        if (isActive()) setMarketVersion((v) => v + 1);
      })
      .catch((err) => console.warn("Sleeper market data sync failed:", err));
  };

  /** Start an in-site mock draft from quick settings — no saved league. */
  const handleStartMock = (league: League) => {
    marketSyncGenRef.current++;
    detachActiveLeague();
    setRestoredImport(null);
    setSavedLeague(league);
    setDraftSetup(defaultDraftSetup(league));
    setMockMode("mock");
  };

  const handleLiveImported = (result: LiveImportResult) => {
    // Import league settings, save it to the library, and prefill the draft
    // setup with the provider's draft order / team names / user slot.
    setLiveImport(result);
    const setup = defaultDraftSetup(result.league);
    setup.teamNames = result.imported.teamNames.slice(0, result.league.size);
    if (result.imported.userDraftSlot)
      setup.userSlot = result.imported.userDraftSlot;
    const importedInfo: SavedImportedInfo = {
      teamNames: result.imported.teamNames,
      managerNames: result.imported.managerNames,
      userDraftSlot: result.imported.userDraftSlot,
    };
    // Hold the member metadata in usable app state (surfaced in setup) and
    // snapshot it + the re-link identifiers with the league so re-opening it
    // restores the same linkage context.
    setRestoredImport(importedInfo);
    saveLeague(result.league, {
      draftSetup: setup,
      imported: importedInfo,
      link: {
        provider: result.provider.id === "espn" ? "espn" : "sleeper",
        leagueId: result.imported.leagueId,
        draftId: result.imported.draftId,
      },
    });
    setSavedLeague(result.league);
    setDraftSetup(setup);
    // Pull live Sleeper ADP + projections for this league's format. The
    // resolver prefers them (linkedPlatform) once saved; failures simply
    // leave the existing fallback chain in place.
    const gen = ++marketSyncGenRef.current;
    const isActive = () => marketSyncGenRef.current === gen;
    const format = formatFromLeague(result.league);
    const sync =
      result.provider.id === "espn"
        ? syncEspnMarketData(format, { isActive })
        : syncSleeperMarketData(format, { isActive });
    sync
      .then(() => {
        if (isActive()) setMarketVersion((v) => v + 1);
      })
      .catch((err) =>
        console.warn(`${result.provider.label} market data sync failed:`, err),
      );
  };

  const handleCreateLeague = (league: League) => {
    marketSyncGenRef.current++;
    // A brand-new manual league has no imported members and a DETERMINISTIC
    // (default) market selection — it must not inherit the previously open
    // league's selection.
    setRestoredImport(null);
    setMarketSelection(defaultMarketSelection);
    // Persist to the league library and make it active (its Draft Profile
    // is keyed by this league id). Snapshot the default setup + default
    // selection so re-opening an untouched league restores its setup rather
    // than Manual Setup.
    const setup = defaultDraftSetup(league);
    saveLeague(league, {
      draftSetup: toSavedDraftSetup(setup),
      marketSelection: defaultMarketSelection,
    });
    setSavedLeague(league);
    setDraftSetup(setup);
    // User can manually start draft from the summary
  };

  const handleOpenSavedLeague = (saved: SavedLeague) => {
    marketSyncGenRef.current++;
    // Suppress the first (transitional) auto-persist for both setup and draft
    // so restoring this league can't write the previous league's state onto
    // it before restore has fully applied.
    skipSetupPersistRef.current = true;
    skipDraftPersistRef.current = true;
    setActiveLeagueId(saved.id);
    // Re-link context: restore the linked platform so the market resolver
    // prefers its datasets. The live provider itself is not restored (it
    // requires re-auth); the draft state is restored from the snapshot.
    setProvider(saved.link ? saved.link.provider : "manual");
    setLiveImport(null);
    // Restore the imported team/member metadata into usable app state (or
    // clear it for a manually-created league) so team/manager/user-slot info
    // is available exactly where the live import surfaced it.
    setRestoredImport(saved.imported ?? null);
    setMockMode(null);
    // Market selection is per-league and DETERMINISTIC on open: apply the
    // league's pinned selection, or explicitly reset to the default when it
    // has none — never inherit the previously open league's selection.
    setMarketSelection(saved.marketSelection ?? defaultMarketSelection);
    setSavedLeague(saved.league);
    setDraftSetup(
      saved.draftSetup
        ? restoreDraftSetup(saved.draftSetup, saved.league)
        : defaultDraftSetup(saved.league),
    );
    // Land in the draft room when a draft was in progress; otherwise the
    // setup/summary screen (never Manual Setup).
    setDraft(saved.draft ?? null);
    setSimLog([]);
  };

  const handleReset = () => {
    // Back to the league list — the league itself stays saved.
    marketSyncGenRef.current++;
    liveSessionRef.current?.stop();
    liveSessionRef.current = null;
    setLiveSession(null);
    if (liveImport) {
      liveImport.provider.disconnect();
      setLiveImport(null);
    }
    setActiveLeagueId(null);
    setSavedLeague(null);
    setDraftSetup(null);
    setProvider(null);
    setDraft(null);
    setRestoredImport(null);
    setMockMode(null);
    // Returning to landing without a selected league shows the Library.
    setLandingView("library");
  };

  const handleStartDraft = () => {
    if (!savedLeague || !draftSetup) return;
    if (validateDraftSetup(draftSetup, savedLeague).length > 0) return;
    const teamNames: Partial<Record<number, string>> = {};
    draftSetup.teamNames.forEach((name, i) => {
      if (name.trim()) teamNames[i + 1] = name.trim();
    });
    if (!playerPool) return;
    // A draft with picks being replaced is archived, never silently lost.
    archiveCurrentDraft(draftRef.current, currentArchiveSource);
    draftArchivedRef.current = false;
    const newDraft = createDraft(savedLeague, playerPool, {
      marketContext: resolvedMarket
        ? draftMarketContext(resolvedMarket)
        : undefined,
      userDraftSlot: draftSetup.userSlot,
      teamNames,
      keepers: draftSetup.keepers
        .filter((k) => k.playerId !== null)
        .map((k) => ({
          draftSlot: k.slot,
          playerId: k.playerId as string,
          round: k.round,
        })),
      // Validation blocks starting with an unassigned receiving team, so the
      // filter is a type-level guarantee, not a silent drop.
      tradedPicks: (draftSetup.tradedPicks ?? [])
        .filter((t): t is typeof t & { toSlot: number } => t.toSlot !== null)
        .map((t) => ({
          round: t.round,
          fromSlot: t.fromSlot,
          toSlot: t.toSlot,
        })),
    });
    setDraft(newDraft);
    setSimLog([]);
    track(AnalyticsEvents.guestDraftStarted, { tool: "redraft" });

    // Live Draft Mode: start synchronizing provider picks with the draft.
    liveSessionRef.current?.stop();
    liveSessionRef.current = null;
    setLiveSession(null);
    if (liveImport) {
      draftRef.current = newDraft;
      const session = new LiveDraftSession({
        provider: liveImport.provider,
        draftId: liveImport.imported.draftId,
        pool: playerPool,
        host: {
          getDraft: () => draftRef.current,
          setDraft: (next) => {
            draftRef.current = next;
            setDraft(next);
          },
        },
      });
      session.start();
      liveSessionRef.current = session;
      setLiveSession(session);
    }
  };

  // Map imported keepers onto the local pool once both are available.
  useEffect(() => {
    if (!liveImport || !playerPool || liveImport.imported.keepers.length === 0)
      return;
    const matcher = buildPlayerMatcher(playerPool);
    setDraftSetup((prev) => {
      if (!prev || prev.keepers.length > 0) return prev;
      const keepers = liveImport.imported.keepers.flatMap((k) => {
        const playerId = matcher.match(k);
        return playerId
          ? [{ slot: k.draftSlot, playerId, round: k.round }]
          : [];
      });
      return keepers.length > 0 ? { ...prev, keepers } : prev;
    });
  }, [liveImport, playerPool]);

  // Fire draft_completed once when the draft finishes.
  const draftCompleteReportedRef = useRef(false);
  useEffect(() => {
    if (
      draft?.draftComplete &&
      draft.source?.kind !== "historical-import" &&
      !draftCompleteReportedRef.current
    ) {
      draftCompleteReportedRef.current = true;
      track(AnalyticsEvents.guestDraftCompleted, { tool: "redraft" });
      // Auto-archive on completion (duplicate snapshots are rejected by the
      // store, so re-opening an already-archived draft won't re-add it).
      archiveCurrentDraft(draft, currentArchiveSource);
    }
    if (!draft) {
      draftCompleteReportedRef.current = false;
      draftArchivedRef.current = false;
    }
    // archiveCurrentDraft/currentArchiveSource are stable per render context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  // Stop live sync when leaving the app.
  useEffect(() => () => liveSessionRef.current?.stop(), []);

  // On first mount with a resumed active league, deterministically apply that
  // league's market selection (or the default) and skip the transitional
  // auto-persist run — same guarantee as Open League, for a page reload.
  useEffect(() => {
    if (!activeLeagueId) return;
    const saved = getSavedLeague(activeLeagueId);
    if (!saved) return;
    skipSetupPersistRef.current = true;
    skipDraftPersistRef.current = true;
    setMarketSelection(saved.marketSelection ?? defaultMarketSelection);
    // Run once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Auto-persist the saved-league snapshot ─────────────────────────────────
  // Keep the active league's setup + pinned market selection in sync as the
  // user edits them (debounced so rapid keystrokes don't thrash storage).
  useEffect(() => {
    if (!activeLeagueId || !draftSetup) return;
    // Skip exactly the transitional run triggered by opening this league so a
    // stale (previous-league) market selection can never be written onto it.
    if (skipSetupPersistRef.current) {
      skipSetupPersistRef.current = false;
      return;
    }
    const handle = setTimeout(() => {
      // The captured league may have been detached (e.g. a mock draft was
      // started) between scheduling and firing — never write in that case.
      if (activeLeagueIdRef.current !== activeLeagueId) return;
      patchSavedLeague(activeLeagueId, {
        draftSetup: toSavedDraftSetup(draftSetup),
        marketSelection,
      });
    }, 400);
    return () => clearTimeout(handle);
  }, [activeLeagueId, draftSetup, marketSelection]);

  // Persist the in-progress Draft as it advances so re-opening the league
  // lands the user back in the draft room exactly where they left off.
  // Serialized to a JSON-safe snapshot; cleared once no draft is active.
  useEffect(() => {
    if (!activeLeagueId) return;
    // Skip the transitional run from opening this league so restoring its
    // draft snapshot doesn't immediately rewrite storage with itself (and so
    // a null-during-transition can't clobber a saved in-progress draft).
    if (skipDraftPersistRef.current) {
      skipDraftPersistRef.current = false;
      return;
    }
    const handle = setTimeout(() => {
      // Same detach guard as the setup effect: a stale timer must never
      // write a mock (or null) draft onto the previously active league.
      if (activeLeagueIdRef.current !== activeLeagueId) return;
      patchSavedLeague(activeLeagueId, {
        draft: draft ? serializeDraft(draft) : undefined,
      });
    }, 300);
    return () => clearTimeout(handle);
  }, [activeLeagueId, draft]);

  /**
   * Runs simulated picks through the Simulation Engine, applying each via
   * the Draft Engine. `shouldContinue` decides when to stop.
   */
  const runSimulation = (shouldContinue: (d: Draft) => boolean) => {
    setDraft((prev) => {
      if (!prev) return prev;
      let current = prev;
      const entries: SimulatedPickDebug[] = [];
      try {
        while (
          !current.draftComplete &&
          current.availablePlayers.length > 0 &&
          shouldContinue(current)
        ) {
          // K/DST are now real pool players — CPU teams draft them through the
          // normal Simulation Engine, driven by the existing roster-demand
          // architecture (K/DST slots create demand in the late rounds). No
          // placeholder shortcut, no hard-coded positional rules.
          const { playerId, debug } = simulateNextPick(current);
          current = draftPlayer(current, playerId);
          entries.push(debug);
        }
      } catch (e) {
        console.error(e);
      }
      if (entries.length > 0) {
        setSimLog((log) => [...log, ...entries]);
      }
      return current;
    });
  };

  const isUserOnClock = (d: Draft) =>
    d.teams.find((t) => t.id === d.currentTeamOnClock)?.isUserTeam ?? false;

  const handleSimulateNextPick = () => {
    let simulatedOne = false;
    runSimulation(() => {
      if (simulatedOne) return false;
      simulatedOne = true;
      return true;
    });
  };

  const handleSimulateUntilMyPick = () =>
    runSimulation((d) => !isUserOnClock(d));

  const handleSimulateEntireDraft = () => runSimulation(() => true);

  const handleDraftPlayer = (
    playerId: string,
    decisionSnapshot?: PickDecisionSnapshot,
  ) => {
    const prev = draftRef.current;
    if (!prev) return;
    let next: Draft;
    try {
      next = draftPlayer(prev, playerId, { decisionSnapshot });
    } catch (e) {
      console.error(e);
      return;
    }
    if (next === prev) return;
    // Commit through the same ref+state path the host bridge uses so the live
    // session sees the manual pick immediately.
    draftRef.current = next;
    setDraft(next);
    // Refresh live-sync status from the committed draft OUTSIDE any React
    // setState updater (host-bridge pattern) so the banner never goes stale
    // between provider polls after a manual pick.
    liveSessionRef.current?.notifyLocalDraftChanged();
  };

  const handleUndoPick = () => {
    const prev = draftRef.current;
    if (!prev) return;
    const next = undoLastPick(prev);
    if (next === prev) return;
    // Drop debug entries for picks that no longer exist.
    setSimLog((log) =>
      log.filter((e) => e.overallPick < next.currentOverallPick),
    );
    draftRef.current = next;
    setDraft(next);
    liveSessionRef.current?.notifyLocalDraftChanged();
  };

  // If drafting, render Draft Room
  if (draft) {
    return (
      <div className="h-[100dvh] bg-background flex flex-col selection:bg-primary/30 overflow-hidden">
        <BrandHeader variant="compact" className="shrink-0">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <a href="/" className="min-w-0">
              <BrandIdentity
                variant="compact"
                wordmark="responsive"
              />
            </a>
            {mockMode && (
              <span
                className="shrink-0 rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary"
                data-testid="mock-mode-badge"
              >
                {mockMode === "sleeper-mock" ? "Sleeper Mock" : "Mock Draft"}
              </span>
            )}
          </div>
          <div className="shrink-0">
            <Button
              variant="ghost"
              size="sm"
              data-testid="exit-draft"
              onClick={() => {
                if (draft.source?.kind === "historical-import") {
                  handleReset();
                  return;
                }
                const hasPicks = draft.draftHistory.length > 0;
                const message = hasPicks
                  ? "Exit the draft? Your picks will be saved to the Draft Archive."
                  : "Exit the draft?";
                if (confirm(message)) {
                  archiveCurrentDraft(draft, currentArchiveSource);
                  liveSessionRef.current?.stop();
                  liveSessionRef.current = null;
                  setLiveSession(null);
                  setDraft(null);
                  setSimLog([]);
                }
              }}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              <span className="hidden sm:inline">
                {draft.source?.kind === "historical-import"
                  ? "Back to Library"
                  : "Exit Draft"}
              </span>
            </Button>
          </div>
        </BrandHeader>
        {liveSession && <LiveDraftBanner session={liveSession} />}
        <main className="flex-1 min-h-0 w-full max-w-[1600px] mx-auto overflow-y-auto custom-scrollbar">
          <DraftBoard 
            draft={draft} 
            onDraftPlayer={handleDraftPlayer} 
            onUndoPick={handleUndoPick} 
            onSimulateNextPick={handleSimulateNextPick}
            onSimulateUntilMyPick={handleSimulateUntilMyPick}
            onSimulateEntireDraft={handleSimulateEntireDraft}
            simLog={simLog}
            liveProviderId={liveImport?.provider.id ?? null}
          />
        </main>
      </div>
    );
  }

  // Otherwise render Setup UI
  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <BrandHeader
        variant="application"
        secondaryContent={
          <ProductNavigation
            activeProduct="draft-tools"
            className="flex-wrap"
          />
        }
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <a href="/" className="min-w-0">
            <BrandIdentity
              variant="application"
              wordmark="responsive"
            />
          </a>
        </div>
        <nav className="brand-nav justify-end" aria-label="Redraft navigation">
          <AdminVideoNavLink />
          <a
            href={`${import.meta.env.BASE_URL}lab`}
            data-testid="nav-lab"
            className="brand-nav__link"
          >
            <FlaskConical className="h-4 w-4" />
            <span className="hidden sm:inline">Simulation Lab</span>
          </a>
          <a
            href={`${import.meta.env.BASE_URL}profile`}
            data-testid="nav-profile"
            className="brand-nav__link"
          >
            <UserRound className="h-4 w-4" />
            <span className="hidden sm:inline">Draft Profile</span>
          </a>
          <a href="/" className="brand-nav__link">
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">All tools</span>
          </a>
        </nav>
      </BrandHeader>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-12 flex flex-col items-center">
        
        {/* Header Section */}
        <div className="text-center mb-12 max-w-2xl">
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl mb-4 text-glow">
            Redraft Draft Assistant
          </h1>
          <p className="text-lg text-muted-foreground">
            Analyze your draft in real time based on your league settings, roster construction, player projections, and available players.
          </p>
        </div>

        <div className="w-full space-y-12 flex flex-col items-center pb-20">
          <PremiumSetupPrompt />

          {/* Landing: League Library is the primary screen when saved leagues
              exist and no league is open. Manual Setup / provider grid appears
              only when creating a new league (or when there are none yet). */}
          {!savedLeague && showLibrary && (
            <div className="w-full max-w-3xl space-y-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold font-display">League Library</h2>
                  <p className="text-muted-foreground">
                    Pick up a saved league right where you left off.
                  </p>
                </div>
                <Button
                  onClick={handleNewLeague}
                  data-testid="new-league"
                  className="shrink-0 font-display font-bold"
                >
                  <Plus className="h-4 w-4 mr-1.5" /> New League
                </Button>
              </div>
              <SavedLeaguesList onOpen={handleOpenSavedLeague} />
              <DraftArchivePanel />
            </div>
          )}

          {!savedLeague && !showLibrary && (
            <>
              <div className="w-full space-y-6">
                <div className="flex flex-col items-center space-y-2">
                  <h2 className="text-2xl font-bold font-display">League Setup</h2>
                  <p className="text-muted-foreground">Select your platform to sync settings, or set up manually.</p>
                </div>

                <LeagueProviderGrid
                  selectedProvider={provider}
                  onSelectProvider={handleProviderSelect}
                />

                {savedLeagues.length > 0 && (
                  <div className="flex justify-center">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleShowLibrary}
                      data-testid="back-to-library"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <ArrowLeft className="h-4 w-4 mr-2" />
                      Back to League Library
                    </Button>
                  </div>
                )}
              </div>

              {provider === "manual" && (
                <div className="w-full max-w-3xl">
                  <LeagueSetupForm onSubmit={handleCreateLeague} />
                </div>
              )}

              {provider === "sleeper" && (
                <SleeperConnectPanel onImported={handleLiveImported} />
              )}

              {provider === "espn" && (
                <EspnConnectPanel onImported={handleLiveImported} />
              )}

              {provider === "sleeper-mock" && (
                <SleeperMockConnectPanel onImported={handleMockImported} />
              )}

              {provider === "mock" && (
                <MockDraftPanel onStart={handleStartMock} />
              )}
            </>
          )}

          {/* Saved League Summary Underneath */}
          {savedLeague && draftSetup && (
            <div className="w-full max-w-3xl mt-8 flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-8 duration-700">
              <LeagueSummary league={savedLeague} onReset={handleReset} />

              <MarketSourcePanel
                marketVersion={marketVersion}
                league={savedLeague}
                linkedPlatform={linkedPlatform}
                onSelectionChange={(selection) => {
                  if (!activeLeagueId) return;
                  patchSavedLeague(activeLeagueId, {
                    marketSelection: selection,
                  });
                }}
              />

              <DraftSetupPanel
                league={savedLeague}
                players={playerPool ?? []}
                setup={draftSetup}
                onChange={setDraftSetup}
                managerNames={restoredImport?.managerNames}
              />

              <Button 
                size="lg" 
                onClick={handleStartDraft}
                data-testid="enter-draft-room"
                disabled={validateDraftSetup(draftSetup, savedLeague).length > 0}
                className="w-full h-16 text-xl font-display font-bold shadow-[0_0_20px_rgba(var(--primary),0.3)] hover:shadow-[0_0_30px_rgba(var(--primary),0.5)] transition-all"
              >
                Enter Draft Room
              </Button>
            </div>
          )}
          
        </div>
      </main>
    </div>
  );
}

export default App;
