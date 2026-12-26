/**
 * DRY RUN BY DEFAULT. Without BROADCAST_PROBE_SEND=1 this script sends
 * nothing: it reads, proves and prints what it would do.
 *
 * Dry run (the main session, from the repository root, after `npm run build`):
 *   BROADCAST_PROBE_NODES=https://ethereum-sepolia-rpc.publicnode.com \
 *     node scripts/testnet/broadcast-error-probe.mjs 0x<hash of an included Sepolia transaction>
 * Live run (the same, with the switch):
 *   BROADCAST_PROBE_SEND=1 BROADCAST_PROBE_NODES=https://ethereum-sepolia-rpc.publicnode.com \
 *     node scripts/testnet/broadcast-error-probe.mjs 0x<hash of an included Sepolia transaction>
 *
 * WITH THE SWITCH IT CALLS eth_sendRawTransaction ON A REAL NODE, with the
 * signed bytes of a transaction that Ethereum Sepolia has ALREADY INCLUDED.
 * That is harmless: the script first rebuilds those bytes from the fields the
 * node returns and proves that keccak256 of them is the transaction's hash and
 * that they recover to the transaction's sender; it requires the transaction to
 * be in a block with at least 12 confirmations (by default) and the sender's
 * nonce on chain to be above the transaction's nonce. A transaction whose nonce
 * has been used cannot be included a second time, so handing the same bytes to
 * a node again cannot move anything; the node can only refuse them, or say it
 * holds them. Nothing is signed by this script, and no other bytes can be sent
 * (an allow-list checks every request; see "The allow-list" below).
 *
 * NO SECRET. This script reads no key, no recovery phrase, no file under
 * .dev-wallet/ and no API-key variable; it reads exactly the environment
 * variables listed below. So rule 3 of
 * docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md (sourcing .dev-wallet/env) is not
 * needed and must not be used: the node addresses are public nodes without
 * keys, passed by the main session. Even so, a node address is NEVER printed;
 * only its host is.
 *
 * WHY IT EXISTS (phase 33, item 21, its second part; docs/phases/phase-33.md).
 * The app's broadcast rule (slice p31-10; app/src/wallet/send.ts
 * broadcastRecorded and broadcastUnlisted, with
 * app/src/wallet/broadcast-outcome.ts) decides what an answer to
 * eth_sendRawTransaction means: "already known" counts as accepted; any other
 * error answer leads to ONE eth_getTransactionByHash lookup of the
 * device-computed hash (found = accepted, null = not sent); "nonce too low"
 * with a failed lookup leaves the outcome open; a time-out, an HTTP 5xx or a
 * dropped connection is an unknown outcome. Until this script, that rule had
 * run against stand-in nodes only. This script records what REAL nodes answer
 * when they are handed a transaction they have already included, and how the
 * app's own rule classifies that answer.
 *
 * WHAT IT DOES.
 *  1. Reads the inputs below and refuses anything malformed.
 *  2. For EVERY node, before anything is sent anywhere: reads eth_chainId
 *     (must be 11155111), the transaction (eth_getTransactionByHash: must be
 *     type 2, EIP-1559, chain id 11155111, in a block), its receipt
 *     (eth_getTransactionReceipt: same hash, same block), eth_blockNumber
 *     (confirmations = head - block + 1, at least the stated minimum) and the
 *     sender's eth_getTransactionCount at "latest" (must be above the
 *     transaction's nonce).
 *  3. Rebuilds the signed raw bytes from the fields the node returned with the
 *     engine's own serializer (packages/chains-evm/src/eoa-tx.ts
 *     serializeSignedEip1559, the function the app's cold-signing path uses),
 *     and REQUIRES keccak256(raw), computed here with @noble/hashes, to equal
 *     the transaction hash, and the signer recovered by the engine
 *     (recoverEip1559Signer) to equal the transaction's `from`. Every node must
 *     prove the same bytes. If any node fails any check, nothing is sent to any
 *     node.
 *  4. Without BROADCAST_PROBE_SEND=1: prints what it would do and stops.
 *  5. With it, for each node in turn:
 *     a. sends the bytes ONCE in a plain JSON-RPC request of its own and
 *        records the answer exactly (HTTP status; the JSON-RPC error's code,
 *        message and data, or the result; or why no answer arrived);
 *     b. hands the same bytes to the app's own rule: broadcastUnlisted
 *        (app/src/wallet/send.ts), which is broadcastRecorded with no pending
 *        record, no spending count and no store, the path the EIP-7702 set-code
 *        and guardian approveWithSig transactions take. It is the path closest
 *        to a send that writes nothing to any store: broadcastRecorded with a
 *        record would write to the app's pending registry, which this script
 *        must not do, and the rule (the second-attempt refusal, the "already
 *        known" test, the one lookup, the "nonce too low" case, the unknown
 *        outcomes) is the same code either way; only `recorded` (and so the
 *        sentence's mention of "Pending on this phone") differs. The node
 *        client is built the way the app builds its own,
 *        new NodeClient(httpTransport(url)), with the engine's httpTransport
 *        given this script's guarded fetch. send.ts is loaded afresh for each
 *        node (a query string on its module address), so that the
 *        second-attempt refusal one node's unknown outcome would arm in the
 *        module's memory does not stop the first hand-over to the next node.
 *        It then reports how the rule classified the answer (accepted, not
 *        sent, unknown or open), the error's class, the title and sentence the
 *        user would see (describeSendError, which the Upgrade screen uses and
 *        which asks describeBroadcastOutcome first), and what the rule's one
 *        lookup returned;
 *     c. asks eth_getTransactionByHash and eth_getTransactionReceipt once more
 *        and reports whether the transaction is still the same included one.
 *  6. Prints a table of node host, the node's answer and the rule's verdict,
 *     and a sentence saying whether each verdict is the right one for a
 *     transaction that is in fact included.
 *
 * The allow-list (checkRequest, the one place every request passes): only
 * eth_chainId, eth_blockNumber, eth_getTransactionByHash,
 * eth_getTransactionReceipt, eth_getTransactionCount and
 * eth_sendRawTransaction. eth_sendRawTransaction is refused unless the switch
 * is on, the transaction was proved in step 3, its one parameter is exactly the
 * proved raw transaction, and fewer than MAX_SENDS_PER_NODE (2: one plain, one
 * through the app's rule) have been sent to that node in this run. Batch
 * requests are refused.
 *
 * Environment (nothing else is read):
 *   BROADCAST_PROBE_TX       the transaction hash, if not given as the first
 *                            argument (both may be given only if equal).
 *   BROADCAST_PROBE_NODES    comma-separated node addresses (https://; http://
 *                            only for 127.0.0.1, localhost or [::1]).
 *   BROADCAST_PROBE_NODE_FILES
 *                            comma-separated paths of files that each hold one
 *                            node address on one line (at most 2 KiB), as the
 *                            demonstration's readNodeAddressFile takes one.
 *                            At least one node, from either variable, at most 8.
 *   BROADCAST_PROBE_MIN_CONFIRMATIONS
 *                            optional; default 12; at least 1.
 *   BROADCAST_PROBE_SEND     "1" sends; anything else, or unset, is a dry run.
 *
 * Exit codes: 0 when the run ended (a dry run, or every node measured); 2 for
 * refused inputs; 3 when a proof failed (nothing was sent); 1 otherwise.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keccak_256 } from '@noble/hashes/sha3.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIST = path.resolve(here, '../../packages/chains-evm/dist/index.js');
const SEND_MODULE = path.resolve(here, '../../app/src/wallet/send.ts');

export const SEPOLIA_CHAIN_ID = 11155111n;
export const DEFAULT_MIN_CONFIRMATIONS = 12;
export const MAX_NODES = 8;
/** One plain request and one through the app's rule, per node and run. */
export const MAX_SENDS_PER_NODE = 2;
/** How long this script's own plain requests may take. */
export const PLAIN_REQUEST_TIMEOUT_MS = 30_000;
export const SEND_SWITCH = 'BROADCAST_PROBE_SEND';

