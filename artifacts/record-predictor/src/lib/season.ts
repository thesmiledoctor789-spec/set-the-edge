// Season engine: standings, tiebreakers, playoff seeding, bracket progression, tiers.
// Pure functions — the UI layer owns state (picks) and calls these to derive everything else.

import { TEAMS, SCHEDULE, type Conference, type ScheduledGame, type TeamInfo } from "@/data/season2026";
import { TIE } from './results';

export type PickMap = Record<string, string>; // gameId -> winning team abbr

export interface TeamRecord {
  abbr: string;
  wins: number;
  losses: number;
  ties: number;
  divTies: number;
  confTies: number;
  divWins: number;
  divLosses: number;
  confWins: number;
  confLosses: number;
  gamesPicked: number;
  gamesRemaining: number;
}

const teamByAbbr: Record<string, TeamInfo> = Object.fromEntries(TEAMS.map((t) => [t.abbr, t]));

export function getTeam(abbr: string): TeamInfo {
  const t = teamByAbbr[abbr];
  if (!t) throw new Error(`Unknown team: ${abbr}`);
  return t;
}

export function gamesForWeek(week: number): ScheduledGame[] {
  return SCHEDULE.filter((g) => g.week === week);
}

export const TOTAL_WEEKS = 18;

/** A game is treated as over this long after kickoff. */
const GAME_DURATION_MS = 4 * 60 * 60 * 1000;

/**
 * The week to open on: the first week that still has a game left to play.
 * Before the season this is Week 1; after the final game it is the last week.
 */
export function currentWeek(now: number = Date.now(), schedule: ScheduledGame[] = SCHEDULE): number {
  let lastWeek = 1;
  let current: number | null = null;
  for (const game of schedule) {
    if (game.week > lastWeek) lastWeek = game.week;
    const kickoff = Date.parse(game.date);
    if (Number.isNaN(kickoff)) continue;
    if (kickoff + GAME_DURATION_MS > now && (current === null || game.week < current)) {
      current = game.week;
    }
  }
  return current ?? lastWeek;
}
export const TOTAL_GAMES = SCHEDULE.length;

function sameDivision(a: string, b: string): boolean {
  const ta = teamByAbbr[a];
  const tb = teamByAbbr[b];
  return ta.conference === tb.conference && ta.division === tb.division;
}

function sameConference(a: string, b: string): boolean {
  return teamByAbbr[a].conference === teamByAbbr[b].conference;
}

/** Compute records for all 32 teams from the current picks. */
export function computeRecords(picks: PickMap): Record<string, TeamRecord> {
  const rec: Record<string, TeamRecord> = {};
  for (const t of TEAMS) {
    rec[t.abbr] = {
      abbr: t.abbr,
      wins: 0,
      losses: 0,
      ties: 0,
      divTies: 0,
      confTies: 0,
      divWins: 0,
      divLosses: 0,
      confWins: 0,
      confLosses: 0,
      gamesPicked: 0,
      gamesRemaining: 0,
    };
  }
  for (const g of SCHEDULE) {
    const winner = picks[g.id];
    if (!winner || (winner !== TIE && winner !== g.home && winner !== g.away)) {
      rec[g.home].gamesRemaining++;
      rec[g.away].gamesRemaining++;
      continue;
    }
    if (winner === TIE) {
      for (const abbr of [g.home, g.away]) {
        rec[abbr].ties++;
        rec[abbr].gamesPicked++;
        if (sameDivision(g.home, g.away)) rec[abbr].divTies++;
        if (sameConference(g.home, g.away)) rec[abbr].confTies++;
      }
      continue;
    }
    const loser = winner === g.home ? g.away : g.home;
    rec[winner].wins++;
    rec[loser].losses++;
    rec[winner].gamesPicked++;
    rec[loser].gamesPicked++;
    if (sameDivision(g.home, g.away)) {
      rec[winner].divWins++;
      rec[loser].divLosses++;
    }
    if (sameConference(g.home, g.away)) {
      rec[winner].confWins++;
      rec[loser].confLosses++;
    }
  }
  return rec;
}

function winPct(w: number, l: number, ties = 0): number {
  const t = w + l + ties;
  return t === 0 ? 0 : (w + ties / 2) / t;
}

/** Head-to-head win pct of `a` vs the set `others`, from picked games only. */
function headToHeadPct(picks: PickMap, a: string, others: string[]): number {
  let w = 0;
  let l = 0;
  let ties = 0;
  for (const g of SCHEDULE) {
    const winner = picks[g.id];
    if (!winner) continue;
    const involvesA = g.home === a || g.away === a;
    if (!involvesA) continue;
    const opp = g.home === a ? g.away : g.home;
    if (!others.includes(opp)) continue;
    if (winner === TIE) ties++;
    else if (winner === a) w++;
    else l++;
  }
  return winPct(w, l, ties);
}

