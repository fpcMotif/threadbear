# Bringing in Mike's updates (for an agent)

You are in a thread bringing a signed `mikecann/threadbear` release (`upstream`) into the user's fork (`origin`) without losing their own commits on `main`.

- Threads started by the runner (`runner/src/bring-in.ts`, controlled by `releases.bringIn` in `runner.json`: days, `"important"`, or `"off"`) preview and settle conflicts without checking out or running anything from the release until the user says go (Section 2).
- Threads started by **Let's Discuss** use Section 1 to review the release first and only proceed to Section 2 once the user says to.
- In Ask/Auto modes (Claude Seatbelt sandbox or Codex read-only sandbox), full local `./check.sh` fails fast inside the sandbox; use targeted `--only` checks where possible and run `tb land --full` in the foreground so the Threadbear approval card runs the landing check outside the sandbox.

## 1. See what's coming

- Run `tb updates` (or `tb updates check` to fetch first) to see the newest release tag (`release/YYYY-MM-DD`) and its verified commit ID.
- **Only merge that verified commit ID.** Never merge `upstream/main` and never merge anything under `refs/threadbear/upstream-incoming/`. If `tb updates` no longer lists the release or reports a different commit ID, stop and report it rather than merging.
- Inspect changes using `--no-replace-objects` on every git command reading the release:
  ```sh
  git --no-replace-objects log --no-show-signature --no-merges main..<commit>
  git --no-replace-objects log --no-show-signature --no-merges <commit>..main
  ```
  Keep everything from `<commit>..main`.

## 2. Preview the merge without checking anything out

**Run nothing from the release until the user says go:** no checks, no `npm ci`, no builds, no tests, and do not check its files out into a worktree (Threadbear loads `.threadbear/` patches and hooks from worktrees on disk).

Preview in git's object store with config/drivers disabled (requires git ≥ 2.40):

```sh
scripts/merge-preview.sh <commit>
```

Inspect the diff with external diff/textconv disabled:

```sh
git --no-replace-objects diff --no-ext-diff --no-textconv main...<commit>
git --no-replace-objects log --no-show-signature --no-merges --no-ext-diff --no-textconv main..<commit>
```

Prepare a standalone scratch folder outside every checkout (even when the merge is clean — Section 4 uses it):

```sh
scripts/merge-preview.sh --prepare "${TMPDIR:-/tmp}/tb-bring-in-<thread id>" <commit>
```

- Resolve every clashing file under `<dir>/files/` with Edit (Section 4 rules) until no conflict markers remain. Do **not** execute anything from that folder.
- Deleted/moved-on-one-side files and releases containing format commits are settled after go (`replay-over-format.sh`).
- If a conflict requires a user decision, settle the rest and ask about that one when asking for go.

## 3. Tell them, and ask

Summarize briefly:
1. What the release brings and which of their changes clashed (and how you settled them in the prepared folder).
2. Any manual follow-up needed (e.g. a `runner/launcher/` change takes effect only after running `runner/scripts/install-runner.sh` in a terminal).
3. Any half-finished features or skipped tests in the release.
4. That if a new or updated check from the release fails on their code, you will update their code to satisfy the check (never weaken the check) and show them the diff after landing.

Ask whether to proceed. Nothing from the release has run yet.

## 4. Once they say go: merge, settle clashes, check

Merge inside this thread's worktree (`docs/thread-worktrees.md`) using the prepared folder:

```sh
scripts/merge-prepared.sh "${TMPDIR:-/tmp}/tb-bring-in-<thread id>" -m "Bring in Mike's release <date>"
```

- **Refusal on object substitution:** `merge-preview.sh`, `merge-prepared.sh`, and `replay-over-format.sh --merge` read with replacement objects, grafts, and commit-graph disabled, and refuse a repo containing `refs/replace/` or `.git/info/grafts`. If refused, stop and ask the user before deleting them (`git replace -d <id>` or removing `.git/info/grafts`).
- **Fallback without a prepared folder (git < 2.40):** verify `git for-each-ref refs/replace/` is empty and `.git/info/grafts` does not exist, then merge with both disabled:
  ```sh
  node runner/scripts/deploy-git.mjs . merge --no-ff -m "Bring in Mike's release <date>" <commit>
  ```
