import { Link } from "wouter";
import { Trophy, Zap, Shield, ArrowRight, AlertCircle, Loader2 } from "lucide-react";
import { useEntitlements, PremiumBadge } from "@workspace/access";

export function Premium() {
  const { entitlements, isLoading, isError, refetch, isSignedIn } = useEntitlements();

  if (isLoading) {
    return (
      <div className="w-full max-w-3xl mx-auto px-4 py-24 text-center" data-testid="premium-loading">
        <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary mb-4" />
        <p className="text-muted-foreground">Loading your DraftIQu status...</p>
      </div>
    );
  }

  if (isError || (isSignedIn && !entitlements)) {
    return (
      <div className="w-full max-w-3xl mx-auto px-4 py-24 text-center" data-testid="premium-error">
        <AlertCircle className="h-10 w-10 mx-auto text-destructive mb-4" />
        <h1 className="font-display text-2xl font-bold mb-2">Status Unavailable</h1>
        <p className="text-muted-foreground mb-6">We couldn't verify your current DraftIQu account status.</p>
        <button onClick={() => refetch()} className="inline-flex items-center justify-center rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-background transition-colors hover:bg-primary/90">
          Try Again
        </button>
      </div>
    );
  }

  if (isSignedIn && (entitlements?.isPremium || entitlements?.isFounder)) {
    return (
      <div className="w-full max-w-3xl mx-auto px-4 py-16 sm:px-6 sm:py-24 text-center" data-testid="premium-entitled">
        <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl mb-6">
          You are a Premium member.
        </h1>
        <p className="text-lg text-muted-foreground mb-10">
          {entitlements?.isFounder
            ? "Thank you for being a Founding Member. You have lifetime Premium access and will never be billed for DraftIQu tools."
            : "Thank you for supporting DraftIQu. Head back to your account to manage your subscription or to the tools to enjoy your premium capabilities."}
        </p>
        <div className="flex flex-wrap justify-center gap-4">
          <Link href="/account" className="inline-flex items-center justify-center rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-background transition-colors hover:bg-primary/90">
            Account Dashboard
          </Link>
          <Link href="/" className="inline-flex items-center justify-center rounded-xl bg-secondary px-6 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-secondary/80">
            Back to Tools
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl mx-auto px-4 py-16 sm:px-6 sm:py-24" data-testid="premium-intro">
      <div className="mb-12 text-center">
        <PremiumBadge className="mb-6 scale-110" />
        <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
          Take DraftIQu Further
        </h1>
        <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
          DraftIQu Premium is the tier for advanced capabilities. Explore more from your leagues, drafts, and season-long decisions—without losing the free tools you use today.
        </p>
      </div>

      <div className="space-y-6">
        <div className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8 flex flex-col sm:flex-row items-start gap-4">
          <div className="h-12 w-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0 mb-4 sm:mb-0">
            <Trophy className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-foreground mb-2">League IQ</h3>
            <p className="text-muted-foreground leading-relaxed">
              Your league is at the center of DraftIQu. Current power rankings, matchups, rosters, trade history, and waiver history remain free.
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8 flex flex-col sm:flex-row items-start gap-4">
          <div className="h-12 w-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0 mb-4 sm:mb-0">
            <Zap className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-foreground mb-2">Draft Tools</h3>
            <p className="text-muted-foreground leading-relaxed">
              Keep preparing and drafting with Redraft and Best Ball. Exploring Premium does not change your current draft or lock the draft assistants.
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8 flex flex-col sm:flex-row items-start gap-4">
          <div className="h-12 w-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0 mb-4 sm:mb-0">
            <Shield className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-foreground mb-2">Season Analysis</h3>
            <p className="text-muted-foreground leading-relaxed">
              Keep using the Season Record Predictor to explore the season. Premium discovery is an optional next step, not a requirement to use the predictor.
            </p>
          </div>
        </div>
      </div>

      <div className="mt-12 rounded-2xl border border-primary/30 bg-primary/5 p-8 text-center">
        <h2 className="text-2xl font-bold text-foreground mb-4">More from DraftIQu</h2>
        <p className="text-muted-foreground mb-8 max-w-2xl mx-auto">
          Additional Premium capabilities and their availability have not been finalized. This page introduces Premium; it does not start a subscription or take a payment.
        </p>
        <Link href="/" className="inline-flex items-center justify-center rounded-xl bg-primary px-8 py-3 text-sm font-semibold text-background transition-colors hover:bg-primary/90 shadow-lg shadow-primary/20">
          Back to Tools <ArrowRight className="ml-2 h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
