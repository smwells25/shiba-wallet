// Entirely OFFLINE: the code of the smart-account module src/wallet/aa.ts is
// split into a family of modules, and aa.ts exports their names again, so that
// every module and check that imports '../wallet/aa.ts' keeps working:
//
//   aa-submit.ts    the submission funnel, its lane guard and the planning
//                   of parallel sends
//   aa-config.ts    the configuration of each chain, its verification and its
//                   setters
//   aa-client.ts    the client construction, the shape of a quote and the
//                   clients of the USDC-fee routes
//   aa-wording.ts   the wording of a smart-account send
//   aa-display.ts   the smart-account address for display and the receipt
//                   inspection
//   aa-cold.ts      the cold-owner client and its refusals
//   aa.ts           the send path itself, and the names of the others
//
// The moves are meant to change nothing at all, so this suite shows, against
// a record of aa.ts taken before the first move (fixtures/aa-split-before.json):
//
//   1. aa.ts exports exactly the names it exported before, each of the same
//      kind; a moved name is the declaration in the file the lists below name
//      (exportOrigin and findExported), every other name is still aa.ts's own;
//   2. no declaration exists twice: a moved name is declared only in its file
//      and named in no other file of the family except where that file imports
//      it, no file declares anything that was not declared before, and the
//      declarations keep their order in each file; a module's own export
//      clause names only the private declarations the other modules import;
//   3. every declaration, moved or not, has its text from before (normalized:
//      comments and spacing are the printer's), and each name a file of the
//      family imports is the same export of the same file that aa.ts imported
//      under that name before, or a moved name from the file that declares it,
//      so imports are the only statements that differ;
//   4. every piece of module-level state (a Set, Map, WeakMap or WeakSet made
//      at load time) exists once, in the file of the code that uses it: loaded
//      under Node, every moved value aa.ts exports is the very object its file
//      exports, and a recorder, a listener, a configuration listener and the
//      address cache reached through aa.ts are the ones the moved code uses;
//   5. there is no import cycle at run time: no file of the family loads
//      aa.ts (a file may take from it only types it still declares, in a whole
//      `import type` statement), and each loads at run time only files of the
//      family evaluated before it (types are taken in whole `import type`
//      statements, which Node's type stripping and the bundle's Babel
//      transform both erase; shown with each); no other file of the app
//      imports a file of the family
//      except aa.ts; and the order in which Node evaluates the app's modules
//      when it loads aa.ts is the order before the move with the family's
//      files added just before aa.ts, in the order FAMILY gives (traced in a
//      child process).
//
// Each rule is shown to catch a planted mutant. A mutant that cannot be built
// (its anchor is gone) is a FAIL line, never a silent pass.
//
// Changes made on purpose after the move are named, one by one, in the lists
// CHANGED_AFTER_THE_MOVE below (an export or a declaration added, a piece of
// module state added, the text of a declaration changed, each with what
// changed and why). The rules allow exactly those: a listed change of text is
// given as the edits that turn the text now back into the text before, so
// every other character of a listed declaration is still checked against the
// record; and a listed change that is no longer in the code is reported too.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-aa-split.mjs
//
// The fixture was taken from the tree before the first move with
//   node scripts/check-aa-split.mjs --record <the app folder of that tree>
// which reads only that folder; running it again on a checkout of the same
// commit gives the same file.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { check, failed, memoryStore, passed, writeModuleCopies } from './harness.mjs';
import { APP_ROOT, appSource, createSourceQuery } from './source-query.mjs';
import { declarationText, exportOrigin, exportedNames, importTargets } from './moved-code.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILE = join(HERE, 'fixtures', 'aa-split-before.json');
const AA = 'src/wallet/aa.ts';
const SUB = 'src/wallet/aa-submit.ts';
const CONFIG = 'src/wallet/aa-config.ts';
const CLIENT = 'src/wallet/aa-client.ts';
const COLD = 'src/wallet/aa-cold.ts';
const WORDING = 'src/wallet/aa-wording.ts';
const DISPLAY = 'src/wallet/aa-display.ts';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const base = (rel) => rel.split('/').pop();

/**
 * Every top-level declaration that moved from aa.ts to aa-submit.ts, in
 * aa.ts's order.
 */
const MOVED = [
  'ethCall',
  'AaOperationKind', 'AaOperationResend', 'AaSendMeta', 'AaOperationSentEvent', 'AaOperationSentListener', 'operationSentListeners',
  'addAaOperationSentListener', 'notifyAaOperationSent', 'AaOperationBase', 'AaBroadcastRecordState', 'AaBroadcastRecorder',
  'broadcastRecorders', 'RecorderState', 'addAaBroadcastRecorder', 'settleAaOperationIncluded', 'GAS_STAND_IN_MEMORY',
  'gasStandInHashes', 'rememberGasStandIn', 'aaGasStandInUsed', 'AaSubmission', 'submitWithPendingRecord',
  'AaLaneContext', 'GET_NONCE_SIGNATURE', 'readLaneSequence', 'aaBundleLaneKey', 'aaLaneOf', 'phoneRecordsOnLane',
  'phoneRecordsWhere', 'checkAaLaneFree', 'readRecordStates', 'readPhoneOperationStates', 'shortUserOpHash',
  'AaLaneBusyError', 'isAaLaneBusyError', 'assertAaLaneFree',
  'AaResendPin', 'AaSendScreenLanes', 'AaQuoteRootLane', 'AaLaneRefusalReason', 'AaLaneRefusalError',
  'isAaLaneRefusalError', 'aaResendNeedsSameWay', 'AaQuoteResendPin', 'resendPinForRoute', 'assertResendPinBeforeSigning',
  'resendPinSignGuard', 'rootLaneClassesOf', 'planAaQuoteLanes', 'DroppedOnLane', 'droppedPlaceTaken',
  'aaQuoteDroppedNotice', 'rootLaneSignGuard',
];

/**
 * The top-level declarations that moved from aa.ts to each other file of the
 * family, each list in aa.ts's order. Everything not named here or in MOVED
 * is still declared in aa.ts.
 */
const MOVED_TO = {
  [SUB]: MOVED,
  [CONFIG]: [
    'AA_CONFIG_KEY', 'TransportFactory', 'AaFactoryAccountType', 'AaAccountType', 'AA_ACCOUNT_TYPES',
    'aaAccountTypeLabel', 'aaAccountTypeSignsMessages', 'KERNEL_PREFILL', 'KERNEL_BUNDLER_NOTE', 'AaChainConfig',
    'RecoveredAccountLink', 'EMPTY_CONFIG', 'ADDRESS_PATTERN', 'normalizeRecoveredLinks', 'ConfigMap',
    'AA_ENDPOINT_FIELDS', 'ENDPOINT_FIELD_SET', 'AA_SHARED_SETTINGS_UNREADABLE', 'splitEntry', 'readConfigMap',
    'sharedSettingsStore', 'loadConfigMap', 'saveConfigMap', 'AaConfigChangedListener', 'configChangedListeners',
    'addAaConfigChangedListener', 'notifyAaConfigChanged', 'checkStoredUrl', 'normalizeEntry',
    'forgetAaConfigForChain', 'aaKernelPrefillFor', 'getAaConfig', 'isEip7702Owner', 'effectiveAaAccountType',
    'recoveredAccountFor', 'isAaConfigured', 'hasCompleteAaSettings', 'aaTypeFeatures', 'aaReadinessBlock',
    'assertAnyAaTypeAllowed', 'eip155ChainIdOf', 'wordToAddress', 'FactoryVerification', 'verifyAaFactory',
    'maskUrlForDisplay', 'bundlerPriorityFeeFloor', 'BundlerFeeFloor', 'bundlerFeeFloor', 'isHexQuantity',
    'rundlerPriorityFee', 'pimlicoFeeFloor', 'applyPriorityFeeFloor', 'AA_FEE_FLOOR_HEADROOM_PERCENT',
    'withFeeFloorHeadroom', 'AA_GAS_ESTIMATE_MARGIN_PERCENT', 'aaGasEstimateMarginPercentFor',
    'withAaGasEstimateMargin', 'AaGasMargin', 'operationGasTotal', 'aaQuoteGasFromEstimate', 'quoteFeesOverFloor',
    'AA_FEE_ROSE_TITLE', 'AA_GAS_GREW_TITLE', 'AA_REVIEW_AGAIN_TITLE', 'AA_FEE_ROSE_NEXT_STEP', 'AA_ESTIMATE_RETRIES',
    'AA_ESTIMATE_RETRIES_BURSTY', 'AA_BURSTY_ESTIMATE_CHAIN_IDS', 'aaEstimateRetriesFor',
    'AA_IMPOSSIBLE_ESTIMATE_TITLE', 'AA_IMPOSSIBLE_ESTIMATE_SENTENCE', 'isImpossibleGasEstimateError',
    'AaFeeRoseReason', 'AaFeeRoseError', 'aaFeeRoseTitle', 'gwei', 'feeFloorShortfall',
    'assertQuoteFeesMeetBundlerFloor', 'aaGasGrewMessage', 'signedFeeGuard', 'isBundlerFeeFloorRefusal',
    'chainNameForMessage', 'verifyAaBundlerChain', 'verifyAaBundler', 'setAaBundlerUrl', 'setAaFactory',
    'setAaKernelFactory', 'clearAaBundlerUrl', 'clearAaFactory', 'setAccountEip7702', 'RECOVERED_7702_CONFLICT',
    'setRecoveredAccount', 'ROTATION_TARGET_HAS_OTHER_ACCOUNT', 'moveRecoveredAccountLink',
    'clearAllRecoveredAccounts', 'clearAllEip7702Owners', 'verifyAaPaymaster', 'paymasterProbeTransport',
    'setAaPaymaster', 'AA_DEPOSIT_TOPUP_VERIFICATION_GAS', 'clearAaPaymaster',
  ],
  [CLIENT]: [
    'AaClientBundle', 'EIP7702_STUB_R', 'EIP7702_STUB_S', 'stubEip7702Authorization', 'EIP7702_UNANNOUNCED_REFUSAL',
    'AaKernelAddresses', 'createAaClient', 'createKernel7702Bundle', 'createAaClientFromConfig',
    'MULTISIG_CONFIG_BUNDLE_REFUSAL', 'createMultisigAaClient', 'addressOnlyOwner', 'resolveAaSender',
    'fetchTokenBalanceVia', 'AaTokenSpend', 'AaTokenTransfer', 'AaSendQuote', 'AaTokenGas', 'AaErc7677TokenGas',
    'TOKEN_GAS_ESTIMATION_CEILING', 'TOKEN_GAS_PADDING_PCT', 'TOKEN_GAS_ACCOUNT_REFUSAL', 'AaCallsQuote',
    'assertTokenGasPermit', 'tokenGasClient', 'assertErc7677ApprovalCall', 'erc7677QuoteEstimateBundler',
    'erc7677EstimateTransport', 'erc7677QuoteFeeFloor', 'erc7677TokenGasClient',
  ],
  [COLD]: [
    'COLD_AA_ACCOUNT_INDEX', 'COLD_AA_SETTINGS_INCOMPLETE', 'COLD_AA_NOT_KERNEL_REFUSAL', 'COLD_AA_7702_REFUSAL',
    'COLD_AA_RECOVERED_REFUSAL', 'COLD_AA_UNPINNED_KERNEL_REFUSAL', 'sameAddress', 'coldOwnerAaRefusal',
    'createColdOwnerAaClient',
  ],
  [WORDING]: [
    'AA_FUNDING_TITLE', 'AA_MULTISIG_FUNDING_TITLE', 'MULTISIG_PAYS_FEE', 'aaFundingTitleFor', 'QUOTE_FAILED_TITLE',
    'GENERIC_SEND_FAILURE_TITLE', 'retitleQuoteFailure', 'aaAmountShortfallTitle', 'nativeSymbolFor',
    'AaFundingError', 'isPrefundError', 'aaFundingMessage', 'aaMultisigFundingMessage', 'aaEstimateFundingMessage',
    'aaCanPaySelf', 'aaFeeFromBalance', 'AA_DEPOSIT_ROW_LABEL', 'AA_DEPOSIT_NOTE', 'AA_SELF_PAID_FEE_SENTENCE',
    'aaSelfPaidFeeSentence', 'aaWorstCaseSentence', 'AA_MAX_TRIM_ROUNDS', 'aaMaxAdjustmentSentence',
    'KERNEL_DEPLOYMENT_NEUTRAL_NOTE', 'isAlchemyBundlerUrl', 'KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE',
    'kernelDeploymentNote', 'bundlerVerifiedLine', 'aaSendApprovalPrompt', 'exactAmountText', 'SendApprovalQuote',
    'sendApprovalPromptTitle', 'tokenGasThroughPhrase', 'sendFormTokenFeeSentence',
  ],
  [DISPLAY]: [
    'SmartAccountAddressInfo', 'SMART_ACCOUNT_NOT_DEPLOYED_NOTE', 'SMART_ACCOUNT_DEPLOYED_NOTE',
    'smartAccountDeploymentNote', 'smartAccountAddressLabel', 'showsSmartAccountAddressOnSend',
    'showsSmartAccountOnReceive', 'smartAccountAddressCache', 'forgetSmartAccountAddress', 'loadSmartAccountAddress',
    'OwnerSmartAccountHoldings', 'readOwnerSmartAccountHoldings', 'AaReceiptSummary', 'TX_HASH_PATTERN',
    'summarizeAaReceipt', 'waitForAaReceipt', 'fetchUserOpReceipt',
  ],
};

