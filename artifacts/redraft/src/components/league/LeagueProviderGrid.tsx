import { cn } from "@/lib/utils";
import { Settings, Link2, Swords } from "lucide-react";
import sleeperLogo from "@/assets/sleeper-logo.png";
import espnLogo from "@/assets/espn-logo.png";

export type Provider = "sleeper" | "espn" | "manual" | "sleeper-mock" | "mock" | "yahoo";

/** Capability-driven status badge shown on a provider card. */
type ProviderStatusTone = "positive" | "neutral" | "unavailable";

interface ProviderStatus {
  label: string;
  tone: ProviderStatusTone;
}

interface ProviderConfig {
  id: Provider;
  name: string;
  /** Short capability description surfaced on the card. */
  description?: string;
  /** Status badge (live-sync capability at a glance). */
  status?: ProviderStatus;
  comingSoon: boolean;
  logo?: string;
  logoClass?: string;
  icon?: React.ReactNode;
}

// Provider messaging is driven from ONE config object so capability copy is
// never scattered as hard-coded strings across the UI. Update copy here.
export const PROVIDERS: ProviderConfig[] = [
  {
    id: "sleeper",
    name: "Sleeper - Live Sync",
    description:
      "Connect your Sleeper league to automatically sync picks as the draft happens. Set the Edge will track player availability and update recommendations in real time.",
    status: { label: "Live Sync Supported", tone: "positive" },
    comingSoon: false,
    logo: sleeperLogo,
    logoClass: "rounded-full",
  },
  {
    id: "espn",
    name: "ESPN - Draft Sync",
    description:
      "Connect your ESPN league to import league settings, teams, draft order, and completed draft results. ESPN does not provide live pick-by-pick data for in-progress mock drafts through its public API.",
    status: { label: "Live Picks Unavailable", tone: "neutral" },
    comingSoon: false,
    logo: espnLogo,
    logoClass: "w-16 object-contain rounded-md bg-[#cc0000] px-2 py-1",
  },
  {
    id: "yahoo",
    name: "Yahoo - Coming Soon",
    description:
      "Yahoo integration is coming soon. Live pick synchronization is not currently available.",
    status: { label: "Live Sync Unavailable", tone: "unavailable" },
    comingSoon: true,
  },
  {
    id: "manual",
    name: "Manual Setup",
    description:
      "Build your league and draft manually. Enter opponent picks with Quick Pick as the draft unfolds.",
    comingSoon: false,
    icon: <Settings className="h-6 w-6 mb-2" />,
  },
  {
    id: "sleeper-mock",
    name: "Sleeper Mock Link",
    description:
      "Link a live Sleeper mock draft lobby for automatic pick synchronization.",
    comingSoon: false,
    icon: <Link2 className="h-6 w-6 mb-2" />,
  },
  {
    id: "mock",
    name: "Mock Draft",
    description: "Practice against Set the Edge's simulated opponents.",
    comingSoon: false,
    icon: <Swords className="h-6 w-6 mb-2" />,
  },
];

const STATUS_TONE: Record<ProviderStatusTone, string> = {
  positive: "border-success/40 bg-success/15 text-success",
  neutral: "border-primary/40 bg-primary/10 text-primary",
  unavailable: "border-border/60 bg-muted/50 text-muted-foreground",
};

interface LeagueProviderGridProps {
  selectedProvider: Provider | null;
  onSelectProvider: (provider: Provider) => void;
}

export function LeagueProviderGrid({ selectedProvider, onSelectProvider }: LeagueProviderGridProps) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 w-full">
      {PROVIDERS.map((p) => {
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
              "relative flex flex-col items-center justify-start p-6 pb-9 rounded-xl border-2 transition-all duration-200 text-center",
              p.comingSoon
                ? "opacity-70 cursor-not-allowed bg-card border-card-border"
                : isSelected
                  ? "border-primary bg-primary/5 shadow-[0_0_15px_rgba(217,101,42,0.15)] scale-[1.02]"
                  : "border-card-border bg-card hover:border-primary/50 hover:bg-card/80"
            )}
          >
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

            <span
              className={cn(
                "font-semibold tracking-tight",
                isSelected ? "text-foreground" : "text-muted-foreground"
              )}
              data-testid={`provider-name-${p.id}`}
            >
              {p.name}
            </span>

            {p.description && (
              <span
                className="mt-1.5 text-[11px] leading-snug text-muted-foreground/80"
                data-testid={`provider-desc-${p.id}`}
              >
                {p.description}
              </span>
            )}

            {p.status && (
              <span
                data-testid={`provider-status-${p.id}`}
                className={cn(
                  "absolute bottom-2 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                  STATUS_TONE[p.status.tone]
                )}
              >
                {p.status.label}
              </span>
            )}

            {p.comingSoon && !p.status && (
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
