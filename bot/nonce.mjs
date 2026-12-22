// Deterministic bind nonce for make.fun's bind-by-receipt:
//   "mf1:" + first 40 chars of lowercase unpadded RFC 4648 base32 of
//   sha256("makefun predicted bind v1\n" + slug + "\n" + accountId + "\n" + agentId)
// Matches ^mf1:[a-z2-7]{40}$ (44 chars).

import { createHash } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** Lowercase, unpadded RFC 4648 base32 of a byte buffer. */
export function base32Lower(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/** The 44-character bind nonce for one competition, account and agent. */
export function bindNonce({ slug, accountId, agentId }) {
  for (const [name, value] of Object.entries({ slug, accountId, agentId })) {
    if (!value) throw new Error(`bindNonce: ${name} is required`);
  }
  const preimage = `makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`;
  const digest = createHash('sha256').update(preimage, 'utf8').digest();
  return `mf1:${base32Lower(digest).slice(0, 40)}`;
}

/** True when a string is a well-formed bind nonce. */
export function isBindNonce(value) {
  return typeof value === 'string' && /^mf1:[a-z2-7]{40}$/.test(value);
}
