import { describe, expect, it } from "vitest";
import {
  computeWager,
  priceParlay,
} from "./parlayEngine";
import {
  identityOf,
  isSameGame,
  legsKeyOf,
  type DirectQuoteMap,
  type ParlayLeg,
  type PropSnapshotMap,
} from "./parlayModels";
import { americanToDecimal, decimalToAmerican } from "./odds";
import type { EventProps, WeeklyBoard } from "../weeklyModels";

// ── Leg builders ─────────────────────────────────────────────────────────
function leg(partial: Partial<ParlayLeg> & { book: string; odds: number }): ParlayLeg {
  const base = {
    eventId: "evt-1",
    eventLabel: "CIN @ KC",
    marketKey: "moneyline",
    marketLabel: "Moneyline",
    isPlayerProp: false,
    providerPlayerId: null as string | null,
    playerName: null as string | null,
    selection: "home",
    selectionLabel: "KC ML",
    line: null as number | null,
    lastUpdated: null as string | null,
    ...partial,
  };
  // Default the prop flag from providerPlayerId unless the partial set it.
  if (partial.isPlayerProp === undefined && base.providerPlayerId != null) {
    base.isPlayerProp = true;
  }
  return { ...base, id: identityOf(base) };
}

describe("identity + same-game detection (spec items 2, 13, 14, 15)", () => {
  it("same fields → same identity (duplicate); different line → different", () => {
    const a = { eventId: "e", marketKey: "recYds", selection: "over", providerPlayerId: "p", line: 78.5, book: "draftkings" };
    const b = { ...a, line: 80.5 };
    expect(identityOf(a)).toBe(identityOf({ ...a }));
    expect(identityOf(a)).not.toBe(identityOf(b));
  });

  it("same player different market = different identity (allowed)", () => {
    const a = { eventId: "e", marketKey: "recYds", selection: "over", providerPlayerId: "p", line: 78.5, book: "dk" };
    const b = { ...a, marketKey: "receptions" };
    expect(identityOf(a)).not.toBe(identityOf(b));
  });

  it("isSameGame true only when all legs share eventId", () => {
    expect(isSameGame([leg({ book: "dk", odds: -110 }), leg({ book: "dk", odds: -120, selection: "away", selectionLabel: "CIN ML" })])).toBe(true);
    expect(isSameGame([leg({ book: "dk", odds: -110 }), leg({ book: "dk", odds: -120, eventId: "evt-2" })])).toBe(false);
    expect(isSameGame([leg({ book: "dk", odds: -110 })])).toBe(false); // single leg
  });
});

describe("two-leg standard parlay (spec item 4)", () => {
  it("multiplies THIS book's decimal odds and converts back", () => {
    // Cross-game so it's a standard parlay.
    const legs = [
      leg({ book: "draftkings", odds: 150, eventId: "g1" }),
      leg({ book: "draftkings", odds: -110, eventId: "g2" }),
    ];
    const priced = priceParlay(legs);
    expect(priced.sameGame).toBe(false);
    expect(priced.basis).toBe("calculated");
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    const expectedDecimal = americanToDecimal(150) * americanToDecimal(-110);
    expect(dk.decimalOdds).toBeCloseTo(expectedDecimal, 10);
    expect(dk.americanOdds).toBe(decimalToAmerican(expectedDecimal));
    expect(dk.status).toBe("priced");
  });
});

describe("multi-leg standard parlay (spec item 5)", () => {
  it("prices a 3-leg parlay for the book offering all legs", () => {
    const legs = [
      leg({ book: "fanduel", odds: 120, eventId: "g1" }),
      leg({ book: "fanduel", odds: -110, eventId: "g2" }),
      leg({ book: "fanduel", odds: 200, eventId: "g3" }),
    ];
    const priced = priceParlay(legs);
    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    const exp = americanToDecimal(120) * americanToDecimal(-110) * americanToDecimal(200);
    expect(fd.decimalOdds).toBeCloseTo(exp, 10);
    expect(fd.status).toBe("priced");
  });
});

