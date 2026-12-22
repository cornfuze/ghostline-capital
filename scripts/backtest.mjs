#!/usr/bin/env node
// Quick calibration backtest on recent Kraken candles (no external data files).
// It mirrors the bot's decision rules with a conservative fill model:
//   - market fills at the bar close moved by half the spread,
//   - 0.10% fee per fill,
//   - stop and target checked intrabar, stop first when both are touched,
//   - one position per symbol, ATR-based stops, time stop.
//
// Usage: node scripts/backtest.mjs [--interval 15] [--symbols BTC-USD,ETH-USD,SOL-USD] [--sweep]

import { createFeed } from '../bot/feed.mjs';
import { DEFAULT_STRATEGY, entrySignal, exitSignal, marketState } from '../bot/strategy.mjs';

const SYMBOLS = (process.argv.find((a) => a.startsWith('--symbols='))?.split('=')[1] ?? 'BTC-USD,ETH-USD,SOL-USD').split(',');
const INTERVAL = Number(process.argv.find((a) => a.startsWith('--interval='))?.split('=')[1] ?? 15);
const FEE = 0.001;
const SPREAD = { 'BTC-USD': 0.0002, 'ETH-USD': 0.0004, 'SOL-USD': 0.0008 };
const POS_FRAC = 0.08;
const WINDOW = 80;

function simulate(candles, cfg, spreadFrac) {
  const trades = [];
  let pos = null;
  for (let i = WINDOW; i < candles.length; i += 1) {
    const win = candles.slice(0, i + 1);
    const st = marketState(win, cfg);
    const bar = candles[i];
    if (pos) {
      const heldBars = i - pos.entryBar;
      pos.best = pos.side === 'long' ? Math.max(pos.best, bar.h) : Math.min(pos.best, bar.l);
      const rNow = pos.side === 'long' ? (bar.c - pos.entry) / pos.risk : (pos.entry - bar.c) / pos.risk;
      // breakeven after 1R, then trail the stop behind the best price
      if (rNow >= 1 && pos.stopPrice !== undefined) {
        pos.stopPrice = pos.side === 'long' ? Math.max(pos.stopPrice, pos.entry) : Math.min(pos.stopPrice, pos.entry);
      }
      if (rNow >= 1.5) {
        const trail = pos.side === 'long' ? pos.best - st.atr * cfg.trailingAtr : pos.best + st.atr * cfg.trailingAtr;
        pos.stopPrice = pos.side === 'long' ? Math.max(pos.stopPrice, trail) : Math.min(pos.stopPrice, trail);
      }
      const exit = exitSignal(pos, st, pos.openedAtMs + heldBars * INTERVAL * 60000, cfg);
      let exitPrice = null;
      let reason = null;
      if (pos.side === 'long') {
        if (bar.l <= pos.stopPrice) { exitPrice = pos.stopPrice; reason = 'stop'; }
        else if (pos.targetPrice && bar.h >= pos.targetPrice) { exitPrice = pos.targetPrice; reason = 'target'; }
      } else {
        if (bar.h >= pos.stopPrice) { exitPrice = pos.stopPrice; reason = 'stop'; }
        else if (pos.targetPrice && bar.l <= pos.targetPrice) { exitPrice = pos.targetPrice; reason = 'target'; }
      }
      if (exitPrice === null && exit && exit.reason !== 'stop-loss' && exit.reason !== 'take-profit') {
        exitPrice = bar.c; reason = exit.reason;
      }
      if (exitPrice !== null) {
        const exitFill = pos.side === 'long' ? exitPrice * (1 - spreadFrac / 2) : exitPrice * (1 + spreadFrac / 2);
        const gross = pos.side === 'long' ? exitFill / pos.entry - 1 : 1 - exitFill / pos.entry;
        const net = gross - 2 * FEE;
        trades.push({ side: pos.side, net, reason, bars: heldBars, entry: pos.entry, exit: exitFill });
        pos = null;
      }
    }
    if (!pos && st.ready) {
      const sig = entrySignal(st, { allowShort: true, cfg });
      if (sig) {
        const entry = sig.side === 'buy' ? bar.c * (1 + spreadFrac / 2) : bar.c * (1 - spreadFrac / 2);
        const stopDist = st.atr * cfg.stopLossAtr;
        pos = {
          side: sig.side === 'buy' ? 'long' : 'short',
          entry,
          entryBar: i,
          openedAtMs: i * INTERVAL * 60000,
          risk: stopDist,
          best: bar.c,
          stopPrice: sig.side === 'buy' ? entry - stopDist : entry + stopDist,
          initialStop: sig.side === 'buy' ? entry - stopDist : entry + stopDist,
          targetPrice: cfg.takeProfitAtr > 0
            ? (sig.side === 'buy' ? entry + st.atr * cfg.takeProfitAtr : entry - st.atr * cfg.takeProfitAtr)
            : null,
        };
      }
    }
  }
  return trades;
}

function stats(trades, label) {
  const n = trades.length;
  const wins = trades.filter((t) => t.net > 0);
  const total = trades.reduce((a, t) => a + t.net, 0);
  const equityReturn = trades.reduce((a, t) => a * (1 + t.net * POS_FRAC), 1) - 1;
  const avgBars = n ? trades.reduce((a, t) => a + t.bars, 0) / n : 0;
  return {
    label,
    trades: n,
    winRate: n ? wins.length / n : 0,
    avgNetBp: n ? (total / n) * 10000 : 0,
    equityReturnPct: equityReturn * 100,
    avgBars: avgBars.toFixed(1),
  };
}

async function main() {
  const feed = createFeed();
  const all = {};
  for (const symbol of SYMBOLS) {
    all[symbol] = await feed.candles(symbol, INTERVAL);
    console.error(`${symbol}: ${all[symbol].length} bars @ ${INTERVAL}m`);
  }
  const sweep = process.argv.includes('--sweep');
  const configs = sweep
    ? (() => {
        const out = [];
        for (const mode of ['momentum', 'reversion']) {
          for (const entryZ of [1.4, 2.0]) {
            for (const takeProfitAtr of [0, 2, 3, 5]) {
              for (const stopLossAtr of [1.0, 1.5, 2.0]) {
                out.push({ ...DEFAULT_STRATEGY, mode, entryZ, takeProfitAtr, stopLossAtr, timeStopMin: 600 });
              }
            }
          }
        }
        return out;
      })()
    : [DEFAULT_STRATEGY];
  const rows = [];
  for (const cfg of configs) {
    let allTrades = [];
    for (const symbol of SYMBOLS) allTrades = allTrades.concat(simulate(all[symbol], cfg, SPREAD[symbol] ?? 0.0005));
    rows.push({
      cfg: `${cfg.mode} z=${cfg.entryZ} tp=${cfg.takeProfitAtr} sl=${cfg.stopLossAtr}`,
      ...stats(allTrades, ''),
    });
  }
  rows.sort((a, b) => b.equityReturnPct - a.equityReturnPct);
  console.table(rows.slice(0, sweep ? 18 : rows.length));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
