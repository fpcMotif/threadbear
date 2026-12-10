# Runner protocol: Projects and schedules

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Projects

A project groups threads across folders with shared `goals`, `state`, `notes`,
and up to 8 `links` in `projects.json` (membership lives on each thread). Wire
types (`Project`, `ProjectTask`, `Schedule`, `RecipeSummary`) live in
`runner/src/protocol.ts` and `runner/test/helpers/protocol-check.ts`; RPCs in
`runner/test/unit/rpc-registry.test.ts`; Convex tables in `convex/schema.ts`.

- **Patch loading.** Order: `~/.threadbear/`, each folder of each project (using
  the worktree copy instead of main checkout when in a worktree, skipping
  duplicates), then the thread's folder. Project-folder patches carry `folder`
  and `projectId`; their hooks run only after a turn edits inside that folder.
- **Links & agent tools.** Up to 8 recurring `links` (merged on project merge).
  Tools: `list_projects`, `read_project`, `create_project`, `update_project`
  (atomic `editNotes`, `appendNote`, or full `notes`; refuses on mismatch or
  post-card drift), `join_project` (pinned), and `leave_project`.

**The brief.** Sessions receive their thread's projects once: fresh sessions get
title, folders, goals, and state (<=~2,000 chars total; `read_project` for
notes) in system/developer instructions; live or resumed sessions get a
`[Threadbear project]` prefix on the next message (skipped if the agent joined
itself). With `memoryVault` on, vault memory injects per
`runner/src/experiments/memoryVault.md`.

**Brief ceilings.** Each brief tracks a ceiling (`runner/src/projects.ts`,
"Brief ceilings"): the lowest access mode of agents that changed `title`,
`folders`, `goals`, `state`, or `notes`:

- `ask`/`auto` writes lower the ceiling to the writer's mode (or card-approved
  access; removing folders alone never lowers it). The librarian lowers it to
  the thread's saved/`lowestMode` and prompt-included threads (omitting links;
  preserving ceilings when shortening notes). User/`full`-only projects have
  ceiling `full`.
- Higher-access threads, coordinators, and the memory vault never receive text
  below their level: their brief, `[Threadbear project]` line, `end_turn` note,
  and coordinator desk get only the snapshot last kept at their level plus a
  notice to call `read_project` (coordinators spawn helpers only in `full`-visible
  folders).
- Higher-level writes (including user `projects.update`) update that level's
  copy and raise the ceiling once it matches the live brief. Agent saves
  re-check on the owning runner, refusing `-32060` if another thread in the
  project now has higher access than authorized. Ceilings and copies stay in
  `projects.json` only (never sent to apps/Convex); older drains without
  `creationGuard` receive the `full`-visible copy on `drain.projects` `find`.

**The librarian.** Background small-model job (`models.*`, feature `projects`,
never private folders) triggered on `first-message`, `first-turn`, `new-folder`,
`moved`, `catch-up` (>=20 m, skipping quiet turns), `asked` (`librarian.run`),
and `waited-on` (`waitFor`/`until`: judges only user/agent messages after
`wait.seq`, confirmed by a strong-model second opinion before waking). Files
unpinned threads (never overriding user/agent pins or user removals; only
assigns unowned non-worktree repos), adds links from messages, and updates
non-user-set titles (`titleSet`/`titleBy`).

**Icons.** Discovers repo icons automatically, copying verified PNG, ICO, or
ICNS files (never JPEG, WebP, or SVG; explicit decoder on Linux; non-symlink
repo files only) within `runner/src/icon-budget.ts` (<=4096 px/side,
<=4096x4096 / 64 MB decoded, <=32 entries) into <=256 px PNGs. Out-of-budget
legacy copies drop at startup; missing images fall back to a small-model SF
Symbol. User/agent icons (`projects.setIcon`, `update_project` `icon`) are
preserved.

### Tasks

Under `projectTasks`, each project has a Linear-style task/question list
(`ProjectTask` in `runner/src/protocol.ts`), stored in Convex `projectTasks`
with local `tasks.json` mirror/fallback:

- **RPCs & concurrency.** `tasks.list`, `tasks.create`, `tasks.update` (`null`
  clears optional fields; `rev` CAS refuses stale writes) broadcast
  `tasks.updated { projectId, tasks }`. Experiment-off returns `on: false` and
  refuses writes. Agents use `list_tasks` and `update_tasks`.
- **Phone/web direct Convex access.** `phone:projectTasks`, `phone:setTaskState`
  (`rev` CAS), `phone:createTask`.
- **Caps & lifecycle.** Max 4,000 tasks/runner (closed included; under a runner
  key, 4 MB total and 24 KB/task per `keys.md, "Caps"`). Acyclic single-project
  nesting; dropping drops children; done/dropped stay listed 30 days. Librarian
  auto-adds (`by: "librarian"`, skipping Needs-you threads) and solves open
  project questions.

## Schedules

