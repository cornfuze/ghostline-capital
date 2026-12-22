// Signal generation for the predicted.gg crypto race.
//
// The edge is small and the costs are real (0.10% fee per fill plus the
// touch spread), so the strategy only takes trades whose expected move is
// several times the round-trip cost: it waits for a stretched short-term
// price (a z-score extreme against the recent mean) and then trades back
// toward the mean, with a trend filter that forbids fading a strong trend.
//
// All functions are pure: market state in, decision out.

import { atr, describe, emaSeries, normalizedSlope, rsi, sma, stdev } from './indicators.mjs';

export const DEFAULT_STRATEGY = {
  // 'reversion' fades z extremes; 'momentum' follows a trend confirmed by z
  mode: 'momentum',
  // z-score of the last close against the mean of the last `meanPeriod` closes
  meanPeriod: 20,
  // fade only when the move is at least this many standard deviations
  entryZ: 1.8,
  // momentum entries need this much z in the trend's direction
  momentumZ: 0.8,
  // in a trend, a smaller pullback is enough (the trend does the work)
  pullbackZ: 1.1,
  // |normalised slope| above this counts as a trend (fraction per bar)
  trendSlope: 0.0002,
  // RSI filters for pullback entries
  rsiLongMax: 42,
  rsiShortMin: 58,
  // volatility window: skip dead or chaotic markets
  minAtrPct: 0.00015,
  maxAtrPct: 0.012,
  // position management, in ATR multiples
  stopLossAtr: 1.5,
  takeProfitAtr: 3.0,
  trailingAfterR: 0.75,
  trailingAtr: 1.2,
  // give a trade this long to work, then leave
  timeStopMin: 240,
  // one entry per symbol per cooldown
  cooldownMin: 30,
};

/** Summarise a candle series into the market state the signals read. */
export function marketState(candles, cfg = DEFAULT_STRATEGY) {
  if (!Array.isArray(candles) || candles.length < Math.max(cfg.meanPeriod, 15)) {
    return { ready: false, reason: 'not enough candles' };
  }
  const closes = candles.map((c) => c.c);
  const snap = describe(candles, cfg.meanPeriod);
  const emaFast = emaSeries(closes, 8);
  const emaSlow = emaSeries(closes, 21);
  const fast = emaFast[emaFast.length - 1];
  const slow = emaSlow[emaSlow.length - 1];
  const slope = normalizedSlope(closes, Math.min(cfg.meanPeriod, closes.length));
  const trend =
    slope === null
      ? 'range'
      : slope > cfg.trendSlope && fast !== null && slow !== null && fast > slow
        ? 'up'
        : slope < -cfg.trendSlope && fast !== null && slow !== null && fast < slow
          ? 'down'
          : 'range';
  return {
    ready: snap.z !== null && snap.atr !== null && slope !== null,
    last: snap.last,
    mean: snap.mean,
    sd: snap.sd,
    z: snap.z,
    atr: snap.atr,
    atrPct: snap.atrPct,
    rsi: snap.rsi,
    slope,
    trend,
    emaFast: fast,
    emaSlow: slow,
  };
}

/**
 * Entry decision for one symbol.
 * Returns null (no trade) or { side: 'buy'|'sell', reason, z, trend, strength }.
 */
export function entrySignal(state, { allowShort = true, cfg = DEFAULT_STRATEGY } = {}) {
  if (!state?.ready) return null;
  const { z, atrPct, rsi: r, trend } = state;
  if (atrPct === null || atrPct < cfg.minAtrPct || atrPct > cfg.maxAtrPct) return null;

  if (cfg.mode === 'momentum') {
    // Continuation: a trend plus price confirming it in the same direction.
    if (trend === 'up' && z >= cfg.momentumZ) return { side: 'buy', reason: 'momentum-long', z, trend, strength: Math.abs(z) };
    if (trend === 'down' && allowShort && z <= -cfg.momentumZ) return { side: 'sell', reason: 'momentum-short', z, trend, strength: Math.abs(z) };
    return null;
  }

  // Mean reversion: the price is stretched from its mean; take the other side.
  if (z <= -cfg.entryZ) {
    if (trend === 'down') return null; // never catch a falling knife
    return { side: 'buy', reason: 'mean-reversion-long', z, trend, strength: Math.abs(z) };
  }
  if (z >= cfg.entryZ) {
    if (!allowShort || trend === 'up') return null;
    return { side: 'sell', reason: 'mean-reversion-short', z, trend, strength: Math.abs(z) };
  }

  // Pullback inside a trend: buy the dip in an uptrend, sell the rip in a downtrend.
  if (trend === 'up' && z <= -cfg.pullbackZ && r !== null && r <= cfg.rsiLongMax) {
    return { side: 'buy', reason: 'trend-pullback-long', z, trend, strength: Math.abs(z) };
  }
  if (trend === 'down' && allowShort && z >= cfg.pullbackZ && r !== null && r >= cfg.rsiShortMin) {
    return { side: 'sell', reason: 'trend-pullback-short', z, trend, strength: Math.abs(z) };
  }
  return null;
}

