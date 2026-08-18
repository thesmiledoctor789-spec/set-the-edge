import { useEffect } from "react";
import { motion } from "framer-motion";
import { Target, ClipboardList, LineChart, Trophy, Sparkles, ArrowRight } from "lucide-react";
import { track, founderWindowOpen, ShareDraftIQu } from "@workspace/access";
import { FounderModal } from "../components/FounderModal";

type Tool = {
  name: string;
  description: string;
  icon: any;
  href?: string;
  available: boolean;
  premium?: boolean;
};

const TOOLS: Tool[] = [
  // Redraft is the flagship tool — always listed first (top of the grid on
  // mobile, leading card on desktop).
  {
    name: "Redraft Draft Assistant",
    description: "Season-long redraft guidance with live pick recommendations tuned for head-to-head and points leagues.",
    icon: ClipboardList,
    href: "/redraft/",
    available: true,
  },
  {
    name: "Best Ball Draft Assistant",
    description: "Live pick-by-pick advice powered by ~2M historical Underdog BBM teams. Get real advance-rate data after every pick.",
    icon: Target,
    href: "/best-ball/",
    available: true,
  },
  {
    name: "Season Record Predictor",
    description: "Pick every 2026 NFL game week by week, build the standings live, play out the playoffs, and see how your season stacks up against Vegas win totals.",
    icon: Trophy,
    href: "/record-predictor/",
    available: true,
  },
  {
    name: "Vegas Value",
    description: "Compare sportsbook lines, Vegas fantasy projections, and ADP to find market discrepancies and draft-day value.",
    icon: LineChart,
    href: "/vegas-value/",
    available: true,
    premium: true,
  },
  {
    name: "More tools on the way",
    description: "New tools are in the works. Send feedback to tell us what you'd find most valuable next.",
    icon: Sparkles,
    available: false,
  },
];

function ToolCard({ tool }: { tool: Tool }) {
  const Icon = tool.icon;

  const inner = (
    <div
      className={
        tool.available
          ? "group relative h-full rounded-2xl border border-border/50 bg-secondary/20 p-6 transition-all hover:border-primary/50 hover:bg-secondary/40"
          : "relative h-full rounded-2xl border border-border/30 bg-secondary/10 p-6 opacity-60"
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className={
            tool.available
              ? "flex h-11 w-11 items-center justify-center rounded-xl bg-primary/15 text-primary"
              : "flex h-11 w-11 items-center justify-center rounded-xl bg-secondary text-muted-foreground"
          }
        >
          <Icon className="h-5 w-5" />
        </div>
        {tool.available ? (
          tool.premium ? (
            <span className="inline-flex items-center rounded-full border border-primary/50 bg-primary/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-primary">
              Premium
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              Free
            </span>
          )
        ) : (
          <span className="inline-flex items-center rounded-full border border-border/60 bg-background/60 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
            Coming soon
          </span>
        )}
      </div>

      <h3 className="mt-4 font-display text-lg font-bold text-foreground">{tool.name}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{tool.description}</p>

      {tool.available && (
        <span className="mt-4 flex items-center gap-1 text-sm font-semibold text-primary">
          Open tool
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      )}
    </div>
  );

  if (tool.href) {
    return (
      <a href={tool.href} className="block h-full">
        {inner}
      </a>
    );
  }
  return <div className="h-full cursor-default">{inner}</div>;
}

export function Home() {

  return (
    <div className="w-full max-w-6xl mx-auto px-4 pb-20 pt-10 sm:px-6 sm:pt-14 lg:pt-16">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="mb-10 sm:mb-12"
      >
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
          Your edge for every <span className="text-primary">fantasy draft</span>.
        </h1>
        <p className="mt-3 max-w-2xl text-base text-muted-foreground">
          A growing suite of data-driven fantasy football tools. Pick a tool below to get started.
        </p>
        
        {founderWindowOpen() && (
          <div className="mt-6 flex">
            <FounderModal>
              <button className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/20">
                <Sparkles className="h-4 w-4" />
                Learn about the Founder Program
              </button>
            </FounderModal>
          </div>
        )}
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: 0.05 }}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      >
        {TOOLS.map((tool) => (
          <ToolCard key={tool.name} tool={tool} />
        ))}
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: 0.1 }}
        className="mt-10"
      >
        <ShareDraftIQu />
      </motion.div>
    </div>
  );
}