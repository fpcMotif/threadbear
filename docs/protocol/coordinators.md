# Runner protocol: Project coordinators

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Project coordinators

The `coordinators` experiment (`runner/src/experiments/coordinators.md`) adds
one optional coordinator thread per project using normal pool/model settings (no
budget cap). Wire types (`Coordinator`, `taskBoard`) live in
`runner/src/protocol.ts` and `runner/test/helpers/protocol-check.ts`; RPCs in
`runner/test/unit/rpc-registry.test.ts`.

- **RPCs & experiment gate.** `coordinators.list`, `get`, `start`, `pause`,
  `addTask`, `update`, `answer`, `closeLoop`, `reopenLoop`, and `replyLoop`
  broadcast `coordinators.updated` (reloaded on reconnect). `projects.update`
  supports `ifUnchanged: { goals?, state?, notes? }` (conflicts leave the
  project unchanged). With the experiment off, lists are empty and writes
  refuse, **but existing coordinator identities keep their tool restrictions**.
- **Lifecycle & wakes.** Active coordinators rest in `hibernating`/`scheduled`
  when idle, surface in Inbox only when needing the user, and allow `snooze`,
  `waitFor`, and `waitForRuns`; `archive` and project delete/merge require
  pausing first. They wake only on user messages, scheduled sweeps/`wakeAt`/due
  tasks, explicit `send_message`, or spawned thread completion/failure (never
  unrelated project threads or spawned threads waiting in Inbox); sources arrive
  as quoted data. Routine work runs in parallel visible threads (`create_thread`/
  `startHelper`; legacy hidden helpers remain supported until finished). Pause
  stops dispatch, timers, and the coordinator/legacy-helper CLIs while leaving
  visible spawned threads running.
- **Open loops.** `loops` stores `user_question` entries (kept until closed via
  `closeLoop`) and legacy `waiting_on_user` records (desktop mirrors live
  `asks`). `replyLoop` fails while paused; `Not now` postpones to 9 a.m.
  tomorrow local time.
- **Helper ceiling & restarts.** Briefs, updates, resumes (including ended
  runs), and carry-ons reach only helpers/task threads with access <= the
  coordinator's saved mode and bind that mode as the run ceiling (blocking
  permission raises until run end; refused resumes mutate nothing). Coordinator
  and helper sessions never stay on a draining runner (single writer for
  `coordinators.json`): handovers mark runs `interrupted`, and the new runner
  auto-carries helpers on (respecting ceiling, 12 h / 10-retry / crash-loop
  caps) or sends one durable restart report. Missing transcripts fail the turn
  rather than starting fresh without the brief.

### Tasks and work items

With `projectTasks` on, each board migrates once at startup
(`coordinator-board-move.ts`) into shared project tasks (projects.md, "Tasks"):
the coordinator uses `list_tasks`/`update_tasks`, and legacy board actions
(`addWorkItem`..`closeLoop`) return an error pointing there (`get`, `update`,
`answer`, legacy helpers, and Needs-you asks remain).

With `projectTasks` off, the local `taskBoard` (`workItems` + `tasks`, states
`todo`/`working`/`waiting`/`postponed`/`ready_to_close`/`done`) uses
`coordinators.addWorkItem`, `updateWorkItem`, `removeWorkItem`, `answerDecision`,
`postponeTask`, `markTaskDone`, `closeTask`, `reopenTask`, and
`addToCoordinator`. `due` accepts `tomorrow`, `date` (9 a.m. local),
`after_task`, or `at` (rejecting past times). Needs-you decisions carry
`taskId`; resolving emits `asks.ticked` (`resolved` indexes, keeping unresolved
indexes) and optional `asksSeq` rejects stale cards.

### Handing a project to its coordinator

Threads hand work to a coordinator via `create_project`/`update_project`
`coordinator: { pool?, model?, effort?, charter?, tasks?, message? }` (<=100
tasks, `tasks: null` refused, paused coordinator/archived project refused) or
`coordinators.start`. Inputs validate before writes/cards; `message` is quoted
data naming `fromThread`, and failed delivery leaves the desk unchanged.

- **Non-escalation card & RPC gates.** Below `full`, handoffs always require a
  user approval card (never auto-approved, even in Auto) showing max access
  across coordinator/resumable helpers and the full brief, refusing on drift and
  binding that access as ceiling. Over thread keys, `start`/`addTask`/`update`
  require `full` (non-coordinator); `pause` and `answer` refuse every thread
  key. Coordinators and helpers cannot hand off to coordinators and are refused
  all `coordinators.*` writes and mutating shell RPCs.
- **Read-only & non-escalation policy** (`runner/src/coordinator-policy.ts`,
  enforced before `full`): Claude `PreToolUse`; Codex read-only sandbox,
  approval refusal, apps/plugins off, all other MCP servers off (verified via
  `mcpServerStatus/list` before start); ACP `session/request_permission`
  verifying names/kinds/MCP identity across frames (refusing disagreement and
  file-edit previews); Cursor `ask`. Hidden helpers show no user cards. Agent
  Archive reads are allowed on Claude and Antigravity (all frames agreeing, no
  config override), excluded on Grok.
