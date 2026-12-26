/**
 * Read-only probe of the preVerificationGas that a "Pay the network fee in
 * USDC" operation needs (phase 33, after pass p33-1b). Ethereum Sepolia only.
 *
 * THIS SCRIPT IS READ-ONLY. It signs nothing with any key, it submits no
 * UserOperation and no transaction, and it needs no recovery phrase. It reads
 * the public Sepolia node and asks the wallet's bundler address (ZeroDev's
 * project RPC) for gas prices, ERC-7677 stub data and gas estimates only.
 *
 * WHY IT EXISTS. On 2026-12-26 the app sent a USDC-fee operation from Account
 * 1's smart account 0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA:
 * [approve(Pimlico's ERC-20 paymaster, amount) on the test USDC, then 0.00001
 * test ETH to the contact Burn]. The bundler refused it with
 * "preVerificationGas is not enough, required: 96090, got: 83268". 83268 is
 * 105 percent (TOKEN_GAS_PADDING_PCT.preVerification) of an estimate of
 * 79,303. In Pimlico's bundler (Alto, commit
 * 214b76b7ff1f4c4f10a56dd0e2b2897a4db25fb6), the figure eth_sendUserOperation
 * requires depends on the operation's own callGasLimit and
 * paymasterPostOpGasLimit whenever a calldata floor (EIP-7623 or EIP-7976)
 * applies, while eth_estimateUserOperationGas computes it with the limits it
 * estimated. The app sends its own padded callGasLimit and keeps the stub's
 * paymasterPostOpGasLimit. Two explanations are open:
 *   A. the estimate and the submission are answered by different bundlers
 *      behind the one address, with different formulas;
 *   B. the same bundler answers both, and the requirement moved because the
 *      limits the app sends differ from the limits the estimate assumed.
 * This script measures what is needed to tell them apart. It does not claim a
 * cause: its last section states only what the numbers show.
 *
 * WHAT IT DOES, FOR EACH ROUTE (by default the bundler address as the app uses
 * it, then the same address with ?provider=PIMLICO):
 *   1. reads on the public node the account's code, its EntryPoint nonce (key
 *      0), its USDC balance and allowance to the paymaster, and the latest
 *      block's base fee;
 *   2. asks the route for its fee floor exactly as the app does
 *      (app/src/wallet/aa.ts bundlerFeeFloor: rundler_maxPriorityFeePerGas,
 *      then pimlico_getUserOperationGasPrice) and prints the raw
 *      pimlico_getUserOperationGasPrice answer too;
 *   3. runs the app's own USDC-fee quote (app/src/wallet/token-gas.ts
 *      prepareAaTokenGasSend, which runs the module-private erc7677Facts and
 *      erc7677Price: pm_getPaymasterStubData with the context { token }, then
 *      eth_estimateUserOperationGas on the operation with the placeholder
 *      approval), then the estimate the send itself makes
 *      (app/src/wallet/aa.ts erc7677TokenGasClient and the engine's
 *      SmartAccountClient.estimateBeforeSigning: the same stub and estimate
 *      requests sendCalls makes, on the operation with the exact approval),
 *      and prints the stub's limits and every field of both estimates;
 *   4. computes the limits the app would sign (the engine's
 *      SmartAccountClient.gasLimitsForEstimate with the app's
 *      TOKEN_GAS_PADDING_PCT, the stub's paymasterPostOpGasLimit kept) and,
 *      separately, the limits the estimate returned;
 *   5. ONLY WITH PVG_PROBE_FINAL_DATA=1: asks pm_getPaymasterData for the
 *      operation as the app would send it, with the account's stub signature
 *      in place of the owner's, through the engine's
 *      createErc7677TokenPaymasterTransport (the transport the app uses), so
 *      that the paymaster data has its real length. OFF BY DEFAULT, because
 *      what the hosted service does when it answers this method (whether it
 *      records, counts or bills the request) cannot be established from this
 *      repository; see "pm_getPaymasterData" below. Without it the stub's
 *      paymaster data stands in and the script says so;
 *   6. computes locally, with a port of Alto's preVerificationGas formula,
 *      what Alto would require for the operation with the estimate's limits
 *      and with the app's limits, under three configurations (no calldata
 *      floor, the EIP-7623 floor, the EIP-7976 floor), at validation and at
 *      estimation, and prints a table.
 * Then, across routes, it prints the comparison with the real refusal's
 * figures.
 *
 * WHAT IS REUSED AND WHAT IS RESTATED.
 *   Reused from the app (imported under Node's type stripping, as the app's
 *   check scripts and scripts/testnet/fund.mjs do): createAaClient,
 *   addressOnlyOwner, bundlerFeeFloor, erc7677TokenGasClient and
 *   TOKEN_GAS_PADDING_PCT (app/src/wallet/aa.ts); prepareAaTokenGasSend
 *   (app/src/wallet/token-gas.ts). erc7677Facts and erc7677Price are not
 *   exported; they run inside prepareAaTokenGasSend unchanged.
 *   Reused from the engine (packages/chains-evm/dist): httpTransport (every
 *   request goes through it; this script only passes it a fetch function that
 *   checks the allow-list and keeps the raw answer), NodeClient, readKernelOwner,
 *   createErc7677TokenPaymasterTransport, parsePimlicoErc20PaymasterData,
 *   toRpcUserOperation, encodeSequence, packInitCode, packPaymasterAndData,
 *   packUint128Pair, encodeFunctionCall, the pinned addresses.
 *   Restated here (no importable source exists): the port of Alto's
 *   preVerificationGas formula (section "Port of Alto"), and the fill of an
 *   operation with dummy bytes before it is encoded. Alto packs the operation
 *   with viem's toPackedUserOperation, which is not installed anywhere in
 *   this project; the port packs it with the engine's packInitCode and
 *   packPaymasterAndData instead, which produce the EntryPoint v0.7
 *   PackedUserOperation layout. That viem's function gives the same bytes is
 *   NOT verified against viem's source.
 *
 * NOT REPRODUCED. The fee a stated refusal made the app remember
 * (app/src/wallet/stated-fee-minimum.ts) lives in the app's memory only, so
 * each route's quote here is priced over that route's advertised floor alone.
 * The fees do not enter Alto's preVerificationGas: encodeUserOp fills the fee
 * fields with dummy bytes, and the estimate simulates with a fee of 1
 * (eth_estimateUserOperationGas.ts getGasEstimates).
 *
 * pm_getPaymasterData. Established from this repository: the app calls it
 * exactly once per approved send (app/src/wallet/aa.ts sendAa calls
 * SmartAccountClient.sendCalls once; packages/chains-evm/src/smart-account.ts
 * buildUnsignedOperation calls paymasterClient.getPaymasterData once, after
 * the estimate and the padding), and neither the quote nor the check before
 * the device prompt calls it (erc7677Price and estimateBeforeSigning stop at
 * the estimate). Its answer is a signature by Pimlico's signer over the
 * operation's fields (packages/chains-evm/src/erc7677-token-paymaster.ts
 * pimlicoErc20PaymasterHash); on chain it can take effect only inside an
 * operation that the account's owner has signed, which this script never
 * makes. NOT established: whether the hosted service records, counts or bills
 * the request. Hence the switch.
 *
 * Environment (the variables this script reads; nothing else is loaded):
 *   ZERODEV_PROJECT_ID     required; the route is
 *                          https://rpc.zerodev.app/api/v3/{id}/chain/11155111,
 *                          as in scripts/testnet/paymaster-probe.mjs. Never
 *                          printed; masked as <project> wherever it appears.
 *   PVG_PROBE_ROUTES       optional; comma-separated list of routes, each
 *                          "default" (the address as the app uses it) or a
 *                          ?provider= value named in paymaster-probe.mjs's
 *                          header (ULTRA_RELAY, ALCHEMY, GELATO, PIMLICO).
 *                          Default: default,PIMLICO.
 *   PVG_PROBE_FINAL_DATA   optional; "1" enables step 5 (pm_getPaymasterData).
 *                          Default off.
 *   PVG_PROBE_ACCOUNT      optional; the smart account; default
 *                          0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA.
 *   PVG_PROBE_ACCOUNT_INDEX optional; the account's wallet index (CREATE2
 *                          salt); default 0 (Account 1). The app's Kernel spec
 *                          must give PVG_PROBE_ACCOUNT for the owner, or the
 *                          route stops.
 *   PVG_PROBE_OWNER        optional; the owner's address. Default: read from
 *                          the account on the node (readKernelOwner). Never
 *                          derived from a recovery phrase.
 *   PVG_PROBE_TO           optional; recipient; default
 *                          0x000000000000000000000000000000000000dEaD (Burn).
 *   PVG_PROBE_AMOUNT_WEI   optional; default 10000000000000 (0.00001 ETH).
 *   PVG_ALTO_V7_CALL_MULT, PVG_ALTO_V7_POSTOP_MULT, PVG_ALTO_V7_PVG_MULT
 *                          optional; the port's multipliers in percent;
 *                          defaults 100, 120 and 110, Alto's defaults
 *                          (src/cli/config/options.ts).
 *   NODE_URL               optional; default the public Sepolia node
 *                          (scripts/testnet/config.mjs). Not printed.
 *   PVG_PROBE_BUNDLER_BASE_URL
 *                          FOR TESTS AGAINST A STAND-IN ONLY: replaces the
 *                          route's base address. Refused unless its host is
 *                          127.0.0.1, ::1 or localhost. Never printed.
 *
 * Every JSON-RPC method this script can send is on a fixed allow-list checked
 * in one place (checkMethod). eth_sendUserOperation, eth_sendRawTransaction
 * and every pm_ or zd_ method that sponsors or consumes are not on it.
 * Every printed line is masked: the project id, the override address, uuid-
 * shaped strings, and hex runs of 32 characters or more other than 40-
 * character addresses (abbreviated).
 *
 * Run from the repository root after `npm run build`, under rule 3 of
 * docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md:
 *   ( set -a; . .dev-wallet/env; set +a; node scripts/testnet/token-gas-pvg-probe.mjs )
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ENTRYPOINT_V07,
  KERNEL_V3_3,
  NodeClient,
  PIMLICO_ERC20_PAYMASTER_V07,
  createErc7677TokenPaymasterTransport,
  decodeUint256,
  encodeFunctionCall,
  encodeSequence,
  httpTransport,
  packInitCode,
  packPaymasterAndData,
  packUint128Pair,
  parsePimlicoErc20PaymasterData,
  readKernelOwner,
  toBytes,
  toHex,
  toRpcUserOperation,
} from '../../packages/chains-evm/dist/index.js';
import {
  TOKEN_GAS_PADDING_PCT,
  addressOnlyOwner,
  bundlerFeeFloor,
  createAaClient,
  erc7677TokenGasClient,
} from '../../app/src/wallet/aa.ts';
import { prepareAaTokenGasSend } from '../../app/src/wallet/token-gas.ts';
import { SEPOLIA_RPC } from './config.mjs';

const CHAIN_ID = 11155111n;
const CHAIN_HEX = '0x' + CHAIN_ID.toString(16);
const PROVIDERS = ['ULTRA_RELAY', 'ALCHEMY', 'GELATO', 'PIMLICO'];
const SEPOLIA_USDC = PIMLICO_ERC20_PAYMASTER_V07.tokens[String(CHAIN_ID)];
const PAYMASTER = PIMLICO_ERC20_PAYMASTER_V07.address;

/** The refusal of 2026-12-26 (docs/phases/phase-33.md, the pass after p33-13b). */
export const REAL_REFUSAL = { required: 96090n, got: 83268n, estimate: 79303n };

