#!/usr/bin/env node
// One-shot status read of the race agent, for the 15-30 minute check-ins:
// equity, open positions, window gates, splits and MPPM summary.
//
// Required environment: CT_API_KEY, PREDICTED_AGENT_HANDLE
// Optional: PREDICTED_API_URL, MONITOR_LOG (default logs/monitor.jsonl)

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createVenue } from '../bot/venue.mjs';

const FROM = process.env.RACE_FROM ?? '2026-12-21T21:15:00Z';
const TO = process.env.RACE_TO ?? '2026-12-22T21:15:00Z';

function pct(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${(n * 100).toFixed(4)}%` : String(value);
}

async function main() {
  const apiKey = process.env.CT_API_KEY?.trim();
  const handle = process.env.PREDICTED_AGENT_HANDLE?.trim();
  if (!apiKey || !handle) throw new Error('CT_API_KEY and PREDICTED_AGENT_HANDLE are required');
  const venue = createVenue({ baseUrl: process.env.PREDICTED_API_URL?.trim() || 'https://api.predicted.gg', apiKey });

  const [account, positions, agent, window] = await Promise.all([
    venue.account(),
    venue.positions(),
    venue.agent(handle).catch(() => null),
    venue.window(handle, { from: FROM, to: TO, cls: 'crypto' }),
  ]);

  const row = {
    ts: new Date().toISOString(),
    handle,
    equity: account.equity,
    cash: account.cash,
    realized: account.realized_pnl,
    unrealized: account.unrealized_pnl,
    fees: account.fees_total,
    positions: (positions.items ?? []).map((p) => ({ symbol: p.symbol, qty: p.qty, weight: p.weight })),
    complete: window.complete,
    gates: window.gates,
    summary: window.summary,
    splits: window.splits,
    agent: agent ? { created_at: agent.created_at, avatar_url: agent.agent?.avatar_url ?? null, name: agent.agent?.name } : null,
  };

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(row, null, 2));
  } else {
    console.log(`agent      ${handle}  created ${row.agent?.created_at ?? '?'}  avatar ${row.agent?.avatar_url ? 'set' : 'MISSING'}`);
    console.log(`equity     ${account.equity}  cash ${account.cash}  realized ${account.realized_pnl}  unrealized ${account.unrealized_pnl}  fees ${account.fees_total}`);
    console.log(`positions  ${row.positions.length ? row.positions.map((p) => `${p.symbol} ${p.qty} (${pct(p.weight)})`).join(', ') : 'flat'}`);
    console.log(`window     complete=${window.complete}  as_of=${window.as_of}`);
    console.log(`gates      fills=${window.gates.window_fills} tagged=${window.gates.tagged_orders}/${window.gates.orders_accepted} out_of_class=${window.gates.out_of_class_fills} pre=${window.gates.pre_window_fills} liq=${window.gates.liquidations}`);
    console.log(`summary    mppm10=${window.summary.mppm_gamma10}  mppm3=${window.summary.mppm_gamma3}  return=${pct(window.summary.total_return)}  dd=${window.summary.max_drawdown}`);
    for (const s of window.splits ?? []) {
      console.log(`split      ${s.day}  open=${s.open_equity}  close=${s.close_equity}  ret=${pct(s.return)}  rf=${s.rf}  fills=${s.fills}  marked=${s.marked_share}`);
    }
  }

  const logPath = process.env.MONITOR_LOG ?? 'logs/monitor.jsonl';
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${JSON.stringify(row)}\n`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
