import { useState } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import { useAuth } from "@clerk/react";
import { useEntitlements, URLS, PREMIUM_FEATURES, track, FounderBadge, founderWindowOpen } from "@workspace/access";

const FREE_FEATURES = [
  "Unlimited leagues",
  "Unlimited draft profiles",
  "Unlimited rankings",
  "Unlimited favorites",
  "Unlimited tiers",
];

export function Pricing() {
  const { entitlements, isLoading: isLoadingEntitlements } = useEntitlements();
  const { getToken, isSignedIn, isLoaded: isAuthLoaded } = useAuth();
  
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("annual");
  const [isCheckingOut, setIsCheckingOut] = useState(false);

  const isFounder = entitlements?.isFounder;
  const isPremium = entitlements?.isPremium;
  const isFree = !isFounder && !isPremium;

  const handleUpgrade = async () => {
    if (!isSignedIn) {
      window.location.href = `${URLS.signUp}?redirect_url=${encodeURIComponent(window.location.origin + "/pricing")}`;
      return;
    }

    try {
      setIsCheckingOut(true);
      track("upgrade_clicked", { source: "pricing" });

      const configRes = await fetch("/api/billing/config");
      const config = await configRes.json();
      const priceId = config[billingCycle].priceId;
      
      const token = await getToken();
      
      const checkoutRes = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ priceId, returnPath: "/pricing" })
      });
      
      if (!checkoutRes.ok) {
        throw new Error("Failed to create checkout session");
      }
      
      const { url } = await checkoutRes.json();
      window.location.href = url;
    } catch (e) {
      console.error(e);
      alert("Something went wrong. Please try again.");
    } finally {
      setIsCheckingOut(false);
    }
  };

  const showFounderOffer = founderWindowOpen() && !isFounder;

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-16 sm:px-6 sm:py-24">
      <div className="text-center mb-16">
        <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
          Simple, transparent pricing
        </h1>
        <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto">
          Start for free, upgrade when you need live sync and advanced tools.
        </p>
      </div>

      {showFounderOffer && (
        <div className="mb-12 rounded-2xl border border-primary/30 bg-primary/5 p-6 sm:p-8 text-center max-w-3xl mx-auto">
          <Sparkles className="h-8 w-8 text-primary mx-auto mb-4" />
          <h2 className="font-display text-2xl font-bold text-foreground">Early Access Founder Offer</h2>
          <p className="mt-2 text-muted-foreground">
            Create a free account before August 17, 2026 and receive <strong className="text-foreground">Lifetime Premium</strong> status. You will never be billed for DraftIQu tools.
          </p>
        </div>
      )}

      {(!isSignedIn || isFree) && !showFounderOffer && (
        <div className="flex justify-center mb-12">
          <div className="flex items-center rounded-full border border-border/50 bg-secondary/30 p-1">
            <button
              onClick={() => setBillingCycle("monthly")}
              className={`rounded-full px-6 py-2 text-sm font-medium transition-colors ${billingCycle === "monthly" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Monthly
            </button>
            <button
              onClick={() => setBillingCycle("annual")}
              className={`flex items-center gap-2 rounded-full px-6 py-2 text-sm font-medium transition-colors ${billingCycle === "annual" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Annual
              <span className="rounded-full bg-primary/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-primary">
                Best Value
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto">
        <div className="rounded-3xl border border-border/50 bg-secondary/10 p-8 shadow-sm flex flex-col">
          <h3 className="font-display text-2xl font-bold">Free</h3>
          <p className="mt-2 text-sm text-muted-foreground">Everything you need to prep.</p>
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
              href={`${URLS.signUp}?redirect_url=${encodeURIComponent(window.location.origin + "/pricing")}`}
              className="mt-auto block w-full rounded-xl bg-secondary py-3.5 text-center text-sm font-semibold text-foreground transition-colors hover:bg-secondary/80"
            >
              Create Free Account
            </a>
          ) : (
            <button
              disabled
              className="mt-auto w-full rounded-xl bg-secondary/50 py-3.5 text-sm font-semibold text-muted-foreground cursor-not-allowed"
            >
              Current Plan
            </button>
          )}
        </div>

        <div className="relative rounded-3xl border-2 border-primary bg-secondary/20 p-8 shadow-lg flex flex-col">
          <div className="absolute -top-4 left-0 right-0 mx-auto w-max rounded-full bg-primary px-4 py-1 text-xs font-bold uppercase tracking-widest text-background">
            DraftIQu Premium
          </div>
          <h3 className="font-display text-2xl font-bold">Premium</h3>
          <p className="mt-2 text-sm text-muted-foreground">Live sync and advanced analytics.</p>
          
          <div className="mt-6 mb-8 flex flex-col">
            <div className="flex items-baseline text-5xl font-extrabold">
              {billingCycle === "annual" ? "$69.99" : "$12.99"}
              <span className="ml-1 text-xl font-medium text-muted-foreground">/{billingCycle === "annual" ? "yr" : "mo"}</span>
            </div>
            {billingCycle === "annual" && (
              <span className="text-sm font-medium text-primary mt-1">Works out to ~$5.83 / mo</span>
            )}
          </div>

          <ul className="space-y-4 mb-8 flex-1">
            <li className="text-sm font-semibold text-foreground border-b border-border/50 pb-2">Everything in Free, plus:</li>
            {PREMIUM_FEATURES.map((feature, i) => (
              <li key={i} className="flex items-start gap-3 text-sm text-foreground">
                <Check className="h-5 w-5 shrink-0 text-primary" />
                <span>{feature}</span>
              </li>
            ))}
          </ul>

          {(!isAuthLoaded || isLoadingEntitlements) ? (
            <button disabled className="mt-auto flex w-full items-center justify-center rounded-xl bg-primary/50 py-3.5 text-sm font-semibold text-background">
              <Loader2 className="h-5 w-5 animate-spin" />
            </button>
          ) : isFounder ? (
            <div className="mt-auto flex flex-col items-center gap-3 rounded-xl border border-primary/20 bg-primary/10 p-4">
              <FounderBadge />
              <span className="text-sm font-medium text-foreground">Founding Member • Lifetime Premium</span>
            </div>
          ) : isPremium ? (
            <div className="mt-auto rounded-xl border border-primary/20 bg-primary/10 p-4 text-center">
              <span className="text-sm font-semibold text-primary">You are a Premium member</span>
            </div>
          ) : (
            <button
              onClick={handleUpgrade}
              disabled={isCheckingOut}
              className="mt-auto flex w-full items-center justify-center rounded-xl bg-primary py-3.5 text-sm font-semibold text-background transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {isCheckingOut ? <Loader2 className="h-5 w-5 animate-spin" /> : "Upgrade to Premium"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}