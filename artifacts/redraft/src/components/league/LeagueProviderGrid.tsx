import { cn } from "@/lib/utils";
import { Settings, Lock, Link2, Swords } from "lucide-react";
import sleeperLogo from "@/assets/sleeper-logo.png";
import espnLogo from "@/assets/espn-logo.png";

export type Provider = "sleeper" | "espn" | "manual" | "sleeper-mock" | "mock";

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
      logo: sleeperLogo,
      logoClass: "rounded-full",
    },
    {
      id: "espn" as const,
      name: "ESPN",
      comingSoon: false,
      logo: espnLogo,
      logoClass: "w-16 object-contain",
    },
    {
      id: "manual" as const,
      name: "Manual Setup",
      comingSoon: false,
      icon: <Settings className="h-6 w-6 mb-2" />,
    },
    {
      id: "sleeper-mock" as const,
      name: "Sleeper Mock Link",
      comingSoon: false,
      icon: <Link2 className="h-6 w-6 mb-2" />,
    },
    {
      id: "mock" as const,
      name: "Mock Draft",
      comingSoon: false,
      icon: <Swords className="h-6 w-6 mb-2" />,
    },
  ];

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 w-full">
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
            aria-pressed={isSelected}
            data-testid={`provider-${p.id}`}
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
            
            {"logo" in p && p.logo ? (
              <img
                src={p.logo}
                alt={`${p.name} logo`}
                className={cn("h-10 w-10 mb-2", p.logoClass)}
              />
            ) : (
              <div className={cn("mb-1 transition-colors", isSelected ? "text-primary" : "text-muted-foreground")}>
                {p.icon}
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
