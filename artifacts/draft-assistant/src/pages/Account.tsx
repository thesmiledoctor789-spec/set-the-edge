import { useState, useEffect, useMemo, useCallback } from "react";
import { useUser, useClerk, useAuth } from "@clerk/react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  User, Mail, Lock, ChevronRight, LogIn,
  CloudUpload, BarChart2, Users, TrendingUp, RefreshCw, MessageSquare, Trash2,
  CreditCard, Sparkles, Check, ExternalLink, CheckCircle2,
  ClipboardList, Trophy, ArrowUpRight, Star, ThumbsDown, Pencil,
} from "lucide-react";
import {
  readRedraftLeagues, readRedraftProfiles, readRedraftArchivedDrafts, readSeasonPredictions,
  type RedraftLeagueSummary, type RedraftProfileSummary, type RedraftTemplateSummary,
} from "@/lib/crossAppData";
import { useEntitlements, FounderBadge, track, PREMIUM_FEATURES, PRICING } from "@workspace/access";
import { useAdpData, useAdpMeta, type AdpPlayer } from "@/hooks/use-draft-api";
import { getDraftHistory, deleteDraftFromHistory, restoreDraftToHistory, formatDraftAge, type DraftHistoryEntry } from "@/lib/draftHistory";
import { useToast } from "@/hooks/use-toast";
import { Navbar } from "@/components/layout/Navbar";

interface DraftPick {
  position: string;
  round: number;
  pick?: number;
  playerName?: string;
}

interface DraftStateRequest {
  picks: DraftPick[];
  currentRound: number;
  draftPosition: number;
  totalTeams: number;
  totalRounds: number;
}

// ── Types ──────────────────────────────────────────────────────────────────────

type LoadedDraft = {
  id: string;
  meta: DraftHistoryEntry;
  state: DraftStateRequest | null;
  source: "local" | "cloud";
};

type ExposureEntry = {
  name: string;
  position: string;
  team: string | null;
  count: number;
  pct: number;
};

type StackEntry = {
  team: string;
  players: string[];
  positions: string[];
  count: number;
  pct: number;
};

// ── Utilities ──────────────────────────────────────────────────────────────────

function parsePickerName(raw: string): string {
  const idx = raw.indexOf(" - ");
  return idx !== -1 ? raw.slice(idx + 3) : raw;
}

function isNamedPick(playerName: string | undefined): boolean {
  if (!playerName) return false;
  const name = parsePickerName(playerName);
  return !!name && !/^(QB|RB|WR|TE)\d*$/.test(name.trim());
}

/** Strip Jr./Sr./II/III/IV/V suffixes so old-name picks match new ADP entries. */
function normalizeName(name: string): string {
  return name.trim().replace(/\s+(Jr\.?|Sr\.?|I{2,3}|IV|V)$/i, "").toLowerCase();
}

function computeBuild(picks: DraftPick[]): string {
  const counts = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of picks) {
    if (p.position in counts) counts[p.position as keyof typeof counts]++;
  }
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([pos, n]) => `${n}${pos}`)
    .join(" ");
}

function getDraftLabel(picks: DraftPick[]): string {
  const named = picks.filter(p => isNamedPick(p.playerName));
  const names = named.slice(0, 2).map(p => {
    const full = parsePickerName(p.playerName!).trim();
    const parts = full.split(/\s+/);
    return parts[parts.length - 1];
  });
  return names.join(", ");
}

function computeExposure(
  drafts: LoadedDraft[],
  playerMap: Map<string, AdpPlayer>
): ExposureEntry[] {
  const valid = drafts.filter(d => d.state && d.state.picks.length > 0);
  if (valid.length === 0) return [];

  const counts = new Map<string, { count: number; position: string; team: string | null }>();
  for (const draft of valid) {
    const seen = new Set<string>();
    for (const pick of draft.state!.picks) {
      if (!isNamedPick(pick.playerName)) continue;
      const name = parsePickerName(pick.playerName!);
      if (seen.has(name)) continue;
      seen.add(name);
      const adp = playerMap.get(name.toLowerCase());
      const entry = counts.get(name) ?? { count: 0, position: pick.position, team: adp?.team ?? null };
      entry.count++;
      counts.set(name, entry);
    }
  }

  return Array.from(counts.entries())
    .map(([name, data]) => ({
      name,
      position: data.position,
      team: data.team,
      count: data.count,
      pct: Math.round((data.count / valid.length) * 100),
    }))
    .sort((a, b) => b.count - a.count);
}

