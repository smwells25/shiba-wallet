import {
  AsyncStorage,
  PRIMARY_STORE_PROFILE,
  profileBoundStore,
  readStoreItem,
  storeProfileOf,
  writeStoreItem,
  STORE_KEYS,
} from './store-keys.ts';
import type { DerivedAccount } from '@shiba-wallet/core';
import { toChecksumAddress } from '@shiba-wallet/core';
import {
  BundlerClient,
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  NodeClient,
  SmartAccountClient,
  KERNEL_V3_3_7702_DELEGATE,
  KERNEL_MULTISIG_VALIDATOR,
  MULTISIG_ERC1271_REFUSAL,
  PERMIT_DEADLINE_MAX,
  TokenGasChargeAboveLimitError,
  createCirclePaymasterTransport,
  createErc7677TokenPaymasterTransport,
  createKernel7702AccountSpec,
  createKernelAccountSpec,
  createKernelMultisigSpec,
  createSimpleAccountSpec,
  decodeUint256,
  kernelRecoveredAccountSpec,
  encodeErc20BalanceOf,
  encodeErc20Transfer,
  encodeFunctionCall,
  erc7677TokenApproveCall,
  httpTransport,
  readDelegationStatus,
  requiredPrefund,
  signHashForSmartAccount,
  signedGasLimits,
  toBytes,
  toHex,
  verifyKernelDeployment,
  type Call,
  type GasEstimate,
  type GasEstimateSource,
  type GasPaddingPct,
  type JsonRpcTransport,
  type MultisigApproval,
  type MultisigConfig,
  type PermitRequest,
  type PreCheckedGasEstimate,
  type SignedEip7702Authorization,
  type SmartAccountSignature,
  type SmartAccountSpec,
  type UserOperation,
} from '@shiba-wallet/chains-evm';
// Explicit .ts extensions: this module is imported by scripts/check-aa.mjs
// under Node's type stripping, which resolves relative specifiers literally.
import {
  EVM_CHAIN_ID,
  MAX_ESTIMATE_VALUE_WEI,
  maxAdjustmentReason,
  validateRecipient,
  type LastMaxResult,
  type MaxAdjustmentReason,
} from './send.ts';
import { formatUnits } from './balances.ts';
import type { KeyValueStore } from './tokens.ts';
import { isMultisigAccountId, smartAccountSaltFor } from './account-ids.ts';
import { assertSecureEndpointUrl } from '../config/endpoint-url.ts';
import { describeEndpointAccessRefusal } from '../config/endpoint-probe.ts';
import {
  assertWalletDelegate,
  invalidateAccountDelegation,
  kernelDelegateMissingMessage,
  readWalletDelegateDeployed,
} from './delegation.ts';
import {
  FeatureNotAllowedError,
  assertFeatureAllowed,
  eip155Caip2,
  isFeatureAllowed,
  type FeatureId,
} from '../config/readiness.ts';
import { evmProfileByCaip2, isBuiltInEvmChain } from '../config/evm-chain.ts';
import { networkDefaultFor } from '../config/defaults.ts';
import { PREVIEW_AA_NOTE } from './simulation.ts';
import { suggestFeesRetryingOnce } from './fee-read.ts';
// broadcast-outcome.ts imports only the engine and pending-transactions.ts
// (which imports only types from this module), so no cycle.
import {
  BroadcastOutcomeUnknownError,
  broadcastOutcomeReasonOf,
  describeBroadcastOutcome,
  isBroadcastOutcomeUnknown,
  lookUpOnceAfterError,
} from './broadcast-outcome.ts';
// A leaf module (no imports): the before-broadcast spending count.
import {
  countSpendBeforeBroadcast,
  releaseSpendAfterRefusal,
  spendAccepted,
  type BroadcastSpend,
  type BroadcastSpendStates,
} from './broadcast-spend.ts';
import { t } from '../i18n/index.ts';
// Slice p29-G: the pure lane rules (./lanes.ts imports only a constant and
// types from ./pending-transactions.ts, which imports only types from here).
import {
  MAX_WAITING_PER_ACCOUNT,
  NO_RESERVATION,
  ROOT_LANE_KEY,
  allocateRootLane,
  availableAfterReservation,
  followRootLane,
  laneEligible,
  laneKeyOfNonce,
  laneRecordState,
  laneVerdict,
  nextLaneRead,
  recordIsOnLane,
  recordLaneNonce,
  revocationMustFollow,
  rootLaneClass,
  sequenceOfNonce,
  stateOccupiesLane,
  sumReservations,
  type LaneAllocation,
  type LaneId,
  type LaneReads,
  type LaneRecordState,
  type LaneReservation,
  type LaneVerdict,
  type RootLaneClass,
} from './lanes.ts';
import type { PendingUserOpRecord } from './pending-transactions.ts';
// Slice p33-13b: a module with no app imports of its own (only a type from
// here), so no cycle.
import { bundlerKeyFor, rememberStatedFeeMinimum, type StatedFeeMinimumScope } from './stated-fee-minimum.ts';
// Slice p33-13c: a module with no imports at all.
import { zeroDevPimlicoRouteUrl } from './zerodev-provider-route.ts';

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

const AA_CONFIG_KEY = STORE_KEYS.aaConfig.name;

/** Builds a JSON-RPC transport for a URL; injectable for offline tests. */
export type TransportFactory = (url: string) => JsonRpcTransport;

/** The factory-deployed smart-account implementations configurable per chain. */
export type AaFactoryAccountType = 'simple' | 'kernel-v3.3';

/**
 * Every smart-account type a bundle can carry: the per-chain factory types,
 * plus 'kernel-7702' for an owner upgraded through the EIP-7702 flow, plus
 * 'kernel-multisig' (feature 24, phase 17 item 1) for a k-of-n account built
 * only by createMultisigAaClient — never from the per-chain configuration,
 * so WalletConnect, the in-app browser, session keys, guardians, passkeys and
 * every other path that builds its bundle with createAaClientFromConfig can
 * never produce one.
 */
export type AaAccountType = AaFactoryAccountType | 'kernel-7702' | 'kernel-multisig';

/** The per-chain choices offered in Settings (kernel-7702 is per account, not here). */
export const AA_ACCOUNT_TYPES: readonly AaFactoryAccountType[] = ['simple', 'kernel-v3.3'];

/** Plain names for the account types (Settings, confirm screens, WC sheet). */
export function aaAccountTypeLabel(type: AaAccountType): string {
  if (type === 'kernel-7702') return 'Kernel v3.3 via EIP-7702 (your own address)';
  if (type === 'kernel-multisig') return 'Kernel v3.3 multi-signature account (transactions only)';
  return type === 'kernel-v3.3' ? 'Kernel v3.3 (ERC-7579)' : 'SimpleAccount (v0.7 sample)';
}

/**
 * True when the account type can sign messages for dApps (ERC-1271). False
 * for 'kernel-multisig' on purpose: the deployed weighted validator accepts
 * a message signature from fewer co-signers than an operation needs
 * (docs/MULTISIG.md section 4), so the wallet never signs messages for a
 * multi-signature account (MULTISIG_ERC1271_REFUSAL).
 */
export function aaAccountTypeSignsMessages(type: AaAccountType): boolean {
  return type === 'kernel-v3.3' || type === 'kernel-7702';
}

/**
 * The pinned Kernel v3.3 deployment the Settings editor pre-fills, taken
 * from the engine's KERNEL_V3_3 constants (the same addresses on Ethereum
 * mainnet, Sepolia and Base Sepolia; see packages/chains-evm/src/
 * kernel-account.ts for their sources and the read-only on-chain
 * confirmation, and config/evm-chain.ts EVM_BASE_SEPOLIA for the Base
 * Sepolia checks of 2026-10-03). Saving still runs verifyKernelDeployment
 * against the configured RPC endpoint.
 */
export const KERNEL_PREFILL = {
  factory: KERNEL_V3_3.factory,
  metaFactory: KERNEL_V3_3.metaFactory,
  implementation: KERNEL_V3_3.implementation,
  ecdsaValidator: KERNEL_V3_3.ecdsaValidator,
  accountId: KERNEL_V3_3.accountId,
} as const;

/**
 * Plain-language note about the observed bundler behavior (Settings and the
 * Kernel deployment error). Kept as one constant so every surface says the
 * same thing.
 */
export const KERNEL_BUNDLER_NOTE =
  "Alchemy's bundler currently rejects Kernel DEPLOYMENT operations (ERC-7562 " +
  'rules on CREATE2 use and unstaked factories) while accepting operations from ' +
  'Kernel accounts that are already deployed. With that bundler, the first ' +
  'operation of a new Kernel account (the one that deploys it) may fail until a ' +
  'bundler that accepts Kernel deployments is configured. The bundler’s error ' +
  'is shown exactly as it was returned.';

/**
 * Persisted AA configuration for one chain. A non-null bundlerUrl/factory
 * implies the corresponding verification passed at save time — the setters
 * below refuse to persist anything that fails verification, so "configured"
 * and "verified" are the same state by construction.
 */
export interface AaChainConfig {
  bundlerUrl: string | null;
  /** ISO timestamp of the successful eth_supportedEntryPoints check. */
  bundlerVerifiedAt: string | null;
  /**
   * The chain id (decimal) the bundler reported through eth_chainId when it
   * was saved (verifyAaBundlerChain). Null for a bundler saved before that
   * check existed (phase 11 item 5): Settings then does not claim it ran.
   */
  bundlerChainIdVerified: string | null;
  /**
   * Which implementation `factory` deploys. Configurations saved before
   * account types existed have no stored type and read as 'simple'.
   */
  accountType: AaFactoryAccountType;
  /**
   * EIP-55 checksummed factory: the SimpleAccountFactory ('simple') or the
   * KernelFactory, i.e. the CREATE2 deployer ('kernel-v3.3').
   */
  factory: string | null;
  /**
   * The account implementation behind the verified factory:
   * accountImplementation() for 'simple', factory.implementation() for
   * 'kernel-v3.3'.
   */
  factoryImplementation: string | null;
  /** Kernel only: the staked meta factory (FactoryStaker) used as op factory. */
  kernelMetaFactory: string | null;
  /** Kernel only: the ECDSA validator module installed as root validator. */
  kernelValidator: string | null;
  /** Kernel only: accountId() reported by the implementation at save time. */
  kernelAccountId: string | null;
  /** ISO timestamp of the successful on-chain factory verification. */
  factoryVerifiedAt: string | null;
  /** ERC-7677 paymaster endpoint; null means the account pays its gas. */
  paymasterUrl: string | null;
  /** Opaque vendor context as a JSON string ('' stored as null). */
  paymasterContext: string | null;
  /** ISO timestamp of the successful pm_getPaymasterStubData probe. */
  paymasterVerifiedAt: string | null;
  /**
   * Non-null when a bundler URL is stored but fails the https rule on read
   * (../config/endpoint-url.ts): the reason, for Settings' status line. The
   * stored URL is then NOT used (`bundlerUrl` reads as null, so the chain
   * counts as not configured) and stays stored until the user clears it.
   */
  bundlerUrlIgnoredReason: string | null;
  /** The same for the paymaster URL (`paymasterUrl` then reads as null). */
  paymasterUrlIgnoredReason: string | null;
  /**
   * Owner EOAs (EIP-55, as derived) whose smart-account sends on this chain
   * use 'kernel-7702' — written only by the "Upgrade this account" flow
   * (setAccountEip7702). Independent of the factory fields above, which
   * stay as they were and apply again when an owner is removed.
   */
  eip7702Owners: string[];
  /**
   * Recovered Kernel v3.3 accounts (phase 8 item 4), one per owner EOA:
   * smart-account sends by `owner` on this chain use `account` through the
   * engine's kernelRecoveredAccountSpec. Written only by ./recovery.ts
   * (setRecoveredAccount) after an on-chain ownership check. Configurations
   * saved before this field existed read as an empty list.
   */
  recoveredAccounts: RecoveredAccountLink[];
  /**
   * The CAIP-2 id this configuration was read for. Set by getAaConfig and
   * by every function here that returns a configuration; never read from
   * storage. isAaConfigured uses it for the mainnet readiness gate
   * (config/readiness.ts), and a configuration without it (null, e.g. one
   * built by hand) counts as gated.
   */
  chain: string | null;
}

/** One recovered account attached to one of the wallet's owner EOAs. */
export interface RecoveredAccountLink {
  /** The wallet's owner EOA (EIP-55). */
  owner: string;
  /** The recovered Kernel account (EIP-55); not derivable from the seed. */
  account: string;
  /** ISO timestamp of the attachment. */
  attachedAt: string;
}

const EMPTY_CONFIG: AaChainConfig = {
  bundlerUrl: null,
  bundlerVerifiedAt: null,
  bundlerChainIdVerified: null,
  accountType: 'simple',
  factory: null,
  factoryImplementation: null,
  kernelMetaFactory: null,
  kernelValidator: null,
  kernelAccountId: null,
  factoryVerifiedAt: null,
  paymasterUrl: null,
  paymasterContext: null,
  paymasterVerifiedAt: null,
  bundlerUrlIgnoredReason: null,
  paymasterUrlIgnoredReason: null,
  eip7702Owners: [],
  recoveredAccounts: [],
  chain: null,
};

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

function normalizeRecoveredLinks(value: unknown): RecoveredAccountLink[] {
  if (!Array.isArray(value)) return [];
  const out: RecoveredAccountLink[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.owner !== 'string' || !ADDRESS_PATTERN.test(e.owner)) continue;
    if (typeof e.account !== 'string' || !ADDRESS_PATTERN.test(e.account)) continue;
    // One link per owner; a later duplicate is dropped.
    if (out.some((l) => l.owner.toLowerCase() === (e.owner as string).toLowerCase())) continue;
    out.push({
      owner: toChecksumAddress(toBytes(e.owner.toLowerCase())),
      account: toChecksumAddress(toBytes(e.account.toLowerCase())),
      attachedAt: typeof e.attachedAt === 'string' ? e.attachedAt : '',
    });
  }
  return out;
}

type ConfigMap = Record<string, Partial<AaChainConfig>>;

/**
 * The fields of a chain's entry that are DEVICE settings, not wallet data:
 * the bundler and paymaster endpoints, the factory and their verification
 * records. They hold no address of the wallet's own accounts. Every other
 * stored field (eip7702Owners, recoveredAccounts, and anything unknown) is
 * per wallet.
 *
 * Duress wallet (docs/DURESS_WALLET.md section 5.2): the record is declared
 * 'wallet' in the storage seam, so a second profile (the decoy) has its own
 * copy and never sees the real wallet's EIP-7702 owners or recovered
 * accounts. The endpoint fields, however, are read from and written to the
 * PRIMARY profile's copy whichever profile is active, so the decoy shows the
 * same bundler, factory and paymaster rows as the real wallet (a decoy that
 * started with no bundler configured would look different), and a change
 * made in either wallet applies to both, as for the other device settings.
 * For the primary profile both halves are the same record, so what it
 * stores is byte for byte what it stored before.
 */
export const AA_ENDPOINT_FIELDS = [
  'bundlerUrl',
  'bundlerVerifiedAt',
  'bundlerChainIdVerified',
  'accountType',
  'factory',
  'factoryImplementation',
  'kernelMetaFactory',
  'kernelValidator',
  'kernelAccountId',
  'factoryVerifiedAt',
  'paymasterUrl',
  'paymasterContext',
  'paymasterVerifiedAt',
] as const;

const ENDPOINT_FIELD_SET: ReadonlySet<string> = new Set(AA_ENDPOINT_FIELDS);

/** Refusal when another profile cannot read the shared settings it would write back. */
export const AA_SHARED_SETTINGS_UNREADABLE =
  'The smart-account settings stored on this phone could not be read, so nothing was saved.';

function splitEntry(entry: Partial<AaChainConfig> | undefined): { endpoints: Record<string, unknown>; wallet: Record<string, unknown> } {
  const endpoints: Record<string, unknown> = {};
  const wallet: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(entry ?? {})) {
    if (ENDPOINT_FIELD_SET.has(k)) endpoints[k] = v;
    else wallet[k] = v;
  }
  return { endpoints, wallet };
}

/** Parses one stored copy; 'unreadable' for corrupt JSON, a wrong shape or a failed read. */
async function readConfigMap(store: KeyValueStore): Promise<ConfigMap | 'unreadable'> {
  try {
    const raw = await readStoreItem(store, AA_CONFIG_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as ConfigMap;
    }
    return 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/**
 * The primary profile's copy of the record when `store` addresses another
 * profile (where the shared endpoint fields live), else null.
 */
function sharedSettingsStore(store: KeyValueStore): KeyValueStore | null {
  return storeProfileOf(store).keyPrefix === null ? null : profileBoundStore(store, PRIMARY_STORE_PROFILE);
}

async function loadConfigMap(store: KeyValueStore): Promise<ConfigMap> {
  // Corrupt JSON or unavailable storage: behave as unconfigured rather than
  // break Settings or the send flow (same discipline as networks.ts).
  const own = await readConfigMap(store);
  const ownMap = own === 'unreadable' ? {} : own;
  const shared = sharedSettingsStore(store);
  if (!shared) return ownMap;
  const primary = await readConfigMap(shared);
  const primaryMap = primary === 'unreadable' ? {} : primary;
  const merged: ConfigMap = {};
  for (const chain of new Set([...Object.keys(primaryMap), ...Object.keys(ownMap)])) {
    const entry = { ...splitEntry(primaryMap[chain]).endpoints, ...splitEntry(ownMap[chain]).wallet };
    if (Object.keys(entry).length > 0) merged[chain] = entry as Partial<AaChainConfig>;
  }
  return merged;
}

async function saveConfigMap(map: ConfigMap, store: KeyValueStore): Promise<void> {
  const shared = sharedSettingsStore(store);
  if (!shared) {
    await writeStoreItem(store, AA_CONFIG_KEY, JSON.stringify(map));
    notifyAaConfigChanged();
    return;
  }
  // Another profile: its own copy keeps only the per-wallet fields, and the
  // endpoint fields go to the primary copy, whose per-wallet fields (the real
  // wallet's accounts) are written back unchanged. A primary copy that cannot
  // be read is never overwritten (that would lose the real wallet's links).
  const primary = await readConfigMap(shared);
  if (primary === 'unreadable') throw new Error(AA_SHARED_SETTINGS_UNREADABLE);
  const nextPrimary: ConfigMap = {};
  const nextOwn: ConfigMap = {};
  for (const chain of new Set([...Object.keys(primary), ...Object.keys(map)])) {
    const { endpoints, wallet } = splitEntry(map[chain]);
    // The primary entry in its stored key order: its own per-wallet fields
    // as they are, the endpoint fields as the decoy left them (so an
    // unchanged entry is written back byte for byte, i.e. not at all).
    const p: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(primary[chain] ?? {})) {
      if (!ENDPOINT_FIELD_SET.has(k)) p[k] = v;
      else if (k in endpoints) p[k] = endpoints[k];
    }
    for (const [k, v] of Object.entries(endpoints)) if (!(k in p)) p[k] = v;
    if (Object.keys(p).length > 0 || chain in primary) nextPrimary[chain] = p as Partial<AaChainConfig>;
    if (chain in map) nextOwn[chain] = wallet as Partial<AaChainConfig>;
  }
  const primaryText = JSON.stringify(nextPrimary);
  if (primaryText !== JSON.stringify(primary)) await writeStoreItem(shared, AA_CONFIG_KEY, primaryText);
  await writeStoreItem(store, AA_CONFIG_KEY, JSON.stringify(nextOwn));
  notifyAaConfigChanged();
}

export type AaConfigChangedListener = () => void;

const configChangedListeners = new Set<AaConfigChangedListener>();

/**
 * Subscribes to writes of the smart-account configuration. Every setter and
 * clear function in this module persists through saveConfigMap, which calls
 * the listeners after the write succeeded (a refused save writes nothing
 * and notifies nobody). Used by the Home eligibility hooks so the Sessions,
 * Guardians and Passkey links appear or disappear without a relaunch.
 * Returns the unsubscribe function.
 */
export function addAaConfigChangedListener(listener: AaConfigChangedListener): () => void {
  configChangedListeners.add(listener);
  return () => {
    configChangedListeners.delete(listener);
  };
}

/** Best-effort fan-out: a failing listener never affects the saved configuration. */
function notifyAaConfigChanged(): void {
  for (const listener of [...configChangedListeners]) {
    try {
      listener();
    } catch {
      // Listeners only refresh displays; the configuration is already saved.
    }
  }
}

/**
 * Applies the https rule to a stored endpoint URL. Values saved before the
 * rule existed (dev/emulator installs only) may be plain http://; those are
 * reported as ignored rather than used or silently deleted. The setters
 * below write back the RAW stored entry (`...map[chainId]`), never this
 * normalized view, so an ignored URL stays stored until a Clear.
 */
function checkStoredUrl(stored: string | null): { url: string | null; ignoredReason: string | null } {
  if (stored === null) return { url: null, ignoredReason: null };
  try {
    assertSecureEndpointUrl(stored);
    return { url: stored, ignoredReason: null };
  } catch (e) {
    return { url: null, ignoredReason: e instanceof Error ? e.message : String(e) };
  }
}

function normalizeEntry(entry: Partial<AaChainConfig> | undefined, chain: string): AaChainConfig {
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
  const bundler = checkStoredUrl(str(entry?.bundlerUrl));
  const bundlerUrl = bundler.url;
  const factory = str(entry?.factory);
  const paymaster = checkStoredUrl(str(entry?.paymasterUrl));
  const paymasterUrl = paymaster.url;
  const accountType: AaFactoryAccountType =
    factory !== null && entry?.accountType === 'kernel-v3.3' ? 'kernel-v3.3' : 'simple';
  const owners = Array.isArray(entry?.eip7702Owners)
    ? (entry.eip7702Owners as unknown[]).filter(
        (a): a is string => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a),
      )
    : [];
  const kernel = accountType === 'kernel-v3.3';
  return {
    bundlerUrl,
    bundlerVerifiedAt: bundlerUrl ? str(entry?.bundlerVerifiedAt) : null,
    bundlerChainIdVerified:
      bundlerUrl && typeof entry?.bundlerChainIdVerified === 'string' && /^[0-9]+$/.test(entry.bundlerChainIdVerified)
        ? entry.bundlerChainIdVerified
        : null,
    accountType,
    factory,
    factoryImplementation: factory ? str(entry?.factoryImplementation) : null,
    kernelMetaFactory: kernel ? str(entry?.kernelMetaFactory) : null,
    kernelValidator: kernel ? str(entry?.kernelValidator) : null,
    kernelAccountId: kernel ? str(entry?.kernelAccountId) : null,
    factoryVerifiedAt: factory ? str(entry?.factoryVerifiedAt) : null,
    paymasterUrl,
    paymasterContext: paymasterUrl ? str(entry?.paymasterContext) : null,
    paymasterVerifiedAt: paymasterUrl ? str(entry?.paymasterVerifiedAt) : null,
    bundlerUrlIgnoredReason: bundler.ignoredReason,
    paymasterUrlIgnoredReason: paymaster.ignoredReason,
    eip7702Owners: owners,
    recoveredAccounts: normalizeRecoveredLinks(entry?.recoveredAccounts),
    chain,
  };
}

/**
 * Deletes the stored smart-account configuration of ONE chain (bundler,
 * factory, paymaster, and the EIP-7702 and recovered-account links kept
 * for that chain) when a network the user added is removed (feature 33,
 * wallet/custom-networks.ts). Every other chain's entry is written back
 * exactly as stored. Refuses a built-in chain. Returns true when an entry
 * existed. Nothing on-chain changes.
 */
