# Runner protocol: Runner keys and virtual runners

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Runner keys

`convex/runnerAccess.ts` gates every runner-facing function (`sync.ts`, `relay.ts`, `moves.ts`, `boxes.ts`, `boxService.ts`) via `runnerAuth`/`actionAuth`; unsorted functions are owner-only. Keys compare constant-time (`sameKey`).

- **Owner key.** Deployment `RUNNER_KEY` (+ `RUNNER_KEY_NEXT` during rotation), main Mac only, uncapped. `tb runner rotate-owner` sets `RUNNER_KEY_NEXT` and writes `secrets/convex-key`; after restart, `--finish` promotes it to `RUNNER_KEY` (requiring key match), verifies deploy keys via `CONVEX_TEAM_TOKEN` unless `--keys-checked`, drops `RUNNER_KEY_NEXT`, and runs `tb runner audit`. Both refuse if another runner active in 30d lacks a runner key unless `--lock-out <id,...>`. Owner heartbeats return `ownerKeyRotating`, `pushFailing` (`convex/pushHealth.ts`), and `pushOff` (`PUSH_RELAY=off` without Apple key; [self-hosting.md](../self-hosting.md)), exposed on `runner.status.sync` with `sync.site`.
- **Runner keys & provisioning.** `tbr_` + 64 hex chars, scoped to one `runnerId` (`/^[A-Za-z0-9_-]{1,64}$/`, untrimmed, never `"any"`); only SHA-256 stored (`runnerKeys`). Max 4 live keys; re-issuing revokes prior. `tb runner add <name> --ssh <host>` validates `runnerId` on main Mac (refusing own ID, foreign deployments, or existing ID without `--id --replace`), calls `sync:addRunnerKey`, and atomically writes `secrets/convex-key` (0600) via ssh stdin (forwarding off); never printed, revoked on failure. Joining Macs hold no deploy/panel keys (`secrets/convex-panels/`) or CLI login (`setup --existing`/`deploy-backend.mjs` skip deploys on runner keys; `tb runner check` flags leftovers).
- **Refusals & owner fencing.** Unknown/revoked key -> `ConvexError { kind: "auth", message: "bad runner key" }` (`sync.state: "error"`, `keyRejected: true`, 60s retry, idle restart once `secrets/convex-key` changes; same on `forbidden` heartbeat). Unauthorized call/row -> `ConvexError { kind: "forbidden", message }` ("This runner's key can't ..."), leaking no foreign existence (reads empty, writes drop); runners disable forbidden features quietly. Once a `runnerId` has a live runner key, owner cannot act as it (`actAs`, `ownerFenced`); owner may still queue commands, put/run schedules, take over threads (clearing/tombstoning old rows; `threadClears` blocks writes until `dropThreadRows` finishes, 30s retry), or revoke/purge (`tb runner revoke <id> --purge`, `tb runner audit --drop <n> --snapshot <hex>`).
- **Ownership & validation.**
  - *Thread IDs & files:* Runner keys write own rows and claim IDs free of foreign `threadTombstones`, `threadIndex`, or leftovers (`prune`/`removeThreads` delete + tombstone). Uploads use key-bound one-use `/runner/upload` tickets (`storageOwners`, dies with key); `/runner/upload`, `/phone/upload`, `/relay/upload` (`convex/uploads.ts`) claim tickets before reading bytes and cap size strictly. Runner keys attach/delete own uploads only (1 row/file); referenced files (`commandFiles`/pictures/icons) cannot delete.
  - *Share links & schedules:* Slugs (`<= 64` `[A-Za-z0-9_-]`) are permanently single-thread; deleted/rotated slugs tombstone (max 50/thread). Runner/box keys cannot claim used/retired slugs; `/s/<slug>` hides retired/duplicate slugs. Schedule IDs are UUIDs and cannot claim foreign or 24h-deleted IDs (`scheduleGone`).
  - *Logins, names & bounds:* Runner-key `accounts` clamp `readAt <= now`, reset horizons + 1h skew, room `0..100`, sharing to nobody. `sync:sharedUsage` gives runner keys only owner readings (no impossible times) for `setRunnerLogins` (`tb runner logins`) grants, without `runnerId`; `sync:pools` omits foreign runner-ID members. Names fold to printable ASCII (`<= 40` chars; `nameSkeleton` appends `runnerId` on lookalikes). Owner heartbeats set `byOwner`; `phone:create` prefers online `byOwner` (or `"any"`, owner-only) unless `phone:setRunnerOrder` overrides. `heartbeat` checks `isIsoTime(startedAt)` and `threadCount` (`0..1,000,000`); `setRunnerStats` checks finite `STATS_MOST`; `webLinksOnly` keeps only `http(s)` row links and `http(s)`/`thread:`/`review:` ask links; `holdThreadTimes`/`holdReviewNumbers` clamp times/counts. Removals accept `<= 100` distinct IDs; `setThreadIndex` accepts `<= 100` rows, `100` removals, `20,000` keep IDs (oversized fails before DB reads).
