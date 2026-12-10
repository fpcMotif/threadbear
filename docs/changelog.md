# The changelog (`threadbear.mikecann.app/changelog`)

User-facing "What's new" page for each daily release (Mike's copy only; nothing to do in a fork).

## Where things live

- `site/changelog/<YYYY-MM-DD>.json`: one entry per `release/<YYYY-MM-DD>` tag (omit releases with no user-visible changes). Schema and lint rules (required media, no em/en dashes, no `"experiment"`, valid credits in `people.json`) are enforced by `site/scripts/changelog.mjs`.
- Media (not committed to git): place clips/images in `site/.media/changelog/<release>/` (served locally by `npm run serve` at `/media/`), then upload to R2 bucket `threadbear-site-media` with `npm run media -- upload <release>`. Uploaded filenames are immutable (cached forever) — use a new filename for any replacement.
- `npm run media -- check` verifies every media file referenced in JSON exists on the live site.
- Building writes `/changelog.json`, read by forks' Updates panel (`runner/src/changelog.ts`), so upload media before deploying the site.

## Daily changelog workflow

Find unrecorded tags (`git tag -l 'release/*'` vs `ls site/changelog`), then for each:

1. **Read commits and tag notes:**
   ```sh
   git log --no-merges --format='%h %s%n%b---' release/<previous>..release/<this>
   git cat-file -p release/<this>
   ```
2. **Draft `site/changelog/<this>.json`:**
   - `highlights`: every visible, filmable change (often 6–12; fewer for a small release) with a short title and 1–2 concise sentences naming where it lives (menu, setting, shortcut). Every highlight needs a clip or image; anything the mock cannot show becomes a plain line, never a faked image.
   - **Verify "Added" is genuinely new:** check `git log --oneline -S '<distinctive string>' -- desktop runner ios web | tail -3`. If the feature already existed, classify as `changed` or `fixed` and say what actually changed.
   - **Credit every external contributor** (PRs, ported fork commits, issues, bug reports):
     ```sh
     git log --format='%h %an | %s' <range> | grep -v 'Mike Cann'
     ```
     Also scan non-Claude `Co-Authored-By:` lines and commit bodies for PRs/forks/names. Resolve display names via `gh api users/<login> -q .name` and link via `site/changelog/people.json` (priority: X handle from `gh api users/<login> -q .twitter_username` -> fork `https://github.com/<login>/threadbear` if live -> GitHub profile). Add new people to `people.json` first.
   - **Live features only:** never mention experiments (off by default); include them under `added` the day they become standard.
   - `added` / `changed` / `fixed`: one plain line per user-visible change (merge related commits). Omit tests, refactors, docs, CI, agent instructions, and scan internals; summarize user-relevant security fixes in one plain `fixed` line.
   - **Voice:** plain words, zero internal filenames/functions, Australian spelling, no marketing fluff — check against `~/.claude/skills/mike-voice/references/ai-tells.md`.
3. **Record clips/screenshots** (below) and add `media` + `alt` fields.
4. **Build, upload, land, deploy** (run `npm ci` in `site/` if pinned Wrangler isn't installed; never use `npx`):
   ```sh
   (cd site && npm run build && npm run serve)           # visually inspect /changelog
   (cd site && npm run media -- upload <this>)
   # tb land the commit, then from main checkout:
   (cd site && npm run deploy && npm run media -- check)
   ```

## Filming & screenshots (`desktop/scripts/film.sh`)

Film the GPUI app on Tinker Desk with `desktop/scripts/film.sh` (runs against mock runner on a 2x stage without touching Mike's screen). Always use `--appearance dark --size 1240x820`, and run `film.sh stop` as soon as you finish (it holds Tinker Desk's build lock).

- **Release build:** borrow a worktree (`./borrow-worktree.sh`), `git checkout --detach release/<this>`, and run `film.sh start` in the background with a long timeout (first build can queue behind other builds); reuse via `film.sh start --no-build`. Return the worktree afterwards.
- **Settle fixtures & env before first `start`:**
  - `--turns FILE` (`MOCK_SCRIPTED_TURNS`, e.g. `demo_ci_slow`) is read once at mock start (re-edit requires `stop` + `start --no-build`).
  - `--fixtures DIR` replaces all demo threads (copy `mock-runner/fixtures/` into a scratch dir and add yours beside them).
  - Enable optional mock demos via `--mock-env TB_MOCK_RECIPES=1 --mock-env TB_MOCK_NESTED=1` (full list at top of `mock-runner/server.mjs`).
- **Automation quirks:**
  - Scripted pointer events don't reach the filmed window; use dev-app commands (e.g. `{"cmd":"dock-move","panel":"usage","edge":"right"}`; model picker `search` also presses Return).
  - `film.sh record` starts ~3 s after returning to background — sleep 6–7 s before sending the first command.
  - **Review window:** get its ID via `film.sh do '{"cmd":"window","review":"<id>"}'` and record with `film.sh record <out.mov> --window <number>`. Supply custom images via `threads.<id>.review` + sibling `mockups/` folder (or `mock` RPC with host paths) — **the built-in account-picker mock review contains Mike's real email addresses; never include private emails in any shot.**
  - **Settings window:** get its ID via `film.sh do '{"cmd":"window","settings":true}'`, record with `site/scripts/record-window.swift <id>` through `~/.local/bin/desk`, and drive clicks with a small CGEvent helper on Tinker Desk.
- **Clips vs stills & `ffmpeg` recipes:**
  - Default to **clip** whenever anything moves or transitions (no before/after sliders); use **image** only for static UI.
  - Encode clip (2x capture, cropped):
    ```sh
    ffmpeg -ss <start> -i raw.mov -t <secs> \
      -vf "crop=W:H:X:Y,fps=30,format=yuv420p" \
      -c:v libx264 -preset slow -crf 24 -threads 2 -movflags +faststart -an <name>.mp4
    ```
    Generate a matching WebP poster frame.
  - Encode still (page caps height at 520 pt, so avoid overly tall crops):
    ```sh
    ffmpeg -i shot.png -vf crop=W:H:X:Y -c:v libwebp -quality 88 <name>.webp
    ```
