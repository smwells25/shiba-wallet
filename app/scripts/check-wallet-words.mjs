// Entirely OFFLINE: the sentences of the wallet layer live in the string
// table (src/i18n/en.ts and es.ts) and nowhere else.
//
// A wallet module used to export some sentences twice: as an English
// constant and as a table entry with the same English, a check keeping the
// two equal. The constants listed in MOVED below are gone; their modules and
// the screens that showed them now name the table entry by its key. Nothing a
// user reads is meant to change, in English or in Spanish, so this suite
// renders every moved sentence, in every state of the code that shows it, in
// both languages, and compares the result with a record taken from the code
// before the move (fixtures/wallet-words-before.json):
//
//   1. the moved constants: each is gone from its module and named nowhere
//      in src/, and its key gives, in English and in Spanish, exactly the
//      sentence the constant gave before (the recorded value, with the
//      parameters the constant had built in). The one exception is KEPT
//      below: a constant that a script this suite may not change reads by
//      its name stays exported, its value made from the table in English
//      whatever the app's language, and no other file under src names it;
//   2. the wallet modules' behaviour: every sentence the moved code hands on
//      (an error's message, a describer's title and detail, the English
//      sentence wc-sent.ts puts in a WalletConnect view and the inbox, the
//      pending list's refusals, the off-line signing describer's titles and
//      the smart-account request's caption, the notifications handed to the
//      phone and the inbox entries recorded, the refusals of a damaged
//      price-alert list and of unreadable custom networks and the records
//      restore's failure for each, the message after a key is imported, the
//      refusals of the multi-signature and bridge modules, the bridge's status
//      details, amount placeholder and provider hint, the owner-change refusal
//      recovery.ts makes when it loads, the refusal of inheritance outside a
//      test network, what a spending-limit check hands on and the over-limit
//      message it builds, the app lock's copy for each kind of lock, its
//      refusals of a new PIN or passphrase, the phrase protection's status
//      lines and dialogs, and
//      the status and notes the notification and inbox modules hand to a
//      screen) for every choice it makes, each rendered with the app's
//      language set to English and to Spanish, equals the record; a title
//      that a screen keeps in its state and shows as it is, and an inbox
//      entry that is recorded and shown later, also have rows made in one
//      language and shown in the other; what leaves the screen or is handed
//      on in English is the same English whatever the language it was made
//      in;
//   3. the screens: every place in a .tsx file that shows a moved sentence
//      (t('key'), or before the move localize(CONSTANT), tx(CONSTANT),
//      <T>{CONSTANT}</T> or the bare constant), grouped by the component that
//      shows it and by what receives it (a Text, a <T>, a WarningBox, a
//      Button's title, a cardLink's hint, a longer text, ...; a receiver that
//      translates an English entry again is rendered so), renders in English
//      and in Spanish what the record says, and no such place is added or
//      lost; a place hands on English (translateIn('en', key)) only where
//      ENGLISH_PLACES lists it, with the reason. A place whose code moved
//      out of the screen's .tsx file into a flow hook (src/screens/bridge/
//      useBridgeFlow.ts, slice 36-11; src/screens/multisig/
//      useMultisigFlow.ts) keeps its row and its listed place under the old
//      names, held by behaviour instead (MOVED_PLACES: the screen run under
//      Node by bridge-trace.mjs or multisig-trace.mjs);
//   4. the language can change while the app runs: the component that shows
//      a moved sentence through t() (the nearest function whose name starts
//      with a capital letter; a render helper inside it runs in its render)
//      calls useI18n() itself, or a hook listed in SUBSCRIBING_HOOKS that
//      calls it (useFieldLabels), so a change of language re-renders it as the
//      <T> element or the translating receiver it replaced re-rendered
//      itself (a sentence handed to Alert.alert inside a handler is read
//      when the dialog opens, so it needs no re-render); and an error's
//      message stays English whatever the language was when the error was
//      made, as the constant was.
//
// The record is rewritten only by `node scripts/check-wallet-words.mjs
// --record`, run on the code BEFORE a move (it reads the constants that a
// move removes; the constants of an earlier move, already gone, are taken
// from the record as it stands, and every row the record already holds must
// come out of the new recording unchanged); it prints every row it writes.
// After a deliberate rewording of a moved sentence (in English or in Spanish)
// the record must be taken again from the reworded tree and the change named
// in its review.
//
// Each rule is shown to catch a planted mutant. A mutant that cannot be built
// (its anchor is gone) is a FAIL line, never a silent pass.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { BROADCAST_TIMEOUT_MS, BroadcastTimeoutError, BroadcastUnansweredError, LAYERZERO_OFT_PROVIDER_ID, serializeSessionKeyGrant } from '@shiba-wallet/chains-evm';
import { check, failed, memoryStore, passed, writeModuleCopies } from './harness.mjs';
import { appSource, createSourceQuery } from './source-query.mjs';
import { runScenario as runBridgeScenario, scenarios as bridgeScenarios } from './bridge-trace.mjs';
import { runScenario as runMultisigScenario, scenarios as multisigScenarios } from './multisig-trace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const RECORD = join(HERE, 'fixtures', 'wallet-words-before.json');
const recording = process.argv.includes('--record');

const I = await import('../src/i18n/index.ts');
const bcast = await import('../src/wallet/broadcast-outcome.ts');
const wcSent = await import('../src/wallet/wc-sent.ts');
const pending = await import('../src/wallet/pending-transactions.ts');
const coldSign = await import('../src/wallet/cold-signing.ts');
const coldAa = await import('../src/wallet/cold-aa.ts');
const delegation = await import('../src/wallet/delegation.ts');
const inboxModule = await import('../src/wallet/inbox.ts');
const notifications = await import('../src/wallet/notifications.ts');
const priceAlerts = await import('../src/wallet/price-alerts.ts');
const recordsBackup = await import('../src/wallet/records-backup.ts');
const importedKeys = await import('../src/wallet/imported-keys.ts');
const customNetworks = await import('../src/wallet/custom-networks.ts');
const activitySentences = await import('../src/wallet/activity-sentences.ts');
const notesModule = await import('../src/wallet/notes.ts');
const tokenDiscovery = await import('../src/wallet/token-discovery.ts');
const multisigModule = await import('../src/wallet/multisig.ts');
const bridgeModule = await import('../src/wallet/bridge.ts');
const watchOnly = await import('../src/wallet/watch-only.ts');
const recoveryModule = await import('../src/wallet/recovery.ts');
const inheritanceModule = await import('../src/wallet/inheritance.ts');
const approvalsModule = await import('../src/wallet/approvals.ts');
const spendingModule = await import('../src/wallet/spending-policy.ts');
const recurringModule = await import('../src/wallet/recurring.ts');
const dcaModule = await import('../src/wallet/dca.ts');
const subscriptionsModule = await import('../src/wallet/subscriptions.ts');
const simulationModule = await import('../src/wallet/simulation.ts');
const endpointProbe = await import('../src/config/endpoint-probe.ts');
const endpointUrl = await import('../src/config/endpoint-url.ts');
const evmChain = await import('../src/config/evm-chain.ts');
const readinessModule = await import('../src/config/readiness.ts');
const accountIds = await import('../src/wallet/account-ids.ts');
const ensNames = await import('../src/wallet/ens-names.ts');
const historyController = await import('../src/wallet/history-controller.ts');
const passkeysModule = await import('../src/wallet/passkeys.ts');
const portfolioModule = await import('../src/wallet/portfolio.ts');
const riskModule = await import('../src/wallet/risk.ts');
const screenProtection = await import('../src/wallet/screen-protection.ts');
const sendModule = await import('../src/wallet/send.ts');
const sessionsModule = await import('../src/wallet/sessions.ts');
const splTokens = await import('../src/wallet/spl-tokens.ts');
const tokenGas = await import('../src/wallet/token-gas.ts');
const tokensModule = await import('../src/wallet/tokens.ts');
const aaConfigModule = await import('../src/wallet/aa-config.ts');
const aaWording = await import('../src/wallet/aa-wording.ts');
const aaDisplay = await import('../src/wallet/aa-display.ts');
const aaModule = await import('../src/wallet/aa.ts');
const walletConnect = await import('../src/wallet/walletconnect.ts');
const duressModule = await import('../src/wallet/duress.ts');
const pinModule = await import('../src/wallet/pin.ts');
const lockModule = await import('../src/wallet/lock.ts');
const pinCostModule = await import('../src/wallet/pin-cost.ts');
const phraseProtectionCopy = await import('../src/wallet/phrase-protection-copy.ts');
const { STORE_KEYS } = await import('../src/wallet/store-keys.ts');
const { buildSubscription, subscriptionTokenChoices } = await import('../src/wallet/subscriptions.ts');
const { recurringDueState, recurringGrantFor, recurringMeta } = await import('../src/wallet/recurring.ts');
const { DCA_SOURCE } = await import('../src/wallet/sessions.ts');

const WAIT = Math.round(BROADCAST_TIMEOUT_MS / 1000);
const POLL = Math.round(pending.PENDING_POLL_MS / 1000);
const BO = 'src/wallet/broadcast-outcome.ts';
const PT = 'src/wallet/pending-transactions.ts';
const CS = 'src/wallet/cold-signing.ts';
const CA = 'src/wallet/cold-aa.ts';
const DL = 'src/wallet/delegation.ts';
const IB = 'src/wallet/inbox.ts';
const NT = 'src/wallet/notifications.ts';
const PA = 'src/wallet/price-alerts.ts';
const RB = 'src/wallet/records-backup.ts';
const IK = 'src/wallet/imported-keys.ts';
const CN = 'src/wallet/custom-networks.ts';
const AS = 'src/wallet/activity-sentences.ts';
const NO = 'src/wallet/notes.ts';
const TD = 'src/wallet/token-discovery.ts';
const MS = 'src/wallet/multisig.ts';
const BR = 'src/wallet/bridge.ts';
const WO = 'src/wallet/watch-only.ts';
const RC = 'src/wallet/recovery.ts';
const IH = 'src/wallet/inheritance.ts';
const AP = 'src/wallet/approvals.ts';
const SP = 'src/wallet/spending-policy.ts';
const RE = 'src/wallet/recurring.ts';
const DC = 'src/wallet/dca.ts';
const SU = 'src/wallet/subscriptions.ts';
const SI = 'src/wallet/simulation.ts';
const EP = 'src/config/endpoint-probe.ts';
const EU = 'src/config/endpoint-url.ts';
const EC = 'src/config/evm-chain.ts';
const RD = 'src/config/readiness.ts';
const AI = 'src/wallet/account-ids.ts';
const ENS = 'src/wallet/ens-names.ts';
const HC = 'src/wallet/history-controller.ts';
const PK = 'src/wallet/passkeys.ts';
const PF = 'src/wallet/portfolio.ts';
const RK = 'src/wallet/risk.ts';
const SX = 'src/wallet/screen-protection.ts';
const SN = 'src/wallet/send.ts';
const SE = 'src/wallet/sessions.ts';
const SL = 'src/wallet/spl-tokens.ts';
const TG = 'src/wallet/token-gas.ts';
const TK = 'src/wallet/tokens.ts';
const AC = 'src/wallet/aa-config.ts';
const AW = 'src/wallet/aa-wording.ts';
const AD = 'src/wallet/aa-display.ts';
const AA = 'src/wallet/aa.ts';
const WCM = 'src/wallet/walletconnect.ts';
const WS = 'src/wallet/wc-sent.ts';
const DU = 'src/wallet/duress.ts';
const PN = 'src/wallet/pin.ts';
const LK = 'src/wallet/lock.ts';
const PC = 'src/wallet/pin-cost.ts';
const PP = 'src/wallet/phrase-protection-copy.ts';
const MULTISIG_KEY = STORE_KEYS.multisig.name;
// The delegate's short address as the upgrade explanation names it.
const DELEGATE_SHORT = delegation.shortDelegate(delegation.WALLET_7702_DELEGATE);

