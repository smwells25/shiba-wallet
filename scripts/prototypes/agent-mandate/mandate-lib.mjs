/**
 * The encodings of the agent-mandate prototype (phase 34, item 16, slice
 * p34-16a). Pure functions, the read-only JSON-RPC transport with its
 * allow-list, the eth_simulateV1 helper, and the key-file reader. Nothing in
 * this file sends a transaction by itself: the only broadcasting method,
 * eth_sendRawTransaction, passes the transport's allow-list only when the
 * caller builds the transport with allowSend, which live-run.mjs does only
 * under --live.
 *
 * The design is docs/AGENT_MANDATE.md, section 3: MetaMask's DelegationManager
 * (version string "1.3.0" in its source) installed as an executor (Kernel module
 * type 2) on a separate Kernel v3.3 account, the "mandate account", and one
 * delegation ("the mandate") signed by that account for a key the agent made
 * itself, with four caveats: a total per period, a total for the mandate's
 * life, the payee, and an end time.
 *
 * Sources. Every address and selector below is cited to one of:
 *   [MM]  MetaMask/delegation-framework at commit
 *         b4b8c41fc912455a1af2300bfcd1276676b92a2e (2026-10-22), read as text
 *         in phase 33 and again for this slice; nothing of it was built or run.
 *         The deployed contracts were built from commit 2125bb6 (2025-03-27),
 *         not from b4b8c41 and not from the tag v1.3.0 (which points at
 *         bfbdf97); "1.3.0" is the version string in the source. For the
 *         files cited here (src/DelegationManager.sol, the four enforcers,
 *         CaveatEnforcer.sol, the libraries, Types.sol, Constants.sol and the
 *         interfaces) b4b8c41 is identical to the deployed commit 2125bb6
 *         (same git blobs; the CTO's reading pass p34-4), so every [MM]
 *         citation reads "b4b8c41, identical to the deployed commit 2125bb6
 *         for this file". documents/Deployments.md lists Ethereum Sepolia
 *         among the networks (line 71) and the addresses under its heading
 *         "v1.3.0" (lines 99 to 149).
 *   [K]   zerodevapp/kernel at tag v3.3 (commit cd697c7e), src/Kernel.sol,
 *         src/factory/KernelFactory.sol and src/validator/ECDSAValidator.sol,
 *         read as text.
 *   [E]   this repository's engine, packages/chains-evm (kernel-account.ts,
 *         abi.ts, eip712.ts, eoa-tx.ts), used through its built output.
 *   [C]   circlefin/stablecoin-evm at commit fc85788, contracts/v1/FiatTokenV1.sol.
 * A selector is computed here from its signature with keccak256; the offline
 * check (check-agent-mandate.mjs) pins each value, and the dry run shows that
 * the deployed contracts accept the calls built from them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  KERNEL_V3_3,
  encodeFunctionCall,
  encodeKernelErc1271Signature,
  encodeKernelExecute,
  encodeKernelInitData,
  encodeSequence,
  hashStruct,
  domainSeparator,
  kernelErc1271Digest,
  predictKernelAddress,
  signEip1559,
  toBytes,
  toHex,
  typedDataDigest,
} from '../../../packages/chains-evm/dist/index.js';
import { toChecksumAddress } from '../../../packages/core/dist/index.js';

// ---------------------------------------------------------------------------
// Network and contracts
// ---------------------------------------------------------------------------

/** Ethereum Sepolia. Every program of this folder refuses any other chain. */
export const CHAIN_ID = 11155111n;
export const CHAIN_ID_HEX = '0xaa36a7';

export const DEFAULT_NODE_A = 'https://ethereum-sepolia-rpc.publicnode.com';
export const DEFAULT_NODE_B = 'https://eth-sepolia-testnet.api.pocket.network';

export const ADDRESSES = Object.freeze({
  // [MM] documents/Deployments.md line 103 (under the heading "v1.3.0"; built from 2125bb6).
  delegationManager: '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3',
  // [MM] documents/Deployments.md line 114.
  periodEnforcer: '0x474e3Ae7E169e940607cC624Da8A15Eb120139aB',
  // [MM] documents/Deployments.md line 113.
  totalEnforcer: '0xf100b0819427117EcF76Ed94B358B1A5b5C6D2Fc',
  // [MM] documents/Deployments.md line 107.
  calldataEnforcer: '0xc2b0d624c1c4319760C96503BA27C347F3260f55',
  // [MM] documents/Deployments.md line 137.
  timestampEnforcer: '0x1046bb45C8d673d4ea75321280DB34899413c069',
  // The test USDC of the demonstration: app/src/wallet/tokens.ts line 303
  // (Ethereum Sepolia), the same address as packages/chains-evm/src/kernel-dca.ts line 214.
  usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  // The mock company's public address (docs/phases/phase-31.md line 1766). Its
  // key is the company's and is never read by this prototype.
  payee: '0x3C62e97A58Ffd2937eC9f5f17C05022C99907dDb',
  // [E] packages/chains-evm/src/kernel-account.ts lines 142 to 150 (KERNEL_V3_3).
  kernelFactory: KERNEL_V3_3.factory,
  kernelImplementation: KERNEL_V3_3.implementation,
  ecdsaValidator: KERNEL_V3_3.ecdsaValidator,
});

