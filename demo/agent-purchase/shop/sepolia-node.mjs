// The shop's connection to a real Ethereum Sepolia node, for a run with the
// real wallet (slice 6c). It is READ-ONLY: it sends only the read methods the
// shop and the engine's verify functions use, and refuses every other method,
// so nothing that holds it can send a transaction. (The company's settlement
// submitter of step 8 has a connection of its own, sepolia-sending-node.mjs,
// which nothing else is given; the shop still reads through this one.)
//
// The node's address may embed a key (many providers put one in the path or
// the query). The address is therefore never printed, logged or written
// anywhere: this module shows only the host, and every error it raises is
// built from the host and the method, never from the address or from text the
// network layer produced (which could repeat the address).

/**
 * The only JSON-RPC methods this connection sends. Each is a read:
 *  - eth_chainId, to confirm the node serves Ethereum Sepolia;
 *  - eth_call and eth_getCode, for the token's facts, the signature checks
 *    (ERC-1271) and Path 2's trial run;
 *  - eth_simulateV1, which the engine uses only for a signature of an account
 *    that is not deployed yet (ERC-6492, packages/chains-evm/src/erc6492.ts);
 *  - eth_blockNumber and eth_getTransactionReceipt, for Path 1's payment;
 *  - eth_getLogs (phase 32, slice p32-7e), for Scout's search for a Path 1
 *    payment whose answer from the wallet was lost
 *    (agent/payment-search.mjs). It is the only read that finds a
 *    transaction by the parties of a token transfer when its hash is not
 *    known: eth_getTransactionReceipt needs the hash, and eth_call can read a
 *    balance but names no transaction, which the shop needs. The run hands
 *    this same connection to the search, so the search reads through the
 *    same allow list.
 */
export const READ_METHODS = Object.freeze(['eth_chainId', 'eth_blockNumber', 'eth_call', 'eth_getCode', 'eth_getTransactionReceipt', 'eth_simulateV1', 'eth_getLogs']);

export const SEPOLIA_CHAIN_ID_HEX = '0xaa36a7';

/** How long one request to the node may take, in milliseconds. */
export const NODE_TIMEOUT_MS = 30_000;

/**
 * Reads a node address: an http or https URL. Answers { ok: true, url, host }
 * or { ok: false, reason }, and the reason never contains the address.
 */
export function parseNodeAddress(text) {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (trimmed === '') return { ok: false, reason: 'the file holds no node address' };
  if (/\s/.test(trimmed)) return { ok: false, reason: 'the node address must be one line with no spaces' };
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'the file does not hold a URL (it is not printed here, because it may contain a key)' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: `the node address must start with https:// (or http:// for a node on this Mac), not ${url.protocol}//` };
  }
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    return { ok: false, reason: `the node address uses http:// for ${url.host}; use https:// for a node that is not on this Mac` };
  }
  return { ok: true, url: trimmed, host: url.host };
}

/**
 * An error of a node connection. Its message is built from the host and the
 * method only (or from the node's own error text with the address taken
 * out); it carries the node's JSON-RPC `code` and `data` when it answered
 * with an error. Exported for the settlement submitter's own connection
 * (sepolia-sending-node.mjs), which raises the same errors.
 */
export class NodeError extends Error {
  constructor(message, { code, data } = {}) {
    super(message);
    this.name = 'NodeError';
    if (code !== undefined) this.code = code;
    if (data !== undefined) this.data = data;
  }
}

/**
 * The function that takes the node's address, and every part of it that
 * could hold a key, out of a text (a node's error message), and cuts the
 * text to 300 characters. `parsed` is an answer of parseNodeAddress with ok
 * true. Shared with the settlement submitter's connection, so that both
 * redact in exactly the same way.
 */
export function nodeAddressRedactor(parsed) {
  const address = new URL(parsed.url);
  const secrets = [parsed.url, address.href, address.pathname.length > 1 ? address.pathname : '', address.search, address.hash, address.username, address.password]
    .filter((part) => typeof part === 'string' && part.length >= 4)
    .sort((a, b) => b.length - a.length);
  return (text) => {
    let out = String(text ?? '').slice(0, 300);
    for (const part of secrets) out = out.split(part).join('…');
    return out;
  };
}

/**
 * The connection. Its errors follow the engine's httpTransport wording
 * ("RPC error <code>: <message> (<method>)", packages/chains-evm/src/rpc.ts)
 * and carry the node's `code` and `data`, so that the engine's
 * isExecutionRevertError recognises a revert as before.
 *
 * @param {object} options
 * @param {string} options.url the node address (kept inside; never shown)
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 */
export function createReadOnlyNode({ url, fetchImpl = globalThis.fetch, timeoutMs = NODE_TIMEOUT_MS }) {
  const parsed = parseNodeAddress(url);
  if (!parsed.ok) throw new Error(`The node address cannot be used: ${parsed.reason}.`);
  const { host } = parsed;
  // The node's own error text is passed on, but never anything that repeats
  // the address or one of its parts.
  const clean = nodeAddressRedactor(parsed);
  let id = 0;
  let requests = 0;

  async function transport(method, params) {
    if (!READ_METHODS.includes(method)) {
      throw new NodeError(`The shop's node connection is read-only and does not send ${method}; nothing was sent to ${host}.`);
    }
    requests += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(parsed.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: controller.signal,
      });
    } catch (error) {
      const why = controller.signal.aborted ? `no answer within ${Math.round(timeoutMs / 1000)} seconds` : 'the connection failed';
      void error; // The platform's text may repeat the address, so it is not shown.
      throw new NodeError(`The node at ${host} did not answer ${method} (${why}).`);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) throw new NodeError(`The node at ${host} answered ${method} with HTTP ${response.status}.`);
    let body;
    try {
      body = await response.json();
    } catch {
      throw new NodeError(`The node at ${host} answered ${method} with something that is not JSON.`);
    }
    if (body === null || typeof body !== 'object') throw new NodeError(`The node at ${host} answered ${method} with something that is not a JSON-RPC answer.`);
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
    /** How many requests were sent (for the checks). */
    get requests() {
      return requests;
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
