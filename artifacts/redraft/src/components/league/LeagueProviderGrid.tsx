import { cn } from "@/lib/utils";
import { Settings, Lock } from "lucide-react";

export type Provider = "sleeper" | "espn" | "yahoo" | "manual";

interface LeagueProviderGridProps {
  selectedProvider: Provider | null;
  onSelectProvider: (provider: Provider) => void;
}

export function LeagueProviderGrid({ selectedProvider, onSelectProvider }: LeagueProviderGridProps) {
  const providers = [
    {
      id: "sleeper" as const,
      name: "Sleeper",
      comingSoon: false,
      color: "bg-[#00ceb8]/10 border-[#00ceb8]/30 text-[#00ceb8]",
    },
    {
      id: "espn" as const,
      name: "ESPN",
      comingSoon: false,
      color: "bg-[#dd0000]/10 border-[#dd0000]/30 text-[#dd0000]",
    },
    {
      id: "yahoo" as const,
      name: "Yahoo!",
      comingSoon: false,
      color: "bg-[#400090]/10 border-[#400090]/30 text-[#9070f0]",
    },
    {
      id: "manual" as const,
      name: "Manual Setup",
      comingSoon: false,
      color: "bg-primary/10 border-primary/30 text-primary",
      icon: <Settings className="h-6 w-6 mb-2" />,
    },
  ];

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 w-full">
      {providers.map((p) => {
        const isSelected = selectedProvider === p.id;
        
        return (
          <button
            key={p.id}
            type="button"
            disabled={p.comingSoon}
            aria-disabled={p.comingSoon}
            aria-label={p.comingSoon ? `${p.name} (coming soon)` : p.name}
            onClick={() => onSelectProvider(p.id)}
            className={cn(
              "relative flex flex-col items-center justify-center p-6 rounded-xl border-2 transition-all duration-200 text-center",
              p.comingSoon 
                ? "opacity-60 cursor-not-allowed bg-card border-card-border grayscale"
                : isSelected
                  ? "border-primary bg-primary/5 shadow-[0_0_15px_rgba(255,194,26,0.15)] scale-[1.02]"
                  : "border-card-border bg-card hover:border-primary/50 hover:bg-card/80"
            )}
          >
            {p.comingSoon && (
              <div className="absolute top-2 right-2">
                <Lock className="h-3.5 w-3.5 text-muted-foreground/60" />
              </div>
            )}
            
            {p.icon ? (
              <div className={cn("mb-1 transition-colors", isSelected ? "text-primary" : "text-muted-foreground")}>
                {p.icon}
              </div>
            ) : (
              <div className={cn(
                "h-10 w-10 mb-2 rounded-full flex items-center justify-center text-lg font-bold font-display",
                p.comingSoon ? "bg-muted text-muted-foreground" : p.color
              )}>
                {p.name.charAt(0)}
              </div>
            )}
            
            <span className={cn(
              "font-semibold tracking-tight",
              isSelected ? "text-foreground" : "text-muted-foreground"
            )}>
              {p.name}
            </span>
            
            {p.comingSoon && (
              <span className="absolute bottom-2 text-[10px] uppercase font-bold tracking-wider text-muted-foreground/60">
                Coming soon
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