/** [MM] src/DelegationManager.sol line 38: ROOT_AUTHORITY. */
export const ROOT_AUTHORITY = '0x' + 'ff'.repeat(32);
/** [MM] src/DelegationManager.sol line 41: ANY_DELEGATE (never used by this prototype; the check refuses it). */
export const ANY_DELEGATE = '0x0000000000000000000000000000000000000a11';
/** [MM] src/DelegationManager.sol lines 29 and 35: the EIP-712 domain's name and version. */
export const DM_DOMAIN_NAME = 'DelegationManager';
export const DM_DOMAIN_VERSION = '1';
/** [K] src/types/Constants.sol line 84 (MODULE_TYPE_EXECUTOR), used at src/Kernel.sol line 360. */
export const MODULE_TYPE_EXECUTOR = 2n;
/** ERC-1271's magic value; [MM] src/libraries/ERC1271Lib.sol line 9. */
export const ERC1271_MAGIC = '0x1626ba7e';

/**
 * ERC-7579 execution modes (bytes32): call type in the first byte, exec type
 * in the second ([E] kernel-account.ts encodeErc7579Mode, lines 282 to 287).
 * Single call with the default exec type is the only mode the four enforcers
 * accept ([MM] src/enforcers/CaveatEnforcer.sol lines 32 to 58).
 */
export const MODE_SINGLE = '0x' + '00'.repeat(32);
export const MODE_BATCH = '0x01' + '00'.repeat(31);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

export const hex = (bytes) => toHex(bytes);
export const unhex = (h) => toBytes(h);
export const keccakHex = (data) =>
  hex(keccak_256(typeof data === 'string' ? (data.startsWith('0x') ? unhex(data) : new TextEncoder().encode(data)) : data));
