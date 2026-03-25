import { useDraft } from "@/context/DraftContext";
import { Navbar } from "@/components/layout/Navbar";
import { DraftSetup } from "@/components/draft/DraftSetup";
import { MetricsHeader } from "@/components/draft/MetricsHeader";
import { AddPickAction } from "@/components/draft/AddPickAction";
import { MyTeamRoster } from "@/components/draft/MyTeamRoster";
import { RecommendationHighlight } from "@/components/draft/RecommendationHighlight";
import { PositionOptionsTab } from "@/components/draft/PositionOptionsTab";
import { ScenarioPreview } from "@/components/draft/ScenarioPreview";
import { DraftSummary } from "@/components/draft/DraftSummary";
import { motion } from "framer-motion";

export function Assistant() {
  const { isStarted, state } = useDraft();
  const isComplete = state.picks.length >= state.totalRounds;

  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <Navbar />
      
      <main className="flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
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
            className="grid grid-cols-1 lg:grid-cols-12 gap-6"
          >
            {/* Left Column: Context & Input */}
            <div className="lg:col-span-4 flex flex-col gap-6">
              <MetricsHeader />
              <AddPickAction />
              <MyTeamRoster />
            </div>

            {/* Right Column: Analytics & Recommendations */}
            <div className="lg:col-span-8 flex flex-col gap-6">
              <RecommendationHighlight />
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 flex-1">
                <PositionOptionsTab />
                <ScenarioPreview />
              </div>
            </div>
          </motion.div>
        )}
      </main>
    </div>
  );
}