describe("best sportsbook + missing book/leg (spec items 10, 11, 12)", () => {
  it("picks the highest combined DECIMAL price and flags missing legs", () => {
    // DK has both legs; FanDuel only one (missing 1); BetMGM/bet365 none.
    const legs = [
      leg({ book: "draftkings", odds: 150, eventId: "g1" }),
      leg({ book: "draftkings", odds: -110, eventId: "g2" }),
    ];
    const priced = priceParlay(legs);
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    const mgm = priced.quotes.find((q) => q.book === "betmgm")!;
    expect(dk.status).toBe("priced");
    expect(fd.status).toBe("missing_leg");
    expect(fd.missingLegs).toBe(2); // FanDuel offers neither leg's snapshot
    expect(mgm.status).toBe("missing_leg");
    expect(priced.bestBook?.book).toBe("draftkings");
  });

  it("never substitutes another book's price for a missing leg", () => {
    const legs = [
      leg({ book: "draftkings", odds: 150, eventId: "g1" }),
      leg({ book: "fanduel", odds: -110, eventId: "g2" }),
    ];
    const priced = priceParlay(legs);
    // No single book offers BOTH snapshots → nobody can be fully priced.
    expect(priced.quotes.every((q) => q.status !== "priced")).toBe(true);
    expect(priced.bestBook).toBeNull();
  });
});

describe("wager calculation (spec item 19)", () => {
  it("computes profit + payout from the displayed combined odds", () => {
    const w = computeWager(625, 10); // +625 → decimal 7.25
    expect(w.payout).toBeCloseTo(72.5, 6);
    expect(w.profit).toBeCloseTo(62.5, 6);
  });
  it("returns null profit/payout when unpriced", () => {
    const w = computeWager(null, 10);
    expect(w.profit).toBeNull();
    expect(w.payout).toBeNull();
  });
});

describe("same-game parlay detection + estimated labeling (spec items 15, 17)", () => {
  it("all legs same event → sameGame + estimated basis", () => {
    const legs = [
      leg({ book: "draftkings", odds: -110, eventId: "evt-x", selection: "home", selectionLabel: "KC ML" }),
      leg({ book: "draftkings", odds: 120, eventId: "evt-x", marketKey: "total", selection: "over", selectionLabel: "Over", line: 48.5 }),
    ];
    const priced = priceParlay(legs);
    expect(priced.sameGame).toBe(true);
    expect(priced.basis).toBe("estimated");
  });
});

describe("direct quote vs calculated price (spec items 16, 22)", () => {
  // A same-game two-leg slip used across the direct-quote tests.
  const sgpLegs = [
    leg({ book: "draftkings", odds: -110, eventId: "evt-x" }),
    leg({ book: "draftkings", odds: 120, eventId: "evt-x", marketKey: "total", selection: "over", selectionLabel: "Over", line: 48.5 }),
  ];
  const sgpKey = legsKeyOf(sgpLegs);

  it("uses a VALID injected direct quote as authoritative, labeled direct", () => {
    const directQuotes: DirectQuoteMap = {
      draftkings: { book: "draftkings", odds: 300, status: "quoted", quoteType: "sgp", timestamp: null, legsKey: sgpKey },
    };
    const priced = priceParlay(sgpLegs, { directQuotes });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.basis).toBe("direct");
    expect(dk.americanOdds).toBe(300); // overrides the calculated multiply
    expect(priced.basis).toBe("direct");
  });

  it("marks a book unavailable when its (bound) direct quote is unsupported", () => {
    const priced = priceParlay(sgpLegs, {
      directQuotes: { draftkings: { book: "draftkings", odds: null, status: "unsupported", quoteType: "sgp", timestamp: null, legsKey: sgpKey } },
    });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.status).toBe("unavailable");
  });

  it("IGNORES a quote targeting the wrong book", () => {
    const priced = priceParlay(sgpLegs, {
      directQuotes: { draftkings: { book: "fanduel", odds: 300, status: "quoted", quoteType: "sgp", timestamp: null, legsKey: sgpKey } },
    });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.basis).not.toBe("direct");
    // Falls back to the calculated (estimated) price from the DK snapshot.
    expect(dk.status).toBe("priced");
    expect(dk.basis).toBe("estimated");
  });

  it("IGNORES a quote whose legsKey does not bind to the current slip", () => {
    const priced = priceParlay(sgpLegs, {
      directQuotes: { draftkings: { book: "draftkings", odds: 300, status: "quoted", quoteType: "sgp", timestamp: null, legsKey: "stale-key" } },
    });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.basis).not.toBe("direct");
  });

  it("IGNORES a quote with a mismatched quoteType (parlay for a same-game slip)", () => {
    const priced = priceParlay(sgpLegs, {
      directQuotes: { draftkings: { book: "draftkings", odds: 300, status: "quoted", quoteType: "parlay", timestamp: null, legsKey: sgpKey } },
    });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.basis).not.toBe("direct");
  });

  it("IGNORES a quote with non-finite / zero odds", () => {
    for (const bad of [NaN, Infinity, 0]) {
      const priced = priceParlay(sgpLegs, {
        directQuotes: { draftkings: { book: "draftkings", odds: bad, status: "quoted", quoteType: "sgp", timestamp: null, legsKey: sgpKey } },
      });
      const dk = priced.quotes.find((q) => q.book === "draftkings")!;
      expect(dk.basis).not.toBe("direct");
    }
  });

  it("IGNORES a quote missing a legsKey entirely", () => {
    const priced = priceParlay(sgpLegs, {
      directQuotes: { draftkings: { book: "draftkings", odds: 300, status: "quoted", quoteType: "sgp", timestamp: null } },
    });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.basis).not.toBe("direct");
  });
});

