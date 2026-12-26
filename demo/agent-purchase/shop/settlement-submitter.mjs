// The company's REAL settlement submitter for Path 2 (x402), step 8 of
// phase 31. It signs an ordinary EIP-1559 transaction with the company's key
// and sends it to Ethereum Sepolia through the company's own node connection
// (sepolia-sending-node.mjs, which this file alone loads). The shop uses it
// through the same two members as the stand-in submitter:
//
//   { address, submit({ to, data, value }) -> transaction hash }
//
// It is deliberately narrow. Before it signs, it refuses anything but one
// settlement of a Path 2 order: a call to the run's token, of value 0, whose
// data is the token's transferWithAuthorization with the signature as bytes
// (read back strictly with the engine's decodeX402SettlementCall) paying the
// run's payee; on Ethereum Sepolia, asked of the node; with a worst-case fee
// (gas limit times the maximum fee per gas) at most the cap; at most a few
// submissions per run; one transaction at a time; with enough of the
// authorisation's window left; and only when the company's account can pay
// the worst-case fee.
//
// A transaction whose broadcast ended with no usable answer is never signed
// or sent again: the submitter reports its hash (known because it is computed
// from the signed bytes), the shop looks for that hash, and the submitter
// refuses every further submission in the run. In the trial of a lost answer
// (--trial-cut-broadcast) a broadcast of which no byte left this Mac is
// reported as "not sent" instead; the submitter then refuses every further
// submission in the run too.
//
// An error answer to the broadcast is not believed on its own word either: a
// node may answer with an error and still have the transaction (for example
// when a provider's load balancer passed the same request on twice). The
// error's words are not read (they differ between node programs, and no
// program's wording is assumed here). The submitter asks the node for the
// transaction by the hash it computed itself, a few times
// (LOOKUPS_AFTER_ERROR), and says in its sentence what the node answered,
// but the outcome is "unknown" whatever the answers are, exactly as for a
// lost answer: the shop looks for the transaction by its hash, and nothing is
// ever signed or sent again. A node's "not known", however often repeated, is
// not taken as proof that the transaction will not be included: another
// server behind the same address may have passed it on (phase 33, slice
// p33-21b; until then three answers of "not known" made the outcome
// "rejected" and the order was refused). What ends the question is the
// authorisation's window: once its validBefore has passed, the token refuses
// the authorisation, so a transaction included later cannot move the
// payment. The run keeps looking for the hash until then, within bounds
// (walletconnect-run.mjs, waitForSettlement, and SETTLEMENT_WAIT in
// agent/walletconnect-options.mjs), and then says how the order ended.
//
// THE KEY. It is read from a file of one line named on the command line,
// never from the environment and never from an argument, and only while it is
// needed: once when the submitter is made (to check the file and the account
// it belongs to) and once for each signature, after which the bytes are
// overwritten with zeros. It is never printed, logged or put in an error;
// only the address derived from it is shown. The rules for the file are in
// readKeyBytes below.
//
// How a raw key becomes a signer: core's evmAccountFromPrivateKey
// (packages/core/src/chains/evm.ts) checks the key with isValidEvmPrivateKey
// and returns a DerivedAccount whose sign() makes the 65-byte recoverable
// signature (r || s || recovery byte) that the engine's signEip1559
// (packages/chains-evm/src/eoa-tx.ts) expects. Both come through engine.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ChainRegistry,
  HdKeyring,
  NodeClient,
  checksum,
  decodeX402SettlementCall,
  evmAccountFromPrivateKey,
  evmKeyProvider,
  formatRfc3339Utc,
  isValidEvmPrivateKey,
  signEip1559,
  toBytes,
} from '../engine.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The repository's root (the demonstration lives in demo/agent-purchase/). */
export const REPOSITORY_ROOT = path.resolve(here, '../../..');

/** Ethereum Sepolia, the only chain this submitter signs for. */
export const SEPOLIA_CHAIN_ID = 11155111n;

const WEI_PER_ETH = 10n ** 18n;

/** The default cap on one settlement's worst-case fee: 0.002 test ETH. */
export const DEFAULT_FEE_CAP_WEI = 2n * 10n ** 15n;
/**
 * The highest cap --fee-cap may set: 0.01 test ETH, five times the default.
 * The company's account is a throwaway that holds "a little test ETH and
 * nothing else" (docs/PERSONAL_AGENT_DEMO.md, section 4.1); a cap above this
 * would let one settlement take most of what such an account holds, and a
 * fee that high would mean the node's figures are wrong, not that the
 * network is busy.
 */