// ---------------------------------------------------------------------------
// The allow-list: the one place every request is checked
// ---------------------------------------------------------------------------

/** Methods the bundler route may be asked. pm_getPaymasterData only with PVG_PROBE_FINAL_DATA=1. */
export const BUNDLER_METHODS = Object.freeze([
  'rundler_maxPriorityFeePerGas',
  'pimlico_getUserOperationGasPrice',
  'pm_getPaymasterStubData',
  'eth_estimateUserOperationGas',
  'pm_getPaymasterData',
]);

/** Methods the node may be asked (reads only). */
export const NODE_METHODS = Object.freeze([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_maxPriorityFeePerGas',
  'eth_getCode',
  'eth_getBalance',
  'eth_call',
]);

/** Never sent, whatever the lists above say; checked at start. */
export const FORBIDDEN_METHODS = Object.freeze([
  'eth_sendUserOperation',
  'eth_sendRawTransaction',
  'eth_sendTransaction',
  'eth_sign',
  'personal_sign',
  'eth_signTransaction',
  'eth_signTypedData_v4',
  'zd_sponsorUserOperation',
  'pm_sponsorUserOperation',
  'pimlico_sendUserOperationNow',
]);

export class MethodRefused extends Error {}

/**
 * The single check of every JSON-RPC method this script can send. `target` is
 * 'bundler' or 'node'. Throws MethodRefused before any request is made.
 */
export function checkMethod(target, method, options = { finalData: false }) {
  if (typeof method !== 'string') throw new MethodRefused('Refused: a request without a method name');
  if (FORBIDDEN_METHODS.includes(method)) throw new MethodRefused(`Refused: ${method} is never sent by this probe`);
  const list = target === 'bundler' ? BUNDLER_METHODS : target === 'node' ? NODE_METHODS : null;
  if (list === null) throw new MethodRefused(`Refused: unknown target ${String(target)}`);
  if (!list.includes(method)) throw new MethodRefused(`Refused: ${method} is not on this probe's ${target} allow-list`);
  if (method === 'pm_getPaymasterData' && options.finalData !== true) {
    throw new MethodRefused('Refused: pm_getPaymasterData is sent only with PVG_PROBE_FINAL_DATA=1');
  }
}

/** Start-up self-check: no forbidden, sponsoring or consuming method is listed. */
export function assertAllowListSound() {
  for (const m of [...BUNDLER_METHODS, ...NODE_METHODS]) {
    if (FORBIDDEN_METHODS.includes(m)) throw new Error(`Allow-list holds the forbidden method ${m}`);
    if (/^zd_/.test(m)) throw new Error(`Allow-list holds the ZeroDev method ${m}`);
    if (/^pm_/.test(m) && m !== 'pm_getPaymasterStubData' && m !== 'pm_getPaymasterData') {
      throw new Error(`Allow-list holds the paymaster method ${m}`);
    }
    if (/send|sponsor|sign/i.test(m)) throw new Error(`Allow-list holds ${m}`);
  }
}

/**
 * A fetch function for the engine's httpTransport: checks the method of the
 * JSON-RPC request against the allow-list before anything leaves the process,
 * keeps the raw answer (HTTP status and body text) in `records`, and bounds
 * each request to `timeoutMs`. Batch requests are refused.
 */
