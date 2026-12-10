# Threadbear for Mac, Windows and Linux (GPUI)

Native desktop app built with [GPUI](https://gpui.rs) and [gpui-kit](https://gpui-kit.com).
It holds no agent state of its own and talks to `runner/` over [`../docs/protocol.md`](../docs/protocol.md)
at `THREADBEAR_HOME` (default `~/Library/Application Support/Threadbear`, port from `runner.json`, default 8797).

## Crates

- **`core/`**: headless state, inbox rules, transcript `reducer/` (checked by `core/tests/golden`), wire decoding and source guards.
- **`dock/`**: BearDock splits, tabs, dragging and torn-out windows (`dock/README.md`).
- **`client/`**: JSON-RPC runner connection, HMAC challenge sign-in (`auth.rs`) and reconnects.
- **`web/`**: on-demand Chromium (CEF) host and dynamic macOS loader.
- **`gpui/`**: GPUI shell (`shell.rs`), persisted state (`desktop-settings.json`), and `automation` (`automation.rs`, excluded from release builds) for `features/`.

## Run and install

Needs Rust (`../rust-toolchain.toml`), Node 24, Xcode CLT on macOS, C++ build tools on Windows, or on Linux:

```bash
sudo apt install libasound2-dev libfontconfig-dev libwayland-dev libx11-xcb-dev libxkbcommon-x11-dev libzstd-dev libvulkan-dev
```

On flaky networks set `CARGO_HTTP_MULTIPLEXING=false CARGO_NET_RETRY=10`.

```bash
npm ci --prefix ../mock-runner
cargo run -p threadbear-gpui
# Against the mock runner:
node ../mock-runner/server.mjs --data-dir /tmp/tb-mock
THREADBEAR_HOME=/tmp/tb-mock cargo run -p threadbear-gpui
```

Install `Threadbear GPUI.app` into `~/Applications` (or run `./threadbear setup`):

```bash
scripts/install-app.sh                      # builds locally (~10 min)
scripts/install-app.sh --build-on <host>    # builds on another Mac and copies back
```

Installed apps self-update from `main` (`gpui/src/app_update.rs`, built on `updateBuildHosts`). After landing an app change, call `wait_for_app_restart` (docs/protocol/updates.md, "App restarts") and verify the new build yourself.

## Hangs and crashes

Read `~/Library/Logs/Threadbear/hangs/desktop` first (`gpui/src/hang_watch.rs`); panics are in `~/Library/Logs/Threadbear/crashes/desktop`. Fix the frame named in the stall sample rather than guessing from logs.

## Tests and checks

Run Rust builds and suites on a check host, never on Mike's Mac:

```bash
scripts/remote.sh cloud -- bash -c 'cd desktop && cargo test -p threadbear-core'
scripts/remote.sh cloud -- bash -c 'cd desktop && cargo test -p threadbear-gpui --features automation --test file_drop'
scripts/remote.sh tinker-desk --build -- bash -c 'cd desktop && cargo clippy --workspace --all-targets -- -D warnings'
scripts/remote.sh tinker-desk --build -- bash -c 'cd desktop && rustup component add rust-analyzer && node scripts/structure.mjs'
```

- `../features/README.md` covers Cucumber specs against the mock runner.
- `scripts/spec.sh` is the one-command `remote.sh` wrapper: builds into an isolated binary copy (safe with shared cargo target dirs), runs specs by tag, or captures `--shot "<thread title>" out.png`.
- Resolve `structure.mjs` module cycles by extracting shared types, nesting a child module, or passing a callback.

## Seeing and driving it on a Mac

`scripts/dev-app.sh start --mock` runs a headless `automation` debug build against the mock runner (or `--home <dev home>`), controlled via `do`, `dump`, `shot <file.png>`, `rebuild`, `log` and `stop` (`--help` lists all commands). It refuses the real data folder (`--live` only if Mike asks), isolates the pasteboard, targets your thread/checkout's newest instance, and exits after 1 h idle (`--visible` puts it on screen).

- **UI checks:** `dev-app.sh start --mock --appearance dark`, drive with `do '{"cmd":"open","id":"demo_upload"}' '{"cmd":"waitFor","loaded":true}'` (`click-at` for unlabeled controls), inspect `dump` and `shot`, `rebuild` after edits, then `stop`. Commands live in `gpui/src/automation.rs`.
- **Focus & dialogs:** headless windows are never in front; send `{"cmd":"focus"}` to mark read. Confirmation clicks return button titles (`archive` bypasses confirmation).
- **Real thread bugs:** `tb export <id>`, then `dev-app.sh start --mock --fixtures .fixtures/threads/<id>`. Keep exports/shots private and delete when done.
- **Runner changes:** start `runner/scripts/dev-runner.sh`, then `dev-app.sh start --home <dev home>` (sending runs a real turn; `dump` shows the model).
- **Menus, hover media & native text:** `context-menus` reads rendered popup menus; `peek` (`picture: true`) inspects PDF/video hover cache (`bash desktop/scripts/test-media-hover.sh`). Mac selection (`native_text.rs`, `native/text_selection.m`, `native/translation.swift`) rechecks field/range/editability before edits; native focus specs carry `@real-screen`.
- **Cursor bugs:** `dump`/`shot` cannot see the system cursor. On Tinker Desk (`features/README.md`, "Real screen"), float the window, move the real pointer via CGEvent once `HIDIdleTime` is idle, rest ~1 s for tooltip hover, read `NSCursor.currentSystem` from a separate process, confirm failure without the fix, and restore pointer and front app.
- **Filming clips:** `scripts/film.sh` (from M5; `--help` has a full take) launches `--film` on Tinker Desk's 2x virtual display (`scripts/film/stage.m`) with `MOCK_SCRIPTED_TURNS`, drives via `film.sh do`, and records via `film.sh record`.

## Seeing it on a server

`scripts/shot.sh OUT_DIR [--home DIR] [--click X,Y | --type TEXT | --key KEY]... [--record S]` runs under Xvfb + software Vulkan, saving `0.png`, per-step shots and optional `clip.mp4`:

```bash
scripts/remote.sh cloud -- bash -c 'cd desktop && cargo build -p threadbear-gpui && scripts/shot.sh /tmp/out --record 6 --key Return'
scp 'cloud:/tmp/out/*' .
```

## Web runtime (CEF) and live pages

### Architecture and sandbox

CEF downloads on first use from Spotify's CDN, verified by pinned size, SHA-1 and SHA-256 (`desktop/core/src/web_runtime.rs`) with symlinks refused. `desktop/web` loads symbols dynamically (`desktop/web/scripts/gen-loader.mjs`), so normal builds need no CEF or cmake.

On macOS, Chromium's renderer sandbox only allows helpers inside the running app bundle. `make-bundle.sh` APFS-clones the runtime into `Contents/Frameworks` (`InApp`) and signs it in (`no_sandbox: 0`). Without `InApp` (cargo builds, CI zips), Chromium runs unsandboxed and live agent scripts are refused; the browser process stays unsandboxed, so keeping CEF current matters. Web panels (`gpui/src/web_panels.rs`) position native views once per frame and hide under dialogs/menus; focus helpers reclaim AppKit keyboard focus via `web_panels::keyboard_to_app(window)`.

### Bumping CEF

The installed Mac runner checks Spotify's CEF index and crates.io `cef` daily (`runner/src/updates/web-runtime.ts`, `runner/scripts/web-runtime-bump-due.mjs`), warning in Updates / `tb status` 14 days after a cef-rs-supported stable release (or 3 days of failed checks):

1. Pick a stable CEF supported by `cef` / `cef-dll-sys`; update both `=` pins in `desktop/web/Cargo.toml` and refresh `desktop/Cargo.lock` on a check host.
2. Download each Mac minimal archive, verify size + SHA-1, compute SHA-256, and update `CEF_VERSION` / `ARCHIVES` in `desktop/core/src/web_runtime.rs` plus `PIN` in `runner/src/updates/web-runtime.ts`.
3. Regenerate the loader: `node desktop/web/scripts/gen-loader.mjs <new-sys-crate>/src/bindings/aarch64_apple_darwin.rs`.
4. On Tinker Desk (`scripts/remote.sh tinker-desk --desk`), run core tests, build the automation app, run `features/web-panels.feature` plus sealed-page/Mermaid specs with `TB_WEB_RUNTIME_ARCHIVE=<archive>`, and run `desktop/scripts/test-web-sandbox.sh`.

### Sealed live pages threat model

`![title](page.html)` attaches one self-contained HTML file (<= 10 MB, verified UTF-8 markup, stored as `application/octet-stream` so direct URLs download). Running pages cannot:

- **Reach the network:** fetch, WebSockets, WebRTC, prefetch, navigation, forms, popups and downloads are blocked (dead proxy with `<-loopback>`).
- **Read external files or persist storage:** served bytes-only (`Site::page_only`) on a fresh opaque/token origin.
- **Escape their box:** no top navigation, popups, JS dialogs, file pickers or print dialogs.
- **Run unasked:** scripts run only after clicking Run per device for that exact digest, while visible (stopping when hidden), one card per window, and on macOS only under `InApp` sandboxing.

Known low-severity caveats: renderer escapes reach the unsandboxed browser process; `about:blank` child frames may lack the clipboard guard (still network-sealed); Mac sealed views share an in-memory cookie jar per run; native views can briefly draw over nearby app overlays (transcript fades, link peeks).

## Known gaps

- Windows and Linux: notifications, dock/taskbar badge, native menu bar and window buttons (`dock.titlebar`, `menu.*`), plus Windows path handling (`folderName` splits on `/`).
- Accessibility tree below the window (`foundation.accessibility`, AccessKit).
- Row press-in scale while the mouse is down (GPUI cannot scale a row subtree).
