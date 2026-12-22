import test from 'node:test';
import assert from 'node:assert/strict';
import { entrySignal, exitSignal, marketState, rMultiple, trailStop, DEFAULT_STRATEGY } from '../bot/strategy.mjs';

const REVERSION = { ...DEFAULT_STRATEGY, mode: 'reversion' };
const MOMENTUM = { ...DEFAULT_STRATEGY, mode: 'momentum' };

function ramp(n, start = 100, step = 0.2) {
  return Array.from({ length: n }, (_, i) => {
    const c = start + i * step;
    return { t: i, o: c, h: c * 1.001, l: c * 0.999, c, v: 1 };
  });
}

function dropAfterRamp(n, start = 100, step = 0.2, dropPct = 0.01) {
  const out = ramp(n, start, step);
  const last = out[out.length - 1];
  const c = last.c * (1 - dropPct);
  out.push({ t: n, o: c, h: c, l: c, c, v: 1 });
  return out;
}

test('marketState is not ready with too few candles', () => {
  assert.equal(marketState(ramp(5)).ready, false);
});

test('marketState reads an up trend', () => {
  const st = marketState(ramp(40));
  assert.equal(st.ready, true);
  assert.equal(st.trend, 'up');
  assert.ok(st.z > 0);
});

test('entrySignal does not fade a strong down trend (no falling knife)', () => {
  const candles = ramp(40, 200, -0.5);
  const st = marketState(candles, REVERSION);
  const sig = entrySignal(st, { cfg: REVERSION });
  assert.equal(sig, null);
});

test('entrySignal takes a stretched move back toward the mean in a range', () => {
  const base = ramp(40, 100, 0);
  const st = marketState(base, REVERSION);
  const synthetic = { ...st, ready: true, z: -2.2, atrPct: 0.001, trend: 'range', rsi: 30 };
  const sig = entrySignal(synthetic, { cfg: REVERSION });
  assert.equal(sig?.side, 'buy');
  assert.equal(sig?.reason, 'mean-reversion-long');
});

test('entrySignal refuses shorts when they are not allowed', () => {
  const st = { ready: true, z: 2.2, atrPct: 0.001, trend: 'range', rsi: 70, last: 100, atr: 1 };
  assert.equal(entrySignal(st, { allowShort: false, cfg: REVERSION }), null);
  assert.equal(entrySignal(st, { allowShort: true, cfg: REVERSION })?.side, 'sell');
});

test('entrySignal skips dead and chaotic volatility', () => {
  const dead = { ready: true, z: -2.2, atrPct: 0.00001, trend: 'range', rsi: 30, last: 100, atr: 0.001 };
  const wild = { ready: true, z: -2.2, atrPct: 0.05, trend: 'range', rsi: 30, last: 100, atr: 5 };
  assert.equal(entrySignal(dead, { cfg: REVERSION }), null);
  assert.equal(entrySignal(wild, { cfg: REVERSION }), null);
});

test('exitSignal honours stop, target and time stop', () => {
  const now = Date.now();
  const pos = { side: 'long', entryPrice: 100, stopPrice: 99, targetPrice: 103, openedAt: now - 1000, initialStop: 99 };
  assert.equal(exitSignal(pos, { last: 98.9, z: 0 }, now)?.reason, 'stop-loss');
  assert.equal(exitSignal(pos, { last: 103.1, z: 0 }, now)?.reason, 'take-profit');
  const old = { ...pos, openedAt: now - DEFAULT_STRATEGY.timeStopMin * 60000 };
  assert.equal(exitSignal(old, { last: 100, z: 0 }, now)?.reason, 'time-stop');
  assert.equal(exitSignal(pos, { last: 100, z: 0.6 }, now, REVERSION)?.reason, 'mean-reached');
  // momentum mode keeps the trend: no mean-reached exit there
  assert.equal(exitSignal(pos, { last: 100, z: 0.6 }, now), null);
});

test('rMultiple is 1 at one stop distance and negative against the trade', () => {
  const pos = { side: 'long', entryPrice: 100, initialStop: 98 };
  assert.equal(rMultiple(pos, 102), 1);
  assert.equal(rMultiple(pos, 98), -1);
  const short = { side: 'short', entryPrice: 100, initialStop: 102 };
  assert.equal(rMultiple(short, 98), 1);
});

test('trailStop only tightens after the trade is up enough', () => {
  const pos = { side: 'long', entryPrice: 100, initialStop: 98, stopPrice: 98 };
  assert.equal(trailStop(pos, 101, 1), null);
  const trailed = trailStop({ ...pos }, 103, 1);
  assert.ok(trailed !== null && trailed > 98);
});
