// Draft Profile page — the user's reusable draft preferences: personal
// rankings (drag-and-drop), tiers, favorites, fades, notes, and the User
// Preference Strength slider. Every change writes straight to the shared
// User Draft Profile store, so all tools see it immediately.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  GripVertical,
  LayoutList,
  LineChart,
  ListRestart,
  Rows3,
  RotateCcw,
  Save,
  Search,
  Star,
  TrendingDown,
} from "lucide-react";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import { buildBasePool } from "@/lib/draft/mockPlayers";
import { defaultLeague } from "@/lib/league";
import {
  PREFERENCE_STRENGTHS,
  PREFERENCE_STRENGTH_DESCRIPTIONS,
  PREFERENCE_STRENGTH_LABELS,
} from "@/lib/profile/draftProfileModels";
import {
  clearAllProjectionOverrides,
  deleteProfileTemplate,
  getProfileForLeague,
  importProfile,
  leaguesWithProfiles,
  resetRankingOrder,
  resolveRanking,
  saveProfileTemplate,
  setPlayerPreference,
  setPreferenceStrength,
  setProjectionOverride,
  setRanking,
  updateDraftProfile,
  useDraftProfile,
  useProfileTemplates,
} from "@/lib/profile/draftProfileStore";
import { completeRanking, moveInRanking } from "@/lib/profile/rankings";
import {
  getSavedLeague,
  setActiveLeagueId,
  useActiveLeagueId,
  useSavedLeagues,
} from "@/lib/league/leagueStore";
import { ImportRankingsCsvDialog } from "@/components/profile/ImportRankingsCsvDialog";
import { ProjectionOverridesView } from "@/components/profile/ProjectionOverridesView";
import { TierListView } from "@/components/profile/TierListView";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const TIER_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export default function DraftProfilePage() {
  const profile = useDraftProfile();
  const activeLeagueId = useActiveLeagueId();
  const savedLeagues = useSavedLeagues();
  const templates = useProfileTemplates();
  const [view, setView] = useState<"list" | "tiers" | "projections">("list");
  const [query, setQuery] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  // Synchronous source of truth for the active drag: the visual `dragId`
  // state update is deferred a tick (Chrome cancels the drag if the source
  // node re-renders during dragstart), so a drag that ends before that tick
  // must invalidate the pending update — otherwise a stale id gets restored.
  const dragRef = useRef<string | null>(null);
  const dragTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endDrag = () => {
    dragRef.current = null;
    if (dragTimerRef.current !== null) {
      clearTimeout(dragTimerRef.current);
      dragTimerRef.current = null;
    }
    setDragId(null);
    setDropTargetId(null);
  };
  // Note editors keep local state; commit on blur.
  const noteRef = useRef<Record<string, string>>({});

  // Scoring context for the Projection Editor: the active saved league's
  // scoring, or the app default when no league is selected.
  const league = useMemo(() => {
    const saved = activeLeagueId ? getSavedLeague(activeLeagueId) : null;
    return saved?.league ?? defaultLeague;
  }, [activeLeagueId]);

  // League-aware player pool: the profile resolves rankings against the SAME
  // pool the draft room uses, so a league with K/DST slots keeps kickers and
  // defenses rankable here (Bug 3, test 6). Switching leagues re-reconciles the
  // stored ranking against the new pool (completeRanking appends missing rows /
  // drops stale ones on read; the persisted order is preserved for shared ids).
  const pool = useMemo(() => buildBasePool(league), [league]);

  // Bug 2: the profile now stores the COMPLETE ordered ranking. Materialize
  // the complete display order purely (merges new players by ADP, drops stale
  // ids) — no store writes during render.
  const ordered = useMemo(() => {
    const base = [...pool].sort((a, b) => a.adp - b.adp);
    const consensus = new Map(base.map((p, i) => [p.playerId, i + 1]));
    const byId = new Map(base.map((p) => [p.playerId, p]));
    const rankedIds = completeRanking(profile.rankings, base);
    const players = rankedIds
      .map((id) => byId.get(id))
      .filter((p): p is (typeof base)[number] => p !== undefined);
    return { consensus, players };
  }, [profile.rankings, pool]);

  // Persist the reconciled order once when the stored ranking drifts from the
  // live pool (new/removed players), so it never re-reconciles indefinitely.
  useEffect(() => {
    resolveRanking(pool);
  }, [profile.rankings, pool]);

  const overrideCount = Object.keys(profile.players).length;

  const filtered = query.trim()
    ? ordered.players.filter((p) =>
        `${p.name} ${p.position} ${p.nflTeam}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      )
    : ordered.players;
  const dndEnabled = !query.trim();

  const handleDrop = (targetId: string, sourceId?: string) => {
    // Prefer the id carried on the DataTransfer (survives even if React state
    // was lost mid-drag); fall back to the tracked dragId.
    const moved = sourceId || dragRef.current;
    if (!moved || moved === targetId) return;
    // Insert semantics on the COMPLETE ranking (moving #5 to #2 → 1,5,2,3,4).
    // setRanking persists the full order and re-derives rankOverride (only
    // deviations from consensus) for the Decision Engine.
    const currentIds = ordered.players.map((p) => p.playerId);
    const next = moveInRanking(currentIds, moved, targetId);
    setRanking(next, pool);
  };

  // CSV import: the named players go first in CSV order; every remaining
  // player follows in its current (stored/consensus) order. completeRanking
  // fills the tail deterministically, then setRanking persists the full order
  // and derives rankOverride — identical to a manual reorder.
  const handleImportCsvRankings = (importedIds: string[]) => {
    // Imported players lead in CSV order; every player NOT named in the CSV
    // keeps its position from the profile's CURRENT reconciled order (manual
    // edits included) — a partial CSV must not reset unrelated rankings.
    const current = completeRanking(profile.rankings, pool);
    const imported = new Set(importedIds);
    const full = [...importedIds, ...current.filter((id) => !imported.has(id))];
    setRanking(full, pool);
  };

  return (
    <div className="min-h-screen bg-background selection:bg-primary/30">
      <header className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
        <div className="flex h-14 items-center justify-between px-4 sm:px-6 max-w-5xl mx-auto">
          <a href={import.meta.env.BASE_URL} className="flex items-center gap-2.5">
            <BrandLogo className="h-7 w-7 shrink-0" />
            <BrandWordmark className="font-display font-extrabold text-lg tracking-tight text-foreground" />
          </a>
          <a
            href={import.meta.env.BASE_URL}
            className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Draft Assistant
          </a>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-glow">
            Draft Profile
          </h1>
          <p className="text-muted-foreground mt-1">
            Your personal rankings, tiers, favorites, and fades. These feed
            DraftIQu recommendations everywhere, but never CPU drafting.
          </p>
        </div>

        {/* League context + save/import */}
        <div
          className="rounded-xl border border-border/50 bg-card p-4 flex flex-wrap items-center gap-3"
          data-testid="profile-context"
        >
          <label className="flex items-center gap-2 text-sm">
            <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
              Profile for
            </span>
            <select
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
              data-testid="profile-league-select"
              value={activeLeagueId ?? ""}
              onChange={(e) => setActiveLeagueId(e.target.value || null)}
            >
              <option value="">Default (no league)</option>
              {savedLeagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.league.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex-1" />
          <Button
            variant="outline"
            size="sm"
            data-testid="profile-save-template"
            disabled={overrideCount === 0}
            onClick={() => {
              const name = prompt(
                'Save this profile as a template (e.g. "TE premium", "PPR"):',
              );
              if (name?.trim()) saveProfileTemplate(name);
            }}
          >
            <Save className="h-3.5 w-3.5 mr-1.5" /> Save as template
          </Button>
          <label className="flex items-center gap-1.5 text-sm">
            <Download className="h-3.5 w-3.5 text-muted-foreground" />
            <select
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
              data-testid="profile-import-select"
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                const [kind, id] = [v.slice(0, v.indexOf(":")), v.slice(v.indexOf(":") + 1)];
                const source =
                  kind === "tpl"
                    ? templates.find((t) => t.id === id)?.profile
                    : getProfileForLeague(id);
                const label =
                  kind === "tpl"
                    ? `template "${templates.find((t) => t.id === id)?.name}"`
                    : `the profile from "${getSavedLeague(id)?.league.name ?? "that league"}"`;
                if (
                  source &&
                  confirm(
                    `Import ${label}? This replaces the current profile's rankings, tiers, favorites, fades, and notes.`,
                  )
                ) {
                  importProfile(source);
                }
                e.target.value = "";
              }}
            >
              <option value="">Import from…</option>
              {templates.length > 0 && (
                <optgroup label="Saved templates">
                  {templates.map((t) => (
                    <option key={t.id} value={`tpl:${t.id}`}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {leaguesWithProfiles().filter((id) => getSavedLeague(id)).length >
                0 && (
                <optgroup label="Other leagues">
                  {leaguesWithProfiles()
                    .filter((id) => getSavedLeague(id))
                    .map((id) => (
                      <option key={id} value={`lg:${id}`}>
                        {getSavedLeague(id)!.league.name}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </label>
          {templates.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground"
              data-testid="profile-manage-templates"
              onClick={() => {
                const names = templates
                  .map((t, i) => `${i + 1}. ${t.name}`)
                  .join("\n");
                const pick = prompt(
                  `Delete which template? Enter a number:\n${names}`,
                );
                const idx = pick ? Number(pick) - 1 : -1;
                if (idx >= 0 && idx < templates.length) {
                  if (confirm(`Delete template "${templates[idx].name}"?`))
                    deleteProfileTemplate(templates[idx].id);
                }
              }}
            >
              Manage templates ({templates.length})
            </Button>
          )}
        </div>

        {/* Preference strength */}
        <div
          className="rounded-xl border border-border/50 bg-card p-5 space-y-3"
          data-testid="preference-strength"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="font-display font-bold">User Preference Strength</h2>
            <span className="text-sm text-muted-foreground">
              {PREFERENCE_STRENGTH_DESCRIPTIONS[profile.preferenceStrength]}
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1 rounded-lg bg-secondary/40 p-1">
            {PREFERENCE_STRENGTHS.map((s) => (
              <button
                key={s}
                data-testid={`strength-${s}`}
                onClick={() => setPreferenceStrength(s)}
                className={cn(
                  "rounded-md py-2 text-sm font-bold transition-colors",
                  profile.preferenceStrength === s
                    ? "bg-primary text-primary-foreground shadow"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {PREFERENCE_STRENGTH_LABELS[s]}
              </button>
            ))}
          </div>
        </div>

        {/* Tabs: Rankings · Tier Lists · Projection Overrides */}
        <div
          className="flex items-center gap-1 rounded-lg bg-secondary/40 p-1 w-fit"
          data-testid="profile-tabs"
        >
          <button
            data-testid="view-standard"
            onClick={() => setView("list")}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold transition-colors",
              view === "list"
                ? "bg-primary text-primary-foreground shadow"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <LayoutList className="h-3.5 w-3.5" /> Rankings
          </button>
          <button
            data-testid="view-tiers"
            onClick={() => setView("tiers")}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold transition-colors",
              view === "tiers"
                ? "bg-primary text-primary-foreground shadow"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Rows3 className="h-3.5 w-3.5" /> Tier Lists
          </button>
          <button
            data-testid="view-projections"
            onClick={() => setView("projections")}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold transition-colors",
              view === "projections"
                ? "bg-primary text-primary-foreground shadow"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <LineChart className="h-3.5 w-3.5" /> Projection Overrides
          </button>
        </div>

        {view === "tiers" && (
          <TierListView
            orderedPlayers={ordered.players}
            profile={profile}
            onSetTier={(playerId, tier) =>
              setPlayerPreference(playerId, { tier })
            }
          />
        )}

        {view === "projections" && (
          <ProjectionOverridesView
            players={ordered.players}
            league={league}
            profile={profile}
            onSetOverride={setProjectionOverride}
            onResetAll={clearAllProjectionOverrides}
          />
        )}

        {/* Player list */}
        <div
          className={cn(
            "rounded-xl border border-border/50 bg-card",
            view !== "list" && "hidden",
          )}
        >
          <div className="flex items-center gap-3 p-4 border-b border-border/50 flex-wrap">
            <div className="relative flex-1 min-w-56">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                data-testid="profile-search"
                className="w-full h-9 rounded-md border border-border bg-background pl-8 pr-3 text-sm"
                placeholder="Search players..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <span className="text-xs text-muted-foreground">
              {overrideCount} player{overrideCount === 1 ? "" : "s"} with
              preferences
            </span>
            <ImportRankingsCsvDialog onApply={handleImportCsvRankings} />
            <Button
              variant="ghost"
              size="sm"
              data-testid="reset-order"
              onClick={() => {
                if (
                  confirm(
                    "Reset ranking order to the default consensus (ADP) order for every player? Tiers, favorites, fades, and notes are kept.",
                  )
                )
                  resetRankingOrder();
              }}
            >
              <ListRestart className="h-3.5 w-3.5 mr-1.5" /> Reset order
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-testid="profile-reset"
              disabled={overrideCount === 0}
              onClick={() => {
                // "Reset all" clears per-player preferences (tiers/favorites/
                // fades/notes/overrides) only. It intentionally does NOT touch
                // the stored ranking ORDER — use "Reset order" for that. Since
                // rankOverride is a DERIVED signal, clearing players also drops
                // any rank deviations, but the ordered `rankings` list is left
                // intact and every pool player still resolves via completeRanking.
                if (confirm("Clear ALL tiers, favorites, fades, and notes?"))
                  updateDraftProfile((p) => ({ ...p, players: {} }));
              }}
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Reset all
            </Button>
          </div>
          {!dndEnabled && (
            <p className="px-4 pt-3 text-xs text-muted-foreground">
              Clear the search to reorder rankings by drag-and-drop.
            </p>
          )}
          <div className="divide-y divide-border/40" data-testid="profile-player-list">
            {filtered.slice(0, 250).map((p) => {
              const pref = profile.players[p.playerId] ?? {};
              const consensus = ordered.consensus.get(p.playerId)!;
              const effective = pref.rankOverride ?? consensus;
              const delta = consensus - effective;
              return (
                <div
                  key={p.playerId}
                  data-testid={`profile-row-${p.playerId}`}
                  draggable={dndEnabled}
                  onDragStart={(e) => {
                    // Native HTML5 DnD requirements:
                    // 1. Firefox will not start a drag unless dataTransfer has
                    //    data set during dragstart.
                    // 2. Chrome cancels the drag if the source node re-renders
                    //    (class change) synchronously during dragstart — so the
                    //    React state update MUST be deferred a tick.
                    e.dataTransfer.setData("text/plain", p.playerId);
                    e.dataTransfer.effectAllowed = "move";
                    const id = p.playerId;
                    dragRef.current = id;
                    dragTimerRef.current = setTimeout(() => {
                      dragTimerRef.current = null;
                      // Only apply if this drag session is still active.
                      if (dragRef.current === id) setDragId(id);
                    }, 0);
                  }}
                  onDragEnd={endDrag}
                  onDragOver={(e) => {
                    if (dndEnabled) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dropTargetId !== p.playerId)
                        setDropTargetId(p.playerId);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDrop(p.playerId, e.dataTransfer.getData("text/plain"));
                    endDrag();
                  }}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2 text-sm",
                    pref.fade && "opacity-60",
                    dropTargetId === p.playerId && dragId !== p.playerId &&
                      "border-t-2 border-t-primary",
                    dragId === p.playerId && "opacity-40",
                  )}
                >
                  <GripVertical
                    className={cn(
                      "h-4 w-4 shrink-0 text-muted-foreground/50",
                      dndEnabled ? "cursor-grab" : "opacity-30",
                    )}
                  />
                  <span className="w-10 shrink-0 font-mono font-bold text-right">
                    {effective}
                  </span>
                  <span className="w-12 shrink-0 text-xs font-mono text-muted-foreground text-right">
                    {delta > 0 ? (
                      <span className="text-success">▲{delta}</span>
                    ) : delta < 0 ? (
                      <span className="text-destructive">▼{-delta}</span>
                    ) : (
                      "—"
                    )}
                  </span>
                  <div className="flex-1 min-w-0 flex items-baseline gap-2">
                    <span className="font-bold truncate">{p.name}</span>
                    <span className={`text-xs font-bold uppercase shrink-0 text-pos-${p.position.toLowerCase()}`}>
                      {p.position}
                    </span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {p.nflTeam} · ADP {p.adp}
                    </span>
                  </div>
                  <select
                    data-testid={`profile-tier-${p.playerId}`}
                    className="h-7 rounded-md border border-border bg-background px-1 text-xs shrink-0"
                    value={pref.tier ?? ""}
                    onChange={(e) =>
                      setPlayerPreference(p.playerId, {
                        tier: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  >
                    <option value="">Tier</option>
                    {TIER_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        Tier {t}
                      </option>
                    ))}
                  </select>
                  <button
                    data-testid={`profile-favorite-${p.playerId}`}
                    title="Favorite"
                    onClick={() =>
                      setPlayerPreference(p.playerId, {
                        favorite: !pref.favorite || undefined,
                        fade: pref.favorite ? pref.fade : undefined,
                      })
                    }
                    className="shrink-0 p-1"
                  >
                    <Star
                      className={cn(
                        "h-4 w-4",
                        pref.favorite
                          ? "fill-primary text-primary"
                          : "text-muted-foreground/50 hover:text-foreground",
                      )}
                    />
                  </button>
                  <button
                    data-testid={`profile-fade-${p.playerId}`}
                    title="Fade"
                    onClick={() =>
                      setPlayerPreference(p.playerId, {
                        fade: !pref.fade || undefined,
                        favorite: pref.fade ? pref.favorite : undefined,
                      })
                    }
                    className="shrink-0 p-1"
                  >
                    <TrendingDown
                      className={cn(
                        "h-4 w-4",
                        pref.fade
                          ? "text-destructive"
                          : "text-muted-foreground/50 hover:text-foreground",
                      )}
                    />
                  </button>
                  <input
                    data-testid={`profile-note-${p.playerId}`}
                    className="w-40 h-7 rounded-md border border-border bg-background px-2 text-xs shrink-0 hidden md:block"
                    placeholder="Note..."
                    defaultValue={pref.note ?? ""}
                    onChange={(e) => (noteRef.current[p.playerId] = e.target.value)}
                    onBlur={() => {
                      const v = noteRef.current[p.playerId];
                      if (v !== undefined)
                        setPlayerPreference(p.playerId, {
                          note: v.trim() || undefined,
                        });
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
