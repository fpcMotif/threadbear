# Agent guidance for threadbear

Traps and judgment calls only. Put detail in the owning doc and link it under "Doing X? Read Y".

## Mike's copy and commands

- Check `origin` before using Mike's machines (M5, `bruce`, `cloud`, `tinker-desk`) or `~/dev/me`:
  in other forks (`origin` isn't `mikecann/threadbear`) they don't exist; skip them and ask the user.
- Never kill processes you didn't start (T3 Code and other threads run the same CLIs), and never
  kickstart or stop the live runner; tell Mike the command if a restart is needed.
- No heavy work on Mike's Mac: run one test file locally (`node --test test/unit/<name>.test.ts`
  in `runner/`), full suites via `./check.sh`, Rust builds/specs via `desktop/scripts/remote.sh`,
  and unavoidable local builds via `scripts/one-build.sh`.

## Workflow and landing

- Work in your own worktree, never main. Non-thread sessions borrow a spare with
  `./borrow-worktree.sh` and return it with `--give-back <dir>`; in a shared checkout, stage paths
  by name, never `git add -A`.
- Installed apps follow `main` automatically. After landing an app change, call
  `wait_for_app_restart`, end the turn with `needs: "nothing"`, and verify it yourself on wake.
- Add `Important: <why, plainly>` beside `Co-Authored-By:` only for urgent security/data fixes
  other forks should take soon (`runner/src/bring-in.ts`), rarely.
- Tentative features land as experiments (`docs/experiments.md`), off by default and on for Mike
  (drop keys on M5, `bruce`, `cloud` when graduating); bug fixes and polish go straight in.

## Testing and UI taste

- Test first for non-trivial logic, protocol/security boundaries and state machines; skip unit
  tests for copy/UI tweaks covered by `features/` or `scenarios.test.ts`, and put new tests in an
  existing area file (`docs/dev-tools.md`). Desktop behaviour changes get a `features/` spec; wire
  changes update `docs/protocol/` with both sides; user-visible changes update `docs/guide.md`.
- Menus picking from options with a default (machine, link action, browser) also set the default
  from that menu and mark it with a star.
- Animations longer than a hover fade must keep moving with the main thread busy; verify with a
  temporary sleep after the click.
- Before landing a design Mike picked, compare a build shot beside the mockup for layout, not just
  copy. Once a feature Mike uses is live, show it working with a live tryable example plus a clip or shot.

## Doing X? Read Y

- Worktrees, landing, red CI, syncing main, `package.json`: `docs/thread-worktrees.md`.
- `./check.sh`, `tb`, dev runner, deploys/rollbacks: `docs/dev-tools.md`.
- Protocol: `docs/protocol.md` (`docs/protocol/*.md`).
- Desktop app, CEF/sandbox, `dev-app.sh`, hangs, cursor bugs: `desktop/README.md`.
- Behaviour specs and real-screen tests (Tinker Desk): `features/README.md`.
- iPhone app (phone install, no TestFlight, `ios/scripts/sim.sh`): `ios/README.md`.
- UI snapshots (`.stories/`): `shared/stories/README.md`. Parity: `docs/parity.md`, `docs/parity-run.md`.
- Host footprint, forks, updates, PRs: `docs/on-your-mac.md`, `docs/forking.md`, `docs/bringing-in-updates.md`, `CONTRIBUTING.md`.
