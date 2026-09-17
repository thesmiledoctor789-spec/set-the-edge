import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@clerk/react";

// ── Response shapes (mirror /api/admin/analytics/*) ──────────────────────────
interface Summary {
  uniqueVisitors: number;
  guestVisitors: number;
  loggedInVisitors: number;
  newAccounts: number;
  founderAccounts: number;
  premiumAccounts: number;
  guestToAccountConversionRate: number;
  convertedGuests: number;
}

interface SourceRow {
  source: string;
  visitors: number;
  toolUsers: number;
  draftsStarted: number;
  accounts: number;
  founders: number;
  conversionRate: number;
}

interface ToolRow {
  tool: string;
  visitors: number;
  guestVisitors: number;
  authenticatedVisitors: number;
  convertedVisitors: number;
  guestToAccountConversionRate: number;
}

interface FunnelStage {
  stage: string;
  visitors: number;
}

interface Behavior {
  guestSessions: number;
  returningGuestSessions: number;
  avgSessionsPerVisitor: number;
  draftStarts: number;
  draftCompletions: number;
  recommendationViewed: number;
  signupPrompts: number;
  conversions: number;
  feedbackSubmitted: number;
  avgSessionDurationSeconds: number;
}

// ── Date range presets ────────────────────────────────────────────────────
type RangePreset = "today" | "yesterday" | "7d" | "30d" | "all" | "custom";

/** Local-date start-of-day helper (ET-agnostic; uses the admin's local zone). */
function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}
/** yyyy-mm-dd for a local Date (for <input type=date> values). */
function toDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Compute {from,to} ISO strings for a preset from the client's local clock. */
function rangeFor(
  preset: RangePreset,
  customFrom: string,
  customTo: string,
): { from: string | null; to: string | null } {
  const now = new Date();
  switch (preset) {
    case "today":
      return { from: startOfDay(now).toISOString(), to: endOfDay(now).toISOString() };
    case "yesterday": {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      return { from: startOfDay(y).toISOString(), to: endOfDay(y).toISOString() };
    }
    case "7d": {
      const f = new Date(now);
      f.setDate(f.getDate() - 6);
      return { from: startOfDay(f).toISOString(), to: endOfDay(now).toISOString() };
    }
    case "30d": {
      const f = new Date(now);
      f.setDate(f.getDate() - 29);
      return { from: startOfDay(f).toISOString(), to: endOfDay(now).toISOString() };
    }
    case "custom": {
      const from = customFrom ? startOfDay(new Date(`${customFrom}T00:00:00`)).toISOString() : null;
      const to = customTo ? endOfDay(new Date(`${customTo}T00:00:00`)).toISOString() : null;
      return { from, to };
    }
    case "all":
    default:
      return { from: null, to: null };
  }
}

// ── Formatting helpers ──────────────────────────────────────────────────────
const fmt = (n: number) => n.toLocaleString();
const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
const isRetiredProductValue = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith("vegasvalue");
function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

const STAGE_LABELS: Record<string, string> = {
  visitor_session_started: "Session started",
  tool_viewed: "Tool viewed",
  guest_tool_usage: "Guest tool usage",
  guest_draft_started: "Draft started",
  guest_draft_completed: "Draft completed",
  signup_prompt_shown: "Signup prompt shown",
  account_created: "Account created",
  founder_granted: "Founder granted",
  premium: "Premium",
};

/**
 * Admin-only analytics dashboard: visitor/conversion snapshot, traffic sources,
 * per-tool usage, guest funnel, and guest behaviour — all filterable by a shared
 * date range. Auth/admin gating mirrors the AdminFeedback page.
 */
