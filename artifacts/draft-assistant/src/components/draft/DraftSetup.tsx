import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useDraft } from "@/context/DraftContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Settings, Play, ShieldAlert, History, Trash2, ChevronRight, LogIn } from "lucide-react";
import {
  getDraftHistory,
  deleteDraftFromHistory,
  formatDraftAge,
  type DraftHistoryEntry,
} from "@/lib/draftHistory";

function navigateToDraft(id: string) {
  const params = new URLSearchParams(window.location.search);
  params.set('d', id);
  window.location.href = `${window.location.pathname}?${params}`;
}

export function DraftSetup() {
  const { startDraft } = useDraft();
  const [teams, setTeams] = useState<number>(12);
  const [history, setHistory] = useState<DraftHistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    const h = getDraftHistory();
    setHistory(h);
    if (h.length > 0) setShowHistory(true);
  }, []);

  const handleStart = () => {
    startDraft(teams);
  };

  const handleDelete = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    deleteDraftFromHistory(id);
    const updated = getDraftHistory();
    setHistory(updated);
    if (updated.length === 0) setShowHistory(false);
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

          <CardHeader className="text-center pb-6 pt-8">
            <div className="mx-auto bg-primary/10 w-16 h-16 rounded-full flex items-center justify-center mb-4 border border-primary/20">
              <Settings className="w-8 h-8 text-primary" />
            </div>
            <CardTitle className="text-3xl font-display">Draft Setup</CardTitle>
            <CardDescription className="text-base mt-2">
              Configure your league to start the live analytics overlay.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-6">
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">League Size</label>
              <select
                value={teams}
                onChange={(e) => setTeams(parseInt(e.target.value))}
                className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-foreground focus:ring-2 focus:ring-primary/50 outline-none"
              >
                <option value="6">6 Teams</option>
                <option value="10">10 Teams</option>
                <option value="12">12 Teams (Standard)</option>
                <option value="14">14 Teams</option>
              </select>
              <p className="text-xs text-muted-foreground/60 pl-1">
                18-round BBM format · Picks analyzed against 1.96M historical teams
              </p>
            </div>

            <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3 flex gap-3">
              <ShieldAlert className="w-5 h-5 text-yellow-400 shrink-0 mt-0.5" />
              <p className="text-xs text-yellow-200">
                Keep this window open next to your active draft room. Input your picks as they happen.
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
                        onClick={() => navigateToDraft(entry.id)}
                      >
                        <div className="px-4 py-3 flex items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-foreground">
                                {entry.picksCount} / 18 picks
                              </span>
                              <span className="text-xs text-muted-foreground/50">·</span>
                              <span className="text-xs text-muted-foreground">
                                {entry.teams}-team league
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground/50 mt-0.5">
                              {formatDraftAge(entry.lastUpdatedAt)}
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

        {/* ── Sign-in nudge ── */}
        <button
          disabled
          className="flex items-center justify-center gap-2 text-xs text-muted-foreground/40 py-1 cursor-not-allowed"
          title="Coming soon"
        >
          <LogIn className="w-3 h-3" />
          Sign in to sync drafts across devices
          <span className="text-[10px] bg-secondary/60 px-1.5 py-0.5 rounded font-medium">
            coming soon
          </span>
        </button>
      </motion.div>
    </div>
  );
}
