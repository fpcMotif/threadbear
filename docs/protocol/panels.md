# Runner protocol: Highlights, panels and connectors

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Highlights

Highlights tracks what a thread made, shared, and pinned (`Highlight`,
`ThreadHighlights`, `CiRun` in `runner/src/protocol.ts` and
`runner/test/helpers/protocol-check.ts`), scanned incrementally with no model:

- **Extracted:** user-viewable written files (`.md`, `.html`, `.pdf`, images,
  video, `.csv`, `.txt`; code edits go in `edited`, max 200), existing
  files/URLs passed to `open`, Markdown/bare URLs (<=2,000 chars) and existing
  absolute/`~/` paths in `assistant.text` (GitHub PR URLs become `pr`), `gh pr
  create` URLs, and `git commit` lines (`pushed: true` on matching `git push`).
  `highlights` holds pins first then newest up to 80 (pins never evicted);
  `brief` holds the librarian's line; `runs` holds CI runs.
- **Pins:** `pin { path? | url?, title?, note?, show? }` pins an existing file
  or URL (<=2,000 chars); `unpin { id }` removes it. `show: true` emits a
  `panelRequest` (`panel: "highlights"`, `highlight: <id>`) so the app opens it
  beside Highlights (fetching first if missing, falling back to Highlights if
  gone) and acks via `threads.panelShown` (waits <=2 s). Files never launch in
  external apps; links open only if web pages.
- **Windows file guard:** refuses UNC shares, device paths, mapped drives, and
  trailing dot/space names before probing; checks symlinks/junctions without
  following unsafe targets; uses checked handles for reads/thumbnails/saves;
  verifies volume + file ID on drags against hard-link swaps.

### Worktrees

A patch default export `worktree: { setup?, check?, teardown?, keep? }` opts new
threads into per-thread worktrees (full rules in
[docs/thread-worktrees.md](../thread-worktrees.md); script trust in trust.md,
"Trusting a repo's patches"). First patch in the thread's folder chain wins
(`~/.threadbear/patches/` and project folders excluded; invalid configs report
`error`). Unless `worktree: false`, new threads get `thread/<id8>` (or
`slot-<n>` with `keep`), run `setup` (`trigger: "worktree.setup"`), and set
`worktree` on summary. `tb land` rebases onto `main`, locks
`threadbear-land.lock` (`threadbear-land-queue/`), re-rebases, runs `check`,
fast-forwards by checked SHA (`--ff-only`; refuses dirty `main` or mutating
`check`), and pushes only for `pushAfterLanding` repos. Archiving/deleting runs
`teardown` (`trigger: "worktree.teardown"`, only while still on its branch) and
removes merged worktrees (re-created on next message).

## Showing panels

`show_panel { panel, where?, reload? }` focuses or opens a panel without moving
or resizing an open one (`PanelRequest` in `runner/src/protocol.ts`). `panel`
accepts `highlights`, `browser` (`threadbear.browser`), `patches` (if present),
a thread panel id/title, or `usage`/`updates`/`connectors`; `reload: true`
reloads a web panel URL; `where` (`tab`/`left`/`right`/`top`/`bottom`/`window`)
applies only when closed.

The runner stores `panelRequest` on the thread (replacing prior ones); the app
shows it when frontmost with the thread in the main panel (retrying transient
highlight-fetch errors), then clears via `threads.panelShown` (forwarded across
handovers; user messages also clear it). `show_panel` waits <=2 s for ack.
`threads.showPanel` (`tb show-panel`) checks app connection before forwarding to
draining runners; `browser` requires `hello.browserPanel: true`. BrowserBear
uses this for agents'-browser `handoff`; a tab marked Your turn still opens
Browser on thread selection after a message clears `panelRequest`.

### The Browser panel