export async function forgetAaConfigForChain(
  chainId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<boolean> {
  if (isBuiltInEvmChain(chainId)) {
    throw new Error(`The smart-account settings of a built-in network are never deleted (${chainId}).`);
  }
  const map = await loadConfigMap(store);
  if (!(chainId in map)) return false;
  delete map[chainId];
  await saveConfigMap(map, store);
  return true;
}

/**
 * The Kernel v3.3 factory the Settings editor pre-fills on a chain: the
 * engine's pinned KERNEL_V3_3 factory where the profile records that the
 * deployment was checked on that chain (config/evm-chain.ts
 * kernelV33Verified — every built-in profile), and null elsewhere — a
 * network the user added (feature 33) gets no pre-fill: the user pastes a
 * factory and setAaKernelFactory runs the same on-chain checks before
 * anything is saved (docs/AA_STACK.md's verify-before-save procedure).
 */
export function aaKernelPrefillFor(chainId: string): string | null {
  return evmProfileByCaip2(chainId)?.kernelV33Verified === true ? KERNEL_PREFILL.factory : null;
}

/** The stored AA configuration for one chain (empty defaults when unset). */
export async function getAaConfig(
  chainId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<AaChainConfig> {
  const map = await loadConfigMap(store);
  return normalizeEntry(map[chainId], chainId) ?? { ...EMPTY_CONFIG, chain: chainId };
}

/** True when `owner` was upgraded (EIP-7702) for smart-account sends on this chain. */
export function isEip7702Owner(config: AaChainConfig, owner: string | null | undefined): boolean {
  if (!owner) return false;
  const lower = owner.toLowerCase();
  return config.eip7702Owners.some((a) => a.toLowerCase() === lower);
}

/**
 * The account type a smart-account send by `owner` uses on this chain:
 * 'kernel-7702' for an upgraded owner, else the chain's factory type.
 */
export function effectiveAaAccountType(
  config: AaChainConfig,
  owner?: string | null,
): AaAccountType {
  if (isEip7702Owner(config, owner)) return 'kernel-7702';
  if (recoveredAccountFor(config, owner)) return 'kernel-v3.3';
  return config.accountType;
}

/**
 * The recovered Kernel account attached to `owner` on this chain (phase 8
 * item 4), or null. Tolerates configurations without the field.
 */
export function recoveredAccountFor(config: AaChainConfig, owner: string | null | undefined): string | null {
  if (!owner) return null;
  const lower = owner.toLowerCase();
  return (config.recoveredAccounts ?? []).find((l) => l.owner.toLowerCase() === lower)?.account ?? null;
}

/**
 * True when the account type is allowed on the configuration's network by
 * the mainnet readiness table (config/readiness.ts) AND both endpoints are
 * configured (and therefore verified). A
 * Kernel configuration additionally needs its validator on record (always
 * written together with the factory by setAaKernelFactory). For an owner
 * upgraded with EIP-7702, or one with an attached recovered account, only
 * the bundler is needed (there is no factory involved).
 */
export function isAaConfigured(config: AaChainConfig, owner?: string | null): boolean {
  // Mainnet readiness (phase 9 item 6): on a network where this account
  // type is not allowed, the smart account reads as unavailable, so the
  // send, swap and WalletConnect screens (and the eligibility hooks behind
  // the Home links) hide their smart-account options without any change of
  // their own.
  if (aaReadinessBlock(config.chain, effectiveAaAccountType(config, owner)) !== null) return false;
  return hasCompleteAaSettings(config, owner);
}

/**
 * The settings half of isAaConfigured, WITHOUT the readiness gate. Used by
 * createAaClientFromConfig, so a configuration stored before the gate
 * existed can still build a client for the undo paths (revoking a session
 * key, removing a passkey or guardians, vetoing), which are never gated.
 * Every path that starts a gated feature checks readiness itself.
 */
export function hasCompleteAaSettings(config: AaChainConfig, owner?: string | null): boolean {
  if (isEip7702Owner(config, owner)) return config.bundlerUrl !== null;
  if (recoveredAccountFor(config, owner)) return config.bundlerUrl !== null;
  if (config.bundlerUrl === null || config.factory === null) return false;
  if (config.accountType === 'kernel-v3.3') return config.kernelValidator !== null;
  return true;
}

/** The readiness features (config/readiness.ts) a smart-account type relies on. */
export function aaTypeFeatures(type: AaAccountType): FeatureId[] {
  if (type === 'simple') return ['simple-account'];
  if (type === 'kernel-multisig') return ['multisig', 'kernel-smart-account'];
  if (type === 'kernel-7702') return ['kernel-smart-account', 'eip7702-upgrade'];
  return ['kernel-smart-account'];
}

/**
 * The first readiness feature that keeps `type` from being used on `chain`,
 * or null when it is allowed there. A null chain (a configuration that did
 * not come from getAaConfig) is treated as gated.
 */
export function aaReadinessBlock(chain: string | null, type: AaAccountType): FeatureId | null {
  for (const feature of aaTypeFeatures(type)) {
    if (chain === null || !isFeatureAllowed(feature, chain)) return feature;
  }
  return null;
}

/**
 * Throws the readiness refusal when no smart-account type at all may be
 * used on `chain` (the bundler setting serves every type).
 */
function assertAnyAaTypeAllowed(chain: string): void {
  if (!isFeatureAllowed('kernel-smart-account', chain) && !isFeatureAllowed('simple-account', chain)) {
    throw new FeatureNotAllowedError('kernel-smart-account');
  }
}

/** Numeric EIP-155 chain id of a CAIP-2 'eip155:<n>' id; throws otherwise. */
export function eip155ChainIdOf(caip2: string): bigint {
  const match = /^eip155:([1-9][0-9]*)$/.exec(caip2);
  if (!match) throw new Error(`Not an EVM chain id: ${caip2}`);
  return BigInt(match[1]!);
}

// ---------------------------------------------------------------------------
// Verification (the exact checks from scripts/testnet/aa-smoke.mjs and
// docs/AA_STACK.md, steps 1–2 of the factory procedure)
// ---------------------------------------------------------------------------

function wordToAddress(word: unknown): string {
  if (typeof word !== 'string') throw new Error(`expected 32-byte word, got ${String(word)}`);
  const bytes = toBytes(word);
  if (bytes.length !== 32) throw new Error(`expected 32-byte word, got ${word}`);
  return toChecksumAddress(bytes.slice(12));
}

async function ethCall(node: JsonRpcTransport, to: string, data: Uint8Array): Promise<unknown> {
  return node('eth_call', [
    { to, data: '0x' + [...data].map((b) => b.toString(16).padStart(2, '0')).join('') },
    'latest',
  ]);
}

export interface FactoryVerification {
  /** Checksummed accountImplementation() address (has code, EP verified). */
  implementation: string;
}

/**
 * On-chain SimpleAccountFactory verification, byte-for-byte the checks in
 * scripts/testnet/aa-smoke.mjs verifyFactory():
 *   1. eth_getCode on the factory must return non-empty code;
 *   2. accountImplementation() must return an address that has code;
 *   3. entryPoint() on that implementation must equal ENTRYPOINT_V07.
 * Throws with a specific message on the first failing check.
 */
export async function verifyAaFactory(
  node: JsonRpcTransport,
  factory: string,
): Promise<FactoryVerification> {
  const factoryCode = (await node('eth_getCode', [factory, 'latest'])) as string;
  if (!factoryCode || factoryCode === '0x') {
    throw new Error(`Factory ${factory} has no code on this chain`);
  }
  const implWord = await ethCall(node, factory, encodeFunctionCall('accountImplementation()', []));
  const implementation = wordToAddress(implWord);
  const implCode = (await node('eth_getCode', [implementation, 'latest'])) as string;
  if (!implCode || implCode === '0x') {
    throw new Error(`accountImplementation() ${implementation} has no code`);
  }
  const entryPointWord = await ethCall(node, implementation, encodeFunctionCall('entryPoint()', []));
  const entryPoint = wordToAddress(entryPointWord);
  if (entryPoint.toLowerCase() !== ENTRYPOINT_V07.toLowerCase()) {
    throw new Error(
      `Implementation's entryPoint() is ${entryPoint}, expected v0.7 ${ENTRYPOINT_V07}`,
    );
  }
  return { implementation };
}

/**
 * Display form of a stored endpoint URL. Bundler, paymaster and indexer
 * URLs usually embed the user's API key in the path or query, so Settings
 * shows only the scheme and host plus an elision for anything after it;
 * the stored value is untouched. Non-URL values (addresses, JSON) are
 * returned verbatim.
 */
export function maskUrlForDisplay(value: string): string {
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    const url = new URL(value);
    const hasPath = url.pathname !== '/' && url.pathname !== '';
    const rest = hasPath ? '/…' : url.search ? '/?…' : '';
    return `${url.protocol}//${url.host}${rest}${hasPath && url.search ? '?…' : ''}`;
  } catch {
    const match = /^(https?:\/\/[^/?#]+)/i.exec(value);
    return match ? `${match[1]}/…` : 'https://…';
  }
}

/**
 * Asks the bundler for the lowest priority fee it will accept. Bundlers
 * enforce their own floors independently of the chain's fee market: on
 * 2026-10-01 Sepolia's node suggested 0.001 gwei and Alchemy's bundler
 * refused the operation with "maxPriorityFeePerGas is 1000000 but must be
 * at least 100000000". Alchemy documents rundler_maxPriorityFeePerGas as
 * returning "a fee per gas that is an estimate of how much users should set
 * as a priority fee in userOperations for Rundler endpoints"
 * (alchemy.com docs, Bundler API reference, read 2026-10-01). The method is
 * vendor-named, so it is tried best-effort: a bundler that does not serve
 * it, or answers with anything but a hex quantity, yields null and the
 * node's suggestion stands.
 */
export async function bundlerPriorityFeeFloor(bundler: JsonRpcTransport): Promise<bigint | null> {
  return (await bundlerFeeFloor(bundler))?.maxPriorityFeePerGas ?? null;
}

/**
 * The lowest fees a bundler will accept for a UserOperation right now, as
 * far as the bundler says (best effort; null when it serves neither method
 * below). `maxFeePerGas` is null when the bundler's method states no
 * maxFeePerGas minimum.
 */
export interface BundlerFeeFloor {
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint | null;
  /**
   * The LOWEST price the bundler currently advertises, when it says (the
   * Pimlico-style `slow` tier). Quotes are priced over the fields above
   * (the standard tier, plus AA_FEE_FLOOR_HEADROOM_PERCENT); the send-time
   * check compares the quoted fees with this one (feeFloorShortfall). Absent
   * for Rundler's single answer and when the tier is missing or malformed,
   * in which case the check falls back to the fields above.
   */
  lowest?: { maxPriorityFeePerGas: bigint; maxFeePerGas: bigint | null };
}

/**
 * Reads the bundler's fee floor: Rundler's rundler_maxPriorityFeePerGas
 * first (a priority fee only), else the Pimlico-style
 * pimlico_getUserOperationGasPrice standard tier (both fees). Why both fees
 * matter for the second: Alto, Pimlico's bundler, refuses an operation
 * whose maxFeePerGas OR maxPriorityFeePerGas is below the lowest of its
 * recently observed gas prices, with the messages "maxFeePerGas must be at
 * least … - use pimlico_getUserOperationGasPrice to get the current gas
 * price" and "maxPriorityFeePerGas must be at least …" (pimlicolabs/alto,
 * src/rpc/rpcHandler.ts lines 255-274 and src/handlers/gasPriceManager.ts
 * getLowestValidGasPrices, main at 96529592, read 2026-10-04). ZeroDev's
 * Sepolia bundler refused a revoke on 2026-10-04 with exactly the second
 * message, so it behaves like Alto here (which bundler software ZeroDev
 * runs is not documented).
 *
 * What the tiers are, and why the send-time check uses the lowest one
 * (pimlicolabs/alto at 96529592, read 2026-10-04): the method returns the
 * bundler's LATEST observed gas price scaled by its configured slow /
 * standard / fast multipliers (src/rpc/methods/
 * pimlico_getUserOperationGasPrice.ts), while the refusal above compares
 * the operation with the MINIMUM of the prices it observed during the last
 * gas-price-expiry seconds (src/handlers/gasPriceManager.ts
 * getLowestValidGasPrices over a min/max queue, src/utils/minMaxQueue;
 * src/cli/config/options.ts: default expiry 20 s, default multipliers
 * 100,100,100). So the standard tier is a point estimate at or above what
 * the bundler accepts, and it is noisy: read-only probes of ZeroDev's
 * Sepolia endpoint on 2026-10-04 saw its standard-tier priority fee change
 * with almost every block, between about 0.061 and 0.117 gwei (+90 % from
 * one block to the next at worst), with the slow, standard and fast tiers
 * always in the ratio 1 : 1.05 : 1.10. Under Alto's rule the minimum over
 * the window is at most the latest raw price, and the slow tier equals
 * that raw price when its multiplier is 100 (ZeroDev's multipliers are not
 * published; the 1 : 1.05 : 1.10 ratio fits 100,105,110, but that is an
 * inference). Hence: quotes are priced over the STANDARD tier plus
 * headroom, and the send-time check refuses only when the bundler's LOWEST
 * advertised price is above the quoted fee. A bundler that still refuses
 * at submission is caught by isBundlerFeeFloorRefusal and gets the same
 * wording.
 */
export async function bundlerFeeFloor(bundler: JsonRpcTransport): Promise<BundlerFeeFloor | null> {
  const rundler = await rundlerPriorityFee(bundler);
  if (rundler !== null) return { maxPriorityFeePerGas: rundler, maxFeePerGas: null };
  return pimlicoFeeFloor(bundler);
}

function isHexQuantity(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value);
}

async function rundlerPriorityFee(bundler: JsonRpcTransport): Promise<bigint | null> {
  try {
    const result = await bundler('rundler_maxPriorityFeePerGas', []);
    return isHexQuantity(result) ? BigInt(result) : null;
  } catch {
    return null;
  }
}

/**
 * Pimlico-compatible bundlers (ZeroDev's RPC serves this method too, as a
 * 2026-10-01 probe showed) document pimlico_getUserOperationGasPrice as
 * returning "the gas prices that must be used for the user operation you
 * are bundling with Pimlico bundlers", with slow / standard / fast tiers
 * of hex maxFeePerGas and maxPriorityFeePerGas (docs.pimlico.io, Bundler
 * endpoints reference, read 2026-10-01). Quotes are priced over the
 * standard tier; the slow tier, when well formed and not above the
 * standard one, becomes `lowest` (bundlerFeeFloor explains why the
 * send-time check uses it). A standard tier without a valid
 * maxPriorityFeePerGas yields null, and a missing or malformed
 * maxFeePerGas only leaves that half unknown.
 */
async function pimlicoFeeFloor(bundler: JsonRpcTransport): Promise<BundlerFeeFloor | null> {
  type Tier = { maxPriorityFeePerGas?: unknown; maxFeePerGas?: unknown };
  try {
    const result = (await bundler('pimlico_getUserOperationGasPrice', [])) as
      | { slow?: Tier; standard?: Tier }
      | null
      | undefined;
    const priority = result?.standard?.maxPriorityFeePerGas;
    if (!isHexQuantity(priority)) return null;
    const maxFee = result?.standard?.maxFeePerGas;
    const floor: BundlerFeeFloor = {
      maxPriorityFeePerGas: BigInt(priority),
      maxFeePerGas: isHexQuantity(maxFee) ? BigInt(maxFee) : null,
    };
    // A "lowest" price above the standard one would not be the lowest: such
    // a slow tier is ignored rather than trusted, and so is a slow
    // maxFeePerGas above the standard one (the standard value is kept).
    const slowPriority = result?.slow?.maxPriorityFeePerGas;
    if (isHexQuantity(slowPriority) && BigInt(slowPriority) <= floor.maxPriorityFeePerGas) {
      const slowMax = result?.slow?.maxFeePerGas;
      const lowestMax = isHexQuantity(slowMax) ? BigInt(slowMax) : null;
      floor.lowest = {
        maxPriorityFeePerGas: BigInt(slowPriority),
        maxFeePerGas:
          lowestMax !== null && floor.maxFeePerGas !== null && lowestMax <= floor.maxFeePerGas
            ? lowestMax
            : floor.maxFeePerGas,
      };
    }
    return floor;
  } catch {
    return null;
  }
}

/**
 * Raises the fee pair to the bundler's priority-fee floor when the node's
 * suggestion sits below it, keeping the base-fee allowance intact.
 */
export function applyPriorityFeeFloor(
  fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  floor: bigint | null,
): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  if (floor === null || floor <= fees.maxPriorityFeePerGas) return fees;
  return {
    maxFeePerGas: fees.maxFeePerGas + (floor - fees.maxPriorityFeePerGas),
    maxPriorityFeePerGas: floor,
  };
}

/**
 * Headroom (percent) that smart-account QUOTES add on top of the bundler's
 * fee floor (its standard-tier price, see bundlerFeeFloor). A judgement
 * call, not a standard. The wallet never raises a fee after the user
 * approved the quote, so the quote itself carries room for the price to
 * move; the headroom is part of the displayed worst-case fee, and nothing
 * above that displayed worst case is ever signed (signedFeeGuard). The fee
 * actually charged is lower: the EntryPoint charges gas used × min(
 * maxFeePerGas, base fee + maxPriorityFeePerGas), so the headroom costs at
 * most 100 % of the (small) priority fee per unit of gas, and nothing when
 * the node's own suggestion is already above twice the floor.
 *
 * Why 100 % (the CTO's decision of 2026-10-04, recorded in AGENTS.md under
 * the phase 13 fee-floor fixes): read-only probes of ZeroDev's Sepolia
 * bundler that day saw its standard-tier priority fee move by up to +90.7 %
 * within 10 s, and the two live refusals of the private-key run were rises
 * of +40.0 % and +26.3 % within about 20 s. Measured over about ten minutes
 * of samples, 25 % headroom still bounced about 13 % of 20-second-old
 * quotes, 50 % about 8-12 %, and 100 % about 0-5 %, at roughly +5-10 % of
 * the actual cost on Sepolia (the priority fee was 5-10 % of the effective
 * price there).
 *
 * The rule this gives, with the send-time check in feeFloorShortfall
 * (which compares against the bundler's LOWEST tier, never above the
 * standard one): a rise of the standard-tier price of up to 100 % between
 * the quote and the send never refuses. A larger rise can still refuse;
 * those refusals happen BEFORE the device check
 * (checkAaQuoteBeforeApproval) and lead to a fresh quote.
 */
export const AA_FEE_FLOOR_HEADROOM_PERCENT = 100n;

/** `value` plus AA_FEE_FLOOR_HEADROOM_PERCENT, rounded up (exact bigint). */
export function withFeeFloorHeadroom(value: bigint): bigint {
  return (value * (100n + AA_FEE_FLOOR_HEADROOM_PERCENT) + 99n) / 100n;
}

/**
 * Margin (percent) that a SELF-PAID smart-account quote adds to the gas total
 * of the bundler's estimate in the worst-case fee it DISPLAYS (phase 29 item
 * 1 (a), pass p28-emu5 finding 1). A judgement call, not a standard, and not
 * a measured bound.
 *
 * Why there is a margin: the client estimates the operation again when it
 * signs (SmartAccountClient.sendCalls), and signedFeeGuard refuses to sign
 * anything whose worst case is above the fee the user reviewed. In pass
 * p28-emu5 (2026-11-30) a Lend supply on Arbitrum Sepolia was refused AFTER
 * the fingerprint had been accepted because the fresh estimate made the
 * worst case 3 gas of 427,020 higher (about 0.0007 %; the two fee figures
 * differ by exactly 3 × the max fee per gas, which fits a growth of
 * preVerificationGas). With the margin, a fresh estimate that grew by up to
 * the margin is still at or below the reviewed fee, so it is signed.
 *
 * Where the margin is, and where it is not: ONLY in the displayed figure
 * (AaSendQuote.fee, with the estimate's own gas total and the margin in
 * AaSendQuote.gasMargin). The signed operation carries the send-time
 * estimate's limits exactly as before and never the margin, because
 * EntryPoint v0.7 (eth-infinitism/account-abstraction v0.7.0,
 * contracts/core/EntryPoint.sol) reserves the prefund from the signed limits
 * (_getRequiredPrefund) and charges preVerificationGas in full and 10 % of
 * unused call and postOp gas (_postExecution, PENALTY_PERCENT): a margin in
 * the limits would cost the user money, while a margin in the displayed
 * figure is neither reserved nor charged. signedFeeGuard stays exact
 * against the displayed fee, so the wallet still never signs more than the
 * worst case the user reviewed.
 *
 * Why 1 %: a read-only measurement on 2026-12-18 (2,184 bundler estimates
 * of one fixed operation at fixed fees: the refused Aave supply on Arbitrum
 * Sepolia, and a 1-wei transfer on Ethereum, Base, OP and Arbitrum Sepolia,
 * through ZeroDev's bundler and, on Ethereum Sepolia, Alchemy's; three
 * windows of about ten minutes, about 3 s apart) saw NO movement at all:
 * every gas field was constant in every series, at every lag from 6 s to
 * 300 s. On idle test networks the estimate is deterministic, not a
 * distribution; the L1 data price, the likely moving part of
 * preVerificationGas on a layer 2, was zero on Arbitrum Sepolia that day.
 * What did move is in the on-chain history of the emulator wallet's Kernel
 * on Arbitrum Sepolia (18 operations): preVerificationGas by +30 and +27 gas
 * on 2026-11-30 against earlier days, when the bundles for the first time
 * had an L1 share, and the refused send fits a growth of 3 gas. A bundler
 * software revision between 2026-11-30 and 2026-12-18 moved the same
 * supply's total by −0.26 %. One percent is more than a hundred times the
 * largest upward movement seen and four times that revision. Nothing was
 * measured on a main network. The Chairperson approved this approach for
 * the MVP on 2026-12-18 and asked for it to be reviewed before production
 * (docs/MAINNET_READINESS.md): a read-only measurement on the main networks
 * the wallet would support, layer 2s with a real L1 data price above all,
 * and a per-chain margin (aaGasEstimateMarginPercentFor) come first.
 */
export const AA_GAS_ESTIMATE_MARGIN_PERCENT = 1n;

/**
 * The gas-estimate margin (percent) for a chain. Every chain returns
 * AA_GAS_ESTIMATE_MARGIN_PERCENT for now; the lookup exists so that a
 * per-chain margin, which the review before production is expected to set
 * (see AA_GAS_ESTIMATE_MARGIN_PERCENT), is a change in one place.
 */
export function aaGasEstimateMarginPercentFor(chainId: bigint): bigint {
  void chainId;
  return AA_GAS_ESTIMATE_MARGIN_PERCENT;
}

/**
 * `gasTotal` plus `percent` percent of it, in exact bigint arithmetic. The
 * margin is rounded UP to a whole unit of gas, which is the safe direction:
 * the displayed worst case is then never below the estimate plus the stated
 * percentage, and it only widens what signedFeeGuard accepts by less than
 * one gas while the guard stays exact against the figure shown.
 */
export function withAaGasEstimateMargin(gasTotal: bigint, percent: bigint): { margin: bigint; total: bigint } {
  if (gasTotal < 0n || percent < 0n) throw new Error('A gas total and a margin percentage cannot be negative.');
  const margin = (gasTotal * percent + 99n) / 100n;
  return { margin, total: gasTotal + margin };
}

/**
 * What a self-paid smart-account quote states about its worst-case fee
 * (AaSendQuote.gasMargin): the gas total of the limits the quote carries
 * (from the bundler's estimate, with the wallet's padding and deposit
 * headroom where they apply), the margin added to it for the displayed fee,
 * and the percentage that margin came from. fee = (estimateGasTotal +
 * margin) × maxFeePerGas.
 */
export interface AaGasMargin {
  estimateGasTotal: bigint;
  margin: bigint;
  percent: bigint;
}

/** The gas a UserOperation's limits add up to, as EntryPoint v0.7's _getRequiredPrefund sums them. */
function operationGasTotal(op: UserOperation): bigint {
  return (
    op.callGasLimit +
    op.verificationGasLimit +
    op.preVerificationGas +
    (op.paymasterVerificationGasLimit ?? 0n) +
    (op.paymasterPostOpGasLimit ?? 0n)
  );
}

/**
 * The quote side of a self-paid smart-account fee (phase 29 item 1 (a)), for
 * prepareAaCalls and the guardian-recovery quote (./recovery.ts):
 *  1. the estimate is padded exactly as the signing client pads it (the
 *     engine's signedGasLimits with the client's gasPaddingPct, no deposit);
 *  2. the deposit top-up headroom is added when the deposit was read, the
 *     headroom is configured, there is no paymaster, and the deposit is
 *     below the MARGINED prefund, (padded total + its margin) ×
 *     maxFeePerGas. Deciding on the margined prefund is what keeps a fresh
 *     estimate inside the margin from crossing the deposit at signing time
 *     and adding headroom the displayed fee did not include (the client
 *     decides on the fresh padded prefund with the same strict rule as
 *     EntryPoint v0.7's _validateAccountPrepayment: a top-up happens
 *     exactly when the deposit is below the prefund);
 *  3. the margin is taken of the gas total of those limits, rounded up
 *     (withAaGasEstimateMargin), and worstCase = (total + margin) ×
 *     maxFeePerGas.
 * `limits` is `op` with the limits the quote carries (never the margin).
 */
export function aaQuoteGasFromEstimate(args: {
  op: UserOperation;
  estimate: GasEstimate;
  gasPaddingPct?: GasPaddingPct;
  deposit: bigint | null;
  depositTopUpVerificationGas: bigint;
  marginPercent: bigint;
}): { limits: UserOperation; headroom: bigint; gasMargin: AaGasMargin; worstCase: bigint } {
  const padded = signedGasLimits(args.op, args.estimate, {
    ...(args.gasPaddingPct ? { gasPaddingPct: args.gasPaddingPct } : {}),
    deposit: null,
  });
  const marginedPrefund = withAaGasEstimateMargin(operationGasTotal(padded), args.marginPercent).total * padded.maxFeePerGas;
  const headroom =
    args.deposit !== null && args.depositTopUpVerificationGas > 0n && !padded.paymaster && args.deposit < marginedPrefund
      ? args.depositTopUpVerificationGas
      : 0n;
  const limits = headroom > 0n ? { ...padded, verificationGasLimit: padded.verificationGasLimit + headroom } : padded;
  const estimateGasTotal = operationGasTotal(limits);
  const { margin, total } = withAaGasEstimateMargin(estimateGasTotal, args.marginPercent);
  return {
    limits,
    headroom,
    gasMargin: { estimateGasTotal, margin, percent: args.marginPercent },
    worstCase: total * limits.maxFeePerGas,
  };
}

/**
 * The fees a smart-account quote uses: the node's suggestion, raised where
 * it sits below the bundler's floor PLUS AA_FEE_FLOOR_HEADROOM_PERCENT
 * (priority fee first, keeping the base-fee allowance like
 * applyPriorityFeeFloor; then maxFeePerGas when the bundler states a
 * minimum for it). A null floor, or a suggestion already above floor +
 * headroom, returns `fees` unchanged. The floor here is always the
 * standard tier (`floor.lowest` is for the send-time check only).
 */
export function quoteFeesOverFloor(
  fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  floor: BundlerFeeFloor | null,
): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  if (floor === null) return fees;
  let { maxFeePerGas, maxPriorityFeePerGas } = fees;
  const priority = withFeeFloorHeadroom(floor.maxPriorityFeePerGas);
  if (priority > maxPriorityFeePerGas) {
    maxFeePerGas += priority - maxPriorityFeePerGas;
    maxPriorityFeePerGas = priority;
  }
  if (floor.maxFeePerGas !== null) {
    const maxFee = withFeeFloorHeadroom(floor.maxFeePerGas);
    if (maxFee > maxFeePerGas) maxFeePerGas = maxFee;
  }
  if (maxFeePerGas === fees.maxFeePerGas && maxPriorityFeePerGas === fees.maxPriorityFeePerGas) return fees;
  return { maxFeePerGas, maxPriorityFeePerGas };
}

