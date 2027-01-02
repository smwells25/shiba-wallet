# Phase 36: the second iteration of the cleanup of the technical debt

This file is the record of phase 36. PHASE 36 IS OPEN since 2026-12-28
("The opening", after the plan, says under which of the Chairperson's
messages and with what limits; the entries follow it).

Two messages of the Chairperson stand behind it. The one that opened
phase 35, on 2026-12-26, ended, word for word: "please open and begin
phase 35. when complete begin preparing phase 36 as new iteration to
follow 35 or whether new functionality can be added. if new iteration
then you're approved to begin phase 36 too!" And on 2026-12-27, while
phase 35 was open, word for word: "does it look like we'll need another
iteration of addressing tech debt? if so let's begin preparing for when
phase 35 is completed and pushed".

## Is another iteration needed?

Yes, as the CTO answered the Chairperson on 2026-12-27, for three
reasons, each from a record.

1. The plan of phase 35 already cut the cleanup in two. Its architect
   gave phase 35 twenty slices and named a list for "a further iteration
   of the cleanup": the large flows that are still one file each, the
   engine's sentences, one reader for the stored records and others.
   None of that list was started in phase 35.
2. Phase 35 was larger than its plan assumed, so parts of its own scope
   did not fit. Slice 10, the sentences kept twice, was planned for 159
   constants; there were 358, and 287 remain by the count of section 2
   below. Its stage 4, the reviewers' small proposals, was not started
   but for what two slices and one repair made in passing. Slice 11, the
   device prompts' words, waits for a reading of a rule (Q-45). Part of
   slice 13 waits for the reviewers of the look (C-90).
3. The slices themselves left things behind, each recorded in a row of
   docs/OPEN_ITEMS.md: of the thirty-eight rows dated to phase 35,
   thirty were open when it closed (counted in the register at 96e8419).
   Some are limits of new checks, some are things no device has shown,
   and some are real leftovers, such as the suites not on the shared
   harness (C-65) and the two packages that carry sensitive data and are
   loaded by more files than a wrapper (C-77).

What phase 35 did achieve is in its closing status
(docs/phases/phase-35.md), so that the size of what is left is not
misread.

## The plan, as the architect wrote it

The sections numbered 1 to 9 below are the plan that an architect on
Opus wrote on 2026-12-27, reading only, on main at 7040fd0, from the
CTO's draft, the record and register of phase 35, the plan of phase 35's
architect, the census, the four reviews and the code. They are given
word for word but for the title and the first paragraph, which named
files kept outside the repository, and with their headings set one level
lower. Where the plan says "the draft" it means the CTO's draft of this
plan, which was never part of the repository; where it names a script in
a scratchpad, that script was the architect's own and is not kept. Every
hour figure is the architect's estimate by judgement; none is a
measurement. One private finding is referred to only as "the finding of
H-04"; nothing in the plan concerns it.

### 1. The first page, for the Chairperson

**What phase 36 does.** It finishes the cleanup phase 35 began. Three
kinds of work remain: 287 sentences the wallet's modules still keep in
English beside the string table, six payment screens whose steps are
still written inside their layout (Swap's pattern from phase 35 shows
the way), and the reviewers' small improvements, two of them made.

**The order.** Four stages, in this order; a slice that shares no
file with an earlier stage may run beside it, as its entry says.
1. The checks (three slices): the tool that runs a screen's steps under
   Node made general; two blind spots of the reach checks; the
   engine's tests type-checked.
2. The words (four slices): the rest of the duplicated sentences, then
   the device prompts in the user's language.
3. The structure (fourteen slices): the six payment flows apart from
   their layout, the connected-app sheet, the wallet provider, one
   reader for the stored records, the engine's read helpers, the typed
   errors of Bitcoin and Solana, the last suites onto the harness, the
   clipboard behind one wrapper.
4. The reviewers' small proposals (four slices): access, words, flows,
   look.

**The size.** Twenty-five slices, estimated at 304 to 440 builder
hours. Phase 35's record holds no measured hours, so these figures are
relative sizes, not a calendar. Phase 35's estimate was about 310
hours for its twenty slices and stage 4; its 68 commits whose subject
begins "Phase 35" span about 21 calendar hours with several agents.

**What a user sees change.** Stages 1 and 3: nothing, shown by the
runner before and after and by planted mutations. Stage 2: a Spanish
user sees the system prompt that authorises a payment in Spanish (an
unreviewed draft), where it is English today. Stage 4: about thirty
small changes: labels a screen reader speaks, larger touch targets,
clearer headers, consistent button words, placeholders, two tones of
warning.

**What needs deciding by the Chairperson.**
- Whether the 13 prompt sentences in the key vault's file may be routed
  through the string table (slice 11b). Section 4 gives a reading.
- One stage-4 item reads as very significant by the CTO's working
  meaning: a warning that asks for a deliberate confirmation before a
  send to a known burn address (FLOW-15) changes a flow that moves
  funds. It should be asked first.
- The decisions of Q-02 still open (3 to 7, 9, the later half of 2, the
  five status words) do not block the cleanup, but each one taken
  before stage 4 saves rework (section 4).
- Whether the mandate feature runs beside the cleanup (section 6).

**What needs no decision.** Stages 1 and 3, stage 2 outside the
vault's file, and stage 4 but FLOW-15 (the rules of phase 35 and the
standing answer of 2026-12-26 on reviewers' proposals).

**Where to end it.** At the cut line of section 5, after stage 4,
with what waits for a decision left in the register. A third iteration
should not be needed if the Q-02 decisions are taken during phase 36:
the screens they rebuild are then rebuilt once, not cleaned first.

### 2. The recount on 7040fd0

Every count below was made in this session on 7040fd0. A command
starting with `grep` was run as `/usr/bin/grep -E` from the repository
root. Where the draft (dated to 7985905) gave a different figure, the
last column says so.

#### 2.1 The register

| Count | Value | Command or source | Draft |
|---|---|---|---|
| Rows of docs/OPEN_ITEMS.md whose Since is 35 | 36 | a Node script splitting each table row starting `\| X-NN` by `\|` and reading column 3 (Since) and 6 (Status) | 33 |
| Of those, closed (Status starts "Closed" or "Answered") | 6: C-64, C-67, C-70, C-71, C-72, C-73 | same | 6 |
| Of those, open | 30 | same | 27 |

The three more open rows are C-100, C-101 and C-102, written by slices
16, 20 and 19 after the draft.

#### 2.2 Slice 10, the sentence constants left

Method: a script (scratchpad p36-arch/consts.mjs) parses every .ts and
.tsx file under app/src/wallet and app/src/config with the app's
TypeScript, evaluates each exported `const` whose value is a string or
template it can resolve statically (literals, other constants,
`.toString()`, `Math.round`, property reads), and compares the value
with the entries of app/scripts/fixtures/i18n-english-snapshot.json. A
constant counts when its value contains a space and equals an entry
exactly. This counts directly; it does not subtract.

| Count | Value | Draft |
|---|---|---|
| Files parsed | 131 | |
| Exported string constants with a space | 557 | |
| Of those, equal to an entry of the table | **287, in 40 modules** | 291 in 49 modules, by subtraction |
| Equal to two or more entries | 0 | |
| With no equal entry | 270 | |
| Of the 287, named in app/scripts/check-i18n.mjs (a textual match of the name, so approximate) | 253 | not known |
| Of the 287, not named there | 34 (17 in the app lock's modules, 17 elsewhere) | |
| Of the 287, named by no check script at all | 20 | |
| Of the 287, imported by no other app file | 92 | |
| Exports the script could not resolve | 27 | |

By module (the 287): duress 38, multisig 33, bridge 18, watch-only 17,
recovery 13, recurring 13, spending-policy 13, dca 12, pin 12,
simulation 11, inheritance 9, phrase-protection-copy 9, approvals 8,
subscriptions 8, walletconnect 7, passkeys 6, portfolio 6, aa-wording
5, account-ids 5, token-gas 5, pin-cost 4, sessions 4, wc-sent 4,
screen-protection 3, send 3, config/readiness 3, lock 2, risk 2,
spl-tokens 2, config/endpoint-probe 2, and one each in aa-config,
aa-display, aa, activity-sentences, ens-names, history-controller,
storage, tokens, config/endpoint-url and config/evm-chain. The app
lock's five modules (duress, pin, pin-cost, phrase-protection-copy,
lock), kept for last by C-95, hold 65; the other 35 modules hold 222.

"In the string table already under another key": all 287 are, by the
definition of the count (their exact English is an entry under its own
key); none equals two entries.

Why 287 and not 291 is not settled. The CTO's count loaded 117 modules
and read their values at run time; this one parses 131 files and
cannot evaluate 27 exports. Of those, six look like sentences built
with a value (CHAIN_ID_FORMAT_MESSAGE, TEST_NETWORK_TICK_NOTE,
DCA_NO_ANSWER_SENTENCE, RECURRING_NO_ANSWER_SENTENCE,
READINESS_TESTNET_HINT, READINESS_INTRO); their entries carry
placeholders, so they would not equal an entry at run time either.
One constant made at run time from the table (COLD_SIGN_QR_TOO_LARGE,
through `translateIn`) would count in a loaded count and not in mine.
The modules were deliberately not loaded here: loading runs app code.

#### 2.3 The large files and the suites that name them

Lines by `wc -l`; suites by `grep -l "<file name without extension>"
app/scripts/check-*.mjs | wc -l` (app/scripts holds 107 .mjs files, 94
of them check-*.mjs).

| File | Lines | Suites naming it | Draft |
|---|---|---|---|
| screens/StakingScreen.tsx + StakingViews.tsx | 1,070 + 260 | 11 (StakingViews 8) | |
| screens/LendScreen.tsx + LendViews.tsx | 879 + 100 | 7 (LendViews 3) | |
| screens/BridgeScreen.tsx + BridgeViews.tsx | 1,573 + 304 | 9 (BridgeViews 3) | |
| screens/HandleScreen.tsx + HandleViews.tsx | 1,574 + 103 | 6 (HandleViews 2) | |
| screens/MultisigScreen.tsx + MultisigViews.tsx | 1,441 + 321 | 7 (MultisigViews 2) | |
| screens/ColdSignScreen.tsx + ColdSignViews.tsx | 1,464 + 331 | 13 (ColdSignViews 6) | |
| components/WcApprovalSheet.tsx | 2,505 | 19 | 2,548 |
| wallet/WalletContext.tsx | 1,990 | 19 | |
| wallet/WalletConnectContext.tsx | 1,309 | 13 | |
| components/WcSheetHost.tsx | 85 | 4 | |
| screens/SwapScreen.tsx | 1,338 | 16 | C-102 says 1,331 (before 17f8844) |
| screens/swap/swap-flow.ts, useSwapFlow.ts | 555, 762 | 6 each | |
| wallet/aa.ts | 2,376 | 37 (search "wallet/aa.ts") | C-94 calls the send path 2,376 lines; that is the whole file |
| wallet/aa-submit, aa-config, aa-client, aa-wording, aa-display, aa-cold | 1,287, 1,914, 1,164, 562, 329, 145 | aa-submit 11, aa-config 10, the others 1 | |
| screens/SettingsScreen.tsx | 554 | 18 | |
| screens/settings/ (32 files) | 3,526 | | |
| screens/HomeScreen.tsx, SendScreen.tsx, SessionsScreen.tsx | 1,446, 3,206, 3,623 | 19, 30, 17 | |

The suites naming each of the six flows (grep -l, file names): Staking:
check-aa, -approvals, -devmode, -i18n, -lending, -notes, -sheet-a11y,
-simulation, -staking, -ui-containers, -ui-home. Lend: check-aa,
-approvals, -i18n-coverage, -lending, -notes, -sheet-a11y, -ui-home.
Bridge: check-approvals, -bridge, -i18n-coverage, -i18n, -lending,
-notes, -sheet-a11y, -type-scale, -ui-home. Handle: check-aa,
-approvals, -handle, -lending, -notes, -ui-home. Multisig: check-aa,
-approvals, -devmode, -i18n, -lending, -multisig, -pending. Cold sign:
check-approvals, -cold-aa, -cold-signing, -i18n-coverage, -i18n,
-inbox, -lending, -pending, -type-scale, -ui-containers, -ui-pieces,
-wallet-words, -watch-only.

#### 2.4 Stores, describers, reads, sentences

| Count | Value | Command | Draft |
|---|---|---|---|
| WAL-5: files with a version check (census command) | 16 | `grep -rnE "STORE_VERSION\|\.version !== ?1\|\.v !== ?1" app/src/wallet app/src/config` | |
| WAL-5: files that write a `version` or `v` field of 1 or a VERSION constant | 22 | `grep -rlE "(version\|v): (1\|[A-Z_]*VERSION)" app/src/wallet app/src/config` | "the twenty stores" |
| Of those, the key vault and the app lock, which stay out | storage.ts, pin.ts | read | |
| Of those, spelled `v` | handle, pin, storage, token-history | read | |
| Store keys declared | 44 (34 AsyncStorage, 10 secure store) | app/src/wallet/store-keys.ts:100-240 | |
| WAL-8: exported describers | 23 (24 matches less `isExecutionErrorMessage`, a classifier) | `grep -rnE "^export (async )?function (describe[A-Za-z]*(Error\|Failure)[A-Za-z]*\|[a-zA-Z]*(ErrorMessage\|ErrorText\|FailureText\|ErrorSentence\|FailureMessage))\b" app/src` | 23 |
| describeSendError, describeAaError: files naming them | 26, 23 | `grep -rl` | |
| ENG-1: functions defined more than once in packages/chains-evm/src | sameAddress 9, word 6, requireAddress 5, ethCall 5, checksum 5; wordAt, topicAddress, isAddress, hexBody, hasCode, eventTopic, addressAt 3 each | `grep -rhoE "^(export )?(async )?function [a-zA-Z]+" packages/chains-evm/src \| sort \| uniq -c` | |
| ENG-1: MAX_UINT256 definitions | 13 (12 chains-evm, 1 core) | `grep -rn "MAX_UINT256 =" packages/*/src` | |
| ENG-1: files and lines with 'eth_call' in chains-evm | 23 files, 38 lines, 14 of them cast `as string` | `grep -rn "'eth_call'"` | |
| ENG-1: app reads cast by hand | 30 | `grep -rnE "\(await [a-zA-Z.]+\('eth_[^)]*\)\) as " app/src` | census 34 |
| ENG-3: engine literals with five or more spaces | 1,570, of which 915 inside `throw` (chains-evm 1,343, solana 113, utxo 46, prices 38, core 30) | scratchpad p36-arch/engstr.mjs (TypeScript parser, packages/*/src, no .d.ts) | census 1,510 and 886, by a different script |
| C-65: check suites that do not import harness.mjs | 17 | `grep -L "./harness.mjs" app/scripts/check-*.mjs` | |
| C-65: suites that define their own check function | 22, one of them check-harness itself | `grep -lE "^function (check\|ok)\b" app/scripts/check-*.mjs` | "twenty-two suites" (so 21 to move) |
| C-101: what the wallet folder still takes from drawing code | 13 entries, 23 names, in 8 files | app/scripts/check-wc-host.mjs:595-611 | |
| C-100: inputs not drawn by TextField | 16 real `<TextInput` (21 matches less TextField.tsx 1, field-labels.tsx 3 comments, AppPinSection.tsx:91 a comment) beside 72 `<TextField` in 24 files: 88 | `grep -rn "<TextInput" app/src` | 72 of 88 |
| C-90: numeric font sizes outside src/ui and theme-tokens | 49: App.tsx 3, AccountSwitcher 10, ConnectedAppsNotice 3, LockGate 7, NftImage 2, NftDetailScreen 6, PortfolioScreen 6, ReceiveScreen 7, WelcomeScreen 3, wallet/connectivity.ts 2 | `grep -rnE "fontSize: ?[0-9]+" app/src` less ui/ and theme-tokens.ts | C-90 names WalletConnectContext (its three sizes moved to ConnectedAppsNotice.tsx with slice 20) and 7 for NftDetailScreen |
| Coverage scan allow-list | 107 entries: pinned by a check 36, prompt title 27, technical 18, shared or stored text 15, same in Spanish 5, symbol 3, not migrated in p29-K 2, brand 1 | app/scripts/fixtures/i18n-coverage-allow.json | |
| Device prompt calls | 54 in 27 files; 21 pass a quoted literal first | `grep -rn "requireLocalAuth(" app/src` less the definition and comments | the p35 plan said 16 |
| C-77: files importing expo-clipboard; expo-file-system | 9; 3 (RecordsBackupSection, RecordFileActions, SubscriptionKeyHandover) | `grep -rl "from 'expo-clipboard'"` | |
| C-89: direct receipt waits | 12: SessionsScreen 681, 1747, 1848, 1949; PasskeyScreen 401; ApproveRecoveryScreen 301; passkeys.ts 1258, 1323; recovery.ts 1557, 3622; sessions.ts 1230, 2054 | `grep -nE "waitForReceipt\|getUserOperationReceipt"` in the six files | 12 |
| Typed transport errors | chains-evm/src/rpc.ts only; chains-solana/src/rpc.ts and chains-utxo/src/transport.ts have none | `grep -rl jsonRpcError packages/*/src` | |
| ENG-10: engine tests type-checked | no: scripts/ci/run.mjs type-checks the app only (`app: tsc --noEmit`) | read | |

#### 2.5 The stage-4 small proposals: made in passing, or not

Checked at the code; "remains" means the change the reviewer proposed
is not in the tree.

| Item | State on 7040fd0 | Where read |
|---|---|---|
| ACC-1 consent switch rows | The piece exists (app/src/ui/ConsentSwitchRow.tsx, used by 6 files with SimulationOverride.tsx) but keeps a separate label on the `Switch` (line 50); the row is not one element; "although the pre-flight simulation failed" is in 10 places. Remains, now a change in one piece plus the label | ui/ConsentSwitchRow.tsx:46-50 |
| ACC-2 word grid | Remains: `width: 18` | components.tsx:141-143 |
| ACC-3 quiz choice state | Remains: no `accessibilityState` | ConfirmBackupScreen.tsx:91-125 |
| ACC-5 refreshed quote announced | Done by slice 19 (17f8844) | C-102 |
| ACC-7 PIN progress line live | Remains: the dots line has a label, no live region | LockGate.tsx:401-406 |
| ACC-10 gear 48 dp | Remains: `hitSlop={8}`, no minimum size | app/App.tsx:350-357 |
| ACC-13 `onDangerSurface` token | Remains: no such token | grep: 0 |
| ACC-14 text below 11 pt | Done by slice 13 (sizes 10 raised); 11 pt remains in the `tag` step and 2 literals | theme-tokens.ts:48; NftImage.tsx:164; AccountSwitcher.tsx:472 |
| ACC-15 glyph spoken | Remains | BalanceChangePreview.tsx:203 |
| ACC-16 | Done by the defect repairs (f75c7fa) | phase-35.md |
| ACC-17 hide-amounts label | Remains: the visible text alternates | i18n/en.ts:318-319 |
| ACC-18 next field | Remains: 2 inputs set `returnKeyType` | LockGate.tsx:572, TransactionNoteField.tsx:127 |
| FLOW-6, 9, 13, 14, 16 | Remain (no change found at the places named) | review-flows.md |
| FLOW-8 Back to the previous step | Remains: only WcApprovalSheet.tsx handles Back | `grep -rl "BackHandler\|beforeRemove\|usePreventRemove" app/src` |
| FLOW-12 Settings links | Remains: `SettingsSectionId` has 3 values | navigation.ts:8 |
| FLOW-15 burn address | Remains | no list of burn addresses in app/src/wallet |
| FLOW-17 placeholder | Remains: "0.001" | StakingScreen.tsx:1049 |
| FLOW-18 headers | Remains: "(test networks)" in 4 titles | App.tsx:408-417 |
| WORD-11 "&" | Remains: 4 entries | i18n/en.ts:209, 704, 3653, 3670 |
| WORD-12 Spanish | Remains: «Pending on this phone» 12 times in es.ts, «semilla» and «Declinar» once each | `grep -c` on i18n/es.ts |
| WORD-13 typography | Not checked entry by entry | |
| WORD-14 product name | Remains: "Shiba Wallet" in 13 entries, no `{appName}` | `grep -c` on i18n/en.ts |
| LOOK-2 notice tones | Remains: `WarningBox` has one tone (an `announce` flag), 56 files use it | ui/WarningBox.tsx:43 |
| LOOK-5, 6, 10, 12, 15; BusyState, EmptyState, ResultView | Remain: no such pieces in app/src/ui | `ls app/src/ui` |

So two items were made in passing (ACC-5, and ACC-14 in part), one
before the stages (ACC-16), and the piece that ACC-1 needs exists.

### 3. The slices, in order

#### 3.1 What phase 35's estimates teach

Phase 35's record holds no measured builder hours, so its estimates
cannot be compared with time spent. What can be compared is scope:

- Slice 10 was planned on 159 constants; the CTO found 358 (C-95).
  The census count it rested on was a grep, not a load.
- Slice 16 was cut to the text field when its `Notice` turned out to
  be a rename of 252 places (C-80).
- Slice 9's plan was not followed: the send path stayed in aa.ts to
  avoid an import cycle, and the plan's counts of exports and suites
  were off (p35-s9).
- Slice 13 took seven batches, slice 14 three commits, slices 6, 12,
  17 and 19 two each (`git log --format=%s 7040fd0`, subjects "Phase
  35 stage 3, slice N").
- Slice 19, the model for six slices here, needed a second patch after
  review found seven gaps of one kind (p35-s19).

From this: where my scope is a count I made at the code (stages 1, 2
and the stores), I take the estimate as it is; where the scope is a
flow that has never been traced (the six flows, the sheet, the
provider), I widen the range by about half, because each such slice
in phase 35 needed at least one more round than planned.

#### 3.2 The Swap pattern, and how the six flows differ from it

Slice 19 put Swap's steps in app/src/screens/swap/swap-flow.ts (types
only imported; effects passed in; each step returns an outcome),
their state and real effects in useSwapFlow.ts (the device prompt's
words passed as `requireLocalAuth` arguments), and held the screen to
a record of 65 scenarios taken from the tree before the move
(check-swap-flow.mjs, through swap-trace.mjs, which runs the screen
under Node with a stand-in React). Its review found that fakes which
answer every argument alike cannot tell a swapped argument (the
prepared-for address against the owner, the node's endpoint against
the session's).

Lines containing each name, import and comment lines included
(`grep -c` over the screen file; for Swap over SwapScreen.tsx and
screens/swap/*.ts):

| Screen | pinnedEndpointProblem | spendingGateForQuote | afterDeviceApproval | requireLocalAuth | signWith | Alert.alert |
|---|---|---|---|---|---|---|
| Swap | 4 | 9 | 5 | 13 | 18 | 12 |
| Staking | 4 | 3 | 2 | 4 | 5 | 12 |
| Lend | 4 | 3 | 2 | 4 | 4 | 11 |
| Bridge | 4 | 3 | 2 | 6 | 12 | 14 |
| Handle | 2 | 2 | 2 | 2 | 3 | 8 |
| Multisig | 0 | 0 | 3 | 5 | 6 | 5 |
| Cold sign | 0 | 3 | 0 | 0 | 1 | 3 |

What each signs and what differs from Swap:

- **Staking**: an allowance and a stake from the regular account, or
  one smart-account operation under the pre-prompt guard
  (`prePrompt.guard.run`, StakingScreen.tsx:622). Differs: a wait for
  the allowance (`waitForAllowance`) between the two signatures, and the
  guard's stages drawn on the button. Stand-ins: the node, the bundler,
  the vault's reads behind `prepareStakingSend` and `prepareStakingAa`.
- **Lend**: the same skeleton as Staking (the same nine phases), with
  `waitForTransactionReceipt` and an approval prompt made with
  `translateIn('en', 'lend.prompt.approve', …)` (LendScreen.tsx:415).
  It should follow Staking and reuse its stand-ins.
- **Bridge**: two networks. A burn on the source, then a mint on the
  destination; a retry and a mint started later from a stored record
  (`prepareBridgeRetry`, `prepareBridgeMint`); `broadcastStamped`
  twice; five prompt titles. Stand-ins: two nodes, the bridge record
  store, the reads behind the mint. The largest of the six.
- **Handle**: a name's registration and renewal (`quoteHandle`,
  `quoteHandleRenewal`), ten `useEffect`s, a `waitForTx`; the
  transaction goes through `prepareEvmSend` or `prepareAaCalls`. One
  prompt (`requireLocalAuth(j.title)`, HandleScreen.tsx:781).
- **Multisig**: co-signing. No spending gate and no endpoint check on
  the screen; the module already takes its effects as arguments
  (`cosignWithGate`, `submitMultisigWithGate` in wallet/multisig.ts),
  so part of the pattern exists. Twenty phase values (create, import,
  co-sign input and review, collect, progress).
- **Cold sign**: the phone signs nothing for the regular account (no
  `requireLocalAuth`); the transaction leaves as a QR code and returns
  signed. The smart-account path (`submitColdAa`, `quoteColdAa`) and a
  replacement (`prepareEvmReplacement`) do sign or submit. Twenty-one
  phase values. Stand-ins: the QR encoder and reader, the node, the
  bundler.

In every one, the Views file stays as it is (decision 5 of Q-02 would
rebuild the confirm layouts; splitting them now would be undone).

#### 3.3 The rules every slice follows

- The runner before and after (`npm test`), the counts reported.
- Planted mutations run by the CTO, each must fail a suite for its own
  reason; a mutant that cannot be built is reported, not counted.
- A pin that reads source text and would block the move is converted
  first, in the tree before, and shown to pass there.
- Fakes answer each argument that could be confused with a distinct
  value (section 8).
- The emulator: forms and reviews on the real wallet in Expo Go;
  anything that installs a module, sets a PIN or shows a recovery
  phrase only on a new throwaway wallet in the development build. A
  new throwaway wallet's phrase will be on screen in screenshots, so
  it is treated as exposed from the start: funded with the least test
  coin the pass needs and emptied back afterwards.

#### Stage 1. The checks first

**36-1. A general flow trace.** Make swap-trace.mjs's stand-in React
and stand-in loader take the screen's files and the stand-in table as
parameters (a new app/scripts/flow-trace.mjs); swap-trace.mjs becomes
Swap's table on it. Add a helper that records every argument a step
passes to an effect and a rule that a scenario's world gives distinct
values to each such pair.
- Files: app/scripts/swap-trace.mjs, check-swap-flow.mjs, a new
  flow-trace.mjs, scripts/ci/suites.mjs if a self-check suite is added.
- Prerequisites: none.
- Estimate: 12 to 16 hours (it moves 868 lines of a helper whose
  behaviour is held by one suite's record).
- Sameness: check-swap-flow's record of 65 scenarios unchanged byte
  for byte; mutations of the stand-in React (state order, effect
  order) must fail it as before.
- User: nothing. Emulator: nothing.
- Risk: the helper is a small React; a change of render timing changes
  every record. Do not touch Swap's app code.

**36-2. Two blind spots of the reach checks, and the style without a
size.** The reach checks follow `useI18n` and resolve an element
wrapped by a local component (C-83, the last sentence); check-type-scale
sees a text style that sets no font size (C-79, the BridgeViews
mutation of slice 13).
- Files: app/scripts/source-query.mjs (methods `reach`, `jsxElements`,
  `parentElement`, around lines 2155-2190), check-type-scale.mjs,
  the blind-spot list.
- Prerequisites: none; parallel with 36-1.
- Estimate: 8 to 12 hours.
- Sameness: every suite's result unchanged on the tree; each new rule
  shown by a mutant it catches that it did not catch before.
- User: nothing. Emulator: nothing.
- Risk: a wider reach may find real hits; they are reported, not fixed
  in this slice.

**36-3. The engine's tests type-checked (ENG-10).** A test tsconfig
per package (or one shared) and a runner step, no dependency added.
- Files: packages/*/tsconfig*.json, scripts/ci/run.mjs.
- Prerequisites: none; parallel.
- Estimate: 4 to 8 hours; the number of type errors in 25,277 lines of
  tests is unknown (the census did not run it, nor did I).
- Sameness: the engine's 1,636 results unchanged; fixes to tests only.
- User: nothing. Emulator: nothing.
- Risk: if the errors are many, stop at the step and a baseline; do
  not rewrite tests in bulk.

#### Stage 2. The words

**36-4. Slice 10, fourth part: 222 constants in 35 modules.** The
constants outside the app lock, in three batches: (a) multisig,
bridge, watch-only (68); (b) recovery, recurring, spending-policy,
dca, simulation, inheritance, approvals, subscriptions (87); (c) the
other 27 modules (67). Before each batch, the 17 constants of these
modules that check-i18n does not name get a pair there, in the tree
before.
- Files: the modules listed in 2.2, their screens, check-i18n.mjs,
  check-wallet-words.mjs.
- Prerequisites: 36-2 (so `useI18n` reach holds for the screens).
- Estimate: 18 to 26 hours.
- Sameness: the English snapshot unchanged; the pairs pass before;
  check-wallet-words' record; one mutation per batch that changes a
  word in a module must fail.
- User: nothing in English; nothing new in Spanish (the entries
  exist).
- Emulator: one screen per batch in English and Spanish, real wallet.
- Risk: 92 of the 287 are used by no other app file; some may be read
  by scripts under scripts/testnet (one of cold-signing.ts was, C-95).
  Search scripts/ before removing an export.

**36-5. Slice 10, fifth part: the app lock's 65.** duress 38, pin 12,
phrase-protection-copy 9, pin-cost 4, lock 2.
- Prerequisites: 36-4.
- Estimate: 8 to 12 hours.
- Sameness: as 36-4; check-duress's identical-screen rules must still
  pass (a duress screen must not differ from the real one).
- Emulator: the lock and PIN screens ONLY on a new throwaway wallet in
  the development build; no PIN is set on the real wallet.
- Risk: duress text that differs from the real wallet's is a security
  defect; a mutation that changes one duress sentence alone must fail.

**36-6. Slice 11a: the device prompts outside the vault's file.** The
21 prompt calls with a quoted English argument, the multi-line ones
(UpgradeAccountScreen.tsx:219, SendScreen.tsx:1801, the three English
templates of useSwapFlow.ts:492, 580 and 669), the one prompt made with
`translateIn('en', …)` (LendScreen.tsx:415-416), the titles built by
helpers (`stakingActionTitle`, `bridgePromptTitle` and the like, 2.4's
list of 54 calls), WalletContext.tsx:650-652 and 1123, and the
fallback prompt's `cancelLabel: 'Cancel'` (biometric.ts:119), through
`t()`.
- Prerequisites: 36-4 (same files).
- Estimate: 8 to 12 hours.
- Sameness: in English, every prompt's bytes unchanged (a recording
  `requireLocalAuth` stand-in, before and after); every call still
  made before the signature (the existing order checks).
- User: a Spanish user sees the prompt in Spanish, an unreviewed draft.
  Not very significant by my reading (the meaning is unchanged); the
  CTO says so in the report.
- Emulator: one send's prompt in English and in Spanish on the real
  wallet, cancelled.
- Risk: none to keys; storage.ts is not touched.

**36-7. Slice 11b: the vault's table of prompt sentences.** Only if
the reading of section 4 is accepted.
- Files: app/src/wallet/storage.ts:222-234 and 1745-1748 only.
- Estimate: 4 to 6 hours.
- Sameness and checks: section 4.
- Emulator: the prompt of a protected phrase's read on a throwaway
  wallet in Spanish; on the real wallet, one prompt cancelled.

#### Stage 3. The structure

The six flows go in the order Staking, Lend, Handle, Bridge, Cold
sign, Multisig: Staking first because it is closest to Swap, Lend
because it reuses Staking's stand-ins, Bridge after Handle because it
is the largest, Multisig last because its module already takes effects.

**36-8. Staking's flow apart from its layout.** screens/staking/
staking-flow.ts, useStakingFlow.ts, check-staking-flow.mjs on
flow-trace.
- Prerequisites: 36-1.
- Estimate: 14 to 20 hours (Swap's split took two commits and a
  review with seven gaps).
- Sameness: a record of scenarios taken from the tree before (both
  paths, every refusal, the pre-prompt guard's stages, a network
  change, a cancelled prompt); the 11 suites that name the file pass;
  mutations of each gate's order and of each passed argument.
- Pins to convert first: those in the 11 suites that read
  StakingScreen.tsx's text for a gate.
- User: nothing. Emulator: the form and review on the real wallet;
  no stake is signed unless DEVICE_STATE says the real wallet holds the
  token and the CTO wants a send.
- Risk: StakingViews.tsx is not restructured.

**36-9. Lend.** As 36-8. Estimate 10 to 14 hours. Prerequisites 36-8.
The English-only approval prompt stays as 36-6 leaves it.

**36-10. Handle.** Ten effects and a renewal path. Estimate 14 to 18
hours. Prerequisites 36-1. Emulator: the name form and a quote, real
wallet; the ENS names are not being renewed (AGENTS.md), so no renewal
is signed.

**36-11. Bridge.** Two networks, retry and mint from a record.
Estimate 20 to 28 hours. Prerequisites 36-8. Sameness adds scenarios
for a stored record's retry and mint and for an argument swap between
the source and destination nodes. Emulator: the form and a quote,
real wallet.

**36-12. Cold sign.** The regular path signs nothing on the phone; the
smart-account path and the replacement do. Estimate 16 to 22 hours.
Prerequisites 36-1. Emulator: the QR shown, real wallet; no scan.

**36-13. Multisig.** Twenty phase values; effects partly injected
already. Estimate 16 to 22 hours. Prerequisites 36-1. Emulator: the
list and a detail of Multisig 2, real wallet; nothing created or
signed (a creation deploys an account).

**36-14. The connected-app sheet by kind of request, and the provider's
last drawing imports.** WcApprovalSheet.tsx (2,505 lines) into one file
per request kind with a shared frame; `txApprovalAllowed` and its five
types, `useAppLock` and `spendingGateForQuote` moved into modules that
draw nothing (C-101); the check-wc-host list cut.
- Prerequisites: 36-1 (if the sheet's steps are traced), 36-2.
- Estimate: 20 to 28 hours.
- Sameness: the 19 suites that name the sheet; check-wc-host's record;
  mutations of each kind's refusal.
- User: nothing. Emulator: a connection to an app and one request of
  each kind seen and rejected, real wallet (as phase 35's closing pass
  would do).
- Risk: the sheet holds the consent switches (ACC-1) and identity
  acknowledgement; do not change them here.

**36-15. The wallet provider split.** WalletContext.tsx (1,990 lines)
into the provider and modules for its loaders and actions, without
changing any call to the vault (PROMPTS uses at lines 1592, 1616,
1628, 1885 stay word for word).
- Prerequisites: 36-6 (same file).
- Estimate: 16 to 24 hours.
- Sameness: the 19 suites; the provider's call-order checks (C-79 notes
  three things held only by call order); mutations of the load order.
- Emulator: a cold start and an account switch, real wallet.
- Risk: the key vault is not restructured; the account list's reset on
  an unreadable store must keep its order.

**36-16. One envelope reader for the stored records (WAL-5).** One
helper that reads and writes `{ version, … }` and answers
"unreadable", for 20 of the 22 files (not storage.ts, not pin.ts).
- Prerequisites: none; parallel with stage 2.
- Estimate: 14 to 20 hours.
- Sameness: the store suites, check-storage-seam, check-duress,
  check-records-backup; a stored value written by the tree before is
  read identically after (a fixture per store); mutations of the
  version check.
- Emulator: a cold start of the real wallet reads every store.
- Risk: a store read as unreadable loses a user's records; the four
  stores spelled `v` keep their spelling on disk.

**36-17. WAL-10 and the small part of WAL-12.** A registry of the
callbacks that forget an account's records; `KeyValueStore` declared
once; `gweiText` once. The dependency-pinning part of WAL-12 is not
done (no dependency change in this phase).
- Estimate: 6 to 10 hours. Prerequisites: 36-16.

**36-18. One read helper in chains-evm (ENG-1).** One `ethCall`, one
word and address reader, one `MAX_UINT256`, the nine `sameAddress`
copies to one; the app's 30 hand-cast reads onto a typed read.
- Prerequisites: 36-3.
- Estimate: 16 to 24 hours.
- Sameness: the engine's tests; the decodes' pinned vectors; a
  mutation per helper (a word offset, a checksum).
- Risk: security-relevant decodes (allowances, ownership); do not
  merge two helpers whose edge cases differ without a vector for each.

**36-19. The typed errors of Bitcoin and Solana.** As slice 2 did for
EVM: the transports of chains-solana/src/rpc.ts and
chains-utxo/src/transport.ts throw one typed error; the readers of the
message text listed in slice 2's report move to the fields.
- Prerequisites: 36-3.
- Estimate: 10 to 14 hours.
- Sameness: the engine's tests; the describers' outputs for each error
  unchanged (a table before and after).
- Risk: an error's message is what the user reads; it stays byte for
  byte.

**36-20. The last suites onto the shared harness (C-65).** The 21
suites other than check-harness that define their own check function;
17 of them do not import harness.mjs at all.
- Estimate: 8 to 12 hours. Parallel with anything.
- Sameness: each suite's count of checks unchanged; one failing
  mutation per suite still fails.

**36-21. The clipboard and file-system behind one wrapper each (C-77).**
Nine importers of expo-clipboard, three of expo-file-system.
- Estimate: 4 to 6 hours.
- Sameness: p35-3b's pins replaced by a rule that only the wrapper
  imports the package; the revealed key's copy keeps its clearing.
- Emulator: copy an address, real wallet.

#### Stage 4. The reviewers' small proposals

These change what a user sees a little. By the standing answer of
2026-12-26 they are made and reported afterwards, except FLOW-15.

**36-22. Access.** ACC-1 (in ConsentSwitchRow: the row one element
named by its visible sentence), ACC-2, ACC-3, ACC-7, ACC-10, ACC-13,
ACC-15, ACC-17, ACC-18.
- Estimate: 12 to 18 hours.
- Checks: check-sheet-a11y and check-ui-pieces records updated with
  `--accept-*` and each change named; a mutation per item.
- Emulator with TalkBack: the consent row and the gear on the real
  wallet; ACC-2 and ACC-3 on the backup screens ONLY on a throwaway
  wallet in the development build (they show a phrase).
- Note: decision 7 (first run and backup) would rebuild ACC-2's and
  ACC-3's screens; they are small enough to do now.

**36-23. Words.** WORD-11 ("and", one reject word, no full stop in
titles), WORD-12 (the Spanish quotes of English names), WORD-13
(typography, mechanical, with a check), WORD-14 (`{appName}` holding
today's name; the name itself is the Chairperson's).
- Estimate: 8 to 12 hours.
- Checks: the English snapshot updated entry by entry, named.
- Risk: WORD-11 renames buttons; the CTO judges whether "Forget" to
  "Remove" is a renaming users rely on.

**36-24. Flows.** FLOW-6, 12, 13, 14, 16, 17 and FLOW-8 (Back returns
to the previous step, one hook, after 36-8 to 36-13); FLOW-18's header
suffix waits for decision 2b. FLOW-15 only after the Chairperson.
- Estimate: 22 to 32 hours (FLOW-8 is 8 to 12 of it).
- Emulator: each on the real wallet; Back on each split flow.

**36-25. Look.** LOOK-5 (`ChoiceChips`), LOOK-6 (`TextLink`), LOOK-10,
LOOK-12, LOOK-15, `BusyState`, `EmptyState`, `ResultView`; LOOK-2's
`Notice` with a second tone once the reviewer of the words has listed
which boxes become information; C-90's 49 sizes and C-96's uneven
values once the reviewers of the look give the values.
- Prerequisites: the reviewers' lines (the draft's section 5, item 4).
- Estimate: 16 to 24 hours.

#### 3.4 The total

| Stage | Slices | Estimate (hours) |
|---|---|---|
| 1 Checks | 36-1 to 36-3 | 24 to 36 |
| 2 Words | 36-4 to 36-7 | 38 to 56 |
| 3 Structure | 36-8 to 36-21 | 184 to 262 |
| 4 Proposals | 36-22 to 36-25 | 58 to 86 |
| Total | 25 | 304 to 440 |

Emulator passes are not in these figures: about one per stage, plus
one per flow slice.

### 4. What waits for the Chairperson

| Decision | What it blocks or would undo |
|---|---|
| Q-02 (3) Home rebuilt | A split of HomeScreen.tsx (not planned); FLOW-13's switcher layout in part; LOOK work on Home |
| Q-02 (4) Settings as an index, "Developer" renamed | FLOW-12 (section links become sub-screen links; done now as scroll targets, redone later as links); the placement of the mandate's Settings entry; C-93's undecided marks |
| Q-02 (5) one confirm layout | The Views files of the six flows and Swap's views (C-102), Send's confirm, C-96's gutters of the confirm family, LOOK-2's stacking on Send's confirm. The flow slices keep the Views as they are so nothing is undone |
| Q-02 (6) the smart account on Home, one "Pay from" | The source choice in Send, Swap and the six flows; after stage 3 it is one place per flow. FLOW-18's "one label for the source choice" |
| Q-02 (7) first run and backup | ACC-2, ACC-3, WelcomeScreen's sizes in C-90 |
| Q-02 (9) one side margin | C-96's gutters, part of 36-25 |
| Q-02 (2, later half) one test mode | FLOW-18's header suffix, FLOW-14's banner, C-97's Apps title |
| The five status words (WORD-8) | Status words in Activity and Pending; "refused" stays (H-17) |
| Q-02 (8), (10) | New work; not in the cleanup |
| Q-26 to Q-31 (C-89) | The 12 direct waits and "included, outcome not known"; a behaviour choice, not a cleanup |
| C-91 (no prompt without biometrics) | Policy; not in the cleanup |
| FLOW-15 | A confirmation before a send to a burn address: a change to a flow that moves funds |
| Slice 11b | 36-7 |

#### 4.1 Slice 11: a reading

What the lines are. app/src/wallet/storage.ts:222-234 is a table
`PROMPTS` of eleven English sentences (`protectWrite`,
`protectCheckNewWallet`, `signFallback`, `sessionKeyWrite`,
`sessionKeyRead`, `checkExisting`, `importedKeyWrite`,
`importedKeyCheck`, `importedKeySign`, `importedKeyReveal`,
`importedKeyRemove`), declared `as const`. Lines 1745-1748 are a second
table, `RECORDS_BACKUP_PROMPTS` (export, import). The vault uses
`PROMPTS` at lines 744, 934, 956, 970, 1115, 1122, 1262, 1361, 1450,
1467, 1695 and 1707-1708. Line 744, in `protectedOptions` (740-746),
is `authenticationPrompt: prompt.trim() === '' ? PROMPTS.signFallback
: prompt`. Outside the file, AccountsSection.tsx:222 and 254 and
WalletContext.tsx:1592, 1616, 1628 and 1885 pass `PROMPTS` entries.

What the sentences do. In expo-secure-store 57.0.4 as installed in
app/node_modules (read, not run), `authenticationPrompt` is only the
title of the system prompt: on Android it is passed as the title of
the biometric prompt (AuthenticationHelper.kt:48, AESEncryptor.kt:88
and 131), on iOS it becomes `kSecUseOperationPrompt`
(SecureStoreModule.swift:133 and 152). It is not part of a key's name,
alias or access control. biometric.ts:119 (`cancelLabel: 'Cancel'`)
is the label of the fallback prompt's cancel button.

Which lines would change. Only 222-234 and 1745-1748: each value would
become a read of the string table in the user's language (a getter or a
function), and storage.ts would import app/src/i18n/index.ts, which
is pure (its header says so; it imports en.ts and es.ts and nothing of
React). None of the thirteen use lines changes. No line that stores,
reads, encrypts, names or guards key material changes; the options
`requireAuthentication`, `keychainService`, `keychainAccessible` and
the key names are not touched.

What a check would have to hold. With a recording secure-store
stand-in, for every vault operation before and after: the same key
names, the same options except `authenticationPrompt`, and in English
the same `authenticationPrompt` bytes; the empty-prompt fallback kept;
the duress wallet's prompts identical to the real wallet's; storage.ts's
imports grown by the i18n module only, and that module importing
nothing of the wallet (no cycle). A mutation that changes an option
other than the prompt must fail.

My reading: this changes the wording of a table that the vault passes
to the operating system as a title, not the vault's structure. The
alternative that leaves storage.ts untouched (translate only the
prompts callers pass in, 36-6) leaves the eleven vault-internal prompts
English. The decision is the Chairperson's.

### 5. The cut

**The line.** Phase 36 is stages 1 to 4 (slices 36-1 to 36-25), with
36-7 only if section 4.1 is accepted and 36-25 only as far as the
reviewers have given values.

**Below the line, not in phase 36:** C-94 (a file of its own for the
send path in aa.ts; it would collide with the mandate's guard in
`prepareAaCalls`, aa.ts:457); ENG-3 (1,570 engine literals: moving them
is a translation project, and most changes are new Spanish text a user
would see); ENG-5 (a boundary in chains-evm; risk to live scripts);
ENG-6 (amount formatting needs one display rule from the reviewers
first); WAL-8 (23 describers; every failure message a user reads);
C-76 (citations in documents); C-86 and C-89 (behaviour choices);
Home, Send, Sessions and the first-run screens (decisions 3 to 7).

**The stop rule.** Stop taking slices when any of these holds, and
record what is left in the register:
1. the next slice in order waits for a decision of section 4;
2. two slices in a row open more register rows than they close;
3. the next slice cannot name either a defect class it removes or a
   piece of planned work (the mandate build, a Q-02 decision) that it
   makes cheaper.

**A third iteration.** I do not think one is needed, on two
conditions. First, the Q-02 decisions are taken during phase 36, so
that Home, Send's confirm, Sessions' grant form and the first-run
screens are rebuilt once, as approved new work, under
docs/CONTRIBUTING.md, instead of being cleaned and then rebuilt.
Second, ENG-3, ENG-5 and ENG-6 are taken with the common chain adapter
layer (docs/ARCHITECTURE.md section 4.4), which will touch the same
engine code. If neither holds, what remains below the line is a third
iteration of about the size of stage 3.

### 6. The mandate feature and the cleanup

What the build would add or touch, from docs/AGENT_MANDATE_FEATURE.md
(sections 3, 9, 11, 12 and 14):

| Mandate part | Files | Cleanup slice it meets |
|---|---|---|
| Engine module `delegation-manager.ts` (slice 1) | packages/chains-evm/src | 36-18 (ENG-1): if the mandate goes first, it adds another set of hand-written reads |
| `mandates.ts`, the record, a seam key `shiba-wallet.mandates.v1`, the strict reader | app/src/wallet, store-keys.ts | 36-16 (WAL-5): first, the record uses the shared envelope; after, it is a 23rd store to convert |
| The records backup's tenth kind | records-backup.ts (1,240 lines), check-records-backup | 36-16 |
| Rule 1's guard in `prepareAaCalls` | wallet/aa.ts:457 | C-94 (below the cut, so no collision) |
| Rule 6 in `touchesOwnAccount` / `OWN_ACCOUNT_MODULES` | wallet/walletconnect.ts:1323 | 36-14 touches the sheet, not this parser; low |
| A readiness row | config/readiness.ts (758 lines), i18n/readiness-text.ts | 36-4 batch (c) (readiness holds 3 constants) |
| Sends through `prepareEvmSend` | wallet/send.ts | none planned |
| Screens: a Settings entry, form, review, steps, hand-over, list, mandate, ending, restore cards | new screens, Settings | 36-1 (its grant flow would be traced as the six flows are); decision 4 (where the entry goes); decision 5 (its review is a confirm of moving money) |
| Device prompts for each step | new calls | 36-6 (prompt words through `t()` from the start) |
| The ending's confirmation at the inclusion block | the inclusion reader | C-89, C-86 |

Rework by order:
- (a) cleanup first, mandate in phase 37: least rework. The mandate's
  store, reads, screens and prompts are written on the settled helpers
  and pieces; nothing of the cleanup is redone.
- (b) both in phase 36: little rework if the mandate's app slices
  (2 to 8 of its plan) start after 36-1, 36-6 and 36-16, and its engine
  slice after 36-3 and 36-18. Its documents (slice 0), engine module
  (slice 1, after 36-18) and agent stand-in (slice 9) touch no file of
  the cleanup. The real cost is shared bandwidth: one agent drives the
  emulator at a time, and the CTO reviews both streams.
- (c) mandate first: most rework. Its store would be converted by
  36-16, its screens by stage 4's pieces and possibly by decision 5,
  its reads by 36-18, its prompts by 36-6.

My recommendation: (b), in the limited form above (the mandate's
slices 0, 1 and 9 beside stages 1 and 2; its app slices only after
36-16 and 36-6), if the Chairperson wants the mandate before the
cleanup ends; otherwise (a). The choice is the Chairperson's.

### 7. The checks: what the shared helpers still lack

The seven gaps of .local/p35/architect-part2.md section 6, on 7040fd0
(app/scripts/source-query.mjs returns its methods at lines 2155-2190):

| Gap | State |
|---|---|
| 1 `findFunction` through re-exports | Done: `findExported` (line 2162) |
| 2 a text of the string table | Done: `catalogText`, `catalogEntry`, `catalogMatches` (2176-2179) |
| 3 style literal scan | Done: `styleLiterals`, `colourLiterals` (2181-2182), with the baseline |
| 4 an element wrapped by a local component | Open (C-83); `jsxElements` and `parentElement` exist; check-sheet-a11y has its own wrapper rule (slice 15) |
| 5 optional calls on a global | Done by p35-3b (global object calls) |
| 6 contexts beyond `useWallet` (`useI18n`, WalletConnect) | Open (C-83) |
| 7 no renderer under Node | In part: swap-trace.mjs (868 lines) is a stand-in React for one screen; ui-pieces-eval.mjs evaluates pieces |

New gaps from phase 35's records:
- 8. No helper records the arguments a step passes to an effect, so a
  swapped argument passes (slice 19's seven gaps).
- 9. No rule that a scenario's fakes answer confusable arguments with
  distinct values.
- 10. A mutant that cannot be built ends some suites in an uncaught
  error rather than a failing line (slices 7, 8, 20); `mutantLoader`
  and `mutantCaught` exist in harness.mjs, not every suite uses them.

Order to build: 7 with 8 and 9 (36-1), then 4 and 6 (36-2); 10 with
36-20 as each suite moves onto the harness.

### 8. For the briefs: what recurred in phase 35

- **Checks passing for the wrong reason.** A mutation anchored on
  literal text that no longer occurs stopped a suite instead of
  failing it ("the mutation anchor occurs 0 times", p35-s18); a
  refusal was caught only by a text record, not by behaviour (p35-s7).
  Brief: each mutation must fail an assertion that names its rule.
- **Call arguments no check held.** Seven gaps in slice 19, all an
  argument passed on that fakes answered alike; the spend's settle call
  in slice 6a. Brief: give confusable arguments distinct values and
  assert them.
- **Mutants that could not be built.** Suites ending in an uncaught
  error with no failing line (p35-s8, p35-s20: check-aa and
  check-key-import when lanes.ts imported a piece). Brief: report such
  a mutant as not built, and never count it as caught.
- **"As before" without a check.** The Settings-only wipe was pinned
  by nothing (p35-s12); three things of a section rest only on a text
  record (C-93); the provider's reset is held by call order only
  (C-79). Brief: every "as before" names the check that holds it, or
  says none does.
- **The architect's counts and line numbers.** The slice 6a report
  was off by three line references and missed twelve direct waits; the
  slice 9 counts were off. Brief: the builder recounts before starting
  and reports differences.
- **Mutations that changed only a comment** (p35-s20). Brief: a
  mutation is checked to change compiled code.

### 9. What I could not settle

- Why my direct count of slice 10 is 287 and the CTO's subtraction 291:
  explained in part (2.2), not exactly, since I did not load modules.
- Whether the 253 "named in check-i18n" are each held by a pair, or
  only mentioned: the match is textual.
- The number of type errors 36-3 will meet: not run.
- Whether any of the 92 constants no other app file imports is read by
  a script under scripts/testnet: not searched constant by constant.
- WORD-13's counts: not checked at the table.
- Whether Swap's review can be reached on Ethereum Sepolia: not
  requested (no network).
- Whether the six flows' Views will be rebuilt by decision 5 or kept:
  depends on the Chairperson.
- The real calendar time of phase 36: no measured hours exist to
  calibrate the estimates.

## The plan amended for the answers of 2026-12-28, as the architect wrote it

The text below is the architect's, unchanged but for its headings, which
are one level lower here and begin with "Amendment" so that they are not
taken for the plan's. Where it says "section 3" or "2.3" it means its
own sections. What the CTO checked of it, the CTO's decisions on it and
the questions it leaves are in the entry p36-amend below.

Written on 2026-12-28 by the architect of phase 36, reading only, on
main at 1d3a53a (slice 36-1 done; slices 36-2, 36-3 and 36-16 being
built elsewhere and assumed to land as the plan describes them).
Nothing in the repository was changed, no suite, runner, build or
emulator was run, no network was used, and nothing under .dev-wallet/
or docs/private/ was opened. Inputs: docs/phases/phase-36.md (the plan
and the opening), docs/phases/phase-35.md (p35-0b and the closing
status), .local/p36/entry-answers-1228.md (the answers and the CTO's
reading, which this amendment plans under), .local/p35/
architect-part2.md, the four reviews in .local/p35/uxd/,
docs/OPEN_ITEMS.md, docs/AGENT_MANDATE_FEATURE.md and the code named
where it is used. A command starting with `grep` was run as
`/usr/bin/grep -E` (or `-c`, `-l`, `-n`) from the folder named beside
it. The register ids H-23 to H-26 are cited as the CTO's reading names
them; they are not yet in docs/OPEN_ITEMS.md at 1d3a53a. Every hour
figure below is an estimate by judgement, not a measurement. One
private finding is referred to only as "the finding of H-04"; nothing
here concerns it.

---

### Amendment 1. The first page, for the Chairperson

**What your answers change.** Phase 36 stays the cleanup, and its
slices go on. The vault's prompts in your language (36-7) and a warning
before a send to a known burn address (no priority) now go ahead;
pushing is approved after the usual checks. New is the work of the
decisions you approved: Settings as an index (4), one side margin (9),
one test mode for every chain (the later half of 2), one layout for
every confirm of a payment (5), Home rebuilt (3), the smart account on
Home and one "Pay from" choice (6), the first run and backup (7). The
five status words stay as they are (not answered).

**The new order.** Stages 1 and 2 of the cleanup, unchanged, with the
two mock-ups made beside them by the reviewers. Then, in your order:
Settings as an index, the one margin; the test mode on the new
"Networks" screen (its place is mine; your order does not name it);
the payment flows and Send separated from their layout (cleanup), then
given the one confirm layout; Home after you have seen its mock-up;
"Pay from" after Home and the confirm layout; the backup after its
mock-up.

**The size** (estimates, not measurements). The plan was 304 to 440
builder hours; its twenty-five slices, amended, are 298 to 435. The
decisions add seventeen slices of 278 to 408 hours: 576 to 843 in
all, about twice the phase you were shown. The mandate feature is
estimated at 126 to 176 hours (its design, section 14).

**What a user will see.** Settings as a list of groups, "Networks"
for "Developer"; one margin; one test-mode switch; every payment's
confirm in one order (summary, fee and total, warnings, details
folded, button), a failure kept on screen; Home with Send, Receive,
Activity, Swap buttons and the smart account's balance; "Pay from" on
every payment; the backup's words shown on a tap, more of them checked.

**The mock-ups.** Home (with the smart account's row) and the backup:
static pages in the app's sizes and colours, light and dark, English
and Spanish, small phone and large text, by the reviewers, no app code
and no device. Each screen is built after you have seen its mock-up.

**Proposed out of phase 36**, as new functions, with decisions 8 and
10: the search for already-used accounts after an import (in decision
7), and listing the smart account's NFTs and approvals (in the
reviewers' proposal behind 6, not in your decision as worded).

**The cut.** Phase 37 stays the mandate feature in each:
- (A) all approved work in phase 36: 576 to 843 hours; nothing built
  twice.
- (B) the cleanup plus Settings, the margin, the test mode, the
  warning and the mock-ups: 370 to 543 hours; the confirm layout,
  Home, "Pay from" and the backup in a phase 38 after the mandate, its
  review and step confirms built twice (about 8 to 14 hours).
- (C) B plus Send's split and the confirm layout: 476 to 699 hours;
  Home, "Pay from" and the backup in phase 38; only the mandate's one
  "comes from" line built twice (about 2 to 4 hours).
I recommend (C): the mandate's review, where a user hands an agent
money, is built once on the confirm layout, while the work that waits
on your look at the mock-ups touches the mandate in one line. It moves
decisions 3, 6 and 7 out of phase 36, where the register's
recommendation put them: a change you asked to be told of.

---

### Amendment 2. Each approved decision, made concrete

For each: what changes for a user, the files, the shared pieces, what
the approval does not settle (marked R where the reviewers may settle
it under the standing answer of 2026-12-26, H-14, and V where it is
very significant by the CTO's working meaning: a flow that moves
funds or handles keys, the removal or renaming of something users
rely on, the product's look as a whole, or anything against a recorded
decision), the checks to convert first, the risk, and the emulator.

Facts used by several decisions, all counted in this session:

- The checks of Home, Send and Settings read their screens through
  app/scripts/screen-parts.mjs (`screenParts`, line 96), which treats
  as one screen's parts only the route file
  `src/screens/<Name>Screen.tsx`, `src/screens/<Name>Views.tsx` and
  the files under `src/screens/<name>/`. 41 check suites import it
  (`grep -l "screen-parts.mjs" app/scripts/check-*.mjs | wc -l`). A
  rebuild that puts a screen's code elsewhere is not seen by them
  (docs/CONTRIBUTING.md, the paragraphs after "The checks that read
  the Home, Send and Settings screens").
- Checks marked "wiring" may be dropped by a rebuild; the others are
  safety checks to rewrite over the new parts (CONTRIBUTING.md, same
  place). Counted by `grep -ohE "wiring pin \([A-Za-z]+\.tsx\)"
  app/scripts/check-*.mjs | sort | uniq -c`: HomeScreen 74 (in 13
  suites), SendScreen 66 (in 23), SettingsScreen 52 (in 15).
- Suites naming each file (`grep -l "<name>" app/scripts/check-*.mjs
  | wc -l`): HomeScreen 19, SendScreen 32, SettingsScreen 19,
  `screens/settings/` 6, WelcomeScreen 2, BackupScreen 2,
  ConfirmBackupScreen 0, ImportScreen 3, SwapScreen 16, StakingViews
  8, LendViews 3, BridgeViews 3, HandleViews 2, WcApprovalSheet 19,
  AccountSwitcher 7, theme-tokens 7, confirm-styles 3. There are 95
  files check-*.mjs now (`ls app/scripts/check-*.mjs | wc -l`); the
  plan counted 94 before 36-1 added check-flow-trace.mjs.
- Records of today's look that a visible change must update, each by
  its own command and named flags where it has them:
  fixtures/ui-containers-before.json (check-ui-containers,
  `--update-record`), ui-pieces-before.json (check-ui-pieces),
  ui-fields-before.json (check-ui-fields), type-scale.json
  (check-type-scale), ui-home-before.json (check-ui-home),
  settings-split-before.json (check-settings-split, `--record` from a
  tree before; no update command), and the English snapshot
  i18n-english-snapshot.json (check-i18n's update command, p35-s1).
  `grep -lE "\-\-update-record|\-\-accept" app/scripts/check-*.mjs`
  finds the flags in check-ui-containers, check-ui-fields,
  check-ui-pieces and check-wc-host.
- The shared pieces in app/src/ui (`ls`): Button, Card,
  ConsentSwitchRow, DetailRow, FundsMark, NetworkBadge, Screen,
  SimulationOverride, Text, TextField, WarningBox, and the style
  modules card-style, confirm-styles, consent-switch-looks,
  detail-row-looks, field-labels, network-badge-looks, screen-style,
  switch-colors, text-field-looks. Not there: Notice tones,
  ConfirmSummary, a details disclosure, ResultView, BusyState,
  EmptyState, ChoiceChips, ListRow, ActionBar, TextLink, Tag,
  CoinBadge, Icon, a "Pay from" picker.

#### Amendment 2.1 Decision 4: Settings as an index of sub-screens

**For a user.** Settings opens on a list of groups instead of one
scroll. Today the route draws 29 section components in one ScrollView
(app/src/screens/SettingsScreen.tsx lines 422 to 546, counted by
reading; the look review counted 27 sections before slice 17). The
flows review proposes the groups: Accounts and backup; Security and
privacy; Networks; Smart account; Connections; Prices and swaps;
Mainnet readiness; Developer; Danger zone (review-flows.md, FLOW-4).
Each group is its own screen. "Developer" becomes "Networks" for the
network choice, Solana devnet, Bitcoin signet, endpoints, indexers and
custom networks; what is truly for developers (the minimum-fee
rehearsal, the navigation-bar line, both in DeveloperSection today)
stays under a Developer entry. Sessions have one name. The links that
today open Settings at its top open the sub-screen they need (FLOW-12,
moved here from 36-24). The Danger zone is its own screen.

**Files.** SettingsScreen.tsx (554 lines) becomes the index; the
sub-screens' files go under app/src/screens/settings/ so that
`screenParts(q, 'Settings')` still reads them; app/src/navigation.ts
(`SettingsSectionId` has three values, line 8; the route list); App.tsx
(the routes, lines 344 to 420); the sections themselves move unchanged
(settings/*Section.tsx); i18n/en.ts and es.ts. The words: en.ts has 73
lines containing "Settings →", 20 of them "Settings → Developer"
(`grep -c` on app/src/i18n/en.ts), and es.ts 20 lines with "→
Desarrollador" or "→ Developer"; "Session keys" occurs on 5 lines of
en.ts.

**Pieces.** Exists: the section components, Screen, Card. Missing:
`ListRow` (title, one-line value, chevron, 48 dp minimum; the look
review's section 7) for the index. Made here and reused by decision 3.

**Not settled by the approval.**
- R: which section goes in which group, and the groups' names; the
  word chosen as the one name for sessions (the words review's
  glossary proposes "session"); whether Mainnet readiness is a group
  of its own.
- R, with the CTO's check: the network choice reachable from Home's
  card or header (FLOW-4's last sentence) is part of decision 3, not
  of this slice.
- V, and I would ask: whether the reveal of the recovery phrase and
  the wipe keep exactly today's steps when they move to their
  sub-screens. I plan them to move unchanged (same dialogs, same
  device check through settings/wipe-flow.ts, same screen-capture
  block, SettingsScreen.tsx lines 168 to 176); a move that keeps the
  steps is not a change to the flow, and the CTO reports it. Any
  change to those steps is asked first.
- Where the mandate's entry will sit: its design puts it "below
  'Session keys'" in Settings (docs/AGENT_MANDATE_FEATURE.md, section
  5). The index should leave a row for it in the Smart account group;
  nothing of it is drawn in phase 36.

**Checks first.** check-settings-split (800 lines) holds the one
scroll: its rule 1 compares the ScrollView's children with the record
and its rule 7 requires every section to be drawn once "as a plain
element of the scroll" (the header of the file, lines 1 to 80). Both
contradict an index and must be replaced, in the tree before, by rules
over the index (every section drawn exactly once, in exactly one
sub-screen; each sub-screen reachable from the index; each handed the
same props as today). The 52 wiring pins in 15 suites may be dropped
or rewritten; C-93's unmarked checks are decided here, one by one.
`composedText` (screen-parts.mjs line 162) reads the sections where
the root element draws them; with sub-screens it needs a reading per
sub-screen. check-wipe-check (757 lines) and check-settings-protection
(289 lines) hold the wipe and the phrase's protection; they are safety
checks and are rewritten over the new parts.

**Risk.** A section lost or drawn twice; a device check or the
capture block left behind when the reveal moves; a link that opens
the wrong sub-screen. The 29 sections' own code does not change.

**Emulator.** The real wallet in Expo Go: the index and every
sub-screen, in English and Spanish and in the dark theme; every link
into Settings; the wipe's dialogs and its device prompt seen and
cancelled. The reveal of the phrase only on a new throwaway wallet in
the development build.

#### Amendment 2.2 Decision 9: one side margin of 16 dp

**For a user.** Form screens become 8 dp wider on each side, to match
Home, the confirm family, Approvals and Cold sign.

**Correction to the earlier plans.** The look review and phase 35's
architect called this "a one-line token change once the container
exists" (review-look.md, LOOK-7; architect-part2.md, decision 9). The
container was built without a default: `Screen` passes each screen's
own layout and "adds nothing else: no background, no colour, no
default padding or gap" (app/src/ui/Screen.tsx, its comment), and
`ScreenLayout` has `padding`, `paddingTop` and `paddingBottom` but no
horizontal padding (app/src/ui/screen-style.ts). The token
`layout.gutterForm` (24, app/src/theme-tokens.ts) is used as `padding`,
on all four sides, by 25 files (`grep -rln "gutterForm" app/src`, less
theme-tokens.ts). Changing the token alone would also move the top and
bottom of those 25 screens from 24 to 16. Settings writes 24 as a
number (app/src/screens/settings/styles.ts line 7), as do Welcome
(WelcomeScreen.tsx line 49) and the states `padded` of NftsScreen.tsx
(line 426) and NftDetailScreen.tsx (line 227). Home, Activity and NFTs
use `layout.gutterList` (16); the confirm family (`confirmContent`,
app/src/ui/confirm-styles.ts line 23), Approvals and Cold sign use
`space.lg` (16).

**Files.** screen-style.ts (a horizontal padding in `ScreenLayout`),
theme-tokens.ts (one `gutter` of 16), the 25 files above, Settings'
stylesheet, WelcomeScreen.tsx and the two `padded` styles.

**Pieces.** Screen exists; it gains a horizontal padding property.

**Not settled.** R: whether the top and bottom stay 24 (I would keep
them, so only the side margin moves, which is what was approved);
whether the sheets (WcApprovalSheet.tsx line 2432, AccountSwitcher.tsx
line 410) count as screens; the content gaps (C-96: 14, 20, 28, 10),
which the approval does not cover and which the reviewers of the look
may set by their table (H-14), the CTO judging whether a gap change on
every screen is the look as a whole.

**Checks first.** check-ui-containers' record, updated with the flag
that names a style change; check-settings-split's rule 4 holds
Settings' stylesheet value by value, so Settings is done after 2.1
replaces that suite (or excluded until then).

**Risk.** Low; layout only. A screen that sets its own padding after
the Screen's style (a `contentContainerStyle`, which "comes after the
layout's style, so it wins", Screen.tsx) would keep 24 unnoticed; the
slice lists every such screen.

**Emulator.** Every screen that uses Screen (130 `<Screen` elements in
37 files, `grep -rn "<Screen\b" app/src`), before and after by script,
real wallet; the backup screens excepted (throwaway wallet only).

#### Amendment 2.3 The later half of decision 2: one test mode for every chain

**For a user.** One switch, "Test mode", moves every chain to its test
network together: an EVM test network, Bitcoin signet, Solana devnet;
Dogecoin has no test network in the app (no Dogecoin test profile is
found by `grep -rnE "dogecoin.*(test|signet)|doge.*testnet"
app/src/config app/src/wallet`), so its card says it has none. A
wallet in test mode never shows a main-network address. The banner's
second sentence, Send's note for Bitcoin (C-05, C-91), the headers'
"(test networks)" suffix (FLOW-18, App.tsx lines 408 to 417) and the
Apps title in Spanish (C-97) follow.

**Files.** app/src/wallet/PrefsContext.tsx (`testNetwork` line 43,
`solanaDevnet` 69, `bitcoinSignet` 74, the setters around 158 to 175);
app/src/screens/settings/DeveloperSection.tsx (the three switches;
after 2.1, the Networks sub-screen); App.tsx (`TestnetBanner`, lines
152 to 161) and app/src/i18n/banner.ts; app/src/ui/FundsMark.tsx (the
main-network mark of slice 12); the 33 files that name `solanaDevnet`
or `bitcoinSignet` (`grep -rlE "solanaDevnet|bitcoinSignet" app/src |
wc -l`).

**Pieces.** FundsMark and NetworkBadge exist.

**Not settled by the approval, all V, to the Chairperson before the
slice:**
- What a wallet whose stored choices are mixed today (an EVM test
  network on, Solana and Bitcoin on their main networks, the real
  wallet's state as the flows review saw it) shows after the update:
  test mode on for all, off for all, or the user asked. It decides
  which network funds move on at the first launch.
- Whether the three separate switches remain anywhere (under
  Developer, say) or are removed; removing them removes something
  users rely on.
- Whether Dogecoin is hidden or shown with "No test network" in test
  mode.
- Which EVM test network "Test mode" picks; there are five profiles
  (Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, Hoodi, OP
  Sepolia, review-flows.md FLOW-4), so a choice of EVM network stays.
- R: the words of the banner and the mode.

**A constraint from the code.** scripts/testnet/doge-mainnet-demo.mjs
imports `prepareUtxoSend` and `sendUtxo` from app/src/wallet/send.ts
(its line 101). The test mode must be decided in the preferences and
the screens, not inside those two functions, or the recorded Dogecoin
main-network demonstration (docs/THREAT_MODEL.md, 7.5) stops working.

**Checks first.** The suites that read the three preferences (check-
network-scope, check-btc-signet, check-spl-tokens and check-doge use
screen-parts; their marks were not counted one by one here); the
banner's checks of slice 12.

**Risk.** High for a preference migration: a wrong reading of a stored
choice sends on the wrong network. Each mixed stored state gets a
fixture and a check.

**Emulator.** The switch and its marks on the real wallet only if
docs/DEVICE_STATE.md allows changing its networks (I did not read it);
the first launch after the update with each mixed stored state only
on a throwaway wallet in the development build. No send on a main
network.

#### Amendment 2.4 Decision 5: one layout for every confirm of a payment

**For a user.** Every confirm screen shows, in this order: a summary
("You send 0.0001 test ETH to … on Ethereum Sepolia, from your smart
account"; "You receive …" where something comes back), the fee and
total, the warnings that ask for an answer, a closed "Details" section
(gas, gwei, EntryPoint deposit, simulation method names, provider
trust texts), then the button. A payment that fails says "Not sent" on
the screen, in place, and stays there (review-flows.md FLOW-5;
review-look.md LOOK-4 and LOOK-8's error rule).

**Where the confirms are.** Send (one file of 3,206 lines for every
chain's send, regular and smart account; its confirm is drawn inline);
Swap (views still in SwapScreen.tsx, 1,338 lines, C-102); Staking,
Lend, Bridge and Handle (their Views files and the shared
`confirmStyles`, app/src/ui/confirm-styles.ts); Cold sign
(ColdSignViews.tsx, 331 lines); Multisig's co-sign review
(MultisigViews.tsx, 321 lines); the connected-app sheet's transaction
requests (WcApprovalSheet.tsx, 2,505 lines). Also money-moving and not
named by any earlier plan: SolanaTokenSendScreen.tsx (369 lines), the
session grant, the account upgrade and the revoke in Approvals.

**Pieces.** Exist: DetailRow with its two looks (detail-row-looks.ts),
NetworkBadge, SimulationOverride, ConsentSwitchRow, WarningBox (one
tone; it takes only `announce`, WarningBox.tsx line 43), Screen, Card,
confirmStyles. Missing, to be made first (36-31): `Notice` with danger
and info tones beside today's warning tone (LOOK-2; WarningBox stays
as the warning tone, 253 `<WarningBox` elements in 55 files of
app/src/screens and app/src/components by `grep -rhoE "<WarningBox\b"`
and `grep -rlE`); `ConfirmSummary`; a details disclosure (the only one
in the app is local to settings/ReadinessSection.tsx, lines 40 to 75);
`ResultView` (LOOK-8); and an amount display rule for the fee and the
total. No such rule exists: `grep -rlnE
"significant|toPrecision|maxSignificant" app/src` finds nothing. It is
the ENG-6 the plan put below its cut, needed here for the confirm only.

**Not settled by the approval.**
- V: which lines may go behind "Details". My rule: nothing that asks
  for an action or names a risk to funds, keys or privacy is ever
  folded; the reviewers propose a list per screen and anything they
  propose to fold that is a warning today is asked first.
- V: rounding. The amount that leaves is never rounded; the fee and
  total may be shortened to six significant digits only rounded up,
  with the exact figure on tap. Rounding a total down is asked first.
- R: the summary sentence of each flow, in English and Spanish (an
  unreviewed draft, H-02).
- R, the CTO deciding: whether Handle, Multisig's co-sign, the session
  grant, the account upgrade, Approvals' revoke and Solana token send
  join. I would include Solana token send and Handle (each sends
  money), and leave the session grant to decision 8.
- Questions already with the Chairperson meet this layout: Q-43 (the
  first-time note on a smart-account review) and the line about a
  replaced operation (architect-part2.md, decision 5). Each keeps its
  present answer.

**Checks first.** The flow records of 36-8 to 36-13 (and of Swap,
check-swap-flow's 65 scenarios) hold the steps while the views
change. Send's flow must first be separated from its layout (new slice
36-30; the plan has none, though phase 35's architect placed it "phase
36, after decision 5", architect-part2.md section 4). Send's 66 wiring
pins and its safety checks in 32 suites are converted over the new
parts. The sheet is split first (36-14).

**Risk.** Highest of the decisions: every flow that moves funds. A
warning lost in the move, a wrong source or amount in the summary, a
failure that no longer stops a second press of the button.

**Emulator.** Forms and reviews of every flow on the real wallet in
Expo Go, in English, Spanish, the dark theme and at large text; sends
of the smallest test amounts only where the CTO wants them and
docs/DEVICE_STATE.md says the coins are there; the in-place failure on
a throwaway wallet in the development build (a payment it cannot pay).

#### Amendment 2.5 Decision 3: Home rebuilt (after a mock-up)

**For a user.** Each chain card has a row of buttons, Send, Receive,
Activity and Swap where offered (LOOK-1, FLOW-3); the card tap still
opens Receive; the fifteen text links (34 `navigation.navigate(` calls
in HomeScreen.tsx, `grep -c`) move to a grouped list, on Home or on a
"More" screen (the mock-up decides); an Inbox bell with its count
beside the Settings gear in the header (App.tsx lines 349 to 357; the
gear is a "⚙︎" character with `hitSlop={8}`); icons drawn instead of
characters (LOOK-9); notes no longer styled as links (LOOK-12); a
"Waiting" card when something is pending; "Needs setup" on an entry
that cannot run yet. ACC-9 (the tools row's reserved height,
`TOOLS_ROW_HEIGHT`, HomeScreen.tsx line 102) disappears with the row,
so it moves here from 36-22.

**Files.** HomeScreen.tsx (1,446 lines); its parts under
app/src/screens/home/ so that screenParts sees them; App.tsx (the
header); a new route if "More" is chosen; navigation.ts.

**Pieces.** Exist: Card, Screen, FundsMark, NetworkBadge. Missing:
`ActionBar`, `ListRow` (from 2.1), `Icon` (react-native-svg 15.15.4 is
already a dependency, app/package.json line 48; used today only by
ReceiveScreen.tsx), `TextLink`, `Tag`, `CoinBadge`.

**Not settled.** V, by the mock-up: list on Home or a "More" screen;
the four actions; the bell. R: icon set, sizes, wording. Each link's
visibility rule (the swap, handle, upgrade, watch-only and multisig
gates) moves unchanged: a safety rule, not a choice.

**Checks first.** check-home (941 lines) and the 74 Home wiring pins
in 13 suites; the safety checks among the 19 suites that name
HomeScreen are rewritten over app/src/screens/home/.

**Risk.** Medium: Home moves no money, but its gates decide which
account can reach a signing route; the route gate behind them stays
(CONTRIBUTING.md's example).

**Emulator.** The real wallet: every account kind it holds (the
accounts of H-21 included), light and dark, Spanish, font scale at the
largest, TalkBack's order.

#### Amendment 2.6 Decision 6: the smart account on Home, and one "Pay from" choice

**For a user.** Under each EVM account on Home, a second row for its
smart account with its short address and balance (and "Not deployed
yet" before its first operation); every money form starts with one
"Pay from" choice showing both accounts and their balances (FLOW-1
items 1 and 2), and the form shows what is available (FLOW-6, moved
here from 36-24). The account switcher shows the smart account as a
sub-line (FLOW-13's last part).

**Where the choice is today: six switches with four names**, read in
the code: Send ("Send from smart account", SendScreen.tsx line 2737),
Swap ("Swap from smart account", SwapScreen.tsx line 1013), Staking and
Lend ("Use the smart account", StakingScreen.tsx line 989,
LendScreen.tsx line 801), Bridge ("Send from the smart account",
BridgeScreen.tsx line 1129) and Cold sign (`coldAa.switch`,
ColdSignScreen.tsx lines 1250 to 1260). FLOW-1 names Handle; Handle
has no switch: its path is decided by which account owns the name
(HandleScreen.tsx line 137, `path: 'eoa' | 'aa'`). Cold sign is not in
FLOW-1's list.

**Pieces.** Exist: `loadSmartAccountAddress` (used in ReceiveScreen,
NftsScreen and SendScreen) and `getSmartAccountAddress`; NetworkBadge.
Missing: a `PayFrom` picker; a balance read of the smart account on
Home (Home makes none today).

**Not settled.** V: the default source when a form opens (today every
switch starts off, that is, the regular account; I would keep that,
and never remember a last choice silently); whether a smart account
that is not deployed is offered as a source. R: the wording.
Outside the decision as worded, and I propose them for later: the NFT
gallery and Approvals listing the smart account too (FLOW-1 item 3:
new reads for a second address) and the glossary line shown once
(item 4, R if wanted).

**Checks first.** The six flows' records must hold the source as a
distinct input (36-8 to 36-13 below); a mutation that hands the step
the other source must fail. Home's checks after 2.5.

**Risk.** High: it decides which account money leaves from in every
flow. Privacy: Home would read the smart account's balance at every
load; docs/PRIVACY.md line 178 already says the history indexer
receives "your smart account's address"; whether its node-endpoint
row covers this read was not checked.

**Emulator.** Home's row and each form's choice on the real wallet;
one smallest test send from each source where the CTO wants it.

#### Amendment 2.7 Decision 7: the first run and the backup (after a mock-up)

**For a user.** One term, "recovery phrase" (Welcome's
`welcome.intro` is the one line of en.ts with "seed phrase", line
2706; 109 lines say "recovery phrase", `grep -c`); a step that reveals
the words on a tap; a stronger check than today's two positions with
three choices each (ConfirmBackupScreen.tsx, `makeQuiz`, lines 23 to
35); the chosen word marked by more than colour (ACC-3, moved here
from 36-22 because the quiz is rebuilt); one screen after the backup
showing the regular account and the smart account side by side.
ACC-2 (the word grid, `WordGrid`, app/src/components.tsx lines 90 to
143) stays in 36-22: the piece survives the rebuild.

**Files.** WelcomeScreen.tsx (75 lines), BackupScreen.tsx (77),
ConfirmBackupScreen.tsx (168), ImportScreen.tsx (143),
components.tsx's WordGrid, i18n/en.ts and es.ts.

**Pieces.** Exist: Button (with `selected`), WordGrid, WarningBox,
Screen. Missing: none required beyond 36-31's Notice.

**Not settled.** V, by the mock-up: the form of the check (three
positions of six choices, or three typed words); the reveal step; the
screen after the backup. The search for used accounts after an import
(FLOW-11's fourth part) is a new function (section 5) and I propose it
out of phase 36.

**Checks first.** Few suites read these screens (Welcome 2, Backup 2,
ConfirmBackup 0, Import 3): the rebuild must add checks of its own,
not only convert: the capture block stays on each screen; the quiz's
positions are distinct and its decoys never equal the answer; the
phrase is never written to a log or a store by the new steps.

**Risk.** Handles keys. The quiz uses `Math.random` today
(ConfirmBackupScreen.tsx line 31); a stronger quiz should keep the
choice local and draw nothing from the network.

**Emulator.** Only a new throwaway wallet in the development build.
BackupScreen.tsx (line 26), ConfirmBackupScreen.tsx (line 55) and
ImportScreen.tsx (line 31) call `usePreventScreenCapture`, so a
screenshot of them is blank. How the pass sees them is not settled
(section 7); whatever it reads of the screen contains the phrase, so
the wallet is treated as exposed from the start, as the plan's rule
3.3 already says.

#### Amendment 2.8 Decisions 8 and 10, which stay out

Decision 8, templates for session grants (FLOW-10): the session and
recurring-payment forms would offer ready-made grants ("let this app
spend up to N of a token per day until a date") instead of a raw
target, selector and limit. The templates are grants the wallet
proposes that no screen offers today, so it is a new function, and it
changes how a grant over the account is made by default. It rebuilds
SessionsScreen.tsx (3,623 lines, 17 suites), which the cleanup leaves
alone for that reason. It is planned later as new work, as answered.

Decision 10, a native Android module so that a hardware keyboard
cannot reach the screen behind a request sheet (ACC-8): a Kotlin
module on the pattern of app/modules/shiba-navigation-bar that sets
`FOCUS_BLOCK_DESCENDANTS` while a sheet shows. It works only in
development and release builds, so every check of it needs a
development build on the emulator, and it changes nothing visible. It
is native code added, not debt removed, and is planned later.

---

### Amendment 3. The mock-ups for decisions 3 and 7

**What a mock-up must show for the Chairperson to decide.** Every
state a user meets, not only the happy one; light and dark (the
palette, app/src/theme-palette.ts, has both); English and the Spanish
drafts, since Spanish is the longer; a small phone (320 dp wide) and a
common one (about 412 dp); the system font at its largest; and, as
text, the order in which TalkBack reads it. It shows no address,
balance or name of the emulator's real wallet, and no recovery phrase:
the word grid uses placeholders ("word 1"…), because the secret scan
refuses a line of twelve BIP-39 words and the page may later be
public.

**The forms weighed.**
- A static HTML page drawn with the values of app/src/theme-tokens.ts
  and theme-palette.ts, the strings of en.ts and es.ts where they
  exist and new drafts marked as drafts. Cheapest; shows every state,
  both themes, both languages and both widths side by side; makes no
  code of the app and needs no device. It does not show Android's own
  font rendering or the real keyboard, and must say so.
- The real screen built behind a development-only route in a worktree
  and captured on the emulator. The most faithful, but it builds the
  screen before the Chairperson has seen it (the approval says the
  mock-up comes first), takes the one emulator from the builders, and
  cannot capture the backup screens at all (their capture block).
- Drawings in text. Cheapest of all, but the look as a whole, which
  is what decision 3 is about, cannot be judged from them.

**Proposal.** The static page, one per decision, made by the
reviewers of the user experience on Opus as in phase 35 (reviewer A
for the flows, C for the look, B for the words, D for access, the
same split as the reviews), reading only, kept under .local/p36/
mockups/. How it is shown to the Chairperson is the CTO's choice. It
can be made beside stage 2. Estimate 6 to 10 reviewer hours each.

**Mock-up of Home (decision 3, with decision 6's row), from FLOW-1,
FLOW-3, FLOW-13 (its smart-account sub-line), LOOK-1, LOOK-6, LOOK-9,
LOOK-10, LOOK-12, ACC-9 and ACC-10. Frames:**
1. Home, Account 1 on Ethereum Sepolia: header with the account
   switcher, the Inbox bell with a count, the gear at 48 dp; the
   Ethereum card with balance and fiat, the action bar (Send,
   Receive, Activity, Swap), the regular account row and the smart
   account row (decision 6), token rows.
2. The same, scrolled: Bitcoin, Dogecoin and Solana cards with their
   action bars and the main-network marks of slice 12.
3. The tools, alternative A: a grouped list on Home ("Smart account
   and tools": Account, Assets, Apps, Demonstrations, then Portfolio,
   Price alerts, Inbox, Risk overview).
4. The tools, alternative B: a "More" screen with the same groups, and
   Home with one "More" entry per EVM account.
5. States: balances loading; a balance that could not be read; no
   tokens; Hide amounts on; a "Waiting" card for a pending send; an
   entry marked "Needs setup" (Swap without a key).
6. Other accounts: a watch-only account, a multi-signature account, an
   imported key; Base Sepolia, where Swap is not offered.
7. The smart account not deployed yet ("Not deployed yet; it deploys
   with its first send").
8. The account switcher with the smart account as a sub-line.
9. Frames 1 and 3 or 4 in the dark theme.
10. Frames 1 and 3 or 4 in Spanish.
11. Frame 1 at 320 dp wide and at the largest font, showing how the
    action bar wraps.
12. The TalkBack order of frame 1, as a numbered list.
13. The test-network banner at the bottom, in its present form and in
    test mode (2.3), so the two are judged together.

**Mock-up of the first run and backup (decision 7), from FLOW-11,
WORD-2 (the term), ACC-2, ACC-3 and LOOK-8's states. Frames:**
1. Welcome: create or import, with "recovery phrase".
2. Backup before the reveal: what the words are for, who must not see
   them, a "Show the words" button.
3. Backup revealed: twelve placeholder words in the grid, each "Word
   n: …" as one spoken element; at the largest font in one column
   (ACC-2).
4. The check, alternative A: three positions, six choices each, the
   chosen one marked with a check mark and a spoken "selected".
5. The check, alternative B: three typed words.
6. The check failed, and passed; "Confirm" disabled with its reason.
7. After the backup: the regular account and the smart account side
   by side, one sentence each.
8. Import: the phrase field; a wrong word; a wrong count; done.
9. If the Chairperson wants it later (a new function, section 5): the
   offer to add accounts found in use after an import, drawn only as
   a marked alternative.
10. The Settings reveal of 24 words, which shares the grid.
11. Frames 3 and 4 in the dark theme, in Spanish, at 320 dp and at
    the largest font.
12. The TalkBack order of frames 3 and 4, as numbered lists.

---

### Amendment 4. The amended order

#### Amendment 4.1 The twenty-five slices

| Slice | Mark | How, and why |
|---|---|---|
| 36-1 flow trace | Unchanged | Done (1d3a53a) |
| 36-2 reach checks | Unchanged | In work |
| 36-3 engine tests type-checked | Unchanged | In work |
| 36-4 constants, 222 | Unchanged | |
| 36-5 app lock's 65 | Unchanged | |
| 36-6 prompts outside the vault | Unchanged | |
| 36-7 the vault's prompt tables | Unchanged; now approved (Q-45, H-24) | The check the answer names |
| 36-8 to 36-13 the six flows | Changed (below) | 6 to 12 hours added in all |
| 36-14 the connected-app sheet | Changed: its shared frame is the place 36-35 gives the confirm layout | Prerequisite of 36-35 |
| 36-15 the wallet provider | Unchanged | |
| 36-16 the envelope reader | Unchanged | In work |
| 36-17 to 36-21 | Unchanged | Touch no view |
| 36-22 access | Changed: ACC-3 to 36-41, ACC-9 to 36-39 | 10 to 15 hours (was 12 to 18) |
| 36-23 words | Unchanged; WORD-9 and the one name for sessions are 36-27's | |
| 36-24 flows | Changed: FLOW-12 to 36-27, FLOW-6 and FLOW-13's sub-line to 36-40, FLOW-18 to 36-29, FLOW-15 to 36-42; FLOW-8 also covers Send after 36-30; FLOW-14 after 36-29 | 18 to 26 hours (was 22 to 32) |
| 36-25 look | Changed: Notice tones and ResultView to 36-31; TextLink, CoinBadge and LOOK-12 to 36-38 and 36-39; C-96's gutters to 36-28 | 10 to 16 hours (was 16 to 24) |

**What changes in 36-8 to 36-13 now that the views will be rebuilt.**
Each flow is still separated from its layout first. The flow module
and its record of scenarios are what make the rebuild of the views by
36-32 and 36-33, and the source choice by 36-40, safe: the views
change, the record of the steps does not. In each:
- The Views file is still not restructured, and no cosmetic change is
  made to it (C-90 and C-96's values for these views wait for the
  rebuild).
- The paying account enters the flow as one input with two distinct
  values (regular, smart), so that 36-40 replaces the switch without
  touching a step; the record has scenarios for both sources, and a
  mutation that hands a step the other source must fail.
- Every message the hook presents goes through one injected presenter,
  not `Alert.alert` directly; Swap's hook calls `Alert.alert` itself
  (twelve lines in app/src/screens/swap/useSwapFlow.ts, `grep -c`), so
  36-33 does the same for Swap. 36-34 then changes only the presenter
  to show a failure in place.
- The values a review shows (what leaves, what arrives, the fee, the
  warnings) are handed to the views as one object from the hook, so
  that ConfirmSummary reads them.
- Handle (36-10) and Multisig (36-13): if the CTO leaves them out of
  decision 5, their views are not rebuilt; their split is still worth
  it for FLOW-8 (Back) and for the record.
Estimate: 1 to 2 hours more per slice.

#### Amendment 4.2 The new slices

Each: files; prerequisites; estimate (builder hours, an estimate);
what shows sameness or that only the intended thing changed; what a
user sees; the emulator; the risk.

**36-26. Settings' checks made ready for an index.** check-settings-
split's rules 1 and 7 replaced by rules over sections (each drawn once,
each handed the same props); `composedText` able to read a sub-screen;
C-93's unmarked checks decided; the safety checks of check-wipe-check
and check-settings-protection asked over parts that may live in
several sub-screens. No code of the app changes.
- Files: app/scripts/check-settings-split.mjs, screen-parts.mjs, the
  15 suites with Settings wiring pins.
- Prerequisites: none; beside stage 2.
- Estimate: 10 to 14.
- Sameness: every suite passes on the tree before; each new rule shown
  by a mutant (a section drawn twice, a section dropped, a prop
  renamed).
- User: nothing. Emulator: nothing.
- Risk: a rule weakened in the conversion; each replaced rule names
  the mutant it catches.

**36-27. Decision 4: Settings as an index.** The index, the sub-screens
under app/src/screens/settings/, the routes, `SettingsSectionId`
extended to the sub-screens (FLOW-12), "Networks", one name for
sessions, the Danger zone's screen, a row reserved for the mandate's
entry (nothing drawn).
- Files: SettingsScreen.tsx, settings/*, navigation.ts, App.tsx, the
  callers of `navigate('Settings'…)`, en.ts and es.ts.
- Prerequisites: 36-26; 36-6 (SettingsScreen.tsx line 294 holds a
  prompt call 36-6 changes); the reviewers' grouping.
- Estimate: 20 to 28.
- Only the intended change: every section's own code unchanged (a
  record per section, as slice 17's); the reveal and the wipe hold
  their safety checks; the English snapshot changes only by the named
  entries (the renames).
- User: the index, the renames, links that land.
- Emulator: 2.1.
- Risk: 2.1.

**36-28. Decision 9: one side margin.** A horizontal padding in
`ScreenLayout`; one gutter token of 16; the 25 files of
`gutterForm`, Settings' stylesheet, Welcome and the two `padded`
styles.
- Prerequisites: 36-27 (Settings' stylesheet), the reviewers' answer
  on the top and bottom.
- Estimate: 6 to 10.
- Only the intended change: check-ui-containers' record updated with
  the flag that names a style change, every changed site listed, and
  no site changed but the horizontal padding.
- User: wider forms. Emulator: 2.2. Risk: low.

**36-29. The later half of decision 2: one test mode.**
- Files: 2.3.
- Prerequisites: 36-27 (the Networks screen); the Chairperson's
  answers to 2.3's four V questions; 36-16 if the preferences' store
  is one of its stores (not checked).
- Estimate: 20 to 30.
- Only the intended change: a fixture per stored state before and the
  state read after; the sends' network unchanged for every state the
  answer says is kept; send.ts's UTXO functions unchanged (the
  demonstration's import); the banner's checks updated by name.
- User: one switch; Dogecoin's card in test mode; the banner and the
  headers' suffix.
- Emulator: 2.3. Risk: high (2.3).

**36-30. Send's flow apart from its layout.** As slice 19 did for
Swap and 36-8 for Staking: app/src/screens/send/send-flow.ts and
useSendFlow.ts, a record of scenarios on flow-trace (every chain
family, both sources, the token and NFT modes, the payment request
pre-fill, every refusal, a cancelled prompt).
- Prerequisites: 36-1, 36-6.
- Estimate: 24 to 34 (3,206 lines; `type Phase` of five values at
  SendScreen.tsx line 245; 24 `setPhase(` lines, 33 `useState` lines;
  32 suites; 66 wiring pins).
- Sameness: the record unchanged; the 32 suites pass; mutations of
  each gate's order and each passed argument.
- User: nothing. Emulator: forms and reviews, real wallet.
- Risk: the most-checked screen; its pins are converted first.

**36-31. The pieces of the confirm layout.** `Notice` (danger, info,
and warning as today's look exactly), `ConfirmSummary`, a details
disclosure, `ResultView`, the amount display rule for fee and total.
- Files: app/src/ui, theme-palette.ts if a pair is added to
  check-devmode's contrast table.
- Prerequisites: the reviewers' lines (which boxes become danger or
  info; the summary sentences); no screen uses the pieces yet.
- Estimate: 16 to 24.
- Checks: check-ui-pieces' record of the new pieces; the rule that
  WarningBox draws exactly as before; the rounding rule's table
  (never rounds down; the exact figure kept).
- User: nothing yet. Emulator: nothing. Risk: low.

**36-32. Decision 5 on Staking, Lend, Bridge and Handle.**
- Prerequisites: 36-8 to 36-11, 36-31.
- Estimate: 20 to 28.
- Only the intended change: each flow's record of steps unchanged;
  the review's lines, as a list of facts per scenario, the same set
  before and after (only order, grouping and folding differ, each fold
  named); the English snapshot by named entries.
- User: the one layout. Emulator: 2.4. Risk: 2.4.

**36-33. Decision 5 on Swap, Cold sign and Multisig.** Swap's views
leave SwapScreen.tsx (C-102); Swap's hook presents through one
presenter.
- Prerequisites: 36-12, 36-13, 36-31.
- Estimate: 16 to 24. Checks, user, emulator, risk: as 36-32.

**36-34. Decision 5 on Send and Solana token send, and the failure in
place.**
- Prerequisites: 36-30, 36-31.
- Estimate: 20 to 30.
- Only the intended change: as 36-32; plus the in-place failure stops
  a second press as the dialog did (a scenario per failure kind).
- User: the one layout; "Not sent" in place. Emulator: 2.4. Risk: 2.4.

**36-35. Decision 5 on the connected-app sheet's transaction
requests.**
- Prerequisites: 36-14, 36-31.
- Estimate: 10 to 16.
- Only the intended change: as 36-32; the identity acknowledgement and
  the consent switches unchanged (36-14's caution).
- Emulator: a request of each kind seen and rejected, real wallet.

**36-36. The mock-up of Home.** Section 3. Reviewers; no code.
- Prerequisites: none; beside stage 2.
- Estimate: 6 to 10 reviewer hours. Ends with the Chairperson's look.

**36-37. The mock-up of the first run and backup.** Section 3.
- Prerequisites: none. Estimate: 6 to 10 reviewer hours.

**36-38. The pieces of Home.** `ActionBar`, `ListRow` (if 36-27 has
not made it), `Icon` on react-native-svg, `TextLink`, `Tag`,
`CoinBadge`.
- Prerequisites: 36-36 answered.
- Estimate: 14 to 20.
- Checks: check-ui-pieces' record; no screen uses them yet.

**36-39. Decision 3: Home rebuilt.** With ACC-9 gone, LOOK-12, the
bell, the grouped tools, the "More" screen if chosen.
- Prerequisites: 36-38; 36-27 (links into Networks).
- Estimate: 30 to 44.
- Only the intended change: every link's visibility rule held by a
  safety check per gate; Home's reload and refresh checks (check-
  home's findings 2 to 7) rewritten over the new parts; the English
  snapshot by named entries.
- User: the new Home. Emulator: 2.5. Risk: 2.5.

**36-40. Decision 6: the smart account on Home and "Pay from".** The
`PayFrom` piece; Home's smart-account row; the six switches replaced;
the form's available amount (FLOW-6); the switcher's sub-line.
- Prerequisites: 36-39, 36-32 to 36-34, the six flow slices, 36-30.
- Estimate: 36 to 50.
- Only the intended change: each flow's record with the source as
  input, unchanged in its steps; a mutation that swaps the sources
  fails; the default source as answered.
- User: 2.6. Emulator: 2.6. Risk: high.

**36-41. Decision 7: the first run and backup.** With ACC-3.
- Prerequisites: 36-37 answered; 36-31 (Notice).
- Estimate: 20 to 30 (without the account search).
- Checks: section 2.7's new checks; the capture block on every screen
  that shows a phrase.
- User: 2.7. Emulator: throwaway wallet in the development build only.
- Risk: handles keys.

**36-42. A warning before a send to a known burn address (FLOW-15,
Q-46, H-25).** A short fixed list (the zero address, 0x…dEaD) in the
risk checks (app/src/wallet/risk.ts); a warning that asks for a
deliberate confirmation through the existing consent row; it stops
nobody who confirms.
- Prerequisites: 36-34, so that it is drawn once, in the confirm
  layout's warnings; without priority (the answer).
- Estimate: 4 to 6.
- Checks: a send to each listed address shows it and cannot proceed
  without the confirmation; any other address does not show it;
  Spanish.
- Emulator: the review of a send to the burn contact, cancelled, real
  wallet.
- Risk: low; nothing is sent in the check.

#### Amendment 4.3 The dependency order

Read top to bottom; a line can start when everything it names is done.

1. Stage 1: 36-1 (done), 36-2, 36-3, 36-16 (in work).
2. Beside stage 1 and 2, needing nothing: 36-26 (Settings' checks),
   36-36 and 36-37 (the mock-ups, by reviewers), 36-20 (suites onto
   the harness).
3. Stage 2: 36-4 (after 36-2), 36-5, 36-6, 36-7.
4. 36-27 (after 36-26 and 36-6), then 36-28 (after 36-27), then 36-29
   (after 36-27 and the Chairperson's answers).
5. Stage 3, cleanup: 36-8 (after 36-1), 36-9 (after 36-8), 36-10,
   36-11 (after 36-8), 36-12, 36-13, 36-14 (after 36-2), 36-15 (after
   36-6), 36-17 (after 36-16), 36-18 and 36-19 (after 36-3), 36-21;
   and 36-30 (after 36-1 and 36-6).
6. 36-31 (after the reviewers' lines).
7. Decision 5: 36-32 (after 36-8 to 36-11 and 36-31), 36-33 (after
   36-12, 36-13, 36-31), 36-34 (after 36-30, 36-31), 36-35 (after
   36-14, 36-31).
8. 36-42 (after 36-34).
9. Decision 3: 36-38 (after 36-36 is answered), 36-39 (after 36-38
   and 36-27).
10. Decision 6: 36-40 (after 36-39 and 36-32 to 36-34).
11. Decision 7: 36-41 (after 36-37 is answered and 36-31).
12. Stage 4's remainder: 36-22, 36-23, 36-25 at any time after stage
    2; 36-24 after the flow slices and 36-29.

**Side by side.** No two slices that edit the same file run together.
Can run together: the mock-ups with anything; 36-26 with stage 2;
36-17 to 36-21 with any slice on a screen; 36-30 with 36-8 to 36-13
(different screens), but each flow slice touches its own screen only;
36-32 to 36-35 with each other once their prerequisites are done
(different screens; 36-31's pieces are shared and frozen first);
36-41 with 36-39 (different screens). Must not run together: 36-27
with 36-28 or 36-29 (Settings), 36-39 with 36-40 (Home), 36-30 with
36-34 (Send), and any two slices that change the English snapshot,
which are merged one after the other. One agent drives the emulator at
a time, so the emulator passes are serial whatever the builders do.

#### Amendment 4.4 The totals

| Group | Slices | Estimate (hours) |
|---|---|---|
| Stage 1, as planned | 36-1 to 36-3 | 24 to 36 |
| Stage 2, as planned | 36-4 to 36-7 | 38 to 56 |
| Stage 3, amended | 36-8 to 36-21 | 190 to 274 |
| Stage 4, amended | 36-22 to 36-25 | 46 to 69 |
| The cleanup, amended | 25 | 298 to 435 |
| Decision 4 | 36-26, 36-27 | 30 to 42 |
| Decision 9 | 36-28 | 6 to 10 |
| Decision 2, later half | 36-29 | 20 to 30 |
| Send's flow (cleanup for decision 5) | 36-30 | 24 to 34 |
| Decision 5 | 36-31 to 36-35 | 82 to 122 |
| Mock-ups | 36-36, 36-37 | 12 to 20 |
| Decision 3 | 36-38, 36-39 | 44 to 64 |
| Decision 6 | 36-40 | 36 to 50 |
| Decision 7 | 36-41 | 20 to 30 |
| FLOW-15 | 36-42 | 4 to 6 |
| The new slices | 17 | 278 to 408 |
| Everything | 42 | 576 to 843 |

Emulator passes are not in these figures, as in the plan: about one
per stage and one per flow slice, plus one per decision.

---

### Amendment 5. The rule "no new feature" and these decisions

**The rule.** Phase 36 keeps phase 35's rule: a change meant to leave
behaviour as it is shows it by the whole offline runner before and
after and by the CTO's mutations. The decisions are meant to change
what a user sees, so the rule is applied to what each decision is NOT
meant to change, and new checks hold what it is meant to change.

**How such a slice is verified.**
1. Held by records and mutations (must not change): the steps of every
   flow (the flow records of 36-8 to 36-13, 36-30 and Swap's), which
   prompt is asked before which signature with which words, which
   arguments reach each effect, which account and network a payment
   leaves from, every refusal and gate; the vault's calls; every
   section's own code when Settings becomes an index. The safety
   checks of the screens rebuilt are rewritten over the new parts and
   must still fail for the mutation each was written against; only
   wiring checks may be dropped, and the commit names each.
2. New, with checks of their own (meant to change): the order of a
   confirm (one structural rule over every confirm screen: summary,
   fee and total, warnings, details, button); the rule that nothing
   naming a risk is folded; the rounding rule; the index reaching each
   section once; the test mode moving every family together and each
   stored state read as answered; the "Pay from" choice reaching the
   step unchanged; the backup's quiz and capture block. The records of
   the look (ui-containers, ui-pieces, type-scale, the English
   snapshot) are updated only through their accept commands, each
   changed place named in the report.
3. Only the emulator can show: the look as a whole, the dark theme,
   Spanish lengths, large text, TalkBack's order and words, the
   hardware Back key, the keyboard, and the device prompt's sheet.

**Does any decision add a function the wallet does not have?**
- Decision 7, the search for already-used accounts after an import:
  yes. Nothing in app/src/wallet or app/src/screens looks for used
  account indexes today (`grep -rniE "discover|scanAccounts|gap
  limit|usedAccounts"` finds only passkey, approval and token
  discovery). It makes new network reads of addresses the user has not
  added, which also concerns docs/PRIVACY.md. It is a feature; I
  propose it out, to be put to the Chairperson with 8 and 10.
- Decision 6, FLOW-1's items 3 and 4 (the NFT gallery and Approvals
  for the smart account; the glossary line): outside the decision as
  worded; items 3 are new reads for a second address and I would put
  them with the feature work. Home's balance read of the smart account
  surfaces what exists (Send's review reads it today) and is not a
  feature, but it is a new request at every load (2.6).
- Decision 2's later half removes function in test mode (Dogecoin has
  no test network) rather than adding it.
- Decisions 3, 4, 5 and 9 add no function: they move, group and order
  what exists. Decision 3's "Needs setup" marks and "Waiting" card
  show states the wallet already knows.

---

### Amendment 6. The cut, and the start of phase 37

Phase 37 is the mandate feature in every cut below; none changes the
order of phases 36 and 37. What changes is how much of the approved
user-experience work lands before the mandate, and therefore when
phase 37 starts. The Chairperson asked to be told if the order
changes; cuts B and C add a phase 38 after the mandate for the
decisions they move.

The mandate meets the decisions here (docs/AGENT_MANDATE_FEATURE.md):
its entry in Settings, "below 'Session keys'" (section 5; the design
cites SettingsScreen.tsx lines 2690 to 2706, which no longer exist:
the file has 554 lines since slice 17, and the section is
app/src/screens/settings/SessionKeysSection.tsx, drawn at
SettingsScreen.tsx line 498); its review of 18 lines (5.2) and four
step confirms (5.4), screens that move money; its line 15, "8 USDC will
come from: Account 1 / Account 1's smart account", a "Pay from"
choice; and nothing on Home (the design never names Home: `grep -nE
"\bHome\b"` on the file finds nothing). Its screens are estimated at
20 to 28 hours of its 126 to 176 (section 14, row 8).

**Cut A: everything approved in phase 36.** 576 to 843 hours. The
mandate is built on decision 4's Settings, decision 5's confirm
layout and decision 6's "Pay from"; nothing is built twice. Phase 37
starts after all of it, 272 to 403 hours later than under the plan of
304 to 440. Phase 36 may also stall at the stop rule's first
condition (a slice waiting for a decision) while the mock-ups and
2.3's questions are with the Chairperson.

**Cut B: a smaller phase 36.** The amended cleanup, decisions 4, 9 and
the later half of 2, FLOW-15 drawn on today's confirms, and the two
mock-ups: 298 to 435 plus 36-26 to 36-29 (56 to 82), 36-36 and 36-37
(12 to 20) and FLOW-15 (4 to 6): 370 to 543 hours. Decisions 5, 3, 6
and 7 and Send's flow split go to a phase 38 after the mandate. The
mandate's review and four step confirms are built on today's look
(DetailRow, confirmStyles, WarningBox) and rebuilt in phase 38, and
its source line becomes "Pay from" then: about 8 to 14 hours built
twice (my estimate). FLOW-15 would be drawn twice as well (2 to 3
hours).

**Cut C: B plus decision 5.** B with 36-30 to 36-35: 476 to 699
hours. Decisions 3, 6 and 7 go to phase 38 (36-38 to 36-41, 100 to 144
hours), their mock-ups having been seen during phase 36. The mandate is
built on the index and on the confirm layout; only its source line is
rebuilt by decision 6 (2 to 4 hours). Phase 37 starts 172 to 259 hours
later than under the plan.

**My recommendation: C.** The mandate's review is where a user gives
an agent money, and its four step confirms each move money; building
them once on the confirm layout is worth more than any other saving
here, and decision 5 rests on cleanup that phase 36 does anyway (the
flow splits). Home, "Pay from" and the backup each wait on a mock-up
and an answer, touch the mandate in one line at most, and would hold
phase 36 open while they wait. The cost of C is that decisions 3, 6
and 7, which the register's recommendation placed in phase 36 and the
Chairperson agreed to, move to a phase after the mandate; the CTO
tells the Chairperson so before it is done. If the Chairperson prefers
the decisions before the mandate, A is the plan and nothing is built
twice.

---

### Amendment 7. What I could not settle

- How an emulator pass sees the backup, confirm-backup and import
  screens, whose `usePreventScreenCapture` makes screenshots blank: I
  do not know from this repository whether Android's secure flag also
  hides them from the accessibility tree that a pass could read; if it
  does not, what the pass reads includes the phrase.
- Whether 36-2, 36-3 and 36-16, not in main, landed as the plan
  describes; I planned as if they did.
- Whether the preferences of PrefsContext.tsx are one of the 20 stores
  36-16 converts (36-29's prerequisite).
- The suites that pin the three network preferences, mark by mark:
  named, not counted.
- What docs/DEVICE_STATE.md allows for switching the real wallet's
  networks (not read; the pass's brief reads it).
- Whether docs/PRIVACY.md's node-endpoint row covers a balance read of
  the smart account on Home (line 178 covers the history indexer).
- Which confirms decision 5 covers beyond those phase 35's architect
  named (Handle, Multisig's co-sign, Solana token send, the session
  grant, the upgrade, Approvals' revoke): the CTO's decision; my
  estimates include Handle, Cold sign, Multisig and Solana token send.
- Where 2.3 sits in the order: the Chairperson's order names 4, 9, 5,
  3, 6 and 7 and not the later half of 2; the place after 36-27 is
  mine.
- The four questions of 2.3 and the V items of 2.1, 2.4 and 2.6: not
  settled by the approval as I read it.
- Whether the Chairperson's approval of decision 7 was meant to include
  the search for used accounts; I read it as a new function.
- The count of app suites: AGENTS.md gives 93 app suites; there are 95
  files check-*.mjs; I did not read scripts/ci/suites.mjs to
  reconcile them.
- WarningBox's spread: I count 253 elements in 55 files of
  app/src/screens and app/src/components; the plan (2.5) says 56 files
  and the look review 251 uses, at older commits; the difference was
  not traced.
- The hours: every figure is an estimate; no measured builder hours
  exist to calibrate them, and the decisions' slices change what is
  seen, which phase 35 did not measure either.

## The opening (2026-12-28)

Phase 35 closed on 2026-12-28 and its last commits were pushed (below).
Under the two messages quoted at the head, PHASE 36 IS OPEN since
2026-12-28 as a further iteration of the cleanup. The CTO's reading, and
the limits:

1. The rules of phase 35 hold: no new feature; a change meant to leave
   behaviour as it is shows it by the whole offline runner before and
   after and by mutations of the CTO's own; the key vault is not
   restructured; no dependency is upgraded; nothing cited as evidence is
   removed; test networks only; the limits of phase 31 as AGENTS.md
   keeps them.
2. THE COMMITS OF PHASE 36 ARE NOT APPROVED FOR PUSHING. The
   Chairperson's answer of 2026-12-27 named phase 35 (H-05); phase 36's
   commits stay local until the Chairperson says they may be pushed.
   This file is such a commit.
3. The phase is the cleanup alone until the Chairperson answers where
   the mandate feature goes (Q-44); the CTO prepares order (a), the
   cleanup first. Nothing of the mandate feature is built in this phase
   without that answer.
4. The phase begins with what needs no decision: stage 1 (slices 36-1 to
   36-3) and, beside it, the slices the plan marks as parallel. Slice
   36-7 waits for Q-45, the proposal FLOW-15 for Q-46, and the screens
   that the decisions of Q-02 would rebuild are not split.
5. Changes to what a user sees follow the standing answer of 2026-12-26:
   the reviewers' proposals are made and reported afterwards, and a very
   significant one is asked first.

**What the CTO checked of the plan, and what it did not.** Checked at
the code on 2026-12-27: the line counts of the connected-app approval
sheet, SwapScreen.tsx and aa.ts; the ten places of "although the
pre-flight simulation failed"; that scripts/ci/run.mjs lints and
type-checks the app only; the two tables of prompt sentences in
storage.ts and, at the installed expo-secure-store 57.0.4, that a prompt
sentence is passed on as the title of the system prompt and nowhere else
in the two files the plan names. Not checked: the other counts of
section 2, the reading of each of the six flows, and every estimate.
Each slice's brief has its builder confirm the counts it acts on first,
as phase 35 learned to (its closing status, stage 1, item 1).

**Where the CTO departs from the plan.** In nothing yet. Two of its
statements are the CTO's to decide and are decided so: the Spanish
system prompts of slice 36-6 are made under the standing answer and
reported, as the architect reads it; and the renaming of buttons in
slice 36-23 is looked at word by word before it is made, and a renaming
of something users rely on is asked first.

## The twelfth push of phase 35 (2026-12-28)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `7040fd0..96e8419` at 03:59 UTC on 2026-12-28 (two
commits, documents only: 32c8162, the records of the eleventh push and
of the passes p35-emu5 and p35-emu6; 96e8419, the closing status of
phase 35 and the index of phases). It is recorded here because phase
35's record was closed by the second of them. The checks before the
push, all on 96e8419: the whole offline runner in the main checkout, ALL
GREEN (engine 1,636; app 17,021 across 93 suites; repository suites
3,656 across 21; 123 steps, 2 skipped; 327 s); the secret scan of each
of the two commits' whole trees, clean (865 files each); the CTO's own
search of the 606 added lines and the 59 lines of the two messages for
pairing links, session keys, API keys, uuid-shaped strings, runs of 64
hex characters, long URL paths, paths under the secrets folder, the
user's name and address and the private matter of H-04: nothing but one
line with 64 hex characters, the hash of the one payment of pass
p35-emu6, which is public on the test network; no commit from before the
rebuild of 2026-12-26 reachable from main. CI on the pushed commit
completed with success (Linux), seen at 04:10 UTC.

With this push every commit of phase 35 is on origin. No commit of phase
36 is pushed (point 2 above; Q-47).

## Entries

### p36-s1 (2026-12-28): the flow trace made general (stage 1, slice 36-1; commit 1d3a53a)

One builder on Opus, under a brief of the CTO, in a worktree of its own;
two patches, the second after the CTO's review. No file under app/src is
changed.

**What it is.** app/scripts/swap-trace.mjs, which runs the Swap screen
under Node, is split. The general part is the new
app/scripts/flow-trace.mjs: the stand-in React, the loader (the screen's
file, its folder and the stand-ins come from a table; an import without
a stand-in is still refused), the naming of state, the reading of the
tree and the runner of scenarios. swap-trace.mjs (868 lines before, 519
after) is Swap's table on it, with the exports it had. Two pieces are
new: `recordArguments()`, fakes of effects that record every argument a
step passes, asked for by the effect's name and a path; and
`confusableProblems()` with `scenarioConfusableProblems()`, the rule
that a world gives different values to the roles a step could pass in
place of one another, declared by kind (address, endpoint, amount, chain
id), with a list of pairs that are alike on purpose, each with its
reason. The helper has a suite of its own, check-flow-trace.mjs (123
checks), built on a small made-up screen held in memory
(flow-trace-probe.mjs) and on forty broken copies of the helper, each of
which must be caught by a row that holds on the real one.
check-swap-flow.mjs runs the probe's rows first (54 checks, "the
helper's rule: …") and stops with a named line before the record when
one fails.

**A finding the rule made.** Swap's world failed the new rule in two
pairs: the "other network" of three scenarios had the id the wallet's
EVM key is kept under (eip155:1), and the quote's gas equalled the fee
estimate's gas (250000). Both are repaired in the world (Base Sepolia's
id; 260000). The record does not change by a byte, which also shows that
it never saw those two values.

**What the CTO verified.** The functions moved are identical to the old
ones by text, compared by name with a script, but for the screen and the
table passed as parameters (`createWorld`, `loadScreen`, the runner).
The CTO's own record of the 65 scenarios (every trace and every element
of every view, written by a script of the CTO from the tree before and
from the tree after) is the same 1,267,293 bytes. app/scripts/fixtures
and app/src are untouched. Eighteen mutants of the CTO's own, in two
rounds. On the first patch fourteen failed by a named line, one of them
(the scenario's world laid under the table's defaults) through Swap's
record only and not in the helper's own suite; three were not shown
caught (children kept by name and not by place, and a button title that
two buttons carry being pressed, both passed; an inherited property read
as an option by the recorder, whose anchor collided with one of the
builder's and was answered "not built"); the eighteenth is the prepared
fee, below. The builder added rows and mutants for those four rules; on
the second patch seventeen of the eighteen fail by a named line. Three
of them were run on the tree before as well. The whole offline runner on
the tree, alone: ALL GREEN (engine 1,636; app 17,198 across 94 suites;
repository suites 3,656 across 21; 124 steps, 2 skipped; 524 s). The
secret scan and the private-matter search of the patch: clean.

**What the builder found about the tree before.** Of seventeen mutations
of the stand-in React, the old check-swap-flow caught six, let eight
pass with all 184 checks, and ended on three without a named line (two
aborts, one uncaught error). The plan's sentence that such mutations
"must fail it as before" assumed more than was true. All seventeen now
fail both suites by named lines.

**Left open.** - THE RECORD DOES NOT SHOW THE PREPARED FEE. The
eighteenth mutant (the prepared fee 21 changed to 22) passes both
suites, on the tree before as on the tree after: the review's fee lines
are text that is neither a header nor a button, the prepared object is
shown in the trace by a tag, and the builder read that no row of
check-swap-flow's third section holds the fee's passage to the review. A
limit of the record from slice 19 of phase 35, found now (C-102). -
Where the stand-in React differs from React, read by the builder at the
installed renderer (React 19.2.3): React runs every cleanup of a commit
before every new effect, the stand-in runs them effect by effect; React
does not render for a set of the same value, the stand-in does. And from
the helper's code: a child is never unmounted and keys are ignored;
there is no useReducer, useContext or useLayoutEffect (a screen that
imports one is refused). Left as they are, since changing one changes
every record; a flow that depends on one of them needs it first (C-79).
- The runner finds a button by its title, a field by its id and a switch
by its label among elements named Button, TextField, Switch and Text: a
screen that draws its own pressable rows needs a step of its own. -
Swap's world has one account and one endpoint, so the record cannot tell
the address a transaction was prepared for from the owner, or the
quote's endpoint from the session's; the third section of
check-swap-flow holds those with distinct values, and its fakes were not
moved onto `recordArguments()`. - The builder reports that ESLint run by
hand finds an error in check-swap-flow.mjs that the runner's lint step
does not report, and concludes that the step does not lint app/scripts;
not checked by the CTO. - A slip of the builder, reported by it: one
run's output was redirected to a file in /tmp, against its brief, and
deleted at once.

### The Chairperson's answers of 2026-12-28

After the opening the CTO told the Chairperson what waited for them,
each with the CTO's recommendation as the register held it: Q-47 (may
phase 36 be pushed: yes, after the same checks), Q-44 (where the mandate
feature goes: phase 37, after a phase 36 that is the cleanup alone),
Q-45 (may the key vault's prompt sentences read the string table: yes),
Q-46 (a confirmation before a send to a known burn address: yes) and
Q-02 (the decisions on the user experience still open; each taken before
stage 4 saves rework). The Chairperson answered, word for word:

"your questions waiting on me: / Q-47: approved for phase 36 assuming
all pre-push checks are complete / Q-44: approved to begin phase 37
then, please inform if status changes / Q-45: think your recommendation
works here / Q-46: yes if easily identifiable warn user seems like a
good feature though not absolutely necessary for MVP / Q-02: all make
sense to me, agree with your thoughts on ordering too"

(The strokes stand for the line breaks of the message.) The CTO's
reading, told to the Chairperson in the same conversation before
anything was done on it:

1. Q-47. The verified commits of phase 36 may be pushed after the
   pre-push checks recorded with every push, as those of phases 32 to 35
   (H-05).
2. Q-44. Order (a): phase 36 stays the cleanup alone, and the mandate
   feature is phase 37, which may begin when phase 36 closes without
   being asked again. Until then only its plan is prepared; nothing of
   it is built during the cleanup. The Chairperson is told if that order
   changes. The conditions of H-12 stand: Ethereum Sepolia, no main
   network, and no module on any account of the emulator's real wallet
   until a plan of the build says how it is tested (H-23).
3. Q-45. Yes: the two tables of prompt sentences in
   app/src/wallet/storage.ts may read the string table, with the check
   the recommendation names (every operation of the vault passes the
   same key names and the same options before and after and, in English,
   the same sentence). Nothing else of the vault's file changes; the
   rule that the vault is not restructured stands. Slice 36-7 goes ahead
   in its place in the order (H-24).
4. Q-46. Yes: a warning that asks for a deliberate confirmation before a
   send to an address on a short fixed list of known burn addresses,
   which stops nobody who confirms. It is not needed for a first release
   and has no priority over the rest of stage 4 (H-25).
5. Q-02. The later half of decision 2 (one test mode for every chain)
   and decisions 3 to 10 are approved, in the order the CTO recommended
   (the register's row, and p35-0b of docs/phases/phase-35.md):
   decisions 4 and 9 first; then 5, 3, 6 and 7, decision 6 after 3 and
   5; Home (3) and the first run and backup (7) each after a mock-up,
   which is shown to the Chairperson before the screen is built;
   decisions 8 and 10 are new work, not part of the cleanup, and are
   planned later. NOT TAKEN AS ANSWERED: whether the five status words
   of the review of the words replace the present ones. The register
   held no recommendation of the CTO for it, the architect of phase 35
   read it as very significant, and "refused" stays by H-17; the present
   status words stay until the Chairperson says otherwise (H-26).

**What this changes in the plan.** The plan above was written with these
questions open. Section 4 of it lists what each decision would block or
undo: with decision 5 approved, the views of the six payment flows, of
Swap and of Send's confirm are to be rebuilt on one layout, so splitting
them as they are would be undone; with decision 4, Settings becomes an
index of sub-screens; with decision 6, the choice of the paying account
becomes one piece. The CTO has the plan amended by an architect before
stage 3's slices on those screens begin: where decisions 4, 9, 5, 6 and
the later half of 2 go among the twenty-five slices, what of stage 3
changes, when the two mock-ups are made, and what of it is too large for
this phase. Stage 1, the words of stage 2 and the slices that touch no
view (36-16 to 36-21) are not affected and go on.

### p36-s2 (2026-12-28): two blind spots of the reach checks, and the styles without a font size (stage 1, slice 36-2; commit e407297)

What was built, by a builder on Opus in a worktree of its own, in two
patches (the second after the CTO's review of the first): three
additions to the checks, and no change to any file under app/src.

1. A value a function makes. The helper that follows calls across the
   app's files (app/scripts/source-query.mjs) took a name read from the
   value of a call for a leaf. `contextValueOfHook` now also resolves a
   function called with no arguments whose single return is an object
   literal written in it, with no spread, to the function that literal
   names. `useI18n` and `createDefaultEndpointResolver` are such
   functions. The reach checks therefore follow the endpoint resolver's
   closures now. The list of the places the checks cannot see into
   (app/scripts/fixtures/blind-spots.json) loses fifteen entries and
   gains sixty-three, all of them in src/config/endpoint-probe.ts (the
   members of its cache and in-flight maps, the fetch function it is
   handed, `response.text`, `resolve`, `now`), each read by the builder;
   the CTO read the resolver's closures.
2. An element inside a component of its own file. `parentElement(el, {
   throughLocal: true })` looks through a component of the same file
   that takes its children by name and places them exactly once, up to
   eight wrappers deep, and otherwise answers the wrapper marked opaque
   with the reason (children placed twice or not at all, used in another
   way, props handed on whole, no props, a rest element, a component
   that wraps itself). `localWrapper(rel, tag)` is exported. The check
   that each main-network mark is said in its card's accessible label
   (check-network-scope's `labelledAround`) uses it, and takes an opaque
   parent for not labelled.
3. The styles that set no font size. check-type-scale gains a sixth
   rule: every entry of a StyleSheet.create without a font size, in the
   75 files the type scale is finished in, is held as source text to a
   record (app/scripts/fixtures/type-scale-styles.json: 255 styles in 58
   files).

What the CTO verified, on the first patch and again on the second
applied to main at 1d3a53a:

- The staged secret scan was clean and the search for the private matter
  of H-04 found nothing, in the patches and in the message.
- A probe of the CTO's own with eleven shapes of a made value: each was
  resolved or listed, except a member assigned after the value was made
  (`thing.go = other`), which is not seen. The same holds, and held
  before, for an object literal kept in a const, and no file of app/src
  assigns a function in that way; the helper's header and the list's
  header now say so.
- Seven mutants of the CTO's own in the app's code (a device-prompt name
  and a signing name called inside two of the resolver's closures; a
  mark moved into three kinds of local wrapper on Send, Receive and
  Home; two styles without a font size changed by one value): each is
  caught on the tree after by the named line of its rule, and none by
  the checks of the tree before, which showed only lines saying that a
  builder's mutant could no longer be planted.
- A reading of the styles of the CTO's own, by text and brace matching
  with no TypeScript parser: 75 files, 255 styles without a font size,
  identical to the record's 255.
- Seven mutants of the CTO's own in the helper's new code. On the first
  patch three were caught by named rows, two changed nothing a row could
  see or collided with an anchor of the builder's, and two passed: the
  order in which the uses of nested wrappers are kept, and a rest
  element named `children` taken for the children. The second patch adds
  a row and a mutant for each. On the second patch six of the seven are
  caught by named rows; the seventh moves an anchor of the builder's
  mutants and fails only for that, which shows nothing either way.
- The whole offline runner, alone, on main at 1d3a53a with the second
  patch: ALL GREEN; engine 1,636; app 17,243 across 94 suites (2
  live-only skipped); repo suites 3,656 across 21; 124 steps passed, 2
  skipped; 412.8 s. Three suites changed their counts against the run
  before: check-network-scope 50 to 51, check-source-query 334 to 369,
  check-type-scale 161 to 170. The trees of app/ and scripts/ committed
  on main equal the ones the runner ran on.

What it answers in the register: the two sentences slice 4 of phase 35
left in C-83 (`useI18n` not followed; an element wrapped by a local
component not resolved), and the sentence of C-79 on the styles without
a font size.

What it leaves, as limits and not as work planned: a member assigned
after a value was made is not seen; `useFieldLabels` stays a leaf (four
entries of the list); rule 6 does not hold inline styles, styles a
function builds, or the values of the tokens a style names; the
sixty-three new entries of the list were read, not followed. The
builder's statement that the runner's lint step does not lint
app/scripts is the builder's inference and was not checked.

### The plan amended for the answers of 2026-12-28 (p36-amend)

On 2026-12-28 an architect (a subagent on Opus, reading only, on main at
1d3a53a) amended the plan of the phase for the Chairperson's answers of
that day. Its text is the section "The plan amended for the answers of
2026-12-28, as the architect wrote it" above, whose headings begin with
"Amendment". It changed no tracked file, ran no suite, runner, build or
emulator, used no network and opened nothing under .dev-wallet/ or
docs/private/, by its own report. Its brief is kept outside the
repository (.local/p36/BRIEF-architect-amend.md).

What it finds. The answers leave the twenty-five slices of the cleanup
standing, with changes to ten of them: the six flow slices 36-8 to 36-13
hand the paying account to the flow as one input, present every message
through one injected presenter and hand the review's values to the views
as one object, at one to two hours more each; 36-14 becomes the place
where the connected-app sheet takes the one confirm layout; and 36-22,
36-24 and 36-25 give items to the slices of the decisions. The approved
decisions add seventeen slices, 36-26 to 36-42: Settings' checks made
ready and Settings as an index (36-26, 36-27), the one side margin
(36-28), the one test mode (36-29), Send's flow apart from its layout
(36-30, cleanup that decision 5 needs and that the plan did not have),
the pieces of the confirm layout and that layout on every flow (36-31 to
36-35), the two mock-ups (36-36, 36-37), the pieces of Home and Home
rebuilt (36-38, 36-39), the smart account on Home and one "Pay from"
choice (36-40), the first run and backup (36-41), and the warning before
a send to a known burn address (36-42).

The size, in the architect's estimates of builder hours, which are
judgements and not measurements: the plan was 304 to 440; its
twenty-five slices as amended are 298 to 435; the seventeen new slices
are 278 to 408; everything is 576 to 843, about twice the phase the
Chairperson was shown. No measured builder hours exist to calibrate
these figures.

The cut. In every cut phase 37 stays the mandate feature. (A) Everything
approved is done in phase 36: 576 to 843 hours, nothing is built twice,
and phase 37 starts after all of it. (B) Phase 36 is the amended cleanup
with decisions 4 and 9, the later half of decision 2, the burn-address
warning and the two mock-ups: 370 to 543 hours; decisions 5, 3, 6 and 7
go to a phase 38 after the mandate, and the mandate's review and step
confirms are built on today's look and rebuilt then. (C) B with Send's
flow split and decision 5: 476 to 699 hours; decisions 3, 6 and 7 go to
phase 38, and only the line of the mandate's review that says where the
money comes from is rebuilt. The architect recommends C. The CTO's
recommendation is also C, for the architect's reason: the mandate's
review is the screen on which a user hands an agent money, and it should
be built once, on the layout every other confirm has. C moves decisions
3, 6 and 7 out of phase 36, where the Chairperson's answer of 2026-12-28
placed them, so it is the Chairperson's to decide (Q-48). Until it is
answered the plan is A, as approved, and only work that all three cuts
contain is begun.

What the CTO checked of the architect's corrections, by the CTO's own
commands on main at 60f9953, whose app/src is that of 1d3a53a:

- `layout.gutterForm` is named in 25 files of app/src besides
  theme-tokens.ts, on 25 lines, each `padding: layout.gutterForm`, that
  is, on all four sides. Decision 9 is therefore not a change of one
  token.
- scripts/testnet/doge-mainnet-demo.mjs imports `prepareUtxoSend` and
  `sendUtxo` from app/src/wallet/send.ts at its line 101, so the one
  test mode must not be decided inside those functions.
- SettingsScreen.tsx has 554 lines and SendScreen.tsx 3,206; no file of
  app/src contains "significant", "toPrecision" or "maxSignificant", so
  no rule for showing an amount to a number of significant digits
  exists.
- BackupScreen.tsx (line 26), ConfirmBackupScreen.tsx (line 55) and
  ImportScreen.tsx (line 31) call `usePreventScreenCapture`.
- The preferences (the key `shiba-wallet.prefs.v1`) are not among the
  twelve stores slice 36-16 moves, so slice 36-29 does not wait for it.

Not checked by the CTO: the six places of the smart-account switch line
by line (a search of the six cited neighbourhoods found a switch or the
smart account named in each, and no more was done), the counts of
sections, WarningBox elements, wiring pins and suites, and every hour
figure.

The CTO's decisions on what the amendment leaves to the CTO:

1. The confirms that decision 5 covers are those of Send, Swap, Staking,
   Lend, Bridge, Handle, Cold sign, the co-sign review of Multisig,
   Solana token send and the transaction requests of the connected-app
   sheet. The session grant waits for decision 8. The account upgrade
   and the revoke in Approvals are looked at when the pieces of 36-31
   exist; they are in no estimate.
2. The mock-ups of decisions 3 and 7 are static pages made by reviewers,
   with placeholder words in place of a recovery phrase and no address,
   balance or name of the emulator's real wallet. They are kept outside
   the repository (.local/p36/mockups/) and shown to the Chairperson
   before either screen is built.
3. The reveal of the recovery phrase and the wipe move to their
   sub-screens of Settings with exactly today's steps, dialogs, device
   check and capture block. That is a move and not a change to those
   flows, and it is reported after it is made; any change to a step is
   asked first.
4. The search for accounts already in use after an import (part of the
   reviewers' proposal behind decision 7) and the listing of the smart
   account's NFTs and approvals (part of the proposal behind decision 6)
   are new functions with new network reads. They are proposed out of
   phase 36, to be planned with decisions 8 and 10 (Q-52).

What goes to the Chairperson, each with the CTO's recommendation, in
docs/OPEN_ITEMS.md: the cut (Q-48); the four points the approval of one
test mode does not settle (Q-49); what may be folded behind "Details" on
a confirm and how a fee and a total are shortened (Q-50); which account
a payment form starts on (Q-51); and the two new functions (Q-52). None
blocks stage 1, stage 2, slice 36-26 or the mock-ups.

Not settled by anyone yet: how an emulator pass sees the three screens
that block capture, since it is not known from this repository whether
Android's secure flag also hides them from the accessibility tree; the
brief of slice 36-41 has to settle it before that pass, and whatever a
pass reads of those screens contains the phrase, so only a throwaway
wallet is used there.

### The first push of phase 36 (2026-12-28)

Under the Chairperson's answer of 2026-12-28 ("approved for phase 36
assuming all pre-push checks are complete"; H-05), the CTO pushed
`96e8419..e407297` at 05:44 UTC on 2026-12-28: four commits, dadb4ea
(the phase opened), 1d3a53a (slice 36-1), 60f9953 (the record of slice
36-1 and of the answers) and e407297 (slice 36-2). The checks before the
push, all on e407297: the whole offline runner in the main checkout, ALL
GREEN (engine 1,636; app 17,243 across 94 suites, 2 live-only skipped;
repository suites 3,656 across 21; 124 steps passed, 2 skipped; 364.3
s); the secret scan of each of the four commits' whole trees, clean
(866, 869, 869 and 870 files); the CTO's own search of the 4,738 added
lines and the 113 lines of the four messages for pairing links, session
keys, API keys, uuid-shaped strings, runs of 64 hex characters, long URL
paths, paths under the secrets folder, the user's name and address and
the private matter of H-04: nothing; no commit from before the rebuild
of 2026-12-26 reachable from main; the stash list unchanged at its one
entry. The push was a fast-forward of origin. CI on the pushed commit
completed with success (Linux), seen at 05:54 UTC.

Not pushed, because not committed: slices 36-3 and 36-16, which their
builders handed back and the CTO is verifying.

### p36-s3 (2026-12-28): the engine's tests are type-checked (stage 1, slice 36-3; commit 6deda4a)

What was built, by a builder on Opus in a worktree of its own: vitest
strips types without checking them, and each engine package's
tsconfig.json includes its src folder only, so nothing compiled the
engine's tests (25,670 lines in 64 files, by the builder's count; the
census said 25,277). Now something does.

1. Each of the five packages gets a `tsconfig.test.json` that extends
   the package's own tsconfig.json, sets `noEmit` and `rootDir: "."`,
   and includes src and test.
2. scripts/ci/run.mjs gains five steps in its typecheck group, before
   the app's, named `engine: tsc --noEmit <pkg> (src and test)`. Each
   starts the workspace's own compiler (TypeScript 5.9.3, the one `npm
   run build` uses) from the repository root on the package's
   tsconfig.test.json, without emitting and without colours. A step
   fails on any error line, also when the compiler exits with 0, and on
   an exit code without an error line. The summary gains the line
   `engine types: N errors across 5 packages` and names each failing
   package. `npm run typecheck` covers the engine's tests as well.
3. The first run found 41 errors in 18 test files (core 1, chains-evm
   37, chains-utxo 1, chains-solana 2, prices 0), none a defect of the
   engine; no file under packages/*/src changes. All are repaired in the
   tests without changing or removing an assertion: six explicit
   `undefined` values for an optional property are kept and carry a
   named `@ts-expect-error` (the app compiles without
   `exactOptionalPropertyTypes`, so such values do reach the engine);
   five types the tests had written too narrowly are widened; four
   values the test data always provides get a `!`; four results are
   narrowed with `as` before assertions that check the narrowed type;
   and four places the types showed to be dead or mis-shaped are
   corrected.
4. scripts/ci/check-run.mjs grows from 36 checks to 73: a stand-in
   compiler in its stand-in repository, and the real compiler's file
   listing over each real tsconfig.test.json.

What the CTO verified, on main at e407297 with the patch:

- The whole diff was read, every changed test line included. Three of
  the builder's statements were checked at their sources:
  `recoverPublicKey` of the installed @noble/curves 2.4.0 reads only
  `prehash` among its options, so the removed `format: 'recovered'` had
  no effect; the two constants compared in kernel-recovery.test.ts are
  different addresses, so the removed condition always gave the same
  value; `preCheckedEstimateMismatch` in smart-account.ts tests only
  whether an authorization is present, so the reshaped stand-in changes
  nothing it reads.
- The staged secret scan was clean and the search for the private matter
  of H-04 found nothing, in the patch and in the message.
- Evidence of the CTO's own: the type-check group on the clean tree
  passes with 0 errors and writes nothing (the 294 files under
  packages/*/dist have the same digests before and after, and nothing is
  left unstaged or untracked). Six type errors of six kinds planted at
  once, one or two per package, one of them in a file that is not a
  test: each engine step failed with its own count, the app's step
  passed, and the build's output was unchanged.
- Ten mutants of the CTO's own, of the runner and of the configurations
  (one error line not failing a step; the compiler started in the app
  folder; an exit code without an error line passing; the summary naming
  every package; the engine steps after the app's; colours left on; the
  packages in the reverse order; continuation lines counted as errors;
  core checked without `strict`; chains-solana's tests checked only
  through what they import): each is caught by a named line of
  check-run.
- The whole offline runner, alone, on the tree committed: ALL GREEN;
  engine 1,636; app 17,243 across 94 suites (2 live-only skipped); repo
  suites 3,693 across 21 (check-run 36 to 73); engine types 0 errors
  across 5 packages; 129 steps passed, 2 skipped (131 steps, five more
  than before); 387.0 s. The five new steps took 3.5, 10.8, 3.6, 3.5 and
  2.4 seconds.

What it answers in the register: the type-checking of the engine's tests
in C-104 (item 4). Linting the engine, the compiler option that refuses
syntax the checks cannot load, and the convention for the live scripts
stay open there.

Not verified, and left: check-run's stand-in for `npx tsc` relies on npm
finding the stand-in app's local compiler with npm forced offline, which
was tried on macOS only; CI on Linux shows it at the next push. The
builder ran `npx` twice against its brief, both times offline, and said
so. The per-file test counts are equal before and after for all 63 test
files; the test names were not compared. check-run takes about 60
seconds instead of about 38. The lending tests' two suppressions each
cover a whole one-line call. docs/CONTRIBUTING.md and README.md are
brought into line with this entry; the header comment of
.github/workflows/ci.yml still names only the app's type check and is
left, because whether this machine's credential may push a change to a
workflow file has not been tried (C-104).

### p36-s16 (2026-12-28): one reader of the stored envelope (stage 3, slice 36-16; commit 45cb2da)

What was built, by a builder on Opus in a worktree of its own, in two
patches (the second after the CTO's review of the first, and brought
onto e407297):

1. A helper, app/src/wallet/stored-envelope.ts, which imports nothing.
   `parseEnvelope(text, format)` answers absent for no text, and
   otherwise the first of these that fails: the text is JSON
   (`not-json`), it is a plain object (`not-an-object`), its version
   field, under the spelling the store declares and no other, holds
   exactly the store's version (`version`), the store's own cleaning
   function accepts it (`shape`); or the cleaned body.
   `readEnvelope(read, format)` calls the store's own read once and
   answers `storage` for a read that fails. `encodeEnvelope(header,
   fields)` writes the version field first and then the fields in the
   order given, and refuses a field named `version`, `v` or like an
   array index.
2. Twelve stores moved onto it, holding fourteen storage keys: contacts,
   notes, the takeover scan of inheritance, price alerts, pending
   transactions, the prepared handle registrations (the one store that
   spells the field `v`), accounts, recovery (records, and recoveries in
   progress), spending limits (policies, and their history), multisig,
   sessions and passkeys. No storage key, no spelling on disk and no
   stored byte changes, and what each store does with each outcome is
   what it did.
3. A record of the tree before
   (app/scripts/fixtures/store-envelope-before.json), made by a helper
   (store-envelope-trace.mjs) that drives each store through its own
   exported functions against a recording stand-in for the storage, with
   a fixed clock and fixed random bytes: the text written for each
   state, and for every stored text (none, a failed read, empty, not
   JSON, behind a byte-order mark, JSON that is not an object, other
   versions, the other spelling, both spellings, an extra field, each
   field wrong or missing, valid records) what every read answers, every
   storage call in order and what the storage holds afterwards. A new
   suite, check-store-envelope.mjs (432 checks), holds the tree to it,
   holds the helper to its own rules with mutants, shows that the helper
   loads nothing and reaches no storage, vault or network call, and runs
   mutants of the stores' use of the helper.
4. Three existing checks follow: check-storage-seam's contacts mutant is
   re-anchored (110 as before); check-aa-split expects
   stored-envelope.ts in the load order of aa.ts, before inclusion.ts,
   with a mutant for its position (80 to 81); the list of places the
   reach checks cannot see into gains the helper's two parameters
   (`format.clean`, `read`) in twelve reviewed lists and a list of the
   helper's own.

Not moved: the key vault (storage.ts) and the app lock (pin.ts), which
the phase's rules exclude; and the inbox, notifications, bridge and
custom-network stores, which the builder did not trace (the inbox reads
the entries of a record of another version, which the helper's outcomes
do not allow). The plan's count was wrong: of the 22 files a search for
an envelope version finds, four are not stores in the device's storage
(a QR payload, the backup file's format, a hand-over payload, a paging
cursor), so there are 16 store files holding 18 keys apart from the two
excluded.

What the CTO verified:

- The diff of all twelve stores and of the helper was read line by line
  on the first patch; the app/src part of the second patch is the
  first's, byte for byte, and app/src is the same at 96e8419 and at
  e407297. The difference between the two patches was read: the rule on
  the byte-order mark, its two mutants and its scenario.
- Evidence of the CTO's own, with both trees' modules loaded in one
  process and driven through the same functions over stored texts the
  record does not hold (several hundred random mutations of each valid
  text, and a list of odd top levels): 24,460 calls compared, none
  different, on the first patch and again on the second. Three faults
  planted in the helper (a loose version comparison, a failed read
  answered as absent, the version field written last) were each detected
  by this comparison.
- The record re-made by the CTO from the tree before: the traces of 12
  of 12 stores equal the fixture (336 scenarios).
- Sixteen mutants of the CTO's own (at least one per store, three in the
  helper). On the first patch fifteen were caught by named lines and one
  passed: a byte-order mark removed before the text is parsed. The code
  was right and the checks lacked a line; the second patch adds the rule
  "the stored text is parsed exactly as stored: nothing trimmed or
  repaired", two mutants and the scenario for all fourteen keys. On the
  second patch all sixteen are caught by named lines of
  check-store-envelope.
- The staged secret scan was clean, the search for the private matter of
  H-04 found nothing in the patch and the message, and every 64-digit
  hexadecimal value the fixture adds was traced to a stand-in of the
  trace helper (repeated digits, a secret of 32 zero digits and sixteen
  times `5a`, commitments computed from it, a test passkey's public
  coordinate).
- The whole offline runner, alone, on the tree committed: ALL GREEN;
  engine 1,636; app 17,676 across 95 suites (2 live-only skipped;
  check-store-envelope 432, new; check-aa-split 80 to 81); repo suites
  3,693 across 21; engine types 0 errors across 5 packages; 130 steps
  passed, 2 skipped; 420.4 s. The tree committed on main equals the one
  the runner ran on.

What the record shows of today's behaviour, unchanged by the slice and
for a later decision (C-106):

- Recoveries in progress: a record that cannot be read answers an empty
  list with no mark of damage, so a screen cannot tell it from none, and
  `removeRecoveryProgress` then returns without doing anything.
- Spending limits: `entries` as an empty array is accepted as a valid
  empty record (an array with elements is refused); the store's two
  reasons for a failure, `unreadable` and `damaged`, are told apart by
  no caller.
- The takeover scan of inheritance writes over a record it could not
  read; the code says this is deliberate, as only the scan's bookkeeping
  is lost.
- Multisig: `listMultisigRecords` answers an empty list for a record
  that cannot be read as for none, while `multisigListEntries` answers
  null.
- Price alerts, pending transactions, the handle registrations and the
  takeover scan reject on a failed read, where the other stores answer.

What differs, however small: the stores that read through `readEnvelope`
take one or two more microtask ticks per read; contacts and notes no
longer carry the version field in memory; aa.ts loads one more file.

Not verified: nothing was run on a device, so nothing shows the moved
stores reading the real wallet's stored records; the record holds the
functions the trace helper lists for each store, not every exported
function (the others are held by the stores' own suites, whose counts
are unchanged). An emulator pass after a cold start is owed (C-106):
Home, the account switcher, Activity, Contacts, Sessions and Settings'
spending limits on the real wallet show what they showed, with no
message that a record could not be read.

### p36-gap (2026-12-28): a connected app may ask the regular account to call a smart account it owns (found by reading, confirmed by a probe; not repaired)

Found by the architect who prepared the plan of phase 37, by reading,
and put to the CTO as unconfirmed. Slice p31-2 of phase 31 made the rule
of decision D6 that a connected app never gets a call that changes the
account itself: `touchesOwnAccount` (app/src/wallet/walletconnect.ts)
refuses, before the approval sheet, a call with data whose target is the
account the connection is bound to, and any call to a module that holds
the account's security settings. On a connection made with the regular
account the bound account is the regular account. Its key is also the
owner of the smart account at the same index, and the request parser is
not told that account's address.

What the CTO established, on main at e407297, with a probe that loads
the app's own parser under Node with stand-in addresses, signs nothing
and sends nothing: `parseWcRequest`, bound to a regular account, answers
the own-account refusal for an `eth_sendTransaction` to the bound
address with call data, and accepts as an ordinary transaction the same
request to another address, with `execute` data, with `installModule`
data and with arbitrary data. A search of app/src found no later
refusal: the risk card names a recipient that is one of the wallet's own
addresses and does not refuse.

What is not established: the effect on a chain. That the owner's key may
call a Kernel v3.3 account's management functions in a plain transaction
is the repository's reading of Kernel
(packages/chains-evm/src/kernel-spending.ts, header, reason 2), and the
wallet's own direct revocation of a session relies on it; no such
transaction from a connected app was sent, and none will be. By reading,
`wallet_sendCalls` is refused on a regular-account connection ("offered
only on connections made with a smart account"), so the path is
`eth_sendTransaction`; the builder of the repair shows that by a check,
and reads which other smart accounts a regular account's key controls
(an imported key's, a multi-signature account it co-signs).

What it means: with one confirmation on the general approval sheet, a
connected app could have the regular account install a module on the
user's smart account, change who controls it, or have it send what it
holds. The user must confirm; what the sheet shows for such a call was
not looked at. The smart account works on test networks only in this
version (the readiness row `kernel-smart-account`), and the app has no
release. It is the app's own parser and has nothing to do with the
finding of H-04. The threat model's row F-105 describes p31-2's refusals
and does not name this path.

What the CTO does: the repair is slice 36-43, briefed and being built in
a worktree (a call with data to a smart account the bound regular
account owns is refused before the sheet; a plain transfer to it stays
allowed). It changes what a connected app may ask on a flow that moves
funds, so its commit waits for the Chairperson (Q-53). Register: C-107.

### p36-mock (2026-12-28): the two mock-ups are drawn (slices 36-36 and 36-37)

Two reviewers of the user experience, on Opus, each drew one static page
from the code at e407297, reading only: .local/p36/mockups/home.html
(decisions 3 and 6: Home, the smart account on Home, the account
switcher) and .local/p36/mockups/backup.html (decision 7: Welcome,
Backup, the check of the backup, Import, a new screen after the backup,
the Settings reveal). Both are kept outside the repository. Each shows
today beside the proposal, the states, dark, Spanish, a small phone and
large text, the order a screen reader would read, the new and changed
strings as drafts, and the values that are not tokens.

What the CTO checked: neither page has a script, a link or an outside
resource; every address is repeated digits and no address of the
emulator's wallets appears; the backup page shows "word 1" to "word 24"
and "choice A" to "choice F" and no word list words as a phrase; the
search for the private matter of H-04 found nothing. Slices of both
pages were rendered on this machine and looked at; the whole of neither
was seen drawn. One sentence of the backup page's summary said that a
message "names the word" where the design names only the position of a
word; the CTO corrected it.

The choices each page leaves, with the reviewers' recommendations, are
put to the Chairperson (Q-54 for Home, Q-55 for the first run and
backup), as the approval of 2026-12-28 asked (H-26). Slices 36-38 and
36-41 are not begun before the answers.

What the reviewers found that differs from the reviews or the amendment,
to be carried into the briefs: an account upgraded with EIP-7702 has no
second row (`loadSmartAccountAddress` answers null for it); Receive
shows the smart account only when its settings are complete, and Home
needs the same rule; the account switcher is a full-screen window, not a
sheet; a new wallet starts on Ethereum's main network, where the smart
account is not offered, so the screen after the backup must say so; a
failed save after the check may be partial (the phrase is stored before
the accounts), so the screen may say that the phrase stays the same and
not that nothing was saved; the check of the backup shuffles its choices
with `sort(() => Math.random() - 0.5)`, which is a biased shuffle; Home
would read the smart account's address and balance on every load, which
the builder holds against docs/PRIVACY.md before it is built. None of
these was verified by the CTO beyond the reviewers' citations.

### The plan of phase 37 is handed back (2026-12-28)

The architect's plan of the mandate feature's build (the Chairperson's
answer to Q-44, H-23) is written and kept outside the repository
(.local/p37/architect-plan.md, 1,101 lines, read only, on main at
e407297). Nothing of the feature is built. By the architect's estimates,
which are judgements: twelve slices and the reviewers' mock-ups, 160 to
230 builder hours against the design's 126 to 176; every step that moves
coins runs in the development build on a new throwaway wallet on
Ethereum Sepolia, never on the real wallet; the agent is a script with a
key of its own, never an AI model. The plan corrects a number of the
design's citations of the code and names steps of its testing that no
rule allows yet. The CTO has read its first page, its part on today's
code and its questions, and has not yet reviewed the whole; its
questions are put to the Chairperson after that review. The gap of entry
p36-gap came from this plan.

### The second push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `e407297..bf21e00` at 07:01
UTC on 2026-12-28: four commits, 99dd12e (the plan amended, the record
of slice 36-2, the first push), 6deda4a (slice 36-3), 45cb2da (slice
36-16) and bf21e00 (the records of both, the gap and the two mock-ups).
The checks before the push, all on bf21e00: the whole offline runner in
the main checkout, ALL GREEN (engine 1,636; app 17,676 across 95 suites,
2 live-only skipped; repository suites 3,693 across 21; engine types 0
errors across 5 packages; 130 steps passed, 2 skipped; 343.9 s); the
secret scan of each of the four trees, clean (870, 875, 879 and 879
files); the CTO's own search of the 29,794 added lines and the 125
message lines, with nothing found but 297 values of 64 hexadecimal
digits, each traced to a stand-in of the helper that records the stores
(repeated digits, a secret of 32 zero digits and sixteen times `5a`,
commitments computed from it, a test passkey's public coordinate); the
search for the private matter of H-04, nothing; no commit from before
the history of 2026-12-26 was rebuilt reachable from main. CI on
bf21e00: completed, success, at 07:14 UTC.

A MISTAKE OF THE CTO, and what it changed. The records commit bf21e00
was made by a chain of commands that did not wait to read the whole run
on its tree, and that run had one failed step: check-ui-containers timed
out at its limit of 300 s (the run took 731.5 s; the load average was
between 23 and 35 while three builders ran suites of their own). Nothing
was pushed on it. The whole runner was run again, alone, in the main
checkout on bf21e00, and was ALL GREEN with check-ui-containers at 101.5
s, so the time-out was the load and not the tree; the push followed that
run. The rule since: the runner's result is read before a commit is
made, never chained to it, and a builder says so before it starts a
whole run while another is going.

Not pushed, because not committed at the time: slices 36-26 and 36-4
(handed back, in review) and the repair 36-43 (handed back; its commit
waits for Q-53).

### p36-s26 (2026-12-28): Settings' checks made ready for an index (stage 4, slice 36-26; commit da83cd7)

What was built, by a builder on Opus in a worktree of its own. Only
files under app/scripts changed (twelve, one of them new); no code of
the app, no engine package and no file of the runner changed, and no
suite was added.

1. app/scripts/screen-parts.mjs can find a screen's sub-screens
   (`subScreens`: the routes App.tsx registers whose component is
   imported, not as a type only, from a part of the screen other than
   the route file), tell which of them can be opened
   (`subScreensReached`: a walk from the route component through the
   `navigate` and `push` calls that name a route as a string), and read
   a screen together with them (`composedText` and `readScreen` write
   out the element each sub-screen returns). No screen has a sub-screen
   today.
2. check-settings-split asks its rules over "places": the route's scroll
   and the element each sub-screen returns. Its rule over the one scroll
   stays, marked as wiring. New rules: every child the scroll drew
   before is drawn exactly once by the places together ("drawn"); each
   component is drawn by exactly one element, a plain child of one place
   ("sections", rewritten); each is handed the props it was handed
   before, each from the same sources, against a new record,
   app/scripts/fixtures/settings-sections-before.json, 29 components and
   71 props ("props"); every sub-screen can be opened ("places"); shared
   state belongs to the place that draws its reader (the couplings rule,
   rewritten). 21 mutants over the places, and a made-up index built in
   memory at every run (Prices and Swaps in a sub-screen of their own),
   which must pass the rules over places and must fail in six variants.
   64 to 98.
3. The safety checks follow the parts wherever they are drawn.
   check-wipe-check: the flow of the wipe is reached only by the
   destructive button of the second dialog, which only the destructive
   button of the first opens, and each dialog's cancel does nothing
   (nine new mutants; 51 to 61). check-settings-protection: each
   component that holds a revealed phrase blocks screen capture with the
   key `seed-reveal` only while a phrase is revealed, allows it again in
   the effect's cleanup, and the phrase is handed on only inside such a
   component (nine mutants; 56 to 66). check-screen-protection reads the
   one function that draws the block, not a stretch of text between two
   titles (87 to 92). check-notes resolves the import of the app's
   ScrollView from any depth (265 to 267). check-screen-parts holds the
   new helpers on a second made-up tree (114 to 136).
4. C-93's unmarked checks are decided: none is wiring. Each holds
   behaviour or words that must survive an index; the ones C-93 names as
   unsure carry a comment of the form "Not a wiring pin (decided for an
   index of Settings): …" with the reason (check-btc-signet,
   check-devmode, check-notes, check-insights,
   check-agent-purchase-app). Two decisions are recorded here only,
   because other slices own the files: check-i18n (three places) and
   check-storage-seam (the order inside one wipe dialog).

What the CTO verified:

- The diff was read: screen-parts.mjs, check-settings-split,
  check-settings-protection, check-wipe-check, check-screen-protection,
  check-notes, check-devmode and the comment-only suites in full; of
  check-screen-parts, the description and the list of its cases.
- A comparison of the CTO's own of what the helper reads before and
  after, over 40 screens and four roots: 158 readings the same and 2
  different (NftDetail and ProveOwnership read with the root `Screen`).
  The difference is a fault of the OLD helper: when a section local to
  the file is drawn twice, it took the section's text out twice and lost
  the rest of the file. The new helper takes it out once. No suite reads
  those two readings; Settings' reading is the same 170,221 characters.
- Twelve mutants of the CTO's own in the app's code
  (app/src/screens/SettingsScreen.tsx), not in the checks: the reveal's
  cleanup dropped; capture blocked under the opposite condition; the
  last dialog's cancel wiping; the first dialog's cancel wiping; the
  flow handed the bare wipe; the device check faked; a section dropped;
  a section drawn twice; a section under a condition; a prop from
  another list; a setter from another switch; the revealed phrase never
  cleared. All twelve are caught by named lines on the tree after, and
  all twelve were caught on the tree before as well: the conversion lost
  none of them.
- The new record re-made by the CTO from the tree (`--record-sections`):
  the same bytes.
- The staged secret scan was clean (12 files); the search for the
  private matter of H-04 found nothing in the patch and the message; the
  CTO's pattern search of the added lines found nothing.
- The whole offline runner, alone, on the tree committed: ALL GREEN;
  engine 1,636; app 17,759 across 95 suites (2 live-only skipped;
  check-settings-split 98, check-screen-parts 136, check-wipe-check 61,
  check-settings-protection 66, check-screen-protection 92, check-notes
  267); repository suites 3,693 across 21; engine types 0 errors across
  5 packages; 130 steps passed, 2 skipped; 372.7 s. The tree committed
  on main equals the one the runner ran on.

What is stricter, however small: the sweep of check-notes now refuses a
screen file that imports a `./ScrollView` of its own; the
screen-protection block is read as the one function that draws it.

Not verified: the builder's index of eight sub-screens written on disk
(26 of 29 sections moved; evidence in
.local/p36/slices/p36-s26-evidence/) was made to exercise the checks and
was neither type-checked nor run, and the CTO did not repeat it. The
rule over props follows names as text, file and name; it does not see a
change inside an imported function.

For slice 36-27 (the index itself), from the builder; kept in full in
.local/p36/slices/p36-s26-handback.txt, section 8:

- Four rules of check-settings-split read the route alone and fail on
  any index (the wiring rule over the scroll, and the rules over
  functions, statements and strings; the rule over styles on a new row
  style). Their mutants are anchored on today's tree and must be
  re-anchored.
- The record of the props reads sources in the component of the place;
  state lifted into a hook or a context changes every source, so the
  rule needs an allowance per moved declaration. `--record-sections`
  refuses a tree that already has sub-screens.
- A sub-screen is seen only when App.tsx registers it as a
  `Stack.Screen` with an imported component, and counts as reachable
  only through `navigate('Route')` or `push('Route')` with the route as
  a string; an index driven by data is not followed.
- If the route's root stops being the ScrollView, 53 calls of
  `readScreen(…, 'Settings', 'ScrollView')` in 24 or more suites need
  the new root. Two order-dependent wiring checks fail on an index
  (check-screen-protection "between Privacy & security and Prices";
  check-notifications "before Prices").
- The revealed phrase's state is shared by the reveal and the wipe step,
  which clears it; check-wipe-check requires one declaration. Whether a
  wipe on a screen of its own still hides a shown phrase is a question
  of the design.
- Every new route must be added to the watch-only allowed routes and the
  multisig refusal names (check-watch-only, check-multisig), gets a
  header title, and changes the records of check-i18n-coverage and
  check-ui-containers; check-notes' rule on a tap while the keyboard is
  open must be asked of each sub-screen's scroll; 73 lines of en.ts say
  "Settings → …".

### The plan of phase 37, read by the CTO, and its questions (2026-12-28)

The plan of the build of the mandate feature
(.local/p37/architect-plan.md, 1,101 lines, outside the repository until
phase 37 opens) was read by the CTO: its first page, the design held
against today's code (parts 2.1 to 2.3), the twelve slices (part 3), how
it is tested (part 4), what the Chairperson is asked (part 5), what the
reviewers see first (part 6), how each cut of phase 36 changes it (part
7), the documents (part 8), the total (part 9) and what the architect
could not settle (part 10). Nothing of phase 37 is built, and nothing is
built before phase 36 closes (H-23).

What the plan says, in short. Twelve slices: the documents and two
amendments of the architecture; the engine's module for the contracts;
the record, its backup, the readiness row and the check of the deployed
code; the guards in the wallet's existing paths; the grant, the display,
the ending and the search after a restore as logic held by checks; the
screens, after the reviewers have seen them as mock-ups; a stand-in
agent, which is a script with a key of its own and never an AI model;
the live passes; the documents of the audit. 160 to 230 builder hours,
which are estimates by judgement (the design said 126 to 176). Every
step that moves a coin or installs a module runs in the development
build, on a new throwaway wallet treated as exposed from the start, on
Ethereum Sepolia only; the emulator's real wallet is never used for the
feature and no module is installed on any of its accounts, which meets
the condition of H-12 without the real wallet. The test coins asked for
are under 0.01 test ETH and 0.40 test USDC, sent back at the end.

What the CTO checked, and what not. The one gap the plan found by
reading (its part 2.2, item 2) was probed offline and is real (p36-gap,
C-107, Q-53). The search for the private matter of H-04 finds nothing in
the plan, which names it only as "the finding of H-04". NOT checked by
the CTO: the table of stale citations (2.1), line by line; the hour
figures; and the points the architect lists as not settled (part 10),
among them whether the factory accepts an account index at or above 2 to
the power 255, whether the kept development build runs the new code,
whether the input method of the emulator rules can type a twelve-word
phrase without it reaching a log, and whether the weighing of the
finding of H-04 that the design's first condition asks for is recorded;
the last is the CTO's to confirm before the plan's slice 1.

Put to the Chairperson (Q-56 to Q-58), none of which holds anything up
before phase 36 closes:

1. Q-56: a new throwaway recovery phrase for the restore test, made off
   the device, kept in one owner-only file, typed into the development
   build twice and deleted at the end.
2. Q-57: a standing way, written into the secrets rules, to make and use
   the key file of the stand-in agent.
3. Q-58: the first build takes a budget's money from the regular account
   only, which narrows the approved design.

Not asked. The plan's fourth question is Q-53. Its fifth (the real
wallet stays without any budget in phase 37, and the new step of
docs/DEMO.md runs in the development build) is the CTO's reading of
H-12, stricter than the hold and told to the Chairperson. Its sixth
(pushing phase 37) is asked when the first slice of phase 37 is
verified, since H-05 names no phase after 36.

### p36-s4a (2026-12-28): 69 sentences read by key (stage 2, slice 36-4, first batch; commit bc84d71)

What was built, by a builder on Opus in a worktree of its own, first on
e407297 and then brought onto da83cd7 without a conflict (the lines the
batch adds and removes are the same in both, file by file). 26 files: 16
under app/src, 7 suites and 3 fixtures.

1. Three modules of the wallet kept sentences as constants that repeated
   an entry of the string table word for word: multisig.ts (34),
   bridge.ts (18) and watch-only.ts (17). The 69 constants are removed
   and each place reads the entry by its key. The string table does not
   change: app/src/i18n/en.ts and es.ts are not in the patch.
2. Where a constant was shown on a screen, the screen asks for the entry
   in the app's language (`t(key)`). Where it left its module as English
   (the message of a thrown error, a status detail kept in a stored
   record, a value that a screen translates when it shows it, the bridge
   adapter's note that a filter compares), the module asks for the
   English entry (`translateIn('en', key)`), so that what is thrown,
   stored and compared stays the same English. One new export:
   `multisigStoreDamagedMessage()`, because the records backup reports
   the same sentence.
3. check-wallet-words holds the batch against a record of the tree
   before (fixtures/wallet-words-before.json; 197 constants and 430
   rows): for every constant the entry that replaces it, and for every
   sentence that leaves a module or is shown, what it was in English and
   in Spanish (81 to 94). check-bridge holds the bridge's copy of the
   adapter's paymaster note to the adapter's words with the app in
   Spanish too (463 to 465). check-i18n lists the entries kept though
   nothing shows them (491 to 494). check-multisig, check-watch-only,
   check-home and check-settings-split follow the moved names with their
   counts unchanged; the records of check-ui-containers and
   check-ui-pieces follow the changed lines.

What the CTO verified:

- The patch's identity, and the diff of the screens, the components and
  the three modules, read in full; of the suites, check-wallet-words'
  new rows and list.
- An own comparison, by a script that loads the three modules of the
  tree before and the string table of the tree after: each of the 69
  removed constants has an entry with the same English, byte for byte,
  and the Spanish a screen showed before (looked up by the English text)
  equals the Spanish of the key now used. Nine of the constants were
  used nowhere in app/src before (the code already read the key) and two
  more only inside their own module.
- That no screen changes the language of what it shows, by reading:
  `Button` and `WarningBox` already translated a plain English string,
  as did the scan button of the Multisig screen, so a constant handed to
  them was shown in the app's language before as it is now.
- Fourteen mutants of the CTO's own in the app's code: a wrong sentence
  on Receive, on the route gate, in the switcher and in Settings; a
  refusal that must stay English translated; a thrown message from
  another entry; the damaged-list message translated; a wrong hint and a
  wrong reason for the camera; a reverted bridge operation recorded as
  waiting; two titles swapped; two placeholders swapped; a row's note
  dropped; the records backup's failure with another sentence; the funds
  line with another label. All fourteen are caught by named lines.
- The staged secret scan was clean (26 files); the search for the
  private matter of H-04 found nothing; the six values of 64 hexadecimal
  digits the patch adds are the hashes of screen text in the record of
  check-ui-containers.
- The whole offline runner, alone, on the tree committed: ALL GREEN;
  engine 1,636; app 17,777 across 95 suites (2 live-only skipped);
  repository suites 3,693 across 21; engine types 0 errors across 5
  packages; 130 steps passed, 2 skipped; 505.2 s. The tree committed on
  main equals the one the runner ran on.

Found, and left as it is (for the reviewers of the words, or for a later
slice):

- Places that stay English with the app in Spanish, as before, each
  listed in check-wallet-words with the reason: the title of the alert
  "You were watching this address" when it is raised from the account
  switcher (Settings shows the same title translated); and three that
  are English only until they are shown (the switcher's overflow
  announcement, a bridge status kept in its record, the Multisig
  screen's error text).
- The entries bridge.logTooOld and bridge.logTooOldCctp are shown by
  nothing; they are kept and listed. The bridge's "provider coming" note
  cannot be reached, because no provider has that status.
- `check-ui-pieces --update-record` rewrites about 33 `uses` fields that
  the suite does not compare, so that part of the record had drifted.
- check-i18n's allow-lists hold names that no longer exist.
- One of the builder's 22 planted mutants of the pins is not caught
  where a key occurs twice in one place; the builder is asked to close
  it in the next batch.
- The builder ran `npx --no-install tsc` once and wrote one file to
  /tmp, during the first hand-over, and said so; neither happened again.

Not verified by the CTO: the builder's own 22 mutants were not repeated;
check-ui-containers was run only inside the whole run. On the emulator
the batch is owed a look, with slice 36-16's (C-106): the account
switcher, Settings' accounts, Receive for a watched and a
multi-signature account, the Multisig and Bridge screens, in English and
in Spanish.

Next: the batch (b) of the slice, by the same builder, on bc84d71.

### The third push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `bf21e00..d6da7af` at 08:56
UTC on 2026-12-28: four commits, da83cd7 (slice 36-26), 1cb5125 (the
records of slice 36-26, of the second push and of the reading of phase
37's plan), bc84d71 (the first batch of slice 36-4) and d6da7af (that
batch's record). The checks before the push, all on d6da7af: the whole
offline runner in the main checkout, read before the push, ALL GREEN
(engine 1,636; app 17,777 across 95 suites, 2 live-only skipped;
repository suites 3,693 across 21; engine types 0 errors across 5
packages; 130 steps passed, 2 skipped; 540.3 s, while builders ran
suites of their own); the secret scan of each of the four trees, clean
(880 files each, 7 binary files skipped); the CTO's own search of the
3,560 added lines and the 109 message lines, with nothing found but six
values of 64 hexadecimal digits, each the SHA-256 of a screen's text in
app/scripts/fixtures/ui-containers-before.json; the search for the
private matter of H-04, nothing; no commit from before the history of
2026-12-26 was rebuilt reachable from main. CI on d6da7af: completed,
success, at 09:05 UTC.

Not pushed, because not committed at the time: the repair 36-43
(accepted by the CTO's review after its second round; its commit waits
for Q-53), the engine's part of slice 36-18 (handed back; one round of
added tests asked) and the second batch of slice 36-4 (in work).

### p36-gap2 (2026-12-28): the requests of a connection the user ended stay waiting; and the repair of the first gap after its second review (found by the CTO by reading, confirmed by a probe; not repaired)

**The repair of the first gap (slice 36-43), second round of review.**
The CTO's review of the first round had found a fault that no check
caught: the provider's list of the smart accounts an owner controls
could be made to answer for account 0 whatever the account, and every
suite stayed green, because the only row on the provider read its text
for three calls. The builder moved the list into a function that the
checks run (`ownedSmartAccountsOfOwner` in
app/src/wallet/activity-sentences.ts: the account's index from the
wallet's lookup by address, the configuration from `getAaConfigOrThrow`,
a rejection when the owner is not one of the wallet's accounts or the
configuration cannot be read), with rows for the first account, an
account at another index, an imported key, a foreign owner, an
unreadable configuration, two networks and a recovered account, and a
source rule that holds the provider's one call word for word. What the
CTO verified on the patch of the second round (patch id e19a8b2a…, on
d6da7af): the new function, the provider's callback and the new rows
were read; nineteen mutants of the CTO's own in the app's code
(.local/p36/slices/own-mut-36-43-r2.mjs), among them the one that had
passed and five that open the rule (an empty list for a foreign owner; a
rejection turned into an empty list in the provider and in the
controller; a missing callback read as an empty list; the owner's
smart-account bindings left out), are all caught by named rows; the
staged secret scan is clean and the search for the private matter of
H-04 found nothing. The whole offline runner on d6da7af plus the patch:
129 steps passed and ONE TIMED OUT, check-settings-split at its limit of
300 s, in a run of 738.4 s while four builders, the CTO's own mutants
and an emulator pass loaded the machine (engine 1,636; app 17,792 across
the suites that finished; repository suites 3,693 across 21; check-wc
522, check-wc-5792 161, check-browser 336, check-key-import 413,
check-wc-host 133). Run alone through the runner on the same tree, that
suite passed (98 passed, 0 failed; 252.7 s under the same load, where it
takes 129 to 148 s in a quiet run), so the time-out was the load and not
the tree. The runner is run again, alone, on the tip of that day before
the repair is committed. Nothing of the slice is committed: its commit
waits for Q-53.

**A second gap, found while reading that controller.** When the USER
ends a connection (Connected apps → Disconnect), the provider calls the
WalletConnect client's `disconnectSession` and then the controller's
`refreshSessions`. For a connection of the in-app browser the wallet's
own bridge answers the page's waiting requests and reports the end, and
the controller removes them (`onSessionDelete`). For a connection
through WalletConnect's relay, the installed client
(@walletconnect/sign-client 2.25.0, read in app/node_modules:
`disconnect` calls `deleteSession({ topic, emitEvent: false })`) reports
nothing, `refreshSessions` only lists the sessions again, and nothing
removes that connection's requests.

What was run (the builder of slice 36-43, asked for a probe only;
.local/p36/slices/p36-s43-probe-disconnect.mjs and .txt; the controller
as it is on main and with the repair of the first gap; a stand-in client
that behaves as the installed one was read to behave; nothing signed,
nothing sent, no network):

- A waiting `eth_sendTransaction` and a waiting `personal_sign` of the
  ended connection stay in the queue and stay its head. The sheet is
  handed the name "A dApp" (the fallback for an unknown connection) and
  an empty address, where it had the app's name and address before. No
  notice is shown.
- A request that is still arriving when the user disconnects is queued
  afterwards, on main and with the repair of the first gap alike (the
  repair lengthens the time a request can be arriving by the read of the
  list; it adds no new kind).
- On approval the controller's re-checks (`staleChainError`,
  `staleAccountError`) pass, since they look at the network and the
  account only; the answer to the ended connection fails and the item
  leaves the queue.
- The in-app browser's connections are not affected: the page is
  answered 4100 "User disconnected." and the queue is emptied.

What was only read: the provider's approve path. After the device prompt
nothing looks at whether the connection still exists. For a signature
the signature is made and the answer fails (an alert). For
`eth_sendTransaction` THE TRANSACTION IS BROADCAST, and the user is told
that the app was not notified.

What limits it. The user sees the whole request on the sheet and
approves it with the device prompt: nothing is signed without that. The
sheet covers every screen while a request waits, so Connected apps
cannot be reached then; and the client hands the wallet one request of a
connection at a time. The gap therefore needs a request that arrives
while the confirmation of the disconnect is open, or while the
disconnect is on its way to the relay. What is wrong when it happens: a
request is shown and can be approved after the user ended its
connection, under a name that has lost where it came from.

What is not established: how wide those moments are on a device and a
real relay; whether a request's sheet is drawn at all while the
confirmation dialog is open, and in which order; the installed client's
behaviour end to end (it was read, and the stand-in was written from
that reading).

What the CTO does: the repair is slice 36-44, on top of 36-43, being
built in a worktree by the same builder, in two layers. The requests of
a connection that ended without a report leave the queue, with a notice
that names the app by the name known before; and nothing is signed for a
connection that is not among the wallet's connections (a third re-check
at approval, before any signature, which also refuses when the list of
connections cannot be read). It changes what happens on a flow that
signs and sends, so its commit waits for the Chairperson (Q-59).
Register: C-108. It is the app's own code and has nothing to do with the
finding of H-04.

### The weighing asked by the mandate design's first condition (2026-12-28)

docs/AGENT_MANDATE_FEATURE.md makes its go conditional on four things,
the first being that the CTO's weighing of the finding kept in the
private findings file (docs/THREAT_MODEL.md, row F-118) is recorded
there and does not stop the go. The plan of phase 37 left to the CTO to
confirm that this was done. It had not been: the private file held the
finding and a line on its severity. The CTO wrote the weighing into the
private findings file on 2026-12-28. Its judgement: the finding does not
stop the go for the feature as approved (Ethereum Sepolia only,
throwaway wallets only, no module on any account of the emulator's real
wallet), and it does stop a main network, beside the audit condition. It
names what the build must keep and that the CTO, not a builder, sees to
each point. No new trial was run for it. Nothing else of it is written
here.

### What is in work at this record (2026-12-28)

Slice 36-18, the engine's part (one read helper in packages/chains-evm;
the app's hand-cast reads are left for a slice of their own, as its
brief allowed): handed back, reviewed by the CTO (the diff read; an own
comparison of the package built without and with the patch over 38 calls
of its public readers and the same stand-in node, 22,800 runs, no
difference, and seven planted faults all noticed; twelve own mutants
against the engine's tests, of which four passed through gaps of the
tests that are older than the slice), and sent back once for tests that
pin those four call sites and the gaps the builder had listed itself.
Slice 36-19 (the typed errors of the Bitcoin, Dogecoin and Solana
transports) and the second batch of slice 36-4 are being built. The
emulator pass owed under C-106 (p36-emu1) is running on the real wallet:
it signs nothing, moves no coin and stores nothing.

### p36-s18 (2026-12-28): one read helper in the EVM engine (stage 3, slice 36-18, the engine's part; commit 02dcdf2)

What was built, by a builder on Opus in a worktree of its own. Only
files under packages/chains-evm changed (31: twenty source modules, one
new source module, and ten test files of which two are new). No file of
the app changed, and the package exports the same names with the same
values (the builder's lists of the exports before and after are equal at
run time, and as types differ in one line: `MAX_UINT256` is now defined
in the new module and exported again where it was).

1. A new internal module, packages/chains-evm/src/eth-read.ts, which
   index.ts does not export: `MAX_UINT256`, `sameAddress`, `isAddress`,
   `requireAddress`, `checksum`, `eventTopic`, `ethCall`,
   `ethCallBytes`, `hasCode`, `wordAt` and `addressAt`. `ethCall` takes
   what its caller did before with an answer that is not a string:
   'refuse' throws the sentence "The node returned no eth_call result.",
   'cast' hands the answer on unchecked. A block is sent as given, and
   'latest' is sent when none is given.
2. The copies are merged into it: twelve `MAX_UINT256` (a thirteenth, in
   packages/core, stays: core cannot import this package), nine
   `sameAddress`, three each of the checksum, event-topic, `isAddress`
   and `requireAddress` helpers, the word and address readers, and the
   hand-written `eth_call` requests of ten modules (kernel-account,
   kernel-dca, kernel-permissions, kernel-recovery, kernel-spending,
   kernel-subscription, kernel-webauthn, lending, staking,
   token-paymaster). Each call site keeps its own behaviour on an answer
   that is not a string. Copies whose edge cases differ are LEFT as they
   are, as the plan's risk line asks: two of `sameAddress`
   (activity-decode.ts and bridge/cctp-v2.ts answer false for a side
   that is not a string where the merged one throws; the builder's
   comparison over 3,009 inputs shows 213 and 221 differences), two of
   the checksum helper and two of `requireAddress` (other messages,
   other refusals).
3. Tests: test/eth-read.test.ts (the helper), test/request-log.ts (a
   wrapper that records every request a reader sends, with the selector
   computed by ethers and not by the engine's encoder), and tests in
   eight existing files that hold the exact requests of the readers: the
   target, the selector, the block and the order. Engine tests: 1,636 to
   1,680, all of the rise in chains-evm.

The app's part of the plan's slice (its thirty hand-cast reads, none of
them an `eth_call`, in seventeen files) is NOT in this commit: the brief
allowed leaving it, and it touches files that slices 36-4 and 36-43 are
changing. It becomes slice 36-45, to begin after those are in, from "a
typed read per method that keeps today's BigInt behaviour".

What the CTO verified:

- The diff of the source was read in full (the new module, the ten
  rewritten modules and the ten small ones); the order of requests is
  kept because `ethCall` calls the node before its first wait. The tests
  added in the second round were read in full.
- A comparison of the CTO's own, from outside: the package built without
  the patch and with it, 38 calls of its public readers, each run 600
  times against the same seeded stand-in node, which first learns on the
  old build how long an answer each selector wants. 22,800 runs: no
  difference in the requests (order, target, data, block) or in what
  came back or was thrown. Seven faults planted in the built helper were
  all noticed, one of them (a case-sensitive `sameAddress`) by a single
  difference in 7,600 runs. The comparison is shallow for readers that
  need a consistent chain state: several never got an answer and were
  compared on their refusals only.
- Twelve mutants of the CTO's own in the source, against the engine's
  tests. In the first round eight were caught and four were NOT (the
  paymaster's balance read at 'latest' whatever block is asked; the Lido
  shares asked of wstETH; the Kernel deployment check's reads at another
  block; the session signer read from the account). The gaps were in
  tests older than the slice; the CTO's comparison did see all four. The
  slice was sent back for tests of the exact requests. In the second
  round all twelve are caught, each by a named test.
- The second round changed no source file: the tree of the source equals
  the first round's. The builder ran the five changed test files on the
  base source as well: 188 of 188 pass, so the new tests hold today's
  behaviour and not the patch's.
- The staged secret scan was clean (31 files); the search for the
  private matter of H-04 found nothing in the patch and the message; the
  CTO's pattern search of the added lines found nothing.
- The whole offline runner, alone, on the tree committed: ALL GREEN;
  engine 1,680; app 17,777 across 95 suites (2 live-only skipped);
  repository suites 3,693 across 21; engine types 0 errors across 5
  packages; 130 steps passed, 2 skipped; 466.4 s. The tree committed on
  main equals the one the runner ran on.

Not verified: the builder's own mutation set (54, of which 52 are caught
and two are argued to be equivalent: a case-sensitive comparison in the
Lido deployment check, which no test can tell apart while the pinned
addresses and the decoded answers are both checksummed, and the 'cast'
of the P-256 probe, whose `try` answers false either way) was read as a
result and not repeated. The plan counts 38 `eth_call` lines in the
package; the builder found 37 and could not explain the one.

Found on the way, changed by nothing here (C-109):

- `addressAt`, and with it the reads of an owner or a signer
  (`readKernelOwner`, `readSessionSigner`, `verifyKernelDeployment`),
  takes the lower twenty bytes of a word and does not check that the
  upper twelve are zero. It was so before the slice in each copy.
- Where a call site hands an answer on unchecked ('cast' and every
  `ethCallBytes`), a null answer of a node reaches the user as "Cannot
  read properties of null (reading 'startsWith')". Two of the new tests
  hold that sentence as it is today, so that a repair has to change them
  knowingly.

### p36-s19 (2026-12-28): the typed errors of the Bitcoin, Dogecoin and Solana transports (stage 3, slice 36-19; commit 422ac27)

What was built, by a builder on Opus in a worktree of its own, in the
manner of slice 2 of phase 35. Seven files of packages/chains-solana and
packages/chains-utxo changed (five source files and two new test files);
no file of the app changed.

1. packages/chains-solana/src/rpc.ts: `httpTransport` throws a
   `SolanaRpcRequestError` in its two places, an HTTP status outside 2xx
   (the body is not read) and a JSON-RPC error answer. The error carries
   `method`, `httpStatus` and `jsonRpcError` (the node's `code` when it
   is an integer, its `message` when it is text, its `data` as sent).
   The message is built from the same expression as before.
2. packages/chains-utxo/src/transport.ts (Esplora, which Bitcoin uses)
   and src/blockbook.ts (Blockbook, which Dogecoin uses): the four
   places throw a `UtxoRequestError` with `operation` ('getUtxos' or
   'broadcastTx'), `path` (the API's documented path with its
   placeholder, a constant, never the address or the URL asked),
   `httpStatus` and `apiError` (the backend's own text). The plan and
   the brief named transport.ts only, which serves Bitcoin alone; the
   builder took Blockbook's transport in because the slice names
   Dogecoin, and the CTO accepts that.
3. To every reader there is today, each error is the plain Error it was:
   the same message byte for byte, `name` 'Error', no enumerable field,
   and no field named `code`, `data`, `status`, `reason`, `cause` or
   `technical`, which the app's describers read on any error. A reader
   that wants the fields asks the guard (`isSolanaRpcRequestError`,
   `isUtxoRequestError`), which knows the error by a registered symbol
   as well as by its class. Each package's index exports the class, the
   guard and the types; nothing was removed.
4. Tests: test/http-transport.test.ts in chains-solana and
   test/request-error.test.ts in chains-utxo. Engine tests: 1,680 to
   1,833 (chains-solana 115 to 207, chains-utxo 72 to 133).

NO READER OF THE MESSAGE TEXT WAS MOVED TO THE FIELDS. The builder made
its own census (eight places in the app read the text of these errors;
neither engine package does) and found for each either that the same
text also comes from other sources (the app's own HTTP errors, an EVM
error, the node's own words inside an answer), or that a rule over the
fields would decide some input differently: the rule for whether a token
send was refused decides on the code as text, so a code sent as the
string "-32002" is a refusal today and would not be one by the typed
code. The fields are there for a reader written later.

The history readers (chains-utxo's history.ts and blockbook-history.ts)
and the app's own Blockbook check also throw plain HTTP errors; they are
not transports and stay as they are.

What the CTO verified:

- The diff of the five source files was read in full.
- A comparison of the CTO's own, from outside: the two packages built
  without the patch and with it, eight calls (the Solana transport and
  client, Esplora and Blockbook, each reading and sending), each run
  4,000 times against the same seeded stand-in answers (statuses, also
  missing and not a number; error members of every JSON type; bodies
  that are not JSON; rejected requests). 32,000 runs: what a reader that
  does not know the new fields can see of each outcome (the value, or
  the error's message, name, text form, keys, JSON form, first line of
  the stack and which old field names it has), and the requests and body
  reads made, are the same in every run. No new field is enumerable,
  none has a name an old reader looks for, and none holds the made-up
  key, the host or the user part of the endpoint's address or the key of
  the Blockbook header.
- Sixteen mutants of the CTO's own in the source, against the packages'
  tests: fifteen caught by named tests. The one NOT caught (a status
  that is not a number kept in the UTXO error's `httpStatus`, which
  promises a number or nothing) showed a gap of the new tests in both
  families; the CTO added one test to each file (19 lines), and each
  catches the fault. Five of the sixteen are faults an old reader would
  meet, and the comparison noticed all five; it also noticed the request
  headers put into a field.
- The staged secret scan was clean (7 files); the search for the private
  matter of H-04 found nothing in the patch and the message; the CTO's
  pattern search of the added lines found only made-up addresses of
  example hosts and a public test-vector address the repository already
  holds.
- The whole offline runner, alone, on the tree committed: ALL GREEN;
  engine 1,833; app 17,777 across 95 suites (2 live-only skipped);
  repository suites 3,693 across 21; engine types 0 errors across 5
  packages; 130 steps passed, 2 skipped; 770.6 s. The tree committed on
  main equals the one the runner ran on.

Not verified: the builder's table (24,009 values over the app's twelve
readers and six flows, before and after, no difference outside the typed
fields) and its 22 mutations were read as results and not repeated; the
builder's last whole run overlapped another agent's and had one
timed-out step of chains-evm, which the slice does not touch. The
classes were not run under Hermes; the symbol mark exists for that case,
as in chains-evm. No real endpoint was asked.

Found on the way by the builder, changed by nothing here (C-110; the
first is put to the Chairperson as Q-60):

1. THE SEND OF SOL ITSELF HAS NO TREATMENT OF AN ANSWER THAT DID NOT
   COME. `sendSol` (app/src/wallet/send.ts) asks for a fresh blockhash,
   signs and sends at every call, and an error of `sendTransaction`
   passes through as it is. For an HTTP 5xx, a dropped connection or a
   body that is not JSON, the describer says "Could not reach the
   network endpoint. Check your connection.", though the request may
   have reached the node. A second approval signs with another
   blockhash, which is another transaction, so both could be included.
   The Solana token send and the EVM sends treat such an answer as an
   open outcome (T-92); this send does not. The CTO read `sendSol` and
   the describer; that the Send screen then returns to the confirmation
   is from the builder's table, run offline against stand-ins. Not
   established: how likely the case is on a real endpoint.
2. A Bitcoin or Dogecoin broadcast answered with an HTTP 5xx gets the
   same sentence. A second approval sends the same transfer over the
   same inputs, so no second payment is possible; the words are wrong,
   the outcome is not.
3. In the Solana token send, a failure of the transport while the wallet
   waits for the confirmation is shown as "The transaction failed
   on-chain." when its message contains "failed:"
   (app/src/wallet/spl-tokens.ts reads the text). Whether a platform's
   network failure carries such a message is the builder's statement and
   was not checked.
4. A token send's refusal without an integer code counts as an open
   outcome and not as a refusal; that is the safer side.

### p36-s4b1 (2026-12-28): 42 more sentences read by key (stage 2, slice 36-4, the first half of the second batch; commit d9cccbd)

What was built, by the builder of the first batch, on bc84d71 and
applied by the CTO on the tip without a conflict. 31 files: 17 under
app/src, 11 suites and 3 fixtures. The builder split the second batch by
module: this half is recovery.ts, inheritance.ts, approvals.ts and
spending-policy.ts; the other half (recurring, dca, subscriptions,
simulation; 44 constants by the count on bc84d71, not retaken) is not
begun.

1. 42 constants that repeated an entry of the string table word for word
   are removed (recovery 12, inheritance 9, approvals 8, spending-policy
   13), and each place reads the entry by its key. The string table does
   not change: en.ts, es.ts and the English snapshot are not in the
   patch.
2. As in the first batch: a screen asks for the entry in the app's
   language (`t(key)`); what leaves a module as English asks for the
   English entry (`translateIn('en', key)`): the title, message and note
   a spending check returns, which a screen translates when it shows
   them; the title and the honesty sentence in the error of a recurring
   payment or swap refused over a limit; the refusal of inheritance
   outside a test network; the form error of the Guardians screen, which
   a box translates. dca.ts and recurring.ts change only where they used
   two of the removed names.
3. ONE CONSTANT STAYS: `OWNER_ROTATION_IMPORTED_NOT_OFFERED` in
   recovery.ts. check-i18n holds that recovery.ts imports nothing of the
   string table, and the builder left that rule as it is; moving the
   sentence needs a decision on the rule (C-111).
4. check-wallet-words holds the half against the record of the tree
   before, retaken by the same method (239 constants where there were
   197, and 518 rows where there were 430; the 430 old rows and the 197
   old constants come out byte for byte): 94 to 111. check-bridge counts
   both places of the read-only sentence, which closes the gap the first
   batch left (465 to 466). check-dca and check-recurring each gain a
   check that a refusal over a limit carries the English title and
   honesty sentence with the app in Spanish too (220 to 221; 257 to
   258). check-i18n loses the pairs of the removed names (its count
   stays 494); check-settings-split gains three moves; the other suites
   read the sentences from the table under the names they had. App
   checks: 17,777 to 17,797.

What the CTO verified:

- The patch's identity; the diff of the six modules, the eleven screens
  and components and the ten existing suites, read in full; of
  check-wallet-words and the records, the builder's account.
- An own comparison, by the script of the first batch pointed at the
  four modules: each of the 42 removed constants has an entry with the
  same English, byte for byte, and the Spanish a screen showed before
  (looked up by the English text) equals the Spanish of the key now
  used. Three are read by a key that the script's pattern does not see
  as newly used (the two scope sentences of Approvals, which were read
  by key already, and the sentence chosen by a condition); the CTO read
  those three places.
- That every component that now reads a sentence by key follows a change
  of language: each of the eleven calls `useI18n()` (the builder added
  the call to the guardians' exposure warning, with a mutant).
- Twenty mutants of the CTO's own in the app's code: the Solana gate's
  title and message swapped; "Send anyway" offered when the limit does
  not allow it; the honesty sentence left out of a Solana refusal; the
  blocked send's alert with another title; the quote note translated
  where it must stay English; the inheritance refusal with another
  sentence; a recurring payment's honesty sentence translated; a
  recurring swap's refusal with another title; two switches announced
  with another sentence; the Guardians form's refusal with another
  sentence; the Inheritance screen without its warning on a main
  network; the heir's note replaced; the import review without its
  warning; the owner change warned with the record note; a failed check
  titled as over the limit; the two revoke notes swapped; Settings' hint
  replaced; the Spending limits screen's warning replaced; Receive with
  the watched note for a recovered account. All twenty are caught by
  named lines.
- The staged secret scan was clean (31 files); the search for the
  private matter of H-04 found nothing in the patch and the message.
- The whole offline runner, alone, on the tree committed: ALL GREEN;
  engine 1,833; app 17,797 across 95 suites (2 live-only skipped);
  repository suites 3,693 across 21; engine types 0 errors across 5
  packages; 130 steps passed, 2 skipped; 457.3 s. The tree committed on
  main equals the one the runner ran on.

Not verified by the CTO: the builder's seventeen planted mutants of the
pins (all caught by its account) were not repeated; of the roughly
seventy moved places on screens, seventeen have a planted mutant and the
rest rest on the rows of check-wallet-words, which the CTO's twenty
mutants met twelve times. On the emulator the half is owed a look
(C-106): Settings' "Spending limits" section and the Spending limits
screen, Guardians, Inheritance, Approvals and Receive for a recovered
account, in English and in Spanish.

Found, and left as it is:

- check-settings-split takes 122 to 231 seconds alone and has twice run
  into the runner's limit of 300 seconds on a loaded machine (once in
  the builder's run, once in the CTO's of this morning); C-111.
- `check-ui-pieces --update-record` still rewrites fields the suite does
  not compare, so the builder edited the three changed lines by hand;
  the stale names in check-i18n's allow-lists stay.
- history.ts keeps a private sentence under the name `NO_ENDPOINT_NOTE`
  with other words; it is listed with its reason in check-wallet-words.
- The builder left an unused name in one screen, which the runner's lint
  caught, and repaired it before the hand-over.

Next: the second half of the batch (b2), then batch (c).

### p36-s44 (2026-12-28): the repair of the second gap, built and reviewed once (slice 36-44; NOT committed, its commit waits for Q-59)

What was built, by the builder of slice 36-43 on top of it (nine files;
the patch is kept outside the repository until the commit). Layer 1, in
the controller: when a successful read of the connections no longer
lists a connection that the read before listed, its waiting requests
leave the queue without an answer, one being acted on is detached, the
arriving ones are marked as left, and one notice names the app by the
name read before ("Disconnected from X; its N waiting request(s) were
removed without an answer."); with nothing waiting there is no notice; a
read that fails ends nothing. Layer 2: at approval, after the device
prompt and the claim and before anything is signed, the provider asks
one function of the controller, which reads the connections afresh and
refuses a request whose connection is not listed ("This connection was
ended, so the request was not signed."), and also refuses when the list
cannot be read; then the chain and the account are checked as before.
Four entries are added to the string table, in English and in a first
Spanish draft.

What the CTO did: the patch's identity; the source read in full; by
reading, that a live connection cannot go missing from a successful read
for a moment (the WalletConnect client is joined to the wallet's list
once and never taken out of it, and a read that throws is a failed
read); sixteen mutants of the CTO's own in the app's code. Fifteen made
a suite fail. ONE DID NOT, AND IT FAILS OPEN: the provider changed to
pass over a refusal for a connection that is gone signs for it, and
every suite passes, because the rule over the provider's source holds
the order of the calls and not that a refusal always leads to the
decline and the return. Four more were noticed only because a built-in
mutant of the suite lost its anchor, not by a row of behaviour: the
account check and the chain check each lost from the new function, a
busy request of another connection detached, the arriving requests of
every connection marked as left. The source is accepted as it is; the
checks are sent back for these three gaps, and both patches are to be
brought onto the tip.

Not established, as recorded under C-108: the installed client end to
end and the provider's approve path were read, not run; nothing was run
on a device. One rare order on the in-app browser's side (a read of the
connections between the bridge's removal of its record and its own
event) would word the notice "without an answer" just before the page is
answered; the outcome is the same.

### The fourth push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `d6da7af..46926ef` at 11:27
UTC on 2026-12-28: five commits, 4d83dec (the records of the third push,
of the second gap and of the weighing for phase 37), 02dcdf2 (slice
36-18, the engine's part), 422ac27 (slice 36-19), d9cccbd (the first
half of the second batch of slice 36-4) and 46926ef (the records of
those three slices). The checks before the push, all on 46926ef: the
whole offline runner in the main checkout, read before the push, ALL
GREEN (engine 1,833; app 17,797 across 95 suites, 2 live-only skipped;
repository suites 3,693 across 21; engine types 0 errors across 5
packages; 130 steps passed, 2 skipped; 509.4 s, while a builder and the
emulator pass ran); the secret scan of each of the five trees, clean
(880, 883, 885, 885 and 885 files, 7 binary files skipped in each); the
CTO's own search of the 3,552 added lines and the 140 message lines,
with nothing found but 26 values of 64 hexadecimal digits, of which 25
are the SHA-256 of a screen's text in
app/scripts/fixtures/ui-containers-before.json and one is the public
topic of the ERC-20 `Transfer` event in
packages/chains-evm/test/eth-read.test.ts; the search for the private
matter of H-04, nothing; no commit from before the history of 2026-12-26
was rebuilt reachable from main. CI on 46926ef: completed, success (read
at 11:39 UTC).

Not pushed, because not committed at the time: the repairs 36-43 and
36-44 (their commits wait for Q-53 and Q-59) and the second half of the
second batch of slice 36-4 (in work).

### p36-s44 (2026-12-28): the second review of the repair of the second gap (slice 36-44; NOT committed, its commit waits for Q-59)

What came back from the builder: the same source, and checks for the
three gaps of the first review. Both patches are on the tip: the patch
of 36-43 applies to d9cccbd and to 46926ef as it is; the patch of 36-44
is made on top of it (nine files, 693 lines added, 18 removed).

What the CTO did. The identity of both patches. That nothing but
app/scripts/check-wc.mjs changed since the first review (116 lines
added, one removed), by building the old and the new patch on the same
tree and comparing them, so the source accepted in the first review is
the source of this patch byte for byte. The 116 lines read in full. The
CTO's own sixteen mutants of the first review, planted again in the
app's code on 46926ef with both patches, a catch now counted only when a
line of the suite other than "a built-in mutant could not be built"
fails: SIXTEEN OF SIXTEEN CAUGHT. The one that failed open in the first
review (the provider passing over a refusal for a connection that is
gone) now fails seven lines; the four that were noticed only by a lost
anchor are each caught by a row of behaviour: the account check lost and
the chain check lost by the rows that ask the new function with the
connection listed, a busy request of another connection detached and the
arriving requests of every connection marked as left by two new rows of
layer 1. The search for the private matter of H-04 in both patches,
nothing. The whole offline runner on 46926ef with both patches, alone:
ALL GREEN (engine 1,833; app 17,973 across 95 suites, 2 live-only
skipped; repository suites 3,693 across 21; 130 steps passed, 2 skipped;
559.1 s).

How the first gap is closed, and its limit. The provider is a React
component that no check runs; the checks read its source. The new rule
takes the provider's code without comments and white space, from the
claim of the request to the smart-account branch, and holds that it is
exactly the re-check, its catch that releases and returns, and one plain
`if (stale)` whose block releases, declines, shows the sentence and
returns; and that `stale` is named five times in the provider and
nowhere else. Eleven mutants of the provider are built into the suite
for it (the refusal narrowed by its code or by its sentence, the answer
set to nothing or dropped, the re-check run on another request, the
smart-account branch moved before the refusal, the release, the alert or
the return taken out, a later reading, a catch that goes on). It is a
rule over text: any edit of that piece, also a harmless one, fails the
row until the expected text is brought up to date, which is meant, given
what the piece guards. What it does not show is what only a run would:
the provider's approve path on a device, which stays owed to the
emulator pass of C-106 when the repair is committed.

Counts with both patches on the tip: check-wc 578 (522 with 36-43 alone,
by the builder's count, not counted again by the CTO), check-browser
340, check-i18n 497, check-wc-5792 161.

Not committed: 36-43 waits for Q-53 and 36-44 for Q-59. Not established,
as before: the installed client end to end; nothing was run on a device.

### p36-emu1 (2026-12-28): the emulator pass owed to slice 36-16 and to the first batch of slice 36-4

What the pass was for (C-106): that the twelve stores moved onto one
reader of the stored envelope (45cb2da) read the records the device
already holds, and that the screens of the first batch of slice 36-4
(bc84d71) show their sentences as before, in English and in Spanish. One
agent drove the AVD "shiba" from 08:32 to 12:56 UTC: the real wallet in
Expo Go under the old code (7040fd0, a cold start), then under the new
code (d6da7af, a new Metro, a cold start), the same screens captured in
both and compared.

Result. 260 pairs of screens (a picture and the screen's text with its
bounds for each). By the CTO's count of the pass's list, 220 pairs are
identical in both; in 40 something differs, and for each the pass names
the cause: the ages and loading states of Activity's rows, a live price,
gas fees, the text cursor, the keyboard over the note sheet, a form
scrolled 21 px differently after a field took focus, and one notice on
the Bridge review whose sentence depends on how old a state the endpoint
serves. No screen under the new code says that a record could not be
read, is damaged or was reset. Contacts, the notes, the inheritance
scan, price alerts, the handle registrations, the accounts, the recovery
records, the spending limits, the multi-signature accounts, Sessions and
passkeys show what they showed; no pending transaction was shown before
or after. The Inbox shows 17 unread before and after.

ONE DIFFERENCE IS NOT EXPLAINED. On pages 4 to 17 of Sessions the
pictures differ in thin lines at the edges of rows, and the bounds of
some rows differ by one pixel; every text, description and the order of
the elements are the same. The pass takes it for the rounding of a
scroll position and did not show it. The CTO read two of these pairs and
found only bounds one pixel apart. sessions.ts is one of the twelve
stores. Owed: the same pages captured twice under the same code (C-112).

Nothing was signed, sent, stored, added or imported; Expo Go's data was
not cleared; no Gradle ran; the fingerprint was used twice to unlock the
app, each time after the keyguard was read as not showing.

What the CTO checked afterwards: the emulator and adb as the pass
reports them; the keyguard not showing; Expo Go in front; Metro one node
process (89595) listening on 8081 from the worktree wt-app50 at d6da7af,
started with EXPO_NO_METRO_LAZY=1; port 8081 forwarded alone; nothing on
8082; the pass's marker file gone; 520 kept files before and 520 after,
in a folder only the owner can read. The CTO removed the old Metro's
worktree (wt-app49) after looking at it.

Found by the pass and not caused by these commits (the same before and
after; C-112): in the Spanish app the refusal and the signer hint of a
multi-signature account's Spending limits gate are English, and so is
the confirm button of the Bridge review; a watched account's Home offers
no Send, Swap or Bridge, so the refusal screens of those three for a
watched account could not be reached from Home. As found, a dialog of
Android ("System UI isn't responding", after a hang of the graphics at
05:03 UTC) lay over Expo Go; the pass answered "Wait".

The pass's own mistakes, by its account: a second Back left Expo Go for
the launcher once (it was reopened, not locked, no reload); two
scrolling commands ran at once in Settings once (nothing was pressed);
one capture showed the WalletConnect project id field and was deleted
unkept; the picture of the dialog found at the start was deleted before
it was kept.

Not reached: the watch-only refusals of Send, Swap and Bridge; the rows
of Activity were not opened (a tap opens the browser); "Refresh status"
in Sessions was not pressed. Not covered, because the pass was briefed
before them: the screens of the second batch of slice 36-4 (d9cccbd and
the half after it), which stay owed (C-106).

### p36-s20a (2026-12-28): six suites onto the shared harness, eleven left as they are (stage 3, slice 36-20, first batch; commit cac868e)

What the slice is: C-65, the check suites of the app that still define a
check function and counters of their own, moved onto
app/scripts/harness.mjs without a change in what any of them prints. By
the pattern `^(async )?function check\(|^const check = ` there are 23
such files under app/scripts: check-harness itself, which stays; 21
other suites named check-*; and test-units.mjs, a registered suite the
plan's count did not include. This batch took seventeen of them.
check-i18n, check-browser, check-simulation and check-spending-policy
were left out because other work in flight edits them.

What was done (eight files; 68 lines added, 89 removed). Six suites now
import their check function and counters from the harness:
check-direct-revoke, check-home, check-i18n-coverage, check-inbox,
check-lanes and check-notifications; the first and the fifth also take
the harness's `errOf`, which is the function they defined. All six
printed a failure on standard output, where the harness's check prints
it on standard error, so the harness gets one more export,
`checkFailuresOnStdout`: the same function, counting into the same two
script-wide counters, with its failure line on standard output. Without
it none of the seventeen could have moved without a change of at least
one byte of a failing run. check-harness holds the new export with four
checks and two mutants (94 checks and 36 mutants; 88 and 34 before); the
anchor of one older mutant was rewritten because its text no longer
exists, and the mutant is still caught. Stores and loaders of the six
were not moved: each differs from the harness's in behaviour (a stored
null, counters, a missing `removeItem`, the wording of a missing
anchor).

The eleven not moved, each with the difference that kept it:

- check-activity and check-token-history print no line for a check that
  holds (355 and 83 lines would be added), and a failure in another
  form.
- check-custom-networks, check-insights and check-nfts print a detail
  that is not a string as JSON (the harness would print `[object
  Object]` or a joined list); such calls exist in each.
- check-names, check-payment-request and check-qr print another form of
  line (no leading spaces, the detail on a line of its own; check-qr
  compares two values and prints both).
- check-readiness prints a detail whenever it is not undefined, so an
  empty one too; 35 of its calls pass one.
- check-screen-protection and check-settings-protection ignore the
  detail their calls pass.

THE CTO'S DECISION: these eleven stay as they are. Moving one would mean
either changing what it prints when it fails, which is what a person
reads when something is wrong, or adding a variant to the harness for
each form, which is the opposite of one shared function. Of the four
suites left for a second batch, by the builder's reading only check-i18n
differs in the stream alone and can move the same way, once slice 36-4
and the two repairs no longer edit it; check-browser, check-simulation
and check-spending-policy differ in form like the eleven. test-units.mjs
has check-qr's form.

How sameness was shown. By the builder: each of the seventeen suites run
on the tree before and after, standard output, standard error and exit
code saved apart and compared byte for byte, for a passing run and for a
run with one planted mutation of an app module (the suites themselves
never edited); all 102 files the same, apart from the process id in a
warning line of Node and one time inside a detail of check-nfts; a
control (check-home moved to the plain check) is reported as different.
By the CTO: the patch's identity and its diff read in full; no other
writing or reading of the counters in the six suites than the closing
line; the check function each of the six defined, taken from git as text
and run as it was, against `checkFailuresOnStdout` over 2,603 argument
lists each (names, conditions and details of every kind, also ones that
throw): no difference in a line, a stream, a counter or what is thrown;
six mutants of the CTO's own in the harness (the new function made the
old one, every failure on standard output, the detail lost, a trailing
space, the counters crossed, a failure on both streams): SIX OF SIX
CAUGHT by named lines of check-harness, and the comparison notices the
five that concern the new function; the builder's saved failing runs of
the six compared again by the CTO; the staged secret scan (8 files) and
the search for the private matter of H-04, nothing; the whole offline
runner on 1422665 with the patch, alone: ALL GREEN (engine 1,833; app
17,803 across 95 suites, 2 live-only skipped; repository suites 3,693
across 21; 130 steps passed, 2 skipped; 456.1 s). The app's count rises
by the six new checks of check-harness.

Not established: the six suites' failing output was compared for one
planted failure each; other failures rest on the function-level
comparison and on the rest of each file being unchanged. Nothing of this
touches the app's code or a device.

### p36-s4b2 (2026-12-28): 40 more sentences read by key (stage 2, slice 36-4, the second half of the second batch; commit 256ce01)

What was built, by the same builder, on d9cccbd and applied by the CTO
on the tip (cac868e) without a conflict. 18 files: 8 under app/src, 7
suites and 3 fixtures. The half is recurring.ts, dca.ts,
subscriptions.ts and simulation.ts, which hold 44 of the constants (13,
12, 8 and 11; the builder's recount on d9cccbd gives 124 constants
outside the app lock, in 32 modules).

1. 40 constants that repeated an entry of the string table word for word
   are removed (recurring 13, dca 12, simulation 9, subscriptions 6),
   and each place reads the entry by its key. The string table does not
   change: en.ts, es.ts and the English snapshot are not in the patch.
2. As before: a screen asks for the entry in the app's language
   (`t(key)`); what leaves a module as English asks for the English
   entry (`translateIn('en', key)`): the reason of a recurring payment
   or swap whose key is gone, the message of the two confirmation
   dialogs, the notes of a balance preview that is not available, which
   the component translates when it shows them, and the reservation note
   appended to an error of the recurring-swap form, which was English in
   the Spanish app before and still is.
3. FOUR CONSTANTS STAY. `SUBSCRIPTION_KEY_WARNING` and
   `SUBSCRIPTION_KEY_CLIPBOARD_WARNING` stay exported under their names,
   made from the English entry, because documents cite them by name
   (docs/THREAT_MODEL.md, T-98; docs/ARCHITECTURE.md;
   docs/PERSONAL_AGENT_THREATS.md); the screens read the same entries by
   key. `ENS_NAME_TOKEN_PHRASE` stays because check-i18n holds that it
   is English in every language. `PREVIEW_AA_NOTE` waits for batch (c):
   aa.ts imports it and four screens pair it with a sentence of aa.ts.
4. check-wallet-words holds the half against the record of the tree
   before, retaken by the same method (281 constants where there were
   239, and 573 rows where there were 518; the old ones come out byte
   for byte): 111 to 133. Its new rows include the sentences that reach
   a screen through a function, in English and in Spanish: the reason
   and the status lines of a record whose key is gone, the key status of
   a subscription that expired before its key was handed over, the
   confirmation messages, a preview with no endpoint, with a method the
   endpoint does not know and with an answer that cannot be read, and
   the tags of the pinned staking and lending tokens. check-dca and
   check-recurring each plant a mutant of their own for the check of a
   refusal over a limit, which the CTO had asked of the first half (221
   to 223; 258 to 260). check-i18n loses the pairs of the removed names
   (its count stays 494). App checks: 17,803 to 17,829.

What the CTO verified:

- The patch's identity; the diff of the four modules, the two screens
  and the two components, read in full; of the suites and the records,
  the builder's account.
- An own comparison, by the script of the first batch pointed at the
  four modules: each of the 40 removed constants has an entry with the
  same English, byte for byte, and the Spanish a screen showed before
  equals the Spanish of the key now used. Seven are read by a key the
  script's pattern does not see as newly used (the two key status lines
  and the expired key's status, the two token tags and the two preview
  notes chosen by a condition); the CTO read those places: the first
  five read the entry by key before the patch already.
- That the removed names appear in no file outside app/ but the history
  records of earlier phases, and in no script under scripts/; inside
  app/ only in the suites and their fixtures.
- That every component that now reads a sentence by key calls
  `useI18n()`.
- Twenty-two mutants of the CTO's own in the app's code, a catch counted
  only for a named line: the two key-gone reasons crossed; the payment
  confirmation ending in Spanish; the swap confirmation ending with the
  payment's sentence; a preview with no endpoint told as an endpoint
  that did not answer; the two notes of an unusable answer swapped; the
  kept key warning made from the clipboard entry; the kept clipboard
  warning made in Spanish; and fourteen places on the two screens and
  the two components showing another entry (the swap form's warning, the
  key holder of the swap review, the setup-gas note, the completed swap,
  the hand-over warning, the audit notes swapped, the expired
  subscription, the reservation note, the reminders note, the label of
  the installed permission id, the payments card note, the preview's
  unreachable note and footnote, the Copy warning). TWENTY-TWO OF
  TWENTY-TWO CAUGHT.
- The staged secret scan was clean (18 files); the search for the
  private matter of H-04 found nothing in the patch and the message.
- The whole offline runner, alone, on the tree committed: ALL GREEN
  (engine 1,833; app 17,829 across 95 suites, 2 live-only skipped;
  repository suites 3,693 across 21; 130 steps passed, 2 skipped; 372.7
  s). The tree committed on main equals the one the runner ran on.

Not verified by the CTO: the builder's sixteen planted mutants of the
pins and its run on the tree before with the new rows (where, by its
account, only the four lines that claim the move fail) were not
repeated. What `Alert.alert` shows for the two confirmation messages on
a device was not looked at; the string handed to it is the same English.
On the emulator the half is owed a look (C-106): Sessions' list of
recurring payments and the form of a new one, the recurring-swap form,
and a balance preview, in English and in Spanish.

Found, and left as it is:

- In Spanish the key holder of a subscription reads "en poder de el
  comercio" where "del comercio" is right: the phrase is joined from two
  entries. A sentence's words are not changed by this slice; it goes to
  the words of slice 36-23 (C-112).
- T-98 of the threat model names the clipboard warning by its constant;
  the screen now shows the entry with the same words. The documents
  could name the entry's key; they are not edited here.
- A comment in recurring.ts (in `recurringKeyStatusText`) still speaks
  of "the two constants above", which the patch removed. The CTO saw it
  while the whole run was going and did not change the tree under it;
  the builder repairs it in batch (c).

Next: batch (c), the other modules, with `PREVIEW_AA_NOTE`. The repairs
36-43 and 36-44 touch four of its modules (aa.ts, aa-config.ts,
activity-sentences.ts, walletconnect.ts) and will be brought onto its
result.

### The fifth push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `46926ef..0aab5cc` at 13:20
UTC on 2026-12-28: four commits, 1422665 (the records of the fourth push
and of the second review of slice 36-44), cac868e (the first batch of
slice 36-20), 256ce01 (the second half of the second batch of slice
36-4) and 0aab5cc (the records of the emulator pass and of those two
slices). The checks before the push, all on 0aab5cc: the whole offline
runner in the main checkout, read before the push, ALL GREEN (engine
1,833; app 17,829 across 95 suites, 2 live-only skipped; repository
suites 3,693 across 21; engine types 0 errors across 5 packages; 130
steps passed, 2 skipped; 366.3 s); the secret scan of each of the four
trees, clean (885 files each, 7 binary files skipped); the CTO's own
search of the 1,488 added lines and the 107 message lines, with nothing
found but nine values of 64 hexadecimal digits, each the SHA-256 of a
screen's text in app/scripts/fixtures/ui-containers-before.json; the
search for the private matter of H-04, nothing; no commit from before
the history of 2026-12-26 was rebuilt reachable from main. CI on
0aab5cc: completed, success (read at 13:35 UTC).

Not pushed, because not committed at the time: the repairs 36-43 and
36-44 (their commits wait for Q-53 and Q-59) and the third batch of
slice 36-4 (in work).

### p36-s4c1 (2026-12-28): 41 more sentences read by key (stage 2, slice 36-4, the first half of the third batch; commit 04e8e77)

What was built, by the same builder, on 256ce01 and applied by the CTO
on the tip (0aab5cc) without a conflict. 70 files: 40 under app/src (172
lines added, 390 removed), 27 suites and 3 fixtures. The third batch is
the modules the first two left; this half is the ones the two repairs of
slices 36-43 and 36-44 do not touch.

1. 41 constants that repeated an entry of the string table word for word
   are removed in fifteen modules: under config endpoint-probe.ts (2),
   endpoint-url.ts (1), evm-chain.ts (1) and readiness.ts (3); under
   wallet account-ids.ts (4), ens-names.ts (1), history-controller.ts
   (1), passkeys.ts (5), portfolio.ts (6), risk.ts (2),
   screen-protection.ts (3), send.ts (3), sessions.ts (2), spl-tokens.ts
   (2) and token-gas.ts (5). Each place reads the entry by its key. The
   string table does not change: en.ts, es.ts and the English snapshot
   are not in the patch.
2. As before: a screen asks for the entry in the app's language
   (`t(key)`); what leaves a module as English asks for the English
   entry (`translateIn('en', key)`): the detail of a network read that
   failed, the refusal of an address that is not an https address (and
   the refusal of a custom network's address made from it), the
   readiness reasons of the 28 features and their plain form, the reason
   of the passkey gate, and the sentence of a session, a recurring
   payment and a recurring swap whose endpoint did not answer. The
   modules that now read the table when they load (readiness.ts, and the
   kept constants below) can do so without a cycle:
   app/src/i18n/index.ts imports only en.ts and es.ts, which import
   nothing.
3. SIX CONSTANTS STAY exported under their names, made from the English
   entry, because documents cite them by name:
   `IMPORTED_KEY_NOT_BACKED_UP`, `PASSKEY_GATE_NOTE_NO_RP_ID`,
   `PASSKEY_SELF_CALL_RISK`, `ERC7715_LIMITATION_NOTE`,
   `SESSIONS_WIPE_WARNING` and `REBASING_TOKEN_NOTE`. The screens read
   the same entries by key. Not moved: `MULTISIG_ERC1271_REFUSAL`, whose
   sentence is the engine's, and `PHRASE_UNREADABLE_MESSAGE` of
   storage.ts, which belongs to the key vault (H-24).
4. Three components now read the table themselves and so call
   `useI18n()` themselves, where before they handed a constant to a box
   that translated it: the notice of an imported key, the notice of a
   watched account, and the body of a permission request in the approval
   sheet. Five sections of Settings take `t` from the `useI18n()` they
   already called, where they took `localize`.
5. The Portfolio's note about its reads was a constant built from the
   module's two numbers (at most 60 reads per refresh, 4 at a time); the
   entry holds the figures as text. What ties them now is indirect:
   check-portfolio holds the module's numbers at 60 and 4 and the
   entry's words "at most 60 per refresh", and check-wallet-words holds
   the whole sentence against the record. A direct comparison of the
   entry with the module's numbers is asked of the builder with the
   second half.
6. check-wallet-words holds the half against the record of the tree
   before, retaken by the same method: 133 to 178, with rows, in English
   and in Spanish, for the sentences that reach a screen through a
   function. check-i18n loses the pairs of the removed names (its count
   stays 494); for the two sentences of a failed network read it now
   compares the entry with what `describeNetworkFailure` hands on. App
   checks: 17,829 to 17,874.
7. ONE FLOOR IS LOWERED, AND THE CTO ACCEPTS IT. check-i18n-coverage
   asked that more than 20 texts of the form `<T>{CONSTANT}</T>` resolve
   to an English entry, as a sign that its scan reads the screens.
   Fifteen such places now read the table by key, so 19 of 34 are left
   (the CTO's count on both trees), and the floor is 15. The check's
   other half, that none of the resolved texts is missing from the
   table, is unchanged. The floor is not lowered again: if the second
   half takes the count under 15, the sign is given another way (a probe
   with a known constant), which the builder is told.

What the CTO verified:

- The patch's identity; the whole diff under app/src, read in full; of
  the suites, the changes to check-i18n and check-i18n-coverage, read in
  full, and for the rest the builder's account.
- An own comparison, by the script of the first batch pointed at the
  fifteen modules and at a fresh worktree of the tip as the tree before:
  each of the 41 removed constants has an entry with the same English,
  byte for byte, and the Spanish a screen showed before equals the
  Spanish of the key now used. Nine are read by a key the script's
  pattern does not see as newly used; the CTO read those places: seven
  read the entry by key before the patch already (two of risk.ts, five
  of token-gas.ts), and two are the one condition in readiness.ts that
  picks the protected or the unprotected phrase. The six kept constants,
  the custom network's refusal and the list of the 28 features'
  readiness have the same values before and after, compared as loaded
  modules.
- That the removed names appear in no tracked file outside app/ but the
  two history records of phases 1 to 27, and inside app/ only in the
  suites and their fixtures.
- That every component that now reads a sentence by key calls
  `useI18n()`.
- Forty-six mutants of the CTO's own in the app's code, a catch counted
  only for a named line: a sentence shown from another entry on each
  changed screen and section (Home, Receive, Send, Activity, Portfolio,
  Passkey, Multisig, Cold sign, Sessions, the approval sheet, the two
  notices, and Settings' sections for the endpoints, the two indexers,
  the bundler, the passkey, the developer switch and screen protection);
  the sentences that leave a module made in Spanish or from another
  entry (a failed read, the https refusal, the custom network's refusal,
  the plain reasons, one readiness reason, the passkey gate, a session,
  a payment and a swap with no answer, the SPL reason); and the kept
  constants made in Spanish or from another entry. FORTY-FIVE OF
  FORTY-SIX CAUGHT. Not caught: a mint address that is base58 text of
  another length than 32 bytes refused with another sentence. No suite
  reaches that line, before the patch or after it (the suites try only a
  text that is not base58); the CTO read the line, which reads the same
  entry as the line above it. The builder adds a row for it with the
  second half.
- The staged secret scan was clean (70 files); the search for the
  private matter of H-04 found nothing in the patch and the message.
- The whole offline runner, alone, on the tree committed: ALL GREEN
  (engine 1,833; app 17,874 across 95 suites, 2 live-only skipped;
  repository suites 3,693 across 21; engine types 0 errors across 5
  packages; 130 steps passed, 2 skipped; 389.6 s). The tree committed on
  main equals the one the runner ran on.

A mistake of the CTO's in this review, found and repaired before
anything was committed: the first run of the comparison took as the tree
before a builder's worktree whose app/src was one batch older than the
tip (the CTO misread a check of its own that had said so). On it the
coverage check resolved 47 texts, which seemed to contradict the
builder's 34. The comparison, the reading of the nine places and the
count were redone on a fresh worktree at 0aab5cc; the figures above are
from that.

Not verified by the CTO: the builder's planted mutants of the pins (by
its account four of them, in check-aa-urls, check-sessions,
check-recurring and check-dca, are not caught by the suite named but
their forms are caught by check-wallet-words) and its run on the tree
before with the new rows were not repeated. On the emulator the half is
owed a look (C-106): Settings' Privacy, Network endpoints, Passkey and
Developer sections, the Passkey screen, Portfolio, the notices of an
imported and of a watched account, in English and in Spanish.

Found by the builder, outside the slice, and left as they are (C-113):

- `installPasskey` throws the sentence about Expo Go when the
  relying-party id is not configured, where `passkeyGate` gives the
  sentence about the relying-party id for the same state. It was so
  before the move.
- Two exported English constants are not entries of the table:
  `APP_PIN_FORCES_MESSAGE` (PrefsContext.tsx) and `OFFLINE_NOTE`
  (connectivity.ts).
- `WarningBox` re-focuses an announced warning when its text changes. A
  box that now receives the translated sentence would do so on a change
  of language; none of the boxes changed here is an announced one.

Next: the second half, the modules the two repairs also touch
(aa-wording.ts, aa-config.ts, aa-display.ts, aa.ts,
activity-sentences.ts, walletconnect.ts, wc-sent.ts) and
`PREVIEW_AA_NOTE`; then the repairs are brought onto its result.

### The sixth push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `0aab5cc..ffccb23` at 15:34
UTC on 2026-12-28: two commits, 04e8e77 (the first half of the third
batch of slice 36-4) and ffccb23 (the records of the fifth push and of
that half). The checks before the push, all on ffccb23: the whole
offline runner in the main checkout, read before the push, ALL GREEN
(engine 1,833; app 17,874 across 95 suites, 2 live-only skipped;
repository suites 3,693 across 21; engine types 0 errors across 5
packages; 130 steps passed, 2 skipped; 407.4 s); the secret scan of each
of the two trees, clean (885 files each, 7 binary files skipped); the
CTO's own search of the 1,633 added lines and the 63 message lines, with
nothing found but ten values of 64 hexadecimal digits, each the SHA-256
of a screen's text in app/scripts/fixtures/ui-containers-before.json or
ui-home-before.json; the search for the private matter of H-04, nothing;
no commit from before the history of 2026-12-26 was rebuilt reachable
from main. CI on ffccb23: completed, success (read at 15:49 UTC).

Not pushed, because not committed at the time: the repairs 36-43 and
36-44 (their commits wait for Q-53 and Q-59) and the second half of the
third batch of slice 36-4 (in work).

### The Chairperson's second answers of 2026-12-28 (Q-48 to Q-60)

The Chairperson answered in chat, with docs/OPEN_ITEMS.md open, word for
word:

"regarding your open questions: Q-48: go with architect Shiba
recommendation Q-49-60: defer to your recommendations (repairs and fixes
seem to make sense, request explicit clarification if you don't know
about a decision or you are on the fence... alternatively hire a expert
Shiba...)"

The CTO's reading, question by question. Each recommendation named is
the one the register held in the question's row when the answer was
given.

1. Q-48, THE CUT: the architect recommended cut C, and so did the CTO,
   so THE CUT IS C (H-27). Phase 36 is the cleanup with Settings as an
   index, the one side margin, the one test mode, the burn-address
   warning, the two mock-ups, Send's flow split and the one confirm
   layout. Home, the one "Pay from" choice and the first run and backup
   (decisions 3, 6 and 7; slices 36-38 to 36-41) leave phase 36 for a
   phase 38 after the mandate feature. Phase 37 stays the mandate
   feature (H-23).
2. Q-49, one test mode: (1) the user is asked once, at the first launch
   after the update, and until they answer every chain stays on the
   network it was on; (2) the three separate switches go; (3) Dogecoin's
   card is shown without an address or a balance and marked "No test
   network"; (4) the choice of the EVM network stays, limited to test
   networks while test mode is on, starting on Ethereum Sepolia (H-28;
   slice 36-29).
3. Q-50, the one confirm layout: (1) nothing that asks for an action or
   names a risk to funds, keys or privacy is ever folded behind
   "Details"; the reviewers propose the folded lines screen by screen,
   and a line that is a warning today is folded only after the
   Chairperson is asked; (2) the amount that leaves is never rounded; a
   fee and a total are shortened to six significant digits, rounded up
   only, with the exact figure one tap away (H-28; slices 36-31 to
   36-35).
4. Q-51, "Pay from": as today; every form starts on the regular account,
   no last choice is remembered silently, and a smart account is offered
   exactly where today's switch offers it (H-28; with decision 6, now in
   phase 38).
5. Q-52: the search for accounts already in use after an import and the
   listing of the smart account's NFTs and approvals are NOT built with
   decisions 6 and 7; they are planned later as new work (H-28).
6. Q-53 and Q-59, THE TWO REPAIRS: yes to both. Slice 36-43 (a connected
   app's call with data to a smart account the connected regular account
   owns is refused before the approval sheet) and slice 36-44 (the
   waiting requests of a connection the user has ended are removed with
   a notice, and a request whose connection is gone is refused after the
   device prompt and before any signature) are committed once they are
   brought onto the result of slice 36-4 and verified there (H-29).
7. Q-54, the mock-up of Home: the reviewers' choices, 1B, 2B, 3A, 4A,
   5A, 6A and 7B. Q-55, the mock-up of the first run and backup: C1 A,
   C2 A, C3 A, C4 B, C5 A. Both screens are built in phase 38 under the
   cut (H-30). The CTO does not know whether the Chairperson opened the
   two mock-up files; H-26 asked that each is shown before its screen is
   built, so each is shown again when phase 38 plans its screen.
8. Q-56, Q-57 and Q-58, PHASE 37: yes to each. A throwaway recovery
   phrase may be made off the device for the restore test, under the
   limits the question states;
   docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md may gain a sixth way,
   for the stand-in agent's throwaway key, under the cap the question
   states; and the first build offers the regular account alone as the
   source of a budget (H-31). Nothing of phase 37 is begun before phase
   36 closes, and the rule file is edited when phase 37 opens.
9. Q-60, the send of SOL: yes. Slice 36-46 gives the send of SOL the
   treatment the Solana token send and the EVM sends have, and corrects
   the wording of a Bitcoin or Dogecoin broadcast answered with a server
   error (H-29).
10. HOW THE CTO DECIDES FROM HERE (H-32): where the CTO does not know
    what a decision should be, or is on the fence, it asks the
    Chairperson explicitly or hires an expert reviewer for that
    question; it does not settle such a decision by itself.

Not answered by this message, and still open: the five status words
(Q-02), and the older questions Q-43, Q-26 to Q-31, Q-09 and Q-13.

What follows at once: the commits of the two repairs after the last half
of slice 36-4; the plan's slices 36-38 to 36-41 marked as moved to phase
38; slice 36-46 and the slices of the cut that were waiting (36-27 to
36-37 as the plan orders them) may begin as their turn comes.

### p36-s4c2 (2026-12-28): the last 20 sentences read by key; slice 36-4 is done (stage 2, the second half of the third batch; commit 8967d95)

What was built, by the same builder, on 04e8e77 and applied by the CTO
on the tip (ffccb23) without a conflict. 32 files: 17 under app/src (8
wallet modules, 9 components and screens), 11 suites, the helper
swap-trace.mjs and 3 fixtures.

1. 20 constants that repeated an entry of the string table word for word
   are removed in seven modules: aa-config.ts (1), aa-wording.ts (5),
   aa-display.ts (1), aa.ts (1, and its re-exports of the seven before
   it), simulation.ts (1), walletconnect.ts (7) and wc-sent.ts (4). Each
   place reads the entry by its key. The string table does not change.
   None of the 20 is kept under its name: no document cites one.
2. As before: a screen asks for the entry in the app's language; what
   leaves a module as English asks for the English entry: the note of a
   Kernel deployment (`kernelDeploymentNote`), the deployment line under
   a smart account's address, the note of a balance preview
   (`aaPreviewNote`), the note appended to a refused Kernel deployment
   (`describeAaError`), the status line of the WalletConnect project id,
   and the inbox line of a request sent for a dApp whose name is not
   known.
3. TWO PLACES KEEP ENGLISH IN EVERY LANGUAGE, as before, and now say so
   by asking for the English entry: the label of the control that
   removes a saved project id (the settings field hands it to a button,
   which translates it, and to the confirmation dialog's button, which
   shows it as given), and the sentence the cold-sign confirm appends
   for a fee the account pays itself. Both are findings below, not
   repairs.
4. Two components of the approval sheet that already read the table
   (`SmartAccountTxBody` and `IdentityBanner`) now call `useI18n()`
   themselves, so they follow a change of language while the sheet is
   open. This is the one change of behaviour in the half.
5. NOT MOVED: `YOUR_SMART_ACCOUNT` of activity-sentences.ts, which by
   the recorded decision of phase 35 (C-95) equals an entry only by
   coincidence. REMOVED WITHOUT A PLACE TO MOVE:
   `IDENTITY_RISK_SWITCH_LABEL`, which no screen used (C-95 said so);
   the switch read its entry by key already.
6. aa.ts keeps a bare `import './simulation.ts'`, so that the modules
   are evaluated in the order they were; check-aa-split holds that
   order.
7. THE THREE THINGS THE REVIEW OF THE FIRST HALF ASKED FOR (C-113 (1))
   are in the patch. check-spl-tokens tries a mint address that is
   base58 text of 31 and of 33 bytes: refused as not a mint address,
   before any request, in English and in Spanish. check-portfolio
   compares the note about the Portfolio's reads with the module's two
   numbers, in English and in Spanish. The floor of check-i18n-coverage,
   which this half takes the count under (19 to 14), is replaced by two
   probes on a copy of one screen: a constant that is an entry must add
   exactly one resolved text and nothing to report, and a constant that
   is no entry must be reported.
8. check-wallet-words holds the half against the record of the tree
   before, retaken by the same method: 178 to 213.
   check-settings-split's rule for a moved place now also accepts a
   place that hands on the entry's English, and holds its English only.
   App checks: 17,874 to 17,924 (check-aa-split 81 to 87,
   check-i18n-coverage 28 to 30, check-portfolio 75 to 76,
   check-settings-split 98 to 102, check-spl-tokens 285 to 287,
   check-wallet-words 178 to 213; every other suite as before).

SLICE 36-4 IS DONE. By the builder's recount on the result, 79 sentence
constants are left that equal an entry: 65 in the modules of the app
lock, which are slice 36-5, and 14 outside, each kept for a reason that
is recorded: eleven that documents or a check cite by name,
`MULTISIG_ERC1271_REFUSAL` (the engine's sentence),
`PHRASE_UNREADABLE_MESSAGE` (the key vault, H-24) and
`YOUR_SMART_ACCOUNT`. The CTO did not repeat the recount.

What the CTO verified:

- The patch's identity; the whole diff under app/src, read in full; of
  the suites, the changes to check-i18n-coverage, check-spl-tokens,
  check-portfolio and check-settings-split, read in full, and for the
  rest the builder's account.
- That what the screens now hand on already translated reaches a
  receiver that translated it before, so that nothing a user sees
  changes: the balance preview shows its note through `localize`; the
  settings field shows the dialog's title and message through
  `localize`, and the button translates its spoken label; and that the
  two places of item 3 were shown as given before.
- An own comparison, by the script of the first batch pointed at the
  seven modules and at a fresh worktree of the tip as the tree before:
  each of the 20 removed constants has an entry with the same English,
  byte for byte, and the Spanish a screen showed before equals the
  Spanish of the key now used. Five are read by a key the script's
  pattern does not see as newly used; the CTO read those places: the
  neutral Kernel note (flagged twice, in its module and as aa.ts's
  re-export) and the two status lines are each picked by a condition
  between two keys, and the fifth is the unused constant of item 5.
- That the 20 removed names appear in no file under app/src, and outside
  app/ only in the history records and, for
  `IDENTITY_RISK_SWITCH_LABEL`, in C-95 of the register, which this
  batch of records brings up to date.
- Thirty-five mutants of the CTO's own in the app's code, a catch
  counted only for a named line: the sentences that leave a module made
  in Spanish, swapped or from another entry (the Kernel note three ways,
  the not-deployed line, the preview note two ways, the refused
  deployment, the inbox line, the status line two ways); a sentence
  shown from another entry on each changed component and screen (the
  deposit row three ways, the sent view's three receipt lines, the
  approval sheet, Bridge, Cold sign, Lend, Send, Staking, Swap, and the
  four texts of the clear control); and three for the first half's asks:
  the mint address of another length refused with another sentence, the
  Portfolio's note saying another figure, and the module reading another
  number. THIRTY-FIVE OF THIRTY-FIVE CAUGHT, the mint address by the two
  new lines of check-spl-tokens.
- The staged secret scan was clean (32 files); the search for the
  private matter of H-04 found nothing in the patch and the message.
- The whole offline runner, alone, on the tree committed: ALL GREEN
  (engine 1,833; app 17,924 across 95 suites, 2 live-only skipped;
  repository suites 3,693 across 21; engine types 0 errors across 5
  packages; 130 steps passed, 2 skipped; 385.3 s). The tree committed on
  main equals the one the runner ran on.

Not verified by the CTO: the builder's 25 planted mutants and the 35 of
check-wallet-words' new block, and its two mutants of a copy of
check-i18n-coverage, were not repeated. On the emulator the half is owed
a look (C-106): Settings' WalletConnect section with a saved project id
(the status line, the clear button and its dialog); the confirm of a
smart-account send for an account not yet deployed (the Kernel note, the
self-paid sentence, the deposit note); the connected-app sheet for a
smart account (the preview note, the identity banner's switch, the sent
view's receipt lines); in English and in Spanish.

Found by the builder, and left as they are (C-114):

- The cold-sign confirm shows the Kernel deployment note and the
  self-paid sentence in English in the Spanish app, where Send and
  Settings translate both; whether the account card's deployment line is
  translated was not looked at.
- The settings field shows the clear control's label translated on its
  button and as given on the dialog's button.
- `SMART_ACCOUNT_DEPLOYED_NOTE` ("Deployed.") is an exported English
  constant equal to an entry; the count skips it because it is one word.
- check-i18n's list `P29L_T_EXPRS` still holds names that no longer
  exist; the builder left it so as not to come near the hunks of the
  repair 36-44.
- `check-ui-pieces --update-record` rewrites a field the suite does not
  compare in about 49 places (as C-111 (3) says); the builder edited the
  one changed row by hand.

The two repairs: by the builder's trial in a scratch index, the patches
of slices 36-43 and 36-44 apply on this half's result. The half and
36-43 both touch aa-config.ts, aa.ts, walletconnect.ts, check-aa-split
and check-wc; the half and 36-44 both touch check-i18n and check-wc. The
suites were not run with them on top; that is the next step, now that
the Chairperson has answered Q-53 and Q-59 with yes.

### p36-s43 and p36-s44 (2026-12-28): the two repairs are committed, and what the first one leaves open (commits 9b6149b and e3838c3)

The Chairperson answered Q-53 and Q-59 with yes (the second answers of
2026-12-28, H-29). Slice 36-4 had ended meanwhile (8967d95), so the two
patches were brought onto its result first.

What the CTO did:

- Both patches apply on 8967d95 unchanged, by `git apply --index`, with
  the patch ids of the reviews (e19a8b2a… and b5fbfeda…): no builder was
  needed to bring them over. The suites they touch pass on that tree
  (check-aa-split 87, check-wc 578, check-wc-5792 161, check-wc-host
  133, check-browser 340, check-i18n 497, check-aa 575).
- The CTO's own mutants of both reviews were run again on that tree, the
  nineteen of 36-43 and the sixteen of 36-44, every one planted. For
  36-44, SIXTEEN OF SIXTEEN fail a named line. For 36-43, EIGHTEEN OF
  NINETEEN fail a named line, and one is noticed only because two
  built-in mutants of check-wc lose their anchor: the controller asking
  for the list of the active account where it must ask for the account
  the connection is bound to. The review of the second round had counted
  that as a catch (nineteen of nineteen); it was counted before the CTO
  began to count named lines only. The source is right there (it reads
  the bound address); a row of behaviour for it is asked of the builder
  with slice 36-47.
- 36-43: the staged secret scan clean (13 files), the search for the
  private matter of H-04 nothing, and the whole offline runner, alone,
  on the tree committed: ALL GREEN (engine 1,833; app 18,037 across 95
  suites, 2 live-only skipped; repository suites 3,693 across 21; engine
  types 0 errors across 5 packages; 130 steps passed, 2 skipped; 399.8
  s). Committed as 9b6149b; the tree on main equals the one the runner
  ran on.
- 36-44: the staged secret scan clean (9 files), the search nothing, and
  the whole offline runner, alone, on the tree committed: ALL GREEN
  (engine 1,833; app 18,100 across 95 suites, 2 live-only skipped;
  repository suites 3,693 across 21; engine types 0 errors across 5
  packages; 130 steps passed, 2 skipped; 449.7 s). Committed as e3838c3;
  the tree on main equals the one the runner ran on.

WHAT 36-43 DOES NOT COVER, found by the CTO while writing its commit
message. The list of the smart accounts an owner controls
(`ownedSmartAccountsFor`) leaves out, by its own comment, a
SimpleAccount, a multi-signature account and a recovered account linked
on another network only, because their address needs a network request
or because the key does not control them alone. The CTO had read that
comment in the review and did not record it as a limit. For the
SimpleAccount it is an open part of the same gap: the CTO read the
contract's source (eth-infinitism account-abstraction at the tag v0.7.0,
contracts/samples/SimpleAccount.sol, the version the engine's
simple-account.ts names): `execute` and `executeBatch` accept a caller
that is the EntryPoint or the owner (`_requireFromEntryPointOrOwner`).
What guards the upgrade of the account was not read to the end. So on a
network configured with the account type "simple", a connected app's
call with data from the regular account to that owner's SimpleAccount
is, by the CTO's reading of the list, still put to the approval sheet,
unless the controller holds a smart-account binding for it. NOT
ESTABLISHED: no probe was run, and nothing was sent on a chain. For the
multi-signature account nothing was read. The smart account works on
test networks only in this version.

The repair of that part is slice 36-47, briefed to the builder of the
two repairs: a probe first, then the SimpleAccount in the list, with
every call with data refused when its address cannot be known; and a
report, from sources, on a multi-signature account in which the
connected key alone reaches the threshold. The CTO reads it as covered
by the yes to Q-53, the rule being the same one on a second account
type, and tells the Chairperson.

What the two repairs change for a user, as the Chairperson is told: a
connected app's request that calls one of the user's own smart accounts
with data is refused before any sheet, and the app is told why; when the
wallet cannot read which smart accounts an account controls, every call
with data from that account is refused until it can; when the user ends
a connection, its waiting requests disappear with one notice
("Disconnected from X; its N waiting request(s) were removed without an
answer."); and a request whose connection is gone, or cannot be shown to
exist, is not signed ("This connection was ended, so the request was not
signed."). Four sentences are new in the string table, in English and in
a first Spanish draft.

Not established, as before: nothing of either repair has been seen on a
device; the installed WalletConnect client end to end and the provider's
approve path were read, not run. The emulator pass that is owed looks at
both (C-106).

The threat model gets its two rows with this entry: F-122 (C-107) and
F-123 (C-108).

### The seventh push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `ffccb23..d5a22d5` at 18:22
UTC on 2026-12-28: four commits, 8967d95 (the second half of the third
batch of slice 36-4, which ends the slice), 9b6149b and e3838c3 (the
repairs 36-43 and 36-44) and d5a22d5 (the records of the sixth push, of
the Chairperson's second answers, of that half and of the repairs). The
checks before the push, all on d5a22d5: the whole offline runner in the
main checkout, read before the push, ALL GREEN (engine 1,833; app 18,100
across 95 suites, 2 live-only skipped; repository suites 3,693 across
21; engine types 0 errors across 5 packages; 130 steps passed, 2
skipped; 387.2 s); the secret scan of each of the four trees, clean (885
files each, 7 binary files skipped); the CTO's own search of the 3,461
added lines and the 175 message lines, with nothing found but seven
values of 64 hexadecimal digits, each the SHA-256 of a screen's text in
app/scripts/fixtures/ui-containers-before.json; the search for the
private matter of H-04, nothing; no commit from before the history of
2026-12-26 was rebuilt reachable from main. CI on d5a22d5: completed,
success (read at 18:37 UTC).

Not pushed, because not built at the time: slices 36-47, 36-5 and 36-8
(in work).

### p36-s47 (2026-12-28): the SimpleAccount joins the owned smart accounts (slice 36-47; commit 9003cdb)

The part of C-107 that slice 36-43 left open, built by the builder of
the two repairs and reviewed by the CTO.

THE PROBE FIRST, run offline by the builder on the tree before any
change (the tree of e3838c3): on Ethereum Sepolia with a stored
configuration of the account type "simple" and a stand-in factory, a
connection made with the regular account had a call with call data to
that account's SimpleAccount QUEUED for the approval sheet, the list of
owned smart accounts holding the pinned Kernel account alone; with a
smart-account binding of that owner and network the same call was
declined. The reading of p36-s43 is confirmed. The probe and its output,
before and after, are in .local/p36/slices/p36-s47-evidence/.

THE REPAIR. When the network is stored with the account type "simple"
and a factory, `ownedSmartAccountsOfOwner` (activity-sentences.ts) also
lists the owner's SimpleAccount. The app keeps that address nowhere
between runs, so it is read: `readSimpleAccountAddress` goes through the
node the wallet uses for the network, checks the node's chain id, and
asks the factory's getAddress(owner, salt) with the engine's
`createSimpleAccountSpec`, the call a send makes, with the salt
`smartAccountSaltFor` gives. The wait is bounded at eight seconds. No
reader, a read that fails or comes late, a node of another chain, or an
answer that is not an address makes the list count as not known, and the
controller then refuses every call with call data with the sentence
36-43 added; a plain transfer is served. A network with no factory (also
one with nothing stored) or with a Kernel factory is answered without a
read, exactly as before. No sentence is added and no entry of the string
table changes. Seven files, 463 lines added and 40 removed; the patch id
is c64972c377174fb0d4fb06e70b75948d89bb5207 and the patch was applied
unchanged.

WHAT A USER OF SUCH A NETWORK WILL NOTICE, and the Chairperson is told:
every transaction request a connected app makes with the regular account
now waits for that read before the approval sheet opens, a plain
transfer included (two requests to the node; at most eight seconds when
the node does not answer). The address is not kept between requests. A
network that is not configured with a SimpleAccount factory, which is
every network as the wallet is installed, is not affected.

What the CTO verified:

- The contract fact the code comment states, at the source:
  eth-infinitism account-abstraction at the tag v0.7.0,
  contracts/samples/SimpleAccount.sol, downloaded and read (150 lines).
  `execute` calls `_requireFromEntryPointOrOwner()`, which accepts the
  entry point or the owner; `_authorizeUpgrade` calls `_onlyOwner()`,
  which accepts the owner or the account itself. The entry of p36-s43
  had left the upgrade unread; it is read now.
- The whole diff of the app's source, read. The six new entries of
  check-key-import's blind-spot list name the reader's own parameters
  and calls (the endpoint runner, the node, the reader, the time bound's
  reject, the spec's getAddress); none is on the path of a key import.
- The builder's answer on the CTO's mutant of p36-s43 that only lost
  anchors noticed (the controller asking `context.address ??
  boundAddress`): it cannot be caught, because it is the same code. On a
  connection made with the regular account the bound address IS the
  context's address, read once at the top of the handler, and a
  connection bound to another account is declined before the list is
  asked for. The CTO read the handler and agrees; the row asked for is
  not owed. A new row holds the property itself: a connection bound to
  another account asks for no list.
- The CTO's own EIGHTEEN mutants in the app's code, every one planted,
  each suite run for each: SEVENTEEN fail a named line. NOT CAUGHT: a
  looser pattern for the network id in `readSimpleAccountAddress` (any
  namespace, a leading zero). The id handed to it is the wallet's own
  active network, never a connected app's value, so the CTO did not hold
  the repair for it; it is in C-107.
- The staged secret scan clean (7 files); the search for the private
  matter of H-04 nothing; the whole offline runner, alone, on the tree
  committed: ALL GREEN (engine 1,833; app 18,138 across 95 suites, 2
  live-only skipped; repository suites 3,693 across 21; engine types 0
  errors across 5 packages; 130 steps passed, 2 skipped; 385.5 s). The
  tree on main equals the one the runner ran on.

NOT COVERED, by the builder's reading and recorded in C-107: a
SimpleAccount or a Kernel account of a factory that is no longer the one
stored for the network (the type was switched, or the factory changed or
cleared), unless a smart-account binding holds it; a SimpleAccount of
the same factory address on a network stored with a Kernel factory,
which could only be listed by a read on networks that have no
SimpleAccount factory stored; a recovered account linked on another
network only. And the address is the node's answer, as it is for a send:
a node that answers a wrong address leaves the true one unlisted.

A MULTI-SIGNATURE ACCOUNT, read by the builder at the pinned Kernel v3.3
source (the commit cd697c7e, the local clone of phase 34): Kernel lets a
direct caller through only when the root validator is also a hook, and
the weighted validator the engine's multi-signature account is made with
says it is a validator only; no selector is installed, so the fallback
reverts. By that source a signer's key cannot call a multi-signature
account directly, whatever its weight. The routes by signature (a
32-byte personal_sign, typed data under that validator's domain, a call
to the validator) are refused by the parser already, by reading; none
was run for a multi-signature account.

Not established: nothing was run against a real node or on a device; the
wallet's endpoint for a network the user added, and the failover after
the chain-id refusal, were not exercised; the eight seconds are the
builder's choice, the figure custom-networks.ts uses to verify a
network. For the emulator pass (C-106): a test network configured with a
SimpleAccount factory is a change of the real wallet's configuration, so
the pass uses a throwaway wallet for it.

### p36-s8 (2026-12-28): Staking's flow apart from its layout (stage 3, slice 36-8; commit f3fc39d)

The first of the six flow slices, built by a new builder on the pattern
of Swap and of the general flow trace of slice 36-1.

What it does. app/src/screens/StakingScreen.tsx goes from 1,067 lines to
742: it loads the screen's data, binds the steps and lays the views out;
from `const sendingView` to the end, and the load effect, it is
unchanged. Two new files hold the flow.
app/src/screens/staking/staking-flow.ts (460 lines, imports types only)
has each step that has an effect as a function that receives its effects
and returns an outcome: `quoteRegular`, `reviewStaking`,
`approveExactly`, `stakeFromAccount`, `stakeFromSmartAccount`, and the
table of the phase each outcome leads to.
app/src/screens/staking/useStakingFlow.ts (572 lines) holds the state
and `bindStakingActions`, which maps each outcome to the phase and the
message the screen has always shown. As the amended plan asks: the
paying account is one input, `source`, with the values regular and
smart; every alert goes through the one presenter the screen supplies
(the screen has one `Alert.alert`, the hook and the flow none); what a
review shows is one object, `review` (the plan, the two quotes, the
endpoint of the regular quote, the notice). StakingViews.tsx is not
changed, no sentence is added or changed, and nothing of en.ts or es.ts.
Twelve files, 7,023 lines added (4,149 of them the record) and 395
removed; the patch id is 70212733fb9fd032c9aca07813365f6f875a8922 and
the patch was applied unchanged.

How sameness is shown. app/scripts/staking-trace.mjs is Staking's table
on flow-trace.mjs: the screen run under Node with recording stand-ins,
78 scenarios (13 of the form, 23 of the regular path, 17 of the
approval, 25 of the smart-account path: every refusal, each stage of the
guard before the prompt, a prompt refused, cancelled and throwing, a
change of network, endpoint or account mid-flow, the success variants).
Their record, app/scripts/fixtures/staking-trace-before.json, was taken
on the tree before the move; `--record` refuses a tree that has the flow
file. The new suite check-staking-flow (273 checks) holds the screen to
the record event for event, runs each step with fakes whose confusable
arguments have distinct values (the owner, the address prepared for and
the smart account; the network and the key chain id; the endpoints; the
token and the spender), and plants mutants of its own (63, by the
builder's count).

The pins converted first, as rule 3.3 asks. check-staking: the wording,
the success notes and the captured network now read the text of the
screen's parts; the two adjacency patterns of the captured network and
the source order of the pre-prompt guard became rows of behaviour
through the trace, with five new mutants. check-lending: the row of the
guarded prompts for Staking became a row of behaviour (after the device
prompt comes `afterDeviceApproval`, then the phase, called once), and
the count of `afterDeviceApproval` counts the Staking parts apart.
check-i18n: three lines, the two readers of the Staking source now read
the parts. The two entries of the coverage allow-list that named
StakingScreen.tsx for the prompt titles name useStakingFlow.ts; a new
blind-spot list of 23 entries for staking-flow.ts holds the steps' own
parameters.

What the CTO verified:

- The two new files read whole, line by line against the four handlers
  of the tree before: the same gates in the same order, the same
  arguments, the device prompt before the signature on the three paths,
  the same sets in the same order after each outcome, the same messages.
  One thing differs in form only: the smart-account handler returned at
  once without a session, and now the step answers "no session" and the
  hook does nothing.
- THE RECORD TAKEN AGAIN by the CTO, on a fresh tree at the commit
  before with only the patch's scripts applied: 78 scenarios, byte for
  byte the patch's fixture (SHA-256 953de5fa…). On that same tree
  before, the converted pins pass: check-staking 152, check-lending 154,
  check-i18n 497.
- The CTO's own THIRTY-SEVEN mutants in the three app files, every one
  planted: THIRTY-SEVEN fail a named line, 33 of them a line of the
  record and four a row of a step. Among them: each gate left out or
  made deaf to a refusal (the endpoint check, the simulation, the
  spending limits, the device prompt, on each path), the "approved"
  stage drawn before the prompt, the wrong key asked to sign, the limits
  asked for the wrong account or endpoint, owner and spender swapped in
  the allowance wait, the plan made for the owner where the smart
  account pays, the quote kept with the wrong endpoint after a failover,
  an amount one unit off, a reverted operation shown as a success, the
  presenter's arguments swapped, the confirm run outside the guard.
- The staged secret scan clean (12 files); the search for the private
  matter of H-04 nothing; the whole offline runner, alone, on the tree
  committed: ALL GREEN (engine 1,833; app 18,420 across 96 suites, 2
  live-only skipped; repository suites 3,693 across 21; engine types 0
  errors across 5 packages; 131 steps passed, 2 skipped; 406.8 s). The
  tree on main equals the one the runner ran on. The pins and the move
  are one commit; that the pins pass before the move is shown by the run
  above, not by a commit of its own.

What the builder found and did not change (C-115): a device prompt that
THROWS escapes all three handlers as an unhandled rejection, before and
after (three scenarios of the record hold exactly that); the two
messages for a failed simulation at the tap cannot be reached, the
button being disabled then, and no check holds their wording (the
builder's one surviving mutant of 42); the trace draws the outcome card
as a stand-in, so what leaves and what arrives are held by check-staking
and not by the record; a smart-account confirm without a session does
nothing and says nothing; check-flow-trace checks only Swap's world
rule, Staking's being checked in its own suite. The plan's line numbers
for the screen were off by three.

The builder's four questions, answered by the CTO: the review object
holds the state's values, not figures shaped for display, which is right
for this slice (the views are not to change; slice 36-32 shapes them);
the messages shown in the form stay state, only alerts go through the
presenter (36-34 changes the presenter alone); the unreachable messages
stay, refusing being the safe side; and the spending limits of the
smart-account path are asked for the owner's address, as before; the
builder notes that Swap asks them for the address prepared for, or the
owner, and on Staking the address prepared for is the owner on both
paths, so the value would be the same. Whether what a smart account
spends should be counted under its own address is a question of the
spending limits' design, not of this slice (C-115).

Not established: nothing was run on a device. For the emulator pass
(C-106): on the real wallet, the Staking form and both reviews in
English and in Spanish, then Back; nothing is signed.

### p36-s5 (2026-12-28): the app lock's 65 sentences read by key; slice 10 is done (stage 2, slice 36-5; commit 43e62d4)

The fifth and last part of slice 10, built by the builder of slice 36-4
with the rule of that slice: a screen reads `t(key)`; what leaves a
module as English reads `translateIn('en', key)`; a constant a document
cites by name stays exported, made from its English entry.

What it does. The builder's recount on the tree before gives the plan's
65: duress.ts 38, pin.ts 12, phrase-protection-copy.ts 9, pin-cost.ts 4,
lock.ts 2; every one has its entry in en.ts and es.ts already, so the
string table does not change. REMOVED, 58. KEPT because a document cites
the name, 4: `APP_PIN_LIMITS_NOTE` (docs/THREAT_MODEL.md, T-09, and
docs/DURESS_WALLET.md), `DURESS_HONEST_CLAIM`, `DURESS_BACKUP_NOTE` and
`PIN_NOT_USABLE_MESSAGE` (docs/DURESS_WALLET.md). LEFT because app files
outside this slice name them, 3: `PIN_ACTION_NOT_COMPLETED`
(WalletContext.tsx throws it on the second wallet's paths),
`DURESS_MUST_DIFFER` (WalletContext.tsx and the app-lock section) and
`DURESS_READINESS_REASON` (config/readiness.ts). Each of the seven is
now made with `translateIn('en', key)` and has the same bytes. Twenty
files, 2,486 lines added (most of them the record of check-wallet-words)
and 546 removed; the patch id is
f499484aebba6522afa24675270eb3b7583cf619 and the patch was applied
unchanged.

What is NOT touched, which is the point of the slice's care: no logic,
stored value, comparison or timing in pin.ts, duress.ts, lock.ts or
pin-cost.ts, only how a sentence is produced and the comments;
storage.ts, pin-native-scrypt.ts and WalletContext.tsx not at all. The
CTO read the whole diff of the five modules and of the seven components
for this.

THE SECOND WALLET. No sentence of the slice is chosen by which wallet is
open: the screens choose by the lock's kind alone, and both wallets read
the same entries. The refusals that must not tell the wallets apart are
one sentence each, before and after: a new PIN equal to the other
wallet's is refused with the words of a PIN that is too easy to guess; a
new passphrase equal to the other wallet's, or a near copy of the app
passphrase, with the words of one repeated character. Before the wallet
is unlocked: the lock screen's PIN pad is handed the English entry where
it was handed the constant, the same bytes, and shows it through
localize in the language active at that moment, as before.

What the CTO verified:

- THE CTO'S OWN COMPARISON (own-same-36-5.mjs), the five modules loaded
  from a fresh tree at the commit before and from the tree after. The
  English and the Spanish tables are the same in both trees. Of the 58
  removed constants, 55 equal an entry that an added line of the patch
  asks for, in English byte for byte and in Spanish as `localize` showed
  the old constant. THREE had no reader in the app before, checked by
  search on the tree before: the two sentences of a wait that has ended
  (the pad reads them by key since phase 22) and the native note of the
  PIN cost hint (its function reads the key). The 50 exports that stay
  have the same values. And 176 values that the modules' functions hand
  on are the same before and after, in English and in Spanish, as handed
  and as shown through localize: the lock's copy of both kinds, the
  Notifications and the wipe sentences, every refusal of a new PIN or
  passphrase (the form, too easy, one repeated character, words of the
  recovery phrase, a near copy), the lock screen's sentences for a wrong
  entry and a wait, the protect dialog's message with and without
  imported keys, every protection status, every outcome of an upgrade,
  the PIN cost hint.
- Every changed component calls `useI18n()`, so a sentence it now asks
  for by key follows a change of language, as the `<T>` it replaced did.
- The CTO's own TWENTY-NINE mutants in the app's code, every one
  planted: TWENTY-NINE fail a named line (check-duress 12,
  check-wallet-words 16, check-i18n 1). Among them the ones that would
  make the wallets tell apart or mislead: one repeated character given a
  sentence of its own; a near copy of the app passphrase answered with
  the must-differ sentence; the neutral ending of an action naming the
  duress PIN; the remove dialog of a PIN naming a duress PIN that is not
  set; a set duress PIN shown as not set; the sentences of the two kinds
  swapped.
- The staged secret scan clean (20 files); the search for the private
  matter of H-04 nothing; the whole offline runner, alone, on the tree
  committed: ALL GREEN (engine 1,833; app 18,433 across 96 suites, 2
  live-only skipped; repository suites 3,693 across 21; engine types 0
  errors across 5 packages; 131 steps passed, 2 skipped; 443.3 s). The
  tree on main equals the one the runner ran on.

Changes to the checks, by the builder, read by the CTO in the diff:
check-wallet-words gains the receivers of the app lock and nine mutants,
and its record was taken again on the tree before (the builder reports
its 699 earlier rows unchanged; 410 constants and 927 rows now);
check-duress reads the lock's words from the table and its rule against
"undetectable", "hidden" and "invisible" now covers the 32 entries too;
check-i18n's rows of removed constants are replaced by the functions'
outputs; check-settings-split's rule on the props of a moved place reads
the sources from the tree the places were read from, with a mutant that
shows it still catches a missing source.

What the builder found and did not change (C-116): sentence constants of
the same five modules that have no entry in the string table and so are
outside the 65 (`APP_PIN_SWITCH_LABEL`, `APP_PIN_BACKUP_NOTE` and
`APP_PIN_OFF_STATUS`, which no app file uses; the two wipe notes,
`PIN_BACKUP_PROMPT`, `PIN_DAMAGED_MESSAGE`, `UNLOCK_PROMPT`,
`PIN_COST_HINT`; literals of the lock's copy such as "Checking the PIN";
eight literal error messages of pin.ts; the "Not protected" titles of
phrase-protection-copy.ts); on the REAL wallet, a duress PIN equal to
the app PIN is refused with the must-differ sentence by the section and
by WalletContext, where pin.ts's own refusal is the shared one,
unchanged and reachable only by the user who knows the app PIN;
docs/DURESS_WALLET.md cites line numbers of duress.ts and pin.ts that
were stale before and have moved again.

With this, slice 10 of phase 35 is carried out: the wallet's sentence
constants that had an entry read it by key.

Not established: nothing was run on a device. The emulator pass (C-106)
looks at the lock, the PIN and the duress screens ONLY on a new
throwaway wallet in the development build, in English and in Spanish,
with a PIN lock and with a passphrase lock, and compares the second
wallet's Settings with the real one's; no PIN is set on the emulator's
real wallet.

### The eighth push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `d5a22d5..5bf9f23` at 21:18
UTC on 2026-12-28: four commits, 9003cdb (slice 36-47), f3fc39d (slice
36-8), 43e62d4 (slice 36-5) and 5bf9f23 (the records of the seventh push
and of the three slices). The checks before the push, all on 5bf9f23:
the whole offline runner in the main checkout, read before the push, ALL
GREEN (engine 1,833; app 18,433 across 96 suites, 2 live-only skipped;
repository suites 3,693 across 21; engine types 0 errors across 5
packages; 131 steps passed, 2 skipped; 726.9 s, an emulator pass and
three builders working on the same machine); the secret scan of each of
the four trees, clean (885 files in the first, 890 in each of the
others, 7 binary files skipped); the CTO's own search of the 10,351
added lines and the 191 message lines, with nothing found but 50 lines
of app/scripts/fixtures/staking-trace-before.json that hold one of four
stand-in values of 64 hexadecimal digits (one byte repeated 32 times),
one of them inside a block explorer's address; the search for the
private matter of H-04, nothing; no commit from before the history of
2026-12-26 was rebuilt reachable from main. CI on 5bf9f23: completed,
success (read at 21:33 UTC).

### p36-s46 (2026-12-28): a SOL broadcast with no usable answer is an outcome that is not known; Q-60 corrected (slice 36-46; commit 938c683)

The repair of C-110 (1) and (2), approved by the Chairperson as Q-60
(H-29), built by the builder of the WalletConnect repairs in two steps.

STEP 1, A PROBE, AND A CORRECTION OF Q-60. Before any change the builder
ran every kind of answer to a broadcast through the send of SOL, the
Solana token send and an EVM send, offline, with stand-ins behind the
engine's real transports. It confirmed C-110 (1): after an HTTP 503, a
dropped connection or a body that is not JSON, the send of SOL said
"Could not reach the network endpoint. Check your connection.", kept the
confirmation, and at a second approval asked for a new blockhash, signed
again and sent DIFFERENT bytes with a different signature. And it found
that Q-60 had described the pattern wrongly. The question put to the
Chairperson said that with the treatment of the other sends "a second
approval sends the same signed transaction and not a new one". No send
in the app does that. The Solana token send and the EVM sends mark the
quote as handed over, drop it, return to the form and REFUSE a later
hand-over of it; the Pending list's own sentence is "Nothing is resent
from here". The clause was the CTO's wrong description, written without
reading the pattern through. The builder stopped there, as its brief
said, and put the choice to the CTO.

THE CTO'S DECISION, told to the Chairperson in the chat on 2026-12-28,
with the offer to stop the slice if a resend was wanted: the pattern as
it is, which is what the first clause of Q-60 asks for and which sends
less, never more. A resend of the same bytes is not built: once the
blockhash has expired, a resend is answered with a refusal that says
nothing about whether the first transaction landed, and telling that
apart needs reads and a window that nobody has designed. Listing a SOL
send under "Pending on this phone" is left to a later slice (below). For
Bitcoin and Dogecoin only the words change, which is what C-110 (2) and
the approval name.

WHAT IS BUILT. `sendSol` (app/src/wallet/send.ts): a failure of the
broadcast that is not a definite refusal, by the token send's own test
(`isDefiniteSendRefusal`: a JSON-RPC error answer with an integer code,
or an HTTP 4xx), is thrown as `BroadcastOutcomeUnknownError` with the
transaction's signature, the network, "no list holds it" and the reason;
the quote is marked. The Send screen's existing catch drops the quote
and returns to the form, and the describer says "No usable answer from
the network." with the existing sentence of a transaction no list holds
and the signature to look up. A later hand-over of the marked quote is
refused at the top of `sendSol`, before a blockhash is asked for or
anything is signed. A definite refusal is thrown unchanged and a success
is unchanged. `sendUtxo`: a failure of the broadcast call itself that is
an HTTP 5xx by the transport's typed status (slice 36-19), whatever its
body, or that is not the transport's own error at all (a dropped
connection, a body that could not be read), is thrown as a new
`UtxoBroadcastOpenError`, which the describer words as an open outcome
("No usable answer from the network.", with the sentence broadcast.open)
and which the Send screen's test does NOT count as one, so the
confirmation and the quote stay and a second approval sends the same
bytes, as before. `isDefiniteSendRefusal` moves from spl-tokens.ts to
broadcast-outcome.ts with its text unchanged (send.ts cannot import
spl-tokens.ts without a cycle) and is re-exported. No sentence is added;
SendScreen.tsx, en.ts, es.ts and check-i18n.mjs are not touched, and
nothing in packages/. Five files, 499 lines added and 18 removed; the
patch id is f80743fca2fc5d2836045308f6eb11e117d375f1 and the patch was
applied unchanged.

What the CTO verified:

- The whole diff of the source, read, with the engine's code it relies
  on: the signature a signed Solana transaction carries is the first
  signature in base58; the UTXO transport has the two calls the wrapper
  passes on and no other; Esplora's and Blockbook's broadcast throw the
  transport's own error for every answer they read, and a platform error
  only when the request or the reading of the body fails. No failover
  wraps either send, and the Send screen is their only caller
  (searched).
- THE RECORD OF SENDS WITH A USABLE ANSWER, taken again by the CTO with
  the builder's script on a fresh tree at the commit before and on the
  tree after: 28 cases (the send of SOL, the token send, Bitcoin signet
  over Esplora, Dogecoin over Blockbook: successes, JSON-RPC refusals,
  an expired blockhash, HTTP 400, 403, 429 and 499, Blockbook's error in
  a 200, an answer with no status, a txid that does not match), byte for
  byte the same before and after, and the same as the builder's.
- The new suite check-sol-send (140 checks), read whole: distinct
  recipients, amounts and blockhashes; the refused hand-over counted as
  no signature and no request; for Bitcoin and Dogecoin the second
  approval's bytes compared with the first.
- The CTO's own TWENTY-THREE mutants in the two app files, every one
  planted, five suites run for each: TWENTY-THREE fail a named line.
  Among them: the refusal of a second hand-over removed, or pointing at
  Pending; a node's refusal marking the quote; every failure taken as a
  refusal, and none; the outcome said to be listed; the recipient shown
  as the transaction to look up; the network fixed to mainnet; for
  Bitcoin and Dogecoin a 4xx, an answer with no status and a txid that
  does not match told as not known, only a 503 told so, a dropped
  connection told as before, the screen sent to the form; for both
  Solana sends an HTTP 5xx taken as a refusal (which check-spl-tokens
  catches too).
- The staged secret scan clean (5 files); the search for the private
  matter of H-04 nothing; the whole offline runner, alone, on the tree
  committed: ALL GREEN (engine 1,833; app 18,573 across 97 suites, 2
  live-only skipped; repository suites 3,693 across 21; engine types 0
  errors across 5 packages; 132 steps passed, 2 skipped; 552.5 s). The
  tree on main equals the one the runner ran on.

WHAT A USER CAN NOW READ that they could not before, each an existing
entry used word for word, in English and in Spanish: on the Send screen
after a SOL broadcast with no usable answer, "No usable answer from the
network." with the sentence that the wallet does not know whether the
transaction was sent, that it could not add it to Pending on this phone,
and to look the transaction up in a block explorer before sending
anything again; after a Bitcoin or Dogecoin broadcast with no usable
answer, the same title with the sentence to check the account in a block
explorer before sending anything again, where both said that the
endpoint could not be reached (a Dogecoin 5xx with a JSON error body
said "The transaction could not be sent.").

LEFT OPEN (C-117): (1) THE GUARD IS THE QUOTE'S OWN. After the form, a
new review makes a new quote, which is signed with a new blockhash and
sent at once; if the first transaction landed, that pays twice, and only
the sentence stands in the way. The token send also has the guard of the
same send made again, which needs a listed record. Listing a SOL send
under Pending changes the shape of a stored record; by the builder's
reading a record without a `mint` fails today's validator and would make
the whole pending registry read-only in an older build, and a record
with the System Program's id in `mint` passes it but needs a title of
its own. It is a slice of its own. (2) The refusal of a reused quote
comes after the Send screen's device prompt; the screen cannot reach it
today, the quote being dropped. (3) The sentence shown for Bitcoin and
Dogecoin says "before sending anything again" on a screen that still
offers the approval, where a second approval is harmless; it over-warns
and does not say so. (4) The technical line calls a Solana signature a
"Transaction hash", and the SOL sentence says the wallet "could not add
it to Pending", though it does not try; both are existing wordings. (5)
A Blockbook answer of a 4xx whose body is not JSON is read as no usable
answer, the status being lost with the body; the safer side. (6) Found
and not changed: a failed request for the blockhash, before anything is
signed, is told "The network quote expired. Please review and try
again.", the describer matching the method's name; an HTTP 429 is told
"Could not reach the network endpoint", as before.

Not established: how a real endpoint answers after it accepted a
transaction and failed; a real Blockbook's 5xx body; nothing was run
against a real endpoint or on a device. An emulator pass can show only
that an ordinary send and a refusal look as before; the new sentences
would need an endpoint pointed at a local stand-in, which is not
approved.

### p36-s9 (2026-12-28): Lend's flow apart from its layout (stage 3, slice 36-9; commit 6497db1)

The second of the six flow slices, built by the builder of slice 36-8 in
the same way.

What it does. app/src/screens/LendScreen.tsx goes from 877 lines to 594:
it loads the screen's data, binds the steps and lays the views out.
app/src/screens/lend/lend-flow.ts (446 lines, imports types only) has
each step that has an effect as a function that receives its effects and
returns an outcome: `quoteRegular`, `reviewLending`, `approveExactly`,
`sendFromAccount`, `sendFromSmartAccount`, and the table of the phase
each outcome leads to. app/src/screens/lend/useLendFlow.ts (540 lines)
holds the state and `bindLendActions`. As the amended plan asks: the
paying account is one input, `source`; every alert goes through the one
presenter the screen supplies; what a review shows is one object,
`review`. LendViews.tsx is not changed, no sentence is added or changed,
nothing of en.ts, es.ts or check-i18n.mjs, and the approval's device
prompt is still made with the English entry, as before (slice 36-6 takes
the prompts up). Thirteen files, 7,040 lines added (4,083 of them the
record) and 501 removed; the patch id is
0f44fc8f64c5e4e68a601bfb1d7e3b7e1e35441b and the patch was applied
unchanged on the commit of slice 36-46 (938c683).

How sameness is shown. app/scripts/lend-trace.mjs is Lend's table on
flow-trace.mjs: 87 scenarios (19 of the form, 24 of the regular path, 15
of the approval, 2 of the approval followed by the supply, 27 of the
smart-account path). Their record,
app/scripts/fixtures/lend-trace-before.json, was taken on the tree
before the move. The new suite check-lend-flow (298 checks) holds the
screen to the record event for event, runs each step with fakes whose
confusable arguments have distinct values, and plants mutants of its own
(56, of which one survives, by the builder's count: the total of the
regular quote doubled inside the review object, which the Lend screen
does not draw and the trace shows only as a tag). The stand-ins that
Staking's table and Lend's share moved to a new
app/scripts/evm-screen-stand-ins.mjs; Staking's record is not in the
patch and check-staking-flow passes with it.

The pins converted first. check-aa: the source pin on the bundler check
before the prompt became a row of behaviour for Lend (Handle's stays a
source check). check-lending: the regular and the smart path, the order
of the guard before the prompt and the row of the guarded prompts became
rows of behaviour through the trace; the wording pins read the text of
the screen's parts; the completeness count keeps its 13 guarded files.

What the CTO verified:

- The two new files read whole, line by line against the four handlers
  of the tree before (`onReview`, `onApprove`, `onSend`,
  `aaSendGuarded`): the same gates in the same order, the same
  arguments, the device prompt before the signature on the three paths,
  the same sets in the same order after each outcome, the same messages.
  Two things differ in form only: a missing session at Review, and an
  allowance still short after the approval, were refusals thrown and
  caught inside the handler and are now outcomes that the hook words
  with the same refusal; and the sets after a successful send ran inside
  the handler's try and now run after it. For the second the CTO read
  that the engine's `httpTransport` only builds its closures and cannot
  throw, so nothing that the old catch could have caught is left outside
  one.
- THE RECORD TAKEN AGAIN by the CTO, on a fresh tree at 5bf9f23 with
  only the patch's scripts applied: 87 scenarios, byte for byte the
  patch's fixture (SHA-256 6c78f42c…). On that same tree before, the
  converted pins pass: check-aa 577, check-lending 162, check-i18n 497,
  check-staking 152, and check-staking-flow 273 with the shared
  stand-ins.
- The CTO's own THIRTY-NINE mutants in the three app files, every one
  planted: THIRTY-NINE fail a named line, 34 of them first a line of the
  record and five a row of a step. Among them: each gate left out or
  made deaf (the endpoint check, the simulation, the spending limits,
  the device prompt, on each path); the approved stage drawn before the
  prompt; the USDC that leaves not counted; the limits asked for the
  wrong account or through the wrong node; the approval signed by
  another key than the one prepared for; owner and spender swapped and
  one unit more in the wait for the allowance; an allowance that never
  came, and a second approval, taken as the supply; the smart plan made
  for the owner; the quote prepared through, or kept with, the first
  endpoint after a failover; a used smart-account quote kept on the
  confirm; a reverted operation shown as a success; the approval prompt
  naming one unit more; the presenter's arguments swapped; the screen
  always paying from the regular account.
- The two patches of this stretch combine: slice 36-46 and this one on
  5bf9f23 give the tree the runner ran on. The staged secret scan clean
  (13 files); the search for the private matter of H-04 nothing; the
  whole offline runner, alone, on the tree committed: ALL GREEN (engine
  1,833; app 18,881 across 98 suites, 2 live-only skipped; repository
  suites 3,693 across 21; engine types 0 errors across 5 packages; 133
  steps passed, 2 skipped; 554.6 s). The tree on main equals the one the
  runner ran on.

What the builder found and did not change (C-118): a device prompt that
THROWS escapes all three handlers as an unhandled rejection, before and
after (three scenarios hold it; C-115 (1) says why no way to reach it is
known); the messages for a failed simulation at the tap of the approval
and of the send cannot be reached, the button being disabled then, and
they use Staking's entry `staking.preflightFailed`; no check holds their
wording; the surviving mutant above; on the smart path the spending
limits are asked for the owner's address as owner and sender, as before
(C-115 (6)); `React` is imported and unused in LendScreen.tsx and
LendViews.tsx; fixtures/i18n-english-before.json still names a line of
LendScreen.tsx, as a record of its time; check-flow-trace checks only
Swap's world rule. The plan's figures for the screen were off by two
lines, and its counts of the scripts are old (by the builder's count,
114 .mjs files under app/scripts and 97 check suites on the tree it
began from).

The builder's questions, answered by the CTO: the surviving mutant is
accepted and recorded, a quote being handed on whole and nothing on
Lend's paths reading its total as far as the builder searched; slice
36-6 lands after this one and must leave this record as it is, its
English being unchanged by its own rule; the builder's worktrees are
removed after the commit.

Not established: nothing was run on a device. For an emulator pass: the
Lend form and its reviews are on Arbitrum Sepolia, and the pass p36-emu2
does not change the real wallet's network, so Lend waits for a pass that
may.

### The ninth push of phase 36 (2026-12-28)

Under the same answer (H-05), the CTO pushed `5bf9f23..5e2b94a` at 23:26
UTC on 2026-12-28: three commits, 938c683 (slice 36-46), 6497db1 (slice
36-9) and 5e2b94a (the records of the eighth push and of the two
slices). The checks before the push, all on 5e2b94a: the whole offline
runner in the main checkout, read before the push, ALL GREEN (engine
1,833; app 18,881 across 98 suites, 2 live-only skipped; repository
suites 3,693 across 21; engine types 0 errors across 5 packages; 133
steps passed, 2 skipped; 581.4 s, the CTO's mutants of slice 36-6
running on the same machine); the secret scan of each of the three
trees, clean (891 files in the first, 897 in each of the others, 7
binary files skipped); the CTO's own search of the 7,841 added lines and
the 125 message lines, with nothing found but 86 lines of
app/scripts/fixtures/lend-trace-before.json that hold one of five
stand-in values of 64 hexadecimal digits (one byte repeated 32 times),
one of them inside a block explorer's address, and addresses of stand-in
hosts and of two block explorers; the search for the private matter of
H-04, nothing; no commit from before the history of 2026-12-26 was
rebuilt reachable from main. CI on 5e2b94a: completed, success (read at
23:40 UTC).

### p36-s6 (2026-12-28): the device prompts read by key, in the app's language (stage 2, slice 36-6; commit 84df0a7)

Built by the builder of slices 36-4 and 36-5, handed back twice: first
against the tree of slice 36-5, then, because slice 36-9 had moved the
Lend screen's handlers in the meantime, made again on top of slices
36-46 and 36-9 as two patches, the second for the Lend flow's three
prompts. The two are committed together.

What it does. Every device prompt outside the key vault's file (the
system's fingerprint, face or passcode prompt, asked through
`requireLocalAuth` or a read of the recovery phrase) asks for its title
through the string table, in the app's language. Until now the titles
were English literals, templates and constants, by an older rule that
prompt titles stay English. 68 entries are new (`prompt.*`, one
delimited block at the end of en.ts and of es.ts), and the Lend
approval's existing entry is asked in the app's language. The fallback
prompt of wallet/biometric.ts gives its Cancel button the entry
common.cancel. The bridge's two title functions take the way they are
asked as a second argument, English by default, so that the bridge's
buttons and its confirm stay English and only the prompts follow the
language. Ten constants that held titles are removed (three of
spending-policy.ts, one each of duress.ts, lock.ts and
bitcoin-signet.ts, four local ones); no file used them any more.
`stakingActionTitle` and `lendingActionTitle` stay, English, for the
checks that compare the labels with them. The key vault's own table of
prompts (storage.ts) is slice 36-7 and is not touched. 62 files, 1,374
lines added and 343 removed; the patch ids are
d2283d6027663a1778c5a354667471160b2c2cc6 and
dfdccdfdad82a7f4fc85da9e6351799326335d78, both applied unchanged.

WHAT A USER SEES. In English, nothing: every title is the text it was.
In Spanish, the device prompts are in Spanish for the first time, as
drafts that no Spanish reader has reviewed (the review is on hold, part
3 of the register). Among them are the prompts that name an amount (the
sends, swap, staking, lend, bridge, the multisig weight), a spending
limit (send over it, loosen, remove, reset), the recovery phrase
(reveal, the backup check, the reads to create an account or to check an
imported key) and who controls an account (guardians, heirs, the owner
key, passkeys, the upgrade, sessions, a connected app's requests). The
drafts use the words the Spanish app already uses ("contraseña" for the
passphrase, "llave de acceso" for the passkey, "billetera"). The CTO
took the change as one the reviewers' work asked for (the words of the
app in one table, slice 36-6 of the approved plan) and not as a very
significant one: no flow, gate or sentence of English changes; it is
reported to the Chairperson with the list.

What the CTO verified:

- The whole diff of the source read, every removed literal against its
  entry: no gate, order or argument of a signature changes; only where
  the title comes from. Six prompts take a title that another function
  made (Handle's job title, the multisig submission, the Solana token
  send, the wipe, the app lock's two reads); each of those titles was
  already made through the table or is made so by this slice.
- A RECORDING OF EVERY PROMPT'S TEXT, taken by the CTO with the
  builder's script on a fresh tree at the commit before and on the tree
  after the first patch: 112 rows, byte for byte the builder's files;
  compared by a script of the CTO's own, the English is identical in 112
  of 112 and the Spanish changed in 105 (one prompt was asked through
  the table already; six only pass a title on). The Lend flow's three
  prompts are held by check-lending by behaviour, in English and in
  Spanish.
- The new suite check-device-prompts read whole, and the changed lines
  of the other twenty-one suites (of check-i18n and check-settings-split
  only the new and the removed checks): the order checks are anchored on
  the calls as they are written now; one check of the old rule in
  check-i18n (a staking prompt built through the label is refused) is
  reversed on purpose.
- The CTO's own FORTY-FOUR mutants in the app's code, every one planted,
  the suites of each mutant's subject run before the two general ones:
  FORTY-FOUR fail a named line; 23 first in a suite of their own
  subject. TWELVE are caught only by the pin of the call's text in
  check-device-prompts, and by no check of behaviour among the suites
  run for them: a connected app's transaction or session grant asked as
  a signature and the connect prompt without the app's name; the
  guardians' and the heirs' removal and veto swapped; upgrading and
  undoing swapped; a new account asked with the import prompt; an
  allowance asked as an operator approval; a recurring payment asked as
  a subscription; the multisig weight and threshold swapped; the count
  and the token of an NFT send. A change of one of those calls must be
  made in the pin on purpose, which is what holds them.
- Both patches on 5e2b94a give the tree the runner ran on; the staged
  secret scan clean (62 files); the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN (engine 1,833; app 18,933 across 99 suites, 2 live-only
  skipped; repository suites 3,693 across 21; engine types 0 errors
  across 5 packages; 134 steps passed, 2 skipped; 558.6 s). The tree on
  main equals the one the runner ran on.

Decided by the CTO at the review: the one hunk in
app/src/wallet/spl-tokens.ts (the Solana token send's prompt through the
entry of the SOL send) stays in the slice; slice 36-46, which edited
other lines of that file, was committed beneath it.

LEFT OPEN (C-119): (1) THE SPANISH DRAFTS OF THE 68 TITLES ARE NOT
REVIEWED; three are composed of parts (`prompt.send.nftToken` fills the
item of the NFT prompts; `prompt.staking.fromSmart` and
`prompt.lend.fromSmart` wrap an action label that begins with an
infinitive), which a reviewer must read as whole sentences. (2) Texts of
the bridge that stay English in the Spanish app: the success view's
line, the Approve button of the USDC step and the Send buttons of both
confirms (BridgeScreen.tsx), all made by the two title functions with
their English default; a confirm model's `title` that no screen draws.
(3) `Alert.alert('Not connected', …)` in WalletConnectContext.tsx is an
English literal beside the prompt now asked by key; not a prompt, not
changed. (4) Twelve mutants held only by the pin (above). (5) NOT
ESTABLISHED: whether the first prompt after a cold start (the unlock, or
the read that shows the accounts) can be asked before the stored
language is in force; at launch the device's language is applied first
and the stored choice a moment later, by the comment of
i18n/app-language.ts, and nothing was run for it. (6) C-116 (1) named
`PIN_BACKUP_PROMPT` and `UNLOCK_PROMPT` among the constants without an
entry; both now have one. Which wallet sees the app lock's prompts (the
builder's reading of LockGate.tsx and duress.ts, not run): the unlock
prompt only a wallet without an app lock, so never the second wallet;
the two reads of the app lock's section both wallets.

Not established: nothing was seen on a device. For an emulator pass: one
send's prompt in English and in Spanish on the real wallet, cancelled;
the fallback's "Cancelar"; Lend's prompt with the Lend form (C-106).

### p36-s45 (2026-12-29): the app's reads of a node's answers through one typed function per method (stage 3, slice 36-45; commit 6fadfd3)

Built by the builder of slice 36-18, whose app's part this is (C-109
(1)). The patch, made against the commit of the records of slice 36-6
(e85864d), is applied unchanged (patch id
d0400348ac054f27e56363d2c192bd4a0d08401b; 24 files, 682 lines added and
54 removed).

What it does. The wallet modules of the app asked a node for ten
JSON-RPC methods by hand and cast the answer in place: `(await
transport('eth_getBalance', …)) as string` and the like, in 34 places of
18 files (the register had counted thirty in seventeen files before the
slice was begun; the builder's search found 34 in 18, and the patch and
the table below agree with the builder). Each of those reads now goes
through one function per method in the new app/src/wallet/node-reads.ts
(106 lines, importing nothing), which sends the same one request and
does with the answer exactly what the call site did. Four are quantity
reads, which return `BigInt` of the answer with `BigInt`'s own reading
of every answer, the wrong ones included (`ethBlockNumber`,
`ethChainId`, `ethGetTransactionCount`, `ethGetBalance`). Six hand the
answer on unchanged, typed as `Unchecked<T>`, so that a caller can see
in the type that nothing has checked it (`ethGetCode`,
`ethGetBlockByNumber`, `ethGetTransactionReceipt`,
`ethGetTransactionByHash`, `ethGetUserOperationReceipt`, `ethGetLogs`).
NOTHING IS REPAIRED: an answer that was let through is let through, and
an error a caller saw is the error it sees. Nothing in packages/
changes, and no sentence of the app.

WHAT A USER SEES: nothing.

The checks the slice brings. A new suite,
app/scripts/check-node-reads.mjs (62 checks, registered in
scripts/ci/suites.mjs): the one request each read sends, for sixteen
kinds of answer; the quantity reads equal to `BigInt` of the answer and
the others handing on the very same value; a scan that no hand-cast of
the ten methods is left in the wallet modules outside the new file;
thirteen planted mutants of the module and nine of call sites that no
other suite held. check-aa-split takes the two changed functions
(`prepareAaCalls` of aa.ts, `verifyAaFactory` of aa-config.ts), the
added imports, and the new file in the order of evaluation. One mutant
of check-operation-inclusion is anchored on the call as it is written
now. Four entries of the reviewed blind-spot lists
(app/scripts/fixtures/blind-spots.json) are struck, aa.ts no longer
calling `bundle.node` itself, and none is added: the new file's
parameter is named `transport`, which those lists hold already.

What the CTO verified:

- The whole diff of the source read: node-reads.ts and each of the 34
  moved call sites against the line it replaces (the method, the
  parameters and their order, the block tag, what is done with the
  answer). A transport is a closure in every place it is made
  (`httpTransport` builds one and uses no receiver), so handing
  `bundle.node` on as a value changes nothing. The two reads of the
  authority's nonce in aa.ts feed only the stub authorization of the
  bundler's estimate, which carries a dummy signature; nothing the
  wallet signs is made from them.
- A TABLE OF THE 34 READS' OUTCOMES, taken by the CTO with the builder's
  script on a fresh tree at e85864d and on the tree with the patch: for
  every read, seventeen kinds of answer (a well-formed one, null, no
  answer, the numbers 5 and 1.5, true, a decimal string, an empty
  string, a bare `0x`, a hex string of odd length, a string that is not
  hex, an upper-case `0X` prefix, spaces around the string, an empty
  list, an empty object, a transport that rejects and one that throws at
  once) and the kinds of that read's own (a receipt without logs, a
  block without a number, another chain's id and the like); for each,
  every request in order and the value or the error that comes back. 702
  rows; the two files are byte-identical and equal to the builder's
  (SHA-256
  a4fd9a23f674b9be95fca122a5285eab6135b0ae7bb12d686ec2bb2bec3f4755). The
  table is evidence of the slice, kept beside it; it is not a suite.
- The new suite read, and the changed lines of the two others; the
  blind-spot lists only shrink.
- The CTO's own 34 mutants in the app's code, one for each moved read,
  every one planted: 25 fail a named line; two end a module's own suite
  with an uncaught error and no named line (the bridge's header block,
  the staking chain id); SEVEN SURVIVE every suite run for them, each
  the block tag of a moved read (sessions.ts twice, recovery.ts,
  multisig.ts twice, passkeys.ts, and the base fee read of send.ts). The
  suites of those modules did not change in the slice, so the old lines
  were held no better, by that reasoning; the mutants were not run on
  the tree before. Run against the table above, eight of the nine change
  it and the bridge's does not. The follow-up asked of the builder is
  entry p36-s45b.
- The patch on e85864d gives the tree the runner ran on; the staged
  secret scan clean (24 files); the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN, engine 1,833; app 18,995 across 100 suites (2 live-only
  skipped); repository suites 3,693 across 21; engine types 0 errors;
  135 steps passed, 2 skipped; 627.8 s. The tree on main equals the one
  the runner ran on.

LEFT OPEN (C-120): (1) TWENTY-ONE DIRECT REQUESTS OF THE SAME TEN
METHODS stay outside the new file (by the CTO's search: one in
BridgeScreen.tsx and twenty in fourteen wallet modules: bridge.ts with
five, risk.ts and aa-display.ts with two each, and one each in
inclusion.ts, lending.ts, delegation.ts, activity-sentences.ts,
aa-config.ts, aa-submit.ts, handle.ts, multisig.ts, approvals.ts,
cold-aa.ts and token-history.ts). Each keeps the answer as `unknown` and
checks it itself; none was a hand-cast, so none was in the slice. (2)
Eleven hand-casts of an `eth_call` answer stay (erc20.ts, send-nft.ts,
multisig.ts, swap.ts, token-gas.ts, recovery.ts, aa-client.ts and four
in staking.ts), the engine's readers being their slice, and four of
vendor methods (`pimlico_getUserOperationGasPrice` in aa-config.ts,
`pm_getPaymasterStubData` twice in token-gas.ts,
`alchemy_getAssetTransfers` in risk.ts). (3) THE QUANTITY READS ACCEPT
WHAT `BigInt` ACCEPTS, as before: a decimal string is read as that
decimal number, `true` as 1, an empty string, an empty list and `'0x'`
as 0, a string with spaces around it and an upper-case `0X` prefix as
their number; a null answer throws "Cannot convert null to a BigInt"
(the kind of C-109 (3)). A node that lies with a well-formed answer can
do the same; these reads trust the node for the value. (4) THE CODE READ
HANDS ON WHAT IS NOT A STRING: where a caller asks only whether the code
is empty (`!code || code === '0x'`), an answer of `true`, of a list or
of `'12'` counts as code being there (the session install's check of the
account and the factory check of aa-config.ts, by the table). (5) The
quantity reads are `async` functions, which adds one turn of the
microtask queue before the caller goes on; the table's order of requests
is unchanged. (6) handle.ts has three of the moved reads; slice 36-10
(Handle's flow), in work on an older base, is made again on this commit
if it touches those lines. A repair of (3) or (4) changes what a read
answers and is a change with its own vectors (C-109), not part of this
slice.

Not established: nothing was seen on a device, and the slice gives an
emulator pass nothing of its own to look at beyond the screens working
as before; the table reaches only the paths its stand-ins reach.

### p36-s7 (2026-12-29): the key vault's own prompt titles read by key (stage 2, slice 36-7; commit f38d719)

Built by the builder of slices 36-4 to 36-6, under the Chairperson's
answer of 2026-12-28 (H-24) and section 4.1 of the plan: the two tables
of prompt sentences in the key vault's file may read the string table,
and nothing else of that file changes. The patch, made against the
commit of slice 36-6 (84df0a7), applies unchanged on the commit of slice
36-45 (6fadfd3) and is committed there (patch id
1ca7c0ebedd968efd1223cb11ea4f105af7dae3f; 11 files, 2,784 lines added
and 37 removed, of which 1,950 lines are the record).

What it does. The eleven entries of `PROMPTS` and the two of
`RECORDS_BACKUP_PROMPTS` in app/src/wallet/storage.ts were English
sentences. Each is now a getter that reads its entry of the string table
in the app's language at the moment it is used (`prompt.vault.*` and
`prompt.recordsBackup.*`, thirteen new entries in en.ts and es.ts, in a
delimited block of their own after the block of slice 36-6). A title
reaches the secure store only as `authenticationPrompt`, the heading of
the system's prompt. IN storage.ts THE CHANGE IS: the two tables; one
import, of the string table's module, which loads en.ts and es.ts and no
file of the wallet; and three comments. No option, no key name, no use
of the tables, no gate and no other line changes, and the fallback for
an empty title is written as before. With this slice the list of device
prompts left in English, which check-device-prompts keeps, is empty.

WHAT A USER SEES. In English, nothing: every title is the sentence it
was. In Spanish, the vault's prompts are in Spanish for the first time:
protecting the recovery phrase and confirming it, the signing read of
the phrase, the check of a wallet already stored, a session key written
and used, an imported key protected, confirmed, used to sign, revealed
and removed, and the records backup made and opened. They are drafts
that no Spanish reader has reviewed; they use the Spanish app's own
words ("clave privada" 28 times in es.ts, "clave de sesión" 15, "frase
de recuperación" 122, "copia de seguridad" 31).

The builder's three searches, asked for before any change: no read of a
table is taken once at module load and kept, anywhere under app/src; no
logic depends on a title's text (the phrase ticket is keyed by the
approval's target, and no title is stored); the string table's module
has no cycle with the vault. One suite needed a change for the import:
check-key-import makes mutant copies of storage.ts in another folder and
now points their import at the real string table.

The checks the slice brings. A new suite,
app/scripts/check-vault-prompts.mjs (83 checks), with a record,
app/scripts/fixtures/vault-prompts-before.json: fourteen scenarios that
between them run every operation of the vault that passes a title of the
two tables, against a recording stand-in of the secure store, on Android
and on iOS, for the real wallet and for the second wallet (56 rows). The
record holds every call the vault makes (get, set, delete) with its key
name, every option and a digest of the value, every prompt the stand-in
shows, and what each operation answers. In English the tree must give
the record byte for byte; in Spanish the same but for the titles, each
the draft of its entry; the second wallet's is the real one's with every
key name in its profile. The suite also pins that each entry is a
getter, the file's imports, the string table's closure, and the nineteen
lines that use the tables. check-device-prompts counts a title read from
the tables as translated only where the file imports the table by its
own name from storage.ts; check-i18n takes the thirteen entries and
their block.

What the CTO verified:

- The whole diff read; in storage.ts every changed line. The thirteen
  English entries compared with the removed sentences: equal. One local
  constant named `t` inside one function of storage.ts (`const t =
  ticket;`) shadows the import there; the getters are at module level
  and are not affected.
- THE RECORD TAKEN BY THE CTO, with the suite's own recorder, on a fresh
  tree at the commit before (6fadfd3): 4 runs of 14 scenarios, 1,950
  lines, byte for byte the patch's fixture (SHA-256
  6602678f60e82dda13413b45a2426879847b872f9f05f6580d08e0a0f2e11056). On
  that tree the suite fails ten checks, each one about the change itself
  (the Spanish titles, the getters, the string table's entries, the
  import), and passes the 56 English rows.
- The CTO's own TWENTY-TWO mutants in the app's code, every one planted:
  TWENTY-TWO fail a named line; twelve first in a suite of their own
  subject (check-storage, check-key-import, check-records-backup,
  check-recurring), nine first in the new suite, one in check-i18n.
  Among them: an entry reading another entry; a title kept from its
  first use, so that a change of language would not reach the next
  prompt; a blank title no longer falling back; the phrase or an
  imported key always read under one title; the protected phrase written
  under the standard options; the records backup's gate and read asked
  with the other title.
- The patch on 6fadfd3 gives the tree the runner ran on; the staged
  secret scan clean (11 files); the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN, engine 1,833; app 19,085 across 101 suites (2 live-only
  skipped); repository suites 3,693 across 21; 136 steps passed, 2
  skipped; 607.3 s. The tree on main equals the one the runner ran on.

Decided by the CTO at the review: the builder found that two Spanish
notes ('sessions.recurring.payPrompt' and 'dca.confirmEach') quote the
session key's prompt title in English, which a Spanish user's phone now
shows in Spanish. The mismatch is made by this slice, so the builder was
asked for a second patch (36-7b) in which the Spanish notes quote the
Spanish title, with a check; until it is committed the two Spanish notes
name a title the phone does not show.

LEFT OPEN (C-121): (1) THE SPANISH DRAFTS OF THE 13 TITLES ARE NOT
REVIEWED (C-119 (1) for the other 68). (2) The two Spanish notes above,
until 36-7b. (3) NOT ESTABLISHED: whether a system prompt cuts a long
title; the longest Spanish title has 70 characters, the longest English
51. (4) NOT ESTABLISHED: that the stored language is in force before the
first vault prompt after a cold start (C-119 (5)). (5) That
`authenticationPrompt` is only the prompt's heading rests on the plan's
reading of the installed expo-secure-store; the record comes from a
stand-in. (6) The lint rules were not run against the local `t` of
storage.ts.

Not established: nothing was seen on a device. For an emulator pass on a
throwaway wallet, with the app in Spanish: the prompts when the phrase
is protected in Settings, the signing prompt of a send, an imported
key's reveal and removal prompts, the records backup's export prompt,
each title shown whole; then the next prompt in English after the
language is switched back with the app running (C-106).

### p36-s10 (2026-12-29): the Wallet handle screen's flow apart from its layout (stage 3, slice 36-10; commit 3644bf0)

Built by the builder of slices 36-8 and 36-9, on their model. The patch,
made against the commit of slice 36-6 (84df0a7), applies unchanged on
the commit of slice 36-7 (f38d719), beneath which slice 36-45 moved
three reads of app/src/wallet/handle.ts, and is committed there (patch
id a2d1d3de314ff59c29156671cafe543b3a8fea3a; 11 files, 11,662 lines
added and 784 removed, of which 7,693 lines are the record).

What it does. The handlers of HandleScreen.tsx (1,574 lines, now 943)
move to two new files under app/src/screens/handle/. handle-flow.ts (640
lines, importing types only) holds the steps, each a function that
receives its effects and returns an outcome and presents nothing:
quoting a job; the gates before the signature (for a registration the
register gate, for a renewal the renewal gate, then for every job the
spending limits and the device prompt); the send from the regular
account; the send as one smart-account operation under the pre-prompt
guard; the reads after an included step; the form's check of a name, the
stored registration, the card's next step and the renewal's review.
useHandleFlow.ts (793 lines) holds the state, with what a review or a
confirm shows as one object, and the handlers that bind the steps to the
real effects, map each outcome to the phase and message the screen has
always shown for it, and present every alert through one presenter the
screen hands in. Which account pays is one input, the job's path.

WHAT A USER SEES: nothing. No gate, order, argument of a signature or
sentence changes.

The checks the slice brings. app/scripts/handle-trace.mjs runs the
screen under Node on flow-trace.mjs, with recording stand-ins, through
128 scenarios: every signing path (the three prepare transactions or one
operation; register and the reverse record; revoke on both accounts; the
sub-name and the smart account's own reverse record; the renewal on both
accounts), every refusal, each stage of the gates before the prompt, a
cancelled prompt, the endpoint moving between quote and send. The record
of what the screen did before the slice is
app/scripts/fixtures/handle-trace-before.json. The new suite
check-handle-flow (384 checks) holds the tree to the record, runs each
step with recording fakes, and plants mutants in the flow, the hook and
the screen. check-handle replaces 27 checks that pinned the screen's
text by checks of behaviour through the trace, each under the name it
had (247 to 265 checks); check-aa holds Handle's fee-floor check and
check-lending its guarded prompt by behaviour. A list of reviewed blind
spots is added for handle-flow.ts (29 entries, each an effect,
`progress` or `step` received as a parameter).

What the CTO verified:

- The old handlers read against the two new files, handler by handler.
  Where a handler presented an alert from inside a gate (the cancelled
  prompt's "Not sent"), the step now returns the outcome and the hook
  presents it when the gate has returned; nothing the trace records
  comes between. Every `try` that wrapped a handler's later steps has
  its counterpart, so an error after an included step still ends in the
  same sentence.
- THE RECORD TAKEN BY THE CTO, with the suite's own recorder, on a fresh
  tree before the slice (the tree of slice 36-7): 128 scenarios,
  2,005,331 bytes, byte for byte the patch's fixture (SHA-256
  a774244823348fc76ffcaa6741a9121938b7b4e3a0bd17dc0e45951581b9420b, the
  builder's figure too). The builder recorded it on 84df0a7; the CTO's
  tree also holds slices 36-45 and 36-7, so the record is unchanged by
  those two as well.
- The removed checks of check-handle compared with the added ones by
  name: each has its successor. The changes of check-aa, check-lending,
  the blind-spot list and the registry read.
- The CTO's own 42 mutants in the app's code (the two new files and the
  screen), every one planted, every one failing a named line: 40 in
  check-handle-flow and one in check-handle by the script's rule; the
  42nd (the stored registration kept after it is done) was reported as
  not caught by the script, whose rule drops a failing line that holds
  the word "anchor", and the three rows of the record that fail for it
  quote that word as data; planted by hand, check-handle-flow fails five
  lines for it, three of them rows of the record.
- The patch on f38d719 gives the tree the runner ran on; the staged
  secret scan clean (11 files); the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN, engine 1,833; app 19,490 across 102 suites (2 live-only
  skipped); repository suites 3,693 across 21; 137 steps passed, 2
  skipped; 503.9 s. The tree on main equals the one the runner ran on.

FOUND BY THE BUILDER AND NOT CHANGED, each as the screen did before the
slice and now held by a scenario: (1) ON THE REGULAR ACCOUNT THE
SIGNATURE IS ASKED FOR THE ADDRESS OF THE MOMENT, not for the address
the quote was prepared for: in the scenario where the account changes
between the confirm and the send, the transaction is signed for the new
account. Lend refuses there; Handle never did. (2) THE SEND CHECKS AGAIN
THE ENDPOINT'S ADDRESS BUT NOT ITS NETWORK: with another network behind
the same address the send goes on. (3) A device prompt that throws
leaves an unhandled rejection, in three scenarios (the kind of C-115
(1)). (4) A failed Reset of the damaged store returns to the main view
in silence. (5) A smart-account operation that failed with no
transaction is named by its operation hash. (6) The smart account's
spending check is asked with the owner's regular address as the sender,
not the smart account's. (7) The regular account's refusal for a failed
simulation cannot be reached, its button being disabled. (8) After the
bundler's fee floor rose the main view scrolls to the card. A repair of
(1) or (2) changes a flow that signs, so it is put to the Chairperson
(Q-62) and nothing is built for it.

LEFT OPEN (C-122): the eight findings above; ONE OF THE BUILDER'S 75
MUTANTS SURVIVES, the refusal of a smart-held name's renewal when there
is no smart-account session, a branch no scenario reaches (the screen
lists a smart-held name only together with a session, by the builder's
reading; whether a device can reach it is not established); the
stand-ins of the trace answer for app/src/wallet/handle.ts's reads, so
the trace holds the screen and its flow, not that module (its own suite
and check-node-read-sites do).

Not established: nothing was seen on a device. For an emulator pass, on
Ethereum Sepolia: a registration from the regular account and from the
smart account; a renewal on each, with Back from its review; revoke; the
sub-name and the smart account's reverse record; a cancelled prompt
("Not sent"); the Forget and Reset alerts with their buttons; where the
main view scrolls after a refusal, a renewal stop and a success; the
smart account's busy line before the prompt (C-106). Both ENS names of
the real wallet have expired and are not renewed (H-10), so what of this
the real wallet can show is for the pass's brief to settle.

### p36-s45b (2026-12-29): every moved call site of a node read held against a recorded table (stage 3, the follow-up of slice 36-45; commit 7f3764f)

Asked of the builder of slice 36-45 after the CTO's mutants of that
slice: seven changes of a moved read's block tag survived every suite
run for them, and two more ended a module's own suite with an uncaught
error and no named line (entry p36-s45). The patch is checks only:
nothing under app/src or packages changes (patch id
fae673d97e215ede9c2ab6fa52e41f5db1529fee, made on the tree of slice
36-45 and applied on the commit of slice 36-10 (3644bf0) with one
sentence of a comment corrected by the CTO, as said below; 4 files,
1,562 lines added and 7 removed, of which 722 lines are the table).

What it brings. A new suite, app/scripts/check-node-read-sites.mjs (66
checks, about three seconds), which is the table of slice 36-45's
evidence made into a check. For each of the 34 call sites of the ten
typed reads, the exported function that makes the read is called with
stand-in transports, once for each kind of answer, and every request it
sends (method, parameters in order, block tag, which transport) and its
outcome are compared with a recorded table,
app/scripts/fixtures/node-read-sites.tsv (722 rows, SHA-256
0a083a7d27fefab5b8045f01d7064dc1fa8b8ed5b8bb595aa29b40b3e71ea253). A
call site is named by its file, its enclosing function, the method and
its occurrence, never by a line number. The suite first reads the source
and requires that the call sites of the typed reads under app/src are
exactly the ones it probes, so a new call site without a probe fails a
named line. It plants fifteen mutants, the CTO's nine among them, each
caught by the check of its own call site, and before them a control for
each mutated file: an unchanged copy, loaded as a mutant is, must answer
as recorded. The bridge's header read, whose block tag the first table
did not reach, gets a second probe at a block of its own (20 rows). In
check-node-reads the sentence that the other call sites are pinned by
the suites of their own modules is replaced by what is true: eight sites
have a rule there, every site is held by the new suite, and the modules'
own suites pin some sites, not all.

What the CTO verified:

- THE TABLE IS THE ONE FROM BEFORE THE MOVE: 702 of its 722 rows equal,
  in order and column for column but for the label, the table the CTO
  took on e85864d before slice 36-45 (compared by a script of the CTO's
  own); the labels map one to one (34 old, 34 new); the 20 other rows
  are the new bridge probe, which was recorded after the move. Recorded
  again by the CTO on the tree with the patch, the fixture is
  byte-identical.
- The suite read: the probes' frame, the scan of call sites, the
  record's refusals, the mutants and their controls. The scan finds a
  call by the read's own name; a read called under another name (an
  alias or a namespace import) would not be counted as a call site. None
  exists today.
- One sentence of the patch corrected by the CTO in a comment of
  check-node-reads.mjs: it said the table was recorded on the tree
  before the move, which holds for 702 rows and not for the 20 of the
  probe added afterwards. No other line of the patch is changed.
- The CTO's 34 mutants of slice 36-45 run again on the tree with the
  patch, the new suite among the suites run for each: 34 of 34 fail a
  named line, the nine that no named line caught before among them, each
  by the check of its own call site in check-node-read-sites; the tree
  afterwards is the tree before.
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN, engine 1,833; app 19,556 across 103 suites (2 live-only
  skipped); repository suites 3,693 across 21; 138 steps passed, 2
  skipped; 549.5 s. The tree on main equals the one the runner ran on.

LEFT OPEN (added to C-120): (1) the table reaches what its stand-ins
reach: for some reads the "valid" row ends at a later refusal of a
stand-in (the passkey's and the guardian's valid rows end at an
unanswered `eth_call`), so the path past the read is not held there. (2)
THE FIXTURE PINS THE OUTCOME OF ABOUT 25 FUNCTIONS for these answers: a
later slice that changes one of them on purpose records the table again,
and the difference of the fixture is what its reviewer reads. (3) The
mutants of the suite run against a copy of the module loaded apart;
twelve mutated files have a control, the six other probed files have
none. (4) The 21 direct requests of the same methods that never were
hand-casts (C-120 (1)) are outside the new suite as they are outside
node-reads.ts.

Not established: nothing was seen on a device; the suite is stand-ins
only.

### p36-s7b (2026-12-29): the two Spanish notes quote the title the phone shows (stage 2, the follow-up of slice 36-7; commit 08d6187)

Asked of the builder of slice 36-7 by the CTO's review of that slice:
the note of a recurring payment and the note of a recurring swap tell
the user the words of the session key's prompt, and since slice 36-7 the
Spanish app shows that prompt in Spanish while the two Spanish notes
still quoted the English. The patch, made against the builder's tree of
slice 36-7, applies unchanged on the commit of slice 36-45b (7f3764f)
and is committed there (patch id
188d13d7b451157f7628da3d0a58e806c1ea9c89; 3 files, 32 lines added and 6
removed).

What it does. In app/src/i18n/es.ts the entries
`sessions.recurring.payPrompt` and `dca.confirmEach` quote "Usar la
clave de sesión", word for word the Spanish draft of
`prompt.vault.sessionKeyRead`, where they quoted "Use the session key".
Nothing else of the two entries changes, no English entry changes, and
nothing under app/src/wallet changes. check-vault-prompts (83 checks to
86) holds, in English and in Spanish, that each of the two notes quotes
between double quotes the title of its own language, and that the
Spanish notes do not quote the English one; two mutants are planted in
the suite.

WHAT A USER SEES. In English, nothing. In Spanish, the two notes on the
review of a recurring payment and of a recurring swap name the prompt by
the words the phone then shows. A change of wording in an unreviewed
draft, made on the review's proposal and reported, not asked first.

A RECORD WAS CHANGED BY HAND, AND THE CTO ACCEPTS IT AS THE NAMED
CHANGE. The record of check-wallet-words
(app/scripts/fixtures/wallet-words-before.json) holds the two notes in
Spanish in four fields (the two constants and the two rows of the
screens). The suite's header says that after a deliberate rewording the
record is taken again from the reworded tree and the change named in its
review; its `--record` mode refuses a recording that changes a row the
record holds. The builder therefore replaced the quoted words in those
four fields alone. The CTO read the four changed lines: each differs
from the line before only in the quoted words, and the English field
beside it is untouched. Run on the reworded tree the suite passes its
222 checks, which is the suite saying that the four fields equal what
the code gives; with one of the four put back, it fails. That the header
and the recording mode do not agree is C-121 (2).

What the CTO verified:

- The whole diff read. The builder's search of both tables and of every
  line under app/src and app/scripts for the thirteen titles in both
  languages: only these two notes quote a title.
- The suites run by the CTO on the tree with the patch:
  check-vault-prompts 86, check-wallet-words 222, check-i18n 505,
  check-recurring 260, check-dca 223, check-sessions green.
- The CTO's own six mutants: a Spanish note quoting the English title
  again; a Spanish note quoting other Spanish words; the title reworded
  in its own entry alone, in Spanish and in English; an English note
  quoting other words; one of the four fields of the record put back.
  Six of six fail a named line (check-vault-prompts for the five in the
  tables, with check-wallet-words, check-i18n or check-dca beside it;
  check-wallet-words for the record).
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN, engine 1,833; app 19,559 across 103 suites (2 live-only
  skipped); repository suites 3,693 across 21; 138 steps passed, 2
  skipped; 448.0 s. The tree on main equals the one the runner ran on.

FOUND BY THE BUILDER, read by the CTO in the code, not changed (C-112
(7)): the confirmation dialogs of a recurring payment and of a recurring
swap are built in English whatever the language, their last sentence
being the English entry of these notes (app/src/wallet/recurring.ts and
dca.ts), so a Spanish user reads "Use the session key" in the dialog and
"Usar la clave de sesión" on the prompt after it.

Not established: nothing was seen on a device (C-106); the Spanish
wording is an unreviewed draft.

### p36-emu2 (2026-12-28 and 29): the emulator pass on the real wallet owed to slices 36-4, 36-5 and 36-8

What the pass was for (C-106, the first of its two passes): that the
screens of the second and third batches of slice 36-4, the Staking form
and its two reviews after slice 36-8, and the lock screen and the lock's
sections of Settings after slice 36-5 show what they showed, in English
and in Spanish; and the question left by pass p36-emu1 about pages 4 to
17 of Sessions (C-112 (1)). One agent drove the AVD "shiba" from 20:50
UTC on 2026-12-28 to 01:59 UTC on 2026-12-29: the real wallet in Expo Go
under the old code (d6da7af, the Metro it found), then under the new
code (43e62d4, a new Metro, a cold start), the same screens captured in
both and compared. The new code is the commit of slice 36-5: it does not
hold slices 36-46, 36-9, 36-6, 36-45, 36-7 or 36-10, which were
committed or built while the pass ran.

Result. 266 pairs of screens (a picture and the screen's text with its
bounds for each), by the pass's count 127 in English and 139 in Spanish.
By the CTO's count of the pass's list 183 pairs are identical in picture
and in text. In the 83 others the pass names the cause, and no pair
differs in a word: the block numbers of Approvals' searched range, the
live gas price and fee on the two recurring forms and on the Staking
reviews, the text cursor, a loading spinner caught on Guardians' first
page (its text identical), and bounds one pixel apart with equal texts
on Sessions and Portfolio. The pass checked every differing pair once
more with each number replaced by a placeholder and found all texts
equal. No screen under the new code says that a record could not be
read, is damaged or was reset. Home shows the balances it showed,
Settings' list of accounts is the list of pass p36-emu1, and the Inbox
shows 17 unread as before. Metro's output under the new code has no
error line and five warnings of the kind it had before (a package's
exports falling back to file-based resolution); no red or yellow screen
appeared.

C-112 (1) IS ANSWERED. Pages 4 to 17 of Sessions were captured twice
under the same old code, the second time after leaving the screen and
returning by the same steps: pages 6 to 17 differ between the two
captures by bounds one pixel apart, with equal texts and equal lists of
elements, as the old and the new code differed in pass p36-emu1. The
difference comes from where the scroll stops, not from the stores or the
code. The CTO read the list of this comparison (consoles/cmp-E.txt of
the pass's folder) and found what the pass reports.

Reviews reached, none confirmed. A send of 1 wei from Account 2's smart
account, which is not deployed and holds nothing, ends at the refusal
"Your smart account needs funds first", identical before and after; the
confirm of a first send that deploys an account could not be reached,
because every smart account of the real wallet that is not deployed
holds 0 wei. The Staking review was reached with 1 wei, once with the
regular account paying and once with the smart account, in both
languages, and left by its Back. While exploring before the captures the
pass also reached the Send review of Account 3 (deployed) and left it by
Back. Nothing was signed, sent or stored; no confirm button was pressed;
Expo Go's data was not cleared; no Gradle ran; the fingerprint was used
to unlock the app after cold starts, each time after the keyguard was
read as not showing. The language and the active account were changed
and put back.

What the CTO checked afterwards: the emulator (41599) and its caffeinate
(41881) running; the keyguard not showing; Expo Go in front; Metro one
node process (56073) listening on 8081 from the worktree wt-app51 at
43e62d4; port 8081 forwarded alone; nothing on 8082; the pass's marker
file gone; the old Metro (89595) gone; the evidence in a folder only the
owner can read (.local/p36/emu2: 600 files before, 564 after, 24 of Part
2); the CTO's own search of the kept text files finds no run of 32 or
more hex characters but four public test addresses in one tool, no uuid,
and no URL with a path left unmasked. The pictures of the four pages
that show the built-in WalletConnect project id were deleted by the pass
and those pages are kept as masked text only.

Found by the pass and not caused by these commits (the same before and
after; added to C-112): in the Spanish app the refusal of a send from a
smart account without funds is English, and so are four lines of the
Staking review ("You send", "You receive", the simulation line and the
note on stETH's rebasing). The two recurring forms show no preview of a
balance change before Review, so that item of C-106 has nothing to show
without pressing Review, which the pass did not do.

The pass's own mistakes, by its account: one system Back too many on
Home sent Expo Go to the launcher (reopened by its link, on Home, not
locked, no reload); one redirect wrote temporary files into the
scratchpad, which it removed; long addresses typed through adb lost
characters and were typed again in pieces, each value read back before
the next step. And one of pass p36-emu1, found now: its masking step
changed two of the tools it kept (.local/p36/emu1/tools), which do not
run as kept; this pass took its tools from the copies of pass p35-emu6.

Not reached, and owed to the pass on a throwaway wallet (C-106): Receive
for a recovered account and the notice of an imported account (the real
wallet has neither); the confirm of a first send from a smart account
not yet deployed (it needs one that holds coins); the WalletConnect
section with a saved project id, its clear button and dialog (the real
wallet has none saved, and none may be saved there); the PIN screens of
the lock; the connected-app sheet for a smart account, the two repairs
and slice 36-47.

### The tenth push of phase 36 (2026-12-29)

Under the same answer (H-05), the CTO pushed `5e2b94a..b9814fc` at 03:31
UTC on 2026-12-29: eight commits, 84df0a7 (slice 36-6), e85864d (the
records of the ninth push and of slice 36-6), 6fadfd3 (slice 36-45),
f38d719 (slice 36-7), 3644bf0 (slice 36-10), 7f3764f (slice 36-45b),
08d6187 (slice 36-7b) and b9814fc (the records of the five slices and of
the emulator pass p36-emu2). The checks before the push, all on b9814fc:
the whole offline runner in the main checkout, read before the push, ALL
GREEN (engine 1,833; app 19,559 across 103 suites, 2 live-only skipped;
repository suites 3,693 across 21; engine types 0 errors across 5
packages; 138 steps passed, 2 skipped; 571.7 s, a builder's suites and
the CTO's mutants of slice 36-21 running on the same machine); the
secret scan of each of the eight trees, clean (898 files in the first
two, 900, 902, 907 and 909 in the three last, 7 binary files skipped);
the CTO's own search of the 18,866 added lines and the 389 message
lines, with nothing found but 526 lines that hold a value of 64 or more
hexadecimal digits, each looked at (368 in
app/scripts/fixtures/node-read-sites.tsv and 154 in
app/scripts/fixtures/handle-trace-before.json: stand-in values of one
byte repeated, encoded calls with their arguments, a stand-in signature,
one public event topic; 4 in this record: the SHA-256 of three fixtures
and of one table of evidence), and ten addresses of a block explorer
with a stand-in hash; the search for the private matter of H-04,
nothing; no commit from before the history of 2026-12-26 was rebuilt
reachable from main. CI on b9814fc: "completed, success", read at 03:46
UTC through .local/helpers/ci-check.sh.

### p36-s20b (2026-12-29): check-i18n onto the shared harness (stage 3, slice 36-20, second batch; commit ccf439f)

Built by the builder of slices 36-4 to 36-7, now that no other slice
edits that suite (C-65). The patch, made against the commit of slice
36-7b (08d6187), applies unchanged on the commit of the tenth push's
records and is committed there (patch id
39754793bb09c24223100c71096692d5d9a70f49; one file, 1 line added and 13
removed).

What it does. app/scripts/check-i18n.mjs defined its own check function
and its own two counters. It now imports them from
app/scripts/harness.mjs: `checkFailuresOnStdout`, the export the first
batch added for suites that always printed a failure on standard output,
under the name `check`, and the harness's `passed` and `failed`, which
the suite's closing line and its exit read as live bindings. No rule,
block or wording of the suite changes; nothing under app/src changes.

WHAT A USER SEES: nothing; a suite's plumbing.

THE BUILDER STOPPED TO ASK, AND THE CTO CHOSE. Captured before and
after, a green run and three planted failures (a plain check, a mutant
not caught, a mutant that cannot be built) give the same standard output
and the same exit code. In the third, which ends on an uncaught error,
Node's own stack trace on standard error names lines of check-i18n.mjs
twelve lower than before (3422 becomes 3410, 3437 becomes 3425), because
the file is twelve lines shorter; the message, the quoted source line
and the frames' names are unchanged. The choices were the plain move,
twelve lines of padding to keep the numbers, or leaving the suite as it
is. The CTO chose the plain move: the numbers are printed by Node and
not by the suite, and every slice that adds a block above that line
shifts them already.

What the CTO verified:

- The two check functions read side by side: the counter moves before
  the line, the detail is printed when truthy, the line has the same
  form, a failure goes to standard output.
- A green run and a run with a failure of the CTO's own (one Spanish
  entry emptied: two FAIL lines, exit 1), each captured on the tree
  before and on the tree with the patch: standard output byte for byte;
  standard error equal but for the process id in a warning of Node.
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN, engine 1,833; app 19,559 across 103 suites (2 live-only
  skipped); repository suites 3,693 across 21; 138 steps passed, 2
  skipped; 727.9 s. The tree on main equals the one the runner ran on.

LEFT (C-65, which this closes as far as it can be closed without
changing what a suite prints): fifteen suites under app/scripts still
define their own check function, the eleven of the first batch and
check-browser, check-simulation, check-spending-policy and
test-units.mjs. By the builder's reading check-browser differs from the
harness only in how it tests for a detail (`detail !== undefined` where
the harness tests truthiness), so it would print differently only for a
detail that is defined and falsy; whether any of its calls passes one
was not counted, and it was not moved. Scripts outside app/scripts with
a check function of their own (under scripts/ci, scripts/githooks,
scripts/prototypes and scripts/testnet) were not assessed: the harness
is the app's file.

Not established: failing output was compared for four planted failures
in all; any other failure rests on the two functions being equal by
reading.

### p36-s21 (2026-12-29): the clipboard and the file system behind one wrapper each (stage 3, slice 36-21; commit 9f4dc40)

Built by the builder of slices 36-45 and 36-45b. It answers C-77:
expo-clipboard was loaded by nine files and expo-file-system by three,
both carry sensitive data (a revealed imported key, a subscription key,
the records backup), and slice p35-3b had only pinned the two sets as
they were. The patch, made against the commit of the tenth push's
records (b9814fc), applies unchanged on the commit of the second batch
of slice 36-20 (ccf439f) and is committed there (patch id
04709595c0eb097edd35325dfae47e7d03729680; 19 files, 1,601 lines added
and 28 removed, of which 947 are the tracer and 246 the record).

What it does. Two new files under app/src/wallet: clipboard.ts
re-exports `getStringAsync` and `setStringAsync` of expo-clipboard
57.0.2, and file-system.ts re-exports `File`, `Directory` and `Paths` of
expo-file-system 57.0.7, each unchanged, so that the callers get the
package's own functions and classes and nothing is added. Eleven files
change their import line and nothing else: the components
AccountsSection, ImportedKeyReveal, PaymentRequestViews,
RecordFileActions, RecoveryViews and SubscriptionKeyHandover, and the
screens ImportKeyScreen, ProveOwnershipScreen, ReceiveScreen,
RecordsBackupSection and SendScreen. A new use of the clipboard or of
the file system therefore shows up as a new importer of a wrapper.

WHAT A USER SEES: nothing; the same calls reach the same packages.

The checks it brings. A new suite, app/scripts/check-device-wrappers.mjs
(61 checks), with its tracer app/scripts/device-call-trace.mjs (a
helper, not a suite). The tracer reads each of the eleven files with the
TypeScript parser, takes every unit that uses the clipboard or the file
system (a function, or for a component the statement of its body that
does; named by the file and the names around it, never by a line
number), and runs it under Node with recording stand-ins of the two
packages: in every world (the clipboard answers or fails, the directory
exists or not, the platform, sharing available or failing, the document
picker returning a file or cancelled) and with each device call failing
in turn. On the two views that copy a key (the imported key's reveal and
the subscription key's hand-over) it runs seven sessions on a fake
clock: copied and sixty seconds pass; copied and the view closes; copied
twice; the copy fails; the overwrite at sixty seconds fails; the
overwrite on closing fails; a second copy fails after a first succeeded.
The record, one row per unit and world, must equal
app/scripts/fixtures/device-calls.tsv (242 rows, SHA-256
ab8f091a7c7d6a996bf70ccde5a7dac6a11b13894ba59906d44f869d50459d59), which
was taken on the tree before the wrappers, when each file imported its
package itself. The suite also requires that the trace covers every file
that loads a wrapper or a package, that each wrapper loads its package
and nothing else and exports only the names the app uses, and it plants
23 mutants in the wrappers and the call sites, each of which must change
the record. In check-key-import (413 to 414 checks) and
check-records-backup (154 to 155) the pinned sets of nine and of three
files become the rule that only the wrapper loads its package, each with
a new mutant: a caller loading the package itself again.

What the CTO verified:

- The source change read whole: eleven import lines and the two
  wrappers. The installed versions are the ones the comments name
  (expo-clipboard 57.0.2, expo-file-system 57.0.7), and of
  expo-clipboard the app uses only the two functions the wrapper gives.
- THE RECORD IS THE ONE FROM BEFORE THE WRAPPERS: taken by the CTO on a
  fresh tree at b9814fc with the patch's tracer and the builder's
  recording script, 242 rows, byte-identical to the fixture.
- The CTO's own 24 mutants in the app's code, by a script of the CTO's
  (three in the wrappers: the read handed out as the write, an empty
  string never written, the cache directory swapped for the documents
  directory; nineteen in the call sites: a copied address changed, a
  copy made twice, an overwrite that never reaches the clipboard, a key
  file never deleted or its deletion never scheduled, an export left
  after the share, a picked copy not deleted, among others; two in the
  helper that clears a copied key: the overwrite writes a space, the
  delay is thirty seconds longer), each run with check-device-wrappers,
  check-key-import and check-records-backup: 24 of 24 fail a named line,
  each in check-device-wrappers.
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN, engine 1,833; app 19,622 across 104 suites (2 live-only
  skipped); repository suites 3,693 across 21; engine types 0 errors
  across 5 packages; 139 steps passed, 2 skipped; 932.4 s (the CTO's
  mutants and two builders' suites running on the same machine). The
  tree on main equals the one the runner ran on.

FOUND BY THE BUILDER AND NOT CHANGED, the slice leaving behaviour as it
is (C-123; the record holds each as it is today):

1. SEVERAL COPIES HAVE NO HANDLING OF A FAILURE: the two copies on
   Receive, the copy of the smart account's address on Send, the copy of
   a payment request, the copy of an ownership proof and the copy in the
   recovery views. A copy that fails leaves a rejection nobody handles,
   and the user is told nothing.
2. The paste on the ownership-proof screen turns a failed read into an
   empty string and so clears the field in silence.
3. THE COPIED KEY'S CLEARING (`createClipboardAutoClear` in
   app/src/wallet/subscriptions.ts, used by the imported key's reveal
   and the subscription key's hand-over). (a) An overwrite that fails,
   at sixty seconds or on closing, still removes the "Copied" mark;
   nothing tries again and the user is not told, so the key may still be
   on the clipboard while the view says nothing. (b) A second copy that
   fails after a first succeeded cancels the first copy's timer and sets
   none: the key of the first copy stays on the clipboard until the view
   closes.
4. Only a timer and the view's closing overwrite a copied key: if the
   app is killed in between, nothing overwrites it.
5. The Import key screen leaves a pasted key on the clipboard unless
   "Clear clipboard" is pressed; that is its design.
6. The subscription key is written in plain text to a file in the app's
   cache directory to be handed to the share sheet, and deleted ten
   seconds after the sheet closes, or at once on a failure. If the app
   is killed before that, the file stays until the next sweep of that
   folder. Whether Expo Go puts the cache directory elsewhere was not
   checked.
7. A half-made file stays when its creation or its write throws.
8. In the two functions that read a picked file, the file object is made
   outside the `try`, so a failure there is not caught by it.

(3) is put to the Chairperson as Q-63, with (1) and (2): a repair
changes a flow that handles keys, so it is asked first, and nothing of
it is built.

Not established: the record is stand-ins under Node; the re-export of a
package was bundled for Android by the runner's export step and was not
run under Hermes (the app has ten re-exports of its own modules, five of
them in app/src/components.tsx; none of a package before this slice),
and nothing was seen on a device. Owed to an emulator pass (added to
C-106): a copy of an address on Receive and on Send; on a throwaway
wallet the paste and the clearing on Import key, the copy of a revealed
key and its clearing after sixty seconds, the hand-over of a
subscription key by share and by copy, a record file's export and
import, and the records backup's export and restore.

### The eleventh push of phase 36 (2026-12-29)

Under the same answer (H-05), the CTO pushed `b9814fc..c1596fa` at 05:13
UTC on 2026-12-29: three commits, ccf439f (the second batch of slice
36-20), 9f4dc40 (slice 36-21) and c1596fa (the records of the tenth push
and of the two slices). The checks before the push, all on c1596fa: the
whole offline runner in the main checkout, read before the push, ALL
GREEN (engine 1,833; app 19,622 across 104 suites, 2 live-only skipped;
repository suites 3,693 across 21; engine types 0 errors across 5
packages; 139 steps passed, 2 skipped; 633.9 s, builders' suites and the
CTO's mutants of slice 36-11 running on the same machine); the secret
scan of each of the three trees, clean (909 files in the first, 914 in
the two others, 7 binary files skipped); the CTO's own search of the
1,856 added lines and the 130 message lines, with nothing found but one
line that holds a value of 64 hexadecimal digits, looked at (the SHA-256
of the fixture app/scripts/fixtures/device-calls.tsv, in this record);
the search for the private matter of H-04, nothing; no commit from
before the history of 2026-12-26 was rebuilt reachable from main. CI on
c1596fa: "completed, success", read at 05:25 UTC through
.local/helpers/ci-check.sh.

### p36-s11 (2026-12-29): Bridge's flow apart from its layout (stage 3, slice 36-11; commit 0c686a2)

Built by the builder of slices 36-8 to 36-10, as those slices did for
Staking, Lend and Handle. The patch, made against the commit of slice
36-21 (9f4dc40), applies unchanged on the commit of the records after it
(c1596fa) and is committed there (patch id
a547a92438ac14c23956c8e446a1f49e05532373; 14 files, 10,614 lines added
and 700 removed, of which 6,549 are the record).

What it does. app/src/screens/BridgeScreen.tsx keeps the layout (1,567
lines become 1,034); app/src/screens/BridgeViews.tsx is untouched. Two
new files under app/src/screens/bridge/. bridge-flow.ts (648 lines,
types only imported) holds each step that has an effect as a function
that receives its effects and returns an outcome: the tracking of a
stored transfer and what an operation's receipt changes on its record;
the quote of one provider and of every provider row; the review; the
regular account's exact USDC approval and its transfer; the smart
account's operation; and, from a stored record, the preparation and the
send of the step that completes a transfer on the destination network
(the mint, or the delivery). It also holds the table of the phase each
outcome leads to. useBridgeFlow.ts (682 lines) holds the state, the
binding of the steps to it, the tracking hook, the destination step's
hook and the read of the balance for the mint; every message goes
through one injected presenter, the paying account is one input with the
values 'regular' and 'smart', and what a confirm shows is one object.

WHAT A USER SEES: nothing; no gate, order, signature argument, stored
record or sentence changes.

The checks it brings. A new suite, app/scripts/check-bridge-flow.mjs
(409 checks), with its tracer app/scripts/bridge-trace.mjs: the screen
is run under Node in 134 scenarios and held to
app/scripts/fixtures/bridge-trace-before.json (SHA-256
0dc4873a70b01efd8770446bfd24d780964014c5ed969b8afc5d5e044e81ffb8), the
record of the tree before the slice; each step is run with recording
fakes; mutants are planted, among them the paying account three ways and
the source and destination node, network and account handed in place of
one another at every step that takes one. Bridge is the first of these
screens with two networks, and the stand-ins keep the two apart. The
builder corrected its own first record: three scenarios named for a
deadline never reached it, because the stand-ins answered before the
timer fired; the tracer got a stand-in that never answers, and only
those three scenarios differ from the first record. Outside the new
suite: in check-bridge the pins on the screen's text (nineteen by the
builder's count) become rows by behaviour and six mutants that had lost
their meaning are replaced (474 checks); check-lending holds Bridge's
guarded prompt by behaviour and check-wallet-words the sentence stored
for a reverted operation; check-i18n-coverage gets a reason, "localized
where shown", for two English sentences that the hook sets and the
screen shows through the string table, as it did when they were set in
the screen's own file; the record of check-ui-containers changes in two
fields (the success view's Done and the mint panel's Back are now named
handlers and no longer inline ones); the list of blind spots gets 40
entries.

What the CTO verified:

- THE RECORD IS THE ONE FROM BEFORE: taken by the CTO on a fresh tree at
  9f4dc40 with the patch's tracer and suite, 134 scenarios,
  byte-identical to the fixture.
- Both new files read whole. The order of the gates is the screen's: on
  the regular account the endpoint of the quote compared with the one in
  use, the pre-flight, the spending limits (not for the approval), the
  device prompt, the signature; on the smart account the endpoint, the
  bundler's fee floor, the spending limits, the device prompt, the
  "approved" stage, the signature. The two English sentences of the new
  reason are the same literals as before and are shown through
  `localize` and the warning box as before.
- THE CTO'S OWN 46 MUTANTS in the app's code (24 in bridge-flow.ts, 18
  in useBridgeFlow.ts, 4 in the screen): 43 fail a named line of
  check-bridge-flow. THREE SURVIVE check-bridge-flow, check-bridge,
  check-lending, check-wallet-words and check-ui-containers: (1) a
  receipt applied to whatever result is shown (the comparison of the
  operation's hash dropped where a receipt is kept); (2) a feature
  refusal reworded as a send error; (3) the session's node URL replaced
  by the screen's where the screen hands it to the flow. No scenario
  reaches them: none shows a second operation when the first one's
  receipt arrives, none throws that refusal, and in every scenario the
  session's URL and the screen's are the same. Scenarios for the three
  are asked of the builder as slice 36-11b.
- A FAULT OF THE CTO'S OWN SCRIPT, found in this review: it counted
  every output line that holds the word FAIL, and one passing line of
  check-lending holds "FAILED pre-flight", so the first run reported the
  three survivors as caught. The rule now is that a failing line begins
  with FAIL. Every kept log of the CTO's earlier mutants in phase 36 was
  counted again under that rule: no other catch rested on such a line
  (the runs of the engine slices 36-18 and 36-19 count failed tests and
  not lines).
- With the regular quote's amount or sender kind changed, check-bridge
  ends early with an uncaught error and no closing line
  (check-bridge-flow catches both by named lines); put to the builder
  with 36-11b.
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN (engine 1,833; app 20,041 across 105 suites; repo 3,693
  across 21; 140 steps passed, 2 skipped; 748.5 s). The tree on main
  equals the one the runner ran on.

FOUND BY THE BUILDER AND NOT CHANGED, the slice leaving behaviour as it
is (C-124; each is held by scenarios of the record as it is today):

1. The regular account's approval and transfer are signed for the
   account the quote was prepared from. The wait for the allowance and
   the burn's quote after the approval are for the account of the
   moment; the spending limits are told the account of the moment as
   owner and the prepared account as sender.
2. The smart account's operation is signed for the prepared account too;
   its spending limits are told the account of the moment as owner and
   as sender, and the operation is built from the session of the moment.
3. The mint and the delivery are prepared and signed for the regular
   account that is active when the button is pressed, not for the
   record's sender or recipient. Anyone may send a mint; the USDC goes
   to the burn's recipient.
4. At the send only the endpoint's address is compared again, not the
   network behind it (as on Handle, Q-62). The mint and the delivery are
   sent through the address of their quote with no fresh read; the
   network is checked when they are prepared.
5. When the active network changes after a mint is prepared, the panel
   shows what blocks it and the switch button, and keeps the prepared
   quote in its state.
6. A switch of the account mounts the screen again, the navigator being
   keyed on the account's index. Not established: whether a switch of
   the wallet that keeps the index can change the address without that.
7. A device prompt that throws leaves an unhandled rejection, in four
   scenarios (the kind of C-118 (1)).
8. After a send the new record is not tracked until the next tick of
   fifteen seconds.
9. The mint's transaction is stored in the field `retryTxHash`, the
   field of Stargate's delivery.

Whether Bridge should refuse where the account of the moment is not the
prepared one (1, 2), and read the network again at the send (4), belongs
with Q-62: the question is extended to Bridge in the register, and
nothing is built.

Not established: nothing was run on a device; the deadline is shown with
stand-in timers only; the mismatch of (1) and (2) was not reproduced on
a device. Owed to an emulator pass (added to C-106): the form, Get
quotes and Review on both paths; the USDC approval followed by the burn;
a smart-account send and its receipt; the mint and delivery panels (the
network switch, prepare, Back and the device prompt's title); Reset of
the transfer list, and a stored transfer tracked after the app is opened
again.

### p36-s23 (2026-12-29): titles without a full stop, Spanish names in Spanish (stage 3, slice 36-23; commits fd002b3 and 6f5896d)

Built by the words builder from the reviewers' findings on wording
(WORD-11 to WORD-14) and C-112 (5), in two patches. The first, made
against ccf439f, applies unchanged on the commit of slice 36-11 (the
builder's patch id 77121f2c253d788ccd853069c3ea29594a7d3e3b) and is
committed with ONE CORRECTION OF THE CTO'S, in a comment of the new
check (below; the patch as committed has patch id
7a2d347193e4bd70715766b8cc15c5633eb3541b; 9 files, 309 lines added and
97 removed). The second, made on the first's tree, is committed
unchanged (patch id d8d4bb47efbf1f877111818c901954458392d5fb; 2 files,
182 lines added and 3 removed).

What the first patch does. 31 entries of the string tables change. EIGHT
TITLES LOSE THEIR FULL STOP, in English and in Spanish:
aa.lane.busyTitle, aa.lane.uncheckedTitle, aa.refused.earlierTitle,
aa.refused.tooManyTitle, aa.lanes.fullTitle, aa.lanes.resendMovedTitle,
aa.lanes.resendSameWayTitle and aa.lanes.reservedTitle. FOURTEEN SPANISH
ENTRIES name what the app shows by its Spanish name where they quoted
the English one: the list «Pendiente en este teléfono», the button
«Comprobar el estado», and in Settings' note on apps "Gestionar
conexiones" and the Connection button. The Spanish welcome says «frase
de recuperación», as every other Spanish entry does. One Spanish holder
of a session key reads "ese comercio" (C-112 (5), so that the sentence
it is joined into reads as Spanish). The English snapshot follows the
eight titles; the record of the wallet's words
(app/scripts/fixtures/wallet-words-before.json) changes in 52 fields,
all Spanish; the pins of check-aa, check-cold-aa and check-lanes follow.

WHAT A USER SEES: eight titles without a full stop at their end; in
Spanish, the names of the list and the buttons as the Spanish screens
show them, and one phrase for the recovery phrase.

FOUR TITLES KEEP THEIR FULL STOP, and the new check says why:
broadcast.unknown.title, broadcast.handedOver.title,
broadcast.open.title and broadcast.nonceUsed.title. When the delivery or
the retry of a Bridge step fails, the described error is shown as one
line, the title and its sentence joined by a space
(app/src/screens/bridge/useBridgeFlow.ts, the send of
bindRecordStepActions); without the full stop the title would run into
the sentence. They lose it when that line shows the two as the other
screens do; the check refuses a listed title that no longer ends with
one, so the list cannot outlive its reason.

The checks. A new suite, app/scripts/check-word-rules.mjs. With the
first patch, 19 checks and three rules, each a function of two tables
that is also shown to catch planted changes in a copy of them: (1) a
Spanish sentence that quotes the name of something the app shows quotes
the Spanish text of the entry that names it (the places are listed with
the entry of each name and how often it is quoted), no Spanish entry
quotes an English entry's text whose Spanish differs but the listed
exceptions, and the Spanish table never says «frase semilla»; (2) no
title ends with a full stop but the four listed; (3) no Spanish entry
holds "de el" or "a el", the session key's holder line joined with each
holder included. With the second patch, 29 checks and a fourth rule,
WORD-14: THE PRODUCT'S NAME IS WRITTEN IN EXACTLY 69 LISTED PLACES, 16
entries in each string table, 26 titles and sentences outside the
tables, 4 places that are not wording (the passkey relying party's name,
the browser provider's name and flag, WalletConnect's metadata name), 3
names of the native module and 4 in app.json; every string of the app's
source that holds the name must be a listed place and every listed place
must still hold it. A new place fails a named line, so the list a
renaming needs stays complete. No placeholder for the name is
introduced: that waits for the name.

What the CTO verified:

- The diff of both tables read whole. A script of the CTO's compared the
  record of the wallet's words before and after: 52 fields change, all
  52 are explained by exactly the three replacements of names, and no
  English field changes.
- The app's code searched for other places that join a title and its
  sentence on one line: the Bridge flow's, and one in token-gas.ts that
  joins the title of an endpoint's refusal, which is not one of the
  eight.
- THE CTO'S CORRECTION: the comment above the list of the four kept
  titles named BridgeScreen.tsx and "the two retry handlers". Since
  slice 36-11 the join is in screens/bridge/useBridgeFlow.ts, in one
  function that serves the delivery and the retry. The comment now says
  so. Nothing else of the builder's patch is changed; the builder's
  patch as handed back is kept beside the committed one.
- THE CTO'S OWN 12 MUTANTS of both patches (a full stop put back in each
  language, a changed word of a title, an English name quoted again,
  another Spanish name quoted, «frase semilla» back, the holder put
  back, the list renamed while the sentences keep the old name, a field
  of the record put back, a new constant holding the product's name, a
  changed WalletConnect name): eleven fail a named line. ONE SURVIVES:
  the Spanish note of Settings' apps naming the Connection button in
  English again, where the name stands without quotation marks. No rule
  holds a button's name that is not quoted (C-125 (4)).
- The staged secret scans clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on each tree committed:
  on the first patch's tree twice, with the machine under load from the
  other builders' work (a load average of 30 to 40), AND NEITHER RUN WAS
  GREEN AS A WHOLE: in the first one engine test timed out
  (test/smart-account.test.ts, 5,136 ms against a limit of 5,000 ms, the
  test C-84 names) with every app and repository suite passing (app
  20,060 across 106 suites; repo 3,693 across 21); in the second the
  engine passed whole (1,833) and one app suite, check-ui-containers,
  was killed at its limit of 300 s (it takes 160 to 230 s and passed in
  the first run, 152 checks). Every step passed in one of the two runs
  and no check failed by what it checks; the CTO committed on that and
  the commit message says so; and, with the second patch, ALL GREEN in
  one run (engine 1,833; app 20,070 across 106 suites; repo 3,693 across
  21; 141 steps passed, 2 skipped; 868.9 s), on a tree that holds
  everything the first patch changes. Each tree on main equals the one
  the runner ran on.

NOT MADE, by the CTO's decision on the builder's three questions
(C-125):

1. "&" TO "AND" IN FIVE ENTRIES (WORD-11 (a)). The builder showed that
   two of the five would then carry the English text of another entry
   (settings.verifyAndSave.amp beside settings.verifyAndSave,
   handle.tx.send beside wc.tx.approveSend), which check-i18n refuses,
   two ids with one English text being ambiguous for the lookup by
   English text. The five wait for the slice after 36-14 (the request
   sheet's split), where the entries of the sheet are sorted.
2. STRAIGHT QUOTATION MARKS TO CURLY ONES (WORD-13): 120 entries, at
   least 41 of them also written as literals in the app's code. A slice
   of its own, all at once; the builder's census is kept
   (.local/p36/slices/p36-s23-evidence/word13-census.tsv).
3. THE SIX RENAMINGS the reviewers proposed (Reject or Decline as one
   word, Forget to Remove, the contacts' Delete, Remove to Revoke for
   what is on the chain, "Approve & send" named by its outcome, "Grant &
   install"): each is the name of something users rely on, so they are
   put to the Chairperson as Q-65, with the CTO's recommendation for
   each, before any is made. The builder's table is kept
   (.local/p36/slices/p36-s23-evidence/renamings-not-made.md). Beside
   them the builder found that the Spanish says «Quitar» in most entries
   and «Eliminar» in seven for the one English "Remove".

Not established: nothing was run on a device; no native speaker has read
the Spanish (on hold). Owed to an emulator pass (C-106): the eight
titles where they are shown, and the Spanish screens that name the list
and the buttons.

### p36-s17 (2026-12-29): what a removed network's data leaves (stage 3, slice 36-17; commit 65a6813)

Built by the builder of slices 36-18 to 36-21. The patch, made against
the commit of slice 36-21 (9f4dc40), applies unchanged on the commits of
slices 36-11 and 36-23 and is committed there (patch id
a49b0ca8f0470992f16990c16e3fb001abc846b7; 10 files, 524 lines added and
13 removed). Three small parts; the app's code changes in three files,
by a type and by one function's place.

PART 1, WAL-10: THE DATA OF A USER-ADDED NETWORK THAT IS REMOVED. The
finding asked for a registry in which each store says what a removal
forgets. The brief let the builder stop at a check where a registry
would add nothing, and it did: NO REGISTRY IS BUILT AND NO APP CODE
CHANGES FOR THIS PART. The removers are already one static, ordered list
of ten (CHAIN_DATA_REMOVERS in app/src/wallet/custom-networks.ts), each
loading its store's module by import() when it runs, so none depends on
a module having been loaded before. What was missing was anything that
notices a store declared later. The new suite
app/scripts/check-network-removal.mjs (21 checks) adds it: (1) each of
the 44 keys of STORE_KEYS is classified as forgotten by named removers,
switched by the removal itself, kept on purpose (a record of something
on the chain, as the removal's confirmation says), not forgotten today,
or holding nothing per user-added network; a key without a class, a
class without a key, a remover no class names and a named remover that
does not exist each fail a named line; the removers' order and the
modules they load are held; (2) by behaviour on a seed
(fixtures/network-removal-seed.json: two user-added networks and data
for three networks in every store a removal reaches), after the removal
no forgotten or switched store names the removed network and the stores
that held Sepolia's data still do; (3) every store call of a removal,
with what each read answered and each write wrote, in order, and the
removal's report, in five worlds and with each of the first world's 38
store calls in turn failing, is the same as
app/scripts/fixtures/network-removal-calls.tsv (43 rows), the record of
the tree before, made by the tracer
app/scripts/network-removal-trace.mjs; (4) seven mutants of the removal
each change the record while an unchanged copy does not, and a dropped
remover and a new store key each fail their named line.

PART 2: THE STORE TYPE IS DECLARED ONCE. app/src/config/prefs.ts held a
structural copy of KeyValueStore; it now re-exports the declaration of
app/src/wallet/store-keys.ts. check-storage-seam (110 checks become 113)
refuses a second declaration of that name anywhere under src.

PART 3: THE FEE IN GWEI IS WRITTEN BY ONE FUNCTION.
app/src/wallet/dca.ts held a copy of subscriptions.ts's gweiText,
identical in text; it now imports it. check-dca (223 checks become 227)
holds the function's outputs for a table of values, that dca.ts defines
none of its own, and the DCA sentence that shows the fee.

WHAT A USER SEES: nothing.

What the CTO verified:

- THE RECORD IS THE ONE FROM BEFORE: taken by the CTO on a fresh tree at
  c1596fa, with only the patch's tracer and seed added, 43 rows,
  byte-identical to the fixture's rows.
- The diff of the app's code, the new suite, the tracer and the
  additions to check-storage-seam and check-dca read whole.
- THE CTO'S OWN 18 MUTANTS in the app's code, each failing a named line:
  13 of the removal (a remover that keeps the removed network and drops
  the others, one that takes the other networks' scopes, the active
  choice not switched or switched to another network, the list keeping
  only the removed network, the registry not refreshed, a remover that
  found nothing reported as removed, damaged spending limits no longer
  stopping their remover, a count turned round, an unknown network no
  longer refused, a failure's reason replaced, a label changed, a
  remover added that no class names), 2 of the store type (the copy put
  back in prefs.ts, a second declaration in another file) and 3 of the
  fee's text (other digits in subscriptions.ts; dca.ts defining its own
  again, with other digits and with the same).
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN (engine 1,833; app 20,098 across 107 suites; repo 3,693
  across 21; 142 steps passed, 2 skipped; 840.9 s). The tree on main
  equals the one the runner ran on.

FOUND AND NOT CHANGED, the slice leaving behaviour as it is (C-126; 1 to
5 by the builder, 6 by the CTO; 2, 4, 5 and 6 are held by rows of the
record as they are today):

1. A removal does not forget the removed network's entries under
   "Pending on this phone", in the inbox and in the reminders'
   bookkeeping (the class "not forgotten today" of the new check). What
   Activity then does with a pending entry whose network is gone is not
   established.
2. WHEN THE PREFERENCES CANNOT BE READ, THE REMOVAL GOES ON WITHOUT
   SWITCHING THE ACTIVE CHOICE: the report says the network is removed
   and the choice not switched, and the stored preferences still name
   the removed network. Confirmed by the CTO in the code: loadPrefs
   answers the defaults whenever the read throws or the stored text
   cannot be parsed, and the defaults name no test network.
3. A SAVE OF ONE PREFERENCE AFTER A FAILED READ WRITES THE DEFAULTS OVER
   THE OTHERS. Confirmed by the CTO in the code, not reproduced:
   savePrefs merges its change onto what loadPrefs answered and writes
   the result, so one failed read followed by a write that succeeds
   would put the hidden amounts, the auto-lock time, the screen
   protection, the notifications and the choice of test networks back to
   their defaults.
4. When the list of networks cannot be read after every remover ran, the
   message says nothing was changed.
5. A failed write of the preferences or of the list shows the raw error,
   and the registry is then not refreshed.
6. FOUND BY THE CTO IN THE RECORD: where the READ of the endpoint
   overrides, of the smart-account settings or of the spending limits
   fails during a removal (store calls 7, 9 and 25 of the first world),
   the remover is reported as untouched, the report names no failure,
   the network is removed, and no later call writes that store, which
   therefore still holds the removed network's entry. In eight further
   worlds (calls 11, 12, 14, 15, 28, 32, 34 and 38) a failed read also
   ends in a removal reported as complete; what each of those leaves was
   not read in detail. The removal's own comment says a failed remover
   keeps the network listed so that nothing is left behind silently;
   that holds for a failed write and for the stores that refuse a
   damaged record, not for these reads.

Findings 2, 3 and 6 are one kind, a failed read taken as nothing stored,
and are put to the Chairperson as Q-64 with a recommendation; nothing is
built.

Not established: nothing was run on a device; whether the removers'
import() behaves in a bundle Metro makes as it does under Node (the
runner's Android export bundles the file and does not run it); that four
stores hold nothing per user-added network is from reading. Owed to an
emulator pass (C-106): a user-added network removed while it is the
active choice, with its confirmation and its summary.

### The twelfth push of phase 36 (2026-12-29)

Under the same answer (H-05), the CTO pushed `c1596fa..150b541` at 08:38
UTC on 2026-12-29: five commits, 0c686a2 (slice 36-11), fd002b3 and
6f5896d (the two patches of slice 36-23), 65a6813 (slice 36-17) and
150b541 (the records of the eleventh push and of the three slices). The
checks before the push, all on 150b541: the whole offline runner in the
main checkout, read before the push, ALL GREEN in one run (engine 1,833;
app 20,098 across 107 suites, 2 live-only skipped; repository suites
3,693 across 21; engine types 0 errors across 5 packages; 142 steps
passed, 2 skipped; 573.4 s); the secret scan of each of the five trees,
clean (919 files in the first, 920 in the two next, 924 in the two last,
7 binary files skipped); the CTO's own search of the 12,077 added lines
and the 229 message lines, with nothing found but lines looked at one by
one: values of 64 hexadecimal digits that are one byte repeated (the
stand-in hashes of the Bridge record), two SHA-256 values of a record's
children and one of a fixture, and addresses under example domains and
public block explorers; the search for the private matter of H-04,
nothing; no commit from before the history of 2026-12-26 was rebuilt
reachable from main. CI on 150b541: "completed, success", read at 08:54
UTC through .local/helpers/ci-check.sh.

The run waited for its turn behind a builder's two whole runs, which ran
one step at a time (from 07:41 to 08:27 UTC together) and one straight
after the other. The builders are now told to run a whole run with four
jobs and never two in a row.

### p36-s22 (2026-12-29): access for a screen reader and a keyboard (stage 3, slice 36-22; commit e4dda91)

Built by the builder of slice 36-23. Its patch (patch id
065d92670c988f12a81f29aec91910cb264c3cf2; 20 files, 801 lines added and
276 removed), made against the tree of slice 36-17, applies unchanged on
the records commit 150b541. It is committed with ONE CORRECTION OF THE
CTO'S in app/scripts/check-ui-pieces.mjs (below), as patch id
ad0f22a2531aee19f3dd6a07c538e35461e93b31 (20 files, 807 lines added and
276 removed). Six findings of the access review; ACC-2 and ACC-3 were
left out of the slice beforehand, both being on the screens that show
the recovery phrase, which phase 38 rebuilds.

WHAT CHANGES. No sentence and no colour changes.

- ACC-1, THE CONSENT ROWS (app/src/ui/ConsentSwitchRow.tsx; the rows
  such as "Send anyway (I understand it will probably fail)" in Send,
  Swap, Approvals, Cold sign and the approval sheet of a connected app).
  The row is now one element for a screen reader: the role switch, its
  state, the visible sentence as its name and the activate action, whose
  handler calls the row's handler with the opposite of the state. The
  switch inside is hidden from a screen reader and answers a touch as
  before. No consent state and no gate behind a row changes:
  check-ui-pieces holds every one of them by its text (the states that
  start off, the conditions that keep a button disabled). The
  accessibilityLabel prop stays in the component's type and is no longer
  spoken; the screens still pass it.
- ACC-7: the PIN pad's progress line (app/src/components/LockGate.tsx)
  is a polite live region.
- ACC-10: the gear in app/App.tsx has a touch target of at least 48 by
  48 dp, its glyph centred, its hitSlop kept. The gear's box grows.
- ACC-13: a new token of the palette, onDangerSurface, for text on the
  danger surface, with the value of danger in both palettes (light
  #c62828, dark #ef5350), used by the main-network badge
  (app/src/ui/NetworkBadge.tsx). No colour changes by it.
- ACC-15: the warning row of the balance preview
  (app/src/components/BalanceChangePreview.tsx) is spoken as "Warning:"
  and its line, through the function RiskWarnings already uses, so the
  mask of Hide amounts still applies; the glyph is shown and not spoken.
- ACC-18: the keyboard's return key moves to the next field in Send
  (recipient to amount; a single NFT, which has no amount, keeps
  "done"), in Contacts and in the two forms of Sessions (a subscription,
  a grant). app/src/ui/TextField.tsx passes a ref on to its input.

Checks: check-ui-pieces 112 checks become 140, check-sheet-a11y 103
become 105, check-devmode 488 become 494, check-duress 231 become 234,
check-simulation 106 become 107. Three records are rewritten
(ui-pieces-before.json, ui-fields-before.json,
ui-containers-before.json) and one line of fixtures/blind-spots.json
follows the handler's new place.

THE CTO'S CORRECTION. As handed back, the line of check-ui-pieces that
holds what a screen reader's activation does sent another action
('longpress') and then 'activate' to the row and looked only at the
calls of both together. A ROW THAT ANSWERED THE OTHER ACTION AND NOT
ACTIVATE SHOWED THE SAME ONE CALL WITH THE RIGHT VALUE AND PASSED; the
CTO's mutant of exactly that survived (the suite failed only by lines
saying that its own mutants could not be built, which do not count).
That row is the case in which a screen-reader user cannot turn a consent
switch on. The check now counts the calls after the other action by
itself and holds that row as a mutant of its own (139 checks become
140). The correction is kept as the script fix-s22-activate.mjs beside
the patch.

What the CTO verified:

- The diff of the app's code and of check-sheet-a11y read whole. The
  rule of check-sheet-a11y that every switch has a spoken name was
  adapted to a switch hidden in a row that carries the name, the role
  and the state, with mutants; read and found sound.
- EVERY CHANGED LEAF OF THE THREE RECORDS classified by a script of the
  CTO's and explained by an item: 209 in ui-pieces (92 of the
  main-network badge, 117 of the consent rows), 194 in ui-fields (return
  keys, refs and their handlers in fourteen places of three screens, and
  the hashes that follow), 5 in ui-containers (children's hashes).
  Nothing outside the items.
- THAT ACTIVATE IS WHAT A SCREEN READER'S DOUBLE TAP SENDS, read in the
  installed React Native: on Android the action named "activate" is the
  accessibility click (ReactAccessibilityDelegate.kt), on iOS
  accessibilityActivate performs it (RCTView.m). Read, not heard: see
  below.
- The contrast of the badge's text computed by the CTO: 4.92 to 1 in the
  light palette, 4.32 to 1 in the dark one, which is below 4.5 to 1 as
  it was before the slice.
- THE CTO'S OWN 20 MUTANTS in the app's code: 19 failed a named line as
  handed back (the row's state spoken as its opposite, activation
  keeping the state, no action offered, a fixed English name, the switch
  no longer answering a touch, drawn in the opposite state, hidden on
  one platform only, the consent of Send starting on, the progress line
  assertive, the gear 44 high or its glyph not centred, the badge back
  on the danger colour, another light value, the warning spoken without
  its word, the return keys of Send exchanged, the amount's ref dropped,
  two wrong next fields in Sessions, a next that focuses nothing in
  Contacts); the twentieth, the row answering another action, fails four
  named lines since the correction.
- The builder's own 32 mutants are all recorded as caught. Its whole run
  after the change had one failure (check-key-import, by the handler's
  new place), repaired by the blind-spot line and shown by that suite
  alone; its whole run before lost four steps to time limits under load.
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner, alone, on the tree committed:
  ALL GREEN (engine 1,833; app 20,138 across 107 suites; repo 3,693
  across 21; 142 steps passed, 2 skipped; 621.4 s). The tree on main
  equals the one the runner ran on.

NOT ESTABLISHED: NOTHING WAS HEARD ON A DEVICE. What TalkBack and
VoiceOver say and do on a consent row is known only from React Native's
source. If a screen reader's activation did not reach the row on a
device, its user could not turn a consent switch on, so the action
behind it would stay refused (not allowed by mistake). A look with
TalkBack on the emulator is owed before the phase closes (C-106).

LEFT OPEN (C-127):

1. ACC-17, the label of the hide-amounts control, needs a visible change
   on Home and goes to phase 38 with Home (H-27).
2. The dark value of the badge's text (4.32 to 1) and a word rule for a
   screen's name written without quotation marks, which finds two
   Spanish sentences today: follow-up slice 36-22b, asked of the
   builder.
3. ACC-18 is not made on Settings' form for a user-added network (it
   needs an allowance in check-settings-split).
4. The row-wide press of ACC-1 (a touch anywhere on the row) is not
   made; a touch still has to land on the switch.
5. Screens still pass an accessibilityLabel to the consent rows that is
   no longer spoken; two records hold "uses" counts that are stale.
6. The pins of check-ui-pieces name ColdSignScreen.tsx by text and must
   follow the gate when slice 36-12 moves it (written into that slice's
   brief).

### p36-s11b (2026-12-29): Bridge's checks reach what they missed (stage 3, slice 36-11b; commit 58bcf5b)

Built by the builder of slice 36-11, at the CTO's request after that
slice's review (C-124). CHECKS ONLY: nothing under app/src or packages
changes. The patch (patch id 95b1e5ba17c4562525b36746e98c2f734e92a268; 4
files, 664 lines added and 16 removed), made against the commit of slice
36-11, applies unchanged on the commit of slice 36-22.

WHY. Slice 36-11 was committed with three of the CTO's 46 mutants
surviving, because no scenario of the record reached them: a receipt
applied to whatever result is shown, the branch of the error's wording
that knows the readiness gate's refusal by name, and the session's
endpoint handed by the screen. Two further mutants ended check-bridge
with an uncaught error and no closing line.

WHAT IS ADDED.

- THE TRACER (app/scripts/bridge-trace.mjs): a world can throw the
  readiness gate's refusal (an Error named FeatureNotAllowedError, as
  config/readiness.ts names it) and can hold a smart account's receipts
  back until a step releases them; a receipt still held when its run
  ends is never answered.
- EIGHT SCENARIOS: two operations from the smart account, the first
  one's receipt arriving while the second one's result is shown; the
  refusal on Get quotes (regular account, smart account), at the review
  (both) and at the mint's preparation; the endpoint moving after the
  smart account's session was made, with the smart account paying and
  with it receiving USDC.
- THE RECORD (app/scripts/fixtures/bridge-trace-before.json) grows from
  134 to 142 scenarios, the eight taken on the tree before the flow was
  separated (9f4dc40). The 134 earlier ones are unchanged, scenario by
  scenario and in order: 544 lines added, none removed.
- check-bridge-flow (409 checks become 427) plants the receipt mutant,
  the refusal mutant once for each of its five scenarios, and three more
  of its own: the session not made again when the endpoint moves (smart
  account paying; smart account receiving) and the session handed
  without its endpoint.
- check-bridge (474 checks, as before) no longer ends early: a scenario
  that stops before its end on the tree as it is becomes a named failing
  line, and the helpers that read a run are guarded, so the suite ends
  with its count under every mutant.

THE THIRD SURVIVOR IS AN EQUIVALENT MUTANT. `bundleUrl: aa.url` replaced
by `bundleUrl: url` cannot be told apart by any scenario: the screen's
hook builds the session from the screen's endpoint in the same render,
lists that endpoint among its memo's inputs and hands back the same
value with the session, or null with no session; the flow reads the
session's endpoint only after it has refused a missing session. Read by
the CTO in BridgeScreen.tsx (useBridgeAaBundle) and bridge-flow.ts, and
agreed. The suite states it by a line that passes while five scenarios
show no difference under that mutant, so that the line turns red the day
one can.

What the CTO verified:

- THE RECORD IS THE ONE FROM BEFORE: taken by the CTO on a fresh tree at
  9f4dc40 with only the patch's tracer and suite added, 142 scenarios,
  byte-identical to the fixture.
- The diff of the three scripts read whole.
- THE CTO'S OWN EIGHT MUTANTS in the app's code, under the corrected
  rule (a failing line begins with FAIL and is not about a mutant of the
  suite that could not be built): seven fail a line of the record (the
  two that ended check-bridge early, the receipt applied to whatever is
  shown or only to another operation's result, the refusal's name
  dropped or changed, the session not made again when the endpoint
  moves); the eighth is the equivalent one, under which only the suite's
  line about its own mutant fails.
- The builder's whole runs, before and after, one step at a time, both
  all green (app 20,041 and 20,059 across 105 suites on its base).
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner on the tree committed, started
  while no other whole run was going: ALL GREEN (engine 1,833; app
  20,156 across 107 suites; repo 3,693 across 21; 142 steps passed, 2
  skipped; 525.5 s). The tree on main equals the one the runner ran on.

NOT ESTABLISHED: the CTO's 46 mutants of slice 36-11 and the builder's
70 were not run again on this tree. That none is caught less than before
is reasoned (lines were only added; no assertion was removed or
loosened), not measured.

C-124's three survivors are closed by this: two are caught, one is
equivalent.

### p36-s22b (2026-12-29): the dark badge text and names without quotation marks (stage 3, the follow-up of slice 36-22; commit 5469ae8)

Built by the builder of slice 36-22, at the CTO's request after that
slice's review. The patch (patch id
ad38f29d1deb05839d726b2def7aa149d4cdad48; 5 files, 101 lines added and
21 removed), made against the tree of slice 36-22, applies unchanged on
the commit of slice 36-11b.

PART 1, ACC-13: ONE COLOUR CHANGES. The text of the main-network badge
in the dark palette (the token onDangerSurface of
app/src/theme-palette.ts) becomes #f26d6a where it was #ef5350, the
value of danger: 5.14 to 1 on the dark danger surface #3a1f1f where it
was 4.32 to 1, below the 4.5 to 1 that small text needs. The light value
stays the value of danger (#c62828; 4.92 to 1). The token is used by
app/src/ui/NetworkBadge.tsx only. check-devmode (494 checks become 499)
holds the light value equal to danger and the dark pair by its contrast,
asks the same rules of altered copies of the palettes, and lists the
dark pair beside the light one in its contrast table. No record holds a
colour's value, so none changes for this part.

PART 2: THE MULTISIG SCREEN'S NAME IN SPANISH. Two sentences
(settings.multisig.listHint, accounts.multisig.listHint) said "la
pantalla Multisig". The screen's Spanish title is "Cuentas de firma
múltiple": App.tsx gives the screen the title of the entry
readiness.multisig.title. Both sentences now quote it in «», as rule 1
of check-word-rules asks of the other sentences that name a screen, and
that rule lists them (15 Spanish entries). The record
app/scripts/fixtures/wallet-words-before.json follows in five fields.
THE RECORD WAS EDITED BY A SCRIPT THAT REPLACES THE NAMED WORDS, not by
the suite's own recording, which refuses to change a row it holds; the
same was done and accepted for the Spanish rewording of slice 36-23. The
CTO's script shows that each of the five changed lines equals the old
line once the new words are put back.

PART 3: A RULE FOR A NAME WRITTEN WITHOUT QUOTATION MARKS.
check-word-rules (29 checks become 37) gains rule 5: after one of
thirteen Spanish nouns for a control or a screen (botón, pestaña,
pantalla and ten more), a capitalised phrase may not be, or begin with,
the English text of an entry that Spanish translates differently. It
needs no list of names and no list of exceptions; it reads 46 such
places today and refuses none, and it requires more than 20 places read,
so that an expression matching nothing fails. Two controls (a name
Spanish keeps in English; a word that is no entry) and five mutants in
copies of the tables. IT HOLDS THE ONE MUTANT OF THE CTO'S THAT SURVIVED
SLICE 36-23 (C-125): the browser bar's button named "Connection" in a
Spanish sentence, in both entries that name it.

WHAT A USER SEES: in the dark theme the main-network badge's text is a
lighter red; in Spanish two sentences name the Multisig screen by its
title.

What the CTO verified:

- The diff read whole.
- The contrast figures: computed by the CTO before the slice was asked
  (4.32, 5.14 and 4.92 to 1), and the same in the builder's two
  computations (its own formula; the app's contrastRatio).
- THE CTO'S OWN EIGHT MUTANTS in the palette and the Spanish table:
  seven fail a named line (the dark value darker than danger; the light
  value one step off danger; a screen named in English after "pantalla"
  for Portfolio, Activity and Send; the Multisig screen in straight
  quotation marks; the Multisig screen by its English title without
  quotation marks). ONE SURVIVES: "la pantalla Home" is not refused,
  because no entry of the table is the word "Home". It is a limit the
  builder named.
- The builder's whole run after, on exactly the tree of its patch on
  slice 36-22, all green (app 20,151 across 107 suites).
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner on the tree committed, started
  while no other whole run was going: ALL GREEN (engine 1,833; app
  20,169 across 107 suites; repo 3,693 across 21; 142 steps passed, 2
  skipped; 631.8 s). The tree on main equals the one the runner ran on.

THE LIMITS OF RULE 5, none closed: it knows only the English of table
entries of at most 40 characters without a placeholder; it does not see
a name after a noun outside its list, a name in lower case, or a name
that does not begin the phrase after the noun.

LEFT (C-127): accounts.multisig.listHint now says the screen's name
twice, once quoted and once in the path in brackets; the two English
sentences still say "the Multisig screen" of a screen titled
"Multi-signature accounts". Both are for the words slice after 36-14.
NOT ESTABLISHED: nothing was looked at on a device; the colour is judged
by its computed contrast, not by eye.

### p36-emu3 (2026-12-29): the emulator pass on a throwaway wallet (03:32 to 08:36 UTC)

One agent drove the emulator; the CTO funded the wallet and checked the
device and the coins afterwards. The pass used a NEW THROWAWAY WALLET IN
THE DEVELOPMENT BUILD, served by a second Metro on port 8082 from a
worktree at b9814fc. The real wallet in Expo Go was not used: it was
found locked and left locked, and its Metro on port 8081 was not
touched. The pass looked at what may not be done on the real wallet, or
cannot be seen there: the first run and the backup, the app lock with a
PIN and with a passphrase, the duress PIN, the wipe, and the words of
Settings and of the device prompts in both languages. Evidence:
.local/p36/emu3 (mode 0700; 301 masked text dumps, 180 masked
screenshots, the step log with the focused package before every press).
No code or document was changed by the agent, no suite was run, nothing
was built or installed.

THE RECOVERY PHRASE. The agent reports that no word of the throwaway
wallet's phrase reached its output, its log or a kept file. The phrase
was held in a mode-0700 folder of the session's scratchpad twice: for
the backup quiz (deleted at 03:39:13 UTC) and, after one reveal the CTO
allowed, for the backup checks of the PIN and the passphrase (deleted at
07:58:41 UTC). The words were typed only through the ADBKeyboard input
method, as the rules ask. The CTO's own search of the kept text files
finds no run of 32 or more hexadecimal digits but five public addresses.
The wallet was wiped at 08:26:31 UTC.

THE COINS (docs/DEVICE_STATE.md is brought up to date). The throwaway
account 0xBc79b8a898a066354768a3c0E41b04b76a6719eC received 0.004 test
ETH from the dev EOA in block 12434156 and sent 0.003999964555654 test
ETH back with Max (one transaction, its nonce 0). Read by the CTO on two
public nodes at block 12435549: the dev EOA holds 31106331270150305 wei,
which is its balance before plus exactly the amount sent back, and its
nonce is 69; the throwaway account holds 16093749000 wei, dust below one
transfer's fee, not recovered, and its nonce is 1. No other transaction
was sent; every other prompt was cancelled. It had no smart account (no
bundler address was given to it).

THE DEVICE AFTERWARDS, checked by the CTO: the emulator and its Metro on
8081 as before; nothing on 8082 and no second reverse; the keyguard not
showing; Expo Go in front; the default input method LatinIME again;
accessibility off; the marker of a busy emulator gone; the agent's three
lists of Android settings at the start and at the end identical. The
development build holds no wallet and shows its first-run screen; its
settings that a wipe keeps are as they were (language System, Ethereum
Sepolia, the built-in WalletConnect project id, screen protection off).
The worktree of the second Metro is removed.

WHAT WAS SEEN, in English and in Spanish unless said:

- THE APP PIN (slice 36-5): turning it on asks for the device prompt,
  two words of the recovery phrase from the written backup, a 6-digit
  PIN and its repeat; a trivial PIN and two different PINs are refused
  with their sentences; the window is protected from screenshots while a
  PIN is on. After a restart the lock screen, a wrong PIN's sentence,
  the count of digits spoken, and the right PIN opening Home.
- THE DURESS PIN: set up after the same backup check and the current
  PIN; the app PIN and a trivial PIN refused as a duress PIN. A restart
  and the duress PIN opened the second wallet (another address, 0 test
  ETH) after 20 to 35 seconds; a restart and the real PIN brought the
  real one back with its 0.004 test ETH.
- THE PASSPHRASE in place of the PIN, with a duress passphrase: a short
  one, two different ones and a near copy of the app's refused; the lock
  screen with it; a wrong one refused, the right one opening Home.
- THE LOCK REMOVED (in Spanish): the confirmation says that the duress
  PIN and the second wallet go with it; a wrong current PIN refused.
- Settings swept in English (199 sentences exactly as the table has
  them, 49 by a template) and the lock's sections in Spanish, every
  sentence as the Spanish table has it; no English sentence among the
  Spanish ones in the lock's flows.
- The device prompts' titles in both languages for a send, a reveal of
  the phrase, a records backup, staking and the wipe; a cancelled
  prompt's alert in both.
- THE WIPE: two confirmations, the device prompt, then the first-run
  screen at once.
- Handle's refusal without USDC in both languages; Lend's forms on
  Arbitrum Sepolia; the Solana send form.

FOUND, NOTHING REPAIRED (C-128):

1. In the Spanish app the confirm button of WalletConnect's "use the
   built-in project id" dialog is English ("USE THE BUILT-IN ID"); the
   screen asks for the English text by name.
2. A records backup with no records answers in English in the Spanish
   app ("There are no records on this phone to back up yet, so no file
   was made."): the sentence has no entry in the table.
3. Lend's refusals are English in the Spanish app (an amount above the
   balance; nothing to withdraw).
4. A send's refusal for too little balance is English in the Spanish
   app, for SOL and for ETH, with a detail in lamports or wei as the
   engine words it ("1 lamports").
5. WHEN THE KIND OF LOCK IS SWITCHED, A WRONG CURRENT PASSPHRASE IS
   ACCEPTED AT ITS STEP and refused only after the new PIN, its repeat
   and the duress PIN have been typed; nothing is changed by the refused
   attempt. Confirmed by the CTO in
   app/src/screens/settings/AppPinSection.tsx: where a new secret
   follows, the current one is held and checked only when the flow
   finishes. The change of the PIN and the adding or changing of a
   duress PIN are written the same way (read, not seen); the removal of
   the lock checks at once. An annoyance, not a way past the lock;
   whether the check may move to its own step is put to the Chairperson
   as Q-66, the lock being what guards the keys.
6. The duress PIN's unlock took 20 to 35 seconds on the emulator before
   the second wallet's Home showed; why was not looked into.
7. Known before: staking's review lines in English in the Spanish app
   (C-112); the system's own words of a device prompt follow the
   device's language; an alert without buttons shows React Native's
   "OK".

NOT REACHED: the smart-account steps and a connected app (no bundler
address on the throwaway wallet; C-106 keeps them owed); the prompts of
turning the phrase's protection off (Settings has no such switch);
Handle's quote, review and prompt (no test USDC on the account); the
notice of an imported account (no key may be typed); a duress
passphrase's unlock; Activity showing the send (it lists none without an
indexer on that wallet).

The agent's own mistakes, none with an effect on the real wallet: a
system Back on the development build's Home once brought Expo Go to the
front (it was not touched); a chained command once went on to 18 taps on
the PIN pad after its first step had stopped, and they landed on text
with no effect; the fake WalletConnect id was first saved with the wrong
length; the session's id was once written into two of its tools as a
mask string and was replaced.

### p36-s15 (2026-12-29): the wallet provider split into hooks (stage 3, slice 36-15; commit 12c1797)

Built by the builder of slices 36-16 to 36-19. MEANT TO LEAVE BEHAVIOUR
AS IT IS. The builder's patch (patch id
98cca90b5db4e0db825a97d22aeba17e30d8a33d; 33 files, 3,603 lines added
and 1,557 removed), made against the commit of slice 36-17, applies
unchanged on the commit of slice 36-22b. The commit holds it with three
additions of the CTO, named below.

WHAT MOVED. app/src/wallet/WalletContext.tsx (1,986 lines) keeps the
context, its state and the value it gives (661 lines). What it did is
now in app/src/wallet/wallet-provider/, in the same order and called in
the same place: rows.ts (the rows of an account, the public cache, the
lists read at launch), signing.ts (the commit of the account list, the
reveal of an imported key, signWith), useWalletListeners.ts,
useLaunchLoader.ts, useLockActions.ts (the app PIN and the duress PIN),
useWalletCreation.ts, useAccountActions.ts and useWipe.ts. No call into
the key vault changes: the same functions, the same prompts, the same
order; app/src/wallet/storage.ts is not touched (H-24). The dependency
arrays grow by the state setters and refs a hook now receives as
parameters (the builder lists 21 arrays that gained names and none that
lost one); each keeps one identity for the provider's life.

HOW SAMENESS IS SHOWN.

- A RECORD OF THE PROVIDER. app/scripts/wallet-provider-trace.mjs runs
  the provider under Node with a stand-in React (hooks by call position,
  a set during a render, batched renders, layout and passive effects
  with their cleanups) and stand-ins that record every call: 61
  scenarios (cold starts in each state of storage, the account actions,
  imported keys and watch-only accounts, a multisig and its refresh,
  creating and importing, an import over an interrupted wipe, the app
  PIN and the duress PIN with the lock's actions, a PIN record that
  cannot be read, both wipes and each of their failures), 5,654 lines.
  The account store is the real module on a store in memory; the key
  vault, the PIN record and the wipe's resets are stand-ins. The record
  of the tree before the split is kept as digests in
  app/scripts/fixtures/wallet-provider-record.json, and the new suite
  check-wallet-provider (72 checks) holds the split provider to it,
  scenario by scenario, with six mutants and a control.
- THE PINS OF 16 SUITES AND ONE HELPER that read WalletContext.tsx as
  text now read all of the provider's files (wallet-provider-source.mjs
  lists them and refuses a file under the folder that is not listed) or
  name the hook file a statement moved to. check-wipe-check (61 checks
  become 63) also holds that only the provider calls the wipe's hook,
  once; check-storage (302 become 304) that no hook file binds the
  secure store a second time and that the status is set only at launch,
  on activation and by the wipe, file by file.
- THE REACH HELPER (app/scripts/source-query.mjs) now sees through a
  hook called with arguments that makes the object it returns, and
  through a destructured first parameter of a function that is only ever
  called directly with an object literal, so that the checks that follow
  calls go from the provider into a hook and back out to what the
  provider handed it. It gives up, as before, where it cannot see every
  call (the hook handed on as a value, its file imported as a namespace,
  a call that passes something unseen). check-source-query grows from
  369 to 385 checks, with eight mutants of the new rules. No list of
  blind spots changed.

THE CTO'S THREE ADDITIONS, in the commit:

1. The builder's two lines for the Bridge suites, which it could not
   edit while slice 36-11b was changing them: check-bridge reads the
   provider's files, and check-bridge-flow's list of the files the flow
   may not reach names them all. Without the first, check-bridge fails
   one line (the builder's whole run after shows exactly that failure
   and no other).
2. THE SAME LIST ELSEWHERE, WHICH THE SPLIT HAD NARROWED.
   check-handle-flow, check-lend-flow, check-staking-flow and
   check-swap-flow forbid a flow to reach any function of a list of
   files, and check-recurring holds a list of key files; each named
   WalletContext.tsx alone, which after the split is one of the
   provider's nine files. Each now takes the provider's files. Shown
   apart by the CTO: a call from handle-flow.ts into a function of
   rows.ts is caught with the new list and was not with the old (all
   four forms of the suite's moved-call mutant). No count changes.
3. A NAME. The lock's hook was handed back as useAppLock in
   useAppLock.ts. The app already has a hook of that name
   (app/src/components/LockGate.tsx: whether the app is locked), used by
   the in-app browser and the WalletConnect provider, which slice 36-14
   is to move. The new one is renamed useLockActions (file, export, the
   provider's call, the files' list, check-wipe-check's constant). The
   record is unchanged by the rename.

What the CTO verified:

- THE RECORD IS THE ONE FROM BEFORE: taken by the CTO on a fresh tree at
  the commit of slice 36-22, with only the tracer and the files' list
  added, it is byte-identical to the builder's record of its base (5,654
  lines, 61 scenarios, none failing to run) and equals the fixture's
  digest in every scenario and as a whole.
- THE CODE MOVED: a comparison of the old file's non-blank lines with
  the new files' finds every old line again but 106, all of them import
  lines distributed over the new files, declarations that gained
  "export" and dependency arrays that gained names; in order, every new
  line of useWipe.ts is a header, an import, the hook's wrapper, a
  dependency array or the return. The hook files and the provider's new
  lines were read.
- The converted pins read one by one.
- THE REACH HELPER CHANGES NOTHING ON THE OLD TREE: the 13 suites that
  follow calls give the same output, byte for byte, on the tree before
  the split with the old helper and with the new one.
- THE CTO'S OWN 27 MUTANTS, run against every scenario of the record on
  the tree committed: 26 change the record of a named scenario by what
  the provider does (five of the wipe, among them the imported keys no
  longer removed first, the opened phrase kept, the list reset before
  the phrase is deleted; four of signing, among them signWith no longer
  refusing an account that cannot sign and the imported signer not held
  to the prepared address; five of the lock, among them the opened
  phrase kept when a PIN opens the other wallet and the PIN turned off
  under the duress PIN; three of launch, among them a wallet read
  although a PIN is set and an unreadable PIN record taken for none;
  three of creation; three of the account actions; three of what the
  provider hands its hooks). Counted apart from the text of an effect,
  which the record also holds, so that a mutant inside the launch effect
  counts only by what happens. A comment added changes nothing.
- check-wallet-provider run by the CTO on the tree committed: 72 passed,
  none failed, with its closing line. (The builder's kept output of that
  suite is from an earlier state of its work and shows a mutant without
  its anchor; the patch does not have that.)
- The staged secret scan clean; the search for the private matter of
  H-04 nothing; the whole offline runner on the tree committed, started
  while no other whole run was going: ALL GREEN (engine 1,833; app
  20,261 across 108 suites; repo 3,693 across 21; 143 steps passed, 2
  skipped; 614.9 s). The tree on main equals the one the runner ran on.

ONE MUTANT SURVIVES, a gap of the record and not of the split: with the
public account cache's write allowed to throw (rows.ts, cachePublic), no
scenario changes, because none makes that write fail. The line moved
unchanged.

WHAT THE BUILDER FOUND AND DID NOT CHANGE (C-129): two calls in
unlockWithPin are started without a catch, so a failure of either is an
unhandled rejection; forgetInsightSnapshots is called without a catch in
the wipe; the wipe's own failures throw to its caller, by design; a
small fault in network-removal-trace.mjs.

NOT ESTABLISHED: React's own scheduling is the stand-in's; nothing was
seen on a device (a cold start and an account switch on the real wallet
are owed, C-106); the hook files import two types from
WalletContext.tsx, which imports the hooks, a cycle of type imports
only, which the app's type check and its bundle accept.

### p36-uxd-R (2026-12-29): the reviewers' answers for Settings and for the one confirm layout

Two reviewers of the user experience, hired by the CTO under H-32 for
the questions the amended plan marks "R" (the brief:
.local/p36/BRIEF-uxd-R.md). Both read the code at the commit of slice
36-22 and changed nothing; neither ran a test, a build or the emulator.
Their reports are kept outside the repository:
.local/p36/uxd/R-settings.md (882 lines) and .local/p36/uxd/R-confirm.md
(1,041 lines, with three scripts that read files and compute its
tables). Each marks apart what it read in the code and what it judges.

REVIEW S (slices 36-27 to 36-29), adopted by the CTO as written:

- SETTINGS OPENS ON ELEVEN ROWS, each opening a screen of its own that
  draws today's sections unchanged and in today's order within it:
  Accounts and backup; Privacy & security; Networks; Smart account;
  Connections; Tokens and contacts; Prices and swaps; Language; Mainnet
  readiness; Developer; Danger zone. All 29 sections land on exactly
  one. Only the Developer section is split: its network controls head
  Networks, the rest is the Developer screen. The mandate's place is
  kept in Smart account, below Sessions; nothing is drawn.
- ONE NAME FOR SESSIONS: "Sessions". "Session key" stays where the key
  itself is meant.
- ONE RULE FOR A PATH ("Settings → row → heading"), applied to the 65
  entries of the table that hold one, and the eight links into Settings
  open the screen they need.
- THE WIPE AND THE REVEAL OF THE PHRASE KEEP EVERY STEP: each dialog,
  each device check and the block on screen capture are listed in the
  report to hold the move against. No rename beyond the two the approved
  decision names.
- THE SIDE MARGIN: 16 on the sides of every screen; the top and bottom
  of the forms and of Settings stay 24.
- TEST MODE'S WORDS in both languages, with the entries they replace.

The CTO's decisions on Review S: (1) the English sentences outside the
tables that hold a path are not part of 36-27, because other slices are
working on their files; they become 36-27b (C-130). (2) Before the
reveal and the wipe are moved, the builder establishes from the
navigator's source whether a screen showing the phrase can stay mounted
through or after a wipe, and stops if it can; today one screen holds
both and the wipe hides the phrase first. (3) Both lists of the routes a
watch-only and a multi-signature account may open take every new route,
held by a check. (4) THE FIRST-LAUNCH QUESTION OF TEST MODE IS PUT ONLY
TO A WALLET WHOSE STORED CHOICES ARE MIXED; a wallet with every chain on
a main network starts with test mode off and one with every chain on a
test network with it on, and no chain moves. That is the reviewer's
reading and the CTO's: the question the Chairperson answered (Q-49,
point 1) was about the mixed wallet, and the answer's reason is that no
update moves a wallet to another network by itself.

REVIEW C (slices 36-31 to 36-35 and 36-42):

- TONES. Of 255 warning boxes in 56 files, 40 become danger by four
  written rules (the action failed after the last press; a key or
  control leaves the person; a main network not cleared for real funds;
  a deception found), 204 stay warnings, and 11 are proposed for the
  plain tone. Nothing that names a risk to funds, keys or privacy leaves
  the warning tone.
- THE ORDER of a confirm: the network badge, one summary sentence, the
  rows a person checks, the fee and total, every warning and answer, a
  closed "Details", the buttons. Every line of every confirm has a
  place, with file and line. The Bridge's trust card stays above the
  fold, its "Who controls" line naming a risk to funds (H-28).
- THE RESULT: one piece with five states in today's words; a failure
  stays in place and begins "Not sent."; an outcome that is not known
  never says so.
- THE AMOUNT RULE: the amount that leaves is never shortened; a fee or
  total of more than six significant digits is rounded up at the sixth
  and written with "≤", the exact figure one tap away on the same row;
  28 worked examples.

The CTO's decisions on Review C: (1) of the eleven boxes proposed for
the plain tone, nine move; the two that say payments and swaps are sent
only while the wallet is open (dca.whileOpen,
sessions.recurring.whileOpen) stay warnings, being a limit a person has
to plan around. (2) The Multisig line whose fold the reviewer asks about
is put to the Chairperson (Q-68) and stays above the fold until
answered. (3) THE REVIEWER FOUND A DEFECT, which the CTO read in the
code and has not reproduced by a run: a swap from the regular account
can be sent a second time after an outcome that is not known, once its
quote is older than 60 seconds. It is put to the Chairperson as a repair
(Q-67), to be made before the layout reaches Swap.

What the reviews leave is C-130.

### p36-s27A (2026-12-29): the revealed phrase and the wipe, settled before slice 36-27 is built

The brief of slice 36-27 (Settings as an index of sub-screens) asked its
builder to establish two things before building, and to stop if the
first could happen.

A. CAN A SCREEN THAT SHOWS THE REVEALED PHRASE STAY MOUNTED THROUGH A
WIPE? Yes, by one rare chain, and it can today. The builder read the
installed library (@react-navigation/routers 7.6.4, core 7.22.1,
native-stack 7.19.2) and the CTO read the same lines of
src/StackRouter.tsx: `navigate` without `pop` goes back to an existing
screen only when it is the current one or a `getId` matches, and
otherwise pushes a new one above everything already open; when the list
of screens changes, every screen no longer registered is removed.
App.tsx registers the wallet's screens only while a wallet exists, so a
completed wipe unmounts all of them, and a phrase held in a screen's
state goes with it. In the ordinary path the phrase is gone earlier: the
Danger zone is opened from the index, and going back to the index
unmounts the sub-screen that showed the phrase. The chain that keeps it,
as the builder read it in the app's code (the CTO read its last step
only), is a link to the Inbox opened above the phrase, a takeover entry,
a completed on-chain recovery and "Done", which pushes a second Home
(C-131); a wipe begun from there runs with the phrase held in memory
under it, covered, and a wipe that fails leaves it held. Today the same
chain leaves the first Settings screen with its phrase under the second,
whose own wipe step hides only its own.

THE CTO'S DECISION: the slice is built as the review has it, which
leaves this as it is today, and holds by checks what can be held: only
the index's code opens the Danger zone's route; nothing in "Accounts and
backup" opens it; the phrase's state is declared once, in "Accounts and
backup", with the effect that blocks screen capture; every Settings
route is registered in the wallet's branch of the navigator; none has a
`getId`. Hiding the phrase whenever its screen loses focus would close
the chain by construction, and is the builder's recommendation and the
CTO's; it changes what a person sees in a flow that shows a key, so it
is put to the Chairperson first (Q-69) and is not built.

B. THE WIPE CHECK (check-wipe-check.mjs). Its rule that the wipe is
taken once follows the move, and is tightened: the one taker is the
Danger zone sub-screen's own function, with a mutant in which the index
takes it. Its rule on the wipe step cannot stay as it is: today the step
is "hide the revealed phrase, then wipe", both in one screen; after the
move the phrase's state is in another sub-screen that cannot be open
above or beside the Danger zone except by the chain of A. The step
becomes the wipe alone, and the two mutants that dropped or moved the
hiding line are replaced by two on what now keeps the phrase away from
the wipe (the phrase's state declared in the Danger zone as well;
"Accounts and backup" opening the Danger zone); the two on a step that
does something else and on a wipe not awaited are kept.

What is left: Q-69 and C-131.

### The thirteenth push of phase 36 (2026-12-29)

Under the same answer (H-05), the CTO pushed `150b541..b67b240` at 10:03
UTC on 2026-12-29: five commits, e4dda91 (slice 36-22), 58bcf5b (slice
36-11b), 5469ae8 (slice 36-22b), 12c1797 (slice 36-15) and b67b240 (the
records of the twelfth push, of the four slices, of the emulator pass
p36-emu3 and of the reviewers' answers). The checks before the push, all
on b67b240: the whole offline runner in the main checkout, read before
the push, ALL GREEN in one run (engine 1,833; app 20,261 across 108
suites, 2 live-only skipped; repository suites 3,693 across 21; engine
types 0 errors across 5 packages; 143 steps passed, 2 skipped; 653.5 s),
the checkout clean and at b67b240 before and after; the secret scan of
each of the five trees, clean (924 files in the first three, 936 in the
two last, 7 binary files skipped); the CTO's own search of the 5,973
added lines and the 297 message lines, with nothing found but lines
looked at one by one: values of 64 hexadecimal digits that are one byte
repeated (the stand-in hashes of the Bridge record), the 62 SHA-256
digests of the wallet provider's record, five SHA-256 values of a
record's children, and one address of a public block explorer with a
stand-in hash; the search for the private matter of H-04, nothing; no
commit from before the history of 2026-12-26 was rebuilt reachable from
main. CI on b67b240: "completed, success", read at 10:18 UTC through
.local/helpers/ci-check.sh.

The message of slice 36-15's commit was amended once, straight after the
commit, before anything was built on it or any builder was told of it,
to re-wrap one line longer than 72 columns; the tree (88caefeb) is the
one the whole run was made on, and 12c1797 is the only commit of the
slice on main.

A CORRECTION OF TWO COMMIT MESSAGES, which cannot be changed now that
they are pushed: the messages of 58bcf5b (slice 36-11b) and 5469ae8
(slice 36-22b) say of their whole runs "the only whole run at the time".
What is established is less: each run was started while no other whole
run was going; that no builder started one of its own before it ended
was not watched. The entries of the two slices say it that way.

### p36-s12 (2026-12-29): Cold sign's flow apart from its layout (stage 3, slice 36-12; commit ceea825)

Built by the builder of slices 36-8 to 36-11b. MEANT TO LEAVE BEHAVIOUR
AS IT IS. The builder's patch (patch id
2af3ca04c4642d2498bf1596ec4f537880c63807; 16 files), made against the
commit of slice 36-15, applies unchanged on the commit of the records
that followed it and is committed as handed back.

WHAT MOVED. app/src/screens/ColdSignScreen.tsx (1,463 lines) keeps the
layout (793 lines). Its steps that have an effect are functions that
receive their effects and return an outcome, in
app/src/screens/coldSign/cold-sign-flow.ts (765 lines; it imports types
only): the replacement's quote, the regular account's review, Max, the
request shown as a QR code and the broadcast of what was scanned back;
the smart account's review, Max, request and submission, and the wait
for its receipt. The state, the effects in their old order and the
binding of the steps are in coldSign/useColdSignFlow.ts (710 lines);
every alert goes through one presenter that the screen hands in.
ColdSignViews.tsx, wallet/cold-signing.ts and wallet/cold-aa.ts are
untouched. The folder is coldSign and not cold-sign because the helper
that lists a screen's files counts only a folder whose name begins with
a lower-case letter and has no hyphen rule for it; two property names
avoid defining a member named `replace`, which the reach lists of two
suites would otherwise take for every string's `.replace()`.

THE PLAN WAS WRONG ABOUT SIGNING, and the brief with it. The plan's line
for this slice says "the regular path signs nothing on the phone; the
smart-account path and the replacement do". The builder found, and the
CTO read in the old screen, that NO path of Cold sign signs on the
phone: the screen never called the wallet's signer or the device prompt,
and its own comment said so ("This screen never signs"). The smart
account's operation and the replacement are also signed by the off-line
signer and scanned back. The new suite holds it by behaviour over all
146 scenarios: no call of the signer, of the device prompt or of the key
vault, while at least ten broadcasts and five submissions take place;
four mutants that hand a step a signer, ask for the prompt or import the
vault each fail that line.

THE ORDER OF THE GATES, as the builder read it from the old screen and
as the record holds it. The regular Show: for a replacement the spending
limits are evaluated and, when over, asked about, a failure of the check
being shown as "Spending limits could not be checked"; otherwise the
spending gate; then the request is built with a new id. The broadcast:
the endpoint compared with the quoted one (a change returns to the
form); for a replacement the pending registry read again, a transaction
no longer pending refused, the replacement checked again, sent and
recorded for the limits; otherwise the scanned signature sent through
the quoted endpoint; the rehearsal option consumed. The smart account's
Show: the endpoint, the spending gate, the request prepared. Its Submit:
the request's expiry, the endpoint, the submission, the accepted spend
recorded, the wait for the receipt.

HOW SAMENESS IS SHOWN. A new tracer, cold-sign-trace.mjs, runs the
screen under Node in 146 scenarios (every phase, both accounts and the
replacement, every refusal, each scan outcome, a change of account and
of network between the review and the last step, the screen closed
during each of eight held calls and during the first reads and the wait
for a receipt); the record of the tree before is
app/scripts/fixtures/cold-sign-trace-before.json, and the new suite
check-cold-sign-flow (417 checks) holds the tree after to it, runs each
step with recording fakes, and plants 138 mutants of the app's code
beside those of its own rules. The shared helper flow-trace.mjs gains a
step that closes the screen, the screen's route parameters, and a render
that throws recorded as the scenario's end (check-flow-trace 123 to 134;
each of the five other flow suites gains the four rows of the helper's
rules it repeats, their records unchanged). check-cold-aa (146 to 148)
and check-cold-signing (111 to 112) follow their pins into the flow file
and the hook and scan every file of the screen for a forbidden import;
check-inbox reads every file of the screen; check-ui-pieces names the
hook as the place of the consent state with its mutant still planted;
two fields of check-ui-containers' record change, two inline handlers
being named ones now.

THE CTO'S REVIEW. The record taken by the CTO on a fresh tree at the
commit before, with only the tracer and the helper added, is
byte-identical to the fixture (146 scenarios). The broadcast, the two
requests, the submission and the signature handlers were read against
the old handlers, and every line the slice adds to the screen. The
converted pins were read. Of 38 mutants of the CTO's in the flow file,
the hook and the screen (the endpoint, the limits, the replacement's
second check, what is recorded for the limits, the expiry, the receipt,
which signature stands for which request, what the screen hands the
hook), 37 fail a named line of check-cold-sign-flow. The one that
survives drops the clearing of the smart account's bundle on the way
back to the form; nothing reads the bundle before the next review sets
it again, so no behaviour changes with it.

The staged secret scan clean; the search for the private matter of H-04
nothing; the whole offline runner on the tree committed, started while
no other whole run was going: ALL GREEN in one run (10:43:29 to 10:56:22
UTC): engine 1,833 passed; app 20,712 passed across 109 suites, 2
live-only skipped; repo 3,693 passed across 21 suites; engine types 0
errors; 144 steps passed, 2 skipped; 772.0 s. The tree on main equals
the one the run was made on.

WHAT THE BUILDER FOUND AND DID NOT CHANGE (C-132): the broadcast is made
for the account of the moment and nothing compares it with the account
of the review (a wrong signer is refused by the send itself); a spending
check that throws is an unhandled rejection on the regular Show and on
the smart account's Show; a network change while a replacement is open
quotes again; after the screen is closed an accepted spend is still
recorded and a receipt's result still set; the smart account's scan
button names no kind of code; two guards and three branches cannot be
reached from the screen and are held by rows on the steps instead; the
title is now set before the flow's mounted mark and not after it, which
no traced call shows.

NOT ESTABLISHED: nothing was run on a device; the helper's React is a
stand-in.

### p36-s31 (2026-12-29): the pieces of the one confirm layout (decision 5, slice 36-31, its first half; commit 932704f)

Built by a fourth builder beside the screen slices, from the CTO's brief
(.local/p36/BRIEF-36-31.md) and the reviewers' answers for the confirm
layout (C-130). THE PLAN CHANGES HERE: slice 36-31 adds the pieces only,
under app/src/ui, and no screen uses them yet; no box changes its tone.
The tones are applied to the boxes by a later slice of their own
(working name 36-31b), once the screens now being rebuilt have landed,
with a fixture of every box's tone; of the eleven boxes the reviewers
proposed for the info tone, nine move and two stay warnings
(dca.whileOpen and sessions.recurring.whileOpen); the one Multisig line
stays unfolded until Q-68 is answered; what a screen does in place when
a send fails, and Q-67, belong to slice 36-34.

THE PIECES. Notice.tsx: a notice box in three tones, danger, warning and
info; the info tone is never spoken as a warning; the danger tone
carries a warning sign that is hidden from a screen reader.
WarningBox.tsx stays byte for byte as it is (check-sheet-a11y pins its
source); Notice's warning tone is a second implementation of it, and the
slice that applies the tones makes WarningBox a wrapper.
ConfirmSummary.tsx: the summary sentence. ConfirmDetails.tsx: the
"Details" fold, closed when drawn, which takes data only (a row, or a
plain line), so that nothing that warns or asks can be drawn inside it
(H-28). fee-total-figure.ts: a fee or a total shortened to six
significant digits, rounded up only, with bigints alone; it refuses a
figure that is not a bigint, a negative one, and decimals that are not a
whole number of zero or more. FeeTotalRow.tsx: an exact figure drawn as
a detail row draws it; a shortened one as a button marked "≤", spoken
"at most", with the exact figure shown on a press. ResultView.tsx: the
five states a send ends in (sent, sent to the bundler, included,
reverted, not known); when the outcome is not known it offers "Back"
only, takes no children and draws nothing that sends. Four new entries,
English with a Spanish draft (H-02): confirm.details "Details",
confirm.exact "Exact: {amount}", confirm.exact.hint "Shows the exact
figure", confirm.spoken.atMost "at most {amount}".

HOW IT IS HELD. A new suite, check-confirm-pieces (78 checks), draws
every piece under a stand-in React of its own (state, refs, effects,
timers, the focus event) in 210 recorded cases
(app/scripts/fixtures/confirm-pieces-record.json); it holds WarningBox
and Notice's warning tone to a record of WarningBox taken before Notice
existed (app/scripts/fixtures/warning-box-before.json, 72 cases: what is
drawn, what a screen reader is told, the focus events with their delays
and cancellations); the amount rule to a table (the reviewers' 28 worked
examples and the edges) and a seeded property check; the fold to its
types, a rule on the source and the type checker; with 44 planted
mutants, all caught by the builder's count. check-devmode gains the
contrast of the two new tones in both palettes, with three mutants (499
to 508); check-i18n gains a named group for the four entries (505 as
before).

ONE THING CHANGES FOR A USER: "Details" is now an entry of the string
table, so a text that is exactly that word and passes through the table
is shown as "Detalles" in Spanish. No file of the app passes that word
today (the builder's search, repeated by the CTO on the tree before);
whether outside data can reach the table as exactly that word is not
established.

THE CTO'S REVIEW. The builder's patch (patch id
30894d89879cb65abdec7d0ed35d8f6a8812c2a1; 15 files), made against the
commit of the records before slice 36-12, was applied on the commit of
slice 36-12 with a three-way merge that needed no manual change (the
patch committed: .local/p36/slices/p36-s31-cto.patch, patch id
4c4798970fa2b5adea8f7f309708c183d7deca5d). Every piece and the four
entries were read. The record of WarningBox, taken again by the CTO on
the bare tip with only the suite's file added, is byte-identical to the
fixture (72 cases). The amount rule was compared by the CTO with a
reference written on the decimal text, with the properties checked
beside it (never below the exact figure; exact when not shortened; at
most six significant digits; rounded up by less than one unit of the
sixth digit; the refusals): 30,871 cases, none differs. Of 33 mutants of
the CTO's in the six pieces, WarningBox and the two tables (the tones'
speech, the focus controller, the fold's state and its data-only rule,
the row's exact line, the rounding, the result's buttons and notices,
one changed character of WarningBox, an entry's words), all 33 fail a
named line.

The staged secret scan clean; the search for the private matter of H-04
nothing; the whole offline runner on the tree committed, started while
no other whole run was going: ALL GREEN in one run (11:06:39 to 11:19:52
UTC): engine 1,833 passed; app 20,799 passed across 110 suites, 2
live-only skipped; repo 3,693 passed across 21 suites; engine types 0
errors; 145 steps passed, 2 skipped; 791.7 s. The tree on main equals
the one the run was made on.

WHAT IS LEFT (C-133). Nothing was drawn on a device: how the pieces
look, how Android draws the warning sign (U+26A0 without a variation
selector, the glyph RiskWarnings.tsx already uses), and how TalkBack or
VoiceOver read the shortened row, the fold and the notices are not
established; the live region the row uses is Android's alone. The look
values are provisional and for the reviewers at the first emulator pass
after a screen uses the pieces: the summary's weight, the accent
"Details" label with its arrow, the 48-high button of a shortened
figure, which makes that row taller than an exact one. ResultView draws
the title of a reverted send in the success colour, as screens do today;
whether that stays is the reviewers'. What the danger tone says to a
screen reader outside the speech context is open and is, until decided,
what a warning says. A warning sentence handed to the fold as plain text
cannot be stopped by types; the rule for callers comes with the slices
that use the fold. The stand-in React does not model StrictMode's double
effects.

AFTER IT, slice 36-32 was briefed to the same builder
(.local/p36/BRIEF-36-32.md, outside the repository): the one layout on
the reviews of Lend, Staking, Handle and Bridge, one patch per screen in
that order. THE CTO'S READING OF ITS SCOPE: the review before the press
only, in the reviewers' order (the network badge, the summary sentence
and the rows a person checks, the fee and the total, everything that
warns or asks, a closed "Details", the buttons); no step of a flow
changes; no result screen changes and no failure moves into the screen,
both being slice 36-34's; no box changes its tone; nothing that is a
warning today is folded; Handle joins the layout, as the reviewer
judged.

### The fourteenth push of phase 36 (2026-12-29)

Under the same answer (H-05), the CTO pushed `b67b240..6e870a2` at 11:39
UTC on 2026-12-29: three commits, ceea825 (slice 36-12), 932704f (slice
36-31) and 6e870a2 (the records of the thirteenth push and of the two
slices). The checks before the push, all on 6e870a2: the whole offline
runner in the main checkout, read before the push, ALL GREEN in one run
(11:25:48 to 11:38:43 UTC; engine 1,833; app 20,799 across 110 suites, 2
live-only skipped; repository suites 3,693 across 21; engine types 0
errors across 5 packages; 145 steps passed, 2 skipped; 774.3 s), the
checkout clean and at 6e870a2 before and after; the secret scan of each
of the three trees, clean (941 files in the first, 950 in the two
others, 7 binary files skipped); the CTO's own search of the 40,126
added lines and the 168 message lines, with nothing found but lines
looked at by kind: 627 lines with a value of 64 hexadecimal digits, of
which 623 are in the Cold sign record (operation hashes, signing
digests, transaction hashes, call data, and signatures made with the
keys of the published BIP-39 test phrase, which 72 files of the
repository already use and the scan allows by name; stand-in values that
are one byte repeated), two are SHA-256 values of a record's children
and two the SHA-256 of WarningBox.tsx; and addresses with a path that
are example hosts or a public block explorer with a stand-in hash; the
search for the private matter of H-04, nothing; no commit from before
the rebuild of phase 34 reachable from main; one stash entry, the held
one (Q-13). CI on 6e870a2: "completed, success", read at 11:54 UTC
through the public API (.local/helpers/ci-check.sh).

### p36-s32p (2026-12-29): the fold's new kinds, the first patch of slice 36-32 (decision 5; commit 4900028)

Built by the builder of slice 36-31, from the CTO's brief for slice
36-32 (.local/p36/BRIEF-36-32.md) and the answers to its reading report.
Slice 36-32 puts the one confirm layout on the reviews of Lend, Staking,
Handle and Bridge, one patch per screen; this patch comes before them
and changes one piece that no screen uses yet, so it changes nothing a
person sees.

WHAT 36-32 IS, AS THE CTO BRIEFED IT. The review before the press only,
in the order: the network badge and the title; a summary sentence with
the rows a person checks; the fee and the total; everything that warns
or asks, each piece as it is today; a closed "Details"; the buttons. No
step of a flow changes, no result screen and no failure shown in place
(slice 36-34), and no tone (slice 36-31b). Nothing that is a warning
today is folded, the amount that leaves never goes through the fee's
rule, and a script of facts shows per screen that the steps are
identical and that the same facts are shown, apart from a list that is
explained (H-28).

WHAT THE READING REPORT CHANGED. (1) The flow records are not re-made by
their suites' own commands, as the brief said: `--record` refuses a tree
that has the flow file. One shared `--re-record` mode is approved, which
writes a record only when every event other than what is drawn equals
the record's, with mutants. (2) The reviewers' tables for the slots sent
some sentences that name a risk to "Details"; the builder caught it.
They stay above the fold, at the head of the warnings: Staking's notes
of a plan (a withdrawal request that cannot be cancelled and may pay
less, the lock of rETH), Bridge's notes of a route (the pool and the
retry of a delivery, "may fail if sent as quoted", who controls the
deployment) and Lend's reserve card (paused, frozen). (3) Reviewer C was
asked again for the summary sentences of the steps the first answers did
not cover (an approval of a token, Handle's smart-account preparation),
and agreed that the risk sentences stay above the fold. The answers and
the CTO's decisions are in .local/p36/uxd/R-confirm-followup.md. ONE
DECISION GOES AGAINST THE REVIEWER: the Token and Spender rows of an
approval stay above the fold with the summary, the spender being what a
person should check before allowing it; the reviewer had them in
"Details". (4) Handle's 'review' and 'renew-review' are left out; its
Retry and Mint panels get the fee's rule and the order of the slots but
no summary sentence, whose wording waits for a later slice.

THE PATCH (patch id a6adbd0520be99bf65746410df3fb3aa714ad717; three
files). app/src/ui/ConfirmDetails.tsx: an item of the fold may be a
`heading` (footnote size, semibold, drawn with the header role), and a
`line` may be `selectable` and may take the tone `text` in place of the
muted one; the builder's reading of the four screens found such lines
among those that belong in the fold (headings such as "What this sends",
the call lines that say what is signed, sentences whose text can be
selected). Nothing else of the piece changes: an item is data, never an
element, and no tone of a warning exists inside the fold.
check-confirm-pieces (78 to 84 checks; 43 planted mutants to 49) and its
record (210 cases unchanged, 6 added).

THE CTO'S REVIEW. The patch applied on the commit of the records before
it; the diff read; the record compared case by case (before 210, after
216, none gone, none changed, 6 added); the suite 84 passed; 7 of 7
mutants of the CTO's fail a named line (a line without a tone drawn in
the text colour; a line selectable unless it says no; a heading drawn in
the text colour; a heading without its speech properties; a heading
drawn although the fold is closed; a line that may carry a function; a
heading as heavy as a title).

The staged secret scan clean; the search for the private matter of H-04
nothing; the whole offline runner on the tree committed, started while
no other whole run was going: ALL GREEN in one run (12:07:44 to 12:21:29
UTC): engine 1,833 passed; app 20,805 passed across 110 suites, 2
live-only skipped; repo 3,693 passed across 21 suites; engine types 0
errors; 145 steps passed, 2 skipped; 823.7 s. The tree was
319b40c3a11c827cfe1f60acd0a51ec3f9c35323 before and after, with no stray
file. The tree on main equals the one the run was made on.

NOT ESTABLISHED: nothing was drawn on a device; no screen uses the piece
yet.

### p36-s14 (2026-12-29): the connected-app sheet by kind of request (stage 3, slice 36-14; commit e6fa710)

Built by the builder of slices 36-15 to 36-19, from the CTO's brief
(.local/p36/BRIEF-36-14.md). MEANT TO LEAVE BEHAVIOUR AS IT IS. The
builder's patch (patch id 93f15060358f4be7b6a6fdc31229508d927b69cd; 55
files, 5,513 lines added and 2,350 removed), made against the commit of
slice 36-31, applies unchanged on the commits that followed it and is
committed as handed back.

WHAT MOVED. app/src/components/WcApprovalSheet.tsx (2,500 lines) keeps
initialTxQuote, WcApprovalSheet, REACH_LINE_IDS and its re-exports (577
lines). The new folder app/src/components/wc-approval-sheet/ holds
styles.ts; parts.tsx (TxFields, PasskeySignerChoice, SigningAccountRows,
SmartSigningNote, Field, truncateHex); frame.tsx (ApprovalFrame,
ApprovalFooter, SheetContexts, ApproveButton, IdentityBanner); and one
file per body: SentView, ProposalBody, RequestBody, PersonalSignBody
(with SiweSummaryCard), SmartAccountTxBody (with SendCallsAnnotations),
PermissionRequestBody, and TypedDataBody (with TypedDataSummaryCard) and
TransactionBody, the two branches that were written inline in
RequestBody and are now components. The WalletConnect provider no longer
imports from a component file: app/src/wallet/wc-approval.ts holds
txApprovalAllowed and its five types; app/src/wallet/app-lock-state.ts
holds the lock's context and useAppLock (LockGate.tsx stays the one
provider of that state and re-exports the hook);
app/src/wallet/spending-gate.ts holds spendingGateForQuote and
confirmSpendingCheck word for word (SpendingPolicyViews.tsx re-exports
both). WalletConnectContext.tsx changes three import lines and nothing
else. Importers that still take these names from the old places, all
through the re-exports: SendScreen, PendingTransactions, the hooks of
the Bridge, Handle, Lend, Staking and Swap flows and of Cold sign
(spending gate); App.tsx and BrowserScreen.tsx (useAppLock); WcSheetHost
(the sheet and the sent view).

HOW SAMENESS IS SHOWN. A new tracer, wc-approval-trace.mjs, runs the
provider, its host and the sheet under Node with stand-ins in the 88
scenarios of wc-approval-scenarios.mjs: every kind of request, and every
refusal that can be reached from the sheet, named one by one. On the
sheet: a batch and a permission request on a regular account; no
configuration; the settings changed; the sender mismatch; the bundler
estimate failed; the quote failed; the simulation failed and held until
the override; the identity acknowledgement (scam, origin mismatch, the
sign-in domain gate); an earlier answer still running; the proposal
declined; the endpoint moved and quoted again; the second quote failed;
the narrowed grant's error; locked; no wallet ready. In the provider: an
earlier answer still running; watch-only refused before any device
prompt; the device prompt refused; the claim refused; the connection
failed or rejected; the spending limit for a transaction, a smart
account's transaction and a batch, before the device prompt; the fee
risen; the second check throwing; a stale request declined; the signer
refusing; an account that cannot sign, for a message and for typed data;
the three passkey refusals; a duplicate batch id; a quote from another
account; the endpoint changed after the prompt; the send failed; an
install not confirmed or not included; the dApp that could not be told.
The record of the tree before is
app/scripts/fixtures/wc-approval-record.json (88 scenarios, 7,658
lines), and the new suite check-wc-approval (119 checks) holds the tree
after to it, holds the ten moved declarations to the SHA-256 they had
before (the word "export" apart), holds that the lock's state has one
provider, and plants 20 mutants of the path, each caught by a named
scenario, with one control mutant that changes nothing. Across the steps
that draw the sheet again, no instance under the two new components is
made anew or lost. check-wc-host (133 to 136): the provider's three
entries in the list of what the wallet folder takes from drawing files
are gone, one entry is added for the Alert of the spending gate, and
three mutants put the old imports back. The app's count rises by 122,
from 20,799 across 110 suites to 20,921 across 111, and by nothing else.

THE READS AND PINS THAT FOLLOWED. A new helper, wc-sheet-source.mjs,
gives the sheet's files as one text; the suites that read the sheet's
text read it through the helper (check-wc, check-aa, check-approvals,
check-devmode, check-i18n, check-i18n-coverage, check-notes,
check-sessions, check-sheet-a11y, check-spending-policy, check-staking,
check-typed-data, check-lanes, check-key-import and others), and the
pins that named the old file name the file the code is in now, their
mutants still planted (check-ui-pieces, check-type-scale,
check-wallet-words, check-ui-containers, check-device-prompts,
check-duress). Five records are converted in place, every entry found
again apart from the file it names: type-scale.json (377 entries),
type-scale-styles.json (256), ui-containers-before.json (207),
ui-pieces-before.json (421, of which eleven also change the function
they sit in, from RequestBody to one of the two new components) and
wallet-words-before.json (1,338). Two checks of the phase 31
demonstration (demo/agent-purchase/checks/check-agent-walletconnect.mjs
and check-agent-regular-account.mjs) read the sheet through the same
helper, one line each, approved by the CTO beforehand; their outputs are
byte-identical (183 and 106 passed) and two mutants of the builder's
still fail them. It is the first import from demo/ into app/scripts; the
app imports nothing from demo/.

ONE SCENARIO OF AN EARLIER RECORD WAS WRONG. The record the builder
first took, on the commit of slice 36-15, pressed Reject where its
fortieth scenario meant Sign, so the refusal "…cannot sign. Reconnect
the dApp." for typed data was never reached. The scenario was corrected
before the record that is the fixture was taken; the records taken on
the two later bases are byte-identical to each other.

THE CTO'S REVIEW. The record taken by the CTO with the builder's
take-record script on a fresh tree at the commit before (6e870a2) with
only the tracer and its scenarios added, and again on the patched tree,
has the same lines in both (88 scenarios, 7,658 lines, 0 failed runs)
and equals the fixture. The provider's change was read (three import
lines) and LockGate's (the context and the hook leave it, three lines
take them back in); the spending gate's body was compared with the lines
taken out of SpendingPolicyViews.tsx (the imports differ, nothing else);
every line of the old sheet was looked for in the new files (what
differs is the import lists, the word "export", and the properties
handed to the two new components). The builder's comparison of the five
converted records was run again by the CTO between the two trees: every
entry found again, none added, none lost. The changed lines of every
older suite were read. Of 21 mutants of the CTO's (eleven in the
provider: an approval that goes on while an earlier answer runs, a
refused device prompt that connects or approves all the same, the
spending gate asked for another owner, not asked for a batch, or told no
endpoint, a stale request declined without releasing its claim, the line
after the device prompt, a batch under the title of one transaction, a
risen fee approved all the same, the watch-only refusal with no word;
two in the rule of approval; four in the spending gate; one in the
lock's state; three in the transaction body), 21 fail a named line of
check-wc-approval.

WHAT THE CTO FOUND: THE REAL SPENDING GATE IS RUN BY NO CHECK. Five of
the 21 mutants, the four of the spending gate (a limit that cannot be
read letting the send go on, a check that throws letting it go on, "Send
anyway" offered although the limit forbids it, a dismissed question
counted as yes) and the one of the lock's state, fail one line only: the
digest of the moved declarations. Planted again and run against
check-spending-policy, check-wc, check-wc-host, check-duress and
check-i18n alone, none of the five fails anything. The CTO then read
app/scripts for every loader of the module: each tracer (the new one,
Cold sign's, the swap's and the shared stand-ins of the EVM screens)
stands in for spendingGateForQuote and confirmSpendingCheck, and the
suites that read the real file read its text. So the decisions of the
gate that stands between a spending limit and a signature are held,
since this slice, by a digest of their text, and before it by pins on
single lines; no check runs them. The slice changes nothing in them (the
body is the old one word for word). A follow-up, slice 36-14b, adds a
suite that runs the real module under Node, which is possible now that
it is not in a component file; it changes no code of the app (C-134).

The staged secret scan clean; the search for the private matter of H-04
nothing; the whole offline runner on the tree committed, started while
no other whole run was going: ALL GREEN in one run (12:24:52 to 12:37:17
UTC): engine 1,833 passed; app 20,927 passed across 111 suites, 2
live-only skipped; repo 3,693 passed across 21 suites; engine types 0
errors; 146 steps passed, 2 skipped; 744.4 s. The tree was
4928e4a83ab165672c26132c0e3c2fae649bb7ed before and after, with no stray
file. The tree on main equals the one the run was made on.

ONE CHECK IS LOOSER. check-sheet-a11y held the order in which the
sheet's two consent switches are written in one file ("Send anyway"
before the identity acknowledgement); they are in two files now, and it
holds that there are exactly those two. What is drawn, and in which
order, is held by the new record.

WHAT THE BUILDER FOUND AND DID NOT CHANGE (C-134): four re-checks of the
provider cannot be reached from the sheet, whose own gates refuse first,
and so have no scenario ('Wallet account unavailable.'; the provider's
own identity check and its release on a quote of another sender or
owner; a passkey on an account that is not a Kernel account; the release
of a batch or a permission request on a regular account); starting the
"Send anyway" switch on is a mutant no check can see, the reset at each
new quote turning it off on the first drawing, so the builder's mutant
targets the reset; the allow-list of the coverage scan is matched with
the sheet as one unit, the word "Ethereum" now being in three of its
files; app/src/screens/coldSign/cold-sign-flow.ts, a module that draws
nothing, imports types from the component file SpendingPolicyViews.tsx,
as it did before this slice.

NOT ESTABLISHED: nothing was run on a device. The record is a trace
under stand-ins, not a rendering by React Native, so the sheet's look is
unverified (C-106).

### p36-s14b (2026-12-29): the spending gate run by a check (stage 3, slice 36-14b; commit 44d7207)

A follow-up of slice 36-14, ordered by the CTO after its review, built
by the same builder. CHECKS ONLY: no file under app/src changes, no
other suite and no fixture. The builder's patch (patch id
5628c359cf2b914a271dcb4df45d948bfe90e28c; two files, 673 lines added) is
committed as handed back.

WHY. The CTO's mutants of slice 36-14 showed that the decisions of the
spending limit's gate before a signature (spendingGateForQuote and
confirmSpendingCheck) were run by no check (entry p36-s14). Since the
gate left its component file for app/src/wallet/spending-gate.ts, whose
only drawing import is Alert, it can be run under Node.

THE SUITE. app/scripts/check-spending-gate.mjs (59 checks), registered
in scripts/ci/suites.mjs, compiles the real module from source and runs
it with stand-ins for react-native's Alert (the title, the message, the
buttons and the options are recorded; the check presses a button or
dismisses) and for the device prompt, with the real string table, and
with the real spending-policy module apart from evaluateBeforeSigning,
which records what the gate hands it and answers, throws or rejects as a
row sets it; one row holds that the module loads those four modules and
no other. The builder chose the stand-in for the evaluation over the
real one with stored data because the gate calls it without a store, and
under Node the default store has no reader; reading the stored limits
stays with check-spending-policy.

- confirmSpendingCheck: no limit and a send that fits answer yes and
  show nothing; limits that cannot be read show the check's own title
  and message and answer no; over a limit without the override there is
  one button (OK), the message ends "Nothing was signed.", and the
  button and a dismissal answer no; with the override there are Cancel
  and "Send anyway", Cancel and a dismissal answer no and "Send anyway"
  answers yes with no device prompt unless the caller asked for one;
  where it did, the prompt is asked with its own sentence, an accepted
  prompt answers yes and a refused one shows "Not sent" with the
  prompt's message and answers no; the first answer stands.
- spendingGateForQuote: everything it hands the evaluation for a regular
  account's quote (with and without call data), a token's and a smart
  account's (the network and the owner; the spender, which is the quoted
  sender or the smart account; the calls; the fee, 0 when sponsored; the
  endpoint, null included; a swap's sell amount only when given); the
  device check on the override asked only when exactly `true` was handed
  in; a failure of the evaluation or of the reading of the quote, thrown
  or rejected, an Error or not, shows "Spending limits could not be
  checked" with the reason and answers no.
- The sentences are held in English and in Spanish; the re-export from
  SpendingPolicyViews.tsx by a read of its source.
- 26 mutants of the module's text and one of the re-export, planted by
  the suite, each fail a named row; a control mutant (a comment) fails
  none.

WHAT THE BUILDER FOUND AND DID NOT CHANGE: after an alert is dismissed,
the handler of "Send anyway" would still run if the button were pressed,
and where the device check is asked for it would still show the prompt
(a refusal would show "Not sent"); the answer stays no. React Native
gives no press after a dismissal, so it cannot be reached on a device.
It is held as today's behaviour by a named row, with a mutant that
guards the handler failing that row. The module's own comments match
what the rows show.

THE CTO'S REVIEW. The suite's loader and stand-ins were read and its
rows and mutants by name; 59 passed on the tree committed. Twelve
mutants of the CTO's in the module, planted in the file itself: the four
that the suites of slice 36-14 did not catch by behaviour (a limit that
cannot be read letting the send go on, a check that throws letting it go
on, "Send anyway" offered although the limit forbids it, a dismissed
question counted as yes) and eight more (a refused device check counted
as yes, the override never asking the device, the limits asked for the
quoted sender in place of the owner, a swap's sell amount not handed on,
the fee left out, a send that fits asking all the same, a send over the
limit passing, the plain refusal's button answering yes); 12 of 12 fail
a named row of the new suite.

The staged secret scan clean; the search for the private matter of H-04
nothing; the whole offline runner on the tree committed, started while
no other whole run was going: 12:37:32 to 12:53:12 UTC, ALL GREEN:
engine 1,833 passed; app 20,986 passed across 112 suites (2 live-only
skipped); repo suites 3,693 across 21; engine types 0 errors; 147 steps
passed, 0 failed, 2 skipped; 939.1 s. The tree was the same before and
after the run, with no stray file. The tree on main equals the one the
run was made on.

NOT ESTABLISHED: the evaluation itself on the gate's own path, with the
stored limits, is not run by this suite; how Android and iOS draw and
dismiss the alerts was not looked at on a device.

### p36-s13 (2026-12-29): Multisig's flow apart from its layout (stage 3, slice 36-13; commit a65bf99)

Built by the builder of slices 36-8 to 36-12; the last of the flow
slices. MEANT TO LEAVE BEHAVIOUR AS IT IS. The builder's patch (patch id
ec20f12d47167ac17aa4d48c88a60f6aad909a16; 17 files), made against the
commit of slice 36-12, was applied by the CTO on the commits of slices
36-14 and 36-14b by a three-way merge, with no manual change, and the
suites both sides touched were run singly on the result before the whole
run (check-wallet-words 222, check-i18n-coverage 30, check-lending 173,
check-pending 491, check-multisig 455, check-flow-trace 155, check-i18n
505, none failed).

WHAT MOVED. app/src/screens/MultisigScreen.tsx keeps the layout, the
effect that sets the title (registered before the flow's effects, so
that it still runs first) and the two dialogs that have buttons ("Start
a new operation?" and "Remove this multisig from this wallet?"), whose
buttons call steps of the flow. The fourteen phases, the table of the
phase that follows each action and outcome (twenty transitions), four
pure helpers and the steps are in
app/src/screens/multisig/multisig-flow.ts, which imports types only: the
lists and their deployments, the chain note, the create form's review,
the network check, create and import, a new operation's calls and its
signing request, an approval added, the quote for submission, the words
of a failed submission, the submission and the wait for its receipt, the
co-signer's approval, a file read, a record removed. Each receives its
effects and returns an outcome. The state in its old names and order,
the pre-prompt guard, the endpoint's effect, the lists' reload and the
focus effect are in multisig/useMultisigFlow.ts, with the binding of the
steps; the simple alerts ("Not sent", "Not approved" and a removal's
unfinished step) go through one presenter that the screen hands in.
MultisigViews.tsx and wallet/multisig.ts are untouched.

THE ORDER OF THE GATES, unchanged, as the builder read it and as the
suite pins it by anchors in wallet/multisig.ts and in the tracer's
stand-ins. The submission: the feature allowed, the quote checked again
before approval, the device prompt, a cancelled prompt ending it, the
wallet's signer for the record's local signer, the store. The
co-signature: the feature allowed, the device prompt, a cancelled prompt
ending it, the signer for the review's signer, the approval recorded.
The flow file reads no key: the two steps that sign hand the device
prompt and the signer, as they receive them, to the gated steps of
wallet/multisig.ts.

HOW SAMENESS IS SHOWN. A new tracer, multisig-trace.mjs, runs the screen
under Node in 196 scenarios; the record of the tree before is
app/scripts/fixtures/multisig-trace-before.json, and the new suite
check-multisig-flow (458 checks) holds the tree after to it, holds that
no key is read before the device prompt, runs each step with recording
fakes and plants mutants (the guards against a late answer, every branch
of the error wording, values handed over swapped for others of the same
type, the two signing paths swapped, the threshold off by one, the
network and account of the moment, the order of the stages, the keys).
Four lines that no scenario can reach are held by rows on the steps
instead (the receipt's guard, the comparison with the last quote, the
error wording with no record, the refusal in English). The shared helper
flow-trace.mjs gains stand-ins for the navigation hooks and a step that
gives the screen the focus (check-flow-trace 134 to 155); the records of
the six other flow suites are byte-identical. check-multisig (455):
fourteen pins read the screen's parts. check-lending (171 to 173): the
approved stage of the submission is held by behaviour, the count of
files that call the guard going from 13 to 12 because Multisig's call is
in the hook. check-pending and check-i18n read the screen's parts.
check-wallet-words: the place of the create form's refusal is held by
behaviour under its old key, the run made with the Review button's
condition taken out, since the screen disables the button; and its cache
of moved rows is keyed by place and language, where it was keyed by the
language alone. One entry of the coverage scan's allow-list for the
hook's endpoint sentence, "localized where shown", as Bridge's.

THE RECORD'S FIELD NAME. The pre-commit secret scan refused five lines
of the first record: a drawn history row's React key holds an
operation's request id, 64 hexadecimal digits after the word "key". The
CTO's decision: the scan and its allow-lists are not touched; the tracer
writes the field as `listId`, the value whole. The record was taken
again on the tree before; the first record with the field renamed (1,085
fields) equals it byte for byte; the suite holds the rename with two
mutants.

THE CTO'S REVIEW. The record taken by the CTO on a fresh tree at 6e870a2
with only the tracer and the helper's change added is byte-identical to
the fixture (196 scenarios). The flow file was read whole; the hook's
submission, with its cancelled and failed ends, was read against the old
handler; the lines the slice adds to the screen and the changed lines of
the five older suites were read. 35 mutants of the CTO's, 23 in the flow
file and 12 in the hook (a late answer applied, the network check
skipped or ignored, the decimals, an approval not stored, the quote of
another operation, the outcome not stored, the wait for a receipt, the
device prompt left out or asked before the last step is drawn, a
cancelled prompt told as an error, the quote kept after a failure or
after Back, a removed record left selected, the key chain), each failing
a named line of check-multisig-flow. One of them had to be planted
again: its first form put the constant's own value in its place and
changed nothing; with a value that differs it fails eleven named lines.

The staged secret scan clean; the search for the private matter of H-04
nothing; the whole offline runner on the tree committed, started while
no other whole run was going: 12:53:23 to 13:09:02 UTC, ALL GREEN:
engine 1,833 passed; app 21,533 passed across 113 suites (2 live-only
skipped); repo suites 3,693 across 21; engine types 0 errors; 148 steps
passed, 0 failed, 2 skipped; 938.1 s. The tree was the same before and
after the run, with no stray file. Of the 547 checks the app gains, 458
are the new suite, 21 the helper's suite, 2 check-lending and 66 the six
older flow suites, each of which runs the eleven new rows of the
helper's probe. The tree on main equals the one the run was made on.

WHAT THE BUILDER FOUND AND DID NOT CHANGE (C-135), each held by named
scenarios as today's behaviour: (1) the account of the moment is not
compared with the reviewed one at the last press of a submission or of a
co-signature, so the device prompt is shown, and by the builder's
reading the phrase opened, before the signer refuses (scenarios "submit:
the account changed to Account 2 between the confirm and Approve" and
"cosign: the account changed to Account 2 between the review and
Approve"); (2) the co-signer's network is not checked again at the press
("cosign: the network changed between the review and Approve"); (3) a
failed read of the lists, or a failed write to the store, after an
operation was sent shows an error and returns to the collecting view
although the operation was sent; (4) there is no guard for a closed
screen: states are still set after it is left; (5) a bare signature over
another request reads as "… is not a signer of this multisig."; (6)
after a change of network the selected record is gone and the list is
shown while the phase stays. The first two belong with Q-62.

NOT ESTABLISHED: nothing was run on a device; the helper's React and
navigation are stand-ins.

### p36-s27 (2026-12-29): Settings as an index of eleven sub-screens (slice 36-27; commit 69f1e0b)

Built by the builder of the words (slices 36-22 and 36-23), from the
answers of the reviewer of Settings (p36-uxd-R) and after the question
of the revealed phrase and the wipe was settled (p36-s27A). NOT A SLICE
THAT LEAVES BEHAVIOUR AS IT IS: the structure of Settings changes by
decision; what is meant to stay is every section's own code, the
reveal's gate and the wipe's steps.

WHAT CHANGED. app/src/screens/SettingsScreen.tsx is an index of rows (a
new piece, app/src/ui/ListRow.tsx): Accounts and backup, Privacy &
security, Networks, Smart account, Connections, Tokens and contacts,
Prices and swaps, Language; then Mainnet readiness, Developer and the
Danger zone. Each row opens a sub-screen of its own (eleven new files
app/src/screens/settings/Settings*Screen.tsx, eleven routes of the one
stack, registered in the branch App.tsx draws while a wallet exists, and
added beside 'Settings' to both allow lists of wallet/watch-only.ts). A
row may state under its title what is already known from stored settings
(the active account, the lock, the network, fiat values or swaps being
off, the language). The choice of the network (the test-network switches
and the custom networks) leaves the Developer section for a new
NetworkChoiceSection on the Networks sub-screen. 71 entries of each
string table change their sentence, in English and in Spanish, to name a
place in Settings where it now is, ten of them naming a place where they
said "in Settings" or "above"; thirteen entries are new. The buttons and
links that opened Settings to reach one section open its sub-screen (the
browser's "Open Settings" opens Networks, where the network is changed;
its label stays). The English sentences outside the tables keep their
old paths until slice 36-27b (C-130 (1); the builder's list of them, 54
lines with their places on the commit of slice 36-14, is kept with the
slice's evidence).

THE REVEALED PHRASE AND THE WIPE. The reveal is on the Accounts and
backup sub-screen and the wipe on the Danger zone sub-screen. The wipe's
last step was "hide the revealed phrase, then wipe" and is the wipe
alone: the phrase's state is no longer on the screen that wipes.
check-wipe-check (63 to 81) holds the new shape: the state declared
once, in Accounts and backup; the wallet's wipe taken only by the Danger
zone and the phrase only by Accounts and backup and the app lock's
section; the capture block the one effect on that state; the reveal only
from the destructive button of its dialog and after the device check;
only the index naming the Danger route; every Settings route in the
wallet's branch; no route setting an option that could keep a screen
after the wipe.

AN EXPERT'S SECOND READING, ordered by the CTO before the commit because
the change touches the reveal and the wipe (H-32): a reviewer on Opus,
read-only, given the code and the questions and not the CTO's
conclusion, read the staged change against the installed library
(@react-navigation/native 7.4.1, native-stack 7.19.2, core 7.22.1,
routers 7.6.4; expo-screen-capture 57.0.4). Its answer: NO REGRESSION.
The reveal's dialog, device check and read are the same line for line;
the wipe's flow differs only in comments and in the removed line; when
the wallet's screens are no longer registered the router removes their
routes (src/StackRouter.tsx, getStateForRouteNamesChange, read by the
CTO too) and the app sets none of the options that could keep one; a
watched or multi-signature account reaches nothing it did not reach. In
the ordinary path the change removes a case that existed before: on the
old single screen a revealed phrase stayed on view behind the wipe's
dialogs and after a refused check. What it found that is OLDER than the
slice is in C-136 and Q-70.

HOW THE CTO APPLIED IT. The builder's patch (stable patch id
efcbfd554fd43d4c54879f6def283d290815a19d; 78 files), made against the
commit of slice 36-14, was applied on the commit of slice 36-13 by a
three-way merge with no manual change. One amendment followed: the
record of the Multisig flow, new with slice 36-13, held five of the
changed sentences, and check-multisig-flow failed five lines; the
builder's own script (amend-english.mjs, from its table of changed
entries) amended the record, 9 replaced of 9 found, and the suite passes
with 458. The same script, run dry by the CTO over all 45 fixtures of
the merged tree, would change two more, both records of an earlier tree
kept as they were on purpose (i18n-english-before.json and
settings-split-before.json).

THE CTO'S REVIEW. Every code line of the eleven sub-screens and of
NetworkChoiceSection was compared with the old Settings screen and the
old Developer section: apart from each function's own first lines, the
Networks and Prices sub-screens' wiring of their anchors and the index
itself, each is a line of the old files; of the old screen's lines,
fifteen are in no new file (its signature, its reading of the wallet and
the settings, and the wipe step's hiding line). The index, the Accounts
and backup and the Danger zone sub-screens were read whole. The changed
sentences of both tables were tabulated by path (old to new) and read
against the groups. The changed lines of the smaller suites and what
check-wipe-check loses and gains were read. Twenty-eight suites that
both slices touch were run singly on the merged tree before the whole
run. 37 mutants of the CTO's, each failing a named line: the reveal (the
phrase shown after a refused device check, read before the check, the
check asked for no secret, the capture block not set or never lifted, no
confirmation), the wipe (made without the device check, the check
opening the phrase or always passing, a confirmation skipped, a refusal
told as nothing, the Danger zone reading the phrase, Accounts and backup
or the index taking the wipe), the index (a row opening another group,
the Danger row not drawn as danger, three wrong values), the navigator
(a route drawing another sub-screen), the allow lists (Send added for a
watched account, a sub-screen lost for a multi-signature one), the
browser's button and the approvals' link, the words (a path naming the
wrong group, a sentence left with its old path in English and in
Spanish, a group renamed in one language, the readiness hint), a section
gone from a sub-screen, and the row (its spoken label, its role, its
height). They are caught by check-wipe-check (10), check-settings-split
(20), check-key-import (3), check-watch-only, check-records-backup,
check-browser and check-i18n (one each).

The staged secret scan clean; the search for the private matter of H-04
nothing; the whole offline runner on the tree committed, started while
no other whole run was going: 13:26:16 to 13:39:04 UTC, ALL GREEN:
engine 1,833 passed; app 21,630 passed across 113 suites (2 live-only
skipped); repo suites 3,693 across 21; engine types 0 errors; 148 steps
passed, 0 failed, 2 skipped; 767.6 s. The tree was the same before and
after the run, with no stray file. The tree on main equals the one the
run was made on.

FOUND BY THE BUILDER, OLDER THAN THE SLICE AND NOT CHANGED:
check-tokens, at its line 775, reads 400 characters from the first
mention of MULTISIG_ALLOWED_ROUTES in watch-only.ts, which is a comment
and not the list, so its test that the list holds no 'Send' never reads
the list (C-136 (3)). The list itself is held elsewhere: the CTO's
mutant that adds 'Send' to the watched account's list fails five named
lines of check-watch-only, which compares the whole list.

NOT ESTABLISHED: nothing was run on a device (C-106): the index's look,
each sub-screen's scroll and its way back, the browser's button landing
on Networks with its page open behind, the reveal and its capture block,
the wipe from the Danger zone, the anchors of Networks and of Prices and
swaps, TalkBack on the rows, the Spanish titles. Every Spanish string is
an unreviewed draft (H-02). docs/DEMO.md and other documents that name
"Settings → Developer" for what is now in Networks were not brought into
line.

### p36-cto-40 (2026-12-29): what the CTO decided between the fourteenth and the fifteenth push

Decided by the CTO without asking, within the recorded answers, and
reported to the Chairperson in the session.

1. BUILDERS MAKE NO WHOLE RUNS. Several builders at work at once had
   made whole runs of the offline runner that overlapped each other and
   the CTO's, and the runner has checks that fail under load (C-84).
   Since slice 36-14 a builder runs the type check, the lint and the
   suites its change touches, singly; the CTO's own whole run on the
   tree to be committed is the gate, one run at a time, and the tree is
   compared before and after it.
2. A BUILDER'S PATCH MAY BE APPLIED BY THE CTO BY A THREE-WAY MERGE on a
   newer tip, in place of a rebase by the builder, when it merges with
   no manual change; the suites both sides touch are then run singly
   before the whole run. So slices 36-13 and 36-27 were applied. Where a
   later slice's change meets a fixture that an earlier one added, the
   CTO re-makes the fixture with the builder's own script and records
   the counts (36-27 on the Multisig record).
3. THE ORDER OF LANDING was 36-14, 36-14b, 36-13, 36-27; the layout
   slices of 36-32 are rebased once, on the commit of 36-27.
4. THE REVIEWER OF THE CONFIRM LAYOUT WAS ASKED AGAIN after Lend was
   built (its answers 8 and 9 are kept outside the repository, in
   .local/p36/uxd/R-confirm-followup.md) and both answers are taken as
   given: the phrase for a regular account takes its parentheses, "your
   regular account ({account})"; and on a smart account's review the
   sentence that says one operation also approves a contract to take
   funds ("One operation, all-or-nothing: (1) approve exactly …") is not
   folded under "Details": it stays directly under the summary. The
   reviewer read no code for these answers and did not verify that the
   Pool uses the whole allowance in the same operation.
5. THE RULE THE CTO DREW FROM ANSWER 9 AND GAVE THE BUILDER for Staking
   and Handle, with H-28: on every review whose transaction or operation
   gives a contract an allowance, the line that names the spender and
   the exact amount stays above the fold. So Staking's batch sentence
   and Handle's approval call lines and renewal batch sentence stay
   above; an introduction that asks for nothing and names no risk
   (staking.approve.intro, handle.prepare.smartNote) may be folded, as
   the reviewer folded Lend's; a note that says an operation "may fail"
   (aa.kernelNote.alchemy) stays above.
6. A SHORTENED TOTAL IS HELD TO H-28 BY TWO ROWS on every screen that
   gets the layout: the amount that leaves is drawn exactly, above the
   fold, on every view with a shortened figure; and the fee's or total's
   row is handed the exact figure of the record before, which a press
   shows. On Handle, where the amount that leaves is only in the call
   lines, the summary sentence is taken as the place of the exact
   amount.
7. AN EXPERT'S SECOND READING IS ORDERED WHERE A SLICE MOVES THE REVEAL
   OR THE WIPE (H-32), read-only and on Opus, and it is given the code
   and the questions, not the CTO's conclusion. The first was made for
   slice 36-27 (p36-s27).
8. THE DOCUMENTS' PLACES IN SETTINGS are a slice of their own, 36-27c,
   ordered from the builder of the words when 36-27 was committed:
   documents of the present only; the safety rules of
   docs/agent-rules/EMULATOR.md are reworded only by the CTO's hand, no
   prohibition weakened.

### The fifteenth push of phase 36 (2026-12-29)

Under the same answer (H-05), the CTO pushed `6e870a2..9f3cd98` at 14:11
UTC on 2026-12-29: six commits, 4900028 (the first patch of slice
36-32), e6fa710 (slice 36-14), 44d7207 (slice 36-14b), a65bf99 (slice
36-13), 69f1e0b (slice 36-27) and 9f3cd98 (the records of the fourteenth
push and of the five). The checks before the push, all on 9f3cd98: the
whole offline runner in the main checkout, read before the push, ALL
GREEN in one run (13:56:35 to 14:10:42 UTC; engine 1,833; app 21,630
across 113 suites, 2 live-only skipped; repository suites 3,693 across
21; engine types 0 errors across 5 packages; 148 steps passed, 2
skipped; 846.7 s), the checkout clean and at 9f3cd98 before and after;
the secret scan of each of the six trees, clean (950, 969, 970, 975, 988
and 988 files, 7 binary files skipped in each); the CTO's own search of
the 26,550 added lines and the 450 message lines, with nothing found but
lines looked at by kind: 1,062 lines with a value of 64 hexadecimal
digits, of which 927 are in the Multisig record (stored records, request
ids, operation hashes, call data, and approvals and signatures made with
the keys of the published BIP-39 test phrase, which the tracer's header
says and the scan allows by name), 99 in the record of the connected-app
sheet (SHA-256 values of its scenarios and of the moved declarations),
22 SHA-256 values of children in the containers' record, two digests of
the wallet provider's record, eleven long lines of four flow records and
of the network-removal table in which a changed sentence stands beside a
stand-in address or call data, and one line of call data in the sheet's
scenarios; no address with a path; the search for the private matter of
H-04, nothing; no commit from before the rebuild of phase 34 reachable
from main; one stash entry, the held one (Q-13). CI on 9f3cd98:
"completed, success", read at 14:26 UTC through the public API
(.local/helpers/ci-check.sh).

### p36-s27c (2026-12-29): the documents name the new places in Settings (slice 36-27c; commit 81dd425)

Built by the builder of the words, after slice 36-27 (Settings as an
index of eleven sub-screens, C-136 (2)). No behaviour changes: under
app/ the slice changes three pinned sentences of one check and one
comment.

WHAT CHANGED. 106 edits in twelve documents (docs/DEMO.md 55 lines,
docs/PRIVACY.md 16, docs/CONTRIBUTING.md, docs/DEVICE_BUILDS.md,
docs/DURESS_WALLET.md, docs/FEATURE_UNIVERSE.md, docs/THREAT_MODEL.md,
docs/STORE_LISTING.md, docs/ARCHITECTURE.md, docs/BITCOIN_ASSETS.md,
docs/BRIDGE_PROVIDERS.md and demo/agent-purchase/README.md): every path
into Settings that a reader is told to follow names the row of the index
and the section on its sub-screen. docs/CONTRIBUTING.md says that
Settings is an index whose rows open sub-screens and how a check reads
it. app/scripts/check-insights.mjs: the wiring pin of DEMO step 51 and
its mutant read the path the edited step gives (144 checks before and
after; the builder showed that the old pin fails on the edited step, so
the pin reads the sentence). The builder's table of the edits and its
search for the old paths are kept in
.local/p36/slices/p36-s27c-evidence/.

LEFT AS WRITTEN, on purpose: sentences that record what a past pass saw;
"Sepolia test mode" where it is the mode's name; the histories and the
phase records. Left for slice 36-27b: the names of checks and the
comments in app/scripts that still say "Settings → Developer", and the
English sentences outside the string tables (C-130 (1)).

THE CTO'S OWN EDITS, made by exact replacement and not taken from the
builder's second patch. (1) docs/agent-rules/EMULATOR.md: the rule on
scrolling Settings covers the index and every sub-screen (slow swipes at
the screen edge, never a fling; the index's last row opens the Danger
zone, which holds the wipe), and two prohibitions are added for the
emulator's real wallet: its Danger zone row is never opened and "Show
recovery phrase" is never pressed. Nothing the rule forbade is allowed
by the new words. (2) docs/THREAT_MODEL.md, rows T-03, T-04, T-72 and
T-77: four references to SettingsScreen.tsx, stale since the sections
left that file, name the files that hold the code today, each found by a
search of the source. (3) docs/AGENT_MANDATE_FEATURE.md, section 5: a
dated note says that the "Session keys" section is drawn on Settings →
Smart account since this phase, so that the plan of phase 37 places the
new section there; the design is not changed. (4)
app/src/config/readiness.ts: one comment.

HOW IT WAS VERIFIED. The CTO read every edit of the builder's patch
(stable patch id ac7a6a0d9653d7c08d7936440512a665358a2f84) and checked
the new paths against the sub-screens that draw each section and against
the labels of the English table. The whole offline runner on the tree to
be committed (ae1e7c14489a074a74406b7d9696975301305080), in an isolated
worktree: 14:21:07 to 14:32:31 UTC, ALL GREEN (engine 1,833 passed; app
21,630 passed across 113 suites, 2 live-only skipped; repo suites 3,693
across 21; engine types 0 errors; 148 steps passed, 0 failed, 2 skipped;
683.4 s). The tree was the same before and after the run, with no stray
file. The staged secret scan clean (16 files); the search for the matter
kept private gives 0.

NOT ESTABLISHED: no step of docs/DEMO.md has been walked with the new
paths (C-106).

### p36-s32-lend (2026-12-29): Lend's reviews on the one confirm layout (slice 36-32, second patch; commit 505f998)

Built by the builder of the confirm pieces (slice 36-31), from the
reviewers' answers (C-130, and the follow-up answers recorded in
p36-cto-40), rebased once on the commit of slice 36-27.

WHAT CHANGED. The three review steps of app/src/screens/LendScreen.tsx
(the approval, the supply or withdrawal from the regular account, the
smart account's operation) follow the layout of H-28: the badge and the
title; one summary sentence and the rows a person checks; the fee;
everything that warns or asks, as it was; "Details", closed; the
buttons. ABOVE THE FOLD: the new summary sentence, with the exact
amount, the network of the badge and the paying account; the Token and
Spender rows of an approval; the sentence that says a smart-account
operation also approves Aave's Pool, with the exact amount, directly
under the summary; the amount row, exact; the fee; the reserve card, the
imported-key notice, the balance-change preview, the risk warnings, the
spending-limit notice and the warning of a failed simulation. FOLDED,
each as it was drawn: the account row with its address, the "What this
sends" heading with its call lines, the pinned Pool row, the calls of an
operation, the smart account's address, balance and deployment, the
worst-case sentence, the sentence that a simulation or a gas estimate
passed, and the approval's introduction sentence, whose content the
summary now gives. Nothing that asks for an action or names a risk is
folded, and no line that was a warning. THE FEE is drawn by the fee row
of slice 36-31, shortened to six significant digits and rounded up only,
with the exact figure one press away; a sponsored operation says so in
words, as before. The amount that leaves is never shortened.

NEW FILES under app/src: wallet/source-phrase.ts (the phrase for the
paying account, for every kind of account), ui/row-detail-item.ts (a
confirm row as an item of "Details" with the speech props the row gives
it) and screens/lend/lend-summary.ts; twelve entries in each string
table, the Spanish ones unreviewed drafts (H-02).

THE CHECKS. A new suite, app/scripts/check-confirm-layout.mjs (36
checks, 22 mutants each caught by the rules it names): over every review
view of every scenario it holds the order of the layout, nothing that
warns under or after "Details", one "Details" handed only its items, the
summary naming the badge's network, the exact amount and the paying
account, the fee handed to the fee row in base units, the approval
sentence directly under the summary, every fee equal to the figure the
record held before the layout (a new fixture,
confirm-figures-before.json), and the exact amount above a shortened
fee. Two new helpers: flow-rerecord.mjs gives a flow suite a re-record
mode that writes the record only when every event other than the drawing
equals the record's, and a mode that adds a scenario only when run on
the screen code the record was taken from; confirm-facts.mjs runs every
scenario on a base commit's screen and on the tree and compares what the
review steps tell a person as facts without their order, refusing a fact
gone or added other than the summary. The flow record was brought up to
date by those modes: one scenario added on the base screen (a fee of
more than six significant digits), then 87 views drawn differently and
no step changed.

HOW THE CTO REVIEWED IT. The rebased patch (stable patch id
2538591b1be836a0365f5ea99d653778023d5a1f; 20 files) has the same files
under app/src and the same tools as the tree read before the rebase,
apart from the merge in check-sheet-a11y.mjs. Read: the screen's diff
line by line against H-28; the two helpers; the rules of the new suite;
the facts logs in English and Spanish (88 scenarios, 87 review views
compared by their facts, 269 other views drawn exactly as on the base,
nothing refused). The five fixtures re-made by the CTO, by their own
commands, on a tree holding the patch without them: byte for byte the
builder's. Own mutants: 22 of 22 caught by named lines of
check-confirm-layout (a warning or a notice removed, the fee row handed
the amount, the deposit or nine decimals, the summary naming another
account, network or amount, the approval sentence never drawn, a failed
simulation not warned of, a sponsored operation given a figure, a folded
row losing its address or its spoken sentence, an upgraded or recovered
account misnamed, a word changed in either language). The whole offline
runner on the tree to be committed
(0914c144c8354dc563f1e9eba6580daf4b07ec21), in an isolated worktree:
14:35:58 to 14:48:54 UTC, ALL GREEN (engine 1,833 passed; app 21,671
passed across 114 suites, 2 live-only skipped; repo suites 3,693 across
21; engine types 0 errors; 149 steps passed, 0 failed, 2 skipped; 775.5
s). The tree was the same before and after the run, with no stray file.
The app count grows by 41: the new suite 36, check-i18n 4,
check-lend-flow 1. The staged secret scan clean (20 files); the search
for the matter kept private gives 0.

NOT ESTABLISHED: nothing of the layout has been seen on a device, with
TalkBack or in the dark theme (C-106); the colours and sizes of the
lines are outside what the facts compare (the sentence that a simulation
passed was drawn in the success colour and is now a folded line in the
muted colour). Staking, the wallet handle and the Bridge follow as their
own patches.

### p36-s32-staking (2026-12-29): Staking's reviews on the one confirm layout (slice 36-32, third patch; commit d111a50)

Built by the builder of the confirm pieces, before Lend's patch was
committed, then rebased on its commit and handed back alone.

WHAT CHANGED. The three review steps of
app/src/screens/StakingScreen.tsx (the approval, the stake, unstake,
wrap or claim from the regular account, the smart account's operation)
follow the layout of H-28, as Lend's do. ABOVE THE FOLD: the new summary
sentence, with the exact amount, the network of the badge and the paying
account (for example "Stake 0.123456789012345678 test ETH with Lido for
stETH on Ethereum Sepolia, from your regular account (Main account).");
the Token and Spender rows of an approval; the sentence that says a
smart-account operation also approves the staking contract, with the
exact amount, directly under the summary; the outcome card, whose "You
send" line gives the amount in full; the fee, and the worst-case total
when the network's coin is sent; a smart account's deposit note directly
under its fee; the bundler note on a smart account that is not deployed
yet and the plan's notes, at the head of the warnings; the imported-key
notice, the balance-change preview, the risk warnings, the
spending-limit notice and the warning of a failed simulation. FOLDED,
each as it was drawn: the account row with its address, the row of the
contract with its address, the calls of an operation, the smart
account's address, balance and deployment, the worst-case sentence, the
sentence that a simulation or a gas estimate passed, and the approval's
introduction sentence, whose content the summary now gives. Nothing that
asks for an action or names a risk is folded, and no line that was a
warning. THE FEE AND THE TOTAL are drawn by the fee row of slice 36-31,
shortened to six significant digits and rounded up only, with the exact
figure one press away; a sponsored operation says so in words, as
before. The amount that leaves is never shortened.

NEW under app/src: screens/staking/staking-summary.ts, and two entries
in each string table, the Spanish ones unreviewed drafts (H-02).

THE CHECKS. app/scripts/check-confirm-layout.mjs has 59 checks (23 more)
and 35 mutants (13 more): its rules of order, warnings, fold, summary
and record are written once for a screen and run over Lend and over
Staking; for Staking it also holds the Token and Spender rows above the
fee, the fee and the total handed to the fee row in base units, the
deposit note under a smart account's fee, the plan's notes and the
bundler note above "Details", every fee and total equal to the figure
the record held before the layout (86 views more in
confirm-figures-before.json), and the exact amount on the outcome card
above a shortened figure. The flow record was brought up to date by the
two modes of slice 36-32's second patch: one scenario added on the
screen before the patch (a fee and a total of more than six significant
digits), then 87 views drawn differently and no step changed (79
scenarios).

HOW THE CTO REVIEWED IT. The rebased patch (stable patch id
f21a0e1b7ea6235561bdc84f6e8c1caa32290dfa; 17 files). Read: the screen's
diff line by line against H-28; the changed and the new rules of the
suite; the facts logs in English and Spanish (79 scenarios, 87 review
views compared by their facts, 247 other views drawn exactly as on the
base, nothing refused). The five fixtures re-made by the CTO, by their
own commands, on a tree holding the patch without them: byte for byte
the builder's. Own mutants: 24 of 24 caught by named lines, 23 of
check-confirm-layout and one of check-i18n (a notice, the plan's notes,
the bundler note, the outcome card or the deposit note removed, the fee
row handed the total, the amount, the deposit or nine decimals, a total
drawn where nothing is sent, the summary naming another account,
network, coin or amount, the approval sentence never drawn, a failed
simulation not warned of, a sponsored operation given a figure, a folded
row gone or losing the value a call sends, a word changed in either
language). The whole offline runner on the tree to be committed
(41925a4eda6bc5039131b7bbced3906a0d8d7a3d), in an isolated worktree:
15:22:12 to 15:32:52 UTC, ALL GREEN (engine 1,833 passed; app 21,695
passed across 114 suites, 2 live-only skipped; repo suites 3,693 across
21; engine types 0 errors; 149 steps passed, 0 failed, 2 skipped; 640.3
s). The tree was the same before and after the run, with no stray file.
A first run, made while the CTO's mutants used the same machine, was not
green: check-multisig-flow, which the patch does not touch, was stopped
at its 300 seconds with every check before that passing; in the run
alone it passes. The app count grows by 24: check-confirm-layout 23,
check-staking-flow 1. The staged secret scan clean (17 files); the
search for the matter kept private gives 0.

NOT ESTABLISHED: nothing of the layout has been seen on a device, with
TalkBack or in the dark theme (C-106); colours and sizes are outside
what the facts compare. A claim's summary says "from your regular
account" where the coins arrive at that account: it is the reviewers'
one sentence for every staking action ("{action} on {network}, from
{source}.", .local/p36/uxd/R-confirm.md) applied to a claim, and it is
noted for their next reading. The wallet handle and the Bridge follow as
their own patches.

### p36-s29a (2026-12-29): the store and the rules of the one test mode (slice 36-29, first patch; commit bfb0992)

Built by the builder of the reads from its plan
(.local/p36/plan-36-29.md, kept outside the repository) and the CTO's
decisions and correction of p36-cto-41. Nothing a user can reach
changes: nothing in the app writes the new answer, no screen asks the
question, and every wallet reads the networks it read before.

WHAT IS STORED. The preference record gains one field, testMode ('on',
'off' or 'later'; absent while the question was never answered). The
three older fields (the EVM network chosen, Solana devnet, Bitcoin
signet) stay the only source of every chain's network, for this build
and for an older one. THE MODE IN EFFECT (app/src/config/prefs.ts,
testModeOf) is 'on' only when the stored answer is 'on' and all three
are on test networks, 'off' only when the answer is 'off' and all three
are on main networks, and otherwise "not chosen"; only the mode in
effect is acted on, so a chain is never read on a network other than the
one the three fields name, also after an older build changed a switch.

THE RULES, each a function of that file unless named otherwise. THE
ANSWERS (saveTestModeAnswer, which nothing calls yet): 'on' keeps an EVM
test network already chosen and otherwise chooses Ethereum Sepolia, with
Solana devnet and Bitcoin signet; 'off' keeps a main network the user
added and otherwise chooses Ethereum mainnet; 'later' writes the answer
alone; an answer is one write of the whole record, read back, and
reported saved only when the record read back carries it. THE SCOPE OF A
NETWORK CHANGE (saveNetworkChoice, through which the four network
setters of app/src/wallet/PrefsContext.tsx now save): in effective 'on'
or 'off' a change that would leave the mode is refused with a
TestModeScopeError and nothing is written, and a change inside it is
saved; while the mode is not chosen, which is every wallet today, it
writes exactly what savePrefs wrote. DOGECOIN
(app/src/config/networks.ts): in effective 'on' only, it resolves to no
endpoint in getEndpoint, getAllEndpoints and the health peek, its stored
endpoint kept; the Dogecoin mainnet demonstration is out of the mode's
reach, since send.ts loads neither prefs.ts nor networks.ts. A CUSTOM
NETWORK THAT IS THE CHOICE, removed or reset
(app/src/wallet/custom-networks.ts): Ethereum Sepolia in effective 'on',
reported as switchedToSepolia, and Ethereum mainnet in every other
state, as before. THE RECORD'S STATE (readPrefsRecord): absent, readable
or unreadable, beside loadPrefs, whose result it does not change; the
question is never shown over a record that cannot be read
(testModeQuestionShown, which nothing draws yet; C-137).

THE CHECKS. A new suite, app/scripts/check-test-mode.mjs (300 checks, 22
mutants), and a fixture, test-mode-states-before.json: the stored
records of 54 states (the sixteen combinations of the switches, older
and damaged records, no record, a store that throws, every answer
consistent, contradicted and invalid, Dogecoin with and without an
endpoint) and what the tree before the slice read from each (loadPrefs,
the network of each slot, every endpoint), recorded from commit 81dd425
by the suite's --record. 50 states read exactly as before; four differ
only in Dogecoin's endpoint, all in effective 'on', which no wallet can
be in yet. For each of the 47 states where the mode is not chosen and
each of eleven changes, saveNetworkChoice stores the same text as the
earlier savePrefs, or throws the same. A record written by an answer and
read by the earlier prefs.ts, which the fixture keeps with its hash,
gives the same networks; a record that earlier file rewrites loses the
answer and reads as not chosen on the same networks.

HOW THE CTO REVIEWED IT. The patch (stable patch id
af6d0d5ad81df9201c558d6f171d5098d0573de3; 7 files; built on 81dd425 and
applied on the commit of Staking, where the four source files it changes
are the same). Read: the four source diffs and the whole suite. The
fixture recorded again by the CTO from a bare 81dd425 tree: byte for
byte the patch's, and the prefs.ts it keeps has the hash of 81dd425's
file. Own mutants: 30 of 30 caught by named lines of the new suite (the
mode in effect counted with one chain contradicting it, or after
'later'; an answer leaving Solana where it was, keeping an EVM test
network after 'off', or changing a network with 'later'; a record state
told wrongly; a read changed by the answer alone; the answer lost by a
later save; the scope rule too loose, too strict, or writing before it
refuses; the answer in two writes; Dogecoin withheld after 'later',
resolved in 'on' by each of the three reads, or every chain withheld;
the removal and the reset in each wrong state; a setter or the setters'
save left on the plain path). The whole offline runner on the tree to be
committed (2e66d6f941e4767ca9d521e2174850e0aea692cd), in an isolated
worktree: 15:34:49 to 15:44:36 UTC, ALL GREEN (engine 1,833 passed; app
21,995 passed across 115 suites, 2 live-only skipped; repo suites 3,693
across 21; engine types 0 errors; 150 steps passed, 0 failed, 2 skipped;
585.6 s). The tree was the same before and after the run, with no stray
file. The app count grows by the 300 checks of the new suite. The staged
secret scan clean (7 files); the search for the matter kept private
gives 0. No expert second reading was hired for this patch: it changes
nothing reachable, and the CTO was not on the fence about it (H-32); the
second patch, which makes the answer reachable, gets one.

WHAT BUILDING SHOWED, beyond the plan. (1) The removal screen of a
custom network (app/src/screens/settings/CustomNetworksSection.tsx)
chooses Ethereum mainnet itself before it removes the chosen network; in
effective 'on' the scope rule would refuse that, and the removal would
end in "Nothing was removed". It cannot happen before the answer can be
given. (2) In effective 'on' a read of Dogecoin's endpoint ends in
today's sentence about setting a Blockbook endpoint, which is wrong in
test mode. (3) An empty stored value, which the tree before treated as
no record, is told as unreadable, with the same defaults. (4)
saveNetworkChoice reads the record once more before it writes; the read
and the write are no more atomic than savePrefs was.

OWED BY THE SECOND PATCH (not ordered): the question and its screen,
with the mode and the record's state in PrefsContext; the refusal's own
words (today the entry "The network was not changed") and the sentence
for a switch to Ethereum Sepolia, which a row of the suite holds absent
until then; points (1) and (2) above; Dogecoin's card on Home, Receive,
Activity and Portfolio, and its scope "none"; the words to the
reviewers. NOT ESTABLISHED: nothing of this has run in the app or on a
device.

### p36-s30a (2026-12-29 and 2027-01-02): the Send screen's flow recorded and its gates pinned, before the split (slice 36-30, part 1; commit a85e94a)

Built by the builder of the flows. No file under app/src changes: this
part only adds the checks that the split of
app/src/screens/SendScreen.tsx (3,215 lines) will be held to, as
p36-cto-41 decided.

WHAT IT ADDS. app/scripts/send-trace.mjs, the Send screen's table on the
flow helper, with stand-ins of its own (the shared stand-ins of the EVM
screens are used and not changed) and 194 scenarios: every family
(Ethereum Sepolia and Base Sepolia, Bitcoin and signet, Dogecoin, Solana
and devnet), every source (the regular account, an imported key, a
watch-only account, the smart account with the owner's key, with the fee
in USDC by both ways, and with the passkey), the coin, the token and the
NFT, the payment request's pre-fill, every refusal of the form, a
cancelled and a failing device prompt, the spending limits refusing,
allowing and failing, and a changed account, network or endpoint between
the review and the send. app/scripts/fixtures/send-trace-before.json,
their record, one event a line. app/scripts/check-send-flow.mjs (373
checks): every scenario as recorded; NO KEY BEFORE THE DEVICE PROMPT
over every scenario; A REFUSAL ENDS THE SEND; the order of the gates
from the final press to the send, family by family and source by source
(seventeen rows; for example, for a regular account on Ethereum: the
endpoint read, the spending limits, the device prompt, signWith, the
phrase, the send; for Bitcoin, Dogecoin and Solana the same without the
spending limits; for the passkey no device prompt, no signWith and no
key); and 61 mutants (the key read moved before the prompt for each
family and source, the gates moved or dropped, a refusal not ending the
send, 25 caught by the record, 4 of the helper). Seven lines are added
to the shared helper flow-trace.mjs and none changed: a namespace import
where the table names the module, and navigation.replace.

THE OLDER SUITES. 24 suites read the Send screen's file by name; each
read now takes the text of the screen's parts (today the one file, byte
for byte), so that the split does not blind them. By the builder's count
the 66 wiring pins in 23 suites are the same before and after, every
changed suite gives its earlier count, and one edit of the screen per
pin suite is caught through the new read. Its table (kept with the
evidence) marks what each pin will mean after the split and names the
four that compare an order within one text, which part 2 must pin to the
part that holds both anchors.

TODAY'S BEHAVIOUR, RECORDED AND NOT CHANGED: C-138, held by rows of the
new suite; four of its points are put to the Chairperson as Q-73.

HOW THE CTO REVIEWED IT. The patch (stable patch id
7acb04a985eb7a3e59299babee0a7fc476f2b865; 29 files, none under app/src;
built on 9f3cd98, applied on the commit of slice 36-29's first patch,
where the screen's file and the flow helper are the same). Read: the
suite's rules of the key, the refusal and the record, the changed lines
of the older suites, the evidence's account of the scenarios, and onSend
itself for the findings. The record taken again by the CTO on a bare
9f3cd98 tree with the patch's tools: the same file (sha256
edc896b0c4c9777580da0c20039662163430f273f2221df1d86d03014f65cd9d). Own
mutants of the screen, run on 2027-01-02: 16 of 16 caught by named
lines, 14 of check-send-flow (no spending limits for a token or an NFT
send, the passkey's override given to every send, a refused device
prompt going on, a token or a Solana send losing its sender, a stage
gone or run for the wrong source, an endpoint that cannot be read
letting the send through, the quote kept after the endpoint changed, the
passkey's operation not remembered, a quote made for the wrong chain,
without its options or pinned to the wrong address) and two through the
new read of an older suite (check-nfts, check-pending). The whole
offline runner on the tree to be committed
(acc551ec2d7508fa68a025c659a7c7db18e4dba8), in an isolated worktree, on
2026-12-29: 15:47:15 to 15:58:40 UTC, ALL GREEN (engine 1,833 passed;
app 22,368 passed across 116 suites, 2 live-only skipped; repo suites
3,693 across 21; engine types 0 errors; 151 steps passed, 0 failed, 2
skipped; 684.4 s). The tree was the same before and after the run, with
no stray file. The app count grows by the 373 checks of the new suite,
and every older suite keeps its count. That worktree was emptied by the
system's cleanup of the temporary folder during a pause of three days
(p36-cto-41, point 9); the patch applied again on the tip in two fresh
worktrees gives the same tree, and the mutants ran there. The staged
secret scan clean (29 files); the search for the matter kept private
gives 0.

NOT ESTABLISHED: everything runs under Node with stand-ins for the
wallet, the networks, the bundler and the paymasters; nothing on a
device. The stand-in of signWith follows the wallet's as the builder
read it (the CTO read that the refusal of a changed account needs the
seed, app/src/wallet/accounts.ts, deriveSignerFor). PART 2, the split,
is not begun; its cut is in p36-cto-41.

### p36-cto-41 (2026-12-29 and 2027-01-02): the CTO's decisions between the fifteenth push and the next

1. SLICE 36-30 (Send's flow apart from its layout) IS CUT IN TWO, at the
   proposal of the builder of the flows, who measured the screen on
   9f3cd98: app/src/screens/SendScreen.tsx has 3,215 lines, of which
   about 1,900 are handlers, against about 1,100 for the largest flow
   separated so far; 66 marked wiring pins in 23 suites name the file.
   PART 1, "checks first", changes no file under app/src: every read of
   the file in the older suites reads the Send screen's parts, the
   scenarios and their record are taken on the unsplit screen, and the
   rules (the order of the gates per family and source, no key before
   the device prompt) are held with mutants. PART 2, the split itself,
   is planned by family (Bitcoin, Dogecoin and Solana first, then the
   EVM regular account, then the smart account and the passkey), each
   patch held to part 1's record; it is not begun before part 1 is
   committed. The CTO's reason: about 1,900 lines of handlers that move
   funds are more than one review should carry.

2. SLICE 36-29 (one test mode, H-28): THE PLAN IS WRITTEN AND PATCH A IS
   ORDERED, BUILT AND COMMITTED (p36-s29a); NOTHING A USER CAN REACH IS
   CHANGED YET. The builder of the reads wrote the plan read-only
   (.local/p36/plan-36-29.md, 897 lines, kept outside the repository).
   Its core: the three stored switches stay the one source of every
   chain's network, so that every read is unchanged and an older build
   reads the networks the mode wrote; a new stored field holds the
   answer (absent, later, on, off); the mode in effect is "on" or "off"
   only when the stored switches agree with the answer. The points H-28
   does not settle, decided by the CTO: the answer is one for the
   device, as the switches are today; a new install is asked too, the
   first time a wallet is open, and the first-run screens are not
   touched; "Decide later" is allowed, is recorded, and a dismissal
   counts as it; "on" keeps an EVM test network already chosen and
   starts on Ethereum Sepolia only from a main network; "off" keeps a
   main network the user added; after an answer the choice of the EVM
   network never changes between test and main except through the mode;
   in test mode Dogecoin resolves to no endpoint, and Receive, Activity
   and Portfolio say that it has no test network; the answer is a field
   of the same record, and a second question after a downgrade on the
   development device is accepted; the question is not shown over a
   record that cannot be read (C-137); Home's Dogecoin card is changed
   within this slice, in its second patch, because H-28's own words say
   what the card shows, and the cut (H-27) moves the redesign of Home
   and not this card's content. The words go to the reviewers with the
   second patch.

3. ONE CORRECTION TO THAT PLAN, the CTO's: the plan had the choice of
   the EVM network refuse a change between test and main already before
   the answer. In the first patch that would have been visible (today's
   Settings → Networks goes from Ethereum Sepolia to "Off (mainnet)" and
   back, and docs/DEMO.md walks it) with no screen yet to give the
   answer. PATCH A (the store and the rules: the field, the mode in
   effect, the read that tells an absent record from an unreadable one,
   the fallback of a removed custom network, Dogecoin's endpoint, a new
   suite with a record of every stored state taken first on the tree
   before) therefore leaves every behaviour reachable today as it is;
   the refusal comes with the second patch, with the screen that offers
   the two answers. The second patch is not ordered.

4. PUT TO THE CHAIRPERSON, none blocking: Q-71 (which answer a pass may
   give on the emulator's real wallet; until then "Decide later" only)
   and Q-72 (whether the app should say when its settings could not be
   read, C-137).

5. SLICE 36-32, THE WALLET HANDLE, four points of its builder decided: a
   regular account's renewal approval whose simulation failed draws no
   "Details" rather than an empty one, on that view only; the line of a
   revoke is folded, because it grants nothing and the summary says that
   the approval is removed (the rule of p36-cto-40 covers a line that
   grants an allowance); the facts helper may write the call lines and
   the note as the texts their real components draw, shown at the
   hand-back to come from the tree's components; a comment moved.
   Staking was rebased first and handed back alone (p36-s32-staking);
   the wallet handle follows it.

6. PART 2 OF SLICE 36-30 IS CUT BY LAYER, NOT BY FAMILY (this replaces
   the cut of point 1). The builder of the flows reported, before
   beginning it, that the families do not separate: in onSend the
   compare of the endpoint, the one condition of the spending limits,
   the one device prompt, the "approved" stage and the catch are shared
   by every family, and every regular-account family signs inside one
   signWith callback; in the review and in Max the families are branches
   of one try block with a shared beginning and end. A cut by family
   would move the shared gates in its first patch and touch them again
   in the next. The CTO read onSend and agrees. The three patches, each
   held to the record of part 1: (1) onSend, with its gates, the prompt,
   the dispatch inside signWith and the catch, for all families at once
   (about 275 lines, the part the gate-order rows and the key mutants
   pin); (2) the quoting of the review and of Max (about 500 lines); (3)
   the state, the effects and the payment-request handlers, into the
   hook. The reason for a cut stays the same: no single review carries
   all the handlers that move funds. Part 2 is not begun before part 1
   is committed. Part 1 being committed on 2027-01-02, the first of the
   three patches (the send step alone, to be handed back as p36-s30b)
   was ordered on that day from the builder of the flows: the record of
   part 1 is neither re-recorded nor edited, nothing recorded under
   C-138 is repaired, the new file opens no key and imports nothing that
   can, every mutant of the suite still bites in the file that now holds
   its anchor, and no pin of an older suite is weakened. The two other
   patches are not ordered.

7. THE BRIDGE, the last patch of slice 36-32, IS ORDERED from the
   builder of the confirm pieces, on its Handle commit, under the
   conditions of the three screens before it; it runs one suite at a
   time, because a whole run of the CTO's was lost to load on this day
   (check-multisig-flow stopped at its 300 seconds while the CTO's own
   mutants ran beside it; the run alone was green). Since then the CTO
   runs nothing beside a whole run.

8. FOUR POINTS OF THE SEND SCREEN'S GATES ARE PUT TO THE CHAIRPERSON
   (Q-73, from C-138), none blocking; the title and the button that name
   the coin differently on Ethereum Sepolia are noted for the reviewers.

9. THE PAUSE AND THE TEMPORARY FOLDER (2027-01-02). The Chairperson
   asked for a pause on 2026-12-29 at about 15:50 UTC and gave the all
   clear on 2027-01-02 at about 01:35 UTC. In between, the system's
   daily cleanup of the temporary folder emptied the CTO's two review
   worktrees (their link to the repository and most of their files), as
   docs/agent-rules/VERIFY_AND_COMMIT.md warns after three idle days.
   Nothing was lost: the drafts, the logs and the verdict of the last
   whole run had been copied under .local/p36/ before the pause. On
   return the CTO saved the uncommitted Bridge work of the builder of
   the confirm pieces as a patch
   (.local/p36/slices/p36-s32-bridge-wip/), touched every file of the
   scratchpad as the rule says, and checked that Metro's worktree and
   the builder's had lost no file (no deleted file by git, Metro still
   listening on port 8081). The builder was told to make scratch commits
   and to keep its logs under .local/. Nothing on the emulator was
   touched.

### p36-s48 (2027-01-02): the Multisig record no longer holds the day it was taken (slice 36-48, a repair of slice 36-13's checks; commit 41977a9)

FOUND BY THE PRE-PUSH RUN. The whole offline runner in the main checkout
on eb20494, the run before the sixteenth push, was NOT GREEN
(2027-01-02, 02:03:06 to 02:16:46 UTC; engine 1,833 passed; app 22,256
passed and 112 failed across 116 suites; repo suites 3,693 across 21;
150 steps passed, 1 failed, 2 skipped; 819.0 s): check-multisig-flow
gave 346 passed and 112 failed. Nothing was pushed. Run alone in a
worktree that held the same tree, the suite gave the same 112 failures,
each a row "as recorded" whose drawn view differed from the record in
one place.

THE CAUSE. The Multisig screen's export buttons name their files with
the day: multisigExportFileName (app/src/wallet/multisig.ts) takes
`date: Date = new Date()` and writes its first ten characters as the
name's last part
("shiba-multisig-account_sepolia_0xca93-b33c_2026-12-29.json"). The
screen's table (app/scripts/multisig-trace.mjs) fixed the clock by
replacing Date.now() alone, which a Date made without arguments does not
read. The record of slice 36-13 (a65bf99) therefore held the day it was
taken, 2026-12-29, in 290 file names of 107 scenarios, and the suite
passed on that day only. The CI's run on 9f3cd98 was on that day and
green; every run from 2026-12-30 UTC on would have failed, on any
commit. The app is as it should be: a file exported today is named for
today. The fault was in the check.

WHY THE REVIEW MISSED IT. The CTO re-made the record of slice 36-13 on
the same day as its builder and found it byte for byte the same, which
shows that a record is reproducible on that day and nothing about
another day. The first whole run that was lost on 2026-12-29
(check-multisig-flow stopped at its 300 seconds while the CTO's mutants
ran beside it) was a different failure: on that day the suite passed
alone.

THE REPAIR, in the checks only (3 files; nothing under app/src). (1) THE
TABLE'S CLOCK (multisig-trace.mjs, withClock): during a run the global
Date is a stand-in that answers the world's instant for Date.now(), for
a Date made without arguments and for Date() called as a function; a
Date made from a value is made as ever, and the stand-in shares the real
prototype, so every Date stays an instance of Date; the Date found is
put back afterwards. (2) THE RECORD
(fixtures/multisig-trace-before.json): the 290 file names carry the day
of the table's clock, 2026-11-18 (NOW_MS = 1,795,000,000,000), in place
of 2026-12-29; 580 lines change and nothing else in them. (3) THREE NEW
CHECKS of check-multisig-flow: every exported file of the record is
named for the day of the table's clock and for no other; one scenario
that exports a file, run with the machine's clock forty days on, gives
its recorded trace; the machine's clock is put back afterwards.

THAT THE RECORD IS STILL THE UNSPLIT SCREEN'S. On a tree with the screen
as it was before slice 36-13 (a65bf99 with app/src of its parent and
without the two files the split added) and the repaired table, the CTO
took the record again with the suite's own `--record`: 196 scenarios,
and the file is byte for byte the record of a65bf99 with
`_2026-12-29.json` replaced by `_2026-11-18.json` (sha256
9b35d00785a9d2d53779261e4f7179b1377141fa8f9b22762d6b48d7c4279fb2). The
record of the tip is that of a65bf99 with the nine lines slice 36-27
changed, and is changed by the same replacement.

CHECKED BY THE CTO, who also built it (no second reading: three files of
checks, and the evidence below is of the kind a reviewer would ask for).
The suite: 461 passed, 0 failed (458 and the three new checks). Two
mutants, each restored: the clock leaving a Date made without arguments
to the machine, 113 FAIL lines, among them the forty-days row; the
record holding 2026-12-29 again, both new rows by name. The four other
suites that run this table or read its record (check-wallet-words 222,
check-lending 173, check-multisig 455, check-flow-trace 155): all
passed. Every other fixture was searched for a day near its recording:
the Wallet handle's record holds days its table's block times give, the
fourth-pass golden file holds days of its own inputs, and the seed of
the network-removal check holds stored timestamps that are input, not
compared with a clock; and every other suite passed in the run of
2027-01-02, on another day, month and year than its record was taken.
The whole offline runner on the tree to be committed
(81ffcadf6b6c75ef84aa76959298e73e7eb358e6), in an isolated worktree, on
2027-01-02: 02:26:41 to 02:39:25 UTC, ALL GREEN (engine 1,833 passed;
app 22,371 passed across 116 suites, 2 live-only skipped; repo suites
3,693 across 21; engine types 0 errors; 151 steps passed, 0 failed, 2
skipped; 764.2 s). The tree was the same before and after the run, with
no stray file. The app count grows by the three new checks. The secret
scan of the staged change: clean (3 files).

WHAT CHANGES IN THE REVIEW OF A RECORD. A record taken from a run is
searched for the day it was taken, and for the year, before it is
accepted; and a record is not called reproducible on the strength of a
second take on the same day alone. Six other tables (Bridge, Cold sign,
Wallet handle, network removal, the wallet provider, the connected-app
sheet) fix Date.now() alone as well, and the tables of Lend, Staking,
Send and Swap fix no clock; none of their records holds a day of the
machine today, but a later scenario could draw one. One clock for every
table is C-139.

### The sixteenth push of phase 36 (2027-01-02)

Under the same answer (H-05), the CTO pushed `9f3cd98..6868ca0` at 03:02
UTC on 2027-01-02: eight commits, 81dd425 (slice 36-27c), 505f998 and
d111a50 (Lend and Staking of slice 36-32), bfb0992 (the first patch of
slice 36-29), a85e94a (part 1 of slice 36-30), eb20494 (the records of
the fifteenth push and of the five), 41977a9 (the repair 36-48) and
6868ca0 (its records). A FIRST RUN BEFORE THE PUSH, on eb20494, WAS NOT
GREEN and nothing was pushed on it: check-multisig-flow failed for the
day its record held, which the repair 36-48 closed (p36-s48). The checks
before the push, all on 6868ca0: the whole offline runner in the main
checkout, read before the push, ALL GREEN in one run (02:50:34 to
03:02:12 UTC; engine 1,833; app 22,371 across 116 suites, 2 live-only
skipped; repository suites 3,693 across 21; engine types 0 errors across
5 packages; 151 steps passed, 2 skipped; 697.5 s), the checkout clean
and at 6868ca0 before and after, nothing else of the CTO's running
beside it; the secret scan of each of the eight trees, clean (988, 995,
996, 998, 1,001, 1,001, 1,001 and 1,001 files, 7 binary files skipped in
each); the CTO's own search of the 25,835 added lines and the 597
message lines, with nothing found but lines looked at by kind: 356 lines
with a value of 64 hexadecimal digits, of which 183 are in the Send
record (the stand-in hashes of its table, 0x0e…, 0xe1…, 0x7a… and the
like, and call data), 163 in the Multisig record (lines of the record
already pushed, changed in the day of a file name alone), six SHA-256
values of children in the containers' record, one line each in the Lend
record and in the record of the test mode's states, two SHA-256 values
in this record, and one in a commit message (the Send record's); 356
lines with an address that has a long path: 324 in the record of the
test mode's states, all of the stand-in host node.example.org with a
chain's id as the path, and 32 in the Send record, all block-explorer
links to the table's stand-in transaction hashes (sepolia.etherscan.io,
sepolia.basescan.org and the stand-in explorer.example); two lines of
docs/DEMO.md that name the secrets folder's file and two of its key
names and no value; the search for the private matter of H-04, nothing;
no commit from before the rebuild of phase 34 reachable from main; one
stash entry, the held one (Q-13). The helper that makes these checks had
been lost with the temporary folder during the pause; its text was taken
again from the session's transcript and is kept under .local/helpers/
now. CI on 6868ca0: "completed, success", read at 03:20 UTC through the
public API (.local/helpers/ci-check.sh).

### p36-s30b (2027-01-02): the Send screen's send step in a file of its own (slice 36-30, part 2, first patch; commit ab257fe)

Built by the builder of the flows on a85e94a, as p36-cto-41 (point 6)
orders it: the first of three patches by layer. What the screen does is
unchanged, and the record of part 1 shows it.

THE MOVE. The body of the Send screen's onSend (the compare of the
quote's endpoint, the bundler's check of a smart-account quote, the
spending limits, the passkey's send, the device prompt, the "approved"
stage, the send inside the wallet's signWith, and the handler's error
handling; 273 lines) is now `sendStep(input, effects, step)` in the new
app/src/screens/send/send-flow.ts, one step for every family and source.
The screen's onSend is one call of it, handing in the screen's values at
the press (the quote, the address and the endpoint it was prepared for,
the route, the network profile, the smart-account bundle's ref and eight
more) and 44 effects (the wallet's signWith, the device prompt, the
senders, the spending gate, the state setters, the alert, the texts).
The layout, the review, Max, the state and the effects of the screen did
not move. THE CTO COMPARED THE TWO BODIES LINE FOR LINE: 273 lines
before and 273 after the two statements that unpack the input and the
effects, each line two columns to the left; 32 lines differ and every
one is a comment (ids of phases, slices and passes reworded). No line of
code differs.

NO KEY. send-flow.ts imports types only. A new row of check-send-flow
holds its import closure to the file itself (no package, no dynamic
load, none of the key vault's, the storage's, the device prompt's, the
imported keys' or the wallet provider's files), with five mutants. The
key is opened only inside the wallet's signWith, which the screen hands
in, after the device prompt, as before: the rows NO KEY BEFORE THE
DEVICE PROMPT of part 1 hold it on all 194 scenarios.

THE RECORD. fixtures/send-trace-before.json is not re-recorded and not
edited (the patch does not touch it); all 194 scenarios give their
recorded trace event for event. Nothing recorded under C-138 is
repaired: its rows TODAY'S BEHAVIOUR pass unchanged.

THE CHECKS THAT MOVED WITH IT. check-send-flow: 379 passed (373 and the
new row with its five mutants); each mutant's anchor must now be found
once in exactly one part of the screen, and a lost anchor stays a FAIL
line; 51 of its 66 mutants are planted in send-flow.ts, 11 in
SendScreen.tsx, 4 are rules of the helper or the table. Two mutants
could not be planted as before ("signWith given the active account's
address": the step knows no active address) and are planted where the
screen hands the quoted address to the step; the same scenarios catch
them. SIX OLDER SUITES read text or a function that moved (check-aa,
check-lending, check-pending, check-multisig, check-approvals,
check-device-prompts): each pin is pointed at the part that now holds
its anchor, the "order in one text" pins read the one part that holds
both anchors, and one row of check-aa is stricter (the screen's onSend
calls the step exactly once). Every suite keeps its count. The builder
planted one edit per changed pin, 19 in all, each caught.

CHECKED BY THE CTO. The private search of the patch: nothing. The patch
(stable id 7f6d4899d7123e1091a0e89e25d9a5d3d4c5ef92, 9 files) applies on
6868ca0 unchanged. The CTO read the screen's new call, the new file's
head and the changes of the six older suites. Singly on the tree to be
committed: check-send-flow 379, check-aa 578, check-lending 173,
check-pending 491, check-multisig 455, check-approvals 410,
check-device-prompts 41, all passed. OWN MUTANTS: 27 of 27 caught by
named lines, the 16 of part 1 planted where their lines now are and 11
new ones in the screen's call of the step (a device prompt handed in
that always approves, spending limits that always allow, the two result
setters in place of one another, the stage function not handed on, the
endpoint of the moment handed as the quote's, the coin sender handed as
the token sender, an endpoint read that answers nothing, an accepted
spend not recorded, a sent operation not remembered, the NFT cache not
invalidated, the minimum-fee rehearsal not consumed). THE WHOLE OFFLINE
RUNNER on the tree (37da18a2912659345b7494a8c5c4a2324b065e14) in an
isolated worktree on 2027-01-02: 03:38:07 to 03:49:04 UTC, ALL GREEN
(engine 1,833; app 22,377 across 116 suites, 2 live-only skipped; repo
3,693 across 21; 151 steps passed, 2 skipped; 656.6 s), the tree the
same before and after, no stray file. The app count grows by the six
checks of check-send-flow; the tree committed on main is the same tree.
The secret scan of the staged change: clean (9 files).

NOT ESTABLISHED. Nothing was run on a device (C-106): what the screen
does is held by the Node record of 194 scenarios with stand-ins. The 44
effects are handed in by name; a wrong one handed in is caught where a
scenario reaches it (the CTO's eleven hand-off mutants were), not by a
type alone. The two other patches of the split (the quoting of the
review and of Max; the state, the effects and the payment-request
handlers) are not ordered with this entry.

### p36-s32-handle (2027-01-02): Handle's reviews on the one confirm layout (slice 36-32, fourth patch; commit a3e7e74)

Built by the builder of the confirm pieces on 6868ca0. The two review
steps of the Wallet handle screen (a transaction of the regular account,
and the smart account's operation) are laid out as the one confirm
layout of H-28, as Lend's and Staking's were. What the screen does is
unchanged: every step, argument, button and alert of the 128 scenarios
recorded before is the record's, and two scenarios are added (a fee of
more than six significant digits; the pre-flight simulation of a
renewal's approval failing).

ABOVE THE FOLD. The network badge and the title; the new summary
sentence, one per kind of step (in the record, for example, "You
register shibatrace.eth for 28 days and pay exactly 0.613701 USDC, from
your regular account (Main account)."; a USDC amount is written with all
six decimal places); directly under it EVERY CALL LINE THAT GIVES THE
ENS REGISTRAR AN ALLOWANCE, numbered as among all the step's lines,
naming the spender and the exact amount; the sentence of a renewal batch
that says the operation also approves the registrar; the row of the
name's owner; the fee, by the fee row of slice 36-31 (six significant
digits, rounded up only, the exact figure one press away; a sponsored
operation's row says 0, as before); a smart account's deposit note
directly under its fee; the imported-key notice; the note about the
secret of a commitment; the balance-change preview, the risk warnings,
the spending-limit notice and the warning of a failed simulation.

FOLDED UNDER "DETAILS", each as it was drawn: the note that says how
many transactions or calls a preparation has, the other call lines
(selectable and spoken as before) and the sentence that a pre-flight or
a simulation passed. Nothing that asks for an action or names a risk is
folded, and no line that was a warning. A step with nothing to fold
draws no empty "Details".

NEW IN app/src. screens/handle/handle-summary.ts (the summary sentence,
and the positions of the approval lines among a step's call lines, which
follow the fixed order of handleCallLines in wallet/handle.ts), an
`only` option of CallLines in HandleViews.tsx, nine entries in each
string table ('confirm.summary.handle.*'; the Spanish ones are
unreviewed drafts, H-02).

THE CHECKS. check-confirm-layout: 93 checks (59 before), its rules of
order, warnings, fold, summary and record now run over Handle too;
Handle adds the approval lines above the fold FOUND BY THEIR CALLDATA,
not by their position, the secret note and the batch sentence above
"Details", the fee handed to the fee row in base units, and every fee
equal to the figure the record held before. Two of its rules DRAW THE
SCREEN'S REAL CallLines AND Note from HandleViews.tsx with the props of
every review view, because the flow table records those components by
their props only. Its mutants are now 55 (35 before). check-handle-flow:
401 passed (399 before), 130 scenarios, and the --re-record and
--add-scenarios modes of flow-rerecord.mjs. Fixtures re-made by their
own commands: handle-trace-before.json (two scenarios added on the
screen before the patch, then 101 views drawn differently and no step
changed), confirm-figures-before.json, i18n-english-snapshot.json
(additions only), ui-pieces-before.json, ui-containers-before.json.
check-handle (265) and check-i18n (512) keep their counts with their
pins pointed at the new places.

THE FIRST HAND-BACK WENT BACK. The CTO's own mutants on the first
version (stable patch id 9f0d795c…) left one uncaught: CallLines drawing
every line but the ones it is told to draw. The flow table sees that
component's props, not what it draws, so the rule "the approval line is
above the fold" passed while the screen would have shown the wrong
lines. The builder added the two rules that draw the real components,
with five mutants; the patch that is committed (stable patch id
e4181ae659e3173f7451144522562420e154fd7a) differs from the first in
check-confirm-layout.mjs alone.

CHECKED BY THE CTO. The private search of the patch: nothing. Read: the
changes of HandleScreen.tsx, HandleViews.tsx, handle-summary.ts and the
string tables, every Handle rule of the layout suite, and the order of
handleCallLines in wallet/handle.ts that the positions rest on. The five
fixtures re-made by the CTO with their commands: byte for byte the
patch's. No record holds the day it was made (the dates in them are
fixed times of the table's world; searched). Singly:
check-confirm-layout 93, check-handle-flow 401, check-handle 265,
check-i18n 512, check-confirm-pieces 84, check-sheet-a11y 105, all
passed; check-ui-pieces and check-ui-containers pass. OWN MUTANTS: 26 of
26 caught by named lines, among them the one above and two more of its
kind (the line after each one drawn; a drawn line no longer selectable).
Two are held by a source pin or by check-ui-pieces and not by the
layout's rules (the sentence of a passed pre-flight; the sponsored row's
0): accepted as they are. The patch applies on ab257fe, with which it
shares no file. THE WHOLE OFFLINE RUNNER on the tree
(d104d0c13952f4d99a26836a1b435c559b5f5e69) in an isolated worktree on
2027-01-02, 04:15:53 to 04:32:42 UTC, with three jobs: ALL GREEN (engine
1,833; app 22,413 across 116 suites, 2 live-only skipped; repo 3,693
across 21; 151 steps passed, 2 skipped; 1,008.2 s), the tree the same
before and after, no stray file; the tree committed on main is the same
tree. The app count grows by the 34 checks of check-confirm-layout and
the two of check-handle-flow. A FIRST WHOLE RUN ON THE SAME TREE WAS NOT
GREEN (03:57:59 to 04:13:45 UTC, four jobs, beside two builders' suites
and a type check): check-send-flow, which the patch does not touch, was
killed at the runner's limit of 300 s; no check failed; nothing was
committed on it. In the green run check-send-flow took 259.0 s and
check-confirm-layout 296.5 s, 3.5 s from the limit (alone on the machine
it takes 90 s): C-141, and the orders of p36-cto-42. The secret scan of
the staged change: clean (17 files).

NOT ESTABLISHED. Nothing was run on a device, and no reviewer has read
the new layout or the nine sentences on a screen (C-106). The positions
of the approval lines rest on the order of handleCallLines; a change of
that order is caught by the rule that finds the approvals by calldata,
which was shown by mutants and not on a changed wallet/handle.ts.

### p36-cto-42 (2027-01-02): a finding on the network at the press, and the CTO's decisions between the sixteenth push and the next

1. A FINDING, NOT REPAIRED AND PUT TO THE CHAIRPERSON: THE NETWORK A
   QUOTE WAS MADE FOR IS NOT COMPARED AT THE PRESS (C-140, Q-74). It is
   today's behaviour on main and was made by no slice of this phase. HOW
   IT WAS FOUND: the builder of the confirm pieces, finishing the
   Bridge's patch of slice 36-32, added to the Bridge's table a scenario
   in which the active EVM network changes while a confirm is open, ran
   it on the screen before its patch, saw that the regular account's
   Send and Approve are not refused when both networks answer at one
   endpoint address, stopped and reported. THE CTO READ
   app/src/config/networks.ts (an override is stored under the active
   network's own chain id and saved after a check of its form alone),
   quoteEndpointChange in app/src/wallet/send.ts (two addresses
   compared, nothing else) and the Bridge's flow, and found the same
   shape as C-138, point 2, on Send.

2. WHAT THE CTO DID WITH IT. (i) The builder was told to keep its
   scenarios as rows named TODAY'S BEHAVIOUR and to repair nothing: a
   layout slice does not change what a press does. (ii) Under H-32 an
   expert reviewer (a fresh agent, read-only) surveyed every screen that
   signs on an EVM network, from the source and the recorded fixtures,
   with file and line for each statement; its report is kept outside the
   repository (.local/p36/survey-network-at-press.md). (iii) The
   survey's gravest result was an inference, so a second agent was asked
   to show it or refute it under Node with stand-ins, in a review
   worktree, changing no tracked file; its two scripts, their logs and
   its account are kept outside the repository
   (.local/p36/network-at-press-demo/), and the CTO read the logs and
   checked that the worktree was left as it was. (iv) The CTO itself
   read sendAa (app/src/wallet/aa.ts) and the Guardians screen's setup
   and press. (v) Nothing is repaired: each repair changes a flow that
   moves funds or handles keys, so it is asked first (Q-74, with the
   CTO's recommendation).

3. WHAT THE SURVEY FOUND, by the source. REFUSED WHENEVER THE NETWORK
   DIFFERS: the connected-app sheet alone (the request's chain is
   compared with the active one after the device prompt, and the quote
   is made again on a change). THE CONFIRM CANNOT OUTLIVE A CHANGE: Lend
   and the wallet handle (one network each, a guard replaces the
   screen), Approvals (reset to the list), Multisig's submit (the
   selected record is listed per network), Send with a token or an NFT,
   the Bridge's mint and delivery panels; in most of them the quote is
   kept and returns when the user switches back. REFUSED ONLY WHEN THE
   ENDPOINT'S ADDRESS DIFFERS: Send with the network's coin or a smart
   account, the Bridge's regular Approve and Send, Swap and Staking from
   a regular account, a session's direct revoke, Upgrade account (which
   also reads the node's chain id again at its send), Cold sign. There
   the signed transaction is the reviewed one, because it carries the
   quote's chain id, and the spending-limit chain, the explorer link and
   the note are the new network's; no two built-in networks share a
   default address (six networks, 18 addresses, all distinct), so it
   needs one override saved for two networks. SOMETHING ELSE: the smart
   account's press on the Bridge and on Staking does nothing and says
   nothing; a session's install goes out as reviewed and its record and
   key entry are stored under the new network; Upgrade account writes
   the account type into the new network's configuration; Pending's
   speed-up and cancel match a draft by nonce alone, which leaves a
   short window; and, the gravest, on Swap's smart-account path and on
   Guardians, Inheritance, Owner rotation and the passkey's add and
   remove the bundle follows the live network while the quote carries no
   chain id. Every quote, when it is PREPARED, reads the node's chain id
   and refuses a mismatch; at the SEND only the upgrade reads it again.

4. WHAT THE DEMONSTRATION SHOWED, under Node with stand-ins and no
   further. THE WALLET LAYER: two bundles made by the function the
   screens call, for Ethereum Sepolia and for Base Sepolia, the same
   owner; a quote from prepareAaCalls on Sepolia for one plain call; the
   quote handed to the real sendAa with the Base Sepolia bundle. Both
   bundles give the same account address for the Kernel factory account
   (the engine's CREATE2 prediction takes no chain id) and for the
   EIP-7702 account (the owner's own address), so the one sender check
   passes. For the Kernel account, with different node addresses and
   with one: sendAa resolved, only the Base Sepolia bundler stand-in
   received the operation, its call data decodes to the call quoted on
   Sepolia, its signature recovers the owner over the hash for chain
   84532 and not over the one for 11155111, and the pending record is
   under eip155:84532. For the EIP-7702 account the same in three runs,
   and in the run where the account was delegated on neither network an
   authorization for Base Sepolia was signed as well, the quote that
   announced the upgrade having been prepared on Sepolia. TWO REFUSALS,
   both EIP-7702: delegated on the first network and not on the second
   ("the upgrade was not shown when it was reviewed",
   app/src/wallet/aa-client.ts), and one node address for both networks
   with an authorization to sign ("Node chain id 11155111 does not match
   the configured chain id 84532", the engine's kernel-account.ts). The
   controls, sent with the bundle they were quoted with, signed for
   11155111. THE SWAP SCREEN, in a scratch copy of its table with the
   real smart-account functions: a swap quoted on Sepolia, the
   preference changed to Base Sepolia, the session rebuilt by the
   screen's effect, the confirm still open with the same button; at the
   press the one compare was the live bundle's address against the live
   endpoint's; the fee-floor check went to the new bundler and the
   estimate before the prompt to the old network (it is bound to the
   quote's own bundle); the spending limits were asked for eip155:84532;
   the device prompt was asked; sendAa was handed the rebuilt bundle and
   the old quote; the Base Sepolia bundler stand-in received the
   operation, signed for 84532, with the 0x call quoted on Sepolia. The
   same with different endpoint addresses and with one.

5. WHAT IS NOT ESTABLISHED ABOUT IT. What a real bundler and a real node
   of the second network do with such an operation: the stand-in bundler
   gives fixed gas limits for anything and accepts everything, so the
   estimate at the send and the submission passed by construction, and
   that is the demonstration's chief limit. The Guardians, Inheritance,
   Owner rotation and passkey screens on a run: they have no flow table,
   only the send function they share was run, and their recovery and
   passkey lookups by chain were not. SimpleAccount, a recovered Kernel
   account, the passkey signer, sponsored and USDC-fee operations,
   multi-signature. Whether the interim session the Swap screen builds
   during the change could be the one in use at a press. Anything on a
   device. Nothing of this is known to have happened; the user must
   change the network themselves with a confirm open; the app is on test
   networks only.

6. THE CTO'S RECOMMENDATION (Q-74): yes to comparing the quote's network
   at every press, and first of all for smart accounts, at the one place
   every screen shares (the quote keeps its chain; the send refuses a
   session of another chain before anything is signed), as a repair
   slice of its own, shown by a check that fails today and by mutants,
   before phase 37 installs anything on a smart account. The CTO's
   reason: an operation signed for a network other than the one reviewed
   is a fault of the kind the confirm exists to prevent, whatever a
   bundler would do with it. The regular-account compare, the screens
   without any check and what is stored after a send follow as a second
   slice, with Q-73.

7. HANDLE WENT BACK ONCE, and two of the CTO's mutants are accepted as
   held outside the layout's rules (p36-s32-handle): the sentence of a
   passed pre-flight by a source pin of check-handle, the sponsored
   row's 0 by check-ui-pieces.

8. THE SECOND PATCH OF THE SPLIT OF SEND IS ORDERED from the builder of
   the flows, on ab257fe (working name p36-s30c): the quoting of the
   review and of Max, under the first patch's conditions, and with
   mutants of the hand-off, since the first patch showed that a type
   alone does not catch a wrong effect handed in. The third patch is not
   ordered.

9. THE REPAIR 36-48 WAS BUILT BY THE CTO ITSELF and read by nobody else
   (p36-s48). It changes checks only, and its entry holds the evidence a
   reviewer would have asked for (the record taken again on the screen
   before slice 36-13, two mutants, the whole run). It is said here
   because the phase's habit is a builder and a reviewer apart.

10. TWO THINGS SAID WRONGLY IN CHAT AND CORRECTED THERE: "about sixty
    effects" for the send step's hand-off (counted: 44 effects and 14
    values), and the first wording of the finding above, which named
    only the Bridge and the case of one endpoint address before the
    survey widened it.

11. A WHOLE RUN THAT WAS NOT GREEN, AND WHAT IT SHOWED (C-141). The CTO
    started the whole run on the wallet handle's tree while two builders
    were running suites one at a time and a type check in their own
    worktrees, which the CTO had allowed. check-send-flow was killed at
    the runner's limit of 300 s and the run was not green; no check
    failed. Nothing was committed on it. The suite takes 216 s to 244 s
    in a quiet whole run, which is too near the limit whoever else is
    running: the builder of the flows is ordered to bring it under about
    120 s a suite, with no check lost, before the second patch of Send's
    split (working name p36-s30t), and was asked to start no suite while
    the run was made again. The limit is not raised. THE RUN MADE AGAIN,
    with three jobs, was all green (p36-s32-handle), and showed a second
    suite at the edge: check-confirm-layout at 296.5 s, 3.5 s from being
    killed, with Handle's 34 checks and 20 mutants in it (90 s alone).
    So: Handle is committed, since its run is green and its tree is the
    run's; the builder of the confirm pieces is ordered to split
    check-confirm-layout by screen, at most about 60 s a suite alone,
    with no check lost (working name p36-s32t), BEFORE the Bridge's
    patch, which it rebases on the split; and THE CTO PUSHES NOTHING
    until both splits are in, because CI sets no scale and a suite this
    near its limit could turn main red there. Why the machine was slower
    on this day than on the day before (whole runs of 656 s to 1,008 s)
    the CTO did not establish; a language server of the editor was
    holding one core throughout, which is the Chairperson's program and
    was not touched.

12. THE BRIDGE'S PATCH IS HANDED BACK AND READ, NOT YET REVIEWED (the
    last patch of slice 36-32). The CTO read the whole change of
    BridgeScreen.tsx, the new bridge-summary.ts and the change of
    app/src/wallet/bridge.ts (additive: a fee's figure in base units
    beside its text; no quote or send function touched) and found
    nothing to send back: nothing that warns or asks is folded, the
    amount that leaves is not shortened, no flow file is in the patch.
    Its table holds six scenarios of a network changed on an open
    confirm as rows named TODAY'S BEHAVIOUR (C-140), the refused branch
    with another endpoint address among them, and the builder showed by
    a probe that the smart account's silent press is a missing session.
    The fixtures re-made, the CTO's own mutants (34 are written) and the
    whole run wait for the rebased patch.

### p36-s32t (2027-01-02): the confirm layout's checks divided by screen (slice 36-32t, checks only; commit 02dba3d)

Built by the builder of the confirm pieces on a3e7e74, as C-141 orders
it. Nothing under app/src changes. check-confirm-layout.mjs had grown to
93 checks and 55 mutants and took 296.5 s inside the whole run of 04:15
UTC, against the runner's limit of 300 s.

THE SPLIT. confirm-layout-kit.mjs (a helper) holds what every screen of
the layout shares: the tree a run reads with a mutant's texts in place,
the review views, the rules of order, warnings, fold, summary, approval
line, record and figures, the planting of a mutant, and the run of one
suite. confirm-layout-lend.mjs, confirm-layout-staking.mjs and
confirm-layout-handle.mjs (helpers) each hold one screen's definition:
its rules, its mutants and the suites that plant them. A definition may
name several suites, so that a screen whose flow table is slow can
spread its mutants; the Bridge's patch uses that.
check-confirm-layout.mjs keeps the shared parts (the phrase for the
paying account, a row folded under "Details", the re-record mode) with
their 7 mutants: 12 checks. check-confirm-layout-lend.mjs (27 checks, 15
mutants), check-confirm-layout-staking.mjs (25, 13) and
check-confirm-layout-handle.mjs (36, 20) are new.

NO CHECK LOST. 100 checks against 93. THE CTO COMPARED THE ROWS BY NAME:
every one of the 93 is printed under the same name by exactly one suite,
except "every rule is named by at least one mutant, and every mutant
names rules that exist", which each of the four suites now makes for its
own rules; the four new checks hold that every mutant of a definition is
planted by exactly one of its suites, each a file that exists. The 55
mutants are the same 55; the builder ran each one alone before and
after, and each fails the same rules.

ONE CHANGE OF HOW THE SUITES WORK. A tree whose mutant changes none of a
screen's own files is given the flow-table runs of the tree on disk
instead of running the table again. The CTO read the suite before: it
handed the table only the screen's files of a tree, and for such a tree
it ran the unchanged table, so the runs are the same. The rules read the
runs and do not change them.

TIMES. Alone, without the runner's offline guard, measured by the CTO:
87.9 s before; 0.9 s, 19.6 s, 15.9 s and 41.7 s after. Inside the whole
run below: 1.2 s, 76.1 s, 59.3 s and 109.6 s.

CHECKED BY THE CTO. The private search of the patch: nothing; no date
added. The patch (stable id 4656537226e7654c8b36842e64fa75ce78ab81ce, 10
files) applies on 3d6900a unchanged. The CTO read the kit and the shared
suite whole. OWN MUTANTS: 24, planted in the kit and in the definitions;
17 caught by named lines. Of the 7 not caught, one is without effect
while each suite runs one screen (the runs on disk kept under one key
for every screen). The other six each blind ONE CONDITION inside a
shared rule (a warning folded under "Details"; more or fewer than one
"Details"; "Details" handed more than its items; the summary naming the
network of the badge; the approval line folded; a view of the record
before left without its fee row), and no suite fails, because another
condition of the same rule or a neighbouring rule catches every mutant
of today. THE SAME SIX ARE NOT CAUGHT ON THE UNSPLIT SUITE OF 3d6900a
EITHER (planted there by the CTO: 0 of 6), so the split lost nothing;
the gap is older. A follow-up is ordered (p36-cto-43). THE WHOLE OFFLINE
RUNNER on the tree (f94ea77dbdd6824b119a7f03990b82ae5fedd368) in an
isolated worktree on 2027-01-02: 06:12:41 to 06:26:02 UTC, three jobs,
ALL GREEN (engine 1,833; app 22,420 across 119 suites, 2 live-only
skipped; repo 3,693 across 21; 154 steps passed, 2 skipped; 800.6 s),
the tree the same before and after, no stray file. The tree committed on
main is the same tree. The secret scan of the staged change was clean
(10 files).

NOT ESTABLISHED. Whether each condition of each shared rule is held by
itself: six are shown above not to be. What CI's machines take for these
suites.

### p36-s30t (2027-01-02): the Send flow's checks divided in three suites (slice 36-30t, checks only; commit e9b1528)

Built by the builder of the flows on ab257fe, as C-141 orders it.
Nothing under app/src, no fixture and no record changes.
check-send-flow.mjs (379 checks) took 216 s to 259 s inside whole runs
and was killed at 300 s in the run of 03:57 UTC.

THE SPLIT. check-send-flow.mjs (322 checks) keeps the rules of the
helper, every scenario as recorded, NO KEY BEFORE THE DEVICE PROMPT, A
REFUSAL ENDS THE SEND, the order of the gates for every family, the
TODAY'S BEHAVIOUR rows, the world's values and the send step's import
closure, with their own mutants; its --record mode is unchanged.
check-send-flow-mutants.mjs (47 checks, new) plants the 18 gate mutants,
the 2 refusal mutants and the 25 mutants the record catches.
check-send-flow-key-mutants.mjs (20 checks, new) plants the 12 key
mutants. send-flow-rules.mjs (a helper, new) holds what the three share.

NO CHECK LOST. 389 checks against 379. THE CTO COMPARED THE ROWS BY
NAME: 379 before, none lost, none doubled, none failing, ten new. The
CTO looked for every removed line of the suite among the added lines: of
359 removed lines of code, the 39 not found are definitions that became
exports and the lines of the three changes the builder named.

ONE CHANGE OF METHOD. A key mutant was run on all 194 scenarios and is
now run on the 62 that send. The verdict before read the other 132 only
for a send step that does not load. The new suite holds as checks, with
mutants of their own, why the 62 show that as well: every key mutant is
planted in send-flow.ts only and leaves its imports as they are; a send
step that does not load stops every one of the 194 scenarios at its
load; a key mutant that does not load is a FAIL line; the 62 are exactly
the record's scenarios that call a send. The builder ran the 12 key
mutants both ways: the same verdict, the same first hit and the same
problem lines. The CTO read the verdict and the rows.

TIMES. Alone, without the runner's offline guard, measured by the CTO:
71.6 s before; 8.1 s, 12.4 s and 28.1 s after. Inside the whole run
below: 19.0 s, 27.4 s and 77.4 s.

CHECKED BY THE CTO. The private search of the patch: nothing; no date
added. The patch (stable id 85fe278b493072043b8d4be8455d90341a05f4aa, 6
files) applies on 02dba3d by a three-way merge of scripts/ci/suites.mjs.
OWN MUTANTS: the 27 of the screen and the send step, all 27 caught by
named lines on the split; 7 planted in the shared rules, 5 caught. THE 2
NOT CAUGHT blind the verdict of screenMutant itself: with one, a mutant
whose scenarios all ran as recorded counts as caught; with the other, a
mutant that does not load counts as caught. That line is unchanged since
part 1 (a85e94a), so the gap is older than the split. A follow-up is
ordered (p36-cto-43). THE WHOLE OFFLINE RUNNER on the tree
(267b6307eec2301201e9998a2968805aa2f0cafb) in an isolated worktree on
2027-01-02: 06:26:36 to 06:40:22 UTC, three jobs, ALL GREEN (engine
1,833; app 22,430 across 121 suites, 2 live-only skipped; repo 3,693
across 21; 156 steps passed, 2 skipped; 825.5 s), the tree the same
before and after, no stray file. The tree committed on main is the same
tree. The secret scan of the staged change was clean (6 files).

NOT ESTABLISHED. That the verdict of a gate mutant, a refusal mutant or
a record mutant refuses a mutant that changes nothing or does not load:
the two own mutants show it does not. What CI's machines take for these
suites.

### p36-s30c (2027-01-02): Max and Review of the Send screen in a file of their own (slice 36-30, part 2, second patch; commit 9e7b463)

Built by the builder of the flows on the tree of p36-s30t, as p36-cto-42
orders it: the second of three patches by layer. What the screen does is
unchanged, and the record of part 1 shows it.

THE MOVE. The bodies of the Send screen's onMax (183 lines) and onReview
(307 lines) are now `maxStep(input, effects)` and `reviewStep(input,
effects)` in the new app/src/screens/send/quote-flow.ts. The screen's
two handlers each call their step with the screen's values at the press
and its effects, named as the step names them. The layout, the state,
the effects and the payment-request handlers stay in the screen. THE CTO
COMPARED THE TWO BODIES LINE FOR LINE with an own script: 183 lines
against 183 and 307 against 307, each line two columns to the left; no
line of code differs; six comment lines differ, each the same sentence
without the phase or slice id it carried. The import of the type
MaxEvmReservation goes with the body that used it, and the Review is not
handed `decimals`, which its body never read.

NO KEY AND NO PROMPT. quote-flow.ts imports types only; it never signs
and never asks the device, which stay in send-flow.ts. A new row of
check-send-flow holds its import closure to the file itself, with six
mutants. The device prompt and the wallet's signWith are not handed to
it at all.

THE RECORD. fixtures/send-trace-before.json is not re-recorded and not
edited; all 194 scenarios give their recorded trace event for event.
Nothing recorded under C-138 is repaired.

THE CHECKS. check-send-flow 329 (7 more), check-send-flow-mutants 55 (8
more: mutants of the hand-off, each a wrong value of the right type
handed to a step and caught by the record), check-send-flow-key-mutants
20. check-aa (578), check-pending (491) and check-names (67) read the
moved lines where they are now; their counts are unchanged.

CHECKED BY THE CTO. The private search of the patch: nothing; no date
added. The patch (stable id fa9b6cbe9810dc2cf96e060cc503a4cb4467e6b5, 8
files) applies on e9b1528. The CTO read the screen's two calls. The six
suites singly, all passed with the counts above. OWN MUTANTS: 41 of 41
caught by named lines: the 27 of the first patch planted where their
lines now are, and 14 new ones in the screen's calls of the two steps (a
value or an effect handed wrongly, two handed in place of one another,
one left without effect). Two of the 41 were at first not planted, by a
fault of the CTO's own script (an anchor of one line was looked for
twice in the same file); the script was repaired and both are caught.
THE WHOLE OFFLINE RUNNER on the tree
(0654d787056f1706029420c2636640ca8ef470b1) in an isolated worktree on
2027-01-02: 06:40:46 to 06:53:41 UTC, three jobs, ALL GREEN (engine
1,833; app 22,445 across 121 suites, 2 live-only skipped; repo 3,693
across 21; 156 steps passed, 2 skipped; 773.9 s), the tree the same
before and after, no stray file. The tree committed on main is the same
tree. The secret scan of the staged change was clean (8 files).

NOT ESTABLISHED. Nothing was run on a device (C-106). The values and
effects are handed in by name; a wrong one handed in is caught where a
scenario reaches it, not by a type alone. The third patch of the split
(the state, the effects and the payment-request handlers) is not
ordered.

### p36-cto-43 (2027-01-02): the CTO's decisions after the two splits: the order of the commits, the offline guard, the Bridge returned once, two follow-ups ordered

1. THE ORDER OF THE COMMITS WAS CHANGED. The plan was the split of
   check-send-flow first. The unsplit check-confirm-layout had taken
   296.5 s of 300 s in the last whole run, and the whole run of the Send
   split's tree would have held it. The split of check-confirm-layout
   was therefore reviewed and committed first (02dba3d), in a run whose
   slowest suite was the unsplit check-send-flow at 208.3 s, then the
   split of check-send-flow (e9b1528), then the second patch of Send's
   split (9e7b463). Each of the three has a whole run of its own tree,
   all green in one run each.

2. BOTH SPLITS OF C-141 ARE IN, AND THE PUSH IS NO LONGER HELD BY THEM.
   The slowest suites inside the whole run of 9e7b463's tree:
   check-ui-containers 133.7 s, check-confirm-layout-handle 113.0 s,
   check-multisig-flow 92.1 s, check-wallet-words 86.1 s,
   check-confirm-layout-lend 74.0 s, check-send-flow-key-mutants 70.3 s.
   None is near 300 s.

3. WHY A SUITE IS SLOWER INSIDE THE RUNNER: THE OFFLINE GUARD, MOSTLY.
   C-141 said the CTO had not got to the bottom of it. The builder of
   the confirm pieces measured check-ui-containers alone: 40.4 s plain
   and 101.4 s with the runner's offline guard loaded
   (scripts/ci/offline-guard.mjs, preloaded for every app suite), the
   extra time almost all system time; it counted 550,928 calls of
   existsSync and 329,545 of statSync in one plain run, and read that
   the guard checks the real place of the path of every such call. THE
   CTO MEASURED ONE SUITE ITSELF, back to back on the same tree:
   check-confirm-layout-handle 94.7 s through the runner with that one
   suite, 46 s by node alone (two builders' suites were running beside
   both). So the guard about doubles such a suite; the rest of the
   difference inside a whole run is the other jobs. NOT ESTABLISHED BY
   THE CTO: the builder's count of calls and its reading of where they
   are made (app/scripts/source-query.mjs, a file-exists question with
   no cache; an overlay query not handing it to its base). The builder's
   estimate, not measured: answering each path's question once per run
   would bring the guarded time near the plain time. That would be a
   change to a helper every source-reading suite shares, so it is a
   slice of its own with its own mutants, NOT BEGUN and not ordered; the
   guard itself is not to be weakened.

4. THE BRIDGE'S PATCH WAS RETURNED TO ITS BUILDER ONCE. Rebased on the
   split, it applies on 9e7b463; the CTO re-made its five fixtures by
   their own commands (each byte for byte the patch's), ran ten suites
   singly (all passed) and read the Bridge's rules and the kit's change
   whole: nothing in the screen, the wallet module, the strings or the
   rules needs changing. THE CTO'S 34 OWN MUTANTS: 27 caught by the
   Bridge's layout suite, 3 more by check-bridge. FOUR PATHS OF THE
   SCREEN ARE REACHED BY NO SCENARIO OF ITS TABLE: (i) a provider's fee
   whose figure has decimals other than 18 (Circle's fee in USDC has 6):
   a mutant that draws every such fee with 18 decimals is caught by no
   suite, and on a device it would show that fee a million million times
   too small; (ii) the sentence that the layer 1 data fee cannot be
   capped, on an OP-stack sending network: a mutant that does not draw
   it is caught by no suite; (iii) a sponsored operation's row and (iv)
   the bundler note of a smart account not deployed yet: mutants of them
   are caught only by the source record of check-ui-containers, which
   holds a container's text and not what is drawn. None of the four
   lines is wrong as written; two only moved, one was reshaped, one is
   new. The phase's rule is that a change meant to leave behaviour as it
   is shows it by the record and by mutants, and these are fee figures
   and sentences that name a risk on a screen that moves funds. ORDERED:
   scenarios added on the screen before the patch that reach the four
   paths, the rules widened to hold them, and a mutant for each. If a
   path turns out to be drawn differently by the patch, the builder
   stops and reports.

5. TWO FOLLOW-UPS, CHECKS ONLY, ARE ORDERED. (i) p36-s32u, by the
   builder of the confirm pieces, on top of the Bridge: each of the six
   conditions of the shared layout rules that no mutant shows by itself
   (p36-s32t) is given a mutant or rows of its own, and so is what the
   Bridge adds to the kit. (ii) p36-s30d, by the builder of the flows:
   rows that hold the verdict of a screen mutant (a mutant that changes
   nothing recorded, and one that does not load, are not counted as
   caught; p36-s30t). Both gaps are older than the splits and were found
   by the CTO's own mutants of the rules; they do not block the push,
   because no check of today is weaker than it was.

6. ONE MEASUREMENT OF THE BUILDER DIFFERED FROM THE CTO'S FIGURE AND WAS
   ACCEPTED AS GIVEN: check-confirm-layout alone took the builder 113.3
   s on a busier machine (the CTO measured 87.9 s and 90 s).

7. THE THIRD PATCH OF SEND'S SPLIT (the state, the effects and the
   payment-request handlers) IS NOT ORDERED YET. The Bridge's return and
   the two follow-ups come first, and after them the second patch of
   36-29 and the tones, as C-105 orders them.

### The seventeenth push of phase 36 (2027-01-02)

Under the same answer (H-05), the CTO pushed `6868ca0..f99d387` at 07:49
UTC on 2027-01-02: seven commits, ab257fe (the send step of slice 36-30
in a file of its own), a3e7e74 (Handle of slice 36-32), 3d6900a (the
records of the sixteenth push, of those two and of the finding C-140),
02dba3d and e9b1528 (the two splits of C-141), 9e7b463 (Max and Review
of slice 36-30 in a file of their own) and f99d387 (their records). The
push had been held until both splits were in (p36-cto-42), because the
whole run of 03:57 UTC had lost a suite to the runner's time limit. The
checks before the push, all on f99d387: the whole offline runner in the
main checkout, read before the push, ALL GREEN in one run (07:33:06 to
07:48:01 UTC, three jobs; engine 1,833; app 22,445 across 121 suites, 2
live-only skipped; repository suites 3,693 across 21; engine types 0
errors across 5 packages; 156 steps passed, 2 skipped; 894.2 s; the
slowest suite 159.0 s), the checkout clean and at f99d387 before and
after, nothing else of the CTO's running beside it (one builder was
running single suites); the secret scan of each of the seven trees,
clean (1,002, 1,003, 1,003, 1,010, 1,013, 1,014 and 1,014 files, 7
binary files skipped in each); the CTO's own search of the 5,688 added
lines and the 434 message lines, with nothing found but eight lines with
a value of 64 hexadecimal digits, looked at one by one: six lines of the
wallet handle's flow record that hold the table's stand-in transaction
hash (0x01 thirty-two times) and two SHA-256 values of children in the
containers' record; the search for the private matter of H-04, nothing;
no commit from before the rebuild of phase 34 reachable from main; one
stash entry, the held one (Q-13). CI on f99d387: "completed, success",
read at 08:09 UTC through the public API (.local/helpers/ci-check.sh).

### p36-s30d (2027-01-02): the verdicts of the Send flow's mutants held by rows of their own (checks only; commit cc3f182)

Built by the builder of the flows on 9e7b463, as p36-cto-43 (point 5)
orders it. Nothing under app/src, no record and no fixture changes.

WHAT IT CLOSES. The CTO's own mutants of p36-s30t had shown that the
line which counts a mutant of the screen as caught by the record could
be blinded with no suite failing: a mutant whose scenarios all ran as
recorded, and a mutant that does not load, would both have counted as
caught. The same was true, the builder found, of the verdicts of the
gate mutants and the refusal mutants.

THE CHANGE. The three verdicts (of a record mutant, in
send-flow-rules.mjs; of a gate mutant and of a refusal mutant, in
check-send-flow-mutants.mjs) now return their verdict, and the rows of
the mutants check what they return, under the same names. Each verdict
is judged on two made-up mutants of the send step that it must not count
as caught: a comment, which changes nothing any scenario records, and a
statement cut short, which does not load (six new rows). The key
mutants' verdict gains two rows for its other two conditions (no hit in
the family named; a key read moved for other families as well), and its
row on a mutant that does not load now judges that mutant for every
family, so that only the load condition refuses it. THE BUILDER SAID
PLAINLY that its report of p36-s30t was wrong on that row: it held the
outcome, not that one condition. The refusals' verdict has one
condition, not two: a mutant that does not load gives no event after a
refusal, and a row holds that it is not counted as caught.

NO CHECK LOST. 412 checks against 404 (329, 61 and 22). THE CTO COMPARED
THE ROWS BY NAME: none lost, none doubled, eight new, no FAIL line in a
green run.

CHECKED BY THE CTO. The private search of the patch: nothing; no date
and no phase or slice id added. The patch (stable id
bf18edc34bda9fc160fb31d82712501f27bb68ce, 3 files) applies on f99d387
unchanged; the CTO read it whole. OWN MUTANTS: 13 of 13 caught by named
lines: each of the eight conditions of the four verdicts taken out in
turn by the CTO's own edits, and the five rule mutants of p36-s30t that
were caught before. THE WHOLE OFFLINE RUNNER on the tree
(5fd5f9f5397927f94536e5c143a8499368425757) in an isolated worktree on
2027-01-02: 08:01:05 to 08:15:34 UTC, three jobs, ALL GREEN (engine
1,833; app 22,453 across 121 suites, 2 live-only skipped; repo 3,693
across 21; 156 steps passed, 2 skipped; 868.4 s; the three suites 17.5
s, 30.7 s and 82.5 s inside it), the tree the same before and after, no
stray file. The tree committed on main is the same tree. The secret scan
of the staged change was clean (3 files).

NOT ESTABLISHED. The times of the three suites on a quiet machine: alone
they took the CTO 10 s, 17 s and 39 s beside another builder's suites (8
s, 13 s and 29 s before the change on an earlier, quieter hour).

### p36-s32-bridge (2027-01-02): the Bridge's reviews on the one confirm
layout (slice 36-32, fifth and last patch; commit 55ae7d2)

Built by the builder of the confirm pieces, rebased by it on the split
of the layout's suites (on 9e7b463). The three review steps of the
Bridge screen (the approval, the regular account's confirm and the smart
account's operation) are laid out as the one confirm layout of H-28, as
Lend's, Staking's and the wallet handle's were, and the delivery and
mint panels hand their fee to the fee row. What the screen does is
unchanged: every step, argument, button and alert of the 142 scenarios
recorded before is the record's, and ten scenarios are added. WITH IT
SLICE 36-32 IS COMPLETE: its five patches are 4900028, 505f998, d111a50,
a3e7e74 and 55ae7d2.

ABOVE THE FOLD. The network badge and the route's header; the new
summary sentence ('You send {amount} from {source} on {network} to
{destination}, through {provider}.', the amount with every decimal
place; the approval step says what it allows and that nothing is bridged
yet); the line on the approval, or on the pool's lack of one; the fees
and totals; the row of what leaves the account for the bridge, never
shortened; a smart account's deposit note directly under its fee; the
layer 1 note and a layer-2 network's worst-case sentence with the fee
rows; the adapter's notes at the head of the warnings; the time lines;
the recipient's warnings; the provider's trust statement; the
balance-change preview, the risk warnings and the spending-limit notice.

FOLDED UNDER "DETAILS", each as it was drawn: what is signed (the call
lines), the fee notes, the pinned summary and pool, the account rows, a
smart account's address, balance and deployment, the worst-case sentence
except on an OP-stack network, the sentences that a pre-flight or a
simulation passed, and the line of the approval's transaction. Nothing
that asks for an action or names a risk is folded, and no line that was
a warning.

NEW IN app/src. screens/bridge/bridge-summary.ts (the summary sentence,
which names the plan's sending network), two entries in each string
table ('confirm.summary.bridge.send' and '.approve'; the Spanish ones
are unreviewed drafts, H-02), and in wallet/bridge.ts an additive
`figure` ({ amount, decimals, symbol } or null) on the fee lines and the
source fee rows, so that a provider's fee can be drawn by the fee row of
slice 36-31 (six significant digits, rounded up only, the exact figure
one press away). A fee whose model gives no figure stays in words.

THE FLOW TABLE gains ten scenarios (152), each added on the screen and
the wallet module as they were before the patch, where it is drawn the
same: the adapter's note with a recipient warning; a fee of more than
six significant digits on both steps; an OP-stack sending network with
its layer 1 data fee and Circle's fee in USDC, whose figure has six
decimals; a sponsored operation from a smart account not deployed yet;
and six in which the active network is changed in Settings while a
review step is open and the step is then pressed. check-bridge-flow has
458 checks (442 before). The six hold what the screen does today as rows
named TODAY'S BEHAVIOUR and repair nothing: at the same address the Send
and the approval go through on the quote made for the network before; at
another address they are refused before any prompt; the smart account's
operation does nothing. This is C-140, put to the Chairperson as Q-74.
On such a confirm the badge names the new network and the summary the
plan's.

THE LAYOUT'S CHECKS. The Bridge's eleven rules and 26 mutants are in
confirm-layout-bridge.mjs, run by four suites because each mutant runs
the Bridge's flow table again: check-confirm-layout-bridge (21 checks),
-bridge-2 (7), -bridge-3 (7) and -bridge-4 (5). Every fee row is held to
the amount, the decimals and the symbol of its figure; a sponsored
operation keeps its row "Network fee" in words; on an OP-stack sending
network the worst-case sentence, the layer 1 data fee, the operator fee
and the sentence that the layer 1 fee cannot be capped are held together
above "Details". The kit gains the provider's trust statement as a piece
that warns, a screen's own slot told where the order stands, and a
summary held to the route's sending network where a screen names one.
check-bridge has 480 checks (474 before). Fixtures re-made by their own
commands: bridge-trace-before.json (the ten scenarios added, then
re-recorded: 133 views drawn differently, no step changed),
confirm-figures-before.json (the part "bridge": 133 review views with a
fee or total, from 69f1e0b), ui-pieces-before.json,
ui-containers-before.json and i18n-english-snapshot.json.

THE FIRST HAND-BACK OF THE DAY WENT BACK (p36-cto-43, point 4). Of the
CTO's 34 own mutants on it, 27 were caught by the Bridge's layout suite
and three more by check-bridge. The other four were on paths of the
screen that no scenario of the table reached: a provider's fee figure
with other than 18 decimals and the sentence that the layer 1 fee cannot
be capped, which no suite caught, and the sponsored row and the bundler
note of an account not deployed yet, which only a pin on the source in
check-ui-containers caught. The builder added two scenarios, a rule for
the layer 1 lines, the comparison of a figure's decimals and symbol, and
five mutants in a fourth suite. The patch that is committed (stable
patch id 899e06012cc8b03974fc49d9e6f413027d165155, 23 files) has the
same screen, wallet module and strings as the first, file by file by
hash.

CHECKED BY THE CTO on the committed version. The private search of the
patch: nothing; the only dates in it are constants of the source. Read
whole: the screen, bridge-summary.ts, the change of wallet/bridge.ts,
the strings, the rules and the changes of the table. The five fixtures
re-made by the CTO with their commands: byte for byte the patch's.
Singly, all passed: check-confirm-layout 12, the Bridge's four suites
21, 7, 7 and 5, check-bridge-flow 458, check-bridge 480, check-ui-pieces
140, check-i18n 512, check-sheet-a11y 105, check-confirm-pieces 84,
check-ui-home 73. OWN MUTANTS: 34 of 34 caught by named lines, 33 by the
Bridge's layout suites and one (Circle's fee figure one base unit above
its text, in wallet/bridge.ts) by check-bridge. The patch applies on
56bb509 by three-way merge (the suite registry alone). THE WHOLE OFFLINE
RUNNER on the tree (e44bc27c4944de254f2998d613b6695b2b8653f2) in an
isolated worktree, 08:53:56 to 09:11:28 UTC, with three jobs: ALL GREEN
(engine 1,833; app 22,515 across 125 suites, 2 live-only skipped; repo
3,693 across 21; 160 steps passed, 2 skipped; 1,050.6 s), the tree the
same before and after, no stray file; the tree committed on main is the
same tree. The app count grows by 62: the 40 checks of the four new
suites, 16 of check-bridge-flow and 6 of check-bridge. Inside the run
the four suites took 100.3 s, 88.8 s, 87.8 s and 63.3 s, and the slowest
suite of all 150.0 s (check-confirm-layout-handle). The secret scan of
the staged change was clean (23 files).

NOT ESTABLISHED. Nothing was run on a device, and no reviewer has read
the new layout or the two sentences on a screen (C-106). FOUND WHILE
REVIEWING, NOT CHANGED: C-142.

### p36-s32u (2027-01-02): the confirm layout's shared rules run on
made-up review views (checks only; commit 1222c0f)

Built by the builder of the confirm pieces on the Bridge's patch, as
p36-cto-43 (point 5) orders it, and added to by the CTO in review.
Nothing under app/src, no record and no fixture changes.

WHAT IT CLOSES. The CTO's own mutants of p36-s32t had shown that six
conditions of the rules every screen of the layout is held to
(confirm-layout-kit.mjs) could be made always false with no suite
failing, before the split as after it: no screen's flow table draws the
fault each one is there to find. They are the folded warning in the
warnings rule, the count of "Details" and "Details" handed more than its
items in the fold rule, the badge's network in the summary rule, the
folded approval line, and the count of views in the figures rule. The
builder found the summary rule's branch for a screen that names its
route's sending network (the Bridge) in the same position.

THE CHANGE. check-confirm-layout gains a rule that runs the kit's rules
on made-up review views of a made-up screen: for each condition, a view
with the fault must give the problem the condition finds, and the same
view without the fault must give none (18 rows). It gains eight mutants
of the kit, one for each condition made blind and one that holds a
screen with a route to the badge's network. The rule reads the kit of
the tree, which the kit now offers as tree.kit() (a scratch copy when a
mutant changed it, as is done for flow-rerecord.mjs), and
figuresProblems takes the record's figures as an optional argument so
that the rows can hand it made-up ones.

ADDED BY THE CTO IN REVIEW, and not sent back for it (p36-cto-44, point
3). Of the CTO's 17 own mutants on the hand-back, 16 were caught. The
one that was not left a scratch copy's imports beside the scratch file,
so that the copy could not be loaded: every mutant of the kit was then
counted as caught because the rule threw, not for what its rows found.
The CTO added a second rule and two mutants for it: a copy of the kit
with one comment added is made through the kit of the tree and must be
loaded in the kit's place, and all 18 rows must hold on it. For that, a
copy points its imports at the scripts folder and no longer at its own
folder, so that a copy can make a copy. The hand-back as it came (stable
patch id bee5135a0856f6ab5c5436fc3a15999e12a0fbf7) is kept beside the
evidence; the patch that is committed has the stable id
df77a5b2ffc6955f29e1a3dabf84a10b2efd998b (3 files).

NO CHECK LOST. check-confirm-layout has 24 checks (12 before). THE CTO
COMPARED THE ROWS BY NAME: none lost, none doubled, twelve new (the two
rules and the ten mutants), no FAIL line in a green run.

CHECKED BY THE CTO. The private search of the patch: nothing; no date
and no phase or slice id added. The CTO read the hand-back whole. OWN
MUTANTS on the committed version: 17 of 17 caught by named lines of
check-confirm-layout, each narrower than the builder's: one part of a
condition left standing (a warning box's sentence, a failed simulation
or a screen's own sentence folded; no "Details" or two; a title among
the props of "Details"; a review without a badge, or a badge never
compared; a route not known, or never compared; a folded approval line
found only when it is the words alone; fewer views than the record; the
figures handed ignored), the copy of the kit never used or not loadable,
and the rows made deaf. THE WHOLE OFFLINE RUNNER on the tree
(cbdd2bbb5c9582a9b3e4ac10d08d67e65aee2b2d) in an isolated worktree on
2027-01-02: 09:19:06 to 09:35:59 UTC, three jobs, ALL GREEN (engine
1,833; app 22,527 across 125 suites, 2 live-only skipped; repo 3,693
across 21; 160 steps passed, 2 skipped; 1,012.3 s; check-confirm-layout
1.3 s inside it), the tree the same before and after, no stray file. The
tree committed on main is the same tree. The secret scan of the staged
change was clean (3 files).

NOT ESTABLISHED, AND ONE LIMIT. The rule on the copy shows that a copy
loads and answers as the kit on disk does; it does not show, for each of
the eight mutants, which rows fail (a run with --mutant prints them; the
CTO read the run of one of the eight, in which the two rows on the count
of "Details" were the ones that failed). Pointing a copy's imports at
its own folder again, done on disk, is found by no row: it matters only
to a copy of a copy, which the two mutants of the new rule are. The
suite fails on it all the same, but only because one mutant's anchor is
that line and can then not be built (tried by the CTO).

### p36-cto-44 (2027-01-02): what the CTO decided after the seventeenth
push

1. THE BRIDGE'S RETURN IS CLOSED. The second version closes the four
   paths the first left unreached (p36-s32-bridge), and slice 36-32 is
   complete. The third emulator pass (C-106) may now look at the four
   screens on the one layout; it is not begun.

2. THE SLICE FOR THE SHARED READER OF THE SOURCE IS ORDERED (C-141, item
   2; working name p36-s49), from the builder of the flows, on 56bb509:
   app/scripts/source-query.mjs answers each file-exists question once
   per query, and an overlay hands the question to its base. The order
   says: measure first; the offline guard is not touched; a table of
   every caller that writes under the root after a query was made, since
   an answer kept could then be stale; the rows of every suite that
   reaches the reader compared by name before and after; mutants of its
   own; the times plain and through the runner; and the runner's comment
   on the slowest suite brought up to date (item 3). It is not handed
   back yet.

3. THE CTO ADDED TO A BUILDER'S PATCH IN REVIEW INSTEAD OF RETURNING IT
   (p36-s32u): one rule and two mutants in a suite, and one constant in
   the kit, found necessary by the CTO's own mutant. The reason is cost:
   the builder had finished, the addition is small and checks only, and
   the CTO's mutants and the whole run were made on the result. What the
   CTO wrote was therefore reviewed by mutants and by the runner, and by
   nobody else. A change under app/src found in review still goes back
   to its builder.

4. A DISPLAY LIMIT OF THE BRIDGE'S MODEL IS RECORDED AND NOT CHANGED
   (C-142). It is not on any screen today, and a repair belongs with the
   first route that would show it.

5. THE ORDER FROM HERE is C-105's: the second patch of 36-29, then the
   tones. The eighteenth push follows the records of these commits.
