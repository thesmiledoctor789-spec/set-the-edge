import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { BookOpenText, CalendarClock, Lock, LogOut, Moon, PenLine, Settings2, Sun, Trophy } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { useGetConfig } from "@workspace/dih-api-client-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { TIMEZONES, usePrefs } from "@/components/prefs";

const NAV = [
  { href: "/", label: "Leaderboard", icon: Trophy },
  { href: "/today", label: "Open picks", icon: CalendarClock },
  { href: "/creator", label: "Post", icon: PenLine },
  { href: "/methodology", label: "Method", icon: BookOpenText },
  { href: "/admin", label: "Admin", icon: Lock },
];

function isActive(loc: string, href: string) {
  if (href === "/creator") return loc === "/creator" || loc.startsWith("/creator?");
  return href === "/" ? loc === "/" || loc.startsWith("/creators") : loc.startsWith(href);
}

function SettingsMenu() {
  const { theme, setTheme, timezone, setTimezone } = usePrefs();
  const tzs = TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES];
  return (
    <Popover>
      <PopoverTrigger
        data-testid="button-settings"
        className="grid h-9 w-9 place-items-center rounded-[5px] border text-muted-foreground transition-colors hover:border-primary hover:text-primary"
        aria-label="Display settings"
      >
        <Settings2 className="h-4 w-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-4">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Theme</div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {(["dark", "light"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTheme(t)}
                data-testid={`button-theme-${t}`}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-[4px] border py-2 text-xs font-semibold capitalize transition-colors",
                  theme === t ? "border-primary bg-primary/10 text-primary" : "hover:border-foreground/30",
                )}
              >
                {t === "dark" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />} {t}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Display timezone</div>
          <Select value={timezone} onValueChange={setTimezone}>
            <SelectTrigger className="num mt-2 h-9 text-xs" data-testid="select-timezone">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {tzs.map((tz) => (
                <SelectItem key={tz} value={tz}>
                  {tz}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-2 text-[11px] leading-snug text-muted-foreground">All times display in this zone. Admin entry is always UTC.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const { data: config } = useGetConfig();
  const { theme, setTheme } = usePrefs();
  const auth = useAuth();

  useEffect(() => {
    const page = loc.startsWith("/creators/") ? `Creator ${decodeURIComponent(loc.split("/").pop() || "")}`
      : loc.startsWith("/bets/") ? `Pick #${loc.split("/").pop()}`
      : loc.startsWith("/weeks/") ? `Week ${loc.split("/").pop()}`
      : loc === "/today" ? "Open picks" : loc === "/methodology" ? "Methodology"
      : loc === "/admin" ? "Admin" : loc === "/creator" ? "Creator desk" : "Creator leaderboard";
    if (config?.name) {
      document.title = `${page} — ${config.name}`;
      const description = `${config.tagline} ${page}: transparent records using manually recorded prices and grading, with public edit histories.`;
      for (const [selector, value] of [
        ['meta[name="description"]', description], ['meta[property="og:title"]', document.title],
        ['meta[property="og:description"]', description], ['meta[name="twitter:title"]', document.title],
        ['meta[name="twitter:description"]', description],
      ]) document.querySelector(selector)?.setAttribute("content", value);
    }
  }, [config?.name, config?.tagline, loc]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [loc]);

  return (
    <div className="min-h-[100dvh] pb-20 md:pb-0">
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <a href="/" aria-label="Set the Edge home" title="Set the Edge" className="shrink-0" data-testid="link-suite-home">
            <SuiteMark className="h-7 w-7" />
          </a>
          <span aria-hidden="true" className="h-6 w-px shrink-0 bg-border" />
          <Link href="/" className="group flex min-w-0 items-baseline gap-2" data-testid="link-home">
            <span className="display truncate text-xl font-extrabold">{config?.name ?? "\u00a0"}</span>
            <span className="h-1.5 w-1.5 shrink-0 translate-y-[-2px] rounded-full bg-primary transition-transform group-hover:scale-150" />
            {config?.tagline && <span className="hidden truncate text-xs text-muted-foreground lg:inline">{config.tagline}</span>}
          </Link>
          <nav className="ml-auto hidden items-center gap-0.5 md:flex">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                data-testid={`link-nav-${n.label.toLowerCase().replace(/\s/g, "-")}`}
                className={cn(
                  "relative rounded-[4px] px-3 py-1.5 text-sm font-medium transition-colors",
                  isActive(loc, n.href) ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {n.label}
                {isActive(loc, n.href) && <span className="absolute inset-x-3 -bottom-[13px] h-[2px] bg-primary" />}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5 md:ml-2">
            <button
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              data-testid="button-toggle-theme"
              aria-label="Toggle theme"
              className="grid h-9 w-9 place-items-center rounded-[5px] border text-muted-foreground transition-colors hover:border-primary hover:text-primary"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <SettingsMenu />
            {auth.isAuthenticated && (
              <button onClick={auth.logout} data-testid="button-logout-user" aria-label="Log out" title={auth.user?.email ? `Log out ${auth.user.email}` : "Log out"} className="grid h-9 w-9 place-items-center rounded-[5px] border text-muted-foreground transition-colors hover:border-primary hover:text-primary">
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {config && config.demo_count > 0 && (
        <div className="border-b bg-primary/10" data-testid="banner-demo">
          <div className="mx-auto max-w-6xl px-4 py-1.5 text-[11px] text-foreground/80">
            <span className="num mr-2 font-bold uppercase tracking-widest text-primary">Demo</span>
            {config.demo_count} records on this site are fictional and labeled. They exist to show how the ledger works.
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-10">{children}</main>

      <footer className="mx-auto max-w-6xl border-t px-4 py-8 text-xs text-muted-foreground">
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
          <span>
            {config?.name} · Phase {config?.phase ?? 2}. Manual prices are labeled; verified historical prices include their source. Results are graded manually.
          </span>
          <Link href="/methodology" className="hover:text-primary" data-testid="link-footer-methodology">
            How records are kept
          </Link>
        </div>
      </footer>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
        {NAV.map((n) => {
          const on = isActive(loc, n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              data-testid={`link-tab-${n.label.toLowerCase().replace(/\s/g, "-")}`}
              className={cn("flex flex-col items-center gap-1 py-2.5 text-[10px] font-semibold uppercase tracking-wider transition-colors", on ? "text-primary" : "text-muted-foreground")}
            >
              <n.icon className="h-4 w-4" />
              {n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** The Set the Edge "SE" mark. Same drawing as BrandLogo in lib/brand. */
function SuiteMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <g transform="translate(5 0) skewX(-14)" fill="currentColor">
        <rect x="3" y="9" width="15.5" height="5" />
        <rect x="3" y="9" width="5" height="13.5" />
        <rect x="3" y="17.5" width="15.5" height="5" />
        <rect x="13.5" y="17.5" width="5" height="13.5" />
        <rect x="3" y="26" width="15.5" height="5" />
        <rect x="21.5" y="9" width="15.5" height="5" fill="hsl(var(--primary))" />
        <rect x="21.5" y="17.5" width="13" height="5" />
        <rect x="21.5" y="26" width="15.5" height="5" />
      </g>
    </svg>
  );
}
