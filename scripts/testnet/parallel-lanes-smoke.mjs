/**
 * Parallel nonce lanes for the dev Kernel v3.3 account on a real bundler
 * (phase 29 item 2, slice p29-E: the evidence for a user-facing queue of
 * parallel smart-account operations, feature row 26).
 *
 * THE DEFAULT IS A DRY RUN THAT SUBMITS NOTHING. Live mode needs
 * PARALLEL_LIVE=1 and then submits, through the bundler, the operations of
 * ONE scenario (PARALLEL_SCENARIO), each a 0-value call from the account to
 * its own owner EOA that moves no value; the only spend is gas, paid by the
 * account itself and capped by PARALLEL_FUND_CAP_WEI (default 0.002 test
 * ETH per run, the sum of every operation's worst-case fee).
 *
 * The account is the dev seed's index-0 Kernel v3.3 account
 * 0xc995E49acA5C888F4FF1E50E8467E9fFc31CC5AC, owned by the dev EOA
 * 0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C (both recorded in
 * scripts/testnet/token-gas-smoke.mjs and scripts/testnet/cold-userop-smoke.mjs),
 * derived from .dev-wallet/mnemonic.txt exactly as kernel-smoke.mjs derives
 * it. The script refuses to run when the derived addresses differ, and on any
 * network where that account has no code at 'latest': it never deploys.
 *
 * The questions, one scenario per run:
 *
 *   q1  Parallel lanes. Operation A on root nonce key 0 and operation B on
 *       root nonce key 1 are built and signed first, then submitted back to
 *       back. Records whether the bundler accepts B while A is still waiting
 *       (its exact answer), whether both are included, in which order, in
 *       the same bundle transaction or not, after how long, and what
 *       EntryPoint.getNonce(sender, 1) reads afterwards.
 *   q2  How many can wait at once: four operations on keys 0, 1, 2 and 3,
 *       back to back. PARALLEL_Q2_FIFTH=1 adds a fifth on key 4 (off by
 *       default) to see the answer at a limit.
 *   q3  Today's defect: operation C on key 0 with nonce N, then a DIFFERENT
 *       operation D with the same key and nonce at the same fees.
 *       PARALLEL_Q3_BUMP=1 adds D+, again the same key and nonce, with both
 *       fee fields raised to PARALLEL_BUMP_PERCENT (default 115, at least
 *       110) percent of C's. Records whether the bundler refuses or
 *       replaces, and confirms from the EntryPoint's UserOperationEvent logs
 *       (on two RPCs) and from the nonce that exactly one of them was
 *       included. Only one of them CAN be included: they share a nonce.
 *   q4  The extra gas of the first use of a nonce key: F1 on a key never
 *       used before (the first key from 5 upward whose sequence is 0, or
 *       PARALLEL_Q4_KEY), and once F1 is included, F2 on the same key with
 *       the same call shape, each in its own bundle; their receipts are
 *       compared. (q1 and q2 also report the comparison between their key-0
 *       operation and their first fresh-key one, with the caveat when both
 *       shared a bundle, and every dry run compares single-operation
 *       simulations.)
 *
 * "Not yet included" is engineered, not assumed: every operation of a
 * scenario is built, estimated, signed and simulated BEFORE the first
 * submission, the submissions then follow each other without waiting for
 * receipts, and right before and right after each submission the bundler is
 * asked for the receipt of every earlier accepted operation. When an earlier
 * operation was already included, or was included while the later one was
 * being submitted, the run says that it answers nothing for that question;
 * such an answer is never reported as "accepted in parallel". In q3 the
 * same-nonce operations are not submitted at all once C is already included
 * (the bundler could then only refuse them for a stale nonce).
 *
 * What each mode does:
 *
 *   DRY RUN (default): checks the chain ids of the node, the second RPC and
 *   the bundler; verifies the Kernel v3.3 deployment; derives the owner and
 *   the account and checks them against the recorded addresses; reads the
 *   account's code, balance, EntryPoint deposit and the nonces of keys 0 to
 *   4; reads the bundler's fee tiers (pimlico_getUserOperationGasPrice) and
 *   a few identification methods; quotes the fees as the app does; builds
 *   every operation of the scenario with the engine's SmartAccountClient
 *   (the bundler's eth_estimateUserOperationGas runs for each, read-only)
 *   and SIGNS each with the dev key in memory, without submitting (the
 *   engine's beforeSend hook stops the send, and the build transport refuses
 *   eth_sendUserOperation besides); simulates each operation alone and the
 *   whole scenario as one bundle through EntryPoint v0.7 handleOps
 *   (eth_simulateV1, falling back to eth_call), read-only; applies the fund
 *   cap and the balance check; prints what a live run would submit. No
 *   signature is printed or written anywhere. Exit code 1 when a live run
 *   would refuse.
 *
 *   LIVE (PARALLEL_LIVE=1): everything above, then the submissions of the
 *   scenario through eth_sendUserOperation, the wait for the nonces to move
 *   (PARALLEL_WAIT_SECONDS, default 300), the EntryPoint's
 *   UserOperationEvent logs for the account read on the node AND on a
 *   second public RPC, every bundle transaction's receipt re-read on the
 *   second RPC and compared, the nonces read again on both, and a run
 *   record (JSON, no secrets, the answers as fields) written to
 *   scripts/testnet/runs/ (git-ignored), also when the run fails part-way.
 *
 * Environment variables (names only; values are never printed):
 *   PARALLEL_LIVE=1          live mode; any other value than 0 or 1 is refused.
 *   PARALLEL_SCENARIO        q1 (default), q2, q3 or q4.
 *   CHAIN_ID                 11155111 (Ethereum Sepolia, the default), 84532
 *                            (Base Sepolia), 421614 (Arbitrum Sepolia) or
 *                            11155420 (OP Sepolia). Every other value is
 *                            refused before any request.
 *   ZERODEV_PROJECT_ID       the bundler is ZeroDev's project endpoint for
 *                            CHAIN_ID, https://rpc.zerodev.app/api/v3/<id>/chain/<CHAIN_ID>
 *                            (the form kernel-smoke.mjs and cold-userop-smoke.mjs use).
 *   PARALLEL_BUNDLER_URL     optional; another bundler endpoint instead. A
 *                            script-specific name on purpose, so that a
 *                            BUNDLER_URL exported by the env file cannot
 *                            silently change which bundler is measured.
 *   PARALLEL_NODE_URL        optional; the node RPC (default: the public
 *                            endpoint of CHAIN_ID listed in CHAINS below).
 *   PARALLEL_SECOND_RPC      optional; the second RPC for the re-reads.
 *   PARALLEL_FUND_CAP_WEI    optional; decimal wei, default 2000000000000000
 *                            (0.002 test ETH). The SUM of the worst-case fees
 *                            (EntryPoint v0.7 required prefund) of every
 *                            operation of the run must not exceed it; a live
 *                            run checks it before each operation is signed,
 *                            a dry run builds everything and then reports
 *                            whether a live run would refuse. (q3 counts C,
 *                            D and D+ although at most one can be included;
 *                            q4 reserves F2's share when F1 is signed.)
 *   PARALLEL_Q2_FIFTH=1      q2 only: add the fifth operation on key 4.
 *   PARALLEL_Q3_BUMP=1       q3 only: add D+ with raised fees.
 *   PARALLEL_BUMP_PERCENT    q3 only: D+'s fees as a percentage of C's
 *                            (integer 110 to 200, default 115).
 *   PARALLEL_Q4_KEY          q4 only: the fresh key to use (1 to 65535);
 *                            refused when its sequence is not 0.
 *   PARALLEL_WAIT_SECONDS    optional; how long a live run waits for the
 *                            nonces to move (30 to 1800, default 300).
 *
 * Run from the main checkout's root after `npm run build` (the script
 * imports the packages' dist folders and reads the dev mnemonic by itself), in ONE
 * subshell that runs only this script (docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md, way 3):
 *   Dry run:  ( set -a; . .dev-wallet/env; set +a; CHAIN_ID=84532 PARALLEL_SCENARIO=q1 node scripts/testnet/parallel-lanes-smoke.mjs )
 *   Live:     ( set -a; . .dev-wallet/env; set +a; CHAIN_ID=84532 PARALLEL_SCENARIO=q1 PARALLEL_LIVE=1 node scripts/testnet/parallel-lanes-smoke.mjs )
 * Offline self-test (no network, no key, the public BIP-39 test phrase and
 * stub transports): node scripts/testnet/parallel-lanes-smoke.mjs --self-test
 *
 * Fees follow the app's quote (app/src/wallet/aa.ts, not imported because it
 * pulls in React Native modules; mirrored and cited as in
 * cold-userop-smoke.mjs): the node's suggestion raised to the bundler's
 * standard tier plus AA_FEE_FLOOR_HEADROOM_PERCENT = 100 (quoteFeesOverFloor),
 * and the client carries the app's Kernel settings: no gas padding,
 * depositTopUpVerificationGas = AA_DEPOSIT_TOPUP_VERIFICATION_GAS (40,000) and
 * the per-chain impossible-estimate retries (aaEstimateRetriesFor). All
 * operations of a scenario share one fee quote, so C and D carry the same
 * fees exactly.
 *
 * Masking: the ZeroDev project id, the bundler URL, the mnemonic and the
 * value of every environment variable whose name looks secret are replaced
 * in every printed line, every error and the run record; uuid-shaped strings
 * and the path of every URL are masked as well. Hashes and addresses are
 * printed.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { ChainRegistry, HdKeyring, evmKeyProvider } from '../../packages/core/dist/index.js';
import * as evm from '../../packages/chains-evm/dist/index.js';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/**
 * The four test networks this script accepts, with their default public
 * RPCs: the first is the app profile's keyless default, the second the one
 * cctp-smoke.mjs and bridge-smoke.mjs use for their re-reads.
 */
const CHAINS = {
  '11155111': {
    name: 'Ethereum Sepolia',
    rpc: 'https://ethereum-sepolia-rpc.publicnode.com',
    second: 'https://eth-sepolia-testnet.api.pocket.network',
  },
  '84532': { name: 'Base Sepolia', rpc: 'https://base-sepolia-rpc.publicnode.com', second: 'https://sepolia.base.org' },
  '421614': {
    name: 'Arbitrum Sepolia',
    rpc: 'https://arbitrum-sepolia-rpc.publicnode.com',
    second: 'https://sepolia-rollup.arbitrum.io/rpc',
  },
  '11155420': {
    name: 'OP Sepolia',
    rpc: 'https://optimism-sepolia-rpc.publicnode.com',
    second: 'https://sepolia.optimism.io',
  },
};
/** Dev index 0 (cold-userop-smoke.mjs EXPECTED_DEV_EOA) and its index-0 Kernel (token-gas-smoke.mjs DEV_ACCOUNT). */
const EXPECTED_OWNER = '0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C';
const EXPECTED_ACCOUNT = '0xc995E49acA5C888F4FF1E50E8467E9fFc31CC5AC';
const DEFAULT_FUND_CAP_WEI = 2_000_000_000_000_000n; // 0.002 test ETH
const DEFAULT_BUMP_PERCENT = 115;
const MIN_BUMP_PERCENT = 110;
/** app/src/wallet/aa.ts AA_FEE_FLOOR_HEADROOM_PERCENT. */
const FEE_HEADROOM_PERCENT = 100n;
/** app/src/wallet/aa.ts AA_DEPOSIT_TOPUP_VERIFICATION_GAS. */
const DEPOSIT_TOPUP_GAS = 40_000n;
/** app/src/wallet/aa.ts aaEstimateRetriesFor: AA_ESTIMATE_RETRIES_BURSTY on Arbitrum Sepolia, else AA_ESTIMATE_RETRIES. */
const estimateRetriesFor = (chainId) =>
  chainId === 421_614n ? { attempts: 8, delayMs: 3_000 } : { attempts: 4, delayMs: 2_000 };
const SCENARIOS = ['q1', 'q2', 'q3', 'q4'];
const PUBLIC_TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
/** Simulation gas for handleOps (kernel-smoke.mjs uses 10,000,000 for one operation). */
const SIMULATION_GAS = '0x1312d00'; // 20,000,000

const UOE_TOPIC = evm.toHex(keccak_256(utf8ToBytes('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)')));
const FAILED_OP = evm.toHex(keccak_256(utf8ToBytes('FailedOp(uint256,string)')).slice(0, 4));
const FAILED_OP_WITH_REVERT = evm.toHex(keccak_256(utf8ToBytes('FailedOpWithRevert(uint256,string,bytes)')).slice(0, 4));
const HANDLE_OPS_SIG = 'handleOps((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes)[],address)';
const SEQUENCE_MASK = (1n << 64n) - 1n;