export const ALLOWED_METHODS = Object.freeze([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt',
  'eth_getTransactionCount',
  'eth_sendRawTransaction',
]);

export class RequestRefused extends Error {
  constructor(message) {
    super(message);
    this.name = 'RequestRefused';
  }
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

/**
 * Checks one node address: one line, a URL, https:// (http:// only on this
 * machine). The same rules as the parseNodeAddress of the personal-agent
 * demonstration's shop, restated so that this script does not depend on the
 * removable demonstration (and does not name its folder, which the
 * removable-modules check forbids outside a marked block). The address
 * itself never appears in a reason.
 */
export function parseNodeAddress(text) {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (trimmed === '') return { ok: false, reason: 'an empty node address' };
  if (/\s/.test(trimmed)) return { ok: false, reason: 'a node address must be one line with no spaces' };
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'a node address is not a URL (it is not printed, because it may contain a key)' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: `a node address must start with https://, not ${url.protocol}//` };
  }
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    return { ok: false, reason: `the node address for ${url.host} uses http://; use https:// for a node that is not on this machine` };
  }
  if (url.username || url.password) return { ok: false, reason: `the node address for ${url.host} carries a user name or password` };
  return { ok: true, url: trimmed, host: url.host };
}

/** Reads a file holding exactly one node address (the demonstration's readNodeAddressFile rules). */
export function readNodeAddressFile(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return { ok: false, reason: `there is no file ${file}` };
  }
  if (!stat.isFile()) return { ok: false, reason: `${file} is not a file` };
  if (stat.size > 2048) return { ok: false, reason: `${file} is larger than 2 KiB; it must hold the node address only` };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length !== 1) return { ok: false, reason: `${file} must hold exactly one line, the node address (it holds ${lines.length})` };
  return { ok: true, text: lines[0].trim() };
}

/**
 * The run's options from the environment and the arguments. Answers
 * { ok: true, txHash, nodes: [{ url, host }], minConfirmations, send } or
 * { ok: false, reason }.
 */