/**
 * Sort teams for standings/seeding using simplified NFL tiebreakers:
 * 1. Win pct  2. Head-to-head among tied teams  3. Division win pct
 * 4. Conference win pct  5. Lower preseason win total as final deterministic fallback.
 */
export function rankTeams(picks: PickMap, records: Record<string, TeamRecord>, teams: string[]): string[] {
  const sorted = [...teams];
  sorted.sort((a, b) => {
    const ra = records[a];
    const rb = records[b];
    const pa = winPct(ra.wins, ra.losses, ra.ties);
    const pb = winPct(rb.wins, rb.losses, rb.ties);
    if (pb !== pa) return pb - pa;
    const h2hA = headToHeadPct(picks, a, [b]);
    const h2hB = headToHeadPct(picks, b, [a]);
    if (h2hB !== h2hA) return h2hB - h2hA;
    const da = winPct(ra.divWins, ra.divLosses, ra.divTies);
    const dbp = winPct(rb.divWins, rb.divLosses, rb.divTies);
    if (dbp !== da) return dbp - da;
    const ca = winPct(ra.confWins, ra.confLosses, ra.confTies);
    const cb = winPct(rb.confWins, rb.confLosses, rb.confTies);
    if (cb !== ca) return cb - ca;
    // Deterministic fallback: higher Vegas total ranks first, then alphabetical.
    const va = teamByAbbr[a].winTotal;
    const vb = teamByAbbr[b].winTotal;
    if (vb !== va) return vb - va;
    return a.localeCompare(b);
  });
  return sorted;
}

export interface DivisionStanding {
  conference: Conference;
  division: string;
  teams: string[]; // ranked
}

export function computeDivisionStandings(picks: PickMap, records: Record<string, TeamRecord>): DivisionStanding[] {
  const out: DivisionStanding[] = [];
  for (const conf of ["AFC", "NFC"] as Conference[]) {
    for (const div of ["East", "North", "South", "West"]) {
      const members = TEAMS.filter((t) => t.conference === conf && t.division === div).map((t) => t.abbr);
      out.push({ conference: conf, division: div, teams: rankTeams(picks, records, members) });
    }
  }
  return out;
}

export interface ConferenceSeeding {
  conference: Conference;
  seeds: string[]; // 7 team abbrs, index 0 = 1-seed
}

/** NFL seeding: 4 division winners ranked 1-4, then 3 wildcards 5-7. */
export function computeSeeding(picks: PickMap, records: Record<string, TeamRecord>): ConferenceSeeding[] {
  const standings = computeDivisionStandings(picks, records);
  return (["AFC", "NFC"] as Conference[]).map((conf) => {
    const divs = standings.filter((s) => s.conference === conf);
    const winners = divs.map((d) => d.teams[0]);
    const rankedWinners = rankTeams(picks, records, winners);
    const rest = divs.flatMap((d) => d.teams.slice(1));
    const wildcards = rankTeams(picks, records, rest).slice(0, 3);
    return { conference: conf, seeds: [...rankedWinners, ...wildcards] };
  });
}

// ---------- Playoffs ----------
// Playoff picks are stored separately: round key -> winner abbr per matchup id.
// Matchup ids are stable: "AFC-WC1" etc.

export type PlayoffPicks = Record<string, string>; // matchupId -> winner abbr

export interface PlayoffMatchup {
  id: string;
  round: "WC" | "DIV" | "CONF" | "SB";
  conference: Conference | "SB";
  home: string | null; // higher seed
  away: string | null;
  homeSeed: number | null;
  awaySeed: number | null;
}

/**
 * Build the full playoff bracket given seeding and playoff picks so far.
 * Wild card: 2v7, 3v6, 4v5 (1-seed bye). Divisional: 1-seed hosts lowest
 * remaining seed; other two winners meet. Reseeding per NFL rules.
 */
