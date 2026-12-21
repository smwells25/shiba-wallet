import { secp256k1 } from '@noble/curves/secp256k1.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { encodeFunctionCall, selector } from '../abi.js';
import { checksumAddress } from '../bridge/util.js';
import { typedDataDigest, type TypedDataDomain, type TypedDataTypes } from '../eip712.js';
import { toBytes, toHex, toWord } from '../encoding.js';
import { decodeUint256, encodeErc20BalanceOf } from '../erc20.js';
import { TRANSFER_TOPIC, addressTopic } from '../erc20-logs.js';
import { isExecutionRevertError, verifyContractSignature } from '../erc1271.js';
import { ecrecoverMatches, isErc6492Signature } from '../erc6492.js';
import type { JsonRpcTransport } from '../rpc.js';
import type { Call } from '../smart-account.js';
import type {
  AgentHandBack,
  AgentPaymentEvidence,
  AgentPaymentLog,
  AgentPayerKind,
  AgentPaymentProtocol,
  AgentPaymentVerification,
  AgentReadCall,
  AgentTypedData,
  AgentWalletRequest,
  MerchantAnswer,
  MerchantVerifyContext,
  PurchaseTerms,
  SigningRequestContext,
  WalletRequestContext,
} from './types.js';
import {
  AgentPaymentRefusal,
  address,
  base64Decode,
  base64Encode,
  decimalUint,
  domainChainId,
  eip155Chain,
  erc20AssetId,
  exactMembers,
  headerValue,
  hexBytes,
  isPlainObject,
  parseEip155Chain,
  parseJson,
  positiveSafeInteger,
  readAddress,
  readSafeUint,
  readUint,
  refuse,
  sameAddress,
  typedDataHasShape,
  utf8Decode,
} from './util.js';

