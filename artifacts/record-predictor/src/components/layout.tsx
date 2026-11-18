import { Link, useLocation } from "wouter";
import {
  BrandHeader,
  BrandIdentity,
  ProductNavigation,
} from "@workspace/brand";
import { FeedbackButton } from "@workspace/access";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { usePicks } from "@/hooks/use-picks";
import { countPicked, simulateRemainingSeason, TOTAL_GAMES } from "@/lib/season";
import { Progress } from "@/components/ui/progress";
import { ExportImageButton } from "@/components/export-png";
import { cn } from "@/lib/utils";
import { Dices, RotateCcw } from "lucide-react";

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { picks, setAllPicks, resetAll } = usePicks();
  const picked = countPicked(picks);
  const progress = Math.round((picked / TOTAL_GAMES) * 100);

  const toolTabs = (
    <>
      <NavTab href="/" current={location === "/"}>Regular Season</NavTab>
      <NavTab href="/playoffs" current={location === "/playoffs"}>Playoffs</NavTab>
      <NavTab href="/vegas" current={location === "/vegas"}>Vegas Verdicts</NavTab>
      <NavTab href="/tiers" current={location === "/tiers"}>Tiers</NavTab>
    </>
  );

  return (
    <div className="min-h-[100dvh] flex flex-col bg-background text-foreground">
      <BrandHeader
        variant="tool"
        innerClassName="container mx-auto px-4"
        secondaryContent={
          <>
            {/* Wide screens: predictor tabs as a strip under the global navigation. */}
            <nav className="brand-nav hidden lg:flex" aria-label="Record Predictor navigation">
              {toolTabs}
            </nav>
            {/* Narrow screens: product navigation on the second row. */}
            <ProductNavigation activeProduct="analysis" className="flex-wrap lg:hidden" />
          </>
        }
      >
        <a href="/" className="brand-identity shrink-0 hover:opacity-80 transition-opacity" title="Back to all tools">
          <BrandIdentity variant="tool" wordmark="responsive" />
        </a>

        {/* overflow-visible: the Draft Tools submenu is absolutely positioned. */}
        <nav className="brand-nav min-w-0 flex-1 lg:overflow-visible" aria-label="Global navigation">
          <ProductNavigation activeProduct="analysis" className="hidden lg:flex" />
          <div className="flex items-center lg:hidden">{toolTabs}</div>
        </nav>

        <div className="flex shrink-0 items-center gap-4">
          <div className="hidden flex-col items-end xl:flex">
            <span className="text-xs font-mono font-medium text-muted-foreground">{picked} / {TOTAL_GAMES}</span>
            <Progress value={progress} className="mt-1 h-1.5 w-24 bg-secondary [&>div]:bg-primary" />
          </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAllPicks(simulateRemainingSeason(picks))}
              disabled={picked === TOTAL_GAMES}
              className="hidden sm:flex border-border hover:bg-primary/10 hover:text-primary hover:border-primary/40 gap-1.5"
              title="Fill in every remaining regular-season game. Your existing picks are kept."
            >
              <Dices className="w-3.5 h-3.5" />
              Simulate
            </Button>
            <ExportImageButton />
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" className="flex border-border hover:bg-destructive/10 hover:text-destructive hover:border-destructive/30 px-2.5 sm:px-3" title="Reset all picks">
                  <RotateCcw className="w-3.5 h-3.5 sm:hidden" />
                  <span className="hidden sm:inline">Reset</span>
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Reset all picks?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This will clear all your regular season and playoff predictions. Completed game results remain applied. This action cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={resetAll} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                    Reset Picks
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
      </BrandHeader>
      <main className="flex-1 flex flex-col overflow-hidden relative">
        {children}
      </main>
      {/* No ClerkProvider in this app — feedback is submitted anonymously. */}
      <FeedbackButton withAuth={false} />
    </div>
  );
}

function NavTab({ href, current, children }: { href: string; current: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} className={cn(
      "brand-nav__link whitespace-nowrap",
      current ? "brand-nav__link--active" : ""
    )}>
      {children}
    </Link>
  );
}
