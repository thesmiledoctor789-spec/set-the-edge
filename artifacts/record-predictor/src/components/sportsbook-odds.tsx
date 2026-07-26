import { cn } from '@/lib/utils';
import { formatAmerican, type TeamOdds } from '@/hooks/use-win-odds';

/**
 * One sportsbook cell: win-total line plus over/under prices.
 * Best Over price across books gets a green highlight; best Under a red one.
 */
export function SportsbookOddsCell({ odds, book }: { odds: TeamOdds | undefined; book: string }) {
  const row = odds?.books[book];
  if (!row) {
    return (
      <td className="px-2 py-3 text-center text-xs text-muted-foreground/50 font-sans">
        Odds unavailable
      </td>
    );
  }
  const isBestOver = odds?.bestOverBook === book;
  const isBestUnder = odds?.bestUnderBook === book;
  return (
    <td className="px-2 py-3 text-center">
      <div className="font-bold text-base">{row.line}</div>
      <div className="flex items-center justify-center gap-2 text-xs mt-0.5">
        <span
          className={cn(
            'px-1.5 py-0.5 rounded',
            isBestOver
              ? 'bg-success/20 text-success font-bold ring-1 ring-success/40'
              : 'text-muted-foreground',
          )}
          title={isBestOver ? 'Best Over price' : undefined}
        >
          O {formatAmerican(row.overOdds)}
        </span>
        <span
          className={cn(
            'px-1.5 py-0.5 rounded',
            isBestUnder
              ? 'bg-destructive/20 text-destructive font-bold ring-1 ring-destructive/40'
              : 'text-muted-foreground',
          )}
          title={isBestUnder ? 'Best Under price' : undefined}
        >
          U {formatAmerican(row.underOdds)}
        </span>
      </div>
    </td>
  );
}