/**
 * The files of the family in the order Node evaluates them when it loads
 * aa.ts: aa.ts imports the others after every other import, in this order,
 * and each loads at run time only files named before it.
 */
const FAMILY = [SUB, ...[CONFIG, CLIENT, WORDING, DISPLAY, COLD].filter((f) => Object.hasOwn(MOVED_TO, f)), AA];
const NEW_FILES = FAMILY.filter((f) => f !== AA);

/**
 * Private declarations (never exported by aa.ts) that another file of the
 * family calls, so their file exports them in a closing `export { ... }`
 * clause: file → the names, and nothing else.
 */
const FOR_FAMILY = {
  [SUB]: ['ethCall', 'planAaQuoteLanes'],
  [CONFIG]: ['aaGasGrewMessage', 'chainNameForMessage'],
  [CLIENT]: ['tokenGasClient'],
  [WORDING]: ['MULTISIG_PAYS_FEE', 'nativeSymbolFor'],
};

/**
 * A private moved name that a file of the family also uses as a name of its
 * own (a parameter, a local), so the file names it without importing it:
 * file → name → where.
 */
const LOCAL_HOMONYMS = {
  [WORDING]: { gwei: 'the parameter `gwei` of aaWorstCaseSentence (already formatted by the screen), not aa-config.ts\'s gwei()' },
};

/**
 * CHANGED_AFTER_THE_MOVE: what changed on purpose in the family after the
 * first move, by name. Everything not named here is held to the record of
 * aa.ts before the move by the rules below.
 *
 * The lane decision: submitWithPendingRecord (the funnel every smart-account
 * submission goes through) requires the lane guard's answer for the
 * operation, which only assertAaLaneFree makes and the funnel accepts once,
 * so no caller can submit without the guard having run for it.
 */
/** Exports aa.ts gained: name → the declaration's file, its kind (exportOrigin), and why. */
const ADDED_EXPORTS = {
  AaLaneDecision: { file: SUB, kind: 'interface', why: 'the type of the lane guard\'s answer, which callers hold between the guard and the funnel (cold-aa.ts declares a variable of it)' },
  getAaConfigOrThrow: { file: CONFIG, kind: 'function', why: 'getAaConfig that refuses an unreadable stored copy instead of reading it as unconfigured, for the list of the smart accounts an account controls (WalletConnectContext.tsx ownedSmartAccounts)' },
};
/** Top-level declarations that did not exist in aa.ts before: name → its file and why. */
const ADDED_DECLARATIONS = {
  AaLaneDecision: { file: SUB, why: 'the lane guard\'s answer that the funnel requires' },
  laneDecisions: { file: SUB, why: 'the answers assertAaLaneFree made that no submission has used yet (module state, below)' },
  readLane: { file: SUB, why: 'the guard\'s reads and verdict together with the records\' states, shared by checkAaLaneFree and assertAaLaneFree so the guard reads once' },
  getAaConfigOrThrow: { file: CONFIG, why: 'a reader of the configuration for which an unreadable stored copy is an error, not an unconfigured chain' },
};
/** Module-level state that did not exist before: name → the file that makes it, once. */
const ADDED_STATE = {
  laneDecisions: SUB,
};
/**
 * Declarations whose text changed: name → why, and the edits [now, before]
 * that turn the normalized text now (moved-code.mjs declarationText) back
 * into the text before the move. Each `now` must be found in the text, and
 * the text with every edit undone must have the recorded sha256.
 */
const CHANGED_TEXT = {
  submitWithPendingRecord: {
    why: 'takes the lane decision as its second argument and refuses, before anything is recorded, one that assertAaLaneFree did not make or that was used before',
    edits: [
      ['base: AaOperationBase, lane: AaLaneDecision, submit:', 'base: AaOperationBase, submit:'],
      ["{ if (!laneDecisions.delete(lane)) throw new Error(t('aa.lanes.wrongPlace')); let announced", '{ let announced'],
    ],
  },
  checkAaLaneFree: {
    why: 'its reads and verdict moved into readLane, which assertAaLaneFree shares; it answers the verdict as before',
    edits: [
      ['{ return (await readLane(lane, nowMs)).verdict; }',
        "{ const records = await phoneRecordsOnLane(lane); if (records.length === 0) return { kind: 'free' }; return laneVerdict(await readRecordStates(lane, records, nowMs)); }"],
    ],
  },
  assertAaLaneFree: {
    why: 'resolves with the lane decision (and the records it read as dropped) instead of nothing; refuses exactly as before',
    edits: [
      ["Promise<AaLaneDecision> { const { verdict, states } = await readLane(lane, options.nowMs ?? Date.now()); if (verdict.kind !== 'free') { throw new AaLaneBusyError(verdict.kind, verdict.record.userOpHash, options.signed === true, verdict.record.nonce ?? null); } const decision: AaLaneDecision = Object.freeze({ chain: lane.chain, sender: lane.sender, key: lane.key, droppedOnLane: Object.freeze(states .filter((s) => s.state === 'dropped' && recordLaneNonce(s.record) !== null) .map((s) => ({ userOpHash: s.record.userOpHash.toLowerCase(), nonce: BigInt(s.record.nonce!) }))), }); laneDecisions.add(decision); return decision; }",
        "Promise<void> { const verdict = await checkAaLaneFree(lane, options.nowMs ?? Date.now()); if (verdict.kind === 'free') return; throw new AaLaneBusyError(verdict.kind, verdict.record.userOpHash, options.signed === true, verdict.record.nonce ?? null); }"],
    ],
  },
  sendAa: {
    why: 'keeps the guard\'s answer and hands it to the funnel',
    edits: [
      ['refuseUsedQuote(quote); const laneDecision = await assertAaLaneFree(', 'refuseUsedQuote(quote); await assertAaLaneFree('],
      ['...aaReserveField(quote), }, laneDecision, (beforeSend) =>', '...aaReserveField(quote), }, (beforeSend) =>'],
    ],
  },
  kernelDeploymentNote: {
    why: 'its three sentences are read from the string table in English (their constants were removed); the same sentence for each bundler',
    edits: [
      ["return translateIn('en', 'aa.kernelNote.noBundler');", 'return KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE;'],
      ["return translateIn('en', isAlchemyBundlerUrl(bundlerUrl) ? 'aa.kernelNote.alchemy' : 'aa.kernelNote.neutral');",
        'return isAlchemyBundlerUrl(bundlerUrl) ? KERNEL_BUNDLER_NOTE : KERNEL_DEPLOYMENT_NEUTRAL_NOTE;'],
    ],
  },
  smartAccountDeploymentNote: {
    why: 'the sentence of an account not deployed yet is read from the string table in English (its constant was removed)',
    edits: [
      ["translateIn('en', 'receive.smart.notDeployed')", 'SMART_ACCOUNT_NOT_DEPLOYED_NOTE'],
    ],
  },
  aaPreviewNote: {
    why: 'the plain single-call and batch notes are read from the string table in English (their constants were removed)',
    edits: [
      ["return translateIn('en', batch ? 'preview.aaBatch.note' : 'preview.aaNote');", 'return batch ? PREVIEW_AA_BATCH_NOTE : PREVIEW_AA_NOTE;'],
    ],
  },
  describeAaError: {
    why: 'the Alchemy note after a refused Kernel deployment is read from the string table in English (its constant was removed)',
    edits: [
      ["${translateIn('en', 'aa.kernelNote.alchemy')}", '${KERNEL_BUNDLER_NOTE}'],
    ],
  },
  aaSendApprovalPrompt: {
    why: 'the device prompt\'s title is read from the string table in the app\'s language (one entry for each kind of account); the same English',
    edits: [
      ["const id = quote.eip7702 ? 'prompt.send.fromUpgraded' : quote.recovered ? 'prompt.send.fromRecovered' : 'prompt.send.fromSmart'; return t(id, { amount: amountWithSymbol });",
        "const from = quote.eip7702 ? 'your upgraded account' : quote.recovered ? 'your recovered smart account' : 'your smart account'; return `Approve sending ${amountWithSymbol} from ${from}`;"],
    ],
  },
  sendApprovalPromptTitle: {
    why: 'the device prompt\'s title of a regular send is read from the string table in the app\'s language; the same English',
    edits: [
      ["return t('prompt.send.amount', { amount: exactAmountText(quote.amount, quote.decimals), symbol: quote.symbol });",
        'return `Approve sending ${exactAmountText(quote.amount, quote.decimals)} ${quote.symbol}`;'],
      ["return t('prompt.send.amount', { amount: exactAmountText(quote.amount, decimals), symbol });",
        'return `Approve sending ${exactAmountText(quote.amount, decimals)} ${symbol}`;'],
    ],
  },
  prepareAaCalls: {
    why: 'reads the authority\'s nonce, twice, through the typed read of node-reads.ts, which sends the same request and answers BigInt of the same answer',
    edits: [
      ["await ethGetTransactionCount(bundle.node, sender, 'pending'))", "BigInt((await bundle.node('eth_getTransactionCount', [sender, 'pending'])) as string))"],
      ["await ethGetTransactionCount(bundle.node, sender, 'pending'))", "BigInt((await bundle.node('eth_getTransactionCount', [sender, 'pending'])) as string))"],
    ],
  },
  verifyAaFactory: {
    why: 'reads the two codes through the typed read of node-reads.ts, which sends the same request and hands on the same answer',
    edits: [
      ["const factoryCode = await ethGetCode(node, factory, 'latest');", "const factoryCode = (await node('eth_getCode', [factory, 'latest'])) as string;"],
      ["const implCode = await ethGetCode(node, implementation, 'latest');", "const implCode = (await node('eth_getCode', [implementation, 'latest'])) as string;"],
    ],
  },
};
/**
 * Declarations removed after the move: name → the file that declared it and
 * why. aa.ts no longer exports them and no file of the family declares them.
 */
const REMOVED_DECLARATIONS = {
  KERNEL_BUNDLER_NOTE: { file: CONFIG, why: 'the sentence lives in the string table alone (aa.kernelNote.alchemy)' },
  AA_DEPOSIT_ROW_LABEL: { file: WORDING, why: 'the sentence lives in the string table alone (aa.deposit.row)' },
  AA_DEPOSIT_NOTE: { file: WORDING, why: 'the sentence lives in the string table alone (aa.deposit.note)' },
  AA_SELF_PAID_FEE_SENTENCE: { file: WORDING, why: 'the sentence lives in the string table alone (aa.fee.selfPaid)' },
  KERNEL_DEPLOYMENT_NEUTRAL_NOTE: { file: WORDING, why: 'the sentence lives in the string table alone (aa.kernelNote.neutral)' },
  KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE: { file: WORDING, why: 'the sentence lives in the string table alone (aa.kernelNote.noBundler)' },
  SMART_ACCOUNT_NOT_DEPLOYED_NOTE: { file: DISPLAY, why: 'the sentence lives in the string table alone (receive.smart.notDeployed)' },
  PREVIEW_AA_BATCH_NOTE: { file: AA, why: 'the sentence lives in the string table alone (preview.aaBatch.note)' },
};
/** Names the family imports that aa.ts did not import before: local name → the export it is (importTargets) and why. */
const ADDED_IMPORTS = {
  translateIn: { target: 'src/i18n/index.ts#translateIn', why: 'the sentences of the removed constants are read from the string table in English' },
  ethGetTransactionCount: { target: 'src/wallet/node-reads.ts#ethGetTransactionCount', why: 'prepareAaCalls reads the authority\'s nonce through the typed read' },
  ethGetCode: { target: 'src/wallet/node-reads.ts#ethGetCode', why: 'verifyAaFactory reads the two codes through the typed read' },
};
/** Names aa.ts imported before that no file of the family imports any more: local name → why. */
const REMOVED_IMPORTS = {
  PREVIEW_AA_NOTE: 'simulation.ts no longer exports the constant; aaPreviewNote reads its entry (preview.aaNote), and aa.ts keeps a bare import of simulation.ts for the order of evaluation',
};

