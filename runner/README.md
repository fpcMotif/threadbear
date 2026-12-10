# Threadbear runner

Daemon owning every agent CLI process for Threadbear. Drives Claude Code (`@anthropic-ai/claude-agent-sdk`, pinned to `0.3.310`), Codex, and ACP agents; persists threads to disk; emits [`docs/protocol.md`](../docs/protocol.md) events over a loopback WebSocket JSON-RPC API (`127.0.0.1:8797/rpc`). Quitting or updating the desktop app never stops a turn.

Runs TypeScript directly on Node 24 (type stripping, no build step). Avoid `node:sqlite` — it truncates text at NUL bytes on Node 24.

For release deploys, restarts/handovers, and auto-updates, see [`docs/dev-tools.md`](../docs/dev-tools.md) and [`docs/protocol/updates.md`](../docs/protocol/updates.md).

## Run it

```sh
cd runner
npm ci
npm start                      # listens on 127.0.0.1:8797, path /rpc
scripts/dev-runner.sh          # foreground on a temp data dir + free port
```

As a macOS LaunchAgent (`com.mikerosoft.threadbear.runner`, runs a release snapshot rather than the checkout):

```sh
scripts/install-runner.sh --print       # show plist, change nothing
scripts/install-runner.sh               # install and start (refuses busy threads unless --force)
scripts/install-runner.sh --uninstall   # stop and remove plist
scripts/deploy-runner.sh                # ship HEAD of main to the live runner
```

- `--from-source` installs directly against the checkout for debugging (disables `deploy-runner.sh`).
- Sandbox installs take `--home DIR --label <custom.label>` (never the real label); port defaults to `0`, log goes to `<home>/runner.log`.
- Scripts select Node ≥ 24 via `scripts/find-node.sh` (`--node` / `THREADBEAR_NODE` -> `PATH` -> newest nvm -> Homebrew). Live logs go to `~/Library/Logs/threadbear-runner.log`.

## A dev runner

`scripts/dev-runner.sh [--home DIR] [--port N] [--keep] [--clone-real [FROM]]` runs the working tree on a temp data dir (refuses the real data dir; keep `--home` under `$TMPDIR`, never `/tmp`) and prints:

- `<home>/tb` — always use this wrapper (bare `tb` hits the live runner unless `THREADBEAR_HOME` is set).
- `desktop/scripts/dev-app.sh start --home <dir>` — points a debug desktop app at it.
- `kill <pid>` — stop it this way (never `pkill`) and wait for `The dev runner stopped.` before deploying or ending your turn (a running dev runner holds live-runner restarts).

A fresh dev data dir defaults new threads to `<home>/work`, an available Claude login (`TB_E2E_ACCOUNT` overrides), and `claude-haiku-5-5`. Use `--clone-real` for real-sized data (strips session IDs, sync, schedules, and worktrees so it cannot resume live CLIs).

## Configuration

`runner.json` in the data dir (full schema in `src/config.ts`):

```json
{
  "port": 8797,
  "defaults": { "cwd": "~/ThreadbearThreads", "accountId": "claude-main", "model": "claude-haiku-5-5" },
  "claudePath": "~/.local/bin/claude",
  "idleMinutes": 30,
  "maxLiveCLIs": 6,
  "followMain": true,
  "models": { "pool": "claude", "privateFolders": ["~/dev/client-work"] }
}
```

Key environment variables (mostly for tests and overrides):

