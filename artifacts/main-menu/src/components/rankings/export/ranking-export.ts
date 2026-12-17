import type { RankingSetEntry } from "@workspace/api-client-react";
import { sortEntries } from "../ranking-presentation";

export type ExportScope = "full" | "current";
export type ExportLens = "my" | "market" | "comparison";
export type ExportView = "list" | "tiers";

/** Every export is a read-only view of the working (autosaved) order — never a publication. */
export const WORKING_LABEL = "Working rankings";

export interface ExportSetInfo {
  name: string;
  season: number;
  mode: string;
  scoringFormat: string;
  week?: number | null;
}

export interface ExportRow {
  /** Internal only: used to resolve headshots. Never written into any output. */
  playerId: string;
  rank: number;
  playerName: string;
  team: string | null;
  position: string | null;
  posRank: string | null;
  tierName: string | null;
  marketRank: number | null;
  difference: number | null;
}

export interface ExportGroup {
  name: string;
  rows: ExportRow[];
  /** Total players in this tier across the full list (mirrors TierBoard's "n / total"). */
  total: number;
  unassigned: boolean;
}

export interface RankingExport {
  title: string;
  setName: string;
  meta: string;
  filterNote: string | null;
  statusLabel: typeof WORKING_LABEL;
  scope: ExportScope;
  lens: ExportLens;
  view: ExportView;
  compareMode: boolean;
  rows: ExportRow[];
  groups: ExportGroup[] | null;
}

export interface BuildExportInput {
  set: ExportSetInfo;
  /** order.entries — the canonical, persisted working order. */
  canonicalEntries: RankingSetEntry[];
  /** displayEntries — what the board currently shows (only used for scope "current"). */
  currentEntries: RankingSetEntry[];
  tiers: { id: string; name: string }[] | null;
  /** computePositionalRanks(order.entries) — computed on the full canonical list. */
  posRanks: Record<string, string>;
  scope: ExportScope;
  lens: ExportLens;
  view: ExportView;
  compareMode: boolean;
  positionFilter: string;
  search: string;
}

export function modeLabel(mode: string, week?: number | null) {
  if (mode === "DRAFT") return "Draft";
  if (mode === "REST_OF_SEASON") return "Rest-of-Season";
  return week ? `Week ${week}` : "Weekly";
}

export function scoringLabel(format: string) {
  if (format === "HALF_PPR") return "Half PPR";
  if (format === "PPR") return "PPR";
  return "Standard";
}

export function effectiveLens(lens: ExportLens, compareMode: boolean): ExportLens {
  return compareMode ? lens : "my";
}

