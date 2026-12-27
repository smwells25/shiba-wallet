// Imported here only so that the modules are evaluated in the order they
// were; ./aa-config.ts uses it.
import './store-keys.ts';
import type { DerivedAccount } from '@shiba-wallet/core';
import { toChecksumAddress } from '@shiba-wallet/core';
import {
  BundlerClient,
  ENTRYPOINT_V07,
  NodeClient,
  SmartAccountClient,
  MULTISIG_ERC1271_REFUSAL,
  encodeErc20Transfer,
  erc7677TokenApproveCall,
  httpTransport,
  readDelegationStatus,
  requiredPrefund,
  signHashForSmartAccount,
  toBytes,
  type Call,
  type GasEstimateSource,
  type JsonRpcTransport,
  type PreCheckedGasEstimate,
  type SmartAccountSignature,
  type UserOperation,
} from '@shiba-wallet/chains-evm';
// Explicit .ts extensions: this module is imported by scripts/check-aa.mjs
// under Node's type stripping, which resolves relative specifiers literally.
import { MAX_ESTIMATE_VALUE_WEI, maxAdjustmentReason, type LastMaxResult } from './send.ts';
import { formatUnits } from './balances.ts';
// Imported here only so that the modules are evaluated in the order they
// were; ./aa-client.ts uses it.
import './account-ids.ts';
// Imported here only so that the modules are evaluated in the order they
// were; ./aa-config.ts uses it.
import '../config/endpoint-url.ts';
import { describeEndpointAccessRefusal } from '../config/endpoint-probe.ts';
import {
  invalidateAccountDelegation,
  kernelDelegateMissingMessage,
  readWalletDelegateDeployed,
} from './delegation.ts';
import { assertFeatureAllowed, eip155Caip2 } from '../config/readiness.ts';
import { evmProfileByCaip2 } from '../config/evm-chain.ts';
import { networkDefaultFor } from '../config/defaults.ts';
import { PREVIEW_AA_NOTE } from './simulation.ts';
import { suggestFeesRetryingOnce } from './fee-read.ts';
// broadcast-outcome.ts imports only the engine and pending-transactions.ts
// (which imports only types from this module), so no cycle.
import { describeBroadcastOutcome } from './broadcast-outcome.ts';
import { t } from '../i18n/index.ts';
// Slice p29-G: the pure lane rules (./lanes.ts imports only a constant and
// types from ./pending-transactions.ts, which imports only types from here).
import { ROOT_LANE_KEY, availableAfterReservation, laneEligible } from './lanes.ts';
// Slice p33-13b: a module with no app imports of its own (only a type from
// here), so no cycle.
import { rememberStatedFeeMinimum, type StatedFeeMinimumScope } from './stated-fee-minimum.ts';
// Slice p33-13c: a module with no imports at all.
// Imported here only so that the modules are evaluated in the order they
// were; ./aa-client.ts uses it.
import './zerodev-provider-route.ts';
// The other modules of the smart-account family are loaded after every other
// import, in this order: ./aa-submit.ts, ./aa-config.ts, ./aa-client.ts and
// ./aa-cold.ts (./aa-cold.ts only through the export clause that names its
// exports again). Each module they load has then been loaded already, so the
// other modules are evaluated in the order they were before their code moved
// out of this file. This module exports their names again (below), so every
// importer of this module keeps working. No module of the family imports this
// one, and each loads at run time only modules of the family named before it
// in that list (types are taken in whole `import type` statements, which
// Node's type stripping and the bundle's transform erase), so there is no
// import cycle at run time. The submission funnel, the lane guard and the
// planning of parallel sends live in ./aa-submit.ts.
import {
  notifyAaOperationSent,
  settleAaOperationIncluded,
  submitWithPendingRecord,
  readLaneSequence,
  aaLaneOf,
  checkAaLaneFree,
  isAaLaneBusyError,
  assertAaLaneFree,
  AaLaneRefusalError,
  isAaLaneRefusalError,
  assertResendPinBeforeSigning,
  resendPinSignGuard,
  planAaQuoteLanes,
  droppedPlaceTaken,
  rootLaneSignGuard,
  type AaSendMeta,
  type AaOperationSentEvent,
  type AaLaneContext,
  type AaResendPin,
  type AaSendScreenLanes,
  type AaQuoteRootLane,
  type AaQuoteResendPin,
} from './aa-submit.ts';
import {
  type TransportFactory,
  type AaAccountType,
  aaAccountTypeLabel,
  KERNEL_BUNDLER_NOTE,
  type AaChainConfig,
  addAaConfigChangedListener,
  isEip7702Owner,
  recoveredAccountFor,
  isAaConfigured,
  hasCompleteAaSettings,
  maskUrlForDisplay,
  bundlerFeeFloor,
  aaGasEstimateMarginPercentFor,
  aaQuoteGasFromEstimate,
  quoteFeesOverFloor,
  AA_FEE_ROSE_TITLE,
  aaEstimateRetriesFor,
  AA_IMPOSSIBLE_ESTIMATE_TITLE,
  AA_IMPOSSIBLE_ESTIMATE_SENTENCE,
  isImpossibleGasEstimateError,
  AaFeeRoseError,
  aaFeeRoseTitle,
  assertQuoteFeesMeetBundlerFloor,
  aaGasGrewMessage,
  signedFeeGuard,
  isBundlerFeeFloorRefusal,
  chainNameForMessage,
} from './aa-config.ts';
import {
  type AaClientBundle,
  stubEip7702Authorization,
  createAaClientFromConfig,
  addressOnlyOwner,
  resolveAaSender,
  fetchTokenBalanceVia,
  type AaTokenSpend,
  type AaTokenTransfer,
  type AaSendQuote,
  TOKEN_GAS_ACCOUNT_REFUSAL,
  tokenGasClient,
  erc7677TokenGasClient,
} from './aa-client.ts';
export {
  addAaOperationSentListener,
  notifyAaOperationSent,
  addAaBroadcastRecorder,
  settleAaOperationIncluded,
  aaGasStandInUsed,
  submitWithPendingRecord,
  readLaneSequence,
  aaBundleLaneKey,
  aaLaneOf,
  checkAaLaneFree,
  readPhoneOperationStates,
  shortUserOpHash,
  AaLaneBusyError,
  isAaLaneBusyError,
  assertAaLaneFree,
  AaLaneRefusalError,
  isAaLaneRefusalError,
  aaResendNeedsSameWay,
  resendPinForRoute,
  assertResendPinBeforeSigning,
  resendPinSignGuard,
  droppedPlaceTaken,
  aaQuoteDroppedNotice,
  rootLaneSignGuard,
} from './aa-submit.ts';
export type {
  AaOperationKind,
  AaOperationResend,
  AaSendMeta,
  AaOperationSentEvent,
  AaOperationSentListener,
  AaOperationBase,
  AaBroadcastRecordState,
  AaBroadcastRecorder,
  AaSubmission,
  AaLaneContext,
  AaLaneDecision,
  AaResendPin,
  AaSendScreenLanes,
  AaQuoteRootLane,
  AaLaneRefusalReason,
  AaQuoteResendPin,
  DroppedOnLane,
} from './aa-submit.ts';

// The configuration of each chain, its verification and its setters live in
// ./aa-config.ts.
export {
  AA_ACCOUNT_TYPES,
  aaAccountTypeLabel,
  aaAccountTypeSignsMessages,
  KERNEL_PREFILL,
  KERNEL_BUNDLER_NOTE,
  AA_ENDPOINT_FIELDS,
  AA_SHARED_SETTINGS_UNREADABLE,
  addAaConfigChangedListener,
  forgetAaConfigForChain,
  aaKernelPrefillFor,
  getAaConfig,
  isEip7702Owner,
  effectiveAaAccountType,
  recoveredAccountFor,
  isAaConfigured,
  hasCompleteAaSettings,
  aaTypeFeatures,
  aaReadinessBlock,
  eip155ChainIdOf,
  verifyAaFactory,
  maskUrlForDisplay,
  bundlerPriorityFeeFloor,
  bundlerFeeFloor,
  applyPriorityFeeFloor,
  AA_FEE_FLOOR_HEADROOM_PERCENT,
  withFeeFloorHeadroom,
  AA_GAS_ESTIMATE_MARGIN_PERCENT,
  aaGasEstimateMarginPercentFor,
  withAaGasEstimateMargin,
  aaQuoteGasFromEstimate,
  quoteFeesOverFloor,
  AA_FEE_ROSE_TITLE,
  AA_GAS_GREW_TITLE,
  AA_REVIEW_AGAIN_TITLE,
  AA_FEE_ROSE_NEXT_STEP,
  AA_ESTIMATE_RETRIES,
  AA_ESTIMATE_RETRIES_BURSTY,
  AA_BURSTY_ESTIMATE_CHAIN_IDS,
  aaEstimateRetriesFor,
  AA_IMPOSSIBLE_ESTIMATE_TITLE,
  AA_IMPOSSIBLE_ESTIMATE_SENTENCE,
  isImpossibleGasEstimateError,
  AaFeeRoseError,
  aaFeeRoseTitle,
  feeFloorShortfall,
  assertQuoteFeesMeetBundlerFloor,
  signedFeeGuard,
  isBundlerFeeFloorRefusal,
  verifyAaBundlerChain,
  verifyAaBundler,
  setAaBundlerUrl,
  setAaFactory,
  setAaKernelFactory,
  clearAaBundlerUrl,
  clearAaFactory,
  setAccountEip7702,
  RECOVERED_7702_CONFLICT,
  setRecoveredAccount,
  ROTATION_TARGET_HAS_OTHER_ACCOUNT,
  moveRecoveredAccountLink,
  clearAllRecoveredAccounts,
  clearAllEip7702Owners,
  verifyAaPaymaster,
  paymasterProbeTransport,
  setAaPaymaster,
  AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
  clearAaPaymaster,
} from './aa-config.ts';
export type {
  TransportFactory,
  AaFactoryAccountType,
  AaAccountType,
  AaChainConfig,
  RecoveredAccountLink,
  AaConfigChangedListener,
  FactoryVerification,
  BundlerFeeFloor,
  AaGasMargin,
  AaFeeRoseReason,
} from './aa-config.ts';

// The client construction, the shape of a quote and the clients of the
// USDC-fee routes live in ./aa-client.ts.
export {
  EIP7702_STUB_R,
  EIP7702_STUB_S,
  stubEip7702Authorization,
  EIP7702_UNANNOUNCED_REFUSAL,
  createAaClient,
  createAaClientFromConfig,
  MULTISIG_CONFIG_BUNDLE_REFUSAL,
  createMultisigAaClient,
  addressOnlyOwner,
  resolveAaSender,
  fetchTokenBalanceVia,
  TOKEN_GAS_ESTIMATION_CEILING,
  TOKEN_GAS_PADDING_PCT,
  TOKEN_GAS_ACCOUNT_REFUSAL,
  assertTokenGasPermit,
  assertErc7677ApprovalCall,
  erc7677QuoteEstimateBundler,
  erc7677QuoteFeeFloor,
  erc7677TokenGasClient,
} from './aa-client.ts';
export type {
  AaClientBundle,
  AaKernelAddresses,
  AaTokenSpend,
  AaTokenTransfer,
  AaSendQuote,
  AaTokenGas,
  AaErc7677TokenGas,
  AaCallsQuote,
} from './aa-client.ts';

// The cold-owner client and its refusals live in ./aa-cold.ts.
export {
  COLD_AA_ACCOUNT_INDEX,
  COLD_AA_SETTINGS_INCOMPLETE,
  COLD_AA_NOT_KERNEL_REFUSAL,
  COLD_AA_7702_REFUSAL,
  COLD_AA_RECOVERED_REFUSAL,
  COLD_AA_UNPINNED_KERNEL_REFUSAL,
  coldOwnerAaRefusal,
  createColdOwnerAaClient,
} from './aa-cold.ts';

/**
 * ERC-4337 smart-account glue for the app (experimental, off by default):
 * per-chain bundler/factory configuration with mandatory save-time
 * verification, SmartAccountClient construction, the AA send quote, and
 * defensive receipt inspection. This module plugs into the SMART-ACCOUNT
 * SEAM documented in ./send.ts; the EOA path there is untouched.
 *
 * Configuration lives in AsyncStorage (bundler URLs and factory addresses
 * are public configuration, not secrets — same reasoning as
 * config/networks.ts and ./tokens.ts). Every function takes an injectable
 * KeyValueStore and transport factory so scripts/check-aa.mjs can exercise
 * the exact app code under Node with in-memory fakes.
 *
 * Gas is paid by the smart account from its own balance unless a verified
 * ERC-7677 paymaster is configured (phase 5), in which case
 * SmartAccountClient runs the stub/final paymaster flow.
 *
 * ACCOUNT TYPES (phase 7 item 1). Each EVM chain's configuration names one
 * smart-account implementation:
 *  - 'simple': the eth-infinitism SimpleAccount v0.7.0 sample behind a
 *    SimpleAccountFactory (verified with the docs/AA_STACK.md procedure).
 *    It has no isValidSignature, so it cannot sign messages for dApps.
 *  - 'kernel-v3.3': ZeroDev Kernel v3.3 (ERC-7579) with the ECDSA validator
 *    as root validator, deployed through the pinned KERNEL_V3_3 addresses
 *    from @shiba-wallet/chains-evm (identical on mainnet and Sepolia per the
 *    engine's source notes), verified with verifyKernelDeployment. It
 *    implements ERC-1271, so it can sign messages (ERC-6492-wrapped while
 *    the account is not deployed yet).
 * For both types the owner is the ACTIVE account's seed-derived EOA (ADR
 * D1) and the CREATE2 salt is the account index (ADR D8). Everything after
 * createAaClient — quoting, sending, receipts — is type-agnostic: it goes
 * through the spec the bundle carries.
 *  - 'kernel-7702' (phase 8 item 1): the EOA ITSELF becomes the smart
 *    account at the same address, delegated with EIP-7702 to the pinned
 *    Kernel v3.3 implementation (engine createKernel7702AccountSpec). It
 *    has no factory. Unlike the two types above it is not a per-chain
 *    choice: delegation belongs to one EOA, so it is recorded per OWNER
 *    ADDRESS (eip7702Owners) by the "Upgrade this account" flow, and only
 *    for those owners does createAaClientFromConfig build it. Every other
 *    account keeps the chain's type. A chain-wide setting would let another
 *    account's next smart-account send sign an authorization its user never
 *    asked for, which ADR D6 forbids. Revoking removes the owner, so the
 *    effective type returns to the chain's type (the previous one).
 *  - A RECOVERED Kernel v3.3 account (phase 8 item 4): a deployed Kernel
 *    account whose root owner was changed to one of this wallet's EOAs by a
 *    guardian recovery. Its address is not the CREATE2 result of that owner
 *    (the salt commits to the ORIGINAL owner; engine kernel-recovery.ts), so
 *    it cannot be derived from the seed. Like the 7702 type it is recorded
 *    PER OWNER (recoveredAccounts), written only by ./recovery.ts after the
 *    engine's verifyKernelAccountForOwner passed, and createAaClientFromConfig
 *    then builds the engine's kernelRecoveredAccountSpec (which re-reads the
 *    on-chain owner before it returns the address). The bundle's
 *    accountType stays 'kernel-v3.3' (same encoding and signatures) and
 *    `recovered` carries the address so screens can label it.
 *
 * KNOWN BUNDLER LIMITATION (AGENTS.md phase 7, live Sepolia probes
 * 2026-10-01): Alchemy's bundler rejected Kernel v3.3 DEPLOYMENT
 * operations on both deployment paths under ERC-7562 rules (meta factory:
 * "account uses banned opcode: CREATE2"; direct factory: unstaked-factory
 * storage access) while accepting operations from already-deployed Kernel
 * accounts. The app has no self-bundling path on purpose: such an error is
 * shown to the user verbatim (describeAaError), and the first operation of
 * a Kernel account needs a bundler that accepts Kernel deployments.
 */

// ---------------------------------------------------------------------------
// Funding, quote-failure wording, approval prompt and bundler-host notes
// (phase 11 item 2 follow-ups: bugs A, B and C of the in-app Kernel
// deployment run on 2026-10-03)
// ---------------------------------------------------------------------------

/** Alert/form title for a smart account that cannot pay for the operation. */
export const AA_FUNDING_TITLE = 'Your smart account needs funds first.';

/**
 * The same title for a multi-signature account ('kernel-multisig'): a
 * multisig has no owner address and is not "your smart account" in the
 * single-owner sense (finding 4 of the 2026-10-10 multisig emulator pass).
 */
export const AA_MULTISIG_FUNDING_TITLE = 'This multisig account needs funds first.';

/** How the multisig funding sentences say who pays the fee. */
const MULTISIG_PAYS_FEE = 'the multisig pays its own network fee from its balance and EntryPoint deposit';

/** The funding title for an account type: the multisig wording for 'kernel-multisig', else AA_FUNDING_TITLE. */
export function aaFundingTitleFor(accountType: AaAccountType | null | undefined): string {
  return accountType === 'kernel-multisig' ? AA_MULTISIG_FUNDING_TITLE : AA_FUNDING_TITLE;
}

/**
 * Title for any failure while a quote is being prepared (review step). Nothing
 * has been signed or sent at that point, so "could not be sent" would be
 * wrong.
 */
export const QUOTE_FAILED_TITLE = 'The quote could not be prepared.';

/** The generic title describeSendError (./send.ts) uses for unrecognized errors. */
const GENERIC_SEND_FAILURE_TITLE = 'The transaction could not be sent.';

/**
 * Re-titles a described error for the quote (review) step: the generic
 * "could not be sent" title becomes QUOTE_FAILED_TITLE; specific titles
 * (insufficient funds, unreachable endpoint, …) are kept, and the detail (and
 * any technical line) is never changed.
 */
export function retitleQuoteFailure<D extends { title: string; detail: string }>(described: D): D {
  return described.title === GENERIC_SEND_FAILURE_TITLE ? { ...described, title: QUOTE_FAILED_TITLE } : described;
}

/**
 * Title for a refusal where the smart account holds funds — enough to pay
 * for some send — but not for THIS amount (plus the network fee when the
 * account pays it in the same currency). AA_FUNDING_TITLE stays for an
 * account that could not pay for any send at all (empty, or unable to cover
 * even the fee).
 */
