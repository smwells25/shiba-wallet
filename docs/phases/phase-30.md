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

