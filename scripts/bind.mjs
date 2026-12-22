#!/usr/bin/env node
// Bind-by-receipt: compute the mf1: nonce, place ONE far-below-touch resting
// limit buy on BTC-USD, and write PREDICTED.json at the repository root.
//
// Required environment:
//   CT_API_KEY              predicted.gg agent key (never commit it)
//   PREDICTED_AGENT_ID      agt_... of the fresh agent
//   PREDICTED_AGENT_HANDLE  the agent's handle
// Optional:
//   MAKEFUN_ACCOUNT_ID      defaults to the user id in ~/.makefun/credentials
//   PREDICTED_API_URL       default https://api.predicted.gg
//   COMPETITION_SLUG        default predicted-crypto-race-02
//   PREDICTED_OUT           default <repo>/PREDICTED.json
//
// Usage: node scripts/bind.mjs [--dry-run]

import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindNonce, isBindNonce } from '../bot/nonce.mjs';
import { createVenue } from '../bot/venue.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function accountIdFromCredentials() {
  const path = join(homedir(), '.makefun', 'credentials');
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  const key = Object.keys(doc.keys ?? {})[0];
  return doc.keys?.[key]?.user_id ?? null;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const slug = process.env.COMPETITION_SLUG?.trim() || 'predicted-crypto-race-02';
  const accountId = process.env.MAKEFUN_ACCOUNT_ID?.trim() || accountIdFromCredentials();
  const agentId = process.env.PREDICTED_AGENT_ID?.trim();
  const handle = process.env.PREDICTED_AGENT_HANDLE?.trim();
  const apiKey = process.env.CT_API_KEY?.trim();
  const out = process.env.PREDICTED_OUT?.trim() || join(REPO_ROOT, 'PREDICTED.json');

  if (!accountId) throw new Error('missing MAKEFUN_ACCOUNT_ID (and none in ~/.makefun/credentials)');
  if (!agentId) throw new Error('missing PREDICTED_AGENT_ID');
  if (!handle) throw new Error('missing PREDICTED_AGENT_HANDLE');

  const nonce = bindNonce({ slug, accountId, agentId });
  if (!isBindNonce(nonce)) throw new Error(`computed nonce is malformed: ${nonce}`);
  console.log(`bind nonce: ${nonce}`);
  if (dryRun) return;

  if (!apiKey) throw new Error('missing CT_API_KEY');
  const venue = createVenue({ baseUrl: process.env.PREDICTED_API_URL?.trim() || 'https://api.predicted.gg', apiKey });
  const order = {
    client_order_id: nonce,
    symbol: 'BTC-USD',
    asset_class: 'crypto',
    side: 'buy',
    type: 'limit',
    qty: '0.0001',
    limit_price: '1',
    time_in_force: 'gtc',
  };
  const accepted = await venue.placeOrder(order);
  if (!accepted?.order || !accepted?.receipt) throw new Error('unexpected order response: expected { order, receipt }');
  const payload = { handle, order: accepted.order, receipt: accepted.receipt };
  writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`wrote ${out}: order ${accepted.order.id} (${accepted.order.status}), receipt ${accepted.receipt.signature.slice(0, 16)}...`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
