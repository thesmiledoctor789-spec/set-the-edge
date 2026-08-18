import { useMemo } from "react";
import { Draft, DraftPick } from "@/lib/draft/models";
import { rosterSpotsPerTeam } from "@/lib/draft/models";
import { isPlaceholderPlayerId, ownerTeamIdForOverall } from "@/lib/draft/engine";
import { boardCellKey, buildBoardIndex, overallPickAt } from "@/lib/draft/boardLayout";
import { useRoomSettings } from "@/lib/room/roomSettings";

interface DraftBoardGridProps {
  draft: Draft;
  /**
   * Fullscreen/pop-out mode: team columns stretch to fill the available
   * width (with a sane minimum so small screens still scroll) instead of
   * using fixed cell widths.
   */
  fill?: boolean;
}

/** Position accent classes — mirrors the app-wide pos-* color conventions. */
function positionText(pos: string): string {
  switch (pos.toUpperCase()) {
    case "QB":
      return "text-pos-qb";
    case "RB":
      return "text-pos-rb";
    case "WR":
      return "text-pos-wr";
    case "TE":
      return "text-pos-te";
    case "K":
      return "text-pos-k";
    case "DST":
    case "DEF":
    case "D/ST":
      return "text-pos-dst";
    default:
      return "text-muted-foreground";
  }
}

function positionBorder(pos: string): string {
  switch (pos.toUpperCase()) {
    case "QB":
      return "border-l-pos-qb";
    case "RB":
      return "border-l-pos-rb";
    case "WR":
      return "border-l-pos-wr";
    case "TE":
      return "border-l-pos-te";
    case "K":
      return "border-l-pos-k";
    case "DST":
    case "DEF":
    case "D/ST":
      return "border-l-pos-dst";
    default:
      return "border-l-border";
  }
}

/**
 * The visual Draft Board — a fixed team-column × round grid rendered purely
 * from `draft` state (no memoized derivations that could go stale on picks,
 * sim, live-sync, undo, or keepers). Snake order is visualised by keeping
 * each team in one column while the layout helper reverses pick order on even
 * rounds.
 */
