// Available Players — optimized for speed under the pick clock.
// Columns: Player, Pos, Tier, Your Rank, ADP (+ optional Decision Score).
// Keyboard: "/" focuses search, arrows navigate, Enter drafts highlighted.
import { useEffect, useMemo, useRef, useState } from "react";
import { Player } from "@/lib/draft/models";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { PlayerValue } from "@/lib/values/playerValueService";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";
import { completeRankMap } from "@/lib/profile/rankings";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ArrowDown, ArrowUp, ListPlus, Search } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type SortKey = "adp" | "tier" | "rank" | "value" | "score";
type PosFilter = "ALL" | "QB" | "RB" | "WR" | "TE" | "K" | "DST" | "FAV" | "FADE";

const POSITION_FILTERS: PosFilter[] = ["QB", "RB", "WR", "TE", "K", "DST"];

const BASE_FILTERS: { key: PosFilter; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "QB", label: "QB" },
  { key: "RB", label: "RB" },
  { key: "WR", label: "WR" },
  { key: "TE", label: "TE" },
  { key: "K", label: "K" },
  { key: "DST", label: "D/ST" },
  { key: "FAV", label: "⭐ Favorites" },
  { key: "FADE", label: "▼ Fades" },
];

interface AvailablePlayersProps {
  players: Player[];
  /** Player values keyed by playerId (from the Player Value Service). */
  values: Map<string, PlayerValue>;
  /** Current Decision Engine evaluations (only while user is on the clock). */
  evaluations: ReadonlyMap<string, DecisionEvaluation>;
  profile: UserDraftProfile;
  showDecisionScore: boolean;
  compact: boolean;
  queuedIds: ReadonlySet<string>;
  onToggleQueue: (playerId: string) => void;
  onSelectPlayer: (playerId: string) => void;
  onDraft: (playerId: string) => void;
  disabled: boolean;
  marketLabel?: string;
  rankLabel?: string;
  rankSource?: "profile" | "draftiqu";
  showDraftiquValue?: boolean;
  showTier?: boolean;
}

