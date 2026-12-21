// The company's own connection to an Ethereum Sepolia node, for its
// settlement submitter in Path 2 (step 8 of phase 31; settlement-submitter.mjs
// is the only file that loads this one, and only when a run settles for real).
//
// The shop still reads through the read-only connection (sepolia-node.mjs).
// This one sends the same read methods plus exactly the methods a submission
// needs, each named below with its reason, and refuses every other method
// before anything is sent. Like the read-only connection, it never prints,
// logs or puts into an error the node's address (which may hold a key): it
// shows only the host, and a node's own error text is passed on with the
// address and its parts taken out (the same redaction, nodeAddressRedactor).
//
// Sending a signed transaction (eth_sendRawTransaction) is the one request
// whose failure does not mean "nothing happened": the request may have
// reached the node, and the node may have passed the transaction on, before
// the answer was lost. Such a failure is raised as an outcome that is
// UNKNOWN (outcomeUnknown: true), never as a refusal, following the engine's
// own rule for broadcasts (packages/chains-evm/src/rpc.ts, httpTransport):
// no answer in time, a connection that failed, an HTTP status from 500 to 599
// and an answer that cannot be read leave the outcome open; an HTTP status
// from 400 to 499 and a JSON-RPC error answer are errors of the node. The
// submitter does not take such an error as "not sent" on its word alone: it
// asks the node for the transaction by its hash first
// (settlement-submitter.mjs). This connection never sends anything twice: it
// has no retry of any kind.
//
// The trial of a lost answer (--trial-cut-broadcast, phase 32): when the
// connection is made with `cutBroadcast` (the function of
// trials/cut-broadcast.mjs, which only run.mjs loads, and only with that
// option), eth_sendRawTransaction is really sent, by that function, and the
// connection is closed as soon as the request has been handed to the
// operating system, without reading any answer. The broadcast is then raised
// as an outcome that is UNKNOWN, exactly as a lost answer is. Every other
// method, and every broadcast without that option, is sent as before.

import { BROADCAST_TIMEOUT_MS } from '../engine.mjs';
import { NODE_TIMEOUT_MS, NodeError, READ_METHODS, SEPOLIA_CHAIN_ID_HEX, nodeAddressRedactor, parseNodeAddress } from './sepolia-node.mjs';

/**
 * The methods a submission needs beyond the read-only list, each with the
 * reason it is needed. The submitter reads them through the engine's
 * NodeClient (packages/chains-evm/src/rpc.ts), the same client the app's
 * send path uses (app/src/wallet/send.ts, prepareEvmSend and sendEvm).
 */
export const SUBMISSION_METHODS = Object.freeze([
  Object.freeze(['eth_getTransactionCount', "the company account's pending transaction count, which is the nonce of its next transaction"]),
  Object.freeze(['eth_estimateGas', 'the gas the settlement call needs when the company account sends it']),
  Object.freeze(['eth_getBlockByNumber', "the newest block's base fee, from which the maximum fee per gas is set"]),
  Object.freeze(['eth_maxPriorityFeePerGas', "the node's suggested priority fee (the part of the fee that goes to the block's producer)"]),
  Object.freeze(['eth_getBalance', "the company account's test ETH, which must cover the worst-case fee"]),
  Object.freeze(['eth_sendRawTransaction', 'hands the signed settlement transaction to the network, once; never sent again']),
  Object.freeze([
    'eth_getTransactionByHash',
    'after the node answers the broadcast with an error: whether the node has the transaction all the same, asked by the hash the submitter computed from the signed bytes (a read; nothing is sent again)',
  ]),
]);

/** Every method this connection sends: the read-only list, then the submission methods. */
export const SENDING_METHODS = Object.freeze([...READ_METHODS, ...SUBMISSION_METHODS.map(([method]) => method)]);

const BROADCAST = 'eth_sendRawTransaction';

/**
 * A broadcast whose outcome is not known: the signed transaction may or may
 * not have reached the network. Its message is a clause about the node at
 * its host, never the address.
 */
export class BroadcastOutcomeUnknown extends Error {
  constructor(message) {
    super(message);
    this.name = 'BroadcastOutcomeUnknown';
    this.outcomeUnknown = true;
  }
}

/**
 * @param {object} options
 * @param {string} options.url the node address (kept inside; never shown)
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs] for every method but the broadcast
 * @param {number} [options.broadcastTimeoutMs] for eth_sendRawTransaction (the engine's BROADCAST_TIMEOUT_MS by default)
 */
