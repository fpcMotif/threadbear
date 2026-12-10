# Runner protocol: Threads and turns

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

Wire shapes (`SlashCommand`, `ContextUsage`, `ArchiveHit`, `ArchiveThread`, `ArchiveItem`, `ThreadSummary`) live in `runner/src/protocol.ts` (`runner/test/helpers/protocol-check.ts`); RPC/Convex schemas live in `runner/test/unit/rpc-registry.test.ts` and `convex/schema.ts`.

## Pictures in a message

`[Picture N]` in `text` of `threads.send`, `threads.create`, or `threads.edit` (and `user.message`, including per-ask boxes) references `images[N-1]`. Runner interleaves each image right after its first marker (Claude image blocks; Codex `localImage`), keeping markers in text; unreferenced images precede text, invalid/duplicate markers stay literal, and whitespace-only segments between images are dropped (Claude rejects blank text blocks). Image-only sends use `text: ""`. Unless `sync.pastedPictures: false`, pasted images sync to Convex as `src: "picture:N"`.

## Videos from the phone

`phone:send` and `phone:create` take `videos: { chunks: Id<'_storage'>[], name?: string }[]` alongside `images` (≤ 6 combined). Phone compresses to H.264 MP4 (metadata stripped) and uploads via `phone:imageUploadUrl` / `/phone/upload` in 1 chunk (≤ 10 MB) or ≤ 12 chunks of ≤ 9 MB (≤ 24 video chunks/command). Runner downloads to `inbox/`, validates bytes via `readVideoInfo` (`video/mp4` or `video/quicktime`, ≤ 120 MB), saves to `media/`, substitutes `[Video N]` (or appends) with backticked path, records `videos` on `user.message`, and syncs ≤ 10 MB videos to `replyImages` (`src: "video:N"`). Convex `commandFiles` chunks delete on completion, cancel, expiry, or lapse.

## Queued calls

Claude-only batching: while one approval waits, `approval.queued` streams subsequent unsettled calls in the same reply expected to ask (Ask: edits, writes, commands, web fetches, other-server tools; Auto: code-file edits; Full: always-ask tools; excludes non-asking threadbear tools, questions, plans, oversized calls, or `__proto__` keys).

- **Answering & isolation.** `approvals.respond` takes `queued` (`allow` | `deny` per call; omitted calls ask individually; no Always allow for queued entries). Pre-allowed calls run without cards; pre-denied calls fail in `PreToolUse` even if a rule/classifier would pass them. Remote Macs and phone omit `queued`. Cross-runner start requests (`threadbear.start_thread`, answered via `requests.answer`) never accept `approval.queued` and stay out of other cards' queues; an `approval.requested` reusing an active id replaces only a waiting non-start-request card and never mutates an answered one.

## Plan first