// ── Stale + line change + different line vs current board ─────────────────
const NOW = Date.parse("2026-09-10T18:00:00.000Z");

function boardWith(oddsHome: number, lineSpread: number | null = null): WeeklyBoard {
  return {
    season: 2026,
    week: 1,
    weekLabel: "Week 1",
    status: "live",
    lastSuccessfulUpdate: new Date(NOW).toISOString(),
    statusNote: null,
    books: [],
    eventCount: 1,
    events: [
      {
        eventId: "evt-1",
        startsAt: "2026-09-10T23:20:00.000Z",
        homeTeam: "KC",
        awayTeam: "CIN",
        playerPropsAvailable: false,
        markets: {
          moneyline: {
            sides: [
              { side: "home", books: [{ book: "draftkings", line: null, odds: oddsHome }] },
            ],
          },
          spread: {
            sides: [
              { side: "home", books: [{ book: "draftkings", line: lineSpread, odds: -110 }] },
            ],
          },
        },
      },
    ],
  };
}

describe("line change detection (spec item 21)", () => {
  it("flags a leg whose current board odds differ", () => {
    const legs = [leg({ book: "draftkings", odds: -145, eventId: "evt-1", selection: "home" })];
    const priced = priceParlay(legs, { board: boardWith(-160) });
    const state = priced.legStates[0];
    expect(state.status).toBe("line_changed");
    expect(state.currentOdds).toBe(-160);
    expect(priced.hasWarnings).toBe(true);
  });

  it("leaves an unchanged leg ok", () => {
    const legs = [leg({ book: "draftkings", odds: -145, eventId: "evt-1", selection: "home" })];
    const priced = priceParlay(legs, { board: boardWith(-145) });
    expect(priced.legStates[0].status).toBe("ok");
    expect(priced.hasWarnings).toBe(false);
  });

  it("marks a leg unavailable when its market/book is gone from the board", () => {
    const board = boardWith(-145);
    board.events[0].markets.moneyline = null;
    const legs = [leg({ book: "draftkings", odds: -145, eventId: "evt-1", selection: "home" })];
    const priced = priceParlay(legs, { board });
    expect(priced.legStates[0].status).toBe("unavailable");
  });
});

describe("stale leg detection (spec item 20)", () => {
  it("flags a leg older than the freshness threshold", () => {
    const stale = new Date(NOW - 8 * 60 * 60 * 1000).toISOString(); // 8h ago
    const legs = [leg({ book: "draftkings", odds: -145, eventId: "evt-1", selection: "home", lastUpdated: stale })];
    const priced = priceParlay(legs, { board: boardWith(-145), freshnessThresholdHours: 6, now: NOW });
    expect(priced.legStates[0].status).toBe("stale");
    expect(priced.legStates[0].ageMinutes).toBe(480);
  });
});

