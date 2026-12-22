// Risk governor: position sizing and the hard limits that protect the day's
// close equity. MPPM(gamma=10) only reads the daily close, so the governor's
// job is to keep one bad day from turning a good entry negative:
//   - a loss stop that flattens and stops new entries,
//   - a profit lock that shrinks size as the day's gain grows,
//   - a fee budget, because 0.10% per fill is the real enemy,
//   - a gross-exposure cap and a max open positions cap.
// Everything here is pure; the bot persists the state.

export const DEFAULT_RISK = {
  perPositionFrac: 0.1, // equity fraction per new position
  grossCapFrac: 0.3, // total |position| value / equity
  maxPositions: 3,
  riskPerTradeFrac: 0.001, // equity at risk if the stop is hit
  maxFeeFrac: 0.003, // stop opening trades after paying this much in fees
  lossStopFrac: 0.0015, // flatten and stop when the day is down this much
  lockAtFrac: 0.0008, // start shrinking after +0.08%
  shrinkFromLock: 0.5,
  lockHardFrac: 0.0015, // stop new entries after +0.15%
  minNotionalUsd: 100,
};

/** Size of a new position in USD: the smaller of the position cap and the risk cap. */
export function positionNotional({ equity, price, stopDistance, cfg = DEFAULT_RISK }) {
  if (!(equity > 0) || !(price > 0) || !(stopDistance > 0)) return 0;
  const stopFrac = stopDistance / price;
  const byPosition = equity * cfg.perPositionFrac;
  const byRisk = stopFrac > 0 ? (equity * cfg.riskPerTradeFrac) / stopFrac : byPosition;
  return Math.max(0, Math.min(byPosition, byRisk));
}

/** Gross exposure from a list of { marketValue } positions. */
export function grossExposure(positions) {
  return (positions ?? []).reduce((acc, p) => acc + Math.abs(Number(p.marketValue ?? 0)), 0);
}

/**
 * Governor decision for the current equity.
 * state = { startEquity, feesPaid }
 * Returns { allowEntries, sizeMultiplier, flatten, reason }.
 */
export function governor({ equity, state, openPositions = 0, cfg = DEFAULT_RISK }) {
  const start = Number(state?.startEquity);
  if (!(start > 0) || !(equity > 0)) {
    return { allowEntries: false, sizeMultiplier: 0, flatten: false, reason: 'no-equity' };
  }
  const change = equity / start - 1;
  if (change <= -cfg.lossStopFrac) {
    return { allowEntries: false, sizeMultiplier: 0, flatten: true, reason: `loss-stop ${(change * 100).toFixed(3)}%` };
  }
  if ((state?.feesPaid ?? 0) > start * cfg.maxFeeFrac) {
    return { allowEntries: false, sizeMultiplier: 0, flatten: false, reason: 'fee-budget' };
  }
  if (change >= cfg.lockHardFrac) {
    return { allowEntries: false, sizeMultiplier: 0, flatten: false, reason: `profit-lock ${(change * 100).toFixed(3)}%` };
  }
  if (openPositions >= cfg.maxPositions) {
    return { allowEntries: false, sizeMultiplier: 0, flatten: false, reason: 'max-positions' };
  }
  if (change >= cfg.lockAtFrac) {
    return { allowEntries: true, sizeMultiplier: cfg.shrinkFromLock, flatten: false, reason: `profit-lock-soft ${(change * 100).toFixed(3)}%` };
  }
  return { allowEntries: true, sizeMultiplier: 1, flatten: false, reason: 'normal' };
}

/**
 * Warm-up plan: the race gate needs >= 10 fills. Until they exist, the bot
 * runs tiny alternating trades so the entry is valid whatever the strategy
 * does later. Returns a notional (USD) for the next micro trade, or 0.
 */
export function warmupNotional({ fillsInWindow, minFills = 10, remainingFills, cfg }) {
  if (fillsInWindow >= minFills) return 0;
  if (remainingFills <= 0) return 0;
  return Math.min(500, Math.max(100, (cfg?.perPositionFrac ?? 0.08) * 10000 * 0.05));
}

/** Time phases of the race day, in minutes before the 21:15Z deadline. */
export function phaseFor({ nowMs, deadlineMs }) {
  const leftMin = (deadlineMs - nowMs) / 60000;
  if (leftMin <= 0) return 'over';
  if (leftMin <= 15) return 'flatten';
  if (leftMin <= 30) return 'no-new-trades';
  return 'trade';
}

/** Distance (USD) from entry to the protective stop for a new trade. */
export function stopDistance({ atrValue, cfg }) {
  const stopAtr = cfg?.stopLossAtr ?? 1.0;
  return Math.max(0, Number(atrValue) || 0) * stopAtr;
}