`permissionMode: "plan"` runs read-only planning (Claude plan mode; Codex experimental plan mode + read-only sandbox) and saves `modeBeforePlan` (restored on approval; `full` if unset). `plan.proposed { itemId, text }` emits from Claude's `ExitPlanMode` (paired with an allow/deny-only `approval.requested` sharing `itemId`) or Codex's `plan` item. `plans.approve` (or `allow` on Claude's card) restores mode and emits `plan.resolved` (`go`), continuing Claude's turn or sending `"Go ahead with the plan."`; user text or `deny` emits `revise` and stays in `plan`. Subsequent `plan.updated` steps fill the card's checklist.

Mirrored rows carry `plan: true` (≤ 24,000 chars; runner keys get an 80 KB cap in `convex/sync.ts`) and `planDecision` (`go` | `revise`). Claude's mirrored card carries `planSeq` so the phone binds only to that exact plan row, and `remoteCardShowsAll` omits Allow so remote clients only Revise/Deny (`plans.approve` stays local).

## Slash commands

Messages starting with `/<name>` (`/[A-Za-z][A-Za-z0-9._:-]*(?:\s|$)/`; paths like `/Users/mike` excluded) dispatch in `runner/src/slash-commands.ts` (fixtures: `shared/cases/slash-commands.json`). Both providers map `/model` and `/effort` to persistent `threads.update`. Claude forwards other commands/skills to the CLI and notes terminal-only ones (`/help`, `/rewind`, `/resume`, `/login`, `/logout`, `/permissions`, `/exit`, `/quit`, `/clear`). Codex maps `/compact` (`thread/compact/start`), `/review` (`review/start`), and `/<skill>` (`skills/list`), answers `/clear`, `/new`, `/status`, `/context`, `/cost`, `/usage`, and terminal commands locally, and forwards others as text. Runner-answered commands run as synthetic turns (`turn.started`, `system.note`, `turn.completed` with no needs), queue behind active turns, and skip preambles. `threads.commands`, `folders.commands`, and `phone:slashCommands` return `SlashCommand[]` (10 min cache per login+folder; `userOnly: true` hidden mid-message).

## Context breakdown

`threads.contextUsage` (on-demand only, never polled) queries a live Claude CLI via `getContextUsage` (20 s timeout) and caches `ContextUsage` in `thread.json`; `live` indicates an active CLI (idle CLIs exit after 30 min and are not started). Clears on `/clear`, login/provider move, or rewind edit. Codex returns `{ live: false }`; remote relay refuses (`-32000`). Clients ignore unknown fields/kinds and draw unknown ids last in grey.

## Editing a message

`threads.edit { threadId, seq, text, images?, stopBackground? }` rewinds to a user-sent message (`origin` absent or `"phone"`) that started its own turn and is not already rewound (`-32602` otherwise):

1. Interrupts any active turn, drops later queued messages, and releases the CLI; active `background` jobs return `-32050` (`data.background`) before mutating anything until re-sent with `stopBackground: true`.
2. Cuts native history (Claude `resumeSessionAt` before `turnId`; Codex `thread/revert` with `beforeTurnId`; `-32602` if predating native session; first message opens a fresh session with handoff note).
3. Undoes files via Claude checkpoints (`how: "checkpoint"`) or reverse `edit.diff` (`how: "diffs"`), listing in `failed` drifted files, symlinks, hard links, FIFOs, files > 16 MB, data-dir paths, and moved diffs; shell changes are never undone.
4. Appends `thread.rewound { fromSeq, toSeq, files }` and starts a turn (`user.message { editOf: seq }`), clearing cut asks/reviews/panels. Readers skip cut ranges while `threads.events` keeps raw history; later edits can cut further back.

## Who started a thread

`ThreadSummary.startedBy` marks non-user creators (`tool`, `thread`, `schedule`, `librarian`, `runner`; unknown `kind` degrades to absent). Thread RPC keys stamp their own `threadId` and cannot spoof `schedule`/`runner`. `end_turn.byline` replaces `why` (dropped without `startedBy`). `schedule-authors.json` tracks schedule `scheduledBy`/`editedBy` locally for tainting (`runner/src/memory-vault.ts`).

- **Access ceiling (`runner/src/runner/ceiling.ts`).** Thread/schedule-started threads persist `scheduleStartCeiling` (creator's mode, or new mode if user-approved or relayed). Raising `permissionMode` above a message's ceiling is refused while unstarted (`Session.unstarted`), including plan approval; if raised before delivery, the message is withheld into Needs you (`system.note`). Incomplete/interrupted turns keep ceilings on `carryCeiling`/`interruptedCeilings`.

## Who archived a thread

Records `archivedBy`: `"mike"` (default), `"agent"` (`update_thread`, `end_turn.archive`, in-thread `tb archive`), or `"threadbear"`. Optional user-only `archiveVerdict` (`worked`, `didntWork`, `notNeeded`; relay/`phone:update` accept only these) is reported while `archivedAt` is set.

## Search

`threads.search`, `list_threads`, and `phone:search` match title, `preview`, and `keywords` (≤ 20 lowercase words, ≤ 200 chars; librarian looks + idle 15-thread sweep every 2 min, skipping private folders). `phone:search` with `everywhere: true` searches all sections plus Convex's `messages.text` index.

## Searching Agent Archive

Under experiment `archive`, sidebar search runs `agent-archive search --json` and `read --json` (20 s timeout; no runner credentials; nothing synced to Convex). Returns `{ hits: [], off: "experiment" | "not_installed" }` when off/missing, deduplicates active Threadbear threads, opens unlinked hits read-only via `archive.read`, and injects `agent-archive` MCP into Claude/Codex sessions.

## What Mike last asked

`ThreadSummary.asked` (mirrored to `threads`/`threadIndex`) holds the latest user-written message (excluding runner, schedule, agent messages; review replies serialize notes or `"Picked <title>"`) as one line ≤ 140 chars for sidebar tooltips.

## What Mike first asked (taken out)

Retired `ThreadSummary.request` (one-line first user message) is no longer emitted by runners and is ignored by clients. Legacy records and Convex `threadIndex` rows may still carry it (capped at 400 bytes), unread.

## Loose ends

`runner/src/loose-ends.ts` / `runner/src/runner/loose-ends.ts` check completed `needs: "nothing"` turns (not self-archiving) and recheck on actions, subscribe (5 s throttle), child completion/archive, and job changes. `ThreadSummary.looseEnds: { seq, ends, at }` (`ends: []` clean; unknown `kind` renders as `text`) reports `unlanded` (worktree commits off `main`), `uncommitted` (worktree status or thread-edited files in shared repos), `unpushed` (non-worktree commits off all remotes), `unmerged` (≤ 3 `origin` branches off `origin/HEAD`, checking `gh pr list` on `origin` and fork `upstream` from a temp dir, ≤ 6 lookups; all git uses `untrustedGit`), `thread` (unarchived active/waiting children), `scheduled` (≤ 3 future schedules), and `running` (≤ 3 live CLI jobs, ≤ 100 chars cut safely). Synced while done card stands; remote relay attaches only when `cardTurn` matches.

## Nested threads

Experiment `nestedThreads` (`runner/src/runner/nested.ts`) nests non-detached local threads (`startedBy: { kind: "thread", threadId }`) one level under their top unarchived starter in desktop's sidebar (`create_thread.nested` defaults `true` → `detached: false`; `threads.update.detached` toggles). Groups sort by most urgent member (Inbox > Running > starter's section), auto-expand when a child waits, and fold archived children into `"N finished"`. A child's `send_message` to its idle starter is held (`heldReports`, persisted) while siblings work, then delivered combined (or immediately on failure/stop, user message, or `waitingOn` end); each keeps hold-time access `ceiling` and is withheld into Needs you if raised above it without a matching sender (`runner/src/runner/ceiling.ts`).

## A quiet inbox

`runner/src/runner/quiet-inbox.ts`: a non-detached helper (`startedBy.kind === "thread"`) finishing for good (`needs: "nothing"`, empty `next`, nothing queued/running/waiting/lab-reviewed, not self-archiving/snoozing/waiting, untouched by user — no post-first message, star, or `keptOut`) auto-archives (`archivedBy: "threadbear"`) when free of loose ends, pinned previews, pending panels, or generated media/visuals. If only child `thread` loose ends remain, the last child finishing/archiving triggers `recheckStarter` and archives it. User threads join only under `Settings.quietInbox` (Inbox guess).

## Inbox guess

`runner/src/runner/inbox-guess.ts` (`Settings.quietInbox`, off by default) judges finished user done cards for `skip` (auto-archive) vs keep:

- **Hard keeps (no model):** Any loose end, pinned preview, pending panel, generated media/visuals, pending-step follow-up, or unseen earlier done-card answer since the user's latest message (`lastSeenSeq` below it, not archived since).
- **Model & guards:** Strong model (`models.generate`, Opus or Codex fallback — Haiku/Grok/OpenCode never auto-archive) scores data-tagged inputs; stored on record (`inboxGuess`, never summary) and logged to `<home>/inbox-guess.jsonl` (`guess`, `quiet`, `wrongHide`, `revive`). Startup/handover catches up done cards within 1 h (`GUESS_CATCH_UP_MS`). Auto-archives (`archivedBy: "threadbear"`, summary `quietlyArchived: { at, why }`) unless starred, `keptOut`, `detached`, a lab review, waiting on a design review, `X bookmarks`, or already seen (`lastSeenSeq >= seq`), re-checking settle guards first.
- **Undo:** `threads.update { archived: false, verdict: "shouldHaveShown" }` (or `tb unarchive --wrong-hide`) unarchives, sets `keptOut`, and logs `wrongHide` (relay drops verdict; `phone:update` takes only `{ unarchive: true }`).

## Secrets

`ask_secret` (`label`, `reason`, `placeholder?`, `timeoutMinutes?` default 10 / max 60) collects secrets without putting values into chat, events, summaries, mirror rows, logs, or errors. The agent receives only an owner-only file path under `<home>/secrets/asked/` (0600 in 0700 dir) plus `<file>.askpass` (0700) for `SUDO_ASKPASS`/`SSH_ASKPASS`/`GIT_ASKPASS`; files and helpers expire after 24 hours (swept at startup and hourly).

- **Event & local answer.** `secret.requested { approvalId, itemId?, label, reason, placeholder? }` acts as a pending approval (`waiting`, Inbox; user message declines; Stop/restart expires; closed by `approval.resolved` with `answered` | `deny` | `expired`, never `message`). Local/tailnet `secrets.answer { threadId, approvalId, secret?, decline? }` rejects empty/whitespace values (`-32602`) and writes the file before resolving.
- **Phone answer (Convex E2EE).** Runner holds an X25519 key pair (`secrets/secret-box.key`, 0600, created on first use). Mirrored `pendingApproval` carries `{ approvalId, kind: "secret", label, reason, placeholder?, key }` (`key` = raw X25519 public key, base64). Phone calls `phone:secret { token, threadId, approvalId, sealed?: { epk, nonce, box }, decline?: true }`, queuing a `respond` command (`secret: true`); `sync:finishCommand` always strips `sealed` whether opening succeeded or failed.
- **The seal.** Phone creates an ephemeral X25519 key (`epk`), agrees a shared secret with `key`, derives a 32-byte key via HKDF-SHA256 (`salt = epk ‖ key`, `info = "threadbear secret v1 <approvalId>"`), and encrypts with AES-256-GCM using a random 12-byte `nonce`; `box` is ciphertext followed by the 16-byte tag (all base64). Binding `approvalId` in HKDF `info` prevents replay onto another card.
- **Trusting the key.** Both `runnerId` and `key` arrive through Convex (where the owner key can write any runner's row), so the phone trusts neither from a card alone:
  - Seals only to a `runnerId` whose public key is already pinned in the phone keychain (per deployment) from a pairing link (`devices.pair` embeds `key=<runnerId>:<raw-X25519-base64>`). Every pairing link (Camera, scanner, clipboard, paired or expired) prompts explicitly (`"Pair with <host>?"`) noting whether trusted Macs change; Cancel keeps existing pins.
  - Unknown `runnerId` or changed `key` is refused and never auto-pinned (legacy pre-rule pins remain valid). Deleting `secret-box.key` or changing `sync.runnerId` requires re-pairing from that Mac.
  - Phone also pins each `threadId`'s first-seen `runnerId` in keychain (on list load or trusted secret card) and refuses secret cards if `runnerId` changes, as handovers preserve `runnerId`.