// The moved constants: [module, exported name, key, the parameters the
// constant had built in]. Each was byte for byte the key's English with those
// parameters (shown when the record was taken; see `constants` in the record).
const MOVED = [
  [BO, 'BROADCAST_OUTCOME_UNKNOWN_TITLE', 'broadcast.unknown.title'],
  [BO, 'BROADCAST_TX_UNKNOWN_SENTENCE', 'broadcast.tx.unknown', { seconds: WAIT, poll: POLL }],
  [BO, 'BROADCAST_TX_UNKNOWN_UNLISTED_SENTENCE', 'broadcast.tx.unknownUnlisted', { seconds: WAIT }],
  [BO, 'BROADCAST_USEROP_UNKNOWN_SENTENCE', 'broadcast.userop.unknown', { seconds: WAIT }],
  [BO, 'BROADCAST_USEROP_UNKNOWN_UNLISTED_SENTENCE', 'broadcast.userop.unknownUnlisted', { seconds: WAIT }],
  [BO, 'BROADCAST_UNKNOWN_SENTENCE', 'broadcast.unknown', { seconds: WAIT }],
  [BO, 'BROADCAST_OUTCOME_OPEN_TITLE', 'broadcast.open.title'],
  [BO, 'BROADCAST_TX_OPEN_SENTENCE', 'broadcast.tx.open', { poll: POLL }],
  [BO, 'BROADCAST_TX_OPEN_UNLISTED_SENTENCE', 'broadcast.tx.openUnlisted'],
  [BO, 'BROADCAST_USEROP_OPEN_SENTENCE', 'broadcast.userop.open'],
  [BO, 'BROADCAST_USEROP_OPEN_UNLISTED_SENTENCE', 'broadcast.userop.openUnlisted'],
  [BO, 'BROADCAST_OPEN_SENTENCE', 'broadcast.open'],
  [BO, 'BROADCAST_OUTCOME_NONCE_USED_TITLE', 'broadcast.nonceUsed.title'],
  [BO, 'BROADCAST_TX_NONCE_USED_SENTENCE', 'broadcast.tx.nonceUsed', { poll: POLL }],
  [BO, 'BROADCAST_TX_NONCE_USED_UNLISTED_SENTENCE', 'broadcast.tx.nonceUsedUnlisted'],
  [BO, 'BROADCAST_ALREADY_HANDED_OVER_TITLE', 'broadcast.handedOver.title'],
  [BO, 'BROADCAST_ALREADY_HANDED_OVER_SENTENCE', 'broadcast.handedOver'],
  [BO, 'BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE', 'broadcast.handedOverUnlisted'],
  [PT, 'PENDING_READ_ONLY_MESSAGE', 'pending.unreadable'],
  [PT, 'SOLANA_NO_REPLACEMENT_SENTENCE', 'pending.solana.cannotReplace'],
  [PT, 'CANCEL_EXPLAINER', 'pending.replace.cancelExplainer'],
  [PT, 'SPEED_UP_EXPLAINER', 'pending.replace.speedUpExplainer'],
  [PT, 'REPLACEMENT_SPENDING_NOTE', 'pending.replace.spendingNote'],
  [CS, 'COLD_SIGN_CHOICE_TITLE', 'home.link.coldSign'],
  [CS, 'COLD_SIGN_SCREEN_TITLE', 'home.link.coldSign'],
  [CS, 'COLD_SIGN_LINK_HINT', 'home.link.coldSign.hint'],
  [CS, 'COLD_SIGN_QR_CONTENTS', 'coldSign.qrContents'],
  [CS, 'COLD_SIGN_CHECK_ON_SIGNER', 'coldSign.checkOnSigner'],
  [CS, 'COLD_SIGN_FORMAT_NOTE', 'coldSign.format'],
  [CS, 'COLD_SIGN_SCAN_NOTE', 'coldSign.scanNote'],
  [CS, 'COLD_SIGN_REVIEW_AGAIN_NOTE', 'coldSign.keptWhileOpen'],
  [CS, 'COLD_SIGN_SHOW_BUTTON', 'coldSign.show'],
  [CS, 'COLD_SIGN_SCAN_BUTTON', 'coldSign.scanSignature'],
  [CS, 'COLD_SIGN_CHECK_PASTED_BUTTON', 'coldSign.checkPasted'],
  [CS, 'COLD_SIGN_BROADCAST_BUTTON', 'coldSign.broadcast'],
  [CS, 'COLD_SIGN_SCAN_RATIONALE', 'coldAa.scanRationale'],
  [CS, 'COLD_SIGN_QR_TOO_LARGE', 'coldSign.tooLarge'],
  [CA, 'COLD_AA_REQUEST_CAPTION', 'coldAa.requestCaption'],
  [CA, 'COLD_AA_NOT_SENT_TITLE', 'sessions.notSent'],
  [CA, 'COLD_AA_SWITCH_LABEL', 'coldAa.switch'],
  [CA, 'COLD_AA_SWITCH_HINT', 'coldAa.switch.hint'],
  [CA, 'COLD_AA_ACCOUNT_NOTE', 'coldAa.accountNote'],
  [CA, 'COLD_AA_PAYMASTER_NOT_USED_NOTE', 'coldAa.paymasterNotUsed'],
  [CA, 'COLD_AA_OWNER_ROW_LABEL', 'coldAa.ownerRow'],
  [CA, 'COLD_AA_ESTIMATE_PASSED', 'send.aa.estimatePassed'],
  [CA, 'COLD_AA_QR_CONTENTS', 'coldAa.qrContents'],
  [CA, 'COLD_AA_CHECK_ON_SIGNER', 'coldAa.checkOnSigner'],
  [CA, 'COLD_AA_FORMAT_NOTE', 'coldAa.formatNote'],
  [CA, 'COLD_AA_FEES_FIXED_NOTE', 'coldAa.feesFixed'],
  [CA, 'COLD_AA_SCAN_NOTE', 'coldAa.scanNote'],
  [CA, 'COLD_AA_REVIEW_AGAIN_NOTE', 'coldAa.reviewAgain'],
  [CA, 'COLD_AA_SUBMIT_BUTTON', 'coldAa.submit'],
  [CA, 'COLD_AA_SCAN_RATIONALE', 'coldAa.scanRationale'],
  [DL, 'PENDING_UPGRADE_UNAVAILABLE_WARNING', 'upgrade.pendingNotDeployed'],
  [DL, 'UPGRADE_EXPLANATION', 'upgrade.explanation.addressStays', { contract: DELEGATE_SHORT }],
  [DL, 'UPGRADE_RECEIVE_NOTE', 'delegation.receiveNote'],
  [DL, 'SET_CODE_WARNING', 'delegation.setCodeWarning'],
  [DL, 'SET_CODE_NO_SIMULATION_NOTE', 'upgrade.noSimulation.upgrade'],
  [DL, 'REVOKE_NO_SIMULATION_NOTE', 'upgrade.noSimulation.revoke'],
  [DL, 'REVOKE_NOTE', 'upgrade.revokeNote'],
  [DL, 'FOREIGN_DELEGATE_WARNING', 'home.delegation.foreign'],
  [IB, 'INBOX_INTRO', 'inbox.intro'],
  [IB, 'INBOX_PIN_NOTE', 'inbox.pinNote'],
  [IB, 'INBOX_PASSPHRASE_NOTE', 'inbox.passphraseNote'],
  [IB, 'INBOX_SCHEDULED_NOTE', 'inbox.scheduledNote'],
  [IB, 'INBOX_SCHEDULED_NOTE_IOS', 'inbox.scheduledNoteIos'],
  [IB, 'INBOX_EMPTY', 'inbox.empty'],
  [IB, 'INBOX_READ_ONLY_MESSAGE', 'inbox.readOnly'],
  [IB, 'INBOX_LOAD_FAILED_MESSAGE', 'inbox.unreadable'],
  [IB, 'INBOX_RECORD_FAILED_MESSAGE', 'inbox.recordFailed'],
  [IB, 'INBOX_RESET_TITLE', 'inbox.reset.title'],
  [IB, 'INBOX_RESET_BODY', 'inbox.reset.body'],
  [IB, 'INBOX_MARK_ALL_READ', 'inbox.markAllRead'],
  [NT, 'NOTIFICATIONS_SWITCH_LABEL', 'settings.notifications.switch'],
  [NT, 'NOTIFICATIONS_WHAT_NOTE', 'settings.notifications.what'],
  [NT, 'NOTIFICATIONS_PRIVACY_NOTE', 'settings.notifications.privacy'],
  [NT, 'NOTIFICATIONS_LIMITS_NOTE', 'settings.notifications.limits'],
  [NT, 'NOTIFICATIONS_LIMITS_NOTE_IOS', 'settings.notifications.limitsIos'],
  [NT, 'RECURRING_DUE_TITLE', 'inbox.recurringDue.title'],
  [NT, 'RECURRING_DUE_BODY', 'inbox.recurringDue.body'],
  [NT, 'RECURRING_SWAP_DUE_TITLE', 'inbox.swapDue.title'],
  [NT, 'RECURRING_SWAP_DUE_BODY', 'inbox.swapDue.body'],
  [NT, 'TAKEOVER_TITLE', 'inbox.takeover.title'],
  [NT, 'TAKEOVER_BODY', 'inbox.takeover.body'],
  [NT, 'PRICE_ALERT_TITLE', 'inbox.kind.priceAlert'],
  [NT, 'PRICE_ALERT_BODY', 'inbox.priceAlert.body'],
  [NT, 'NOTIFICATIONS_DENIED_TEXT', 'settings.notifications.denied'],
  [PA, 'PRICE_ALERTS_DAMAGED_MESSAGE', 'priceAlerts.damaged'],
  [PA, 'PRICE_ALERTS_TITLE', 'home.link.priceAlerts'],
  [PA, 'PRICE_ALERTS_INTRO', 'priceAlerts.intro'],
  [PA, 'PRICE_ALERTS_CHECK_NOTE', 'priceAlerts.how.check'],
  [PA, 'PRICE_ALERTS_HYSTERESIS_NOTE', 'priceAlerts.how.rearm'],
  [PA, 'PRICE_ALERTS_STORAGE_NOTE', 'priceAlerts.how.storage'],
  [PA, 'PRICE_ALERTS_FIAT_OFF_NOTE', 'priceAlerts.fiatOff'],
  [PA, 'PRICE_ALERTS_NOTIFY_ON_NOTE', 'priceAlerts.how.notifyOn'],
  [PA, 'PRICE_ALERTS_NOTIFY_OFF_NOTE', 'priceAlerts.how.notifyOff'],
  [PA, 'PRICE_ALERTS_EXPO_GO_NOTE', 'priceAlerts.how.expoGo'],
  [RB, 'RECORDS_BACKUP_SECTION_TITLE', 'settings.section.recordsBackup'],
  [RB, 'RECORDS_BACKUP_WHAT_NOTE', 'recordsBackup.what'],
  [RB, 'RECORDS_BACKUP_KEY_NOTE', 'recordsBackup.key'],
  [RB, 'RECORDS_BACKUP_NOT_INCLUDED_NOTE', 'recordsBackup.notIncluded'],
  [RB, 'RECORDS_BACKUP_MERGE_NOTE', 'recordsBackup.merge'],
  [RB, 'RECORDS_BACKUP_FILE_NOTE', 'recordsBackup.file'],
  [RB, 'RECORDS_BACKUP_EXPORT_BUTTON', 'recordsBackup.export'],
  [RB, 'RECORDS_BACKUP_IMPORT_BUTTON', 'recordsBackup.import'],
  [RB, 'RECORDS_BACKUP_CONFIRM_TITLE', 'recordsBackup.confirmTitle'],
  [IK, 'PHRASE_ACCOUNT_WAS_IMPORTED_TITLE', 'accounts.importedWas'],
  [IK, 'ACCOUNTS_PHRASE_ONLY_HINT', 'accounts.backupHint.phraseOnly'],
  [IK, 'ACCOUNTS_WITH_IMPORTED_HINT', 'accounts.backupHint.imported'],
  [IK, 'IMPORT_KEY_INTRO', 'importKey.intro'],
  [IK, 'IMPORT_KEY_TRUST_WARNING', 'importKey.warning'],
  [IK, 'IMPORT_KEY_CLIPBOARD_WARNING', 'importKey.clipboardNote'],
  [IK, 'REMOVE_IMPORTED_TITLE', 'accounts.removeImported.title'],
  [IK, 'REMOVE_IMPORTED_CONFIRM_TITLE', 'accounts.removeImported.confirmTitle'],
  [IK, 'REMOVE_IMPORTED_CONFIRM_MESSAGE', 'accounts.removeImported.confirmMessage'],
  [IK, 'REVEAL_IMPORTED_TITLE', 'accounts.revealImported.title'],
  [IK, 'REVEAL_IMPORTED_MESSAGE', 'accounts.revealImported.message'],
  [IK, 'REVEAL_IMPORTED_COPY_NOTE', 'importedKey.reveal.clipboardNote'],
  [CN, 'CUSTOM_NETWORKS_READ_ONLY_MESSAGE', 'settings.custom.readOnly'],
  [CN, 'NATIVE_SYMBOL_NOTE', 'settings.custom.symbolNote'],
  [CN, 'KEPT_ON_REMOVAL_SENTENCE', 'settings.custom.remove.kept'],
  [AS, 'ROW_DETAILS_UNAVAILABLE_LINE', 'activity.row.unavailable'],
  [AS, 'FAILED_INCOMING_TITLE', 'activity.failedIncoming'],
  [AS, 'ROW_DETAILS_LOADING_LABEL', 'activity.row.loading'],
  [NO, 'NOTE_PRIVACY_LINE', 'activity.note.privacy'],
  [TD, 'FIND_TOKENS_WARNING', 'tokens.find.warning'],
  [TD, 'KNOWN_STAKING_TOKEN_TAG', 'tokens.found.tagStaking'],
  [TD, 'UNTRACKED_TOKEN_TAG', 'tokens.found.tagUntracked'],
  [BR, 'BRIDGE_AMOUNT_PLACEHOLDER', 'bridge.amount.placeholder'],
  [BR, 'BRIDGE_CHOICE_NOTE', 'bridge.choiceNote'],
  [BR, 'BRIDGE_FEE_BEFORE_QUOTE', 'bridge.feeBeforeQuote'],
  [BR, 'BRIDGE_INTRO', 'bridge.intro'],
  [BR, 'BRIDGE_LOG_TOO_OLD', 'bridge.logTooOld'],
  [BR, 'BRIDGE_LOG_TOO_OLD_CCTP', 'bridge.logTooOldCctp'],
  [BR, 'BRIDGE_NATIVE_SMART_RECIPIENT_REFUSAL', 'bridge.refusal.nativeSmart'],
  [BR, 'BRIDGE_PROVIDER_COMING_NOTE', 'bridge.providerComing'],
  [BR, 'BRIDGE_RECORDS_NOTE', 'bridge.records.note'],
  [BR, 'BRIDGE_RECORDS_READ_ONLY_MESSAGE', 'bridge.records.readOnly'],
  [BR, 'BRIDGE_SINGLE_PROVIDER_NOTE', 'bridge.singleProvider'],
  [BR, 'BRIDGE_TIME_NOT_PROMISE', 'bridge.timeNotPromise'],
  [BR, 'BRIDGE_USDC_AMOUNT_PLACEHOLDER', 'bridge.amount.placeholderUsdc'],
  [BR, 'BRIDGE_USEROP_NOT_INCLUDED', 'bridge.userop.notIncluded'],
  [BR, 'BRIDGE_USEROP_RECEIPT_MALFORMED', 'bridge.userop.malformed'],
  [BR, 'BRIDGE_USEROP_REVERTED', 'bridge.userop.reverted'],
  [BR, 'BRIDGE_USEROP_WAITING', 'bridge.userop.waiting'],
  [BR, 'CCTP_FIRST_MINT_PAYMASTER_NOTE', 'bridge.cctp.firstMintPaymaster'],
  [MS, 'MULTISIG_ACCOUNTS_HEADING', 'readiness.multisig.title'],
  [MS, 'MULTISIG_ACCOUNTS_LIST_HINT', 'accounts.multisig.listHint'],
  [MS, 'MULTISIG_DEPLOYED_MATCH_NOTE', 'multisig.chain.match'],
  [MS, 'MULTISIG_DEPLOYED_NOT_VISIBLE_NOTE', 'multisig.chain.notVisible'],
  [MS, 'MULTISIG_DEPLOY_NOTE', 'multisig.deployNote'],
  [MS, 'MULTISIG_DEPOSIT_NOTE', 'multisig.depositNote'],
  [MS, 'MULTISIG_DEPOSIT_ROW_LABEL', 'aa.deposit.row'],
  [MS, 'MULTISIG_FEES_LINE', 'multisig.feesLine'],
  [MS, 'MULTISIG_FRESH_DEPLOY_NOTE', 'multisig.freshDeploy'],
  [MS, 'MULTISIG_FUND_AND_RETRY', 'multisig.fundAndRetry'],
  [MS, 'MULTISIG_PHRASE_SIGNER_ONLY', 'multisig.phraseSignerOnly'],
  [MS, 'MULTISIG_PREVIEW_NOTE', 'multisig.preview.note'],
  [MS, 'MULTISIG_PREVIEW_UNDEPLOYED_NOTE', 'multisig.preview.undeployed'],
  [MS, 'MULTISIG_QR_TOO_LARGE', 'multisig.qr.tooLarge'],
  [MS, 'MULTISIG_RECORDED_DEPLOY_COST_NOTE', 'multisig.funding.recordedDeploy'],
  [MS, 'MULTISIG_RECORDED_LATER_COST_NOTE', 'multisig.funding.recordedLater'],
  [MS, 'MULTISIG_SCAN_APPROVAL_NOTE', 'multisig.scan.approvalNote'],
  [MS, 'MULTISIG_SCAN_APPROVAL_RATIONALE', 'multisig.scan.approvalRationale'],
  [MS, 'MULTISIG_SCAN_APPROVAL_TITLE', 'multisig.scan.approval'],
  [MS, 'MULTISIG_SCAN_NEXT_TITLE', 'multisig.scan.next'],
  [MS, 'MULTISIG_SCAN_RECORD_NOTE', 'multisig.scan.recordNote'],
  [MS, 'MULTISIG_SCAN_RECORD_RATIONALE', 'multisig.scan.recordRationale'],
  [MS, 'MULTISIG_SCAN_RECORD_TITLE', 'multisig.scan.record'],
  [MS, 'MULTISIG_SCAN_REQUEST_NOTE', 'multisig.scan.requestNote'],
  [MS, 'MULTISIG_SCAN_REQUEST_RATIONALE', 'multisig.scan.requestRationale'],
  [MS, 'MULTISIG_SCAN_REQUEST_TITLE', 'multisig.scan.request'],
  [MS, 'MULTISIG_SCAN_START_OVER_TITLE', 'multisig.scan.startOver'],
  [MS, 'MULTISIG_SETTINGS_BLURB', 'settings.multisig.blurb'],
  [MS, 'MULTISIG_SINGLE_SIGNER_REFUSAL', 'multisig.config.singleSigner'],
  [MS, 'MULTISIG_STORE_DAMAGED', 'multisig.storeDamaged'],
  [MS, 'MULTISIG_SUBMITTER_APPROVAL_REFUSAL', 'multisig.approval.submitter'],
  [MS, 'MULTISIG_TITLE', 'readiness.multisig.title'],
  [MS, 'MULTISIG_UNAUDITED_NOTE', 'multisig.unaudited'],
  [MS, 'REMOVE_MULTISIG_TITLE', 'multisig.remove.title'],
  [WO, 'MULTISIG_ACCOUNT_NOTICE', 'home.multisig.notice'],
  [WO, 'MULTISIG_LIST_HINT', 'settings.multisig.listHint'],
  [WO, 'MULTISIG_OPEN_SCREEN_BUTTON', 'multisig.openScreen'],
  [WO, 'MULTISIG_RECEIVE_NOTE', 'receive.multisig.note'],
  [WO, 'MULTISIG_SWITCHER_LINE', 'accounts.switcher.multisigLine'],
  [WO, 'PHRASE_ACCOUNT_WAS_WATCHED_TITLE', 'accounts.watchedWas'],
  [WO, 'REMOVE_WATCH_ONLY_TITLE', 'accounts.stopWatching.title'],
  [WO, 'SWITCHER_INTRO_TOGGLE', 'accounts.switcher.whatIsBackedUp'],
  [WO, 'SWITCHER_SCROLL_HINT', 'switcher.scroll.moreBelow'],
  [WO, 'WATCHED_ADDRESS_RECEIVE_NOTE', 'receive.watched.note'],
  [WO, 'WATCHED_ADDRESS_TITLE', 'receive.title.watched'],
  [WO, 'WATCH_ADDRESS_BUTTON_HINT', 'accounts.watch.buttonHint'],
  [WO, 'WATCH_ADDRESS_INTRO', 'accounts.watch.intro'],
  [WO, 'WATCH_ADDRESS_PRIVACY_NOTE', 'accounts.watch.privacy'],
  [WO, 'WATCH_ONLY_ACCOUNTS_ROW_NOTE', 'accounts.watchOnly.rowNote'],
  [WO, 'WATCH_ONLY_LIST_HINT', 'accounts.watchOnly.listHint'],
  [WO, 'WATCH_ONLY_SWITCHER_LINE', 'accounts.switcher.watchOnlyLine'],
  [RC, 'APPROVER_WARNING', 'approveRec.warning'],
  [RC, 'GUARDIANS_AUDIT_NOTE', 'guardians.auditNote'],
  [RC, 'GUARDIANS_MAINNET_ACK', 'guardians.mainnetAck'],
  [RC, 'GUARDIANS_MAINNET_CONDITION', 'guardians.mainnetCondition'],
  [RC, 'GUARDIANS_TRADE_OFF', 'recovery.tradeOff'],
  [RC, 'GUARDIAN_SUBMITS_NOTE', 'recover.guardianSubmits'],
  [RC, 'NEW_WALLET_PAYS_NOTE', 'recover.newWalletPays'],
  [RC, 'NO_VETO_ACK_TEXT', 'guardians.noVetoAck'],
  [RC, 'OWNER_ROTATION_OLD_KEY_WARNING', 'rotation.warning'],
  [RC, 'PROPOSAL_DISCOVERY_NOTE', 'guardians.discovery'],
  [RC, 'RECOVERED_NOT_DERIVABLE_NOTE', 'receive.recovered.note'],
  [RC, 'RECOVERY_RECORD_NOTE', 'guardians.recordNote'],
  [IH, 'HEIRS_ON_GUARDIANS_NOTE', 'inherit.heirsOnGuardians'],
  [IH, 'HEIR_NEW_OWNER_NOTE', 'inherit.heirNewOwner'],
  [IH, 'HEIR_SIDE_NOTE', 'inherit.heirSide'],
  [IH, 'INHERITANCE_ACK_TEXT', 'inherit.ack'],
  [IH, 'INHERITANCE_PRODUCTION_NEEDS', 'inherit.productionNeeds'],
  [IH, 'INHERITANCE_REMOVE_NOTE', 'inherit.removeNote'],
  [IH, 'INHERITANCE_RISK_STATEMENT', 'inherit.risk'],
  [IH, 'INHERITANCE_TESTNET_ONLY', 'inherit.testnetOnly'],
  [IH, 'INHERITANCE_TITLE', 'readiness.inheritance.title'],
  [AP, 'APPROVALS_EXPLAINER', 'approvals.intro'],
  [AP, 'APPROVALS_SCOPE_NOTE', 'approvals.scope.trackedOnly'],
  [AP, 'NFT_UNCONFIGURED_NOTE', 'approvals.note.nftIndexerMissing'],
  [AP, 'NO_ENDPOINT_NOTE', 'approvals.noEndpoint'],
  [AP, 'REVOKE_ERC20_NOTE', 'approvals.revokeErc20Note'],
  [AP, 'REVOKE_OPERATOR_NOTE', 'approvals.revokeOperatorNote'],
  [AP, 'SEARCH_OLDER_ELSEWHERE_TITLE', 'approvals.searchElsewhere'],
  [AP, 'TESTNET_APPROVALS_SCOPE_NOTE', 'approvals.scope.testnetChecked'],
  [SP, 'SPENDING_BLOCK_TITLE', 'limits.blockTitle'],
  [SP, 'SPENDING_HONESTY_SENTENCE', 'settings.spending.honesty'],
  [SP, 'SPENDING_NOT_COUNTED_BEFORE_NOTE', 'limits.notCountedBefore'],
  [SP, 'SPENDING_NO_ONCHAIN_NOTE', 'limits.noOnchain'],
  [SP, 'SPENDING_OVERRIDE_ALLOWED_SENTENCE', 'limits.override.allowed'],
  [SP, 'SPENDING_OVERRIDE_OFF_SENTENCE', 'limits.override.off'],
  [SP, 'SPENDING_QUOTE_BASIS_NOTE', 'limits.quoteBasis'],
  [SP, 'SPENDING_REVIEW_CHECKED_NOTE', 'limits.reviewChecked'],
  [SP, 'SPENDING_SCREEN_EXPLAINER', 'limits.screenExplainer'],
  [SP, 'SPENDING_SECTION_TITLE', 'settings.section.spending'],
  [SP, 'SPENDING_SETTINGS_HINT', 'settings.spending.hint'],
  [SP, 'SPENDING_UNREADABLE_MESSAGE', 'limits.unreadable.message'],
  [SP, 'SPENDING_UNREADABLE_TITLE', 'limits.unreadable.title'],
  [DC, 'DCA_AUDIT_NOTE', 'dca.audit'],
  [DC, 'DCA_CARD_NOTE', 'dca.cardNote'],
  [DC, 'DCA_COMPLETED_TEXT', 'dca.completed'],
  [DC, 'DCA_ESTIMATE_RESERVATION_NOTE', 'sessions.dca.reservation'],
  [DC, 'DCA_FORM_INTRO', 'dca.form.intro'],
  [DC, 'DCA_INSTALL_PADDING_NOTE', 'dca.setupGas'],
  [DC, 'DCA_KEY_HOLDER_TEXT', 'sessions.holder.phoneOnly'],
  [DC, 'DCA_KEY_STATUS_TEXT', 'dca.key.heldHere'],
  [DC, 'DCA_PAY_PROMPT_NOTE', 'dca.confirmEach'],
  [DC, 'DCA_SPENDING_NOTE', 'dca.spendingNote'],
  [DC, 'DCA_START_NOTE', 'dca.startsWhen'],
  [DC, 'DCA_WHILE_OPEN_NOTE', 'dca.whileOpen'],
  [RE, 'DCA_KEY_GONE_TEXT', 'dca.key.goneNow'],
  [RE, 'RECURRING_AUDIT_NOTE', 'sessions.recurring.audit'],
  [RE, 'RECURRING_CARD_NOTE', 'sessions.recurring.cardNote'],
  [RE, 'RECURRING_COMPLETED_TEXT', 'sessions.recurring.completed'],
  [RE, 'RECURRING_FORM_INTRO', 'sessions.recurring.intro'],
  [RE, 'RECURRING_KEY_GONE_TEXT', 'recurring.key.goneNow'],
  [RE, 'RECURRING_KEY_HOLDER_TEXT', 'sessions.holder.phoneOnly'],
  [RE, 'RECURRING_KEY_STATUS_TEXT', 'recurring.key.heldHere'],
  [RE, 'RECURRING_LATER_SLICE_NOTE', 'sessions.recurring.reminders'],
  [RE, 'RECURRING_PAY_PROMPT_NOTE', 'sessions.recurring.payPrompt'],
  [RE, 'RECURRING_SPENDING_NOTE', 'sessions.recurring.spending'],
  [RE, 'RECURRING_START_NOTE', 'sessions.recurring.startsWhen'],
  [RE, 'RECURRING_WHILE_OPEN_NOTE', 'sessions.recurring.whileOpen'],
  [SI, 'PINNED_LENDING_TOKEN_TAG', 'preview.token.pinnedLending'],
  [SI, 'PINNED_STAKING_TOKEN_TAG', 'preview.token.pinnedStaking'],
  [SI, 'PREVIEW_FOOTNOTE', 'preview.footnote'],
  [SI, 'PREVIEW_MALFORMED_NOTE', 'preview.malformed'],
  [SI, 'PREVIEW_NO_CHANGES', 'preview.noChanges'],
  [SI, 'PREVIEW_NO_ENDPOINT_NOTE', 'preview.noEndpoint'],
  [SI, 'PREVIEW_TITLE', 'preview.title'],
  [SI, 'PREVIEW_UNREACHABLE_NOTE', 'preview.unreachable'],
  [SI, 'PREVIEW_UNSUPPORTED_NOTE', 'preview.unsupported'],
  [SU, 'INSTALLED_PERMISSION_ID_LABEL', 'sessions.installedPermissionId'],
  [SU, 'SUBSCRIPTION_AUDIT_NOTE', 'sessions.subscription.audit'],
  [SU, 'SUBSCRIPTION_EXPIRED_UNHANDED_TEXT', 'sessions.subscription.expiredUnhanded'],
  [SU, 'SUBSCRIPTION_KEY_CLIPBOARD_WARNING', 'subscriptions.handover.clipboard'],
  [SU, 'SUBSCRIPTION_KEY_EXPIRED_STATUS_TEXT', 'subscriptionKey.status.expiredStillHere'],
  [SU, 'SUBSCRIPTION_KEY_HOLDER_TEXT', 'sessions.holder.merchant'],
  [SU, 'SUBSCRIPTION_KEY_WARNING', 'sessions.subscription.keyWarning'],
  [SU, 'SUBSCRIPTION_START_NOTE', 'sessions.subscription.startsWhen'],
  [EP, 'ENDPOINT_ERROR_ANSWER_SENTENCE', 'network.failure.endpointErrorAnswer'],
  [EP, 'NO_ANSWER_SENTENCE', 'network.failure.noAnswerSentence'],
  [EU, 'INSECURE_ENDPOINT_MESSAGE', 'settings.insecureEndpoint'],
  [EC, 'MULTISIG_UNVERIFIED_NETWORK_NOTE', 'multisig.unverifiedNetwork'],
  [RD, 'PLAIN_BLOCKERS', 'readiness.blockers'],
  [RD, 'PLAIN_BLOCKERS_PROTECTED', 'readiness.blockers.protected'],
  [RD, 'PLAIN_BLOCKERS_UNPROTECTED', 'readiness.blockers.unprotected'],
  [AI, 'IMPORTED_KEY_NOT_BACKED_UP', 'notice.importedKey'],
  [AI, 'IMPORTED_KEY_NO_CHAIN', 'home.noChain.imported'],
  [AI, 'MULTISIG_NO_CHAIN', 'home.noChain.multisig'],
  [AI, 'WATCH_ONLY_NOTICE', 'notice.watchOnly'],
  [AI, 'WATCH_ONLY_NO_CHAIN', 'home.noChain.watchOnly'],
  [ENS, 'SEND_RECIPIENT_NAMES_HINT', 'send.recipient.namesHint'],
  [HC, 'LOAD_MORE_RETRY_FOOTER', 'activity.loadMoreRetry'],
  [PK, 'PASSKEY_AUDIT_NOTE', 'settings.passkey.audit'],
  [PK, 'PASSKEY_EXPLANATION', 'settings.passkey.explanation'],
  [PK, 'PASSKEY_GATE_NOTE', 'passkey.gate.expoGoNoModule'],
  [PK, 'PASSKEY_GATE_NOTE_NO_MODULE', 'passkey.gate.expoGoNoModule'],
  [PK, 'PASSKEY_GATE_NOTE_NO_RP_ID', 'passkey.gate.rpIdUnset'],
  [PK, 'PASSKEY_SELF_CALL_RISK', 'settings.passkey.risk'],
  [PK, 'PASSKEY_WIPE_NOTE', 'passkey.wipeNote'],
  [PF, 'PORTFOLIO_FIAT_OFF_NOTE', 'portfolio.fiatOff'],
  [PF, 'PORTFOLIO_NOT_COUNTED_NOTE', 'portfolio.notCounted'],
  [PF, 'PORTFOLIO_READS_NOTE', 'portfolio.note.readsBounded'],
  [PF, 'PORTFOLIO_ROUNDING_NOTE', 'portfolio.rounding'],
  [PF, 'PORTFOLIO_WATCHED_HEADING', 'portfolio.watched.title'],
  [PF, 'PORTFOLIO_WATCHED_NOTE', 'portfolio.watched.note'],
  [RK, 'CONTRACT_AGE_UNKNOWN_LINE', 'risk.age.uncheckedLine'],
  [RK, 'FIRST_INTERACTION_NONE_FOUND', 'risk.first.noneFound'],
  [SX, 'SCREEN_PROTECTION_ALWAYS_NOTE', 'settings.screenProtection.always'],
  [SX, 'SCREEN_PROTECTION_PLATFORM_NOTE', 'settings.screenProtection.platform'],
  [SX, 'SCREEN_PROTECTION_SWITCH_LABEL', 'settings.screenProtection.switch'],
  [SN, 'MINIMUM_FEE_REHEARSAL_HINT', 'settings.dev.minFee.hint'],
  [SN, 'MINIMUM_FEE_REHEARSAL_SWITCH_LABEL', 'settings.dev.minFee.switch'],
  [SN, 'MINIMUM_FEE_REHEARSAL_WARNING', 'send.minimumFeeRehearsal.warning'],
  [SE, 'ERC7715_LIMITATION_NOTE', 'wc.perm.erc7715Note'],
  [SE, 'SESSIONS_AUDIT_NOTE', 'sessions.audit'],
  [SE, 'SESSIONS_INSTALL_MODE_NOTE', 'sessions.installMode'],
  [SE, 'SESSIONS_WIPE_WARNING', 'sessions.wipeWarning'],
  [SL, 'SPL_DEVNET_HINT', 'spl.devnetHint'],
  [SL, 'SPL_MINT_ADDRESS_INVALID', 'spl.mintInvalid'],
  [TG, 'ERC7677_MARKUP_LABEL', 'tokenGas.erc7677.markupLabel'],
  [TG, 'ERC7677_MARKUP_VALUE', 'tokenGas.erc7677.markupValue'],
  [TG, 'TOKEN_GAS_ESTIMATE_AFTER_APPROVAL', 'tokenGas.circle.estimateAfterApproval'],
  [TG, 'TOKEN_GAS_FIXED_ORACLE_NOTE', 'tokenGas.oracle.baseSepolia'],
  [TG, 'TOKEN_GAS_SPREAD_NOTE', 'tokenGas.circle.spreadNote'],
  [TK, 'REBASING_TOKEN_NOTE', 'home.rebasing'],
  [AC, 'KERNEL_BUNDLER_NOTE', 'aa.kernelNote.alchemy'],
  [AW, 'AA_DEPOSIT_NOTE', 'aa.deposit.note'],
  [AW, 'AA_DEPOSIT_ROW_LABEL', 'aa.deposit.row'],
  [AW, 'AA_SELF_PAID_FEE_SENTENCE', 'aa.fee.selfPaid'],
  [AW, 'KERNEL_DEPLOYMENT_NEUTRAL_NOTE', 'aa.kernelNote.neutral'],
  [AW, 'KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE', 'aa.kernelNote.noBundler'],
  [AD, 'SMART_ACCOUNT_NOT_DEPLOYED_NOTE', 'receive.smart.notDeployed'],
  [AA, 'PREVIEW_AA_BATCH_NOTE', 'preview.aaBatch.note'],
  [SI, 'PREVIEW_AA_NOTE', 'preview.aaNote'],
  [WCM, 'IDENTITY_RISK_SWITCH_LABEL', 'wc.identity.approveAnyway'],
  [WCM, 'WC_PROJECT_ID_BUILT_IN_STATUS', 'settings.wc.status.builtIn'],
  [WCM, 'WC_PROJECT_ID_CLEAR_A11Y_LABEL', 'settings.wc.clear.a11y'],
  [WCM, 'WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE', 'settings.wc.clear.message'],
  [WCM, 'WC_PROJECT_ID_CLEAR_CONFIRM_TITLE', 'settings.wc.clear.title'],
  [WCM, 'WC_PROJECT_ID_CLEAR_LABEL', 'settings.wc.clear.label'],
  [WCM, 'WC_PROJECT_ID_SAVED_STATUS', 'settings.wc.status.saved'],
  [WS, 'WC_SENT_FOR_UNKNOWN_INBOX', 'wc.sent.forUnknown'],
  [WS, 'WC_SENT_PENDING_LINE', 'wc.sent.waitingReceipt'],
  [WS, 'WC_SENT_REVERTED_LINE', 'send.aa.reverted'],
  [WS, 'WC_SENT_TIMEOUT_LINE', 'send.aa.noReceipt'],
  [DU, 'APP_LOCK_BACKUP_NOTE', 'settings.appLock.backupNote'],
  [DU, 'APP_LOCK_KIND_CHOICE_LABEL', 'settings.appLock.kindLabel'],
  [DU, 'APP_LOCK_OFF_STATUS', 'settings.appLock.offStatus'],
  [DU, 'APP_LOCK_SWITCH_LABEL', 'settings.appLock.switch'],
  [DU, 'APP_PIN_COSTS_NOTE', 'settings.appPin.costs'],
  [DU, 'APP_PIN_LIMITS_NOTE', 'settings.appPin.limits'],
  [DU, 'APP_PIN_ON_STATUS', 'settings.appPin.on'],
  [DU, 'APP_PIN_SECTION_TITLE', 'settings.section.appPin'],
  [DU, 'APP_PIN_WHAT_NOTE', 'settings.appPin.what'],
  [DU, 'AUTO_LOCK_WITH_PASSPHRASE_NOTE', 'settings.autoLock.withPassphraseNote'],
  [DU, 'AUTO_LOCK_WITH_PIN_NOTE', 'settings.autoLock.withPinNote'],
  [DU, 'DURESS_BACKUP_NOTE', 'settings.duress.pin.backup'],
  [DU, 'DURESS_EXPLANATION', 'settings.duress.pin.explanation'],
  [DU, 'DURESS_FUNDING_NOTE', 'settings.duress.funding'],
  [DU, 'DURESS_HONEST_CLAIM', 'settings.duress.pin.claim'],
  [DU, 'DURESS_NEEDS_PIN', 'settings.duress.pin.needs'],
  [DU, 'DURESS_NOT_SET_STATUS', 'settings.duress.pin.notSet'],
  [DU, 'DURESS_SECTION_TITLE', 'settings.duress.pin.title'],
  [DU, 'DURESS_SET_STATUS', 'settings.duress.pin.set'],
  [DU, 'LOCK_SAME_KIND_NOTE', 'settings.appLock.sameKind'],
  [DU, 'LOCK_STRENGTH_NOTE', 'settings.appLock.strength'],
  [DU, 'NOTIFICATIONS_OFF_WITH_PASSPHRASE', 'settings.notifications.offWithPassphrase'],
  [DU, 'NOTIFICATIONS_OFF_WITH_PIN', 'settings.notifications.offWithPin'],
  [DU, 'PASSPHRASE_ADVICE', 'settings.appLock.passphraseAdvice'],
  [DU, 'PASSPHRASE_KEYBOARD_NOTE', 'settings.appLock.keyboardNote'],
  [DU, 'PASSPHRASE_NO_COPY_NOTE', 'settings.appLock.noCopy'],
  [DU, 'PIN_BACKUP_MISMATCH', 'settings.appLock.backupMismatch'],
  [DU, 'PIN_PAD_TITLE', 'lock.pin.prompt'],
  [DU, 'REMOVE_DURESS_CONFIRM_BODY', 'settings.duress.pin.remove.body'],
  [DU, 'REMOVE_DURESS_CONFIRM_TITLE', 'settings.duress.pin.remove.title'],
  [DU, 'REMOVE_PIN_CONFIRM_BODY', 'settings.appLock.remove.body'],
  [DU, 'REMOVE_PIN_CONFIRM_TITLE', 'settings.appPin.remove.title'],
  [DU, 'REMOVE_PIN_WITH_DURESS_BODY', 'settings.appPin.remove.withDuress'],
  [DU, 'SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE', 'settings.screenProtection.withPassphrase'],
  [DU, 'SCREEN_PROTECTION_WITH_PIN_NOTE', 'settings.screenProtection.withPin'],
  [LK, 'AUTO_LOCK_HINT_WITH_PASSPHRASE', 'settings.autoLock.hintWithPassphrase'],
  [LK, 'AUTO_LOCK_HINT_WITH_PIN', 'settings.autoLock.hintWithPin'],
  [PP, 'CANCELLED_TEXT', 'settings.protect.cancelled'],
  [PP, 'NOT_ATTEMPTED_TEXT', 'settings.protect.notAttempted'],
  [PP, 'NO_STRONG_BIOMETRICS_TEXT', 'settings.protect.noStrongBiometrics'],
  [PP, 'POLICY_OFF_TEXT', 'settings.protect.policyOff'],
  [PP, 'PROTECT_BUTTON_TITLE', 'settings.protect.titleButton'],
  [PP, 'PROTECT_CONFIRM_MESSAGE', 'settings.protect.message'],
  [PP, 'PROTECT_CONFIRM_TITLE', 'settings.protect.title'],
  [PP, 'REVERTED_TEXT', 'settings.protect.reverted'],
  [PP, 'STANDARD_COPY_NOTE', 'settings.protect.standardCopy'],
  [PC, 'PIN_COST_BUTTON', 'settings.pinCost.button'],
  [PC, 'PIN_COST_NATIVE_STOP_NOTE', 'settings.pinCost.nativeStop'],
  [PC, 'PIN_COST_RESULT_NOTE', 'settings.pinCost.resultNote'],
  [PC, 'PIN_COST_STOP_BUTTON', 'settings.pinCost.stop'],
  [PN, 'PASSPHRASE_CONTROL_MESSAGE', 'settings.appLock.phr.control'],
  [PN, 'PASSPHRASE_EDGE_SPACE_MESSAGE', 'settings.appLock.phr.edgeSpace'],
  [PN, 'PASSPHRASE_INVALID_TEXT_MESSAGE', 'settings.appLock.phr.invalidText'],
  [PN, 'PASSPHRASE_LENGTH_MESSAGE', 'settings.appLock.phr.length'],
  [PN, 'PASSPHRASE_MISMATCH_MESSAGE', 'settings.appLock.phr.mismatch'],
  [PN, 'PASSPHRASE_NOT_USABLE_MESSAGE', 'settings.appLock.phr.notUsable'],
  [PN, 'PASSPHRASE_PHRASE_WORDS_MESSAGE', 'settings.appLock.phr.phraseWords'],
  [PN, 'PASSPHRASE_WAIT_OVER_MESSAGE', 'lock.phr.waitOver'],
  [PN, 'PIN_FORMAT_MESSAGE', 'settings.appLock.pin.format'],
  [PN, 'PIN_MISMATCH_MESSAGE', 'settings.appLock.pin.mismatch'],
  [PN, 'PIN_NOT_USABLE_MESSAGE', 'settings.appLock.pin.notUsable'],
  [PN, 'PIN_WAIT_OVER_MESSAGE', 'lock.pin.waitOver'],
].map(([module, name, key, params]) => ({ module, name, key, params }));
const MOVED_BY_NAME = new Map(MOVED.map((m) => [m.name, m]));
const MOVED_KEYS = new Set(MOVED.map((m) => m.key));

// The moved constants that stay exported under their name, each with the
// reason. Such a constant is made from the table (translateIn('en', key)), so
// its English is written once; no other file under src names it, and every
// screen shows the key through t().
const KEPT = new Map([
  ['COLD_SIGN_QR_TOO_LARGE', 'scripts/testnet/cold-signer.mjs reads cs.COLD_SIGN_QR_TOO_LARGE as the message of the error it throws, and no change is made to a script under scripts/testnet that cannot be run to check it'],
  ['SUBSCRIPTION_KEY_WARNING', 'docs/THREAT_MODEL.md (T-98), docs/ARCHITECTURE.md and docs/PERSONAL_AGENT_THREATS.md cite SUBSCRIPTION_KEY_WARNING in subscriptions.ts by name as the statement the key hand-over shows, and this change does not edit those documents'],
  ['SUBSCRIPTION_KEY_CLIPBOARD_WARNING', 'docs/THREAT_MODEL.md (T-98) cites SUBSCRIPTION_KEY_CLIPBOARD_WARNING by name as the warning shown with the Copy button of the key hand-over, and this change does not edit that document'],
  ['IMPORTED_KEY_NOT_BACKED_UP', 'docs/ARCHITECTURE.md cites IMPORTED_KEY_NOT_BACKED_UP by name as the warning every screen that shows an imported account renders, and this change does not edit that document'],
  ['PASSKEY_GATE_NOTE_NO_RP_ID', 'docs/PERSONAL_AGENT_THREATS.md cites PASSKEY_GATE_NOTE_NO_RP_ID by name as the refusal passkeyGate gives while the passkey domain is the placeholder, and this change does not edit that document'],
  ['PASSKEY_SELF_CALL_RISK', 'docs/THREAT_MODEL.md cites PASSKEY_SELF_CALL_RISK in passkeys.ts by name as the risk shown before a passkey is added, and this change does not edit that document'],
  ['ERC7715_LIMITATION_NOTE', 'docs/PERSONAL_AGENT_THREATS.md cites ERC7715_LIMITATION_NOTE by name as the note the approval sheet shows on an ERC-7715 request, and this change does not edit that document'],
  ['SESSIONS_WIPE_WARNING', 'docs/PERSONAL_AGENT_THREATS.md, docs/SESSION_KEYS.md and docs/THREAT_MODEL.md cite SESSIONS_WIPE_WARNING by name as the warning that sessions are lost with the wallet, and this change does not edit those documents'],
  ['REBASING_TOKEN_NOTE', 'docs/THREAT_MODEL.md cites REBASING_TOKEN_NOTE by name as the note shown beside a rebasing token, and tokens.ts rebasingTokenNote still returns it in English for the Home row and the preview, which show it through localize'],
  ['APP_PIN_LIMITS_NOTE', 'docs/THREAT_MODEL.md (T-09) cites APP_PIN_LIMITS_NOTE in duress.ts by name as the limits that the Settings copy of the app PIN states, and docs/DURESS_WALLET.md names it as the PIN form of the limits note; this change does not edit those documents'],
  ['DURESS_BACKUP_NOTE', 'docs/DURESS_WALLET.md cites DURESS_BACKUP_NOTE in duress.ts by name as the backup note of the duress PIN, and this change does not edit that document'],
  ['DURESS_HONEST_CLAIM', 'docs/DURESS_WALLET.md cites DURESS_HONEST_CLAIM by name as the honest claim the Duress PIN section renders, and this change does not edit that document'],
  ['PIN_NOT_USABLE_MESSAGE', 'docs/DURESS_WALLET.md cites PIN_NOT_USABLE_MESSAGE in pin.ts by name as the one sentence of every refusal of a new PIN that could reveal the other slot, and this change does not edit that document'],
]);

