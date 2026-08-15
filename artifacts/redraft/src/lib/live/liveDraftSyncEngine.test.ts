// Provider-agnostic end-to-end Live Draft Sync tests.
//
// These drive the real LiveDraftSession + Live Draft Engine through a
// deterministic scripted fake provider and assert ONLY on the applied local
// draft state (availablePlayers shrinking, draftHistory order) plus the
// session's status snapshot. No recommendation/decision/simulation engine is
// touched — providers only supply draft state/events; the engine applies them.
import { describe, expect, it } from "vitest";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import type { Draft } from "@/lib/draft/models";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { defaultLeague, type League } from "@/lib/league";
import { LiveDraftSession } from "@/lib/live/liveDraftSync";
import type {
  LiveDraftEvent,
  LiveDraftProvider,
  LiveLeagueImport,
  LiveLeagueSummary,
  LivePick,
  LiveProviderId,
} from "@/lib/live/liveDraftModels";

// ── Deterministic scripted fake provider ─────────────────────────────────────
//
// Unlike the timer-driven MockSleeperProvider, this fake exposes a synchronous
// `emit` so tests control exactly which events (and duplicates / out-of-order
// batches) reach the session, and when the connection drops/reconnects.

class ScriptedProvider implements LiveDraftProvider {
  readonly id: LiveProviderId;
  readonly label: string;
  private handler: ((e: LiveDraftEvent) => void) | null = null;
  /** Cumulative snapshot the provider would return on reconnect. */
  snapshot: LivePick[] = [];

  constructor(id: LiveProviderId = "mock-sleeper", label = "Scripted") {
    this.id = id;
    this.label = label;
  }

  async connect(): Promise<void> {}
  disconnect(): void {}
  async fetchLeagues(): Promise<LiveLeagueSummary[]> {
    return [];
  }
  async fetchLeague(): Promise<LiveLeagueImport> {
    throw new Error("not used");
  }
  async fetchDraft(): Promise<LivePick[]> {
    return this.snapshot;
  }
  subscribe(_draftId: string, onEvent: (e: LiveDraftEvent) => void): () => void {
    this.handler = onEvent;
    onEvent({ type: "status", status: "connecting" });
    onEvent({ type: "status", status: "connected" });
    return () => {
      this.handler = null;
    };
  }

