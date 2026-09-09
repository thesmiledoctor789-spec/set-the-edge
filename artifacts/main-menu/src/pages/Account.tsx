import { useCallback, useEffect, useState } from "react";
import { useAuth, useClerk, useUser } from "@clerk/react";
import { Link } from "wouter";
import { CreditCard, LogOut, User } from "lucide-react";
import { FounderBadge, PREMIUM_FEATURES, PRICING, useEntitlements } from "@workspace/access";

type BillingConfig = {
  monthly: { priceId: string };
  annual: { priceId: string };
};

export function Account() {
  const { user } = useUser();
  const { signOut } = useClerk();
  const { isLoaded, isSignedIn } = useAuth();
  const { entitlements, isLoading } = useEntitlements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);

  const checkout = useCallback(async (tier: "monthly" | "annual") => {
    setBusy(true);
    setError(null);
    try {
      const config = (await (await fetch("/api/billing/config")).json()) as BillingConfig;
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priceId: config[tier].priceId, returnPath: "/account" }),
      });
      if (!response.ok) throw new Error("Couldn't start checkout. Please try again.");
      window.location.href = (await response.json()).url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start checkout.");
      setBusy(false);
    }
  }, []);

  const openPortal = useCallback(async () => {
    setPortalBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ returnPath: "/account" }),
      });
      if (!response.ok) throw new Error("Couldn't open billing portal. Please try again.");
      window.location.href = (await response.json()).url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open billing portal.");
      setPortalBusy(false);
    }
  }, []);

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
    return <div className="mx-auto w-full max-w-xl px-4 py-20 text-center">Sign in to view your account.</div>;
  }

  const initial = (user.firstName?.[0] ?? user.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase();
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-12 sm:px-6" data-testid="page-account">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl font-extrabold">Account</h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage your DraftIQu account and subscription.</p>
        </div>
        <button onClick={() => signOut({ redirectUrl: "/" })} data-testid="button-sign-out" className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm text-muted-foreground hover:text-foreground">
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </div>

      <section className="rounded-2xl border border-border/60 bg-secondary/10 p-5" data-testid="section-profile">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20 font-bold text-primary">{initial}</span>
          <div><p className="font-semibold">{user.fullName ?? "DraftIQu member"}</p><p className="text-sm text-muted-foreground">{user.primaryEmailAddress?.emailAddress}</p></div>
          <User className="ml-auto h-5 w-5 text-muted-foreground" />
        </div>
      </section>

      <section className="rounded-2xl border border-border/60 bg-secondary/10 p-5" data-testid="section-billing">
        <div className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-display text-lg font-bold"><CreditCard className="h-5 w-5 text-primary" /> Plan &amp; Billing</h2><span data-testid="text-current-plan" className="text-sm text-primary">{isLoading ? "Loading…" : entitlements?.isFounder ? "Founder" : entitlements?.isPremium ? "Premium" : "Free"}</span></div>
        {entitlements?.isFounder ? <div className="mt-4"><FounderBadge /><p className="mt-2 text-sm text-muted-foreground">Lifetime Premium — you'll never be billed.</p></div> : entitlements?.isPremium ? <div className="mt-4"><p className="text-sm text-muted-foreground">Your Premium subscription is active.</p><button disabled={portalBusy} onClick={openPortal} data-testid="button-manage-billing" className="mt-4 rounded-lg border border-border/60 px-4 py-2 text-sm">{portalBusy ? "Opening…" : "Manage Billing"}</button></div> : <div className="mt-4"><ul className="space-y-1 text-sm text-muted-foreground">{PREMIUM_FEATURES.slice(0, 4).map((feature) => <li key={feature}>✓ {feature}</li>)}</ul><div className="mt-5 flex gap-2"><button disabled={busy} onClick={() => checkout("monthly")} data-testid="button-upgrade-monthly" className="rounded-lg border border-border/60 px-4 py-2 text-sm">$12/mo</button><button disabled={busy} onClick={() => checkout("annual")} data-testid="button-upgrade-annual" className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-background">{PRICING.annual.label}/yr</button></div></div>}
        {error && <p className="mt-3 text-sm text-destructive" data-testid="text-billing-error">{error}</p>}
      </section>

      {isAdmin === true && <nav className="rounded-2xl border border-border/60 p-5" data-testid="section-admin-navigation"><h2 className="font-display font-bold">Admin</h2><div className="mt-3 flex flex-wrap gap-3 text-sm"><Link href="/admin/email" data-testid="link-admin-email" className="text-primary hover:underline">Email</Link><Link href="/admin/analytics" data-testid="link-admin-analytics" className="text-primary hover:underline">Analytics</Link><Link href="/admin/feedback" data-testid="link-admin-feedback" className="text-primary hover:underline">Feedback</Link></div></nav>}
    </div>
  );
}