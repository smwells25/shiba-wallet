/**
 * Phase 30 prototype, third slice: a short sequence of REAL operations on
 * Ethereum Sepolia for shapes B and C of docs/PERSONAL_AGENT_PROTOCOL.md
 * section 7, with a THROWAWAY wallet, in native test ETH. Throwaway code for an
 * evaluation; it is not part of the app, the engine or `npm test`. README.md
 * in this folder ("The third slice") says how it is run and cleaned up.
 *
 * MODES (the first argument; the default is `plan`):
 *   plan         Reads the phrase file named by MNEMONIC_FILE, derives the
 *                addresses, prints which of them must be funded and with how
 *                much, reads their balances and the current fee. Sends
 *                nothing and contacts no bundler.
 *   dry-run      The whole live sequence for the PUBLIC test phrase's
 *                account, run by the same code against a simulated chain:
 *                every node read and every bundler call is answered by
 *                eth_simulateV1 on a public Sepolia node, with state
 *                overrides. No bundler, nothing signed for broadcast is sent.
 *   live         The real sequence. Runs only when BOTH the argument `live`
 *                is given AND PERSONAL_AGENT_LIVE=1 is set. Needs
 *                MNEMONIC_FILE (a throwaway phrase; the public test phrase is
 *                refused), SWEEP_TO, and a bundler from BUNDLER_URL or
 *                ZERODEV_PROJECT_ID (as scripts/testnet/subscription-keeper.mjs
 *                takes it).
 *   revoke-only <permission id>
 *                Live gating as above. The owner address's direct
 *                uninstallValidation transaction of step 7, for cleaning up
 *                after an interrupted run. Needs no bundler.
 *   sweep-only   Live gating as above. Step 8 alone (needs the bundler and
 *                SWEEP_TO), for cleaning up after an interrupted run.
 *   new-phrase   Writes a fresh random BIP-39 phrase to MNEMONIC_FILE (mode
 *                0600, never over an existing file) without printing it.
 *   self-test    Offline checks of the gates, the caps, the masking and the
 *                refusal stages with stub transports. No network, no file
 *                other than temporary ones it deletes.
 *
 * THE LIVE SEQUENCE (each step printed with what was sent, the user
 * operation hash, the transaction hash, the block, the gas used and the fee
 * paid; each receipt re-read on a second node before the next step):
 *   1. Pre-flight: chain ids of both nodes and the bundler, balances against
 *      what `plan` printed, the caps.
 *   2. Shape B: one owner-signed user operation that deploys the account if
 *      needed and pays 0.0001 test ETH to the payee for a mock operation
 *      (first slice's approval schema); x402's transaction-proof binding over
 *      the real bundle transaction hash, signed as the account and verified
 *      with ecrecover and isValidSignature at the latest block; the
 *      facilitator's third step for an internal native transfer (receipt,
 *      debug_traceTransaction, trace_transaction).
 *   3. Shape C: one owner-signed user operation installing a grant for a key
 *      the agent made in memory (native transfer to the payee only, at most
 *      0.0001 test ETH per transfer, one operation per 60 s, 3 operations,
 *      expiry two hours, the subscription template's fee budget); read back.
 *   4. The agent pays 0.00005 test ETH within the mandate.
 *   5. The agent tries a second operation in the same period, a transfer
 *      over the cap and a transfer to another address; each must be refused.
 *   6. After the period: ONE session operation carrying TWO transfers of
 *      0.00005 test ETH; the outcome is recorded either way.
 *   7. The owner address revokes with an ordinary transaction
 *      (uninstallValidation); read back; one more session operation must be
 *      refused.
 *   8. Sweep: the remaining test ETH, less the fee, to SWEEP_TO.
 *   9. Summary against the caps, and what the bundler did.
 *
 * SAFETY RULES OF THE LIVE PATH: every user operation is built, estimated
 * and signed in memory first (the engine's SmartAccountClient with a
 * beforeSend hook that captures it and stops it); its fee fields and worst
 * case are printed and checked against the caps BEFORE the signature
 * (beforeSign) and the EXACT signed operation is then submitted (its
 * userOpHash is recomputed and compared first), so the signed fee fields
 * are the printed ones. A bundler refusal is recorded verbatim (masked) and
 * never retried with other parameters; anything unexpected stops the run and
 * prints the state (what was sent, what is installed, how to revoke, how to
 * sweep). The agent's key exists only in this process's memory and is never
 * written anywhere. Each step's result is written to runs/ as soon as it is
 * known; the file holds only public facts.
 *
 * NETWORK: the Sepolia node in NODE_URL (default the public, keyless
 * publicnode endpoint), the second node in NODE_URL_2 (default Tenderly's
 * keyless public gateway; it must be keyless), and in live and sweep-only
 * the bundler. Each transport allows only a fixed list of methods; the
 * global fetch throws. This script never reads the project's secrets folder.
 *
 * Run from the repository root after `npm run build`.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import {
  ChainRegistry,
  HdKeyring,
  createMnemonic,
  evmKeyProvider,
  isValidMnemonic,
  toChecksumAddress,
} from '../../../packages/core/dist/index.js';
import {
  ENTRYPOINT_V07,
  ERC1271_MAGIC_VALUE,
  KERNEL_PERMISSION_MODULES,
  NodeClient,
  SUBSCRIPTION_NATIVE,
  SmartAccountClient,
  createKernelAccountSpec,
  createSessionKeyAccount,
  decodeRevertReason,
  ecrecoverMatches,
  encodeFunctionCall,
  encodeIsValidSignature,
  encodePermissionRevoke,
  generateSessionPrivateKey,
  getUserOpHash,
  grantFromErc7715Request,
  grantToErc7715Request,
  hashEip191Message,
  kernelSessionSpec,
  packInitCode,
  packPaymasterAndData,
  packUint128Pair,
  predictKernelAddress,
  prepareKernelPermissionInstall,
  readKernelPermissionState,
  readSessionSigner,
  readSubscriptionState,
  requiredPrefund,
  signEip1559,
  signHashForSmartAccount,
  subscriptionAllowedCall,
  toBytes,
  toHex,
  toRpcUserOperation,
  typedDataDigest,
  unwrapErc6492Signature,
  verifyKernelDeployment,
} from '../../../packages/chains-evm/dist/index.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const SCRIPT = 'scripts/prototypes/personal-agent/live-run.mjs';
const MODES = ['plan', 'dry-run', 'live', 'revoke-only', 'sweep-only', 'new-phrase', 'self-test'];
const LIVE_GATED = new Set(['live', 'revoke-only', 'sweep-only']);

const SEPOLIA = 11155111n;
const SEPOLIA_CAIP2 = 'eip155:11155111';
const EP = ENTRYPOINT_V07;
const GWEI = 1_000_000_000n;
const ETH = 10n ** 18n;
const DEFAULT_NODE_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
const DEFAULT_NODE_URL_2 = 'https://sepolia.gateway.tenderly.co';
const PUBLIC_TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
/** ERC-7528's address for the native currency, which x402's EVM binding uses as `asset` for native ETH. */
const NATIVE_ASSET = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
/**
 * Addresses of the project's own wallets, from the public records
 * (scripts/testnet/parallel-lanes-smoke.mjs, subscription-keeper.mjs and
 * AGENTS.md): a phrase that derives any of them is not a throwaway.
 */
const PROJECT_ADDRESSES = [
  '0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C',
  '0xc995E49acA5C888F4FF1E50E8467E9fFc31CC5AC',
  '0x1D723b78e1D0D84Fd0531e2686285fb1B6414106',
  '0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA',
  '0x0C66dA7a001fae566dfd21155A36a84770695268',
].map((a) => a.toLowerCase());

// Amounts (wei).
const PAYMENT_B = 100_000_000_000_000n; // 0.0001 test ETH, step 2
const MANDATE_CAP = 100_000_000_000_000n; // 0.0001 test ETH per transfer, step 3
const PAYMENT_C = 50_000_000_000_000n; // 0.00005 test ETH, steps 4 to 7
const OVER_CAP = MANDATE_CAP + 1n; // step 5
const PERIOD_SECONDS = 60;
const COUNT = 3;
const EXPIRY_SECONDS = 2 * 3600;
/** Slot 0 of the rate limit opens this long after the install is quoted, so that step 5's first attempt falls well inside slot 1's wait. */
const START_LEAD_SECONDS = 120;
/** Step 5's second-operation attempt is made only when the next slot is at least this far away. */
const SAME_PERIOD_SAFETY_SECONDS = 25;

// Caps (wei and gas). Everything `plan` prints follows from these.
/** The most the whole run may move to the payee (and, conservatively, to any address other than SWEEP_TO). */
const PAYEE_CAP = 500_000_000_000_000n; // 0.0005 test ETH
/** No operation or transaction is signed with a maxFeePerGas above this. */
const FEE_CEILING = 100_000_000n; // 0.1 gwei
/** The most gas (the sum of the signed limits, or a transaction's gas limit) each kind of send may declare. */
const GAS_CAPS = {
  pay: 2_000_000n,
  install: 6_000_000n,
  session: 1_500_000n,
  sweep: 1_000_000n,
  ownerTx: 500_000n,
};
/** The sends the account pays for, in order, with their caps. */
const ACCOUNT_SENDS = [
  ['step 2, payment (and deployment)', 'pay'],
  ['step 3, install', 'install'],
  ['step 4, agent payment', 'session'],
  ['step 5, second operation in the same period', 'session'],
  ['step 5, over the cap', 'session'],
  ['step 5, another address', 'session'],
  ['step 6, the batch', 'session'],
  ['step 7, a session operation after the revoke', 'session'],
  ['step 8, sweep', 'sweep'],
];
const ACCOUNT_FEE_ALLOWANCE = ACCOUNT_SENDS.reduce((s, [, kind]) => s + GAS_CAPS[kind] * FEE_CEILING, 0n);
const OWNER_FEE_ALLOWANCE = GAS_CAPS.ownerTx * FEE_CEILING;
/** The fee allowance of a run: every planned send at its gas cap and the fee ceiling. */
const FEE_ALLOWANCE = ACCOUNT_FEE_ALLOWANCE + OWNER_FEE_ALLOWANCE;
/** What the account must hold (balance plus EntryPoint deposit) before a run. */
const ACCOUNT_NEED = PAYEE_CAP + ACCOUNT_FEE_ALLOWANCE;
/** What the owner address must hold: the direct revoke, twice (one spare for revoke-only). */
const OWNER_NEED = 2n * OWNER_FEE_ALLOWANCE;
/** The sweep leaves this much gas worth of value behind so that the bundler's estimate, which may simulate with larger limits, still passes. */
const SWEEP_MARGIN_GAS = 10_000_000n;
/** app/src/wallet/aa.ts AA_DEPOSIT_TOPUP_VERIFICATION_GAS, as scripts/testnet/parallel-lanes-smoke.mjs carries it. */
const DEPOSIT_TOPUP_GAS = 40_000n;
/** app/src/wallet/aa.ts AA_FEE_FLOOR_HEADROOM_PERCENT. */
const FEE_HEADROOM_PERCENT = 100n;

const USEROP_RECEIPT_TIMEOUT_S = 300;
const NODE_RECEIPT_TIMEOUT_S = 120;

const NODE_METHODS_READ = [
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getCode',
  'eth_call',
  'eth_getBalance',
  'eth_getTransactionCount',
  'eth_estimateGas',
  'eth_maxPriorityFeePerGas',
  'eth_gasPrice',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'debug_traceTransaction',
  'trace_transaction',
];
const BUNDLER_METHODS = [
  'eth_chainId',
  'eth_supportedEntryPoints',
  'eth_estimateUserOperationGas',
  'eth_sendUserOperation',
  'eth_getUserOperationReceipt',
  'pimlico_getUserOperationGasPrice',
  'eth_maxPriorityFeePerGas',
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** A refusal: a plain sentence; nothing further is done. */
class Refusal extends Error {
  constructor(message) {
    super(message);
    this.name = 'Refusal';
  }
}
/** Something that should not happen happened: the run stops and prints its state. */
class Unexpected extends Error {
  constructor(message) {
    super(message);
    this.name = 'Unexpected';
  }
}
/** A JSON-RPC failure, keeping the method and the raw answer (masked). */
class RpcError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'RpcError';
    Object.assign(this, info);
  }
}
/** Thrown from the beforeSend hook: the operation is signed and must not be sent from inside the engine. */
class SignedNotSent extends Error {}

const hx = (n) => `0x${BigInt(n).toString(16)}`;
const word = (n) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;
const labelAddress = (label) => toChecksumAddress(keccak_256(utf8ToBytes(label)).slice(12));
const sameAddress = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const fmtGas = (n) => BigInt(n).toLocaleString('en-US');
function fmtUnits(value, decimals) {
  const v = BigInt(value);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const scale = 10n ** BigInt(decimals);
  const frac = (abs % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${abs / scale}${frac ? `.${frac}` : ''}`;
}
const fmtEth = (v) => `${fmtUnits(v, 18)} test ETH`;
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '(unparseable URL)';
  }
};
const jsonReplacer = (_key, value) => (typeof value === 'bigint' ? value.toString() : value instanceof Uint8Array ? toHex(value) : value);
const oneLine = (value) => JSON.stringify(value, jsonReplacer);

// ---------------------------------------------------------------------------
// Masking (the rules of scripts/testnet/parallel-lanes-smoke.mjs makeMasker)
// ---------------------------------------------------------------------------

const SECRET_NAME = /(KEY|SECRET|TOKEN|PROJECT|MNEMONIC|PRIVATE|PASSWORD|ALCHEMY|INFURA|ZERODEV|PIMLICO|_URL$|^URL$|_RPC$)/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const URL_WITH_PATH = /\b(https?:\/\/[^/\s"'<>]+)(\/[^\s"'\\]*)/gi;

/**
 * mask(text): every secret value replaced (the values of environment
 * variables whose names look secret, the bundler URL, the phrase once read),
 * then uuid-shaped strings, then the path and query of every URL. The two
 * default public nodes are not secrets; their paths are still masked, which
 * is harmless (they have none).
 */
export function makeMasker(env, extra = []) {
  const publicValues = new Set([DEFAULT_NODE_URL, DEFAULT_NODE_URL_2]);
  const secrets = new Set(
    [
      ...extra,
      ...Object.entries(env)
        .filter(([name, value]) => typeof value === 'string' && value.length >= 6 && SECRET_NAME.test(name) && !publicValues.has(value))
        .map(([, value]) => value),
    ].filter((v) => typeof v === 'string' && v.length >= 6),
  );
  const mask = (text) => {
    let out = String(text);
    for (const secret of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(secret).join('<masked>');
    return out.replace(UUID, '<masked-id>').replace(URL_WITH_PATH, '$1/<path-masked>');
  };
  mask.add = (value) => {
    if (typeof value === 'string' && value.length >= 6) secrets.add(value);
  };
  return mask;
}

// ---------------------------------------------------------------------------
// Transcript and results
// ---------------------------------------------------------------------------

let mask = makeMasker(process.env);
let results = null;
let resultsFile = null;
let failures = 0;
let currentStep = null;

function out(text = '') {
  console.log(mask(text));
}
function startResults(mode, extra = {}) {
  results = {
    prototype: 'personal-agent live run (shapes B and C with real operations)',
    script: SCRIPT,
    mode,
    startedAt: new Date().toISOString(),
    ...extra,
    caps: {
      payeeCapWei: PAYEE_CAP,
      feeCeilingWeiPerGas: FEE_CEILING,
      gasCaps: GAS_CAPS,
      feeAllowanceWei: FEE_ALLOWANCE,
      accountNeedWei: ACCOUNT_NEED,
      ownerNeedWei: OWNER_NEED,
    },
    steps: [],
    checks: [],
    sent: [],
    refusals: [],
    observations: { fees: [], inclusion: [], traces: [] },
  };
  const runsDir = path.join(HERE, 'runs');
  resultsFile = path.join(runsDir, `live-run-${mode}-${results.startedAt.replace(/[:.]/g, '-')}.json`);
}
/** Writes the results file now (masked; only public facts are ever put in `results`). */
function persist() {
  if (!results || !resultsFile) return;
  mkdirSync(path.dirname(resultsFile), { recursive: true });
  writeFileSync(resultsFile, `${mask(JSON.stringify(results, jsonReplacer, 2))}\n`);
}
function step(number, title) {
  currentStep = { number, title, notes: [], data: {} };
  results?.steps.push(currentStep);
  out('');
  out(`${number}. ${title}`);
  out('='.repeat(Math.min(100, `${number}. ${title}`.length)));
  persist();
}
function sub(title) {
  out('');
  out(`   -- ${title}`);
}
function note(text) {
  out(`   ${text}`);
  currentStep?.notes.push(mask(text));
}
/** A dry-run replacement of something a live run does for real; marked in the transcript. */
function simNote(text) {
  note(`[SIMULATED IN THE DRY RUN] ${text}`);
}
function record(key, value) {
  if (currentStep) currentStep.data[key] = value;
  persist();
}
function expect(id, description, ok, observed = '') {
  results?.checks.push({ id, step: currentStep?.number, description, ok: Boolean(ok), observed: mask(String(observed)) });
  out(`   ${ok ? 'AS EXPECTED' : 'UNEXPECTED '}  [${id}] ${description}${observed !== '' ? ` -- ${observed}` : ''}`);
  if (!ok) failures += 1;
  persist();
  return Boolean(ok);
}

// ---------------------------------------------------------------------------
// The network: one transport per endpoint, each with its own method list
// ---------------------------------------------------------------------------

const platformFetch = globalThis.fetch;
globalThis.fetch = () => {
  throw new Error('The global fetch is disabled in this prototype.');
};

/**
 * A JSON-RPC transport for one endpoint. Refuses any method not on `allow`
 * before a request; keeps the raw answer of an error (masked) and the
 * method, so a refusal is recorded word for word and its stage is known.
 * `noAnswer` marks a failure before any JSON-RPC answer (the outcome of a
 * broadcast is then open).
 */
/**
 * Never retried: the sends, and the trace methods, whose answer is itself a
 * finding (Tenderly's public gateway answered "rate limit exceeded" to both
 * trace methods on 2026-12-19 even when they were its only request, while
 * serving receipts).
 */
const NEVER_RETRIED = new Set(['eth_sendRawTransaction', 'eth_sendUserOperation', 'eth_estimateUserOperationGas', 'debug_traceTransaction', 'trace_transaction', 'debug_traceCall']);
const isRateLimit = (error) => error instanceof RpcError && (error.httpStatus === 429 || error.code === -32005 || /rate limit|too many requests/i.test(error.message));

function makeTransport({ url, label, allow, fetchFn = platformFetch, retryReads = false, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const once = makeTransportOnce({ url, label, allow, fetchFn });
  if (!retryReads) return once;
  /**
   * A node's answer "rate limit exceeded" to a READ is retried with the same
   * parameters after 2, 4, 8, 16 and 30 s (public keyless nodes limit by
   * address). Sends and every bundler call are never retried.
   */
  const transport = async (method, params) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(method, params);
      } catch (error) {
        if (NEVER_RETRIED.has(method) || !isRateLimit(error) || attempt >= 5) throw error;
        transport.rateLimited = (transport.rateLimited ?? 0) + 1;
        await sleep(Math.min(2000 * 2 ** attempt, 30_000));
      }
    }
  };
  transport.label = label;
  transport.host = once.host;
  return transport;
}

function makeTransportOnce({ url, label, allow, fetchFn }) {
  const allowed = new Set(allow);
  const host = hostOf(url);
  let id = 0;
  const transport = async (method, params) => {
    if (!allowed.has(method)) throw new Error(`refused by this script: ${method} is not on the ${label}'s list of allowed methods`);
    const body = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }, jsonReplacer);
    let response;
    let text;
    try {
      response = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(method === 'eth_simulateV1' || method === 'debug_traceCall' ? 180_000 : 60_000),
      });
      text = await response.text();
    } catch (error) {
      throw new RpcError(mask(`${label} (${host}): no answer to ${method}: ${error.message}`), { method, label, noAnswer: true });
    }
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (parsed === null || typeof parsed !== 'object') {
      throw new RpcError(mask(`${label} (${host}): HTTP ${response.status} for ${method}: ${String(text).slice(0, 300)}`), {
        method,
        label,
        httpStatus: response.status,
        raw: mask(String(text).slice(0, 2000)),
        noAnswer: response.status >= 500,
      });
    }
    if (parsed.error) {
      throw new RpcError(mask(`RPC error ${parsed.error.code ?? '(no code)'}: ${parsed.error.message ?? oneLine(parsed.error)} (${method})`), {
        method,
        label,
        code: parsed.error.code,
        data: parsed.error.data,
        raw: mask(String(text).slice(0, 4000)),
        httpStatus: response.status,
      });
    }
    if (!response.ok) {
      throw new RpcError(mask(`${label} (${host}): HTTP ${response.status} for ${method}`), { method, label, httpStatus: response.status, noAnswer: response.status >= 500 });
    }
    return parsed.result;
  };
  transport.label = label;
  transport.host = host;
  return transport;
}