export function guardedFetch(target, records, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const realFetch = options.fetchImpl ?? fetch;
  return async (url, init) => {
    let request;
    try {
      request = JSON.parse(String(init?.body ?? ''));
    } catch {
      throw new MethodRefused('Refused: the request body is not JSON');
    }
    if (Array.isArray(request)) throw new MethodRefused('Refused: batch requests are not sent');
    checkMethod(target, request.method, options);
    const record = { target, method: request.method, params: request.params, status: null, body: null, error: null };
    records.push(record);
    let response;
    try {
      response = await realFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      record.error = e?.cause?.code ? `${e.message} (${e.cause.code})` : String(e?.message ?? e);
      throw new Error(`No answer to ${request.method}: ${record.error}`);
    }
    const text = await response.text();
    record.status = response.status;
    try {
      record.body = JSON.parse(text);
    } catch {
      record.body = { nonJsonBody: text.slice(0, 400) };
    }
    // Only the body and the status are handed on: the engine's transport reads
    // nothing else, and the original headers may describe an encoding the
    // decoded text no longer has.
    return new Response(text, { status: response.status, headers: { 'content-type': 'application/json' } });
  };
}

// ---------------------------------------------------------------------------
// Masking
// ---------------------------------------------------------------------------

/** Returns a masking function for every secret string given (empty ones ignored). */
export function makeMask(secrets) {
  const list = secrets.filter((s) => typeof s === 'string' && s.length > 0).sort((a, b) => b.length - a.length);
  return (value) => {
    let text = String(value);
    for (const s of list) text = text.split(s).join('<project>');
    text = text.replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, '<uuid>');
    text = text.replace(/[0-9a-fA-F]{32,}/g, (run) => (run.length === 40 ? run : `${run.slice(0, 8)}…${run.slice(-8)}(${run.length} hex)`));
    return text;
  };
}

// ---------------------------------------------------------------------------
// Port of Alto's preVerificationGas (base component)
// ---------------------------------------------------------------------------
//
// Source: pimlicolabs/alto at 214b76b7ff1f4c4f10a56dd0e2b2897a4db25fb6, read
// only. Every rule below names the file and function it is taken from. Only
// what applies to an EntryPoint v0.7 operation without an EIP-7702
// authorization on an L1 chain is ported:
//  - src/rpc/methods/eth_sendUserOperation.ts getPvg: base component +
//    getDynamicPvgComponent + getL2PvgComponent. The L2 component is for
//    op-stack, arbitrum, mantle, etherlink and citrea chain types only
//    (src/rpc/estimation/preVerificationGas/l2/index.ts); taken as 0 here.
//    The dynamic component (src/rpc/estimation/preVerificationGas/base.ts
//    getDynamicPvgComponent) is 0 for an operation without eip7702Auth that
//    carries a paymaster (getEip7702Overhead returns 0 without eip7702Auth;
//    getEip8037Overhead returns 0 when supportsEip8037 is off or the
//    operation has a paymaster). It is a parameter of altoBasePvg.
//  - validatePvg (same file): required = getPvg(validate: true), compared
//    with the operation's own preVerificationGas, no multiplier.
//  - eth_estimateUserOperationGas.ts: the estimate = base component computed
//    on the operation with the limits the simulation estimated
//    (gasEstimateResult.estimates, BEFORE validateHandleOp), plus L2, times
//    v7PreVerificationGasLimitMultiplier. The limits the method RETURNS come
//    from validateHandleOp (src/rpc/validation/UnsafeValidator.ts), which
//    returns the limits it was given unchanged unless its second simulation
//    fails, when it doubles callGasLimit (and a verification limit); only in
//    that case do the returned limits differ from those the figure was
//    computed with.
//  - chargesFullGasLimit chains (getFullGasLimitPvg) are not ported.

/** Alto's defaults (src/cli/config/options.ts; base.ts defaultOverHeads). */
export const ALTO_DEFAULTS = Object.freeze({
  supportsEip7623: false,
  supportsEip7976: false,
  transactionGasStipend: 21000n,
  calldataZeroByteGas: 4n,
  eip7623FloorPerTokenGas: 10n,
  eip7623TokensPerNonzeroByte: 4n,
  eip7976FloorPerTokenGas: 16n,
  v7CallGasLimitMultiplier: 100n,
  v7PaymasterPostOpGasLimitMultiplier: 120n,
  v7PreVerificationGasLimitMultiplier: 110n,
});

/** base.ts defaultOverHeads: the values getGasOverheads does not take from the configuration. */
const ALTO_FIXED = Object.freeze({
  fixedGasOverhead: 9830n,
  perUserOp: 7260n,
  expectedBundleSize: 1n,
  executeUserOpGasOverhead: 1610n,
  executeUserOpPerWordGasOverhead: 8200n,
  perUserOpWordGasOverhead: 9200n,
});

const MAX_UINT128 = (1n << 128n) - 1n;
const EXECUTE_USER_OP_SELECTOR = [0x8d, 0xd7, 0x71, 0x2f];

/**
 * encodeUserOp.ts fillUserOpWithDummyData (v0.7 branch), then encodeUserOp:
 * ABI encoding of one tuple (sender, nonce, initCode, callData,
 * accountGasLimits, preVerificationGas, gasFees, paymasterAndData, signature)
 * of the operation whose gas fields are uint128 max (preVerificationGas
 * uint256 max), whose paymaster limits are uint128 max when it has a
 * paymaster, and whose paymasterData and signature are 0xff bytes of their
 * own lengths. sender, nonce, initCode and callData keep their real bytes.
 */
export function encodeAltoUserOp(op) {
  if (op.eip7702Auth) throw new Error('The port does not cover operations with an EIP-7702 authorization');
  const ff = (n) => new Uint8Array(n).fill(0xff);
  const hasPaymaster = Boolean(op.paymaster);
  const filled = {
    ...op,
    callGasLimit: MAX_UINT128,
    verificationGasLimit: MAX_UINT128,
    maxFeePerGas: MAX_UINT128,
    maxPriorityFeePerGas: MAX_UINT128,
    ...(hasPaymaster
      ? {
          paymasterVerificationGasLimit: MAX_UINT128,
          paymasterPostOpGasLimit: MAX_UINT128,
          paymasterData: ff(op.paymasterData?.length ?? 0),
        }
      : {}),
    signature: ff(op.signature.length),
  };
  return encodeSequence([
    {
      kind: 'tuple',
      items: [
        { kind: 'address', value: filled.sender },
        { kind: 'uint256', value: filled.nonce },
        { kind: 'bytes', value: packInitCode(filled) },
        { kind: 'bytes', value: filled.callData },
        { kind: 'fixedBytes', value: packUint128Pair(filled.verificationGasLimit, filled.callGasLimit) },
        { kind: 'fixedBytes', value: ff(32) }, // preVerificationGas = maxUint256
        { kind: 'fixedBytes', value: packUint128Pair(filled.maxPriorityFeePerGas, filled.maxFeePerGas) },
        { kind: 'bytes', value: packPaymasterAndData(filled) },
        { kind: 'bytes', value: filled.signature },
      ],
    },
  ]);
}

/** One configuration of the port: ALTO_DEFAULTS with the given changes. */
export function altoConfig(changes = {}) {
  return { ...ALTO_DEFAULTS, ...changes };
}

/**
 * base.ts getUserOpGasUsed (v0.7 branch): (callGasLimit unscaled by
 * v7CallGasLimitMultiplier + paymasterPostOpGasLimit unscaled by
 * v7PaymasterPostOpGasLimitMultiplier) / 10, each unscale being
 * value * 100 / percent (src/utils/bigInt.ts unscaleBigIntByPercent).
 */