/** Title when the bundler's minimum fee rose above the reviewed fees (reason 'floor'). */
export const AA_FEE_ROSE_TITLE = 'The network fee rose. Please review again.';

/** Title when the bundler's fresh gas estimate makes the worst case larger than the reviewed one (reason 'gas'). */
export const AA_GAS_GREW_TITLE = 'The gas estimate grew. Please review again.';

/** Title for the other "review again" refusals (a quote already submitted, fees that changed). */
export const AA_REVIEW_AGAIN_TITLE = 'Please review the operation again.';

/** The closing sentence of every AaFeeRoseError message. */
export const AA_FEE_ROSE_NEXT_STEP =
  'Nothing was signed or sent. Review the operation again: the new quote shows the higher fee, and the ' +
  'wallet never signs more than the worst-case fee you approved.';

/**
 * How the wallet treats a bundler gas estimate with an impossible (zero)
 * limit: the engine (BundlerClient.estimateUserOperationGasChecked and
 * SmartAccountClient's estimateRetries) refuses it and asks again, up to
 * `attempts` times `delayMs` apart, before throwing
 * ImpossibleGasEstimateError. Observed 2026-10-09 on ZeroDev's Arbitrum
 * Sepolia endpoint: verificationGasLimit and paymasterVerificationGasLimit
 * 0x0 in about 27 of 35 answers, in bursts of tens of seconds; signed, such
 * an operation reverts in the EntryPoint. A person is waiting on the Review
 * or Approve button, so the retry is short (at most about 6 s of waiting
 * plus four round trips, against the testnet scripts' 24 attempts 5 s
 * apart): it rides out a brief burst, and otherwise the refusal tells the
 * user to try again. The same values as the engine's default
 * (DEFAULT_ESTIMATE_RETRIES), passed explicitly so this file states them.
 */
export const AA_ESTIMATE_RETRIES: { attempts: number; delayMs: number } = { attempts: 4, delayMs: 2_000 };

/**
 * The longer impossible-estimate retry policy for the networks where the
 * bundler's zero-estimate bursts were recorded (pass p26-emu2 finding 1).
 * ZeroDev's Arbitrum Sepolia endpoint answered impossible (zero) limits in
 * about 27 of 35 answers in bursts "of tens of seconds" on 2026-10-09
 * (phase 15), and again on 2026-11-10 during the Lend pass: 4 Review
 * refusals and 2 refusals at send time, each after the device prompt, the
 * third attempt going through only after about 3.75 minutes. Four asks 2 s
 * apart (about 6 s) did not outlast such a burst; eight asks 3 s apart wait
 * up to 21 s plus eight round trips — a judgement between riding out a
 * burst of that length and keeping a person on the Approve button for too
 * long. A burst longer than that is still refused with
 * AA_IMPOSSIBLE_ESTIMATE_TITLE ("…The operation was not signed or sent.").
 */
export const AA_ESTIMATE_RETRIES_BURSTY: { attempts: number; delayMs: number } = { attempts: 8, delayMs: 3_000 };

/** The chains with recorded zero-estimate bursts (Arbitrum Sepolia, 421614): they get AA_ESTIMATE_RETRIES_BURSTY. */
export const AA_BURSTY_ESTIMATE_CHAIN_IDS: readonly bigint[] = [421_614n];

/**
 * The impossible-estimate retry policy for a chain: AA_ESTIMATE_RETRIES_BURSTY
 * where bursts were recorded (AA_BURSTY_ESTIMATE_CHAIN_IDS), else
 * AA_ESTIMATE_RETRIES (the same object, so a bundle on any other chain keeps
 * exactly the policy it had). Every bundle built here takes its default from
 * this function; the check scripts still pass their own no-wait policy.
 */
export function aaEstimateRetriesFor(chainId: bigint): { attempts: number; delayMs: number } {
  return AA_BURSTY_ESTIMATE_CHAIN_IDS.includes(chainId) ? AA_ESTIMATE_RETRIES_BURSTY : AA_ESTIMATE_RETRIES;
}

/** Title describeAaError shows for an impossible gas estimate. */
export const AA_IMPOSSIBLE_ESTIMATE_TITLE = 'The bundler’s gas estimate was impossible.';

/** The plain sentence describeAaError shows for an impossible gas estimate (before the technical line). */
export const AA_IMPOSSIBLE_ESTIMATE_SENTENCE =
  'The bundler answered with an impossible gas estimate (zero gas). This happens in bursts on some ' +
  'networks; wait a few seconds and review again. The operation was not signed or sent.';

/**
 * True for the engine's ImpossibleGasEstimateError. Matched by name because
 * the class is not exported from the engine package's entry point; the
 * engine sets this name on the class itself (packages/chains-evm/src/rpc.ts).
 */
export function isImpossibleGasEstimateError(error: unknown): error is Error & { problems: string[]; attempts: number } {
  return error instanceof Error && error.name === 'ImpossibleGasEstimateError';
}

/**
 * Why an operation must be reviewed again:
 *  - 'floor': the bundler's minimum fee rose above the quoted fees
 *    (feeFloorShortfall), before the device check or at send time;
 *  - 'gas': the bundler's fresh gas estimate makes the worst-case fee
 *    larger than the displayed one, before the device check
 *    (checkAaQuoteBeforeApproval) or at send time (signedFeeGuard);
 *  - 'fees-changed': the operation about to be signed does not carry the
 *    quoted fees (an internal invariant; signedFeeGuard);
 *  - 'used': the quote was already submitted once (claimQuoteForSubmission).
 */
export type AaFeeRoseReason = 'floor' | 'gas' | 'fees-changed' | 'used';

/**
 * Thrown BEFORE anything is signed when the operation can no longer go out
 * at or below the worst-case fee the user reviewed. `reason` decides the
 * title (describeAaError). The screens drop the quote and ask for a new
 * review.
 */
export class AaFeeRoseError extends Error {
  reason: AaFeeRoseReason;
  // No TS parameter properties: Node's strip-only type stripping rejects them.
  constructor(message: string, reason: AaFeeRoseReason = 'floor') {
    super(message);
    this.name = 'AaFeeRoseError';
    this.reason = reason;
  }
}

/** The title describeAaError shows for an AaFeeRoseError. */
export function aaFeeRoseTitle(error: AaFeeRoseError): string {
  if (error.reason === 'floor') return AA_FEE_ROSE_TITLE;
  if (error.reason === 'gas') return AA_GAS_GREW_TITLE;
  return AA_REVIEW_AGAIN_TITLE;
}

function gwei(wei: bigint): string {
  const whole = wei / 1_000_000_000n;
  const frac = (wei % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * The reason the quoted fees fall below what the bundler accepts now, or
 * null when they meet it (or the floor is unknown). Compared with the
 * bundler's LOWEST advertised price (`floor.lowest`, the slow tier) when it
 * has one, else with the standard tier; bundlerFeeFloor explains why the
 * standard tier is not the bundler's minimum. Exact comparison, no
 * tolerance.
 */
export function feeFloorShortfall(
  quoted: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  floor: BundlerFeeFloor | null,
): string | null {
  if (floor === null) return null;
  const min = floor.lowest ?? floor;
  if (min.maxPriorityFeePerGas > quoted.maxPriorityFeePerGas) {
    return (
      `The bundler's minimum fee rose: it now asks for a priority fee of at least ${min.maxPriorityFeePerGas} wei ` +
      `(${gwei(min.maxPriorityFeePerGas)} gwei) per gas, above the ${quoted.maxPriorityFeePerGas} wei ` +
      `(${gwei(quoted.maxPriorityFeePerGas)} gwei) this operation was reviewed with.`
    );
  }
  if (min.maxFeePerGas !== null && min.maxFeePerGas > quoted.maxFeePerGas) {
    return (
      `The bundler's minimum fee rose: it now asks for a maximum fee of at least ${min.maxFeePerGas} wei ` +
      `(${gwei(min.maxFeePerGas)} gwei) per gas, above the ${quoted.maxFeePerGas} wei ` +
      `(${gwei(quoted.maxFeePerGas)} gwei) this operation was reviewed with.`
    );
  }
  return null;
}

/**
 * Fee-floor check, before anything is signed: re-reads the bundler's floor
 * and throws AaFeeRoseError (reason 'floor') when the quoted fees no longer
 * meet it. The quoted fees are never raised here, so the signed fee per
 * gas is always the reviewed one. An unreadable floor passes (best effort,
 * as at quote time); the bundler's own refusal then arrives as an error
 * and the screens re-quote. Used twice per operation: before the device
 * check (checkAaQuoteBeforeApproval) and again at send time, as the last
 * line of defence for a floor that moved while the prompt was up.
 */
export async function assertQuoteFeesMeetBundlerFloor(
  bundler: JsonRpcTransport,
  quoted: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
): Promise<void> {
  const shortfall = feeFloorShortfall(quoted, await bundlerFeeFloor(bundler));
  if (shortfall) throw new AaFeeRoseError(`${shortfall} ${AA_FEE_ROSE_NEXT_STEP}`, 'floor');
}

/**
 * The refusal for a worst case above the reviewed fee (reason 'gas'), the
 * same words before the device check (checkAaQuoteBeforeApproval) and at
 * send time (signedFeeGuard).
 */
function aaGasGrewMessage(worstCase: bigint, displayedFee: bigint): string {
  return (
    `The gas estimate grew: the bundler's fresh gas estimate makes the worst-case fee ${worstCase} wei, ` +
    `above the ${displayedFee} wei you reviewed. ${AA_FEE_ROSE_NEXT_STEP}`
  );
}

/**
 * The SmartAccountClient.sendCalls beforeSign check for a reviewed quote:
 * the operation about to be signed must carry exactly the quoted fees, and
 * when the account pays its own gas (no paymaster on the operation) its
 * worst-case cost — EntryPoint v0.7's required prefund, the engine's
 * requiredPrefund — must not exceed the fee the confirm screen showed
 * (`displayedFee`). The client re-estimates the gas limits when it sends,
 * so a bundler estimate that grew since the quote would otherwise be signed
 * silently. Exact comparison, no tolerance: since phase 29 item 1 (a) the
 * displayed fee of a self-paid quote already carries the gas-estimate
 * margin (AA_GAS_ESTIMATE_MARGIN_PERCENT), so a fresh estimate that grew by
 * up to that margin is signed, and one gas more is refused. Paymaster
 * operations are not checked here: a sponsored operation costs the account
 * nothing, and a USDC-fee operation is capped by the permit
 * (maxTokenCharge, enforced by the engine's transport and
 * assertTokenGasPermit).
 */
export function signedFeeGuard(
  quoted: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  displayedFee: bigint,
): (op: UserOperation) => void {
  return (op) => {
    if (op.maxFeePerGas !== quoted.maxFeePerGas || op.maxPriorityFeePerGas !== quoted.maxPriorityFeePerGas) {
      throw new AaFeeRoseError(
        `The operation's fees differ from the reviewed ones. ${AA_FEE_ROSE_NEXT_STEP}`,
        'fees-changed',
      );
    }
    if (op.paymaster) return;
    const worstCase = requiredPrefund(op);
    if (worstCase > displayedFee) throw new AaFeeRoseError(aaGasGrewMessage(worstCase, displayedFee), 'gas');
  };
}

/**
 * True for a bundler's own fee-floor refusal (the wallet's send-time check
 * can miss a floor that moves during the few seconds of signing, or one
 * the floor methods did not report): Alto's "maxPriorityFeePerGas must be
 * at least" / "maxFeePerGas must be at least" (src/rpc/rpcHandler.ts, see
 * bundlerFeeFloor) and Rundler's "maxPriorityFeePerGas is X but must be at
 * least Y" (the 2026-10-01 Alchemy refusal recorded in AGENTS.md).
 */
export function isBundlerFeeFloorRefusal(message: string): boolean {
  return /max(?:Priority)?FeePerGas (?:must be at least|is \d+ but must be at least)/i.test(message);
}

/** Plain chain name for messages ("Base Sepolia (chain id 84532)"). */
function chainNameForMessage(chainId: bigint): string {
  const profile = evmProfileByCaip2(`eip155:${chainId}`);
  return profile ? `${profile.label} (chain id ${chainId})` : `chain id ${chainId}`;
}

/**
 * Bundler chain check: the bundler's eth_chainId must equal the chain the
 * URL is being saved for. ERC-7769 ("JSON-RPC API for ERC-4337", Draft;
 * ethereum/ERCs ERCS/erc-7769.md at commit 365b4c02, section "RPC methods
 * (eth namespace)", heading "eth_chainId": "Returns EIP-155 Chain ID.")
 * defines this method for bundlers, and ZeroDev's bundler answered it for
 * both test networks on 2026-10-03 (0xaa36a7 for Ethereum Sepolia, 0x14a34
 * for Base Sepolia). Without this check a bundler URL for one chain could
 * be saved under another chain's key; that would fail safe (the
 * UserOperation signature commits to the chain id, so nothing could be
 * executed on the wrong chain), but every send would then fail with a
 * confusing bundler error instead of a clear refusal at save time.
 *
 * A bundler that does not answer eth_chainId with a hex quantity is
 * refused too: the wallet cannot confirm which chain it serves.
 */
export async function verifyAaBundlerChain(
  bundler: JsonRpcTransport,
  expectedChainId: bigint,
): Promise<void> {
  let result: unknown;
  try {
    result = await bundler('eth_chainId', []);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      'The bundler did not answer eth_chainId, so the wallet cannot confirm which ' +
        `network it serves. Nothing was saved. (${detail})`,
    );
  }
  if (!isHexQuantity(result)) {
    throw new Error(
      'The bundler answered eth_chainId with something that is not a chain id ' +
        `(${JSON.stringify(result)}), so the wallet cannot confirm which network it ` +
        'serves. Nothing was saved.',
    );
  }
  const reported = BigInt(result);
  if (reported !== expectedChainId) {
    throw new Error(
      `This bundler serves ${chainNameForMessage(reported)}, but you are saving it for ` +
        `${chainNameForMessage(expectedChainId)}. Nothing was saved. Paste the bundler URL ` +
        `for ${evmProfileByCaip2(`eip155:${expectedChainId}`)?.label ?? `chain id ${expectedChainId}`} ` +
        '(bundler URLs are per network; for example a ZeroDev URL ends in ' +
        `/chain/${expectedChainId}).`,
    );
  }
}

/**
 * Bundler verification: eth_supportedEntryPoints must include EntryPoint
 * v0.7 (same refusal as scripts/testnet/aa-smoke.mjs). Returns the list the
 * bundler reported.
 */
export async function verifyAaBundler(bundler: JsonRpcTransport): Promise<string[]> {
  const supported = await new BundlerClient(bundler, ENTRYPOINT_V07).supportedEntryPoints();
  const ok =
    Array.isArray(supported) &&
    supported.some(
      (a) => typeof a === 'string' && a.toLowerCase() === ENTRYPOINT_V07.toLowerCase(),
    );
  if (!ok) {
    throw new Error(
      `Bundler does not support EntryPoint v0.7 (${ENTRYPOINT_V07}). ` +
        `eth_supportedEntryPoints returned: ${JSON.stringify(supported)}`,
    );
  }
  return supported;
}

// ---------------------------------------------------------------------------
// Setters: verify first, refuse to persist on any failure
// ---------------------------------------------------------------------------

/**
 * Saves a bundler URL for one chain after two checks against that URL: its
 * eth_chainId must equal the chain being configured (verifyAaBundlerChain)
 * and eth_supportedEntryPoints must include v0.7. Throws (persisting
 * nothing) when the URL is malformed, unreachable, serves another chain, or
 * lacks v0.7 support. Returns the bundler's supported entry points for
 * display.
 */
export async function setAaBundlerUrl(
  chainId: string,
  url: string,
  options: { store?: KeyValueStore; transportFor?: TransportFactory } = {},
): Promise<string[]> {
  // Mainnet readiness: refused before any request, persisting nothing.
  assertAnyAaTypeAllowed(chainId);
  const store = options.store ?? AsyncStorage;
  const transportFor = options.transportFor ?? httpTransport;
  // https:// only (loopback http:// allowed for development); checked
  // before any request, so a refused URL persists nothing.
  const trimmed = assertSecureEndpointUrl(url);
  const bundler = transportFor(trimmed);
  const expectedChainId = eip155ChainIdOf(chainId);
  await verifyAaBundlerChain(bundler, expectedChainId);
  const supported = await verifyAaBundler(bundler);
  const map = await loadConfigMap(store);
  map[chainId] = {
    ...map[chainId],
    bundlerUrl: trimmed,
    bundlerVerifiedAt: new Date().toISOString(),
    // verifyAaBundlerChain returned, so the bundler reported exactly this id.
    bundlerChainIdVerified: expectedChainId.toString(),
  };
  await saveConfigMap(map, store);
  return supported;
}

/**
 * Saves a SimpleAccountFactory address for one chain after validating it
 * (EIP-55 through the same engine path the send screen uses) and running
 * the full on-chain verification procedure against the given node RPC.
 * Throws (persisting nothing) when any check fails.
 */
export async function setAaFactory(
  chainId: string,
  factoryRaw: string,
  nodeUrl: string,
  options: { store?: KeyValueStore; transportFor?: TransportFactory } = {},
): Promise<FactoryVerification> {
  // Mainnet readiness: refused before any request, persisting nothing.
  assertFeatureAllowed('simple-account', chainId);
  const store = options.store ?? AsyncStorage;
  const transportFor = options.transportFor ?? httpTransport;
  // The node URL is the app's configured RPC endpoint: checked for https
  // before any request, then passed on unchanged.
  assertSecureEndpointUrl(nodeUrl);
  const validated = validateRecipient(EVM_CHAIN_ID, factoryRaw);
  if (!validated.ok) throw new Error(validated.error);
  const verification = await verifyAaFactory(transportFor(nodeUrl), validated.normalized);
  const map = await loadConfigMap(store);
  const entry: Partial<AaChainConfig> = {
    ...map[chainId],
    accountType: 'simple',
    factory: validated.normalized,
    factoryImplementation: verification.implementation,
    factoryVerifiedAt: new Date().toISOString(),
  };
  // A SimpleAccountFactory replaces any Kernel configuration wholesale.
  delete entry.kernelMetaFactory;
  delete entry.kernelValidator;
  delete entry.kernelAccountId;
  map[chainId] = entry;
  await saveConfigMap(map, store);
  return verification;
}

/**
 * Saves a Kernel v3.3 configuration for one chain after validating the
 * KernelFactory address (EIP-55, the send screen's validation) and running
 * the engine's verifyKernelDeployment against the given node RPC:
 *   0. the node's eth_chainId equals the chain being configured;
 *   1. KernelFactory, implementation, ECDSA validator and meta factory all
 *      have code;
 *   2. factory.implementation() equals the pinned KERNEL_V3_3 implementation;
 *   3. implementation.entrypoint() equals EntryPoint v0.7;
 *   4. implementation.accountId() equals "kernel.advanced.v0.3.3";
 *   5. metaFactory.approved(factory) is true;
 *   6. the validator reports isModuleType(1).
 * The meta factory, implementation and validator are the engine's pinned
 * KERNEL_V3_3 values; only the factory is user-editable (pre-filled with
 * KERNEL_V3_3.factory), and a factory that does not match the pinned
 * implementation fails check 2. Throws, persisting nothing, on any failure.
 */
export async function setAaKernelFactory(
  chainId: string,
  factoryRaw: string,
  nodeUrl: string,
  options: { store?: KeyValueStore; transportFor?: TransportFactory } = {},
): Promise<{ implementation: string; accountId: string }> {
  // Mainnet readiness: refused before any request, persisting nothing.
  assertFeatureAllowed('kernel-smart-account', chainId);
  const store = options.store ?? AsyncStorage;
  const transportFor = options.transportFor ?? httpTransport;
  // Same https check on the node URL as setAaFactory, before any request.
  assertSecureEndpointUrl(nodeUrl);
  const validated = validateRecipient(EVM_CHAIN_ID, factoryRaw);
  if (!validated.ok) throw new Error(validated.error);
  const expectedChainId = eip155ChainIdOf(chainId);
  const node = transportFor(nodeUrl);
  const reported = await new NodeClient(node).chainId();
  if (reported !== expectedChainId) {
    throw new Error(
      `The RPC endpoint is chain id ${reported}, expected ${expectedChainId}; the Kernel ` +
        'deployment is verified through it, so check the endpoint first.',
    );
  }
  const check = await verifyKernelDeployment(node, {
    factory: validated.normalized,
    implementation: KERNEL_PREFILL.implementation,
    metaFactory: KERNEL_PREFILL.metaFactory,
    ecdsaValidator: KERNEL_PREFILL.ecdsaValidator,
    entryPoint: ENTRYPOINT_V07,
    expectedAccountId: KERNEL_PREFILL.accountId,
  });
  const map = await loadConfigMap(store);
  map[chainId] = {
    ...map[chainId],
    accountType: 'kernel-v3.3',
    factory: validated.normalized,
    factoryImplementation: toChecksumAddress(toBytes(check.implementation)),
    factoryVerifiedAt: new Date().toISOString(),
    kernelMetaFactory: KERNEL_PREFILL.metaFactory,
    kernelValidator: KERNEL_PREFILL.ecdsaValidator,
    kernelAccountId: check.accountId,
  };
  await saveConfigMap(map, store);
  return { implementation: check.implementation, accountId: check.accountId };
}

/** Removes the stored bundler URL for one chain. */
export async function clearAaBundlerUrl(
  chainId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  const map = await loadConfigMap(store);
  if (map[chainId]) {
    delete map[chainId]!.bundlerUrl;
    delete map[chainId]!.bundlerVerifiedAt;
    delete map[chainId]!.bundlerChainIdVerified;
    await saveConfigMap(map, store);
  }
}

/** Removes the stored factory (and its verification record) for one chain. */
export async function clearAaFactory(
  chainId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  const map = await loadConfigMap(store);
  if (map[chainId]) {
    delete map[chainId]!.accountType;
    delete map[chainId]!.factory;
    delete map[chainId]!.factoryImplementation;
    delete map[chainId]!.factoryVerifiedAt;
    delete map[chainId]!.kernelMetaFactory;
    delete map[chainId]!.kernelValidator;
    delete map[chainId]!.kernelAccountId;
    await saveConfigMap(map, store);
  }
}

/**
 * Records (enabled) or removes (disabled) an owner EOA as upgraded with
 * EIP-7702 for smart-account sends on one chain. Called only by the
 * "Upgrade this account" flow: "Upgrade with the next smart-account send",
 * a confirmed "Upgrade now" transaction, a revocation, or cancelling a
 * pending upgrade. Signs nothing. Removing the owner restores the chain's
 * factory type for that account (the fields were never touched).
 */
export async function setAccountEip7702(
  chainId: string,
  owner: string,
  enabled: boolean,
  store: KeyValueStore = AsyncStorage,
): Promise<AaChainConfig> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) throw new Error(`Not an EVM address: ${owner}`);
  eip155ChainIdOf(chainId);
  // Mainnet readiness: recording an upgrade is refused where the upgrade is
  // not allowed; removing one (cancel or revoke) always works.
  if (enabled) assertFeatureAllowed('eip7702-upgrade', chainId);
  const map = await loadConfigMap(store);
  if (enabled && recoveredAccountFor(normalizeEntry(map[chainId], chainId), owner)) {
    // One smart account per owner and chain: an owner that controls a
    // recovered Kernel account keeps using it.
    throw new Error(RECOVERED_7702_CONFLICT);
  }
  const current = normalizeEntry(map[chainId], chainId).eip7702Owners.filter(
    (a) => a.toLowerCase() !== owner.toLowerCase(),
  );
  map[chainId] = {
    ...map[chainId],
    eip7702Owners: enabled ? [...current, toChecksumAddress(toBytes(owner.toLowerCase()))] : current,
  };
  await saveConfigMap(map, store);
  return normalizeEntry(map[chainId], chainId);
}

