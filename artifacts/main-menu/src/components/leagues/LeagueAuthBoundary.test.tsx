import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { LeagueAuthBoundary } from "./LeagueAuthBoundary";

const auth = vi.hoisted(() => ({ isLoaded: true, userId: null as string | null }));
vi.mock("@clerk/react", () => ({ useAuth: () => auth }));
vi.mock("wouter", () => ({ useLocation: () => ["/leagues/example"] }));
afterEach(() => { cleanup(); auth.isLoaded = true; auth.userId = null; });

it("gates private pages and keeps the sign-in return route", () => {
  render(<LeagueAuthBoundary><p>Private league</p></LeagueAuthBoundary>);
  expect(screen.queryByText("Private league")).toBeNull();
  expect(screen.getByRole("link", { name: "Sign in to continue" }).getAttribute("href"))
    .toBe("/sign-in?redirect_url=%2Fleagues%2Fexample");
});

it("does not mount private children while Clerk loads", () => {
  auth.isLoaded = false;
  render(<LeagueAuthBoundary><p>Private league</p></LeagueAuthBoundary>);
  expect(screen.queryByText("Private league")).toBeNull();
  expect(screen.getByRole("status")).toBeTruthy();
});

it("resets child form state on an account switch", () => {
  function PrivateForm() {
    const [initialOwner] = useState(auth.userId);
    return <p>{initialOwner}</p>;
  }
  auth.userId = "first-account";
  const view = render(<LeagueAuthBoundary><PrivateForm /></LeagueAuthBoundary>);
  auth.userId = "second-account";
  view.rerender(<LeagueAuthBoundary><PrivateForm /></LeagueAuthBoundary>);
  expect(screen.queryByText("first-account")).toBeNull();
  expect(screen.getByText("second-account")).toBeTruthy();
});