- **Always merge, never rebase or cherry-pick:** Mike's commits must keep their SHAs so the runner recognizes the release as merged (`tb land` preserves merge commits automatically).
- **Releases with a format or split-tool commit** (listed under `# format-subject:` or `# format-tool:` in `.git-blame-ignore-revs`): merge with:
  ```sh
  scripts/replay-over-format.sh --merge <commit> -m "Bring in Mike's release <date>"
  ```
  On conflict, resolve, `git commit`, and re-run it. If this checkout lacks the script or has an older version (e.g. before `# format-tool:` support), fetch the release's own copy cleanly from the official repo without extracting executable code from the local object store (first verifying `refs/replace/` and `.git/info/grafts` are absent):
  ```sh
  replay_dir=$(mktemp -d "${TMPDIR:-/tmp}/tb-format.XXXXXX")
  git_exe=$(command -v git)
  bootstrap_git() {
    (cd "$replay_dir" && env -i PATH="$PATH" HOME="$replay_dir" XDG_CONFIG_HOME="$replay_dir" \
      GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_CEILING_DIRECTORIES="$replay_dir" \
      NoDefaultCurrentDirectoryInExePath=1 "$git_exe" "$@")
  }
  bootstrap_git init -q --bare --template= "$replay_dir/objects.git"
  bootstrap_git -C "$replay_dir/objects.git" -c fetch.fsckObjects=true fetch --depth=1 --no-tags -- https://github.com/mikecann/threadbear.git <commit>
  for file in format-replay.ts safe-git.ts platform.ts trusted-fs.ts startup-env.ts; do
    bootstrap_git -C "$replay_dir/objects.git" show "<commit>:runner/src/$file" > "$replay_dir/$file"
  done
  node "$replay_dir/format-replay.ts" --merge <commit> -m "Bring in Mike's release <date>"
  ```

### Conflict resolution rules

- If Mike's release supersedes their change, keep Mike's and tell them.
- If Mike moved or refactored code they customized, port their customization onto Mike's new structure.
- If the two conflict functionally, stop and ask which they want.
- **`API_VERSION` / `BACKEND_API_VERSION` collision:** always keep Mike's numbers in `convex/version.ts` and `runner/src/sync.ts` (App Store phones expect them) and renumber fork-only API versions above Mike's highest number everywhere they are checked.
- **ESLint suppressions:** a burst of lint errors in one file means a new violation exceeded `eslint-suppressions.json` — fix the new violation; never hand-edit `eslint-suppressions.json`.
- Check their patches (`.threadbear/patches/`, `~/.threadbear/patches/`) and `runner.json` still work against `docs/protocol/patches.md`.

### Run checks

Run `./check.sh --all` and ensure everything passes before landing. Below Full access (Seatbelt sandbox without a check host), run whatever targeted `--only` checks work and either ask for Full access / a check host or run `tb land --full` in the foreground (so the approval card runs `./check.sh --quick --fresh` outside the sandbox; if `.threadbear/` changed, ask them to click the Land chip or switch to Full access after reviewing those files).

## 5. Land

- If checks pass and every clash matched Section 3 (plus any fix to their code for a newly added release check), run `tb land` (foreground below Full access; background with 2 h timeout in Full access).
- **Ask again before landing** if a pre-existing check failed, if fixing a failure requires altering a check, or if you had to rework something not disclosed in Section 3.
- If the release added/changed a format command or its config in `.git-blame-ignore-revs`, `tb land` stops and prints `tb land --allow-format <id>`: show that diff and ask the user before passing `--allow-format <id>`.
- Rollback if anything breaks post-land: `git revert -m 1 <merge commit>` on `main`.

## 6. Offer to push

`tb land` does not push unless `pushAfterLanding` lists the repo. If `git log origin/main..main` is non-empty, ask whether to run `git push origin main`. If `origin` uses HTTPS on GitHub, check `gh auth status` first: if the `workflow` scope is missing (needed whenever `.github/workflows/` changed), ask them to run `gh auth refresh -h github.com -s workflow` in a Terminal (or switch to SSH).

## 7. Offer Mike a check-up

After landing (or if they decline to land), run:

```sh
tb checkup --text "<1–2 plain sentences on any clash, failed check, or patch fix — zero private project names or fork file paths>"
```

- Show the exact scrubbed draft in your reply and offer a card: **Send** (`tb checkup --post`), **Skip** (`tb checkup --skip`), or **Never ask** (set `"releases": { "checkup": false }` in `runner.json`, then `tb checkup --skip`).
- If they request wording edits, re-run `tb checkup --text ...` and show the new draft before posting (`--post` sends the exact last draft shown).
- If `gh` isn't signed in, give them the draft and Discussion link to paste manually. If check-ups are disabled or the Discussion isn't open, skip this step silently.
