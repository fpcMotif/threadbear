# Runner protocol: Boxes

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

### Box keys

A virtual-runner box ([virtual-runners.md](../virtual-runners.md), `convex/boxes.ts`) runs one thread on a **box key** (`tbb_` + 64 hex chars), scoped to one `runnerId` *and* one `threadId` (`ownThreadOnly`). Not a `runnerKeys` row; SHA-256 lives in `boxes.boxKeyHash`.

- **Boot exchange (`boxes:exchange`).** Provider injects a one-use boot token (`tbt_` + 64 hex, 10m TTL). `boxes:exchange({ bootToken, machineId?, boxKeyHash? })` returns `{ boxKey?, runnerId, threadId, claudeToken, tokenSetAt, threadKey, repo, save, login }` (`threadKey` = 32B base64 save-seal key; `repo` = credential-free `{ origin, subfolder, baseBranch }`). Sending `boxKeyHash` (SHA-256 hex of a local key) keeps `boxKey` off the wire. Read-only `peekBoot` unseals first (token stays unspent on `config`/`noCloudToken`), then `claimBoot` atomically consumes it, moves `boxMachine` to `awake` (`READY`), and replaces `boxKeyHash` (revoking old box immediately). Exact `(bootToken, machineId, boxKeyHash)` replay within 10m while live returns the same reply; mismatches return `auth`.
- **Machine binding and condemnation.** `machineId` (`[A-Za-z0-9_-]{1,64}`) binds `boxes.keyMachineId` (fallback via `runner.machineId` heartbeat). Attempts increment monotonically (`mintBootToken` -> `attempt`); stale attempts are ignored (`boxMachine.ts`). Multi-machine ambiguity uses trial resumes (30s+ heartbeat, 3m timeout -> `RemoteRunner.box.unsure`). Condemned machines (`boxCondemned`) fail exchange/adoption until deleted/unlisted.
- **Redaction and isolation.** `tbb_`, `tbt_`, and `threadKey`/`boxKey`/`sealed` redact; message `turn` matches `[A-Za-z0-9_-]{1,8}`, `at` is ISO time (`share:view` emits unscrubbed); box cannot reuse foreign share slugs; `viewer.ts` strips `bootTokenHash`, `boxKeyHash`, `sealedThreadKey`, `sealed`. Restricted to `BOX_CALLS` + `ownThreadOnly` (foreign commands hidden/refused, new threads via `fileRequest`, uploads die on key rotation). Keys revoke on loss, replacement, failure, archive, or delete (`destroying`/`gone`/`expired`/`failed` always refused) and survive paused sleep. Heartbeats set `box: { serviceId }`, renew lease, drop `rpcUrl`, and return `box: { state }`.

A box key may call:

<!-- box-calls -->
`heartbeat`, `bye`, `upsertThreads`, `removeThreads`, `threadsOf`,
`sharedThreads`, `appendMessages`, `messageHeads`, `appendBodies`,
`replyImages`, `addReplyImage`, `shareImages`, `addShareImage`,
`dropShareImages`, `addHeldPicture`, `iconUploadUrl`, `setThreadIndex`,
`pendingCommands`, `takeCommand`, `finishCommand`, `fileRequest`,
`runnerRequest`, `closeRequest`, `moves`, `move`, `moveInfo`, `moveReady`,
`moveFrozen`, `moveChunkUrl`, `movePacked`, `moveChunks`, `moveClaim`,
`moveDone`, `moveFailed`, `boxSaved`, `tokenRefused`, `boxCloudToken`
<!-- /box-calls -->

### Box mode

Single-thread runner mode (`runner/src/box-mode.ts`, `box-save.ts`) enabled by `THREADBEAR_BOX_BOOT` (exits 64 without `THREADBEAR_SYNC_URL`; `IS_SANDBOX=1`; `127.0.0.1` only).

- **Startup and secrets.** Strips `THREADBEAR_BOX_BOOT` before spawning, generates box key locally, calls `boxes:exchange` with `boxKeyHash` + `machineId` (retries transient/`config`/`noCloudToken`/`conflict` 2s -> 15s up to 10m; exits on `auth`). Writes 0600 `box.json` (no boot token), `convex-key`, `threadbear-token.json`; restarts under the same boot token reuse `box.json`.
- **Workspace and isolation.** Clones `origin` (https/ssh only) on `baseBranch` once into empty dir (`prepared`) and restores any save. Post-run startup failures stay **degraded** (heartbeating, no turns/creates/saves, thread note) so exit cannot wipe disk. Disables updates, keep-awake, Sentry, schedules, librarian, spare-week, and non-thread sync/prune; refuses foreign `create`s and schedules. Repo patches load in an isolated child (`patch-child.ts`, fd 3 JSON, 30s timeout, process-group kill), static actions/panels/hooks/worktree only.
- **A refused token.** Turn `auth` error calls `boxes:tokenRefused({ key, setAt: refusedSetAt })`, quarantining only this box's `boxTokenGrants` row (other boxes keep running), persists `waitingForToken`, and polls `boxes:boxCloudToken({ key })` every 30s. Owner `setCloudToken` releases recorded refusals; newer token updates `threadbear-token.json`/`box.json`, restarts CLI, and resumes. Boot replays obey issued grants and never hand out later tokens.
- **Superseded.** Any `kind: "auth"` stops CLIs and exits without `bye`.
- **Stopping `save` and restore.** Backend-only `save` writes `saveHold` in `box.json` (lifted only by post-outcome non-`save` command or `awake` heartbeat; heartbeats/save finish send `held: true`), interrupts turn (30s), kills non-baseline processes, gates `child_process` (`spawn-gate.ts`) to save git/packing, flushes pending writes, and packs thread dir (no `panels`), Claude transcript, and git bundle (`move-git.ts`/`move-pack.ts`, re-hashing HEAD + staged paths, excluding untracked `node_modules`; `<= 4,096` files, `<= 128 MB` unpacked, read-back verified). Seals **AES-256-GCM** under `threadKey`: `12B IV || ciphertext || 16B tag`, AAD `threadbear box save v1 <threadId>` (`<= 10 MB` via `sync:iconUploadUrl`), then commits `boxes:boxSaved({ key, storageId, bytes })` (10m idempotent retry). Restore downloads (`https`, no redirects, `<= 10 MB`), gunzips (`<= 128 MB`), checks `threadKey` + `threadId` AAD, restores thread/worktree/transcript, and runs worktree setup (`setUp`) before turns start.

## Sandboxed threads (taken out)

Removed Docker sandbox fails closed: `sandbox.folders` threads or `confined` records refuse to start (`threads.create` with `confined: true` refused; least access, no lab review) until `sandbox` is removed from `runner.json`. Move handovers emit/read `unconfine: false` as `byAgent`.