export function altoUserOpGasUsed(op, cfg) {
  const realCall = (op.callGasLimit * 100n) / cfg.v7CallGasLimitMultiplier;
  const realPostOp = ((op.paymasterPostOpGasLimit ?? 0n) * 100n) / cfg.v7PaymasterPostOpGasLimitMultiplier;
  return (realCall + realPostOp) / 10n;
}

/**
 * base.ts getBasePvgComponent with getGasOverheads and
 * getEip7623transactionGasCost. Returns the figure and its parts.
 */
export function altoBasePvg(op, cfg, dynamicPvgComponent = 0n) {
  const packed = encodeAltoUserOp(op);
  let zeros = 0n;
  for (const b of packed) if (b === 0) zeros++;
  const nonZeros = BigInt(packed.length) - zeros;
  const tokensPerNonzeroByte = cfg.eip7623TokensPerNonzeroByte;
  const tokenCount = zeros + nonZeros * tokensPerNonzeroByte;
  const floorTokenCount = cfg.supportsEip7976 ? BigInt(packed.length) * tokensPerNonzeroByte : tokenCount;
  const floorPerTokenGasCost = cfg.supportsEip7976 ? cfg.eip7976FloorPerTokenGas : cfg.eip7623FloorPerTokenGas;
  const userOpWordsLength = BigInt(Math.floor((packed.length + 31) / 32));
  let callDataOverhead = 0n;
  let perUserOpOverhead = ALTO_FIXED.perUserOp + dynamicPvgComponent;
  const cd = op.callData;
  const executeUserOp = cd.length >= 4 && EXECUTE_USER_OP_SELECTOR.every((b, i) => cd[i] === b);
  if (executeUserOp) {
    perUserOpOverhead +=
      ALTO_FIXED.executeUserOpGasOverhead + (ALTO_FIXED.executeUserOpPerWordGasOverhead * userOpWordsLength) / 1000n;
  } else {
    callDataOverhead = (BigInt(Math.ceil(cd.length / 32)) * ALTO_FIXED.perUserOpWordGasOverhead) / 1000n;
  }
  const userOpSpecificOverhead = perUserOpOverhead + callDataOverhead;
  const userOpShareOfBundleCost = ALTO_FIXED.fixedGasOverhead / ALTO_FIXED.expectedBundleSize;
  const userOpShareOfStipend = cfg.transactionGasStipend / ALTO_FIXED.expectedBundleSize;
  const standardTokenGasCost = cfg.calldataZeroByteGas;
  const parts = {
    bytes: packed.length,
    zeros,
    nonZeros,
    tokenCount,
    floorTokenCount,
    userOpSpecificOverhead,
    executeUserOp,
  };
  if (cfg.supportsEip7623 || cfg.supportsEip7976) {
    const gasUsed = altoUserOpGasUsed(op, cfg);
    const standardCost =
      standardTokenGasCost * tokenCount + userOpShareOfBundleCost + userOpSpecificOverhead + gasUsed;
    const floorCost = floorPerTokenGasCost * floorTokenCount;
    const floorApplies = floorCost > standardCost;
    const pvg = userOpShareOfStipend + (floorApplies ? floorCost : standardCost) - gasUsed;
    return { pvg, ...parts, gasUsed, standardCost, floorCost, floorApplies };
  }
  const pvg = standardTokenGasCost * tokenCount + userOpShareOfStipend + userOpShareOfBundleCost + userOpSpecificOverhead;
  return { pvg, ...parts, gasUsed: null, standardCost: null, floorCost: null, floorApplies: false };
}

/** The figure Alto would require at validation, or return from estimation (times the multiplier). */
export function altoPvg(op, cfg, at) {
  const base = altoBasePvg(op, cfg).pvg;
  if (at === 'validation') return base;
  if (at === 'estimation') return (base * cfg.v7PreVerificationGasLimitMultiplier) / 100n;
  throw new Error(`Unknown phase ${at}`);
}

/**
 * Under a floor configuration, the gas-used term (getUserOpGasUsed) for which
 * the base component would equal `pvg`, if the floor applies; null when the
 * configuration has no floor or the floor would not apply. Arithmetic only.
 */
export function altoGasUsedForPvg(op, cfg, pvg) {
  if (!(cfg.supportsEip7623 || cfg.supportsEip7976)) return null;
  const probe = altoBasePvg({ ...op, callGasLimit: 0n, paymasterPostOpGasLimit: 0n }, cfg);
  const gasUsed = cfg.transactionGasStipend + probe.floorCost - pvg;
  if (gasUsed < 0n) return null;
  const check = altoBasePvg(
    { ...op, callGasLimit: (gasUsed * 10n * cfg.v7CallGasLimitMultiplier) / 100n, paymasterPostOpGasLimit: 0n },
    cfg,
  );
  return check.floorApplies ? gasUsed : null;
}

/**
 * The base component an estimate was computed from: the smallest base whose
 * estimation figure (base * multiplier / 100, rounded down as
 * scaleBigIntByPercent does) equals `estimate`; null when no whole base gives
 * exactly that figure.
 */
export function altoBaseForEstimate(estimate, cfg) {
  const m = cfg.v7PreVerificationGasLimitMultiplier;
  const base = (estimate * 100n + m - 1n) / m;
  return (base * m) / 100n === estimate ? base : null;
}

/** The three configurations every table shows. Both floors on is the EIP-7976 row (base.ts: 7976 wins). */
export function altoConfigurations(multipliers = {}) {
  return [
    { name: 'no floor', cfg: altoConfig({ ...multipliers }) },
    { name: 'EIP-7623', cfg: altoConfig({ ...multipliers, supportsEip7623: true }) },
    { name: 'EIP-7976', cfg: altoConfig({ ...multipliers, supportsEip7976: true }) },
  ];
}

// ---------------------------------------------------------------------------
// The probe
// ---------------------------------------------------------------------------

const pad = (value, pct) => (value * BigInt(pct)) / 100n;
const hexOrNull = (v) => (typeof v === 'string' && /^0x[0-9a-fA-F]+$/.test(v) ? BigInt(v) : null);
const col = (s, n) => String(s).padEnd(n);
const rcol = (s, n) => String(s).padStart(n);

function readEnv(env) {
  const projectId = env.ZERODEV_PROJECT_ID;
  const override = env.PVG_PROBE_BUNDLER_BASE_URL;
  if (!projectId && !override) {
    throw new Error('Set ZERODEV_PROJECT_ID (run as rule 3 of docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md says).');
  }
  if (override) {
    let host;
    try {
      host = new URL(override).hostname;
    } catch {
      throw new Error('PVG_PROBE_BUNDLER_BASE_URL is not a URL.');
    }
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
      throw new Error('PVG_PROBE_BUNDLER_BASE_URL is for a stand-in on this machine only (127.0.0.1, ::1 or localhost).');
    }
  }
  const routes = (env.PVG_PROBE_ROUTES ?? 'default,PIMLICO')
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);
  for (const r of routes) {
    if (r !== 'default' && !PROVIDERS.includes(r)) {
      throw new Error(`Unknown route ${r}: use "default" or one of ${PROVIDERS.join(', ')}.`);
    }
  }
  const big = (name, fallback) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a whole number.`);
    return BigInt(raw);
  };
  const address = (name, fallback) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) throw new Error(`${name} must be an address.`);
    return raw;
  };
  const multipliers = {
    v7CallGasLimitMultiplier: big('PVG_ALTO_V7_CALL_MULT', ALTO_DEFAULTS.v7CallGasLimitMultiplier),
    v7PaymasterPostOpGasLimitMultiplier: big('PVG_ALTO_V7_POSTOP_MULT', ALTO_DEFAULTS.v7PaymasterPostOpGasLimitMultiplier),
    v7PreVerificationGasLimitMultiplier: big('PVG_ALTO_V7_PVG_MULT', ALTO_DEFAULTS.v7PreVerificationGasLimitMultiplier),
  };
  for (const [k, v] of Object.entries(multipliers)) if (v === 0n) throw new Error(`${k} must not be 0.`);
  const index = big('PVG_PROBE_ACCOUNT_INDEX', 0n);
  if (index > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('PVG_PROBE_ACCOUNT_INDEX is too large.');
  return {
    projectId: projectId ?? '',
    override: override ?? '',
    base: override || `https://rpc.zerodev.app/api/v3/${projectId}/chain/${CHAIN_ID}`,
    routes,
    finalData: env.PVG_PROBE_FINAL_DATA === '1',
    account: address('PVG_PROBE_ACCOUNT', '0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA'),
    accountIndex: Number(index),
    owner: address('PVG_PROBE_OWNER', null),
    to: address('PVG_PROBE_TO', '0x000000000000000000000000000000000000dEaD'),
    amount: big('PVG_PROBE_AMOUNT_WEI', 10_000_000_000_000n),
    multipliers,
    nodeUrl: env.NODE_URL || SEPOLIA_RPC,
    nodeOverridden: Boolean(env.NODE_URL),
  };
}