- **Caps.** UTF-8 `docBytes` budgets bound 4 live runner keys to ~300 MB DB and 600 MB files (owner uncapped):
  - *Threads/messages:* 3,000 threads/key at 8 KB (inbox/hibernating 300 each, excess -> `overflow`/`wantView`; `lastActivityAt <= now`); messages 12 KB/row, 48 MB/key (evicts oldest; `skipped` retried); tool bodies 32 MB/key. Waiting questions keep text/header/labels, trimming descriptions only.
  - *Sidebar/paging/tables:* `threadIndex` 800/key at 3 KB (evicts tombstones -> archived -> live; owner reads `<= 2,000`/runner). `threadsOf`, `messageHeads`, `sharedThreads`, `prune` use `cursor` (`<= 2 MB`/page; `prune` `<= 25` drops, `<= 1,000` deletes/call). Tasks 4,000/key, 4 MB total, 24 KB/task (`full`); projects 50 at 32 KB (icons 1 KB); schedules 100 at 16 KB (text 12 KB); accounts 20 at 8 KB; pushes 10/min; command `note` 500 B (owner 4,000 B).
  - *Pictures/uploads/pruning:* Allowed types only (PNG/JPEG/GIF/WebP/MP4/QuickTime; reply + `text/html`; seq-0 review + MP3/M4A/AAC/WAV), seq `0..2^49`, index `0..100`, path/src `<= 2 KB`; reads `<= 300`/kind, `<= 8 MB`. Uploads: 10 MB/file, 300 URLs & 200 MB/hr (429 retries 10m), 150 MB stored (64 KB min -> `<= 2,400` files). Crons: `pruneOld` (1,000 rows/run, thread tombstones 30d, share kept), `pruneFiles` (held/unattached 1d, abandoned commands 14d; `<= 200` rows / 6 MB).

`convex/runnerAccess.ts` (`ACCESS`):