/** Refusal when one owner would get both a 7702 upgrade and a recovered account. */
export const RECOVERED_7702_CONFLICT =
  'This account already controls a recovered Kernel account on this network, and smart-account ' +
  'sends from it use that account. An account can use one smart account per network: use another ' +
  'account for the EIP-7702 upgrade, or for the recovered account.';

/**
 * Attaches (account = an address) or detaches (account = null) the
 * recovered Kernel account of one owner EOA on one chain. Signs nothing and
 * reads nothing: it MUST be called only by ./recovery.ts after the engine's
 * verifyKernelAccountForOwner confirmed on-chain that `owner` is the
 * account's current root owner (the "Use this recovered account" rule).
 * Refuses an owner that is upgraded with EIP-7702 on this chain.
 */
export async function setRecoveredAccount(
  chainId: string,
  owner: string,
  account: string | null,
  store: KeyValueStore = AsyncStorage,
): Promise<AaChainConfig> {
  if (!ADDRESS_PATTERN.test(owner)) throw new Error(`Not an EVM address: ${owner}`);
  if (account !== null && !ADDRESS_PATTERN.test(account)) throw new Error(`Not an EVM address: ${account}`);
  eip155ChainIdOf(chainId);
  const map = await loadConfigMap(store);
  const entry = normalizeEntry(map[chainId], chainId);
  if (account !== null && isEip7702Owner(entry, owner)) throw new Error(RECOVERED_7702_CONFLICT);
  const others = entry.recoveredAccounts.filter((l) => l.owner.toLowerCase() !== owner.toLowerCase());
  map[chainId] = {
    ...map[chainId],
    recoveredAccounts:
      account === null
        ? others
        : [
            ...others,
            {
              owner: toChecksumAddress(toBytes(owner.toLowerCase())),
              account: toChecksumAddress(toBytes(account.toLowerCase())),
              attachedAt: new Date().toISOString(),
            },
          ],
  };
  await saveConfigMap(map, store);
  return normalizeEntry(map[chainId], chainId);
}

/**
 * Refusal when the new owner of an owner rotation already has a different
 * recovered Kernel account attached on this chain (one smart account per
 * owner and chain).
 */
export const ROTATION_TARGET_HAS_OTHER_ACCOUNT =
  'That account already uses another recovered Kernel account on this network, and an account can ' +
  'use one smart account per network. Choose another account as the new owner, or detach the other ' +
  'recovered account first.';

/**
 * Moves a Kernel account's attachment after an owner rotation (phase 8
 * follow-up: the in-app "Change owner" flow), in ONE storage write:
 *  - the previous owner's link is removed when it pointed at `account`
 *    (its key no longer signs for it);
 *  - when `attach` is true, `to` gets the link (the address is not the
 *    CREATE2 result of `to`); when false, `to` derives the address from the
 *    seed by itself, so a link of `to` to this same account is removed.
 * Signs nothing and reads nothing: it MUST be called only by ./recovery.ts
 * after the engine's verifyKernelAccountForOwner confirmed on-chain that
 * `to` is the account's current root owner. Refuses (writing nothing) to
 * attach to an owner upgraded with EIP-7702 on this chain, or to one that
 * already has a different recovered account attached.
 */
export async function moveRecoveredAccountLink(
  chainId: string,
  args: { account: string; from: string; to: string; attach: boolean },
  store: KeyValueStore = AsyncStorage,
): Promise<AaChainConfig> {
  for (const a of [args.account, args.from, args.to]) {
    if (!ADDRESS_PATTERN.test(a)) throw new Error(`Not an EVM address: ${a}`);
  }
  eip155ChainIdOf(chainId);
  const map = await loadConfigMap(store);
  const entry = normalizeEntry(map[chainId], chainId);
  const lower = (a: string) => a.toLowerCase();
  const existingTo = recoveredAccountFor(entry, args.to);
  if (args.attach) {
    if (isEip7702Owner(entry, args.to)) throw new Error(RECOVERED_7702_CONFLICT);
    if (existingTo !== null && lower(existingTo) !== lower(args.account)) throw new Error(ROTATION_TARGET_HAS_OTHER_ACCOUNT);
  }
  const kept = entry.recoveredAccounts.filter((l) => {
    const pointsHere = lower(l.account) === lower(args.account);
    if (pointsHere && lower(l.owner) === lower(args.from)) return false;
    if (lower(l.owner) === lower(args.to) && pointsHere) return false;
    return true;
  });
  map[chainId] = {
    ...map[chainId],
    recoveredAccounts: args.attach
      ? [
          ...kept,
          {
            owner: toChecksumAddress(toBytes(lower(args.to))),
            account: toChecksumAddress(toBytes(lower(args.account))),
            attachedAt: new Date().toISOString(),
          },
        ]
      : kept,
  };
  await saveConfigMap(map, store);
  return normalizeEntry(map[chainId], chainId);
}

/** Wipe support: detaches every recovered account on every chain. */
export async function clearAllRecoveredAccounts(store: KeyValueStore = AsyncStorage): Promise<void> {
  const map = await loadConfigMap(store);
  let changed = false;
  for (const key of Object.keys(map)) {
    if (map[key]?.recoveredAccounts !== undefined) {
      delete map[key]!.recoveredAccounts;
      changed = true;
    }
  }
  if (changed) await saveConfigMap(map, store);
}

/**
 * Wipe support (pass p23-build finding 1): forgets, on every chain, which of
 * this wallet's accounts were recorded as upgraded with EIP-7702. Those marks
 * name the wallet's own addresses, so they go with the wallet; the bundler,
 * factory and paymaster fields of the same record are device settings and
 * stay. Nothing on-chain changes: a delegation stays in place, and after a
 * restore the Upgrade screen offers "Use this upgraded account" for an
 * account it finds delegated (UpgradeAccountScreen onUseUpgraded).
 */
export async function clearAllEip7702Owners(store: KeyValueStore = AsyncStorage): Promise<void> {
  const map = await loadConfigMap(store);
  let changed = false;
  for (const key of Object.keys(map)) {
    if (map[key]?.eip7702Owners !== undefined) {
      delete map[key]!.eip7702Owners;
      changed = true;
    }
  }
  if (changed) await saveConfigMap(map, store);
}

// ---------------------------------------------------------------------------
// Client construction and the AA send path
// ---------------------------------------------------------------------------

/**
 * Probes an ERC-7677 paymaster endpoint with a well-formed
 * pm_getPaymasterStubData request for a dummy operation. ACCEPTED: a
 * JSON-RPC result, or a STRUCTURED JSON-RPC error other than
 * method-not-found — real paymasters commonly reject a dummy op with a
 * policy error, which still proves the endpoint speaks the 7677
 * namespace. REJECTED: transport failures, non-JSON, or -32601
 * (method not found: not a paymaster endpoint).
 *
 * Method-not-found is recognised by code or by text, because ZeroDev's
 * project RPC answers an unknown method with HTTP 400 and the bare body
 * {"error":"Unsupported method: <name>. See available methods at"} (no
 * JSON-RPC code; observed live 2026-10-02).
 */
export async function verifyAaPaymaster(
  paymaster: JsonRpcTransport,
  chainId: bigint,
  context: unknown,
): Promise<void> {
  const dummyOp = {
    sender: '0x' + '11'.repeat(20),
    nonce: '0x0',
    callData: '0x',
    callGasLimit: '0x0',
    verificationGasLimit: '0x0',
    preVerificationGas: '0x0',
    maxFeePerGas: '0x0',
    maxPriorityFeePerGas: '0x0',
    signature: '0x' + '00'.repeat(65),
  };
  try {
    await paymaster('pm_getPaymasterStubData', [
      dummyOp,
      ENTRYPOINT_V07,
      '0x' + chainId.toString(16),
      context ?? null,
    ]);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/-32601|method not found|unsupported method/i.test(message)) {
      throw new Error(
        'The endpoint answered but does not serve pm_getPaymasterStubData — not an ERC-7677 paymaster.',
      );
    }
    if (/^RPC error /.test(message)) {
      // Structured JSON-RPC error (e.g. a policy rejection of the dummy
      // op): the endpoint speaks the namespace. Accept.
      return;
    }
    throw new Error(`Paymaster endpoint unreachable or not JSON-RPC: ${message}`);
  }
}

/**
 * JSON-RPC over fetch for the paymaster save-time probe. The engine's
 * httpTransport throws "RPC HTTP error <status>" on any non-2xx answer and
 * drops the body, but paymasters put their policy refusals in exactly such
 * answers. ZeroDev's project RPC (observed live 2026-10-02 on Sepolia,
 * scripts/testnet/paymaster-probe.mjs) answers pm_getPaymasterStubData for
 * a project without a gas policy with HTTP 400 and the bare body
 * {"error":"userOp did not match any gas sponsoring policies or (no ERC20
 * gas token data present)"} — a string, not a JSON-RPC error object. With
 * httpTransport that refusal surfaced as "Paymaster endpoint unreachable or
 * not JSON-RPC", which was wrong: the endpoint is reachable and serves the
 * method. This transport keeps the server's words:
 *   - {"error": {code, message}} (any HTTP status) -> "RPC error <code>: <message> (<method>)"
 *   - {"error": "<text>"}        (any HTTP status) -> "RPC error (no code): <text> (<method>)"
 *   - any other non-2xx answer                     -> "RPC HTTP error <status> for <method>"
 * so verifyAaPaymaster can tell a policy refusal (accepted: the endpoint
 * speaks ERC-7677) from method-not-found or an unreachable endpoint.
 * `fetchFn` is resolved at call time so offline checks can replace
 * globalThis.fetch.
 */
export function paymasterProbeTransport(url: string, fetchFn?: typeof fetch): JsonRpcTransport {
  let id = 0;
  return async (method, params) => {
    const doFetch = fetchFn ?? globalThis.fetch;
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
    if (typeof error === 'string') {
      throw new Error(`RPC error (no code): ${error} (${method})`);
    }
    if (error && typeof error === 'object') {
      const { code, message } = error as { code?: unknown; message?: unknown };
      throw new Error(
        `RPC error ${typeof code === 'number' ? code : '(no code)'}: ${
          typeof message === 'string' ? message : 'unknown error'
        } (${method})`,
      );
    }
    if (!response.ok) throw new Error(`RPC HTTP error ${response.status} for ${method}`);
    if (!body || typeof body !== 'object' || !('result' in body)) {
      throw new Error(`RPC response without a result for ${method}`);
    }
    return (body as { result: unknown }).result;
  };
}

/**
 * Saves the paymaster endpoint (and optional vendor context JSON) for one
 * chain after the probe above. Throws, persisting nothing, on any failure
 * — including context that is not valid JSON.
 */
export async function setAaPaymaster(
  chainId: string,
  url: string,
  contextJson: string,
  options: { store?: KeyValueStore; transportFor?: TransportFactory } = {},
): Promise<void> {
  // Mainnet readiness: refused before any request, persisting nothing.
  assertFeatureAllowed('paymaster', chainId);
  const store = options.store ?? AsyncStorage;
  // Body-preserving transport: see paymasterProbeTransport for why the
  // engine's httpTransport cannot be used for this probe.
  const transportFor = options.transportFor ?? ((u: string) => paymasterProbeTransport(u));
  const trimmed = assertSecureEndpointUrl(url);
  const contextTrimmed = contextJson.trim();
  let context: unknown = null;
  if (contextTrimmed !== '') {
    try {
      context = JSON.parse(contextTrimmed);
    } catch {
      throw new Error('Paymaster context must be valid JSON (or left empty).');
    }
  }
  // The chain being configured (previously this always sent mainnet's id,
  // even when saving a Sepolia paymaster).
  const numericChainId = eip155ChainIdOf(chainId);
  await verifyAaPaymaster(transportFor(trimmed), numericChainId, context);
  const map = await loadConfigMap(store);
  map[chainId] = {
    ...map[chainId],
    paymasterUrl: trimmed,
    paymasterContext: contextTrimmed === '' ? null : contextTrimmed,
    paymasterVerifiedAt: new Date().toISOString(),
  };
  await saveConfigMap(map, store);
}

/**
 * Extra verificationGasLimit for a self-paid smart-account operation whose
 * account must top up its EntryPoint deposit during validation (the
 * engine's SmartAccountClientConfig.depositTopUpVerificationGas; applied
 * only when the deposit is below the operation's required prefund).
 *
 * Found live on 2026-10-02: the in-app "Change owner" on the emulator was
 * refused by Alchemy's bundler with -32502 "Simulation ran out of gas for
 * entity: account" although eth_estimateUserOperationGas had passed.
 * Rundler (Alchemy's bundler) estimates verification gas with the fees
 * zeroed, so the account's deposit top-up is not in its estimate; when the
 * real fees require a top-up, its send-time simulation flags the account.
 * Measured on Sepolia with a Kernel v3.3 account (the failure is not
 * specific to owner changes — a plain 0-value call failed the same way):
 * refused at 91,249 (the ZeroDev/Pimlico estimate) and 113,373 (Alchemy's
 * own estimate) while a top-up was needed; accepted at 125,000, 150,000 and
 * 190,000 with a top-up, and at 91,249 without one. 40,000 lifts both
 * estimates past the highest refused value with margin (131,249 /
 * 153,373) while staying under Rundler's verification-gas efficiency floor
 * (used / limit >= 0.4; the measured use with a top-up was about 77,600
 * gas). It is a measured judgement for Kernel v3.3 on these bundlers, not a
 * standard value. Unused verification gas is not charged (EntryPoint
 * v0.7's 10 percent penalty covers only call and postOp gas), so it raises
 * only the worst-case prefund the account must hold.
 */
export const AA_DEPOSIT_TOPUP_VERIFICATION_GAS = 40_000n;

/** Removes the paymaster configuration; sends go back to self-paid gas. */
export async function clearAaPaymaster(
  chainId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  const map = await loadConfigMap(store);
  if (map[chainId]) {
    delete map[chainId]!.paymasterUrl;
    delete map[chainId]!.paymasterContext;
    delete map[chainId]!.paymasterVerifiedAt;
    await saveConfigMap(map, store);
  }
}

export interface AaClientBundle {
  client: SmartAccountClient;
  spec: SmartAccountSpec;
  node: JsonRpcTransport;
  bundler: JsonRpcTransport;
  chainId: bigint;
  /** True when an ERC-7677 paymaster is configured on this bundle. */
  sponsored: boolean;
  /** The implementation this bundle's spec builds operations for. */
  accountType: AaAccountType;
  /**
   * The configured factory (SimpleAccountFactory or KernelFactory). For
   * 'kernel-7702' there is no factory: this is the delegate address.
   */
  factory: string;
  /**
   * Wallet account id. For an account from the phrase it is also the
   * CREATE2 salt; for an imported key's account the salt is 0
   * (account-ids.ts smartAccountSaltFor). Unused by 'kernel-7702'.
   */
  accountIndex: number;
  /**
   * 'kernel-7702' only. `gate.allowAuthorization` is the D6 switch: the
   * spec refuses to sign an authorization tuple unless sendAa opened it for
   * a quote that announced the upgrade on the confirm screen.
   */
  eip7702?: { delegate: string; gate: { allowAuthorization: boolean } };
  /**
   * Kernel bundles: the deployment addresses the spec was built with (used
   * to start the account's recovery record, ./recovery.ts).
   */
  kernel?: AaKernelAddresses;
  /**
   * Set for a recovered Kernel account (phase 8 item 4): the attached
   * address, which is not derivable from the owner's seed. The spec is the
   * engine's kernelRecoveredAccountSpec.
   */
  recovered?: { account: string };
  /**
   * The impossible-estimate retry policy this bundle's client and quotes
   * use (aaEstimateRetriesFor(chainId) unless createAaClient was given another, which
   * only the check scripts do, to avoid real waits).
   */
  estimateRetries?: { attempts: number; delayMs: number };
  /**
   * 'kernel-multisig' only (createMultisigAaClient): the multi-signature
   * account, its signer set, its CREATE2 index and the local submitter (one
   * of the signers, this wallet's account). The spec carries the co-signer
   * approvals it was built with.
   */
  multisig?: { account: string; config: MultisigConfig; index: bigint; submitter: string };
  /**
   * Slice p33-13b: the key of the bundler address (./stated-fee-minimum.ts
   * bundlerKeyFor, a hash of its URL), under which a minimum fee the bundler
   * stated in a refusal is remembered. Set by createAaClient for the bundles
   * it builds from a URL; a bundle without it remembers nothing.
   */
  bundlerKey?: string;
  /**
   * Slice p33-13c: where the QUOTE-SIDE questions of the ERC-7677 USDC-fee
   * route go (./token-gas.ts erc7677Facts and erc7677Price, and
   * erc7677TokenGasClient's estimates): a transport for the configured ZeroDev
   * project RPC with Pimlico's bundler selected (./zerodev-provider-route.ts
   * zeroDevPimlicoRouteUrl, which explains what was measured and why). Set by
   * createAaClient only when that function derives an address from the
   * configured one; absent otherwise, and then every request goes to `bundler`
   * exactly as before. Kept as a transport, never as the address, which holds
   * the same key. No other kind of operation reads it: self-paid, sponsored and
   * Circle's USDC-fee operations, session keys, passkeys, guardians and cold
   * signing all use `bundler` only.
   */
  erc7677QuoteBundler?: JsonRpcTransport;
}

/**
 * Dummy authorization signature used ONLY for gas estimation of an
 * operation that will carry a tuple, so no key is needed at quote time (the
 * real tuple is signed after the biometric gate). The values are viem
 * 2.57.2's, account-abstraction/actions/bundler/prepareUserOperation.ts
 * (r = 0xffff…f000…0, s = 0x7aaa…a, yParity 1), which the ZeroDev SDK goes
 * through for its estimates. s is below secp256k1n/2.
 */
export const EIP7702_STUB_R = '0xfffffffffffffffffffffffffffffff000000000000000000000000000000000';
export const EIP7702_STUB_S = '0x7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

export function stubEip7702Authorization(
  chainId: bigint,
  delegate: string,
  nonce: bigint,
): SignedEip7702Authorization {
  return {
    chainId,
    address: delegate,
    nonce,
    yParity: 1,
    r: toBytes(EIP7702_STUB_R),
    s: toBytes(EIP7702_STUB_S),
  };
}

/** Refusal when an authorization would be signed outside an announced upgrade (D6). */
export const EIP7702_UNANNOUNCED_REFUSAL =
  'EIP-7702 policy: signing this operation would also upgrade the account, but the upgrade was ' +
  'not shown when it was reviewed. Nothing was signed; review it again.';

/** Kernel-specific deployment addresses (all verified at save time). */
export interface AaKernelAddresses {
  metaFactory: string | null;
  implementation: string;
  ecdsaValidator: string;
}

/**
 * Builds the SmartAccountClient stack for one chain from verified
 * configuration.
 *
 * CREATE2 salt = the wallet account index (docs/ARCHITECTURE.md section
 * 3.1 and ADR D8): account N's smart account is
 * factory.getAddress(owner = account N's EOA, salt = N). Account 0 uses
 * salt 0 — exactly the SimpleAccount spec's default that every version of
 * this app used before multiple accounts existed — so its counterfactual
 * address is unchanged. Omitting accountIndex means account 0. For Kernel
 * the same index becomes the bytes32 salt (the ZeroDev SDK convention the
 * engine follows), and the engine's spec refuses any factory answer that
 * differs from its local CREATE2 prediction.
 *
 * An imported key's account (ADR D9) uses salt 0 with the imported key's
 * address as owner: unique because the owner is, recomputable by whoever
 * holds the key from the key, the factory and index 0, and NOT recoverable
 * from the recovery phrase.
 */
