// Reusable "+ Add to Parlay" toggle. Reflects whether the EXACT leg (by
// identity: event|market|selection|player|line|book) is already in the slip and
// flips to "Added". Clicking again removes it (toggle). Used on game market
// cells, expanded game markets, player prop sides, and Top Discrepancy cards —
// each passes the EXACT book+line shown (never the consensus).
import { Check, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useParlayOptional } from "@/hooks/useParlay";
import type { ParlayLegInput } from "@/lib/weekly/parlay/parlayModels";
import { cn } from "@/lib/utils";

export function AddToParlayButton({
  leg,
  size = "icon",
  className,
  testId,
}: {
  leg: ParlayLegInput;
  /** "icon" for compact cells, "label" for wider contexts (discrepancy cards). */
  size?: "icon" | "label";
  className?: string;
  testId?: string;
}) {
  const { toggleLeg, has } = useParlayOptional();
  const added = has(leg);

  const handleClick = (e: React.MouseEvent) => {
    // Never let the click bubble to a parent toggle (game row / discrepancy card).
    e.stopPropagation();
    toggleLeg(leg);
  };

  if (size === "icon") {
    return (
      <Button
        type="button"
        size="sm"
        variant={added ? "default" : "outline"}
        onClick={handleClick}
        aria-pressed={added}
        aria-label={added ? "Remove from parlay" : "Add to parlay"}
        title={added ? "Added to parlay — click to remove" : "Add to parlay"}
        className={cn("h-6 w-6 shrink-0 p-0", className)}
        data-testid={testId}
        data-added={added ? "true" : "false"}
      >
        {added ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
      </Button>
    );
  }

  return (
    <Button
      type="button"
      size="sm"
      variant={added ? "default" : "outline"}
      onClick={handleClick}
      aria-pressed={added}
      className={cn("h-7 gap-1.5 text-xs font-bold", className)}
      data-testid={testId}
      data-added={added ? "true" : "false"}
    >
      {added ? (
        <>
          <Check className="h-3.5 w-3.5" /> Added
        </>
      ) : (
        <>
          <Plus className="h-3.5 w-3.5" /> Add to Parlay
        </>
      )}
    </Button>
  );
}
