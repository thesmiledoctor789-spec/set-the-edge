import { motion } from "framer-motion";
import { Link } from "wouter";
import { useAuth } from "@clerk/react";
import { ArrowRight, Trophy, Target, ClipboardList, Zap, Shield, LineChart, Sparkles } from "lucide-react";
import { draftToolsCopy, seasonPhase } from "@/lib/season-phase";
import { UpgradePrompt, ShareDraftIQu, PremiumBadge, useEntitlements } from "@workspace/access";

function Hero() {
  const { isLoaded, userId } = useAuth();

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className="py-16 sm:py-24 text-center max-w-4xl mx-auto"
      data-testid="section-hero"
    >
      <h1 className="font-display text-4xl font-extrabold tracking-tight text-foreground sm:text-6xl mb-6">
        The ultimate edge for your <span className="text-primary">entire season</span>.
      </h1>
      <p className="mt-4 text-lg sm:text-xl text-muted-foreground mb-10 max-w-2xl mx-auto leading-relaxed">
        Data-driven fantasy football analytics that don't stop after the draft.
        Connect your league for power rankings, matchup breakdowns, roster analysis, and
        transaction context all season long.
      </p>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
        {isLoaded && userId ? (
          <>
            <Link href="/leagues" className="inline-flex items-center justify-center h-12 px-8 rounded-full bg-primary text-primary-foreground font-bold text-base hover:bg-primary/90 transition-colors shadow-lg shadow-primary/20">
              Open League IQ
              <ArrowRight className="ml-2 h-5 w-5" />
            </Link>
          </>
        ) : (
          <>
            <a href="/sign-up?redirect_url=/leagues" className="inline-flex items-center justify-center h-12 px-8 rounded-full bg-primary text-primary-foreground font-bold text-base hover:bg-primary/90 transition-colors shadow-lg shadow-primary/20">
              Get Started for Free
              <ArrowRight className="ml-2 h-5 w-5" />
            </a>
            <Link href="/leagues" className="inline-flex items-center justify-center h-12 px-8 rounded-full bg-secondary/50 text-foreground font-semibold text-base hover:bg-secondary transition-colors border border-border">
              Explore League IQ
            </Link>
          </>
        )}
      </div>
    </motion.section>
  );
}

function LeagueIQSection() {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-100px" }}
      transition={{ duration: 0.4 }}
      className="py-16 border-t border-border/50"
      data-testid="section-league-iq"
    >
      <div className="mb-10 text-center">
        <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-bold uppercase tracking-widest text-primary mb-4">
          Flagship Product
        </span>
        <h2 className="font-display text-3xl sm:text-4xl font-bold text-foreground mb-4">
          League IQ
        </h2>
        <p className="text-muted-foreground text-base max-w-2xl mx-auto">
          Connect your leagues for free rankings, matchups, rosters, trades, waivers, and overview data tailored to your league.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3 max-w-5xl mx-auto">
        <Link href="/rankings" className="rounded-2xl border border-border/50 bg-secondary/10 p-6 flex flex-col hover:border-primary/40 transition-colors">
          <div className="h-10 w-10 rounded-lg bg-primary/15 flex items-center justify-center text-primary mb-4">
            <ClipboardList className="h-5 w-5" />
          </div>
          <h3 className="font-display font-bold text-lg mb-2">My Rankings</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">Create and manage your own custom fantasy football draft rankings with intuitive tier boundaries and drag-and-drop ordering.</p>
        </Link>
        {[
          { name: "Power Rankings", desc: "See where your roster stands with basic league rankings, available free.", icon: Trophy },
          { name: "Matchups", desc: "Every weekly matchup with scores, full lineups and player values.", icon: Target },
          { name: "Trades", desc: "Review free trade history with current player values on both sides.", icon: ArrowRight },
          { name: "Waivers", desc: "Follow free waiver and free-agent history across the league week by week.", icon: Zap },
          { name: "Rosters", desc: "Deep dive into every team's strengths and weaknesses.", icon: Shield },
          { name: "League Overview", desc: "Activity feeds and top-level league insights in one place.", icon: LineChart }
        ].map((feature, i) => (
          <div key={i} className="rounded-2xl border border-border/50 bg-secondary/10 p-6 flex flex-col hover:border-primary/40 transition-colors">
            <div className="h-10 w-10 rounded-lg bg-primary/15 flex items-center justify-center text-primary mb-4">
              <feature.icon className="h-5 w-5" />
            </div>
            <h3 className="font-display font-bold text-lg mb-2">{feature.name}</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">{feature.desc}</p>
          </div>
        ))}
      </div>

      <div className="mt-8 max-w-5xl mx-auto rounded-xl border border-amber-400/30 bg-card p-5" data-testid="league-iq-coming-soon">
        <div className="flex flex-wrap items-center gap-2">
          <PremiumBadge />
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Coming Soon</span>
        </div>
        <h3 className="mt-3 font-display font-bold text-lg">Advanced League IQ</h3>
        <p className="mt-1 text-sm text-muted-foreground leading-relaxed">
          Advanced Power Rankings, historical analytics, advanced trade and waiver analysis,
          and expanded league analytics are planned Premium capabilities. They are not available yet.
        </p>
      </div>

      <div className="mt-12 text-center">
        <Link href="/leagues" className="inline-flex items-center text-primary font-semibold hover:underline">
          Explore League IQ <ArrowRight className="ml-1 h-4 w-4" />
        </Link>
      </div>
    </motion.section>
  );
}

