# Project State — Mobile AA Wallet ("Shiba Wallet", working title)

This file is the persistent state for all agents working on this project.
Read it fully before doing any work, then the rule file your task needs
(see Standing rules). "The CTO" in these files is the main session, the
one that talks to the Chairperson (the user) and dispatches subagents.
The CTO updates this file after each verified slice or pass (see Record
keeping); a subagent edits it only when its brief says so.
The full record of phases 1 to 12 lives in docs/HISTORY.md, of phases
13 to 27 in docs/HISTORY-phases-13-27.md and of each later phase in
docs/phases/phase-NN.md, with a one-bullet index in
docs/HISTORY-INDEX.md. This file keeps the rules, the decisions, the
holds an agent must not miss and a short current phase. What is open
(work and questions for the Chairperson) is in docs/OPEN_ITEMS.md; the
devices' state and the test accounts' coins are in docs/DEVICE_STATE.md.

## Project objective

A non-custodial mobile cryptocurrency wallet whose defining feature is
**Account Abstraction (ERC-4337 / EIP-7702)** on EVM chains, with first-class
support for Bitcoin, Solana, Dogecoin, and an extensible adapter system
capable of supporting thousands of other assets.

Non-negotiable requirements (from the Lead Chairperson):

1. **Non-custodial.** Keys are generated, stored, and used only on the user's
   device. No server ever sees key material. Fundamental; never compromise.
2. **Recovery and backup are required.** Implemented as a hierarchical
   deterministic (HD) wallet: a single BIP-39 seed phrase derives a BIP-32
   master key; each asset uses hardened derivation paths (BIP-44 / SLIP-44).
3. **Account Abstraction is the key differentiator.** Smart accounts,
   gas sponsorship (paymasters), batched transactions, session keys, social
   recovery on-chain, passkey signers.
4. **Maximum flexibility.** No architectural lock-in; every feature must be
   addable later without rewrites. Chain support is pluggable (adapter
   pattern). Features like staking are valuable where it intersects AA.
5. Deliverable for the Chairperson: a complete feature-universe analysis so
   leadership can choose where to invest.
6. **Token and NFT support is required** (added by the Chairperson
   2026-09-27): ERC-20 fungible tokens (e.g. USDC) and NFTs (ERC-721,
   ERC-1155), designed so ANY fungible or non-fungible asset class can be
   supported later (SPL tokens, Token-2022, Ordinals/Runes, ...). Assets are
   identified by CAIP-19 ids in core so token support is chain-agnostic.


## Toolchain

