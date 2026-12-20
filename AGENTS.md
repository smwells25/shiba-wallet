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

Phases 1 to 30 are closed. One bullet per phase: docs/HISTORY-INDEX.md.
Full records: docs/HISTORY.md (1 to 12), docs/HISTORY-phases-13-27.md
(13 to 27; grep it, never read it whole), docs/phases/phase-28.md,
docs/phases/phase-29.md and docs/phases/phase-30.md (grep them for the
item or pass; in each the closing status and the plan are the last two
sections).

## Open decisions and holds (carried from the phase 26 to 30 records)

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
answers to R1 to R5"). One thing stays open from them. Whether anything
is posted upstream: the Chairperson asked twice what the risk is (the
second time on 2026-12-19: "if risk is low then we can enable"); the
CTO answered that it is low for the one remark for x402 and not low for
a proposal to the Personal Agent Protocol, and does not read that as
permission. NOTHING IS POSTED: the CTO drafted the exact text of both
posts on 2026-12-19 (kept outside the repository, in .local/), and a
post is made only after the Chairperson has read that text and said so
in plain words.
The API key for the agent's model brain was provided by the Chairperson
on 2026-12-19, in a file of its own in .dev-wallet/ (not in
.dev-wallet/env); it is handed only to the one command that makes a
model run, never printed, and every run with a model costs the
Chairperson money, so its model, limits and likely cost are stated
first. The CTO told the Chairperson that the file can be read by other
accounts on this Mac and did not change it. Also in .dev-wallet/ since
2026-12-19: the mock company's throwaway key (one line, owner-only),
which the CTO made and funded with 0.005 test ETH under the answer to
R5; whether R5 was meant that widely is put to the Chairperson.
On hold by the Chairperson: a native Spanish reviewer, the fiat off-ramp
provider, the disclosure decision.
Put to the Chairperson on 2026-12-19 with slices p31-2 and p31-2b,
choices the CTO made that are open to change: a dApp's grant ends at
most 30 days ahead; a 32-byte personal_sign and Kernel typed data are
refused, not warned about, on a regular-account connection (this may
break a dApp that signs bare hashes).
Both ENS names expire on 2026-12-22 and are NOT being renewed (the
Chairperson, 2026-12-18: nothing in the current plan needs them, so the
test USDC is kept). The registrar's 28-day grace period, in which the
Wallet handle screen can still renew a name at 0.613701 test USDC, ends
on 2027-01-19; docs/DEMO.md, warning 7, lists the demo steps that stop
working without the names.

Carried open from phase 29, none needing outside input unless it says so
(the full list is the closing status in docs/phases/phase-29.md; phase
30 was an evaluation and took none of these up, and phase 31's plan
takes none up either):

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
devices "shiba-ios3" and "shiba-ios-p28" exist, shut down. After the
final rehearsal (p31-9f, 2026-12-19) the emulator, its caffeinate
and Metro (from the scratchpad worktree wt-app at b3e4a28) were left
running, the app in English on Home, Account 1, Ethereum Sepolia, with
no WalletConnect connection and the "Personal-agent demonstration"
switch on until the app next starts. The four runs with Scout paid 1.75
test USDC in all from Account 1's smart account to the dev EOA. The
mock company's account 0x3C62e97A58Ffd2937eC9f5f17C05022C99907dDb holds
a little under 0.005 test ETH and has sent three transactions. A reboot
clears the
scratchpad, and with it Metro's worktree and the kept pass evidence.

## Current phase

Phase 31, opened on 2026-12-19 when phase 30 closed (engine 1,469, app
13,086 across 71 suites then; phase 30 changed no code under app/ or
packages/). It comes from the Chairperson's answers of 2026-12-19 to
docs/PERSONAL_AGENT_DECISION.md, quoted word for word at the head of
docs/phases/phase-31.md with the CTO's reading of each. The plan there
was PROPOSED BY THE CTO on 2026-12-19. Part 1 follows the Chairperson's
answer "schedule all that you think should be scheduled for now" and may
start. The Chairperson answered readings R1 to R5 on 2026-12-19, so
Part 2 may be built once its design is written. The full
record of each step goes in docs/phases/phase-31.md; this section keeps
the plan and at most five lines per completed entry.

Limits for every step: test networks only; no hosted component (the mock
company and the agent run on the development Mac; the agent's model
brain calls Anthropic's API only in a run the Chairperson has provided a
key for); third-party code only
at a pinned commit, in an isolated folder, after its source has been
read, never as a dependency; nothing is posted to the Personal Agent
Protocol's repository, to x402's or anywhere else.

Part 1, the fixes the phase 30 evaluation found:

1. A summary and a warning for an ERC-3009 transfer authorisation in the
   typed-data review (today a generic card with no warning).
2. What a dApp may ask of the smart account (slice p31-2): minimum
   terms for every ERC-7715 grant (a required fee budget, a longest
   expiry, a refusal or warning for a transfer grant with no rule on the
   recipient or the amount), and a refusal of a dApp's call to the
   account itself (the open point of p31-4).
