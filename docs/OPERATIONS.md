# Operations runbook

Race window ends `2026-12-22T21:15:00Z`. Everything below is run from the repository root.

## Secrets

`CT_API_KEY` and `PREDICTED_AGENT_HANDLE` live in `.env.local` (mode 600, gitignored) or in
`~/.config/ghostline/predicted.env`. Never in a commit, never in a transcript, never in chat.

## Start the bot (tmux)

```sh
tmux new -s race -d 'RACE_COMMIT8=<commit8> ./scripts/run-bot.sh 2>&1 | tee logs/console.log'
tmux attach -t race     # to look
```

First a read-only pass with a real key, then the trading run:

```sh
RACE_COMMIT8=<commit8> READ_ONLY=1 ONCE=1 ./scripts/run-bot.sh   # auth + instruments + window
RACE_COMMIT8=<commit8> ONCE=1 ./scripts/run-bot.sh               # one trading cycle
```

The bot warms up with ten $500 fills first (the gate needs >= 10 fills), then trades the
strategy. `state/bot-state.json` survives restarts; the order counter is persisted before
every order, so a tag is never reused.

## Check-ins (every 15-30 minutes)

```sh
./scripts/run-bot.sh --help >/dev/null 2>&1 || true
node scripts/monitor.mjs
```

It prints equity, positions, the window gates (`fills`, `tagged/orders`, `out_of_class`,
`pre_window`), the MPPM summary and the daily splits, and appends each read to
`logs/monitor.jsonl`.

Green: `complete=true` at the deadline, `window_fills >= 10`, `tagged/orders >= 0.8`,
`out_of_class_fills = 0`, `pre_window_fills = 0`, `mppm_gamma10 > 0`.

## Governor

- `+0.08%` day gain: the bot flattens and stops opening trades (the score is locked).
- `-0.20%` day loss: the bot flattens and stops (no martingale, no recovery trades).
- Last 30 minutes: no new trades. Last 15 minutes: everything is flattened.
- A manual emergency stop: `FLATTEN_ONLY=1 ONCE=1 RACE_COMMIT8=<commit8> ./scripts/run-bot.sh`.

## After the race

1. Let the bot flatten and stop before `21:15Z`.
2. Final window read: `node scripts/monitor.mjs`.
3. Bundle the transcripts, run `check`, then submit with the exact command in the final report.
