import assert from "node:assert/strict";
import test from "node:test";
import { cachedBaseline } from "../src/routes/rankings";

test("one build is shared per query, and simultaneous requests wait on the same one", async () => {
  let builds = 0;
  let clock = 0;
  const get = cachedBaseline(async (q: { scoringFormat: string }) => { builds += 1; return { players: [q.scoringFormat], n: builds }; }, 1000, () => clock);
  const [a, b] = await Promise.all([get({ scoringFormat: "PPR" }), get({ scoringFormat: "PPR" })]);
  assert.equal(builds, 1);
  assert.equal(a, b);
  await get({ scoringFormat: "PPR" });
  assert.equal(builds, 1);
  await get({ scoringFormat: "STANDARD" });
  assert.equal(builds, 2);
  clock = 1001;
  assert.equal((await get({ scoringFormat: "PPR" })).n, 3);
});

test("an empty board is re-checked after 5 seconds, and a failed build is not cached", async () => {
  let builds = 0;
  let clock = 0;
  let fail = false;
  const get = cachedBaseline(async () => { builds += 1; if (fail) throw new Error("db down"); return { players: [] as string[] }; }, 60_000, () => clock);
  await get({});
  clock = 4_000; await get({});
  assert.equal(builds, 1);
  clock = 5_001; await get({});
  assert.equal(builds, 2);
  fail = true; clock = 20_000;
  await assert.rejects(() => get({}));
  fail = false;
  await get({});
  assert.equal(builds, 4);
});
