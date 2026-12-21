// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// A STAND-IN Ethereum Sepolia JSON-RPC node for slice p32-5c (see README.md
// in this folder): an HTTP server on 127.0.0.1 that answers the JSON-RPC
// methods x402's reference facilitator sends through viem, over the
// demonstration's stand-in chain (demo/agent-purchase/stand-ins/chain.mjs:
// the stand-in test USDC with its ERC-3009 rules, the stand-in regular and
// smart accounts). It is this project's own code, runs outside the sandbox,
// and reaches no network.
//
// What each method does here, and how that differs from a real node:
//  - eth_chainId: Sepolia's id, 0xaa36a7.
//  - eth_blockNumber, eth_getBlockByNumber: the stand-in chain's block
//    number; a block object with made-up hashes, the wall-clock time, and a
//    base fee this file sets (1 gwei unless a run changes it). It lists no
//    transactions.
//  - eth_getCode: the stand-in chain's answer: placeholder bytes (0x6002 for
//    the token, 0x6001 for a deployed stand-in smart account), "0x" for an
//    address without code. Not real bytecode.
//  - eth_call: the stand-in chain's model of the token and of Kernel v3.3's
//    ERC-1271 isValidSignature. A call to an address the stand-in chain does
//    not know answers "0x", as a real node answers a call to an address
//    without code. A revert is answered as a real node answers it: JSON-RPC
//    error 3, "execution reverted: <reason>", with the ABI encoding of
//    Error(string) as its data. The reasons are the stand-in's own words,
//    shorter than the real token's (no "FiatTokenV2: " prefix).
//  - The token's (v, r, s) form of transferWithAuthorization, which x402's
//    reference sends for a 65-byte signature
//    (mechanisms/evm/src/exact/facilitator/eip3009-utils.ts lines 333-362 at
//    x402 commit 6025422), is not modelled by the stand-in chain, which knows
//    the bytes form only. This node rewrites such a call into the bytes form
//    with the signature r || s || v, which is what the token's internal
//    (v, r, s) function does (circlefin/stablecoin-evm at 574b947, EIP3009.sol
//    lines 84-104: `abi.encodePacked(r, s, v)`), and then lets the stand-in
//    chain apply its rules. Every such rewrite is counted. The token's public
//    (v, r, s) function itself was not read.
//  - eth_estimateGas: runs the call first (so a call that would revert gets
//    the revert), then answers a made-up 90,000.
//  - eth_maxPriorityFeePerGas, eth_gasPrice: made-up figures (0.1 gwei; base
//    fee plus that).
//  - eth_getTransactionCount: the number of transactions this node has
//    included from the address.
//  - eth_getBalance: test ETH this node keeps for each address (the
//    facilitator starts with 0.005, as the mock company's account held).
//  - eth_sendRawTransaction: reads the signed EIP-1559 transaction back
//    (demo/agent-purchase/stand-ins/raw-transaction.mjs, whose reading the
//    engine confirms by re-encoding), refuses another chain id, a nonce that
//    is not the sender's next, and a sender who cannot pay gas limit x max fee,
//    then has the stand-in chain include it at once, under its real hash, sent
//    from the account that signed it, and charges the fee (the stand-in
//    chain's fixed 60,000 gas used x the effective gas price). A transaction
//    that reverts is still included, as on a real chain.
//  - eth_getTransactionReceipt, eth_getTransactionByHash: the stand-in
//    chain's receipt, completed with the members a node returns (cumulative
//    gas, effective gas price, an empty logs bloom, type 0x2); the
//    transaction as sent.
//  - Anything else: JSON-RPC error -32601, and the method is recorded as
//    unanswered.
// Every request is recorded (method and order), so a run can list exactly
// what x402's code asked.
//
// Settings a run changes for its controls (slice p32-5d), each off by default:
//  - chainIdOverride: eth_chainId answers this hex string instead (a node of
//    another chain);
//  - hideReceipts: eth_getTransactionReceipt answers null, as a node answers
//    for a transaction it has not seen included (the transaction is included
//    all the same; the run turns this off again);
//  - dropNextBroadcastAnswer: the next eth_sendRawTransaction is carried out
//    (the transaction is included), and then the connection is closed without
//    an answer, as when an answer is lost;
//  - alterReceipt: a function given each receipt eth_getTransactionReceipt
//    is about to answer (or null), whose answer is sent instead: a node that
//    shows a receipt that does not pay the order (the run's negative control
//    of its own reading of x402's PAYMENT-RESPONSE).

