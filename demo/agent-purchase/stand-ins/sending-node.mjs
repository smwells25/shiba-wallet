// A STAND-IN for an Ethereum Sepolia node as the company's settlement
// submitter talks to it (shop/settlement-submitter.mjs), for the checks only.
// It is a `fetch` function: the submitter's real connection
// (shop/sepolia-sending-node.mjs) sends its JSON-RPC requests to it exactly
// as it would to a node, so the method list, the time limits and the
// redaction of that connection are exercised too. Nothing here touches a
// network.
//
// Reads are answered by the stand-in chain (stand-ins/chain.mjs). The
// submission methods are answered here: a pending nonce, a gas estimate (the
// call is first run against the stand-in token, so a call the token would
// refuse gets a revert), the newest block's base fee, a priority fee, the
// company's test ETH. Every raw transaction handed in is recorded, read back
// with raw-transaction.mjs (whose reading the engine confirms) and, unless a
// check says otherwise, included at once on the stand-in chain under its
// real hash, sent from the account that signed it.
//
// The figures are made up. They say nothing about Sepolia's real fees or
// about the gas the real token needs.

import { StandInRevert } from './chain.mjs';
import { decodeSignedEip1559 } from './raw-transaction.mjs';
import { toHex } from '../engine.mjs';

const hex = (n) => '0x' + BigInt(n).toString(16);

/**
 * @param {object} options
 * @param {import('./chain.mjs').StandInChain} options.chain
 * @param {object} [options.behaviour] may be changed between requests:
 *   - chainIdHex: what eth_chainId answers (Sepolia's by default)
 *   - balanceWei: the company's test ETH
 *   - startNonce: the company's transaction count before the first transaction here
 *   - baseFeePerGas, priorityFeePerGas: in wei
 *   - gasEstimate: a bigint, or 'revert' to refuse every estimate
 *   - broadcast: what happens to a raw transaction:
 *       'accept'                  (default) include it, answer with its hash
 *       'answer lost, included'   include it, then fail the request as a dropped connection
 *       'answer lost, not received' fail the request as a dropped connection; nothing is included
 *       'no answer'               never answer (the connection's time limit ends the request); nothing is included
 *       'server error'            answer HTTP 502; nothing is included
 *       'rpc error'               answer a JSON-RPC error ("nonce too low"); nothing is included
 *       'client error'            answer HTTP 400; nothing is included
 *       'rpc error, received'     keep it as pending (known, not included), answer a JSON-RPC error
 *       'rpc error, included'     include it, answer a JSON-RPC error
 *       'wrong hash'              include it, answer with another hash
 *     The two "rpc error, …" cases are a node that answers with an error and has the transaction all the
 *     same; their error text is the stand-in's own and copies no node program's wording.
 *   - lookup: how eth_getTransactionByHash is answered:
 *       'answer'                  (default) the transaction, when it was received here (included or
 *                                 pending), or null when it was not
 *       'rpc error'               answer a JSON-RPC error
 *       'no answer'               never answer (the connection's time limit ends the request)
 *       'connection fails'        fail the request as a dropped connection
 *       'unreadable'              answer something that is not a transaction
 *   - lookupNullFirst: how many lookups answer null before the transaction is reported (a load balancer whose
 *     servers have not all seen it); 0 by default
 *   - include: (chain, { sender, call, hash }) => void, to include it some other way (a check of a failed or odd receipt)
 */
