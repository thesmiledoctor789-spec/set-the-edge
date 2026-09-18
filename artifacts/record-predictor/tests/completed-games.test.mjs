import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';

// Load the actual pure TypeScript engine, without a browser or running server.
const root = fileURLToPath(new URL('../src/', import.meta.url));
const modules = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename);
  const module = { exports: {} };
  modules.set(filename, module.exports);
  const code = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const require = name => load((name.startsWith('@/') ? name.slice(2) : path.relative(root, path.resolve(path.dirname(filename), name))) + '.ts');
  new Function('require', 'module', 'exports', code)(require, module, module.exports);
  return module.exports;
}
const { SCHEDULE } = load('data/season2026.ts');
const { parseFinalResults, applyFinalResults, fetchFinalResults, SEASON_YEAR, TIE } = load('lib/results.ts');
const { computeRecords, simulateRemainingSeason, countPicked, weekComplete, rankTeams } = load('lib/season.ts');

function event(game, homeScore = '24', awayScore = '17', status = {}) {
  return {
    season: { year: SEASON_YEAR, type: 2 },
    week: { number: game.week },
    competitions: [{
      status: { type: { completed: true, state: 'post', name: 'STATUS_FINAL', ...status } },
      competitors: [
        { homeAway: 'away', team: { abbreviation: game.away }, score: awayScore },
        { homeAway: 'home', team: { abbreviation: game.home }, score: homeScore },
      ],
    }],
  };
}
function payload(week, events) {
  return { season: { year: SEASON_YEAR, type: 2 }, week: { number: week }, events };
}

test('all Week 1 finals and Thursday Week 2 settle; unplayed Week 2 stays unresolved', () => {
  const first = SCHEDULE.filter(g => g.week === 1);
  const second = SCHEDULE.filter(g => g.week === 2);
  const finals = {
    ...parseFinalResults(payload(1, first.map(g => event(g))), 1),
    ...parseFinalResults(payload(2, [event(second[0]), event(second[1], '0', '0', { completed: false, state: 'pre', name: 'STATUS_SCHEDULED' })]), 2),
  };
  assert.equal(Object.keys(finals).length, first.length + 1);
  const picks = applyFinalResults({ [first[0].id]: first[0].away, [second[2].id]: second[2].away }, finals);
  assert.equal(picks[first[0].id], first[0].home, 'actual overrides persisted conflicting pick');
  assert.equal(picks[second[2].id], second[2].away, 'future user choice preserved');
  assert.equal(picks[second[1].id], undefined);
  assert.equal(weekComplete(picks, 1), true);
  assert.equal(weekComplete(picks, 2), false);
  assert.equal(countPicked(applyFinalResults({}, finals)), 17, 'reset keeps finals');
  const simulated = simulateRemainingSeason(picks, () => 0.5);
  for (const [id, result] of Object.entries(finals)) assert.equal(simulated[id], result.winner);
  assert.equal(countPicked(simulated), SCHEDULE.length);
});

test('only final regular-season results with valid scores and identity can settle', () => {
  const game = SCHEDULE[0];
  for (const status of [
    { completed: false, state: 'in', name: 'STATUS_IN_PROGRESS' },
    { completed: true, state: 'post', name: 'STATUS_CANCELED' },
    { completed: false, state: 'pre', name: 'STATUS_POSTPONED' },
  ]) assert.deepEqual(parseFinalResults(payload(1, [event(game, '20', '0', status)]), 1), {});
  for (const score of ['', 'no score', '-1', '1.5']) {
    assert.deepEqual(parseFinalResults(payload(1, [event(game, score)]), 1), {});
  }
  for (const mutation of [
    e => e.season.year--,
    e => e.season.type = 3,
    e => e.week.number++,
    e => e.competitions[0].competitors[0].team.abbreviation = 'UNKNOWN',
  ]) {
    const e = event(game);
    mutation(e);
    assert.deepEqual(parseFinalResults(payload(1, [e]), 1), {});
  }
  assert.throws(() => parseFinalResults(payload(2, []), 1), /invalid season/);
  assert.throws(() => parseFinalResults({}, 1), /invalid season/);
});

test('ties resolve both teams without inventing a win; simulation never flips them', () => {
  const game = SCHEDULE.find(g => g.home === 'PHI' && g.away === 'WSH');
  const e = event(game, '20', '20');
  e.competitions[0].competitors[0].team.abbreviation = 'WAS';
  const results = parseFinalResults(payload(game.week, [e]), game.week);
  const picks = applyFinalResults({}, results);
  assert.equal(picks[game.id], TIE);
  const records = computeRecords(picks);
  for (const abbr of [game.home, game.away]) {
    assert.equal(records[abbr].ties, 1);
    assert.equal(records[abbr].divTies, 1);
    assert.equal(records[abbr].confTies, 1);
    assert.equal(records[abbr].wins, 0);
    assert.equal(records[abbr].losses, 0);
    assert.equal(records[abbr].gamesPicked, 1);
    assert.equal(records[abbr].gamesRemaining, 16);
  }
  const simulated = simulateRemainingSeason(picks, () => 0.5);
  assert.equal(simulated[game.id], TIE);
  assert.equal(Object.values(computeRecords(simulated)).reduce((sum, r) => sum + r.wins, 0), SCHEDULE.length - 1);
  // .500 (tie) must rank above .333 (1-2), rather than ignoring ties.
  records[game.away] = { ...records[game.away], wins: 1, losses: 2, ties: 0 };
  assert.equal(rankTeams({}, records, [game.away, game.home])[0], game.home);
});

test('partial provider outages retain successful weeks and explicitly report unavailable results', async () => {
  const original = globalThis.fetch;
  const called = [];
  try {
    globalThis.fetch = async url => {
      const week = Number(new URL(url).searchParams.get('week'));
      called.push(week);
      if (week === 2) throw new Error('provider unavailable');
      return { ok: true, json: async () => payload(week, SCHEDULE.filter(g => g.week === week).map(g => event(g))) };
    };
    const result = await fetchFinalResults(Date.parse(SCHEDULE.find(g => g.week === 2).date) + 1000);
    assert.deepEqual(called, [1, 2]);
    assert.equal(Object.keys(result.results).length, 16);
    assert.match(result.error, /Week 2 results unavailable/);
    assert.match(result.error, /remain projections/);
  } finally {
    globalThis.fetch = original;
  }
});

test('read-only ESPN responses map every available current-season final', {
  skip: !process.env.ESPN_WEEK1_FILE || !process.env.ESPN_WEEK2_FILE,
}, () => {
  for (const [week, file] of [[1, process.env.ESPN_WEEK1_FILE], [2, process.env.ESPN_WEEK2_FILE]]) {
    const response = JSON.parse(readFileSync(file, 'utf8'));
    const results = parseFinalResults(response, week);
    const completed = response.events.filter(e => e.competitions[0].status.type.name === 'STATUS_FINAL');
    assert.ok(completed.length > 0, `Week ${week} source has real finals`);
    assert.equal(Object.keys(results).length, completed.length);
    for (const e of completed) {
      const home = e.competitions[0].competitors.find(c => c.homeAway === 'home');
      const away = e.competitions[0].competitors.find(c => c.homeAway === 'away');
      const game = SCHEDULE.find(g => g.week === week && g.home === home.team.abbreviation && g.away === away.team.abbreviation);
      assert.ok(game);
      assert.equal(results[game.id].homeScore, Number(home.score));
      assert.equal(results[game.id].awayScore, Number(away.score));
    }
  }
});