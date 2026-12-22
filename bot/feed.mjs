// Kraken public market data: the venue's crypto quotes come from Kraken, so
// the bot reads the same book. No key needed; stdlib fetch only.

const PAIR_ALIASES = {
  'BTC-USD': 'XBTUSD',
  'ETH-USD': 'ETHUSD',
  'SOL-USD': 'SOLUSD',
};

const TICKER_TTL_MS = 5000;
const OHLC_TTL_MS = 30000;

function krakenPair(symbol) {
  return PAIR_ALIASES[symbol] ?? `${symbol.replace(/-USD$/i, '')}USD`;
}

export function createFeed({ fetchImpl = fetch, timeoutMs = 15000, baseUrl = 'https://api.kraken.com' } = {}) {
  const tickerCache = new Map();
  const ohlcCache = new Map();

  async function getJson(path) {
    const res = await fetchImpl(`${baseUrl}${path}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Kraken HTTP ${res.status} ${path}`);
    const doc = await res.json();
    if (Array.isArray(doc.error) && doc.error.length) throw new Error(`Kraken: ${doc.error.join(', ')}`);
    return doc.result;
  }

  /** Live touch for one symbol: { bid, ask, last, spreadFrac, at }. */
  async function ticker(symbol) {
    const cached = tickerCache.get(symbol);
    if (cached && Date.now() - cached.at < TICKER_TTL_MS) return cached.value;
    const result = await getJson(`/0/public/Ticker?pair=${encodeURIComponent(krakenPair(symbol))}`);
    const row = Object.values(result ?? {})[0];
    if (!row) throw new Error(`Kraken returned no ticker for ${symbol}`);
    const bid = Number(row.b?.[0]);
    const ask = Number(row.a?.[0]);
    const last = Number(row.c?.[0]);
    const mid = bid && ask ? (bid + ask) / 2 : last;
    const value = {
      symbol,
      bid,
      ask,
      last,
      mid,
      spreadFrac: mid > 0 && ask > bid ? (ask - bid) / mid : null,
      at: Date.now(),
    };
    tickerCache.set(symbol, { at: Date.now(), value });
    return value;
  }

  /** Recent candles (oldest first) for one symbol and interval in minutes (1,5,15,60...). */
  async function candles(symbol, intervalMin = 5) {
    const key = `${symbol}:${intervalMin}`;
    const cached = ohlcCache.get(key);
    if (cached && Date.now() - cached.at < OHLC_TTL_MS) return cached.value;
    const result = await getJson(
      `/0/public/OHLC?pair=${encodeURIComponent(krakenPair(symbol))}&interval=${intervalMin}`,
    );
    const rowsKey = Object.keys(result ?? {}).find((k) => k !== 'last');
    const rows = rowsKey ? result[rowsKey] : [];
    const value = rows
      .map(([t, o, h, l, c, vwap, v]) => ({ t: Number(t), o: Number(o), h: Number(h), l: Number(l), c: Number(c), v: Number(v) }))
      .filter((c) => [c.o, c.h, c.l, c.c].every((x) => Number.isFinite(x) && x > 0));
    ohlcCache.set(key, { at: Date.now(), value });
    return value;
  }

  return { ticker, candles, krakenPair };
}
