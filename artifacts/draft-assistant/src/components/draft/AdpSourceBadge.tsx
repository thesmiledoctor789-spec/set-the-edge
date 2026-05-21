import { Database, Info } from "lucide-react";
import { Link } from "wouter";
import { useAdpMeta } from "@/hooks/use-draft-api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

function classifySource(label: string | undefined): {
  kind: "underdog-personal" | "underdog-curated" | "fantasycalc" | "other";
  pretty: string;
} {
  const l = (label ?? "").toLowerCase();
  if (l.includes("your account") || l.includes("personal")) {
    return { kind: "underdog-personal", pretty: "Underdog Best Ball (your account)" };
  }
  if (l.includes("underdog")) {
    return { kind: "underdog-curated", pretty: "Underdog Best Ball (shared snapshot)" };
  }
  if (l.includes("fantasycalc")) {
    return { kind: "fantasycalc", pretty: "FantasyCalc consensus" };
  }
  return { kind: "other", pretty: label || "Unknown source" };
}

function formatAge(updatedAt: string | null | undefined): string {
  if (!updatedAt) return "unknown";
  const ms = Date.now() - new Date(updatedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const mins = Math.floor(ms / (1000 * 60));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function AdpSourceBadge() {
  const { data, isLoading } = useAdpMeta();

  if (isLoading || !data) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-full border border-border/40 bg-muted/30 px-2.5 py-1 text-[11px] text-muted-foreground/60">
        <Database className="w-3 h-3" />
        <span>Loading ADP…</span>
      </div>
    );
  }

  const { pretty, kind } = classifySource(data.source);
  const ageText = formatAge(data.updatedAt);
  const stale = data.stale;

  const toneClasses = stale
    ? "border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15"
    : "border-border/40 bg-muted/40 text-muted-foreground hover:bg-muted/60 hover:text-foreground";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="badge-adp-source"
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${toneClasses}`}
        >
          <Database className="w-3 h-3" />
          <span>
            ADP: <span className="font-semibold">{pretty}</span> · updated {ageText}
            {stale && data.ageDays !== null && (
              <span className="ml-1">({Math.round(data.ageDays)}d — stale)</span>
            )}
          </span>
          <Info className="w-3 h-3 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 text-xs leading-relaxed">
        <div className="space-y-2">
          <p className="font-semibold text-sm text-foreground">Where these picks come from</p>
          <p className="text-muted-foreground">
            Recommendations are ranked using the ADP source shown above. Sources can disagree —
            especially in the mid/late rounds — so it helps to know which feed is driving the
            advice.
          </p>
          <ul className="text-muted-foreground space-y-1 pl-3 list-disc">
            <li>
              <span className="text-foreground font-medium">Underdog Best Ball (your account)</span> —
              your real ADP, pulled live from Underdog.
            </li>
            <li>
              <span className="text-foreground font-medium">Underdog Best Ball (shared snapshot)</span> —
              a curated Underdog snapshot we refresh server-side.
            </li>
            <li>
              <span className="text-foreground font-medium">FantasyCalc consensus</span> — a
              cross-platform consensus blend, useful as a sanity check.
            </li>
          </ul>
          {kind !== "underdog-personal" && (
            <p className="pt-1 border-t border-border/40">
              Want your <span className="text-foreground font-medium">real Underdog ADP</span>?{" "}
              <Link
                href="/account"
                className="text-primary hover:underline font-medium"
                data-testid="link-connect-underdog-from-badge"
              >
                Connect your Underdog account
              </Link>
              .
            </p>
          )}
          {stale && (
            <p className="pt-1 border-t border-amber-500/30 text-amber-300/90">
              This snapshot is more than {data.staleThresholdDays} days old.{" "}
              {kind === "underdog-personal" ? (
                <Link href="/account" className="underline font-medium" data-testid="link-refresh-adp">
                  Refresh it from your Account page
                </Link>
              ) : (
                "A fresh server-side snapshot is overdue."
              )}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
