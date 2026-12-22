import test from 'node:test';
import assert from 'node:assert/strict';
import { atr, candlesFromKrakenRows, emaSeries, normalizedSlope, rsi, sma, stdev } from '../bot/indicators.mjs';

const candles = [
  { t: 1, o: 100, h: 102, l: 99, c: 101, v: 1 },
  { t: 2, o: 101, h: 103, l: 100, c: 102, v: 1 },
  { t: 3, o: 102, h: 104, l: 101, c: 103, v: 1 },
  { t: 4, o: 103, h: 105, l: 102, c: 104, v: 1 },
];

test('sma averages the last period values', () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(sma([1, 2], 3), null);
});

test('stdev is the population deviation of the window', () => {
  const sd = stdev([2, 4, 4, 4, 5, 5, 7, 9], 8);
  assert.ok(Math.abs(sd - 2) < 1e-12);
});

test('ema series seeds with the sma and follows the last value', () => {
  const series = emaSeries([1, 2, 3, 4, 5], 3);
  assert.equal(series[0], null);
  assert.equal(series[1], null);
  assert.equal(series[2], 2);
  assert.ok(series[4] > series[2]);
});

test('atr grows with wider ranges', () => {
  const calm = atr(candles.map((c) => ({ ...c, h: c.c + 0.1, l: c.c - 0.1 })), 3);
  const wild = atr(candles.map((c) => ({ ...c, h: c.c + 5, l: c.c - 5 })), 3);
  assert.ok(wild > calm);
  assert.equal(atr(candles.slice(0, 2), 3), null);
});

test('rsi is high on a pure uptrend and low on a pure downtrend', () => {
  const up = Array.from({ length: 20 }, (_, i) => 100 + i);
  const down = Array.from({ length: 20 }, (_, i) => 100 - i);
  assert.equal(rsi(up), 100);
  assert.ok(rsi(down) < 5);
});

test('normalized slope has the trend sign and is scale free', () => {
  const up = Array.from({ length: 10 }, (_, i) => 100 * 1.01 ** i);
  const down = Array.from({ length: 10 }, (_, i) => 100 * 0.99 ** i);
  assert.ok(normalizedSlope(up, 10) > 0);
  assert.ok(normalizedSlope(down, 10) < 0);
  const upScaled = up.map((x) => x * 1000);
  assert.ok(Math.abs(normalizedSlope(up, 10) - normalizedSlope(upScaled, 10)) < 1e-12);
});

test('kraken rows convert to candles and reject bad rows', () => {
  const out = candlesFromKrakenRows([
    [1700000000, '1', '2', '0.5', '1.5', '1.4', '10', 3],
    [1700000060, '0', '2', '0.5', '1.5', '1.4', '10', 3],
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { t: 1700000000, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 });
});
