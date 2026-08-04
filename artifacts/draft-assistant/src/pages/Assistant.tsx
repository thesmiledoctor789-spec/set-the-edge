import { useDraft } from "@/context/DraftContext";
import { Navbar } from "@/components/layout/Navbar";
import { DraftSetup } from "@/components/draft/DraftSetup";
import { MetricsHeader } from "@/components/draft/MetricsHeader";
import { AdpSourceBadge } from "@/components/draft/AdpSourceBadge";
import { AddPickAction } from "@/components/draft/AddPickAction";
import { MyTeamRoster } from "@/components/draft/MyTeamRoster";
import { LiveAdvisorPanel } from "@/components/draft/LiveAdvisorPanel";
import { DraftSummary } from "@/components/draft/DraftSummary";
import { useDraftSync } from "@/hooks/use-draft-sync";
import { motion } from "framer-motion";
import { useEffect, useRef } from "react";
import { track } from "@workspace/access";

export function Assistant() {
  const { isStarted, state } = useDraft();
  useDraftSync();
  const isComplete = state.picks.length >= state.totalRounds;

  // Fire tool_opened once on mount.
  useEffect(() => {
    track("tool_opened", { tool: "best-ball" });
  }, []);

  // Fire draft_completed once when the draft first reaches completion.
  const completedFiredRef = useRef(false);
  useEffect(() => {
    if (isStarted && isComplete && !completedFiredRef.current) {
      completedFiredRef.current = true;
      track("draft_completed", { tool: "best-ball" });
    }
    if (!isStarted) completedFiredRef.current = false;
  }, [isStarted, isComplete]);

  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <Navbar />

      <main className="flex-1 w-full max-w-7xl mx-auto p-4 pb-16 sm:p-6 sm:pb-16 lg:p-8 lg:pb-16">
        {!isStarted ? (
          <DraftSetup />
        ) : isComplete ? (
          <motion.div
            key="summary"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
          >
            <DraftSummary />
          </motion.div>
        ) : (
          <motion.div
            key="draft"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="flex flex-col gap-4"
          >
            <div className="flex items-center">
              <AdpSourceBadge />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Context & Input */}
              <div className="lg:col-span-4 flex flex-col gap-6">
                <MetricsHeader />
                <AddPickAction />
                <MyTeamRoster />
              </div>

              {/* Right Column: Live Advisor */}
              <div className="lg:col-span-8 flex flex-col gap-6">
                <LiveAdvisorPanel />
              </div>
            </div>
          </motion.div>
        )}
      </main>
    </div>
  );
}
