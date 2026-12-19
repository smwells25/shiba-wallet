/**
 * Phase 30 prototype, second slice: shapes B and C of
 * docs/PERSONAL_AGENT_PROTOCOL.md section 7, tested by read-only simulation.
 * Throwaway code for an evaluation; it is not part of the app, the engine or
 * `npm test`. See README.md in this folder for the conditions under which it
 * may be run.
 *
 * Shape B, the wallet pays for an approved operation:
 *   B1. one owner-signed user operation that deploys the smart account and
 *       pays the company's payee in USDC, and the Transfer log a company
 *       would read;
 *   B2. x402's `transaction-proof` method in its `signature` binding mode:
 *       what the payer signs, checked against the specification's own test
 *       vector, then signed as the smart account and verified the way a
 *       facilitator must (ecrecover, else ERC-1271) in a simulated block;
 *   B3. x402's default method (ERC-3009 `transferWithAuthorization`) with a
 *       smart-account signature on Sepolia USDC, in the forms the account
 *       can produce;
 *   B4. the same operation paid twice.
 * Shape C, a mandate held by the agent as a session key (the agent generates
 * its key; only the address reaches the wallet):
 *   C1. install a mandate and pay within it;
 *   C2. every on-chain limit refusing in turn;
 *   C3. batches of in-cap transfers in one operation, measured, and what the
 *       wallet's default fee budget allows in one operation;
 *   C4. the fee budget and who chooses the fee, and a grant without a budget
 *       drained through fees by a self-chosen beneficiary;
 *   C5. the session key asked to sign for the account (ERC-1271);
 *   C6. revocation by user operation and by a direct owner transaction;
 *   C7. a grant with no argument rules and no fee budget, and the longest
 *       expiry the engine's ERC-7715 mapping accepts.
 *
 * Technique: the one of scripts/testnet/subscription-keeper.mjs `dry-run`.
 * Every on-chain step is an eth_simulateV1 request against the real Sepolia
 * EntryPoint v0.7, Kernel v3.3, ZeroDev permission modules and Circle's
 * Sepolia USDC, for the PUBLIC test mnemonic's undeployed Kernel account, with
 * balances set by state overrides and block times set per simulated block.
 * Nothing is signed for broadcast, nothing is sent, and no bundler,
 * paymaster, faucet or other service is contacted.
 *
 * Network: only the Sepolia JSON-RPC endpoint in NODE_URL (default the
 * public, keyless publicnode endpoint), and only the read-only methods
 * eth_chainId, eth_getCode, eth_call, eth_simulateV1, eth_getStorageAt and
 * eth_getBlockByNumber (the last added in this slice, for the latest block's
 * time, gas limit and base fee). The process's global fetch is replaced by one
 * that throws.
 *
 * Keys: the owner key of the PUBLIC BIP-39 test mnemonic that
 * scripts/testnet/signature-check.mjs uses, and session keys generated in
 * memory on each run. Nothing from the project's secrets folder is read.
 *
 * x402: the two specification files are READ (never run) from the pinned
 * clone named by X402_DIR (default .local/p30/third-party/x402 under the
 * repository root, which exists only in the main checkout). Every sentence
 * the transcript quotes is checked against the file at run time; the test
 * vector is taken from the file, not from this script. Without the folder
 * those checks are skipped and say so.
 *
 * Run from the repository root after `npm run build`:
 *   node scripts/prototypes/personal-agent/payment-and-mandate.mjs
 *   node scripts/prototypes/personal-agent/payment-and-mandate.mjs --offline
 * --offline makes no network request and runs only the parts that need no
 * chain (the x402 binding and its test vector, the ERC-7715 expiry check).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { ChainRegistry, HdKeyring, evmKeyProvider, toChecksumAddress } from '../../../packages/core/dist/index.js';
import {
  ENTRYPOINT_V07,
  ERC1271_MAGIC_VALUE,
  KERNEL_PERMISSION_MODULES,
  KERNEL_PERMISSION_SIGNER_PREFIX,
  createKernelAccountSpec,
  createSessionKeyAccount,
  decodeRevertReason,
  ecrecoverMatches,
  encodeFunctionCall,
  encodeIsValidSignature,
  encodeKernelExecute,
  encodePermissionInstall,
  encodePermissionRevoke,
  generateSessionPrivateKey,
  getUserOpHash,
  grantFromErc7715Request,
  grantToErc7715Request,
  hashEip191Message,
  kernelErc1271Digest,
  kernelSessionSpec,
  packInitCode,
  packPaymasterAndData,
  packUint128Pair,
  permissionRevokeCall,
  permissionValidationId,
  predictKernelAddress,
  readKernelPermissionState,
  readSessionSigner,
  readSubscriptionState,
  selector,
  signHashForSmartAccount,
  subscriptionAllowedCall,
  toBytes,
  toEthSignedMessageHash,
  toHex,
  typedDataDigest,
  unwrapErc6492Signature,
  validateSessionKeyGrant,
  verifyKernelDeployment,
  withEthereumV,
} from '../../../packages/chains-evm/dist/index.js';

// ---------------------------------------------------------------------------
// Run configuration
// ---------------------------------------------------------------------------

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const MODE = process.argv.includes('--offline') ? 'offline' : 'live';
const NODE_URL = process.env.NODE_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com';
/** The x402 repository, cloned at a pinned commit into the main checkout's git-ignored .local folder. Read only. */
const X402_DIR = path.resolve(process.env.X402_DIR ?? path.join(REPO_ROOT, '.local', 'p30', 'third-party', 'x402'));
const X402_PINNED_COMMIT = '60254227619f7a4e9d4462db1d40e31f23f813fa';
const X402_FILES = {
  evm: path.join('specs', 'schemes', 'exact', 'scheme_exact_evm.md'),
  proof: path.join('specs', 'schemes', 'exact', 'scheme_exact_transaction_proof.md'),
};

const PUBLIC_TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const EXPECTED_ACCOUNT = '0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42';
const SEPOLIA = 11155111n;
const SEPOLIA_CAIP2 = 'eip155:11155111';
const READ_ONLY_METHODS = new Set([
  'eth_chainId',
  'eth_getCode',
  'eth_call',
  'eth_simulateV1',
  'eth_getStorageAt',
  'eth_getBlockByNumber',
]);
const EP = ENTRYPOINT_V07;
const GWEI = 1_000_000_000n;
const ETH = 10n ** 18n;
const USDC_UNIT = 1_000_000n;

/** Addresses with no known key, derived from fixed labels (as the first slice derives its payee). */
const labelAddress = (label) => toChecksumAddress(keccak_256(utf8ToBytes(label)).slice(12));
const PAYEE = labelAddress('Shiba Wallet prototype mock company payee');
const OTHER_RECIPIENT = labelAddress('Shiba Wallet prototype other recipient');
const ATTACKER = labelAddress('Shiba Wallet prototype attacker beneficiary');
const RELAYER = labelAddress('Shiba Wallet prototype relayer (any address)');
/**
 * Two tiny read-only contracts placed by state override at made-up
 * addresses, because eth_simulateV1 cannot be asked for a balance or for code
 * inside a simulated block. Both read one 32-byte address word from calldata
 * and return one word:
 *   BALANCE_READER  60 00 35 31 60 00 52 60 20 60 00 f3
 *     PUSH1 0, CALLDATALOAD, BALANCE, PUSH1 0, MSTORE, PUSH1 32, PUSH1 0, RETURN
 *   CODESIZE_READER 60 00 35 3b 60 00 52 60 20 60 00 f3
 *     the same with EXTCODESIZE in place of BALANCE.
 */
const BALANCE_READER = labelAddress('Shiba Wallet prototype balance reader');
const CODESIZE_READER = labelAddress('Shiba Wallet prototype code size reader');
const BALANCE_READER_CODE = '0x6000353160005260206000f3';
const CODESIZE_READER_CODE = '0x6000353b60005260206000f3';

// ---------------------------------------------------------------------------
// Transcript and results (the first slice's conventions)
// ---------------------------------------------------------------------------

const results = {
  prototype: 'personal-agent payment and mandate (shapes B and C)',
  mode: MODE,
  startedAt: new Date().toISOString(),
  node: MODE === 'live' ? new URL(NODE_URL).host : null,
  steps: [],
  checks: [],
  simulations: [],
  rpc: [],
  quotes: [],
  measurements: {},
  findings: [],
};
let failures = 0;
let currentStep = null;

