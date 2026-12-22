import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RISK, governor, grossExposure, phaseFor, positionNotional, warmupNotional } from '../bot/risk.mjs';

test('positionNotional is capped by both the position cap and the risk cap', () => {
  const equity = 100000;
  // a 10% stop makes the risk cap bind: 0.1% of equity at risk / 10% = $1000
  const wide = positionNotional({ equity, price: 100, stopDistance: 10, cfg: DEFAULT_RISK });
  assert.equal(wide, 1000);
  // a 0.4% stop makes the position cap bind: 10% of equity = $10000
  const tight = positionNotional({ equity, price: 100, stopDistance: 0.4, cfg: DEFAULT_RISK });
  assert.equal(tight, equity * DEFAULT_RISK.perPositionFrac);
  assert.ok(tight > wide);
  assert.equal(positionNotional({ equity, price: 0, stopDistance: 1 }), 0);
});

test('governor stops entries after the loss stop and asks to flatten', () => {
  const state = { startEquity: 100000, feesPaid: 0 };
  const decision = governor({ equity: 99700, state });
  assert.equal(decision.allowEntries, false);
  assert.equal(decision.flatten, true);
});

test('governor shrinks size after the soft profit lock and stops at the hard one', () => {
  const state = { startEquity: 100000, feesPaid: 0 };
  const soft = governor({ equity: 100100, state });
  assert.equal(soft.allowEntries, true);
  assert.equal(soft.sizeMultiplier, DEFAULT_RISK.shrinkFromLock);
  const hard = governor({ equity: 100200, state });
  assert.equal(hard.allowEntries, false);
});

test('governor stops entries when the fee budget is spent or lanes are full', () => {
  assert.equal(governor({ equity: 100000, state: { startEquity: 100000, feesPaid: 500 } }).reason, 'fee-budget');
  assert.equal(governor({ equity: 100000, state: { startEquity: 100000, feesPaid: 0 }, openPositions: 3 }).reason, 'max-positions');
});

test('grossExposure sums absolute market values', () => {
  assert.equal(grossExposure([{ marketValue: 10 }, { marketValue: -25 }]), 35);
  assert.equal(grossExposure([]), 0);
});

test('warmupNotional only pays while the fill gate is unmet', () => {
  assert.ok(warmupNotional({ fillsInWindow: 2, remainingFills: 8 }) > 0);
  assert.equal(warmupNotional({ fillsInWindow: 10, remainingFills: 0 }), 0);
});

test('phaseFor closes trading before the deadline', () => {
  const deadline = Date.parse('2026-12-22T21:15:00Z');
  assert.equal(phaseFor({ nowMs: deadline - 3 * 3600_000, deadlineMs: deadline }), 'trade');
  assert.equal(phaseFor({ nowMs: deadline - 20 * 60_000, deadlineMs: deadline }), 'no-new-trades');
  assert.equal(phaseFor({ nowMs: deadline - 10 * 60_000, deadlineMs: deadline }), 'flatten');
  assert.equal(phaseFor({ nowMs: deadline + 1, deadlineMs: deadline }), 'over');
});
