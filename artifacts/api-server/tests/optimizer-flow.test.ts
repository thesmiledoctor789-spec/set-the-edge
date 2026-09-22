import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  exactDecimalCosts,
  OptimizerFlowError,
  reconstructAugmentingPath,
  type FlowEdge,
} from "../src/lib/optimizerFlow";

function graphFixture(): FlowEdge[][] {
  return [
    [{ to: 1, reverse: 0, capacity: 1, cost: 0n }],
    [
      { to: 0, reverse: 0, capacity: 0, cost: 0n },
      { to: 2, reverse: 0, capacity: 1, cost: -123n },
    ],
    [{ to: 1, reverse: 1, capacity: 0, cost: 123n }],
  ];
}

test("exact decimal scaling retains integers, TE multiplication digits, and scientific extremes", () => {
  assert.deepEqual(exactDecimalCosts([4510, 1453]), [4510n, 1453n]);
  assert.deepEqual(exactDecimalCosts([1453 * 1.149, 4510]), [
    1669497n, 4510000n,
  ]);
  assert.deepEqual(exactDecimalCosts([1, 1 + 1e-15]), [1000000000000000n, 1000000000000001n]);
  assert.deepEqual(exactDecimalCosts([5e-324, 1e21]), [5n, 10n ** 345n]);
  assert.deepEqual(exactDecimalCosts([-0, -1.25, 0.125]), [0n, -1250n, 125n]);
  assert.throws(() => exactDecimalCosts([Infinity]), OptimizerFlowError);
  assert.throws(() => exactDecimalCosts([NaN]), OptimizerFlowError);
});

test("valid path reconstruction does not mutate residual edges", () => {
  const graph = graphFixture();
  const before = structuredClone(graph);
  assert.deepEqual(reconstructAugmentingPath(graph, [-1, 0, 1], [-1, 0, 1], 0, 2), [
    { from: 1, edgeIndex: 1 }, { from: 0, edgeIndex: 0 },
  ]);
  assert.deepEqual(graph, before);
});

test("deliberately cyclic predecessors fail explicitly without residual mutation", () => {
  const graph = graphFixture();
  graph[2][0].capacity = 1;
  const before = structuredClone(graph);
  assert.throws(
    () => reconstructAugmentingPath(graph, [-1, 2, 1], [-1, 0, 1], 0, 2),
    (error) => error instanceof OptimizerFlowError && /cyclic/.test(error.message),
  );
  assert.deepEqual(graph, before);
});

test("invalid predecessor, endpoint, exhausted edge, and reverse edge paths fail before mutation", () => {
  const cases: Array<{
    nodes?: number[]; edges?: number[]; source?: number; sink?: number;
    corrupt?: (graph: FlowEdge[][]) => void;
  }> = [
    { nodes: [-1, -1, 1] },
    { nodes: [-1, 99, 1] },
    { nodes: [-1, 0.5, 1] },
    { nodes: [-1, 0] },
    { edges: [-1, 99, 1] },
    { edges: [-1, 0, -1] },
    { edges: [-1, 0, 0.5] },
    { source: -1 }, { sink: 3 }, { sink: 0 },
    { corrupt: (graph) => { graph[0][0].capacity = 0; } },
    { corrupt: (graph) => { graph[0][0].to = 2; } },
    { corrupt: (graph) => { graph[0][0].reverse = 99; } },
    { corrupt: (graph) => { graph[1][0].to = 2; } },
    { corrupt: (graph) => { graph[1][0].reverse = 1; } },
    { corrupt: (graph) => { graph[1][0].cost = 1n; } },
    { corrupt: (graph) => { graph[1][0].capacity = -1; } },
  ];
  for (const candidate of cases) {
    const graph = graphFixture();
    candidate.corrupt?.(graph);
    const before = structuredClone(graph);
    assert.throws(() => reconstructAugmentingPath(
      graph, candidate.nodes ?? [-1, 0, 1], candidate.edges ?? [-1, 0, 1],
      candidate.source ?? 0, candidate.sink ?? 2,
    ), OptimizerFlowError);
    assert.deepEqual(graph, before);
  }
});