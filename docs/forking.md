# Forking Threadbear: what to change and what to take out

Everyone runs their own fork (README, `scripts/setup.mjs`). For a fork
that just runs Threadbear and takes Mike's releases, there's nothing to
change: setup makes your own Convex deployment, pins Mike's release key
and points `upstream` at `mikecann/threadbear`. Read on if you want to
publish your own build (your own App Store app, your own crash reports,
your own releases for others) or take features out.

## 1. What's Mike's, and where

These only matter if you ship your own build to other people. Leave them
alone otherwise: several are checks that keep a fork *from* acting as
Mike's copy (reporting to his Sentry, uploading his debug symbols).

| What | Where | Notes |
|---|---|---|
| Mike's repo checks | `runner/src/sentry.ts` (`MIKES_REPO`), `runner/src/checkup.ts` (`MIKES_REPO`, and `CHECKUPS_REPO` and `CHECKUPS_DISCUSSION`, where check-ups go), `runner/src/update.ts` (`MIKES_REPO`), `runner/src/swift-changes.ts` (`MIKES_REPO`), `runner/src/push-failing.ts`, `desktop/core/src/app_update.rs` (`is_mikes_repo`, which `desktop/gpui/src/crash_reporting.rs` asks), `desktop/scripts/make-bundle.sh` (records the origin the app checks), `desktop/scripts/film.sh`, `scripts/setup.mjs` (`MIKES_REPO`), `scripts/verify-mac-archive.sh`, `scripts/record-self-hosted-install.sh`, `runner/src/upstream.ts`, and the CI repo guards in `.github/workflows/desktop.yml`, `.github/workflows/guards.yml`, `.github/workflows/lint.yml`, `.github/workflows/mac-release.yml`, `.github/workflows/runner.yml`, `.github/workflows/structure.yml`, `.github/workflows/xcode-26.yml` | Crash reports only happen when `origin` is `mikecann/threadbear`, so a fork never sends them. Check-ups go the other way: only from a fork, and only after its user says Send on the draft. setup.mjs uses it to tell a fork from a clone and to set `upstream`. Point these at your repo only if you want your copies to report to you, or others to follow your releases. |
| What's new page | `runner/src/changelog.ts` (`CHANGELOG_SITES`), `site/scripts/changelog.mjs` (`changelogFeed`) | A fork's Updates panel shows the cards from Mike's What's new page for the releases it hasn't brought in, read from threadbear.mikecann.app/changelog.json. Only an upstream listed there has a page, so a fork of your fork shows plain notes, unless you add your repo and a site that serves the same `/changelog.json`. |
| Release signing key | `scripts/release-signers`, `scripts/release-keys-revoked` | Mike's public SSH key, and any he has revoked. Setup pins the key into each install's data folder, and only release tags signed with it, on upstream's main, count as upstream releases; a signed release can add a key (after a week) or revoke one (runner/src/release-keys.ts). Replace it with your own if others will follow your fork; `releases.publish: true` and `releases.signingKey` (a key file) in your runner.json then make your runner tag them, with plain-words notes written from the commits by the small-jobs pool (Opus first, then Codex). A Secure Enclave key's handle works there too: it asks for Touch ID on each signature, only while you're at the Mac with it unlocked (or at once, from `tb updates publish`), and each signature is checked against `scripts/release-signers` before the tag is pushed (`releases.signingProvider`, `/usr/lib/ssh-keychain.dylib` unless set). With `releases.delegate: true` as well, releases are signed by a weekly key that key certifies, so they go out while you're away; it asks for Touch ID about once a week to renew it, and starts a starred thread if that's due and you haven't been at the Mac (`runner/src/release-delegate.ts`). |
| Sentry DSN | `runner/src/sentry.ts`, `desktop/core/src/crash_report.rs` (`DSN`), `ios/Threadbear/CrashReporting.swift` | The desktop app and runner only report from Mike's repo (above). **The iPhone app reports from any App Store build**, so a fork that ships its own phone app must change or remove the iOS DSN. `THREADBEAR_SENTRY=off` turns it off for the runner and the desktop app; the iPhone app has no switch. |
| Mac bundle ids | `desktop/scripts/make-bundle.sh` (`bundle_id`), `.github/workflows/mac-release.yml`, `desktop/gpui/src/swift_import.rs`, `desktop/gpui/src/scripted.rs`, `desktop/scripts/dev-app.ts`, `scripts/remove-self-hosted-install.sh`, the runner's LaunchAgent/service label in `runner/scripts/install-runner.sh`, `runner/scripts/install-windows.mjs`, `runner/scripts/deploy.mjs`, `runner/src/reinstall.ts`, `runner/launcher/Info.plist`, `runner/launcher/build-launcher.sh`, `runner/launcher/main.swift` and `desktop/gpui/src/runner_launcher.rs` (`LABEL`) | All `com.mikerosoft.threadbear*`. Changing them on an existing install leaves the old LaunchAgent and preferences behind, so change them before you install, or uninstall first. `docs/on-your-mac.md` lists every label. |
| iPhone bundle ids, app group, team | Team and bundle ids: `ios/Threadbear.xcodeproj/project.pbxproj` (`PRODUCT_BUNDLE_IDENTIFIER`, `DEVELOPMENT_TEAM = 4DTAZSZL6B`). App group, `group.com.mikecann.threadbear`, in four places that must all match: `ios/Config/Threadbear.entitlements`, `ios/Config/NotificationService.entitlements`, `ios/NotificationService/NotificationService.swift` and `ios/ThreadbearKit/Sources/ThreadbearKit/PushKey.swift` (`accessGroup`). Scripts that name the app: `ios/scripts/install-phone.sh` and `ios/scripts/sim-shots.sh` (the bundle id they launch), `ios/scripts/appstore-upload.sh` (`TEAM_ID`), `ios/scripts/appstore-lib.mjs` (`BUNDLE_ID`). Queue label: `ios/Threadbear/NetworkWatcher.swift`. Pushes: `APNS_TOPIC` on your own Convex deployment is your bundle id. | Needed for anything that builds the phone app on your own Apple account. If the app group differs between them, the notification extension can't read the key it opens pushes with, and relayed ones arrive as the stand-in "A thread needs you". `ios/appstore/` is Mike's App Store listing. The `com.mikecann.threadbear.*` Keychain service names, log subsystems and queue labels elsewhere in `ios/` are only names and can stay. `runner/test/unit/forking-doc.test.ts` fails when a file holding the team id or app group isn't named here. |
| Push relay | `convex/push.ts` (`RELAY_URL`), `relay/`, `docs/push-relay.md` | Backends without an Apple key send notifications through Mike's relay, which only reaches Mike's phone app. A fork shipping its own phone app sets `APNS_*` on its own Convex deployment (`docs/convex-backend.md`), or runs `relay/` itself and points `PUSH_RELAY_URL` on its deployment at it (or changes `RELAY_URL`). `PUSH_RELAY=off` stops using it. Android phones on the github build (`platform: "android"`, sent to Firebase) always go through the relay, even on a backend with an Apple key, so a fork shipping its own Android app runs `relay/` itself with its own Firebase project and changes `RELAY_URL`. The fdroid build (`platform: "webpush"`, backend API 93) uses no relay or Firebase: the backend sends Web Push to the phone's own UnifiedPush app with its VAPID key. The relay checks a new backend's registration by calling its `/relay/verify` (`convex/http.ts`), which only matters while you use a relay. |
| Android app id and releases | `android-native/app/build.gradle.kts` (`applicationId`, `namespace`: `com.mikerosoft.threadbear.android`; `updateRepo`), `.github/workflows/android.yml`, `android-native/app/fastlane/metadata/android/en-US/full_description.txt` | The workflow's release job only runs in `mikecann/threadbear` (it needs Mike's signing key), so a fork publishes no APKs until it adds its own key and changes that check. The app looks for updates in `GITHUB_REPOSITORY`'s releases, which is your fork when your CI builds it; a local build is `dev` and never offers an update. Change the application id before you ship your own, or Android treats it as Mike's app signed by someone else (`docs/android-native.md`, "Releases"). The app comes in two flavours (`docs/android-native.md`, "Flavours"): `github` has the Google pieces (Firebase push with Mike's `threadbear-android` project, read from a `google-services.json` kept out of git, and ML Kit's code scanner, both in `android-native/app/src/github/`), and `fdroid` has none (UnifiedPush and ZXing in `src/fdroid/`, no update check). A fork that wants no Google code at all ships the fdroid one; `android-native/check-fdroid-apk.sh` checks an APK for Firebase, Play services and ML Kit classes. |
| Virtual runners' box image | `convex/boxes.ts` (`defaultBoxImage`), `convex/boxImage.ts`, `.github/workflows/box-image.yml`, `runner/box/Dockerfile` | The image a virtual runner boots when it names none: the one your repo's workflow pushes to your boxes' own Fly app and then promotes, by digest, to your backend. It's private there, as it holds Claude Code, which isn't ours to publish. Make the Fly app your deployment's `FLY_APP` names, set `BOX_IMAGE_REPO` on the deployment to your fork (`you/threadbear`), then in your fork's GitHub settings set the variable `FLY_BOX_APP` to that app, the variable `BOX_PROMOTE_URL` to the deployment's `CONVEX_SITE_URL`, and the secret `FLY_BOX_IMAGE_TOKEN` to a token for that app only (`fly tokens create deploy -a <app>`). Your next push to main that touches the runner pushes the image and, once the runner's tests pass on it, promotes it by digest; until one is promoted no box is made. Without them the workflow builds and checks the image but doesn't push it. |
| Website and links | `site/site.mjs` (`GITHUB_URL`), `site/wrangler.jsonc`, `site/package.json`, `site/scripts/build.mjs`, `site/scripts/serve.mjs`, `web/src/share.tsx`, `desktop/core/src/tour.rs` (`DOCS_SITE`), the tour's ⓘ links, `README.md`, `.threadbear/patches/app-store.ts` | threadbear.mikecann.app and the App Store listing. The patch's App Store Connect and Sentry chips only show on Mike's Mac; `runner/test/unit/fork-view.test.ts` checks what this repo's patches show in anyone else's copy. |
| Nightly parity run | `scripts/parity/` (`nightly.sh`, `run.sh`, `looks.ts`), docs/parity-run.md | Screenshots of every scenario on the Mac, iPhone, Android and website apps, with words checked and Opus comparing the pictures. Only Mike's schedule calls it, on his parity host (Tinker Desk, with Xcode, Chrome, Desk Runner and an Android SDK); nothing in `check.sh`, CI or setup runs it, so a fork never meets it. |
| Cross-platform UI stories | `shared/stories/catalog.json`, `scripts/stories/` (`capture.mjs`, `capture-desktop.mjs`, `capture-ios.mjs`, `capture-android.mjs`, `capture-web.mjs`, `serve.mjs`, `bundle.mjs`, `nightly.sh`), `shared/stories/README.md` | Opt-in screenshot gallery and visual cache for comparing core Threadbear UI states across Mac (GPUI), iPhone (SwiftUI), Android (Compose), and Web (React), with per-platform git freshness tracking and optional stale-only nightly refresh (`nightly.sh --check`). Captures go into git-ignored `.stories/`, nothing runs in `check.sh` or CI, and iOS/Android app IDs are read from `project.pbxproj` and `build.gradle.kts`, so forks can use it as-is. |
| Mike's deployments in docs | `docs/convex-backend.md`, `docs/website.md`, `docs/push-relay.md` | Names of Mike's Convex deployments, for his own use. The code never reads them; yours come from setup. |