/**
 * x402 as an agent-payment module: protocol version 2, the `exact` scheme
 * on EVM, with its default asset transfer method, an ERC-3009
 * TransferWithAuthorization (phase 31 demonstration, Path 2,
 * docs/PERSONAL_AGENT_DEMO.md section 6).
 *
 * Sources, read for this module (files of the x402 repository at commit
 * 60254227619f7a4e9d4462db1d40e31f23f813fa, cited as "spec" for
 * specs/x402-specification-v2.md, "http" for specs/transports-v2/http.md
 * and "evm" for specs/schemes/exact/scheme_exact_evm.md; "erc" for
 * ethereum/ERCs ERCS/erc-3009.md at 7c9338fe; "sol" for Circle's
 * contracts/v2/EIP3009.sol, circlefin/stablecoin-evm at 574b947d):
 *  - PaymentRequired: spec lines 70-118 (example 78-106, fields 112-118);
 *    PaymentRequirements: spec lines 120-130; ResourceInfo: spec lines
 *    132-141; Extensions: spec lines 143-150.
 *  - PaymentPayload: spec lines 152-205 (fields 197-205); the exact EVM
 *    payload `signature` and `authorization`: spec lines 207-223 and evm
 *    lines 26-68.
 *  - SettlementResponse: spec lines 225-253 (fields 244-253).
 *  - HTTP: status 402 with the PAYMENT-REQUIRED header, "Base64-encoded
 *    PaymentRequired schema in header" (http lines 9-15); PAYMENT-SIGNATURE,
 *    "Base64-encoded PaymentPayload schema" (http lines 55-60);
 *    PAYMENT-RESPONSE, "Base64-encoded SettlementResponse schema" (http
 *    lines 111-116); header summary http lines 164-170.
 *  - The eip3009 method: default when no assetTransferMethod is given (evm
 *    line 16); extra.assetTransferMethod "if present, MUST be eip3009",
 *    extra.name and extra.version "required", the token's EIP-712 domain
 *    name and version (evm lines 70-74); verification (evm lines 76-82);
 *    settlement by calling transferWithAuthorization (evm lines 84-86).
 *    Reserved keys assetTransferMethod and paymentFlow, and the
 *    authorization flow as the default (spec lines 285-301).
 *  - The signed message: erc line 187, the type string
 *    "TransferWithAuthorization(address from,address to,uint256 value,
 *    uint256 validAfter,uint256 validBefore,bytes32 nonce)" (one line in
 *    the source), with the domain fields of erc line 171 and the
 *    eth_signTypedData_v4 example of erc lines 250-286; its type hash
 *    equals sol line 35.
 *  - The settlement call: sol lines 117-125 (the internal
 *    _transferWithAuthorization with `bytes memory signature`, "produced by
 *    an EOA wallet or a contract wallet", line 115) and the nonce read
 *    authorizationState(address,bytes32) at sol lines 64-70.
 *
 * Where the specification leaves something open, the simplest reading is
 * chosen and marked "OPEN" where it is used. The headers' JSON is encoded
 * as UTF-8 before base64 (OPEN: the specification says "base64-encoded
 * JSON" and names no character encoding).
 *
 * Supported, and nothing else (every other case is refused with a message):
 * x402Version 2; scheme "exact"; one configured eip155 network (Ethereum
 * Sepolia by default); asset and payTo as addresses; the eip3009 method;
 * the authorization payment flow; no extensions; and a payer of one of two
 * kinds, told apart by whether the payer's address has code:
 *  - a regular account (no code at the address, an externally owned
 *    account): the specification's own case ("The 65-byte signature", evm
 *    line 30); the signature must be exactly 65 bytes, r || s || v, and
 *    recover to the payer (added in phase 32, slice p32-3a);
 *  - an account with code (a deployed smart account, or an externally owned
 *    account with an EIP-7702 delegation): its ERC-1271 isValidSignature
 *    must accept the signature.
 * An ERC-6492-wrapped signature is refused for both kinds: phase 30 saw in
 * simulation that Sepolia's USDC does not unwrap it
 * (docs/phases/phase-30.md).
 *
 * How the token checks the signature, which this module mirrors. Read in
 * circlefin/stablecoin-evm at commit
 * 574b947dfcfcb5fa05b46d8961ece29e06b14129 (the "574b947d" above, resolved
 * in a clone of the repository on 2026-12-20, unambiguous there):
 *  - contracts/v2/FiatTokenV2_2.sol lines 116-134: the public bytes form of
 *    transferWithAuthorization passes the signature unchanged to the
 *    internal _transferWithAuthorization (sol lines 117-145), which calls
 *    _requireValidSignature (sol lines 276-289):
 *    `SignatureChecker.isValidSignatureNow(signer,
 *    MessageHashUtils.toTypedDataHash(_domainSeparator(), dataHash),
 *    signature)`.
 *  - contracts/util/SignatureChecker.sol lines 43-46:
 *    `if (!isContract(signer)) { return ECRecover.recover(digest,
 *    signature) == signer; } return isValidERC1271SignatureNow(signer,
 *    digest, signature);`, where isContract is `extcodesize(addr) > 0`
 *    (lines 80-86).
 *  - contracts/util/ECRecover.sol: the bytes form requires
 *    `signature.length == 65` (line 81) and reads r, s and v from it in that
 *    order (lines 90-94); the (v, r, s) form then reverts when
 *    `uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0`
 *    (lines 51-56) and when `v != 27 && v != 28` (lines 58-60), and requires
 *    the recovered signer to be non-zero (line 64).
 * So the bytes form, which is the only settlement call this module builds,
 * accepts a regular account's plain 65-byte signature, and the settlement
 * call, decodeX402SettlementCall and a submitter that relies on it need no
 * change for that payer. Reading the repository does not show which version
 * of the token a given network runs (as for the smart account, see the
 * settlement function below), so Sepolia's USDC was asked on 2026-12-20 by
 * read-only simulation: scripts/prototypes/personal-agent/
 * regular-account-authorization.mjs, one eth_simulateV1 request against the
 * real token through a public node, with the payer's code set to empty and
 * its balance set by a state override. It was a simulation, not a
 * settlement: no transaction was sent. In it, the bytes form of
 * transferWithAuthorization accepted a regular account's 65-byte signature
 * (r || s || v, v of 27 or 28) and moved the amount, and the (v, r, s) form
 * accepted the same kind of signature. It reverted on: the same
 * authorization a second time ("FiatTokenV2: authorization is used or
 * canceled"); a flipped v and an amount changed after signing
 * ("FiatTokenV2: invalid signature"); the high-s twin ("ECRecover: invalid
 * signature 's' value"); a v of 0 or 1 ("ECRecover: invalid signature 'v'
 * value"); and 64 bytes ("ECRecover: invalid signature length"). Those are
 * the texts of the source above, so Sepolia's token behaves as that version
 * does for a signer without code. A real settlement from a regular account
 * followed on 2026-12-20 (phase 32, pass p32-3c, docs/phases/phase-32.md):
 * the app, in Expo Go on the Android emulator, signed the authorization
 * with the regular account's key; this module verified it as a regular
 * account; and the demonstration's company submitted it through the bytes
 * form of transferWithAuthorization (selector 0xcf092995) in transaction
 * 0x59e4555b7b78f1f03a09678829656a053ee27b712ec32046e49a14e53bcc41ae,
 * included in block 12380051 of Ethereum Sepolia with status 1. Its input
 * carries a 65-byte signature with a v of 27 and an s in the lower half of
 * the curve order, and the token moved 0.25 test USDC from the regular
 * account to the payee. Not seen with a real wallet: an account with an
 * EIP-7702 delegation, an undeployed smart account meeting the 65-byte
 * rule, a real phone, iOS, or a development build.
 *
 * The checks of a regular account's signature, and why each is made here:
 *  - Exactly 65 bytes: the token requires it (ECRecover.sol line 81), and so
 *    does x402's reference facilitator (verifySignature.ts lines 278-291 at
 *    x402 commit 6025422). A 64-byte compact signature (EIP-2098) is
 *    therefore refused; the token would revert on it.
 *  - r between 1 and n - 1 (n the secp256k1 order): an r outside that range
 *    recovers to no key; the precompile then yields the zero address, which
 *    the token refuses (ECRecover.sol line 64).
 *  - s between 1 and n / 2 (rounded down; this is the token's literal
 *    above): a REQUIREMENT of the token (ECRecover.sol lines 51-56), the
 *    low-s rule of EIP-2, and refused by x402's reference too
 *    (verifySignature.ts lines 52-84). Accepting the high-s twin here would
 *    only pass a payment the token then refuses.
 *  - v of 27 or 28 only, not 0 or 1: the token reverts on any other v
 *    (ECRecover.sol lines 58-60) and this module passes the signature bytes
 *    to the token unchanged. x402's reference settles a 65-byte signature
 *    through the (v, r, s) form instead, with the v that viem's
 *    parseSignature returns, or yParity + 27 when it returns none
 *    (eip3009-utils.ts lines 348-358 at x402 commit 6025422); what viem
 *    returns for a v of 0 or 1 was not read (viem is in neither
 *    repository). This module does not rewrite a signature, so it refuses
 *    those forms. The wallet signs with 27 or 28.
 *  - It recovers to the payer over exactly the digest computed below from
 *    the merchant's OWN requirements: the token's name and version, this
 *    module's chain id and the token's address (x402TokenDomain), which is
 *    the domain the token rebuilds (EIP712.sol lines 33-48: name, version
 *    "2", the chain id, address(this)). A signature made for another chain,
 *    another token, another name or version, or another member of the
 *    authorization recovers to another address and is refused.
 *
 * What allowing a regular account changes for safety, and what covers it:
 *  - The payer's kind is read once, from eth_getCode at the block tag of
 *    the other reads, and is NOT a promise about the settlement block. The
 *    token decides again at settlement with extcodesize (SignatureChecker
 *    lines 43-46). An address with no code when verified may have code when
 *    settled (an EIP-7702 delegation, or a contract deployed at the
 *    address); the token then asks the code's isValidSignature, which may
 *    refuse the 65-byte signature, and the settlement reverts. The reverse
 *    (a delegation cleared between the two) sends a smart-account signature
 *    to ecrecover, which refuses any length but 65. In both cases the token
 *    moves nothing unless its own check passes, so no one is paid by a
 *    signature the token would not accept; the merchant's loss is the fee
 *    of a reverted transaction. That is why verification is a pre-check
 *    only: the caller simulates the returned settlement call just before
 *    submitting it, and decides that the order is paid only from the
 *    receipt (verifyX402SettlementReceipt), never from this result.
 *  - An EIP-7702 account: its code is the 23-byte delegation indicator
 *    0xef0100 || delegate, eth_getCode returns it, and EXTCODESIZE returns
 *    23 (EIP-7702 as this package read it on 2026-10-01, quoted in
 *    contract-risk.ts and eip7702.ts). So this module and the token both
 *    take the ERC-1271 path for it, and the delegate decides; they cannot
 *    disagree about the path while the code stays the same. x402's
 *    reference says the same (verifySignature.ts lines 137-160: "7702-
 *    delegated EOAs take the EIP-1271 path because they have code"). Such an
 *    account is reported as a smart account.
 *  - Malleability and replay: the token marks the (payer, nonce) pair used
 *    before it transfers (sol lines 126-144) and refuses a used pair (sol
 *    lines 296-304), so a second form of the same signature could not be
 *    settled twice even if it were accepted; it is refused anyway (s above).
 *    The nonce is read through authorizationState before this returns, and
 *    the settlement carries that read again for the caller to make just
 *    before submitting.
 *  - An ERC-6492-wrapped signature is refused before the payer's code is
 *    read, for either kind: the wrapper is recognised from the signature
 *    alone (its last 32 bytes), ERC-6492 itself checks for the wrapper first
 *    in its verifier order (erc6492.ts), and a wrapped signature is never 65
 *    bytes long, so on an address without code it could never pass the
 *    checks above anyway; checking it first gives the true reason. (A plain
 *    65-byte signature never looks wrapped: its last byte would have to be
 *    0x92, which is not a valid v.)
 */

