# Runner protocol: Connection, auth and requests

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Auth

The runner token lives in `<data-dir>/secrets/runner-token` (`~/Library/Application Support/Threadbear/secrets/runner-token` on macOS) and never travels on the wire. Mutual HMAC-SHA256 proves both sides hold the token so a rogue process squatting on `127.0.0.1:8797` learns nothing:

1. Client connects with no `Authorization` header. Runner sends `{"jsonrpc":"2.0","method":"auth.challenge","params":{"version":1,"nonce":"<64 hex>","port":8797}}` (32 random bytes + listening port).
2. Client chooses 32 random bytes and sends `{"jsonrpc":"2.0","id":1,"method":"auth.prove","params":{"nonce":"<client 64 hex>","proof":"<64 hex>"}}`, where `proof` is lowercase hex HMAC-SHA256(token UTF-8) over:
   `"threadbear-rpc-auth-v1 client\n" + runnerNonce + "\n" + clientNonce + "\n" + server + " " + port`
   `server` is `primary` (main RPC listener) or `drain` (draining handover listener). `port` is the dialed port on loopback, or the challenge's `port` behind a proxy.
3. Runner replies `{"result":{"proof":"<64 hex>"}}` using `"threadbear-rpc-auth-v1 runner\n..."` with its own `server` and listening `port`. Client verifies in constant time before trusting any message and closes if missing or wrong.

Clients never send the raw token or a bearer header even if the server omits `auth.challenge`. Binding `server` and `port` prevents a rogue loopback listener from forwarding challenges to a real runner on another port or draining server.

**Before the challenge (old clients).** The primary server still accepts legacy `Authorization: Bearer <token>` and `auth({ token })` for pre-challenge local clients. Draining servers strictly require mutual challenge-response; pre-challenge releases cannot serve as handover peers. Live drain process attribution uses signed `drain.processes` snapshots keyed by a separate random `secrets/process-registry-key` (never derived from the RPC token), refreshed off the RPC lookup path on a 5-second monotonic lease (capped at Ask on expiry or unsigned legacy peer).

