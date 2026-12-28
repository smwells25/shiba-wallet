import { AsyncStorage, readStoreItem, removeStoreItem, writeStoreItem, STORE_KEYS } from './store-keys.ts';
import type { RemovableKeyValueStore } from './store-keys.ts';
import { encodeEnvelope, readEnvelope, type EnvelopeFormat } from './stored-envelope.ts';
import {
  ENTRYPOINT_V07,
  KERNEL_PERMISSION_MODULES,
  NodeClient,
  SmartAccountClient,
  assertCallsAllowed,
  assertDcaSwap,
  assertErc7715MinimumTerms,
  classifyErc7715TokenCall,
  dcaTermsMatchGrant,
  kernelDcaSpec,
  parseDcaTerms,
  createSessionKeyAccount,
  generateSessionPrivateKey,
  grantToErc7715Request,
  kernelSessionSpec,
  parseSessionKeyGrant,
  permissionRevokeCall,
  permissionValidationId,
  prepareKernelPermissionInstall,
  readDelegationStatus,
  readKernelOwner,
  readKernelPermissionState,
  readSessionSigner,
  selector as abiSelector,
  serializeSessionKeyGrant,
  sessionNonceKey,
  parseSubscription,
  subscriptionMatchesGrant,
  toBytes,
  toHex,
  validateSessionKeyGrant,
  type Call,
  type Erc7715PermissionRequest,
  type JsonRpcTransport,
  type KernelPermissionInstall,
  type SerializedSessionKeyGrant,
  type SerializedSubscriptionGrant,
  type SessionAllowedCall,
  type SessionKeyGrant,
  type SubscriptionGrant,
  type DcaTerms,
  type SerializedDcaTerms,
  KERNEL_V3_3,
} from '@shiba-wallet/chains-evm';
import { toChecksumAddress, type DerivedAccount } from '@shiba-wallet/core';
// Explicit .ts extensions: this module is imported by scripts/check-sessions.mjs
// under Node's type stripping, which resolves relative specifiers literally.
import {
  addressOnlyOwner,
  assertAaLaneFree,
  bundlerFeeFloor,
  describeAaError,
  paymasterProbeTransport,
  prepareAaCalls,
  quoteFeesOverFloor,
  retitleQuoteFailure,
  shortUserOpHash,
  type AaAccountType,
  type TransportFactory,
  resolveAaSender,
  summarizeAaReceipt,
  type AaClientBundle,
  type AaReceiptSummary,
  type AaSendQuote,
  AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
  MULTISIG_CONFIG_BUNDLE_REFUSAL,
  notifyAaOperationSent,
  submitWithPendingRecord,
  aaGasEstimateField,
  type AaGasEstimateSource,
  type AaOperationKind,
  isAaLaneRefusalError,
  readPhoneOperationStates,
} from './aa.ts';
import { LANE_WAITING_AGE_MS, revocationMustFollow, type LaneRecordState } from './lanes.ts';
import {
  groupForHash,
  nodeReader,
  nonceGroups,
  type PendingRecord,
  type PendingUserOpRecord,
} from './pending-transactions.ts';
import { formatUnits, parseUnits } from './balances.ts';
import type { BroadcastSpend } from './broadcast-spend.ts';
import { readAtInclusionBlock } from './recovery.ts';
import { waitForInclusion } from './inclusion.ts';
import { t, type StringId } from '../i18n/index.ts';
import { WALLET_7702_DELEGATE } from './delegation.ts';
import { EVM_CHAIN_ID, isInsufficientFundsError, prepareEvmSend, validateRecipient, type EvmSendQuote } from './send.ts';
import type { KeyValueStore } from './tokens.ts';
import { assertFeatureAllowed, eip155Caip2 } from '../config/readiness.ts';
import { NO_ANSWER_SENTENCE, isEndpointFailure, sanitizeEndpointMessage } from '../config/endpoint-probe.ts';
import { suggestFeesRetryingOnce } from './fee-read.ts';

/**
 * Session keys for the app (phase 8 item 2, app half), on the engine's
 * Kernel v3.3 permission support (packages/chains-evm/src/kernel-permissions.ts,
 * whose header lists every source; AGENTS.md phase 8 records the live
 * Sepolia proof: install, use, rejection of disallowed calls, revocation).
 *
 * WHAT A SESSION IS. A fresh secp256k1 key that may sign UserOperations for
 * an already-deployed Kernel account (a factory-deployed Kernel v3.3 account,
 * or the user's own EOA upgraded to Kernel v3.3 with EIP-7702), but only
 * within limits the ACCOUNT enforces on-chain: an allowlist of (target,
 * function selector, per-call value cap) entries (CallPolicy), a mandatory
 * validity window (TimestampPolicy) and an optional total gas budget
 * (GasPolicy). The seed-derived owner stays the root validator (ADR D1).
 *
 * KEY STORAGE (non-custodial invariant, see ./storage.ts). Session private
 * keys are generated on the device with the engine's
 * generateSessionPrivateKey (noble's CSPRNG-backed randomSecretKey) and
 * persisted ONLY through a SessionKeyVault — in the app that is
 * storage.ts sessionKeyVault, i.e. expo-secure-store with the same
 * WHEN_UNLOCKED_THIS_DEVICE_ONLY accessibility as the mnemonic — under one
 * entry per account + chain + permission id. Everything else about a session
 * (the serialized grant, which contains only the session key's ADDRESS, the
 * permission id, a label, the creation time, the install mode) is public
 * data and lives in AsyncStorage under SESSIONS_KEY. No function here ever
 * writes key material to the KeyValueStore. This module never imports
 * ./storage.ts or expo-secure-store itself (so Node can load it for
 * scripts/check-sessions.mjs); callers inject the vault.
 *
 * KEY USE. A session key signs only through sendSessionCalls, which builds
 * the engine's kernelSessionSpec (it refuses any signer but the session key,
 * checks every call against the grant before signing, and routes the nonce
 * to the permission's nonce key) and a SmartAccountClient of its own. The
 * owner key is never involved: this module has no access to the mnemonic or
 * to WalletContext.signWith. Calls outside the grant are refused locally
 * BEFORE any network request or vault read.
 *
 * INSTALL MODE. Only the explicit, root-signed install is used: the
 * engine's installCalls (installValidations + grantAccess as self-calls)
 * go through the normal smart-account confirm (prepareAaCalls → bundler
 * estimate → biometric gate → sendAa), so the grant is live on-chain before
 * any session operation. Enable mode is NOT used in this slice: an enable
 * signature that was never used cannot be cancelled before its expiry (the
 * engine's caveat, AGENTS.md phase 8 item 2).
 *
 * REVOCATION. permissionRevokeCall (uninstallValidation with policyCount + 1
 * empty deinit entries) through the same root-signed confirm; once the
 * bundler accepted it, the session key is deleted from the vault and the
 * record is marked revoked. A revoked permission id can never be reused
 * (the pinned policies keep a Deprecated status), so every grant uses a
 * fresh session key. Since slice p31-3 the revocation may go out on a free
 * root lane of the account (revocationOrder, prepareSessionRevoke), except
 * that it never overtakes the installation of the same permission.
 *
 * WHAT DOES NOT SURVIVE A WIPE OR RESTORE. Grants live on-chain, but this
 * list and the session keys exist only on this device. After a wipe or a
 * restore from the recovery phrase the wallet no longer knows about them;
 * they stay active until they expire or are revoked (SESSIONS_WIPE_WARNING).
 */

export const SESSIONS_KEY = STORE_KEYS.sessions.name;

/** The stored list: { version: 1, records: { <sessionRecordKey>: record } }. */
const SESSIONS_FORMAT: EnvelopeFormat<Record<string, unknown>> = {
  versionField: 'version',
  version: 1,
  clean: (envelope) => {
    const records = envelope.records;
    return typeof records === 'object' && records !== null && !Array.isArray(records) ? (records as Record<string, unknown>) : null;
  },
};

/** Secure storage for session private keys (storage.ts provides the app's). */
export interface SessionKeyVault {
  save(id: string, privateKeyHex: string): Promise<void>;
  load(id: string): Promise<string | null>;
  remove(id: string): Promise<void>;
}

/** Expiry choices offered by the grant form (the window is mandatory). */
export const SESSION_EXPIRY_PRESETS: readonly { label: string; seconds: number }[] = [
  { label: '10 minutes', seconds: 600 },
  { label: '1 hour', seconds: 3600 },
  { label: '24 hours', seconds: 86400 },
];

export const SESSIONS_WIPE_WARNING =
  'Sessions are enforced by your account on-chain, but this list and the session keys exist only ' +
  'on this device. Wiping the wallet or restoring it from the recovery phrase loses both, while ' +
  'the grants stay active on-chain until they expire. Revoke sessions you no longer need before ' +
  'wiping, and revoke everything you no longer recognise.';

export const SESSIONS_INSTALL_MODE_NOTE =
  'Installed with an ordinary operation signed by your account key, so the permission is live ' +
  'on-chain before the session key signs anything. (The alternative "enable mode" signature is ' +
  'not used: an unused enable signature cannot be cancelled before it expires.)';

export const SESSIONS_AUDIT_NOTE =
  'The session permission modules (ZeroDev ECDSASigner, CallPolicy v0.0.4, TimestampPolicy, ' +
  'GasPolicy) have no published security audit that names them. Treat sessions as experimental ' +
  'with real funds.';

export const SESSION_SIMPLE_REFUSAL =
  'Sessions need a Kernel v3.3 account: this network’s smart-account type is SimpleAccount, which ' +
  'has no permission system. Choose Kernel v3.3 in Settings → Account Abstraction, or upgrade this ' +
  'account (EIP-7702).';

export const SESSION_UNDEPLOYED_REFUSAL =
  'Your Kernel smart account is not deployed yet. Permissions are installed into the account’s ' +
  'code, so send one smart-account transaction first (it deploys the account), then grant a session.';

export const SESSION_NOT_UPGRADED_REFUSAL =
  'This account is set to use its EIP-7702 upgrade, but the upgrade is not active on-chain yet. ' +
  'Finish the upgrade first (Upgrade this account), then grant a session.';

export type SessionAccountKind = 'kernel-v3.3' | 'kernel-7702';

/**
 * Where a session came from: the manual grant form, a dApp's ERC-7715
 * request, the subscription template (./subscriptions.ts), a recurring
 * payment (./recurring.ts): the same grant template as a subscription, but
 * its key never leaves this device and the wallet itself sends each payment
 * after the user confirms it, or a recurring swap (./dca.ts, phase 19 item
 * 2): the engine's DCA grant (kernel-dca.ts dcaGrantFor, on the subscription
 * template with a pinned Uniswap SwapRouter02 call instead of a transfer),
 * whose key also never leaves this device and whose swaps the wallet sends
 * only after the user confirms each one.
 */
export type SessionSource = 'manual' | 'erc7715' | 'subscription' | 'recurring' | 'dca';

/** The SessionRecord source of a recurring swap (dollar-cost averaging). */
export const DCA_SOURCE = 'dca' as const;

/**
 * True for the sources whose permission is a schedule the wallet shows as
 * its own card (subscriptions, recurring payments, recurring swaps): never
 * listed among the plain sessions and never offered "Test this session",
 * because any operation would use up one of the rate-limited slots.
 */
export function sessionIsScheduled(source: SessionSource): boolean {
  return source === 'subscription' || source === 'recurring' || source === 'dca';
}

/**
 * True for the sources whose record carries subscription terms
 * (SessionSubscriptionMeta): subscriptions and recurring payments. Both use
 * the engine's subscription grant template.
 */
export function sessionCarriesTerms(source: SessionSource): boolean {
  return source === 'subscription' || source === 'recurring';
}

/**
 * Subscription terms stored with a session record (source 'subscription').
 * Public data only. On every load the terms are re-parsed and must map to
 * exactly the record's grant (engine subscriptionMatchesGrant), so the
 * stored description can never disagree with what is installed.
 */
export interface SessionSubscriptionMeta {
  terms: SerializedSubscriptionGrant;
  /** Display symbol and decimals of the token (or the native currency). */
  tokenSymbol: string;
  tokenDecimals: number;
  /**
   * Date.now() when the subscriber confirmed handing the key to the merchant
   * (the key was deleted from this device at that moment), or null while the
   * key is still on this device waiting to be exported.
   */
  keyExportedAt: number | null;
}

/** The outcome of the last swap a recurring swap's card shows (decoded from the receipt, ./dca.ts). */
export interface DcaLastSwap {
  userOpHash: string;
  /** The bundle transaction, when the receipt gave one. */
  txHash: string | null;
  /** Unix seconds when the swap was handed to the bundler. */
  at: number;
  /** The fresh QuoterV2 quote just before sending (tokenOut base units, decimal string). */
  quotedOut: string;
  /** The minimum the swap asked for (base units, decimal string; never below the plan's floor). */
  askedMinimum: string;
  /** 'swapped' (UserOperationEvent success), 'reverted' (included, the swap reverted), 'pending' (no receipt yet). */
  outcome: 'swapped' | 'reverted' | 'pending';
  /** tokenOut received by the account from the pinned pool (base units, decimal string), when swapped. */
  received: string | null;
  /** More than one swap of the pinned pool paid this account in the operation (not something this wallet sends). */
  batched: boolean;
}

/**
 * The terms of a recurring swap stored with its session record (source
 * 'dca'). Public data only. On every load the terms are re-parsed with the
 * engine's parseDcaTerms and must map to exactly the record's grant
 * (dcaTermsMatchGrant), so the stored description can never disagree with
 * what is installed. `keyExportedAt` exists only so that an altered record
 * claiming a hand-over can be recognised and dropped: a recurring swap's key
 * is never handed over, so any value other than null makes the record
 * corrupt.
 */
export interface SessionDcaMeta {
  terms: SerializedDcaTerms;
  symbolIn: string;
  decimalsIn: number;
  symbolOut: string;
  decimalsOut: number;
  /** The floor as a share of the review's quote, in basis points (shown on the card). */
  floorBps: number;
  /** The QuoterV2 quote the floor was computed from (tokenOut base units, decimal string). */
  quoteAtReview: string;
  keyExportedAt: null;
  lastSwap: DcaLastSwap | null;
}

/**
 * Local lifecycle (the on-chain status is read separately, see
 * readSessionStatus): installing = saved, install op not yet confirmed;
 * installed = install op succeeded and the state was read back; failed =
 * the install op was refused or reverted; revoking = revoke op accepted by
 * the bundler (key already deleted); revoked = revocation confirmed.
 */
export type SessionLocalStatus = 'installing' | 'installed' | 'failed' | 'revoking' | 'revoked';

export interface SessionRecord {
  /** CAIP-2 chain, e.g. eip155:11155111. */
  chain: string;
  /** The Kernel account the permission lives in (smart account or upgraded EOA). */
  account: string;
  /** The seed-derived owner EOA whose key installs and revokes. */
  owner: string;
  accountIndex: number;
  accountKind: SessionAccountKind;
  /** 0x + 8 hex characters. */
  permissionId: string;
  /** Number of policies (revocation needs policyCount + 1 deinit entries). */
  policyCount: number;
  /** The grant; contains the session key's ADDRESS only. */
  grant: SerializedSessionKeyGrant;
  /** dApp name, or "Manual". */
  label: string;
  source: SessionSource;
  /** The dApp's URL for ERC-7715 sessions (display only, unverified). */
  dappUrl: string | null;
  /** Date.now() when the grant was created. */
  createdAt: number;
  /** Always 'explicit' in this slice (see the module header). */
  installMode: 'explicit';
  /** True when the session's private key is in the vault (manual grants). */
  keyHeld: boolean;
  installUserOpHash: string | null;
  revokeUserOpHash: string | null;
  /**
   * Slice p31-3b: the hash of the ordinary transaction from the regular
   * account (the smart account's owner) that carries this permission's
   * revocation, stored once the network endpoint accepted it
   * (revokeSessionDirect). Optional: a record that never used that way,
   * including every record stored before this slice, has no such field and
   * stays valid. While it is set and the record is 'revoking', the card says
   * the permission is being revoked; the record becomes 'revoked' only when
   * the transaction is included and the permission reads back as removed
   * (finalizeSessionDirectRevoke).
   */
  revokeTxHash?: string | null;
  localStatus: SessionLocalStatus;
  /** Present exactly when source is 'subscription' or 'recurring' (sessionCarriesTerms). */
  subscription?: SessionSubscriptionMeta | null;
  /** Present exactly when source is 'dca' (a recurring swap). */
  dca?: SessionDcaMeta | null;
}