import http from 'node:http';
import { StandInRevert } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { decodeSignedEip1559 } from '../../../../demo/agent-purchase/stand-ins/raw-transaction.mjs';
import { ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR, selector, toBytes, toHex, toWord } from '../../../../demo/agent-purchase/engine.mjs';
// demo:agent-purchase end
// demo:agent-purchase begin

/** The (v, r, s) form's selector: transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32). */
export const VRS_SELECTOR = toHex(selector('transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)'));
/** The bytes form's selector, as the engine names it. */
export const BYTES_SELECTOR = ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR;

const ERROR_STRING_SELECTOR = '0x08c379a0';
const hex = (n) => '0x' + BigInt(n).toString(16);
const word = (n) => toHex(toWord(BigInt(n))).slice(2);

/** The ABI encoding of Error(string), as a node returns a revert's data. */
export function revertData(reason) {
  const bytes = new TextEncoder().encode(reason);
  const padded = new Uint8Array(Math.ceil(bytes.length / 32) * 32);
  padded.set(bytes);
  return ERROR_STRING_SELECTOR + word(32) + word(bytes.length) + toHex(padded).slice(2);
}

/**
 * Rewrites the token's (v, r, s) form into the bytes form with r || s || v,
 * as the token's internal function does; answers other data unchanged.
 * Answers { data, rewritten }.
 */
export function bytesFormOf(dataHex) {
  const data = toBytes(dataHex);
  if (toHex(data.slice(0, 4)) !== VRS_SELECTOR) return { data: dataHex, rewritten: false };
  if (data.length !== 4 + 9 * 32) throw new StandInRevert('calldata of the (v, r, s) form has the wrong length');
  const w = (i) => data.slice(4 + 32 * i, 4 + 32 * (i + 1));
  const vWord = BigInt(toHex(w(6)));
  if (vWord > 255n) throw new StandInRevert('v does not fit in uint8');
  const packed = new Uint8Array(96);
  packed.set(w(7), 0); // r
  packed.set(w(8), 32); // s
  packed[64] = Number(vWord); // v
  const head = [0, 1, 2, 3, 4, 5].map((i) => toHex(w(i)).slice(2)).join('');
  const out = BYTES_SELECTOR + head + word(7 * 32) + word(65) + toHex(packed).slice(2);
  return { data: out, rewritten: true };
}

/**
 * @param {object} options
 * @param {import('../../../../demo/agent-purchase/stand-ins/chain.mjs').StandInChain} options.chain
 * @param {Record<string, bigint>} [options.ethBalances] test ETH by address (wei) at the start
 */
