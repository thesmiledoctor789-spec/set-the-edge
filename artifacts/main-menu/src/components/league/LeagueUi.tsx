import type { ReactNode } from "react";
import { UpgradePrompt, useEntitlements } from "@workspace/access";

/** Shared building blocks so every League Hub tab looks and reads the same. */

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-border/60 bg-card shadow-sm ${className}`}>{children}</section>;
}

export function TabHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h2 className="font-display text-2xl font-bold tracking-tight text-foreground">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/70 bg-muted/10 px-6 py-12 text-center">
      {icon && <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-muted/40 text-muted-foreground">{icon}</div>}
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      {children && <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}

export function YouBadge() {
  return <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">You</span>;
}

/** Native select styled to match the rest of the page. */
export function PillSelect({ label, value, onChange, children, testId }: {
  label: string; value: string; onChange: (value: string) => void; children: ReactNode; testId?: string;
}) {
  return (
    <select aria-label={label} data-testid={testId} value={value} onChange={event => onChange(event.target.value)}
      className="h-9 max-w-[11rem] truncate rounded-full border border-border bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:border-primary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      {children}
    </select>
  );
}

export const selectedTeamIdOf = (overview: { league: { access?: { selectedTeamId?: string | null; selectedTeam?: { id: string } | null } | null } }) =>
  overview.league.access?.selectedTeamId || overview.league.access?.selectedTeam?.id || null;

export function shortDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;
}

/** One quiet credit for the player values used across League Hub. */
export function ValuesCredit() {
  return (
    <p className="text-center text-xs text-muted-foreground" data-testid="values-credit">
      Player values by{" "}
      <a href="https://statsguyfantasy.com" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">Stats Guy Fantasy</a>
    </p>
  );
}

/** Small Premium teaser, hidden from members who already have it. */
export function PremiumAside({ testId, title, description }: { testId: string; title: string; description: string }) {
  const { isPremium, isFounder, isLoading, isSignedIn, entitlements } = useEntitlements();
  if (isLoading || (isSignedIn && !entitlements) || isPremium || isFounder) return null;
  return (
    <div className="pt-6" data-testid={testId}>
      <UpgradePrompt variant="card" title={title} description={description} href="/premium" ctaLabel="View Premium plans" />
    </div>
  );
}