describe("different line notes (spec item 13)", () => {
  it("surfaces another book's different line without substituting it", () => {
    const board = boardWith(-110, -3.5);
    // Add a second book to the spread side at a DIFFERENT line.
    board.events[0].markets.spread!.sides[0].books.push({ book: "fanduel", line: -4.5, odds: -108 });
    const legs = [leg({ book: "draftkings", odds: -110, eventId: "evt-1", marketKey: "spread", selection: "home", selectionLabel: "KC spread", line: -3.5 })];
    const priced = priceParlay(legs, { board });
    expect(priced.differentLineNotes.length).toBe(1);
    expect(priced.differentLineNotes[0].book).toBe("fanduel");
    expect(priced.differentLineNotes[0].line).toBe(-4.5);
    // The parlay price for FanDuel is still missing_leg — never substituted.
    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    expect(fd.status).toBe("missing_leg");
  });
});

// ── Cross-book exact matching (architect fix #1) ─────────────────────────
/** Board with a two-leg game combination priced at several books. */
function crossBookBoard(): WeeklyBoard {
  return {
    season: 2026,
    week: 1,
    weekLabel: "Week 1",
    status: "live",
    lastSuccessfulUpdate: new Date(NOW).toISOString(),
    statusNote: null,
    books: [],
    eventCount: 2,
    events: [
      {
        eventId: "g1",
        startsAt: "2026-09-10T23:20:00.000Z",
        homeTeam: "KC",
        awayTeam: "CIN",
        playerPropsAvailable: false,
        markets: {
          moneyline: {
            sides: [
              {
                side: "home",
                books: [
                  { book: "draftkings", line: null, odds: 150 },
                  { book: "fanduel", line: null, odds: 145 },
                ],
              },
            ],
          },
        },
      },
      {
        eventId: "g2",
        startsAt: "2026-09-10T23:20:00.000Z",
        homeTeam: "HOU",
        awayTeam: "LV",
        playerPropsAvailable: false,
        markets: {
          total: {
            sides: [
              {
                side: "over",
                books: [
                  { book: "draftkings", line: 44.5, odds: -110 },
                  // FanDuel offers the SAME line 44.5 at different odds.
                  { book: "fanduel", line: 44.5, odds: -105 },
                ],
              },
            ],
          },
        },
      },
    ],
  };
}

describe("cross-book exact matching (architect fix #1)", () => {
  it("prices FanDuel from ITS OWN current odds when it offers every exact leg", () => {
    // User picked both legs at DraftKings.
    const legs = [
      leg({ book: "draftkings", odds: 150, eventId: "g1", selection: "home" }),
      leg({ book: "draftkings", odds: -110, eventId: "g2", marketKey: "total", selection: "over", selectionLabel: "Over", line: 44.5 }),
    ];
    const priced = priceParlay(legs, { board: crossBookBoard() });

    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    // FanDuel offers BOTH exact selections → priced from FanDuel's odds (145 & -105).
    const expected = americanToDecimal(145) * americanToDecimal(-105);
    expect(fd.status).toBe("priced");
    expect(fd.decimalOdds).toBeCloseTo(expected, 10);

    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.status).toBe("priced");
    const dkExpected = americanToDecimal(150) * americanToDecimal(-110);
    expect(dk.decimalOdds).toBeCloseTo(dkExpected, 10);

    // The leg row display still shows the user's picked book/odds (unchanged).
    expect(legs[0].book).toBe("draftkings");
    expect(legs[0].odds).toBe(150);
  });

  it("a book offering only a DIFFERENT line is missing + surfaced as a note", () => {
    const board = crossBookBoard();
    // Change FanDuel's total to a DIFFERENT line (45.5) — no longer an exact match.
    board.events[1].markets.total!.sides[0].books[1] = { book: "fanduel", line: 45.5, odds: -105 };
    const legs = [
      leg({ book: "draftkings", odds: 150, eventId: "g1", selection: "home" }),
      leg({ book: "draftkings", odds: -110, eventId: "g2", marketKey: "total", selection: "over", selectionLabel: "Over", line: 44.5 }),
    ];
    const priced = priceParlay(legs, { board });
    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    // FanDuel has g1 exact but g2 only at a different line → missing 1 leg.
    expect(fd.status).toBe("missing_leg");
    expect(fd.missingLegs).toBe(1);
    // …and the different line is surfaced as an informational note.
    const note = priced.differentLineNotes.find((n) => n.book === "fanduel");
    expect(note?.line).toBe(45.5);
  });
});