// Files that keep a constant of their own under a moved constant's name, with
// other words, each with the reason: "file NAME". Such a file does not name the
// moved constant, so the rule that no file under src names one passes it over,
// as long as the file declares the name itself and imports nothing under it.
const OWN_NAMES = new Map([
  ['src/wallet/history.ts NO_ENDPOINT_NOTE',
    'history.ts keeps a module-private NO_ENDPOINT_NOTE of its own, the Activity note when no endpoint is configured for the chain ("No endpoint is configured for this chain, so its history cannot be fetched. Configure one in Settings."); it is not the Approvals sentence approvals.ts exported'],
]);

// The places in a .tsx file that hand on a moved sentence in English
// (translateIn('en', key)) whatever the app's language, each with the
// reason: "file › component › key". Each showed the constant's English before
// the move, and the screen rows pin what it shows in either language. Any
// other place shows a moved sentence through t(). A place listed in
// MOVED_PLACES below is held by behaviour, not found by the scan.
const ENGLISH_PLACES = new Map([
  ['src/components/AccountSwitcher.tsx › add › accounts.importedWas',
    'the alert title was the constant, handed to Alert.alert untranslated, so it stays English with the app in Spanish (Settings → Accounts shows the same title through t())'],
  ['src/components/AccountSwitcher.tsx › add › accounts.watchedWas',
    'the alert title was the constant, handed to Alert.alert untranslated, so it stays English with the app in Spanish (Settings → Accounts shows the same title through t())'],
  ['src/components/AccountSwitcher.tsx › AccountSwitcher › switcher.scroll.moreBelow',
    'the overflow announcer is made once, when the switcher mounts, and keeps its message; it announces the message through localize, so the English it keeps is spoken in the language active when the list overflows'],
  ['src/screens/BridgeScreen.tsx › onAaSend › bridge.userop.reverted',
    'the status detail is stored in the bridge record and shown later by bridgeStatusSentence through localize, so the stored English is shown in the language active when the record is read'],
  ['src/screens/GuardiansScreen.tsx › onReview › guardians.mainnetCondition',
    'the screen keeps the text in its form-error state and shows it only as <WarningBox>{formError}</WarningBox>, which translates an English entry when it renders, so a change of language while the warning is shown still changes it'],
  ['src/screens/MultisigScreen.tsx › onReviewCreate › multisig.phraseSignerOnly',
    'the screen keeps the text in its error state and shows it only as <WarningBox>{error}</WarningBox>, which translates an English entry when it renders, so a change of language while the warning is shown still changes it'],
  ['src/screens/ActivityScreen.tsx › EntryRow › activity.failedIncoming',
    'the row\'s title is made in English, like the direction label it stands in for, and shown only through localize(title)'],
  ['src/screens/SessionsScreen.tsx › onDcaReview › sessions.dca.reservation',
    'the sentence is appended to the error\'s title and detail in the form-error state, and the whole text is shown through a WarningBox that translates only an exact English entry, so the appended sentence was English with the app in Spanish before the move and stays so'],
  ['src/screens/ActivityScreen.tsx › EntryRow › activity.row.loading',
    'activityRowSpokenLead speaks its loadingLabel as given, so the label stays English with the app in Spanish'],
  ['src/screens/ColdSignViews.tsx › ColdAaConfirm › aa.fee.selfPaid',
    'the sentence is appended to the worst-case fee sentence in a <Text> that shows it as it is, so it was English with the app in Spanish before the move and stays so (the Send screen\'s confirm shows the same sentence through t())'],
  ['src/components/LockGate.tsx › LockGate › lock.pin.prompt',
    'the lock screen hands the PIN pad its prompt as the English the constant had, and the pad shows it through localize when it renders, so the prompt seen before the wallet is unlocked is the same as before the move in either language'],
  ['src/screens/settings/AppPinSection.tsx › submitBackupWords › settings.appLock.backupMismatch',
    'end() keeps the text as the section\'s result and shows it only through localize when it renders, so the English kept is shown in the language active then, as the constant was'],
  ['src/screens/settings/WalletConnectSection.tsx › WalletConnectSection › settings.wc.clear.label',
    'AaField gives the label to its Button, which translates an English entry, and as it is to the button of the confirm dialog, so the dialog\'s button was English with the app in Spanish before the move and stays so'],
]);

// The places whose code left the screen's .tsx file for a flow hook (a .ts
// file the scan does not read, and where the sentence is handed on through a
// function the receiver rules do not know), each held by behaviour under the
// name it had: "file › component › key" → { row, tracer, scenario, read }.
// The screen is run under Node (its table on flow-trace.mjs) with the app's
// language changed to the one asked for before the handler makes the sentence
// (`language` gives the world's key for it); `read` takes, from the run's
// trace, the text the place hands on. The row renders that text through the
// receiver the place had, so it stays the row the record holds; the listed
// place holds only when that text is the English entry in either language.
// `enable`, when given, is a change to one of the screen's files that the run
// is made with, to reach a place the screen never offers (it names the file
// and the text replaced, which must be there once).
const BRIDGE_REVERTED_PLACE = 'src/screens/BridgeScreen.tsx › onAaSend › bridge.userop.reverted';
const MULTISIG_SIGNER_PLACE = 'src/screens/MultisigScreen.tsx › onReviewCreate › multisig.phraseSignerOnly';
const BRIDGE_TRACER = { name: 'bridge-trace', run: runBridgeScenario, scenarios: bridgeScenarios };
const MULTISIG_TRACER = { name: 'multisig-trace', run: runMultisigScenario, scenarios: multisigScenarios };
const MOVED_PLACES = new Map([
  [BRIDGE_REVERTED_PLACE, {
    // The smart account's operation reverted: the hook (useBridgeFlow.ts followReceipt) stores the record's
    // status detail, which bridgeStatusSentence shows later through localize.
    row: "src/screens/BridgeScreen.tsx › onAaSend › when summary.success === false › a stored bridge record's status detail (bridgeStatusSentence shows it through localize) › bridge.userop.reverted #1",
    key: 'bridge.userop.reverted',
    tracer: BRIDGE_TRACER,
    scenario: 'smart: the operation reverted on-chain',
    language: (lang) => ({ languageAtReceipt: lang }),
    read: (trace) => trace.filter((e) => e[0] === 'call' && e[1] === 'updateBridgeTransfer' && e[2][1]?.status?.state === 'failed').map((e) => e[2][1].status.detail),
    show: (lang, text) => I.localizeIn(lang, text),
  }],
  [MULTISIG_SIGNER_PLACE, {
    // Review pressed on the create form without a recovery-phrase account active: the hook (useMultisigFlow.ts
    // onReviewCreate) keeps the refusal in the error state, which the screen shows only as
    // <WarningBox>{error}</WarningBox>, translating the English entry when it renders. The screen disables
    // Review without such an account, so the run is made with that condition taken out of the button.
    row: 'src/screens/MultisigScreen.tsx › onReviewCreate › when !phraseSigner › setError (the state shown only as <WarningBox>{error}</WarningBox>) › multisig.phraseSignerOnly #1',
    key: 'multisig.phraseSignerOnly',
    tracer: MULTISIG_TRACER,
    scenario: 'create: an imported account cannot create',
    steps: (steps) => [...steps, { press: 'Review' }],
    enable: ['src/screens/MultisigScreen.tsx', 'disabled={readiness !== null || !phraseSigner}', 'disabled={readiness !== null}'],
    language: (lang) => ({ language: lang }),
    read: (trace) => trace.filter((e) => e[0] === 'set' && e[1] === 'error' && typeof e[2] === 'string').map((e) => e[2]),
    show: (lang, text) => I.localizeIn(lang, text),
  }],
]);

/** What a moved place hands on, run with the app's language set to `lang` before it makes the sentence; `overlay` replaces texts of the screen's files. */
async function movedPlaceText(place, lang, overlay = null) {
  const m = MOVED_PLACES.get(place);
  const base = m.tracer.scenarios()[m.scenario];
  if (!base) throw new Error(`no ${m.tracer.name} scenario "${m.scenario}"`);
  let files = overlay;
  if (m.enable) {
    const [rel, from, to] = m.enable;
    const text = overlay?.[rel] ?? appSource.text(rel);
    if (text.split(from).length - 1 !== 1) throw new Error(`the change that reaches the place is not there once in ${rel}: ${from}`);
    files = { ...(overlay ?? {}), [rel]: text.replace(from, to) };
  }
  const scenario = { ...base, world: { ...base.world, ...m.language(lang) }, steps: m.steps ? m.steps(base.steps) : base.steps };
  const trace = await m.tracer.run(scenario, { overlay: files });
  const bad = trace.find((e) => e[0] === 'error');
  if (bad) throw new Error(`the scenario "${m.scenario}" did not run: ${JSON.stringify(bad).slice(0, 200)}`);
  const texts = m.read(trace);
  if (texts.length !== 1) throw new Error(`the scenario "${m.scenario}" handed on ${texts.length} texts at ${place}`);
  return texts[0];
}

/** The problem with a moved place handing on English ('' when it hands on the English entry in both languages). */
async function movedPlaceProblem(place, overlay = null) {
  const english = I.translateIn('en', MOVED_PLACES.get(place).key);
  const out = [];
  for (const lang of ['en', 'es']) {
    const text = await movedPlaceText(place, lang, overlay).catch((e) => `(${e.message})`);
    if (text !== english) out.push(`with the app in ${lang === 'en' ? 'English' : 'Spanish'} it hands on ${JSON.stringify(text)}`);
  }
  return out.join('; ');
}

const movedRowCache = new Map();
/** The screen rows of the moved places, rendered by behaviour (the tree's own files), as screenRows gives the others. */
function movedPlaceRows() {
  return [...MOVED_PLACES].map(([place, m]) => ['screen', m.row, async (lang) => {
    const cacheKey = `${place}\u0000${lang}`;
    if (!movedRowCache.has(cacheKey)) movedRowCache.set(cacheKey, await movedPlaceText(place, lang).catch((e) => `(${e.message})`));
    const text = movedRowCache.get(cacheKey);
    return text.startsWith('(') ? text : m.show(lang, text);
  }]);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Runs `fn` with the app's language (of the accessor module `i18n`) set to `lang`, and back to English after. */
async function inLanguage(i18n, lang, fn) {
  i18n.setActiveLanguage(lang);
  try {
    return await fn();
  } finally {
    i18n.setActiveLanguage('en');
  }
}

const H_TX = `0x${'ab'.repeat(32)}`;
const H_OP = `0x${'cd'.repeat(32)}`;
const CHAIN = 'eip155:11155111';
const KINDS = ['tx', 'userop'];
const REASONS = [undefined, 'timeout', 'server-error', 'connection', 'nonce-used'];
const shown = (d) => (d === null ? 'null' : `${d.title}\n${d.detail}${d.technical === undefined ? '' : `\n[technical] ${d.technical}`}`);

/**
 * The rows of the wallet modules' behaviour: [section, id, render(lang)].
 * `env` holds the modules (the real ones, or a mutant's copies).
 */
function behaviourRows(env) {
  const { i18n, bo, wc, pt } = env;
  const rows = [];
  const add = (section, id, fn) => rows.push([section, id, fn]);
  const unknownError = (kind, recorded, reason) =>
    new bo.BroadcastOutcomeUnknownError({ kind, hash: kind === 'tx' ? H_TX : H_OP, chain: CHAIN, recorded, technical: 'the engine said so', ...(reason === undefined ? {} : { reason }) });
  for (const kind of KINDS) {
    for (const recorded of [true, false]) {
      for (const reason of REASONS) {
        const label = `${kind}, recorded ${recorded}, reason ${reason ?? '(not given)'}`;
        add('error', `BroadcastOutcomeUnknownError message: ${label}`, () => unknownError(kind, recorded, reason).message);
        add('describe', `describeBroadcastOutcome, the error made in that language: ${label}`, () => shown(bo.describeBroadcastOutcome(unknownError(kind, recorded, reason))));
        const madeInEnglish = unknownError(kind, recorded, reason);
        add('describe', `describeBroadcastOutcome, the error made in English: ${label}`, () => shown(bo.describeBroadcastOutcome(madeInEnglish)));
        add('english', `broadcastOutcomeSentence: ${label}`, () => (reason === undefined ? bo.broadcastOutcomeSentence(kind, recorded) : bo.broadcastOutcomeSentence(kind, recorded, reason)));
      }
    }
  }
  const handedOptions = [['no options', []], ['{}', [{}]], ['listed true', [{ listed: true }]], ['listed false', [{ listed: false }]]];
  for (const [label, rest] of handedOptions) {
    add('error', `BroadcastAlreadyHandedOverError message: ${label}`, () => new bo.BroadcastAlreadyHandedOverError(H_TX, ...rest).message);
    add('describe', `describeBroadcastOutcome of BroadcastAlreadyHandedOverError: ${label}`, () => shown(bo.describeBroadcastOutcome(new bo.BroadcastAlreadyHandedOverError(H_TX, ...rest))));
  }
  for (const [label, pseudo] of [
    ['a plain object without listed', { name: 'BroadcastAlreadyHandedOverError' }],
    ['a plain object, listed false', { name: 'BroadcastAlreadyHandedOverError', listed: false }],
    ['a plain object, listed "no"', { name: 'BroadcastAlreadyHandedOverError', listed: 'no' }],
  ]) {
    add('describe', `describeBroadcastOutcome of ${label}`, () => shown(bo.describeBroadcastOutcome(pseudo)));
  }
  add('describe', "describeBroadcastOutcome of the engine's bare timeout", () => shown(bo.describeBroadcastOutcome(new BroadcastTimeoutError('eth_sendRawTransaction', BROADCAST_TIMEOUT_MS))));
  add('describe', "describeBroadcastOutcome of the engine's server error", () =>
    shown(bo.describeBroadcastOutcome(new BroadcastUnansweredError('eth_sendRawTransaction', 'server-error', 'HTTP 502', 502))));
  add('describe', "describeBroadcastOutcome of the engine's failed connection", () =>
    shown(bo.describeBroadcastOutcome(new BroadcastUnansweredError('eth_sendUserOperation', 'connection', 'fetch failed'))));
  add('describe', 'describeBroadcastOutcome of any other error', () => shown(bo.describeBroadcastOutcome(new Error('x'))));
  const base = { key: 'k1', dappName: 'Some dApp', network: CHAIN };
  for (const kind of KINDS) {
    for (const recorded of [true, false]) {
      for (const reason of REASONS.slice(1)) {
        const open = { kind, hash: kind === 'tx' ? H_TX : H_OP, recorded, reason };
        const views = kind === 'tx' ? ['eoa-transaction'] : ['batch', 'not-included'];
        for (const view of views) {
          for (const dappNotified of [true, false]) {
            add('wc-sent', `wcSentResult ${view}, open ${kind} recorded ${recorded} reason ${reason}, dApp notified ${dappNotified}`, () => {
              const r = wc.wcSentResult({ ...base, kind: view, txid: kind === 'tx' ? H_TX : null, userOpHash: kind === 'tx' ? null : H_OP, dappNotified, open });
              return `${r.title}\n${r.detail}`;
            });
          }
        }
      }
    }
  }
  const damagedDoc = () => JSON.stringify({ version: 1, records: [{ kind: 'tx', chain: CHAIN }] });
  add('pending', 'a write to a damaged pending list: the refusal\'s message', async () => {
    const store = memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() });
    try {
      await pt.forgetPendingTransaction({ chain: CHAIN, hash: H_TX }, store);
      return '(no refusal)';
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  });
  add('pending', 'forgetPendingRecordsOfSender on a damaged pending list: the outcome', async () => JSON.stringify(await pt.forgetPendingRecordsOfSender(memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() }), '0x' + '11'.repeat(20))));
  add('pending', 'removalPendingFailure of the read-only outcome (the notice after a removal)', async () => {
    const outcome = await pt.forgetPendingRecordsOfSender(memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() }), '0x' + '11'.repeat(20));
    const notice = pt.removalPendingFailure(outcome);
    return notice === null ? 'null' : `${notice.title}\n${notice.body}`;
  });
  add('pending', 'removalPendingFailure of an outcome made in English (the notice after a removal)', (() => {
    const made = pt.forgetPendingRecordsOfSender(memoryStore({ [pt.PENDING_TX_KEY]: damagedDoc() }), '0x' + '11'.repeat(20));
    return async () => {
      const notice = pt.removalPendingFailure(await made);
      return notice === null ? 'null' : `${notice.title}\n${notice.body}`;
    };
  })());
  coldRows(env, add);
  add('upgrade', 'upgradeExplanationText (the Upgrade screen\'s explanation)', () => env.dl.upgradeExplanationText());
  leavingRows(env, add);
  return rows.map(([section, id, fn]) => [section, id, (lang) => inLanguage(i18n, lang, fn)]);
}

/** An error whose name is `name`, as the engine's and readiness's classes make it (describeColdAaError reads the name). */
const named = (name, message) => Object.assign(new Error(message), { name });

/**
 * The rows of the off-line signing modules: describeColdAaError's result for
 * each kind of error at each stage (made with the app in the row's language;
 * and, because ColdSignScreen keeps the title in its state and shows it as it
 * is, made with the app in Spanish and in English and shown unchanged after a
 * change of language), the smart-account request's caption as handed on and
 * as PayloadQr shows it, and the constant kept for a script.
 */
function coldRows(env, add) {
  const { i18n, ca, cs } = env;
  const errors = [
    ['a refusal of this module (ColdAaRefusedError)', () => new ca.ColdAaRefusedError('the refusal said so')],
    ["the engine's refusal (ColdUserOpRefusedError)", () => named('ColdUserOpRefusedError', 'the engine refused')],
    ['a signature that does not check (ExternalSignatureError)', () => named('ExternalSignatureError', 'the signature does not check')],
    ['a feature refused on this network (FeatureNotAllowedError)', () => named('FeatureNotAllowedError', 'not on this network')],
    ['any other error', () => new Error('something else went wrong')],
  ];
  const shownCold = (d) => `${d.title}\n${d.detail}\nback: ${d.back}`;
  for (const [label, make] of errors) {
    for (const stage of ['quote', 'prepare', 'submit']) {
      add('cold', `describeColdAaError: ${label}, stage ${stage}`, () => shownCold(ca.describeColdAaError(make(), stage, { deployed: false })));
      for (const madeIn of ['es', 'en']) {
        add('cold', `ColdSignScreen's error title, made with the app in ${madeIn === 'es' ? 'Spanish' : 'English'} and shown as kept: ${label}, stage ${stage}`, () =>
          inLanguage(i18n, madeIn, () => ca.describeColdAaError(make(), stage, { deployed: false }).title));
      }
    }
  }
  for (const [index, total] of [[0, 1], [0, 3], [2, 3]]) {
    add('cold', `coldAaQrPartCaption(${index}, ${total}) as handed on`, () => ca.coldAaQrPartCaption(index, total));
    add('cold', `coldAaQrPartCaption(${index}, ${total}) as PayloadQr shows it (it translates an English entry)`, () => i18n.localizeIn(i18n.activeLanguage(), ca.coldAaQrPartCaption(index, total)));
  }
  add('cold', 'COLD_SIGN_QR_TOO_LARGE, kept for scripts/testnet/cold-signer.mjs', () => cs.COLD_SIGN_QR_TOO_LARGE);
}

// A recurring payment's record as the session list keeps it (the same terms as
// check-inbox's), for the banner's inbox entry; `source` DCA_SOURCE makes it a
// recurring swap.
const DUE_AT = 1_800_000_000;
const DUE_CHAIN = 'eip155:11155111';
const DUE_ACCOUNT = '0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42';
function dueRecord(source) {
  const choice = subscriptionTokenChoices(DUE_CHAIN, 'test ETH')[0];
  const sub = buildSubscription(
    { merchant: '0x69F0EC265702D0891b0AEF8e79ddDC3277ef7E8a', choice, amount: '0.0001', periodSeconds: 86_400, payments: '3', feeBudget: '0.01', label: 'Terms' },
    { now: DUE_AT, account: DUE_ACCOUNT, testnet: true },
  );
  const grant = recurringGrantFor(sub, '0x484B87B8D4D73d88ccF7D39C006cC1b078384640', { account: DUE_ACCOUNT, now: DUE_AT });
  return {
    chain: DUE_CHAIN, account: DUE_ACCOUNT, owner: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', accountIndex: 0, accountKind: 'kernel-v3.3',
    permissionId: '0x0123456789abcdef', policyCount: 4, grant: serializeSessionKeyGrant(grant), label: 'Recurring payment', source, dappUrl: null,
    createdAt: DUE_AT * 1000, installMode: 'explicit', keyHeld: true, installUserOpHash: null, revokeUserOpHash: null, localStatus: 'installed',
    subscription: recurringMeta(sub, choice),
  };
}
const DUE_STATUS = {
  kind: 'ok',
  state: { rateLimitStatus: 'live', remainingPulls: 3, nextSlotAt: DUE_AT, intervalSeconds: 86_400, feeBudgetLeftWei: 10n ** 16n, validUntil: DUE_AT + 5 * 86_400 },
  next: { kind: 'now' },
};

/** Runs `fn` with the app's language set to `lang`, and back to the language it had before. */
async function madeWith(i18n, lang, fn) {
  const was = i18n.activeLanguage();
  i18n.setActiveLanguage(lang);
  try {
    return await fn();
  } finally {
    i18n.setActiveLanguage(was);
  }
}

/** A records backup holding one document, sealed with a fixed key, as importRecordsBackup reads it. */
function sealedBackup(rb, documents) {
  const key = new Uint8Array(32).fill(7);
  const plaintext = new TextEncoder().encode(rb.recordsBackupPayload(documents, new Date(DUE_AT * 1000)));
  const sealed = rb.sealRecordsBackup(plaintext, key, new Uint8Array(32).fill(1), new Uint8Array(12).fill(2));
  return { text: Buffer.from(sealed).toString('base64'), deriveKey: async () => key.slice() };
}

/** The failure of the step a restore stopped at, when the phone's own list of that kind cannot be read. */
async function restoreFailure(rb, documents, store) {
  const { text, deriveKey } = sealedBackup(rb, documents);
  const report = await rb.importRecordsBackup({ text, deriveKey, context: { store, ownAccounts: [] } });
  return `stopped at ${report.stoppedAt}: ${report.kinds.at(-1)?.failure ?? '(no failure)'}`;
}

/**
 * The rows of the sentences that leave the screen or are handed on in
 * English, and of how a screen shows them:
 *  - 'leaving': the notifications handed to the phone, the inbox entries
 *    recorded (both kept and shown later, in English), the refusals of a
 *    damaged price-alert list and of an unreadable list of custom networks
 *    (errors' messages) and the records restore's failure for each, the
 *    message after a key is imported, and the sentences the notification and
 *    inbox modules hand to a screen, which translates them; each is made
 *    with the app in the row's language and must be English in both;
 *  - 'shown': the Inbox showing each recorded entry, made with the app in
 *    Spanish and in English (it translates an English entry, localize), and
 *    Settings and the Inbox showing the handed-on sentences (localize).
 */
function leavingRows(env, add) {
  const { i18n, nt, ib, pa, rb, ik, cn } = env;
  const shownNow = (text) => i18n.localizeIn(i18n.activeLanguage(), text);
  const contents = [
    ['recurringDueContent (a due recurring payment)', () => nt.recurringDueContent()],
    ['recurringSwapDueContent (a due recurring swap)', () => nt.recurringSwapDueContent()],
    ['takeoverContent (a recovery was started)', () => nt.takeoverContent()],
    ['priceAlertContent (a price alert was reached)', () => nt.priceAlertContent()],
  ];
  for (const [label, make] of contents) {
    add('leaving', `the notification handed to the phone: ${label}`, () => {
      const c = make();
      return `${c.title}\n${c.body}`;
    });
  }
  const events = [
    ['scheduledReminderInboxEvent of a recurring payment', () => nt.scheduledReminderInboxEvent('reminder-1', DUE_AT, false)],
    ['scheduledReminderInboxEvent of a recurring swap', () => nt.scheduledReminderInboxEvent('reminder-2', DUE_AT, true)],
    ['takeoverInboxEvent', () => nt.takeoverInboxEvent('takeover-1', DUE_AT * 1000)],
    ['recurringBannerInboxEvent of a recurring payment', () => nt.recurringBannerInboxEvent(dueRecord('recurring'), recurringDueState(dueRecord('recurring'), DUE_STATUS, DUE_AT + 120), (DUE_AT + 120) * 1000)],
    ['recurringBannerInboxEvent of a recurring swap', () => nt.recurringBannerInboxEvent(dueRecord(DCA_SOURCE), recurringDueState(dueRecord(DCA_SOURCE), DUE_STATUS, DUE_AT + 120), (DUE_AT + 120) * 1000)],
  ];
  for (const [label, make] of events) {
    add('leaving', `the inbox entry recorded: ${label}`, () => {
      const e = make();
      return e === null ? 'null' : `${e.kind}\n${e.title}\n${e.text}`;
    });
    for (const madeIn of ['es', 'en']) {
      add('shown', `the Inbox showing the entry of ${label}, recorded with the app in ${madeIn === 'es' ? 'Spanish' : 'English'}`, async () => {
        const e = await madeWith(i18n, madeIn, make);
        return e === null ? 'null' : `${shownNow(e.title)}\n${shownNow(e.text)}`;
      });
    }
  }
  const refusal = (run) => run().then(() => '(no refusal)', (e) => (e instanceof Error ? e.message : String(e)));
  add('leaving', 'updatePriceAlerts on a damaged price-alert list: the refusal\'s message', () =>
    refusal(() => pa.updatePriceAlerts((book) => ({ book, result: null }), memoryStore({ [pa.PRICE_ALERTS_KEY]: 'not json' }))));
  add('leaving', 'addCustomNetwork on an unreadable list of custom networks: the refusal\'s message', () =>
    refusal(() => cn.addCustomNetwork({ name: 'Polygon Amoy', chainId: '80002', rpcUrl: 'https://rpc.example.org', nativeSymbol: 'POL' }, { store: memoryStore({ [cn.CUSTOM_NETWORKS_KEY]: '{nope' }) })));
  add('leaving', 'removeCustomNetwork on an unreadable list of custom networks: the refusal\'s message', () =>
    refusal(() => cn.removeCustomNetwork('eip155:59141', { store: memoryStore({ [cn.CUSTOM_NETWORKS_KEY]: '{nope' }) })));
  add('leaving', 'importRecordsBackup into a damaged price-alert list: the failure of its step', () =>
    restoreFailure(rb, { [pa.PRICE_ALERTS_KEY]: pa.serializePriceAlertBook(pa.EMPTY_BOOK) }, memoryStore({ [pa.PRICE_ALERTS_KEY]: 'not json' })));
  add('leaving', 'importRecordsBackup into an unreadable list of custom networks: the failure of its step', () =>
    restoreFailure(rb, { [cn.CUSTOM_NETWORKS_KEY]: JSON.stringify({ version: 1, networks: [] }) }, memoryStore({ [cn.CUSTOM_NETWORKS_KEY]: '{nope' })));
  add('leaving', 'importKeySavedMessage (the message after a key is imported, with its clipboard warning), without and with a protection detail', () =>
    `${ik.importKeySavedMessage('Imported 1', DUE_ACCOUNT, null)}\n${ik.importKeySavedMessage('Imported 1', DUE_ACCOUNT, 'no strong biometrics')}`);
  const handedOn = [
    ['describeNotificationsStatus of a blocked permission (PriceAlertsScreen shows it as it is)', () => nt.describeNotificationsStatus({ state: 'blocked' })],
    ['notificationsLimitsNote(\'ios\')', () => nt.notificationsLimitsNote('ios')],
    ['notificationsLimitsNote(\'android\')', () => nt.notificationsLimitsNote('android')],
    ['inboxScheduledNote(\'ios\')', () => ib.inboxScheduledNote('ios')],
    ['inboxScheduledNote(\'android\')', () => ib.inboxScheduledNote('android')],
  ];
  for (const [label, make] of handedOn) {
    add('leaving', `as handed on: ${label}`, make);
    add('shown', `through localize, as Settings (the status, the limits note) and the Inbox (the scheduled note) show it: ${label}`, () => shownNow(make()));
  }
  multisigBridgeRows(env, add, shownNow, refusal);
  rulesRows(env, add, refusal);
  sessionsPreviewRows(env, add, shownNow);
  networkAndSettingsRows(env, add, shownNow);
  smartAccountAndWalletConnectRows(env, add, shownNow);
  appLockRows(env, add, shownNow);
}

