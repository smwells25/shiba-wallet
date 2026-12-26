#!/usr/bin/env node
/**
 * Recovers the mandates of a mandate account from the chain (phase 34, item 7,
 * slice p34-7a). KEYLESS: it holds no key, signs nothing and sends nothing. It
 * makes only reading calls to two public Ethereum Sepolia nodes and refuses any
 * other chain.
 *
 *   node scripts/prototypes/agent-mandate/recover-mandate.mjs --account 0x... [--from-block N]
 *        [--node-a URL] [--node-b URL] [--page N] [--max-requests N]
 *
 * The question it answers: a user who restores the wallet from the recovery
 * phrase has the owner's key and can work out the mandate account's address,
 * but has no copy of the signed mandate. What can be learnt from the chain?
 *
 * The DelegationManager publishes the whole delegation, signature included, in
 * three events ([MM] src/interfaces/IDelegationManager.sol, read in phase 33
 * and for slice p34-16a; not read again for this slice, see README.md):
 *   RedeemedDelegation(address indexed rootDelegator, address indexed redeemer, Delegation delegation)
 *     for every delegation of a redemption that succeeds;
 *   DisabledDelegation(bytes32 indexed delegationHash, address indexed delegator, address indexed delegate, Delegation delegation)
 *   EnabledDelegation(bytes32 indexed delegationHash, address indexed delegator, address indexed delegate, Delegation delegation)
 *     for the delegator's disable and enable.
 * The program asks BOTH nodes for those logs whose rootDelegator (or delegator)
 * is the account, decodes every delegation with a decoder of its own (and
 * encodes it again with the library's encoder: a decoding that does not give
 * back the same bytes is refused), and for each distinct delegation prints its
 * hash (computed here and confirmed by the DelegationManager's
 * getDelegationHash on both nodes), its terms as far as it knows the
 * enforcers, what it does not recognise, its history, and the present state
 * read on both nodes.
 *
 * WHAT IT CANNOT KNOW. A mandate that was signed and never redeemed, disabled
 * or enabled leaves no trace on the chain. "Nothing found" therefore never
 * means "no mandate exists"; for such a mandate the only ending is to
 * uninstall the executor (and never to install it again, because installing
 * it again makes every earlier signature live again).
 *
 * The scan. eth_getLogs is paged by block range. A node's refusal of a range
 * (too many blocks, too many results, a timeout) halves the range; a refusal
 * that says the node no longer holds that history stops the scan as
 * incomplete; the number of requests is bounded. A scan is reported complete
 * only when both nodes answered every page from the account's first block to
 * the last block scanned, and the first block is shown to be at or before the
 * account's deployment (no code in the block before it, on both nodes). The
 * deployment block is found by a search on eth_getCode, not guessed; a node
 * that no longer serves the account's code at old blocks is named, and then
 * --from-block is required.
 *
 * Exit codes: 0 the scan is complete and the two nodes agree on every log, hash
 * and state read; 1 refused (arguments, chain) or THE NODES DIFFER; 2 stopped
 * by an error; 3 the nodes agree on what they answered but the scan is NOT
 * complete.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADDRESSES,
  ANY_DELEGATE,
  CHAIN_ID,
  DEFAULT_NODE_A,
  DEFAULT_NODE_B,
  ROOT_AUTHORITY,
  SIGNATURES,
  assertSepolia,
  availableAmountCalldata,
  balanceOfCalldata,
  checksum,
  decodeAvailable,
  decodePeriodicAllowance,
  delegationHash,
  disabledCalldata,
  ecdsaOwnerCalldata,
  encodeDelegation,
  formatEth,
  formatUsdc,
  getDelegationHashCalldata,
  hex,
  httpTransport,
  isExecutorInstalledCalldata,
  keccakHex,
  lower,
  periodicAllowanceCalldata,
  sameAddress,
  selectorOf,
  spentCalldata,
  toQuantity,
  unhex,
  word,
} from './mandate-lib.mjs';

// ---------------------------------------------------------------------------
// The events
// ---------------------------------------------------------------------------

/** The Delegation struct as an ABI tuple ([MM] src/utils/Types.sol lines 24 to 42; the same text as SIGNATURES.disableDelegation). */
export const DELEGATION_TUPLE = '(address,address,bytes32,(address,bytes,bytes)[],uint256,bytes)';

/** The three events' signatures; their topics are computed below with keccak256, never written out (the offline check pins them). */
export const EVENT_SIGNATURES = Object.freeze({
  redeemed: `RedeemedDelegation(address,address,${DELEGATION_TUPLE})`,
  disabled: `DisabledDelegation(bytes32,address,address,${DELEGATION_TUPLE})`,
  enabled: `EnabledDelegation(bytes32,address,address,${DELEGATION_TUPLE})`,
});
export const EVENT_TOPICS = Object.freeze(Object.fromEntries(Object.entries(EVENT_SIGNATURES).map(([k, s]) => [k, keccakHex(s)])));
const KIND_BY_TOPIC = new Map(Object.entries(EVENT_TOPICS).map(([k, t]) => [t, k]));

/** ERC-20 Transfer, for the race's check of what a payment moved ([C] FiatTokenV1 emits it; the topic is computed). */
export const TRANSFER_TOPIC = keccakHex('Transfer(address,address,uint256)');

/** The topic form of an address: the address in the low 20 bytes of a word. */
export const addressTopic = (a) => '0x' + word(a);

/** Whether a receipt's (or a simulated call's) logs hold the DisabledDelegation event of the delegation `hash`. */
export const hasDisabledLog = (logs, hash) =>
  (logs ?? []).some((l) => sameAddress(l.address, ADDRESSES.delegationManager) && lower(l.topics?.[0] ?? '') === lower(EVENT_TOPICS.disabled) && lower(l.topics?.[1] ?? '') === lower(hash));
/** Whether logs hold a transfer of exactly `amount` test USDC from `from` to `to`. */
export const hasTransferLog = (logs, from, to, amount) =>
  (logs ?? []).some(
    (l) =>
      sameAddress(l.address, ADDRESSES.usdc) &&
      lower(l.topics?.[0] ?? '') === lower(TRANSFER_TOPIC) &&
      lower(l.topics?.[1] ?? '') === lower(addressTopic(from)) &&
      lower(l.topics?.[2] ?? '') === lower(addressTopic(to)) &&
      /^0x[0-9a-fA-F]{1,64}$/.test(l.data ?? '') &&
      BigInt(l.data) === BigInt(amount),
  );

