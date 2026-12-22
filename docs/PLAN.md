# Milestone plan — predicted-crypto-race-02 entry

Bounty: make.fun `predicted-crypto-race-02` (predicted.gg 24h crypto paper-trading race).
Deadline entry: 2026-12-22T21:15:00Z. Race window: 2026-12-21T21:15Z → 2026-12-22T21:15Z.
Started: 2026-12-22T02:25Z (≈18h50m left).

pstack binary is not installed in this harness (`pstack` not found; only the `setup-pstack`
skill exists), so the pstack roles are executed manually: planner (this file), generator
(implementation milestones), evaluator (verification gate per milestone).

## M0 · Recon (done)
- Read research note, make.fun requirements, kit (RULES/competition.yaml/starter), predicted.gg
  skill + OpenAPI, check local tooling.
- Verified: node v26.14.0 local (sandbox uses node22 for `main.ts`), python 3.14 local, gh CLI
  authenticated as `cornfuze`, make.fun credentials present at `~/.makefun/credentials`,
  Kraken public feed reachable, predicted.gg crypto class open.
- Missing: predicted.gg agent + `CT_API_KEY`; avatar; entry-message signature. Human steps.

## M1 · Repo scaffold + sandbox entrypoint
- New repo `ghostline-capital` created after the opening (2026-12-22T02:25Z), MIT license,
  `main.ts` copies `PREDICTED.json` from `/bot` to `/output`, `AGENT.md`, claim file
  `.makefun/owner.json`, README with the three live make.fun badges, GitHub About.
- Gate: `node main.ts` with a fake `/bot/PREDICTED.json` produces byte-identical output twice.

## M2 · Strategy core + tests
- `bot/` modules: venue client, Kraken feed, indicators, strategy, risk governor, state.
- Unit tests (`node --test`) for indicators, sizing, stops, tagging, governor.
- Gate: tests pass; `DRY_RUN=1 ONCE=1` runs one cycle against live Kraken data.

## M3 · Agent setup (human)
- Fresh predicted.gg agent (created after 2026-12-21T20:45Z), claimed, logical name,
  custom avatar, `CT_API_KEY` in local env file (mode 600).
- Gate: `GET /v1/agents/<handle>` shows `created_at` after cutoff, `avatar_url` set,
  `pre_window_fills == 0`.

## M4 · Bind-by-receipt
- Compute `mf1:` nonce from make.fun account id + agent id; place one resting limit buy
  BTC-USD qty 0.0001 @ 1 gtc; write `PREDICTED.json` at repo root.
- Gate: receipt has `signature`; nonce matches `^mf1:[a-z2-7]{40}$`; order accepted.

## M5 · Bot dry run + live smoke test
- `ONCE=1` with `DRY_RUN=1`, then one real minimal order; verify tagging
  `mf1.<commit8>.<n>`, fills, account/positions endpoints.
- Gate: ≥1 accepted tagged order, no untagged race orders besides the bind order.

## M6 · Live ops
- tmux session running the bot continuously; monitor every 15–30 min: equity, fills,
  tagged share, drawdown. Stop trading and flatten before 21:15Z.
- Gate: `window?class=crypto` shows `complete: true`, `window_fills >= 10`,
  `tagged_orders / orders_accepted >= 0.8`, `out_of_class_fills == 0`.

## M7 · Verification + submission prep
- `node cli/makefun.mjs check --kit . --repo <repo> --transcripts <bundle>`;
  `node cli/makefun.mjs bundle ...`; secret scan of repo + history;
  window snapshot; README/About checks.
- Gate: check passes, bundle written, no secret found.

## M8 · Submit (human approval)
- Draft the `submit` command (repo URL, commit, bundle, keypair) and show it.
- Submit only after explicit approval, then poll `status --submission <id>`.

## Operating rules
- Small size: 5–10% equity per position, gross ≤ 25–30%, no leverage/margin.
- Hard risk governor: daily loss stop, profit lock, flatten before the deadline.
- Every race order tagged; bind order is the only untagged order allowed.
- Never commit secrets. `CT_API_KEY` only from the local environment.