| Function | Who | Note |
|---|---|---|
| `heartbeat` | its own | |
| `bye` | its own | |
| `setPresence` | its own | |
| `upsertThreads` | its own | Claimable IDs |
| `removeThreads` | its own | `runnerId` scope |
| `prune` | its own | Paged |
| `sharedThreads` | its own | Paged |
| `threadsOf` | its own | Paged |
| `appendMessages` | its own | Seq `0..2^49` |
| `messageHeads` | its own | Paged |
| `replyImages` | its own | |
| `addReplyImage` | its own | Own upload |
| `shareImages` | its own | |
| `addShareImage` | its own | Own upload |
| `dropShareImages` | its own | |
| `setProjects` | its own | |
| `upsertProjects` | its own | |
| `projectIcons` | its own | |
| `setProjectIcon` | its own | Own upload |
| `iconUploadUrl` | any runner | `/runner/upload` |
| `setAccounts` | its own | |
| `upsertAccounts` | its own | |
| `sharedUsage` | its own | Granted owner |
| `setRunnerLogins` | owner only | |
| `runnerLogins` | owner only | |
| `pools` | any runner | |
| `savePools` | owner only | |
| `adoptPools` | owner only | |
| `putMemory` | owner only | |
| `memorySince` | any runner | |
| `offerMemory` | its own | |
| `memoryOffers` | owner only | |
| `takeMemoryOffers` | owner only | |
| `setSchedules` | owner only | Legacy |
| `schedules` | its own | |
| `schedulesSince` | its own | |
| `saveSchedule` | its own | UUID |
| `deleteSchedule` | its own | |
| `adoptSchedules` | its own | |
| `claimSchedule` | its own | |
| `releaseSchedule` | its own | |
| `scheduleRan` | its own | |
| `runnerWatch` | any runner | |
| `setRunnerStats` | its own | Bounded |
| `watchRunnersFromMac` | owner only | |
| `runnerStatsList` | owner only | |
| `requestScheduleRun` | its own | |
| `runnersList` | owner only | |
| `pendingCommands` | its own | No `"any"` |
| `takeCommand` | its own | |
| `finishCommand` | its own | |
| `setThreadIndex` | its own | |
| `otherRunnersList` | owner only | |
| `runnerOrder` | owner only | |
| `setRunnerOrder` | owner only | |
| `starredModels` | any runner | |
| `setStarredModels` | owner only | |
| `userPrefs` | any runner | |
| `setUserPrefs` | owner only | |
| `projectTasks` | its own | |
| `putProjectTasks` | its own | Capped |
| `otherRunnersThreads` | owner only | |
| `threadIndexSince` | owner only | |
| `issueToken` | owner only | No phone/browser |
| `manageArtifact` | owner only | |
| `artifactData` | owner only | |
| `artifactDataWatch` | owner only | |
| `artifactAccessRequests` | owner only | |
| `artifactVisibilityOf` | owner only | |
| `resolveArtifactAccessRequest` | owner only | |
| `issuePairingCode` | owner only | 10m one-use |
| `listTokens` | owner only | |
| `revokeToken` | owner only | |
| `addRunnerKey` | owner only | Max 4 |
| `listRunnerKeys` | owner only | |
| `revokeRunnerKey` | owner only | |
| `audit` | owner only | |
| `scrubStoredBatch` | owner only | |
| `auditRemove` | owner only | Snapshot |
| `purgeRunner` | owner only | Revoked |
| `remoteTail` | owner only | |
| `remoteMessages` | owner only | |
| `remoteThread` | owner only | |
| `queueCommand` | owner only | |
| `commandState` | owner only | |
| `pictureUploadUrl` | owner only | `/relay/upload` |
| `discardPictures` | owner only | |
| `remoteAccounts` | owner only | |
| `remotePools` | owner only | |
| `remoteBody` | owner only | |
| `picturesAtSeqs` | owner only | `<= 50` seqs |
| `fileRequest` | its own | Immutable |
| `runnerRequest` | its own | |
| `decideRequest` | owner only | |
| `closeRequest` | its own | |
| `appendBodies` | its own | 32 MB cap |
| `addHeldPicture` | its own | Active cmd |
| `startMove` | owner only | |
| `cancelMove` | owner only | |
| `moves` | its own | |
| `move` | its own | |
| `moveInfo` | its own | |
| `moveReady` | its own | |
| `moveFrozen` | its own | |
| `moveChunkUrl` | its own | `<= 24` |
| `movePacked` | its own | `<= 12` |
| `moveChunks` | its own | |
| `moveClaim` | its own | |
| `moveDone` | its own | |
| `moveFailed` | its own | |
| `moveDropChunks` | owner only | |
| `runnerServices` | owner only | |
| `setRunnerService` | owner only | |
| `startThread` | owner only | |
| `wakePastHours` | owner only | |
| `setCloudToken` | owner only | `BOX_SEAL_KEY` |
| `cloudTokens` | owner only | State only |
| `tokenRefused` | its own | Box key |
| `boxCloudToken` | its own | Box key |
| `mintBootToken` | owner only | 10m `tbt_` |
| `archiveBox` | owner only | |
| `deleteThread` | owner only | |
| `boxSaved` | its own | Box key |

