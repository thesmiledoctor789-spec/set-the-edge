import { Link, useLocation } from "wouter";
import { Activity, History, Settings2, Trash2 } from "lucide-react";
import { useDraft } from "@/context/DraftContext";
import { cn } from "@/lib/utils";

export function Navbar() {
  const [location] = useLocation();
  const { isStarted, resetDraft } = useDraft();

  const handleReset = () => {
    if (confirm("Are you sure you want to reset the current draft? All progress will be lost.")) {
      resetDraft();
    }
  };

  return (
    <nav className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/80 backdrop-blur-xl">
      <div className="flex h-16 items-center px-4 max-w-7xl mx-auto justify-between">
        <div className="flex items-center gap-2">
          <div className="bg-primary/20 p-2 rounded-lg border border-primary/30">
            <Activity className="h-5 w-5 text-primary text-glow" />
          </div>
          <span className="font-display font-bold text-xl tracking-tight hidden sm:inline-block">
            Underdog<span className="text-primary">Assistant</span>
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-4">
          <Link 
            href="/" 
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              location === "/" 
                ? "bg-secondary text-foreground" 
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
            )}
          >
            <Settings2 className="h-4 w-4" />
            <span className="hidden sm:inline">Live Draft</span>
          </Link>
          
          <Link 
            href="/historical" 
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              location === "/historical" 
                ? "bg-secondary text-foreground" 
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
            )}
          >
            <History className="h-4 w-4" />
            <span className="hidden sm:inline">Historical Data</span>
          </Link>

          {isStarted && (
            <button
              onClick={handleReset}
              className="ml-2 flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors"
              title="Reset Draft"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