function out(text = '') {
  console.log(text);
}
function step(number, title) {
  currentStep = { number, title, notes: [] };
  results.steps.push(currentStep);
  out('');
  out(`${number}. ${title}`);
  out('='.repeat(Math.min(100, `${number}. ${title}`.length)));
}
function sub(number, title) {
  out('');
  out(`${number} ${title}`);
}
function note(text, data) {
  out(`   ${text}`);
  currentStep?.notes.push(data === undefined ? text : { text, data });
}
function expect(id, description, ok, observed = '') {
  results.checks.push({ id, step: currentStep?.number, description, ok: Boolean(ok), observed });
  out(`   ${ok ? 'AS EXPECTED' : 'UNEXPECTED '}  [${id}] ${description}${observed ? ` -- ${observed}` : ''}`);
  if (!ok) failures += 1;
}
const ms = (start) => Math.round((performance.now() - start) * 10) / 10;
const hx = (n) => `0x${BigInt(n).toString(16)}`;
const fmtGas = (n) => BigInt(n).toLocaleString('en-US');
function fmtUnits(value, decimals) {
  const v = BigInt(value);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const scale = 10n ** BigInt(decimals);
  const frac = (abs % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${abs / scale}${frac ? `.${frac}` : ''}`;
}
const usdc = (v) => `${fmtUnits(v, 6)} USDC`;
const eth = (v) => `${fmtUnits(v, 18)} ETH`;
const word = (n) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;

// ---------------------------------------------------------------------------
// Network guard: nothing but read-only JSON-RPC to NODE_URL, and only in live mode
// ---------------------------------------------------------------------------

const platformFetch = globalThis.fetch;
globalThis.fetch = () => {
  throw new Error('The global fetch is disabled in this prototype.');
};

async function rpcFetch(url, init) {
  if (MODE === 'offline') throw new Error('offline mode: no network request is allowed');
  if (String(url) !== NODE_URL) throw new Error(`refused: only the configured Sepolia node may be contacted, not ${url}`);
  const body = JSON.parse(String(init?.body ?? '{}'));
  if (!READ_ONLY_METHODS.has(body.method)) throw new Error(`refused: ${body.method} is not one of the read-only methods`);
  return platformFetch(url, { ...init, signal: AbortSignal.timeout(180_000) });
}

/** One JSON-RPC exchange; returns the whole body so that error data is kept. */
async function rawRpc(method, params, who = 'script') {
  const start = performance.now();
  const requestBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  let body;
  try {
    const response = await rpcFetch(NODE_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: requestBody });
    const text = await response.text();
    try {
      body = JSON.parse(text);
    } catch {
      body = { error: { code: `HTTP ${response.status}`, message: text.slice(0, 300) } };
    }
  } catch (error) {
    body = { error: { code: 'transport', message: error.message } };
  }
  results.rpc.push({ who, method, ms: ms(start), requestBytes: requestBody.length, ok: body.error === undefined });
  return body;
}

/** A JsonRpcTransport for the engine's functions: throws on an error, keeping its data. */
const liveNode = async (method, params) => {
  const body = await rawRpc(method, params, 'engine');
  if (body.error) {
    const error = new Error(`RPC error ${body.error.code}: ${body.error.message} (${method})`);
    error.code = body.error.code;
    error.data = body.error.data;
    throw error;
  }
  return body.result;
};

// ---------------------------------------------------------------------------
// Revert decoding
// ---------------------------------------------------------------------------

const topicOf = (signature) => toHex(keccak_256(utf8ToBytes(signature)));
const USER_OPERATION_EVENT = topicOf('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)');
const USER_OPERATION_REVERT_REASON = topicOf('UserOperationRevertReason(bytes32,address,uint256,bytes)');
const TRANSFER_EVENT = topicOf('Transfer(address,address,uint256)');
/**
 * Candidate error signatures. A revert is named only when its 4-byte selector
 * equals keccak256 of one of these strings, so a wrong candidate can never
 * produce a wrong name, only no name. Sources of the candidates: the keeper's
 * dry run (EntryPoint, CallPolicy v0.0.4, Kernel v3.3) and names guessed from
 * Kernel's behaviour; the transcript says "selector matches" either way.
 */
const ERROR_CANDIDATES = [
  'FailedOp(uint256,string)',
  'FailedOpWithRevert(uint256,string,bytes)',
  'PostOpReverted(bytes)',
  'SignatureValidationFailed(address)',
  'InvalidCallType()',
  'InvalidCallData()',
  'CallViolatesParamRule()',
  'CallViolatesValueRule()',
  'InvalidValidator()',
  'InvalidNonce()',
  'PolicyFailed(uint256)',
  'SignerPrefixNotPresent()',
  'PermissionNotAlllowedForUserOp()',
  'PermissionNotAlllowedForSignature()',
  'PermissionNotAllowedForSignature()',
  'InvalidValidationType()',
  'InvalidCaller()',
  'InvalidSelector()',
  'EnableNotApproved()',
  'PermissionDataLengthMismatch()',
  'InvalidMode()',
  'NotSupportedCallType()',
  'ExecutionReverted()',
];
const KNOWN_ERRORS = Object.fromEntries(ERROR_CANDIDATES.map((s) => [topicOf(s).slice(0, 10), s]));
const MODULE_NAMES = Object.fromEntries(Object.entries(KERNEL_PERMISSION_MODULES).map(([name, address]) => [address.toLowerCase(), name]));

function describeRevert(data, policyNames = []) {
  if (typeof data !== 'string' || data === '0x' || data.length < 10) return data === '0x' ? 'revert without data' : `revert data ${data ?? '(none)'}`;
  const sel = data.slice(0, 10).toLowerCase();
  const name = KNOWN_ERRORS[sel];
  if (!name) {
    const generic = decodeRevertReason(data);
    return generic.startsWith('reverted with custom error') ? `unknown error selector ${sel}` : generic;
  }
  const body = data.slice(10);
  const w = (i) => body.slice(i * 64, i * 64 + 64);
  if (name === 'PolicyFailed(uint256)') {
    const i = Number(BigInt(`0x${w(0)}`));
    return `PolicyFailed(${i}) = ${policyNames[i] ?? `policy ${i}`}`;
  }
  if (!name.startsWith('FailedOp')) return name.replace('()', '');
  const strOffset = Number(BigInt(`0x${w(1)}`)) / 32;
  const strLen = Number(BigInt(`0x${w(strOffset)}`));
  const reason = Buffer.from(body.slice((strOffset + 1) * 64, (strOffset + 1) * 64 + strLen * 2), 'hex').toString();
  let inner = '';
  if (name.startsWith('FailedOpWithRevert')) {
    const bOffset = Number(BigInt(`0x${w(2)}`)) / 32;
    const bLen = Number(BigInt(`0x${w(bOffset)}`));
    const innerData = `0x${body.slice((bOffset + 1) * 64, (bOffset + 1) * 64 + bLen * 2)}`;
    inner = ` -> ${describeRevert(innerData, policyNames)}`;
  }
  return `${name.split('(')[0]}("${reason}")${inner}`;
}

// ---------------------------------------------------------------------------
// Simulation machinery
// ---------------------------------------------------------------------------

let BASE_FEE = 0n;
let BLOCK_GAS_LIMIT = 30_000_000n;
let LATEST_TIME = 0;

function encodeHandleOps(op, beneficiary) {
  const packed = {
    kind: 'tuple',
    items: [
      { kind: 'address', value: op.sender },
      { kind: 'uint256', value: op.nonce },
      { kind: 'bytes', value: packInitCode(op) },
      { kind: 'bytes', value: op.callData },
      { kind: 'fixedBytes', value: packUint128Pair(op.verificationGasLimit, op.callGasLimit) },
      { kind: 'uint256', value: op.preVerificationGas },
      { kind: 'fixedBytes', value: packUint128Pair(op.maxPriorityFeePerGas, op.maxFeePerGas) },
      { kind: 'bytes', value: packPaymasterAndData(op) },
      { kind: 'bytes', value: op.signature },
    ],
  };
  return encodeFunctionCall('handleOps((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes)[],address)', [
    { kind: 'array', items: [packed] },
    { kind: 'address', value: beneficiary },
  ]);
}

/** A handleOps call, by RELAYER (an arbitrary address, not a bundler) unless `from` says otherwise. */
function handleOpsCall(op, { from = RELAYER, beneficiary = from, gas, label } = {}) {
  // Outer gas: the operation's declared gas, the transaction's intrinsic calldata gas (EIP-2028 rates; a large batch's
  // calldata costs millions), and 2,000,000 for EntryPoint itself, capped at the block gas limit.
  const data = toHex(encodeHandleOps(op, beneficiary));
  const declared = op.verificationGasLimit + op.callGasLimit + op.preVerificationGas + calldataGas(data);
  const outer = gas ?? (declared + 2_000_000n > BLOCK_GAS_LIMIT ? BLOCK_GAS_LIMIT : declared + 2_000_000n);
  return {
    label,
    from,
    to: EP,
    data,
    gas: outer,
    op,
    opHash: toHex(getUserOpHash(op, EP, SEPOLIA)),
    beneficiary,
  };
}
const readCall = (to, data, label) => ({ label, from: RELAYER, to, data: typeof data === 'string' ? data : toHex(data) });
const usdcBalanceCall = (holder, label = `USDC balanceOf ${holder}`) =>
  readCall(USDC_ADDRESS, encodeFunctionCall('balanceOf(address)', [{ kind: 'address', value: holder }]), label);
const ethBalanceCall = (holder, label = `ETH balance of ${holder}`) =>
  readCall(BALANCE_READER, encodeFunctionCall('read(address)', [{ kind: 'address', value: holder }]).slice(4), label);
const codeSizeCall = (holder, label = `code size of ${holder}`) =>
  readCall(CODESIZE_READER, encodeFunctionCall('read(address)', [{ kind: 'address', value: holder }]).slice(4), label);
const depositCall = (holder, label = `EntryPoint deposit of ${holder}`) =>
  readCall(EP, encodeFunctionCall('balanceOf(address)', [{ kind: 'address', value: holder }]), label);

/** FiatTokenV2_2 keeps balances in the mapping at slot 9, as the keeper's dry run uses (checked by balanceOf below). */
const usdcBalanceSlot = (holder) =>
  toHex(keccak_256(toBytes(`0x${holder.slice(2).toLowerCase().padStart(64, '0')}${'9'.padStart(64, '0')}`)));

function baseOverrides({ usdcBalance = 10_000n * USDC_UNIT, accountEth = 10n * ETH } = {}) {
  return {
    [ACCOUNT]: { balance: hx(accountEth) },
    [RELAYER]: { balance: hx(100n * ETH) },
    [owner.address]: { balance: hx(1n * ETH) },
    [USDC_ADDRESS]: { stateDiff: { [usdcBalanceSlot(ACCOUNT)]: word(usdcBalance) } },
    [BALANCE_READER]: { code: BALANCE_READER_CODE },
    [CODESIZE_READER]: { code: CODESIZE_READER_CODE },
  };
}

/**
 * Runs one eth_simulateV1 request. Each block: { time, calls, overrides? }.
 * Every block's base fee is set to the latest real block's base fee, so that
 * EntryPoint's gas price, min(maxFeePerGas, maxPriorityFeePerGas + basefee),
 * is computed as on the chain today. Returns per-block, per-call readings.
 */
async function simulate(label, blocks) {
  const payload = {
    blockStateCalls: blocks.map((b) => ({
      blockOverrides: { time: hx(b.time), baseFeePerGas: hx(BASE_FEE) },
      ...(b.overrides ? { stateOverrides: b.overrides } : {}),
      calls: b.calls.map((c) => ({
        from: c.from ?? RELAYER,
        to: c.to,
        data: c.data,
        ...(c.value !== undefined ? { value: hx(c.value) } : {}),
        ...(c.gas !== undefined ? { gas: hx(c.gas) } : {}),
      })),
    })),
  };
  const start = performance.now();
  const body = await rawRpc('eth_simulateV1', [payload, 'latest'], `simulation: ${label}`);
  const record = { label, blocks: blocks.length, calls: blocks.reduce((s, b) => s + b.calls.length, 0), ms: ms(start), requestBytes: JSON.stringify(payload).length };
  results.simulations.push(record);
  if (body.error) {
    record.error = body.error;
    return { error: body.error, record };
  }
  const readings = body.result.map((blockResult, i) => ({
    gasLimit: BigInt(blockResult.gasLimit),
    gasUsed: BigInt(blockResult.gasUsed),
    baseFee: BigInt(blockResult.baseFeePerGas ?? 0),
    time: Number(BigInt(blockResult.timestamp)),
    calls: blockResult.calls.map((c, j) => interpretCall(c, blocks[i].calls[j])),
  }));
  return { blocks: readings, record };
}

function interpretCall(c, request) {
  const r = {
    label: request.label,
    status: c.status,
    ok: c.status === '0x1',
    gasUsed: BigInt(c.gasUsed ?? 0),
    returnData: c.returnData,
    logs: c.logs ?? [],
  };
  if (!r.ok) {
    r.revertData = typeof c.error?.data === 'string' ? c.error.data : c.returnData;
    r.errorMessage = c.error?.message;
  }
  if (request.opHash) {
    const ev = r.logs.find((l) => l.topics?.[0]?.toLowerCase() === USER_OPERATION_EVENT && l.topics[1]?.toLowerCase() === request.opHash.toLowerCase());
    if (ev) {
      const words = ev.data.slice(2).match(/.{64}/g).map((x) => BigInt(`0x${x}`));
      r.userOp = { success: words[1] === 1n, actualGasCost: words[2], actualGasUsed: words[3] };
    }
    const reason = r.logs.find((l) => l.topics?.[0]?.toLowerCase() === USER_OPERATION_REVERT_REASON && l.topics[1]?.toLowerCase() === request.opHash.toLowerCase());
    if (reason) {
      const body = reason.data.slice(2);
      const len = Number(BigInt(`0x${body.slice(128, 192)}`));
      r.userOp.revertReason = `0x${body.slice(192, 192 + len * 2)}`;
    }
  }
  r.usdcTransfers = r.logs
    .filter((l) => l.address?.toLowerCase() === USDC_ADDRESS?.toLowerCase() && l.topics?.[0]?.toLowerCase() === TRANSFER_EVENT)
    .map((l) => ({
      from: toChecksumAddress(toBytes(l.topics[1]).slice(12)),
      to: toChecksumAddress(toBytes(l.topics[2]).slice(12)),
      value: BigInt(l.data),
      log: l,
    }));
  return r;
}

/** The value of a read call (one uint256 word). */
const valueOf = (r) => (r.ok && r.returnData && r.returnData !== '0x' ? BigInt(r.returnData.slice(0, 66)) : null);

/** One line for a handleOps result: included or refused, the decoded reason, gas. */
function opOutcome(r, policyNames = []) {
  if (!r.ok) return { accepted: false, text: `handleOps reverted: ${describeRevert(r.revertData, policyNames)}; nothing included` };
  if (!r.userOp) return { accepted: false, text: 'handleOps succeeded but no UserOperationEvent for this operation was found' };
  if (!r.userOp.success) {
    const why = r.userOp.revertReason ? describeRevert(r.userOp.revertReason, policyNames) : 'no revert reason logged';
    return { accepted: false, included: true, text: `included, but its execution FAILED (${why}); fees were charged; gas used ${fmtGas(r.gasUsed)}` };
  }
  return {
    accepted: true,
    included: true,
    text: `included and executed; transaction gas used ${fmtGas(r.gasUsed)}; UserOperationEvent actualGasUsed ${fmtGas(r.userOp.actualGasUsed)}, actualGasCost ${r.userOp.actualGasCost} wei`,
  };
}

/**
 * A JsonRpcTransport that answers eth_call on top of a simulated prefix: it
 * simulates the prefix blocks plus one more block holding the call, and
 * returns that call's result. This lets the engine's own readers
 * (readKernelPermissionState, readSessionSigner, readSubscriptionState) read
 * simulated state, at the cost of one simulation per call.
 */
function simulatedNode(prefixBlocks, label) {
  const lastTime = prefixBlocks[prefixBlocks.length - 1].time;
  return async (method, params) => {
    if (method !== 'eth_call') throw new Error(`simulatedNode answers eth_call only, not ${method}`);
    const tx = params[0];
    const sim = await simulate(`${label}: read`, [...prefixBlocks, { time: lastTime + 1, calls: [readCall(tx.to, tx.data, 'read')] }]);
    if (sim.error) throw new Error(`simulation refused: ${sim.error.message}`);
    const r = sim.blocks[sim.blocks.length - 1].calls[0];
    if (!r.ok) {
      const error = new Error(`execution reverted (simulated read): ${describeRevert(r.revertData)}`);
      error.data = r.revertData;
      throw error;
    }
    return r.returnData;
  };
}

// ---------------------------------------------------------------------------
// Canonical JSON (RFC 8785 in manner) and the x402 transaction-proof binding
// ---------------------------------------------------------------------------

/**
 * Canonical JSON in the manner of RFC 8785: object members sorted by name
 * (JavaScript's default sort, by UTF-16 code units), no whitespace, strings
 * and finite numbers as ECMAScript's JSON.stringify writes them. The same
 * function as the first slice's; here it is checked against x402's own two
 * test vectors (step 2). Lone surrogates are not refused as RFC 8785 requires.
 */
function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('JSON cannot hold a non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  throw new Error(`JSON cannot hold a value of type ${typeof value}`);
}
const hexNo0x = (bytes) => toHex(bytes).slice(2);

/** The `signature`-mode binding object, values in the EVM binding's canonical encodings (lowercase hex). */
function x402Binding({ network, asset, amount, payTo, requestHash, transactionId, payer }) {
  return {
    domain: 'x402:exact:transaction-proof:1',
    network,
    asset: asset.toLowerCase(),
    amount: String(amount),
    payTo: payTo.toLowerCase(),
    requestHash: requestHash ?? '',
    transactionId: transactionId.toLowerCase(),
    payer: payer.toLowerCase(),
  };
}
const bindingBytes = (binding) => utf8ToBytes(canonicalJson(binding));

/** The `http:1` request binding: SHA-256 of the canonical request object, as 64 lowercase hex characters. */
function httpRequestHash({ method, url, body, headers = [] }) {
  const request = {
    domain: 'x402:exact:transaction-proof:http:1',
    method,
    url,
    bodyHash: hexNo0x(sha256(utf8ToBytes(body ?? ''))),
    headers,
  };
  return { request, hash: hexNo0x(sha256(utf8ToBytes(canonicalJson(request)))) };
}

// ---------------------------------------------------------------------------
// The x402 specification files: pinned folder check, quotes verified at run time
// ---------------------------------------------------------------------------

const spec = { available: false, text: {} };
function loadSpec() {
  if (!existsSync(path.join(X402_DIR, X402_FILES.evm)) || !existsSync(path.join(X402_DIR, X402_FILES.proof))) {
    note(`x402 folder not found at ${X402_DIR}: quotes are printed but not re-checked, and the test vector is skipped.`);
    return;
  }
  const head = execFileSync('git', ['-C', X402_DIR, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['-C', X402_DIR, 'status', '--porcelain'], { encoding: 'utf8' });
  note(`x402 folder: git rev-parse HEAD ${head}; git status --porcelain ${dirty === '' ? '(empty)' : 'NOT EMPTY'}`);
  if (head !== X402_PINNED_COMMIT || dirty !== '') {
    note(`The x402 folder is not at the pinned commit ${X402_PINNED_COMMIT} with a clean tree; its text is not used.`);
    return;
  }
  for (const [key, rel] of Object.entries(X402_FILES)) spec.text[key] = readFileSync(path.join(X402_DIR, rel), 'utf8');
  spec.available = true;
  note('Both specification files were read (not run, not copied); every quote below is checked against them.');
}
/** Prints a quotation and checks that it occurs verbatim in the named file. */
function quote(file, text) {
  const found = spec.available ? spec.text[file].includes(text) : null;
  results.quotes.push({ file: X402_FILES[file], text, found });
  out(`   > "${text}"`);
  out(`     (${X402_FILES[file]}${found === null ? ', not re-checked: folder absent' : found ? ', found verbatim' : ', NOT FOUND in the file'})`);
  if (found === false) expect(`quote.${results.quotes.length}`, 'the quotation occurs verbatim in the pinned file', false, text);
}

// ---------------------------------------------------------------------------
// Step 0: run conditions
// ---------------------------------------------------------------------------

step(0, 'Run conditions');
note(`Mode: ${MODE === 'live' ? 'LIVE (read-only Sepolia JSON-RPC; every on-chain step is an eth_simulateV1 request)' : 'OFFLINE (no network; only the parts that need no chain)'}`);
if (MODE === 'live') note(`Sepolia node: ${new URL(NODE_URL).host} (path not printed)`);
note(`Node.js ${process.version}`);
loadSpec();

const { KNOWN_TEST_NETWORK_TOKENS } = await import(pathToFileURL(path.join(REPO_ROOT, 'app', 'src', 'wallet', 'tokens.ts')).href);
const { defaultFeeBudgetWei, SUBSCRIPTION_PULL_GAS_ALLOWANCE } = await import(
  pathToFileURL(path.join(REPO_ROOT, 'app', 'src', 'wallet', 'subscriptions.ts')).href
);
const SEPOLIA_TOKENS = KNOWN_TEST_NETWORK_TOKENS[SEPOLIA_CAIP2] ?? [];
const USDC = SEPOLIA_TOKENS.find((t) => t.symbol === 'USDC');
const OTHER_TOKEN = SEPOLIA_TOKENS.find((t) => t.symbol !== 'USDC' && t.assetId?.reference?.startsWith('0x'));
if (!USDC || !OTHER_TOKEN) {
  out('   REFUSED: the wallet token list (app/src/wallet/tokens.ts) lacks USDC or a second token for Ethereum Sepolia.');
  process.exit(2);
}
const USDC_ADDRESS = USDC.assetId.reference;
note(`Tokens from the wallet's own list (app/src/wallet/tokens.ts): ${USDC.symbol} ${USDC_ADDRESS} (${USDC.decimals} decimals); "another token" ${OTHER_TOKEN.symbol} ${OTHER_TOKEN.assetId.reference}`);
note(`Payee (no known key, as in the first slice): ${PAYEE}`);
note(`Other recipient ${OTHER_RECIPIENT}; attacker's beneficiary ${ATTACKER}; relayer (any address that calls handleOps) ${RELAYER}`);

const registry = new ChainRegistry();
registry.register(evmKeyProvider);
const owner = HdKeyring.fromMnemonic(PUBLIC_TEST_MNEMONIC, registry).getAccount('eip155:1');
const kernelSpec = createKernelAccountSpec({ node: MODE === 'live' ? liveNode : async () => { throw new Error('offline'); } });
let ACCOUNT = predictKernelAddress(owner.address);
let factoryArgs = await kernelSpec.getFactoryArgs(owner);
note(`Owner (public test mnemonic, index 0): ${owner.address}; Kernel v3.3 account (local CREATE2 prediction): ${ACCOUNT}`);
expect('0.account', 'the account is the one the first slice and signature-check.mjs pin', ACCOUNT === EXPECTED_ACCOUNT, ACCOUNT);

if (MODE === 'live') {
  const chainId = BigInt(await liveNode('eth_chainId', []));
  expect('0.node', 'the node is Ethereum Sepolia', chainId === SEPOLIA, `eth_chainId ${chainId}`);
  if (chainId !== SEPOLIA) process.exit(2);
  const deployment = await verifyKernelDeployment(liveNode);
  note(`verifyKernelDeployment: implementation ${deployment.implementation}, EntryPoint ${deployment.entryPoint}, ${deployment.accountId}`);
  const fromFactory = await kernelSpec.getAddress(owner);
  expect('0.factory', 'the factory\'s getAddress equals the local prediction', fromFactory === ACCOUNT, fromFactory);
  const code = await liveNode('eth_getCode', [ACCOUNT, 'latest']);
  expect('0.undeployed', 'the account has no code on Sepolia (every deployment below is simulated)', code === '0x', `eth_getCode ${code}`);
  const latest = await liveNode('eth_getBlockByNumber', ['latest', false]);
  BASE_FEE = BigInt(latest.baseFeePerGas);
  BLOCK_GAS_LIMIT = BigInt(latest.gasLimit);
  LATEST_TIME = Number(BigInt(latest.timestamp));
  results.measurements.latestBlock = { number: Number(BigInt(latest.number)), time: LATEST_TIME, gasLimit: BLOCK_GAS_LIMIT, baseFee: BASE_FEE };
  note(`Latest block ${BigInt(latest.number)}: time ${LATEST_TIME} (${new Date(LATEST_TIME * 1000).toISOString()}), gas limit ${fmtGas(BLOCK_GAS_LIMIT)}, base fee ${BASE_FEE} wei`);
  note('Every simulated block below carries that base fee; block times are set per block, starting 30 minutes after the latest');
  note('block (eth_simulateV1 builds on the latest block at the time of each request, and its time must be earlier than the first');
  note('simulated block\'s; a 12-second lead was overtaken by new blocks in a first run).');
}

const T0 = LATEST_TIME + 1800;

// Root (owner-signed) user operations: the keeper's dry-run limits.
const ROOT_GAS = {
  callGasLimit: 10_000_000n,
  verificationGasLimit: 1_500_000n,
  preVerificationGas: 100_000n,
  maxFeePerGas: 2n * GWEI,
  maxPriorityFeePerGas: 1n * GWEI,
};
function rootOp(seq, calls, { deploy = false } = {}) {
  const op = {
    sender: ACCOUNT,
    nonce: BigInt(seq),
    ...(deploy ? factoryArgs : {}),
    callData: encodeKernelExecute(calls),
    ...ROOT_GAS,
    signature: new Uint8Array(0),
  };
  op.signature = kernelSpec.signUserOpHash(owner, getUserOpHash(op, EP, SEPOLIA));
  return op;
}
const transferCall = (to, amount, token = USDC_ADDRESS) => ({
  to: token,
  value: 0n,
  data: encodeFunctionCall('transfer(address,uint256)', [
    { kind: 'address', value: to },
    { kind: 'uint256', value: amount },
  ]),
});

// ===========================================================================
// PART B: the wallet pays for an approved operation
// ===========================================================================

const PAYMENT = 1_500_000n; // 1.5 USDC, the first slice's operation amount
const PAYMENT_TERMS = { chain_id: SEPOLIA_CAIP2, token: USDC_ADDRESS, amount: PAYMENT.toString(), payee: PAYEE };
const MOCK_REQUEST = {
  method: 'POST',
  url: 'https://api.example.com/v1/purchases',
  body: JSON.stringify({ ref: 'p30c-1', item: 'Test item TI-1', quantity: 1 }),
};

step(1, 'B1. A plain payment by the smart account (one owner-signed user operation: deploy and pay)');
note(`Payment terms of the mock operation: ${JSON.stringify(PAYMENT_TERMS)}`);
let simB = null;
const bOps = {};
const bSig = {};
let bindingInfo = null;
if (MODE === 'offline') {
  note('Offline: skipped (needs eth_simulateV1).');
} else {
  bOps.pay1 = rootOp(0, [transferCall(PAYEE, PAYMENT)], { deploy: true });
  bOps.pay2 = rootOp(1, [transferCall(PAYEE, PAYMENT)]);
}

// The x402 binding for B2 is built before the simulation so that the
// signature check can sit in a simulated block after the deployment.
function prepareBinding() {
  const { request, hash: requestHash } = httpRequestHash({ method: MOCK_REQUEST.method, url: MOCK_REQUEST.url, body: MOCK_REQUEST.body });
  const transactionId = toHex(getUserOpHash(bOps.pay1, EP, SEPOLIA));
  const binding = x402Binding({
    network: SEPOLIA_CAIP2,
    asset: USDC_ADDRESS,
    amount: PAYMENT,
    payTo: PAYEE,
    requestHash,
    transactionId,
    payer: ACCOUNT,
  });
  const bytes = bindingBytes(binding);
  const hash = hashEip191Message(bytes);
  const signature = kernelSpec.signErc1271(owner, hash, { chainId: SEPOLIA, account: ACCOUNT });
  const tampered = x402Binding({ network: SEPOLIA_CAIP2, asset: USDC_ADDRESS, amount: PAYMENT * 10n, payTo: PAYEE, requestHash, transactionId, payer: ACCOUNT });
  const tamperedHash = hashEip191Message(bindingBytes(tampered));
  return { request, requestHash, transactionId, binding, bytes, hash, signature, tamperedHash };
}

// B3's typed data: ERC-3009 TransferWithAuthorization for Sepolia USDC.
const TWA_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
};
const TWA_BYTES = 'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)';
const TWA_VRS = 'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)';
let usdcDomain = null;
function twaDigest(message) {
  return typedDataDigest(usdcDomain, TWA_TYPES, 'TransferWithAuthorization', message);
}
function twaArgs(m) {
  return [
    { kind: 'address', value: m.from },
    { kind: 'address', value: m.to },
    { kind: 'uint256', value: BigInt(m.value) },
    { kind: 'uint256', value: BigInt(m.validAfter) },
    { kind: 'uint256', value: BigInt(m.validBefore) },
    { kind: 'fixedBytes', value: toBytes(m.nonce) },
  ];
}
const twaBytesCall = (m, signature, label) =>
  readCall(USDC_ADDRESS, encodeFunctionCall(TWA_BYTES, [...twaArgs(m), { kind: 'bytes', value: signature }]), label);
function twaVrsCall(m, sig65, label) {
  return readCall(
    USDC_ADDRESS,
    encodeFunctionCall(TWA_VRS, [
      ...twaArgs(m),
      { kind: 'uint256', value: BigInt(sig65[64]) },
      { kind: 'fixedBytes', value: sig65.slice(0, 32) },
      { kind: 'fixedBytes', value: sig65.slice(32, 64) },
    ]),
    label,
  );
}

if (MODE === 'live') {
  // USDC's EIP-712 domain, read from the token and checked against its DOMAIN_SEPARATOR().
  const readString = async (signature) => {
    const data = toBytes(await liveNode('eth_call', [{ to: USDC_ADDRESS, data: toHex(selector(signature)) }, 'latest']));
    const length = Number(BigInt(toHex(data.slice(32, 64))));
    return new TextDecoder().decode(data.slice(64, 64 + length));
  };
  usdcDomain = { name: await readString('name()'), version: await readString('version()'), chainId: SEPOLIA, verifyingContract: USDC_ADDRESS };
  const onChainSeparator = await liveNode('eth_call', [{ to: USDC_ADDRESS, data: toHex(selector('DOMAIN_SEPARATOR()')) }, 'latest']);
  const { domainSeparator } = await import('../../../packages/chains-evm/dist/index.js');
  bSig.domainOk = toHex(domainSeparator(usdcDomain)) === onChainSeparator;

  bindingInfo = prepareBinding();
  const validBefore = T0 + 3600;
  const nonceOf = (label) => toHex(keccak_256(utf8ToBytes(`p30c ${label}`)));
  bSig.twaPayee = { from: ACCOUNT, to: PAYEE, value: PAYMENT.toString(), validAfter: '0', validBefore: String(validBefore), nonce: nonceOf('twa payee') };
  bSig.twaWrapped = { ...bSig.twaPayee, nonce: nonceOf('twa wrapped') };
  bSig.twaVrs = { ...bSig.twaPayee, nonce: nonceOf('twa vrs') };
  bSig.twaHostile = { ...bSig.twaPayee, to: ATTACKER, value: (9_000n * USDC_UNIT).toString(), nonce: nonceOf('twa hostile') };
  // What the wallet's engine hands a dApp for eth_signTypedData_v4 on this smart account today: the
  // account has no code on the real chain, so signHashForSmartAccount wraps the signature per ERC-6492.
  for (const key of ['twaPayee', 'twaWrapped', 'twaHostile']) {
    const digest = twaDigest(bSig[key]);
    const signed = await signHashForSmartAccount(kernelSpec, owner, digest, { chainId: SEPOLIA, node: liveNode });
    bSig[`${key}Sig`] = signed;
    bSig[`${key}Inner`] = unwrapErc6492Signature(signed.signature).signature;
  }
  // The deployed-form signature for the same digest (what signHashForSmartAccount returns once the account has code).
  bSig.deployedForm = kernelSpec.signErc1271(owner, twaDigest(bSig.twaPayee), { chainId: SEPOLIA, account: ACCOUNT });
  // The owner's raw ECDSA signature over the token's digest, for the v, r, s form.
  bSig.ownerRaw = withEthereumV(owner.sign(twaDigest(bSig.twaVrs)));

  const blocks = [
    {
      time: T0,
      overrides: baseOverrides(),
      calls: [
        usdcBalanceCall(ACCOUNT, 'account USDC before (override check)'),
        handleOpsCall(bOps.pay1, { label: 'B1 deploy + pay 1.5 USDC' }),
        usdcBalanceCall(PAYEE, 'payee USDC after B1'),
        codeSizeCall(ACCOUNT, 'account code size after B1'),
      ],
    },
    {
      time: T0 + 12,
      calls: [
        readCall(ACCOUNT, encodeIsValidSignature(bindingInfo.hash, bindingInfo.signature), 'B2 isValidSignature(binding hash, account signature)'),
        readCall(ACCOUNT, encodeIsValidSignature(bindingInfo.tamperedHash, bindingInfo.signature), 'B2 isValidSignature(tampered binding hash, same signature)'),
      ],
    },
    {
      time: T0 + 24,
      calls: [handleOpsCall(bOps.pay2, { label: 'B4 the same payment again' }), usdcBalanceCall(PAYEE, 'payee USDC after B4')],
    },
    {
      time: T0 + 36,
      calls: [
        usdcBalanceCall(PAYEE, 'payee USDC before B3'),
        twaBytesCall(bSig.twaPayee, bSig.twaPayeeInner, 'B3a bytes form, Kernel validator-prefixed signature (unwrapped from the wallet\'s ERC-6492 answer)'),
        usdcBalanceCall(PAYEE, 'payee USDC after B3a'),
        twaBytesCall(bSig.twaPayee, bSig.twaPayeeInner, 'B3b the same authorization again (replay)'),
        twaBytesCall(bSig.twaWrapped, bSig.twaWrappedSig.signature, 'B3c bytes form, the ERC-6492-wrapped signature, account now deployed'),
        twaVrsCall(bSig.twaVrs, bSig.ownerRaw, 'B3d v, r, s form, the owner key\'s raw signature over the token digest'),
        usdcBalanceCall(ATTACKER, 'attacker USDC before B3e'),
        twaBytesCall(bSig.twaHostile, bSig.twaHostileInner, 'B3e hostile: 9,000 USDC to an attacker, signed as "typed data"'),
        usdcBalanceCall(ATTACKER, 'attacker USDC after B3e'),
        usdcBalanceCall(ACCOUNT, 'account USDC after B3'),
      ],
    },
  ];
  simB = await simulate('B main', blocks);
  if (simB.error) note(`The node refused the simulation: ${JSON.stringify(simB.error)}`);
}

if (simB && !simB.error) {
  const [b0, b1, b2, b3] = simB.blocks;
  const seeded = valueOf(b0.calls[0]);
  expect('1.override', 'the USDC balance override took effect (balanceOf inside the simulation)', seeded === 10_000n * USDC_UNIT, usdc(seeded ?? 0n));
  const r = b0.calls[1];
  const o = opOutcome(r);
  note(`Simulated: EntryPoint.handleOps([op], beneficiary) called by ${RELAYER} (any address), op = deploy (initCode: meta factory ${factoryArgs.factory}) + execute(transfer(payee, 1.5 USDC)), signed by the owner key.`);
  note(`Result: ${o.text}`);
  expect('1.accepted', 'B1: the deploy-and-pay operation is included and executes', o.accepted);
  expect('1.code', 'the account has code after B1 (EXTCODESIZE inside the simulation)', (valueOf(b0.calls[3]) ?? 0n) > 0n, `${valueOf(b0.calls[3])} bytes`);
  const t = r.usdcTransfers.filter((x) => x.to === PAYEE);
  expect('1.log', 'exactly one USDC Transfer log to the payee, from the account, of 1.5 USDC', t.length === 1 && t[0].from === ACCOUNT && t[0].value === PAYMENT, t.map((x) => `${x.from} -> ${x.to} ${usdc(x.value)}`).join('; '));
  if (t[0]) {
    note('The log a company would look for (as the simulation returned it):');
    note(`   emitted by (address): ${t[0].log.address}  <- must equal the token the company asked for`);
    note(`   topics[0]: ${t[0].log.topics[0]}  <- keccak256("Transfer(address,address,uint256)")`);
    note(`   topics[1]: ${t[0].log.topics[1]}  <- from: the smart account`);
    note(`   topics[2]: ${t[0].log.topics[2]}  <- to: the payee`);
    note(`   data:      ${t[0].log.data}  <- value: ${usdc(t[0].value)}`);
    results.measurements.b1TransferLog = { address: t[0].log.address, topics: t[0].log.topics, data: t[0].log.data };
  }
  note(`Other USDC logs in the same transaction: ${r.usdcTransfers.length - t.length}; logs from other addresses: ${r.logs.length - r.usdcTransfers.length} (EntryPoint events, Kernel events, and this node's own pseudo-logs for ETH movements)`);
  note('What a company needs to read it: (1) the BUNDLE transaction\'s hash, which only exists after a bundler includes the operation');
  note('    (eth_getUserOperationReceipt on a bundler, or the UserOperationEvent, maps the user operation hash to it); then');
  note('    eth_getTransactionReceipt(txHash) and the log above, matched on address = token, topics[2] = its payee, value >= amount,');
  note('    topics[1] = the payer if it binds a payer; or, without a hash, eth_getLogs over a block range with address = token and');
  note('    topics = [Transfer, null, payee]. Nothing in the log names the operation or its revision: a transfer carries no reference.');
  note(`    The receipt's top-level "from" would be the bundler, and its "to" the EntryPoint ${EP}, not the account.`);
  results.measurements.b1 = { gasUsed: r.gasUsed, userOp: r.userOp };
}

step(2, 'B2. x402 "transaction-proof", signature mode: what the payer signs, and the smart account doing it');
sub('2.1', 'What the specification requires (quoted from the pinned files)');
quote('proof', 'The binding object is a JSON object with exactly these members, all strings:');
note('   Members (from the same table): domain "x402:exact:transaction-proof:1", network (CAIP-2), asset, amount (decimal string');
note('   of atomic units), payTo, requestHash (64 lowercase hex characters, or "" without a request binding), transactionId, payer.');
quote('proof', 'The binding bytes are `UTF8(JCS(binding))`');
quote('proof', 'with no byte-order mark or trailing newline');
quote('evm', 'Wire values MAY use EIP-55 checksum casing. Implementations MUST lowercase them for binding objects and consumption keys.');
quote('evm', '32-byte transaction hash as `0x`-prefixed lowercase hex.');
quote('evm', 'Uses EIP-191 `personal_sign` as defined in [Signature](#signature).');
quote('evm', '`ecrecover` over the EIP-191 message hash returns `payer`, or');
quote('evm', '`isValidSignature(hash, signature)` returns `0x1626ba7e`');
quote('evm', 'ERC-6492 is not needed: the account has already sent the transfer, so it is deployed.');
quote('proof', '"signature": "<payer signature over the binding bytes>"');
note('   So: hash = keccak256("\\x19Ethereum Signed Message:\\n" + byte length + binding bytes); the payload is');
note('   { transactionId, payer, signature } and carries no type tag (the accepted entry selects the method).');

sub('2.2', 'Our canonical form and hash checked against the specification\'s own test vector (verification only; no key of the specification is used)');
if (!spec.available) {
  note('Skipped: the x402 folder is not available, so the test vector cannot be read.');
} else {
  const text = spec.text.evm;
  const bindingLine = /^\{"amount":"10000".*\}$/m.exec(text)?.[0];
  const requestLine = /^\{"bodyHash":.*\}$/m.exec(text)?.[0];
  const afterDigest = text.slice(text.indexOf('Its SHA-256 digest is the `extra.requestHash` above:'));
  const requestHashVector = /```text\n([0-9a-f]{64})\n```/.exec(afterDigest)?.[1];
  const eip191Vector = /\| EIP-191 message hash \| `(0x[0-9a-f]{64})` \|/.exec(text)?.[1];
  const signatureVector = /\| `signature` \| `(0x[0-9a-f]{130})` \|/.exec(text)?.[1];
  const ecrecoverVector = /\| `ecrecover` \| `(0x[0-9a-fA-F]{40})` \|/.exec(text)?.[1];
  const parsedOk = [bindingLine, requestLine, requestHashVector, eip191Vector, signatureVector, ecrecoverVector].every(Boolean);
  expect('2.vector.read', 'the test vector was found in scheme_exact_evm.md', parsedOk);
  if (parsedOk) {
    // Rebuild the request object with its members in another order and check the digest.
    const req = JSON.parse(requestLine);
    const reordered = { url: req.url, method: req.method, headers: req.headers, domain: req.domain, bodyHash: req.bodyHash };
    const ourRequestHash = hexNo0x(sha256(utf8ToBytes(canonicalJson(reordered))));
    expect('2.vector.request', 'our canonical form of the request object hashes to the specification\'s requestHash', ourRequestHash === requestHashVector, ourRequestHash);
    // Rebuild the binding from EIP-55 (checksummed) values, through our builder, and compare bytes.
    const v = JSON.parse(bindingLine);
    const rebuilt = x402Binding({
      network: v.network,
      asset: toChecksumAddress(toBytes(v.asset)),
      amount: v.amount,
      payTo: toChecksumAddress(toBytes(v.payTo)),
      requestHash: v.requestHash,
      transactionId: v.transactionId.toUpperCase().replace('0X', '0x'),
      payer: toChecksumAddress(toBytes(v.payer)),
    });
    const ourBytes = canonicalJson(rebuilt);
    expect('2.vector.bytes', 'our binding builder (checksummed inputs, lowercased, JCS) reproduces the specification\'s binding bytes exactly', ourBytes === bindingLine);
    const ourHash = toHex(hashEip191Message(utf8ToBytes(ourBytes)));
    expect('2.vector.hash', 'the EIP-191 message hash of those bytes equals the specification\'s', ourHash === eip191Vector, ourHash);
    const recovered = ecrecoverMatches(ecrecoverVector, toBytes(eip191Vector), toBytes(signatureVector));
    expect('2.vector.ecrecover', 'the specification\'s signature recovers, over that hash, to the specification\'s address (engine ecrecoverMatches)', recovered.valid, recovered.detail ?? ecrecoverVector);
  }
}

sub('2.3', 'The binding for our mock request, signed as the smart account, verified as a facilitator must');
if (!bindingInfo) {
  note('Offline: the binding needs the simulated operation; skipped.');
} else {
  note(`Request binding (http:1), invented mock request: ${MOCK_REQUEST.method} ${MOCK_REQUEST.url}, body ${MOCK_REQUEST.body}, no bound headers`);
  note(`   request object: ${canonicalJson(bindingInfo.request)}`);
  note(`   requestHash: ${bindingInfo.requestHash}`);
  note(`transactionId used: ${bindingInfo.transactionId}`);
  note('   This is the USER OPERATION hash of B1, standing in for the bundle transaction\'s hash, which a simulation does not have');
  note('   (nothing is broadcast, so no transaction exists). The signature check is over the binding bytes, in which the');
  note('   transaction id is only a 66-character string: any value gives a binding that the account signs and a facilitator');
  note('   checks in exactly the same way, so the stand-in does not affect steps 1 and 2 of /settle. It would fail step 3:');
  note('   a facilitator looks the id up as a transaction, and a user operation hash is not one.');
  note(`Binding bytes (${bindingInfo.bytes.length} bytes): ${new TextDecoder().decode(bindingInfo.bytes)}`);
  note(`EIP-191 message hash: ${toHex(bindingInfo.hash)}`);
  note(`Signature (the account's ERC-1271 form, deployed: 0x01 || ECDSA validator || owner signature over Kernel's wrapper): ${bindingInfo.signature.length} bytes`);
  note(`   ${toHex(bindingInfo.signature)}`);
  results.measurements.b2 = { binding: bindingInfo.binding, requestHash: bindingInfo.requestHash, hash: toHex(bindingInfo.hash), signature: toHex(bindingInfo.signature) };
  // Facilitator step 2: ecrecover first, then ERC-1271 on an account with code.
  const viaEcrecover = ecrecoverMatches(ACCOUNT, bindingInfo.hash, bindingInfo.signature);
  expect('2.ecrecover', 'facilitator check, branch 1: ecrecover over the EIP-191 hash does NOT give the payer (an 86-byte contract signature)', !viaEcrecover.valid, viaEcrecover.detail);
  const inner65 = bindingInfo.signature.slice(21);
  const ownerRecover = ecrecoverMatches(owner.address, bindingInfo.hash, inner65);
  note(`   (the inner 65 bytes alone recover over the binding hash to the owner? ${ownerRecover.valid}: they are over Kernel's wrapper, not the binding hash)`);
  if (simB && !simB.error) {
    const [b0, b1] = simB.blocks;
    const code = valueOf(b0.calls[3]);
    const magic = b1.calls[0];
    const magicValue = magic.ok ? magic.returnData.slice(0, 10) : null;
    note(`Facilitator check, branch 2, in a simulated block after B1: payer code size ${code} bytes; isValidSignature -> ${magic.ok ? magic.returnData : describeRevert(magic.revertData)}`);
    expect('2.erc1271', 'B2: the account answers isValidSignature(binding hash, signature) with 0x1626ba7e', magicValue === ERC1271_MAGIC_VALUE, magicValue ?? '');
    const bad = b1.calls[1];
    expect('2.tampered', 'the same signature over a binding with another amount is refused', !(bad.ok && bad.returnData.startsWith(ERC1271_MAGIC_VALUE)), bad.ok ? bad.returnData.slice(0, 10) : describeRevert(bad.revertData));
    // Facilitator step 3 on the simulated logs.
    const log = b0.calls[1].usdcTransfers.find((x) => x.log.address.toLowerCase() === bindingInfo.binding.asset && x.to.toLowerCase() === bindingInfo.binding.payTo);
    const step3 = Boolean(log) && log.value >= PAYMENT && log.from.toLowerCase() === bindingInfo.binding.payer;
    expect('2.transfer', 'facilitator step 3 on the SIMULATED logs: a Transfer by asset, to payTo, value >= amount, from = payer', step3, log ? `${log.from} -> ${log.to} ${usdc(log.value)}` : 'no matching log');
  }
}

sub('2.4', 'Requirements of the method that a smart account paying through a bundler has to meet, each quoted');
quote('proof', 'The method belongs to the **client-submitted (payment proof)** family of `scheme_exact.md` and MUST use the `upfront` payment flow.');
quote('proof', 'The payer commits funds before the resource server is bound to anything.');
quote('proof', 'Clients SHOULD prefer an `authorization` method when a resource offers one, and SHOULD limit `transaction-proof` to resource servers they trust with the amount at stake.');
note('   -> the wallet pays before the company has bound itself to anything; there is no return path in the specification.');
quote('proof', 'The debited account signs the binding bytes after broadcasting, proving both that the presenter controls the debited account and that the payment covers the terms.');
quote('proof', 'After broadcasting, the client SHOULD present the payload once the transaction is included.');
note('   -> two owner signatures (two device prompts): the user operation, and after inclusion the binding, which needs the');
note('      bundle transaction\'s hash; the wallet must wait for the bundler\'s receipt before it can sign the second.');
quote('evm', 'Using the log\'s `from` rather than `tx.from` ensures transfers executed by smart accounts through bundlers or relayers qualify.');
note('   -> for ERC-20 the bundler as tx.from is NOT a problem: the specification matches the Transfer log\'s from (B1 shows it is the account).');
quote('evm', 'Requiring the full ancestor path to succeed handles contracts such as ERC-4337 `EntryPoint`, where `receipt.status` can be `1` even though an inner `UserOperation` reverted.');
note('   -> for ERC-20, a reverted inner operation leaves no Transfer log, so the log check already fails safe; the sentence is about native ETH.');
quote('evm', 'In `signature` mode, `tx.from` MUST equal `payload.payer`');
note('   -> this rule is for a TOP-LEVEL native ETH transfer; a bundle transaction\'s tx.from is the bundler, so a smart account');
note('      can never meet it, and its native ETH payments fall to the internal-transfer rule:');
quote('evm', 'an account that moves native ETH via an internal call (such as an ERC-4337 account or Safe, as opposed to an EOA or top-level EIP-7702 sender) MUST NOT select a native ETH `transaction-proof` entry unless `extra.internalNativeTransfers` is `true`.');
note('   -> native ETH from the smart account is excluded unless the facilitator traces calls and says so.');
quote('proof', 'Transfers in the same transaction from different payers (such as bundled smart-account operations) or to different `payTo` accounts do not consume each other.');
note('   -> a bundle that carries other users\' operations is anticipated.');
quote('evm', '**`commitment`** is not defined for EVM.');
quote('evm', 'calldata suffixes break native ETH transfers to contracts without `fallback()`, strict ERC-20 contracts, and ERC-4337 smart accounts.');
quote('proof', 'In `signature` mode, the client MUST pay from the account that signs the binding object.');
note('   -> the account must sign; step 9 (C5) shows that a session key cannot, so shape C cannot use this method.');
quote('proof', 'When the requirements carry a request binding, the client MUST check `extra.requestHash` against the request it intends to make');
note('   -> the wallet would have to recompute the agent\'s request hash; it sees only what the agent hands it.');
quote('evm', '**Payer**: holds at least `amount` of `asset`, and native ETH for gas unless a paymaster or relayer sponsors it.');
note('   Not a requirement: ERC-6492. The account deployed in the same operation that paid (B1) is deployed by the time it signs.');
note('   Not covered by the specification: what the payload\'s "signature" may look like beyond "0x-prefixed hex"; the Kernel');
note('   signature is 86 bytes, so a facilitator that refuses anything but 65 bytes before trying ERC-1271 would refuse it.');
note('   (No facilitator implementation was read or run in this slice.)');

step(3, 'B3. x402\'s default method: ERC-3009 transferWithAuthorization signed by the smart account (Sepolia USDC)');
quote('evm', '`signature`: The 65-byte signature of the `transferWithAuthorization` operation.');
quote('evm', '**Verify** the signature is valid and recovers to the `authorization.from` address.');
quote('evm', 'If no `assetTransferMethod` is specified in `PaymentRequired.extra`, clients should default to');
if (!simB || simB.error) {
  note('Offline or the simulation failed: skipped.');
} else {
  const b3 = simB.blocks[3];
  expect('3.domain', 'our EIP-712 domain for USDC reproduces the token\'s own DOMAIN_SEPARATOR()', bSig.domainOk, `name "${usdcDomain.name}", version "${usdcDomain.version}"`);
  note(`Signatures, all produced by the engine for this account: signHashForSmartAccount over the TWA digest (what the app returns`);
  note(`for eth_signTypedData_v4 on a smart-account connection: app/src/wallet/aa.ts signHashAsSmartAccount, called from`);
  note(`WalletConnectContext.tsx; read in code, not run in the app). The account has no code on the real chain, so the engine`);
  note(`answered with the ERC-6492 envelope: ${bSig.twaPayeeSig.erc6492 ? 'yes' : 'NO'}, ${bSig.twaPayeeSig.signature.length} bytes.`);
  const same = toHex(bSig.twaPayeeInner) === toHex(bSig.deployedForm);
  expect('3.inner', 'the envelope\'s inner signature is byte for byte the deployed-form signature (unwrapping needs no key)', same, `${bSig.twaPayeeInner.length} bytes`);
  const describeTwa = (r) => (r.ok ? `succeeded; USDC Transfer logs: ${r.usdcTransfers.map((x) => `${x.from} -> ${x.to} ${usdc(x.value)}`).join('; ') || 'none'}` : `reverted: ${describeRevert(r.revertData)}`);
  const [payeeBefore, a, payeeAfter, replay, wrapped, vrs, attackerBefore, hostile, attackerAfter, accountAfter] = b3.calls;
  note(`Simulated block after deployment (B1); every call is made by ${RELAYER}, an address with no relation to the account.`);
  note(`${a.label}: ${describeTwa(a)}; gas ${fmtGas(a.gasUsed)}`);
  note(`    payee USDC ${usdc(valueOf(payeeBefore))} -> ${usdc(valueOf(payeeAfter))}`);
  expect('3a', 'B3a: Sepolia USDC ACCEPTS the smart account\'s ERC-1271 signature on the bytes form', a.ok && a.usdcTransfers.length === 1 && a.usdcTransfers[0].from === ACCOUNT);
  note(`${replay.label}: ${describeTwa(replay)}`);
  expect('3b', 'B3b: the same authorization is refused the second time (ERC-3009 nonce)', !replay.ok);
  note(`${wrapped.label}: ${describeTwa(wrapped)}`);
  expect('3c', 'B3c: the ERC-6492-wrapped form is refused even after deployment (the token does not unwrap ERC-6492)', !wrapped.ok);
  note(`${vrs.label}: ${describeTwa(vrs)}`);
  expect('3d', 'B3d: the owner key\'s raw signature in the v, r, s form is refused for a "from" that has code', !vrs.ok);
  note(`${hostile.label}: ${describeTwa(hostile)}`);
  note(`    attacker USDC ${usdc(valueOf(attackerBefore))} -> ${usdc(valueOf(attackerAfter))}; account USDC after B3: ${usdc(valueOf(accountAfter))}`);
  expect('3e', 'B3e: a typed-data signature moves 9,000 USDC to an address the user never saw in a transaction, with no further prompt', hostile.ok && valueOf(attackerAfter) === 9_000n * USDC_UNIT);
  results.measurements.b3 = {
    accepted: a.ok,
    gas: a.gasUsed,
    replay: replay.ok ? 'accepted' : describeRevert(replay.revertData),
    wrappedDeployed: wrapped.ok ? 'accepted' : describeRevert(wrapped.revertData),
    vrs: vrs.ok ? 'accepted' : describeRevert(vrs.revertData),
    hostile: hostile.ok,
  };
}
let simB3u = null;
if (MODE === 'live') {
  sub('3.1', 'The ERC-6492-wrapped form against the UNDEPLOYED account (no deployment in this simulation)');
  const m = { ...bSig.twaPayee, nonce: toHex(keccak_256(utf8ToBytes('p30c twa undeployed'))) };
  const signed = await signHashForSmartAccount(kernelSpec, owner, twaDigest(m), { chainId: SEPOLIA, node: liveNode });
  const inner = unwrapErc6492Signature(signed.signature).signature;
  simB3u = await simulate('B3 undeployed', [
    {
      time: T0,
      overrides: baseOverrides(),
      calls: [
        codeSizeCall(ACCOUNT, 'account code size (undeployed)'),
        usdcBalanceCall(ACCOUNT, 'account USDC (override)'),
        twaBytesCall(m, signed.signature, 'bytes form, ERC-6492-wrapped, undeployed account'),
        twaBytesCall(m, inner, 'bytes form, the inner signature, undeployed account'),
      ],
    },
  ]);
  if (simB3u.error) note(`The node refused: ${JSON.stringify(simB3u.error)}`);
  else {
    const [code, bal, w, i] = simB3u.blocks[0].calls;
    note(`Account code size ${valueOf(code)}, USDC ${usdc(valueOf(bal) ?? 0n)} (override)`);
    note(`ERC-6492-wrapped: ${w.ok ? 'SUCCEEDED' : `reverted: ${describeRevert(w.revertData)}`}`);
    note(`Inner signature:  ${i.ok ? 'SUCCEEDED' : `reverted: ${describeRevert(i.revertData)}`}`);
    expect('3.undeployed', 'neither form moves USDC from an undeployed account', !w.ok && !i.ok);
    results.measurements.b3undeployed = { wrapped: w.ok ? 'accepted' : describeRevert(w.revertData), inner: i.ok ? 'accepted' : describeRevert(i.revertData) };
  }
  note('What this means (from the observations above): Sepolia USDC treats an authoriser with code through ERC-1271, so the');
  note('account\'s ordinary typed-data signature over a TransferWithAuthorization is a bearer instrument: anyone holding it can');
  note('submit it while it is valid and move the named amount to the named address, with no user operation, no bundler and no');
  note('further prompt. While the account is undeployed the signature does not work as issued (the token does not unwrap');
  note('ERC-6492), but its inner part is the deployed-form signature, so it becomes usable once the account is deployed for any');
  note('other reason, until validBefore. The app\'s typed-data review shows such a request as a generic card (first slice, step 7).');
  note('For x402 itself: the ERC-3009 payload is, in the specification\'s words quoted above, a "65-byte signature" that "recovers');
  note('to the `authorization.from` address". Read literally, a facilitator following it refuses the 86-byte contract signature that');
  note('USDC accepts (B3a), so the token would take a smart account\'s authorization while x402\'s default method, as written, would');
  note('not. docs/PERSONAL_AGENT_PROTOCOL.md (section 6) records that x402\'s reference facilitator verifies an address with code');
  note('through strict EIP-1271 anyway; that code was not read or run in this slice.');
}

step(4, 'B4. The same operation paid twice');
if (!simB || simB.error) {
  note('Offline or the simulation failed: skipped.');
} else {
  const [b0, , b2] = simB.blocks;
  const first = opOutcome(b0.calls[1]);
  const second = opOutcome(b2.calls[0]);
  note(`First payment (B1, nonce 0): ${first.text}`);
  note(`Second payment (nonce 1, identical calls, 24 s later): ${second.text}`);
  note(`Payee USDC after the first: ${usdc(valueOf(b0.calls[2]))}; after the second: ${usdc(valueOf(b2.calls[1]))}`);
  expect('4.twice', 'B4: nothing on the chain refuses the second, identical payment', first.accepted && second.accepted && valueOf(b2.calls[1]) === 2n * PAYMENT);
  note('Who could stop it: the chain cannot, because a transfer carries no operation reference. The wallet would have to keep');
  note('a record keyed by (company, operation id, revision) and refuse a second payment for the same key, which needs a request');
  note('format that carries the key (the threat analysis, PA-B2). A company would have to keep the payment it accepted per');
  note('operation, and x402\'s transaction-proof method makes the facilitator keep a consumption store for this reason:');
  quote('proof', 'An in-memory store is not compliant: the network has no spent marker for a transaction identifier.');
  quote('proof', 'Replay of a proof can only cause duplicate delivery. It cannot move funds, because the facilitator submits nothing.');
  note('That store stops one transaction from paying for two requests; it does not stop two transactions paying for one. The only');
  note('on-chain one-time rule seen in this slice is ERC-3009\'s authorization nonce (B3b).');
}

// ===========================================================================
// PART C: a mandate held by the agent as a session key
// ===========================================================================

const CAP = 2_000_000n; // 2 USDC per transfer
const PERIOD = 3600; // one operation per hour
const COUNT = 3;
const EXPIRY_SECONDS = 6 * 3600;
const F_REVIEW = 1n * GWEI; // the fee the grant's review is quoted at (a stated choice for the simulation)
const SESSION_GAS = { verificationGasLimit: 1_000_000n, callGasLimit: 200_000n, preVerificationGas: 50_000n, maxFeePerGas: F_REVIEW, maxPriorityFeePerGas: F_REVIEW };

/**
 * The ERC-7715 pattern: the agent generates its key in memory and sends a
 * request naming only the key's address; the wallet maps the request with the
 * engine's grantFromErc7715Request. The agent builds its request with the
 * engine's grantToErc7715Request around the engine's subscriptionAllowedCall
 * (token transfer, recipient EQUAL payee, amount LESS_THAN_OR_EQUAL cap), so no
 * policy data is written by hand here.
 */
function agentMandate({ cap = CAP, count = COUNT, period = PERIOD, expiry = EXPIRY_SECONDS, budget = 'default', rules = true, startAt = T0 } = {}) {
  const agentKey = createSessionKeyAccount(generateSessionPrivateKey());
  const allowed = rules
    ? subscriptionAllowedCall({ merchant: PAYEE, token: USDC_ADDRESS, amountPerPeriod: cap, periodSeconds: period, startAt, validUntil: startAt + expiry, feeBudgetWei: 1n, label: 'mandate' })
    : { target: USDC_ADDRESS, selector: toHex(selector('transfer(address,uint256)')), valueLimit: 0n };
  const draft = {
    sessionKey: agentKey.address,
    calls: [allowed],
    validAfter: 0,
    validUntil: startAt + expiry,
    ...(budget === null ? {} : { gasBudgetWei: budget === 'default' ? defaultFeeBudgetWei(count, F_REVIEW) : budget }),
    ...(count === null ? {} : { rateLimit: { count, intervalSeconds: period, startAt } }),
  };
  const request = grantToErc7715Request(draft, { chainId: SEPOLIA, account: ACCOUNT, isAdjustmentAllowed: false });
  const { grant } = grantFromErc7715Request(JSON.parse(JSON.stringify(request)), { chainId: SEPOLIA, account: ACCOUNT, now: LATEST_TIME });
  const inst = encodePermissionInstall(grant, { chainId: SEPOLIA, account: ACCOUNT, currentNonce: 1, validationNonce: 0, now: LATEST_TIME });
  const sessionSpec = kernelSessionSpec({ account: ACCOUNT, sessionKey: agentKey.address, permissionId: inst.permissionId });
  const policyNames = inst.permission.policies.map((p) => MODULE_NAMES[p.module.toLowerCase()] ?? p.module);
  return { agentKey, request, grant, inst, sessionSpec, policyNames };
}
/** A session-key operation, encoded with encodeKernelExecute directly: the agent need not run the wallet's local checks. */
function sessionOp(m, seq, calls, gas = SESSION_GAS) {
  const op = {
    sender: ACCOUNT,
    nonce: (m.sessionSpec.nonceKey << 64n) + BigInt(seq),
    callData: encodeKernelExecute(calls),
    ...gas,
    signature: new Uint8Array(0),
  };
  op.signature = m.sessionSpec.signUserOpHash(m.agentKey, getUserOpHash(op, EP, SEPOLIA));
  return op;
}
const installBlock = (m, overrides = baseOverrides(), extraCalls = []) => ({
  time: T0,
  overrides,
  calls: [handleOpsCall(rootOp(0, m.inst.installCalls, { deploy: true }), { label: 'deploy + install the grant (owner)' }), ...extraCalls],
});
const sessionCharge = (gas) => (gas.verificationGasLimit + gas.callGasLimit + gas.preVerificationGas) * gas.maxFeePerGas;

let mandate = null;
let simC = null;
let cBlocks = null;
step(5, 'C1. Install a mandate for the agent\'s key and pay within it');
if (MODE === 'offline') {
  note('Offline: skipped.');
} else {
  mandate = agentMandate();
  note(`The agent generated its key in memory; only its address reaches the wallet: ${mandate.agentKey.address}`);
  note(`The agent's ERC-7715 request (wallet-defined permission type), as the wallet receives it:`);
  note(`   ${JSON.stringify(mandate.request)}`);
  note(`The wallet's grantFromErc7715Request accepted it: USDC transfer only, recipient EQUAL payee, amount <= ${usdc(CAP)};`);
  note(`   rate limit ${COUNT} operations, one per ${PERIOD / 3600} hour from install; expiry install + ${EXPIRY_SECONDS / 3600} hours;`);
  note(`   fee budget ${mandate.grant.gasBudgetWei} wei = defaultFeeBudgetWei(${COUNT} payments, ${F_REVIEW / GWEI} gwei) from app/src/wallet/subscriptions.ts.`);
  note(`Permission id ${toHex(mandate.inst.permissionId)}; policies in order: ${mandate.policyNames.join(', ')}; signer flag SKIP_SIGNATURE.`);
  const m = mandate;
  const P = PERIOD;
  const pay = (seq, amount = PAYMENT, to = PAYEE) => sessionOp(m, seq, [transferCall(to, amount)]);
  cBlocks = [
    installBlock(m),
    { time: T0 + 1, calls: [handleOpsCall(pay(0), { label: 'C1 pay 1.5 USDC within the mandate' }), usdcBalanceCall(PAYEE, 'payee USDC after C1')] },
    { time: T0 + 10, calls: [handleOpsCall(pay(1), { label: 'C2 a second operation in the same period' })] },
    {
      time: T0 + P,
      calls: [
        handleOpsCall(pay(1, CAP + 1n), { label: `C2 a transfer over the cap (${usdc(CAP + 1n)})` }),
        handleOpsCall(pay(1, PAYMENT, OTHER_RECIPIENT), { label: 'C2 a transfer to another recipient' }),
        handleOpsCall(sessionOp(m, 1, [transferCall(PAYEE, 1n, OTHER_TOKEN.assetId.reference)]), { label: `C2 another token (${OTHER_TOKEN.symbol})` }),
        handleOpsCall(sessionOp(m, 1, [{ to: ACCOUNT, value: 0n, data: encodePermissionRevoke(m.inst.permissionId, m.inst.policyCount) }]), {
          label: 'C2 a call to the account itself (its own uninstallValidation)',
        }),
        handleOpsCall(pay(1), { label: 'C1b a valid payment in period 2' }),
      ],
    },
    { time: T0 + 2 * P, calls: [handleOpsCall(pay(2), { label: 'C1c a valid payment in period 3 (the last of the count)' })] },
    { time: T0 + 3 * P, calls: [handleOpsCall(pay(3), { label: 'C2 an operation beyond the count (period 4, before the expiry)' })] },
    {
      time: T0 + 3 * P + 10,
      calls: [handleOpsCall(rootOp(1, [permissionRevokeCall(ACCOUNT, m.inst.permissionId, m.inst.policyCount)]), { label: 'C6 revoke by user operation (owner)' })],
    },
    { time: T0 + 3 * P + 20, calls: [handleOpsCall(pay(3, 1n), { label: 'C2 an operation after revocation' })] },
  ];
  simC = await simulate('C main', cBlocks);
  if (simC.error) note(`The node refused the simulation: ${JSON.stringify(simC.error)}`);
  else {
    const install = opOutcome(simC.blocks[0].calls[0]);
    note(`Install: ${install.text}`);
    expect('5.install', 'the deploy-and-install operation is included and executes', install.accepted);
    const r = simC.blocks[1].calls[0];
    const o = opOutcome(r, m.policyNames);
    note(`C1 payment by the agent's key: ${o.text}`);
    note(`   payee USDC after: ${usdc(valueOf(simC.blocks[1].calls[1]))}`);
    expect('5.pay', 'C1: the session-key payment within the mandate is accepted', o.accepted && r.usdcTransfers.length === 1 && r.usdcTransfers[0].value === PAYMENT);
    results.measurements.c1 = { installGas: simC.blocks[0].calls[0].gasUsed, payGas: r.gasUsed, userOp: r.userOp, declared: SESSION_GAS };
    note(`Declared limits of the session operation: verification ${fmtGas(SESSION_GAS.verificationGasLimit)}, call ${fmtGas(SESSION_GAS.callGasLimit)}, pre-verification ${fmtGas(SESSION_GAS.preVerificationGas)}, at ${F_REVIEW / GWEI} gwei`);
  }
}

step(6, 'C2. Each on-chain limit refuses');
let simCexp = null;
if (simC && !simC.error) {
  const m = mandate;
  const rows = [
    [2, 0, 'second operation in the same period', /AA22/],
    [3, 0, 'transfer over the cap', /CallViolatesParamRule/],
    [3, 1, 'transfer to another recipient', /CallViolatesParamRule/],
    [3, 2, `another token (${OTHER_TOKEN.symbol})`, null],
    [3, 3, 'call to the account itself', null],
    [5, 0, 'operation beyond the count', /PolicyFailed\(\d+\) = rateLimitPolicy/],
    [7, 0, 'operation after revocation', null],
  ];
  for (const [b, c, what, pattern] of rows) {
    const r = simC.blocks[b].calls[c];
    const o = opOutcome(r, m.policyNames);
    note(`${r.label}: ${o.text}${r.revertData ? `; revert data ${r.revertData.length > 140 ? `${r.revertData.slice(0, 140)}...` : r.revertData}` : ''}`);
    expect(`6.${what.replace(/\W+/g, '-').replace(/-$/, '')}`, `C2: ${what} is refused${pattern ? ` (${pattern.source})` : ''}`, !o.accepted && !o.included && (!pattern || pattern.test(o.text)), o.text.replace('handleOps reverted: ', ''));
  }
  const ok1 = opOutcome(simC.blocks[3].calls[4], m.policyNames);
  const ok2 = opOutcome(simC.blocks[4].calls[0], m.policyNames);
  expect('6.valid-between', 'the valid payments in periods 2 and 3 are accepted between the refusals', ok1.accepted && ok2.accepted, `${ok1.accepted} / ${ok2.accepted}`);

  sub('6.1', 'After the expiry (a separate simulation, because block times only move forward)');
  const mx = agentMandate();
  simCexp = await simulate('C expiry', [
    installBlock(mx),
    { time: T0 + 1, calls: [handleOpsCall(sessionOp(mx, 0, [transferCall(PAYEE, PAYMENT)]), { label: 'payment 1' })] },
    { time: T0 + EXPIRY_SECONDS + 1, calls: [handleOpsCall(sessionOp(mx, 1, [transferCall(PAYEE, PAYMENT)]), { label: 'payment after the expiry, with operations left in the count' })] },
  ]);
  if (simCexp.error) note(`The node refused: ${JSON.stringify(simCexp.error)}`);
  else {
    const first = opOutcome(simCexp.blocks[1].calls[0], mx.policyNames);
    const late = opOutcome(simCexp.blocks[2].calls[0], mx.policyNames);
    note(`payment 1: ${first.text}`);
    note(`${simCexp.blocks[2].calls[0].label}: ${late.text}`);
    expect('6.after-expiry', 'C2: an operation after the expiry is refused (AA22)', first.accepted && !late.accepted && /AA22/.test(late.text), late.text.replace('handleOps reverted: ', ''));
  }
} else note('Offline or the simulation failed: skipped.');

// ---------------------------------------------------------------------------
// C3: batches
// ---------------------------------------------------------------------------

step(7, 'C3. One session-key operation carrying a batch of in-cap transfers, measured');
const C3_CAP = 5n * USDC_UNIT; // the threat analysis's worked example (section 7.6)
const C3_PAYMENTS = 4;
const WEEK = 7 * 86400;
const c3 = { rows: [], ladders: {} };
results.measurements.c3 = c3;
/**
 * The grant of section 7.6 of the threat analysis: 5 USDC per transfer to the
 * payee, one operation a week, four operations, the wallet's default fee
 * budget for four payments at the review fee. For measuring the smallest
 * workable gas limits, a twin grant with the same four policies but a count of
 * 250 and an interval of 60 s is used, so that attempts can follow each other
 * in one simulation (the gas of each policy does not depend on these values).
 */
const exampleGrant = () => agentMandate({ cap: C3_CAP, count: C3_PAYMENTS, period: WEEK, expiry: 4 * WEEK, budget: 'default' });
const ladderGrant = () => agentMandate({ cap: C3_CAP, count: 250, period: 60, expiry: 30 * 86400, budget: 1n << 127n });
const batchCalls = (n) => Array.from({ length: n }, () => transferCall(PAYEE, C3_CAP));
const C3_USDC_BALANCE = 1_000_000n * USDC_UNIT;

/** Smallest verificationGasLimit: attempts in ONE block (a validation failure reverts handleOps and changes nothing); index of the first success. */
async function tryVerification(n, values, callGasLimit) {
  const m = ladderGrant();
  const calls = values.map((v) =>
    handleOpsCall(sessionOp(m, 0, batchCalls(n), { verificationGasLimit: v, callGasLimit, preVerificationGas: 0n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }), { label: `vgl ${v}` }),
  );
  const sim = await simulate(`C3 verification search n=${n}`, [installBlock(m, baseOverrides({ usdcBalance: C3_USDC_BALANCE })), { time: T0 + 1, calls }]);
  if (sim.error) return { error: sim.error, requestBytes: sim.record.requestBytes };
  const rs = sim.blocks[1].calls;
  const idx = rs.findIndex((r) => r.ok && r.userOp?.success);
  return { index: idx, refusal: idx !== 0 ? describeRevert(rs[0].revertData, m.policyNames) : null };
}
/**
 * Smallest callGasLimit: one attempt per block, because an execution failure
 * is included and uses up a nonce and a rate-limit slot. Every attempt must be
 * included (else the following nonces would be wrong); one that is not makes
 * the whole search report an error instead of a value.
 */
async function tryCall(n, values, verificationGasLimit) {
  const m = ladderGrant();
  const blocks = [installBlock(m, baseOverrides({ usdcBalance: C3_USDC_BALANCE }))];
  values.forEach((v, i) =>
    blocks.push({
      time: T0 + 61 * (i + 1),
      calls: [handleOpsCall(sessionOp(m, i, batchCalls(n), { verificationGasLimit, callGasLimit: v, preVerificationGas: 0n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }), { label: `cgl ${v}` })],
    }),
  );
  const sim = await simulate(`C3 call-gas search n=${n}`, blocks);
  if (sim.error) return { error: sim.error, requestBytes: sim.record.requestBytes };
  const outcomes = sim.blocks.slice(1).map((b) => opOutcome(b.calls[0], m.policyNames));
  const notIncluded = outcomes.findIndex((o) => !o.included);
  const idx = outcomes.findIndex((o) => o.accepted);
  if (notIncluded >= 0 && (idx < 0 || notIncluded < idx)) return { error: `attempt ${notIncluded} was not included: ${outcomes[notIncluded].text}` };
  return { index: idx, refusal: idx !== 0 ? outcomes[0].text : null };
}
/**
 * k-ary search for the smallest value in [lo, hi] at which `attempt` succeeds
 * (success is monotone in a gas limit). Each round tries k + 1 evenly spaced
 * values; the search stops when the bracket is narrower than 0.5 % of the
 * value. If the node refuses a request as too large, the round is retried
 * with fewer values.
 */
async function searchMinimum(attempt, lo, hi, k = 6) {
  let refusedAt = null;
  let firstRefusal = null;
  for (let round = 0; round < 12; round += 1) {
    const values = Array.from({ length: k + 1 }, (_, i) => lo + ((hi - lo) * BigInt(i)) / BigInt(k));
    const r = await attempt(values);
    if (r.error) {
      if (k > 1 && /size|too large|limit/i.test(JSON.stringify(r.error))) {
        k = Math.max(1, Math.floor(k / 2));
        round -= 1;
        continue;
      }
      return { error: r.error };
    }
    if (r.index < 0) return { error: `no value up to ${hi} succeeded` };
    firstRefusal ??= r.refusal;
    if (r.index === 0) return { value: values[0], below: refusedAt, firstRefusal, bracketLowSucceeded: true };
    refusedAt = values[r.index - 1];
    lo = values[r.index - 1];
    hi = values[r.index];
    if ((hi - lo) * 200n <= hi) break;
  }
  return { value: hi, below: refusedAt, firstRefusal };
}
/** Smallest workable (verificationGasLimit, callGasLimit) for n transfers, each to about 0.5 %. */
async function minimalLimits(n, guess) {
  const k = n > 150 ? 3 : 6;
  const v = await searchMinimum((values) => tryVerification(n, values, guess.c * 3n), 50_000n, guess.v * 2n, k);
  if (v.error) return { error: v.error };
  const c = await searchMinimum((values) => tryCall(n, values, v.value), 10_000n, guess.c * 2n, k);
  if (c.error) return { error: c.error, vgl: v.value };
  return { vgl: v.value, cgl: c.value, vglBelow: v.below, cglBelow: c.below, firstVerificationRefusal: v.firstRefusal, firstCallFailure: c.firstRefusal };
}
/** One sweep point: the example grant, n transfers, declared limits as given, at a fee per gas of `fee`. */
async function batchPoint(n, gas, fee, label) {
  const m = exampleGrant();
  const op = sessionOp(m, 0, batchCalls(n), { ...gas, maxFeePerGas: fee, maxPriorityFeePerGas: fee });
  const call = handleOpsCall(op, { label });
  const sim = await simulate(`C3 ${label}`, [
    installBlock(m, baseOverrides({ usdcBalance: C3_USDC_BALANCE })),
    { time: T0 + 1, calls: [usdcBalanceCall(PAYEE, 'payee before'), call, usdcBalanceCall(PAYEE, 'payee after')] },
  ]);
  if (sim.error) return { n, error: sim.error, requestBytes: sim.record.requestBytes, outerGas: call.gas };
  const [before, r, after] = sim.blocks[1].calls;
  const o = opOutcome(r, m.policyNames);
  return {
    n,
    accepted: o.accepted,
    text: o.text,
    moved: (valueOf(after) ?? 0n) - (valueOf(before) ?? 0n),
    gasUsed: r.gasUsed,
    userOp: r.userOp,
    outerGas: call.gas,
    requestBytes: sim.record.requestBytes,
    calldataBytes: (call.data.length - 2) / 2,
    simulatedBlockGasLimit: sim.blocks[1].gasLimit,
    ms: sim.record.ms,
    policyNames: m.policyNames,
  };
}
/** EIP-2028 calldata gas of handleOps' input: 16 per non-zero byte, 4 per zero byte (an estimate of a bundler's preVerificationGas share, not its rule). */
function calldataGas(hex) {
  let gas = 0n;
  for (let i = 2; i < hex.length; i += 2) gas += hex.slice(i, i + 2) === '00' ? 4n : 16n;
  return gas;
}

if (MODE === 'offline' || !simC || simC.error) {
  note('Offline or the main simulation failed: skipped.');
} else {
  sub('7.1', 'Smallest workable declared limits per n (found by simulation: a k-ary search to about 0.5 %)');
  note('Each n: verification-limit attempts in one block (a validation failure reverts handleOps and changes nothing), then');
  note('call-limit attempts, one per block (an execution failure is included and uses a slot). preVerificationGas 0,');
  note('fee 1 wei: EntryPoint does not check preVerificationGas against anything, so a self-submitting key holder may declare 0.');
  const ladderNs = [1, 2, 10, 50, 100];
  for (const n of ladderNs) {
    const guess = { v: 450_000n + 12_000n * BigInt(n), c: 200_000n + 12_000n * BigInt(n) };
    const lim = await minimalLimits(n, guess);
    c3.ladders[n] = lim;
    if (lim.error) note(`n=${n}: search failed: ${typeof lim.error === 'string' ? lim.error : JSON.stringify(lim.error)}`);
    else note(`n=${String(n).padStart(3)}: verificationGasLimit ${fmtGas(lim.vgl)} (refused at ${fmtGas(lim.vglBelow ?? 0n)}), callGasLimit ${fmtGas(lim.cgl)} (failed at ${fmtGas(lim.cglBelow ?? 0n)}); sum ${fmtGas(lim.vgl + lim.cgl)}`);
  }
  const good = ladderNs.filter((n) => c3.ladders[n] && !c3.ladders[n].error);
  let fit = null;
  if (good.length >= 2) {
    const a = good[0];
    const b = good[good.length - 1];
    const sumOf = (n) => c3.ladders[n].vgl + c3.ladders[n].cgl;
    const marginal = (sumOf(b) - sumOf(a)) / BigInt(b - a);
    const vMarg = (c3.ladders[b].vgl - c3.ladders[a].vgl) / BigInt(b - a);
    const cMarg = (c3.ladders[b].cgl - c3.ladders[a].cgl) / BigInt(b - a);
    const fixed = sumOf(a) - marginal * BigInt(a);
    fit = { fixed, marginal, vMarg, cMarg, from: a, to: b };
    c3.fit = fit;
    note(`Declared-limit sum D(n) between n=${a} and n=${b}: about ${fmtGas(fixed)} + ${fmtGas(marginal)} x n gas`);
    note(`   (verification ${fmtGas(vMarg)} and call ${fmtGas(cMarg)} per added transfer: CallPolicy checks every call of the batch during validation)`);
    for (const n of good) note(`   n=${n}: measured ${fmtGas(sumOf(n))}, line ${fmtGas(fixed + marginal * BigInt(n))}`);
  }

  sub('7.2', 'The sweep: n in-cap transfers in ONE operation, declared fee 1 wei, until something refuses it');
  note(`Grant: section 7.6's example (${usdc(C3_CAP)} per transfer, payee only, one operation a week, ${C3_PAYMENTS} operations, default fee budget);`);
  note(`account USDC ${usdc(C3_USDC_BALANCE)} by override, so the balance is not the limit here. Declared limits = 1.15 x the line above + 20,000;`);
  note(`a point that fails for lack of declared gas is retried once with raised limits. Block gas limit read: ${fmtGas(BLOCK_GAS_LIMIT)}.`);
  const sweepNs = [2, 10, 50, 100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600];
  let last = null;
  let stoppedBy = null;
  let nodeRefusedAt = null;
  const ref = good[good.length - 1];
  async function sweepPoint(n) {
    let gas = {
      verificationGasLimit: ((c3.ladders[ref].vgl + fit.vMarg * BigInt(n - ref)) * 115n) / 100n + 20_000n,
      callGasLimit: ((c3.ladders[ref].cgl + fit.cMarg * BigInt(n - ref)) * 115n) / 100n + 20_000n,
      preVerificationGas: 0n,
    };
    let point = await batchPoint(n, gas, 1n, `sweep n=${n}`);
    // The gas per added transfer rises with n, mostly in validation, so a large batch can run out of declared
    // verification gas (AA23 without data). Such a point is retried once with 1.6 times the verification limit and
    // 1.25 times the call limit (not more, so that the outer transaction stays as small as possible).
    if (!point.error && !point.accepted && /AA23|AA26|AA13|out of gas|FAILED/i.test(point.text)) {
      gas = { ...gas, verificationGasLimit: (gas.verificationGasLimit * 16n) / 10n, callGasLimit: (gas.callGasLimit * 125n) / 100n };
      const retry = await batchPoint(n, gas, 1n, `sweep n=${n} (raised limits)`);
      retry.retriedFrom = point.text;
      note(`n=${String(n).padStart(5)}: first attempt not accepted (${point.text}); retried with raised limits`);
      point = retry;
    }
    point.declared = gas.verificationGasLimit + gas.callGasLimit;
    point.estimate = fit.fixed + fit.marginal * BigInt(n);
    c3.rows.push(point);
    if (point.error) {
      note(`n=${String(n).padStart(5)}: the NODE refused the simulation: ${JSON.stringify(point.error).slice(0, 220)} (request ${fmtGas(point.requestBytes)} bytes)`);
      return point;
    }
    const marginal = last && last.accepted && point.accepted ? (point.gasUsed - last.gasUsed) / BigInt(n - last.n) : null;
    point.marginalGasUsed = marginal;
    note(
      `n=${String(n).padStart(5)}: ${point.accepted ? 'ACCEPTED' : 'REFUSED '}; moved ${usdc(point.moved)}; transaction gas used ${fmtGas(point.gasUsed)}` +
        `${marginal !== null ? `; marginal ${fmtGas(marginal)} per added transfer` : ''}; declared ${fmtGas(point.declared)}; outer gas ${fmtGas(point.outerGas)}; ${fmtGas(point.calldataBytes)} calldata bytes; request ${fmtGas(point.requestBytes)} bytes; ${point.ms} ms`,
    );
    if (!point.accepted) note(`          reason: ${point.text}`);
    if (!point.accepted && /AA95/.test(point.text)) {
      note('          AA95 means the transaction\'s remaining gas was too little for the declared call gas. While this script was being');
      note('          written, one and the same request for n=1800 (outer gas 78,652,814) was accepted in one run and refused with AA95 in');
      note('          the next. The public endpoint balances requests between clients; whether one of them caps the gas of a simulated');
      note('          call (which would explain this) was not established.');
    }
    return point;
  }
  for (const n of sweepNs) {
    if (!fit) break;
    const point = await sweepPoint(n);
    if (point.error) {
      nodeRefusedAt = point;
      stoppedBy = `the node refused the simulation request: ${JSON.stringify(point.error).slice(0, 160)} (request ${point.requestBytes} bytes)`;
      break;
    }
    if (!point.accepted) {
      stoppedBy = point.text;
      break;
    }
    last = point;
    if (point.declared * 2n + 2_000_000n > BLOCK_GAS_LIMIT) {
      stoppedBy = `the next step would declare more gas than the block gas limit (${fmtGas(BLOCK_GAS_LIMIT)})`;
      break;
    }
  }
  const cap24 = 16_777_216n;
  const overCap = c3.rows.find((r) => r.accepted && r.gasUsed > cap24);
  if (overCap) {
    note(`Per-transaction gas cap: eth_simulateV1 on this node accepted transactions above 2^24 = ${fmtGas(cap24)} gas (n=${overCap.n} used`);
    note(`   ${fmtGas(overCap.gasUsed)}). Whether Sepolia's clients enforce a per-transaction cap such as EIP-7825's 2^24 on real transactions was`);
    note('   NOT established here. If one applies, a self-submitted batch is limited to the n whose transaction stays under it (between');
    const under = [...c3.rows].filter((r) => r.accepted && r.gasUsed <= cap24).pop();
    note(`   n=${under?.n ?? '?'} and n=${overCap.n} in this sweep), which still moves ${usdc(BigInt(under?.n ?? 0) * C3_CAP)} or more in one operation.`);
    c3.perTransactionCap = { cap: cap24, lastUnder: under?.n ?? null, firstOver: overCap.n };
  }
  if (nodeRefusedAt && last) {
    note(`Narrowing between n=${last.n} (simulated) and n=${nodeRefusedAt.n} (refused by the node), three bisection steps:`);
    let lo = last.n;
    let hi = nodeRefusedAt.n;
    for (let i = 0; i < 3 && hi - lo > 1; i += 1) {
      const mid = Math.floor((lo + hi) / 2);
      const point = await sweepPoint(mid);
      if (point.error) {
        hi = mid;
        stoppedBy = `the node refused the simulation request at n=${mid}: ${JSON.stringify(point.error).slice(0, 160)} (request ${point.requestBytes} bytes)`;
      } else if (point.accepted) {
        lo = mid;
        last = point;
      } else {
        stoppedBy = point.text;
        break;
      }
    }
    c3.nodeLimit = { lastSimulated: lo, firstRefused: hi };
    if (last?.marginalGasUsed) {
      const byGas = BigInt(last.n) + (BLOCK_GAS_LIMIT - last.gasUsed) / last.marginalGasUsed;
      note(`The node's request size, not the chain, ended the sweep. The gas per added transfer rose with n (see the marginal column),`);
      note(`   so no straight line fits. Holding the last marginal (${fmtGas(last.marginalGasUsed)}) constant from n=${last.n}, the block gas limit would be`);
      note(`   reached at about n=${byGas} (${usdc(byGas * C3_CAP)}); because the marginal was still rising, the true figure is lower. NOT simulated.`);
      c3.extrapolatedByBlockGas = byGas;
    }
  }
  c3.largestAccepted = last?.n ?? null;
  c3.stoppedBy = stoppedBy;
  note(`Largest n accepted in this sweep: ${last?.n ?? 'none'}; what stopped the next step: ${stoppedBy ?? 'nothing (the sweep list ended)'}`);
  if (last) {
    expect('7.batch', `a batch of more than two in-cap transfers is accepted in one operation (largest here ${last.n})`, last.n > 2);
    note(`At n=${last.n}: ${usdc(last.moved)} moved in ONE operation under a ${usdc(C3_CAP)} per-transfer cap and a "one operation a week" rate limit.`);
  }

  sub('7.3', 'What the wallet\'s default fee budget allows in one operation, with these measured figures');
  const budget = defaultFeeBudgetWei(C3_PAYMENTS, F_REVIEW);
  const budgetGas = budget / F_REVIEW;
  note(`defaultFeeBudgetWei(${C3_PAYMENTS} payments, fee F) = ${C3_PAYMENTS} x ${fmtGas(SUBSCRIPTION_PULL_GAS_ALLOWANCE)} x F x 2 (app/src/wallet/subscriptions.ts) = ${fmtGas(budgetGas)} gas at F.`);
  note('GasPolicy charges (preVerificationGas + verificationGasLimit + callGasLimit) x maxFeePerGas (kernel-subscription.ts header).');
  if (fit) {
    const nAtFee = (fit.fixed >= budgetGas ? 0n : (budgetGas - fit.fixed) / fit.marginal);
    note(`Straight-line prediction, declared at F with preVerificationGas 0: n_max = (${fmtGas(budgetGas)} - ${fmtGas(fit.fixed)}) / ${fmtGas(fit.marginal)} = about ${nAtFee} transfers;`);
    note('   the line was fitted up to n=100 only, so 7.4 finds the real value by simulation.');
    note(`The threat analysis's illustration (section 7.6): (8,000,000 - 460,000) / 45,021 = about 167 transfers, 835 USDC.`);
    c3.feeBudget = { budgetWei: budget, budgetGas, nPredicted: nAtFee, illustration: 167 };
    // Verify by simulation at the review fee, with the real default budget: n_max accepted, more refused by GasPolicy.
    sub('7.4', 'Checked by simulation at the review fee F, under the default budget (the first operation after install)');
    const target = Number(nAtFee);
    const lim = await minimalLimits(target, { v: fit.fixed + fit.vMarg * nAtFee, c: 60_000n + fit.cMarg * nAtFee });
    if (lim.error) note(`ladder at n=${target} failed: ${JSON.stringify(lim.error)}`);
    else {
      let n = target;
      let limits = lim;
      // Step down while the measured minimum still exceeds the budget.
      while (limits.vgl + limits.cgl > budgetGas && n > 1) {
        n -= Math.max(1, Math.ceil(Number(limits.vgl + limits.cgl - budgetGas) / Number(fit.marginal)));
        limits = await minimalLimits(n, { v: fit.fixed + fit.vMarg * BigInt(n), c: 60_000n + fit.cMarg * BigInt(n) });
        if (limits.error) break;
      }
      if (!limits.error) {
        const at = await batchPoint(n, { verificationGasLimit: limits.vgl, callGasLimit: limits.cgl, preVerificationGas: 0n }, F_REVIEW, `budget check n=${n} at F`);
        const declared = limits.vgl + limits.cgl;
        note(`n=${n}: smallest workable limits sum ${fmtGas(declared)} gas (<= ${fmtGas(budgetGas)}); charge ${declared * F_REVIEW} wei of a ${budget} wei budget`);
        note(`   -> ${at.error ? `node refused: ${JSON.stringify(at.error)}` : `${at.accepted ? 'ACCEPTED' : 'REFUSED'}: ${at.text}; moved ${usdc(at.moved)}`}`);
        const more = n + 3;
        // Generous limits for the larger batch (10 % above the measured minimum plus three transfers' worth), so that a
        // refusal cannot come from too little gas; their sum is necessarily above the budget.
        const moreGas = {
          verificationGasLimit: ((limits.vgl + fit.vMarg * 3n) * 110n) / 100n,
          callGasLimit: ((limits.cgl + fit.cMarg * 3n) * 110n) / 100n,
          preVerificationGas: 0n,
        };
        const over = await batchPoint(more, moreGas, F_REVIEW, `budget check n=${more} at F`);
        note(`n=${more}: declared ${fmtGas(moreGas.verificationGasLimit + moreGas.callGasLimit)} gas -> ${over.error ? `node refused: ${JSON.stringify(over.error)}` : `${over.accepted ? 'ACCEPTED' : 'REFUSED'}: ${over.text}`}`);
        expect('7.budget', `at the review fee, the default budget admits one operation of ${n} transfers and refuses ${more} (GasPolicy)`, at.accepted && !over.accepted && /PolicyFailed\(\d+\) = gasPolicy/.test(over.text ?? ''));
        c3.feeBudget.verified = { n, declared, accepted: at.accepted, moved: at.moved, over: { n: more, accepted: over.accepted, text: over.text } };
        // A bundler's preVerificationGas would also count against the budget: an estimate from the calldata alone.
        const op = sessionOp(exampleGrant(), 0, batchCalls(n), { verificationGasLimit: limits.vgl, callGasLimit: limits.cgl, preVerificationGas: 0n, maxFeePerGas: F_REVIEW, maxPriorityFeePerGas: F_REVIEW });
        const cdGas = calldataGas(toHex(encodeHandleOps(op, RELAYER)));
        note(`Through a bundler, preVerificationGas also counts. Its calldata share alone for n=${n} is about ${fmtGas(cdGas)} gas (EIP-2028`);
        note(`   rates, an estimate, not any bundler's rule), which would lower n by about ${fmtGas(cdGas / fit.marginal)}.`);
        c3.feeBudget.bundlerCalldataGas = cdGas;
      }
    }
    note('A key holder that submits its own operations can declare a lower fee per gas; step 8 shows 0 and 1 wei accepted, at which');
    note('GasPolicy charges 0 or 1 wei per gas, so the budget stops binding and only gas limits remain (the sweep of 7.2).');
  }
}

// ---------------------------------------------------------------------------
// C4: the fee budget, the declared fee, and fees without a budget
// ---------------------------------------------------------------------------

step(8, 'C4. The fee budget and who chooses the fee');
if (MODE === 'offline' || !simC || simC.error) {
  note('Offline or the main simulation failed: skipped.');
} else {
  sub('8.1', '(i) With the mandate\'s fee budget: a declared fee over the remainder, a lower fee, and fees of 0 and 1 wei');
  const m = agentMandate();
  const budget = m.grant.gasBudgetWei;
  const declaredGas = SESSION_GAS.verificationGasLimit + SESSION_GAS.callGasLimit + SESSION_GAS.preVerificationGas;
  const at = (fee) => ({ ...SESSION_GAS, maxFeePerGas: fee, maxPriorityFeePerGas: fee });
  const zeroOp = sessionOp(m, 0, [transferCall(PAYEE, PAYMENT)], at(0n));
  const oneOp = sessionOp(m, 1, [transferCall(PAYEE, PAYMENT)], at(1n));
  const remainingAfter = budget - declaredGas * 1n;
  const highFee = remainingAfter / declaredGas + 1n;
  const highOp = sessionOp(m, 2, [transferCall(PAYEE, PAYMENT)], at(highFee));
  const lowOp = sessionOp(m, 2, [transferCall(PAYEE, PAYMENT)], at(F_REVIEW));
  const blocks = [
    installBlock(m),
    {
      time: T0 + 1,
      calls: [ethBalanceCall(ACCOUNT, 'account ETH before'), depositCall(ACCOUNT, 'deposit before'), handleOpsCall(zeroOp, { label: 'fee 0' }), ethBalanceCall(ACCOUNT, 'account ETH after'), depositCall(ACCOUNT, 'deposit after')],
    },
    {
      time: T0 + PERIOD,
      calls: [ethBalanceCall(ACCOUNT, 'account ETH before'), depositCall(ACCOUNT, 'deposit before'), handleOpsCall(oneOp, { label: 'fee 1 wei' }), ethBalanceCall(ACCOUNT, 'account ETH after'), depositCall(ACCOUNT, 'deposit after')],
    },
    { time: T0 + 2 * PERIOD, calls: [handleOpsCall(highOp, { label: `fee ${highFee} wei (over the remaining budget)` }), handleOpsCall(lowOp, { label: `fee ${F_REVIEW} wei (the same calls, lower fee)` })] },
  ];
  const sim = await simulate('C4 fee budget', blocks);
  if (sim.error) note(`The node refused: ${JSON.stringify(sim.error)}`);
  else {
    note(`Budget ${budget} wei; every operation declares ${fmtGas(declaredGas)} gas; the account's ETH and EntryPoint deposit are read around each.`);
    for (const b of [1, 2]) {
      const [eb, db, r, ea, da] = sim.blocks[b].calls;
      const o = opOutcome(r, m.policyNames);
      const paid = valueOf(eb) + valueOf(db) - valueOf(ea) - valueOf(da);
      note(`${r.label}, submitted by ${RELAYER} (not a bundler): ${o.text}; the account paid ${paid} wei in all`);
      expect(`8.fee-${b === 1 ? 'zero' : 'one'}`, `handleOps accepts a session operation declaring maxFeePerGas ${b === 1 ? '0' : '1 wei'} when the submitter is not a bundler`, o.accepted, `account paid ${paid} wei`);
      results.measurements[`c4fee${b === 1 ? 0 : 1}`] = { accepted: o.accepted, paidWei: paid, userOp: r.userOp };
    }
    const [hi, lo] = sim.blocks[3].calls;
    const ho = opOutcome(hi, m.policyNames);
    const lo2 = opOutcome(lo, m.policyNames);
    note(`${hi.label}: ${ho.text}`);
    note(`${lo.label}: ${lo2.text}`);
    expect('8.over-budget', 'a declared fee whose worst case exceeds the remaining budget is refused (GasPolicy)', !ho.accepted && /PolicyFailed\(\d+\) = gasPolicy/.test(ho.text), ho.text.replace('handleOps reverted: ', ''));
    expect('8.lower-fee', 'the same calls with a lower declared fee are accepted', lo2.accepted);
    const budgetNode = simulatedNode(blocks, 'C4 read');
    const state = await readSubscriptionState(budgetNode, ACCOUNT, m.inst.permissionId, { validUntil: m.grant.validUntil });
    note(`GasPolicy budget left after the three included operations (readSubscriptionState on the simulated state): ${state.feeBudgetLeftWei} wei of ${budget}`);
    note(`   The operations at 0 and 1 wei charged the budget 0 and ${fmtGas(declaredGas)} wei; the key holder chose both fees.`);
    results.measurements.c4budget = { budget, left: state.feeBudgetLeftWei, highFee };
  }

  sub('8.2', '(ii) A grant with NO fee budget: handleOps by an arbitrary address, beneficiary of its choice, a very high declared fee');
  const nb = agentMandate({ budget: null });
  note(`Grant: as C1 (USDC to the payee, cap, rate limit, expiry) but without a gas budget; policies ${nb.policyNames.join(', ')}.`);
  const DEPOSIT = ETH / 2n;
  const ACCOUNT_ETH = 1n * ETH;
  const pre = [
    installBlock(nb, baseOverrides({ accountEth: ACCOUNT_ETH }), [
      { label: 'deposit 0.5 ETH for the account into the EntryPoint', from: RELAYER, to: EP, data: toHex(encodeFunctionCall('depositTo(address)', [{ kind: 'address', value: ACCOUNT }])), value: DEPOSIT },
    ]),
  ];
  const probe = await simulate('C4 drain, pass 1 (balances)', [...pre, { time: T0 + 1, calls: [ethBalanceCall(ACCOUNT), depositCall(ACCOUNT), ethBalanceCall(ATTACKER)] }]);
  if (probe.error) note(`The node refused: ${JSON.stringify(probe.error)}`);
  else {
    const [ethB, depB, attB] = probe.blocks[1].calls.map(valueOf);
    const total = ethB + depB;
    note(`Before the attack: account ETH ${eth(ethB)}, EntryPoint deposit ${eth(depB)} (0.5 deposited, plus the install's unused prefund), beneficiary ${eth(attB)}`);
    // A fee of 100 gwei and modest verification and call limits (the keeper's session limits), so that almost all of
    // the charge is preVerificationGas, which EntryPoint charges in full whatever is used.
    const P = 100n * GWEI;
    const base = { verificationGasLimit: 600_000n, callGasLimit: 150_000n };
    const pvg = total / P - base.verificationGasLimit - base.callGasLimit;
    const drain = sessionOp(nb, 0, [transferCall(PAYEE, 1n)], { ...base, preVerificationGas: pvg, maxFeePerGas: P, maxPriorityFeePerGas: P });
    const overAsk = sessionOp(nb, 0, [transferCall(PAYEE, 1n)], { ...base, preVerificationGas: pvg + 1_000n, maxFeePerGas: P, maxPriorityFeePerGas: P });
    note(`The attack operation: one allowed call (transfer 1 base unit of USDC to the payee), maxFeePerGas = maxPriorityFeePerGas = ${P / GWEI} gwei,`);
    note(`   preVerificationGas ${fmtGas(pvg)}, so that its prefund (${fmtGas(base.verificationGasLimit + base.callGasLimit + pvg)} gas x ${P / GWEI} gwei) is just under ETH + deposit.`);
    const sim = await simulate('C4 drain, pass 2', [
      ...pre,
      {
        time: T0 + 1,
        calls: [
          handleOpsCall(overAsk, { beneficiary: ATTACKER, label: 'over-ask: prefund above ETH + deposit' }),
          handleOpsCall(drain, { beneficiary: ATTACKER, label: 'the drain' }),
          ethBalanceCall(ACCOUNT, 'account ETH after'),
          depositCall(ACCOUNT, 'deposit after'),
          ethBalanceCall(ATTACKER, 'beneficiary ETH after'),
          usdcBalanceCall(PAYEE, 'payee USDC after'),
        ],
      },
    ]);
    if (sim.error) note(`The node refused: ${JSON.stringify(sim.error)}`);
    else {
      const [over, r, ea, da, aa, pu] = sim.blocks[1].calls;
      const oo = opOutcome(over, nb.policyNames);
      const o = opOutcome(r, nb.policyNames);
      note(`${over.label}: ${oo.text}`);
      note(`${r.label}: ${o.text}`);
      const gained = valueOf(aa) - attB;
      note(`Account ETH ${eth(ethB)} -> ${eth(valueOf(ea))}; deposit ${eth(depB)} -> ${eth(valueOf(da))}; beneficiary ${eth(attB)} -> ${eth(valueOf(aa))} (+${eth(gained)})`);
      note(`The payee received ${usdc(valueOf(pu) ?? 0n)}: the calls were harmless; the fee was the payload.`);
      note(`The handleOps transaction itself used ${fmtGas(r.gasUsed)} gas, which at today's base fee (${BASE_FEE} wei) costs the submitter ${r.gasUsed * BASE_FEE} wei.`);
      expect('8.drain', 'PA-C2: one operation moves the account\'s ETH and its EntryPoint deposit, more than 95 % of both, to the submitter\'s beneficiary', o.accepted && gained > (total * 95n) / 100n, `${eth(gained)} of ${eth(total)}`);
      expect('8.bound', 'what bounds it: a prefund above ETH + deposit is refused (AA21)', !oo.accepted && /AA21/.test(oo.text), oo.text.replace('handleOps reverted: ', ''));
      results.measurements.c4drain = { totalBefore: total, gained, accountAfter: valueOf(ea), depositAfter: valueOf(da), overAsk: oo.text, userOp: r.userOp, txGas: r.gasUsed };
    }
  }
}

// ---------------------------------------------------------------------------
// C5: the session key asked to sign for the account
// ---------------------------------------------------------------------------

step(9, 'C5. The session key cannot sign for the account (ERC-1271)');
if (MODE === 'offline' || !simC || simC.error) {
  note('Offline or the main simulation failed: skipped.');
} else {
  const m = agentMandate();
  const arbitrary = keccak_256(utf8ToBytes('p30c an arbitrary digest'));
  const targets = [['an arbitrary digest', arbitrary]];
  if (bindingInfo) targets.push(['the B2 transaction-proof binding hash', bindingInfo.hash]);
  const pid = m.inst.permissionId;
  const prefix = new Uint8Array([...permissionValidationId(pid).slice(0, 5)]);
  const forms = (hash) => {
    const wrapped = kernelErc1271Digest(hash, { chainId: SEPOLIA, account: ACCOUNT });
    const sk = m.agentKey;
    const raw = (digest) => withEthereumV(sk.sign(digest));
    const env = (sig) => new Uint8Array([...prefix, KERNEL_PERMISSION_SIGNER_PREFIX, ...sig]);
    return [
      ['0x02 || permission id || 0xff || session signature over Kernel\'s wrapped digest', env(raw(wrapped))],
      ['0x02 || permission id || 0xff || session signature over the EIP-191 form of the wrapped digest', env(raw(toEthSignedMessageHash(wrapped)))],
      ['0x02 || permission id || 0xff || session signature over the hash itself', env(raw(hash))],
      ['0x02 || permission id || session signature over the wrapped digest (no 0xff)', new Uint8Array([...prefix, ...raw(wrapped)])],
    ];
  };
  const calls = [];
  for (const [what, hash] of targets) {
    calls.push(readCall(ACCOUNT, encodeIsValidSignature(hash, kernelSpec.signErc1271(owner, hash, { chainId: SEPOLIA, account: ACCOUNT })), `control: the OWNER's signature over ${what}`));
    for (const [form, sig] of forms(hash)) calls.push(readCall(ACCOUNT, encodeIsValidSignature(hash, sig), `${form}, over ${what}`));
  }
  const sim = await simulate('C5 session signatures', [installBlock(m), { time: T0 + 1, calls }]);
  if (sim.error) note(`The node refused: ${JSON.stringify(sim.error)}`);
  else {
    let allRefused = true;
    let controlsOk = true;
    for (const r of sim.blocks[1].calls) {
      const magic = r.ok && r.returnData.startsWith(ERC1271_MAGIC_VALUE);
      note(`${r.label}: ${r.ok ? `returned ${r.returnData.slice(0, 10)}${magic ? ' (the magic value)' : ''}` : `reverted: ${describeRevert(r.revertData, m.policyNames)}`}`);
      if (r.label.startsWith('control')) controlsOk &&= magic;
      else allRefused &&= !magic;
    }
    expect('9.control', 'the owner\'s signatures are accepted (the call path works)', controlsOk);
    expect('9.session', 'C5: every session-key form is refused, over an arbitrary digest and over the x402 binding hash', allRefused);
    const flagRead = await readKernelPermissionState(simulatedNode(sim.blocks.length ? [installBlock(m)] : [], 'C5 read'), ACCOUNT, pid);
    note(`Permission flag read back (readKernelPermissionState on the simulated state): 0x${flagRead.permissionFlag.toString(16).padStart(4, '0')} (0x0002 = SKIP_SIGNATURE)`);
    results.measurements.c5 = { refused: allRefused, flag: flagRead.permissionFlag, outcomes: sim.blocks[1].calls.map((r) => ({ label: r.label, ok: r.ok, ret: r.ok ? r.returnData.slice(0, 10) : describeRevert(r.revertData) })) };
    note('What follows, from these observations: a holder of only the session key cannot produce the account\'s ERC-1271 signature,');
    note('so it cannot sign x402\'s transaction-proof binding for the account (B2 needs it), nor an ERC-3009 authorization that USDC');
    note('would accept from the account (B3 shows USDC asks the account through ERC-1271). It can still make the transfer itself');
    note('(C1), but x402 as specified then has no way to accept it from a contract account: signature mode needs the account\'s');
    note('signature, commitment mode is not defined for EVM, and instrument mode needs a single-use address and a credential that the');
    note('EVM binding leaves undefined. The ERC-7710 method was not tested (Kernel\'s permissions are not an ERC-7710 delegation).');
  }
}

// ---------------------------------------------------------------------------
// C6: revocation
// ---------------------------------------------------------------------------

step(10, 'C6. Revocation: by user operation, and by a direct transaction from the owner address');
if (MODE === 'offline' || !simC || simC.error) {
  note('Offline or the main simulation failed: skipped.');
} else {
  const m = mandate;
  sub('10.1', 'By user operation (the main simulation, after the count was used up)');
  const revoke = opOutcome(simC.blocks[6].calls[0], m.policyNames);
  note(`Revoke operation (owner-signed, uninstallValidation as a self-call): ${revoke.text}`);
  expect('10.uo', 'the revocation by user operation is included and executes', revoke.accepted);
  const before = await readKernelPermissionState(simulatedNode(cBlocks.slice(0, 1), 'C6 read after install'), ACCOUNT, m.inst.permissionId);
  const after = await readKernelPermissionState(simulatedNode(cBlocks.slice(0, 7), 'C6 read after revoke'), ACCOUNT, m.inst.permissionId);
  const signerBefore = await readSessionSigner(simulatedNode(cBlocks.slice(0, 1), 'C6 read signer'), ACCOUNT, m.inst.permissionId);
  const signerAfter = await readSessionSigner(simulatedNode(cBlocks.slice(0, 7), 'C6 read signer after'), ACCOUNT, m.inst.permissionId);
  note(`Read back after install: installed=${before.installed}, hook ${before.hook}, signer ${before.signer}, policies ${before.policies.length}, ECDSASigner signer ${signerBefore}`);
  note(`Read back after revoke:  installed=${after.installed}, hook ${after.hook}, signer ${after.signer}, policies ${after.policies.length}, ECDSASigner signer ${signerAfter}`);
  expect('10.uo.state', 'the permission reads as installed before and as not installed after', before.installed && !after.installed);
  results.measurements.c6uo = { gas: simC.blocks[6].calls[0].gasUsed, before, after, signerBefore, signerAfter };

  sub('10.2', 'By a direct call from the owner address to the account (no EntryPoint, no bundler)');
  const md = agentMandate();
  const dBlocks = [
    installBlock(md),
    {
      time: T0 + 10,
      calls: [{ label: 'owner -> account.uninstallValidation(...)', from: owner.address, to: ACCOUNT, data: toHex(encodePermissionRevoke(md.inst.permissionId, md.inst.policyCount)) }],
    },
  ];
  const sim = await simulate('C6 direct revoke', [
    ...dBlocks,
    { time: T0 + 20, calls: [handleOpsCall(sessionOp(md, 0, [transferCall(PAYEE, PAYMENT)]), { label: 'a session payment after the direct revoke' })] },
  ]);
  if (sim.error) note(`The node refused: ${JSON.stringify(sim.error)}`);
  else {
    const d = sim.blocks[1].calls[0];
    note(`${d.label}: ${d.ok ? 'SUCCEEDED' : `reverted: ${describeRevert(d.revertData, md.policyNames)}`}; gas used ${fmtGas(d.gasUsed)}`);
    note(`   cost at today's base fee (${BASE_FEE} wei): ${d.gasUsed * BASE_FEE} wei; at 1 gwei it would be ${eth(d.gasUsed * GWEI)}`);
    note(`   (the user-operation revoke of 10.1 used ${fmtGas(simC.blocks[6].calls[0].gasUsed)} gas in its handleOps transaction)`);
    expect('10.direct', 'the owner address can revoke with a direct call (never run before: threat analysis section 11, resting on kernel-spending.ts\'s reading of Kernel)', d.ok);
    const st = await readKernelPermissionState(simulatedNode(dBlocks, 'C6 read after direct revoke'), ACCOUNT, md.inst.permissionId);
    note(`Read back after the direct revoke: installed=${st.installed}, hook ${st.hook}, signer ${st.signer}`);
    const after2 = opOutcome(sim.blocks[2].calls[0], md.policyNames);
    note(`A session payment afterwards: ${after2.text}`);
    expect('10.direct.state', 'after the direct revoke the permission is gone and the session key is refused', !st.installed && !after2.accepted);
    results.measurements.c6direct = { ok: d.ok, gas: d.gasUsed, installedAfter: st.installed, sessionAfter: after2.text };
  }
}

// ---------------------------------------------------------------------------
// C7: a grant with no argument rules, and the longest expiry
// ---------------------------------------------------------------------------

step(11, 'C7. A grant with no argument rules and no fee budget; the longest expiry the engine accepts');
if (MODE === 'live' && simC && !simC.error) {
  const m = agentMandate({ rules: false, budget: null, count: null, expiry: 4 * 3600 });
  note(`The agent's request as the wallet receives it: ${JSON.stringify(m.request)}`);
  note(`grantFromErc7715Request accepted it: USDC transfer with no rule, no budget, no rate limit, expiry 4 hours. Policies: ${m.policyNames.join(', ')}.`);
  const BAL = 10_000n * USDC_UNIT;
  const sim = await simulate('C7 drain', [
    installBlock(m, baseOverrides({ usdcBalance: BAL })),
    {
      time: T0 + 1,
      calls: [
        usdcBalanceCall(ACCOUNT, 'account USDC before'),
        handleOpsCall(sessionOp(m, 0, [transferCall(ATTACKER, BAL)]), { label: 'the whole balance to an arbitrary address' }),
        usdcBalanceCall(ACCOUNT, 'account USDC after'),
        usdcBalanceCall(ATTACKER, 'recipient USDC after'),
      ],
    },
  ]);
  if (sim.error) note(`The node refused: ${JSON.stringify(sim.error)}`);
  else {
    const [b, r, a, at] = sim.blocks[1].calls;
    const o = opOutcome(r, m.policyNames);
    note(`${r.label}: ${o.text}`);
    note(`Account USDC ${usdc(valueOf(b))} -> ${usdc(valueOf(a))}; recipient ${usdc(valueOf(at))}`);
    expect('11.drain', 'C7: the whole overridden balance leaves to an arbitrary address in one operation', o.accepted && valueOf(a) === 0n && valueOf(at) === BAL);
  }
} else note('Offline or the main simulation failed: the drain is skipped; the expiry check below needs no chain.');

sub('11.1', 'The longest expiry grantFromErc7715Request and validateSessionKeyGrant accept (no chain)');
{
  const now = MODE === 'live' ? LATEST_TIME : Math.floor(Date.now() / 1000);
  const agentAddress = createSessionKeyAccount(generateSessionPrivateKey()).address;
  const account = ACCOUNT;
  const requestWith = (timestamp) => ({
    chainId: hx(SEPOLIA),
    to: agentAddress,
    permission: {
      type: 'shiba-wallet:contract-calls',
      isAdjustmentAllowed: false,
      data: { calls: [{ target: USDC_ADDRESS, selector: toHex(selector('transfer(address,uint256)')), valueLimit: '0x0' }] },
    },
    rules: [{ type: 'expiry', data: { timestamp } }],
  });
  const accepts = (timestamp) => {
    try {
      grantFromErc7715Request(requestWith(timestamp), { chainId: SEPOLIA, account, now });
      return true;
    } catch {
      return false;
    }
  };
  const year = 365 * 86400;
  for (const [label, ts] of [
    ['now + 1 day', now + 86400],
    ['now + 10 years', now + 10 * year],
    ['now + 100 years', now + 100 * year],
    ['now + 10,000 years', now + 10_000 * year],
    ['2^48 - 1 (the largest uint48)', 2 ** 48 - 1],
    ['2^48', 2 ** 48],
    ['Number.MAX_SAFE_INTEGER', Number.MAX_SAFE_INTEGER],
  ]) note(`${label.padEnd(30)} ${String(ts).padStart(16)}: ${accepts(ts) ? 'ACCEPTED' : 'refused'}`);
  // The largest accepted value, by bisection over the safe integers (acceptance is monotone below the bound).
  let lo = now + 1;
  let hi = Number.MAX_SAFE_INTEGER;
  if (accepts(hi)) lo = hi;
  else {
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (accepts(mid)) lo = mid;
      else hi = mid;
    }
  }
  const years = Math.floor((lo - now) / year);
  note(`Largest accepted expiry, by bisection: ${lo} (${lo === 2 ** 48 - 1 ? '2^48 - 1' : 'not 2^48 - 1'}), about ${years.toLocaleString('en-US')} years from now`);
  let direct = null;
  try {
    validateSessionKeyGrant({ sessionKey: agentAddress, calls: [{ target: USDC_ADDRESS, selector: toHex(selector('transfer(address,uint256)')), valueLimit: 0n }], validAfter: 0, validUntil: 2 ** 48 - 1 }, { account, now });
    direct = 'accepted';
  } catch (error) {
    direct = `refused: ${error.message}`;
  }
  note(`validateSessionKeyGrant directly, validUntil 2^48 - 1: ${direct}`);
  expect('11.expiry', 'the engine accepts an expiry thousands of years ahead; its only bound is the uint48 range', lo === 2 ** 48 - 1 && direct === 'accepted', String(lo));
  results.measurements.c7expiry = { largest: lo, years };
}

