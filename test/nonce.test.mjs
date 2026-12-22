import test from 'node:test';
import assert from 'node:assert/strict';
import { base32Lower, bindNonce, isBindNonce } from '../bot/nonce.mjs';

test('base32Lower matches RFC 4648 test vectors, lowercased and unpadded', () => {
  assert.equal(base32Lower(Buffer.from('foobar')), 'mzxw6ytboi');
  assert.equal(base32Lower(Buffer.from('f')), 'my');
  assert.equal(base32Lower(Buffer.from('')), '');
});

test('bindNonce is 44 chars, matches the pattern and is deterministic', () => {
  const args = { slug: 'predicted-crypto-race-02', accountId: 'acct_123', agentId: 'agt_abc' };
  const a = bindNonce(args);
  const b = bindNonce(args);
  assert.equal(a, b);
  assert.equal(a.length, 44);
  assert.ok(isBindNonce(a));
  assert.notEqual(a, bindNonce({ ...args, agentId: 'agt_other' }));
});

test('bindNonce refuses missing parts', () => {
  assert.throws(() => bindNonce({ slug: 's', accountId: 'a' }), /agentId/);
});

test('isBindNonce rejects malformed values', () => {
  assert.equal(isBindNonce('mf1:ABC'), false);
  assert.equal(isBindNonce('mf1:' + 'a'.repeat(40)), true);
  assert.equal(isBindNonce(null), false);
});