/**
 * The two log filters for an account: its redemptions (rootDelegator is the
 * first indexed argument) and its disables and enables (the delegator is the
 * second indexed argument, after the hash).
 */
export function logFilters(account) {
  const t = addressTopic(account);
  return [
    { address: ADDRESSES.delegationManager, topics: [EVENT_TOPICS.redeemed, t] },
    { address: ADDRESSES.delegationManager, topics: [[EVENT_TOPICS.disabled, EVENT_TOPICS.enabled], null, t] },
  ];
}

/** True when a log is one that `filter` asks for (address and every topic given). */
export function matchesFilter(log, filter) {
  if (!log || !sameAddress(log.address, filter.address) || !Array.isArray(log.topics)) return false;
  return filter.topics.every((want, i) => {
    if (want === null) return true;
    const got = lower(log.topics[i] ?? '');
    return Array.isArray(want) ? want.some((w) => lower(w) === got) : lower(want) === got;
  });
}

// ---------------------------------------------------------------------------
// The decoder
// ---------------------------------------------------------------------------

export class DecodeError extends Error {}

/** At most this many caveats are decoded from one delegation; more is refused as not recognised. */
export const MAX_CAVEATS = 64;

/**
 * Decodes the unindexed data of the three events, abi.encode(Delegation), into
 * { delegate, delegator, authority, caveats: [{ enforcer, terms, args }], salt,
 * signature }. Every offset and length is checked against the data's length,
 * every address word must have nothing above its 20 bytes, and the result is
 * encoded again with the library's encoder: the data must be exactly that
 * encoding. Throws DecodeError otherwise.
 */
export function decodeDelegationData(data) {
  if (typeof data !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(data)) throw new DecodeError('the data is not a hex string of whole bytes');
  const b = unhex(data);
  const len = b.length;
  const wordAt = (off) => {
    if (!Number.isSafeInteger(off) || off < 0 || off + 32 > len) throw new DecodeError(`a word at byte ${off} lies outside the ${len} bytes of data`);
    return BigInt(hex(b.subarray(off, off + 32)));
  };
  const offsetFrom = (at, base) => {
    const v = wordAt(at);
    if (v > BigInt(len)) throw new DecodeError(`an offset at byte ${at} points past the end of the data`);
    return base + Number(v);
  };
  const addressAt = (off) => {
    const v = wordAt(off);
    if (v >> 160n !== 0n) throw new DecodeError(`an address word at byte ${off} has bits above its 20 bytes`);
    return checksum('0x' + v.toString(16).padStart(40, '0'));
  };
  const bytesAt = (off) => {
    const n = wordAt(off);
    if (n > BigInt(len)) throw new DecodeError(`a length at byte ${off} is longer than the data`);
    const start = off + 32;
    if (start + Number(n) > len) throw new DecodeError(`a byte string at byte ${start} runs past the end of the data`);
    return hex(b.subarray(start, start + Number(n)));
  };
  const t = offsetFrom(0, 0);
  const delegate = addressAt(t);
  const delegator = addressAt(t + 32);
  const authority = '0x' + word(wordAt(t + 64));
  const caveatsAt = offsetFrom(t + 96, t);
  const salt = wordAt(t + 128);
  const signatureAt = offsetFrom(t + 160, t);
  const n = wordAt(caveatsAt);
  if (n > BigInt(MAX_CAVEATS)) throw new DecodeError(`the delegation claims ${n} caveats, more than ${MAX_CAVEATS}`);
  const caveats = [];
  for (let i = 0; i < Number(n); i++) {
    const c = offsetFrom(caveatsAt + 32 + 32 * i, caveatsAt + 32);
    caveats.push({ enforcer: addressAt(c), terms: bytesAt(offsetFrom(c + 32, c)), args: bytesAt(offsetFrom(c + 64, c)) });
  }
  const d = { delegate, delegator, authority, caveats, salt, signature: bytesAt(signatureAt) };
  if (lower(encodeDelegation(d)) !== lower(data)) throw new DecodeError('the data is not the exact encoding of the delegation decoded from it');
  return d;
}

// ---------------------------------------------------------------------------
// What a delegation's terms say
// ---------------------------------------------------------------------------

const ENFORCER_NAMES = new Map([
  [lower(ADDRESSES.periodEnforcer), 'ERC20PeriodTransferEnforcer'],
  [lower(ADDRESSES.totalEnforcer), 'ERC20TransferAmountEnforcer'],
  [lower(ADDRESSES.calldataEnforcer), 'AllowedCalldataEnforcer'],
  [lower(ADDRESSES.timestampEnforcer), 'TimestampEnforcer'],
]);
const TERMS_LENGTH = new Map([
  [lower(ADDRESSES.periodEnforcer), [116]],
  [lower(ADDRESSES.totalEnforcer), [52]],
  [lower(ADDRESSES.timestampEnforcer), [32]],
]);

export const utc = (t) => {
  try {
    return new Date(Number(t) * 1000).toISOString().replace('.000Z', 'Z');
  } catch {
    return 'not a time';
  }
};
const amountText = (token, units) => (sameAddress(token, ADDRESSES.usdc) ? `${formatUsdc(units)} test USDC` : `${units} base units of the token ${token}`);
const bytesLength = (h) => (h.length - 2) / 2;

/**
 * Reads a delegation's caveats against the four enforcers this prototype knows.
 * Returns { terms, lines, flags, notes }: `terms` holds what was recognised
 * ({ token, periodAmount, periodSeconds, start, total, payee, after, before });
 * `lines` one sentence per caveat; `flags` everything NOT recognised or that
 * leaves the delegation wider than a mandate of this prototype, each said
 * plainly; `notes` what is worth knowing but changes nothing.
 */
