import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { AdminEmail } from "../src/pages/AdminEmail";

vi.mock("@clerk/react", () => ({
  useAuth: () => ({
    isSignedIn: true,
    isLoaded: true,
    getToken: async () => "synthetic-test-token",
  }),
}));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => url.includes("/campaigns")
      ? {
          campaigns: ["beta", "premium", "free", "founders", "all"].map((audience, i) => ({
            id: i + 1,
            subject: `History case ${i + 1}`,
            audience,
            status: "sent",
            sent_count: 1,
            recipient_count: 1,
            created_at: "2026-01-01T00:00:00Z",
            sent_at: "2026-01-01T00:00:00Z",
          })),
        }
      : { users: [] },
  })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("uses friendly audience labels in legacy campaign history, including Launch cohort", async () => {
  render(<AdminEmail />);
  await screen.findByText("History case 1");
  const expected = ["Launch cohort", "Premium", "Free", "Founders", "All users"];
  for (const [i, label] of expected.entries()) {
    const row = screen.getByText(`History case ${i + 1}`).closest("tr")!;
    expect(within(row).getByText(label)).toBeTruthy();
  }
  expect(screen.queryByText(/^beta$/i)).toBeNull();
  // The backward-compatible stored/audience value is unchanged.
  expect(screen.getByRole("option", { name: "Launch cohort" }).getAttribute("value")).toBe("beta");
});