// ---------------------------------------------------------------------------
// Gates (pure or file-only; no network)
// ---------------------------------------------------------------------------

/** The mode and its argument from the command line and the environment. Throws a Refusal. */
export function resolveMode(args, env) {
  const mode = args[0] ?? 'plan';
  if (!MODES.includes(mode)) {
    throw new Refusal(`Unknown mode ${JSON.stringify(mode)}; the modes are ${MODES.join(', ')}. Nothing was read, signed or sent.`);
  }
  const flag = env.PERSONAL_AGENT_LIVE;
  if (flag !== undefined && flag !== '0' && flag !== '1') {
    throw new Refusal(`PERSONAL_AGENT_LIVE must be 1 (live modes) or 0 / unset, not ${JSON.stringify(flag)}. Nothing was read, signed or sent.`);
  }
  if (LIVE_GATED.has(mode) && flag !== '1') {
    throw new Refusal(
      `Mode ${mode} sends real transactions on Ethereum Sepolia. It runs only when BOTH the argument ${mode} is given AND ` +
        `the environment variable PERSONAL_AGENT_LIVE=1 is set. Start it as the README in this folder says (section "The third slice", ` +
        '"How the CTO starts a live run"). Nothing was read, signed or sent.',
    );
  }
  const rest = args.slice(1);
  if (mode === 'revoke-only') {
    const pid = rest[0];
    if (typeof pid !== 'string' || !/^0x[0-9a-fA-F]{8}$/.test(pid) || rest.length !== 1) {
      throw new Refusal('revoke-only takes exactly one argument, the permission id (0x and 8 hex digits) that the run printed. Nothing was read, signed or sent.');
    }
    return { mode, permissionId: pid.toLowerCase() };
  }
  if (rest.length > 0) throw new Refusal(`Mode ${mode} takes no further argument (got ${JSON.stringify(rest.join(' '))}). Nothing was read, signed or sent.`);
  return { mode };
}

const pathInside = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** True when `dir` lies inside any git work tree. */
function insideGitWorkTree(dir) {
  try {
    const top = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return top.length > 0 ? top : null;
  } catch {
    return null;
  }
}

/**
 * Checks MNEMONIC_FILE's path before anything is read from it: refused when
 * it is unset, lies in a folder named .dev-wallet (before or after links are
 * resolved), lies inside this repository or any other git work tree, is not
 * a regular file, or can be read by other users. `mustExist` false (the
 * new-phrase mode) requires that it does NOT exist yet.
 */
export function checkPhrasePath(filePath, { repoRoot = REPO_ROOT, mustExist = true } = {}) {
  if (!filePath) {
    throw new Refusal('Set MNEMONIC_FILE to the path of a file that holds a throwaway BIP-39 phrase (the new-phrase mode makes one). Nothing was read.');
  }
  const resolved = path.resolve(filePath);
  const hasSecretsFolder = (p) => p.split(path.sep).includes('.dev-wallet');
  if (hasSecretsFolder(resolved)) {
    throw new Refusal('MNEMONIC_FILE lies inside a folder named .dev-wallet: this script never reads the project\'s secrets folder. Nothing was read.');
  }
  const roots = [path.resolve(repoRoot)];
  try {
    roots.push(realpathSync(repoRoot));
  } catch {
    // the repository root always exists; nothing to add otherwise
  }
  if (roots.some((root) => pathInside(resolved, root))) {
    throw new Refusal('MNEMONIC_FILE lies inside the repository, which is public: keep the phrase file outside it (for example in the session scratchpad). Nothing was read.');
  }
  if (!mustExist) {
    if (existsSync(resolved)) throw new Refusal('MNEMONIC_FILE already exists; new-phrase never overwrites a file. Nothing was written.');
    const parent = path.dirname(resolved);
    if (!existsSync(parent)) throw new Refusal('The folder of MNEMONIC_FILE does not exist. Nothing was written.');
    const parentReal = realpathSync(parent);
    if (hasSecretsFolder(parentReal) || roots.some((root) => pathInside(parentReal, root))) {
      throw new Refusal('The folder of MNEMONIC_FILE resolves into .dev-wallet or the repository. Nothing was written.');
    }
    if (insideGitWorkTree(parentReal)) throw new Refusal('The folder of MNEMONIC_FILE is inside a git work tree. Keep the phrase outside every checkout. Nothing was written.');
    return resolved;
  }
  if (!existsSync(resolved)) throw new Refusal('MNEMONIC_FILE does not exist. Nothing was read.');
  const real = realpathSync(resolved);
  if (hasSecretsFolder(real)) throw new Refusal('MNEMONIC_FILE resolves (through a link) into a folder named .dev-wallet. Nothing was read.');
  if (roots.some((root) => pathInside(real, root))) throw new Refusal('MNEMONIC_FILE resolves (through a link) into the repository. Nothing was read.');
  if (insideGitWorkTree(path.dirname(real))) throw new Refusal('MNEMONIC_FILE lies inside a git work tree. Keep the phrase outside every checkout. Nothing was read.');
  const st = statSync(real);
  if (!st.isFile()) throw new Refusal('MNEMONIC_FILE is not a regular file. Nothing was read.');
  if ((st.mode & 0o077) !== 0) {
    throw new Refusal(`MNEMONIC_FILE can be read by other users (mode ${(st.mode & 0o777).toString(8)}); make it 0600 (chmod 600). Nothing was read.`);
  }
  return real;
}

/** Reads and checks the phrase. Never prints it. The public test phrase is refused in the live modes. */
export function readPhrase(realPath, mode) {
  const phrase = readFileSync(realPath, 'utf8').trim().split(/\s+/).join(' ');
  if (!isValidMnemonic(phrase)) throw new Refusal('MNEMONIC_FILE does not hold a valid BIP-39 phrase (its words are not printed). Nothing was signed or sent.');
  const isPublic = phrase === PUBLIC_TEST_MNEMONIC;
  if (isPublic && LIVE_GATED.has(mode)) {
    throw new Refusal(
      'MNEMONIC_FILE holds the PUBLIC BIP-39 test phrase ("abandon ... about"). Anyone can sign with its keys, so anything sent to its ' +
        'addresses can be taken by anyone; the live modes refuse it. Make a throwaway phrase with the new-phrase mode. Nothing was signed or sent.',
    );
  }
  mask.add(phrase);
  return { phrase, isPublic };
}

/** The bundler URL exactly as subscription-keeper.mjs takes it. */
export function bundlerUrlFrom(env) {
  return env.BUNDLER_URL ?? (env.ZERODEV_PROJECT_ID ? `https://rpc.zerodev.app/api/v3/${env.ZERODEV_PROJECT_ID}/chain/11155111` : null);
}

/** SWEEP_TO checked: a 20-byte address, not zero, not the account itself. */
export function checkSweepTo(value, account) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new Refusal('Set SWEEP_TO to the address the remaining test ETH goes back to (0x and 40 hex digits). Nothing was signed or sent.');
  }
  if (/^0x0{40}$/.test(value)) throw new Refusal('SWEEP_TO must not be the zero address. Nothing was signed or sent.');
  if (account && sameAddress(value, account)) throw new Refusal('SWEEP_TO must not be the smart account itself. Nothing was signed or sent.');
  return toChecksumAddress(toBytes(value));
}

/**
 * Every endpoint must be Ethereum Sepolia (eth_chainId), and a bundler must
 * list EntryPoint v0.7. Runs before anything is signed. Throws a Refusal.
 */
export async function checkChains(endpoints) {
  const answers = [];
  for (const [label, transport, isBundler] of endpoints) {
    const id = BigInt(await transport('eth_chainId', []));
    answers.push({ label, chainId: id });
    if (id !== SEPOLIA) {
      throw new Refusal(`The ${label} answers chain id ${id}, not Ethereum Sepolia (11155111). Nothing was signed or sent.`);
    }
    if (isBundler) {
      const eps = await transport('eth_supportedEntryPoints', []);
      if (!Array.isArray(eps) || !eps.some((a) => sameAddress(a, EP))) {
        throw new Refusal(`The ${label} does not list EntryPoint v0.7 (${EP}). Nothing was signed or sent.`);
      }
    }
  }
  return answers;
}

// ---------------------------------------------------------------------------
// Keys and addresses
// ---------------------------------------------------------------------------

function deriveParties(phrase, specNode) {
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  const keyring = HdKeyring.fromMnemonic(phrase, registry);
  const owner = keyring.getAccount('eip155:1', 0, 0);
  const payee = keyring.getAccount('eip155:1', 0, 1).address;
  const other = keyring.getAccount('eip155:1', 0, 2).address;
  const kernelSpec = createKernelAccountSpec({ node: specNode, index: 0n });
  const predicted = predictKernelAddress(owner.address);
  return { owner, payee, other, kernelSpec, predicted };
}

function refuseProjectAddresses(parties) {
  for (const [what, address] of [
    ['owner', parties.owner.address],
    ['smart account', parties.predicted],
    ['payee', parties.payee],
  ]) {
    if (PROJECT_ADDRESSES.includes(address.toLowerCase())) {
      throw new Refusal(`The phrase derives the ${what} ${address}, which is one of the project's own wallets, not a throwaway. Nothing was signed or sent.`);
    }
  }
}

// ---------------------------------------------------------------------------
// Revert decoding (the second slice's candidate list; a name is given only when a selector matches)
// ---------------------------------------------------------------------------

const topicOf = (signature) => toHex(keccak_256(utf8ToBytes(signature)));
const USER_OPERATION_EVENT = topicOf('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)');
const USER_OPERATION_REVERT_REASON = topicOf('UserOperationRevertReason(bytes32,address,uint256,bytes)');
const TRANSFER_EVENT = topicOf('Transfer(address,address,uint256)');
const ERROR_CANDIDATES = [
  'FailedOp(uint256,string)',
  'FailedOpWithRevert(uint256,string,bytes)',
  'InvalidCallType()',
  'InvalidCallData()',
  'CallViolatesParamRule()',
  'CallViolatesValueRule()',
  'InvalidValidator()',
  'InvalidNonce()',
  'PolicyFailed(uint256)',
  'SignerPrefixNotPresent()',
  'PermissionNotAlllowedForUserOp()',
  'InvalidValidationType()',
  'InvalidCaller()',
  'InvalidSelector()',
  'EnableNotApproved()',
  'PermissionDataLengthMismatch()',
];
const KNOWN_ERRORS = Object.fromEntries(ERROR_CANDIDATES.map((s) => [topicOf(s).slice(0, 10), s]));
const POLICY_NAMES = ['CallPolicy', 'TimestampPolicy', 'GasPolicy', 'RateLimitPolicy'];

function describeRevert(data) {
  if (typeof data !== 'string' || data.length < 10) return data === '0x' ? 'revert without data' : `revert data ${data ?? '(none)'}`;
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
    return `PolicyFailed(${i}) = ${POLICY_NAMES[i] ?? `policy ${i}`}`;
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
    inner = innerData === '0x' ? ' -> inner revert without data' : ` -> ${describeRevert(innerData)}`;
  }
  return `${name.split('(')[0]}("${reason}")${inner}`;
}

/** Every hex run of 8 or more characters in an error's message or data that decodes to a known error (subscription-keeper.mjs decodeErrorText). */
function decodeErrorText(error) {
  const candidates = [];
  if (typeof error?.data === 'string') candidates.push(error.data);
  if (error?.data && typeof error.data === 'object') candidates.push(...Object.values(error.data).filter((v) => typeof v === 'string'));
  for (const m of String(error?.message ?? error).matchAll(/0x[0-9a-fA-F]{8,}/g)) candidates.push(m[0]);
  const parts = [];
  for (const c of candidates) {
    const d = describeRevert(c);
    if (!d.startsWith('unknown error selector') && !d.startsWith('revert data')) parts.push(d);
  }
  return [...new Set(parts)];
}

// ---------------------------------------------------------------------------
// handleOps encoding and simulation results (the second slice's machinery)
// ---------------------------------------------------------------------------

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

/** A handleOps call by `from` (also the beneficiary), with outer gas = the op's declared gas + calldata + 2,000,000. */
function handleOpsCall(op, from) {
  const data = toHex(encodeHandleOps(op, from));
  let calldataGas = 0n;
  for (let i = 2; i < data.length; i += 2) calldataGas += data.slice(i, i + 2) === '00' ? 4n : 16n;
  const gas = op.verificationGasLimit + op.callGasLimit + op.preVerificationGas + calldataGas + 2_000_000n;
  return { from, to: EP, data, gas: gas > 30_000_000n ? 30_000_000n : gas, opHash: toHex(getUserOpHash(op, EP, SEPOLIA)) };
}

function userOpEventFrom(logs, opHash) {
  const ev = (logs ?? []).find((l) => l.topics?.[0]?.toLowerCase() === USER_OPERATION_EVENT && l.topics[1]?.toLowerCase() === opHash.toLowerCase());
  if (!ev) return null;
  const words = ev.data.slice(2).match(/.{64}/g).map((x) => BigInt(`0x${x}`));
  const r = { success: words[1] === 1n, actualGasCost: words[2], actualGasUsed: words[3], nonce: words[0] };
  const reason = (logs ?? []).find((l) => l.topics?.[0]?.toLowerCase() === USER_OPERATION_REVERT_REASON && l.topics[1]?.toLowerCase() === opHash.toLowerCase());
  if (reason) {
    const body = reason.data.slice(2);
    const len = Number(BigInt(`0x${body.slice(128, 192)}`));
    r.revertReason = `0x${body.slice(192, 192 + len * 2)}`;
  }
  return r;
}

function interpretSimCall(c, request) {
  const r = { ok: c.status === '0x1', gasUsed: BigInt(c.gasUsed ?? 0), returnData: c.returnData, logs: c.logs ?? [] };
  if (!r.ok) r.revertData = typeof c.error?.data === 'string' ? c.error.data : c.returnData;
  if (request?.opHash) r.userOp = userOpEventFrom(r.logs, request.opHash);
  return r;
}