export function parseOptions(env, argv) {
  const fromArg = argv[0];
  const fromEnv = env.BROADCAST_PROBE_TX;
  if (argv.length > 1) return { ok: false, reason: 'at most one argument, the transaction hash' };
  let txHash = fromArg ?? fromEnv;
  if (fromArg !== undefined && fromEnv !== undefined && fromEnv !== '' && fromArg.toLowerCase() !== fromEnv.toLowerCase()) {
    return { ok: false, reason: 'the argument and BROADCAST_PROBE_TX name different transactions' };
  }
  if (typeof txHash !== 'string' || !HASH_RE.test(txHash)) {
    return { ok: false, reason: 'a transaction hash (0x and 64 hex digits) is needed, as the argument or BROADCAST_PROBE_TX' };
  }
  txHash = txHash.toLowerCase();
  const nodes = [];
  const add = (text, where) => {
    const parsed = parseNodeAddress(text);
    if (!parsed.ok) return `${where}: ${parsed.reason}`;
    if (!nodes.some((n) => n.url === parsed.url)) nodes.push({ url: parsed.url, host: parsed.host });
    return null;
  };
  for (const item of (env.BROADCAST_PROBE_NODES ?? '').split(',').filter((s) => s.trim() !== '')) {
    const problem = add(item, 'BROADCAST_PROBE_NODES');
    if (problem) return { ok: false, reason: problem };
  }
  for (const file of (env.BROADCAST_PROBE_NODE_FILES ?? '').split(',').filter((s) => s.trim() !== '')) {
    const read = readNodeAddressFile(file.trim());
    if (!read.ok) return { ok: false, reason: `BROADCAST_PROBE_NODE_FILES: ${read.reason}` };
    const problem = add(read.text, `BROADCAST_PROBE_NODE_FILES (${file.trim()})`);
    if (problem) return { ok: false, reason: problem };
  }
  if (nodes.length === 0) return { ok: false, reason: 'no node: set BROADCAST_PROBE_NODES or BROADCAST_PROBE_NODE_FILES' };
  if (nodes.length > MAX_NODES) return { ok: false, reason: `at most ${MAX_NODES} nodes in one run` };
  let minConfirmations = DEFAULT_MIN_CONFIRMATIONS;
  const confText = env.BROADCAST_PROBE_MIN_CONFIRMATIONS;
  if (confText !== undefined && confText !== '') {
    if (!/^[0-9]{1,7}$/.test(confText) || Number(confText) < 1) {
      return { ok: false, reason: 'BROADCAST_PROBE_MIN_CONFIRMATIONS must be a whole number of at least 1' };
    }
    minConfirmations = Number(confText);
  }
  const send = env[SEND_SWITCH] === '1';
  return { ok: true, txHash, nodes, minConfirmations, send };
}

// ---------------------------------------------------------------------------
// The allow-list: the one place every request is checked
// ---------------------------------------------------------------------------

/**
 * A node's guard: `armed` is true only with the switch on and after the proof;
 * `provenRawHex` is the one raw transaction that may be sent; `sends` counts
 * eth_sendRawTransaction requests let through to this node in this run.
 */
export function makeGuard() {
  return { armed: false, provenRawHex: null, sends: 0, maxSends: MAX_SENDS_PER_NODE, refusals: [] };
}

/** Lets a guard send `rawHex` (called only with the switch on, after the proof). */
export function armGuard(guard, rawHex) {
  guard.armed = true;
  guard.provenRawHex = rawHex;
}

/**
 * Checks one JSON-RPC request body against the allow-list; throws
 * RequestRefused before anything leaves the process. A let-through
 * eth_sendRawTransaction is counted.
 */
export function checkRequest(guard, body) {
  try {
    checkRequestUnrecorded(guard, body);
  } catch (error) {
    // Kept, because the engine's transport and the rule's lookup turn a
    // thrown error into an outcome of their own (a broadcast's failed fetch
    // becomes an unknown outcome): runAppRule reads this list afterwards.
    if (Array.isArray(guard.refusals)) guard.refusals.push(error.message);
    throw error;
  }
}

function checkRequestUnrecorded(guard, body) {
  if (Array.isArray(body)) throw new RequestRefused('Refused: batch requests are not sent');
  if (body === null || typeof body !== 'object') throw new RequestRefused('Refused: the request is not a JSON-RPC object');
  const method = body.method;
  if (typeof method !== 'string' || !ALLOWED_METHODS.includes(method)) {
    throw new RequestRefused(`Refused: ${String(method)} is not on this probe's allow-list`);
  }
  if (method !== 'eth_sendRawTransaction') return;
  if (guard.armed !== true) throw new RequestRefused('Refused: eth_sendRawTransaction is sent only with BROADCAST_PROBE_SEND=1, after the proof');
  if (typeof guard.provenRawHex !== 'string') throw new RequestRefused('Refused: no proved raw transaction');
  const params = body.params;
  if (!Array.isArray(params) || params.length !== 1 || params[0] !== guard.provenRawHex) {
    throw new RequestRefused('Refused: eth_sendRawTransaction carries bytes other than the proved raw transaction');
  }
  if (guard.sends >= guard.maxSends) {
    throw new RequestRefused(`Refused: already ${guard.sends} eth_sendRawTransaction requests to this node in this run (at most ${guard.maxSends})`);
  }
  guard.sends += 1;
}

/**
 * A fetch function that checks every request with checkRequest, keeps the raw
 * exchange in `log` (method, HTTP status, body text or the failure) and hands
 * the engine's transport only the status and the body. `init` (with any abort
 * signal) is passed through unchanged.
 */