export const X402_EXACT_PROTOCOL_ID = 'x402-exact';
export const X402_EXACT_PROTOCOL_LABEL = 'x402, exact scheme on EVM (ERC-3009 transfer authorisation)';

/** The default and only network of the demonstration: Ethereum Sepolia. */
export const X402_DEFAULT_CHAIN_ID = 11155111n;

/** "Protocol version identifier (must be 2)" (spec line 114). */
export const X402_VERSION = 2;
export const X402_PAYMENT_REQUIRED_STATUS = 402;
export const X402_PAYMENT_REQUIRED_HEADER = 'PAYMENT-REQUIRED';
export const X402_PAYMENT_SIGNATURE_HEADER = 'PAYMENT-SIGNATURE';
export const X402_PAYMENT_RESPONSE_HEADER = 'PAYMENT-RESPONSE';
export const X402_EXACT_SCHEME = 'exact';
export const X402_EIP3009_METHOD = 'eip3009';
export const X402_AUTHORIZATION_FLOW = 'authorization';

export const ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE = 'TransferWithAuthorization';
/** The fields of TransferWithAuthorization, in order, as [type, name] (erc line 187). */
export const ERC3009_TRANSFER_WITH_AUTHORIZATION_FIELDS = [
  ['address', 'from'],
  ['address', 'to'],
  ['uint256', 'value'],
  ['uint256', 'validAfter'],
  ['uint256', 'validBefore'],
  ['bytes32', 'nonce'],
] as const;
export const ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES: TypedDataTypes = {
  [ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE]: ERC3009_TRANSFER_WITH_AUTHORIZATION_FIELDS.map(([type, name]) => ({
    name,
    type,
  })),
};
/** TRANSFER_WITH_AUTHORIZATION_TYPEHASH as sol line 35 states it; the tests recompute it. */
export const ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPEHASH =
  '0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267';

/**
 * The settlement function. The parameter list is that of sol lines 117-125
 * (address from, address to, uint256 value, uint256 validAfter, uint256
 * validBefore, bytes32 nonce, bytes signature). The public name
 * `transferWithAuthorization` is the one the x402 settlement step names
 * (evm line 86) and sol lines 28-30 ask inheriting contracts to wrap the
 * internal function with. The public wrapper is in the same repository at
 * the same commit, contracts/v2/FiatTokenV2_2.sol lines 116-134 (read on
 * 2026-12-19): an external function of this name and parameter list,
 * "Signature bytes signed by an EOA wallet or a contract wallet", guarded
 * by whenNotPaused and by notBlacklisted for both the payer and the payee.
 * Reading the repository does not show which version a given network's
 * token runs; the phase 30 probe found a function with this selector on
 * Sepolia's USDC (docs/phases/phase-30.md).
 */
export const ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SIGNATURE =
  'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)';
export const ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR = toHex(
  selector(ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SIGNATURE),
);
/** authorizationState(address authorizer, bytes32 nonce) returns (bool) "True if the nonce is used" (sol lines 56-70). */
export const ERC3009_AUTHORIZATION_STATE_SIGNATURE = 'authorizationState(address,bytes32)';
export const ERC3009_AUTHORIZATION_STATE_SELECTOR = toHex(selector(ERC3009_AUTHORIZATION_STATE_SIGNATURE));

const TOKEN_DOMAIN_FIELDS = ['name', 'version', 'chainId', 'verifyingContract'] as const;

// ---------------------------------------------------------------------------
// Message shapes
// ---------------------------------------------------------------------------

/** ResourceInfo (spec lines 132-141). */
export interface X402ResourceInfo {
  url: string;
  description?: string;
  mimeType?: string;
  serviceName?: string;
  tags?: string[];
  iconUrl?: string;
}

/** PaymentRequirements (spec lines 120-130). */
export interface X402PaymentRequirements {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>;
}

/** PaymentRequired (spec lines 108-118). */
export interface X402PaymentRequired {
  x402Version: number;
  error?: string;
  resource: X402ResourceInfo;
  accepts: X402PaymentRequirements[];
  extensions?: Record<string, unknown>;
}

/** The EIP-3009 Authorization object (spec lines 214-223); every value a string. */
export interface X402Eip3009Authorization {
  from: string;
  to: string;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: string;
}

/** PaymentPayload with the exact EVM eip3009 payload (spec lines 193-223). */
export interface X402PaymentPayload {
  x402Version: number;
  resource?: X402ResourceInfo;
  accepted: X402PaymentRequirements;
  payload: { signature: string; authorization: X402Eip3009Authorization };
  extensions?: Record<string, unknown>;
}

/** SettlementResponse (spec lines 240-253). */
export interface X402SettlementResponse {
  success: boolean;
  errorReason?: string;
  errorMessage?: string;
  payer?: string;
  transaction: string;
  network: string;
  amount?: string;
  extensions?: Record<string, unknown>;
}

function optionalString(record: Record<string, unknown>, key: string, what: string): void {
  if (record[key] !== undefined && typeof record[key] !== 'string') refuse(`${what}.${key} must be a string.`);
}

function parseResourceInfo(value: unknown, what: string): X402ResourceInfo {
  const r = exactMembers(value, ['url'], ['description', 'mimeType', 'serviceName', 'tags', 'iconUrl'], what);
  if (typeof r.url !== 'string' || r.url === '') refuse(`${what}.url must be a non-empty string.`);
  for (const key of ['description', 'mimeType', 'serviceName', 'iconUrl']) optionalString(r, key, what);
  if (r.tags !== undefined && (!Array.isArray(r.tags) || !r.tags.every((t) => typeof t === 'string'))) {
    refuse(`${what}.tags must be a list of strings.`);
  }
  return r as unknown as X402ResourceInfo;
}

function parseExtensions(value: unknown, what: string): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) refuse(`${what} must be an object.`);
  return value;
}

/** Reads one PaymentRequirements object strictly for its specified members (spec lines 120-130). */
export function parseX402PaymentRequirements(value: unknown, what = 'PaymentRequirements'): X402PaymentRequirements {
  const r = exactMembers(value, ['scheme', 'network', 'amount', 'asset', 'payTo', 'maxTimeoutSeconds'], ['extra'], what);
  for (const key of ['scheme', 'network', 'amount', 'asset', 'payTo']) {
    if (typeof r[key] !== 'string') refuse(`${what}.${key} must be a string.`);
  }
  if (typeof r.maxTimeoutSeconds !== 'number') refuse(`${what}.maxTimeoutSeconds must be a number.`);
  if (r.extra !== undefined && !isPlainObject(r.extra)) refuse(`${what}.extra must be an object.`);
  return r as unknown as X402PaymentRequirements;
}

