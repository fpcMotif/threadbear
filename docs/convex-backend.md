# Threadbear's Convex backend

Architecture: the runner owns thread state; Convex mirrors it for the phone, website, and other runners, and queues commands back. Code lives in `convex/` (root `package.json` owns the `convex` dep; `convex/_generated` is committed so `npm run convex:typecheck` runs offline).

For the full phone/website API surface, read `convex/phone.ts` and `runner/src/parity.ts` (and `docs/parity.md`); for runner/box access controls, see `docs/protocol/keys.md` and `convex/runnerAccess.ts`; for backend state machines, see `docs/machines.md` and `docs/lifecycles.md`.

## Local development & tests

- **Env files (gitignored, repo root):**
  - `.env.local` targets the dev deployment (`npx convex dev` pushes there; `npx convex deploy` targets prod).
  - `.env.e2e` targets the local deployment (`http://127.0.0.1:3210`) used by `runner/test/e2e/sync.e2e.test.ts` (passes `--env-file .env.e2e`; skips if absent).
- **Running locally:** run `npx convex dev` at repo root, set `npx convex env set RUNNER_KEY <key>` once, and point a dev runner at it with `THREADBEAR_SYNC_URL` + matching `secrets/convex-key`.
- **Safety:** `./check.sh` forces `THREADBEAR_SYNC=off` so unit/scripted runs never touch a real deployment. Unit tests (`runner/test/unit/sync.test.ts`, etc.) run against a fake deployment.

## Deploying to prod

Do **not** run `npx convex deploy` by hand against prod. `runner/scripts/deploy-backend.mjs` deploys `convex/` and `web/` from a clean `git archive` temp folder whenever they changed since `<data>/backend.json`:
- Uses `<data>/secrets/convex-deploy.env` (`CONVEX_DEPLOY_KEY=`, created with `npx convex deployment token create threadbear-runner --prod --save-env <file>`) and refuses any deploy key that does not match `runner.json`'s `sync.url`.
- Automatically invoked by the runner's updater before building a new runner release, and as step 4 of `deploy-runner.sh` (`--skip-backend` to omit). Supports `--status`, `--dry-run`, `--force`; logs to `<data>/runner/update/backend.log`.
- Handles stepping-stone schema migrations (`convex/stepping.ts`, `convex/migrations.ts`, `runner/scripts/backend-stones.mjs`) automatically when required.

## Operator commands (tokens, push, runner keys)

- **Phone/browser tokens (`convex/tokens.ts`):** only SHA-256 hashes are stored; default expiry 90 days. Normally issued via Mac app (`sync:issueToken`), or via CLI: `npx convex run tokens:issue '{"name":"iphone","days":90}' --prod`. Commands record `issuerTokenId`; revoking or expiring a token drops its pending commands (`sync:dropSenderCommands`, hourly `sync:dropExpiredSenders`) and unlinked device rows.
- **Push diagnostics (`convex/push.ts`, `convex/devices.ts`):** `npx convex run push:test '{"body":"hi"}' --prod`, `npx convex run devices:list --prod`. Direct APNs requires `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC`; otherwise sends through the push relay (`docs/push-relay.md`, `PUSH_RELAY=off` disables). `pushHealth` feeds `tb status` when pushes fail.
- **Presence-gated pushes:** runners report `sync:setPresence` (`HIDIdleTime < 2 min` + app connected). `away` devices hold pushes (`pushHeldAt`) while present and drain on leave or after 3 min without heartbeat (`sync:sendStaleHeldPushes` -> `sync:drainHeldPushes`, 16 rows per batch). Answering/seeing a thread sends a silent `push:clear`.
- **Runner keys & rotation:** secondary machines use scoped keys (`tb runner add <name> --ssh <host>`), never copies of `RUNNER_KEY`. Zero-downtime owner key rotation: `tb runner rotate-owner`, restart the main runner, then `tb runner rotate-owner --finish` (`docs/protocol/keys.md`).

## Backward compatibility (old runners & App Store builds)

Older runners, newer backends, and App Store phone builds from weeks earlier run concurrently:
- **Additive schema & responses:** keep new fields optional; never remove or rename fields an older runner still sends or an older phone still reads until old clients have aged out.
- **Dual-write state fields:** state machines own `<name>State` while keeping legacy string fields readable for old App Store builds (`docs/lifecycles.md`).
- **API version lockstep:** bump `API_VERSION` in `convex/version.ts` and `BACKEND_API_VERSION` in `runner/src/sync.ts` together when clients rely on new behaviour (enforced by unit test). Phone apps gate on `BackendCompatibility.minimumAPIVersion` (ThreadbearKit).

## Secret scrubbing & Full sync invariants

- **Three-layer scrubbing (`runner/src/withhold.ts`, `secret-values.ts`, `redaction.ts`):** withholds secret-bearing tool calls, masks known `.env`/`secrets/` values, and applies pattern rules on **both** runner (`ConvexSync.post`) and backend (`convex/redaction.ts`, kept byte-identical by unit test).
- **Scrub before cutting (`runner/src/safe-cut.ts`):** titles, previews, wake notes, and truncated text must never slice through a secret before redaction runs.
- **Commands are not scrubbed in flight:** user messages from phone/remote Mac arrive as typed, then command text is dropped once completed/failed.
- **Re-scrubbing existing rows:** bump `SCRUB_RULES_VERSION` and run `node runner/scripts/scrub-stored.mjs` (dry-run by default; `--apply` mutates; prints IDs/counts only). Scrubbing is never a guarantee — leaked keys have already reached AI providers and Convex backups, so rotate them.
- **Full sync (`sync.full`, off by default):** `tb settings full on|off` or Settings > Phone & browser > Full sync. Stores scrubbed tool outputs/inputs/diffs in separate `eventBodies` rows (30-day TTL via `pruneBodies`), never inside `messages`, so list queries don't pay read I/O for them. Tool screenshots remain on the runner and upload on tap for 24 h. Pasted pictures sync by default (cannot be scrubbed; disable via `sync.pastedPictures: false`). On-device Apple Intelligence `secretCheck` is opt-in, observation-only, and may only ever withhold (never clear) untrusted output.

## The 7 read rules

Convex charges read bandwidth for whole documents. Every new query, mutation, or client subscription must obey these rules:

1. **Keep large output out of list rows.** Put tool bodies/diffs in their own table (`eventBodies`) fetched once by `seq`, never in `messages` or `threads`.
2. **Events are immutable:** subscribe only to a tail of 20–30 rows, fetch older pages once, and cache on the client (if a tail jumps past cached seqs, reset rather than leaving a hole).
3. **Incremental thread lists:** subscribe to rows changed since a timestamp with tombstones (`threadIndexSince`), never the whole inbox.
4. **No streaming writes:** never write token deltas to Convex — batch finished events only.
5. **No startup scans or automatic backfills:** runners track what was already sent locally (`sync-sent.json`) and only backfill on explicit request.
6. **Drop subscriptions when hidden:** clients tear down live queries when backgrounded/hidden.
7. **Compare before writing:** skip mutations on thread changes when synced fields haven't changed.