export function guardedFetch(guard, log, fetchImpl = fetch) {
  return async (url, init) => {
    let body;
    try {
      body = JSON.parse(String(init?.body ?? ''));
    } catch {
      throw new RequestRefused('Refused: the request body is not JSON');
    }
    checkRequest(guard, body);
    const entry = { method: body.method, status: null, text: null, failure: null };
    log.push(entry);
    let response;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      entry.failure = failureText(error);
      throw error;
    }
    entry.status = response.status;
    let text;
    try {
      text = await response.text();
    } catch (error) {
      entry.failure = failureText(error);
      throw error;
    }
    entry.text = text;
    return new Response(text, { status: response.status, headers: { 'content-type': 'application/json' } });
  };
}

function failureText(error) {
  const cause = error?.cause?.code ? ` (${error.cause.code})` : '';
  return `${error?.name && error.name !== 'Error' ? `${error.name}: ` : ''}${error?.message ?? String(error)}${cause}`;
}

/**
 * One plain JSON-RPC request of this script's own, through the guard.
 * Answers { status, body, text, failure }: `failure` when no answer arrived
 * (or it was not JSON: then `text` holds it). Never throws, except for a
 * RequestRefused, which is thrown.
 */
export async function plainRequest(url, guard, method, params, { fetchImpl = fetch, timeoutMs = PLAIN_REQUEST_TIMEOUT_MS, id = 1 } = {}) {
  const log = [];
  const fetchGuarded = guardedFetch(guard, log, fetchImpl);
  const out = { status: null, body: null, text: null, failure: null };
  try {
    const response = await fetchGuarded(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    out.status = response.status;
    out.text = await response.text();
    try {
      out.body = JSON.parse(out.text);
    } catch {
      out.body = null;
    }
  } catch (error) {
    if (error instanceof RequestRefused) throw error;
    out.failure = failureText(error);
  }
  return out;
}

/** A plain read that must succeed: returns the JSON-RPC result or throws a plain description. */
async function read(url, guard, method, params, options) {
  const answer = await plainRequest(url, guard, method, params, options);
  if (answer.failure) throw new Error(`${method}: no answer (${answer.failure})`);
  if (answer.status !== 200) throw new Error(`${method}: HTTP ${answer.status}`);
  if (!answer.body || typeof answer.body !== 'object') throw new Error(`${method}: the answer is not JSON-RPC`);
  if (answer.body.error) throw new Error(`${method}: JSON-RPC error ${answer.body.error.code}: ${answer.body.error.message}`);
  if (!('result' in answer.body)) throw new Error(`${method}: the answer has no result`);
  return answer.body.result;
}

// ---------------------------------------------------------------------------
// The proof (steps 2 and 3)
// ---------------------------------------------------------------------------

const QTY_RE = /^0x[0-9a-fA-F]+$/;
const DATA_RE = /^0x([0-9a-fA-F]{2})*$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function qty(value, name) {
  if (typeof value !== 'string' || !QTY_RE.test(value)) throw new Error(`the field ${name} is not a hex quantity`);
  return BigInt(value);
}

function hexToBytes(hex) {
  const clean = hex.slice(2);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes) {
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function word32(value, name) {
  const n = qty(value, name);
  if (n >= 1n << 256n) throw new Error(`the field ${name} is longer than 32 bytes`);
  return hexToBytes('0x' + n.toString(16).padStart(64, '0'));
}

let engine = null;
async function loadEngine() {
  if (engine) return engine;
  if (!fs.existsSync(ENGINE_DIST)) throw new Error('the engine is not built; run `npm run build` at the repository root first');
  engine = await import(pathToFileURL(ENGINE_DIST).href);
  return engine;
}

/**
 * Rebuilds the signed raw bytes of a type-2 transaction from a node's
 * eth_getTransactionByHash object with the engine's serializer, and computes
 * keccak256 of them here and the signer with the engine. Throws for anything
 * that is not a well-formed type-2 transaction on Ethereum Sepolia.
 */
export async function rebuildRaw(tx) {
  const { serializeSignedEip1559, recoverEip1559Signer } = await loadEngine();
  if (tx === null || typeof tx !== 'object' || Array.isArray(tx)) throw new Error('the node has no such transaction');
  if (tx.type !== '0x2' && tx.type !== '0x02') throw new Error(`the transaction is of type ${String(tx.type)}, not 2 (EIP-1559)`);
  const chainId = qty(tx.chainId, 'chainId');
  if (chainId !== SEPOLIA_CHAIN_ID) throw new Error(`the transaction is for chain id ${chainId}, not ${SEPOLIA_CHAIN_ID}`);
  if (tx.to !== null && tx.to !== undefined && (typeof tx.to !== 'string' || !ADDRESS_RE.test(tx.to))) throw new Error('the field to is not an address');
  if (typeof tx.input !== 'string' || !DATA_RE.test(tx.input)) throw new Error('the field input is not hex data');
  if (typeof tx.from !== 'string' || !ADDRESS_RE.test(tx.from)) throw new Error('the field from is not an address');
  const accessList = tx.accessList ?? [];
  if (!Array.isArray(accessList)) throw new Error('the field accessList is not a list');
  for (const entry of accessList) {
    if (!entry || !ADDRESS_RE.test(entry.address ?? '') || !Array.isArray(entry.storageKeys) || !entry.storageKeys.every((k) => /^0x[0-9a-fA-F]{64}$/.test(k))) {
      throw new Error('an access-list entry is malformed');
    }
  }
  let yParity;
  if (tx.yParity !== undefined) yParity = qty(tx.yParity, 'yParity');
  if (tx.v !== undefined) {
    const v = qty(tx.v, 'v');
    if (yParity !== undefined && v !== yParity) throw new Error('the fields v and yParity differ');
    yParity = v;
  }
  if (yParity !== 0n && yParity !== 1n) throw new Error('the signature parity is neither 0 nor 1');
  const fields = {
    chainId,
    nonce: qty(tx.nonce, 'nonce'),
    maxPriorityFeePerGas: qty(tx.maxPriorityFeePerGas, 'maxPriorityFeePerGas'),
    maxFeePerGas: qty(tx.maxFeePerGas, 'maxFeePerGas'),
    gasLimit: qty(tx.gas, 'gas'),
    ...(tx.to ? { to: tx.to } : {}),
    value: qty(tx.value, 'value'),
    data: hexToBytes(tx.input),
    accessList: accessList.map((e) => ({ address: e.address, storageKeys: [...e.storageKeys] })),
  };
  const signature = { yParity: Number(yParity), r: word32(tx.r, 'r'), s: word32(tx.s, 's') };
  const signed = serializeSignedEip1559(fields, signature);
  const rawHex = bytesToHex(signed.raw);
  const hash = bytesToHex(keccak_256(signed.raw));
  const signer = recoverEip1559Signer(fields, signature);
  return { rawHex, hash, signer, nonce: fields.nonce, from: tx.from };
}

/**
 * Steps 2 and 3 against one node. Answers { ok: true, rawHex, facts } or
 * { ok: false, reason }. Reads only.
 */
export async function proveIncluded(url, txHash, minConfirmations, { fetchImpl = fetch, guard = makeGuard() } = {}) {
  const opts = { fetchImpl };
  try {
    const chainId = BigInt(await read(url, guard, 'eth_chainId', [], opts));
    if (chainId !== SEPOLIA_CHAIN_ID) return { ok: false, reason: `the node is on chain id ${chainId}, not ${SEPOLIA_CHAIN_ID}` };
    const tx = await read(url, guard, 'eth_getTransactionByHash', [txHash], opts);
    if (tx === null) return { ok: false, reason: 'the node does not know the transaction' };
    if (typeof tx.hash !== 'string' || tx.hash.toLowerCase() !== txHash) return { ok: false, reason: 'the node answered with another transaction' };
    if (tx.blockHash === null || tx.blockHash === undefined || tx.blockNumber === null || tx.blockNumber === undefined) {
      return { ok: false, reason: 'the transaction is not in a block' };
    }
    let rebuilt;
    try {
      rebuilt = await rebuildRaw(tx);
    } catch (error) {
      return { ok: false, reason: `the signed bytes cannot be rebuilt: ${error.message}` };
    }
    if (rebuilt.hash !== txHash) {
      return { ok: false, reason: `keccak256 of the rebuilt bytes is ${rebuilt.hash}, not the transaction hash` };
    }
    if (rebuilt.signer.toLowerCase() !== rebuilt.from.toLowerCase()) {
      return { ok: false, reason: `the rebuilt bytes recover to ${rebuilt.signer}, not the sender ${rebuilt.from}` };
    }
    const receipt = await read(url, guard, 'eth_getTransactionReceipt', [txHash], opts);
    if (receipt === null || typeof receipt !== 'object') return { ok: false, reason: 'the node has no receipt for the transaction' };
    if (typeof receipt.transactionHash !== 'string' || receipt.transactionHash.toLowerCase() !== txHash) {
      return { ok: false, reason: 'the receipt is for another transaction' };
    }
    if (String(receipt.blockHash).toLowerCase() !== String(tx.blockHash).toLowerCase()) {
      return { ok: false, reason: 'the receipt and the transaction name different blocks' };
    }
    const block = qty(receipt.blockNumber, 'receipt blockNumber');
    if (block !== qty(tx.blockNumber, 'blockNumber')) return { ok: false, reason: 'the receipt and the transaction name different block numbers' };
    const head = BigInt(await read(url, guard, 'eth_blockNumber', [], opts));
    const confirmations = head - block + 1n;
    if (confirmations < BigInt(minConfirmations)) {
      return { ok: false, reason: `the transaction has ${confirmations} confirmations, fewer than ${minConfirmations}` };
    }
    const senderNonce = BigInt(await read(url, guard, 'eth_getTransactionCount', [rebuilt.from, 'latest'], opts));
    if (!(senderNonce > rebuilt.nonce)) {
      return { ok: false, reason: `the sender's nonce on chain is ${senderNonce}, not above the transaction's nonce ${rebuilt.nonce}` };
    }
    return {
      ok: true,
      rawHex: rebuilt.rawHex,
      facts: {
        block,
        blockHash: String(tx.blockHash).toLowerCase(),
        head,
        confirmations,
        from: rebuilt.from,
        nonce: rebuilt.nonce,
        senderNonce,
        status: receipt.status,
        rawBytes: (rebuilt.rawHex.length - 2) / 2,
      },
    };
  } catch (error) {
    if (error instanceof RequestRefused) throw error;
    return { ok: false, reason: error.message };
  }
}

// ---------------------------------------------------------------------------
// Step 5: the plain send, the app's rule, the second look
// ---------------------------------------------------------------------------

/** One line for a plain answer to eth_sendRawTransaction (no address in it). */
export function describePlainAnswer(answer, txHash) {
  if (answer.failure) return `no answer: ${answer.failure}`;
  const body = answer.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    if (body.error && typeof body.error === 'object') {
      const data = body.error.data !== undefined ? `, data ${JSON.stringify(body.error.data)}` : '';
      return `HTTP ${answer.status}, JSON-RPC error ${body.error.code}: ${body.error.message}${data}`;
    }
    if ('result' in body) {
      const same = typeof body.result === 'string' && body.result.toLowerCase() === txHash ? ' (the transaction\'s own hash)' : ' (NOT the transaction\'s hash)';
      return `HTTP ${answer.status}, result ${JSON.stringify(body.result)}${same}`;
    }
  }
  const text = String(answer.text ?? '').replace(/\s+/g, ' ').trim();
  return `HTTP ${answer.status}, body ${JSON.stringify(text.length > 200 ? `${text.slice(0, 200)}…` : text)}`;
}

let freshLoads = 0;

/**
 * Hands the bytes to the app's own rule (broadcastUnlisted) for one node and
 * says how it classified the answer. send.ts is loaded afresh for every call
 * (a new query string on its module address), so its in-memory second-attempt
 * refusal starts empty; `loadKey` (the offline check only) names a load to
 * reuse instead.
 */
export async function runAppRule(url, rawHex, txHash, guard, { fetchImpl = fetch, loadKey, broadcastTimeoutMs } = {}) {
  const { NodeClient, httpTransport } = await loadEngine();
  const key = loadKey === undefined ? `fresh-${++freshLoads}` : `given-${loadKey}`;
  const send = await import(`${pathToFileURL(SEND_MODULE).href}?probe-load=${encodeURIComponent(key)}`);
  const outcome = await import(pathToFileURL(path.resolve(here, '../../app/src/wallet/broadcast-outcome.ts')).href);
  const log = [];
  const refusalsBefore = guard.refusals.length;
  const transportOptions = broadcastTimeoutMs !== undefined ? { broadcastTimeoutMs } : {};
  const client = new NodeClient(httpTransport(url, guardedFetch(guard, log, fetchImpl), transportOptions));
  const result = { verdict: null, errorClass: null, reason: null, title: null, sentence: null, fromBroadcastOutcome: false, returned: null, lookup: 'not asked', log };
  try {
    const txid = await send.broadcastUnlisted({ node: client, rawHex, txHash, quote: {}, chain: `eip155:${SEPOLIA_CHAIN_ID}` });
    result.verdict = 'accepted';
    result.returned = txid;
  } catch (error) {
    if (error instanceof RequestRefused) throw error;
    result.errorClass = error?.name ?? 'Error';
    const described = send.describeSendError(error, 'ETH', 'ETH');
    result.title = described.title;
    result.sentence = described.detail;
    result.fromBroadcastOutcome = outcome.describeBroadcastOutcome(error) !== null;
    if (outcome.isBroadcastAlreadyHandedOver(error)) {
      result.verdict = 'second hand-over refused';
    } else if (error?.name === 'BroadcastOutcomeUnknownError') {
      result.reason = error.reason;
      result.verdict = error.reason === 'nonce-used' ? 'open' : 'unknown';
    } else if (outcome.isBroadcastOutcomeUnknown(error)) {
      result.reason = outcome.broadcastOutcomeReasonOf(error);
      result.verdict = 'unknown';
    } else {
      result.verdict = 'not sent';
      result.technical = error?.message ?? String(error);
    }
  }
  if (guard.refusals.length > refusalsBefore) {
    // A request of the rule was refused by the allow-list: what the rule then
    // said is about this script's refusal, not about the node.
    throw new RequestRefused(guard.refusals[refusalsBefore]);
  }
  const sendIndex = log.findIndex((e) => e.method === 'eth_sendRawTransaction');
  const lookupEntry = log.slice(sendIndex + 1).find((e) => e.method === 'eth_getTransactionByHash');
  if (lookupEntry) result.lookup = describeLookup(lookupEntry, txHash);
  return result;
}

function describeLookup(entry, txHash) {
  if (entry.failure) return `failed (${entry.failure})`;
  if (entry.text === null) return 'no answer recorded (the rule stopped waiting)';
  let body = null;
  try {
    body = JSON.parse(entry.text);
  } catch {
    return `HTTP ${entry.status}, not JSON`;
  }
  if (entry.status !== 200) return `HTTP ${entry.status}`;
  if (body?.error) return `JSON-RPC error ${body.error.code}: ${body.error.message}`;
  if (body?.result === null) return 'null (the node does not know the hash)';
  if (body?.result && typeof body.result === 'object') {
    const same = String(body.result.hash).toLowerCase() === txHash;
    return same ? `found, in block ${body.result.blockNumber ?? 'none'}` : 'an object for another hash';
  }
  return 'an answer that is neither an object nor null';
}

/** Step 5c: the transaction and its receipt read once more. */
export async function recheck(url, txHash, facts, guard, { fetchImpl = fetch } = {}) {
  try {
    const tx = await read(url, guard, 'eth_getTransactionByHash', [txHash], { fetchImpl });
    const receipt = await read(url, guard, 'eth_getTransactionReceipt', [txHash], { fetchImpl });
    if (tx === null || receipt === null) {
      return { same: false, line: `the node now answers null for the ${tx === null ? 'transaction' : 'receipt'}, although it showed it included before: look at it by hand` };
    }
    const same =
      tx && receipt &&
      String(tx.hash).toLowerCase() === txHash &&
      String(tx.blockHash).toLowerCase() === facts.blockHash &&
      String(receipt.blockHash).toLowerCase() === facts.blockHash &&
      BigInt(receipt.blockNumber) === facts.block;
    return same
      ? { same: true, line: `still the same included transaction (block ${facts.block}, receipt status ${receipt.status})` }
      : { same: false, line: 'NOT the same included transaction as before: look at it by hand' };
  } catch (error) {
    if (error instanceof RequestRefused) throw error;
    return { same: null, line: `could not be read again: ${error.message}` };
  }
}

/** Whether a verdict is right for a transaction that is in fact included. */
export function judgeVerdict(verdict) {
  if (verdict === 'accepted') return { right: true, text: 'right: the app would say it was sent, and it is included' };
  if (verdict === 'unknown' || verdict === 'open') {
    return { right: null, text: 'safe but not informative: the app would say it does not know and tell the user not to send again, although the transaction is included' };
  }
  if (verdict === 'not sent') return { right: false, text: 'WRONG: the app would tell the user it was not sent, but it is included' };
  return { right: null, text: 'not measured' };
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/**
 * A mask for printed text: every node address given (whole, and its path)
 * becomes its host, every other URL loses its path and query, and
 * uuid-shaped strings are masked.
 */
export function makeMask(nodes) {
  const pieces = [];
  for (const n of nodes) {
    pieces.push([n.url, `<node ${n.host}>`]);
    try {
      const u = new URL(n.url);
      const tail = `${u.pathname}${u.search}${u.hash}`;
      if (tail.length > 1) pieces.push([tail, '/<path>']);
    } catch {
      // parseOptions accepted only URLs.
    }
  }
  pieces.sort((a, b) => b[0].length - a[0].length);
  return (value) => {
    let text = String(value);
    for (const [from, to] of pieces) text = text.split(from).join(to);
    text = text.replace(/\b(https?|wss?):\/\/([^\s/"'<>]+)[^\s"'<>]*/g, (_m, scheme, host) => `${scheme}://${host}/<path>`);
    text = text.replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, '<uuid>');
    return text;
  };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * The whole probe. `print` receives each output line (already masked).
 * Answers { code, proofs, rows }. Options for the offline check only:
 * fetchImpl, broadcastTimeoutMs (the engine's broadcast bound, 60 seconds when
 * not given, as in the app) and plainTimeoutMs.
 */
export async function runProbe({ env, argv, print = (line) => console.log(line), fetchImpl = fetch, broadcastTimeoutMs, plainTimeoutMs = PLAIN_REQUEST_TIMEOUT_MS } = {}) {
  const parsed = parseOptions(env ?? {}, argv ?? []);
  if (!parsed.ok) {
    print(`Not started: ${parsed.reason}.`);
    return { code: 2, proofs: [], rows: [] };
  }
  const { txHash, nodes, minConfirmations, send } = parsed;
  const mask = makeMask(nodes);
  const say = (line) => print(mask(line));
  try {
    await loadEngine();
  } catch (error) {
    say(`Not started: ${error.message}.`);
    return { code: 2, proofs: [], rows: [] };
  }
  say(`broadcast-error-probe: Ethereum Sepolia, transaction ${txHash}, ${nodes.length} node(s): ${nodes.map((n) => n.host).join(', ')}`);
  say(send
    ? `Mode: SEND (${SEND_SWITCH}=1): at most ${MAX_SENDS_PER_NODE} eth_sendRawTransaction requests per node, with the proved bytes only.`
    : `Mode: DRY RUN: nothing is sent. Set ${SEND_SWITCH}=1 to send.`);
  say(`Minimum confirmations: ${minConfirmations}.`);

  // Steps 2 and 3 on every node before anything is sent anywhere.
  const guards = nodes.map(() => makeGuard());
  const proofs = [];
  for (let i = 0; i < nodes.length; i++) {
    const proof = await proveIncluded(nodes[i].url, txHash, minConfirmations, { fetchImpl, guard: guards[i] });
    proofs.push(proof);
    if (!proof.ok) {
      say(`[${nodes[i].host}] proof FAILED: ${proof.reason}.`);
    } else {
      const f = proof.facts;
      say(`[${nodes[i].host}] proof: chain ${SEPOLIA_CHAIN_ID}, type 2, block ${f.block}, head ${f.head}, ${f.confirmations} confirmations; sender ${f.from}, nonce ${f.nonce}, the sender's nonce now ${f.senderNonce}; receipt status ${f.status}.`);
      say(`[${nodes[i].host}] rebuilt ${f.rawBytes} bytes with the engine's serializer: keccak256 equals the transaction hash, and they recover to the sender.`);
    }
  }
  if (proofs.some((p) => !p.ok)) {
    say('Stopped: a proof failed, so nothing was sent to any node.');
    return { code: 3, proofs, rows: [] };
  }
  const rawHex = proofs[0].rawHex;
  if (proofs.some((p) => p.rawHex !== rawHex)) {
    say('Stopped: the nodes proved different bytes, so nothing was sent to any node.');
    return { code: 3, proofs, rows: [] };
  }

  if (!send) {
    for (const n of nodes) {
      say(`[${n.host}] would send eth_sendRawTransaction once as a plain request, once through the app's rule (broadcastUnlisted), then read the transaction and its receipt again.`);
    }
    say(`DRY RUN: nothing was sent. With ${SEND_SWITCH}=1 the same proved bytes would be handed to each node ${MAX_SENDS_PER_NODE} times.`);
    return { code: 0, proofs, rows: [] };
  }

  const rows = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const guard = guards[i];
    armGuard(guard, rawHex);
    const plain = await plainRequest(node.url, guard, 'eth_sendRawTransaction', [rawHex], { fetchImpl, timeoutMs: plainTimeoutMs });
    const plainLine = describePlainAnswer(plain, txHash);
    say(`[${node.host}] (a) plain eth_sendRawTransaction: ${plainLine}`);
    const rule = await runAppRule(node.url, rawHex, txHash, guard, { fetchImpl, broadcastTimeoutMs });
    const ruleSend = rule.log.find((e) => e.method === 'eth_sendRawTransaction');
    let ruleAnswer = null;
    if (ruleSend) {
      ruleAnswer = ruleSend.failure
        ? `no answer: ${ruleSend.failure}`
        : ruleSend.text === null
          ? 'no answer recorded (the rule stopped waiting)'
          : describePlainAnswer({ status: ruleSend.status, text: ruleSend.text, body: safeJson(ruleSend.text) }, txHash);
      say(`[${node.host}] (b) the rule's own eth_sendRawTransaction: ${ruleAnswer}`);
    }
    const reason = rule.reason ? ` (${rule.reason})` : '';
    say(`[${node.host}] (b) the app's rule: ${rule.verdict}${reason}${rule.errorClass ? `, ${rule.errorClass}` : ''}; its lookup: ${rule.lookup}${rule.returned ? `; returned ${rule.returned}` : ''}.`);
    if (rule.verdict === 'accepted') say(`[${node.host}] (b) the user would see the transaction as sent (no error).`);
    if (rule.title) {
      say(`[${node.host}] (b) the user would see (describeSendError${rule.fromBroadcastOutcome ? ', from describeBroadcastOutcome' : ''}): "${rule.title}" ${rule.sentence}`);
    }
    const again = await recheck(node.url, txHash, proofs[i].facts, guard, { fetchImpl });
    say(`[${node.host}] (c) ${again.line}`);
    const judged = judgeVerdict(rule.verdict);
    const answer = ruleAnswer !== null && ruleAnswer !== plainLine ? `${plainLine} (the rule's own request: ${ruleAnswer})` : plainLine;
    rows.push({ host: node.host, answer, verdict: `${rule.verdict}${reason}`, judged, sends: guard.sends, still: again.same });
  }

  say('');
  say('| node host | the node\'s answer | the app rule\'s verdict | for an included transaction |');
  say('|---|---|---|---|');
  for (const r of rows) say(`| ${r.host} | ${r.answer.replace(/\|/g, '\\|')} | ${r.verdict} | ${r.judged.text} |`);
  say('');
  const wrong = rows.filter((r) => r.judged.right === false).map((r) => r.host);
  const unsure = rows.filter((r) => r.judged.right !== true && r.judged.right !== false).map((r) => r.host);
  if (wrong.length === 0 && unsure.length === 0) {
    say('For every node the rule\'s verdict is the right one for a transaction that is in fact included: accepted.');
  } else {
    if (wrong.length) say(`The rule's verdict is WRONG for a transaction that is in fact included at: ${wrong.join(', ')}.`);
    if (unsure.length) say(`The rule's verdict leaves the outcome unknown (safe, not wrong, not informative) or was not measured at: ${unsure.join(', ')}.`);
  }
  say(`eth_sendRawTransaction requests: ${rows.map((r) => `${r.host} ${r.sends}`).join(', ')} (at most ${MAX_SENDS_PER_NODE} each).`);
  return { code: 0, proofs, rows };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = {};
  for (const key of ['BROADCAST_PROBE_TX', 'BROADCAST_PROBE_NODES', 'BROADCAST_PROBE_NODE_FILES', 'BROADCAST_PROBE_MIN_CONFIRMATIONS', SEND_SWITCH]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  runProbe({ env, argv: process.argv.slice(2) }).then(
    (result) => process.exit(result.code),
    (error) => {
      console.error(`Stopped: ${error instanceof RequestRefused ? error.message : 'an unexpected failure'}.`);
      process.exit(1);
    },
  );
}
