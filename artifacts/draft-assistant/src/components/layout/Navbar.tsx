import { Link, useLocation } from "wouter";
import { ArrowLeft, History, Home, Trash2, User } from "lucide-react";
import { useDraft } from "@/context/DraftContext";
import { useUser } from "@clerk/react";
import { cn } from "@/lib/utils";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import { BetaBadge } from "@workspace/access";

export function Navbar() {
  const [location, setLocation] = useLocation();
  const { isStarted, discardDraft, goHome } = useDraft();
  const { user, isSignedIn } = useUser();

  const handleDiscard = () => {
    if (confirm("Discard this draft? It will be permanently deleted and cannot be recovered.")) {
      discardDraft();
    }
  };

  const initial = isSignedIn
    ? (user?.firstName?.[0] ?? user?.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase()
    : null;

  return (
    <nav className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
      <div className="flex h-16 items-center px-4 sm:px-6 w-full justify-between">
        <a href="/" className="flex items-center gap-2.5" title="DraftIQu home">
          <BrandLogo className="h-9 w-9 shrink-0" />
          <BrandWordmark className="font-display font-extrabold text-xl tracking-tight hidden sm:inline-block text-foreground" />
          <BetaBadge className="ml-1" />
        </a>

        <div className="flex items-center gap-1 sm:gap-2">
          {/* Home — always visible; mid-draft saves in place and opens setup */}
          {isStarted ? (
            <button
              onClick={() => {
                setLocation("/");
                goHome();
              }}
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors text-muted-foreground hover:text-foreground hover:bg-secondary/50"
              title="New draft (saves current)"
            >
              <Home className="h-4 w-4" />
              <span className="hidden sm:inline">Live Draft</span>
            </button>
          ) : (
            <Link
              href="/"
              className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                location === "/"
                  ? "bg-primary/15 text-primary border border-primary/25"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
              )}
              title="Live Draft"
            >
              <Home className="h-4 w-4" />
              <span className="hidden sm:inline">Live Draft</span>
            </Link>
          )}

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

          {/* Trash — only mid-draft; permanently deletes the draft */}
          {isStarted && (
            <button
              onClick={handleDiscard}
              className="ml-1 flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors"
              title="Discard draft"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      <div className="px-4 sm:px-6 py-2 border-t border-border/30">
        <a
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          title="Back to home"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </a>
      </div>
    </nav>
  );
}