export function buildBracket(seeding: ConferenceSeeding[], playoffPicks: PlayoffPicks): PlayoffMatchup[] {
  const matchups: PlayoffMatchup[] = [];
  const confWinners: Record<string, string | null> = { AFC: null, NFC: null };

  for (const { conference, seeds } of seeding) {
    const seedOf: Record<string, number> = {};
    seeds.forEach((t, i) => (seedOf[t] = i + 1));

    const wcPairs: [number, number][] = [
      [2, 7],
      [3, 6],
      [4, 5],
    ];
    const wcIds = wcPairs.map((_, i) => `${conference}-WC${i + 1}`);
    wcPairs.forEach(([h, a], i) => {
      matchups.push({
        id: wcIds[i],
        round: "WC",
        conference,
        home: seeds[h - 1] ?? null,
        away: seeds[a - 1] ?? null,
        homeSeed: h,
        awaySeed: a,
      });
    });

    const wcWinners = wcIds.map((id) => playoffPicks[id]).filter(Boolean) as string[];
    const allWcPicked = wcWinners.length === 3;

    // Divisional: reseed. 1-seed + 3 WC winners; 1 hosts lowest remaining, others meet.
    let divIds = [`${conference}-DIV1`, `${conference}-DIV2`];
    if (allWcPicked) {
      const ranked = [...wcWinners].sort((a, b) => seedOf[a] - seedOf[b]); // best seed first
      const lowest = ranked[ranked.length - 1];
      const others = ranked.slice(0, ranked.length - 1);
      matchups.push({
        id: divIds[0],
        round: "DIV",
        conference,
        home: seeds[0],
        away: lowest,
        homeSeed: 1,
        awaySeed: seedOf[lowest],
      });
      const [hi, lo] = others; // hi has better seed
      matchups.push({
        id: divIds[1],
        round: "DIV",
        conference,
        home: hi,
        away: lo,
        homeSeed: seedOf[hi],
        awaySeed: seedOf[lo],
      });
    } else {
      divIds.forEach((id) =>
        matchups.push({ id, round: "DIV", conference, home: null, away: null, homeSeed: null, awaySeed: null }),
      );
    }

    // Conference championship
    const divWinners = divIds.map((id) => playoffPicks[id]).filter(Boolean) as string[];
    const confId = `${conference}-CONF`;
    if (allWcPicked && divWinners.length === 2) {
      const [a, b] = divWinners;
      const home = seedOf[a] < seedOf[b] ? a : b;
      const away = home === a ? b : a;
      matchups.push({
        id: confId,
        round: "CONF",
        conference,
        home,
        away,
        homeSeed: seedOf[home],
        awaySeed: seedOf[away],
      });
      confWinners[conference] = playoffPicks[confId] ?? null;
    } else {
      matchups.push({ id: confId, round: "CONF", conference, home: null, away: null, homeSeed: null, awaySeed: null });
    }
  }

  matchups.push({
    id: "SB",
    round: "SB",
    conference: "SB",
    home: confWinners["AFC"],
    away: confWinners["NFC"],
    homeSeed: null,
    awaySeed: null,
  });

  return matchups;
}

/** Playoff matchup ids invalidated when regular-season picks (and thus seeding) change. */
export function prunePlayoffPicks(seeding: ConferenceSeeding[], playoffPicks: PlayoffPicks): PlayoffPicks {
  // Re-validate iteratively: a pick survives only if its matchup exists with both teams set
  // and the picked team is one of them.
  let current: PlayoffPicks = {};
  let changed = true;
  while (changed) {
    changed = false;
    const bracket = buildBracket(seeding, current);
    for (const m of bracket) {
      const pick = playoffPicks[m.id];
      if (pick && !current[m.id] && m.home && m.away && (pick === m.home || pick === m.away)) {
        current = { ...current, [m.id]: pick };
        changed = true;
      }
    }
  }
  return current;
}

// ---------- Vegas comparison & tiers ----------

export interface VegasComparison {
  abbr: string;
  wins: number;
  losses: number;
  ties: number;
  winTotal: number;
  overOdds: string;
  underOdds: string;
  diff: number; // projected wins minus Vegas total
  verdict: "OVER" | "UNDER" | "PUSH";
  complete: boolean; // all 17 games picked
}

export function computeVegasComparison(records: Record<string, TeamRecord>): VegasComparison[] {
  return TEAMS.map((t) => {
    const r = records[t.abbr];
    const diff = r.wins - t.winTotal;
    return {
      abbr: t.abbr,
      wins: r.wins,
      losses: r.losses,
      ties: r.ties,
      winTotal: t.winTotal,
      overOdds: t.overOdds,
      underOdds: t.underOdds,
      diff,
      verdict: (diff > 0 ? "OVER" : diff < 0 ? "UNDER" : "PUSH") as VegasComparison["verdict"],
      complete: r.gamesRemaining === 0,
    };
  }).sort((a, b) => b.wins - a.wins || b.diff - a.diff);
}

export interface WinTier {
  label: string;
  min: number;
  max: number;
  teams: string[]; // sorted by wins desc within tier
}

export const TIER_DEFS: { label: string; min: number; max: number }[] = [
  { label: "15-17 Wins", min: 15, max: 17 },
  { label: "12-14 Wins", min: 12, max: 14 },
  { label: "8-11 Wins", min: 8, max: 11 },
  { label: "4-7 Wins", min: 4, max: 7 },
  { label: "0-3 Wins", min: 0, max: 3 },
];

