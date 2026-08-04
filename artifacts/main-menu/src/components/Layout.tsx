import { ReactNode, useEffect } from "react";
import { Link } from "wouter";
import { useUser } from "@clerk/react";
import { User } from "lucide-react";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import {
  FounderCountdown,
  BetaBadge,
  FeedbackButton,
  trackReferralLanding,
} from "@workspace/access";

export function Layout({ children }: { children: ReactNode }) {
  useEffect(() => {
    trackReferralLanding();
  }, []);
  const { user, isSignedIn } = useUser();
  const initial = isSignedIn
    ? (user?.firstName?.[0] ?? user?.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase()
    : null;

  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <FounderCountdown variant="banner" />
      <header className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <BrandLogo className="h-9 w-9 shrink-0" />
            <div className="flex items-center gap-2">
              <BrandWordmark className="font-display font-extrabold text-xl tracking-tight text-foreground" />
              <BetaBadge />
            </div>
          </Link>

          <div className="flex items-center gap-4">
            <Link href="/pricing" className="hidden sm:inline-block text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
              Pricing
            </Link>
            
            {isSignedIn ? (
              <a
                href="/best-ball/account"
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/20 text-[11px] font-bold text-primary">
                  {initial}
                </span>
                <span className="hidden sm:inline">Account</span>
              </a>
            ) : (
              <div className="flex items-center gap-2">
                <a
                  href="/best-ball/sign-in"
                  className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
                >
                  <User className="h-4 w-4" />
                  <span>Sign in</span>
                </a>
                <a
                  href="/best-ball/sign-up"
                  className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-background transition-colors hover:bg-primary/90"
                >
                  Sign up
                </a>
              </div>
            )}
          </div>
        </div>
      </header>
      
      <main className="flex-1 w-full flex flex-col">{children}</main>

      <FeedbackButton />
      
      <footer className="border-t border-border/50 py-8 text-center text-sm text-muted-foreground">
        <div className="flex items-center justify-center gap-6">
          <Link href="/pricing" className="hover:text-foreground transition-colors">Pricing</Link>
          <Link href="/faq" className="hover:text-foreground transition-colors">FAQ</Link>
        </div>
        <div className="mt-4 opacity-50">
          © {new Date().getFullYear()} DraftIQu. All rights reserved.
        </div>
      </footer>
    </div>
  );
}