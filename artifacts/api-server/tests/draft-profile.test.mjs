// Integration tests for the authenticated Draft Profile sync route
// (/api/user/draft-profile). Run with:
//   pnpm --filter @workspace/api-server exec node --test tests/draft-profile.test.mjs
//
// The route is real TS that imports @clerk/express + pg. We bundle it on the
// fly with esbuild, stubbing ONLY @clerk/express so `getAuth` resolves the
// user id from a test header (`x-test-user`). Everything else — pg, the SQL,
// the concurrency logic — runs unchanged against the real DATABASE_URL. The
// suite self-skips when DATABASE_URL is absent.

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HAS_DB = Boolean(process.env.DATABASE_URL);

// A tiny in-memory shim for @clerk/express so the route's requireAuth reads
// the user id from the `x-test-user` request header instead of a real session.
function writeClerkStub() {
  const dir = mkdtempSync(path.join(__dirname, ".clerk-stub-"));
  const file = path.join(dir, "clerk-express.mjs");
  writeFileSync(
    file,
    `export function getAuth(req) {
       const uid = req.headers['x-test-user'];
       return uid ? { userId: uid } : {};
     }`,
  );
  return { dir, file };
}

async function loadRouter(clerkStubFile, outDir) {
  const outfile = path.join(outDir, "userDraftProfile.mjs");
  await build({
    entryPoints: [
      path.join(__dirname, "..", "src", "routes", "userDraftProfile.ts"),
    ],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    // Keep pg + express external so they resolve from the project node_modules
    // (the outfile lives inside the tests dir); alias clerk to the stub.
    packages: "external",
    alias: { "@clerk/express": clerkStubFile },
  });
  const mod = await import(outfile);
  return mod.default;
}

async function makeServer(router) {
  const { default: express } = await import("express");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.log = { error() {}, info() {}, warn() {} };
    next();
  });
  app.use(router);
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server));
  });
}

function request(server, method, headers, body) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: "/user/draft-profile",
        headers: {
          "content-type": "application/json",
          ...(data ? { "content-length": Buffer.byteLength(data) } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body: raw ? JSON.parse(raw) : null,
          }),
        );
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

test("authenticated Draft Profile sync", async (t) => {
  if (!HAS_DB) {
    t.skip("DATABASE_URL not set");
    return;
  }

  // Unique user ids per run so the suite is isolated + idempotent against a
  // shared DB; cleaned up at the end.
  const RUN = `test-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const userA = `${RUN}-a`;
  const userB = `${RUN}-b`;

  const { dir: stubDir, file: stubFile } = writeClerkStub();
  const outDir = mkdtempSync(path.join(__dirname, ".draft-profile-"));
  const router = await loadRouter(stubFile, outDir);
  const server = await makeServer(router);

  try {
    await t.test("GET/PUT require Clerk auth (401 without a user)", async () => {
      const g = await request(server, "GET", {}, undefined);
      assert.equal(g.status, 401);
      const p = await request(server, "PUT", {}, { library: {}, revision: 0 });
      assert.equal(p.status, 401);
    });

    await t.test("first GET for an absent user returns empty contract", async () => {
      const res = await request(
        server,
        "GET",
        { "x-test-user": userA },
        undefined,
      );
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, {
        library: null,
        revision: 0,
        updatedAt: null,
      });
    });

    await t.test("first PUT at revision 0 inserts and returns revision 1", async () => {
      const res = await request(
        server,
        "PUT",
        { "x-test-user": userA },
        { library: { profiles: [{ id: "p1" }] }, revision: 0 },
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.revision, 1);
      assert.deepEqual(res.body.library, { profiles: [{ id: "p1" }] });
      assert.ok(res.body.updatedAt);

      const get = await request(
        server,
        "GET",
        { "x-test-user": userA },
        undefined,
      );
      assert.equal(get.body.revision, 1);
      assert.deepEqual(get.body.library, { profiles: [{ id: "p1" }] });
    });

    await t.test("PUT at expected revision updates atomically + increments", async () => {
      const res = await request(
        server,
        "PUT",
        { "x-test-user": userA },
        { library: { profiles: [{ id: "p1" }, { id: "p2" }] }, revision: 1 },
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.revision, 2);
      assert.equal(res.body.library.profiles.length, 2);
    });

    await t.test("stale PUT returns 409 with current server state", async () => {
      // Server is at revision 2; client still thinks it's at 1.
      const res = await request(
        server,
        "PUT",
        { "x-test-user": userA },
        { library: { profiles: [] }, revision: 1 },
      );
      assert.equal(res.status, 409);
      assert.equal(res.body.revision, 2);
      assert.equal(res.body.library.profiles.length, 2);

      // A duplicate revision-0 insert when a row exists is also a conflict.
      const dup = await request(
        server,
        "PUT",
        { "x-test-user": userA },
        { library: { profiles: [] }, revision: 0 },
      );
      assert.equal(dup.status, 409);
      assert.equal(dup.body.revision, 2);
    });

    await t.test("users are isolated from one another", async () => {
      const bBefore = await request(
        server,
        "GET",
        { "x-test-user": userB },
        undefined,
      );
      assert.deepEqual(bBefore.body, {
        library: null,
        revision: 0,
        updatedAt: null,
      });

      await request(
        server,
        "PUT",
        { "x-test-user": userB },
        { library: { owner: "b" }, revision: 0 },
      );

      const a = await request(server, "GET", { "x-test-user": userA }, undefined);
      const b = await request(server, "GET", { "x-test-user": userB }, undefined);
      assert.equal(a.body.revision, 2);
      assert.deepEqual(b.body.library, { owner: "b" });
    });

    await t.test("bad body shapes are rejected with 400", async () => {
      const u = `${RUN}-v`;
      const notObject = await request(
        server,
        "PUT",
        { "x-test-user": u },
        { library: [1, 2, 3], revision: 0 },
      );
      assert.equal(notObject.status, 400);

      const badRev = await request(
        server,
        "PUT",
        { "x-test-user": u },
        { library: {}, revision: -1 },
      );
      assert.equal(badRev.status, 400);

      const floatRev = await request(
        server,
        "PUT",
        { "x-test-user": u },
        { library: {}, revision: 1.5 },
      );
      assert.equal(floatRev.status, 400);
    });
  } finally {
    const pg = await import("pg");
    const pool = new pg.default.Pool({
      connectionString: process.env.DATABASE_URL,
    });
    try {
      await pool.query(
        "DELETE FROM user_draft_profiles WHERE clerk_user_id LIKE $1",
        [`${RUN}-%`],
      );
    } finally {
      await pool.end();
    }
    await new Promise((resolve) => server.close(resolve));
    rmSync(stubDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});