// ---------------------------------------------------------------------------
// Reading a file's top-level statements
// ---------------------------------------------------------------------------

/** The names a top-level statement declares (functions, classes, interfaces, type aliases, variables). */
function declared(st) {
  if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) return [st.name.text];
  if (ts.isVariableStatement(st)) return st.declarationList.declarations.filter((d) => ts.isIdentifier(d.name)).map((d) => d.name.text);
  return [];
}

/** The declared names of a file in order, one entry per statement (a name declared twice appears twice). */
function declarationOrder(q, rel) {
  return q.parse(rel).statements.flatMap((st) => declared(st));
}

/** The names of the module-level state a file makes at load time: a top-level `let`/`var`, or a variable initialized with `new`. */
function stateNames(q, rel) {
  const out = [];
  for (const st of q.parse(rel).statements) {
    if (!ts.isVariableStatement(st)) continue;
    const mutable = (st.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== ts.NodeFlags.Const;
    for (const d of st.declarationList.declarations) {
      if (!ts.isIdentifier(d.name)) continue;
      if (mutable || (d.initializer && ts.isNewExpression(d.initializer))) out.push(d.name.text);
    }
  }
  return out;
}

/** The statements of a file that are neither a declaration nor an import or export statement. */
function otherStatements(q, rel) {
  return q.parse(rel).statements.filter((st) => declared(st).length === 0 && !ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)).map((st) => `${rel}:${q.lineOf(st)}`);
}

/** The import and export-from statements of a file that name a file of the family: { to, line, typeOnly, text }. */
function familyEdges(q, rel) {
  const out = [];
  for (const st of q.parse(rel).statements) {
    if (!(ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) || !st.moduleSpecifier || !ts.isStringLiteralLike(st.moduleSpecifier)) continue;
    const to = q.resolveModule(rel, st.moduleSpecifier.text);
    if (!FAMILY.includes(to)) continue;
    // Only a whole `import type` / `export type` statement is erased by Node's type stripping: `import { type X }` still loads the file.
    const typeOnly = ts.isImportDeclaration(st) ? Boolean(st.importClause?.isTypeOnly) : st.isTypeOnly;
    const bindings = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : st.exportClause;
    const names = bindings && ts.isNamedImports(bindings) ? bindings.elements.map((el) => (el.propertyName ?? el.name).text)
      : bindings && ts.isNamedExports(bindings) ? bindings.elements.map((el) => (el.propertyName ?? el.name).text) : [];
    out.push({ to, line: q.lineOf(st), typeOnly, names, text: st.getText().slice(0, 60) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The order in which Node evaluates the app's modules (a child process)
// ---------------------------------------------------------------------------

const TRACE_CHILD = `
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { appRoot, entry, overridesFile } = JSON.parse(process.env.AA_SPLIT_TRACE);
const overrides = overridesFile ? JSON.parse(readFileSync(overridesFile, 'utf8')) : {};
const order = [];
globalThis.__aaSplitOrder = order;
const srcUrl = pathToFileURL(appRoot + '/src/').href;
registerHooks({
  load(url, context, nextLoad) {
    const r = nextLoad(url, context);
    if (!url.startsWith(srcUrl) || !/\\.tsx?$/.test(url)) return r;
    const rel = relative(appRoot, fileURLToPath(url)).split(sep).join('/');
    const source = Object.hasOwn(overrides, rel) ? overrides[rel] : String(r.source);
    return { ...r, source: 'globalThis.__aaSplitOrder.push(' + JSON.stringify(rel) + ');' + source };
  },
});
await import(pathToFileURL(appRoot + '/' + entry).href);
process.stdout.write('\\nAA_SPLIT_ORDER ' + JSON.stringify(order) + '\\n');
`;

const SCRATCH = join(HERE, `.mutants-aa-split-${process.pid}`);
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
let overrideCount = 0;

/**
 * The app files under src/ in the order Node evaluates them when it loads
 * `entry` from `appRoot` (each file records itself when its body starts,
 * which in an ES module is after every module it imports). `overrides` maps a
 * path to the text Node is given instead of the file's. Throws on a failure.
 */
function evaluationOrder(appRoot, entry, overrides = null) {
  let overridesFile = null;
  if (overrides) {
    mkdirSync(SCRATCH, { recursive: true });
    overrideCount += 1;
    overridesFile = join(SCRATCH, `overrides-${overrideCount}.json`);
    writeFileSync(overridesFile, JSON.stringify(overrides));
  }
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', TRACE_CHILD], {
    cwd: appRoot,
    env: { ...process.env, AA_SPLIT_TRACE: JSON.stringify({ appRoot, entry, overridesFile }) },
    encoding: 'utf8',
    timeout: 120000,
  });
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('AA_SPLIT_ORDER '));
  if (r.status !== 0 || !line) throw new Error(`the trace of ${entry} failed (exit ${r.status}): ${(r.stderr ?? '').trim().split('\n').slice(-3).join(' | ')}`);
  return JSON.parse(line.slice('AA_SPLIT_ORDER '.length));
}

// ---------------------------------------------------------------------------
// Recording the fixture (only on the tree before the move)
// ---------------------------------------------------------------------------

function record(appRoot) {
  const q = createSourceQuery({ root: appRoot });
  const exportsBefore = {};
  for (const name of exportedNames(q, AA)) exportsBefore[name] = exportOrigin(q, AA, name).kind;
  const declarations = [];
  for (const name of declarationOrder(q, AA)) declarations.push([name, sha(declarationText(q, AA, name))]);
  const fixture = {
    _source: 'Recorded from src/wallet/aa.ts before the submission funnel moved to src/wallet/aa-submit.ts (commit 6594166), by `node scripts/check-aa-split.mjs --record <the app folder of that tree>`. declarations: every top-level declaration in file order, with the sha256 of its normalized text (moved-code.mjs declarationText); imports: importTargets; evaluationOrder: the app files Node evaluates when it loads aa.ts, in order.',
    exports: exportsBefore,
    declarations,
    state: stateNames(q, AA),
    imports: Object.fromEntries(importTargets(q, AA)),
    evaluationOrder: evaluationOrder(appRoot, AA),
  };
  writeFileSync(FIXTURE_FILE, `${JSON.stringify(fixture, null, 1)}\n`);
  console.log(`recorded ${Object.keys(exportsBefore).length} exports, ${declarations.length} declarations, ${fixture.state.length} pieces of state, ${fixture.evaluationOrder.length} evaluated files into ${FIXTURE_FILE}`);
}

if (process.argv[2] === '--record') {
  if (!process.argv[3]) throw new Error('usage: node scripts/check-aa-split.mjs --record <app folder of the tree before the move>');
  record(resolve(process.argv[3]));
  process.exit(0);
}

const BEFORE = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));
const BEFORE_DECLARED = BEFORE.declarations.map(([n]) => n);
const HOME = new Map();
for (const [file, names] of Object.entries(MOVED_TO)) for (const n of names) HOME.set(n, file);
const homeOf = (name) => HOME.get(name) ?? (Object.hasOwn(ADDED_DECLARATIONS, name) ? ADDED_DECLARATIONS[name].file : AA);

// ---------------------------------------------------------------------------
// The rules, each a function of a source query so that it can run on a mutant
// ---------------------------------------------------------------------------

/** Rule 0: the lists themselves: every listed name was declared before, once, in no two lists, in aa.ts's order. */
function listProblems() {
  const out = [];
  const seen = new Map();
  for (const [file, names] of Object.entries(MOVED_TO)) {
    for (const n of names) {
      if (!BEFORE_DECLARED.includes(n)) out.push(`${n}, listed for ${base(file)}, was not declared in aa.ts before`);
      if (seen.has(n)) out.push(`${n} is listed for ${base(seen.get(n))} and ${base(file)}`);
      seen.set(n, file);
    }
    const inOrder = BEFORE_DECLARED.filter((n) => names.includes(n));
    if (!same(inOrder, names)) out.push(`the list for ${base(file)} is not in aa.ts's order`);
  }
  return out;
}

/** Rule 1: the names aa.ts exports, their kinds, and the declaration each reaches. */
function exportProblems(q) {
  const out = [];
  const now = exportedNames(q, AA);
  const before = Object.keys(BEFORE.exports).sort();
  const lost = before.filter((n) => !now.includes(n) && !Object.hasOwn(REMOVED_DECLARATIONS, n));
  const added = now.filter((n) => !before.includes(n) && !Object.hasOwn(ADDED_EXPORTS, n));
  if (lost.length > 0) out.push(`aa.ts no longer exports ${lost.join(', ')}`);
  if (added.length > 0) out.push(`aa.ts now also exports ${added.join(', ')}`);
  for (const name of Object.keys(REMOVED_DECLARATIONS)) {
    if (!before.includes(name)) out.push(`${name} is listed as removed, but aa.ts did not export it before`);
    else if (now.includes(name)) out.push(`${name} is listed as removed, but aa.ts still exports it`);
  }
  // The listed additions: exported, from the listed file, of the listed kind, and the same binding as that file's.
  for (const [name, { file, kind }] of Object.entries(ADDED_EXPORTS)) {
    if (!now.includes(name)) {
      out.push(`${name} is listed as an export aa.ts gained, but aa.ts does not export it`);
      continue;
    }
    const origin = exportOrigin(q, AA, name);
    if (origin === null || origin.rel !== file || origin.kind !== kind) out.push(`aa.ts exports ${name} from ${json(origin)}, not the ${kind} listed in ${file}`);
    else if (!same(origin, exportOrigin(q, file, name))) out.push(`aa.ts's ${name} is not ${file}'s ${name}`);
  }
  for (const name of before) {
    if (lost.includes(name) || Object.hasOwn(REMOVED_DECLARATIONS, name)) continue;
    const origin = exportOrigin(q, AA, name);
    const home = homeOf(name);
    if (origin === null || origin.rel !== home) {
      out.push(`aa.ts exports ${name} from ${json(origin)}, not from the declaration in ${home}`);
      continue;
    }
    if (origin.kind !== BEFORE.exports[name]) out.push(`${name} is a ${origin.kind}, it was a ${BEFORE.exports[name]}`);
    if (home !== AA && !same(origin, exportOrigin(q, home, name))) out.push(`aa.ts's ${name} is not ${base(home)}'s ${name}`);
  }
  return out;
}

/** Rule 1b: for every exported function, findExported through aa.ts finds the function findFunction finds in its home. */
function functionProblems(q) {
  const out = [];
  for (const [name, kind] of Object.entries(BEFORE.exports)) {
    if (kind !== 'function') continue;
    try {
      const viaAa = q.findExported(AA, name);
      const own = q.findFunction(homeOf(name), name);
      if (viaAa.node !== own.node) out.push(`findExported(aa.ts, ${name}) reaches ${viaAa.rel}:${viaAa.line}, not ${own.rel}:${own.line}`);
    } catch (e) {
      out.push(`${name}: ${e && e.message}`);
    }
  }
  return out;
}