/** A refusal: a plain sentence, printed as it is, and nothing further is done. */
class Refusal extends Error {
  constructor(message) {
    super(message);
    this.name = 'Refusal';
  }
}

/**
 * Reads and checks every variable the header names. Pure: no request, no
 * file. Throws a Refusal for anything outside the accepted values.
 */
export function parseConfig(env) {
  const chainText = env.CHAIN_ID ?? '11155111';
  if (!Object.hasOwn(CHAINS, chainText)) {
    throw new Refusal(
      `CHAIN_ID ${JSON.stringify(chainText)} is refused: this script runs only on ${Object.entries(CHAINS)
        .map(([id, c]) => `${c.name} (${id})`)
        .join(', ')}. Nothing was read, signed or sent.`,
    );
  }
  const scenario = (env.PARALLEL_SCENARIO ?? 'q1').toLowerCase();
  if (!SCENARIOS.includes(scenario)) {
    throw new Refusal(`PARALLEL_SCENARIO must be one of ${SCENARIOS.join(', ')} (got ${JSON.stringify(env.PARALLEL_SCENARIO)}). Nothing was read, signed or sent.`);
  }
  const liveText = env.PARALLEL_LIVE;
  if (liveText !== undefined && liveText !== '0' && liveText !== '1') {
    throw new Refusal(`PARALLEL_LIVE must be 1 (live) or 0 / unset (dry run), not ${JSON.stringify(liveText)}. Nothing was read, signed or sent.`);
  }
  const capText = env.PARALLEL_FUND_CAP_WEI ?? DEFAULT_FUND_CAP_WEI.toString();
  if (!/^[0-9]+$/.test(capText) || BigInt(capText) === 0n) {
    throw new Refusal(`PARALLEL_FUND_CAP_WEI must be a positive whole number of wei (got ${JSON.stringify(capText)}). Nothing was read, signed or sent.`);
  }
  const bumpText = env.PARALLEL_BUMP_PERCENT ?? String(DEFAULT_BUMP_PERCENT);
  if (!/^[0-9]+$/.test(bumpText) || Number(bumpText) < MIN_BUMP_PERCENT || Number(bumpText) > 200) {
    throw new Refusal(`PARALLEL_BUMP_PERCENT must be a whole number from ${MIN_BUMP_PERCENT} to 200 (got ${JSON.stringify(bumpText)}). Nothing was read, signed or sent.`);
  }
  const waitText = env.PARALLEL_WAIT_SECONDS ?? '300';
  if (!/^[0-9]+$/.test(waitText) || Number(waitText) < 30 || Number(waitText) > 1800) {
    throw new Refusal(`PARALLEL_WAIT_SECONDS must be a whole number from 30 to 1800 (got ${JSON.stringify(waitText)}). Nothing was read, signed or sent.`);
  }
  let q4Key = null;
  if (env.PARALLEL_Q4_KEY !== undefined) {
    if (!/^[0-9]+$/.test(env.PARALLEL_Q4_KEY) || Number(env.PARALLEL_Q4_KEY) < 1 || Number(env.PARALLEL_Q4_KEY) > 0xffff) {
      throw new Refusal(`PARALLEL_Q4_KEY must be a whole number from 1 to 65535 (got ${JSON.stringify(env.PARALLEL_Q4_KEY)}). Nothing was read, signed or sent.`);
    }
    q4Key = BigInt(env.PARALLEL_Q4_KEY);
  }
  // A switch for another scenario is refused rather than ignored, so a run
  // never answers a different question than the one asked for.
  const misplaced = [
    ['PARALLEL_Q2_FIFTH', 'q2'],
    ['PARALLEL_Q3_BUMP', 'q3'],
    ['PARALLEL_BUMP_PERCENT', 'q3'],
    ['PARALLEL_Q4_KEY', 'q4'],
  ].find(([name, only]) => env[name] !== undefined && scenario !== only);
  if (misplaced) {
    throw new Refusal(`${misplaced[0]} applies to scenario ${misplaced[1]} only, but PARALLEL_SCENARIO is ${scenario}. Nothing was read, signed or sent.`);
  }
  for (const name of ['PARALLEL_Q2_FIFTH', 'PARALLEL_Q3_BUMP']) {
    if (env[name] !== undefined && env[name] !== '0' && env[name] !== '1') {
      throw new Refusal(`${name} must be 1 or 0 (got ${JSON.stringify(env[name])}). Nothing was read, signed or sent.`);
    }
  }
  const chain = CHAINS[chainText];
  const bundlerUrl =
    env.PARALLEL_BUNDLER_URL ??
    (env.ZERODEV_PROJECT_ID ? `https://rpc.zerodev.app/api/v3/${env.ZERODEV_PROJECT_ID}/chain/${chainText}` : null);
  return {
    chainId: BigInt(chainText),
    chainName: chain.name,
    scenario,
    live: liveText === '1',
    fundCapWei: BigInt(capText),
    bumpPercent: BigInt(bumpText),
    q2Fifth: env.PARALLEL_Q2_FIFTH === '1',
    q3Bump: env.PARALLEL_Q3_BUMP === '1',
    q4Key,
    waitMs: Number(waitText) * 1000,
    nodeUrl: env.PARALLEL_NODE_URL ?? chain.rpc,
    secondUrl: env.PARALLEL_SECOND_RPC ?? chain.second,
    bundlerUrl,
  };
}

// ---------------------------------------------------------------------------
// Masking
// ---------------------------------------------------------------------------

/** Environment variable names whose values are treated as secrets. */
const SECRET_NAME = /(KEY|SECRET|TOKEN|PROJECT|MNEMONIC|PRIVATE|PASSWORD|ALCHEMY|INFURA|ZERODEV|PIMLICO|_URL$|^URL$|_RPC$)/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const URL_WITH_PATH = /\b(https?:\/\/[^/\s"'<>]+)(\/[^\s"'<>]*)/gi;

/**
 * Returns mask(text): every secret value replaced, then uuid-shaped strings,
 * then the path (and query) of every URL. mask.add(value) adds a secret
 * later (the mnemonic once it is read). The public default RPCs above are
 * not secrets and stay readable.
 */
export function makeMasker(env, extra = []) {
  const publicValues = new Set(Object.values(CHAINS).flatMap((c) => [c.rpc, c.second]));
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
    return out.replace(UUID, '<masked-id>').replace(URL_WITH_PATH, '$1/<path masked>');
  };
  mask.add = (value) => {
    if (typeof value === 'string' && value.length >= 6) secrets.add(value);
  };
  return mask;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Waiting; the self-test replaces it with an immediate one (nothing outside --self-test can). */
let sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sleep = (ms) => sleepImpl(ms);
const word = (data, i) => BigInt('0x' + data.slice(2 + 64 * i, 2 + 64 * (i + 1)));
const jsonText = (value) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
const oneLine = (value) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '(unparseable URL)';
  }
};
const describeNonce = (nonce) => `key ${nonce >> 64n}, sequence ${nonce & SEQUENCE_MASK}`;
const errorText = (error) => (error instanceof Error ? error.message : String(error));

/** The call every operation makes: 0 wei to the owner EOA with a 4-byte tag, all bytes non-zero so every tag costs the same calldata gas. */
export function tagCall(ownerAddress, scenarioByte, opByte) {
  if (scenarioByte < 1 || scenarioByte > 255 || opByte < 1 || opByte > 255) throw new Error('tag bytes must be 1 to 255');
  return { to: ownerAddress, value: 0n, data: new Uint8Array([0x50, 0x29, scenarioByte, opByte]) };
}

/** fee × percent / 100, rounded up, for both fee fields. */
export function bumpFees(fees, percent) {
  const up = (v) => (v * percent + 99n) / 100n;
  return { maxFeePerGas: up(fees.maxFeePerGas), maxPriorityFeePerGas: up(fees.maxPriorityFeePerGas) };
}

/** app/src/wallet/aa.ts quoteFeesOverFloor with AA_FEE_FLOOR_HEADROOM_PERCENT = 100 (as cold-userop-smoke.mjs mirrors it). */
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

/** EntryPoint.getNonce(sender, key), read directly, with the engine's own key check (smart-account.ts getNonce). */
async function readNonce(transport, sender, key) {
  const data = evm.toHex(
    evm.encodeFunctionCall('getNonce(address,uint192)', [
      { kind: 'address', value: sender },
      { kind: 'uint256', value: key },
    ]),
  );
  const nonce = BigInt(await transport('eth_call', [{ to: evm.ENTRYPOINT_V07, data }, 'latest']));
  if (nonce >> 64n !== key) throw new Error(`EntryPoint.getNonce(sender, ${key}) returned a nonce for key ${nonce >> 64n}`);
  return nonce;
}

/**
 * A fetch that keeps the raw body of the last answer per JSON-RPC method, so
 * a bundler refusal is recorded word for word even when the engine's
 * transport only keeps its JSON-RPC message (or only the HTTP status).
 */
function recordingFetch(store, innerFetch) {
  return async (url, init) => {
    const response = await innerFetch(url, init);
    let method = null;
    try {
      method = JSON.parse(init?.body ?? '{}').method ?? null;
    } catch {
      method = null;
    }
    try {
      store[method] = { httpStatus: response.status, body: await response.clone().text() };
    } catch {
      store[method] = { httpStatus: response.status, body: null };
    }
    return response;
  };
}

// ---------------------------------------------------------------------------
// Building and signing without submitting (engine API only)
// ---------------------------------------------------------------------------

/** Thrown from the engine's beforeSend hook: the operation is signed and must not be sent. */
class SignedNotSent extends Error {}

/**
 * The Kernel v3.3 root spec on nonce key `key`. Key 0 is the spec exactly
 * as the app uses it (no getNonceKey: SmartAccountClient reads key 0). Any
 * other key adds only SmartAccountSpec.getNonceKey, which is all the client
 * consults for the nonce (smart-account.ts getNonce); a key whose mode and
 * type bytes are 0x00 and whose identifier bytes are 0 is a root lane with
 * parallel key `key` (kernel-account.ts lines 92-103; the layout of
 * kernel-permissions.ts sessionNonceKey).
 */
export function laneSpec(baseSpec, key) {
  if (key < 0n || key > 0xffffn) throw new Error('a root lane here is a parallel key from 0 to 65535');
  if (key === 0n) return baseSpec;
  return { ...baseSpec, getNonceKey: () => key };
}

/**
 * Builds, estimates, checks and signs ONE operation through the engine's
 * SmartAccountClient.sendCalls, and stops it before eth_sendUserOperation:
 * the beforeSend hook (smart-account.ts BeforeSendHook, "Throwing from it
 * stops the send before the bundler is asked") captures the signed
 * operation and throws. The build transport also refuses
 * eth_sendUserOperation, so a change in the engine could not turn a build
 * into a submission. `beforeSign` runs on the final operation before the
 * owner signs (the fund cap).
 */
export async function buildSignedOperation({ chainId, node, bundler, baseSpec, owner, key, calls, fees, estimateRetries, beforeSign }) {
  const buildBundler = async (method, params) => {
    if (method === 'eth_sendUserOperation') throw new Error('The build transport never submits an operation.');
    return bundler(method, params);
  };
  const client = new evm.SmartAccountClient({
    chainId,
    entryPoint: evm.ENTRYPOINT_V07,
    bundler: buildBundler,
    node,
    spec: laneSpec(baseSpec, key),
    depositTopUpVerificationGas: DEPOSIT_TOPUP_GAS,
    estimateRetries,
  });
  let captured = null;
  try {
    await client.sendCalls(owner, calls, fees, {
      beforeSign,
      beforeSend: (op, userOpHash) => {
        captured = { op, userOpHash };
        throw new SignedNotSent('signed, not sent');
      },
    });
  } catch (error) {
    if (!(error instanceof SignedNotSent)) throw error;
  }
  if (!captured) throw new Error('The engine returned without a signed operation; nothing was submitted.');
  const { op, userOpHash } = captured;
  if (op.nonce >> 64n !== key) throw new Error(`The operation's nonce ${op.nonce} is not on key ${key}.`);
  if (op.paymaster || op.eip7702Auth || op.factory) throw new Error('Unexpected paymaster, EIP-7702 tuple or factory on the operation.');
  const recomputed = evm.toHex(evm.getUserOpHash(op, evm.ENTRYPOINT_V07, chainId)).toLowerCase();
  if (recomputed !== userOpHash.toLowerCase()) throw new Error('The userOpHash the engine signed differs from the recomputed one.');
  return { op, userOpHash: recomputed, worstCase: evm.requiredPrefund(op) };
}