export interface SessionListLoad {
  records: SessionRecord[];
  /** True when stored data could not be fully read (some or all records dropped). */
  corrupt: boolean;
  /**
   * True when the whole list is unreadable (bad JSON or an unknown format).
   * Writes are refused in that state, so an unreadable list is never
   * silently overwritten; resetSessions clears it explicitly.
   */
  unreadable: boolean;
}

const LOCAL_STATUSES: readonly SessionLocalStatus[] = ['installing', 'installed', 'failed', 'revoking', 'revoked'];
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PERMISSION_ID = /^0x[0-9a-fA-F]{8}$/;
const USEROP_HASH = /^0x[0-9a-fA-F]{64}$/;

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function eip155Decimal(chain: string): bigint {
  const match = /^eip155:([1-9][0-9]*)$/.exec(chain);
  if (!match) throw new Error(`Not an EVM chain id: ${chain}`);
  return BigInt(match[1]!);
}

/** Record key: one record per chain + account + permission id. */
export function sessionRecordKey(chain: string, account: string, permissionId: string): string {
  return `${chain}|${account.toLowerCase()}|${permissionId.toLowerCase()}`;
}

/**
 * The vault entry id for one session key: "<chain decimal>.<account>.<pid>"
 * (expo-secure-store keys may contain only alphanumerics, ".", "-" and "_",
 * per the installed expo-secure-store 57.0.4 SecureStore.d.ts, so the CAIP-2
 * colon is not used).
 */
export function sessionVaultId(chain: string, account: string, permissionId: string): string {
  return `${eip155Decimal(chain).toString()}.${account.toLowerCase()}.${permissionId.toLowerCase().replace(/^0x/, '')}`;
}

function reviveRecord(value: unknown): SessionRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  try {
    if (typeof v.chain !== 'string') return null;
    eip155Decimal(v.chain);
    if (typeof v.account !== 'string' || !ADDRESS.test(v.account)) return null;
    if (typeof v.owner !== 'string' || !ADDRESS.test(v.owner)) return null;
    if (typeof v.accountIndex !== 'number' || !Number.isSafeInteger(v.accountIndex) || v.accountIndex < 0) return null;
    if (v.accountKind !== 'kernel-v3.3' && v.accountKind !== 'kernel-7702') return null;
    if (typeof v.permissionId !== 'string' || !PERMISSION_ID.test(v.permissionId)) return null;
    if (typeof v.policyCount !== 'number' || !Number.isInteger(v.policyCount) || v.policyCount < 0 || v.policyCount > 253) {
      return null;
    }
    // Re-validates the stored grant (shape and rules; no clock check).
    parseSessionKeyGrant(v.grant);
    if (typeof v.label !== 'string' || v.label.length === 0 || v.label.length > 200) return null;
    if (
      v.source !== 'manual' &&
      v.source !== 'erc7715' &&
      v.source !== 'subscription' &&
      v.source !== 'recurring' &&
      v.source !== DCA_SOURCE
    ) {
      return null;
    }
    const subscription = reviveSubscriptionMeta(v.subscription, v.grant, v.source);
    if (sessionCarriesTerms(v.source) ? subscription === null : v.subscription !== undefined && v.subscription !== null) {
      return null;
    }
    // A recurring swap carries its own terms (and nothing else does). Strict:
    // terms that do not parse or do not map to exactly this grant, or a
    // hand-over time (a recurring swap's key is never handed over), drop the
    // record as corrupt.
    const dca = v.source === DCA_SOURCE ? reviveDcaMeta(v.dca, v.grant, v.account) : null;
    if (v.source === DCA_SOURCE ? dca === null : v.dca !== undefined && v.dca !== null) return null;
    // A recurring payment's key is never handed over: a stored hand-over
    // time on one means the record was altered, so it is dropped.
    if (v.source === 'recurring' && subscription !== null && subscription.keyExportedAt !== null) return null;
    if (v.dappUrl !== null && typeof v.dappUrl !== 'string') return null;
    if (typeof v.createdAt !== 'number' || !Number.isFinite(v.createdAt)) return null;
    if (v.installMode !== 'explicit') return null;
    if (typeof v.keyHeld !== 'boolean') return null;
    const hashOrNull = (h: unknown) => h === null || (typeof h === 'string' && USEROP_HASH.test(h));
    if (!hashOrNull(v.installUserOpHash) || !hashOrNull(v.revokeUserOpHash)) return null;
    // Slice p31-3b: the optional revoking transaction's hash. Absent on older
    // records (still valid); when present it must be null or a 32-byte hash.
    if (v.revokeTxHash !== undefined && !hashOrNull(v.revokeTxHash)) return null;
    if (!LOCAL_STATUSES.includes(v.localStatus as SessionLocalStatus)) return null;
    return {
      chain: v.chain,
      account: v.account,
      owner: v.owner,
      accountIndex: v.accountIndex,
      accountKind: v.accountKind,
      permissionId: v.permissionId.toLowerCase(),
      policyCount: v.policyCount,
      grant: v.grant as SerializedSessionKeyGrant,
      label: v.label,
      source: v.source,
      dappUrl: (v.dappUrl as string | null) ?? null,
      createdAt: v.createdAt,
      installMode: 'explicit',
      keyHeld: v.keyHeld,
      installUserOpHash: (v.installUserOpHash as string | null) ?? null,
      revokeUserOpHash: (v.revokeUserOpHash as string | null) ?? null,
      // Carried only when it holds a hash, so an older record revives exactly as before.
      ...(typeof v.revokeTxHash === 'string' ? { revokeTxHash: v.revokeTxHash } : {}),
      localStatus: v.localStatus as SessionLocalStatus,
      ...(subscription ? { subscription } : {}),
      ...(dca ? { dca } : {}),
    };
  } catch {
    return null;
  }
}

const DECIMAL = /^(0|[1-9][0-9]*)$/;

/** Strict revival of a recurring swap's last outcome; null when absent, undefined when malformed. */
function reviveDcaLastSwap(value: unknown): DcaLastSwap | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.userOpHash !== 'string' || !USEROP_HASH.test(v.userOpHash)) return undefined;
  if (v.txHash !== null && (typeof v.txHash !== 'string' || !USEROP_HASH.test(v.txHash))) return undefined;
  if (typeof v.at !== 'number' || !Number.isSafeInteger(v.at) || v.at <= 0) return undefined;
  if (typeof v.quotedOut !== 'string' || !DECIMAL.test(v.quotedOut)) return undefined;
  if (typeof v.askedMinimum !== 'string' || !DECIMAL.test(v.askedMinimum)) return undefined;
  if (v.outcome !== 'swapped' && v.outcome !== 'reverted' && v.outcome !== 'pending') return undefined;
  if (v.received !== null && (typeof v.received !== 'string' || !DECIMAL.test(v.received))) return undefined;
  if (typeof v.batched !== 'boolean') return undefined;
  return {
    userOpHash: v.userOpHash,
    txHash: (v.txHash as string | null) ?? null,
    at: v.at,
    quotedOut: v.quotedOut,
    askedMinimum: v.askedMinimum,
    outcome: v.outcome,
    received: (v.received as string | null) ?? null,
    batched: v.batched,
  };
}

/**
 * Strict revival of a recurring swap's terms; null unless the terms parse
 * (engine parseDcaTerms re-validates them), are for the record's own
 * account, map to exactly `grant` (dcaTermsMatchGrant) and carry no
 * hand-over time.
 */
function reviveDcaMeta(value: unknown, grant: unknown, account: unknown): SessionDcaMeta | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  try {
    // A recurring swap's key is never handed over: a stored hand-over time
    // means the record was altered, so it is dropped.
    if (v.keyExportedAt !== null) return null;
    const terms = parseDcaTerms(v.terms);
    if (typeof account !== 'string' || !same(terms.account, account)) return null;
    if (!dcaTermsMatchGrant(terms, parseSessionKeyGrant(grant))) return null;
    const symbol = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 32;
    const decimals = (x: unknown) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 36;
    if (!symbol(v.symbolIn) || !symbol(v.symbolOut) || !decimals(v.decimalsIn) || !decimals(v.decimalsOut)) return null;
    if (typeof v.floorBps !== 'number' || !Number.isInteger(v.floorBps) || v.floorBps < 1 || v.floorBps > 10_000) return null;
    if (typeof v.quoteAtReview !== 'string' || !DECIMAL.test(v.quoteAtReview)) return null;
    const lastSwap = reviveDcaLastSwap(v.lastSwap);
    if (lastSwap === undefined) return null;
    return {
      terms: v.terms as SerializedDcaTerms,
      symbolIn: v.symbolIn as string,
      decimalsIn: v.decimalsIn as number,
      symbolOut: v.symbolOut as string,
      decimalsOut: v.decimalsOut as number,
      floorBps: v.floorBps,
      quoteAtReview: v.quoteAtReview,
      keyExportedAt: null,
      lastSwap,
    };
  } catch {
    return null;
  }
}

/** The parsed terms of a recurring swap record (throws for any other record). */
export function dcaTermsOf(record: Pick<SessionRecord, 'source' | 'dca'>): DcaTerms {
  if (record.source !== DCA_SOURCE || !record.dca) throw new Error('Not a recurring swap.');
  return parseDcaTerms(record.dca.terms);
}

/** Stores the outcome of a recurring swap's last swap on its record (the card shows it). */
export async function saveDcaLastSwap(
  record: SessionRecord,
  lastSwap: DcaLastSwap,
  store: KeyValueStore = AsyncStorage,
): Promise<SessionRecord> {
  if (record.source !== DCA_SOURCE || !record.dca) throw new Error('Not a recurring swap.');
  if (reviveDcaLastSwap(lastSwap) === undefined) throw new Error('The swap outcome is malformed.');
  // Re-read the stored record so a concurrent change (a revoke) is not overwritten.
  const { records } = await loadSessions(store);
  const current = records.find(
    (r) => sessionRecordKey(r.chain, r.account, r.permissionId) === sessionRecordKey(record.chain, record.account, record.permissionId),
  );
  if (!current || !current.dca) throw new Error('This recurring swap is no longer on this device.');
  return updateRecord(current, { dca: { ...current.dca, lastSwap } }, store);
}

/**
 * The grace period of a RECURRING payment, in seconds: one period. The grant
 * a recurring payment installs (recurring.ts recurringGrantFor) ends one
 * period after the terms' validUntil, so the last payment can be sent during
 * two periods instead of one (finding 3 of the 2026-10-09 recurring-payments
 * rehearsal: a late last payment plus a transient error lost it for good).
 * The number of payments is not changed by it; see recurringGrantFor for why
 * the extra period cannot allow one more payment. Merchant subscriptions do
 * not get it (subscriptions.ts subscriptionGrantFor explains why).
 */
export function recurringGraceSeconds(terms: Pick<SubscriptionGrant, 'periodSeconds'>): number {
  return terms.periodSeconds;
}

/**
 * Whether stored terms describe exactly `grant`: the engine's
 * subscriptionMatchesGrant (every field of the grant derived from the terms),
 * or, for a recurring payment only, the same grant with its validUntil one
 * grace period (recurringGraceSeconds) later. Nothing else is accepted, so
 * the stored description can still never disagree with what is installed.
 * Recurring payments set up before the grace period existed carry no grace
 * and still match the first form.
 */
export function termsMatchGrant(source: SessionSource, terms: SubscriptionGrant, grant: SessionKeyGrant): boolean {
  if (subscriptionMatchesGrant(terms, grant)) return true;
  if (source !== 'recurring') return false;
  return subscriptionMatchesGrant(terms, { ...grant, validUntil: grant.validUntil - recurringGraceSeconds(terms) });
}

/** Strict revival of subscription terms; null unless they map to exactly `grant` (termsMatchGrant). */
function reviveSubscriptionMeta(value: unknown, grant: unknown, source: SessionSource): SessionSubscriptionMeta | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  try {
    const terms = parseSubscription(v.terms);
    if (!termsMatchGrant(source, terms, parseSessionKeyGrant(grant))) return null;
    if (typeof v.tokenSymbol !== 'string' || v.tokenSymbol.length === 0 || v.tokenSymbol.length > 32) return null;
    if (typeof v.tokenDecimals !== 'number' || !Number.isInteger(v.tokenDecimals) || v.tokenDecimals < 0 || v.tokenDecimals > 36) {
      return null;
    }
    if (v.keyExportedAt !== null && (typeof v.keyExportedAt !== 'number' || !Number.isFinite(v.keyExportedAt))) return null;
    return {
      terms: v.terms as SerializedSubscriptionGrant,
      tokenSymbol: v.tokenSymbol,
      tokenDecimals: v.tokenDecimals,
      keyExportedAt: (v.keyExportedAt as number | null) ?? null,
    };
  } catch {
    return null;
  }
}

type RawRead =
  | { state: 'empty' }
  | { state: 'ok'; records: Record<string, unknown> }
  | { state: 'unreadable' };

async function readRaw(store: KeyValueStore): Promise<RawRead> {
  // A failed read, text that is not JSON, another version and a body of the
  // wrong shape are all unreadable: nothing is written over such a record.
  const read = await readEnvelope(() => readStoreItem(store, SESSIONS_KEY), SESSIONS_FORMAT);
  if (read.state === 'absent') return { state: 'empty' };
  if (read.state === 'unreadable') return { state: 'unreadable' };
  return { state: 'ok', records: read.body };
}

/** Every stored session (oldest first). Never throws. */
export async function loadSessions(store: KeyValueStore = AsyncStorage): Promise<SessionListLoad> {
  const read = await readRaw(store);
  if (read.state === 'empty') return { records: [], corrupt: false, unreadable: false };
  if (read.state === 'unreadable') return { records: [], corrupt: true, unreadable: true };
  const records: SessionRecord[] = [];
  let dropped = 0;
  for (const [key, value] of Object.entries(read.records)) {
    const record = reviveRecord(value);
    if (!record || key !== sessionRecordKey(record.chain, record.account, record.permissionId)) {
      dropped += 1;
      continue;
    }
    records.push(record);
  }
  records.sort((a, b) => a.createdAt - b.createdAt);
  return { records, corrupt: dropped > 0, unreadable: false };
}

/** The sessions of one Kernel account on one chain. */
export async function loadSessionsFor(
  chain: string,
  account: string,
  store: KeyValueStore = AsyncStorage,
): Promise<SessionListLoad> {
  const all = await loadSessions(store);
  return { ...all, records: all.records.filter((r) => r.chain === chain && same(r.account, account)) };
}

const UNREADABLE_MESSAGE =
  'The saved session list could not be read, so nothing was changed. Use "Reset session list" on ' +
  'the Sessions screen to start a fresh list (on-chain grants are not affected).';

async function writeRecord(record: SessionRecord | null, key: string, store: KeyValueStore): Promise<void> {
  const read = await readRaw(store);
  if (read.state === 'unreadable') throw new Error(UNREADABLE_MESSAGE);
  const records = read.state === 'ok' ? { ...read.records } : {};
  if (record) records[key] = record;
  else delete records[key];
  await writeStoreItem(store, SESSIONS_KEY, encodeEnvelope(SESSIONS_FORMAT, { records }));
}

export async function saveSessionRecord(record: SessionRecord, store: KeyValueStore = AsyncStorage): Promise<void> {
  await writeRecord(record, sessionRecordKey(record.chain, record.account, record.permissionId), store);
}

