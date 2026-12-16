import { useCallback, useState } from "react";
import { useAuth } from "@clerk/react";
import { Link } from "wouter";
import { Check, Loader2, Sparkles, AlertCircle } from "lucide-react";
import { useEntitlements, PremiumBadge, FounderBadge, PRICING, URLS, CUSTOM_RANKINGS_BENEFITS } from "@workspace/access";
import { track } from "@workspace/access";
import { hasNonTerminalSubscription, useBillingReturn } from "../hooks/useBillingReturn";

const FREE_FEATURES = [
  "Unlimited leagues",
  "League Overview, Matchups and Rosters",
  "Basic Power Rankings",
  "Trades and Waivers history",
  "Set the Edge Market Rankings (Stats Guy market)",
  "Redraft and Best Ball draft assistants",
  "Season Record Predictor",
];

/** Premium capabilities that are live today. */
const PREMIUM_LIVE_FEATURES = [...CUSTOM_RANKINGS_BENEFITS];

/** Planned Premium capabilities. Shown separately so nobody pays for them by mistake. */
const PREMIUM_ROADMAP = [
  "Advanced Power Rankings analytics",
  "Historical analytics",
  "Advanced trade analysis",
  "Advanced waiver analysis",
  "League exports and shareable graphics",
  "Expanded league analytics",
];

