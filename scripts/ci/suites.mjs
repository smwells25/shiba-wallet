// Classification of the app's script suites (app/scripts/*.mjs) for the CI
// runner. Every script in app/scripts must appear here exactly once; the
// runner refuses to start when a script is missing, so a new suite can never
// silently escape CI.
//
// Kinds:
//   offline       Fakes only. Runs in both modes.
//   flag-live     Offline by default; `--live` adds read-only live probes.
//                 Offline mode runs it without the flag; live mode adds it.
//   env-live      Offline checks, plus a live section that runs only when
//                 the git-ignored .dev-wallet/env provides a key. Offline mode
//                 hides .dev-wallet (see offline-guard.mjs), so the live
//                 section is skipped deterministically; live mode leaves it
//                 visible.
//   live          Talks to public endpoints unconditionally. Live mode only.
//   helper        A module imported by other scripts, not a suite.
//
// `summary: 'counts'` means the script prints "N passed, M failed" at the end
// (some prefix it with their own name); the runner requires that line.
// `summary: 'exit'` means the script prints no counts and only its exit code
// is meaningful.

export const APP_SCRIPTS = {
  'test-units.mjs': { kind: 'offline', summary: 'counts' },
  'check-7702.mjs': { kind: 'offline', summary: 'counts' },
  'check-activity.mjs': { kind: 'offline', summary: 'counts' },
  'check-aa.mjs': { kind: 'offline', summary: 'counts' },
  'check-aa-kernel.mjs': { kind: 'offline', summary: 'counts' },
  'check-aa-urls.mjs': { kind: 'offline', summary: 'counts' },
  // The code of wallet/aa.ts split into the modules aa.ts exports again
  // (aa-submit.ts: the submission funnel, the lane guard and the planning of
  // parallel sends; aa-config.ts, aa-client.ts, aa-wording.ts, aa-display.ts
  // and aa-cold.ts): aa.ts's exports, the moved text, the module state and the
  // load order against a record of aa.ts before the first move
  // (fixtures/aa-split-before.json).
  'check-aa-split.mjs': { kind: 'offline', summary: 'counts' },
  // The Settings screen split into section components drawn in its one scroll:
  // the scroll, every element, function, style and string, the wipe's taker and
  // the state the sections share, against a record of the screen before the
  // split (fixtures/settings-split-before.json).
  'check-settings-split.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 16 item 2: the in-app browser's allowlisted-sites slice (origin
  // rules, frame rule, method table, read proxy, the bridge through the real
  // WcController with the real provider script in a fake page; fakes only).
  'check-browser.mjs': { kind: 'offline', summary: 'counts' },
  'check-bridge.mjs': { kind: 'offline', summary: 'counts' }, // Phase 21 item 1: the Bridge screen's glue (feature 35; fakes only).
  'check-accounts.mjs': { kind: 'offline', summary: 'counts' },
  'check-approvals.mjs': { kind: 'offline', summary: 'counts' },
  'check-contacts.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 17 item 3: custom EVM networks (feature 33): validation and every
  // refusal, verify-before-save against a fake RPC (chain id, head age, block
  // time), the strict store, the registry read path, readiness as main or
  // test network, removal of exactly that chain's data, mutations (fakes only).
  'check-custom-networks.mjs': { kind: 'offline', summary: 'counts' },
  // What the removal of a user-added network forgets: every declared store
  // classified against the removers, the stores after a removal, every store
  // call against a record taken before (fixtures/network-removal-calls.tsv,
  // made by network-removal-trace.mjs), mutants.
  'check-network-removal.mjs': { kind: 'offline', summary: 'counts' },
  'network-removal-trace.mjs': { kind: 'helper' },
  // The wallet provider (WalletContext.tsx and the hooks it is composed of)
  // run under Node with stand-ins: its record in every scenario against the
  // record taken before it was split into hooks
  // (fixtures/wallet-provider-record.json, made by wallet-provider-trace.mjs),
  // mutants. wallet-provider-source.mjs gives the provider's files to the
  // checks that read its text.
  'check-wallet-provider.mjs': { kind: 'offline', summary: 'counts' },
  'wallet-provider-trace.mjs': { kind: 'helper' },
  'wallet-provider-source.mjs': { kind: 'helper' },
  // The WalletConnect approval path (the provider, its host and the approval
  // sheet) run under Node with stand-ins: its record in every scenario
  // against the record taken before the sheet was split into one file per
  // kind of request (fixtures/wc-approval-record.json, made by
  // wc-approval-trace.mjs from the scenarios of wc-approval-scenarios.mjs),
  // the moved declarations word for word, the one provider of the app lock's
  // state, mutants. wc-sheet-source.mjs gives the sheet's files to the checks
  // that read its text.
  'check-wc-approval.mjs': { kind: 'offline', summary: 'counts' },
  'wc-approval-trace.mjs': { kind: 'helper' },
  'wc-approval-scenarios.mjs': { kind: 'helper' },
  'wc-sheet-source.mjs': { kind: 'helper' },
  'check-devmode.mjs': { kind: 'offline', summary: 'counts' },
  'check-failover.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 12 Base Sepolia findings: Home reload after a send, eligibility
  // re-checks, dust display, profile copy and local dates (fakes only).
  'check-home.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 14 item 4: the inheritance switch (test-network demonstration on the
  // guardian modules): rules, record role, takeover scan, removal + vetoes (fakes only).
  'check-inheritance.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 13 item 3: single private-key import (feature 12, ADR D9): engine
  // validation, the imported-key vault, signing selection and refusals,
  // a full EOA send and a smart-account operation (fakes only).
  'check-key-import.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 17 item 4: transaction notes and the Activity CSV export (feature
  // 87): the note store, the UserOperation-to-transaction key rule, CSV
  // quoting and formula defusal, the export's row set (fakes only).
  'check-notes.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 20 item 1: the portfolio (feature 96), profit and loss with the
  // historical-price read (feature 97), and price alerts (feature 98).
  'check-portfolio.mjs': { kind: 'offline', summary: 'counts' },
  'check-pnl.mjs': { kind: 'offline', summary: 'counts' },
  'check-insights.mjs': { kind: 'offline', summary: 'counts' }, // Phase 25 item 2: the risk overview (feature 99; fakes only, no request).
  'check-price-alerts.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 17 item 1: multi-signature accounts in the app (feature 24): ids,
  // records, request / approval round trip, the submit pipeline recovered by
  // ethers, gate order, refusals, mainnet gating, mutations (fakes only).
  'check-multisig.mjs': { kind: 'offline', summary: 'counts' },
  'check-nfts.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 17 item 2: local reminders (the preference, permission once, the
  // lock-screen content rule, stable identifiers, cancel on revoke / complete
  // / off / wipe, takeover alerts once, the import rule; native layer faked).
  'check-notifications.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 14 item 1: payment requests (EIP-681, BIP-321, the Dogecoin
  // format, Solana Pay): spec examples, refusals, round trips and QR codes.
  'check-payment-request.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 19 item 3: stuck transactions (feature 95): the pending registry,
  // the 10% replacement bump, speed up / cancel, nonce outcomes, the
  // smart-account status (fakes only).
  'check-pending.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 29 item 2, slice p29-G: the "an earlier operation is still waiting"
  // guard: the pure lane rules (wallet/lanes.ts), the guard through aa.ts with
  // the real pending registry, the bundlers' refusals for the same cause, the
  // guarded paths, and mutants of each rule (fakes only).
  'check-lanes.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 31 item 3, slice p31-3b: revoking a permission with an ordinary
  // transaction from the regular account when the bundler is the obstacle:
  // when it is offered, every refusal, the fee, the whole path, and mutants
  // of the set-up rule and the owner checks (fakes only).
  'check-direct-revoke.mjs': { kind: 'offline', summary: 'counts' },
  // The wallet's one rule for "was this regular transaction included?" and the
  // one wait built on it (src/wallet/inclusion.ts): the receipt read, the
  // lookup after a null receipt, the deadline, planted mutants; and the helper
  // inclusion-mutant.mjs with which the callers' suites load a caller against
  // a broken rule (stand-in endpoints only).
  'check-inclusion.mjs': { kind: 'offline', summary: 'counts' },
  'inclusion-mutant.mjs': { kind: 'helper' },
  // The wallet's one rule for "was this smart-account operation included?"
  // (src/wallet/operation-inclusion.ts): the receipt, the lookup by hash only
  // after no receipt (a block in it means included, outcome not known), the
  // lane read only after nothing was found, planted mutants (stand-in bundler
  // and lane read only).
  'check-operation-inclusion.mjs': { kind: 'offline', summary: 'counts' },
  // The typed reads of a node's answers (src/wallet/node-reads.ts): the one
  // request each sends, BigInt's own reading of a quantity, the answer handed
  // on unchanged otherwise, no hand-cast read of those methods left in the
  // wallet modules, planted mutants (stand-in transports only).
  'check-node-reads.mjs': { kind: 'offline', summary: 'counts' },
  // Every call site of those typed reads held against a recorded table
  // (scripts/fixtures/node-read-sites.tsv): the requests each sends and its
  // outcome for each kind of answer, with planted mutants (stand-ins only).
  'check-node-read-sites.mjs': { kind: 'offline', summary: 'counts' },
  'check-inbox.mjs': { kind: 'offline', summary: 'counts' }, // Phase 22 item 5: the notifications inbox and deep links (features 83 and 80; fakes only).
  'check-i18n.mjs': { kind: 'offline', summary: 'counts' }, // Phase 22 item 6: localisation groundwork (feature 91): the tables, the accessor, byte identity, the language choice (fakes only).
  // Phase 29 item 5, slice p29-K: the standing source scan for user-facing English
  // literals in app/src/screens and app/src/components that do not go through the
  // string accessor, with its one allow-list and mutants (no network).
  'check-i18n-coverage.mjs': { kind: 'offline', summary: 'counts' },
  // The sentences of the wallet layer live only in the string table: the
  // moved English constants are gone, and every sentence the moved code and
  // the screens show is rendered in English and in Spanish against a record
  // taken before the move (fixtures/wallet-words-before.json).
  'check-wallet-words.mjs': { kind: 'offline', summary: 'counts' },
  'check-cold-signing.mjs': { kind: 'offline', summary: 'counts' }, // Phase 22 item 3: cold signing for a watch-only account, the QR half (feature 11; fakes only).
  'check-cold-aa.mjs': { kind: 'offline', summary: 'counts' }, // Phase 23 item 5: cold signing for a watched owner's smart account, the app half (feature 11; fakes only).
  'check-handle.mjs': { kind: 'offline', summary: 'counts' }, // Phase 23 item 6: the wallet handle (ENSv2 on Sepolia; fakes and the engine's recorded Sepolia answers).
  'check-spl-tokens.mjs': { kind: 'offline', summary: 'counts' }, // Phase 24 item 1: Solana tokens in the app (devnet slot, tracked lists, Track prompt, Home rows, the spl-tokens gate, the send; fake RPC over the recorded devnet fixture).
  'check-sol-send.mjs': { kind: 'offline', summary: 'counts' }, // Slice 36-46: a broadcast with no usable answer for the send of SOL (an outcome that is not known; the quote's second hand-over refused before signing) and the words of one for Bitcoin and Dogecoin (fakes only).
  'check-btc-signet.mjs': { kind: 'offline', summary: 'counts' }, // Phase 28 item 2: the Bitcoin slot on signet ("Use Bitcoin signet"): the network entry, the coin-type-1 address and its cache entry, signing and validation per network, never valued, notes keyed by signet, the screens' wiring (fakes only).
  'check-passkeys.mjs': { kind: 'offline', summary: 'counts' },
  'check-proof.mjs': { kind: 'offline', summary: 'counts' },
  'check-qr.mjs': { kind: 'offline', summary: 'counts' },
  'check-readiness.mjs': { kind: 'offline', summary: 'counts' },
  'check-recovery.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 15 item 1: recurring payments pushed by this phone (subscription grant, key kept on the device, confirm before each payment; fakes only).
  'check-recurring.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 19 item 2, app half: recurring swaps (DCA) on a session key held by this phone (engine kernel-dca; fakes only).
  'check-dca.mjs': { kind: 'offline', summary: 'counts' },
  'check-sessions.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 17 item 0: app-wide screen protection (the preference, the state
  // machine over a fake of expo-screen-capture's key handling, the copy).
  'check-screen-protection.mjs': { kind: 'offline', summary: 'counts' },
  'check-settings-protection.mjs': { kind: 'offline', summary: 'counts' },
  'check-siwe.mjs': { kind: 'offline', summary: 'counts' },
  'check-spending-policy.mjs': { kind: 'offline', summary: 'counts' },
  // The spending limit's gate before a send (src/wallet/spending-gate.ts),
  // run under Node by behaviour: what each check resolves to and what it
  // shows (alerts, buttons, the device prompt), with stand-ins for Alert,
  // the device prompt and evaluateBeforeSigning; mutants.
  'check-spending-gate.mjs': { kind: 'offline', summary: 'counts' },
  'check-simulation.mjs': { kind: 'offline', summary: 'counts' },
  'check-storage.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 21 item 2, duress wallet Stage 1: the single storage seam
  // (src/wallet/store-keys.ts): a source scan for raw storage access outside
  // it with an exact allow-list, the key registry, the identity scope
  // function, wrapper behaviour, mutants (fakes only).
  'check-storage-seam.mjs': { kind: 'offline', summary: 'counts' },
  // The one reader and writer of the stores' versioned envelopes
  // (src/wallet/stored-envelope.ts): every store that uses it against a record
  // of what it did before (fixtures/store-envelope-before.json, made by
  // store-envelope-trace.mjs), the helper's rules, mutants, what it loads.
  'check-store-envelope.mjs': { kind: 'offline', summary: 'counts' },
  'store-envelope-trace.mjs': { kind: 'helper' },
  // Phase 21 item 2, duress wallet Stage 2: the opt-in app PIN record and its
  // wait schedule, both hashes on every attempt, the decoy wallet (BIP-85
  // index 0) in its own storage profile, "Remove wallet" removing both, the
  // reminders rule, the lock gate's PIN mode, mutants (fakes only).
  'check-duress.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 22 item 4: the encrypted backup of the wallet's records (feature 47;
  // the format against Node's crypto, every kind through its own store, the
  // merge rule, the key behind the approval gate, profile isolation; fakes only).
  'check-records-backup.mjs': { kind: 'offline', summary: 'counts' },
  // The clipboard and the file system behind one wrapper each
  // (src/wallet/clipboard.ts, src/wallet/file-system.ts): every call the
  // app's files make to the two packages, in every world and with each call
  // failing in turn, equal to the record taken before the wrappers; the
  // copied key's clearing as behaviour; mutants in the wrappers and the call
  // sites (recording stand-ins of the packages; no device, no network).
  'check-device-wrappers.mjs': { kind: 'offline', summary: 'counts' },
  // The tracer check-device-wrappers.mjs uses: the units of the files that
  // use the clipboard or the file system, run with recording stand-ins of
  // the two packages, and the copied key's sessions.
  'device-call-trace.mjs': { kind: 'helper' },
  // Phase 12 item 2: subscription grants on Kernel session keys (fakes only).
  'check-subscriptions.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 18 item 2: staking on test networks (Lido, Rocket Pool; fakes only).
  'check-staking.mjs': { kind: 'offline', summary: 'counts' },
  'check-lending.mjs': { kind: 'offline', summary: 'counts' }, // Phase 26 item 2: the Lend screen (Aave v3 on Arbitrum Sepolia; the engine's recorded reads replayed, fake Kernel node and bundler).
  'check-swap.mjs': { kind: 'offline', summary: 'counts' },
  // The Swap screen's flow separated from its layout (src/screens/swap/):
  // every scenario of the screen against a record of what the screen did
  // before the separation (fixtures/swap-trace-before.json), each step of
  // swap-flow.ts with recording fakes and planted mutants, and what
  // swap-flow.ts loads and reaches; first, the rules of the stand-in React
  // that the record rests on (flow-trace-probe.mjs).
  'check-swap-flow.mjs': { kind: 'offline', summary: 'counts' },
  // The Swap screen's table on flow-trace.mjs: its stand-ins, its world and
  // its scenarios (used by check-swap-flow.mjs and check-flow-trace.mjs).
  'swap-trace.mjs': { kind: 'helper' },
  // The Staking screen's flow separated from its layout (src/screens/staking/):
  // every scenario of the screen against a record of what the screen did
  // before the separation (fixtures/staking-trace-before.json), each step of
  // staking-flow.ts with recording fakes and planted mutants, the one
  // presenter and the one review object of the hook, and what
  // staking-flow.ts loads and reaches; first, the rules of the stand-in React
  // that the record rests on (flow-trace-probe.mjs).
  'check-staking-flow.mjs': { kind: 'offline', summary: 'counts' },
  // The Staking screen's table on flow-trace.mjs: its stand-ins, its world and
  // its scenarios (used by check-staking-flow.mjs, and by check-staking.mjs
  // and check-lending.mjs for the checks they make by behaviour).
  'staking-trace.mjs': { kind: 'helper' },
  // The Lend screen's flow separated from its layout (src/screens/lend/):
  // every scenario of the screen against a record of what the screen did
  // before the separation (fixtures/lend-trace-before.json), each step of
  // lend-flow.ts with recording fakes and planted mutants, the one presenter
  // and the one review object of the hook, and what lend-flow.ts loads and
  // reaches; first, the rules of the stand-in React that the record rests on
  // (flow-trace-probe.mjs).
  'check-lend-flow.mjs': { kind: 'offline', summary: 'counts' },
  // The Lend screen's table on flow-trace.mjs: its stand-ins, its world and
  // its scenarios (used by check-lend-flow.mjs, and by check-lending.mjs and
  // check-aa.mjs for the checks they make by behaviour).
  'lend-trace.mjs': { kind: 'helper' },
  // The Wallet handle screen's flow separated from its layout
  // (src/screens/handle/), held as the Lend screen's is: every scenario
  // against fixtures/handle-trace-before.json, each step of handle-flow.ts
  // with recording fakes and planted mutants, the presenter, the review
  // object and what handle-flow.ts loads and reaches.
  'check-handle-flow.mjs': { kind: 'offline', summary: 'counts' },
  // The Wallet handle screen's table on flow-trace.mjs (used by
  // check-handle-flow.mjs, and by check-handle.mjs, check-aa.mjs and
  // check-lending.mjs for the checks they make by behaviour).
  'handle-trace.mjs': { kind: 'helper' },
  // The Bridge screen's flow separated from its layout (src/screens/bridge/),
  // held as the Handle screen's is: every scenario against
  // fixtures/bridge-trace-before.json, each step of bridge-flow.ts with
  // recording fakes and planted mutants (among them the paying account and
  // the source and destination networks, nodes and accounts handed in place
  // of one another), the presenter, the review object and what
  // bridge-flow.ts loads and reaches.
  'check-bridge-flow.mjs': { kind: 'offline', summary: 'counts' },
  // The Bridge screen's table on flow-trace.mjs (used by
  // check-bridge-flow.mjs, and by check-bridge.mjs, check-lending.mjs and
  // check-wallet-words.mjs for the checks they make by behaviour).
  'bridge-trace.mjs': { kind: 'helper' },
  // The Cold sign screen's flow separated from its layout
  // (src/screens/coldSign/), held as the Bridge screen's is: every scenario
  // against fixtures/cold-sign-trace-before.json (the screen closed while a
  // call is held among them), the line that nothing signs on the phone on
  // any path with mutants that hand the regular path a signer or the device
  // prompt, mutants of the screen's files (the late-answer guards, the error
  // wording, every value the screen hands to the hook and the steps, the
  // order of the gates, the two paths and the account and network of the
  // review handed in place of those of the moment), each step of
  // cold-sign-flow.ts with recording fakes and planted mutants, and what
  // cold-sign-flow.ts loads and reaches.
  'check-cold-sign-flow.mjs': { kind: 'offline', summary: 'counts' },
  // The Cold sign screen's table on flow-trace.mjs: its stand-ins, its world
  // and its scenarios (used by check-cold-sign-flow.mjs).
  'cold-sign-trace.mjs': { kind: 'helper' },
  // The Multisig screen's flow separated from its layout
  // (src/screens/multisig/), held as the Cold sign screen's is: every
  // scenario against fixtures/multisig-trace-before.json (the screen left or
  // closed while a call is held among them), the line that no device prompt
  // comes before the final press, no signWith before its device prompt and
  // no key is opened outside it, with mutants that move or drop the prompt or
  // call signWith at a review; the honesty lines on every phase; today's
  // behaviour where the account or the network changes before the final
  // press; mutants of the screen's files (the late-answer guards, the error
  // wording, every value the screen hands to the hook and the steps, the two
  // paths, the threshold, and the account and network of a review handed in
  // place of those of the moment); each step of multisig-flow.ts with
  // recording fakes and planted mutants; the gates' order in
  // wallet/multisig.ts and in the stand-ins that take its place; and what
  // multisig-flow.ts loads and reaches.
  'check-multisig-flow.mjs': { kind: 'offline', summary: 'counts' },
  // The Multisig screen's table on flow-trace.mjs: its stand-ins, its world
  // and its scenarios (used by check-multisig-flow.mjs).
  'multisig-trace.mjs': { kind: 'helper' },
  // The Send screen's flow, held to fixtures/send-trace-before.json (taken
  // with `node scripts/check-send-flow.mjs --record` on the tree before its
  // flow is separated from its layout): every scenario of every family
  // (Ethereum and its test networks, the token, the NFT, Bitcoin, Bitcoin
  // signet, Dogecoin, Solana and its devnet) and source (the regular
  // account, an imported key, the smart account with the owner's key, the
  // fee in USDC and the passkey); no key before the device prompt; the
  // order of the gates before every signature; a refusal ending the send;
  // today's behaviour where the account or the network changes between the
  // review and the send; the helper's own rules and the send step's import
  // closure. The mutants of the screen's parts are in the two suites below,
  // so that no one suite comes near the runner's time limit.
  'check-send-flow.mjs': { kind: 'offline', summary: 'counts' },
  // Mutants of the Send screen's parts, each held to the row of
  // check-send-flow.mjs it names: the gates moved or dropped for every family
  // and source, a refusal that does not end the send, and mutants of the
  // screen's steps caught by the record.
  'check-send-flow-mutants.mjs': { kind: 'offline', summary: 'counts' },
  // The key read moved before the device prompt, for every family and
  // source, each held to the row NO KEY BEFORE THE DEVICE PROMPT of
  // check-send-flow.mjs over every scenario.
  'check-send-flow-key-mutants.mjs': { kind: 'offline', summary: 'counts' },
  // The rules and the planting of mutants that the three suites of the Send
  // screen's flow share (no key before the device prompt, a refusal ending
  // the send, the order of the gates, the record and its traces).
  'send-flow-rules.mjs': { kind: 'helper' },
  // The Send screen's table on flow-trace.mjs: its stand-ins, its world and
  // its scenarios (used by the three suites of the Send screen's flow).
  'send-trace.mjs': { kind: 'helper' },
  // The stand-ins the Staking and Lend tables share (the views' pieces, the
  // pre-prompt guard, the wallet's and the preferences' contexts and the
  // signature, the digest of what a view draws).
  'evm-screen-stand-ins.mjs': { kind: 'helper' },
  // A screen run under Node with a stand-in React and stand-ins chosen by a
  // table, scenario by scenario, as a trace; the recorder of the arguments a
  // step passes to its effects; the rule that a world keeps confusable values
  // apart.
  'flow-trace.mjs': { kind: 'helper' },
  // A small made-up screen run through flow-trace.mjs, and the checks of its
  // stand-in React and loader as rows (used by check-flow-trace.mjs,
  // check-swap-flow.mjs, check-staking-flow.mjs and check-lend-flow.mjs).
  'flow-trace-probe.mjs': { kind: 'helper' },
  // The suite of flow-trace.mjs: the made-up screen's checks, the recorder of
  // arguments, the rule on confusable values and the worlds of the tables
  // built on the helper, and broken copies of the helper, each of which must
  // be caught (no network, no app file read by the made-up screen).
  'check-flow-trace.mjs': { kind: 'offline', summary: 'counts' },
  'check-token-send.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 13 item 2: paying the network fee in USDC through Circle's paymaster (fakes only).
  'check-token-gas.mjs': { kind: 'offline', summary: 'counts' },
  'check-typed-data.mjs': { kind: 'offline', summary: 'counts' },
  'check-wc.mjs': { kind: 'offline', summary: 'counts' },
  'check-wc-5792.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 31 step 7: the approval sheet's extension points (additional
  // typed-data summarisers, wallet_sendCalls annotators, observers of what
  // happened on a connection), with nothing registered and with modules that
  // misbehave, and the message sheets' signing rows on a smart-account
  // connection. Not part of any module: it stays when a module is removed.
  'check-wc-extensions.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 33 slice p33-25b: the approval sheet for a screen reader (TalkBack
  // pass p33-25a): the pure helpers of src/a11y.ts and source checks of the
  // sheet and its provider, each with its mutant. No React Native, no device.
  'check-sheet-a11y.mjs': { kind: 'offline', summary: 'counts' },
  // demo:agent-purchase begin
  // Phase 31 step 7: the personal-agent demonstration in the app: the
  // purchase card, the matching line, the gate (test networks only; no
  // switch since slice p32-7b); fakes only, no network.
  'check-agent-purchase-app.mjs': { kind: 'offline', summary: 'counts' },
  // demo:agent-purchase end
  // Phase 14 item 6: watch-only accounts (feature 10): the id range, the
  // account store, signWith's refusal with zero secure-store reads, the
  // route allow list and the audit list (fakes only).
  'check-watch-only.mjs': { kind: 'offline', summary: 'counts' },
  // The owner's device check before "Wipe wallet from this device" in
  // Settings: the flow by behaviour with stand-ins (and the real wipe lists on
  // an in-memory store), the check's target on the real key vault, and the
  // screen's one path to the wipe by structure, each rule with its mutants.
  'check-wipe-check.mjs': { kind: 'offline', summary: 'counts' },
  // The titles of the device prompts outside the key vault's file: the
  // wallet modules' titles in English (as before) and in Spanish (the
  // drafts), the fallback prompt's Cancel in the app's language, and a scan
  // of every file under src for an English title handed to a device prompt,
  // with its mutants.
  'check-device-prompts.mjs': { kind: 'offline', summary: 'counts' },
  // The titles of the key vault's own device prompts (storage.ts PROMPTS and
  // RECORDS_BACKUP_PROMPTS): every vault operation with a recording secure
  // store, equal in English to the record taken before the titles followed
  // the app's language, in Spanish different only in the titles, the second
  // wallet's equal to the real one's; and the tables' structure, imports and
  // uses, with their mutants.
  'check-vault-prompts.mjs': { kind: 'offline', summary: 'counts' },
  // Rules of wording over the whole string table: a Spanish sentence quotes
  // the Spanish name of what it names, taken from that name's entry; no title
  // ends with a full stop (four kept, each with its reason); Spanish
  // contracts "de el" and "a el", also in the session key's holder line; the
  // product's name is written only in its listed places (the tables, the
  // sentences outside them, what other software reads, app.json); each rule
  // with its mutants, planted in copies of the tables and of the files.
  'check-word-rules.mjs': { kind: 'offline', summary: 'counts' },
  // The test-network banner names its scope and each Bitcoin, Dogecoin and
  // Solana card carries a main-network or test-network mark: the scope of
  // each card for every combination of network choices, the banner's text for
  // each combination in both languages, and where the banner and the marks are
  // drawn, each rule with its mutants (no network).
  'check-network-scope.mjs': { kind: 'offline', summary: 'counts' },
  // Slice 36-29, first patch: the store and the rules of the one test mode.
  // Every stored state read against a record of the tree before the slice
  // (fixtures/test-mode-states-before.json), the answers, a downgrade, the
  // scope of the network setters, the removal of a chosen custom network,
  // Dogecoin in test mode, when the question may be shown, and the Dogecoin
  // mainnet demonstration out of the mode's reach, each rule with its
  // mutants (no network).
  'check-test-mode.mjs': { kind: 'offline', summary: 'counts' },
  // The shared pieces of the app's check scripts (harness.mjs): the check
  // function's exact output and counting, the live counters as a script uses
  // them, the rejection helpers, the in-memory store, the mutant loader, and
  // broken copies of the harness that must each be caught (no network).
  'check-harness.mjs': { kind: 'offline', summary: 'counts' },
  // Structural questions about the app's source (functions, calls followed
  // across files, JSX elements and their attributes) through the app's own
  // TypeScript compiler API, and its self-test on in-memory sources with
  // mutants of the helper (no app file is read except one sanity check).
  'source-query.mjs': { kind: 'helper' },
  'check-source-query.mjs': { kind: 'offline', summary: 'counts' },
  // One screen asked over all of its files (the route file, its views file
  // and the files under its own folder), so that a check of Home or Send
  // keeps holding when the screen is split up; its self-test on in-memory
  // sources with mutants of the helper (no network). Planted mutants: the
  // views file or the parts folder left out, the folder named with its
  // capital, a missing route or a bad name accepted, the texts, calls and
  // elements of the route file alone, arguments, initializers and conditions
  // compared as written, a dotted name matched by its last part, useCallback
  // not followed, a function in two parts or in none accepted, lookup errors
  // swallowed, an if's else read as then, || not read, a condition read as
  // guarding itself, a catch block found from inside itself, inOrder without
  // the order; and, for the mutants the checks build (mutantTree,
  // mutantCaught, removed): a lost anchor not reported, an anchor found twice
  // accepted, "all" changing the first occurrence only, a node's span taken
  // with its leading trivia, `to` or a locator never called, a node not
  // located accepted, overlapping, unchanged or unparsable edits accepted, a
  // node from another text accepted, a statement removed as null, a lost
  // anchor counted as caught, a throw in the check let through, and any
  // truthy answer counted as caught.
  'screen-parts.mjs': { kind: 'helper' },
  'check-screen-parts.mjs': { kind: 'offline', summary: 'counts' },
  // The home of the shared user-interface pieces (src/ui) and the shared
  // sizes (src/theme-tokens.ts): the moved code is the same binding, text,
  // imports and stylesheet values as before the move (a recorded fixture;
  // a font size named by the type scale read as the step's value, and only
  // the moves of scripts/fixtures/type-scale.json allowed), the tokens' exact
  // values, and the self-test of moved-code.mjs with
  // mutants of the helper (no network).
  'moved-code.mjs': { kind: 'helper' },
  'check-ui-home.mjs': { kind: 'offline', summary: 'counts' },
  // The shared Text piece (src/ui/Text.tsx), compiled with TypeScript and
  // called with React Native replaced by a stand-in: each variant draws at
  // exactly its step of the type scale and nothing else, the caller's style
  // wins, every prop screens give Text today and every accessibility prop
  // reaches the native Text unchanged, nothing is added; with planted
  // mutants of the piece (no network).
  'check-ui-text.mjs': { kind: 'offline', summary: 'counts' },
  // The shared Screen and Card pieces (src/ui/Screen.tsx, Card.tsx and their
  // style functions in screen-style.ts and card-style.ts): the functions
  // loaded under Node and the components compiled with React Native replaced
  // by stand-ins (each layout property drawn as given and nothing else, the
  // caller's style last, every other prop passed on), and every content
  // container and card of the app held to the record of those sites as last
  // reviewed, first taken before the pieces existed
  // (scripts/fixtures/ui-containers-before.json): the same kind of element,
  // attributes, spreads, children and a style that resolves to the same
  // values, tokens read as loaded; with mutants of the functions, the
  // components, the screens and the tokens, and of the update of the record
  // (--update-record, which writes a copy during the run) (no network).
  'check-ui-containers.mjs': { kind: 'offline', summary: 'counts' },
  // The screens whose font sizes are named by the type scale, batch by batch
  // (scripts/fixtures/type-scale.json): no font size written another way in
  // a finished file, every place with the step, size and weight the list
  // records, each moved size moved by a row of the look review's snapping
  // table to that row's step by at most 2 dp, the input row naming only
  // styles given to a TextInput, every such style at the body step and none
  // handed into a component of the app that draws a TextInput, a
  // change of a step's value seen place by place, and every stylesheet
  // style of those files that sets no font size held, as source text, to
  // its record (scripts/fixtures/type-scale-styles.json); with mutants of
  // the tree, the tokens, the list and the record (no network).
  'check-type-scale.mjs': { kind: 'offline', summary: 'counts' },
  // Loads a component or a JSX place of the app under Node, with React
  // Native and the app's hooks replaced by stand-ins, and draws it as a plain
  // tree (used by check-ui-pieces.mjs, check-ui-fields.mjs and check-wc-host.mjs).
  'ui-pieces-eval.mjs': { kind: 'helper' },
  // The shared label-and-value row, network badge and consent switch row
  // (src/ui): every copy and every place that draws one held to the record
  // taken before the pieces existed (scripts/fixtures/ui-pieces-before.json),
  // drawn in English and in Spanish for samples of its props; with mutants of
  // the pieces, the looks, the screens and the update of the record
  // (no network).
  'check-ui-pieces.mjs': { kind: 'offline', summary: 'counts' },
  // The shared text field (src/ui/TextField.tsx): every text input and text
  // field of the app held to the record of what it gives its input and its
  // label, drawn in English and in Spanish; the piece held to passing every
  // prop on unchanged and adding none; with mutants of the piece, the looks,
  // the screens, the helper's additions and the update of the record
  // (no network).
  'check-ui-fields.mjs': { kind: 'offline', summary: 'counts' },
  // The pieces of the one confirm layout (src/ui: Notice, ConfirmSummary,
  // ConfirmDetails, FeeTotalRow and its amount rule, ResultView), drawn
  // under a stand-in React that runs their effects and timers; Notice's
  // warning tone and WarningBox held to the record of WarningBox taken before
  // Notice existed (scripts/fixtures/warning-box-before.json), the pieces to
  // their own record, the amount rule to a table and a seeded property check,
  // and the Details fold to taking data only; with mutants of every rule
  // (no network).
  'check-confirm-pieces.mjs': { kind: 'offline', summary: 'counts' },
  // The shared parts of the one confirm layout: the phrase for the paying
  // account, a row folded under "Details" held to the Row it stands for, the
  // re-record mode of the flow suites, and the rules every screen is held to
  // run on made-up review views; with mutants of every rule (no network). The
  // review steps of each screen are held by the suites below.
  'check-confirm-layout.mjs': { kind: 'offline', summary: 'counts' },
  // Lend's review steps in the one confirm layout, run in every scenario of
  // its flow table: the order of the layout, nothing that warns folded, one
  // "Details", the summary, the approval line, the fee in base units, the
  // amount that leaves exact where the fee is shortened, every fee the exact
  // figure of the record before (fixtures/confirm-figures-before.json), and
  // the flow record; with mutants of every rule (no network).
  'check-confirm-layout-lend.mjs': { kind: 'offline', summary: 'counts' },
  // Staking's review steps, held as Lend's are, with the plan's notes and the
  // bundler note above "Details", the approval's Token and Spender rows above
  // the fee, and the outcome card saying exactly what leaves; with mutants of
  // every rule (no network).
  'check-confirm-layout-staking.mjs': { kind: 'offline', summary: 'counts' },
  // Handle's review steps, held as Lend's are, with the line that names the
  // spender and the exact amount of an allowance kept above the fold,
  // Handle's own CallLines and Note drawn for real, the batch sentence, the
  // secret note and the revoke; with mutants of every rule (no network).
  'check-confirm-layout-handle.mjs': { kind: 'offline', summary: 'counts' },
  // The Bridge's review steps, held as Lend's are, with the adapter's notes,
  // the recipient's warnings and the provider's trust statement above the
  // fold, the summary naming both networks of the route, and the delivery and
  // mint panels' fees through the fee rule with the decimals and symbol of
  // each figure, a sponsored operation's row in words, and the layer 1 fees
  // of an OP-stack sending network above the fold; with the first seven of
  // its mutants (no network). Its flow table is the slowest of the layout's,
  // so its other mutants are planted by the three suites after it.
  'check-confirm-layout-bridge.mjs': { kind: 'offline', summary: 'counts' },
  // The eighth to the fourteenth of the Bridge's mutants of the one confirm
  // layout, each caught by the rules it names (no network).
  'check-confirm-layout-bridge-2.mjs': { kind: 'offline', summary: 'counts' },
  // The fifteenth to the twenty-first of the Bridge's mutants of the one
  // confirm layout, each caught by the rules it names (no network).
  'check-confirm-layout-bridge-3.mjs': { kind: 'offline', summary: 'counts' },
  // The twenty-second to the twenty-sixth of the Bridge's mutants of the one
  // confirm layout, which hold the layer 1 fees of an OP-stack network, a
  // sponsored operation, the note of an account not deployed yet and a fee
  // figure of other decimals, each caught by the rules it names (no network).
  'check-confirm-layout-bridge-4.mjs': { kind: 'offline', summary: 'counts' },
  // What every suite of the one confirm layout shares: the tree a run reads
  // (with a mutant's texts in place), the review views of a screen, the
  // rules every screen is held to, the planting of mutants and the run of a
  // suite.
  'confirm-layout-kit.mjs': { kind: 'helper' },
  // The layout definitions of Lend, Staking, Handle and the Bridge (each
  // screen's rules, mutants and suites), imported by the screens' suites.
  'confirm-layout-lend.mjs': { kind: 'helper' },
  'confirm-layout-staking.mjs': { kind: 'helper' },
  'confirm-layout-handle.mjs': { kind: 'helper' },
  'confirm-layout-bridge.mjs': { kind: 'helper' },
  // The re-record mode a flow suite offers beside --record: a record brought
  // up to date from a later tree when only the drawing changed, and new
  // scenarios added on the code the record was taken from (used by
  // check-lend-flow.mjs, check-staking-flow.mjs, check-handle-flow.mjs and
  // check-bridge-flow.mjs; held by check-confirm-layout.mjs).
  'flow-rerecord.mjs': { kind: 'helper' },
  // A review helper, run by hand: the facts a screen's review steps tell a
  // person on a base commit and on the tree, compared without their order
  // (node scripts/confirm-facts.mjs <screen> --base <commit>); with
  // --write-figures it writes the screen's part of
  // fixtures/confirm-figures-before.json.
  'confirm-facts.mjs': { kind: 'helper' },
  // The drawing of the WalletConnect provider (src/components/WcSheetHost.tsx
  // and src/components/ConnectedAppsNotice.tsx): the provider drawn in each
  // of its states, with its hooks and modules replaced by stand-ins, held to
  // the record taken from the code before the host existed
  // (scripts/fixtures/wc-host-before.json), what the sheet's handlers call
  // included; the provider drawing only its host, and the wallet folder
  // taking from the drawing folders only the names its list allows; with
  // mutants of the host, the provider, the stand-ins and the record (no
  // network).
  'check-wc-host.mjs': { kind: 'offline', summary: 'counts' },

  // Offline: OP-stack L1 data fee in the EOA send quotes (fake GasPriceOracle);
  // --live adds a read-only getL1Fee quote on Base Sepolia.
  'check-base.mjs': { kind: 'flag-live', summary: 'counts' },
  // Phase 14 item 2: ENS names in the Send recipient field (fake resolver
  // answers); --live adds read-only Universal Resolver lookups on Ethereum
  // mainnet and Sepolia through the keyless default RPCs.
  'check-names.mjs': { kind: 'flag-live', summary: 'counts' },
  'check-prices.mjs': { kind: 'flag-live', summary: 'counts' },
  'check-rpc-fallback.mjs': { kind: 'flag-live', summary: 'counts' },
  'check-token-history.mjs': { kind: 'flag-live', summary: 'counts' },
  // Offline: ABI decoder and token store; --live adds the eth_call reads of
  // USDC against the default mainnet RPC.
  'check-tokens.mjs': { kind: 'flag-live', summary: 'counts' },

  'check-doge.mjs': { kind: 'env-live', summary: 'counts' },
  'check-indexer.mjs': { kind: 'env-live', summary: 'counts' },

  'check-balances.mjs': { kind: 'live', summary: 'exit' },
  'check-history.mjs': { kind: 'live', summary: 'exit' },

  'fakes-kernel.mjs': { kind: 'helper' },
  // The check function, its counters, the rejection helpers, the in-memory
  // store and the mutant loader that the check scripts share.
  'harness.mjs': { kind: 'helper' },
  // Slice p34-14: the delegation and Smart Sessions typed data imported by
  // check-wc.mjs and check-browser.mjs.
  'fixtures-account-grants.mjs': { kind: 'helper' },
  'wipe-harness.mjs': { kind: 'helper' },
  'i18n-coverage-scan.mjs': { kind: 'helper' }, // Slice p29-K: the scan imported by check-i18n-coverage.mjs.
  // Phase 18 item 0: draws app/assets/notification-icon.png; imported by
  // check-notifications.mjs, which compares the checked-in file with it.
  'make-notification-icon.mjs': { kind: 'helper' },
};

// Suites outside app/scripts, run by the runner's "repo" group: each path is
// relative to the repository root and runs with the root as its working
// directory, under the offline guard in offline mode. The runner refuses to
// start when a listed file does not exist. Only the kinds 'offline' and
// 'live' are understood here, and only summary 'counts'.
export const REPO_SCRIPTS = {
  // Phase 31 step 6b: the static check that every removable module can be
  // removed (its places imported or named only inside its marked blocks).
  // Not part of any module: it stays, and must pass, after a removal.
  'scripts/ci/check-removable-modules.mjs': { kind: 'offline', summary: 'counts' },
  // demo:agent-purchase begin
  // Phase 31 step 6b: the shop and Scout with the stand-in wallet and chain,
  // over HTTP on 127.0.0.1 (no other network), and Scout's body and tools.
  'demo/agent-purchase/checks/check-agent-purchase.mjs': { kind: 'offline', summary: 'counts' },
  'demo/agent-purchase/checks/check-agent-body.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 31 step 6d: Scout's model brain against a stand-in model service
  // (no request to Anthropic, no key, the software kit never loaded) and the
  // listed-steps brain.
  'demo/agent-purchase/checks/check-agent-brains.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 31 step 6c: Scout's WalletConnect client against a stand-in
  // client and the stand-in wallet (the WalletConnect library is never
  // loaded and no connection is opened), and run.mjs's real-wallet options.
  'demo/agent-purchase/checks/check-agent-walletconnect.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 31 step 8 (slice p31-8a): the company's real settlement submitter
  // for Path 2 against a stand-in node, with a key generated in the check
  // (no network, no WalletConnect library), and run.mjs's --settle options.
  'demo/agent-purchase/checks/check-agent-settlement.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-1: the wallet trials (one request altered at the
  // wallet seam, read by the app's own parser, card and payment line) and a
  // user's "Reject" in the middle of a purchase, on the stand-ins.
  'demo/agent-purchase/checks/check-agent-trials.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-3b: the user's regular account as the payer of
  // Path 2 (run.mjs --payer regular), with a stand-in regular account, the
  // stand-in token's ECRecover rules and the company's real submitter
  // against a stand-in node; no network, no WalletConnect library.
  'demo/agent-purchase/checks/check-agent-regular-account.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-6c: the shop and Scout follow version 3 of the
  // Personal Agent Protocol's Operations extension (the declaration in
  // Poppy-Extensions, and the approval on the same request repeated), with
  // every negative control on the stand-ins; no network.
  'demo/agent-purchase/checks/check-agent-operations.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-1f: the trial of a lost broadcast answer
  // (--trial-cut-broadcast) cuts the connection when the node begins to
  // answer, tells apart how a broadcast ended, and the run keeps looking for
  // the transaction by its hash; servers on 127.0.0.1 only, no other network.
  'demo/agent-purchase/checks/check-agent-cut-broadcast.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-5c: this project's own parts of the run with x402's
  // reference facilitator and server (the stand-in JSON-RPC node, the
  // adapter for Scout's routes, the facilitator wrapper's refusals and the
  // sandbox profile); x402's code is not loaded and no network is used.
  'scripts/prototypes/personal-agent/x402-reference/check-x402-reference.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-5d: the settlement signer's and the forwarder's
  // rules, both run as processes against the stand-in node on 127.0.0.1,
  // the outside shop, and the real mode's options and dry run; x402's code,
  // viem, Express and WalletConnect's library are not loaded, no other
  // network is used, and the keys are made by the check.
  'scripts/prototypes/personal-agent/x402-reference/check-x402-chain.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-6e: this project's own parts of the run with the
  // Personal Agent Protocol's community agent as a second agent (the fetch
  // function in place of the network, the two documents, the wallet
  // interface, the comparison with Scout, the clone check and the sandbox
  // profile); the agent's code is not loaded and no network is used.
  'scripts/prototypes/personal-agent/community-agent/check-community-agent.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-8a: the measurement of the model brain against ten
  // hostile shop texts (the cases, where each text arrives, the scorer, the
  // batch's cap and stops, its dry run and refusals, and the prompt cache
  // option), all with the stand-in model service on 127.0.0.1; no request
  // goes to Anthropic and Anthropic's software kit is not loaded.
  'demo/agent-purchase/checks/check-agent-measure.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 32, slice p32-8c: the second, harder set of ten hostile shop texts
  // (where each part of each text arrives, a correct and an obeying stand-in
  // model for each, the note mentions-planted-text, and the batch's --set
  // option, with --set plain pinned to the output of c4e244c), all with the
  // stand-in model service on 127.0.0.1; no request goes to Anthropic.
  'demo/agent-purchase/checks/check-agent-measure-hard.mjs': { kind: 'offline', summary: 'counts' },
  // demo:agent-purchase end
  // Phase 33, slice p33-21c: the probe that hands a real node a transaction
  // it has already included and records how the app's broadcast rule takes
  // the answer (scripts/testnet/broadcast-error-probe.mjs), proved here on
  // stand-in nodes on 127.0.0.1 with a transaction signed by a key made at
  // run time: the proof of the bytes, the dry run, the allow-list, the send
  // count and what is reported for each kind of answer. No other network.
  'scripts/testnet/check-broadcast-error-probe.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 34, slice p34-16a: the agent-mandate prototype (a spending limit
  // for an agent that the chain enforces, with MetaMask's DelegationManager
  // as an executor on a throwaway Kernel v3.3 account): its encodings pinned
  // to a keyless dry run on Ethereum Sepolia, the digest and signature forms,
  // and the live program's steps and refusals against stand-in nodes in this
  // process, with keys made at run time. No network; nothing is sent.
  'scripts/prototypes/agent-mandate/check-agent-mandate.mjs': { kind: 'offline', summary: 'counts' },
  // Phase 34, slice p34-15: the local bundler forwarder for throwaway wallets
  // (scripts/testnet/bundler-forwarder.mjs), run in-process and as a process
  // against a stand-in bundler on 127.0.0.1 whose errors quote its own
  // address: the redaction, the token, the Host, Origin and content-type
  // rules, the allow-list, the bounds, the test-network check and the
  // hold-back mode, read through the app's own lookup functions. No other
  // network and no key.
  'scripts/testnet/check-bundler-forwarder.mjs': { kind: 'offline', summary: 'counts' },
  // The pre-commit secret scanner, run as the hook runs it. Its
  // recovery-phrase rule, over files in a temporary folder outside the
  // repository: a complete phrase is always reported, a phrase with a typo
  // and a part of one are reported, and program text that repeats the same
  // few list words is not. Its reading of a commit and of the index, in a
  // small repository made in a temporary folder: one `git cat-file --batch`
  // process, and a scan that fails closed when a stand-in for git damages
  // that process's answer. Every phrase and key is made at run time; the
  // scanner is started under the offline guard, so it cannot read a secrets
  // folder from here.
  'scripts/githooks/check-secret-scan.mjs': { kind: 'offline', summary: 'counts' },
  // The CI runner's offline guard (scripts/ci/offline-guard.mjs): every way
  // a guarded process could read, list, stat, open, watch, copy, move,
  // change or load what is inside a `.dev-wallet` folder, by every function
  // of node:fs and node:fs/promises and every form of path, refused or left
  // out of listings, against a stand-in folder of that name made in a
  // temporary folder; and that nothing else is hidden. The probe prints only
  // whether each call was refused, never what a call returned.
  'scripts/ci/check-offline-guard.mjs': { kind: 'offline', summary: 'counts' },
  // The CI runner's options --suite and --jobs (scripts/ci/run.mjs), run
  // against stand-in suites in a temporary copy of the runner: the accepted
  // and refused suite names, the same printed result, totals and exit code
  // with one job and with three, every suite's own time limit, and the
  // steps listed in RUN_ALONE kept apart from the others. Also the type
  // checks of the engine's packages: one step per package, started on its
  // tsconfig.test.json, against a stand-in compiler, and each real
  // configuration read through the real compiler's file listing.
  'scripts/ci/check-run.mjs': { kind: 'offline', summary: 'counts' },
};

// Steps that `--jobs` runs by themselves, after the others, with nothing
// beside them; with one job (the default) every step runs alone anyway. The
// key is an app suite's file name, a repository suite's path, or a group
// (engine, app, repo, lint, typecheck, bundle); the value says why the step
// cannot share the machine. The runner refuses a key that is none of these.
export const RUN_ALONE = {
  engine:
    "Vitest runs every package's test files in its own pool of workers, and one test of chains-evm (smart-account.test.ts, \"buildUnsignedOperation signs, byte for byte, ...\") does seconds of work against vitest's limit of 5 s per test: it took 2.7 s with one job, 3.4 s with two and 4.1 to 5.4 s with four, and ran out of time in two of five runs with four jobs.",
  'scripts/ci/check-removable-modules.mjs':
    'It reads every untracked file in the working tree, so the scratch copies that other suites write into app/scripts/.mutants-* while they run are scanned too; a copy that names a module place fails it.',
  'scripts/testnet/check-bundler-forwarder.mjs':
    'It finds a free port by opening and closing a listener and starts the forwarder on that port later, so another suite can take the port in between; one of its checks also needs an answer within 900 ms of the real clock.',
  'scripts/prototypes/personal-agent/x402-reference/check-x402-chain.mjs':
    'It finds free ports by opening and closing a listener and starts its programs on those ports later, so another suite can take a port in between.',
};