| Variable | Effect |
|---|---|
| `THREADBEAR_HOME` / `THREADBEAR_DATA_DIR` | Data dir (default `~/Library/Application Support/Threadbear`). |
| `THREADBEAR_PORT` | Listen port (`0` picks a free port and writes it to `runner.json`). |
| `THREADBEAR_LOG` / `THREADBEAR_LOG_STDERR=1` / `THREADBEAR_DEBUG=1` | Log file path, echo to stderr, verbose CLI stderr logging. |
| `THREADBEAR_IDLE_MS` / `THREADBEAR_MAX_LIVE` | Idle CLI release delay (default 30 min) and live CLI cap (default 6). |
| `THREADBEAR_CLAUDE_PATH` | Claude binary (default `~/.local/bin/claude`). |
| `THREADBEAR_ACCOUNTS_DIR` / `THREADBEAR_CLAUDE_MAIN_DIR` / `THREADBEAR_CLAUDE_MAIN_JSON` | Login directories for tests. |
| `THREADBEAR_NODE` | Node binary used by scripts (set automatically in thread shells). |
| `THREADBEAR_FOLLOW_MAIN=0` / `THREADBEAR_SYNC=off` / `THREADBEAR_SENTRY=off` | Disable auto-updates, Convex sync, or Sentry. |
| `THREADBEAR_DEV_RUNNER=1` | Set by `dev-runner.sh`: exit `70` on uncaught errors instead of restarting (stripped from child CLIs). |
| `THREADBEAR_GOOD_AFTER_MS` / `THREADBEAR_START_TIMEOUT_MS` | Release health window (default 60 s) and startup watchdog (default 90 s). |
| `THREADBEAR_TEST_THROW` / `THREADBEAR_TEST_THROW_MS` | Test-only delayed exception/rejection (ignored in releases and real data dir). |
| `THREADBEAR_LAUNCHCTL` / `THREADBEAR_LAUNCH_AGENTS_DIR` | Deploy-test shims for `launchctl` and `~/Library/LaunchAgents`. |

## Data layout

```text
~/Library/Application Support/Threadbear/
  runner.json                   config & active port
  runner/                       launch.mjs, releases/<id>/, current -> releases/<id>, state.json
  restart.json                  pending idle/handover restart (restart.done.json until release marked good)
  secrets/runner-token          0600 RPC bearer token (0700 folder; proven via challenge, never sent raw)
  models/usage.ndjson           small-model usage stats (no text)
  inbox/                        staged images imported from the app
  run/runner.pid                single-runner lock (pid + start time)
  run/children.json             tracked CLI & tool process groups (with start times for safe orphan cleanup)
  run/resumes.json              post-restart resume rate limit (3/hour per thread)
  run/deferred-resumes.json     resumes waiting for threads draining on an older runner
  run/error-exits.json          uncaught-error restart loop guard (3 in 10 min)
  trash/<threadId>-<time>/      deleted threads (pruned after 30 days)
  threads/<threadId>/
    thread.json                 atomic summary + state (rebuilt from events.ndjson if corrupt)
    events.ndjson               append-only persisted events (line N = seq N; partial last line dropped on load)
    media/                      message & tool images
    blobs/                      full tool output > 64 KB
```

## CLI & tests