  // Test controls -------------------------------------------------------------
  drop() {
    this.handler?.({ type: "status", status: "reconnecting" });
  }
  reconnect() {
    this.handler?.({ type: "status", status: "connected" });
  }
  /** Deliver a batch of picks exactly as given (dupes/order preserved).
   *  Also folds them into the cumulative snapshot for reconnect replay. */
  emit(picks: LivePick[]) {
    for (const p of picks) {
      if (!this.snapshot.some((s) => s.overallPick === p.overallPick)) {
        this.snapshot = [...this.snapshot, p].sort(
          (a, b) => a.overallPick - b.overallPick,
        );
      }
    }
    this.handler?.({ type: "picks", picks });
  }
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const SIZE = 12;
const league: League = { ...defaultLeague, size: SIZE };

/** A live pick describing an existing MOCK_PLAYER, so the engine matches it to
 *  a real pool player (asserting availablePlayers shrinks). */
function pickFor(overall: number, player: (typeof MOCK_PLAYERS)[number]): LivePick {
  const round = Math.floor((overall - 1) / SIZE) + 1;
  const idx = (overall - 1) % SIZE;
  const draftSlot = round % 2 === 1 ? idx + 1 : SIZE - idx;
  return {
    overallPick: overall,
    round,
    draftSlot,
    playerName: player.name,
    position: player.position,
    nflTeam: player.nflTeam,
    providerPlayerId: `p-${player.playerId}`,
    isKeeper: false,
    pickedBy: `Team ${draftSlot}`,
  };
}

/** Distinct MOCK_PLAYERS by ADP for a given set of overall picks. */
function scriptPlayers(count: number): (typeof MOCK_PLAYERS)[number][] {
  return MOCK_PLAYERS.slice(0, count);
}

/** Build a session bound to a fresh in-memory draft (host bridge). */
function makeSession(provider: ScriptedProvider, userSlot: number) {
  const pool = [...MOCK_PLAYERS];
  let draft: Draft = createDraft(league, pool, { userDraftSlot: userSlot });
  const host = {
    getDraft: () => draft,
    setDraft: (next: Draft) => {
      draft = next;
    },
  };
  const session = new LiveDraftSession({
    provider,
    draftId: "d1",
    pool,
    host,
  });
  session.start();
  // Mirrors App.tsx handleDraftPlayer: commit the manual pick through the host
  // bridge, THEN notify the session (outside any React setState updater).
  const commitLocal = (playerId: string) => {
    draft = draftPlayer(draft, playerId);
    session.notifyLocalDraftChanged();
  };
  return { session, host, getDraft: () => draft, commitLocal };
}

function historyOveralls(draft: Draft): number[] {
  return draft.draftHistory.map((p) => p.overallPick);
}

// ── (a) Full snake round-trip with a local user pick ─────────────────────────

describe("end-to-end snake draft with user on slot 10", () => {
  it("auto-applies provider picks in order, hands the clock to the user, then resumes", () => {
    const players = scriptPlayers(24);
    const provider = new ScriptedProvider();
    const { session, getDraft } = makeSession(provider, 10);

    // Provider reports picks 1..9 in order — all auto-applied.
    for (let n = 1; n <= 9; n++) provider.emit([pickFor(n, players[n - 1])]);

    let draft = getDraft();
    expect(historyOveralls(draft)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // availablePlayers shrank by exactly the applied picks.
    expect(draft.availablePlayers.length).toBe(MOCK_PLAYERS.length - 9);
    // It's now the user's turn (slot 10 picks 10th in round 1).
    expect(draft.currentOverallPick).toBe(10);
    const userTeam = draft.teams.find((t) => t.isUserTeam)!;
    expect(draft.currentTeamOnClock).toBe(userTeam.id);

    // Session status reflects the position.
    const st = session.getState();
    expect(st.currentPickNumber).toBe(10);
    expect(st.userNextPickNumber).toBe(10);
    expect(st.latestAppliedPick?.overallPick).toBe(9);

    // User drafts locally at 1.10 (a player NOT in the provider script).
    const localPick = MOCK_PLAYERS[40];
    const afterLocal = draftPlayer(draft, localPick.playerId);
    expect(afterLocal.draftHistory[9].overallPick).toBe(10);
    expect(afterLocal.draftHistory[9].player.playerId).toBe(localPick.playerId);
    expect(afterLocal.currentOverallPick).toBe(11);
  });

  it("continues into round 2 preserving snake order (2.01 = team 12)", () => {
    const players = scriptPlayers(24);
    const provider = new ScriptedProvider();
    const { getDraft } = makeSession(provider, 10);

    // Provider reports the whole first round + a couple of round-2 picks.
    for (let n = 1; n <= 14; n++) provider.emit([pickFor(n, players[n - 1])]);

    const draft = getDraft();
    expect(historyOveralls(draft)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    ]);
    // Overall 12 is the last pick of round 1 (team slot 12).
    const pick12 = draft.draftHistory[11];
    expect(pick12.round).toBe(1);
    expect(pick12.pickInRound).toBe(12);
    // Overall 13 is 2.01 — snake reverses, so team slot 12 picks again.
    const pick13 = draft.draftHistory[12];
    expect(pick13.round).toBe(2);
    expect(pick13.pickInRound).toBe(1);
    const slot12Team = draft.teams.find((t) => t.draftSlot === 12)!;
    expect(pick13.teamId).toBe(slot12Team.id);
    // Overall 14 (2.02) belongs to team slot 11.
    const slot11Team = draft.teams.find((t) => t.draftSlot === 11)!;
    expect(draft.draftHistory[13].teamId).toBe(slot11Team.id);
  });
});

// ── (b) Disconnect → provider advances → reconnect catches up ────────────────

describe("disconnect and reconnect snapshot", () => {
  it("catches up on reconnect with no duplicates", () => {
    const players = scriptPlayers(24);
    const provider = new ScriptedProvider();
    const { getDraft } = makeSession(provider, 10);

    for (let n = 1; n <= 5; n++) provider.emit([pickFor(n, players[n - 1])]);
    expect(historyOveralls(getDraft())).toEqual([1, 2, 3, 4, 5]);

    // Connection drops; provider advances several picks while we're dark.
    provider.drop();
    for (let n = 6; n <= 9; n++) {
      // snapshot updates even though the session isn't applying mid-drop batch
      provider.snapshot = [...provider.snapshot, pickFor(n, players[n - 1])].sort(
        (a, b) => a.overallPick - b.overallPick,
      );
    }
    // Reconnect: provider re-sends the FULL snapshot (with earlier dupes).
    provider.reconnect();
    provider.emit(provider.snapshot);

    const draft = getDraft();
    expect(historyOveralls(draft)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // No duplicate applications — history length equals distinct picks.
    expect(new Set(historyOveralls(draft)).size).toBe(9);
    expect(draft.availablePlayers.length).toBe(MOCK_PLAYERS.length - 9);
  });
});

// ── (c) Duplicates applied once ──────────────────────────────────────────────

describe("duplicate pick events", () => {
  it("applies the same pick only once", () => {
    const players = scriptPlayers(6);
    const provider = new ScriptedProvider();
    const { getDraft } = makeSession(provider, 10);

    provider.emit([pickFor(1, players[0])]);
    provider.emit([pickFor(2, players[1])]);
    // Same events delivered again (and again in one batch).
    provider.emit([pickFor(1, players[0]), pickFor(2, players[1])]);
    provider.emit([pickFor(2, players[1])]);

    const draft = getDraft();
    expect(historyOveralls(draft)).toEqual([1, 2]);
    expect(draft.availablePlayers.length).toBe(MOCK_PLAYERS.length - 2);
  });
});

// ── (d) Out-of-order: 5,7,6 → 5, hold 7, apply 6, then 7 ─────────────────────

describe("out-of-order delivery", () => {
  it("holds a gap pick until the clock reaches it, then applies both", () => {
    const players = scriptPlayers(8);
    const provider = new ScriptedProvider();
    const { getDraft } = makeSession(provider, 10);

    // First fill picks 1..4 so pick 5 is on the clock.
    for (let n = 1; n <= 4; n++) provider.emit([pickFor(n, players[n - 1])]);
    expect(getDraft().currentOverallPick).toBe(5);

    // Deliver 5, then 7 (out of order, ahead of 6), then 6.
    provider.emit([pickFor(5, players[4])]);
    expect(historyOveralls(getDraft())).toEqual([1, 2, 3, 4, 5]);

    // 7 arrives before 6 — engine holds it (gap at 6).
    provider.emit([pickFor(7, players[6])]);
    expect(historyOveralls(getDraft())).toEqual([1, 2, 3, 4, 5]);

    // 6 arrives — now 6 AND the held 7 apply in order.
    provider.emit([pickFor(6, players[5])]);
    expect(historyOveralls(getDraft())).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(getDraft().availablePlayers.length).toBe(MOCK_PLAYERS.length - 7);
  });
});

// ── (f) Manual pick refreshes enriched status WITHOUT a provider event ───────

describe("manual pick refreshes banner status", () => {
  it("user drafts locally at 1.10 → status shows current pick 1.11 and next user pick", () => {
    const players = scriptPlayers(9);
    const provider = new ScriptedProvider();
    const { session, commitLocal, getDraft } = makeSession(provider, 10);

    // Provider fills 1..9; the user (slot 10) is on the clock at overall 10.
    for (let n = 1; n <= 9; n++) provider.emit([pickFor(n, players[n - 1])]);
    expect(session.getState().currentPickNumber).toBe(10);
    expect(session.getState().userNextPickNumber).toBe(10);

    // User makes a LOCAL pick (no provider event follows).
    const local = MOCK_PLAYERS[40];
    commitLocal(local.playerId);

    // Status recomputes purely from the committed draft.
    const st = session.getState();
    expect(getDraft().currentOverallPick).toBe(11);
    expect(st.currentPickNumber).toBe(11); // overall 11 = 1.11
    expect(st.latestAppliedPick?.overallPick).toBe(10);
    expect(st.latestAppliedPick?.playerName).toBe(local.name);
    // Slot 10's next pick after 1.10 is 2.03 (round-2 reverse: overall = 12 + (12-10+1) = 15).
    expect(st.userNextPickNumber).toBe(15);
  });
});

// ── (g) userNextPickNumber in an even (reversed) round ───────────────────────

describe("userNextPickNumber respects snake reversal", () => {
  it("slot 3's next pick during round 2 is the reversed-round overall (2.10 = overall 22)", () => {
    const players = scriptPlayers(20);
    const provider = new ScriptedProvider();
    const { session } = makeSession(provider, 3);

    // Fill picks 1..14. Slot 3 already picked 1.03 (overall 3) and its next
    // pick is 2.10, i.e. overall 22 (round 2 runs 12..1, slot 3 → position 10).
    for (let n = 1; n <= 14; n++) provider.emit([pickFor(n, players[n - 1])]);

    const st = session.getState();
    // Current clock is overall 15 (2.03); slot 3's upcoming pick is overall 22.
    expect(st.currentPickNumber).toBe(15);
    expect(st.userNextPickNumber).toBe(22);
  });
});
