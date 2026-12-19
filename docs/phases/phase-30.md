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

- [x] Step p30-3a — THE THIRD-PARTY CLIENT READ AT SOURCE BEFORE ANY OF IT
      IS RUN (plan step 3, its precondition under the Chairperson's third
      decision; 2026-12-19; nothing run, nothing installed).
      WHAT: github.com/descope/poppy-agent, the community TypeScript
      client named in the plan, cloned shallowly at commit
      91b685682f37190755e04694a8317497c130fefa (dated 2026-12-19) into
      the git-ignored folder .local/p30/third-party/poppy-agent of the
      main checkout. Version 2.0.0 in its manifest, Apache-2.0, 68
      files; its manifest declares no runtime dependency.
      HOW: one subagent (Opus) read every line of the 23 files of src/
      (8,065 lines), both examples, test/mock-company.ts (828 lines),
      the README, five documents, the manifest and the build and install
      configuration, running nothing from the folder. The CTO checked
      its safety findings by search over src/ and the mock: no import
      other than the folder's own files, no dynamic import, require or
      eval, no use of process, Bun, Deno or globalThis, no node: module,
      and the five places where the global fetch is the default.
      WHAT THE READING ESTABLISHED: (1) The source reads no file and no
      environment variable, starts no process, evaluates no string, has
      no telemetry and contacts no host of its own: every request goes
      through one fetch function, which falls back to the global fetch
      only when the caller passes none (five places). (2) It uses only
      syntax that Node's built-in type stripping accepts, and imports its
      own files with the .ts extension, so it should load in Node 24
      without a build and without installing anything; not tested by the
      reading. (3) Every company address must be https, so a local mock
      is an in-process fetch function, not a server on localhost; the
      repository's own test/mock-company.ts is such a mock, with a
      working sign-in and one endpoint that asks for an approval. (4) An
      operation is modelled as an id, a revision, a summary, opaque terms
      and an expiry; nothing is about payment. An approval is the
      company's two ids plus the approver ("user" or "agent"), a time, an
      input type and a reference; "user" is a statement the agent makes.
      No digest of the terms is sent and no signature by the user exists
      anywhere in the client. (5) Extra members on the client's approval
      object are dropped without notice; a caller can add a header of
      its own, or write the approval header by hand with extra members.
      (6) The client never enforces an operation's expiry; a caller must.
      (7) Nothing in the source or its documents mentions x402, mandates,
      wallets, stablecoins or passkeys.
      CONDITIONS SET FOR RUNNING IT: only from that folder, at that
      commit, with a clean tree; a fetch function always passed; no
      install of any kind there (it would bring the development
      dependencies); neither example run as written (one would contact
      example.com, the other reads the environment and calls the global
      fetch); no test file run.
      NOT ESTABLISHED: that it loads and runs under Node 24 (the first
      prototype run settles it); the history before this commit (a
      shallow clone); the README's claim that it passes the conformance
      suite. Not read: the other test files, the workflow files and the
      lock file, none of which is run.

