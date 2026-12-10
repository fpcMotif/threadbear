# Runner protocol: Patches

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Patches

A thread's folder can give it panels (shown beside the transcript), actions (chips above the composer), and turn-end hooks. The runner evaluates them from disk (`runner/src/patches.ts`), stores nothing, and exposes them in `ThreadSummary.panels`, `actions`, and `patches`. The runner rescans when the folder changes (and at most every 15 seconds on summary refreshes), emitting a `system.note` when a patch appears, reloads, breaks, or waits for trust after the first read.

`tb patch-check <file.ts>...` loads patch files in `tb`'s own process and prints load errors (duplicate ID, bad field, syntax error) or generated IDs without waiting for the runner. It executes top-level code (never commands) and skips the trust gate; project patches still wait to be trusted in the app.

**Discovery.** The runner scans from the thread's folder walking up to `~` (so monorepo subpackages inherit repo patches), plus `~/.threadbear/patches/` for every thread, plus every folder of every project the thread belongs to.

**Patch files:** `.threadbear/patches/<name>.ts` (or `.js`, `.mjs`). Node executes TypeScript directly (mtime changes reload the module). Default export shape:

```ts
// .threadbear/patches/reseed.ts
export default {
  actions: [
    { title: "Reseed dev DB", run: "npx convex run seed:reset && npx convex import --replace fixtures/dev.zip" },
    { title: "Explain the schema", prompt: "Read convex/schema.ts and explain it to me." },
    { title: "App Store Connect", url: "https://appstoreconnect.apple.com/apps" },
  ],
  panels: [{ title: "Storybook", url: "http://localhost:6006", note: "while npm run storybook is up" }],
}
```

**Icons.** A patch, action, or panel can set `icon` to an SF Symbol name (e.g. `"pawprint"`) or a picture path (relative to the patch file or `~/`, pointing to `.png`, `.svg`, `.icns`, `.pdf`, `.jpg`, or a `.app` bundle, resolved to absolute `iconFile`). Patch-level `icon` applies to its actions and panels unless overridden. Chips are grouped by patch with a tooltip naming the patch.

**Actions.** Specify exactly one of:
- `run`: shell command executed by `actions.run` in the thread's folder (logs an `action.run` event).
- `prompt`: message sent into the thread.
- `url`: `http`/`https` link opened directly in the browser with nothing added to the transcript (prefer `url` over `run: "open https://..."`).

**Panels.** Specify either `url` (a URL with scheme, or a function receiving live-state context that returns a URL per thread — errors populate `liveError` and hide the panel) or `items` (a native `list` panel). `{threadId}` in a `url` is replaced with the thread's ID. Cross-origin links inside a `url` panel open externally, and web panel media pauses while hidden.

```ts
  panels: [{
    title: "Worktrees", icon: "arrow.triangle.branch",
    // Called by panels.render, in the folder the patch applies from.
    items: async ({ cwd, threadId, sh }) =>
      (await sh("git worktree list")).split("\n").filter(Boolean)
        .map((line) => ({ title: line.split(/\s+/)[0], detail: line })),
  }],
```

`items` receives `{ cwd, threadId, thread, sh }` and returns `PanelItem[]` (or a promise). `sh(command)` runs through a login shell and resolves with stdout (rejects on non-zero exit or output > 16 MB). For a project patch, `sh` runs from the folder containing `.threadbear/` and may only run approved scripts (`trust.md`, "Trusting a repo's patches"); `cwd` remains the thread's folder. Rows support `section` (group heading for consecutive rows) and `trailing` (right-aligned date/count).

**Row toggles.** A list panel can define `toggle`, receiving the same context as `items` plus `id` and `on`. Rows with `toggle: { id, on, icon?, title? }` render a switch on the title line; pressing calls `panels.toggle`, runs `toggle`, and re-renders `items`. The patch persists state itself. Row toggles on a panel without a `toggle` handler are dropped. Always validate `id` before passing it to commands:

```ts
  panels: [{
    title: "PRs",
    items: async ({ sh }) => JSON.parse(await sh("node prs.mjs")).map((p) => ({
      title: p.title, url: p.url,
      toggle: { id: p.url, on: p.watched, icon: "wand.and.stars", title: `Auto-fix #${p.number}` },
    })),
    toggle: ({ sh, id, on }) => {
      if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(id)) throw new Error(`not a PR: ${id}`);
      return sh(`node prs.mjs --watch ${on ? "on" : "off"} ${id}`);
    },
  }],