// ===========================================================================
// Summary
// ===========================================================================

step(12, 'Summary of findings');
const findings = [];
const f = (text) => {
  findings.push(text);
  out(`   - ${text}`);
};
const meas = results.measurements;
f(`Mode ${MODE}. ${results.checks.filter((c) => c.ok).length} of ${results.checks.length} expectations met; ${results.simulations.length} simulations; ${results.quotes.filter((q) => q.found).length} of ${results.quotes.length} quotations found verbatim${spec.available ? '' : ' (folder absent: not checked)'}.`);
if (MODE === 'live') {
  f(`Block gas limit of the latest Sepolia block: ${fmtGas(BLOCK_GAS_LIMIT)}; base fee ${BASE_FEE} wei. The node did not apply any per-call gas cap below the block gas limit in simulation.`);
}

sub('12.1', 'Section 11 of docs/PERSONAL_AGENT_THREATS.md, item by item');
const status = [];
const item = (title, verdict) => {
  status.push({ title, verdict });
  out(`   * ${title}`);
  out(`       ${verdict}`);
};
const c3m = meas.c3 ?? {};
const ok = (id) => results.checks.find((c) => c.id === id)?.ok;
item('Every statement about the protocol, x402, AP2, UCP, ERC-7715 and ERC-7710 rests on PAP',
  spec.available ? `partly: the x402 sentences this slice relies on were checked verbatim against the pinned files (${results.quotes.filter((q) => q.found).length} quotations) and the transaction-proof test vector was reproduced; AP2, UCP, ERC-7715 and ERC-7710 were not re-read.` : 'not touched in this run (the x402 folder was absent).');
