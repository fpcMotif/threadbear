# Runner protocol: Updates and restarts

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Runner updates

`hello.updates` and `runner.updates` carry `RunnerUpdates` (`RunnerUpdates`,
`UpstreamStatus`, `SwiftChanges` in `runner/src/protocol.ts` and
`runner/test/helpers/protocol-check.ts`; ops flow in `docs/dev-tools.md`, "The
runner updating itself").

- `state` tracks following `main` (`off`, `idle`, `checking`, `building`,
  `waiting`, `failed`). Clients treat `building`, `waiting`, non-empty
  `oldRunners`, or `launcherChanged` as pending; `failed`, `followProblem`,
  `behindRunners`, and `webRuntimeProblem` need attention (`webRuntimeNote` is
  quiet).
- If an auto-build stops after pointing `current` at a verified release, the
  updater finishes recording activation and requests an idle restart; canceling
  restores the running release as `current`. `launcherChanged`/`launcherStages`/
  `reinstall` track LaunchAgent restaging via `runner.reinstall`
  (`runner/src/reinstall.ts`).

### Mike's releases

Forks poll signed `release/YYYY-MM-DD` tags on `upstream` every 6 h
(`runner/src/upstream.ts`, `release-keys.ts`, `release-delegate.ts`,
`bring-in.ts`; bring-in runs as a thread per `docs/bringing-in-updates.md`):

- **Verification.** Up to 20 recent tags and `upstream/main` fetch into scratch
  `<home>/runner/upstream-fetch` (`GIT_OBJECT_DIRECTORY`) under hostile-repo git
  isolation (trust.md, "Git used for worktrees and deployment"), deleted on
  exit. A tag (<=1 MB, valid date <=2 d ahead, single SSH armor block, commit on
  `upstream/main`) verifies via `ssh-keygen -Y verify -n git` (never `git
  verify-tag`) against `<home>/upstream-signers` and `<home>/upstream-revoked`,
  then copies to immutable `refs/threadbear/upstream/<date>` (unverified refs
  pruned first).
- **Keys & weekly certs.** `scripts/release-signers` and
  `scripts/release-keys-revoked` verify object-by-object from the signed commit.
  New pinned keys wait 7 d (`upstream-keys.json`, dropped if announcer revoked);
  revocations apply immediately across all fetched verified tags. Pinned keys
  act as ed25519 `cert-authority` signers for 8-day weekly keys: certs embed
  `threadbear-keys@threadbear` (SHA-256 of signers + NUL + revoked), must match
  the commit's key files, and verify at both tagger time (`-O verify-time`, UTC
  tag day, <=1 h skew) and current fork clock. Weekly revocations live in
  `<home>/upstream-revoked-weekly`.
- **RPCs & bring-in.** `upstream.status`, `upstream.check`, `upstream.publish`
  (`runner/test/unit/rpc-registry.test.ts`). `/changelog.json` cards are
  unsigned display fallbacks to signed `notes`. `Important:` trailers start a
  bring-in thread immediately (else `releases.bringIn` cadence; max 1 open via
  `bring-in.json`).

### Your changes to the old app

`runner/src/swift-changes.ts` finds unported fork commits on `main` touching
deleted `app/`/`dock/` paths, cleared by `Ports: <commit>` or dismiss. First
`threadbear-desktop` `hello` opens one intro thread (`swift-changes.json`).
RPCs: `swiftChanges.list`, `swiftChanges.port`, `swiftChanges.dismiss`.

## Restarts

`runner.restart`:

- **`when: "idle"` (default)** waits for active turns, open cards, and
  background work (capped by `backgroundWaitMs`, plus 15 s post-turn wake
  grace), then exits 0. Once shutdown begins, `threads.send`/`threads.create`
  return `-32020`. **`when: "now"`** stops immediately (active turns end
  `stopped`; stopped background work gets a `system.note`). **`cancel: true`**
  withdraws and restores `current` if staged.
- **`runner.notice` & crashes.** Broadcasts (re-sent on `hello`, mirrored in
  `runner.status.pendingRestart`): `"The runner will restart when N thread(s)
  finish."` (splitting cards as `"and you answer M."` / `"when you answer M
  thread(s)."`), `"The runner is restarting now."`, or `"The runner is
  restarting onto a new release..."`. Uncaught errors auto-request idle restart
  (capped at 3 in 10 min, then warning until 1 h clean).
- **Persistence & rollback.** Saved in `restart.json` (`now` and earliest
  `backgroundWaitMs` win). `resume` posts a `system.note` + `origin: "runner"`
  turn if stopped <15 m ago, not archived/snoozed, no user wrote since, and
  resumed <3/hr. `restart.done.json` stays 60 s so crash rollbacks warn on
  `hello` and replay resumes with a rollback note.

### App restarts

Desktop builds debounce `desktop/` changes for `updateQuietMinutes` (1 build at
a time, `THREADBEAR_REMOTE_FIRST` on `updateBuildHosts`). Clients send
`hello.build` (`{ commit, short, tree }`, omitted on dev builds), stored in
`app-restart.json`; waiting threads set `awaitingApp`.