export function Premium() {
  const { entitlements, isLoading: isLoadingEntitlements, isError, refetch } = useEntitlements();
  const { getToken, isSignedIn, isLoaded: isAuthLoaded, userId } = useAuth();
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">(() => {
    const interval = new URLSearchParams(window.location.search).get("interval");
    return interval === "monthly" ? "monthly" : "annual";
  });
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [portalBusy, setPortalBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const isFounder = entitlements?.isFounder === true;
  const isPremium = entitlements?.isPremium === true;
  const isVerifiedFree = !!entitlements && !isFounder && !isPremium;
  const hasSubscription = hasNonTerminalSubscription(entitlements?.subscriptionStatus);
  const { pendingBilling, pollTimeout, checkoutCanceled, refreshStatus } = useBillingReturn({
    identityKey: userId,
    isSignedIn: !!isSignedIn,
    hasPremiumAccess: isPremium || isFounder,
    refetch,
  });
  const displayedCycle = hasSubscription && entitlements?.subscriptionInterval
    ? entitlements.subscriptionInterval
    : billingCycle;

  const handleUpgrade = async () => {
    setCheckoutError(null);
    if (!isSignedIn) {
      window.location.href = `${URLS.signUp}?redirect_url=${encodeURIComponent(window.location.origin + "/premium?interval=" + billingCycle)}`;
      return;
    }

    if (isFounder || isPremium) {
      window.location.href = "/account";
      return;
    }
    if (
      isCheckingOut ||
      portalBusy ||
      pendingBilling ||
      pollTimeout ||
      isLoadingEntitlements ||
      isError ||
      !entitlements ||
      hasSubscription
    ) {
      return;
    }

    try {
      setIsCheckingOut(true);
      track("upgrade_clicked", { source: "premium", interval: billingCycle });

      const configRes = await fetch("/api/billing/config");
      if (!configRes.ok) {
        throw new Error("Failed to load billing configuration");
      }

      const config = await configRes.json();
      for (const interval of ["monthly", "annual"] as const) {
        const configured = config?.[interval];
        if (
          !configured ||
          typeof configured.priceId !== "string" ||
          configured.priceId.trim() === "" ||
          configured.currency !== "usd" ||
          configured.amount !== PRICING[interval].amount
        ) {
          throw new Error("Billing configuration does not match the advertised USD pricing.");
        }
      }
      const planConfig = config[billingCycle];
      const token = await getToken();

      const checkoutRes = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "Authorization": `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          priceId: planConfig.priceId,
          returnPath: `/account?billing=pending&interval=${billingCycle}`,
        }),
      });

      if (!checkoutRes.ok) {
        const errBody = await checkoutRes.json().catch(() => ({}));
        throw new Error(errBody.error || "Couldn't start checkout. Please try again.");
      }

      const { url } = await checkoutRes.json();
      if (!url) {
        throw new Error("No checkout URL returned");
      }
      window.location.href = url;
    } catch (e) {
      console.error(e);
      setCheckoutError(e instanceof Error ? e.message : "Couldn't start checkout.");
    } finally {
      setIsCheckingOut(false);
    }
  };

  const openPortal = useCallback(async () => {
    if (portalBusy || isCheckingOut || pendingBilling || !isSignedIn || !hasSubscription) return;
    setPortalBusy(true);
    setCheckoutError(null);
    try {
      const response = await fetch("/api/billing/portal", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnPath: "/account" }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Couldn't open billing portal. Please try again.");
      }
      const data = await response.json();
      if (typeof data.url !== "string" || !data.url) throw new Error("No billing portal URL returned.");
      window.location.href = data.url;
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : "Couldn't open billing portal.");
      setPortalBusy(false);
    }
  }, [hasSubscription, isCheckingOut, isSignedIn, pendingBilling, portalBusy]);

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-16 sm:px-6 sm:py-24" data-testid="premium-intro">
      <div className="text-center mb-16">
        <PremiumBadge className="mb-6 scale-110" />
        <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
          Go deeper with Set the Edge.
        </h1>
        <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto">
          League IQ and the draft tools are free. Premium adds the custom rankings workspace today, with advanced League IQ analytics on the roadmap.
        </p>
      </div>

      {(!isAuthLoaded || isLoadingEntitlements) ? (
        <div className="flex justify-center mb-12" data-testid="premium-loading">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <>
          {(!isSignedIn || isVerifiedFree) && !isError && (
            <div className="flex justify-center mb-12">
              <div className="flex items-center rounded-full border border-border/50 bg-secondary/30 p-1">
                <button
                  onClick={() => setBillingCycle("monthly")}
                  aria-pressed={billingCycle === "monthly"}
                  className={`rounded-full px-6 py-2 text-sm font-medium transition-colors ${billingCycle === "monthly" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  data-testid="toggle-monthly"
                >
                  Monthly
                </button>
                <button
                  onClick={() => setBillingCycle("annual")}
                  aria-pressed={billingCycle === "annual"}
                  className={`flex items-center gap-2 rounded-full px-6 py-2 text-sm font-medium transition-colors ${billingCycle === "annual" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  data-testid="toggle-annual"
                >
                  Annual
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto">
            {/* Free Tier */}
            <div className="rounded-3xl border border-border/50 bg-secondary/10 p-8 shadow-sm flex flex-col relative overflow-hidden group">
              <h3 className="font-display text-2xl font-bold">Free</h3>
              <p className="mt-2 text-sm text-muted-foreground">Everything you need to run your season.</p>
              <div className="mt-6 mb-8 flex items-baseline text-5xl font-extrabold">
                $0
                <span className="ml-1 text-xl font-medium text-muted-foreground">/forever</span>
              </div>
              <ul className="space-y-4 mb-8 flex-1">
                {FREE_FEATURES.map((feature, i) => (
                  <li key={i} className="flex items-start gap-3 text-sm text-foreground">
                    <Check className="h-5 w-5 shrink-0 text-primary" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
              {!isSignedIn ? (
                <a
                  href={`${URLS.signUp}?redirect_url=${encodeURIComponent(window.location.origin + "/premium?interval=" + billingCycle)}`}
                  className="mt-auto block w-full rounded-xl bg-secondary py-3.5 text-center text-sm font-semibold text-foreground transition-colors hover:bg-secondary/80"
                  data-testid="button-create-free"
                >
                  Create Free Account
                </a>
              ) : isVerifiedFree ? (
                <button
                  disabled
                  className="mt-auto w-full rounded-xl bg-secondary/50 py-3.5 text-sm font-semibold text-muted-foreground cursor-not-allowed"
                >
                  Current Plan
                </button>
              ) : null}
            </div>

            {/* Premium Tier */}
            <div className="relative rounded-3xl border-2 border-primary bg-secondary/20 p-8 shadow-lg flex flex-col">
              <div className="absolute top-0 right-0 p-8 opacity-10 pointer-events-none">
                <Sparkles className="h-32 w-32 text-primary" />
              </div>
              <div className="relative z-10 mb-4 w-max self-center rounded-full bg-primary px-4 py-1 text-xs font-bold uppercase tracking-widest text-background">
                Set the Edge Premium
              </div>
              <h3 className="font-display text-2xl font-bold">Premium</h3>
              <p className="mt-2 text-sm text-muted-foreground">Your own rankings, built on the Set the Edge market.</p>

              <div className="mt-6 mb-8 flex flex-col">
                <div className="flex items-baseline text-5xl font-extrabold">
                  {PRICING[displayedCycle].label}
                  <span className="ml-1 text-xl font-medium text-muted-foreground">/{PRICING[displayedCycle].per}</span>
                </div>
                {displayedCycle === "annual" && (
                  <span className="text-sm font-medium text-primary mt-1">$5/month equivalent</span>
                )}
                {hasSubscription && entitlements?.subscriptionInterval && (
                  <span className="mt-1 text-xs text-muted-foreground">
                    Your current {entitlements.subscriptionInterval} subscription
                  </span>
                )}
              </div>

              <ul className="space-y-4 mb-8 flex-1 relative z-10">
                <li className="text-sm font-semibold text-foreground border-b border-border/50 pb-2">Everything in Free, plus:</li>
                {PREMIUM_LIVE_FEATURES.map((feature, i) => (
                  <li key={i} className="flex items-start gap-3 text-sm text-foreground">
                    <Check className="h-5 w-5 shrink-0 text-primary" />
                    <span className="flex-1">{feature}</span>
                  </li>
                ))}
              </ul>

              <div className="relative z-10 mb-8 rounded-xl border border-border/50 bg-background/40 p-4" data-testid="premium-roadmap">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  On the roadmap · not available yet
                </p>
                <ul className="mt-3 space-y-2">
                  {PREMIUM_ROADMAP.map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-sm text-muted-foreground">
                      <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="relative z-10">
                <div className="mb-4 rounded-lg border border-yellow-500/40 bg-yellow-500/10 p-3 text-sm text-foreground">
                  <strong>Before you subscribe:</strong> Premium today is the custom rankings workspace listed above. The roadmap items are not available yet. Paid billing starts immediately, and there is no free trial.
                </div>
                {checkoutCanceled && (
                  <div className="mb-4 rounded-lg border border-border/60 bg-secondary/30 p-3 text-sm text-muted-foreground">
                    Checkout was canceled. You have not been upgraded or charged by this checkout.
                  </div>
                )}
                {isSignedIn && (isError || (!entitlements && !isLoadingEntitlements)) && (
                  <div className="mb-4 p-3 rounded-lg border border-destructive/40 bg-destructive/10 text-sm text-destructive">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <p>Could not verify current account status. Payment is disabled.</p>
                    </div>
                    <button onClick={() => refetch()} className="mt-2 font-semibold underline">
                      Try again
                    </button>
                  </div>
                )}
                {checkoutError && (
                  <div className="mb-4 p-3 rounded-lg border border-destructive/40 bg-destructive/10 text-sm text-destructive flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <p data-testid="text-billing-error">{checkoutError}</p>
                  </div>
                )}

                {pendingBilling ? (
                  <div className="mt-auto p-3 rounded-xl border border-primary/20 bg-primary/5 flex items-start gap-3">
                    <Loader2 className="h-5 w-5 text-primary animate-spin shrink-0" />
                    <p className="text-sm text-muted-foreground">
                      Your subscription update is processing. We're waiting for confirmation...
                    </p>
                  </div>
                ) : pollTimeout ? (
                  <div className="mt-auto p-3 rounded-xl border border-yellow-500/20 bg-yellow-500/5 flex flex-col gap-3">
                    <p className="text-sm text-muted-foreground">
                      Your subscription is taking longer than expected to process.
                    </p>
                    <button
                      onClick={refreshStatus}
                      className="text-sm font-semibold text-primary hover:underline text-left"
                    >
                      Refresh Status
                    </button>
                    <Link href="/account" className="text-sm font-semibold text-muted-foreground hover:underline">
                      Recover from Account
                    </Link>
                  </div>
                ) : isFounder ? (
                  <div className="mt-auto flex flex-col items-center gap-3 rounded-xl border border-primary/20 bg-primary/10 p-4">
                    <FounderBadge />
                    <span className="text-sm font-medium text-foreground text-center">Founding Member • Lifetime Premium</span>
                  </div>
                ) : (isPremium || hasSubscription) ? (
                  <div className="mt-auto flex flex-col gap-3">
                    {!isPremium && hasSubscription && (
                      <div className="p-3 rounded-lg border border-yellow-500/40 bg-yellow-500/10 text-sm text-yellow-600 dark:text-yellow-400 flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <p>Your subscription is currently <strong>{entitlements?.subscriptionStatus}</strong>.</p>
                      </div>
                    )}
                    {hasSubscription ? (
                      <button
                        type="button"
                        onClick={openPortal}
                        disabled={portalBusy || pendingBilling}
                        className="flex w-full items-center justify-center rounded-xl bg-primary py-3.5 text-sm font-semibold text-background transition-colors hover:bg-primary/90"
                        data-testid="button-manage-subscription"
                      >
                        {portalBusy && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
                        {portalBusy ? "Opening billing portal..." : "Manage Subscription"}
                      </button>
                    ) : (
                      <div className="rounded-xl border border-primary/20 bg-primary/10 p-4 text-center text-sm font-medium">
                        Premium access • No paid subscription
                      </div>
                    )}
                    <Link href="/account" className="text-center text-sm font-semibold text-muted-foreground hover:underline">
                      View Account
                    </Link>
                  </div>
                ) : (
                  <button
                    onClick={handleUpgrade}
                    disabled={
                      isCheckingOut ||
                      portalBusy ||
                      pendingBilling ||
                      pollTimeout ||
                      (isSignedIn && (isError || !entitlements || isLoadingEntitlements || hasSubscription))
                    }
                    className="mt-auto flex w-full items-center justify-center rounded-xl bg-primary py-3.5 text-sm font-semibold text-background transition-colors hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
                    data-testid="button-upgrade-premium"
                  >
                    {isCheckingOut ? (
                      <>
                        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                        Starting secure checkout...
                      </>
                    ) : isSignedIn ? "Upgrade to Premium" : "Sign up & Upgrade"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
