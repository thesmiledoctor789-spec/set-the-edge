export type ClerkNavigationTarget = {
  kind: "global" | "local";
  destination: string;
};

/**
 * Resolves a Clerk navigation target at an artifact boundary.
 * Product-base auth/account URLs are legacy aliases for the global pages.
 */
export function resolveClerkNavigation(
  to: string,
  currentOrigin: string,
  artifactBasePath: string,
): ClerkNavigationTarget {
  const resolved = new URL(to, currentOrigin);
  const base =
    artifactBasePath === "/" ? "" : `/${artifactBasePath.split("/").filter(Boolean).join("/")}`;
  const pathname =
    base && (resolved.pathname === base || resolved.pathname.startsWith(`${base}/`))
      ? resolved.pathname.slice(base.length) || "/"
      : resolved.pathname;
  const suffix = `${resolved.search}${resolved.hash}`;
  const global =
    pathname === "/account" ||
    pathname === "/sign-in" ||
    pathname.startsWith("/sign-in/") ||
    pathname === "/sign-up" ||
    pathname.startsWith("/sign-up/");

  return {
    kind: global ? "global" : "local",
    destination: `${pathname}${suffix}`,
  };
}