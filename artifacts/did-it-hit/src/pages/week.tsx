import { Link, useParams } from "wouter";
import { getListBetsQueryKey, useListBets } from "@workspace/dih-api-client-react";
import { BetRow, EmptyState, ErrorState, RowsSkeleton } from "@/components/bits";
import { ShareButton } from "@/components/share-button";
import { errMsg } from "@/lib/format";

const LEAGUES = ["NFL", "NBA", "MLB", "NHL", "WNBA"];
const SEASON_TYPES = ["regular", "postseason"];

export default function WeekPage() {
  const { league = "", season = "", seasonType = "", week = "" } = useParams<{
    league: string;
    season: string;
    seasonType: string;
    week: string;
  }>();
  const weekNumber = Number(week);
  const valid = LEAGUES.includes(league) && /^\d{4}(-\d{2})?$/.test(season)
    && SEASON_TYPES.includes(seasonType) && Number.isSafeInteger(weekNumber)
    && weekNumber >= 1 && weekNumber <= 60;
  const params = { league, season, season_type: seasonType, week: weekNumber };
  const { data, isLoading, isError, error, refetch } = useListBets(params, {
    query: { queryKey: getListBetsQueryKey(params), enabled: valid },
  });

  if (!valid) {
    return <ErrorState title="Invalid week address" message="Choose a supported league, season, season type, and week." />;
  }

  const label = seasonType === "postseason" ? "Postseason" : "Regular season";
  const title = `${league} ${season} · ${label} · Week ${weekNumber}`;
  const sharePath = `/api/dih/share/weeks/${encodeURIComponent(league)}/${encodeURIComponent(season)}/${seasonType}/${weekNumber}`;

  return (
    <div className="space-y-6">
      <Link href="/" className="inline-flex text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-primary">
        ← Leaderboard
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="num text-[11px] font-bold uppercase tracking-[0.2em] text-primary">Weekly record</div>
          <h1 className="display mt-1 text-3xl font-extrabold sm:text-4xl">{title}</h1>
        </div>
        <ShareButton path={sharePath} label="Share week" />
      </header>
      <section className="overflow-hidden rounded-md border bg-card" aria-label={`${title} picks`}>
        {isLoading ? <RowsSkeleton rows={5} /> : isError ? (
          <ErrorState title="Week picks unavailable" message={errMsg(error)} onRetry={() => refetch()} />
        ) : data?.length ? (
          data.map((bet) => <BetRow key={bet.id} bet={bet} />)
        ) : (
          <EmptyState title="No picks for this week" body="No public picks match this league, season, season type, and week." />
        )}
      </section>
    </div>
  );
}
