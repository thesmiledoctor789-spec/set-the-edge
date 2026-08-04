import { Link, useLocation } from "wouter";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import { BetaBadge, FeedbackButton } from "@workspace/access";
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
import { ExportPdfButton } from "@/components/export-pdf";
import { PatchNotesButton } from "@/components/patch-notes";
import { cn } from "@/lib/utils";
import { Dices, RotateCcw } from "lucide-react";

export function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { picks, setAllPicks, resetAll } = usePicks();
  const picked = countPicked(picks);
  const progress = Math.round((picked / TOTAL_GAMES) * 100);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-background text-foreground">
      <header className="sticky top-0 z-50 w-full border-b border-border bg-card/80 backdrop-blur-md">
        <div className="container mx-auto flex h-16 items-center justify-between px-4">
          <a href="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity" title="Back to all tools">
            <BrandLogo className="h-8 w-8" />
            <BrandWordmark className="text-xl hidden sm:inline-block" />
            <BetaBadge className="hidden sm:inline-flex" />
          </a>
          
          <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto no-scrollbar mx-4">
            <NavTab href="/" current={location === "/"}>Regular Season</NavTab>
            <NavTab href="/playoffs" current={location === "/playoffs"}>Playoffs</NavTab>
            <NavTab href="/vegas" current={location === "/vegas"}>Vegas Verdicts</NavTab>
            <NavTab href="/tiers" current={location === "/tiers"}>Tiers</NavTab>
          </nav>

          <div className="flex items-center gap-4 shrink-0">
            <div className="hidden md:flex flex-col items-end">
              <span className="text-xs text-muted-foreground font-mono font-medium">{picked} / {TOTAL_GAMES}</span>
              <Progress value={progress} className="w-24 h-1.5 mt-1 bg-secondary [&>div]:bg-primary" />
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
            <PatchNotesButton />
            <ExportPdfButton />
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
                    This will clear all your regular season and playoff predictions. This action cannot be undone.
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
        </div>
      </header>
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
      "px-3 py-2 text-sm font-semibold rounded-md transition-colors whitespace-nowrap",
      current ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-secondary/80"
    )}>
      {children}
    </Link>
  );
}
