import { Link, useLocation } from "wouter";
import { History, Settings2, Trash2 } from "lucide-react";
import { useDraft } from "@/context/DraftContext";
import { cn } from "@/lib/utils";

function FlockLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} xmlns="http://www.w3.org/2000/svg">
      <rect width="36" height="36" rx="7" fill="#1c1c1c"/>
      <g opacity="0.95">
        <ellipse cx="18" cy="13" rx="5.5" ry="5" fill="white"/>
        <ellipse cx="18" cy="13.5" rx="4" ry="3.5" fill="#1c1c1c"/>
        <ellipse cx="18" cy="12.5" rx="2.5" ry="2.5" fill="white"/>
        <path d="M18 18 Q10 22 5 27 Q9 24 18 22 Q27 24 31 27 Q26 22 18 18Z" fill="white"/>
        <path d="M18 19.5 Q13 21 9 23 Q12 21.5 18 21 Q24 21.5 27 23 Q23 21 18 19.5Z" fill="#FF6600" opacity="0.85"/>
        <path d="M18 18 Q15 16 11 17 Q14 17.5 18 18.5 Q22 17.5 25 17 Q21 16 18 18Z" fill="white" opacity="0.7"/>
        <ellipse cx="23" cy="10" rx="1.5" ry="1" fill="white" opacity="0.8" transform="rotate(-20 23 10)"/>
        <ellipse cx="13" cy="10" rx="1.5" ry="1" fill="white" opacity="0.8" transform="rotate(20 13 10)"/>
        <ellipse cx="26" cy="13" rx="1.2" ry="0.8" fill="white" opacity="0.6" transform="rotate(-30 26 13)"/>
        <ellipse cx="10" cy="13" rx="1.2" ry="0.8" fill="white" opacity="0.6" transform="rotate(30 10 13)"/>
      </g>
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
