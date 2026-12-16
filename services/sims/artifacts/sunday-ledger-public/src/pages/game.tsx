import { useEffect, useMemo } from 'react';
import { Link, useParams } from 'wouter';
import { ArrowLeft } from 'lucide-react';
import { Empty, ErrorState, Section, Skeleton } from '@/components/shell';
import { OfficialCard } from '@/components/official-card';
import { BoxScore } from '@/components/box-score';
import { PublishedReplay } from '@/components/replay';
import { setMeta } from '@/lib/ledger';
import { useLedger, useGameDetail } from '@/lib/official';

export default function GamePage() {
  const { id } = useParams<{ id: string }>();
  const q = useLedger();
  const gid = decodeURIComponent(id ?? '');
  const g = useMemo(() => q.data?.games.find((x) => x.game_id === gid), [q.data, gid]);
  // The card shows at once from the board data; player projections and the replay follow.
  const d = useGameDetail(g ? gid : undefined);
  const full = d.data?.game;
  useEffect(() => {
    if (g) setMeta(`${g.away_team} at ${g.home_team} · Sunday Ledger`, `Week ${g.week} ${g.season}: model picks for spread, total and winner.`);
    else setMeta('Game · Sunday Ledger', 'NFL model picks.');
  }, [g]);

  const back = <Link href="/" className="inline-flex items-center gap-1.5 text-[.78rem] font-semibold mb-4 transition-colors hover:opacity-70" style={{ color: 'var(--sl-teal)' }} data-testid="link-back"><ArrowLeft className="w-3.5 h-3.5" />Games</Link>;
  if (q.isLoading) return <>{back}<Skeleton /></>;
  if (q.isError) return <>{back}<ErrorState onRetry={() => q.refetch()} /></>;
  if (!g) return <>{back}<Empty title="Game not published">This game has not been published, or the link is incorrect.</Empty></>;

  return (
    <>
      {back}
      <div className="max-w-2xl mx-auto flex flex-col gap-4">
        <OfficialCard g={g} detail />
        {full && <PublishedReplay game={full} />}
        <Section title="Projected box score" aside="Sim medians">
          {full ? <BoxScore players={full.players} summary={full.summary} away={g.away_team} home={g.home_team} idPrefix="public-box" />
            : d.isError ? <ErrorState onRetry={() => d.refetch()} /> : <Skeleton />}
        </Section>
      </div>
    </>
  );
}
