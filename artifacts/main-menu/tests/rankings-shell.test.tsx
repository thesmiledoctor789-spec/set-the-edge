import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ isLoaded: true, userId: null as string | null }));
vi.mock("@clerk/react", () => ({ useAuth: () => auth }));
vi.mock("wouter", () => ({ useLocation: () => ["/rankings"] }));

import { Rankings } from "@/pages/Rankings";

afterEach(() => { cleanup(); auth.isLoaded = true; auth.userId = null; });

describe("Rankings foundation", () => {
  it("waits for authentication without revealing the workspace", () => {
    auth.isLoaded = false;
    render(<Rankings />);
    expect(screen.getByRole("status").textContent).toContain("Loading your account");
    expect(screen.queryByText("Your rankings workspace")).toBeNull();
  });

  it("requires sign-in and returns to Rankings", () => {
    render(<Rankings />);
    expect(screen.getByRole("heading", { name: "Sign in to Rankings" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in to continue" }).getAttribute("href"))
      .toBe("/sign-in?redirect_url=%2Frankings");
    expect(screen.queryByText("Your rankings workspace")).toBeNull();
  });

  it("shows the shell only while signed in, without fabricated player data", () => {
    auth.userId = "user-a";
    const { rerender } = render(<Rankings />);
    expect(screen.getByRole("heading", { name: "Rankings", exact: true })).toBeTruthy();
    expect(screen.getByText(/No rankings or market values are loaded/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    auth.userId = null;
    rerender(<Rankings />);
    expect(screen.queryByText("Your rankings workspace")).toBeNull();
  });
});