/**
 * The fund cap, checked in beforeSign: refuses (before the signature) an
 * operation whose worst-case fee would take the run's total past the cap.
 * `reserveFactor` reserves more than one operation's worth (q4 reserves F2
 * when F1 is signed).
 */
export function capGuard(cap, ledger, reserveFactor = 1n) {
  return (op) => {
    if (op.paymaster) throw new Refusal('An operation of this script must pay its own gas (no paymaster). Nothing was signed or submitted.');
    const worstCase = evm.requiredPrefund(op);
    const next = ledger.total + worstCase * reserveFactor;
    if (next > cap) {
      throw new Refusal(
        `The worst-case fees of this run would reach ${next} wei (this operation ${worstCase} wei` +
          `${reserveFactor > 1n ? ` reserved ${reserveFactor} times` : ''}, earlier ones ${ledger.total} wei), above the fund cap of ${cap} wei ` +
          '(PARALLEL_FUND_CAP_WEI). This operation was not signed and nothing was submitted.',
      );
    }
    ledger.total += worstCase;
  };
}

/** The balance check: the account's balance plus its EntryPoint deposit must cover every worst case of the run. */
export function balanceProblem(totalWorstCase, balance, deposit) {
  if (balance + deposit >= totalWorstCase) return null;
  return (
    `The account holds ${balance} wei plus an EntryPoint deposit of ${deposit} wei, less than the ${totalWorstCase} wei ` +
    `the run's operations may need at worst; fund it with at least ${totalWorstCase - balance - deposit} wei more. Nothing was submitted.`
  );
}

// ---------------------------------------------------------------------------
// Simulation (read-only)
// ---------------------------------------------------------------------------

function encodeHandleOps(ops, beneficiary) {
  return evm.encodeFunctionCall(HANDLE_OPS_SIG, [
    {
      kind: 'array',
      items: ops.map((op) => ({
        kind: 'tuple',
        items: [
          { kind: 'address', value: op.sender },
          { kind: 'uint256', value: op.nonce },
          { kind: 'bytes', value: evm.packInitCode(op) },
          { kind: 'bytes', value: op.callData },
          { kind: 'fixedBytes', value: evm.packUint128Pair(op.verificationGasLimit, op.callGasLimit) },
          { kind: 'uint256', value: op.preVerificationGas },
          { kind: 'fixedBytes', value: evm.packUint128Pair(op.maxPriorityFeePerGas, op.maxFeePerGas) },
          { kind: 'bytes', value: evm.packPaymasterAndData(op) },
          { kind: 'bytes', value: op.signature },
        ],
      })),
    },
    { kind: 'address', value: beneficiary },
  ]);
}

/** EntryPoint v0.7 FailedOp(uint256 opIndex, string reason) / FailedOpWithRevert(uint256, string, bytes). */
function decodeFailedOp(data) {
  if (typeof data !== 'string' || data.length < 10) return null;
  const sel = data.slice(0, 10).toLowerCase();
  if (sel !== FAILED_OP && sel !== FAILED_OP_WITH_REVERT) return { raw: data.slice(0, 10) };
  try {
    const body = '0x' + data.slice(10);
    const opIndex = word(body, 0);
    const offset = Number(word(body, 1));
    const length = Number(BigInt('0x' + body.slice(2 + offset * 2, 2 + offset * 2 + 64)));
    const reason = Buffer.from(body.slice(2 + offset * 2 + 64, 2 + offset * 2 + 64 + length * 2), 'hex').toString('utf8');
    return { error: sel === FAILED_OP ? 'FailedOp' : 'FailedOpWithRevert', opIndex: Number(opIndex), reason };
  } catch {
    return { raw: data.slice(0, 10) };
  }
}

function parseUserOperationEvent(log) {
  return {
    userOpHash: log.topics[1].toLowerCase(),
    sender: '0x' + log.topics[2].slice(26),
    nonce: word(log.data, 0),
    success: word(log.data, 1) === 1n,
    actualGasCost: word(log.data, 2),
    actualGasUsed: word(log.data, 3),
    ...(log.transactionHash ? { transactionHash: log.transactionHash } : {}),
    ...(log.blockNumber ? { blockNumber: BigInt(log.blockNumber) } : {}),
    ...(log.logIndex ? { logIndex: BigInt(log.logIndex) } : {}),
  };
}

/**
 * handleOps(ops) as one read-only bundle: eth_simulateV1 when the node
 * offers it (per-operation UserOperationEvent logs and FailedOp reasons),
 * else eth_call (validation of the whole bundle only).
 */
async function simulateBundle(node, ops, beneficiary) {
  const call = { from: beneficiary, to: evm.ENTRYPOINT_V07, data: evm.toHex(encodeHandleOps(ops, beneficiary)), gas: SIMULATION_GAS };
  let sim = null;
  let simError = null;
  try {
    sim = await node('eth_simulateV1', [{ blockStateCalls: [{ calls: [call] }] }, 'latest']);
  } catch (error) {
    simError = errorText(error);
  }
  if (sim) {
    const result = sim[0].calls[0];
    if (result.status !== '0x1') {
      return { method: 'eth_simulateV1', validated: false, failure: decodeFailedOp(result.error?.data ?? result.returnData), message: result.error?.message ?? 'reverted' };
    }
    const events = (result.logs ?? []).filter((l) => l.topics?.[0]?.toLowerCase() === UOE_TOPIC).map(parseUserOperationEvent);
    return { method: 'eth_simulateV1', validated: true, gasUsed: BigInt(result.gasUsed), events };
  }
  try {
    await node('eth_call', [call, 'latest']);
    return { method: 'eth_call', validated: true, events: null, note: `eth_simulateV1 not usable here (${simError})` };
  } catch (error) {
    return { method: 'eth_call', validated: false, message: errorText(error), note: `eth_simulateV1 not usable here (${simError})` };
  }
}

// ---------------------------------------------------------------------------
// The "not yet included" bookkeeping
// ---------------------------------------------------------------------------

/**
 * What the receipt checks right before and right after a submission say
 * about one earlier operation: 'pending-throughout' (no receipt either
 * time: it was waiting while the later one was submitted), 'included-during'
 * (no receipt before, a receipt after: inconclusive), 'already-included'
 * (a receipt before: the later submission answers nothing about waiting
 * operations), or 'unknown' (a check failed).
 */
export function classifyWindow(before, after) {
  if (before === 'included') return 'already-included';
  if (before === 'none' && after === 'none') return 'pending-throughout';
  if (before === 'none' && after === 'included') return 'included-during';
  return 'unknown';
}