- [x] Step p30-3b — THE PROTOTYPE, FIRST SLICE: SHAPE A, A SIGNED APPROVAL
      (plan step 3; 2026-12-19; read-only on Ethereum Sepolia, nothing
      sent, no funds, no key other than the public test phrase).
      WHAT: scripts/prototypes/personal-agent/approval.mjs (1,501 lines)
      and its README. One script runs the whole exchange in one process:
      the third-party client as the personal agent, signed in to the
      client's own in-memory mock company; an endpoint of ours added in
      front of that mock, which answers a purchase with an operation
      carrying payment terms (1.5 test USDC on Ethereum Sepolia to a
      made-up address) and accepts only a signed approval; and a "wallet"
      built on the engine's packages that shows a text review and signs
      a project-defined EIP-712 approval (a domain with no chain id and
      no verifying contract; the company, the operation id, the revision,
      the expiry, a digest of the terms and a digest of the summary). It
      signs in two ways: (a) as the undeployed Kernel v3.3 account of the
      public test phrase, through ERC-1271 wrapped per ERC-6492, and (b)
      with a software P-256 key as a WebAuthn-style assertion, the way
      scripts/testnet/passkey-smoke.mjs does. The script refuses to run
      unless the client's folder is at the pinned commit with a clean
      tree, replaces the global fetch with one that throws, and lets
      through only five read-only JSON-RPC methods to one node. It is not
      part of npm test, because the client's folder is not in the
      repository. Built by one subagent (Opus) in a worktree; patch id
      38821c56e095.
      VERIFIED BY THE CTO in a clean worktree at f29d6b0: the same patch
      id; the script run again in both modes, 27 of 27 expectations met
      offline and 30 of 30 live (against a public Sepolia node, read-only);
      the company's check read in the code (it recomputes the digest from
      the terms it issued itself and verifies with the engine's
      verifyErc6492Signature or checkWebAuthnAssertion); the offline
      runner without the bundle step ALL GREEN, engine 1,469, app 13,086
      across 71 suites; the client's folder still at the pinned commit
      and clean afterwards.
      WHAT IT SHOWED: (1) The client loads and runs under Node 24 with no
      build and nothing installed. (2) The client accepted our endpoint
      because it lies under the address the mock's API description names;
      it does not look at the description's paths. (3) The client drops
      every member of an operation beyond the five it knows, so a
      company cannot tell a version 1.0 agent that it wants a signature,
      and the protocol has no error for "signature required": our company
      could only decline, which the client treats as final. (4) A
      signature can travel in a header of our own, which the client
      passes through, or as extra members of a hand-written approval
      header, which the client passes through only when its own approval
      option is not used (given both, it overwrites the header and the
      signature is lost). (5) The client's unmodified mock company
      performed its exchange with our extra members present, as the
      Operations extension asks; its reader kept unknown text members and
      skipped byte members without failing. (6) What a company needs for
      (a): the account's address registered, a node for the right chain
      that serves eth_simulateV1 (the public node used did), an ERC-6492
      verifier and an EIP-712 hasher; two requests and about 330 ms per
      approval, with an answer that depends on the chain's state at that
      moment. For (b): the registered public key, relying-party id and
      origin; no network, about 7 ms; the engine's check does not test
      the relying party or the origin (the on-chain validator does not
      either), so the company's code added both. A real passkey needs a
      domain the project controls. (7) All ten negative controls were
      refused by the company: no signature, terms altered by the agent,
      a signature for another revision, an approval after the expiry, a
      signature for another chain id (a only; the passkey approval
      carries no chain id of its own), a flipped byte. The wallet for
      its part refused to sign an operation that had expired. (8) When the agent
      altered the amount, the wallet's review showed the user the false
      amount; only the company's check caught it. The wallet could check
      the network, the token and its decimals and the expiry, and nothing
      else on the review. (9) The app's present typed-data code accepts
      the approval and would show it as an unrecognised message of two
      digests, with no amount and no payee; and it accepts an ERC-3009
      transfer authorisation for USDC with a generic card, no warning and
      the amount in base units. (10) The approval cannot be presented as
      a transfer authorisation: the domain separators and type hashes
      differ, and the account answers no for the approval signature over
      the authorisation's digest.
      THE PROBE FOR THE NEXT SLICE (read-only): USDC on Ethereum Sepolia
      (the address from app/src/wallet/tokens.ts) has both forms of
      transferWithAuthorization. A call to the form with a bytes
      signature reaches the function: with an authoriser that has no code
      it fails in signature recovery, with an authoriser that has code it
      fails with the token's own "invalid signature", and an unknown
      selector fails with no data. The implementation behind the proxy
      contains both selectors. So the form exists (high confidence) and
      takes a separate path for a contract authoriser (inferred to be
      ERC-1271; no valid contract signature was shown to be accepted, and
      the implementation's source was not read). The threat analysis
      (PA-A2 and its section 11) and docs/PERSONAL_AGENT_PROTOCOL.md were
      updated with this.
      NOT VERIFIED: a real authenticator or device; a real company; any
      other node or network; that the canonical form of the terms meets
      RFC 8785 (no test vectors; the form is invented here in any case);
      the hand-over from agent to wallet, which is a function call in
      this slice (WalletConnect and deep links are untouched); the
      session and access token at our endpoint, which it does not check;
      which contract raised the error on the flipped byte.
      THE BUILDER'S SLIPS, none with an effect on the result: it ran the
      secret scan by hand from the worktree, and the scan read the main
      checkout's secrets folder by itself (it printed nothing but the
      count; a subagent's brief should say not to run the scan); it made
      the default path of the client's folder relative to the script, so
      that no personal path is in the repository, where the brief had
      asked for an absolute one (kept); two temporary probe files made
      and deleted.

- [x] Step p30-3c — THE PROTOTYPE, SECOND SLICE: SHAPES B AND C BY
      SIMULATION (plan step 3; 2026-12-19; read-only on Ethereum Sepolia,
      nothing sent, no funds, no bundler, no key other than the public
      test phrase and keys made in memory).
      WHAT: scripts/prototypes/personal-agent/payment-and-mandate.mjs
      (2,010 lines) and a second section in the prototype's README. The
      script simulates, with eth_simulateV1 against Sepolia's real
      EntryPoint v0.7, Kernel v3.3, ZeroDev's permission modules and
      Circle's USDC, the undeployed Kernel account of the public test
      phrase with balances set by state overrides, the technique of
      scripts/testnet/subscription-keeper.mjs's dry run. Part B: a
      payment by the smart account, x402's transaction-proof method, an
      ERC-3009 authorisation signed by the smart account, a double
      payment. Part C: a grant for a key the agent made itself, each
      on-chain limit, the batch measured, the fee budget and who chooses
      the fee, the session key trying to sign for the account, the two
      ways to revoke, a grant with no rules. It quotes x402's
      specification from two files fetched for reading at the commit the
      project had pinned (.local/p30/third-party/x402, git-ignored; no
      code from it is run) and checks every quotation against the files
      at run time. Built by one subagent (Opus) in a worktree; patch id
      14aea1901abf. Not part of npm test.
      VERIFIED BY THE CTO in a clean worktree at 2dd3510: the same patch
      id; the script run again live, 53 of 53 expectations met, 112
      simulations, 30 of 30 quotations found; the code of the ERC-3009
      case read (the signature comes from the engine's
      signHashForSmartAccount, the caller is an unrelated address, the
      balances are read before and after); the offline runner without
      the bundle step ALL GREEN, engine 1,469, app 13,086 across 71
      suites. The figures below are those of the CTO's run.
      RESULTS, PART B: (B1) One owner-signed operation deployed the
      account and paid 1.5 USDC; the company's evidence is one Transfer
      log, which names no operation; to find it a company needs the
      bundle's transaction hash or a log search by token and payee. (B2)
      x402's transaction-proof method has the payer sign, after the
      transfer is on the chain, a canonical JSON object of eight text
      members that includes the transaction's hash; the script's
      encoding reproduced the specification's own test vector. Signed as
      the account, the signature is 86 bytes, does not recover to the
      payer, and is accepted through isValidSignature once the account
      is deployed. What a bundler-submitted payment has trouble with:
      the method exists only in the order "pay first"; the owner must
      sign a second time after inclusion, because the signed object
      carries the bundle's transaction hash, which does not exist
      before; the payer "MUST pay from the account that signs", so not a
      session key. For a token transfer the bundler being the sender is
      not a problem (the specification reads the log's sender). (B3)
      Sepolia's USDC ACCEPTED the deployed account's ordinary ERC-1271
      signature on the bytes form of transferWithAuthorization, called
      by an unrelated address: 1.5 USDC to the payee, and in the hostile
      case 9,000 USDC to an arbitrary address, with no user operation
      and no further prompt. A replay was refused. The ERC-6492-wrapped
      form was refused before and after deployment (the token does not
      unwrap it), but the signature inside the wrapper is byte for byte
      the deployed form, so an authorisation signed while the account is
      undeployed becomes usable once it is deployed. (B4) A second
      identical payment was included; nothing on the chain refuses it.
      RESULTS, PART C: (C1) Install with deployment about 4.8 million
      gas; a session payment within the mandate accepted, about 572,000
      gas. (C2) Refused, each with nothing included: a second operation
      in the same period and one after the expiry (AA22), over the cap
      and another recipient (CallViolatesParamRule), another token and a
      call to the account itself (InvalidCallData), beyond the count
      (PolicyFailed(3), the rate-limit policy), after revocation. (C3)
      Batches of 2 to 1,800 in-cap transfers were each accepted in one
      operation under the example grant of the threat analysis (5 USDC
      per transfer, one operation a week): 9,000 USDC in one operation.
      The node refused larger requests for their size (about 1 MB); the
      chain did not. An added transfer costs about 17,500 gas of
      declared limits up to 100 transfers and more beyond. With the
      subscription template's default fee budget at the review's fee,
      one operation of 398 transfers (1,990 USDC) was accepted and 401
      refused by the gas policy; the threat analysis had estimated 167.
      (C4) Called by a non-bundler, the EntryPoint accepted a declared
      fee of 0 (the account paid nothing) and of 1 wei. On a grant with
      no fee budget, one operation with a harmless call moved 1.4718 of
      the account's 1.4950 ETH (balance and deposit) to the submitter's
      beneficiary. (C5) Four forms of a session-key signature were each
      refused by isValidSignature (PermissionNotAlllowedForSignature, as
      the contract spells it). (C6) The revoke by user operation worked
      (about 394,000 gas), and so did a direct call from the owner
      address to the account (about 229,000 gas), which had never been
      run; after each the permission read as not installed and a session
      payment was refused. (C7) The engine accepted a requested grant
      with no recipient rule, no amount rule, no rate limit and no fee
      budget, and one operation moved the whole balance to an arbitrary
      address; the longest expiry it accepts is the largest 48-bit time.
      WHAT IT CHANGES IN THE THREAT ANALYSIS: its new section 12. The
      conclusions stand; the fee-budget illustration was too low by a
      factor of about 2.4; four items that were reasoning are now
      observed in simulation (a fee of zero, the fee drain, the ERC-3009
      path, the direct revoke).
      A FINDING ABOUT THE APP AS IT IS, outside this phase's plan and put
      to the Chairperson: a typed-data request that is an ERC-3009
      transfer authorisation is shown today with the generic card, with
      no warning and the amount in base units (seen in the first slice),
      and for a deployed smart account on Ethereum Sepolia such a
      signature moves USDC. Token permits and Permit2 have their own
      summaries and warnings (threat-model finding N-07); ERC-3009 does
      not. The wallet can add it alone.
      NOT VERIFIED: anything a bundler does (its fee floor, its
      pre-verification gas, its size limits, its validation rules); real
      inclusion and real balances (all balances were overrides); whether
      real Sepolia transactions have a lower gas limit per transaction
      than the block's (if so, the largest batch lies between 400 and
      800 transfers); the ERC-3009 request signed by a regular account
      (not simulated; it is the case the standard was written for); any
      facilitator's code; any network other than Ethereum Sepolia. The
      builder reported that the 1,800-transfer point was accepted in
      some of its runs and refused for gas in others on this public
      endpoint; in the CTO's run it was accepted.
      THE BUILDER'S SLIPS, all fixed before the patch: a block-time lead
      too short for a long run, patterns that missed the engine's policy
      names, a search that exceeded the node's request size, a quotation
      first given without its context (it applies to native ETH only),
      one wrong citation in a transcript line.


- [x] Step p30-3d — THE PROTOTYPE, THIRD SLICE: THE LIVE-RUN SCRIPT FOR
      SHAPES B AND C (plan step 3; 2026-12-19; this entry covers the
      script and its dry run only; nothing was sent, no bundler was
      contacted; the live run has its own entry).
      WHAT: scripts/prototypes/personal-agent/live-run.mjs (2,708 lines)
      and a third section in the prototype's README. The script runs,
      with real operations on Ethereum Sepolia, the sequence the second
      slice could only simulate: (1) pre-flight; (2) shape B, a payment
      of 0.0001 test ETH by a throwaway Kernel v3.3 account for a mock
      operation whose approval the account signed first, then x402's
      transaction-proof binding over the real bundle transaction and the
      facilitator's three checks; (3) shape C, the install of a mandate
      (native transfer to one payee, at most 0.0001 per transfer, three
      operations, one per 60 seconds, two hours, the app's default fee
      budget) for a key the agent makes in memory; (4) a payment of
      0.00005 by that key; (5) three attempts the mandate forbids (a
      second operation in the same period, a transfer over the cap, a
      transfer to another address); (6) one operation carrying two
      transfers; (7) the owner's direct revoke as an ordinary
      transaction, then one more session operation; (8) a sweep of what
      is left to a named address; (9) a summary. Modes: plan (the
      default, read-only), dry-run, live, revoke-only, sweep-only,
      new-phrase, self-test.
      THE GATES AND CAPS, each read by the CTO in the code: a live mode
      needs the argument AND PERSONAL_AGENT_LIVE=1; the phrase file must
      lie outside the secrets folder, the repository and every git work
      tree and be unreadable by other users; the public test phrase and
      any phrase that derives one of five addresses of the project's are
      refused, so the dev phrase cannot be used; the node, the second
      node and the bundler must all answer Ethereum Sepolia and the
      bundler must list EntryPoint v0.7; the owner, the payee and the
      other address must have no code. Value out of the account is
      capped at 0.0005 test ETH for the run, fees at 0.00185, the fee
      per gas at 0.1 gwei, and each send has a gas cap. The caps run
      inside the engine's beforeSign hook; the signed operation is
      captured before it is sent, its hash recomputed and its fee fields
      compared with the quote printed, and exactly those bytes are sent.
      A forbidden attempt that a bundler accepts stops the run. Every
      receipt is re-read on the second node. Output and the results file
      pass through a mask (secret-named environment values, the bundler
      URL, the phrase, uuid shapes, the path of every URL).
      PLAN'S FIGURES: the account needs 0.0023 test ETH (the value cap
      plus nine sends at their gas caps and the fee ceiling), the owner
      address 0.0001.
      RESULT OF THE DRY RUN (every node read and bundler call answered
      by eth_simulateV1 on the real node, with state overrides and a
      stand-in bundler; the public test phrase): 30 of 30 expectations
      met, 111 simulations. The payment deployed the account and the
      payee received exactly 0.0001; the approval signed before
      deployment verified through ERC-1271 after it; the binding's
      signature fails ecrecover and passes isValidSignature, and fails
      for a binding with ten times the amount; the script's encoding
      reproduces the specification's test vector. The three forbidden
      attempts were refused (AA22; AA23 with CallViolatesValueRule; AA23
      with InvalidCallData). The batch of two was included and counted
      as one operation. The direct revoke succeeded and the session
      operation after it, attempted once the rate limit's next slot was
      open, was refused with AA23 and not AA22. Value moved 0.00025 of
      the 0.0005 cap; fees about 1.4e8 wei.
      ONE OBSERVATION THAT IS REAL IN THE DRY RUN: neither keyless node
      served a trace method. ethereum-sepolia-rpc.publicnode.com answers
      -32601 to debug_traceTransaction, trace_transaction and
      debug_traceCall; sepolia.gateway.tenderly.co answers -32005 "rate
      limit exceeded" to them while it serves receipts. x402's check of
      a native transfer made by an internal call needs a trace, so no
      node used here lets a facilitator complete it.
      VERIFIED BY THE CTO in a clean worktree at c4b93bf with the patch
      applied (patch id 41fe409e…): the engine build; self-test, all 45
      checks met; dry-run, all expectations met; the offline runner
      without the bundle step, all green, engine 1,469 and app 13,086
      across 71 suites. The CTO read the constants, the transports and
      their method allow-lists, every gate, the fee quote and the
      ledger, the sign-then-send path, the direct revoke, the sweep, the
      whole sequence and the README's start-up and clean-up sections.
      The five refused addresses already appear in tracked files.
      ONE CHANGE BY THE CTO AFTER THE HAND-BACK: the pre-commit secret
      scan refused one line of the script, a return statement whose
      identifiers happen to be fourteen consecutive words of the BIP-39
      word list (a false finding of the kind already put to the
      Chairperson; the scan and its allow list are unchanged). The line
      was split in two with no change of behaviour (patch id
      79890574…), and the self-test (45) and the dry run (30 of 30, 111
      simulations) were run again on the final file in the clean
      worktree.
      DECISIONS ON THE BUILDER'S ADDITIONS: the three extra modes are
      kept. Transaction hashes and addresses are kept unmasked in the
      results, as earlier records keep them (docs/phases/phase-28.md);
      the masking rule of docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md is
      about dumps and screenshots that may show a secret, and a
      transaction hash is a public fact.
      NOT VERIFIED BY THE DRY RUN: everything about ZeroDev's bundler
      (at which stage it refuses, whether it accepts the batch, its fee
      floor, its estimates against the gas caps, inclusion times); the
      real bundle transaction hash and trace answers for it; the sweep's
      withdrawTo branch; revoke-only, sweep-only and new-phrase past
      their gates on a real chain; the stop for a forbidden operation
      that is accepted; the live eth_sendRawTransaction.
      THE BUILDER'S SLIPS, all fixed before the patch: a self-test sum
      that counted forbidden attempts as value moved; a mask token with
      a space that garbled on a second pass; stand-in estimates large
      enough to trip the fee budget; a simulated eth_estimateGas that
      returned gas used, so the revoke ran out of gas; eth_simulateV1's
      synthetic transfer logs counted as receipt logs (this one was not
      a slip but the mistake: the logs are real, see step p30-3e); a
      README claim of
      "about ten minutes" with nothing measured. One was a design flaw:
      the session operation after the revoke was attempted before the
      rate limit's next slot, so its refusal was the rate limit's and
      proved nothing about the revoke; it now waits for the slot and the
      run expects a refusal that is not AA22.

