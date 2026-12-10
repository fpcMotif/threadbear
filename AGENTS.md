# Agent guidance

- Check `origin` before using Mike's machines (`M5`, `bruce`, `cloud`, `tinker-desk`) or `~/dev/me`; in other forks they don't exist.
- Never kill processes you didn't start, and never kickstart or stop the live runner.
- Work in your own worktree, never main; stage paths by name, never `git add -A`.
- After landing a desktop app change on Mike's copy, call `wait_for_app_restart`, end the turn with `needs: "nothing"`, and verify on wake.
- Tentative features land as experiments (`runner/src/experiments/<id>.md`), off by default; bug fixes and polish go straight in.
- Test first for non-trivial logic, protocol/security boundaries, and state machines; place new tests in existing area files.
- Keep UI copy plain, menus with a default starring and setting that default, animations moving under main-thread load, and clicks showing immediate optimistic or busy feedback.
- Run relevant unit/Rust tests, typechecks, and ESLint (`--max-warnings 0`) before finishing.
