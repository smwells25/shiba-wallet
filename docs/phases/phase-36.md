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