export const MAX_FEE_CAP_WEI = 10n ** 16n;

/**
 * At most this many settlements in one run, and the default. A run makes at
 * most two Path 2 purchases: the scripted brain makes one purchase per path,
 * and the model brain at most --max-purchases, which is at most 2 (run.mjs).
 * So two submissions cover every purchase a run can make, and a third could
 * only come from a fault. --max-settlements 1 makes it stricter.
 */
export const MAX_SETTLEMENTS = 2;

/**
 * The margin added to the node's gas estimate, in per cent. A transaction
 * whose gas limit is too low runs out of gas: it is included, the fee for the
 * gas used is paid, the authorisation stays unused and the order fails. The
 * estimate is the gas needed in the state of the block the node estimated
 * against; the state can change before inclusion (other transactions to the
 * token or to the user's smart account), and the signature check in the
 * user's smart account runs inside the call. Only the gas actually used is
 * charged, so the margin raises the worst case checked against the cap and
 * the balance, not what the settlement costs.
 */
export const GAS_MARGIN_PERCENT = 25n;

/**
 * The least time, in seconds, that must be left in the authorisation's
 * window when the transaction is signed. The token refuses an authorisation
 * whose window has closed when the transaction is included, and the
 * transaction then fails at the token but still costs its fee. Sixty seconds
 * is five of Ethereum's twelve-second slots.
 */
export const MIN_WINDOW_LEFT_SECONDS = 60;

/**
 * How the node is asked, after an error answer to the broadcast, whether it
 * has the transaction (eth_getTransactionByHash with the hash the submitter
 * computed): at most three times, two seconds apart, stopping at the first
 * answer that is not "unknown to me" (null). The answers no longer decide the
 * outcome, which is "unknown" after every error answer (see the file's
 * header); they are reported in the submitter's sentence, so that the
 * presenter can tell a node that reported the transaction from one that said
 * it does not know it. Each lookup has the connection's own time limit. The
 * whole wait is short beside the shop's wait for a receipt, and it delays
 * only a settlement that went wrong.
 */
export const LOOKUPS_AFTER_ERROR = Object.freeze({ attempts: 3, intervalMs: 2000 });

/**
 * The project's one place for keys inside the repository: the git-ignored
 * secrets folder at the repository's root. The commit-time secret scan
 * (scripts/githooks/secret-scan.mjs) refuses any staged file inside it and
 * any value stored in it, so a key file there is the one place inside the
 * repository this submitter accepts. Its name appears only here.
 */
export const SECRETS_FOLDER = '.dev-wallet';

/**
 * Private keys that this repository publishes as test material: the
 * ALLOWED_PRIVATE_KEYS of scripts/githooks/secret-scan.mjs (lower case,
 * without 0x), which a check of this suite compares with the scan's list.
 * Anyone can read them, so anyone could sign with them and spend from their
 * accounts: such a key must never hold the company's fee money.
 */
export const PUBLISHED_TEST_KEYS = Object.freeze([
  // The synthetic session key of packages/chains-evm/test/kernel-permissions.test.ts.
  '0d04b3f51f6e0c7b0ccfb9aef76421285a08cba424e2a684ca1a664da32650a4',
  // The fixed synthetic P-256 key of packages/chains-evm/test/kernel-webauthn.test.ts.
  '263e6b57150b681a561d2970d066a17a1404e5f1a409d3b96c8b1ec1801d6e6e',
]);

/**
 * How many accounts of the public BIP-39 test phrase are refused as the
 * company's account (account indexes 0 to 9, address index 0, the accounts
 * the demonstration's stand-in wallet and the engine's tests use).
 */
const TEST_PHRASE_ACCOUNTS = 10;

/** The label core's evmAccountFromPrivateKey records as the account's "path" (the key comes from no seed). */
const KEY_LABEL = 'demo:agent-purchase company key (from a file, not from a seed)';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

// ---------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------

