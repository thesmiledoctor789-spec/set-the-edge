import { ReactNode, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useAuth, useUser } from "@clerk/react";
import { User } from "lucide-react";
import { BackgroundLeagueSync } from "./leagues/BackgroundLeagueSync";
import { BrandHeader, BrandIdentity, ProductNavigation } from "@workspace/brand";
import {
  FounderCountdown,
  FeedbackButton,
  trackReferralLanding,
  initAnalytics,
  trackPageView,
  identify,
  setAnalyticsAccountState,
  resolveAccountState,
  useEntitlements,
} from "@workspace/access";

export function Layout({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { userId } = useAuth();
  const { entitlements, isSignedIn: entIsSignedIn } = useEntitlements();

  // Initialize analytics once for this artifact (fires visitor_session_started).
  useEffect(() => {
    initAnalytics({ tool: "main-menu" });
    trackReferralLanding();
  }, []);

  // Tab title: the suite name, plus the tool name inside a tool.
  useEffect(() => {
    const tool = location.startsWith("/leagues") ? "League Hub" : location.startsWith("/rankings") ? "Rankings" : location.startsWith("/trade-calculator") ? "Trade Calculator" : null;
    document.title = tool ? `Set The Edge - ${tool}` : "Set The Edge";
  }, [location]);

  // Fire page_viewed on every route change.
  useEffect(() => {
    trackPageView(location);
  }, [location]);

  // Keep analytics account state in sync with entitlements.
  useEffect(() => {
    setAnalyticsAccountState(
      resolveAccountState({
        isSignedIn: entIsSignedIn,
        isFounder: entitlements?.isFounder,
        isPremium: entitlements?.isPremium,
      }),
    );
  }, [entIsSignedIn, entitlements?.isFounder, entitlements?.isPremium]);

  // Attribute events to the signed-in user once known.
  useEffect(() => {
    if (userId) identify(userId);
  }, [userId]);

  const { user, isSignedIn } = useUser();
  const initial = isSignedIn
    ? (user?.firstName?.[0] ?? user?.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase()
    : null;
  const headerVariant = location.startsWith("/account") ? "application" : "marketing";
  const activeProduct = location === "/" ? "home"
    : location.startsWith("/leagues") ? "league-iq"
    : location.startsWith("/rankings") ? "rankings"
    : location.startsWith("/trade-calculator") ? "trade-calculator"
    : "none";

  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <FounderCountdown variant="banner" />
      <BrandHeader variant={headerVariant}>
        <Link href="/" className="brand-identity" title="Set the Edge home">
          <BrandIdentity
            variant={headerVariant}
          />
        </Link>

        {/* overflow-visible: the product submenu is absolutely positioned and
            would otherwise be clipped by the scrollable nav row. */}
        <nav className="brand-nav gap-2 overflow-visible" aria-label="Global navigation">
          <ProductNavigation className="hidden md:flex" activeProduct={activeProduct} />

          {isSignedIn ? (
            <>
              <a href="/account" className="brand-nav__link gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/20 text-[11px] font-bold text-primary">
                  {initial}
                </span>
                <span className="hidden sm:inline">Account</span>
              </a>
            </>
          ) : (
            <div className="brand-nav gap-2">
              <a href="/sign-in" className="brand-nav__link">
                <User className="h-4 w-4" />
                <span>Sign in</span>
              </a>
              <a
                href="/sign-up"
                className="brand-nav__link bg-primary text-primary-foreground hover:bg-primary/90"
              >
                Sign up
              </a>
            </div>
          )}
        </nav>
      </BrandHeader>

      {/* Narrow widths give the product links their own scrollable row so the
          header identity and account controls stay usable. */}
      <div className="md:hidden border-b border-border/50 bg-background/90 backdrop-blur">
        <ProductNavigation
          className="w-full flex-wrap px-3 py-1.5"
          activeProduct={activeProduct}
        />
      </div>

      <BackgroundLeagueSync />
      <main className="flex-1 w-full flex flex-col">{children}</main>

      <FeedbackButton inlineOnMobile buttonClassName="block w-max ml-auto mr-4 mb-4 sm:bottom-4 sm:right-4 sm:m-0" />
      
      <footer className="border-t border-border/50 py-8 text-center text-sm text-muted-foreground">
        <div className="flex items-center justify-center gap-6">
          <Link href="/pricing" className="hover:text-foreground transition-colors">Pricing</Link>
          <Link href="/faq" className="hover:text-foreground transition-colors">FAQ</Link>
        </div>
        <div className="mt-4 opacity-50">
          © {new Date().getFullYear()} Set the Edge. All rights reserved.
        </div>
      </footer>
    </div>
  );
}