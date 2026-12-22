// Small, dependency-free technical indicators used by the strategy.
// Every function is pure: it takes arrays and returns arrays or numbers.

/** Simple moving average of the last `period` values; null when there are too few. */
export function sma(values, period) {
  if (!Array.isArray(values) || period <= 0) return null;
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i += 1) sum += values[i];
  return sum / period;
}

/** Full EMA series (same length as input). Seeds from the SMA of the first window. */
export function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i += 1) seed += values[i];
  let prev = seed / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Last EMA value, or null. */
export function ema(values, period) {
  const series = emaSeries(values, period);
  return series.length ? series[series.length - 1] : null;
}

/** Population standard deviation of the last `period` values. */
export function stdev(values, period) {
  const mean = sma(values, period);
  if (mean === null) return null;
  let acc = 0;
  for (let i = values.length - period; i < values.length; i += 1) {
    const d = values[i] - mean;
    acc += d * d;
  }
  return Math.sqrt(acc / period);
}

/** Average true range over the last `period` candles; null when too few. */
export function atr(candles, period) {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i];
    const prevClose = candles[i - 1].c;
    ranges.push(Math.max(c.h - c.l, Math.abs(c.h - prevClose), Math.abs(c.l - prevClose)));
  }
  return sma(ranges.slice(-period), period);
}

/** Relative strength index over closes; null when too few. */
export function rsi(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

/**
 * Normalised linear-regression slope of the last `period` values,
 * expressed as a fraction of the mean level (per bar). Null when too few.
 */
export function normalizedSlope(values, period) {
  if (!Array.isArray(values) || values.length < period || period < 2) return null;
  const ys = values.slice(-period);
  const n = ys.length;
  const xMean = (n - 1) / 2;
  const yMean = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - xMean;
    num += dx * (ys[i] - yMean);
    den += dx * dx;
  }
  if (den === 0 || yMean === 0) return null;
  return num / den / yMean;
}

/** Convert Kraken OHLC rows [time, open, high, low, close, vwap, volume, count] to candles. */
export function candlesFromKrakenRows(rows) {
  const out = [];
  for (const row of rows) {
    const [t, o, h, l, c, vwap, volume] = row;
    const candle = { t: Number(t), o: Number(o), h: Number(h), l: Number(l), c: Number(c), v: Number(volume) };
    if ([candle.o, candle.h, candle.l, candle.c].every((x) => Number.isFinite(x) && x > 0)) out.push(candle);
  }
  return out;
}

/** One-line snapshot of the market state used by the strategy. */
export function describe(candles, period = 20) {
  const closes = candles.map((c) => c.c);
  const m = sma(closes, period);
  const sd = stdev(closes, period);
  const a = atr(candles, 14);
  const last = closes[closes.length - 1] ?? null;
  return {
    last,
    mean: m,
    sd,
    z: m !== null && sd ? (last - m) / sd : null,
    atr: a,
    atrPct: a !== null && last ? a / last : null,
    rsi: rsi(closes, 14),
    slope: normalizedSlope(closes, Math.min(period, closes.length)),
  };
}
