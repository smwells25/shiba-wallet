/**
 * Was a regular transaction included? The one rule the wallet uses to decide
 * it, and the one wait built on it.
 *
 * THE RULE. The receipt decides when the endpoint returns one. Some
 * endpoints answer a null receipt for a transaction they list as included
 * (one backend of the Sepolia default endpoint does; a public Sepolia node
 * did it for transactions about 32,000 blocks old), so when the receipt is
 * null, a transaction that eth_getTransactionByHash lists with a block
 * number counts as included too, its success then unknown. A transaction the
 * endpoint does not know, or lists without a block, is not included. A read
 * that fails throws, so a caller can tell "the endpoint does not know" from
 * "the endpoint did not answer". A caller that needs the outcome of an
 * inclusion without a receipt decides it from the chain's state, never from
 * the lookup alone: a reverted transaction is included too.
 *
 * Every function here answers in terms that do not name a chain family
 * (included with its block and success or unknown, waiting, not found), so
 * that the answer can later become a family's transaction-status method
 * without a change to its callers.
 *
 * THE WAIT (waitForInclusion). One poller with one set of defaults
 * (INCLUSION_TIMEOUT_MS, INCLUSION_POLL_MS). Each caller passes the values
 * it has always used and says what a failed read means for it. The deadline
 * is measured once, from the start (or is the caller's own, `notAfter`,
 * when that is earlier), and is returned with the answer, so that a caller
 * passes what is left of it on to the reads it makes after the inclusion.
 *
 * Free of React Native imports and of any package, so the check scripts load
 * it under plain Node (explicit .ts specifiers elsewhere for the same reason).
 */

import { ethGetTransactionByHash, ethGetTransactionReceipt } from './node-reads.ts';

/** A JSON-RPC transport as the wallet's readers use it. */
export type InclusionTransport = (method: string, params: unknown[]) => Promise<unknown>;

/** Read-only chain access the resolution needs (a JSON-RPC transport satisfies it through nodeReader). */
export interface ChainReader {
  /** eth_getTransactionReceipt: null while not included. */
  receipt(hash: string): Promise<{ blockNumber: bigint; success: boolean } | null>;
  /** eth_getTransactionByHash: null when the endpoint does not know it; blockNumber null while pending. */
  transaction(hash: string): Promise<{ blockNumber: bigint | null } | null>;
  /** eth_getTransactionCount(address, tag). */
  nonce(address: string, tag: 'latest' | 'pending'): Promise<bigint>;
}

/** A hex quantity of a node's answer; anything else is a malformed answer. */
function quantity(v: unknown, what: string): bigint {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]+$/.test(v)) throw new Error(`Malformed ${what} from the endpoint.`);
  return BigInt(v);
}

/** A receipt as the wallet reads it, with the endpoint's answer kept for the callers that read its logs. */
export interface TransactionReceiptRead {
  blockNumber: bigint;
  /** The receipt's status is 0x1. */
  success: boolean;
  /** The receipt object exactly as the endpoint sent it. */
  raw: Record<string, unknown>;
}

/**
 * eth_getTransactionReceipt, read by the one rule: null (or no answer) is no
 * receipt; an answer that is not an object is malformed and throws; a
 * receipt without a block number (a node that lists a waiting transaction's
 * receipt) is no receipt; a block number that is not a hex quantity throws.
 */
export async function readTransactionReceipt(transport: InclusionTransport, hash: string): Promise<TransactionReceiptRead | null> {
  const r = await ethGetTransactionReceipt(transport, hash);
  if (r === null || r === undefined) return null;
  if (typeof r !== 'object') throw new Error('Malformed receipt from the endpoint.');
  if (r.blockNumber === null || r.blockNumber === undefined) return null;
  return { blockNumber: quantity(r.blockNumber, 'receipt block number'), success: r.status === '0x1', raw: r };
}

/** A ChainReader over a JSON-RPC transport. Malformed answers throw. */
export function nodeReader(transport: InclusionTransport): ChainReader {
  return {
    async receipt(hash) {
      const r = await readTransactionReceipt(transport, hash);
      return r === null ? null : { blockNumber: r.blockNumber, success: r.success };
    },
    async transaction(hash) {
      const t = await ethGetTransactionByHash(transport, hash);
      if (t === null || t === undefined) return null;
      if (typeof t !== 'object') throw new Error('Malformed transaction from the endpoint.');
      return { blockNumber: t.blockNumber === null || t.blockNumber === undefined ? null : quantity(t.blockNumber, 'block number') };
    },
    async nonce(address, tag) {
      return quantity(await transport('eth_getTransactionCount', [address, tag]), 'nonce');
    },
  };
}