`boxes:exchange` takes a boot token ([boxes.md](boxes.md), "Box keys"). Upload claim/finish, `share:shareImageFile`, `moves:rehomeRows`/`expireMoves`, and `boxService:*` are internal.

### Virtual runners

A virtual runner (`runnerServices`; [virtual-runners.md](../virtual-runners.md), [machines.md](../machines.md)) runs one **box** per thread via `convex/boxService.ts`.

- **Configuration and start.** `boxes:setRunnerService` (owner): immutable provider, digest-pinned image (`@sha256:<64 hex>` or `defaultBoxImage` promoted digest), Fly RAM `1024..2048 MB`, default `BOX_LIMITS` (`maxBoxes` 5, `idleSleepMinutes` 10, `maxAwakeHoursPerDay` 8, `deleteAfterDays` 14). `boxes:runnerServices` lists running/asleep counts. `boxes:startThread` creates a 12-hex box `runners` row (`box: { serviceId }`), `boxes` row, `threadIndex` (`status: "starting"`), and `create` command (`limit` past `maxBoxes`). Missing token starts in `needsToken` until `setCloudToken` queues FIFO `waitingForRoom`; archiving unstarted marks `expired` (`archiveUnstarted`). Env gets only `THREADBEAR_SYNC_URL`, `THREADBEAR_BOX_BOOT`, optional `THREADBEAR_MACHINE_ID_ENV`, tagged `tb_box`/`tb_attempt`/`tb_service`.
- **Cloud tokens on the Mac.** Owner-only app RPCs (blocked to thread keys in `rpc-gate.ts`, gated on `virtualRunners`): `cloudTokens.make { login }` runs `claude setup-token` in a hidden PTY (`CLAUDE_CONFIG_DIR`, 10m timeout) -> `boxes:setCloudToken`; `cloudTokens.set { login, token }`; `cloudTokens.useMac { login }` (only path a Mac year-long token leaves its CLI); `cloudTokens.list {}` -> `{ tokens: { login, madeAt, setAt, state }[] }`. Never logged, saved to disk, or put in events; registered in scrubber immediately. Login-wide `cloudTokens` stay `valid`; per-box refusals isolate in `boxTokenGrants` ([boxes.md](boxes.md), "A refused token").
- **Starting from the Mac.** `threads.create` with `serviceId` (`RemoteThreads.services`, user/app only) reads local `cwd` repo (`origin` credential-free HTTPS or GitHub SSH -> HTTPS; refuses `file://`/`http://`/`git://`/other SSH with `-32602`), subfolder, base branch, and Claude login email (`accountId`/`poolId`), rejects pictures (`-32602`), and calls `boxes:startThread`. Commands route via `boxes` before the thread row exists.
- **Safety and billing invariants.** Idle or daily cap sends `save` -> `boxSaved` -> pause (`<= 2 GB`) or delete (`wakePastHours` overrides cap); unsaved boxes never delete until saved, provider-lost, or retention expires. Commands/moves wake asleep/saving/failed boxes; archive saves first (`gone`/`shelved` -> `expired`). Loss/key revocation requires provider confirmation (`unreachable` checks provider). Provider ops serialize under a 3m `op` lease (40s timeout). 5m crons enforce billing guard and reap orphans; 6h cron prunes expired saves. Box runners count online except `destroying`/`expired` and accept only their own thread (`badArgs`).