**A thread's own key.** Each thread's CLI receives `THREADBEAR_THREAD_KEY` (never the runner token): lowercase hex HMAC-SHA256(token UTF-8) over `"threadbear-thread-key-v1\n" + threadId`. `tb` inside a thread authenticates with this key and passes `threadId` in `auth.prove` (falling back to the runner token only when pointed at another runner's data dir or when no key is set).

- **Access ceiling (`runner/src/rpc-gate.ts`):** Every request on a thread-key connection is checked against the thread's live permission mode. Outside-held threads get `GATED_READS` only (`outside.md`, "Outside content"). Full-access threads are unrestricted. Limited threads get reads and writes at or below their own ceiling (draining or unknown remote targets count as Full; `unconfine` is forced false; unknown methods/update fields are rejected). Violations fail with `-32060` naming the MCP tool to use instead.
- **TOCTOU & handover guards:** `threads.create` and `schedules.create` stamp `creatorMode` at the gate and re-verify before creation so a concurrent mode downgrade fails with `-32060`. Mutations carry `controlCeiling` across handovers (requiring `threadMutationGuard: 1` from verified draining peers) and re-check live access at execution. Escalation cards (and cross-runner move cards from limited threads, which cover Full access) cannot be replaced by saved whole-tool allow rules; internal interrupt/leave-project cards also bypass Auto's model reviewer.
- **Owner-only operations:** Answering cards (`approvals.respond`, `plans.approve`, `secrets.answer`), pressing buttons, running actions, trusting patches, editing standing instructions, deleting threads, restarting/reinstalling, spending resets, managing artifacts/settings/devices/shared logins require the owner (app or Full-access thread). `auth.whoami` returns `{}` for owner or `{ threadId, mode, limited }`.
- **Claude OS sandbox:** Claude Ask/Auto sessions on macOS/Linux require the CLI OS sandbox (`failIfUnavailable`, no unsandboxed escape, secrets and runner data dirs denied; if bubblewrap/socat are unavailable on Linux, restricted shell calls are refused; Windows uses command-text guards until native sandboxing works). Mode switches serialize sandbox and mode acknowledgements and fail closed until settled.

**Who's really calling.** Because a same-user process under a CLI could wipe its environment and read `secrets/runner-token`, the runner also attributes the socket holder via OS process inspection (`runner/src/peer.ts`, `runner/src/win32-helper.ps1`):

- **Strict downgrade & fail-closed:** Process lookup can only *lower* authority, never raise it. An owner token used from under a thread's CLI is downgraded to that thread. A thread key whose socket holder is under a *different* thread, split across two threads, or belongs to *another* runner's thread (detected via ancestor/group/session environments or Windows Job Objects, except a dev runner explicitly started by that thread) closes with `4403`. Any lookup failure, timeout (> 6 s), vanished process, or unplaceable holder closes with `4503` before any request runs or broadcast is delivered.
- **`tb runner` disk-key check:** Before reading runner keys on disk, `tb runner` verifies its own process ancestry and asks the runner on `runner.json`'s port (never `THREADBEAR_URL`/`THREADBEAR_PORT`) to confirm it is not a limited thread; when ancestry cannot be established, it requires the default data dir (from the OS user database, non-symlinked `secrets/`) and explicit runner confirmation.
- **Threat boundary:** A process that deliberately detaches into a new session / outside its Job Object as the same OS user crosses the same-user boundary documented in `SECURITY.md` (mitigated in depth by denying `secrets/` to Claude's file/shell tools outside Full access).

**No browsers.** WebSocket upgrades carrying an `Origin` header are rejected with HTTP 403 before auth so web pages cannot probe or exhaust loopback slots.

**Limits before auth.** Unauthenticated connections allow frames ≤ 64 KiB (else close `1009`), 3 seconds to authenticate, and close with `4401` on invalid auth (wrong `Authorization` headers get HTTP 401 before upgrade). At most 16 concurrent pre-auth/owner-lookup connections are allowed (overflow gets HTTP 503). Post-lookup frames allow up to 64 MiB; frames arriving while lookup runs stay capped at 64 KiB (≤ 256 frames / 1 MiB queued, else `4408`). Thread-key lookups have a separate pool (4/thread, 16 total; overflow closes `4429`) so threads cannot starve the app.

## Requests (app to runner)

The full surface of **187 JSON-RPC request methods**, their access classes (`pre-auth`, `owner-only`, `gated-read`, `gated-write`, `drain-only`), and multi-surface parity are defined in `runner/src/rpc.ts`, `runner/src/rpc-gate.ts`, `runner/src/main.ts`, and `runner/src/parity.ts`, and exhaustively verified by `runner/test/unit/rpc-registry.test.ts` (parameter/result types in `runner/src/protocol.ts`). Key cross-cutting request contracts:

- **`hello`:** Negotiates `protocol: 1`, `runnerVersion`, `accounts`, `providers` (`ProviderInfo[]`), `pools`, `defaults` (`cwd`, `accountId`, `poolId?`, `models`, `efforts`, `permissionMode`), `clis`, `updates`, and `experiments`. `client` is `threadbear-desktop` (or `threadbear-drain` for draining links); `browserPanel: true` advertises an embedded browser panel.
- **`threads.send` routing & steering:** Passing `runnerId` (`null` for local) causes the primary to refuse with `-32031` if the thread resides elsewhere or is mid-move. `notOwner` (stamped by thread-key gate) prevents lifting outside holds, reviving inbox guesses, or declining cards. `origin: "runner"` (with `wakeReason`) and `answers` are owner-only (`-32602` or stripped for thread keys). Messages to a live running turn steer straight into that turn unless a login/provider switch, compaction, stop, or existing queue requires queueing; messages queued solely during cold compaction join the running turn with `sentAs` set to their queued `turnId`.
- **`threads.interrupt` input preservation:** Stop ends the turn. Inputs the CLI never started (by receipt, or fallback when zero tokens/output occurred) are durably saved with pictures and prepended to the next ordinary user message (`/clear` discards them; moves drop automatic replay).
- **`threads.update` carry-on & handoffs:** Moving a limit-stopped idle thread to another login/pool carries on automatically unless `carryOnAtReset: false` or `byAgent: true`. Folder or same-provider Claude login moves copy/resume the native session when possible; cross-provider moves reset `model`/`effort` and Always-allow rules and start fresh with a 16 KB handoff summary. User-set titles cannot be overwritten by `titleBy: "agent"` (`-32602`). `snoozedUntil` accepts an ISO timestamp, `"restart"`, or `"release"`.
- **`threads.land`:** Allows a limited thread to request landing its exact worktree `commit` outside any sandbox. Refuses `.threadbear/` patch edits or untrusted repos, requires a Mac-only non-reviewable approval card (`noReview: true`), re-verifies `HEAD === commit`, `main === base`, and clean tree before and after approval, and executes `tb land` in a fresh fsck-verified standalone clone.
- **`media.import`:** Copies images into `inbox/` (converting HEIC→JPEG, TIFF/BMP→PNG). Thread-key callers below Full access are metered (1 concurrent/thread, 2 global; ≤ 25 MB/file; 50 files or 200 MB/day per thread; 200 files or 1 GB global), validated by magic bytes, and `threads.send`/`create` only accept images imported by that thread (max 10/call, local threads only).
- **`artifacts.*`:** `artifacts.manage`, `artifacts.watchData`, `artifacts.accessRequests`, `artifacts.resolveAccessRequest`, and `artifacts.data` are owner-only (refused to agents); local paths are SHA-256 hashed before reaching Convex and never sent raw.
- **`runner.profile`:** Runs V8's in-process CPU profiler (`node:inspector`, 1–120 s, default 10 s, one at a time) writing `.cpuprofile` to `<home>/profiles/` (keeps newest 10) and returning `self`/`own`/`total` hotspot summaries. The runner also logs `event loop stalled` / `event loop busy` whenever the main thread stalls ≥ 1 s.
- **Error codes:** `-32700` parse error, `-32600` invalid request, `-32601` method not found, `-32602` invalid params, `-32000` general error, `-32004` thread not found, `-32005` schedule not found, `-32006` sub-agent not found/over limit, `-32007` project not found, `-32010` account not found, `-32020` busy/concurrent conflict, `-32030` draining runner no longer holds thread, `-32031` wrong runner / thread moving, `-32040` Convex CLI not signed in, `-32041` Convex login cannot reach deployment, `-32050` edit would stop background work, `-32060` insufficient thread access.

### Warm start

When a new-thread composer opens or its settings change, the app may call `threads.warm` with prospective `threads.create` settings (or `{ cancel: true }`). For eligible Claude threads (existing folder, no worktree/project), the runner pre-boots one CLI per connection and returns `warmId`. Passing `warmId` to `threads.create` adopts the warm CLI if every setting (folder, login, model, effort, mode, instructions) still matches, otherwise discards it and boots normally. Warm CLIs stop on replacement, `{ cancel: true }`, disconnect, handover/shutdown, or 10 minutes idle, and are refused to thread-key connections.

### Models and effort across providers

`threads.create` and `threads.update` tolerate mismatched `model` or `effort` values rather than returning `-32602` (except invalid non-`EffortLevel` strings, which still error), so older clients recover cleanly:

- Unsupported models fall back to the account/provider default with a `system.note`.
- Unsupported efforts (including `ultra` on `effort: "claude"` providers, or any effort on `effort: "none"` providers like Cursor) are dropped with a note; per-model `effortLevels` narrow valid levels when present.
- Unresolved ACP logins in scope for a new thread wait up to 25 s for model discovery, failing with `-32020` (no thread created) if lists remain unavailable.
- **Continue with Codex Sol:** A user-initiated desktop action offered after a Claude safeguards refusal when an eligible Codex login exposes a `gpt-*-sol` model; awaits `threads.update` (pinning the login/model) then `threads.send`, never switching automatically.

## Notifications (runner to app)

Server-to-client notifications are declared in the `Notification` union in `runner/src/runner.ts` and verified by `runner/test/unit/rpc-registry.test.ts` (28 notifications plus pre-auth `auth.challenge`). Delivery rules:

- **State snapshots (`*.updated`, `thread.deleted`, `runner.updates`):** Broadcast to all authenticated clients after lookup completes; level-triggered (latest payload replaces prior state). `accounts.updated` sends the first change immediately, then throttles to at most once per 5 s ending on the latest state. `settings.updated` throttles spend-only updates to at most once per minute.
- **Subscribed stream (`thread.event`):** Delivered only to connections subscribed via `threads.subscribe`.
- **Owner-only notifications:** `artifacts.dataChanged` (throttled ≤ 1/s per page, carries `{ path }` only), `artifacts.accessRequests`, and `artifacts.visibilityChanged` go only to owner connections, never thread-key connections.
- **`runner.notice`:** `{ level: "info" | "warning" | "error", message }`; startup notices are replayed right after the `hello` response.