export function describeDelegation(d, account) {
  const flags = [];
  const notes = [];
  const lines = [];
  const terms = {};
  if (lower(d.authority) !== lower(ROOT_AUTHORITY)) flags.push(`its authority is ${d.authority}, not the root: it was passed on from another delegation, and ending it may not end the one it came from`);
  if (account && !sameAddress(d.delegator, account)) flags.push(`its delegator is ${d.delegator}, not the account ${account}: a delegation passed on by someone the account gave power to; the account cannot disable it, only the delegation above it`);
  if (sameAddress(d.delegate, ANY_DELEGATE)) flags.push('its delegate is the special address that lets ANY address redeem it');
  const seen = new Map();
  for (const [i, c] of d.caveats.entries()) {
    const at = `caveat ${i + 1}`;
    const key = lower(c.enforcer);
    const name = ENFORCER_NAMES.get(key);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (bytesLength(c.args) > 0) notes.push(`${at} carries ${bytesLength(c.args)} bytes of args, which the redeemer supplies and nobody signs`);
    if (!name) {
      flags.push(`${at}: an enforcer this program does not know, ${c.enforcer}, with ${bytesLength(c.terms)} bytes of terms; what it limits is not known here`);
      lines.push(`${at}: unknown enforcer ${c.enforcer} (${bytesLength(c.terms)} bytes of terms)`);
      continue;
    }
    const lengths = TERMS_LENGTH.get(key);
    if (lengths && !lengths.includes(bytesLength(c.terms))) {
      flags.push(`${at}: ${name} with terms of ${bytesLength(c.terms)} bytes, where it takes ${lengths.join(' or ')}; not read`);
      lines.push(`${at}: ${name}, terms of an unexpected length (${bytesLength(c.terms)} bytes)`);
      continue;
    }
    const h = c.terms.slice(2);
    const w = (from) => BigInt('0x' + h.slice(from * 2, from * 2 + 64));
    if (key === lower(ADDRESSES.periodEnforcer)) {
      const token = checksum('0x' + h.slice(0, 40));
      Object.assign(terms, { token, periodAmount: w(20), periodSeconds: w(52), start: w(84) });
      if (!sameAddress(token, ADDRESSES.usdc)) flags.push(`${at}: the token is ${token}, not the test USDC`);
      lines.push(`${at}: ${name}: at most ${amountText(token, w(20))} per ${w(52)} s, counted from ${w(84)} (${utc(w(84))})`);
    } else if (key === lower(ADDRESSES.totalEnforcer)) {
      const token = checksum('0x' + h.slice(0, 40));
      Object.assign(terms, { totalToken: token, total: w(20) });
      if (!sameAddress(token, ADDRESSES.usdc)) flags.push(`${at}: the token is ${token}, not the test USDC`);
      lines.push(`${at}: ${name}: at most ${amountText(token, w(20))} in all`);
    } else if (key === lower(ADDRESSES.calldataEnforcer)) {
      // start offset (32) || expected bytes ([MM] AllowedCalldataEnforcer.sol lines 55 to 59).
      if (bytesLength(c.terms) < 32) {
        flags.push(`${at}: ${name} with ${bytesLength(c.terms)} bytes of terms, fewer than its 32-byte offset; not read`);
        lines.push(`${at}: ${name}, terms too short`);
        continue;
      }
      const offset = w(0);
      const expected = '0x' + h.slice(64);
      const recipient = offset === 4n && bytesLength(expected) === 32 && BigInt(expected) >> 160n === 0n;
      if (recipient) {
        terms.payee = checksum('0x' + expected.slice(-40));
        lines.push(`${at}: ${name}: the call's first argument (a transfer's recipient) must be ${terms.payee}`);
      } else {
        flags.push(`${at}: ${name} fixes ${bytesLength(expected)} bytes at offset ${offset} of the call, not the form "the first argument is this address" that this program reads as the payee`);
        lines.push(`${at}: ${name}: ${bytesLength(expected)} bytes at offset ${offset} must equal ${expected.slice(0, 66)}${expected.length > 66 ? '...' : ''}`);
      }
    } else if (key === lower(ADDRESSES.timestampEnforcer)) {
      const after = BigInt('0x' + h.slice(0, 32));
      const before = BigInt('0x' + h.slice(32, 64));
      Object.assign(terms, { after, before });
      lines.push(`${at}: ${name}: ${after === 0n ? 'no start' : `not before ${after} (${utc(after)})`}; ${before === 0n ? 'NO END TIME' : `usable only before ${before} (${utc(before)})`}`);
      if (before === 0n) flags.push(`${at}: the end time is zero, which the enforcer does not check: the delegation does not end by time`);
    }
  }
  for (const [key, count] of seen) if (count > 1) flags.push(`${count} caveats of ${ENFORCER_NAMES.get(key) ?? key}: how they combine is not read here`);
  if (!seen.has(lower(ADDRESSES.periodEnforcer))) flags.push('nothing here limits the amount per period');
  if (!seen.has(lower(ADDRESSES.totalEnforcer))) flags.push('nothing here limits the total');
  if (!seen.has(lower(ADDRESSES.calldataEnforcer))) flags.push('nothing here fixes the payee');
  if (!seen.has(lower(ADDRESSES.timestampEnforcer))) flags.push('nothing here ends the delegation by time');
  return { terms, lines, flags, notes };
}

/** The signature, described without its bytes: it is a power over the account while the executor is installed. */
export function signatureForm(sig) {
  const n = bytesLength(sig);
  if (n === 0) return 'empty';
  if (n === 86 && sig.slice(0, 4) === '0x01' && sameAddress('0x' + sig.slice(4, 44), ADDRESSES.ecdsaValidator)) return '86 bytes in the account\'s ERC-1271 form (0x01, the ECDSA validator, r, s, v); its bytes are not printed';
  return `${n} bytes, not in the form this prototype signs; its bytes are not printed`;
}

// ---------------------------------------------------------------------------
// The logs: analysis and comparison
// ---------------------------------------------------------------------------

const big = (q) => (q === undefined || q === null ? null : BigInt(q));

/**
 * Groups the logs into distinct delegations, by the hash computed here. Each
 * delegation: { hash, delegation (as first seen), encodings (a set of the
 * exact encodings seen: args and signature may differ between events),
 * events: [{ kind, block, logIndex, tx, redeemer }] in chain order }.
 * `problems` lists every log that could not be used, said plainly; a log that
 * cannot be decoded means the delegations it carries are not known.
 */
