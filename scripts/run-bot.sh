#!/usr/bin/env bash
# Start the race bot with the local environment.
# Secrets live outside the repository (mode 600, never committed):
#   ~/.config/ghostline/predicted.env   CT_API_KEY=..., PREDICTED_AGENT_HANDLE=...
# or .env.local in the repo root (gitignored).
set -euo pipefail
cd "$(dirname "$0")/.."
for env_file in "$HOME/.config/ghostline/predicted.env" .env.local; do
  if [ -f "$env_file" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$env_file"
    set +a
  fi
done
: "${RACE_COMMIT8:?RACE_COMMIT8 is required (first 8 hex of the submitted commit)}"
exec node bot/bot.mjs "$@"