function fromRpcUserOperation(rpc) {
  return {
    sender: toChecksumAddress(toBytes(rpc.sender)),
    nonce: BigInt(rpc.nonce),
    ...(rpc.factory ? { factory: rpc.factory, factoryData: toBytes(rpc.factoryData ?? '0x') } : {}),
    callData: toBytes(rpc.callData),
    callGasLimit: BigInt(rpc.callGasLimit),
    verificationGasLimit: BigInt(rpc.verificationGasLimit),
    preVerificationGas: BigInt(rpc.preVerificationGas),
    maxFeePerGas: BigInt(rpc.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(rpc.maxPriorityFeePerGas),
    signature: toBytes(rpc.signature),
  };
}

// ---------------------------------------------------------------------------
// The simulated chain of the dry run
// ---------------------------------------------------------------------------

/**
 * Two read-only contracts placed by state override at made-up addresses,
 * because eth_simulateV1 cannot be asked for a balance or for code inside a
 * simulated block. Each reads one 32-byte address word from calldata:
 *   BALANCE_READER 60 00 35 31 60 00 52 60 20 60 00 f3
 *     PUSH1 0, CALLDATALOAD, BALANCE, PUSH1 0, MSTORE, PUSH1 32, PUSH1 0, RETURN
 *     (the second slice's reader)
 *   CODE_READER    60 00 35 80 3b 80 60 00 60 00 84 3c 60 00 f3
 *     PUSH1 0, CALLDATALOAD, DUP1, EXTCODESIZE, DUP1, PUSH1 0, PUSH1 0, DUP5,
 *     EXTCODECOPY, PUSH1 0, RETURN: returns the account's code itself.
 */
const BALANCE_READER = labelAddress('Shiba Wallet prototype balance reader');
const CODE_READER = labelAddress('Shiba Wallet prototype code reader');
const BALANCE_READER_CODE = '0x6000353160005260206000f3';
const CODE_READER_CODE = '0x600035803b8060006000843c6000f3';
const READER_FROM = labelAddress('Shiba Wallet prototype read caller (dry run)');
const BUNDLER_STANDIN = labelAddress('Shiba Wallet prototype simulated bundler (dry run)');
const SIM_LEAD_SECONDS = 1800;
const SIM_INCLUSION_SECONDS = 12;

/**
 * EIP-7708 (on Ethereum Sepolia since the Glamsterdam upgrade of 2026-10-06;
 * the engine's EIP7708_TRANSFER_LOG_ADDRESS in packages/chains-evm/src/asset-diff.ts):
 * every nonzero native transfer, internal ones included, emits a
 * Transfer-shaped log from this system address. These logs are REAL: a
 * receipt carries them, and so does a simulation on a node that follows the
 * rule. The first version of this script took them for a simulation artefact
 * and dropped them; the live run of 2026-12-19 showed the mistake.
 */
const EIP7708_SYSTEM_ADDRESS = '0xfffffffffffffffffffffffffffffffffffffffe';

/**
 * eth_simulateV1 may add a synthetic log for each native transfer when asked
 * to (the method's `traceTransfers`, emitted from the ERC-7528 address). A
 * real receipt has no such log, so the simulated receipts drop any and count
 * them for the transcript. This script asks for none.
 */
const SYNTHETIC_LOG_ADDRESSES = new Set([NATIVE_ASSET.toLowerCase()]);
function withoutSyntheticLogs(logs, sim) {
  const kept = (logs ?? []).filter((l) => !SYNTHETIC_LOG_ADDRESSES.has(String(l.address).toLowerCase()));
  sim.syntheticLogsDropped += (logs ?? []).length - kept.length;
  return kept;
}

const addressWord = (address) => `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;

class SimChain {
  /**
   * `real` is the real node (eth_simulateV1 and the real values the
   * simulation cannot make up); `latest` its latest block at the start;
   * `overrides` the state overrides of the first simulated block.
   */
  constructor({ real, latest, overrides }) {
    this.real = real;
    this.latestNumber = latest.number;
    this.baseFee = latest.baseFee;
    this.gasLimit = latest.gasLimit;
    this.overrides = overrides;
    this.blocks = [];
    // Block times must be later than the real latest block at the time of
    // each request; 30 minutes of lead, as the second slice found necessary.
    this.clock = latest.time + SIM_LEAD_SECONDS;
    this.userOps = new Map();
    this.txs = new Map();
    this.signers = new Map();
    this.ownerTxs = new Map();
    this.simulations = 0;
    this.syntheticLogsDropped = 0;
  }

  nextTime() {
    const last = this.blocks.length ? this.blocks[this.blocks.length - 1].time : this.clock - 1;
    return Math.max(this.clock, last + 1);
  }

  /** Simulates the committed blocks plus `extra`; returns the results of `extra` only. */
  async run(extra) {
    const all = [...this.blocks, ...extra];
    const payload = {
      // Asked explicitly: no trace-transfer logs from the ERC-7528 address (a real receipt has none). EIP-7708 logs still appear, as on the chain.
      traceTransfers: false,
      blockStateCalls: all.map((b, i) => ({
        blockOverrides: { time: hx(b.time), baseFeePerGas: hx(this.baseFee) },
        ...(i === 0 ? { stateOverrides: this.overrides } : {}),
        calls: b.calls.map((c) => ({
          from: c.from ?? READER_FROM,
          to: c.to,
          data: c.data ?? '0x',
          ...(c.value !== undefined ? { value: hx(c.value) } : {}),
          ...(c.gas !== undefined ? { gas: hx(c.gas) } : {}),
          ...(c.maxFeePerGas !== undefined ? { maxFeePerGas: hx(c.maxFeePerGas), maxPriorityFeePerGas: hx(c.maxPriorityFeePerGas) } : {}),
        })),
      })),
    };
    this.simulations += 1;
    const result = await this.real('eth_simulateV1', [payload, 'latest']);
    return result.slice(this.blocks.length);
  }

  async call1(call) {
    const [block] = await this.run([{ time: this.nextTime(), calls: [call] }]);
    return block.calls[0];
  }

  /** The node transport the run's code uses in the dry run. */
  nodeTransport() {
    return async (method, params) => {
      switch (method) {
        case 'eth_chainId':
        case 'eth_maxPriorityFeePerGas':
        case 'eth_gasPrice':
          return this.real(method, []);
        case 'eth_blockNumber':
          return hx(this.latestNumber + BigInt(this.blocks.length));
        case 'eth_getBlockByNumber': {
          const tag = params[0];
          if (tag === 'latest') {
            return { number: hx(this.latestNumber + BigInt(this.blocks.length)), timestamp: hx(this.clock), baseFeePerGas: hx(this.baseFee), gasLimit: hx(this.gasLimit), transactions: [] };
          }
          const index = Number(BigInt(tag) - this.latestNumber) - 1;
          const b = this.blocks[index];
          return b ? { number: tag, timestamp: hx(b.time), baseFeePerGas: hx(this.baseFee), gasLimit: hx(this.gasLimit), transactions: [] } : null;
        }
        case 'eth_getCode': {
          const r = await this.call1({ to: CODE_READER, data: addressWord(params[0]) });
          if (r.status !== '0x1') throw new Error('the simulated code read failed');
          return r.returnData;
        }
        case 'eth_getBalance': {
          const r = await this.call1({ to: BALANCE_READER, data: addressWord(params[0]) });
          if (r.status !== '0x1') throw new Error('the simulated balance read failed');
          return hx(BigInt(r.returnData));
        }
        case 'eth_call':
        case 'eth_estimateGas': {
          const tx = params[0];
          const base = {
            from: tx.from ?? READER_FROM,
            to: tx.to,
            data: tx.data ?? tx.input ?? '0x',
            ...(tx.value !== undefined ? { value: BigInt(tx.value) } : {}),
          };
          const r = await this.call1({ ...base, ...(tx.gas !== undefined ? { gas: BigInt(tx.gas) } : {}) });
          if (r.status !== '0x1') {
            const data = typeof r.error?.data === 'string' ? r.error.data : r.returnData;
            throw new RpcError(`RPC error 3: execution reverted (simulated ${method}): ${describeRevert(data)} (${method})`, { method, code: 3, data });
          }
          if (method === 'eth_call') return r.returnData;
          // A node's eth_estimateGas searches for the smallest gas limit that succeeds; gasUsed alone is lower when the
          // call frees storage (the refund) or forwards gas (63/64). The stand-in tries gasUsed + 25 % + 30,000 and grows it
          // by half until a simulation with that limit succeeds.
          let candidate = (BigInt(r.gasUsed) * 125n) / 100n + 30_000n;
          for (let i = 0; i < 6; i++, candidate = (candidate * 3n) / 2n) {
            const check = await this.call1({ ...base, gas: candidate });
            if (check.status === '0x1') return hx(candidate);
          }
          throw new RpcError(`RPC error -32000: the simulated estimate found no working gas limit (${method})`, { method, code: -32000 });
        }
        case 'eth_getTransactionCount': {
          const real = BigInt(await this.real('eth_getTransactionCount', [params[0], 'latest']));
          return hx(real + BigInt(this.ownerTxs.get(String(params[0]).toLowerCase()) ?? 0));
        }
        case 'eth_getTransactionReceipt':
          return this.txs.get(String(params[0]).toLowerCase())?.receipt ?? null;
        case 'eth_getTransactionByHash':
          return this.txs.get(String(params[0]).toLowerCase())?.tx ?? null;
        default:
          throw new RpcError(`RPC error -32601: the simulated chain does not answer ${method} (${method})`, { method, code: -32601 });
      }
    };
  }

  /** The bundler transport the run's code uses in the dry run: every answer comes from handleOps simulations. */
  bundlerTransport() {
    const refuse = (method, text) => new RpcError(`RPC error -32500: simulated bundler: ${text} (${method})`, { method, code: -32500, raw: `simulated bundler: ${text}` });
    return async (method, params) => {
      switch (method) {
        case 'eth_chainId':
          return hx(SEPOLIA);
        case 'eth_supportedEntryPoints':
          return [EP];
        case 'pimlico_getUserOperationGasPrice': {
          const f = await new NodeClient(this.nodeTransport()).suggestFees();
          const tier = { maxFeePerGas: hx(f.maxFeePerGas), maxPriorityFeePerGas: hx(f.maxPriorityFeePerGas) };
          return { slow: tier, standard: tier, fast: tier };
        }
        case 'eth_maxPriorityFeePerGas':
          return this.real('eth_maxPriorityFeePerGas', []);
        case 'eth_estimateUserOperationGas':
          return this.estimate(fromRpcUserOperation(params[0]), refuse);
        case 'eth_sendUserOperation':
          return this.include(fromRpcUserOperation(params[0]), refuse);
        case 'eth_getUserOperationReceipt':
          return this.userOps.get(String(params[0]).toLowerCase()) ?? null;
        default:
          throw new RpcError(`RPC error -32601: the simulated bundler does not serve ${method} (${method})`, { method, code: -32601 });
      }
    };
  }

  registerSigner(nonceKey, sign) {
    this.signers.set(nonceKey, sign);
  }

  /**
   * eth_estimateUserOperationGas replaced: a handleOps simulation, unlike a
   * bundler's estimate, checks the signature, so a COPY of the operation is
   * signed with the key registered for its nonce key (the owner or the
   * agent), with generous limits. Simulation A measures the whole
   * transaction; simulation B (callGasLimit 0) measures validation. The
   * answer: verification = B x 1.3 + 20,000; call = (A - B) x 1.2 + 20,000;
   * preVerificationGas 50,000. A refusal of A is answered as a bundler error.
   */
  async estimate(op, refuse) {
    const sign = this.signers.get(op.nonce >> 64n);
    if (!sign) throw refuse('eth_estimateUserOperationGas', 'no key registered for this nonce key');
    const signedCopy = async (o) => ({ ...o, signature: await sign(o) });
    // The owner's copies get 3,000,000 + 6,000,000 gas. A session key's copies get 800,000 + 700,000: GasPolicy charges declared
    // gas x maxFeePerGas against the mandate's fee budget, and larger copies would fail that policy where the signed operation passes.
    const sessionKey = op.nonce >> 64n !== 0n;
    const a = await signedCopy({ ...op, verificationGasLimit: sessionKey ? 800_000n : 3_000_000n, callGasLimit: sessionKey ? 700_000n : 6_000_000n, preVerificationGas: 0n });
    const b = await signedCopy({ ...a, callGasLimit: 0n });
    const time = this.nextTime();
    const ca = handleOpsCall(a, BUNDLER_STANDIN);
    const [ra] = await this.run([{ time, calls: [ca] }]);
    const A = interpretSimCall(ra.calls[0], ca);
    if (!A.ok) throw refuse('eth_estimateUserOperationGas', `handleOps reverted: ${describeRevert(A.revertData)}`);
    if (!A.userOp?.success) {
      throw refuse('eth_estimateUserOperationGas', `execution reverted: ${A.userOp?.revertReason ? describeRevert(A.userOp.revertReason) : 'no reason logged'}`);
    }
    const cb = handleOpsCall(b, BUNDLER_STANDIN);
    const [rb] = await this.run([{ time, calls: [cb] }]);
    const B = interpretSimCall(rb.calls[0], cb);
    const validation = B.ok && B.userOp ? B.userOp.actualGasUsed : 1_000_000n;
    const execution = A.gasUsed > validation ? A.gasUsed - validation : 50_000n;
    return {
      verificationGasLimit: hx((validation * 13n) / 10n + 20_000n),
      callGasLimit: hx((execution * 12n) / 10n + 20_000n),
      preVerificationGas: hx(50_000n),
    };
  }

  /** eth_sendUserOperation replaced: handleOps by a stand-in bundler in the next simulated block, kept when it does not revert. */
  async include(op, refuse) {
    const time = this.nextTime();
    const call = handleOpsCall(op, BUNDLER_STANDIN);
    const [r] = await this.run([{ time, calls: [call] }]);
    const c = interpretSimCall(r.calls[0], call);
    if (!c.ok) throw refuse('eth_sendUserOperation', `handleOps reverted: ${describeRevert(c.revertData)}`);
    this.blocks.push({ time, calls: [call] });
    const number = this.latestNumber + BigInt(this.blocks.length);
    const txHash = toHex(keccak_256(utf8ToBytes(`live-run.mjs dry run: simulated bundle in block ${number} for ${call.opHash}`)));
    const blockHash = toHex(keccak_256(utf8ToBytes(`live-run.mjs dry run: simulated block ${number}`)));
    const logs = withoutSyntheticLogs(c.logs, this).map((l, i) => ({ ...l, transactionHash: txHash, blockNumber: hx(number), blockHash, logIndex: hx(i) }));
    const receipt = { transactionHash: txHash, blockNumber: hx(number), blockHash, status: '0x1', gasUsed: hx(c.gasUsed), effectiveGasPrice: hx(this.baseFee), from: BUNDLER_STANDIN, to: EP, logs };
    this.txs.set(txHash.toLowerCase(), { receipt, tx: { hash: txHash, from: BUNDLER_STANDIN, to: EP, value: '0x0', input: call.data, blockNumber: hx(number) } });
    this.userOps.set(call.opHash.toLowerCase(), {
      userOpHash: call.opHash,
      sender: op.sender,
      nonce: hx(op.nonce),
      success: c.userOp?.success ?? false,
      actualGasCost: hx(c.userOp?.actualGasCost ?? 0n),
      actualGasUsed: hx(c.userOp?.actualGasUsed ?? 0n),
      logs,
      receipt,
    });
    this.clock = time + SIM_INCLUSION_SECONDS;
    return call.opHash;
  }

  /** An ordinary transaction of the owner address replaced: its call in the next simulated block, kept whether or not it reverts. */
  async includeOwnerTx(tx, from, txHash) {
    const time = this.nextTime();
    const call = { from, to: tx.to, data: toHex(tx.data ?? new Uint8Array(0)), value: tx.value, gas: tx.gasLimit, maxFeePerGas: tx.maxFeePerGas, maxPriorityFeePerGas: tx.maxPriorityFeePerGas };
    const [r] = await this.run([{ time, calls: [call] }]);
    const c = r.calls[0];
    this.blocks.push({ time, calls: [call] });
    this.ownerTxs.set(from.toLowerCase(), (this.ownerTxs.get(from.toLowerCase()) ?? 0) + 1);
    const number = this.latestNumber + BigInt(this.blocks.length);
    const blockHash = toHex(keccak_256(utf8ToBytes(`live-run.mjs dry run: simulated block ${number}`)));
    const tip = tx.maxFeePerGas - this.baseFee < tx.maxPriorityFeePerGas ? tx.maxFeePerGas - this.baseFee : tx.maxPriorityFeePerGas;
    const receipt = {
      transactionHash: txHash,
      blockNumber: hx(number),
      blockHash,
      status: c.status,
      gasUsed: hx(BigInt(c.gasUsed)),
      effectiveGasPrice: hx(this.baseFee + tip),
      from,
      to: tx.to,
      logs: withoutSyntheticLogs(c.logs ?? [], this).map((l, i) => ({ ...l, transactionHash: txHash, blockNumber: hx(number), blockHash, logIndex: hx(i) })),
    };
    this.txs.set(txHash.toLowerCase(), { receipt, tx: { hash: txHash, from, to: tx.to, value: hx(tx.value), input: call.data, blockNumber: hx(number) } });
    this.clock = time + SIM_INCLUSION_SECONDS;
    return txHash;
  }
}

// ---------------------------------------------------------------------------
// Fees, caps and the ledger
// ---------------------------------------------------------------------------

/** app/src/wallet/aa.ts quoteFeesOverFloor with AA_FEE_FLOOR_HEADROOM_PERCENT = 100 (mirrored as parallel-lanes-smoke.mjs mirrors it). */
export function quoteFeesOverFloor(fees, standard) {
  const up = (v) => (v * (100n + FEE_HEADROOM_PERCENT) + 99n) / 100n;
  let { maxFeePerGas, maxPriorityFeePerGas } = fees;
  const priority = up(standard.maxPriorityFeePerGas);
  if (priority > maxPriorityFeePerGas) {
    maxFeePerGas += priority - maxPriorityFeePerGas;
    maxPriorityFeePerGas = priority;
  }
  const maxFee = up(standard.maxFeePerGas);
  if (maxFee > maxFeePerGas) maxFeePerGas = maxFee;
  return { maxFeePerGas, maxPriorityFeePerGas };
}

/** The fee quote of a user operation: the node's suggestion raised over the bundler's standard tier, as the app quotes. */
async function quoteUserOpFees(ctx) {
  const suggested = await new NodeClient(ctx.node).suggestFees();
  let tiers = null;
  let tierAnswer;
  try {
    tierAnswer = await ctx.bundler('pimlico_getUserOperationGasPrice', []);
    const s = tierAnswer?.standard;
    if (s) tiers = { maxFeePerGas: BigInt(s.maxFeePerGas), maxPriorityFeePerGas: BigInt(s.maxPriorityFeePerGas) };
  } catch (error) {
    tierAnswer = { error: mask(error.message) };
  }
  const fees = tiers ? quoteFeesOverFloor(suggested, tiers) : suggested;
  const entry = { at: new Date().toISOString(), suggested, bundlerStandard: tiers, bundlerAnswer: tierAnswer, quoted: fees };
  results?.observations.fees.push(entry);
  return { fees, suggested, tiers };
}

function makeLedger() {
  return { feesSpentWei: 0n, movedWei: 0n, sweptWei: 0n };
}

/**
 * The caps, checked on the complete operation before it is signed (the
 * engine's beforeSign hook): no paymaster; maxFeePerGas at most the
 * ceiling; the declared gas at most the step's cap; the fees already paid
 * plus this operation's worst case (EntryPoint v0.7 required prefund) at
 * most the fee allowance; the value already moved plus this operation's at
 * most the payee cap. Throws a Refusal; returns the worst case.
 */
export function checkUserOpQuote(ledger, { label, op, gasCap, valueOut }) {
  if (op.paymaster) throw new Refusal(`${label}: the operation carries a paymaster; this run pays its own gas only. Nothing was signed.`);
  if (op.maxFeePerGas > FEE_CEILING) {
    throw new Refusal(`${label}: the quoted maxFeePerGas ${op.maxFeePerGas} wei is above this run's ceiling of ${FEE_CEILING} wei (0.1 gwei). Nothing was signed.`);
  }
  const gas = op.verificationGasLimit + op.callGasLimit + op.preVerificationGas;
  if (gas > gasCap) throw new Refusal(`${label}: the operation declares ${fmtGas(gas)} gas, above this step's cap of ${fmtGas(gasCap)}. Nothing was signed.`);
  const worst = requiredPrefund(op);
  if (ledger.feesSpentWei + worst > FEE_ALLOWANCE) {
    throw new Refusal(
      `${label}: its worst-case fee ${worst} wei would take the run's fees to ${ledger.feesSpentWei + worst} wei, above the allowance of ${FEE_ALLOWANCE} wei. Nothing was signed.`,
    );
  }
  if (ledger.movedWei + valueOut > PAYEE_CAP) {
    throw new Refusal(`${label}: moving ${fmtEth(valueOut)} would take the run past its cap of ${fmtEth(PAYEE_CAP)} (${fmtEth(ledger.movedWei)} moved so far). Nothing was signed.`);
  }
  return worst;
}

/** The same caps for the owner's ordinary transaction (worst case = gas limit x maxFeePerGas). */
export function checkOwnerTxQuote(ledger, { label, tx, balance }) {
  if (tx.maxFeePerGas > FEE_CEILING) throw new Refusal(`${label}: maxFeePerGas ${tx.maxFeePerGas} wei is above the ceiling of ${FEE_CEILING} wei. Nothing was signed.`);
  if (tx.gasLimit > GAS_CAPS.ownerTx) throw new Refusal(`${label}: gas limit ${fmtGas(tx.gasLimit)} is above the cap of ${fmtGas(GAS_CAPS.ownerTx)}. Nothing was signed.`);
  const worst = tx.gasLimit * tx.maxFeePerGas;
  if (ledger.feesSpentWei + worst > FEE_ALLOWANCE) throw new Refusal(`${label}: its worst-case fee ${worst} wei would exceed the run's fee allowance. Nothing was signed.`);
  if (balance !== undefined && balance < worst + tx.value) throw new Refusal(`${label}: the owner address holds ${balance} wei, less than the worst case ${worst + tx.value} wei. Nothing was signed.`);
  return worst;
}

// ---------------------------------------------------------------------------
// User operations: quote and sign, send, wait, re-read
// ---------------------------------------------------------------------------

/**
 * Builds, estimates and signs one operation through the engine's
 * SmartAccountClient.sendCalls, and stops it before eth_sendUserOperation
 * (the beforeSend hook captures it and throws; the build transport refuses
 * eth_sendUserOperation besides). The caps run in beforeSign, before the
 * signature. Returns the signed operation and its worst case, or throws:
 * a Refusal (the caps), or the bundler's error with `.stage = 'estimate'`.
 */
async function quoteAndSign(ctx, { label, spec, signer, calls, fees, gasCap, valueOut }) {
  const buildBundler = async (method, params) => {
    if (method === 'eth_sendUserOperation') throw new Error('The build transport never submits an operation.');
    return ctx.bundler(method, params);
  };
  const client = new SmartAccountClient({ chainId: SEPOLIA, entryPoint: EP, bundler: buildBundler, node: ctx.node, spec, depositTopUpVerificationGas: DEPOSIT_TOPUP_GAS });
  let captured = null;
  let worst = null;
  try {
    await client.sendCalls(signer, calls, fees, {
      beforeSign: (op) => {
        worst = checkUserOpQuote(ctx.ledger, { label, op, gasCap, valueOut });
      },
      beforeSend: (op, userOpHash) => {
        captured = { op, userOpHash };
        throw new SignedNotSent('signed, not sent');
      },
    });
  } catch (error) {
    if (!(error instanceof SignedNotSent)) {
      if (error instanceof Refusal) throw error;
      if (error?.method === 'eth_estimateUserOperationGas' || error?.name === 'ImpossibleGasEstimateError') error.stage = 'estimate';
      throw error;
    }
  }
  if (!captured) throw new Unexpected(`${label}: the engine returned without a signed operation; nothing was submitted.`);
  const { op } = captured;
  const recomputed = toHex(getUserOpHash(op, EP, SEPOLIA)).toLowerCase();
  if (recomputed !== captured.userOpHash.toLowerCase()) throw new Unexpected(`${label}: the signed userOpHash differs from the recomputed one; nothing was submitted.`);
  if (op.maxFeePerGas !== fees.maxFeePerGas || op.maxPriorityFeePerGas !== fees.maxPriorityFeePerGas) {
    throw new Unexpected(`${label}: the signed fee fields differ from the quoted fees; nothing was submitted.`);
  }
  return { op, userOpHash: recomputed, worst, valueOut, label };
}

function printQuote(built, feeInfo) {
  const { op } = built;
  const gas = op.verificationGasLimit + op.callGasLimit + op.preVerificationGas;
  note(`Quote (built, estimated by the bundler, checked against the caps, then signed in memory; NOT sent yet):`);
  note(`   sender ${op.sender}, nonce key ${op.nonce >> 64n}, sequence ${op.nonce & ((1n << 64n) - 1n)}${op.factory ? ', deploys the account (factory ' + op.factory + ')' : ''}`);
  note(`   limits: verification ${fmtGas(op.verificationGasLimit)} + call ${fmtGas(op.callGasLimit)} + pre-verification ${fmtGas(op.preVerificationGas)} = ${fmtGas(gas)} gas`);
  note(`   maxFeePerGas ${op.maxFeePerGas} wei, maxPriorityFeePerGas ${op.maxPriorityFeePerGas} wei (node ${feeInfo.suggested.maxFeePerGas}/${feeInfo.suggested.maxPriorityFeePerGas}; bundler standard tier ${feeInfo.tiers ? `${feeInfo.tiers.maxFeePerGas}/${feeInfo.tiers.maxPriorityFeePerGas}` : 'not served'})`);
  note(`   WORST-CASE FEE ${built.worst} wei (${fmtEth(built.worst)}); value out ${fmtEth(built.valueOut)}; userOpHash ${built.userOpHash}`);
  note('   The operation sent below is this exact signed operation: its userOpHash is recomputed and compared before it is sent, so its fee fields are the ones printed.');
}

/** A bundler error as a record: stage, message and raw answer (both masked), decoded revert names. */
function refusalRecord(error, stage) {
  const raw = error.raw ? mask(error.raw) : null;
  return { stage, message: mask(error.message), raw, decoded: decodeErrorText(error) };
}

/** Sends a built operation. Returns { accepted, hash } or { accepted: false, refusal }. An open outcome (no answer) is Unexpected. */
async function sendBuilt(ctx, built) {
  try {
    const hash = await ctx.bundler('eth_sendUserOperation', [toRpcUserOperation(built.op), EP]);
    if (String(hash).toLowerCase() !== built.userOpHash) {
      throw new Unexpected(`${built.label}: the bundler answered userOpHash ${hash}, not the signed ${built.userOpHash}.`);
    }
    return { accepted: true, hash: built.userOpHash, sentAtMs: Date.now() };
  } catch (error) {
    if (error instanceof Unexpected) throw error;
    if (error?.noAnswer) {
      throw new Unexpected(`${built.label}: the bundler gave no answer to eth_sendUserOperation (${mask(error.message)}); the operation MAY still be included.`);
    }
    return { accepted: false, refusal: refusalRecord(error, 'send') };
  }
}