export function computeTiers(records: Record<string, TeamRecord>): WinTier[] {
  return TIER_DEFS.map((def) => ({
    ...def,
    teams: TEAMS.filter((t) => records[t.abbr].wins >= def.min && records[t.abbr].wins <= def.max)
      .sort((a, b) => records[b.abbr].wins - records[a.abbr].wins || a.abbr.localeCompare(b.abbr))
      .map((t) => t.abbr),
  }));
}

// ---------- Season simulator ----------

const SIM_MAX_VARIANCE = 3; // final wins stay within O/U total ± 3 (11.5 -> 8..15)

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Simulate all remaining (unpicked) regular-season games. Existing picks are
 * preserved. Each team's final win total is kept within SIM_MAX_VARIANCE of
 * its Vegas O/U total (e.g. an 11.5 total lands between 8 and 15 wins),
 * as far as the already-made picks allow.
 */
export function simulateRemainingSeason(picks: PickMap, rng: () => number = Math.random): PickMap {
  const next: PickMap = { ...picks };
  const remaining = SCHEDULE.filter((g) => !next[g.id]);
  if (remaining.length === 0) return next;

  // Current wins from locked picks + games left per team.
  const wins: Record<string, number> = {};
  const gamesLeft: Record<string, number> = {};
  const minW: Record<string, number> = {};
  const maxW: Record<string, number> = {};
  const target: Record<string, number> = {};
  for (const t of TEAMS) {
    wins[t.abbr] = 0;
    gamesLeft[t.abbr] = 0;
    minW[t.abbr] = clampInt(Math.ceil(t.winTotal - SIM_MAX_VARIANCE - 0.5), 0, 17);
    maxW[t.abbr] = clampInt(Math.floor(t.winTotal + SIM_MAX_VARIANCE + 0.5), 0, 17);
    // Random target inside the allowed band, centered on the Vegas total.
    const jitter = (rng() + rng()) * SIM_MAX_VARIANCE - SIM_MAX_VARIANCE; // triangular in [-3, 3]
    target[t.abbr] = Math.max(minW[t.abbr], Math.min(maxW[t.abbr], t.winTotal + jitter));
  }
  for (const g of SCHEDULE) {
    const w = next[g.id];
    if (w === TIE) continue;
    if (w) wins[w]++;
    else {
      gamesLeft[g.home]++;
      gamesLeft[g.away]++;
    }
  }

  // Shuffle remaining games so week-order bias doesn't accumulate.
  const order = [...remaining];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  // Pick winners weighted by how many wins each side still needs.
  for (const g of order) {
    const needH = Math.max(0.05, target[g.home] - wins[g.home]);
    const needA = Math.max(0.05, target[g.away] - wins[g.away]);
    const paceH = needH / Math.max(1, gamesLeft[g.home]);
    const paceA = needA / Math.max(1, gamesLeft[g.away]);
    const pHome = paceH / (paceH + paceA);
    const winner = rng() < pHome ? g.home : g.away;
    next[g.id] = winner;
    wins[winner]++;
    gamesLeft[g.home]--;
    gamesLeft[g.away]--;
  }

  // Repair pass: flip simulated games (never the user's locked picks) until
  // every team is inside its band. Each accepted flip strictly reduces the
  // total violation, so the loop terminates and cannot cycle. Considering the
  // per-flip *combined* delta (winner loses a win, loser gains one) lets it
  // route wins through intermediate teams instead of dead-ending when a
  // violator's direct opponents have no room.
  const violation = (abbr: string) => {
    if (wins[abbr] > maxW[abbr]) return wins[abbr] - maxW[abbr];
    if (wins[abbr] < minW[abbr]) return minW[abbr] - wins[abbr];
    return 0;
  };
  const violationIf = (abbr: string, w: number) => {
    if (w > maxW[abbr]) return w - maxW[abbr];
    if (w < minW[abbr]) return minW[abbr] - w;
    return 0;
  };
  for (let pass = 0; pass < 2000; pass++) {
    if (TEAMS.every((t) => violation(t.abbr) === 0)) break;
    let flipped = false;
    for (const g of order) {
      const winner = next[g.id]!;
      const loser = winner === g.home ? g.away : g.home;
      const delta =
        violationIf(winner, wins[winner] - 1) +
        violationIf(loser, wins[loser] + 1) -
        (violation(winner) + violation(loser));
      if (delta < 0) {
        next[g.id] = loser;
        wins[winner]--;
        wins[loser]++;
        flipped = true;
        break;
      }
    }
    if (!flipped) break; // no improving flip exists — locked picks bind; best effort
  }

  return next;
}

export function countPicked(picks: PickMap): number {
  return SCHEDULE.reduce((n, g) => (picks[g.id] ? n + 1 : n), 0);
}

export function weekComplete(picks: PickMap, week: number): boolean {
  return gamesForWeek(week).every((g) => !!picks[g.id]);
}
