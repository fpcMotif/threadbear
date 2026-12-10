# Lifecycles and state machines

Backend lifecycles live on `@convex-dev/state-machines` (vendored in `vendor/`), catalogued in `convex/machines.ts`, generated into [docs/machines.md](machines.md) (`npm run machine-docs` in `runner/`), and rendered on the website's `/machines` page. ESLint enforces `mikecann-lint/status-on-state-machine` on `convex/` so new lifecycle fields go through a machine.

## Threadbear's `@convex-dev/state-machines` conventions

Every backend machine follows two Threadbear-specific rules:

1. **Dual-write legacy string fields for old clients.** The App Store iPhone app, website, and older runners read `state` as plain strings (`phone:command`, `phone:waiting`, `relay:commandState`, `moves:moves`). A machine stores its `{ kind, ... }` union on its own field (`commandState`, `moveState`, `requestState`, etc.) and updates the legacy string field in its effects so existing responses and indexes keep working.
2. **Two-step stepping-stone deploys for existing tables.** Deployments self-upgrade from arbitrary past commits via `runner/scripts/deploy-backend.mjs`, and forks may carry local schema edits. Convex rejects deploying a required field over unbackfilled rows. When adding a machine to an existing table:
   - Mark the field `requiredUnlessStepping`, register the backfill in `convex/migrations.ts`, and list its name in `convex/migrations.json`.
   - `runner/scripts/backend-stones.mjs` deploys the target commit twice: first with `convex/stepping.ts` selecting the backfill (field optional, machine disabled, handlers returning "try again in a minute"), runs `migrations:run` to completion, then deploys the final tree with the field required and machine live.
   - Brand-new tables (`boxes`, `relayRegistrations`, `artifactAccessRequests`) need no stepping stone.

**Auth & timers:** public/internal functions still use Convex's standard builders, verify the caller's key or token themselves (`ctx.auth` is unused), and then send role events to the machine. Crons sending `server` events or purging rows use the catalog's `internalMutation`. Store absolute deadlines (`askBy`, `giveUpAt`) in state data when backfilling in-flight rows so timers preserve their original expiry.

## Still to do (backend)

| # | Lifecycle | Stages | Notes | Size |
|---|---|---|---|---|
| 1 | `uploadTickets`, `phoneUploads`, `relayUploads` (`usedAt`, `claim`) | issued, claimed, finished or refused | Sound; three copies of the same claim/finish pattern could share one machine. | S |
| 2 | `storageOwners.attachedAt` | unattached, attached, deleted | None found. | S |
| 3 | `tokens.revokedAt` / `expiresAt`, `pairingCodes.usedAt` | issued, used or expired; live, revoked or expired | None found. | S |
| 4 | `runnerKeys.revokedAt` | live, revoked | None. | S |
| 5 | relay `installs` (`relay/convex/relay.ts`) | registered, active, expired, registered again | Rotation race already handled on backend side (`relayInstallMachine.ts`). | S |

**Deliberately not machines:**
- Simple TTL/tombstone markers (`messages.pagedAt`, `heldPictures.at`, `eventBodies.at`, `threadTombstones`, `threadGone`, `scheduleGone`).
- Runner-mirrored state (`threads`, `threadIndex`: `status`, `archivedAt`, `starredAt`, `view`, `schedules.claim`, `threads.pushHeldAt`) — the runner owns truth.

## On the runner

Runner lifecycles use plain TypeScript discriminated unions with a single transition module enforced by unit tests (no runtime library): `place.ts`, `reply-phase.ts`, `cli-session.ts`, `slot.ts`, `worktree-runtime.ts`, `borrow-machine.ts`, `command-intake.ts`, `relay-overrides.ts`, `adapters/acp/turn-watch.ts`, `land-machine.ts`, and `net-wait.ts`.
