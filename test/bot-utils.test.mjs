import test from 'node:test';
import assert from 'node:assert/strict';
import { roundPrice, roundQty } from '../bot/bot.mjs';
import { normalizeOrder } from '../bot/venue.mjs';

test('roundQty floors to the instrument increment', () => {
  assert.equal(roundQty(0.123456789, '0.00001'), 0.12345);
  assert.equal(roundQty(0.000019, '0.00001'), 0.00001);
  assert.equal(roundQty(10, '1'), 10);
  assert.equal(roundQty('1.5', '0.1'), 1.5);
  assert.equal(roundQty(NaN, '0.1'), 0);
});

test('roundPrice floors to the price increment', () => {
  assert.equal(roundPrice(45270.129, '0.01'), 45270.12);
  assert.equal(roundPrice(45270.129, '0.1'), 45270.1);
  assert.equal(roundPrice(0, '0.01'), 0);
});

test('normalizeOrder turns numeric fields into decimal strings', () => {
  const out = normalizeOrder({ symbol: 'BTC-USD', qty: 0.5, notional: 1000, limit_price: 1, side: 'buy' });
  assert.equal(out.qty, '0.5');
  assert.equal(out.notional, '1000');
  assert.equal(out.limit_price, '1');
  assert.equal(out.side, 'buy');
});
