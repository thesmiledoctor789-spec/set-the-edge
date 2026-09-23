import type { RankingSetResponse } from "@workspace/api-client-react";

function uniqueIds(ids: readonly string[]) {
  return ids.every(id => typeof id === "string" && id.length > 0) && new Set(ids).size === ids.length;
}

/** Move to a visible index, replacing only visible slots in the full permutation. */
export function reorderVisible(full: readonly string[], visible: readonly string[], id: string, target: number): string[] {
  if (!uniqueIds(full) || !uniqueIds(visible) || !visible.includes(id) ||
      !Number.isInteger(target) || target < 0 || target >= visible.length ||
      visible.some(item => !full.includes(item)) ||
      full.filter(item => visible.includes(item)).some((item, i) => item !== visible[i])) {
    throw new Error("Invalid ranking reorder. Reload the saved order before trying again.");
  }
  const moved = [...visible];
  moved.splice(moved.indexOf(id), 1);
  moved.splice(target, 0, id);
  const slots = new Set(visible);
  let index = 0;
  return full.map(item => slots.has(item) ? moved[index++] : item);
}

export function validateOrderResponse(value: unknown, setId: string, expected?: readonly string[], revision?: number): asserts value is RankingSetResponse {
  const data = value as RankingSetResponse | undefined;
  const invalidResponse = () => new Error("The server returned an invalid ranking order. Your local changes have not been discarded.");
  if (!data || typeof data !== "object" || !Array.isArray(data.entries) ||
      data.entries.some(entry => !entry || typeof entry !== "object" || Array.isArray(entry))) {
    throw invalidResponse();
  }
  const ids = data.entries.map(entry => entry.canonicalPlayerId);
  if (!data?.set || data.set.id !== setId || !Number.isInteger(data.set.revision) || data.set.revision < 1 ||
      !Array.isArray(ids) || !uniqueIds(ids) ||
      data.entries.some((entry, index) => entry.rank !== index + 1) ||
      (expected && (ids.length !== expected.length || ids.some((id, index) => id !== expected[index]))) ||
      (revision !== undefined && data.set.revision !== revision + 1)) {
    throw invalidResponse();
  }
}