// Two signers of a multisig, for the rows below (the addresses of the recurring payment's record above).
const SIGNER_A = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
const SIGNER_B = '0x69F0EC265702D0891b0AEF8e79ddDC3277ef7E8a';
const ONE_CAN_ACT = { signers: [{ address: SIGNER_A, weight: 1 }, { address: SIGNER_B, weight: 1 }], threshold: 1, delaySeconds: 0 };
const TWO_OF_TWO = { ...ONE_CAN_ACT, threshold: 2 };
// A smart-account bridge transfer whose bundle transaction is not known yet, as the record store keeps it.
const BRIDGE_USEROP_RECORD = {
  id: 'bridge-record-1', providerId: LAYERZERO_OFT_PROVIDER_ID, sourceCaip2: DUE_CHAIN, sourceTxHash: null, userOpHash: H_OP, sender: DUE_ACCOUNT,
  route: { sourceChainId: 11155111, destinationChainId: 11155420 },
};
// Readers that refuse every request: the rows below must not need the network.
const NO_NETWORK = { transportFor: () => async () => { throw new Error('no network in this check'); } };

/**
 * The rows of the sentences multisig.ts and bridge.ts hand on:
 *  - 'leaving': the refusals (errors' messages) of a damaged list of
 *    multi-signature accounts and of a signer set in which one signer could
 *    act alone, and the records restore's failure for the damaged list; the
 *    Bridge screen's amount placeholder and provider hint as handed on; the
 *    refusal of test ETH to a smart account and of a receipt not in the
 *    expected shape; and the details a smart-account bridge transfer keeps in
 *    its stored record. Each is made with the app in the row's language and
 *    must be English in both, as the constants were;
 *  - 'shown': how the Bridge screen and its tracking card show them
 *    (localize), and the multisig list's funds line, which names the deposit
 *    row in the app's language.
 */
function multisigBridgeRows(env, add, shownNow, refusal) {
  const { ms, br, rb } = env;
  const damagedStore = () => memoryStore({ [MULTISIG_KEY]: 'not json' });
  add('leaving', 'createMultisigRecord on a damaged list of multi-signature accounts: the refusal\'s message', () =>
    refusal(() => ms.createMultisigRecord({ chain: DUE_CHAIN, config: TWO_OF_TWO, localSigner: SIGNER_A }, damagedStore())));
  add('leaving', 'createMultisigRecord of a signer set in which one signer could act alone: the refusal\'s message', () =>
    refusal(() => ms.createMultisigRecord({ chain: DUE_CHAIN, config: ONE_CAN_ACT, localSigner: SIGNER_A }, memoryStore())));
  add('leaving', 'parseMultisigAccountFacts of a record in which one signer could act alone: the refusal\'s message', () =>
    refusal(async () => ms.parseMultisigAccountFacts({ chainId: '11155111', account: DUE_ACCOUNT, signers: ONE_CAN_ACT.signers, threshold: 1, delaySeconds: 0, index: '0', ...ms.MULTISIG_DEPLOYMENT })));
  add('leaving', 'importRecordsBackup into a damaged list of multi-signature accounts: the failure of its step', () =>
    restoreFailure(rb, { [MULTISIG_KEY]: JSON.stringify({ version: 1, nextSlot: 0, records: [] }) }, damagedStore()));
  const placeholders = [['test ETH', 'native'], ['USDC', 'usdc']];
  for (const [label, asset] of placeholders) {
    add('leaving', `as handed on: bridgeAmountPlaceholder for ${label}`, () => br.bridgeAmountPlaceholder(asset));
    add('shown', `the Bridge screen's amount placeholder for ${label} (localize(bridgeAmountPlaceholder(asset)))`, () => shownNow(br.bridgeAmountPlaceholder(asset)));
  }
  const hint = () => br.bridgeProviderChoiceHint([{ selectable: true }, { selectable: false }], null);
  add('leaving', 'as handed on: bridgeProviderChoiceHint with one provider to choose and none chosen', hint);
  add('shown', 'the Bridge screen\'s provider hint (localize(providerChoiceHint))', () => shownNow(hint()));
  add('leaving', 'quoteBridge of test ETH to a smart account: the refusal\'s message', () =>
    refusal(() => br.quoteBridge({
      caip2: DUE_CHAIN, destinationChainId: 11155420, providerId: LAYERZERO_OFT_PROVIDER_ID, amount: 10n ** 14n, sender: DUE_ACCOUNT, senderKind: 'regular',
      recipient: SIGNER_B, recipientKind: 'smart-account', nativeSymbol: 'test ETH', readers: NO_NETWORK,
    })));
  add('leaving', 'readBridgeUserOpReceipt of a receipt not in the expected shape: the refusal\'s message', () =>
    refusal(async () => br.readBridgeUserOpReceipt('not a receipt', BRIDGE_USEROP_RECORD)));
  const details = [
    ['bridgeUserOpRevertedDetail without a reason', async () => br.bridgeUserOpRevertedDetail(null)],
    ['bridgeUserOpRevertedDetail with the receipt\'s reason', async () => br.bridgeUserOpRevertedDetail('0x08c379a0')],
    ['trackBridgeTransfer with no bundler to ask', async () => (await br.trackBridgeTransfer(BRIDGE_USEROP_RECORD, NO_NETWORK)).detail],
    ['trackBridgeTransfer when the bundler has no receipt yet', async () =>
      (await br.trackBridgeTransfer(BRIDGE_USEROP_RECORD, { ...NO_NETWORK, userOpReceipt: async () => null })).detail],
  ];
  for (const [label, make] of details) {
    add('leaving', `the detail a smart-account bridge transfer keeps in its stored record: ${label}`, make);
    add('shown', `the tracking card's line for that stored detail (bridgeStatusSentence, localize): ${label}`, async () =>
      br.bridgeStatusSentence({ status: { state: 'unknown', detail: await madeWith(env.i18n, 'en', make) }, checkError: null, destinationLabel: 'OP Sepolia' }));
  }
  add('shown', 'multisigFundsLine with a balance and a deposit (the multisig list\'s row)', () =>
    ms.multisigFundsLine({ balance: 5n * 10n ** 14n, deposit: 697n * 10n ** 12n }, (wei) => `${wei} wei`));
}

// A Solana account and a token on its test network, for the spending-limit rows below.
const SOLANA_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const SOLANA_OWNER = 'So11111111111111111111111111111111111111112';
const SOLANA_USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const SPENDING_KEY = STORE_KEYS.spendingPolicies.name;

/**
 * The rows of the sentences recovery.ts, inheritance.ts and spending-policy.ts
 * hand on:
 *  - 'leaving': the owner-change refusal for an imported key's account (made
 *    when recovery.ts loads), the refusal of inheritance outside a test
 *    network, and what a spending check hands on in English: the title and
 *    message when the limits cannot be read (EVM, Solana, and the Solana gate
 *    when the check itself fails), the over-limit title, and the note when the
 *    amounts came only from the transaction. Each must be English in both
 *    languages, as the constants were;
 *  - 'shown': the over-limit message, which a check builds in the app's
 *    language (with and without "Send anyway", with the note, and for a Solana
 *    token), and the title of the over-limit alert.
 */
function rulesRows(env, add, refusal) {
  const { rc, ih, sp } = env;
  add('leaving', 'OWNER_ROTATION_IMPORTED_REFUSAL as recovery.ts exports it (made when the module loads)', () => rc.OWNER_ROTATION_IMPORTED_REFUSAL);
  add('leaving', 'assertInheritanceAllowed on a main network: the refusal\'s message', () => refusal(async () => ih.assertInheritanceAllowed('eip155:1')));
  const scope = { chain: DUE_CHAIN, owner: SIGNER_A };
  const withLimit = async (allowOverride) => {
    const store = memoryStore();
    await sp.saveSpendingPolicy(scope, { token: sp.NATIVE_TOKEN, symbol: 'test ETH', decimals: 18, cap: 10n, windowSeconds: 86_400, allowOverride }, [sp.NATIVE_TOKEN], { store, now: DUE_AT });
    return store;
  };
  const unreadable = () => memoryStore({ [SPENDING_KEY]: '{nope' });
  const evm = async (store, calls) => sp.evaluateBeforeSigning({ scope, spender: SIGNER_A, calls, fee: 0n, store, now: DUE_AT, stage: false });
  const titled = (check) => `${check.status}\n${check.title}\n${check.message}`;
  add('leaving', 'evaluateBeforeSigning when the limits cannot be read: the title and message', async () =>
    titled(await evm(unreadable(), [{ to: SIGNER_B, value: 11n }])));
  const solanaInput = (amount) => ({ chain: SOLANA_DEVNET, owner: SOLANA_OWNER, mint: SOLANA_USDC, amount });
  add('leaving', 'evaluateSolanaTokenSend when the limits cannot be read: the title and message', async () =>
    titled(await sp.evaluateSolanaTokenSend(solanaInput(1n), { store: unreadable() })));
  add('leaving', 'solanaSpendingGate when the check itself fails: the title and message', async () =>
    titled(await sp.solanaSpendingGate({ store: memoryStore() }).check({ ...solanaInput(1n), chain: DUE_CHAIN }, DUE_AT)));
  const overLimit = [
    ['over a limit without "Send anyway"', false, [{ to: SIGNER_B, value: 11n }]],
    ['over a limit that allows "Send anyway"', true, [{ to: SIGNER_B, value: 11n }]],
    ['over a limit, with calldata the app cannot read and no preview', false, [{ to: SIGNER_B, value: 11n, data: new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00]) }]],
  ];
  for (const [label, allowOverride, calls] of overLimit) {
    const check = async () => evm(await withLimit(allowOverride), calls);
    add('leaving', `evaluateBeforeSigning ${label}: the title and the note`, async () => { const c = await check(); return `${c.status}\n${c.title}\n${c.note}`; });
    add('shown', `evaluateBeforeSigning ${label}: the message (built in the app's language)`, async () => (await check()).message);
    add('shown', `spendingBlockAlertText of the check ${label}: the alert's title and message`, async () => { const a = sp.spendingBlockAlertText(await check()); return `${a.title}\n${a.message}`; });
  }
  add('shown', 'spendingBlockAlertText of a check without a title (the block title through localize)', () => sp.spendingBlockAlertText({ title: null, message: null, overrideAllowed: true }).title);
  const solanaBlocked = async () => {
    const store = memoryStore();
    const solanaScope = { chain: SOLANA_DEVNET, owner: SOLANA_OWNER };
    await sp.saveSpendingPolicy(solanaScope, { token: SOLANA_USDC, symbol: 'USDC', decimals: 6, cap: 1_000_000n, windowSeconds: 3600 }, [SOLANA_USDC], { store, now: DUE_AT });
    return sp.evaluateSolanaTokenSend(solanaInput(2_000_000n), { store, now: DUE_AT });
  };
  add('leaving', 'evaluateSolanaTokenSend over a limit: the title', async () => { const c = await solanaBlocked(); return `${c.status}\n${c.title}`; });
  add('shown', 'evaluateSolanaTokenSend over a limit: the message (built in the app\'s language)', async () => (await solanaBlocked()).message);
}

// A token the preview names with a pinned tag, and a node that answers eth_simulateV1 as a reply says.
const PINNED_TOKEN = '0x3508A952176b3c15387C97BE809eaffB1982176a';
const PREVIEW_INPUT = { wallet: DUE_ACCOUNT, calls: [{ from: DUE_ACCOUNT, to: SIGNER_B, value: 1n }], chainCaip2: DUE_CHAIN, trackedTokens: [] };
const previewNode = (reply) => async (_url, init) => {
  const { id } = JSON.parse(init.body);
  return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, ...reply }) };
};

/**
 * The rows of the sentences recurring.ts, dca.ts, subscriptions.ts and
 * simulation.ts hand on:
 *  - 'leaving': the reason of a recurring payment's or swap's due state when
 *    its key is no longer on this phone (cards build on it), the confirmation
 *    dialogs' messages of a payment and of a swap (handed to Alert.alert as
 *    they are), and the balance preview's note when it is unavailable (no
 *    endpoint, the method unsupported, an answer it cannot read). Each must be
 *    English in both languages, as the constants were;
 *  - 'shown': how the cards show those reasons (localize), how the preview
 *    shows its note (localize), the key status lines of the cards, and the
 *    preview's line for a pinned staking or lending token.
 */
function sessionsPreviewRows(env, add, shownNow) {
  const { re, dc, su, si } = env;
  const keyGone = (source) => ({ ...dueRecord(source), keyHeld: false, ...(source === DCA_SOURCE ? { dca: { symbolIn: 'test ETH', decimalsIn: 18 } } : {}) });
  const dues = [
    ['recurringDueState of a recurring payment whose key is no longer on this phone', () => re.recurringDueState(keyGone('recurring'), DUE_STATUS, DUE_AT)],
    ['dcaDueState of a recurring swap whose key is no longer on this phone', () => re.dcaDueState(keyGone(DCA_SOURCE), DUE_STATUS, DUE_AT)],
  ];
  for (const [label, make] of dues) {
    add('leaving', `${label}: the reason`, () => { const d = make(); return `${d.kind}\n${d.reason}`; });
  }
  add('shown', 'recurringStatusLines of that recurring payment (the card)', () => re.recurringStatusLines(keyGone('recurring'), dues[0][1](), 'test ETH').join('\n'));
  add('shown', 'dcaStatusLines of that recurring swap (the card)', () => dc.dcaStatusLines(keyGone(DCA_SOURCE), dues[1][1](), 'test ETH').join('\n'));
  for (const held of [true, false]) {
    const record = { ...dueRecord('recurring'), keyHeld: held };
    add('shown', `recurringKeyStatusText with the key ${held ? 'on' : 'no longer on'} this phone`, () => re.recurringKeyStatusText(record));
    add('shown', `dcaKeyStatusText with the key ${held ? 'on' : 'no longer on'} this phone`, () => dc.dcaKeyStatusText(record));
  }
  add('shown', 'subscriptionKeyStatusText of a subscription that expired before its key was handed over', () =>
    su.subscriptionKeyStatusText({ ...dueRecord('subscription'), keyHeld: true }, 'expired'));
  const due = { openSlots: 1, feeBudgetLeftWei: 10n ** 16n };
  add('leaving', 'recurringConfirmMessage (the confirmation dialog of a payment, handed to Alert.alert)', () =>
    re.recurringConfirmMessage({ record: dueRecord('recurring'), terms: { amountPerPeriod: 10n ** 14n, merchant: SIGNER_B }, due }, { nativeSymbol: 'test ETH', payeeName: 'Landlord' }));
  add('leaving', 'dcaConfirmMessage (the confirmation dialog of a swap, handed to Alert.alert)', () =>
    dc.dcaConfirmMessage({
      record: { ...dueRecord(DCA_SOURCE), dca: { symbolIn: 'test ETH', decimalsIn: 18 } },
      terms: { amountIn: 10n ** 13n, minimumOut: 400_000n }, minimumOut: 463_816n, quote: { amountOut: 468_502n }, due,
    }, { nativeSymbol: 'test ETH' }));
  const previews = [
    ['with no endpoint configured', () => si.runBalancePreview({ ...PREVIEW_INPUT, url: null })],
    ['when the endpoint does not support eth_simulateV1', () => si.runBalancePreview({ ...PREVIEW_INPUT, url: 'https://rpc.example.org', fetchFn: previewNode({ error: { code: -32601, message: 'Method not found' } }) })],
    ['when the endpoint answers in a shape it cannot read', () => si.runBalancePreview({ ...PREVIEW_INPUT, url: 'https://rpc.example.org', fetchFn: previewNode({ result: { not: 'an array' } }) })],
  ];
  for (const [label, make] of previews) {
    add('leaving', `runBalancePreview ${label}: the state`, async () => { const p = await make(); return `${p.status}\n${p.note}`; });
    add('shown', `the balance preview's note ${label} (localize(state.note))`, async () => shownNow((await make()).note));
  }
  const pinned = [['pinned', 'stETH'], ['pinnedLending', 'aArbSepUSDC']];
  for (const [flag, symbol] of pinned) {
    add('shown', `describeAssetChanges of a ${flag === 'pinned' ? 'pinned staking' : 'pinned lending'} token received (the preview's line)`, () =>
      si.describeAssetChanges(
        [{ type: 'erc20', callIndex: 0, direction: 'in', token: PINNED_TOKEN, from: '0x0000000000000000000000000000000000000000', to: DUE_ACCOUNT, amount: 10n ** 18n }],
        { [PINNED_TOKEN.toLowerCase()]: { symbol, decimals: 18, tracked: false, [flag]: true } },
        { nativeSymbol: 'test ETH', hidden: false },
      ).map((line) => line.text).join('\n'));
  }
}

/**
 * The rows of the sentences the network, readiness, passkey, Solana-token,
 * session and token modules hand on:
 *  - 'leaving': describeNetworkFailure's detail when no answer came and when
 *    the endpoint answered with an error that has no text (the second is
 *    compared by describeNetworkFailureShown); the refusal of an endpoint URL
 *    that is not secure and the custom-network form's refusal of one; the
 *    readiness reason of a row that names the shared clause, for each state of
 *    the phrase's protection; the passkey gate's two refusals; the detail of a
 *    session step, a recurring payment and a recurring swap that could not
 *    reach the endpoint; the rebasing note of Lido's stETH. Each must be
 *    English in both languages, as the constants were;
 *  - 'shown': describeNetworkFailureShown for both failures, the passkey
 *    gate's refusals as their warning box shows them, the refusal of a Solana
 *    token send and of a mint address that is not one.
 */
function networkAndSettingsRows(env, add, shownNow) {
  const { ep, eu, rd, pk, se, sl, re, dc, cn, tk } = env;
  const failures = [
    ['a request that got no answer', () => new TypeError('Network request failed')],
    ['an endpoint error with no text', () => new Error('')],
  ];
  const failure = (f) => `${f.title}\n${f.detail}\n${f.technical}`;
  for (const [label, make] of failures) {
    add('leaving', `describeNetworkFailure of ${label}`, () => failure(ep.describeNetworkFailure(make(), 'your NFTs')));
    add('shown', `describeNetworkFailureShown of ${label}`, () => failure(ep.describeNetworkFailureShown(make(), 'your NFTs')));
  }
  const refusal = (fn) => {
    try {
      fn();
      return '(no refusal)';
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  add('leaving', 'assertSecureEndpointUrl of a plain-http endpoint that is not on this phone', () => refusal(() => eu.assertSecureEndpointUrl('http://rpc.example.org')));
  add('leaving', 'assertSecureEndpointUrl of a text without a scheme', () => refusal(() => eu.assertSecureEndpointUrl('rpc.example.org')));
  add('leaving', "CUSTOM_RPC_INSECURE_MESSAGE (the custom-network form's refusal of plain http)", () => cn.CUSTOM_RPC_INSECURE_MESSAGE);
  for (const phrase of ['unknown', 'protected', 'unprotected']) {
    add('leaving', `readinessDisplayReason of sending from the regular account, the phrase ${phrase}`, () => rd.readinessDisplayReason(rd.featureReadiness('eoa-send'), phrase));
  }
  add('leaving', 'readinessReason of imported private keys', () => rd.readinessReason('imported-key'));
  const gates = [
    ['without the native passkey module (Expo Go)', { rpId: 'wallet.example.org', nativePresent: false, platformSupported: true }],
    ['with the module and the rpId placeholder', { rpId: 'passkey-domain-not-configured.invalid', nativePresent: true, platformSupported: true }],
  ];
  for (const [label, input] of gates) {
    add('leaving', `passkeyGate ${label}`, () => { const g = pk.passkeyGate(input); return g.ok ? '(open)' : `${g.kind}\n${g.reason}`; });
    add('shown', `the passkey gate's refusal ${label} (<WarningBox>{gate.reason}</WarningBox>)`, () => { const g = pk.passkeyGate(input); return g.ok ? '(open)' : shownNow(g.reason); });
  }
  const describeSend = (error) => ({ title: 'Send failed', detail: error instanceof Error ? error.message : String(error) });
  const context = { accountType: 'kernel-v3.3', symbol: 'test ETH' };
  for (const stage of ['quote', 'send']) {
    add('leaving', `describeSessionError of a step (${stage}) that got no answer`, () => {
      const d = se.describeSessionError(new Error('fetch failed'), { ...context, stage }, describeSend);
      return `${d.title}\n${d.detail}`;
    });
  }
  add('leaving', 'describeRecurringPaymentError of a status that could not be read', () => {
    const d = re.describeRecurringPaymentError(new re.RecurringStatusUnreachableError('the node did not answer (fetch failed)'), context, describeSend);
    return `${d.outcome}\n${d.title}\n${d.detail}`;
  });
  add('leaving', 'describeDcaSwapError of a status that could not be read', () => {
    const d = dc.describeDcaSwapError(new recurringModule.RecurringStatusUnreachableError('the node did not answer (fetch failed)'), context, describeSend);
    return `${d.outcome}\n${d.title}\n${d.detail}`;
  });
  const rebasing = Object.entries(tk.KNOWN_STAKING_TOKENS).flatMap(([chain, list]) => list.filter((token) => token.rebasing === true).map((token) => [chain, token.assetId.reference]))[0];
  add('leaving', "rebasingTokenNote of a known rebasing token (the Home row's and the preview's line)", () => (rebasing ? tk.rebasingTokenNote(rebasing[0], rebasing[1]) : '(no rebasing token known)'));
  add('shown', 'splSendRefusalText (the refusal of a Solana token send)', () => sl.splSendRefusalText());
  add('shown', 'previewMint of a mint address that is not one: the refusal', async () => {
    try {
      await sl.previewMint(null, 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1', 'not a mint!', []);
      return '(no refusal)';
    } catch (e) {
      return `${e.kind ?? ''}\n${e instanceof Error ? e.message : String(e)}`;
    }
  });
}

/**
 * The rows of the sentences the smart-account and WalletConnect modules hand
 * on:
 *  - 'leaving': the note of a Kernel deployment for each kind of bundler
 *    (none saved, Alchemy's, another), the deployment state under a displayed
 *    smart-account address, the balance preview's footnote for a single call
 *    and for a batch, the detail of a Kernel deployment the bundler refused,
 *    the status line of the WalletConnect project id for a saved and for the
 *    built-in id, and the inbox entry of a request sent for a dApp whose name
 *    is not known. Each must be English in both languages, as the constants
 *    were;
 *  - 'shown': each of them as the screen that receives it shows it (through
 *    localize: Settings, Send, Receive, the balance preview, the project id's
 *    field), and the inbox entry made in either language as the Inbox shows it.
 */
function smartAccountAndWalletConnectRows(env, add, shownNow) {
  const { i18n, aa, wcm, ib } = env;
  const handedOn = [
    ['kernelDeploymentNote with no bundler saved', () => aa.kernelDeploymentNote(null)],
    ["kernelDeploymentNote with Alchemy's bundler", () => aa.kernelDeploymentNote('https://eth-sepolia.g.alchemy.com/v2/not-a-key')],
    ['kernelDeploymentNote with another bundler', () => aa.kernelDeploymentNote('https://rpc.zerodev.app/api/v3/not-an-id/chain/11155111')],
    ['smartAccountDeploymentNote of an account not deployed yet', () => aa.smartAccountDeploymentNote(false)],
    ['smartAccountDeploymentNote of a deployed account', () => aa.smartAccountDeploymentNote(true)],
    ['aaPreviewNote of a single call', () => aa.aaPreviewNote({ calls: [{}] })],
    ['aaPreviewNote of a batch', () => aa.aaPreviewNote({ calls: [{}, {}] })],
    ["wcProjectIdStatusLine of a saved project id", () => wcm.wcProjectIdStatusLine({ projectId: 'a'.repeat(32), source: 'saved' })],
    ['wcProjectIdStatusLine of the built-in project id', () => wcm.wcProjectIdStatusLine({ projectId: 'b'.repeat(32), source: 'built-in' })],
  ];
  for (const [label, make] of handedOn) {
    add('leaving', `as handed on: ${label}`, make);
    add('shown', `through localize, as the screen that receives it shows it: ${label}`, () => shownNow(make()));
  }
  const refused = (bundlerUrl) => {
    const d = aa.describeAaError(new Error('RPC error -32502: banned opcode CREATE2'), { accountType: 'kernel-v3.3', deployed: false, ...(bundlerUrl === undefined ? {} : { bundlerUrl }) });
    return d === null ? 'null' : `${d.title}\n${d.detail}`;
  };
  add('leaving', 'describeAaError of a Kernel deployment the bundler refused, no bundler URL given', () => refused(undefined));
  add('leaving', "describeAaError of a Kernel deployment Alchemy's bundler refused", () => refused('https://eth-sepolia.g.alchemy.com/v2/not-a-key'));
  const sent = () => ib.wcSentInboxEvent({ key: 'k1', title: 'Transaction sent', dappName: wcSent.WC_UNKNOWN_DAPP_NAME, network: CHAIN, txid: H_TX, userOpHash: null }, DUE_AT * 1000);
  add('leaving', 'the inbox entry recorded: wcSentInboxEvent of a dApp whose name is not known', () => { const e = sent(); return `${e.kind}\n${e.title}\n${e.text}`; });
  for (const madeIn of ['es', 'en']) {
    add('shown', `the Inbox showing the entry of wcSentInboxEvent of a dApp whose name is not known, recorded with the app in ${madeIn === 'es' ? 'Spanish' : 'English'}`, async () => {
      const e = await madeWith(i18n, madeIn, sent);
      return `${shownNow(e.title)}\n${shownNow(e.text)}`;
    });
  }
}

/**
 * The rows of the sentences the app lock's modules hand on (duress.ts,
 * pin.ts, phrase-protection-copy.ts), all English in either language:
 *  - 'leaving': every field of the lock's copy for each kind (lockCopy, which
 *    the app-lock section, the PIN pad and the lock screen show through
 *    localize, a Button's title or a WarningBox), the Notifications section's
 *    sentence for each kind, the refusals of a new PIN or passphrase and of a
 *    second entry that differs (which the PIN pad and the passphrase field
 *    show through localize), and the phrase protection's status lines, the
 *    protect dialog's message and the outcome dialogs that name a constant;
 *  - 'shown': each of them through localize, as the screen that receives it
 *    shows it.
 */
function appLockRows(env, add, shownNow) {
  const { du, pn, pp } = env;
  const handedOn = [];
  for (const kind of ['pin', 'phr']) {
    const copy = du.lockCopy(kind);
    for (const [field, value] of Object.entries(copy)) {
      if (typeof value === 'string') handedOn.push([`lockCopy('${kind}').${field}`, () => du.lockCopy(kind)[field]]);
      else for (const sub of Object.keys(value)) handedOn.push([`lockCopy('${kind}').${field}.${sub}`, () => du.lockCopy(kind)[field][sub]]);
    }
    handedOn.push([`notificationsOffWithLock('${kind}')`, () => du.notificationsOffWithLock(kind)]);
    handedOn.push([`notUsableMessage('${kind}')`, () => pn.notUsableMessage(kind)]);
    handedOn.push([`mismatchMessage('${kind}')`, () => pn.mismatchMessage(kind)]);
  }
  const phrase = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
  const refusals = [
    ['a PIN of five digits', 'pin', '12345', undefined],
    ['a PIN that is trivially guessed', 'pin', '123456', undefined],
    ['a passphrase that is too short', 'phr', 'too short', undefined],
    ['a passphrase that begins with a space', 'phr', ' correct horse battery staple', undefined],
    ['a passphrase with a tab', 'phr', 'correct horse\tbattery staple', undefined],
    ['a passphrase with a lone surrogate', 'phr', 'correct horse \uD800 battery staple', undefined],
    ['a passphrase of one repeated character', 'phr', 'aaaaaaaaaaaaaaaaaaaa', undefined],
    ['a passphrase with words of the recovery phrase', 'phr', 'legal winner thank year wave horse', { phrase }],
    ['a duress passphrase that is a near copy of the app passphrase', 'phr', 'correct horse battery staple!', { appSecret: 'correct horse battery staple' }],
  ];
  for (const [label, kind, typed, context] of refusals) {
    handedOn.push([`newLockSecretRefusal of ${label}`, () => String(context === undefined ? pn.newLockSecretRefusal(kind, typed) : pn.newLockSecretRefusal(kind, typed, context))]);
  }
  handedOn.push(['pinFormatError of a PIN of five digits', () => String(pn.pinFormatError('12345'))]);
  const standard = { phrase: 'standard', canProtectNow: true, standardCopyPresent: false, protectedSince: null, detail: null, importedKeys: null };
  for (const reason of ['no-strong-biometrics', 'not-attempted', 'cancelled', 'reverted', 'policy-off', undefined]) {
    handedOn.push([`describeProtectionStatus of a phrase in standard storage, reason ${reason ?? '(not given)'}: the status line`, () => String(pp.describeProtectionStatus({ ...standard, reason }).text)]);
  }
  handedOn.push(['describeProtectionStatus of a protected phrase with a standard copy still present: the note',
    () => String(pp.describeProtectionStatus({ ...standard, phrase: 'protected', standardCopyPresent: true, protectedSince: 0 }).note)]);
  handedOn.push(['protectConfirmMessage with no imported key in standard storage', () => pp.protectConfirmMessage(null)]);
  handedOn.push(['protectConfirmMessage with one of two imported keys in standard storage', () => pp.protectConfirmMessage({ importedKeys: { standard: 1, total: 2 } })]);
  handedOn.push(['protectConfirmMessage with two imported keys in standard storage', () => pp.protectConfirmMessage({ importedKeys: { standard: 2, total: 2 } })]);
  for (const outcome of ['cancelled', 'no-strong-biometrics', 'policy-off']) {
    handedOn.push([`describeUpgradeOutcome of the outcome ${outcome}`, () => { const d = pp.describeUpgradeOutcome({ outcome, detail: null, importedKeys: null }); return `${d.title}\n${d.message}`; }]);
  }
  for (const [label, make] of handedOn) {
    add('leaving', `as handed on: ${label}`, make);
    add('shown', `through localize, as the screen that receives it shows it: ${label}`, () => make().split('\n').map(shownNow).join('\n'));
  }
}

/** The nearest NAMED function around `node` (a declaration, a const, a property), or '(module)'. */
function enclosingName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText(p.getSourceFile());
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let up = p.parent;
      while (up && (ts.isCallExpression(up) || ts.isParenthesizedExpression(up) || ts.isAsExpression(up))) up = up.parent;
      if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
      if (up && ts.isPropertyAssignment(up)) return up.name.getText(up.getSourceFile());
    }
  }
  return '(module)';
}