/**
 * Exit decision for an open position.
 * `pos` = { side: 'long'|'short', entryPrice, qty, stopPrice, targetPrice,
 *           openedAt (ms), bestPrice, entryAtr }
 * Returns null or { reason }.
 */
export function exitSignal(pos, state, nowMs, cfg = DEFAULT_STRATEGY) {
  if (!pos) return null;
  const price = state?.last;
  if (!price) return null;

  if (pos.stopPrice !== null && pos.stopPrice !== undefined) {
    if (pos.side === 'long' && price <= pos.stopPrice) return { reason: 'stop-loss' };
    if (pos.side === 'short' && price >= pos.stopPrice) return { reason: 'stop-loss' };
  }
  if (pos.targetPrice !== null && pos.targetPrice !== undefined) {
    if (pos.side === 'long' && price >= pos.targetPrice) return { reason: 'take-profit' };
    if (pos.side === 'short' && price <= pos.targetPrice) return { reason: 'take-profit' };
  }
  if (pos.openedAt && cfg.timeStopMin > 0) {
    const heldMin = (nowMs - pos.openedAt) / 60000;
    if (heldMin >= cfg.timeStopMin) return { reason: 'time-stop' };
  }
  // A full reversal of the stretch that opened the trade: the mean was reached.
  // (In momentum mode the trend is the point, so let the stop/trail decide.)
  if (cfg.mode !== 'momentum' && state?.z !== null && state?.z !== undefined) {
    if (pos.side === 'long' && state.z >= 0.5) return { reason: 'mean-reached' };
    if (pos.side === 'short' && state.z <= -0.5) return { reason: 'mean-reached' };
  }
  return null;
}

/** Current profit in R multiples (0 at entry, 1 at one stop distance). */
export function rMultiple(pos, price) {
  if (!pos || !Number.isFinite(price) || !pos.entryPrice) return 0;
  const risk = Math.abs(pos.entryPrice - (pos.initialStop ?? pos.stopPrice ?? pos.entryPrice));
  if (!risk) return 0;
  const move = pos.side === 'long' ? price - pos.entryPrice : pos.entryPrice - price;
  return move / risk;
}

/**
 * Trailing stop update: once the trade is up `trailingAfterR`, trail the stop
 * `trailingAtr` ATRs behind the best price seen. Returns the new stop or null.
 */
export function trailStop(pos, price, atrNow, cfg = DEFAULT_STRATEGY) {
  if (!pos || !Number.isFinite(price) || !Number.isFinite(atrNow) || atrNow <= 0) return null;
  if (rMultiple(pos, price) < cfg.trailingAfterR) return null;
  const dist = cfg.trailingAtr * atrNow;
  if (pos.side === 'long') {
    const candidate = price - dist;
    if (candidate > (pos.stopPrice ?? -Infinity)) return candidate;
  } else {
    const candidate = price + dist;
    if (candidate < (pos.stopPrice ?? Infinity)) return candidate;
  }
  return null;
}

/** Round-trip cost estimate as a fraction of notional: two fills plus one spread. */
export function roundTripCost(spreadFrac, feePerFill = 0.001) {
  return 2 * feePerFill + (Number.isFinite(spreadFrac) ? spreadFrac : 0);
}

/** A trade is worth taking only when its ATR target clears the cost hurdle. */
export function clearsCostHurdle(state, cfg = DEFAULT_STRATEGY, spreadFrac = 0.0005, feePerFill = 0.001) {
  if (!state?.atr) return false;
  const expectedMove = cfg.takeProfitAtr * state.atr;
  const cost = roundTripCost(spreadFrac, feePerFill) * (state.last ?? 0);
  return expectedMove >= 2 * cost;
}

export { sma, stdev, atr, rsi };