export function AdminAnalytics() {
  const { getToken, isSignedIn, isLoaded } = useAuth();
  const [forbidden, setForbidden] = useState(false);

  // Shared date filter.
  const [preset, setPreset] = useState<RangePreset>("30d");
  const [customFrom, setCustomFrom] = useState(() => toDateInput(new Date()));
  const [customTo, setCustomTo] = useState(() => toDateInput(new Date()));
  const range = useMemo(
    () => rangeFor(preset, customFrom, customTo),
    [preset, customFrom, customTo],
  );

  // Funnel source filter.
  const [funnelSource, setFunnelSource] = useState("");

  // Section state.
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryState, setSummaryState] = useState<Sect>({ loading: true, error: null });
  const [sources, setSources] = useState<SourceRow[] | null>(null);
  const [sourcesState, setSourcesState] = useState<Sect>({ loading: true, error: null });
  const [tools, setTools] = useState<ToolRow[] | null>(null);
  const [toolsState, setToolsState] = useState<Sect>({ loading: true, error: null });
  const [funnel, setFunnel] = useState<FunnelStage[] | null>(null);
  const [funnelState, setFunnelState] = useState<Sect>({ loading: true, error: null });
  const [behavior, setBehavior] = useState<Behavior | null>(null);
  const [behaviorState, setBehaviorState] = useState<Sect>({ loading: true, error: null });
  const visibleSources = useMemo(
    () => sources?.filter((row) => !isRetiredProductValue(row.source)) ?? null,
    [sources],
  );
  const visibleTools = useMemo(
    () => tools?.filter((row) => !isRetiredProductValue(row.tool)) ?? null,
    [tools],
  );

  const api = useCallback(
    async (path: string) => {
      const token = await getToken();
      const res = await fetch(`/api/admin/analytics${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        throw new Error("Forbidden");
      }
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
      return body;
    },
    [getToken],
  );

  /** Build the ?from&to query string from the current range. */
  const rangeQuery = useCallback(
    (extra?: Record<string, string>) => {
      const p = new URLSearchParams();
      if (range.from) p.set("from", range.from);
      if (range.to) p.set("to", range.to);
      if (extra) for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
      const s = p.toString();
      return s ? `?${s}` : "";
    },
    [range],
  );

  // Fetch the range-scoped sections (all but funnel, which also depends on source).
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let cancelled = false;
    const q = rangeQuery();

    const load = <T,>(
      path: string,
      setData: (v: T) => void,
      setState: (s: Sect) => void,
      pick: (b: any) => T,
    ) => {
      setState({ loading: true, error: null });
      api(path)
        .then((b) => {
          if (cancelled) return;
          setData(pick(b));
          setState({ loading: false, error: null });
        })
        .catch((e) => {
          if (cancelled || e.message === "Forbidden") return;
          setState({ loading: false, error: e.message });
        });
    };

    load<Summary>(`/summary${q}`, setSummary, setSummaryState, (b) => b);
    load<SourceRow[]>(`/sources${q}`, setSources, setSourcesState, (b) => b.sources ?? []);
    load<ToolRow[]>(`/tools${q}`, setTools, setToolsState, (b) => b.tools ?? []);
    load<Behavior>(`/behavior${q}`, setBehavior, setBehaviorState, (b) => b);

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn, rangeQuery]);

  // Fetch the funnel separately (depends on range + source filter).
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let cancelled = false;
    setFunnelState({ loading: true, error: null });
    api(`/funnel${rangeQuery(funnelSource ? { source: funnelSource } : undefined)}`)
      .then((b) => {
        if (cancelled) return;
        setFunnel(b.funnel ?? []);
        setFunnelState({ loading: false, error: null });
      })
      .catch((e) => {
        if (cancelled || e.message === "Forbidden") return;
        setFunnelState({ loading: false, error: e.message });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn, rangeQuery, funnelSource]);

  if (!isLoaded) return null;
  if (!isSignedIn || forbidden) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center text-center">
        <h2 className="font-display text-2xl font-bold text-foreground">Admin access required</h2>
        <p className="mt-2 text-muted-foreground">This page is only available to the site admin.</p>
      </div>
    );
  }

  const selectCls =
    "rounded-lg border border-border/60 bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary";

  return (
    <div className="w-full max-w-6xl mx-auto px-4 pb-20 pt-10 sm:px-6">
      <h1 className="font-display text-2xl font-extrabold text-foreground">Analytics</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Visitor acquisition, conversion, and guest engagement.
      </p>

      {/* Shared date filter */}
      <div className="mt-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Date range
          </label>
          <select
            value={preset}
            onChange={(e) => setPreset(e.target.value as RangePreset)}
            className={`mt-1 ${selectCls}`}
            data-testid="analytics-range"
          >
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="all">All Time</option>
            <option value="custom">Custom range</option>
          </select>
        </div>
        {preset === "custom" && (
          <>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                From
              </label>
              <input
                type="date"
                value={customFrom}
                max={customTo}
                onChange={(e) => setCustomFrom(e.target.value)}
                className={`mt-1 ${selectCls}`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                To
              </label>
              <input
                type="date"
                value={customTo}
                min={customFrom}
                onChange={(e) => setCustomTo(e.target.value)}
                className={`mt-1 ${selectCls}`}
              />
            </div>
          </>
        )}
      </div>

      {/* (a) Metric cards */}
      <Section title="Overview" state={summaryState}>
        {summary && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <MetricCard label="Unique Visitors" value={fmt(summary.uniqueVisitors)} />
            <MetricCard label="Guest Visitors" value={fmt(summary.guestVisitors)} />
            <MetricCard label="Logged-in Visitors" value={fmt(summary.loggedInVisitors)} />
            <MetricCard label="New Accounts" value={fmt(summary.newAccounts)} />
            <MetricCard label="Founders" value={fmt(summary.founderAccounts)} />
            <MetricCard label="Premium" value={fmt(summary.premiumAccounts)} />
            <MetricCard
              label="Guest → Account"
              value={pct(summary.guestToAccountConversionRate)}
              sub={`${fmt(summary.convertedGuests)} converted`}
            />
          </div>
        )}
      </Section>

      {/* (b) Traffic Sources */}
      <Section title="Traffic Sources" state={sourcesState} empty={!visibleSources?.length}>
        {visibleSources && visibleSources.length > 0 && (
          <div className="overflow-x-auto rounded-2xl border border-border/60">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <Th>Source</Th>
                  <Th right>Visitors</Th>
                  <Th right>Tool Users</Th>
                  <Th right>Drafts Started</Th>
                  <Th right>Accounts</Th>
                  <Th right>Founders</Th>
                  <Th right>Conversion</Th>
                </tr>
              </thead>
              <tbody>
                {visibleSources.map((s) => (
                  <tr key={s.source} className="border-b border-border/30 last:border-0">
                    <Td className="font-medium text-foreground">{s.source}</Td>
                    <Td right>{fmt(s.visitors)}</Td>
                    <Td right>{fmt(s.toolUsers)}</Td>
                    <Td right>{fmt(s.draftsStarted)}</Td>
                    <Td right>{fmt(s.accounts)}</Td>
                    <Td right>{fmt(s.founders)}</Td>
                    <Td right className="text-primary">{pct(s.conversionRate)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* (c) Tool Usage */}
      <Section title="Tool Usage" state={toolsState} empty={!visibleTools?.length}>
        {visibleTools && visibleTools.length > 0 && (
          <div className="overflow-x-auto rounded-2xl border border-border/60">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <Th>Tool</Th>
                  <Th right>Visitors</Th>
                  <Th right>Guest</Th>
                  <Th right>Authenticated</Th>
                  <Th right>Converted</Th>
                  <Th right>Conversion</Th>
                </tr>
              </thead>
              <tbody>
                {visibleTools.map((t) => (
                  <tr key={t.tool} className="border-b border-border/30 last:border-0">
                    <Td className="font-medium text-foreground">{t.tool}</Td>
                    <Td right>{fmt(t.visitors)}</Td>
                    <Td right>{fmt(t.guestVisitors)}</Td>
                    <Td right>{fmt(t.authenticatedVisitors)}</Td>
                    <Td right>{fmt(t.convertedVisitors)}</Td>
                    <Td right className="text-primary">{pct(t.guestToAccountConversionRate)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* (d) Guest Funnel */}
      <Section
        title="Guest Funnel"
        state={funnelState}
        empty={!funnel?.length}
        headerRight={
          <select
            value={funnelSource}
            onChange={(e) => setFunnelSource(e.target.value)}
            className={selectCls}
            data-testid="analytics-funnel-source"
          >
            <option value="">All sources</option>
            {(visibleSources ?? []).map((s) => (
              <option key={s.source} value={s.source}>
                {s.source}
              </option>
            ))}
          </select>
        }
      >
        {funnel && funnel.length > 0 && (
          <div className="space-y-2">
            {funnel.map((stage, i) => {
              const top = funnel[0]?.visitors ?? 0;
              const prev = i > 0 ? funnel[i - 1].visitors : stage.visitors;
              const dropOff = prev > 0 ? 1 - stage.visitors / prev : 0;
              const widthPct = top > 0 ? (stage.visitors / top) * 100 : 0;
              return (
                <div
                  key={stage.stage}
                  className="rounded-xl border border-border/50 bg-secondary/20 p-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-foreground">
                      {STAGE_LABELS[stage.stage] ?? stage.stage}
                    </span>
                    <span className="flex items-center gap-3 text-sm">
                      <span className="font-semibold text-foreground">{fmt(stage.visitors)}</span>
                      {i > 0 && (
                        <span className="text-xs text-muted-foreground">
                          −{pct(dropOff)} drop
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-background">
                    <div
                      className="h-full rounded-full bg-primary/70 transition-all"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* (e) Guest Behavior */}
      <Section title="Guest Behavior" state={behaviorState}>
        {behavior && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <MetricCard label="Guest Sessions" value={fmt(behavior.guestSessions)} />
            <MetricCard label="Returning Sessions" value={fmt(behavior.returningGuestSessions)} />
            <MetricCard
              label="Avg Sessions / Visitor"
              value={behavior.avgSessionsPerVisitor.toFixed(1)}
            />
            <MetricCard label="Draft Starts" value={fmt(behavior.draftStarts)} />
            <MetricCard label="Draft Completions" value={fmt(behavior.draftCompletions)} />
            <MetricCard label="Recommendation Views" value={fmt(behavior.recommendationViewed)} />
            <MetricCard label="Signup Prompts" value={fmt(behavior.signupPrompts)} />
            <MetricCard label="Conversions" value={fmt(behavior.conversions)} />
            <MetricCard label="Feedback Submitted" value={fmt(behavior.feedbackSubmitted)} />
            <MetricCard
              label="Avg Session Duration"
              value={duration(behavior.avgSessionDurationSeconds)}
            />
          </div>
        )}
      </Section>
    </div>
  );
}

// ── Small presentational helpers ─────────────────────────────────────────────
interface Sect {
  loading: boolean;
  error: string | null;
}

function Section({
  title,
  state,
  empty,
  headerRight,
  children,
}: {
  title: string;
  state: Sect;
  empty?: boolean;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-foreground">{title}</h2>
        {headerRight}
      </div>
      {state.loading ? (
        <p className="rounded-2xl border border-border/40 py-8 text-center text-sm text-muted-foreground">
          Loading…
        </p>
      ) : state.error ? (
        <p className="rounded-2xl border border-red-500/30 py-8 text-center text-sm text-red-400">
          {state.error}
        </p>
      ) : empty ? (
        <p className="rounded-2xl border border-border/40 py-8 text-center text-sm text-muted-foreground">
          No data for this range.
        </p>
      ) : (
        children
      )}
    </section>
  );
}

function MetricCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border/50 bg-secondary/20 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1.5 font-display text-2xl font-extrabold text-foreground">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return <th className={`px-4 py-3 font-semibold ${right ? "text-right" : ""}`}>{children}</th>;
}

function Td({
  children,
  right,
  className = "",
}: {
  children: React.ReactNode;
  right?: boolean;
  className?: string;
}) {
  return (
    <td className={`px-4 py-3 text-muted-foreground ${right ? "text-right" : ""} ${className}`}>
      {children}
    </td>
  );
}
