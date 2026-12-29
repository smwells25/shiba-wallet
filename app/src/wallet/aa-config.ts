/**
 * The smart-account configuration of each EVM chain (a module of the
 * smart-account family that ./aa.ts exports):
 *  - the stored record (bundler, factory and paymaster endpoints with their
 *    verification records, the EIP-7702 owners and the recovered-account
 *    links), how it is read, normalized and written for each wallet profile,
 *    and the listeners told after a write;
 *  - the readiness gate of each account type (isAaConfigured,
 *    aaReadinessBlock);
 *  - the on-chain and endpoint verification that runs before anything is
 *    saved, the bundler's fee floor and the gas margins with the refusals
 *    they lead to;
 *  - the setters and clear functions, which verify first and persist nothing
 *    on any failure (bundler, factory, Kernel factory, paymaster, EIP-7702
 *    owners, recovered accounts).
 *
 * ./aa.ts exports every exported name of this module again, and the app's
 * modules import them from there. Within the family this module is the
 * lowest: it takes from the family only ethCall of ./aa-submit.ts, which
 * loads no module of the family, so there is no import cycle at run time. Its
 * module-level state (the set of endpoint fields and the configuration
 * listeners) exists once, here.
 */

// Explicit .ts extensions: this module is loaded by the check scripts under
// Node's type stripping, which resolves relative specifiers literally.
import {
  AsyncStorage,
  PRIMARY_STORE_PROFILE,
  profileBoundStore,
  readStoreItem,
  storeProfileOf,
  writeStoreItem,
  STORE_KEYS,
} from './store-keys.ts';
import { toChecksumAddress } from '@shiba-wallet/core';
import {
  BundlerClient,
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  NodeClient,
  encodeFunctionCall,
  httpTransport,
  requiredPrefund,
  signedGasLimits,
  toBytes,
  verifyKernelDeployment,
  type GasEstimate,
  type GasPaddingPct,
  type JsonRpcTransport,
  type UserOperation,
} from '@shiba-wallet/chains-evm';
import { EVM_CHAIN_ID, validateRecipient } from './send.ts';
import type { KeyValueStore } from './tokens.ts';
import { assertSecureEndpointUrl } from '../config/endpoint-url.ts';
import {
  FeatureNotAllowedError,
  assertFeatureAllowed,
  isFeatureAllowed,
  type FeatureId,
} from '../config/readiness.ts';
import { evmProfileByCaip2, isBuiltInEvmChain } from '../config/evm-chain.ts';
import { ethCall } from './aa-submit.ts';
import { ethGetCode } from './node-reads.ts';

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

/**
 * The same configuration as getAaConfig, but a stored copy that cannot be
 * read (corrupt JSON, a wrong shape, a failed read; for another profile also
 * the primary profile's copy, which holds the shared endpoint fields) is an
 * error here, where getAaConfig reads it as an unconfigured chain. For a
 * caller that must not take an unreadable record for an empty one: the list
 * of the smart accounts an account's key controls, from which a connected
 * app's calls are refused (WalletConnectContext.tsx ownedSmartAccounts).
 */
export async function getAaConfigOrThrow(
  chainId: string,
  store: KeyValueStore = AsyncStorage,
): Promise<AaChainConfig> {
  const shared = sharedSettingsStore(store);
  for (const copy of shared ? [store, shared] : [store]) {
    if ((await readConfigMap(copy)) === 'unreadable') {
      throw new Error('The smart-account settings stored on this phone could not be read.');
    }
  }
  return getAaConfig(chainId, store);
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
  const factoryCode = await ethGetCode(node, factory, 'latest');
  if (!factoryCode || factoryCode === '0x') {
    throw new Error(`Factory ${factory} has no code on this chain`);
  }
  const implWord = await ethCall(node, factory, encodeFunctionCall('accountImplementation()', []));
  const implementation = wordToAddress(implWord);
  const implCode = await ethGetCode(node, implementation, 'latest');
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

// Exported for ./aa.ts alone, which calls them; ./aa.ts does not export them
// again.
export { aaGasGrewMessage, chainNameForMessage };
