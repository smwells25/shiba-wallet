// This project's own rules for the node forwarder of slice p32-5d (see
// README.md in this folder). Plain Node, no third-party code: the forwarder
// (forwarder.mjs) imports these, and the offline check
// (check-x402-chain.mjs) tests them, and the forwarder itself, on 127.0.0.1.
//
// The forwarder stands between x402's sandboxed facilitator and ONE Ethereum
// Sepolia node. The facilitator gets the forwarder's loopback address, never
// the node's address (which may hold a provider's key). The forwarder passes
// on only the read methods the facilitator was found to send, refuses every
// method that sends or signs, refuses JSON-RPC batches, bounds the size of a
// request and of an answer, and logs each method with a count and nothing
// else.

/**
 * The methods passed on, each with the reason it is needed. The sources are
 * x402 commit 60254227619f7a4e9d4462db1d40e31f23f813fa (paths under
 * typescript/packages/) and viem 2.48.11 as x402 locked it (paths under
 * viem's _esm/ folder), both read in the run folder of slice p32-5b, and
 * facilitator.mjs in this folder.
 */
export const FORWARDED_METHODS = Object.freeze([
  Object.freeze([
    'eth_chainId',
    "facilitator.mjs asks it once at start and does not start unless the node reports Ethereum Sepolia's chain id",
  ]),
  Object.freeze([
    'eth_getCode',
    "x402's EIP-3009 verification asks whether the payer's address has code (an ERC-1271 smart account) or not (a regular account): the wrapper's getCode is viem's getCode, which sends eth_getCode (actions/public/getCode.js line 28)",
  ]),
  Object.freeze([
    'eth_call',
    "x402 reads the token (name, version, balanceOf, authorizationState), asks a smart account's isValidSignature, and simulates transferWithAuthorization before it settles (mechanisms/evm/src/exact/facilitator/eip3009-utils.ts lines 57-200); viem's readContract and call send eth_call. It reads state; it changes nothing on the chain",
  ]),
  Object.freeze([
    'eth_getTransactionReceipt',
    "after the signer has sent the settlement, x402 waits for its receipt through viem's waitForTransactionReceipt (actions/public/waitForTransactionReceipt.js lines 76 and 125; mechanisms/evm/src/signer.ts lines 238-255 pass x402's time limit to it)",
  ]),
  Object.freeze([
    'eth_blockNumber',
    "the same wait polls the newest block number while the receipt is not there yet (waitForTransactionReceipt.js line 83, watchBlockNumber with poll: true, which calls getBlockNumber; actions/public/getBlockNumber.js line 32)",
  ]),
  Object.freeze([
    'eth_getTransactionByHash',
    "the same wait looks the transaction up by its hash while the receipt is not there yet, to notice a replacement (waitForTransactionReceipt.js line 115; actions/public/getTransaction.js line 34)",
  ]),
  Object.freeze([
    'eth_getBlockByNumber',
    "the same wait reads a block with its transactions when it looks for a replacement (waitForTransactionReceipt.js lines 148-150, getBlock with includeTransactions true; actions/public/getBlock.js line 40). The answer can be large, which is why the answer size is bounded at ANSWER_MAX_BYTES",
  ]),
]);

/** The names alone. */
export const FORWARDED_METHOD_NAMES = Object.freeze(FORWARDED_METHODS.map(([method]) => method));

/**
 * Methods that send, sign or reach an account, named so that a refusal can
 * say why. Every method not in FORWARDED_METHODS is refused whether it is
 * named here or not.
 */
export const SENDING_OR_SIGNING = Object.freeze([
  'eth_sendRawTransaction',
  'eth_sendTransaction',
  'eth_sign',
  'eth_signTransaction',
  'eth_signTypedData',
  'eth_signTypedData_v3',
  'eth_signTypedData_v4',
  'personal_sign',
  'eth_accounts',
  'eth_requestAccounts',
  'wallet_sendCalls',
  'eth_sendUserOperation',
]);

/** The largest request passed on, in bytes. The largest the facilitator sends is an eth_call with a smart account's signature (a few KiB). */
export const REQUEST_MAX_BYTES = 64 * 1024;

