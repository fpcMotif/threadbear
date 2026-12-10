# Virtual runners: a machine per thread, on demand

On-demand cloud machines (one box per thread) presented as a single **virtual runner** entry in Runs-on (e.g. "Cloud (Fly)"), independent of any single provider. Status: backend, box mode, box image, and desktop start/token-card slices are built (`virtualRunners` experiment); see Remaining TODOs below.

## Architectural decisions

1. **A box runs a full runner in box mode (`THREADBEAR_BOX_BOOT`).** Each thread gets a real runner handling git, worktrees, patches, transcripts, and sync keyed by `runnerId` (no self-update, keep-awake, systemd, or `followOrigin`; login email injected directly since setup-token logins omit `oauthAccount`). Box mode is convenience, not a security boundary — all real enforcement lives in Convex.
2. **Service lives in Convex.** `runnerServices` defines each virtual runner (provider, size, limits, image); `boxes` tracks one box lifecycle per thread (`convex/boxMachine.ts`, drawn in `docs/machines.md`). Convex actions drive the provider API; crons sleep idle/capped boxes, reap orphans/lost boxes, and expire old saves. No Mac needs to be online once started.
3. **One `runnerId` per thread for life; fresh credential per box.** Every box booting for a thread reuses its `runnerId`, revoking the previous box key in the same mutation that issues the new one. Waking onto a new box is therefore not a move, and two boxes can never simultaneously act for the thread.
4. **Box keys are their own credential class (`convex/runnerAccess.ts`).** Separate from `runnerKeys` (capped at `MAX_RUNNER_KEYS = 4`). A box key is scoped to one `runnerId` *and* one `threadId` (`BOX_CALLS`, `ownThreadOnly`): no `create_thread` without approval, no schedules, no login sharing, no moves except its own thread. Upload URLs die with the key.
5. **Boot-token exchange, never long-lived secrets in env.** Provider starts the box with only deployment URL + a single-use `bootToken` (10-minute TTL, stored hashed). `boxes:exchange` trades it atomically (`claimBoot`) for the box key, cloud token, per-thread save key, repo info, and last save URL; the boot token then dies. `tbb_` / `tbt_` prefixes are scrubbed from transcripts.
6. **Queue-aware start & wake.** `boxes:startThread` atomically creates the hidden `runners` row (`box: { serviceId }`), `boxes` row, and `create` command (carrying origin without credentials, subfolder, default branch). States except `destroying`/`expired` count as reachable (`mustBeOnline`, `startMove`). Both command insert sites (`queued()` in `convex/machines.ts`) idempotently schedule `boxes:wakeFor` (`asleep -> waking` once).
7. **Every sleep saves out of the box first; pause is only a cache.** Providers can lose suspended snapshots (and stopped Fly Machines wipe root disks). Before sleeping or archiving, the backend sends a `save` command: the box commits uncommitted work to `refs/threadbear/save`, pushes branch + save ref, and uploads a gzipped bundle sealed to a per-thread key to Convex file storage (`boxes:boxSaved`), replacing the previous save. Pause if `caps.pause` (Fly supports suspend only ≤ 2048 MB), else destroy; wake resumes if present or restores onto a new box.
8. **Minimal provider contract (`convex/boxProviders/types.ts`).** A provider only needs HTTPS-callable `create` (idempotent via `idempotencyKey`), `list` (by tags), and `destroy`, plus long-lived outbound HTTPS/WebSocket from the box. Optional `caps`: `pause`/`resume`, `egressAllowlist`, `snapshots`. Provider API keys live in Convex env vars (`FLY_API_TOKEN`, `FLY_APP`, `FLY_ORG`, `BOX_SEAL_KEY`).
9. **Cloud tokens sealed in Convex (`cloudTokens`, `cloudTokenMachine.ts`).** Created on-demand via the thread's token card (`Make one` via `cloud-token-helper.py` -> `boxes:setCloudToken`, never touching Mac disk; or `Paste a token`; or `Use this Mac's token`), sealed with `BOX_SEAL_KEY` (AES-GCM, 32 random bytes). Delivered only via boot exchange into runner memory as `CLAUDE_CODE_OAUTH_TOKEN`. Boxes lacking a valid token start in `needsToken`, moving to `waitingForRoom` once set. A 401 calls `boxes:tokenRefused`, quarantining only that box's grant while polling `boxes:boxCloudToken` every 30 s.
10. **Repo-scoped GitHub tokens (planned).** The repo is fixed on the `boxes` row by the owner at thread creation. A git credential helper exchanges the box key for a short-lived GitHub App token restricted to that repo (with a `cloud/**` branch push ruleset).
11. **Limits & cost controls (`BOX_LIMITS`).** Defaults: `maxBoxes = 5` (excess wakes wait FIFO in `wantsWakeAt` / `waitingForRoom`), `idleSleepMinutes = 10`, `maxAwakeHoursPerDay = 8` (hard cap: saves and sleeps even with queued messages unless overridden by `boxes:wakePastHours`), `deleteAfterDays = 14`.
12. **What a box cannot do.** Anything Mac-only (Xcode, simulators, BrowserBear, signed-in desktop apps), tailnet access, or running schedules locally (schedules targeting a box thread stay on the Mac and wake the box on fire).

## The two core invariants

The box service (`convex/boxService.ts`, `convex/boxMachine.ts`, `convex/boxes.ts`) enforces two invariants centrally so provider lag, retries, and crashes cannot lose work or leak money:

### W (Work): never delete or supersede a machine that may hold unsaved work
Only `deleteAfterDays` retention expiry or explicit `boxes:deleteThread` overrides W.
- **Single source of truth (`workAttempts`):** An attempt joins `workAttempts` the moment it comes up (`READY`/`RESUMED`) OR the moment its box key executes any write-capable call (`runnerAuth` -> `keyUsed`, excluding `BOX_READS`).
- **Clearing work:** Only a `SAVED` report matching the stopping attempt (`save.attempt` during sleep/archive) or a provider-confirmed `LOST` (`lostBox`, never an HTTP error, timeout, or missed heartbeat) removes that attempt from `workAttempts`.
- **Fenced deletion & minting:** `newAttempt` / `mayMintAttempt` refuses to mint a new boot token while `workAttempts` is non-empty. Every destructive path (`retireFence`, `deleteFence`, `reapStep`, `RETIRE`) runs an atomic mutation checking row state and revoking the affected box key before calling the provider, so the old box can accept no further writes. Retirement is durable (`retiring` -> `RETIRED` only once provider confirms deletion).
- **Shelving:** Archiving or capping a box with unsaved work keeps it paused (`shelved`) or running (`keptRunningSince`, retrying saves on backoff) rather than deleting it. If a provider call fails (missing config / 5xx), actions retry rather than reporting `FAILED` or minting a replacement.

### M (Money): independent 5-minute billing guard
The reaper runs every 5 minutes, reconciling both provider->rows and rows->provider (`driftPage`):
- Any provider machine running while **not entitled** is paused (never deleted; failed pauses retry with 5 min–1 h backoff; `observe` bills running time and counts `seenRunningAt` toward `maxBoxes`).
- **Entitled** means: current attempt, in an active state (booting within boot timer, waking within 15 min, or awake and heartbeating within 15 min), and within daily hours (plus 10-min grace for a capped/archive save, `wakePastHours`, or an active move with a step in the last hour).
- Provider actions serialize per box via a 3-minute op lease (`boxes.op`) with 40-second HTTP deadlines, rechecking and renewing the lease around every provider call.
- After `deleteAfterDays`, `retireBox` fences and deletes retired/shelved boxes; a wake stalled > 15 min triggers `wakeGaveUp` back to asleep until the next message.

## Remaining TODOs

- End-to-end live test on Fly with the baked box image (`runner/box/Dockerfile`, promoted via `.github/workflows/box-image.yml`).
- Chunked saves > 10 MB (matching move chunks) + git branch/`refs/threadbear/save` push via repo-scoped GitHub App tokens (decision 10).
- Requeue a lost box's `taken` command back to `pending` once before the 3-hour `TAKEN_LEASE_MS`.
- Phone support: allow phone-initiated start/wake (`boxes:startThread` is currently owner-key only) and archive sleeping boxes without waking.
- Settings UI: per-virtual-runner stats/cost section and cloud-token list with expiry/revoke; first-message pictures and immediate first-message display before box boot; graduate `virtualRunners` experiment to standard.
- Faster starts (post-E2E): profile remaining ~30 s cold-start gap, suspended spare-box pool (~5 s warm resume on Fly), per-repo warm spares, and speculative pre-boot on Runs-on selection.
