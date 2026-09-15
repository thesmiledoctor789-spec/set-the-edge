import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  FANTASY_CALC_CONTEXT_VERSION,
  resolveFantasyCalcContext,
} from "../src/lib/fantasyCalcContext";
import { buildSleeperFactsFromCore } from "../src/lib/leagueProviderNormalization";

function overview(
  changes: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    league: {
      season: "2025",
      settings: {
        pprValue: 0.5,
        teamCount: 12,
        qbSlots: 1,
        superflex: false,
        values: {
          isDynasty: true,
          rosterPositions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
          tep: "none",
        },
        ...changes,
      },
    },
  };
}

test("resolves a fully persisted FantasyCalc context without guessing", () => {
  const result = resolveFantasyCalcContext(overview());

  assert.equal(result.status, "SUPPORTED");
  assert.deepEqual(result.reasons, []);
  assert.deepEqual(result.context && {
    season: result.context.season,
    isDynasty: result.context.isDynasty,
    numQbs: result.context.numQbs,
    numTeams: result.context.numTeams,
    ppr: result.context.ppr,
    tep: result.context.tep,
    version: result.context.version,
  }, {
    season: 2025,
    isDynasty: true,
    numQbs: "1",
    numTeams: "12",
    ppr: "0.5",
    tep: "none",
    version: FANTASY_CALC_CONTEXT_VERSION,
  });
  assert.equal(typeof result.context?.contextKey, "string");
  assert.ok((result.context?.contextKey.length ?? 0) > 0);
});

test("raw QB and superflex roster positions resolve numQbs=2", () => {
  const result = resolveFantasyCalcContext(
    overview({
      qbSlots: 1,
      superflex: true,
      values: {
        isDynasty: false,
        rosterPositions: ["QB", "SUPER_FLEX", "RB", "WR", "TE", "BN"],
        tep: "none",
      },
    }),
  );

  assert.equal(result.status, "SUPPORTED");
  assert.equal(result.context?.numQbs, "2");
  assert.equal(result.context?.isDynasty, false);
});

test("different persisted settings produce distinct deterministic contexts", () => {
  const first = resolveFantasyCalcContext(overview());
  const second = resolveFantasyCalcContext(
    overview({
      teamCount: 10,
      values: {
        isDynasty: true,
        rosterPositions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
        tep: "none",
      },
    }),
  );
  const repeat = resolveFantasyCalcContext(overview());

  assert.equal(first.status, "SUPPORTED");
  assert.equal(second.status, "SUPPORTED");
  assert.notEqual(first.context?.contextKey, second.context?.contextKey);
  assert.equal(first.context?.contextKey, repeat.context?.contextKey);
});

test("does not guess missing dynasty, TE premium, or PPR settings", () => {
  const result = resolveFantasyCalcContext(
    overview({
      pprValue: null,
      values: {
        rosterPositions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
      },
    }),
  );

  assert.equal(result.status, "UNSUPPORTED");
  assert.equal(result.context, null);
  assert.ok(result.reasons.some((reason) => reason.includes("dynasty")));
  assert.ok(result.reasons.some((reason) => reason.includes("PPR")));
  assert.ok(result.reasons.some((reason) => reason.includes("TE premium")));
});

test("fails closed for nonzero TE premium because no official mapping exists", () => {
  const result = resolveFantasyCalcContext(
    overview({
      values: {
        isDynasty: true,
        rosterPositions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
        tep: "te+",
      },
    }),
  );

  assert.equal(result.status, "UNSUPPORTED");
  assert.equal(result.context, null);
  assert.ok(result.reasons.some((reason) => reason.includes("mapping")));
});

test("fails closed when raw roster positions are needed but absent for superflex", () => {
  const result = resolveFantasyCalcContext(
    overview({
      qbSlots: 1,
      superflex: true,
      values: { isDynasty: true, tep: "none" },
    }),
  );

  assert.equal(result.status, "UNSUPPORTED");
  assert.equal(result.context, null);
  assert.ok(result.reasons.some((reason) => reason.includes("Raw roster positions")));
});

function persistedSleeperOverview(
  type: number,
  scoringSettings: Record<string, unknown> = { rec: 0.5 },
) {
  const facts = buildSleeperFactsFromCore(
    {
      provider: "sleeper",
      providerLeagueId: "123",
      idempotencyKey: "fantasy-calc-context-test",
    },
    {
      league: {
        league_id: "123",
        name: "Persisted Sleeper Fixture",
        season: "2025",
        total_rosters: 12,
        roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
        scoring_settings: scoringSettings,
        // This is the raw Phase 4 provider settings shape. Sleeper's
        // type=2 means dynasty and type=0 means redraft.
        settings: { type },
      },
      users: [],
      rosters: [],
    },
  );
  return {
    league: {
      season: facts.season,
      settings: facts.settings,
    },
  };
}

test("resolves the exact persisted Sleeper producer shape (type=2, scoringSettings)", () => {
  const result = resolveFantasyCalcContext(persistedSleeperOverview(2));

  assert.equal(result.status, "SUPPORTED");
  assert.equal(result.context?.isDynasty, true);
  assert.equal(result.context?.ppr, "0.5");
  assert.equal(result.context?.tep, "none");
  assert.equal(result.context?.numQbs, "1");
});

test("maps Sleeper type=0 to redraft and rejects keeper/unknown modes", () => {
  const redraft = resolveFantasyCalcContext(persistedSleeperOverview(0));
  assert.equal(redraft.status, "SUPPORTED");
  assert.equal(redraft.context?.isDynasty, false);

  const keeper = resolveFantasyCalcContext(persistedSleeperOverview(1));
  assert.equal(keeper.status, "UNSUPPORTED");
  assert.equal(keeper.context, null);
  assert.ok(keeper.reasons.some((reason) => reason.includes("keeper")));

  const unknown = resolveFantasyCalcContext(persistedSleeperOverview(9));
  assert.equal(unknown.status, "UNSUPPORTED");
  assert.equal(unknown.context, null);
  assert.ok(unknown.reasons.some((reason) => reason.includes("unknown")));
});

test("treats omitted Sleeper bonus_rec_te as zero, but never infers from rec_te", () => {
  const omittedBonus = resolveFantasyCalcContext(
    persistedSleeperOverview(2, { rec: 0.5 }),
  );
  assert.equal(omittedBonus.status, "SUPPORTED");
  assert.equal(omittedBonus.context?.tep, "none");

  const recTeOnly = resolveFantasyCalcContext(
    persistedSleeperOverview(2, { rec: 0.5, rec_te: 1.5 }),
  );
  assert.equal(recTeOnly.status, "SUPPORTED");
  assert.equal(recTeOnly.context?.tep, "none");

  const nonzeroBonus = resolveFantasyCalcContext(
    persistedSleeperOverview(2, { rec: 0.5, bonus_rec_te: 0.5 }),
  );
  assert.equal(nonzeroBonus.status, "UNSUPPORTED");
  assert.equal(nonzeroBonus.context, null);
  assert.ok(nonzeroBonus.reasons.some((reason) => reason.includes("te+/te++")));
});

test("does not let conflicting normalized and raw persisted settings win by order", () => {
  const overviewWithConflict = persistedSleeperOverview(2);
  const values = overviewWithConflict.league.settings.values as Record<string, unknown>;
  values.type = 2;
  values.settings = { type: 0 };
  const result = resolveFantasyCalcContext(overviewWithConflict);

  assert.equal(result.status, "UNSUPPORTED");
  assert.equal(result.context, null);
  assert.ok(result.reasons.some((reason) => reason.includes("conflict")));
});
