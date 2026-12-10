# Quint models of Threadbear's distributed core

Executable models of the protocols where runners, Convex, timers, and restarts meet, modelling real faults (lost answers, same-`attempt` retries, mid-write crashes, stale subscriptions, late timers, update handovers). All invariants (`inv_*`) and code mappings live directly in `spec/*.qnt`.

## Models

| Protocol | File | Main modules |
|---|---|---|
| Schedules: claim lease, `scheduleRan`, `saveSchedule`, cross-runner edits | `schedule-leasing.qnt` | `main_cron`, `main_oneoff`, `*_editor`, `main_disk`, `*_fixed`, `*_small` (TLC) |
| Cross-runner commands: `takeCommand`, `attempt`, 3-hour lapse, handover | `commands.qnt` | `commands` |
| Runner requests: claim, confirm, create, hand back | `runner-requests*.qnt` | `requests`, `requestsNoCrash`, `requestsOnlyReclaim`, `requestsPersistNaive`, `requestsFixed` |
| Thread moves between runners | `thread-moves.qnt` | `threadMovesMain`, `threadMovesSmall` (TLC), `threadMovesHappy`, `threadMovesCrash`, `threadMovesFixed` |
| Worktree slots, spares, borrow, fresh-worktree patch trust (THREADBEAR-3P) | `worktree-trust.qnt` | `worktreeTrust`, `worktreeTrustOwnRepo`, `worktreeTrustNoAgents`, `worktreeTrustFixed` |
| Login pools: failover, blocks, rechecks, sealed login sharing | `login-pools.qnt` | `failover`, `failoverNoRestart`, `failoverFixed`, `share`, `shareFixed` |
| Hibernate, wake-ups, `or-if-inbox-empties` sleepers | `hibernate-wake.qnt` | `main1`, `main1_planned`, `main1_disk`, `main1_starred`, `main2`, `tlc1` (TLC) |
| Shared memory sync: main Mac put, follower pull & reconcile | `memory-sync.qnt` | `put_*`, `pull_*`, `reconcile_*` |

## Running them

Never run `quint verify` (TLC/Apalache) on Mike's M5. Local typechecks and small sims are fine:

```sh
taskpolicy -b quint typecheck spec/thread-moves.qnt
taskpolicy -b quint run spec/thread-moves.qnt --main=threadMovesHappy \
  --max-samples=200 --max-steps=25 --invariants inv_NoLostMessage
```

Run heavy verification on Tinker Desk via `run-checks.sh` (serializes behind `heavy`, logs to `logs/`):

```sh
rsync -a --exclude logs spec/ tinker-desk:/Volumes/TinkerSSD/agent-work/threadbear-spec/
ssh tinker-desk 'cd /Volumes/TinkerSSD/agent-work/threadbear-spec && ~/.local/bin/heavy ./run-checks.sh \
  "tlc memory-sync.qnt put_fixed 1800 inv_OwnerInSync inv_SeqUnique" \
  "APA_SECS=900 apa thread-moves.qnt threadMovesFixed 16 inv_NoLostMessage" \
  "sim thread-moves.qnt threadMovesHappy 20000 40 inv_NoLostMessage"'
```

Traps:
- **Versions:** Quint `0.35.0`, Apalache `0.61.0` (last Java 17 build; TLC uses Apalache's TLA+ export). Apalache 0.61 throws an internal error on `login-pools.qnt` — use sims/TLC there.
- **20 MB IR cap:** `run-checks.sh` strips unused modules with `slim.mjs` before calling Apalache.
- **TLC total maps:** pre-populate sentinel keys (`0`, `""`) from `init` (TLC evaluates both branches of `or`/`if`).
- **Port & SSH:** default Apalache port is `8822` (pass `APA_PORT=8823` for concurrent batches; `run-checks.sh` stops its server before/after). Wrap long SSH batches in `nohup ... > logs/<name>.out 2>&1 &` so disconnects don't drop the `heavy` lock. Rust sims run ~2,000 traces/sec.

## Open findings (deferred)

Earlier high/medium findings have landed with unit tests; these low-risk/rare edge cases remain intentionally open:

1. **Shared memory (`memory-sync.qnt`):** Across a handover, an abandoned put can commit after a newer put (`put_fixedLate` vs API-breaking `put_fixedGen`). *By reading:* transient read error on main `global/`/`memory/` sends `gone`; one permanently refused batch stalls later batches; transient follower read error sets `kept` permanently; unreadable manifest treats synced files as pre-existing.
2. **Commands & runner requests (`commands.qnt`, `runner-requests*.qnt`):** Failed hand-back or stale reclaim can keep a claim for 7 days until pruned (naive claim persistence double-starts; `requestsFixed` models fenced handover). A command taken by a draining process sits `taken` for 3 h and loses ordering. `relay:queueCommand` lacks an idempotency key (retried `send_message` after lost answer delivers twice).
3. **Login pools (`login-pools.qnt`):** F2: restart forgets `ranDry` (wastes 1 turn). *By reading:* non-5h `markRanDry` can shorten `ranDry` (harmless early wake); timed-out share leaves main Mac unaware of follower state.
4. **Schedules (`schedule-leasing.qnt`, by reading):** Toggling sync off, running locally, then turning sync back on overwrites local state with stale backend rows; backward clock jump > cron period can re-fire a slot; cross-runner replans without explicit `timezone` use editor's zone.
5. **Hibernate (`hibernate-wake.qnt`):** B4 (stale words answer applies to newer ask), B1 (turn starts on overdue sleep before timer fires), B2 (one unsaveable thread blocks `or-if-inbox-empties` wakes), B6 ("one at a time" wakes next sleeper if first left Inbox).
6. **Worktrees (`worktree-trust.qnt`):** F3 (unarchive during cleanup + hard crash leaves thread in spare), F5 (crash between checkout and `made` leaks slot), residual F2 (window opening within 2 s after git writes holds `.threadbear`). *By reading:* `keep` caches survive into spares; hold records outlive removed paths; pulling agent-moved `main` in main/borrower checkouts skips tree-id checks.
7. **Thread moves (`thread-moves.qnt`):** Runner-internal `sendTo` (email, child report, wake) can still enqueue onto a packed thread before `moved/`.

## Accepted tradeoffs

- **Commands / requests:** Runner waking past 3 h lapse still applies/settles (phone shows failed -> done); unknown create keeps claim permanently.
- **Schedules:** Unwritable run file + lost record + restart can double-send (D); missed slots collapse to one; failed saves aren't retried.
- **Hibernate:** Two Macs' `or-if-inbox-empties` sleepers both wake; armed set lost on restart; relay refuses `or-if-inbox-empties`; crash between wake and save wakes again (B5).
- **Moves:** Cancel stops at packing; claimed moves have no timer; lost reply pre-switch fails safely.
- **Login pools:** Runs in place if pool has nothing better; unknown reset retries in 30 min (Codex waits for recheck); cross-provider moves are handoffs.
- **Shared memory:** Followers trust pulled rows; multi-page batches settle across pages.
- **Worktrees:** Holds fail closed; 2 s back-dating; unvouched `main` keeps holds; patch JS may spawn programs; Linux watches rather than denies outside thread folder chain.
