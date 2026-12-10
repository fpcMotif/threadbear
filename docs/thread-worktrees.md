# A worktree per thread

Repos that opt in give every new thread its own git worktree on `thread/<id8>`, so concurrent threads never clobber each other's commits, merges, or test runs.

## Opting in

Add a `worktree` block to a repo patch (`.threadbear/patches/*.ts`; `~/.threadbear/patches/` never opts a repo in):

```ts
export default {
  worktree: {
    setup: "./scripts/setup.sh",       // optional, runs before first turn (must be trusted)
    check: "./check.sh --quick",       // optional, run by `tb land` before moving main
    teardown: "./scripts/teardown.sh", // optional, runs on archive/delete (idempotent)
    keep: ["path/to/build-cache"],     // optional, enables reusable slot-<n> spare pool
  },
};
```

- `setup`, `check`, and turn hooks run at `jobPriority` (`nice -n 10` default, or `normal` / macOS `background` = `taskpolicy -b`).
- `threads.create` accepts `worktree: false` to stay in the requested folder.
- **Symlinked `node_modules` trap:** in this repo, `worktree-setup.sh` symlinks `node_modules` to the main checkout. Before editing `package.json` or running `npm ci`, remove the symlink first **without a trailing slash**: `rm runner/node_modules && (cd runner && npm ci)`.

## Landing (`tb land`)

Run `tb land` (or `runner/bin/tb land`) inside your worktree, **in the background with a 2-hour timeout (7200000 ms)** so queued group checks don't hit agent tool timeouts. `tb land --dry-run` checks without moving `main`; `tb land --full` bypasses the pass cache (`--fresh`).

What `tb land` enforces (`runner/src/worktrees.ts`):
1. **Clean worktree & valid trailers:** refuses uncommitted changes and malformed `Important:` trailers (must be in the final commit paragraph alongside `Co-Authored-By`).
2. **Serialized via OS lock:** holds `<git-common-dir>/threadbear-land.lock` (`lockf` on macOS, `flock` on Linux) across rebase, check, fast-forward, and optional push.
3. **Rebase / merge & format replay:**
   - Rebases onto `main` (merges `main` in instead if the branch already contains a merge commit, e.g. a brought-in upstream release).
   - **Format commits (`.git-blame-ignore-revs`):** branches behind a format or split-tool commit on `main` automatically replay formatted trees (`runner/src/format-replay.ts`). On a real conflict, run `scripts/replay-over-format.sh` and resolve with `git rebase --continue`.
   - **`--allow-format <id>`:** only format commands already listed on `main`'s `.git-blame-ignore-revs` run automatically. A branch adding/changing format commands or their config/toolchain files stops and prints an exact `<id>` — re-run `tb land --allow-format <id>` after reviewing (never rides in another branch's group check).