export function analyseLogs(logs, account) {
  const byHash = new Map();
  const problems = [];
  for (const log of logs) {
    const where = `block ${big(log.blockNumber) ?? '?'}, log ${big(log.logIndex) ?? '?'}`;
    if (!sameAddress(log.address, ADDRESSES.delegationManager)) {
      problems.push(`a log at ${where} is not from the DelegationManager (${log.address})`);
      continue;
    }
    const kind = KIND_BY_TOPIC.get(lower(log.topics?.[0] ?? ''));
    if (!kind) {
      problems.push(`a log at ${where} has a topic this program does not know`);
      continue;
    }
    if (log.removed === true) problems.push(`the ${kind} log at ${where} is marked removed (a reorganisation)`);
    let d;
    try {
      d = decodeDelegationData(log.data);
    } catch (error) {
      problems.push(`the ${kind} log at ${where} could not be decoded: ${error.message}`);
      continue;
    }
    const h = delegationHash(d);
    let redeemer = null;
    if (kind === 'redeemed') {
      if (log.topics.length !== 3 || !sameAddress('0x' + log.topics[1].slice(-40), account)) {
        problems.push(`the redemption log at ${where} does not name the account as its root delegator`);
        continue;
      }
      redeemer = checksum('0x' + log.topics[2].slice(-40));
    } else {
      if (log.topics.length !== 4 || lower(log.topics[1]) !== lower(h)) {
        problems.push(`the ${kind} log at ${where} names the hash ${log.topics[1]}, but its delegation hashes to ${h}`);
        continue;
      }
      if (!sameAddress('0x' + log.topics[2].slice(-40), d.delegator) || !sameAddress('0x' + log.topics[3].slice(-40), d.delegate)) {
        problems.push(`the ${kind} log at ${where} names another delegator or delegate than its delegation`);
        continue;
      }
      if (!sameAddress(d.delegator, account)) {
        problems.push(`the ${kind} log at ${where} is not the account's own`);
        continue;
      }
    }
    const entry = byHash.get(h) ?? { hash: h, delegation: d, encodings: new Set(), events: [] };
    entry.encodings.add(lower(encodeDelegation(d)));
    entry.events.push({ kind, block: big(log.blockNumber), logIndex: big(log.logIndex), tx: log.transactionHash ?? null, redeemer });
    byHash.set(h, entry);
  }
  const order = (e) => [e.block ?? 0n, e.logIndex ?? 0n];
  const cmp = (x, y) => {
    const [a1, a2] = order(x);
    const [b1, b2] = order(y);
    return a1 === b1 ? (a2 < b2 ? -1 : a2 > b2 ? 1 : 0) : a1 < b1 ? -1 : 1;
  };
  const delegations = [...byHash.values()];
  for (const d of delegations) d.events.sort(cmp);
  delegations.sort((x, y) => cmp(x.events[0], y.events[0]));
  return { delegations, problems };
}

/** How many events of each kind a delegation has. */
export const historyCounts = (entry) => ({
  redeemed: entry.events.filter((e) => e.kind === 'redeemed').length,
  disabled: entry.events.filter((e) => e.kind === 'disabled').length,
  enabled: entry.events.filter((e) => e.kind === 'enabled').length,
});

const logKey = (l) => `${lower(l.blockHash ?? '')}|${lower(l.transactionHash ?? '')}|${big(l.logIndex)}`;
const logContent = (l) => `${lower(l.address)}|${(l.topics ?? []).map(lower).join(',')}|${lower(l.data ?? '')}|${big(l.blockNumber)}|${l.removed === true}`;

/**
 * Compares the logs two nodes answered: the same block hashes, transaction
 * hashes and log indexes, and the same content for each. Returns { same,
 * onlyA, onlyB, changed } (lists of keys).
 */
export function compareLogSets(logsA, logsB) {
  const a = new Map(logsA.map((l) => [logKey(l), logContent(l)]));
  const b = new Map(logsB.map((l) => [logKey(l), logContent(l)]));
  const onlyA = [...a.keys()].filter((k) => !b.has(k));
  const onlyB = [...b.keys()].filter((k) => !a.has(k));
  const changed = [...a.keys()].filter((k) => b.has(k) && a.get(k) !== b.get(k));
  const duplicates = logsA.length !== a.size || logsB.length !== b.size;
  return { same: onlyA.length === 0 && onlyB.length === 0 && changed.length === 0 && !duplicates, onlyA, onlyB, changed, duplicates };
}

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

/** Blocks asked for in one eth_getLogs request at first; a refused range is halved. One of the two public nodes refused 5,000 and 10,000 blocks on 2026-12-26 and accepted 1,000. */
export const LOG_PAGE_BLOCKS = 2000n;
/** At most this many eth_getLogs requests to one node in one scan; beyond it the scan is reported incomplete. */
export const MAX_LOG_REQUESTS = 400;
/** At most this many eth_getCode requests to the two nodes together while the deployment block is looked for. */
export const MAX_CODE_REQUESTS = 200;
/**
 * A refusal whose message says that the node does not hold the history asked for. It is not a range
 * problem, so halving cannot help. Messages seen on 2026-12-26: "pruned history unavailable" (eth_getLogs
 * and eth_getCode on one node), "state not available: historical state ..." (eth_getCode on the same
 * node), and "old data not available due to pruning" (eth_getCode on the other).
 */
export const HISTORY_REFUSAL = /prun|history|historical|not available|unavailable/i;
/**
 * How many times a request refused for its history is asked again before the refusal is believed. On
 * 2026-12-26 one public node answered the same eth_getCode, 129 to 331 blocks back, sometimes with the
 * code and sometimes with "state not available": it is a pool of servers, some of which keep the state of
 * only about the last 128 blocks. A refusal that persists through every attempt stops the search or the
 * scan, which is then reported as not complete.
 */
export const HISTORY_RETRIES = 6;

const errorText = (e) => String(e?.message ?? e).slice(0, 300);

/**
 * Asks one node for the account's logs from `from` to `to`, page by page.
 * Returns { logs, complete, why, requests, notes, scannedTo }: `complete` only
 * when every block of the range was answered; `why` says what stopped it.
 */
