import assert from "node:assert/strict";
import { once } from "node:events";
import {
  copyFile,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { build } from "esbuild";
import esbuildPluginPino from "esbuild-plugin-pino";

const artifactDir = path.resolve(import.meta.dirname, "..");
(globalThis as typeof globalThis & { require: NodeRequire }).require =
  createRequire(import.meta.url);

async function unusedLocalPort(): Promise<number> {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const port = address.port;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function get(port: number, pathname: string) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const request = http.get(
      { host: "127.0.0.1", port, path: pathname },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode ?? 0, body }),
        );
      },
    );
    request.on("error", reject);
  });
}

test("production entry boots in isolation without public DDL", async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "api-production-startup-"));
  t.after(() => rm(tempDir, { recursive: true, force: true }));

  const stubs = path.join(tempDir, "stubs");
  await writeFile(
    stubs,
    String.raw`
export function startAdpScheduler() { console.log("HARNESS_SCHEDULER adp"); }
export function startWinOddsScheduler() { console.log("HARNESS_SCHEDULER win-odds"); }
export function startPlayerPropsScheduler() { console.log("HARNESS_SCHEDULER player-props"); }
export function clerkMiddleware() {
  return (request, _response, next) => {
    request.auth = { userId: null, sessionClaims: null };
    next();
  };
}
export function getAuth(request) {
  return request.auth ?? { userId: null, sessionClaims: null };
}
export const clerkClient = {
  users: {
    async getUser() {
      throw new Error("isolated startup must not request a Clerk user");
    }
  }
};
export async function getStripeKeyMode() { return "test"; }
export async function getStripeSync() {
  return {
    async findOrCreateManagedWebhook() { return { url: "isolated://webhook" }; },
    async syncBackfill() {}
  };
}
export async function getUncachableStripeClient() {
  throw new Error("isolated startup must not create a Stripe client");
}
export async function runMigrations() {
  console.log("HARNESS_STRIPE_MIGRATIONS");
}
class Client {
  async query(sql) {
    const text = String(sql);
    console.log("HARNESS_DB_QUERY " + JSON.stringify(text));
    if (text.includes("SELECT value FROM app_meta")) return { rows: [] };
    if (text.includes("FROM stripe.prices")) {
      return { rows: [{ total: 0, matching: 0 }] };
    }
    return { rows: [] };
  }
  release() {}
}
export class Pool {
  async connect() { return new Client(); }
  async query(sql) { return new Client().query(sql); }
  async end() {}
}
export default { Pool };
`,
  );

  await build({
    entryPoints: { index: path.join(artifactDir, "src/index.ts") },
    outdir: path.join(tempDir, "dist"),
    platform: "node",
    bundle: true,
    format: "esm",
    logLevel: "silent",
    sourcemap: "linked",
    outExtension: { ".js": ".mjs" },
    loader: { ".json": "json" },
    banner: {
      js: `import { createRequire as __bannerCrReq } from 'node:module';
import __bannerPath from 'node:path';
import __bannerUrl from 'node:url';
globalThis.require = __bannerCrReq(import.meta.url);
globalThis.__filename = __bannerUrl.fileURLToPath(import.meta.url);
globalThis.__dirname = __bannerPath.dirname(globalThis.__filename);
globalThis.fetch = async () => { throw new Error("isolated startup attempted network access"); };`,
    },
    plugins: [
      {
        name: "isolated-production-dependencies",
        setup(esbuild) {
          esbuild.onResolve({ filter: /.*/ }, (args) => {
            if (
              args.path.endsWith("/stripeClient") ||
              args.path === "./lib/adpScheduler" ||
              args.path === "./lib/winOdds/scheduler" ||
              args.path === "./lib/playerProps/scheduler" ||
              args.path === "stripe-replit-sync" ||
              args.path === "pg" ||
              args.path === "@clerk/express"
            ) {
              return { path: stubs };
            }
            return undefined;
          });
        },
      },
      esbuildPluginPino({ transports: ["pino-pretty"] }),
    ],
  });
  for (const [sourceDir, name] of [
    ["src/lib", "bbmAdvanceData.json"],
    ["src/lib", "bbmRealData.json"],
    ["src/lib", "bbmData_BBM2.json"],
    ["src/lib", "bbmData_BBM3.json"],
    ["src/lib", "bbmData_BBM4.json"],
    ["src/lib", "bbmData_BBM5.json"],
    ["src/lib", "bbmFilterData_BBM2.json"],
    ["src/lib", "bbmFilterData_BBM3.json"],
    ["src/lib", "bbmFilterData_BBM4.json"],
    ["src/lib", "bbmFilterData_BBM5.json"],
    ["src/data", "adp2025.json"],
    ["src/data", "players2025.json"],
  ] as const) {
    await copyFile(
      path.join(artifactDir, sourceDir, name),
      path.join(tempDir, "dist", name),
    );
  }

  const port = await unusedLocalPort();
  const bundlePath = path.join(tempDir, "dist/index.mjs");
  const child = spawn(process.execPath, [bundlePath], {
    env: {
      NODE_ENV: "production",
      PORT: String(port),
      DATABASE_URL: "postgres://isolated.invalid/never-connected",
      REPLIT_DOMAINS: "isolated.invalid",
      PATH: process.env.PATH ?? "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => {
    if (!child.killed) child.kill("SIGTERM");
  });

  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));

  let health: Awaited<ReturnType<typeof get>> | undefined;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `startup exited ${child.exitCode}\nstdout: ${stdout}\nstderr: ${stderr}`,
      );
    }
    try {
      health = await get(port, "/api/healthz");
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  assert(
    health,
    `real Express startup timed out\nstdout: ${stdout}\nstderr: ${stderr}`,
  );

  assert.deepEqual(health, {
    status: 200,
    body: '{"status":"ok"}',
  });
  assert.equal((await get(port, "/api/leagues")).status, 401);

  const dbQueries = stdout
    .split("\n")
    .filter((line) => line.startsWith("HARNESS_DB_QUERY "))
    .map((line) => JSON.parse(line.slice("HARNESS_DB_QUERY ".length)) as string);
  assert(dbQueries.length > 0, "the mocked DB boundary should be exercised");
  assert.equal(
    dbQueries.some((sql) =>
      /\b(?:CREATE|DROP|TRUNCATE)\b|ALTER\s+TABLE/i.test(sql),
    ),
    false,
    `production startup issued public DDL: ${dbQueries.join("\n")}`,
  );
  assert.match(stdout, /HARNESS_STRIPE_MIGRATIONS/);
  assert.match(stdout, /HARNESS_SCHEDULER adp/);
  assert.match(stdout, /HARNESS_SCHEDULER win-odds/);
  assert.match(stdout, /HARNESS_SCHEDULER player-props/);

  child.kill("SIGTERM");
  await once(child, "exit");

  const bundledSource = await readFile(bundlePath, "utf8");
  assert.match(bundledSource, /NODE_ENV === "production"\) return/);
});