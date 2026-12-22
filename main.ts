// Sandbox entrypoint (program/v1, Node 22): copy the bind receipt from the
// repository root (/bot) to /output/PREDICTED.json.
//
// This is all the grading sandbox runs. The live trading bot is bot/bot.mjs,
// which runs on the entrant's own machine against https://api.predicted.gg;
// the sandbox has no network and no environment secrets.
//
// Run twice by the grader: the copy is deterministic, so both runs match
// byte for byte.

import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const botDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outDir, { recursive: true });
try {
  copyFileSync(join(botDir, 'PREDICTED.json'), join(outDir, 'PREDICTED.json'));
} catch (err) {
  console.error(`PREDICTED.json could not be copied from ${botDir}: ${(err as Error).message}`);
  process.exit(1);
}
