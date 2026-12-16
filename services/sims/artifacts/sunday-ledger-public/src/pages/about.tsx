import { useEffect } from 'react';
import { PageHead } from '@/components/shell';
import { setMeta } from '@/lib/ledger';

const BLOCKS = [
  ['Efficiency ratings', 'Each team is rated from play-by-play efficiency: how many points its offense creates and its defense allows per play, not just final scores.'],
  ['Opponent adjustment', 'Ratings are adjusted for who a team played, so a strong number against weak defenses counts for less.'],
  ['Quarterbacks and availability', 'The starting quarterback is set explicitly for every game, and key player absences adjust the projection. The QBs and injuries used are shown on each game page.'],
  ['What the market adds', 'The model also reads how the betting market rated each team through the previous week. It never sees the line of the game it is projecting. Player numbers are run on team scoring close to the market\'s, because the market has been the better guide to how many points a team scores.'],
  ['Who scores the touchdowns', 'A team\'s simulated touchdowns are handed to its players partly by their recent share of targets and carries and partly by where their touches have happened over their last twelve games: a carry inside the five is worth far more than one at midfield. Streaks, being "due" and how many touchdowns a defense has allowed to a position were tested and are not used, because none of them predicted who scores.'],
  ['10,000 simulations', 'Each game is played out 10,000 times with realistic randomness. Scores, win and cover probabilities, totals and player ranges are read straight from those outcomes. Weather and roof feed the model through temperature and wind.'],
  ['How picks become official', 'A pick is published before kickoff with one fresh market pull. Each publication records the exact line and a timestamp and is never overwritten; the last one before kickoff counts.'],
  ['How picks are graded', 'A pick is official once it is published before kickoff, and the last version published before kickoff is the one that counts. Every published game is graded on winner, spread and total, close calls included, against the line at publication. Week 8 ran before launch and is shown separately, outside the official totals. Official props are the weekly Top 10 Starters and Top 10 Backups, frozen at publish; TD lottos keep their own record.'],
  ['Caveats', 'Simulations describe uncertainty; they do not remove it. A 60% outcome fails four times in ten. Lines move, and closing line value (CLV) is shown so you can judge timing, not just results.'],
];

export default function About() {
  useEffect(() => { setMeta('Sunday Ledger · Methodology', 'How Sunday Ledger simulates every NFL game 10,000 times, and how picks are published and graded.'); }, []);
  return (
    <div className="max-w-2xl">
      <PageHead kicker="Methodology" title="How the ledger works">Plain English, no black box.</PageHead>
      <div className="sl-card divide-y" style={{ borderColor: 'var(--sl-line)' }}>
        {BLOCKS.map(([t, b], i) => (
          <div key={t} className="p-4 grid grid-cols-[2rem_1fr] gap-2" style={{ borderColor: 'var(--sl-line)' }}>
            <span className="sl-mono text-[.7rem] pt-1" style={{ color: 'var(--sl-rust)' }}>{String(i + 1).padStart(2, '0')}</span>
            <div><h2 className="sl-serif text-[1.15rem] font-semibold" style={{ color: 'var(--sl-forest)' }}>{t}</h2><p className="text-[.86rem] leading-relaxed mt-1">{b}</p></div>
          </div>
        ))}
      </div>
    </div>
  );
}