/** What the rule found, before a caller's shape is put on it. */
type RuleAnswer<R> = { kind: 'receipt'; receipt: R } | { kind: 'listed'; blockNumber: bigint } | { kind: 'waiting' } | { kind: 'not-found' };

/** The rule itself: the receipt first; only without one, the lookup. */
async function applyRule<R>(
  receipt: () => Promise<R | null>,
  lookup: () => Promise<{ blockNumber: bigint | null } | null>,
): Promise<RuleAnswer<R>> {
  const r = await receipt();
  if (r) return { kind: 'receipt', receipt: r };
  const listed = await lookup();
  if (listed === null) return { kind: 'not-found' };
  return listed.blockNumber === null ? { kind: 'waiting' } : { kind: 'listed', blockNumber: listed.blockNumber };
}

/**
 * Whether one endpoint shows a transaction as included, and with what
 * outcome (the rule at the top of this file). Null when neither read shows
 * it in a block: the endpoint does not know it, or lists it as still
 * waiting. A read that fails throws.
 */
export async function transactionInclusion(
  reader: Pick<ChainReader, 'receipt' | 'transaction'>,
  hash: string,
): Promise<{ blockNumber: bigint; success: boolean | null } | null> {
  const found = await applyRule(() => reader.receipt(hash), () => reader.transaction(hash));
  if (found.kind === 'receipt') return found.receipt;
  return found.kind === 'listed' ? { blockNumber: found.blockNumber, success: null } : null;
}

/** One transaction's inclusion as one endpoint shows it. */
export type Inclusion =
  /** In a block, with its receipt: `success` is the receipt's status, `receipt` the endpoint's answer. */
  | { state: 'included'; blockNumber: bigint; success: boolean; receipt: Record<string, unknown> }
  /** Listed in a block by eth_getTransactionByHash while the receipt is null: the outcome is not known. */
  | { state: 'included'; blockNumber: bigint; success: null; receipt: null }
  /** Listed without a block: still waiting. */
  | { state: 'waiting' }
  /** The endpoint does not know it. */
  | { state: 'not-found' };

/** An inclusion whose outcome is not known: in a block, no receipt. */
export type InclusionWithoutReceipt = Extract<Inclusion, { success: null }>;

/**
 * Reads one transaction's inclusion over a transport by the rule. A read
 * that fails throws (the receipt's failure before any lookup is asked).
 */
export async function readInclusion(transport: InclusionTransport, hash: string): Promise<Inclusion> {
  const lookup = nodeReader(transport).transaction;
  return inclusionOf(await applyRule(() => readTransactionReceipt(transport, hash), () => lookup(hash)));
}

/** The rule's finding in the shape of Inclusion. */
function inclusionOf(found: RuleAnswer<TransactionReceiptRead>): Inclusion {
  switch (found.kind) {
    case 'receipt':
      return { state: 'included', blockNumber: found.receipt.blockNumber, success: found.receipt.success, receipt: found.receipt.raw };
    case 'listed':
      return { state: 'included', blockNumber: found.blockNumber, success: null, receipt: null };
    default:
      return { state: found.kind };
  }
}

/** The wait's defaults: two minutes, one read every four seconds (a third of a Sepolia slot). */
export const INCLUSION_TIMEOUT_MS = 120_000;
export const INCLUSION_POLL_MS = 4_000;

