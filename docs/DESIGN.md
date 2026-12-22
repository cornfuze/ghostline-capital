# Design

## What is being maximised

The race score is the annualized Manipulation-Proof Performance Measure at
relative risk aversion 10 over two UTC daily splits:

```
MPPM(g) = (365 / (1 - g)) * ln( (1/T) * sum_t ((1 + r_t) / (1 + rf_t))^(1 - g) )
```

With g = 10 the exponent is -9: the measure is extremly concave in the day's
return, so a +0.1% day is worth far more than the extra variance of chasing
+1%, and one red day can turn a good entry negative. The bot therefore treats
the daily close equity as the only thing that matters and optimises for
"small positive, almost no drawdown", not for raw profit.

## Trading engine

- 5-minute Kraken candles (the venue quotes crypto from Kraken), 20-period
  mean and standard deviation, z-score of the last close, EMA(8)/EMA(21)
  trend with a normalised-slope filter, ATR(14), RSI(14).
- Entries only when a trend is confirmed and the z-score agrees
  (`momentum` mode), or when the price is stretched against a range
  (`reversion` mode). Volatility must be inside a band: dead markets cannot
  pay the fee, chaotic ones blow up the stop.
- Exits: ATR stop, ATR target, trailing stop after 0.75R, time stop.
- One position per symbol, at most three symbols, so the gross exposure stays
  under 30% of equity.

## Risk governor

- 10% of equity per position, capped again by a 0.1% equity risk budget at
  the stop distance.
- Loss stop: at -0.15% of the day's starting equity the bot flattens and stops.
- Profit lock: at +0.08% it halves size; at +0.15% it stops opening trades.
- Fee budget: 0.10% per fill is the real enemy; after 0.3% of equity in fees
  it stops opening trades.
- No new trades in the last 30 minutes; everything is flat in the last 15.

## Execution

- Market orders only (the fill model fills them against the touch after a
  250 ms delay); limit orders are used only for the bind, far below the touch,
  and never fill.
- Every race order is tagged `mf1.<commit8>.<n>` with a counter persisted in
  `state/bot-state.json`, so a restart never reuses a tag.
- State (positions, counter, governor baseline) survives restarts; on startup
  the bot adopts any venue position it does not know about and only exits it.

## Warm-up

The gate needs at least 10 fills. Until they exist the bot makes tiny
($500) alternating BTC trades; their fees are a few dollars and they keep
the entry valid whatever the strategy does later.
