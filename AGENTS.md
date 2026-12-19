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
docs/HISTORY-INDEX.md; this file keeps the rules, the decisions, the open
decisions and holds, and the current phase.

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
  scripts/ci/suites.mjs). `npm test` at the root runs everything offline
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
                           of all 99 features (section 15)
  ARCHITECTURE.md          System architecture; ADRs D1–D9 in section 7
  AA_STACK.md              Smart-account stack selection and verification
  AA_FRAMEWORKS.md         Smart-account framework comparison
  SESSION_KEYS.md          Session-key evaluation
  SCHEDULED_PAYMENTS.md    Scheduled and recurring payments design
  THREAT_MODEL.md          Threat model and the mainnet-readiness checklist
  AUDIT_SCOPE.md           The scope handed to outside security auditors (C1, C2)
  DEMO.md                  Presenter's walkthrough on the emulator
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
                           chain-adapter interfaces, asset registry
  chains-evm/              EVM: ERC-4337 / Kernel v3.3 / EIP-7702, session
                           keys, guardians, passkeys, paymasters, ENS,
                           history, simulation, swaps
  chains-utxo/             Bitcoin + Dogecoin (shared UTXO base)
  chains-solana/           Solana adapter
  prices/                  Price provider (CoinGecko adapter)
app/                       Expo / React Native app (screens, wallet glue,
                           check scripts under app/scripts)
scripts/
  ci/                      The test runner, the suite registry, the offline guard
  githooks/                The pre-commit secret scan
  testnet/                 Smoke and live scripts (testnets only; one bounded
                           Dogecoin mainnet demonstration)
  prototypes/              Throwaway prototypes that are not part of npm
                           test (personal-agent/: phase 30)
