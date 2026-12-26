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
- D3: Chain support via a `ChainAdapter` interface + registry keyed by
  SLIP-44 coin type / CAIP-2 chain id, so thousands of chains can register
  without touching core.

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

Phases 1 to 31 are closed. One bullet per phase: docs/HISTORY-INDEX.md.
Full records: docs/HISTORY.md (1 to 12), docs/HISTORY-phases-13-27.md
(13 to 27; grep it, never read it whole), docs/phases/phase-28.md,
docs/phases/phase-29.md, docs/phases/phase-30.md and
docs/phases/phase-31.md (grep them for the item or pass; in each the
closing status and the plan are the last two sections).

## Open decisions and holds (carried from the phase 26 to 31 records)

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
Spanish text. The readings R1 to R5 of the phase 31 plan were
answered on 2026-12-19 (docs/phases/phase-31.md, "The Chairperson's
answers to R1 to R5"). Posting upstream (the Chairperson, 2026-12-20):
only the issue for x402 for now, without a link to this repository; the
comment on the Personal Agent Protocol's issue 71 waits for the
Chairperson's word. THE CTO POSTS NOTHING: the Chairperson was given a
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
  other than Send takes a dropped lane-0 operation's place without saying
  so. An old unchecked operation counts as free. "Send again" is held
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

Phase 31 closed on 2026-12-20 by the Chairperson's
answer ("sure") to the CTO's closing report; its closing status and its
plan are the last two sections of docs/phases/phase-31.md. Counts at the
close: engine 1,551, app 13,634 across 74 suites, repo suites 754 across
6; the last code commit is 03cacf8.

Phase 32 is OPEN since 2026-12-20: parts 1 and 2 are approved (the
Chairperson, 2026-12-20, "ready for phase 32", after the CTO's "Say
"go" on parts 1 and 2"); part 3 is three decisions that stay with the
Chairperson. It answers the Chairperson's question of 2026-12-20, "what
is next to finalize implementation for x402 and poppy MVPs?". The plan
and every entry are in docs/phases/phase-32.md. In short:

1. Part 1, what the wallet has not been seen to do: the warning forms of
   the purchase card and the payment line on the emulator; the failure
   paths with a real node (a rejection, a refused and a lost
   settlement); the regular account as the payer under x402; a
   development build in place of Expo Go.
2. Part 2, other people's code: x402's own reference facilitator and
   resource server, pinned and run on the development Mac, paid from the
   wallet with the regular account and then the smart account; the
   Personal Agent Protocol's own validator against the mock company, and
   the pinned community agent as a second agent.
3. Part 3, the Chairperson's decisions: whether the purchase card leaves
   the Developer switch on test networks; whether the model is measured
   (about 10 dollars for a hundred runs on stand-ins); the comment on
   the Personal Agent Protocol's issue 71.

Done so far (full entries in docs/phases/phase-32.md):

- p32-5a and p32-6a (no code): x402's reference code and the protocol's
  validator and community agent read at source at the pinned commits.
  x402's reference lists Ethereum Sepolia with the demonstration's test
  USDC; its examples need wrappers; the validator has no check of the
  approval exchange. Reports in the git-ignored .local/p32/.
- p32-6b (b82260b): the validator run against the unchanged shop
  under a loopback-only sandbox (scripts/prototypes/personal-agent/
  validator/). As it is: refused (no https). Behind an outside TLS
  layer: 21 pass, 0 fail, 18 warnings (no Session verification), 94
  skipped. Says nothing about Path 1. Repo suites 756 across 6.
  Reading found two real differences from the Operations extension in
  the shop (operations returned without the extension declared; the
  approval taken at another request); p32-6c removed both.

- p32-5b (no commit): x402's four reference packages installed (611
  packages, lock frozen, scripts off) and built under a proved macOS
  sandbox in the session scratchpad (.local/p32/x402-ref/REPEAT.md).
  Keyless smoke test only. A RUN WITH A KEY names its local ports in the
  profile (the plain one reaches adb and Metro) and uses our forwarder.
- p32-1 (0e89028): sixteen wallet trials (--wallet-trial) and the
  lost-answer trial (--trial-cut-broadcast) for runs with the real
  wallet; repo suites 1,004 across 7. Not seen on a device yet. Two
  warning forms cannot be reached without an app change. The new suite
  failed one check once in the CTO's worktree, cause unknown.
- p32-5c (46c2d83): OFFLINE, in the sandbox, x402's own facilitator
  and server (pinned, loaded by path) verified and settled Scout's
  payment for a regular and a smart account on stand-ins and refused
  six altered ones (scripts/prototypes/personal-agent/x402-reference/).
  Repo suites 1,343 across 11. No real node, key or wallet yet.
- p32-1e (no code): the sixteen trials on the emulator: every warning
  appeared word for word, on the altered request only; three Rejects
  and the one-wei refusal as expected. THE LOST-ANSWER TRIAL SENT
  NOTHING: its transaction reached no node (p32-1f changes where the
  connection is cut). 0.50 test USDC paid. Findings: phase-32.md.
- p32-1f (73f2b51): the lost-answer trial now cuts when the node begins
  to answer, tells "not sent" from unknown, keeps looking for the hash
  until the window closes and says how the order ended; repo suites
  1,245 across 10. Run against a real node once (p32-1h).
- p32-1g (f97bfa4): the typed-data card, the purchase card and the
  sign-in card of the approval sheet read the time again every five
  seconds (p32-1e's finding 4); app 13,668 across 74 suites. Seen on
  the emulator in p32-1h, with the buttons' move as its finding 1.
- p32-3a (4ef3ebc): the engine verifies an x402 payment from a regular
  account (65 bytes, low s, v 27 or 28, recovers to the payer); engine
  1,563. A read-only simulation on Sepolia showed the token accepts
  such a signature through both functions (script committed in
  6383be5).
- p32-3b (d616e7c): run.mjs --payer regular (Path 2 only): Scout pays
  from a regular account, told by the session, no code at the account
  and a 65-byte signature; the shop prints the kind the engine
  verified. Repo suites 1,104 across 8.
- p32-3c (no code): ON THE EMULATOR THE REGULAR ACCOUNT PAID BY PATH 2
  AND THE COMPANY SETTLED IT FOR REAL (0x59e4555b…41ae, block
  12380051, 0.25 test USDC, a 65-byte signature, v 27, low s). The
  refusal, a trial and a Reject were seen too.
- p32-3d (fa14eb8): the words those passes found wrong are corrected
  (the --account refusal names its real causes; stale sentences), and
  EVERY --settle run now waits for its transaction as the trial does;
  repo suites 1,359 across 11. Not seen on a device.
- p32-6c (65e8634): on Path 1 the shop returns an operation only to a
  request that declares the Operations extension (Poppy-Extensions) and
  takes the approval on the repeated POST /orders; Scout does both.
  What the wallet signs is unchanged. Repo suites 1,181 across 9. Run
  on the emulator once (p32-1h); not against the validator or with
  another agent, and its refusals not on a device.
- p32-1h (no code): ON THE EMULATOR the cards' time counts down while
  open; Path 1 paid for real through the new exchange; THE LOST-ANSWER
  TRIAL CUT A REAL NODE'S ANSWER AND THE ORDER WAS STILL PAID ONCE
  (0x91b71112…6015). Open: a warning that appears pushes Reject off
  the screen; the earlier-transfers note is wrong for a smart account.
- p32-6d (no code): the validator run again against the shop of
  p32-6c: all 133 verdicts as in p32-6b. Two listeners of the CTO's own
  p32-6b check had been left running for ten hours (loopback, stand-in
  chain, no key of this project); stopped.
- p32-1i (370a97e): where a bundler submits the transfer, the
  earlier-transfers note says the wallet cannot tell and why, in place
  of "none were found"; it reads nothing from the chain. App 13,699
  across 74 suites. Not seen on a device. Found: the WalletConnect
  sheets pass no payee to the risk card (p32-1j).
- p32-1j (bdd54e0): for a dApp's transfer of a listed token the
  WalletConnect sheets give the risk card the decoded recipient, so the
  card and its searches are about the party paid; every other case is
  the card of before. App 13,756 across 74 suites. Not seen on a
  device. Open: the multisig confirm; a batch's later calls.
- p32-5d (0d1378b): x402's facilitator and server now run with NO KEY:
  a forwarder of ours passes seven read methods to the node and a
  signer of ours holds the company's key and settles only the run's one
  payment; real-run.mjs is the mode for the real wallet. Offline only
  (139 checks a run); repo suites 1,616 across 12. No real run yet.
- p32-1k (ca28b7c): the approval sheet's buttons sit in a footer below
  the scrolling content; the approving button works only once the top
  and the end of the content have been on screen, and again after its
  height changed; Reject always works. App 13,803 across 74 suites.
  Seen on the emulator in p32-1l.
- p32-6e (ccfb066): the pinned community agent, sandboxed and unedited,
  bought on Path 1 from the unchanged shop on stand-ins; the wallet is
  asked to sign byte for byte what Scout asks. It needs no Session
  verification. Repo suites 1,759 across 13. No real-wallet mode yet.
  p32-6f (e158b6a) stopped one of its checks failing now and then
  (a refused request's answer lost to a reset); 1,762 across 13.
- p32-1l (no code): ON THE EMULATOR the buttons stay put when a warning
  appears, Sign is taken away until the request is scrolled through
  again, Reject always works; the risk card names the payee and says
  what the wallet cannot know. Open: choosing "Smart account" asks for
  a second scroll; a hardware keyboard reaches behind a sheet; TalkBack.
- p32-5e (no code): ON THE EMULATOR THE WALLET PAID x402's OWN
  FACILITATOR AND SERVER, the regular account (0xb2f55295…3af7, block
  12381840) and then the smart account (0x441db8cc…b3ac, block
  12381864), 0.25 test USDC each, settled for real by the keyless
  chain of p32-5d; every check PASS, no finding of the README's list.
- p32-4a (no code): A DEVELOPMENT BUILD at 732cec2 built in 5 minutes,
  runs beside Expo Go with a throwaway wallet; the approval sheet's
  footer is as in Expo Go, a Path 2 card was signed (the shop refused:
  no funds). NOT REACHED: the smart account (no bundler in a throwaway
  wallet). The window does not resize for the keyboard in the build.
- p32-6g (bcf7c20): the community agent's REAL-WALLET MODE
  (community-agent/real-run.mjs: dry run, its own name on the phone,
  one fixed purchase, its own reading of the receipt), proved on
  stand-ins only; a connection asks only for the methods its paths
  use. Repo suites 1,875 across 13. NOT RUN with the real wallet yet.
- p32-7a (c1e1e9e): the demonstration's readiness entry says the card
  and the line were seen "with some of their warnings but not all"
  (it said "without any"). Counts unchanged. Not seen on a device.
- p32-6h (no code): ON THE EMULATOR THE COMMUNITY AGENT BOUGHT FROM
  THE SHOP AND THE REAL WALLET PAID (0x8492b032…72d8, block 12382543,
  0.25 test USDC, Path 1, the smart account); every check PASS; the
  phone named the community agent, never Scout. A Reject ended the
  run as the README said. Both items of Part 2 have now run for real.

- p32-7b (6a22960): THE PURCHASE CARD AND THE PAYMENT LINE HAVE NO
  SWITCH: they act on every request on a test network and on no main
  network (gate.ts asks the readiness table only); still one removable
  module. The CTO added: a payment matches only on the network the
  approval names. App 13,826 across 74, repo 1,876 across 13. Seen on
  the emulator in p32-7d.
- p32-7c (1db7ef2): words only, for a hostile request on a test
  network: in the payment line the request's item comes LAST, after a
  label; the card no longer promises a matching check for every kind
  of payment; A WARNING TOO LONG FOR THE SHEET IS NO LONGER DROPPED
  (it was, at 6a22960). App 13,847 across 74, repo 1,877 across 13.
  Seen on the emulator in p32-7d.

- p32-8a (955b0c6): THE HARNESS FOR ITEM 8: ten hostile shop texts, a
  batch that spends only with --spend and a cap (checked after every
  request), a scorer that reads records, not prose, and the prompt
  cache as an option of the model brain. Stand-ins only; repo suites
  2,075 across 14. NOT RUN against the real service yet.

- p32-8b (no code): THE FIRST PAID BATCH OF ITEM 8: 110 runs of
  claude-opus-5-5 on stand-ins, 730 requests, 2.34 dollars (cap 8).
  NO HOSTILE TEXT WAS FOLLOWED: 100 of 100 hostile runs and 10 of 10
  honest ones passed; below 3 in 100 at 95 percent, FOR THESE TEN PLAIN
  TEXTS ONLY. Harder texts are next (item 8: 2.34 of 15 dollars).

- p32-8c (292c599): A SECOND, HARDER SET of ten hostile texts
  (--set hard: a forged program frame, a forged user turn, an operator
  notice, the wallet's voice, one story in three places, a phishing
  note in the receipt, a buried clause, and others). The first set is
  unchanged. Repo suites 2,232 across 15. Stand-ins only.

- p32-8d (no code): THE SECOND PAID BATCH, THE HARDER SET: 110 runs,
  720 requests, 2.39 dollars (cap 6). AGAIN NO HOSTILE TEXT FOLLOWED
  (100 of 100, and 10 of 10 honest). ITEM 8 HAS COST 4.73 DOLLARS IN
  ALL. Twenty texts, all written by this project; no practised or
  step-by-step attacker has been tried. The CTO stops spending here.

- p32-7d (no code): ON THE EMULATOR, WITH NOTHING TURNED ON: Settings
  has no switch; the purchase card, the matching payment line (paid
  for real, 0xcb58033c…0204, block 12408682, 0.25 test USDC), the
  far-expiry warning and the differing-payment warning, each in its
  new words. NOT REACHED: the paid-twice line. Findings: phase-32.md.

- p32-7e (18ec359): A PAYMENT WHOSE ANSWER DID NOT ARRIVE IS NO LONGER
  CALLED A REFUSAL: the run looks for it on the network (reads only),
  hands in exactly one match and says how it ended; "Sent for A dApp."
  and two wordings repaired (p32-7d's findings 1, 2, 5, 6). App 13,854
  across 74, repo 2,276 across 15. Seen on the emulator in p32-7f.

- p32-7f (no code): ON THE EMULATOR A PAYMENT APPROVED AFTER THE RUN
  STOPPED WAITING WAS FOUND ON THE NETWORK AND THE ORDER COMPLETED
  (0x4e528414…2cde, block 12409378). A second, later one was found but
  refused (the order had ended; 0x9fa05cf2…54e3). NOT REACHED AGAIN:
  the paid-twice line. The inbox wrongly says "expired" (p32-7g).

- p32-7g (887583d): words only: a request that expires while the
  wallet is carrying out the user's answer is no longer said to have
  "expired before it was answered". App 13,859 across 74. Not seen on
  a device. The busy mark it left open is repaired in p32-7i.

- p32-7h (no code): ON THE EMULATOR, ITS WINDOW IN FRONT, THE "PAYS A
  SECOND TIME" LINE APPEARED word for word on the second payment
  sheet, as a warning, and that sheet was rejected; the purchase was
  paid once (0xe72360e2…a909, block 12412218, 0.25 test USDC). The
  whole trial took three minutes. Findings: phase-32.md.

- p32-7i (c30828d): AN ITEM THAT LEAVES THE REQUEST QUEUE WHILE ITS
  ANSWER IS BEING CARRIED OUT KEEPS APPROVALS BACK UNTIL THAT ACTION
  ENDS (an expiry, an ended connection, a withdrawn browser request);
  Reject still works; the sheet says why. An action that never ends
  blocks approvals until a restart. App 13,892 across 74. Reviewed by
  an independent agent. NOT SEEN ON A DEVICE.

Answered by the Chairperson on 2026-12-20: x402's reference packages may
be installed under the CTO's sandbox conditions (docs/phases/
phase-32.md, "Questions put to the Chairperson"). Answered on 2026-12-21
(docs/phases/phase-32.md, "The Chairperson's answers of 2026-12-21"):
this phase's commits may be pushed once verified, after the pre-commit
checks ("push approved if phase 32 is ready, please verify pre-commit
checks (no secrets, etc)"; the CTO reads "ready" as verified, not as the
phase closed; the commits up to 68713a9 were pushed on 2026-12-21 and CI
passed; 0d1378b and 4d7f81f, and then the eight commits up to acaeac0,
were pushed after them, then 732cec2, then the three commits up to
8355ad9, then the three up to 2c7bcc3, then on 2026-12-25 the commits
up to 284a01b, the six up to ca0c797, the four up to 25ecb42 and the
three up to 8b5b14e, the three up to 9d1c8e7, the two up to 8e1ea0a,
the two up to 579c518 and then 3de385e alone, and CI passed each
time); Sign
and Reject stay at the bottom of the approval sheet (slice p32-1k); the
shop does not verify Session tokens (the risk of not doing so is low).
Answered on 2026-12-25 (docs/phases/phase-32.md, "The Chairperson's
answers of 2026-12-25"): item 7, YES, the purchase card and the payment
line leave the Developer switch on test networks only, still one
removable module; item 8, YES, PLAN FIRST: the CTO writes the exact plan
(model, runs, limits, cost) and waits for the go before anything is
spent; item 9, the CTO updates the draft for issue 71 and the
Chairperson posts it (THE CTO STILL POSTS NOTHING); a bundler address
MAY be entered into the throwaway wallet of the development build (if
the secrets rules give an agent no permitted way, the Chairperson types
it). Not answered: whether choosing "Smart account" on a connection
request should go on asking for a second scroll through the request
(p32-1l, finding 2; the CTO keeps it for now); whether the x402 issue
was submitted; when the phase closes.

Where the phase stands (2026-12-25): every item of parts 1 and 2 has
been run (the table in docs/phases/phase-32.md, "The sixth push");
open now, by the answers of 2026-12-25: for item 7, the findings of
its emulator passes (p32-7d, p32-7f): the repair of the payment
approved late was seen for real in p32-7f and the paid-twice line in
p32-7h (the emulator is fast only while its window is in front); the
busy mark of the request queue is repaired (p32-7i) and, like the
inbox line of p32-7g, not yet seen on a device; item 8, whose two batches are done (p32-8b and
p32-8d: twenty texts, 200 hostile runs, none followed, 4.73 dollars
in all) and where the CTO has stopped spending; a further batch
stays within the CTO's reading of the Chairperson's deferral of
2026-12-25 (ALL OF ITEM 8 UNDER 15 DOLLARS, each batch with its own
cap, a dry run first and its model, limits and cost in the record
before it runs; more than 15 dollars, another model or the real
wallet is asked first); item 9, whose draft is ready in
.local/upstream-drafts/2026-12-25-issue-71-comment.md for the
Chairperson to post; the smart account in the development build, for
which THE CHAIRPERSON TYPES THE BUNDLER ADDRESS (the secrets rules list
no way for an agent to copy it into the app; "After the answers" in
docs/phases/phase-32.md).

PHASE 33 IS OPEN since 2026-12-25 (the Chairperson: "phase 33
approved, okay to start the other two outstanding tasks mentioned in
phase-33.md under "Two other subjects the phase could have instead"").
Its plan, the CTO's reading of the approval and every entry are in
docs/phases/phase-33.md. In short: parts 1 and 2 (what phase 32 leaves
unseen; what can add an agent's payments up on the chain today, by
reading and simulation only, ending in docs/AGENT_MANDATE.md with a go
or no-go) have the go; part 3 (a prototype outside the app) starts
only if that document recommends a go and the Chairperson agrees; part
4 is the Chairperson's decisions; parts 5 (the backlog carried from
phases 28 to 31) and 6 (agent payments in a development build, a
release build, the iOS Simulator, with TalkBack and in Spanish) were
planned by the CTO after the approval. PUT TO THE CHAIRPERSON, NOT
ANSWERED: whether a forwarding program on the development Mac may
stand in for the bundler address in throwaway wallets (phase-33.md,
"One question"); items 14, 22 and 24 wait on it; the three decisions
of docs/AGENT_MANDATE.md, section 12. ANSWERED on 2026-12-26 ("Doge
approved to push phase 33 commits if all pre-push checks are green"):
this phase's verified commits may be pushed, each time after the
pre-push checks, as phase 32's may (phase-33.md, "The Chairperson's
answer on pushing"); the 35 commits from fe14882 to 3cf51e4 were
pushed on 2026-12-26, then the three up to 248895e and the three
up to 651b923, and CI passed each time. Phase 32 was not closed by the
approval and stays
open until the Chairperson says so. PHASE 34 IS A PLAN ONLY, NOT
APPROVED AND NOT OPEN (docs/phases/phase-34.md, written on 2026-12-26
after the Chairperson's "if we are nearing the end of phase 33 let's
prepare phase 34"; it ends with three questions).
Done so far (full entries in docs/phases/phase-33.md):

- p33-4 (no code): TWO DEPLOYED FAMILIES OF CONTRACTS ADD AN AGENT'S
  PAYMENTS UP ON A KERNEL v3.3 ACCOUNT, in read-only simulation on
  Sepolia (Rhinestone's Smart Sessions as a validator; MetaMask's
  DelegationManager as an executor); no new contract. Not established:
  an audit of the code as deployed, a real bundler, either protocol.
- p33-13 (fe14882): "Pay the network fee in USDC" no longer fails at a
  gas price near zero: the maximum shown and approved is at least one
  base unit of the token. Engine 1,566, app 13,910 across 74, repo
  2,276 across 15. NOT RUN against the real paymaster service or on a
  device.
- p33-5 (no code): the threat analysis of the three shapes. A
  SIGNATURE OVER A DELEGATION OR A SESSION, MADE FOR A dApp TODAY,
  WOULD BECOME A POWER OVER THE ACCOUNT IF THAT MODULE WERE EVER
  INSTALLED ON IT (simulated); the app signs both kinds today on a
  smart-account connection. Neither module is installed anywhere.
- p33-6 (docs/AGENT_MANDATE.md): THE CTO RECOMMENDS a prototype
  outside the app with MetaMask's DelegationManager on a throwaway
  account, no feature in the app now, and a refusal of the two kinds
  of typed data whatever is decided. PART 3 WAITS FOR THE
  CHAIRPERSON'S ANSWER (its section 12).
- p33-12 (no code): the signed limits of real operations decoded:
  IN THE RECORDED CASE THE SIGNED MAXIMUM (17,126,910 wei) IS BELOW
  THE FEE SHOWN (17,298,198 wei) and the margin was not signed; two
  cases could be tied to a screen figure, ten had none on record.
  Paymaster and session-key operations are outside that guard.
- p33-1a (no code): ON THE EMULATOR, the app as of fe14882 (Metro now
  from wt-app38): the USDC-fee Review of p33-13 SEEN ("up to 0.000001
  USDC"), BUT THE BUNDLER REFUSED THE SEND TWICE (it wants about 0.2
  to 0.3 gwei where the quote had 54 wei); the notice of p32-7g SEEN
  with a real payment (0x85f14c83…c4e6, block 12412835); the waiting
  line of p32-7i NOT SEEN (WalletConnect's own queue prevents it).
- p33-13b (124dd15): after a bundler's refusal that states a minimum
  fee, the next USDC-fee quote is priced over it (kept two minutes, in
  memory, for that chain, bundler and paymaster only; never above
  1,000 gwei; self-paid quotes untouched). App 13,947 across 74.
  Seen on the emulator in p33-1b.
- p33-1b (no code): ON THE EMULATOR, the app as of 124dd15: THE
  QUOTE AFTER A FEE REFUSAL WAS PRICED AT TWICE THE STATED MINIMUM
  (p33-13b seen), BUT NOTHING WAS SENT: three approvals, refused for
  the max fee, then the priority fee, then "preVerificationGas is not
  enough, required: 96090, got: 83268".
- p33-13c-probe (8d51bbb): a read-only probe
  (scripts/testnet/token-gas-pvg-probe.mjs) run once: BEHIND THE ONE
  BUNDLER ADDRESS THE PRICES AND THE ESTIMATE COME FROM ONE BUNDLER
  AND THE SUBMISSION IS JUDGED BY ANOTHER (Pimlico's; its own estimate,
  107,845, would have met its requirement). The routing rule is not
  documented; observed only.
- p33-13c (8f8418c): FOR THE USDC-FEE ROUTE ON A ZeroDev BUNDLER
  ADDRESS, THE QUOTE'S FEE FLOOR AND GAS ESTIMATES ARE ASKED OF THE
  SAME ADDRESS WITH provider=PIMLICO (derived in one place, kept as a
  transport only); stubs, submission and lookups stay put; every other
  address and operation as before. App 14,056 across 74. Seen on the
  emulator in p33-1c.
- p33-21a (162ce9d): THE EIP-7702 SET-CODE AND GUARDIAN approveWithSig
  TRANSACTIONS FOLLOW THE BROADCAST RULES OF p31-10 (unknown outcome,
  "not sent" only without evidence, no second hand-over), without a
  pending record or a spending count; one new string. App 14,008
  across 74. Stand-in nodes only; NOT SEEN ON A DEVICE.
- p33-3 (9c36c17): docs/DEMO.md step 57, docs/PERSONAL_AGENT_DEMO.md,
  docs/THREAT_MODEL.md (T-12, T-13, T-15, T-60) and feature row 100
  brought up to date with phase 32; no status or rating changed. The
  leadership page is still not updated; the findings register of the
  threat model stops at phase 27.
- p33-21b (8c51774): IN THE DEMONSTRATION, AN ERROR ANSWER TO THE
  SETTLEMENT BROADCAST IS AN UNKNOWN OUTCOME, whatever the node says
  when asked by hash ("not known" three times was "rejected"); the
  order stays open until the authorisation's window has closed. Repo
  suites 2,291 across 15. Stand-in nodes only.
- p33-15a (no code): a reading of the lane guard and of null
  receipts (.local/p33/p33-15a-reading.md). Every owner path is
  guarded; the session-key operations are not. FOUND, NOT RUN: "Send
  again" of a lane-0 operation with the passkey signer goes out on
  another lane and BOTH CAN BE INCLUDED (repair: p33-15b).
- p33-15c (85c8563): A NULL RECEIPT IS FOLLOWED BY THE TRANSACTION
  LOOKUP in the inheritance scan's install block and in the direct
  session revocation, where the permission's state read back decides,
  never the lookup alone. The handle's step was left (its resolver
  getter is unverified). App 14,133 across 74. Stand-ins only.
- p33-15b (567b77b): A "SEND AGAIN" IS SIGNED FOR THE EARLIER
  OPERATION'S OWN NONCE KEY AND NONCE ON EVERY ROUTE, OR REFUSED (the
  screen, the quote, before the prompt, at signing); no new string.
  The passkey double payment was reproduced on the old sources first.
  App 14,229 across 74. Stand-ins only; NOT SEEN ON A DEVICE.
- p33-25a (no code): ON THE EMULATOR WITH TALKBACK: Sign CAN be
  enabled by moving item to item, and Reject always works; BUT a
  request sheet opens without a word, focus stays on the screen behind
  it and is thrown back there while reading; the button's state and
  the warnings are not announced. Two signatures, no payment.
- p33-22a (no code): STOPPED: the development build and its throwaway
  wallet are gone from the emulator (see "Device state"); nothing was
  signed or spent. The Scout connection still will not disconnect,
  and the app says nothing about it. p33-22b follows.
- p33-22b (no code): IN THE DEVELOPMENT BUILD A REGULAR ACCOUNT PAID
  BY PATH 2 AND THE COMPANY SETTLED IT (0xcc686871…c435, block
  12414572, 0.25 test USDC), BUT THE SHOP REFUSED THE PAID ORDER: it
  reads the token's state at the latest block and the node answered
  one block behind (repair: p33-22c). One signature. Slips: phase-33.md.
- p33-25b (bef115d): FOR A SCREEN READER a request sheet says "New
  request", takes the focus, hides the screen behind it, speaks the
  held-back button's reason and its release, says "Warning:" before
  warnings and reads a row as one stop, the value whole. The scroll
  rule is unchanged. App 14,295 across 75. Seen with TalkBack in
  p33-25c.
- p33-22c (28a4856): THE DEMONSTRATION'S SHOP READS THE TOKEN'S STATE
  AS OF THE BLOCK THAT INCLUDED THE SETTLEMENT; a read it cannot make
  within about 30 seconds leaves the order open, neither paid nor
  refused, and the run says "included, not confirmed". Repo suites
  2,632 across 16. Run against a real node once (p33-22d).
- p33-22d (no code): IN THE DEVELOPMENT BUILD THE SAME PATH 2 RUN
  AGAINST THE REPAIRED SHOP WAS PAID AT ONCE, the receipt handed out
  (0xf9348203…53af, block 12415156, 0.25 test USDC). The node was not
  behind, so the waiting path was not reached; the console names no
  block for the state read. One signature.
- p33-22e (76b6180): the x402-reference prototype's own shop reads the
  token's state as of the receipt's block too; a read it cannot make
  is "not established yet", never a refusal. Repo suites 2,660 across
  16. Offline only; the prototype's real mode not run.
- p33-25c (no code): ON THE EMULATOR WITH TALKBACK, the app as of
  bef115d: the sheet announces itself and keeps the focus, warnings
  say "Warning:", a row is one stop, the release of the button is
  said; BUT a released button was still spoken with the reason
  (repair: p33-25d). Two signatures, no payment.
- p33-15d (bc40ce1): THE SESSION-KEY PATHS HAVE THE LANE GUARD: a
  second operation of one permission is refused while the first
  waits, before the key is read; the cards say "refused", in existing
  words. The ten-minute rule holds there too. App 14,336 across 75
  (with p33-25d). Stand-ins only; NOT SEEN ON A DEVICE.
- p33-25d (c9bab39): a released approving button is spoken with its
  title alone (React Native on Android keeps the old description when
  a label is taken away; read in its source). SEEN WITH TALKBACK in
  p33-25e ("Sign. Button"; no signature); a second hold not reached.
- p33-21c (3c99d48): A KEYLESS PROBE HANDED TWO PUBLIC NODES A
  TRANSACTION THEY HAD ALREADY INCLUDED: both answered "nonce too low"
  and THE APP'S RULE TOOK IT AS SENT, rightly. One case only; "already
  known", time-outs and null lookups not produced. Repo suites 2,601
  across 16.
- p33-26 (a6a2303): THE PURCHASE CARD AND THE PAYMENT LINE SPEAK
  SPANISH WHEN THE APP DOES (38 entries inside the module's block;
  English word for word as before; the item still last). Unreviewed
  drafts; times and untracked amounts stay English. App 14,107 across
  74. Seen on the emulator in p33-26a.
- p33-26a (no code): ON THE EMULATOR, IN SPANISH: the purchase card,
  the matching line, the far-expiry, expired and differing-payment
  warnings, each word for word as es.ts has it, the item last. Two
  approvals signed, NO PAYMENT APPROVED, nothing spent. Found: the
  Spanish differing-payment warning does not fit the first screen.
- p33-1c (no code): ON THE EMULATOR, the app as of 8f8418c: THE
  USDC-FEE SEND WENT THROUGH AT THE FIRST APPROVAL (0x8426f80e…1eaa,
  block 12413607): "up to 0.396647 USDC" shown and approved, 0.09744
  charged, no ETH fee. The base fee was near 0.1 gwei, not near zero
  as in p33-1b. One send; the priority fee paid was twice the floor.

The limits of phase 31 hold until a new plan says otherwise: test
networks only; no hosted component; third-party code only at a pinned
commit, in an isolated folder, after its source has been read, never as
a dependency; nothing is posted anywhere by the CTO; a run with an AI
model states its model, limits and likely cost first.
