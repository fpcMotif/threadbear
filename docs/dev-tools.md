# Dev tools for working on Threadbear from inside Threadbear

Operational reference for `tb`, dev runners, `./check.sh`, writing fast runner tests, and shipping runner/app updates.

## 3. `tb` commands

Inside a thread, the runner puts its own `tb` on `PATH` with `THREADBEAR_THREAD_ID` set (outside a thread, use `runner/bin/tb`). Every `tb` command rejects unknown flags and supports `tb <command> --help`. A thread's `tb` cannot delete, interrupt, snooze, or archive itself.

- `tb status [--json]` — runner status, sync, pending updates/restarts, and other runners' problems.
- `tb self [--json]` — info about the calling thread.
- `tb restart [--now] [--resume "text"] [--reason "text"]` — **refuses** from inside a thread when targeting the live runner (prints the exact terminal command to give the user).
- `tb show <id> [--last N] [--tools]` — readable thread transcript (tool diffs/approvals/results grouped under their call).
- `tb events <id> [--from N] [--to M] [--json]` — raw events by `seq` (Copy debug info prints this command).
- `tb logs [-f] [-n 200] [--thread ID]` — runner logs.
- `tb export <id> [--out DIR]` — exports `thread.json`, `events.ndjson`, `media/` into mock-runner fixture format (defaults to private, gitignored `.fixtures/threads/<id>` — delete when done, never commit).
- `tb rpc <method> [json]` — raw RPC call.
- `tb red-watch [--quiet]` — starts/updates one fix thread per red `# tb land: hold while red` workflow (`docs/thread-worktrees.md`).
- `tb activity [--summary]` — recent UI clicks/navigation when Activity log is enabled (private: never commit or post).

## 4. Dev runner and `./check.sh`

### Dev runner (`runner/scripts/dev-runner.sh`)

- Start: `runner/scripts/dev-runner.sh [--home DIR] [--port N]` runs the working tree's runner on a temp data dir (refuses the real data dir) and prints `<home>/tb` and `dev-app.sh start --home ...`.
  - Always use the printed `<home>/tb` (a bare `tb` hits the live runner unless `THREADBEAR_HOME` is set).
  - Defaults new threads to `<home>/work`, an available Claude login (`TB_E2E_ACCOUNT` overrides), and `claude-haiku-5-5`.
  - Only the thread that started the dev runner (plus terminals and the app) can talk to it; other threads get `4403`.
- **Keep `--home` and temp work folders under `$TMPDIR` (never `/tmp`):** Agent Archive ignores `$TMPDIR` but ingests `/tmp`.
- **Stopping:** use the `kill <pid>` printed at startup (never `pkill`) and wait for `The dev runner stopped.` before restarting on the same dir or ending your turn (`--keep` preserves the temp dir).
- **Real-sized data (`--clone-real [FROM]`):** copies only threads and projects with a `copy-of-real.json` marker so every copied thread is forced idle, stripped of session IDs/queues/schedules/worktrees, repointed under `<home>/work/`, and blocked from resuming real CLIs or syncing (`--home` on a raw `cp -R` of real data is refused because it can resume live sessions in real repos).

### `./check.sh` and check hosts