async function updateRecord(
  record: SessionRecord,
  patch: Partial<SessionRecord>,
  store: KeyValueStore,
): Promise<SessionRecord> {
  const next = { ...record, ...patch };
  await saveSessionRecord(next, store);
  return next;
}

/**
 * Clears the whole local list (after an explicit confirmation on screen, and
 * the wallet wipe through forgetAllSessions).
 * The wipe REMOVES the key (pass p23-devbuild-recheck follow-up 1: an empty
 * document was left behind) when the store can delete keys, as AsyncStorage
 * can; a store without removeItem (some test fakes) gets the empty document
 * as before. The reader treats an absent key as nothing stored (readRaw returns
 * { state: 'empty' } for a null read).
 */
export async function resetSessions(store: RemovableKeyValueStore = AsyncStorage): Promise<void> {
  if (store.removeItem) await removeStoreItem(store, SESSIONS_KEY);
  else await writeStoreItem(store, SESSIONS_KEY, encodeEnvelope(SESSIONS_FORMAT, { records: {} }));
}

/**
 * Wipe support: deletes every session key the list knows about from the
 * vault, then the list itself. Best-effort per key (a missing entry is not
 * an error); keys of an unreadable list cannot be enumerated and are left.
 */
export async function forgetAllSessions(
  store: RemovableKeyValueStore,
  vault: SessionKeyVault,
): Promise<{ keysRemoved: number }> {
  const { records } = await loadSessions(store);
  let keysRemoved = 0;
  for (const r of records) {
    if (!r.keyHeld) continue;
    try {
      await vault.remove(sessionVaultId(r.chain, r.account, r.permissionId));
      keysRemoved += 1;
    } catch {
      // Keep going: one failed delete must not keep the others.
    }
  }
  await resetSessions(store);
  return { keysRemoved };
}

// ---------------------------------------------------------------------------
// Which account a session would live in
// ---------------------------------------------------------------------------

export type SessionAccountResolution =
  | { ok: true; account: string; kind: SessionAccountKind }
  | { ok: false; reason: string };

/**
 * Resolves the Kernel account of `ownerAddress` through the existing AA
 * bundle (createAaClientFromConfig decides the type: 'kernel-7702' for an
 * owner upgraded through "Upgrade this account", else the chain's type) and
 * refuses — with a plain sentence — when permissions cannot be installed
 * there: a SimpleAccount (no permission system), an undeployed Kernel
 * account (no code to install into), or a 7702 owner whose delegation to
 * the wallet's Kernel delegate is not active on-chain. Read-only.
 */
export async function resolveSessionAccount(
  bundle: AaClientBundle,
  ownerAddress: string,
): Promise<SessionAccountResolution> {
  // A multisig bundle never reaches here today (the screens refuse first); kept as defence in depth.
  if (bundle.accountType === 'kernel-multisig') return { ok: false, reason: MULTISIG_CONFIG_BUNDLE_REFUSAL };
  const reported = await new NodeClient(bundle.node).chainId();
  if (reported !== bundle.chainId) {
    return {
      ok: false,
      reason: `The RPC endpoint is chain id ${reported}, expected ${bundle.chainId}. Check the endpoint in Settings.`,
    };
  }
  if (bundle.accountType === 'simple') return { ok: false, reason: SESSION_SIMPLE_REFUSAL };
  if (bundle.accountType === 'kernel-7702') {
    const status = await readDelegationStatus(bundle.node, ownerAddress);
    if (status.kind !== 'delegated' || !same(status.delegate, WALLET_7702_DELEGATE)) {
      return { ok: false, reason: SESSION_NOT_UPGRADED_REFUSAL };
    }
    return { ok: true, account: toChecksumAddress(toBytes(ownerAddress.toLowerCase())), kind: 'kernel-7702' };
  }
  const account = await resolveAaSender(bundle, ownerAddress);
  const code = (await bundle.node('eth_getCode', [account, 'latest'])) as string;
  if (!code || code === '0x' || code === '0x0') return { ok: false, reason: SESSION_UNDEPLOYED_REFUSAL };
  return { ok: true, account, kind: 'kernel-v3.3' };
}

// ---------------------------------------------------------------------------
// Manual grant form → SessionKeyGrant
// ---------------------------------------------------------------------------

export interface AllowedCallDraft {
  /** Target address as typed or picked from contacts. */
  target: string;
  /** Empty (plain value transfer), 0x + 8 hex, or a signature like transfer(address,uint256). */
  selector: string;
  /** Per-call value cap in ETH; empty means 0. */
  valueCapEth: string;
}

/**
 * Parses the selector field: '' → null (empty calldata only); a 4-byte hex
 * selector; or a Solidity function signature, hashed with the engine's
 * selector() (keccak256 of the exact text with whitespace removed — the
 * signature must be in canonical form, e.g. "transfer(address,uint256)").
 */
export function parseSelectorInput(raw: string): string | null {
  const text = raw.replace(/\s+/g, '');
  if (text === '') return null;
  if (/^0x[0-9a-fA-F]{8}$/.test(text)) return text.toLowerCase();
  if (/^[A-Za-z_$][A-Za-z0-9_$]*\([A-Za-z0-9_,[\]()]*\)$/.test(text)) return toHex(abiSelector(text));
  throw new Error(
    'A function selector is 0x followed by 8 hex characters, or a canonical signature such as ' +
      'transfer(address,uint256). Leave it empty for a plain transfer with no data.',
  );
}

/**
 * Builds the grant from the form. Input errors (address, amounts, selector)
 * get plain messages; everything else — wildcard targets, self-calls,
 * duplicates, the window — is left to the engine's validateSessionKeyGrant,
 * whose message the screen shows verbatim (see validateGrantForAccount).
 */
export function buildManualGrant(args: {
  sessionKey: string;
  drafts: AllowedCallDraft[];
  expirySeconds: number;
  gasBudgetEth: string;
  /** Unix seconds. */
  now: number;
}): SessionKeyGrant {
  if (!SESSION_EXPIRY_PRESETS.some((p) => p.seconds === args.expirySeconds)) {
    throw new Error('Choose how long the session lasts.');
  }
  const calls: SessionAllowedCall[] = args.drafts.map((draft, i) => {
    const where = `Allowed call ${i + 1}`;
    const target = validateRecipient(EVM_CHAIN_ID, draft.target);
    if (!target.ok) throw new Error(`${where}: ${target.error}`);
    let selectorValue: string | null;
    try {
      selectorValue = parseSelectorInput(draft.selector);
    } catch (e) {
      throw new Error(`${where}: ${(e as Error).message}`);
    }
    let valueLimit = 0n;
    if (draft.valueCapEth.trim() !== '') {
      try {
        valueLimit = parseUnits(draft.valueCapEth, 18);
      } catch (e) {
        throw new Error(`${where}, value cap: ${(e as Error).message}`);
      }
    }
    return { target: target.normalized, selector: selectorValue, valueLimit };
  });
  let gasBudgetWei: bigint | undefined;
  if (args.gasBudgetEth.trim() !== '') {
    try {
      gasBudgetWei = parseUnits(args.gasBudgetEth, 18);
    } catch (e) {
      throw new Error(`Gas budget: ${(e as Error).message}`);
    }
  }
  return {
    sessionKey: args.sessionKey,
    calls,
    validAfter: 0,
    validUntil: args.now + args.expirySeconds,
    ...(gasBudgetWei !== undefined ? { gasBudgetWei } : {}),
  };
}

/**
 * The engine's validateSessionKeyGrant for this account. Returns null when
 * the grant is acceptable, else the engine's refusal text verbatim.
 */
