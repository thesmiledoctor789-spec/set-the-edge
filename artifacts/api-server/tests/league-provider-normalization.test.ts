import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildSleeperFacts } from "../src/lib/leagueProviderNormalization";

function jsonResponse(value: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => value,
  } as Response;
}

function stubSleeper(rosters: unknown[]) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    const path = String(url);
    if (path.endsWith("/league/123")) {
      return jsonResponse({
        league_id: "123",
        name: "Provider League",
        season: "2025",
        total_rosters: 2,
        roster_positions: ["QB", "RB", "WR", "BN"],
        scoring_settings: { rec: 0.5, pass_td: 4 },
        type: "dynasty",
      });
    }
    if (path.endsWith("/league/123/users")) {
      return jsonResponse([
        { user_id: "owner-1", display_name: "Manager", metadata: { team_name: "Team One" } },
      ]);
    }
    return jsonResponse(rosters);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

test("Sleeper normalization uses roster_id and preserves ownerless rosters", async () => {
  const restore = stubSleeper([
    { roster_id: 1, owner_id: null },
    { roster_id: 2, owner_id: "owner-1" },
  ]);
  try {
    const facts = await buildSleeperFacts({
      provider: "sleeper",
      providerLeagueId: "123",
      idempotencyKey: "test",
    });
    assert.deepEqual(
      facts.teams.map((team) => ({
        providerTeamId: team.providerTeamId,
        teamKey: team.teamKey,
        managerName: team.managerName,
      })),
      [
        { providerTeamId: "1", teamKey: "sleeper-roster:1", managerName: null },
        { providerTeamId: "2", teamKey: "sleeper-roster:2", managerName: "Manager" },
      ],
    );
    assert.equal(facts.settings.values.type, "dynasty");
    assert.equal(facts.settings.values.scoringSettings.pass_td, 4);
  } finally {
    restore();
  }
});

test("Sleeper normalization rejects nonnumeric native IDs", async () => {
  await assert.rejects(
    buildSleeperFacts({
      provider: "sleeper",
      providerLeagueId: "league-from-browser",
      idempotencyKey: "test",
    }),
    (error: unknown) =>
      error instanceof Error &&
      "code" in error &&
      (error as { code?: string }).code === "INVALID_PROVIDER_LEAGUE_ID",
  );
});

test("Sleeper normalization rejects duplicate roster IDs", async () => {
  const restore = stubSleeper([
    { roster_id: 1, owner_id: null },
    { roster_id: 1, owner_id: null },
  ]);
  try {
    await assert.rejects(
      buildSleeperFacts({
        provider: "sleeper",
        providerLeagueId: "123",
        idempotencyKey: "test",
      }),
      (error: unknown) =>
        error instanceof Error &&
        "code" in error &&
        (error as { code?: string }).code === "INVALID_PROVIDER_TEAM_ID",
    );
  } finally {
    restore();
  }
});