function DraftToolsSection() {
  const copy = draftToolsCopy(seasonPhase());
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-100px" }}
      transition={{ duration: 0.4 }}
      className="py-16 border-t border-border/50"
      data-testid="section-draft-tools"
    >
      <div className="mb-10 text-center">
        <h2 className="font-display text-3xl font-bold text-foreground mb-4">Draft Tools</h2>
        <p className="text-muted-foreground text-base max-w-2xl mx-auto">
          {copy.blurb}
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2 max-w-4xl mx-auto">
        <a href="/redraft/" className="group relative rounded-2xl border border-border/50 bg-card p-8 transition-all hover:border-primary/50 hover:bg-secondary/20 shadow-sm hover:shadow-md block">
          <div className="flex justify-between items-start mb-6">
            <div className="h-12 w-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
              <ClipboardList className="h-6 w-6" />
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {copy.tag}
            </span>
          </div>
          <h3 className="font-display text-2xl font-bold text-foreground mb-3">Redraft Assistant</h3>
          <p className="text-muted-foreground mb-6 leading-relaxed">
            Season-long redraft guidance with live pick recommendations tuned specifically for your league's head-to-head and points settings.
          </p>
          <span className="inline-flex items-center text-primary font-semibold group-hover:underline">
            Open Tool <ArrowRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1" />
          </span>
        </a>

        <a href="/best-ball/" className="group relative rounded-2xl border border-border/50 bg-card p-8 transition-all hover:border-primary/50 hover:bg-secondary/20 shadow-sm hover:shadow-md block">
          <div className="flex justify-between items-start mb-6">
            <div className="h-12 w-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
              <Target className="h-6 w-6" />
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {copy.tag}
            </span>
          </div>
          <h3 className="font-display text-2xl font-bold text-foreground mb-3">Best Ball Assistant</h3>
          <p className="text-muted-foreground mb-6 leading-relaxed">
            Live pick-by-pick advice powered by ~2M historical Underdog BBM teams. Get real advance-rate data after every pick you make.
          </p>
          <span className="inline-flex items-center text-primary font-semibold group-hover:underline">
            Open Tool <ArrowRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1" />
          </span>
        </a>
      </div>
    </motion.section>
  );
}

function AnalysisSection() {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-100px" }}
      transition={{ duration: 0.4 }}
      className="py-16 border-t border-border/50"
      data-testid="section-analysis"
    >
      <div className="mb-10 text-center">
        <h2 className="font-display text-3xl font-bold text-foreground mb-4">Analysis</h2>
        <p className="text-muted-foreground text-base max-w-2xl mx-auto">
          Explore predictive models and big-picture metrics to see how your strategies play out.
        </p>
      </div>

      <div className="max-w-2xl mx-auto">
        <a href="/record-predictor/" className="group flex flex-col sm:flex-row gap-6 items-center rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8 transition-all hover:border-primary/50 hover:bg-secondary/30">
          <div className="h-16 w-16 shrink-0 rounded-2xl bg-primary/15 flex items-center justify-center text-primary">
            <Trophy className="h-8 w-8" />
          </div>
          <div className="text-center sm:text-left flex-1">
            <h3 className="font-display text-xl font-bold text-foreground mb-2">Season Record Predictor</h3>
            <p className="text-muted-foreground text-sm leading-relaxed mb-4">
              Pick every NFL game week by week, build the standings live, play out the playoffs, and see how your season stacks up against Vegas win totals.
            </p>
            <span className="inline-flex items-center text-primary font-semibold group-hover:underline">
              Open Predictor <ArrowRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1" />
            </span>
          </div>
        </a>
      </div>
    </motion.section>
  );
}

function PremiumSection() {
  const { entitlements, isLoading, isError, isSignedIn } = useEntitlements();
  const entitled = entitlements?.isPremium || entitlements?.isFounder;
  const unresolved = isLoading || isError || (isSignedIn && !entitlements);

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-100px" }}
      transition={{ duration: 0.4 }}
      className="py-16 border-t border-border/50"
      data-testid="section-premium"
    >
      <div className="max-w-3xl mx-auto">
        {entitled ? (
          <div className="rounded-xl border border-amber-400/30 bg-card p-5">
            <PremiumBadge />
            <h3 className="mt-3 text-base font-bold">Take Set the Edge Further</h3>
            <p className="mt-1 text-sm text-muted-foreground">Your account includes Premium access, including the custom rankings workspace. Advanced League IQ analytics are on the roadmap.</p>
            <Link href="/account" className="mt-4 inline-flex font-semibold text-primary">View your account</Link>
          </div>
        ) : unresolved ? (
          <div className="rounded-xl border border-amber-400/30 bg-card p-5">
            <PremiumBadge />
            <h3 className="mt-3 text-base font-bold">Take Set the Edge Further</h3>
            <p className="mt-1 text-sm text-muted-foreground">League IQ and the draft tools stay free. Premium adds the custom rankings workspace today.</p>
          </div>
        ) : <UpgradePrompt
          variant="card"
          title="Take Set the Edge Further"
          description="League IQ and the draft tools stay free. Premium adds the custom rankings workspace today: multiple ranking sets, tiers, ranking history and exports. Advanced League IQ analytics are on the roadmap."
          href="/premium"
          ctaLabel="Explore Premium"
        />}
      </div>
    </motion.section>
  );
}

export function Home() {
  const draftSeason = seasonPhase() === "DRAFT_SEASON";
  return (
    <div className="w-full px-4 sm:px-6">
      <Hero />
      {/* Lead with the draft assistants while drafts are happening; the rest
          of the year League IQ comes first. */}
      {draftSeason ? (
        <>
          <DraftToolsSection />
          <LeagueIQSection />
        </>
      ) : (
        <>
          <LeagueIQSection />
          <DraftToolsSection />
        </>
      )}
      <AnalysisSection />
      <PremiumSection />

      <motion.div
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true }}
        className="pb-24 pt-8 text-center"
      >
        <ShareDraftIQu />
      </motion.div>
    </div>
  );
}
