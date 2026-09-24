import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import { RankingSetsService } from "../src/lib/rankingSets";
import { createRankingSetsRouter } from "../src/routes/rankingSets";

test("ranking API backend failures are explicit 503 without internal detail leaks", async () => {
  const service = new RankingSetsService();
  service.list = async () => { throw new Error("sensitive database connection detail"); };
  const app = express();
  app.use(createRankingSetsRouter({ service, getAuthenticatedUserId: () => "verified-user", requireCustomRankings: (_req, _res, next) => next() }));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Ranking sets unavailable" });
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});