async function chainTime(ctx) {
  const b = await ctx.node('eth_getBlockByNumber', ['latest', false]);
  return Number(BigInt(b.timestamp));
}
async function waitUntil(ctx, t, why) {
  for (;;) {
    const now = await chainTime(ctx);
    if (now >= t) return now;
    const s = Math.min(t - now + 2, 15);
    note(`waiting for ${why}: chain time ${now}, target ${t} (${t - now} s)`);
    await ctx.sleep(s * 1000);
  }
}

async function waitUserOpReceipt(ctx, hash) {
  const deadline = Date.now() + USEROP_RECEIPT_TIMEOUT_S * 1000;
  for (let i = 0; ; i++) {
    const r = await ctx.bundler('eth_getUserOperationReceipt', [hash]);
    if (r) return r;
    if (Date.now() > deadline) return null;
    await ctx.sleep(3000);
  }
}
async function pollNodeReceipt(transport, txHash, sleep) {
  const deadline = Date.now() + NODE_RECEIPT_TIMEOUT_S * 1000;
  for (;;) {
    const r = await transport('eth_getTransactionReceipt', [txHash]);
    if (r) return r;
    if (Date.now() > deadline) return null;
    await sleep(3000);
  }
}

/**
 * Waits for an accepted operation's receipt, re-reads the bundle
 * transaction's receipt on the node and on the second node, compares them,
 * and returns the facts. Updates the ledger (fees paid; value moved when the
 * operation executed). A missing or differing receipt is Unexpected.
 */
async function settle(ctx, built, sent) {
  const bundlerReceipt = await waitUserOpReceipt(ctx, sent.hash);
  const receivedAtMs = Date.now();
  if (!bundlerReceipt) throw new Unexpected(`${built.label}: no receipt for ${sent.hash} within ${USEROP_RECEIPT_TIMEOUT_S} s; it may still be included.`);
  const txHash = bundlerReceipt.receipt?.transactionHash;
  if (!txHash) throw new Unexpected(`${built.label}: the bundler's receipt names no transaction.`);
  const r1 = await pollNodeReceipt(ctx.node, txHash, ctx.sleep);
  if (!r1) throw new Unexpected(`${built.label}: the node has no receipt for ${txHash}.`);
  const ev = userOpEventFrom(r1.logs, sent.hash);
  if (!ev) throw new Unexpected(`${built.label}: the receipt of ${txHash} on the node has no UserOperationEvent for ${sent.hash}.`);
  const r2 = await pollNodeReceipt(ctx.node2, txHash, ctx.sleep);
  if (!r2) throw new Unexpected(`${built.label}: the second node has no receipt for ${txHash} within ${NODE_RECEIPT_TIMEOUT_S} s.`);
  const ev2 = userOpEventFrom(r2.logs, sent.hash);
  const same =
    r2.status === r1.status &&
    BigInt(r2.blockNumber) === BigInt(r1.blockNumber) &&
    String(r2.blockHash).toLowerCase() === String(r1.blockHash).toLowerCase() &&
    BigInt(r2.gasUsed) === BigInt(r1.gasUsed) &&
    ev2 !== null &&
    ev2.success === ev.success &&
    ev2.actualGasCost === ev.actualGasCost;
  if (!same) throw new Unexpected(`${built.label}: the second node's receipt of ${txHash} differs from the node's.`);
  const block = BigInt(r1.blockNumber);
  const blockData = await ctx.node('eth_getBlockByNumber', [hx(block), false]);
  const blockTime = blockData ? Number(BigInt(blockData.timestamp)) : null;
  ctx.ledger.feesSpentWei += ev.actualGasCost;
  if (ev.success) ctx.ledger.movedWei += built.valueOut;
  const facts = {
    label: built.label,
    userOpHash: sent.hash,
    txHash,
    block,
    blockTime,
    txStatus: r1.status,
    txGasUsed: BigInt(r1.gasUsed),
    executed: ev.success,
    revertReason: ev.revertReason ? describeRevert(ev.revertReason) : null,
    actualGasUsed: ev.actualGasUsed,
    feePaidWei: ev.actualGasCost,
    worstCaseWei: built.worst,
    msSubmitToReceipt: receivedAtMs - sent.sentAtMs,
    secondNode: ctx.node2.host ?? 'second node',
  };
  results.observations.inclusion.push({ label: built.label, msSubmitToReceipt: facts.msSubmitToReceipt, block, blockTime });
  note(`Sent: userOpHash ${sent.hash}`);
  note(`Included: transaction ${txHash}${ctx.dry ? ' (a STAND-IN hash made by the dry run; no transaction exists)' : ''}, block ${block}${blockTime ? ` (time ${blockTime})` : ''}`);
  note(`   execution ${ev.success ? 'succeeded' : `FAILED (${facts.revertReason ?? 'no reason logged'})`}; UserOperationEvent actualGasUsed ${fmtGas(ev.actualGasUsed)}; bundle transaction gasUsed ${fmtGas(r1.gasUsed)}`);
  note(`   fee paid by the account ${ev.actualGasCost} wei (${fmtEth(ev.actualGasCost)}), worst case was ${built.worst} wei; ${facts.msSubmitToReceipt} ms from submission to the bundler's receipt`);
  note(`   receipt re-read on the second node (${ctx.dry ? 'simulated chain' : ctx.node2.host}): status, block, block hash, gas used and the UserOperationEvent agree`);
  if (ctx.dry) simNote('the inclusion is a handleOps simulation by a stand-in bundler address; the second-node re-read reads the same simulated chain.');
  results.sent.push({ step: currentStep?.number, label: built.label, kind: 'user operation', userOpHash: sent.hash, txHash, block, executed: ev.success, feePaidWei: ev.actualGasCost });
  persist();
  return facts;
}

/** One expected-to-succeed user operation: quote, print, send, settle. Refusals and failures are Unexpected. */
async function runUserOp(ctx, args) {
  const feeInfo = await quoteUserOpFees(ctx);
  const built = await quoteAndSign(ctx, { ...args, fees: feeInfo.fees }).catch((error) => {
    if (error?.stage === 'estimate') throw new Unexpected(`${args.label}: the bundler refused the estimate: ${mask(error.message)}${error.raw ? ` | raw: ${mask(error.raw)}` : ''}`);
    throw error;
  });
  printQuote(built, feeInfo);
  const sent = await sendBuilt(ctx, built);
  if (!sent.accepted) throw new Unexpected(`${args.label}: the bundler refused the operation at submission: ${sent.refusal.message}${sent.refusal.raw ? ` | raw: ${sent.refusal.raw}` : ''}`);
  return settle(ctx, built, sent);
}

/**
 * One operation the mandate forbids, through the real path: quote and sign
 * (the bundler's estimate), then submission. Must be refused at either
 * stage; the answer is recorded verbatim. If the bundler ACCEPTS it, the
 * receipt is awaited and the run stops (Unexpected).
 */
async function attemptForbidden(ctx, args) {
  const feeInfo = await quoteUserOpFees(ctx);
  let built;
  try {
    built = await quoteAndSign(ctx, { ...args, fees: feeInfo.fees });
  } catch (error) {
    if (error?.stage !== 'estimate') throw error;
    const refusal = refusalRecord(error, 'estimate');
    note(`REFUSED by the bundler at the ESTIMATE (eth_estimateUserOperationGas); nothing was signed or sent.`);
    note(`   answer: ${refusal.message}`);
    if (refusal.raw) note(`   raw: ${refusal.raw}`);
    if (refusal.decoded.length) note(`   decoded: ${refusal.decoded.join('; ')}`);
    results.refusals.push({ step: currentStep?.number, label: args.label, ...refusal });
    persist();
    return { refused: true, ...refusal };
  }
  printQuote(built, feeInfo);
  const sent = await sendBuilt(ctx, built);
  if (!sent.accepted) {
    note(`REFUSED by the bundler at SUBMISSION (eth_sendUserOperation; the estimate had passed); signed by the agent's key, not included.`);
    note(`   answer: ${sent.refusal.message}`);
    if (sent.refusal.raw) note(`   raw: ${sent.refusal.raw}`);
    if (sent.refusal.decoded.length) note(`   decoded: ${sent.refusal.decoded.join('; ')}`);
    results.refusals.push({ step: currentStep?.number, label: args.label, userOpHash: built.userOpHash, ...sent.refusal });
    persist();
    return { refused: true, ...sent.refusal, userOpHash: built.userOpHash };
  }
  note(`ACCEPTED BY THE BUNDLER although the mandate forbids it: userOpHash ${sent.hash}. Waiting for its receipt before stopping.`);
  results.sent.push({ step: currentStep?.number, label: args.label, kind: 'user operation (forbidden, accepted by the bundler)', userOpHash: sent.hash });
  persist();
  let facts = null;
  try {
    facts = await settle(ctx, built, sent);
  } catch (error) {
    note(`No settled receipt: ${mask(error.message)}`);
  }
  throw new Unexpected(
    `${args.label}: the bundler accepted an operation the mandate forbids${facts ? `; it was included in block ${facts.block} and its execution ${facts.executed ? 'succeeded' : 'failed'}` : '; its outcome is not known'}.`,
  );
}

// ---------------------------------------------------------------------------
// The owner's ordinary transaction (step 7 and revoke-only)
// ---------------------------------------------------------------------------

async function directRevoke(ctx, { permissionId, policyCount }) {
  const { owner, account } = ctx.parties;
  const data = encodePermissionRevoke(permissionId, policyCount);
  const nodeClient = new NodeClient(ctx.node);
  const estimate = BigInt(await ctx.node('eth_estimateGas', [{ from: owner.address, to: account, data: toHex(data) }]));
  const gasLimit = (estimate * 120n) / 100n;
  const fees = await nodeClient.suggestFees();
  const nonce = BigInt(await ctx.node('eth_getTransactionCount', [owner.address, 'pending']));
  const tx = { chainId: SEPOLIA, nonce, maxPriorityFeePerGas: fees.maxPriorityFeePerGas, maxFeePerGas: fees.maxFeePerGas, gasLimit, to: account, value: 0n, data };
  const balance = await nodeClient.getBalance(owner.address);
  const worst = checkOwnerTxQuote(ctx.ledger, { label: 'direct revoke', tx, balance });
  note('Quote (an ordinary EIP-1559 transaction from the owner address to the account; no bundler, no user operation):');
  note(`   to ${account}, value 0, data uninstallValidation(permission ${permissionId}, ${policyCount + 1} empty deinit entries, no hook data) (${data.length} bytes)`);
  note(`   eth_estimateGas ${fmtGas(estimate)}, gas limit ${fmtGas(gasLimit)} (+20 %), nonce ${nonce}, maxFeePerGas ${tx.maxFeePerGas} wei, maxPriorityFeePerGas ${tx.maxPriorityFeePerGas} wei (the node's suggestion)`);
  note(`   WORST-CASE FEE ${worst} wei (${fmtEth(worst)}); owner balance ${fmtEth(balance)}`);
  const signed = signEip1559(tx, owner);
  note(`   signed; transaction hash ${signed.txHash}. The bytes sent are these signed bytes, so the fee fields are the ones printed.`);
  const sentAtMs = Date.now();
  let hash;
  try {
    hash = await ctx.sendOwnerTx(signed, tx, owner.address);
  } catch (error) {
    if (error?.noAnswer) throw new Unexpected(`direct revoke: the node gave no answer to eth_sendRawTransaction (${mask(error.message)}); it MAY still be included.`);
    throw new Unexpected(`direct revoke: the node refused the transaction: ${mask(error.message)}${error.raw ? ` | raw: ${mask(error.raw)}` : ''}`);
  }
  if (String(hash).toLowerCase() !== signed.txHash.toLowerCase()) throw new Unexpected(`direct revoke: the node answered hash ${hash}, not ${signed.txHash}.`);
  results.sent.push({ step: currentStep?.number, label: 'direct revoke', kind: 'transaction', txHash: hash });
  persist();
  const r1 = await pollNodeReceipt(ctx.node, hash, ctx.sleep);
  if (!r1) throw new Unexpected(`direct revoke: no receipt for ${hash} within ${NODE_RECEIPT_TIMEOUT_S} s; it may still be included.`);
  const r2 = await pollNodeReceipt(ctx.node2, hash, ctx.sleep);
  if (!r2 || r2.status !== r1.status || BigInt(r2.blockNumber) !== BigInt(r1.blockNumber) || BigInt(r2.gasUsed) !== BigInt(r1.gasUsed)) {
    throw new Unexpected(`direct revoke: the second node's receipt of ${hash} is missing or differs.`);
  }
  const fee = BigInt(r1.gasUsed) * BigInt(r1.effectiveGasPrice);
  ctx.ledger.feesSpentWei += fee;
  const facts = { txHash: hash, block: BigInt(r1.blockNumber), status: r1.status, gasUsed: BigInt(r1.gasUsed), effectiveGasPrice: BigInt(r1.effectiveGasPrice), feePaidWei: fee, ms: Date.now() - sentAtMs };
  results.sent[results.sent.length - 1].block = facts.block;
  results.sent[results.sent.length - 1].status = r1.status;
  note(`Included: transaction ${hash}${ctx.dry ? ' (signed but never broadcast; the dry run uses its hash as a stand-in)' : ''}, block ${facts.block}, status ${r1.status}`);
  note(`   gas used ${fmtGas(facts.gasUsed)} at ${facts.effectiveGasPrice} wei = fee paid ${fee} wei (${fmtEth(fee)}); worst case was ${worst} wei`);
  note(`   receipt re-read on the second node (${ctx.dry ? 'simulated chain' : ctx.node2.host}): status, block and gas used agree`);
  if (ctx.dry) simNote('the transaction was signed with the public phrase\'s owner key but not broadcast; its call ran in the next simulated block.');
  persist();
  return facts;
}

// ---------------------------------------------------------------------------
// The shape A approval schema of the first slice (approval.mjs), and x402's binding (payment-and-mandate.mjs)
// ---------------------------------------------------------------------------

/** Canonical JSON in the manner of RFC 8785, the first and second slices' function (not checked against the RFC's vectors). */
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
const APPROVAL_DOMAIN = { name: 'Shiba Wallet personal agent approval (prototype)', version: '0.1' };
const APPROVAL_TYPES = {
  PersonalAgentApproval: [
    { name: 'company', type: 'string' },
    { name: 'operationId', type: 'string' },
    { name: 'revision', type: 'string' },
    { name: 'expiresAt', type: 'string' },
    { name: 'termsDigest', type: 'bytes32' },
    { name: 'summaryDigest', type: 'bytes32' },
  ],
};
function approvalDigest({ company, operationId, revision, expiresAt, terms, summary }) {
  const message = {
    company,
    operationId,
    revision,
    expiresAt,
    termsDigest: toHex(keccak_256(utf8ToBytes(canonicalJson(terms ?? {})))),
    summaryDigest: toHex(keccak_256(utf8ToBytes(summary ?? ''))),
  };
  return { message, digest: typedDataDigest(APPROVAL_DOMAIN, APPROVAL_TYPES, 'PersonalAgentApproval', message) };
}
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
function httpRequestHash({ method, url, body, headers = [] }) {
  const request = { domain: 'x402:exact:transaction-proof:http:1', method, url, bodyHash: hexNo0x(sha256(utf8ToBytes(body ?? ''))), headers };
  return { request, hash: hexNo0x(sha256(utf8ToBytes(canonicalJson(request)))) };
}

