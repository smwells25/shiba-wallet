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

Phases 1 to 33 are closed. One bullet per phase: docs/HISTORY-INDEX.md.
Full records: docs/HISTORY.md (1 to 12), docs/HISTORY-phases-13-27.md
(13 to 27; grep it, never read it whole) and docs/phases/phase-28.md
to docs/phases/phase-33.md (grep them for the item or pass; in each
the closing status and the plan or running status are the last two
sections).

## Open decisions and holds (carried from the phase 26 to 33 records)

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
files as secrets (three false refusals in phase 29; that rule and the
allow list are unchanged; the scan's rule on recovery-phrase words was
changed in p34-17); whether the six pending-card strings that say
"nonce" are reworded; whether the unit "test ETH" stays English inside
Spanish text. The readings R1 to R5 of the phase 31 plan were
answered on 2026-12-19 (docs/phases/phase-31.md, "The Chairperson's
answers to R1 to R5"). Posting upstream (the Chairperson, 2026-12-20):
only the issue for x402 for now, without a link to this repository; the
comment on the Personal Agent Protocol's issue 71 waited, and on
2026-12-25 the Chairperson chose "Update draft, I post"
(docs/phases/phase-32.md). THE CTO POSTS NOTHING: the Chairperson was given a
link that opens x402's new-issue form with the exact text, to submit
from the Chairperson's own account; whether it has been submitted is
not known to the CTO. Both texts are kept outside the repository, in
.local/upstream-drafts/.
The API key for the agent's model brain was provided by the Chairperson
on 2026-12-19, in a file of its own in .dev-wallet/ (not in
.dev-wallet/env); it is handed only to the one command that makes a
model run, never printed, and every run with a model costs the
Chairperson money, so its model, limits and likely cost are stated
first. The Chairperson restricted that file to the owner on 2026-12-20.
Also in .dev-wallet/ since 2026-12-19: the mock company's throwaway key
(one line, owner-only), which the CTO made and funded with 0.005 test
ETH; the Chairperson confirmed on 2026-12-20 that this was within the
answer to R5 and that more test ETH may be added when needed.
On hold by the Chairperson: a native Spanish reviewer, the fiat off-ramp
provider, the disclosure decision.
Kept (the Chairperson, 2026-12-20: "are these best options? if so keep
them"; the CTO's reasons are in docs/phases/phase-31.md, "The
Chairperson's answers of 2026-12-20"): a dApp's grant ends at most 30
days ahead; a 32-byte personal_sign and Kernel typed data are refused,
not warned about, on a regular-account connection (this may break a
dApp that signs bare hashes; the way back would be a narrow exception).
Both ENS names expire on 2026-12-22 and are NOT being renewed (the
Chairperson, 2026-12-18: nothing in the current plan needs them, so the
test USDC is kept). The registrar's 28-day grace period, in which the
Wallet handle screen can still renew a name at 0.613701 test USDC, ends
on 2027-01-19; docs/DEMO.md, warning 7, lists the demo steps that stop
working without the names.

Answered on 2026-12-26 (docs/phases/phase-33.md, "The Chairperson's
answers of 2026-12-26", with the CTO's reading of each): the prototype
of the agent mandate goes ahead ("go ahead"; read as a go for all
three decisions of docs/AGENT_MANDATE.md, section 12, as the CTO
recommended them: the prototype, the app's refusal of the two kinds of
typed data, and dropping the run against x402's reference code); a
forwarding program on the development Mac may stand in for the bundler
address in throwaway wallets ("yes okay for MVP"; read as: for the MVP
work with throwaway wallets on test networks, started only by rule 3
of the secrets rules, never a lasting part of the product); phase 32
closes if its items are completed and validated (closed; what was not
validated is in its closing status); phase 34's three questions are
the CTO's to decide (docs/phases/phase-34.md, "The opening");
"refused" stays on the recurring-payment and swap cards for a lane
refusal, for now. Standing from 2026-12-25: the Chairperson may also
type a bundler address into a throwaway wallet.
PUSHING: the answers of 2026-12-21 and 2026-12-26 allow the verified
commits of phases 32 and 33 to be pushed, each time after the pre-push
checks recorded with every push in docs/phases/phase-33.md, and the
second message of 2026-12-26 (below) allows the same for phase 34. NO
ANSWER NAMES PHASE 35: its commits stay local until the Chairperson
says so (asked on 2026-12-26).
ONE SHEET OF EVERY OPEN QUESTION, with the CTO's recommendation and
what each blocks, was written on 2026-12-26 (p34-3): the git-ignored
.local/p34/OPEN_QUESTIONS.md, with the recorded facts beside it. Its
entry A2 (whether a finding of phase 34 on third-party code falls
under the disclosure hold) was answered the same day: the finding
stays private.
THE CHAIRPERSON'S MESSAGE OF 2026-12-26 ON THE SECRET SCAN AND ON
CLEANING UP (the words and the CTO's readings are in
docs/phases/phase-34.md, entry p34-17 and the section after it): the
scan question is answered and a change made (p34-17; undone by a word).
A census of the technical debt by five reading agents was approved and
taken (.local/p35/, git-ignored): THE DEBT IS SIGNIFICANT. Phase 35 was
proposed as the cleanup, with a review of the user experience by a team
and an architect (docs/phases/phase-35.md).
THE CHAIRPERSON'S SECOND MESSAGE OF 2026-12-26 (the words and the
CTO's readings are in docs/phases/phase-35.md, "The opening", and in
docs/phases/phase-34.md, "The Chairperson's answers of 2026-12-26
(second message), and what followed"): phase 35 is the cleanup alone
and IS OPEN; the demonstration and the prototypes stay through it; the
adapter layer of decision D3 is built later as new work and the
documents say so (the architect's evaluation, asked for, agrees: not
during the cleanup); changes to the user experience follow the
reviewers, the very significant ones apart ("Standing rules"); test
coins are recovered ("Standing rules"); one finding of phase 34 on
third-party code stays private, and the push of phase 34 is approved,
so its unpushed commits were rebuilt without the finding first; a
Solidity compiler may be downloaded when a build needs one, each
download recorded with its hashes. When phase 35 is complete the CTO
prepares phase 36: a further iteration of the cleanup may begin
without a further word; new functionality is put to the Chairperson
first.
Put to the Chairperson in phases 32 and 33, not answered: whether
choosing "Smart account" on a connection request keeps asking for a
second scroll (kept); whether the x402 issue was submitted and whether
the comment for issue 71 was posted (its draft, with three passages in
brackets, is in .local/upstream-drafts/); a person practised at
attacking language models for the model brain; from the reading
p33-15a, whether the ten-minute rule stays, whether the spending count
of an operation whose place was used is released, and whether such
records leave the list; whether a "Send again" pin naming another
sender is refused and in what words, whether an old record without a
stored nonce is offered "Send again" at all, and whether the race-case
wording is made exact (p33-15b); the session card's words when a direct
revocation is mined and the permission is still installed (p33-15c);
for screen readers (p33-25b), the two new sentences and their Spanish
drafts, merged rows or an explicit "Copy" action, the footer's reason
line, "Warning:" app-wide, a native change for the hardware keyboard,
reason lines for the identity-lock and quote-not-ready holds; whether
the engine's default of the latest block in the settlement read
changes, and whether that read pins a block hash (p33-22c). The model
brain's measurement ended with phase 32 at 4.73 dollars; a further run
with a model is asked first.

Carried open from phases 32 and 33, none needing outside input unless
it says so (the full lists are the closing statuses in
docs/phases/phase-32.md and docs/phases/phase-33.md; phase 34 takes
them up as its items 1 and 14 to 16):

- Agent payments, never seen on a device: the waiting line of p32-7i
  (WalletConnect's own queue keeps the case from arising); the
  refusals of p32-6c; the smart account in a development build (the
  forwarding program is built, p34-15, and has not been started
  against the real bundler); anything on the iOS
  Simulator or in a release build. The demonstration shop's waiting
  path (p33-22c) and the prototype shop's real mode with p33-22e have
  not met a real node that is behind; the state read pins a block
  number, not a hash.
- The agent mandate: THE PROTOTYPE RAN ITS WHOLE STORY ON ETHEREUM
  SEPOLIA on 2026-12-26 and every bound held (p34-16b); the rest of
  docs/AGENT_MANDATE.md rests on reading and simulation. A restored
  wallet ended a mandate and an ending raced a payment twice, for real
  (p34-7a; the ending stood first both times). Not tried: a main
  network, a bundler, an account derived from a phrase, a payment
  standing before the ending on a chain. A refused redemption can need
  several times the gas it uses (cause not established; section 9,
  point 7); public nodes keep too little history for a recovery after
  about a day and a half (point 8). The app
  refuses, since p34-14 (b300931), the two kinds of typed data that
  would become a power over the account if one of those modules were
  ever installed on it (not seen on a device); neither module is
  installed anywhere.
- Screen readers: a hardware keyboard still reaches the screen behind
  a request sheet; a second hold of the approving button after a
  release was not reached; Expo Go's own "Tools" button is a stop.
- The lane guard: the repairs p33-15b, p33-15c and p33-15d are on
  stand-ins only; S5, S6 and S7 of the reading p33-15a are not
  started; "Test this session" shows the device prompt before the
  guard.
- Not started from phase 33: its items 14 (parallel sends for real),
  16 to 20, 23 and 24.
- Documents: the threat model's findings register runs to F-121
  since p34-9 (written from the records only); docs/MAINNET_READINESS.md
  and docs/AUDIT_SCOPE.md are not refreshed; the leadership page is not updated (its tool has not
  connected since 2026-12-25); scripts/testnet/token-gas-smoke.mjs
  still has the old fee formula.
- The Spanish differing-payment warning does not fit the first screen
  (p33-26a).

Carried open from phase 31, none needing outside input unless it says so
(the full list is the closing status in docs/phases/phase-31.md):

- Never seen on a device: the warning forms of the purchase card and
  of the payment line that no wallet trial reaches (p32-1e lists them;
  sixteen others were seen on 2026-12-20); the refusals of p31-2 and
  p31-2b; a revocation on a free lane or by the owner's direct
  transaction (p31-3a, p31-3b). The demonstration has run in Expo Go on
  the Android emulator only; the regular account has paid by Path 2
  once (p32-3c).
- The rule of p31-10 (an error answer to a broadcast): two real
  nodes' "nonce too low" for an included transaction was taken rightly
  (p33-21c); a null from the one lookup is still believed, so an error
  answer with a null or failed lookup gives "not sent" also for a
  transaction that is on the chain; the EIP-7702 set-code and guardian
  approveWithSig transactions follow the rule since p33-21a (162ce9d),
  on stand-in nodes only. A public node answered null for the receipt
  of transactions about 32,000 blocks old (p33-21c). The inheritance
  scan and the direct session revocation now fall back to the
  transaction lookup (p33-15c, 85c8563; stand-ins only); still misled:
  the wallet handle's setAddress step, session, recurring-swap and
  bridge records, and a dApp's batch status (p33-15a).
- The demonstration's settlement submitter takes an error answer to
  its broadcast as unknown since p33-21b (8c51774), whatever the node
  then says; on stand-in nodes only.
- The model brain was measured in phase 32 against twenty hostile
  texts written by this project (p32-8b, p32-8d: none followed in 200
  runs); no text by a practised person, and none improved step by step
  against the model's answers, has been tried.

Carried open from phase 29, none needing outside input unless it says so
(the full list is the closing status in docs/phases/phase-29.md; phases
30 and 31 took none of these up):

- Parallel sends (feature row 26): two to four operations waiting at
  once, the refused fifth, Max and the set-aside note beside a waiting
  operation, the guard's refusal on a screen other than Send, a dropped
  operation and EIP-7702 above lane 0 have never been seen, because the
  test bundler includes within seconds; a slow or scripted bundler is
  needed. The session-key paths are guarded since p33-15d (stand-ins
  only; the ten-minute rule holds there too). Every smart-account path
  other than Send and the revocation confirm takes a dropped lane-0
  operation's place without saying so (p33-15a). An old unchecked operation counts as free. "Send again" is held
  to the earlier operation's own nonce on every route since p33-15b
  (567b77b; never offered on a device); a pin naming another sender is
  ignored and a record without a stored nonce gives no pin.
- The fee margin: the signed limits were decoded against the fee shown
  for the recorded case in p33-12 (at or below it); no main network;
  its review before production is listed in docs/MAINNET_READINESS.md.
- "Pay the network fee in USDC" on Ethereum Sepolia: THE SEND HAS
  COMPLETED ONCE (p33-1c, after the repairs p33-13, p33-13b and
  p33-13c), at a base fee near 0.1 gwei; not repeated, and not seen
  with p33-13c at a base fee near zero, where the refusals of p33-1b
  arose. The routing behind the bundler address is an observation.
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
devices "shiba-ios3" and "shiba-ios-p28" exist, shut down. THE MAC WAS
RESTARTED on 2026-12-24: on 2026-12-25 the emulator and both Metros were
not running and the session scratchpad was empty, so the worktrees that
served Metro (wt-app35, wt-dev32), x402's reference build (to be made
again as .local/p32/x402-ref/REPEAT.md says) and the node-address file
of the passes are gone; the pass evidence in .local/p32 and the
development build's APK in .local/builds are still there. Pass p32-7d
started the emulator again on 2026-12-25 and left it running with its
caffeinate, Metro on 8081 from the scratchpad worktree wt-app36 at
b1d60f7, and Expo Go in front: the real wallet in English on Home,
Account 1, Ethereum Sepolia, no WalletConnect connection, the Google
keyboard, the app as of 1db7ef2 (no demonstration switch). Pass
p32-7f replaced that Metro with one from wt-app37 at 8b5b14e and left
the same state otherwise, and so did pass p32-7h. Pass p33-1a
(2026-12-26 UTC) replaced it with one from wt-app38 at fe14882 (the
app served has p32-7g, p32-7i and p33-13) and left the same state
otherwise, pass p33-1b one from wt-app39 at 124dd15, pass p33-1c
one from wt-app40 at 8f8418c, and pass p33-26a one from wt-app41 at
d1b56c0 (process ids 96671 and 96698; the app served has p33-26; the
language setting is "System", English in use, as that pass found
it; pass p33-25a left that Metro and one WalletConnect connection to
Scout listed on the phone), pass p33-25c one from wt-app42 at
bef115d, and pass p33-25e one from wt-app43 at 7e36fab (process ids
42946 and 42992; the app served has p33-25d and p33-15d; NO
WalletConnect CONNECTION IS LISTED: the leftover one went after a
force-stop and start of Expo Go in p33-25c; TalkBack off and every
accessibility setting as found); the older Metro worktrees were
removed. The development build of p32-4a and its throwaway wallet were found
gone on 2026-12-26 (p33-22a; inferred, not confirmed: the quick boot
of 2026-12-25 brought the device back as of its snapshot of
2026-12-21, so what Expo Go stored between then and the restart may
be gone too; keys and accounts are older and are there). Pass p33-22b
installed the kept build (732cec2) again and made a NEW THROWAWAY
wallet in it: regular account
0x6a4A70e6E77F203a1A144169642D400B126D1F3b, NO test USDC since
p33-22d paid its 0.25, no bundler, screenshot protection off, on Ethereum Sepolia; ITS PHRASE
APPEARED IN AN AGENT'S TOOL OUTPUT, so it is exposed and holds only
test coins that may be lost. The same pass closed the emulator
gracefully and started it again: the snapshot is of 2026-12-26 06:09
UTC, the emulator's process id is 41599 and its caffeinate's 41881;
Expo Go's Home is 136 px short until a reload. A snapshot is renewed
only by a graceful close: after a crash or a restart of the Mac the
device returns to the last one.
The runs with Scout have paid 4.25 test USDC in all from Account 1's
smart account to the dev EOA (1.75 in phase 31, 0.50 in p32-1e, 0.50 in
p32-1h, 0.25 in p32-1l, 0.25 in p32-5e, 0.25 in p32-7d, 0.50 in
p32-7f, 0.25 in p32-7h) and the community agent's run of p32-6h paid
0.25 more (the smart account held 17.482246 after p32-7h), and pass p33-1a paid
0.25 more to the dev EOA by Scout (17.232246 afterwards); pass p33-1c
paid a network fee of 0.09744 test USDC from it (17.134806
afterwards, its EntryPoint nonce for key 0 is 69), and Account
1's regular account 0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F paid
0.25 there in p32-3c and 0.25 in p32-5e, and sent 0.50 to the
development build's throwaway account in p33-22b (it held 57.852201
afterwards and has no code). The
mock company's account 0x3C62e97A58Ffd2937eC9f5f17C05022C99907dDb holds
a little under 0.005 test ETH and has sent nine transactions (the
eighth settled p33-22b, the ninth p33-22d; the
fourth settled p32-3c, the fifth the lost-answer trial of p32-1h, the
sixth and seventh the two settlements of p32-5e; the
transaction of p32-1e's trial never reached the network). A reboot
clears the scratchpad, and with it Metro's worktrees and everything
else kept only there; the pass evidence under .local/ survives.

## Current phase

Phase 32 closed on 2026-12-26 by the Chairperson's answer ("if phase
32 items are completed and validated we can close") and the CTO's
check of its nine items; phase 33 was closed the same day by the CTO
under the Chairperson's deferral, with its open items carried. The
closing status and the running status of each are the last two
sections of docs/phases/phase-32.md and docs/phases/phase-33.md.
Counts at both closes: engine 1,566, app 14,336 across 75 suites, repo
suites 2,660 across 16; the last code commit is 76b6180.

PHASE 34 IS OPEN since 2026-12-26 (the Chairperson: "please begin
phase 34 as soon as it is ready to begin"). Its plan, the opening and
every entry are in docs/phases/phase-34.md. In short:

1. Part 1, what phase 33 hands over: item 1, the rest of its backlog
   (the unseen lines, S5 to S7 of the reading p33-15a, the keyboard
   and Home's frame in a build, the Spanish leftovers, seed import on
   Android, a release build); item 3, one sheet of the open questions
   for the Chairperson.
2. Part 2, the evidence a mandate feature would need: items 4 to 6
   (the deployed contracts matched to source by a sandboxed build of
   MetaMask's delegation framework at b4b8c41; what the published
   audits cover; the main networks, read-only) start at the opening;
   items 7 and 8 (what the prototype leaves untried; a design for the
   feature, as a document) waited until the prototype had run and
   held, which it has (p34-16b); item 7's list is settled there and
   worked through in p34-7a, the gas question apart.
3. Part 3, documents: the threat model's findings register from F-97
   on, docs/MAINNET_READINESS.md and docs/AUDIT_SCOPE.md for phases 28
   to 33, the feature table and the leadership page (items 9 to 11).
4. Part 4, the Chairperson's: whether a mandate feature is built
   (after item 8); the audit firm, its budget and scope.
5. Added at the opening, approved on 2026-12-26: item 14, the app
   refuses the two kinds of typed data on every dApp connection
   (FIRST); item 15, the forwarding program and what waits on it (the
   smart account in a development build, parallel sends for real, the
   iOS Simulator); item 16, the prototype of the mandate outside the
   app (scripts/prototypes/, a throwaway mandate account on Ethereum
   Sepolia, MetaMask's DelegationManager as an executor).

A feature in the app that grants, shows or ends a mandate is NOT
approved, and no module is installed on any account of the emulator's
real wallet. PHASE 34 IS PUSHED up to fc7fb37 (2026-12-26, CI green),
by the Chairperson's approval of that day; its commits were first
rebuilt to leave one finding out, so every hash of phase 34 recorded
here is the rebuilt one (docs/phases/phase-34.md, "The commits rebuilt
before the push"; each push is recorded there).

Done so far (full entries in docs/phases/phase-34.md):

- p34-4 (no code): THE FIVE DEPLOYED CONTRACTS OF THE MANDATE ARE
  MATCHED TO PUBLISHED SOURCE WITHOUT A BUILD (creation code in the
  framework's own records, Sourcify's metadata, every source hash), on
  Sepolia and on mainnet; built from commit 2125bb6, not the tag. The
  manager no longer refuses an empty signature itself.
- p34-14 (b300931): THE APP REFUSES A METAMASK DELEGATION AND A SMART
  SESSIONS ENABLE DIGEST ON EVERY dApp CONNECTION, by type hash, in
  parseWcRequest; the governance "Delegation" is still signed.
  check-wc 472, check-browser 324; 21 mutations caught. NOT SEEN ON A
  DEVICE; the two sentences are English only.
- p34-16a (a1389f7): THE MANDATE PROTOTYPE, UP TO ITS FIRST REAL
  TRANSACTION (scripts/prototypes/agent-mandate/): thirty-one steps
  (thirty transactions and a signing), a keyless dry run on two
  Sepolia nodes, a live program that sends one named step at a time.
  One trial with a forged signature belongs to a finding on third-party
  code which is recorded in the project's private findings file and is
  left out of the published prototype and of this record by the
  Chairperson's decision of 2026-12-26.
- p34-15 (3c4abbd): THE LOCAL BUNDLER FORWARDER
  (scripts/testnet/bundler-forwarder.mjs, suite 249;
  docs/DEVICE_BUILDS.md): loopback only, ten methods, the address never
  printed, a hold-back mode for parallel sends. STAND-INS ONLY; its
  start against the real bundler is the CTO's, by rule 3.
- p34-16b (no code) and p34-16c (2f79e29; 26deea9 for
  scripts/testnet/fund-token.mjs): THE MANDATE RAN FOR REAL ON
  ETHEREUM SEPOLIA. Run 1 halted at its first refusal (a gas limit of
  1.5 times the simulated use ran out of gas); the program now tests
  every limit by simulation (suite 273). Run 2: all thirty-one steps
  as expected, 0.70 test USDC paid by the agent in four payments,
  sixteen attempts refused by the chain, both nodes agreeing.
- p34-9 (documents): docs/THREAT_MODEL.md's register continued, F-98
  to F-121 and T-100, ratings confirmed by the CTO; written from the
  records, the code not read again.
- p34-3 (no code): THE SHEET OF OPEN QUESTIONS for the Chairperson
  (.local/p34/OPEN_QUESTIONS.md, git-ignored; 46 traced entries). It
  raised entry A2, since answered (the finding stays private).
- p34-7a (d56396b, and a live pass): THE PROTOTYPE RECOVERS A MANDATE
  FROM THE CHAIN'S LOGS, AND ITS SECOND STORY RAN FOR REAL on Ethereum
  Sepolia: a restored wallet ended a mandate by its recovered hash; a
  mandate signed and never used was not found and was live until the
  uninstall; two races, the ending first both times. Suite 536.
- p34-17 (cc6ec52): THE SECRET SCAN reports list words without a
  checksum only when 12 in a row hold at least 9 different ones; its
  first suite (26 checks, 12 mutations caught). Whole-tree scan about
  29 s, nearly all of it one process per file (not changed).
- p34-4b (no code): A BUILD OF OUR OWN OF THE FIVE CONTRACTS, with the
  official compiler 0.8.23 and the sources at their pinned commits,
  offline: the four enforcers are byte for byte the deployed code on
  Sepolia and on mainnet; the manager differs only in its seven
  immutables, each recomputed. The CTO read the report, not the build.
- The rebuild before the push (no code of its own): twelve of the
  fourteen unpushed commits rewritten so that one finding on
  third-party code is in none of them; the published prototype has
  thirty steps where the run had thirty-one, and its suite 531 checks
  where the entries say 536. Runner at the rebuilt tip 5421b0e: green.

Counts after these: engine 1,566; app 14,364 across 75 suites; repo
suites 3,466 across 19 (five fewer than before the rebuild, the
omitted trial's checks); the last code commit of phase 34 is cc6ec52.
STILL OPEN IN PHASE 34: item 8 (the design of a mandate feature, as a
document; it must take up where a delegation is kept, since public
nodes keep too little history, and must assume that a payment can win
a race against an ending); items 10 and 11 are taken up by phase 35's
work on the documents; the forwarder's first real start and parallel
sends for real wait until after the cleanup.
The prototype's two throwaway key files WERE DELETED on 2026-12-26,
after their test coins had been sent back to the dev EOA (0.30 test
USDC and 0.004909 test ETH in three transactions). Their accounts, the
owner 0x815a818355b8E6395Fe141eFbb363b2241a27D8a and the agent
0x0bE9150C1e3BfDB2094907c1fAE2C48f8D85d6b3, keep less than 0.000001
test ETH each and can no longer sign; the mandate accounts of index 0,
1 and 2 are empty, no executor installed (index 2:
0xe7b7bf9D3647FB79aB80333915aA5a60eEB79D19).
The dev EOA holds 23.122598 test USDC and 0.031107 test ETH (block
12419337, both nodes); the mock company holds 0.80 test USDC.

PHASE 35 IS OPEN since 2026-12-26: the cleanup of the technical debt
alone, with a review of the user experience by a team and an architect
(the plan, the opening and every entry: docs/phases/phase-35.md). Its
rules: no new feature; a change that is meant to leave behaviour as it
is shows it by the runner before and after and by mutations; the key
vault is not restructured; no dependency upgrade; nothing cited as
evidence is removed. ITS COMMITS ARE LOCAL until the Chairperson says
they may be pushed. Done so far:

- p35-0 (no code): the architect's first report (the adapter layer is
  NOT built during the cleanup; the census's main findings confirmed in
  the code; a design for checks that survive a restructuring) and the
  reviews of the words, the look and access (.local/p35/, git-ignored).
  The review of the flows on the emulator is not finished. Eight
  proposals are marked very significant and wait for the Chairperson;
  one is confirmed in the code: the test-network banner says "not real
  funds" above Bitcoin, Dogecoin and Solana rows on main networks.
- p35-1 (5207f80): ONE SHARED HARNESS for the app's check scripts
  (app/scripts/harness.mjs; suite check-harness, 58, with 22 broken
  copies caught); 53 suites moved onto it with unchanged output. Left:
  22 suites whose check function differs.
- p35-2 (2f25d9e): CHECKS CAN ASK ABOUT THE SOURCE BY ITS STRUCTURE
  (app/scripts/source-query.mjs; suite 65), and the two consent
  switches of the dApp approval sheet have spoken names; every Switch
  in the app is checked for one (check-sheet-a11y 77). NOT HEARD WITH
  TALKBACK.
- p35-D3 (84b1a2c): docs/ARCHITECTURE.md describes chain support as
  built, with the common adapter layer as planned new work (section
  4.4); the unused `ChainAdapter` type is removed from core.
- p35-docs (5a214e6): docs/PRIVACY.md's section 2 names every outside
  service the code can contact (bridging, the test networks, price
  history and the in-app browser were missing; one sentence on spam
  NFT images was wrong); app/README.md, the root README, the store
  listing and four status notes brought up to date. Nothing on the wire
  was observed.
- p35-3 (5452b9d): CHECKS THAT SAY "THIS CODE NEVER REACHES X" FOLLOW
  CALLS ACROSS FILES and pin what they cannot follow
  (app/scripts/fixtures/blind-spots.json); six suites restated. Three
  rules do not hold as written once followed (read by the CTO: benign;
  their text pins stay until p35-3b). A call through globalThis is not seen.

Counts after these: engine 1,566; app 14,690 across 77 suites; repo
suites 3,466 across 19; the last code commit is 5452b9d.

The limits of phase 31 hold until a new plan says otherwise: test
networks only; no hosted component; third-party code only at a pinned
commit, in an isolated folder, after its source has been read, never as
a dependency; nothing is posted anywhere by the CTO; a run with an AI
model states its model, limits and likely cost first.