/** The verdict for one submission from the windows of every earlier accepted operation. */
export function submissionVerdict(windows) {
  if (windows.length === 0) return 'first-submission';
  if (windows.every((w) => w.window === 'pending-throughout')) return 'submitted-while-every-earlier-accepted-operation-was-pending';
  if (windows.some((w) => w.window === 'already-included')) return 'answers-nothing:an-earlier-operation-was-already-included';
  if (windows.some((w) => w.window === 'included-during')) return 'inconclusive:an-earlier-operation-was-included-during-this-submission';
  return 'inconclusive:a-receipt-check-failed';
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

/** The operations a scenario builds before anything is submitted (q4's F2 is built after F1 is included). */
export function scenarioPlan(cfg, q4Key = null) {
  switch (cfg.scenario) {
    case 'q1':
      return [
        { label: 'A', key: 0n, tag: [1, 1] },
        { label: 'B', key: 1n, tag: [1, 2] },
      ];
    case 'q2':
      return [0, 1, 2, 3, ...(cfg.q2Fifth ? [4] : [])].map((k) => ({ label: `L${k}`, key: BigInt(k), tag: [2, k + 1] }));
    case 'q3':
      return [
        { label: 'C', key: 0n, tag: [3, 1] },
        { label: 'D', key: 0n, tag: [3, 2], sameNonceAs: 'C' },
        ...(cfg.q3Bump ? [{ label: 'D+', key: 0n, tag: [3, 3], sameNonceAs: 'C', bump: true }] : []),
      ];
    case 'q4':
      // F1 reserves F2's worst case as well; in a dry run R (key 0, already
      // used) is built only for the simulated comparison and never submitted.
      return [
        { label: 'F1', key: q4Key, tag: [4, 1], reserve: 2n },
        ...(cfg.live ? [] : [{ label: 'R', key: 0n, tag: [4, 3], dryOnly: true }]),
      ];
    default:
      throw new Error(`unknown scenario ${cfg.scenario}`);
  }
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * One run. `deps` exists for the offline self-test only (stub endpoints, the
 * public test phrase, a temporary record folder); the command line never
 * passes it, so a real run always uses the real fetch, the dev mnemonic,
 * the recorded addresses and scripts/testnet/runs/.
 */
async function run(cfg, mask, deps = {}) {
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const expectedOwner = deps.expectedOwner ?? EXPECTED_OWNER;
  const expectedAccount = deps.expectedAccount ?? EXPECTED_ACCOUNT;
  const runsDir = deps.runsDir ?? new URL('./runs/', import.meta.url);
  const log = deps.log ?? ((...parts) => console.log(mask(parts.join(' '))));
  const startedAt = new Date().toISOString();
  const record = {
    script: 'scripts/testnet/parallel-lanes-smoke.mjs',
    startedAt,
    mode: cfg.live ? 'live' : 'dry',
    chain: { id: cfg.chainId, name: cfg.chainName },
    scenario: cfg.scenario,
    switches: { q2Fifth: cfg.q2Fifth, q3Bump: cfg.q3Bump, bumpPercent: cfg.bumpPercent, q4Key: cfg.q4Key },
    fundCapWei: cfg.fundCapWei,
    endpoints: { node: hostOf(cfg.nodeUrl), second: hostOf(cfg.secondUrl), bundler: cfg.bundlerUrl ? hostOf(cfg.bundlerUrl) : null },
  };
  const writeRecord = () => {
    if (!cfg.live) return;
    mkdirSync(runsDir, { recursive: true });
    const name = `parallel-lanes-${cfg.scenario}-${cfg.chainId}-${startedAt.replace(/[:.]/g, '-')}.json`;
    writeFileSync(new URL(name, runsDir), mask(jsonText(record)) + '\n');
    record.writtenTo = name;
    log(`Run record written to scripts/testnet/runs/${name}`);
  };

  log(
    cfg.live
      ? `LIVE RUN: scenario ${cfg.scenario} on ${cfg.chainName}. Operations WILL be submitted to the bundler; the account pays their gas (cap ${cfg.fundCapWei} wei).`
      : `DRY RUN: scenario ${cfg.scenario} on ${cfg.chainName}. Nothing will be submitted (set PARALLEL_LIVE=1 for a live run).`,
  );
  if (!cfg.bundlerUrl) {
    throw new Refusal('No bundler: set ZERODEV_PROJECT_ID (source .dev-wallet/env in the one subshell) or PARALLEL_BUNDLER_URL. Nothing was read, signed or sent.');
  }
  log(`Node ${hostOf(cfg.nodeUrl)}, second RPC ${hostOf(cfg.secondUrl)}, bundler ${hostOf(cfg.bundlerUrl)}`);

  const node = evm.httpTransport(cfg.nodeUrl, fetchFn);
  const second = evm.httpTransport(cfg.secondUrl, fetchFn);
  const raw = {};
  const bundler = evm.httpTransport(cfg.bundlerUrl, recordingFetch(raw, fetchFn));
  const nodeClient = new evm.NodeClient(node);
  const bundlerClient = new evm.BundlerClient(bundler, evm.ENTRYPOINT_V07);

  // --- Chain identity: node, second RPC and bundler must all be CHAIN_ID.
  for (const [label, transport] of [['node', node], ['second RPC', second], ['bundler', bundler]]) {
    const id = BigInt(await transport('eth_chainId', []));
    if (id !== cfg.chainId) throw new Refusal(`The ${label} serves chain ${id}, not ${cfg.chainId}. Nothing was signed or sent.`);
  }
  const entryPoints = await bundlerClient.supportedEntryPoints();
  if (!entryPoints.map((a) => a.toLowerCase()).includes(evm.ENTRYPOINT_V07.toLowerCase())) {
    throw new Refusal('The bundler does not list EntryPoint v0.7. Nothing was signed or sent.');
  }
  // Identification, read-only: which bundler software answers is not
  // documented by ZeroDev, so whatever these say is recorded as it is.
  record.bundlerProbes = {};
  for (const method of ['web3_clientVersion', 'rundler_maxPriorityFeePerGas', 'pimlico_getUserOperationGasPrice']) {
    try {
      record.bundlerProbes[method] = { answer: await bundler(method, []) };
    } catch (error) {
      record.bundlerProbes[method] = { error: mask(errorText(error)) };
    }
    log(`Bundler ${method}: ${mask(oneLine(record.bundlerProbes[method]))}`);
  }

  const deployment = await evm.verifyKernelDeployment(node);
  log(`Kernel v3.3 deployment verified on-chain: ${oneLine(deployment)}`);

  // --- The owner and the account (the mnemonic is read here, as kernel-smoke.mjs reads it).
  let mnemonic = deps.mnemonic;
  if (mnemonic === undefined) {
    const mnemonicUrl = new URL('../../.dev-wallet/mnemonic.txt', import.meta.url);
    if (!existsSync(mnemonicUrl)) {
      throw new Refusal('No .dev-wallet/mnemonic.txt next to this checkout: run the script from the main checkout. Nothing was signed or sent.');
    }
    mnemonic = readFileSync(mnemonicUrl, 'utf8').trim();
  }
  mask.add(mnemonic);
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  const owner = HdKeyring.fromMnemonic(mnemonic, registry).getAccount('eip155:1');
  if (owner.address !== expectedOwner) {
    throw new Refusal(`The derived owner is ${owner.address}, not the recorded dev EOA ${expectedOwner}. Nothing was signed or sent.`);
  }
  const baseSpec = evm.createKernelAccountSpec({ node });
  const sender = await baseSpec.getAddress(owner);
  if (sender !== expectedAccount) {
    throw new Refusal(`The derived Kernel account is ${sender}, not the recorded ${expectedAccount}. Nothing was signed or sent.`);
  }
  const code = await node('eth_getCode', [sender, 'latest']);
  if (!code || code === '0x' || code === '0x0') {
    throw new Refusal(
      `The dev Kernel account ${sender} has no code on ${cfg.chainName} at 'latest'. This script never deploys an account, ` +
        'so it does not run here. Nothing was signed or sent.',
    );
  }
  const readClient = new evm.SmartAccountClient({ chainId: cfg.chainId, entryPoint: evm.ENTRYPOINT_V07, bundler: async () => { throw new Error('read-only client'); }, node, spec: baseSpec });
  const balance = await nodeClient.getBalance(sender);
  const deposit = await readClient.getEntryPointDeposit(sender);
  const noncesBefore = {};
  for (const key of [0n, 1n, 2n, 3n, 4n]) noncesBefore[key] = await readNonce(node, sender, key);
  record.account = { owner: owner.address, sender, codeBytes: (code.length - 2) / 2, balance, deposit, noncesBefore };
  log(`Owner ${owner.address}; Kernel account ${sender} (${(code.length - 2) / 2} bytes of code)`);
  log(`Balance ${balance} wei, EntryPoint deposit ${deposit} wei`);
  for (const [key, nonce] of Object.entries(noncesBefore)) log(`  EntryPoint.getNonce(sender, ${key}) = ${nonce} (${describeNonce(nonce)})`);

  // q4: the fresh key.
  let q4Key = null;
  if (cfg.scenario === 'q4') {
    if (cfg.q4Key !== null) {
      const n = await readNonce(node, sender, cfg.q4Key);
      if ((n & SEQUENCE_MASK) !== 0n) throw new Refusal(`PARALLEL_Q4_KEY ${cfg.q4Key} has already been used (sequence ${n & SEQUENCE_MASK}); choose a fresh key. Nothing was signed or sent.`);
      q4Key = cfg.q4Key;
    } else {
      for (let k = 5n; k <= 64n && q4Key === null; k++) if (((await readNonce(node, sender, k)) & SEQUENCE_MASK) === 0n) q4Key = k;
      if (q4Key === null) throw new Refusal('No fresh nonce key between 5 and 64; set PARALLEL_Q4_KEY. Nothing was signed or sent.');
    }
    log(`q4 uses nonce key ${q4Key} (sequence 0: never used by this account).`);
  }

  // --- Fees: the app's quote over the bundler's standard tier.
  const tiersAnswer = record.bundlerProbes.pimlico_getUserOperationGasPrice?.answer;
  const tier = (t) => ({ maxFeePerGas: BigInt(t.maxFeePerGas), maxPriorityFeePerGas: BigInt(t.maxPriorityFeePerGas) });
  let tiers;
  try {
    tiers = { slow: tier(tiersAnswer.slow), standard: tier(tiersAnswer.standard), fast: tier(tiersAnswer.fast) };
  } catch {
    throw new Refusal('The bundler did not answer pimlico_getUserOperationGasPrice with slow / standard / fast tiers, so the app\'s fee quote cannot be made. Nothing was signed or sent.');
  }
  const suggested = await nodeClient.suggestFees();
  const fees = quoteFeesOverFloor(suggested, tiers.standard);
  record.fees = { suggested, tiers, quoted: fees };
  log(
    `Fees (maxFee / priority, wei): node ${suggested.maxFeePerGas} / ${suggested.maxPriorityFeePerGas}; bundler slow ${tiers.slow.maxFeePerGas} / ` +
      `${tiers.slow.maxPriorityFeePerGas}, standard ${tiers.standard.maxFeePerGas} / ${tiers.standard.maxPriorityFeePerGas}; quoted ${fees.maxFeePerGas} / ${fees.maxPriorityFeePerGas}`,
  );

  // --- Build and sign every operation of the scenario before any submission.
  // A live run refuses at the cap before the signature; a dry run builds
  // everything (an unlimited cap) and reports the cap verdict afterwards.
  const estimateRetries = estimateRetriesFor(cfg.chainId);
  const buildCap = cfg.live ? cfg.fundCapWei : 1n << 255n;
  const ledger = { total: 0n };
  const plan = scenarioPlan(cfg, q4Key);
  const built = [];
  for (const step of plan) {
    const opFees = step.bump ? bumpFees(fees, cfg.bumpPercent) : fees;
    const result = await buildSignedOperation({
      chainId: cfg.chainId,
      node,
      bundler,
      baseSpec,
      owner,
      key: step.key,
      calls: [tagCall(owner.address, step.tag[0], step.tag[1])],
      fees: opFees,
      estimateRetries,
      // The dry-run reference R is never submitted, so it is not charged to the run.
      beforeSign: capGuard(buildCap, step.dryOnly ? { total: 0n } : ledger, step.reserve ?? 1n),
    });
    built.push({ ...step, ...result });
  }
  // The same-nonce operations must really share C's nonce.
  for (const b of built.filter((x) => x.sameNonceAs)) {
    const base = built.find((x) => x.label === b.sameNonceAs);
    if (b.op.nonce !== base.op.nonce) {
      throw new Refusal(`${b.label} was built for nonce ${b.op.nonce}, ${base.label} for ${base.op.nonce}: the key-0 nonce moved while building. Nothing was submitted.`);
    }
    if (evm.toHex(b.op.callData) === evm.toHex(base.op.callData)) throw new Error(`${b.label} and ${base.label} have the same call data.`);
  }
  const submittable = built.filter((b) => !b.dryOnly);
  const totalWorstCase = cfg.scenario === 'q4' ? 2n * built.find((b) => b.label === 'F1').worstCase : submittable.reduce((s, b) => s + b.worstCase, 0n);
  record.operations = built.map((b) => ({
    label: b.label,
    key: b.key,
    nonce: b.op.nonce,
    sequence: b.op.nonce & SEQUENCE_MASK,
    freshKey: (b.op.nonce & SEQUENCE_MASK) === 0n,
    userOpHash: b.userOpHash,
    callDataTag: evm.toHex(new Uint8Array([0x50, 0x29, ...b.tag])),
    maxFeePerGas: b.op.maxFeePerGas,
    maxPriorityFeePerGas: b.op.maxPriorityFeePerGas,
    verificationGasLimit: b.op.verificationGasLimit,
    callGasLimit: b.op.callGasLimit,
    preVerificationGas: b.op.preVerificationGas,
    worstCase: b.worstCase,
    dryOnly: Boolean(b.dryOnly),
  }));
  log(`\nOperations built and signed in memory (${built.length}); nothing submitted yet:`);
  for (const b of built) {
    log(
      `  ${b.label}${b.dryOnly ? ' (dry-run reference, never submitted)' : ''}: nonce ${b.op.nonce} (${describeNonce(b.op.nonce)}), userOpHash ${b.userOpHash}; ` +
        `vGL ${b.op.verificationGasLimit} cGL ${b.op.callGasLimit} pVG ${b.op.preVerificationGas}; fees ${b.op.maxFeePerGas} / ${b.op.maxPriorityFeePerGas}; worst case ${b.worstCase} wei`,
    );
  }
  record.totalWorstCase = totalWorstCase;
  log(
    `Worst-case total for the run: ${totalWorstCase} wei${cfg.scenario === 'q4' ? ' (F1 twice: F2 is built only after F1 is included)' : ''}; ` +
      `the fund cap is ${cfg.fundCapWei} wei`,
  );

  // --- Read-only simulations: each operation alone, then the scenario as one bundle.
  record.simulations = { alone: {}, bundle: null };
  let simulationProblem = null;
  for (const b of built) {
    const sim = await simulateBundle(node, [b.op], owner.address);
    const event = sim.events?.find((e) => e.userOpHash === b.userOpHash) ?? null;
    record.simulations.alone[b.label] = { method: sim.method, validated: sim.validated, event, failure: sim.failure ?? null, message: sim.message ? mask(sim.message) : null };
    log(
      `Simulated ${b.label} alone (${sim.method}): ${sim.validated ? 'validated' : 'REFUSED'}` +
        `${event ? `; execution success ${event.success}, actualGasUsed ${event.actualGasUsed}, actualGasUsed - pVG ${event.actualGasUsed - b.op.preVerificationGas}` : ''}` +
        `${sim.validated ? '' : `; ${mask(oneLine(sim.failure ?? sim.message))}`}`,
    );
    if (!sim.validated || event?.success === false) simulationProblem = `the simulation of ${b.label} alone failed`;
  }
  if (submittable.length > 1) {
    const sim = await simulateBundle(node, submittable.map((b) => b.op), owner.address);
    record.simulations.bundle = { labels: submittable.map((b) => b.label), method: sim.method, validated: sim.validated, events: sim.events, failure: sim.failure ?? null, message: sim.message ? mask(sim.message) : null };
    const expectFailure = cfg.scenario === 'q3';
    log(
      `Simulated ${submittable.map((b) => b.label).join(' + ')} as ONE bundle (${sim.method}): ${sim.validated ? 'validated' : 'refused'}` +
        `${sim.events ? `; ${sim.events.length} UserOperationEvent(s): ${sim.events.map((e) => `nonce ${describeNonce(e.nonce)} success ${e.success}`).join('; ')}` : ''}` +
        `${sim.validated ? '' : `; ${mask(oneLine(sim.failure ?? sim.message))}`}` +
        (expectFailure ? ' (expected: the second same-nonce operation fails, AA25 in EntryPoint v0.7)' : ''),
    );
    if (expectFailure && sim.validated) simulationProblem = 'two operations with the same nonce validated in one bundle';
    if (!expectFailure && (!sim.validated || sim.events?.some((e) => !e.success))) simulationProblem = 'the scenario as one bundle did not validate and execute';
  }
  // Q4 from the simulations: fresh key against used key, each alone.
  const freshSim = built.find((b) => (b.op.nonce & SEQUENCE_MASK) === 0n && record.simulations.alone[b.label]?.event);
  const usedSim = built.find((b) => (b.op.nonce & SEQUENCE_MASK) > 0n && record.simulations.alone[b.label]?.event);
  if (freshSim && usedSim) {
    record.simulations.q4 = q4Comparison(
      { label: freshSim.label, op: freshSim.op, event: record.simulations.alone[freshSim.label].event },
      { label: usedSim.label, op: usedSim.op, event: record.simulations.alone[usedSim.label].event },
      'simulated, each operation alone',
    );
    log(`Q4 (simulated): ${record.simulations.q4.sentence}`);
  }

  // --- The fund cap and the balance.
  const overCap =
    totalWorstCase > cfg.fundCapWei
      ? `the worst-case total ${totalWorstCase} wei is above the fund cap of ${cfg.fundCapWei} wei (PARALLEL_FUND_CAP_WEI)`
      : null;
  const shortfall = balanceProblem(totalWorstCase, balance, deposit);
  if (simulationProblem || overCap || shortfall) {
    const reason = [simulationProblem, overCap, shortfall].filter(Boolean).join('; ');
    if (!cfg.live) {
      log(`\nDRY RUN: A LIVE RUN WOULD REFUSE: ${reason}`);
      record.liveWouldRefuse = reason;
      process.exitCode = 1;
      return record;
    }
    throw new Refusal(`Refused before any submission: ${reason}.`);
  }

  if (!cfg.live) {
    log('\nA live run (PARALLEL_LIVE=1) would now submit, back to back, without waiting for receipts in between:');
    for (const b of submittable) log(`  ${b.label}: key ${b.key}, nonce ${b.op.nonce}, userOpHash ${b.userOpHash}`);
    if (cfg.scenario === 'q4') log(`  ...then wait for F1, build F2 on key ${q4Key} (sequence 1) and submit it alone.`);
    log(`\nDRY RUN COMPLETE: every operation was estimated by the bundler, signed in memory and simulated read-only on ${cfg.chainName}. Nothing was submitted.`);
    return record;
  }

  // ===================== LIVE =====================
  try {
    record.submissions = [];
    record.startBlock = BigInt(await node('eth_blockNumber', []));
    const floorBefore = await bundler('pimlico_getUserOperationGasPrice', []).catch((e) => ({ error: mask(errorText(e)) }));
    record.floorAtFirstSubmission = floorBefore;

    const receiptState = async (hash) => {
      try {
        return (await bundlerClient.getUserOperationReceipt(hash)) ? 'included' : 'none';
      } catch (error) {
        return `unknown (${mask(errorText(error))})`;
      }
    };
    const submit = async (b) => {
      const entry = { label: b.label, key: b.key, nonce: b.op.nonce, localUserOpHash: b.userOpHash };
      const earlier = record.submissions.filter((s) => s.accepted);
      const before = await Promise.all(earlier.map(async (s) => ({ label: s.label, state: await receiptState(s.localUserOpHash) })));
      // q3: a same-nonce operation is not submitted once the first is in.
      const baseIncluded = b.sameNonceAs && before.some((x) => x.label === b.sameNonceAs && x.state === 'included');
      if (baseIncluded) {
        entry.submitted = false;
        entry.verdict = `answers-nothing:${b.sameNonceAs}-was-already-included-before-${b.label}-could-be-submitted`;
        log(`${b.label}: NOT submitted: ${b.sameNonceAs} was already included, so the bundler could only refuse ${b.label} for its stale nonce. This run answers nothing for Q3 about ${b.label}.`);
        record.submissions.push(entry);
        return entry;
      }
      entry.submitted = true;
      // A stale body from an earlier submission must never be attributed to this one.
      delete raw.eth_sendUserOperation;
      entry.submittedAtMs = Date.now();
      try {
        const hash = await bundlerClient.sendUserOperation(b.op);
        entry.accepted = true;
        entry.bundlerUserOpHash = String(hash).toLowerCase();
        entry.hashMatches = entry.bundlerUserOpHash === b.userOpHash;
      } catch (error) {
        entry.accepted = false;
        entry.refusal = mask(errorText(error));
        entry.rawAnswer = raw.eth_sendUserOperation ? { httpStatus: raw.eth_sendUserOperation.httpStatus, body: mask(raw.eth_sendUserOperation.body) } : null;
      }
      entry.answeredAtMs = Date.now();
      const after = await Promise.all(earlier.map(async (s) => ({ label: s.label, state: await receiptState(s.localUserOpHash) })));
      entry.windows = earlier.map((s, i) => ({ label: s.label, before: before[i].state, after: after[i].state, window: classifyWindow(before[i].state, after[i].state) }));
      // q4 waits for F1 on purpose: F2 asks nothing about waiting operations.
      entry.verdict = cfg.scenario === 'q4' ? 'q4-sequential-by-design' : submissionVerdict(entry.windows);
      log(
        `${b.label} (key ${b.key}, nonce ${b.op.nonce}): ${entry.accepted ? `ACCEPTED, userOpHash ${entry.bundlerUserOpHash}${entry.hashMatches ? '' : ' (differs from the local hash!)'}` : `REFUSED: ${entry.refusal}`}` +
          ` [${entry.answeredAtMs - entry.submittedAtMs} ms]`,
      );
      if (entry.rawAnswer) log(`  raw answer (HTTP ${entry.rawAnswer.httpStatus}): ${entry.rawAnswer.body}`);
      for (const w of entry.windows) log(`  earlier ${w.label}: receipt before ${w.before}, after ${w.after} -> ${w.window}`);
      log(`  verdict: ${entry.verdict}`);
      record.submissions.push(entry);
      return entry;
    };

    if (cfg.scenario !== 'q4') {
      for (const b of submittable) await submit(b);
    } else {
      const f1 = built.find((b) => b.label === 'F1');
      const s1 = await submit(f1);
      if (!s1.accepted) throw new Error('F1 was refused; q4 cannot continue (see the record).');
      const w1 = await waitForNonces(node, sender, [{ key: q4Key, atLeast: f1.op.nonce + 1n }], cfg.waitMs);
      if (!w1.done) throw new Error(`F1 was not included within ${cfg.waitMs / 1000} s.`);
      const f2 = await buildSignedOperation({
        chainId: cfg.chainId,
        node,
        bundler,
        baseSpec,
        owner,
        key: q4Key,
        calls: [tagCall(owner.address, 4, 2)],
        fees,
        estimateRetries,
        beforeSign: capGuard(cfg.fundCapWei, ledger),
      });
      if (f2.op.nonce !== f1.op.nonce + 1n) throw new Error(`F2 was built for nonce ${f2.op.nonce}, expected ${f1.op.nonce + 1n}.`);
      const simF2 = await simulateBundle(node, [f2.op], owner.address);
      if (!simF2.validated) throw new Refusal(`The simulation of F2 failed (${mask(oneLine(simF2.failure ?? simF2.message))}); F2 was not submitted.`);
      built.push({ label: 'F2', key: q4Key, tag: [4, 2], ...f2 });
      record.operations.push({ label: 'F2', key: q4Key, nonce: f2.op.nonce, sequence: f2.op.nonce & SEQUENCE_MASK, freshKey: false, userOpHash: f2.userOpHash, callGasLimit: f2.op.callGasLimit, verificationGasLimit: f2.op.verificationGasLimit, preVerificationGas: f2.op.preVerificationGas, worstCase: f2.worstCase });
      log(`F2 built after F1's inclusion: nonce ${f2.op.nonce}, userOpHash ${f2.userOpHash}, worst case ${f2.worstCase} wei`);
      await submit(built.find((b) => b.label === 'F2'));
    }

    // What the bundler says about every local hash right after the last submission.
    record.byHashAfterSubmissions = {};
    for (const b of built.filter((x) => !x.dryOnly)) {
      try {
        const r = await bundler('eth_getUserOperationByHash', [b.userOpHash]);
        record.byHashAfterSubmissions[b.label] = r ? { known: true, blockNumber: r.blockNumber ?? null, transactionHash: r.transactionHash ?? null } : { known: false };
      } catch (error) {
        record.byHashAfterSubmissions[b.label] = { error: mask(errorText(error)) };
      }
    }
    log(`eth_getUserOperationByHash right after the submissions: ${mask(oneLine(record.byHashAfterSubmissions))}`);

    // Wait until every nonce key with an accepted operation has moved.
    const accepted = record.submissions.filter((s) => s.accepted);
    const targets = [];
    for (const s of accepted) {
      const b = built.find((x) => x.label === s.label);
      const t = targets.find((x) => x.key === b.key);
      if (!t) targets.push({ key: b.key, atLeast: b.op.nonce + 1n });
      else if (b.op.nonce + 1n > t.atLeast && !b.sameNonceAs) t.atLeast = b.op.nonce + 1n;
    }
    const firstSeen = {};
    const waited = await waitForNonces(node, sender, targets, cfg.waitMs, async () => {
      for (const s of accepted) {
        if (firstSeen[s.label]) continue;
        if ((await receiptState(s.localUserOpHash)) === 'included') firstSeen[s.label] = Date.now();
      }
    });
    record.wait = { done: waited.done, targets: waited.states, receiptFirstSeenMs: firstSeen };
    if (!waited.done) log(`The nonces did not all move within ${cfg.waitMs / 1000} s: ${jsonText(waited.states)}`);
    await sleep(4000);

    // The EntryPoint's logs for this account since the first submission, on both RPCs.
    const local = new Map(built.filter((b) => !b.dryOnly).map((b) => [b.userOpHash, b.label]));
    // The bundler's own receipts, for the record.
    record.bundlerReceipts = {};
    for (const [hash, label] of local) {
      try {
        const r = await bundlerClient.getUserOperationReceipt(hash);
        record.bundlerReceipts[label] = r
          ? { success: r.success, actualGasUsed: r.actualGasUsed, actualGasCost: r.actualGasCost, transactionHash: r.receipt?.transactionHash ?? null }
          : null;
      } catch (error) {
        record.bundlerReceipts[label] = { error: mask(errorText(error)) };
      }
    }
    // Retried a few times: a public node may refuse or lag on eth_getLogs.
    let nodeEvents = null;
    for (let i = 0; i < 5 && nodeEvents === null; i++) {
      nodeEvents = await accountEvents(node, sender, record.startBlock).catch((e) => {
        record.nodeLogsError = mask(errorText(e));
        return null;
      });
      if (nodeEvents === null) await sleep(3000);
    }
    if (nodeEvents === null) throw new Error(`The node did not serve the EntryPoint logs (${record.nodeLogsError}); see the bundler's receipts in the record.`);
    let secondEvents = null;
    for (let i = 0; i < 20; i++) {
      secondEvents = await accountEvents(second, sender, record.startBlock).catch((e) => ({ error: mask(errorText(e)) }));
      if (Array.isArray(secondEvents) && secondEvents.length >= nodeEvents.length) break;
      await sleep(3000);
    }
    const sameEvents =
      Array.isArray(secondEvents) &&
      jsonText(nodeEvents.map((e) => [e.userOpHash, e.transactionHash, e.success])) === jsonText(secondEvents.map((e) => [e.userOpHash, e.transactionHash, e.success]));
    record.events = { node: nodeEvents.map((e) => ({ ...e, label: local.get(e.userOpHash) ?? 'NOT FROM THIS RUN' })), secondAgrees: sameEvents, second: Array.isArray(secondEvents) ? secondEvents.length : secondEvents };
    log(`\nUserOperationEvent logs for ${sender} since block ${record.startBlock} (node; the second RPC ${sameEvents ? 'agrees' : 'DOES NOT AGREE'}):`);
    for (const e of record.events.node) {
      log(`  ${e.label}: ${e.userOpHash} nonce ${describeNonce(e.nonce)} success ${e.success} actualGasUsed ${e.actualGasUsed} actualGasCost ${e.actualGasCost} tx ${e.transactionHash} block ${e.blockNumber} logIndex ${e.logIndex}`);
    }

    // Every bundle transaction: re-read on the second RPC and compared.
    record.bundles = {};
    for (const tx of [...new Set(nodeEvents.map((e) => e.transactionHash))]) {
      record.bundles[tx] = await compareBundle(node, second, tx, sender);
      log(`  bundle ${tx}: ${mask(oneLine(record.bundles[tx]))}`);
    }
    // Nonces after, on both RPCs.
    record.noncesAfter = {};
    const keysAfter = [...new Set([0n, 1n, 2n, 3n, 4n, ...(q4Key !== null ? [q4Key] : [])])];
    for (const key of keysAfter) {
      record.noncesAfter[key] = {
        node: await readNonce(node, sender, key).catch((e) => mask(errorText(e))),
        second: await readNonce(second, sender, key).catch((e) => mask(errorText(e))),
      };
      log(`  getNonce(sender, ${key}) after: node ${record.noncesAfter[key].node}, second ${record.noncesAfter[key].second}`);
    }
    // Block timestamps for the latencies.
    const blockTime = {};
    for (const e of nodeEvents) {
      if (blockTime[e.blockNumber] === undefined) {
        const block = await node('eth_getBlockByNumber', ['0x' + e.blockNumber.toString(16), false]);
        blockTime[e.blockNumber] = Number(BigInt(block.timestamp));
      }
    }

    record.answers = answers(cfg, record, built, nodeEvents, blockTime, firstSeen, noncesBefore, q4Key);
    log(`\nANSWERS:\n${jsonText(record.answers)}`);
    log(`\nLIVE RUN FINISHED (scenario ${cfg.scenario}, ${cfg.chainName}).`);
  } catch (error) {
    record.error = mask(errorText(error));
    throw error;
  } finally {
    writeRecord();
  }
  return record;
}

/** Waits until EntryPoint.getNonce(sender, key) >= atLeast for every target, or the timeout. */
async function waitForNonces(node, sender, targets, timeoutMs, onPoll = async () => {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await onPoll();
    const states = [];
    for (const t of targets) states.push({ key: t.key, atLeast: t.atLeast, now: await readNonce(node, sender, t.key).catch(() => null) });
    if (states.every((s) => s.now !== null && s.now >= s.atLeast)) {
      await onPoll();
      return { done: true, states };
    }
    if (Date.now() > deadline) return { done: false, states };
    await sleep(3000);
  }
}

/** UserOperationEvent logs of the EntryPoint for `sender` from `fromBlock` to 'latest'. */
async function accountEvents(transport, sender, fromBlock) {
  const logs = await transport('eth_getLogs', [
    {
      address: evm.ENTRYPOINT_V07,
      fromBlock: '0x' + fromBlock.toString(16),
      toBlock: 'latest',
      topics: [UOE_TOPIC, null, '0x' + '0'.repeat(24) + sender.slice(2).toLowerCase()],
    },
  ]);
  return logs.map(parseUserOperationEvent).sort((a, b) => (a.blockNumber === b.blockNumber ? Number(a.logIndex - b.logIndex) : Number(a.blockNumber - b.blockNumber)));
}

/** One bundle transaction on both RPCs: status, block, bundler EOA, how many operations, and whether the two agree. */
async function compareBundle(node, second, tx, sender) {
  const receiptOn = async (transport) => {
    for (let i = 0; i < 30; i++) {
      const r = await transport('eth_getTransactionReceipt', [tx]).catch(() => null);
      if (r) return r;
      await sleep(4000);
    }
    return null;
  };
  const a = await receiptOn(node);
  const b = await receiptOn(second);
  const shape = (r) => r && jsonText([r.status, r.blockNumber, r.blockHash, r.gasUsed, (r.logs ?? []).map((l) => [l.address.toLowerCase(), l.topics, l.data])]);
  const events = (a?.logs ?? []).filter((l) => l.topics?.[0]?.toLowerCase() === UOE_TOPIC).map(parseUserOperationEvent);
  return {
    status: a?.status ?? null,
    blockNumber: a ? BigInt(a.blockNumber) : null,
    bundlerEoa: a?.from ?? null,
    gasUsed: a ? BigInt(a.gasUsed) : null,
    operationsInBundle: events.length,
    operationsOfThisAccount: events.filter((e) => e.sender.toLowerCase() === sender.toLowerCase()).length,
    secondRpcAgrees: Boolean(a && b && shape(a) === shape(b)),
    ...(b ? {} : { secondRpc: 'no receipt from the second RPC within 120 s' }),
  };
}

/** The Q4 comparison: (actualGasUsed - preVerificationGas) of a fresh-key operation against a used-key one. */
function q4Comparison(fresh, used, source) {
  const net = (x) => x.event.actualGasUsed - x.op.preVerificationGas;
  const difference = net(fresh) - net(used);
  return {
    source,
    fresh: { label: fresh.label, nonce: fresh.op.nonce, actualGasUsed: fresh.event.actualGasUsed, preVerificationGas: fresh.op.preVerificationGas, callGasLimit: fresh.op.callGasLimit, verificationGasLimit: fresh.op.verificationGasLimit, net: net(fresh) },
    used: { label: used.label, nonce: used.op.nonce, actualGasUsed: used.event.actualGasUsed, preVerificationGas: used.op.preVerificationGas, callGasLimit: used.op.callGasLimit, verificationGasLimit: used.op.verificationGasLimit, net: net(used) },
    extraGasOfFirstUse: difference,
    callGasLimitsEqual: fresh.op.callGasLimit === used.op.callGasLimit,
    sentence:
      `${fresh.label} (fresh key) used ${net(fresh)} gas besides preVerificationGas, ${used.label} (used key) ${net(used)}: ` +
      `difference ${difference} gas (${source}).` +
      (fresh.op.callGasLimit === used.op.callGasLimit
        ? ''
        : ` The callGasLimits differ (${fresh.op.callGasLimit} vs ${used.op.callGasLimit}), so EntryPoint v0.7's 10 % penalty on unused call gas differs too and is part of this difference.`),
  };
}

/** The questions' answers as fields, from the submissions, the logs and the nonces. */
function answers(cfg, record, built, events, blockTime, firstSeen, noncesBefore, q4Key) {
  const byLabel = Object.fromEntries(built.map((b) => [b.label, b]));
  const sub = Object.fromEntries(record.submissions.map((s) => [s.label, s]));
  const eventOf = (label) => events.find((e) => e.userOpHash === byLabel[label]?.userOpHash) ?? null;
  const inclusion = (label) => {
    const e = eventOf(label);
    const s = sub[label];
    if (!e) return null;
    return {
      transactionHash: e.transactionHash,
      blockNumber: e.blockNumber,
      logIndex: e.logIndex,
      success: e.success,
      actualGasUsed: e.actualGasUsed,
      actualGasCost: e.actualGasCost,
      secondsFromSubmissionToBlockTimestamp: s?.submittedAtMs ? blockTime[e.blockNumber] - Math.floor(s.submittedAtMs / 1000) : null,
      msFromSubmissionToFirstReceipt: s?.submittedAtMs && firstSeen[label] ? firstSeen[label] - s.submittedAtMs : null,
    };
  };
  const nonceAfter = (key) => record.noncesAfter[key];
  const foreign = events.filter((e) => !built.some((b) => b.userOpHash === e.userOpHash)).map((e) => e.userOpHash);
  const out = { foreignOperationsOfThisAccountInTheWindow: foreign };

  if (cfg.scenario === 'q1') {
    const a = inclusion('A');
    const b = inclusion('B');
    out.q1 = {
      aAnswer: sub.A?.accepted ? sub.A.bundlerUserOpHash : sub.A?.refusal ?? null,
      bAccepted: Boolean(sub.B?.accepted),
      bAnswer: sub.B?.accepted ? sub.B.bundlerUserOpHash : sub.B?.refusal ?? null,
      bRawAnswer: sub.B?.rawAnswer ?? null,
      aWindowDuringB: sub.B?.windows?.[0] ?? null,
      bVerdict: sub.B?.verdict ?? null,
      answersQ1: sub.B?.verdict === 'submitted-while-every-earlier-accepted-operation-was-pending',
      inclusion: { A: a, B: b },
      sameBundle: a && b ? a.transactionHash === b.transactionHash : null,
      order: a && b ? (a.blockNumber < b.blockNumber || (a.blockNumber === b.blockNumber && a.logIndex < b.logIndex) ? 'A then B' : 'B then A') : null,
      key1NonceBefore: noncesBefore[1n],
      key1NonceAfter: nonceAfter(1n),
      // "Does EntryPoint.getNonce(sender, 1) then read sequence 1 with key 1?"
      key1After:
        typeof nonceAfter(1n)?.node === 'bigint'
          ? {
              key: nonceAfter(1n).node >> 64n,
              sequence: nonceAfter(1n).node & SEQUENCE_MASK,
              advancedByOne: (nonceAfter(1n).node & SEQUENCE_MASK) === (noncesBefore[1n] & SEQUENCE_MASK) + 1n,
              readsKey1Sequence1: nonceAfter(1n).node === (1n << 64n) + 1n,
            }
          : null,
    };
    const fresh = built.find((x) => x.label === 'B');
    const used = built.find((x) => x.label === 'A');
    if (a && b && (fresh.op.nonce & SEQUENCE_MASK) === 0n && (used.op.nonce & SEQUENCE_MASK) > 0n) {
      out.q4FromThisRun = q4Comparison({ label: 'B', op: fresh.op, event: eventOf('B') }, { label: 'A', op: used.op, event: eventOf('A') }, out.q1.sameBundle ? 'live receipts, SAME bundle: the later operation finds some storage already warm, so this is not a clean figure' : 'live receipts, separate bundles');
    }
  }
  if (cfg.scenario === 'q2') {
    out.q2 = {
      lanes: built.map((b) => ({
        label: b.label,
        key: b.key,
        accepted: Boolean(sub[b.label]?.accepted),
        answer: sub[b.label]?.accepted ? sub[b.label].bundlerUserOpHash : sub[b.label]?.refusal ?? null,
        rawAnswer: sub[b.label]?.rawAnswer ?? null,
        verdict: sub[b.label]?.verdict ?? null,
        inclusion: inclusion(b.label),
      })),
    };
    let waiting = 0;
    for (const s of record.submissions) {
      if (s.verdict !== 'first-submission' && s.verdict !== 'submitted-while-every-earlier-accepted-operation-was-pending') break;
      if (s.accepted) waiting++;
    }
    out.q2.acceptedWhileAllEarlierWerePending = waiting;
    out.q2.firstRefusalWhileAllEarlierWerePending =
      record.submissions.find((s) => !s.accepted && s.submitted && s.verdict === 'submitted-while-every-earlier-accepted-operation-was-pending')?.refusal ?? null;
    out.q2.distinctBundles = [...new Set(built.map((b) => inclusion(b.label)?.transactionHash).filter(Boolean))].length;
  }
  if (cfg.scenario === 'q3') {
    const labels = built.map((b) => b.label);
    const included = labels.filter((l) => eventOf(l));
    const n = byLabel.C.op.nonce;
    out.q3 = {
      nonce: n,
      submissions: labels.map((l) => ({
        label: l,
        submitted: sub[l]?.submitted ?? false,
        accepted: Boolean(sub[l]?.accepted),
        answer: sub[l]?.accepted ? sub[l].bundlerUserOpHash : sub[l]?.refusal ?? null,
        rawAnswer: sub[l]?.rawAnswer ?? null,
        verdict: sub[l]?.verdict ?? null,
        fees: { maxFeePerGas: byLabel[l].op.maxFeePerGas, maxPriorityFeePerGas: byLabel[l].op.maxPriorityFeePerGas },
      })),
      includedFromLogs: included,
      exactlyOneIncluded: included.length === 1,
      key0NonceAfter: nonceAfter(0n),
      key0MovedByExactlyOne: typeof nonceAfter(0n)?.node === 'bigint' ? nonceAfter(0n).node === n + 1n : null,
      bundlerKnowsAfterSubmissions: record.byHashAfterSubmissions,
      inclusion: Object.fromEntries(included.map((l) => [l, inclusion(l)])),
    };
    if (included.length > 1) out.q3.ALARM = 'More than one same-nonce operation appears in the logs; this contradicts EntryPoint v0.7 nonce rules and must be investigated.';
  }
  if (cfg.scenario === 'q4') {
    const f1 = eventOf('F1');
    const f2 = eventOf('F2');
    out.q4 = {
      key: q4Key,
      inclusion: { F1: inclusion('F1'), F2: inclusion('F2') },
      ...(f1 && f2 ? q4Comparison({ label: 'F1', op: byLabel.F1.op, event: f1 }, { label: 'F2', op: byLabel.F2.op, event: f2 }, 'live receipts, separate bundles') : { comparison: null }),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Offline self-test: no network, no key (the public BIP-39 test phrase)
// ---------------------------------------------------------------------------

/**
 * An in-process stand-in for the node (and second RPC) and the bundler,
 * served through a fetch function. It is a model of the EXPECTED behaviour,
 * written for the self-test: a bundler that accepts several operations of
 * one sender on different keys, refuses a same-nonce operation unless both
 * fees are at least 110 %, and includes everything pending as one bundle the
 * next time the node is asked for a nonce. It proves the script's
 * bookkeeping, not any bundler's behaviour.
 */
function stubWorld({ chainId, nodeChainId = chainId, projectId, sender, senderCode = '0x6001', scenario }) {
  const K = evm.KERNEL_V3_3;
  const EP = evm.ENTRYPOINT_V07.toLowerCase();
  const sel = (sig) => evm.toHex(evm.selector(sig));
  const w = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0');
  const addrWord = (a) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
  const bundlerUrl = `https://rpc.zerodev.app/api/v3/${projectId}/chain/${chainId}`;
  const state = { nonces: new Map(), block: 1000n, pending: [], events: [], receipts: new Map(), byHash: new Map(), sent: [], txCount: 0 };
  const seq = (key) => state.nonces.get(key) ?? (key === 0n ? 7n : 0n);
  const rpcError = (code, message) => Object.assign(new Error(message), { rpc: true, code });
  const abiString = (s) => {
    const hex = Buffer.from(s, 'utf8').toString('hex');
    return w(32) + w(s.length).slice(2) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
  };
  const hashOf = (r) =>
    evm
      .toHex(
        evm.getUserOpHash(
          {
            sender: r.sender,
            nonce: BigInt(r.nonce),
            callData: evm.toBytes(r.callData),
            callGasLimit: BigInt(r.callGasLimit),
            verificationGasLimit: BigInt(r.verificationGasLimit),
            preVerificationGas: BigInt(r.preVerificationGas),
            maxFeePerGas: BigInt(r.maxFeePerGas),
            maxPriorityFeePerGas: BigInt(r.maxPriorityFeePerGas),
            signature: evm.toBytes(r.signature),
          },
          evm.ENTRYPOINT_V07,
          chainId,
        ),
      )
      .toLowerCase();
  const includePending = () => {
    if (state.pending.length === 0) return;
    state.block += 1n;
    state.txCount += 1;
    const tx = evm.toHex(keccak_256(utf8ToBytes(`stub bundle ${state.txCount}`)));
    const logs = [];
    for (const p of state.pending) {
      const key = p.nonce >> 64n;
      const s = p.nonce & SEQUENCE_MASK;
      if (s !== seq(key)) continue;
      state.nonces.set(key, s + 1n);
      // 100,000 gas besides preVerificationGas, plus 17,100 for a first use of a key (the model's figure).
      const used = 100_000n + (s === 0n ? 17_100n : 0n) + p.preVerificationGas;
      const log = {
        address: evm.ENTRYPOINT_V07,
        topics: [UOE_TOPIC, p.hash, addrWord(sender), w(0)],
        data: '0x' + [p.nonce, 1n, used * 1_000_000_000n, used].map((v) => w(v).slice(2)).join(''),
        transactionHash: tx,
        blockNumber: '0x' + state.block.toString(16),
        logIndex: '0x' + logs.length.toString(16),
      };
      logs.push(log);
      state.events.push(log);
      state.byHash.set(p.hash, { success: true, actualGasUsed: '0x' + used.toString(16), actualGasCost: '0x' + (used * 1_000_000_000n).toString(16), receipt: { transactionHash: tx } });
    }
    state.receipts.set(tx, { status: '0x1', blockNumber: '0x' + state.block.toString(16), blockHash: w(state.block), gasUsed: '0x30d40', from: '0x' + '42'.repeat(20), logs });
    state.pending = [];
  };
  const nodeHandler = (method, params) => {
    switch (method) {
      case 'eth_chainId':
        return '0x' + nodeChainId.toString(16);
      case 'eth_blockNumber':
        return '0x' + state.block.toString(16);
      case 'eth_getCode':
        return params[0].toLowerCase() === sender.toLowerCase() ? senderCode : '0x60';
      case 'eth_getBalance':
        return '0x' + (10n ** 18n).toString(16);
      case 'eth_maxPriorityFeePerGas':
        return '0x5f5e100';
      case 'eth_getBlockByNumber':
        return { baseFeePerGas: '0x3b9aca00', timestamp: '0x' + (1_800_000_000n + state.block).toString(16) };
      case 'eth_simulateV1':
        throw rpcError(-32601, 'the method eth_simulateV1 does not exist');
      case 'eth_getLogs':
        return state.events.filter((l) => BigInt(l.blockNumber) >= BigInt(params[0].fromBlock));
      case 'eth_getTransactionReceipt':
        return state.receipts.get(params[0]) ?? null;
      case 'eth_call': {
        const { to, data } = params[0];
        const t = to.toLowerCase();
        const s = data.slice(0, 10);
        if (t === K.factory.toLowerCase() && s === sel('getAddress(bytes,bytes32)')) return addrWord(sender);
        if (t === K.factory.toLowerCase() && s === sel('implementation()')) return addrWord(K.implementation);
        if (t === K.implementation.toLowerCase() && s === sel('entrypoint()')) return addrWord(evm.ENTRYPOINT_V07);
        if (t === K.implementation.toLowerCase() && s === sel('accountId()')) return abiString(K.accountId);
        if (t === K.metaFactory.toLowerCase() && s === sel('approved(address)')) return w(1);
        if (t === K.ecdsaValidator.toLowerCase() && s === sel('isModuleType(uint256)')) return w(1);
        if (t === EP && s === sel('getNonce(address,uint192)')) {
          includePending();
          return w((BigInt('0x' + data.slice(10 + 64, 10 + 128)) << 64n) | seq(BigInt('0x' + data.slice(10 + 64, 10 + 128))));
        }
        if (t === EP && s === sel('balanceOf(address)')) return w(0);
        if (t === EP && s === sel(HANDLE_OPS_SIG)) {
          const count = Number(BigInt('0x' + data.slice(10 + 128, 10 + 192)));
          if (scenario === 'q3' && count > 1) throw rpcError(3, 'execution reverted');
          return '0x';
        }
        break;
      }
      default:
        break;
    }
    throw new Error(`stub node: unexpected ${method}`);
  };
  const bundlerHandler = (method, params) => {
    switch (method) {
      case 'eth_chainId':
        return '0x' + chainId.toString(16);
      case 'eth_supportedEntryPoints':
        return [evm.ENTRYPOINT_V07];
      case 'pimlico_getUserOperationGasPrice': {
        const tier = { maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00' };
        return { slow: tier, standard: tier, fast: tier };
      }
      case 'web3_clientVersion':
      case 'rundler_maxPriorityFeePerGas':
        throw rpcError(-32601, 'Method not found');
      case 'eth_estimateUserOperationGas':
        return { callGasLimit: '0x4e20', verificationGasLimit: '0x186a0', preVerificationGas: '0xc350' };
      case 'eth_sendUserOperation': {
        const r = params[0];
        const hash = hashOf(r);
        state.sent.push(hash);
        const nonce = BigInt(r.nonce);
        const same = state.pending.find((p) => p.nonce === nonce);
        if (same) {
          const bumped = BigInt(r.maxFeePerGas) * 100n >= same.maxFeePerGas * 110n && BigInt(r.maxPriorityFeePerGas) * 100n >= same.maxPriorityFeePerGas * 110n;
          if (!bumped) throw rpcError(-32602, `AA25 invalid account nonce: already present in mempool (see ${bundlerUrl})`);
          state.pending = state.pending.filter((p) => p !== same);
        }
        state.pending.push({ nonce, hash, maxFeePerGas: BigInt(r.maxFeePerGas), maxPriorityFeePerGas: BigInt(r.maxPriorityFeePerGas), preVerificationGas: BigInt(r.preVerificationGas) });
        return hash;
      }
      case 'eth_getUserOperationReceipt':
        return state.byHash.get(params[0]) ?? null;
      case 'eth_getUserOperationByHash':
        if (state.byHash.has(params[0])) return { blockNumber: '0x1', transactionHash: state.byHash.get(params[0]).receipt.transactionHash };
        return state.pending.some((p) => p.hash === params[0]) ? { blockNumber: null, transactionHash: null } : null;
      default:
        throw new Error(`stub bundler: unexpected ${method}`);
    }
  };
  const fetch = async (url, init) => {
    const { id, method, params } = JSON.parse(init.body);
    const handler = String(url).startsWith(bundlerUrl) ? bundlerHandler : nodeHandler;
    try {
      const result = handler(method, params);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: result ?? null }), { status: 200 });
    } catch (error) {
      if (!error.rpc) throw error;
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code: error.code, message: error.message } }), { status: 200 });
    }
  };
  return { fetch, state };
}