/** Reads a PaymentRequired object strictly (spec lines 108-118). */
export function parseX402PaymentRequired(value: unknown): X402PaymentRequired {
  const r = exactMembers(value, ['x402Version', 'resource', 'accepts'], ['error', 'extensions'], 'PaymentRequired');
  if (r.x402Version !== X402_VERSION) refuse(`PaymentRequired.x402Version is ${JSON.stringify(r.x402Version)}; only ${X402_VERSION} is supported.`);
  optionalString(r, 'error', 'PaymentRequired');
  parseResourceInfo(r.resource, 'PaymentRequired.resource');
  if (!Array.isArray(r.accepts) || r.accepts.length === 0) refuse('PaymentRequired.accepts must be a non-empty list.');
  r.accepts.forEach((entry, i) => parseX402PaymentRequirements(entry, `PaymentRequired.accepts[${i}]`));
  parseExtensions(r.extensions, 'PaymentRequired.extensions');
  return r as unknown as X402PaymentRequired;
}

function parseAuthorization(value: unknown): X402Eip3009Authorization {
  const a = exactMembers(value, ['from', 'to', 'value', 'validAfter', 'validBefore', 'nonce'], [], 'payload.authorization');
  for (const key of ['from', 'to', 'value', 'validAfter', 'validBefore', 'nonce']) {
    if (typeof a[key] !== 'string') refuse(`payload.authorization.${key} must be a string.`);
  }
  return a as unknown as X402Eip3009Authorization;
}

/** Reads a PaymentPayload with an exact EVM eip3009 payload strictly (spec lines 193-223). */
export function parseX402PaymentPayload(value: unknown): X402PaymentPayload {
  const r = exactMembers(value, ['x402Version', 'accepted', 'payload'], ['resource', 'extensions'], 'PaymentPayload');
  if (r.x402Version !== X402_VERSION) refuse(`PaymentPayload.x402Version is ${JSON.stringify(r.x402Version)}; only ${X402_VERSION} is supported.`);
  if (r.resource !== undefined) parseResourceInfo(r.resource, 'PaymentPayload.resource');
  parseX402PaymentRequirements(r.accepted, 'PaymentPayload.accepted');
  const payload = exactMembers(r.payload, ['signature', 'authorization'], [], 'PaymentPayload.payload');
  if (typeof payload.signature !== 'string') refuse('payload.signature must be a string.');
  parseAuthorization(payload.authorization);
  parseExtensions(r.extensions, 'PaymentPayload.extensions');
  return r as unknown as X402PaymentPayload;
}

/** Reads a SettlementResponse strictly (spec lines 240-253). */
export function parseX402SettlementResponse(value: unknown): X402SettlementResponse {
  const r = exactMembers(
    value,
    ['success', 'transaction', 'network'],
    ['errorReason', 'errorMessage', 'payer', 'amount', 'extensions'],
    'SettlementResponse',
  );
  if (typeof r.success !== 'boolean') refuse('SettlementResponse.success must be true or false.');
  for (const key of ['transaction', 'network']) {
    if (typeof r[key] !== 'string') refuse(`SettlementResponse.${key} must be a string.`);
  }
  for (const key of ['errorReason', 'errorMessage', 'payer', 'amount']) optionalString(r, key, 'SettlementResponse');
  parseExtensions(r.extensions, 'SettlementResponse.extensions');
  return r as unknown as X402SettlementResponse;
}

/** base64(UTF-8(JSON)), the value of each of the three headers (http lines 11-12, 59-60, 115-116). */
export function encodeX402Header(value: unknown): string {
  return base64Encode(utf8ToBytes(JSON.stringify(value)));
}

/** The JSON value of one of the three headers. */
export function decodeX402Header(text: string, header: string): unknown {
  return parseJson(utf8Decode(base64Decode(text, `The ${header} header`), `The ${header} header`), `The ${header} header`);
}

// ---------------------------------------------------------------------------
// Choosing the requirements this module can pay
// ---------------------------------------------------------------------------

/** A PaymentRequirements entry this module accepts, with its values in engine types. */
export interface X402ExactRequirements {
  /** The entry exactly as the merchant wrote it. */
  wire: X402PaymentRequirements;
  chainId: bigint;
  token: string;
  payTo: string;
  amount: bigint;
  maxTimeoutSeconds: number;
  /** The token's EIP-712 domain name and version (extra.name, extra.version; evm lines 73-74). */
  tokenName: string;
  tokenVersion: string;
}

/** Checks one entry; returns the reason it cannot be paid, or the entry in engine types. */
export function readX402ExactRequirements(entry: X402PaymentRequirements, chainId: bigint): X402ExactRequirements | string {
  try {
    if (entry.scheme !== X402_EXACT_SCHEME) return `scheme ${JSON.stringify(entry.scheme)} is not supported`;
    if (parseEip155Chain(entry.network, 'network') !== chainId) {
      return `network ${entry.network} is not ${eip155Chain(chainId)}`;
    }
    const extra = entry.extra;
    if (!extra) return 'extra.name and extra.version (the token EIP-712 domain) are missing';
    for (const key of Object.keys(extra)) {
      if (!['assetTransferMethod', 'paymentFlow', 'name', 'version'].includes(key)) return `extra.${key} is not supported`;
    }
    if (extra.assetTransferMethod !== undefined && extra.assetTransferMethod !== X402_EIP3009_METHOD) {
      return `asset transfer method ${JSON.stringify(extra.assetTransferMethod)} is not supported`;
    }
    if (extra.paymentFlow !== undefined && extra.paymentFlow !== X402_AUTHORIZATION_FLOW) {
      return `payment flow ${JSON.stringify(extra.paymentFlow)} is not supported`;
    }
    if (typeof extra.name !== 'string' || extra.name === '' || typeof extra.version !== 'string' || extra.version === '') {
      return 'extra.name and extra.version must be non-empty strings';
    }
    const amount = decimalUint(entry.amount, 'amount');
    if (amount === 0n) return 'the amount is zero';
    return {
      wire: entry,
      chainId,
      token: address(entry.asset, 'asset'),
      payTo: address(entry.payTo, 'payTo'),
      amount,
      maxTimeoutSeconds: positiveSafeInteger(entry.maxTimeoutSeconds, 'maxTimeoutSeconds'),
      tokenName: extra.name,
      tokenVersion: extra.version,
    };
  } catch (error) {
    if (error instanceof AgentPaymentRefusal) return error.message;
    throw error;
  }
}

/**
 * The one entry of `accepts` this module can pay. Entries it cannot pay are
 * skipped, as clients "SHOULD skip such accepts[] entries" (spec line 291).
 * Refuses when none qualifies, and when more than one does (OPEN: the
 * specification leaves the choice to the client; refusing is the narrowest
 * reading).
 */
export function selectX402ExactRequirements(paymentRequired: X402PaymentRequired, chainId: bigint): X402ExactRequirements {
  if (paymentRequired.extensions !== undefined && Object.keys(paymentRequired.extensions).length > 0) {
    refuse('The merchant asks for x402 extensions; this module implements none.');
  }
  const reasons: string[] = [];
  const usable: X402ExactRequirements[] = [];
  paymentRequired.accepts.forEach((entry, i) => {
    const read = readX402ExactRequirements(entry, chainId);
    if (typeof read === 'string') reasons.push(`accepts[${i}]: ${read}`);
    else usable.push(read);
  });
  if (usable.length === 0) refuse(`No payment option can be paid by this module (${reasons.join('; ')}).`);
  if (usable.length > 1) refuse('More than one payment option qualifies; this module does not choose between them.');
  return usable[0]!;
}