export function aaAmountShortfallTitle(symbol: string, withFee: boolean): string {
  return withFee
    ? `Not enough ${symbol} for this amount plus the network fee.`
    : `Not enough ${symbol} for this amount.`;
}

/** The chain's display currency ("ETH", "test ETH") for funding titles. */
function nativeSymbolFor(chainId: bigint): string {
  return evmProfileByCaip2(`eip155:${chainId}`)?.displaySymbol ?? 'ETH';
}

/**
 * Thrown when the smart account cannot pay for an operation (the wallet's
 * own check, or a bundler AA21 "didn't pay prefund" answer). `sender` is the
 * smart account that needs the funds; `title` is what describeAaError shows
 * (AA_FUNDING_TITLE unless the refusal is an amount shortfall, see
 * aaAmountShortfallTitle).
 */
export class AaFundingError extends Error {
  sender: string;
  title: string;
  // No TS parameter properties: Node's strip-only type stripping rejects them.
  constructor(sender: string, message: string, title: string = AA_FUNDING_TITLE) {
    super(message);
    this.sender = sender;
    this.title = title;
    this.name = 'AaFundingError';
  }
}

/**
 * True for the EntryPoint's AA21 failure code ("didn't pay prefund"): the
 * account's balance plus its EntryPoint deposit cannot cover the operation's
 * prefund (account-abstraction v0.7.0 EntryPoint._validateAccountPrepayment).
 */
export function isPrefundError(message: string): boolean {
  return /\bAA21\b/.test(message);
}

/**
 * The plain-language funding message. It always names the smart account's
 * full address, because that address (not the owner's) is the one to fund,
 * and a new account's address appears nowhere else until it is used. Amounts
 * are exact wei. `fee` null means the fee is not known yet (the check ran
 * before the bundler estimate).
 *
 * `deployed` decides the last sentence: only an account that is not deployed
 * yet is told that it can be funded before deployment (the rehearsal of
 * 2026-10-03 showed that sentence for a deployed account, finding 8); null
 * (unknown) omits it. `deposit` is the account's EntryPoint deposit when it
 * was read: the EntryPoint v0.7 takes the prefund from the deposit first and
 * asks the account only for the rest (_validateAccountPrepayment), so a
 * non-zero deposit is named as part of what pays the fee.
 */
export function aaFundingMessage(p: {
  sender: string;
  amount: bigint;
  fee: bigint | null;
  balance: bigint;
  sponsored: boolean;
  deployed?: boolean | null;
  deposit?: bigint | null;
  /** True for a multi-signature account: its own sentences (no owner address; see aaMultisigFundingMessage). */
  multisig?: boolean;
}): string {
  if (p.multisig === true) return aaMultisigFundingMessage(p);
  const fund =
    `Fund the smart account address ${p.sender} (not the owner address), then review again.` +
    (p.deployed === false
      ? ' A smart account can receive funds before it is deployed; the first send deploys it.'
      : '');
  if (p.sponsored) {
    return (
      `Insufficient funds: sending ${p.amount} wei exceeds the balance of ${p.balance} wei held by ` +
      `the smart account ${p.sender} (gas is sponsored, but the amount is not). ${fund}`
    );
  }
  const deposit = p.deposit ?? 0n;
  if (p.amount === 0n) {
    // An operation that sends no native currency (a set-up such as a session
    // or subscription install, a token send): saying "sending 0 wei plus its
    // network fee" (the 2026-10-09 rehearsal) names an amount nobody chose.
    const fee = p.fee === null ? 'this operation’s network fee' : `this operation’s worst-case fee of ${p.fee} wei`;
    const heldZero =
      deposit > 0n
        ? `the balance of ${p.balance} wei held by the smart account ${p.sender} plus its EntryPoint deposit ` +
          `of ${deposit} wei`
        : `the balance of ${p.balance} wei held by the smart account ${p.sender}`;
    return `Insufficient funds: the smart account pays its own gas (no paymaster), and ${fee} exceeds ${heldZero}. ${fund}`;
  }
  const feePart = p.fee === null ? 'its network fee' : `a worst-case fee of ${p.fee} wei`;
  const held =
    deposit > 0n
      ? `the balance of ${p.balance} wei held by the smart account ${p.sender} plus its EntryPoint ` +
        `deposit of ${deposit} wei (the deposit can pay only the fee, not the amount)`
      : `the balance of ${p.balance} wei held by the smart account ${p.sender}`;
  return (
    'Insufficient funds: the smart account pays its own gas (no paymaster), and sending ' +
    `${p.amount} wei plus ${feePart} exceeds ${held}. ${fund}`
  );
}

/**
 * aaFundingMessage for a multi-signature account (finding 4 of the
 * 2026-10-10 multisig emulator pass, where the smart-account text said "Fund
 * the smart account address … (not the owner address)" although a multisig
 * has no owner address). The same facts and amounts, in the multisig's own
 * words: who pays the fee, which address to fund, and that a multisig can be
 * funded before its first operation deploys it.
 */
function aaMultisigFundingMessage(p: {
  sender: string;
  amount: bigint;
  fee: bigint | null;
  balance: bigint;
  sponsored: boolean;
  deployed?: boolean | null;
  deposit?: bigint | null;
}): string {
  const fund =
    `Fund the multisig address ${p.sender}, then review again.` +
    (p.deployed === false
      ? ' A multisig can receive funds before it is deployed; its first operation deploys it.'
      : '');
  if (p.sponsored) {
    return (
      `Insufficient funds: sending ${p.amount} wei exceeds the balance of ${p.balance} wei held by ` +
      `the multisig ${p.sender} (gas is sponsored, but the amount is not). ${fund}`
    );
  }
  const deposit = p.deposit ?? 0n;
  if (p.amount === 0n) {
    const fee = p.fee === null ? 'this operation’s network fee' : `this operation’s worst-case fee of ${p.fee} wei`;
    const heldZero =
      deposit > 0n
        ? `the balance of ${p.balance} wei held by the multisig ${p.sender} plus its EntryPoint deposit of ${deposit} wei`
        : `the balance of ${p.balance} wei held by the multisig ${p.sender}`;
    return `Insufficient funds: ${MULTISIG_PAYS_FEE}, and ${fee} exceeds ${heldZero}. ${fund}`;
  }
  const feePart = p.fee === null ? 'its network fee' : `a worst-case fee of ${p.fee} wei`;
  const held =
    deposit > 0n
      ? `the balance of ${p.balance} wei held by the multisig ${p.sender} plus its EntryPoint deposit of ` +
        `${deposit} wei (the deposit can pay only the fee, not the amount)`
      : `the balance of ${p.balance} wei held by the multisig ${p.sender}`;
  return `Insufficient funds: ${MULTISIG_PAYS_FEE}, and sending ${p.amount} wei plus ${feePart} exceeds ${held}. ${fund}`;
}

/**
 * The funding message for an AA21 ("didn't pay prefund") refusal of the
 * bundler's ESTIMATE of an operation that sends no native currency (a
 * set-up: a session, subscription, recurring-payment, guardian or passkey
 * install; finding 2 of the 2026-10-09 recurring-payments rehearsal, where
 * the old text read "sending 0 wei plus its network fee exceeds the
 * balance…" and named nothing to fund). AA21 means the EntryPoint's
 * validation could not collect the operation's worst-case fee (its
 * prefund) from the account's deposit plus balance (account-abstraction
 * v0.7.0, EntryPoint._validateAccountPrepayment); the bundler computes
 * that prefund from gas limits it never returned, so no exact figure
 * exists to show. The caller appends the bundler's own text as technical
 * detail.
 */
export function aaEstimateFundingMessage(p: {
  sender: string;
  balance: bigint;
  deposit?: bigint | null;
  deployed?: boolean | null;
  /** True for a multi-signature account: the multisig's own sentences. */
  multisig?: boolean;
}): string {
  const deposit = p.deposit ?? 0n;
  const holds =
    deposit > 0n
      ? `It holds ${p.balance} wei plus an EntryPoint deposit of ${deposit} wei`
      : `It holds ${p.balance} wei`;
  if (p.multisig === true) {
    return (
      `The bundler refused to estimate this operation because the multisig ${p.sender} cannot pay the ` +
      `operation's network fee: ${MULTISIG_PAYS_FEE}. ${holds}, and the network fee must be available up ` +
      'front, before the operation runs. The exact fee is not known, because the bundler refused the ' +
      `estimate itself. Fund the multisig address ${p.sender}, then review again.` +
      (p.deployed === false
        ? ' A multisig can receive funds before it is deployed; its first operation deploys it.'
        : '')
    );
  }
  return (
    `The bundler refused to estimate this operation because the smart account ${p.sender} cannot pay ` +
    `the operation's network fee. ${holds}, and the network fee must be available up front, before ` +
    'the operation runs. The exact fee is not known, because the bundler refused the estimate itself. ' +
    `Fund the smart account address ${p.sender} (not the owner address), then review again.` +
    (p.deployed === false
      ? ' A smart account can receive funds before it is deployed; the first operation deploys it.'
      : '')
  );
}

/**
 * True when a self-paid operation is affordable: the EntryPoint v0.7 takes
 * the prefund (the worst-case fee) from the account's deposit first and the
 * account pays only the missing part from its balance during validation
 * (EntryPoint._validateAccountPrepayment); the amount itself always comes
 * from the balance. `deposit` null (not read) counts as zero.
 */
export function aaCanPaySelf(p: { amount: bigint; fee: bigint; balance: bigint; deposit: bigint | null }): boolean {
  return p.amount + aaFeeFromBalance(p.fee, p.deposit) <= p.balance;
}

/**
 * The part of a self-paid operation's worst-case fee that the account's
 * BALANCE must supply: the EntryPoint v0.7 takes the prefund from the
 * deposit first and asks the account for the rest during validation
 * (EntryPoint._validateAccountPrepayment). `deposit` null (not read) counts
 * as zero. The single rule aaCanPaySelf and the subscription review use.
 */
export function aaFeeFromBalance(fee: bigint, deposit: bigint | null | undefined): bigint {
  const d = deposit ?? 0n;
  return fee > d ? fee - d : 0n;
}

/** Row label for a smart account's EntryPoint deposit on a confirm screen. */
export const AA_DEPOSIT_ROW_LABEL = 'EntryPoint deposit (pays fees first)';

/**
 * What the deposit is, under its row. EntryPoint v0.7 (account-abstraction
 * v0.7.0, core/EntryPoint.sol): during validation the account is asked
 * only for requiredPrefund minus its deposit (_validateAccountPrepayment),
 * the prefund is then taken from the deposit, and after execution the
 * unused part of the prefund is credited back to the DEPOSIT
 * (_postExecution, `_incrementDeposit(refundAddress, refund)` with the
 * sender as refundAddress when there is no paymaster), not to the account's
 * balance. The wallet offers no withdrawal (EntryPoint.withdrawTo would
 * need an operation of its own), so the deposit is used up by later fees.
 */
export const AA_DEPOSIT_NOTE =
  'The EntryPoint holds this deposit for the smart account and takes network fees from it first. It ' +
  'cannot be sent as an amount (Max leaves it out), and this wallet does not offer a way to withdraw it; ' +
  'later operations use it for their fees.';

/** The plain sentence when the smart account has no EntryPoint deposit (or it could not be read). */
export const AA_SELF_PAID_FEE_SENTENCE = 'The smart account pays its own gas from its own balance.';

/**
 * Who pays a self-paid smart-account fee, for the confirm screen (finding 7
 * of the 2026-10-04 private-key run: "The smart account pays its own gas
 * from its own balance." was shown although the deposit paid). The rules
 * are EntryPoint v0.7's, as in AA_DEPOSIT_NOTE: a deposit at or above the
 * worst-case fee pays all of it; a smaller one pays first and the balance
 * tops it up by the rest of the worst case, whose unused part then stays in
 * the deposit. `format` renders a wei amount with its unit.
 */
export function aaSelfPaidFeeSentence(
  p: { fee: bigint; deposit?: bigint | null },
  format: (wei: bigint) => string,
): string {
  // The sentences come from the string table (phase 23 item 8, the second
  // localisation pass); in English they are exactly the earlier text
  // (scripts/check-i18n.mjs), and AA_SELF_PAID_FEE_SENTENCE is the first.
  const deposit = p.deposit ?? 0n;
  if (deposit <= 0n) return t('aa.fee.selfPaid');
  if (deposit >= p.fee) return t('aa.fee.depositCovers', { deposit: format(deposit) });
  return t('aa.fee.depositFirst', { deposit: format(deposit), rest: format(p.fee - deposit) });
}

/**
 * The self-paid smart-account confirm's sentence under the worst-case fee
 * (string 'send.aa.worstCase', phase 29 item 1 (a)): the max fee per gas
 * (`gwei`, already formatted by the screen) times the gas the fee is priced
 * at, and what that gas is: the gas total of the limits from the bundler's
 * estimate plus the margin, with the percentage taken from the quote
 * (AaSendQuote.gasMargin, which comes from AA_GAS_ESTIMATE_MARGIN_PERCENT),
 * never from a literal. A quote without gasMargin (none is made by the
 * wallet for a self-paid operation) is stated with a zero margin, which is
 * then what its fee is priced at.
 */
export function aaWorstCaseSentence(
  quote: Pick<AaSendQuote, 'callGasLimit' | 'verificationGasLimit' | 'preVerificationGas' | 'gasMargin'>,
  gwei: string,
): string {
  const estimate = quote.gasMargin?.estimateGasTotal ?? quote.callGasLimit + quote.verificationGasLimit + quote.preVerificationGas;
  const margin = quote.gasMargin?.margin ?? 0n;
  const percent = quote.gasMargin?.percent ?? 0n;
  return t('send.aa.worstCase', {
    gwei,
    gas: (estimate + margin).toString(),
    estimate: estimate.toString(),
    margin: margin.toString(),
    percent: percent.toString(),
  });
}

/**
 * Upper bound on re-pricing rounds when a smart-account Max amount is
 * lowered at quote time (the EOA path's MAX_TRIM_ROUNDS in ./send.ts, same
 * reason): the amount is part of the calldata the bundler prices
 * (preVerificationGas charges zero and non-zero calldata bytes
 * differently), so after lowering it the operation is estimated again.
 * After the bound the ordinary funding refusal applies.
 */
export const AA_MAX_TRIM_ROUNDS = 3;

/**
 * The confirm screen's sentence for a smart-account Max amount that the
 * quote lowered. `format` renders wei in the chain's display units.
 */
