# AGENT.md — working in ghostline-capital

Instructions for AI coding agents that change this repository.

## What this is

An entry for make.fun's `predicted-crypto-race-02`: a live crypto paper-trading bot
for predicted.gg plus the bind receipt that links the entry to one fresh agent.
The graded artifact is `main.ts` (sandbox entrypoint, copies `PREDICTED.json`
to `/output`). The bot that actually trades is `bot/bot.mjs`.

## Architecture

```
main.ts               sandbox entrypoint: copy PREDICTED.json -> /output/PREDICTED.json
PREDICTED.json        bind-by-receipt: handle + resting mf1:<base32> bind order + signed receipt
bot/
  bot.mjs             live loop: reconcile, manage, govern, enter, warm up, persist
  venue.mjs           predicted.gg HTTP client
  feed.mjs            Kraken public quotes/candles (the venue's quote source)
  indicators.mjs      EMA, ATR, RSI, z-score, slope (pure functions)
  strategy.mjs        market state, entry/exit signals, trailing stop
  risk.mjs            sizing, governor (loss stop, profit lock, fee budget), phases
  nonce.mjs           deterministic mf1: bind nonce
scripts/
  bind.mjs            place the bind order and write PREDICTED.json
  monitor.mjs         one-shot equity/window/gates read for check-ins
  backtest.mjs        quick calibration on recent Kraken candles
test/                 node:test unit tests
```

## Rules that must not break

- Every live race order carries `client_order_id` `mf1.<commit8>.<n>`, with a
  monotonically increasing counter. The only untagged order allowed is the bind order.
- Never commit `CT_API_KEY`, `PREDICTED_C_API_KEY` or any secret; the bot reads them
  from the environment only. `.env*` files are ignored on purpose.
- Crypto only (`asset_class: "crypto"`), no margin or leverage, small positions.
- The agent bound in `PREDICTED.json` is fresh: created after 2026-12-21T20:45Z,
  zero pre-window fills, one entry only.
- MPPM(gamma = 10) is the score, not raw PnL: protect the day's close equity.

## Commands

```sh
node --test test/          # unit tests
DRY_RUN=1 ONCE=1 RACE_COMMIT8=deadbeef node bot/bot.mjs   # one cycle, no orders
node scripts/backtest.mjs --interval=15 --sweep             # calibration
node scripts/monitor.mjs   # needs CT_API_KEY and PREDICTED_AGENT_HANDLE
```
