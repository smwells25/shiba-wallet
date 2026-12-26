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
// submitter never takes such an error as "not sent": it asks the node for the
// transaction by its hash, says what the node answered, and treats the
// outcome as unknown whatever the answer (settlement-submitter.mjs). This
// connection never sends anything twice: it has no retry of any kind.
//
// The trial of a lost answer (--trial-cut-broadcast, phase 32, slices p32-1
// and p32-1f): when the connection is made with `cutBroadcast` (the function
// sendThenCut of trials/cut-broadcast.mjs, which only run.mjs loads, and only
// with that option), eth_sendRawTransaction is really sent, by that function,
// which closes the connection when the node begins to answer, without reading
// the answer. The function says how the broadcast ended (CUT_OUTCOMES below).
// When no byte of the request can have left this Mac ("not sent"), the
// broadcast is raised as NOT SENT (BroadcastNotSent); in every other case it
// is raised as an outcome that is UNKNOWN, exactly as a lost answer is. Every
// other method, and every broadcast without that option, is sent as before.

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

/**
 * Every method this connection sends: the read-only list, then the submission
 * methods. eth_getLogs, which the read-only list holds since slice p32-7e for
 * Scout's search for a lost payment answer (shop/sepolia-node.mjs), is left
 * out: the submitter never needs it.
 */
export const SENDING_METHODS = Object.freeze([...READ_METHODS.filter((method) => method !== 'eth_getLogs'), ...SUBMISSION_METHODS.map(([method]) => method)]);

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
 * A broadcast of which no byte left this Mac: the trial of a lost answer
 * (--trial-cut-broadcast) could not make the connection to the node. The
 * signed transaction was not sent. Its message is a clause about the node at
 * its host, never the address. Only the trial raises it: the connection's own
 * transport (fetch) cannot tell a request that never left from one that did.
 */
export class BroadcastNotSent extends Error {
  constructor(message) {
    super(message);
    this.name = 'BroadcastNotSent';
    this.notSent = true;
  }
}

/**
 * How the trial's function says a cut broadcast ended: the strings of
 * CUT_OUTCOMES in trials/cut-broadcast.mjs, which this file must not load (it
 * is loaded only with --trial-cut-broadcast); a check compares the two lists.
 * Every one but "not sent" leaves the outcome unknown.
 */
export const CUT_OUTCOME_NAMES = Object.freeze([
  'answer began',
  'answered before the request was handed over',
  'no answer in time',
  'closed without an answer',
  'cut while sending',
  'not sent',
]);
const CUT_NOT_SENT = 'not sent';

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
  /** With cutBroadcast: how the one broadcast ended ({ outcome, reason }, outcome one of CUT_OUTCOME_NAMES), or null before it. */
  let cutRecord = null;

  async function transport(method, params) {
    if (!SENDING_METHODS.includes(method)) {
      throw new NodeError(`The company's node connection does not send ${method}; nothing was sent to ${host}.`);
    }
    const broadcast = method === BROADCAST;
    const limit = broadcast ? broadcastTimeoutMs : timeoutMs;
    sent.push(method);
    if (broadcast && cutBroadcast) {
      // The trial: sent for real, then the connection is closed when the node begins to answer, unread.
      const body = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params });
      let ended = null;
      try {
        ended = await cutBroadcast(parsed.url, body, { timeoutMs: limit });
      } catch {
        // The function never throws by design; if it does, whether anything was sent is not known.
        ended = null;
      }
      // Only the function's own outcome and fixed sentence are kept; anything else counts as unknown.
      cutRecord =
        ended && typeof ended === 'object' && CUT_OUTCOME_NAMES.includes(ended.outcome) && typeof ended.reason === 'string'
          ? { outcome: ended.outcome, reason: ended.reason }
          : { outcome: 'not told', reason: "the trial's function did not say how the broadcast ended, so whether anything was sent is not known" };
      if (cutRecord.outcome === CUT_NOT_SENT) {
        throw new BroadcastNotSent(`the trial --trial-cut-broadcast could not hand it to the node at ${host} (${cutRecord.reason})`);
      }
      const error = new BroadcastOutcomeUnknown(`the trial --trial-cut-broadcast ended its broadcast to the node at ${host} so: ${cutRecord.reason}`);
      error.cutOutcome = cutRecord.outcome;
      throw error;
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
    /** With cutBroadcast: how the broadcast ended ({ outcome, reason }), or null. */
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