- Node.js: v24.21.0 via nvm (Chairperson's directive: keep Node current).
  Shell default may still resolve to v14, so always prefix PATH:
  `export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"`
- Language: TypeScript. Monorepo with npm workspaces for the engine
  packages; the app is a separate npm tree that consumes the packages
  through file: dependencies (see app/README.md).
- Crypto primitives: `@scure/bip32`, `@scure/bip39`, `@noble/curves`,
  `@noble/hashes` (audited, dependency-free). Never hand-roll primitives.
- Tests: vitest for the engine (validated against official BIP-32/39/44
  test vectors and independent implementations), plain-Node check
  scripts for the app (app/scripts/check-*.mjs, every one registered in
  scripts/ci/suites.mjs) and for the rest of the repository (the "repo"
  group in the same file). `npm test` at the root runs everything offline
  (scripts/ci/run.mjs); `npm run test:live` adds the live suites.
- Mobile shell: Expo SDK 57 / React Native (app/), run in Expo Go on the
  Android emulator for validation; local development and release builds
  for the emulator need no Expo account, EAS builds do
  (docs/DEVICE_BUILDS.md, docs/RELEASE.md).
- Secrets: the git-ignored .dev-wallet/ (mnemonic.txt, env with the API
  keys and the ZeroDev project id) is the only place for keys; the
  pre-commit secret scan (scripts/githooks/secret-scan.mjs, enabled with
  `npm run hooks:install`) refuses commits that contain them.

## Repository layout

```
docs/                      Plain-English documents for leadership & engineers
  FEATURE_UNIVERSE.md      Feature landscape and the implementation status
                           of all 100 features (section 15)
  ARCHITECTURE.md          System architecture; ADRs D1–D9 in section 7
  AA_STACK.md              Smart-account stack selection and verification
  AA_FRAMEWORKS.md         Smart-account framework comparison
  SESSION_KEYS.md          Session-key evaluation
  SCHEDULED_PAYMENTS.md    Scheduled and recurring payments design
  THREAT_MODEL.md          Threat model and the mainnet-readiness checklist
  AUDIT_SCOPE.md           The scope handed to outside security auditors (C1, C2)
  PERSONAL_AGENT_PROTOCOL.md / _THREATS.md / _DECISION.md
                           The phase 30 evaluation of the Personal Agent Protocol
  PERSONAL_AGENT_DEMO.md   The design of the phase 31 demonstration
  AGENT_MANDATE.md         A spending limit for an agent that the chain
                           enforces: design and recommendation (phase 33)
  AGENT_MANDATE_FEATURE.md The design of a mandate feature in the app, as
                           a document, with a go or no-go (phase 34)
  DEMO.md                  Presenter's walkthrough on the emulator
  OPEN_ITEMS.md            The one register of what is open: carried work,
                           questions for the Chairperson, holds
  DEVICE_STATE.md          The emulator, its wallets, Metro, the test coins
  RELEASE.md / STORE_LISTING.md / PRIVACY.md / DEVICE_BUILDS.md /
  CONTRIBUTING.md
  HISTORY-INDEX.md         One bullet per closed phase
  HISTORY.md / HISTORY-phases-13-27.md
                           Full records of phases 1–12 and 13–27 (grep the
                           second; it is about 1.5 MB)
  phases/phase-NN.md       Full records of phase 28 and each later phase
  agent-rules/             Rules read only for their task: EMULATOR.md,
                           VERIFY_AND_COMMIT.md,
                           SECRETS_AND_LIVE_SCRIPTS.md
packages/
  core/                    @shiba-wallet/core — keyring, HD derivation,
                           key providers per chain family, asset registry
  chains-evm/              EVM: ERC-4337 / Kernel v3.3 / EIP-7702, session
                           keys, guardians, passkeys, paymasters, ENS,
                           history, simulation, swaps
  chains-utxo/             Bitcoin + Dogecoin (shared UTXO base)
  chains-solana/           Solana adapter
  prices/                  Price provider (CoinGecko adapter)
app/                       Expo / React Native app (screens, wallet glue,
                           check scripts under app/scripts, with their
                           shared harness.mjs and source-query.mjs)
scripts/
  audit/                   verify-pins.mjs, the audit scope's address checks
  ci/                      The test runner, the suite registry, the offline guard
  githooks/                The pre-commit secret scan
  testnet/                 Smoke and live scripts (testnets only; one bounded
                           Dogecoin mainnet demonstration)
  prototypes/              Prototypes outside the app (personal-agent/:
                           phase 30; agent-mandate/: phase 34)
demo/agent-purchase/       The phase 31 demonstration (removable): the mock
                           company's shop, the agent, stand-ins, checks
examples/demo.mjs          Offline end-to-end engine demo
```

## Key decisions (ADRs D1–D9 live in docs/ARCHITECTURE.md section 7)

- D1: Single BIP-39 mnemonic is the root of all assets, including the ERC-4337
  smart-account owner key. Smart accounts are counterfactual contracts whose
  owner EOA key derives from the seed, so one seed phrase recovers everything.
- D2: Core library is pure TypeScript, no React/native deps, so the same code
  serves mobile, extension, or CLI later (flexibility requirement).
- D3: Chain support through a key provider per chain family in core,
  registered by CAIP-2 chain id, and one engine package per family; a
  common `ChainAdapter` layer is planned new work, not built
  (docs/ARCHITECTURE.md section 4.4; the Chairperson, 2026-12-26).

- Requirement 1 and session keys (the Chairperson, 2026-12-19, accepting
  the CTO's reading): requirement 1 concerns the user's own keys, that
  is the recovery phrase, every key derived from it and every imported
  private key; none leaves the device. A session key is outside the seed
  tree, is accepted by the account only within a grant its contracts
  enforce, expires and can be revoked, and may be held by another party.
  Preferred form: the other party makes its own key and the wallet
  installs a grant for its address. The wallet says on screen what a
  grant does not limit. docs/ARCHITECTURE.md is brought into line in
  phase 31 (Part 1, item 4).
- D4–D9: see docs/ARCHITECTURE.md section 7 (salt = account index, D6 the
  wallet never signs dApp-requested EIP-7702 authorizations, D7 key
  storage, D8 the account-index mapping, D9 imported private keys).

## Standing rules

These apply to every task:

- The repository is public: never commit API keys, endpoints that embed
  keys, project ids or the dev mnemonic; mask them in every output; the
  secret scan runs before every commit and in CI.
- No agent opens, prints, copies or lists anything under .dev-wallet/,
  except in the ways docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md allows.
  Read that file before running a scripts/testnet script or the live
  suites. In the main checkout run app check suites only through the
  offline runner (`npm test`, `npm run test:app`, or for one suite
  `npm test -- --suite <name>`), which hides .dev-wallet/: run directly
  there,
  check-doge.mjs and check-indexer.mjs read .dev-wallet/env themselves
  and make keyed live requests. In a worktree any suite can be run
  directly.
- Testnets only, with two bounded exceptions: the Dogecoin mainnet
  demonstration script (docs/THREAT_MODEL.md section 7.5), and mainnet
  ETH that may arrive at the dev EOA, which is never spent.
- Commit with plain `git commit`; never override the hooks path (the
  pre-commit secret scan must run).
- Never link .dev-wallet/ into a worktree (a symlink is not git-ignored);
  edit a secrets file by key name, never by the shape of a value.
- Before running any script under scripts/testnet, read its header for
  the live / dry-run switch: some send live by default (kernel-smoke.mjs
  with BUNDLER_URL set did, 2026-11-07).
- Subagents run on Opus (the Chairperson's credit directive); one agent
  drives the emulator at a time.
- Do not contact ZeroDev / Offchain Labs: the responsible-disclosure
  decision (the findings are collected, with their evidence and
  status, in the git-ignored docs/private/DISCLOSURE_FINDINGS.md) is the
  Chairperson's.
- Never, whatever the task: wipe the AVD "shiba", add or remove its
  fingerprint, set an app PIN on its real wallet, run Gradle while the
  AVD is being driven, or send keyguard-clearing input without first
  reading `adb shell dumpsys window | grep isKeyguardShowing`
  (adb is at ~/Library/Android/sdk/platform-tools/adb).
- Test coins are recovered (the Chairperson, 2026-12-26): when a
  throwaway test account's work is over, its test coins are sent back
  before its key is deleted, unless the fee would eat the amount or
  what is left is dust. Record what was sent and what was left.
- Changes to the user experience (the Chairperson, 2026-12-26): the
  proposals of the reviewing team are made without waiting for the
  Chairperson and reported afterwards; only a very significant one is
  put to the Chairperson first (the CTO's working meaning: a change to
  a flow that moves funds or handles keys, the removal or renaming of
  something users rely on, a change of the product's look as a whole,
  or anything that contradicts a recorded decision of the Chairperson).
- Record keeping: a completed slice or pass gets at most five lines here
  (what, commit, counts, what is unverified). Its full record goes in
  docs/phases/phase-NN.md. The current-phase block below is rewritten,
  not appended to, and stays at most twenty lines. What a slice or pass
  leaves open, and every question put to the Chairperson, goes into
  docs/OPEN_ITEMS.md by its rules; device state and test coins go into
  docs/DEVICE_STATE.md. When a phase closes, its plan and status move
  out of this file, it gets one bullet in docs/HISTORY-INDEX.md, and its
  closing status cites the register's ids.

Read the matching file BEFORE the task, and only then:

| If the task will… | Read first |
|---|---|
| launch, drive or screenshot the Android emulator or the iOS Simulator; build or install a development or release build | docs/agent-rules/EMULATOR.md |
| anything on the emulator or about the test accounts' coins | docs/DEVICE_STATE.md |
| look up what is open or waiting for the Chairperson | docs/OPEN_ITEMS.md |
| verify a slice, commit, push, check CI, create a worktree, or keep scratchpad files that must survive | docs/agent-rules/VERIFY_AND_COMMIT.md |
| run any script under scripts/testnet, or anything else that needs a key | docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md |
| look up the current phase's slices and passes | docs/phases/phase-NN.md |
| look up what a closed phase delivered | docs/HISTORY-INDEX.md |
| look up a past pass, commit or finding | grep docs/HISTORY-phases-13-27.md (13 to 27; never read it whole), docs/HISTORY.md (1 to 12) or docs/phases/phase-NN.md (28 on) |

Many commit hashes recorded before 2026-11-03 are pre-rewrite and are
not on main, and some later records repeat them. Look EVERY recorded hash
up in the git-ignored .local/history-rewrite-2026-11-03-commit-map.tsv:
if a line's first column starts with it, use that line's second column;
if no line matches, use the hash as it is. An old hash may still resolve
in this checkout but is not part of the rewritten history, so never check
one out without this lookup. Check a commit out only in a worktree
(`.local/helpers/mkwt.sh <name> <hash>`, see
docs/agent-rules/VERIFY_AND_COMMIT.md), never in the main checkout.

app/AGENTS.md (Expo's own guidance, loaded for work under app/) gives
general advice; where it differs from this file or a rule file, for
example on where Metro runs or how builds are made, these win.

A subagent brief names the rule files its task needs. When a brief names
none, the subagent picks from the table by its task. Nobody reads a rule
file its task does not need.

Older citations of this file ("AGENTS.md, phase 23, 'EMULATOR PASS
p23-cctp'", "AGENTS.md, Carried open from phase 31", "AGENTS.md, Device
state to know") point at sections that have left it. Phases 1 to 12 are
in docs/HISTORY.md, 13 to 27 in docs/HISTORY-phases-13-27.md (grep the
quoted heading), 28 on in docs/phases/phase-NN.md; "Open decisions and
holds" and the "Carried open" lists are now docs/OPEN_ITEMS.md, "Device
state to know" docs/DEVICE_STATE.md. `git log -S '<quoted words>' --
AGENTS.md` finds the words as they were cited.

## Known blockers

- None currently.

## Phase history

Phases 1 to 35 are closed. One bullet per phase: docs/HISTORY-INDEX.md.
Full records: docs/HISTORY.md (1 to 12), docs/HISTORY-phases-13-27.md
(13 to 27; grep it, never read it whole) and docs/phases/phase-28.md
to docs/phases/phase-35.md (grep them for the item or pass; in each
the closing status and the plan or running status are the last two
sections). Phase 36 is open: docs/phases/phase-36.md.

## Holds that constrain action

All of the Chairperson's holds and standing answers, with dates and
sources, are in docs/OPEN_ITEMS.md, part 3. These must not be missed:

- PUSHING: the verified commits of phases 32 to 36 may be pushed after
  the pre-push checks recorded with every push (phase 36: "approved for
  phase 36 assuming all pre-push checks are complete", 2026-12-28;
  pushed up to 9f3cd98). No answer names a later phase: a later
  phase's commits stay local until the Chairperson says they may be
  pushed.
- The mandate feature is APPROVED FOR ETHEREUM SEPOLIA, a test
  network, as docs/AGENT_MANDATE_FEATURE.md designs it (2026-12-27);
  no main network. It is PHASE 37, which begins when phase 36 closes
  (the Chairperson, 2026-12-28; H-23); until then only its plan is
  prepared: NOTHING OF IT IS BUILT. No module is installed on any
  account of the emulator's real wallet until a plan of the build says
  how it is tested.
- The limits of phase 31 hold until a new plan says otherwise: test
  networks only; no hosted component; third-party code only at a pinned
  commit, in an isolated folder, after its source has been read, never
  as a dependency; nothing is posted anywhere by the CTO; a run with an
  AI model states its model, limits and likely cost first, and is asked
  first (the model brain's measurement ended with phase 32 at 4.73
  dollars).
- THE CTO POSTS NOTHING. Whether the Chairperson submitted the x402
  issue, or posted the comment on the Personal Agent Protocol's issue
  71 ("Update draft, I post", 2026-12-25), is not known to the CTO; both
  texts are kept outside the repository, in .local/upstream-drafts/.
- On hold by the Chairperson: a native Spanish reviewer, the fiat
  off-ramp provider, the disclosure decision.
- One finding of phase 34 on third-party code stays private, by the
  Chairperson's decision of 2026-12-26. The sentences recorded about
  it are kept word for word in docs/OPEN_ITEMS.md, H-04, and nothing is
  added to them.
- Two more keys are in .dev-wallet/, each in a file of its own and
  owner-only: the model brain's API key (since 2026-12-19, not in
  .dev-wallet/env; restricted on 2026-12-20), handed only to the one
  command that makes a model run, never printed; and the mock company's
  throwaway key (one line, since 2026-12-19), funded with 0.005 test
  ETH, to which more test ETH may be added when needed.
- The forwarding program (scripts/testnet/bundler-forwarder.mjs; "yes
  okay for MVP") serves throwaway wallets on test networks only, is
  started only by the CTO under rule 3 of the secrets rules and is never
  a lasting part of the product; it has not met the real bundler. The
  Chairperson may also type a bundler address into a throwaway wallet
  (since 2026-12-25).
- Both ENS names were registered until 2026-12-22 and are NOT being
  renewed (the Chairperson, 2026-12-18); renewal at 0.613701 test USDC
  stays possible until 2027-01-19 (docs/DEMO.md, warning 7).

## Safety facts

- The emulator's REAL wallet lives in Expo Go on the AVD "shiba" and
  must not be cleared: nothing that removes Expo Go's stored data or
  the wallet. Guardians are not set up on it; setting them up is not
  approved.
- The development build holds NO wallet (the last throwaway wallet
  in it was wiped by pass p36-emu3 on 2026-12-29). An earlier
  throwaway wallet of it (0x6a4A70e6E77F203a1A144169642D400B126D1F3b)
  is EXPOSED, its phrase having appeared in an agent's tool output:
  never fund it again.
- A reboot clears the session scratchpad and Metro's worktrees; keep
  what must survive under .local/. The rest about devices and coins:
  docs/DEVICE_STATE.md.

## Current phase

PHASE 36, the second iteration of the cleanup of the technical debt, IS
OPEN since 2026-12-28 (plan, amendment, answers and entries:
docs/phases/phase-36.md). Its rules are phase 35's: nothing new but the
approved decisions; a change meant to leave behaviour as it is shows it
by the runner before and after and by mutations; the key vault is not
restructured (H-24); no dependency upgrade; nothing cited as evidence is
removed. THE CUT IS C (H-27): Home, "Pay from" and the first run and
backup go to a phase 38 after the mandate; the rest of the amended plan
is the phase. DONE (commits: phase-36.md): 36-1 to 36-23, 36-26, 36-27
and 36-27c (Settings as an index), 36-31, Lend and Staking of 36-32, the
first patch of 36-29 (the test mode's store, nothing visible), part 1 of
36-30 (Send's checks), 36-45, the repairs 36-43, 36-44, 36-46 and 36-47,
the passes p36-emu1 to p36-emu3, the reviewers' answers (C-130). IN
WORK: 36-32 (Handle in review, the Bridge being built) and the split of
Send (its first patch ordered). NEXT: the second patch of 36-29, then
the tones (C-105). OWED: a third emulator pass (C-106). WAITING FOR THE
CHAIRPERSON, none blocking: Q-02 and Q-61 to Q-73, of which Q-67, Q-70,
Q-72 and Q-73 ask for a repair. No agent uses `git stash`. For new code:
docs/CONTRIBUTING.md. Counts: engine 1,833; app 22,368 across 116
suites; repo suites 3,693 across 21. What is open: docs/OPEN_ITEMS.md.