export function createAaClient(options: {
  nodeUrl: string;
  bundlerUrl: string;
  factory: string;
  chainId?: bigint;
  /** Wallet account id; the CREATE2 salt is smartAccountSaltFor(id). Defaults to 0. */
  accountIndex?: number;
  transportFor?: TransportFactory;
  /** Verified ERC-7677 paymaster configuration, when sponsorship is on. */
  paymaster?: { url: string; contextJson: string | null };
  /** Defaults to 'simple' (the historical behavior). */
  accountType?: AaAccountType;
  /** Kernel deployment addresses; defaults to the pinned KERNEL_V3_3 values. */
  kernel?: Partial<AaKernelAddresses>;
  /**
   * A recovered Kernel v3.3 account attached to the owner (accountType must
   * be 'kernel-v3.3'): the spec becomes the engine's
   * kernelRecoveredAccountSpec for this address.
   */
  recoveredAccount?: string;
  /** Impossible-estimate retries; defaults to aaEstimateRetriesFor(chainId) (check scripts pass a no-wait policy). */
  estimateRetries?: { attempts: number; delayMs: number };
}): AaClientBundle {
  if (options.accountType === 'kernel-multisig') {
    throw new Error('A multi-signature bundle is built only by createMultisigAaClient.');
  }
  if (options.accountType === 'kernel-7702') return createKernel7702Bundle(options);
  const transportFor = options.transportFor ?? httpTransport;
  const node = transportFor(options.nodeUrl);
  const bundler = transportFor(options.bundlerUrl);
  const chainId = options.chainId ?? BigInt(EVM_CHAIN_ID.split(':')[1]!);
  // Per chain (pass p26-emu2 finding 1): longer where zero-estimate bursts were recorded.
  const estimateRetries = options.estimateRetries ?? aaEstimateRetriesFor(chainId);
  const accountIndex = options.accountIndex ?? 0;
  if (!Number.isSafeInteger(accountIndex) || accountIndex < 0) {
    throw new Error(`Invalid account index ${String(options.accountIndex)}.`);
  }
  // The CREATE2 salt: the derivation index for an account from the phrase,
  // 0 for an imported key's account (account-ids.ts smartAccountSaltFor;
  // ADR D9). Throws for an id in neither range.
  const salt = smartAccountSaltFor(accountIndex);
  const accountType = options.accountType ?? 'simple';
  if (options.recoveredAccount !== undefined && accountType !== 'kernel-v3.3') {
    throw new Error('A recovered account is a Kernel v3.3 account.');
  }
  const kernelAddresses: AaKernelAddresses = {
    metaFactory:
      options.kernel?.metaFactory === undefined ? KERNEL_PREFILL.metaFactory : options.kernel.metaFactory,
    implementation: options.kernel?.implementation ?? KERNEL_PREFILL.implementation,
    ecdsaValidator: options.kernel?.ecdsaValidator ?? KERNEL_PREFILL.ecdsaValidator,
  };
  const spec =
    accountType === 'kernel-v3.3'
      ? options.recoveredAccount !== undefined
        ? // The engine's spec returns the stored address only after reading
          // the ECDSA validator's owner and checking it is the signing key.
          kernelRecoveredAccountSpec({
            node,
            account: options.recoveredAccount,
            ecdsaValidator: kernelAddresses.ecdsaValidator,
          })
        : createKernelAccountSpec({
            node,
            index: BigInt(salt),
            factory: options.factory,
            implementation: kernelAddresses.implementation,
            metaFactory: kernelAddresses.metaFactory,
            ecdsaValidator: kernelAddresses.ecdsaValidator,
          })
      : createSimpleAccountSpec({
          factory: options.factory,
          node,
          salt: BigInt(salt),
        });
  // Context was validated as JSON at save time; a parse failure here
  // degrades to null rather than blocking sends.
  let paymasterContext: unknown = null;
  if (options.paymaster?.contextJson) {
    try {
      paymasterContext = JSON.parse(options.paymaster.contextJson);
    } catch {
      paymasterContext = null;
    }
  }
  // The paymaster transport keeps the server's own words on non-2xx answers
  // (a ZeroDev policy refusal is an HTTP 400 with a bare {"error": text}
  // body), so a refusal during a send shows the policy text rather than
  // "RPC HTTP error 400". An injected factory (tests) is used as given.
  const paymasterFactory: TransportFactory = transportFor === httpTransport ? paymasterProbeTransport : transportFor;
  const paymasterTransport = options.paymaster ? paymasterFactory(options.paymaster.url) : undefined;
  const client = new SmartAccountClient({
    chainId,
    entryPoint: ENTRYPOINT_V07,
    bundler,
    node,
    spec,
    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
    estimateRetries,
    ...(paymasterTransport
      ? { paymaster: { transport: paymasterTransport, context: paymasterContext } }
      : {}),
  });
  // Slice p33-13c: the quote-side route of the ERC-7677 USDC-fee source, when
  // the configured address is a ZeroDev project RPC (see AaClientBundle). The
  // transport is made on its first request, so a bundle whose operations never
  // take that route creates nothing and asks nothing more than before.
  const erc7677QuoteUrl = zeroDevPimlicoRouteUrl(options.bundlerUrl);
  let erc7677QuoteTransport: JsonRpcTransport | null = null;
  const erc7677QuoteBundler: JsonRpcTransport | null =
    erc7677QuoteUrl === null
      ? null
      : (method, params) => {
          erc7677QuoteTransport ??= transportFor(erc7677QuoteUrl);
          return erc7677QuoteTransport(method, params);
        };
  return {
    client,
    spec,
    node,
    bundler,
    chainId,
    sponsored: paymasterTransport !== undefined,
    estimateRetries,
    accountType,
    factory: options.factory,
    accountIndex,
    bundlerKey: bundlerKeyFor(options.bundlerUrl),
    ...(erc7677QuoteBundler !== null ? { erc7677QuoteBundler } : {}),
    ...(accountType === 'kernel-v3.3' ? { kernel: kernelAddresses } : {}),
    ...(options.recoveredAccount !== undefined
      ? { recovered: { account: toChecksumAddress(toBytes(options.recoveredAccount.toLowerCase())) } }
      : {}),
  };
}

/**
 * The 'kernel-7702' bundle: the engine's createKernel7702AccountSpec for the
 * ACTIVE chain id (the engine checks eth_chainId against it before signing
 * a tuple, and refuses chain id 0) and the pinned delegate (the engine's
 * default, KERNEL_V3_3_7702_DELEGATE; redelegation from a foreign delegate
 * stays refused — allowRedelegation is never set). The spec is wrapped so
 * it signs a tuple only while sendAa holds the gate open for a quote that
 * announced the upgrade (D6).
 */
function createKernel7702Bundle(options: {
  nodeUrl: string;
  bundlerUrl: string;
  chainId?: bigint;
  accountIndex?: number;
  transportFor?: TransportFactory;
  paymaster?: { url: string; contextJson: string | null };
  estimateRetries?: { attempts: number; delayMs: number };
}): AaClientBundle {
  const transportFor = options.transportFor ?? httpTransport;
  const node = transportFor(options.nodeUrl);
  const bundler = transportFor(options.bundlerUrl);
  const chainId = options.chainId ?? BigInt(EVM_CHAIN_ID.split(':')[1]!);
  const estimateRetries = options.estimateRetries ?? aaEstimateRetriesFor(chainId);
  const delegate = KERNEL_V3_3_7702_DELEGATE;
  assertWalletDelegate(delegate);
  const engineSpec = createKernel7702AccountSpec({ node, chainId });
  const gate = { allowAuthorization: false };
  const spec: SmartAccountSpec = {
    ...engineSpec,
    async getEip7702Authorization(owner: DerivedAccount) {
      const status = await readDelegationStatus(node, owner.address);
      if (status.kind === 'none' && !gate.allowAuthorization) {
        throw new Error(EIP7702_UNANNOUNCED_REFUSAL);
      }
      return engineSpec.getEip7702Authorization!(owner);
    },
  };
  let paymasterContext: unknown = null;
  if (options.paymaster?.contextJson) {
    try {
      paymasterContext = JSON.parse(options.paymaster.contextJson);
    } catch {
      paymasterContext = null;
    }
  }
  // The paymaster transport keeps the server's own words on non-2xx answers
  // (a ZeroDev policy refusal is an HTTP 400 with a bare {"error": text}
  // body), so a refusal during a send shows the policy text rather than
  // "RPC HTTP error 400". An injected factory (tests) is used as given.
  const paymasterFactory: TransportFactory = transportFor === httpTransport ? paymasterProbeTransport : transportFor;
  const paymasterTransport = options.paymaster ? paymasterFactory(options.paymaster.url) : undefined;
  const client = new SmartAccountClient({
    chainId,
    entryPoint: ENTRYPOINT_V07,
    bundler,
    node,
    spec,
    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
    estimateRetries,
    ...(paymasterTransport
      ? { paymaster: { transport: paymasterTransport, context: paymasterContext } }
      : {}),
  });
  return {
    client,
    spec,
    node,
    bundler,
    chainId,
    sponsored: paymasterTransport !== undefined,
    estimateRetries,
    accountType: 'kernel-7702',
    factory: delegate,
    accountIndex: options.accountIndex ?? 0,
    eip7702: { delegate, gate },
  };
}

/**
 * createAaClient from a stored (= verified) configuration: the one place the
 * screens and the WalletConnect provider turn AaChainConfig into a bundle,
 * so the account type, Kernel addresses and paymaster are always threaded
 * through identically. Throws when the configuration is incomplete.
 */
export function createAaClientFromConfig(
  config: AaChainConfig,
  options: {
    nodeUrl: string;
    chainId: bigint;
    accountIndex: number;
    /**
     * The owner EOA. When it was upgraded with EIP-7702 on this chain
     * (eip7702Owners), the bundle is 'kernel-7702'; when a recovered Kernel
     * account is attached to it (recoveredAccounts), the bundle uses that
     * account; otherwise, or when omitted, the chain's factory type.
     * WalletConnect smart-account
     * connections omit it on purpose: they never run the 7702 path, so a
     * dApp session can never cause an authorization to be signed (D6).
     */
    ownerAddress?: string;
    transportFor?: TransportFactory;
  },
): AaClientBundle {
  // A multi-signature account has no owner key and no per-chain
  // configuration of its own: every path that builds its bundle here
  // (WalletConnect and the in-app browser smart-account connections,
  // session keys, guardians, inheritance, passkeys, spending, proof of
  // ownership) refuses it before any request.
  if (isMultisigAccountId(options.accountIndex)) throw new Error(MULTISIG_CONFIG_BUNDLE_REFUSAL);
  if (isEip7702Owner(config, options.ownerAddress)) {
    if (!config.bundlerUrl) {
      throw new Error('No bundler is configured for this network (Settings → Account Abstraction).');
    }
    return createAaClient({
      nodeUrl: options.nodeUrl,
      bundlerUrl: config.bundlerUrl,
      factory: KERNEL_V3_3_7702_DELEGATE,
      chainId: options.chainId,
      accountIndex: options.accountIndex,
      accountType: 'kernel-7702',
      ...(config.paymasterUrl
        ? { paymaster: { url: config.paymasterUrl, contextJson: config.paymasterContext } }
        : {}),
      ...(options.transportFor ? { transportFor: options.transportFor } : {}),
    });
  }
  const recovered = recoveredAccountFor(config, options.ownerAddress);
  if (recovered) {
    if (!config.bundlerUrl) {
      throw new Error('No bundler is configured for this network (Settings → Account Abstraction).');
    }
    return createAaClient({
      nodeUrl: options.nodeUrl,
      bundlerUrl: config.bundlerUrl,
      factory: config.factory ?? KERNEL_PREFILL.factory,
      chainId: options.chainId,
      accountIndex: options.accountIndex,
      accountType: 'kernel-v3.3',
      recoveredAccount: recovered,
      kernel: {
        metaFactory: KERNEL_PREFILL.metaFactory,
        implementation: KERNEL_PREFILL.implementation,
        ecdsaValidator: KERNEL_PREFILL.ecdsaValidator,
      },
      ...(config.paymasterUrl
        ? { paymaster: { url: config.paymasterUrl, contextJson: config.paymasterContext } }
        : {}),
      ...(options.transportFor ? { transportFor: options.transportFor } : {}),
    });
  }
  if (!hasCompleteAaSettings(config) || !config.bundlerUrl || !config.factory) {
    throw new Error('Smart-account settings are incomplete for this network (Settings → Account Abstraction).');
  }
  return createAaClient({
    nodeUrl: options.nodeUrl,
    bundlerUrl: config.bundlerUrl,
    factory: config.factory,
    chainId: options.chainId,
    accountIndex: options.accountIndex,
    accountType: config.accountType,
    ...(config.accountType === 'kernel-v3.3'
      ? {
          kernel: {
            metaFactory: config.kernelMetaFactory,
            implementation: config.factoryImplementation ?? KERNEL_PREFILL.implementation,
            ecdsaValidator: config.kernelValidator ?? KERNEL_PREFILL.ecdsaValidator,
          },
        }
      : {}),
    ...(config.paymasterUrl
      ? { paymaster: { url: config.paymasterUrl, contextJson: config.paymasterContext } }
      : {}),
    ...(options.transportFor ? { transportFor: options.transportFor } : {}),
  });
}

/**
 * Refusal of createAaClientFromConfig for a multi-signature account id. Its
 * operations go through the Multisig screen only (createMultisigAaClient), so
 * it is never offered to WalletConnect or the in-app browser as a session
 * account and never gets session keys, guardians, inheritance or a passkey.
 */
export const MULTISIG_CONFIG_BUNDLE_REFUSAL =
  'A multi-signature account is not used for this. Its operations are approved by its co-signers and ' +
  'submitted from the Multisig screen; it is never connected to apps, and session keys, guardians, ' +
  'inheritance and passkeys are not offered for it. Nothing was signed.';

/**
 * Builds the SmartAccountClient stack for a multi-signature account (feature
 * 24, phase 17 item 1): the engine's createKernelMultisigSpec (a Kernel v3.3
 * account whose ROOT validator is the deployed WeightedECDSAValidator,
 * packages/chains-evm/src/kernel-multisig.ts) with this wallet's account as
 * the submitter and the co-signer approvals collected off-device. The
 * Kernel deployment addresses are the engine's pinned KERNEL_V3_3 values
 * (the same the Settings editor pre-fills) unless the record names others.
 *
 * Self-paid only: no ERC-7677 paymaster and no token fee is attached,
 * because co-signers approve only the calls and the nonce, and the wallet
 * keeps the fee in the one form the submitter's confirm screen shows (the
 * account's own balance and EntryPoint deposit). Everything after this —
 * prepareAaCalls, checkAaQuoteBeforeApproval, sendAa, waitForAaReceipt —
 * is the ordinary smart-account path; the spec re-verifies every approval
 * against the final operation when it signs.
 *
 * Mainnet readiness: refused before any request unless both
 * 'kernel-smart-account' and 'multisig' are allowed on the chain.
 */
export function createMultisigAaClient(options: {
  nodeUrl: string;
  bundlerUrl: string;
  chainId: bigint;
  /** The multisig's account id (multisig range of ./account-ids.ts). */
  accountId: number;
  /** The multisig account address the record holds (checked against the spec's prediction). */
  account: string;
  config: MultisigConfig;
  /** CREATE2 index of the account (the record's). */
  index: bigint;
  /** This wallet's signer address; must be one of the configured signers. */
  submitter: string;
  approvals: readonly MultisigApproval[];
  kernel?: { factory?: string; implementation?: string; metaFactory?: string | null; weightedValidator?: string };
  transportFor?: TransportFactory;
  estimateRetries?: { attempts: number; delayMs: number };
}): AaClientBundle {
  const caip2 = eip155Caip2(options.chainId);
  assertFeatureAllowed('multisig', caip2);
  assertFeatureAllowed('kernel-smart-account', caip2);
  if (!isMultisigAccountId(options.accountId)) {
    throw new Error(`Account ${String(options.accountId)} is not a multi-signature account.`);
  }
  const estimateRetries = options.estimateRetries ?? aaEstimateRetriesFor(options.chainId);
  const transportFor = options.transportFor ?? httpTransport;
  const node = transportFor(options.nodeUrl);
  const bundler = transportFor(options.bundlerUrl);
  const factory = options.kernel?.factory ?? KERNEL_V3_3.factory;
  const implementation = options.kernel?.implementation ?? KERNEL_V3_3.implementation;
  const metaFactory = options.kernel?.metaFactory === undefined ? KERNEL_V3_3.metaFactory : options.kernel.metaFactory;
  const weightedValidator = options.kernel?.weightedValidator ?? KERNEL_MULTISIG_VALIDATOR;
  const spec = createKernelMultisigSpec({
    node,
    config: options.config,
    submitter: options.submitter,
    approvals: [...options.approvals],
    index: options.index,
    factory,
    implementation,
    metaFactory,
    weightedValidator,
  });
  const client = new SmartAccountClient({
    chainId: options.chainId,
    entryPoint: ENTRYPOINT_V07,
    bundler,
    node,
    spec,
    depositTopUpVerificationGas: AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
    estimateRetries,
  });
  return {
    client,
    spec,
    node,
    bundler,
    chainId: options.chainId,
    sponsored: false,
    estimateRetries,
    accountType: 'kernel-multisig',
    factory,
    accountIndex: options.accountId,
    multisig: {
      account: toChecksumAddress(toBytes(options.account.toLowerCase())),
      config: options.config,
      index: options.index,
      submitter: options.submitter,
    },
  };
}

// ---------------------------------------------------------------------------
// Cold signing for a smart account (phase 23 item 5, the app half)
// ---------------------------------------------------------------------------

/**
 * The CREATE2 index of a WATCHED owner's smart account. A watch-only account
 * has no key in this wallet, so its id is neither a derivation index nor an
 * imported-key slot (account-ids.ts smartAccountSaltFor refuses it); the
 * account the off-line owner key controls is the Kernel v3.3 account at
 * index 0 — the same rule as an imported key's account (ADR D9) and the
 * default every Kernel wallet computes from the owner alone, so the owner can
 * recompute the address with nothing but the key, the factory and 0. The
 * engine's request (cold-userop.ts buildColdUserOpRequest) binds this index
 * when the operation deploys the account, and its strict parser checks the
 * sender against predictKernelAddress(owner, { index }).
 */
export const COLD_AA_ACCOUNT_INDEX = 0;

export const COLD_AA_SETTINGS_INCOMPLETE =
  'Smart-account settings are incomplete for this network (Settings → Account Abstraction), so the smart account ' +
  'is not offered here. Nothing was prepared.';
export const COLD_AA_NOT_KERNEL_REFUSAL =
  'Signing with an off-line signer from a smart account is offered only for a Kernel v3.3 account: the signing ' +
  'request carries Kernel v3.3’s signing scheme. Nothing was prepared.';
export const COLD_AA_7702_REFUSAL =
  'This address is upgraded with EIP-7702 on this network. The wallet never prepares an operation for an off-line ' +
  'signer that could carry an EIP-7702 authorization, so the smart account is not offered here. Nothing was prepared.';
export const COLD_AA_RECOVERED_REFUSAL =
  'A recovered smart account is attached to this address on this network. Signing with an off-line signer is ' +
  'offered only for the address’s own Kernel v3.3 account, whose address follows from the owner alone, so the ' +
  'smart account is not offered here. Nothing was prepared.';
export const COLD_AA_UNPINNED_KERNEL_REFUSAL =
  'The Kernel v3.3 addresses saved for this network are not the deployment this wallet’s off-line signing request ' +
  'carries (the factory, meta factory, implementation and ECDSA validator it pins), so the smart account is not ' +
  'offered here. Nothing was prepared.';

const sameAddress = (a: string | null | undefined, b: string): boolean => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * Why a WATCHED owner's smart account cannot be offered for cold signing on
 * the network `config` belongs to, or null when it can. Pure: no request.
 * In order: the readiness switchboard ('cold-aa' and 'kernel-smart-account',
 * both test networks only), complete settings, a Kernel v3.3 configuration
 * (SimpleAccount has no matching scheme), no EIP-7702 upgrade of the owner
 * (decision D6), no recovered account attached (the CTO's decision: refused
 * until a spec returning the recorded address exists), and the saved Kernel
 * addresses equal to the engine's pinned KERNEL_V3_3 deployment (the
 * engine's request parser accepts only that deployment's factory data). A
 * configured paymaster is NOT a refusal: the cold-owner client never
 * attaches one (createColdOwnerAaClient), so the account pays its own fee.
 */
export function coldOwnerAaRefusal(config: AaChainConfig, ownerAddress: string): string | null {
  const chain = config.chain;
  if (chain === null || !isFeatureAllowed('cold-aa', chain)) return new FeatureNotAllowedError('cold-aa').message;
  if (!isFeatureAllowed('kernel-smart-account', chain)) return new FeatureNotAllowedError('kernel-smart-account').message;
  if (isEip7702Owner(config, ownerAddress)) return COLD_AA_7702_REFUSAL;
  if (recoveredAccountFor(config, ownerAddress) !== null) return COLD_AA_RECOVERED_REFUSAL;
  if (!hasCompleteAaSettings(config, ownerAddress) || config.bundlerUrl === null || config.factory === null) {
    return COLD_AA_SETTINGS_INCOMPLETE;
  }
  if (config.accountType !== 'kernel-v3.3') return COLD_AA_NOT_KERNEL_REFUSAL;
  const pinned =
    sameAddress(config.factory, KERNEL_V3_3.factory) &&
    (config.kernelMetaFactory === null || sameAddress(config.kernelMetaFactory, KERNEL_V3_3.metaFactory)) &&
    (config.factoryImplementation === null || sameAddress(config.factoryImplementation, KERNEL_V3_3.implementation)) &&
    sameAddress(config.kernelValidator, KERNEL_V3_3.ecdsaValidator);
  return pinned ? null : COLD_AA_UNPINNED_KERNEL_REFUSAL;
}

/**
 * The client for a WATCHED owner's smart account, for cold signing (phase 23
 * item 5): the chain's verified bundler, the engine's createKernelAccountSpec
 * at CREATE2 index COLD_AA_ACCOUNT_INDEX with the pinned Kernel v3.3
 * addresses, and NEVER a paymaster or a token fee (the CTO's decision: a
 * Circle permit needs an owner signature an address-only owner cannot give,
 * and ERC-7677 data on the prepare path is untested). Refuses before any
 * request (coldOwnerAaRefusal, incl. the readiness gate). The owner is only
 * ever an address on this path: the engine's
 * prepareUserOperationForExternalSigner and submitPreparedUserOperation use
 * an address-only owner whose sign() throws, so nothing here can sign.
 */
export function createColdOwnerAaClient(
  config: AaChainConfig,
  options: {
    nodeUrl: string;
    chainId: bigint;
    ownerAddress: string;
    transportFor?: TransportFactory;
    /** Impossible-estimate retries; defaults to aaEstimateRetriesFor(chainId) (check scripts pass a no-wait policy). */
    estimateRetries?: { attempts: number; delayMs: number };
  },
): AaClientBundle {
  assertFeatureAllowed('cold-aa', eip155Caip2(options.chainId));
  if (config.chain !== eip155Caip2(options.chainId)) {
    throw new Error(`These smart-account settings are for ${String(config.chain)}, not ${eip155Caip2(options.chainId)}. Nothing was prepared.`);
  }
  const refusal = coldOwnerAaRefusal(config, options.ownerAddress);
  if (refusal) throw new Error(refusal);
  return createAaClient({
    nodeUrl: options.nodeUrl,
    bundlerUrl: config.bundlerUrl!,
    factory: KERNEL_V3_3.factory,
    chainId: options.chainId,
    accountIndex: COLD_AA_ACCOUNT_INDEX,
    accountType: 'kernel-v3.3',
    kernel: {
      metaFactory: config.kernelMetaFactory,
      implementation: KERNEL_V3_3.implementation,
      ecdsaValidator: KERNEL_V3_3.ecdsaValidator,
    },
    ...(options.transportFor ? { transportFor: options.transportFor } : {}),
    ...(options.estimateRetries ? { estimateRetries: options.estimateRetries } : {}),
  });
}

/**
 * A DerivedAccount stand-in carrying only the owner's public address, for
 * quote-time work (counterfactual address, nonce, gas estimation with the
 * spec's stub signature). It cannot sign, so no key material is ever
 * resident while the user reads the confirm screen; the real signer is
 * re-derived through WalletContext.signWith only for the final send.
 */
export function addressOnlyOwner(address: string): DerivedAccount {
  return {
    chainId: EVM_CHAIN_ID,
    path: '',
    publicKey: new Uint8Array(0),
    address,
    sign: () => {
      throw new Error('Quote-time owner cannot sign; use signWith for the real send.');
    },
  };
}

/** The smart-account address (counterfactual or deployed) for an owner EOA. */
export function resolveAaSender(bundle: AaClientBundle, ownerAddress: string): Promise<string> {
  return bundle.client.getAddress(addressOnlyOwner(ownerAddress));
}

/** ERC-20 balanceOf(owner) through the bundle's node transport. */
export async function fetchTokenBalanceVia(
  node: JsonRpcTransport,
  contract: string,
  owner: string,
): Promise<bigint> {
  const result = (await node('eth_call', [
    { to: contract, data: toHex(encodeErc20BalanceOf(owner)) },
    'latest',
  ])) as string;
  return decodeUint256(result);
}

/** A token the quoted operation spends from the smart account. */
export interface AaTokenSpend {
  contract: string;
  amount: bigint;
  symbol: string;
}

/** Token-send details for display (smart-account ERC-20 sends). */
export interface AaTokenTransfer {
  contract: string;
  /** Final token recipient (the transfer() argument). */
  recipient: string;
  amount: bigint;
  symbol: string;
  decimals: number;
}