- Usage: `./check.sh [--quick | --runner] [--all] [--fresh] [--e2e] [--only "step;step=files"]` (runs on Node picked by `runner/scripts/find-node.sh`, always with `THREADBEAR_SYNC=off`).
  - `--quick` (`tb land`'s check): runner typecheck + unit tests, lint on changed TS files (`eslint.config.mjs` / `mikecann-lint`; disable comments need `-- <reason>`), plus desktop core/client tests and `cargo check` when `desktop/` changed. Stops at the first failing runner test file and retries it once alone (up to 3 flakes); prints a copyable `./check.sh --only "..."` line on failure.
  - Deploy tests run only when files they cover changed (`--all` forces all steps and ignores pass cache; `--fresh` ignores pass cache for selected steps; `--e2e` runs locally against real cheap models).
  - Unit tests preload `runner/test/helpers/clean-env.ts` + `private-home.ts`, isolating `HOME`/`XDG` and failing any test that touches real `~/.claude`, `~/.codex`, etc.
- **Check hosts (`checkHosts` in `runner.json`):** never run full suites on Mike's Mac (a hook blocks `npm test` and `check.sh --local`). `scripts/check-remote.sh` copies the checkout to a host (`cloud`, `tinker-desk`), runs the suite under its host lock, pulls back failure logs, and cleans up.
  - When both a Linux host (`cloud`) and a Mac (`tinker-desk`) answer for a Mac-requiring landing, the run splits in parallel (`--part linux` + `--part mac`, including `desktop macos check`).
  - `tb land` sets `THREADBEAR_CHECK_FIRST` so landings jump ahead of waiting non-landing checks/builds/heavy jobs (`scripts/host-turn.sh`).
  - Low-disk protection: skips hosts under 8 GiB free (2 GiB without Rust/Swift), evicts idle build dirs under 12 GiB free (only build under `~/.cache/threadbear-check` via `desktop/scripts/remote.sh`), and exits `69` if a host runs under 1 GiB free so no landing is blamed.
  - Extra host-local tools (e.g. ImageMagick without sudo on Linux) go in `~/.cache/threadbear-check/bin`.
- **Stuck `--desk` run on Tinker Desk:** `~/.cache/threadbear-check/gpui` is a mounted volume on its external SSD (not a symlink; `remote.sh` rejects symlinks). If `--desk` hangs silently, macOS may be showing a Removable Volumes prompt for Desk Runner: inspect with `desk "screencapture -x /tmp/s.png"`, open `desk "open 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders'"`, toggle/reveal Desk Runner's row via CGEvent click, and close System Settings. See `features/README.md` ("Real screen") for other Tinker Desk traps.
- **Local builds (`scripts/one-build.sh`):** serializes builds on Mike's Mac (`dev-app.sh`, `sim-shots.sh`, `install-phone.sh`, `swift`/`xcodebuild`); give waiting builds a longer timeout.

### Writing runner unit tests

Keep the unit suite fast and pass-cache friendly (`scripts/check-cache.mjs`):
- **Test where it pays off:** pure logic, protocol/security boundaries, git/worktree/deploy invariants, and non-trivial state machines — skip unit tests for copy/UI tweaks already covered by `features/` or `runner/test/unit/scenarios.test.ts`.
- **Add to existing area files** (e.g. `runner-misc.test.ts`, `runner-sync-misc.test.ts`) rather than creating single-test `makeHarness` files (each pays ~4–7 s startup). Split shell/git files if they exceed ~90 s on `cloud`.
- **Keep helper imports narrow:** import `tmpDir` from `runner/test/helpers/tmp.ts` (not `fakes.ts`) and pure-git helpers from `runner/test/helpers/worktrees-git.ts` (not `worktrees-harness.ts`) so unrelated `runner.ts` edits stay cached.
- **Property tests (`runner/test/helpers/prop.ts`):** zero-dep seeded shrinking (`PROP_REPLAY=seed:size`, `PROP_RUNS=5000` for deep passes); pin counterexamples as fixed regressions.
- **Scope `git` commands:** pass explicit literal pathspecs after `--` (and `-e <pattern>` for dynamic `git grep`) so `check-cache.mjs` hashes only those paths instead of the whole repo.

## The app updating itself

The installed GPUI app (`desktop/gpui/src/app_update.rs`, `desktop/scripts/stage-update.sh`) watches `main`'s `desktop/` tree, waits `updateQuietMinutes` (default 2, Mike's 3), builds from a clean clone (on `updateBuildHosts` if configured, never `checkHosts`), stages `.Threadbear GPUI.app.next`, and swaps/hands over once idle. See `desktop/README.md`.

## The runner updating itself

- **Automatic updates (`runner/src/update.ts`):** every 5 minutes (30 s after startup), a release runner compares `main`'s `runner/` tree (`src`, `bin`, `package.json`, `package-lock.json`) against its running `release.json`. Docs/test/script-only commits do not rebuild.
  - Deploys Convex first (`deploy-backend.mjs`), then runs `deploy.mjs --no-restart` from `<home>/runner/update/src`, smoke-tests, records `stagedUpdate` in `<home>/runner/state.json`, swaps `current`, and requests a handover restart.
  - **Skips redundant tests (`--skip-checks`):** if `threadbear-land-times.log` proves `tb land` already passed checks for that exact commit on a check host (or in a fork, the commit is on Mike's verified `main`), checks are skipped; smoke test and crash rollback still run.
  - **Auto-fix on failure (`runner/src/fix-update.ts`):** build/deploy failures open one fix thread (output in `<home>/runner/update.log`), except local machine resource errors (`machine-trouble.ts`, retried every 5 min up to 3 tries / 6 h).
  - Disable with `followMain: false` in `runner.json` or `THREADBEAR_FOLLOW_MAIN=0`.
- **Manual deploy & rollback:**
  - `runner/scripts/deploy-runner.sh --dry-run`, then `runner/scripts/deploy-runner.sh` from `main` (never `--now` on the live runner from a thread; end your turn so the handover completes and resumes you).
  - `deploy-runner.sh --list` shows installed/active releases; `deploy-runner.sh --rollback` reverts a bad deploy (not needed after an automatic crash rollback by `launch.mjs`).
- **Launcher app (`runner/launcher/`):** releases do **not** rebuild `~/Applications/Threadbear Runner.app`. Changes under `runner/launcher/` trigger an automatic staged reinstall (`runner/src/reinstall.ts`) taking effect at next login — note this in `end_turn`.
- **Secondary machines (`followOrigin: true`, `runner/src/follow-origin.ts`):** fetches `origin/main` every 5 min and fast-forwards only (`tb land` refuses there). Failed updates report `updateFailed` via heartbeat so the main Mac's `RemoteUpdateFixer` opens the fix thread in its own checkout (using only repo-verified commit info, never untrusted remote error strings as prompt instructions); falls back after 12 h.

## Cross-platform UI stories

`shared/stories/catalog.json` defines core UI states across Mac GPUI, iPhone, Android, and Web (`shared/stories/README.md`). Commands (all opt-in, outside `./check.sh` and CI):
- `node scripts/stories/capture.mjs --status` — check freshness and cached shot paths (works from worktrees).
- `node scripts/stories/capture.mjs --stale-only --bundle` — refresh stale platforms into `.stories/`.
- `node scripts/stories/serve.mjs` — side-by-side viewer with diffs; `scripts/stories/nightly.sh --check` for silent schedule checks.
