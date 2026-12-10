# Cross-platform UI stories

`catalog.json` declares the core Threadbear screens and states captured across
Mac, iPhone, Android and Web so agents can inspect and compare real UI shots
side by side. All commands are opt-in dev tools (never run in `./check.sh` or
CI); generated PNGs, baselines and manifests live in git-ignored `.stories/`.

## Quick start

```bash
# Check freshness and get shot paths (falls back to main checkout's .stories/ from worktrees)
node scripts/stories/capture.mjs --status
node scripts/stories/capture.mjs --status --json

# Capture only stale platforms (or all four)
node scripts/stories/capture.mjs --stale-only --bundle
node scripts/stories/capture.mjs

# Capture one platform or subset
node scripts/stories/capture-desktop.mjs --themes dark
node scripts/stories/capture-ios.mjs --themes dark,light
node scripts/stories/capture-android.mjs --story thread/
node scripts/stories/capture-web.mjs --themes dark,light

# View side by side or export a standalone gallery
node scripts/stories/serve.mjs
node scripts/stories/bundle.mjs --max-px 1280
```

## Freshness, nightly refresh and baselines

Each capture records the repo commit, a tree hash of that platform's watched UI
paths (`scripts/stories/lib.ts`), and local dirty state. Commits outside a
platform's watched paths leave it **Fresh**; `serve.mjs` computes live
**Fresh**, **Stale · N commits** or **Dirty** badges, and `bundle.mjs` embeds
that snapshot into `.stories/gallery.html`.

`scripts/stories/nightly.sh` refreshes only stale, clean platforms and rebuilds
`.stories/gallery.html`. Pass `--check` as a Threadbear schedule check: silent
while fresh or in flight, starts a background refresh when stale, and prints
once only on failure.

Save a local baseline in `.stories/baseline/` to enable SHA-256 change markers,
a before/after curtain and pixel-diff overlays in the viewer:

```bash
node scripts/stories/capture.mjs --save-baseline
```

## Platform capture mechanics

- **Mac (`desktop`):** headless GPUI via `desktop/scripts/dev-app.sh --mock`
  (auto-offloads builds when `updateBuildHosts` is set in `runner.json`).
- **iPhone (`ios`):** Debug simulator build on `FakeBackend` via `ios/scripts/sim.sh`
  (auto-offloads to `updateBuildHosts` or `--host <ssh-host>`; pass `--local` to run locally).
- **Android (`android`):** local throwaway Convex seeded by `scripts/stories/seed-convex.ts`,
  `:app:assembleFdroidDebug` and headless emulator (offloads to `updateBuildHosts` if available; `--local` runs locally).
- **Web (`web`):** same throwaway local Convex, Vite build on loopback, and
  headless Chrome over Node WebSocket CDP (zero Playwright/Puppeteer deps).
