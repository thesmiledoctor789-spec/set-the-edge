// Type declarations for the .mjs ADP parser module.
export type CanonicalAdpRow = {
  rank: number;
  name: string;
  position: string;
  team: string | null;
  adp: number;
};

export function normalizeFantasyCalc(
  raw: unknown,
  opts?: { limit?: number },
): CanonicalAdpRow[];

export function normalizeUnderdog(
  raw: unknown,
  opts?: { limit?: number },
): CanonicalAdpRow[];

export function computeMovers(
  previous: Array<{ name: string; position: string; rank: number }>,
  current: Array<{ name: string; position: string; rank: number }>,
  opts?: { threshold?: number },
): Array<{
  name: string;
  position: string;
  from: number | null;
  to: number | null;
  delta: number | null;
  kind: "new" | "dropped" | "up" | "down";
}>;