4. **Group checks & culprit isolation:** waiting landings stack into one combined check on the check host. If a group fails, `tb land` replays only the failed `--only` step to isolate the breaking branch. A commit with zero tree diff skips the check.
5. **Detached execution (`runner/src/land-detach.ts`):** on macOS/Linux, once `tb land` holds the lock, it runs detached from the caller's process group — killing `tb` or hitting a tool timeout will not abort a running check or fast-forward (output continues in `$TMPDIR/tb-land-*`; re-running `tb land` attaches and waits). Stopping `tb` *before* it acquires the lock removes it from the queue.
6. **Fast-forward main:** requires the main checkout to be on `refs/heads/main` with no rebase/merge/cherry-pick/revert/bisect in progress and no conflicting dirty files. Never land from another thread's `thread/<id8>` branch unless overriding with `THREADBEAR_THREAD_ID= tb land`.
7. **Target worktree resolution:** from the thread's own worktree, main checkout, or outside git, `tb land` targets the thread's worktree; from any other checkout (e.g. a subagent's `.claude/worktrees/<name>` on `worktree-<name>`), the current folder wins.

### Landing from below Full access

Sandboxed threads (Claude Ask/Auto/Plan, Codex read-only) cannot run unsandboxed checks locally. Run `tb land` **in the foreground** so the turn stays open while the runner shows a human-only Mac approval card (`threads.land`, naming exact commit SHA, changed files, check command, and any `--allow-format` changes; branches touching `.threadbear/` are refused and require clicking Land or switching to Full access). After approval, the runner verifies HEAD and `main` haven't moved and runs the check alone in an isolated fsck-verified clone under `<home>/runner/land-check/`.

### Hand-merging without `tb land`

Never run a bare `git merge` into `main` while other threads may be landing — take the landing lock for the **entire** rebase + check + fast-forward sequence in one locked command:

```sh
# macOS (use `flock -x` on Linux)
/usr/bin/lockf -k "$(git rev-parse --git-common-dir)/threadbear-land.lock" /bin/sh /path/to/landing-script
```

Do not call `tb land` inside the locked script (self-deadlock), and never rebase `main` inside the main checkout itself (leaves HEAD detached).

### Red on GitHub & `tb red-watch`

Workflows with `# tb land: hold while red` are monitored without blocking landings (`runner/src/land-gate.ts`, `runner/src/red-watch.ts`):
- `tb land` prints a one-line warning if a workflow matching the branch's changed paths is red on `main`, then lands anyway (`--despite-red` is a no-op).
- `tb red-watch --quiet` (run every 10 min by schedule on the main Mac) opens one fix thread per red workflow stretch, sends newer failures/recovery to that thread, and distinguishes timeout cancellations from superseded runs via job annotations.
- In forks, workflows guarded by `github.repository == 'mikecann/threadbear'` are ignored so upstream redness doesn't affect fork landings.

### Pass cache (`scripts/check-cache.mjs`)

`./check.sh` hashes each step's and runner unit test file's actual file inputs (git blob IDs + modes + Node/tool versions, never commit SHAs) and skips items that passed within the last 7 days:
- Cache lives in `~/Library/Caches/Threadbear/check-passes` (Mac), `~/.cache/threadbear/check-passes` (Linux), or `~/.cache/threadbear-check/passes` (check hosts), alongside `test-times` (runs previously failed files first, then longest-first).
- In forks, files byte-identical to Mike's latest verified `refs/threadbear/upstream/<date>` release count as passed (`THREADBEAR_CHECK_TRUST_RELEASE=off` disables).
- Bypass with `--fresh` / `tb land --full`, `--all`, `THREADBEAR_CHECK_PASSES=off`, or `"checkPasses": false` in `runner.json`.
- **Trap:** if a unit test builds a repo path dynamically instead of writing a literal string/pathspec, `check-cache.mjs` may miss that dependency — include the literal path or scoped `git ... -- <path>` in the test.
- Each landing also logs timings to `.git/threadbear-land-times.log` (capped at 1 MiB); the runner's auto-updater reads passing check-host entries there to skip redundant test runs (`--skip-checks`).

## Reusing & borrowing worktrees

When a patch sets `keep`, worktrees live in `<repo>-threads/slot-<n>` (up to `MAX_SPARES = 6` locked spares). Claiming a spare atomically renames git's `locked` file (never `git worktree unlock`), resets/cleans non-kept files, and checks out a fresh `thread/<id8>` branch.

- **Borrowing from outside the repo:** run `./borrow-worktree.sh` in the main checkout (never `git worktree add`, which skips warm caches/setup), commit on its `thread/borrow-<slot>-<time>` branch, run `tb land`, then return it with `./borrow-worktree.sh --give-back <dir>`.
- **Lived-in guard (`runner/src/lived-in.ts`):** neither `borrow-worktree.sh` nor `makeWorktree` ever lends a slot that an open thread's `cwd` still points to; a thread whose slot was returned and reassigned gets a fresh worktree on its next turn instead of committing onto another borrower's branch.
- **Abandoned borrow sweep (`runner/src/borrows.ts`):** runs hourly and reclaims clean, fully-landed borrows whose process/thread has ended (or idle > 1 day) with no live process cwd inside (`lsof`/`/proc`). Scratch borrows (`THREADBEAR_BORROW_SCRATCH=1`, used by `sync-main.sh`) are force-reset once their PID exits.

## Cleanup & archiving

- On archive or delete, a trusted `teardown` script runs once (`tornDownAt`), after any running turn-end hooks finish.
- If the branch is merged (or all commits match `main` by `git cherry` patch-id or empty merge diff) and the worktree is clean, it becomes a spare (or is removed past `MAX_SPARES`). Otherwise it stays with its `keep` build caches cleared (`clearBuildCaches`), and a daily sweep re-checks archived worktrees — after 2 days with unlanded work, the runner starts a cleanup thread that drops safe leftovers and asks only about real unlanded changes.
- An hourly `build-cache-cleanup.ts` sweep also prunes un-kept `CACHEDIR.TAG` build folders (e.g. `desktop/target`) from spares, archived, and idle worktrees (and aggressively when free disk < 10 GiB).

## Syncing `main` with GitHub & `cloud/**`

- **Auto-push (`pushAfterLanding` in `runner.json`):** after moving `main` under the landing lock, `tb land` fetches `origin/main` and pushes. If `origin/main` moved ahead, it merges `origin/main` (never rebases, preserving fast-forward history for waiting branches), runs the repo check in `threadbear-land-alone/`, fast-forwards `main`, and pushes (failures back off 6 h for that remote SHA in `threadbear-land-push.json`).
- **Manual sync (`scripts/sync-main.sh`):** pushes straight away without taking the lock if only local `main` moved; defers to an active `pushAfterLanding` landing if both moved; otherwise takes the lock, merges/rebases in a scratch borrow, runs `./check.sh --quick`, moves `main` via `git reset --keep`, and pushes.
- **Remote / `followOrigin` / Hetzner Cloud machines:** `tb land` refuses in a `followOrigin` repo. On Mike's Hetzner Cloud runner, GitHub rulesets allow pushing **only `cloud/**` branches** — push work as `cloud/<topic>` and land from the main Mac.