export function validateGrantForAccount(grant: SessionKeyGrant, account: string, now?: number): string | null {
  try {
    validateSessionKeyGrant(grant, { account, ...(now !== undefined ? { now } : {}) });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** A fresh session key: the private key (to vault) and its address (into the grant). */
export function newSessionKey(): { privateKey: Uint8Array; address: string } {
  const privateKey = generateSessionPrivateKey();
  const address = createSessionKeyAccount(privateKey).address;
  return { privateKey, address };
}

// ---------------------------------------------------------------------------
// Plain-language rendering (shown before the biometric gate)
// ---------------------------------------------------------------------------

/**
 * Selectors the review screen names, computed from their signatures with
 * the engine's selector() (never hard-coded hex). Signatures from ERC-20
 * (EIP-20) and ERC-721 (EIP-721).
 */
// The notes are string-table ids (phase 23 item 8, fourth pass), read when
// a call is described so they follow the chosen language.
const KNOWN_FUNCTIONS: { signature: string; note: StringId | null }[] = [
  { signature: 'transfer(address,uint256)', note: null },
  { signature: 'approve(address,uint256)', note: 'sessions.grant.noteApprove' },
  { signature: 'transferFrom(address,address,uint256)', note: 'sessions.grant.noteTransferFrom' },
  { signature: 'setApprovalForAll(address,bool)', note: 'sessions.grant.noteApprovalForAll' },
];
const KNOWN_BY_SELECTOR = new Map(
  KNOWN_FUNCTIONS.map((f) => [toHex(abiSelector(f.signature)), f] as const),
);

export interface AllowedCallDescription {
  title: string;
  details: string[];
  /** Present for functions that grant lasting power (approvals). */
  warning: string | null;
}

/** One allowed call in plain language. */
export function describeAllowedCall(
  call: SessionAllowedCall,
  context: { symbol: string; account: string; nameFor?: (address: string) => string | null },
): AllowedCallDescription {
  const name = context.nameFor?.(call.target) ?? null;
  const self = same(call.target, context.account);
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the lines this function built before. The KNOWN_FUNCTIONS
  // notes are entries too (ids, read here); the rule's condition and values are
  // shown as the engine names them.
  const who = self ? t('sessions.grant.ownAccount', { address: call.target }) : name ? `${name} (${call.target})` : call.target;
  const cap = `${formatUnits(call.valueLimit, 18, 18)} ${context.symbol}`;
  const details: string[] = [];
  let title: string;
  let warning: string | null = null;
  if (call.selector === null) {
    title =
      call.valueLimit === 0n
        ? t('sessions.grant.callNoData', { who, symbol: context.symbol })
        : t('sessions.grant.sendUpTo', { cap, who });
    // The account's CallPolicy keys an empty-calldata call as function
    // 0x00000000, so calldata that merely STARTS with four zero bytes
    // matches the same entry (engine: kernel-permissions.ts
    // SessionAllowedCall.selector). Said plainly rather than overstated.
    details.push(t('sessions.grant.noFunction'));
  } else {
    const known = KNOWN_BY_SELECTOR.get(call.selector.toLowerCase());
    const fn = known ? `${known.signature} (${call.selector})` : t('sessions.grant.function', { selector: call.selector });
    title = t('sessions.grant.callOn', { fn, who });
    details.push(
      call.valueLimit === 0n
        ? t('sessions.grant.sendsNone', { symbol: context.symbol })
        : t('sessions.grant.sendsAtMost', { cap }),
    );
    if (!call.rules || call.rules.length === 0) details.push(t('sessions.grant.anyArguments'));
    for (const rule of call.rules ?? []) {
      details.push(
        t('sessions.grant.rule', { offset: rule.offset, condition: rule.condition, params: rule.params.join(', ') }),
      );
    }
    warning = known?.note ? t(known.note) : null;
  }
  details.push(t('sessions.grant.perCall'));
  return { title, details, warning };
}

/** The window and budget lines of a grant. */
export function describeGrantLimits(grant: SessionKeyGrant, symbol: string): string[] {
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the lines this function built before.
  const utcOf = (unix: number) => new Date(unix * 1000).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  const lines = [t('sessions.grant.expires', { date: utcOf(grant.validUntil), unix: grant.validUntil })];
  if (grant.validAfter > 0) lines.push(t('sessions.grant.notBefore', { unix: grant.validAfter }));
  lines.push(
    grant.gasBudgetWei !== undefined
      ? t('sessions.grant.gasBudget', { amount: formatUnits(grant.gasBudgetWei, 18, 18), symbol })
      : t('sessions.grant.noGasBudget', { symbol }),
  );
  if (grant.rateLimit) {
    // RateLimitPolicy semantics (verified source, see the engine's
    // kernel-subscription.ts header): `count` operations IN TOTAL, the k-th
    // valid from startAt + k × interval; a missed slot can be used later.
    const startAt = grant.rateLimit.startAt ?? 0;
    const rate = { count: grant.rateLimit.count, interval: grant.rateLimit.intervalSeconds };
    const one = grant.rateLimit.count === 1;
    lines.push(
      startAt > 0
        ? one
          ? t('sessions.grant.rateOneFrom', { ...rate, start: utcOf(startAt) })
          : t('sessions.grant.rateManyFrom', { ...rate, start: utcOf(startAt) })
        : one
          ? t('sessions.grant.rateOneOpen', rate)
          : t('sessions.grant.rateManyOpen', rate),
    );
  }
  lines.push(t('sessions.grant.noMessages'));
  return lines;
}

// ---------------------------------------------------------------------------
// Install (root-signed, explicit)
// ---------------------------------------------------------------------------

export const SESSION_TUPLE_REFUSAL =
  'Installing a session must not also upgrade the account (EIP-7702). Upgrade the account first; ' +
  'nothing was signed.';

/**
 * Validates the grant locally FIRST (the engine's refusal is thrown
 * verbatim, with no network request), then reads the account's Kernel
 * state through the engine's prepareKernelPermissionInstall (fresh
 * permission id, current nonces) and prices the explicit installCalls as
 * ONE root-signed UserOperation with prepareAaCalls — the bundler estimate
 * is the pre-flight gate, exactly as for any smart-account send.
 */
export async function prepareSessionInstall(
  bundle: AaClientBundle,
  ownerAddress: string,
  account: string,
  grant: SessionKeyGrant,
  options: { now?: number } = {},
): Promise<{ install: KernelPermissionInstall; quote: AaSendQuote }> {
  // Mainnet readiness (config/readiness.ts): refused before any request
  // where session keys are not allowed.
  assertFeatureAllowed('session-keys', eip155Caip2(bundle.chainId));
  validateSessionKeyGrant(grant, { account, ...(options.now !== undefined ? { now: options.now } : {}) });
  const reported = await new NodeClient(bundle.node).chainId();
  if (reported !== bundle.chainId) {
    throw new Error(`Endpoint is chain id ${reported}, expected ${bundle.chainId}. Check the RPC endpoint in Settings.`);
  }
  const code = (await bundle.node('eth_getCode', [account, 'latest'])) as string;
  if (!code || code === '0x' || code === '0x0') throw new Error(SESSION_UNDEPLOYED_REFUSAL);
  const install = await prepareKernelPermissionInstall(bundle.node, grant, {
    chainId: bundle.chainId,
    account,
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
  const quote = await prepareAaCalls(bundle, ownerAddress, install.installCalls, { displayTo: account });
  if (!same(quote.sender, account)) {
    throw new Error(`The configured smart account is ${quote.sender}, not ${account}. Nothing was signed.`);
  }
  if (quote.eip7702?.upgrade) throw new Error(SESSION_TUPLE_REFUSAL);
  if (!quote.deployed) throw new Error(SESSION_UNDEPLOYED_REFUSAL);
  return { install, quote };
}

/**
 * Persists and submits an install. Order: the session key (manual grants
 * only) goes into the vault and the record (status installing) into the
 * list BEFORE anything is submitted, so a crash after submission can never
 * leave a live permission the wallet has no record of. `submit` signs with
 * the OWNER key (in the app: signWith → sendAa after the biometric gate).
 * When submit throws, the record is kept as 'failed' (with its key) so the
 * on-chain status decides whether it can be forgotten.
 */
export async function installSession(args: {
  quote: AaSendQuote;
  install: KernelPermissionInstall;
  grant: SessionKeyGrant;
  chain: string;
  account: string;
  owner: string;
  accountIndex: number;
  accountKind: SessionAccountKind;
  label: string;
  source: SessionSource;
  dappUrl?: string | null;
  /** Required for sources 'subscription' and 'recurring' (and refused for the others). */
  subscription?: SessionSubscriptionMeta | null;
  /** Required for source 'dca' (and refused for the others). */
  dca?: SessionDcaMeta | null;
  /**
   * Manual grants, subscriptions and recurring payments: the session's
   * private key (stored in the vault; a subscription's key leaves it when it
   * is handed to the merchant, see releaseSessionKey; a recurring payment's
   * key never leaves it). ERC-7715: null (the dApp holds it).
   */
  sessionPrivateKey: Uint8Array | null;
  store: KeyValueStore;
  vault: SessionKeyVault | null;
  submit: (quote: AaSendQuote) => Promise<{ userOpHash: string }>;
}): Promise<{ record: SessionRecord; userOpHash: string }> {
  // Mainnet readiness: checked again before anything is stored or signed.
  assertFeatureAllowed('session-keys', args.chain);
  const permissionId = toHex(args.install.permissionId).toLowerCase();
  const calls = args.quote.calls;
  if (
    calls.length !== args.install.installCalls.length ||
    calls.some(
      (c, i) =>
        !same(c.to, args.install.installCalls[i]!.to) ||
        c.value !== args.install.installCalls[i]!.value ||
        toHex(c.data) !== toHex(args.install.installCalls[i]!.data),
    )
  ) {
    throw new Error('The quoted operation is not the session install it claims to be. Nothing was signed.');
  }
  if (sessionCarriesTerms(args.source) !== Boolean(args.subscription)) {
    throw new Error('Subscription terms belong exactly to subscription grants. Nothing was signed.');
  }
  if (args.source === 'recurring') {
    // The wallet sends each recurring payment itself, so the key must be
    // stored on this device, and it is never handed over.
    if (!args.sessionPrivateKey) throw new Error('A recurring payment needs its key on this device. Nothing was signed.');
    if (args.subscription!.keyExportedAt !== null) {
      throw new Error('A recurring payment’s key is never handed over. Nothing was signed.');
    }
  }
  if (args.subscription && !termsMatchGrant(args.source, parseSubscription(args.subscription.terms), args.grant)) {
    throw new Error('The subscription terms do not match the grant being installed. Nothing was signed.');
  }
  if ((args.source === DCA_SOURCE) !== Boolean(args.dca)) {
    throw new Error('Recurring-swap terms belong exactly to recurring-swap grants. Nothing was signed.');
  }
  if (args.source === DCA_SOURCE) {
    // The wallet sends each swap itself, so the key must be stored on this
    // device, and it is never handed over.
    assertFeatureAllowed('dca', args.chain);
    if (!args.sessionPrivateKey) throw new Error('A recurring swap needs its key on this device. Nothing was signed.');
    if (args.dca!.keyExportedAt !== null) throw new Error('A recurring swap’s key is never handed over. Nothing was signed.');
    const terms = parseDcaTerms(args.dca!.terms);
    if (!same(terms.account, args.account) || !dcaTermsMatchGrant(terms, args.grant)) {
      throw new Error('The recurring-swap terms do not match the grant being installed. Nothing was signed.');
    }
  }
  if (args.sessionPrivateKey) {
    const derived = createSessionKeyAccount(args.sessionPrivateKey).address;
    if (!same(derived, args.grant.sessionKey)) {
      throw new Error('The session key does not match the grant. Nothing was signed.');
    }
    if (!args.vault) throw new Error('No secure storage for the session key. Nothing was signed.');
    await args.vault.save(
      sessionVaultId(args.chain, args.account, permissionId),
      toHex(args.sessionPrivateKey),
    );
  }
  let record: SessionRecord = {
    chain: args.chain,
    account: args.account,
    owner: args.owner,
    accountIndex: args.accountIndex,
    accountKind: args.accountKind,
    permissionId,
    policyCount: args.install.policyCount,
    grant: serializeSessionKeyGrant(args.grant),
    label: args.label,
    source: args.source,
    dappUrl: args.dappUrl ?? null,
    createdAt: Date.now(),
    installMode: 'explicit',
    keyHeld: args.sessionPrivateKey !== null,
    installUserOpHash: null,
    revokeUserOpHash: null,
    localStatus: 'installing',
    ...(args.subscription ? { subscription: { ...args.subscription } } : {}),
    ...(args.dca ? { dca: { ...args.dca, lastSwap: null } } : {}),
  };
  try {
    await saveSessionRecord(record, args.store);
  } catch (e) {
    if (args.sessionPrivateKey && args.vault) {
      await args.vault.remove(sessionVaultId(args.chain, args.account, permissionId)).catch(() => undefined);
    }
    throw e;
  }
  let userOpHash: string;
  try {
    ({ userOpHash } = await args.submit(args.quote));
  } catch (e) {
    await updateRecord(record, { localStatus: 'failed' }, args.store).catch(() => undefined);
    throw e;
  }
  record = await updateRecord(record, { installUserOpHash: userOpHash }, args.store);
  return { record, userOpHash };
}

/**
 * An operation of this session that was sent to the bundler but not yet
 * settled locally (install accepted, record still 'installing'; revoke
 * accepted, record still 'revoking'), or null. The Sessions screen reads it
 * from the STORED record, so the sent operation and its outcome stay
 * visible even when the screen that sent it is gone (navigated away,
 * remounted, or the app restarted while waiting) — phase 10 item 1, bug 1.
 */
export function pendingSessionOperation(record: SessionRecord): { kind: 'install' | 'revoke'; userOpHash: string } | null {
  if (record.localStatus === 'installing' && record.installUserOpHash) {
    return { kind: 'install', userOpHash: record.installUserOpHash };
  }
  if (record.localStatus === 'revoking' && record.revokeUserOpHash) {
    return { kind: 'revoke', userOpHash: record.revokeUserOpHash };
  }
  return null;
}

/**
 * The record's local lifecycle in plain words (shown with its operation hashes), through the string table
 * (slice p29-N); in English exactly the sentences this function returned before.
 */
export function sessionLocalStatusText(record: SessionRecord): string {
  switch (record.localStatus) {
    case 'installing':
      return record.installUserOpHash ? t('sessions.local.installSent') : t('sessions.local.installNotSent');
    case 'installed':
      return t('sessions.local.installIncluded');
    case 'failed':
      return t('sessions.local.installRefused');
    case 'revoking':
      // Slice p31-3b: a revocation sent as the regular account's own transaction.
      return record.revokeTxHash ? t('sessions.direct.local.beingRevoked') : t('sessions.local.revocationSent');
    case 'revoked':
      return t('sessions.local.revocationIncluded');
  }
}

/**
 * Waits for the install operation's receipt, then reads the permission back
 * from the chain; the record becomes 'installed' only when the receipt
 * succeeded AND the on-chain state shows the grant's session key.
 */
export async function finalizeSessionInstall(
  bundle: AaClientBundle,
  record: SessionRecord,
  store: KeyValueStore,
  options: { timeoutMs?: number; pollMs?: number } = {},
): Promise<{ record: SessionRecord; receipt: AaReceiptSummary; status: SessionChainStatus }> {
  if (!record.installUserOpHash) throw new Error('This session has no install operation to wait for.');
  // One overall deadline, measured from the start: the read at the including
  // block below gets only what the receipt wait left of it.
  const timeoutMs = options.timeoutMs ?? 120_000;
  const notAfter = Date.now() + timeoutMs;
  const raw = await bundle.client.waitForReceipt(record.installUserOpHash, {
    timeoutMs,
    pollMs: options.pollMs ?? 3_000,
  });
  const receipt = summarizeAaReceipt(raw);
  // Status as of the including block (the wallet's RPC may lag the
  // bundler's node by a block or two; see recovery.ts readAtInclusionBlock).
  const status = await readAtInclusionBlock(bundle.node, raw, (n) => definiteSessionStatus(n, record), {
    notAfter,
    ...(options.pollMs !== undefined ? { pollMs: options.pollMs } : {}),
  }).catch(() => readSessionStatus(bundle.node, record));
  const next =
    receipt.success === true && status.kind === 'active'
      ? await updateRecord(record, { localStatus: 'installed' }, store)
      : receipt.success === false
        ? await updateRecord(record, { localStatus: 'failed' }, store)
        : record;
  return { record: next, receipt, status };
}

// ---------------------------------------------------------------------------
// On-chain status
// ---------------------------------------------------------------------------

export type SessionChainStatus =
  | { kind: 'active'; expired: boolean }
  /** Not installed on-chain, and the wallet had installed or revoked it. */
  | { kind: 'revoked' }
  /** Not installed on-chain, and the install never confirmed. */
  | { kind: 'not-installed' }
  /**
   * `endpointFailure` is set when the read failed because the network
   * endpoint did not answer (isTransportFailure); the screen then retries the
   * read once on the next healthy default endpoint. `reason` is already
   * plain words in that case (never a raw Java exception).
   */
  | { kind: 'unknown'; reason: string; endpointFailure?: boolean };

/**
 * The session's status from the engine's readKernelPermissionState (plus
 * ECDSASigner's stored signer, which must be the grant's session key).
 * Read failures and inconsistent states are 'unknown' with the reason —
 * never a guess.
 */
export async function readSessionStatus(
  node: JsonRpcTransport,
  record: SessionRecord,
  now: number = Math.floor(Date.now() / 1000),
): Promise<SessionChainStatus> {
  try {
    const grant = parseSessionKeyGrant(record.grant);
    const state = await readKernelPermissionState(node, record.account, record.permissionId);
    const zero = (a: string) => /^0x0{40}$/i.test(a);
    if (state.installed) {
      if (!same(state.signer, KERNEL_PERMISSION_MODULES.ecdsaSigner)) {
        return { kind: 'unknown', reason: `Unexpected signer module ${state.signer} for this permission.` };
      }
      const signer = await readSessionSigner(node, record.account, record.permissionId);
      if (!same(signer, grant.sessionKey)) {
        return { kind: 'unknown', reason: `The account stores signer ${signer}, not this session’s key ${grant.sessionKey}.` };
      }
      return { kind: 'active', expired: now >= grant.validUntil };
    }
    if (zero(state.hook) && zero(state.signer)) {
      return record.localStatus === 'installing' || record.localStatus === 'failed'
        ? { kind: 'not-installed' }
        : { kind: 'revoked' };
    }
    return { kind: 'unknown', reason: 'The permission is only partly installed on-chain.' };
  } catch (e) {
    return unknownStatusFrom(e);
  }
}

/**
 * The 'unknown' status for a failed read: an endpoint that did not answer
 * is described in plain words with the sanitized technical detail
 * (sanitizeEndpointMessage strips Java exception class names, links and
 * advertisements); any other error keeps its message, as before.
 */
export function unknownStatusFrom(error: unknown): { kind: 'unknown'; reason: string; endpointFailure?: boolean } {
  if (isTransportFailure(error)) {
    const technical = sanitizeEndpointMessage(error instanceof Error ? error.message : String(error));
    return {
      kind: 'unknown',
      reason: `the network endpoint did not answer${technical ? ` (${technical.replace(/\.$/, '')})` : ''}`,
      endpointFailure: true,
    };
  }
  return { kind: 'unknown', reason: error instanceof Error ? error.message : String(error) };
}

// ---------------------------------------------------------------------------
// Endpoint failures on the Sessions screen (2026-10-04 emulator run, bug 4:
// a raw "fetch failed: java.net.UnknownHostException …" alert, and no
// failover on the subscription re-quote)
// ---------------------------------------------------------------------------

/**
 * True when `error` means the request got no usable answer from the endpoint
 * (a transport failure), so another default endpoint might succeed and the
 * user should be told in plain words that the network could not be reached.
 *
 * It is ../config/endpoint-probe.ts isEndpointFailure plus ONE shape that
 * function does not accept: Expo SDK 57's runtime replaces the global fetch
 * with expo/fetch (node_modules/expo/src/winter/runtime.native.ts installs
 * it unless EXPO_PUBLIC_USE_RN_FETCH is set, and this app does not set it),
 * and expo/fetch reports a failed request as a plain Error, not a TypeError,
 * whose message is "fetch failed: " followed by the platform's text
 * (node_modules/expo/src/winter/fetch/FetchErrors.ts, class FetchError
 * extends Error; fetch.ts wraps every failure of the native request in it).
 * isEndpointFailure accepts the "fetch failed" wording only on a TypeError
 * (React Native's own fetch and Node's undici), so on the device a DNS
 * failure such as "fetch failed: java.net.UnknownHostException: Unable to
 * resolve host …" was neither failed over nor described in plain words
 * (finding 1 of the 2026-10-09 recurring-payments rehearsal). The extra test
 * is anchored at the start of the message, so the engine's own texts such
 * as "UTXO fetch failed: HTTP 400 …" (an answer, not a transport failure)
 * are not matched. The same gap affects every other screen that relies on
 * isEndpointFailure alone; that function lives outside this module.
 */
export function isTransportFailure(error: unknown): boolean {
  if (isEndpointFailure(error)) return true;
  return error instanceof Error && /^fetch failed(?::|$)/.test(error.message);
}

/** Marker set on errors thrown by a session bundle's NODE transport. */
const NODE_ERROR_MARK = 'shibaNodeTransport';
/** Marker set on errors thrown by a send's BUNDLER transport: the JSON-RPC method that failed. */
const BUNDLER_METHOD_MARK = 'shibaBundlerMethod';

function markError(error: unknown, mark: string, value: unknown = true): void {
  if (error !== null && typeof error === 'object') {
    try {
      (error as Record<string, unknown>)[mark] = value;
    } catch {
      // A frozen error stays unmarked: it is then treated as unclassified.
    }
  }
}

function bundlerMethodOf(error: unknown): string | null {
  if (error === null || typeof error !== 'object') return null;
  const method = (error as Record<string, unknown>)[BUNDLER_METHOD_MARK];
  return typeof method === 'string' ? method : null;
}

/**
 * Wraps a node transport so the errors it throws are marked as the node's.
 * The smart-account quote talks to the node AND the bundler, whose
 * transport failures look alike; only a node failure may move the quote to
 * another default RPC endpoint (the failover rule of
 * ../config/endpoint-probe.ts runWithEndpointFailover). The error object is
 * passed through unchanged apart from the marker.
 */
export function markNodeErrors(transport: JsonRpcTransport): JsonRpcTransport {
  return async (method, params) => {
    try {
      return await transport(method, params);
    } catch (error) {
      // A frozen error stays unmarked: it is then not failed over.
      markError(error, NODE_ERROR_MARK);
      throw error;
    }
  };
}

/** True for a transport failure (isTransportFailure) thrown by a marked node transport. */
export function isNodeEndpointFailure(error: unknown): boolean {
  return (
    isTransportFailure(error) &&
    error !== null &&
    typeof error === 'object' &&
    (error as Record<string, unknown>)[NODE_ERROR_MARK] === true
  );
}

/**
 * Wraps a send's bundler transport so every error it throws carries the
 * JSON-RPC method that failed. Every bundler request of a send other than
 * eth_sendUserOperation (the fee floor, the gas estimate) happens BEFORE the
 * submission (engine SmartAccountClient.sendCalls submits last), so a
 * transport failure there means nothing was handed over; a transport failure
 * during eth_sendUserOperation itself leaves the outcome open (the bundler
 * may have received the operation before the connection failed).
 */
export function markBundlerErrors(transport: JsonRpcTransport): JsonRpcTransport {
  return async (method, params) => {
    try {
      return await transport(method, params);
    } catch (error) {
      markError(error, BUNDLER_METHOD_MARK, method);
      throw error;
    }
  };
}

/**
 * True for a transport failure (isTransportFailure) of a marked bundler
 * transport (markBundlerErrors) on a request made BEFORE the submission:
 * nothing was handed to the bundler.
 */
export function isBundlerTransportFailureBeforeSubmit(error: unknown): boolean {
  const method = bundlerMethodOf(error);
  return isTransportFailure(error) && method !== null && method !== 'eth_sendUserOperation';
}

/**
 * True for a transport failure (isTransportFailure) while the signed
 * operation was being handed to the bundler (eth_sendUserOperation, marked
 * by markBundlerErrors): the bundler may or may not have received it.
 */
export function isSubmissionTransportFailure(error: unknown): boolean {
  return isTransportFailure(error) && bundlerMethodOf(error) === 'eth_sendUserOperation';
}

/**
 * The transport factory for a session bundle on `nodeUrl`: the node's
 * transport marks its errors (markNodeErrors); the bundler gets `base`;
 * the paymaster keeps the probe transport that preserves a refusal's text
 * (aa.ts paymasterProbeTransport) when `base` is the plain HTTP transport,
 * exactly as createAaClient chooses it.
 */
export function sessionTransportFor(
  nodeUrl: string,
  base: TransportFactory,
  options: { paymasterUrl?: string | null; plainHttp?: boolean; bundlerUrl?: string | null } = {},
): TransportFactory {
  return (url) => {
    if (url === nodeUrl) return markNodeErrors(base(url));
    if (options.plainHttp && options.paymasterUrl && url === options.paymasterUrl) return paymasterProbeTransport(url);
    // Slice p31-3b: with `bundlerUrl`, the bundler's errors carry the method that failed (markBundlerErrors), so a
    // revocation quote that failed because the bundler did not answer can be told apart
    // (directRevokeTriggerOfQuoteError). Without it, unchanged.
    if (options.bundlerUrl && url === options.bundlerUrl) return markBundlerErrors(base(url));
    return base(url);
  };
}

/** Alert title for a session or subscription step that could not reach the network endpoint. */
export const SESSION_UNREACHABLE_TITLE = 'Could not reach the network endpoint. Check your connection and try again.';

/**
 * Plain-language error for every quote, submit and status step of the
 * Sessions screen: the smart-account wording first (describeAaError: fee
 * rose, funding, bundler refusals with their text kept), then an endpoint
 * that did not answer (a plain sentence plus the sanitized technical
 * detail, never the raw platform exception), then the send wording.
 * `stage` 'quote' re-titles a generic failure as "The quote could not be
 * prepared." (nothing was signed at that step).
 */
export function describeSessionError(
  error: unknown,
  context: { accountType: AaAccountType; symbol: string; stage: 'quote' | 'send' },
  describeSend: (error: unknown, symbol: string) => { title: string; detail: string },
): { title: string; detail: string } {
  const aa = describeAaError(error, { accountType: context.accountType, deployed: true });
  if (aa) return aa;
  if (isTransportFailure(error)) {
    const technical = sanitizeEndpointMessage(error instanceof Error ? error.message : String(error));
    return {
      title: SESSION_UNREACHABLE_TITLE,
      detail:
        `${NO_ANSWER_SENTENCE} Nothing was ${context.stage === 'quote' ? 'signed' : 'sent'}.` +
        (technical ? `\n\nTechnical detail: ${technical}` : ''),
    };
  }
  const described = describeSend(error, context.symbol);
  return context.stage === 'quote' ? retitleQuoteFailure(described) : described;
}


/**
 * readSessionStatus for readAtInclusionBlock: an 'unknown' answer (which is
 * how a read the node could not serve yet shows up) is thrown so the read
 * is retried; after the wait, the last answer is used as it is.
 */
async function definiteSessionStatus(node: JsonRpcTransport, record: SessionRecord): Promise<SessionChainStatus> {
  const status = await readSessionStatus(node, record);
  if (status.kind === 'unknown') throw new Error(status.reason);
  return status;
}

/**
 * The status line of a session card, through the string table (slice p29-N); in English exactly the line this
 * function built before. recurring.ts and dca.ts build their "Status unknown" line from the same entry, so the
 * card's check that it is not repeated still holds in either language.
 */
export function sessionStatusText(status: SessionChainStatus): string {
  if (status.kind === 'active') return status.expired ? t('sessions.status.activeExpired') : t('accounts.tag.active');
  if (status.kind === 'revoked') return t('sessions.status.revokedOnChain');
  if (status.kind === 'not-installed') return t('sessions.status.notInstalled');
  return t('sessions.status.unknownReason', { reason: status.reason });
}

// ---------------------------------------------------------------------------
// Session-signed operations (the owner key is never involved)
// ---------------------------------------------------------------------------

/** One allowed call as a test call: value 0, the selector alone as calldata (or none). */
export function sessionTestCall(call: SessionAllowedCall): Call {
  return {
    to: call.target,
    value: 0n,
    data: call.selector === null ? new Uint8Array(0) : toBytes(call.selector),
  };
}

/**
 * Signs and submits `calls` with the SESSION key. Order matters:
 *   1. the calls are checked against the stored grant locally (engine
 *      assertCallsAllowed) — a call outside the grant throws here, before
 *      any network request and before the vault is read;
 *   2. the node's chain id is read (the first network request) and must
 *      be the record's chain; then (slice p33-15d) the lane guard
 *      (aa.ts assertAaLaneFree) refuses the operation while an earlier
 *      operation of this phone on the permission's own nonce lane still
 *      waits, before anything below runs;
 *   3. the fees are read, a SmartAccountClient is built around the engine's
 *      kernelSessionSpec (signs only with that key, checks the grant again,
 *      routes the nonce to the permission's nonce key via routeNode), and
 *      the bundler is asked for the operation's gas estimate with the
 *      session key's address only (phase 28 item 1: an impossible answer is
 *      refused before the key's system prompt);
 *   4. the session key is loaded from the vault and must derive to the
 *      grant's session address;
 *   5. sendCalls runs the usual stub → estimate → sign → submit, with the
 *      estimate of step 3 as the stand-in for an impossible answer. No paymaster: session
 *      operations are paid by the account (GasPolicy / paymaster interplay
 *      was not run live; engine caveat).
 * Every node request of the engine's SmartAccountClient.sendCalls (the
 * account's code, its nonce, the EntryPoint deposit) happens BEFORE the
 * operation is handed to the bundler with eth_sendUserOperation, its last
 * step (packages/chains-evm/src/smart-account.ts sendCalls), so a node
 * failure here always means nothing was submitted.
 * The owner key is never requested: there is no signWith here and the
 * spec refuses any other signer.
 */
export async function sendSessionCalls(args: {
  bundle: Pick<AaClientBundle, 'node' | 'bundler' | 'chainId'>;
  record: SessionRecord;
  calls: Call[];
  vault: SessionKeyVault;
  /** Unix seconds for the local grant check. */
  now?: number;
  /**
   * What the operation counts against the spending limits, counted before
   * the broadcast (./broadcast-spend.ts): recurring payments and swaps.
   */
  spend?: BroadcastSpend;
}): Promise<{ userOpHash: string; client: SmartAccountClient; gasEstimateSource: AaGasEstimateSource | undefined }> {
  const { record, bundle } = args;
  // Mainnet readiness: using a session key is refused where session keys
  // are not allowed (revoking one never is), before the vault is read.
  assertFeatureAllowed('session-keys', record.chain);
  assertFeatureAllowed('session-keys', eip155Caip2(bundle.chainId));
  const grant = parseSessionKeyGrant(record.grant);
  // A recurring swap: its own readiness row, then the engine's exact-shape
  // check (assertDcaSwap: one swap, every field equal to the plan, the
  // minimum at least the floor, the account as recipient, no batch) BEFORE
  // any network request or vault read. The account's CallPolicy cannot
  // refuse a batch of in-rule swaps, so this local check is what keeps this
  // wallet from ever sending one.
  const dcaTerms = record.source === DCA_SOURCE ? dcaTermsOf(record) : null;
  if (dcaTerms) {
    assertFeatureAllowed('dca', record.chain);
    assertDcaSwap(dcaTerms, grant.sessionKey, args.calls, args.now ?? Math.floor(Date.now() / 1000));
  }
  assertCallsAllowed(grant, args.calls, args.now ?? Math.floor(Date.now() / 1000));
  if (record.localStatus === 'revoking' || record.localStatus === 'revoked') {
    throw new Error('This session was revoked.');
  }
  if (!record.keyHeld) {
    throw new Error(
      record.source === 'subscription'
        ? 'This subscription’s key was handed to the merchant and is no longer on this device.'
        : record.source === 'recurring'
          ? 'This recurring payment’s key is no longer on this device (it was revoked or removed), so it cannot pay.'
          : record.source === DCA_SOURCE
            ? 'This recurring swap’s key is no longer on this device (it was revoked or removed), so it cannot swap.'
            : record.source === 'erc7715'
            ? 'This session’s key is held by the dApp that requested it, not by this wallet.'
            : 'This session’s key is no longer on this device.',
    );
  }
  if (eip155Decimal(record.chain) !== bundle.chainId) {
    throw new Error('This session belongs to another network.');
  }
  // Every node error of this send is marked as the node's (markNodeErrors)
  // and every bundler error with its method (markBundlerErrors), so a caller
  // can tell "nothing was handed to the bundler" from "the outcome is open"
  // (recurring.ts describeRecurringPaymentError) and fail over only on the
  // node.
  const node = markNodeErrors(bundle.node);
  const bundler = markBundlerErrors(bundle.bundler);
  const nodeClient = new NodeClient(node);
  // The endpoint's chain is checked BEFORE the key is read: a node that
  // cannot be reached (or serves another chain) is found before any system
  // prompt for the key, so a failover to another endpoint does not ask for
  // the key twice in the common case. The fees are read after the key (as
  // before), so they are as fresh as possible when the operation is signed.
  const reported = await nodeClient.chainId();
  if (reported !== bundle.chainId) {
    throw new Error(`Endpoint is chain id ${reported}, expected ${bundle.chainId}.`);
  }
  // A recurring swap signs through the engine's kernelDcaSpec, which runs
  // assertDcaSwap again right before encoding (and so before signing).
  const spec = dcaTerms
    ? kernelDcaSpec({
        account: record.account,
        sessionKey: grant.sessionKey,
        permissionId: record.permissionId,
        terms: dcaTerms,
        ...(args.now !== undefined ? { now: () => args.now! } : {}),
      })
    : kernelSessionSpec({
        account: record.account,
        sessionKey: grant.sessionKey,
        permissionId: record.permissionId,
        grant,
        ...(args.now !== undefined ? { now: () => args.now! } : {}),
      });
  // Slice p33-15d: the "an earlier operation is still waiting" guard (aa.ts
  // assertAaLaneFree), which every owner path already runs, on the lane this
  // operation will be signed for: the permission's own nonce key
  // (spec.getNonceKey(), that is sessionNonceKey(record.permissionId) in
  // default mode with parallel key 0, shared by every operation of this
  // permission and by no other permission or owner lane). While an earlier
  // operation of this phone on that lane still waits, or one younger than
  // the waiting age could not be checked, it refuses with an AaLaneBusyError
  // here: after the endpoint's chain check, and BEFORE the fees are read,
  // the bundler is asked for an estimate, the session key is read (and its
  // system prompt shown, when the key is protected) or anything is signed or
  // handed to the bundler. The chain and sender are the record's own, as
  // submitWithPendingRecord below stores them. The guard reads only this
  // phone's pending registry, so an operation sent with this permission's key
  // from elsewhere (a subscription key handed to the merchant, a dApp-held
  // key) is not seen; and, like every owner path, it lets an operation
  // through once the earlier record is older than LANE_WAITING_AGE_MS
  // unless the bundler still reports it (./lanes.ts laneVerdict). Its answer
  // is the lane decision submitWithPendingRecord requires.
  const laneDecision = await assertAaLaneFree({ chain: record.chain, sender: record.account, key: spec.getNonceKey(), node, bundler });
  // No quote is shown for a session-key operation; the fees are read here,
  // with the same floor rule as every smart-account quote (aa.ts
  // quoteFeesOverFloor, which also meets a bundler's maxFeePerGas minimum).
  // Since phase 28 item 1 they are read BEFORE the session key (and its
  // system prompt, when the key is protected), because the estimate below
  // must be of the operation that will be signed, fees included; until then
  // they were read just after the key. The operation is signed with exactly
  // these fees.
  const [suggested, floor] = await Promise.all([suggestFeesRetryingOnce(nodeClient), bundlerFeeFloor(bundler)]);
  const fees = quoteFeesOverFloor(suggested, floor);
  const client = new SmartAccountClient({
    chainId: bundle.chainId,
    entryPoint: ENTRYPOINT_V07,
    bundler,
    node: spec.routeNode(node),
    spec,
    // Same deposit top-up headroom as the owner-signed clients in aa.ts: a
    // bundler's estimate omits the EntryPoint deposit top-up that validation
    // performs at real fees, so the signed verification gas needs this margin
    // whenever the account's deposit is below the required prefund.
    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
  });
  // Phase 28 item 1: the bundler's estimate of exactly the operation
  // sendCalls will estimate (the same session spec, nonce lane, calls, fees
  // and stub signature), asked with the session key's ADDRESS only
  // (SmartAccountClient.estimateBeforeSigning: nothing is signed) BEFORE the
  // key is read, so an impossible (zero) answer, or any other refusal of the
  // estimate, stops here: no system prompt for the key, nothing signed or
  // handed to the bundler (describeRecurringPaymentError: "not sent"). It is
  // passed to sendCalls as the stand-in for an impossible send-time answer
  // (no paymaster on this path; the engine compares the stub operation
  // exactly and refuses it after 90 s).
  const preChecked = await client.estimateBeforeSigning(addressOnlyOwner(grant.sessionKey), args.calls, fees);
  const stored = await args.vault.load(sessionVaultId(record.chain, record.account, record.permissionId));
  if (!stored) throw new Error('The session key is not on this device (it may have been deleted).');
  const keyBytes = toBytes(stored);
  let sessionAccount: DerivedAccount;
  try {
    sessionAccount = createSessionKeyAccount(keyBytes);
  } finally {
    keyBytes.fill(0);
  }
  if (!same(sessionAccount.address, grant.sessionKey)) {
    throw new Error('The stored session key does not match this session. Nothing was signed.');
  }
  // Listed in the pending registry before it is handed to the bundler
  // (phase 23 item 8); kept when the bundler does not answer in time.
  const submitted = await submitWithPendingRecord(
    {
      chain: record.chain,
      sender: record.account,
      owner: record.owner,
      bundler: bundle.bundler,
      kind: sessionOperationKind(record.source),
      resend: null,
    },
    laneDecision,
    (beforeSend) => client.sendCalls(sessionAccount, args.calls, fees, { beforeSend, preCheckedEstimate: preChecked }),
    args.spend ?? null,
  );
  // Found by the bundler's lookup after an error answer: the device's
  // userOpHash, and no engine result to say which estimate the gas limits
  // came from (aa.ts submitWithPendingRecord).
  const userOpHash = submitted.accepted === 'answer' ? submitted.result.userOpHash : submitted.userOpHash;
  const gasEstimateSource = submitted.accepted === 'answer' ? submitted.result.gasEstimateSource : undefined;
  // Accepted by the bundler: the pending-operation registry records it
  // (phase 20 item 3), exactly once, never for a refused operation.
  notifyAaOperationSent({
    chain: record.chain,
    userOpHash,
    sender: record.account,
    owner: record.owner,
    bundler: bundle.bundler,
    sentAt: Date.now(),
    kind: sessionOperationKind(record.source),
    resend: null,
    // Pass p28-emu2: kept with the pending record when the stand-in was used.
    ...aaGasEstimateField(gasEstimateSource),
  });
  return { userOpHash, client, gasEstimateSource };
}

/**
 * Where an operation signed by a session key comes from, for the
 * pending-operation registry: a recurring swap, a recurring payment, or any
 * other session (a manual session's test operation).
 */
export function sessionOperationKind(source: SessionSource): AaOperationKind {
  if (source === DCA_SOURCE) return 'dca-swap';
  if (source === 'recurring' || source === 'subscription') return 'recurring-payment';
  return 'session-op';
}

/** The uint192 EntryPoint nonce key a session's operations use (display / checks). */
export function sessionOperationNonceKey(record: SessionRecord): bigint {
  return sessionNonceKey(record.permissionId);
}

/**
 * Whether the Sessions screen may offer "Test this session". Never for a
 * subscription or a recurring payment: the only allowed call is a payment,
 * and any operation — even a zero-value one — would use up one of the
 * rate-limited payments (RateLimitPolicy counts operations).
 */
export function sessionCanBeTested(record: SessionRecord): boolean {
  return !sessionIsScheduled(record.source) && record.keyHeld;
}

/**
 * The revoke confirm's sentence about the session key. The old fixed text
 * ("…the session key is deleted from this device") was also shown for a
 * subscription whose key had already been handed to the merchant and was no
 * longer on the device (finding 7 of the rehearsal); it is kept verbatim for
 * sessions whose key IS on this device.
 */
export function sessionRevokeKeySentence(record: Pick<SessionRecord, 'keyHeld' | 'source' | 'subscription'>): string {
  // A recurring payment's key is the "payment key" everywhere else on its
  // screens (finding 5 of the 2026-10-09 recurring-payments rehearsal).
  if (record.source === DCA_SOURCE) {
    return record.keyHeld
      ? 'Signed by your account key. Once the bundler accepts it, the swap key is deleted from this phone.'
      : 'Signed by your account key. The swap key is no longer on this phone; once the revocation is included ' +
          'on-chain, any copy of it stops working.';
  }
  if (record.source === 'recurring') {
    return record.keyHeld
      ? 'Signed by your account key. Once the bundler accepts it, the payment key is deleted from this phone.'
      : 'Signed by your account key. The payment key is no longer on this phone; once the revocation is ' +
          'included on-chain, any copy of it stops working.';
  }
  if (record.keyHeld) {
    return 'Signed by your account key. Once the bundler accepts it, the session key is deleted from this device.';
  }
  if (record.source === 'subscription' && record.subscription?.keyExportedAt != null) {
    return (
      'Signed by your account key. This device no longer holds the subscription key (it was handed to the ' +
      'merchant); once the revocation is included on-chain, the merchant’s copy stops working.'
    );
  }
  if (record.source === 'erc7715') {
    return 'Signed by your account key. The dApp holds the session key; once the revocation is included on-chain, that key stops working.';
  }
  return (
    'Signed by your account key. The session key is no longer on this device; once the revocation is ' +
    'included on-chain, any copy of it stops working.'
  );
}

export type SessionProgressKind =
  | 'install'
  | 'subscription'
  | 'revoke'
  | 'subscription-revoke'
  | 'test'
  | 'recurring'
  | 'recurring-payment'
  | 'recurring-revoke'
  | 'dca'
  | 'dca-swap'
  | 'dca-revoke';

/** Title of the Sessions screen's progress view. */
export function sessionProgressTitle(kind: SessionProgressKind): string {
  switch (kind) {
    case 'install':
      return 'Session install sent to the bundler';
    case 'subscription':
      return 'Subscription sent to the bundler';
    case 'revoke':
      return 'Revocation sent to the bundler';
    case 'subscription-revoke':
      return 'Subscription revocation sent to the bundler';
    case 'test':
      return 'Session test operation sent to the bundler';
    case 'recurring':
      return 'Recurring payment set-up sent to the bundler';
    case 'recurring-payment':
      return 'Payment sent to the bundler';
    case 'recurring-revoke':
      return 'Recurring payment revocation sent to the bundler';
    case 'dca':
      return 'Recurring swap set-up sent to the bundler';
    case 'dca-swap':
      return 'Swap sent to the bundler';
    case 'dca-revoke':
      return 'Recurring swap revocation sent to the bundler';
  }
}

/**
 * The revoke confirm's words (finding 7 of the 2026-10-04 emulator run: a
 * subscription's revoke said "Revoke session"). A subscription is revoked
 * with the same operation as any session, but the user knows it as a
 * subscription, so the title and the button say so.
 */
export function revokeConfirmCopy(
  record: Pick<SessionRecord, 'source'>,
  title: string,
): { heading: string; button: string } {
  if (record.source === 'subscription') return { heading: `Revoke subscription “${title}”`, button: 'Revoke subscription' };
  if (record.source === 'recurring') return { heading: `Stop recurring payment “${title}”`, button: 'Revoke recurring payment' };
  if (record.source === DCA_SOURCE) return { heading: `Stop recurring swap “${title}”`, button: 'Revoke recurring swap' };
  return { heading: `Revoke session “${title}”`, button: 'Revoke session' };
}

/**
 * Slice p31-3: the revoke confirm's line when the revocation was placed
 * behind an earlier operation of the same permission that was still waiting
 * when it was quoted (AaQuoteRootLane.follows): the permission's set-up, or
 * an earlier revocation. The guard (aa.ts assertAaLaneFree) then refuses it
 * at Approve, before the device prompt, until that operation is included.
 * Null otherwise.
 */
export function revokeFollowsNotice(
  record: Pick<SessionRecord, 'installUserOpHash'>,
  quote: Pick<AaSendQuote, 'rootLane'>,
): string | null {
  const follows = quote.rootLane?.follows;
  if (!follows) return null;
  const isInstall = record.installUserOpHash !== null && record.installUserOpHash.toLowerCase() === follows.toLowerCase();
  return t(isInstall ? 'sessions.revoke.followsInstall' : 'sessions.revoke.followsRevocation', { hash: shortUserOpHash(follows) });
}

/**
 * Slice p31-3: the revoke confirm's line when the revocation takes the place
 * of a dropped operation of this phone (AaQuoteRootLane.takesPlaceOf), in a
 * revocation's words; the Send screen's line (aa.ts aaQuoteDroppedNotice)
 * says "this send". The rule for when it shows is aaQuoteDroppedNotice's.
 */
export function revokeDroppedNotice(quote: Pick<AaSendQuote, 'rootLane'>): string | null {
  const lane = quote.rootLane;
  if (!lane || lane.reusesDropped !== true || !lane.takesPlaceOf) return null;
  return t('sessions.revoke.takesDroppedPlace', { hash: shortUserOpHash(lane.takesPlaceOf.userOpHash) });
}

/** The biometric prompt for a revocation (subscription, recurring payment or session wording). */
export function revokeApprovalPrompt(record: Pick<SessionRecord, 'source'>): string {
  if (record.source === 'subscription') return 'Approve revoking this subscription';
  if (record.source === 'recurring') return 'Approve revoking this recurring payment';
  if (record.source === DCA_SOURCE) return 'Approve revoking this recurring swap';
  return 'Approve revoking this session';
}

/**
 * Deletes a session's private key from this device and records that the
 * wallet no longer holds it (used once a subscription key has been handed to
 * the merchant). The vault entry is removed FIRST, so a failure to update the
 * list can never leave a key behind that the list says is gone.
 */
export async function releaseSessionKey(
  record: SessionRecord,
  store: KeyValueStore,
  vault: SessionKeyVault,
  patch: Partial<Pick<SessionRecord, 'subscription'>> = {},
): Promise<SessionRecord> {
  // A recurring payment's key stays on this device for its whole life; it
  // leaves the vault only through revokeSession, forgetSession or a wipe.
  if (record.source === 'recurring') {
    throw new Error('A recurring payment’s key never leaves this device. Revoke the recurring payment instead.');
  }
  if (record.source === DCA_SOURCE) {
    throw new Error('A recurring swap’s key never leaves this device. Revoke the recurring swap instead.');
  }
  if (!record.keyHeld) throw new Error('This session’s key is not on this device.');
  await vault.remove(sessionVaultId(record.chain, record.account, record.permissionId));
  return updateRecord(record, { keyHeld: false, ...patch }, store);
}

// ---------------------------------------------------------------------------
// Revocation and forgetting
// ---------------------------------------------------------------------------

/**
 * Slice p31-3: where a revocation of `record` may go in the account's order.
 *  - { kind: 'lanes', after }: it may use a free root lane like a send from
 *    the Send screen (aa.ts prepareAaCalls option `revocation`); `after` is
 *    the earlier operation of the same permission it must not overtake, or
 *    null when the record says none can still be waiting.
 *  - { kind: 'lane-0' }: the record says the installation may still be
 *    waiting but does not name its operation (an installation whose
 *    submission failed or whose outcome was not known keeps no hash), so the
 *    revocation keeps to lane 0, exactly as before this slice. Every
 *    installation is quoted on lane 0 (prepareSessionInstall passes no lane
 *    option), so on lane 0 the revocation can never overtake it.
 *
 * By local status: 'installed' (the installation was included and read
 * back) and 'revoked' name nothing; 'installing' and 'failed' (an
 * installation refused by the bundler, reverted, or of unknown outcome) name
 * the installation; 'revoking' names the earlier revocation, so a second
 * revocation of the same permission does not go out beside the first one
 * (it waits behind it, or takes its place once it is most likely dropped).
 */
export function revocationOrder(
  record: Pick<SessionRecord, 'localStatus' | 'installUserOpHash' | 'revokeUserOpHash'>,
): { kind: 'lanes'; after: string | null } | { kind: 'lane-0' } {
  switch (record.localStatus) {
    case 'installed':
    case 'revoked':
      return { kind: 'lanes', after: null };
    case 'installing':
    case 'failed':
      return record.installUserOpHash ? { kind: 'lanes', after: record.installUserOpHash } : { kind: 'lane-0' };
    case 'revoking':
      return record.revokeUserOpHash ? { kind: 'lanes', after: record.revokeUserOpHash } : { kind: 'lane-0' };
  }
}

/**
 * Quotes the root-signed revocation (one self-call: uninstallValidation).
 * Slice p31-3: the quote may go out on a free root lane of the account, so
 * an unrelated operation still waiting on lane 0 no longer holds it back
 * (revocationOrder; the conditions are a Send-screen send's, ./lanes.ts
 * laneEligible). The same function revokes subscriptions, recurring
 * payments and recurring swaps.
 */
export async function prepareSessionRevoke(
  bundle: AaClientBundle,
  ownerAddress: string,
  record: SessionRecord,
): Promise<AaSendQuote> {
  if (!same(ownerAddress, record.owner)) {
    throw new Error('Only the account that granted this session can revoke it. Switch to that account.');
  }
  const order = revocationOrder(record);
  const quote = await prepareAaCalls(
    bundle,
    ownerAddress,
    [permissionRevokeCall(record.account, record.permissionId, record.policyCount)],
    {
      displayTo: record.account,
      ...(order.kind === 'lanes' ? { revocation: { revocation: true, after: order.after } } : {}),
    },
  );
  if (!same(quote.sender, record.account)) {
    throw new Error(`This network’s smart account is ${quote.sender}, not the session’s ${record.account}.`);
  }
  if (quote.eip7702?.upgrade) throw new Error(SESSION_TUPLE_REFUSAL);
  return quote;
}

/**
 * Submits a revocation (owner-signed through `submit`); once the bundler
 * accepted it, deletes the session key from the vault and marks the record
 * 'revoking'. Deleting first is the safe direction: a key that no longer
 * exists cannot be used even if the revocation were to fail.
 */
export async function revokeSession(args: {
  record: SessionRecord;
  quote: AaSendQuote;
  store: KeyValueStore;
  vault: SessionKeyVault | null;
  submit: (quote: AaSendQuote) => Promise<{ userOpHash: string }>;
}): Promise<{ record: SessionRecord; userOpHash: string }> {
  const expected = permissionRevokeCall(args.record.account, args.record.permissionId, args.record.policyCount);
  const calls = args.quote.calls;
  if (calls.length !== 1 || !same(calls[0]!.to, expected.to) || toHex(calls[0]!.data) !== toHex(expected.data) || calls[0]!.value !== 0n) {
    throw new Error('The quoted operation is not this session’s revocation. Nothing was signed.');
  }
  const { userOpHash } = await args.submit(args.quote);
  if (args.record.keyHeld && args.vault) {
    await args.vault.remove(sessionVaultId(args.record.chain, args.record.account, args.record.permissionId));
  }
  const record = await updateRecord(
    args.record,
    { keyHeld: false, localStatus: 'revoking', revokeUserOpHash: userOpHash },
    args.store,
  );
  return { record, userOpHash };
}

/** Waits for the revocation receipt and marks the record revoked once the chain agrees. */
export async function finalizeSessionRevoke(
  bundle: AaClientBundle,
  record: SessionRecord,
  store: KeyValueStore,
  options: { timeoutMs?: number; pollMs?: number } = {},
): Promise<{ record: SessionRecord; receipt: AaReceiptSummary; status: SessionChainStatus }> {
  if (!record.revokeUserOpHash) throw new Error('This session has no revocation to wait for.');
  // One overall deadline, measured from the start: the read at the including
  // block below gets only what the receipt wait left of it.
  const timeoutMs = options.timeoutMs ?? 120_000;
  const notAfter = Date.now() + timeoutMs;
  const raw = await bundle.client.waitForReceipt(record.revokeUserOpHash, {
    timeoutMs,
    pollMs: options.pollMs ?? 3_000,
  });
  const receipt = summarizeAaReceipt(raw);
  const status = await readAtInclusionBlock(bundle.node, raw, (n) => definiteSessionStatus(n, record), {
    notAfter,
    ...(options.pollMs !== undefined ? { pollMs: options.pollMs } : {}),
  }).catch(() => readSessionStatus(bundle.node, record));
  const next =
    receipt.success === true && status.kind === 'revoked'
      ? await updateRecord(record, { localStatus: 'revoked' }, store)
      : record;
  return { record: next, receipt, status };
}

// ---------------------------------------------------------------------------
// Revocation by the owner's direct transaction (phase 31 item 3, slice p31-3b)
// ---------------------------------------------------------------------------

/*
 * WHAT. When a permission's revocation cannot get through the bundler, the
 * regular account (the smart account's owner: the EOA whose key is the
 * Kernel account's root ECDSA owner) may send the SAME revoking call as an
 * ordinary EIP-1559 transaction to the smart account: to = the smart
 * account, value 0, data = permissionRevokeCall(...).data, i.e.
 * uninstallValidation(bytes21,bytes,bytes) with policyCount + 1 empty
 * deinit entries. No bundler, no UserOperation, no paymaster: the regular
 * account pays the fee from its own balance.
 *
 * WHY KERNEL ACCEPTS IT. This is the repository's reading of Kernel v3.3
 * plus ONE live record on Ethereum Sepolia, nothing more:
 *  - the reading: Kernel's onlyEntryPointOrSelfOrRoot lets the root
 *    validator's owner call the account's management functions directly in
 *    a normal transaction (packages/chains-evm/src/kernel-spending.ts, its
 *    header, reason 2, and encodeSpendingLimitHookRemoval: "Kernel accepts
 *    from the root owner [K onlyEntryPointOrSelfOrRoot]");
 *  - the live record: the phase 30 prototype run of 2026-12-19
 *    (docs/phases/phase-30.md, step (7); docs/PERSONAL_AGENT_THREATS.md
 *    section 12 item 8 and section 13 item 3): an ordinary transaction from
 *    the owner address to the smart account, carrying uninstallValidation
 *    for a permission with policyCount 4 (548 bytes of call data), was
 *    included with status 1 (transaction 0xfc211022…2f39f1, block
 *    12370610, 229,270 gas), the permission read back as not installed, and
 *    a later session operation was refused.
 *
 * WHEN IT IS OFFERED (directRevokeTriggerOfQuoteError, revocationOverdue):
 * only when the bundler is the obstacle: all four root lanes hold waiting
 * operations (AaLaneRefusalError 'full'); this permission's own revocation
 * has waited at the bundler longer than LANE_WAITING_AGE_MS (ten minutes);
 * the revocation's quote failed because the bundler did not answer
 * (isBundlerTransportFailureBeforeSubmit) or no bundler is set.
 *
 * WHAT IS REFUSED (checkDirectSessionRevoke), each with its own sentence: a
 * signer that is not the regular account with its key on this phone
 * (watch-only, off-line signer, multisig) or is another account; an account
 * upgraded with EIP-7702; a SimpleAccount network; an account with no code;
 * an owner on chain that is not the regular account (or an owner that
 * cannot be read); and, never offered, a permission whose set-up may still
 * be included (see installCanNoLongerBeIncluded).
 */

/** Why the direct revocation is offered (the three situations of the design; the last one has two causes). */
export type DirectRevokeTrigger = 'lanes-full' | 'revocation-overdue' | 'bundler-unreachable' | 'no-bundler';

/**
 * The trigger a failed bundler-path revocation quote (prepareSessionRevoke)
 * stands for, or null: no bundler set; all four lanes full; the bundler did
 * not answer before anything was handed to it (the app's existing test,
 * isBundlerTransportFailureBeforeSubmit, which needs the bundler transport
 * wrapped by markBundlerErrors: sessionTransportFor's `bundlerUrl` option).
 * Any other failure (a node that did not answer, a fee refusal, a refused
 * estimate) is not a reason to offer it.
 */
export function directRevokeTriggerOfQuoteError(
  error: unknown,
  options: { bundlerConfigured: boolean },
): DirectRevokeTrigger | null {
  if (!options.bundlerConfigured) return 'no-bundler';
  if (isAaLaneRefusalError(error) && error.reason === 'full') return 'lanes-full';
  if (isBundlerTransportFailureBeforeSubmit(error)) return 'bundler-unreachable';
  return null;
}

/**
 * True when `record`'s own revocation (revokeUserOpHash) is listed in this
 * phone's pending registry (`states`, from aa.ts readPhoneOperationStates),
 * was handed to the bundler more than LANE_WAITING_AGE_MS ago, and is not
 * known to be included or out of the way (lanes.ts revocationMustFollow).
 */
export function revocationOverdue(
  record: Pick<SessionRecord, 'localStatus' | 'revokeUserOpHash'>,
  states: readonly { record: Pick<PendingUserOpRecord, 'userOpHash' | 'sentAt'>; state: LaneRecordState }[],
  nowMs: number,
): boolean {
  if (record.localStatus !== 'revoking' || !record.revokeUserOpHash) return false;
  const hash = record.revokeUserOpHash.toLowerCase();
  const own = states.find((s) => s.record.userOpHash.toLowerCase() === hash);
  if (!own) return false;
  if (nowMs - own.record.sentAt <= LANE_WAITING_AGE_MS) return false;
  return revocationMustFollow(own.state);
}

/** A bundler transport for a network with no bundler set: every read fails, and counts as a failed read. */
export const NO_BUNDLER_TRANSPORT: JsonRpcTransport = async () => {
  throw new Error('No bundler is configured for this network.');
};

/** Reads whether `record`'s revocation is overdue at the bundler (revocationOverdue). No request when this phone lists no such operation. */
export async function readRevocationOverdue(
  account: { node: JsonRpcTransport; bundler: JsonRpcTransport | null },
  record: SessionRecord,
  nowMs: number = Date.now(),
): Promise<boolean> {
  if (record.localStatus !== 'revoking' || !record.revokeUserOpHash) return false;
  const states = await readPhoneOperationStates(
    { node: account.node, bundler: account.bundler ?? NO_BUNDLER_TRANSPORT, sender: record.account },
    [record.revokeUserOpHash],
    nowMs,
  );
  return revocationOverdue(record, states, nowMs);
}

/** The card's line saying why the direct revocation is offered. */
export function directRevokeTriggerSentence(trigger: DirectRevokeTrigger, record: Pick<SessionRecord, 'revokeUserOpHash'>): string {
  switch (trigger) {
    case 'lanes-full':
      return t('sessions.direct.why.lanesFull');
    case 'revocation-overdue':
      return t('sessions.direct.why.overdue', { hash: shortUserOpHash(record.revokeUserOpHash ?? '') });
    case 'bundler-unreachable':
      return t('sessions.direct.why.unreachable');
    case 'no-bundler':
      return t('sessions.direct.why.noBundler');
  }
}

/** Why a direct revocation was refused before anything was signed. */
export type DirectRevokeRefusal =
  | 'signer'
  | 'other-account'
  | 'eip7702'
  | 'simple-account'
  | 'not-deployed'
  | 'owner-unreadable'
  | 'owner-differs'
  | 'not-ecdsa-root'
  | 'install-may-be-included'
  | 'nothing-to-revoke'
  | 'status-unknown'
  | 'earlier-transaction-waiting';

/** A direct revocation refused before anything was signed; the message is the sentence the screen shows. */
export class DirectRevokeRefusedError extends Error {
  readonly reason: DirectRevokeRefusal;
  // No TS parameter properties: Node's strip-only type stripping rejects them.
  constructor(reason: DirectRevokeRefusal, message: string) {
    super(message);
    this.name = 'DirectRevokeRefusedError';
    this.reason = reason;
  }
}

/** True for DirectRevokeRefusedError (by name too, so a copy of this module loaded by a check script is recognised). */
export function isDirectRevokeRefusedError(error: unknown): error is DirectRevokeRefusedError {
  return error instanceof DirectRevokeRefusedError || (error as { name?: unknown } | null)?.name === 'DirectRevokeRefusedError';
}

/** Who would sign: the active account as the screen knows it (WalletContext AccountView). */
export interface DirectRevokeSigner {
  address: string;
  watchOnly: boolean;
  multisig: boolean;
}

/** What checkDirectSessionRevoke reads with. */
export interface DirectRevokeChecks {
  /** The node on the endpoint the transaction will be quoted on. */
  node: JsonRpcTransport;
  /** The bundler, or null when none is set (its reads then count as failed). */
  bundler: JsonRpcTransport | null;
  /** The network's configured smart-account type (or the bundle's); null when not known. */
  accountType: AaAccountType | null;
  /** The ECDSA validator the owner is read from (the bundle's or configuration's; KERNEL_V3_3's by default). */
  ecdsaValidator?: string;
  signer: DirectRevokeSigner;
  /** This phone's pending-transaction records (the regular account's own transactions), to find an earlier revoking transaction. */
  pendingRecords?: readonly PendingRecord[];
  nowMs?: number;
}

/** What the checks established, for the confirm. */
export interface DirectRevokeFacts {
  /** The owner read from the chain (equal to the signer and to the record's owner). */
  owner: string;
  /** This permission's earlier revocation at the bundler, still listed and not known to be included; null otherwise. */
  earlierRevocation: string | null;
}

/** The call data of this record's revocation, as hex (the same call the bundler path sends). */
export function directRevokeData(record: Pick<SessionRecord, 'account' | 'permissionId' | 'policyCount'>): string {
  return toHex(permissionRevokeCall(record.account, record.permissionId, record.policyCount).data).toLowerCase();
}

/**
 * Rule 6 of the design: true only when this permission's set-up can no
 * longer be included, so a revocation included now cannot be followed by
 * the set-up taking effect. Any one of:
 *  - the record says the set-up was included and read back ('installed');
 *  - this phone's pending record of the set-up is in a state in which the
 *    bundler path itself no longer keeps a revocation behind it (lanes.ts
 *    revocationMustFollow is false: 'included', 'moved-past', 'place-used');
 *  - the chain shows the permission installed with this grant's own session
 *    key (readSessionStatus 'active'): the wallet signs exactly one set-up
 *    per permission and key (each grant has a fresh key and its own record),
 *    so that set-up was included and its place in the account's order is
 *    used. This last point is the repository's reading, not a chain fact.
 * A 'dropped' set-up is NOT counted: a dropped operation may still be
 * included while its place in the account's order is free.
 */
export function installCanNoLongerBeIncluded(
  record: Pick<SessionRecord, 'localStatus'>,
  status: SessionChainStatus,
  installState: LaneRecordState | null,
): boolean {
  if (record.localStatus === 'installed') return true;
  if (status.kind === 'active') return true;
  return installState !== null && !revocationMustFollow(installState);
}

const EIP7702_DESIGNATOR = /^0xef0100/i;

/**
 * Every refusal of the design (answers 4, 6 and 7), in order, before any fee
 * is quoted or anything signed; throws DirectRevokeRefusedError with the
 * sentence. Returns what the confirm shows.
 */
export async function checkDirectSessionRevoke(record: SessionRecord, checks: DirectRevokeChecks): Promise<DirectRevokeFacts> {
  const refuse = (reason: DirectRevokeRefusal, message: string): never => {
    throw new DirectRevokeRefusedError(reason, message);
  };
  // 7: the regular account with its key on this phone, and the one that granted the permission.
  if (checks.signer.watchOnly || checks.signer.multisig) refuse('signer', t('sessions.direct.refuse.signer'));
  if (!same(checks.signer.address, record.owner)) refuse('other-account', t('sessions.direct.refuse.otherAccount', { owner: record.owner }));
  // 4: a deployed Kernel v3.3 smart account only.
  if (record.accountKind === 'kernel-7702' || checks.accountType === 'kernel-7702') refuse('eip7702', t('sessions.direct.refuse.eip7702'));
  if (checks.accountType === 'simple') refuse('simple-account', t('sessions.direct.refuse.simple'));
  const code = (await checks.node('eth_getCode', [record.account, 'latest'])) as unknown;
  if (typeof code === 'string' && EIP7702_DESIGNATOR.test(code)) refuse('eip7702', t('sessions.direct.refuse.eip7702'));
  if (typeof code !== 'string' || code === '0x' || code === '0x0' || code === '') {
    refuse('not-deployed', t('sessions.direct.refuse.notDeployed', { account: record.account }));
  }
  // 7: the owner on chain must be this regular account.
  let ownerState: Awaited<ReturnType<typeof readKernelOwner>>;
  try {
    ownerState = await readKernelOwner(checks.node, record.account, checks.ecdsaValidator ?? KERNEL_V3_3.ecdsaValidator);
  } catch (e) {
    return refuse('owner-unreadable', t('sessions.direct.refuse.ownerUnreadable', { reason: (e instanceof Error ? e.message : String(e)).replace(/\.$/, '') }));
  }
  if (!ownerState.ecdsaRoot) refuse('not-ecdsa-root', t('sessions.direct.refuse.notEcdsaRoot', { root: ownerState.rootValidator }));
  if (!same(ownerState.owner, checks.signer.address)) {
    refuse('owner-differs', t('sessions.direct.refuse.ownerDiffers', { account: record.account, onChain: ownerState.owner, owner: checks.signer.address }));
  }
  // 6: never while the set-up of this permission may still be included.
  const nowMs = checks.nowMs ?? Date.now();
  const hashes = [record.installUserOpHash, record.revokeUserOpHash].filter((h): h is string => typeof h === 'string');
  const states = await readPhoneOperationStates(
    { node: checks.node, bundler: checks.bundler ?? NO_BUNDLER_TRANSPORT, sender: record.account },
    hashes,
    nowMs,
  );
  const stateOf = (hash: string | null) =>
    hash ? (states.find((s) => s.record.userOpHash.toLowerCase() === hash.toLowerCase())?.state ?? null) : null;
  const status = await readSessionStatus(checks.node, record);
  if (!installCanNoLongerBeIncluded(record, status, stateOf(record.installUserOpHash))) {
    refuse('install-may-be-included', t('sessions.direct.refuse.installPending'));
  }
  if (status.kind === 'unknown') refuse('status-unknown', t('sessions.direct.refuse.statusUnknown', { reason: status.reason.replace(/\.$/, '') }));
  if (status.kind !== 'active') refuse('nothing-to-revoke', t('sessions.direct.refuse.nothingToRevoke'));
  // An earlier revoking transaction of this permission that the node still holds as waiting: a second one would
  // only wait behind it (prepareEvmSend takes the next nonce). One the node no longer knows, or one included, is no
  // reason to refuse: the record then still says "being revoked" and the permission can be revoked again.
  const data = directRevokeData(record);
  const earlierTxs = new Set<string>();
  if (record.revokeTxHash) earlierTxs.add(record.revokeTxHash.toLowerCase());
  for (const r of checks.pendingRecords ?? []) {
    if (r.kind === 'tx' && r.chain === record.chain && same(r.from, record.owner) && same(r.to, record.account) && r.data.toLowerCase() === data) {
      earlierTxs.add(r.hash.toLowerCase());
    }
  }
  const reader = nodeReader(checks.node);
  for (const hash of earlierTxs) {
    const listed = await reader.transaction(hash);
    if (listed && listed.blockNumber === null) {
      refuse('earlier-transaction-waiting', t('sessions.direct.refuse.earlierTransaction', { hash: shortUserOpHash(hash) }));
    }
  }
  // 3: the bundler's revocation of the same permission is left alone; the confirm says so while it is listed.
  const earlierState = stateOf(record.revokeUserOpHash);
  return {
    owner: ownerState.owner,
    earlierRevocation: record.revokeUserOpHash && earlierState !== null && revocationMustFollow(earlierState) ? record.revokeUserOpHash : null,
  };
}

/** A prepared direct revocation: ready to sign, or why it cannot be signed (nothing is offered for signing then). */
export type DirectRevokeQuote =
  | { kind: 'ready'; record: SessionRecord; trigger: DirectRevokeTrigger; facts: DirectRevokeFacts; url: string; quote: EvmSendQuote }
  | { kind: 'balance-too-small'; record: SessionRecord; trigger: DirectRevokeTrigger; facts: DirectRevokeFacts; url: string; fee: bigint; balance: bigint }
  | { kind: 'simulation-failed'; record: SessionRecord; trigger: DirectRevokeTrigger; facts: DirectRevokeFacts; url: string; reason: string };

/**
 * Prepares the direct revocation on `url` through the app's ordinary send
 * path (send.ts prepareEvmSend: the endpoint's chain checked against the
 * record's, balance, nonce, fees, eth_estimateGas, the balance check and the
 * eth_call simulation), after checkDirectSessionRevoke. A balance smaller
 * than the worst-case fee and a failed simulation (a refused estimate or a
 * failed eth_call) come back as their own kinds, with nothing to sign.
 */
export async function prepareDirectSessionRevoke(args: {
  url: string;
  record: SessionRecord;
  trigger: DirectRevokeTrigger;
  checks: DirectRevokeChecks;
}): Promise<DirectRevokeQuote> {
  const { url, record, trigger } = args;
  const facts = await checkDirectSessionRevoke(record, args.checks);
  const call = permissionRevokeCall(record.account, record.permissionId, record.policyCount);
  let quote: EvmSendQuote;
  try {
    quote = await prepareEvmSend(url, record.owner, record.account, 0n, call.data, record.chain);
  } catch (e) {
    if (isInsufficientFundsError(e)) {
      return { kind: 'balance-too-small', record, trigger, facts, url, fee: e.fee, balance: e.balance };
    }
    if ((e as { name?: unknown } | null)?.name === 'GasEstimateRevertError') {
      const reason = (e as { reason?: string | null }).reason;
      return { kind: 'simulation-failed', record, trigger, facts, url, reason: reason ? `execution reverted: ${reason}` : 'execution reverted' };
    }
    throw e;
  }
  assertDirectRevokeQuote(record, quote);
  if (!quote.simulation.ok) return { kind: 'simulation-failed', record, trigger, facts, url, reason: quote.simulation.reason };
  return { kind: 'ready', record, trigger, facts, url, quote };
}

function assertDirectRevokeQuote(record: SessionRecord, quote: EvmSendQuote): void {
  if (
    !same(quote.to, record.account) ||
    quote.amount !== 0n ||
    !quote.data ||
    toHex(quote.data).toLowerCase() !== directRevokeData(record)
  ) {
    throw new Error('The quoted transaction is not this session’s revocation. Nothing was signed.');
  }
}

/**
 * Sends a ready direct revocation through `send` (in the app: signWith →
 * send.ts sendEvm, the ordinary signing and broadcast path with its pending
 * record written before the broadcast). Once the network endpoint ACCEPTED
 * the transaction (send returned its hash), the phone-held session key is
 * deleted and the record becomes 'revoking' with the transaction's hash in
 * revokeTxHash. A refused or unanswered broadcast throws before either
 * happens, so the key stays and the record is unchanged. The bundler's
 * revocation of the same permission, if any, is left as it is.
 */
export async function revokeSessionDirect(args: {
  prepared: Extract<DirectRevokeQuote, { kind: 'ready' }>;
  store: KeyValueStore;
  vault: SessionKeyVault | null;
  send: (quote: EvmSendQuote) => Promise<{ txid: string }>;
}): Promise<{ record: SessionRecord; txHash: string }> {
  const { record, quote } = args.prepared;
  assertDirectRevokeQuote(record, quote);
  const { txid } = await args.send(quote);
  if (record.keyHeld && args.vault) {
    await args.vault.remove(sessionVaultId(record.chain, record.account, record.permissionId));
  }
  const next = await updateRecord(record, { keyHeld: false, localStatus: 'revoking', revokeTxHash: txid }, args.store);
  return { record: next, txHash: txid };
}

/** A direct revocation sent and not yet settled locally ('revoking' with a transaction hash), or null. */
export function pendingDirectRevocation(record: SessionRecord): { txHash: string } | null {
  return record.localStatus === 'revoking' && record.revokeTxHash ? { txHash: record.revokeTxHash } : null;
}

/**
 * Waits for the revoking transaction (or a speed-up of it that this phone's
 * pending list holds: same nonce, recipient and call data) to be included,
 * then reads the permission back as of the including block, exactly as the
 * bundler path ends (readAtInclusionBlock with definiteSessionStatus). The
 * record becomes 'revoked' only when the transaction succeeded AND the
 * permission reads back as removed. Throws while nothing is included yet.
 *
 * Slice p33-15c: a node may answer a null receipt for a transaction it lists
 * as included (a public Sepolia node did for transactions about 32,000
 * blocks old, p33-21c), which this function read as "not included yet" for
 * ever. Now a null receipt is followed by eth_getTransactionByHash
 * (inclusion.ts, the rule of transactionInclusion): a transaction listed with a
 * block number is included with its success unknown (receipt.success null).
 * The lookup alone never makes the record 'revoked', since a reverted
 * revocation is included too: the permission's state read back decides,
 * exactly as after a successful receipt (as of that block, or at the latest
 * block when that one cannot be read in time). When it still reads as
 * installed, the record is left as it is (as after a reverted receipt).
 * A transaction the node does not know, or lists without a block, is not
 * included yet; a read that fails throws, as before. The wait and the rule
 * are the wallet's one inclusion reader (inclusion.ts waitForInclusion),
 * whose deadline is passed on to the read back.
 */
export async function finalizeSessionDirectRevoke(
  node: JsonRpcTransport,
  record: SessionRecord,
  store: KeyValueStore,
  options: { timeoutMs?: number; pollMs?: number; pendingRecords?: readonly PendingRecord[] } = {},
): Promise<{ record: SessionRecord; receipt: { txHash: string; success: boolean | null; blockNumber: bigint }; status: SessionChainStatus }> {
  if (!record.revokeTxHash) throw new Error('This session has no revoking transaction to wait for.');
  const hashes = [record.revokeTxHash.toLowerCase()];
  const group = groupForHash(nonceGroups(options.pendingRecords ?? [], record.chain, record.owner), record.revokeTxHash);
  const data = directRevokeData(record);
  for (const tx of group?.txs ?? []) {
    if (same(tx.to, record.account) && tx.data.toLowerCase() === data && !hashes.includes(tx.hash.toLowerCase())) hashes.push(tx.hash.toLowerCase());
  }
  // One wait by the wallet's inclusion rule (inclusion.ts) over every broadcast that carries the revocation; an
  // inclusion without a receipt is the answer at once, since the permission read back below decides the outcome.
  const waited = await waitForInclusion(node, hashes, {
    timeoutMs: options.timeoutMs ?? 120_000,
    pollMs: options.pollMs ?? 3_000,
    readErrors: 'throw',
    withoutReceipt: 'return',
  });
  if (waited.state !== 'included') throw new Error('The revoking transaction is not included yet.');
  const deadline = waited.deadline;
  const { hash, success, blockNumber } = waited;
  // Success or unknown: read back as of the including block. Reverted: read at 'latest', as before.
  const status =
    success !== false
      ? await readAtInclusionBlock(node, { blockNumber: `0x${blockNumber.toString(16)}` }, (n) => definiteSessionStatus(n, record), {
          // The read back waits no longer than what is left of this function's own deadline.
          notAfter: deadline,
          ...(options.pollMs !== undefined ? { pollMs: options.pollMs } : {}),
        }).catch(() => readSessionStatus(node, record))
      : await readSessionStatus(node, record);
  const next =
    success !== false && status.kind === 'revoked'
      ? await updateRecord(record, { localStatus: 'revoked', revokeTxHash: hash }, store)
      : record;
  return { record: next, receipt: { txHash: hash, success, blockNumber }, status };
}

/** The confirm's sentence about the session key for a direct revocation. */
export function directRevokeKeySentence(record: Pick<SessionRecord, 'keyHeld'>): string {
  return t(record.keyHeld ? 'sessions.direct.key.held' : 'sessions.direct.key.notHeld');
}

/** The confirm's line about this permission's earlier revocation at the bundler (answer 3), or null. */
export function directRevokeEarlierNotice(facts: Pick<DirectRevokeFacts, 'earlierRevocation'>): string | null {
  return facts.earlierRevocation ? t('sessions.direct.earlierRevocation', { hash: shortUserOpHash(facts.earlierRevocation) }) : null;
}

/**
 * Removes a session from the list (and its key from the vault). Refused
 * while the permission is active or its status cannot be read, so the
 * wallet never forgets something live that it could still revoke.
 */
export async function forgetSession(args: {
  record: SessionRecord;
  node: JsonRpcTransport;
  store: KeyValueStore;
  vault: SessionKeyVault | null;
}): Promise<void> {
  const status = await readSessionStatus(args.node, args.record);
  if (status.kind === 'active' || status.kind === 'unknown') {
    throw new Error(
      status.kind === 'active'
        ? 'This session is still active on-chain. Revoke it first.'
        : `The on-chain status could not be read (${status.reason}), so the session was kept.`,
    );
  }
  if (args.record.keyHeld && args.vault) {
    await args.vault.remove(sessionVaultId(args.record.chain, args.record.account, args.record.permissionId));
  }
  await writeRecord(null, sessionRecordKey(args.record.chain, args.record.account, args.record.permissionId), args.store);
}

// ---------------------------------------------------------------------------
// ERC-7715 over WalletConnect
// ---------------------------------------------------------------------------

/**
 * ERC-7715 "Request Permissions from Wallets" (Draft), ethereum/ERCs
 * ERCS/erc-7715.md at commit 2adc3783667334a371eab433fecbe9953dc848e2
 * (2026-01-16; the latest commit touching the file when read on
 * 2026-10-01). Method names and shapes used here, quoted from that text:
 *  - wallet_getSupportedExecutionPermissions: answered without UI by
 *    ./walletconnect.ts decideSupportedExecutionPermissions (shape and the
 *    ERC's "rulesTypes" spelling quirk are documented there).
 *  - wallet_requestExecutionPermissions, params PermissionRequest[] with
 *    { chainId, from?, to, permission: { type, isAdjustmentAllowed, data },
 *    rules?: [{ type, data }] }; the only rule type the ERC defines is
 *    "expiry" ({ timestamp }). `to` "identifies the DApp session account
 *    associated with the permission" — so for these sessions the dApp holds
 *    the session key, never the wallet.
 *  - Response: PermissionResponse = PermissionRequest & { context: Hex;
 *    dependencies: { factory, factoryData }[]; delegationManager }, where
 *    "`delegationManager` is required as defined in ERC-7710" and the
 *    permission is redeemed through the delegation manager's
 *    redeemDelegations. Kernel's permission validator is NOT an ERC-7710
 *    delegation manager (the session key signs UserOperations for the
 *    account instead), so this wallet CANNOT produce a compliant response:
 *    `delegationManager` is omitted rather than invented (a made-up
 *    address would send dApp transactions somewhere meaningless), and the
 *    Kernel facts a dApp needs are returned under KERNEL_SESSION_RESPONSE_KEY.
 *    Only dApps that understand Kernel session keys can use the result —
 *    the approval sheet says so (ERC7715_LIMITATION_NOTE).
 *  - "If the request is malformed or the wallet is unable/unwilling to
 *    grant permissions, wallet MUST return an error with a code as defined
 *    in ERC-1193" — see ERC7715_ERRORS in ./walletconnect.ts.
 * The wallet-defined permission type and the request→grant mapping are the
 * engine's (ERC7715_CALLS_PERMISSION_TYPE, grantFromErc7715Request,
 * grantToErc7715Request).
 */
export const ERC7715_LIMITATION_NOTE =
  'Only dApps that understand Kernel session keys can use this. ERC-7715 expects an ERC-7710 ' +
  '"delegation manager" in the answer; this wallet’s sessions are Kernel permissions instead (the ' +
  'dApp’s key signs operations for your account), so that field is left out and the dApp receives ' +
  'the Kernel permission details instead.';

/** Namespaced Kernel facts added to the response (see the comment above). */
export const KERNEL_SESSION_RESPONSE_KEY = 'shiba-wallet:kernelPermission';

/**
 * Narrows a dApp's grant when it allowed adjustment (isAdjustmentAllowed
 * true): calls can be dropped and the expiry shortened, never widened.
 * Dropping calls keeps each remaining call with its own rules, and the fee
 * budget is kept, so narrowing cannot break the engine's minimum terms for
 * a dApp's grant; the result is still checked against them
 * (assertErc7715MinimumTerms, slice p31-2), without the expiry rule, which
 * the original passed when it was requested and which a shorter expiry
 * cannot break.
 */
export function narrowGrant(
  original: SessionKeyGrant,
  options: { keep: readonly boolean[]; validUntil: number },
): SessionKeyGrant {
  if (options.keep.length !== original.calls.length) throw new Error('One keep flag per allowed call is required.');
  const calls = original.calls.filter((_, i) => options.keep[i]);
  if (calls.length === 0) throw new Error('Keep at least one allowed call, or decline the request.');
  if (options.validUntil > original.validUntil) throw new Error('The expiry can only be shortened.');
  const narrowed = { ...original, calls, validUntil: options.validUntil };
  assertErc7715MinimumTerms(narrowed, { now: null });
  return narrowed;
}

/**
 * Slice p31-2: the fee budget above which the review of a dApp's grant
 * warns, in gas: the budget is compared with this many gas units at the fee
 * per gas the install was quoted at. 36,000,000 is what the scheduled
 * templates' default would give ten recurring swaps: defaultFeeBudgetWei
 * (./subscriptions.ts) is operations × the gas allowance of one operation ×
 * the fee × 2, and the larger of the two allowances is DCA_SWAP_GAS_ALLOWANCE
 * (./dca.ts, 1,800,000 gas), so 10 × 1,800,000 × 2. The number ten is a
 * judgement. Measured in gas, not in wei, because the templates' defaults
 * follow the fee: the test networks' fees recorded in this repository range
 * from about 58 wei per gas (docs/PERSONAL_AGENT_THREATS.md section 13 item
 * 4) to about 2.31 gwei (dca.ts, DCA_SWAP_GAS_ALLOWANCE's comment), so no
 * fixed amount in wei would mean the same thing on both days.
 */
export const ERC7715_FEE_BUDGET_WARNING_GAS = 36_000_000n;

/**
 * The lines the review of a grant requested by a dApp (ERC-7715) adds below
 * the grant itself, in this order (slice p31-2):
 *  - always: the grant does not limit the total amount (the Chairperson's
 *    decision on requirement 1, AGENTS.md "Key decisions": the wallet says
 *    on screen what a grant does not limit). Each cap applies to one call,
 *    and one operation may hold several allowed calls, each up to its cap
 *    (docs/PERSONAL_AGENT_THREATS.md sections 7.5 and 12 item 1);
 *  - for each allowed token-moving call that has only one of the two rules
 *    the engine recognises (classifyErc7715TokenCall), what the missing rule
 *    leaves open; a call with neither never gets here, because the engine
 *    refuses the request;
 *  - when the fee per gas is known and the fee budget is above
 *    ERC7715_FEE_BUDGET_WARNING_GAS at that fee, that the budget is large.
 * Not for the manual form or the scheduled templates, which have their own
 * reviews.
 */
export function erc7715ReviewWarnings(
  grant: SessionKeyGrant,
  context: { symbol: string; maxFeePerGas: bigint | null },
): string[] {
  const lines = [t('wc.perm.totalNotLimited')];
  grant.calls.forEach((call, i) => {
    const terms = classifyErc7715TokenCall(call);
    if (!terms || (terms.counterpartyFixed && terms.amountCapped)) return;
    const params = { n: i + 1, fn: terms.fn.signature };
    if (terms.fn.amountOffset === null) {
      // setApprovalForAll fixes an operator; the NFT safe transfers without
      // an amount a rule can cap (slice p31-2b) fix a recipient.
      if (terms.counterpartyFixed) {
        lines.push(t(terms.fn.counterparty === 'operator' ? 'wc.perm.operatorOnly' : 'wc.perm.recipientNoAmount', params));
      }
    } else if (terms.counterpartyFixed) {
      lines.push(t('wc.perm.counterpartyOnly', params));
    } else if (terms.amountCapped) {
      lines.push(t('wc.perm.amountOnly', params));
    }
  });
  if (context.maxFeePerGas !== null && context.maxFeePerGas > 0n && grant.gasBudgetWei !== undefined) {
    const limit = ERC7715_FEE_BUDGET_WARNING_GAS * context.maxFeePerGas;
    if (grant.gasBudgetWei > limit) {
      lines.push(
        t('wc.perm.largeFeeBudget', {
          amount: formatUnits(grant.gasBudgetWei, 18, 18),
          limit: formatUnits(limit, 18, 18),
          symbol: context.symbol,
        }),
      );
    }
  }
  return lines;
}

/**
 * The answer to wallet_requestExecutionPermissions once the install is
 * confirmed on-chain: the request as granted (chainId, from = the Kernel
 * account, to = the dApp's session key, the wallet permission type with the
 * granted calls, the expiry rule — via the engine's grantToErc7715Request),
 * context = the permission's Kernel validation id, dependencies = [] (the
 * account is deployed; sessions are refused otherwise), NO
 * delegationManager (see above), plus the Kernel details.
 */
export function buildErc7715Response(
  record: SessionRecord,
  options: { isAdjustmentAllowed: boolean; installTransactionHash: string | null },
): Record<string, unknown> {
  const grant = parseSessionKeyGrant(record.grant);
  const granted: Erc7715PermissionRequest = grantToErc7715Request(grant, {
    chainId: eip155Decimal(record.chain),
    account: record.account,
    isAdjustmentAllowed: options.isAdjustmentAllowed,
  });
  return {
    ...granted,
    context: toHex(permissionValidationId(record.permissionId)),
    dependencies: [],
    [KERNEL_SESSION_RESPONSE_KEY]: {
      account: record.account,
      kernelVersion: '0.3.3',
      entryPoint: ENTRYPOINT_V07,
      permissionId: record.permissionId,
      validationId: toHex(permissionValidationId(record.permissionId)),
      nonceKey: '0x' + sessionNonceKey(record.permissionId).toString(16),
      signerModule: KERNEL_PERMISSION_MODULES.ecdsaSigner,
      signatureFormat: '0xff || 65-byte EIP-191 signature of the userOpHash by the session key',
      installUserOpHash: record.installUserOpHash,
      installTransactionHash: options.installTransactionHash,
    },
  };
}