/** The largest answer passed back, in bytes: a Sepolia block with its transactions (eth_getBlockByNumber) is the largest expected. */
export const ANSWER_MAX_BYTES = 8 * 1024 * 1024;

/** The most requests the forwarder passes on in one run; a bound on what a misbehaving facilitator can cost the node's provider. */
export const MAX_REQUESTS = 5000;

/** JSON-RPC error codes the forwarder answers with. */
export const CODES = Object.freeze({ parse: -32700, invalidRequest: -32600, notForwarded: -32601, tooLarge: -32010, limit: -32011, node: -32012, notLocal: -32013 });

const ID = (id) => id === null || typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));

/** What a refusal and the log say in place of a method name that may not be printed. */
export const UNPRINTED_METHOD = 'a method whose name is not printed (only names of 1 to 64 letters, digits and underscores are)';

/**
 * A method name as it may be printed in the forwarder's log and in a
 * refusal: the name itself when it is 1 to 64 letters, digits and
 * underscores, and otherwise UNPRINTED_METHOD. The name comes from the
 * sandboxed facilitator, so a name with a line break or another character
 * of its choosing would otherwise write text of its choosing into the log.
 */
export function printableMethod(method) {
  return typeof method === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(method) ? method : UNPRINTED_METHOD;
}

/**
 * Reads one request body (text) and decides. Answers
 *   { ok: true, request: { jsonrpc, id, method, params } } (a new object with these members only), or
 *   { ok: false, id, code, message, method } (the refusal, and the method named when there was one).
 * A refusal's message names the method, never the parameters, and only as
 * printableMethod gives it.
 */
export function readForwardRequest(text) {
  if (typeof text !== 'string') return { ok: false, id: null, code: CODES.invalidRequest, message: 'the request has no body', method: null };
  if (Buffer.byteLength(text, 'utf8') > REQUEST_MAX_BYTES) {
    return { ok: false, id: null, code: CODES.tooLarge, message: `the request is larger than ${REQUEST_MAX_BYTES} bytes; the forwarder does not pass it on`, method: null };
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, id: null, code: CODES.parse, message: 'the request is not JSON', method: null };
  }
  if (Array.isArray(body)) {
    return {
      ok: false,
      id: null,
      code: CODES.invalidRequest,
      message: 'a JSON-RPC batch is not passed on (the facilitator sends none: viem batches only when its http transport is given `batch` (clients/transports/http.js lines 12 and 44), which facilitator.mjs does not give)',
      method: 'batch',
    };
  }
  if (body === null || typeof body !== 'object') return { ok: false, id: null, code: CODES.invalidRequest, message: 'the request is not a JSON-RPC object', method: null };
  const id = ID(body.id) ? body.id : null;
  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string' || body.method.length === 0 || body.method.length > 64) {
    return { ok: false, id, code: CODES.invalidRequest, message: 'the request is not a JSON-RPC 2.0 request with a method name', method: null };
  }
  const method = body.method;
  if (!FORWARDED_METHOD_NAMES.includes(method)) {
    const why = SENDING_OR_SIGNING.includes(method) ? 'it sends or signs, and the forwarder passes on reads only' : 'it is not on the forwarder\'s list of read methods';
    const shown = printableMethod(method);
    return { ok: false, id, code: CODES.notForwarded, message: `${shown} is not passed on: ${why}`, method: shown };
  }
  if (body.params !== undefined && !Array.isArray(body.params)) {
    return { ok: false, id, code: CODES.invalidRequest, message: `${method}: params must be a list`, method };
  }
  return { ok: true, request: { jsonrpc: '2.0', id, method, params: body.params ?? [] } };
}

/** The JSON-RPC error answer of a refusal. */
export function refusalAnswer(refusal) {
  return { jsonrpc: '2.0', id: refusal.id ?? null, error: { code: refusal.code, message: `The forwarder refused: ${refusal.message}.` } };
}

/**
 * Counts requests by method, for the log; nothing else is kept.
 * Answers { count(method, outcome), lines() }.
 */
export function createMethodLog() {
  const counts = new Map();
  return {
    count(method, outcome) {
      const key = `${method} ${outcome}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key);
    },
    entries() {
      return [...counts.entries()];
    },
  };
}
