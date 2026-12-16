import test from "node:test";
import assert from "node:assert/strict";
import { publicResponse, pageMetadata, metaTags, permit } from "./public-service.mjs";

function response() {
  const headers={};
  return {statusCode:200,headers,setHeader:(k,v)=>headers[k]=v,end(value){this.body=value;}};
}
test("all public mutation HTTP methods fail without opening a database",async()=>{
  for(const method of ["POST","PUT","PATCH","DELETE","OPTIONS"]) {
    const res=response(); await publicResponse({method},res);
    assert.equal(res.statusCode,405); assert.equal(res.headers.Allow,"GET, HEAD");
  }
});
test("missing reader secret fails closed without owner fallback",async()=>{
  const old=process.env.PUBLIC_DATABASE_URL;
  delete process.env.PUBLIC_DATABASE_URL; delete process.env.PUBLIC_READER_PASSWORD;
  process.env.DATABASE_URL="must-not-be-used";
  const res=response(); await publicResponse({method:"GET"},res);
  assert.equal(res.statusCode,503);
  assert.match(res.body,/No private data/); assert.doesNotMatch(res.body,/must-not-be-used/);
  if(old)process.env.PUBLIC_DATABASE_URL=old;
});
test("crawler metadata has branded social image and escaping",async()=>{
  const record=await pageMetadata("/record");
  assert.match(record.title,/Record/);
  const tags=metaTags({title:'<script>alert(1)</script>',description:'"bad"'},'https://example.test/');
  assert.match(tags,/twitter:card/); assert.match(tags,/share-preview.png/);
  assert.doesNotMatch(tags,/<script>/); assert.match(tags,/&lt;script&gt;/);
});
test("transport limiter is bounded and rejects excess requests",()=>{
  for(let i=0;i<600;i++) assert.equal(permit("test-a"),true);
  assert.equal(permit("test-a"),false);
  assert.equal(permit("test-b"),true);
});
test("visitors behind the hosting proxy are counted separately, not as one address",async()=>{
  const { clientKey } = await import("./public-service.mjs");
  const via = (peer, forwarded) => clientKey({socket:{remoteAddress:peer},headers:forwarded?{"x-forwarded-for":forwarded}:{}});
  assert.equal(via("10.0.0.5","203.0.113.7, 10.0.0.5"),"203.0.113.7");
  assert.equal(via("::ffff:127.0.0.1","198.51.100.2"),"198.51.100.2");
  // No forwarded address: a direct connection is counted by its own address.
  assert.equal(via("203.0.113.9"),"203.0.113.9");
  // Proxy address with nothing forwarded: visitors cannot be told apart, so only the site-wide ceiling applies.
  assert.equal(via("10.0.0.5"),null);
  for(let i=0;i<700;i++) assert.equal(permit(null),true);
});
test("only the known public data addresses are answered",async()=>{
  const { isPublicData } = await import("./public-service.mjs");
  for (const ok of ["/api/public/ledger","/api/public/core","/api/public/game/2026_14_MIN_NE","/api/public/props/2026/14"]) assert.equal(isPublicData(ok),true);
  for (const no of ["/api/public/game/../x","/api/public/props/2026","/api/admin/state","/api/public/core/x"]) assert.equal(isPublicData(no),false);
});

const sampleState = () => {
  const line = (stat, extra) => ({ game_id: "2026_15_WAS_JAX", player_id: "00-0040001", player_name: "Bhayshul Tuten", team: "JAX", stat, ...extra });
  const now = { game_id: "2026_15_WAS_JAX", season: 2026, week: 15, home_team: "JAX", away_team: "WAS", kickoff: "2099-12-15T01:15:00+00:00",
    players: [{ player_id: "00-0040001", player_name: "Bhayshul Tuten", team: "JAX", position: "RB", rushing_yards_median: 61, rushing_yards_p10: 28, rushing_yards_p90: 97, projected_snap_share: .55 },
      { player_id: "00-0040002", player_name: "No Lines", team: "WAS", position: "WR", receiving_yards_median: 20 }],
    player_lines: [line("rushing_yards", { line: 55.5, median: 61, over_probability: .58, under_probability: .42, over_price: -105, over_book: "FanDuel", under_price: -110, under_book: "DraftKings", over_edge: .07, under_edge: -.07 }),
      line("anytime_td", { line: null, probability: .42, price: 165, book: "FanDuel", edge: .043 })],
    props: [{ player_id: "00-0040001", player_name: "Bhayshul Tuten", team: "JAX", stat: "rushing_yards", side: "over", line: 55.5 }] };
  const before = { game_id: "2026_14_JAX_TEN", season: 2026, week: 14, home_team: "TEN", away_team: "JAX", kickoff: "2026-12-06T18:00:00+00:00", grade: { home_score: 17 },
    players: [{ player_id: "00-0040001", player_name: "Bhayshul Tuten", team: "JAX", position: "RB" }],
    prop_record: [{ player_id: "00-0040001", player_name: "Bhayshul Tuten", team: "JAX", stat: "rushing_yards", side: "over", line: 48.5, result: "W" }] };
  return { list: [{ payload: before }, { payload: now }] };
};
test("the players list is the newest week, with how many lines each player has", async () => {
  const { playerIndex } = await import("./public-service.mjs");
  const index = playerIndex(sampleState());
  assert.equal(index.week, 15);
  assert.deepEqual(index.players.map(p => [p.player_name, p.team, p.opponent, p.lines]), [["Bhayshul Tuten", "JAX", "WAS", 2], ["No Lines", "WAS", "JAX", 0]]);
});
test("a player page has this week's projection and every line, then earlier graded plays", async () => {
  const { playerPage } = await import("./public-service.mjs");
  const page = playerPage(sampleState(), "00-0040001");
  assert.equal(page.player.player_name, "Bhayshul Tuten");
  assert.deepEqual(page.games.map(g => [g.week, g.lines.length, g.final, g.has_lines]), [[15, 2, false, true], [14, 0, true, false]]);
  assert.equal(page.games[0].projection.rushing_yards_median, 61);
  assert.equal(page.games[0].opponent, "WAS");
  assert.equal(page.games[1].plays[0].result, "W");
  assert.equal(playerPage(sampleState(), "nobody"), null);
});
test("player addresses are public data and player pages are counted pages", async () => {
  const { isPublicData } = await import("./public-service.mjs");
  assert.equal(isPublicData("/api/public/players"), true);
  assert.equal(isPublicData("/api/public/player/00-0040001"), true);
  assert.equal(isPublicData("/api/public/player/../secret"), false);
  assert.match((await pageMetadata("/players")).title, /Players/);
});
