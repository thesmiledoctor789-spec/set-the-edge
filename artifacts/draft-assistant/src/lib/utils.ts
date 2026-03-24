import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatPercentage(value: number | undefined | null): string {
  if (value === undefined || value === null) return "0.0%";
  return `${(value).toFixed(1)}%`;
}

// Underdog Base Advance Rate is ~16.7% (2 out of 12 advance from round 1)
export function getAdvanceRateColorClass(rate: number): string {
  if (rate >= 22) return "text-success border-success/30 bg-success/10";
  if (rate >= 16) return "text-primary border-primary/30 bg-primary/10";
  if (rate >= 10) return "text-warning border-warning/30 bg-warning/10";
  return "text-destructive border-destructive/30 bg-destructive/10";
}

export function getPositionColorClass(pos: string, isBg = true): string {
  const normalized = pos.toUpperCase();
  if (isBg) {
    switch (normalized) {
      case 'QB': return "bg-[hsl(var(--pos-qb))] text-white";
      case 'RB': return "bg-[hsl(var(--pos-rb))] text-white";
      case 'WR': return "bg-[hsl(var(--pos-wr))] text-[hsl(144_100%_11%)]";
      case 'TE': return "bg-[hsl(var(--pos-te))] text-white";
      default: return "bg-secondary text-secondary-foreground";
    }
  } else {
    switch (normalized) {
      case 'QB': return "text-[hsl(var(--pos-qb))]";
      case 'RB': return "text-[hsl(var(--pos-rb))]";
      case 'WR': return "text-[hsl(var(--pos-wr))]";
      case 'TE': return "text-[hsl(var(--pos-te))]";
      default: return "text-foreground";
    }
  }
}

// Snake draft pick calculator
export function calculateOverallPick(round: number, draftPosition: number, totalTeams: number): number {
  const isEvenRound = round % 2 === 0;
  const pickInRound = isEvenRound ? (totalTeams - draftPosition + 1) : draftPosition;
  return ((round - 1) * totalTeams) + pickInRound;
}
