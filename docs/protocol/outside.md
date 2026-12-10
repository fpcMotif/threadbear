# Runner protocol: Outside content

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Outside content

Untrusted external input (such as inbound email) reaching an unattended agent is a prompt-injection entry point. When the runner starts or wakes a thread on outside content (`QueuedSend.outside`, e.g. `"email"`), the thread is marked on its record and summary with `outside: { source, since, savedMode? }` (`savedMode` is set when the hold caps the thread below its saved `permissionMode`) and `outsideAt`.

### Lifting the hold

The hold stays active until either:
1. A message written by the user reaches the thread's agent (from any app, or a `show_options` review answer; never a slash command, a `notOwner` thread-key send, a runner follow-up, or a plan's Go ahead). If queued behind a running turn, it lifts the hold when dispatched to the agent, not when queued.
2. The user explicitly selects **Full access** via `threads.update({ permissionMode: 'full', liftOutsideSince? })` (never `byAgent`). While an outside-held turn is active (`starting`, `running`, `waiting`) or outside content is queued, `liftOutsideSince` must match the current `outside.since`, and the desktop app confirms via an alert dialog first.

Lowering `permissionMode` while held updates the saved mode for after the hold lifts.

### Restrictions while held

- **Permission & ceiling cap:** Claude runs on at most Auto (a live CLI is replaced so a CLI started on Full never reads outside content); Codex runs read-only. `ThreadSummary.permissionMode`, `accessOf`, and outbound ceilings reflect the held mode, preventing messages or spawned threads from reaching Full access without approval.
- **External MCP send/drive tools (Claude):** MCP tool calls whose name indicates sending, posting, replying, publishing, forwarding, sharing, inviting, commenting, submitting, modifying calendar/issues/PRs, or driving another app/browser (clicking, typing, navigating) force an approval card via PreToolUse hook even on Auto (draft-creation tools do not; `send_draft` does). These cards cannot be answered by the card reviewer or always-allowed. Subagent calls follow the same rule.
- **Threadbear tools & thread key:** State-changing or cross-thread tools (`send_message`, `create_thread`, `schedule_message`, `update_schedule`, `delete_schedule`, `move_thread`, `update_thread`, `interrupt_thread`, `delete_thread`, project tools, `update_tasks`, `pin`, `show_options`, `show_panel`, `wait_for_app_restart`) ask on a card (`outsideAsks`). Read-only or single-thread tools (`end_turn`, `read_thread`, `list_*`, `read_project`, `unpin`, `ask_secret`, `add_button`, `remember`, `propose_rule`) do not. The thread's key is restricted to `GATED_READS` (`runner/src/rpc-gate.ts`).
- **Codex never auto-starts on outside content:** Because Codex runs MCP tools without prompting even when read-only, the runner never starts a Codex turn on outside content automatically. Inbound mail/messages are held (`heldMail` / `holdForOwner`) for the user's next message (re-evaluated just before dispatch after pool failover or account switches). On Claude, held mail goes in with the next user message or starts a held turn if another trigger runs.
- **Reviews, librarian & reading:** The card reviewer never answers a held thread's cards. Cross-lab review uses Claude alone in a held review thread. The librarian skips held threads until the user writes. `read_thread` flags `held back: …` in its header so other agents treat its text as untrusted.
- **Transcript notes:** Setting or lifting the hold emits a `system.note` with `outside: true`, which is mirrored to all clients and never folded into work groups.

### Taint & hold propagation

- **Active hold propagates:** Any thread, schedule, `send_message`, `tb send`, `move_thread` `then`, report, `waitFor` reply, topic wake, coordinator brief/report, or message carrying a held thread's `[Sent by the agent in the thread ...]` header propagates `outside` to the target thread. Replies from a held or unverified remote thread propagate `outside` via mirrored notes (`holdOfNote`), failing closed across truncated gaps until the user writes there. Draining handoffs preserve `outside` (monotonically: only ever holding back).
- **Permanent schedule & button taint:** A schedule or reply button created or modified by a held thread holds back every future run or press even after the authoring thread's hold lifts.
- **Not owner input:** Messages from a held thread are never treated as user input (`fromMike`), never decline open cards or steer turns, and queued messages arriving with a moved thread never count as owner input.
- **Persistent memory taint (`outsideAt`):** `outsideAt` remains after the hold lifts; anything the thread (or threads/schedules it spawns) saves to memory is treated as an unapproved offer (`threadTaint`). Scheduled email digests start on Auto and held back; threads started to act on an explicit standing decision start on Auto and carry `startedBy` taint without the active hold.