`wait_for_app_restart { text?, commit? }` records the running build and target
commit (refusing unknown commits) under caller's saved-mode ceiling
(`runner/src/runner/ceiling.ts`). Clean `needs: "nothing"` turns hibernate up to
1 d (`end_turn`/closing asks naming `"Restart to Update"` auto-enroll). On
`hello` with a new `tree`, `git merge-base --is-ancestor` (or matching `tree`)
checks inclusion: if met, sends `system.note` + `origin: "runner"` wake (note +
Needs you if access rose above ceiling; note-only if archived or >1 d); else
keeps waiting with a note. Draining threads wait until handover.

### Handovers

Supervised runners (`THREADBEAR_SUPERVISED=1`) keep busy threads (turns, cards,
background work) on the *draining* runner while `launch.mjs` starts *primary*:

- **Discovery & proxy.** `runner.restart` returns `{ waitingFor: [], handover:
  { keeps } }`. Draining runner releases idle threads (`-32020` while releasing
  so clients retry), stops schedules/sync/primary timers, and serves `127.0.0.1`
  via `run/drain-<pid>.json` (`{ pid, port, version, release?, since, threads,
  auth: "challenge" }`, same token + challenge auth). Primary retries drain
  connects <=30 s at startup (failing rather than stealing live threads),
  proxies client RPCs/events (`onOldRunner: true`; `runner.status.draining`),
  and handles `-32030` (`"moved"`) locally. On socket drop, primary waits for
  process exit (`SIGTERM`/`SIGKILL`) before removing the drain file, sweeping
  `run/children-<pid>.json`, and adopting threads as crashed.
- **Card seeding.** Primary queries `drain.openCards { threadId }` (5 s cap;
  paged `threads.events` fallback) before releasing Convex writes so synced rows
  keep pending cards.
- **Runner-only `drain.*` RPCs** (refused to all thread keys): `drain.hello`
  (`projectWaitReports: true` + `drain.projectWait`, `scheduleMutationGuard: 1`,
  `creationGuard: 1`), `drain.openCards`, `drain.handedOver { threadId }` (drain
  exits when empty), `drain.usage`, `drain.projects`, `drain.tasks`,
  `drain.sendScheduledOnce`/`drain.sendScheduled`, `drain.dropScheduled`,
  `drain.stop` (`when: "now"`). Kept-thread tools call primary (`threads.list`
  with `ids`).
- **Limits & resumes.** Background shells/monitors hold <=4 h (30 m idle cap
  after 12 h on old release); open cards lapse after 30 m (`DRAIN_CARD_WAIT_MS`,
  `approval.resolved: "expired"`, queued wake to re-ask after handover).
  Deferred resumes persist in `run/deferred-resumes.json` (`queuedUserInput:
  true` cancels auto-resume).

### Stopped background work

Handover timeout or runner stop saves terminated shells/monitors/subagents in
`stoppedWork` (`thread.json`) and sends an `origin: "runner"` wake after move or
restart (max 3 wakes without external input, 1 d expiry; skipped on archive,
snooze, explicit stop, or crash).

### Stuck background jobs

`runner/src/stuck-jobs.ts` scans idle Claude threads every 5 m for tasks/
subagents silent >30 m with <2 s CPU, sending one `origin: "runner"` notice
(1 d dedupe in `stuck-jobs.json`). Monitors, `browserbear handoff` (`--timeout`
+ 5 m), and `tb land` (3 h + sibling quiet jobs) are exempt.

### Background wait loops

`runner/src/wait-loops.ts` (Claude `PreToolUse`, all modes) refuses background
poll loops, sleeps >=60 s, `gh ... --watch`, and long foreground polls, pointing
to cron `schedule_message` + `snooze`; `# short wait` opts out.

### Waiting on its own shells

`awaitedShells` (`runner/src/runner.ts`) keeps `needsYou` false while a silent
turn-exit awaits shells it started through `wakeGraceMs` (15 s Claude, 90 s
OpenCode; <=3 unread-shell nudges on OpenCode).

### A thread's CLI

Off-wire state machine (`runner/src/cli-session.ts`): `none -> spare -> starting
-> live -> closing -> none`. Monotonic generations drop stale exits, outputs,
and cards (`cliHears`, `runningSession`).

### Frozen CLIs

`runner/src/frozen-cli.ts` runs sandboxed macOS `sample` every 30 s..5 m on
silent Claude turns to detect main-thread file-syscall blocks behind privacy
dialogs; 2 hits set `forceUnread` + note, 5 m stuck fails/stops CLI.

### A dialog on a Mac's screen

`runner/src/mac-screen.ts` polls macOS every 2 m for `UserNotificationCenter`
dialogs (>=5 m) and `TCC.db` Full Disk Access (open/close only), reporting
`runner.status.macScreen` (`mac-screen.json`) and opening `<machine> needs
someone at its screen` until cleared.

**Managed Codex archives.** Selected strictly from approved-main SHA-256 pins
(never mutable npm lookups), verified before extraction (no lifecycle scripts,
isolated probes), and re-verified against cached `archives/<target>.tgz` before
activation.