```

**Live state.** Actions and panels can define `when` and `badge`, actions can define `label`, and panels can define `summary`, all receiving `{ cwd, threadId, thread, matched, sh }` where `thread` is `{ title, projects: { id, title }[] }`:
- `when`: hides the item unless truthy (re-evaluated on rename or project change).
- `badge`: returns a number, numeric string, or array (length); shown when ≥ 1.
- `label`: dynamic chip title (≤ 60 chars; errors/empty keep static `title`; ID still derives from static `title`).
- `summary`: line or up to 4 lines (≤ 120 chars each); tool-patch panels show a card at the top of Highlights with their icon, title, and `summary` (or `note`).

Live-state callbacks run on patch load, after every turn, and every 20 seconds for inbox threads. Identical `sh` commands in the same folder deduplicate per read and share results across threads for 10 seconds (joining in-flight runs), so live state should reflect folder state rather than thread state. Callbacks throwing or exceeding 10 seconds hide the item (`when`) or omit `badge`, recording `liveError` on the patch.

```ts
  actions: [{
    title: "Your turn",
    prompt: "Do my comments in Tandem, then hand back.",
    when: async ({ sh }) => JSON.parse(await sh("tandem comments --json")).comments.length > 0,
    badge: async ({ sh }) => JSON.parse(await sh("tandem comments --json")).comments,
  }],
```

**Tool patches.** A patch with `appliesTo` (glob or list of globs, e.g. `"*.tandem"`; dotfiles require a leading-dot glob) applies to any thread where an ancestor folder below `~` (or a project folder) contains a matching entry, and executes in that matched folder (`~` itself is skipped). Tool patches are also discovered from `.threadbear/patches/` in any project's folders, and receive the matching paths in `matched`.

**Hooks.** Commands the runner executes automatically; in a project patch, `run` must be a single approved repo script with plain arguments (`trust.md`, "Trusting a repo's patches"):

```ts
  hooks: [
    { title: "Typecheck", on: "turn.end", run: "./scripts/typecheck.sh", edited: "**/*.{ts,tsx}" },
  ],
```

- `on: "turn.end"` runs after each completed turn in the thread's folder and logs an `action.run` with `trigger: "turn.end"`.
- `edited`: optional glob restricting execution to turns that edited/wrote matching files.
- `tell`: `"failures"` (default), `"always"`, or `"never"`. When triggered, sends a `user.message` (`origin: "runner"`) with the last 8 KB of output to start a fix turn. Consecutive tells per hook are capped at 2 until someone else sends a message.
- Archived threads retain their worktree until hooks finish; a told failure unarchives the thread in that worktree, while a pass or untold failure keeps it archived and cleans up.
- Hooks enforce the action timeout (SIGTERM then SIGKILL to the process group), hold runner restarts and draining handovers, and emit a `system.note` (never told) if the folder disappeared.

**IDs, trust & imports.** Entry IDs are `<filename>.<title-slug>` and must be unique within a file; panels from different folders sharing a title are disambiguated with their folder name (`Convex · web`). Invalid exports record `error` in `patches` and emit nothing. Project patches load only after the repo is trusted (`trust.md`), and may only import files inside their own `.threadbear/` directory (e.g. `.threadbear/patches/lib/x.ts`) and `node:*` built-ins.

### The Convex panel

Clients display Convex's embedded dashboard (`https://dashboard-embedded.convex.dev`) using a per-deployment deploy key instead of a browser login. The client fetches credentials via `panels.convexKey` and answers `dashboard-credentials-request` with `{ type: "dashboard-credentials", adminKey, deploymentUrl, deploymentName }` only on that exact origin, using an ephemeral (non-persisted) web data store.

The deployment switcher lists the configured deployment plus Development and Production via `panels.convexDeployments`, remembered per configured deployment without altering `.env.local` or sync settings.

**Deploy key secrecy.** Deploy keys grant full admin access to their deployment and must never appear in thread events, summaries, logs, or the Convex mirror — only in the local `panels.convexKey` response. The runner names each key `threadbear-panel-<host>-<6 hex>`, verifies cached keys against `<deployment>[.<region>].convex.cloud/api/check_admin_key`, and replaces revoked keys automatically (or on `renew: true`).

**CLI sign-in flow.** If the runner's Convex CLI is unsigned (`-32040`) or lacks deployment access (`-32041`), the app calls `panels.convexLogin` (`force: true` for `-32041`), opens the returned `url`, shows `code`, and polls with `check: true`. Clients must only open `url` if it is strictly `https://auth.convex.dev/device` (no custom port or username); any other URL aborts sign-in.