export interface AaSendQuote {
  kind: 'aa';
  /**
   * The deposit top-up headroom already included in verificationGasLimit
   * (0 when the account's EntryPoint deposit covers the margined prefund,
   * when a paymaster sponsors the operation, or when the deposit could not
   * be read; see aaQuoteGasFromEstimate). The limits are already padded as
   * the signing client pads them, so no wrapper pads them again.
   */
  depositTopUpHeadroom?: bigint;
  /**
   * Every call of the operation, in execution order. One call is encoded as
   * the account's single execute; several as one atomic batch (Kernel
   * ERC-7579 batch mode / SimpleAccount executeBatch — either way the whole
   * operation reverts if any call reverts).
   */
  calls: Call[];
  /** Display: the primary target (recipient of a plain send). */
  to: string;
  /** Total native value the calls send out of the smart account. */
  amount: bigint;
  /** Counterfactual (or deployed) smart-account address — the sender. */
  sender: string;
  /** The smart account's own balance; it pays amount + gas itself. */
  senderBalance: bigint;
  /** False means this send deploys the account (factory args included). */
  deployed: boolean;
  /**
   * The gas limits from the bundler's estimate, as the signing client would
   * sign them for that estimate (its padding, and the deposit top-up
   * headroom where it applies). Never includes the gas-estimate margin.
   */
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /**
   * The displayed worst-case fee, the most the wallet will sign for. Self-
   * paid: (sum of the three gas limits + the gas-estimate margin) ×
   * maxFeePerGas (gasMargin; phase 29 item 1 (a)). Sponsored and USDC-fee
   * quotes: 0n.
   */
  fee: bigint;
  /**
   * Self-paid quotes only (absent when sponsored or when the fee is paid in
   * USDC): the gas total of the limits above, the margin added to it for
   * `fee`, and its percentage (AA_GAS_ESTIMATE_MARGIN_PERCENT through
   * aaGasEstimateMarginPercentFor), so a screen can state the estimate, the
   * margin and the product.
   */
  gasMargin?: AaGasMargin;
  total: bigint;
  /** True when an ERC-7677 paymaster sponsors the gas (user fee = 0). */
  sponsored: boolean;
  accountType: AaAccountType;
  /** Present when the operation spends a token: the smart account's balance. */
  tokenSpend?: AaTokenSpend & { balance: bigint };
  /** Present for a smart-account ERC-20 send. */
  token?: AaTokenTransfer;
  /**
   * The smart account's EntryPoint deposit as read for this quote (self-paid
   * operations only; absent when sponsored or when the read failed, which
   * the funding checks count as zero). The EntryPoint takes the fee from
   * the deposit first (aaFeeFromBalance), so screens use it to explain why
   * a fee above the balance is still payable.
   */
  deposit?: bigint;
  /**
   * Slice p29-H: the part of `senderBalance` (wei) that this phone's earlier
   * operations from the same account, still waiting to be included on other
   * lanes, have set aside (./lanes.ts sumReservations). The quote's funding
   * checks used the balance less this amount, and the smart-account Max
   * leaves it out. Absent when nothing is set aside.
   */
  reservedForWaiting?: bigint;
  /**
   * Slice p29-H: present only on a quote the Send screen made for a send
   * eligible for parallel sends (./lanes.ts laneEligible): the root lane it
   * goes out on, chosen when the quote was made, and never changed after the
   * review (sendAa signs on exactly this lane or refuses). Absent: the
   * operation goes out on the spec's own key, as before this slice. Slice
   * p31-3: also present on an eligible session revocation
   * (sessions.ts prepareSessionRevoke).
   */
  rootLane?: AaQuoteRootLane;
  /**
   * Slice p33-15b: present only when the quote was made for a "Send again"
   * of an earlier operation of the same sender (AaResendPin), whatever the
   * route (the owner key with any fee payment, the passkey signer). The new
   * operation may then be signed only for exactly this nonce key and nonce,
   * so that only one of the two operations can ever be included:
   * checkAaQuoteBeforeApproval, sendAa and sendPasskeyCalls refuse it
   * otherwise ('resend-same-way' for another key, 'resend-moved' for another
   * nonce), before anything is signed. Absent for every other quote.
   */
  resendPin?: AaQuoteResendPin;
  /**
   * Present only when the amount came from the smart-account Max button
   * (prepareAaCalls option fromMax) and the re-quoted worst-case fee no
   * longer fitted beside it, so the quote lowered the amount (see
   * AA_MAX_TRIM_ROUNDS). `requested` is the amount the form held; `amount`
   * and `calls` above are what will be signed. Absent in every other case.
   *
   * `reason` says why, so the confirm sentence is true (the same rule as the
   * regular-account Max, send.ts maxAdjustmentReason, applied to the whole
   * operation's gas): 'fee' when the max fee per gas is above the one Max
   * reserved, or the worst-case fee rose otherwise; 'gas' when the per-gas
   * fee did not rise but the operation needs more gas than Max reserved;
   * 'balance' when neither rose, so the smart account's balance is lower
   * than at the Max tap. Absent when the caller passed no reservation
   * (prepareAaCalls option maxReserved), which reads as 'fee', the only
   * sentence there was before.
   */
  maxAdjustment?: { requested: bigint; reason?: MaxAdjustmentReason };
  /**
   * 'kernel-7702' only. upgrade = true means the account is still a plain
   * EOA and THIS operation carries the EIP-7702 authorization (the confirm
   * screen must say so); false means it is already delegated to `delegate`.
   */
  eip7702?: { upgrade: boolean; delegate: string };
  /**
   * True when the sender is a RECOVERED Kernel account (phase 8 item 4):
   * its address is not derivable from the owner's seed, and the confirm
   * screens say so.
   */
  recovered?: boolean;
  /**
   * True when the operation is signed by the account's PASSKEY (phase 8
   * item 3, ./passkeys.ts preparePasskeyCalls): the passkey nonce key and
   * stub signature were used for the estimate, and only sendPasskeyCalls may
   * submit it. sendAa (the owner-key path) refuses such a quote.
   */
  passkey?: boolean;
  /**
   * Present only when the network fee is paid in USDC through a token
   * paymaster (./token-gas.ts). `fee` is 0n (no ETH is charged for gas) and
   * the worst case is `tokenGas.maxTokenCharge`. Circle's paymaster (phase
   * 13 item 2): the quote is made WITHOUT a bundler estimate (its estimation
   * stub needs a permit signed by the account, i.e. the owner key, which is
   * never loaded at quote time), so the gas fields above are 0n. An
   * ERC-7677 paymaster (tokenGas.source 'erc7677', phase 14 item 3): the
   * stub needs no signature, so the quote carries the bundler's padded
   * estimate in the gas fields above, and `calls[0]` is the exact approval.
   */
  tokenGas?: AaTokenGas;
}

/**
 * The USDC-fee part of a smart-account quote (./token-gas.ts builds it).
 * maxTokenCharge is the worst case the confirm screen shows; sendAa passes it
 * to the engine's paymaster transport as maxTokenCharge and refuses to sign
 * any permit above it, so the final charge can never exceed what the user
 * saw (packages/chains-evm/src/token-paymaster.ts: the prefund pulled in
 * validation is the most the operation can cost; postOp only refunds).
 */
export interface AaTokenGas {
  /** Circle's paymaster (CIRCLE_TOKEN_PAYMASTER_V07.testnetAddress on Base Sepolia). */
  paymaster: string;
  /** The fee token; equals the paymaster's on-chain token(). */
  token: string;
  symbol: string;
  /** tokenDecimals() of the paymaster. */
  decimals: number;
  /** The worst-case charge in token base units (the permit's exact value cap). */
  maxTokenCharge: bigint;
  /** The EntryPoint prefund in wei the worst case converts (maxCost). */
  requiredPrefundWei: bigint;
  /** additionalGasCharge * maxFeePerGas + requiredPrefundWei. */
  worstCaseWei: bigint;
  /** fetchPrice(): base units of the token per 1e18 wei, from the paymaster's oracle. */
  nativeTokenPrice: bigint;
  /** feeSpread() in basis points, read from the paymaster. */
  feeSpreadBips: bigint;
  /** additionalGasCharge() of the paymaster (gas). */
  additionalGasCharge: bigint;
  /** oracle() of the paymaster. */
  oracle: string;
  /** The smart account's fee-token balance as read for the quote. */
  tokenBalance: bigint;
  /** verification + call + preVerification gas assumed for the worst case. */
  estimationGasCeiling: bigint;
  /** paymasterVerificationGasLimit assumed for the worst case (and the stub). */
  paymasterVerificationGasLimit: bigint;
  /** paymasterPostOpGasLimit used for the worst case and the operation. */
  paymasterPostOpGasLimit: bigint;
  /**
   * Absent: Circle's permissionless on-chain paymaster (the fields above
   * mean what they say). 'erc7677': a PERMISSIONED token paymaster reached
   * over ERC-7677 on the configured bundler endpoint (Pimlico's ERC-20
   * paymaster on Ethereum Sepolia; packages/chains-evm/src/
   * erc7677-token-paymaster.ts). For that source the Circle-only fields
   * carry: nativeTokenPrice = the exchange rate Pimlico's stub answer
   * offered (same unit: token base units per 1e18 wei); feeSpreadBips = 0n
   * (there is no on-chain spread; the markup is inside the rate);
   * additionalGasCharge = the stub's postOpGas; oracle = '' (no on-chain
   * oracle); estimationGasCeiling = verification + call + preVerification
   * gas of the padded bundler estimate; and `erc7677` below holds the rest.
   */
  source?: 'erc7677';
  erc7677?: AaErc7677TokenGas;
}

/**
 * The ERC-7677 token-paymaster part of a USDC-fee quote (./token-gas.ts
 * builds it). maxTokenCharge (above) is BOTH the displayed worst case and the
 * exact amount the operation's first call approves; the engine transport
 * refuses final paymaster data whose bound exceeds it, and the token
 * contract refuses any transferFrom above the approval.
 */
export interface AaErc7677TokenGas {
  /** The vendor that sets the rate and signs each operation ("Pimlico"). */
  vendor: string;
  /** The bound over the padded estimate at the stub's terms, before the headroom. */
  boundAtQuote: bigint;
  /** Headroom (percent) added to boundAtQuote to give maxTokenCharge. */
  headroomPercent: bigint;
  /** Fixed postOp gas the paymaster charges for (from its signed data). */
  postOpGas: bigint;
  /** Constant fee in token base units (0n unless the paymaster data carries one). */
  constantFee: bigint;
  /** Where the paymaster sends the charge (its treasury, from the signed data). */
  treasury: string;
  /** Whether the paymaster is staked in the EntryPoint on this chain. */
  staked: boolean;
  /** The approval the paymaster already had before this operation (replaced by it). */
  allowanceBefore: bigint;
}

/**
 * Gas assumed for verification + call + preVerification when the USDC worst
 * case is computed before the biometric gate. It is the engine's own
 * default for the stub permit (createCirclePaymasterTransport,
 * packages/chains-evm/src/token-paymaster.ts line 699), passed explicitly so
 * the figure on the confirm screen and the stub permit signed at send time
 * are the same number.
 */
export const TOKEN_GAS_ESTIMATION_CEILING = 1_500_000n;

/**
 * Padding on the bundler's estimate for USDC-fee operations: the values of
 * the live Base Sepolia proof (scripts/testnet/token-gas-smoke.mjs line 604,
 * userOpHash 0x49f93a11…f7f6 accepted by ZeroDev's bundler on 2026-10-04),
 * kept identical so the app runs the configuration that was proven.
 */
export const TOKEN_GAS_PADDING_PCT = { verification: 110, call: 130, preVerification: 105 } as const;

/** Refusal when a USDC-fee quote reaches an account type it was never offered for. */
export const TOKEN_GAS_ACCOUNT_REFUSAL =
  'Paying the network fee in USDC needs a Kernel v3.3 smart account at its own address that pays its own ' +
  'gas (no sponsoring paymaster). Nothing was signed; review the send again.';

/** Convenience alias: a quote for any list of calls. */
export type AaCallsQuote = AaSendQuote;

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
 * Where a smart-account operation was submitted from (phase 20 item 3): the
 * pending-operation registry (./pending-transactions.ts) records every
 * operation the bundler accepted, so Activity can show its status and "Check
 * status" whichever screen sent it, and say where to try again when the
 * bundler dropped it ("Send again" exists only for 'send').
 *  - 'send': the Send screen; 'swap': Swap; 'staking': Staking;
 *  - 'session-setup': a session key installed or revoked by the OWNER key
 *    (Sessions, subscriptions, recurring payments and swaps, and an
 *    ERC-7715 grant requested by a dApp is 'walletconnect' / 'browser');
 *  - 'session-op' / 'recurring-payment' / 'dca-swap': an operation signed by
 *    a session key held on this phone (sessions.ts sendSessionCalls);
 *  - 'walletconnect' / 'browser': a connected app's request, over
 *    WalletConnect or from the in-app browser;
 *  - 'multisig': a multi-signature account's operation this phone submitted;
 *  - 'bridge': a transfer sent from the Bridge screen (wallet/bridge.ts);
 *  - 'cold-aa': a watched owner's smart-account operation signed by an
 *    off-line signer (phase 23 item 5, wallet/cold-aa.ts);
 *  - 'handle': a step of a wallet handle (an ENS name) sent from the
 *    Wallet handle (ENS) screen by a smart account (phase 23 item 6,
 *    wallet/handle.ts; the kind added after pass p23-handle);
 *  - 'lending': a supply or withdrawal sent from the Lend screen by a smart
 *    account (phase 26 item 2, wallet/lending.ts);
 *  - 'other': every other sendAa caller (guardians, passkeys, owner change,
 *    inheritance), which passes no kind.
 */
export type AaOperationKind =
  | 'send'
  | 'swap'
  | 'staking'
  | 'session-setup'
  | 'session-op'
  | 'recurring-payment'
  | 'dca-swap'
  | 'walletconnect'
  | 'browser'
  | 'multisig'
  | 'bridge'
  | 'cold-aa'
  | 'handle'
  | 'lending'
  | 'other';

/** What the Send screen's "Send again" can pre-fill (public data only; see pending-transactions.ts). */
export interface AaOperationResend {
  recipient: string;
  /** Decimal base units. */
  amount: string;
  decimals: number;
  symbol: string;
  /** CAIP-19 id of a tracked token; null for the network's coin. */
  tokenId: string | null;
}

/** sendAa's optional fourth argument: where the operation comes from. */
export interface AaSendMeta {
  kind: AaOperationKind;
  /** Only the Send screen passes a pre-fill; everything else null. */
  resend?: AaOperationResend | null;
}

/**
 * One operation the bundler accepted, from ANY submission path of this
 * wallet: sendAa (Send, Swap, Staking, Sessions' installs and revokes,
 * WalletConnect and the in-app browser, multisig submits, guardians,
 * passkeys) and sessions.ts sendSessionCalls (operations signed by a
 * session key on this phone). Public data only: no key, no signer object,
 * no bundler URL (the URL can carry a project id). `bundler` is the
 * transport the operation went through, for listeners that read its status
 * at once; it is never stored.
 *
 * Unlike AaSentEvent (sendAa only, carrying the quote, which the spending
 * recorder counts), this event carries no amounts, so firing it from the
 * session-key path cannot count a payment twice.
 */
export interface AaOperationSentEvent {
  /** CAIP-2 id of the operation's network. */
  chain: string;
  userOpHash: string;
  /** The smart account (or upgraded EOA) that runs the operation. */
  sender: string;
  /** The account of this wallet the operation belongs to: the owner EOA, a session's owner, a multisig's local signer. */
  owner: string;
  bundler: JsonRpcTransport;
  /** Unix milliseconds when the bundler accepted it. */
  sentAt: number;
  kind: AaOperationKind;
  resend: AaOperationResend | null;
  /**
   * Present, and then always 'pre-checked', only when the operation's gas
   * limits came from the estimate checked before the device prompt because
   * the bundler's send-time estimate was impossible (pass p28-emu2; the
   * engine's GasEstimateSource). Absent for every other operation. The
   * pending registry keeps it with the record (pending-transactions.ts), so
   * Activity's pending card can say so.
   */
  gasEstimate?: 'pre-checked';
  /**
   * Slice p29-G: the full EntryPoint nonce of the signed operation (its lane
   * in the upper 192 bits, its sequence in the lower 64), set by
   * submitWithPendingRecord from the operation the engine's beforeSend hook
   * receives. The pending registry stores it with the record
   * (pending-transactions.ts), so ./lanes.ts can tell whether the operation
   * still holds its place. Absent on the acceptance events the callers fire
   * (the registry keeps the one the before-broadcast record stored).
   */
  nonce?: bigint;
  /**
   * Slice p29-H: what the operation sets aside while it waits (its coin
   * amount plus its displayed worst-case fee, and the tokens it spends; see
   * aaQuoteReservation). The pending registry stores it with the record, and
   * the next quote of the same account subtracts it from the balance until
   * the record is included, its place used, or dropped (./lanes.ts
   * sumReservations). Absent when the operation sets nothing aside or its
   * path does not say (an old record reserves nothing).
   */
  reserve?: { native: bigint; tokens: readonly { contract: string; amount: bigint }[] };
}

export type AaOperationSentListener = (event: AaOperationSentEvent) => void | Promise<unknown>;

const operationSentListeners = new Set<AaOperationSentListener>();

/**
 * Subscribes to every smart-account operation the bundler accepted (see
 * AaOperationSentEvent). WalletContext registers the pending-operation
 * recorder once (pending-transactions.ts pendingUserOpRecorder). Returns the
 * unsubscribe function.
 */
export function addAaOperationSentListener(listener: AaOperationSentListener): () => void {
  operationSentListeners.add(listener);
  return () => {
    operationSentListeners.delete(listener);
  };
}

/**
 * Best-effort fan-out of an accepted operation: a failing listener never
 * affects the operation, which the bundler already holds. Called by sendAa
 * and sessions.ts sendSessionCalls, exactly once per accepted operation and
 * never for a refused one (it runs only after eth_sendUserOperation
 * returned a hash).
 */
export function notifyAaOperationSent(event: AaOperationSentEvent): void {
  for (const listener of [...operationSentListeners]) {
    try {
      const result = listener(event);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      // Bookkeeping only.
    }
  }
}

/**
 * The operation an AaOperationSentEvent describes, minus what is only known
 * at the moment it is handed to the bundler (the userOpHash and the time).
 */
export type AaOperationBase = Omit<AaOperationSentEvent, 'userOpHash' | 'sentAt'>;

/** What a before-broadcast record found ('created' / 'existed' / 'failed'; pending-transactions.ts). */
export type AaBroadcastRecordState = 'created' | 'existed' | 'failed';

/**
 * Records an operation BEFORE it is handed to the bundler and removes that
 * record again when the bundler refuses it (phase 23 item 8). WalletContext
 * registers the pending registry's (pending-transactions.ts
 * pendingUserOpBroadcastRecorder). Separate from the operation-sent channel,
 * whose listeners keep their meaning: "the bundler accepted it".
 */
export interface AaBroadcastRecorder {
  record(event: AaOperationSentEvent): Promise<AaBroadcastRecordState>;
  forget(event: AaOperationSentEvent): Promise<void>;
  /**
   * The bundler returned this operation's receipt to the app (it is
   * included): the record may go (settleAaOperationIncluded). Optional, so a
   * recorder that keeps nothing pending need not implement it.
   */
  settle?(key: { chain: string; userOpHash: string }): Promise<void>;
  /**
   * Slice p29-G: the smart-account operations this recorder still lists as
   * pending on this phone, for the "an earlier operation is still waiting"
   * guard (checkAaLaneFree). Optional: a recorder that keeps nothing pending
   * need not implement it, and then the guard knows of no earlier operation.
   */
  pending?(): Promise<readonly PendingUserOpRecord[]>;
}

const broadcastRecorders = new Set<AaBroadcastRecorder>();

/** One recorder and what its before-broadcast record found. */
type RecorderState = [AaBroadcastRecorder, AaBroadcastRecordState];

/** Registers a before-broadcast recorder. Returns the unsubscribe function. */
export function addAaBroadcastRecorder(recorder: AaBroadcastRecorder): () => void {
  broadcastRecorders.add(recorder);
  return () => {
    broadcastRecorders.delete(recorder);
  };
}

/**
 * Tells every registered recorder that the bundler has returned the receipt
 * of this operation to the app, so its "Pending on this phone" record can go
 * (pass p28-emu5 finding 6). Until this existed a record was settled only by
 * Activity: its re-read (on focus and every PENDING_POLL_MS while Activity is
 * shown on that network and account, PENDING_USEROP_CHECKS_PER_REFRESH
 * operations per re-read) or the card's "Check status". An operation whose
 * own screen had already read the receipt (the Lend screen's "Supplied …"
 * line comes from it) therefore stayed listed until Activity was opened on
 * that network and got to it. The evidence is a receipt from
 * eth_getUserOperationReceipt, which those two accept too
 * (pending-transactions.ts checkUserOperation, which also settles an
 * operation whose lookup by hash names the block that included it), so
 * nothing is called settled without having been read.
 * Bookkeeping only: a recorder's error is ignored.
 */
