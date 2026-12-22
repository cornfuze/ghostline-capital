#!/usr/bin/env bash
# Start the race bot with the local environment.
# Secrets live in .env.local (mode 600, never committed).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env.local ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.local
  set +a
fi
: "${RACE_COMMIT8:?RACE_COMMIT8 is required (first 8 hex of the submitted commit)}"
exec node bot/bot.mjs "$@"
