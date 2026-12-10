# Runner protocol (v1)

The app and runner talk JSON-RPC 2.0 over a WebSocket at `ws://127.0.0.1:8797/rpc`, one JSON object per WebSocket text message. Both sides must ignore unknown fields and unknown event types so either can be upgraded first. Times are UTC ISO 8601 strings; IDs are strings. Outbound strings are always valid UTF-8/UTF-16 (lone surrogates are replaced with U+FFFD so strict parsers like `serde_json` and Swift's decoder never reject a message).

**Tolerant decoding & fail-closed boundaries.** Readers keep valid fields and list items when another field or item has the wrong type (`desktop/core/src/wire.rs`, `desktop/core/tests/wire_recovery.rs`). However, identity, routing, and authorization fields fail closed:
- An unreadable identity drops that row.
- A missing login never selects a fallback login or guesses its credential folder.
- Recovery must never change the account used or hide what a Trust action or reply button permits.
- Reply buttons require exactly one readable action object (unreadable actions drop that button); `run` commands and folders stay required and nonempty, whereas remote runners intentionally redact `start`/`send` briefs and destination IDs to empty strings (presses route by owning thread + button ID).
- Decode diagnostics name only types or positions, never values or user text.
- A failed, empty, or partly unreadable local thread list is never evidence of deletion; clients retain prior rows and skip missing-thread cleanup. Remote thread indexes carry `ready`: only a fully readable remote list with `ready: true` may clear removed remote threads (older runners omit `ready` once loaded).

<!-- sections: made by scripts/split-protocol.mjs from the headings below and in docs/protocol/; run it again after adding or renaming one -->
## Where each section is

The rest of the protocol is in docs/protocol/, a file per area. A section is cited by its file and name: `docs/protocol/needs-you.md, "Needs you"`.

It was all this one file once. Work made on that comes across by itself in `tb land`, each edit into the file its section went to; by hand, scripts/replay-over-format.sh does the same (docs/bringing-in-updates.md says how with an older copy of it). Never keep the old file in a conflict: put the edit in its section's file.

| File | Sections |
| --- | --- |
| this page | Ordering and reconnects, Older and newer clients |
| [connection.md](protocol/connection.md) | Auth, Requests (app to runner), Warm start, Models and effort across providers, Notifications (runner to app) |
| [types.md](protocol/types.md) | Types |
| [events.md](protocol/events.md) | Events, Design reviews, Marks: the canvas, Reviews on the phone, Reply buttons |
| [needs-you.md](protocol/needs-you.md) | Needs you, The reply phase, Wait state |
| [updates.md](protocol/updates.md) | Runner updates, Mike's releases, Your changes to the old app, Restarts, App restarts, Handovers, Stopped background work, Stuck background jobs, Background wait loops, Waiting on its own shells, A thread's CLI, Frozen CLIs, A dialog on a Mac's screen |
| [settings.md](protocol/settings.md) | ACP agents, Settings and models, Standing instructions, Shared memory, Explain, Usage history, Pools |
| [hibernation.md](protocol/hibernation.md) | Hibernate in words, Or if inbox empties |
| [threads.md](protocol/threads.md) | Pictures in a message, Videos from the phone, Queued calls, Plan first, Slash commands, Context breakdown, Editing a message, Who started a thread, Who archived a thread, Search, Searching Agent Archive, What Mike last asked, What Mike first asked (taken out), Loose ends, Nested threads, A quiet inbox, Inbox guess, Secrets |
| [patches.md](protocol/patches.md) | Patches, The Convex panel |
| [trust.md](protocol/trust.md) | Trusting a repo's patches, What changed, Trusting a folder's Claude Code hooks, Git used for worktrees and deployment |
| [panels.md](protocol/panels.md) | Highlights, Worktrees, Showing panels, The Browser panel, Pull requests, Connectors |
| [projects.md](protocol/projects.md) | Projects, Tasks, Schedules, Recipes, Habits |
| [coordinators.md](protocol/coordinators.md) | Project coordinators, Tasks and work items, Handing a project to its coordinator |
| [runners.md](protocol/runners.md) | Other runners' threads, Other runners' threads through the backend, Asking another runner, Sharing |
| [moves.md](protocol/moves.md) | Moving a thread to another runner, Sync, Devices |
| [keys.md](protocol/keys.md) | Runner keys, Virtual runners |
| [boxes.md](protocol/boxes.md) | Box keys, Box mode, Sandboxed threads (taken out) |
| [tools.md](protocol/tools.md) | Tools for agents, Agent plugins |
| [outside.md](protocol/outside.md) | Outside content, Lifting the hold, Restrictions while held, Taint & hold propagation |
| [trust-shared.md](protocol/trust-shared.md) | What a trusted patch shares |
<!-- /sections -->

## Ordering and reconnects

- Persisted events for a thread are delivered in gapless `seq` order.
- After reconnect, the app calls `threads.subscribe` with its last `seq`; the runner replays the gap and streams live events. Because deltas sent between `threads.events` and `threads.subscribe` are not delivered, the client initializes streaming items from the subscribe reply's `inProgress` and appends only subsequent deltas.
- `thread.updated` is level-triggered: the latest summary wins.
- Slow consumers may miss transient deltas (replaced by the persisted event); consumers falling far behind are closed with code `4408` and should reconnect from their last `seq`.

## Older and newer clients

Either side may upgrade first, so clients and runners degrade gracefully:

- **Unknown providers, tools & capabilities:** Unknown `provider` strings render under a fallback heading; unknown tool `kind` values read as `other`. Clients read `hello.providers` when present and fall back to built-in Claude/Codex defaults (granting unknown providers no capabilities) on older runners. Cross-provider model/effort mismatches are corrected by the runner (`connection.md`, "Models and effort across providers").
- **Optional RPC families:** Newer clients calling methods absent on older runners (`clis.*`, `connectors.*`, `pools.*`, `devices.*`, `instructions.*`, `usage.*`, `starredModels.*`, `userPrefs.*`) receive `-32601` and hide or degrade that UI cleanly.
- **Optional fields & notifications:** Older clients ignore unknown notifications (`connectors.updated`, `pools.updated`, etc.) and fields (`panelRequest`, `pools`, `poolId`, `waitingForRoom`, `ready`). Clients never auto-open pinned highlights (`show` was retired in favor of Highlights).