export async function scanLogs(rpc, account, from, to, { page = LOG_PAGE_BLOCKS, maxRequests = MAX_LOG_REQUESTS, retries = HISTORY_RETRIES } = {}) {
  const filters = logFilters(account);
  const logs = [];
  const notes = [];
  let requests = 0;
  let historyAttempts = 0;
  let cur = BigInt(from);
  let span = BigInt(page);
  const last = BigInt(to);
  const stop = (why) => ({ logs, complete: false, why, requests, notes, scannedTo: cur - 1n });
  while (cur <= last) {
    const end = cur + span - 1n > last ? last : cur + span - 1n;
    const got = [];
    let failure = null;
    for (const f of filters) {
      if (requests >= maxRequests) return stop(`the limit of ${maxRequests} requests was reached at block ${cur}`);
      requests += 1;
      let answer;
      try {
        answer = await rpc('eth_getLogs', [{ ...f, fromBlock: toQuantity(cur), toBlock: toQuantity(end) }]);
      } catch (error) {
        failure = errorText(error);
        break;
      }
      if (!Array.isArray(answer)) {
        failure = 'the answer is not a list of logs';
        break;
      }
      for (const l of answer) {
        const n = big(l?.blockNumber);
        if (n === null || n < cur || n > end) return stop(`the node answered a log outside the blocks ${cur} to ${end} it was asked for; its answers are not trusted`);
        if (!matchesFilter(l, f)) return stop(`the node answered a log that its filter does not match (block ${n}); its answers are not trusted`);
        got.push(l);
      }
    }
    if (failure !== null) {
      if (HISTORY_REFUSAL.test(failure)) {
        if (historyAttempts < retries) {
          historyAttempts += 1;
          continue;
        }
        return stop(`the node does not serve the logs of blocks ${cur} to ${end} (asked ${historyAttempts + 1} times): "${failure}"`);
      }
      if (end === cur) return stop(`the node refused even the single block ${cur}: "${failure}"`);
      span = (end - cur + 1n) / 2n;
      notes.push(`blocks ${cur} to ${end} refused ("${failure}"); trying ${span} blocks at a time`);
      continue;
    }
    logs.push(...got);
    historyAttempts = 0;
    cur = end + 1n;
    if (span < BigInt(page)) span = span * 2n > BigInt(page) ? BigInt(page) : span * 2n;
  }
  return { logs, complete: true, why: null, requests, notes, scannedTo: last };
}

/**
 * The block in which the account's code first appears, by a search on
 * eth_getCode: backwards from `top` in doubling steps until a block without
 * code, then by halving; the answer is confirmed on both nodes (no code in the
 * block before it, code in it). Returns one of:
 *   { block }                  found and confirmed on both nodes
 *   { notDeployed: true }      no code at `top` on either node
 *   { differs: text }          the two nodes answer differently
 *   { unknown: text }          a node does not serve the code at a block the search needs
 */
export async function findDeploymentBlock(A, B, account, top, { maxRequests = MAX_CODE_REQUESTS, retries = HISTORY_RETRIES } = {}) {
  let requests = 0;
  const has = async (rpc, n, name) => {
    for (let attempt = 0; ; attempt++) {
      if (requests >= maxRequests) throw Object.assign(new Error(`the limit of ${maxRequests} eth_getCode requests was reached`), { limit: true });
      requests += 1;
      let code;
      try {
        code = await rpc('eth_getCode', [account, toQuantity(n)]);
      } catch (error) {
        const text = errorText(error);
        if (HISTORY_REFUSAL.test(text) && attempt < retries) continue;
        throw Object.assign(new Error(`node ${name} does not serve the account's code at block ${n}${attempt > 0 ? ` (asked ${attempt + 1} times)` : ''}: "${text}"`), { node: name });
      }
      if (typeof code !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(code)) throw Object.assign(new Error(`node ${name} answered something that is not code at block ${n}`), { node: name });
      return code !== '0x';
    }
  };
  // The search asks node A, and node B where node A refuses; the block found is then confirmed on both.
  const either = async (n) => {
    try {
      return await has(A, n, 'A');
    } catch (error) {
      if (error.limit) throw error;
      return await has(B, n, 'B');
    }
  };
  try {
    const [a, b] = await Promise.all([has(A, top, 'A'), has(B, top, 'B')]);
    if (a !== b) return { differs: `at block ${top} node A says the account ${a ? 'has' : 'has no'} code and node B says it ${b ? 'has' : 'has no'} code`, requests };
    if (!a) return { notDeployed: true, requests };
    let hi = BigInt(top);
    let lo = null;
    let step = 1n;
    while (lo === null) {
      const probe = hi - step < 0n ? 0n : hi - step;
      if (probe === hi) {
        lo = -1n; // code at block 0
        break;
      }
      if (await either(probe)) {
        hi = probe;
        if (probe === 0n) lo = -1n;
        step *= 2n;
      } else {
        lo = probe;
      }
    }
    while (hi - lo > 1n) {
      const mid = (hi + lo) / 2n;
      if (await either(mid)) hi = mid;
      else lo = mid;
    }
    // Confirmed on both nodes: no code in the block before, code in the block itself.
    for (const [rpc, name] of [[A, 'A'], [B, 'B']]) {
      const before = hi > 0n ? await has(rpc, hi - 1n, name) : false;
      const at = await has(rpc, hi, name);
      if (before || !at) return { differs: `the search finds the account's code first in block ${hi}, but node ${name} says ${before ? `it has code in block ${hi - 1n}` : `it has none in block ${hi}`}`, requests };
    }
    return { block: hi, requests };
  } catch (error) {
    return { unknown: `${error.message}; the account's deployment cannot be found and confirmed on both nodes from here: give --from-block`, requests };
  }
}

// ---------------------------------------------------------------------------
// The whole recovery
// ---------------------------------------------------------------------------

/** The reads of the account's present state, at one block. */
function accountReads(account) {
  return [
    { key: 'executor', label: 'executor (the DelegationManager) installed', to: account, data: isExecutorInstalledCalldata(), decode: (r) => BigInt(r) === 1n },
    { key: 'owner', label: 'account owner (ECDSA validator)', to: ADDRESSES.ecdsaValidator, data: ecdsaOwnerCalldata(account), decode: (r) => checksum('0x' + r.slice(-40)) },
    { key: 'usdc', label: 'test USDC held by the account', to: ADDRESSES.usdc, data: balanceOfCalldata(account), decode: (r) => BigInt(r) },
    { key: 'paused', label: 'DelegationManager paused', to: ADDRESSES.delegationManager, data: selectorOf(SIGNATURES.paused), decode: (r) => BigInt(r) === 1n },
  ];
}

/** The answer of a read that returns `n` words, refused (and then shown as not decodable) when it is not exactly that long. */
function exactWords(r, n) {
  if (typeof r !== 'string' || !/^0x[0-9a-fA-F]*$/.test(r) || r.length !== 2 + 64 * n) throw new Error(`expected ${n} words`);
  return r;
}