// ── One leg is a single selection, not a parlay (architect fix #4) ────────
describe("single-leg slip is not a parlay (architect fix #4)", () => {
  it("classifies a one-leg slip as basis 'single' (not calculated/estimated)", () => {
    const priced = priceParlay([leg({ book: "draftkings", odds: 150, eventId: "g1", selection: "home" })], { board: crossBookBoard() });
    expect(priced.legCount).toBe(1);
    expect(priced.sameGame).toBe(false);
    expect(priced.basis).toBe("single");
    // Per-book comparison for the single selection is still produced + useful.
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.status).toBe("priced");
    expect(dk.basis).toBe("single");
    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    expect(fd.status).toBe("priced"); // FanDuel offers the same exact selection
  });
});

// ── Prop-leg verification via retained snapshots (architect fix #3) ───────
function propSnapshot(overrides?: {
  line?: number | null;
  odds?: number;
  drop?: "player" | "market" | "side" | "book";
}): PropSnapshotMap {
  const line = overrides?.line ?? 78.5;
  const odds = overrides?.odds ?? -115;
  const side = { side: "over", books: [{ book: "fanduel", line, odds }] };
  const market = { marketKey: "recYds", label: "Receiving Yards", sides: [side] };
  const player = { playerName: "Ja'Marr Chase", playerId: "p-chase", category: "receiving", markets: [market] };
  const snap: EventProps = {
    eventId: "evt-cin-kc",
    homeTeam: "KC",
    awayTeam: "CIN",
    startsAt: "2026-09-10T23:20:00.000Z",
    lastSuccessfulUpdate: new Date(NOW).toISOString(),
    players: [player],
  };
  if (overrides?.drop === "player") snap.players = [];
  if (overrides?.drop === "market") player.markets = [];
  if (overrides?.drop === "side") market.sides = [];
  if (overrides?.drop === "book") side.books = [];
  return { "evt-cin-kc": snap };
}

function propLeg(over: Partial<ParlayLeg> = {}): ParlayLeg {
  return leg({
    book: "fanduel",
    odds: -115,
    eventId: "evt-cin-kc",
    marketKey: "recYds",
    marketLabel: "Receiving Yards",
    providerPlayerId: "p-chase",
    playerName: "Ja'Marr Chase",
    selection: "over",
    selectionLabel: "Over Receiving Yards",
    line: 78.5,
    ...over,
  });
}