/** The 4-byte selector of a function or error signature. */
export const selectorOf = (signature) => keccakHex(signature).slice(0, 10);
export const word = (v) => {
  if (typeof v === 'bigint' || typeof v === 'number') return BigInt(v).toString(16).padStart(64, '0');
  return v.replace(/^0x/, '').toLowerCase().padStart(64, '0');
};
export const lower = (a) => String(a).toLowerCase();
export const sameAddress = (a, b) => typeof a === 'string' && typeof b === 'string' && lower(a) === lower(b);
export const checksum = (a) => toChecksumAddress(unhex(a));
export const toQuantity = (n) => '0x' + BigInt(n).toString(16);
/** USDC has 6 decimals ([C] and the token's decimals(), read in phase 33). */
export const usdc = (text) => {
  const [whole, frac = ''] = String(text).split('.');
  if (!/^\d+$/.test(whole) || !/^\d{0,6}$/.test(frac)) throw new Error(`not a USDC amount: ${text}`);
  return BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'));
};
export const formatUsdc = (units) => {
  const n = BigInt(units);
  const frac = (n % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${n / 1_000_000n}${frac ? '.' + frac : ''}`;
};
export const formatEth = (wei) => {
  const n = BigInt(wei);
  const frac = (n % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
  return `${n / 10n ** 18n}${frac ? '.' + frac : ''}`;
};

const A = (value) => ({ kind: 'address', value });
const BYTES = (value) => ({ kind: 'bytes', value: typeof value === 'string' ? unhex(value) : value });
const U256 = (value) => ({ kind: 'uint256', value: BigInt(value) });
const B32 = (value) => ({ kind: 'fixedBytes', value: typeof value === 'string' ? unhex(value) : value });

// ---------------------------------------------------------------------------
// Signatures of the functions this prototype calls (selectors pinned by the check)
// ---------------------------------------------------------------------------

export const SIGNATURES = Object.freeze({
  // [MM] src/interfaces/IDelegationManager.sol line 77 and src/DelegationManager.sol
  // lines 126 to 133. ModeCode is ERC-7579's bytes32 mode (the framework's
  // lib/erc7579-implementation submodule was not cloned, so ModeLib was not
  // read here); the deployed contract accepts this selector in the dry run.
  redeemDelegations: 'redeemDelegations(bytes[],bytes32[],bytes[])',
  // [MM] src/DelegationManager.sol lines 90 and 103; Delegation and Caveat as
  // in src/utils/Types.sol lines 24 to 42.
  disableDelegation: 'disableDelegation((address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))',
  enableDelegation: 'enableDelegation((address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))',
  getDelegationHash: 'getDelegationHash((address,address,bytes32,(address,bytes,bytes)[],uint256,bytes))',
  // [MM] src/DelegationManager.sol lines 44, 315; Pausable and Ownable from OpenZeppelin.
  disabledDelegations: 'disabledDelegations(bytes32)',
  getDomainHash: 'getDomainHash()',
  paused: 'paused()',
  owner: 'owner()',
  // [MM] src/enforcers/ERC20TransferAmountEnforcer.sol line 20 (public mapping getter).
  spentMap: 'spentMap(address,bytes32)',
  // [MM] src/enforcers/ERC20PeriodTransferEnforcer.sol line 35 (public mapping
  // getter of a five-word struct) and lines 78 to 103.
  periodicAllowances: 'periodicAllowances(address,bytes32)',
  getAvailableAmount: 'getAvailableAmount(bytes32,address,bytes)',
  // [K] src/Kernel.sol lines 330, 334, 429, 487 and 282.
  execute: 'execute(bytes32,bytes)',
  installModule: 'installModule(uint256,address,bytes)',
  uninstallModule: 'uninstallModule(uint256,address,bytes)',
  isModuleInstalled: 'isModuleInstalled(uint256,address,bytes)',
  isValidSignature: 'isValidSignature(bytes32,bytes)',
  // [K] src/validator/ECDSAValidator.sol line 24 (public mapping getter).
  ecdsaValidatorStorage: 'ecdsaValidatorStorage(address)',
  // [K] src/factory/KernelFactory.sol line 18 (tag v3.3): createAccount(bytes,bytes32), public.
  createAccount: 'createAccount(bytes,bytes32)',
  // ERC-20 ([C] contracts/v1/FiatTokenV1.sol line 287 for transfer).
  transfer: 'transfer(address,uint256)',
  approve: 'approve(address,uint256)',
  balanceOf: 'balanceOf(address)',
});

/** The errors this prototype decodes, with where each is declared. */
export const ERRORS = Object.freeze({
  'InvalidExecutor()': '[K] src/Kernel.sol line 58',
  'InvalidCaller()': '[K] src/Kernel.sol line 63',
  'CannotUseADisabledDelegation()': '[MM] src/interfaces/IDelegationManager.sol line 34',
  'InvalidAuthority()': '[MM] src/interfaces/IDelegationManager.sol line 37',
  'InvalidDelegate()': '[MM] src/interfaces/IDelegationManager.sol line 40',
  'InvalidDelegator()': '[MM] src/interfaces/IDelegationManager.sol line 43',
  'InvalidEOASignature()': '[MM] src/interfaces/IDelegationManager.sol line 46',
  'InvalidERC1271Signature()': '[MM] src/interfaces/IDelegationManager.sol line 49',
  'EmptySignature()': '[MM] src/interfaces/IDelegationManager.sol line 52',
  'AlreadyDisabled()': '[MM] src/interfaces/IDelegationManager.sol line 55',
  'AlreadyEnabled()': '[MM] src/interfaces/IDelegationManager.sol line 58',
  'BatchDataLengthMismatch()': '[MM] src/interfaces/IDelegationManager.sol line 61',
  'EnforcedPause()': 'OpenZeppelin Pausable, used by [MM] src/DelegationManager.sol line 132',
  'InitializeError()': '[K] src/factory/KernelFactory.sol line 8',
  // Raised by ECDSA.recover of Solady, which [K] src/validator/ECDSAValidator.sol imports (line 5)
  // and calls (lines 75 and 79). Read in Solady 0.1.26 as vendored by Kernel's current main branch
  // (src/utils/ECDSA.sol line 43); the Solady commit that tag v3.3 pins as a submodule was not read.
  'InvalidSignature()': 'Solady src/utils/ECDSA.sol line 43 (0.1.26)',
});
const ERROR_BY_SELECTOR = new Map(Object.keys(ERRORS).map((sig) => [selectorOf(sig), sig]));
const ERROR_STRING_SELECTOR = '0x08c379a0'; // Error(string), Solidity's require message

/**
 * Decodes revert data into { kind, text }: 'string' for require messages,
 * 'custom' for a known error, 'empty' for a revert without data, 'unknown'
 * otherwise. Never throws.
 */
export function decodeRevert(data) {
  const d = typeof data === 'string' ? data.toLowerCase() : '';
  if (d === '' || d === '0x') return { kind: 'empty', text: 'reverted without data' };
  if (d.startsWith(ERROR_STRING_SELECTOR) && d.length >= 10 + 128) {
    try {
      const body = d.slice(10);
      const len = Number(BigInt('0x' + body.slice(64, 128)));
      const bytes = unhex('0x' + body.slice(128, 128 + len * 2));
      return { kind: 'string', text: new TextDecoder().decode(bytes) };
    } catch {
      return { kind: 'unknown', text: `revert data ${d.slice(0, 74)}` };
    }
  }
  const name = ERROR_BY_SELECTOR.get(d.slice(0, 10));
  if (name && d.length === 10) return { kind: 'custom', text: name };
  if (name) return { kind: 'custom', text: `${name} with data` };
  return { kind: 'unknown', text: `revert data ${d.slice(0, 74)}${d.length > 74 ? '...' : ''}` };
}

// ---------------------------------------------------------------------------
// The mandate account (Kernel v3.3, as this wallet builds it)
// ---------------------------------------------------------------------------

/** [E] encodeKernelInitData: initialize() with the ECDSA validator as root for `owner`. */
export function accountInitData(owner) {
  return encodeKernelInitData(owner, ADDRESSES.ecdsaValidator);
}

/** [E] predictKernelAddress: the counterfactual address (CREATE2 through the factory). */
export function mandateAccountAddress(owner, index = 0n) {
  return predictKernelAddress(owner, { index: BigInt(index) });
}

/**
 * KernelFactory.createAccount(initData, bytes32(index)): public, any sender
 * ([K] src/factory/KernelFactory.sol lines 18 to 29 at v3.3). The salt word is
 * the account index, as the engine's prediction uses it ([E] kernel-account.ts
 * line 331).
 */
export function createAccountCalldata(owner, index = 0n) {
  return hex(encodeFunctionCall(SIGNATURES.createAccount, [BYTES(accountInitData(owner)), B32('0x' + word(BigInt(index)))]));
}

/**
 * installModule(2, DelegationManager, initData). Kernel reads initData as
 * a 20-byte hook address followed by InstallExecutorDataFormat {bytes
 * executorData; bytes hookData} placed at initData + 20 ([K] src/Kernel.sol
 * lines 360 to 367; the struct in src/types/Structs.sol lines 59 to 62). The
 * hook is address(0), which Kernel records as "installed, no hook"
 * ([K] src/core/ExecutorManager.sol, _installExecutorWithoutInit), and both
 * byte strings are empty. The struct's two offsets and two zero lengths are
 * exactly encodeSequence([bytes "", bytes ""]).
 */
export function installExecutorCalldata() {
  const initData = new Uint8Array([...new Uint8Array(20), ...encodeSequence([BYTES(new Uint8Array()), BYTES(new Uint8Array())])]);
  return hex(encodeFunctionCall(SIGNATURES.installModule, [U256(MODULE_TYPE_EXECUTOR), A(ADDRESSES.delegationManager), BYTES(initData)]));
}

/** uninstallModule(2, DelegationManager, "") ([K] src/Kernel.sol lines 429 to 439). */
export function uninstallExecutorCalldata() {
  return hex(encodeFunctionCall(SIGNATURES.uninstallModule, [U256(MODULE_TYPE_EXECUTOR), A(ADDRESSES.delegationManager), BYTES(new Uint8Array())]));
}

/** isModuleInstalled(2, DelegationManager, "") ([K] src/Kernel.sol lines 487 to 497). */
export function isExecutorInstalledCalldata() {
  return hex(encodeFunctionCall(SIGNATURES.isModuleInstalled, [U256(MODULE_TYPE_EXECUTOR), A(ADDRESSES.delegationManager), BYTES(new Uint8Array())]));
}

/** The account's own execute() with one call, sent by the owner ([E] encodeKernelExecute). */
export function ownerExecuteCalldata(calls) {
  return hex(encodeKernelExecute(calls.map((c) => ({ to: c.to, value: BigInt(c.value ?? 0n), data: unhex(c.data ?? '0x') }))));
}

// ---------------------------------------------------------------------------
// The mandate: one delegation with four caveats
// ---------------------------------------------------------------------------

/**
 * ERC20PeriodTransferEnforcer terms: 116 packed bytes, token (20) || period
 * amount (32) || period duration in seconds (32) || start date (32)
 * ([MM] src/enforcers/ERC20PeriodTransferEnforcer.sol lines 149 to 160).
 */
export function periodTerms(token, amount, periodSeconds, start) {
  return '0x' + lower(token).slice(2) + word(BigInt(amount)) + word(BigInt(periodSeconds)) + word(BigInt(start));
}

/** ERC20TransferAmountEnforcer terms: token (20) || maximum (32) ([MM] ERC20TransferAmountEnforcer.sol lines 62 to 67). */
export function totalTerms(token, amount) {
  return '0x' + lower(token).slice(2) + word(BigInt(amount));
}

/**
 * AllowedCalldataEnforcer terms: start offset (32) || expected bytes
 * ([MM] src/enforcers/AllowedCalldataEnforcer.sol lines 55 to 59 and 77 to 89).
 * Offset 4 and one word fix the first argument of transfer(address,uint256),
 * the recipient.
 */
export function recipientTerms(payee) {
  return '0x' + word(4n) + word(payee);
}

/**
 * TimestampEnforcer terms: bytes16 "after" || bytes16 "before"; a zero half
 * is not checked; the delegation is usable only while block.timestamp <
 * before ([MM] src/enforcers/TimestampEnforcer.sol lines 36 to 46 and 55 to 63).
 */
export function timestampTerms(after, before) {
  if (BigInt(after) >= 1n << 128n || BigInt(before) >= 1n << 128n) throw new Error('timestamp does not fit in 128 bits');
  return '0x' + BigInt(after).toString(16).padStart(32, '0') + BigInt(before).toString(16).padStart(32, '0');
}

/**
 * The mandate's delegation, unsigned. `terms` is
 * { periodAmount, periodSeconds, start, total, payee, end }; the token is the
 * test USDC. Caveat order: period, total, payee, end time (the order the
 * DelegationManager calls their hooks in, [MM] DelegationManager.sol lines
 * 235 to 249).
 */
export function buildMandate({ account, agent, salt, terms }) {
  if (sameAddress(agent, ANY_DELEGATE)) throw new Error('the mandate must name the agent, never ANY_DELEGATE');
  return {
    delegate: checksum(agent),
    delegator: checksum(account),
    authority: ROOT_AUTHORITY,
    caveats: [
      { enforcer: ADDRESSES.periodEnforcer, terms: periodTerms(ADDRESSES.usdc, terms.periodAmount, terms.periodSeconds, terms.start), args: '0x' },
      { enforcer: ADDRESSES.totalEnforcer, terms: totalTerms(ADDRESSES.usdc, terms.total), args: '0x' },
      { enforcer: ADDRESSES.calldataEnforcer, terms: recipientTerms(terms.payee), args: '0x' },
      { enforcer: ADDRESSES.timestampEnforcer, terms: timestampTerms(0n, terms.end), args: '0x' },
    ],
    salt: BigInt(salt),
    signature: '0x',
  };
}

/**
 * The EIP-712 types of a delegation ([MM] src/utils/Constants.sol lines 12 to
 * 16): the signature and the caveats' args are not part of the hash.
 */
export const DELEGATION_TYPES = Object.freeze({
  Delegation: [
    { name: 'delegate', type: 'address' },
    { name: 'delegator', type: 'address' },
    { name: 'authority', type: 'bytes32' },
    { name: 'caveats', type: 'Caveat[]' },
    { name: 'salt', type: 'uint256' },
  ],
  Caveat: [
    { name: 'enforcer', type: 'address' },
    { name: 'terms', type: 'bytes' },
  ],
});

export function delegationDomain() {
  return { name: DM_DOMAIN_NAME, version: DM_DOMAIN_VERSION, chainId: CHAIN_ID, verifyingContract: ADDRESSES.delegationManager };
}

function typedMessage(d) {
  return {
    delegate: d.delegate,
    delegator: d.delegator,
    authority: d.authority,
    caveats: d.caveats.map((c) => ({ enforcer: c.enforcer, terms: c.terms })),
    salt: d.salt,
  };
}

/** The delegation hash ([MM] src/libraries/EncoderLib.sol lines 18 to 53): the key of disabledDelegations and of the enforcers' state. */
export function delegationHash(d) {
  return hex(hashStruct(DELEGATION_TYPES, 'Delegation', typedMessage(d)));
}

/** DelegationManager.getDomainHash(), computed locally (OpenZeppelin EIP712, name and version as above). */
export function delegationDomainHash() {
  return hex(domainSeparator(delegationDomain()));
}

/** The EIP-712 digest the DelegationManager hands to the account's isValidSignature ([MM] DelegationManager.sol lines 173 to 176). */
export function delegationTypedDigest(d) {
  return hex(typedDataDigest(delegationDomain(), DELEGATION_TYPES, 'Delegation', typedMessage(d)));
}

/**
 * The digest the owner key signs so that the account accepts the delegation
 * through ERC-1271: Kernel's Kernel(bytes32 hash) wrapper in the account's own
 * EIP-712 domain, bound to that account and chain ([E] kernelErc1271Digest).
 */
export function ownerDigestForMandate(d) {
  return hex(kernelErc1271Digest(unhex(delegationTypedDigest(d)), { chainId: CHAIN_ID, account: d.delegator }));
}

/** The account's ERC-1271 signature: 0x01 || ECDSA validator || r || s || v ([E] encodeKernelErc1271Signature). */
export function signMandate(d, ownerSigner) {
  const raw = ownerSigner.signDigest(unhex(ownerDigestForMandate(d)));
  return { ...d, signature: hex(encodeKernelErc1271Signature(ADDRESSES.ecdsaValidator, raw)) };
}

function delegationAbi(d) {
  return {
    kind: 'tuple',
    items: [
      A(d.delegate),
      A(d.delegator),
      B32(d.authority),
      { kind: 'array', items: d.caveats.map((c) => ({ kind: 'tuple', items: [A(c.enforcer), BYTES(c.terms), BYTES(c.args ?? '0x')] })) },
      U256(d.salt),
      BYTES(d.signature ?? '0x'),
    ],
  };
}

/**
 * abi.encode(Delegation) of one delegation, signature and caveat args included: the
 * unindexed data of the DelegationManager's RedeemedDelegation, DisabledDelegation and
 * EnabledDelegation events (slice p34-7a). recover-mandate.mjs decodes that data with a
 * decoder of its own and encodes the result again with this function, so that a
 * decoding that is not exact is noticed.
 */
export function encodeDelegation(d) {
  return hex(encodeSequence([delegationAbi(d)]));
}

/** A permission context: abi.encode(Delegation[]) from leaf to root ([MM] DelegationManager.sol line 142). */
export function permissionContext(chain) {
  return hex(encodeSequence([{ kind: 'array', items: chain.map(delegationAbi) }]));
}

/** ERC-7579 single execution: abi.encodePacked(target, value, callData) ([E] kernel-account.ts line 347). */
export function singleExecution(target, value, data) {
  return '0x' + lower(target).slice(2) + word(BigInt(value)) + (data ?? '0x').slice(2);
}

/** ERC-7579 batch execution: abi.encode(Execution[]) ([E] kernel-account.ts lines 350 to 361). */
export function batchExecution(calls) {
  return hex(encodeSequence([{ kind: 'array', items: calls.map((c) => ({ kind: 'tuple', items: [A(c.to), U256(c.value ?? 0n), BYTES(c.data ?? '0x')] })) }]));
}

/** redeemDelegations(contexts, modes, executions): the agent's own transaction to the DelegationManager. */
export function redeemCalldata(contexts, modes, executions) {
  return hex(
    encodeFunctionCall(SIGNATURES.redeemDelegations, [
      { kind: 'array', items: contexts.map(BYTES) },
      { kind: 'array', items: modes.map(B32) },
      { kind: 'array', items: executions.map(BYTES) },
    ]),
  );
}

/** One redemption of the signed mandate with one execution. */
export function redeemOne(signedMandate, execution, mode = MODE_SINGLE) {
  return redeemCalldata([permissionContext([signedMandate])], [mode], [execution]);
}

export function transferCalldata(to, amount) {
  return hex(encodeFunctionCall(SIGNATURES.transfer, [A(to), U256(amount)]));
}
export function approveCalldata(spender, amount) {
  return hex(encodeFunctionCall(SIGNATURES.approve, [A(spender), U256(amount)]));
}
export function balanceOfCalldata(who) {
  return hex(encodeFunctionCall(SIGNATURES.balanceOf, [A(who)]));
}

/** disableDelegation(mandate), sent by the owner through the account's execute (only the delegator may call it, [MM] DelegationManager.sol lines 53 to 56 and 90). */
export function disableThroughAccount(signedMandate) {
  const data = hex(encodeFunctionCall(SIGNATURES.disableDelegation, [delegationAbi(signedMandate)]));
  return ownerExecuteCalldata([{ to: ADDRESSES.delegationManager, value: 0n, data }]);
}
/** enableDelegation(mandate) through the account ([MM] DelegationManager.sol line 103): undoes a disable (docs/AGENT_MANDATE.md section 7, rule 6). */
export function enableThroughAccount(signedMandate) {
  const data = hex(encodeFunctionCall(SIGNATURES.enableDelegation, [delegationAbi(signedMandate)]));
  return ownerExecuteCalldata([{ to: ADDRESSES.delegationManager, value: 0n, data }]);
}

// ---------------------------------------------------------------------------
// Forged mandates, for the refusals the chain must give
// ---------------------------------------------------------------------------
//
// Since commit 155d20c ("Allow empty signatures"), which the deployed
// DelegationManager includes, the manager no longer refuses a delegation with
// an empty signature itself: for a delegator with code it hands every
// signature to the delegator's isValidSignature ([MM] DelegationManager.sol
// lines 160 to 180). Every forged signature therefore meets the account's own
// check. These helpers build the forgeries the dry run and the live program
// present.
//
// A signature that cannot be recovered (zero bytes) is refused by Solady's
// ECDSA.recover inside the ECDSA validator with InvalidSignature(); a
// well-formed signature by the wrong key, or over other terms, gets
// 0xffffffff from the validator ([K] src/validator/ECDSAValidator.sol lines
// 68 to 84) and the manager refuses with InvalidERC1271Signature().

/** A copy of a delegation carrying another signature. */
export function withSignature(d, signature) {
  return { ...d, signature };
}

/** 86 zero bytes: the length of the account's real signature, every byte zero. */
export const ZERO_SIGNATURE = '0x' + '00'.repeat(86);

/** The account's envelope (0x01 || ECDSA validator) around 65 zero bytes for r, s and v. */
export function zeroEnvelopeSignature() {
  return '0x01' + lower(ADDRESSES.ecdsaValidator).slice(2) + '00'.repeat(65);
}

/**
 * A copy of a mandate whose period amount and total are multiplied by
 * `factor`, keeping the original signature (which was made over the original
 * terms). The period caveat's terms are token (20 bytes) || amount (32) ||
 * duration (32) || start (32); the total caveat's are token (20) || amount (32).
 */
export function inflateMandate(d, factor) {
  const f = BigInt(factor);
  const bump = (terms, at) => {
    const h = terms.slice(2);
    const amount = BigInt('0x' + h.slice(at * 2, at * 2 + 64));
    return '0x' + h.slice(0, at * 2) + word(amount * f) + h.slice(at * 2 + 64);
  };
  const caveats = d.caveats.map((c, i) => (i === 0 || i === 1 ? { ...c, terms: bump(c.terms, 20) } : c));
  if (!sameAddress(caveats[0].enforcer, ADDRESSES.periodEnforcer) || !sameAddress(caveats[1].enforcer, ADDRESSES.totalEnforcer)) {
    throw new Error('inflateMandate expects the period and total caveats first');
  }
  return { ...d, caveats };
}

/** getDelegationHash(d) as an eth_call payload, to compare the local hash with the contract's. */
export function getDelegationHashCalldata(d) {
  return hex(encodeFunctionCall(SIGNATURES.getDelegationHash, [delegationAbi({ ...d, signature: '0x' })]));
}

// ---------------------------------------------------------------------------
// What was spent, read from the enforcers' public storage
// ---------------------------------------------------------------------------

export function spentCalldata(hash) {
  return hex(encodeFunctionCall(SIGNATURES.spentMap, [A(ADDRESSES.delegationManager), B32(hash)]));
}
export function periodicAllowanceCalldata(hash) {
  return hex(encodeFunctionCall(SIGNATURES.periodicAllowances, [A(ADDRESSES.delegationManager), B32(hash)]));
}
export function availableAmountCalldata(hash, periodTermsHex) {
  return hex(encodeFunctionCall(SIGNATURES.getAvailableAmount, [B32(hash), A(ADDRESSES.delegationManager), BYTES(periodTermsHex)]));
}
export function disabledCalldata(hash) {
  return hex(encodeFunctionCall(SIGNATURES.disabledDelegations, [B32(hash)]));
}
export function ecdsaOwnerCalldata(account) {
  return hex(encodeFunctionCall(SIGNATURES.ecdsaValidatorStorage, [A(account)]));
}
export function isValidSignatureCalldata(digest, signature) {
  return hex(encodeFunctionCall(SIGNATURES.isValidSignature, [B32(digest), BYTES(signature)]));
}

/** Splits return data into 32-byte words as bigints. */
export function words(data) {
  const d = (data ?? '0x').slice(2);
  const out = [];
  for (let i = 0; i + 64 <= d.length; i += 64) out.push(BigInt('0x' + d.slice(i, i + 64)));
  return out;
}
/** periodicAllowances returns (periodAmount, periodDuration, startDate, lastTransferPeriod, transferredInCurrentPeriod). */
export function decodePeriodicAllowance(data) {
  const [periodAmount, periodDuration, startDate, lastTransferPeriod, transferredInCurrentPeriod] = words(data);
  return { periodAmount, periodDuration, startDate, lastTransferPeriod, transferredInCurrentPeriod };
}
/** getAvailableAmount returns (availableAmount, isNewPeriod, currentPeriod). */
export function decodeAvailable(data) {
  const [availableAmount, isNewPeriod, currentPeriod] = words(data);
  return { availableAmount, isNewPeriod: isNewPeriod === 1n, currentPeriod };
}

/** The period index the enforcer uses: (now - start) / duration + 1, 0 before the start ([MM] ERC20PeriodTransferEnforcer.sol lines 250 to 254). */
export function periodIndexAt(time, start, periodSeconds) {
  const t = BigInt(time);
  if (t < BigInt(start)) return 0n;
  return (t - BigInt(start)) / BigInt(periodSeconds) + 1n;
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

const SECP256K1_N = secp256k1.Point.Fn.ORDER;

/**
 * A signer around a 32-byte private key. The key stays in this closure: the
 * returned object has no property that holds it, so printing or serialising
 * the signer never shows it.
 */
export function makeSigner(privateKey) {
  if (!(privateKey instanceof Uint8Array) || privateKey.length !== 32) throw new Error('a private key must be 32 bytes');
  const k = BigInt(hex(privateKey));
  if (k === 0n || k >= SECP256K1_N) throw new Error('the key is outside the secp256k1 range');
  const secret = Uint8Array.from(privateKey);
  const address = checksum(hex(keccak_256(secp256k1.getPublicKey(secret, false).subarray(1)).subarray(12)));
  const recovered = (digest) => secp256k1.sign(digest, secret, { prehash: false, format: 'recovered' });
  return Object.freeze({
    address,
    /** 65 bytes r || s || v with v = 27 or 28 (what ECDSA.recover in the validator expects). */
    signDigest(digest) {
      const s = recovered(digest);
      const out = new Uint8Array(65);
      out.set(s.subarray(1), 0);
      out[64] = s[0] + 27;
      return out;
    },
    /** An EIP-1559 transaction signed with [E] signEip1559 (which takes r || s || recid). */
    signTransaction(tx) {
      return signEip1559(tx, {
        sign(hash) {
          const s = recovered(hash);
          const out = new Uint8Array(65);
          out.set(s.subarray(1), 0);
          out[64] = s[0];
          return out;
        },
      });
    },
    toJSON() {
      return { address };
    },
  });
}

/** A throwaway signer made from a fixed label (the dry run's keys); never funded, never used for a transaction. */
export function labelSigner(label) {
  return makeSigner(keccak_256(new TextEncoder().encode(label)));
}

/** An address nobody holds a key for, made from a label. */
export function labelAddress(label) {
  return checksum('0x' + keccakHex(label).slice(-40));
}

export class KeyFileError extends Error {}

/**
 * The repository's one place for keys (AGENTS.md, "Toolchain"): a git-ignored
 * folder at the repository's root whose values the pre-commit secret scan
 * looks for in every commit.
 */
export const SECRETS_FOLDER = '.dev-wallet';

/**
 * Where a key file may lie: outside the repository, or directly in the
 * repository's secrets folder. Anywhere else inside the repository it is one
 * mistake away from being committed, and the secret scan would not know it.
 * Returns null when the place is allowed, or the sentence that says why not.
 * The folder's name is a parameter only for the offline check, whose runner
 * hides every path that holds the real name, a stand-in folder included.
 */
export function keyFilePlaceRefusal(file, repoRoot, secretsFolder = SECRETS_FOLDER) {
  const resolved = path.resolve(file);
  const rel = path.relative(repoRoot, resolved);
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  if (!inside) return null;
  if (path.dirname(resolved) === path.join(repoRoot, secretsFolder)) return null;
  return `${resolved} is inside the repository and not directly in its secrets folder (${secretsFolder}/); a key is kept there or outside the repository`;
}

const keyFilesRead = new Set();

/**
 * Reads a key file ONCE per process and returns a signer. The file must be a
 * regular file (not a symbolic link) owned by the user running the program
 * and readable by that user only (no permission bit for group or others), and
 * hold one line: 0x followed by 64 hex digits. The content is never printed,
 * logged or written anywhere: every refusal names the file and the rule, never
 * what the file holds.
 */
export function readKeyFile(file, { fsImpl = fs, uid = process.getuid?.() } = {}) {
  if (typeof file !== 'string' || file === '') throw new KeyFileError('no key file was named');
  const resolved = fsImpl.realpathSync?.(file) ?? file;
  if (keyFilesRead.has(resolved)) throw new KeyFileError(`the key file ${file} was already read once by this process`);
  let st;
  try {
    st = fsImpl.lstatSync(file);
  } catch {
    throw new KeyFileError(`the key file ${file} does not exist`);
  }
  if (st.isSymbolicLink()) throw new KeyFileError(`the key file ${file} is a symbolic link; name the file itself`);
  if (!st.isFile()) throw new KeyFileError(`the key file ${file} is not a regular file`);
  if ((st.mode & 0o077) !== 0) {
    throw new KeyFileError(`the key file ${file} can be read or written by others (mode ${(st.mode & 0o777).toString(8)}); it must be readable by its owner only (chmod 600)`);
  }
  if (uid !== undefined && st.uid !== uid) throw new KeyFileError(`the key file ${file} is not owned by the user running this program`);
  keyFilesRead.add(resolved);
  const text = fsImpl.readFileSync(file, 'utf8');
  if (!/^0x[0-9a-fA-F]{64}\n?$/.test(text)) throw new KeyFileError(`the key file ${file} is not one line of 0x and 64 hex digits`);
  try {
    return makeSigner(unhex(text.trim()));
  } catch {
    throw new KeyFileError(`the key file ${file} does not hold a valid secp256k1 key`);
  }
}

/** For the offline check only: forget which key files were read. */
export function _resetKeyFileReads() {
  keyFilesRead.clear();
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

/** The reading methods every program here may use. */
export const READ_METHODS = Object.freeze([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getCode',
  'eth_getStorageAt',
  'eth_getBalance',
  'eth_call',
  'eth_simulateV1',
  'eth_estimateGas',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_maxPriorityFeePerGas',
  // Slice p34-7a: the logs of the DelegationManager, read by recover-mandate.mjs.
  'eth_getLogs',
]);
export const SEND_METHOD = 'eth_sendRawTransaction';

export class RpcError extends Error {
  constructor(method, error) {
    super(`${method}: ${String(error?.message ?? 'error').slice(0, 300)}`);
    this.rpc = error;
  }
}

/** The host of a node address; the only part of it any program here prints. */
export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '(not a URL)';
  }
}

/**
 * A JSON-RPC transport for one node. Methods outside READ_METHODS are refused
 * before anything leaves the process; eth_sendRawTransaction passes only when
 * allowSend is true. The URL must be https (or http to a loopback address, for
 * the offline check's stand-ins) and must not carry user information.
 */
export function httpTransport(url, { allowSend = false, fetchFn = globalThis.fetch, timeoutMs = 30_000 } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('a node address is not a URL');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) throw new Error(`the node ${parsed.host} is not reached over https`);
  if (parsed.username || parsed.password) throw new Error(`the node address for ${parsed.host} carries user information; use one without`);
  let id = 0;
  const transport = async (method, params) => {
    const allowed = READ_METHODS.includes(method) || (allowSend && method === SEND_METHOD);
    if (!allowed) throw new Error(`method not allowed here: ${method}`);
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new RpcError(method, { message: `HTTP ${res.status}, not JSON` });
    }
    if (body.error) throw new RpcError(method, body.error);
    return body.result;
  };
  transport.host = parsed.host;
  transport.allowSend = allowSend;
  return transport;
}

/**
 * eth_simulateV1 over a list of blocks: [{ time, number?, overrides?, calls: [{ from,
 * to, data, value?, gas? }] }]. validation is off, so no fee is charged and
 * nonces are not checked; each call's gasUsed is what the node reports (it
 * includes the intrinsic cost). Returns one entry per call: { ok, returnData,
 * gasUsed, revert }.
 */
export async function simulate(rpc, blocks, { base = 'latest' } = {}) {
  const payload = {
    blockStateCalls: blocks.map((b) => ({
      blockOverrides: { time: toQuantity(b.time), baseFeePerGas: '0x0', ...(b.number !== undefined ? { number: toQuantity(b.number) } : {}) },
      ...(b.overrides ? { stateOverrides: b.overrides } : {}),
      calls: b.calls.map((c) => ({
        from: c.from,
        to: c.to,
        data: c.data,
        ...(c.value !== undefined && BigInt(c.value) !== 0n ? { value: toQuantity(c.value) } : {}),
        gas: toQuantity(c.gas ?? 8_000_000n),
        maxFeePerGas: '0x0',
        maxPriorityFeePerGas: '0x0',
      })),
    })),
    validation: false,
  };
  const result = await rpc('eth_simulateV1', [payload, base]);
  if (!Array.isArray(result) || result.length !== blocks.length) throw new Error('eth_simulateV1 returned an unexpected shape');
  return result.map((blk, i) => ({
    number: BigInt(blk.number),
    time: BigInt(blk.timestamp),
    calls: blk.calls.map((c) => {
      const ok = c.status === '0x1';
      const data = typeof c.error?.data === 'string' ? c.error.data : c.returnData;
      return { ok, returnData: c.returnData, gasUsed: BigInt(c.gasUsed ?? 0), revert: ok ? null : decodeRevert(data), logs: c.logs ?? [] };
    }),
  }));
}

/** The latest block's number, time and base fee. */
export async function latestBlock(rpc) {
  const b = await rpc('eth_getBlockByNumber', ['latest', false]);
  return { number: BigInt(b.number), time: BigInt(b.timestamp), baseFee: BigInt(b.baseFeePerGas ?? 0), hash: b.hash };
}

/** Refuses a node that is not Ethereum Sepolia. */
export async function assertSepolia(rpc) {
  const id = await rpc('eth_chainId', []);
  if (typeof id !== 'string' || BigInt(id) !== CHAIN_ID) {
    throw new Error(`the node ${rpc.host ?? ''} answers chain id ${id}, not Ethereum Sepolia (${CHAIN_ID}); refused`);
  }
}

/** State overrides that give `who` a USDC balance. FiatTokenV2_2 keeps balances in the mapping at slot 9 (as phase 33's simulations used it; each run reads balanceOf back to confirm). */
export function usdcBalanceOverride(holders) {
  const stateDiff = {};
  for (const [who, amount] of holders) stateDiff[keccakHex('0x' + word(who) + word(9n))] = '0x' + word(BigInt(amount));
  return { [ADDRESSES.usdc]: { stateDiff } };
}

export { hashStruct, typedDataDigest };
