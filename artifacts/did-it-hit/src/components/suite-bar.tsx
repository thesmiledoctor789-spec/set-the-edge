import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { SIMS_URL, isExternalSuiteLink } from "@workspace/brand/links";
import { suiteSignInHref, useSuiteSession } from "@/lib/suite-session";

/**
 * The suite's navigation row, shown above Did It Hit?'s own header so every
 * tool carries the same links in the same order. The other tools get this row
 * from @workspace/brand's ProductNavigation; Did It Hit? keeps its own
 * stylesheet, so the row is rebuilt here with the same labels and addresses.
 * Links are plain anchors: each tool is its own app, so these are page loads.
 */
const LINK = "rounded-md px-2.5 py-1.5 text-[13px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground";

/** Set by the main site header once signed in, so this bar does not blink while it checks. */
function accountHint(): boolean {
  try { return window.localStorage.getItem("ste.account-hint") != null; } catch { return false; }
}

export function SuiteMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <g transform="translate(5 0) skewX(-14)" fill="currentColor">
        <path d="M18.75 11.5H9.6a4.25 4.25 0 0 0 0 8.5h2.3a4.25 4.25 0 0 1 0 8.5H2.75" fill="none" stroke="currentColor" strokeWidth="5" />
        <rect x="21.5" y="9" width="15.5" height="5" fill="hsl(var(--primary))" />
        <rect x="21.5" y="17.5" width="13" height="5" />
        <rect x="21.5" y="26" width="15.5" height="5" />
      </g>
    </svg>
  );
}

export function SuiteBar() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menu.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const suite = useSuiteSession();
  const simsExternal = isExternalSuiteLink(SIMS_URL) ? { target: "_blank", rel: "noopener noreferrer" } : {};

  return (
    <div className="border-b bg-background" data-testid="suite-bar">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
        <a href="/" className="flex shrink-0 items-center gap-2 text-foreground" aria-label="Set the Edge home" data-testid="link-suite-home">
          <SuiteMark className="h-7 w-7" />
          <span className="text-lg font-extrabold italic tracking-tight" style={{ fontFamily: "Outfit, var(--app-font-sans)" }}>
            SetThe<span className="text-primary">Edge</span>
          </span>
        </a>
        <nav aria-label="Product suite" className="flex flex-wrap items-center gap-0.5 sm:ml-auto">
          <a href="/" className={LINK}>Home</a>
          <a href="/leagues" className={LINK}>League Hub</a>
          <a href="/rankings" className={LINK}>Rankings</a>
          <a href="/trade-calculator" className={LINK}>Trades</a>
          <div className="relative" ref={menu}>
            <button type="button" className={`${LINK} inline-flex items-center gap-1`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="button-suite-draft-tools">
              Draft Tools <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
            {open && (
              <div role="menu" className="absolute left-0 top-full z-50 mt-1 flex min-w-40 flex-col rounded-md border bg-popover p-1 shadow-md">
                <a role="menuitem" href="/redraft/" className={LINK}>Redraft</a>
                <a role="menuitem" href="/best-ball/" className={LINK}>Best Ball</a>
              </div>
            )}
          </div>
          <a href="/record-predictor/" className={LINK}>Analysis</a>
          <a href={SIMS_URL} className={LINK} {...simsExternal}>Sims</a>
          <span aria-current="page" className="rounded-md bg-secondary px-2.5 py-1.5 text-[13px] font-semibold text-foreground">Did It Hit?</span>
          {suite.data?.signedIn || (!suite.data && accountHint()) ? (
            <a href="/account" className={LINK} title={suite.data?.email ?? undefined} data-testid="link-suite-account">Account</a>
          ) : suite.data?.enabled ? (
            <a href={suiteSignInHref()} className={LINK} data-testid="link-suite-signin">Sign in</a>
          ) : null}
        </nav>
      </div>
    </div>
  );
}