/** The reads of one delegation's present state, by its hash. */
function delegationReads(hash, description, delegation) {
  const reads = [
    { key: 'disabled', label: 'disabled', to: ADDRESSES.delegationManager, data: disabledCalldata(hash), decode: (r) => BigInt(r) === 1n },
    { key: 'spent', label: 'spent in all (ERC20TransferAmountEnforcer)', to: ADDRESSES.totalEnforcer, data: spentCalldata(hash), decode: (r) => BigInt(r) },
    { key: 'period', label: 'period state (ERC20PeriodTransferEnforcer)', to: ADDRESSES.periodEnforcer, data: periodicAllowanceCalldata(hash), decode: (r) => decodePeriodicAllowance(exactWords(r, 5)) },
  ];
  const periodCaveat = delegation.caveats.find((c) => sameAddress(c.enforcer, ADDRESSES.periodEnforcer) && bytesLength(c.terms) === 116);
  if (periodCaveat && description.terms.periodSeconds) {
    reads.push({ key: 'available', label: 'available in the present period', to: ADDRESSES.periodEnforcer, data: availableAmountCalldata(hash, periodCaveat.terms), decode: (r) => decodeAvailable(exactWords(r, 3)) });
  }
  return reads;
}

/** How many times a read that failed is asked again (a public node sometimes fails one request among many; a failure is never taken as an answer). */
export const READ_RETRIES = 2;

/** One request, asked again up to READ_RETRIES times when it fails; returns { raw } or { error }. */
async function askWithRetries(rpc, method, params) {
  let last;
  for (let attempt = 0; attempt <= READ_RETRIES; attempt++) {
    try {
      return { raw: await rpc(method, params) };
    } catch (error) {
      last = errorText(error);
    }
  }
  return { error: last };
}
const callWithRetries = (rpc, call, tag) => askWithRetries(rpc, 'eth_call', [call, tag]);

/** Makes each read on both nodes at `tag`; returns { values, agree, differing }. A read that fails is kept as its error, and counts as a difference. */
async function readBoth(A, B, reads, tag) {
  const values = {};
  const differing = [];
  for (const r of reads) {
    const [a, b] = await Promise.all([A, B].map((rpc) => callWithRetries(rpc, { to: r.to, data: r.data }, tag)));
    if (a.error || b.error || a.raw !== b.raw) {
      const shown = (x) => (x.error ? `error "${x.error}"` : String(x.raw).slice(0, 74));
      differing.push(`${r.label} (node A ${shown(a)}; node B ${shown(b)})`);
    }
    let value;
    try {
      value = a.error ? `error: ${a.error}` : r.decode(a.raw);
    } catch {
      value = `not decodable: ${String(a.raw).slice(0, 80)}`;
    }
    values[r.key] = value;
  }
  return { values, agree: differing.length === 0, differing };
}

/**
 * Recovers what the chain says about the account's mandates. Options:
 * { account, fromBlock (optional), page, maxRequests }. Returns a plain
 * object; printRecovery() says it in sentences. Throws only on an error of
 * the transport that is not a refusal (for example the latest block).
 */