// ---------------------------------------------------------------------------
// The signed message and the settlement
// ---------------------------------------------------------------------------

/** The token's EIP-712 domain (erc line 171; name and version from extra, evm lines 73-74). */
export function x402TokenDomain(req: X402ExactRequirements): TypedDataDomain {
  return { name: req.tokenName, version: req.tokenVersion, chainId: req.chainId, verifyingContract: req.token };
}

/** The TransferWithAuthorization as typed data for eth_signTypedData_v4 (erc lines 250-286). */
export function x402TransferAuthorizationTypedData(req: X402ExactRequirements, authorization: X402Eip3009Authorization): AgentTypedData {
  return {
    domain: x402TokenDomain(req),
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      ...ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
    },
    primaryType: ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE,
    message: { ...authorization },
  };
}

/** The digest the token checks: EIP-712 over its own domain (sol lines 127-141 and 281-286). */
export function x402TransferAuthorizationDigest(req: X402ExactRequirements, authorization: X402Eip3009Authorization): Uint8Array {
  return typedDataDigest(
    x402TokenDomain(req),
    ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
    ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE,
    { ...authorization },
  );
}

/** The data of transferWithAuthorization(from, to, value, validAfter, validBefore, nonce, bytes signature). */
function settlementCallData(authorization: X402Eip3009Authorization, signature: Uint8Array): Uint8Array {
  return encodeFunctionCall(ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SIGNATURE, [
    { kind: 'address', value: authorization.from },
    { kind: 'address', value: authorization.to },
    { kind: 'uint256', value: BigInt(authorization.value) },
    { kind: 'uint256', value: BigInt(authorization.validAfter) },
    { kind: 'uint256', value: BigInt(authorization.validBefore) },
    { kind: 'fixedBytes', value: toBytes(authorization.nonce) },
    { kind: 'bytes', value: signature },
  ]);
}

/** transferWithAuthorization(from, to, value, validAfter, validBefore, nonce, bytes signature). */
export function x402SettlementCall(token: string, authorization: X402Eip3009Authorization, signature: Uint8Array): Call {
  return {
    to: checksumAddress(token),
    value: 0n,
    data: settlementCallData(authorization, signature),
  };
}

/** The read call authorizationState(from, nonce): true when the nonce is used or cancelled (sol lines 56-70). */
export function x402AuthorizationStateCall(token: string, from: string, nonce: string): AgentReadCall {
  return {
    to: checksumAddress(token),
    data: encodeFunctionCall(ERC3009_AUTHORIZATION_STATE_SIGNATURE, [
      { kind: 'address', value: from },
      { kind: 'fixedBytes', value: toBytes(hexBytes(nonce, 32, 'The nonce')) },
    ]),
    description: 'Whether the authorization nonce has already been used or cancelled (true means it cannot be settled).',
  };
}

/** Decodes authorizationState's bool strictly: one word, 0 or 1. */
export function decodeAuthorizationState(result: unknown): boolean {
  if (typeof result !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(result)) {
    throw new Error('authorizationState did not return one 32-byte word.');
  }
  const n = BigInt(result);
  if (n > 1n) throw new Error('authorizationState returned a word that is not a bool.');
  return n === 1n;
}

async function readCall(transport: JsonRpcTransport, call: AgentReadCall, blockTag: string): Promise<unknown> {
  return transport('eth_call', [{ to: call.to, data: toHex(call.data) }, blockTag]);
}

/** Builds the authorization the payer signs, refusing a window the merchant would not accept. */
export function buildX402Authorization(
  req: X402ExactRequirements,
  payer: string,
  context: Pick<WalletRequestContext, 'now' | 'nonce' | 'window'>,
): X402Eip3009Authorization {
  const from = address(payer, 'payer');
  if (!(context.nonce instanceof Uint8Array) || context.nonce.length !== 32) {
    refuse('A 32-byte random nonce is needed for an ERC-3009 authorization.');
  }
  const window = context.window;
  if (!window) refuse('A validity window is needed for an ERC-3009 authorization.');
  const { validAfter, validBefore } = window;
  if (!Number.isSafeInteger(validAfter) || !Number.isSafeInteger(validBefore) || validAfter < 0) {
    refuse('The validity window must be whole Unix seconds.');
  }
  if (validAfter >= validBefore) refuse('The validity window ends before it starts.');
  if (validAfter > context.now) refuse('The validity window must already have started.');
  if (validBefore <= context.now) refuse('The validity window has already ended.');
  // OPEN: maxTimeoutSeconds is "Maximum time allowed for payment completion" (spec line 129).
  // Read here as: the authorization must not stay valid longer than that from now.
  if (validBefore > context.now + req.maxTimeoutSeconds) {
    refuse(`The validity window outlasts the merchant's ${req.maxTimeoutSeconds}-second limit.`);
  }
  return {
    from,
    to: req.payTo,
    value: req.amount.toString(10),
    validAfter: String(validAfter),
    validBefore: String(validBefore),
    nonce: toHex(context.nonce),
  };
}

// ---------------------------------------------------------------------------
// Merchant side
// ---------------------------------------------------------------------------

function sameRequirements(a: X402PaymentRequirements, b: X402PaymentRequirements): boolean {
  const keys = (r: X402PaymentRequirements) => Object.keys(r).filter((k) => (r as unknown as Record<string, unknown>)[k] !== undefined).sort();
  const ka = keys(a);
  const kb = keys(b);
  if (ka.join() !== kb.join()) return false;
  for (const key of ['scheme', 'network', 'amount', 'asset', 'payTo', 'maxTimeoutSeconds'] as const) {
    if (a[key] !== b[key]) return false;
  }
  const ea = a.extra ?? {};
  const eb = b.extra ?? {};
  const ke = Object.keys(ea).sort();
  if (ke.join() !== Object.keys(eb).sort().join()) return false;
  return ke.every((k) => ea[k] === eb[k]);
}

/** The order of secp256k1, from @noble/curves. */
const SECP256K1_N = secp256k1.Point.Fn.ORDER;
/**
 * n / 2 rounded down. It equals the literal the token compares s with
 * (ECRecover.sol lines 52-53, see the module comment); the tests check that.
 */
export const X402_SECP256K1_HALF_N = SECP256K1_N >> 1n;

/**
 * Refuses, with a sentence, a regular account's signature that the token's
 * bytes form of transferWithAuthorization would not accept for `payer` over
 * `digest`: not exactly 65 bytes (r || s || v), r outside 1..n-1, s outside
 * 1..n/2, v other than 27 or 28, or a signature that does not recover to
 * the payer. The module comment gives the source of each rule.
 */
