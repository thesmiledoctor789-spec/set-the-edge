import assert from "node:assert/strict";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const APP_URL = (process.env.PROFILE_SYNC_E2E_URL ?? "http://localhost:80/redraft")
  .replace(/\/$/, "");
const PROFILE_URL = `${APP_URL}/profile`;
const PROFILE_API_PATH = "/api/user/draft-profile";
const GUEST_LIBRARY_KEY = "draftiqu.draftProfiles.v2";
const HAS_REQUIRED_ENV =
  Boolean(process.env.CLERK_SECRET_KEY) && Boolean(process.env.DATABASE_URL);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function executable(pathname) {
  try {
    accessSync(pathname, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function chromiumExecutable() {
  const configured = process.env.CHROMIUM_PATH;
  if (configured && executable(configured)) return configured;

  const store = "/nix/store";
  if (!existsSync(store)) {
    throw new Error("Set CHROMIUM_PATH to an executable Chromium binary");
  }

  const entries = readdirSync(store);
  const candidates = [];
  for (const entry of entries) {
    if (entry.includes("playwright-chromium-headless-shell")) {
      candidates.push(
        path.join(store, entry, "chrome-linux", "headless_shell"),
      );
    }
    if (
      entry.includes("ungoogled-chromium-") &&
      !entry.includes("-unwrapped-") &&
      !entry.endsWith("-sandbox")
    ) {
      candidates.push(path.join(store, entry, "bin", "chromium"));
    }
  }
  const found = candidates.reverse().find(executable);
  if (!found) {
    throw new Error("Set CHROMIUM_PATH to an executable Chromium binary");
  }
  return found;
}

async function clerkRequest(pathname, init = {}) {
  const response = await fetch(`https://api.clerk.com/v1${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const raw = await response.text();
  const body = raw ? JSON.parse(raw) : null;
  if (!response.ok) {
    throw new Error(
      `Clerk request ${init.method ?? "GET"} ${pathname} failed (${response.status}): ${raw}`,
    );
  }
  return body;
}

async function createClerkUser(label) {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const emailLabel = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const body = await clerkRequest("/users", {
    method: "POST",
    body: JSON.stringify({
      email_address: [
        `draft-profile-${emailLabel}-${unique}+clerk_test@example.com`,
      ],
      first_name: "Draft Profile",
      last_name: label,
      password: `DraftProfile!${unique}Aa1`,
    }),
  });
  return body.id;
}

async function createSignInTicket(userId) {
  const body = await clerkRequest("/sign_in_tokens", {
    method: "POST",
    body: JSON.stringify({
      user_id: userId,
      expires_in_seconds: 600,
    }),
  });
  return body.token;
}

async function deleteClerkUser(userId) {
  if (!userId) return;
  await clerkRequest(`/users/${userId}`, { method: "DELETE" });
}

async function deleteProfileRows(userIds) {
  if (!userIds.length || !process.env.DATABASE_URL) return;
  const apiRequire = createRequire(
    path.join(__dirname, "..", "..", "api-server", "package.json"),
  );
  const { Pool } = apiRequire("pg");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await pool.query(
      "DELETE FROM user_draft_profiles WHERE clerk_user_id = ANY($1::text[])",
      [userIds],
    );
  } finally {
    await pool.end();
  }
}

async function signInWithTicket(page, ticket, expectedUserId) {
  await page.goto(PROFILE_URL, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(window.Clerk?.loaded), null, {
    timeout: 30_000,
  });
  await page.evaluate(async (singleUseTicket) => {
    const signIn = await window.Clerk.client.signIn.create({
      strategy: "ticket",
      ticket: singleUseTicket,
    });
    if (!signIn.createdSessionId) {
      throw new Error("Clerk ticket did not create a session");
    }
    await window.Clerk.setActive({ session: signIn.createdSessionId });
  }, ticket);
  await page.waitForFunction(
    (userId) => window.Clerk?.user?.id === userId,
    expectedUserId,
    { timeout: 30_000 },
  );
}

async function waitForSyncState(page, text) {
  const status = page.getByTestId("profile-sync-status");
  await status.waitFor({ state: "visible" });
  await status.getByText(text, { exact: false }).waitFor({
    state: "visible",
    timeout: 30_000,
  });
}

function waitForProfileResponse(page, method, status) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === PROFILE_API_PATH &&
      response.request().method() === method &&
      response.status() === status,
    { timeout: 30_000 },
  );
}

async function focusAndRefresh(page) {
  const response = waitForProfileResponse(page, "GET", 200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await response;
}

async function serverProfileDocument(page) {
  return page.evaluate(async () => {
    const token = await window.Clerk.session.getToken();
    const response = await fetch("/api/user/draft-profile", {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "include",
    });
    if (!response.ok) {
      throw new Error(`Profile read failed (${response.status})`);
    }
    return response.json();
  });
}

function guestLibrary() {
  const updatedAt = new Date(Date.now() - 10_000).toISOString();
  return {
    version: 2,
    byLeague: {
      default: {
        version: 2,
        updatedAt,
        preferenceStrength: "balanced",
        players: {
          "guest-only-player": { favorite: true },
        },
        rankings: [],
      },
    },
    saved: {},
    deletedByLeague: {},
    deletedSaved: {},
  };
}

test(
  "same Clerk account syncs Draft Profile changes across two browser contexts",
  { skip: !HAS_REQUIRED_ENV && "CLERK_SECRET_KEY and DATABASE_URL are required" },
  async () => {
    const appResponse = await fetch(PROFILE_URL);
    assert.equal(
      appResponse.status,
      200,
      `Expected the Redraft workflow at ${PROFILE_URL}`,
    );

    const userIds = [];
    let browser;
    let primaryError;
    try {
      const accountA = await createClerkUser("Account A");
      userIds.push(accountA);
      const accountB = await createClerkUser("Account B");
      userIds.push(accountB);

      browser = await chromium.launch({
        executablePath: chromiumExecutable(),
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });

      const contextA1 = await browser.newContext();
      const contextA2 = await browser.newContext();
      const pageA1 = await contextA1.newPage();
      const pageA2 = await contextA2.newPage();

      await pageA1.goto(PROFILE_URL, { waitUntil: "domcontentloaded" });
      await pageA1.evaluate(
        ({ key, value }) => localStorage.setItem(key, value),
        { key: GUEST_LIBRARY_KEY, value: JSON.stringify(guestLibrary()) },
      );
      await pageA1.reload({ waitUntil: "domcontentloaded" });

      let failFirstMigrationSave = true;
      await contextA1.route(`**${PROFILE_API_PATH}`, async (route) => {
        if (
          failFirstMigrationSave &&
          route.request().method() === "PUT"
        ) {
          failFirstMigrationSave = false;
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "intentional migration failure" }),
          });
          return;
        }
        await route.continue();
      });

      const ticketA1 = await createSignInTicket(accountA);
      await signInWithTicket(pageA1, ticketA1, accountA);
      await waitForSyncState(pageA1, "account sync will retry");
      assert.notEqual(
        await pageA1.evaluate((key) => localStorage.getItem(key), GUEST_LIBRARY_KEY),
        null,
        "guest storage must survive a failed migration PUT",
      );

      const migrationSave = waitForProfileResponse(pageA1, "PUT", 200);
      await focusAndRefresh(pageA1);
      await migrationSave;
      await waitForSyncState(pageA1, "Saved to account");
      await pageA1.waitForFunction(
        (key) => localStorage.getItem(key) === null,
        GUEST_LIBRARY_KEY,
        { timeout: 30_000 },
      );
      assert.equal(
        await pageA1.evaluate((key) => localStorage.getItem(key), GUEST_LIBRARY_KEY),
        null,
        "guest storage clears only after the server confirms the save",
      );

      const ticketA2 = await createSignInTicket(accountA);
      await signInWithTicket(pageA2, ticketA2, accountA);
      await waitForSyncState(pageA2, "Saved to account");
      assert.deepEqual(
        await Promise.all([
          pageA1.evaluate(() => window.Clerk.user.id),
          pageA2.evaluate(() => window.Clerk.user.id),
        ]),
        [accountA, accountA],
      );

      const firstRow = pageA1.locator('[data-testid^="profile-row-"]').first();
      const rowTestId = await firstRow.getAttribute("data-testid");
      assert.ok(rowTestId);
      const playerId = rowTestId.replace("profile-row-", "");
      const favoriteA1 = pageA1.getByTestId(`profile-favorite-${playerId}`);
      const favoriteA2 = pageA2.getByTestId(`profile-favorite-${playerId}`);

      const editSave = waitForProfileResponse(pageA1, "PUT", 200);
      await favoriteA1.click();
      await editSave;
      await waitForSyncState(pageA1, "Saved to account");

      await focusAndRefresh(pageA2);
      await favoriteA2.locator("svg.fill-primary").waitFor({
        state: "visible",
        timeout: 30_000,
      });

      const templateName = `Two browser template ${Date.now()}`;
      pageA1.once("dialog", (dialog) => dialog.accept(templateName));
      const templateSave = waitForProfileResponse(pageA1, "PUT", 200);
      await pageA1.getByTestId("profile-save-template").click();
      await templateSave;
      await focusAndRefresh(pageA2);
      await pageA2.getByTestId("profile-manage-templates").waitFor({
        state: "visible",
        timeout: 30_000,
      });

      const beforeDelete = await serverProfileDocument(pageA1);
      const templateEntry = Object.entries(beforeDelete.library.saved).find(
        ([, template]) => template.name === templateName,
      );
      assert.ok(templateEntry, "the shared template must exist before deletion");
      const [templateId] = templateEntry;

      let deleteDialogs = 0;
      const acceptDeleteDialogs = (dialog) => {
        deleteDialogs += 1;
        return dialog.accept(deleteDialogs === 1 ? "1" : undefined);
      };
      pageA1.on("dialog", acceptDeleteDialogs);
      const deleteSave = waitForProfileResponse(pageA1, "PUT", 200);
      await pageA1.getByTestId("profile-manage-templates").click();
      await deleteSave;
      pageA1.off("dialog", acceptDeleteDialogs);
      assert.equal(deleteDialogs, 2);

      // Context A2 still has the deleted template in its account-local cache.
      // Its focus refresh must accept A1's newer tombstone rather than PUT the
      // stale value back to the server.
      await focusAndRefresh(pageA2);
      await pageA2.waitForFunction(
        () => !document.querySelector('[data-testid="profile-manage-templates"]'),
        null,
        { timeout: 30_000 },
      );
      const afterDelete = await serverProfileDocument(pageA2);
      assert.equal(afterDelete.library.saved[templateId], undefined);
      assert.ok(afterDelete.library.deletedSaved[templateId]);

      // Reuse A1's browser storage with another Clerk account. Account A's
      // cache remains on disk, but the confirmed guest migration key is gone,
      // so Account B must not see Account A's favorite or template.
      await pageA1.evaluate(() => window.Clerk.signOut());
      await pageA1.waitForFunction(() => !window.Clerk?.user);
      const ticketB = await createSignInTicket(accountB);
      await signInWithTicket(pageA1, ticketB, accountB);
      await waitForSyncState(pageA1, "Saved to account");
      assert.equal(
        await pageA1.evaluate((key) => localStorage.getItem(key), GUEST_LIBRARY_KEY),
        null,
      );
      assert.equal(
        await favoriteA1.locator("svg.fill-primary").count(),
        0,
        "a different account must not see Account A's cached favorite",
      );
      assert.equal(
        await pageA1.getByTestId("profile-manage-templates").count(),
        0,
        "a different account must not see Account A's cached templates",
      );

      await contextA1.close();
      await contextA2.close();
    } catch (error) {
      primaryError = error;
    } finally {
      const cleanupResults = await Promise.allSettled([
        browser?.close(),
        deleteProfileRows(userIds),
        ...userIds.map(deleteClerkUser),
      ]);
      const cleanupErrors = cleanupResults.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      if (cleanupErrors.length > 0) {
        primaryError = primaryError
          ? new AggregateError(
              [primaryError, ...cleanupErrors],
              "Profile sync test and cleanup both failed",
            )
          : new AggregateError(cleanupErrors, "Profile sync test cleanup failed");
      }
    }
    if (primaryError) throw primaryError;
  },
);