export function aaMaxAdjustmentSentence(
  quote: Pick<AaSendQuote, 'amount' | 'maxAdjustment'>,
  format: (value: bigint) => string,
): string | null {
  if (!quote.maxAdjustment) return null;
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the sentence this function built before when the fee rose (or
  // no reason is known). The other two reasons have their own sentences, so
  // the confirm never says the fee rose when it did not (the regular-account
  // rule of send.ts maxAdjustmentSentence, for the smart account).
  const values = { requested: format(quote.maxAdjustment.requested), amount: format(quote.amount) };
  const reason = quote.maxAdjustment.reason ?? 'fee';
  if (reason === 'gas') return t('aa.maxAdjustmentGas', values);
  if (reason === 'balance') return t('aa.maxAdjustmentBalance', values);
  return t('aa.maxAdjustment', values);
}

/** Neutral confirm-screen sentence for a Kernel deployment through any non-Alchemy bundler. */
export const KERNEL_DEPLOYMENT_NEUTRAL_NOTE = 'Deployment goes through the configured bundler.';

/**
 * True when the configured bundler is an Alchemy endpoint (host g.alchemy.com
 * or a subdomain of it, e.g. eth-sepolia.g.alchemy.com). The host is taken
 * from maskUrlForDisplay's output, never from the full URL, so the API key
 * in the path or query is never inspected or passed along.
 */
export function isAlchemyBundlerUrl(bundlerUrl: string | null | undefined): boolean {
  if (!bundlerUrl) return false;
  const match = /^https?:\/\/([^/?#]+)/i.exec(maskUrlForDisplay(bundlerUrl));
  if (!match) return false;
  const host = match[1]!.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  return host === 'g.alchemy.com' || host.endsWith('.g.alchemy.com');
}

/**
 * Settings sentence for a Kernel account on a chain with no bundler saved
 * yet: the neutral sentence would claim a "configured bundler" that does
 * not exist (Base Sepolia finding 5).
 */
export const KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE =
  'No bundler is configured yet; once one is saved, the first smart-account send deploys the account through it.';

/**
 * The note for an operation that deploys a Kernel account (Send confirm and
 * the Settings AA section): the Alchemy limitation (KERNEL_BUNDLER_NOTE)
 * only when the configured bundler is Alchemy's, the no-bundler sentence
 * when none is saved, otherwise the neutral sentence.
 */
export function kernelDeploymentNote(bundlerUrl: string | null | undefined): string {
  if (!bundlerUrl) return KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE;
  return isAlchemyBundlerUrl(bundlerUrl) ? KERNEL_BUNDLER_NOTE : KERNEL_DEPLOYMENT_NEUTRAL_NOTE;
}

/**
 * The Settings status line for a saved bundler. It names the chain id the
 * bundler reported through eth_chainId when the save ran that check
 * (verifyAaBundlerChain, which runs first), and says that the check did not
 * run for a bundler saved before it existed, instead of implying it did.
 * `checked` is the already formatted local date (config/dates.ts).
 */
export function bundlerVerifiedLine(
  config: Pick<AaChainConfig, 'bundlerChainIdVerified'>,
  chainLabel: string,
  checked: string,
): string {
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the lines this function built before.
  if (config.bundlerChainIdVerified) {
    return t('settings.aa.bundlerVerified', { chainId: String(config.bundlerChainIdVerified), network: chainLabel, date: checked });
  }
  return t('settings.aa.bundlerVerifiedOld', { date: checked });
}

/**
 * The biometric prompt title for a smart-account send, naming the amount
 * and asset like the regular-address path ("Approve sending 0.0001 test
 * ETH") plus where it comes from. `amountWithSymbol` is the QUOTED amount
 * (the one that will be signed) followed by the asset symbol; the Send
 * screen builds it through sendApprovalPromptTitle, never from the form.
 */
export function aaSendApprovalPrompt(
  quote: Pick<AaSendQuote, 'eip7702' | 'recovered'>,
  amountWithSymbol: string,
): string {
  const from = quote.eip7702
    ? 'your upgraded account'
    : quote.recovered
      ? 'your recovered smart account'
      : 'your smart account';
  return `Approve sending ${amountWithSymbol} from ${from}`;
}

/**
 * Full-precision display of a base-unit amount: every digit, trailing zeros
 * dropped, never rounded. The Send screen's confirm "Amount" rows and its
 * biometric prompt both use this, so the two always show the same figure.
 */
export function exactAmountText(amount: bigint, decimals: number): string {
  return formatUnits(amount, decimals, decimals);
}

/**
 * The fields of a Send quote that the biometric prompt title is built from.
 * The shapes are structural so this module needs no import of the regular,
 * token or NFT send modules; the real quote objects satisfy them.
 */
export type SendApprovalQuote =
  | Pick<AaSendQuote, 'kind' | 'amount' | 'token' | 'eip7702' | 'recovered'>
  | { kind: 'erc20'; amount: bigint; symbol: string; decimals: number }
  | { kind: 'evm' | 'sol' | 'utxo'; amount: bigint };

/**
 * The biometric prompt title for a Send of a coin or a fungible token,
 * built from the QUOTE, which is exactly what will be signed. It must never
 * come from the amount field's text: when the quote lowered a Max amount
 * (maxAdjustment on a regular-address or smart-account quote), the form
 * still holds the higher figure, and the prompt must name the lowered one.
 *
 * `symbol` and `decimals` describe the native asset (or, for the regular
 * Bitcoin, Dogecoin and Solana paths, the account's coin). A quote that
 * carries its own token fields (an ERC-20 quote, or a smart-account quote
 * with `token`) uses those, as the confirm screen does. The amount text is
 * exactAmountText, the same as the confirm's "Amount" row. For an amount
 * typed in canonical form ("0.0001", "2", "1.5") the title is the same
 * string as the earlier title built from the typed text; a typed form with
 * trailing zeros ("1.50") is now shown as the confirm shows it ("1.5").
 *
 * NFT sends keep their own title (the item's name, and a count for
 * ERC-1155), built on the Send screen from the quote.
 */
export function sendApprovalPromptTitle(
  quote: SendApprovalQuote,
  symbol: string,
  decimals: number,
): string {
  if (quote.kind === 'aa') {
    const amountWithSymbol = quote.token
      ? `${exactAmountText(quote.token.amount, quote.token.decimals)} ${quote.token.symbol}`
      : `${exactAmountText(quote.amount, decimals)} ${symbol}`;
    return aaSendApprovalPrompt(quote, amountWithSymbol);
  }
  if (quote.kind === 'erc20') {
    return `Approve sending ${exactAmountText(quote.amount, quote.decimals)} ${quote.symbol}`;
  }
  return `Approve sending ${exactAmountText(quote.amount, decimals)} ${symbol}`;
}

/**
 * How the Send form names the paymaster that takes the USDC fee. These are
 * the same phrases tokenGasConfirmLines (token-gas.ts) returns as
 * `throughPhrase` for each source, so the form and the confirm agree.
 */
export function tokenGasThroughPhrase(
  source: { kind: 'circle' } | { kind: 'erc7677'; vendor: string },
): string {
  return source.kind === 'erc7677' ? `${source.vendor}\u2019s paymaster` : 'Circle\u2019s paymaster';
}

/**
 * The fee sentence in the Send form's token box ("Sending USDC … from your
 * smart account."). It follows the fee mode the form will quote: with the
 * USDC-fee choice switched on (`feeToken` given), the fee is paid in that
 * token through the paymaster; otherwise in the native asset, as before.
 */
export function sendFormTokenFeeSentence(p: {
  nativeSymbol: string;
  tokenSymbol: string;
  feeToken: { symbol: string; throughPhrase: string } | null;
}): string {
  if (!p.feeToken) return `The network fee is paid in ${p.nativeSymbol}, not in ${p.tokenSymbol}.`;
  return (
    `The network fee is paid in ${p.feeToken.symbol} through ${p.feeToken.throughPhrase}, ` +
    `not in ${p.nativeSymbol}; Review shows the most it can cost.`
  );
}

// ---------------------------------------------------------------------------
// Smart-account address for display (Send form, Receive)
// ---------------------------------------------------------------------------

/** The smart-account address of one owner on one chain, for display. */
export interface SmartAccountAddressInfo {
  /** EIP-55 address (counterfactual until deployed). */
  address: string;
  /** True when eth_getCode at the address is non-empty. */
  deployed: boolean;
  accountType: AaAccountType;
  /** True for a recovered Kernel account attached to the owner. */
  recovered: boolean;
}

/** Deployment state line under a displayed smart-account address. */
export const SMART_ACCOUNT_NOT_DEPLOYED_NOTE = 'Not deployed yet — the first send deploys it.';
export const SMART_ACCOUNT_DEPLOYED_NOTE = 'Deployed.';

export function smartAccountDeploymentNote(deployed: boolean): string {
  return deployed ? SMART_ACCOUNT_DEPLOYED_NOTE : SMART_ACCOUNT_NOT_DEPLOYED_NOTE;
}

/** Row label for a displayed smart-account address. */
export function smartAccountAddressLabel(info: Pick<SmartAccountAddressInfo, 'accountType' | 'recovered'>): string {
  if (info.recovered) return 'Recovered smart account (Kernel v3.3)';
  if (info.accountType === 'kernel-v3.3') return 'Smart account (Kernel v3.3)';
  if (info.accountType === 'simple') return 'Smart account (SimpleAccount)';
  return 'Smart account';
}

/**
 * Send form: true when the smart-account toggle is offered (isAaConfigured)
 * and the smart account has an address of its own. An EIP-7702 upgraded
 * owner sends from its own address, so there is nothing extra to show.
 */
export function showsSmartAccountAddressOnSend(config: AaChainConfig, owner: string | null | undefined): boolean {
  return Boolean(owner) && isAaConfigured(config, owner) && !isEip7702Owner(config, owner);
}

/**
 * Receive: true only when the chain's smart-account configuration is
 * complete (and allowed on this network) and the owner's account type is a
 * factory-deployed Kernel v3.3. Not for SimpleAccount, not for an EIP-7702
 * upgrade (same address as the EOA), and not for a recovered account (the
 * Receive screen already names that one with its own note).
 */
export function showsSmartAccountOnReceive(config: AaChainConfig, owner: string | null | undefined): boolean {
  return (
    Boolean(owner) &&
    isAaConfigured(config, owner) &&
    !isEip7702Owner(config, owner) &&
    recoveredAccountFor(config, owner) === null &&
    config.accountType === 'kernel-v3.3'
  );
}

const smartAccountAddressCache = new Map<string, SmartAccountAddressInfo>();

/** Forgets cached display info for `address` (all owners/chains), or everything. */
export function forgetSmartAccountAddress(address?: string): void {
  if (address === undefined) {
    smartAccountAddressCache.clear();
    return;
  }
  const lower = address.toLowerCase();
  for (const [key, info] of smartAccountAddressCache) {
    if (info.address.toLowerCase() === lower) smartAccountAddressCache.delete(key);
  }
}

/**
 * Reads the owner's smart-account address and deployment state for display.
 * Read-only and node-only: eth_chainId (must equal `chainId`), the spec's
 * getAddress (for Kernel, the factory's answer checked against the local
 * CREATE2 prediction), then eth_getCode. No bundler call, no key. Cached per
 * chain + account index + owner + configured factory/type for the session;
 * the entry is dropped when an operation from that address is accepted
 * (sendAa), so "not deployed yet" updates after the deploying send. Returns
 * null for an EIP-7702 upgraded owner (same address as the EOA).
 */
export async function loadSmartAccountAddress(
  config: AaChainConfig,
  options: {
    nodeUrl: string;
    chainId: bigint;
    accountIndex: number;
    ownerAddress: string;
    transportFor?: TransportFactory;
    /** Bypass the cache. */
    force?: boolean;
  },
): Promise<SmartAccountAddressInfo | null> {
  if (isEip7702Owner(config, options.ownerAddress)) return null;
  const recovered = recoveredAccountFor(config, options.ownerAddress);
  const key = [
    config.chain ?? '',
    options.chainId.toString(),
    String(options.accountIndex),
    options.ownerAddress.toLowerCase(),
    config.accountType,
    (config.factory ?? '').toLowerCase(),
    (recovered ?? '').toLowerCase(),
  ].join('|');
  if (!options.force) {
    const cached = smartAccountAddressCache.get(key);
    if (cached) return cached;
  }
  const bundle = createAaClientFromConfig(config, {
    nodeUrl: options.nodeUrl,
    chainId: options.chainId,
    accountIndex: options.accountIndex,
    ownerAddress: options.ownerAddress,
    ...(options.transportFor ? { transportFor: options.transportFor } : {}),
  });
  const endpointChain = await new NodeClient(bundle.node).chainId();
  if (endpointChain !== options.chainId) {
    throw new Error(
      `Endpoint is chain id ${endpointChain}, expected ${options.chainId}. Check the RPC endpoint in Settings.`,
    );
  }
  const address = toChecksumAddress(
    toBytes((await resolveAaSender(bundle, options.ownerAddress)).toLowerCase()),
  );
  const code = await bundle.node('eth_getCode', [address, 'latest']);
  const deployed = typeof code === 'string' && !/^0x0*$/i.test(code);
  const info: SmartAccountAddressInfo = {
    address,
    deployed,
    accountType: bundle.accountType,
    recovered: recovered !== null,
  };
  smartAccountAddressCache.set(key, info);
  return info;
}

/**
 * What an owner key controls besides its own address on one network, for
 * the "remove this imported key" dialog (finding 5 of the 2026-10-04
 * private-key run: the dialog said "Funds on-chain are not moved" without
 * naming the smart account and its EntryPoint deposit, which the key alone
 * controls):
 *  - 'none': the network has no complete smart-account settings for this
 *    owner, so the wallet never built a smart account for it here;
 *  - 'smart-account': the owner's factory smart account (Kernel or
 *    SimpleAccount), its deployment state, balance and EntryPoint deposit;
 *  - 'eip7702': the owner's own address is upgraded with EIP-7702 here; its
 *    EntryPoint deposit (the address's own balance is the account's);
 *  - 'unknown': settings exist but a read failed (best effort; the caller
 *    says so instead of blocking).
 */
export type OwnerSmartAccountHoldings =
  | { kind: 'none' }
  | {
      kind: 'smart-account';
      network: string;
      symbol: string;
      address: string;
      deployed: boolean;
      balance: bigint;
      deposit: bigint;
    }
  | { kind: 'eip7702'; network: string; symbol: string; address: string; deposit: bigint }
  | { kind: 'unknown'; network: string };

/**
 * Reads OwnerSmartAccountHoldings for `ownerAddress` on the network
 * `config` belongs to. Read-only and node-only (eth_chainId, the spec's
 * getAddress, eth_getCode, eth_getBalance and the EntryPoint's balanceOf);
 * no bundler call and no key. Never throws: any failure is 'unknown'.
 */
export async function readOwnerSmartAccountHoldings(
  config: AaChainConfig,
  options: {
    nodeUrl: string;
    chainId: bigint;
    accountIndex: number;
    ownerAddress: string;
    transportFor?: TransportFactory;
  },
): Promise<OwnerSmartAccountHoldings> {
  const network = evmProfileByCaip2(`eip155:${options.chainId}`)?.label ?? `chain id ${options.chainId}`;
  const symbol = nativeSymbolFor(options.chainId);
  try {
    if (!hasCompleteAaSettings(config, options.ownerAddress)) return { kind: 'none' };
    const bundle = createAaClientFromConfig(config, {
      nodeUrl: options.nodeUrl,
      chainId: options.chainId,
      accountIndex: options.accountIndex,
      ownerAddress: options.ownerAddress,
      ...(options.transportFor ? { transportFor: options.transportFor } : {}),
    });
    const node = new NodeClient(bundle.node);
    if ((await node.chainId()) !== options.chainId) return { kind: 'unknown', network };
    if (isEip7702Owner(config, options.ownerAddress)) {
      const deposit = await bundle.client.getEntryPointDeposit(options.ownerAddress);
      return { kind: 'eip7702', network, symbol, address: options.ownerAddress, deposit };
    }
    const address = toChecksumAddress(toBytes((await resolveAaSender(bundle, options.ownerAddress)).toLowerCase()));
    const [code, balance, deposit] = await Promise.all([
      bundle.node('eth_getCode', [address, 'latest']),
      node.getBalance(address),
      bundle.client.getEntryPointDeposit(address),
    ]);
    const deployed = typeof code === 'string' && !/^0x0*$/i.test(code);
    return { kind: 'smart-account', network, symbol, address, deployed, balance, deposit };
  } catch {
    return { kind: 'unknown', network };
  }
}

/**
 * Builds the AA quote for any list of calls: verifies the node endpoint's
 * chain id, resolves the counterfactual sender via the spec's getAddress,
 * reads its native (and, for token spends, token) balance and deployment
 * state, and prices the operation with the bundler's
 * eth_estimateUserOperationGas over a stub-signed UserOperation shaped
 * exactly like the one SmartAccountClient.sendCalls will submit.
 *
 * The bundler estimate is the AA path's pre-flight gate: bundlers simulate
 * the operation (validation and execution) to estimate it, so a call that
 * would revert makes this throw with the bundler's own message, and no
 * confirm screen is shown.
 */
export async function prepareAaCalls(
  bundle: AaClientBundle,
  ownerAddress: string,
  calls: Call[],
  options: {
    tokenSpend?: AaTokenSpend;
    displayTo?: string;
    token?: AaTokenTransfer;
    /**
     * True when the amount of a plain native transfer is exactly what the
     * smart-account Max button produced (SendScreen compares the amount text
     * with the last Max result). See the Max section below.
     */
    fromMax?: boolean;
    /**
     * What the smart-account Max reserved for the fee when it produced this
     * amount (maxAaSendDetails). Used only with `fromMax` and only to say WHY
     * an amount was lowered (AaSendQuote.maxAdjustment.reason); it never
     * changes the amount, which is always the balance minus the fee read now.
     */
    maxReserved?: MaxAaReservation;
    /**
     * Slice p29-H: set ONLY by the Send screen for its own smart-account
     * send (owner key, fee from the account). An eligible quote
     * (./lanes.ts laneEligible) then goes out on the root lane allocated
     * here (allocateRootLane) instead of always lane 0; any other quote,
     * with or without this option, goes out exactly as before.
     */
    lanes?: AaSendScreenLanes;
    /**
     * Slice p31-3: set ONLY by sessions.ts prepareSessionRevoke for a
     * session revocation. Such a quote is eligible for root lanes 1 to 3
     * under exactly the conditions of a Send-screen send (./lanes.ts
     * laneEligible), and is placed on the lane of `after` while that
     * operation may still be included (planAaQuoteLanes).
     */
    revocation?: AaRevocationLanes;
    /**
     * Slice p33-15b: the "Send again" pin for a quote made WITHOUT the Send
     * screen's `lanes` option (./passkeys.ts preparePasskeyCalls, for the
     * passkey signer). Held exactly as `lanes.resendOf` is on a quote that is
     * not eligible: refused unless the pin is on the spec's own key and the
     * nonce read for the quote is the pin's. `lanes.resendOf` wins when both
     * are given.
     */
    resendOf?: AaResendPin;
  } = {},
): Promise<AaSendQuote> {
  if (calls.length === 0) throw new Error('Nothing to send: the operation has no calls.');
  const nodeClient = new NodeClient(bundle.node);
  const chainId = await nodeClient.chainId();
  if (chainId !== bundle.chainId) {
    throw new Error(
      `Endpoint is chain id ${chainId}, expected ${bundle.chainId}. ` +
        'Check the RPC endpoint in Settings.',
    );
  }

  const owner = addressOnlyOwner(ownerAddress);
  const sender = await bundle.client.getAddress(owner);
  // EIP-7702 account: "deployed" means delegated to the wallet's Kernel
  // delegate; a plain EOA gets the tuple on this operation (first op only).
  let eip7702: AaSendQuote['eip7702'];
  if (bundle.eip7702) {
    const status = await readDelegationStatus(bundle.node, sender);
    if (status.kind === 'contract') {
      throw new Error(`${sender} holds contract code that is not an EIP-7702 delegation.`);
    }
    if (status.kind === 'delegated' && status.delegate.toLowerCase() !== bundle.eip7702.delegate.toLowerCase()) {
      throw new Error(
        `This account is delegated to ${status.delegate}, not the wallet's Kernel delegate ` +
          `${bundle.eip7702.delegate}. The wallet does not replace another delegation; revoke it ` +
          'first (Upgrade this account → Revoke).',
      );
    }
    // An operation that carries the authorization (the account is not yet
    // delegated) needs the delegate's code on this chain, as the
    // set-code path checks (delegation.ts prepareSetCodeTx): on a network
    // the user added, Kernel v3.3 may not be deployed.
    if (status.kind === 'none' && !(await readWalletDelegateDeployed(bundle.node))) {
      throw new Error(kernelDelegateMissingMessage(chainNameForMessage(bundle.chainId)));
    }
    eip7702 = { upgrade: status.kind === 'none', delegate: bundle.eip7702.delegate };
  }
  // Node reads only: the bundler is not contacted until the wallet's own
  // funding check below has passed.
  // The EntryPoint deposit is one eth_call (balanceOf on the EntryPoint);
  // it is read for self-paid operations only, because it can pay the fee
  // (see aaCanPaySelf). A failed read counts as no deposit, which is the
  // stricter side and what the wallet assumed before it was read here.
  const [senderBalance, deployed, nonceRead, suggestedFees, tokenBalance, depositRead] = await Promise.all([
    nodeClient.getBalance(sender),
    eip7702 ? Promise.resolve(!eip7702.upgrade) : bundle.client.isDeployed(owner),
    bundle.client.getNonce(owner),
    suggestFeesRetryingOnce(nodeClient),
    options.tokenSpend
      ? fetchTokenBalanceVia(bundle.node, options.tokenSpend.contract, sender)
      : Promise.resolve(null),
    bundle.sponsored ? Promise.resolve(null) : bundle.client.getEntryPointDeposit(sender).catch(() => null),
  ]);

  // Slice p29-H: the root lane of an eligible Send-screen quote, and what this
  // phone's operations of the same account that are still waiting set aside
  // (planAaQuoteLanes; no request at all when this phone has no record of the
  // account). A quote that is not eligible keeps the spec's own key, exactly
  // as before, and only has the reservations subtracted.
  const rootLane = await planAaQuoteLanes({
    bundle,
    owner,
    sender,
    eligible: laneEligible({
      sendScreen: options.lanes?.sendScreen === true,
      revocation: options.revocation?.revocation === true,
      accountType: bundle.accountType,
      deployed,
      eip7702Upgrade: eip7702?.upgrade === true,
      sponsored: bundle.sponsored,
      // A token-paid fee (./token-gas.ts), a passkey signer (./passkeys.ts,
      // whose spec also has its own key) and an off-line signer
      // (./cold-aa.ts) never pass the Send screen's `lanes` option here.
      tokenGas: false,
      passkey: false,
      specHasOwnKey: bundle.spec.getNonceKey !== undefined,
      cold: false,
    }),
    resendOf: options.lanes?.resendOf ?? options.resendOf ?? null,
    follow: options.revocation?.after ?? null,
    nowMs: Date.now(),
  });
  const lane = rootLane.lane;
  const reserved = rootLane.reserved;
  // The nonce of the quote's own lane: read again only for a lane above 0
  // (the read above is lane 0's, or the spec's own key's).
  const nonce = lane !== null && lane.key !== ROOT_LANE_KEY ? await bundle.client.getNonce(owner, { rootLane: lane.key }) : nonceRead;
  // "Send again": the new operation must take exactly the dropped one's place.
  if (lane !== null && lane.pinnedNonce !== null && nonce !== lane.pinnedNonce) throw new AaLaneRefusalError('resend-moved');
  // Slice p33-15b: the same for a quote that is not eligible (no root lane):
  // the planner already refused a pin on another key, so the nonce read above
  // (the spec's own key's) must be the pin's, before any bundler request.
  if (lane === null && rootLane.pin !== null && nonce !== rootLane.pin.nonce) throw new AaLaneRefusalError('resend-moved');
  const resendPin: AaQuoteResendPin | null = rootLane.pin === null ? null : { nonceKey: rootLane.pin.nonceKey, nonce: rootLane.pin.nonce };
  // Slice p29-J: the dropped operation of this phone whose place this quote
  // takes (signed for the very nonce just read), which the Review names. The
  // "Send again" pin counts only where the planner accepted it (pinnedNonce).
  const takesPlaceOf =
    lane === null ? null : droppedPlaceTaken(rootLane.droppedOnLane, nonce, lane.pinnedNonce !== null ? (options.lanes?.resendOf ?? null) : null);
  const quoteLane: AaQuoteRootLane | null = lane === null ? null : { ...lane, takesPlaceOf };
  // Above lane 0, or while another root lane of the account holds a waiting
  // operation, the deposit counts as zero (AaQuoteRootLane.depositAsZero, the
  // engine's RootLaneOption): the waiting operation's fee may be taken from
  // it first. The deposit row is then not shown either.
  const deposit = lane?.depositAsZero === true ? 0n : depositRead;
  // The balance the funding checks may use: the account's balance less what
  // its waiting operations set aside (their amounts and displayed fees).
  const balance = availableAfterReservation(senderBalance, reserved.native);

  if (options.tokenSpend && tokenBalance !== null && options.tokenSpend.amount > tokenBalance) {
    throw new Error(
      `Sending ${options.tokenSpend.amount} base units of ${options.tokenSpend.symbol} exceeds ` +
        `the token balance of ${tokenBalance} base units held by the smart account ${sender}. ` +
        'Smart-account sends spend the smart account’s tokens, not the owner address’s.',
    );
  }
  if (options.tokenSpend && tokenBalance !== null) {
    const tokenReserved = reserved.tokens.get(options.tokenSpend.contract.toLowerCase()) ?? 0n;
    const tokenAvailable = availableAfterReservation(tokenBalance, tokenReserved);
    if (options.tokenSpend.amount > tokenAvailable) {
      // Slice p29-J: in the token's own units when its decimals are known
      // here, which is when the quote also carries the token's display
      // fields for the same contract (prepareAaErc20Send, and the passkey
      // quote of a token send); otherwise in base units, as before.
      const decimals =
        options.token && options.token.contract.toLowerCase() === options.tokenSpend.contract.toLowerCase() ? options.token.decimals : null;
      throw new AaReservedShortfallError(
        sender,
        t('aa.lanes.tokenReserved', {
          reserved: reservedTokenAmountText(tokenReserved, decimals, options.tokenSpend.symbol),
          available: reservedTokenAmountText(tokenAvailable, decimals, options.tokenSpend.symbol),
          symbol: options.tokenSpend.symbol,
        }),
        tokenAvailable,
      );
    }
  }

  const requested = calls.reduce((sum, c) => sum + c.value, 0n);
  let amount = requested;
  // Smart-account Max (mirrors prepareEvmSend's fromMax in ./send.ts): Max
  // subtracts one fee snapshot (maxAaSend), Review quotes again with fresh
  // fees and a fresh bundler estimate, and a small rise would otherwise make
  // the wallet refuse its own Max. Only a self-paid plain native transfer (one
  // call, no calldata) whose amount came from Max is ever lowered; typed
  // amounts, contract calls, batches and sponsored operations are not.
  //
  // DEPOSIT RULE FOR MAX (a decision): a Max amount must fit beside the FULL
  // displayed worst-case fee, i.e. amount + fee <= balance, ignoring the
  // EntryPoint deposit. SmartAccountClient.sendCalls re-estimates the gas
  // limits when it signs; since phase 29 item 1 (a) the displayed fee
  // carries the gas-estimate margin and signedFeeGuard refuses any signed
  // worst case above it, so the prefund the account is asked for during
  // validation, before the transfer runs, is at most this fee minus the
  // deposit. With amount + fee <= balance the transfer therefore always
  // fits after the prefund, whatever the deposit; the unused deposit stays
  // a reserve. aaCanPaySelf (typed amounts) still lets the deposit pay the
  // fee.
  const trimMax =
    options.fromMax === true && !bundle.sponsored && calls.length === 1 && calls[0]!.data.length === 0;
  // Funding pre-check, BEFORE any bundler call. A new smart account starts
  // with a zero balance, and the bundler's estimate of an operation the
  // account cannot pay for fails with a raw "AA21 didn't pay prefund"
  // error that names neither the account nor the remedy. This check is
  // strictly weaker than the worst-case check after the estimate (which
  // adds the gas cost): self-paid, the account must hold MORE than the
  // amount, because any non-zero fee on top would exceed the balance —
  // unless the EntryPoint deposit is non-zero, which may pay the whole fee,
  // so then it must hold at least the amount; sponsored, it must hold at
  // least the amount. So it never refuses an operation the full check would
  // accept.
  // A Max amount may be lowered below, so for it the pre-check asks only
  // whether the account can pay for a zero-value operation at all.
  const checkAmount = trimMax ? 0n : amount;
  const cannotPay = bundle.sponsored
    ? checkAmount > balance
    : (deposit ?? 0n) > 0n
      ? checkAmount > balance
      : suggestedFees.maxFeePerGas > 0n && checkAmount >= balance;
  // The "can be funded before it is deployed" sentence belongs to factory
  // accounts that are not deployed yet; an EIP-7702 account is the owner's own
  // address, so the sentence is left out there (deployed: null).
  const multisigSender = bundle.accountType === 'kernel-multisig';
  const fundingFacts = () => ({
    sender,
    amount,
    balance,
    sponsored: bundle.sponsored,
    deployed: eip7702 ? null : deployed,
    deposit,
    ...(multisigSender ? { multisig: true } : {}),
  });
  // The title for an account that could not pay for any send (the multisig's
  // own wording for a multi-signature account).
  const fundingTitle = aaFundingTitleFor(bundle.accountType);
  if (cannotPay) {
    // The title says what is short. An account that could pay for SOME send
    // (it holds a balance, or — self-paid — an EntryPoint deposit that can
    // pay a fee; a sponsored account always can) is short only for this
    // amount; an account with nothing keeps AA_FUNDING_TITLE. A zero amount
    // (token sends, the Max probe) is refused here only when the account
    // has nothing at all.
    const canPaySomeSend = bundle.sponsored || balance > 0n || (deposit ?? 0n) > 0n;
    throw new AaFundingError(
      sender,
      aaFundingMessage({ ...fundingFacts(), fee: null }) + reservedBalanceNote(reserved.native, bundle.chainId),
      checkAmount > 0n && canPaySomeSend
        ? aaAmountShortfallTitle(nativeSymbolFor(bundle.chainId), !bundle.sponsored)
        : fundingTitle,
    );
  }

  // The bundler's floor plus AA_FEE_FLOOR_HEADROOM_PERCENT: sendAa never
  // raises these fees after the review, so a modest rise of the floor
  // between this quote and the send must already fit.
  const fees = quoteFeesOverFloor(suggestedFees, await bundlerFeeFloor(bundle.bundler));

  const factoryArgs = deployed || eip7702 ? undefined : await bundle.spec.getFactoryArgs(owner);
  // The tuple travels only while the account is still plain. For the
  // estimate it is the dummy-signed stub (viem's values); the authority's
  // nonce is its current one, because the bundler's transaction carries it.
  const stubAuth =
    eip7702?.upgrade === true
      ? stubEip7702Authorization(
          bundle.chainId,
          eip7702.delegate,
          BigInt((await bundle.node('eth_getTransactionCount', [sender, 'pending'])) as string),
        )
      : undefined;
  // The stub-signed operation the bundler estimates: shaped exactly like
  // the one SmartAccountClient.sendCalls will submit. Also used again by the
  // pre-prompt estimate (prePromptEstimates, checkAaQuoteBeforeApproval) with the nonce and
  // deployment state read again at that moment.
  const stubOpFor = (
    candidate: Call[],
    opNonce: bigint,
    opFactory: typeof factoryArgs,
    opAuth: typeof stubAuth,
  ): UserOperation => ({
    sender,
    nonce: opNonce,
    ...(opFactory
      ? { factory: opFactory.factory, factoryData: opFactory.factoryData }
      : {}),
    callData: bundle.spec.encodeCalls(candidate),
    callGasLimit: 0n,
    verificationGasLimit: 0n,
    preVerificationGas: 0n,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    signature: bundle.spec.stubSignature(),
    ...(opAuth ? { eip7702Auth: opAuth } : {}),
  });
  // Prices one candidate call list: the bundler estimate (the AA path's
  // pre-flight gate) plus the deposit top-up headroom, and the worst-case fee.
  const price = async (candidate: Call[]) => {
    const op = stubOpFor(candidate, nonce, factoryArgs, stubAuth);
    let estimated: Awaited<ReturnType<BundlerClient['estimateUserOperationGas']>>;
    try {
      // Checked: an estimate with an impossible (zero) limit is asked for
      // again and, if it stays impossible, refused here, so it never
      // reaches a confirm screen (ImpossibleGasEstimateError →
      // describeAaError).
      estimated = await new BundlerClient(bundle.bundler, ENTRYPOINT_V07).estimateUserOperationGasChecked(
        op,
        bundle.estimateRetries ?? aaEstimateRetriesFor(bundle.chainId),
      );
    } catch (e) {
      // The pre-check above cannot see the gas, so an account holding a
      // little more than the amount can still fail the bundler's simulation
      // with AA21. Say what it means and which address to fund, keeping the
      // bundler's words.
      const raw = e instanceof Error ? e.message : String(e);
      if (isPrefundError(raw)) {
        // A candidate that sends no native currency (a set-up) gets the
        // estimate-specific wording: there is no amount to name, and the
        // fee is unknown because the estimate itself was refused.
        const sendsNothing = candidate.every((c) => c.value === 0n);
        throw new AaFundingError(
          sender,
          (sendsNothing
            ? aaEstimateFundingMessage({
                sender,
                balance,
                deposit,
                deployed: eip7702 ? null : deployed,
                ...(multisigSender ? { multisig: true } : {}),
              })
            : aaFundingMessage({ ...fundingFacts(), fee: null })) +
            reservedBalanceNote(reserved.native, bundle.chainId) +
            `\n\nThe bundler's message: ${raw}`,
          fundingTitle,
        );
      }
      throw e;
    }
    // The limits the bundle's client would sign for this estimate (its
    // padding, then the deposit top-up headroom), and the displayed
    // worst-case fee with the gas-estimate margin (aaQuoteGasFromEstimate;
    // phase 29 item 1 (a)). The headroom is decided on the MARGINED prefund,
    // so a fresh estimate at signing time that grew by no more than the
    // margin cannot cross the deposit and add headroom the displayed fee
    // did not include. Like the client, the quote keeps the plain estimate
    // when the deposit read failed, and a client built without the headroom
    // (none configured) is mirrored as such. The deposit was read once
    // above, with the other node reads, and also counts in the funding
    // checks; a sponsored operation reads none.
    const quoted = aaQuoteGasFromEstimate({
      op,
      estimate: estimated,
      ...(bundle.client.gasPaddingPct ? { gasPaddingPct: bundle.client.gasPaddingPct } : {}),
      deposit: bundle.sponsored ? null : deposit,
      depositTopUpVerificationGas: bundle.client.depositTopUpVerificationGas ?? 0n,
      marginPercent: aaGasEstimateMarginPercentFor(bundle.chainId),
    });
    const gas = quoted.limits;
    // OP-stack chains (Base Sepolia): NO separate layer 1 data fee is added
    // here, unlike the EOA quotes in send.ts. The bundler's EOA sends the
    // handleOps transaction and pays its L1 data fee; the account repays the
    // bundler through preVerificationGas, which bundlers price to include it
    // (Pimlico's permissionless.js FAQ, docs.pimlico.io/references/
    // permissionless/faqs, read 2026-10-03: "The preVerificationGas accounts
    // for: Gas overhead that can't be calculated onchain; L1 data costs when
    // operating on L2 networks"). ERC-4337 itself (Final, section "Estimating
    // preVerificationGas") leaves the method open ("depends on non-permanent
    // network properties such as operation and data gas pricing"), and the
    // EntryPoint's prefund is gas limits × maxFeePerGas, so the figure below
    // is already the account's worst case. ZeroDev does not document its
    // formula. A read-only comparison on 2026-10-03 (the same counterfactual
    // Kernel deployment op estimated by ZeroDev on both test networks, with a
    // balance state override) gave preVerificationGas 51,428 on Ethereum
    // Sepolia and 56,811 on Base Sepolia — about 5,400 gas more on Base, more
    // than the GasPriceOracle's L1 fee for the op's bytes expressed in gas
    // at its maxFeePerGas (about 1,000 gas). That is consistent with the L1
    // data cost being priced in, not a proof of ZeroDev's formula.
    const gasTotal = gas.callGasLimit + gas.verificationGasLimit + gas.preVerificationGas;
    // With a paymaster the sponsor pays the gas: the account only needs to
    // cover the amount itself. Self-paid keeps the full worst-case check,
    // on the displayed (margined) worst case.
    return {
      estimated,
      gas,
      gasTotal,
      headroom: quoted.headroom,
      gasMargin: quoted.gasMargin,
      fee: bundle.sponsored ? 0n : quoted.worstCase,
    };
  };
  // Why a Max amount had to be lowered: what Max reserved against the first
  // figures priced here, before any lowering (the rule is send.ts
  // maxAdjustmentReason, with the operation's whole gas in place of a
  // transaction's gas limit). Only used when the caller passed a reservation.
  let firstPriced: { gasTotal: bigint; fee: bigint } | null = null;

  // The single call of a Max transfer with another value.
  const withValue = (value: bigint): Call[] => [{ ...calls[0]!, value }];
  let currentCalls = calls;
  if (trimMax && amount >= balance) {
    // The balance no longer exceeds the Max figure (it fell, or the Max was
    // computed while a paymaster sponsored the gas). A transfer of more than
    // the account can pay is not a safe thing to ask the bundler to
    // simulate, so price a 1-wei transfer first (AA_MAX_PROBE_VALUE_WEI,
    // priced like the real amount), falling back to a zero-value one when
    // that fails, as maxAaSend does.
    let probe: Awaited<ReturnType<typeof price>>;
    try {
      probe = await price(withValue(AA_MAX_PROBE_VALUE_WEI));
    } catch {
      probe = await price(withValue(0n));
    }
    // The balance-fell branch: the reason compares the probe (a 1-wei
    // transfer, as Max priced) with the reservation, so with the same fee and
    // gas it reads 'balance'.
    firstPriced = probe;
    const room = balance > probe.fee ? balance - probe.fee : 0n;
    if (room <= 0n) {
      throw new AaFundingError(
        sender,
        aaFundingMessage({ ...fundingFacts(), fee: probe.fee }) + reservedBalanceNote(reserved.native, bundle.chainId),
        fundingTitle,
      );
    }
    amount = room;
    currentCalls = withValue(amount);
  }
  let priced = await price(currentCalls);
  if (firstPriced === null) firstPriced = priced;
  if (trimMax) {
    for (let round = 0; round < AA_MAX_TRIM_ROUNDS && amount + priced.fee > balance; round++) {
      const lowered = balance - priced.fee;
      if (lowered <= 0n) break;
      amount = lowered;
      currentCalls = withValue(amount);
      priced = await price(currentCalls);
    }
  }
  const { gas, fee } = priced;
  const affordable = bundle.sponsored
    ? amount <= balance
    : aaCanPaySelf({ amount, fee, balance, deposit });
  if (!affordable) {
    // Self-paid: if the balance (with the deposit) covers the fee alone, the
    // account is short only for the amount plus the fee; if it cannot cover
    // even the fee, no send would go through and AA_FUNDING_TITLE stays.
    // Sponsored: the fee is not the account's, so only the amount is short.
    const feeAloneFits = bundle.sponsored || aaFeeFromBalance(fee, deposit) <= balance;
    throw new AaFundingError(
      sender,
      aaFundingMessage({ ...fundingFacts(), fee: bundle.sponsored ? null : fee }) + reservedBalanceNote(reserved.native, bundle.chainId),
      amount > 0n && feeAloneFits
        ? aaAmountShortfallTitle(nativeSymbolFor(bundle.chainId), !bundle.sponsored)
        : fundingTitle,
    );
  }

  const quote: AaSendQuote = {
    kind: 'aa',
    calls: currentCalls,
    to: options.displayTo ?? currentCalls[0]!.to,
    amount,
    sender,
    senderBalance,
    deployed,
    callGasLimit: gas.callGasLimit,
    verificationGasLimit: gas.verificationGasLimit,
    depositTopUpHeadroom: priced.headroom,
    preVerificationGas: gas.preVerificationGas,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    fee,
    ...(bundle.sponsored ? {} : { gasMargin: priced.gasMargin }),
    total: amount + fee,
    sponsored: bundle.sponsored,
    accountType: bundle.accountType,
    ...(options.tokenSpend && tokenBalance !== null
      ? { tokenSpend: { ...options.tokenSpend, balance: tokenBalance } }
      : {}),
    ...(options.token ? { token: options.token } : {}),
    ...(eip7702 ? { eip7702 } : {}),
    ...(bundle.recovered ? { recovered: true } : {}),
    ...(deposit !== null && lane?.depositAsZero !== true ? { deposit } : {}),
    ...(reserved.native > 0n ? { reservedForWaiting: reserved.native } : {}),
    ...(quoteLane !== null ? { rootLane: quoteLane } : {}),
    ...(resendPin !== null ? { resendPin } : {}),
    ...(amount !== requested
      ? {
          maxAdjustment: options.maxReserved
            ? {
                requested,
                reason: maxAdjustmentReason(
                  {
                    gasLimit: options.maxReserved.gasTotal,
                    maxFeePerGas: options.maxReserved.maxFeePerGas,
                    fee: options.maxReserved.fee,
                  },
                  { gasLimit: firstPriced.gasTotal, maxFeePerGas: fees.maxFeePerGas, fee: firstPriced.fee },
                ),
              }
            : { requested },
        }
      : {}),
  };
  // The pre-prompt estimate (pass p26-emu2 finding 1): the same stub
  // operation, with the nonce and the deployment state read again, asked of
  // the bundler once more by checkAaQuoteBeforeApproval just before the
  // device prompt.
  // Since phase 29 item 1 (a) it also says which client signs, so the check
  // can work out what that client would sign for the fresh estimate and
  // compare it with the displayed fee before the prompt.
  const finalCalls = currentCalls;
  registerPrePromptEstimate(quote, async () => {
    const [nonceNow, deployedNow] = await Promise.all([
      // Slice p29-H: the nonce of the quote's own lane, never lane 0's for a
      // quote on another lane.
      bundle.client.getNonce(owner, lane !== null ? { rootLane: lane.key } : {}),
      eip7702 ? Promise.resolve(deployed) : bundle.client.isDeployed(owner),
    ]);
    // "Send again": refused before the prompt once the dropped operation's
    // place has been used.
    if (lane !== null && lane.pinnedNonce !== null && nonceNow !== lane.pinnedNonce) throw new AaLaneRefusalError('resend-moved');
    // Slice p29-J: a quote whose Review named the dropped operation whose place
    // it takes is refused before the prompt once that place is no longer the
    // one it would be signed for (the dropped operation, or another one, was
    // included since), so the Review's line is never wrong about what is
    // signed. The user reviews again.
    if (takesPlaceOf !== null && nonceNow !== takesPlaceOf.nonce) throw new Error(t('aa.lanes.wrongPlace'));
    const authNow =
      eip7702?.upgrade === true
        ? stubEip7702Authorization(
            bundle.chainId,
            eip7702.delegate,
            BigInt((await bundle.node('eth_getTransactionCount', [sender, 'pending'])) as string),
          )
        : undefined;
    const stubNow = stubOpFor(finalCalls, nonceNow, deployedNow ? undefined : factoryArgs, authNow);
    const estimate = await new BundlerClient(bundle.bundler, ENTRYPOINT_V07).estimateUserOperationGasChecked(
      stubNow,
      bundle.estimateRetries ?? aaEstimateRetriesFor(bundle.chainId),
    );
    // Kept for sendAa (pass p27-emu2 finding 1, by checkAaQuoteBeforeApproval):
    // the engine uses it only if the send-time estimate of the very same stub
    // operation comes back impossible, and only within
    // PRE_CHECKED_ESTIMATE_MAX_AGE_MS.
    return {
      op: stubNow,
      estimate,
      checkedAtMs: Date.now(),
      chainId: bundle.chainId,
      entryPoint: ENTRYPOINT_V07,
    };
  }, lane?.depositAsZero === true ? depositAsZeroSigningLimits(bundle.client) : bundle.client);
  // Slice p29-G: the lane this quote will be sent on (the spec's own nonce
  // key, a passkey's, or the root lane), so checkAaQuoteBeforeApproval can
  // refuse it before the device prompt while an earlier operation of this
  // phone still waits on that lane. Slice p29-H: the root lane allocated
  // above when the quote has one.
  registerAaQuoteLane(quote, aaLaneOf(bundle, owner, sender, quote.rootLane?.key));
  return quote;
}

/**
 * The calls the user asked for in a smart-account quote, without the one
 * call the wallet itself inserts: an ERC-7677 USDC-fee quote (tokenGas.source
 * 'erc7677', ./token-gas.ts) starts with approve(paymaster, maxTokenCharge)
 * on the fee token, which the confirm screen already explains in its grant
 * box. Only that exact first call is dropped (same token contract, value 0,
 * byte-identical calldata, and at least one call after it); any other
 * approve, including one the user asked for, stays in the list. Every other
 * quote is returned unchanged.
 */
export function aaUserCalls(quote: Pick<AaSendQuote, 'calls' | 'tokenGas'>): readonly Call[] {
  const tg = quote.tokenGas;
  if (!tg || tg.source !== 'erc7677' || quote.calls.length < 2) return quote.calls;
  const inserted = erc7677TokenApproveCall(tg.token, tg.paymaster, tg.maxTokenCharge);
  const first = quote.calls[0]!;
  const sameData =
    first.data.length === inserted.data.length && first.data.every((byte, i) => byte === inserted.data[i]);
  const isInserted = first.to.toLowerCase() === inserted.to.toLowerCase() && first.value === 0n && sameData;
  return isInserted ? quote.calls.slice(1) : quote.calls;
}

/**
 * What the Send confirm's risk card checks for a smart-account quote
 * (finding 1 of the 2026-10-04 emulator run): the first USER call's target
 * and calldata (aaUserCalls: the paymaster approval an ERC-7677 USDC-fee
 * quote inserts is skipped, so the card equals the ETH-fee card for the
 * same send), and, for a token send, the token's RECIPIENT as the
 * counterparty — exactly as the regular-account token path passes it — so
 * the card describes the person or contract receiving the tokens (and the
 * wallet's own accounts as its own), not the token contract.
 */
export function aaRiskWarningTarget(
  quote: Pick<AaSendQuote, 'calls' | 'token' | 'tokenGas'>,
): { to: string; data: Uint8Array; counterparty?: string } {
  const first = aaUserCalls(quote)[0]!;
  return quote.token
    ? { to: first.to, data: first.data, counterparty: quote.token.recipient }
    : { to: first.to, data: first.data };
}

/** The confirm-screen label of the smart-account sender row. */
export function aaSenderLabel(
  quote: Pick<AaSendQuote, 'eip7702' | 'recovered'> & { accountType?: AaAccountType },
): string {
  if (quote.accountType === 'kernel-multisig') return 'From multi-signature account (co-signers approved)';
  if (quote.eip7702) return 'From (your own address)';
  if (quote.recovered) return 'From recovered smart account (not found from your recovery phrase alone)';
  return 'From smart account';
}

/** The AA quote for a plain native transfer (one call, no calldata). */
export async function prepareAaSend(
  bundle: AaClientBundle,
  ownerAddress: string,
  to: string,
  amount: bigint,
  options: { fromMax?: boolean; maxReserved?: MaxAaReservation; lanes?: AaSendScreenLanes } = {},
): Promise<AaSendQuote> {
  return prepareAaCalls(
    bundle,
    ownerAddress,
    [{ to, value: amount, data: new Uint8Array(0) }],
    {
      ...(options.fromMax === true ? { fromMax: true } : {}),
      ...(options.maxReserved ? { maxReserved: options.maxReserved } : {}),
      ...(options.lanes ? { lanes: options.lanes } : {}),
    },
  );
}

/**
 * The single call that sends `amount` of an ERC-20 FROM the smart account:
 * transfer(recipient, amount) on the token contract, value 0. A plain
 * transfer needs no approve — the smart account moves its own tokens.
 */
export function aaErc20TransferCalls(contract: string, recipient: string, amount: bigint): Call[] {
  return [{ to: contract, value: 0n, data: encodeErc20Transfer(recipient, amount) }];
}

/**
 * The ERC-20 a smart-account token send names, as the screens pass it.
 * `chainCaip2` is the token's own CAIP-2 chain (its CAIP-19 id's chain,
 * tokens.ts): when present, the quote and Max refuse a token from another
 * chain before any request, because tokens are tracked per chain since phase
 * 13 item 1 and the same contract address can mean something else (or
 * nothing) elsewhere. Optional so older callers keep working unchanged.
 */
export interface AaErc20Target {
  contract: string;
  recipient: string;
  symbol: string;
  decimals: number;
  chainCaip2?: string;
}

/**
 * Refuses a token whose CAIP-2 chain is not the bundle's chain (no request
 * is made first). A token without `chainCaip2` is not checked.
 */
export function assertAaTokenChain(bundle: Pick<AaClientBundle, 'chainId'>, token: { symbol: string; chainCaip2?: string }): void {
  if (token.chainCaip2 === undefined) return;
  const expected = eip155Caip2(bundle.chainId);
  if (token.chainCaip2 !== expected) {
    throw new Error(
      `${token.symbol} belongs to ${token.chainCaip2}, but this smart account is on ${expected}. ` +
        'Nothing was quoted; switch to the token\u2019s network to send it.',
    );
  }
}

/**
 * Smart-account ERC-20 send quote: one transfer call, token balance checked
 * against the SMART ACCOUNT, gas (in ETH) checked against the smart
 * account's ETH balance unless sponsored. A token from another chain
 * (`chainCaip2`) is refused before any request.
 */
export async function prepareAaErc20Send(
  bundle: AaClientBundle,
  ownerAddress: string,
  token: AaErc20Target & { amount: bigint },
  options: { lanes?: AaSendScreenLanes } = {},
): Promise<AaSendQuote> {
  assertAaTokenChain(bundle, token);
  // The quote's `token` carries exactly the display fields (never the
  // chain id), so quotes stay key-for-key what they were before.
  const display: AaTokenTransfer = {
    contract: token.contract,
    recipient: token.recipient,
    amount: token.amount,
    symbol: token.symbol,
    decimals: token.decimals,
  };
  return prepareAaCalls(
    bundle,
    ownerAddress,
    aaErc20TransferCalls(token.contract, token.recipient, token.amount),
    {
      tokenSpend: { contract: token.contract, amount: token.amount, symbol: token.symbol },
      displayTo: token.recipient,
      token: display,
      ...(options.lanes ? { lanes: options.lanes } : {}),
    },
  );
}

/**
 * Smart-account token Max: the smart account's full token balance (gas is
 * paid in ETH). Refuses — through the quote's own insufficient-funds error
 * — when the smart account's ETH cannot cover the worst-case fee for
 * sending that balance. Returns 0n for an empty token balance. A token from
 * another chain (`chainCaip2`) is refused before any request.
 * Slice p29-H: when part of the token balance is set aside for this
 * account's waiting operations, the quote refuses the full balance before any
 * bundler call (AaReservedShortfallError) and Max is what is left
 * (`available`), quoted once more; 0n when nothing is left.
 */
export async function maxAaErc20Send(
  bundle: AaClientBundle,
  ownerAddress: string,
  token: AaErc20Target,
  options: { lanes?: AaSendScreenLanes } = {},
): Promise<bigint> {
  assertAaTokenChain(bundle, token);
  const sender = await resolveAaSender(bundle, ownerAddress);
  const balance = await fetchTokenBalanceVia(bundle.node, token.contract, sender);
  if (balance === 0n) return 0n;
  try {
    await prepareAaErc20Send(bundle, ownerAddress, { ...token, amount: balance }, options);
    return balance;
  } catch (e) {
    if (!(e instanceof AaReservedShortfallError)) throw e;
    if (e.available === 0n) return 0n;
    await prepareAaErc20Send(bundle, ownerAddress, { ...token, amount: e.available }, options);
    return e.available;
  }
}

/**
 * The value of the transfer the smart-account Max probe prices (maxAaSend,
 * and prepareAaCalls when the balance fell below a Max figure): 1 wei, the
 * same as the regular-account Max (MAX_ESTIMATE_VALUE_WEI in ./send.ts).
 *
 * WHY NOT ZERO. The account sends the amount with an inner CALL: Kernel v3.3's
 * execute(mode, executionCalldata) for a single call runs ExecLib.execute,
 * whose assembly is `call(gas(), target, value, …)` (zerodevapp/kernel at
 * cd697c7e, src/Kernel.sol line 330, src/utils/ExecLib.sol lines 38–45 and
 * 93–98; the engine's encodeKernelExecute packs the value into the
 * calldata), and the SimpleAccount path does the same through
 * `target.call{value: value}(data)` (eth-infinitism/account-abstraction
 * v0.7.0, contracts/samples/SimpleAccount.sol lines 58 and 113–114). The
 * EVM charges that CALL more when the value is non-zero:
 * before Glamsterdam CALL_VALUE 9,000, plus NEW_ACCOUNT 25,000 when the
 * recipient does not exist (ethereum/execution-specs at ce7375fe,
 * src/ethereum/forks/prague/vm/gas.py lines 52–54 and
 * vm/instructions/system.py lines 395–398); after it CALL_VALUE
 * ACCOUNT_WRITE + CALL_STIPEND = 11,300 execution gas, plus the new-account
 * charge as 183,600 state gas when the recipient does not exist
 * (forks/amsterdam/vm/gas.py lines 48–55 and 84–86,
 * vm/instructions/system.py lines 505 and 543–546). EIP-2780 changes the
 * TOP-LEVEL transaction's intrinsic and runtime charges only: its
 * Specification prices tx.sender, tx.to and tx.value, and it says that "all
 * execution-level account touches, including internal CALLs" follow the
 * standard EIP-2929 model ("Interactions with other EIPs") and that
 * "internal CALL-based account creation … already pays for the new leaf"
 * ("Motivation"; EIPS/eip-2780.md, Last Call, read 2026-11-07). So a
 * zero-value probe is estimated at least 9,000 / 11,300 gas
 * below the transfer Max then fills in, and up to a new account's charge
 * below it for a never-used recipient, and Review then lowers the amount
 * with a sentence blaming a fee rise that did not happen. Those charges
 * depend only on whether the value is zero and whether the recipient
 * exists, so 1 wei prices the same CALL as the real amount; the amount
 * then differs from 1 wei only in a few calldata bytes of the value word,
 * which the trim rounds absorb (AA_MAX_TRIM_ROUNDS).
 */
export const AA_MAX_PROBE_VALUE_WEI = MAX_ESTIMATE_VALUE_WEI;

/**
 * The largest amount the smart account can send right now (phase 5's
 * AA Max slice): the full balance under sponsorship, else the balance
 * minus the worst-case fee of a 1-wei transfer to the same recipient
 * (AA_MAX_PROBE_VALUE_WEI: a non-zero value is priced like the amount Max
 * fills in; prepareAaCalls with fromMax re-prices the exact amount at
 * Review). If the 1-wei probe fails (a smart account holding nothing, or
 * holding nothing beyond what the fee takes, so even 1 wei cannot move),
 * it is retried with value 0 exactly as before, so the refusal a user reads
 * is unchanged. Returns 0n when fees exceed the balance. The EntryPoint
 * deposit is deliberately NOT added: it stays as the reserve that absorbs a
 * fee rise at signing time (see the deposit rule for Max in prepareAaCalls).
 */
export async function maxAaSend(
  bundle: AaClientBundle,
  ownerAddress: string,
  to: string,
  options: { lanes?: AaSendScreenLanes } = {},
): Promise<bigint> {
  return (await maxAaSendDetails(bundle, ownerAddress, to, options)).amount;
}

/**
 * What the smart-account Max reserved for the fee: the operation's whole gas
 * (callGasLimit + verificationGasLimit, with the deposit top-up headroom the
 * quote adds, + preVerificationGas; the gas-estimate margin is not in it),
 * the max fee per gas it was priced at, and the probe quote's own displayed
 * worst-case fee, margin included (0 under sponsorship, when the account
 * pays none).
 */
export interface MaxAaReservation {
  gasTotal: bigint;
  maxFeePerGas: bigint;
  fee: bigint;
}

/**
 * What SendScreen remembers about the last smart-account native Max: the
 * same fields as the regular-account record (send.ts LastMaxResult), with
 * the smart-account reservation in place of the transaction's.
 */
export type LastAaMaxResult = Omit<LastMaxResult, 'reserved'> & { reserved?: MaxAaReservation };

/**
 * maxAaSend with what it reserved for the fee, so a quote that later has to
 * lower the Max amount can say why (prepareAaCalls option maxReserved), as
 * send.ts maxEvmSendDetails does for the regular account.
 * Slice p29-H: what this account's waiting operations set aside
 * (AaSendQuote.reservedForWaiting) is left out of the balance first, and the
 * probe is quoted with the Send screen's `lanes` option, so it is priced on
 * the lane the send itself would take.
 */
export async function maxAaSendDetails(
  bundle: AaClientBundle,
  ownerAddress: string,
  to: string,
  options: { lanes?: AaSendScreenLanes } = {},
): Promise<{ amount: bigint; reserved: MaxAaReservation }> {
  const laneOption = options.lanes ? { lanes: options.lanes } : {};
  let probe: AaSendQuote;
  try {
    probe = await prepareAaSend(bundle, ownerAddress, to, AA_MAX_PROBE_VALUE_WEI, laneOption);
  } catch (e) {
    // A refusal of the parallel-send rules (four waiting, a "Send again"
    // whose place was used) is the answer itself, not a probe to retry.
    if (isAaLaneRefusalError(e)) throw e;
    probe = await prepareAaSend(bundle, ownerAddress, to, 0n, laneOption);
  }
  const gasTotal = probe.callGasLimit + probe.verificationGasLimit + probe.preVerificationGas;
  const available = availableAfterReservation(probe.senderBalance, probe.reservedForWaiting ?? 0n);
  if (bundle.sponsored) {
    return { amount: available, reserved: { gasTotal, maxFeePerGas: probe.maxFeePerGas, fee: 0n } };
  }
  // The probe quote's own displayed worst case (phase 29 item 1 (a)): it
  // carries the gas-estimate margin, so Max leaves room for exactly the fee
  // a Review of that amount would display and the wallet would sign at most.
  const worstCase = probe.fee;
  return {
    amount: available > worstCase ? available - worstCase : 0n,
    reserved: { gasTotal, maxFeePerGas: probe.maxFeePerGas, fee: worstCase },
  };
}

/**
 * What sendAa reports once the bundler accepted an operation. Public data
 * only: the owner's address and BIP-32 path, never the DerivedAccount (whose
 * sign closure captures the private key).
 */
export interface AaSentEvent {
  bundle: AaClientBundle;
  owner: { address: string; path: string };
  quote: AaSendQuote;
  userOpHash: string;
}

export type AaSentListener = (event: AaSentEvent) => void | Promise<void>;

const sentListeners = new Set<AaSentListener>();

/**
 * Subscribes to accepted smart-account operations (every sendAa caller:
 * Send, Swap, Sessions, Guardians, WalletConnect). Used to start a Kernel
 * account's recovery record on its first use (./recovery.ts). Returns the
 * unsubscribe function.
 */
export function addAaSentListener(listener: AaSentListener): () => void {
  sentListeners.add(listener);
  return () => {
    sentListeners.delete(listener);
  };
}

/**
 * Calls `onChange` whenever something that decides smart-account
 * eligibility may have changed: the configuration was written (a bundler,
 * factory, account type, EIP-7702 upgrade or recovered-account link was
 * saved or cleared) or a smart-account operation was accepted by the
 * bundler (which may deploy the account once it is included). Returns one
 * function that removes both subscriptions. useAaStateRevision wraps it
 * for React; it is separate so scripts/check-aa.mjs can exercise it.
 */
export function subscribeAaStateChanges(onChange: () => void): () => void {
  const offConfig = addAaConfigChangedListener(onChange);
  const offSent = addAaSentListener(() => onChange());
  return () => {
    offConfig();
    offSent();
  };
}

/** Best-effort fan-out: a failing listener never affects the send. */
function notifyAaSent(event: AaSentEvent): void {
  for (const listener of [...sentListeners]) {
    try {
      const result = listener(event);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      // Listeners are bookkeeping; the operation was already accepted.
    }
  }
}

/**
 * Where an accepted operation's gas limits came from (pass p28-emu2): the
 * engine's GasEstimateSource, as SmartAccountClient.sendCalls reports it.
 * 'pre-checked' means the bundler's estimate at send time was impossible and
 * the estimate checked before the device prompt was used instead; nothing
 * else about the operation differs.
 */
export type AaGasEstimateSource = GasEstimateSource;

/**
 * The AaOperationSentEvent field for `source`: `{ gasEstimate: 'pre-checked' }`
 * when the stand-in was used, nothing otherwise (so every other event and
 * record keeps exactly its previous shape). For the callers of
 * notifyAaOperationSent and recordPendingUserOperation.
 */
export function aaGasEstimateField(source: AaGasEstimateSource | undefined): { gasEstimate?: 'pre-checked' } {
  return source === 'pre-checked' ? { gasEstimate: 'pre-checked' } : {};
}

/**
 * The one sentence shown after a send whose gas limits came from the
 * pre-checked estimate (pass p28-emu2), in the active language. Only then:
 * a screen shows it when aaGasStandInUsed(userOpHash) is true, Activity's
 * pending card when the record's `gasEstimate` is 'pre-checked'.
 */
export function aaGasStandInSentence(): string {
  return t('aa.gasStandIn.sent');
}

/**
 * What a smart-account quote counts against the app's spending limits: the
 * smart account's own outflows (its calls) and the displayed worst-case fee
 * (since phase 29 item 1 (a) with the gas-estimate margin, the conservative
 * side: the most the wallet will sign for), 0 when a paymaster sponsors it. The one definition: spending-policy.ts
 * spendingInputForQuote uses it for an 'aa' quote, and sendAa counts it
 * before the broadcast (./broadcast-spend.ts).
 */
export function aaQuoteSpendInput(
  quote: Pick<AaSendQuote, 'sender' | 'calls' | 'sponsored' | 'fee'>,
): { spender: string; calls: AaSendQuote['calls']; fee: bigint } {
  return { spender: quote.sender, calls: quote.calls, fee: quote.sponsored ? 0n : quote.fee };
}

/**
 * Quotes that already went to the network through sendAa, sendPasskeyCalls
 * or submitGuardianRecovery (whatever the outcome; refusals decided locally
 * before any request leave the quote usable). A quote's fees and gas figures are one moment's answer;
 * after a refusal (for example a bundler fee floor that rose) the same
 * Approve button must not send the same numbers again, so a second attempt
 * with the same quote object is refused and the screen re-quotes.
 */
const submittedQuotes = new WeakSet<object>();

/**
 * The pre-prompt estimate of each quote prepareAaCalls made (pass p26-emu2
 * finding 1): one checked bundler estimate (estimateUserOperationGasChecked
 * with the bundle's retry policy, aaEstimateRetriesFor) of the same stub
 * operation, run by checkAaQuoteBeforeApproval. Kept beside the quote, not
 * in it, so a quote's fields and every screen's copy of it are unchanged.
 * Each entry resolves to the estimate to keep for the send-time stand-in
 * (prePromptPassed), or null when none may be kept (a paymaster takes part).
 *
 * Phase 28 item 1: quotes made by the other wrappers get one too where an
 * honest estimate exists before the prompt — the passkey quote carries its
 * prepareAaCalls estimate (carryPrePromptEstimate: the same spec, stub and
 * calls), the ERC-7677 USDC-fee quote (./token-gas.ts) and the guardian
 * recovery submission (./recovery.ts) register theirs
 * (registerPrePromptEstimate). Circle's USDC-fee quote has none: its
 * paymaster stub carries a permit signed by the owner key (./token-gas.ts,
 * "WHY THE QUOTE HAS NO BUNDLER ESTIMATE"), which is never read before the
 * device prompt.
 */
const prePromptEstimates = new WeakMap<object, PrePromptEstimateEntry>();

/**
 * The client that will sign a quote's operation, as far as the pre-prompt
 * comparison needs it (phase 29 item 1 (a)): the engine's
 * SmartAccountClient.gasLimitsForEstimate, the same code its sendCalls uses
 * to turn an estimate into signed limits.
 */
export type AaSigningLimits = Pick<SmartAccountClient, 'gasLimitsForEstimate'>;

/**
 * The signing limits of `client` for an operation that counts the EntryPoint
 * deposit as zero (slice p29-H, AaQuoteRootLane.depositAsZero), exactly as
 * sendCalls signs it with the same RootLaneOption: the pre-prompt comparison
 * then works out what will really be signed.
 */
export function depositAsZeroSigningLimits(client: AaSigningLimits): AaSigningLimits {
  return {
    gasLimitsForEstimate: (op, estimate) => client.gasLimitsForEstimate(op, estimate, { depositAsZero: true }),
  };
}

/** One registered pre-prompt estimate and, when known, the client that signs. */
interface PrePromptEstimateEntry {
  check: () => Promise<PreCheckedGasEstimate | null>;
  signingClient: AaSigningLimits | null;
}

/**
 * Registers `check` as `quote`'s pre-prompt estimate (phase 28 item 1), run
 * by checkAaQuoteBeforeApproval after the fee-floor check. `check` must ask
 * the bundler for the operation the send will actually estimate (the same
 * spec, calls, fees and stub) and throw what the bundler throws
 * (ImpossibleGasEstimateError for an answer that stays impossible); it
 * returns the estimate when sendCalls may use it as a stand-in, or null when
 * not (a paymaster takes part). `signingClient` (phase 29 item 1 (a)) is the
 * client that will sign the operation: with it, the check also works out the
 * worst case that client would sign for the returned estimate and refuses,
 * before the device prompt, one above the displayed fee. Exported for
 * ./token-gas.ts and ./recovery.ts.
 */
export function registerPrePromptEstimate(
  quote: object,
  check: () => Promise<PreCheckedGasEstimate | null>,
  signingClient: AaSigningLimits | null = null,
): void {
  prePromptEstimates.set(quote, { check, signingClient });
}

/**
 * Gives `to` the pre-prompt estimate of `from` (phase 28 item 1): for a
 * wrapper that returns a copy of a prepareAaCalls quote
 * (./passkeys.ts preparePasskeyCalls), whose send estimates exactly the
 * stub operation `from`'s check estimates, through the same client (so the
 * signing client registered with `from` is carried too). The comparison
 * runs against `to`'s own displayed fee. A `from` without one gives
 * nothing.
 */
export function carryPrePromptEstimate(from: object, to: object): void {
  const entry = prePromptEstimates.get(from);
  if (entry) prePromptEstimates.set(to, entry);
}

/**
 * The estimate of each quote's LAST pre-prompt check that passed (pass
 * p27-emu2 finding 1, what was left of F-97): on Arbitrum Sepolia the
 * send-time estimate inside SmartAccountClient.sendCalls answered zeros on
 * all 8 attempts about 15 s after the pre-prompt estimate had passed, so
 * the person had approved on the device for nothing. sendAa hands it to
 * sendCalls as `preCheckedEstimate` (aaPreCheckedEstimateFor): the engine
 * still asks the bundler at send time, once, and uses this one only when
 * that answer is impossible and the operation is the very same stub
 * operation within 90 s (preCheckedEstimateMismatch). Nothing above the
 * displayed fee can be signed through it: signedFeeGuard still runs on the
 * final operation.
 */
const prePromptPassed = new WeakMap<object, PreCheckedGasEstimate>();

/**
 * The pre-checked estimate a send passes for `quote`, or undefined: only for
 * a quote whose pre-prompt check passed and kept one, and never for a
 * sponsored or USDC-fee quote (a paymaster changes the operation the
 * bundler estimates; the engine refuses those as well). Since phase 28 item
 * 1 a passkey quote may have one (its check estimates the passkey spec's own
 * stub operation, with no paymaster); sendPasskeyCalls and
 * submitGuardianRecovery pass it like sendAa. Exported for those and for
 * scripts/check-aa.mjs.
 */
export function aaPreCheckedEstimateFor(
  quote: object & { sponsored?: boolean; tokenGas?: unknown },
): PreCheckedGasEstimate | undefined {
  if (quote.sponsored || quote.tokenGas) return undefined;
  return prePromptPassed.get(quote);
}

/**
 * True when checkAaQuoteBeforeApproval will also run the bundler estimate
 * for `quote` (a quote prepareAaCalls made, and since phase 28 item 1 a
 * passkey, ERC-7677 USDC-fee or guardian-recovery quote), false when it
 * reads only the bundler's fee floor (Circle's USDC-fee quote). Phase 27
 * item 2's busy line uses it so that it says "the bundler's gas estimate"
 * only when one is really asked for.
 */
export function aaQuoteHasPrePromptEstimate(quote: object): boolean {
  return prePromptEstimates.has(quote);
}

/** Refusal for a quote that was already submitted once. */
export const AA_QUOTE_ALREADY_USED =
  'This operation was already submitted once with these fees. Nothing was signed; review it again so it is ' +
  'priced afresh.';

/**
 * Marks `quote` as submitted, refusing (before anything is signed) a quote
 * that was submitted before. Exported for the passkey path (./passkeys.ts),
 * the guardian recovery submit (./recovery.ts) and scripts/check-aa.mjs.
 */
export function claimQuoteForSubmission(quote: object): void {
  if (submittedQuotes.has(quote)) throw new AaFeeRoseError(AA_QUOTE_ALREADY_USED, 'used');
  submittedQuotes.add(quote);
}

/**
 * Refuses, like claimQuoteForSubmission but without claiming it, a quote that
 * was submitted before. Run ahead of the lane guard (assertAaLaneFree) so a
 * quote used once is refused with AA_QUOTE_ALREADY_USED rather than with the
 * earlier operation it created. Exported for the passkey path (./passkeys.ts).
 */
export function refuseUsedQuote(quote: object): void {
  if (submittedQuotes.has(quote)) throw new AaFeeRoseError(AA_QUOTE_ALREADY_USED, 'used');
}

// ---------------------------------------------------------------------------
// "An earlier operation is still waiting" (phase 29 item 2, slice p29-G)
// ---------------------------------------------------------------------------

/**
 * The lane each quote will be sent on, registered where the quote is made
 * (prepareAaCalls, ./token-gas.ts, ./recovery.ts prepareGuardianSubmission;
 * ./passkeys.ts carries it to the passkey quote), so
 * checkAaQuoteBeforeApproval runs the guard before the device
 * prompt without any screen passing the lane. Beside the quote, not in it,
 * like the pre-prompt estimates.
 */
const quoteLanes = new WeakMap<object, AaLaneContext>();

/** Registers the lane `quote` will be sent on (see quoteLanes). */
export function registerAaQuoteLane(quote: object, lane: AaLaneContext): void {
  quoteLanes.set(quote, lane);
}

/** Gives `to` the lane of `from` (a wrapper's copy of a quote; ./passkeys.ts). */
export function carryAaQuoteLane(from: object, to: object): void {
  const lane = quoteLanes.get(from);
  if (lane) quoteLanes.set(to, lane);
}

/** The lane registered for `quote`, if any (for the screens and the check scripts). */
export function aaQuoteLane(quote: object): AaLaneContext | undefined {
  return quoteLanes.get(quote);
}

/**
 * The Review step's early notice (slice p29-G): the guard's question asked
 * for a quote as soon as it is shown, so a user learns before Approve that
 * it will be refused. Never throws and never blocks the Review: any failure,
 * an unregistered quote, a free lane and an unchecked one all give null (the
 * Approve check still runs and decides).
 */
export async function aaQuoteLaneNotice(quote: object, nowMs: number = Date.now()): Promise<string | null> {
  const lane = quoteLanes.get(quote);
  if (!lane) return null;
  try {
    const verdict = await checkAaLaneFree(lane, nowMs);
    return verdict.kind === 'busy' ? t('aa.lane.reviewNotice') : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Parallel sends from the Send screen (phase 29 item 2, slice p29-H)
// ---------------------------------------------------------------------------

/**
 * prepareAaCalls option `revocation` (slice p31-3): set only by sessions.ts
 * prepareSessionRevoke. `after` is the userOpHash of an earlier operation of
 * this phone for the same permission that the revocation must not overtake
 * (its installation, or an earlier revocation of it), or null when there is
 * none. While that operation may still be included (./lanes.ts
 * revocationMustFollow), the revocation is placed on its lane. When the
 * operation's record is not in this phone's pending registry, or it stores no
 * nonce, or its key is not a root lane, its lane is not known here: the
 * revocation then keeps to lane 0, exactly as before this slice
 * (planAaQuoteLanes).
 */
export interface AaRevocationLanes {
  revocation: true;
  after: string | null;
}

/**
 * A token amount refused only because part of the token balance is set aside
 * for this account's waiting operations (slice p29-H). `available` is what
 * may still be sent; the token Max (maxAaErc20Send) quotes that instead.
 */
export class AaReservedShortfallError extends AaFundingError {
  readonly available: bigint;
  constructor(sender: string, message: string, available: bigint) {
    super(sender, message, t('aa.lanes.reservedTitle'));
    this.name = 'AaReservedShortfallError';
    this.available = available;
  }
}

/**
 * What a smart-account quote sets aside while its operation waits (stored on
 * the pending record, slice p29-H): the coin its calls send plus its
 * displayed worst-case fee (0 for the fee when a paymaster pays it), the
 * token it spends (tokenSpend) and, for a token-paid fee, the fee's worst
 * case in that token. Undefined when it sets nothing aside.
 */
export function aaQuoteReservation(
  quote: Pick<AaSendQuote, 'calls' | 'fee' | 'sponsored' | 'tokenGas'> & { tokenSpend?: AaTokenSpend },
): { native: bigint; tokens: { contract: string; amount: bigint }[] } | undefined {
  const value = quote.calls.reduce((sum, c) => sum + c.value, 0n);
  const native = value + (quote.sponsored || quote.tokenGas ? 0n : quote.fee);
  const tokens: { contract: string; amount: bigint }[] = [];
  if (quote.tokenSpend && quote.tokenSpend.amount > 0n) tokens.push({ contract: quote.tokenSpend.contract, amount: quote.tokenSpend.amount });
  if (quote.tokenGas && quote.tokenGas.maxTokenCharge > 0n) tokens.push({ contract: quote.tokenGas.token, amount: quote.tokenGas.maxTokenCharge });
  if (native === 0n && tokens.length === 0) return undefined;
  return { native, tokens };
}

/**
 * The Review line of a parallel send (slice p29-H): shown when the quote
 * goes out while an earlier operation of this phone from the same account
 * is still waiting on another lane. Null otherwise.
 */
export function aaQuoteAlongsideNotice(quote: Pick<AaSendQuote, 'rootLane'>): string | null {
  return quote.rootLane?.alongsideWaiting === true ? t('aa.lanes.alongside') : null;
}

/**
 * The amount set aside, as the funding refusals' note shows it (slice p29-J):
 * in the network's own coin, every digit (exactAmountText, the confirm's
 * Amount row), with the exact wei after it, because the funding sentence it
 * follows states the balance in wei. The coin's decimals and symbol are the
 * network entry's (config/defaults.ts networkDefaultFor, the source the Send
 * screen's nativeDecimals reads); a network without an entry keeps wei only.
 */
export function reservedNativeAmountText(reserved: bigint, chainId: bigint): string {
  const network = networkDefaultFor(eip155Caip2(chainId));
  if (!network || network.kind !== 'evm-jsonrpc') return `${reserved} wei`;
  return `${exactAmountText(reserved, network.decimals)} ${network.symbol} (${reserved} wei)`;
}

/**
 * A token amount of the reserved-balance refusal (slice p29-J): in the
 * token's own units (exactAmountText, every digit) when its decimals are
 * known where the refusal is made, else in base units as before.
 */
export function reservedTokenAmountText(amount: bigint, decimals: number | null, symbol: string): string {
  return decimals === null ? t('aa.lanes.baseUnits', { amount: `${amount}` }) : `${exactAmountText(amount, decimals)} ${symbol}`;
}

/** The sentence added to a funding refusal when part of the balance is set aside (slice p29-H; amounts since slice p29-J). */
function reservedBalanceNote(reserved: bigint, chainId: bigint): string {
  return reserved > 0n ? `\n\n${t('aa.lanes.reservedNote', { amount: reservedNativeAmountText(reserved, chainId) })}` : '';
}

/**
 * The purely network checks of sendAa's fee rules, run by the screens
 * BEFORE the device check (the 2026-10-04 emulator run: two sends were
 * refused with "The network fee rose" only after the user had passed the
 * biometric prompt). Refuses, with an AaFeeRoseError and nothing signed or
 * claimed, a quote that was already submitted once ('used', a local check)
 * and quoted fees below the bundler's current floor ('floor',
 * assertQuoteFeesMeetBundlerFloor). The quote stays usable when this
 * passes; sendAa (and the passkey and guardian submits) still run the same
 * floor check again at send time as the last line of defence, and the
 * gas-estimate check on the signed operation (signedFeeGuard) runs there
 * too, because the client re-estimates the operation while it signs.
 *
 * Then, for a quote prepareAaCalls made (and, since phase 28 item 1, a
 * quote registered by registerPrePromptEstimate or carryPrePromptEstimate),
 * ONE checked bundler estimate of the same operation (pass p26-emu2 finding 1: on Arbitrum Sepolia ZeroDev
 * answered impossible zero limits in bursts, and two sends were refused at
 * send time only after the device prompt): an impossible answer is asked
 * for again under the bundle's retry policy and, if it stays impossible,
 * throws the engine's ImpossibleGasEstimateError here, before the prompt —
 * describeAaError shows AA_IMPOSSIBLE_ESTIMATE_TITLE ("…The operation was
 * not signed or sent."). Any other bundler refusal of the estimate is also
 * thrown here, before the prompt, instead of after it. The estimate at send
 * time stays: this check cannot promise the next answer. Since pass
 * p27-emu2 finding 1 an estimate that passed here is kept
 * (prePromptPassed) and, for the very same operation within 90 s, stands in
 * for a send-time answer that is impossible (sendAa → sendCalls'
 * preCheckedEstimate), so a zero burst that starts after this check no
 * longer wastes the device prompt.
 *
 * Phase 29 item 1 (a): when the quote was registered with the client that
 * will sign it (prepareAaCalls, and through it the passkey quote; the
 * guardian recovery submission), the fresh estimate is also turned into the
 * limits that client would sign (the engine's gasLimitsForEstimate, the
 * very code sendCalls runs) and, for a self-paid quote, a worst case above
 * the displayed fee is refused HERE, before the prompt, with an
 * AaFeeRoseError of reason 'gas' and nothing signed. Before this, a larger
 * estimate passed here and was refused only by signedFeeGuard after the
 * prompt. The send-time estimate can still move after this check; a
 * growth beyond the displayed fee's margin between here and the send is
 * still refused by signedFeeGuard, after the prompt.
 *
 * Phase 29 item 2 (slice p29-G): right after the 'used' check, for a quote
 * whose lane was registered when it was made (registerAaQuoteLane:
 * prepareAaCalls, and through it every sendAa quote, the passkey quote and
 * the off-line signer's request at Show; ./token-gas.ts's USDC-fee quotes;
 * the guardian recovery submission, ./recovery.ts prepareGuardianSubmission),
 * the "an earlier operation is still waiting" guard (assertAaLaneFree): an
 * AaLaneBusyError, nothing signed, while an operation of this phone still
 * occupies that lane or one younger than the waiting age could not be
 * checked. Without it a second operation would get the same nonce as the
 * waiting one (the engine reads the nonce at 'latest').
 *
 * `quote` needs the quoted fees and the displayed fee (with `sponsored` and
 * `tokenGas` when present); `bundler` is the transport the quote was priced
 * against (AaClientBundle.bundler, or the guardian submit's).
 */
export async function checkAaQuoteBeforeApproval(
  bundler: JsonRpcTransport,
  quote: {
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
    fee: bigint;
    sponsored?: boolean;
    tokenGas?: unknown;
    resendPin?: AaQuoteResendPin;
    rootLane?: AaQuoteRootLane;
  },
): Promise<void> {
  if (submittedQuotes.has(quote)) throw new AaFeeRoseError(AA_QUOTE_ALREADY_USED, 'used');
  const lane = quoteLanes.get(quote);
  if (lane) await assertAaLaneFree(lane);
  await assertQuoteFeesMeetBundlerFloor(bundler, {
    maxFeePerGas: quote.maxFeePerGas,
    maxPriorityFeePerGas: quote.maxPriorityFeePerGas,
  });
  // Slice p33-15b: a "Send again" quote is refused before the device prompt
  // once it is no longer for the pin's own place: its registered lane is
  // another key, or (for a quote without a root lane, whose own pre-prompt
  // estimate does not compare the pinned nonce) the lane's nonce moved. A
  // failed read refuses too, with the read's error. It runs before the
  // pre-prompt estimate, so a refused re-send asks the bundler for no
  // estimate.
  const pinLane = quoteLanes.get(quote);
  if (pinLane && quote.resendPin) {
    const pin = quote.resendPin;
    await assertResendPinBeforeSigning(
      { resendPin: pin, ...(quote.rootLane ? { rootLane: quote.rootLane } : {}) },
      pinLane.key,
      async () => (pin.nonceKey << 64n) | (await readLaneSequence(pinLane.node, pinLane.sender, pin.nonceKey)),
    );
  }
  const entry = prePromptEstimates.get(quote);
  if (entry) {
    // A pre-checked estimate is kept only from a check that passed (pass
    // p27-emu2 finding 1); a later check that fails leaves none behind.
    prePromptPassed.delete(quote);
    const passed = await entry.check();
    // Phase 29 item 1 (a): the worst case the signing client WOULD sign for
    // this fresh estimate (its padding and its deposit top-up headroom with
    // the deposit read now, the engine's gasLimitsForEstimate) must not be
    // above the displayed fee; otherwise the send would be refused by
    // signedFeeGuard after the prompt, so it is refused here, before it,
    // with the same reason and words. Self-paid only: a sponsored or
    // USDC-fee operation is outside this check, as it is outside
    // signedFeeGuard (and its check returns no estimate anyway).
    if (passed && entry.signingClient && !quote.sponsored && !quote.tokenGas) {
      const wouldSign = await entry.signingClient.gasLimitsForEstimate(passed.op, passed.estimate);
      if (!wouldSign.paymaster) {
        const worstCase = requiredPrefund(wouldSign);
        if (worstCase > quote.fee) throw new AaFeeRoseError(aaGasGrewMessage(worstCase, quote.fee), 'gas');
      }
    }
    if (passed) prePromptPassed.set(quote, passed);
  }
}

/** The event's `reserve` field for `quote` (aaQuoteReservation), or nothing. */
function aaReserveField(quote: AaSendQuote): { reserve?: NonNullable<AaOperationSentEvent['reserve']> } {
  const reserve = aaQuoteReservation(quote);
  return reserve ? { reserve } : {};
}

/**
 * Signs and submits the quoted calls as one UserOperation through
 * SmartAccountClient.sendCalls (stub → estimate → sign → send; the client
 * re-runs its own estimation so the submitted gas limits are fresh).
 * Refuses before signing when the signer's smart account is not the quoted
 * sender (e.g. the configuration changed after the quote). Returns the
 * bundler-issued userOpHash — inclusion is asynchronous; poll with
 * waitForAaReceipt — and, since pass p28-emu2, which estimate the signed
 * gas limits came from (AaGasEstimateSource; also remembered for
 * aaGasStandInUsed and put on the operation-sent event; undefined for an
 * operation the bundler's lookup found after an error answer, see
 * submitWithPendingRecord).
 *
 * Fees (the 2026-10-04 refusal after the biometric prompt): the operation
 * is signed with exactly the quoted fees, never raised. Before signing,
 * the bundler's floor is read again (assertQuoteFeesMeetBundlerFloor) and,
 * once the client has re-estimated the gas, the worst case is checked
 * against the displayed fee (signedFeeGuard); either refusal is an
 * AaFeeRoseError and nothing is signed. The quote's fees already carry
 * AA_FEE_FLOOR_HEADROOM_PERCENT over the floor, and its displayed fee the
 * gas-estimate margin (AA_GAS_ESTIMATE_MARGIN_PERCENT), so a modest drift
 * of either passes.
 * A quote can be submitted once (claimQuoteForSubmission).
 *
 * `meta` says where the operation comes from (AaOperationKind; 'other' when
 * omitted). Once the bundler accepted the operation, both notifyAaSent and
 * notifyAaOperationSent fire exactly once; a refused operation fires
 * neither. Since phase 23 item 8 the operation is also recorded BEFORE it
 * is handed to the bundler (submitWithPendingRecord): a bundler that does
 * not answer within the engine's BROADCAST_TIMEOUT_MS leaves it listed and
 * throws BroadcastOutcomeUnknownError (neither notification fires: the
 * outcome is unknown).
 */
export async function sendAa(
  bundle: AaClientBundle,
  owner: DerivedAccount,
  quote: AaSendQuote,
  meta: AaSendMeta = { kind: 'other' },
): Promise<{ userOpHash: string; gasEstimateSource: AaGasEstimateSource | undefined }> {
  if (quote.passkey) {
    throw new Error('This operation was prepared for the passkey signer. Nothing was signed; review it again.');
  }
  // Multi-signature accounts (phase 17 item 1): only where the readiness
  // switchboard allows them (test networks), and only for a quote made for
  // the same multisig bundle type.
  if (bundle.accountType === 'kernel-multisig' || quote.accountType === 'kernel-multisig') {
    assertFeatureAllowed('multisig', eip155Caip2(bundle.chainId));
    if (bundle.accountType !== quote.accountType || !bundle.multisig) {
      throw new Error('This operation was prepared for another account type. Nothing was signed.');
    }
  }
  // USDC fee (phase 13 item 2): only for the account type it is offered for,
  // and only where the readiness switchboard allows it (test networks).
  if (quote.tokenGas) {
    assertFeatureAllowed('token-gas', eip155Caip2(bundle.chainId));
    if (
      bundle.accountType !== 'kernel-v3.3' ||
      bundle.eip7702 ||
      bundle.sponsored ||
      !bundle.spec.signErc1271 ||
      quote.eip7702
    ) {
      throw new Error(TOKEN_GAS_ACCOUNT_REFUSAL);
    }
  }
  // Mainnet readiness: an operation that would sign an EIP-7702
  // authorization is refused where the upgrade is not allowed.
  if (quote.eip7702?.upgrade) assertFeatureAllowed('eip7702-upgrade', eip155Caip2(bundle.chainId));
  const sender = await bundle.client.getAddress(owner);
  if (sender.toLowerCase() !== quote.sender.toLowerCase()) {
    throw new Error(
      `This signer's smart account is ${sender}, but the operation was prepared for ` +
        `${quote.sender}. Nothing was signed; review the send again.`,
    );
  }
  if (bundle.eip7702 && !quote.eip7702) {
    throw new Error('This operation was prepared for another account type. Nothing was signed.');
  }
  // A quote submitted before is refused as such first (the lane guard below
  // would otherwise answer for it with the earlier operation it created).
  refuseUsedQuote(quote);
  // Slice p29-G: the last line of the "an earlier operation is still
  // waiting" guard, before anything is signed, for EVERY owner operation
  // (the screens already ran it before the device prompt through
  // checkAaQuoteBeforeApproval; this one also covers a quote whose lane was
  // not registered). The quote stays usable when it refuses.
  // Slice p29-H: on the quote's own root lane when it has one, so a send that
  // took the lane after this quote was reviewed makes the guard refuse it
  // (the user reviews again; the lane is never switched silently).
  // Its answer is the lane decision submitWithPendingRecord requires.
  const laneDecision = await assertAaLaneFree(aaLaneOf(bundle, owner, sender, quote.rootLane?.key));
  const lane = quote.rootLane;
  if (lane !== undefined && (quote.tokenGas || quote.sponsored || quote.passkey || bundle.spec.getNonceKey)) {
    // Never reached through prepareAaCalls (such a quote is not eligible);
    // refused for a quote assembled any other way.
    throw new Error(t('aa.lanes.wrongWay'));
  }
  // Slice p33-15b: a "Send again" quote, whatever route made it, goes out only
  // on the pin's own key, and (without a root lane) only while that key's
  // nonce is still the pin's; read before anything is signed (a USDC-fee
  // permit or an EIP-7702 authorization would be signed before the operation
  // itself). The signing guard below checks the operation itself.
  // (Read only for a quote without a root lane: the spec's own key's nonce.)
  await assertResendPinBeforeSigning(quote, aaLaneOf(bundle, owner, sender, quote.rootLane?.key).key, () =>
    bundle.client.getNonce(owner),
  );
  // From here on the quote goes to the network: it is used up whatever
  // happens (the local refusals above leave it usable).
  claimQuoteForSubmission(quote);
  const fees = { maxFeePerGas: quote.maxFeePerGas, maxPriorityFeePerGas: quote.maxPriorityFeePerGas };
  await assertQuoteFeesMeetBundlerFloor(bundle.bundler, fees);
  // D6: the authorization tuple may be signed only for a quote whose
  // confirm screen announced the upgrade; the wrapped spec refuses it
  // otherwise. The gate is closed again whatever happens.
  if (bundle.eip7702) bundle.eip7702.gate.allowAuthorization = quote.eip7702?.upgrade === true;
  try {
    const client = quote.tokenGas
      ? quote.tokenGas.source === 'erc7677'
        ? erc7677TokenGasClient(bundle, sender, quote)
        : tokenGasClient(bundle, owner, sender, quote.tokenGas)
      : bundle.client;
    // The signed worst case must not exceed the displayed fee (exact). Slice
    // p29-H: for a quote on a root lane, the signed operation's nonce is
    // also checked against the quote's lane (rootLaneSignGuard).
    const feeGuard = signedFeeGuard(fees, quote.sponsored ? 0n : quote.fee);
    // Listed in the pending registry before it is handed to the bundler
    // (phase 23 item 8): an answer that never comes leaves it listed.
    const submitted = await submitWithPendingRecord(
      {
        chain: eip155Caip2(bundle.chainId),
        sender,
        owner: owner.address,
        bundler: bundle.bundler,
        kind: meta.kind,
        resend: meta.resend ?? null,
        ...aaReserveField(quote),
      },
      laneDecision,
      (beforeSend) =>
        client.sendCalls(owner, quote.calls, fees, {
          beforeSign: resendPinSignGuard(quote.resendPin, lane ? rootLaneSignGuard(lane, feeGuard) : feeGuard),
          beforeSend,
          // Slice p29-H: the quote's root lane, and the deposit counted as
          // zero exactly as the quote counted it.
          ...(lane ? { rootLane: { nonceKey: lane.key, depositAsZero: lane.depositAsZero } } : {}),
          // Pass p27-emu2 finding 1: the estimate the pre-prompt check
          // passed stands in only for an impossible send-time answer.
          ...(aaPreCheckedEstimateFor(quote) ? { preCheckedEstimate: aaPreCheckedEstimateFor(quote) } : {}),
        }),
      // Counted before the broadcast as aaSentRecorder counts it on acceptance.
      { chain: eip155Caip2(bundle.chainId), owner: owner.address, ...aaQuoteSpendInput(quote) },
    ).catch((error: unknown) => {
      // Slice p33-13b: a fee-floor refusal that states the bundler's minimum
      // is remembered for the next quote of the same kind; the error itself
      // goes on unchanged.
      learnStatedFeeMinimum(bundle, quote, error);
      throw error;
    });
    // An operation found by the lookup after an error answer has no engine
    // result: it goes on under the device's userOpHash, and which estimate its
    // gas limits came from is not known, so no stand-in note is claimed for it.
    const userOpHash = submitted.accepted === 'answer' ? submitted.result.userOpHash : submitted.userOpHash;
    const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : undefined;
    // The deploying operation changes "not deployed yet": re-read next time.
    forgetSmartAccountAddress(sender);
    notifyAaSent({ bundle, owner: { address: owner.address, path: owner.path }, quote, userOpHash });
    notifyAaOperationSent({
      chain: eip155Caip2(bundle.chainId),
      userOpHash,
      sender,
      owner: owner.address,
      bundler: bundle.bundler,
      sentAt: Date.now(),
      kind: meta.kind,
      resend: meta.resend ?? null,
      // Slice p29-H: what the operation sets aside while it waits.
      ...aaReserveField(quote),
      // Pass p28-emu2: kept with the pending record when the stand-in was used.
      ...aaGasEstimateField(gasEstimateSource),
    });
    return { userOpHash, gasEstimateSource };
  } finally {
    if (bundle.eip7702) {
      bundle.eip7702.gate.allowAuthorization = false;
      if (quote.eip7702?.upgrade) invalidateAccountDelegation(sender);
    }
  }
}

/**
 * Slice p33-13b: where a minimum fee stated by `bundle`'s bundler applies,
 * for an operation that carries `paymaster` (null for a self-paid one): the
 * bundle's chain, its bundler key and that paymaster. Null for a bundle
 * without a bundler key (one not built by createAaClient), which then
 * neither learns nor uses a stated minimum. sendAa learns and token-gas.ts
 * reads under this same scope.
 */
export function statedFeeMinimumScope(bundle: AaClientBundle, paymaster: string | null): StatedFeeMinimumScope | null {
  if (bundle.bundlerKey === undefined) return null;
  return { chainId: bundle.chainId, bundlerKey: bundle.bundlerKey, paymaster };
}

/**
 * Slice p33-13b (pass p33-1a): after a refused submission of an ERC-7677
 * USDC-fee operation, remembers the minimum fee the bundler's fee-floor
 * refusal states (isBundlerFeeFloorRefusal; ./stated-fee-minimum.ts
 * rememberStatedFeeMinimum, which takes a figure only above the operation's
 * own fee and under its cap) for the next USDC-fee quote through the same
 * bundler address and paymaster on this chain. Those quotes are always shown
 * on the Review and approved before anything is signed. Every other kind of
 * operation learns nothing here: on the self-paid route the advertised floor
 * was honoured, and the other routes are outside this slice.
 */
function learnStatedFeeMinimum(bundle: AaClientBundle, quote: AaSendQuote, error: unknown): void {
  if (quote.tokenGas?.source !== 'erc7677') return;
  const scope = statedFeeMinimumScope(bundle, quote.tokenGas.paymaster);
  if (scope === null) return;
  const message = error instanceof Error ? error.message : String(error);
  if (!isBundlerFeeFloorRefusal(message)) return;
  rememberStatedFeeMinimum(scope, message, { maxFeePerGas: quote.maxFeePerGas, maxPriorityFeePerGas: quote.maxPriorityFeePerGas });
}

/**
 * Smart-account message signature for a dApp (phase 7 item 3): the
 * account's ERC-1271 envelope over `hash` (for personal_sign the EIP-191
 * message hash, for eth_signTypedData_v4 the EIP-712 digest), wrapped per
 * ERC-6492 while the account is not deployed — via the engine's
 * signHashForSmartAccount. Refuses for implementations without ERC-1271
 * (SimpleAccount) and when the owner's smart account is not
 * `expectedAccount` (the session's bound address). For Kernel the owner key
 * signs Kernel's own "Kernel(bytes32 hash)" EIP-712 wrapper, which shows a
 * hardware or third-party signer only a hash — the app shows the original
 * request before calling this.
 */
export async function signHashAsSmartAccount(
  bundle: AaClientBundle,
  owner: DerivedAccount,
  hash: Uint8Array,
  expectedAccount: string,
): Promise<SmartAccountSignature> {
  // A multi-signature account never signs messages (docs/MULTISIG.md
  // section 4): the deployed validator would accept fewer co-signers for a
  // message than for an operation. Refused first, before any request.
  if (bundle.accountType === 'kernel-multisig' || bundle.multisig) throw new Error(MULTISIG_ERC1271_REFUSAL);
  if (!bundle.spec.signErc1271) {
    throw new Error(
      `${aaAccountTypeLabel(bundle.accountType)} has no ERC-1271 support, so it cannot sign ` +
        'messages for dApps.',
    );
  }
  const account = await bundle.client.getAddress(owner);
  if (account.toLowerCase() !== expectedAccount.toLowerCase()) {
    throw new Error(
      `This signer's smart account is ${account}, but the connection is bound to ` +
        `${expectedAccount}. Nothing was signed.`,
    );
  }
  return signHashForSmartAccount(bundle.spec, owner, hash, {
    chainId: bundle.chainId,
    node: bundle.node,
  });
}

/**
 * Footnote for balance-change previews of smart-account operations with
 * more than one call. The engine's asset-diff simulation (eth_simulateV1)
 * runs the calls one after another in one simulated block, each seeing the
 * previous call's state; it does not model the account's all-or-nothing
 * execution (packages/chains-evm/src/asset-diff.ts and AGENTS.md phase 6
 * item 1 document this).
 */
export const PREVIEW_AA_BATCH_NOTE =
  'Simulated as direct calls from your smart account, one after another in a single ' +
  'simulated block (eth_simulateV1). The smart account executes them as one atomic ' +
  'operation: if any call fails, none of them take effect. The gas the smart account ' +
  'pays through the EntryPoint is shown separately above and is not part of this list.';

/**
 * Footnotes for a smart-account operation whose network fee is paid in a
 * token through Circle's paymaster (quote.tokenGas, ./token-gas.ts). The
 * simulated calls do not include that charge (the paymaster takes it in
 * the same UserOperation), and no ETH pays for gas, so the plain notes'
 * "gas the smart account pays through the EntryPoint" would be wrong.
 */
export function previewTokenGasNote(symbol: string, paymasterName = 'Circle’s paymaster'): string {
  return (
    'Simulated as a direct call from your smart account. The network fee is paid in ' +
    `${symbol} through ${paymasterName} and is shown above; it is not part of this list.`
  );
}

export function previewTokenGasBatchNote(symbol: string, paymasterName = 'Circle’s paymaster'): string {
  return (
    'Simulated as direct calls from your smart account, one after another in a single ' +
    'simulated block (eth_simulateV1). The smart account executes them as one atomic ' +
    'operation: if any call fails, none of them take effect. The network fee is paid in ' +
    `${symbol} through ${paymasterName} and is shown above; it is not part of this list.`
  );
}

/**
 * The footnote for an ERC-7677 USDC-fee operation: its first call is the
 * approval for the paymaster (it appears in the list as an approval), and
 * the fee itself is taken after the calls run, so it is not in the list.
 */
export function previewErc7677TokenGasNote(symbol: string, vendor: string): string {
  return (
    'Simulated as direct calls from your smart account, one after another in a single ' +
    'simulated block (eth_simulateV1). The smart account executes them as one atomic ' +
    `operation: if any call fails, none of them take effect. The first call approves ${vendor}’s ` +
    `paymaster for the most the network fee can cost; the fee itself is taken in ${symbol} after ` +
    'the calls run, is shown above, and is not part of this list.'
  );
}

/**
 * The balance-change preview's footnote for a smart-account quote: the
 * token-fee wording when the quote pays its fee in a token, else the plain
 * single-call or batch note.
 */
export function aaPreviewNote(quote: Pick<AaSendQuote, 'calls' | 'tokenGas'>): string {
  const batch = quote.calls.length > 1;
  if (quote.tokenGas?.source === 'erc7677') {
    return previewErc7677TokenGasNote(quote.tokenGas.symbol, quote.tokenGas.erc7677?.vendor ?? 'the token');
  }
  if (quote.tokenGas) {
    return batch ? previewTokenGasBatchNote(quote.tokenGas.symbol) : previewTokenGasNote(quote.tokenGas.symbol);
  }
  return batch ? PREVIEW_AA_BATCH_NOTE : PREVIEW_AA_NOTE;
}

/**
 * The bundlers' own refusals of an operation because another operation of
 * the same account is still in their hands (slice p29-G): the last line of
 * defence behind the guard (assertAaLaneFree), which knows only this phone's
 * records, so another device or a restored wallet can still collide. Each
 * entry: a test on the bundler's text, a title id and a sentence id.
 *
 * The texts, and where each one is from:
 *  - "AA25 invalid account nonce: Another UserOperation with same sender and
 *    nonce is already being processed": OBSERVED LIVE, verbatim, from
 *    ZeroDev's bundler on Ethereum Sepolia on 2026-12-18 (JSON-RPC code
 *    -32602; docs/phases/phase-29.md, slice p29-E, run q3). In Alto's source
 *    (pimlicolabs/alto at 214b76b7, src/store/createMempoolStore.ts lines
 *    223–227) it is the refusal while the earlier operation is already in a
 *    bundle transaction.
 *  - Every other text below is quoted from bundler SOURCES read on
 *    2026-12-18 and was NOT observed live, so each is matched by a tolerant
 *    pattern (case-insensitive, on its distinctive words only):
 *    Alto 214b76b7 src/mempool/mempool.ts lines 402–421 (an earlier
 *    operation still in the mempool, refused because the new one's fees are
 *    not both at least 110 % of it; the message gets ", bump the gas price by
 *    minimum 10%" appended): "AA25 invalid account nonce: User operation
 *    already present in mempool", "AA10 sender already constructed: A
 *    conflicting userOperation with initCode for this sender is already in
 *    the mempool", "AA10 sender already constructed: Sender already has an
 *    inflight EIP-7702 authorization"; src/store/createMempoolStore.ts lines
 *    216–235 and 263–274: "AA10 invalid account deployment: Another
 *    deployment operation for this sender is already being processed", the
 *    same EIP-7702 text, "AA25 invalid account nonce: Maximum number of
 *    parallel user operations for that is allowed for this sender reached"
 *    and "… Maximum number of queued user operations reached for this sender
 *    and nonce key". Rundler (alchemyplatform/rundler at bede475b): the pool
 *    errors of crates/types/src/pool/error.rs lines 55–59 read "Replacement
 *    operation underpriced. …" and "Max operations ({0}) reached for entity
 *    {1}", but the RPC layer the wallet talks to (crates/rpc/src/eth/
 *    error.rs lines 105–128 and 300–304) sends them as "replacement
 *    underpriced" and "Max operations ({0}) reached for {1} due to being
 *    unstaked"; both forms are matched.
 * The texts arrive only from eth_sendUserOperation, after the operation was
 * signed, so no sentence says that nothing was signed: each says that
 * nothing was sent, which a refusal means.
 */
const BUNDLER_LANE_REFUSALS: readonly {
  test: RegExp;
  title: 'aa.refused.earlierTitle' | 'aa.refused.tooManyTitle';
  sentence:
    | 'aa.refused.sameNonceProcessing'
    | 'aa.refused.sameNonceWaiting'
    | 'aa.refused.deployWaiting'
    | 'aa.refused.upgradeWaiting'
    | 'aa.refused.tooMany';
}[] = [
  {
    test: /another useroperation with (the )?same sender and nonce is already being processed/i,
    title: 'aa.refused.earlierTitle',
    sentence: 'aa.refused.sameNonceProcessing',
  },
  {
    test: /user ?operation already present in (the )?mempool|replacement (operation )?underpriced/i,
    title: 'aa.refused.earlierTitle',
    sentence: 'aa.refused.sameNonceWaiting',
  },
  {
    test: /conflicting useroperation with initcode for this sender|another deployment operation for this sender/i,
    title: 'aa.refused.earlierTitle',
    sentence: 'aa.refused.deployWaiting',
  },
  {
    test: /already has an inflight eip-?7702 authori[sz]ation/i,
    title: 'aa.refused.earlierTitle',
    sentence: 'aa.refused.upgradeWaiting',
  },
  {
    test: /max operations \(\d+\) reached for|maximum number of (parallel|queued) user ?operations/i,
    title: 'aa.refused.tooManyTitle',
    sentence: 'aa.refused.tooMany',
  },
];

/**
 * The plain title and sentence for a bundler's refusal because another
 * operation of the same account is in its hands (BUNDLER_LANE_REFUSALS), or
 * null. The bundler's text stays as the technical line.
 */
export function describeBundlerLaneRefusal(message: string): { title: string; detail: string } | null {
  const hit = BUNDLER_LANE_REFUSALS.find((r) => r.test.test(message));
  if (!hit) return null;
  return { title: t(hit.title), detail: `${t(hit.sentence)}\n\nThe bundler's message: ${message}` };
}

/**
 * Plain-language error for the AA path, keeping the bundler's message
 * verbatim as the detail. A smart account that cannot pay (the wallet's
 * own check, or a bundler AA21 "didn't pay prefund") gets the funding title
 * and a message naming the address to fund. A rejected Kernel deployment
 * gets a title that says so and the known-limitation note (no
 * self-bundling fallback) — the Alchemy note only when `bundlerUrl` is an
 * Alchemy endpoint (omitted: the note is kept, as before).
 */
export function describeAaError(
  error: unknown,
  context: {
    accountType: AaAccountType;
    deployed: boolean | null;
    /** The smart account (quote sender), used to name it in an AA21 message. */
    sender?: string | null;
    /** The configured bundler URL; only its masked host is inspected. */
    bundlerUrl?: string | null;
  },
): { title: string; detail: string } | null {
  // A bundler with no answer in time (phase 23 item 8): the outcome is
  // unknown, never worded as "not sent".
  const outcome = describeBroadcastOutcome(error);
  if (outcome) return { title: outcome.title, detail: outcome.detail };
  // A bundler or node that answered HTTP 401 or 403 refused this app's access
  // (pass p24-recheck finding 2: ZeroDev's allowlist): its own title and
  // sentence, never the send path's "Could not reach the network endpoint.
  // Check your connection.", with the endpoint's text as the technical line.
  const accessRefused = describeEndpointAccessRefusal(error);
  if (accessRefused) {
    return { title: accessRefused.title, detail: `${accessRefused.detail}\n\nTechnical detail: ${accessRefused.technical}` };
  }
  const detail = error instanceof Error ? error.message : String(error);
  if (error instanceof AaFundingError) return { title: error.title, detail };
  if (error instanceof AaFeeRoseError) return { title: aaFeeRoseTitle(error), detail };
  // Slice p29-G: the guard's own refusal (an earlier operation of this phone
  // still waits on the lane), then the bundlers' refusals for the same cause.
  // Before the funding and deployment mappings below: an AA10 refusal of a
  // second deploying operation is not a refused deployment.
  if (isAaLaneBusyError(error)) return { title: error.title, detail };
  // Slice p29-H: the parallel-send refusals (all before anything is signed).
  if (isAaLaneRefusalError(error)) return { title: error.title, detail };
  const laneRefusal = describeBundlerLaneRefusal(detail);
  if (laneRefusal) return laneRefusal;
  if (isImpossibleGasEstimateError(error)) {
    return { title: AA_IMPOSSIBLE_ESTIMATE_TITLE, detail: `${AA_IMPOSSIBLE_ESTIMATE_SENTENCE}\n\nTechnical detail: ${detail}` };
  }
  if (isBundlerFeeFloorRefusal(detail)) {
    return {
      title: AA_FEE_ROSE_TITLE,
      detail:
        'The bundler refused the operation because its minimum fee rose after you reviewed it, so ' +
        'nothing was sent. Review it again: the new quote shows the higher fee.' +
        `\n\nThe bundler's message: ${detail}`,
    };
  }
  if (isPrefundError(detail) && context.accountType === 'kernel-multisig') {
    const sender = context.sender ?? null;
    return {
      title: AA_MULTISIG_FUNDING_TITLE,
      detail: sender
        ? `The multisig ${sender} cannot pay for this operation's network fee: ${MULTISIG_PAYS_FEE}, and ` +
          `they are too small. Fund the multisig address ${sender}, then try again.\n\nThe bundler's message: ${detail}`
        : `The multisig cannot pay for this operation's network fee: ${MULTISIG_PAYS_FEE}, and they are ` +
          `too small. Fund the multisig address shown on the Multisig screen, then try again.\n\nThe bundler's message: ${detail}`,
    };
  }
  if (isPrefundError(detail)) {
    const sender = context.sender ?? null;
    return {
      title: AA_FUNDING_TITLE,
      detail: sender
        ? `The smart account ${sender} cannot pay for this operation's gas (its balance and ` +
          `EntryPoint deposit are too small). Fund the smart account address ${sender} (not the ` +
          `owner address), then try again.\n\nThe bundler's message: ${detail}`
        : 'The smart account cannot pay for this operation\'s gas (its balance and EntryPoint ' +
          'deposit are too small). Fund the smart account address shown on the Send screen (not ' +
          `the owner address), then try again.\n\nThe bundler's message: ${detail}`,
    };
  }
  if (context.accountType === 'kernel-7702' && context.deployed === false && /^RPC error /.test(detail)) {
    return {
      title: 'The bundler refused the operation that upgrades your account.',
      detail:
        `${detail}\n\nThe bundler's message is shown exactly as returned. Not every bundler ` +
        'accepts EIP-7702 authorizations (ZeroDev’s did on Sepolia, 2026-10-01). You can upgrade ' +
        'with a transaction instead (Upgrade this account → Upgrade now), then send again.',
    };
  }
  if (
    context.accountType === 'kernel-v3.3' &&
    context.deployed !== true &&
    /-32502|banned opcode|CREATE2|must be staked|unstaked|AA1[0-9]/i.test(detail)
  ) {
    return {
      title: 'The bundler refused to deploy your Kernel smart account.',
      detail:
        context.bundlerUrl === undefined || isAlchemyBundlerUrl(context.bundlerUrl)
          ? `${detail}\n\n${KERNEL_BUNDLER_NOTE}`
          : `${detail}\n\nThe configured bundler refused the operation that deploys the account; ` +
            'its error is shown exactly as it was returned. A bundler that accepts Kernel ' +
            'deployments is needed for the first operation.',
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Receipt inspection (bundler-dependent shape; never fabricate)
// ---------------------------------------------------------------------------

export interface AaReceiptSummary {
  /** UserOperation success flag when the bundler reported one, else null. */
  success: boolean | null;
  /** The including transaction's hash when one was found, else null. */
  txHash: string | null;
}

const TX_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

/**
 * Extracts what the UI needs from an eth_getUserOperationReceipt result.
 * The ERC-4337 spec shape nests a full transaction receipt under `receipt`
 * (whose `transactionHash` is the including transaction), with a `success`
 * flag at the top level — but the exact shape is bundler-dependent, so
 * every field is inspected defensively and anything unrecognized yields
 * null rather than a guessed value.
 */
export function summarizeAaReceipt(receipt: unknown): AaReceiptSummary {
  if (typeof receipt !== 'object' || receipt === null) {
    return { success: null, txHash: null };
  }
  const r = receipt as Record<string, unknown>;

  let success: boolean | null = null;
  if (typeof r.success === 'boolean') success = r.success;
  else if (r.success === '0x1') success = true;
  else if (r.success === '0x0') success = false;

  let txHash: string | null = null;
  const inner = r.receipt;
  if (typeof inner === 'object' && inner !== null) {
    const h = (inner as Record<string, unknown>).transactionHash;
    if (typeof h === 'string' && TX_HASH_PATTERN.test(h)) txHash = h;
  }
  if (txHash === null && typeof r.transactionHash === 'string' && TX_HASH_PATTERN.test(r.transactionHash)) {
    // Some bundlers flatten the transaction hash to the top level.
    txHash = r.transactionHash;
  }

  return { success, txHash };
}

/**
 * Polls the bundler for the UserOperation receipt (SmartAccountClient's
 * own waitForReceipt loop, which returns only a non-null receipt) and
 * summarizes it. Throws on timeout — the operation may still land later;
 * the userOpHash remains the lookup key, and its pending record stays.
 * Once the receipt is read, the operation's "Pending on this phone" record
 * is settled (settleAaOperationIncluded; pass p28-emu5 finding 6), whether
 * the operation succeeded or reverted, as Activity's own check does.
 */
export async function waitForAaReceipt(
  bundle: AaClientBundle,
  userOpHash: string,
  options: { timeoutMs?: number; pollMs?: number } = {},
): Promise<{ raw: unknown; summary: AaReceiptSummary }> {
  const raw = await bundle.client.waitForReceipt(userOpHash, options);
  await settleAaOperationIncluded(eip155Caip2(bundle.chainId), userOpHash);
  return { raw, summary: summarizeAaReceipt(raw) };
}

/**
 * One eth_getUserOperationReceipt lookup (null while not included) against
 * a bundler URL — the ERC-5792 wallet_getCallsStatus path, which must not
 * block on polling.
 */
export async function fetchUserOpReceipt(
  bundlerUrl: string,
  userOpHash: string,
  transportFor: TransportFactory = httpTransport,
): Promise<unknown> {
  return new BundlerClient(transportFor(bundlerUrl), ENTRYPOINT_V07).getUserOperationReceipt(userOpHash);
}