/**
 * The conditions a place sits under inside its function, outermost first:
 * for each `c ? a : b`, `c && a` and `if (c)` around it, `c` or `not c` (the
 * condition's text, normalized). A place shown on the other side of a
 * condition is a different row.
 */
function guardsOf(q, node) {
  const out = [];
  let child = node;
  for (let p = node.parent; p && !ts.isFunctionLike(p) && !ts.isSourceFile(p); child = p, p = p.parent) {
    if (ts.isConditionalExpression(p) && child !== p.condition) out.unshift(`${child === p.whenTrue ? '' : 'not '}${q.normalized(p.condition)}`);
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && child === p.right) out.unshift(q.normalized(p.left));
    else if (ts.isIfStatement(p) && child !== p.expression) out.unshift(`${child === p.thenStatement ? '' : 'not '}${q.normalized(p.expression)}`);
  }
  return out;
}

/** The name a function node is known by (a declaration, a const, a property), or null for an unnamed callback. */
function functionName(p) {
  if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText(p.getSourceFile());
  if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
    let up = p.parent;
    while (up && (ts.isCallExpression(up) || ts.isParenthesizedExpression(up) || ts.isAsExpression(up))) up = up.parent;
    if (up && ts.isVariableDeclaration(up) && ts.isIdentifier(up.name)) return up.name.text;
    if (up && ts.isPropertyAssignment(up)) return up.name.getText(up.getSourceFile());
  }
  return null;
}

/**
 * The component a place is rendered by, for the subscription rule: the
 * nearest enclosing function whose name starts with a capital letter. A
 * lower-case render helper inside it (Home's cardLink and renderChainCard)
 * and an unnamed callback run within that component, so its useI18n() is
 * the one that re-renders them.
 */
function componentOf(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (!ts.isFunctionLike(p)) continue;
    const name = functionName(p);
    if (name !== null && /^[A-Z]/.test(name)) return p;
  }
  return null;
}

/**
 * Hooks that subscribe the component calling them to the language: each calls
 * useI18n() itself, which `subscribingHooks` reads from its file in the tree
 * being checked (a listed hook that no longer calls it does not count). A
 * component calling one re-renders on a change of language as if it called
 * useI18n() (Settings → Custom networks reads its field labels through
 * useFieldLabels).
 */
const SUBSCRIBING_HOOKS = [['useFieldLabels', 'src/ui/field-labels.tsx']];

/** The names of the listed hooks that, in tree `q`, call useI18n() in their own body. */
function subscribingHooks(q) {
  const names = new Set();
  for (const [name, rel] of SUBSCRIBING_HOOKS) {
    let fn = null;
    const visit = (n) => {
      if (fn) return;
      if (ts.isFunctionDeclaration(n) && n.name && n.name.text === name) fn = n;
      ts.forEachChild(n, visit);
    };
    visit(q.parse(rel));
    if (fn && callsUseI18n(fn)) names.add(name);
  }
  return names;
}

/** Whether the body of `fn` itself (not a function nested in it) calls useI18n(), or one of the hooks in `hooks`. */
function callsUseI18n(fn, hooks = new Set()) {
  if (!fn) return false;
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (n !== fn && (ts.isFunctionLike(n) || ts.isClassLike(n))) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && (n.expression.text === 'useI18n' || hooks.has(n.expression.text))) found = true;
    ts.forEachChild(n, visit);
  };
  visit(fn);
  return found;
}

/** A literal parameter object of a t() call as a plain object, or null when any value is not a literal. */
function literalParams(node) {
  if (!node) return undefined;
  if (!ts.isObjectLiteralExpression(node)) return null;
  const out = {};
  for (const p of node.properties) {
    if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) return null;
    if (ts.isStringLiteralLike(p.initializer)) out[p.name.text] = p.initializer.text;
    else if (ts.isNumericLiteral(p.initializer)) out[p.name.text] = Number(p.initializer.text);
    else return null;
  }
  return out;
}

/**
 * What receives the text a place hands on, and what it shows of it:
 * { label, show } where `show(i18n, lang, text)` is the text on the screen,
 * or null when the receiver is not one these rules know (the place then
 * fails). `label` is part of the row's id: empty for a <Text> or <T> child,
 * else the receiver's name. The receivers, as their components are written:
 *  - a <Text> child is shown as it is; a <T> child is translated when it is
 *    exactly an English entry (i18n/T.tsx), and so is the one string child
 *    of a <WarningBox> (ui/WarningBox.tsx);
 *  - Button's title, accessibilityLabel and accessibilityHint are translated
 *    when exactly an English entry (ui/Button.tsx); Switch's, Pressable's and
 *    Text's accessibility props are React Native's own, shown as given, and
 *    ConsentSwitchRow hands its accessibilityLabel to its Switch as given
 *    (ui/ConsentSwitchRow.tsx);
 *  - BalanceChangePreview shows its note through localize
 *    (components/BalanceChangePreview.tsx);
 *  - AaField (screens/settings/fields.tsx) gives its clearControl's label to
 *    its Button's title, which translates it, and as it is to the button of
 *    the confirm dialog; the accessibilityLabel to its Button; the
 *    confirmTitle and confirmMessage to Alert.alert through localize;
 *  - InfoRow's label is translated by the shared one (components/
 *    RecoveryViews.tsx), shown as given by a file's own InfoRow;
 *  - ColdSignScanButton's title goes to its Button's title and, while a
 *    multi-part code is half read, into t('coldSign.scanNextOf', { title })
 *    as the Button's spoken label; its rationale is shown as given by
 *    QrScanner; ColdSignPayloadQr's caption is handed on as it is (with the
 *    smart-account kind it is not shown: that kind builds its own caption,
 *    coldAaQrPartCaption, which the 'cold' rows render);
 *  - Home's cardLink translates its text (<T>) and its hint (localize);
 *  - a piece of a longer text (a template or a `+`) and a screen title set
 *    through navigation.setOptions are shown as they are;
 *  - Alert.alert's title and message are shown by React Native as given;
 *  - activityRowSpokenLead speaks its loadingLabel as given (src/a11y.ts);
 *  - setError and setFormError keep the text in a state that the screen
 *    shows only as <WarningBox>{state}</WarningBox>, which translates it;
 *  - the Approvals screen's notes.push keeps a note of the scan that the
 *    screen shows in a <Text> as it is;
 *  - a const of a component whose every use is localize(const) is shown
 *    translated (the Activity row's title);
 *  - a text handed to localize (or, in the app-lock section, to its
 *    localizeText) is shown by what receives that call, translated first;
 *  - LockGate's own PinPad shows its prompt through localize;
 *  - the app-lock section's end(text, error) keeps the text as its result,
 *    which it shows only as {localizeText(result.text)}.
 */
function receiverOf(sf, node) {
  const translated = (i18n, lang, text) => i18n.localizeIn(lang, text);
  const asIs = (_i18n, _lang, text) => text;
  const unknown = (what) => ({ label: ` › (an unknown receiver: ${what})`, show: null });
  let child = node;
  let p = node.parent;
  while (p && (ts.isParenthesizedExpression(p) || (ts.isConditionalExpression(p) && child !== p.condition) ||
    (ts.isBinaryExpression(p) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind) && child === p.right))) {
    child = p;
    p = p.parent;
  }
  if (!p) return unknown('the module');
  if (isLocalizeCall(sf, p) && p.arguments[0] === child) {
    const outer = receiverOf(sf, p);
    return { label: outer.label, show: outer.show === null ? null : (i18n, lang, text) => outer.show(i18n, lang, i18n.localizeIn(lang, text)) };
  }
  if (ts.isJsxExpression(p) && ts.isJsxElement(p.parent)) {
    const tag = p.parent.openingElement.tagName.getText(sf);
    const only = p.parent.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces)).length === 1;
    if (tag === 'Text') return { label: '', show: asIs };
    if (tag === 'T') return { label: '', show: translated };
    if (tag === 'WarningBox' && only) return { label: ' › <WarningBox>', show: translated };
    return unknown(`a child of <${tag}>`);
  }
  if (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) {
    const element = p.parent.parent.parent;
    const tag = element.tagName.getText(sf);
    const attr = p.parent.name.getText(sf);
    const label = ` › <${tag} ${attr}>`;
    if (tag === 'Button' && ['title', 'accessibilityLabel', 'accessibilityHint'].includes(attr)) return { label, show: translated };
    if ((tag === 'Switch' || tag === 'Pressable' || tag === 'Text') && ['accessibilityLabel', 'accessibilityHint'].includes(attr)) return { label, show: asIs };
    if (tag === 'ConsentSwitchRow' && attr === 'accessibilityLabel') return { label, show: asIs };
    if (tag === 'BalanceChangePreview' && attr === 'note') return { label, show: translated };
    if (tag === 'InfoRow' && attr === 'label') {
      const own = sf.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.text === 'InfoRow');
      return own ? { label: ` › <InfoRow label> (this file's own InfoRow)`, show: asIs } : { label, show: translated };
    }
    if (tag === 'ColdSignScanButton' && attr === 'title') {
      return {
        label,
        show: (i18n, lang, text) => `${i18n.localizeIn(lang, text)}\n[spoken while a code is half read] ${i18n.localizeIn(lang, i18n.translateIn(lang, 'coldSign.scanNextOf', { title: text }))}`,
      };
    }
    if (tag === 'ColdSignScanButton' && attr === 'rationale') return { label, show: asIs };
    if (tag === 'PinPad' && attr === 'prompt') {
      // LockGate.tsx's own PinPad shows its prompt through localize.
      const own = sf.statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'PinPad');
      return own && own.getText(sf).includes('{localize(prompt)}')
        ? { label: ` › <PinPad prompt> (this file's own PinPad, through localize)`, show: translated }
        : unknown('the prompt of a PinPad');
    }
    if (tag === 'MultisigScanButton' && attr === 'title') {
      return {
        label,
        show: (i18n, lang, text) =>
          `${i18n.localizeIn(lang, text)}\n[spoken while a code is half read] ${i18n.translateIn(lang, 'multisig.scan.next')}: ${i18n.localizeIn(lang, text)}`,
      };
    }
    if (tag === 'MultisigScanButton' && (attr === 'rationale' || attr === 'note')) return { label, show: translated };
    if (tag === 'GrantReview' && attr === 'sessionKeyHolder') {
      return { label, show: (i18n, lang, text) => i18n.translateIn(lang, 'sessions.grant.keyHeldBy', { holder: i18n.localizeIn(lang, text) }) };
    }
    if (tag === 'Row' && attr === 'label') {
      // SessionsScreen's own Row shows its label through localize.
      const own = sf.statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'Row');
      return own && own.getText(sf).includes('label={localized(label)}') ? { label: ` › <Row label> (this file's own Row, through localize)`, show: translated } : unknown('the label of a Row');
    }
    if (tag === 'UnavailableChains' && attr === 'sentence') {
      // Home's own UnavailableChains shows its sentence through localize, as text and in each row's spoken label.
      const own = sf.statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'UnavailableChains');
      return own && own.getText(sf).includes('const sentence = localize(englishSentence);')
        ? { label: ` › <UnavailableChains sentence> (this file's own, through localize)`, show: translated }
        : unknown('the sentence of an UnavailableChains');
    }
    if (tag === 'Section' && attr === 'title') {
      // The Portfolio screen's own Section shows its title in a header <Text> as it is.
      const own = sf.statements.find((st) => ts.isFunctionDeclaration(st) && st.name?.text === 'Section');
      return own && own.getText(sf).includes('{title}') ? { label: ` › <Section title> (this file's own, shown as it is)`, show: asIs } : unknown('the title of a Section');
    }
    if (tag === 'InfoRow' && attr === 'sub') {
      const own = sf.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.text === 'InfoRow');
      return own ? unknown('the sub line of this file\'s own InfoRow') : { label, show: asIs };
    }
    if (tag === 'ColdSignPayloadQr' && attr === 'caption') {
      const kind = element.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'kind');
      if (kind?.initializer?.getText(sf) === '{COLD_AA_QR_KIND}') return { label: `${label} (handed on; the smart-account kind shows its own caption)`, show: asIs };
      return unknown('a caption of the regular kind');
    }
    return unknown(`<${tag} ${attr}>`);
  }
  if (ts.isTemplateSpan(p) || (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken)) return { label: ' › in a longer text', show: asIs };
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'end' && p.arguments[0] === child) {
    // The app-lock section's end(text, error) keeps the text as its result and shows it only as
    // {localizeText(result.text)} (screens/settings/AppPinSection.tsx).
    const text = sf.getText();
    return /const end = \(text: string, error: boolean\) => \{[^\n]*\n(?:[^\n]*\n){0,4}?\s*setResult\(\{ text, error \}\);/.test(text) && text.split('result.text').length === 2 && text.includes('{localizeText(result.text)}')
      ? { label: ' › end (the result line, shown through localize)', show: translated }
      : unknown('end in a file that shows its result otherwise');
  }
  if (ts.isPropertyAssignment(p) && ts.isObjectLiteralExpression(p.parent) && ts.isJsxExpression(p.parent.parent) && ts.isJsxAttribute(p.parent.parent.parent) &&
    p.parent.parent.parent.name.getText(sf) === 'clearControl' && p.parent.parent.parent.parent.parent.tagName.getText(sf) === 'AaField') {
    const prop = p.name.getText(sf);
    const label = ` › <AaField clearControl> ${prop}`;
    if (prop === 'label') return { label, show: (i18n, lang, text) => `${i18n.localizeIn(lang, text)}\n[the confirm dialog's button] ${text}` };
    if (['accessibilityLabel', 'confirmTitle', 'confirmMessage'].includes(prop)) return { label, show: translated };
  }
  if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'title' && ts.isObjectLiteralExpression(p.parent) && ts.isCallExpression(p.parent.parent) &&
    /\.setOptions$/.test(p.parent.parent.expression.getText(sf))) {
    return { label: ' › the screen title (navigation.setOptions)', show: asIs };
  }
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'cardLink') {
    const at = p.arguments.indexOf(child);
    if (at === 1) return { label: ' › cardLink text', show: translated };
    if (at === 3) return { label: ' › cardLink hint', show: translated };
  }
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'field' && p.arguments.indexOf(child) === 2 &&
    /\bconst field = useFieldLabels\(\);/.test(sf.getText())) {
    // useFieldLabels' field(key, label, hint) gives the hint to the field's spoken hint through localizeIn
    // (ui/field-labels.tsx).
    return { label: ' › the hint of field() (useFieldLabels, translated)', show: translated };
  }
  if (ts.isCallExpression(p) && p.expression.getText(sf) === 'Alert.alert') {
    const at = p.arguments.indexOf(child);
    if (at === 0) return { label: ' › Alert.alert title', show: asIs };
    if (at === 1) return { label: ' › Alert.alert message', show: asIs };
  }
  if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'loadingLabel' && ts.isObjectLiteralExpression(p.parent) &&
    ts.isCallExpression(p.parent.parent) && p.parent.parent.expression.getText(sf) === 'activityRowSpokenLead') {
    return { label: " › activityRowSpokenLead's loadingLabel (spoken as given)", show: asIs };
  }
  const setter = ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.arguments[0] === child ? /^set(\w*Error)$/.exec(p.expression.text) : null;
  if (setter) {
    // The screen keeps the text in its state (setError → error, setFormError → formError); it is a receiver these
    // rules know only when every read of that state is `state ? <WarningBox>{state}</WarningBox> : …` (the box
    // translates an English entry).
    const state = `${setter[1][0].toLowerCase()}${setter[1].slice(1)}`;
    const reads = [];
    const visit = (n) => {
      if (ts.isIdentifier(n) && n.text === state) {
        const named = (ts.isPropertyAssignment(n.parent) || ts.isPropertyAccessExpression(n.parent)) && n.parent.name === n;
        if (!named && !ts.isBindingElement(n.parent)) reads.push(n);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    const inBox = (n) => ts.isJsxExpression(n.parent) && ts.isJsxElement(n.parent.parent) && n.parent.parent.openingElement.tagName.getText(sf) === 'WarningBox' &&
      ts.isConditionalExpression(n.parent.parent.parent) && n.parent.parent.parent.condition.getText(sf) === state;
    const asCondition = (n) => ts.isConditionalExpression(n.parent) && n.parent.condition === n && reads.some((r) => r !== n && inBox(r) && r.parent.parent.parent === n.parent);
    if (reads.length === 2 && reads.every((n) => inBox(n) || asCondition(n))) {
      return { label: ` › ${p.expression.text} (the state shown only as <WarningBox>{${state}}</WarningBox>)`, show: translated };
    }
    return unknown(`${p.expression.text} in a file that reads its ${state} otherwise`);
  }
  if (ts.isCallExpression(p) && p.expression.getText(sf) === 'notes.push' && p.arguments[0] === child) {
    // The Approvals screen collects its scan's notes in this array, keeps it in its state and shows each note in a
    // <Text> as it is.
    return { label: " › notes.push (a note of the scan, kept in the screen's state and shown as it is)", show: asIs };
  }
  if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'detail' && ts.isObjectLiteralExpression(p.parent) && ts.isPropertyAssignment(p.parent.parent) &&
    p.parent.parent.name.getText(sf) === 'status' && ts.isObjectLiteralExpression(p.parent.parent.parent) && ts.isCallExpression(p.parent.parent.parent.parent) &&
    p.parent.parent.parent.parent.expression.getText(sf) === 'updateBridgeTransfer') {
    return { label: " › a stored bridge record's status detail (bridgeStatusSentence shows it through localize)", show: translated };
  }
  if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'message' && ts.isObjectLiteralExpression(p.parent) && ts.isCallExpression(p.parent.parent) &&
    p.parent.parent.expression.getText(sf) === 'createOverflowAnnouncer') {
    return { label: " › createOverflowAnnouncer's message (kept, and announced through localize when the list overflows)", show: translated };
  }
  if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && child === p.initializer) {
    const name = p.name.text;
    const uses = usesInFunction(p, name);
    if (uses.length > 0 && uses.every((u) => ts.isCallExpression(u.parent) && ts.isIdentifier(u.parent.expression) && u.parent.expression.text === 'localize' && u.parent.arguments.length === 1)) {
      return { label: ` › the const ${name}, shown only through localize(${name})`, show: translated };
    }
    return unknown(`the const ${name}`);
  }
  return unknown(ts.SyntaxKind[p.kind]);
}

/**
 * Whether `node` is a call of the string table's localize: localize(...) or
 * tx(...), or localizeText(...) in a file whose component takes localize from
 * useI18n() under that name (`const { localize: localizeText } = useI18n();`,
 * the app-lock section).
 */
function isLocalizeCall(sf, node) {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return false;
  const name = node.expression.text;
  return name === 'localize' || name === 'tx' || (name === 'localizeText' && /\blocalize: localizeText \} = useI18n\(\);/.test(sf.getText()));
}

/** Every use of the identifier `name` in the function around `declaration` (the declaration's own name aside). */
function usesInFunction(declaration, name) {
  let fn = declaration.parent;
  while (fn && !ts.isFunctionLike(fn) && !ts.isSourceFile(fn)) fn = fn.parent;
  const out = [];
  const visit = (n) => {
    if (ts.isIdentifier(n) && n.text === name && n !== declaration.name) out.push(n);
    ts.forEachChild(n, visit);
  };
  if (fn) visit(fn);
  return out;
}

/**
 * The .ts files under src that show sentences on the screen themselves: the
 * spending limit's alerts before a signature, which were drawn from a .tsx
 * file (SpendingPolicyViews.tsx) until they moved to a module of the wallet.
 */
const SHOWING_TS_FILES = ['src/wallet/spending-gate.ts'];

/**
 * Every place in a .tsx file under src, or in a file of SHOWING_TS_FILES,
 * that shows a moved sentence: { rel,
 * within, key, form, line, node, receiver, name?, params? }. `form` is 't'
 * (t('key'), the form after the move), 'english' (translateIn('en', 'key'),
 * allowed only at ENGLISH_PLACES), 'localized' (localize(NAME) or
 * tx(NAME)) or 'bare' (NAME handed on as it is); `receiver` is what receives
 * the text (receiverOf). A place whose receiver is unknown fails the check.
 */
function displaySites(q) {
  const out = [];
  q.scanTree('src', (rel, sf) => {
    if (!rel.endsWith('.tsx') && !SHOWING_TS_FILES.includes(rel)) return;
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't' && n.arguments.length > 0 && ts.isStringLiteralLike(n.arguments[0]) && MOVED_KEYS.has(n.arguments[0].text)) {
        out.push({ rel, within: enclosingName(n), key: n.arguments[0].text, form: 't', line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, node: n, receiver: receiverOf(sf, n), params: literalParams(n.arguments[1]) });
      } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'translateIn' && n.arguments.length > 1 &&
        ts.isStringLiteralLike(n.arguments[0]) && n.arguments[0].text === 'en' && ts.isStringLiteralLike(n.arguments[1]) && MOVED_KEYS.has(n.arguments[1].text)) {
        out.push({ rel, within: enclosingName(n), key: n.arguments[1].text, form: 'english', line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, node: n, receiver: receiverOf(sf, n), params: literalParams(n.arguments[2]) });
      } else if (ts.isIdentifier(n) && MOVED_BY_NAME.has(n.text)) {
        const p = n.parent;
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        const m = MOVED_BY_NAME.get(n.text);
        const base = { rel, within: enclosingName(n), key: m.key, name: n.text, line, node: n };
        if (ts.isImportSpecifier(p)) {
          // the import itself shows nothing
        } else if (isLocalizeCall(sf, p) && p.arguments[0] === n) out.push({ ...base, form: 'localized', receiver: receiverOf(sf, p) });
        else out.push({ ...base, form: 'bare', receiver: receiverOf(sf, n) });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  });
  return out;
}

/**
 * Whether a place hands its sentence to Alert.alert from inside a function
 * nested in its component (a press handler): the dialog reads the text when
 * it opens, so no re-render is needed when the language changes.
 */
function atPressTime(site) {
  if (!site.receiver.label.startsWith(' › Alert.alert')) return false;
  const component = componentOf(site.node);
  let fn = site.node.parent;
  while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
  return fn !== null && fn !== undefined && fn !== component;
}

/**
 * The places of tree `q` that show a moved sentence through t() in a render
 * whose component calls neither useI18n() nor a subscribing hook itself.
 */
function unsubscribedSites(sites, q) {
  const hooks = subscribingHooks(q);
  return sites.filter((s) => s.form === 't' && !atPressTime(s)).filter((s) => {
    const fn = componentOf(s.node);
    return fn === null || !callsUseI18n(fn, hooks);
  });
}

/** "file › component › key" of a place, as ENGLISH_PLACES names it. */
function englishPlace(site) {
  return `${site.rel} › ${site.within} › ${site.key}`;
}

/** The places that show a moved sentence in a form other than t(), English at a listed place aside. */
function otherFormSites(sites) {
  return sites.filter((s) => s.form !== 't' && !(s.form === 'english' && ENGLISH_PLACES.has(englishPlace(s))));
}

/** The screen rows: one per display site, numbered within its file, component, receiver and key. */
function screenRows(q, env, constants) {
  const sites = displaySites(q);
  const seen = new Map();
  return sites.map((s) => {
    const guards = guardsOf(q, s.node);
    const group = `${s.rel} › ${s.within}${guards.length > 0 ? ` › when ${guards.join(' and ')}` : ''}${s.receiver.label} › ${s.key}`;
    const n = (seen.get(group) ?? 0) + 1;
    seen.set(group, n);
    const id = `${group} #${n}`;
    const handed = (lang) => {
      if (s.form === 't' || s.form === 'english') {
        if (s.params === null) return `(t() with parameters that are not literals, line ${s.line})`;
        return env.i18n.translateIn(s.form === 'english' ? 'en' : lang, s.key, s.params);
      }
      const value = constants[s.name];
      if (typeof value !== 'string') return `(the constant ${s.name} is not loaded, line ${s.line})`;
      return s.form === 'localized' ? env.i18n.localizeIn(lang, value) : value;
    };
    const render = (lang) => {
      if (s.receiver.show === null) return `(an unrecognised use of ${s.name ?? s.key}, line ${s.line})`;
      const text = handed(lang);
      return text.startsWith('(') && / line \d+\)$/.test(text) ? text : s.receiver.show(env.i18n, lang, text);
    };
    return ['screen', id, async (lang) => render(lang), s];
  });
}

async function renderRows(rows) {
  const out = [];
  for (const [section, id, fn] of rows) out.push({ section, id, en: await fn('en'), es: await fn('es') });
  return out;
}

const MODULES = {
  [BO]: bcast, [PT]: pending, [CS]: coldSign, [CA]: coldAa, [DL]: delegation,
  [IB]: inboxModule, [NT]: notifications, [PA]: priceAlerts, [RB]: recordsBackup, [IK]: importedKeys, [CN]: customNetworks,
  [AS]: activitySentences, [NO]: notesModule, [TD]: tokenDiscovery, [MS]: multisigModule, [BR]: bridgeModule, [WO]: watchOnly,
  [RC]: recoveryModule, [IH]: inheritanceModule, [AP]: approvalsModule, [SP]: spendingModule,
  [RE]: recurringModule, [DC]: dcaModule, [SU]: subscriptionsModule, [SI]: simulationModule,
  [EP]: endpointProbe, [EU]: endpointUrl, [EC]: evmChain, [RD]: readinessModule, [AI]: accountIds, [ENS]: ensNames, [HC]: historyController, [PK]: passkeysModule, [PF]: portfolioModule, [RK]: riskModule, [SX]: screenProtection, [SN]: sendModule, [SE]: sessionsModule, [SL]: splTokens, [TG]: tokenGas, [TK]: tokensModule,
  [AC]: aaConfigModule, [AW]: aaWording, [AD]: aaDisplay, [AA]: aaModule, [WCM]: walletConnect, [WS]: wcSent,
  [DU]: duressModule, [PN]: pinModule, [LK]: lockModule, [PC]: pinCostModule, [PP]: phraseProtectionCopy,
};

/** The values of the moved constants that the modules in `modules` export (after the move: only those KEPT). */
function exportedConstants(modules = MODULES) {
  const out = {};
  for (const m of MOVED) {
    const mod = modules[m.module];
    if (mod && Object.hasOwn(mod, m.name)) out[m.name] = mod[m.name];
  }
  return out;
}

