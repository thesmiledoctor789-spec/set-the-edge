import { useState, useEffect, useMemo, useCallback } from "react";
import { useUser, useClerk, useAuth } from "@clerk/react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { useQueryClient } from "@tanstack/react-query";
import {
  User, Mail, Lock, ChevronRight, LogIn,
  CloudUpload, BarChart2, Users, TrendingUp, RefreshCw, MessageSquare, Trash2,
  Link2, ShieldCheck, X, CheckCircle2, AlertTriangle,
} from "lucide-react";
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
  const build = state ? computeBuild(state.picks) : "—";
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

type FeedbackRow = {
  id: number;
  clerk_user_id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  message: string;
  submitted_at: string;
};

type UserRow = {
  clerk_user_id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  first_seen_at: string;
  last_seen_at: string;
  draft_count: number;
};

const BASE_ADMIN = import.meta.env.BASE_URL.replace(/\/$/, "");

function AdminInbox() {
  const { getToken, userId } = useAuth();
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [feedback, setFeedback] = useState<FeedbackRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [view, setView] = useState<"feedback" | "users">("feedback");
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
      const [fbRes, usersRes] = await Promise.all([
        fetch(`${BASE_ADMIN}/api/feedback`, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${BASE_ADMIN}/api/feedback/users`, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } }),
      ]);
      if (cancelled) return;
      if (fbRes.status === 403 || fbRes.status === 401) { setIsAdmin(false); setLoading(false); return; }
      setIsAdmin(true);
      const fbData = await fbRes.json();
      const usersData = usersRes.ok ? await usersRes.json() : { users: [] };
      if (!cancelled) {
        setFeedback(fbData.feedback ?? []);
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
        <div className="flex gap-1">
          {(["feedback", "users"] as const).map(v => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                view === v ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {v === "feedback" ? `Feedback (${feedback.length})` : `Users (${users.length})`}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 space-y-3 max-h-96 overflow-y-auto">
        {view === "feedback" && (
          feedback.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground/50 py-6">No feedback yet.</p>
          ) : (
            feedback.map(fb => (
              <div key={fb.id} className="border border-border/30 rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground/70">
                    {fb.first_name || fb.last_name
                      ? `${fb.first_name ?? ""} ${fb.last_name ?? ""}`.trim()
                      : fb.email ?? fb.clerk_user_id.slice(0, 12)}
                  </span>
                  <span className="text-[10px] text-muted-foreground/40 shrink-0">
                    {new Date(fb.submitted_at).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-sm text-foreground/90 leading-relaxed">{fb.message}</p>
                {fb.email && <p className="text-[10px] text-muted-foreground/40">{fb.email}</p>}
              </div>
            ))
          )
        )}

        {view === "users" && (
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

// ── Underdog Account Connection ────────────────────────────────────────────────

type UnderdogStatus = {
  hasToken: boolean;
  tokenExpired?: boolean;
  snapshot: { label: string; fetchedAt: string; playerCount: number } | null;
};

type ConnectMode = "none" | "signin" | "mfa" | "token";

type MfaChallenge = {
  key: string;
  factor: "totp" | "sms" | "unknown";
  hint: string | null;
};

function UnderdogSection() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [status, setStatus] = useState<UnderdogStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ConnectMode>("none");
  const [tokenDraft, setTokenDraft] = useState("");
  const [emailDraft, setEmailDraft] = useState("");
  const [passwordDraft, setPasswordDraft] = useState("");
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallenge | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  // Countdown (seconds) before the user can hit "Resend" again. Seeded to
  // ~30 right after the initial challenge so users don't immediately hammer
  // it; counts down via the effect below.
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendInfo, setResendInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const base = BASE_ADMIN;

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch(`${base}/api/user/adp/status`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        setStatus({ hasToken: false, snapshot: null });
        return;
      }
      const data = (await res.json()) as UnderdogStatus;
      setStatus(data);
    } catch {
      setStatus({ hasToken: false, snapshot: null });
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  const invalidateAdp = () => {
    queryClient.invalidateQueries({ queryKey: ["adp-data"] });
    queryClient.invalidateQueries({ queryKey: ["adp-meta"] });
  };

  const resetConnectForms = () => {
    setTokenDraft("");
    setEmailDraft("");
    setPasswordDraft("");
    setMfaChallenge(null);
    setMfaCode("");
    setResendCooldown(0);
    setResendInfo(null);
    setError(null);
  };

  // Tick the resend cooldown once per second whenever it's active.
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown(s => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  const handleConnect = async () => {
    const token = tokenDraft.trim();
    if (token.length < 16) {
      setError("That doesn't look like a valid Underdog session token.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}/api/user/adp/token`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? "Couldn't connect your Underdog account.");
        return;
      }
      setStatus({ hasToken: true, snapshot: data.snapshot });
      resetConnectForms();
      setMode("none");
      invalidateAdp();
      toast({ title: "Underdog connected", description: `Using your Best Ball ADP (${data.snapshot.playerCount} players).` });
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleSignIn = async () => {
    const email = emailDraft.trim();
    const password = passwordDraft;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Please enter the email you use for Underdog.");
      return;
    }
    if (password.length < 6) {
      setError("Please enter your Underdog password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}/api/user/adp/sign-in`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (res.ok && data?.mfaRequired && data?.challenge?.key) {
        setMfaChallenge({
          key: data.challenge.key,
          factor: data.challenge.factor ?? "unknown",
          hint: data.challenge.hint ?? null,
        });
        setMfaCode("");
        setPasswordDraft("");
        setResendCooldown(30);
        setResendInfo(null);
        setMode("mfa");
        return;
      }
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? "Couldn't sign in to Underdog.");
        return;
      }
      setStatus({ hasToken: true, snapshot: data.snapshot });
      resetConnectForms();
      setMode("none");
      invalidateAdp();
      toast({ title: "Underdog connected", description: `Using your Best Ball ADP (${data.snapshot.playerCount} players).` });
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyMfa = async () => {
    if (!mfaChallenge) return;
    const code = mfaCode.replace(/\s+/g, "");
    if (!/^\d{4,8}$/.test(code)) {
      setError("Enter the numeric code Underdog sent you (usually 6 digits).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}/api/user/adp/sign-in/challenge`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeKey: mfaChallenge.key, code }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? "Couldn't verify that code with Underdog.");
        return;
      }
      setStatus({ hasToken: true, snapshot: data.snapshot });
      resetConnectForms();
      setMode("none");
      invalidateAdp();
      toast({ title: "Underdog connected", description: `Using your Best Ball ADP (${data.snapshot.playerCount} players).` });
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleResendMfa = async () => {
    if (!mfaChallenge || resendCooldown > 0) return;
    setBusy(true);
    setError(null);
    setResendInfo(null);
    try {
      const res = await fetch(`${base}/api/user/adp/sign-in/resend`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        // Server-side cooldown — sync our timer with what it returned.
        const wait = typeof data?.retryAfter === "number" ? data.retryAfter : 30;
        setResendCooldown(wait);
        setResendInfo(null);
        setError(data?.error ?? `Please wait ${wait}s before requesting another code.`);
        return;
      }
      if (res.status === 410 || data?.expired) {
        // Cached credentials timed out — bounce back to the sign-in form.
        setError(data?.error ?? "Your sign-in attempt has expired — start over with your email and password.");
        setMfaChallenge(null);
        setMfaCode("");
        setMode("signin");
        return;
      }
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? "Couldn't resend the verification code.");
        return;
      }
      // Rare path: Underdog let us through without MFA on retry — finish up.
      if (data.signedIn && data.snapshot) {
        setStatus({ hasToken: true, snapshot: data.snapshot });
        resetConnectForms();
        setMode("none");
        invalidateAdp();
        toast({ title: "Underdog connected", description: `Using your Best Ball ADP (${data.snapshot.playerCount} players).` });
        return;
      }
      if (data.challenge?.key) {
        setMfaChallenge({
          key: data.challenge.key,
          factor: data.challenge.factor ?? mfaChallenge.factor,
          hint: data.challenge.hint ?? mfaChallenge.hint,
        });
      }
      setMfaCode("");
      setResendCooldown(30);
      setResendInfo("A new verification code is on its way.");
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}/api/user/adp/refresh`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? "Refresh failed.");
        if (data?.tokenExpired) {
          setStatus({ hasToken: true, tokenExpired: true, snapshot: null });
        }
        toast({ title: "Refresh failed", description: data?.error ?? "Try reconnecting.", variant: "destructive" });
        return;
      }
      setStatus({ hasToken: true, tokenExpired: false, snapshot: data.snapshot });
      invalidateAdp();
      toast({ title: "ADP refreshed", description: `${data.snapshot.playerCount} players from your Underdog account.` });
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    if (!confirm("Disconnect Underdog? Your advisor will go back to the shared ADP snapshot.")) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}/api/user/adp/token`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        toast({ title: "Disconnect failed", description: "Please try again.", variant: "destructive" });
        return;
      }
      setStatus({ hasToken: false, snapshot: null });
      invalidateAdp();
      toast({ title: "Underdog disconnected", description: "Reverted to the shared ADP snapshot." });
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) return null;

  const connected = status?.hasToken === true;
  const expired = connected && status?.tokenExpired === true;

  return (
    <div className="glass-panel rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
          <Link2 className="w-4 h-4 text-primary" /> Underdog ADP
        </h2>
        {connected && !expired && (
          <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider bg-success/15 text-success px-2 py-0.5 rounded">
            <CheckCircle2 className="w-3 h-3" /> Connected
          </span>
        )}
        {expired && (
          <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-400 px-2 py-0.5 rounded">
            <AlertTriangle className="w-3 h-3" /> Token expired
          </span>
        )}
      </div>

      {(!connected || expired) && mode === "none" && (
        <>
          {expired ? (
            <div className="px-3 py-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl space-y-1">
              <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" /> Your Underdog token has expired
              </p>
              <p className="text-[11px] text-muted-foreground/70 leading-relaxed">
                Underdog rejected your stored session token, so your personal ADP is paused
                and the advisor has fallen back to the shared snapshot. Sign in again to
                reconnect.
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground/70 leading-relaxed">
              By default your advisor uses the public FantasyCalc consensus.
              Connect your Underdog account to use <span className="text-foreground font-medium">your real Best Ball ADP</span> instead.
            </p>
          )}
          <button
            onClick={() => { resetConnectForms(); setMode("signin"); }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 transition-colors text-sm font-bold"
          >
            <LogIn className="w-3.5 h-3.5" />
            {expired ? "Sign in to Underdog again" : "Sign in to Underdog"}
          </button>
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => { resetConnectForms(); setMode("token"); }}
              className="text-[11px] text-muted-foreground/60 hover:text-foreground underline-offset-2 hover:underline transition-colors"
            >
              Paste a session token instead
            </button>
            {expired && (
              <button
                onClick={handleDisconnect}
                disabled={busy}
                className="text-[11px] text-destructive/70 hover:text-destructive disabled:opacity-50 transition-colors"
              >
                Remove connection
              </button>
            )}
          </div>
        </>
      )}

      {(!connected || expired) && mode === "signin" && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground/70 leading-relaxed">
            Sign in with the same email and password you use on underdogfantasy.com.
            We exchange them for a session token on our server and store only the token —
            your password is never saved.
          </p>
          <div className="space-y-2">
            <input
              type="email"
              autoComplete="username"
              value={emailDraft}
              onChange={e => { setEmailDraft(e.target.value); setError(null); }}
              placeholder="Underdog email"
              className="w-full px-3 py-2 rounded-xl bg-secondary/60 border border-border/40 text-sm text-foreground placeholder-muted-foreground/40 focus:outline-none focus:border-primary/60"
              disabled={busy}
            />
            <input
              type="password"
              autoComplete="current-password"
              value={passwordDraft}
              onChange={e => { setPasswordDraft(e.target.value); setError(null); }}
              placeholder="Underdog password"
              className="w-full px-3 py-2 rounded-xl bg-secondary/60 border border-border/40 text-sm text-foreground placeholder-muted-foreground/40 focus:outline-none focus:border-primary/60"
              disabled={busy}
              onKeyDown={e => { if (e.key === "Enter" && !busy) handleSignIn(); }}
            />
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              onClick={handleSignIn}
              disabled={busy || !emailDraft.trim() || passwordDraft.length < 6}
              className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-sm font-bold"
            >
              {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />}
              Sign in
            </button>
            <button
              onClick={() => { resetConnectForms(); setMode("none"); }}
              disabled={busy}
              className="px-3 py-2 rounded-xl bg-secondary/60 hover:bg-secondary text-sm text-foreground disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
          <div className="flex items-center justify-between">
            <button
              onClick={() => { resetConnectForms(); setMode("token"); }}
              disabled={busy}
              className="text-[11px] text-muted-foreground/60 hover:text-foreground underline-offset-2 hover:underline transition-colors disabled:opacity-50"
            >
              Paste a session token instead
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground/50 leading-relaxed flex items-start gap-1.5">
            <ShieldCheck className="w-3 h-3 mt-0.5 shrink-0" />
            If two-factor verification is enabled on your Underdog account, we'll prompt
            you for the 6-digit code on the next step.
          </p>
        </div>
      )}

      {(!connected || expired) && mode === "mfa" && mfaChallenge && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground/80 leading-relaxed">
            {mfaChallenge.factor === "sms"
              ? <>Underdog texted a verification code{mfaChallenge.hint ? <> to <span className="text-foreground font-medium">{mfaChallenge.hint}</span></> : null}. Enter it below to finish signing in.</>
              : mfaChallenge.factor === "totp"
              ? <>Open your authenticator app and enter the current 6-digit code for Underdog.</>
              : <>Enter the verification code Underdog sent you to finish signing in.</>}
          </p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={mfaCode}
            onChange={e => { setMfaCode(e.target.value.replace(/[^\d]/g, "").slice(0, 8)); setError(null); }}
            placeholder="123456"
            className="w-full px-3 py-2 rounded-xl bg-secondary/60 border border-border/40 text-base font-mono tracking-[0.4em] text-center text-foreground placeholder-muted-foreground/30 focus:outline-none focus:border-primary/60"
            disabled={busy}
            onKeyDown={e => { if (e.key === "Enter" && !busy) handleVerifyMfa(); }}
            autoFocus
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
          {resendInfo && !error && (
            <p className="text-xs text-success">{resendInfo}</p>
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={handleVerifyMfa}
              disabled={busy || mfaCode.replace(/\s+/g, "").length < 4}
              className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-sm font-bold"
            >
              {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              Verify
            </button>
            <button
              onClick={() => { resetConnectForms(); setMode("signin"); }}
              disabled={busy}
              className="px-3 py-2 rounded-xl bg-secondary/60 hover:bg-secondary text-sm text-foreground disabled:opacity-50"
            >
              Back
            </button>
          </div>
          <div className="flex items-center justify-between text-[11px] text-muted-foreground/70">
            <span>Didn't get a code?</span>
            <button
              onClick={handleResendMfa}
              disabled={busy || resendCooldown > 0}
              className="text-primary hover:text-primary/80 disabled:text-muted-foreground/40 disabled:cursor-not-allowed underline-offset-2 hover:underline transition-colors font-medium"
            >
              {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend code"}
            </button>
          </div>
        </div>
      )}

      {(!connected || expired) && mode === "token" && (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground/80 leading-relaxed space-y-1">
            <p className="text-foreground font-medium">How to get your session token</p>
            <ol className="list-decimal list-inside space-y-0.5 text-muted-foreground/70">
              <li>Sign in to underdogfantasy.com in your browser.</li>
              <li>Open DevTools → Network tab → click any underdog request.</li>
              <li>Find the <code className="text-foreground/80">Authorization</code> header and copy its value (starts with <code>Bearer</code>).</li>
            </ol>
          </div>
          <textarea
            value={tokenDraft}
            onChange={e => { setTokenDraft(e.target.value); setError(null); }}
            placeholder="Bearer eyJhbGc..."
            rows={3}
            className="w-full px-3 py-2 rounded-xl bg-secondary/60 border border-border/40 text-xs font-mono text-foreground placeholder-muted-foreground/40 focus:outline-none focus:border-primary/60 resize-none"
            disabled={busy}
          />
          {error && (
            <p className="text-xs text-destructive">{error}</p>
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={handleConnect}
              disabled={busy || tokenDraft.trim().length < 16}
              className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-sm font-bold"
            >
              {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              Connect
            </button>
            <button
              onClick={() => { resetConnectForms(); setMode("none"); }}
              disabled={busy}
              className="px-3 py-2 rounded-xl bg-secondary/60 hover:bg-secondary text-sm text-foreground disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
          <div className="flex items-center justify-between">
            <button
              onClick={() => { resetConnectForms(); setMode("signin"); }}
              disabled={busy}
              className="text-[11px] text-muted-foreground/60 hover:text-foreground underline-offset-2 hover:underline transition-colors disabled:opacity-50"
            >
              ← Back to sign-in
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground/50 leading-relaxed flex items-start gap-1.5">
            <ShieldCheck className="w-3 h-3 mt-0.5 shrink-0" />
            We only use this token to read public ADP data on your behalf. It's encrypted at rest and never shared. Remove it any time.
          </p>
        </div>
      )}

      {connected && !expired && (
        <div className="space-y-3">
          <div className="px-3 py-2.5 bg-secondary/40 rounded-xl space-y-0.5">
            <p className="text-xs font-medium text-foreground">
              Source: <span className="text-primary">Underdog (your account)</span>
            </p>
            {status?.snapshot && (
              <p className="text-[11px] text-muted-foreground/60">
                {status.snapshot.playerCount} players · fetched{" "}
                {new Date(status.snapshot.fetchedAt).toLocaleString(undefined, {
                  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
                })}
              </p>
            )}
            <p className="text-[10px] text-muted-foreground/50">
              Auto-refreshes daily in the background.
            </p>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleRefresh}
              disabled={busy}
              className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-secondary/60 hover:bg-secondary disabled:opacity-50 transition-colors text-sm text-foreground font-medium"
            >
              {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 text-muted-foreground" />}
              Refresh now
            </button>
            <button
              onClick={handleDisconnect}
              disabled={busy}
              className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-destructive/10 hover:bg-destructive/20 text-destructive disabled:opacity-50 transition-colors text-sm font-medium"
            >
              <X className="w-3.5 h-3.5" /> Remove
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground/50 leading-relaxed flex items-start gap-1.5">
            <ShieldCheck className="w-3 h-3 mt-0.5 shrink-0" />
            Stored encrypted. We only use it to read ADP data. Remove it any time.
          </p>
        </div>
      )}
    </div>
  );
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

// ── Main Account Page ──────────────────────────────────────────────────────────

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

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
  const [, setLocation] = useLocation();
  const { data: adpResponse } = useAdpData();
  const { data: adpMeta } = useAdpMeta();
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

    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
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

  const TABS = [
    { id: "exposure" as const, label: "Exposure", icon: BarChart2 },
    { id: "stacks" as const, label: "Stacks", icon: Users },
    { id: "history" as const, label: "Drafts", icon: TrendingUp },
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
              onClick={() => setLocation("/sign-in")}
              className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-xl text-sm font-bold hover:bg-primary/90 transition-colors"
            >
              <LogIn className="w-4 h-4" /> Sign In
            </button>
          )}
        </div>

        {/* Profile (signed-in only) */}
        {isSignedIn && <ProfileSection />}

        {/* Underdog account connection for personal ADP */}
        {isSignedIn && <UnderdogSection />}

        {/* Admin inbox — visible only when ADMIN_USER_ID matches signed-in user */}
        {isSignedIn && <AdminInbox />}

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