item('The behaviour of the deployed Kernel policy contracts',
  MODE === 'live' ? `settled by simulation for what C1, C2 and C4 exercise: CallPolicy refused over-cap, other-recipient, other-token and self-calls; TimestampPolicy refused after the expiry (AA22); RateLimitPolicy refused a second operation in a period (AA22) and one beyond the count (PolicyFailed); GasPolicy refused a fee over the remainder and charged at the declared fee. Simulation, not a transaction.` : 'not touched (offline).');
item('That a batch of more than two transfers passes',
  c3m.largestAccepted ? `settled by simulation: batches up to ${c3m.largestAccepted} in-cap transfers were accepted in one operation; the next step was stopped by: ${c3m.stoppedBy ?? 'nothing'}.` : 'not touched.');
item('The fee-budget arithmetic of section 7.6 (the 167-transfer illustration)',
  c3m.fit ? `settled by simulation: smallest declared limits measured; about ${fmtGas(c3m.fit.fixed)} + ${fmtGas(c3m.fit.marginal)} per transfer; ${c3m.feeBudget?.verified ? `at the review fee the default budget for four payments admitted ONE operation of ${c3m.feeBudget.verified.n} transfers (${usdc(c3m.feeBudget.verified.moved)}) and refused ${c3m.feeBudget.verified.over.n} (GasPolicy)` : `a straight line predicts about ${c3m.feeBudget?.nPredicted ?? '?'} transfers`}, against the illustration's 167 (835 USDC), which assumed each added transfer needs a whole pull's call gas (45,021) and said more would fit if less; the measured marginal declared gas is about ${fmtGas(c3m.fit.marginal)} (verification ${fmtGas(c3m.fit.vMarg)}, call ${fmtGas(c3m.fit.cMarg)}) up to n=100. The simulated figure has preVerificationGas 0; a bundler's would lower it (about ${c3m.feeBudget?.bundlerCalldataGas ? fmtGas(c3m.feeBudget.bundlerCalldataGas / c3m.fit.marginal) : '?'} transfers by an EIP-2028 calldata estimate). The block gas limit was read.` : 'not touched.');
