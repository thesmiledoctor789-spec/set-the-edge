import type { PublicGame } from '@workspace/sims-api-client-react';

/** Calendar math in Chicago, not the browser's local zone. Handles both DST offsets. */
export function releaseMs(kickoff: string): number {
  const d = new Date(kickoff);
  if (!Number.isFinite(d.getTime())) return NaN;
  const parts = new Intl.DateTimeFormat('en-US', {timeZone:'America/Chicago',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(d);
  const n = (type:string) => Number(parts.find(p => p.type === type)?.value);
  const date = new Date(Date.UTC(n('year'),n('month')-1,n('day')));
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay()+5)%7);
  date.setUTCHours(14); // 08:00 CST, or 09:00 CDT; resolve using the actual zone.
  const hour = Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',hourCycle:'h23'}).format(date));
  return date.getTime()+(8-hour)*3600_000;
}

export function activePeriod(games:PublicGame[], now=Date.now()): [number,number] | null {
  const rows = games.filter(g => g.kickoff).map(g => ({g, at:releaseMs(g.kickoff!)})).filter(r => Number.isFinite(r.at));
  const released = rows.filter(r => r.at <= now).sort((a,b) => b.at-a.at || b.g.week-a.g.week);
  const latest = released[0];
  if (!latest) return null;
  // Show an honest empty new week if its First simulations are delayed, rather
  // than keeping last week's picks labeled as this week's picks.
  const shifted = new Date(latest.at);
  let week=latest.g.week;
  while (week<18) {
    shifted.setUTCDate(shifted.getUTCDate()+7);
    const next=releaseMs(shifted.toISOString());
    if (next>now) break;
    week++;
  }
  return [latest.g.season,week];
}