Sends a message once (`at`) or repeatedly (5-field `cron`, `timezone`/local
DST-safe) to an existing or new thread. Composer quick-send options (including
pool/login reset `backAt` via `runner/src/pools.ts`) use `schedules.create`.
Restricted updates, deletes, and manual runs bind an expected authority snapshot
(revision, thread, runner, folder, effective mode, check) verified inside both
the scheduler's serialized mutation slot and the Convex transaction; remote
manual runs carry caller ceiling and re-verify before delivery.

- **Ceilings.** Target-thread schedules store a ceiling locally in
  `schedule-ceilings.json` (never in Convex; `runner/src/schedules.ts`,
  "Ceilings"): `ask`/`auto` creators bind their mode (or card access); user/
  `full` have none; unbound schedules bind at `createdBy`'s saved mode (else
  `ask`). Runs to a thread above ceiling block (`Paused, not sent: ...`,
  repeating pauses, `system.note` + Needs you). User edits/resumes/Run now lift
  it; limited-thread edits/resumes/checks only lower it (RPC gate injects thread
  mode). Re-checked on dequeue and handovers (`runner/src/runner/ceiling.ts`).
- **Sending & queuing.** Prefixed `[Scheduled: "<title>", <whenText>]` (`origin:
  "schedule"`, `scheduleId`). Busy threads coalesce reminders per schedule to
  the latest (`system.note` with `supersededReminder: <messageId>`), unless
  distinct check output sets `preserveSchedule: true`. Ordinary/user messages
  preempt automatic inputs (`beforeMessage: true` holds older automatic inputs
  across archive/snooze/waitFor; interrupted user input holds automatic inputs
  until user writes again). Deleting drops queued reminders locally and on
  draining runners (`drain.dropScheduled`). Draining delivery uses idempotent
  `drain.sendScheduledOnce` (keyed by `run` + `since` with 5 m skew; stops after
  12 h on old release; no fallback to unkeyed `drain.sendScheduled`).
  Unarchived-by-schedule threads re-archive on clean `needs: "nothing"` unless
  the user interacts. New-thread schedules skip if the prior thread is active/
  waiting; missed runs fire once on wake.
- **Runners.** With sync on, schedules live in Convex `schedules`
  (`sync:schedulesSince`/`sync:schedules`, cached in `schedules.json`). The
  owning `runnerId` claims due runs via `sync:claimSchedule` (2 m lease, renewed
  every 45 s, re-verifying `runnerId`/`createdAt` before send), persists the run
  locally in `schedule-runs/` before `sync:scheduleRan` (idempotent; overlaid on
  snapshots so network drops never double-fire), and fails direct writes with
  `-32000` (sanitized error codes, no auto-retry) when unreachable. Startup
  heartbeats back off 1 s..60 s.
- **Checks.** A schedule `check` (`runner/src/schedule-check.ts`) runs in its
  folder before firing and is approved locally in `patch-trust.json`
  (`check:<hash>` via `checkDigest`, never via Convex). Only creating/updating
  with `check` approves; folder-only updates never approve. Every run re-hashes;
  mismatches run tick 1 without check and skip later ticks until re-approved.
  Below `full`, unfollowable checks refuse pre-card and `checkCard` binds hash +
  folder at save. Draining threads resolve folder from summary (never falling
  back to data dir).
- **Agent tools:** `schedule_message`, `list_schedules`, `update_schedule`,
  `delete_schedule` (defaulting to calling thread and runner).

## Recipes

A recipe (`RECIPE.md` + optional header in `runner/src/recipes/<id>/` or
`<recipes folder>/<id>/`; format in `runner/src/recipes/FORMAT.md`) tracks state
(`add`, `settingUp`, `on`, `off`), linked schedules, `experiment:`/`feature:`
bindings, and 30-day stats in `recipes.json`. RPCs: `recipes.list`, `get`,
`add`, `setOn`, `remove`, `link`, `create`, and notification `recipes.updated`
(`runner/src/protocol.ts`, `runner/test/unit/rpc-registry.test.ts`).

### Habits

An optional `## Habit` section (<=800 bytes) appends after standing instructions
on every thread without touching `CLAUDE.md`/`AGENTS.md` (settings.md, "Standing
instructions").

- **HMAC trust boundary.** Enabling a habit (`recipes.add` or `recipes.setOn`
  with `on: true`) requires echoing the exact displayed `habit` text and `name`
  (<=60 chars); runner re-reads disk and refuses `-32602` on mismatch. Accepted
  wording + name store in `recipes.json` with an HMAC keyed by the runner token.
  `recipes.*` refuse threads below `full` (connection.md, "A thread's own key").
  Disk/release edits or HMAC mismatch set `habit.changed: true` (keeping
  `givenText` until re-accepted); switching off erases the signed wording.
- **Instant recipes.** Habit-only recipes set `instant: true` (`recipes.add`
  enables immediately without a setup thread).
