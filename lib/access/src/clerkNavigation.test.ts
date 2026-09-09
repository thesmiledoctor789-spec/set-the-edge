import { describe, expect, it } from "vitest";
import { resolveClerkNavigation } from "./clerkNavigation";

const origin = "https://draftiqu.example";

describe("resolveClerkNavigation", () => {
  it("normalizes a relative global URL and preserves query and hash", () => {
    expect(resolveClerkNavigation("/sign-in?redirect_url=%2Fbest-ball#factor-one", origin, "/best-ball")).toEqual({
      kind: "global",
      destination: "/sign-in?redirect_url=%2Fbest-ball#factor-one",
    });
  });

  it("normalizes an absolute base-prefixed global URL", () => {
    expect(resolveClerkNavigation(`${origin}/record-predictor/sign-up/sso-callback?x=1#done`, origin, "/record-predictor")).toEqual({
      kind: "global",
      destination: "/sign-up/sso-callback?x=1#done",
    });
  });

  it("normalizes a base-prefixed account URL with query", () => {
    expect(resolveClerkNavigation("/redraft/account?billing=success", origin, "/redraft/")).toEqual({
      kind: "global",
      destination: "/account?billing=success",
    });
  });

  it("preserves local product query and hash after stripping the base", () => {
    expect(resolveClerkNavigation("/best-ball/historical?year=2025#team", origin, "/best-ball")).toEqual({
      kind: "local",
      destination: "/historical?year=2025#team",
    });
  });

  it("does not treat path prefixes as global routes or artifact bases", () => {
    expect(resolveClerkNavigation("/best-balloon/sign-in", origin, "/best-ball")).toEqual({
      kind: "local",
      destination: "/best-balloon/sign-in",
    });
    expect(resolveClerkNavigation("/sign-incredible", origin, "/best-ball")).toEqual({
      kind: "local",
      destination: "/sign-incredible",
    });
  });
});