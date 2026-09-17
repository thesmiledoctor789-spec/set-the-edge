import { Link, useLocation } from "wouter";
import { ArrowLeft, History, Home, Trash2, User } from "lucide-react";
import { useDraft } from "@/context/DraftContext";
import { useUser } from "@clerk/react";
import { cn } from "@/lib/utils";
import {
  BrandHeader,
  BrandIdentity,
  ProductNavigation,
} from "@workspace/brand";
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
  const headerVariant = location.startsWith("/account") ? "application" : "tool";

  return (
    <BrandHeader
      variant={headerVariant}
      secondaryContent={
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 py-2">
          <ProductNavigation
            activeProduct="draft-tools"
            className="min-w-0 max-w-full flex-wrap"
          />
          <a
            href="/"
            className="brand-nav__link shrink-0 gap-1.5 px-0"
            title="Back to home"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </a>
        </div>
      }
    >
      <a href="/" className="brand-identity" title="DraftIQu home">
        <BrandIdentity
          variant={headerVariant}
          wordmark="responsive"
          badge={<BetaBadge />}
        />
      </a>

      <nav className="brand-nav gap-1 sm:gap-2" aria-label="Best Ball navigation">
        {/* Home — always visible; mid-draft saves in place and opens setup */}
        {isStarted ? (
          <button
            onClick={() => {
              setLocation("/");
              goHome();
            }}
            className="brand-nav__link"
            title="New draft (saves current)"
          >
            <Home className="h-4 w-4" />
            <span className="hidden sm:inline">Live Draft</span>
          </button>
        ) : (
          <Link
            href="/"
            className={cn(
              "brand-nav__link",
              location === "/" && "brand-nav__link--active",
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
            "brand-nav__link",
            location === "/historical" && "brand-nav__link--active",
          )}
        >
          <History className="h-4 w-4" />
          <span className="hidden sm:inline">Historical Data</span>
        </Link>

        <a
          href="/account"
          className={cn(
            "brand-nav__link",
            location === "/account" && "brand-nav__link--active",
          )}
        >
          {initial ? (
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/20 text-[10px] font-bold text-primary">
              {initial}
            </span>
          ) : (
            <User className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">Account</span>
        </a>

        {/* Trash — only mid-draft; permanently deletes the draft */}
        {isStarted && (
          <button
            onClick={handleDiscard}
            className="brand-nav__link text-destructive hover:bg-destructive/10 hover:text-destructive"
            title="Discard draft"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </nav>
    </BrandHeader>
  );
}