/** The moved constants that `modules` still export and are not KEPT, as "module NAME". */
function exportedOutsideKept(modules = MODULES) {
  const constants = exportedConstants(modules);
  return MOVED.filter((m) => Object.hasOwn(constants, m.name) && !KEPT.has(m.name)).map((m) => `${m.module} ${m.name}`);
}

const REAL = {
  i18n: I, bo: bcast, wc: wcSent, pt: pending, cs: coldSign, ca: coldAa, dl: delegation,
  ib: inboxModule, nt: notifications, pa: priceAlerts, rb: recordsBackup, ik: importedKeys, cn: customNetworks,
  ms: multisigModule, br: bridgeModule, rc: recoveryModule, ih: inheritanceModule, sp: spendingModule,
  re: recurringModule, dc: dcaModule, su: subscriptionsModule, si: simulationModule,
  ep: endpointProbe, eu: endpointUrl, ec: evmChain, rd: readinessModule, ai: accountIds, ens: ensNames, hc: historyController, pk: passkeysModule, pf: portfolioModule, rk: riskModule, sx: screenProtection, sn: sendModule, se: sessionsModule, sl: splTokens, tg: tokenGas, tk: tokensModule,
  aa: aaModule, wcm: walletConnect,
  du: duressModule, pn: pinModule, pp: phraseProtectionCopy,
};

// ---------------------------------------------------------------------------
// --record: taken from the code before the move
// ---------------------------------------------------------------------------

