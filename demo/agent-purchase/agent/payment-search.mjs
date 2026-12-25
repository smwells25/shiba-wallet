// The search for a Path 1 payment whose answer from the wallet was lost
// (phase 32, slice p32-7e, from pass p32-7d's finding 1).
//
// Why it exists. Scout asks the wallet to pay with wallet_sendCalls and waits
// a limited time for the answer (agent/walletconnect-wallet.mjs,
// TIME_LIMITS.userRequestMs). The phone can still act on the request after
// that: the request lives on the wallet's side until its expiry
// (requestExpirySeconds in agent/walletconnect-wallet.mjs, 30 seconds after
// the run's own limit), and a payment the user approved shortly before then
// is still signed, sent to the bundler and included. In pass p32-7d that
// happened: the payment was included, the answer reached a run that had
// already given up, and the shop never heard of it. So when the answer to a
// payment request does not arrive, the body no longer says that the wallet
// did not pay; it asks the node whether the payment is on the chain.
//
// How the payment is recognised. The shop accepts a Path 1 payment as a
// transaction hash, and accepts it only if the transaction's receipt holds a
// Transfer log of exactly the order's amount, of the order's token, from the
// account that approved the order to the order's payee, included in a block
// after the approval, and only once (shop.mjs, acceptPayment, with the
// engine's verifyPersonalAgentPayment). This search looks for exactly such a
// log, with one condition more and one rule more:
//  - the log must be in a block after the newest block the node reported
//    just before the payment was asked for (`fromBlock` below is that block
//    plus one), which is later than the shop's own bound (the newest block at
//    the approval);
//  - a transaction this run has already handed in for another order is not
//    taken, and when more than one transaction matches, none is taken: the
//    program cannot tell which one, if any, answers its request, so it hands
//    none in and names them all.
// The log is found with eth_getLogs, filtered by the token's address and the
// three topics (the Transfer event, the payer, the payee), and every returned
// log is checked again here (address, topics, amount, block range, not
// removed), so a node that ignores the filter cannot make another transfer
// pass. What is found is then handed in by Scout as any payment is, and the
// shop checks it again against its own record of the order; the search
// weakens no check of the shop's.
//
// What it cannot tell apart. A transfer of the same amount from the same
// account to the same payee, made in the same minutes for another reason
// (the user paying the company by hand, or another program on the same
// connection), looks exactly like the requested payment on the chain: the
// lost answer would have carried the batch id that ties them together. Such
// a transfer could be taken for the payment when it is the only match; the
// shop would then complete the order with it. It would still be a payment of
// exactly this order's terms by the account that approved them.
//
// Only reads: eth_blockNumber and eth_getLogs, through the run's read-only
// node (shop/sepolia-node.mjs). Nothing is signed or sent, and nothing is
// asked of the wallet.

import { TRANSFER_TOPIC, addressTopic, toHex, toWord } from '../engine.mjs';

/**
 * The bounds of the search in a run with the real wallet.
 *
 *  - marginSeconds, 180: how long after the request's expiry on the wallet's
 *    side (requestExpirySeconds) a payment the user approved before that
 *    moment may still take to be included. It is the sum of the app's own
 *    bounds on that path: the engine gives eth_sendUserOperation up to 60
 *    seconds (BROADCAST_TIMEOUT_MS, packages/chains-evm/src/rpc.ts), and the
 *    app then follows a batch's inclusion for up to 120 seconds
 *    (waitForAaReceipt with timeoutMs 120_000 in
 *    app/src/wallet/WalletConnectContext.tsx). A fingerprint prompt that the
 *    user leaves open has no bound, so a payment can still arrive later than
 *    this; the sentence of a search that found nothing says so.
 *  - intervalMs, 10 seconds: one lookup (one eth_blockNumber and a few
 *    eth_getLogs) a little less often than one per Ethereum slot of twelve
 *    seconds.
 *  - blocksPerQuery, 10: the widest block range one eth_getLogs asks for.
 *    Providers cap the range of eth_getLogs, some far more narrowly than the
 *    10,000 blocks the engine measured on one public node
 *    (packages/chains-evm/src/erc20-logs.ts); the narrowest cap of the
 *    node this demonstration uses is not known here, so the range is kept
 *    small. Every lookup reads the whole range again from `fromBlock`, so a
 *    log that a lagging node did not have at one lookup is found at a later
 *    one.
 *  - maxBlocks, 300: a lookup refuses to read more blocks than this (an hour
 *    of Ethereum slots, far more than the search can last), so that a node
 *    that reports an absurd newest block cannot make it send thousands of
 *    requests.
 */