export function createSendingNode({ url, fetchImpl = globalThis.fetch, timeoutMs = NODE_TIMEOUT_MS, broadcastTimeoutMs = BROADCAST_TIMEOUT_MS, cutBroadcast = null }) {
  const parsed = parseNodeAddress(url);
  if (!parsed.ok) throw new Error(`The node address cannot be used: ${parsed.reason}.`);
  if (cutBroadcast !== null && typeof cutBroadcast !== 'function') throw new Error('The trial of a lost answer needs the function that sends and then cuts the connection.');
  const { host } = parsed;
  const clean = nodeAddressRedactor(parsed);
  let id = 0;
  /** The methods sent, in order (no parameters; for the checks and the run's summary). */
  const sent = [];
  /** With cutBroadcast: what became of the one broadcast ({ handedOver, reason }), or null before it. */
  let cutRecord = null;

  async function transport(method, params) {
    if (!SENDING_METHODS.includes(method)) {
      throw new NodeError(`The company's node connection does not send ${method}; nothing was sent to ${host}.`);
    }
    const broadcast = method === BROADCAST;
    const limit = broadcast ? broadcastTimeoutMs : timeoutMs;
    sent.push(method);
    if (broadcast && cutBroadcast) {
      // The trial: sent for real, then the connection is closed without reading an answer.
      const body = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params });
      try {
        await cutBroadcast(parsed.url, body, { timeoutMs: limit });
        cutRecord = { handedOver: true, reason: null };
      } catch (error) {
        // The reason is the trial's own fixed sentence; the platform's text, which may repeat the address, is not used.
        cutRecord = { handedOver: false, reason: typeof error?.trialReason === 'string' ? error.trialReason : 'the connection failed' };
      }
      throw new BroadcastOutcomeUnknown(
        cutRecord.handedOver
          ? `the trial --trial-cut-broadcast closed the connection to the node at ${host} as soon as the request's last bytes had been handed to this Mac's operating system, without reading any answer`
          : `the trial --trial-cut-broadcast saw the connection to the node at ${host} end before the request's last bytes were handed to this Mac's operating system (${cutRecord.reason})`,
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    let response;
    try {
      response = await fetchImpl(parsed.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: controller.signal,
      });
    } catch (error) {
      void error; // The platform's text may repeat the address, so it is not shown.
      const why = controller.signal.aborted ? `no answer within ${Math.round(limit / 1000)} seconds` : 'the connection failed';
      if (broadcast) throw new BroadcastOutcomeUnknown(`the node at ${host} gave no usable answer to ${method} (${why})`);
      throw new NodeError(`The node at ${host} did not answer ${method} (${why}).`);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      if (broadcast && response.status >= 500 && response.status <= 599) {
        throw new BroadcastOutcomeUnknown(`the node at ${host} answered ${method} with HTTP ${response.status}, a server error after which the transaction may still have been passed on`);
      }
      throw new NodeError(`The node at ${host} answered ${method} with HTTP ${response.status}.`);
    }
    let body;
    try {
      body = await response.json();
    } catch {
      if (broadcast) throw new BroadcastOutcomeUnknown(`the node at ${host} answered ${method} with something that is not JSON`);
      throw new NodeError(`The node at ${host} answered ${method} with something that is not JSON.`);
    }
    if (body === null || typeof body !== 'object') {
      if (broadcast) throw new BroadcastOutcomeUnknown(`the node at ${host} answered ${method} with something that is not a JSON-RPC answer`);
      throw new NodeError(`The node at ${host} answered ${method} with something that is not a JSON-RPC answer.`);
    }
    if (body.error) {
      const code = Number.isInteger(body.error.code) ? body.error.code : undefined;
      const data = typeof body.error.data === 'string' ? body.error.data : undefined;
      throw new NodeError(`RPC error ${code ?? '?'}: ${clean(body.error.message)} (${method})`, { code, data });
    }
    return body.result;
  }

  return {
    transport,
    host,
    /** The methods sent so far, in order. */
    get sent() {
      return [...sent];
    },
    /** With cutBroadcast: what became of the broadcast ({ handedOver, reason }), or null. */
    get cutRecord() {
      return cutRecord ? { ...cutRecord } : null;
    },
    /** Answers null when the node serves Ethereum Sepolia, or the sentence that says it does not. */
    async checkChain() {
      const chainId = await transport('eth_chainId', []);
      if (typeof chainId !== 'string' || chainId.toLowerCase() !== SEPOLIA_CHAIN_ID_HEX) {
        return `The node at ${host} serves the chain ${JSON.stringify(chainId)}, not Ethereum Sepolia (${SEPOLIA_CHAIN_ID_HEX}).`;
      }
      return null;
    },
  };
}
