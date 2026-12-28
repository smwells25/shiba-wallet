/**
 * What the screens show of a smart account outside a send (a module of the
 * smart-account family that ./aa.ts exports):
 *  - the smart-account address of an owner for the Send form and Receive,
 *    with the cache of addresses already read, and an owner's holdings in
 *    its smart account;
 *  - the inspection of an operation's receipt, read defensively since its
 *    shape depends on the bundler, and the lookup of a receipt by hash.
 *
 * ./aa.ts exports every exported name of this module again, and the app's
 * modules import them from there. This module takes values only from
 * ./aa-config.ts, ./aa-client.ts, ./aa-wording.ts and ./aa-submit.ts, none of
 * which loads this module, so there is no import cycle at run time. Its
 * module-level state (the address cache) exists once, here.
 */

// Explicit .ts extensions: this module is loaded by the check scripts under
// Node's type stripping, which resolves relative specifiers literally.
import { toChecksumAddress } from '@shiba-wallet/core';
import {
  BundlerClient,
  ENTRYPOINT_V07,
  NodeClient,
  httpTransport,
  toBytes,
} from '@shiba-wallet/chains-evm';
import { eip155Caip2 } from '../config/readiness.ts';
import { evmProfileByCaip2 } from '../config/evm-chain.ts';
import { settleAaOperationIncluded } from './aa-submit.ts';
import {
  type TransportFactory,
  type AaAccountType,
  type AaChainConfig,
  isEip7702Owner,
  recoveredAccountFor,
  isAaConfigured,
  hasCompleteAaSettings,
} from './aa-config.ts';
import { type AaClientBundle, createAaClientFromConfig, resolveAaSender } from './aa-client.ts';
import { nativeSymbolFor } from './aa-wording.ts';
import { translateIn } from '../i18n/index.ts';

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
export const SMART_ACCOUNT_DEPLOYED_NOTE = 'Deployed.';

/** The deployment state line, in English (Send and Receive show it through localize). */
export function smartAccountDeploymentNote(deployed: boolean): string {
  return deployed ? SMART_ACCOUNT_DEPLOYED_NOTE : translateIn('en', 'receive.smart.notDeployed');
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