function computeStacks(
  drafts: LoadedDraft[],
  playerMap: Map<string, AdpPlayer>
): StackEntry[] {
  const valid = drafts.filter(d => d.state && d.state.picks.length > 0);
  if (valid.length === 0) return [];

  const stackMap = new Map<string, { team: string; players: string[]; positions: string[]; count: number }>();

  for (const draft of valid) {
    const teamPicks = new Map<string, Array<{ name: string; position: string }>>();
    for (const pick of draft.state!.picks) {
      if (!isNamedPick(pick.playerName)) continue;
      const name = parsePickerName(pick.playerName!);
      const adp = playerMap.get(name.toLowerCase());
      if (!adp?.team || adp.team === "FA") continue;
      const arr = teamPicks.get(adp.team) ?? [];
      arr.push({ name, position: pick.position });
      teamPicks.set(adp.team, arr);
    }

    for (const [team, picks] of teamPicks) {
      if (picks.length < 2) continue;
      const sorted = [...picks].sort((a, b) => a.name.localeCompare(b.name));
      const key = `${team}:${sorted.map(p => p.name).join("|")}`;
      const existing = stackMap.get(key);
      if (existing) {
        existing.count++;
      } else {
        stackMap.set(key, { team, players: sorted.map(p => p.name), positions: sorted.map(p => p.position), count: 1 });
      }
    }
  }

  return Array.from(stackMap.values())
    .map(s => ({ ...s, pct: Math.round((s.count / valid.length) * 100) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);
}

// ── Position colours ───────────────────────────────────────────────────────────

const POS_BG: Record<string, string> = {
  QB: "bg-violet-500/15 text-violet-400",
  RB: "bg-green-500/15 text-green-400",
  WR: "bg-orange-500/15 text-orange-400",
  TE: "bg-blue-500/15 text-blue-400",
};

function PosBadge({ pos }: { pos: string }) {
  return (
    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${POS_BG[pos] ?? "bg-secondary text-muted-foreground"}`}>
      {pos}
    </span>
  );
}

// ── Draft History Item ─────────────────────────────────────────────────────────

function DraftHistoryItem({ draft, onDelete }: { draft: LoadedDraft; onDelete: (draft: LoadedDraft) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const [ar, setAr] = useState<number | null>(null);
  const [arLoading, setArLoading] = useState(false);

  const state = draft.state;
  const build = state ? computeBuild(state.picks) : " ";
  const draftLabel = state ? getDraftLabel(state.picks) : "";

  const fetchAr = useCallback(async () => {
    if (!state || state.picks.length === 0) return;
    setArLoading(true);
    try {
      const res = await fetch("/api/draft/filter-advance-rate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          picks: state.picks.map(p => ({ position: p.position, round: p.round })),
          currentRound: state.picks.length,
          totalRounds: state.totalRounds,
        }),
      });
      const data = await res.json();
      setAr(Math.round(data.advanceRate * 100 * 10) / 10);
    } catch { /* ignore */ }
    setArLoading(false);
  }, [state]);

  useEffect(() => {
    if (isOpen && ar === null && !arLoading) fetchAr();
  }, [isOpen, fetchAr, ar, arLoading]);

  const namedPicks = state?.picks.filter(p => isNamedPick(p.playerName)) ?? [];

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm("Delete this draft? It cannot be recovered.")) {
      onDelete(draft);
    }
  };

  return (
    <div className="border border-border/40 rounded-xl overflow-hidden">
      <div className="flex items-center">
        <button
          onClick={() => setIsOpen(o => !o)}
          className="flex-1 flex items-center gap-3 px-4 py-3 hover:bg-secondary/30 transition-colors min-w-0"
        >
          <ChevronRight className={`w-4 h-4 text-muted-foreground shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} />
          <div className="flex-1 text-left min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-foreground">
                {draftLabel || "(unnamed draft)"}
              </span>
              {draft.source === "cloud" && (
                <span className="text-[9px] bg-primary/15 text-primary px-1.5 py-0.5 rounded font-bold uppercase tracking-wider">cloud</span>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground/50">
              {draft.meta.picksCount}/{state?.totalRounds ?? 18} picks
              {build ? ` · ${build}` : ""}
              {" · "}{formatDraftAge(draft.meta.startedAt)}
            </span>
          </div>
          <div className="shrink-0 text-right">
            {isOpen ? (
              arLoading ? (
                <RefreshCw className="w-3.5 h-3.5 text-muted-foreground/40 animate-spin" />
              ) : ar !== null ? (
                <span className={`text-sm font-bold font-display ${ar >= 20 ? "text-success" : ar >= 16.67 ? "text-primary" : "text-muted-foreground"}`}>
                  {ar.toFixed(1)}%
                </span>
              ) : null
            ) : (
              <span className="text-[11px] text-muted-foreground/40">{draft.meta.picksCount}pk</span>
            )}
          </div>
        </button>
        <button
          onClick={handleDelete}
          className="px-3 py-3 text-muted-foreground/30 hover:text-destructive hover:bg-destructive/10 transition-colors shrink-0"
          title="Delete draft"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden border-t border-border/30"
          >
            <div className="px-4 py-3 space-y-1">
              {namedPicks.length > 0 ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                  {namedPicks.map((pick, i) => (
                    <div key={i} className="flex items-center gap-1.5 py-1 min-w-0">
                      <PosBadge pos={pick.position} />
                      <span className="text-xs text-foreground truncate flex-1">{parsePickerName(pick.playerName ?? "")}</span>
                      <span className="text-[10px] text-muted-foreground/35 shrink-0 ml-1">R{pick.round}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground/40 text-center py-2">No named players in this draft</p>
              )}
              {ar !== null && (
                <div className="mt-2 pt-2 border-t border-border/20 flex items-center justify-between">
                  <span className="text-[11px] text-muted-foreground/50 uppercase tracking-wider">Advance Rate</span>
                  <div className="flex items-center gap-2">
                    <span className={`text-sm font-bold font-display ${ar >= 20 ? "text-success" : ar >= 16.67 ? "text-primary" : "text-muted-foreground"}`}>
                      {ar.toFixed(1)}%
                    </span>
                    <span className="text-[10px] text-muted-foreground/35">vs 16.7% base</span>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Exposure Tab ───────────────────────────────────────────────────────────────

function ExposureTab({ exposure, totalDrafts }: { exposure: ExposureEntry[]; totalDrafts: number }) {
  const [limit, setLimit] = useState(20);

  if (exposure.length === 0) {
    return (
      <div className="text-center py-10 text-muted-foreground/50 text-sm">
        No named player picks found across your drafts yet.
      </div>
    );
  }

  const shown = exposure.slice(0, limit);

  return (
    <div className="space-y-1.5">
      {shown.map(entry => (
        <div key={entry.name} className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-secondary/30 transition-colors">
          <PosBadge pos={entry.position} />
          <div className="flex-1 min-w-0">
            <span className="text-sm font-medium text-foreground truncate block">{entry.name}</span>
            {entry.team && <span className="text-[10px] text-muted-foreground/50 uppercase tracking-wider">{entry.team}</span>}
          </div>
          <div className="shrink-0 text-right">
            <div className="text-sm font-bold text-foreground">{entry.pct}%</div>
            <div className="text-[10px] text-muted-foreground/40">{entry.count}/{totalDrafts}</div>
          </div>
          <div className="w-16 h-1.5 bg-secondary rounded-full overflow-hidden shrink-0">
            <div
              className="h-full bg-primary rounded-full"
              style={{ width: `${Math.min(entry.pct, 100)}%` }}
            />
          </div>
        </div>
      ))}
      {exposure.length > limit && (
        <button
          onClick={() => setLimit(l => l + 20)}
          className="w-full text-xs text-muted-foreground/50 hover:text-muted-foreground py-2 transition-colors"
        >
          Show {Math.min(20, exposure.length - limit)} more
        </button>
      )}
    </div>
  );
}

// ── Stacks Tab ─────────────────────────────────────────────────────────────────

function StacksTab({ stacks, totalDrafts }: { stacks: StackEntry[]; totalDrafts: number }) {
  if (stacks.length === 0) {
    return (
      <div className="text-center py-10 text-muted-foreground/50 text-sm">
        No team stacks found. Name your picks to track stacks.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {stacks.map((stack, i) => (
        <div key={i} className="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-secondary/30 transition-colors">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span className="text-xs font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded uppercase tracking-wider">{stack.team}</span>
              {stack.positions.map((pos, j) => (
                <PosBadge key={j} pos={pos} />
              ))}
            </div>
            <div className="space-y-0.5">
              {stack.players.map((name, j) => (
                <p key={j} className="text-sm text-foreground truncate">{name}</p>
              ))}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-sm font-bold text-foreground">{stack.pct}%</div>
            <div className="text-[10px] text-muted-foreground/40">{stack.count}/{totalDrafts}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Admin Inbox ────────────────────────────────────────────────────────────────

type UserRow = {
  clerk_user_id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  first_seen_at: string;
  last_seen_at: string;
  draft_count: number;
};

const BASE_ADMIN = "";

function AdminInbox() {
  const { getToken, userId } = useAuth();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) return; // wait until Clerk has a real userId
    let cancelled = false;
    async function load() {
      // Retry getting the token up to 3 times — Clerk may need a moment after mount
      let token: string | null = null;
      for (let i = 0; i < 3 && !token; i++) {
        token = await getToken();
        if (!token && i < 2) await new Promise(r => setTimeout(r, 500));
      }
      if (!token) { setIsAdmin(false); setLoading(false); return; }
      const usersRes = await fetch(`${BASE_ADMIN}/api/feedback/users`, {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (cancelled) return;
      if (usersRes.status === 403 || usersRes.status === 401) { setIsAdmin(false); setLoading(false); return; }
      setIsAdmin(true);
      const usersData = usersRes.ok ? await usersRes.json() : { users: [] };
      if (!cancelled) {
        setUsers(usersData.users ?? []);
        setLoading(false);
      }
    }
    load().catch(() => { setIsAdmin(false); setLoading(false); });
    return () => { cancelled = true; };
  }, [userId]);

  if (!isAdmin || loading) return null;

  return (
    <div className="glass-panel rounded-2xl overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border/40">
        <h2 className="text-sm font-display font-bold text-foreground flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-primary" />
          Admin
        </h2>
        <a
          href="/admin/feedback"
          className="px-3 py-1 rounded-md text-xs font-medium text-primary bg-primary/15 hover:bg-primary/25 transition-colors"
          data-testid="link-admin-feedback"
        >
          Open feedback inbox →
        </a>
      </div>

      <div className="p-4 space-y-3 max-h-96 overflow-y-auto">
        {(
          users.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground/50 py-6">No registered users yet.</p>
          ) : (
            users.map(u => (
              <div key={u.clerk_user_id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-secondary/30 transition-colors">
                <div className="w-7 h-7 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
                  <span className="text-xs font-bold text-primary">
                    {(u.first_name?.[0] ?? u.email?.[0] ?? "?").toUpperCase()}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">
                    {u.first_name || u.last_name ? `${u.first_name ?? ""} ${u.last_name ?? ""}`.trim() : u.email ?? "Unknown"}
                  </p>
                  <p className="text-[10px] text-muted-foreground/50">
                    Joined {new Date(u.first_seen_at).toLocaleDateString()} · {u.draft_count} draft{u.draft_count !== 1 ? "s" : ""}
                  </p>
                </div>
              </div>
            ))
          )
        )}
      </div>
    </div>
  );
}

// ── Plan & Billing Section ───────────────────────────────────────────────────

type BillingConfig = {
  product: string;
  monthly: { priceId: string; amount: number };
  annual: { priceId: string; amount: number };
};

type Invoice = {
  id: string;
  number: string | null;
  status: string;
  amountPaid: number;
  currency: string;
  /** ISO 8601 date string from the API (serialized server-side), or null. */
  created: string | null;
  hostedInvoiceUrl: string | null;
};

function formatCurrency(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: (currency || "usd").toUpperCase(),
    }).format(amountMinor / 100);
  } catch {
    return `$${(amountMinor / 100).toFixed(2)}`;
  }
}

function formatDate(input: string | number | null | undefined): string {
  if (input == null) return "—";
  // Numbers are Unix seconds (Stripe convention); strings are ISO 8601.
  const d = typeof input === "number" ? new Date(input * 1000) : new Date(input);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Free-tier view: what Premium unlocks + upgrade buttons. */
function FreePlanCard() {
  const { getToken } = useAuth();
  const [busy, setBusy] = useState<"monthly" | "annual" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const startCheckout = useCallback(
    async (tier: "monthly" | "annual") => {
      track("upgrade_clicked", { source: "account" });
      setError(null);
      setBusy(tier);
      try {
        const cfgRes = await fetch("/api/billing/config");
        if (!cfgRes.ok) throw new Error("Couldn't load pricing.");
        const cfg = (await cfgRes.json()) as BillingConfig;
        const priceId = tier === "monthly" ? cfg.monthly.priceId : cfg.annual.priceId;

        const token = await getToken();
        const res = await fetch("/api/billing/checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ priceId, returnPath: "/account" }),
        });
        if (res.status === 403) throw new Error("Founders already have lifetime Premium.");
        if (res.status === 409) throw new Error("You're already on Premium.");
        if (!res.ok) throw new Error("Couldn't start checkout. Please try again.");
        const { url } = (await res.json()) as { url: string };
        window.location.href = url;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't start checkout. Please try again.");
        setBusy(null);
      }
    },
    [getToken]
  );

  return (
    <div className="glass-panel rounded-2xl p-5 space-y-4" data-testid="section-billing">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-primary" /> Plan &amp; Billing
        </h2>
        <span className="text-xs font-medium text-muted-foreground/70" data-testid="text-current-plan">
          Free plan
        </span>
      </div>

      <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <p className="text-sm font-semibold text-foreground">Set the Edge Premium</p>
            </div>
            <p className="mt-1 text-xs text-muted-foreground/80">
              Build your own ranking sets with tiers, history and exports.
            </p>
          </div>
          <a
            href="/premium"
            className="shrink-0 rounded-lg border border-primary/30 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
            data-testid="link-explore-premium"
          >
            Explore Premium
          </a>
        </div>
        <ul className="space-y-1.5">
          {PREMIUM_FEATURES.map((feature) => (
            <li key={feature} className="flex items-center gap-2 text-xs text-muted-foreground/80">
              <Check className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </div>

      {error && (
        <p className="text-xs text-destructive" data-testid="text-billing-error">{error}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          onClick={() => startCheckout("monthly")}
          disabled={busy !== null}
          data-testid="button-upgrade-monthly"
          className="flex flex-col items-center justify-center gap-0.5 px-4 py-3 rounded-xl bg-secondary/60 hover:bg-secondary transition-colors text-foreground font-medium disabled:opacity-50"
        >
          <span className="text-sm font-bold">{PRICING.monthly.label}<span className="text-xs font-medium text-muted-foreground/70">/mo</span></span>
          <span className="text-[11px] text-muted-foreground/60">
            {busy === "monthly" ? "Redirecting…" : "Monthly"}
          </span>
        </button>
        <button
          onClick={() => startCheckout("annual")}
          disabled={busy !== null}
          data-testid="button-upgrade-annual"
          className="relative flex flex-col items-center justify-center gap-0.5 px-4 py-3 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 transition-colors font-medium disabled:opacity-50"
        >
          <span className="absolute -top-2 right-2 text-[9px] font-bold uppercase tracking-wider bg-primary-foreground/90 text-primary px-1.5 py-0.5 rounded-full">
            Best Value
          </span>
          <span className="text-sm font-bold">{PRICING.annual.label}<span className="text-xs font-medium text-primary-foreground/70">/yr</span></span>
          <span className="text-[11px] text-primary-foreground/80">
            {busy === "annual" ? "Redirecting…" : "Annual"}
          </span>
        </button>
      </div>
    </div>
  );
}

/** Premium-tier view: renewal info, manage billing, invoices. */
function PremiumPlanCard({
  currentPeriodEnd,
  cancelAtPeriodEnd,
}: {
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}) {
  const { getToken } = useAuth();
  const [portalBusy, setPortalBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoicesLoading, setInvoicesLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await getToken();
        const res = await fetch("/api/billing/invoices", {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          cache: "no-store",
        });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { invoices: Invoice[] };
        if (!cancelled) setInvoices(data.invoices ?? []);
      } catch {
        /* ignore — invoices are best-effort */
      } finally {
        if (!cancelled) setInvoicesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getToken]);

  const openPortal = useCallback(async () => {
    setError(null);
    setPortalBusy(true);
    try {
      const token = await getToken();
      const res = await fetch("/api/billing/portal", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ returnPath: "/account" }),
      });
      if (!res.ok) throw new Error("Couldn't open billing portal. Please try again.");
      const { url } = (await res.json()) as { url: string };
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open billing portal. Please try again.");
      setPortalBusy(false);
    }
  }, [getToken]);

  return (
    <div className="glass-panel rounded-2xl p-5 space-y-4" data-testid="section-billing">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-primary" /> Plan &amp; Billing
        </h2>
        <span className="text-xs font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full" data-testid="text-current-plan">
          Premium
        </span>
      </div>

      <div className="rounded-xl bg-secondary/40 p-4 space-y-1">
        {currentPeriodEnd && (
          <p className="text-sm text-foreground" data-testid="text-renewal">
            {cancelAtPeriodEnd ? "Access ends" : "Renews"} on{" "}
            <span className="font-semibold">{formatDate(currentPeriodEnd)}</span>
          </p>
        )}
        {cancelAtPeriodEnd && (
          <p className="text-xs text-amber-400/90" data-testid="text-cancel-note">
            Your subscription is set to cancel at the end of the current period.
          </p>
        )}
      </div>

      {error && (
        <p className="text-xs text-destructive" data-testid="text-billing-error">{error}</p>
      )}

      <button
        onClick={openPortal}
        disabled={portalBusy}
        data-testid="button-manage-billing"
        className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-secondary/60 hover:bg-secondary transition-colors text-sm text-foreground font-medium disabled:opacity-50"
      >
        <CreditCard className="w-4 h-4 text-muted-foreground" />
        {portalBusy ? "Opening…" : "Manage Billing"}
      </button>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-muted-foreground/70 uppercase tracking-wider">Invoices</p>
        {invoicesLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground/50 py-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Loading invoices…
          </div>
        ) : invoices.length === 0 ? (
          <p className="text-xs text-muted-foreground/50 py-2">No invoices yet.</p>
        ) : (
          <div className="space-y-1">
            {invoices.map((inv) => (
              <div
                key={inv.id}
                data-testid={`row-invoice-${inv.id}`}
                className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-secondary/30 transition-colors"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">
                    {inv.number ?? inv.id}
                  </p>
                  <p className="text-[11px] text-muted-foreground/50">
                    {formatDate(inv.created)} · {inv.status}
                  </p>
                </div>
                <span className="text-sm font-semibold text-foreground shrink-0">
                  {formatCurrency(inv.amountPaid, inv.currency)}
                </span>
                {inv.hostedInvoiceUrl && (
                  <a
                    href={inv.hostedInvoiceUrl}
                    target="_blank"
                    rel="noreferrer"
                    data-testid={`link-invoice-${inv.id}`}
                    className="shrink-0 text-muted-foreground/50 hover:text-primary transition-colors"
                    title="View invoice"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Founder-tier view: lifetime premium, no billing. */
function FounderPlanCard() {
  return (
    <div className="glass-panel rounded-2xl p-5 space-y-3" data-testid="section-billing">
      <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
        <CreditCard className="w-4 h-4 text-primary" /> Plan &amp; Billing
      </h2>
      <div className="rounded-xl border border-primary/25 bg-gradient-to-r from-primary/10 to-transparent p-4 space-y-2">
        <FounderBadge size="md" />
        <p className="text-sm font-semibold text-foreground" data-testid="text-current-plan">
          Founding Member • Lifetime Premium
        </p>
        <p className="text-xs text-muted-foreground/70">You'll never be billed.</p>
      </div>
    </div>
  );
}

function PlanBillingSection() {
  const { entitlements, isLoading } = useEntitlements();

  if (isLoading) {
    return (
      <div className="glass-panel rounded-2xl p-5" data-testid="section-billing">
        <div className="flex items-center gap-2 text-sm text-muted-foreground/50">
          <RefreshCw className="w-4 h-4 animate-spin" /> Loading plan…
        </div>
      </div>
    );
  }

  if (!entitlements) return null;

  if (entitlements.isFounder) return <FounderPlanCard />;
  if (entitlements.isPremium) {
    return (
      <PremiumPlanCard
        currentPeriodEnd={entitlements.currentPeriodEnd}
        cancelAtPeriodEnd={entitlements.cancelAtPeriodEnd}
      />
    );
  }
  return <FreePlanCard />;
}

// ── Profile Section ────────────────────────────────────────────────────────────

function ProfileSection() {
  const { user } = useUser();
  const { openUserProfile } = useClerk();

  return (
    <div className="glass-panel rounded-2xl p-5 space-y-4">
      <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
        <User className="w-4 h-4 text-primary" /> Account
      </h2>

      <div className="flex items-center gap-3 px-3 py-2.5 bg-secondary/40 rounded-xl">
        <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
          <span className="text-sm font-bold text-primary">
            {(user?.firstName?.[0] ?? user?.primaryEmailAddress?.emailAddress?.[0] ?? "?").toUpperCase()}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          {user?.firstName && (
            <p className="text-sm font-semibold text-foreground truncate">{user.firstName} {user.lastName ?? ""}</p>
          )}
          <p className="text-xs text-muted-foreground/70 truncate">
            {user?.primaryEmailAddress?.emailAddress ?? "No email"}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => openUserProfile()}
          className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-secondary/60 hover:bg-secondary transition-colors text-sm text-foreground font-medium"
        >
          <Mail className="w-3.5 h-3.5 text-muted-foreground" /> Manage Email
        </button>
        <button
          onClick={() => openUserProfile()}
          className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-secondary/60 hover:bg-secondary transition-colors text-sm text-foreground font-medium"
        >
          <Lock className="w-3.5 h-3.5 text-muted-foreground" /> Change Password
        </button>
      </div>

    </div>
  );
}

// ── Redraft Draft Profiles Section ─────────────────────────────────────────────

/** Re-read a localStorage-backed snapshot whenever another tab writes to
 *  storage or this tab regains focus, so cross-app views don't go stale. */
function useStorageSnapshot<T>(read: () => T): T {
  const [value, setValue] = useState<T>(read);
  useEffect(() => {
    const refresh = () => setValue(read());
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [read]);
  return value;
}

function DraftProfilesSection() {
  const leagues = useStorageSnapshot(readRedraftLeagues);
  const { profiles, templates } = useStorageSnapshot(readRedraftProfiles);
  const archivedDrafts = useStorageSnapshot(readRedraftArchivedDrafts);

  const profileByLeague = useMemo(() => {
    const m = new Map<string, RedraftProfileSummary>();
    for (const p of profiles) m.set(p.leagueId, p);
    return m;
  }, [profiles]);

  const orphanProfiles = profiles.filter(
    (p) => p.leagueId !== "default" && !leagues.some((l) => l.id === p.leagueId)
  );
  const defaultProfile = profileByLeague.get("default");
  const isEmpty =
    leagues.length === 0 && profiles.length === 0 && templates.length === 0 &&
    archivedDrafts.length === 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground/60">
          Saved leagues and draft profiles from the Redraft Assistant on this device.
        </p>
        <a
          href="/redraft"
          className="flex items-center gap-1 text-xs font-medium text-primary hover:text-primary/80 transition-colors shrink-0"
          data-testid="link-open-redraft"
        >
          Open Redraft <ArrowUpRight className="w-3 h-3" />
        </a>
      </div>

      {isEmpty ? (
        <p className="text-center py-10 text-muted-foreground/50 text-sm">
          No redraft leagues or draft profiles saved yet on this device.
        </p>
      ) : (
        <>
          {leagues.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground/70 uppercase tracking-wider">Leagues</p>
              {leagues.map((lg) => {
                const prof = profileByLeague.get(lg.id);
                return (
                  <div key={lg.id} className="border border-border/40 rounded-xl px-4 py-3" data-testid={`row-league-${lg.id}`}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-foreground">{lg.name}</span>
                      {lg.draftInProgress && (
                        <span className="text-[9px] bg-primary/15 text-primary px-1.5 py-0.5 rounded font-bold uppercase tracking-wider">draft in progress</span>
                      )}
                      {lg.linkedProvider && (
                        <span className="text-[9px] bg-secondary text-muted-foreground px-1.5 py-0.5 rounded font-bold uppercase tracking-wider">{lg.linkedProvider}</span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground/50 mt-0.5">
                      {lg.size ? `${lg.size} teams` : "—"}
                      {lg.scoring ? ` · ${lg.scoring}` : ""}
                      {lg.updatedAt ? ` · updated ${new Date(lg.updatedAt).toLocaleDateString()}` : ""}
                    </p>
                    {prof && (
                      <div className="flex items-center gap-3 mt-2 text-[11px] text-muted-foreground/70 flex-wrap">
                        {prof.playersWithPrefs > 0 && (
                          <span className="flex items-center gap-1"><Pencil className="w-3 h-3" /> {prof.playersWithPrefs} player note{prof.playersWithPrefs !== 1 ? "s" : ""}</span>
                        )}
                        {prof.favorites > 0 && (
                          <span className="flex items-center gap-1 text-primary/90"><Star className="w-3 h-3" /> {prof.favorites} favorite{prof.favorites !== 1 ? "s" : ""}</span>
                        )}
                        {prof.fades > 0 && (
                          <span className="flex items-center gap-1"><ThumbsDown className="w-3 h-3" /> {prof.fades} fade{prof.fades !== 1 ? "s" : ""}</span>
                        )}
                        {prof.projectionOverrides > 0 && (
                          <span>{prof.projectionOverrides} projection edit{prof.projectionOverrides !== 1 ? "s" : ""}</span>
                        )}
                        {prof.hasCustomRankings && <span>custom rankings</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {(defaultProfile || orphanProfiles.length > 0) && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground/70 uppercase tracking-wider">Other profiles</p>
              {[...(defaultProfile ? [defaultProfile] : []), ...orphanProfiles].map((p) => (
                <div key={p.leagueId} className="border border-border/40 rounded-xl px-4 py-3">
                  <span className="text-sm font-semibold text-foreground">
                    {p.leagueId === "default" ? "Default profile" : "Unlinked league profile"}
                  </span>
                  <p className="text-[11px] text-muted-foreground/50 mt-0.5">
                    {p.playersWithPrefs} player pref{p.playersWithPrefs !== 1 ? "s" : ""}
                    {p.favorites > 0 ? ` · ${p.favorites} favorites` : ""}
                    {p.fades > 0 ? ` · ${p.fades} fades` : ""}
                    {p.projectionOverrides > 0 ? ` · ${p.projectionOverrides} projection edits` : ""}
                    {p.hasCustomRankings ? " · custom rankings" : ""}
                  </p>
                </div>
              ))}
            </div>
          )}

          {templates.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground/70 uppercase tracking-wider">Saved templates</p>
              {templates.map((t: RedraftTemplateSummary) => (
                <div key={t.id} className="flex items-center gap-3 border border-border/40 rounded-xl px-4 py-2.5">
                  <ClipboardList className="w-4 h-4 text-muted-foreground/50 shrink-0" />
                  <span className="text-sm font-medium text-foreground flex-1 truncate">{t.name}</span>
                  {t.savedAt && (
                    <span className="text-[11px] text-muted-foreground/40 shrink-0">{new Date(t.savedAt).toLocaleDateString()}</span>
                  )}
                </div>
              ))}
            </div>
          )}

          {archivedDrafts.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground/70 uppercase tracking-wider">Draft archive</p>
              {archivedDrafts.map((d) => (
                <div key={d.id} className="border border-border/40 rounded-xl px-4 py-3" data-testid={`row-archived-draft-${d.id}`}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-foreground">{d.name}</span>
                    <span className="text-[9px] bg-secondary text-muted-foreground px-1.5 py-0.5 rounded font-bold uppercase tracking-wider">
                      {d.source === "sleeper-mock" ? "Sleeper Mock" : d.source === "mock" ? "Mock" : "League"}
                    </span>
                    {d.complete && (
                      <span className="text-[9px] bg-primary/15 text-primary px-1.5 py-0.5 rounded font-bold uppercase tracking-wider">complete</span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground/50 mt-0.5">
                    {d.size ? `${d.size} teams` : "—"}
                    {d.scoring ? ` · ${d.scoring}` : ""}
                    {d.pickCount != null && d.totalPicks ? ` · ${d.pickCount}/${d.totalPicks} picks` : ""}
                    {d.createdAt ? ` · ${new Date(d.createdAt).toLocaleDateString()}` : ""}
                  </p>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Season Predictions Section ─────────────────────────────────────────────────

const TOTAL_REGULAR_SEASON_GAMES = 272;

function PredictionsSection() {
  const summary = useStorageSnapshot(readSeasonPredictions);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? summary.predictedWins : summary.predictedWins.slice(0, 10);
  const maxWins = summary.predictedWins[0]?.wins ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground/60">
          Your season predictions from the Record Predictor on this device.
        </p>
        <a
          href="/record-predictor"
          className="flex items-center gap-1 text-xs font-medium text-primary hover:text-primary/80 transition-colors shrink-0"
          data-testid="link-open-predictor"
        >
          Open Predictor <ArrowUpRight className="w-3 h-3" />
        </a>
      </div>

      {summary.totalPicks === 0 ? (
        <p className="text-center py-10 text-muted-foreground/50 text-sm">
          No season predictions made yet on this device.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-secondary/40 p-3 text-center">
              <p className="text-lg font-bold font-display text-foreground">{summary.totalPicks}<span className="text-xs font-medium text-muted-foreground/50">/{TOTAL_REGULAR_SEASON_GAMES}</span></p>
              <p className="text-[10px] text-muted-foreground/50 uppercase tracking-wider mt-0.5">Games picked</p>
            </div>
            <div className="rounded-xl bg-secondary/40 p-3 text-center">
              <p className="text-lg font-bold font-display text-foreground">{summary.playoffPicks}</p>
              <p className="text-[10px] text-muted-foreground/50 uppercase tracking-wider mt-0.5">Playoff picks</p>
            </div>
            <div className="rounded-xl bg-secondary/40 p-3 text-center">
              <p className="text-lg font-bold font-display text-primary flex items-center justify-center gap-1">
                {summary.championPick ? (<><Trophy className="w-4 h-4" />{summary.championPick}</>) : "—"}
              </p>
              <p className="text-[10px] text-muted-foreground/50 uppercase tracking-wider mt-0.5">SB pick</p>
            </div>
          </div>

          {summary.predictedWins.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-muted-foreground/70 uppercase tracking-wider">Predicted wins</p>
              {shown.map((t) => (
                <div key={t.team} className="flex items-center gap-3 px-3 py-1.5 rounded-lg hover:bg-secondary/30 transition-colors">
                  <span className="text-xs font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded uppercase tracking-wider w-12 text-center shrink-0">{t.team}</span>
                  <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full" style={{ width: `${maxWins ? (t.wins / maxWins) * 100 : 0}%` }} />
                  </div>
                  <span className="text-sm font-bold text-foreground w-8 text-right shrink-0">{t.wins}</span>
                </div>
              ))}
              {summary.predictedWins.length > 10 && (
                <button
                  onClick={() => setShowAll(s => !s)}
                  className="w-full text-xs text-muted-foreground/50 hover:text-muted-foreground py-2 transition-colors"
                >
                  {showAll ? "Show less" : `Show all ${summary.predictedWins.length} teams`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Main Account Page ──────────────────────────────────────────────────────────

const BASE = "";

async function fetchCloudDrafts(signal?: AbortSignal): Promise<LoadedDraft[]> {
  const res = await fetch(`${BASE}/api/user/drafts?includeState=true`, {
    credentials: "include",
    signal,
  });
  if (!res.ok) return [];
  const { drafts } = await res.json() as {
    drafts: Array<{
      id: string;
      state: DraftStateRequest;
      picks_count: number;
      total_rounds: number;
      started_at: string;
      updated_at: string;
    }>;
  };
  return drafts.map(d => ({
    id: d.id,
    meta: {
      id: d.id,
      startedAt: d.started_at,
      lastUpdatedAt: d.updated_at,
      teams: 12,
      picksCount: d.picks_count,
    },
    state: d.state,
    source: "cloud" as const,
  }));
}

function loadLocalDrafts(): LoadedDraft[] {
  const history = getDraftHistory();
  return history.map(entry => {
    try {
      const raw = localStorage.getItem(`draft-${entry.id}`);
      return { id: entry.id, meta: entry, state: raw ? JSON.parse(raw) : null, source: "local" as const };
    } catch {
      return { id: entry.id, meta: entry, state: null, source: "local" as const };
    }
  });
}

export function Account() {
  const { isLoaded, isSignedIn } = useAuth();
  const { refetch: refetchEntitlements } = useEntitlements();
  const [billingNotice, setBillingNotice] = useState<"success" | "cancelled" | null>(null);
  const [, setLocation] = useLocation();
  const { data: adpResponse } = useAdpData();
  const { data: adpMeta } = useAdpMeta();
  const [activeSection, setActiveSection] = useState<"overview" | "bestball" | "profiles" | "predictions">("overview");
  const [activeTab, setActiveTab] = useState<"exposure" | "stacks" | "history">("exposure");
  const [cloudDrafts, setCloudDrafts] = useState<LoadedDraft[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const { toast } = useToast();

  const handleDeleteDraft = useCallback(async (draft: LoadedDraft) => {
    const id = draft.id;
    // Snapshot the local draft payload before we wipe it, so we can restore on failure.
    let payloadSnapshot: string | null = null;
    try { payloadSnapshot = localStorage.getItem(`draft-${id}`); } catch { /* ignore */ }

    // Optimistic: hide from UI + remove from local storage + mark as tombstoned
    setDeletedIds(prev => new Set(prev).add(id));
    deleteDraftFromHistory(id);
    setCloudDrafts(prev => prev.filter(d => d.id !== id));

    if (!isSignedIn) return;

    const base = "";
    try {
      const res = await fetch(`${base}/api/user/drafts/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      // Rollback: restore the draft state payload, history entry, cloud list, and un-hide.
      if (payloadSnapshot !== null) {
        try { localStorage.setItem(`draft-${id}`, payloadSnapshot); } catch { /* ignore */ }
      }
      restoreDraftToHistory(draft.meta);
      setCloudDrafts(prev => (draft.source === "cloud" && !prev.some(d => d.id === id) ? [...prev, draft] : prev));
      setDeletedIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      toast({
        title: "Couldn't delete draft",
        description: "Please check your connection and try again.",
        variant: "destructive",
      });
    }
  }, [isSignedIn, toast]);

  const localDrafts = useMemo(() => loadLocalDrafts(), []);

  const allDrafts = useMemo(() => {
    const byId = new Map<string, LoadedDraft>();
    for (const d of cloudDrafts) byId.set(d.id, d);
    for (const d of localDrafts) {
      if (!byId.has(d.id)) byId.set(d.id, d);
      else if (d.state && !byId.get(d.id)!.state) {
        byId.get(d.id)!.state = d.state;
      }
    }
    return Array.from(byId.values())
      .filter(d => !deletedIds.has(d.id))
      .sort((a, b) => new Date(b.meta.startedAt).getTime() - new Date(a.meta.startedAt).getTime());
  }, [localDrafts, cloudDrafts, deletedIds]);

  const playerMap = useMemo(() => {
    const m = new Map<string, AdpPlayer>();
    for (const p of adpResponse?.players ?? []) {
      m.set(p.name.toLowerCase(), p);
      m.set(normalizeName(p.name), p);
    }
    return m;
  }, [adpResponse]);

  const exposure = useMemo(() => computeExposure(allDrafts, playerMap), [allDrafts, playerMap]);
  const stacks = useMemo(() => computeStacks(allDrafts, playerMap), [allDrafts, playerMap]);

  const totalWithPicks = allDrafts.filter(d => d.state && d.state.picks.length > 0).length;

  useEffect(() => {
    if (!isSignedIn) return;
    const ctrl = new AbortController();
    setCloudLoading(true);
    fetchCloudDrafts(ctrl.signal)
      .then(setCloudDrafts)
      .finally(() => setCloudLoading(false));
    return () => ctrl.abort();
  }, [isSignedIn]);

  // Handle Stripe redirect return (?billing=success|cancelled): show a note,
  // refetch entitlements on success, then strip the param from the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const billing = params.get("billing");
    if (billing !== "success" && billing !== "cancelled") return;

    setBillingNotice(billing);
    if (billing === "success") {
      void refetchEntitlements();
    }
    params.delete("billing");
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}`,
    );
  }, [refetchEntitlements]);

  const TABS = [
    { id: "exposure" as const, label: "Exposure", icon: BarChart2 },
    { id: "stacks" as const, label: "Stacks", icon: Users },
    { id: "history" as const, label: "Drafts", icon: TrendingUp },
  ];

  const SECTIONS = [
    { id: "overview" as const, label: "Membership", icon: User },
    { id: "bestball" as const, label: "Best Ball", icon: BarChart2 },
    { id: "profiles" as const, label: "Draft Profiles", icon: ClipboardList },
    { id: "predictions" as const, label: "Predictions", icon: Trophy },
  ];

  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <Navbar />
      <main className="flex-1 w-full max-w-4xl mx-auto p-4 pb-16 sm:p-6 sm:pb-16 lg:p-8 lg:pb-16 space-y-6">

        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-display font-bold text-foreground">My Account</h1>
            <p className="text-sm text-muted-foreground/60 mt-0.5">
              {totalWithPicks} draft{totalWithPicks !== 1 ? "s" : ""} analyzed
              {cloudLoading && <span className="ml-2 text-primary/60">· syncing…</span>}
            </p>
          </div>
          {!isSignedIn && isLoaded && (
            <button
              onClick={() => { window.location.href = "/sign-in"; }}
              className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-xl text-sm font-bold hover:bg-primary/90 transition-colors"
            >
              <LogIn className="w-4 h-4" /> Sign In
            </button>
          )}
        </div>

        {/* Billing return notice */}
        {billingNotice === "success" && (
          <div
            className="glass-panel rounded-2xl p-4 border border-primary/25 flex items-center gap-3"
            data-testid="notice-billing-success"
          >
            <CheckCircle2 className="w-5 h-5 text-primary shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">You're all set</p>
              <p className="text-xs text-muted-foreground/70">
                Your Premium plan is now active. Thanks for the support.
              </p>
            </div>
          </div>
        )}
        {billingNotice === "cancelled" && (
          <div
            className="glass-panel rounded-2xl p-4 border border-border/40 flex items-center gap-3"
            data-testid="notice-billing-cancelled"
          >
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">Checkout cancelled</p>
              <p className="text-xs text-muted-foreground/70">
                No changes were made. You can upgrade any time.
              </p>
            </div>
          </div>
        )}

        {/* Section tabs */}
        <div className="flex gap-1 p-1 glass-panel rounded-2xl overflow-x-auto" role="tablist" aria-label="Account sections">
          {SECTIONS.map(section => {
            const Icon = section.icon;
            const isActive = activeSection === section.id;
            return (
              <button
                key={section.id}
                onClick={() => setActiveSection(section.id)}
                role="tab"
                aria-selected={isActive}
                data-testid={`tab-section-${section.id}`}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-colors ${
                  isActive
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground hover:bg-secondary/40"
                }`}
              >
                <Icon className="w-4 h-4" />
                {section.label}
              </button>
            );
          })}
        </div>

        {activeSection === "overview" && (
          <>
            {/* Profile (signed-in only) */}
            {isSignedIn && <ProfileSection />}

            {/* Plan & Billing (signed-in only) */}
            {isSignedIn && <PlanBillingSection />}

            {/* Admin inbox — visible only when ADMIN_USER_ID matches signed-in user */}
            {isSignedIn && <AdminInbox />}

            {!isSignedIn && isLoaded && (
              <div className="glass-panel rounded-2xl p-4 border border-primary/20 flex items-center gap-3">
                <CloudUpload className="w-5 h-5 text-primary shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-foreground">Sign in to manage your membership</p>
                  <p className="text-xs text-muted-foreground/60">Create a free account to sync your drafts across devices.</p>
                </div>
              </div>
            )}
          </>
        )}

        {activeSection === "profiles" && (
          <div className="glass-panel rounded-2xl p-4">
            <DraftProfilesSection />
          </div>
        )}

        {activeSection === "predictions" && (
          <div className="glass-panel rounded-2xl p-4">
            <PredictionsSection />
          </div>
        )}

        {activeSection === "bestball" && (
          <>
        {/* Not signed in nudge */}
        {!isSignedIn && isLoaded && (
          <div className="glass-panel rounded-2xl p-4 border border-primary/20 flex items-center gap-3">
            <CloudUpload className="w-5 h-5 text-primary shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground">Sign in to sync across devices</p>
              <p className="text-xs text-muted-foreground/60">Your stats below are from this device only.</p>
            </div>
          </div>
        )}

        {/* Stats Tabs */}
        <div className="glass-panel rounded-2xl overflow-hidden">
          {/* Tab bar */}
          <div className="flex border-b border-border/40">
            {TABS.map(tab => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-3 text-sm font-medium transition-colors ${
                    isActive
                      ? "text-primary border-b-2 border-primary bg-primary/5"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {tab.label}
                  {tab.id === "exposure" && exposure.length > 0 && (
                    <span className="text-[10px] bg-secondary px-1.5 py-0.5 rounded font-bold text-muted-foreground">
                      {exposure.length}
                    </span>
                  )}
                  {tab.id === "stacks" && stacks.length > 0 && (
                    <span className="text-[10px] bg-secondary px-1.5 py-0.5 rounded font-bold text-muted-foreground">
                      {stacks.length}
                    </span>
                  )}
                  {tab.id === "history" && allDrafts.length > 0 && (
                    <span className="text-[10px] bg-secondary px-1.5 py-0.5 rounded font-bold text-muted-foreground">
                      {allDrafts.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab content */}
          <div className="p-4">
            {activeTab === "exposure" && (
              <ExposureTab exposure={exposure} totalDrafts={totalWithPicks} />
            )}
            {activeTab === "stacks" && (
              <StacksTab stacks={stacks} totalDrafts={totalWithPicks} />
            )}
            {activeTab === "history" && (
              <div className="space-y-2">
                {allDrafts.length === 0 ? (
                  <p className="text-center py-10 text-muted-foreground/50 text-sm">No drafts saved yet.</p>
                ) : (
                  allDrafts.map(draft => (
                    <DraftHistoryItem key={draft.id} draft={draft} onDelete={handleDeleteDraft} />
                  ))
                )}
              </div>
            )}
          </div>
        </div>
          </>
        )}

        {/* ADP freshness indicator — small, unobtrusive footer line. */}
        {adpMeta?.updatedAt && (
          <div className={`text-[11px] text-center ${adpMeta.stale ? "text-amber-400/80" : "text-muted-foreground/40"}`}>
            ADP updated:{" "}
            <span className="font-medium">
              {new Date(adpMeta.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
            </span>
            {adpMeta.stale && adpMeta.ageDays !== null && (
              <span className="ml-1">· {Math.round(adpMeta.ageDays)} days old (stale)</span>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