function routeUrl(base, route) {
  if (route === 'default') return base;
  return base + (base.includes('?') ? '&' : '?') + `provider=${encodeURIComponent(route)}`;
}

/** Prints one step's failure and returns null, so the caller goes on. */
async function step(log, label, fn) {
  try {
    return await fn();
  } catch (e) {
    log(`  STEP FAILED (${label}): ${e?.message ?? String(e)}`);
    return null;
  }
}

function lastRecord(records, from, method) {
  for (let i = records.length - 1; i >= from; i--) if (records[i].method === method) return records[i];
  return null;
}

function describeRecord(r) {
  if (!r) return '(no request was made)';
  if (r.error) return `no answer: ${r.error}`;
  const b = r.body ?? {};
  if (b.error !== undefined) return `HTTP ${r.status}, error ${JSON.stringify(b.error)}`;
  if (b.result !== undefined) return `HTTP ${r.status}, result ${JSON.stringify(b.result)}`;
  return `HTTP ${r.status}, body ${JSON.stringify(b)}`;
}

function printEstimate(log, label, record) {
  log(`  ${label}:`);
  const result = record?.body?.result;
  if (!result || typeof result !== 'object') {
    log(`    ${describeRecord(record)}`);
    return null;
  }
  for (const [k, v] of Object.entries(result)) {
    const n = hexOrNull(v);
    log(`    ${col(k, 30)} ${n === null ? JSON.stringify(v) : `${n} (${v})`}`);
  }
  return result;
}

function printPaymasterAnswer(log, label, record) {
  log(`  ${label}:`);
  const a = record?.body?.result;
  if (!a || typeof a !== 'object') {
    log(`    ${describeRecord(record)}`);
    return null;
  }
  log(`    paymaster                      ${a.paymaster}`);
  for (const k of ['paymasterVerificationGasLimit', 'paymasterPostOpGasLimit']) {
    const n = hexOrNull(a[k]);
    log(`    ${col(k, 30)} ${a[k] === undefined ? '(absent)' : n === null ? JSON.stringify(a[k]) : `${n} (${a[k]})`}`);
  }
  if (typeof a.paymasterData === 'string') {
    const bytes = toBytes(a.paymasterData);
    log(`    paymasterData length           ${bytes.length} bytes`);
    try {
      const d = parsePimlicoErc20PaymasterData(bytes);
      log(
        `    decoded                        mode ${d.mode}, allowAllBundlers ${d.allowAllBundlers}, constantFee ${d.constantFeePresent ? d.constantFee : 'absent'}, ` +
          `preFund ${d.preFundPresent}, recipient ${d.recipientPresent}, postOpGas ${d.postOpGas}, exchangeRate ${d.exchangeRate}, ` +
          `paymasterValidationGasLimit ${d.paymasterValidationGasLimit}, validUntil ${d.validUntil}, signature ${d.signature.length} bytes`,
      );
    } catch (e) {
      log(`    decoded                        not as Pimlico's ERC-20 mode: ${e.message}`);
    }
  }
  for (const k of Object.keys(a)) {
    if (!['paymaster', 'paymasterData', 'paymasterVerificationGasLimit', 'paymasterPostOpGasLimit'].includes(k)) {
      log(`    ${col(k, 30)} ${JSON.stringify(a[k])}`);
    }
  }
  return a;
}

function limitsLine(op) {
  return (
    `callGasLimit ${op.callGasLimit}, verificationGasLimit ${op.verificationGasLimit}, preVerificationGas ${op.preVerificationGas}, ` +
    `paymasterVerificationGasLimit ${op.paymasterVerificationGasLimit ?? '(none)'}, paymasterPostOpGasLimit ${op.paymasterPostOpGasLimit ?? '(none)'}, ` +
    `paymasterData ${op.paymasterData?.length ?? 0} bytes, callData ${op.callData.length} bytes, signature ${op.signature.length} bytes`
  );
}

/** Node reads of step 1; each read failing alone. */
async function readAccountState(log, node, cfg, ownerFromEnv) {
  const nodeClient = new NodeClient(node);
  const out = {};
  await step(log, 'chain id', async () => {
    const id = await nodeClient.chainId();
    if (id !== CHAIN_ID) throw new Error(`the node is chain ${id}, not Ethereum Sepolia`);
    out.chainOk = true;
  });
  await step(log, 'block and base fee', async () => {
    const block = await node('eth_getBlockByNumber', ['latest', false]);
    out.block = BigInt(block.number);
    out.baseFee = BigInt(block.baseFeePerGas);
    log(`  latest block ${out.block}, base fee ${out.baseFee} wei per gas`);
  });
  await step(log, 'account code', async () => {
    const code = await node('eth_getCode', [cfg.account, 'latest']);
    out.codeBytes = code && code !== '0x' ? (code.length - 2) / 2 : 0;
    log(`  account ${cfg.account}: code ${out.codeBytes} bytes${out.codeBytes === 0 ? ' (NOT deployed)' : ''}`);
  });
  await step(log, 'EntryPoint nonce', async () => {
    const data = toHex(
      encodeFunctionCall('getNonce(address,uint192)', [
        { kind: 'address', value: cfg.account },
        { kind: 'uint256', value: 0n },
      ]),
    );
    out.nonce = decodeUint256(await node('eth_call', [{ to: ENTRYPOINT_V07, data }, 'latest']));
    log(`  EntryPoint v0.7 nonce for key 0: ${out.nonce} (sequence ${out.nonce & ((1n << 64n) - 1n)})`);
  });
  await step(log, 'USDC balance and allowance', async () => {
    const call = (sig, args) => node('eth_call', [{ to: SEPOLIA_USDC, data: toHex(encodeFunctionCall(sig, args)) }, 'latest']);
    out.usdc = decodeUint256(await call('balanceOf(address)', [{ kind: 'address', value: cfg.account }]));
    out.allowance = decodeUint256(
      await call('allowance(address,address)', [
        { kind: 'address', value: cfg.account },
        { kind: 'address', value: PAYMASTER },
      ]),
    );
    log(`  test USDC ${SEPOLIA_USDC}: balance ${out.usdc} base units, allowance to the paymaster ${out.allowance}`);
  });
  await step(log, 'ETH balance', async () => {
    out.eth = await nodeClient.getBalance(cfg.account);
    log(`  ETH balance ${out.eth} wei`);
  });
  out.owner = ownerFromEnv;
  if (!out.owner) {
    await step(log, 'owner from the account', async () => {
      const state = await readKernelOwner(node, cfg.account);
      if (!state.ecdsaRoot) throw new Error('the account’s root validator is not the ECDSA validator');
      out.owner = state.owner;
    });
  }
  if (out.owner) log(`  owner ${out.owner}${ownerFromEnv ? ' (from PVG_PROBE_OWNER)' : ' (read from the account)'}`);
  return out;
}