async function selfTest() {
  let failures = 0;
  const check = (ok, what) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok) failures++;
  };
  const refuses = (fn, pattern, what) => {
    try {
      fn();
      check(false, `${what} (no refusal)`);
    } catch (error) {
      check(error instanceof Refusal && pattern.test(error.message), `${what}: ${error.message.slice(0, 90)}`);
    }
  };

  // 1. Configuration refusals.
  for (const chain of ['1', '560048', '8453', 'abc', '']) refuses(() => parseConfig({ CHAIN_ID: chain }), /is refused/, `CHAIN_ID ${JSON.stringify(chain)} refused`);
  for (const chain of Object.keys(CHAINS)) check(parseConfig({ CHAIN_ID: chain }).chainId === BigInt(chain), `CHAIN_ID ${chain} accepted`);
  check(parseConfig({}).live === false && parseConfig({}).scenario === 'q1', 'the default is a dry run of q1');
  refuses(() => parseConfig({ PARALLEL_LIVE: 'yes' }), /PARALLEL_LIVE/, 'PARALLEL_LIVE=yes refused');
  refuses(() => parseConfig({ PARALLEL_SCENARIO: 'q9' }), /PARALLEL_SCENARIO/, 'unknown scenario refused');
  refuses(() => parseConfig({ PARALLEL_SCENARIO: 'q3', PARALLEL_BUMP_PERCENT: '105' }), /PARALLEL_BUMP_PERCENT/, 'a bump under 110 % refused');
  refuses(() => parseConfig({ PARALLEL_FUND_CAP_WEI: '1e15' }), /PARALLEL_FUND_CAP_WEI/, 'a non-integer cap refused');
  refuses(() => parseConfig({ PARALLEL_FUND_CAP_WEI: '0' }), /PARALLEL_FUND_CAP_WEI/, 'a zero cap refused');
  refuses(() => parseConfig({ PARALLEL_Q2_FIFTH: '1' }), /applies to scenario q2/, 'a q2 switch on q1 refused');
  refuses(() => parseConfig({ PARALLEL_SCENARIO: 'q4', PARALLEL_Q4_KEY: '0' }), /PARALLEL_Q4_KEY/, 'q4 key 0 refused');
  check(parseConfig({}).fundCapWei === DEFAULT_FUND_CAP_WEI, 'the default cap is 0.002 ETH');

  // 2. Masking.
  // Synthetic values, assembled at run time so that the source holds no
  // key-shaped literal for the pre-commit secret scan to (rightly) refuse.
  const projectId = ['0f1e2d3c', '4b5a', '4968', '8776', 'a5b4c3d2e1f0'].join('-');
  const fakeKey = 'AbCdEf'.repeat(4);
  const env = {
    ZERODEV_PROJECT_ID: projectId,
    ALCHEMY_SEPOLIA: `https://eth-sepolia.g.alchemy.com/v2/${fakeKey}`,
    PARALLEL_NODE_URL: CHAINS['84532'].rpc,
  };
  const mask = makeMasker(env);
  const bundlerUrl = parseConfig({ ...env, CHAIN_ID: '84532' }).bundlerUrl;
  const hash = '0x' + 'ab'.repeat(32);
  const leaky = `fetch failed for ${bundlerUrl} (project ${projectId}); alchemy ${env.ALCHEMY_SEPOLIA}; other https://example.org/key/SECRETPATH?x=1; hash ${hash}; owner ${EXPECTED_OWNER}`;
  const masked = mask(leaky);
  check(!masked.includes(projectId) && !masked.includes(fakeKey) && !masked.includes('SECRETPATH'), 'the project id, an API key and URL paths are masked');
  check(masked.includes(hash) && masked.includes(EXPECTED_OWNER), 'a userOpHash and an address stay readable');
  check(mask(CHAINS['84532'].rpc) === CHAINS['84532'].rpc, 'a public default RPC stays readable');
  mask.add(PUBLIC_TEST_MNEMONIC);
  check(!mask(`x ${PUBLIC_TEST_MNEMONIC} y`).includes('abandon about'), 'an added mnemonic is masked');

  // 3. Building the four lane operations against stub transports.
  const chainId = 11155111n;
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  const realOwner = HdKeyring.fromMnemonic(PUBLIC_TEST_MNEMONIC, registry).getAccount('eip155:1');
  let signatures = 0;
  const owner = { ...realOwner, sign: (digest) => { signatures++; return realOwner.sign(digest); } };
  const predicted = evm.predictKernelAddress(owner.address);
  const sequences = { 0: 7n, 1: 0n, 2: 0n, 3: 0n, 4: 0n, 5: 0n };
  const getNonceSel = evm.toHex(evm.selector('getNonce(address,uint192)'));
  const balanceOfSel = evm.toHex(evm.selector('balanceOf(address)'));
  const node = async (method, params) => {
    if (method === 'eth_chainId') return '0x' + chainId.toString(16);
    if (method === 'eth_getCode') return params[0].toLowerCase() === predicted.toLowerCase() ? '0x6001' : '0x';
    if (method === 'eth_call') {
      const { to, data } = params[0];
      if (to.toLowerCase() === evm.KERNEL_V3_3.factory.toLowerCase()) return '0x' + '0'.repeat(24) + predicted.slice(2).toLowerCase();
      if (to.toLowerCase() === evm.ENTRYPOINT_V07.toLowerCase() && data.startsWith(getNonceSel)) {
        const key = BigInt('0x' + data.slice(2 + 8 + 64, 2 + 8 + 128));
        return '0x' + ((key << 64n) | (sequences[key] ?? 0n)).toString(16).padStart(64, '0');
      }
      // An empty EntryPoint deposit, so the app's top-up headroom applies.
      if (to.toLowerCase() === evm.ENTRYPOINT_V07.toLowerCase() && data.startsWith(balanceOfSel)) return '0x' + '0'.repeat(64);
    }
    throw new Error(`stub node: unexpected ${method}`);
  };
  const sent = [];
  const bundler = async (method, params) => {
    if (method === 'eth_estimateUserOperationGas') return { callGasLimit: '0x4e20', verificationGasLimit: '0x186a0', preVerificationGas: '0xc350' };
    if (method === 'eth_sendUserOperation') {
      sent.push(params[0]);
      return '0x' + '00'.repeat(32);
    }
    throw new Error(`stub bundler: unexpected ${method}`);
  };
  const baseSpec = evm.createKernelAccountSpec({ node });
  const fees = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n };
  const cfg2 = parseConfig({ PARALLEL_SCENARIO: 'q2', PARALLEL_Q2_FIFTH: '1' });
  const ledger = { total: 0n };
  // At these stub figures each operation's worst case is (140,000 + 20,000 +
  // 50,000) gas x 2 gwei = 0.00042 ETH, so five of them exceed the default
  // 0.002 ETH cap: the build below uses a 0.01 ETH cap, and the cap
  // refusal is checked separately.
  const selfTestCap = 10n ** 16n;
  const lanes = [];
  for (const step of scenarioPlan(cfg2)) {
    lanes.push({
      ...step,
      ...(await buildSignedOperation({
        chainId, node, bundler, baseSpec, owner, key: step.key, calls: [tagCall(owner.address, ...step.tag)], fees,
        estimateRetries: { attempts: 1, delayMs: 0 }, beforeSign: capGuard(selfTestCap, ledger),
      })),
    });
  }
  check(lanes.length === 5, 'q2 with the fifth switch builds five operations');
  check(lanes[0].worstCase === 210_000n * 2_000_000_000n, 'the worst case is the EntryPoint v0.7 required prefund (all limits x maxFeePerGas)');
  check(lanes.every((l) => l.op.nonce === ((l.key << 64n) | sequences[l.key])), 'each lane operation carries nonce (key << 64) | sequence read for its key');
  check(lanes[0].op.nonce === 7n && lanes[1].op.nonce === 1n << 64n, 'key 0 keeps its sequence (7); key 1 starts at 1 << 64');
  check(sent.length === 0, 'building never called eth_sendUserOperation');
  check(new Set(lanes.map((l) => evm.toHex(l.op.callData))).size === lanes.length, 'every operation has distinct call data');
  check(new Set(lanes.map((l) => l.op.callData.length)).size === 1, 'every call data has the same length');
  const recovered = lanes.map((l) => {
    const sig = l.op.signature;
    return evm.recoverExternalSigner(evm.toEthSignedMessageHash(evm.getUserOpHash(l.op, evm.ENTRYPOINT_V07, chainId)), {
      yParity: sig[64] - 27,
      r: sig.slice(0, 32),
      s: sig.slice(32, 64),
    });
  });
  check(recovered.every((a) => a === owner.address), 'every signature recovers to the owner over the EIP-191 userOpHash');
  check(lanes.every((l) => l.op.verificationGasLimit === 100_000n + DEPOSIT_TOPUP_GAS), 'the app\'s deposit top-up headroom (40,000) is applied when the deposit is short');
  check(ledger.total === lanes.reduce((s, l) => s + l.worstCase, 0n), 'the ledger holds the sum of the worst cases');

  // 4. The fund cap refuses before the signature.
  const before = signatures;
  try {
    await buildSignedOperation({
      chainId, node, bundler, baseSpec, owner, key: 1n, calls: [tagCall(owner.address, 9, 9)], fees,
      estimateRetries: { attempts: 1, delayMs: 0 }, beforeSign: capGuard(lanes[0].worstCase - 1n, { total: 0n }),
    });
    check(false, 'an operation above the cap was signed');
  } catch (error) {
    check(error instanceof Refusal && /fund cap/.test(error.message) && signatures === before, 'an operation above the fund cap is refused before it is signed');
  }
  check(balanceProblem(10n, 4n, 5n) !== null && balanceProblem(10n, 5n, 5n) === null, 'the balance check counts balance plus deposit');

  // 5. q3: the same nonce, different call data, the bump.
  const cfg3 = parseConfig({ PARALLEL_SCENARIO: 'q3', PARALLEL_Q3_BUMP: '1' });
  const q3 = [];
  for (const step of scenarioPlan(cfg3)) {
    q3.push({
      ...step,
      ...(await buildSignedOperation({
        chainId, node, bundler, baseSpec, owner, key: step.key, calls: [tagCall(owner.address, ...step.tag)],
        fees: step.bump ? bumpFees(fees, cfg3.bumpPercent) : fees, estimateRetries: { attempts: 1, delayMs: 0 }, beforeSign: capGuard(DEFAULT_FUND_CAP_WEI, { total: 0n }),
      })),
    });
  }
  check(q3.every((x) => x.op.nonce === 7n), 'C, D and D+ share the key-0 nonce');
  check(new Set(q3.map((x) => x.userOpHash)).size === 3, 'C, D and D+ are different operations');
  check(q3[1].op.maxFeePerGas === q3[0].op.maxFeePerGas && q3[1].op.maxPriorityFeePerGas === q3[0].op.maxPriorityFeePerGas, 'D carries exactly C\'s fees');
  check(q3[2].op.maxFeePerGas * 100n >= q3[0].op.maxFeePerGas * 110n && q3[2].op.maxPriorityFeePerGas * 100n >= q3[0].op.maxPriorityFeePerGas * 110n, 'D+ carries at least 110 % of C\'s fees in both fields');

  // 6. The waiting-window bookkeeping.
  check(classifyWindow('none', 'none') === 'pending-throughout', 'no receipt before or after: pending throughout');
  check(classifyWindow('included', 'included') === 'already-included', 'a receipt before: already included');
  check(classifyWindow('none', 'included') === 'included-during', 'a receipt only after: included during');
  check(submissionVerdict([{ window: 'pending-throughout' }, { window: 'already-included' }]).startsWith('answers-nothing'), 'an earlier included operation voids the answer');
  check(laneSpec(baseSpec, 0n) === baseSpec && laneSpec(baseSpec, 3n).getNonceKey() === 3n, 'key 0 uses the app\'s spec unchanged; another key adds only getNonceKey');

  // 7. Whole runs, dry and live, against an in-process stub node and bundler
  //    (no socket is opened: the stub is the fetch the transports use).
  sleepImpl = async () => {};
  const tmp = mkdtempSync(join(tmpdir(), 'parallel-lanes-selftest-'));
  const runsDir = pathToFileURL(tmp + '/');
  try {
    const stubBase = { projectId, sender: predicted };
    // --self-test --verbose prints what each stub run printed.
    const verbose = process.argv.includes('--verbose');
    const runStub = async (envExtra, worldOptions = {}) => {
      const world = stubWorld({ ...stubBase, chainId, ...worldOptions, scenario: envExtra.PARALLEL_SCENARIO ?? 'q1' });
      const runEnv = { CHAIN_ID: String(chainId), ZERODEV_PROJECT_ID: projectId, ...envExtra };
      const cfg = parseConfig(runEnv);
      const runMask = makeMasker(runEnv);
      runMask.add(cfg.bundlerUrl);
      const lines = [];
      try {
        const record = await run(cfg, runMask, {
          fetch: world.fetch,
          mnemonic: PUBLIC_TEST_MNEMONIC,
          expectedOwner: owner.address,
          expectedAccount: predicted,
          runsDir,
          log: (...parts) => lines.push(runMask(parts.join(' '))),
        });
        return { record, world, lines };
      } catch (error) {
        return { error, world, lines };
      } finally {
        if (verbose) console.log(`\n----- stub run ${oneLine(envExtra)} -----\n${lines.join('\n')}\n-----\n`);
      }
    };

    // Dry q2 with the fifth: at the stub's fees five operations exceed the default cap.
    const dry = await runStub({ PARALLEL_SCENARIO: 'q2', PARALLEL_Q2_FIFTH: '1' });
    check(!dry.error && /fund cap/.test(dry.record?.liveWouldRefuse ?? ''), `dry q2: completes and reports that a live run would refuse at the fund cap${dry.error ? ` (${dry.error.message})` : ''}`);
    check(dry.world.state.sent.length === 0, 'dry q2: nothing reached eth_sendUserOperation');
    check(readdirSync(tmp).length === 0, 'dry q2: no run record is written');
    process.exitCode = undefined;

    const liveCap = { PARALLEL_LIVE: '1', PARALLEL_FUND_CAP_WEI: '10000000000000000' };
    const recordText = () => readdirSync(tmp).map((f) => readFileSync(join(tmp, f), 'utf8')).join('\n');

    const q1 = await runStub({ ...liveCap, PARALLEL_SCENARIO: 'q1' });
    const a1 = q1.record?.answers?.q1;
    check(!q1.error && a1?.bAccepted === true && a1?.answersQ1 === true, `live q1: B accepted while A was pending${q1.error ? ` (${q1.error.message})` : ''}`);
    check(a1?.sameBundle === true && a1?.order === 'A then B', 'live q1: both included, same bundle, A then B');
    check(a1?.key1After?.readsKey1Sequence1 === true, 'live q1: getNonce(sender, 1) reads key 1, sequence 1 afterwards');
    check(q1.record?.answers?.q4FromThisRun?.extraGasOfFirstUse === 17_100n, 'live q1: the first-use comparison is computed from the receipts');
    check(q1.record?.events?.secondAgrees === true && Object.values(q1.record?.bundles ?? {}).every((b) => b.secondRpcAgrees), 'live q1: logs and the bundle receipt agree on the second RPC');

    const q3 = await runStub({ ...liveCap, PARALLEL_SCENARIO: 'q3', PARALLEL_Q3_BUMP: '1' });
    const a3 = q3.record?.answers?.q3;
    const d = a3?.submissions?.find((s) => s.label === 'D');
    const dPlus = a3?.submissions?.find((s) => s.label === 'D+');
    check(!q3.error && d?.accepted === false && /AA25/.test(d?.answer ?? '') && dPlus?.accepted === true, `live q3: D refused with the bundler's text, D+ accepted${q3.error ? ` (${q3.error.message})` : ''}`);
    check(a3?.exactlyOneIncluded === true && a3?.includedFromLogs?.join() === 'D+' && a3?.key0MovedByExactlyOne === true, 'live q3: exactly one (D+) included, the key-0 nonce moved by one');
    check(!(d?.answer ?? '').includes(projectId) && !JSON.stringify(d?.rawAnswer ?? '').includes(projectId), 'live q3: the refusal and its raw body are masked');

    const q4 = await runStub({ ...liveCap, PARALLEL_SCENARIO: 'q4' });
    check(!q4.error && q4.record?.answers?.q4?.extraGasOfFirstUse === 17_100n && q4.record?.answers?.q4?.key === 5n, `live q4: F1 on fresh key 5, then F2, compared${q4.error ? ` (${q4.error.message})` : ''}`);

    const files = readdirSync(tmp);
    const text = recordText();
    check(files.length === 3 && files.every((f) => /^parallel-lanes-q[134]-11155111-.*\.json$/.test(f)), 'three live run records were written');
    check(!text.includes(projectId) && !text.includes('abandon abandon') && files.every((f) => JSON.parse(readFileSync(join(tmp, f), 'utf8')).answers), 'the run records parse, carry answers and hold no project id or mnemonic');

    const noCode = await runStub({ ...liveCap, PARALLEL_SCENARIO: 'q1' }, { senderCode: '0x' });
    check(noCode.error instanceof Refusal && /has no code/.test(noCode.error.message) && noCode.world.state.sent.length === 0, 'an account without code is refused and nothing is sent');
    const wrongChain = await runStub({ ...liveCap, PARALLEL_SCENARIO: 'q1' }, { nodeChainId: 1n });
    check(wrongChain.error instanceof Refusal && /serves chain 1,/.test(wrongChain.error.message), 'a node on another chain is refused');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  }

  console.log(failures === 0 ? '\nSELF-TEST PASSED (no network, no key).' : `\nSELF-TEST FAILED: ${failures} check(s).`);
  process.exitCode = failures === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

if (process.argv.includes('--self-test')) {
  await selfTest();
} else {
  const mask = makeMasker(process.env);
  try {
    const cfg = parseConfig(process.env);
    mask.add(cfg.bundlerUrl);
    await run(cfg, mask);
  } catch (error) {
    console.error(mask(error instanceof Refusal ? `REFUSED: ${error.message}` : `parallel-lanes smoke failed: ${errorText(error)}`));
    process.exitCode = 1;
  }
}
