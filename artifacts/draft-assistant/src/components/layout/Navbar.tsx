import { Link, useLocation } from "wouter";
import { History, Settings2, Trash2, User } from "lucide-react";
import { useDraft } from "@/context/DraftContext";
import { useUser } from "@clerk/react";
import { cn } from "@/lib/utils";

function AppLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} xmlns="http://www.w3.org/2000/svg">
      <rect width="36" height="36" rx="7" fill="#111111"/>
      <circle cx="18" cy="18" r="12" stroke="#FFC21A" strokeWidth="2" fill="none"/>
      <circle cx="18" cy="18" r="7" stroke="#FFC21A" strokeWidth="1.5" fill="none" opacity="0.6"/>
      <line x1="18" y1="4"  x2="18" y2="9"  stroke="#FFC21A" strokeWidth="2" strokeLinecap="round"/>
      <line x1="18" y1="27" x2="18" y2="32" stroke="#FFC21A" strokeWidth="2" strokeLinecap="round"/>
      <line x1="4"  y1="18" x2="9"  y2="18" stroke="#FFC21A" strokeWidth="2" strokeLinecap="round"/>
      <line x1="27" y1="18" x2="32" y2="18" stroke="#FFC21A" strokeWidth="2" strokeLinecap="round"/>
      <circle cx="18" cy="18" r="2.5" fill="#FFC21A"/>
    </svg>
  );
}

export function Navbar() {
  const [location] = useLocation();
  const { isStarted, resetDraft } = useDraft();
  const { user, isSignedIn } = useUser();

  const handleReset = () => {
    if (confirm("Are you sure you want to reset the current draft? All progress will be lost.")) {
      resetDraft();
    }
  };

  const initial = isSignedIn
    ? (user?.firstName?.[0] ?? user?.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase()
    : null;

  return (
    <nav className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
      <div className="flex h-16 items-center px-4 max-w-7xl mx-auto justify-between">
        <div className="flex items-center gap-2.5">
          <AppLogo className="h-9 w-9 shrink-0" />
          <span className="font-display font-bold text-xl tracking-tight hidden sm:inline-block">
            <span className="text-primary">Best Ball</span><span className="text-foreground"> Draft Assistant</span>
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <Link
            href="/"
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              location === "/"
                ? "bg-primary/15 text-primary border border-primary/25"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
            )}
          >
            <Settings2 className="h-4 w-4" />
            <span className="hidden sm:inline">Live Draft</span>
          </Link>

          <Link
            href="/historical"
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              location === "/historical"
                ? "bg-primary/15 text-primary border border-primary/25"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
            )}
          >
            <History className="h-4 w-4" />
            <span className="hidden sm:inline">Historical Data</span>
          </Link>

          <Link
            href="/account"
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              location === "/account"
                ? "bg-primary/15 text-primary border border-primary/25"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
            )}
          >
            {initial ? (
              <span className="h-5 w-5 rounded-full bg-primary/20 flex items-center justify-center text-[10px] font-bold text-primary">
                {initial}
              </span>
            ) : (
              <User className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Account</span>
          </Link>

          {isStarted && (
            <button
              onClick={handleReset}
              className="ml-1 flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors"
              title="Reset Draft"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
