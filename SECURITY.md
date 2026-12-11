# Security

## Reporting a problem

Please use GitHub's private vulnerability reporting: **Report a vulnerability** on this repo's [Security tab](https://github.com/mikecann/threadbear/security). Don't open a public issue, and keep tokens, keys and private thread content out of anything you send.

Threadbear is one person's project, so there is no formal timeline. I aim to reply within a few days and fix real issues on `main` promptly. Only latest `main` is supported.

## What Threadbear is, security-wise

Threadbear runs Claude Code and Codex agents on your own machine with your own logins. Everything is built for **one owner per deployment**: you, your machines, your phone and browser, and a Convex backend you deploy yourself, with no other users or tenants.

Agents have whatever access you give them (new threads default to Full access). Threadbear does not sandbox an agent; its job is not to hand anything *more* to code or text you have not chosen to trust.

## What it protects

- **Your Mac from a repo you open.** Project patches (`.threadbear/patches`) and repo Claude Code hooks, commands, skills and env settings never run until trusted; below Full access, agents cannot edit `.threadbear`. Automatic commands (live panels, hooks, worktree setup, moves) use an allowlisted shell subset, disable repo git config, and pin external scripts to approved bytes ([runner/src/patch-trust.ts](runner/src/patch-trust.ts), [runner/src/shell-allowlist.ts](runner/src/shell-allowlist.ts), [docs/protocol/patches.md](docs/protocol/patches.md)).
- **Approved schedule checks.** Automatic checks bind on the host to a hash of the command and every reached file, running with a sanitized `PATH` and no login shell. Self-modifying, JavaScript, or unfollowable checks are refused below Full access, and editing any reached file asks first ([runner/src/schedule-check.ts](runner/src/schedule-check.ts), [runner/src/script-trust.ts](runner/src/script-trust.ts)).
- **Ask and Auto privilege boundaries.** Threads below Full access cannot raise permissions, start or message higher-access threads, add schedule checks, or weaken higher-access schedules without a one-off approval card. Scoped per-thread CLI keys plus process-tree (or Windows job) verification stop token-file or env-wipe escalation ([runner/src/runner/outside.ts](runner/src/runner/outside.ts), [runner/src/rpc-gate.ts](runner/src/rpc-gate.ts), [runner/src/peer.ts](runner/src/peer.ts)).
- **Cross-runner permission modes.** Threads started on another runner keep the requested mode through every hop or fail to start; cross-runner requests arrive on the main Mac at most as Ask ([runner/src/moves.ts](runner/src/moves.ts), [runner/src/cross-runner.ts](runner/src/cross-runner.ts)).
- **"Always allow" on Codex, OpenCode or Cursor.** Binds to the exact command and real folder, and is offered only for plain commands, never shells, interpreters or build/package launchers.
- **Complete approval cards.** Allow runs only what the card displayed (full diffs and plain-English descriptions of Threadbear tool calls); oversized payloads, `__proto__` keys, or edits the phone cannot display whole are refused or desktop-only ([runner/src/tools.ts](runner/src/tools.ts), [runner/src/runner/approvals.ts](runner/src/runner/approvals.ts)).
- **Landing branches (`tb land`).** Format commands from `.git-blame-ignore-revs` replay only when `main` already lists the exact command and config without local toolchain overrides or symlinks; changes to format commands or configs halt and require `--allow-format` ([runner/src/format-replay.ts](runner/src/format-replay.ts)).
- **One Mac from another.** Each extra Mac uses a scoped runner key limited to its own threads, projects, quotas and commands. Cross-Mac inputs and moved threads are validated, capped, stripped of approvals, checks and remote file paths, and arrive on the main Mac at most as Ask ([convex/runnerAccess.ts](convex/runnerAccess.ts), [runner/src/moves.ts](runner/src/moves.ts)).
- **Phone secrets.** Secret answers are sealed to the target runner's public key before leaving the phone, so the backend and other runners see only ciphertext ([runner/src/secrets.ts](runner/src/secrets.ts)).
- **Phone pairing and browser sign-in.** Both use one-time, 10-minute codes (`TBPAIR1_` non-link QR for phones; address-bar-wiped code and confirmation modal for `threadbear://sign-in`) rather than reusable tokens in links; session tokens are stored hashed, expire, and revoke push access immediately ([runner/src/devices.ts](runner/src/devices.ts), [convex/tokens.ts](convex/tokens.ts), [web/src/replace-sign-in.tsx](web/src/replace-sign-in.tsx)).
- **Keys on the wire.** Runner keys go only over `https` (plain `http` on loopback only) and never follow redirects ([runner/src/secure-url.ts](runner/src/secure-url.ts), [runner/src/rpc-auth.ts](runner/src/rpc-auth.ts)).
- **Shared threads.** Public read-only bearer links serve only that thread and its own media through per-request checks; unsharing or deleting revokes access immediately and retires the link permanently.
- **Upstream releases.** Forks accept only `release/*` tags on upstream `main` with a verified SSH signature from a pinned release key (with delayed rotation and revocation), fetched with git config disabled and merged without running release code until approved ([runner/src/upstream.ts](runner/src/upstream.ts), [runner/src/release-keys.ts](runner/src/release-keys.ts)).
- **Supply chain and pinned artifacts.** All GitHub Actions are SHA-pinned; Android release APKs are built without signing keys and signed by a separate SHA-256-verifying job; self-hosted Docker images, box images (OIDC-promoted from `main` with hash-locked Debian snapshots) and the Rust toolchain (`desktop/scripts/rust-toolchain.pins`) are all digest/SHA-256 pinned ([runner/src/box-mode.ts](runner/src/box-mode.ts), [convex/boxImage.ts](convex/boxImage.ts), [runner/test/unit/workflow-pins.test.ts](runner/test/unit/workflow-pins.test.ts)).
- **Cross-lab code reviews.** Reviews run at the reviewed thread's permission level (never higher) and frame diffs and replies as untrusted data.
- **Pinned runner addresses.** The desktop app sends a runner's token only to the host you pinned for it, never one suggested by the backend.
- **Links, files and pictures.** Only `http`/`https` links open directly; other schemes and untrusted files ask first with the full target shown, and malformed or bidi/control-obfuscated URLs are blocked. Desktop routes opens through [desktop/gpui/src/open_gate.rs](desktop/gpui/src/open_gate.rs) (inode + opener recheck, Apple/Google signature checks for Chrome/Simulator; policy in [desktop/core/src/open_policy.rs](desktop/core/src/open_policy.rs), guarded by [desktop/core/tests/open_gate_source.rs](desktop/core/tests/open_gate_source.rs)), writes drafts/data owner-only (`0600`), strips terminal paste control signals, never auto-fetches external reply images, and enforces strict image/SVG decode caps.
- **Desktop web runtime (CEF).** Downloaded on demand and verified by pinned size, SHA-1 and SHA-256 without symlink traversal. Sealed HTML, Mermaid and live pages block network, storage and navigation; live agent scripts run only with Chromium's macOS `InApp` bundle sandbox active ([desktop/core/src/web_runtime.rs](desktop/core/src/web_runtime.rs), [desktop/web/src/preview_rules.rs](desktop/web/src/preview_rules.rs), [desktop/web/src/panel_rules.rs](desktop/web/src/panel_rules.rs)).

## What it assumes

- Your Mac account is yours; other processes running as you are trusted.
- Commits on the `main` your runner follows are yours; the runner builds, deploys and restarts from it.
- Check hosts (`checkHosts`) run tests only. Desktop updates build on another Mac only if listed in `updateBuildHosts`, and staged updates install only from this Mac or a listed build host.
- Convex deploy keys, CLI logins and the main runner key stay on your main Mac; extra Macs connect only through Convex with scoped keys.
- Anyone with a share link can read that thread while sharing is on.

## Shared services

- **Push relay:** run by me for App Store notifications. Sees device tokens and encrypted notification payloads, verifies deployment ownership without following redirects, enforces rate/install caps, and drops installs idle for 90 days. Forks can run their own (`relay/`).
- **Sentry:** release builds only, never thread text. Sends only error class and stack, scrubbed again in `beforeSend` (`runner/src/sentry.ts`) for credentials and secret shapes; full logs stay local in `runner.log`.

## Out of scope

- What a Full-access agent does on your machine, including after prompt injection.
- Issues requiring your OS account, Convex admin access or `main` branch already compromised.
- The marketing site in `site/`, beyond standard web hygiene.
