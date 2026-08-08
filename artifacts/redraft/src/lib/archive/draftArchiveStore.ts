// Draft Archive — completed/abandoned drafts, persisted so no draft is ever
// silently lost. Mirrors the leagueStore pattern: versioned key, defensive
// sanitize, useSyncExternalStore-compatible subscriptions.
import { useSyncExternalStore } from "react";
import { createLocalStore } from "@/lib/storage/localStore";
import {
  deserializeDraft,
  serializeDraft,
  type SerializedDraft,
} from "@/lib/draft/serialization";
import { totalPicks as leagueTotalPicks, type Draft } from "@/lib/draft/models";

const ARCHIVE_KEY = "draftiqu.draftArchive.v1";
/** Oldest entries are dropped past this cap (localStorage is finite and a
 *  serialized draft is a few hundred KB at most). */
const MAX_ENTRIES = 40;

export type DraftArchiveSource = "sleeper-mock" | "mock" | "league";

export interface ArchivedDraft {
  id: string;
  /** User-editable display name. */
  name: string;
  source: DraftArchiveSource;
  createdAt: string; // ISO
  leagueName: string;
  size: number;
  scoring: string;
  /** Picks made / total picks at archive time. */
  pickCount: number;
  totalPicks: number;
  complete: boolean;
  userTeamName: string | null;
  draft: SerializedDraft;
}

interface ArchiveState {
  version: 1;
  drafts: ArchivedDraft[];
}

function newId(): string {
  return `ar_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function sanitize(loaded: ArchiveState): ArchiveState {
  const drafts: ArchivedDraft[] = [];
  if (Array.isArray(loaded?.drafts)) {
    for (const item of loaded.drafts) {
      if (!item || typeof item !== "object") continue;
      const o = item as unknown as Record<string, unknown>;
      if (typeof o.id !== "string" || typeof o.createdAt !== "string") continue;
      const draft = deserializeDraft(o.draft);
      if (!draft) continue; // malformed snapshot — skip, never crash
      const source: DraftArchiveSource =
        o.source === "sleeper-mock" || o.source === "mock" ? o.source : "league";
      drafts.push({
        id: o.id,
        name: typeof o.name === "string" && o.name ? o.name : "Archived Draft",
        source,
        createdAt: o.createdAt,
        leagueName:
          typeof o.leagueName === "string" ? o.leagueName : draft.leagueSettings.name,
        size:
          typeof o.size === "number" ? o.size : draft.leagueSettings.size,
        scoring:
          typeof o.scoring === "string" ? o.scoring : draft.leagueSettings.scoring,
        pickCount:
          typeof o.pickCount === "number" ? o.pickCount : draft.draftHistory.length,
        totalPicks: typeof o.totalPicks === "number" ? o.totalPicks : 0,
        complete: o.complete === true || draft.draftComplete,
        userTeamName:
          typeof o.userTeamName === "string" ? o.userTeamName : null,
        draft: o.draft as SerializedDraft,
      });
    }
  }
  return { version: 1, drafts };
}

const store = createLocalStore<ArchiveState>(
  ARCHIVE_KEY,
  () => ({ version: 1, drafts: [] }),
  sanitize,
);

// ── API ─────────────────────────────────────────────────────────────────────────

export function listArchivedDrafts(): ArchivedDraft[] {
  return store.read().drafts;
}

function sourceLabel(source: DraftArchiveSource, leagueName: string): string {
  if (source === "sleeper-mock") return "Sleeper Mock";
  if (source === "mock") return "Mock Draft";
  return leagueName ? `${leagueName} Draft` : "League Draft";
}

/** Default archive name, e.g. "Sleeper Mock · Aug 8". */
export function defaultArchiveName(
  source: DraftArchiveSource,
  leagueName: string,
  at = new Date(),
): string {
  const date = at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${sourceLabel(source, leagueName)} · ${date}`;
}

/** True when this exact draft state was already archived (same source,
 *  league, pick sequence) — guards against duplicate auto-archives when a
 *  completed league draft is re-opened. */
function isDuplicate(state: ArchiveState, source: DraftArchiveSource, draft: Draft): boolean {
  const historyKey = (h: { player: { playerId: string } }[]) =>
    h.map((p) => p.player.playerId).join(",");
  const key = historyKey(draft.draftHistory);
  return state.drafts.some(
    (d) =>
      d.source === source &&
      d.leagueName === draft.leagueSettings.name &&
      d.pickCount === draft.draftHistory.length &&
      historyKey(d.draft.draftHistory) === key,
  );
}

/** Archive a draft. No-op when the draft has no picks or an identical
 *  snapshot is already archived. Returns the new entry, or null. */
export function archiveDraft(args: {
  draft: Draft;
  source: DraftArchiveSource;
  name?: string;
}): ArchivedDraft | null {
  const { draft, source } = args;
  if (draft.draftHistory.length === 0) return null;
  const state = store.read();
  if (isDuplicate(state, source, draft)) return null;
  const totalPicks = leagueTotalPicks(draft.leagueSettings);
  const entry: ArchivedDraft = {
    id: newId(),
    name: args.name?.trim() || defaultArchiveName(source, draft.leagueSettings.name),
    source,
    createdAt: new Date().toISOString(),
    leagueName: draft.leagueSettings.name,
    size: draft.leagueSettings.size,
    scoring: draft.leagueSettings.scoring,
    pickCount: draft.draftHistory.length,
    totalPicks: draft.draftComplete ? draft.draftHistory.length : totalPicks,
    complete: draft.draftComplete,
    userTeamName: draft.teams.find((t) => t.isUserTeam)?.name ?? null,
    // Compact snapshot: the archive is read-only review, so the (large)
    // available-player pool and derived lists are dropped. This keeps each
    // entry small enough that the 40-entry cap stays well under localStorage
    // quotas; deserializeDraft accepts the empty arrays.
    draft: serializeDraft({
      ...draft,
      availablePlayers: [],
      draftedPlayers: [],
      pendingKeepers: {},
    }),
  };
  const drafts = [entry, ...state.drafts].slice(0, MAX_ENTRIES);
  store.write({ version: 1, drafts });
  return entry;
}

export function renameArchivedDraft(id: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  const state = store.read();
  store.write({
    version: 1,
    drafts: state.drafts.map((d) => (d.id === id ? { ...d, name: trimmed } : d)),
  });
}

export function deleteArchivedDraft(id: string): void {
  const state = store.read();
  store.write({ version: 1, drafts: state.drafts.filter((d) => d.id !== id) });
}

export function useArchivedDrafts(): ArchivedDraft[] {
  return useSyncExternalStore(store.subscribe, () => store.read().drafts);
}
