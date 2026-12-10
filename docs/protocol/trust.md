# Runner protocol: Trusting a repo's patches and a folder's hooks

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

### Trusting a repo's patches

A patch file is executable code (`runner/src/patch-trust.ts`, `patch-repos.ts`).
Untrusted repos never import patches; entries report `untrusted: "new" |
"changed"` and `hash` with no actions, panels, hooks, live functions, or
worktree config (`PatchInfo` in `runner/src/protocol.ts`; runtime sharing in
[What a trusted patch shares](trust-shared.md)).

- **Developer trust model.** Trusting a repo's patches installs code that runs
  as you (like an editor extension): an approved patch can read files, run
  programs, and mutate runner state. "An approved patch can do X" is design, not
  a bug. The security boundary is **who can put code into a trusted repo's
  patches or unattended scripts**: you, a `full`-access agent, or commits you
  pull, never an agent on `ask`, `auto`, or `plan`.
- **Per-repo store & `patches.trust`.** Stored per repo root in
  `patch-trust-repos.json` (git worktrees map to main only when plain `.git` and
  repo worktree records mutually match). Waiting `hash` (`cardOf`) hashes the
  patch and entire `.threadbear` folder; `patches.trust` checks that exact hash
  and refuses post-display drift. `patches.untrust` (`tb untrust-patches`)
  revokes trust. A `full`-access Claude `Edit`/`Write` in `.threadbear/patches`
  auto-trusts its bytes/scripts. Always trusted: `~/.threadbear/patches` and
  Threadbear's checkout (still gated on exposure windows, import rules, and
  live-script repo approval). Windows (`clicksOnly` in `src/platform.ts`) runs
  click actions only (no hooks, worktree setup/teardown, live `sh`, Claude
  hooks, or non-Threadbear schedule checks).
- **Import confinement.** Patches may import only Node built-ins and files
  inside `.threadbear` (real path, no symlinks out or extra hard links, <=100
  files; `src/module-scan.ts`, `src/patch-imports.ts`). Dynamic imports,
  `require`, `eval`, `Function`, `node:vm`, CommonJS, and parse errors fail
  closed.

**Who can change a trusted repo's patches.** Below `full`, Claude (`code-writes.ts`
+ macOS Seatbelt `/**/.threadbear` / Linux bubblewrap `denyWrite`; fails start
if missing), Codex (`adapters/codex/approvals.ts`), and ACP deny writes,
renames, and links into `.threadbear`. Where sandboxing cannot cover every
`.threadbear`, `src/patch-exposure.ts` (`patch-exposure.json`) logs lower-access
write windows; any trusted `.threadbear` modified in a window (Unix kernel
`ctime`, Windows content hash; >2,000 entries fails closed `unchecked`) waits
until re-trusted or freshly materialized from verified `main`. Worktrees moved
from another Mac with trust-relevant changes wait too.

**Only code is followed.** Unattended scripts outside `.threadbear` (worktree
`setup`/`teardown`, hooks, live `sh`) are bound by SHA-256 per repo and
re-verified right before running (`runner/src/script-trust.ts`; clicked actions
and `tb land` `check` are not hash-bound). Following hashes executed/sourced/
loaded files, manifests (`package.json`, `Makefile`), runnable-looking repo
arguments (script extensions, `+x`, `#!`), and repo-committed/workspace-linked
packages (`src/tracked-packages.ts`), skipping data files and installed
`node_modules`. Self-modifying writes, `eval`, pipe-to-shell, dynamic paths,
other interpreters, unsafe env vars, and size/depth caps fail closed (`Not run:`).

**Commands that run by themselves.** Project patch `setup`, `teardown`, and
hooks must be a single repo-relative script (`./` or `../`) plus plain-word
args (no shell operators, env prefixes, globs, or substitutions), run by
absolute path from `.threadbear`'s parent folder. Non-conforming commands fail
closed with `Not run:` (home and Threadbear's checkout run as written).

**The short list of shell.** Live patch commands and Claude Code hooks/settings
commands also pass a strict allowlist grammar (`runner/src/shell-allowlist.ts`):
simple commands, pipes/logical chains, non-writing redirects (`/dev/null`,
`N>&M`), and an explicit program allowlist (with sanitized git config/env for
live `git`/`gh`, and owner/root permissions + cross-repo approval for external
scripts). Anything outside fails closed.

#### What changed

Re-trust cards set `PatchInfo.changes` (`src/patch-changes.ts`): an exposure/
move `note` plus <=3 files, or `changed`/`added`/`removed` script commits and
diffs verified against `patch-trust-versions.json` (last 5 versions, descriptive
only, sanitized text, 5 s git cap, 1,000-char line cap).

### Trusting a folder's Claude Code hooks

Because the Claude SDK does not prompt for folder settings,
`runner/src/claude-trust.ts` gates `.claude/settings*.json`, `.mcp.json`, and
`.claude/{agents,skills,commands}` (`claude:<hash>` in `patch-trust.json`, keyed
by repo root):

- Covers hooks/helpers/MCP commands, `env`, and (in `ask`/`auto`) permission
  grants (`permissions` allow/`defaultMode`, `sandbox`, `allowed-tools`, agent
  `permissionMode`). Clean folders, home (`settingSources: ["user", "local"]`),
  and non-git containers (>500 subfolders or nested repos) do not prompt.
- Commands must pass `script-trust.ts` and `shell-allowlist.ts` (no `&`); grants
  cannot allow Threadbear tools or bypass permissions (else untrustable `error`).
  Untrusted folders start with `settingSources: ["user"]`, safe non-executing
  flag settings, and `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`, surfacing
  `{ id: "claude-settings", source: "claude", file, untrusted, hash, helpers?,
  grants? }` + `system.note`.
- `patches.trust` (or `full` edit) replaces the session on next message; leaving
  `full` with untrusted grants forces `PreToolUse` `ask` (`heldGrants`).

**Looking ahead.** A first message reuses the page-open scan only if it found
nothing and all touched paths stat identically; else rescans (`look-ahead.ts`).

**Agent writes that run as code.** Below `full`, `src/code-writes.ts` forces a
one-shot card (no `allowAlways`, overriding allow rules and Auto) for edits to
unattended code: `.threadbear/patches`, `~/.threadbear`, hashed patch scripts,
`.claude/settings*.json`, `.mcp.json`, runner data dir, schedule check targets,
Claude login configs/hooks, and auto-trusted patch scripts (`patch-commands.ts`;
unfollowable patches ask on every edit and set `editsAsk`). Worktree
`setup`/`check` and `.git-blame-ignore-revs` gate separately; `teardown` counts.

**Built-in patches** (`convex`, `xcode`, `worktree`) activate by folder shape
(`.env*` reads skip >64 KB); clients render `url`/`image`/`list` via
`panels.render`.

### Git used for worktrees and deployment

Worktree, landing, format replay, upstream, and move Git calls use hostile-repo
isolation (`runner/src/safe-git.ts`): hooks, filters, merge drivers, fsmonitor,
signing, repo includes (`include.*`/`includeIf.*`), URL rewrites, and `http.*`
configs are neutralized or refused; `core.protectNTFS`/`core.protectHFS` stay
on; transfers fix `upload-pack`/`receive-pack` and restrict local pushes to
plain bare repos without hooks. Release merges, deploys, and automatic launcher
restaging disable replacement refs/grafts/commit-graphs and verify object IDs
and snapshot SHA-256 before activation.