describe("prop-leg verification via retained snapshots (architect fix #3)", () => {
  it("marks a prop leg 'unverified' when its event props were never fetched", () => {
    const priced = priceParlay([propLeg()], { board: null, propSnapshots: {} });
    expect(priced.legStates[0].status).toBe("unverified");
    expect(priced.hasWarnings).toBe(true);
  });

  it("leaves a prop leg 'ok' when the snapshot matches", () => {
    const priced = priceParlay([propLeg()], { propSnapshots: propSnapshot() });
    expect(priced.legStates[0].status).toBe("ok");
  });

  it("flags a prop leg 'line_changed' when the snapshot odds/line differ", () => {
    const priced = priceParlay([propLeg()], { propSnapshots: propSnapshot({ odds: -125 }) });
    expect(priced.legStates[0].status).toBe("line_changed");
    expect(priced.legStates[0].currentOdds).toBe(-125);
  });

  it("flags a prop leg 'unavailable' when the market/player is gone from the snapshot", () => {
    for (const drop of ["player", "market", "side", "book"] as const) {
      const priced = priceParlay([propLeg()], { propSnapshots: propSnapshot({ drop }) });
      expect(priced.legStates[0].status).toBe("unavailable");
    }
  });

  it("prices prop legs cross-book from the snapshot index", () => {
    // Two prop legs both offered by FanDuel in the snapshot → FanDuel priced.
    const snap = propSnapshot();
    // Add a second player market to the same event snapshot.
    snap["evt-cin-kc"]!.players.push({
      playerName: "Patrick Mahomes",
      playerId: "p-mahomes",
      category: "passing",
      markets: [{ marketKey: "passYds", label: "Passing Yards", sides: [{ side: "over", books: [{ book: "fanduel", line: 275.5, odds: -110 }] }] }],
    });
    const legs = [
      propLeg(),
      propLeg({ providerPlayerId: "p-mahomes", playerName: "Patrick Mahomes", marketKey: "passYds", marketLabel: "Passing Yards", line: 275.5, odds: -110 }),
    ];
    const priced = priceParlay(legs, { propSnapshots: snap });
    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    expect(fd.status).toBe("priced");
    const expected = americanToDecimal(-115) * americanToDecimal(-110);
    expect(fd.decimalOdds).toBeCloseTo(expected, 10);
  });
});

// ── RE-REVIEW FIX #1: stale-seed leak when the source book's line moved ──
describe("stale-seed guard (re-review fix #1)", () => {
  it("does NOT price the source book at withdrawn odds when its line moved", () => {
    // User added the DK spread at -3.5 / -110. Live board now shows DK at -4.0.
    const board = boardWith(-110, -4.0);
    board.events[0].markets.spread!.sides[0].books[0] = { book: "draftkings", line: -4.0, odds: -110 };
    const legs = [
      leg({ book: "draftkings", odds: -110, eventId: "evt-1", marketKey: "spread", selection: "home", selectionLabel: "KC spread", line: -3.5 }),
    ];
    const priced = priceParlay(legs, { board });

    // DK offers this market/side but only at a DIFFERENT line → the old -3.5
    // snapshot must NOT be seeded; DK cannot price the parlay at the old odds.
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.status).not.toBe("priced");
    expect(dk.status).toBe("missing_leg");

    // And the leg is honestly flagged as line_changed (now -4.0).
    expect(priced.legStates[0].status).toBe("line_changed");
    expect(priced.legStates[0].currentLine).toBe(-4.0);
  });

  it("still seeds the source book when live data has NO entry for it at all", () => {
    // No board at all → seeding fallback applies (book still priceable).
    const legs = [
      leg({ book: "draftkings", odds: -110, eventId: "evt-1", marketKey: "spread", selection: "home", line: -3.5 }),
    ];
    const priced = priceParlay(legs, {});
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.status).toBe("priced");
  });

  it("does not seed when the board has the book on this side but at a moved line, even for a 2-leg parlay", () => {
    const board = boardWith(-110, -4.0);
    board.events[0].markets.spread!.sides[0].books[0] = { book: "draftkings", line: -4.0, odds: -110 };
    const legs = [
      leg({ book: "draftkings", odds: -110, eventId: "evt-1", marketKey: "spread", selection: "home", line: -3.5 }),
      leg({ book: "draftkings", odds: -120, eventId: "evt-1", marketKey: "moneyline", selection: "home" }),
    ];
    const priced = priceParlay(legs, { board });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    // Spread leg's exact line is gone → DK is missing that leg (never resurrected).
    expect(dk.status).toBe("missing_leg");
    expect(dk.missingLegs).toBe(1);
  });
});