export const PAYMENT_SEARCH = Object.freeze({ intervalMs: 10_000, marginSeconds: 180, blocksPerQuery: 10, maxBlocks: 300 });

const HASH = /^0x[0-9a-fA-F]{64}$/;
const QUANTITY = /^0x[0-9a-fA-F]+$/;

function sameAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

function blockOf(value) {
  if (typeof value !== 'string' || !QUANTITY.test(value)) throw new Error(`the node answered a block number that is not a hex quantity (${JSON.stringify(value)?.slice(0, 40)})`);
  return BigInt(value);
}

function whyFailed(error) {
  const text = String(error?.message ?? error);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/** Waits `ms`, or less when the signal is aborted. */
function pause(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    }
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

/**
 * @param {object} options
 * @param {(method: string, params: unknown[]) => Promise<unknown>} options.transport the run's read-only node
 * @param {number} options.lifetimeSeconds how long a payment request lives on the wallet's side, from the moment it
 *   is sent (requestExpirySeconds of the run's limit)
 * @param {() => number} [options.clock] Unix seconds
 * @param {AbortSignal | null} [options.signal] the interruption (Ctrl-C)
 * @param {number} [options.intervalMs]
 * @param {number} [options.marginSeconds]
 * @param {number} [options.blocksPerQuery]
 * @param {number} [options.maxBlocks]
 * @param {(ms: number) => Promise<void>} [options.sleep] the checks pass one that moves a stand-in clock
 */
export function createPaymentSearch({
  transport,
  lifetimeSeconds,
  clock = () => Math.floor(Date.now() / 1000),
  signal = null,
  intervalMs = PAYMENT_SEARCH.intervalMs,
  marginSeconds = PAYMENT_SEARCH.marginSeconds,
  blocksPerQuery = PAYMENT_SEARCH.blocksPerQuery,
  maxBlocks = PAYMENT_SEARCH.maxBlocks,
  sleep = null,
}) {
  if (typeof transport !== 'function') throw new Error('The payment search needs the read-only node (a transport function).');
  if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds <= 0) throw new Error('The payment search needs the request lifetime in whole seconds.');
  if (!Number.isInteger(blocksPerQuery) || blocksPerQuery < 1) throw new Error('blocksPerQuery must be a whole number of at least 1.');
  const wait = sleep ?? ((ms) => pause(ms, signal));
  /** The most lookups one search makes, whatever the clock says: the whole window at the interval, plus the first. */
  const maxLookups = Math.ceil(((lifetimeSeconds + marginSeconds) * 1000) / Math.max(intervalMs, 1)) + 1;

  /** One lookup: the newest block, then the logs of [fromBlock, newest] in ranges of blocksPerQuery. */
  async function lookOnce({ token, payer, payee, amount, fromBlock, exclude }) {
    const newest = blockOf(await transport('eth_blockNumber', []));
    if (newest < fromBlock) return { newest, matches: [] };
    if (newest - fromBlock + 1n > BigInt(maxBlocks)) {
      throw new Error(`the node reports ${newest - fromBlock + 1n} blocks since the payment was asked for, more than the ${maxBlocks} this search reads`);
    }
    const topics = [TRANSFER_TOPIC, addressTopic(payer), addressTopic(payee)].map((t) => t.toLowerCase());
    const amountWord = toHex(toWord(amount)).toLowerCase();
    const matches = new Map();
    for (let start = fromBlock; start <= newest; start += BigInt(blocksPerQuery)) {
      const end = start + BigInt(blocksPerQuery) - 1n < newest ? start + BigInt(blocksPerQuery) - 1n : newest;
      const logs = await transport('eth_getLogs', [{ address: token, topics, fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}` }]);
      if (!Array.isArray(logs)) throw new Error('the node answered eth_getLogs with something that is not a list');
      for (const log of logs) {
        if (log === null || typeof log !== 'object') continue;
        if (log.removed === true) continue;
        if (!sameAddress(log.address, token)) continue;
        if (!Array.isArray(log.topics) || log.topics.length !== 3 || !log.topics.every((t, i) => typeof t === 'string' && t.toLowerCase() === topics[i])) continue;
        if (typeof log.data !== 'string' || log.data.toLowerCase() !== amountWord) continue;
        if (typeof log.transactionHash !== 'string' || !HASH.test(log.transactionHash)) continue;
        let block;
        try {
          block = blockOf(log.blockNumber);
        } catch {
          continue;
        }
        if (block < start || block > end) continue;
        const hash = log.transactionHash.toLowerCase();
        if (exclude.has(hash)) continue;
        if (!matches.has(hash)) matches.set(hash, block);
      }
    }
    return { newest, matches: [...matches].map(([transaction, block]) => ({ transaction, block })) };
  }

  return {
    maxLookups,
    lifetimeSeconds,
    marginSeconds,

    /**
     * The newest block, read just before the payment is asked for. Answers
     * { ok: true, block } or { ok: false, reason }.
     */
    async startingBlock() {
      try {
        return { ok: true, block: blockOf(await transport('eth_blockNumber', [])) };
      } catch (error) {
        return { ok: false, reason: whyFailed(error) };
      }
    },

    /**
     * Looks for the payment until it is found, until `deadline` (Unix
     * seconds) has passed, until maxLookups lookups were made, or until the
     * run is interrupted. At least one lookup is made. Answers
     *
     *   { ended, transaction, block, candidates, lookups, failedLookups, lastFailure, at }
     *
     * where `ended` is "found" (exactly one matching transaction), "several"
     * (more than one; none is taken), "not found" (at least one lookup was
     * answered, none matched), "node failed" (no lookup was answered) or
     * "interrupted" (the run was interrupted before anything was found).
     *
     * @param {{ token: string, payer: string, payee: string, amount: bigint, fromBlock: bigint, deadline: number,
     *   exclude?: Set<string> }} terms
     */
    async search({ token, payer, payee, amount, fromBlock, deadline, exclude = new Set() }) {
      let lookups = 0;
      let failedLookups = 0;
      let lastFailure = null;
      for (;;) {
        if (signal?.aborted) return { ended: 'interrupted', transaction: null, block: null, candidates: [], lookups, failedLookups, lastFailure, at: clock() };
        lookups += 1;
        try {
          const { matches } = await lookOnce({ token, payer, payee, amount, fromBlock, exclude });
          if (matches.length === 1) return { ended: 'found', ...matches[0], candidates: matches, lookups, failedLookups, lastFailure, at: clock() };
          if (matches.length > 1) return { ended: 'several', transaction: null, block: null, candidates: matches, lookups, failedLookups, lastFailure, at: clock() };
        } catch (error) {
          failedLookups += 1;
          lastFailure = whyFailed(error);
        }
        if (clock() > deadline || lookups >= maxLookups) {
          return {
            ended: failedLookups === lookups ? 'node failed' : 'not found',
            transaction: null,
            block: null,
            candidates: [],
            lookups,
            failedLookups,
            lastFailure,
            at: clock(),
          };
        }
        await wait(intervalMs);
      }
    },
  };
}