function requireRegularAccountSignature(payer: string, digest: Uint8Array, signature: Uint8Array): void {
  if (signature.length !== 65) {
    refuse(
      `The payer has no contract code (a regular account), so its signature must be exactly 65 bytes (r, s, v); ` +
        `this one is ${signature.length} bytes.`,
    );
  }
  const r = BigInt(toHex(signature.slice(0, 32)));
  const s = BigInt(toHex(signature.slice(32, 64)));
  const v = signature[64]!;
  if (r === 0n || r >= SECP256K1_N) refuse('The signature\'s r value is zero or not below the curve order, so it belongs to no account.');
  if (s === 0n || s > X402_SECP256K1_HALF_N) {
    refuse('The signature\'s s value is zero or in the upper half of the curve order; the token accepts only the lower-half form.');
  }
  if (v !== 27 && v !== 28) refuse(`The signature's v value is ${v}; the token accepts only 27 or 28.`);
  const recovered = ecrecoverMatches(payer, digest, signature);
  if (!recovered.valid) refuse(`The signature was not made by the payer's key (${recovered.detail ?? 'it does not recover'}).`);
}

/** eth_getCode of the payer, strictly: hex bytes or an Error (a malformed answer is not read as "no code"). */
async function readPayerCode(transport: JsonRpcTransport, payer: string, blockTag: string): Promise<string> {
  const code = await transport('eth_getCode', [payer, blockTag]);
  if (typeof code !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(code)) {
    throw new Error(`eth_getCode for the payer ${payer} did not return hex bytes.`);
  }
  return code;
}

/**
 * Verifies a PAYMENT-SIGNATURE payload against the merchant's OWN
 * PaymentRequired (what it sent): the payload must name one of the
 * merchant's own entries unchanged; the authorization must pay exactly the
 * merchant's amount to the merchant's payTo; the window must be open now
 * (the token requires now > validAfter and now < validBefore, sol lines
 * 319-323) and must not outlast maxTimeoutSeconds from now (OPEN, the
 * reading of buildX402Authorization); the signature must not be ERC-6492
 * wrapped; then, by the payer's code: a payer without code must give a
 * 65-byte signature that recovers to it over the token's own digest
 * (requireRegularAccountSignature), and a payer with code must accept the
 * signature over that digest through ERC-1271; the payer must hold the
 * amount; and the nonce must be unused (authorizationState). The result
 * says which kind of payer was verified (payerKind). The specification's
 * "Simulate token.transferWithAuthorization(...)" (evm line 82) is NOT done
 * here: the caller simulates the returned settlement call before submitting
 * it. Transport failures, and an eth_getCode answer that is not hex bytes,
 * propagate as errors.
 */
export async function verifyX402Payment(
  own: X402PaymentRequired,
  headerText: string,
  chainId: bigint,
  context: MerchantVerifyContext,
): Promise<AgentPaymentVerification> {
  const blockTag = context.blockTag ?? 'latest';
  try {
    const payload = parseX402PaymentPayload(decodeX402Header(headerText, X402_PAYMENT_SIGNATURE_HEADER));
    const ownEntry = own.accepts.find((entry) => sameRequirements(entry, payload.accepted));
    if (!ownEntry) refuse('The payment names payment requirements that are not this merchant\'s own.');
    const read = readX402ExactRequirements(ownEntry, chainId);
    if (typeof read === 'string') refuse(`This merchant's own payment option cannot be verified here: ${read}.`);
    const req = read;
    const auth = payload.payload.authorization;
    const from = address(auth.from, 'authorization.from');
    if (context.expectedPayer !== undefined && !sameAddress(from, context.expectedPayer)) {
      refuse('The payer is not the account this order expects.');
    }
    if (!sameAddress(address(auth.to, 'authorization.to'), req.payTo)) refuse('The authorization pays another recipient.');
    if (decimalUint(auth.value, 'authorization.value') !== req.amount) refuse('The authorization is for another amount.');
    const validAfter = decimalUint(auth.validAfter, 'authorization.validAfter');
    const validBefore = decimalUint(auth.validBefore, 'authorization.validBefore');
    hexBytes(auth.nonce, 32, 'authorization.nonce');
    const now = BigInt(context.now);
    if (!(now > validAfter)) refuse('The authorization is not valid yet.');
    if (!(now < validBefore)) refuse('The authorization has expired.');
    if (validBefore > now + BigInt(req.maxTimeoutSeconds)) refuse('The authorization stays valid longer than this merchant allows.');
    if (!/^0x([0-9a-fA-F]{2})+$/.test(payload.payload.signature)) refuse('payload.signature is not 0x-hex.');
    const signature = toBytes(payload.payload.signature);
    if (isErc6492Signature(signature)) {
      refuse(
        'The signature is wrapped as ERC-6492 (an account not yet deployed). The token does not unwrap it ' +
          '(seen in simulation on Sepolia USDC in phase 30), so the account must be deployed first.',
      );
    }
    const digest = x402TransferAuthorizationDigest(req, auth);
    let payerKind: AgentPayerKind;
    if ((await readPayerCode(context.transport, from, blockTag)) === '0x') {
      requireRegularAccountSignature(from, digest, signature);
      payerKind = 'regular-account';
    } else {
      const check = await verifyContractSignature(context.transport, from, digest, signature, { blockTag });
      if (!check.valid) {
        if (check.reason === 'no-code') {
          refuse('The node reported contract code at the payer and then none, so the signature was not checked.');
        }
        refuse(`The payer's account does not accept the signature (${check.reason}: ${check.detail}).`);
      }
      payerKind = 'smart-account';
    }
    const balance = decodeUint256(
      (await context.transport('eth_call', [{ to: req.token, data: toHex(encodeErc20BalanceOf(from)) }, blockTag])) as string,
    );
    if (balance < req.amount) refuse('The payer does not hold the amount.');
    const stateCall = x402AuthorizationStateCall(req.token, from, auth.nonce);
    let used: boolean;
    try {
      used = decodeAuthorizationState(await readCall(context.transport, stateCall, blockTag));
    } catch (error) {
      if (isExecutionRevertError(error)) refuse('The token does not answer authorizationState.');
      throw error;
    }
    if (used) refuse('This authorization nonce has already been used or cancelled.');
    const terms: PurchaseTerms = {
      protocol: X402_EXACT_PROTOCOL_ID,
      chain: eip155Chain(chainId),
      asset: erc20AssetId(chainId, req.token),
      amount: req.amount,
      payee: req.payTo,
      payer: from,
      validAfter: Number(validAfter),
      expiresAt: Number(validBefore),
      reference: null,
    };
    return {
      valid: true,
      what: 'authorization',
      payer: from,
      payerKind,
      terms,
      detail:
        payerKind === 'regular-account'
          ? 'The authorization pays exactly this merchant\'s amount to its payTo, and its signature recovers to the payer, a regular account.'
          : 'The authorization pays exactly this merchant\'s amount to its payTo, and the payer\'s account accepts it.',
      settlement: {
        call: x402SettlementCall(req.token, auth, signature),
        checks: [stateCall],
        description: 'Submit transferWithAuthorization with the signature as bytes; check authorizationState again just before.',
      },
    };
  } catch (error) {
    if (error instanceof AgentPaymentRefusal) return { valid: false, reason: error.message };
    throw error;
  }
}

