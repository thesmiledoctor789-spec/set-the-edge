// Quick Pick — a compact, keyboard-first control for recording OPPONENT picks
// fast (~1–2s each) when the provider has no reliable live pick-by-pick sync
// (especially ESPN) or during a manual draft.
//
// It applies picks strictly through the existing draftPlayer() path via the
// onDraftPlayer prop — no second draft-state mutation system, no quick-pick
// undo, no recommendation logic. Board/roster/clock/forecast/recommendations
// all update automatically through the app's normal state flow.
import { useEffect, useMemo, useRef, useState } from "react";
import { Draft, Player } from "@/lib/draft/models";
import { searchPlayers } from "@/lib/draft/playerSearch";
import { onOpenQuickPick } from "@/lib/draft/quickPickChannel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Zap, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface QuickPickPanelProps {
  draft: Draft;
  /** Applies a pick through App.handleDraftPlayer (the ONLY mutation path). */
  onDraftPlayer: (playerId: string) => void;
  /** Provider id for prominence styling ("espn" makes it primary). */
  liveProviderId?: string | null;
}

/** Zero-padded round.pick label, e.g. "1.07". */
function pickLabel(round: number, pickInRound: number): string {
  return `${round}.${String(pickInRound).padStart(2, "0")}`;
}

export function QuickPickPanel({
  draft,
  onDraftPlayer,
  liveProviderId,
}: QuickPickPanelProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const isEspn = liveProviderId === "espn";
  const currentTeam = draft.teams.find((t) => t.id === draft.currentTeamOnClock);
  const isUserTurn = currentTeam?.isUserTeam ?? false;
  const clockLabel = pickLabel(draft.currentRound, draft.currentPick);

  // Only AVAILABLE players are selectable.
  const results = useMemo(
    () => searchPlayers(draft.availablePlayers, query, 8),
    [draft.availablePlayers, query],
  );

  // Overall-pick → "R.PP" label for every completed pick, so we can annotate
  // drafted matches with WHERE the player went.
  const draftedPickLabel = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of draft.draftHistory) {
      map.set(h.player.playerId, pickLabel(h.round, h.pickInRound));
    }
    return map;
  }, [draft.draftHistory]);

  // Run the SAME normalized/partial/alias matching against DRAFTED players so
  // the user gets accurate "Already drafted at R.PP" feedback for any match
  // shape (exact, partial, initials, alias) — not just an exact full name.
  // These rows are shown disabled/non-selectable alongside the available ones.
  const draftedMatches = useMemo(() => {
    if (!query.trim()) return [] as { player: Player; label: string }[];
    return searchPlayers(draft.draftedPlayers, query, 8).map((player) => ({
      player,
      label: draftedPickLabel.get(player.playerId) ?? "-",
    }));
  }, [query, draft.draftedPlayers, draftedPickLabel]);

  // Keep the highlight inside the (selectable) available results.
  useEffect(() => {
    setHighlight((i) => Math.min(i, Math.max(0, results.length - 1)));
  }, [results.length]);

  // Focus the input whenever the panel opens (keyboard-first).
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Open on request from elsewhere in the room (e.g. the ESPN banner note).
  useEffect(() => onOpenQuickPick(() => setOpen(true)), []);

  const close = () => {
    setOpen(false);
    setQuery("");
    setHighlight(0);
    // Restore focus to the trigger so keyboard users aren't stranded.
    triggerRef.current?.focus();
  };

  const applyPick = (playerId: string) => {
    if (isUserTurn || draft.draftComplete) return;
    onDraftPlayer(playerId);
    // Clear the input and KEEP focus for consecutive picks with zero mouse.
    setQuery("");
    setHighlight(0);
    inputRef.current?.focus();
  };

  // Keyboard handling for the search input. Arrow/Enter/Escape are handled
  // here and preventDefault'd; because the app's global hotkey listener only
  // acts when its OWN search box (or nothing) is focused, it already bails
  // while this input holds focus — no propagation tricks are needed.
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const player = results[highlight];
      if (player) applyPick(player.playerId);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (query) {
        setQuery("");
        setHighlight(0);
      } else {
        close();
      }
    }
  };

  // Focus trap: keep Tab/Shift+Tab cycling within the open popover, and let
  // Escape close it from anywhere inside (not just the input). This gives the
  // role="dialog" proper, self-contained focus semantics.
  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      // The input handles its own Escape (clear-then-close); only act here
      // when focus is elsewhere in the panel.
      if (e.target !== inputRef.current) {
        e.preventDefault();
        close();
      }
      return;
    }
    if (e.key !== "Tab") return;
    const focusables = panelRef.current?.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (!focusables || focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const getPositionColor = (pos: string) => {
    switch (pos.toUpperCase()) {
      case "QB": return "text-pos-qb";
      case "RB": return "text-pos-rb";
      case "WR": return "text-pos-wr";
      case "TE": return "text-pos-te";
      case "K": return "text-pos-k";
      case "DST":
      case "DEF":
      case "D/ST": return "text-pos-dst";
      default: return "text-muted-foreground";
    }
  };

  return (
    <div className="relative">
      {/* Trigger — prominent (primary) when ESPN is connected, secondary
          otherwise (Sleeper auto-sync stays the primary flow there). */}
      <Button
        ref={triggerRef}
        variant={isEspn ? "default" : "outline"}
        size="sm"
        data-testid="quick-pick-trigger"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        disabled={draft.draftComplete}
        className={cn(
          "font-bold",
          isEspn
            ? "shadow-[0_0_12px_rgba(217,101,42,0.25)]"
            : "border-border/50 hover:bg-secondary",
        )}
      >
        <Zap className="w-4 h-4 mr-2" />
        Quick Pick
      </Button>

      {open && (
        <div
          ref={panelRef}
          onKeyDown={onPanelKeyDown}
          className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-border bg-card p-3 shadow-xl glass-panel"
          data-testid="quick-pick-panel"
          role="dialog"
          aria-modal="true"
          data-state="open"
          aria-label="Quick Pick"
        >
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex flex-col">
              <span className="text-sm font-display font-bold text-foreground flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-primary" /> Quick Pick
              </span>
              <span
                className="text-xs text-muted-foreground"
                data-testid="quick-pick-clock"
              >
                {draft.draftComplete
                  ? "Draft complete"
                  : `Pick ${clockLabel} - ${currentTeam?.name ?? "-"}`}
              </span>
            </div>
            <button
              type="button"
              data-testid="quick-pick-close"
              aria-label="Close Quick Pick"
              onClick={close}
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {isUserTurn ? (
            <div
              className="rounded-lg border border-primary/30 bg-primary/10 px-3 py-3 text-center"
              data-testid="quick-pick-your-turn"
            >
              <p className="text-sm font-bold text-primary">
                You're on the clock
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Use the recommendation panel below to make your own pick.
              </p>
            </div>
          ) : (
            <>
              <Input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Type opponent's player… (e.g. CMC, Bijan)"
                data-testid="quick-pick-input"
                aria-label="Quick Pick player search"
                autoComplete="off"
                className="h-9 text-sm"
              />

              {(results.length > 0 || draftedMatches.length > 0) && (
                <ul
                  className="mt-2 max-h-64 overflow-y-auto custom-scrollbar space-y-0.5"
                  data-testid="quick-pick-results"
                >
                  {/* Available (selectable, highlightable) rows first. */}
                  {results.map((p, idx) => (
                    <li key={p.playerId}>
                      <button
                        type="button"
                        data-testid={`quick-pick-result-${p.playerId}`}
                        onMouseEnter={() => setHighlight(idx)}
                        onClick={() => applyPick(p.playerId)}
                        className={cn(
                          "w-full flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                          idx === highlight
                            ? "bg-primary/15"
                            : "hover:bg-secondary/50",
                        )}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-sm text-foreground truncate">
                            {p.name}
                          </span>
                          <span
                            className={cn(
                              "text-[10px] font-bold uppercase",
                              getPositionColor(p.position),
                            )}
                          >
                            {p.position}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {p.nflTeam}
                          </span>
                        </span>
                        <span className="text-xs font-mono text-muted-foreground shrink-0">
                          ADP {p.adp.toFixed(1)}
                        </span>
                      </button>
                    </li>
                  ))}

                  {/* Drafted matches — DISABLED, non-selectable, greyed out. */}
                  {draftedMatches.map((m) => (
                    <li key={m.player.playerId}>
                      <div
                        aria-disabled="true"
                        data-testid={`quick-pick-drafted-${m.player.playerId}`}
                        className="w-full flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left opacity-60 cursor-not-allowed bg-muted/30"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-sm text-muted-foreground truncate line-through">
                            {m.player.name}
                          </span>
                          <span className="text-[10px] font-bold uppercase text-muted-foreground">
                            {m.player.position}
                          </span>
                        </span>
                        <span className="text-[11px] text-muted-foreground shrink-0">
                          Already drafted at {m.label}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {query.trim() &&
                results.length === 0 &&
                draftedMatches.length === 0 && (
                  <p
                    className="mt-2 text-xs text-muted-foreground px-1"
                    data-testid="quick-pick-empty"
                  >
                    No available players match “{query.trim()}”.
                  </p>
                )}

              <p className="mt-2 text-[10px] text-muted-foreground/70 px-1">
                ↑↓ to move · Enter to record · Esc to clear/close
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
