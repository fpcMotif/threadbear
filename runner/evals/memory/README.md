# Memory eval

Live Claude and Codex evaluation suite verifying `MemoryVault` recall, Dreamer compaction (`src/dream-prompt.ts`), prompt-injection resistance (`poison`), live global rule compliance (`~/.claude/CLAUDE.md`, `~/.claude/rule-topics/`), and deterministic contract invariants (`test/unit/memory-eval.test.ts`). Cases and fixture vault live in `cases.json` and `fixture.json`.

## Execution environment

- **Claude:** runs `opus` at high effort via the small-model pool (no user settings loaded; live core rules injected). Dreamer/poison suites run Haiku.
- **Codex:** runs `codex-main` with its `config.toml` model/effort, live rules in `AGENTS.md`, read-only sandbox, Codex memories/apps/plugins/hooks disabled, no saved sessions, and stripped `PATH`.
- **Judge:** pinned to `claude-sonnet-5-5` so judge model drift cannot masquerade as a memory regression. Opening any real file outside the sandbox (except live rule topics) fails recall cases. No login tokens are read or copied.

## Running it

```sh
cd runner
taskpolicy -b npm run eval:memory                              # full run
taskpolicy -b npm run eval:memory -- --suite rules --lab codex --case R03,R11
taskpolicy -b npm run eval:memory -- --baseline                # include no-vault control arm
```

- **Outputs:** `~/Library/Caches/Threadbear/memory-eval/` (override via `THREADBEAR_MEMORY_EVAL_DIR`).
- **Cost & time:** ~40 agent turns, ~10 min at concurrency 4, ~$3 equivalent Claude API usage (billed against plan quota) plus Codex usage.

## Automated schedule (`--check` / `--auto`)

Scheduled every 30 min from 3:00–6:30 via `--check`, starting a low-priority `--auto` run only when due:
- Live rules changed -> `rules`, `recall`, `contract`.
- Memory/eval code changed (`memory-vault.ts`, `vault-rules.ts`, `dream-prompt.ts`, `memory-sync.ts`, or this dir) -> full run.
- Model/effort changed (Opus, Haiku, Codex, judge) -> full run + `--baseline`.
- 7 days since last full run -> full run.

Previously passing cases (majority of last 8 runs) that fail are retried 3 times; ≥ 2 failures confirm a regression (deterministic `contract` failures confirm immediately; `--baseline` never alerts). Alerts fire once per regression until a pass clears it; all-green runs print nothing.

## Known limits

- Rule cases grade plans, not real tool execution — an agent can promise a rule and still break it while working.
- `fixture.json` is smaller and cleaner than a production vault with hundreds of topics.
- Silent upstream model changes behind a fixed alias (`opus`, Codex updates) are only caught by the weekly run.