/** Step 6's table for one route; returns the figures the comparison needs. */
function portTable(log, ops, configurations) {
  const rows = [];
  log(`  ${col('operation', 52)} ${col('configuration', 14)} ${rcol('validation', 11)} ${rcol('estimation', 11)}  floor? gasUsed bytes(zero/non-zero)`);
  for (const { label, op } of ops) {
    for (const { name, cfg } of configurations) {
      const base = altoBasePvg(op, cfg);
      const est = altoPvg(op, cfg, 'estimation');
      rows.push({ label, name, validation: base.pvg, estimation: est });
      log(
        `  ${col(label, 52)} ${col(name, 14)} ${rcol(base.pvg, 11)} ${rcol(est, 11)}  ${col(base.floorApplies ? 'yes' : 'no', 6)} ${col(base.gasUsed ?? '-', 7)} ${base.bytes}(${base.zeros}/${base.nonZeros})`,
      );
    }
  }
  return rows;
}

async function probeRoute(route, cfg, ctx) {
  const { log } = ctx;
  log(`\n=== Route "${route}"${route === 'default' ? ' (the bundler address as the app uses it)' : ` (?provider=${route})`} ===`);
  const url = routeUrl(cfg.base, route);
  const records = [];
  const fetchOptions = { finalData: cfg.finalData };
  const nodeT = httpTransport(cfg.nodeUrl, guardedFetch('node', records, fetchOptions));
  const routeT = httpTransport(url, guardedFetch('bundler', records, fetchOptions));
  const result = { route, ok: false };

  log('\nStep 1. The public node');
  const state = await readAccountState(log, nodeT, cfg, cfg.owner);
  result.state = state;

  log('\nStep 2. The route’s fee suggestion');
  await step(log, 'bundlerFeeFloor (the app’s method)', async () => {
    const floor = await bundlerFeeFloor(routeT);
    result.floor = floor;
    log(
      `  bundlerFeeFloor: ${
        floor === null
          ? 'null (the route served neither method)'
          : `maxPriorityFeePerGas ${floor.maxPriorityFeePerGas}, maxFeePerGas ${floor.maxFeePerGas ?? '(none)'}` +
            (floor.lowest ? `, lowest ${floor.lowest.maxPriorityFeePerGas} / ${floor.lowest.maxFeePerGas ?? '(none)'}` : '')
      }`,
    );
  });
  await step(log, 'pimlico_getUserOperationGasPrice', async () => {
    const from = records.length;
    try {
      await routeT('pimlico_getUserOperationGasPrice', []);
    } finally {
      log(`  pimlico_getUserOperationGasPrice: ${describeRecord(lastRecord(records, from, 'pimlico_getUserOperationGasPrice'))}`);
    }
  });

  if (!state.owner) {
    log('\nSteps 3 to 6 skipped: the owner’s address is not known.');
    return result;
  }
  const bundle = createAaClient({
    nodeUrl: cfg.nodeUrl,
    bundlerUrl: url,
    factory: KERNEL_V3_3.factory,
    chainId: CHAIN_ID,
    accountIndex: cfg.accountIndex,
    accountType: 'kernel-v3.3',
    transportFor: (u) => (u === url ? routeT : nodeT),
  });
  const owner = addressOnlyOwner(state.owner);
  const senderOk = await step(log, 'the app’s smart-account address', async () => {
    const sender = await bundle.client.getAddress(owner);
    if (sender.toLowerCase() !== cfg.account.toLowerCase()) {
      throw new Error(`the app's Kernel spec gives ${sender} for this owner and index ${cfg.accountIndex}, not ${cfg.account}`);
    }
    return true;
  });
  if (!senderOk) {
    log('\nSteps 3 to 6 skipped.');
    return result;
  }

  log('\nStep 3a. The app’s quote (prepareAaTokenGasSend: stub, then the estimate of the operation with the placeholder approval)');
  let from = records.length;
  const quote = await step(log, 'quote', () =>
    prepareAaTokenGasSend(bundle, state.owner, cfg.to, cfg.amount, { acceptsErc7677: true }),
  );
  const quoteStub = printPaymasterAnswer(log, 'pm_getPaymasterStubData (quote)', lastRecord(records, from, 'pm_getPaymasterStubData'));
  const quoteEst = printEstimate(log, 'eth_estimateUserOperationGas (quote)', lastRecord(records, from, 'eth_estimateUserOperationGas'));
  const quoteEstReq = lastRecord(records, from, 'eth_estimateUserOperationGas');
  result.quoteEstimate = quoteEst;
  if (quote) {
    log(
      `  the quote: fees maxFeePerGas ${quote.maxFeePerGas}, maxPriorityFeePerGas ${quote.maxPriorityFeePerGas}; padded callGasLimit ${quote.callGasLimit}, ` +
        `verificationGasLimit ${quote.verificationGasLimit}, preVerificationGas ${quote.preVerificationGas}; ` +
        `paymasterVerificationGasLimit ${quote.tokenGas.paymasterVerificationGasLimit}, paymasterPostOpGasLimit ${quote.tokenGas.paymasterPostOpGasLimit}; ` +
        `maximum and approval ${quote.tokenGas.maxTokenCharge} base units`,
    );
  }
  if (!quote) {
    log('\nSteps 3b to 6 skipped: the quote failed.');
    return result;
  }

  log('\nStep 3b. The send-time estimate (erc7677TokenGasClient.estimateBeforeSigning: stub, then the estimate of the operation with the exact approval)');
  from = records.length;
  const pre = await step(log, 'send-time estimate', async () => {
    const client = erc7677TokenGasClient(bundle, quote.sender, quote);
    const checked = await client.estimateBeforeSigning(owner, quote.calls, {
      maxFeePerGas: quote.maxFeePerGas,
      maxPriorityFeePerGas: quote.maxPriorityFeePerGas,
    });
    return { client, ...checked };
  });
  printPaymasterAnswer(log, 'pm_getPaymasterStubData (send time)', lastRecord(records, from, 'pm_getPaymasterStubData'));
  const sendEst = printEstimate(log, 'eth_estimateUserOperationGas (send time)', lastRecord(records, from, 'eth_estimateUserOperationGas'));
  const sendEstReq = lastRecord(records, from, 'eth_estimateUserOperationGas');
  result.sendEstimate = sendEst;
  if (!pre || !sendEst) {
    log('\nSteps 4 to 6 skipped: the send-time estimate failed.');
    return result;
  }

  log('\nStep 4. The limits');
  const appOp = await pre.client.gasLimitsForEstimate(pre.op, pre.estimate);
  log(`  the app would sign (padding ${JSON.stringify(TOKEN_GAS_PADDING_PCT)}, the stub's postOp limit kept): ${limitsLine(appOp)}`);
  const estPostOp = hexOrNull(sendEst.paymasterPostOpGasLimit);
  const estimateLimitsOp = {
    ...appOp,
    callGasLimit: pre.estimate.callGasLimit,
    verificationGasLimit: pre.estimate.verificationGasLimit,
    preVerificationGas: pre.estimate.preVerificationGas,
    ...(pre.estimate.paymasterVerificationGasLimit !== undefined
      ? { paymasterVerificationGasLimit: pre.estimate.paymasterVerificationGasLimit }
      : {}),
    paymasterPostOpGasLimit: estPostOp ?? appOp.paymasterPostOpGasLimit,
  };
  log(`  the estimate returned:                                                ${limitsLine(estimateLimitsOp)}`);
  if (estPostOp === null) log('  NOTE: the estimate has no paymasterPostOpGasLimit; the stub’s stands in for it in the rows "estimate’s limits".');
  result.appPvg = appOp.preVerificationGas;
  result.sendEstimatePvg = pre.estimate.preVerificationGas;

  log('\nStep 5. pm_getPaymasterData for the operation as the app would send it');
  let finalOp = null;
  if (!cfg.finalData) {
    log('  NOT ASKED (PVG_PROBE_FINAL_DATA is not 1). The stub’s paymaster data stands in below; its length may differ from the final data’s.');
  } else {
    from = records.length;
    await step(log, 'pm_getPaymasterData', async () => {
      const transport = createErc7677TokenPaymasterTransport({
        upstream: routeT,
        chainId: CHAIN_ID,
        account: quote.sender,
        token: quote.tokenGas.token,
        paymaster: quote.tokenGas.paymaster,
        entryPoint: ENTRYPOINT_V07,
        maxTokenCharge: quote.tokenGas.maxTokenCharge,
      });
      await transport('pm_getPaymasterData', [toRpcUserOperation(appOp), ENTRYPOINT_V07, CHAIN_HEX, null]);
    });
    const finalRecord = lastRecord(records, from, 'pm_getPaymasterData');
    const answer = printPaymasterAnswer(log, 'pm_getPaymasterData (raw answer)', finalRecord);
    if (answer && typeof answer.paymasterData === 'string') {
      // The raw answer is used even if the engine refused it: only its length
      // matters to the formula (encodeAltoUserOp fills it with 0xff).
      finalOp = {
        ...appOp,
        paymasterData: toBytes(answer.paymasterData),
        ...(hexOrNull(answer.paymasterVerificationGasLimit) !== null
          ? { paymasterVerificationGasLimit: hexOrNull(answer.paymasterVerificationGasLimit) }
          : {}),
        ...(hexOrNull(answer.paymasterPostOpGasLimit) !== null
          ? { paymasterPostOpGasLimit: hexOrNull(answer.paymasterPostOpGasLimit) }
          : {}),
      };
      log(`  the operation with the final data: ${limitsLine(finalOp)}`);
    }
  }

  log('\nStep 6. The port of Alto’s formula (L1, no EIP-7702 authorization; dynamic and L2 components 0)');
  const configurations = altoConfigurations(cfg.multipliers);
  log(
    `  multipliers: call ${cfg.multipliers.v7CallGasLimitMultiplier}, postOp ${cfg.multipliers.v7PaymasterPostOpGasLimitMultiplier}, ` +
      `preVerificationGas ${cfg.multipliers.v7PreVerificationGasLimitMultiplier} (percent)`,
  );
  const submitted = finalOp ?? appOp;
  const dataNote = finalOp ? 'final data' : 'stub data';
  const opFromRequest = (req) => {
    const p = req?.params?.[0];
    if (!p) return null;
    return {
      sender: p.sender,
      nonce: BigInt(p.nonce),
      ...(p.factory ? { factory: p.factory, factoryData: toBytes(p.factoryData ?? '0x') } : {}),
      callData: toBytes(p.callData),
      callGasLimit: 0n,
      verificationGasLimit: 0n,
      preVerificationGas: 0n,
      maxFeePerGas: 0n,
      maxPriorityFeePerGas: 0n,
      ...(p.paymaster ? { paymaster: p.paymaster, paymasterData: toBytes(p.paymasterData ?? '0x') } : {}),
      signature: toBytes(p.signature),
    };
  };
  const withLimits = (op, call, postOp) => ({ ...op, callGasLimit: call, paymasterPostOpGasLimit: postOp });
  const quoteReqOp = opFromRequest(quoteEstReq);
  const sendReqOp = opFromRequest(sendEstReq);
  const qCall = hexOrNull(quoteEst?.callGasLimit);
  const qPost = hexOrNull(quoteEst?.paymasterPostOpGasLimit);
  const ops = [];
  if (quoteReqOp && qCall !== null) {
    ops.push({ key: 'quoteEst', label: 'E1 quote’s estimate op, its returned limits', op: withLimits(quoteReqOp, qCall, qPost ?? 0n) });
  }
  ops.push({
    key: 'sendEst',
    label: 'E2 send-time estimate op, its returned limits',
    op: withLimits(sendReqOp ?? pre.op, pre.estimate.callGasLimit, estPostOp ?? 0n),
  });
  ops.push({
    key: 'subEst',
    label: `V1 as sent (${dataNote}), estimate’s call+postOp`,
    op: withLimits(submitted, estimateLimitsOp.callGasLimit, estimateLimitsOp.paymasterPostOpGasLimit),
  });
  ops.push({
    key: 'subApp',
    label: `V2 as sent (${dataNote}), app’s call+postOp`,
    op: submitted,
  });
  ops.push({
    key: 'subMix',
    label: `V3 as sent (${dataNote}), app’s call, estimate’s postOp`,
    op: withLimits(submitted, submitted.callGasLimit, estimateLimitsOp.paymasterPostOpGasLimit),
  });
  if (qPost === null && quoteReqOp && qCall !== null) log('  NOTE: the quote’s estimate has no paymasterPostOpGasLimit; E1 uses 0 for it.');
  if (estPostOp === null) log('  NOTE: E2 uses 0 for the postOp limit (the estimate has none).');
  const rows = portTable(log, ops, configurations);
  log('  E rows: compare "estimation" with the route’s returned preVerificationGas. V rows: compare "validation" with what the app sends.');
  log(`  The route returned: quote ${hexOrNull(quoteEst?.preVerificationGas) ?? '(none)'}, send time ${pre.estimate.preVerificationGas}; the app would send ${appOp.preVerificationGas}.`);
  result.rows = rows;
  result.ops = ops;
  result.configurations = configurations;
  result.quotePvg = hexOrNull(quoteEst?.preVerificationGas);
  result.ok = true;
  result.dataNote = dataNote;
  return result;
}

