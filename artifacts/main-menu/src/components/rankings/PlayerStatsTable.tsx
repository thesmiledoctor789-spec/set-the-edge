import type { ReactNode } from "react";
import type { PlayerRawFantasyStats } from "@workspace/api-client-react";

type StatKey = keyof PlayerRawFantasyStats;

export interface StatGroup {
  id: "passing" | "rushing" | "receiving" | "fumbles";
  label: string;
  metrics: Array<{ key: StatKey; label: string; title: string }>;
}

export const STAT_GROUPS: StatGroup[] = [
  {
    id: "passing",
    label: "Passing",
    metrics: [
      { key: "completions", label: "CMP", title: "Completions" },
      { key: "passingAttempts", label: "ATT", title: "Passing attempts" },
      { key: "passingYards", label: "YDS", title: "Passing yards" },
      { key: "passingTouchdowns", label: "TD", title: "Passing touchdowns" },
      { key: "interceptions", label: "INT", title: "Interceptions" },
    ],
  },
  {
    id: "rushing",
    label: "Rushing",
    metrics: [
      { key: "rushingAttempts", label: "ATT", title: "Rushing attempts" },
      { key: "rushingYards", label: "YDS", title: "Rushing yards" },
      { key: "rushingTouchdowns", label: "TD", title: "Rushing touchdowns" },
    ],
  },
  {
    id: "receiving",
    label: "Receiving",
    metrics: [
      { key: "receivingTargets", label: "TGT", title: "Targets" },
      { key: "receptions", label: "REC", title: "Receptions" },
      { key: "receivingYards", label: "YDS", title: "Receiving yards" },
      { key: "receivingTouchdowns", label: "TD", title: "Receiving touchdowns" },
    ],
  },
  {
    id: "fumbles",
    label: "Fumbles",
    metrics: [
      { key: "fumbles", label: "FUM", title: "Fumbles" },
      { key: "fumblesLost", label: "LOST", title: "Fumbles lost" },
    ],
  },
];

/** Groups with at least one real (non-null) value across all rows. */
export function availableGroups(statsList: Array<PlayerRawFantasyStats | null>): StatGroup[] {
  return STAT_GROUPS.filter((group) =>
    statsList.some((stats) => stats && group.metrics.some((m) => stats[m.key] !== null)),
  );
}

export function statValue(stats: PlayerRawFantasyStats | null, key: StatKey): string {
  const value = stats ? stats[key] : null;
  return value === null || value === undefined ? "-" : String(value);
}

export interface StatsRow {
  key: string;
  testId: string;
  muted?: boolean;
  /** Leading identity cells, aligned with leadColumns. */
  lead: ReactNode[];
  /** Compact heading used on mobile cards. */
  cardTitle: ReactNode;
  cardMeta?: ReactNode;
  fantasyPoints: number | null;
  stats: PlayerRawFantasyStats | null;
}

export function PlayerStatsTable({
  label,
  testId,
  leadColumns,
  rows,
}: {
  label: string;
  testId: string;
  leadColumns: Array<{ label: string; align?: "right" }>;
  rows: StatsRow[];
}) {
  const groups = availableGroups(rows.map((r) => r.stats));
  const groupBorder = "border-l border-border/60";

  return (
    <div data-testid={testId}>
      {/* Desktop grouped table */}
      <div className="hidden md:block overflow-x-auto rounded-md border border-border" data-testid={`${testId}-table`}>
        <table aria-label={label} className="w-full text-xs tabular-nums">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-[10px] uppercase tracking-wider">
              <th colSpan={leadColumns.length} className="px-2 pt-1.5 text-left font-semibold" scope="colgroup" />
              <th className={`${groupBorder} px-2 pt-1.5 text-center font-semibold text-primary`} scope="colgroup">Fantasy</th>
              {groups.map((g) => (
                <th key={g.id} colSpan={g.metrics.length} scope="colgroup" className={`${groupBorder} px-2 pt-1.5 text-center font-semibold`}>
                  {g.label}
                </th>
              ))}
            </tr>
            <tr className="border-b border-border text-[10px] uppercase tracking-wide">
              {leadColumns.map((c) => (
                <th key={c.label} scope="col" className={`px-2 py-1.5 font-medium ${c.align === "right" ? "text-right" : "text-left"}`}>{c.label}</th>
              ))}
              <th scope="col" className={`${groupBorder} px-2 py-1.5 text-right font-medium text-primary`} title="Set the Edge fantasy points">FPTS</th>
              {groups.map((g) =>
                g.metrics.map((m, i) => (
                  <th key={`${g.id}-${m.key}`} scope="col" title={m.title} className={`px-1.5 py-1.5 text-right font-medium ${i === 0 ? groupBorder : ""}`}>
                    {m.label}
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rows.map((row) => (
              <tr key={row.key} data-testid={`row-${row.testId}`} className={row.muted ? "bg-muted/15 text-muted-foreground" : "hover:bg-muted/20"}>
                {row.lead.map((cell, i) => (
                  <td key={i} className={`px-2 py-1.5 whitespace-nowrap ${leadColumns[i]?.align === "right" ? "text-right" : ""}`}>{cell}</td>
                ))}
                <td className={`${groupBorder} px-2 py-1.5 text-right font-display text-sm font-bold ${row.fantasyPoints === null ? "text-muted-foreground" : "text-primary"}`}>
                  {row.fantasyPoints ?? "-"}
                </td>
                {groups.map((g) =>
                  g.metrics.map((m, i) => (
                    <td key={`${g.id}-${m.key}`} className={`px-1.5 py-1.5 text-right ${i === 0 ? groupBorder : ""}`}>
                      {statValue(row.stats, m.key)}
                    </td>
                  )),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <ul className="md:hidden flex flex-col gap-2" aria-label={label} data-testid={`${testId}-cards`}>
        {rows.map((row) => (
          <li
            key={row.key}
            data-testid={`card-${row.testId}`}
            className={`rounded-md border border-border px-3 py-2 ${row.muted ? "border-dashed bg-muted/15 text-muted-foreground" : "bg-card"}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 text-sm">
                <div className="font-semibold break-words">{row.cardTitle}</div>
                {row.cardMeta && <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">{row.cardMeta}</div>}
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">FPTS</div>
                <div className={`font-display text-lg font-bold leading-none tabular-nums ${row.fantasyPoints === null ? "text-muted-foreground" : "text-primary"}`}>
                  {row.fantasyPoints ?? "-"}
                </div>
              </div>
            </div>
            {groups.length > 0 && (
              <dl className="mt-2 grid gap-1.5 border-t border-border/50 pt-2">
                {groups.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
                    <dt className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{g.label}</dt>
                    <dd className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                      {g.metrics.map((m) => (
                        <span key={m.key} title={m.title} className="whitespace-nowrap">
                          <span className="font-medium text-foreground">{statValue(row.stats, m.key)}</span>{" "}
                          <span className="text-[10px] text-muted-foreground">{m.label}</span>
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
