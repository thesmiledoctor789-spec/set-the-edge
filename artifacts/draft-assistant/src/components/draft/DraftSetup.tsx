import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useDraft } from "@/context/DraftContext";
import { useUser, useClerk } from "@clerk/react";
import { useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Settings, Play, ShieldAlert, History, Trash2, ChevronRight, LogIn, LogOut, UserCircle, Info, X, Zap, Target, BarChart3, TrendingUp, CloudUpload } from "lucide-react";
import {
  getDraftHistory,
  deleteDraftFromHistory,
  formatDraftAge,
  type DraftHistoryEntry,
} from "@/lib/draftHistory";
import { UpgradePrompt, useEntitlements } from "@workspace/access";

// ─── How-To Modal ─────────────────────────────────────────────────────────────

function HowToModal({ onClose }: { onClose: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className="glass-panel border border-primary/20 rounded-2xl w-full max-w-lg max-h-[85vh] overflow-y-auto shadow-2xl shadow-black/40"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 glass-panel rounded-t-2xl flex items-center justify-between px-6 py-4 border-b border-border/40 z-10">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center">
              <Info className="w-4 h-4 text-primary" />
            </div>
            <h2 className="text-base font-display font-bold text-foreground">How to use the Draft Assistant</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-muted-foreground hover:text-foreground transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 flex flex-col gap-6">

          {/* What it is */}
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-bold text-primary uppercase tracking-widest">What is this?</h3>
            <p className="text-sm text-foreground/80 leading-relaxed">
              A live pick-by-pick advisor for Underdog Best Ball Mania drafts, powered by <span className="text-foreground font-semibold">1.96 million historical BBM2 through BBM5 teams</span>. After each pick, it filters that dataset to teams similar to yours and shows which position to target next based on real advance-rate outcomes.
            </p>
          </section>

          {/* Step by step */}
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-bold text-primary uppercase tracking-widest">Step-by-step</h3>
            <div className="flex flex-col gap-2.5">
              {[
                { n: "1", text: "Open this tool in a browser window alongside your active Underdog draft room." },
                { n: "2", text: 'Set your draft position and hit "Start New Draft". Log your picks as they happen.' },
                { n: "3", text: 'After each pick the advisor updates in under a second. Check "Next Pick" for position advice or "Build Target" for your overall roster direction.' },
                { n: "4", text: "After round 12 the tool switches to composition-guide mode, showing exactly how many more of each position you still need to complete your target build." },
              ].map(s => (
                <div key={s.n} className="flex gap-3 items-start">
                  <span className="w-5 h-5 rounded-full bg-primary/20 border border-primary/30 text-primary text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5">{s.n}</span>
                  <p className="text-sm text-foreground/75 leading-relaxed">{s.text}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Key metrics */}
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-bold text-primary uppercase tracking-widest">Reading the numbers</h3>
            <div className="flex flex-col gap-2.5">
              <div className="rounded-xl border border-border/60 bg-secondary/30 px-4 py-3 flex gap-3">
                <TrendingUp className="w-4 h-4 text-success shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-foreground mb-0.5">Advance Rate (AR)</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    The % of historical teams with a similar build that made it to Round 2. The baseline is <span className="text-foreground font-semibold">16.67%</span> (top 2 of 12 advance). Higher is better.
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-secondary/30 px-4 py-3 flex gap-3">
                <Zap className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-foreground mb-0.5">Next Pick tab</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Shows four position cards ranked by projected AR if you draft that position next. A "Recommended" banner appears only when one position is meaningfully ahead of the rest.
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-secondary/30 px-4 py-3 flex gap-3">
                <Target className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-foreground mb-0.5">Build Target tab</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Shows the top 3 to 5 historically successful builds you can still achieve given what you've already drafted. Use this to guide your mid-to-late round priorities.
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-secondary/30 px-4 py-3 flex gap-3">
                <BarChart3 className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-foreground mb-0.5">Sample size</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Shown in the status bar. The tool automatically relaxes its filters (exact → smart → first-pick-only → build-based) to keep the sample reliable. Advice is still meaningful even with a smaller sample.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Tips */}
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-bold text-primary uppercase tracking-widest">Tips</h3>
            <ul className="flex flex-col gap-1.5">
              {[
                "The tool is most valuable in rounds 1 to 12. Use it to avoid composition traps early.",
                'If the "Build Target" tab shows a yellow warning dot, your current picks are off-track for the best build. Consider pivoting.',
                "Drafts are saved locally in your browser. Sign in and all your drafts sync automatically across every device via the Account tab.",
              ].map((tip, i) => (
                <li key={i} className="flex gap-2 text-xs text-muted-foreground leading-relaxed">
                  <span className="text-primary/60 mt-0.5 shrink-0">·</span>
                  {tip}
                </li>
              ))}
            </ul>
          </section>

        </div>
      </motion.div>
    </motion.div>
  );
}

function AuthStrip() {
  const { user, isLoaded, isSignedIn } = useUser();
  const { signOut } = useClerk();
  const [, setLocation] = useLocation();

  if (!isLoaded) return null;

  if (isSignedIn) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-secondary/40 border border-border/40">
        <div className="flex items-center gap-2 min-w-0">
          <CloudUpload className="w-3.5 h-3.5 text-primary shrink-0" />
          <span className="text-xs text-foreground font-medium truncate">
            {user.primaryEmailAddress?.emailAddress ?? user.firstName ?? "Signed in"}
          </span>
          <span className="text-[10px] text-primary bg-primary/10 px-1.5 py-0.5 rounded font-semibold shrink-0">syncing</span>
        </div>
        <button
          onClick={() => signOut({ redirectUrl: window.location.href })}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
        >
          <LogOut className="w-3 h-3" /> Sign out
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={() => { window.location.href = "/sign-in"; }}
      className="flex items-center justify-center gap-2 text-xs text-muted-foreground/60 hover:text-muted-foreground py-1 transition-colors"
    >
      <LogIn className="w-3 h-3" />
      Sign in to sync drafts across devices
    </button>
  );
}

function PremiumSetupPrompt() {
  const { entitlements, isSignedIn, isPremium, isFounder, isLoading } =
    useEntitlements();

  if (
    isLoading ||
    (isSignedIn && !entitlements) ||
    isPremium ||
    isFounder
  ) {
    return null;
  }

  return (
    <section aria-label="Set the Edge Premium" data-testid="best-ball-premium-entry">
      <UpgradePrompt
        title="Take your draft preparation further"
        description="Set the Edge Premium adds a custom rankings workspace: your own ranking sets, tiers, history and exports. The draft tools stay free."
        href="/premium"
        ctaLabel="Explore Premium"
        className="border-amber-400/20 bg-card/80 shadow-sm [&_h3]:text-sm [&_p]:text-xs [&_a]:mt-3 [&_a]:py-1.5"
      />
    </section>
  );
}

export function DraftSetup() {
  const { startDraft, resumeDraft } = useDraft();
  const [history, setHistory] = useState<DraftHistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showHowTo, setShowHowTo] = useState(false);
  const [draftPosition, setDraftPosition] = useState(1);

  useEffect(() => {
    // Filter out stale entries whose draft data no longer exists in localStorage
    const all = getDraftHistory();
    const valid = all.filter(e => !!localStorage.getItem(`draft-${e.id}`));
    if (valid.length !== all.length) {
      const staleIds = all.filter(e => !localStorage.getItem(`draft-${e.id}`)).map(e => e.id);
      staleIds.forEach(id => deleteDraftFromHistory(id));
    }
    setHistory(valid);
    if (valid.length > 0) setShowHistory(true);
  }, []);

  const handleStart = () => {
    startDraft(draftPosition);
  };

  const handleResume = (id: string) => {
    if (localStorage.getItem(`draft-${id}`)) {
      resumeDraft(id);
    } else {
      deleteDraftFromHistory(id);
      setHistory(prev => {
        const updated = prev.filter(e => e.id !== id);
        if (updated.length === 0) setShowHistory(false);
        return updated;
      });
    }
  };

  const handleDelete = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    deleteDraftFromHistory(id);
    setHistory(prev => {
      const updated = prev.filter(entry => entry.id !== id);
      if (updated.length === 0) setShowHistory(false);
      return updated;
    });
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
        className="w-full max-w-md flex flex-col gap-4"
      >
        {/* ── Main setup card ── */}
        <Card className="glass-panel border-primary/20 shadow-primary/10 shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-primary via-accent to-primary" />
          <button
            onClick={() => setShowHowTo(true)}
            className="absolute top-3 right-3 z-10 p-2 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
            title="How to use this tool"
          >
            <Info className="w-4 h-4" />
          </button>

          <CardHeader className="text-center pb-6 pt-8">
            <div className="mx-auto bg-primary/10 w-16 h-16 rounded-full flex items-center justify-center mb-4 border border-primary/20">
              <Settings className="w-8 h-8 text-primary" />
            </div>
            <CardTitle className="text-3xl font-display">Draft Setup</CardTitle>
            <CardDescription className="text-base mt-2">
              Set your draft position to get started.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-6">
            {/* Draft position slider */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-foreground">Draft Position</label>
                <span className="text-2xl font-display font-bold text-primary">{draftPosition}</span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                value={draftPosition}
                onChange={e => setDraftPosition(Number(e.target.value))}
                className="w-full h-2 rounded-full appearance-none cursor-pointer accent-primary bg-secondary"
              />
              <div className="flex justify-between text-[10px] text-muted-foreground/50 font-medium">
                <span>1</span>
                <span>2</span>
                <span>3</span>
                <span>4</span>
                <span>5</span>
                <span>6</span>
                <span>7</span>
                <span>8</span>
                <span>9</span>
                <span>10</span>
                <span>11</span>
                <span>12</span>
              </div>
            </div>

            <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3 flex gap-3">
              <ShieldAlert className="w-5 h-5 text-yellow-400 shrink-0 mt-0.5" />
              <p className="text-xs text-yellow-200">
                Keep this window open next to your active draft room. Log your picks as they happen.
              </p>
            </div>

            <button
              onClick={handleStart}
              className="w-full bg-gradient-to-r from-primary to-accent hover:from-primary/90 hover:to-accent/90 text-primary-foreground font-semibold py-4 rounded-xl shadow-lg shadow-primary/25 hover:shadow-primary/40 transition-all active:scale-[0.98] flex items-center justify-center gap-2 group"
            >
              <Play className="w-5 h-5 group-hover:translate-x-0.5 transition-transform" />
              Start New Draft
            </button>
          </CardContent>
        </Card>

        <PremiumSetupPrompt />

        {/* ── Past Drafts ── */}
        {history.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
          >
            <button
              onClick={() => setShowHistory(v => !v)}
              className="w-full flex items-center justify-between px-4 py-3 glass-panel rounded-xl border border-border/60 hover:border-primary/30 transition-colors text-sm font-semibold text-foreground/80"
            >
              <span className="flex items-center gap-2">
                <History className="w-4 h-4 text-primary" />
                Past Drafts
                <span className="text-xs bg-primary/15 text-primary px-1.5 py-0.5 rounded-md font-bold">
                  {history.length}
                </span>
              </span>
              <ChevronRight
                className={`w-4 h-4 text-muted-foreground transition-transform ${showHistory ? "rotate-90" : ""}`}
              />
            </button>

            <AnimatePresence>
              {showHistory && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="pt-2 flex flex-col gap-2">
                    {history.map((entry) => (
                      <motion.div
                        key={entry.id}
                        layout
                        className="glass-panel rounded-xl border border-border/50 hover:border-primary/30 transition-colors cursor-pointer group"
                        onClick={() => handleResume(entry.id)}
                      >
                        <div className="px-4 py-3 flex items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-foreground">
                                {entry.label || "(unnamed draft)"}
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground/50 mt-0.5">
                              {entry.picksCount} / 18 picks · {formatDraftAge(entry.startedAt)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-xs text-primary font-semibold opacity-0 group-hover:opacity-100 transition-opacity mr-1">
                              Resume
                            </span>
                            <button
                              onClick={(e) => handleDelete(entry.id, e)}
                              className="p-1.5 rounded-lg hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors"
                              title="Delete draft"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        {entry.picksCount > 0 && (
                          <div className="px-4 pb-3">
                            <div className="w-full h-1 bg-secondary/60 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-primary/60 rounded-full transition-all"
                                style={{ width: `${Math.min((entry.picksCount / 18) * 100, 100)}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}

        {/* ── Sign-in / user strip ── */}
        <AuthStrip />
      </motion.div>

      {/* ── How-to modal ── */}
      <AnimatePresence>
        {showHowTo && <HowToModal onClose={() => setShowHowTo(false)} />}
      </AnimatePresence>
    </div>
  );
}
