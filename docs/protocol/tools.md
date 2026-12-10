# Runner protocol: Tools for agents

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Tools for agents

Every CLI knows its thread via the `threadbear` MCP server
(`runner/src/threadbear-mcp.ts`, bound to the calling thread) and environment
variables. See `runner/src/threadbear-mcp.ts` for tool schemas,
`runner/test/unit/mcp-compat.test.ts` for resumed-session argument compatibility,
and `runner/src/experiments/memoryVault.md` for `remember`/`propose_rule`
(excluded from coordinators/helpers).

**Framing and self-protection.** Tools invoke the same runner methods as RPCs
(`create_thread`/`send_message` return `-32020` once a restart starts).
Cross-thread and new-thread first messages start with one line
`[Sent by the agent in the thread "<title>" (<id8>)]` (optional `subject` bold
on line 1, asterisks stripped, <=120 chars); `move_thread`'s `then` uses
`[Sent by the agent before moving to <folder>]`. Neither counts as user input
(drawn as folded agent cards; reviews stay open; waiting login switches are not
preempted; labeled as agent in `read_thread`/handoffs). `delete_thread` always
asks approval, even on `full`. Below `full`, mutating/external tools (`pin`,
`show_options`, `show_panel`, etc.) ask; `NEVER_ASK_TOOLS` (`end_turn`,
list/read tools, `unpin`, `ask_secret`) never ask. No tool (nor `tb` in a
thread) can delete, interrupt, snooze, or archive its own thread. Runner
restarts are RPC-only (`runner.restart`).

**Raising access.** Below `full`, any call that could run or mutate work at
higher access (`ask` < `auto` < `full`) puts up `approval.requested` (`["allow",
"deny"]`) regardless of CLI/Auto rules: raising thread/schedule mode;
creating/scheduling above caller's mode (or on another runner above `ask`;
thread keys refuse the same); messaging, moving, scheduling, or renaming
(`title`, refused in `tb` too) a higher-access thread; joining one to a project
or editing `title`/`goals`/`state`/`notes`/`folders`/`links` of a project
containing one; moving a checked-schedule thread; editing a higher-access or
checked schedule; setting any `check`; or lowering a higher-access thread's
mode. Effective access (`Runner.accessOf`) is max(saved mode, running turn
mode). No-op mode writes are omitted; omitted `permissionMode` inherits caller's
mode. Caller mode re-verifies before mutation and on save (Convex schedules start
paused in `schedule-activating.json` and resume only after verification);
lowering while waiting refuses. Card-less `update_project` still caps brief
ceilings (projects.md, "Brief ceilings"). Cards resolve folder symlinks and
re-verify on approval (symlink project folders cannot join higher-access threads
via cards); `join_project` shows the full brief and refuses on drift;
`update_project` separates current `{ title, id }` from proposed `title`;
arguments >16 KB refuse without truncation. Denial, expiry, or user input aborts.

**Remote threads.** Under an owner key, `list_threads`, `read_thread`,
`send_message`, `interrupt_thread`, and `update_thread` (snooze/wake/archive/
unarchive, `archivedBy: "agent"`) reach remote runners via Convex relay
(`remoteThreads.list`, `threads.*`; `move_thread`/`delete_thread` name the
owning runner). Draining runners proxy remote calls to primary (`forTools: true`).

**Environment variables** (captured at CLI start; `bin/` prepended to `PATH` via
`<data dir>/runner/current/bin` for Unix releases or own `bin/` from
source/Windows):

| Variable | Value |
|---|---|
| `THREADBEAR_THREAD_ID` | Calling thread ID |
| `THREADBEAR_HOME` | Runner data dir for `tb` (agents may repoint at dev runner) |
| `THREADBEAR_RUNNER_HOME` | Runner data dir for self-restart guards (immutable) |
| `THREADBEAR_RUNNER_VERSION` | Runner version at CLI start |
| `THREADBEAR_MEDIA_DIR` | `<data dir>/threads/<id>/media` (sole source for shared images) |
| `THREADBEAR_NODE` | Node binary running the runner (`runner/scripts/find-node.sh`) |

**Handoff nudges.** Once per turn (`thread:<id>` only), `end_turn` nudges on
unhandled handoffs (`handoffNudge`), unmessaged linked waiting threads
(`settledElsewhereNudge`), or unarchived peer-messaged `needs: "nothing"` turns
(`settledHereNudge`), and `schedule_message` nudges against unstarred local
one-off `new_thread` schedules (`scheduleHereNudge`). Archiving over an unread
reply to the user (`KEEPS_ANSWER`) is always refused.

## Agent plugins

Local [agent-plugins.org](https://agent-plugins.org/) v1.0.0 folders
(`runner/src/agent-plugins.ts`, Settings > Plugins; schemas in
`runner/src/protocol.ts`, `runner/test/unit/rpc-registry.test.ts`):

- `plugins.list` returns `{ enabled: true, plugins }` (`trustState`:
  `"not-needed" | "untrusted" | "changed" | "trusted"`).
- `plugins.add` validates v1.0.0 (`plugin.json`, `skills/`, `mcp.json`);
  skills-only start enabled, MCP-declaring start disabled until trusted.
- `plugins.trust` hashes `mcp.json` + referenced local files (SHA-256) and
  enables unless `enable: false`; edits set `"changed"` and stop MCP injection.
- `plugins.setEnabled` refuses invalid/untrusted/changed; `plugins.remove`
  unlinks managed skill symlinks and drops from `agent-plugins.json`;
  `plugins.reload` re-syncs disk. `plugins.updated` broadcasts `plugins.list`.
- **Access:** `plugins.list` is readable by thread callers (`rpc-gate.ts`); all
  mutating `plugins.*` refuse every thread caller (even `full`). Read-only
  project coordinators never receive plugin MCP servers.
