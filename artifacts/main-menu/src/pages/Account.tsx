import { useCallback, useEffect, useState } from "react";
import { useAuth, useClerk, useUser } from "@clerk/react";
import { Link } from "wouter";
import { CreditCard, LogOut, User, AlertCircle, Loader2 } from "lucide-react";
import { FounderBadge, useEntitlements } from "@workspace/access";
import { hasNonTerminalSubscription, useBillingReturn } from "../hooks/useBillingReturn";

export function Account() {
  const { user } = useUser();
  const { signOut } = useClerk();
  const { isLoaded, isSignedIn, userId } = useAuth();
  const { entitlements, isLoading, isError, refetch } = useEntitlements();

  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);

  const isFounder = entitlements?.isFounder === true;
  const isPremium = entitlements?.isPremium === true;
  const subscriptionStatus = entitlements?.subscriptionStatus;
  const hasSubscription = hasNonTerminalSubscription(subscriptionStatus);
  const isCanceledSubscription = subscriptionStatus === "canceled";
  const hasPaidSubscriptionRecord = hasSubscription || isCanceledSubscription;
  const { pendingBilling, pollTimeout, checkoutCanceled, refreshStatus } = useBillingReturn({
    identityKey: userId,
    isSignedIn: !!isSignedIn,
    hasPremiumAccess: isPremium || isFounder,
    refetch,
  });

  const openPortal = useCallback(async () => {
    if (portalBusy || pendingBilling || isLoading || isError || !entitlements || !hasSubscription) return;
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
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : "Couldn't open billing portal.");
      setPortalBusy(false);
    }
  }, [entitlements, hasSubscription, isError, isLoading, pendingBilling, portalBusy]);

  useEffect(() => {
    if (isLoaded && !isSignedIn) {
      window.location.href = `/sign-in?redirect_url=${encodeURIComponent("/account")}`;
    }
  }, [isLoaded, isSignedIn]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let cancelled = false;
    fetch("/api/admin/access", { credentials: "same-origin" })
      .then((response) => {
        if (response.status === 403) return false;
        if (!response.ok) throw new Error("Admin access check failed");
        return response.json().then((body) => body?.isAdmin === true);
      })
      .then((admin) => {
        if (!cancelled) setIsAdmin(admin);
      })
      .catch(() => {
        if (!cancelled) setIsAdmin(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn]);

  if (!isLoaded || !user) {
    return <div className="mx-auto w-full max-w-xl px-4 py-20 text-center flex justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }

  const initial = (user.firstName?.[0] ?? user.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase();

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-12 sm:px-6" data-testid="page-account">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold">Account</h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage your Set the Edge account and subscription.</p>
        </div>
        <button onClick={() => signOut({ redirectUrl: "/" })} data-testid="button-sign-out" className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors">
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </div>

      <section className="rounded-2xl border border-border/60 bg-secondary/10 p-5" data-testid="section-profile">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/20 font-bold text-primary">{initial}</span>
          <div className="min-w-0">
            <p className="font-semibold text-foreground">{user.fullName ?? "Set the Edge member"}</p>
            <p className="break-words text-sm text-muted-foreground">{user.primaryEmailAddress?.emailAddress}</p>
          </div>
          <User className="ml-auto h-5 w-5 shrink-0 text-muted-foreground" />
        </div>
      </section>

      <section className="rounded-2xl border border-border/60 bg-secondary/10 p-5" data-testid="section-billing">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold">
            <CreditCard className="h-5 w-5 text-primary" /> Set the Edge Premium
          </h2>
          <span data-testid="text-current-plan" className="text-sm font-semibold uppercase tracking-wider text-primary">
            {isLoading ? (
              <span className="inline-block w-16 h-4 bg-muted animate-pulse rounded" />
            ) : isError || !entitlements ? (
              "Unavailable"
            ) : isFounder ? (
              "Founder"
            ) : isPremium ? (
              "Premium"
            ) : pendingBilling ? (
              "Pending..."
            ) : isCanceledSubscription ? (
              "Canceled"
            ) : (
              "Free"
            )}
          </span>
        </div>

        {checkoutCanceled && (
          <p className="mt-4 rounded-lg border border-border/60 bg-background/50 p-3 text-sm text-muted-foreground">
            Checkout was canceled. Your account was not upgraded by that checkout.
          </p>
        )}

        {isLoading ? (
          <div className="mt-4 animate-pulse h-16 bg-muted/30 rounded-xl w-full" />
        ) : isError || !entitlements ? (
          <div className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-4">
            <p className="text-sm text-destructive font-medium flex items-center gap-2">
              <AlertCircle className="h-4 w-4" /> Could not verify Premium status
            </p>
            <button onClick={() => refetch()} className="mt-3 text-sm font-medium text-destructive underline">Try again</button>
          </div>
        ) : isFounder ? (
          <div className="mt-6 flex flex-col items-start gap-4">
            <FounderBadge />
            <p className="text-sm text-muted-foreground leading-relaxed">
              Thank you for being a founding member of Set the Edge. You have lifetime Premium access and will never be billed for Set the Edge tools.
            </p>
          </div>
        ) : pendingBilling ? (
          <div className="mt-6 rounded-lg border border-primary/20 bg-primary/5 p-3 flex items-start gap-3">
            <Loader2 className="h-5 w-5 text-primary animate-spin shrink-0" />
            <p className="text-sm text-muted-foreground">
              Your subscription update is processing. We're waiting for server confirmation...
            </p>
          </div>
        ) : pollTimeout ? (
          <div className="mt-6 rounded-lg border border-yellow-500/20 bg-yellow-500/5 p-3 flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Your subscription is taking longer than expected to process. Premium remains locked until the server confirms access.
            </p>
            <button onClick={refreshStatus} className="text-sm font-semibold text-primary hover:underline text-left">
              Refresh Status
            </button>
          </div>
        ) : isPremium && !hasPaidSubscriptionRecord ? (
          <div className="mt-6">
            <p className="text-sm font-medium text-foreground">Premium access</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Your account has Premium access without a paid subscription. There is no subscription to manage.
            </p>
          </div>
        ) : hasPaidSubscriptionRecord ? (
          <div className="mt-6">
            {!isPremium && hasSubscription && (
              <div className="mb-5 p-3 rounded-lg border border-yellow-500/40 bg-yellow-500/10 text-sm text-yellow-600 dark:text-yellow-400 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <p>Your subscription is currently <strong>{entitlements.subscriptionStatus}</strong>. Please update your payment details to restore Premium access.</p>
              </div>
            )}
            <div className="rounded-xl bg-background/50 border border-border/50 p-4 mb-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wider font-semibold mb-1">Status</p>
                  <p className="text-sm font-medium capitalize flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${entitlements.subscriptionStatus === "active" || entitlements.subscriptionStatus === "trialing" ? "bg-green-500" : "bg-yellow-500"}`} />
                    {entitlements.subscriptionStatus ?? "Unavailable"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wider font-semibold mb-1">Billing Interval</p>
                  <p className="text-sm font-medium capitalize">{entitlements.subscriptionInterval ?? "Unavailable"}</p>
                </div>
                {entitlements.currentPeriodEnd && (
                  <div className="col-span-2 pt-2 border-t border-border/50 mt-2">
                    <p className="text-xs text-muted-foreground uppercase tracking-wider font-semibold mb-1">
                      {isCanceledSubscription || entitlements.cancelAtPeriodEnd ? "Ends On" : "Renews On"}
                    </p>
                    <p className="text-sm font-medium">
                      {new Date(entitlements.currentPeriodEnd).toLocaleDateString(undefined, {
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                      })}
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              {hasSubscription ? (
                <button
                  disabled={portalBusy || pendingBilling}
                  onClick={openPortal}
                  data-testid="button-manage-billing"
                  className="flex items-center justify-center rounded-xl bg-secondary px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-secondary/80 transition-colors disabled:opacity-50"
                >
                  {portalBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  {portalBusy ? "Opening billing portal..." : "Manage Subscription"}
                </button>
              ) : (
                <Link
                  href="/premium"
                  data-testid="button-explore-premium"
                  className="inline-flex items-center justify-center rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-background hover:bg-primary/90 transition-colors"
                >
                  Upgrade to Premium
                </Link>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-6">
            <p className="text-sm text-muted-foreground mb-5 leading-relaxed">
              Advanced League Hub capabilities are Coming Soon and are not available yet. A Premium subscription begins paid billing immediately with no free trial.
            </p>
            <Link
              href="/premium"
              data-testid="button-explore-premium"
              className="inline-flex items-center justify-center rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-background hover:bg-primary/90 transition-colors shadow-md shadow-primary/20"
            >
              Upgrade to Premium
            </Link>
          </div>
        )}

        {checkoutError && !isError && (
          <div className="mt-4 p-3 rounded-lg border border-destructive/40 bg-destructive/10 text-sm text-destructive flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <p data-testid="text-billing-error">{checkoutError}</p>
          </div>
        )}
      </section>

      {isAdmin === true && (
        <nav className="rounded-2xl border border-border/60 p-5" data-testid="section-admin-navigation">
          <h2 className="font-display font-bold">Admin</h2>
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <Link href="/admin/email" data-testid="link-admin-email" className="text-primary hover:underline">Email</Link>
            <Link href="/admin/analytics" data-testid="link-admin-analytics" className="text-primary hover:underline">Analytics</Link>
            <Link href="/admin/feedback" data-testid="link-admin-feedback" className="text-primary hover:underline">Feedback</Link>
          </div>
        </nav>
      )}
    </div>
  );
}