export function AvailablePlayers({
  players,
  values,
  evaluations,
  profile,
  showDecisionScore,
  compact,
  queuedIds,
  onToggleQueue,
  onSelectPlayer,
  onDraft,
  disabled,
  marketLabel = "ADP",
  rankLabel = "Rank",
  rankSource = "profile",
  showDraftiquValue = false,
  showTier = true,
}: AvailablePlayersProps) {
  const [search, setSearch] = useState("");
  const [posFilter, setPosFilter] = useState<PosFilter>("ALL");
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("adp");
  const [ascending, setAscending] = useState(true);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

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

  // Only surface a position tab when that position exists in the pool, so a
  // standard QB/RB/WR/TE league never shows empty K / D/ST filters.
  const availablePositions = useMemo(() => {
    const set = new Set<string>();
    for (const p of players) set.add(p.position.toUpperCase());
    return set;
  }, [players]);
  const FILTERS = useMemo(
    () =>
      BASE_FILTERS.filter(
        (f) => !POSITION_FILTERS.includes(f.key) || availablePositions.has(f.key),
      ),
    [availablePositions],
  );

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setAscending((a) => !a);
    } else {
      setSortKey(key);
      setAscending(true);
    }
  };

  // Complete user rank (playerId → 1-based) reconciled against the full pool.
  // Every player has a rank, so nothing sorts to the bottom as "unranked".
  // K/DST are real pool players, so union them (by id) into the ranking pool
  // — otherwise a league with K/DST would show them as "—" (unranked).
  const rankPool = useMemo(() => {
    const byId = new Map<string, { playerId: string; adp: number }>();
    for (const p of MOCK_PLAYERS) byId.set(p.playerId, { playerId: p.playerId, adp: p.adp });
    for (const p of players) {
      if (!byId.has(p.playerId)) byId.set(p.playerId, { playerId: p.playerId, adp: p.adp });
    }
    return [...byId.values()];
  }, [players]);
  const rankMap = useMemo(
    () => completeRankMap(profile.rankings, rankPool),
    [profile.rankings, rankPool],
  );

  const sortedPlayers = useMemo(() => {
    const BIG = Number.MAX_SAFE_INTEGER;
    const metric = (p: Player): number => {
      switch (sortKey) {
        case "adp": return p.adp;
        case "tier": return profile.players[p.playerId]?.tier ?? BIG;
        case "rank":
          return rankSource === "draftiqu"
            ? values.get(p.playerId)?.overallRank ?? BIG
            : rankMap.get(p.playerId) ?? BIG;
        case "value": return values.get(p.playerId)?.fantasyPoints ?? -1;
        case "score": return evaluations.get(p.playerId)?.overallScore ?? -1;
      }
    };
    const q = search.trim().toLowerCase();
    const filtered = players.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q)) return false;
      const pref = profile.players[p.playerId];
      if (posFilter === "FAV" && !pref?.favorite) return false;
      if (posFilter === "FADE" && !pref?.fade) return false;
      if (
        posFilter !== "ALL" && posFilter !== "FAV" && posFilter !== "FADE" &&
        p.position.toUpperCase() !== posFilter
      )
        return false;
      if (tierFilter !== "all" && pref?.tier !== Number(tierFilter))
        return false;
      return true;
    });
    return filtered.sort((a, b) => {
      const diff = metric(a) - metric(b);
      const bestFirst = sortKey === "value" || sortKey === "score" ? -diff : diff;
      return (ascending ? bestFirst : -bestFirst) || a.adp - b.adp;
    });
  }, [players, profile, rankMap, rankSource, values, evaluations, search, posFilter, tierFilter, sortKey, ascending]);

  // Keep the keyboard highlight inside the filtered list.
  useEffect(() => {
    setHighlightIdx((i) => Math.min(i, Math.max(0, sortedPlayers.length - 1)));
  }, [sortedPlayers.length]);

  // ── Keyboard shortcuts ── "/" focuses search from anywhere; arrows move
  // the highlight; Enter drafts the highlighted player.
  useEffect(() => {
    // Any open Radix overlay (dialog, sheet, popover, select menu) takes
    // full keyboard priority — shortcuts must never fire underneath it.
    const overlayOpen = () =>
      !!document.querySelector(
        '[role="dialog"][data-state="open"], [data-radix-popper-content-wrapper]',
      );
    const onKey = (ev: KeyboardEvent) => {
      if (overlayOpen()) return;
      const target = ev.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (ev.key === "/" && !typing) {
        ev.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      // Arrow/Enter only apply in the draft-table context: the search box
      // focused (the core flow: type → arrow → Enter) or nothing focused
      // at all. A focused button/select/link keeps its native behavior.
      const inSearch = target === searchRef.current;
      const unfocused =
        !target || target === document.body || target === listRef.current;
      if (!inSearch && !unfocused) return;
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        setHighlightIdx((i) => {
          const next =
            ev.key === "ArrowDown"
              ? Math.min(i + 1, sortedPlayers.length - 1)
              : Math.max(i - 1, 0);
          const row = listRef.current?.querySelector(`[data-row-idx="${next}"]`);
          row?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (ev.key === "Enter") {
        const player = sortedPlayers[highlightIdx];
        if (player && !disabled) {
          ev.preventDefault();
          onDraft(player.playerId);
          setSearch("");
        }
      } else if (ev.key === "Escape" && inSearch) {
        searchRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sortedPlayers, highlightIdx, disabled, onDraft]);

  const SortHeader = ({ label, k, className }: { label: string; k: SortKey; className?: string }) => (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => toggleSort(k)}
        data-testid={`sort-${k}`}
        className={`inline-flex items-center gap-1 font-semibold hover:text-foreground transition-colors ${
          sortKey === k ? "text-primary" : ""
        }`}
      >
        {label}
        {sortKey === k &&
          (ascending ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </TableHead>
  );

  const rowPad = compact ? "py-1" : "py-2";

  return (
    <div className="flex flex-col h-full bg-background border border-border/50 rounded-xl overflow-hidden glass-panel">
      <div className={`${compact ? "p-3" : "p-4"} border-b border-border/50 bg-background/50 flex flex-col gap-3`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display font-bold text-lg">Available Players</h3>
          <span className="hidden md:flex items-center gap-1 text-[11px] text-muted-foreground">
            <Kbd>/</Kbd> search · <Kbd>↑↓</Kbd> move · <Kbd>↵</Kbd> draft
          </span>
        </div>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              ref={searchRef}
              placeholder="Search players... ( / )"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setHighlightIdx(0);
              }}
              className="pl-9"
              data-testid="player-search"
            />
          </div>
          <Select value={tierFilter} onValueChange={setTierFilter}>
            <SelectTrigger className="w-[110px]" data-testid="filter-tier">
              <SelectValue placeholder="Tier" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any tier</SelectItem>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((t) => (
                <SelectItem key={t} value={String(t)}>
                  Tier {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap gap-1.5" data-testid="position-filters">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setPosFilter(f.key)}
              data-testid={`filter-${f.key.toLowerCase()}`}
              className={`text-xs font-bold rounded-full border px-3 py-1.5 transition-colors ${
                posFilter === f.key
                  ? "border-primary/60 bg-primary/15 text-primary"
                  : "border-border/60 bg-secondary/30 text-muted-foreground hover:text-foreground"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto custom-scrollbar" ref={listRef}>
        <Table className="overflow-visible">
          <TableHeader className="sticky top-0 bg-background z-10 shadow-sm shadow-border/50">
            <TableRow>
              <TableHead>Player</TableHead>
              <TableHead className="w-[48px]">Pos</TableHead>
              {showTier && <SortHeader label="Tier" k="tier" className="w-[52px]" />}
              <SortHeader label={rankLabel} k="rank" className="w-[70px]" />
              <SortHeader label={marketLabel} k="adp" className="w-[70px]" />
              {showDraftiquValue && (
                <SortHeader label="Set the Edge Value" k="value" className="w-[82px]" />
              )}
              {showDecisionScore && (
                <SortHeader label="Score" k="score" className="w-[60px]" />
              )}
              <TableHead className="w-[104px] text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedPlayers.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={
                    4 +
                    Number(showTier) +
                    Number(showDraftiquValue) +
                    Number(showDecisionScore)
                  }
                  className="text-center h-24 text-muted-foreground"
                >
                  No players found
                </TableCell>
              </TableRow>
            ) : (
              sortedPlayers.map((player, idx) => {
                const pref = profile.players[player.playerId];
                const evaluation = evaluations.get(player.playerId);
                const highlighted = idx === highlightIdx;
                return (
                  <TableRow
                    key={player.playerId}
                    data-row-idx={idx}
                    onClick={() => onSelectPlayer(player.playerId)}
                    className={`cursor-pointer ${
                      highlighted
                        ? "bg-primary/10 hover:bg-primary/15"
                        : "hover:bg-secondary/20"
                    } ${pref?.fade ? "opacity-60" : ""}`}
                    data-testid={`player-row-${player.playerId}`}
                  >
                    <TableCell className={rowPad}>
                      <div className="font-bold text-sm">
                        {player.name}
                        {pref?.favorite && <span className="ml-1.5">⭐</span>}
                        {pref?.fade && (
                          <span className="ml-1.5 text-xs text-destructive font-normal">▼</span>
                        )}
                      </div>
                      {!compact && (
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {player.nflTeam} · Bye {player.byeWeek}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className={rowPad}>
                      <span className={`text-xs font-semibold uppercase tracking-wide ${getPositionColor(player.position)}`}>
                        {player.position}
                      </span>
                    </TableCell>
                    {showTier && (
                      <TableCell className={`font-mono text-xs text-muted-foreground ${rowPad}`}>
                        {pref?.tier !== undefined ? `T${pref.tier}` : "-"}
                      </TableCell>
                    )}
                    <TableCell className={`font-mono text-xs text-muted-foreground ${rowPad}`}>
                      {rankSource === "draftiqu"
                        ? values.get(player.playerId)?.overallRank ?? "-"
                        : rankMap.get(player.playerId) ?? "-"}
                    </TableCell>
                    <TableCell className={`font-mono text-xs text-muted-foreground ${rowPad}`}>
                      {player.adp >= 999 ? "-" : player.adp.toFixed(1)}
                    </TableCell>
                    {showDraftiquValue && (
                      <TableCell className={`font-mono text-xs text-muted-foreground ${rowPad}`}>
                        {values.get(player.playerId)?.fantasyPoints.toFixed(1) ?? "-"}
                      </TableCell>
                    )}
                    {showDecisionScore && (
                      <TableCell className={`font-mono text-xs ${rowPad}`} data-testid={`score-${player.playerId}`}>
                        {evaluation ? evaluation.overallScore.toFixed(2) : "-"}
                      </TableCell>
                    )}
                    <TableCell className={`text-right ${rowPad}`}>
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className={`h-9 w-9 p-0 ${queuedIds.has(player.playerId) ? "text-primary" : "text-muted-foreground"}`}
                          data-testid={`queue-toggle-${player.playerId}`}
                          aria-label={
                            queuedIds.has(player.playerId)
                              ? `Remove ${player.name} from queue`
                              : `Queue ${player.name}`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleQueue(player.playerId);
                          }}
                        >
                          <ListPlus className="w-4 h-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="font-bold text-xs h-9"
                          data-testid={`draft-${player.playerId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDraft(player.playerId);
                          }}
                          disabled={disabled}
                        >
                          Draft
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
