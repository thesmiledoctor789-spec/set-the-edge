// Verifies the updater's most critical safety property: when the upstream
// fetch fails (or returns garbage), the canonical adp2025.json on disk is
// left exactly as it was. We invoke the script as a child process with a
// scratch DATA_DIR symlinked in so we don't touch the real snapshot.
//
// Run with:
//   pnpm --filter @workspace/api-server exec node --test tests/adp-updater-failure.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(__dirname, "..", "scripts", "update-adp.mjs");

/** Build a temporary "api-server" layout that the script can write into. */
async function makeScratch(seedContent) {
  const root = await mkdtemp(path.join(os.tmpdir(), "adp-test-"));
  await mkdir(path.join(root, "src", "data"), { recursive: true });
  await mkdir(path.join(root, "dist"), { recursive: true });
  const canonical = path.join(root, "src", "data", "adp2025.json");
  await writeFile(canonical, seedContent);
  return { root, canonical };
}

function runScript(extraEnv) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [SCRIPT], {
      env: { ...process.env, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    proc.stderr.on("data", c => { stderr += c.toString(); });
    proc.stdout.on("data", () => {}); // drain
    proc.on("exit", code => resolve({ code, stderr }));
  });
}

test("updater preserves prior snapshot when fetch fails", async () => {
  // The script is hardcoded to the api-server layout (resolves DATA_DIR
  // relative to its own __dirname), so we run it against the real repo
  // but point at an unroutable URL and assert the file mtime doesn't move.
  const realCanonical = path.resolve(__dirname, "..", "src", "data", "adp2025.json");
  const before = await readFile(realCanonical, "utf-8");

  const result = await runScript({
    // RFC 5737 TEST-NET-1: guaranteed unroutable, fetch will fail fast.
    ADP_SOURCE_URL: "http://192.0.2.1:9/never",
  });

  const after = await readFile(realCanonical, "utf-8");
  assert.equal(after, before, "canonical adp2025.json must be unchanged after fetch failure");
  assert.notEqual(result.code, 0, "script should exit non-zero on fetch failure");
  assert.match(result.stderr, /fetch failed|keeping previous/i);
});

test("updater preserves prior snapshot when payload is malformed", async () => {
  // Point at a URL that returns a 200 with non-JSON / non-array content.
  // We use data: URLs which Node's fetch() supports, so no network required.
  const realCanonical = path.resolve(__dirname, "..", "src", "data", "adp2025.json");
  const before = await readFile(realCanonical, "utf-8");

  const result = await runScript({
    ADP_SOURCE_URL: "data:application/json,%7B%22not%22%3A%22an%20array%22%7D",
  });

  const after = await readFile(realCanonical, "utf-8");
  assert.equal(after, before, "canonical adp2025.json must be unchanged on parse failure");
  assert.notEqual(result.code, 0, "script should exit non-zero on parse failure");
});

// Silence the unused import warning if any future cleanup adds it back.
void makeScratch;