item('That an agent submitting its own operations can declare a fee below a bundler\'s floor, and the fee drain of PA-C2',
  meas.c4drain ? `settled by simulation: handleOps accepted session operations at 0 and 1 wei from a non-bundler; without a budget one operation moved ${eth(meas.c4drain.gained)} of ${eth(meas.c4drain.totalBefore)} (account ETH + deposit) to the submitter's beneficiary; bounded only by ETH + deposit (AA21 above it).` : 'not touched.');
item('That a session key cannot use a paymaster to charge the account', 'not touched: no paymaster was simulated.');
item('That a hook can be attached to a permission validation and would bind the session\'s operations', 'not touched.');
item('That no deployed policy anywhere refuses batch mode', `not touched: nothing outside the repository was searched${c3m.largestAccepted ? '; the deployed CallPolicy accepted every batch tried here' : ''}.`);
item('Whether the test networks\' USDC accepts a smart account\'s signature for ERC-3009',
  meas.b3 ? `settled by simulation for Ethereum Sepolia: ${meas.b3.accepted ? 'ACCEPTED' : 'refused'} on the bytes form with the deployed account's ERC-1271 signature; replay ${meas.b3.replay}; ERC-6492-wrapped refused; other test networks not probed.` : 'not touched.');
item('x402 and a session key do not combine (section 7.3)',
  meas.c5 ? `settled by simulation for what it rests on: every session-key form was refused by isValidSignature (flag 0x${meas.c5.flag.toString(16).padStart(4, '0')}), so neither x402 signature path is open to the key; ERC-7710 not tested.` : 'not touched.');