/** wei as test ETH in decimal, without trailing zeros, e.g. 2000000000000000n -> "0.002". */
export function formatTestEth(wei) {
  const whole = wei / WEI_PER_ETH;
  const fraction = (wei % WEI_PER_ETH).toString().padStart(18, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/**
 * Reads --fee-cap: test ETH in decimal (for example 0.002), above 0 and at
 * most MAX_FEE_CAP_WEI. Answers { ok: true, wei } or { ok: false, reason }.
 */
export function parseFeeCap(text) {
  if (typeof text !== 'string' || !/^\d{1,3}(\.\d{1,18})?$/.test(text)) {
    return { ok: false, reason: '--fee-cap must be an amount of test ETH written as a decimal number, for example 0.002' };
  }
  const [whole, fraction = ''] = text.split('.');
  const wei = BigInt(whole) * WEI_PER_ETH + BigInt(fraction.padEnd(18, '0'));
  if (wei === 0n) return { ok: false, reason: '--fee-cap must be more than 0' };
  if (wei > MAX_FEE_CAP_WEI) {
    return { ok: false, reason: `--fee-cap may be at most ${formatTestEth(MAX_FEE_CAP_WEI)} test ETH (the company's account is meant to hold only a little test ETH)` };
  }
  return { ok: true, wei };
}

/** Reads --max-settlements: 1 or 2. */
export function parseMaxSettlements(text) {
  if (typeof text !== 'string' || !/^\d+$/.test(text) || Number(text) < 1 || Number(text) > MAX_SETTLEMENTS) {
    return { ok: false, reason: `--max-settlements must be a whole number from 1 to ${MAX_SETTLEMENTS} (a run makes at most ${MAX_SETTLEMENTS} Path 2 purchases)` };
  }
  return { ok: true, count: Number(text) };
}

// ---------------------------------------------------------------------------
// The key file
// ---------------------------------------------------------------------------

/** True when `inner` is `outer` or lies inside it. */
function inside(outer, inner) {
  const relative = path.relative(outer, inner);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Where the key file may lie, by its path alone (nothing is read): anywhere
 * outside the repository, or inside the repository's secrets folder
 * (SECRETS_FOLDER at its root). Answers null when the place is allowed, or
 * the sentence that says why not. Both paths should be real paths (links
 * resolved); readKeyBytes passes them so.
 */
export function keyFileLocationProblem(file, repositoryRoot) {
  if (!inside(repositoryRoot, file)) return null;
  const parts = path.relative(repositoryRoot, file).split(path.sep);
  if (parts.length >= 2 && parts[0] === SECRETS_FOLDER) return null;
  return (
    `${file} lies inside the repository, where it could be committed by mistake. Keep the key file outside the repository, ` +
    `or inside the repository's git-ignored secrets folder ${path.join(repositoryRoot, SECRETS_FOLDER)}`
  );
}

function nibble(byte) {
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30;
  if (byte >= 0x61 && byte <= 0x66) return byte - 0x61 + 10;
  if (byte >= 0x41 && byte <= 0x46) return byte - 0x41 + 10;
  return -1;
}

/**
 * Reads the key from the file, by these rules, in this order:
 *  1. the file exists, is a regular file and not a symbolic link (so that
 *     where it really lies can be checked), and belongs to the user running
 *     this program;
 *  2. no one but its owner may read or change it (no permission at all for
 *     the group or for others; chmod 600);
 *  3. it does not lie inside the repository, except in the secrets folder
 *     (keyFileLocationProblem);
 *  4. it holds exactly one line: 0x and 64 hex digits, with at most one line
 *     ending after it.
 * The bytes read from the file are overwritten with zeros before this
 * returns; the caller overwrites the key it gets. No reason ever contains
 * any part of the file's content.
 * Answers { ok: true, key: Uint8Array(32) } or { ok: false, reason }.
 */
function readKeyBytes(file, repositoryRoot) {
  const no = (reason) => ({ ok: false, reason });
  if (typeof file !== 'string' || file.trim() === '') return no('--company-key-file needs a file');
  const resolved = path.resolve(file);
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    return no(`there is no file ${resolved}`);
  }
  if (stat.isSymbolicLink()) return no(`${resolved} is a symbolic link; name the key file itself, so that where it lies can be checked`);
  if (!stat.isFile()) return no(`${resolved} is not a regular file`);
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) return no(`${resolved} belongs to another user of this Mac; the key file must be your own`);
  if ((stat.mode & 0o077) !== 0) {
    return no(
      `${resolved} can be read or changed by other users of this Mac (its permissions are ${(stat.mode & 0o777).toString(8)}). ` +
        `Make it readable by its owner only, then run again: chmod 600 ${resolved}`,
    );
  }
  let real;
  let root;
  try {
    real = fs.realpathSync(resolved);
    root = fs.realpathSync(repositoryRoot);
  } catch {
    return no(`the place of ${resolved} could not be checked`);
  }
  const location = keyFileLocationProblem(real, root) ?? (real === resolved ? null : keyFileLocationProblem(resolved, path.resolve(repositoryRoot)));
  if (location) return no(location);
  if (stat.size > 128) return no(`${resolved} is larger than one key; it must hold exactly one line: 0x and 64 hex digits`);
  const shape = `${resolved} must hold exactly one line: 0x and 64 hex digits (its content is not shown)`;
  const bytes = fs.readFileSync(resolved);
  const key = new Uint8Array(32);
  try {
    let end = bytes.length;
    if (end >= 1 && bytes[end - 1] === 0x0a) end -= 1;
    if (end >= 1 && bytes[end - 1] === 0x0d) end -= 1;
    if (end !== 66 || bytes[0] !== 0x30 || bytes[1] !== 0x78) {
      key.fill(0);
      return no(shape);
    }
    for (let i = 0; i < 32; i += 1) {
      const high = nibble(bytes[2 + 2 * i]);
      const low = nibble(bytes[3 + 2 * i]);
      if (high < 0 || low < 0) {
        key.fill(0);
        return no(shape);
      }
      key[i] = high * 16 + low;
    }
    return { ok: true, key };
  } finally {
    bytes.fill(0);
  }
}

let testPhraseAddresses = null;
/** The addresses of the first accounts of the public BIP-39 test phrase (lower case). */
function publicTestPhraseAddresses() {
  if (testPhraseAddresses) return testPhraseAddresses;
  // The phrase of all-zero entropy, the first English test vector of BIP-39,
  // assembled from its words so that no line holds the whole phrase.
  const phrase = [...Array(11).fill('abandon'), 'about'].join(' ');
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  const keyring = HdKeyring.fromMnemonic(phrase, registry);
  const out = new Set();
  for (let account = 0; account < TEST_PHRASE_ACCOUNTS; account += 1) out.add(keyring.getAccount('eip155:1', account).address.toLowerCase());
  keyring.wipe();
  testPhraseAddresses = out;
  return out;
}

function sameBytesAsHex(bytes, hex) {
  if (hex.length !== bytes.length * 2) return false;
  let same = true;
  for (let i = 0; i < bytes.length; i += 1) same = same && bytes[i] === parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return same;
}

/**
 * Reads the key file, checks every rule and that the key's account is the
 * expected one, and calls `use(account)` with core's DerivedAccount for it.
 * The key is overwritten with zeros when `use` returns or throws. Answers
 * { ok: true, address, value } or { ok: false, reason }.
 */
function withCompanyKey(file, { expectedAddress, repositoryRoot }, use) {
  const read = readKeyBytes(file, repositoryRoot);
  if (!read.ok) return read;
  const { key } = read;
  const shown = path.resolve(file);
  try {
    if (!isValidEvmPrivateKey(key)) return { ok: false, reason: `${shown} does not hold a usable private key (the number is zero, or not below the order of the curve)` };
    if (PUBLISHED_TEST_KEYS.some((hex) => sameBytesAsHex(key, hex))) {
      return {
        ok: false,
        reason: `${shown} holds a private key that this repository publishes as test material (the secret scan's list of allowed keys). Anyone can sign with it and spend from its account, so it must never pay the company's fees`,
      };
    }
    const account = evmAccountFromPrivateKey(key, KEY_LABEL);
    if (publicTestPhraseAddresses().has(account.address.toLowerCase())) {
      return {
        ok: false,
        reason: `${shown} holds the key of ${account.address}, an account of the public BIP-39 test phrase. Anyone can derive that key and spend from its account, so it must never pay the company's fees`,
      };
    }
    if (typeof expectedAddress !== 'string' || !ADDRESS.test(expectedAddress)) return { ok: false, reason: '--company-address must be an address (0x and 40 hex digits)' };
    if (account.address.toLowerCase() !== expectedAddress.toLowerCase()) {
      return {
        ok: false,
        reason: `the key in ${shown} belongs to ${account.address}, not to ${checksum(expectedAddress)} named with --company-address. Nothing was signed`,
      };
    }
    return { ok: true, address: account.address, value: use ? use(account) : undefined };
  } finally {
    key.fill(0);
  }
}

/**
 * Checks the key file and the expected account without keeping the key
 * (run.mjs calls this before anything is contacted, also in a dry run).
 * Answers { ok: true, address } or { ok: false, reason }.
 */
export function checkCompanyKeyFile(file, { expectedAddress, repositoryRoot = REPOSITORY_ROOT }) {
  const checked = withCompanyKey(file, { expectedAddress, repositoryRoot }, null);
  return checked.ok ? { ok: true, address: checked.address } : checked;
}

// ---------------------------------------------------------------------------
// The submitter
// ---------------------------------------------------------------------------

/**
 * An error of the submitter. `settlementOutcome` tells the shop what
 * happened (shop.mjs, acceptAuthorization):
 *  - "refused": nothing was signed or sent;
 *  - "unknown": the transaction was signed and its one broadcast was
 *    attempted, and no usable answer came back (the request may also have
 *    failed before a connection was made: sepolia-sending-node.mjs reads
 *    every failure of fetch as "the connection failed", whether or not a
 *    connection was ever made), or the node answered with an error (whatever
 *    it then answered when asked for the transaction by its hash: a node's
 *    "not known" is not proof that the transaction will not be included);
 *    `transactionHash` is the hash to look for;
 *  - "not sent" (the trial of a lost answer only, --trial-cut-broadcast): the
 *    transaction was signed, but the connection to the node could not be
 *    made, so no byte of it left this Mac (sepolia-sending-node.mjs,
 *    BroadcastNotSent). It is not sent again, and the submitter signs nothing
 *    more in the run; the authorisation was not used.
 */
export class SettlementError extends Error {
  constructor(message, { outcome, transactionHash = null }) {
    super(message);
    this.name = 'SettlementError';
    this.settlementOutcome = outcome;
    if (transactionHash) this.transactionHash = transactionHash;
  }
}

function refused(reason) {
  return new SettlementError(`The company did not submit the settlement: ${reason}. Nothing was signed or sent.`, { outcome: 'refused' });
}

/**
 * Makes the submitter: checks the options and the key file, opens the
 * company's node connection, asks the node which chain it serves and reads
 * the company account's balance. Throws an Error with a sentence when
 * anything is wrong; nothing is signed here.
 *
 * @param {object} options
 * @param {string} options.nodeUrl the node's address (kept inside the connection; never shown)
 * @param {string} options.keyFile the file of one line that holds the company's key
 * @param {string} options.expectedAddress the company account the key must belong to
 * @param {string} options.token the token the run was given
 * @param {string} options.payee the company's payee the run was given
 * @param {bigint} [options.feeCapWei]
 * @param {number} [options.maxSubmissions]
 * @param {() => number} [options.clock] Unix seconds
 * @param {string} [options.repositoryRoot]
 * @param {typeof fetch} [options.fetchImpl] the checks pass a stand-in node
 * @param {number} [options.broadcastTimeoutMs] the checks pass a short one
 * @param {number} [options.nodeTimeoutMs] the time limit of every other request to the node (the connection's own
 *   by default); the checks pass a short one
 * @param {{ attempts: number, intervalMs: number, sleep?: (ms: number) => Promise<void> }} [options.lookupsAfterError]
 *   LOOKUPS_AFTER_ERROR unless a check passes a shorter wait
 * @param {(text: string) => void} [options.onEvent] told of every step
 * @param {Function | null} [options.cutBroadcast] the trial of a lost answer only (--trial-cut-broadcast): the
 *   function of trials/cut-broadcast.mjs, passed on to the node connection, which then really sends the broadcast
 *   and closes the connection when the node begins to answer, without reading the answer (see
 *   sepolia-sending-node.mjs). Null in every other run.
 */
export async function createSettlementSubmitter({
  nodeUrl,
  keyFile,
  expectedAddress,
  token,
  payee,
  feeCapWei = DEFAULT_FEE_CAP_WEI,
  maxSubmissions = MAX_SETTLEMENTS,
  clock = () => Math.floor(Date.now() / 1000),
  repositoryRoot = REPOSITORY_ROOT,
  fetchImpl,
  broadcastTimeoutMs,
  nodeTimeoutMs,
  lookupsAfterError = LOOKUPS_AFTER_ERROR,
  onEvent = () => {},
  cutBroadcast = null,
}) {
  if (!Number.isInteger(lookupsAfterError?.attempts) || lookupsAfterError.attempts < 1 || !Number.isInteger(lookupsAfterError.intervalMs) || lookupsAfterError.intervalMs < 0) {
    throw new Error('The lookups after an error answer need a whole number of attempts (at least 1) and of milliseconds between them.');
  }
  if (typeof feeCapWei !== 'bigint' || feeCapWei <= 0n || feeCapWei > MAX_FEE_CAP_WEI) {
    throw new Error(`The fee cap must be more than 0 and at most ${formatTestEth(MAX_FEE_CAP_WEI)} test ETH.`);
  }
  if (!Number.isInteger(maxSubmissions) || maxSubmissions < 1 || maxSubmissions > MAX_SETTLEMENTS) {
    throw new Error(`The number of settlements must be from 1 to ${MAX_SETTLEMENTS}.`);
  }
  token = checksum(token);
  payee = checksum(payee);
  const key = checkCompanyKeyFile(keyFile, { expectedAddress, repositoryRoot });
  if (!key.ok) throw new Error(`--company-key-file: ${key.reason}.`);
  const address = key.address;

  const { createSendingNode } = await import('./sepolia-sending-node.mjs');
  const node = createSendingNode({
    url: nodeUrl,
    ...(fetchImpl ? { fetchImpl } : {}),
    ...(broadcastTimeoutMs ? { broadcastTimeoutMs } : {}),
    ...(nodeTimeoutMs ? { timeoutMs: nodeTimeoutMs } : {}),
    ...(cutBroadcast ? { cutBroadcast } : {}),
  });
  const sleep = lookupsAfterError.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  /**
   * After an error answer to the broadcast: asks the node for the transaction
   * by its hash, at most lookupsAfterError.attempts times. Answers
   * { known: false, attempts } only when every answer was exactly null (the
   * JSON-RPC answer for a transaction the node does not know); otherwise
   * { known: true, attempts } when the node reported the transaction, or
   * { failed: reason, attempts } when a lookup failed or its answer could not
   * be read. Only reads; nothing is sent again. The answer goes into the
   * submitter's sentence only: the outcome is "unknown" in every case.
   */
  async function lookUpAfterError(hash) {
    for (let attempt = 1; attempt <= lookupsAfterError.attempts; attempt += 1) {
      if (attempt > 1) await sleep(lookupsAfterError.intervalMs);
      let found;
      try {
        found = await node.transport('eth_getTransactionByHash', [hash]);
      } catch (error) {
        return { failed: `asking it for the transaction by its hash failed (${String(error?.message ?? error).replace(/\.$/, '')})`, attempts: attempt };
      }
      if (found === null) continue;
      if (typeof found === 'object' && !Array.isArray(found) && typeof found.hash === 'string' && found.hash.toLowerCase() === hash) {
        return { known: true, attempts: attempt };
      }
      return { failed: 'its answer to the question for the transaction by its hash could not be read', attempts: attempt };
    }
    return { known: false, attempts: lookupsAfterError.attempts };
  }
  const client = new NodeClient(node.transport);
  const wrongChain = await node.checkChain();
  if (wrongChain) throw new Error(wrongChain);
  const balanceAtStart = await client.getBalance(address);

  let submissions = 0;
  let busy = false;
  /** Set after a broadcast whose outcome is unknown: every later submission is refused with it. */
  let stoppedBecause = null;
  /** The last transaction the node accepted, until it is seen included. */
  let lastAccepted = null;
  /** Every transaction signed, in order: what was signed and what became of it. */
  const transactions = [];

  async function submit(call) {
    if (stoppedBecause) throw refused(stoppedBecause);
    if (busy) throw refused('another settlement is being submitted, and this submitter sends one transaction at a time');
    busy = true;
    try {
      // What is submitted: exactly one settlement of a Path 2 order.
      if (submissions >= maxSubmissions) throw refused(`this run has already submitted ${submissions} settlement(s), the most it may (${maxSubmissions})`);
      if (!call || typeof call.to !== 'string' || !ADDRESS.test(call.to) || call.to.toLowerCase() !== token.toLowerCase()) {
        throw refused(`the call is not to the token ${token} this run was given`);
      }
      let value;
      try {
        value = BigInt(call.value ?? 'missing');
      } catch {
        value = null;
      }
      if (value !== 0n) throw refused('the call sends a value; a settlement sends none');
      if (typeof call.data !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(call.data)) throw refused('the call has no data in 0x-hex');
      const data = toBytes(call.data);
      let contents;
      try {
        contents = decodeX402SettlementCall(data);
      } catch (error) {
        throw refused(String(error?.message ?? error).replace(/\.$/, ''));
      }
      const { authorization } = contents;
      if (authorization.to.toLowerCase() !== payee.toLowerCase()) {
        throw refused(`the authorisation pays ${authorization.to}, not the company's payee ${payee}`);
      }
      const now = BigInt(clock());
      if (!(now > BigInt(authorization.validAfter))) throw refused('the authorisation is not valid yet');
      if (now + BigInt(MIN_WINDOW_LEFT_SECONDS) > BigInt(authorization.validBefore)) {
        throw refused(
          `the authorisation's window closes at ${formatRfc3339Utc(Number(authorization.validBefore))}, less than ${MIN_WINDOW_LEFT_SECONDS} seconds from now. ` +
            'A transaction included after that would fail at the token and still cost its fee',
        );
      }
      // One transaction at a time: the last one accepted must be included first.
      if (lastAccepted) {
        const receipt = await node.transport('eth_getTransactionReceipt', [lastAccepted]);
        if (!receipt) throw refused(`the company's previous settlement transaction ${lastAccepted} is not included yet, and this submitter sends one transaction at a time`);
        lastAccepted = null;
      }
      // The chain, again, and then the figures, as the app's send path reads
      // them (app/src/wallet/send.ts, prepareEvmSend): the pending nonce, the
      // node's gas estimate, the fees of NodeClient.suggestFees, the balance.
      let chainId;
      try {
        chainId = await client.chainId();
      } catch (error) {
        throw refused(`the node could not say which chain it serves (${error.message})`);
      }
      if (chainId !== SEPOLIA_CHAIN_ID) throw refused(`the node now serves chain ${chainId}, not Ethereum Sepolia (${SEPOLIA_CHAIN_ID})`);
      let estimate;
      try {
        estimate = await client.estimateGas({ from: address, to: token, value: 0n, data: call.data.toLowerCase() });
      } catch (error) {
        throw refused(`the node's gas estimate for the settlement failed (${error.message})`);
      }
      if (estimate <= 0n) throw refused('the node estimated no gas for the settlement');
      const gasLimit = (estimate * (100n + GAS_MARGIN_PERCENT) + 99n) / 100n;
      let fees;
      let nonce;
      let balance;
      try {
        fees = await client.suggestFees();
        nonce = await client.getTransactionCount(address);
        balance = await client.getBalance(address);
      } catch (error) {
        throw refused(`the node did not give the fee, the nonce or the balance (${error.message})`);
      }
      if (fees.maxPriorityFeePerGas > fees.maxFeePerGas) throw refused('the node suggested a priority fee above the maximum fee');
      const worstCase = gasLimit * fees.maxFeePerGas;
      if (worstCase > feeCapWei) {
        throw refused(
          `its worst-case fee is ${formatTestEth(worstCase)} test ETH (a gas limit of ${gasLimit} at most ${fees.maxFeePerGas} wei per gas), ` +
            `above the cap of ${formatTestEth(feeCapWei)} test ETH`,
        );
      }
      if (balance < worstCase) {
        throw refused(`the company's account ${address} holds ${formatTestEth(balance)} test ETH, less than the worst-case fee of ${formatTestEth(worstCase)} test ETH`);
      }
      const tx = {
        chainId: SEPOLIA_CHAIN_ID,
        nonce,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
        maxFeePerGas: fees.maxFeePerGas,
        gasLimit,
        to: token,
        value: 0n,
        data,
      };
      const signedWith = withCompanyKey(keyFile, { expectedAddress: address, repositoryRoot }, (account) => signEip1559(tx, account));
      if (!signedWith.ok) throw refused(`--company-key-file: ${signedWith.reason}`);
      const signed = signedWith.value;
      const hash = signed.txHash.toLowerCase();
      submissions += 1;
      const record = { hash, nonce, gasLimit, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas, worstCase, outcome: 'sending' };
      transactions.push(record);
      onEvent(
        `Signed settlement transaction ${hash} from ${address}: nonce ${nonce}, gas limit ${gasLimit} (the node's estimate ${estimate} plus ${GAS_MARGIN_PERCENT}%), ` +
          `at most ${fees.maxFeePerGas} wei per gas, so at most ${formatTestEth(worstCase)} test ETH in fees. Handing it to the node at ${node.host}.`,
      );
      // The one broadcast. Nothing below sends it again, whatever happens.
      let answer;
      try {
        answer = await node.transport('eth_sendRawTransaction', [signed.rawHex]);
      } catch (error) {
        if (error?.notSent === true) {
          // The trial of a lost answer only: the connection was never made, so
          // nothing left this Mac. Not an unknown outcome; still never sent again.
          record.outcome = 'not sent';
          stoppedBecause = `the earlier settlement transaction ${hash} was signed but could not be sent, so this run signs and sends nothing more`;
          throw new SettlementError(
            `The company's settlement transaction ${hash} was signed but never left this Mac: ${error.message}. ` +
              'It is not sent again, and the submitter signs and sends nothing more in this run; the authorisation was not used.',
            { outcome: 'not sent', transactionHash: hash },
          );
        }
        if (error?.outcomeUnknown === true && typeof error.cutOutcome === 'string') {
          // The trial of a lost answer: the broadcast was cut on purpose (sepolia-sending-node.mjs).
          record.outcome = 'unknown';
          stoppedBecause = `the outcome of the earlier settlement transaction ${hash} is unknown, so this run signs and sends nothing more`;
          throw new SettlementError(
            `The company's settlement transaction ${hash} was signed, and ${error.message}. ` +
              'So whether the network received it is unknown, and is learned only by looking for its hash. ' +
              'The submitter does not sign or send anything again in this run; the shop looks for this transaction by its hash.',
            { outcome: 'unknown', transactionHash: hash },
          );
        }
        if (error?.outcomeUnknown === true) {
          record.outcome = 'unknown';
          stoppedBecause = `the outcome of the earlier settlement transaction ${hash} is unknown, so this run signs and sends nothing more`;
          throw new SettlementError(
            `The company's settlement transaction ${hash} was signed and its one broadcast was attempted, but ${error.message}, so whether the network received it is unknown. ` +
              'The submitter does not sign or send anything again in this run; the shop looks for this transaction by its hash.',
            { outcome: 'unknown', transactionHash: hash },
          );
        }
        // An error answer. It is never taken as "not sent" (see the file's
        // header): the node is asked whether it has the transaction, for the
        // sentence only, and the outcome is unknown whatever it answers.
        const said = String(error?.message ?? error).replace(/\.$/, '');
        onEvent(
          `The node at ${node.host} answered the broadcast of ${hash} with an error (${said}); asking it for the transaction by its hash. ` +
            'Whatever it answers, an error answer is not taken as "not sent", and nothing is sent again.',
        );
        record.outcome = 'unknown';
        stoppedBecause = `the outcome of the earlier settlement transaction ${hash} is unknown, so this run signs and sends nothing more`;
        let lookup;
        try {
          lookup = await lookUpAfterError(hash);
        } catch {
          lookup = { failed: 'asking it for the transaction by its hash ended unexpectedly' };
        }
        if (lookup.known === false) {
          throw new SettlementError(
            `The node at ${node.host} answered the company's settlement transaction ${hash} with an error (${said}), and, asked for it by its hash ` +
              `${lookup.attempts === 1 ? 'once' : `${lookup.attempts} times`}, it said each time that it does not know it. ` +
              'That is not taken as proof that the transaction will not be included (another server behind the same address may have passed it on), ' +
              `so whether the network received it is unknown until the authorisation's window closes at ${formatRfc3339Utc(Number(authorization.validBefore))}: ` +
              'after that the token refuses the authorisation, and the transaction can no longer pay. ' +
              'The submitter does not sign or send anything again in this run; the shop looks for this transaction by its hash.',
            { outcome: 'unknown', transactionHash: hash },
          );
        }
        throw new SettlementError(
          `The node at ${node.host} answered the company's settlement transaction ${hash} with an error (${said}), but ` +
            (lookup.known ? 'then reported that it has the transaction' : lookup.failed) +
            ', so whether the network received it is unknown. The submitter does not sign or send anything again in this run; the shop looks for this transaction by its hash.',
          { outcome: 'unknown', transactionHash: hash },
        );
      }
      if (typeof answer !== 'string' || answer.toLowerCase() !== hash) {
        record.outcome = 'unknown';
        stoppedBecause = `the outcome of the earlier settlement transaction ${hash} is unknown, so this run signs and sends nothing more`;
        throw new SettlementError(
          `The node at ${node.host} answered the company's settlement transaction ${hash} with something other than its hash, ` +
            'so what it did with it is unknown. The submitter does not sign or send anything again in this run; the shop looks for this transaction by its hash.',
          { outcome: 'unknown', transactionHash: hash },
        );
      }
      record.outcome = 'accepted by the node';
      lastAccepted = hash;
      return hash;
    } finally {
      busy = false;
    }
  }

  return {
    description: `the company's settlement submitter: account ${address} on Ethereum Sepolia, worst-case fee at most ${formatTestEth(feeCapWei)} test ETH, at most ${maxSubmissions} settlement(s) in this run`,
    address,
    token,
    payee,
    feeCapWei,
    maxSubmissions,
    balanceAtStart,
    host: node.host,
    /** How many transactions were signed (each one's single broadcast was then attempted). */
    get submissions() {
      return submissions;
    },
    /** Every transaction signed, with what became of it (copies). */
    get transactions() {
      return transactions.map((t) => ({ ...t }));
    },
    /** The methods sent to the node, in order (no parameters). */
    get methodsSent() {
      return node.sent;
    },
    /** With the trial of a lost answer: how the broadcast ended ({ outcome, reason }, sepolia-sending-node.mjs); null otherwise. */
    get broadcastTrial() {
      return cutBroadcast ? node.cutRecord : null;
    },
    submit,
  };
}
