import { Link, useLocation } from "wouter";
import { History, Settings2, Trash2 } from "lucide-react";
import { useDraft } from "@/context/DraftContext";
import { cn } from "@/lib/utils";

function FlockLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} xmlns="http://www.w3.org/2000/svg">
      <rect width="36" height="36" rx="7" fill="#1c1c1c"/>
      <rect x="4" y="7" width="3.5" height="22" rx="1" fill="white"/>
      <rect x="4" y="7" width="13" height="3.5" rx="1" fill="white"/>
      <rect x="4" y="14.5" width="10" height="3" rx="1" fill="white"/>
      <rect x="19.5" y="7" width="3.5" height="22" rx="1" fill="white"/>
      <rect x="19.5" y="7" width="13" height="3.5" rx="1" fill="white"/>
      <rect x="19.5" y="14.5" width="10" height="3" rx="1" fill="white"/>
    </svg>
  );
}

export function Navbar() {
  const [location] = useLocation();
  const { isStarted, resetDraft } = useDraft();

  const handleReset = () => {
    if (confirm("Are you sure you want to reset the current draft? All progress will be lost.")) {
      resetDraft();
    }
  };

  return (
    <nav className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
      <div className="flex h-16 items-center px-4 max-w-7xl mx-auto justify-between">
        <div className="flex items-center gap-2.5">
          <FlockLogo className="h-9 w-9 shrink-0" />
          <span className="font-display font-bold text-xl tracking-tight hidden sm:inline-block">
            <span className="text-primary">Flock</span> Draft Assistant
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-4">
          <Link 
            href="/" 
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              location === "/" 
                ? "bg-primary/15 text-primary border border-primary/25" 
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
                ? "bg-primary/15 text-primary border border-primary/25" 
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
