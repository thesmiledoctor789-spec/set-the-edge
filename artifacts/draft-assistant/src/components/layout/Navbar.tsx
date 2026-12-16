import { Link, useLocation } from "wouter";
import { History, Home, Trash2, User } from "lucide-react";
import { useDraft } from "@/context/DraftContext";
import { useUser } from "@clerk/react";
import { cn } from "@/lib/utils";
import {
  BrandHeader,
  BrandIdentity,
  ProductNavigation,
} from "@workspace/brand";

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

  // Tool-level tabs. Rendered once per breakpoint so the layout matches the
  // rest of the site: on desktop the global product navigation sits in the
  // top bar (same place as on the home page) with these tabs as a strip
  // beneath it; on narrow screens the tabs stay beside the logo and the
  // product navigation takes the second row.
  const toolTabs = (
    <>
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
    </>
  );

  const accountLink = (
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
  );

  return (
    <BrandHeader
      variant={headerVariant}
      secondaryContent={
        <>
          {/* Desktop: Best Ball tab strip under the global navigation. */}
          <nav
            className="brand-nav hidden gap-1 md:flex"
            aria-label="Best Ball navigation"
          >
            <span className="mr-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Best Ball
            </span>
            {toolTabs}
          </nav>
          {/* Narrow screens: product navigation on the second row. */}
          <ProductNavigation
            activeProduct="draft-tools"
            className="min-w-0 max-w-full flex-wrap md:hidden"
          />
        </>
      }
    >
      <a href="/" className="brand-identity" title="Set the Edge home">
        <BrandIdentity variant={headerVariant} wordmark="responsive" />
      </a>

      {/* overflow-visible: the Draft Tools submenu is absolutely positioned. */}
      <nav className="brand-nav gap-1 sm:gap-2 md:overflow-visible" aria-label="Global navigation">
        <ProductNavigation activeProduct="draft-tools" className="hidden md:flex" />
        <div className="flex items-center gap-1 md:hidden">{toolTabs}</div>
        {accountLink}
      </nav>
    </BrandHeader>
  );
}