Code comments that say "Mike's releases" or tell a story from Mike's
setup are kept on purpose, as the history of why a line is there. Text
the app shows or sends to an agent says "the user" instead, except where
it means Mike himself (his releases, the About credit);
`runner/test/unit/fork-view.test.ts` checks that too.

## 2. Rules when removing a feature

Before cutting anything, check whether a switch already turns it off;
most of the optional ones have one. Removing code is for when you want it
gone from your fork, not just quiet. Use `git grep` / `rg` (or read
`runner/src/main.ts`, `runner/src/threadbear-mcp.ts`, `desktop/README.md`,
and `convex/schema.ts`) to locate a feature's files.

- Remove an agent tool and resumed Claude sessions still have it in their
  tool list (AGENTS.md, "Changing a threadbear tool's arguments"). They
  get an unknown-tool error, which is fine, but take its mention out of
  the instructions in `threadbear-mcp.ts` too.
- Protocol fields are optional on both sides, so the app copes with a
  runner that no longer sends one. Leave a field's decoding in place if
  you still run an older app or phone build.
- A Convex table that has rows can't simply be dropped from the schema:
  empty it in the dashboard first.
- Update `docs/guide.md` (what the user sees) and `docs/on-your-mac.md`
  (what it installs, reads and talks to).
- A new kind of row, card, inbox section or reply block on the desktop
  needs one line in `runner/src/draw-parity.ts` saying whether the
  iPhone, Android and the website draw it: `{ no: 'Desktop only for now.' }`
  for each is a fine answer. `draw-parity.test.ts` fails until it's there
  and prints the line to paste; `npm run parity-docs` in `runner/` then
  updates `docs/parity.md`.
