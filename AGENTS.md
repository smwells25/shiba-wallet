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

Phases 1 to 28 are closed. One bullet per phase: docs/HISTORY-INDEX.md.
Full records: docs/HISTORY.md (1 to 12), docs/HISTORY-phases-13-27.md
(13 to 27; grep it, never read it whole), docs/phases/phase-28.md (28;
grep it for the item or pass; its closing status and its plan are the
last two sections).

## Open decisions and holds (carried from the phase 26 to 28 records)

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
On hold by the Chairperson: a native Spanish reviewer, the fiat off-ramp
provider, the disclosure decision.
Both ENS names expire on 2026-12-22 and are NOT being renewed (the
Chairperson, 2026-12-18: nothing in the current plan needs them, so the
test USDC is kept). The registrar's 28-day grace period, in which the
Wallet handle screen can still renew a name at 0.613701 test USDC, ends
on 2027-01-19; docs/DEMO.md, warning 7, lists the demo steps that stop
working without the names.

Carried open from phase 28, none needing outside input unless it says so
(the full list is the closing status in docs/phases/phase-28.md; the
phase 29 plan under Current phase takes up findings 1 and 2, the iOS
findings, the copy and small defects and the Spanish leftovers):

- Pass p28-emu5 finding 1: a smart-account send was refused after the
  fingerprint had been accepted, because the bundler's fresh estimate made
  the worst-case fee 0.0007 % higher than the reviewed one and
  signedFeeGuard (app/src/wallet/aa.ts) refuses any growth. Phase 29
  item 1 takes it up.