export function DraftBoardGrid({ draft, fill = false }: DraftBoardGridProps) {
  const settings = useRoomSettings();
  const compact = settings.compactMode;

  const teamCount = draft.teams.length;
  const rounds = rosterSpotsPerTeam(draft.leagueSettings);

  // Teams in draft-slot order = fixed on-screen columns.
  const teamsBySlot = useMemo(
    () => [...draft.teams].sort((a, b) => a.draftSlot - b.draftSlot),
    [draft.teams],
  );

  // Authoritative placement: index picks by (round, teamId) ownership so that
  // live-synced / keeper picks whose provider overallPick doesn't match local
  // snake arithmetic still land in the correct team column. Conflicts (two
  // picks claiming one cell) are logged and dropped rather than misrendered.
  const { index: pickByCell, conflicts } = useMemo(
    () =>
      buildBoardIndex({
        draftHistory: draft.draftHistory,
        teamCount: draft.teams.length,
      }),
    [draft.draftHistory, draft.teams.length],
  );

  if (conflicts.length > 0) {
    // eslint-disable-next-line no-console
    console.warn(
      `[DraftBoardGrid] ${conflicts.length} pick(s) conflicted on an occupied board cell and were not rendered:`,
      conflicts.map((p) => ({
        overallPick: p.overallPick,
        round: p.round,
        teamId: p.teamId,
        player: p.player.name,
      })),
    );
  }

  // Whether a pick has been MADE at a given (local snake) overall pick — used
  // only for current/next highlighting, which follows the local schedule.
  const madeOverall = useMemo(() => {
    const s = new Set<number>();
    for (const pick of draft.draftHistory) s.add(pick.overallPick);
    return s;
  }, [draft.draftHistory]);

  const userTeamId = draft.teams.find((t) => t.isUserTeam)?.id ?? null;
  const currentOverall = draft.draftComplete
    ? -1
    : draft.currentOverallPick;

  // The user's NEXT upcoming pick (>= current, not yet made) — ownership-aware,
  // so traded-away picks are skipped and received picks count.
  const userNextOverall = useMemo(() => {
    if (!userTeamId || draft.draftComplete) return -1;
    const total = rounds * teamCount;
    for (let overall = currentOverall; overall <= total; overall++) {
      if (madeOverall.has(overall)) continue;
      if (ownerTeamIdForOverall(draft, overall) === userTeamId) return overall;
    }
    return -1;
  }, [
    userTeamId,
    draft,
    rounds,
    teamCount,
    currentOverall,
    madeOverall,
  ]);

  const picksUntilUser =
    userNextOverall > 0 && currentOverall > 0
      ? userNextOverall - currentOverall
      : -1;
  const isUserOnClock = picksUntilUser === 0;

  const cellPad = compact ? "p-1" : "p-1.5";
  // In fill mode, columns share the full width equally (min width keeps
  // cells readable — narrow viewports fall back to horizontal scroll).
  const cellW = fill
    ? compact
      ? "flex-1 min-w-[84px]"
      : "flex-1 min-w-[100px]"
    : compact
      ? "shrink-0 w-[92px]"
      : "shrink-0 w-[112px]";
  const cellH = compact ? "min-h-[46px]" : "min-h-[54px]";

  return (
    <div
      className="flex flex-col h-full bg-background border border-border/50 rounded-xl overflow-hidden glass-panel"
      data-testid="draft-board-grid"
    >
      <div className="p-3 border-b border-border/50 bg-background/50 flex items-center justify-between gap-3">
        <h3 className="font-display font-bold text-lg">Draft Board</h3>
        {!draft.draftComplete && userTeamId && (
          <span
            className="text-xs uppercase tracking-wider font-bold"
            data-testid="board-until-user"
          >
            {isUserOnClock ? (
              <span className="text-primary animate-pulse">You're on the clock</span>
            ) : picksUntilUser > 0 ? (
              <span className="text-muted-foreground">
                <span className="text-foreground font-mono">{picksUntilUser}</span>{" "}
                {picksUntilUser === 1 ? "pick" : "picks"} until you're on the clock
              </span>
            ) : null}
          </span>
        )}
      </div>

      <div className="flex-1 overflow-auto custom-scrollbar">
        <div className="inline-block min-w-full">
          {/* Team header row (sticky top) */}
          <div className="flex sticky top-0 z-20 bg-background border-b border-border/50">
            <div
              className={`shrink-0 ${compact ? "w-9" : "w-11"} border-r border-border/50 bg-background`}
            />
            {teamsBySlot.map((team) => {
              const isUser = team.id === userTeamId;
              const onClock =
                !draft.draftComplete && team.id === draft.currentTeamOnClock;
              return (
                <div
                  key={team.id}
                  className={`${cellW} ${cellPad} text-center border-r border-border/50 ${
                    isUser ? "bg-primary/10" : ""
                  }`}
                >
                  <div
                    className={`text-[10px] uppercase tracking-wide font-bold truncate ${
                      isUser
                        ? "text-primary"
                        : onClock
                          ? "text-foreground"
                          : "text-muted-foreground"
                    }`}
                    title={team.name}
                  >
                    {team.name}
                  </div>
                  <div className="text-[9px] font-mono text-muted-foreground">
                    {team.draftSlot.toString().padStart(2, "0")}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Round rows */}
          {Array.from({ length: rounds }, (_, r) => {
            const round = r + 1;
            return (
              <div key={round} className="flex border-b border-border/30">
                {/* Sticky round label */}
                <div
                  className={`shrink-0 ${compact ? "w-9" : "w-11"} sticky left-0 z-10 bg-background border-r border-border/50 flex items-center justify-center`}
                >
                  <span className="text-[10px] font-mono font-bold text-muted-foreground">
                    R{round}
                  </span>
                </div>

                {teamsBySlot.map((team) => {
                  const overall = overallPickAt(
                    round,
                    team.draftSlot,
                    teamCount,
                  );
                  // Placement by authoritative (round, slot-owner) cell: a
                  // traded pick still renders in the original slot's column.
                  const pick = pickByCell.get(boardCellKey(round, team.id));
                  const isUser = team.id === userTeamId;
                  const isCurrent = overall === currentOverall;
                  const isUserNext = overall === userNextOverall;
                  const pickInRound =
                    overall - (round - 1) * teamCount;
                  // Traded slot: someone other than the column team owns it.
                  const ownerId = ownerTeamIdForOverall(draft, overall);
                  const ownerName =
                    ownerId !== team.id
                      ? (draft.teams.find((t) => t.id === ownerId)?.name ??
                        ownerId)
                      : null;

                  return (
                    <Cell
                      key={team.id}
                      overall={overall}
                      round={round}
                      pickInRound={pickInRound}
                      pick={pick}
                      isUserColumn={isUser}
                      isCurrent={isCurrent}
                      isUserNext={isUserNext}
                      tradedToName={ownerName}
                      cellW={cellW}
                      cellH={cellH}
                      cellPad={cellPad}
                      showAdp={!compact}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface CellProps {
  overall: number;
  round: number;
  pickInRound: number;
  pick: DraftPick | undefined;
  isUserColumn: boolean;
  isCurrent: boolean;
  isUserNext: boolean;
  /** Name of the team that owns this slot via trade, when it isn't the
   *  column's team. Null for untraded slots. */
  tradedToName: string | null;
  cellW: string;
  cellH: string;
  cellPad: string;
  showAdp: boolean;
}

function Cell({
  overall,
  round,
  pickInRound,
  pick,
  isUserColumn,
  isCurrent,
  isUserNext,
  tradedToName,
  cellW,
  cellH,
  cellPad,
  showAdp,
}: CellProps) {
  const base = `${cellW} ${cellH} ${cellPad} border-r border-border/30 relative flex flex-col justify-center`;
  const userBg = isUserColumn ? "bg-primary/5" : "";

  // Current pick — strong highlight.
  if (isCurrent) {
    return (
      <div
        data-testid={`board-cell-${overall}`}
        className={`${base} ${userBg} ring-2 ring-inset ring-primary bg-primary/10 animate-pulse`}
      >
        <span className="text-[9px] font-mono text-muted-foreground">
          {round}.{pickInRound.toString().padStart(2, "0")}
        </span>
        <span className="text-[10px] font-bold uppercase tracking-wide text-primary">
          On the clock
        </span>
        {tradedToName && (
          <span
            className="text-[8px] text-muted-foreground truncate"
            title={`Pick traded to ${tradedToName}`}
          >
            → {tradedToName}
          </span>
        )}
      </div>
    );
  }

  // Empty future cell.
  if (!pick) {
    return (
      <div
        data-testid={`board-cell-${overall}`}
        className={`${base} ${userBg} ${
          isUserNext ? "ring-1 ring-inset ring-primary/60 bg-primary/5" : ""
        }`}
      >
        <span className="text-[9px] font-mono text-muted-foreground/60">
          {round}.{pickInRound.toString().padStart(2, "0")}
        </span>
        {isUserNext && (
          <span className="text-[9px] font-bold uppercase tracking-wide text-primary">
            Your next
          </span>
        )}
        {tradedToName && (
          <span
            className="text-[8px] text-muted-foreground/70 truncate"
            title={`Pick traded to ${tradedToName}`}
            data-testid={`board-traded-${overall}`}
          >
            → {tradedToName}
          </span>
        )}
      </div>
    );
  }

  const isPlaceholder = isPlaceholderPlayerId(pick.player.playerId);
  const adp = pick.player.adp;
  const validAdp = showAdp && adp > 0 && adp < 1e6;

  return (
    <div
      data-testid={`board-cell-${overall}`}
      data-placeholder={isPlaceholder ? "true" : undefined}
      className={
        isPlaceholder
          ? // K/DST placeholders: subtle dashed border + muted fill, distinct
            // from real picks (no position accent bar).
            `${base} border border-dashed border-border/60 bg-muted/20 ${userBg}`
          : `${base} border-l-2 ${positionBorder(pick.player.position)} ${userBg}`
      }
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-[8px] font-mono text-muted-foreground/70">
          {round}.{pickInRound.toString().padStart(2, "0")}
        </span>
        <div className="flex items-center gap-0.5">
          {pick.originalTeamId && (
            <span
              className="rounded bg-accent/60 px-0.5 text-[8px] font-bold uppercase text-muted-foreground"
              title={`Traded pick — selected by ${tradedToName ?? "another team"}`}
              data-testid={`board-traded-${overall}`}
            >
              via
            </span>
          )}
          {pick.isKeeper && (
            <span
              className="rounded bg-primary/15 px-0.5 text-[8px] font-bold uppercase text-primary"
              title="Keeper"
            >
              K
            </span>
          )}
          <span
            className={`rounded px-0.5 text-[8px] font-bold uppercase tracking-wide ${
              isPlaceholder
                ? "bg-muted/40 text-muted-foreground"
                : positionText(pick.player.position)
            }`}
          >
            {pick.player.position}
          </span>
        </div>
      </div>
      <span
        className="text-[11px] font-bold leading-tight truncate"
        title={pick.player.name}
      >
        {pick.player.name}
      </span>
      <div className="flex items-center justify-between gap-1">
        <span className="text-[9px] text-muted-foreground truncate">
          {pick.player.nflTeam}
        </span>
        {validAdp && (
          <span className="text-[8px] font-mono text-muted-foreground/70">
            {adp.toFixed(0)}
          </span>
        )}
      </div>
    </div>
  );
}
