// Weekly-board display formatters (kickoff date/time). Kept separate from the
// season-long formatters in src/lib/format.ts.

/**
 * Format a kickoff time as "Thu 7:20 PM". Uses the browser locale for the
 * day/time rendering. Returns "" for invalid/missing input (caller can hide).
 */
export function formatKickoff(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t);
  const day = d.toLocaleDateString(undefined, { weekday: "short" });
  const time = d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${day} ${time}`;
}

/** Longer kickoff form for expanded/detail contexts: "Thu, Sep 4 · 7:20 PM". */
export function formatKickoffLong(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t);
  const date = d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const time = d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${date} · ${time}`;
}
