import { useEffect, useState } from "react";
import { getPositionColorClass } from "@/components/rankings/PlayerRow";

interface PreviewPlayer {
  rank: number;
  playerName: string;
  position: string;
  team: string | null;
}

interface PreviewResponse {
  status: string;
  sourceAsOf: string | null;
  limit: number;
  totalPlayers: number;
  players: PreviewPlayer[];
}

type PreviewState =
  | { phase: "loading" }
  | { phase: "error" }
  | { phase: "ready"; data: PreviewResponse };

/**
 * Signed-out look at the top of the Set the Edge market board. Read-only and
 * limited to the first players; the full board, filters and the custom
 * rankings workspace need an account.
 */
export function RankingsPreview() {
  const [state, setState] = useState<PreviewState>({ phase: "loading" });

  useEffect(() => {
    if (typeof fetch !== "function") {
      setState({ phase: "error" });
      return;
    }
    let cancelled = false;
    fetch("/api/rankings/preview")
      .then((response) => {
        if (!response.ok) throw new Error("Rankings preview unavailable");
        return response.json() as Promise<PreviewResponse>;
      })
      .then((data) => {
        if (!cancelled) setState({ phase: "ready", data });
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isLoading = state.phase === "loading";
  const isError = state.phase === "error";
  const data = state.phase === "ready" ? state.data : undefined;

  // Nothing to preview (disabled, not ready, or unavailable): the sign-in
  // prompt above stands on its own.
  if (isError || (!isLoading && !data?.players?.length)) return null;

  const asOf = data?.sourceAsOf ? new Date(data.sourceAsOf).toLocaleDateString() : null;
  const remaining = data ? Math.max(0, data.totalPlayers - data.players.length) : 0;

  return (
    <section
      className="mx-auto w-full max-w-2xl px-4 pb-16"
      aria-label="Market rankings preview"
      data-testid="rankings-preview"
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h2 className="font-display text-xl font-bold">
          Market Rankings preview
        </h2>
        <p className="text-xs text-muted-foreground">
          Top {data?.players.length ?? 25} · 1QB redraft market{asOf ? ` · updated ${asOf}` : ""}
        </p>
      </div>

      {isLoading ? (
        <div role="status" className="space-y-2">
          <span className="sr-only">Loading rankings preview…</span>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} aria-hidden="true" className="h-11 w-full animate-pulse rounded-lg bg-secondary/40" />
          ))}
        </div>
      ) : (
        <>
          <ol className="overflow-hidden rounded-xl border border-border/50 bg-card/40">
            {data!.players.map((player) => (
              <li
                key={`${player.rank}-${player.playerName}`}
                className="flex min-w-0 items-center gap-3 border-b border-border/30 px-3 py-2.5 last:border-0 sm:px-4"
              >
                <span className="w-7 shrink-0 text-right font-mono text-sm tabular-nums text-muted-foreground">
                  {player.rank}
                </span>
                <span className={`w-10 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-bold ${getPositionColorClass(player.position)}`}>
                  {player.position}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium" title={player.playerName}>
                  {player.playerName}
                </span>
                <span className="w-10 shrink-0 truncate text-xs text-muted-foreground">
                  {player.team ?? "FA"}
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-center">
            <p className="text-sm text-foreground">
              {remaining > 0
                ? `${remaining} more players, position filters and search are free with an account.`
                : "The full board, position filters and search are free with an account."}
            </p>
            <a
              href="/sign-up?redirect_url=%2Frankings"
              className="mt-3 inline-flex rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              See the full rankings
            </a>
          </div>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            Player market values provided by{" "}
            <a
              href="https://statsguyfantasy.com"
              target="_blank"
              rel="noreferrer"
              className="text-primary underline underline-offset-2"
            >
              Stats Guy Fantasy
            </a>
            .
          </p>
        </>
      )}
    </section>
  );
}
