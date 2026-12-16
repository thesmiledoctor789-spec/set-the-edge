import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const artifactRoot = resolve(import.meta.dirname, "..");
const main = readFileSync(resolve(artifactRoot, "src/main.tsx"), "utf8");
const html = readFileSync(resolve(artifactRoot, "index.html"), "utf8");
const adminAnalytics = readFileSync(
  resolve(artifactRoot, "../main-menu/src/pages/AdminAnalytics.tsx"),
  "utf8",
);
const adminFeedback = readFileSync(
  resolve(artifactRoot, "../main-menu/src/pages/AdminFeedback.tsx"),
  "utf8",
);

describe("retired route shell", () => {
  it("does not mount application, provider, auth, or analytics code", () => {
    expect(main).not.toMatch(/createRoot|<App|Provider|initAnalytics|trackPageView|useEntitlements/);
  });

  it("renders an accessible neutral unavailable state without the retired product name", () => {
    expect(html).toContain("<main>");
    expect(html).toContain("<h1>Page unavailable</h1>");
    expect(html).toContain('<a href="/">Return to Set the Edge home</a>');
    expect(html).toContain('content="noindex, nofollow"');
    expect(html).not.toMatch(/rel="manifest"/);
    expect(html).not.toMatch(/maximum-scale/);
    expect(html).not.toMatch(/Vegas Value/i);
  });

  it("filters retired dynamic rows before admin UI and counts render", () => {
    expect(adminAnalytics).toMatch(/visibleTools\.map/);
    expect(adminAnalytics).toMatch(/visibleSources\.map/);
    expect(adminAnalytics).toMatch(/startsWith\("vegasvalue"\)/);
    expect(adminFeedback).toMatch(/visibleItems\.filter/);
    expect(adminFeedback).toMatch(/Showing \{filtered\.length\} of \{visibleItems\.length\}/);
  });
});