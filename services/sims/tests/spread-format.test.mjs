import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatSpread} from '../artifacts/sunday-ledger-public/src/lib/spread-format.mjs';
test('home favorite uses negative handicap', () => {
  assert.equal(formatSpread('DET','NE',3,'DET'), 'DET -3.0');
  assert.equal(formatSpread('DET','NE',3,'NE'), 'NE +3.0');
});
test('away favorite leaves home as positive underdog', () => {
  assert.equal(formatSpread('ATL','KC',-3.5,'ATL'), 'ATL +3.5');
  assert.equal(formatSpread('ATL','KC',-3.5), 'KC -3.5');
});
test('pick em and missing', () => {
  assert.equal(formatSpread('ATL','KC',0), 'PK');
  assert.equal(formatSpread('ATL','KC',null), '—');
});