function comparison(log, results) {
  log('\n=== Comparison across routes, beside the refusal of 2026-12-26 ===');
  log(
    `Real refusal: required ${REAL_REFUSAL.required}, got ${REAL_REFUSAL.got} (= 105% of an estimate of ${REAL_REFUSAL.estimate}). ` +
      'That operation had other bytes (its approval amount, its fees), so equality with the figures below is not expected; closeness is shown.',
  );
  const done = results.filter((r) => r.ok);
  for (const r of results.filter((x) => !x.ok)) log(`Route "${r.route}": incomplete; no figures to compare.`);
  if (done.length === 0) return;
  const names = done[0].configurations.map((c) => c.name);
  log(`\n${col('route', 12)} ${rcol('est(quote)', 11)} ${rcol('est(send)', 10)} ${rcol('app sends', 10)}  ${names.map((n) => `req.app ${n}`.padStart(19)).join(' ')}  ${names.map((n) => `req.est ${n}`.padStart(19)).join(' ')}`);
  const fig = (r, key, name, at) => {
    const op = r.ops.find((o) => o.key === key);
    return op ? r.rows.find((x) => x.label === op.label && x.name === name)?.[at] : undefined;
  };
  for (const r of done) {
    log(
      `${col(r.route, 12)} ${rcol(r.quotePvg ?? '-', 11)} ${rcol(r.sendEstimatePvg, 10)} ${rcol(r.appPvg, 10)}  ` +
        `${names.map((n) => rcol(fig(r, 'subApp', n, 'validation'), 19)).join(' ')}  ${names.map((n) => rcol(fig(r, 'subEst', n, 'validation'), 19)).join(' ')}`,
    );
  }
  log(`${col('refusal', 12)} ${rcol('-', 11)} ${rcol(REAL_REFUSAL.estimate, 10)} ${rcol(REAL_REFUSAL.got, 10)}  ${names.map(() => rcol(REAL_REFUSAL.required, 19)).join(' ')}`);

  log('\nWhat the numbers show (statements of comparison only; no cause is claimed):');
  for (const r of done) {
    const label = `Route "${r.route}"`;
    const reproduce = (key, routeFigure) => {
      if (routeFigure === null || routeFigure === undefined) return 'the route returned no figure';
      if (!r.ops.some((o) => o.key === key)) return 'the port has no operation for this estimate';
      const hits = names.filter((n) => fig(r, key, n, 'estimation') === routeFigure);
      if (hits.length > 0) return `the port's estimation figure equals the route's ${routeFigure} under: ${hits.join(', ')}`;
      const diffs = names.map((n) => `${n} ${fig(r, key, n, 'estimation') - routeFigure >= 0n ? '+' : ''}${fig(r, key, n, 'estimation') - routeFigure}`);
      return `the port does not reproduce the route's ${routeFigure} under any configuration (port minus route: ${diffs.join(', ')})`;
    };
    log(`- ${label}, quote estimate: ${reproduce('quoteEst', r.quotePvg)}.`);
    log(`- ${label}, send-time estimate: ${reproduce('sendEst', r.sendEstimatePvg)}.`);
    const below = names.filter((n) => fig(r, 'subApp', n, 'validation') > r.appPvg);
    const atOrAbove = names.filter((n) => fig(r, 'subApp', n, 'validation') <= r.appPvg);
    log(
      `- ${label}: the app would send ${r.appPvg}; the port's requirement for the app's limits is above it under [${below.join(', ') || 'none'}] ` +
        `and at or below it under [${atOrAbove.join(', ') || 'none'}].`,
    );
    for (const n of names) {
      const app = fig(r, 'subApp', n, 'validation');
      const est = fig(r, 'subEst', n, 'validation');
      const mix = fig(r, 'subMix', n, 'validation');
      if (app !== est) {
        log(
          `- ${label}, ${n}: the requirement changes with the limits: ${est} with the estimate's call and postOp limits, ${mix} with the app's call limit ` +
            `and the estimate's postOp limit, ${app} with the app's call and postOp limits.`,
        );
      } else {
        log(`- ${label}, ${n}: the requirement is the same (${app}) with the estimate's limits and with the app's.`);
      }
    }
    const closest = names
      .map((n) => ({ n, d: fig(r, 'subApp', n, 'validation') - REAL_REFUSAL.required }))
      .sort((a, b) => (a.d < 0n ? -a.d : a.d) < (b.d < 0n ? -b.d : b.d) ? -1 : 1)[0];
    log(`- ${label}: of the app-limits requirements, the closest to the refusal's ${REAL_REFUSAL.required} is ${closest.n} (difference ${closest.d >= 0n ? '+' : ''}${closest.d}).`);
    const sendOp = r.ops.find((o) => o.key === 'subApp').op;
    for (const { name, cfg } of r.configurations) {
      const g = altoGasUsedForPvg(sendOp, cfg, REAL_REFUSAL.required);
      if (g !== null) {
        log(
          `- ${label}, ${name} (arithmetic only): on this operation's bytes, a requirement of ${REAL_REFUSAL.required} corresponds to a gas-used term of ${g} ` +
            `(the app's limits give ${altoUserOpGasUsed(sendOp, cfg)}, the estimate's give ${altoUserOpGasUsed(r.ops.find((o) => o.key === 'subEst').op, cfg)}).`,
        );
      }
    }
    const estOp = r.ops.find((o) => o.key === 'sendEst').op;
    for (const { name, cfg } of r.configurations) {
      for (const [what, figure] of [
        [`this route's send-time estimate ${r.sendEstimatePvg}`, r.sendEstimatePvg],
        [`the refusal's estimate ${REAL_REFUSAL.estimate}`, REAL_REFUSAL.estimate],
      ]) {
        const base = altoBaseForEstimate(figure, cfg);
        const g = base === null ? null : altoGasUsedForPvg(estOp, cfg, base);
        if (g !== null) {
          log(
            `- ${label}, ${name} (arithmetic only): on the send-time estimate operation's bytes, ${what} (base ${base}) corresponds to a ` +
              `gas-used term of ${g}; the limits this route returned give ${altoUserOpGasUsed(estOp, cfg)}.`,
          );
        }
      }
    }
    if (r.dataNote === 'stub data') log(`- ${label}: the V rows use the stub's paymaster data (step 5 was not asked).`);
  }
  if (done.length > 1) {
    const est = done.map((r) => `${r.route} ${r.sendEstimatePvg}`).join(', ');
    const same = done.every((r) => r.sendEstimatePvg === done[0].sendEstimatePvg);
    log(`- Across routes, the send-time estimates are ${same ? 'equal' : 'not equal'}: ${est}.`);
    const fl = done.map((r) => `${r.route} ${r.floor ? `${r.floor.maxPriorityFeePerGas}/${r.floor.maxFeePerGas ?? '-'}` : '(none)'}`).join(', ');
    log(`- Across routes, the fee floors (priority/max, wei) read by the app's method: ${fl}.`);
  }
}

