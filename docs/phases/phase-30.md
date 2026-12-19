# Phase 30 — full progress record

The full record of each phase 30 step, in order. AGENTS.md keeps the plan
and a summary of at most five lines per entry and points here.

Phase 30 was opened on 2026-12-19, when phase 29 closed. It is an
evaluation of the Personal Agent Protocol ("Poppy", Sierra and Meta,
version 1.0 of 2026-11-14) with the wallet, asked for by the Chairperson
on 2026-12-18. The phase produces documents and one prototype on test
networks, and no feature in the app. Its plan is section 9 of
docs/PERSONAL_AGENT_PROTOCOL.md, which the Chairperson approved on
2026-12-18 ("section 9 proposed plan is approved"); the same document
records the Chairperson's five decisions of that day (its section 10).

Starting point: main at the closing commit of phase 29; engine 1,469
tests, app 13,086 checks across 71 suites. The first step of the plan,
the reading at source, was done on 2026-12-18 beside phase 29 and is
recorded in the document itself (its sections 2 to 6 and 11) and in the
phase 29 record.

The limits that apply to every step, from the Chairperson's decisions:
shapes A, B and C are evaluated and the others described only; no hosted
component, local mocks only; third-party code is run only at a pinned
commit, in an isolated folder, after its source has been read, and never
as a dependency of the app or the engine; nobody posts to the protocol's
GitHub repository during the evaluation; the result is reported to the
Chairperson before anything leaves the project.

## Entries

- [x] Step p30-2 — THE THREAT ANALYSIS OF SHAPES A, B AND C (plan step 2;
      2026-12-19; documents only, no code, nothing run, nothing sent,
      nobody contacted).
      WHAT: docs/PERSONAL_AGENT_THREATS.md, about 1,360 lines: what exists
      today that the shapes would use (the channels, the signatures, the
      five kinds of session-key grant), the new trust boundaries, and for
      each shape the parties, requirement 1, requirement 4, what a misled
      agent can do, and the threats (six for A, five for B, seven for C,
      ids PA-A1 to PA-C7), then a ranked list, the conditions under which
      each shape may be prototyped on test networks, nine disagreements
      between documents and code, and what is not verified.
      HOW: drafted by one subagent (Opus) that only read the main checkout
      at b74ba5e and wrote to the scratchpad; it ran no code and made no
      network request. The CTO read the whole draft and checked against
      the code and the records the statements its conclusions rest on:
      the header of packages/chains-evm/src/kernel-subscription.ts (the
      call policy checks every call of a batch on its own and never adds
      amounts up; the rate limit counts operations; the gas policy
      charges at the fee the key holder declares); the header of
      kernel-spending.ts (the only spending-limit hook implements the
      Kernel v3.0 interface); KERNEL_PASS_FLAG_SKIP_SIGNATURE;
      buildSubscriptionKeyExport; that no file under packages/*/src or
      app/src mentions ERC-3009; defaultFeeBudgetWei; the quoted wording
      of docs/ARCHITECTURE.md and of row T-35; the phase 12 live record
      in docs/HISTORY.md. The CTO then made two traces the draft had left
      open and changed the text accordingly (below).
      MAIN RESULTS: (1) The deployed policies limit each transfer, the
      number of operations and the window, never the amount per period.
      For a grant of 5 USDC per transfer, one operation a week for four
      weeks, the intended maximum is 20 USDC and the bound the contracts
      enforce is the account's whole USDC balance, to the merchant only,
      in the first operation, which is valid as soon as the grant is
      installed. The fee budget is a second bound only for a holder that
      goes through a bundler with a fee floor. (2) Nothing in the
      repository closes that gap; closing it means a new contract and its
      audit. Until then the only contract-enforced mitigation is a
      separate account funded with what the mandate may spend. (3) Shape
      C is the only shape in which a party other than the phone holds a
      key the account accepts. (4) For a grant requested over ERC-7715
      the fee budget is optional, the requester chooses calls, rules and
      expiry, and no maximum expiry was found. (5) Through WalletConnect,
      the only channel that can carry a signing request, a misled agent
      supplies every label and value on the approval screen; the wallet
      summarises token permits and Permit2 but not ERC-3009
      authorisations, the default signature of x402. (6) An ERC-1271
      approval proves that the account approved, which guardians, an heir
      or a multisig's message quorum could also bring about. (7) A
      session key cannot sign for the account, so by reasoning shapes B
      and C do not combine with x402's payment methods.
      FOUND BY THE CTO'S TRACES: a revocation is refused by the phase 29
      guard while an earlier operation of this phone still occupies root
      lane 0 (prepareSessionRevoke quotes through prepareAaCalls, whose
      quotes are checked by assertAaLaneFree before the device prompt;
      nothing exempts a revocation). So the user's own waiting operation
      can hold back the one action that stops a misbehaving key holder.
      Not seen on a device. And for the expiry of an ERC-7715 grant: the
      engine requires one and sets no maximum, the sheet offers only
      shorter ones and only when the requester allows adjustment, and
      WalletConnectContext.tsx does not handle the expiry.
      CORRECTED IN docs/PERSONAL_AGENT_PROTOCOL.md the same day: summary
      item 4 and shape C in section 7 now say which limits the chain
      enforces and that an amount per period is not among them; section 8
      no longer lists ERC-7739 as something a third party can check from
      the wallet's accounts (Kernel v3.3 does not implement it, F-11) and
      says the phase 12 refusals came from the account's validation at
      the bundler, with no transaction included.
      LEFT OPEN, documents that disagree with the code and were NOT
      changed in this step: docs/ARCHITECTURE.md's non-custodial
      invariant against the subscription hand-over of a session key (a
      question for the Chairperson, below), its section 3.4 ("spending at
      most X per day", hardware-backed storage of session keys) and its
      D6 wording on module installs against the ERC-7715 path; row T-35
      of docs/THREAT_MODEL.md, which still says the rate-limit policy and
      parameter rules were not run live; the absence of a threat-model
      row for the subscription key hand-over; docs/SESSION_KEYS.md, which
      sketches a per-period amount limit the code does not have; feature
      row 69's "refused on-chain". They belong with step 4 or to a
      documents pass of their own.
      PUT TO THE CHAIRPERSON: whether requirement 1 ("Keys are generated,
      stored, and used only on the user's device") covers a bounded,
      revocable session key held by another party. Feature 69 already
      hands one to a merchant's keeper. The answer decides whether shape
      C may go beyond a prototype; it does not hold up step 3, whose
      conditions (section 9 of the analysis) keep every key the wallet
      generates in the prototype's own throwaway folder.
      NOT VERIFIED (the analysis's section 11 in full): every statement
      about the protocol and the adjacent standards rests on
      docs/PERSONAL_AGENT_PROTOCOL.md; the policies' behaviour rests on
      the repository's recorded reading of their verified source and on
      the phase 12 runs; only a batch of two transfers was ever simulated
      and none sent; the 167-transfer figure for the fee budget is an
      illustration; the fee drain on a grant without a budget, a holder
      declaring a fee below a bundler's floor, and that a hook on a
      permission would bind a session are reasoning; whether the test
      networks' USDC accepts a smart account's signature for ERC-3009 is
      unknown; the ratings are judgements.