/** Rule 2: each declaration exists once, in its home, in the order it had; export clauses name only what the family needs. */
function copyProblems(q) {
  const out = [];
  const decls = new Map(FAMILY.map((f) => [f, declarationOrder(q, f)]));
  const count = (list, n) => list.filter((x) => x === n).length;
  const all = new Set([...BEFORE_DECLARED, ...[...decls.values()].flat()]);
  for (const name of all) {
    const expected = count(BEFORE_DECLARED, name);
    if (expected === 0 && Object.hasOwn(ADDED_DECLARATIONS, name)) {
      // A listed addition: declared once, in its listed file only.
      const file = ADDED_DECLARATIONS[name].file;
      const elsewhere = FAMILY.filter((f) => f !== file).reduce((n, f) => n + count(decls.get(f), name), 0);
      if (count(decls.get(file), name) !== 1 || elsewhere !== 0) out.push(`${name}, listed as added in ${file}, is declared ${count(decls.get(file), name)} times there and ${elsewhere} times in the other files`);
      continue;
    }
    if (expected === 0) {
      out.push(`${name} is declared in ${FAMILY.filter((f) => decls.get(f).includes(name)).map(base).join(', ')} but was not declared in aa.ts before`);
      continue;
    }
    if (Object.hasOwn(REMOVED_DECLARATIONS, name)) {
      // A listed removal: declared in no file of the family any more.
      const still = FAMILY.filter((f) => decls.get(f).includes(name));
      if (still.length > 0) out.push(`${name}, listed as removed, is still declared in ${still.map(base).join(', ')}`);
      continue;
    }
    const home = homeOf(name);
    if (count(decls.get(home), name) !== expected) out.push(`${name} is declared ${count(decls.get(home), name)} times in ${home} (${expected} before)`);
    for (const f of FAMILY) if (f !== home && count(decls.get(f), name) > 0) out.push(`${name} is also declared in ${f} (a second copy)`);
  }
  for (const [name, { file }] of Object.entries(ADDED_DECLARATIONS)) {
    if (!FAMILY.some((f) => decls.get(f).includes(name))) out.push(`${name} is listed as a declaration added in ${file}, but no file declares it`);
  }
  for (const [name, { file }] of Object.entries(REMOVED_DECLARATIONS)) {
    if (!BEFORE_DECLARED.includes(name) || homeOf(name) !== file) out.push(`${name} is listed as removed from ${file}, but it was not declared there`);
  }
  for (const f of FAMILY) {
    const mine = decls.get(f).filter((n) => homeOf(n) === f && !Object.hasOwn(ADDED_DECLARATIONS, n));
    const before = BEFORE_DECLARED.filter((n) => homeOf(n) === f && !Object.hasOwn(REMOVED_DECLARATIONS, n));
    if (!same(mine, before)) out.push(f === AA ? 'aa.ts declares its remaining names in another order than before' : `${base(f)} declares the moved names in another order than aa.ts did`);
  }
  out.push(...FAMILY.flatMap((f) => otherStatements(q, f)).map((w) => `${w} is a statement that is neither a declaration nor an import or export`));
  // A moved name that aa.ts did not export is named in another file of the family only where that file imports it.
  for (const f of FAMILY) {
    const imported = new Set(q.imports(f).map((i) => i.local));
    const ids = q.namesIn(f).identifiers;
    for (const name of BEFORE_DECLARED) {
      const home = homeOf(name);
      if (home === f || name in BEFORE.exports || imported.has(name) || !ids.has(name)) continue;
      if (LOCAL_HOMONYMS[f] && Object.hasOwn(LOCAL_HOMONYMS[f], name)) continue;
      out.push(`${base(f)} names ${name}, which moved to ${base(home)} and is not imported`);
    }
  }
  for (const [f, names] of Object.entries(LOCAL_HOMONYMS)) {
    for (const name of Object.keys(names)) if (!q.namesIn(f).identifiers.has(name)) out.push(`${name} is listed as a name of ${base(f)}'s own, but ${base(f)} does not name it`);
  }
  // A new file's own export clauses name only the private declarations the other files of the family import.
  for (const f of NEW_FILES) {
    const clause = [];
    for (const st of q.parse(f).statements) {
      if (!ts.isExportDeclaration(st)) continue;
      if (st.moduleSpecifier) out.push(`${base(f)} exports again from ${st.moduleSpecifier.getText()}`);
      else if (st.exportClause && ts.isNamedExports(st.exportClause)) clause.push(...st.exportClause.elements.map((el) => el.name.text));
    }
    const allowed = FOR_FAMILY[f] ?? [];
    for (const n of clause) if (!allowed.includes(n)) out.push(`${base(f)}'s export clause names ${n}`);
    for (const n of allowed) {
      if (!clause.includes(n)) out.push(`${base(f)}'s export clause does not name ${n}, listed as needed by the family`);
      const users = FAMILY.filter((g) => g !== f && q.imports(g).some((i) => i.local === n && q.resolveModule(g, i.module) === f));
      if (users.length === 0) out.push(`${base(f)} exports ${n} for the family, but no other file of the family imports it`);
    }
  }
  return out;
}

/**
 * Rule 3a: every declaration has its text from before; one listed in
 * CHANGED_TEXT has it once its listed edits are undone (each edit must be
 * found in the text now).
 */
function textProblems(q) {
  const out = [];
  for (const [name, hash] of BEFORE.declarations) {
    if (Object.hasOwn(REMOVED_DECLARATIONS, name)) continue;
    let now;
    try {
      now = declarationText(q, homeOf(name), name);
    } catch (e) {
      out.push(String(e.message));
      continue;
    }
    if (Object.hasOwn(CHANGED_TEXT, name)) {
      let undone = now;
      let missing = false;
      for (const [after, before] of CHANGED_TEXT[name].edits) {
        if (!undone.includes(after)) {
          out.push(`the change listed for ${name} is not in its text: ${after.slice(0, 80)}`);
          missing = true;
          continue;
        }
        undone = undone.replace(after, before);
      }
      if (!missing && sha(undone) !== hash) out.push(`${name} in ${homeOf(name)} differs from its text before the move beyond the changes listed for it`);
      continue;
    }
    if (sha(now) !== hash) out.push(`${name} in ${homeOf(name)} differs from its text before the move`);
  }
  for (const name of Object.keys(CHANGED_TEXT)) {
    if (!BEFORE_DECLARED.includes(name)) out.push(`${name} is listed as changed but was not declared before`);
  }
  return out;
}

/**
 * Rule 3b: every name a file of the family imports is what aa.ts imported
 * under that name before, or a name of the family from the file that
 * declares it (aa.ts itself only for a name it still declares, which rule 5a
 * allows in a whole `import type` statement alone); and no earlier import is
 * lost.
 */
function importProblems(q) {
  const out = [];
  const now = new Map(FAMILY.map((f) => [f, importTargets(q, f)]));
  for (const f of FAMILY) {
    for (const [local, target] of now.get(f)) {
      const where = target.slice(0, target.lastIndexOf('#'));
      if (FAMILY.includes(where)) {
        if (where === AA) {
          if (homeOf(local) !== AA || target !== `${AA}#${local}`) out.push(`${base(f)} imports ${local} from aa.ts`);
          continue;
        }
        const home = homeOf(local);
        if (home === AA || target !== `${home}#${local}`) out.push(`${base(f)} imports ${local} as ${target}; it is declared in ${home}`);
        continue;
      }
      if (target === BEFORE.imports[local] || (Object.hasOwn(ADDED_IMPORTS, local) && !Object.hasOwn(BEFORE.imports, local) && ADDED_IMPORTS[local].target === target)) continue;
      out.push(`${base(f)} imports ${local} as ${target}; aa.ts imported it as ${BEFORE.imports[local] ?? 'nothing'}`);
    }
  }
  for (const local of Object.keys(BEFORE.imports)) {
    const imported = FAMILY.some((f) => now.get(f).has(local));
    if (Object.hasOwn(REMOVED_IMPORTS, local)) {
      if (imported) out.push(`${local}, listed as an import removed, is imported again`);
      continue;
    }
    if (!imported) out.push(`${local}, which aa.ts imported before, is imported by no file of the family`);
  }
  for (const local of Object.keys(ADDED_IMPORTS)) {
    if (!FAMILY.some((f) => now.get(f).has(local))) out.push(`${local} is listed as an import added, but no file of the family imports it`);
  }
  for (const local of Object.keys(REMOVED_IMPORTS)) {
    if (!Object.hasOwn(BEFORE.imports, local)) out.push(`${local} is listed as an import removed, but aa.ts did not import it before`);
  }
  return out;
}

/** Rule 4a: every piece of module state exists once, in the file of the code that uses it. */
function stateProblems(q) {
  const out = [];
  const made = new Map(FAMILY.map((f) => [f, stateNames(q, f)]));
  const madeIn = (name) => FAMILY.filter((f) => made.get(f).includes(name));
  for (const name of BEFORE.state) {
    const home = homeOf(name);
    const n = made.get(home).filter((x) => x === name).length;
    if (n !== 1) out.push(`the state ${name} is made ${n} times in ${home}`);
  }
  for (const [name, file] of Object.entries(ADDED_STATE)) {
    const n = made.get(file).filter((x) => x === name).length;
    const elsewhere = madeIn(name).filter((f) => f !== file).length;
    if (n !== 1 || elsewhere !== 0) out.push(`the state ${name}, listed as added in ${file}, is made ${n} times there and in ${elsewhere} other files`);
  }
  for (const f of FAMILY) {
    for (const name of made.get(f)) {
      if (Object.hasOwn(ADDED_STATE, name)) continue;
      if (!BEFORE.state.includes(name)) out.push(`${name} is new module state (${base(f)})`);
      else if (madeIn(name).length > 1) out.push(`the state ${name} is made in ${madeIn(name).map(base).join(' and ')}`);
    }
  }
  return out;
}

/**
 * Rule 5a: no file of the family loads aa.ts at run time, and one takes from
 * aa.ts only types aa.ts still declares, in a whole `import type` statement;
 * each loads at run time only files of the family before it in FAMILY (a
 * whole `import type` statement loads nothing); nothing else in the app
 * imports a file of the family but aa.ts.
 */