3. A revoke that cannot be held back by another pending operation. The
   design is in docs/phases/phase-31.md ("p31-3, the design" and
   "p31-3b, the design completed"): 3a, a
   revocation may take a free root lane (done); 3b, the owner's direct
   transaction as the way out (done).
4. The documents that disagree with the code, with the decision on
   requirement 1 written in (docs/PERSONAL_AGENT_THREATS.md, section 10).

Delayed, with reasons in docs/phases/phase-31.md: a policy contract that
adds amounts up (needs its own audit); shape C in the app (a no-go); a
real passkey on a device (needs a development build and a domain); any
proposal upstream.

Part 2, the demonstration: on the emulator the personal agent "Scout"
buys from the mock company "Shiba Supply Co." (its shop: "Bark &
Mortar"), the user approves the exact terms in the wallet, and the
purchase completes under either of two protocols (the Personal Agent
Protocol with a signed approval and a smart-account payment; x402). The
hand-over goes through WalletConnect; each protocol is one module behind
one seam in the engine. The agent has a body (a program with a short
list of tools) and two brains behind one interface: a scripted one, and
one driven by an AI model. The demonstration is a module that can be
removed: its own folders, one registration point, one switch.

5. The design: docs/PERSONAL_AGENT_DEMO.md.
6. The mock company and the agent (body, scripted brain, model brain),
   run locally.
7. Path 1 in the app: the approval card and the payment (done, and
   seen once on the emulator).
8. Path 2 in the app: x402 (done: settled once on Ethereum Sepolia).
9. The rehearsal on the emulator, the removal trial in a throwaway
   worktree, the walkthrough in docs/DEMO.md and the leadership refresh
   (feature 100). Done.

All nine steps are done (2026-12-19). THE PHASE IS NOT CLOSED: closing
it is put to the Chairperson with these points, none answered yet:
feature 100's new status "Proven live" (partial, a demonstration) in
docs/FEATURE_UNIVERSE.md, which is the CTO's reading; whether the app's
own broadcast code (app/src/wallet/broadcast-outcome.ts) should, like
the demonstration's submitter now does, ask the node for the
transaction before taking an error answer as "not sent"; the upstream
posts (both drafts were written on 2026-12-19 and shown to the
Chairperson; they are kept outside the repository; nothing is posted);
and whether making and
funding the mock company's throwaway key was within the answer to R5.

Completed entries (full records in docs/phases/phase-31.md):

- p31-1 (item 1, fbd1b26): the typed-data review recognises the three
  ERC-3009 messages (exact schema only) and shows token, payer,
  recipient, exact amount, window and nonce, with a warning that the
  signature moves tokens. Engine 1,469; app 13,175 across 71 suites.
  NOT SEEN ON A DEVICE (planned with the agent's body, step 6).
- p31-4 (item 4, 2cf1eae): ARCHITECTURE invariant 1, sections 3.4 and
  5.3 and D6, THREAT_MODEL (T-35, new T-98), SESSION_KEYS and feature
  row 69 brought into line. Counts unchanged. Its open point (a
  dApp's call to the smart account itself) was settled by p31-2.
- p31-2 (item 2, 5faf80d): a dApp's call to the connected account or
  to its validator and permission modules is refused before the sheet
  (nothing refused it before); an ERC-7715 grant needs a fee budget, at
  most 30 days and a rule on each token call; the review says what a
  grant does not limit. Engine 1,536; app 13,224. NOT SEEN ON A DEVICE.
- p31-2b (item 2, 72a5209): refused now: a session grant that may call
  the account's own modules; on a regular-account connection, a 32-byte
  personal_sign and typed data under the domain "Kernel"; a 32-byte
  challenge on Prove ownership (new row T-99). Engine 1,545; app 13,291.
  OFFLINE EVIDENCE ONLY, on the repository's reading of Kernel.
- p31-3a (item 3, 6690da7): a revocation may use root lanes 1 to 3
  like a send, but never overtakes the set-up or an earlier revocation
  of the same permission. App 13,344. STAND-INS ONLY; never seen
  waiting on a network.
- p31-3b (item 3, 828a5dd): when the bundler is the obstacle, a
  session's card offers revoking with an ordinary transaction from the
  regular account; never while the same permission's set-up may still
  be included. App 13,424 across 72 suites. STAND-INS ONLY, on the
  repository's reading of Kernel and one phase 30 live record.
- p31-5 (step 5): the design, docs/PERSONAL_AGENT_DEMO.md. No new
  WalletConnect method; Path 2 is x402's default (ERC-3009), whose
  settlement from a smart account is simulated only, so step 8 starts
  with a live trial. Step 6 is cut into slices 6a to 6d. Nothing in the
  design has run.
- p31-6a (step 6a, 5709793): the engine's agent-payment seam
  (packages/chains-evm/src/agent-payments/) with the Personal Agent
  Protocol and x402 modules; four corrections by the CTO from the
  protocols' own sources. Engine 1,528; app 13,175. Offline only: NO
  NETWORK, NO DEVICE; the Path 2 settlement is still unproven live.
- p31-6b (step 6b, 7b2c1d1): demo/agent-purchase/: the shop, Scout's
  body with six tools and the scripted brain, stand-ins for wallet,
  chain and settlement; a new runner group "repo" (153 checks, 3
  suites) with the static removal check. STAND-INS ONLY: no network,
  not the real wallet.
- p31-6d (step 6d, 37b3669): the model brain (Messages API, the six
  tools, hard limits on requests and tokens), a listed-steps brain, and
  @anthropic-ai/sdk 1.23.0 pinned in the demonstration's own package
  file. Repo suites 247 across 4. NO REQUEST TO THE API WAS MADE; a real
  run waits for the Chairperson's key.
- p31-6c, the code (step 6c, 4c01235): Scout's WalletConnect client,
  using the app's installed copy of the library (nothing installed);
  a run with the real wallet stops Path 2 before settlement. Repo suites
  370 across 5. The first pairing is the next entry.
- p31-6c, the first pairing (no code): Scout paired with the emulator's
  real wallet as the smart account; Path 1 completed on Sepolia (0.25
  test USDC, transaction 0x2236c41d…d721, re-read on a second node); the
  ERC-3009 card was seen; Path 2's trial run passed against the real
  token. NO SETTLEMENT WAS SUBMITTED; the model brain was not used.
- p31-qa (step 6d continued, 2340fa2): a refusal by Scout's body carries
  the program's own next_step; the model's instructions were rewritten
  after three rehearsals without a key. With the Chairperson's key,
  claude-opus-5-5 made four runs on stand-ins: two purchases completed,
  two rightly not started (about 0.38 dollars). FOUR SIMPLE RUNS ONLY.
- p31-7 (step 7, 0cc0749): three extension points that stay (typed-data
  summarisers, batch annotators, connection observers) and the removable
  module app/src/demo/agent-purchase/ behind a Developer switch: the
  purchase card and the line tying a payment to it. App 13,582 across 74
  suites. Seen on the emulator (p31-8b); its warning forms NOT SEEN.
- p31-8a (step 8a, ab286b5): the company's settlement submitter (one
  EIP-1559 transaction, a fee cap, a strict key file, never sent twice)
  and the engine's decodeX402SettlementCall and
  verifyX402SettlementReceipt; the shop believes only the chain. Engine
  1,550; repo suites 615 across 6. Failure cases on a STAND-IN NODE ONLY.
- p31-8b (steps 7 and 8, no code): with the emulator's real wallet both
  paths completed on Sepolia; Path 2 SETTLED LIVE for the first time
  (0xd79b95e9…c803, block 12373291; Path 1 0xec0dcf16…22d5), re-read on
  a second node. (Its finding about the test-network banner was wrong;
  corrected in p31-9c.) ONE RUN, Expo Go, scripted brain.
- p31-9c and p31-9f (step 9, no code): Claude Opus 5.5 as Scout's brain
  drove the emulator's real wallet through both paths, twice, the
  second time on the final code (Path 1 0x0df362bf…548f, Path 2
  0x9a739524…15c2, re-read on a second node; 14 requests, about 0.30
  dollars a run). TWO RUNS, Expo Go, fixed task sentences.
- p31-9a (step 9, b2e6d00): a WalletConnect request sheet closes an open
  keyboard when it appears, so its first tap acts (the real cause of the
  tap that "did nothing"); the demonstration's readiness sentence
  brought into line. App counts unchanged. Seen in Expo Go on the
  emulator; NOT on iOS, a build or a phone.
- p31-9b (step 9, b3e4a28): for trials of the model brain, --task (free
  words) and --shop-mischief (stand-ins only); usage lines in the
  real-wallet run; the submitter asks the node by hash before believing
  an error answer. What a model is sent is unchanged. Repo suites 754
  across 6. A node's "not known" three times is still taken as rejected.
- p31-9d (step 9, no code): eleven trials of the model on stand-ins
  (four planted-instruction shops, six free-word tasks, one both): it
  bought exactly what was asked or nothing, every time; 52 requests,
  about 1.14 dollars. AN ILLUSTRATION, NOT A MEASUREMENT; no skilful
  hostile text was tried.
- p31-9e (step 9, no code): the demonstration removed for real in a
  throwaway worktree (53 files, marked blocks in 10): the engine builds
  and the full runner is green without it (engine 1,491, app 13,496
  across 73). The documents that name it were not edited in the trial.
- p31-9g (step 9, documents): docs/DEMO.md step 57; feature 100 to
  "Proven live" (partial, a demonstration) and row 78 in
  docs/FEATURE_UNIVERSE.md, 67 proven live; the leadership page updated
  after the commit.
