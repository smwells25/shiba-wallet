# Agent rules — verifying, committing, worktrees and the scratchpad

Read this before verifying a slice, committing, pushing, creating a
worktree, or keeping files that must survive in the scratchpad. Other
tasks do not need this file. The "original standing rules" section was
moved verbatim from AGENTS.md on 2026-11-20.

## Later rules (read first)

Where these rules differ from the older text below, these win. Every
other rule in the older text still applies.

Collected on 2026-11-20 from the phase records, each with the date it
was learned:

- No agent uses `git stash`, in any worktree (2026-12-27). The list of
  stashes is one list shared by every worktree of the repository, so a
  `git stash pop` in one worktree can take what an agent in another
  set aside (it happened: docs/phases/phase-35.md, "The stash incident
  of 2026-12-27"). Set work aside with a patch file
  (`git diff > <file>`) or a scratch commit in your own worktree. The
  one entry the list holds is a held item (docs/OPEN_ITEMS.md, Q-13)
  and is never dropped, popped or applied.
- Worktrees are APFS clones made by `.local/helpers/mkwt.sh <name> [ref]`
  (set SHIBA_SCRATCHPAD to the session's scratchpad folder). The script
  clones both node_modules folders and builds the engine once; never
  build node_modules symlinks by hand. The symlink-farm worktree
  described below is retired (2026-10-20), and in a
  clone worktree the runner's bundle step passes, so --skip-bundle is
  only a time saver.
- "Recorded here" below means AGENTS.md (a summary of at most five
  lines, in a current-phase block that is rewritten, not appended to)
  and docs/phases/phase-NN.md (the full record). What a slice or pass
  leaves open goes into docs/OPEN_ITEMS.md, and a phase's closing status
  cites that register's ids.
- The `git reset --hard` and `git clean -fd -e node_modules` in the older
  text run only inside a reused verify worktree, NEVER in the main
  checkout, which may hold uncommitted work; a fresh mkwt.sh worktree
  needs neither.
- The runner is `npm test` at the root of the worktree (add
  `-- --skip-bundle` to save time). After mkwt.sh, check that it printed
  "BUILD OK": it prints READY even when the build failed.
- Commit in the main checkout, directly on main (this project uses no
  feature branches or pull requests). For a patch made in a separate
  worktree, run `git apply --index <patch>`: it updates both the index
  and the files, so the checkout does not fall behind its own commit. If
  it refuses because the main checkout has uncommitted edits in those
  files, stop: a subagent asks the CTO and the CTO asks the Chairperson;
  never stage whole files. Make the patch so that it holds new files too
  (in the worktree: `git add -N <each new file>` then
  `git diff --binary > <patch>`; never `git add -N .`, which also picks
  up the untracked `.ready` file mkwt.sh leaves at the worktree root); a
  plain `git diff` leaves untracked files out without saying so. When the changes
  are already in the main checkout's files (a shared working tree), stage
  them with `git apply --cached <patch>` instead. Either way confirm that
  `git diff --cached | git patch-id --stable` equals
  `git patch-id --stable < <patch>` (compare against the patch file itself, not against a fresh
  `git diff` in the worktree). Commit with plain
  `git commit`. Push with `git push origin main` only when the
  Chairperson's instructions for the session allow pushing.
- Check CI with `.local/helpers/ci-check.sh <commit> [poll-seconds]`
  (git-ignored; it reads the public GitHub API). This Mac has no `gh`
  binary.
- Touch the scratchpad (the session's own, and any older session's
  folder that still holds worktrees) at the START of every day's work; an idle gap of
  three days loses everything under /private/tmp (2026-10-25, 2026-11-15).
- A patch cut against an older base must be re-applied on the current
  HEAD before its runner result means anything: check the apply exit
  code and the suite count, not only "ALL GREEN" (2026-11-09).
- mkwt.sh builds the engine when it creates the worktree; after applying
  a patch that touches packages/, rebuild the engine dist
  (`npm run build`) before running app suites (2026-11-08).
- Run the full offline runner on a docs-only change too: several app
  suites read files under docs/ and pin sentences in them (2026-10-14).
- A fixture recorded from zone-dependent output is recorded under
  TZ=UTC; CI runs in UTC (2026-10-27).
- When agents share a working tree, stage hunks or a verified patch
  (`git apply --cached`), never whole files (2026-10-19).

## The original standing rules (verbatim)

- Every slice is verified by the CTO in an isolated worktree with the
  offline runner before it is pushed, then recorded here, then CI is
  checked. When several agents work in the main checkout at once, a
  slice's commit must stage shared registries (scripts/ci/suites.mjs,
  readiness ids, check-readiness expectations) from a FILTERED copy that
  holds only the lines whose files are in that commit; the verify run
  and the commit must use the same snapshot of the diff (2026-10-10: a
  registration added by another agent between the verify run and the
  commit broke CI with "lists scripts that do not exist").
  When a record is appended from a shell heredoc, quote the delimiter
  (<<'EOF') and substitute the commit hash afterwards: an unquoted
  heredoc executed a backticked example command and blanked a sentence
  (2026-10-11). The verify worktree must resolve @shiba-wallet/* to ITS OWN
  packages: its app/node_modules is a real directory of symlinks into
  the main checkout's app/node_modules except @shiba-wallet, whose
  entries point at the worktree's packages (lesson of 2026-10-09: with
  a plain symlinked app/node_modules the app checks ran against the
  main checkout's dist, i.e. whatever another agent was building).
  A VERIFY RUN IS VALID ONLY IF ITS APPLY STEP SUCCEEDED: before the
  checkout run `git reset --hard` AND `git clean -fd -e node_modules`
  (an untracked file from a previous apply blocks the checkout and the
  runner then silently tests the OLD tree — 2026-10-14, twice: the
  printed counts equalled HEAD's), print the checkout and apply exit
  codes and the changed-file count, and compare the touched suites'
  counts with the agent's report before trusting ALL GREEN.
  RUN THE WORKTREE RUNNER WITH --skip-bundle IN A SYMLINK-FARM WORKTREE
  (SUPERSEDED IN PART 2026-10-28: in an APFS-clone worktree made by
  .local/helpers/mkwt.sh the bundle step PASSES — pass p23-build ran the
  runner with it, 2,318 modules — so --skip-bundle there is a time saver,
  not a necessity): the expo-export bundle
  smoke test passes only in the main checkout (Metro follows the
  worktree's node_modules symlinks only into folders it watches, and
  the worktree's workspace root is itself — 2026-10-18: "Unable to
  resolve module expo" after an hour of cache and Watchman theories);
  the bundle step is covered by `npm test` in the main checkout and by
  CI.
- THE SESSION SCRATCHPAD LIVES UNDER /private/tmp, WHICH macOS CLEANS
  DAILY (files not touched for three days are deleted around 00:00
  local time): on 2026-10-14 it deleted 269–270 tracked files and the
  .git link of BOTH the Metro worktree wt-app and the verify worktree
  wt-verify (restored with `git ls-files -d -z | xargs -0 git checkout
  --` after recreating the `gitdir:` file), and the phase-15 page
  builder. Before every verify or Metro run, check `git worktree list`
  for "prunable" and `git ls-files -d`; keep helpers that must survive
  in the git-ignored .local/ folder of the main checkout (.local/fu
  holds the shareable-page builder and its base, .local/helpers the
  co-signer helper and the emulator / dev-build scripts), never only
  in the scratchpad; `find <scratchpad> -type f -exec touch {} +`
  buys three more days for the rest (the JDK, Gradle caches and
  node_modules clones).
