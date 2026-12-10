# Runner protocol: What a trusted patch shares

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## What a trusted patch shares

A trusted project patch runs in the runner's own process (in box mode, a child of its own) as the local user, sharing Node's built-in modules, JavaScript intrinsics, the environment, and every user-writable file with the trust checks. Under the developer trust model (`trust.md`, "Trusting a repo's patches"), trusting a repo's patches is equivalent to installing an editor extension: the trusted patch's code is trusted. Its ability to inspect or alter runner state, bypass checks, run programs, or modify hooks is by design, not a security finding.

What *is* a security boundary violation is unapproved code reaching a patch: an agent below Full access writing a patch or any file a patch loads or runs automatically, or an untrusted repo's patch loading at all.

Two defense-in-depth hygiene measures remain so a buggy trusted patch does not silently corrupt checks for other repos or Claude Code hooks:

- **Early module capture (`runner/src/trusted-fs.ts`):** trust checks use their own references to `node:fs` and `crypto.hash` captured at runner startup before any patch is imported, and freeze `node:path`, `fs.Stats`, and `fs.Dirent` prototypes.
- **Clean automated-command environment (`runner/src/startup-env.ts`):** commands the runner executes automatically (hooks, worktree `setup`/`teardown`, live commands, schedule checks, and trust-check subprocesses) start from the pre-patch startup environment plus thread variables, stripped of code-loading variables (`isLoaderEnv` in `runner/src/script-trust.ts`: shell startup vars, `NODE_OPTIONS`, `LD_*`, `DYLD_*`, `BUN_CONFIG_*`, and Python/Ruby/Perl/Java loader vars). Interactive or user-initiated commands (agent CLIs, pressed actions, home patch commands) inherit `process.env` as-is.
