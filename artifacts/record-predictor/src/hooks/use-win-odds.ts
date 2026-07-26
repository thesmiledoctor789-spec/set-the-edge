import { useEffect, useState } from 'react';

export interface SeasonWinOdds {
  team: string;
  sportsbook: string;
  line: number;
  overOdds: number | null;
  underOdds: number | null;
  lastUpdated: string;
}

export const SPORTSBOOKS = ['DraftKings', 'BetMGM', 'bet365'] as const;

export interface TeamOdds {
  /** rows keyed by sportsbook name */
  books: Partial<Record<string, SeasonWinOdds>>;
  /** sportsbook with the best (highest) over price */
  bestOverBook: string | null;
  /** sportsbook with the best (highest) under price */
  bestUnderBook: string | null;
}

function groupByTeam(rows: SeasonWinOdds[]): Record<string, TeamOdds> {
  const byTeam: Record<string, TeamOdds> = {};
  for (const row of rows) {
    const entry = (byTeam[row.team] ??= { books: {}, bestOverBook: null, bestUnderBook: null });
    entry.books[row.sportsbook] = row;
  }
  for (const entry of Object.values(byTeam)) {
    let bestOver = -Infinity;
    let bestUnder = -Infinity;
    for (const row of Object.values(entry.books)) {
      if (!row) continue;
      // Higher American odds = better payout (-105 beats -115; +120 beats -110).
      if (row.overOdds != null && row.overOdds > bestOver) {
        bestOver = row.overOdds;
        entry.bestOverBook = row.sportsbook;
      }
      if (row.underOdds != null && row.underOdds > bestUnder) {
        bestUnder = row.underOdds;
        entry.bestUnderBook = row.sportsbook;
      }
    }
  }
  return byTeam;
}

export function formatAmerican(odds: number | null | undefined): string {
  if (odds == null) return '—';
  return odds > 0 ? `+${odds}` : `${odds}`;
}

/**
 * Fetches cached season win-total odds from the backend (never calls the
 * odds provider directly from the browser).
 */
export function useWinOdds() {
  const [oddsByTeam, setOddsByTeam] = useState<Record<string, TeamOdds>>({});
  const [asOf, setAsOf] = useState<Date | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/season-win-odds');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows: SeasonWinOdds[] = await res.json();
        if (!cancelled) {
          setOddsByTeam(groupByTeam(rows));
          // Most recent lastUpdated across all rows = "lines as of" date.
          let latest: Date | null = null;
          for (const row of rows) {
            const d = new Date(row.lastUpdated);
            if (!Number.isNaN(d.getTime()) && (!latest || d > latest)) latest = d;
          }
          setAsOf(latest);
        }
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return { oddsByTeam, asOf, loading, error };
}
