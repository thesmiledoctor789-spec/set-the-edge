// Deterministic fixtures for discrepancy-panel tests. Not a runtime fallback —
// the UI shows honest empty/error states instead of fabricated data. Covers a
// player-prop line+price discrepancy, a moneyline (price-only) game discrepancy,
// a stale-flagged item, and (indirectly, via items[].bookCount>=2) the
// minimum-two-book rule the backend enforces.
import type {
  DiscrepancyItem,
  DiscrepancyResponse,
} from "./discrepancyModels";

const NOW = new Date("2026-09-10T18:00:00.000Z").toISOString();

// Ja'Marr Chase receiving yards — line spread + best price on a different book.
export const CHASE_ITEM: DiscrepancyItem = {
  id: "disc-chase-recyds-over",
  eventId: "evt-cin-kc",
  eventLabel: "CIN @ KC",
  startsAt: "2026-09-10T23:20:00.000Z",
  marketKey: "player_receiving_yards",
  marketLabel: "Receiving Yards",
  marketClass: "player_prop",
  category: "receiving",
  playerName: "Ja'Marr Chase",
  providerPlayerId: "p-chase",
  selection: "over",
  selectionLabel: "OVER",
  consensusLine: 78.5,
  lineRange: { low: 77.5, high: 80.5, spread: 3.0 },
  highestLineBook: "FanDuel",
  lowestLineBook: "DraftKings",
  bestPrice: { book: "FanDuel", line: 80.5, odds: -110 },
  worstPrice: { book: "DraftKings", line: 77.5, odds: -115 },
  books: [
    { book: "draftkings", line: 77.5, odds: -115, lastUpdated: NOW },
    { book: "betmgm", line: 78.5, odds: -112, lastUpdated: NOW },
    { book: "fanduel", line: 80.5, odds: -110, lastUpdated: NOW },
    { book: "bet365", line: 78.5, odds: -118, lastUpdated: NOW },
  ],
  bookCount: 4,
  lineDiscrepancy: 88,
  priceDiscrepancy: 60,
  normalizedScore: 92,
  discrepancyType: "both",
  staleWarning: false,
  lastUpdated: NOW,
};

// Chiefs moneyline — price-only discrepancy (no line).
export const KC_ML_ITEM: DiscrepancyItem = {
  id: "disc-kc-ml-home",
  eventId: "evt-cin-kc",
  eventLabel: "CIN @ KC",
  startsAt: "2026-09-10T23:20:00.000Z",
  marketKey: "moneyline",
  marketLabel: "Moneyline",
  marketClass: "game",
  category: "game",
  playerName: null,
  providerPlayerId: null,
  selection: "home",
  selectionLabel: "Chiefs ML",
  consensusLine: null,
  lineRange: null,
  highestLineBook: null,
  lowestLineBook: null,
  bestPrice: { book: "FanDuel", line: null, odds: -130 },
  worstPrice: { book: "BetMGM", line: null, odds: -150 },
  books: [
    { book: "draftkings", line: null, odds: -145, lastUpdated: NOW },
    { book: "betmgm", line: null, odds: -150, lastUpdated: NOW },
    { book: "fanduel", line: null, odds: -130, lastUpdated: NOW },
  ],
  bookCount: 3,
  lineDiscrepancy: null,
  priceDiscrepancy: 71,
  normalizedScore: 74,
  discrepancyType: "price",
  staleWarning: false,
  lastUpdated: NOW,
};

// A game total flagged stale (one book's timestamp is materially older).
export const STALE_TOTAL_ITEM: DiscrepancyItem = {
  id: "disc-cinkc-total-over",
  eventId: "evt-cin-kc",
  eventLabel: "CIN @ KC",
  startsAt: "2026-09-10T23:20:00.000Z",
  marketKey: "total",
  marketLabel: "Game Total",
  marketClass: "game",
  category: "game",
  playerName: null,
  providerPlayerId: null,
  selection: "over",
  selectionLabel: "OVER 48.5",
  consensusLine: 48.5,
  lineRange: { low: 47.5, high: 49.5, spread: 2.0 },
  highestLineBook: "BetMGM",
  lowestLineBook: "DraftKings",
  bestPrice: { book: "DraftKings", line: 47.5, odds: -105 },
  worstPrice: { book: "BetMGM", line: 49.5, odds: -115 },
  books: [
    { book: "draftkings", line: 47.5, odds: -105, lastUpdated: NOW },
    {
      book: "betmgm",
      line: 49.5,
      odds: -115,
      lastUpdated: "2026-09-10T09:00:00.000Z",
    },
  ],
  bookCount: 2,
  lineDiscrepancy: 55,
  priceDiscrepancy: 40,
  normalizedScore: 58,
  discrepancyType: "line",
  staleWarning: true,
  lastUpdated: NOW,
};

export const DISCREPANCY_RESPONSE: DiscrepancyResponse = {
  season: 2026,
  week: 1,
  weekLabel: "Week 1",
  status: "live",
  statusNote: null,
  lastSuccessfulUpdate: NOW,
  freshnessThresholdHours: 6,
  items: [CHASE_ITEM, KC_ML_ITEM, STALE_TOTAL_ITEM],
};

/** Live board but nothing ranked (e.g. preseason single-book week). */
export const EMPTY_DISCREPANCY_RESPONSE: DiscrepancyResponse = {
  season: 2026,
  week: 2,
  weekLabel: "Preseason Week 2",
  status: "live",
  statusNote: null,
  lastSuccessfulUpdate: NOW,
  freshnessThresholdHours: 6,
  items: [],
};

/** Non-live status with a note and no items. */
export const UNAVAILABLE_DISCREPANCY_RESPONSE: DiscrepancyResponse = {
  season: 2026,
  week: 1,
  weekLabel: "Week 1",
  status: "unavailable",
  statusNote: "Live sportsbook data is temporarily unavailable.",
  lastSuccessfulUpdate: null,
  freshnessThresholdHours: 6,
  items: [],
};
