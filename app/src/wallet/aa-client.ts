/**
 * The smart-account client of the app (a module of the smart-account family
 * that ./aa.ts exports):
 *  - the bundle a send works with (AaClientBundle) and its construction from
 *    the verified configuration of a chain (createAaClient,
 *    createAaClientFromConfig, the EIP-7702 and multi-signature variants);
 *  - the quote-time owner stand-in, the sender address and the token balance
 *    read, and the shape of a smart-account quote (AaSendQuote and its token
 *    and USDC-fee parts) with the USDC-fee constants;
 *  - the SmartAccountClients of the two USDC-fee routes (Circle's paymaster
 *    and the ERC-7677 route that ./token-gas.ts quotes through).
 *
 * ./aa.ts exports every exported name of this module again, and the app's
 * modules import them from there. This module takes values only from
 * ./aa-config.ts, which loads nothing of this module, so there is no import
 * cycle at run time. It has no module-level state.
 */

// Explicit .ts extensions: this module is loaded by the check scripts under
// Node's type stripping, which resolves relative specifiers literally.
import type { DerivedAccount } from '@shiba-wallet/core';
import { toChecksumAddress } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  SmartAccountClient,
  KERNEL_V3_3_7702_DELEGATE,
  KERNEL_MULTISIG_VALIDATOR,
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
  erc7677TokenApproveCall,
  httpTransport,
  readDelegationStatus,
  toBytes,
  toHex,
  type Call,
  type JsonRpcTransport,
  type MultisigApproval,
  type MultisigConfig,
  type PermitRequest,
  type SignedEip7702Authorization,
  type SmartAccountSpec,
} from '@shiba-wallet/chains-evm';
import { EVM_CHAIN_ID, type MaxAdjustmentReason } from './send.ts';
import { isMultisigAccountId, smartAccountSaltFor } from './account-ids.ts';
import { assertWalletDelegate } from './delegation.ts';
import { assertFeatureAllowed, eip155Caip2 } from '../config/readiness.ts';
import { bundlerKeyFor } from './stated-fee-minimum.ts';
import { zeroDevPimlicoRouteUrl } from './zerodev-provider-route.ts';
import type { AaQuoteRootLane, AaQuoteResendPin } from './aa-submit.ts';
import {
  type TransportFactory,
  type AaAccountType,
  KERNEL_PREFILL,
  type AaChainConfig,
  isEip7702Owner,
  recoveredAccountFor,
  hasCompleteAaSettings,
  type BundlerFeeFloor,
  bundlerFeeFloor,
  type AaGasMargin,
  aaEstimateRetriesFor,
  paymasterProbeTransport,
  AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
} from './aa-config.ts';

// ---------------------------------------------------------------------------
// Client construction and the AA send path
// ---------------------------------------------------------------------------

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

// Exported for ./aa.ts alone, which calls it; ./aa.ts does not export it
// again.
export { tokenGasClient };
