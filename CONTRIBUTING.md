# Contributing to Threadbear

Thanks heaps for wanting to help! Threadbear is my own app that I use all day,
and I'm one person, so here's how I take changes. Please read it before you put
hours into a PR.

**Fixes and small polish are welcome as PRs.** I merge with rebase, so the
commits stay yours. Main moves fast though, about 150 commits a day, so by the
time I get to a PR it often doesn't apply any more. Then I write it again on
main by hand, with you as co-author on the commit (a `Co-Authored-By:` line),
and the [What's new page](https://threadbear.mikecann.app/changelog) credits
the people changes came from. So if your PR gets closed, have a look on main
first: it may well be there.

**For a new feature, or anything big, open an issue first** and say what you'd
like to build. I keep Threadbear to the things I actually use day to day, so I
say no to some good ideas, and I'd much rather do that before you've written
thousands of lines than after. If it's a yes, it lands as an experiment, off by
default: a file of its own in [runner/src/experiments/](runner/src/experiments/)
(copy one that's there) and an `experimentOn` check where it starts. I try it
for a while, then it becomes standard or comes out.

When you open a PR:

- One change per PR. Five features in one is five decisions, and I can't take
  some and leave the others.
- Rebase it on the latest main just before you open it.
- Keep docs true: [docs/guide.md](docs/guide.md) (user-visible changes),
  [docs/on-your-mac.md](docs/on-your-mac.md) (files, timers, reads or network
  calls), and [docs/forking.md](docs/forking.md) (added or moved features).
- Leave out your own planning files, like a `prds/` folder.

Run `./check.sh --quick` before opening a PR; each failing guard prints the fix command (fork PRs wait for approval before CI runs).

A commit on your fork isn't something I take as an offer, as you haven't asked
for it to go anywhere. If you'd like something brought in, open a PR.

Found a security problem? Please don't open an issue or a PR for it: see
[SECURITY.md](SECURITY.md).

[AGENTS.md](AGENTS.md) has the rest of the rules, and it's what your agent
should read first.

## How my agents take PRs and forks

This part is for the agents working in my copy.

- Before starting on a GitHub issue, run `gh pr list -R mikecann/threadbear`
  again: someone may have opened a PR for it since you last looked, and their
  hand test may know more than you can find out.
- Merge a PR with `gh pr merge --rebase`, so it shows as merged and stays
  theirs, and put anything of your own in a commit on top. Send any comment to
  them past me first.
- Work rewritten by hand from someone's PR or fork gets a `Co-Authored-By:`
  trailer for them.
- A commit on someone's fork isn't an offer. Only the fork watch schedule
  (`~/dev/me/misc/schedules/threadbear-fork-watch`) brings them in: it takes
  small, self-contained bug, test or check fixes that don't change behaviour
  (written fresh and credited with `Co-Authored-By:`), and asks me about
  features or behaviour changes. Outside that schedule, don't take a fork's
  commit unless I ask for it by name or its author has opened a PR.
