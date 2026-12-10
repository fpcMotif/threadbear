# Runner protocol: Hibernating

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Hibernate in words

`threads.hibernateWhen` and `end_turn.snooze` take natural-language wake expressions (`runner/src/wake-when.ts`). Plain time phrases (durations, weekdays, dates, ISO timestamps, `"tomorrow"`, `"tonight"`, `"at the weekend"`) parse locally with no model call, working offline or without pool room.

Topics, events, and fuzzy phrases hibernate at once (`snoozedUntil: "9999-12-31..."`, `wakeWhen: { said, pending: true }`), then ask the small-jobs `decide` model (`feature: "wake-when"`; private-folder threads send only the user's words) for a time, a topic, or both (whichever fires first wakes). Failed/unreadable answers restore the thread and fail the call. Any snooze, wake, or message clears `wakeWhen`; restarting while `pending` wakes the thread.

- **Topic wakes.** Librarian looks list active waits and confirm matches with a second strong-model check (`Librarian.checkWakes`). User waits wake unread with a `system.note`. Agent waits (`by: "agent"`, never on `ThreadSummary`) wake only once the event has happened (not merely discussed), running a check turn that names the other thread id only if `send_message` allows without a card.
- **Quiet checks & backoff.** Agent checks (topic or latest-time) run quietly (`woke` unset, no unread/push): sleeping, waiting, or archiving stays quiet; any other end, failure, or block (queue, move, ceiling raise per `runner/src/runner/ceiling.ts`) marks unread. Latest-time checks back off ≥ 2x (max 7 d, deadline required) and stop after 3 in a row (Inbox). Unsent `wakeNews` prepends to the next message and clears on the next sleep.

## Or if inbox empties

`threads.update` with ISO `snoozedUntil` and `wakeOnEmptyInbox: true` wakes at that time or when Inbox empties, whichever comes first (`runner/src/inbox-empty.ts`). Persisted and on `ThreadSummary`; user-only (ignored on agent/restart/release/word waits), cleared by sleep/wake/message, refused over `relay.ts`.

Counts non-starred, non-archived, non-hidden threads across local and online `threadIndex` rows in Inbox (`card`, `review`, `needsYou`, `limit`, `done`, unknown) once schedules and remote indexes load. Arms in-memory only after seeing Inbox non-empty while sleeping (resets on restart), settles 10 s (`SETTLE_MS`), and wakes each runner's oldest `snoozedAt` alone (no cross-runner lock).
