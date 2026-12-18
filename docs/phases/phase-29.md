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

## Entries

- [x] Slice p29-A — ITEM 1 (b) TO (d): AN "APPROVED" LINE AFTER THE DEVICE
      PROMPT, THE REVOKE CONFIRM'S OWN SENTENCE, PENDING CARDS SETTLED BY
      THE RECEIPT, THE SWITCHER HINT (commit 472ffb5; 32 files, +530 / −43,
      no new file, no new dependency; engine 1,453 unchanged; check-lending
      118 → 131, check-subscriptions 206 → 209, check-dca 177 → 180,
      check-multisig 445 → 451, check-i18n 256 → 258, check-7702 179 → 184,
      check-pending 399 → 407; offline runner ALL GREEN in the CTO's
      isolated worktree on HEAD 797aed9 with --skip-bundle: apply 0 / 32
      files, the staged patch id f908ff93de1f equal to the agent's and to
      the one committed, app 12,493 across 69 suites, lint 0/0, tsc clean;
      the pre-commit scan clean; 17 hand mutants and the in-suite mutants
      caught by the agent; the CTO read the pre-prompt-guard, aa.ts,
      pending-transactions, delegation and AccountSwitcher hunks and four
      call sites; NOT SEEN ON A DEVICE, nothing live). (b) FINDING 2. The
      cause, read from the code and from React Native 0.86.3's sources:
      after the prompt returns, signWith (app/src/wallet/WalletContext.tsx)
      derives the signing key synchronously (BIP-39's PBKDF2, then the
      BIP-32 path) and nothing waits until the send's first network
      request, and React Native hands a commit to the platform only at the
      end of a task, so the 'final' line stayed for the whole stretch. That
      the derivation fills the 15 to 16 s is inferred, not measured.
      pre-prompt-guard.ts gains the stage 'approved' and
      afterDeviceApproval(step), which sets the stage and waits one task
      (a zero timer) so the line is drawn before the key work; the phrase
      the prompt opened is held for up to 30 s (biometric.ts), so the wait
      does not cost a second prompt. Called at 18 sites: Lend, Bridge,
      Swap, Staking, Handle, Send (smart-account quote only), Guardians,
      Inheritance, OwnerRotation, Passkey install and remove, Sessions
      install, subscription start, DCA start and revoke, ApproveRecovery,
      Multisig, WalletConnect. No stage on the passkey-signed paths (their
      prompt runs inside the send, so the screen cannot see it return; a
      check pins that) and none for cold signing. The subscription and DCA
      re-quote hint is hidden while the stage is 'approved'. The new
      string, aa.prePrompt.approved: "Approved. Preparing your signing key;
      this can take several seconds. Nothing has been signed yet." with a
      Spanish draft; announced once like the other stages. (c) FINDING 5.
      The revoke is the same self-sponsored type 0x04 transaction with one
      authorization naming the zero address; no simulation runs for either
      action because the app's eth_call carries no authorization list.
      delegation.ts gains REVOKE_NO_SIMULATION_NOTE: "No pre-flight
      simulation: this transaction removes the code at your address before
      its call runs, and a simulation would run against the code that is
      there now, so it could not show what removing it does. The
      transaction sends 0 ETH to yourself; only the network fee is spent."
      (d) FINDING 6. The cause differed from what the brief implied: a
      pending record was removed only by a bundler refusal, by Activity's
      own re-read (on focus and every 15 s, three operations per re-read,
      only for the network and account shown) or by "Check status"; a
      screen that had read the receipt never told the registry.
      waitForAaReceipt now calls settleAaOperationIncluded, and the pending
      recorder's new settle removes the record as "Check status" does, on a
      receipt only, never on a timeout. FINDING 7. On Android a throttled
      scroll event is dropped, not delayed (ReactScrollViewHelper.kt), so
      the last offset of a drag or fling could be missed; the switcher now
      also records the offset from the drag-end and momentum-end events.
      FOUND, NOT FIXED: the callers that poll client.waitForReceipt
      directly (SessionsScreen, PasskeyScreen, passkeys.ts, sessions.ts,
      recovery.ts) still rely on Activity's poll; SET_CODE_NO_SIMULATION_NOTE
      has no exact-text pin in check-7702; on a network with no indexer,
      settling removes the operation's only trace in Activity sooner than
      before. NOT VERIFIED, for the emulator pass: the 'approved' line
      drawn after the fingerprint and how long it stays (Send, Lend, a
      subscription start, Multisig, WalletConnect), TalkBack speaking it
      once, the revoke sentence on screen, no pending card after a send the
      screen saw confirmed, the hint on a drag, a fling and TalkBack's
      scroll gesture; iOS.

