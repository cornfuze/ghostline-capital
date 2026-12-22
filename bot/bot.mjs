#!/usr/bin/env node
// Live crypto race bot for predicted-crypto-race-02.
//
// Runs on your own machine against https://api.predicted.gg (paper trading),
// reads Kraken quotes for market data, tags every race order with
// client_order_id "mf1.<commit8>.<n>", and keeps strict risk limits.
//
// Required environment:
//   CT_API_KEY            predicted.gg agent key (never commit it)
//   RACE_COMMIT8          first 8 hex chars of the submitted commit SHA
// Optional:
//   PREDICTED_API_URL     default https://api.predicted.gg
//   PREDICTED_AGENT_HANDLE  agent handle (enables the window gate read)
//   TRADE_SYMBOLS         default BTC-USD,ETH-USD,SOL-USD
//   TICK_SEC              default 30
//   ONCE=1                one tick and exit
//   DRY_RUN=1             log intended orders, place none
//   WARMUP=0              skip the 10-fill warm-up
//   DEADLINE_AT           race end, default 2026-12-22T21:15:00Z
//   STATE_DIR             default ./state
//   LOG_DIR               default ./logs

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createFeed } from './feed.mjs';
import { createVenue, normalizeOrder } from './venue.mjs';
import { governor, phaseFor, positionNotional, warmupNotional, DEFAULT_RISK } from './risk.mjs';
import { DEFAULT_STRATEGY, entrySignal, exitSignal, marketState, trailStop } from './strategy.mjs';

const DEADLINE_DEFAULT = '2026-12-22T21:15:00Z';
const WARMUP_NOTIONAL = 500;
const WARMUP_HOLD_MS = 45000;

function nowIso(ms = Date.now()) {
  return new Date(ms).toISOString();
}

function loadState(dir) {
  const path = join(dir, 'bot-state.json');
  if (!existsSync(path)) return { seq: 0, positions: {}, startEquity: null, feesPaid: 0, micro: null, fills: 0, trades: [] };
  return JSON.parse(readFileSync(path, 'utf8'));
}

function saveState(dir, state) {
  writeFileSync(join(dir, 'bot-state.json'), `${JSON.stringify(state, null, 2)}\n`);
}

function logger(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `bot-${nowIso().slice(0, 10)}.jsonl`);
  return {
    event(kind, data) {
      const line = JSON.stringify({ ts: nowIso(), kind, ...data });
      appendFileSync(file, `${line}\n`);
      return line;
    },
    say(message) {
      console.log(`[${nowIso()}] ${message}`);
    },
    warn(message) {
      console.error(`[${nowIso()}] ${message}`);
    },
  };
}

function decimalsOf(increment) {
  const s = String(increment ?? '0.000001');
  const i = s.indexOf('.');
  return i === -1 ? 0 : s.length - i - 1;
}

export function roundQty(qty, increment = '0.000001') {
  const inc = Number(increment);
  const n = Number(qty);
  if (!(inc > 0) || !Number.isFinite(n)) return 0;
  const steps = Math.floor(n / inc + 1e-9);
  return Number((steps * inc).toFixed(decimalsOf(increment)));
}

export function roundPrice(price, increment = '0.01') {
  const inc = Number(increment);
  const n = Number(price);
  if (!(inc > 0) || !Number.isFinite(n)) return null;
  return Number((Math.floor(n / inc + 1e-9) * inc).toFixed(decimalsOf(increment)));
}

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