export function createStandInSendingNode({ chain, behaviour = {} }) {
  const settings = {
    chainIdHex: '0xaa36a7',
    balanceWei: 5n * 10n ** 16n,
    startNonce: 7n,
    baseFeePerGas: 1_000_000_000n,
    priorityFeePerGas: 100_000_000n,
    gasEstimate: 90_000n,
    broadcast: 'accept',
    include: null,
    lookup: 'answer',
    lookupNullFirst: 0,
    ...behaviour,
  };
  /** Every request, in order: { method, params }. */
  const requests = [];
  /** Every raw transaction handed in, in order, as hex. */
  const raws = [];
  /** The same, read back: { tx, signature, sender, hash }. */
  const decoded = [];
  /** Transactions included here, by sender (lower case), for the pending nonce. */
  const sentBy = new Map();
  /** Every transaction this node has received (lower-case hash -> { included }), for eth_getTransactionByHash. */
  const received = new Map();
  let lookups = 0;

  function include(sender, tx, hash) {
    const call = { to: tx.to, data: toHex(tx.data), value: hex(tx.value) };
    if (typeof settings.include === 'function') settings.include(chain, { sender, call, hash });
    else chain.sendTransaction(sender, call, { hash });
    sentBy.set(sender.toLowerCase(), (sentBy.get(sender.toLowerCase()) ?? 0n) + 1n);
    received.set(hash.toLowerCase(), { included: true });
  }

  async function answer(method, params) {
    switch (method) {
      case 'eth_chainId':
        return { result: settings.chainIdHex };
      case 'eth_getTransactionCount': {
        const [address, tag] = params;
        if (tag !== 'pending') return { error: { code: -32602, message: 'the stand-in answers the pending count only' } };
        return { result: hex(settings.startNonce + (sentBy.get(String(address).toLowerCase()) ?? 0n)) };
      }
      case 'eth_estimateGas': {
        if (settings.gasEstimate === 'revert') return { error: { code: 3, message: 'execution reverted: the stand-in refuses every estimate' } };
        const [{ to, data }] = params;
        try {
          chain.call(to, data);
        } catch (error) {
          if (error instanceof StandInRevert) return { error: { code: 3, message: error.message } };
          throw error;
        }
        return { result: hex(settings.gasEstimate) };
      }
      case 'eth_getBlockByNumber':
        return { result: { number: hex(chain.blockNumber), baseFeePerGas: hex(settings.baseFeePerGas) } };
      case 'eth_maxPriorityFeePerGas':
        return { result: hex(settings.priorityFeePerGas) };
      case 'eth_getBalance':
        return { result: hex(settings.balanceWei) };
      case 'eth_sendRawTransaction': {
        const [raw] = params;
        raws.push(raw);
        const read = decodeSignedEip1559(raw);
        decoded.push(read);
        const mode = settings.broadcast;
        if (mode === 'accept') {
          include(read.sender, read.tx, read.hash);
          return { result: read.hash };
        }
        if (mode === 'answer lost, included') {
          include(read.sender, read.tx, read.hash);
          return { drop: true };
        }
        if (mode === 'answer lost, not received') return { drop: true };
        if (mode === 'no answer') return { hang: true };
        if (mode === 'server error') return { status: 502 };
        if (mode === 'rpc error') return { error: { code: -32000, message: 'nonce too low' } };
        if (mode === 'client error') return { status: 400 };
        if (mode === 'rpc error, received') {
          received.set(read.hash.toLowerCase(), { included: false });
          return { error: { code: -32000, message: 'the stand-in answers this broadcast with an error' } };
        }
        if (mode === 'rpc error, included') {
          include(read.sender, read.tx, read.hash);
          return { error: { code: -32000, message: 'the stand-in answers this broadcast with an error' } };
        }
        if (mode === 'wrong hash') {
          include(read.sender, read.tx, read.hash);
          return { result: '0x' + '99'.repeat(32) };
        }
        throw new Error(`unknown broadcast behaviour ${mode}`);
      }
      case 'eth_getTransactionByHash': {
        lookups += 1;
        const mode = settings.lookup;
        if (mode === 'rpc error') return { error: { code: -32603, message: 'the stand-in cannot look this up' } };
        if (mode === 'no answer') return { hang: true };
        if (mode === 'connection fails') return { drop: true };
        if (mode === 'unreadable') return { result: 'yes' };
        if (mode !== 'answer') throw new Error(`unknown lookup behaviour ${mode}`);
        const [hash] = params;
        const known = received.get(String(hash).toLowerCase());
        if (!known || lookups <= settings.lookupNullFirst) return { result: null };
        // The fields a node gives that matter here; a pending transaction has no block yet.
        return { result: { hash: String(hash).toLowerCase(), blockNumber: known.included ? hex(chain.blockNumber) : null } };
      }
      default:
        try {
          return { result: await chain.transport(method, params) };
        } catch (error) {
          if (error instanceof StandInRevert) return { error: { code: 3, message: error.message } };
          return { error: { code: -32601, message: error.message } };
        }
    }
  }

  async function fetchImpl(_url, init) {
    const request = JSON.parse(init.body);
    requests.push({ method: request.method, params: request.params });
    const outcome = await answer(request.method, request.params);
    if (outcome.drop) throw new TypeError('fetch failed');
    if (outcome.hang) {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')));
      });
    }
    if (outcome.status) return new Response('Bad Gateway', { status: outcome.status });
    const body = outcome.error ? { jsonrpc: '2.0', id: request.id, error: outcome.error } : { jsonrpc: '2.0', id: request.id, result: outcome.result };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  return {
    fetchImpl,
    /** A made-up node address with a made-up key in it, so that the checks can look for its parts in every message. */
    url: `https://sepolia.node.stand-in.invalid/v3/${'StandInKey'.repeat(3)}`,
    settings,
    requests,
    raws,
    decoded,
    /** How many times eth_getTransactionByHash was asked. */
    get lookups() {
      return lookups;
    },
    /** The methods asked, in order. */
    get methods() {
      return requests.map((r) => r.method);
    },
  };
}