- [x] Slice p29-C — THE DESIGN OF ITEM 2, PARALLEL SMART-ACCOUNT OPERATIONS
      (read-only, no file changed; sources fetched on 2026-12-18: Kernel at
      tag v3.3, EntryPoint v0.7.0 NonceManager.sol, ERC-4337 and ERC-7562,
      Alto at 214b76b7, Rundler at bede475b; the CTO re-read getNonce and
      confirmed that describeAaError has no AA25 mapping). A DEFECT TODAY:
      every owner operation uses nonce key 0 and reads the nonce at
      'latest' (packages/chains-evm/src/smart-account.ts getNonce), which
      does not see operations waiting in the bundler, so a second send
      made while the first waits gets the same nonce; nothing in the app
      prevents it, and the pending record stores no nonce. Alto's source
      then either refuses it (AA25) or, when both fee fields are at least
      110 % of the first's and the first is not yet in a bundle, replaces
      the first. THE PROPOSED FIRST VERSION: up to four root lanes, the
      Kernel nonce key being the integer 0 to 3 (mode and type bytes 0x00
      route to the root validator, per ValidationTypeLib.decodeNonce and
      Kernel.validateUserOp); only self-paid sends from the Send screen,
      from a deployed Kernel or an already delegated EIP-7702 account,
      never multisig, USDC-fee, cold-signed or passkey operations; the lane
      and nonce stored on the pending record from the signed operation; a
      reservation (outflow plus the displayed worst-case fee) per waiting
      operation, summed into the next quote's balance check and the Max
      button; a "lane busy" refusal before any prompt on every other
      root-lane path; "Send again" pinned to the original lane and nonce; a
      dropped operation's lane reused first, which invalidates it; no
      signed operation ever held on the phone for later. Rejected: a random
      key per operation (a dropped operation would stay valid for ever, so
      a resend could pay twice). Engine: a root-lane key helper, a nonce
      key option on sendCalls, estimateBeforeSigning and
      buildUnsignedOperation refused for specs that have their own lanes,
      and an option to treat the EntryPoint deposit as zero above lane 0.
      App: a pure lanes module, the lane threaded through quote, pre-prompt
      check and send, new optional record keys, a "its place was used by
      another operation" state, plain sentences for the bundlers' refusals,
      a new suite check-lanes.mjs. UNVERIFIED in the design: that a third
      party could land a stale signed operation (from memory of the
      beneficiary model); how the sponsorship paymaster and the ERC-7677
      USDC path behave with two waiting operations; whether a bundler's
      estimate accounts for operations already waiting. SEVEN QUESTIONS FOR
      THE CHAIRPERSON, put to them on 2026-12-18 as four (the guard first
      and on its own; parallel sends on the Send screen only; a cap of
      four; no on-phone queue and no paid cancel in the first version);
      nothing user-facing is built before the answer.

- [x] Slice p29-E — A TEST-NETWORK SCRIPT FOR THE LANES, AND ITS LIVE RUNS
      (commit 8dc7212: scripts/testnet/parallel-lanes-smoke.mjs, 1,743
      lines, new, in no suite; patch id 32967348a4cc equal to the agent's;
      its --self-test, 59 checks with no network and no key, passed in the
      main checkout; the offline runner unchanged with it present, per the
      agent; the pre-commit scan clean. The CTO read the configuration, the
      masker, the sign-without-send path and the whole run path before any
      run: submissions are reached only with PARALLEL_LIVE=1, the build
      transport refuses eth_sendUserOperation, every log line passes the
      masker, and no log held a URL path, the project id or a word of the
      phrase). LIVE RUNS BY THE CTO on 2026-12-18, 20:03 to 20:09
      UTC, from the main checkout, one subshell per run, each after its dry
      run; the dev owner 0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C and its
      deployed Kernel 0xc995E49acA5C888F4FF1E50E8467E9fFc31CC5AC, ZeroDev's
      bundler; every operation a 0-value call to the owner; the script
      re-read every bundle receipt, the UserOperationEvent logs and the
      nonces on a second public RPC, and the CTO re-read the two q1 Sepolia
      receipts on a third (status 1, blocks 12364918 and 12364919, to the
      EntryPoint). The run records are the git-ignored
      scripts/testnet/runs/parallel-lanes-*.json. (q1, ETHEREUM SEPOLIA)
      With A (key 0, nonce 4) accepted and without a receipt both before
      and after, B (key 1, sequence 0) was ACCEPTED; A was included in
      block 12364918 (tx 0x5fe47490…961b), B in 12364919 (tx
      0x58160815…7454), separate bundles of one operation each, both
      success; getNonce(sender, 1) then read key 1, sequence 1. So Kernel
      v3.3 accepts root key 1 live and this bundler holds two operations of
      one unstaked account at once. (q2, ETHEREUM SEPOLIA) Keys 0 to 3
      back to back: all four ACCEPTED; the second and third while every
      earlier one was pending, so three were waiting at once; the first
      had been included when the fourth was submitted, so four at once is
      NOT shown. Included in blocks 12364924 to 12364927, one operation of
      the account per bundle and per block, in the order 0, 1, 3, 2: lanes
      do not keep an order. (q3, ETHEREUM SEPOLIA, with the bump) With C
      (key 0, nonce 6) accepted and pending, D (same nonce, same fees,
      other call data) and D+ (fees at 115 %) were both REFUSED, each with
      "AA25 invalid account nonce: Another UserOperation with same sender
      and nonce is already being processed" (code -32602); only C was
      included (block 12364932) and the key-0 nonce moved by exactly one.
      That text is the one Alto's source has for an operation already in a
      bundle transaction, so the replacement branch (an operation still in
      the mempool) was NOT reached and stays unobserved; the app shows this
      raw text today. (q1 ON ARBITRUM, BASE AND OP SEPOLIA) A and B both
      accepted and included in separate bundles, and key 1 then read
      sequence 1 on each, but on all three A was included during B's
      submission, so those runs do NOT show two operations waiting at once
      there. (q4, from these runs) The first use of a key cost 17,100 gas
      more than a used key on the three layer-2 networks and 97,920 gas
      more on Ethereum Sepolia (live receipts; the cause of the larger
      Sepolia figure was not established). ABOUT THE BUNDLER: it answers
      pimlico_getUserOperationGasPrice and its AA25 text matches Alto's;
      it is not established which software it runs. SPEND: gas only, thirteen operations included, each under
      0.0000034 test ETH (the largest actualGasCost was 3,302,702,439,224
      wei, on Arbitrum Sepolia). NOT VERIFIED: four operations waiting at
      once; the replacement of a same-nonce operation that is not yet in a
      bundle; two operations waiting at once on a layer-2 network; a
      sponsored or USDC-fee operation beside a waiting one; an EIP-7702
      account's lanes; estimates made while another lane waits.