if (recording) {
  // The constants an earlier move removed are taken from the record as it stands (they were recorded from the code
  // before that move); every other one is read from the code, which must still export it.
  let previous = null;
  try {
    previous = JSON.parse(readFileSync(RECORD, 'utf8'));
  } catch {
    previous = null;
  }
  const constants = exportedConstants();
  const fromRecord = MOVED.filter((m) => typeof constants[m.name] !== 'string' && typeof previous?.constants?.[m.name]?.en === 'string');
  for (const m of fromRecord) constants[m.name] = previous.constants[m.name].en;
  const missing = MOVED.filter((m) => typeof constants[m.name] !== 'string').map((m) => m.name);
  if (missing.length > 0) {
    console.error(`--record reads the constants a move removes, so it runs on the code before the move; missing: ${missing.join(', ')}`);
    process.exit(1);
  }
  const notEqual = MOVED.filter((m) => appSource.catalogText(m.key, 'en', m.params) !== constants[m.name]).map((m) => m.name);
  if (notEqual.length > 0) {
    console.error(`a constant differs from its key's English: ${notEqual.join(', ')}`);
    process.exit(1);
  }
  const rows = await renderRows([...behaviourRows(REAL), ...screenRows(appSource, REAL, constants)]);
  const unrendered = rows.filter((r) => /^\((t\(\) with|the constant|an unrecognised)/.test(r.en));
  if (unrendered.length > 0) {
    console.error(`places that cannot be rendered: ${unrendered.map((r) => `${r.id}: ${r.en}`).join('; ')}`);
    process.exit(1);
  }
  // Every row the record already holds must come out of this recording unchanged, in English and in Spanish.
  if (previous) {
    const now = new Map(rows.map((r) => [r.id, r]));
    const changed = previous.rows.filter((r) => { const n = now.get(r.id); return !n || n.section !== r.section || n.en !== r.en || n.es !== r.es; });
    if (changed.length > 0) {
      console.error(`rows of the record as it stands that this recording would change or lose: ${changed.map((r) => r.id).join('; ')}`);
      process.exit(1);
    }
    console.log(`the record's ${previous.rows.length} rows come out unchanged; ${fromRecord.length} constants taken from it (${fromRecord.map((m) => m.name).join(', ')})`);
  }
  const constantEntry = (m) =>
    previous?.constants?.[m.name] && fromRecord.includes(m)
      ? previous.constants[m.name]
      : { key: m.key, params: m.params ?? null, en: constants[m.name], es: appSource.catalogText(m.key, 'es', m.params) };
  const record = {
    _source:
      'Recorded by `node scripts/check-wallet-words.mjs --record` from the code before the moved constants were removed. constants: each moved constant\'s value (English, as the module exported it) and its key\'s Spanish with the same parameters; rows: every sentence the moved code renders, with the app\'s language set to English and to Spanish.',
    constants: Object.fromEntries(MOVED.map((m) => [m.name, constantEntry(m)])),
    rows,
  };
  mkdirSync(dirname(RECORD), { recursive: true });
  writeFileSync(RECORD, `${JSON.stringify(record, null, 1)}\n`);
  for (const r of rows) console.log(`[${r.section}] ${r.id}\n  en: ${JSON.stringify(r.en)}\n  es: ${JSON.stringify(r.es)}`);
  console.log(`\nrecorded ${MOVED.length} constants and ${rows.length} rows into ${RECORD}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

const before = JSON.parse(readFileSync(RECORD, 'utf8'));
const recordedRows = new Map(before.rows.map((r) => [r.id, r]));
const SECTIONS = ['error', 'describe', 'english', 'wc-sent', 'pending', 'cold', 'upgrade', 'leaving', 'shown', 'screen'];

/** For each section: the rows that differ from the record, and the ids missing or added. */
function compare(rows) {
  const out = Object.fromEntries(SECTIONS.map((s) => [s, []]));
  const ids = new Set(rows.map((r) => r.id));
  for (const r of rows) {
    const was = recordedRows.get(r.id);
    if (!was) out[r.section].push(`added: ${r.id}`);
    else if (was.en !== r.en || was.es !== r.es) {
      out[r.section].push(`${r.id}: ${was.en !== r.en ? `en ${JSON.stringify(was.en)} → ${JSON.stringify(r.en)}` : ''}${was.es !== r.es ? ` es ${JSON.stringify(was.es)} → ${JSON.stringify(r.es)}` : ''}`);
    }
  }
  for (const r of before.rows) if (!ids.has(r.id)) out[r.section].push(`missing: ${r.id}`);
  return out;
}

const SECTION_NAMES = {
  error: "the errors' messages (BroadcastOutcomeUnknownError, BroadcastAlreadyHandedOverError) for every kind, pending-list state, reason and option",
  describe: 'describeBroadcastOutcome for every outcome, the engine\'s bare errors and any other error, also for an error made before the language changed',
  english: 'broadcastOutcomeSentence (the English sentence wc-sent.ts shows and the inbox keeps) for every choice',
  'wc-sent': 'the WalletConnect sent view for every open outcome, view and notification state',
  pending: "the pending list's refusal on a damaged list: the error's message, the outcome and the notice after a removal",
  cold: "the off-line signing modules: describeColdAaError for every kind of error and stage, ColdSignScreen's kept error title made in one language and shown in the other, the smart-account request's caption, the constant kept for a script",
  upgrade: "the Upgrade screen's explanation (upgradeExplanationText)",
  leaving: 'what leaves the screen or is handed on in English: the notifications handed to the phone, the inbox entries recorded, the refusals of a damaged price-alert list and of unreadable custom networks, the records restore\'s failure for each, the message after a key is imported, and the status and notes a screen translates',
  shown: 'how the Inbox shows a recorded entry made in either language, and how Settings and the Inbox show the sentences handed on to them',
  screen: 'every place a screen or component shows a moved sentence, grouped by component and receiver',
};

/** Whether file `rel` of tree `q` declares `name` itself at its top level and imports nothing under that name. */
function declaresOwn(q, rel, name) {
  const sf = q.parse(rel);
  const declared = sf.statements.some((st) => ts.isVariableStatement(st) && st.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name));
  const imported = sf.statements.some((st) => ts.isImportDeclaration(st) && st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings) &&
    st.importClause.namedBindings.elements.some((e) => e.name.text === name));
  return declared && !imported;
}

/**
 * The places under src that name a moved constant, as "file NAME"; a KEPT
 * constant may be named in its own module only, and a file listed in
 * OWN_NAMES that declares the name itself is passed over.
 */
function namedInSrc(q) {
  const named = [];
  q.scanTree('src', (rel) => {
    const ids = q.namesIn(rel).identifiers;
    for (const m of MOVED) {
      if (!ids.has(m.name) || (KEPT.has(m.name) && rel === m.module)) continue;
      if (OWN_NAMES.has(`${rel} ${m.name}`) && declaresOwn(q, rel, m.name)) continue;
      named.push(`${rel} ${m.name}`);
    }
  });
  return named;
}

/**
 * The KEPT constants as a fresh load of their module gives them with the
 * app's language set to Spanish before the load: { name: value }. A constant
 * made from the table must still be English (translateIn('en', ...)).
 */
async function keptLoadedInSpanish(pairs = {}) {
  mutantNo += 1;
  const prefix = `k${mutantNo}`;
  const i18nUrl = writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel: 'src/i18n/index.ts' }).url;
  const i18n = await import(i18nUrl);
  i18n.setActiveLanguage('es');
  const out = {};
  for (const [name] of KEPT) {
    const m = MOVED_BY_NAME.get(name);
    const url = writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel: m.module, pairs: pairs[m.module] ?? [], links: { '../i18n/index.ts': i18nUrl } }).url;
    out[name] = (await import(url))[name];
  }
  return out;
}

/** The 'leaving' rows: how many, and the ids of those whose English and Spanish renderings differ. */
function englishWhateverTheLanguage(rows) {
  const leaving = rows.filter((r) => r.section === 'leaving');
  return { count: leaving.length, differing: leaving.filter((r) => r.en !== r.es).map((r) => r.id) };
}

const MUTANTS = join(HERE, `.mutants-wallet-words-${process.pid}`);
process.on('exit', () => rmSync(MUTANTS, { recursive: true, force: true }));
let mutantNo = 0;

console.log('check-wallet-words: the moved constants');
{
  const stillExported = exportedOutsideKept();
  check(`the ${MOVED.length - KEPT.size} moved constants outside the kept list are exported by no module any more`, stillExported.length === 0, stillExported.join(', '));
  const named = namedInSrc(appSource);
  check('…and no file under src names a moved constant (the sentence lives only in the string table; a kept one only in its own module)', named.length === 0, named.join(', '));
  const kept = exportedConstants();
  const keptBad = [...KEPT.keys()].filter((name) => kept[name] !== before.constants[name]?.en || typeof KEPT.get(name) !== 'string' || KEPT.get(name).length < 20);
  check(`the ${KEPT.size} constant(s) kept because a script or a document names them (${[...KEPT.keys()].join(', ')}) stay exported, each with its reason, with the English it had`, keptBad.length === 0, keptBad.join(', '));
  try {
    const loaded = await keptLoadedInSpanish();
    const notEnglish = [...KEPT.keys()].filter((name) => loaded[name] !== before.constants[name]?.en);
    check('…and each is English even when its module is loaded with the app in Spanish (made with translateIn(\'en\', ...))', notEnglish.length === 0, notEnglish.join(', '));
  } catch (e) {
    check('…a kept constant could be loaded with the app in Spanish', false, e instanceof Error ? e.message : String(e));
  }
  const recordedNames = Object.keys(before.constants);
  check('the record holds exactly the moved constants', recordedNames.length === MOVED.length && MOVED.every((m) => recordedNames.includes(m.name)));
  const enBad = MOVED.filter((m) => appSource.catalogText(m.key, 'en', m.params) !== before.constants[m.name]?.en).map((m) => m.key);
  check('each moved key, with the parameters its constant had built in, is in English the constant\'s sentence byte for byte', enBad.length === 0, enBad.join(', '));
  const esBad = MOVED.filter((m) => appSource.catalogText(m.key, 'es', m.params) !== before.constants[m.name]?.es).map((m) => m.key);
  check('…and in Spanish the sentence it was before the move', esBad.length === 0, esBad.join(', '));
}

console.log('check-wallet-words: every moved sentence, rendered in English and in Spanish, against the record');
const renderedNow = await renderRows([...behaviourRows(REAL), ...screenRows(appSource, REAL, {}), ...movedPlaceRows()]);
{
  const diff = compare(renderedNow);
  for (const s of SECTIONS) {
    const count = renderedNow.filter((r) => r.section === s).length;
    check(`${SECTION_NAMES[s]}: ${count} rows, each as recorded in English and in Spanish`, diff[s].length === 0 && count > 0, diff[s].slice(0, 4).join(' | '));
  }
  const errorRows = renderedNow.filter((r) => r.section === 'error');
  check("an error's message is English whatever the language was when the error was made (as the constant was)", errorRows.length > 0 && errorRows.every((r) => r.en === r.es), errorRows.filter((r) => r.en !== r.es).map((r) => r.id).slice(0, 3).join(', '));
  const leaving = englishWhateverTheLanguage(renderedNow);
  check('what leaves the screen or is handed on in English (a notification, an inbox entry, a refusal, a restore failure, a status or note) is the same English whatever the language it was made in',
    leaving.count > 0 && leaving.differing.length === 0, leaving.differing.slice(0, 3).join(', '));
}

console.log('check-wallet-words: a change of language re-renders every place that shows a moved sentence');
{
  const sites = displaySites(appSource);
  const tSites = sites.filter((s) => s.form === 't');
  const unsubscribed = unsubscribedSites(sites, appSource);
  const inDialogs = tSites.filter(atPressTime);
  check(`each of the ${tSites.length - inDialogs.length} places that show a moved sentence through t() in a render is in a component that calls useI18n() itself, or a hook that calls it (SUBSCRIBING_HOOKS)`,
    tSites.length > 0 && unsubscribed.length === 0, unsubscribed.map((s) => `${s.rel}:${s.line} ${s.within}`).join(', '));
  check(`…and the other ${inDialogs.length} hand it to Alert.alert inside a handler (read when the dialog opens, in the language of that moment)`,
    inDialogs.length > 0 && inDialogs.every((s) => s.receiver.label.startsWith(' › Alert.alert')));
  const otherForms = otherFormSites(sites);
  check('no place shows a moved sentence in another way (from a constant, a t() whose parameters are not literals, or English at a place not listed)',
    otherForms.length === 0 && tSites.every((s) => s.params !== null), otherForms.map((s) => `${s.rel}:${s.line} ${s.name ?? s.key}`).join(', '));
  const english = sites.filter((s) => s.form === 'english');
  const listedOnce = [];
  for (const place of ENGLISH_PLACES.keys()) {
    if (MOVED_PLACES.has(place)) {
      const problem = await movedPlaceProblem(place);
      if (problem !== '' || english.some((s) => englishPlace(s) === place)) listedOnce.push(`${place} (by behaviour: ${problem || 'also found by the scan'})`);
    } else if (english.filter((s) => englishPlace(s) === place).length !== 1) listedOnce.push(place);
  }
  check(`each of the ${ENGLISH_PLACES.size} places listed as handing on English is there exactly once, with its reason`,
    listedOnce.length === 0 && [...ENGLISH_PLACES.values()].every((why) => why.length >= 20), listedOnce.join(', '));
  const unknownReceivers = sites.filter((s) => s.receiver.show === null);
  check('every place hands its sentence to a receiver these rules know (a Text, a <T>, a WarningBox, a Button, ...)',
    unknownReceivers.length === 0, unknownReceivers.map((s) => `${s.rel}:${s.line}${s.receiver.label}`).join(', '));
}

// ---------------------------------------------------------------------------
// Mutants
// ---------------------------------------------------------------------------

console.log('check-wallet-words: mutants');

/** The modules of a mutant: `files` maps a module ('src/…') to its [from, to] pairs; the i18n tables and accessor are copied when a table is mutated. */
async function mutantEnv(files) {
  mutantNo += 1;
  const prefix = `m${mutantNo}`;
  const write = (rel, links = {}) => writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel, pairs: files[rel] ?? [], links }).url;
  const tablesMutated = Boolean(files['src/i18n/en.ts'] || files['src/i18n/es.ts']);
  let i18nUrl = null;
  if (tablesMutated) {
    const links = {};
    if (files['src/i18n/en.ts']) links['./en.ts'] = write('src/i18n/en.ts');
    if (files['src/i18n/es.ts']) links['./es.ts'] = write('src/i18n/es.ts');
    i18nUrl = write('src/i18n/index.ts', links);
  }
  const i18nLink = i18nUrl ? { '../i18n/index.ts': i18nUrl } : {};
  const ptUrl = files[PT] || i18nUrl ? write(PT, i18nLink) : null;
  const boUrl = write(BO, { ...i18nLink, ...(ptUrl ? { './pending-transactions.ts': ptUrl } : {}) });
  const wcUrl = writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel: 'src/wallet/wc-sent.ts', links: { './broadcast-outcome.ts': boUrl } }).url;
  const csUrl = files[CS] || i18nUrl ? write(CS, i18nLink) : null;
  const caUrl = files[CA] || i18nUrl ? write(CA, { ...i18nLink, './broadcast-outcome.ts': boUrl, ...(csUrl ? { './cold-signing.ts': csUrl } : {}) }) : null;
  const dlUrl = files[DL] || i18nUrl ? write(DL, i18nLink) : null;
  const ibUrl = files[IB] || i18nUrl ? write(IB, i18nLink) : null;
  const ntUrl = files[NT] || ibUrl ? write(NT, { ...i18nLink, ...(ibUrl ? { './inbox.ts': ibUrl } : {}) }) : null;
  const paUrl = files[PA] || i18nUrl ? write(PA, i18nLink) : null;
  const cnUrl = files[CN] || i18nUrl ? write(CN, i18nLink) : null;
  const msUrl = files[MS] || i18nUrl ? write(MS, i18nLink) : null;
  const brUrl = files[BR] || i18nUrl ? write(BR, i18nLink) : null;
  const rcUrl = files[RC] || i18nUrl ? write(RC, i18nLink) : null;
  const ihUrl = files[IH] || i18nUrl ? write(IH, i18nLink) : null;
  const spUrl = files[SP] || i18nUrl ? write(SP, i18nLink) : null;
  const reUrl = files[RE] || i18nUrl ? write(RE, i18nLink) : null;
  const dcUrl = files[DC] || i18nUrl ? write(DC, i18nLink) : null;
  const suUrl = files[SU] || i18nUrl ? write(SU, i18nLink) : null;
  const siUrl = files[SI] || i18nUrl ? write(SI, i18nLink) : null;
  const epUrl = files[EP] || i18nUrl ? write(EP, i18nLink) : null;
  const euUrl = files[EU] || i18nUrl ? write(EU, i18nLink) : null;
  const ecUrl = files[EC] || i18nUrl ? write(EC, i18nLink) : null;
  const rdUrl = files[RD] || i18nUrl ? write(RD, i18nLink) : null;
  const aiUrl = files[AI] || i18nUrl ? write(AI, i18nLink) : null;
  const ensUrl = files[ENS] || i18nUrl ? write(ENS, i18nLink) : null;
  const hcUrl = files[HC] || i18nUrl ? write(HC, i18nLink) : null;
  const pkUrl = files[PK] || i18nUrl ? write(PK, i18nLink) : null;
  const pfUrl = files[PF] || i18nUrl ? write(PF, i18nLink) : null;
  const rkUrl = files[RK] || i18nUrl ? write(RK, i18nLink) : null;
  const sxUrl = files[SX] || i18nUrl ? write(SX, i18nLink) : null;
  const snUrl = files[SN] || i18nUrl ? write(SN, i18nLink) : null;
  const seUrl = files[SE] || i18nUrl ? write(SE, i18nLink) : null;
  const slUrl = files[SL] || i18nUrl ? write(SL, i18nLink) : null;
  const tgUrl = files[TG] || i18nUrl ? write(TG, i18nLink) : null;
  const tkUrl = files[TK] || i18nUrl ? write(TK, i18nLink) : null;
  // aa.ts with the modules it exports again (aa-config.ts, aa-wording.ts, aa-display.ts, ...), as one copy.
  const aaFiles = [AA, AC, AW, AD].filter((rel) => files[rel]);
  const aaUrl = aaFiles.length > 0 || siUrl || i18nUrl
    ? writeModuleCopies({ root: APP, dir: MUTANTS, prefix, rel: AA, pairs: aaFiles.flatMap((rel) => files[rel]), links: { ...i18nLink, ...(siUrl ? { './simulation.ts': siUrl } : {}) } }).url
    : null;
  const wcmUrl = files[WCM] || i18nUrl ? write(WCM, i18nLink) : null;
  const rbUrl = files[RB] || paUrl || cnUrl || msUrl
    ? write(RB, {
      ...i18nLink, ...(paUrl ? { './price-alerts.ts': paUrl } : {}), ...(cnUrl ? { './custom-networks.ts': cnUrl } : {}), ...(msUrl ? { './multisig.ts': msUrl } : {}),
    })
    : null;
  const ikUrl = files[IK] || i18nUrl ? write(IK, i18nLink) : null;
  const pnUrl = files[PN] || i18nUrl ? write(PN, i18nLink) : null;
  const duUrl = files[DU] || pnUrl ? write(DU, { ...i18nLink, ...(pnUrl ? { './pin.ts': pnUrl } : {}) }) : null;
  const ppUrl = files[PP] || i18nUrl ? write(PP, i18nLink) : null;
  return {
    i18n: i18nUrl ? await import(i18nUrl) : I,
    bo: await import(boUrl),
    wc: await import(wcUrl),
    pt: ptUrl ? await import(ptUrl) : pending,
    cs: csUrl ? await import(csUrl) : coldSign,
    ca: caUrl ? await import(caUrl) : coldAa,
    dl: dlUrl ? await import(dlUrl) : delegation,
    ib: ibUrl ? await import(ibUrl) : inboxModule,
    nt: ntUrl ? await import(ntUrl) : notifications,
    pa: paUrl ? await import(paUrl) : priceAlerts,
    cn: cnUrl ? await import(cnUrl) : customNetworks,
    rb: rbUrl ? await import(rbUrl) : recordsBackup,
    ik: ikUrl ? await import(ikUrl) : importedKeys,
    ms: msUrl ? await import(msUrl) : multisigModule,
    br: brUrl ? await import(brUrl) : bridgeModule,
    rc: rcUrl ? await import(rcUrl) : recoveryModule,
    ih: ihUrl ? await import(ihUrl) : inheritanceModule,
    sp: spUrl ? await import(spUrl) : spendingModule,
    re: reUrl ? await import(reUrl) : recurringModule,
    dc: dcUrl ? await import(dcUrl) : dcaModule,
    su: suUrl ? await import(suUrl) : subscriptionsModule,
    si: siUrl ? await import(siUrl) : simulationModule,
    ep: epUrl ? await import(epUrl) : endpointProbe,
    eu: euUrl ? await import(euUrl) : endpointUrl,
    ec: ecUrl ? await import(ecUrl) : evmChain,
    rd: rdUrl ? await import(rdUrl) : readinessModule,
    ai: aiUrl ? await import(aiUrl) : accountIds,
    ens: ensUrl ? await import(ensUrl) : ensNames,
    hc: hcUrl ? await import(hcUrl) : historyController,
    pk: pkUrl ? await import(pkUrl) : passkeysModule,
    pf: pfUrl ? await import(pfUrl) : portfolioModule,
    rk: rkUrl ? await import(rkUrl) : riskModule,
    sx: sxUrl ? await import(sxUrl) : screenProtection,
    sn: snUrl ? await import(snUrl) : sendModule,
    se: seUrl ? await import(seUrl) : sessionsModule,
    sl: slUrl ? await import(slUrl) : splTokens,
    tg: tgUrl ? await import(tgUrl) : tokenGas,
    tk: tkUrl ? await import(tkUrl) : tokensModule,
    aa: aaUrl ? await import(aaUrl) : aaModule,
    wcm: wcmUrl ? await import(wcmUrl) : walletConnect,
    du: duUrl ? await import(duUrl) : duressModule,
    pn: pnUrl ? await import(pnUrl) : pinModule,
    pp: ppUrl ? await import(ppUrl) : phraseProtectionCopy,
  };
}

/** Runs one mutant: `build` returns the rows rendered by the mutant; caught when a named section differs from the record. */
async function mutant(label, sections, build) {
  let rows;
  try {
    rows = await build();
  } catch (e) {
    check(`mutant could be built: ${label}`, false, e instanceof Error ? e.message : String(e));
    return;
  }
  const diff = compare(rows);
  const caughtBy = sections.filter((s) => diff[s].length > 0);
  check(`mutant caught: ${label} (by the rows of: ${sections.join(', ')})`, caughtBy.length === sections.length, `differences: ${SECTIONS.map((s) => `${s} ${diff[s].length}`).join(', ')}`);
}

const renderEnv = async (env, q = appSource) => renderRows([...behaviourRows(env), ...screenRows(q, env, {}), ...movedPlaceRows()]);
const enText = (key) => appSource.catalogText(key, 'en');
const esText = (key) => appSource.catalogText(key, 'es');
/** A pair that changes one word of an entry in a table's source: the entry's text with its first word of four or more letters doubled. */
function oneWord(table, key) {
  const text = table === 'en' ? enText(key) : esText(key);
  const word = /[A-Za-zÀ-ÿ]{4,}/.exec(text)[0];
  return [`'${key}': `, `'${key}': ${JSON.stringify(text.replace(word, `${word} ${word}`))} || `];
}

await mutant('one word of a moved sentence changed in English (broadcast.tx.unknown)', ['error', 'describe', 'english', 'wc-sent'], async () => {
  const [from, to] = oneWord('en', 'broadcast.tx.unknown');
  return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in Spanish (pending.replace.cancelExplainer)', ['screen'], async () => {
  const [from, to] = oneWord('es', 'pending.replace.cancelExplainer');
  return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in Spanish (broadcast.userop.open)', ['describe'], async () => {
  const [from, to] = oneWord('es', 'broadcast.userop.open');
  return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
});

await mutant('the selector swaps the listed and the unlisted sentence of a timed-out transaction', ['error', 'describe', 'english', 'wc-sent'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["? { key: 'broadcast.tx.unknown', params: { seconds: WAIT_SECONDS, poll: POLL_SECONDS } }\n      : { key: 'broadcast.tx.unknownUnlisted', params: { seconds: WAIT_SECONDS } }", "? { key: 'broadcast.tx.unknownUnlisted', params: { seconds: WAIT_SECONDS } }\n      : { key: 'broadcast.tx.unknown', params: { seconds: WAIT_SECONDS, poll: POLL_SECONDS } }"]] })));
await mutant('the selector drops the parameters of the sentence of a timed-out operation', ['error', 'describe', 'english', 'wc-sent'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["{ key: 'broadcast.userop.unknown', params: { seconds: WAIT_SECONDS } }", "{ key: 'broadcast.userop.unknown' }"]] })));
await mutant("an error's message, and the English sentence of wc-sent.ts, in the active language (t) instead of English", ['error', 'english', 'wc-sent'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["  return translateIn('en', wording.key, wording.params);", '  return t(wording.key, wording.params);']] })));
await mutant('BroadcastOutcomeUnknownError without its default reason (args.reason dropped)', ['error'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["const reason = args.reason ?? 'timeout';", 'const reason = args.reason as BroadcastOutcomeReason;']] })));
await mutant("broadcastOutcomeSentence without its default reason", ['english'], async () =>
  renderEnv(await mutantEnv({ [BO]: [["export function broadcastOutcomeSentence(\n  kind: BroadcastKind,\n  recorded: boolean,\n  reason: BroadcastOutcomeReason = 'timeout',", 'export function broadcastOutcomeSentence(\n  kind: BroadcastKind,\n  recorded: boolean,\n  reason?: BroadcastOutcomeReason,']] })));
await mutant('BroadcastAlreadyHandedOverError ignores its listed option', ['error', 'describe'], async () =>
  renderEnv(await mutantEnv({ [BO]: [['const listed = options.listed !== false;', 'const listed = true;']] })));
await mutant("the pending list's refusal in the active language (t) instead of English", ['pending'], async () =>
  renderEnv(await mutantEnv({ [PT]: [["const pendingReadOnlyMessage = (): string => translateIn('en', 'pending.unreadable');", "const pendingReadOnlyMessage = (): string => t('pending.unreadable');"]] })));

{
  const PTX = 'src/components/PendingTransactions.tsx';
  const text = appSource.text(PTX);
  const swap = "{cancel ? t('pending.replace.cancelExplainer') : t('pending.replace.speedUpExplainer')}";
  await mutant('a screen shows the speed-up explainer for a cancellation', ['screen'], async () => {
    if (!text.includes(swap)) throw new Error(`mutation anchor not found in ${PTX}: ${swap}`);
    const q = createSourceQuery({ overlay: { [PTX]: text.replace(swap, "{cancel ? t('pending.replace.speedUpExplainer') : t('pending.replace.cancelExplainer')}") } });
    return renderEnv(REAL, q);
  });
  await mutant('a screen drops one place that shows a moved sentence', ['screen'], async () => {
    const one = "<Text style={[styles.muted, { color: theme.textMuted }]}>{t('pending.replace.spendingNote')}</Text>";
    if (!text.includes(one)) throw new Error(`mutation anchor not found in ${PTX}: ${one}`);
    const q = createSourceQuery({ overlay: { [PTX]: text.replace(one, '') } });
    return renderEnv(REAL, q);
  });
  const hook = '  const theme = useTheme();\n  useI18n();\n  const { evmChain } = usePrefs();';
  try {
    if (!text.includes(hook)) throw new Error(`mutation anchor not found in ${PTX}: the useI18n() call of ReplacementConfirm`);
    const q = createSourceQuery({ overlay: { [PTX]: text.replace(hook, '  const theme = useTheme();\n  const { evmChain } = usePrefs();') } });
    const unsubscribed = unsubscribedSites(displaySites(q), q);
    check('mutant caught: a component that shows a moved sentence through t() without calling useI18n() (ReplacementConfirm)', unsubscribed.length > 0);
  } catch (e) {
    check('mutant could be built: ReplacementConfirm without useI18n()', false, e instanceof Error ? e.message : String(e));
  }
}

// The off-line signing and the upgrade.
await mutant('one word of a moved sentence changed in English (coldSign.show, a Button title)', ['screen'], async () => {
  const [from, to] = oneWord('en', 'coldSign.show');
  return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in Spanish (delegation.setCodeWarning, a WarningBox and a longer text)', ['screen'], async () => {
  const [from, to] = oneWord('es', 'delegation.setCodeWarning');
  return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
});
await mutant('one word of a moved sentence changed in English (coldAa.requestCaption, the caption of the request)', ['cold', 'screen'], async () => {
  const [from, to] = oneWord('en', 'coldAa.requestCaption');
  return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
});
await mutant("describeColdAaError's \"Not sent\" title in the active language (t) instead of English, as the screen keeps and shows it", ['cold'], async () =>
  renderEnv(await mutantEnv({ [CA]: [["const notSentTitle = (): string => translateIn('en', 'sessions.notSent');", "const notSentTitle = (): string => t('sessions.notSent');"]] })));
await mutant("coldAaQrPartCaption's single caption in the active language (t) instead of English, which PayloadQr translates", ['cold'], async () =>
  renderEnv(await mutantEnv({ [CA]: [[": translateIn('en', 'coldAa.requestCaption');", ": t('coldAa.requestCaption');"]] })));
try {
  const loaded = await keptLoadedInSpanish({ [CS]: [["export const COLD_SIGN_QR_TOO_LARGE = translateIn('en', 'coldSign.tooLarge');", "export const COLD_SIGN_QR_TOO_LARGE = t('coldSign.tooLarge');"]] });
  check('mutant caught: the kept COLD_SIGN_QR_TOO_LARGE made with t() is Spanish when its module is loaded with the app in Spanish',
    loaded.COLD_SIGN_QR_TOO_LARGE !== before.constants.COLD_SIGN_QR_TOO_LARGE.en);
} catch (e) {
  check('mutant could be built: the kept constant made with t()', false, e instanceof Error ? e.message : String(e));
}
try {
  const anchor = 'export function coldAaVerifiedLine(owner: string): string {';
  const env = await mutantEnv({ [CA]: [[anchor, `export const COLD_AA_SUBMIT_BUTTON = 'Submit to the bundler';\n\n${anchor}`]] });
  const outside = exportedOutsideKept({ ...MODULES, [CA]: env.ca });
  check('mutant caught: a moved constant exported again under a name outside the kept list (COLD_AA_SUBMIT_BUTTON)', outside.includes(`${CA} COLD_AA_SUBMIT_BUTTON`), outside.join(', '));
} catch (e) {
  check('mutant could be built: a moved constant exported again', false, e instanceof Error ? e.message : String(e));
}
{
  const CSV = 'src/screens/ColdSignViews.tsx';
  const text = appSource.text(CSV);
  const keyed = "{t('coldSign.tooLarge')}";
  try {
    if (!text.includes(keyed)) throw new Error(`mutation anchor not found in ${CSV}: ${keyed}`);
    const q = createSourceQuery({ overlay: { [CSV]: text.replace(keyed, '<T>{COLD_SIGN_QR_TOO_LARGE}</T>') } });
    const named = namedInSrc(q);
    check('mutant caught: a screen showing the kept constant by its name instead of the key', named.includes(`${CSV} COLD_SIGN_QR_TOO_LARGE`), named.join(', '));
  } catch (e) {
    check('mutant could be built: a screen naming the kept constant', false, e instanceof Error ? e.message : String(e));
  }
}
{
  const CSS = 'src/screens/ColdSignScreen.tsx';
  const text = appSource.text(CSS);
  const aaWarning = "<WarningBox>{t('coldAa.checkOnSigner')}</WarningBox>";
  await mutant("the smart-account request shows the regular request's warning to check on the signer", ['screen'], async () => {
    if (!text.includes(aaWarning)) throw new Error(`mutation anchor not found in ${CSS}: ${aaWarning}`);
    return renderEnv(REAL, createSourceQuery({ overlay: { [CSS]: text.replace(aaWarning, "<WarningBox>{t('coldSign.checkOnSigner')}</WarningBox>") } }));
  });
  const regularWarning = "<WarningBox>{t('coldSign.checkOnSigner')}</WarningBox>";
  await mutant('a sentence moved from its WarningBox into a plain Text (another receiver)', ['screen'], async () => {
    if (!text.includes(regularWarning)) throw new Error(`mutation anchor not found in ${CSS}: ${regularWarning}`);
    return renderEnv(REAL, createSourceQuery({ overlay: { [CSS]: text.replace(regularWarning, "<Text>{t('coldSign.checkOnSigner')}</Text>") } }));
  });
}
{
  const UAS = 'src/screens/UpgradeAccountScreen.tsx';
  const text = appSource.text(UAS);
  const pick = "{upgrade ? t('upgrade.noSimulation.upgrade') : t('upgrade.noSimulation.revoke')}";
  await mutant("the revocation's confirm shows the upgrade's no-simulation sentence", ['screen'], async () => {
    if (!text.includes(pick)) throw new Error(`mutation anchor not found in ${UAS}: ${pick}`);
    return renderEnv(REAL, createSourceQuery({ overlay: { [UAS]: text.replace(pick, "{upgrade ? t('upgrade.noSimulation.upgrade') : t('upgrade.noSimulation.upgrade')}") } }));
  });
  // Each: [the file mutated, the mutant's name, the text replaced, its replacement, the file whose places must then be found unsubscribed].
  const CNS = 'src/screens/settings/CustomNetworksSection.tsx';
  const subscriptionMutants = [
    [UAS, 'UpgradeAccountScreen without its useI18n() call', 'export function UpgradeAccountScreen({ navigation }: Props) {\n  useI18n();\n', 'export function UpgradeAccountScreen({ navigation }: Props) {\n', UAS],
    ['src/screens/HomeScreen.tsx', "HomeScreen (whose render helpers cardLink and renderChainCard show Home's hint) without its useI18n() call", '  // Localisation (phase 22 item 6): Home re-renders when the language changes.\n  useI18n();\n', '', 'src/screens/HomeScreen.tsx'],
    [CNS, 'CustomNetworksSection without its useFieldLabels() call, the hook through which it re-renders', '  const theme = useTheme();\n  const fieldLabel = useFieldLabels();', '  const theme = useTheme();\n  const fieldLabel = fieldLabelsOf();', CNS],
    ['src/ui/field-labels.tsx', 'useFieldLabels no longer calling useI18n() (so CustomNetworksSection, which calls it, is not re-rendered)', '  const { language } = useI18n();\n', "  const language = 'en';\n", CNS],
    ['src/screens/PriceAlertsScreen.tsx', 'PriceAlertsScreen without its useI18n() call', 'export function PriceAlertsScreen(_props: Props) {\n  useI18n();\n', 'export function PriceAlertsScreen(_props: Props) {\n', 'src/screens/PriceAlertsScreen.tsx'],
  ];
  for (const [rel, what, from, to, shownIn] of subscriptionMutants) {
    try {
      const src = appSource.text(rel);
      if (!src.includes(from)) throw new Error(`mutation anchor not found in ${rel}: ${from.trim()}`);
      const q = createSourceQuery({ overlay: { [rel]: src.replace(from, to) } });
      const unsubscribed = unsubscribedSites(displaySites(q), q).filter((s) => s.rel === shownIn);
      check(`mutant caught: ${what}`, unsubscribed.length > 0);
    } catch (e) {
      check(`mutant could be built: ${what}`, false, e instanceof Error ? e.message : String(e));
    }
  }
}

// What leaves the screen, or is handed on, in English.
{
  const withT = (rel, from, to) => [
    [from, to],
    ...(rel === NT ? [["import { translateIn } from '../i18n/index.ts';", "import { t, translateIn } from '../i18n/index.ts';"]] : []),
  ];
  const leavingMutants = [
    ['the reminder of a due recurring payment in the active language (t) instead of English', ['leaving', 'shown'],
      { [NT]: withT(NT, "    title: translateIn('en', 'inbox.recurringDue.title'),\n    body: translateIn('en', 'inbox.recurringDue.body'),", "    title: t('inbox.recurringDue.title'),\n    body: t('inbox.recurringDue.body'),") }],
    ['the alert of a takeover attempt in the active language (t) instead of English (the notification and its inbox entry)', ['leaving', 'shown'],
      { [NT]: withT(NT, "    title: translateIn('en', 'inbox.takeover.title'),", "    title: t('inbox.takeover.title'),") }],
    ['the notification of a price alert in the active language (t) instead of English', ['leaving'],
      { [NT]: withT(NT, "    body: translateIn('en', 'inbox.priceAlert.body'),", "    body: t('inbox.priceAlert.body'),") }],
    ["the banner's inbox entry titled in the active language (t) instead of English", ['leaving', 'shown'],
      { [NT]: withT(NT, "    title: translateIn('en', swap ? 'inbox.swapDue.title' : 'inbox.recurringDue.title'),", "    title: t(swap ? 'inbox.swapDue.title' : 'inbox.recurringDue.title'),") }],
    ['the status of a blocked permission in the active language (t) instead of English', ['leaving'],
      { [NT]: withT(NT, "      return translateIn('en', 'settings.notifications.denied');", "      return t('settings.notifications.denied');") }],
    ["notificationsLimitsNote gives iOS the Android note and Android the iOS note", ['leaving', 'shown'],
      { [NT]: [["platform === 'ios' ? 'settings.notifications.limitsIos' : 'settings.notifications.limits'", "platform === 'ios' ? 'settings.notifications.limits' : 'settings.notifications.limitsIos'"]] }],
    ["inboxScheduledNote gives iOS the Android note and Android the iOS note", ['leaving', 'shown'],
      { [IB]: [["platform === 'ios' ? 'inbox.scheduledNoteIos' : 'inbox.scheduledNote'", "platform === 'ios' ? 'inbox.scheduledNote' : 'inbox.scheduledNoteIos'"]] }],
    ['the refusal of a damaged price-alert list in the active language (t) instead of English (the error and the restore failure)', ['leaving'],
      { [PA]: [["  return translateIn('en', 'priceAlerts.damaged');", "  return t('priceAlerts.damaged');"]] }],
    ['the refusal of an unreadable list of custom networks in the active language (t) instead of English', ['leaving'],
      { [CN]: [["  return translateIn('en', 'settings.custom.readOnly');", "  return t('settings.custom.readOnly');"]] }],
    ["the message after a key is imported with its clipboard warning in the active language (t) instead of English", ['leaving'],
      { [IK]: [["${translateIn('en', 'importKey.clipboardNote')}", "${t('importKey.clipboardNote')}"]] }],
  ];
  for (const [label, sections, files] of leavingMutants) {
    let caughtByRule = null;
    await mutant(label, sections, async () => {
      const rows = await renderEnv(await mutantEnv(files));
      caughtByRule = englishWhateverTheLanguage(rows).differing.length > 0;
      return rows;
    });
    if (label.includes('(t) instead of English')) check(`…and caught by the rule that what leaves is the same English in both languages: ${label}`, caughtByRule === true);
  }
  await mutant('one word of a stored sentence changed in English (inbox.takeover.body)', ['leaving', 'shown'], async () => {
    const [from, to] = oneWord('en', 'inbox.takeover.body');
    return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in Spanish (inbox.intro)', ['screen'], async () => {
    const [from, to] = oneWord('es', 'inbox.intro');
    return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in English (importKey.warning, a WarningBox on the import screen)', ['screen'], async () => {
    const [from, to] = oneWord('en', 'importKey.warning');
    return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
  });
}

// The multi-signature, bridge and watch-only modules: what they hand on in
// English, and one word of one sentence of each.
{
  const englishMutants = [
    ["the refusal of a write to a damaged multisig list in the active language (t) instead of English (the error and the restore failure)", ['leaving'],
      { [MS]: [["  return translateIn('en', 'multisig.storeDamaged');", "  return t('multisig.storeDamaged');"]] }],
    ["the bridge's failed-operation detail in the active language (t) instead of English (a status detail that is stored)", ['leaving'],
      { [BR]: [["  const reverted = translateIn('en', 'bridge.userop.reverted');", "  const reverted = t('bridge.userop.reverted');"]] }],
    ["the bridge's amount placeholder in the active language (t) instead of English", ['leaving'],
      { [BR]: [["  return translateIn('en', asset === 'usdc' ? 'bridge.amount.placeholderUsdc' : 'bridge.amount.placeholder');", "  return t(asset === 'usdc' ? 'bridge.amount.placeholderUsdc' : 'bridge.amount.placeholder');"]] }],
  ];
  for (const [label, sections, files] of englishMutants) {
    let caughtByRule = null;
    await mutant(label, sections, async () => {
      const rows = await renderEnv(await mutantEnv(files));
      caughtByRule = englishWhateverTheLanguage(rows).differing.length > 0;
      return rows;
    });
    check(`…and caught by the rule that what leaves is the same English in both languages: ${label}`, caughtByRule === true);
  }
  await mutant('one word of a moved sentence changed in English (multisig.config.singleSigner, the refusal of a set where one signer can act alone)', ['leaving'], async () => {
    const [from, to] = oneWord('en', 'multisig.config.singleSigner');
    return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in Spanish (bridge.userop.notIncluded, a stored status detail shown by bridgeStatusSentence)', ['shown'], async () => {
    const [from, to] = oneWord('es', 'bridge.userop.notIncluded');
    return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in Spanish (accounts.watch.intro, Settings → Accounts before an address is watched)', ['screen'], async () => {
    const [from, to] = oneWord('es', 'accounts.watch.intro');
    return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
  });
}

// The screens of this move.
{
  /** Tree with `rel` changed by each [from, to] pair in turn (an anchor not found is an error). */
  const overlaid = (rel, ...pairs) => {
    let src = appSource.text(rel);
    for (let i = 0; i < pairs.length; i += 2) {
      if (!src.includes(pairs[i])) throw new Error(`mutation anchor not found in ${rel}: ${pairs[i]}`);
      src = src.replace(pairs[i], pairs[i + 1]);
    }
    return createSourceQuery({ overlay: { [rel]: src } });
  };
  // Settings → Accounts re-renders on a change of language only through its
  // useFieldLabels() call; the two mutants below take that call out as well,
  // so that the section subscribes to nothing.
  const ACS_HOOK = ['  const fieldLabel = useFieldLabels();\n', '  const fieldLabel = fieldLabelsOf();\n'];
  const IBX = 'src/screens/InboxScreen.tsx';
  const ASW = 'src/components/AccountSwitcher.tsx';
  const ACS = 'src/components/AccountsSection.tsx';
  await mutant('the Inbox shows the PIN note when the lock is a passphrase', ['screen'], async () =>
    renderEnv(REAL, overlaid(IBX, "{inboxLockKind === 'phr' ? t('inbox.passphraseNote') : t('inbox.pinNote')}", "{inboxLockKind === 'phr' ? t('inbox.pinNote') : t('inbox.passphraseNote')}")));
  await mutant("the account switcher's alert title through t() (Spanish with the app in Spanish, where it was English)", ['screen'], async () =>
    renderEnv(REAL, overlaid(ASW, "Alert.alert(translateIn('en', 'accounts.importedWas'), sameKey)", "Alert.alert(t('accounts.importedWas'), sameKey)")));
  await mutant("the Activity row's loading label through t() (spoken in Spanish with the app in Spanish, where it was English)", ['screen'], async () =>
    renderEnv(REAL, overlaid('src/screens/ActivityScreen.tsx', "loadingLabel: translateIn('en', 'activity.row.loading')", "loadingLabel: t('activity.row.loading')")));
  const rules = [
    ['English at a place not listed (the Inbox shows its empty note with translateIn(\'en\'))', () => {
      const q = overlaid(IBX, "{t('inbox.empty')}", "{translateIn('en', 'inbox.empty')}");
      return otherFormSites(displaySites(q)).some((s) => s.rel === IBX && s.key === 'inbox.empty');
    }],
    ['a listed English place gone (the account switcher shows its alert title through t())', () => {
      const q = overlaid(ASW, "Alert.alert(translateIn('en', 'accounts.importedWas'), sameKey)", "Alert.alert(t('accounts.importedWas'), sameKey)");
      return displaySites(q).filter((s) => s.form === 'english' && englishPlace(s) === `${ASW} › add › accounts.importedWas`).length !== 1;
    }],
    // The four places below show the same text through t() as through the
    // English they keep, in the language active when they are made; only the
    // rule of the listed places tells them apart.
    ...[
      [ASW, 'add', 'accounts.watchedWas', "Alert.alert(translateIn('en', 'accounts.watchedWas'), watched)", "Alert.alert(t('accounts.watchedWas'), watched)"],
      [ASW, 'AccountSwitcher', 'switcher.scroll.moreBelow', "message: translateIn('en', 'switcher.scroll.moreBelow'),", "message: t('switcher.scroll.moreBelow'),"],
    ].map(([rel, within, key, from, to]) => [`a listed English place gone (${rel} › ${within} hands on ${key} through t())`, () => {
      const q = overlaid(rel, from, to);
      return displaySites(q).filter((s) => s.form === 'english' && englishPlace(s) === `${rel} › ${within} › ${key}`).length !== 1;
    }]),
    ['Settings → Accounts, made to call neither useI18n() nor useFieldLabels(), shows a moved sentence through t() in its render', () => {
      const q = overlaid(ACS, ...ACS_HOOK, `<Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Accounts</T></Text>`,
        `<Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('accounts.removeImported.title')}</Text>`);
      return unsubscribedSites(displaySites(q), q).some((s) => s.rel === ACS);
    }],
    ['Settings → Accounts, made to call neither useI18n() nor useFieldLabels(), opens an alert with a moved sentence from its render, not from a handler', () => {
      const anchor = 'export function AccountsSection({ onImportKey }: { onImportKey: () => void }) {\n';
      const q = overlaid(ACS, ...ACS_HOOK, anchor, `${anchor}  if (onImportKey === null) Alert.alert(t('accounts.importedWas'), '');\n`);
      return unsubscribedSites(displaySites(q), q).some((s) => s.rel === ACS && s.key === 'accounts.importedWas');
    }],
  ];
  for (const [label, caught] of rules) {
    try {
      check(`mutant caught: ${label}`, caught() === true);
    } catch (e) {
      check(`mutant could be built: ${label}`, false, e instanceof Error ? e.message : String(e));
    }
  }
  // The listed places whose code moved to a screen's flow hook, by behaviour: the hook hands on the sentence
  // through t() instead, and the listed place no longer holds.
  for (const [place, label, HOOK, from, to] of [
    [BRIDGE_REVERTED_PLACE, 'a listed English place gone (src/screens/BridgeScreen.tsx › onAaSend hands on bridge.userop.reverted through t())',
      'src/screens/bridge/useBridgeFlow.ts', "translateIn('en', 'bridge.userop.reverted')", "t('bridge.userop.reverted')"],
    [MULTISIG_SIGNER_PLACE, 'a listed English place gone (src/screens/MultisigScreen.tsx › onReviewCreate hands on multisig.phraseSignerOnly through t())',
      'src/screens/multisig/useMultisigFlow.ts', "setError(translateIn('en', 'multisig.phraseSignerOnly'))", "setError(t('multisig.phraseSignerOnly'))"],
  ]) {
    const text = appSource.text(HOOK);
    if (text.split(from).length - 1 !== 1) check(`mutant could be built: ${label}`, false, `mutation anchor not found once in ${HOOK}: ${from}`);
    else {
      const problem = await movedPlaceProblem(place, { [HOOK]: text.replace(from, to) });
      check(`mutant caught: ${label}`, problem !== '' && !problem.includes('did not run'), problem);
    }
  }
}

// The recovery, inheritance, approvals and spending-limit modules: what they
// hand on in English, the sentence recovery.ts makes when it loads, the file
// that keeps a constant of its own under a moved name, and one word of one
// sentence of each module.
{
  const englishMutants = [
    ["the spending check's title when the limits cannot be read in the active language (t) instead of English", ['leaving'],
      { [SP]: [["title: translateIn('en', 'limits.unreadable.title')", "title: t('limits.unreadable.title')"]] }],
    ["the spending check's over-limit title in the active language (t) instead of English", ['leaving'],
      { [SP]: [["    title: translateIn('en', 'limits.blockTitle'),", "    title: t('limits.blockTitle'),"]] }],
    ["the spending check's note on amounts read only from the transaction in the active language (t) instead of English", ['leaving'],
      { [SP]: [["fromCalls.unreadable ? translateIn('en', 'limits.quoteBasis') : null", "fromCalls.unreadable ? t('limits.quoteBasis') : null"]] }],
    ["the refusal of inheritance outside a test network in the active language (t) instead of English", ['leaving'],
      { [IH]: [["throw new Error(translateIn('en', 'inherit.testnetOnly'));", "throw new Error(t('inherit.testnetOnly'));"]] }],
  ];
  for (const [label, sections, files] of englishMutants) {
    let caughtByRule = null;
    await mutant(label, sections, async () => {
      const rows = await renderEnv(await mutantEnv(files));
      caughtByRule = englishWhateverTheLanguage(rows).differing.length > 0;
      return rows;
    });
    check(`…and caught by the rule that what leaves is the same English in both languages: ${label}`, caughtByRule === true);
  }

  // The file that keeps a constant of its own under a moved name.
  const ownBad = [...OWN_NAMES].filter(([place, why]) => {
    const [rel, name] = place.split(' ');
    return !declaresOwn(appSource, rel, name) || why.length < 20;
  }).map(([place]) => place);
  check(`each of the ${OWN_NAMES.size} file(s) listed as keeping a constant of its own under a moved name declares it itself and imports nothing under it, with the reason`,
    ownBad.length === 0, ownBad.join(', '));
  try {
    const HI = 'src/wallet/history.ts';
    const src = appSource.text(HI);
    const q = createSourceQuery({ overlay: { [HI]: `import { NO_ENDPOINT_NOTE } from './approvals.ts';\n${src}` } });
    check('mutant caught: history.ts importing the moved NO_ENDPOINT_NOTE from approvals.ts is a file naming a moved constant', namedInSrc(q).includes(`${HI} NO_ENDPOINT_NOTE`));
  } catch (e) {
    check('mutant could be built: history.ts importing the moved NO_ENDPOINT_NOTE', false, e instanceof Error ? e.message : String(e));
  }

  // One word of one sentence of each module.
  await mutant('one word of a moved sentence changed in Spanish (recovery.tradeOff, the guardians trade-off on Guardians and in the exposure warning)', ['screen'], async () => {
    const [from, to] = oneWord('es', 'recovery.tradeOff');
    return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in English (inherit.testnetOnly, the refusal outside a test network and the Inheritance warning)', ['leaving', 'screen'], async () => {
    const [from, to] = oneWord('en', 'inherit.testnetOnly');
    return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in Spanish (approvals.revokeErc20Note, the revoke confirmation of a token approval)', ['screen'], async () => {
    const [from, to] = oneWord('es', 'approvals.revokeErc20Note');
    return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in English (limits.unreadable.message, what a spending check hands on when the limits cannot be read)', ['leaving'], async () => {
    const [from, to] = oneWord('en', 'limits.unreadable.message');
    return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
  });

  // The screens of this move: the listed English place, and the component that now subscribes.
  try {
    const GS = 'src/screens/GuardiansScreen.tsx';
    const text = appSource.text(GS);
    const from = "setFormError(translateIn('en', 'guardians.mainnetCondition'));";
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${GS}: ${from}`);
    const q = createSourceQuery({ overlay: { [GS]: text.replace(from, "setFormError(t('guardians.mainnetCondition'));") } });
    check(`mutant caught: a listed English place gone (${GS} › onReview hands on guardians.mainnetCondition through t())`,
      displaySites(q).filter((s) => s.form === 'english' && englishPlace(s) === `${GS} › onReview › guardians.mainnetCondition`).length !== 1);
  } catch (e) {
    check('mutant could be built: the Guardians form error through t()', false, e instanceof Error ? e.message : String(e));
  }
  // A key shown at two places of one screen: changing one of them is a changed row.
  await mutant("the first of the Bridge screen's two read-only warnings shows the records note instead", ['screen'], async () => {
    const BS = 'src/screens/BridgeScreen.tsx';
    const text = appSource.text(BS);
    const box = "<WarningBox>{t('bridge.records.readOnly')}</WarningBox>";
    if (text.split(box).length - 1 !== 2) throw new Error(`mutation anchor not found twice in ${BS}: ${box}`);
    return renderEnv(REAL, createSourceQuery({ overlay: { [BS]: text.replace(box, "<WarningBox>{t('bridge.records.note')}</WarningBox>") } }));
  });
  try {
    const RV = 'src/components/RecoveryViews.tsx';
    const text = appSource.text(RV);
    const from = '  // Re-renders on a change of language: the trade-off sentence below is read from the string table by key.\n  useI18n();\n';
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${RV}: the useI18n() call of GuardianExposureWarning`);
    const q = createSourceQuery({ overlay: { [RV]: text.replace(from, '') } });
    check('mutant caught: GuardianExposureWarning without its useI18n() call', unsubscribedSites(displaySites(q), q).some((s) => s.rel === RV && s.within === 'GuardianExposureWarning'));
  } catch (e) {
    check('mutant could be built: GuardianExposureWarning without useI18n()', false, e instanceof Error ? e.message : String(e));
  }
}

// The recurring payment, recurring swap, subscription and balance preview
// modules: what they hand on in English, the constant kept because documents
// name it, one word of one sentence of each module, and the places on the
// screens that changed form.
{
  const englishMutants = [
    ["the not-ready reason of a recurring payment whose key is gone in the active language (t) instead of English", ['leaving'],
      { [RE]: [["reason: translateIn('en', 'recurring.key.goneNow')", "reason: t('recurring.key.goneNow')"]] }],
    ["the not-ready reason of a recurring swap whose key is gone in the active language (t) instead of English", ['leaving'],
      { [RE]: [["reason: translateIn('en', 'dca.key.goneNow')", "reason: t('dca.key.goneNow')"]] }],
    ["the prompts sentence at the end of a recurring payment's confirmation in the active language (t) instead of English", ['leaving'],
      { [RE]: [["${translateIn('en', 'sessions.recurring.payPrompt')}", "${t('sessions.recurring.payPrompt')}"]] }],
    ["the prompts sentence at the end of a recurring swap's confirmation in the active language (t) instead of English", ['leaving'],
      { [DC]: [["${translateIn('en', 'dca.confirmEach')}", "${t('dca.confirmEach')}"]] }],
    ["the balance preview's note with no endpoint in the active language (t) instead of English", ['leaving'],
      { [SI]: [["note: translateIn('en', 'preview.noEndpoint')", "note: t('preview.noEndpoint')"]] }],
    ["the balance preview's note on an unsupported or unreadable answer in the active language (t) instead of English", ['leaving'],
      { [SI]: [["note: translateIn('en', error.reason === 'method-not-found' ? 'preview.unsupported' : 'preview.malformed')", "note: t(error.reason === 'method-not-found' ? 'preview.unsupported' : 'preview.malformed')"]] }],
  ];
  for (const [label, sections, files] of englishMutants) {
    let caughtByRule = null;
    await mutant(label, sections, async () => {
      const rows = await renderEnv(await mutantEnv(files));
      caughtByRule = englishWhateverTheLanguage(rows).differing.length > 0;
      return rows;
    });
    check(`…and caught by the rule that what leaves is the same English in both languages: ${label}`, caughtByRule === true);
  }

  try {
    const loaded = await keptLoadedInSpanish({ [SU]: [["export const SUBSCRIPTION_KEY_WARNING = translateIn('en', 'sessions.subscription.keyWarning');", "export const SUBSCRIPTION_KEY_WARNING = t('sessions.subscription.keyWarning');"]] });
    check('mutant caught: the kept SUBSCRIPTION_KEY_WARNING made with t() is Spanish when its module is loaded with the app in Spanish',
      loaded.SUBSCRIPTION_KEY_WARNING !== before.constants.SUBSCRIPTION_KEY_WARNING.en);
  } catch (e) {
    check('mutant could be built: the kept SUBSCRIPTION_KEY_WARNING made with t()', false, e instanceof Error ? e.message : String(e));
  }

  // One word of one sentence of each module.
  await mutant('one word of a moved sentence changed in English (recurring.key.goneNow, the not-ready reason and the card of a recurring payment whose key is gone)', ['leaving', 'shown'], async () => {
    const [from, to] = oneWord('en', 'recurring.key.goneNow');
    return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in Spanish (dca.whileOpen, the recurring swap form and review)', ['screen'], async () => {
    const [from, to] = oneWord('es', 'dca.whileOpen');
    return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in Spanish (subscriptionKey.status.expiredStillHere, the key status of a subscription that expired before handover)', ['shown'], async () => {
    const [from, to] = oneWord('es', 'subscriptionKey.status.expiredStillHere');
    return renderEnv(await mutantEnv({ 'src/i18n/es.ts': [[from, to]] }));
  });
  await mutant('one word of a moved sentence changed in English (preview.malformed, the balance preview state and its note)', ['leaving', 'shown'], async () => {
    const [from, to] = oneWord('en', 'preview.malformed');
    return renderEnv(await mutantEnv({ 'src/i18n/en.ts': [[from, to]] }));
  });

  // The screens of this move.
  const SS = 'src/screens/SessionsScreen.tsx';
  const overlaySessions = (from, to) => {
    const text = appSource.text(SS);
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${SS}: ${from}`);
    return createSourceQuery({ overlay: { [SS]: text.replace(from, to) } });
  };
  try {
    const q = overlaySessions("`\\n\\n${translateIn('en', 'sessions.dca.reservation')}`", "`\\n\\n${t('sessions.dca.reservation')}`");
    check(`mutant caught: a listed English place gone (${SS} › onDcaReview hands on sessions.dca.reservation through t())`,
      displaySites(q).filter((s) => s.form === 'english' && englishPlace(s) === `${SS} › onDcaReview › sessions.dca.reservation`).length !== 1);
  } catch (e) {
    check('mutant could be built: the reservation note of the recurring swap form error through t()', false, e instanceof Error ? e.message : String(e));
  }
  await mutant('the review of a subscription shows the recurring payment\'s start sentence (the two branches swapped)', ['screen'], async () =>
    renderEnv(REAL, overlaySessions("{recurring ? t('sessions.recurring.startsWhen') : t('sessions.subscription.startsWhen')}",
      "{recurring ? t('sessions.subscription.startsWhen') : t('sessions.recurring.startsWhen')}")));
  await mutant("the grant review of a subscription names this phone as the key's holder (the two holders swapped)", ['screen'], async () =>
    renderEnv(REAL, overlaySessions("sessionKeyHolder={recurring ? t('sessions.holder.phoneOnly') : t('sessions.holder.merchant')}",
      "sessionKeyHolder={recurring ? t('sessions.holder.merchant') : t('sessions.holder.phoneOnly')}")));
  await mutant("the Sessions screen's own Row hands its label on without localizing it (another receiver)", ['screen'], async () =>
    renderEnv(REAL, overlaySessions('label={localized(label)}', 'label={label}')));
  try {
    const BP = 'src/components/BalanceChangePreview.tsx';
    const text = appSource.text(BP);
    const from = '  const theme = useTheme();\n  useI18n();\n  const { hideAmounts';
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${BP}: the useI18n() call of BalanceChangePreview`);
    const q = createSourceQuery({ overlay: { [BP]: text.replace(from, '  const theme = useTheme();\n  const { hideAmounts') } });
    check('mutant caught: BalanceChangePreview without its useI18n() call', unsubscribedSites(displaySites(q), q).some((s) => s.rel === BP && s.within === 'BalanceChangePreview'));
  } catch (e) {
    check('mutant could be built: BalanceChangePreview without useI18n()', false, e instanceof Error ? e.message : String(e));
  }
}

// The network, endpoint, readiness, account, names, history, passkey,
// portfolio, risk, screen-protection, send, session, Solana-token, token-fee
// and token modules: what they hand on in English, the constants kept because
// documents name them, one word of one sentence of each module, and the
// places on the screens that changed form.
{
  const englishMutants = [
    ["describeNetworkFailure's detail for a read that got no answer in the active language (t) instead of English", ['leaving'],
      { [EP]: [["      detail: translateIn('en', 'network.failure.noAnswerSentence'),", "      detail: t('network.failure.noAnswerSentence'),"]] }],
    ["describeNetworkFailure's detail for an answer with no readable text in the active language (t) instead of English", ['leaving'],
      { [EP]: [["technical === '' ? translateIn('en', 'network.failure.endpointErrorAnswer') : technical", "technical === '' ? t('network.failure.endpointErrorAnswer') : technical"]] }],
    ["the refusal of a plain-http endpoint that is not on this phone in the active language (t) instead of English", ['leaving'],
      { [EU]: [["import { translateIn } from '../i18n/index.ts';", "import { t, translateIn } from '../i18n/index.ts';"],
        ["  if (scheme === 'http' && !LOOPBACK_HOSTS.includes(host)) {\n    throw new Error(translateIn('en', 'settings.insecureEndpoint'));", "  if (scheme === 'http' && !LOOPBACK_HOSTS.includes(host)) {\n    throw new Error(t('settings.insecureEndpoint'));"]] }],
    ["readinessDisplayReason's clause for this phone in the active language (t) instead of English", ['leaving'],
      { [RD]: [["import { translateIn } from '../i18n/index.ts';", "import { t, translateIn } from '../i18n/index.ts';"],
        ["    .split(translateIn('en', 'readiness.blockers'))", "    .split(t('readiness.blockers'))"]] }],
    ["passkeyGate's refusal without the native module in the active language (t) instead of English", ['leaving'],
      { [PK]: [["reason: translateIn('en', 'passkey.gate.expoGoNoModule') }", "reason: t('passkey.gate.expoGoNoModule') }"]] }],
    ["describeSessionError's sentence for a step that got no answer in the active language (t) instead of English", ['leaving'],
      { [SE]: [["`${translateIn('en', 'network.failure.noAnswerSentence')} Nothing", "`${t('network.failure.noAnswerSentence')} Nothing"]] }],
    ["describeRecurringPaymentError's sentence for a status that could not be read in the active language (t) instead of English", ['leaving'],
      { [RE]: [["`${translateIn('en', 'network.failure.noAnswerSentence')} ${RECURRING_NOT_SENT_SENTENCE}`, unreachableTechnical(", "`${t('network.failure.noAnswerSentence')} ${RECURRING_NOT_SENT_SENTENCE}`, unreachableTechnical("]] }],
    ["describeDcaSwapError's sentence for a status that could not be read in the active language (t) instead of English", ['leaving'],
      { [DC]: [["`${translateIn('en', 'network.failure.noAnswerSentence')} ${DCA_NOT_SENT_SENTENCE}`, m ?", "`${t('network.failure.noAnswerSentence')} ${DCA_NOT_SENT_SENTENCE}`, m ?"]] }],
  ];
  for (const [label, sections, files] of englishMutants) {
    let caughtByRule = null;
    await mutant(label, sections, async () => {
      const rows = await renderEnv(await mutantEnv(files));
      caughtByRule = englishWhateverTheLanguage(rows).differing.length > 0;
      return rows;
    });
    check(`…and caught by the rule that what leaves is the same English in both languages: ${label}`, caughtByRule === true);
  }

  // Each constant kept for a document, made with t() instead: Spanish when its module is loaded with the app in Spanish.
  const keptMutants = [
    [AI, 'IMPORTED_KEY_NOT_BACKED_UP', "import { translateIn } from '../i18n/index.ts';", "import { t, translateIn } from '../i18n/index.ts';",
      "export const IMPORTED_KEY_NOT_BACKED_UP = translateIn('en', 'notice.importedKey');", "export const IMPORTED_KEY_NOT_BACKED_UP = t('notice.importedKey');"],
    [PK, 'PASSKEY_GATE_NOTE_NO_RP_ID', null, null,
      "export const PASSKEY_GATE_NOTE_NO_RP_ID = translateIn('en', 'passkey.gate.rpIdUnset');", "export const PASSKEY_GATE_NOTE_NO_RP_ID = t('passkey.gate.rpIdUnset');"],
    [PK, 'PASSKEY_SELF_CALL_RISK', null, null,
      "export const PASSKEY_SELF_CALL_RISK = translateIn('en', 'settings.passkey.risk');", "export const PASSKEY_SELF_CALL_RISK = t('settings.passkey.risk');"],
    [SE, 'ERC7715_LIMITATION_NOTE', null, null,
      "export const ERC7715_LIMITATION_NOTE = translateIn('en', 'wc.perm.erc7715Note');", "export const ERC7715_LIMITATION_NOTE = t('wc.perm.erc7715Note');"],
    [SE, 'SESSIONS_WIPE_WARNING', null, null,
      "export const SESSIONS_WIPE_WARNING = translateIn('en', 'sessions.wipeWarning');", "export const SESSIONS_WIPE_WARNING = t('sessions.wipeWarning');"],
    [TK, 'REBASING_TOKEN_NOTE', null, null,
      "export const REBASING_TOKEN_NOTE = translateIn('en', 'home.rebasing');", "export const REBASING_TOKEN_NOTE = t('home.rebasing');"],
  ];
  for (const [rel, name, importFrom, importTo, from, to] of keptMutants) {
    try {
      const loaded = await keptLoadedInSpanish({ [rel]: [...(importFrom ? [[importFrom, importTo]] : []), [from, to]] });
      check(`mutant caught: the kept ${name} made with t() is Spanish when its module is loaded with the app in Spanish`, loaded[name] !== before.constants[name].en);
    } catch (e) {
      check(`mutant could be built: the kept ${name} made with t()`, false, e instanceof Error ? e.message : String(e));
    }
  }

  // One word of one sentence of each module.
  const words = [
    ['en', 'network.failure.noAnswerSentence', 'what a failed network read and the session, recurring payment and recurring swap errors hand on', ['leaving', 'shown']],
    ['es', 'settings.insecureEndpoint', 'the https rule under the Settings endpoint fields', ['screen']],
    ['es', 'multisig.unverifiedNetwork', 'the Multisig screen on a network whose contracts are not verified', ['screen']],
    ['en', 'readiness.blockers.unprotected', 'the readiness reason on a phone whose phrase is not protected', ['leaving']],
    ['es', 'home.noChain.watchOnly', "Home's and Receive's other chains for a watch-only address", ['screen']],
    ['es', 'send.recipient.namesHint', 'the line and the field hint under the Send recipient', ['screen']],
    ['en', 'activity.loadMoreRetry', "Activity's retry footer and its spoken label", ['screen']],
    ['en', 'passkey.gate.expoGoNoModule', "passkeyGate's refusal without the native module", ['leaving', 'shown']],
    ['es', 'portfolio.watched.title', "the Portfolio's heading over watched addresses", ['screen']],
    ['es', 'settings.screenProtection.always', 'the always-on note of Settings → Privacy', ['screen']],
    ['es', 'send.minimumFeeRehearsal.warning', 'the warning on a minimum-fee rehearsal quote', ['screen']],
    ['es', 'sessions.installMode', 'the install note of the Sessions, recurring swap and connected-app screens', ['screen']],
    ['es', 'spl.mintInvalid', 'the refusal of a text that is not a mint address', ['shown']],
    ['en', 'home.rebasing', 'the note beside a rebasing token', ['leaving']],
  ];
  for (const [table, key, what, sections] of words) {
    await mutant(`one word of a moved sentence changed in ${table === 'en' ? 'English' : 'Spanish'} (${key}, ${what})`, sections, async () => {
      const [from, to] = oneWord(table, key);
      return renderEnv(await mutantEnv({ [`src/i18n/${table}.ts`]: [[from, to]] }));
    });
  }
  // The risk and token-fee modules read their entries by key at call time, as before the move (their constants were
  // read by no code): a changed word is caught by the rule that each moved key is the constant's sentence.
  for (const [table, key] of [['en', 'risk.age.uncheckedLine'], ['es', 'tokenGas.oracle.baseSepolia']]) {
    try {
      const rel = `src/i18n/${table}.ts`;
      // The source reader takes only a string literal as an entry, so the changed sentence is the entry's literal and
      // the old one stays under another key.
      const sentence = table === 'en' ? enText(key) : esText(key);
      const word = /[A-Za-zÀ-ÿ]{4,}/.exec(sentence)[0];
      const from = `'${key}': `;
      const to = `'${key}': ${JSON.stringify(sentence.replace(word, `${word} ${word}`))},\n  '${key}.wasBeforeTheMutant': `;
      const text = appSource.text(rel);
      if (!text.includes(from)) throw new Error(`mutation anchor not found in ${rel}: ${from}`);
      const q = createSourceQuery({ overlay: { [rel]: text.replace(from, to) } });
      const bad = MOVED.filter((m) => q.catalogText(m.key, table, m.params) !== before.constants[m.name]?.[table]).map((m) => m.key);
      check(`mutant caught: one word of a moved sentence changed in ${table === 'en' ? 'English' : 'Spanish'} (${key}), by the rule that each moved key is the constant's sentence — ${bad.join(', ')}`, bad.includes(key));
    } catch (e) {
      check(`mutant could be built: one word of ${key} changed`, false, e instanceof Error ? e.message : String(e));
    }
  }

  // The screens of this move.
  const overlayOf = (rel, from, to) => {
    const text = appSource.text(rel);
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${rel}: ${from}`);
    return createSourceQuery({ overlay: { [rel]: text.replace(from, to) } });
  };
  const HS = 'src/screens/HomeScreen.tsx';
  await mutant("Home gives a watch-only address's other chains the imported key's sentence", ['screen'], async () =>
    renderEnv(REAL, overlayOf(HS, "sentence={t('home.noChain.watchOnly')}", "sentence={t('home.noChain.imported')}")));
  await mutant("the Portfolio's heading over watched addresses handed to its Section as the key's English (another form)", ['screen'], async () =>
    renderEnv(REAL, overlayOf('src/screens/PortfolioScreen.tsx', "<Section title={t('portfolio.watched.title')}>", "<Section title={translateIn('en', 'portfolio.watched.title')}>")));
  await mutant('the Send recipient hint moved from the hint line into a WarningBox (another receiver)', ['screen'], async () =>
    renderEnv(REAL, overlayOf('src/screens/SendScreen.tsx', "<Text style={[styles.hint, { color: theme.textMuted }]}>{t('send.recipient.namesHint')}</Text>", "<WarningBox>{t('send.recipient.namesHint')}</WarningBox>")));
  const unsubscribed = [
    ['src/components.tsx', 'ImportedKeyNotice', "export function ImportedKeyNotice({ show = true }: { show?: boolean }) {\n  const { t } = useI18n();\n", "export function ImportedKeyNotice({ show = true }: { show?: boolean }) {\n"],
    ['src/components.tsx', 'WatchOnlyNotice', "export function WatchOnlyNotice({ show = true }: { show?: boolean }) {\n  const { t } = useI18n();\n", "export function WatchOnlyNotice({ show = true }: { show?: boolean }) {\n"],
    ['src/components/wc-approval-sheet/PermissionRequestBody.tsx', 'PermissionRequestBody', "  onReject: () => void;\n}) {\n  useI18n();\n  const requested = parsed.grant;\n", "  onReject: () => void;\n}) {\n  const requested = parsed.grant;\n"],
    ['src/screens/settings/NftIndexerSection.tsx', 'NftIndexerSection', "  const { t } = useI18n();\n", ''],
  ];
  for (const [rel, within, from, to] of unsubscribed) {
    try {
      const q = overlayOf(rel, from, to);
      check(`mutant caught: ${within} without its useI18n() call`, unsubscribedSites(displaySites(q), q).some((s) => s.rel === rel && s.within === within));
    } catch (e) {
      check(`mutant could be built: ${within} without useI18n()`, false, e instanceof Error ? e.message : String(e));
    }
  }
}

// The smart-account and WalletConnect modules: what they hand on in English,
// one word of one sentence of each module, and the places on the screens that
// changed form.
{
  const englishMutants = [
    ["kernelDeploymentNote with no bundler in the active language (t) instead of English", ['leaving'],
      { [AW]: [["  if (!bundlerUrl) return translateIn('en', 'aa.kernelNote.noBundler');", "  if (!bundlerUrl) return t('aa.kernelNote.noBundler');"]] }],
    ["kernelDeploymentNote with a bundler in the active language (t) instead of English", ['leaving'],
      { [AW]: [["  return translateIn('en', isAlchemyBundlerUrl(bundlerUrl) ? 'aa.kernelNote.alchemy' : 'aa.kernelNote.neutral');", "  return t(isAlchemyBundlerUrl(bundlerUrl) ? 'aa.kernelNote.alchemy' : 'aa.kernelNote.neutral');"]] }],
    ["smartAccountDeploymentNote of an account not deployed in the active language (t) instead of English", ['leaving'],
      { [AD]: [["import { translateIn } from '../i18n/index.ts';", "import { t, translateIn } from '../i18n/index.ts';"],
        ["  return deployed ? SMART_ACCOUNT_DEPLOYED_NOTE : translateIn('en', 'receive.smart.notDeployed');", "  return deployed ? SMART_ACCOUNT_DEPLOYED_NOTE : t('receive.smart.notDeployed');"]] }],
    ["aaPreviewNote in the active language (t) instead of English", ['leaving'],
      { [AA]: [["  return translateIn('en', batch ? 'preview.aaBatch.note' : 'preview.aaNote');", "  return t(batch ? 'preview.aaBatch.note' : 'preview.aaNote');"]] }],
    ["describeAaError's note on Alchemy's bundler in the active language (t) instead of English", ['leaving'],
      { [AA]: [["          ? `${detail}\\n\\n${translateIn('en', 'aa.kernelNote.alchemy')}`", "          ? `${detail}\\n\\n${t('aa.kernelNote.alchemy')}`"]] }],
    ["wcProjectIdStatusLine in the active language (t) instead of English", ['leaving'],
      { [WCM]: [["import { translateIn } from '../i18n/index.ts';", "import { t, translateIn } from '../i18n/index.ts';"],
        ["  return translateIn('en', setting.source === 'saved' ? 'settings.wc.status.saved' : 'settings.wc.status.builtIn');", "  return t(setting.source === 'saved' ? 'settings.wc.status.saved' : 'settings.wc.status.builtIn');"]] }],
    ["wcSentInboxEvent's line for a dApp whose name is not known in the active language (t) instead of English", ['leaving'],
      { [IB]: [["result.dappName === WC_UNKNOWN_DAPP_NAME ? translateIn('en', 'wc.sent.forUnknown') :", "result.dappName === WC_UNKNOWN_DAPP_NAME ? t('wc.sent.forUnknown') :"]] }],
  ];
  for (const [label, sections, files] of englishMutants) {
    let caughtByRule = null;
    await mutant(label, sections, async () => {
      const rows = await renderEnv(await mutantEnv(files));
      caughtByRule = englishWhateverTheLanguage(rows).differing.length > 0;
      return rows;
    });
    check(`…and caught by the rule that what leaves is the same English in both languages: ${label}`, caughtByRule === true);
  }

  // One word of one sentence of each module.
  const words = [
    ['en', 'aa.kernelNote.neutral', "the deployment note with a bundler other than Alchemy's", ['leaving', 'shown']],
    ['es', 'aa.kernelNote.alchemy', "the note on Alchemy's bundler (Send, Swap, Staking, Bridge, the connected-app sheet)", ['shown', 'screen']],
    ['es', 'receive.smart.notDeployed', 'the line of a smart account not deployed yet', ['shown']],
    ['en', 'preview.aaBatch.note', "the balance preview's note under a batch", ['leaving', 'shown']],
    ['es', 'settings.wc.status.builtIn', 'the status line of the built-in WalletConnect project id', ['shown']],
    ['es', 'settings.wc.clear.message', "the clear control's dialog under the WalletConnect project id", ['screen']],
    ['es', 'aa.deposit.note', 'the EntryPoint deposit note on the smart-account confirm', ['screen']],
    ['es', 'wc.sent.waitingReceipt', "the sent view's line while the receipt is awaited", ['screen']],
    ['es', 'wc.identity.approveAnyway', "the identity banner's switch", ['screen']],
    ['en', 'wc.sent.forUnknown', 'the inbox entry of a dApp whose name is not known', ['leaving', 'shown']],
  ];
  for (const [table, key, what, sections] of words) {
    await mutant(`one word of a moved sentence changed in ${table === 'en' ? 'English' : 'Spanish'} (${key}, ${what})`, sections, async () => {
      const [from, to] = oneWord(table, key);
      return renderEnv(await mutantEnv({ [`src/i18n/${table}.ts`]: [[from, to]] }));
    });
  }

  // The screens of this move.
  const overlayOf = (rel, from, to) => {
    const text = appSource.text(rel);
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${rel}: ${from}`);
    return createSourceQuery({ overlay: { [rel]: text.replace(from, to) } });
  };
  const WCS = 'src/screens/settings/WalletConnectSection.tsx';
  // The connected-app sheet's files that hold the places below.
  const SENT_VIEW = 'src/components/wc-approval-sheet/SentView.tsx';
  const SMART_TX_BODY = 'src/components/wc-approval-sheet/SmartAccountTxBody.tsx';
  const FRAME = 'src/components/wc-approval-sheet/frame.tsx';
  await mutant("the WalletConnect clear control's label asked in the active language (its dialog's button would turn Spanish)", ['screen'], async () =>
    renderEnv(REAL, overlayOf(WCS, "label: translateIn('en', 'settings.wc.clear.label'),", "label: t('settings.wc.clear.label'),")));
  // (A receiver that localizes what it is handed, the dialog's message or the balance preview's note, shows the same
  // whether it is handed t(key) or the key's English; the mutants there change what is asked for.)
  await mutant("the WalletConnect clear control's dialog message asking for the dialog's title (another entry)", ['screen'], async () =>
    renderEnv(REAL, overlayOf(WCS, "confirmMessage: t('settings.wc.clear.message'),", "confirmMessage: t('settings.wc.clear.title'),")));
  await mutant("the off-line signer's smart-account confirm asking for the self-paid sentence in the active language", ['screen'], async () =>
    renderEnv(REAL, overlayOf('src/screens/ColdSignViews.tsx', "` ${translateIn('en', 'aa.fee.selfPaid')}`", "` ${t('aa.fee.selfPaid')}`")));
  await mutant("Send's smart-account confirm handing on the self-paid sentence as the key's English (another form)", ['screen'], async () =>
    renderEnv(REAL, overlayOf('src/screens/SendScreen.tsx', "` ${t('aa.fee.selfPaid')}`", "` ${translateIn('en', 'aa.fee.selfPaid')}`")));
  await mutant("the sent view showing the reverted sentence where no receipt came (another entry)", ['screen'], async () =>
    renderEnv(REAL, overlayOf(SENT_VIEW, "{t('send.aa.noReceipt')}", "{t('send.aa.reverted')}")));
  await mutant("the connected-app sheet's balance preview giving a batch the note of a single call", ['screen'], async () =>
    renderEnv(REAL, overlayOf(SMART_TX_BODY, "note={ready.quote.calls.length > 1 ? t('preview.aaBatch.note') : t('preview.aaNote')}", "note={ready.quote.calls.length > 1 ? t('preview.aaNote') : t('preview.aaNote')}")));
  await mutant('the EntryPoint deposit note asking for the row label instead (another entry)', ['screen'], async () =>
    renderEnv(REAL, overlayOf('src/components/AaDepositNote.tsx', "${t('aa.deposit.note')}", "${t('aa.deposit.row')}")));
  const unsubscribed = [
    [SMART_TX_BODY, 'SmartAccountTxBody', "  onReject: () => void;\n}) {\n  useI18n();\n  const txs: WcTxParams[] =", "  onReject: () => void;\n}) {\n  const txs: WcTxParams[] ="],
    [FRAME, 'IdentityBanner', "  theme: Theme;\n}) {\n  useI18n();\n  // The sheet's first line", "  theme: Theme;\n}) {\n  // The sheet's first line"],
    ['src/components/AaDepositNote.tsx', 'AaDepositNote', "  const { t } = useI18n();\n", ''],
    [WCS, 'WalletConnectSection', "  const { t, tx } = useI18n();\n", ''],
  ];
  for (const [rel, within, from, to] of unsubscribed) {
    try {
      const q = overlayOf(rel, from, to);
      check(`mutant caught: ${within} without its useI18n() call`, unsubscribedSites(displaySites(q), q).some((s) => s.rel === rel && s.within === within));
    } catch (e) {
      check(`mutant could be built: ${within} without useI18n()`, false, e instanceof Error ? e.message : String(e));
    }
  }
}

