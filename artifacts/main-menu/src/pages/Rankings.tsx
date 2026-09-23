import { ListOrdered } from "lucide-react";
import { LeagueAuthBoundary } from "@/components/leagues/LeagueAuthBoundary";
import { Card, CardContent } from "@/components/ui/card";

/** Standalone player rankings, not league-team Power Rankings. */
export function Rankings() {
  return (
    <LeagueAuthBoundary
      title="Sign in to Rankings"
      description="Sign in to access your DraftIQu player rankings workspace."
    >
      <section className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-14" aria-labelledby="rankings-title">
        <header className="mb-8">
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-primary">Player Rankings</p>
          <h1 id="rankings-title" className="font-display text-3xl font-bold sm:text-4xl">Rankings</h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Your dedicated player rankings workspace, separate from League Power Rankings.
          </p>
        </header>
        <Card className="border-border/50 bg-card/50">
          <CardContent className="flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-5 rounded-xl bg-primary/10 p-4 text-primary">
              <ListOrdered className="h-8 w-8" aria-hidden="true" />
            </div>
            <h2 className="font-display text-xl font-semibold">Your rankings workspace</h2>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
              The workspace is ready for the next phase. Player lists and ranking tools are not available yet.
            </p>
            <p className="mt-6 max-w-lg border-t border-border/50 pt-6 text-xs leading-relaxed text-muted-foreground">
              Built to use DraftIQu’s existing player identities and Stats Guy Fantasy market values.
              No rankings or market values are loaded on this page yet.
            </p>
          </CardContent>
        </Card>
      </section>
    </LeagueAuthBoundary>
  );
}