export async function main(env = process.env) {
  assertAllowListSound();
  const cfg = readEnv(env);
  const mask = makeMask([cfg.projectId, cfg.override, cfg.override ? new URL(cfg.override).host : '']);
  const log = (...parts) => console.log(...parts.map(mask));
  log('Token-gas preVerificationGas probe. READ-ONLY: nothing is signed, nothing is submitted.');
  log(`Routes: ${cfg.routes.join(', ')}. pm_getPaymasterData: ${cfg.finalData ? 'ASKED (PVG_PROBE_FINAL_DATA=1)' : 'not asked'}.`);
  log(`Node: ${cfg.nodeOverridden ? 'set by NODE_URL (not printed)' : 'the public Sepolia node of scripts/testnet/config.mjs'}.`);
  log(`Bundler address: ${cfg.override ? 'a stand-in on this machine (PVG_PROBE_BUNDLER_BASE_URL, not printed)' : 'ZeroDev project RPC for chain 11155111 (project id not printed)'}.`);
  log(`Operation: [approve(paymaster ${PAYMASTER}) on ${SEPOLIA_USDC}, ${cfg.amount} wei to ${cfg.to}] from ${cfg.account}, index ${cfg.accountIndex}.`);
  const results = [];
  for (const route of cfg.routes) {
    try {
      results.push(await probeRoute(route, cfg, { log }));
    } catch (e) {
      log(`  ROUTE FAILED (${route}): ${e?.message ?? String(e)}`);
      results.push({ route, ok: false });
    }
  }
  comparison(log, results);
  log('\nDone. Nothing was signed or submitted.');
  return results;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((e) => {
    const mask = makeMask([process.env.ZERODEV_PROJECT_ID ?? '', process.env.PVG_PROBE_BUNDLER_BASE_URL ?? '']);
    console.error(mask(`Probe failed: ${e?.message ?? String(e)}`));
    process.exit(1);
  });
}