- [x] Step p30-3e — THE PROTOTYPE, THE LIVE RUN OF SHAPES B AND C (plan
      step 3; 2026-12-19; Ethereum Sepolia only; run by the CTO from the
      main checkout at 68adeae with the engine built there; ZeroDev's
      bundler; a throwaway phrase made by the script's new-phrase mode in
      the session scratchpad and deleted after the run; the dev phrase
      was used only by scripts/testnet/fund.mjs to fund it).
      FUNDS: fund.mjs sent 0.0023 test ETH to the throwaway account
      0x941c77dEA70bBa874dc5d50f27Bc81a588A0D639 and 0.0001 to its owner
      address 0x260d842fE80dE293a967534380E317751a287674 from the dev
      address (both first priced with FUND_DRY_RUN=1; blocks 12370587 and
      12370588; balance deltas exact). The sweep returned
      0.002049999181009686 test ETH to the dev address. Not returned, and
      not recoverable now that the phrase is deleted: 0.00025 at the
      throwaway payee, about 0.0001 at the throwaway owner, dust at the
      account. Fees of the run itself: 151,648,230 wei.
      RESULT, steps 1 to 9 all completed; 29 of 30 expectations met, and
      the one not met was the script's mistake (below).
      (2) Shape B: one owner-signed operation deployed the account and
      paid 0.0001 test ETH to the payee (transaction 0x23daf30a…1ff216,
      block 12370592, 1,120,859 gas, included 25 s after submission). The
      approval signed before deployment verified through ERC-1271 after
      it. x402's transaction-proof binding over the real hash: ecrecover
      fails (the signature is 86 bytes), isValidSignature returns
      0x1626ba7e, a binding with ten times the amount returns 0xffffffff.
      The top-level check cannot match (the transaction is from the
      bundler 0x21196f1d…546ad7 to the EntryPoint with value 0). Trace
      methods: ethereum-sepolia-rpc.publicnode.com answers -32601 to
      debug_traceTransaction and trace_transaction,
      sepolia.gateway.tenderly.co answers -32005 "rate limit exceeded".
      (3) Install of the mandate (permission 0x1f7741d6, four policies,
      the agent's in-memory key as signer): 2,982,344 gas, block 12370596,
      38 s; read back correct.
      (4) The agent's payment of 0.00005: included in block 12370604 in
      10 s; the rate limit counted one and moved its slot; the gas policy
      charged 32,771,566 wei (declared gas times declared fee) where the
      account paid 12,000,879.
      (5) Forbidden attempts, none included: a second operation in the
      same period PASSED the bundler's estimate, was signed by the
      agent's key and was refused at eth_sendUserOperation with
      "UserOperation reverted with reason: AA22 expired or not due"; over
      the cap, refused at the estimate, "AA23 reverted 0x7b5812d4"
      (CallViolatesValueRule); another address, refused at the estimate,
      "AA23 reverted 0x1c49f4d1" (InvalidCallData).
      (6) THE BATCH: one session operation with two transfers of 0.00005
      was accepted by the bundler and included (transaction
      0xde2ee9c9…cbeafb, block 12370609, 10 s); the payee received
      0.0001 and the rate limit counted ONE operation. The batching gap
      (PA-C1) is confirmed with a real bundler.
      (7) The direct revoke: an ordinary transaction from the owner
      address (0xfc211022…2f39f1, block 12370610, status 1, 229,270 gas,
      fee 5,731,750 wei); the permission read back as not installed; a
      session operation made once the next slot was open was refused at
      the estimate with "AA23 reverted 0x", not AA22.
      (8) Sweep: block 12370615, 16 s.
      The bundler's fee answer (pimlico_getUserOperationGasPrice) was 33
      wei per gas, later 29, with a priority fee of 2; it does not serve
      eth_maxPriorityFeePerGas. Operations were quoted at 66 and 58 wei.
      Every receipt was re-read on the second node and agreed.
      THE EXPECTATION NOT MET, AND WHAT IT SHOWED: the script expected no
      Transfer log in the payment's receipt. The receipt holds three,
      all emitted by the system address 0xff…fe: the prefund to the
      EntryPoint, the payment (account to payee, exactly 0.0001) and the
      EntryPoint's payment to the bundler. They are EIP-7708 logs. The
      project already knew that Ethereum Sepolia has them since the
      Glamsterdam upgrade of 2026-10-06 (app/scripts/check-activity.mjs,
      packages/chains-evm/src/asset-diff.ts); the builder took them for
      an artefact of eth_simulateV1 and dropped them from the simulated
      receipts (listed as a fixed slip in step p30-3d, wrongly), and the
      CTO's review did not catch it. The CTO checked the three receipts
      by hand on both nodes, and read EIP-7708 at eips.ethereum.org: the
      emitting address, the topic and the data layout are as observed.
      Consequence for the evaluation: x402's sentence "Internal ETH
      transfers leave no log in eth_getTransactionReceipt" does not hold
      on this network, a facilitator following the specification still
      needs a trace that neither keyless node serves, and a rule that
      accepted the EIP-7708 log would need no trace
      (docs/PERSONAL_AGENT_THREATS.md, section 13 item 6).
      THE CORRECTION (in the same commit as this entry): the script keeps
      the 0xff…fe logs in its simulated receipts and expects exactly one
      EIP-7708 log for the payment and no token Transfer log; the README
      says so. Checked after the change: self-test 45, dry run 31 of 31.
      The corrected expectation has not run in live mode; the CTO's hand
      check of the real receipt found exactly the one log it expects.
      ALSO OBSERVED: each funding transfer, a plain transfer to an
      address that did not exist yet, used 204,600 gas. Which rule of the
      upgrade sets that figure was not looked up.
      KEPT: the transcript, the funding transcript and the results file,
      in the git-ignored scripts/prototypes/personal-agent/runs/. The
      transcript and the results file were searched for uuid-shaped
      strings and for an unmasked bundler path before anything was
      printed: none.
      NOT VERIFIED: a batch larger than two through a bundler; any other
      bundler or network; a token under a live mandate; the app (the run
      used the engine and the app's subscription helpers from a script);
      the sweep's withdrawTo branch; the modes revoke-only and sweep-only
      and the stop for a forbidden operation that is accepted, none of
      which was needed.

- [x] Step p30-4 — THE GO OR NO-GO DOCUMENT (plan step 4; 2026-12-19; no
      code; written by the CTO).
      WHAT: docs/PERSONAL_AGENT_DECISION.md. A recommendation for each of
      the three shapes evaluated, what the evaluation established and
      what it did not, four weaknesses the wallet can fix alone, a
      proposed feature-universe row, the outline of a proposal upstream,
      and six decisions for the Chairperson.
      THE RECOMMENDATIONS: shape A (the wallet signs approvals), go as a
      proposal upstream and no feature in the app yet, because the
      protocol has no format for a signed approval; shape B (the wallet
      pays for an approved operation), no-go as a feature now and a
      watch item, because the wallet can already pay and what is missing
      is a binding the protocol does not define; shape C (a mandate as a
      session key), no-go beyond the prototype with the policies
      deployed today, because no deployed policy adds amounts up and the
      live run showed that the bundler includes a batch.
      WHAT THE WALLET CAN FIX ALONE (none built; each needs approval): a
      summary and warning for ERC-3009 transfer authorisations; minimum
      terms for every ERC-7715 grant; a revoke that cannot be held back;
      the documents that disagree with the code.
      NOT DONE ON PURPOSE: the feature-universe row is proposed in the
      document and has not been added to docs/FEATURE_UNIVERSE.md or to
      its leadership page, because adding a hundredth feature changes
      the counts leadership reads and the plan's wording does not say
      where the row goes. Nothing was sent upstream.
      HOW IT WAS CHECKED: each statement marked "observed" was compared
      with the record of the step it cites (p30-3b, p30-3c, p30-3e) and
      with sections 12 and 13 of the threat analysis; four wordings that
      went further than the records were corrected before the commit.
      The recommendations themselves are the CTO's judgement.

## Phase 30 closing status (2026-12-19)

Phase 30 closed on 2026-12-19, the day it opened, when the Chairperson
answered the six decisions of docs/PERSONAL_AGENT_DECISION.md. The plan
as approved on 2026-12-18 (section 9 of docs/PERSONAL_AGENT_PROTOCOL.md),
and what became of each step:

1. Read the rest at source. DONE on 2026-12-18, beside phase 29
   (sections 2 to 6 and 11 of the document).
2. The threat analysis of shapes A, B and C. DONE (step p30-2, commit
   f29d6b0): docs/PERSONAL_AGENT_THREATS.md, eighteen threats, with
   section 12 added from the simulations and section 13 from the live
   run.
3. The prototype. DONE in three slices under
   scripts/prototypes/personal-agent/, none part of npm test. Shape A
   against a mock company, read-only (p30-3b, 2dd3510). Shapes B and C by
   simulation against Sepolia's contracts (p30-3c, c4b93bf). The live-run
   script (p30-3d, 68adeae) and its one run on Ethereum Sepolia through
   ZeroDev's bundler with a throwaway account and 0.0024 test ETH
   (p30-3e, 8e0388b). The community client was read in full and pinned
   before any run (p30-3a).
4. The go or no-go document. DONE (p30-4, 4ba79b1):
   docs/PERSONAL_AGENT_DECISION.md.
5. The report to the Chairperson. DONE on 2026-12-19. Nothing left the
   project.

The Chairperson's answers of 2026-12-19 are quoted word for word at the
head of docs/phases/phase-31.md, with the CTO's reading of each. In
short: the three recommendations are approved (shape A a go as a
proposal with no product feature yet, shape B a no-go as a feature now,
shape C not beyond the prototype with today's policies); requirement 1
is read as concerning the user's own keys, so a bounded, revocable
session key may be held by another party; the four fixes the wallet can
make alone are scheduled in phase 31; feature 100 is approved and was
added to docs/FEATURE_UNIVERSE.md the same day; phase 30 closes and
phase 31 is prepared. The answer to "whether anything goes upstream" was
"optionality for either protocol would be nice to demo flexibilty",
which the CTO reads as a wish for the demonstration and not as
permission to post, so nothing has been sent and the reading is put back
to the Chairperson with the phase 31 plan.

What the phase found, in the order of its weight for the product:

- No policy deployed today adds amounts up, so a session key's holder
  can take the account's whole balance of a token in one batched
  operation. Shown in simulation with 1,800 transfers and on the live
  network with two, which the bundler included.
- A typed-data request that is an ERC-3009 transfer authorisation gets
  the app's generic card with no warning, and for a deployed smart
  account on Ethereum Sepolia such a signature moves USDC.
- The engine accepts an ERC-7715 request with no recipient rule, no
  amount rule, no rate limit and no fee budget, and a grant without a fee
  budget lets its holder spend the account's ETH on fees.
- A revocation from the app waits behind an earlier pending operation;
  the owner's direct transaction does not, and worked on the live
  network.
- A signed approval works in two forms against a mock company, and the
  protocol has no format for one. A signature protects the user from a
  misled agent only when the company checks it against the terms it
  issued.
- x402 fits a smart account worse than assumed, and its text on internal
  native transfers does not hold on a network with EIP-7708.

Counts at the close: engine 1,469, app 13,086 across 71 suites,
unchanged through the phase, because nothing under app/ or packages/
changed. The last commit of the phase's work is 4ba79b1; the closing
commit adds feature 100 and these records.

Not verified, carried into phase 31 where it matters: a real company; the
app in any run; a real passkey on a device; a batch larger than two
through a bundler; any bundler other than ZeroDev's and any network other
than Ethereum Sepolia; a token under a live mandate; the corrected
EIP-7708 expectation of the live-run script in live mode (the CTO checked
the real receipt by hand); which rule of the Glamsterdam upgrade makes a
plain transfer to a new address cost 204,600 gas. The ratings of the
threats and the recommendations are the CTO's judgement.

Left as it was: the third-party folders under the git-ignored
.local/p30/third-party/ (the community client at 91b6856 and x402's
specification at 6025422); the transcripts and results of the live run in
the git-ignored scripts/prototypes/personal-agent/runs/. The throwaway
phrase of the live run was deleted; about 0.00035 test ETH stays at its
addresses.

## The phase 30 plan and its running status, moved verbatim from AGENTS.md at the close (approved 2026-12-18 "section 9 proposed plan is approved")

Phase 30, opened on 2026-12-19 when phase 29 closed (engine 1,469, app
13,086 across 71 suites; its last code commit is 93fa7f8). The phase is
an evaluation of the Personal Agent Protocol ("Poppy", Sierra and Meta,
version 1.0 of 2026-11-14) with the wallet, asked for by the Chairperson
on 2026-12-18: documents and one prototype on test networks, no feature
in the app. docs/PERSONAL_AGENT_PROTOCOL.md holds what was read, five
possible shapes and the plan (its section 9, approved by the Chairperson
on 2026-12-18, "section 9 proposed plan is approved"). The full record of
each step goes in docs/phases/phase-30.md; this section keeps the plan
and at most five lines per completed entry.

The Chairperson's five decisions of 2026-12-18: the wallet is evaluated
as the user's signer of approvals, as the means of payment for an
approved operation and with a session key as a mandate (shapes A, B and
C; the others are described only); no hosted component, local mocks
only; third-party code may be run for the prototype at a pinned commit,
in an isolated folder, after its source has been read, never as a
dependency; nobody posts to the protocol's GitHub repository during the
evaluation; the reading at source ran beside phase 29.

The plan (the full wording is section 9 of the document):

1. Read the rest at source. DONE on 2026-12-18 (sections 2 to 6 and 11
   of the document; its summary item 7: a smart account as payer fits
   x402 worse than assumed, a signed approval has a place but no format,
   an on-chain mandate is matched nowhere upstream). Section 11 lists
   what is still unread.
2. A threat analysis of shapes A, B and C against the non-custodial and
   no-lock-in requirements and docs/THREAT_MODEL.md: what a misled agent
   can make the wallet show, what it can do with a session key at worst,
   what the batching limit of the deployed policies allows. DONE on
   2026-12-19: docs/PERSONAL_AGENT_THREATS.md.
3. A prototype with no real company and no real money: a local mock
   company, the community client (descope/poppy-agent, pinned, in an
   isolated folder, never added to the app) as the personal agent, the
   engine signing the approval (shape A) and paying on a test network
   (shape B), and one run of shape C with a session key in the agent's
   place. DONE on 2026-12-19 (entries p30-3a to p30-3e below).
4. The go or no-go document, with a recommendation per shape, the new
   feature-universe row and, if the result supports it, the outline of a
   proposal that could be made upstream. DONE on 2026-12-19:
   docs/PERSONAL_AGENT_DECISION.md.
5. A report to the Chairperson before anything leaves the project.
   Reported on 2026-12-19; the answers are awaited (Open decisions).

Completed entries (full records in docs/phases/phase-30.md):

- p30-2, the threat analysis (no code): docs/PERSONAL_AGENT_THREATS.md,
  eighteen threats. No deployed policy limits the amount per period, so a
  session key's holder can take the whole token balance in one batched
  operation; only shape C puts a key off the phone; a revocation waits
  behind the lane guard. Not verified: its section 11.
- p30-3a (no code): the community client (descope/poppy-agent) cloned at
  91b6856 into the git-ignored .local/p30/third-party/ and read in full
  before any run: no dependency, no file or environment access, every
  request through a fetch the caller passes. Run it only as the
  prototype's README says.
- p30-3b, the prototype's first slice, shape A:
  scripts/prototypes/personal-agent/approval.mjs (not part of npm test).
  An approval signed as the smart account (ERC-1271, about 330 ms and a
  node for the company) and with a P-256 key (7 ms, no chain) was
  accepted; ten negative controls refused. Read-only; shapes B, C open.
- p30-3c, the second slice, shapes B and C by simulation against
  Sepolia's real contracts (payment-and-mandate.mjs; nothing sent): 1,800
  capped transfers in ONE session operation; the fee drain and a fee of 0
  observed; Sepolia USDC moves funds on a deployed smart account's
  ERC-3009 signature; the owner's direct revoke works. THREATS section 12.
- p30-3d, the third slice, the live-run script for shapes B and C
  (live-run.mjs; plan is the default, live needs the argument and
  PERSONAL_AGENT_LIVE=1, a throwaway phrase, Sepolia only, value and fee
  caps). Dry run 30 of 30, self-test 45; NOTHING SENT in this entry. No
  keyless node served a trace, which x402's native check needs.
- p30-3e, the live run on Ethereum Sepolia (throwaway account, 0.0024
  test ETH, ZeroDev's bundler): the bundler INCLUDED one session
  operation with two transfers (the batching gap, live); the enforced
  limits were refused; the owner's direct revoke worked. Receipts carry
  EIP-7708 logs, which x402's text denies. THREATS section 13.
- p30-4, the go or no-go document (no code): docs/PERSONAL_AGENT_DECISION.md.
  Shape A: go as a proposal upstream, no app feature yet. Shape B: no-go
  now, watch. Shape C: no-go beyond the prototype with today's policies.
  Four fixes the wallet can make alone are listed; none is built. The
  feature-universe row is proposed there and NOT added.