/** Writes a SettlementResponse for the PAYMENT-RESPONSE header (http lines 111-162). */
export function encodeX402SettlementResponse(response: X402SettlementResponse): string {
  return encodeX402Header(parseX402SettlementResponse(response));
}

// ---------------------------------------------------------------------------
// Merchant side, around the submission: the settlement call read back, and
// the receipt of the transaction that carried it
// ---------------------------------------------------------------------------

/** What a settlement call carries: the authorization and the signature, as x402SettlementCall wrote them. */
export interface X402SettlementCallContents {
  authorization: X402Eip3009Authorization;
  signature: Uint8Array;
}

const ABI_WORD = 32;

/**
 * Reads the data of a settlement call (x402SettlementCall) back, strictly:
 * the selector of the bytes-signature transferWithAuthorization, six static
 * words (two addresses, three numbers, the nonce), the offset of the one
 * dynamic argument, and the signature as `bytes`. The values read are then
 * encoded again with this module's own encoder, and the result must equal
 * the data byte for byte, so data in any other layout (another offset,
 * dirty padding, bytes after the signature) is refused rather than read
 * generously. A submitter uses this to check what it is about to sign; a
 * merchant uses it to check a receipt against the call it submitted.
 * Throws AgentPaymentRefusal with a sentence.
 */
export function decodeX402SettlementCall(data: Uint8Array): X402SettlementCallContents {
  if (!(data instanceof Uint8Array)) refuse('The settlement call data must be bytes.');
  if (data.length < 4 || toHex(data.slice(0, 4)) !== ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR) {
    refuse(`The call is not ${ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SIGNATURE}.`);
  }
  if (data.length < 4 + 8 * ABI_WORD) refuse('The settlement call data is too short for its seven arguments.');
  const word = (i: number) => data.slice(4 + i * ABI_WORD, 4 + (i + 1) * ABI_WORD);
  const uint = (i: number) => BigInt(toHex(word(i)));
  const addressAt = (i: number, what: string) => {
    const w = word(i);
    if (w.slice(0, 12).some((b) => b !== 0)) refuse(`The settlement call's ${what} is not an address.`);
    return checksumAddress(toHex(w.slice(12)), what);
  };
  const from = addressAt(0, 'from');
  const to = addressAt(1, 'to');
  if (uint(6) !== BigInt(7 * ABI_WORD)) refuse('The settlement call does not place its signature where this module writes it.');
  const length = uint(7);
  if (length > BigInt(data.length)) refuse('The settlement call states a signature longer than its data.');
  const start = 4 + 8 * ABI_WORD;
  const signature = data.slice(start, start + Number(length));
  if (signature.length !== Number(length)) refuse('The settlement call ends inside its signature.');
  const authorization: X402Eip3009Authorization = {
    from,
    to,
    value: uint(2).toString(10),
    validAfter: uint(3).toString(10),
    validBefore: uint(4).toString(10),
    nonce: toHex(word(5)),
  };
  const again = settlementCallData(authorization, signature);
  if (again.length !== data.length || again.some((b, i) => b !== data[i])) {
    refuse('The settlement call data is not in the exact layout this module writes.');
  }
  return { authorization, signature };
}

/**
 * A transaction receipt as the merchant read it from a node it chose, with
 * the sender and the called contract (both are members of every receipt a
 * node returns for eth_getTransactionReceipt).
 */
export interface X402SettlementReceipt {
  transactionHash: string;
  status: 'success' | 'reverted';
  /** The account that sent the transaction. */
  from: string;
  /** The contract the transaction called; null for a contract creation. */
  to: string | null;
  logs: readonly AgentPaymentLog[];
}

/** What the merchant expects of its own settlement, from its own records. */
export interface X402SettlementExpectation {
  /** The settlement call the merchant submitted (verify's settlement.call). */
  call: Call;
  /** The account the merchant submitted it from. */
  sender: string;
  /** The order's payer, payee and amount. */
  payer: string;
  payee: string;
  amount: bigint;
}

export type X402SettlementReceiptCheck =
  | { valid: true; authorization: X402Eip3009Authorization; detail: string }
  | { valid: false; reason: string };

/**
 * Decides from the chain alone whether a settlement transaction settled the
 * order, never from what the submitter or the agent says. All of these must
 * hold:
 *  - the call submitted is a settlement of exactly the order (value 0; its
 *    authorization names the order's payer, payee and amount);
 *  - the receipt says the transaction succeeded, was sent by the merchant's
 *    submitter, and called the token;
 *  - the receipt holds the token's ERC-20 Transfer of exactly the amount
 *    from the payer to the payee;
 *  - the token now reports the authorization's nonce as used
 *    (authorizationState, "True if the nonce is used", sol lines 56-70).
 *
 * What it does not read: the event the token emits when it marks an
 * authorization as used. Its name and parameters were not available in this
 * repository when this was written (the citations above cover the
 * functions, not the events), so the nonce is read from the token's state
 * instead, which the citations do cover. Transport failures propagate.
 */