- `bin/tb --help` and `bin/tb <cmd> --help` document every command (unknown flags are refused; a thread's `tb` cannot approve its own cards or delete/interrupt/snooze/archive itself; `tb restart` refuses the live runner from inside a thread).
- Single unit test file locally: `node --test test/unit/<name>.test.ts` (never run full `npm test` on Mike's Mac — use `../check.sh` on a check host).
- E2E (`TB_E2E_ACCOUNT`, `TB_E2E_MODEL`, `TB_E2E_KEEP=1`): `npm run test:e2e`.
- Sanitise raw SDK fixture recordings (keep raw files in gitignored `.fixtures/`, delete when done):
  ```sh
  node scripts/sanitize-recording.ts .fixtures/rec.ndjson test/fixtures/name.ndjson /abs/folder/it/ran/in
  ```

## SDK quirks we hit (0.3.310, CLI 2.1.310)

- **`canUseTool` in bypass mode.** The SDK warns `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` ("canUseTool will not be invoked") when both are set, but `AskUserQuestion` still goes through `canUseTool`. The runner relies on that and hides the warning.
- **`canUseTool` can beat the tool call.** It is sometimes called before the assistant frame carrying that `tool_use` comes out of the message iterator. The adapter waits up to 2 s for the frame so events stay in the order `tool.call`, `edit.diff`, `approval.requested`.
- **One assistant frame per content block.** With partial messages on, the CLI sends a separate `assistant` message for each finished block, all with the same message id. The Nth frame for an id is stream index N, which is how item ids (`<messageId>:<index>`) line up with deltas.
- **Late deltas.** A complete frame can arrive before its last `content_block_delta`; deltas for a finished item are dropped.
- **Interrupt.** `query.interrupt()` returns `{ still_queued: [] }`. The turn ends with a `result` of subtype `error_during_execution`, `is_error: true`, `terminal_reason: "aborted_streaming"` (or `"aborted_tools"`), an `errors` list of `[ede_diagnostic] ...` lines, and no complete frame for the text that was cut off. The runner keeps the streamed text and reports `interrupted`, not `failed`. Before the CLI has started, `interrupt()` throws; the runner kills the CLI instead.
- **Cost is a running total.** `total_cost_usd` counts the whole native session and carries on across `resume`, so a turn's cost is the difference from the previous result.
- **Resume needs a transcript.** If a CLI dies before writing its first message, `resume` fails with "No conversation found". The runner starts a fresh session once and resends the message.
- **Inherited session variables.** Started from inside a Claude Code session (a terminal in T3, these tests), the CLI would see `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SESSION_ID` and friends and think it was nested. The adapter removes them.
- **Mode switching.** `setPermissionMode('bypassPermissions')` only works if the session started with `allowDangerouslySkipPermissions`, so every session sets it, which lets "Ask before edits" be turned off mid-thread.
- **Message origin.** User messages without `origin` count as unattributed and fail closed at the CLI's `isHuman()` checks; the adapter stamps `{ kind: "human" }`.
- **Resolved paths.** Tool results report real paths (`/private/tmp/...`, `/private/var/folders/...`) even when the thread's folder was given through a symlink, so titles try both forms when making paths relative.
- **Write diffs.** A Write that creates a file has an empty `structuredPatch`; the diff is rebuilt from the content. Edit results carry a usable `structuredPatch`.
- **Images from Read.** Reading an image returns a base64 `image` block in the `tool_result` content, which is saved to `media/`.
- **Cost of interrupted turns.** The `result` for an interrupted turn usually leaves `total_cost_usd` where it was, so those turns show a cost of 0.
- **stderr noise.** Every start prints "claude.ai MCP server blocked by enterprise policy" on these logins; it's left out of error messages.
- **Turns the CLI starts itself.** After a `run_in_background` shell or an async subagent (the Agent tool is async by default) finishes while nothing is running, the CLI sends `system/task_notification` (with a `summary`), then `system/init` and a whole turn ending in a `result`, with nothing sent to it. Mid-turn the notification is folded into the running turn instead. `background_tasks_changed` gives the full list of running tasks each time it changes. `session_state_changed` is not sent by default.
- **Message uuids and `command_lifecycle`.** A user message sent with a `uuid` gets `command_lifecycle` frames (`queued`, `started`, `completed`, with `command_uuid`; not in the SDK's types), and the turn's first assistant frame and stream event carry `user_message_uuid`. A message sent while the CLI runs its own turn is `queued` and only `started` after that turn's `result`. Turns the CLI starts itself have no lifecycle frames.
- **Subagent approvals.** `canUseTool` for a subagent's tool has `agentID` set, and its `tool_use` frame never reaches the runner (subagent frames have `parent_tool_use_id`). A background subagent can ask after the turn that started it has ended.
- **"Always allow" suggestions** can include `setMode: acceptEdits` and an `addRules` with destination `localSettings`, which writes `<cwd>/.claude/settings.local.json`.
- **No final newline.** `structuredPatch` hunks include `\ No newline at end of file` lines (not counted in the line totals).
- **Big Bash output** comes back as a `<persisted-output>` preview, with `tool_use_result.persistedOutputPath` naming the file holding all of it.
- **Re-sent command output.** After `/compact`, the CLI re-sends the assistant frames of earlier local commands (`/cost`) it kept, with new message ids and `local_command_source`; they're skipped.