export function createStandInNode({ chain, ethBalances = {} }) {
  const settings = {
    baseFeePerGas: 1_000_000_000n,
    priorityFeePerGas: 100_000_000n,
    gasEstimate: 90_000n,
    chainIdOverride: null,
    hideReceipts: false,
    dropNextBroadcastAnswer: false,
    alterReceipt: null,
  };
  /** How many broadcast answers were dropped on purpose. */
  let droppedAnswers = 0;
  /** Every request in order: { method, at }. */
  const requests = [];
  /** Methods asked that this node does not answer. */
  const unanswered = [];
  /** Every eth_call and eth_estimateGas, in order: { method, to, selector, rewritten, outcome }. */
  const calls = [];
  /** Transactions this node included, in order. */
  const transactions = [];
  const byHash = new Map();
  const nonces = new Map();
  const eth = new Map(Object.entries(ethBalances).map(([a, v]) => [a.toLowerCase(), v]));
  let rewrites = 0;

  const ethOf = (address) => eth.get(String(address).toLowerCase()) ?? 0n;
  const nonceOf = (address) => nonces.get(String(address).toLowerCase()) ?? 0n;

  function revertError(error) {
    return { code: 3, message: `execution reverted: ${error.reason}`, data: revertData(error.reason) };
  }

  /** eth_call against the stand-in chain, with the (v, r, s) rewrite; "0x" for an address it does not know. */
  function call(to, dataHex, method = 'eth_call') {
    const entry = { method, to, selector: typeof dataHex === 'string' ? dataHex.slice(0, 10) : null, rewritten: false, outcome: null };
    calls.push(entry);
    const { data, rewritten } = bytesFormOf(dataHex);
    entry.rewritten = rewritten;
    if (rewritten) rewrites += 1;
    try {
      const result = chain.call(to, data);
      entry.outcome = result.length > 66 ? `${result.slice(0, 66)}...` : result;
      return result;
    } catch (error) {
      if (error instanceof StandInRevert && /^nothing at /.test(error.reason) && !chain.hasCode(to)) {
        entry.outcome = '0x (no code at the address)';
        return '0x';
      }
      entry.outcome = error instanceof StandInRevert ? `reverted: ${error.reason}` : `failed: ${error?.message}`;
      throw error;
    }
  }

  function block(tag) {
    const number = tag === 'latest' || tag === 'pending' || tag === undefined ? chain.blockNumber : BigInt(tag);
    return {
      number: hex(number),
      hash: '0x' + word(number + 0x5eed0000n),
      parentHash: '0x' + word(number + 0x5eed0000n - 1n),
      timestamp: hex(Math.floor(Date.now() / 1000)),
      baseFeePerGas: hex(settings.baseFeePerGas),
      gasLimit: hex(30_000_000n),
      gasUsed: '0x0',
      miner: '0x' + '00'.repeat(20),
      nonce: '0x0000000000000000',
      difficulty: '0x0',
      extraData: '0x',
      logsBloom: '0x' + '00'.repeat(256),
      sha3Uncles: '0x' + '00'.repeat(32),
      stateRoot: '0x' + '00'.repeat(32),
      receiptsRoot: '0x' + '00'.repeat(32),
      transactionsRoot: '0x' + '00'.repeat(32),
      size: '0x0',
      transactions: [],
      uncles: [],
    };
  }

  function sendRaw(raw) {
    const read = decodeSignedEip1559(raw);
    const { tx, sender, hash } = read;
    if (tx.chainId !== chain.chainId) return { error: { code: -32000, message: `the stand-in node refuses: chain id ${tx.chainId} is not ${chain.chainId}` } };
    if (tx.nonce !== nonceOf(sender)) return { error: { code: -32000, message: `the stand-in node refuses: nonce ${tx.nonce} is not the sender's next nonce ${nonceOf(sender)}` } };
    const maxCost = tx.gasLimit * tx.maxFeePerGas + tx.value;
    if (ethOf(sender) < maxCost) return { error: { code: -32000, message: `the stand-in node refuses: the sender holds ${ethOf(sender)} wei, less than gas limit x max fee + value (${maxCost} wei)` } };
    if (tx.maxFeePerGas < settings.baseFeePerGas) return { error: { code: -32000, message: 'the stand-in node refuses: max fee per gas is below the base fee' } };
    const { data, rewritten } = bytesFormOf(toHex(tx.data));
    if (rewritten) rewrites += 1;
    chain.sendTransaction(sender, { to: tx.to, data, value: hex(tx.value) }, { hash });
    const receipt = chain.receipts.get(hash.toLowerCase());
    const tip = tx.maxFeePerGas - settings.baseFeePerGas < tx.maxPriorityFeePerGas ? tx.maxFeePerGas - settings.baseFeePerGas : tx.maxPriorityFeePerGas;
    const effectiveGasPrice = settings.baseFeePerGas + tip;
    const fee = BigInt(receipt.gasUsed) * effectiveGasPrice;
    eth.set(sender.toLowerCase(), ethOf(sender) - fee);
    nonces.set(sender.toLowerCase(), nonceOf(sender) + 1n);
    const record = {
      hash,
      sender,
      to: tx.to,
      nonce: tx.nonce,
      selector: toHex(tx.data.slice(0, 4)),
      form: rewritten ? 'transferWithAuthorization (v, r, s)' : toHex(tx.data.slice(0, 4)) === BYTES_SELECTOR ? 'transferWithAuthorization (bytes signature)' : 'other',
      gasLimit: tx.gasLimit,
      maxFeePerGas: tx.maxFeePerGas,
      maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
      effectiveGasPrice,
      fee,
      status: receipt.status,
      logs: receipt.logs,
      raw,
      tx,
    };
    transactions.push(record);
    byHash.set(hash.toLowerCase(), record);
    return { result: hash };
  }

  function fullReceipt(hash) {
    const record = byHash.get(String(hash).toLowerCase());
    const receipt = chain.receipts.get(String(hash).toLowerCase());
    if (!receipt || !record) return null;
    const { timestamp: _t, ...shape } = receipt;
    return {
      ...structuredClone(shape),
      cumulativeGasUsed: receipt.gasUsed,
      effectiveGasPrice: hex(record.effectiveGasPrice),
      contractAddress: null,
      logsBloom: '0x' + '00'.repeat(256),
      type: '0x2',
    };
  }

  function transactionByHash(hash) {
    const record = byHash.get(String(hash).toLowerCase());
    if (!record) return null;
    const receipt = chain.receipts.get(record.hash.toLowerCase());
    const { tx } = record;
    const sig = decodeSignedEip1559(record.raw).signature;
    return {
      hash: record.hash,
      type: '0x2',
      chainId: hex(tx.chainId),
      nonce: hex(tx.nonce),
      from: record.sender,
      to: tx.to,
      value: hex(tx.value),
      input: toHex(tx.data),
      gas: hex(tx.gasLimit),
      maxFeePerGas: hex(tx.maxFeePerGas),
      maxPriorityFeePerGas: hex(tx.maxPriorityFeePerGas),
      gasPrice: hex(record.effectiveGasPrice),
      accessList: [],
      blockHash: receipt.blockHash,
      blockNumber: receipt.blockNumber,
      transactionIndex: '0x0',
      v: hex(sig.yParity),
      yParity: hex(sig.yParity),
      r: toHex(sig.r),
      s: toHex(sig.s),
    };
  }

  async function answer(method, params = []) {
    try {
      switch (method) {
        case 'eth_chainId':
          return { result: settings.chainIdOverride ?? hex(chain.chainId) };
        case 'eth_blockNumber':
          return { result: hex(chain.blockNumber) };
        case 'eth_getBlockByNumber':
          return { result: block(params[0]) };
        case 'eth_getCode':
          return { result: await chain.transport('eth_getCode', [params[0]]) };
        case 'eth_call': {
          const [request] = params;
          return { result: call(request.to, request.data ?? request.input) };
        }
        case 'eth_estimateGas': {
          const [request] = params;
          call(request.to, request.data ?? request.input ?? '0x', 'eth_estimateGas');
          return { result: hex(settings.gasEstimate) };
        }
        case 'eth_maxPriorityFeePerGas':
          return { result: hex(settings.priorityFeePerGas) };
        case 'eth_gasPrice':
          return { result: hex(settings.baseFeePerGas + settings.priorityFeePerGas) };
        case 'eth_getTransactionCount':
          return { result: hex(nonceOf(params[0])) };
        case 'eth_getBalance':
          return { result: hex(ethOf(params[0])) };
        case 'eth_sendRawTransaction':
          return sendRaw(params[0]);
        case 'eth_getTransactionReceipt':
          if (settings.hideReceipts) return { result: null };
          return { result: settings.alterReceipt ? settings.alterReceipt(fullReceipt(params[0])) : fullReceipt(params[0]) };
        case 'eth_getTransactionByHash':
          return { result: transactionByHash(params[0]) };
        default:
          unanswered.push(method);
          return { error: { code: -32601, message: `the stand-in node does not answer ${method}` } };
      }
    } catch (error) {
      if (error instanceof StandInRevert) return { error: revertError(error) };
      return { error: { code: -32603, message: `the stand-in node failed: ${error?.message ?? String(error)}` } };
    }
  }

  async function one(request) {
    requests.push({ method: String(request?.method), at: Date.now() });
    const outcome = await answer(request?.method, request?.params);
    return outcome.error ? { jsonrpc: '2.0', id: request?.id ?? null, error: outcome.error } : { jsonrpc: '2.0', id: request?.id ?? null, result: outcome.result };
  }

  /** Answers one JSON-RPC body (a request or a batch). */
  async function handle(body) {
    if (Array.isArray(body)) return Promise.all(body.map(one));
    return one(body);
  }

  let server = null;
  return {
    settings,
    requests,
    unanswered,
    calls,
    transactions,
    handle,
    ethOf,
    nonceOf,
    get rewrites() {
      return rewrites;
    },
    get droppedAnswers() {
      return droppedAnswers;
    },
    /** How many times each method was asked, in the order first asked. */
    methodCounts() {
      const counts = new Map();
      for (const r of requests) counts.set(r.method, (counts.get(r.method) ?? 0) + 1);
      return [...counts.entries()];
    },
    /** Listens on 127.0.0.1 only. Answers { url, address }. */
    listen(port) {
      server = http.createServer((req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'JSON-RPC over POST only' }));
          return;
        }
        let text = '';
        req.setEncoding('utf8');
        req.on('data', (chunk) => (text += chunk));
        req.on('end', async () => {
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }));
            return;
          }
          const drop = settings.dropNextBroadcastAnswer && body?.method === 'eth_sendRawTransaction';
          const out = await handle(body);
          if (drop) {
            // Carried out, then no answer: the connection is closed.
            settings.dropNextBroadcastAnswer = false;
            droppedAnswers += 1;
            req.socket.destroy();
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(out));
        });
      });
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          const a = server.address();
          resolve({ url: `http://${a.address}:${a.port}`, address: a });
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        if (!server) return resolve();
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
// demo:agent-purchase end