- Then `./check.sh`. To run it on
  another Mac over ssh, put `"checkHost": "<ssh host>"` in your
  runner.json, or `"checkHosts"` with a list of them (Mike's is
  `["cloud", "tinker-desk"]`; a Linux one only takes whole runs that are
  `--quick` and don't touch `ios/`, plus the Linux half
  of a landing's check when a Mac host shares it); without either, it runs on yours. A
  change under `desktop/` (or `runner/src/`, which its tests' mock runner
  uses) runs its Rust tests where the check runs, so a check host needs cargo
  (rustup) or those steps fail; on your own Mac they're skipped without it. On your Mac it
  keeps one ssh connection per host through a socket in `~/.ssh/tbc`, and
  the lock on each checkout's copy in `~/.cache/threadbear-check-locks`,
  both folders only you can use (mode 700, yours; one that's anything else
  is never used: ssh then connects afresh each time, and the lock refuses
  to run). The folder the host reports for its copies must be a plain
  absolute path (letters, digits, `.`, `_`, `/`, `-`), or that host is
  passed over.
- The builds and tests Threadbear starts itself (`tb land`'s check, a
  worktree's setup, turn hooks, the runner's update builds, the GPUI app's
  update build) run `nice`d, or as runner.json's `"jobPriority"` says:
  `"normal"`, or `"background"` for macOS's `taskpolicy -b`, which Mike's
  runners use. Background keeps a Mac quiet but makes a check several
  times slower, and timing tests can fail under it
  (`runner/src/background.ts`). A thread's ACP agent (Antigravity, Grok,
  OpenCode and the rest) starts at that priority too, so what it runs
  inherits it (Antigravity starts `nice`d and enters background right after
  `initialize`, before `session/new`, so its Python PAR cold boot isn't
  starved by `taskpolicy -b`);
  Codex starts at it but never below `nice`, as background would slow the
  browsers and dev servers it runs. Claude starts as it is.
- Once main's `desktop/` changes, the GPUI app waits until it has stayed
  the same for two minutes before building it, so a few landings in a row
  make one build: runner.json's `"updateQuietMinutes"` sets how long
  (Mike's says 3, as his threads land all day).
- With no check host, `tb land`'s check runs on your Mac. Its Rust builds
  share one warm target in `~/.cache/threadbear-check/local-builds` rather
  than starting cold in each worktree, and every check skips the steps and
  runner test files that passed in the last week with exactly what they
  read now (docs/thread-worktrees.md, "What passed before is skipped"), so
  a retry runs only what failed and what changed; GitHub's CI still runs
  them all on Mike's main. In a fork a test file whose every file is as in
  Mike's newest release counts as passed there. Its cargo is rustup's, so clippy is
  the version `rust-toolchain.toml` pins: Homebrew's cargo ignores the pin
  and a newer clippy fails code nobody changed, so install rustup.