The desktop Browser panel (`desktop/gpui/src/agent_browser.rs`) uses
BrowserBear's private Unix socket
(`~/Library/Application Support/BrowserBear/browserbear.sock`). It lists pages a
thread is using with a still and Show window button; pages run in their own real
windows (Helium agents' browser or a user Chrome profile), never streamed or
driven through the panel.

- `panelState`: reports connected Chrome profiles and thread-associated pages;
  agents'-browser pages come from `agent/tabs.json` in BrowserBear's folder
  (which also names `browser`).
- `{cmd:"panelStill",thread,args:{tab,profile,width}}`: returns `{data,at}`
  (small base64 JPEG, or `data: null` when unavailable). Refreshed at most every
  3 s in the agents' browser and 20 s in Chrome profiles (avoids holding
  Chrome's debugging banner), and never captured for a page handed to the user
  in their own Chrome.
- `{cmd:"panelShow",thread,args:{tab,profile}}`: brings the page's real window
  to the front.
- `markDone {tab}`: completes a page waiting on `handoff --wait`.

BrowserBear verifies `thread` owns `tab` in that exact `profile` (`agent-chrome`
for the agents' browser), as tab numbers collide across profiles. Replies use
`{id,ok,result|error}`. No cookies, passwords, OAuth tokens, or browser profile
files are read or imported; stills stay in memory on this Mac. Both sides ignore
unknown fields.

## Pull requests

Clicking a `github.com` PR link opens dock panel `threadbear.pr:<canonical url>`
(follows thread unless dragged out). `runner/src/github-pr.ts` runs `gh` with
`-R owner/repo` from the temp dir, never inside a checkout, so no repo git
config or hooks run (`PrView`, `github.*`/`prWatch.*` in `runner/src/protocol.ts`
and `runner/test/unit/rpc-registry.test.ts`). Clients call `github.pr` (`files:
false`) and `github.prFiles` in parallel (falling back on `-32601`);
`github.prStates` caches 300 PRs/repo (60 s, invalidated by `github.prAct`);
`github.prStatus` batches <=40 PRs via GraphQL (30 s). All `github.*` PR RPCs
are excluded from thread keys (`rpc-gate.ts`). `prWatch.set`/`prWatch.list`
(`pr-watch.json`) poll every minute, waking the thread on conflicts/failing CI/
reviews, prompting to merge once approved, and snoozing 1 d while awaiting
review.

## Connectors

Monitors Mike's Connectors gateway and claude.ai connectors (`runner/src/connectors.ts`;
`ConnectorsStatus`/`ConnectorService` in `runner/src/protocol.ts`).

**Discovery & transport security.** URL precedence: `THREADBEAR_CONNECTORS_URL`
(`off` disables), `runner.json` `connectors.url` (`""` or `connectors.enabled:
false` disables), else the `connectors` MCP server `url` in the main login's
`~/.claude.json` (only that field). Because calls carry tokens,
`runner/src/secure-url.ts` requires `https:` or loopback `http:` (`localhost`,
`127.0.0.0/8`, `[::1]`) with no userinfo; invalid URLs disable the gateway with
no fallback (`state: "off"` + `error`). Every request (including `/health`)
refuses redirects.

**Status (`/health`).** Polls `GET <base>/health` every 3 m and on
`connectors.status` with `refresh` (1 at a time, 5 s timeout; clients never call
the gateway directly) and pushes `connectors.updated`. `upstreams` is parsed
leniently as an id->state map (`ready`, `needs_sign_in`, `idle`, `connecting`,
`error`, `disabled`) or list of `{ id, title?, state, message?, connectUrl? }`
(unknown fields ignored; default `connectUrl` `<base>/admin/connect/<id>`,
relative resolved against base, non-`http(s)` dropped). Activity-bar icon shows
accent dot for `signed_out` and grey for unreachable/`connecting`/`error`.

**Sign-in errors (untrusted tool text rule).** Sign-in signals derive strictly
from tool identity and call failure, never from untrusted tool output text
(`signInSignal` in `connectors.ts`):

- **claude.ai:** failed call to `mcp__claude_ai_<Service>__*` starting with
  `MCP server "claude.ai <Service>" needs you to sign in again` (optional
  `Error:` prefix) -> `https://claude.ai/settings/connectors`. Success never counts.
- **Gateway:** call to `mcp__connectors__<prefix>__sign_in` or failed call to
  `mcp__connectors__<prefix>__*` (excluding `connectors__*`) only nominates
  candidates (prefix + any `/admin/connect/<id>` id); runner re-queries `/health`
  and flags only candidates confirmed `signed_out`.
- **`end_turn` nudge:** an uncovered sign-in error refuses `end_turn` once with
  `Not ended yet: this turn ran into` naming each service and connect URL; the
  second call is accepted.