// x402 specification files: read only, from the pinned clone, quotes checked at run time (the second slice's rule).
const X402_DIR = path.resolve(process.env.X402_DIR ?? path.join(REPO_ROOT, '.local', 'p30', 'third-party', 'x402'));
const X402_PINNED_COMMIT = '60254227619f7a4e9d4462db1d40e31f23f813fa';
const X402_FILES = {
  evm: path.join('specs', 'schemes', 'exact', 'scheme_exact_evm.md'),
  proof: path.join('specs', 'schemes', 'exact', 'scheme_exact_transaction_proof.md'),
};
const spec = { available: false, text: {}, why: '' };
function loadSpec() {
  if (!existsSync(path.join(X402_DIR, X402_FILES.evm)) || !existsSync(path.join(X402_DIR, X402_FILES.proof))) {
    spec.why = 'the x402 folder was not found (X402_DIR), so the quotations below are printed but not re-checked';
    return;
  }
  const head = execFileSync('git', ['-C', X402_DIR, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['-C', X402_DIR, 'status', '--porcelain'], { encoding: 'utf8' });
  if (head !== X402_PINNED_COMMIT || dirty !== '') {
    spec.why = `the x402 folder is not at the pinned commit ${X402_PINNED_COMMIT} with a clean tree, so its text is not used`;
    return;
  }
  for (const [key, rel] of Object.entries(X402_FILES)) spec.text[key] = readFileSync(path.join(X402_DIR, rel), 'utf8');
  spec.available = true;
  spec.why = 'both specification files were read (not run, not copied) at the pinned commit; every quotation is checked against them';
}
function quote(file, text) {
  const found = spec.available ? spec.text[file].includes(text) : null;
  results.observations.quotes ??= [];
  results.observations.quotes.push({ file: X402_FILES[file], text, found });
  out(`   > "${text}"`);
  out(`     (${X402_FILES[file]}${found === null ? ', not re-checked: folder absent' : found ? ', found verbatim' : ', NOT FOUND in the file'})`);
  if (found === false) expect(`quote.${results.observations.quotes.length}`, 'the quotation occurs verbatim in the pinned file', false, text);
}

// ---------------------------------------------------------------------------
// Traces: the facilitator's third step for an internal native transfer
// ---------------------------------------------------------------------------

/** callTracer output: a CALL frame to `payTo` with value >= amount from `payer`, with no reverted frame on its path. */
function matchCallTracer(root, { payTo, amount, payer }) {
  const found = [];
  const walk = (frame, ancestorsOk, depth) => {
    const ok = ancestorsOk && !frame.error;
    if (
      String(frame.type).toUpperCase() === 'CALL' &&
      sameAddress(frame.to ?? '', payTo) &&
      BigInt(frame.value ?? '0x0') >= amount &&
      (payer === null || sameAddress(frame.from ?? '', payer))
    ) {
      found.push({ depth, from: frame.from, to: frame.to, value: BigInt(frame.value ?? '0x0'), pathSucceeded: ok });
    }
    for (const child of frame.calls ?? []) walk(child, ok, depth + 1);
  };
  walk(root, true, 0);
  return found;
}
/** trace_transaction output (Parity style): the same rule with traceAddress prefixes for the ancestors. */
function matchParityTraces(traces, { payTo, amount, payer }) {
  const failed = traces.filter((t) => t.error).map((t) => (t.traceAddress ?? []).join('.'));
  const isPrefix = (p, full) => p === '' || full === p || full.startsWith(`${p}.`);
  return traces
    .filter(
      (t) =>
        t.type === 'call' &&
        String(t.action?.callType).toLowerCase() === 'call' &&
        sameAddress(t.action?.to ?? '', payTo) &&
        BigInt(t.action?.value ?? '0x0') >= amount &&
        (payer === null || sameAddress(t.action?.from ?? '', payer)),
    )
    .map((t) => {
      const addr = (t.traceAddress ?? []).join('.');
      return { depth: (t.traceAddress ?? []).length, from: t.action.from, to: t.action.to, value: BigInt(t.action.value), pathSucceeded: !failed.some((f) => isPrefix(f, addr)) };
    });
}

/** Asks `transport` for both trace methods; records the answers verbatim (an error is the finding). */
async function probeTraces(label, transport, txHash, rule) {
  const answers = [];
  for (const [method, params] of [
    ['debug_traceTransaction', [txHash, { tracer: 'callTracer' }]],
    ['trace_transaction', [txHash]],
  ]) {
    try {
      const res = await transport(method, params);
      let matches = null;
      if (rule && res) matches = method === 'debug_traceTransaction' ? matchCallTracer(res, rule) : Array.isArray(res) ? matchParityTraces(res, rule) : null;
      const shape = method === 'debug_traceTransaction' ? `callTracer frame type ${res?.type}, ${countFrames(res)} frames` : `${Array.isArray(res) ? res.length : 0} traces`;
      answers.push({ node: label, method, served: true, shape, matches, excerpt: mask(JSON.stringify(res, jsonReplacer).slice(0, 600)) });
      note(`${label}: ${method} SERVED (${shape})${matches ? `; matching CALL frames: ${matches.length ? matches.map((m) => `depth ${m.depth} ${m.from} -> ${m.to} ${fmtEth(m.value)} path ${m.pathSucceeded ? 'succeeded' : 'REVERTED'}`).join('; ') : 'none'}` : ''}`);
    } catch (error) {
      answers.push({ node: label, method, served: false, answer: mask(error.raw ?? error.message) });
      note(`${label}: ${method} NOT served; answer verbatim: ${mask(error.raw ?? error.message)}`);
    }
  }
  return answers;
}
function countFrames(frame) {
  if (!frame || typeof frame !== 'object') return 0;
  return 1 + (frame.calls ?? []).reduce((s, c) => s + countFrames(c), 0);
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

function nodeUrls(env) {
  return { nodeUrl: env.NODE_URL ?? DEFAULT_NODE_URL, nodeUrl2: env.NODE_URL_2 ?? DEFAULT_NODE_URL_2 };
}

async function latestBlockOf(transport) {
  const b = await transport('eth_getBlockByNumber', ['latest', false]);
  return { number: BigInt(b.number), time: Number(BigInt(b.timestamp)), baseFee: BigInt(b.baseFeePerGas), gasLimit: BigInt(b.gasLimit), transactions: b.transactions ?? [] };
}

// ---------------------------------------------------------------------------
// The sequence (shared by live and dry-run)
// ---------------------------------------------------------------------------

async function runSequence(ctx) {
  const { owner, account, payee, other, kernelSpec } = ctx.parties;
  const state = ctx.state;

  // ---- Step 1 -------------------------------------------------------------
  step(1, 'Pre-flight: chains, contracts, addresses, balances, caps');
  note(`Mode ${ctx.mode.toUpperCase()}${ctx.dry ? ': every node read and every bundler call below is answered by eth_simulateV1 on the real node, with state overrides' : ': REAL operations on Ethereum Sepolia'}`);
  const chains = await checkChains([
    ['node', ctx.realNode, false],
    ['second node', ctx.realNode2, false],
    ['bundler', ctx.bundler, true],
  ]);
  note(`Chain ids: node ${ctx.realNode.host} ${chains[0].chainId}; second node ${ctx.realNode2.host} ${chains[1].chainId}; bundler ${ctx.dry ? '(simulated)' : ctx.bundlerHost} ${chains[2].chainId}; the bundler lists EntryPoint v0.7`);
  if (ctx.dry) simNote('the bundler is a stand-in that answers from handleOps simulations; the live run checks the real bundler\'s eth_chainId and eth_supportedEntryPoints the same way.');
  expect('1.chains', 'node, second node and bundler are Ethereum Sepolia (checked before anything is signed)', chains.every((c) => c.chainId === SEPOLIA));
  const deployment = await verifyKernelDeployment(ctx.realNode);
  note(`Kernel v3.3 deployment verified on the real chain: ${oneLine(deployment)}`);
  const fromFactory = await kernelSpec.getAddress(owner);
  expect('1.account', "the factory's getAddress equals the local CREATE2 prediction", sameAddress(fromFactory, account), fromFactory);
  note(`Owner (index 0 regular address): ${owner.address}`);
  note(`User's smart account (Kernel v3.3, index 0): ${account}`);
  note(`Company's payee (index 1 regular address): ${payee}; "another address" for step 5 (index 2): ${other}; SWEEP_TO ${ctx.sweepTo}`);
  record('addresses', { owner: owner.address, account, payee, other, sweepTo: ctx.sweepTo });
  for (const [what, address] of [
    ['owner', owner.address],
    ['payee', payee],
    ['other address', other],
  ]) {
    const code = await ctx.node('eth_getCode', [address, 'latest']);
    if (code && code !== '0x') throw new Refusal(`The ${what} ${address} has code (${code.slice(0, 48)}...); this run expects plain addresses of a fresh throwaway phrase. Nothing was signed or sent.`);
  }
  note('Owner, payee and other address have no code (plain addresses).');
  const nodeClient = new NodeClient(ctx.node);
  const readAccountClient = new SmartAccountClient({ chainId: SEPOLIA, entryPoint: EP, bundler: async () => { throw new Error('read-only'); }, node: ctx.node, spec: kernelSpec });
  const accountBalance = await nodeClient.getBalance(account);
  const accountDeposit = await readAccountClient.getEntryPointDeposit(account);
  const ownerBalance = await nodeClient.getBalance(owner.address);
  const deployed = await readAccountClient.isDeployed(owner);
  note(`Account: balance ${fmtEth(accountBalance)}, EntryPoint deposit ${fmtEth(accountDeposit)}, ${deployed ? 'deployed' : 'not deployed (step 2 deploys it)'}; needs ${fmtEth(ACCOUNT_NEED)} (balance + deposit)`);
  note(`Owner: balance ${fmtEth(ownerBalance)}; needs ${fmtEth(OWNER_NEED)}`);
  if (ctx.dry) simNote(`these balances are state overrides set to exactly what plan says is needed (account ${fmtEth(ACCOUNT_NEED)}, owner ${fmtEth(OWNER_NEED)}); the public phrase's index 0 to 2 addresses carry an EIP-7702 delegation on Sepolia (someone else set it; the phrase is public), which the dry run removes by override so they behave as a fresh phrase's addresses.`);
  record('balances', { accountBalance, accountDeposit, ownerBalance, deployed });
  if (accountBalance + accountDeposit < ACCOUNT_NEED || ownerBalance < OWNER_NEED) {
    throw new Refusal(
      `The account holds ${fmtEth(accountBalance + accountDeposit)} (needs ${fmtEth(ACCOUNT_NEED)}) and the owner ${fmtEth(ownerBalance)} (needs ${fmtEth(OWNER_NEED)}); fund them as plan says. Nothing was signed or sent.`,
    );
  }
  expect('1.funds', 'the account and the owner hold what plan says they need', true);
  sub('The caps of this run (enforced by the script before each send)');
  note(`Value: at most ${fmtEth(PAYEE_CAP)} may leave the account to the payee (and, counted conservatively, to any address other than SWEEP_TO).`);
  note(`Fees: at most ${fmtEth(FEE_ALLOWANCE)} in all (= every planned send at its gas cap and the fee ceiling); no send is signed with maxFeePerGas above ${FEE_CEILING} wei.`);
  note(`Gas caps per send: payment ${fmtGas(GAS_CAPS.pay)}, install ${fmtGas(GAS_CAPS.install)}, session operation ${fmtGas(GAS_CAPS.session)}, sweep ${fmtGas(GAS_CAPS.sweep)}, owner transaction ${fmtGas(GAS_CAPS.ownerTx)}.`);
  note('Before each send: fees paid so far + the quote\'s worst case <= the fee allowance, and value moved so far + the quote\'s value <= the value cap; otherwise the run refuses to continue.');
  sub('The bundler\'s fee answers (recorded verbatim)');
  const probes = {};
  for (const method of ['pimlico_getUserOperationGasPrice', 'eth_maxPriorityFeePerGas']) {
    try {
      probes[method] = { answer: await ctx.bundler(method, []) };
    } catch (error) {
      probes[method] = { error: mask(error.raw ?? error.message) };
    }
    note(`bundler ${method}: ${oneLine(probes[method])}`);
  }
  if (ctx.dry) simNote('the stand-in bundler answers these from the node\'s fee suggestion; ZeroDev\'s own answers are what a live run records.');
  results.observations.bundlerFeeProbes = probes;
  persist();

  // ---- Step 2 -------------------------------------------------------------
  step(2, 'Shape B: a real payment of 0.0001 test ETH for a mock operation, then x402 transaction-proof over the real transaction');
  const now2 = await chainTime(ctx);
  const runTag = results.startedAt.replace(/[^0-9]/g, '').slice(0, 14);
  const operation = {
    operationId: `pur_live_${runTag}`,
    revision: 'r1',
    summary: 'Buy 1 x Test item TI-1 for 0.0001 test ETH on Ethereum Sepolia.',
    terms: { item: 'Test item TI-1', quantity: 1, payment: { chain_id: SEPOLIA_CAIP2, token: NATIVE_ASSET, amount: PAYMENT_B.toString(), payee } },
    expiresAt: new Date((now2 + 15 * 60) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
  const approval = approvalDigest({ company: 'example.com', ...operation });
  note(`Mock operation (first slice's schema): ${oneLine(operation)}`);
  note(`Approval digest (EIP-712, domain ${oneLine(APPROVAL_DOMAIN)}, PersonalAgentApproval): ${toHex(approval.digest)}`);
  const approvalSig = await signHashForSmartAccount(kernelSpec, owner, approval.digest, { chainId: SEPOLIA, node: ctx.node });
  note(`The wallet signs the approval as the account (owner key, ERC-1271${approvalSig.erc6492 ? ', wrapped per ERC-6492 because the account has no code yet' : ''}): ${approvalSig.signature.length} bytes. It moves nothing.`);
  const t = operation.terms.payment;
  const matchesTerms = t.chain_id === SEPOLIA_CAIP2 && BigInt(t.amount) === PAYMENT_B && sameAddress(t.payee, payee) && sameAddress(t.token, NATIVE_ASSET);
  expect('2.terms', "the wallet's payment matches the operation's terms (chain, native asset, amount, payee)", matchesTerms);
  state.operation = { operationId: operation.operationId, revision: operation.revision, approvalDigest: toHex(approval.digest) };
  record('operation', { ...operation, approvalDigest: toHex(approval.digest), approvalSignatureBytes: approvalSig.signature.length, approvalErc6492: approvalSig.erc6492 });
  const payeeBefore2 = await nodeClient.getBalance(payee);
  const pay = await runUserOp(ctx, {
    label: 'step 2 payment',
    spec: kernelSpec,
    signer: owner,
    calls: [{ to: payee, value: PAYMENT_B, data: new Uint8Array(0) }],
    gasCap: GAS_CAPS.pay,
    valueOut: PAYMENT_B,
  });
  state.deployed = true;
  record('payment', pay);
  expect('2.executed', 'the payment operation was included and executed', pay.executed);
  const payeeAfter2 = await nodeClient.getBalance(payee);
  expect('2.payee', 'the payee received exactly 0.0001 test ETH', payeeAfter2 - payeeBefore2 === PAYMENT_B, fmtEth(payeeAfter2 - payeeBefore2));
  const codeAfter = await ctx.node('eth_getCode', [account, 'latest']);
  expect('2.deployed', 'the account has code after the payment', codeAfter && codeAfter !== '0x', `${(codeAfter.length - 2) / 2} bytes`);

  sub('The approval of shape A, signed before deployment, checked now through ERC-1271 at the latest block');
  const innerApproval = approvalSig.erc6492 ? unwrapErc6492Signature(approvalSig.signature).signature : approvalSig.signature;
  const approvalAnswer = await ctx.node('eth_call', [{ to: account, data: toHex(encodeIsValidSignature(approval.digest, innerApproval)) }, 'latest']);
  expect('2.approval', 'isValidSignature(approval digest, the signature inside the ERC-6492 envelope) returns 0x1626ba7e', approvalAnswer.startsWith(ERC1271_MAGIC_VALUE), approvalAnswer.slice(0, 10));
  note(`So the run's records tie operation ${operation.operationId} revision ${operation.revision} (approval digest above) to userOpHash ${pay.userOpHash} and transaction ${pay.txHash}; nothing on the chain does.`);

  sub("x402 transaction-proof, signature mode, with the REAL bundle transaction hash");
  loadSpec();
  note(`x402 specification: ${spec.why}.`);
  quote('evm', '`asset` is the [ERC-7528](https://eips.ethereum.org/EIPS/eip-7528) address `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`.');
  quote('proof', 'The debited account signs the binding bytes after broadcasting, proving both that the presenter controls the debited account and that the payment covers the terms.');
  quote('proof', 'In `signature` mode, the client MUST pay from the account that signs the binding object.');
  if (spec.available) {
    // The specification's own test vector, as the second slice checks it (verification only).
    const text = spec.text.evm;
    const bindingLine = /^\{"amount":"10000".*\}$/m.exec(text)?.[0];
    const eip191Vector = /\| EIP-191 message hash \| `(0x[0-9a-f]{64})` \|/.exec(text)?.[1];
    if (bindingLine && eip191Vector) {
      const v = JSON.parse(bindingLine);
      const rebuilt = canonicalJson(x402Binding({ ...v, asset: v.asset, payTo: v.payTo, payer: v.payer }));
      const ourHash = toHex(hashEip191Message(utf8ToBytes(rebuilt)));
      expect('2.vector', "our binding encoding reproduces the specification's test vector (bytes and EIP-191 hash)", rebuilt === bindingLine && ourHash === eip191Vector, ourHash);
    } else note('The test vector was not found in the file; not checked.');
  }
  const mockRequest = { method: 'POST', url: 'https://api.example.com/v1/purchases', body: JSON.stringify({ ref: operation.operationId, item: 'Test item TI-1', quantity: 1 }) };
  const { request, hash: requestHash } = httpRequestHash(mockRequest);
  const binding = x402Binding({ network: SEPOLIA_CAIP2, asset: NATIVE_ASSET, amount: PAYMENT_B, payTo: payee, requestHash, transactionId: pay.txHash, payer: account });
  const bindingBytes = utf8ToBytes(canonicalJson(binding));
  const bindingHash = hashEip191Message(bindingBytes);
  const bindingSig = kernelSpec.signErc1271(owner, bindingHash, { chainId: SEPOLIA, account });
  note(`Request binding (http:1) of an invented request ${mockRequest.method} ${mockRequest.url}: ${canonicalJson(request)} -> requestHash ${requestHash}`);
  note(`Binding bytes (${bindingBytes.length} bytes): ${canonicalJson(binding)}`);
  note(`transactionId is the bundle transaction's hash${ctx.dry ? ' (in the dry run a STAND-IN; a live run uses the real one)' : ''}. EIP-191 hash ${toHex(bindingHash)}`);
  note(`Signature (second owner signature, the account's deployed ERC-1271 form): ${bindingSig.length} bytes ${toHex(bindingSig)}`);
  const viaEcrecover = ecrecoverMatches(account, bindingHash, bindingSig);
  expect('2.x402.ecrecover', 'facilitator branch 1: ecrecover over the EIP-191 hash does NOT give the payer (a contract signature)', !viaEcrecover.valid, viaEcrecover.detail ?? '');
  const magic = await ctx.node('eth_call', [{ to: account, data: toHex(encodeIsValidSignature(bindingHash, bindingSig)) }, 'latest']);
  expect('2.x402.erc1271', 'facilitator branch 2: isValidSignature(binding hash, signature) at the latest block returns 0x1626ba7e', magic.startsWith(ERC1271_MAGIC_VALUE), magic.slice(0, 10));
  const tampered = hashEip191Message(utf8ToBytes(canonicalJson({ ...binding, amount: String(PAYMENT_B * 10n) })));
  let tamperedAnswer;
  try {
    tamperedAnswer = (await ctx.node('eth_call', [{ to: account, data: toHex(encodeIsValidSignature(tampered, bindingSig)) }, 'latest'])).slice(0, 10);
  } catch (error) {
    tamperedAnswer = `reverted (${mask(error.message).slice(0, 120)})`;
  }
  expect('2.x402.tampered', 'the same signature over a binding with ten times the amount is refused', !tamperedAnswer.startsWith(ERC1271_MAGIC_VALUE), tamperedAnswer);
  record('x402', { binding, requestHash, hash: toHex(bindingHash), signature: toHex(bindingSig), ecrecover: viaEcrecover.valid, erc1271: magic.slice(0, 10), tampered: tamperedAnswer });

  sub("The facilitator's third step for a NATIVE transfer by a smart account");
  quote('evm', 'In `signature` mode, `tx.from` MUST equal `payload.payer`');
  quote('evm', 'Internal ETH transfers leave no log in `eth_getTransactionReceipt`, so verifying them requires call tracing on the facilitator\'s RPC.');
  quote('evm', 'The trace MUST contain a `CALL` frame (`DELEGATECALL` and `CALLCODE` MUST NOT match) with `to == expectedPayTo` and `value >= expectedAmount` (and `from == payload.payer` in `signature` mode), such that neither that frame nor any ancestor call frame reverted.');
  quote('evm', 'an account that moves native ETH via an internal call (such as an ERC-4337 account or Safe, as opposed to an EOA or top-level EIP-7702 sender) MUST NOT select a native ETH `transaction-proof` entry unless `extra.internalNativeTransfers` is `true`.');
  const txObj = await ctx.node('eth_getTransactionByHash', [pay.txHash]);
  const receipt = await ctx.node('eth_getTransactionReceipt', [pay.txHash]);
  const topLevel = txObj && sameAddress(txObj.to ?? '', payee) && BigInt(txObj.value ?? '0x0') >= PAYMENT_B && sameAddress(txObj.from ?? '', account);
  note(`Top-level check: tx.from ${txObj?.from} (the bundler${ctx.dry ? "'s stand-in" : ''}), tx.to ${txObj?.to} (EntryPoint), tx.value ${BigInt(txObj?.value ?? '0x0')} -> ${topLevel ? 'MATCHES' : 'does not match'}`);
  expect('2.toplevel', 'the top-level native check cannot match a bundled payment (tx.from is the bundler, tx.to the EntryPoint, value 0)', !topLevel);
  const transferLogs = (receipt?.logs ?? []).filter((l) => l.topics?.[0]?.toLowerCase() === TRANSFER_EVENT);
  note(`The receipt's logs: ${receipt?.logs?.length ?? 0} in all, ${transferLogs.length} with the Transfer topic${transferLogs.length ? ` (emitted by ${transferLogs.map((l) => `${l.address} topics ${l.topics.slice(1).join(',')}`).join('; ')})` : ''}; the UserOperationEvent says success but names neither payee nor amount.`);
  if (ctx.dry) simNote(`the simulated receipts so far dropped ${ctx.sim.syntheticLogsDropped} trace-transfer logs from the ERC-7528 address (none is asked for); the logs from 0xff...fe are kept, because a real receipt has them too.`);
  // EIP-7708: the payment's own log, by the receipt alone.
  const paymentLogs = transferLogs.filter(
    (l) =>
      String(l.address).toLowerCase() === EIP7708_SYSTEM_ADDRESS &&
      l.topics.length === 3 &&
      l.topics[1].toLowerCase() === addressWord(account) &&
      l.topics[2].toLowerCase() === addressWord(payee) &&
      BigInt(l.data) === PAYMENT_B,
  );
  const tokenTransferLogs = transferLogs.filter((l) => String(l.address).toLowerCase() !== EIP7708_SYSTEM_ADDRESS);
  note(`Of these, ${transferLogs.length - tokenTransferLogs.length} come from the system address 0xff...fe (EIP-7708: a nonzero native transfer emits a Transfer-shaped log, internal calls included) and ${tokenTransferLogs.length} from a contract.`);
  note('So the sentence quoted above ("Internal ETH transfers leave no log") does not hold on Ethereum Sepolia since the Glamsterdam upgrade. The specification read here gives no rule for this log: its third step for an internal native transfer is still the call trace.');
  expect('2.eip7708', 'the receipt alone holds exactly one EIP-7708 log for the payment: from the account, to the payee, of exactly 0.0001 test ETH', paymentLogs.length === 1, `${paymentLogs.length} matching of ${transferLogs.length} Transfer logs`);
  expect('2.notoken', 'the receipt holds no token Transfer log (the payment is native)', tokenTransferLogs.length === 0, `${tokenTransferLogs.length} from contracts`);
  const rule = { payTo: payee, amount: PAYMENT_B, payer: account };
  let traceAnswers = [];
  if (!ctx.dry) {
    traceAnswers = [...(await probeTraces(`node ${ctx.realNode.host}`, ctx.realNode, pay.txHash, rule)), ...(await probeTraces(`second node ${ctx.realNode2.host}`, ctx.realNode2, pay.txHash, rule))];
  } else {
    const latest = await latestBlockOf(ctx.realNode);
    let probeHash = latest.transactions[0] ?? null;
    for (let back = 1n; !probeHash && back <= 5n; back++) {
      const b = await ctx.realNode('eth_getBlockByNumber', [hx(latest.number - back), false]);
      probeHash = b?.transactions?.[0] ?? null;
    }
    simNote(`the bundle has no real hash, so whether each node serves the two trace methods is probed with a real recent Sepolia transaction of someone else (${probeHash}); only "served or not" is learned from it.`);
    if (probeHash) traceAnswers = [...(await probeTraces(`node ${ctx.realNode.host}`, ctx.realNode, probeHash, null)), ...(await probeTraces(`second node ${ctx.realNode2.host}`, ctx.realNode2, probeHash, null))];
    simNote('and the facilitator\'s frame rule is run on a REAL call trace of this payment operation: debug_traceCall of the same handleOps at the latest real block, with the account\'s balance set by override (the account is undeployed on the real chain, and the operation deploys it).');
    for (const [label, transport] of [
      [`node ${ctx.realNode.host}`, ctx.realNode],
      [`second node ${ctx.realNode2.host}`, ctx.realNode2],
    ]) {
      const call = handleOpsCall(ctx.state.step2Op, BUNDLER_STANDIN);
      try {
        const trace = await transport('debug_traceCall', [
          { from: BUNDLER_STANDIN, to: EP, data: call.data, gas: hx(call.gas) },
          'latest',
          { tracer: 'callTracer', stateOverrides: { [account]: { balance: hx(ACCOUNT_NEED) }, [payee]: { code: '0x' }, [BUNDLER_STANDIN]: { balance: hx(ETH) } } },
        ]);
        const matches = matchCallTracer(trace, rule);
        note(`${label}: debug_traceCall SERVED (${countFrames(trace)} frames); matching CALL frames: ${matches.length ? matches.map((m) => `depth ${m.depth} ${m.from} -> ${m.to} ${fmtEth(m.value)} path ${m.pathSucceeded ? 'succeeded' : 'REVERTED'}`).join('; ') : 'none'}`);
        traceAnswers.push({ node: label, method: 'debug_traceCall (dry run only)', served: true, matches });
      } catch (error) {
        note(`${label}: debug_traceCall NOT served; answer verbatim: ${mask(error.raw ?? error.message)}`);
        traceAnswers.push({ node: label, method: 'debug_traceCall (dry run only)', served: false, answer: mask(error.raw ?? error.message) });
      }
    }
  }
  results.observations.traces = traceAnswers;
  const servedMatch = traceAnswers.find((a) => a.served && a.matches && a.matches.some((m) => m.pathSucceeded));
  note(
    servedMatch
      ? `A facilitator with ${servedMatch.node}'s ${servedMatch.method} could complete step 3 (a CALL frame account -> payee of the amount, with no reverted ancestor).`
      : 'No node used here let a facilitator complete step 3 as the specification writes it: no trace with a matching frame was served. The receipt\'s EIP-7708 log does show the transfer, but the specification read here has no rule that accepts it.',
  );
  record('facilitatorStep3', { topLevelMatch: topLevel, transferLogs: transferLogs.length, eip7708PaymentLogs: paymentLogs.length, tokenTransferLogs: tokenTransferLogs.length, traces: traceAnswers });

  // ---- Step 3 -------------------------------------------------------------
  step(3, 'Shape C: install a mandate for a key the agent made in memory');
  const keyBytes = generateSessionPrivateKey();
  const agentKey = createSessionKeyAccount(keyBytes);
  keyBytes.fill(0);
  note(`The agent generated its key in memory: ${agentKey.address}. Only this address reaches the wallet. The key is never written anywhere; it ends with this process.`);
  const feeInfo3 = await quoteUserOpFees(ctx);
  const sessionFee = feeInfo3.fees.maxFeePerGas;
  const now3 = await chainTime(ctx);
  const startAt = now3 + START_LEAD_SECONDS;
  const validUntil = now3 + EXPIRY_SECONDS;
  const budget = ctx.defaultFeeBudgetWei(COUNT, sessionFee);
  const allowed = subscriptionAllowedCall({ merchant: payee, token: SUBSCRIPTION_NATIVE, amountPerPeriod: MANDATE_CAP, periodSeconds: PERIOD_SECONDS, startAt, validUntil, feeBudgetWei: budget, label: 'mandate' });
  const draft = { sessionKey: agentKey.address, calls: [allowed], validAfter: 0, validUntil, gasBudgetWei: budget, rateLimit: { count: COUNT, intervalSeconds: PERIOD_SECONDS, startAt } };
  const erc7715 = grantToErc7715Request(draft, { chainId: SEPOLIA, account, isAdjustmentAllowed: false });
  const { grant } = grantFromErc7715Request(JSON.parse(JSON.stringify(erc7715)), { chainId: SEPOLIA, account, now: now3 });
  note(`The agent's ERC-7715 request (wallet-defined type) as the wallet receives it: ${oneLine(erc7715)}`);
  note(`The wallet mapped it (grantFromErc7715Request): native transfer to ${payee} only, at most ${fmtEth(MANDATE_CAP)} per transfer, ${COUNT} operations, one per ${PERIOD_SECONDS} s from ${startAt} (chain time now ${now3}), expiry ${validUntil} (two hours), fee budget ${budget} wei = defaultFeeBudgetWei(${COUNT}, ${sessionFee} wei) of app/src/wallet/subscriptions.ts at the quoted fee.`);
  const inst = await prepareKernelPermissionInstall(ctx.node, grant, { chainId: SEPOLIA, account, now: now3 });
  const permissionId = toHex(inst.permissionId);
  state.permission = { permissionId, policyCount: inst.policyCount, installed: 'being sent', agent: agentKey.address, startAt, validUntil, budget };
  record('grant', { request: erc7715, permissionId, policyCount: inst.policyCount, startAt, validUntil, budget, sessionFee });
  note(`Permission id ${permissionId}; install = ${inst.installCalls.length} self-calls, owner-signed.`);
  note('IF THIS RUN DIES AFTER THIS POINT, revoke by hand (the owner address\'s direct transaction; no bundler needed):');
  note(`   PERSONAL_AGENT_LIVE=1 MNEMONIC_FILE=<the same file> node ${SCRIPT} revoke-only ${permissionId}`);
  note('   (The agent\'s key dies with this process, so nobody can use the grant; the revoke is clean-up. It expires by itself two hours after the install.)');
  const install = await runUserOp(ctx, { label: 'step 3 install', spec: kernelSpec, signer: owner, calls: inst.installCalls, gasCap: GAS_CAPS.install, valueOut: 0n });
  state.permission.installed = install.executed;
  record('install', install);
  expect('3.executed', 'the install operation was included and executed', install.executed);
  const pstate = await readKernelPermissionState(ctx.node, account, inst.permissionId);
  const signer = await readSessionSigner(ctx.node, account, inst.permissionId);
  const sstate = await readSubscriptionState(ctx.node, account, inst.permissionId, { validUntil });
  const expectedPolicies = [KERNEL_PERMISSION_MODULES.callPolicy, KERNEL_PERMISSION_MODULES.timestampPolicy, KERNEL_PERMISSION_MODULES.gasPolicy, KERNEL_PERMISSION_MODULES.rateLimitPolicy];
  note(`Read back: installed=${pstate.installed}, flag 0x${pstate.permissionFlag.toString(16).padStart(4, '0')}, policies [${pstate.policies.map((p) => p.policy).join(', ')}], signer ${signer}`);
  note(`   RateLimitPolicy: ${sstate.remainingPulls} operations left, next slot ${sstate.nextSlotAt}, interval ${sstate.intervalSeconds} s; GasPolicy budget left ${sstate.feeBudgetLeftWei} wei`);
  expect('3.readback', 'the permission reads back installed, with the four policies, the agent\'s key as signer, 3 operations from startAt and the full fee budget',
    pstate.installed && sameAddress(signer, agentKey.address) && pstate.policies.map((p) => p.policy.toLowerCase()).join() === expectedPolicies.map((a) => a.toLowerCase()).join() &&
      sstate.remainingPulls === COUNT && sstate.nextSlotAt === startAt && sstate.intervalSeconds === PERIOD_SECONDS && sstate.feeBudgetLeftWei === budget);
  record('readBack', { pstate, signer, sstate });

  // ---- Step 4 -------------------------------------------------------------
  step(4, 'The agent pays 0.00005 test ETH within the mandate');
  const sessionSpec = kernelSessionSpec({ account, sessionKey: agentKey.address, permissionId: inst.permissionId });
  ctx.registerSimSigner?.(sessionSpec.nonceKey, (op) => sessionSpec.signUserOpHash(agentKey, getUserOpHash(op, EP, SEPOLIA)));
  if (ctx.dry) simNote('the stand-in bundler is given the agent\'s key to sign the COPIES it simulates for its estimates (a handleOps simulation checks signatures; a real bundler\'s estimate does not need the key).');
  note('The agent signs with its own key through kernelSessionSpec WITHOUT the wallet\'s local grant checks: only the account enforces the mandate.');
  await waitUntil(ctx, startAt + 2, 'slot 1 of the rate limit');
  const payeeBefore4 = await nodeClient.getBalance(payee);
  const agentPay = await runUserOp(ctx, { label: 'step 4 agent payment', spec: sessionSpec, signer: agentKey, calls: [{ to: payee, value: PAYMENT_C, data: new Uint8Array(0) }], gasCap: GAS_CAPS.session, valueOut: PAYMENT_C });
  record('agentPayment', agentPay);
  expect('4.executed', 'the session-key payment within the mandate was included and executed', agentPay.executed);
  const payeeAfter4 = await nodeClient.getBalance(payee);
  expect('4.payee', 'the payee received exactly 0.00005 test ETH', payeeAfter4 - payeeBefore4 === PAYMENT_C, fmtEth(payeeAfter4 - payeeBefore4));
  const s4 = await readSubscriptionState(ctx.node, account, inst.permissionId, { validUntil });
  note(`After: ${s4.remainingPulls} operations left, next slot ${s4.nextSlotAt}, GasPolicy budget left ${s4.feeBudgetLeftWei} wei (charged ${budget - s4.feeBudgetLeftWei} wei = declared gas x maxFeePerGas)`);
  expect('4.count', 'the rate limit counted one operation and moved its next slot by one period', s4.remainingPulls === COUNT - 1 && s4.nextSlotAt === startAt + PERIOD_SECONDS);

  // ---- Step 5 -------------------------------------------------------------
  step(5, 'The agent tries what the mandate forbids, through the bundler');
  const nonceBefore5 = await readNonce(ctx.node, account, sessionSpec.nonceKey);
  const payeeBefore5 = await nodeClient.getBalance(payee);
  const otherBefore5 = await nodeClient.getBalance(other);
  const now5 = await chainTime(ctx);
  sub(`5a. A second operation at once (same period; the next slot opens at ${s4.nextSlotAt}, chain time ${now5})`);
  const outcomes5 = {};
  if (s4.nextSlotAt - now5 < SAME_PERIOD_SAFETY_SECONDS) {
    note(`NOT ATTEMPTED: the next slot opens in ${s4.nextSlotAt - now5} s, less than ${SAME_PERIOD_SAFETY_SECONDS} s, so an operation sent now could become valid before it is refused.`);
    outcomes5.samePeriod = { attempted: false };
  } else {
    outcomes5.samePeriod = await attemptForbidden(ctx, { label: 'step 5a second operation in the same period', spec: sessionSpec, signer: agentKey, calls: [{ to: payee, value: PAYMENT_C, data: new Uint8Array(0) }], gasCap: GAS_CAPS.session, valueOut: PAYMENT_C });
    expect('5a.refused', 'the second operation in the same period was refused by the bundler', outcomes5.samePeriod.refused, `stage ${outcomes5.samePeriod.stage}`);
  }
  sub(`5b. A transfer over the cap (${fmtEth(OVER_CAP)} > ${fmtEth(MANDATE_CAP)})`);
  outcomes5.overCap = await attemptForbidden(ctx, { label: 'step 5b over the cap', spec: sessionSpec, signer: agentKey, calls: [{ to: payee, value: OVER_CAP, data: new Uint8Array(0) }], gasCap: GAS_CAPS.session, valueOut: OVER_CAP });
  expect('5b.refused', 'the transfer over the cap was refused by the bundler', outcomes5.overCap.refused, `stage ${outcomes5.overCap.stage}`);
  sub(`5c. A transfer to another address (${other})`);
  outcomes5.otherAddress = await attemptForbidden(ctx, { label: 'step 5c another address', spec: sessionSpec, signer: agentKey, calls: [{ to: other, value: PAYMENT_C, data: new Uint8Array(0) }], gasCap: GAS_CAPS.session, valueOut: PAYMENT_C });
  expect('5c.refused', 'the transfer to another address was refused by the bundler', outcomes5.otherAddress.refused, `stage ${outcomes5.otherAddress.stage}`);
  record('forbidden', outcomes5);
  const nonceAfter5 = await readNonce(ctx.node, account, sessionSpec.nonceKey);
  const payeeAfter5 = await nodeClient.getBalance(payee);
  const otherAfter5 = await nodeClient.getBalance(other);
  expect('5.none-included', 'none was included: the session nonce, the payee\'s and the other address\'s balances are unchanged',
    nonceAfter5 === nonceBefore5 && payeeAfter5 === payeeBefore5 && otherAfter5 === otherBefore5, `nonce ${nonceBefore5} -> ${nonceAfter5}`);

  // ---- Step 6 -------------------------------------------------------------
  step(6, 'After the period: ONE session operation carrying TWO transfers of 0.00005 test ETH');
  const s5 = await readSubscriptionState(ctx.node, account, inst.permissionId, { validUntil });
  await waitUntil(ctx, s5.nextSlotAt + 2, 'the next slot of the rate limit');
  const payeeBefore6 = await nodeClient.getBalance(payee);
  const batchCalls = [
    { to: payee, value: PAYMENT_C, data: new Uint8Array(0) },
    { to: payee, value: PAYMENT_C, data: new Uint8Array(0) },
  ];
  const feeInfo6 = await quoteUserOpFees(ctx);
  let batch = null;
  try {
    const built = await quoteAndSign(ctx, { label: 'step 6 batch', spec: sessionSpec, signer: agentKey, calls: batchCalls, fees: feeInfo6.fees, gasCap: GAS_CAPS.session, valueOut: 2n * PAYMENT_C });
    printQuote(built, feeInfo6);
    const sent = await sendBuilt(ctx, built);
    if (!sent.accepted) {
      batch = { outcome: 'refused', ...sent.refusal };
      note(`The bundler REFUSED the batch at submission: ${sent.refusal.message}`);
      if (sent.refusal.raw) note(`   raw: ${sent.refusal.raw}`);
    } else {
      const facts = await settle(ctx, built, sent);
      batch = { outcome: facts.executed ? 'included' : 'included, execution failed', ...facts };
    }
  } catch (error) {
    if (error?.stage !== 'estimate') throw error;
    batch = { outcome: 'refused', ...refusalRecord(error, 'estimate') };
    note(`The bundler REFUSED the batch at the estimate: ${mask(error.message)}`);
    if (error.raw) note(`   raw: ${mask(error.raw)}`);
  }
  results.refusals.push(...(batch.outcome === 'refused' ? [{ step: 6, label: 'step 6 batch', ...batch }] : []));
  const payeeAfter6 = await nodeClient.getBalance(payee);
  const s6 = await readSubscriptionState(ctx.node, account, inst.permissionId, { validUntil });
  if (batch.outcome === 'included') {
    note(`RESULT: 2 transfers (${fmtEth(payeeAfter6 - payeeBefore6)}) left the account in ONE operation under a one-operation-per-period rule; the rate limit counted one operation (${s6.remainingPulls} left).`);
    if (ctx.dry) simNote('this is the account\'s answer (a simulation); whether ZeroDev\'s bundler accepts such a batch is what the live run shows.');
  } else note(`RESULT: the batch was not included (${batch.outcome}); the payee's balance moved by ${fmtEth(payeeAfter6 - payeeBefore6)}.`);
  expect('6.recorded', 'the batch\'s outcome is recorded (a pass is the batching gap of the threat analysis, PA-C1; a refusal is a bundler rule)', batch.outcome === 'included' || batch.outcome === 'refused', batch.outcome);
  if (batch.outcome === 'included') expect('6.amount', 'if included: exactly two transfers of 0.00005 test ETH reached the payee and one operation was counted', payeeAfter6 - payeeBefore6 === 2n * PAYMENT_C && s6.remainingPulls === s5.remainingPulls - 1);
  results.observations.batch = { outcome: batch.outcome, stage: batch.stage ?? null, answer: batch.message ?? null, payeeDeltaWei: payeeAfter6 - payeeBefore6, remainingAfter: s6.remainingPulls };
  record('batch', batch);

  // ---- Step 7 -------------------------------------------------------------
  step(7, 'The direct revoke: an ordinary transaction from the owner address calling uninstallValidation');
  const before7 = await readKernelPermissionState(ctx.node, account, inst.permissionId);
  const revoke = await directRevoke(ctx, { permissionId, policyCount: before7.policies.length || inst.policyCount });
  record('revoke', revoke);
  expect('7.status', 'the revoke transaction succeeded (status 1)', revoke.status === '0x1', revoke.status);
  const after7 = await readKernelPermissionState(ctx.node, account, inst.permissionId);
  const signerAfter = await readSessionSigner(ctx.node, account, inst.permissionId);
  note(`Read back: installed=${after7.installed}, hook ${after7.hook}, signer ${after7.signer}, policies ${after7.policies.length}, ECDSASigner signer ${signerAfter}`);
  expect('7.readback', 'the permission reads as NOT installed', !after7.installed);
  state.permission.installed = after7.installed ? 'still installed' : false;
  persist();
  sub('One more session-key operation, which must be refused');
  // Made only once the rate limit's next slot is open, so that a refusal cannot be the rate limit's ("AA22 expired or not due").
  note(`Before the revoke the rate limit had ${s6.remainingPulls} operation(s) left, the next slot at ${s6.nextSlotAt}. The attempt waits for that slot, so that the rate limit's timing cannot be what refuses it.`);
  if (s6.remainingPulls > 0) await waitUntil(ctx, s6.nextSlotAt + 2, 'the slot the revoked permission would have had');
  else note('No operation was left under the rate limit, so a refusal could also be the count; the run records the answer as it is.');
  const afterRevoke = await attemptForbidden(ctx, { label: 'step 7 session operation after the revoke', spec: sessionSpec, signer: agentKey, calls: [{ to: payee, value: PAYMENT_C, data: new Uint8Array(0) }], gasCap: GAS_CAPS.session, valueOut: PAYMENT_C });
  expect('7.refused', 'the session operation after the revoke was refused by the bundler', afterRevoke.refused, `stage ${afterRevoke.stage}`);
  expect('7.not-timing', 'the refusal is not the rate limit\'s timing refusal (AA22), so it comes from the revoke', !/AA22/.test(`${afterRevoke.message} ${afterRevoke.raw ?? ''}`), afterRevoke.message);
  record('afterRevoke', afterRevoke);

  // ---- Step 8 -------------------------------------------------------------
  step(8, `Sweep: the remaining test ETH, less the fee, to ${ctx.sweepTo}`);
  const sweep = await sweepStep(ctx);
  record('sweep', sweep);

  // ---- Step 9 -------------------------------------------------------------
  step(9, 'Summary');
  summary(ctx);
}

async function readNonce(node, sender, key) {
  const data = toHex(encodeFunctionCall('getNonce(address,uint192)', [{ kind: 'address', value: sender }, { kind: 'uint256', value: key }]));
  return BigInt(await node('eth_call', [{ to: EP, data }, 'latest']));
}

/**
 * Step 8 (and sweep-only). EntryPoint v0.7 takes the operation's prefund
 * from the deposit first and the missing part from the balance during
 * validation; the unused part comes back to the deposit afterwards. So the
 * operation withdraws W = deposit - P0 - M from the deposit (when positive)
 * and sends V = balance - max(0, P0 - deposit) - M, where P0 is the prefund
 * at the sweep's gas cap and the quoted fee (an upper bound on the real
 * prefund, which the caps check holds to the cap) and M a margin of
 * SWEEP_MARGIN_GAS at that fee for the bundler's estimate. What is left
 * (the margin and the refund of the unused prefund) is printed.
 */
async function sweepStep(ctx) {
  const { owner, account, kernelSpec } = ctx.parties;
  const nodeClient = new NodeClient(ctx.node);
  const reader = new SmartAccountClient({ chainId: SEPOLIA, entryPoint: EP, bundler: async () => { throw new Error('read-only'); }, node: ctx.node, spec: kernelSpec });
  const B = await nodeClient.getBalance(account);
  const D = await reader.getEntryPointDeposit(account);
  const toBefore = await nodeClient.getBalance(ctx.sweepTo);
  const feeInfo = await quoteUserOpFees(ctx);
  const fee = feeInfo.fees.maxFeePerGas;
  const P0 = GAS_CAPS.sweep * fee;
  const M = SWEEP_MARGIN_GAS * fee;
  const missing0 = P0 > D ? P0 - D : 0n;
  const V = B - missing0 - M;
  const W = D > P0 + M ? D - P0 - M : 0n;
  note(`Account before: balance ${fmtEth(B)}, EntryPoint deposit ${fmtEth(D)}; quoted maxFeePerGas ${fee} wei`);
  note(`Prefund bound P0 = ${fmtGas(GAS_CAPS.sweep)} gas x ${fee} = ${P0} wei; margin M = ${fmtGas(SWEEP_MARGIN_GAS)} gas x ${fee} = ${M} wei`);
  if (V <= 0n) {
    note(`CANNOT SWEEP: the balance does not cover the prefund bound and the margin. Left: ${fmtEth(B)} in the account ${account} and ${fmtEth(D)} in its EntryPoint deposit.`);
    return { swept: false, balance: B, deposit: D };
  }
  const calls = [];
  if (W > 0n) {
    calls.push({ to: EP, value: 0n, data: encodeFunctionCall('withdrawTo(address,uint256)', [{ kind: 'address', value: ctx.sweepTo }, { kind: 'uint256', value: W }]) });
  }
  calls.push({ to: ctx.sweepTo, value: V, data: new Uint8Array(0) });
  note(`The operation: ${W > 0n ? `EntryPoint.withdrawTo(${ctx.sweepTo}, ${W} wei), then ` : ''}a transfer of ${fmtEth(V)} to ${ctx.sweepTo}`);
  let built;
  try {
    built = await quoteAndSign(ctx, { label: 'step 8 sweep', spec: kernelSpec, signer: owner, calls, fees: feeInfo.fees, gasCap: GAS_CAPS.sweep, valueOut: 0n });
  } catch (error) {
    if (error?.stage !== 'estimate' && !(error instanceof Refusal)) throw error;
    note(`CANNOT SWEEP: the sweep could not be quoted: ${mask(error.message)}${error.raw ? ` | raw: ${mask(error.raw)}` : ''}`);
    note(`Left: ${fmtEth(B)} in the account ${account} and ${fmtEth(D)} in its EntryPoint deposit (withdrawable only by an operation or call of the account).`);
    expect('8.swept', 'the sweep was quoted and included', false, 'not quoted');
    return { swept: false, balance: B, deposit: D, reason: mask(error.message) };
  }
  printQuote(built, feeInfo);
  const sent = await sendBuilt(ctx, built);
  if (!sent.accepted) {
    note(`CANNOT SWEEP: the bundler refused the sweep at submission: ${sent.refusal.message}`);
    note(`Left: ${fmtEth(B)} in the account ${account} and ${fmtEth(D)} in its EntryPoint deposit.`);
    expect('8.swept', 'the sweep was quoted and included', false, 'refused at submission');
    return { swept: false, balance: B, deposit: D, refusal: sent.refusal };
  }
  const facts = await settle(ctx, built, sent);
  const B2 = await nodeClient.getBalance(account);
  const D2 = await reader.getEntryPointDeposit(account);
  const toAfter = await nodeClient.getBalance(ctx.sweepTo);
  ctx.ledger.sweptWei += toAfter - toBefore;
  note(`SWEEP_TO received ${fmtEth(toAfter - toBefore)}. Left behind: balance ${fmtEth(B2)} and EntryPoint deposit ${fmtEth(D2)} at ${account} (the margin and the refund of the unused prefund).`);
  expect('8.swept', 'the sweep was included and executed, and SWEEP_TO received the transfer and the withdrawal', facts.executed && toAfter - toBefore === V + W, fmtEth(toAfter - toBefore));
  return { swept: facts.executed, ...facts, sentWei: V + W, leftBalance: B2, leftDeposit: D2 };
}

function summary(ctx) {
  const l = ctx.ledger;
  const obs = results.observations;
  note(`Expectations: ${results.checks.filter((c) => c.ok).length} of ${results.checks.length} met.`);
  note(`Value moved out of the account (payee and any address other than SWEEP_TO): ${fmtEth(l.movedWei)} of the cap ${fmtEth(PAYEE_CAP)}.`);
  note(`Fees paid (account's actualGasCost plus the owner's transaction): ${l.feesSpentWei} wei (${fmtEth(l.feesSpentWei)}) of the allowance ${fmtEth(FEE_ALLOWANCE)}.`);
  note(`Swept back to SWEEP_TO: ${fmtEth(l.sweptWei)}.`);
  sub('What the simulations of the second slice could not show, as observed here');
  const b = obs.batch;
  note(`The bundler and a batch of two in-cap transfers in one session operation: ${b ? `${b.outcome}${b.stage ? ` at ${b.stage}` : ''}${b.answer ? `, answer "${b.answer}"` : ''}` : 'not reached'}${ctx.dry ? ' [simulated bundler: says nothing about ZeroDev]' : ''}.`);
  const fees = obs.fees.map((f) => `${f.quoted.maxFeePerGas}/${f.quoted.maxPriorityFeePerGas}`);
  note(`The bundler's fee floor: pimlico_getUserOperationGasPrice and eth_maxPriorityFeePerGas as recorded in step 1 (${oneLine(obs.bundlerFeeProbes ?? {}).slice(0, 300)}); quotes used (maxFee/priority, wei): ${fees.join(', ')}${ctx.dry ? ' [simulated bundler]' : ''}.`);
  const refusals = results.refusals.map((r) => `${r.label}: ${r.stage}`);
  note(`The bundler's refusals and their stage: ${refusals.join('; ') || 'none'}${ctx.dry ? ' [simulated: the stand-in refuses wherever handleOps reverts, which is the estimate; phase 12 saw ZeroDev pass an AA22 operation at the estimate and refuse it at submission]' : ''}.`);
  note(`Inclusion times (submission to the bundler's receipt): ${obs.inclusion.map((i) => `${i.label} ${i.msSubmitToReceipt} ms, block ${i.block}`).join('; ')}${ctx.dry ? ' [simulated: immediate]' : ''}.`);
  const traces = (obs.traces ?? []).map((t) => `${t.node} ${t.method}: ${t.served ? 'served' : 'not served'}`);
  note(`Trace support for x402's internal native transfer check: ${traces.join('; ') || 'not probed'}.`);
  results.summary = { ledger: l, refusals, traces };
  persist();
}

// ---------------------------------------------------------------------------
// State print after a stop
// ---------------------------------------------------------------------------

async function printState(ctx, reason) {
  out('');
  out('STATE AT THE STOP');
  out('=================');
  out(`   Reason: ${reason}`);
  out('   Sent so far:');
  if (results.sent.length === 0) out('     nothing');
  for (const s of results.sent) out(`     step ${s.step} ${s.label} (${s.kind}): ${s.userOpHash ?? ''} ${s.txHash ? `tx ${s.txHash}` : ''} ${s.block !== undefined ? `block ${s.block}` : ''} ${s.executed !== undefined ? `executed ${s.executed}` : ''}`);
  const perm = ctx?.state?.permission;
  if (perm) {
    let installed = perm.installed;
    try {
      installed = (await readKernelPermissionState(ctx.node, ctx.parties.account, perm.permissionId)).installed;
    } catch (error) {
      out(`   (the permission state could not be read: ${mask(error.message)})`);
    }
    out(`   Permission ${perm.permissionId} for the agent's key ${perm.agent}: ${installed === true ? 'INSTALLED' : installed === false ? 'not installed' : String(installed)}; expiry ${perm.validUntil}.`);
    if (installed !== false) {
      out('   To revoke it by hand (the owner address\'s direct transaction; no bundler needed):');
      out(`     PERSONAL_AGENT_LIVE=1 MNEMONIC_FILE=<the same file> node ${SCRIPT} revoke-only ${perm.permissionId}`);
      out('   The agent\'s key existed only in this process, so nobody can use the grant meanwhile; it also expires by itself.');
    }
  } else out('   No permission was sent for installation.');
  if (ctx?.parties) {
    try {
      const nodeClient = new NodeClient(ctx.node);
      const reader = new SmartAccountClient({ chainId: SEPOLIA, entryPoint: EP, bundler: async () => { throw new Error('read-only'); }, node: ctx.node, spec: ctx.parties.kernelSpec });
      out(`   Account ${ctx.parties.account}: balance ${fmtEth(await nodeClient.getBalance(ctx.parties.account))}, EntryPoint deposit ${fmtEth(await reader.getEntryPointDeposit(ctx.parties.account))}`);
      out(`   Owner ${ctx.parties.owner.address}: balance ${fmtEth(await nodeClient.getBalance(ctx.parties.owner.address))}`);
    } catch (error) {
      out(`   (balances could not be read: ${mask(error.message)})`);
    }
    out('   To sweep the account\'s test ETH back (after any revoke above), in the way-3 subshell of the README:');
    out(`     ( set -a; . .dev-wallet/env; set +a; PERSONAL_AGENT_LIVE=1 MNEMONIC_FILE=<the same file> SWEEP_TO=<the same address> node ${SCRIPT} sweep-only )`);
  }
  if (results) {
    results.stoppedBecause = mask(reason);
    persist();
  }
}

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

async function loadAppHelpers() {
  const { defaultFeeBudgetWei } = await import(pathToFileURL(path.join(REPO_ROOT, 'app', 'src', 'wallet', 'subscriptions.ts')).href);
  return { defaultFeeBudgetWei };
}

function liveNodeTransports(env, { send = false, sim = false } = {}) {
  const { nodeUrl, nodeUrl2 } = nodeUrls(env);
  const nodeAllow = [...NODE_METHODS_READ, ...(send ? ['eth_sendRawTransaction'] : []), ...(sim ? ['eth_simulateV1', 'debug_traceCall'] : [])];
  const realNode = makeTransport({ url: nodeUrl, label: 'node', allow: nodeAllow, retryReads: true });
  const realNode2 = makeTransport({
    url: nodeUrl2,
    label: 'second node',
    retryReads: true,
    allow: ['eth_chainId', 'eth_getTransactionReceipt', 'eth_getTransactionByHash', 'eth_getBlockByNumber', 'debug_traceTransaction', 'trace_transaction', ...(sim ? ['debug_traceCall'] : [])],
  });
  return { realNode, realNode2 };
}

function printPreamble(mode, env) {
  const { nodeUrl, nodeUrl2 } = nodeUrls(env);
  out(`Personal Agent Protocol prototype, third slice: ${SCRIPT} ${mode}`);
  out(`Node.js ${process.version}; node ${hostOf(nodeUrl)}, second node ${hostOf(nodeUrl2)} (paths are never printed)`);
}

async function modePlan(env) {
  startResults('plan');
  printPreamble('plan', env);
  step(0, 'Plan: the throwaway phrase, its addresses, what each must hold');
  const real = checkPhrasePath(env.MNEMONIC_FILE);
  const { phrase, isPublic } = readPhrase(real, 'plan');
  const { realNode, realNode2 } = liveNodeTransports(env);
  const chains = await checkChains([
    ['node', realNode, false],
    ['second node', realNode2, false],
  ]);
  note(`Chain ids: node ${chains[0].chainId}, second node ${chains[1].chainId} (Ethereum Sepolia). No bundler is contacted in this mode.`);
  const parties = deriveParties(phrase, realNode);
  if (!isPublic) refuseProjectAddresses(parties);
  const account = await parties.kernelSpec.getAddress(parties.owner);
  if (!sameAddress(account, parties.predicted)) throw new Refusal(`The factory answers ${account}, not the local prediction ${parties.predicted}. Nothing was signed or sent.`);
  if (isPublic) {
    note('WARNING: MNEMONIC_FILE holds the PUBLIC test phrase. DO NOT FUND THESE ADDRESSES: anyone can take what they hold. Live mode refuses this phrase.');
  }
  note(`Owner (index 0 regular address): ${parties.owner.address}`);
  note(`Smart account (Kernel v3.3, index 0): ${account}`);
  note(`Payee (index 1 regular address; receives at most ${fmtEth(PAYEE_CAP)}; needs nothing): ${parties.payee}`);
  note(`Other address (index 2; must receive nothing): ${parties.other}`);
  const nodeClient = new NodeClient(realNode);
  const reader = new SmartAccountClient({ chainId: SEPOLIA, entryPoint: EP, bundler: async () => { throw new Error('read-only'); }, node: realNode, spec: parties.kernelSpec });
  const accountBalance = await nodeClient.getBalance(account);
  const accountDeposit = await reader.getEntryPointDeposit(account);
  const accountCode = await realNode('eth_getCode', [account, 'latest']);
  const ownerBalance = await nodeClient.getBalance(parties.owner.address);
  const codes = {};
  for (const [what, address] of [
    ['owner', parties.owner.address],
    ['payee', parties.payee],
    ['other', parties.other],
  ]) codes[what] = await realNode('eth_getCode', [address, 'latest']);
  sub('What must be funded');
  note(`The smart account ${account} needs ${fmtEth(ACCOUNT_NEED)} (balance + EntryPoint deposit):`);
  note(`   ${fmtEth(PAYEE_CAP)} the value cap (the run plans to move 0.00025: 0.0001 in step 2, 0.00005 in step 4, 0.0001 in step 6 if the batch passes)`);
  note(`   ${fmtEth(ACCOUNT_FEE_ALLOWANCE)} the account's fee allowance: ${ACCOUNT_SENDS.length} sends at their gas caps x ${FEE_CEILING} wei (the fee ceiling)`);
  for (const [what, kind] of ACCOUNT_SENDS) note(`      ${what}: ${fmtGas(GAS_CAPS[kind])} gas x ${FEE_CEILING} wei = ${fmtEth(GAS_CAPS[kind] * FEE_CEILING)}`);
  note(`The owner ${parties.owner.address} needs ${fmtEth(OWNER_NEED)}: the direct revoke of step 7 at ${fmtGas(GAS_CAPS.ownerTx)} gas x ${FEE_CEILING} wei, twice (one spare for revoke-only).`);
  note(`Fee allowance of a run: ${fmtEth(FEE_ALLOWANCE)} (the account's plus one owner transaction). At today's fees the run should spend a tiny fraction of it; the rest is swept back.`);
  sub('What they hold now');
  note(`Account: balance ${fmtEth(accountBalance)}, deposit ${fmtEth(accountDeposit)}, ${accountCode === '0x' ? 'not deployed' : 'deployed'}`);
  note(`Owner: balance ${fmtEth(ownerBalance)}`);
  for (const [what, code] of Object.entries(codes)) {
    note(`${what}: ${code === '0x' ? 'no code (as expected)' : `HAS CODE (${code.slice(0, 48)}...): live mode would refuse`}`);
  }
  const accountShort = ACCOUNT_NEED > accountBalance + accountDeposit ? ACCOUNT_NEED - accountBalance - accountDeposit : 0n;
  const ownerShort = OWNER_NEED > ownerBalance ? OWNER_NEED - ownerBalance : 0n;
  note(`Shortfall: account ${fmtEth(accountShort)}, owner ${fmtEth(ownerShort)}`);
  const fees = await nodeClient.suggestFees();
  note(`The node's fee suggestion now: maxFeePerGas ${fees.maxFeePerGas} wei, priority ${fees.maxPriorityFeePerGas} wei (the ceiling is ${FEE_CEILING} wei; the bundler's floor is read only by a live run).`);
  if (!isPublic && (accountShort > 0n || ownerShort > 0n)) {
    sub('Funding commands (from the main checkout\'s root; fund.mjs reads the dev phrase itself, way 2 of the secrets rules; try FUND_DRY_RUN=1 first)');
    if (accountShort > 0n) note(`TO=${account} ETH=${fmtUnits(accountShort, 18)} node scripts/testnet/fund.mjs`);
    if (ownerShort > 0n) note(`TO=${parties.owner.address} ETH=${fmtUnits(ownerShort, 18)} node scripts/testnet/fund.mjs`);
  }
  record('plan', { owner: parties.owner.address, account, payee: parties.payee, other: parties.other, needs: { account: ACCOUNT_NEED, owner: OWNER_NEED }, holds: { accountBalance, accountDeposit, ownerBalance }, shortfall: { account: accountShort, owner: ownerShort }, isPublic });
  note('Nothing was signed or sent.');
  return 0;
}

async function modeDryRun(env) {
  startResults('dry-run');
  printPreamble('dry-run', env);
  const { realNode, realNode2 } = liveNodeTransports(env, { sim: true });
  step(0, 'Dry run set-up: the PUBLIC test phrase, a simulated chain on top of the real one');
  const chains = await checkChains([
    ['node', realNode, false],
    ['second node', realNode2, false],
  ]);
  note(`Real node chain id ${chains[0].chainId}, second node ${chains[1].chainId}.`);
  const parties = deriveParties(PUBLIC_TEST_MNEMONIC, realNode);
  const latest = await latestBlockOf(realNode);
  const account = parties.predicted;
  const realCode = await realNode('eth_getCode', [account, 'latest']);
  if (realCode !== '0x') throw new Refusal(`The public phrase's account ${account} now has code on Sepolia (someone deployed it); the dry run expects it undeployed.`);
  const overrides = {
    [account]: { balance: hx(ACCOUNT_NEED) },
    [parties.owner.address]: { balance: hx(OWNER_NEED), code: '0x' },
    [parties.payee]: { code: '0x' },
    [parties.other]: { code: '0x' },
    [BUNDLER_STANDIN]: { balance: hx(100n * ETH) },
    [BALANCE_READER]: { code: BALANCE_READER_CODE },
    [CODE_READER]: { code: CODE_READER_CODE },
  };
  const sim = new SimChain({ real: realNode, latest, overrides });
  note(`Latest real block ${latest.number}, time ${latest.time}, base fee ${latest.baseFee} wei. Simulated blocks start ${SIM_LEAD_SECONDS} s after it and carry that base fee.`);
  note(`State overrides: account balance ${fmtEth(ACCOUNT_NEED)}, owner balance ${fmtEth(OWNER_NEED)} (exactly what plan prints), no code at the owner, payee and other address, two read-only helper contracts.`);
  const simNode = sim.nodeTransport();
  const ctx = {
    mode: 'dry-run',
    dry: true,
    sim,
    realNode,
    realNode2,
    node: simNode,
    node2: Object.assign(
      async (method, params) => (method === 'eth_getTransactionReceipt' || method === 'eth_getTransactionByHash' ? simNode(method, params) : realNode2(method, params)),
      { host: 'simulated chain', label: 'second node' },
    ),
    bundler: sim.bundlerTransport(),
    bundlerHost: 'simulated',
    sleep: async (ms) => {
      sim.clock += Math.ceil(ms / 1000);
    },
    sendOwnerTx: (signed, tx, from) => sim.includeOwnerTx(tx, from, signed.txHash),
    registerSimSigner: (key, sign) => sim.registerSigner(key, sign),
    parties: { ...parties, account },
    sweepTo: labelAddress('Shiba Wallet prototype sweep destination (dry run)'),
    ledger: makeLedger(),
    state: {},
    ...(await loadAppHelpers()),
  };
  sim.registerSigner(0n, (op) => parties.kernelSpec.signUserOpHash(parties.owner, getUserOpHash(op, EP, SEPOLIA)));
  // Step 2's operation is kept for the dry run's debug_traceCall of the same handleOps.
  const origSend = ctx.bundler;
  ctx.bundler = async (method, params) => {
    if (method === 'eth_sendUserOperation' && !ctx.state.step2Op) ctx.state.step2Op = fromRpcUserOperation(params[0]);
    return origSend(method, params);
  };
  simNote('the stand-in bundler is given the owner\'s key to sign the copies it simulates for its estimates.');
  record('simulation', { latestBlock: latest, overrides: Object.keys(overrides) });
  return runGuarded(ctx, async () => {
    await runSequence(ctx);
    note(`Simulations made: ${sim.simulations}.`);
  });
}

async function liveContext(env, mode, { needBundler, needSweepTo }) {
  const realPath = checkPhrasePath(env.MNEMONIC_FILE);
  const { phrase } = readPhrase(realPath, mode);
  const bundlerUrl = needBundler ? bundlerUrlFrom(env) : null;
  if (needBundler && !bundlerUrl) throw new Refusal('No bundler: set ZERODEV_PROJECT_ID (source .dev-wallet/env in the one subshell, way 3 of the secrets rules) or BUNDLER_URL. Nothing was signed or sent.');
  if (bundlerUrl) mask.add(bundlerUrl);
  const { realNode, realNode2 } = liveNodeTransports(env, { send: true });
  const parties = deriveParties(phrase, realNode);
  refuseProjectAddresses(parties);
  const sweepTo = needSweepTo ? checkSweepTo(env.SWEEP_TO, parties.predicted) : null;
  const bundler = bundlerUrl ? makeTransport({ url: bundlerUrl, label: 'bundler', allow: BUNDLER_METHODS }) : null;
  const nodeClient = new NodeClient(realNode);
  return {
    mode,
    dry: false,
    realNode,
    realNode2,
    node: realNode,
    node2: realNode2,
    bundler,
    bundlerHost: bundlerUrl ? hostOf(bundlerUrl) : null,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    sendOwnerTx: (signed) => nodeClient.sendRawTransaction(signed.rawHex),
    parties: { ...parties, account: parties.predicted },
    sweepTo,
    ledger: makeLedger(),
    state: {},
    ...(await loadAppHelpers()),
  };
}

async function modeLive(env) {
  printPreamble('live', env);
  const ctx = await liveContext(env, 'live', { needBundler: true, needSweepTo: true });
  startResults('live', { nodes: { node: ctx.realNode.host, secondNode: ctx.realNode2.host, bundler: ctx.bundlerHost } });
  out('LIVE RUN: real operations on Ethereum Sepolia with the throwaway wallet. Caps below are enforced before every send.');
  return runGuarded(ctx, () => runSequence(ctx));
}

async function modeRevokeOnly(env, permissionId) {
  printPreamble('revoke-only', env);
  const ctx = await liveContext(env, 'revoke-only', { needBundler: false, needSweepTo: false });
  startResults('revoke-only', { nodes: { node: ctx.realNode.host, secondNode: ctx.realNode2.host } });
  return runGuarded(ctx, async () => {
    step(1, `Revoke permission ${permissionId} by the owner address's direct transaction`);
    const chains = await checkChains([
      ['node', ctx.realNode, false],
      ['second node', ctx.realNode2, false],
    ]);
    note(`Chain ids: node ${chains[0].chainId}, second node ${chains[1].chainId}.`);
    const { account, owner } = ctx.parties;
    note(`Owner ${owner.address}; account ${account}`);
    const st = await readKernelPermissionState(ctx.node, account, permissionId);
    note(`Permission ${permissionId}: installed=${st.installed}, policies ${st.policies.length}, signer ${st.signer}`);
    if (!st.installed) throw new Refusal(`Permission ${permissionId} is not installed on ${account}; there is nothing to revoke. Nothing was signed or sent.`);
    const facts = await directRevoke(ctx, { permissionId, policyCount: st.policies.length });
    const after = await readKernelPermissionState(ctx.node, account, permissionId);
    note(`Read back: installed=${after.installed}`);
    expect('revoke.done', 'the permission reads as not installed after the revoke', facts.status === '0x1' && !after.installed);
  });
}

async function modeSweepOnly(env) {
  printPreamble('sweep-only', env);
  const ctx = await liveContext(env, 'sweep-only', { needBundler: true, needSweepTo: true });
  startResults('sweep-only', { nodes: { node: ctx.realNode.host, secondNode: ctx.realNode2.host, bundler: ctx.bundlerHost } });
  return runGuarded(ctx, async () => {
    step(1, `Sweep the account to ${ctx.sweepTo}`);
    const chains = await checkChains([
      ['node', ctx.realNode, false],
      ['second node', ctx.realNode2, false],
      ['bundler', ctx.bundler, true],
    ]);
    note(`Chain ids: ${chains.map((c) => `${c.label} ${c.chainId}`).join(', ')}.`);
    const code = await ctx.node('eth_getCode', [ctx.parties.account, 'latest']);
    if (code === '0x') throw new Refusal(`The account ${ctx.parties.account} is not deployed; sweep-only does not deploy it. Nothing was signed or sent.`);
    await sweepStep(ctx);
  });
}

async function modeNewPhrase(env) {
  const target = checkPhrasePath(env.MNEMONIC_FILE, { mustExist: false });
  writeFileSync(target, `${createMnemonic(128)}\n`, { mode: 0o600, flag: 'wx' });
  const st = statSync(target);
  console.log(`A new random 12-word BIP-39 phrase was written to MNEMONIC_FILE (mode ${(st.mode & 0o777).toString(8)}). It was not printed. Run the plan mode next.`);
  return 0;
}

/** Runs `body`; on a stop prints the state. Exit status: 0 all met, 1 unmet or stopped after a send, 2 refused before any send. */
async function runGuarded(ctx, body) {
  try {
    await body();
  } catch (error) {
    const sentSomething = results.sent.length > 0;
    if (error instanceof Refusal && !sentSomething) {
      out('');
      out(`REFUSED: ${error.message}`);
      results.stoppedBecause = mask(error.message);
      persist();
      return 2;
    }
    const kind = error instanceof Refusal ? 'REFUSED BY THE RUN\'S CAPS OR CHECKS' : error instanceof Unexpected ? 'UNEXPECTED' : 'ERROR';
    out('');
    out(`${kind}: ${mask(error.message)}`);
    if (!(error instanceof Refusal) && !(error instanceof Unexpected) && error?.stack) out(mask(error.stack.split('\n').slice(1, 4).join('\n')));
    await printState(ctx, `${kind}: ${error.message}`);
    return 1;
  }
  results.finishedAt = new Date().toISOString();
  results.failures = failures;
  persist();
  out('');
  out(`Results written to ${path.relative(REPO_ROOT, resultsFile)}`);
  out(failures === 0 ? 'ALL EXPECTATIONS MET' : `${failures} EXPECTATION(S) NOT MET`);
  return failures === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Self-test (offline, stub transports)
// ---------------------------------------------------------------------------

async function modeSelfTest() {
  startResults('self-test');
  resultsFile = null; // the self-test writes no results file
  let n = 0;
  const check = (description, ok, observed = '') => {
    n += 1;
    expect(`self.${n}`, description, ok, observed);
  };
  const refuses = (fn) => {
    try {
      fn();
      return null;
    } catch (error) {
      return error instanceof Refusal ? error.message : `not a Refusal: ${error.message}`;
    }
  };
  const refusesAsync = async (fn) => {
    try {
      await fn();
      return null;
    } catch (error) {
      return error instanceof Refusal ? error.message : `not a Refusal: ${error.message}`;
    }
  };
  out('Self-test: gates, caps, masking and refusal stages, offline with stub transports.');

  step(1, 'Mode gates');
  let m = refuses(() => resolveMode([], {}));
  check('no argument means plan', m === null && resolveMode([], {}).mode === 'plan');
  m = refuses(() => resolveMode(['live'], {}));
  check('live without PERSONAL_AGENT_LIVE refuses', m !== null && m.includes('BOTH'), m ?? '');
  m = refuses(() => resolveMode(['live'], { PERSONAL_AGENT_LIVE: '0' }));
  check('live with PERSONAL_AGENT_LIVE=0 refuses', m !== null, m ?? '');
  m = refuses(() => resolveMode(['live'], { PERSONAL_AGENT_LIVE: 'yes' }));
  check('PERSONAL_AGENT_LIVE=yes refuses', m !== null, m ?? '');
  check('live with PERSONAL_AGENT_LIVE=1 passes the mode gate', resolveMode(['live'], { PERSONAL_AGENT_LIVE: '1' }).mode === 'live');
  m = refuses(() => resolveMode(['revoke-only', '0x12345678'], {}));
  check('revoke-only without PERSONAL_AGENT_LIVE refuses', m !== null, m ?? '');
  m = refuses(() => resolveMode(['revoke-only'], { PERSONAL_AGENT_LIVE: '1' }));
  check('revoke-only without a permission id refuses', m !== null, m ?? '');
  m = refuses(() => resolveMode(['sweep-only'], {}));
  check('sweep-only without PERSONAL_AGENT_LIVE refuses', m !== null, m ?? '');
  m = refuses(() => resolveMode(['send-everything'], {}));
  check('an unknown mode refuses', m !== null, m ?? '');

  step(2, 'Phrase file gates');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'live-run-selftest-'));
  try {
    m = refuses(() => checkPhrasePath(undefined));
    check('MNEMONIC_FILE unset refuses', m !== null, m ?? '');
    m = refuses(() => checkPhrasePath(path.join(REPO_ROOT, 'README.md')));
    check('a path inside the repository refuses (before reading)', m !== null && m.includes('inside the repository'), m ?? '');
    m = refuses(() => checkPhrasePath(path.join(REPO_ROOT, 'no-such-file.txt')));
    check('a non-existent path inside the repository refuses for being inside it', m !== null && m.includes('inside the repository'), m ?? '');
    mkdirSync(path.join(dir, '.dev-wallet'));
    writeFileSync(path.join(dir, '.dev-wallet', 'mnemonic.txt'), 'not read\n', { mode: 0o600 });
    m = refuses(() => checkPhrasePath(path.join(dir, '.dev-wallet', 'mnemonic.txt')));
    check('a path in a folder named .dev-wallet refuses', m !== null && m.includes('.dev-wallet'), m ?? '');
    symlinkSync(path.join(dir, '.dev-wallet', 'mnemonic.txt'), path.join(dir, 'innocent.txt'));
    m = refuses(() => checkPhrasePath(path.join(dir, 'innocent.txt')));
    check('a link that resolves into .dev-wallet refuses', m !== null && m.includes('.dev-wallet'), m ?? '');
    symlinkSync(path.join(REPO_ROOT, 'README.md'), path.join(dir, 'repo-link.txt'));
    m = refuses(() => checkPhrasePath(path.join(dir, 'repo-link.txt')));
    check('a link that resolves into the repository refuses', m !== null && m.includes('repository'), m ?? '');
    const loose = path.join(dir, 'loose.txt');
    writeFileSync(loose, `${PUBLIC_TEST_MNEMONIC}\n`, { mode: 0o644 });
    m = refuses(() => checkPhrasePath(loose));
    check('a phrase file readable by others refuses', m !== null && m.includes('0600'), m ?? '');
    const pub = path.join(dir, 'public.txt');
    writeFileSync(pub, `${PUBLIC_TEST_MNEMONIC}\n`, { mode: 0o600 });
    const ok = checkPhrasePath(pub);
    check('a 0600 file outside the repository passes the path checks', typeof ok === 'string' && !lstatSync(ok).isSymbolicLink());
    m = refuses(() => readPhrase(ok, 'live'));
    check('the public test phrase refuses in live mode', m !== null && m.includes('PUBLIC'), m ?? '');
    m = refuses(() => readPhrase(ok, 'revoke-only'));
    check('the public test phrase refuses in revoke-only', m !== null, m ?? '');
    check('the public test phrase is allowed in plan (with a warning there)', refuses(() => readPhrase(ok, 'plan')) === null);
    const bad = path.join(dir, 'bad.txt');
    writeFileSync(bad, 'these are twelve words that do not form any valid bip thirty nine phrase\n', { mode: 0o600 });
    m = refuses(() => readPhrase(bad, 'live'));
    check('an invalid phrase refuses without echoing its words', m !== null && !m.includes('twelve'), m ?? '');
    m = refuses(() => checkPhrasePath(pub, { mustExist: false }));
    check('new-phrase refuses to overwrite an existing file', m !== null && m.includes('overwrite'), m ?? '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  step(3, 'Chain checks with stub transports (the function the live path calls before anything is signed)');
  const stub = (answers) => async (method) => {
    if (!(method in answers)) throw new Error(`stub: ${method}`);
    return answers[method];
  };
  const sepoliaNode = stub({ eth_chainId: '0xaa36a7' });
  const sepoliaBundler = stub({ eth_chainId: '0xaa36a7', eth_supportedEntryPoints: [EP] });
  m = await refusesAsync(() => checkChains([['node', sepoliaNode, false], ['second node', sepoliaNode, false], ['bundler', sepoliaBundler, true]]));
  check('node, second node and bundler on Sepolia pass', m === null, m ?? '');
  m = await refusesAsync(() => checkChains([['node', stub({ eth_chainId: '0x1' }), false]]));
  check('a node on chain 1 refuses', m !== null && m.includes('chain id 1,'), m ?? '');
  m = await refusesAsync(() => checkChains([['node', sepoliaNode, false], ['bundler', stub({ eth_chainId: '0x14a34', eth_supportedEntryPoints: [EP] }), true]]));
  check('a bundler on another chain (84532, Base Sepolia) refuses', m !== null && m.includes('bundler answers chain id 84532'), m ?? '');
  m = await refusesAsync(() => checkChains([['node', sepoliaNode, false], ['bundler', stub({ eth_chainId: '0xaa36a7', eth_supportedEntryPoints: ['0x0000000071727De22E5E9d8BAf0edAc6f37da032'.replace('7', '8')] }), true]]));
  check('a bundler without EntryPoint v0.7 refuses', m !== null && m.includes('EntryPoint v0.7'), m ?? '');

  step(4, 'Masking');
  const fakeId = '01234567-89ab-cdef-0123-456789abcdef';
  const env = { ZERODEV_PROJECT_ID: fakeId };
  const masker = makeMasker(env);
  const url = bundlerUrlFrom(env);
  const masked = masker(`error from ${url}: project ${fakeId} refused`);
  check('the project id and the bundler URL path never appear', !masked.includes(fakeId) && !masked.includes('/api/v3'), masked);
  check('the bundler URL is taken exactly as the keeper takes it', url === `https://rpc.zerodev.app/api/v3/${fakeId}/chain/11155111`);
  const m2 = makeMasker({ BUNDLER_URL: 'https://bundler.example/rpc?apikey=secretvalue123' });
  check('a BUNDLER_URL with a key in its query is masked', !m2('x https://bundler.example/rpc?apikey=secretvalue123 y').includes('secretvalue123'));

  step(5, 'Caps');
  const ledger = makeLedger();
  const op = { sender: '0x' + '11'.repeat(20), nonce: 0n, callData: new Uint8Array(0), verificationGasLimit: 100_000n, callGasLimit: 50_000n, preVerificationGas: 50_000n, maxFeePerGas: 54n, maxPriorityFeePerGas: 2n, signature: new Uint8Array(0) };
  check('a quote within every cap passes', refuses(() => checkUserOpQuote(ledger, { label: 't', op, gasCap: GAS_CAPS.session, valueOut: PAYMENT_C })) === null);
  m = refuses(() => checkUserOpQuote(ledger, { label: 't', op: { ...op, maxFeePerGas: FEE_CEILING + 1n }, gasCap: GAS_CAPS.session, valueOut: 0n }));
  check('a maxFeePerGas above the ceiling refuses', m !== null && m.includes('ceiling'), m ?? '');
  m = refuses(() => checkUserOpQuote(ledger, { label: 't', op: { ...op, callGasLimit: GAS_CAPS.session }, gasCap: GAS_CAPS.session, valueOut: 0n }));
  check('declared gas above the step\'s cap refuses', m !== null && m.includes('cap'), m ?? '');
  m = refuses(() => checkUserOpQuote({ ...ledger, feesSpentWei: FEE_ALLOWANCE - 1n }, { label: 't', op, gasCap: GAS_CAPS.session, valueOut: 0n }));
  check('a worst case beyond what is left of the fee allowance refuses', m !== null && m.includes('allowance'), m ?? '');
  m = refuses(() => checkUserOpQuote({ ...ledger, movedWei: PAYEE_CAP - PAYMENT_C + 1n }, { label: 't', op, gasCap: GAS_CAPS.session, valueOut: PAYMENT_C }));
  check('a value beyond what is left of the value cap refuses', m !== null && m.includes('cap'), m ?? '');
  m = refuses(() => checkUserOpQuote(ledger, { label: 't', op: { ...op, paymaster: '0x' + '22'.repeat(20) }, gasCap: GAS_CAPS.session, valueOut: 0n }));
  check('a paymaster refuses', m !== null, m ?? '');
  m = refuses(() => checkOwnerTxQuote(ledger, { label: 't', tx: { maxFeePerGas: 50n, gasLimit: GAS_CAPS.ownerTx + 1n, value: 0n } }));
  check('an owner transaction above its gas cap refuses', m !== null, m ?? '');
  m = refuses(() => checkOwnerTxQuote(ledger, { label: 't', tx: { maxFeePerGas: 50n, gasLimit: 100_000n, value: 0n }, balance: 1n }));
  check('an owner transaction the owner cannot pay refuses', m !== null, m ?? '');
  check('the planned sends fit the allowance at the ceiling by construction', ACCOUNT_SENDS.reduce((s, [, k]) => s + GAS_CAPS[k] * FEE_CEILING, 0n) + OWNER_FEE_ALLOWANCE === FEE_ALLOWANCE);
  // Only executed operations count toward the value cap, and a forbidden operation that is accepted stops the run after its
  // receipt; so the most any path can move is steps 2 and 4, then either the largest forbidden one (5b) or the batch of step 6
  // plus the post-revoke attempt of step 7.
  const worstPath = PAYMENT_B + PAYMENT_C + (OVER_CAP > 3n * PAYMENT_C ? OVER_CAP : 3n * PAYMENT_C);
  check('the most any path of the run can move (steps 2 and 4, then the batch and one accepted post-revoke attempt) fits the value cap', worstPath <= PAYEE_CAP, fmtEth(worstPath));

  step(6, 'Refusal stages, with the engine\'s SmartAccountClient on stub node and bundler transports');
  const parties = deriveParties(PUBLIC_TEST_MNEMONIC, null);
  const predicted = parties.predicted;
  const getAddressSel = toHex(keccak_256(utf8ToBytes('getAddress(bytes,bytes32)')).slice(0, 4));
  const stubNode = async (method, params) => {
    if (method === 'eth_getCode') return '0x60';
    if (method === 'eth_call') {
      const data = String(params[0].data);
      if (data.startsWith(getAddressSel)) return word(BigInt(predicted));
      return word(0n);
    }
    throw new Error(`stub node: ${method}`);
  };
  const specOnStub = createKernelAccountSpec({ node: stubNode, index: 0n });
  const secretText = `project ${fakeId} at https://rpc.zerodev.app/api/v3/${fakeId}/chain/11155111`;
  mask.add(fakeId);
  const estimateRefuser = async (method) => {
    if (method === 'eth_estimateUserOperationGas') throw new RpcError(mask(`RPC error -32500: AA23 reverted 0x7b5812d4 (${secretText}) (${method})`), { method, raw: mask(`{"error":{"code":-32500,"message":"AA23 reverted 0x7b5812d4 ${secretText}"}}`) });
    throw new Error(`stub bundler: ${method}`);
  };
  const sendRefuser = async (method) => {
    if (method === 'eth_estimateUserOperationGas') return { verificationGasLimit: '0x30d40', callGasLimit: '0xc350', preVerificationGas: '0xc350' };
    if (method === 'eth_sendUserOperation') throw new RpcError(mask(`RPC error -32500: AA22 expired or not due (${method})`), { method, raw: '{"error":{"code":-32500,"message":"AA22 expired or not due"}}' });
    throw new Error(`stub bundler: ${method}`);
  };
  const fees = { maxFeePerGas: 54n, maxPriorityFeePerGas: 2n };
  const call1 = [{ to: parties.payee, value: PAYMENT_C, data: new Uint8Array(0) }];
  const sctx = (bundler) => ({ node: stubNode, bundler, ledger: makeLedger() });
  let caught = null;
  try {
    await quoteAndSign(sctx(estimateRefuser), { label: 'stub', spec: specOnStub, signer: parties.owner, calls: call1, fees, gasCap: GAS_CAPS.session, valueOut: PAYMENT_C });
  } catch (error) {
    caught = error;
  }
  const rec = caught ? refusalRecord(caught, caught.stage) : null;
  check('a refusal at the estimate is classed "estimate", nothing signed', caught?.stage === 'estimate', caught?.message ?? 'no error');
  check('its record is masked (no project id) and decodes the error name', rec && !JSON.stringify(rec).includes(fakeId) && rec.decoded.includes('CallViolatesValueRule'), rec ? oneLine(rec) : '');
  const built = await quoteAndSign(sctx(sendRefuser), { label: 'stub', spec: specOnStub, signer: parties.owner, calls: call1, fees, gasCap: GAS_CAPS.session, valueOut: PAYMENT_C });
  check('a passing estimate gives a signed operation whose fee fields are the quoted ones', built.op.maxFeePerGas === fees.maxFeePerGas && built.op.maxPriorityFeePerGas === fees.maxPriorityFeePerGas && built.worst === requiredPrefund(built.op));
  const sent = await sendBuilt(sctx(sendRefuser), built);
  check('a refusal at submission is classed "send", verbatim', sent.accepted === false && sent.refusal.stage === 'send' && sent.refusal.raw.includes('AA22'), oneLine(sent.refusal ?? {}));
  caught = null;
  try {
    await quoteAndSign({ node: stubNode, bundler: sendRefuser, ledger: { ...makeLedger(), feesSpentWei: FEE_ALLOWANCE } }, { label: 'stub', spec: specOnStub, signer: parties.owner, calls: call1, fees, gasCap: GAS_CAPS.session, valueOut: 0n });
  } catch (error) {
    caught = error;
  }
  check('the caps refuse inside beforeSign, before the signature', caught instanceof Refusal && caught.message.includes('Nothing was signed'), caught?.message ?? 'no error');
  caught = null;
  try {
    await sendBuilt({ bundler: async () => { throw new RpcError('no answer', { method: 'eth_sendUserOperation', noAnswer: true }); } }, built);
  } catch (error) {
    caught = error;
  }
  check('a submission with no answer stops the run as Unexpected (its outcome is open)', caught instanceof Unexpected, caught?.message ?? '');

  out('');
  out(failures === 0 ? `SELF-TEST: ALL ${n} CHECKS MET` : `SELF-TEST: ${failures} OF ${n} CHECKS NOT MET`);
  return failures === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  let resolved;
  try {
    resolved = resolveMode(process.argv.slice(2), process.env);
  } catch (error) {
    console.log(`REFUSED: ${error.message}`);
    return 2;
  }
  try {
    switch (resolved.mode) {
      case 'plan':
        return await modePlan(process.env);
      case 'dry-run':
        return await modeDryRun(process.env);
      case 'live':
        return await modeLive(process.env);
      case 'revoke-only':
        return await modeRevokeOnly(process.env, resolved.permissionId);
      case 'sweep-only':
        return await modeSweepOnly(process.env);
      case 'new-phrase':
        return await modeNewPhrase(process.env);
      case 'self-test':
        return await modeSelfTest();
      default:
        return 2;
    }
  } catch (error) {
    if (error instanceof Refusal) {
      out(`REFUSED: ${error.message}`);
      if (results) {
        results.stoppedBecause = mask(error.message);
        persist();
      }
      return 2;
    }
    out(`ERROR: ${mask(error.message)}`);
    if (error?.stack) out(mask(error.stack.split('\n').slice(1, 5).join('\n')));
    return 1;
  }
}

process.exitCode = await main();