export async function recoverMandates(A, B, { account, fromBlock = null, page = LOG_PAGE_BLOCKS, maxRequests = MAX_LOG_REQUESTS, maxCodeRequests = MAX_CODE_REQUESTS }) {
  const acct = checksum(account);
  const result = { account: acct, problems: [], differences: [], delegations: [], complete: false, agree: false };
  // The last block both nodes have, pinned by number; its hash must be the same on both.
  const [la, lb] = await Promise.all([A('eth_getBlockByNumber', ['latest', false]), B('eth_getBlockByNumber', ['latest', false])]);
  const top = BigInt(la.number) < BigInt(lb.number) ? BigInt(la.number) : BigInt(lb.number);
  const tag = toQuantity(top);
  const [ba, bb] = await Promise.all([A('eth_getBlockByNumber', [tag, false]), B('eth_getBlockByNumber', [tag, false])]);
  result.top = top;
  result.topTime = BigInt(ba.timestamp);
  result.topHash = ba.hash;
  if (lower(ba.hash) !== lower(bb.hash)) result.differences.push(`the two nodes have different blocks at height ${top} (${ba.hash} and ${bb.hash})`);

  // Where the scan starts, and whether that start reaches the deployment.
  if (fromBlock === null) {
    const dep = await findDeploymentBlock(A, B, acct, top, { maxRequests: maxCodeRequests });
    result.codeRequests = dep.requests;
    if (dep.notDeployed) {
      result.notDeployed = true;
      result.from = null;
      result.coverage = 'the account has no code: nothing can have been redeemed or ended';
      result.complete = true;
      result.agree = result.differences.length === 0;
      return result;
    }
    if (dep.differs) {
      result.differences.push(dep.differs);
      return result;
    }
    if (dep.unknown) {
      result.refusal = dep.unknown;
      return result;
    }
    result.from = dep.block;
    result.deployedAt = dep.block;
    result.reaches = true;
    result.coverage = `from block ${dep.block}, the first with the account's code on both nodes`;
  } else {
    result.from = BigInt(fromBlock);
    if (result.from > top) {
      result.refusal = `--from-block ${result.from} is above the last block both nodes have (${top})`;
      return result;
    }
    if (result.from === 0n) {
      result.reaches = true;
      result.coverage = 'from block 0';
    } else {
      const before = toQuantity(result.from - 1n);
      const ask = async (rpc) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return { code: await rpc('eth_getCode', [acct, before]) };
          } catch (error) {
            const text = errorText(error);
            if (!(HISTORY_REFUSAL.test(text) && attempt < HISTORY_RETRIES)) return { error: text };
          }
        }
      };
      const answers = await Promise.all([ask(A), ask(B)]);
      if (answers.some((x) => x.error)) {
        result.reaches = false;
        result.coverage = `from block ${result.from}; whether the account had code before it is NOT KNOWN (${answers.map((x, i) => (x.error ? `node ${'AB'[i]}: "${x.error}"` : null)).filter(Boolean).join('; ')})`;
      } else if (answers.some((x) => x.code !== '0x')) {
        result.reaches = false;
        result.coverage = `from block ${result.from}; THE ACCOUNT ALREADY HAD CODE IN BLOCK ${result.from - 1n}, so earlier logs are not looked at`;
        if (answers[0].code !== answers[1].code) result.differences.push(`the two nodes answer different code for the account at block ${result.from - 1n}`);
      } else {
        result.reaches = true;
        result.coverage = `from block ${result.from}; the account had no code in block ${result.from - 1n} on either node`;
      }
    }
  }

  // The scan, on both nodes.
  const [sa, sb] = await Promise.all([scanLogs(A, acct, result.from, top, { page, maxRequests }), scanLogs(B, acct, result.from, top, { page, maxRequests })]);
  result.scanA = { complete: sa.complete, why: sa.why, requests: sa.requests, notes: sa.notes, logs: sa.logs.length, scannedTo: sa.scannedTo };
  result.scanB = { complete: sb.complete, why: sb.why, requests: sb.requests, notes: sb.notes, logs: sb.logs.length, scannedTo: sb.scannedTo };
  const cmp = compareLogSets(sa.logs, sb.logs);
  result.logsCompared = cmp;
  if (!cmp.same) {
    // A log that one node lacks only because that node's scan stopped below the log's block is a gap
    // (the scan is then incomplete), not a disagreement; every other difference is one.
    const inA = new Map(sa.logs.map((l) => [logKey(l), l]));
    const inB = new Map(sb.logs.map((l) => [logKey(l), l]));
    const realOnlyA = cmp.onlyA.filter((k) => sb.complete || big(inA.get(k).blockNumber) <= sb.scannedTo);
    const realOnlyB = cmp.onlyB.filter((k) => sa.complete || big(inB.get(k).blockNumber) <= sa.scannedTo);
    if (realOnlyA.length || realOnlyB.length || cmp.changed.length || cmp.duplicates) {
      result.differences.push(`the two nodes answered different logs: ${realOnlyA.length} only on node A, ${realOnlyB.length} only on node B, ${cmp.changed.length} with different content${cmp.duplicates ? ', and a log answered twice' : ''}`);
    }
  }
  // The analysis uses the logs both nodes answered (node A's where the two are the same).
  const common = sa.logs.filter((l) => sb.logs.some((m) => logKey(m) === logKey(l) && logContent(m) === logContent(l)));
  const analysis = analyseLogs(common, acct);
  result.problems.push(...analysis.problems);

  // Each delegation: its hash confirmed on both nodes, its terms, its present state.
  for (const entry of analysis.delegations) {
    const description = describeDelegation(entry.delegation, acct);
    const call = getDelegationHashCalldata(entry.delegation);
    const confirm = (await Promise.all([A, B].map((rpc) => callWithRetries(rpc, { to: ADDRESSES.delegationManager, data: call }, tag)))).map((x) => (x.error ? `error: ${x.error}` : x.raw));
    const confirmed = confirm.map((x) => lower(x) === lower(entry.hash));
    if (!confirmed[0] || !confirmed[1]) result.differences.push(`the hash computed here for a recovered delegation (${entry.hash}) is not what getDelegationHash answers (node A ${confirm[0]}, node B ${confirm[1]})`);
    const state = await readBoth(A, B, delegationReads(entry.hash, description, entry.delegation), tag);
    if (!state.agree) result.differences.push(`the two nodes answer differently about the delegation ${entry.hash}: ${state.differing.join(', ')}`);
    result.delegations.push({ ...entry, description, confirmed, state: state.values, counts: historyCounts(entry) });
  }
  const acctState = await readBoth(A, B, accountReads(acct), tag);
  result.accountState = acctState.values;
  if (!acctState.agree) result.differences.push(`the two nodes answer differently about the account: ${acctState.differing.join(', ')}`);
  const [ethA, ethB] = await Promise.all([A, B].map((rpc) => askWithRetries(rpc, 'eth_getBalance', [acct, tag])));
  result.accountState.eth = ethA.error ? `error: ${ethA.error}` : BigInt(ethA.raw);
  if (ethA.error || ethB.error || ethA.raw !== ethB.raw) result.differences.push(`the two nodes answer differently about the account's test ETH (node A ${ethA.error ? `error "${ethA.error}"` : ethA.raw}; node B ${ethB.error ? `error "${ethB.error}"` : ethB.raw})`);

  result.complete = sa.complete && sb.complete && result.reaches === true && analysis.problems.length === 0;
  result.agree = result.differences.length === 0;
  return result;
}

/** The sentence that must accompany every recovery. */
export const CANNOT_KNOW =
  'WHAT THIS CANNOT SHOW: a mandate that was signed and never redeemed, disabled or enabled leaves no trace on the chain, so "nothing found" never means "no mandate exists". For such a mandate the only ending is to uninstall the executor, and never to install it again: installing it again makes every earlier signature live again.';

const yes = (v) => (v === true ? 'yes' : v === false ? 'no' : String(v));