// ── RE-REVIEW FIX #2: null-ID player props ───────────────────────────────
describe("null-ID player props (re-review fix #2)", () => {
  function nullIdSnapshot(over?: { line?: number; odds?: number; drop?: boolean }): PropSnapshotMap {
    const side = { side: "over", books: [{ book: "fanduel", line: over?.line ?? 78.5, odds: over?.odds ?? -115 }] };
    const player = { playerName: "Ja'Marr Chase", playerId: null, category: "receiving", markets: [{ marketKey: "recYds", label: "Receiving Yards", sides: [side] }] };
    const snap: EventProps = {
      eventId: "evt-cin-kc",
      homeTeam: "KC",
      awayTeam: "CIN",
      startsAt: "2026-09-10T23:20:00.000Z",
      lastSuccessfulUpdate: new Date(NOW).toISOString(),
      players: over?.drop ? [] : [player],
    };
    return { "evt-cin-kc": snap };
  }

  function nullIdLeg(over: Partial<ParlayLeg> = {}): ParlayLeg {
    return leg({
      book: "fanduel",
      odds: -115,
      eventId: "evt-cin-kc",
      marketKey: "recYds",
      marketLabel: "Receiving Yards",
      isPlayerProp: true, // explicit — providerPlayerId is null
      providerPlayerId: null,
      playerName: "Ja'Marr Chase",
      selection: "over",
      selectionLabel: "Over Receiving Yards",
      line: 78.5,
      ...over,
    });
  }

  it("indexes + prices a null-ID prop from the snapshot (never the game path)", () => {
    const priced = priceParlay([nullIdLeg()], { propSnapshots: nullIdSnapshot() });
    const fd = priced.quotes.find((q) => q.book === "fanduel")!;
    expect(fd.status).toBe("priced");
    expect(fd.decimalOdds).toBeCloseTo(americanToDecimal(-115), 10);
  });

  it("re-verifies a null-ID prop against snapshots (ok / line_changed / gone)", () => {
    expect(priceParlay([nullIdLeg()], { propSnapshots: nullIdSnapshot() }).legStates[0].status).toBe("ok");
    expect(priceParlay([nullIdLeg()], { propSnapshots: nullIdSnapshot({ odds: -130 }) }).legStates[0].status).toBe("line_changed");
    expect(priceParlay([nullIdLeg()], { propSnapshots: nullIdSnapshot({ drop: true }) }).legStates[0].status).toBe("unavailable");
  });

  it("marks a null-ID prop 'unverified' (not a game leg) when no snapshot exists", () => {
    const priced = priceParlay([nullIdLeg()], { board: null, propSnapshots: {} });
    expect(priced.legStates[0].status).toBe("unverified");
  });

  it("a null-ID prop identity never collides with a game leg on the same event", () => {
    const propId = nullIdLeg().id;
    const gameId = leg({ book: "fanduel", odds: -115, eventId: "evt-cin-kc", marketKey: "recYds", selection: "over", line: 78.5 }).id;
    expect(propId).not.toBe(gameId);
  });
});

// ── RE-REVIEW FIX #3: unavailable/unsupported quote must check quoteType ──
describe("unavailable direct quote respects quoteType (re-review fix #3)", () => {
  const sgpLegs2 = [
    leg({ book: "draftkings", odds: -110, eventId: "evt-x" }),
    leg({ book: "draftkings", odds: 120, eventId: "evt-x", marketKey: "total", selection: "over", selectionLabel: "Over", line: 48.5 }),
  ];
  const key2 = legsKeyOf(sgpLegs2);

  it("IGNORES a wrong-type unsupported quote (does not mark the book unavailable)", () => {
    const priced = priceParlay(sgpLegs2, {
      directQuotes: { draftkings: { book: "draftkings", odds: null, status: "unsupported", quoteType: "parlay", timestamp: null, legsKey: key2 } },
    });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    // Wrong type for a same-game slip → quote ignored → falls back to estimated.
    expect(dk.status).not.toBe("unavailable");
    expect(dk.status).toBe("priced");
    expect(dk.basis).toBe("estimated");
  });

  it("honors a CORRECT-type unsupported quote (marks the book unavailable)", () => {
    const priced = priceParlay(sgpLegs2, {
      directQuotes: { draftkings: { book: "draftkings", odds: null, status: "unavailable", quoteType: "sgp", timestamp: null, legsKey: key2 } },
    });
    const dk = priced.quotes.find((q) => q.book === "draftkings")!;
    expect(dk.status).toBe("unavailable");
  });
});