export function buildRankingExport(input: BuildExportInput): RankingExport {
  const lens = effectiveLens(input.lens, input.compareMode);
  const tierNames = new Map((input.tiers ?? []).map(t => [t.id, t.name]));

  const currentIds = new Set(input.currentEntries.map(e => e.canonicalPlayerId));
  // Always start from canonical order so the lens alone decides ordering.
  const base = input.scope === "full"
    ? input.canonicalEntries
    : input.canonicalEntries.filter(e => currentIds.has(e.canonicalPlayerId));

  const toRow = (e: RankingSetEntry): ExportRow => {
    const rank = e.rank; // owned by order.entries; never recalculated here
    const marketRank = typeof e.marketRank === "number" ? e.marketRank : null;
    return {
      playerId: e.canonicalPlayerId,
      rank,
      playerName: (e.playerName || "").trim() || "Unknown player",
      team: e.team || null,
      position: e.position || null,
      posRank: input.posRanks[e.canonicalPlayerId] ?? null,
      tierName: e.tierId ? tierNames.get(e.tierId) ?? null : null,
      marketRank,
      difference: lens === "comparison" && marketRank !== null ? marketRank - rank : null,
    };
  };

  let groups: ExportGroup[] | null = null;
  let rows: ExportRow[];

  if (input.view === "tiers") {
    // Same structure as TierBoard: configured tiers in order, then Unassigned.
    const all = base.map(toRow);
    const byTier = (id: string | null) => base
      .map((e, i) => ((e.tierId ?? null) === id ? all[i] : null))
      .filter((r): r is ExportRow => r !== null);
    const totalFor = (id: string | null) => input.canonicalEntries.filter(e => (e.tierId ?? null) === id).length;
    groups = (input.tiers ?? []).map(t => ({ name: t.name, rows: byTier(t.id), total: totalFor(t.id), unassigned: false }));
    // TierBoard always renders Unassigned, even when empty or filtered away.
    groups.push({ name: "Unassigned", rows: byTier(null), total: totalFor(null), unassigned: true });
    rows = groups.flatMap(g => g.rows);
  } else {
    const ordered = lens === "market" ? sortEntries(base, "market", true) : base;
    rows = ordered.map(toRow);
  }

  const posPart = input.scope === "current" && input.positionFilter !== "ALL" ? `${input.positionFilter} ` : "";
  const lensPart = lens === "market" ? " · Market" : lens === "comparison" ? " · vs Market" : "";
  const title = `${input.set.season} ${scoringLabel(input.set.scoringFormat)} ${posPart}${input.view === "tiers" ? "Tiers" : "Rankings"}${lensPart}`;

  const notes: string[] = [];
  if (input.scope === "current") {
    notes.push("Current view");
    if (input.search.trim()) notes.push(`search "${input.search.trim()}"`);
  }

  return {
    title,
    setName: input.set.name,
    meta: `${modeLabel(input.set.mode, input.set.week)} · ${scoringLabel(input.set.scoringFormat)} · ${input.set.season}`,
    filterNote: notes.length ? notes.join(" · ") : null,
    statusLabel: WORKING_LABEL,
    scope: input.scope,
    lens,
    view: input.view,
    compareMode: input.compareMode,
    rows,
    groups,
  };
}

export function formatDifference(diff: number | null) {
  if (diff === null) return "-";
  return diff > 0 ? `+${diff}` : String(diff);
}

function lineFor(row: ExportRow, lens: ExportLens) {
  const who = `${row.playerName}${row.team ? ` - ${row.team}` : ""}`;
  if (lens === "market") return `${row.marketRank !== null ? `${row.marketRank}.` : "-"} ${who}${row.marketRank === null ? " (no market rank)" : ""}`;
  if (lens === "comparison") {
    return `${row.rank}. ${who} · Market ${row.marketRank ?? "-"}${row.marketRank !== null ? ` (${formatDifference(row.difference)})` : ""}`;
  }
  return `${row.rank}. ${who}`;
}

export function buildExportText(exp: RankingExport) {
  const head = [exp.title, `${exp.setName} · ${exp.statusLabel} (not a published snapshot)`];
  if (exp.filterNote) head.push(exp.filterNote);
  const body: string[] = [];
  if (exp.groups) {
    for (const g of exp.groups) {
      body.push("", g.name);
      if (g.rows.length === 0) body.push(g.total > 0 ? "(no matching players)" : g.unassigned ? "(no unassigned players)" : "(empty tier)");
      for (const r of g.rows) {
        const who = `${r.playerName}${r.team ? ` - ${r.team}` : ""}`;
        body.push(exp.lens === "my" ? who : lineFor(r, exp.lens));
      }
    }
  } else {
    body.push("");
    for (const r of exp.rows) body.push(lineFor(r, exp.lens));
  }
  return [...head, ...body].join("\n");
}

/** Quotes every text cell and neutralises spreadsheet formula prefixes. */
export function csvCell(value: string | number | null) {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildExportCsv(exp: RankingExport) {
  const withDiff = exp.compareMode;
  const header = ["Rank", "Player", "Position", "Positional Rank", "Team", "Tier", "Market Rank", ...(withDiff ? ["Difference"] : [])];
  const lines = [header.map(csvCell).join(",")];
  for (const r of exp.rows) {
    const diff = r.marketRank !== null ? r.marketRank - r.rank : null;
    lines.push([
      r.rank, r.playerName, r.position, r.posRank, r.team, r.tierName, r.marketRank,
      ...(withDiff ? [diff] : []),
    ].map(csvCell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function exportFileBase(exp: RankingExport) {
  const slug = `${exp.setName}-${exp.title}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  return `set-the-edge-${slug || "rankings"}-working`;
}