export async function settleAaOperationIncluded(chain: string, userOpHash: string): Promise<void> {
  for (const recorder of [...broadcastRecorders]) {
    if (!recorder.settle) continue;
    try {
      await recorder.settle({ chain, userOpHash });
    } catch {
      // Bookkeeping only.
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

/** How many accepted operations that used the stand-in are remembered in memory (judgement: far more than one screen shows). */
const GAS_STAND_IN_MEMORY = 64;
/** Lower-case userOpHashes of accepted operations whose gas limits came from the pre-checked estimate, oldest first. */
const gasStandInHashes = new Set<string>();

/**
 * Records that the accepted operation `userOpHash` used the pre-checked
 * estimate (submitWithPendingRecord calls it). Memory only, at most
 * GAS_STAND_IN_MEMORY entries: the result screens read it right after the
 * send (aaGasStandInUsed); the lasting copy is the pending record's
 * `gasEstimate`.
 */
function rememberGasStandIn(userOpHash: string): void {
  const key = userOpHash.toLowerCase();
  gasStandInHashes.delete(key);
  gasStandInHashes.add(key);
  while (gasStandInHashes.size > GAS_STAND_IN_MEMORY) {
    const oldest = gasStandInHashes.values().next().value;
    if (oldest === undefined) break;
    gasStandInHashes.delete(oldest);
  }
}

/**
 * True when the operation this phone sent as `userOpHash` (since the app
 * started) had its gas limits from the pre-checked estimate, the stand-in
 * for an impossible send-time estimate (pass p28-emu2). The result screens
 * show AA_GAS_STAND_IN_SENTENCE then, and only then. Exported for the
 * screens and scripts/check-aa.mjs.
 */
export function aaGasStandInUsed(userOpHash: string | null | undefined): boolean {
  return typeof userOpHash === 'string' && gasStandInHashes.has(userOpHash.toLowerCase());
}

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
 * How submitWithPendingRecord's operation was accepted:
 *  - 'answer': the bundler accepted it; `result` is the submission's own
 *    result (the engine's, with the bundler's userOpHash);
 *  - 'found-after-error': the bundler answered with an error, and its lookup
 *    by the device's userOpHash then found the operation. Only that hash and
 *    the signed operation the beforeSend hook received are known; there is
 *    no submission result.
 */
export type AaSubmission<T> =
  | { accepted: 'answer'; result: T }
  | { accepted: 'found-after-error'; userOpHash: string; userOp: UserOperation };

/**
 * Runs one smart-account submission with the pending record written BEFORE
 * eth_sendUserOperation (phase 23 item 8). `submit` receives the engine's
 * beforeSend hook (SmartAccountClient.sendCalls / submitPreparedUserOperation),
 * which the client calls with the signed operation and its userOpHash
 * (computed on the device) right before the request; every registered
 * recorder is awaited there, so the record exists before the request leaves
 * the device. Afterwards:
 *
 *  - accepted: the result is returned; the caller fires
 *    notifyAaOperationSent as before (the registry merges it into the record);
 *  - no answer in time (the engine's BroadcastTimeoutError): the record
 *    stays and BroadcastOutcomeUnknownError reports the outcome as unknown
 *    (never "not sent"); the quote was claimed before (claimQuoteForSubmission),
 *    so the same quote cannot go out again;
 *  - an HTTP 5xx or a connection that failed before an answer was parsed
 *    (the engine's BroadcastUnansweredError): handled as the timeout;
 *  - any other failure after the hook ran (the bundler answered with an
 *    error, an HTTP 4xx): since 2026-12-20 (slice p31-10) the bundler is
 *    first asked ONCE for the operation by the device's userOpHash
 *    (eth_getUserOperationByHash through the operation's own bundler
 *    transport, bounded by BROADCAST_LOOKUP_TIMEOUT_MS), because a bundler
 *    can refuse a repeated eth_sendUserOperation although the first copy was
 *    accepted. Found (any object, as the pending card's Check status reads
 *    it, pending-transactions.ts checkUserOperation): the operation counts as
 *    accepted; the records stay, the spend is re-keyed as for an acceptance,
 *    and the answer is `{ accepted: 'found-after-error', userOpHash, userOp }`
 *    (the device's hash and the signed operation the hook received). There
 *    is no submission result on this path, so nothing the engine's result
 *    would carry (such as `gasEstimateSource`, which estimate the gas limits
 *    came from) is known, and the type makes every caller say what it uses
 *    in its place.
 *    Null, or a lookup that failed or ran out of time: a refusal as before,
 *    because a bundler's null proves nothing either way (ERC-7769 lets it
 *    answer null for an operation still in its mempool) and no bundler
 *    wording is relied on; the records THIS attempt created are removed, the
 *    spend this attempt counted is released, and the error is rethrown
 *    unchanged;
 *  - a failure before the hook (estimate, fee checks, signing): nothing was
 *    recorded, nothing to undo.
 *
 * An accepted operation is answered `{ accepted: 'answer', result }` with
 * `submit`'s own result.
 *
 * Recording is best effort: a recorder that fails or throws counts as
 * 'failed' and never stops the submission.
 *
 * `spend`, when given, is what the operation counts against the app's
 * spending limits (./broadcast-spend.ts): counted in the same hook, under the
 * device's userOpHash, right after the pending record; released after a
 * definite refusal (only what this attempt counted); kept when the outcome
 * is unknown (no answer in time, an HTTP 5xx, a dropped connection); on
 * acceptance re-keyed to the bundler's userOpHash when it differs, so the
 * acceptance recorders (sendAa's sent listener, the screens'
 * recordAcceptedSpend) find it and add nothing.
 *
 * Pass p28-emu2: when the accepted result carries the engine's
 * `gasEstimateSource` and it is 'pre-checked', the accepted userOpHash is
 * remembered (aaGasStandInUsed), so the screen that shows the result can say
 * so. Nothing else about the submission depends on it.
 */
export async function submitWithPendingRecord<T>(
  base: AaOperationBase,
  submit: (beforeSend: (op: UserOperation, userOpHash: string) => Promise<void>) => Promise<T>,
  spend: BroadcastSpend | null = null,
): Promise<AaSubmission<T>> {
  let announced: {
    event: AaOperationSentEvent;
    op: UserOperation;
    states: RecorderState[];
    spendStates: BroadcastSpendStates;
  } | null = null;
  const beforeSend = async (op: UserOperation, userOpHash: string): Promise<void> => {
    // Slice p29-G: the nonce the operation was signed for, from the signed
    // operation itself (the engine's BeforeSendHook passes the complete
    // UserOperation, whose `nonce` is a bigint), so the record knows its lane.
    const nonce = (op as { nonce?: unknown } | null)?.nonce;
    const event: AaOperationSentEvent = {
      ...base,
      userOpHash,
      sentAt: Date.now(),
      ...(typeof nonce === 'bigint' ? { nonce } : {}),
    };
    const states: RecorderState[] = [];
    for (const recorder of [...broadcastRecorders]) {
      let state: AaBroadcastRecordState;
      try {
        state = await recorder.record(event);
      } catch {
        state = 'failed';
      }
      states.push([recorder, state]);
    }
    const spendStates = await countSpendBeforeBroadcast(spend, userOpHash);
    announced = { event, op, states, spendStates };
  };
  let result: T;
  try {
    result = await submit(beforeSend);
  } catch (error) {
    const done = announced as { event: AaOperationSentEvent; op: UserOperation; states: RecorderState[]; spendStates: BroadcastSpendStates } | null;
    if (done) {
      if (isBroadcastOutcomeUnknown(error)) {
        // The spend stays counted: the operation may have gone through.
        throw new BroadcastOutcomeUnknownError({
          kind: 'userop',
          hash: done.event.userOpHash,
          chain: done.event.chain,
          recorded: done.states.some(([, state]) => state !== 'failed'),
          technical: error instanceof Error ? error.message : String(error),
          reason: broadcastOutcomeReasonOf(error) ?? 'timeout',
        });
      }
      // Slice p31-10: an error answer, but perhaps for an operation the bundler holds.
      const bundler = done.event.bundler;
      const lookup =
        typeof bundler === 'function'
          ? await lookUpOnceAfterError(() => bundler('eth_getUserOperationByHash', [done.event.userOpHash]), () => true)
          : { state: 'failed' as const, detail: 'no bundler transport' };
      if (lookup.state === 'found') {
        // Accepted: the records stay, the spend is the accepted operation's.
        await spendAccepted(spend, done.event.userOpHash, done.event.userOpHash, done.spendStates);
        return { accepted: 'found-after-error', userOpHash: done.event.userOpHash, userOp: done.op };
      }
      await releaseSpendAfterRefusal(spend, done.event.userOpHash, done.spendStates);
      for (const [recorder, state] of done.states) {
        if (state !== 'created') continue;
        try {
          await recorder.forget(done.event);
        } catch {
          // Bookkeeping only.
        }
      }
    }
    throw error;
  }
  const done = announced as { event: AaOperationSentEvent; op: UserOperation; states: RecorderState[]; spendStates: BroadcastSpendStates } | null;
  const returned = (result as { userOpHash?: unknown } | null)?.userOpHash;
  if (done) {
    await spendAccepted(spend, done.event.userOpHash, typeof returned === 'string' ? returned : done.event.userOpHash, done.spendStates);
  }
  if ((result as { gasEstimateSource?: unknown } | null)?.gasEstimateSource === 'pre-checked' && typeof returned === 'string') {
    rememberGasStandIn(returned);
  }
  return { accepted: 'answer', result };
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
 * Refuses (TokenGasChargeAboveLimitError) any USDC permit the paymaster
 * transport asks for that is not exactly the grant the confirm screen
 * described: owner = the smart account, spender = the quoted paymaster,
 * token = the quoted fee token on this chain, deadline = type(uint256).max
 * (the only deadline the paymaster passes), value at most the displayed
 * worst case. Returns nothing; throws on the first mismatch. Exported for
 * scripts/check-token-gas.mjs.
 */
export function assertTokenGasPermit(
  permit: PermitRequest,
  expected: { account: string; tokenGas: AaTokenGas; chainId: bigint },
): void {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const m = permit.message;
  if (
    !same(m.owner, expected.account) ||
    !same(m.spender, expected.tokenGas.paymaster) ||
    !same(permit.domain.verifyingContract, expected.tokenGas.token) ||
    BigInt(permit.domain.chainId) !== expected.chainId ||
    m.deadline !== PERMIT_DEADLINE_MAX
  ) {
    throw new Error(
      'The USDC permit the paymaster asked for does not match the reviewed send (owner, paymaster, token, ' +
        'network or deadline differ). Nothing was signed; review the send again.',
    );
  }
  if (m.value > expected.tokenGas.maxTokenCharge) {
    throw new TokenGasChargeAboveLimitError(m.value, expected.tokenGas.maxTokenCharge);
  }
}

/**
 * The SmartAccountClient for one USDC-fee send: the bundle's own spec, node
 * and bundler, plus the engine's local ERC-7677 transport for Circle's
 * paymaster in permit mode. It is built inside sendAa, after the biometric
 * gate, because the permit is signed AS THE ACCOUNT (the spec's ERC-1271
 * envelope over the permit digest) with the owner key that only exists
 * there. maxTokenCharge = the displayed worst case: the engine refuses final
 * paymaster data above it (TokenGasChargeAboveLimitError), and
 * assertTokenGasPermit refuses to sign any permit above it, the estimation
 * stub included.
 */
function tokenGasClient(
  bundle: AaClientBundle,
  owner: DerivedAccount,
  sender: string,
  tokenGas: AaTokenGas,
): SmartAccountClient {
  const signErc1271 = bundle.spec.signErc1271;
  if (!signErc1271) throw new Error(TOKEN_GAS_ACCOUNT_REFUSAL);
  const transport = createCirclePaymasterTransport({
    node: bundle.node,
    chainId: bundle.chainId,
    account: sender,
    paymaster: tokenGas.paymaster,
    token: tokenGas.token,
    entryPoint: ENTRYPOINT_V07,
    mode: 'permit',
    estimationGasCeiling: tokenGas.estimationGasCeiling,
    verificationGasLimit: tokenGas.paymasterVerificationGasLimit,
    postOpGasLimit: tokenGas.paymasterPostOpGasLimit,
    maxTokenCharge: tokenGas.maxTokenCharge,
    signPermit: (digest, permit) => {
      assertTokenGasPermit(permit, { account: sender, tokenGas, chainId: bundle.chainId });
      return signErc1271.call(bundle.spec, owner, digest, { chainId: bundle.chainId, account: sender });
    },
  });
  return new SmartAccountClient({
    chainId: bundle.chainId,
    entryPoint: ENTRYPOINT_V07,
    bundler: bundle.bundler,
    node: bundle.node,
    spec: bundle.spec,
    paymaster: { transport },
    gasPaddingPct: { ...TOKEN_GAS_PADDING_PCT },
    estimateRetries: bundle.estimateRetries ?? aaEstimateRetriesFor(bundle.chainId),
  });
}

/**
 * The approval an ERC-7677 USDC-fee quote must carry as its FIRST call:
 * approve(paymaster, maxTokenCharge) on the fee token, exactly. sendAa
 * checks the quote against it before anything is signed, so the amount the
 * confirm screen showed is the amount the token contract will let the
 * paymaster take. Exported for scripts/check-token-gas.mjs.
 */
export function assertErc7677ApprovalCall(quote: Pick<AaSendQuote, 'calls' | 'tokenGas'>): void {
  const tg = quote.tokenGas;
  if (!tg || tg.source !== 'erc7677') throw new Error('Not an ERC-7677 USDC-fee quote.');
  const expected = erc7677TokenApproveCall(tg.token, tg.paymaster, tg.maxTokenCharge);
  const first = quote.calls[0];
  const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (
    !first ||
    first.to.toLowerCase() !== expected.to.toLowerCase() ||
    first.value !== 0n ||
    !sameBytes(first.data, expected.data)
  ) {
    throw new Error(
      `The operation does not start by approving exactly ${tg.maxTokenCharge} base units of ${tg.symbol} for the ` +
        'paymaster, as the confirm screen showed. Nothing was signed; review the send again.',
    );
  }
}

/**
 * Slice p33-13c: the transport the ERC-7677 USDC-fee route asks its gas
 * estimates of: the bundle's quote-side route (AaClientBundle
 * .erc7677QuoteBundler) when it has one, else the bundler itself (the same
 * object, so such a bundle behaves exactly as before).
 *
 * What was measured (the read-only probe scripts/testnet/
 * token-gas-pvg-probe.mjs, Ethereum Sepolia, 2026-12-26): for the same
 * USDC-fee operation, ZeroDev's project RPC as the app uses it estimated
 * preVerificationGas 79,303 (callGasLimit 45,619, verificationGasLimit
 * 211,649, paymasterPostOpGasLimit 82,788), and the same address with
 * ?provider=PIMLICO estimated 107,845 (50,180, 219,789, 47,693). The
 * submission of pass p33-1b, which carried 83,268 (105 percent of 79,303),
 * was refused in the wording of Pimlico's bundler: "preVerificationGas is
 * not enough, required: 96090, got: 83268". So the estimate is asked of the
 * bundler that judged the submission. That the plain address routes such a
 * submission to Pimlico's bundler is an observation, not documented
 * behaviour (./zerodev-provider-route.ts); if it stops holding, the refusal
 * comes back as it was, and nothing is signed that a Review did not show.
 *
 * A failed estimate on the route is NOT asked again of the plain address: an
 * estimate error can be a real revert of the operation, and the answer of the
 * other bundler is the one that led to the refusals. It is reported exactly
 * as an estimate failure always was.
 */
export function erc7677QuoteEstimateBundler(bundle: Pick<AaClientBundle, 'bundler' | 'erc7677QuoteBundler'>): JsonRpcTransport {
  return bundle.erc7677QuoteBundler ?? bundle.bundler;
}

/**
 * Slice p33-13c: the SmartAccountClient `bundler` of the ERC-7677 USDC-fee
 * route: eth_estimateUserOperationGas goes to erc7677QuoteEstimateBundler,
 * every other method (the submission, eth_sendUserOperation, and every
 * lookup) to the bundle's bundler. The submission stays on the configured
 * address on purpose: operations of this route submitted through it have been
 * found by the app's lookups before, and whether one submitted through the
 * provider route would be found through the plain address is not known.
 * Without a route this is the bundler itself.
 */
function erc7677EstimateTransport(bundle: Pick<AaClientBundle, 'bundler' | 'erc7677QuoteBundler'>): JsonRpcTransport {
  const route = bundle.erc7677QuoteBundler;
  const plain = bundle.bundler;
  if (route === undefined) return plain;
  return (method, params) => (method === 'eth_estimateUserOperationGas' ? route(method, params) : plain(method, params));
}

/**
 * Slice p33-13c: the fee floor an ERC-7677 USDC-fee quote is priced over
 * (./token-gas.ts erc7677Facts, before the stated minimum of slice p33-13b is
 * added on top): the quote-side route's (bundlerFeeFloor), when the bundle has
 * one and it answers; else the configured address's, exactly as before.
 *
 * What was measured (scripts/testnet/token-gas-pvg-probe.mjs, Ethereum
 * Sepolia, 2026-12-26): the plain address advertised 2 / 577,118 wei per gas
 * (priority / max), the PIMLICO route 23,100,000 / 23,734,399 (lowest tier
 * 22,000,000 / 22,604,190), and the submissions of pass p33-1b were refused
 * with "maxFeePerGas must be at least 22003142" and "maxPriorityFeePerGas must
 * be at least 22000000".
 *
 * Why a route that does not answer (an error, or no usable answer, which
 * bundlerFeeFloor reports as null) falls back to the plain address: the floor
 * only decides how high the quote is priced, and the quote is shown on the
 * Review and approved before anything is signed. Priced over the plain
 * address's floor, the quote is exactly what it was before this slice; the
 * worst that follows is the refusal of before, which signs and charges
 * nothing and which slice p33-13b learns from. Refusing the quote instead
 * would block a send that may well go through. The pre-prompt and send-time
 * floor checks (assertQuoteFeesMeetBundlerFloor) still read the plain address,
 * as before, and a quote priced over the route's higher floor passes them.
 */
export async function erc7677QuoteFeeFloor(
  bundle: Pick<AaClientBundle, 'bundler' | 'erc7677QuoteBundler'>,
): Promise<BundlerFeeFloor | null> {
  if (bundle.erc7677QuoteBundler !== undefined) {
    const routed = await bundlerFeeFloor(bundle.erc7677QuoteBundler);
    if (routed !== null) return routed;
  }
  return bundlerFeeFloor(bundle.bundler);
}

/**
 * The SmartAccountClient for one ERC-7677 USDC-fee send (phase 14 item 3):
 * the bundle's spec, node and bundler, plus the engine's
 * createErc7677TokenPaymasterTransport forwarding pm_getPaymasterStubData /
 * pm_getPaymasterData to the SAME bundler endpoint with the context
 * { token }. maxTokenCharge = the displayed worst case = the approval in the
 * operation's first call: the transport refuses final paymaster data whose
 * bound is above it (TokenGasChargeAboveLimitError) before the owner signs.
 * No key is needed for the paymaster: the owner signs only the operation.
 * Since slice p33-13c the client's gas estimates go to the bundle's
 * quote-side route when it has one (erc7677EstimateTransport); the paymaster
 * questions, the submission and the lookups stay on the bundler endpoint.
 */
// Exported for ./token-gas.ts (phase 28 item 1): the ERC-7677 quote's
// pre-prompt estimate is asked through this very client, so it estimates the
// operation sendAa will estimate (the same calls, fees and paymaster stub).
export function erc7677TokenGasClient(bundle: AaClientBundle, sender: string, quote: AaSendQuote): SmartAccountClient {
  const tokenGas = quote.tokenGas!;
  assertErc7677ApprovalCall(quote);
  const transport = createErc7677TokenPaymasterTransport({
    upstream: bundle.bundler,
    chainId: bundle.chainId,
    account: sender,
    token: tokenGas.token,
    paymaster: tokenGas.paymaster,
    entryPoint: ENTRYPOINT_V07,
    maxTokenCharge: tokenGas.maxTokenCharge,
  });
  return new SmartAccountClient({
    chainId: bundle.chainId,
    entryPoint: ENTRYPOINT_V07,
    // Slice p33-13c: the estimates (before the device prompt and at send time)
    // go to the quote-side route; the submission and the lookups do not.
    bundler: erc7677EstimateTransport(bundle),
    node: bundle.node,
    spec: bundle.spec,
    paymaster: { transport },
    gasPaddingPct: { ...TOKEN_GAS_PADDING_PCT },
    estimateRetries: bundle.estimateRetries ?? aaEstimateRetriesFor(bundle.chainId),
  });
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
 * One lane of one account as the guard reads it (./lanes.ts LaneId), with
 * the node its EntryPoint sequence is read from and the bundler asked about
 * this phone's earlier operations.
 */
export interface AaLaneContext extends LaneId {
  node: JsonRpcTransport;
  bundler: JsonRpcTransport;
}

/** EntryPoint v0.7 NonceManager.getNonce(address sender, uint192 key), as the engine's SmartAccountClient.getNonce calls it. */
const GET_NONCE_SIGNATURE = 'getNonce(address,uint192)';

/**
 * The sequence of `sender`'s lane `key`, read from the EntryPoint at
 * 'latest' (eth_call getNonce(sender, key), which returns `key << 64 |
 * sequence`). Throws when the answer is not a number or names another key
 * (the engine's getNonce refuses the same). Exported for the pending card
 * (components/PendingTransactions.tsx) and scripts/check-lanes.mjs.
 */
export async function readLaneSequence(node: JsonRpcTransport, sender: string, key: bigint): Promise<bigint> {
  const raw = await ethCall(
    node,
    ENTRYPOINT_V07,
    encodeFunctionCall(GET_NONCE_SIGNATURE, [
      { kind: 'address', value: sender },
      { kind: 'uint256', value: key },
    ]),
  );
  if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(raw)) {
    throw new Error('EntryPoint.getNonce did not return a number');
  }
  const nonce = BigInt(raw);
  if (laneKeyOfNonce(nonce) !== key) throw new Error('EntryPoint.getNonce returned a nonce for a different key');
  return sequenceOfNonce(nonce);
}

/** The nonce key a bundle's spec signs `owner`'s operations with: the spec's own (a passkey's) or the root lane. */
export function aaBundleLaneKey(bundle: Pick<AaClientBundle, 'spec'>, owner: DerivedAccount): bigint {
  return bundle.spec.getNonceKey ? bundle.spec.getNonceKey(owner) : ROOT_LANE_KEY;
}

/**
 * The lane a bundle's operations for `owner` from `sender` run on: `rootLane`
 * when a quote was given one (slice p29-H, AaSendQuote.rootLane), else the
 * spec's own key or the root lane 0.
 */
export function aaLaneOf(
  bundle: Pick<AaClientBundle, 'spec' | 'chainId' | 'node' | 'bundler'>,
  owner: DerivedAccount,
  sender: string,
  rootLane?: bigint,
): AaLaneContext {
  return {
    chain: eip155Caip2(bundle.chainId),
    sender,
    key: rootLane ?? aaBundleLaneKey(bundle, owner),
    node: bundle.node,
    bundler: bundle.bundler,
  };
}

/** This phone's pending smart-account records on `lane`, from every registered recorder, oldest first. */
async function phoneRecordsOnLane(lane: LaneId): Promise<PendingUserOpRecord[]> {
  return phoneRecordsWhere((record) => recordIsOnLane(record, lane));
}

/**
 * This phone's pending smart-account records for which `keep` is true, from
 * every registered recorder (each operation once), oldest first. A recorder
 * that cannot be read yields no record (see below).
 */
async function phoneRecordsWhere(keep: (record: PendingUserOpRecord) => boolean): Promise<PendingUserOpRecord[]> {
  const out: PendingUserOpRecord[] = [];
  const seen = new Set<string>();
  for (const recorder of [...broadcastRecorders]) {
    if (!recorder.pending) continue;
    let records: readonly PendingUserOpRecord[];
    try {
      records = await recorder.pending();
    } catch {
      // A registry that cannot be read at all yields no record: the guard
      // then knows of no earlier operation, as before this slice. It never
      // claims one it has not read.
      continue;
    }
    for (const record of records) {
      if (record.kind !== 'userop' || seen.has(record.userOpHash) || !keep(record)) continue;
      seen.add(record.userOpHash);
      out.push(record);
    }
  }
  return out.sort((a, b) => a.sentAt - b.sentAt);
}

/**
 * Whether an operation of THIS PHONE still occupies `lane` (./lanes.ts
 * laneVerdict). No network request at all when the registry lists nothing
 * on the lane (the common case). Otherwise, per record and only where it can
 * change the answer (./lanes.ts nextLaneRead): the lane's sequence at
 * 'latest' (read once per lane), the bundler's receipt, the bundler's own
 * lookup (eth_getUserOperationByHash). A failed read is recorded as failed,
 * never as an answer; the rules in ./lanes.ts decide what a failure means
 * (fail closed while the record is younger than the waiting age).
 */
export async function checkAaLaneFree(
  lane: AaLaneContext,
  nowMs: number = Date.now(),
): Promise<LaneVerdict<PendingUserOpRecord>> {
  const records = await phoneRecordsOnLane(lane);
  if (records.length === 0) return { kind: 'free' };
  return laneVerdict(await readRecordStates(lane, records, nowMs));
}

/**
 * The state of each of `records` (this phone's records of `account`), read
 * as checkAaLaneFree reads them: per record only the reads that can change
 * the answer (./lanes.ts nextLaneRead), each lane's sequence read once (a
 * record's own stored key; a record without one never asks for it), a failed
 * read recorded as failed.
 */
async function readRecordStates(
  account: Pick<AaLaneContext, 'node' | 'bundler' | 'sender'>,
  records: readonly PendingUserOpRecord[],
  nowMs: number,
): Promise<{ record: PendingUserOpRecord; state: LaneRecordState }[]> {
  const sequences = new Map<bigint, bigint | null>();
  const states: { record: PendingUserOpRecord; state: LaneRecordState }[] = [];
  for (const record of records) {
    const reads: LaneReads = {};
    for (let next = nextLaneRead(record, reads, nowMs); next !== null; next = nextLaneRead(record, reads, nowMs)) {
      if (next === 'lane') {
        // nextLaneRead asks for the lane only for a record with its own nonce.
        const key = recordLaneNonce(record)!.key;
        if (!sequences.has(key)) {
          sequences.set(key, await readLaneSequence(account.node, account.sender, key).catch(() => null));
        }
        reads.laneSequence = sequences.get(key) ?? null;
      } else if (next === 'receipt') {
        reads.receipt = await account.bundler('eth_getUserOperationReceipt', [record.userOpHash]).then(
          (receipt) => receipt !== null && typeof receipt === 'object',
          () => null,
        );
      } else {
        reads.bundlerReports = await account.bundler('eth_getUserOperationByHash', [record.userOpHash]).then(
          (op) => op !== null && typeof op === 'object',
          () => null,
        );
      }
    }
    states.push({ record, state: laneRecordState(record, reads, nowMs) });
  }
  return states;
}

/**
 * Slice p31-3b: the state of this phone's pending records whose userOpHash
 * is one of `userOpHashes`, read exactly as the guard reads them
 * (readRecordStates: the lane's sequence, the bundler's receipt and its own
 * lookup, each only where it can change the answer, a failed read recorded
 * as failed). A hash this phone holds no pending record of is simply absent
 * from the result. The Sessions screen uses it to tell whether a
 * permission's set-up can still be included and whether its revocation has
 * waited at the bundler longer than LANE_WAITING_AGE_MS. When no bundler is
 * configured, `account.bundler` may be a transport that always fails: the
 * bundler's reads then count as failed reads.
 */
export async function readPhoneOperationStates(
  account: Pick<AaLaneContext, 'node' | 'bundler' | 'sender'>,
  userOpHashes: readonly string[],
  nowMs: number = Date.now(),
): Promise<{ record: PendingUserOpRecord; state: LaneRecordState }[]> {
  const wanted = new Set(userOpHashes.map((h) => h.toLowerCase()));
  if (wanted.size === 0) return [];
  const records = await phoneRecordsWhere((record) => wanted.has(record.userOpHash.toLowerCase()));
  return records.length === 0 ? [] : readRecordStates(account, records, nowMs);
}

/**
 * An operation's userOpHash as the app's sentences name it: its first six
 * characters ("0x" and four hex digits) and its last four, joined by an
 * ellipsis. The guard's refusal (AaLaneBusyError) and the Review line of a
 * send that takes a dropped operation's place (aaQuoteDroppedNotice) both
 * use it, so the two name an operation the same way.
 */
export function shortUserOpHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

/**
 * The guard's refusal: an earlier operation of this phone still occupies the
 * lane ('busy'), or one younger than the waiting age could not be checked
 * ('unchecked'). `signed` says whether the operation being refused was
 * already signed (an off-line signature at cold-signing's Submit): then the
 * sentence says only that nothing was sent. describeAaError shows `title`
 * and the message.
 */
export class AaLaneBusyError extends Error {
  readonly title: string;
  readonly reason: 'busy' | 'unchecked';
  readonly signed: boolean;
  /** The earlier operation's userOpHash (lower-case), as Pending on this phone lists it. */
  readonly earlier: string;
  /** The earlier operation's full nonce (decimal) when its record stores one, else null (cold-aa.ts compares it). */
  readonly earlierNonce: string | null;
  constructor(reason: 'busy' | 'unchecked', earlier: string, signed = false, earlierNonce: string | null = null) {
    const sentence =
      reason === 'busy'
        ? t(signed ? 'aa.lane.busySigned' : 'aa.lane.busy')
        : t(signed ? 'aa.lane.uncheckedSigned' : 'aa.lane.unchecked');
    super(`${sentence}\n\n${t('aa.lane.earlier', { hash: shortUserOpHash(earlier) })}`);
    this.name = 'AaLaneBusyError';
    this.title = t(reason === 'busy' ? 'aa.lane.busyTitle' : 'aa.lane.uncheckedTitle');
    this.reason = reason;
    this.signed = signed;
    this.earlier = earlier;
    this.earlierNonce = earlierNonce;
  }
}

/** True for the guard's refusal (by name too, so a copy of this module loaded by a check script is recognised). */
export function isAaLaneBusyError(error: unknown): error is AaLaneBusyError {
  return error instanceof AaLaneBusyError || (error as { name?: unknown } | null)?.name === 'AaLaneBusyError';
}

/**
 * Refuses, with an AaLaneBusyError, an operation for `lane` while an earlier
 * operation of this phone still occupies it, or while one younger than the
 * waiting age could not be checked (checkAaLaneFree). Resolves otherwise.
 */
export async function assertAaLaneFree(
  lane: AaLaneContext,
  options: { signed?: boolean; nowMs?: number } = {},
): Promise<void> {
  const verdict = await checkAaLaneFree(lane, options.nowMs ?? Date.now());
  if (verdict.kind === 'free') return;
  throw new AaLaneBusyError(verdict.kind, verdict.record.userOpHash, options.signed === true, verdict.record.nonce ?? null);
}

/**
 * The lane each quote will be sent on, registered where the quote is made
 * (prepareAaCalls, ./token-gas.ts; ./passkeys.ts carries it to the passkey
 * quote), so checkAaQuoteBeforeApproval runs the guard before the device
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
 * The "Send again" pin (slice p29-H): the account and the full nonce of the
 * dropped operation being sent again, from its pending record (only a record
 * that stores its nonce gives one). A quote for another account ignores it.
 */
export interface AaResendPin {
  /** The dropped operation's smart account (or upgraded EOA). */
  sender: string;
  /** Its nonce key (its lane). */
  nonceKey: bigint;
  /** Its full EntryPoint nonce (key and sequence). */
  nonce: bigint;
  /**
   * Slice p29-J: the dropped operation's userOpHash (lower case), so the
   * Review tells apart the operation being sent again, about which it says
   * nothing, from ANOTHER dropped operation of the same place, which it
   * names (aaQuoteDroppedNotice). Without it every dropped operation of the
   * pinned place counts as the one being sent again.
   */
  userOpHash?: string;
}

/**
 * prepareAaCalls option `lanes`: set only by the Send screen for its own
 * smart-account send. `resendOf` is the "Send again" pin: on an eligible
 * quote the new operation takes exactly the dropped operation's place (its
 * lane and nonce), so the dropped one can never also be included.
 */
export interface AaSendScreenLanes {
  sendScreen: true;
  resendOf?: AaResendPin;
}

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

/** AaSendQuote.rootLane: where an eligible Send-screen quote goes out (see planAaQuoteLanes). */
export interface AaQuoteRootLane {
  /** The root lane's nonce key, 0 to 3. */
  key: bigint;
  /**
   * The deposit counts as zero for the deposit top-up headroom and the
   * funding checks (the engine's RootLaneOption.depositAsZero): above lane
   * 0, or whenever another root lane of the account holds a waiting
   * operation, whose fee the EntryPoint may take from the same deposit first.
   */
  depositAsZero: boolean;
  /** Another root lane of the account holds an operation of this phone that is still waiting (the Review line). */
  alongsideWaiting: boolean;
  /** "Send again": the full nonce the operation must be signed for; null when not pinned to one. */
  pinnedNonce: bigint | null;
  /**
   * Slice p29-J: the lane was allocated because this phone's only record on
   * it is 'dropped' (./lanes.ts allocateRootLane, `reusesDropped`; for "Send
   * again", the pinned lane's class is 'dropped').
   */
  reusesDropped: boolean;
  /**
   * Slice p29-J: the dropped operation of this phone whose place in the
   * account's order this quote takes, when it is NOT the operation being
   * sent again: a record on this lane in state 'dropped' whose full nonce is
   * exactly the nonce read for this quote (`nonce`). The Review names it
   * (aaQuoteDroppedNotice), and the operation is then signed only for that
   * nonce (the check before the device prompt and rootLaneSignGuard), so
   * what the Review said stays true. Null otherwise.
   */
  takesPlaceOf: { userOpHash: string; nonce: bigint } | null;
  /**
   * Slice p31-3: the userOpHash (lower case) of the earlier operation of the
   * same permission this revocation was placed behind, when the reads at the
   * quote showed that operation still waiting or held (lanes.ts
   * stateOccupiesLane): the guard then refuses the revocation until it is
   * included, and the revoke confirm says why. Null otherwise, including
   * while that operation is too young to check (the guard then refuses with
   * its own sentence), and for every quote that is not a revocation.
   */
  follows: string | null;
}

/** Why a parallel-send rule refused a quote or a send (AaLaneRefusalError). */
export type AaLaneRefusalReason = 'full' | 'resend-moved' | 'resend-same-way';

/**
 * Refusal of the parallel-send rules (slice p29-H), always before anything
 * is signed:
 *  - 'full': every root lane of the account holds an operation of this
 *    phone that is still waiting (MAX_WAITING_PER_ACCOUNT of them);
 *  - 'resend-moved': "Send again" is pinned to the dropped operation's place
 *    in the account's order, and that place has been used since (the dropped
 *    operation may have been included after all);
 *  - 'resend-same-way': "Send again" of an operation from a lane this send
 *    would not take (sent another way: another fee payment or signer), which
 *    would leave the dropped operation able to go through as well.
 * describeAaError shows `title` and the message.
 */
export class AaLaneRefusalError extends Error {
  readonly title: string;
  readonly reason: AaLaneRefusalReason;
  constructor(reason: AaLaneRefusalReason) {
    // The sentences say "four": MAX_WAITING_PER_ACCOUNT, the approved cap
    // (app/scripts/check-lanes.mjs checks that they agree).
    super(t(reason === 'full' ? 'aa.lanes.full' : reason === 'resend-moved' ? 'aa.lanes.resendMoved' : 'aa.lanes.resendSameWay'));
    this.name = 'AaLaneRefusalError';
    this.reason = reason;
    this.title = t(
      reason === 'full' ? 'aa.lanes.fullTitle' : reason === 'resend-moved' ? 'aa.lanes.resendMovedTitle' : 'aa.lanes.resendSameWayTitle',
    );
  }
}

/** True for AaLaneRefusalError (by name too, so a copy of this module loaded by a check script is recognised). */
export function isAaLaneRefusalError(error: unknown): error is AaLaneRefusalError {
  return error instanceof AaLaneRefusalError || (error as { name?: unknown } | null)?.name === 'AaLaneRefusalError';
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
 * The Send screen's refusal, before any quote, of a "Send again" whose
 * earlier operation went out on another nonce key than the one the new send
 * would be signed on (`routeKey`: 0 for a fee paid in USDC, the passkey
 * validator's key for the passkey signer): such a send cannot take that
 * operation's place, so the earlier operation would stay able to go through
 * as well. Null when nothing needs refusing (no pin, or a pin on the route's
 * own key). Slice p33-15b: until then a pin on lane 0, or on a passkey's key,
 * was let through here (only lanes 1 to 3 were refused), so a lane-0 "Send
 * again" through the passkey signer went out on the passkey's lane beside
 * the earlier operation. The quote functions hold the same rule themselves
 * (prepareAaCalls, ./token-gas.ts, ./passkeys.ts), and so does the signing
 * (sendAa, sendPasskeyCalls); this is only the earliest refusal.
 */
export function aaResendNeedsSameWay(resendOf: AaResendPin | null | undefined, routeKey: bigint): AaLaneRefusalError | null {
  if (!resendOf) return null;
  return resendOf.nonceKey !== routeKey ? new AaLaneRefusalError('resend-same-way') : null;
}

/**
 * Slice p33-15b: what a quote made for "Send again" carries
 * (AaSendQuote.resendPin): the nonce key and the full nonce the new operation
 * must be signed for.
 */
export interface AaQuoteResendPin {
  nonceKey: bigint;
  nonce: bigint;
}

/**
 * Slice p33-15b: the "Send again" rule for a route that signs on exactly one
 * nonce key (`routeKey`), checked when the quote is made, before any bundler
 * request. `pin` is ignored (null is returned) when it names another sender,
 * as planAaQuoteLanes ignores it. Otherwise the pin's key must be the route's
 * key ('resend-same-way') and the nonce read now for that key must be the
 * pin's nonce ('resend-moved'); `readNonce` is asked only then. Returns what
 * the quote carries (AaSendQuote.resendPin). Exported for ./token-gas.ts.
 */
export async function resendPinForRoute(
  pin: AaResendPin | null | undefined,
  sender: string,
  routeKey: bigint,
  readNonce: () => Promise<bigint>,
): Promise<AaQuoteResendPin | null> {
  if (!pin || pin.sender.toLowerCase() !== sender.toLowerCase()) return null;
  if (pin.nonceKey !== routeKey) throw new AaLaneRefusalError('resend-same-way');
  if ((await readNonce()) !== pin.nonce) throw new AaLaneRefusalError('resend-moved');
  return { nonceKey: pin.nonceKey, nonce: pin.nonce };
}

/**
 * Slice p33-15b: the last checks of a "Send again" quote before the signing
 * starts (sendAa, ./passkeys.ts sendPasskeyCalls), for a quote made by any
 * route. `routeKey` is the key the operation is about to be signed on. The
 * pin's key must be that key ('resend-same-way'); for a quote without a root
 * lane (whose sign guard does not already hold the pinned nonce, and whose
 * signing may start with a permit or an EIP-7702 authorization before the
 * operation itself is signed) the nonce of that key is read now and must be
 * the pin's ('resend-moved'). Nothing is checked for a quote without a pin.
 */
export async function assertResendPinBeforeSigning(
  quote: Pick<AaSendQuote, 'resendPin' | 'rootLane'>,
  routeKey: bigint,
  readNonce: () => Promise<bigint>,
): Promise<void> {
  const pin = quote.resendPin;
  if (!pin) return;
  if (pin.nonceKey !== routeKey) throw new AaLaneRefusalError('resend-same-way');
  if (quote.rootLane === undefined && (await readNonce()) !== pin.nonce) throw new AaLaneRefusalError('resend-moved');
}

/**
 * Slice p33-15b: the signing guard of a "Send again" quote (any route): after
 * `inner` (signedFeeGuard, or rootLaneSignGuard around it), the operation
 * about to be signed must carry exactly the pin's nonce key and nonce.
 * `inner` itself for a quote without a pin.
 */
export function resendPinSignGuard(
  pin: AaQuoteResendPin | undefined,
  inner: (op: UserOperation) => void,
): (op: UserOperation) => void {
  if (!pin) return inner;
  return (op) => {
    inner(op);
    if (laneKeyOfNonce(op.nonce) !== pin.nonceKey) throw new AaLaneRefusalError('resend-same-way');
    if (op.nonce !== pin.nonce) throw new AaLaneRefusalError('resend-moved');
  };
}

/** The root-lane classes of an account's records (index = nonce key 0 to 3), and whether an old record without a nonce occupies a lane. */
function rootLaneClassesOf(
  states: readonly { record: PendingUserOpRecord; state: LaneRecordState }[],
): { classes: RootLaneClass[]; legacyOccupied: boolean } {
  const classes: RootLaneClass[] = [];
  for (let i = 0; i < MAX_WAITING_PER_ACCOUNT; i++) {
    const key = BigInt(i);
    classes.push(rootLaneClass(states.filter((s) => recordLaneNonce(s.record)?.key === key).map((s) => s.state)));
  }
  const legacyOccupied = states.some(
    (s) => recordLaneNonce(s.record) === null && rootLaneClass([s.state]) === 'occupied',
  );
  return { classes, legacyOccupied };
}

/**
 * The lane and the reservations of one smart-account quote (slice p29-H),
 * read before the bundler is asked anything. Without any record of this
 * phone for the account it makes no request at all.
 *
 * Reservations, for EVERY quote: what this phone's operations of the same
 * account set aside while they wait (./lanes.ts sumReservations), leaving
 * out the quote's own lane. For a quote that is not eligible only the
 * records that store a reservation and sit on another lane are read, so a
 * phone that never sent in parallel reads nothing new.
 *
 * The lane, for an eligible Send-screen quote (./lanes.ts laneEligible):
 *  - "Send again" pinned to a root lane: that lane (its nonce is checked
 *    against the pin by the caller); pinned to a key that is not a root lane
 *    (a passkey's): refused ('resend-same-way');
 *  - otherwise allocateRootLane over the four root lanes' classes: a dropped
 *    operation's lane first, then the lowest free one; 'full' is refused here,
 *    before any prompt.
 * A quote that is not eligible gets no lane (the spec's own key, as before),
 * except that a "Send again" pinned to any other key than the spec's own is
 * refused ('resend-same-way'): it could not take that place (until slice
 * p33-15b only a pin on a root lane above 0 was refused here). The pin that
 * applies (`pin`) is returned, and prepareAaCalls compares its nonce with the
 * nonce read for the quote.
 *
 * Slice p31-3, a session revocation (`follow`, prepareAaCalls option
 * `revocation`): eligible like a Send-screen send, with one exception. When
 * `follow` names an earlier operation of the same permission, this phone's
 * record of it is looked up first (the registry only, no request):
 *  - no such record, no stored nonce, or a key that is not a root lane: its
 *    lane is not known, so the revocation is treated as not eligible and
 *    keeps to lane 0, exactly as before this slice (every installation is
 *    quoted on lane 0: sessions.ts prepareSessionInstall passes no lane
 *    option);
 *  - otherwise, while that operation may still be included (./lanes.ts
 *    revocationMustFollow), the revocation is placed on its lane
 *    (followRootLane), so the EntryPoint can include it only after that
 *    operation or in its place; once that operation can no longer be
 *    included, the lane is allocated as for a send.
 */
async function planAaQuoteLanes(args: {
  bundle: AaClientBundle;
  owner: DerivedAccount;
  sender: string;
  eligible: boolean;
  resendOf: AaResendPin | null;
  /** Slice p31-3: the userOpHash a revocation must not overtake (AaRevocationLanes.after), else null. */
  follow: string | null;
  nowMs: number;
}): Promise<{
  lane: AaQuoteRootLane | null;
  reserved: LaneReservation;
  droppedOnLane: readonly DroppedOnLane[];
  /** Slice p33-15b: the "Send again" pin this quote is held to (one for this sender), else null. */
  pin: AaResendPin | null;
}> {
  const { bundle, owner, sender } = args;
  // A pin for another account says nothing about this one.
  const resendOf = args.resendOf !== null && args.resendOf.sender.toLowerCase() === sender.toLowerCase() ? args.resendOf : null;
  const chain = eip155Caip2(bundle.chainId);
  const rootKeys = (key: bigint | undefined) => key !== undefined && key >= 0n && key < BigInt(MAX_WAITING_PER_ACCOUNT);
  // Slice p31-3: the lane of the operation a revocation must not overtake.
  const followHash = args.follow === null ? null : args.follow.toLowerCase();
  let eligible = args.eligible;
  let followKey: bigint | null = null;
  if (eligible && followHash !== null) {
    const [earlier] = await phoneRecordsWhere(
      (r) => r.userOpHash.toLowerCase() === followHash && r.chain === chain && r.sender.toLowerCase() === sender.toLowerCase(),
    );
    const own = earlier ? recordLaneNonce(earlier) : null;
    if (own === null || !rootKeys(own.key)) eligible = false;
    else followKey = own.key;
  }
  if (!eligible) {
    const ownKey = aaBundleLaneKey(bundle, owner);
    // Slice p33-15b: such a quote goes out on its own key only (lane 0, or
    // the passkey's), so a "Send again" of an operation from any other key
    // (lanes 1 to 3, as before this slice; and now also a passkey's key on
    // the owner path, or lane 0 on the passkey path) could not take its
    // place. The nonce is compared by the caller (prepareAaCalls).
    if (resendOf && resendOf.nonceKey !== ownKey) throw new AaLaneRefusalError('resend-same-way');
    const reserving = await phoneRecordsWhere(
      (r) =>
        r.chain === chain &&
        r.sender.toLowerCase() === sender.toLowerCase() &&
        r.reserve !== undefined &&
        recordLaneNonce(r)?.key !== ownKey,
    );
    if (reserving.length === 0) return { lane: null, reserved: NO_RESERVATION, droppedOnLane: [], pin: resendOf };
    const states = await readRecordStates({ node: bundle.node, bundler: bundle.bundler, sender }, reserving, args.nowMs);
    return { lane: null, reserved: sumReservations(states, ownKey), droppedOnLane: [], pin: resendOf };
  }
  if (resendOf && !rootKeys(resendOf.nonceKey)) throw new AaLaneRefusalError('resend-same-way');
  // Every record of this phone for the account that sits on a root lane (or
  // has no stored nonce, so may), or that sets something aside.
  const records = await phoneRecordsWhere((r) => {
    if (r.chain !== chain || r.sender.toLowerCase() !== sender.toLowerCase()) return false;
    const own = recordLaneNonce(r);
    return own === null ? recordIsOnLane(r, { chain, sender, key: ROOT_LANE_KEY }) : rootKeys(own.key) || r.reserve !== undefined;
  });
  const states =
    records.length === 0 ? [] : await readRecordStates({ node: bundle.node, bundler: bundle.bundler, sender }, records, args.nowMs);
  const { classes, legacyOccupied } = rootLaneClassesOf(states);
  let allocation: LaneAllocation;
  // Slice p31-3: the state of the operation a revocation must not overtake
  // (its record was found above; should it have left the registry since, the
  // stricter side: it may still be included).
  const followState = followKey === null ? null : states.find((s) => s.record.userOpHash.toLowerCase() === followHash)?.state;
  let follows: string | null = null;
  if (resendOf) {
    const i = Number(resendOf.nonceKey);
    allocation = {
      kind: 'lane',
      key: resendOf.nonceKey,
      reusesDropped: classes[i] === 'dropped',
      othersWaiting: classes.some((c, j) => j !== i && c === 'occupied'),
    };
  } else if (followKey !== null && (followState === undefined || (followState !== null && revocationMustFollow(followState)))) {
    allocation = followRootLane(classes, followKey);
    // The notice says the earlier operation "has not been included yet", so
    // it is named only when the reads show exactly that (waiting or held).
    // While it is too young to check, the guard refuses with its own
    // sentence, and a record that left the registry has no state to name.
    if (followState !== undefined && followState !== null && stateOccupiesLane(followState)) follows = followHash;
  } else {
    allocation = allocateRootLane(classes, { legacyOccupied });
  }
  if (allocation.kind === 'full') throw new AaLaneRefusalError('full');
  // Slice p29-J: the records of this phone on the allocated lane that are
  // 'dropped', oldest first. prepareAaCalls keeps the ones whose nonce is the
  // nonce read for the quote: those are the operations whose place it takes.
  const lane = allocation.key;
  const droppedOnLane = allocation.reusesDropped
    ? states
        .filter((s) => s.state === 'dropped' && recordLaneNonce(s.record)?.key === lane)
        .map((s) => ({ userOpHash: s.record.userOpHash.toLowerCase(), nonce: BigInt(s.record.nonce!) }))
    : [];
  return {
    lane: {
      key: allocation.key,
      depositAsZero: allocation.key > 0n || allocation.othersWaiting,
      alongsideWaiting: allocation.othersWaiting,
      pinnedNonce: resendOf ? resendOf.nonce : null,
      reusesDropped: allocation.reusesDropped,
      takesPlaceOf: null,
      follows,
    },
    reserved: sumReservations(states, allocation.key),
    droppedOnLane,
    pin: resendOf,
  };
}

/** A record of this phone in state 'dropped' on a quote's root lane (planAaQuoteLanes). */
export interface DroppedOnLane {
  /** Its userOpHash, lower case. */
  userOpHash: string;
  /** Its full EntryPoint nonce. */
  nonce: bigint;
}

/**
 * The dropped operation whose place in the account's order a quote takes
 * (AaQuoteRootLane.takesPlaceOf), or null (slice p29-J). Of the dropped
 * records on the quote's lane (`dropped`, oldest first) only those signed for
 * exactly `nonce`, the nonce read for the quote, share its place: an
 * operation can be included only while its lane's sequence is its own
 * (./lanes.ts, THE MODEL), so once one of them is included the others never
 * can be. For "Send again" (`resendOf`) the operation being sent again is not
 * named (that is the point of sending again); another dropped operation of
 * the same place still is. A pin without its hash counts every dropped
 * operation of its place as the one being sent again. When several remain,
 * the most recently sent one is named.
 */
export function droppedPlaceTaken(
  dropped: readonly DroppedOnLane[],
  nonce: bigint,
  resendOf: Pick<AaResendPin, 'userOpHash'> | null,
): { userOpHash: string; nonce: bigint } | null {
  const samePlace = dropped.filter((d) => d.nonce === nonce);
  const others = resendOf
    ? resendOf.userOpHash === undefined
      ? []
      : samePlace.filter((d) => d.userOpHash !== resendOf.userOpHash!.toLowerCase())
    : samePlace;
  const named = others[others.length - 1];
  return named ? { userOpHash: named.userOpHash, nonce: named.nonce } : null;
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
 * The Review line of a send that takes the place of a dropped operation of
 * this phone (slice p29-J; AaQuoteRootLane.takesPlaceOf): it names the
 * earlier operation by its short hash, says it has not been included and is
 * most likely dropped, and that this send takes its place, so that once this
 * send is included the earlier one never can be. Null for a quote on a free
 * lane, for "Send again" of that same operation, and for every quote without
 * a root lane.
 *
 * WHEN THE EARLIER OPERATION STOPS BEING INCLUDABLE, as established from the
 * code and the model it relies on (./lanes.ts, THE MODEL; EntryPoint v0.7
 * NonceManager as read in slice p29-C): an operation signed for sequence s of
 * a lane can be included only while that lane's sequence is s, and including
 * one moves it to s + 1. The new operation is signed for the same s
 * (rootLaneSignGuard refuses any other), so the two can never both be
 * included; signing it or handing it to a bundler does not by itself stop the
 * earlier one, which stays includable until one of the two is included. If
 * the earlier one is included first, this send cannot be included. The line
 * therefore says only that once this send is included the earlier one never
 * can be.
 */
export function aaQuoteDroppedNotice(quote: Pick<AaSendQuote, 'rootLane'>): string | null {
  const lane = quote.rootLane;
  if (!lane || lane.reusesDropped !== true || !lane.takesPlaceOf) return null;
  return t('aa.lanes.takesDroppedPlace', { hash: shortUserOpHash(lane.takesPlaceOf.userOpHash) });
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
 * the off-line signer's request at Show; ./token-gas.ts's USDC-fee quotes),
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
 * sendAa's check of the signed operation for a quote on a root lane (slice
 * p29-H), run with signedFeeGuard before anything is signed: the operation's
 * nonce must be on the quote's lane and, for "Send again", exactly the
 * pinned nonce. signedFeeGuard runs first and unchanged.
 */
export function rootLaneSignGuard(lane: AaQuoteRootLane, feeGuard: (op: UserOperation) => void): (op: UserOperation) => void {
  return (op) => {
    feeGuard(op);
    if (laneKeyOfNonce(op.nonce) !== lane.key) {
      throw new Error(t('aa.lanes.wrongPlace'));
    }
    if (lane.pinnedNonce !== null && op.nonce !== lane.pinnedNonce) throw new AaLaneRefusalError('resend-moved');
    // Slice p29-J: a quote that takes a dropped operation's place (the Review
    // named it) is signed only for exactly that place.
    if (lane.takesPlaceOf != null && op.nonce !== lane.takesPlaceOf.nonce) throw new Error(t('aa.lanes.wrongPlace'));
  };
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
  await assertAaLaneFree(aaLaneOf(bundle, owner, sender, quote.rootLane?.key));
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
