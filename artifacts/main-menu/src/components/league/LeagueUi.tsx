import { Children, isValidElement, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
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
interface PillOption { value: string; label: string }
function optionsOf(children: ReactNode): PillOption[] {
  const out: PillOption[] = [];
  const walk = (node: ReactNode) => Children.forEach(node, (child) => {
    if (!isValidElement(child)) return;
    const props = child.props as { value?: unknown; children?: ReactNode };
    if (child.type === "option") out.push({ value: String(props.value ?? ""), label: Children.toArray(props.children).join("") });
    else walk(props.children);
  });
  walk(children);
  return out;
}

/**
 * A pill-shaped dropdown whose list is rounded too. Options are passed as <option> children.
 * The browser's own select stays in the page, hidden, so forms and tests keep working with it.
 */
export function PillSelect({ label, value, onChange, children, testId, className = "" }: {
  label: string; value: string; onChange: (value: string) => void; children: ReactNode; testId?: string; className?: string;
}) {
  const options = optionsOf(children);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.value === value);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const show = () => { setActive(Math.max(0, options.findIndex((option) => option.value === value))); setOpen(true); };
  const pick = (option: PillOption | undefined) => { if (option) onChange(option.value); setOpen(false); };
  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") { setOpen(false); return; }
    if (!open) { if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) { event.preventDefault(); show(); } return; }
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(options.length - 1, index + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); }
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pick(options[active]); }
    else if (event.key === "Tab") setOpen(false);
  };
  return (
    <div ref={root} className={`relative inline-block max-w-full ${className}`}>
      <select aria-label={label} aria-hidden="true" tabIndex={-1} data-testid={testId} value={value} onChange={event => onChange(event.target.value)} className="sr-only">
        {children}
      </select>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}
        className="flex h-9 w-full max-w-[13rem] items-center gap-2 rounded-full border border-border bg-card pl-3.5 pr-2.5 text-sm font-medium text-foreground transition-colors hover:border-primary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <span className="sr-only">{label}: </span>
        <span className="min-w-0 flex-1 truncate text-left">{current?.label ?? ""}</span>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul role="listbox" aria-label={`${label} options`} className="absolute right-0 z-40 mt-1.5 max-h-72 min-w-full overflow-y-auto rounded-2xl border border-border bg-card p-1 shadow-xl">
          {options.map((option, index) => (
            <li key={option.value} role="option" aria-selected={option.value === value}
              onMouseEnter={() => setActive(index)} onMouseDown={(event) => { event.preventDefault(); pick(option); }}
              className={`cursor-pointer whitespace-nowrap rounded-xl px-3 py-2 text-sm ${index === active ? "bg-muted text-foreground" : "text-foreground"} ${option.value === value ? "font-semibold text-primary" : ""}`}>
              {option.label}
            </li>
          ))}
        </ul>
      )}
    </div>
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