- Finding 2: the last pre-prompt line ("…then waiting for your approval on
  this device…") stays about 15 s after the prompt was accepted.
- The gas-estimate stand-in has never been seen in use on a real send.
- Not seen on a device: the passkey and guardian-recovery pre-prompt
  paths (guardians are not set up; setting them up is not approved), the
  subscription and DCA Start lines, the cold-signing "submit" line, the
  Bridge quote's 60-second sentence, the Stargate stranded case and its
  retry, the signet pending card (unreachable on the emulator's wallet).
- iOS Simulator findings of p28-ios3: the keyboard covers the focused
  field (Import a private key, Tokens); the name field still shows the
  "Passwords" bar.
- Copy and small defects of p28-emu5: the revoke confirm reuses the
  upgrade's "installs code" sentence; old "Pending on this phone" cards
  on Arbitrum Sepolia until a refresh; the account switcher's scroll hint
  at the end of the list.
- The Spanish leftovers of p28-emu4 (the account sheet, most of the
  Tokens screen, the contacts picker, the Bridge provider cards, "Switch
  ▾"); every Spanish string is still an unreviewed draft.

Device state to know: the emulator's real wallet holds, besides Accounts
1 to 3 and the two multisigs, Account 4 (index 3,
0x0C66dA7a001fae566dfd21155A36a84770695268, no code on any network) and
the watch-only account "Dev EOA watch", both added on 2026-11-30 with the
Chairperson's approval. Simulator devices "shiba-ios3" and
"shiba-ios-p28" exist, shut down. A reboot clears the scratchpad, and
with it Metro's worktree and the kept pass evidence.

## Current phase

Phase 29, opened on 2026-12-18. The CTO proposed the plan on 2026-11-30
and the Chairperson approved it unchanged on 2026-12-18 ("phase 29
approved"). Phase 28 closed on 2026-11-30 (engine 1,453, app 12,453
across 69 suites; its last code commit is 886738f). The full record of
each phase 29 slice and pass goes in docs/phases/phase-29.md; this
section keeps the plan and at most five lines per completed entry.

The plan:

1. The fixes from pass p28-emu5. (a) Finding 1, the fee guard: the
   recommendation approved with the plan is that the review shows a
   worst-case fee carrying a small, stated margin over the bundler's
   estimate, and that signedFeeGuard stays exact against the fee shown, so
   the wallet still never signs above what was reviewed. The Chairperson
   confirmed this approach for the MVP on 2026-12-18 and asked that it be
   listed as an item to review before production: the slice adds that
   item to docs/MAINNET_READINESS.md. The size of the margin is not
   decided: it is set from measured movement of the estimate and
   reported to the Chairperson before the slice is committed. (b) Finding 2: a third busy-line stage once the device
   prompt has returned. (c) Finding 5: the revoke confirm's own sentence.
   (d) Findings 6 and 7: the old "Pending on this phone" cards and the
   account switcher's scroll hint at the end of the list.
2. A user-facing queue for parallel operations (feature row 26); the
   engine's nonce-key support exists.
3. Seed import seen on a device (feature row 2), and in the same item
   whether the signet pending card is reachable at all (the derivePublic
   call in importPrivateKey, app/src/wallet/WalletContext.tsx, passes no
   signet option; what that path does is not established).
4. iOS: the keyboard covering the focused field (Import a private key,
   Tokens) and the "Passwords" bar on the name field. The carried iOS
   busy lines still need a bundler endpoint for a throwaway wallet from
   the Chairperson.
5. One systematic Spanish sweep in place of per-pass leftovers. Every
   string stays a draft; the reviewer stays on hold.
6. The leadership refresh at the end.

Left out on purpose: ERC-4626 vaults and token-bound accounts (the
research on both said no-go for now).

Waves: 1 — in parallel worktrees, (A) item 1 (b) to (d), (B) item 4,
(C) the design of item 2 (no code), (D) the measurement and design for
item 1 (a) (no code); 2 — item 1 (a) and item 2 built, item 5, then one
device pass for items 3 and 4 (the iOS Simulator with a throwaway
wallet) and one emulator pass for the item 1 fixes; 6 last. Subagents
on Opus; the CTO rebases the string-table tails.

Device state on 2026-12-18: the Mac was rebooted about five days before,
so the emulator and Metro are not running and the scratchpad worktree
wt-app is gone (its stale entry was pruned).

Completed entries (full records in docs/phases/phase-29.md):

- p29-A, item 1 (b) to (d), commit 472ffb5: an "Approved" stage after the
  device prompt at 18 smart-account sites, the revoke confirm's own
  sentence, pending cards settled when a screen reads the receipt, the
  switcher hint fixed. App 12,493 across 69 suites, engine 1,453.
  Unverified: all of it on a device.
- p29-C, the design of item 2 (no code): four root lanes (nonce keys 0 to
  3) for self-paid sends from the Send screen, reservations, a "lane
  busy" refusal elsewhere. It found a defect of today: a second send
  while one waits reuses the nonce. The Chairperson approved the
  first version on 2026-12-18 (below).
- p29-E, commit 8dc7212: scripts/testnet/parallel-lanes-smoke.mjs and its
  live runs of 2026-12-18. ZeroDev's bundler on Ethereum Sepolia held
  three operations of one account at once on keys 0 to 2 and refused a
  same-nonce operation with a raw AA25 text; root key 1 works on all
  four test networks. Unverified: four at once, same-nonce replacement,
  two waiting at once on a layer 2.
- p29-D and p29-F, item 1 (a), commit 66587b6: a one percent margin in
  the displayed worst-case fee (never in the signed operation, so never
  charged), signedFeeGuard still exact, and the comparison made before
  the device prompt too. 2,184 read-only estimates on four test networks
  did not move at all. Engine 1,459. The Chairperson approved one percent
  for the MVP; docs/MAINNET_READINESS.md lists its review before
  production. Unverified: on a device; any main network.
- p29-B, items 3 and 4, commit 5440fd3, in the iOS Simulator with a
  throwaway wallet: a phrase import gave back all five addresses of the
  created wallet (feature row 2 seen on a device); the keyboard no longer
  covers seven forms; the "Passwords" bar is gone; the signet card shows
  only for a public cache written before d3a79be. App 12,545 across 69
  suites. Unverified: a real iPhone, Android, sixteen other forms.

- p29-G, item 2, the guard, commit c511897: a pending record stores its
  nonce, and an earlier operation of this phone that still holds its place
  stops the next one before the device prompt and before anything is
  signed (app/src/wallet/lanes.ts). App 12,682 across 70 suites, engine
  1,459. Unverified: on a device; the session-key paths are not guarded.

- p29-I, the two small fixes found by p29-B, commit 9423bc3: one shared
  rule for a typed recovery phrase accepts the iOS double-space full stop
  (app/src/wallet/phrase-input.ts; the BIP-39 check is unchanged), and
  importPrivateKey derives the signet address. App 12,737 across 70
  suites. Unverified: on a device. Open: the backup quiz has the same
  full-stop defect for single words.

- p29-H, item 2, parallel sends, commit 4fa2713: a self-paid send from
  the Send screen can go out on root lanes 0 to 3 beside waiting ones
  (cap of four, reservations in the balance check and Max, the deposit
  counted as zero beside a waiting operation). Engine 1,469, app 12,843
  across 70 suites. Unverified: on a device, live, EIP-7702 above lane 0.

- p29-J, follow-ups, commit 3454db0: the Send Review says when a send
  takes a dropped operation's place (and refuses if that place has moved),
  set-aside amounts in the asset's units, the backup check and the
  passphrase rule accept the iOS full stop. App 12,892 across 70 suites.
  Unverified: on a device. Open: every OTHER smart-account path still
  takes a dropped lane-0 operation's place without saying so.

- p29-K, item 5, the Spanish sweep, first part, commit cb07b47: 354 more
  strings through the tables (the carried leftovers, the first-run and
  every-day screens) and a standing scan (check-i18n-coverage.mjs) with
  one allow-list. App 12,925 across 71 suites. Not done: 1,043 literals
  in the recovery, guardian, cold-signing and WalletConnect screens.

- p29-L, item 5, second part, commit 2598fe4: those 1,043 literals
  migrated or classed (721 more ids, 3,522 in all; the allow-list holds
  122 entries, none "not migrated"). App 12,940 across 71 suites. Open:
  sentences built in wallet modules, security warnings among them, are
  still English (slice p29-M). Unverified: on a device; all Spanish.

- p29-M, item 5, third part, commit 3782ddc: the screen-only warnings and
  status lines built in wallet modules (guardian and heir exposure,
  takeover, Approvals notes, proof refusals, price-alert lines; 63 ids,
  3,585 in all). App 12,976 across 71 suites. Open: a short list of
  module sentences and the 55 pinned literals are still English.

- p29-emu1, the money paths on the emulator, 2026-12-19, 12 live Sepolia
  operations, no code: seen, the margin and ten sends not refused, the
  "Approved" stage, the first app send on lane 1, the revoke sentence, no
  stale cards, the switcher hint. Not seen: two operations waiting at
  once. Found: the USDC-fee Review fails when the charge rounds to 0.

- p29-emu2, the forms and a Spanish walk on the emulator, 2026-12-19, no
  code, one live send: the Android keyboard covers the focused field in
  11 of 19 forms (behind the TESTNET banner); the Spanish margin and
  "Aprobado" lines seen; 22 groups of English the scan cannot see (header
  titles, module sentences, constant maps). Slices p29-N and p29-O follow.

- p29-O, the Android keyboard, commit 15500d2: the app's own ScrollView
  (app/src/components/ScrollView.tsx) brings the focused field back into
  view on Android; the cause was a two-step resize, not the banner. Seen
  in Expo Go in 16 forms. App 12,990 across 71 suites. Unverified: a
  development or release build, where the window may not resize at all.

- p29-N, item 5, fourth part, commit 9dbc218: the warnings and every-day
  texts pass p29-emu2 found in English (risk and Approvals notes, Review
  lines, Inheritance, 26 header titles, session cards; 166 ids, 3,751 in
  all). App 13,022 across 71 suites. The secret scan refused the first
  commit on harmless fixture lines again. Rest: slice p29-P.

- p29-P, item 5, fifth part, commit 421352f: Portfolio, the recurring
  forms, Staking, the Bridge trust statements, Apps and smaller texts (90
  ids, 3,841 in all). App 13,052 across 71 suites. Still English, for
  size: the " (watch-only)" suffix and multisig shape labels, the Activity
  row sentences, network-failure titles, two engine-built Bridge texts.

- p29-emu3, the Spanish re-check and the keyboard fix on the emulator,
  2026-12-19, no code, one live send: 18 of the 22 groups now Spanish,
  the other four as left; the field visible in 12 of 12 keyboard
  measurements; both pre-prompt lines seen in Spanish. Six small
  leftovers (Contacts, an English age, two spoken labels): slice p29-Q.

- p29-Q, item 5, the six leftovers of p29-emu3, commit 93fa7f8: the
  Contacts header and fields, a localized age on Risk overview, two
  spoken labels, five Spanish entries that named a Settings section in
  English (6 ids, 3,847 in all). App 13,086 across 71 suites. Unverified:
  on a device.

Decided by the Chairperson on 2026-12-18 for item 2: the "earlier
operation still waiting" guard first and on its own; parallel sends on
the Send screen only; a cap of four waiting operations per account; no
on-phone queue and no paid cancel in the first version.

Still to do in this phase: the shareable page of item 6 and the closing
status (the documents of item 6 were refreshed on 2026-12-19).
Open for the CTO's proposal to the Chairperson: a notice on every
smart-account confirm, not only Send, when the operation takes a dropped
one's place.

Phase 30 preparation (asked for by the Chairperson on 2026-12-18): an
evaluation of the Personal Agent Protocol ("Poppy", Sierra and Meta,
version 1.0 of 2026-11-14) with the wallet.
docs/PERSONAL_AGENT_PROTOCOL.md holds what was read, five possible
shapes, the plan of phase 30 (its section 9, approved by the Chairperson
on 2026-12-18) and the Chairperson's five decisions of
2026-12-18: the wallet is evaluated as the user's signer of approvals,
as the means of payment for an approved operation and with a session key
as a mandate (shapes A, B and C; the others are described only); no
hosted component, local mocks only; third-party code may be run for the
prototype at a pinned commit, in an isolated folder, after its source
has been read, never as a dependency; nobody posts to the protocol's
GitHub repository during the evaluation; the plan's first item (reading
at source) runs beside phase 29 and was done on 2026-12-18 (its summary
item 7: a smart account as payer fits x402 worse than assumed, a signed
approval has a place but no format, an on-chain mandate is matched
nowhere upstream); the prototype waits until phase 29 closes. Phase 30
opens when phase 29 closes; its remaining steps are a threat analysis of
the three shapes, the prototype against a local mock company on test
networks, the go or no-go document, and a report to the Chairperson
before anything leaves the project.
