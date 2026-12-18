# Phase 29 — full progress record

The full record of each phase 29 slice and pass, in order. AGENTS.md keeps
the plan and a summary of at most five lines per entry and points here.

Phase 29 was opened on 2026-12-18. The CTO proposed its plan on
2026-11-30, at the close of phase 28, and the Chairperson approved it
unchanged on 2026-12-18 ("phase 29 approved"). The plan is in AGENTS.md
under "Current phase" and moves here when the phase closes.

Starting point: main at 83f5655, level with origin/main; engine 1,453
tests, app 12,453 checks across 69 suites (the phase 28 close). The Mac
had been rebooted about five days before the phase opened, so the
emulator, Metro and every scratchpad worktree of the earlier sessions
were gone; nothing in the repository was affected.

One point of the plan was left open by its own wording: item 1 (a) named
the fee guard's behaviour as a decision for the Chairperson and gave the
CTO's recommendation (a stated margin in the reviewed fee, the guard kept
exact against the fee shown). The approval was of the plan as a whole, so
the recommendation is taken as approved; the size of the margin was not
part of it and is reported to the Chairperson before that slice is
committed.

Decisions of the Chairperson on 2026-12-18, after the phase opened:

- The fee guard (item 1 (a)): a worst-case fee with a stated margin is
  the approach for the MVP, and it is to be listed as an item to review
  before production. The slice that builds it adds that item to
  docs/MAINNET_READINESS.md.
- The two demo ENS names (qzv7hk2wmt.eth and xk9fdq4rvz.eth, expiring on
  2026-12-22) are not renewed: the Chairperson asked whether they are
  needed for a current or future test case, and they are not. No phase 29
  item uses them; the offline suites use recorded values, not the live
  names (the one mention, in app/scripts/check-nfts.mjs, is a fixture);
  feature row 75 was proven live in phases 23 and 26. What stops working
  is the demo's name steps (docs/DEMO.md, warning 7). The registrar's
  grace period is 28 days (GRACE_PERIOD, pinned in
  packages/chains-evm/src/ens-register.ts and re-read on-chain before
  every quote), so a renewal at 0.613701 test USDC per name stays
  possible until 2027-01-19; after that a name would have to be
  registered again, and the engine's price code adds a decaying premium
  for a name that has just left its grace period (what that premium would
  be for these names was not worked out).
- The local branch backup/p28-pre-squash was deleted. It held the eight
  commits that the squash of 2026-11-30 turned into four; its tip
  (1f1a7a4) differed from the squashed commit 24ae937 only in AGENTS.md
  and docs/phases/phase-28.md, so no code was unique to it. It was never
  pushed.

No entries yet.
