import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const constants = read("../../lib/access/src/constants.ts");
const app = read("src/App.tsx");
const auth = read("src/pages/Auth.tsx");
const account = read("src/pages/Account.tsx");
const legacy = read("../draft-assistant/src/App.tsx");
const billing = read("../api-server/src/routes/billing.ts");
const bestBall = read("../draft-assistant/src/App.tsx");
const predictor = read("../record-predictor/src/App.tsx");
const redraft = read("../redraft/src/providers/AppProviders.tsx");
const vegas = read("../vegas-value/src/main.tsx");

test("shared auth URLs are global", () => {
  assert.match(constants, /account:\s*"\/account"/);
  assert.match(constants, /signIn:\s*"\/sign-in"/);
  assert.match(constants, /signUp:\s*"\/sign-up"/);
});

test("main-menu owns global account and wildcard auth routes", () => {
  assert.match(app, /<Route path="\/sign-in\/\*\?" component=\{SignInPage\}/);
  assert.match(app, /<Route path="\/sign-up\/\*\?" component=\{SignUpPage\}/);
  assert.match(app, /<Route path="\/account" component=\{Account\}/);
  assert.match(auth, /routing="path"/);
  assert.match(auth, /fallbackRedirectUrl="\/"/);
});

test("account uses cookie auth and server-authorized admin access", () => {
  assert.doesNotMatch(account, /getToken|Authorization\s*:/);
  assert.doesNotMatch(account, /VITE_ADMIN_EMAIL|primaryEmailAddress.*emailAddress.*toLowerCase/);
  assert.match(account, /fetch\("\/api\/admin\/access"/);
  assert.match(account, /isAdmin === true/);
});

test("admin navigation is exactly the three global admin destinations", () => {
  for (const label of ["Email", "Analytics", "Feedback"]) assert.match(account, new RegExp(`>${label}<`));
  assert.match(account, /href="\/admin\/email"/);
  assert.match(account, /href="\/admin\/analytics"/);
  assert.match(account, /href="\/admin\/feedback"/);
});

test("Best Ball legacy auth and account routes redirect globally", () => {
  assert.match(legacy, /LegacyGlobalRedirect to="\/account"/);
  assert.match(legacy, /LegacyGlobalRedirect to="\/sign-in"/);
  assert.match(legacy, /LegacyGlobalRedirect to="\/sign-up"/);
});

test("product Clerk transitions use document navigation globally and wouter locally", () => {
  for (const [name, source] of [["Best Ball", bestBall], ["Record Predictor", predictor], ["Redraft", redraft]]) {
    assert.match(source, /function clerkNavigate/ , `${name} should define a Clerk navigation boundary`);
    assert.match(source, /resolveClerkNavigation\(to, window\.location\.origin, basePath\)/, `${name} should use the shared resolver`);
    assert.match(source, /window\.location\.(assign|replace)\(target\.destination\)/, `${name} global paths need document navigation`);
    assert.match(source, /setLocation\(target\.destination, \{ replace \}\)/, `${name} local paths should remain wouter-routed`);
  }
  assert.match(bestBall, /signInUrl="\/sign-in"/);
  assert.match(bestBall, /signUpUrl="\/sign-up"/);
  assert.doesNotMatch(bestBall, /signInUrl=\{`\$\{basePath\}\/sign-in/);
  assert.match(vegas, /signInUrl="\/sign-in"/);
  assert.match(vegas, /signUpUrl="\/sign-up"/);
});

test("billing defaults return to the global account", () => {
  assert.match(billing, /sanitizeReturnPath\(returnPath, "\/account"\)/);
  assert.match(billing, /sanitizeReturnPath\(req\.body\?\.returnPath, "\/account"\)/);
});