export interface InclusionWaitOptions {
  /** How long to wait, from the start (default INCLUSION_TIMEOUT_MS). */
  timeoutMs?: number;
  /** The pause between two rounds of reads (default INCLUSION_POLL_MS). */
  pollMs?: number;
  /** The caller's own overall deadline (a Date.now() time); the wait ends at the earlier of it and `timeoutMs`. */
  notAfter?: number;
  /**
   * What a failed read means (default 'throw'):
   *  - 'throw': the wait ends with the error (the rule's own behaviour);
   *  - 'retry': the transaction counts as not seen this round, and the wait goes on;
   *  - 'lookup-retry': a failed receipt read ends the wait with the error, while a failed
   *    lookup after a null receipt counts as not seen this round (for a caller whose wait
   *    has always ended on a failed receipt read and never asked the lookup).
   */
  readErrors?: 'throw' | 'retry' | 'lookup-retry';
  /**
   * What an inclusion without a receipt does to the wait (default 'wait-for-receipt'):
   *  - 'wait-for-receipt': the reads go on until a receipt comes or the deadline passes; at
   *    the deadline the inclusion without a receipt is the answer (never a time-out). For a
   *    caller that reads the receipt's status or logs right after its own send, when the
   *    receipt normally follows within seconds;
   *  - 'return': it is the answer at once (a caller that decides the outcome from the chain).
   */
  withoutReceipt?: 'wait-for-receipt' | 'return';
  /** Stand-ins for the checks; `sleep` that returns at once still advances the wait's clock by its pause. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** The wait's answer. `deadline` is the Date.now() time the wait measured against, for the reads that follow. */
export type InclusionWait =
  | (Extract<Inclusion, { state: 'included' }> & { hash: string; deadline: number })
  | {
      state: 'timeout';
      /** What the last round showed: 'waiting' when some transaction was listed without a block, else 'not-found', or 'unread' when no read of the round succeeded. */
      last: 'waiting' | 'not-found' | 'unread';
      deadline: number;
    };

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Reads the inclusion of `hashes` (one hash, or several broadcasts of which
 * any one may be included: a transaction and its replacements), in order,
 * once per round, until one is included or the deadline passes. The first
 * read is made at once; a round is not followed by a pause that would end
 * after the deadline, so the last round is made no later than the deadline.
 * The time that has passed is the larger of the clock's and the sum of the
 * pauses, so a stand-in pause that returns at once still brings the deadline
 * nearer.
 */
export async function waitForInclusion(
  transport: InclusionTransport,
  hashes: string | readonly string[],
  options: InclusionWaitOptions = {},
): Promise<InclusionWait> {
  const list = typeof hashes === 'string' ? [hashes] : [...hashes];
  if (list.length === 0) throw new Error('waitForInclusion needs at least one transaction hash.');
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? realSleep;
  const pollMs = options.pollMs ?? INCLUSION_POLL_MS;
  const readErrors = options.readErrors ?? 'throw';
  const withoutReceipt = options.withoutReceipt ?? 'wait-for-receipt';
  const start = now();
  const deadline = Math.min(start + (options.timeoutMs ?? INCLUSION_TIMEOUT_MS), options.notAfter ?? Number.POSITIVE_INFINITY);
  let slept = 0;
  const elapsedTo = () => Math.max(now(), start + slept);
  // The latest inclusion without a receipt seen in any round (under 'wait-for-receipt'): once a
  // block was shown, a later round that cannot read it, or a backend that does not know it,
  // does not turn it back into "not included".
  let listed: (InclusionWithoutReceipt & { hash: string }) | null = null;
  for (;;) {
    let last: 'waiting' | 'not-found' | 'unread' = 'unread';
    for (const hash of list) {
      const found = await readInclusionOnce(transport, hash, readErrors);
      if (found === null) continue;
      if (found.state === 'included') {
        if (found.success !== null || withoutReceipt === 'return') return { ...found, hash, deadline };
        listed = { ...found, hash };
        continue;
      }
      if (found.state === 'waiting' || last === 'unread') last = found.state;
    }
    if (elapsedTo() + pollMs > deadline) {
      return listed ? { ...listed, deadline } : { state: 'timeout', last, deadline };
    }
    await sleep(pollMs);
    slept += pollMs;
  }
}

/**
 * One read by the rule, with the wait's choice of what a failed read means
 * (InclusionWaitOptions.readErrors). Null means "not seen": a failed read
 * under 'retry', or a failed lookup under 'lookup-retry'. Every other failure
 * throws.
 */
export async function readInclusionOnce(transport: InclusionTransport, hash: string, readErrors: 'throw' | 'retry' | 'lookup-retry'): Promise<Inclusion | null> {
  if (readErrors === 'throw') return readInclusion(transport, hash);
  if (readErrors === 'retry') return readInclusion(transport, hash).catch(() => null);
  let lookupFailed = false;
  const lookup = nodeReader(transport).transaction;
  const found = await applyRule(
    () => readTransactionReceipt(transport, hash),
    () =>
      lookup(hash).catch(() => {
        lookupFailed = true;
        return null;
      }),
  );
  return lookupFailed ? null : inclusionOf(found);
}
