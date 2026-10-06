import { test } from "node:test";
import { strict as assert } from "node:assert";
import { normalizeSleeperPlayer } from "../src/lib/sleeperIdentity";

test("reported skill players and Washington defense retain exact Sleeper identities", () => {
  for (const [id, player, name, position] of [
    ["13264", { full_name: "Dohnte Meyers", position: "WR", team: "CIN" }, "Dohnte Meyers", "WR"],
    ["11577", { full_name: "Will Shipley", position: "RB", team: "PHI" }, "Will Shipley", "RB"],
    ["WAS", { first_name: "Washington", last_name: "Commanders", position: "DEF", team: "WAS" }, "Washington Commanders", "DEF"],
  ] as const) {
    const result = normalizeSleeperPlayer(id, player);
    assert.equal(result?.providerPlayerId, id);
    assert.equal(result?.displayName, name);
    assert.equal(result?.position, position);
  }
});