/** Says a recovery in sentences. */
export function printRecovery(r, say) {
  say(`Mandate account ${r.account}; read on both nodes up to block ${r.top ?? '?'}${r.topTime ? ` (time ${r.topTime}, ${utc(r.topTime)})` : ''}.`);
  if (r.refusal) {
    say(`NOT SCANNED: ${r.refusal}`);
  } else if (r.notDeployed) {
    say(`The account has no code at block ${r.top} on either node: it was never deployed, so no mandate of it can have been redeemed, disabled or enabled. A mandate signed for it would move nothing until the account is deployed and the executor installed.`);
  } else if (r.from !== undefined && r.from !== null) {
    say(`Scanned ${r.coverage}, to block ${r.top}.`);
    for (const [name, s] of [['A', r.scanA], ['B', r.scanB]]) {
      if (!s) continue;
      say(`  node ${name}: ${s.complete ? 'every block answered' : `INCOMPLETE, answered up to block ${s.scannedTo}: ${s.why}`}; ${s.logs} log(s); ${s.requests} request(s)${s.notes.length ? `; ${s.notes.join('; ')}` : ''}`);
    }
  }
  for (const p of r.problems) say(`  NOT USED: ${p}`);
  if (r.delegations.length === 0 && !r.refusal) say('No delegation of this account was found in the logs scanned.');
  for (const [i, e] of r.delegations.entries()) {
    const d = e.delegation;
    const c = e.counts;
    say('');
    say(`Delegation ${i + 1} of ${r.delegations.length}: hash ${e.hash}`);
    say(`  the DelegationManager's getDelegationHash gives the same hash: node A ${yes(e.confirmed[0])}, node B ${yes(e.confirmed[1])}`);
    say(`  delegator ${d.delegator}${sameAddress(d.delegator, r.account) ? ' (the account)' : ''}; delegate ${d.delegate}; authority ${lower(d.authority) === lower(ROOT_AUTHORITY) ? 'the root (given by the account itself, not passed on)' : d.authority}; salt ${d.salt}`);
    say(`  signature: ${signatureForm(d.signature)}${e.encodings.size > 1 ? `; seen in ${e.encodings.size} different encodings (args or signature differ between events)` : ''}`);
    for (const line of e.description.lines) say(`  ${line}`);
    say(`  not recognised: ${e.description.flags.length === 0 ? 'nothing' : ''}`);
    for (const f of e.description.flags) say(`    - ${f}`);
    for (const n of e.description.notes) say(`  note: ${n}`);
    say(`  history: redeemed ${c.redeemed} time(s), disabled ${c.disabled} time(s), enabled ${c.enabled} time(s)`);
    for (const ev of e.events) say(`    ${ev.kind} in block ${ev.block}, log ${ev.logIndex}, transaction ${ev.tx}${ev.redeemer ? `, redeemed by ${ev.redeemer}` : ''}`);
    const s = e.state;
    const t = e.description.terms;
    say(`  now (block ${r.top}): disabled ${yes(s.disabled)}; spent in all ${typeof s.spent === 'bigint' ? `${formatUsdc(s.spent)} test USDC` : s.spent}`);
    if (s.period && typeof s.period === 'object') say(`  period: last period with a transfer ${s.period.lastTransferPeriod}, ${formatUsdc(s.period.transferredInCurrentPeriod)} test USDC in it`);
    else if (s.period !== undefined) say(`  period: ${s.period}`);
    if (s.available && typeof s.available === 'object') say(`  available in the present period (${s.available.currentPeriod}): ${formatUsdc(s.available.availableAmount)} test USDC`);
    else if (s.available !== undefined) say(`  available in the present period: ${s.available}`);
    if (t.before) say(`  end time ${t.before} (${utc(t.before)}): ${r.topTime >= t.before ? 'PASSED at block ' + r.top : 'not passed yet'}`);
  }
  if (r.accountState) {
    const a = r.accountState;
    say('');
    say(`The account now: executor installed ${yes(a.executor)}; owner ${a.owner}; ${typeof a.usdc === 'bigint' ? formatUsdc(a.usdc) : a.usdc} test USDC; ${typeof a.eth === 'bigint' ? formatEth(a.eth) : a.eth} test ETH; DelegationManager paused ${yes(a.paused)}.`);
  }
  say('');
  say(CANNOT_KNOW);
  for (const d of r.differences) say(`THE NODES DIFFER: ${d}`);
  if (r.differences.length === 0 && !r.refusal) say(r.complete ? 'RESULT: the scan is complete and the two nodes agree on every log, hash and read.' : 'RESULT: the two nodes agree on what they answered, BUT THE SCAN IS NOT COMPLETE: other delegations may have left logs that were not read.');
  else if (r.refusal) say('RESULT: not scanned.');
  else say('RESULT: the two nodes differ; nothing here is to be relied on.');
}

/** The exit code for a recovery: 0 complete and agreeing, 1 differing, 3 incomplete or not scanned. */
export const exitCodeOf = (r) => (r.differences.length > 0 ? 1 : r.refusal || !r.complete ? 3 : 0);

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

export class Refusal extends Error {}

export function parseArgs(argv) {
  const o = { nodeA: DEFAULT_NODE_A, nodeB: DEFAULT_NODE_B, fromBlock: null, page: LOG_PAGE_BLOCKS, maxRequests: MAX_LOG_REQUESTS };
  const value = (i, name) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Refusal(`${name} needs a value`);
    return v;
  };
  const whole = (v, name, max) => {
    if (!/^\d{1,12}$/.test(v) || (max !== undefined && BigInt(v) > max)) throw new Refusal(`${name} must be a whole number${max !== undefined ? ` up to ${max}` : ''}`);
    return BigInt(v);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--account': o.account = value(i, a); i++; break;
      case '--from-block': o.fromBlock = whole(value(i, a), a); i++; break;
      case '--node-a': o.nodeA = value(i, a); i++; break;
      case '--node-b': o.nodeB = value(i, a); i++; break;
      case '--page': o.page = whole(value(i, a), a, 10_000n); i++; if (o.page === 0n) throw new Refusal('--page must be at least 1'); break;
      case '--max-requests': o.maxRequests = Number(whole(value(i, a), a, 10_000n)); i++; break;
      case '--help': o.help = true; break;
      default: throw new Refusal(`unknown option ${a}`);
    }
  }
  if (!o.help && (o.account === undefined || !/^0x[0-9a-fA-F]{40}$/.test(o.account))) throw new Refusal('name the mandate account with --account 0x... (40 hex digits)');
  return o;
}

const USAGE = 'usage: recover-mandate.mjs --account 0x... [--from-block N] [--node-a URL] [--node-b URL] [--page N] [--max-requests N]';

/** Runs the command. deps (for the offline check): out(line), transportFor(url). Returns the exit code. */
export async function main(argv, deps = {}) {
  const say = (line = '') => (deps.out ?? ((l) => console.log(l)))(String(line));
  const transportFor = deps.transportFor ?? ((url) => httpTransport(url));
  try {
    const o = parseArgs(argv);
    if (o.help) {
      say(USAGE);
      return 0;
    }
    const A = transportFor(o.nodeA, { allowSend: false });
    const B = transportFor(o.nodeB, { allowSend: false });
    if (A.host === B.host) throw new Refusal('node A and node B must be two different nodes: every log is read on both');
    for (const node of [A, B]) {
      try {
        await assertSepolia(node);
      } catch (error) {
        throw new Refusal(error.message);
      }
    }
    say(`Mandate recovery (phase 34, slice p34-7a). Keyless: nothing is signed or sent. Chain: Ethereum Sepolia (${CHAIN_ID}). Node A: ${A.host}. Node B: ${B.host}.`);
    const r = await recoverMandates(A, B, { account: o.account, fromBlock: o.fromBlock, page: o.page, maxRequests: o.maxRequests });
    printRecovery(r, say);
    return exitCodeOf(r);
  } catch (error) {
    if (error instanceof Refusal) {
      say(`REFUSED: ${error.message}`);
      return 1;
    }
    say(`STOPPED: ${errorText(error)}`);
    return 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