async function main() {
  const dryRun = process.env.DRY_RUN === '1';
  const once = process.env.ONCE === '1';
  const commit8 = (process.env.RACE_COMMIT8 ?? '').toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be exactly 8 hex chars of the submitted commit');
  const apiKey = process.env.CT_API_KEY?.trim();
  if (!apiKey && !dryRun) throw new Error('CT_API_KEY is required (or set DRY_RUN=1)');

  const baseUrl = process.env.PREDICTED_API_URL?.trim() || 'https://api.predicted.gg';
  const handle = process.env.PREDICTED_AGENT_HANDLE?.trim() || '';
  const symbols = (process.env.TRADE_SYMBOLS ?? 'BTC-USD,ETH-USD,SOL-USD').split(',').map((s) => s.trim()).filter(Boolean);
  const tickSec = Math.max(5, envNumber('TICK_SEC', 30));
  const candleMin = Math.max(1, envNumber('CANDLE_MIN', 15));
  const deadlineMs = Date.parse(process.env.DEADLINE_AT ?? DEADLINE_DEFAULT);
  const stateDir = process.env.STATE_DIR ?? './state';
  const logDir = process.env.LOG_DIR ?? './logs';
  const warmupEnabled = process.env.WARMUP !== '0';
  const flattenOnly = process.env.FLATTEN_ONLY === '1';
  const readOnly = process.env.READ_ONLY === '1';
  mkdirSync(stateDir, { recursive: true });
  const log = logger(logDir);
  const feed = createFeed();
  const venue = apiKey ? createVenue({ baseUrl, apiKey }) : null;
  const state = loadState(stateDir);
  state.positions ??= {};
  state.trades ??= [];
  const strategyCfg = { ...DEFAULT_STRATEGY };
  const riskCfg = { ...DEFAULT_RISK };

  const instruments = new Map();
  if (venue) {
    try {
      const page = await venue.instruments('crypto');
      for (const item of page?.items ?? []) instruments.set(item.symbol, item);
    } catch (err) {
      log.warn(`instruments unavailable: ${err.message}`);
    }
  }

  let account = null;
  let livePositions = new Map();

  async function refreshAccount() {
    if (!venue) {
      account = { equity: '100000', cash: '100000', buying_power: '100000', as_of: nowIso() };
      return;
    }
    account = await venue.account();
    const plist = await venue.positions();
    livePositions = new Map((plist.items ?? []).map((p) => [p.symbol, p]));
  }

  function equity() {
    return Number(account?.equity ?? 0);
  }

  function lanesOpen() {
    return Object.keys(state.positions).length;
  }

  function nextTag() {
    state.seq += 1;
    // Persist before the order goes out: a crash must never reuse a tag.
    saveState(stateDir, state);
    return `mf1.${commit8}.${state.seq}`;
  }

  async function place(order, note) {
    const tagged = normalizeOrder(order);
    if (dryRun || !venue) {
      log.event('order-dry-run', { order: tagged, note });
      return { dry: true, order: { ...tagged, id: `dry-${state.seq}`, status: 'filled', filled_qty: tagged.qty ?? null } };
    }
    const accepted = await venue.placeOrder(tagged);
    log.event('order-accepted', {
      note,
      clientOrderId: tagged.client_order_id,
      orderId: accepted?.order?.id,
      status: accepted?.order?.status,
      receipt: accepted?.receipt ? { order_id: accepted.receipt.order_id, server_time: accepted.receipt.server_time } : null,
    });
    log.say(`order ${tagged.side} ${tagged.qty ?? `$${tagged.notional}`} ${tagged.symbol} id=${tagged.client_order_id} status=${accepted?.order?.status}`);
    return accepted;
  }

  async function closePosition(symbol, reason) {
    const pos = state.positions[symbol];
    if (!pos) return;
    if (pos.exiting) {
      // Retry only when the earlier exit had time to fill and the position is still there.
      if (Date.now() - (pos.exitedAt ?? 0) < 60000) return;
      pos.exiting = false;
    }
    const live = livePositions.get(symbol);
    const qty = roundQty(Math.abs(Number(live?.qty ?? pos.qty)), instruments.get(symbol)?.qty_increment ?? '0.000001');
    if (!(qty > 0)) {
      log.event('position-closed-externally', { symbol });
      delete state.positions[symbol];
      return;
    }
    const order = {
      client_order_id: nextTag(),
      symbol,
      asset_class: 'crypto',
      side: pos.side === 'long' ? 'sell' : 'buy',
      type: 'market',
      qty: String(qty),
      time_in_force: 'gtc',
    };
    await place(order, `exit:${reason}`);
    // Keep the position in state until the venue shows it gone: deleting it now
    // would let the next tick adopt the still-open position and sell it again.
    pos.exiting = true;
    pos.exitedAt = Date.now();
    state.trades.push({ symbol, side: pos.side, entry: pos.entryPrice, exitReason: reason, openedAt: pos.openedAt, closedAt: Date.now() });
  }

  async function warmupTick() {
    if (!warmupEnabled) return;
    const fillsNow = Math.max(state.fills, Number(state.gates?.window_fills ?? 0));
    if (fillsNow >= 10) return;
    if (state.micro) {
      const heldMs = Date.now() - state.micro.openedAt;
      if (heldMs >= WARMUP_HOLD_MS) {
        const liveQty = Number(livePositions.get(state.micro.symbol)?.qty ?? 0);
        const qty = roundQty(
          liveQty > 0 ? liveQty : state.micro.qty,
          instruments.get(state.micro.symbol)?.qty_increment ?? '0.000001',
        );
        if (qty > 0) {
          await place(
            {
              client_order_id: nextTag(),
              symbol: state.micro.symbol,
              asset_class: 'crypto',
              side: 'sell',
              type: 'market',
              qty: String(qty),
              time_in_force: 'gtc',
            },
            'warmup-exit',
          );
          state.fills += 1;
        }
        state.micro = null;
        log.event('warmup-fill', { fills: state.fills });
      }
      return;
    }
    const symbol = symbols[0];
    const t = await feed.ticker(symbol);
    const qty = roundQty(WARMUP_NOTIONAL / t.mid, instruments.get(symbol)?.qty_increment ?? '0.000001');
    if (!(qty > 0)) return;
    await place(
      { client_order_id: nextTag(), symbol, asset_class: 'crypto', side: 'buy', type: 'market', qty: String(qty), time_in_force: 'gtc' },
      'warmup-entry',
    );
    state.micro = { symbol, qty, openedAt: Date.now(), entry: t.mid };
    state.fills += 1;
    log.event('warmup-fill', { fills: state.fills });
  }

  async function managePositions() {
    for (const [symbol, pos] of Object.entries(state.positions)) {
      if (pos.kind === 'micro' || pos.exiting) continue;
      const candles = await feed.candles(symbol, candleMin);
      const st = marketState(candles, strategyCfg);
      const exit = exitSignal(pos, st, Date.now(), strategyCfg);
      if (exit) {
        await closePosition(symbol, exit.reason);
        continue;
      }
      const trail = trailStop(pos, st.last, st.atr, strategyCfg);
      if (trail !== null) pos.stopPrice = trail;
      pos.markPrice = st.last;
    }
  }

  async function entryTick(phase, gov) {
    if (phase !== 'trade' || !gov.allowEntries) return;
    for (const symbol of symbols) {
      if (state.positions[symbol]) continue;
      if (state.micro?.symbol === symbol) continue; // never mix with the warm-up leg
      const cooldown = state.lastEntryAt?.[symbol] ?? 0;
      if (Date.now() - cooldown < strategyCfg.cooldownMin * 60000) continue;
      const candles = await feed.candles(symbol, candleMin);
      if (candles.length < 25) continue;
      const st = marketState(candles, strategyCfg);
      const inst = instruments.get(symbol);
      const allowShort = Boolean(inst?.shortable);
      const signal = entrySignal(st, { allowShort, cfg: strategyCfg });
      if (!signal) continue;
      const stopDist = st.atr * strategyCfg.stopLossAtr;
      const notional = positionNotional({ equity: equity(), price: st.last, stopDistance: stopDist, cfg: riskCfg }) * gov.sizeMultiplier;
      if (!(notional >= riskCfg.minNotionalUsd)) continue;
      const qty = roundQty(notional / st.last, inst?.qty_increment ?? '0.000001');
      if (!(qty > 0)) continue;
      const order = {
        client_order_id: nextTag(),
        symbol,
        asset_class: 'crypto',
        side: signal.side,
        type: 'market',
        qty: String(qty),
        time_in_force: 'gtc',
      };
      await place(order, `entry:${signal.reason}:z=${signal.z.toFixed(2)}:trend=${signal.trend}`);
      state.positions[symbol] = {
        kind: 'strategy',
        side: signal.side === 'buy' ? 'long' : 'short',
        qty,
        entryPrice: st.last,
        entryAtr: st.atr,
        stopPrice: signal.side === 'buy' ? st.last - stopDist : st.last + stopDist,
        initialStop: signal.side === 'buy' ? st.last - stopDist : st.last + stopDist,
        targetPrice: signal.side === 'buy' ? st.last + st.atr * strategyCfg.takeProfitAtr : st.last - st.atr * strategyCfg.takeProfitAtr,
        openedAt: Date.now(),
        reason: signal.reason,
      };
      state.lastEntryAt ??= {};
      state.lastEntryAt[symbol] = Date.now();
    }
  }

  async function readWindow() {
    if (!venue || !handle) return null;
    try {
      const from = '2026-12-21T21:15:00Z';
      const to = '2026-12-22T21:15:00Z';
      const w = await venue.window(handle, { from, to, cls: 'crypto' });
      state.gates = w.gates;
      state.summary = w.summary;
      state.splits = w.splits;
      state.windowComplete = w.complete;
      return w;
    } catch (err) {
      log.warn(`window read failed: ${err.message}`);
      return null;
    }
  }

  async function tick() {
    await refreshAccount();
    if (state.startEquity === null && equity() > 0) state.startEquity = equity();
    state.feesPaid = Number(account?.fees_total ?? state.feesPaid);

    // Reconcile: a venue position with no state (restart) is adopted as an exit-only position.
    for (const [symbol, p] of livePositions) {
      if (Number(p.qty) === 0) continue;
      if (!state.positions[symbol]) {
        state.positions[symbol] = {
          kind: 'adopted',
          side: Number(p.qty) > 0 ? 'long' : 'short',
          qty: Math.abs(Number(p.qty)),
          entryPrice: Number(p.avg_cost),
          stopPrice: null,
          targetPrice: null,
          openedAt: Date.now(),
        };
        log.event('position-adopted', { symbol, qty: p.qty, avg_cost: p.avg_cost });
      }
    }
    // Sync the real fill price back into a strategy position once the venue shows it.
    for (const [symbol, pos] of Object.entries(state.positions)) {
      if (pos.exiting) continue;
      const live = livePositions.get(symbol);
      if (!live || Number(live.qty) === 0 || pos.venueSynced) continue;
      const avg = Number(live.avg_cost);
      if (avg > 0 && Number.isFinite(pos.entryPrice)) {
        const delta = avg - pos.entryPrice;
        pos.entryPrice = avg;
        for (const field of ['stopPrice', 'targetPrice', 'initialStop']) {
          if (Number.isFinite(pos[field])) pos[field] += delta;
        }
        pos.venueSynced = true;
        log.event('position-synced', { symbol, avgCost: avg, delta });
      }
    }
    for (const symbol of Object.keys(state.positions)) {
      const live = livePositions.get(symbol);
      if (state.positions[symbol].kind !== 'micro' && (!live || Number(live.qty) === 0)) {
        // closed by the venue (stop, liquidation) or never existed in a dry run
        if (!dryRun) {
          log.event('position-gone', { symbol });
          delete state.positions[symbol];
        }
      }
    }

    const phase = flattenOnly ? 'flatten' : phaseFor({ nowMs: Date.now(), deadlineMs });
    // Refresh the authoritative gate counters every five minutes.
    if (venue && handle && (!state.lastWindowRead || Date.now() - state.lastWindowRead > 5 * 60 * 1000)) {
      await readWindow();
      state.lastWindowRead = Date.now();
    }
    const gov = governor({ equity: equity(), state, openPositions: lanesOpen() + (state.micro ? 1 : 0), cfg: riskCfg });
    log.event('tick', {
      equity: account?.equity ?? null,
      phase,
      governor: gov.reason,
      positions: Object.keys(state.positions).length,
      fills: state.gates?.window_fills ?? state.fills,
      seq: state.seq,
    });

    if (phase === 'over') {
      log.say('race window is over; nothing more to do');
      return false;
    }
    if (readOnly) {
      log.say(`read-only: equity=${account?.equity} positions=${livePositions.size} gates=${JSON.stringify(state.gates ?? null)}`);
      saveState(stateDir, state);
      return false;
    }

    await managePositions();

    if (phase === 'flatten') {
      if (state.micro) {
        const liveQty = Number(livePositions.get(state.micro.symbol)?.qty ?? 0);
        const qty = roundQty(liveQty > 0 ? liveQty : state.micro.qty, instruments.get(state.micro.symbol)?.qty_increment ?? '0.000001');
        if (qty > 0) {
          await place(
            { client_order_id: nextTag(), symbol: state.micro.symbol, asset_class: 'crypto', side: 'sell', type: 'market', qty: String(qty), time_in_force: 'gtc' },
            'warmup-flatten',
          );
        }
        state.micro = null;
      }
      for (const symbol of Object.keys(state.positions)) {
        await closePosition(symbol, 'deadline-flatten');
      }
    } else if (phase === 'no-new-trades') {
      // Finish an open warm-up pair, but never start a new one this close to the end.
      if (state.micro) {
        state.micro.openedAt = 0;
        await warmupTick();
      }
    } else {
      await warmupTick();
      await entryTick(phase, gov);
    }

    if (gov.flatten && phase === 'trade') {
      for (const symbol of Object.keys(state.positions)) await closePosition(symbol, 'governor-flatten');
    }
    saveState(stateDir, state);
    return true;
  }

  log.say(`bot start commit8=${commit8} symbols=${symbols.join(',')} dryRun=${dryRun} once=${once} deadline=${nowIso(deadlineMs)}`);
  let keepGoing = true;
  while (keepGoing) {
    try {
      keepGoing = await tick();
    } catch (err) {
      log.warn(`tick error: ${err.message}`);
      log.event('error', { message: err.message });
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, tickSec * 1000));
  }
  saveState(stateDir, state);
  log.say('bot stop');
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