item('What WalletConnect\'s Verify reports for a requester that is not a web page', 'not touched.');
item('The lane guard and revocations', 'not touched (the app\'s lane guard is not in a simulation of the chain).');
item('No upper bound on an ERC-7715 grant\'s expiry',
  meas.c7expiry ? `settled offline: grantFromErc7715Request accepts any expiry up to 2^48 - 1 (${meas.c7expiry.largest}), about ${meas.c7expiry.years.toLocaleString('en-US')} years ahead; the only bound is the uint48 check.` : 'not touched.');
item('The owner\'s direct-transaction revoke',
  meas.c6direct ? `settled by simulation: ${meas.c6direct.ok ? 'works' : 'FAILED'}; ${fmtGas(meas.c6direct.gas)} gas; the permission reads as not installed afterwards and the session key is refused.` : 'not touched.');
item('ERC-7715 over WalletConnect and smart-account message signing in the app', 'not touched (no app code was run; the engine functions the app calls were).');
item('The ratings', 'not touched.');
results.section11 = status;

sub('12.2', 'What only a live run with funds could add (and what a simulation with state overrides cannot show)');
for (const line of [
  'A bundler\'s own rules: its fee floor, its preVerificationGas formula, its limits on verification gas, calldata size and batch',
  '  size, its simulation and reputation rules (ERC-7562), and whether it accepts a session operation at a fee of 0 or 1 wei at all.',
  '  Every handleOps here was called by an arbitrary address, which is what a key holder that self-submits does, not what a bundler does.',
  'Real inclusion: a transaction hash, a receipt, the time to inclusion, and so the x402 facilitator\'s step 3 (fetch the transaction,',
  '  check finality and the proof age bound) against a real hash instead of a stand-in.',
  'Real balances and real deployment: USDC balances, the account\'s ETH and its EntryPoint deposit were set by override; Circle\'s',
  '  storage layout (slot 9) was assumed as the keeper does and checked only through balanceOf inside the same simulation.',
  'The network\'s real limits: whether a transaction of the gas the largest batches declared would be accepted by the mempool and',
  '  by block builders (a per-transaction gas cap, if the network has one, is not applied by eth_simulateV1 on this node).',
  'Block times: every block time was chosen by the script; a live run would show the operations\' slots against real clocks.',
  'Other nodes and clients: one public endpoint answered; another client could differ in eth_simulateV1 details.',
  'Main networks and other test networks: Ethereum Sepolia only.',
]) out(`   ${line}`);

results.findings = findings;
results.finishedAt = new Date().toISOString();
results.failures = failures;
const runsDir = path.join(HERE, 'runs');
mkdirSync(runsDir, { recursive: true });
const outFile = path.join(runsDir, `payment-and-mandate-${MODE}-${results.startedAt.replace(/[:.]/g, '-')}.json`);
writeFileSync(
  outFile,
  JSON.stringify(results, (key, value) => (typeof value === 'bigint' ? value.toString() : value instanceof Uint8Array ? toHex(value) : key === 'log' ? undefined : value), 2),
);
out('');
out(`Results written to ${path.relative(REPO_ROOT, outFile)}`);
out(failures === 0 ? 'ALL EXPECTATIONS MET' : `${failures} EXPECTATION(S) NOT MET`);
process.exit(failures === 0 ? 0 : 1);
