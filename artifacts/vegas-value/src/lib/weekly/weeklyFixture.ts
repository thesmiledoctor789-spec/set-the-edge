// Deterministic fixtures for weekly-board tests. Not shipped as a runtime
// fallback — the UI shows honest empty/error states instead of fake games.
import type { EventProps, WeeklyBoard } from "./weeklyModels";

export const LIVE_BOARD: WeeklyBoard = {
  season: 2026,
  week: 1,
  weekLabel: "Week 1",
  status: "live",
  lastSuccessfulUpdate: new Date().toISOString(),
  statusNote: null,
  books: [
    { key: "betmgm", available: true, marketCount: 120 },
    { key: "draftkings", available: true, marketCount: 118 },
    { key: "bet365", available: true, marketCount: 90 },
    { key: "fanduel", available: false, marketCount: 0 },
  ],
  eventCount: 1,
  events: [
    {
      eventId: "evt-cin-kc",
      startsAt: "2026-09-10T23:20:00.000Z",
      awayTeam: "CIN",
      homeTeam: "KC",
      week: 1,
      playerPropsAvailable: true,
      markets: {
        moneyline: {
          sides: [
            {
              side: "away",
              bestBook: "draftkings",
              books: [
                { book: "betmgm", odds: 140 },
                { book: "draftkings", odds: 145 },
                { book: "bet365", odds: 138 },
                // fanduel absent → Unavailable, never zero
              ],
            },
            {
              side: "home",
              bestBook: "betmgm",
              books: [
                { book: "betmgm", odds: -160 },
                { book: "draftkings", odds: -170 },
                { book: "bet365", odds: -165 },
              ],
            },
          ],
        },
        spread: {
          sides: [
            {
              side: "away",
              bestBook: null,
              books: [
                { book: "betmgm", line: 3.5, odds: -110 },
                { book: "draftkings", line: 3, odds: -115 },
                { book: "bet365", line: 3.5, odds: -105 },
              ],
            },
            {
              side: "home",
              bestBook: null,
              books: [
                { book: "betmgm", line: -3.5, odds: -110 },
                { book: "draftkings", line: -3, odds: -105 },
              ],
            },
          ],
        },
        total: {
          sides: [
            {
              side: "over",
              bestBook: "bet365",
              books: [
                { book: "betmgm", line: 47.5, odds: -110 },
                { book: "draftkings", line: 47.5, odds: -108 },
                { book: "bet365", line: 48, odds: -110 },
              ],
            },
            {
              side: "under",
              bestBook: "draftkings",
              books: [
                { book: "betmgm", line: 47.5, odds: -110 },
                { book: "draftkings", line: 47, odds: -112 },
              ],
            },
          ],
        },
      },
    },
  ],
};

export const EMPTY_LIVE_BOARD: WeeklyBoard = {
  season: 2026,
  week: null,
  weekLabel: "Preseason Week 2",
  status: "live",
  lastSuccessfulUpdate: new Date().toISOString(),
  statusNote: "No regular-season games are posted yet.",
  books: LIVE_BOARD.books,
  eventCount: 0,
  events: [],
};

export const STALE_BOARD: WeeklyBoard = {
  ...LIVE_BOARD,
  status: "stale",
  statusNote: "Sportsbook feed is delayed; showing the last cached board.",
  lastSuccessfulUpdate: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
};

export const RATE_LIMITED_BOARD: WeeklyBoard = {
  ...EMPTY_LIVE_BOARD,
  status: "rate_limited",
  statusNote: "Odds provider rate limit reached; retrying shortly.",
};

export const ERROR_BOARD: WeeklyBoard = {
  ...EMPTY_LIVE_BOARD,
  status: "error",
  statusNote: "Odds provider returned an error.",
};

export const EVENT_PROPS: EventProps = {
  eventId: "evt-cin-kc",
  homeTeam: "KC",
  awayTeam: "CIN",
  startsAt: "2026-09-10T23:20:00.000Z",
  lastSuccessfulUpdate: new Date().toISOString(),
  players: [
    {
      playerName: "Ja'Marr Chase",
      playerId: "p003",
      category: "receiving",
      markets: [
        {
          marketKey: "recYds",
          label: "Receiving Yards",
          sides: [
            {
              side: "over",
              bestBook: "bet365",
              books: [
                { book: "betmgm", line: 82.5, odds: -110 },
                { book: "bet365", line: 83.5, odds: -105 },
              ],
            },
            {
              side: "under",
              bestBook: "betmgm",
              books: [{ book: "betmgm", line: 82.5, odds: -110 }],
            },
          ],
        },
      ],
    },
    {
      playerName: "Patrick Mahomes",
      playerId: "p001",
      category: "passing",
      markets: [
        {
          marketKey: "passYds",
          label: "Passing Yards",
          sides: [
            {
              side: "over",
              bestBook: "draftkings",
              books: [{ book: "draftkings", line: 275.5, odds: -110 }],
            },
            {
              side: "under",
              bestBook: "draftkings",
              books: [{ book: "draftkings", line: 275.5, odds: -110 }],
            },
          ],
        },
      ],
    },
  ],
};