function cycleProblems(q) {
  const out = [];
  for (const f of NEW_FILES) {
    for (const e of familyEdges(q, f)) {
      if (e.to === AA) {
        if (!e.typeOnly) out.push(`${base(f)}:${e.line} loads aa.ts at run time (${e.text}…)`);
        else if (e.names.some((n) => homeOf(n) !== AA)) out.push(`${base(f)}:${e.line} takes types from aa.ts (${e.text}…), not from the file that declares them`);
      }
      else if (!e.typeOnly && FAMILY.indexOf(e.to) >= FAMILY.indexOf(f)) out.push(`${base(f)}:${e.line} loads ${base(e.to)} at run time, which is not before it in the family's order (${e.text}…)`);
    }
    const closure = q.importClosure(f).files;
    const later = FAMILY.slice(FAMILY.indexOf(f) + 1).filter((g) => closure.includes(g));
    if (later.length > 0) out.push(`the run-time import closure of ${base(f)} contains ${later.map(base).join(', ')}`);
  }
  for (const rel of q.scanTree('src')) {
    if (FAMILY.includes(rel)) continue;
    for (const i of q.imports(rel)) {
      const to = q.resolveModule(rel, i.module);
      if (NEW_FILES.includes(to)) out.push(`${rel}:${i.line} imports ${base(to)} directly`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1-3. The names, the declarations and the imports
// ---------------------------------------------------------------------------

/** Runs `fn` and turns a throw into one problem, so a rule never ends the suite. */
function guarded(fn) {
  try {
    return fn();
  } catch (e) {
    return [`the rule threw: ${e && e.message}`];
  }
}

/** A query of the tree with one file's text changed; null (and a FAIL line) when the anchor is gone. */
function overlayMutant(label, rel, from, to) {
  const text = appSource.text(rel);
  if (!text.includes(from)) {
    check(`…mutant could be built: ${label}`, false, `mutation anchor not found in ${rel}: ${from.slice(0, 80)}`);
    return null;
  }
  return appSource.withOverlay({ [rel]: text.replace(from, to) });
}

/** A mutant check: `rule` must report, on the mutant tree, a problem that matches `expected` (the part of the rule the mutant aims at). */
function caught(label, rule, expected, q) {
  if (q === null) return;
  const problems = guarded(() => rule(q));
  check(`…mutant caught: ${label}`, problems.some((p) => expected.test(p)), problems.length === 0 ? 'the rule reported nothing' : `reported only: ${problems.join('; ')}`);
}

/** The text of the top-level declaration `name` in `rel` with its leading comment, or null. */
function declarationSource(rel, name) {
  const sf = appSource.parse(rel);
  const st = sf.statements.find((s) => declared(s).includes(name));
  return st ? appSource.text(rel).slice(st.getFullStart(), st.end) : null;
}

console.log('check-aa-split: the names aa.ts exports, the declarations and the imports');
{
  const q = appSource;
  const before = Object.keys(BEFORE.exports).length;
  const l = listProblems();
  check(`the lists name ${[...HOME.keys()].length} moved declarations (${Object.entries(MOVED_TO).map(([f, n]) => `${n.length} to ${base(f)}`).join(', ')}), each declared in aa.ts before, once, in aa.ts's order`, l.length === 0, l.join('; '));
  const movedExported = Object.keys(BEFORE.exports).filter((n) => homeOf(n) !== AA).length;
  const e = guarded(() => exportProblems(q));
  check(`aa.ts exports exactly the ${before} names it exported before (fixture of 6594166), each of its kind, but the ${Object.keys(REMOVED_DECLARATIONS).length} listed removals (${Object.keys(REMOVED_DECLARATIONS).join(', ')}), and the ${Object.keys(ADDED_EXPORTS).length} listed additions (${Object.keys(ADDED_EXPORTS).join(', ')}); the ${movedExported} moved ones are the declarations in their files, the other ${before - movedExported} aa.ts's own`,
    e.length === 0, e.join('; '));
  const f = guarded(() => functionProblems(q));
  const fnCount = Object.values(BEFORE.exports).filter((k) => k === 'function').length;
  check(`findExported through aa.ts reaches, for each of the ${fnCount} exported functions, the function findFunction finds in its file`, f.length === 0, f.join('; '));
  const c = guarded(() => copyProblems(q));
  check(`each of the ${BEFORE.declarations.length} declarations but the ${Object.keys(REMOVED_DECLARATIONS).length} listed removals, which no file declares, exists once, in its file (${FAMILY.map((x) => `${BEFORE_DECLARED.filter((n) => homeOf(n) === x && !Object.hasOwn(REMOVED_DECLARATIONS, n)).length} in ${base(x)}`).join(', ')}), in its earlier order, and so does each of the ${Object.keys(ADDED_DECLARATIONS).length} listed additions (${Object.keys(ADDED_DECLARATIONS).join(', ')}); no file names a moved private name it does not import; each new file's export clause names exactly the private declarations the family imports from it`,
    c.length === 0, c.join('; '));
  const t = guarded(() => textProblems(q));
  check(`every declaration, moved or not, has its text from before the move (sha256 of the normalized text); the ${Object.keys(CHANGED_TEXT).length} listed as changed (${Object.keys(CHANGED_TEXT).join(', ')}) have it once their listed edits are undone`, t.length === 0, t.join('; '));
  const i = guarded(() => importProblems(q));
  check(`every name a file of the family imports is the export aa.ts imported under that name before, or a name of the family from the file that declares it (from aa.ts only a name aa.ts still declares), or the ${Object.keys(ADDED_IMPORTS).length} listed addition (${Object.keys(ADDED_IMPORTS).join(', ')}); and no earlier import is lost but the ${Object.keys(REMOVED_IMPORTS).length} listed (${Object.keys(REMOVED_IMPORTS).join(', ')})`,
    i.length === 0, i.join('; '));
  const s = guarded(() => stateProblems(q));
  check(`each of the ${BEFORE.state.length} pieces of module state is made once, in one file: ${BEFORE.state.map((n) => `${n} (${base(homeOf(n))})`).join(', ')}; and the listed addition${Object.keys(ADDED_STATE).length === 1 ? '' : 's'} ${Object.entries(ADDED_STATE).map(([n, file]) => `${n} (${base(file)})`).join(', ')}`,
    s.length === 0, s.join('; '));
  const y = guarded(() => cycleProblems(q));
  check(`no file of the family loads aa.ts or takes from it a type it no longer declares; each loads at run time only files before it in the order ${FAMILY.map(base).join(', ')} (types in whole \`import type\` statements); no other app file imports a file of the family but aa.ts`,
    y.length === 0, y.join('; '));

  // The mutants: overlays of one or two files.
  const aaText = q.text(AA);
  const subText = q.text(SUB);
  caught('a name dropped from aa.ts\'s re-export (assertAaLaneFree)', exportProblems, /no longer exports assertAaLaneFree/,
    overlayMutant('dropped name', AA, '  assertAaLaneFree,\n  AaLaneRefusalError,\n  isAaLaneRefusalError,\n  aaResendNeedsSameWay,\n', '  AaLaneRefusalError,\n  isAaLaneRefusalError,\n  aaResendNeedsSameWay,\n'));
  {
    // A copy of shortUserOpHash in another module, and aa.ts exporting that one: same text, wrong declaration.
    const decl = /\/\*\*[^]*?\*\/\nexport function shortUserOpHash[^]*?\n}\n/.exec(subText)?.[0];
    const m = decl ? overlayMutant('wrong module', AA, '  readPhoneOperationStates,\n  shortUserOpHash,\n', '  readPhoneOperationStates,\n') : null;
    if (decl && m) {
      const wrong = m.withOverlay({ 'src/wallet/aa-wrong.ts': decl, [AA]: m.text(AA).replace("} from './aa-submit.ts';", "} from './aa-submit.ts';\nexport { shortUserOpHash } from './aa-wrong.ts';") });
      caught('a name re-exported from the wrong module (shortUserOpHash from a copy in aa-wrong.ts)', exportProblems, /exports shortUserOpHash from .*aa-wrong/, wrong);
      check('…and that mutant keeps the text of the declaration (only the origin rule can see it)', guarded(() => textProblems(wrong)).length === 0);
    } else if (!decl) check('…mutant could be built: wrong module', false, 'shortUserOpHash not found in aa-submit.ts');
  }
  {
    const copy = `\n${declarationText(q, SUB, 'submitWithPendingRecord').replace(/^export /, '')}\n`;
    const m = q.withOverlay({ [AA]: `${aaText}${copy}` });
    caught('a moved function left behind as a second copy in aa.ts (submitWithPendingRecord)', copyProblems, /submitWithPendingRecord is also declared in src\/wallet\/aa\.ts/, m);
  }
  caught('a piece of module state duplicated in aa.ts (its own broadcastRecorders)', stateProblems, /broadcastRecorders is made in|state broadcastRecorders/,
    q.withOverlay({ [AA]: `${aaText}\nconst broadcastRecorders = new Set<AaBroadcastRecorder>();\n` }));
  caught('a moved private name used in aa.ts without being imported (gasStandInHashes, inside aaGasEstimateField)', copyProblems, /aa\.ts names gasStandInHashes/,
    overlayMutant('private name', AA, "  return source === 'pre-checked' ? { gasEstimate: 'pre-checked' } : {};", "  void gasStandInHashes;\n  return source === 'pre-checked' ? { gasEstimate: 'pre-checked' } : {};"));
  caught('a moved declaration changed on the way (the stand-in memory 64 to 65)', textProblems, /GAS_STAND_IN_MEMORY in src\/wallet\/aa-submit\.ts differs/,
    overlayMutant('changed text', SUB, 'const GAS_STAND_IN_MEMORY = 64;', 'const GAS_STAND_IN_MEMORY = 65;'));
  caught('a declaration that stayed changed on the way (aaQuoteSpendInput counting a sponsored fee)', textProblems, /aaQuoteSpendInput in src\/wallet\/aa\.ts differs/,
    overlayMutant('changed staying text', AA, 'fee: quote.sponsored ? 0n : quote.fee };', 'fee: quote.sponsored ? 1n : quote.fee };'));
  {
    // shortUserOpHash moved below isAaLaneBusyError: the same declarations in another order.
    const a = /\/\*\*[^]*?\*\/\nexport function shortUserOpHash[^]*?\n}\n/.exec(subText)?.[0];
    const anchor = "/** True for the guard's refusal";
    if (!a || !subText.includes(anchor)) check('…mutant could be built: two moved declarations swapped', false, 'shortUserOpHash or isAaLaneBusyError not found in aa-submit.ts');
    else {
      const swapped = subText.replace(a, '').replace(anchor, `${a}\n${anchor}`);
      caught('two moved declarations swapped (shortUserOpHash after the guard\'s error)', copyProblems, /aa-submit\.ts declares the moved names in another order/, q.withOverlay({ [SUB]: swapped }));
    }
  }
  caught('aa-submit.ts taking t from another module than aa.ts did', importProblems, /aa-submit\.ts imports t as/,
    overlayMutant('import target', SUB, "import { t } from '../i18n/index.ts';", "import { t } from '../i18n/en.ts';"));
  caught('another file importing aa-submit.ts directly (sessions.ts)', cycleProblems, /sessions\.ts:\d+ imports aa-submit\.ts directly/,
    overlayMutant('direct import', 'src/wallet/sessions.ts', "from './aa.ts';", "from './aa.ts';\nimport { shortUserOpHash as _s } from './aa-submit.ts';"));
  {
    // From aa.ts a file of the family may take, in a whole `import type`, only a type aa.ts still declares.
    const typeFromAa = q.withOverlay({ [SUB]: `import type { AaChainConfig } from './aa.ts';\n${subText}` });
    caught('aa-submit.ts taking a type that moved to aa-config.ts (AaChainConfig) from aa.ts', cycleProblems, /aa-submit\.ts:\d+ takes types from aa\.ts/, typeFromAa);
    caught('…the same mutant, seen by the import rule', importProblems, /aa-submit\.ts imports AaChainConfig from aa\.ts/, typeFromAa);
    caught('aa-submit.ts loading aa.ts at run time for a value aa.ts still declares (sendAa)', cycleProblems, /aa-submit\.ts:\d+ loads aa\.ts at run time/,
      q.withOverlay({ [SUB]: `import { sendAa as _send } from './aa.ts';\n${subText}` }));
  }
  caught('a statement that runs at load time added to aa-submit.ts', copyProblems, /neither a declaration nor an import/, q.withOverlay({ [SUB]: `${subText}\nbroadcastRecorders.clear();\n` }));

  // The lists of changes made on purpose allow those changes only.
  caught('an unlisted change inside a declaration listed as changed (submitWithPendingRecord forgetting records it did not create)', textProblems,
    /submitWithPendingRecord in src\/wallet\/aa-submit\.ts differs from its text before the move beyond the changes listed/,
    overlayMutant('unlisted change in a listed declaration', SUB, "        if (state !== 'created') continue;\n", "        if (state === 'failed') continue;\n"));
  caught('a listed change no longer in the code (sendAa not handing its lane decision to the funnel)', textProblems, /the change listed for sendAa is not in its text/,
    overlayMutant('listed change gone', AA, '      laneDecision,\n      (beforeSend) =>\n        client.sendCalls(owner, quote.calls, fees, {', '      (beforeSend) =>\n        client.sendCalls(owner, quote.calls, fees, {'));
  caught('an unlisted declaration and module state added to aa-submit.ts (a second registry of lane decisions)', copyProblems, /shadowDecisions is declared in aa-submit\.ts but was not declared in aa\.ts before/,
    q.withOverlay({ [SUB]: `${subText}\nconst shadowDecisions = new WeakSet<object>();\n` }));
  caught('…the same mutant, seen by the state rule', stateProblems, /shadowDecisions is new module state/,
    q.withOverlay({ [SUB]: `${subText}\nconst shadowDecisions = new WeakSet<object>();\n` }));
  caught('an unlisted export added to aa.ts (a value of its own)', exportProblems, /aa\.ts now also exports extraExportedName/,
    q.withOverlay({ [AA]: `${aaText}\nexport const extraExportedName = 1;\n` }));
  caught('a listed export no longer exported (AaLaneDecision dropped from aa.ts\'s type re-export)', exportProblems, /AaLaneDecision is listed as an export aa\.ts gained, but aa\.ts does not export it/,
    overlayMutant('listed export gone', AA, '  AaLaneContext,\n  AaLaneDecision,\n', '  AaLaneContext,\n'));
  caught('a listed addition declared in the wrong file (readLane in aa.ts as well)', copyProblems, /readLane, listed as added in src\/wallet\/aa-submit\.ts, is declared 1 times there and 1 times in the other files/,
    q.withOverlay({ [AA]: `${aaText}\nfunction readLane(): void {}\n` }));
  // The removed constants, and the changed declarations that read their entries.
  caught('a constant listed as removed declared again (KERNEL_BUNDLER_NOTE in aa-config.ts)', copyProblems, /KERNEL_BUNDLER_NOTE, listed as removed, is still declared in aa-config\.ts/,
    q.withOverlay({ [CONFIG]: `${q.text(CONFIG)}\nexport const KERNEL_BUNDLER_NOTE = 'x';\n` }));
  caught('a constant listed as removed exported by aa.ts again (PREVIEW_AA_BATCH_NOTE)', exportProblems, /PREVIEW_AA_BATCH_NOTE is listed as removed, but aa\.ts still exports it/,
    q.withOverlay({ [AA]: `${aaText}\nexport const PREVIEW_AA_BATCH_NOTE = 'x';\n` }));
  caught('an unlisted change inside a declaration listed as changed (kernelDeploymentNote giving the no-bundler sentence for an empty URL only)', textProblems,
    /kernelDeploymentNote in src\/wallet\/aa-wording\.ts differs from its text before the move beyond the changes listed/,
    overlayMutant('unlisted change in kernelDeploymentNote', WORDING, "  if (!bundlerUrl) return translateIn('en', 'aa.kernelNote.noBundler');", "  if (bundlerUrl === '') return translateIn('en', 'aa.kernelNote.noBundler');"));
  caught('a listed change no longer in the code (kernelDeploymentNote giving the neutral sentence for Alchemy\'s bundler)', textProblems, /the change listed for kernelDeploymentNote is not in its text/,
    overlayMutant('listed change in kernelDeploymentNote gone', WORDING, "isAlchemyBundlerUrl(bundlerUrl) ? 'aa.kernelNote.alchemy' : 'aa.kernelNote.neutral'", "isAlchemyBundlerUrl(bundlerUrl) ? 'aa.kernelNote.neutral' : 'aa.kernelNote.alchemy'"));
  caught('the listed import added taken from another module (translateIn from en.ts in aa-display.ts)', importProblems, /aa-display\.ts imports translateIn as src\/i18n\/en\.ts#translateIn/,
    overlayMutant('added import target', DISPLAY, "import { translateIn } from '../i18n/index.ts';", "import { translateIn } from '../i18n/en.ts';"));
  caught('an import listed as removed taken again (PREVIEW_AA_NOTE in aa.ts)', importProblems, /PREVIEW_AA_NOTE, listed as an import removed, is imported again/,
    overlayMutant('removed import back', AA, "import './simulation.ts';", "import { PREVIEW_AA_NOTE } from './simulation.ts';"));

  // The files the later moves made: one mutant per rule and file.
  const later = [
    [CONFIG, () => {
      const cfg = q.text(CONFIG);
      caught('a name of aa-config.ts dropped from aa.ts\'s re-export (getAaConfig)', exportProblems, /no longer exports getAaConfig/,
        overlayMutant('dropped config name', AA, '  getAaConfig,\n', ''));
      const copyIn = Object.hasOwn(MOVED_TO, WORDING) ? WORDING : AA;
      caught(`a moved function of aa-config.ts left behind in ${base(copyIn)} too (normalizeEntry)`, copyProblems, new RegExp(`normalizeEntry is also declared in ${copyIn.replace(/\./g, '\\.')}`),
        HOME.get('normalizeEntry') === CONFIG && Object.hasOwn(MOVED_TO, WORDING) ? q.withOverlay({ [WORDING]: `${q.text(WORDING)}\n${declarationText(q, CONFIG, 'normalizeEntry')}\n` }) : q.withOverlay({ [AA]: `${aaText}\n${declarationText(q, CONFIG, 'normalizeEntry')}\n` }));
      caught('aa-config.ts\'s configuration listeners made again in another file', stateProblems, /configChangedListeners is made in/,
        q.withOverlay({ [AA]: `${aaText}\nconst configChangedListeners = new Set<() => void>();\n` }));
      caught('a moved declaration of aa-config.ts changed on the way (the fee floor headroom 100 to 101)', textProblems, /AA_FEE_FLOOR_HEADROOM_PERCENT in src\/wallet\/aa-config\.ts differs/,
        overlayMutant('changed config text', CONFIG, 'export const AA_FEE_FLOOR_HEADROOM_PERCENT = 100n;', 'export const AA_FEE_FLOOR_HEADROOM_PERCENT = 101n;'));
      caught('a moved declaration of aa-config.ts changed on the way (setAaFactory\'s feature check removed)', textProblems, /setAaFactory in src\/wallet\/aa-config\.ts differs/,
        overlayMutant('changed config function', CONFIG, "  assertFeatureAllowed('simple-account', chainId);\n", ''));
      {
        const fee = "/** Title when the bundler's minimum fee rose above the reviewed fees (reason 'floor'). */\nexport const AA_FEE_ROSE_TITLE = 'The network fee rose. Please review again.';\n\n";
        caught('two declarations of aa-config.ts swapped (AA_FEE_ROSE_TITLE after AA_GAS_GREW_TITLE)', copyProblems, /aa-config\.ts declares the moved names in another order/,
          cfg.includes(fee) ? q.withOverlay({ [CONFIG]: cfg.replace(fee, '').replace("export const AA_GAS_GREW_TITLE = 'The gas estimate grew. Please review again.';\n", `export const AA_GAS_GREW_TITLE = 'The gas estimate grew. Please review again.';\n\n${fee.trimEnd()}\n`) }) : overlayMutant('config swap', CONFIG, fee, ''));
      }
      caught('aa-config.ts taking assertSecureEndpointUrl from another module than aa.ts did', importProblems, /aa-config\.ts imports assertSecureEndpointUrl as/,
        overlayMutant('config import target', CONFIG, "import { assertSecureEndpointUrl } from '../config/endpoint-url.ts';", "import { assertSecureEndpointUrl } from '../config/endpoint-probe.ts';"));
      caught('aa-config.ts importing ethCall from aa.ts instead of aa-submit.ts', importProblems, /aa-config\.ts imports ethCall from aa\.ts/,
        overlayMutant('config imports aa.ts', CONFIG, "import { ethCall } from './aa-submit.ts';", "import { ethCall } from './aa.ts';"));
      caught('…the same mutant, seen by the cycle rule (aa-config.ts loading aa.ts at run time)', cycleProblems, /aa-config\.ts:\d+ loads aa\.ts at run time/,
        overlayMutant('config loads aa.ts', CONFIG, "import { ethCall } from './aa-submit.ts';", "import { ethCall } from './aa.ts';"));
      caught('another file importing aa-config.ts directly (sessions.ts)', cycleProblems, /sessions\.ts:\d+ imports aa-config\.ts directly/,
        overlayMutant('direct config import', 'src/wallet/sessions.ts', "from './aa.ts';", "from './aa.ts';\nimport { getAaConfig as _g } from './aa-config.ts';"));
      caught('aa-config.ts exporting a private declaration no file of the family imports (normalizeEntry)', copyProblems, /aa-config\.ts's export clause names normalizeEntry/,
        overlayMutant('config export clause', CONFIG, 'export { aaGasGrewMessage, chainNameForMessage };', 'export { aaGasGrewMessage, chainNameForMessage, normalizeEntry };'));
      caught('a listed export for the family that is not exported (chainNameForMessage)', copyProblems, /aa-config\.ts's export clause does not name chainNameForMessage/,
        overlayMutant('config export clause short', CONFIG, 'export { aaGasGrewMessage, chainNameForMessage };', 'export { aaGasGrewMessage };'));
    }],
    [CLIENT, () => {
      caught('a moved declaration of aa-client.ts changed on the way (the USDC estimation ceiling)', textProblems, /TOKEN_GAS_ESTIMATION_CEILING in src\/wallet\/aa-client\.ts differs/,
        overlayMutant('changed client text', CLIENT, 'export const TOKEN_GAS_ESTIMATION_CEILING = 1_500_000n;', 'export const TOKEN_GAS_ESTIMATION_CEILING = 1_600_000n;'));
      caught('aa-config.ts loading aa-client.ts at run time (a file after it)', cycleProblems, /aa-config\.ts:\d+ loads aa-client\.ts at run time, which is not before it/,
        q.withOverlay({ [CONFIG]: `import { addressOnlyOwner as _o } from './aa-client.ts';\n${q.text(CONFIG)}` }));
      caught('aa-submit.ts taking its two types with `import { type … }` from aa-client.ts (which Node keeps as a load)', cycleProblems, /aa-submit\.ts:\d+ loads aa-client\.ts at run time, which is not before it/,
        overlayMutant('submit value import', SUB, "import type { AaClientBundle, AaSendQuote } from './aa-client.ts';", "import { type AaClientBundle, type AaSendQuote } from './aa-client.ts';"));
      caught('aa-submit.ts taking its two types from aa.ts again (the barrel, not the file that declares them)', cycleProblems, /aa-submit\.ts:\d+ takes types from aa\.ts/,
        overlayMutant('submit types from aa.ts', SUB, "import type { AaClientBundle, AaSendQuote } from './aa-client.ts';", "import type { AaClientBundle, AaSendQuote } from './aa.ts';"));
      caught('aa-client.ts exporting tokenGasClient no more, while aa.ts calls it', copyProblems, /aa-client\.ts's export clause does not name tokenGasClient/,
        overlayMutant('client export clause', CLIENT, 'export { tokenGasClient };', ''));
    }],
    [COLD, () => {
      caught('a moved declaration of aa-cold.ts changed on the way (the watched owner\'s account index 0 to 1)', textProblems, /COLD_AA_ACCOUNT_INDEX in src\/wallet\/aa-cold\.ts differs/,
        overlayMutant('changed cold text', COLD, 'export const COLD_AA_ACCOUNT_INDEX = 0;', 'export const COLD_AA_ACCOUNT_INDEX = 1;'));
      caught('a name of aa-cold.ts dropped from aa.ts\'s re-export (createColdOwnerAaClient)', exportProblems, /no longer exports createColdOwnerAaClient/,
        overlayMutant('dropped cold name', AA, '  createColdOwnerAaClient,\n', ''));
    }],
    [WORDING, () => {
      caught('a sentence of aa-wording.ts changed on the way (AA_FUNDING_TITLE)', textProblems, /AA_FUNDING_TITLE in src\/wallet\/aa-wording\.ts differs/,
        overlayMutant('changed wording', WORDING, "export const AA_FUNDING_TITLE = 'Your smart account needs funds first.';", "export const AA_FUNDING_TITLE = 'Your smart account needs funds.';"));
      caught('aa-wording.ts taking t from another module than aa.ts did', importProblems, /aa-wording\.ts imports t as/,
        overlayMutant('wording import target', WORDING, "import { t, translateIn } from '../i18n/index.ts';", "import { t, translateIn } from '../i18n/en.ts';"));
      if (!q.text(WORDING).includes('gwei')) check('…mutant could be built: homonym gone', false, 'aa-wording.ts does not name gwei');
      else {
        caught('a name of its own listed for aa-wording.ts that it no longer names (gwei renamed)', copyProblems, /gwei is listed as a name of aa-wording\.ts's own/,
          q.withOverlay({ [WORDING]: q.text(WORDING).split('gwei').join('gweiText') }));
      }
    }],
    [DISPLAY, () => {
      const display = q.text(DISPLAY);
      caught('a private name of aa-config.ts used in aa-display.ts without being imported (normalizeEntry)', copyProblems, /aa-display\.ts names normalizeEntry, which moved to aa-config\.ts/,
        overlayMutant('display private name', DISPLAY, 'export function forgetSmartAccountAddress(address?: string): void {\n', 'export function forgetSmartAccountAddress(address?: string): void {\n  void normalizeEntry;\n'));
      caught('a moved declaration of aa-display.ts changed on the way (the transaction hash pattern)', textProblems, /TX_HASH_PATTERN in src\/wallet\/aa-display\.ts differs/,
        overlayMutant('changed display text', DISPLAY, 'const TX_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;', 'const TX_HASH_PATTERN = /^0x[0-9a-fA-F]{40,64}$/;'));
      caught('the address cache made a second time (in aa.ts)', stateProblems, /smartAccountAddressCache is made in/,
        q.withOverlay({ [AA]: `${aaText}\nconst smartAccountAddressCache = new Map<string, unknown>();\n` }));
      caught('a statement that runs at load time added to aa-display.ts', copyProblems, /aa-display\.ts:\d+ is a statement that is neither/,
        q.withOverlay({ [DISPLAY]: `${display}\nsmartAccountAddressCache.clear();\n` }));
      caught('aa-wording.ts loading aa-display.ts at run time (a file after it)', cycleProblems, /aa-wording\.ts:\d+ loads aa-display\.ts at run time/,
        q.withOverlay({ [WORDING]: `import { SMART_ACCOUNT_DEPLOYED_NOTE as _d } from './aa-display.ts';\n${q.text(WORDING)}` }));
      caught('aa-display.ts importing settleAaOperationIncluded from aa-config.ts (not the file that declares it)', importProblems, /aa-display\.ts imports settleAaOperationIncluded as src\/wallet\/aa-config\.ts#settleAaOperationIncluded; it is declared in src\/wallet\/aa-submit\.ts/,
        overlayMutant('display import from the wrong file', DISPLAY, "import { settleAaOperationIncluded } from './aa-submit.ts';", "import { settleAaOperationIncluded } from './aa-config.ts';"));
    }],
  ];
  for (const [file, run] of later) {
    if (Object.hasOwn(MOVED_TO, file)) run();
  }
}

// ---------------------------------------------------------------------------
// 4. One instance of the state, loaded under Node
// ---------------------------------------------------------------------------

const LANE_CHAIN = 'eip155:11155111';
const SENDER = '0x1111111111111111111111111111111111111111';
const OWNER = '0x2222222222222222222222222222222222222222';

/** A Kernel configuration complete enough for loadSmartAccountAddress on Sepolia (the fake node of fakes-kernel.mjs answers it). */
async function displayScenario(aa, display, problems) {
  const { KERNEL_V3_3 } = await import('@shiba-wallet/chains-evm');
  const { fakeKernelNode, OWNER_0 } = await import('./fakes-kernel.mjs');
  const config = {
    bundlerUrl: 'https://bundler.example', bundlerVerifiedAt: 'x', bundlerChainIdVerified: null, accountType: 'kernel-v3.3',
    factory: KERNEL_V3_3.factory, factoryImplementation: KERNEL_V3_3.implementation, kernelMetaFactory: KERNEL_V3_3.metaFactory,
    kernelValidator: KERNEL_V3_3.ecdsaValidator, kernelAccountId: KERNEL_V3_3.accountId, factoryVerifiedAt: 'x',
    paymasterUrl: null, paymasterContext: null, paymasterVerifiedAt: null, bundlerUrlIgnoredReason: null, paymasterUrlIgnoredReason: null,
    eip7702Owners: [], recoveredAccounts: [], chain: LANE_CHAIN,
  };
  const calls = [];
  const node = fakeKernelNode({ chainIdHex: '0xaa36a7', calls });
  const options = { nodeUrl: 'https://node.example', chainId: 11155111n, accountIndex: 0, ownerAddress: OWNER_0, transportFor: () => node };
  aa.forgetSmartAccountAddress();
  const first = await aa.loadSmartAccountAddress(config, options);
  const afterFirst = calls.length;
  const second = await display.loadSmartAccountAddress(config, options);
  if (first === null || second !== first || calls.length !== afterFirst) problems.push(`the address read through aa.ts is not the one aa-display.ts's cache answers (${calls.length - afterFirst} more requests)`);
  aa.forgetSmartAccountAddress(first?.address);
  await display.loadSmartAccountAddress(config, options);
  if (calls.length === afterFirst) problems.push('forgetSmartAccountAddress through aa.ts did not empty the cache aa-display.ts reads (no new request)');
  aa.forgetSmartAccountAddress();
}

/** What a loaded family (aa.ts and the module of each file) shows about its state; [] when the state is one. */
async function runtimeProblems(aa, mods) {
  const out = [];
  for (const [name, kind] of Object.entries(BEFORE.exports)) {
    const home = homeOf(name);
    if (home === AA || !['function', 'class', 'variable'].includes(kind) || Object.hasOwn(REMOVED_DECLARATIONS, name)) continue;
    if (typeof mods[home][name] === 'undefined') out.push(`${base(home)} does not export the value ${name} at run time`);
    else if (aa[name] !== mods[home][name]) out.push(`aa.ts's ${name} is not ${base(home)}'s`);
  }
  const sub = mods[SUB];
  const calls = [];
  const record = { kind: 'userop', chain: LANE_CHAIN, userOpHash: '0xaa00', sender: SENDER, owner: OWNER, sentAt: Date.now() };
  // The funnel requires the lane guard's answer: asked through aa.ts before the recorder below lists anything, so the
  // lane is free and nothing is read; the funnel of aa-submit.ts must accept it (one registry of answers).
  const offline = async () => {
    throw new Error('offline');
  };
  let decision = null;
  try {
    decision = await aa.assertAaLaneFree({ chain: LANE_CHAIN, sender: SENDER, key: 0n, node: offline, bundler: offline });
  } catch (e) {
    out.push(`the guard through aa.ts refused a lane on which nothing is recorded: ${e && e.message}`);
  }
  const off = aa.addAaBroadcastRecorder({
    record: async (e) => {
      calls.push(`record ${e.userOpHash}`);
      return 'created';
    },
    forget: async () => undefined,
    settle: async (k) => {
      calls.push(`settle ${k.userOpHash}`);
    },
    pending: async () => [record],
  });
  const heard = [];
  const offSent = aa.addAaOperationSentListener((e) => {
    heard.push(e.userOpHash);
  });
  let configHeard = 0;
  const offConfig = mods[CONFIG] ? aa.addAaConfigChangedListener(() => {
    configHeard += 1;
  }) : () => undefined;
  try {
    const base0 = { chain: LANE_CHAIN, sender: SENDER, owner: OWNER, bundler: async () => null, kind: 'send', resend: null };
    const answer = await sub.submitWithPendingRecord(base0, decision, async (beforeSend) => {
      await beforeSend({ nonce: 7n }, '0xaa00');
      return { userOpHash: '0xAA01', gasEstimateSource: 'pre-checked' };
    }).catch((e) => {
      out.push(`aa-submit.ts's funnel refused the lane decision made through aa.ts: ${e && e.message}`);
      return null;
    });
    if (answer !== null && answer?.accepted !== 'answer') out.push(`the funnel answered ${json(answer)}`);
    if (!calls.includes('record 0xaa00')) out.push(`a recorder registered through aa.ts was not called by aa-submit.ts's funnel (${json(calls)})`);
    if (aa.aaGasStandInUsed('0xaa01') !== true) out.push('the stand-in the funnel remembered is not seen by aa.ts\'s aaGasStandInUsed');
    await aa.settleAaOperationIncluded(LANE_CHAIN, '0xaa01');
    if (!calls.includes('settle 0xaa01')) out.push('settleAaOperationIncluded through aa.ts did not reach the recorder');
    sub.notifyAaOperationSent({ ...base0, userOpHash: '0xaa02', sentAt: 1 });
    if (!heard.includes('0xaa02')) out.push('a listener registered through aa.ts did not hear aa-submit.ts\'s notifyAaOperationSent');
    const failing = async () => {
      throw new Error('offline');
    };
    const states = await aa.readPhoneOperationStates({ node: failing, bundler: failing, sender: SENDER }, ['0xAA00']);
    if (states.length !== 1 || states[0].record !== record) out.push(`the guard's reads through aa.ts do not see the recorder's records (${json(states)})`);
    const quote = {};
    const lane = { chain: LANE_CHAIN, sender: SENDER, key: 0n, node: failing, bundler: failing };
    aa.registerAaQuoteLane(quote, lane);
    if (aa.aaQuoteLane(quote) !== lane) out.push('the lane registered beside a quote is not found again');
    if (mods[CONFIG]) {
      // A save made by aa-config.ts's own code (forgetting a network the user added) tells a listener registered through aa.ts.
      const custom = 'eip155:4242424242';
      // The record's key for the primary profile (store-keys.ts STORE_KEYS.aaConfig).
      const store = memoryStore({ 'shiba-wallet.aa-config.v1': JSON.stringify({ [custom]: { bundlerUrl: 'https://bundler.example' } }) });
      const forgot = await mods[CONFIG].forgetAaConfigForChain(custom, store);
      if (forgot !== true) out.push('aa-config.ts did not find the stored entry of the network the user added');
      if (configHeard !== 1) out.push(`a configuration listener registered through aa.ts heard ${configHeard} saves of aa-config.ts, not 1`);
    }
    if (mods[DISPLAY]) await displayScenario(aa, mods[DISPLAY], out);
  } catch (e) {
    out.push(`threw: ${e && e.message}`);
  } finally {
    off();
    offSent();
    offConfig();
  }
  return out;
}

console.log('check-aa-split: one instance of the state, loaded under Node');
{
  let aa = null;
  const mods = {};
  try {
    aa = await import('../src/wallet/aa.ts');
    for (const f of NEW_FILES) mods[f] = await import(`../${f}`);
  } catch (e) {
    check('aa.ts and the files of the family load under Node', false, String(e && e.message));
  }
  if (aa && Object.keys(mods).length === NEW_FILES.length) {
    const p = await runtimeProblems(aa, mods);
    check('every moved value aa.ts exports is its file\'s own object; a recorder and a listener registered through aa.ts are the ones the funnel, the stand-in memory, settle and the guard\'s reads use; a lane decision made through aa.ts is one the funnel accepts; a quote\'s lane stays aa.ts\'s; a configuration listener registered through aa.ts hears aa-config.ts\'s saves; the address cache aa.ts empties is the one aa-display.ts reads',
      p.length === 0, p.join('; '));

    // Copies of the whole family (writeModuleCopies: aa.ts and every file it re-exports values from, each copy reaching
    // the other copies), with the mutation applied in whichever file holds its anchor.
    let made = 0;
    const copyFamily = async (pairs) => {
      made += 1;
      const w = writeModuleCopies({ root: APP_ROOT, dir: SCRATCH, prefix: `r${made}`, rel: AA, pairs });
      const copyAa = await import(w.url);
      const copies = {};
      for (const f of NEW_FILES) {
        const file = w.files.find((x) => x.endsWith(`-${base(f)}`));
        if (!file) throw new Error(`no copy of ${base(f)} was written`);
        copies[f] = await import(pathToFileURL(file).href);
      }
      return { aa: copyAa, mods: copies };
    };
    {
      let problems;
      try {
        const c = await copyFamily([]);
        problems = await runtimeProblems(c.aa, c.mods);
      } catch (e) {
        problems = [`could not be built: ${e && e.message}`];
      }
      check('(the same checks on an unchanged copy of the whole family: nothing reported)', problems.length === 0, problems.join('; '));
    }
    const runtimeMutant = async (label, pairs) => {
      let problems;
      try {
        const c = await copyFamily(pairs);
        problems = await runtimeProblems(c.aa, c.mods);
      } catch (e) {
        check(`…mutant could be built: ${label}`, false, String(e && e.message));
        return;
      }
      check(`…mutant caught: ${label}`, problems.length > 0, 'nothing reported');
    };
    await runtimeMutant('the recorder registry kept twice (registration into a second set the funnel never reads)', [
      ['const broadcastRecorders = new Set<AaBroadcastRecorder>();', 'const broadcastRecorders = new Set<AaBroadcastRecorder>();\nconst shadowRecorders = new Set<AaBroadcastRecorder>();'],
      ['  broadcastRecorders.add(recorder);', '  shadowRecorders.add(recorder);'],
    ]);
    await runtimeMutant('the stand-in memory kept twice (aaGasStandInUsed reading a second set)', [
      ['const gasStandInHashes = new Set<string>();', 'const gasStandInHashes = new Set<string>();\nconst shadowHashes = new Set<string>();'],
      ['gasStandInHashes.has(userOpHash.toLowerCase())', 'shadowHashes.has(userOpHash.toLowerCase())'],
    ]);
    await runtimeMutant('the lane decisions kept twice (assertAaLaneFree adding to a second set the funnel never reads)', [
      ['const laneDecisions = new WeakSet<AaLaneDecision>();', 'const laneDecisions = new WeakSet<AaLaneDecision>();\nconst shadowDecisions = new WeakSet<AaLaneDecision>();'],
      ['  laneDecisions.add(decision);', '  shadowDecisions.add(decision);'],
    ]);
    await runtimeMutant('the guard reading its records from a second registry', [
      ['const broadcastRecorders = new Set<AaBroadcastRecorder>();', 'const broadcastRecorders = new Set<AaBroadcastRecorder>();\nconst shadowRecorders = new Set<AaBroadcastRecorder>();'],
      ['  for (const recorder of [...broadcastRecorders]) {\n    if (!recorder.pending) continue;', '  for (const recorder of [...shadowRecorders]) {\n    if (!recorder.pending) continue;'],
    ]);
    if (mods[CONFIG]) {
      await runtimeMutant('the configuration listeners kept twice (registration into a second set the saves never tell)', [
        ['const configChangedListeners = new Set<AaConfigChangedListener>();', 'const configChangedListeners = new Set<AaConfigChangedListener>();\nconst shadowListeners = new Set<AaConfigChangedListener>();'],
        ['  configChangedListeners.add(listener);', '  shadowListeners.add(listener);'],
      ]);
    }
    if (mods[DISPLAY]) {
      await runtimeMutant('the address cache kept twice (forgetSmartAccountAddress emptying a second map)', [
        ['const smartAccountAddressCache = new Map<string, SmartAccountAddressInfo>();', 'const smartAccountAddressCache = new Map<string, SmartAccountAddressInfo>();\nconst shadowCache = new Map<string, SmartAccountAddressInfo>();'],
        ['    smartAccountAddressCache.clear();\n    return;', '    shadowCache.clear();\n    return;'],
        ['  for (const [key, info] of smartAccountAddressCache) {\n    if (info.address.toLowerCase() === lower) smartAccountAddressCache.delete(key);', '  for (const [key, info] of shadowCache) {\n    if (info.address.toLowerCase() === lower) shadowCache.delete(key);'],
      ]);
    }
  }
}

// ---------------------------------------------------------------------------
// 5. No cycle at run time: the order Node evaluates the modules, and the
//    bundle's transform
// ---------------------------------------------------------------------------

console.log('check-aa-split: the order of evaluation under Node, and the bundle\'s transform');
{
  const expected = [...BEFORE.evaluationOrder];
  expected.splice(expected.indexOf(AA), 0, ...NEW_FILES);
  // The stores' envelope reader (stored-envelope.ts) was added after the record.
  // It imports nothing and only defines functions, so evaluating it changes
  // nothing for any other file; pending-transactions.ts loads it, and Node
  // evaluates it just before inclusion.ts.
  const ENVELOPE = 'src/wallet/stored-envelope.ts';
  expected.splice(expected.indexOf('src/wallet/inclusion.ts'), 0, ENVELOPE);
  // The typed reads of a node's answers (node-reads.ts) were added after the
  // record. They import nothing and only define functions, so evaluating them
  // changes nothing for any other file; balances.ts is the first file to load
  // them, and Node evaluates them just before balances.ts.
  const NODE_READS = 'src/wallet/node-reads.ts';
  expected.splice(expected.indexOf('src/wallet/balances.ts'), 0, NODE_READS);
  const orderProblems = (overrides) => {
    const now = evaluationOrder(APP_ROOT, AA, overrides);
    return same(now, expected) ? [] : [`order now: ${now.join(', ')}`];
  };
  const o = guarded(() => orderProblems(null));
  check(`Node evaluates the same ${BEFORE.evaluationOrder.length} app files in the same order as before when it loads aa.ts, with ${NEW_FILES.map(base).join(', ')} added just before aa.ts in that order, ${base(ENVELOPE)} just before inclusion.ts, and ${base(NODE_READS)} just before balances.ts`, o.length === 0, o.join('; '));
  {
    const PENDING = 'src/wallet/pending-transactions.ts';
    const text = appSource.text(PENDING);
    const line = /\nimport \{[^}]*\} from '\.\/stored-envelope\.ts';\n/.exec(text)?.[0];
    const anchor = "\nimport { readOperationInclusion } from './operation-inclusion.ts';\n";
    if (!line || !text.includes(anchor)) check(`…mutant could be built: pending-transactions.ts loading ${base(ENVELOPE)} later`, false, 'the import of stored-envelope.ts or of operation-inclusion.ts was not found');
    else {
      const later = text.replace(line, '\n').replace(anchor, `${anchor}${line.slice(1)}`);
      const r = guarded(() => orderProblems({ [PENDING]: later }));
      check(`…mutant caught: pending-transactions.ts importing ${base(ENVELOPE)} after operation-inclusion.ts (${base(ENVELOPE)} evaluated later)`, r.length > 0, 'the order did not change');
    }
  }
  for (const f of NEW_FILES) {
    const alone = guarded(() => {
      const files = evaluationOrder(APP_ROOT, f);
      const later = FAMILY.slice(FAMILY.indexOf(f) + 1).filter((g) => files.includes(g));
      return later.length > 0 ? [`loading ${base(f)} alone evaluates ${later.map(base).join(', ')}`] : [];
    });
    check(`loading ${base(f)} alone under Node evaluates no file of the family after it (${FAMILY.slice(FAMILY.indexOf(f) + 1).map(base).join(', ')}): no cycle at run time`, alone.length === 0, alone.join('; '));
  }

  const aaText = appSource.text(AA);
  const firstImport = aaText.indexOf('import {');
  const importLine = /\nimport \{[^}]*\} from '\.\/aa-submit\.ts';\n/.exec(aaText)?.[0];
  if (firstImport < 0 || !importLine) check('…mutant could be built: aa-submit.ts imported first', false, 'the import of aa-submit.ts was not found in aa.ts');
  else {
    const moved = aaText.replace(importLine, '\n');
    const early = `${moved.slice(0, firstImport)}${importLine.slice(1)}${moved.slice(firstImport)}`;
    const r = guarded(() => orderProblems({ [AA]: early }));
    check('…mutant caught: aa.ts importing aa-submit.ts first (aa-submit.ts\'s modules evaluated earlier)', r.length > 0, 'the order did not change');
  }
  {
    // aa.ts keeps importing, for their order alone, the modules only the moved code uses.
    const bare = /\n\/\/ Imported here only so that the modules are evaluated in the order they\n\/\/ were; [^\n]*\nimport '\.\/store-keys\.ts';\n/.exec(aaText)?.[0] ?? /^\/\/ Imported here only so that the modules are evaluated in the order they\n\/\/ were; [^\n]*\nimport '\.\/store-keys\.ts';\n/.exec(aaText)?.[0];
    if (!bare) check('…mutant could be built: aa.ts without its import of store-keys.ts', false, 'the import of store-keys.ts kept for the order was not found in aa.ts');
    else {
      const r = guarded(() => orderProblems({ [AA]: aaText.replace(bare, bare.startsWith('\n') ? '\n' : '') }));
      check('…mutant caught: aa.ts without the import of store-keys.ts it keeps for the order (store-keys.ts evaluated later)', r.length > 0, 'the order did not change');
    }
  }
  {
    // `import { type … }` from a file after it, which Node keeps as a load.
    const first = NEW_FILES[1] ?? null;
    if (!first) check('…mutant could be built: a file loading a later one', false, 'no second file in the family');
    else {
      const later = FAMILY[FAMILY.indexOf(first) + 1];
      const typeName = later === AA ? 'AaRevocationLanes' : BEFORE_DECLARED.find((n) => homeOf(n) === later && ['interface', 'type'].includes(BEFORE.exports[n]));
      const r = guarded(() => {
        const files = evaluationOrder(APP_ROOT, first, { [first]: `import { type ${typeName} as _T } from './${base(later)}';\n${appSource.text(first)}` });
        return files.includes(later) ? [`${base(later)} evaluated`] : [];
      });
      check(`…mutant caught: \`import { type ${typeName} }\` from ${base(later)} in ${base(first)}, which Node keeps as a load of a later file`, r.length > 0, `${base(later)} was not evaluated`);
    }
  }

  // The bundle: the Babel transform Expo applies to the app's code (babel-preset-expo, called as Metro calls it).
  let transform = null;
  try {
    const require = createRequire(join(APP_ROOT, 'package.json'));
    const babel = require('@babel/core');
    const preset = require.resolve('babel-preset-expo', { paths: [require.resolve('expo/package.json')] });
    transform = (rel, text) => babel.transformSync(text, {
      filename: join(APP_ROOT, rel), babelrc: false, configFile: false, presets: [preset], sourceType: 'module',
      caller: { name: 'metro', bundler: 'metro', platform: 'android' },
    }).code;
  } catch (e) {
    check('the bundle\'s Babel transform (babel-preset-expo) can be loaded', false, String(e && e.message));
  }
  if (transform) {
    const requires = (code) => [...code.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]);
    const familySpec = (r) => FAMILY.find((f) => r === `./${base(f)}`) ?? null;
    const bundleProblems = (texts) => {
      const out = [];
      for (const f of NEW_FILES) {
        const req = requires(transform(f, texts[f] ?? appSource.text(f)));
        for (const r of req) {
          const to = familySpec(r);
          if (to === AA) out.push(`${base(f)} requires aa.ts`);
          else if (to !== null && FAMILY.indexOf(to) >= FAMILY.indexOf(f)) out.push(`${base(f)} requires ${base(to)}, a file after it`);
        }
      }
      const aaReq = requires(transform(AA, texts[AA] ?? aaText)).filter((r) => r.startsWith('.'));
      const tail = aaReq.slice(-NEW_FILES.length);
      if (!same(tail, NEW_FILES.map((f) => `./${base(f)}`))) out.push(`aa.ts's relative requires end with ${tail.join(', ')}, not ${NEW_FILES.map(base).join(', ')}`);
      return out;
    };
    const b = guarded(() => bundleProblems({}));
    check(`in the bundle's transform no file of the family requires aa.ts or a file after it, and aa.ts requires ${NEW_FILES.map(base).join(', ')} after every other app module, in that order`, b.length === 0, b.join('; '));
    const subText = appSource.text(SUB);
    const from = 'export function shortUserOpHash(hash: string): string {\n  return';
    if (!subText.includes(from)) check('…mutant could be built: a value taken from aa.ts', false, 'anchor not found');
    else {
      const mutant = `import { aaAccountTypeLabel } from './aa.ts';\n${subText.replace(from, 'export function shortUserOpHash(hash: string): string {\n  void aaAccountTypeLabel;\n  return')}`;
      const r = guarded(() => bundleProblems({ [SUB]: mutant }));
      check('…mutant caught: aa-submit.ts using a value of aa.ts (the bundle would require aa.ts)', r.length > 0, 'nothing reported');
    }
    if (Object.hasOwn(MOVED_TO, CONFIG) && Object.hasOwn(MOVED_TO, CLIENT)) {
      const cfg = appSource.text(CONFIG);
      const anchor = 'export function eip155ChainIdOf(caip2: string): bigint {\n';
      if (!cfg.includes(anchor)) check('…mutant could be built: aa-config.ts using a value of aa-client.ts', false, 'anchor not found');
      else {
        const mutant = `import { addressOnlyOwner } from './aa-client.ts';\n${cfg.replace(anchor, `${anchor}  void addressOnlyOwner;\n`)}`;
        const r = guarded(() => bundleProblems({ [CONFIG]: mutant }));
        check('…mutant caught: aa-config.ts using a value of aa-client.ts (the bundle would require a file after it)', r.some((x) => /aa-config\.ts requires aa-client\.ts/.test(x)), r.join('; ') || 'nothing reported');
      }
    }
    {
      const reordered = (() => {
        const last = NEW_FILES[NEW_FILES.length - 1];
        const at = aaText.indexOf(`from './${base(last)}';`);
        const start = at < 0 ? -1 : aaText.lastIndexOf('\nimport ', at);
        if (start < 0 || NEW_FILES.length < 2) return null;
        const stmt = aaText.slice(start + 1, at + `from './${base(last)}';`.length + 1);
        if (!stmt.startsWith('import ')) return null;
        return `${aaText.slice(0, start + 1)}${aaText.slice(start + 1 + stmt.length)}`.replace(/\nimport \{[^}]*\} from '\.\/aa-submit\.ts';\n/, (m) => `\n${stmt}${m.slice(1)}`);
      })();
      if (reordered === null) check('…mutant could be built: the last file of the family imported first', false, 'its import was not found in aa.ts');
      else {
        const r = guarded(() => bundleProblems({ [AA]: reordered }));
        check(`…mutant caught: aa.ts importing ${base(NEW_FILES[NEW_FILES.length - 1])} before the other files of the family`, r.length > 0, 'nothing reported');
      }
    }
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
