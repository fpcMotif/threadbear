# Behaviour specs

Gherkin `.feature` files for Threadbear's desktop app (`desktop/`), run with
[Cucumber.js](https://github.com/cucumber/cucumber-js) on Mac, Windows and Linux.

## What a scenario is for

`.feature` files are an **intent contract for designed behaviour**, not a
regression dragnet. A scenario earns its place when it describes something a
person using the app experiences.

Use them for user-visible flows, designed empty and error states, and state
changes you can watch happen. Do not use them for exhaustive option matrices,
implementation details, or visual styling (those belong in screenshots and
component tests).

**Rendering rule.** A scenario about content asserts on what is drawn (the text
of the reply, the card's command), not merely that a container appeared.

**Behaviour first.** For anything a user can see, write the scenario before the
code and make it fail first when you can.

## Layout and tags

- `<name>.feature` pairs 1:1 with `steps/<name>.steps.ts`; shared steps live in
  `steps/_common.steps.ts` (files prefixed with `_` do not own a feature).
- Every scenario carries a feature ID tag from `features/manifest.json` (e.g.
  `@sidebar.search`), checked by `verify-pairing.mjs`.
- Pending / manual tags: `@gpui-pending` (fails everywhere), `@mac-pending` /
  `@windows-pending` / `@linux-pending` (place a `# reason` comment right above
  the tag), and `@manual` (cannot be automated).
- Platform wording differences (Finder vs Folder, `⌘Q` vs `Ctrl+Q`) are not
  pending: write both in the step and assert the one for the current OS.
- Fixture / environment tags: `@long-thread` (multi-page generated thread),
  `@remote-threads` (mock other-Mac `mini_*` threads), `@browserbear` (stand-in
  `BROWSERBEAR_HOME` socket/tabs), `@picture-loading` (cancellable delayed
  picture turn, no model).
- `support/gpui.ts` drives the app via `automation` JSON commands (`desktop/README.md`).

## Running them

Each scenario launches its own app against a mock runner (~6 seconds apiece).
Build the app first (`cargo build -p threadbear-gpui --features automation`).

```bash
npm ci                                  # once, in features/
npm run check                           # verify pairing + dry-run, no app needed
npm run typecheck                       # steps, support and tools

node_modules/.bin/cucumber-js           # run all non-pending scenarios
TB_TAGS='@sidebar.search' node_modules/.bin/cucumber-js
TB_INCLUDE_PENDING=1 ...                # include pending scenarios
TB_SHARD=2/2 ...                        # shard files (matches CI Linux job 2)
TB_REDUCE_MOTION=on ...                 # force Reduce Motion on
```

Run whole suites on a check host, never on Mike's Mac:

```bash
desktop/scripts/remote.sh cloud -- bash -c 'cd features && node_modules/.bin/cucumber-js'
```

Failed scenarios save screenshots under `reports/failures/`.

## Real screen (Tinker Desk)

`@real-screen` scenarios and real-pointer tools are excluded by default and
refuse to run unless `THREADBEAR_ALLOW_REAL_SCREEN=1` (exported by Tinker Desk's
`~/.local/bin/desk`). Never run real pointer, keyboard or foreground-window
tests on Mike's Mac; use `desktop/scripts/dev-app.sh` automation there, and run
real-screen checks on Tinker Desk from a throwaway copy (removed after) via
`ssh tinker-desk '~/.local/bin/desk "<cmd>"'` or `remote.sh tinker-desk --desk`
with `TB_REAL_SCREEN=1`.

Tinker Desk traps to watch for:

- **Screen wake & foreground:** wake the display with `caffeinate -u` before
  posting events, verify nothing is recording (`recording()` in
  `tools/real-screen.ts`), and confirm your window is actually in front (`front`).
- **Locked screen:** before trusting a `@real-screen` failure, check
  `ioreg -n Root -d1 | grep CGSSessionScreenIsLocked`. If `Yes`, real-screen
  specs cannot run until Mike unlocks the session.
- **Stuck Command key:** Tinker Desk's session can get stuck with Command held
  (`CGEventSource.flagsState(.combinedSessionState)` includes `0x100000`),
  turning wheel notches into zooms or `"q"` into Cmd-Q. Clear it by posting a
  Command `keyUp` (`0x37` / `0x36`) via `desk`; tools building CGEvents should
  set flags explicitly.
- **Stale BetterDisplay & Dock overlays:** display mode changes can leave stale
  BetterDisplay overlays; `tools/window-at.swift` allows them (and the Dock's
  layer-20 full-screen window, outside 24 pt of display edges) only when an
  Accessibility hit-test proves input reaches the target process underneath. The
  system "Cursor" window never counts as covering.
- **Trackpad gestures & HID wheel:** synthetic `NSEvent`s can bypass scroll view
  and `WKWebView` bugs; exercise real paths with `tools/post-gesture.swift`,
  `tools/post-wheel.swift` (negative notches to scroll down) or `canvasWheel`.
- **Scripted drags:** start from a window you own (cannot drag from macOS's
  floating screenshot thumbnail).

## Performance measurements

Benchmark tools live in `features/tools/` (see their file headers for env
knobs): `idle-perf.ts` (CPU/wakeups and loader phases), `idle-ab.mjs <old> <new> [rounds=5]`
(AB/BA release comparison), and `memory-perf.ts` (streaming memory footprint).

Run benchmarks through `desktop/scripts/remote.sh` **without** `--build` (pass
`--perf` to reuse the preserved `perf-target` cache): `remote.sh` takes
`~/.cache/threadbear-perf.lock` and `~/.cache/threadbear-check/lock` across the
whole build + measurement and reaps registered process groups on exit or kill.
To inspect who holds the perf lock, read `~/.cache/threadbear-perf.lock.holder`
(and `.waiting`); never use `lsof`, because queued waiters also hold the lock file
open and look like stuck 0% CPU holders.

## Hunting bugs on purpose

Three tools run nightly on Tinker Desk (`scripts/nightly-fuzz.sh`) against the
automation debug build and mock runner (run manually via
`desktop/scripts/remote.sh tinker-desk --desk -- ...`, never on Mike's Mac):

- `tools/stress.mjs --cond slow+dark --shard 2/8`: reruns specs under slow/out-of-order runner responses, dark mode, Reduce Motion and varied window sizes.
- `tools/fuzz-monkey.sh <seed> [minutes] [--mock-weight 40]`: seeded random walk checking crashes, hangs and state invariants (shrink failures with `fuzz-monkey.ts --replay <trace> --shrink`).
- `tools/fuzz-agent-desk.sh <model> <minutes> [area...]`: cheap-model exploratory run reporting visual/UX issues with repro commands (always reproduce before trusting).