export async function verifyX402SettlementReceipt(
  expected: X402SettlementExpectation,
  receipt: X402SettlementReceipt,
  context: { transport: JsonRpcTransport; blockTag?: string },
): Promise<X402SettlementReceiptCheck> {
  try {
    const hash = hexBytes(receipt.transactionHash, 32, 'The transaction hash');
    const token = address(expected.call.to, 'The settlement call target');
    if (expected.call.value !== 0n) refuse('The settlement call carries a value; a settlement sends none.');
    const { authorization } = decodeX402SettlementCall(expected.call.data);
    if (!sameAddress(authorization.from, expected.payer)) refuse('The settlement call moves the tokens of another account than the order\'s payer.');
    if (!sameAddress(authorization.to, expected.payee)) refuse('The settlement call pays another recipient than the order\'s payee.');
    if (BigInt(authorization.value) !== expected.amount) refuse('The settlement call is for another amount than the order\'s.');
    if (receipt.status !== 'success') refuse(`The settlement transaction ${hash} reverted, so it moved nothing.`);
    if (receipt.to === null || !sameAddress(String(receipt.to), token)) refuse(`The settlement transaction ${hash} did not call the token.`);
    if (typeof receipt.from !== 'string' || !sameAddress(receipt.from, expected.sender)) {
      refuse(`The settlement transaction ${hash} was not sent by the merchant's submitter.`);
    }
    const topics = [TRANSFER_TOPIC, addressTopic(authorization.from), addressTopic(authorization.to)].map((t) => t.toLowerCase());
    const amountWord = toHex(toWord(expected.amount));
    const transferred = receipt.logs.some(
      (log) =>
        typeof log.address === 'string' &&
        sameAddress(log.address, token) &&
        Array.isArray(log.topics) &&
        log.topics.length === 3 &&
        log.topics.every((t, i) => typeof t === 'string' && t.toLowerCase() === topics[i]) &&
        typeof log.data === 'string' &&
        log.data.toLowerCase() === amountWord,
    );
    if (!transferred) {
      refuse(`The settlement transaction ${hash} holds no Transfer of exactly the amount, of the token, from the payer to the payee.`);
    }
    let used: boolean;
    try {
      used = decodeAuthorizationState(
        await readCall(context.transport, x402AuthorizationStateCall(token, authorization.from, authorization.nonce), context.blockTag ?? 'latest'),
      );
    } catch (error) {
      if (isExecutionRevertError(error)) refuse('The token does not answer authorizationState.');
      throw error;
    }
    if (!used) refuse(`The token does not report the authorization as used, so transaction ${hash} did not settle it.`);
    return {
      valid: true,
      authorization,
      detail: `Transaction ${hash} succeeded, moved exactly the amount from the payer to the payee, and the token reports the authorization as used.`,
    };
  } catch (error) {
    if (error instanceof AgentPaymentRefusal) return { valid: false, reason: error.message };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// The module
// ---------------------------------------------------------------------------

function paymentRequiredFromAnswer(answer: MerchantAnswer): X402PaymentRequired {
  if (answer.status !== X402_PAYMENT_REQUIRED_STATUS) refuse(`The merchant answered HTTP ${answer.status}, not 402.`);
  const header = headerValue(answer.headers, X402_PAYMENT_REQUIRED_HEADER);
  if (header === null) refuse('The 402 answer has no PAYMENT-REQUIRED header.');
  return parseX402PaymentRequired(decodeX402Header(header, X402_PAYMENT_REQUIRED_HEADER));
}

/** Options of the module. Only one network is served; others are refused. */
export interface X402ExactProtocolOptions {
  chainId?: bigint;
}

export function createX402ExactProtocol(options: X402ExactProtocolOptions = {}): AgentPaymentProtocol {
  const chainId = options.chainId ?? X402_DEFAULT_CHAIN_ID;

  return {
    id: X402_EXACT_PROTOCOL_ID,
    label: X402_EXACT_PROTOCOL_LABEL,

    /**
     * Recognises the exact ERC-3009 TransferWithAuthorization schema on this
     * module's chain, signed by its own `from`. Any such request is read,
     * whoever sent it: the wallet cannot tell an x402 payment from another
     * use of ERC-3009. The message names no item and no merchant, so the
     * terms carry none, and no order reference.
     */
    readSigningRequest(request: AgentTypedData, context: SigningRequestContext): PurchaseTerms | null {
      if (
        !typedDataHasShape(
          request,
          ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE,
          ERC3009_TRANSFER_WITH_AUTHORIZATION_FIELDS,
          TOKEN_DOMAIN_FIELDS,
        )
      ) {
        return null;
      }
      const { domain, message } = request;
      if (domainChainId(domain) !== chainId) return null;
      if (typeof domain.name !== 'string' || typeof domain.version !== 'string') return null;
      const token = readAddress(domain.verifyingContract);
      const from = readAddress(message.from);
      const to = readAddress(message.to);
      const signer = readAddress(context.signer);
      const value = readUint(message.value);
      const validAfter = readSafeUint(message.validAfter);
      const validBefore = readSafeUint(message.validBefore);
      const nonceOk = typeof message.nonce === 'string' && /^0x[0-9a-fA-F]{64}$/.test(message.nonce);
      if (!token || !from || !to || !signer || value === null || value === 0n) return null;
      if (validAfter === null || validBefore === null || !nonceOk || !sameAddress(from, signer)) return null;
      return {
        protocol: X402_EXACT_PROTOCOL_ID,
        chain: eip155Chain(chainId),
        asset: erc20AssetId(chainId, token),
        amount: value,
        payee: to,
        payer: from,
        validAfter,
        expiresAt: validBefore,
        reference: null,
      };
    },

    /**
     * Always false: in this protocol the user makes no payment call. The
     * user signs an authorization and the merchant submits the transfer, so
     * there is no batch of the user's to compare.
     */
    matchesPayment(): boolean {
      return false;
    },

    /** One request: the authorization to sign, for a 402 answer. Needs `nonce` and `window` in the context. */
    buildWalletRequests(answer: MerchantAnswer, context: WalletRequestContext): AgentWalletRequest[] {
      const req = selectX402ExactRequirements(paymentRequiredFromAnswer(answer), chainId);
      const authorization = buildX402Authorization(req, context.payer, context);
      const typedData = x402TransferAuthorizationTypedData(req, authorization);
      const json = JSON.stringify({
        types: typedData.types,
        primaryType: typedData.primaryType,
        domain: { ...typedData.domain, chainId: Number(chainId) },
        message: typedData.message,
      });
      return [{ purpose: 'pay', method: 'eth_signTypedData_v4', typedData, params: [authorization.from, json] }];
    },

    /** The PAYMENT-SIGNATURE header: the PaymentPayload, base64 (http lines 55-60). */
    handBack(answer: MerchantAnswer, request: AgentWalletRequest, walletResult: string, context: WalletRequestContext): AgentHandBack {
      if (request.method !== 'eth_signTypedData_v4') refuse('This request is not one this module built.');
      if (typeof walletResult !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(walletResult)) {
        refuse('The wallet answered with something that is not a 0x-hex signature.');
      }
      const paymentRequired = paymentRequiredFromAnswer(answer);
      const req = selectX402ExactRequirements(paymentRequired, chainId);
      const authorization = parseAuthorization(request.typedData.message);
      if (!sameAddress(authorization.from, address(context.payer, 'payer'))) refuse('The request was built for another payer.');
      const payload: X402PaymentPayload = {
        x402Version: X402_VERSION,
        resource: paymentRequired.resource,
        accepted: req.wire,
        payload: { signature: walletResult.toLowerCase(), authorization },
      };
      return { headers: { [X402_PAYMENT_SIGNATURE_HEADER]: encodeX402Header(payload) } };
    },

    async verify(offer: MerchantAnswer, evidence: AgentPaymentEvidence, context: MerchantVerifyContext): Promise<AgentPaymentVerification> {
      if (evidence.kind !== 'headers') return { valid: false, reason: 'An x402 payment arrives as a PAYMENT-SIGNATURE header, not a receipt.' };
      let own: X402PaymentRequired;
      let header: string | null;
      try {
        own = paymentRequiredFromAnswer(offer);
        header = headerValue(evidence.headers, X402_PAYMENT_SIGNATURE_HEADER);
      } catch (error) {
        if (error instanceof AgentPaymentRefusal) return { valid: false, reason: error.message };
        throw error;
      }
      if (header === null) return { valid: false, reason: 'The request carries no PAYMENT-SIGNATURE header.' };
      return verifyX402Payment(own, header, chainId, context);
    },
  };
}
