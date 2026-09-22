/** Internal invariant failures must never be mistaken for an infeasible roster. */
export class OptimizerFlowError extends Error {
  constructor(message: string) {
    super(`Lineup optimizer failed: ${message}`);
    this.name = "OptimizerFlowError";
  }
}

export interface FlowEdge {
  to: number;
  reverse: number;
  capacity: number;
  cost: bigint;
}

/**
 * Scale the complete decimal representations together, including scientific
 * notation. No decimal places are rounded away, and callers keep their original
 * numbers for output. BigInt makes residual costs exactly additive/invertible.
 */
export function exactDecimalCosts(values: readonly number[]): bigint[] {
  const parts = values.map((value) => {
    if (!Number.isFinite(value)) throw new OptimizerFlowError("non-finite cost");
    const [coefficient, exponent = "0"] = value.toString().split("e");
    const [whole, fraction = ""] = coefficient.split(".");
    return {
      digits: BigInt(whole + fraction),
      exponent: Number(exponent) - fraction.length,
    };
  });
  const minimumExponent = parts.reduce(
    (minimum, part) => Math.min(minimum, part.exponent),
    0,
  );
  return parts.map(({ digits, exponent }) =>
    digits * 10n ** BigInt(exponent - minimumExponent),
  );
}

/** Validate the entire path before the caller mutates any residual capacity. */
export function reconstructAugmentingPath(
  graph: readonly (readonly FlowEdge[])[],
  previousNode: readonly number[],
  previousEdge: readonly number[],
  source: number,
  sink: number,
): Array<{ from: number; edgeIndex: number }> {
  const validNode = (node: number) =>
    Number.isInteger(node) && node >= 0 && node < graph.length;
  if (!validNode(source) || !validNode(sink) || source === sink ||
      previousNode.length !== graph.length || previousEdge.length !== graph.length) {
    throw new OptimizerFlowError("invalid path endpoints or predecessor arrays");
  }
  const visited = new Set<number>();
  const path: Array<{ from: number; edgeIndex: number }> = [];
  let node = sink;
  while (node !== source) {
    if (visited.has(node) || path.length >= graph.length - 1) {
      throw new OptimizerFlowError("cyclic augmenting path");
    }
    visited.add(node);
    const from = previousNode[node];
    const edgeIndex = previousEdge[node];
    if (!validNode(from) || !Number.isInteger(edgeIndex) || edgeIndex < 0) {
      throw new OptimizerFlowError("invalid predecessor");
    }
    const edge = graph[from]?.[edgeIndex];
    if (!edge || edge.to !== node || !Number.isInteger(edge.capacity) || edge.capacity <= 0) {
      throw new OptimizerFlowError("invalid or exhausted path edge");
    }
    const reverse = Number.isInteger(edge.reverse) && edge.reverse >= 0
      ? graph[node]?.[edge.reverse]
      : undefined;
    if (!reverse || reverse.to !== from || reverse.reverse !== edgeIndex ||
        !Number.isInteger(reverse.capacity) || reverse.capacity < 0 ||
        reverse.cost !== -edge.cost) {
      throw new OptimizerFlowError("invalid residual reverse edge");
    }
    path.push({ from, edgeIndex });
    node = from;
  }
  return path;
}