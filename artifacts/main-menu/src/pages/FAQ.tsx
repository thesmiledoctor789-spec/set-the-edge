import { Link } from "wouter";
import { URLS } from "@workspace/access";

export function FAQ() {
  return (
    <div className="w-full max-w-3xl mx-auto px-4 py-16 sm:px-6 sm:py-24">
      <div className="mb-12 text-center">
        <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
          Frequently Asked Questions
        </h1>
        <p className="mt-4 text-lg text-muted-foreground">
          Everything you need to know about Set the Edge and the founder program.
        </p>
      </div>

      <div className="space-y-8">
        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">What's included in the Free tier?</h3>
          <p className="text-muted-foreground leading-relaxed">
            The free tier covers the core tools with no limits: unlimited leagues, draft profiles, rankings, favorites, and tier management. We think the basics of draft prep should be available to everyone.
          </p>
        </section>

        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">What do I get with Premium?</h3>
          <p className="text-muted-foreground leading-relaxed">
            Premium adds live sync with Sleeper and ESPN, so your draft board updates automatically as picks are made. It also includes custom projection editing, the Player Compare tool, PDF cheat sheet exports, and every future premium tool we build.
          </p>
        </section>

        <section className="rounded-2xl border border-primary/30 bg-primary/5 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">What is a Founding Member?</h3>
          <p className="text-muted-foreground leading-relaxed">
            As a thank you to our earliest supporters, anyone who creates a free account before August 17, 2026 automatically becomes a Founding Member. Founders receive lifetime Premium status and will never be billed for Set the Edge tools. Once the deadline passes, the offer closes for good.
          </p>
        </section>

        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">How does billing work?</h3>
          <p className="text-muted-foreground leading-relaxed">
            Premium subscriptions are processed securely via Stripe. You can choose between a monthly plan ($12/mo) or our annual plan ($60/yr). You can manage your subscription, update payment methods, or cancel at any time through the <a href={URLS.account} className="text-primary hover:underline">Account dashboard</a>.
          </p>
        </section>

        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">How do I cancel my subscription?</h3>
          <p className="text-muted-foreground leading-relaxed">
            You can cancel anytime via your <a href={URLS.account} className="text-primary hover:underline">Account dashboard</a> by clicking "Manage Billing". Your premium access will continue until the end of your current billing period.
          </p>
        </section>
        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">How are player values set for my league?</h3>
          <p className="text-muted-foreground leading-relaxed">
            Values start from market values priced for a 12-team PPR league. For any other setup, each player&apos;s season stat line is scored under that league&apos;s rules and compared with a replacement player at his position, the best one who would not start once every team fills its lineup. A player&apos;s value moves by how much that gap changes. Nothing is raised or lowered by position alone: a tight end premium only helps tight ends who out-catch the replacement tight end, and superflex lifts quarterbacks because the replacement quarterback gets worse. Half-PPR and standard rankings are built the same way. Players without enough games this season move with the typical player at their position.
          </p>
        </section>
        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">How does the Trade Calculator pick a winner?</h3>
          <p className="text-muted-foreground leading-relaxed">
            Each side is credited with its players&apos; value above what a free agent would give, so two average players do not add up to one star. Sides within 8% of each other are called even. Premium members can switch from market values to their own rankings: your rankings are applied position by position, so the player you rank as RB13 is given the value of the market&apos;s RB13.
          </p>
        </section>
        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">How are completed trades graded?</h3>
          <p className="text-muted-foreground leading-relaxed">
            In a synced league, each finished two-team trade is graded on what happened after it. Only weeks a player started for his new team count, and each week is measured against the replacement level at his position in your league, so a quarterback is judged against other available quarterbacks rather than on raw points. Draft picks are shown but not graded.
          </p>
        </section>
        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">How do League Hub power rankings work?</h3>
          <p className="text-muted-foreground leading-relaxed">
            Each team gets a score from three parts: record (40%), the strength of its best starting lineup by player value (30%) and points scored (30%). Open any team to see its roster by position. Roster value charts add up player values for quarterbacks, running backs, receivers and tight ends, and the numbered pills show where each position group ranks in the league. Standings by week shows each team&apos;s place after every finished week, ordered by wins and then points scored.
          </p>
        </section>
        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">What does Luck measure?</h3>
          <p className="text-muted-foreground leading-relaxed">
            Luck is real wins minus deserved wins. Deserved wins come from how a team&apos;s score each week compares with every other team&apos;s score that week, so a team that keeps scoring in the top half but loses anyway shows as unlucky. Open a team to see the games behind the number: losses with a top-half score and wins with a bottom-half score.
          </p>
        </section>
        <section className="rounded-2xl border border-border/50 bg-secondary/10 p-6 sm:p-8">
          <h3 className="text-xl font-bold text-foreground mb-3">Where does the matchup win chance come from?</h3>
          <p className="text-muted-foreground leading-relaxed">
            Each starter has a projected score for the week: from our own Sims projections for the week Sims has simulated, and from Sleeper&apos;s projections for later weeks, both scored with your league&apos;s settings. A player&apos;s week is treated as landing around his projection, with a spread of 45% of it, and the win chance is how often one lineup&apos;s total beats the other&apos;s under that spread. Future weeks use each team&apos;s best projected lineup from its current roster.
          </p>
        </section>
      </div>

      <div className="mt-16 text-center">
        <Link href="/" className="inline-flex items-center justify-center rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-background transition-colors hover:bg-primary/90">
          Back to Tools
        </Link>
      </div>
    </div>
  );
}