examples/demo.mjs          Offline end-to-end engine demo
```

## Key decisions (ADRs D1–D9 live in docs/ARCHITECTURE.md section 7)

- D1: Single BIP-39 mnemonic is the root of all assets, including the ERC-4337
  smart-account owner key. Smart accounts are counterfactual contracts whose
  owner EOA key derives from the seed, so one seed phrase recovers everything.
- D2: Core library is pure TypeScript, no React/native deps, so the same code
  serves mobile, extension, or CLI later (flexibility requirement).
- D3: Chain support via a `ChainAdapter` interface + registry keyed by
  SLIP-44 coin type / CAIP-2 chain id, so thousands of chains can register
  without touching core.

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
  offline runner (`npm test` or `npm run test:app`), which hides
  .dev-wallet/: run directly there,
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
- Record keeping: a completed slice or pass gets at most five lines here
  (what, commit, counts, what is unverified). Its full record goes in
  docs/phases/phase-NN.md. When a phase closes, its plan and status move
  out of this file and it gets one bullet in docs/HISTORY-INDEX.md.

Read the matching file BEFORE the task, and only then:

| If the task will… | Read first |
|---|---|
| launch, drive or screenshot the Android emulator or the iOS Simulator; build or install a development or release build | docs/agent-rules/EMULATOR.md |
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

## Known blockers

- None currently.

## Phase history

Phases 1 to 29 are closed. One bullet per phase: docs/HISTORY-INDEX.md.
Full records: docs/HISTORY.md (1 to 12), docs/HISTORY-phases-13-27.md
(13 to 27; grep it, never read it whole), docs/phases/phase-28.md and
docs/phases/phase-29.md (grep them for the item or pass; in each the
closing status and the plan are the last two sections).

## Open decisions and holds (carried from the phase 26 to 29 records)

Waiting on the Chairperson: the
Bitcoin protect-only slice's two remaining inputs, the index and the test
coins (docs/BITCOIN_ASSETS.md); signet coins at Account 1's signet
address (phase 28 item 2; no signet transaction has been sent); a bundler
endpoint for a throwaway wallet in the iOS Simulator (the busy lines on
iOS, carried from phase 28 item 6 by the Chairperson's choice of
2026-11-30); Tropic Square section 12.1 and Stage 3
(docs/TROPIC_SQUARE.md, whose section 10.1 lists the forbidden chip
operations); the release signing key, audit firm, budget, C1 scope and
git tag; address screening section 9 (docs/ADDRESS_SCREENING.md);
docs/DURESS_WALLET.md section 8.5; whether Lend accepts an EIP-7702 owner;
stash@{0}; Homebrew's rust and ruby; a glance at the emulator window;
whether Home should say that a Solana token send needs test SOL when an
account holds none; explicit "Copy" accessibility actions for the mint
and the Activity header address.
Put to the Chairperson at the phase 29 close (2026-12-19), not answered
yet: a notice on every smart-account confirm, not only Send, when the
operation takes a dropped one's place; whether the pre-commit secret
scan should stop treating structural lines of the secrets folder's JSON
files as secrets (three false refusals in phase 29; the scan and its
allow list are unchanged); whether the six pending-card strings that say
"nonce" are reworded; whether the unit "test ETH" stays English inside
Spanish text. Put on 2026-12-19 with the threat analysis of phase 30:
whether requirement 1 covers a bounded, revocable session key held by
another party (the subscription hand-over already gives one to a
merchant; docs/PERSONAL_AGENT_THREATS.md section 7.2), which decides
whether shape C may go beyond a prototype; and whether to add, outside
phase 30's plan, a summary and warning for ERC-3009 transfer
authorisations to the typed-data review (today a generic card with no
warning; docs/phases/phase-30.md, step p30-3c). Put on 2026-12-19 with
the go or no-go document (docs/PERSONAL_AGENT_DECISION.md, section 9):
whether its three recommendations are accepted; whether anything goes
upstream, to the Personal Agent Protocol or to x402 (nothing is sent
until this is answered); which of its four wallet-alone fixes to
schedule; whether its proposed row 100 is added to the feature universe
and the leadership page; whether phase 30 closes with the report.
On hold by the Chairperson: a native Spanish reviewer, the fiat off-ramp
provider, the disclosure decision.
Both ENS names expire on 2026-12-22 and are NOT being renewed (the
Chairperson, 2026-12-18: nothing in the current plan needs them, so the
test USDC is kept). The registrar's 28-day grace period, in which the
Wallet handle screen can still renew a name at 0.613701 test USDC, ends
on 2027-01-19; docs/DEMO.md, warning 7, lists the demo steps that stop
working without the names.

Carried open from phase 29, none needing outside input unless it says so
(the full list is the closing status in docs/phases/phase-29.md; phase
30 is an evaluation and takes none of these up):

- Parallel sends (feature row 26): two to four operations waiting at
  once, the refused fifth, Max and the set-aside note beside a waiting
  operation, the guard's refusal on a screen other than Send, a dropped
  operation and EIP-7702 above lane 0 have never been seen, because the
  test bundler includes within seconds; a slow or scripted bundler is
  needed. The session-key paths are not guarded. Every smart-account path
  other than Send takes a dropped lane-0 operation's place without saying
  so. An old unchecked operation counts as free.
- The fee margin: the signed limits were not decoded against the fee
  shown; no main network; its review before production is listed in
  docs/MAINNET_READINESS.md.
- The "Pay the network fee in USDC" Review fails on Ethereum Sepolia
  while the gas price is near zero (the charge rounds to 0 and the engine
  refuses an approval of 0).
- The Android keyboard fix (app/src/components/ScrollView.tsx) has been
  seen in Expo Go only; a development or release build may not resize the
  window for the keyboard at all. On iOS sixteen forms were not checked.
- One path through Apps (Manage connections, focus the pairing field,
  close the keyboard, back) leaves Home's frame 136 px short until a
  reload. The app does not respond to taps during the "Approved" line in
  Expo Go; a release build was not measured.
- Spanish: every string is an unreviewed draft. Still English for size:
  the " (watch-only)" suffix and the multisig shape labels, the Activity
  row sentences, network-failure titles, two engine-built Bridge texts.
  Twelve entries quote «Pending on this phone» in English; the six fixes
  of p29-Q and the phrase full-stop fixes have not been seen on a device.
- Carried from phase 28 and still open: the gas-estimate stand-in has
  never been seen in use on a real send; not seen on a device, the
  passkey and guardian-recovery pre-prompt paths (guardians are not set
  up; setting them up is not approved), the subscription and DCA Start
  lines, the cold-signing "submit" line, the Bridge quote's 60-second
  sentence, the Stargate stranded case and its retry.
- Seed import has been seen in the iOS Simulator only, not on Android or
  a real phone.

Device state to know: the emulator's real wallet holds, besides Accounts
1 to 3 and the two multisigs, Account 4 (index 3,
0x0C66dA7a001fae566dfd21155A36a84770695268, no code on any network) and
the watch-only account "Dev EOA watch", both added on 2026-11-30 with the
Chairperson's approval. Account 2 was upgraded with EIP-7702 and revoked
again on Ethereum Sepolia on 2026-12-19 and has no code. Account 1's
smart account on Ethereum Sepolia has used root lanes 0 and 1. Simulator
devices "shiba-ios3" and "shiba-ios-p28" exist, shut down. At the
close on 2026-12-19 the emulator, its caffeinate and Metro
(from the scratchpad worktree wt-app at 93fa7f8) were left running, the
app in English on Home, Account 1, Ethereum Sepolia. A reboot clears the
scratchpad, and with it Metro's worktree and the kept pass evidence.

## Current phase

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