// The app lock: duress.ts, pin.ts, phrase-protection-copy.ts and the screens that show their sentences.
{
  const overlayOf = (rel, from, to) => {
    const text = appSource.text(rel);
    if (text.split(from).length !== 2) throw new Error(`mutation anchor not found once in ${rel}: ${from}`);
    return createSourceQuery({ overlay: { [rel]: text.replace(from, to) } });
  };
  const APS = 'src/screens/settings/AppPinSection.tsx';
  await mutant('the lock screen hands the PIN pad the passphrase prompt (another entry)', ['screen'], async () =>
    renderEnv(REAL, overlayOf('src/components/LockGate.tsx', "prompt={translateIn('en', 'lock.pin.prompt')}", "prompt={translateIn('en', 'lock.phr.prompt')}")));
  await mutant("the app-lock section's backup check ending with another sentence (another entry, through end())", ['screen'], async () =>
    renderEnv(REAL, overlayOf(APS, "end(translateIn('en', 'settings.appLock.backupMismatch'), true);", "end(translateIn('en', 'settings.appLock.notCompleted'), true);")));
  await mutant("the app-lock section's status without a lock asking for the switch's label (another entry, inside localizeText)", ['screen'], async () =>
    renderEnv(REAL, overlayOf(APS, "copy.onStatus : t('settings.appLock.offStatus')", "copy.onStatus : t('settings.appLock.switch')")));
  await mutant('Settings showing the PIN form of the auto-lock note to a passphrase lock', ['screen'], async () =>
    renderEnv(REAL, overlayOf('src/screens/settings/PrivacySection.tsx', "t('settings.autoLock.withPassphraseNote')", "t('settings.autoLock.withPinNote')")));
  try {
    // (It also calls useFieldLabels, a subscribing hook, so both calls go.)
    const q = overlayOf(APS, '  const { localize: localizeText } = useI18n();\n  const fieldLabel = useFieldLabels();\n', '');
    check('mutant caught: AppPinSection without its useI18n() and useFieldLabels() calls', unsubscribedSites(displaySites(q), q).some((s) => s.rel === APS && s.within === 'AppPinSection'));
  } catch (e) {
    check('mutant could be built: AppPinSection without useI18n() and useFieldLabels()', false, e instanceof Error ? e.message : String(e));
  }
  await mutant("the duress section's status \"no duress PIN is set\" (what the second wallet shows) asking for \"a duress PIN is set\"", ['leaving', 'shown'], async () =>
    renderEnv(await mutantEnv({ [DU]: [["    duressNotSetStatus: translateIn('en', 'settings.duress.pin.notSet'),", "    duressNotSetStatus: translateIn('en', 'settings.duress.pin.set'),"]] })));
  await mutant("the passphrase's shared refusal in the active language (t) instead of English", ['leaving'], async () =>
    renderEnv(await mutantEnv({ [PN]: [["  return kind === 'pin' ? PIN_NOT_USABLE_MESSAGE : translateIn('en', 'settings.appLock.phr.notUsable');", "  return kind === 'pin' ? PIN_NOT_USABLE_MESSAGE : t('settings.appLock.phr.notUsable');"]] })));
  await mutant("the protect dialog's message in the active language (t) instead of English", ['leaving'], async () =>
    renderEnv(await mutantEnv({ [PP]: [["  const message = translateIn('en', 'settings.protect.message');", "  const message = t('settings.protect.message');"]] })));
  try {
    const loaded = await keptLoadedInSpanish({ [DU]: [["export const DURESS_HONEST_CLAIM = translateIn('en', 'settings.duress.pin.claim');", "export const DURESS_HONEST_CLAIM = t('settings.duress.pin.claim');"]] });
    check('mutant caught: the kept DURESS_HONEST_CLAIM made with t() is Spanish when its module is loaded with the app in Spanish',
      loaded.DURESS_HONEST_CLAIM !== before.constants.DURESS_HONEST_CLAIM.en);
  } catch (e) {
    check('mutant could be built: the kept duress claim made with t()', false, e instanceof Error ? e.message : String(e));
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
