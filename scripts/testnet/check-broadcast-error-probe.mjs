/**
 * Offline check of scripts/testnet/broadcast-error-probe.mjs (phase 33, slice
 * p33-21c). No network: every node is a stand-in HTTP server on 127.0.0.1
 * started here. The transaction is a real signed EIP-1559 transaction made
 * here with a throwaway key generated at run time (never a key from a file),
 * so the probe's proof (rebuild, keccak256, signer) runs for real.
 *
 * What it shows: the inputs and their refusals; the proof and each of its
 * refusals (a changed value, a changed signature, a legacy or set-code
 * transaction, another transaction under the asked hash, too few
 * confirmations, a sender nonce not above the transaction's, no block, no
 * receipt, another chain); that the dry run sends nothing; that the allow-list
 * refuses other methods, other bytes and a third send; and, for each way a
 * node answers the re-broadcast ("already known", "nonce too low",
 * "replacement transaction underpriced", HTTP 429, HTTP 503, a dropped
 * connection, no answer, a result with the hash), what the probe reports for
 * the node and for the app's own rule (app/src/wallet/send.ts
 * broadcastUnlisted). That no node address is ever printed, only its host.
 *
 * The wordings of the stand-ins: "already known" and "nonce too low: next
 * nonce N, tx nonce M" are go-ethereum's, as cited at source in
 * app/src/wallet/send.ts (nodeSaysAlreadyKnown, nodeSaysNonceTooLow).
 * "replacement transaction underpriced" is go-ethereum's
 * ErrReplaceUnderpriced as commonly quoted; it was NOT checked against
 * go-ethereum's source in this slice, and the rule relies on no wording for
 * it (it goes to the lookup). The HTTP 429 and 503 bodies are made up.
 *
 * Not registered in scripts/ci/suites.mjs: no script under scripts/testnet has
 * a registered check, so this one is run by hand:
 *   node scripts/testnet/check-broadcast-error-probe.mjs [--verbose]
 * (--verbose prints every run's output). It prints "N passed, M failed" and exits non-zero on a failure.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const probe = await import(pathToFileURL(path.join(here, 'broadcast-error-probe.mjs')).href);
const engine = await import(pathToFileURL(path.resolve(here, '../../packages/chains-evm/dist/index.js')).href);
const {
  ALLOWED_METHODS,
  MAX_SENDS_PER_NODE,
  RequestRefused,
  armGuard,
  checkRequest,
  makeGuard,
  parseOptions,
  rebuildRaw,
  runProbe,
} = probe;

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

const hex = (bytes) => '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const q = (n) => '0x' + BigInt(n).toString(16);

// ---------------------------------------------------------------------------
// A real signed transaction with a throwaway key made now
// ---------------------------------------------------------------------------

const key = secp256k1.utils.randomSecretKey();
const sender = engine.toChecksumAddress
  ? engine.toChecksumAddress(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).slice(12))
  : hex(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).slice(12));

function signTx(fields) {
  const digest = engine.eip1559SigningHash(fields);
  const sig = secp256k1.sign(digest, key, { prehash: false, format: 'recovered' });
  const signature = { yParity: sig[0], r: sig.slice(1, 33), s: sig.slice(33, 65) };
  const signed = engine.serializeSignedEip1559(fields, signature);
  return { fields, signature, rawHex: signed.rawHex, hash: signed.txHash.toLowerCase() };
}

const BLOCK = 1000n;
const BLOCK_HASH = '0x' + 'ab'.repeat(32);
const baseFields = {
  chainId: 11155111n,
  nonce: 5n,
  maxPriorityFeePerGas: 1_000_000n,
  maxFeePerGas: 2_000_000_000n,
  gasLimit: 30_000n,
  to: '0x000000000000000000000000000000000000dEaD',
  value: 1000n,
  data: new Uint8Array([0xca, 0xfe]),
  accessList: [{ address: '0x00000000000000000000000000000000000000aa', storageKeys: ['0x' + '01'.padStart(64, '0')] }],
};
const A = signTx(baseFields);
const B = signTx({ ...baseFields, nonce: 6n }); // another transaction of the same sender
// A contract creation (no recipient) of the same sender.
const C = signTx({ ...baseFields, to: undefined, nonce: 4n, data: new Uint8Array([0x60, 0x00, 0x60, 0x00, 0xf3]) });

function nodeTxObject(t, overrides = {}) {
  const f = t.fields;
  return {
    hash: t.hash,
    type: '0x2',
    chainId: q(f.chainId),
    nonce: q(f.nonce),
    maxPriorityFeePerGas: q(f.maxPriorityFeePerGas),
    maxFeePerGas: q(f.maxFeePerGas),
    gas: q(f.gasLimit),
    gasPrice: q(f.maxFeePerGas),
    to: f.to ? f.to.toLowerCase() : null,
    value: q(f.value),
    input: hex(f.data),
    accessList: f.accessList,
    v: q(t.signature.yParity),
    yParity: q(t.signature.yParity),
    r: q(BigInt(hex(t.signature.r))),
    s: q(BigInt(hex(t.signature.s))),
    from: sender.toLowerCase(),
    blockHash: BLOCK_HASH,
    blockNumber: q(BLOCK),
    transactionIndex: '0x0',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Stand-in nodes on 127.0.0.1
// ---------------------------------------------------------------------------

const SECRET_PATH = `/v3/k${Math.random().toString(36).slice(2)}zz`;
const servers = [];

/**
 * A stand-in node. `send` says how it answers eth_sendRawTransaction;
 * `lookupAfterSend` how it answers eth_getTransactionByHash once a send has
 * arrived ('normal', 'null', 'http500', 'drop'); `afterSend` overrides the
 * chain's facts once a send has arrived (for the second look); `state`
 * overrides the chain's facts. `senderNonceByTag` (in `state`) answers
 * eth_getTransactionCount by its block tag; a tag it does not list is
 * answered with a JSON-RPC error.
 */
async function startNode({ send = 'already-known', lookupAfterSend = 'normal', afterSend = {}, state = {} } = {}) {
  const s = {
    chainId: q(11155111n),
    tx: nodeTxObject(A),
    receipt: { transactionHash: A.hash, blockHash: BLOCK_HASH, blockNumber: q(BLOCK), status: '0x1' },
    head: BLOCK + 20n,
    senderNonce: 6n,
    ...state,
  };
  const seen = { methods: [], sends: [], countTags: [] };
  let sent = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url !== SECRET_PATH) {
        res.writeHead(404).end();
        return;
      }
      const msg = JSON.parse(body);
      seen.methods.push(msg.method);
      const reply = (obj, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...obj }));
      };
      const error = (code, message) => reply({ error: { code, message } });
      switch (msg.method) {
        case 'eth_chainId':
          return reply({ result: s.chainId });
        case 'eth_blockNumber':
          return reply({ result: q(s.head) });
        case 'eth_getTransactionCount':
          seen.countTags.push(msg.params[1]);
          if (s.senderNonceByTag) {
            const byTag = s.senderNonceByTag[msg.params[1]];
            return byTag === undefined ? error(-32602, 'stand-in: unknown block tag') : reply({ result: q(byTag) });
          }
          return reply({ result: q(s.senderNonce) });
        case 'eth_getTransactionReceipt':
          if (sent && 'receipt' in afterSend) return reply({ result: afterSend.receipt });
          return reply({ result: s.receipt });
        case 'eth_getTransactionByHash':
          if (sent && lookupAfterSend === 'null') return reply({ result: null });
          if (sent && lookupAfterSend === 'http500') {
            res.writeHead(500).end('oops');
            return undefined;
          }
          if (sent && lookupAfterSend === 'drop') {
            req.socket.destroy();
            return undefined;
          }
          if (sent && 'tx' in afterSend) return reply({ result: afterSend.tx });
          return reply({ result: msg.params[0] === s.tx.hash ? s.tx : null });
        case 'eth_sendRawTransaction':
          sent = true;
          seen.sends.push(msg.params);
          switch (send) {
            case 'already-known':
              return error(-32000, 'already known');
            case 'nonce-too-low':
              return error(-32000, 'nonce too low: next nonce 6, tx nonce 5');
            case 'underpriced':
              return error(-32000, 'replacement transaction underpriced');
            case 'echo-url':
              return error(-32000, `rejected by http://${req.headers.host}${SECRET_PATH} (see https://example.invalid/docs/limits?key=abc)`);
            case '429':
              res.writeHead(429, { 'content-type': 'text/plain' });
              res.end('Too Many Requests');
              return undefined;
            case '503':
              res.writeHead(503, { 'content-type': 'text/plain' });
              res.end('Service Unavailable');
              return undefined;
            case 'drop':
              req.socket.destroy();
              return undefined;
            case 'hang':
              return undefined;
            case 'result':
              return reply({ result: A.hash });
            default:
              return error(-32603, 'stand-in: unknown mode');
          }
        default:
          return error(-32601, 'method not found');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const url = `http://127.0.0.1:${server.address().port}${SECRET_PATH}`;
  return { url, seen, server };
}

async function stopAll() {
  for (const s of servers.splice(0)) {
    s.closeAllConnections?.();
    await new Promise((r) => s.close(r));
  }
}

const allOutput = [];
const VERBOSE = process.argv.includes('--verbose');
async function run(env, argv, extra = {}) {
  const lines = [];
  if (VERBOSE) console.log('\n--- a run of the probe ---');
  const result = await runProbe({
    env,
    argv,
    print: (l) => {
      lines.push(l);
      allOutput.push(l);
      if (VERBOSE) console.log(l);
    },
    ...extra,
  });
  return { ...result, lines, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// 1. Inputs
// ---------------------------------------------------------------------------

{
  const n = 'https://node.example/v3/abc';
  check('inputs: no hash refused', !parseOptions({ BROADCAST_PROBE_NODES: n }, []).ok);
  check('inputs: a short hash refused', !parseOptions({ BROADCAST_PROBE_NODES: n }, ['0x1234']).ok);
  check('inputs: no node refused', !parseOptions({}, [A.hash]).ok);
  check('inputs: http to a remote host refused', !parseOptions({ BROADCAST_PROBE_NODES: 'http://node.example/x' }, [A.hash]).ok);
  check('inputs: a non-URL refused', !parseOptions({ BROADCAST_PROBE_NODES: 'node.example' }, [A.hash]).ok);
  check('inputs: a user name in the address refused', !parseOptions({ BROADCAST_PROBE_NODES: 'https://u:p@node.example/' }, [A.hash]).ok);
  const bad = parseOptions({ BROADCAST_PROBE_NODES: 'ftp://node.example/secretpath' }, [A.hash]);
  check('inputs: a refusal does not print the path', !bad.ok && !bad.reason.includes('secretpath'), bad.reason);
  check('inputs: argument and variable differing refused', !parseOptions({ BROADCAST_PROBE_NODES: n, BROADCAST_PROBE_TX: B.hash }, [A.hash]).ok);
  check('inputs: two arguments refused', !parseOptions({ BROADCAST_PROBE_NODES: n }, [A.hash, A.hash]).ok);
  const nine = Array.from({ length: 9 }, (_, i) => `https://n${i}.example/`).join(',');
  check('inputs: more than eight nodes refused', !parseOptions({ BROADCAST_PROBE_NODES: nine }, [A.hash]).ok);
  check('inputs: confirmations 0 refused', !parseOptions({ BROADCAST_PROBE_NODES: n, BROADCAST_PROBE_MIN_CONFIRMATIONS: '0' }, [A.hash]).ok);
  check('inputs: confirmations "x" refused', !parseOptions({ BROADCAST_PROBE_NODES: n, BROADCAST_PROBE_MIN_CONFIRMATIONS: 'x' }, [A.hash]).ok);
  const ok = parseOptions({ BROADCAST_PROBE_NODES: n }, [A.hash.toUpperCase().replace('0X', '0x')]);
  check('inputs: a good run parses', ok.ok && ok.nodes.length === 1 && ok.nodes[0].host === 'node.example');
  check('inputs: the default minimum is 12', ok.ok && ok.minConfirmations === 12);
  check('inputs: no switch is a dry run', ok.ok && ok.send === false);
  check('inputs: the switch "true" is a dry run', parseOptions({ BROADCAST_PROBE_NODES: n, BROADCAST_PROBE_SEND: 'true' }, [A.hash]).send === false);
  check('inputs: the switch "1" sends', parseOptions({ BROADCAST_PROBE_NODES: n, BROADCAST_PROBE_SEND: '1' }, [A.hash]).send === true);
  check('inputs: the hash from the variable', parseOptions({ BROADCAST_PROBE_NODES: n, BROADCAST_PROBE_TX: A.hash }, []).txHash === A.hash);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p33-21c-'));
  try {
    const one = path.join(dir, 'one');
    const two = path.join(dir, 'two');
    fs.writeFileSync(one, `${n}\n`);
    fs.writeFileSync(two, `${n}\n${n}\n`);
    const fromFile = parseOptions({ BROADCAST_PROBE_NODE_FILES: one }, [A.hash]);
    check('inputs: a node from a file', fromFile.ok && fromFile.nodes[0].url === n);
    const twoLines = parseOptions({ BROADCAST_PROBE_NODE_FILES: two }, [A.hash]);
    check('inputs: a file of two lines refused', !twoLines.ok);
    check('inputs: a missing file refused', !parseOptions({ BROADCAST_PROBE_NODE_FILES: path.join(dir, 'none') }, [A.hash]).ok);
    const both = parseOptions({ BROADCAST_PROBE_NODES: n, BROADCAST_PROBE_NODE_FILES: one }, [A.hash]);
    check('inputs: the same address twice is one node', both.ok && both.nodes.length === 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 2. The rebuild
// ---------------------------------------------------------------------------

{
  const r = await rebuildRaw(nodeTxObject(A));
  check('rebuild: the raw bytes are the signed bytes', r.rawHex === A.rawHex.toLowerCase());
  check('rebuild: keccak256 is the hash', r.hash === A.hash);
  check('rebuild: the signer is the sender', r.signer.toLowerCase() === sender.toLowerCase());
  const noYParity = nodeTxObject(A);
  delete noYParity.yParity;
  check('rebuild: v alone is enough', (await rebuildRaw(noYParity)).hash === A.hash);
  let threw = false;
  try {
    await rebuildRaw(nodeTxObject(A, { v: '0x0', yParity: '0x1' }));
  } catch {
    threw = true;
  }
  check('rebuild: v and yParity differing refused', threw);
  threw = false;
  try {
    await rebuildRaw(nodeTxObject(A, { type: '0x0' }));
  } catch {
    threw = true;
  }
  check('rebuild: a legacy transaction refused', threw);
}

// ---------------------------------------------------------------------------
// 3. The proof refuses, and then nothing is sent
// ---------------------------------------------------------------------------

const otherR = (() => {
  const r = BigInt(hex(A.signature.r));
  return q(r === 1n ? 2n : r - 1n);
})();
const proofCases = [
  ['a changed value', { tx: nodeTxObject(A, { value: q(1001n) }) }],
  ['a changed signature (r)', { tx: nodeTxObject(A, { r: otherR }) }],
  ['a changed signature (s)', { tx: nodeTxObject(A, { s: q(BigInt(hex(A.signature.s)) - 1n) }) }],
  ['a sender other than the signer', { tx: nodeTxObject(A, { from: '0x' + '11'.repeat(20) }) }],
  ['a changed signature (parity)', { tx: nodeTxObject(A, { v: q(1 - A.signature.yParity), yParity: q(1 - A.signature.yParity) }) }],
  ['a legacy transaction', { tx: nodeTxObject(A, { type: '0x0' }) }],
  ['a set-code transaction', { tx: nodeTxObject(A, { type: '0x4' }) }],
  // The sender's nonce is above B's too, so only the hash check can refuse it.
  ['another transaction of the same sender under the asked hash', { tx: nodeTxObject(B, { hash: A.hash }), senderNonce: 7n }],
  ['another chain id in the transaction', { tx: nodeTxObject(A, { chainId: q(1n) }) }],
  ['a node on another chain', { chainId: q(1n) }],
  ['too few confirmations', { head: BLOCK + 10n }],
  ['a sender nonce equal to the transaction\'s', { senderNonce: 5n }],
  ['a sender nonce below the transaction\'s', { senderNonce: 2n }],
  // The nonce is read at "latest": pending above, latest not, must refuse.
  ['a latest nonce not above the transaction\'s (pending above)', { senderNonceByTag: { latest: 5n, pending: 6n } }],
  ['a transaction in no block', { tx: nodeTxObject(A, { blockHash: null, blockNumber: null }) }],
  ['no receipt', { receipt: null }],
  ['a receipt in another block', { receipt: { transactionHash: A.hash, blockHash: '0x' + 'cd'.repeat(32), blockNumber: q(BLOCK), status: '0x1' } }],
  ['a receipt for another transaction', { receipt: { transactionHash: B.hash, blockHash: BLOCK_HASH, blockNumber: q(BLOCK), status: '0x1' } }],
  ['an unknown transaction', { tx: nodeTxObject(B) }],
];
for (const [name, state] of proofCases) {
  const node = await startNode({ state });
  const r = await run({ BROADCAST_PROBE_NODES: node.url, BROADCAST_PROBE_SEND: '1' }, [A.hash]);
  check(`proof refuses ${name}: exit 3`, r.code === 3, `code ${r.code}\n${r.text}`);
  check(`proof refuses ${name}: nothing sent`, node.seen.sends.length === 0 && !node.seen.methods.includes('eth_sendRawTransaction'));
  check(`proof refuses ${name}: says so`, /proof FAILED/.test(r.text) && /nothing was sent/.test(r.text), r.text);
}
{
  // Exactly the minimum passes; one fewer fails.
  const edge = await startNode({ state: { head: BLOCK + 11n } });
  const r = await run({ BROADCAST_PROBE_NODES: edge.url }, [A.hash]);
  check('proof: exactly 12 confirmations pass', r.code === 0 && /12 confirmations/.test(r.text), r.text);
  check('proof: the sender nonce is asked at "latest" only', edge.seen.countTags.length === 1 && edge.seen.countTags[0] === 'latest', JSON.stringify(edge.seen.countTags));
}
{
  // The tag pinned: "latest" above the transaction's nonce and "pending" not
  // passes (a transaction that is included; the pending answer is ignored).
  const tagged = await startNode({ state: { senderNonceByTag: { latest: 6n, pending: 5n } } });
  const r = await run({ BROADCAST_PROBE_NODES: tagged.url }, [A.hash]);
  check('proof: latest above and pending not passes', r.code === 0 && /the sender's nonce now 6/.test(r.text), r.text);
}
{
  // A contract creation (no `to`), signed here with the throwaway key.
  const rebuilt = await rebuildRaw(nodeTxObject(C));
  check('creation: the rebuilt bytes are the signed bytes', rebuilt.rawHex === C.rawHex.toLowerCase(), `${rebuilt.rawHex} vs ${C.rawHex}`);
  check('creation: keccak256 is the hash', rebuilt.hash === C.hash);
  check('creation: the signer is the sender', rebuilt.signer.toLowerCase() === sender.toLowerCase());
  const node = await startNode({
    state: {
      tx: nodeTxObject(C),
      receipt: { transactionHash: C.hash, blockHash: BLOCK_HASH, blockNumber: q(BLOCK), status: '0x1', contractAddress: '0x' + '22'.repeat(20) },
    },
  });
  const r = await run({ BROADCAST_PROBE_NODES: node.url }, [C.hash]);
  check('creation: the proof passes', r.code === 0 && /keccak256 equals the transaction hash/.test(r.text) && /nonce 4/.test(r.text), r.text);
  check('creation: the dry run sends nothing', node.seen.sends.length === 0);
  const live = await startNode({
    send: 'nonce-too-low',
    state: {
      tx: nodeTxObject(C),
      receipt: { transactionHash: C.hash, blockHash: BLOCK_HASH, blockNumber: q(BLOCK), status: '0x1', contractAddress: '0x' + '22'.repeat(20) },
    },
  });
  const rLive = await run({ BROADCAST_PROBE_NODES: live.url, BROADCAST_PROBE_SEND: '1' }, [C.hash]);
  check('creation: the live run sends exactly the signed bytes', rLive.code === 0 && live.seen.sends.length === 2 && live.seen.sends.every((p) => p[0] === C.rawHex), rLive.text);
  check('creation: the rule accepts it after the lookup', rLive.rows[0]?.verdict === 'accepted', rLive.text);
}
{
  // A stated minimum confirmations below the default.
  const low = await startNode({ state: { head: BLOCK + 2n } });
  const r2 = await run({ BROADCAST_PROBE_NODES: low.url, BROADCAST_PROBE_MIN_CONFIRMATIONS: '3' }, [A.hash]);
  check('proof: a stated minimum of 3 passes with 3', r2.code === 0, r2.text);
  const r3 = await run({ BROADCAST_PROBE_NODES: low.url, BROADCAST_PROBE_MIN_CONFIRMATIONS: '4' }, [A.hash]);
  check('proof: a stated minimum of 4 refuses 3', r3.code === 3, r3.text);
}
{
  // One node of two fails: nothing is sent to the good one either.
  const good = await startNode();
  const badNode = await startNode({ state: { head: BLOCK + 1n } });
  const r = await run({ BROADCAST_PROBE_NODES: `${good.url.replace('127.0.0.1', 'localhost')},${badNode.url}`, BROADCAST_PROBE_SEND: '1' }, [A.hash]);
  check('proof: one failing node stops every node', r.code === 3 && good.seen.sends.length === 0 && badNode.seen.sends.length === 0, r.text);
}

// ---------------------------------------------------------------------------
// 4. The dry run
// ---------------------------------------------------------------------------

for (const sw of [undefined, '', '0', 'true', 'yes', ' 1']) {
  const node = await startNode();
  const env = { BROADCAST_PROBE_NODES: node.url };
  if (sw !== undefined) env.BROADCAST_PROBE_SEND = sw;
  const r = await run(env, [A.hash]);
  check(`dry run (switch ${JSON.stringify(sw)}): exit 0`, r.code === 0, r.text);
  check(`dry run (switch ${JSON.stringify(sw)}): nothing sent`, node.seen.sends.length === 0 && !node.seen.methods.includes('eth_sendRawTransaction'));
  check(`dry run (switch ${JSON.stringify(sw)}): says so`, /DRY RUN: nothing is sent/.test(r.text) && /DRY RUN: nothing was sent/.test(r.text), r.text);
  check(`dry run (switch ${JSON.stringify(sw)}): only reads`, node.seen.methods.every((m) => ['eth_chainId', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_blockNumber', 'eth_getTransactionCount'].includes(m)));
}

// ---------------------------------------------------------------------------
// 5. The allow-list
// ---------------------------------------------------------------------------

{
  const refused = (guard, body, said = null) => {
    try {
      checkRequest(guard, body);
      return false;
    } catch (e) {
      return e instanceof RequestRefused && (said === null || said.test(e.message));
    }
  };
  check('allow-list: exactly the six methods', JSON.stringify([...ALLOWED_METHODS].sort()) === JSON.stringify(['eth_blockNumber', 'eth_chainId', 'eth_getTransactionByHash', 'eth_getTransactionCount', 'eth_getTransactionReceipt', 'eth_sendRawTransaction']));
  const g = makeGuard();
  for (const m of ['eth_sendTransaction', 'eth_call', 'eth_getBalance', 'eth_sign', 'personal_sign', 'eth_signTransaction', 'eth_sendUserOperation', 'eth_estimateGas', 'debug_traceTransaction', 'ETH_SENDRAWTRANSACTION', 'eth_sendRawTransactionSync', '']) {
    check(`allow-list: ${m || '(empty)'} refused`, refused(g, { jsonrpc: '2.0', id: 1, method: m, params: [] }));
  }
  check('allow-list: a batch refused as a batch', refused(g, [{ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }], /batch/));
  check('allow-list: a read let through', !refused(g, { method: 'eth_chainId', params: [] }));
  check('allow-list: a send before arming refused', refused(g, { method: 'eth_sendRawTransaction', params: [A.rawHex] }));
  // The bytes set but the switch's arming not given: refused for that reason.
  const unarmed = { ...makeGuard(), provenRawHex: A.rawHex };
  check('allow-list: proved bytes without arming refused', refused(unarmed, { method: 'eth_sendRawTransaction', params: [A.rawHex] }, /BROADCAST_PROBE_SEND=1/) && unarmed.sends === 0);
  armGuard(g, A.rawHex);
  check('allow-list: other bytes refused', refused(g, { method: 'eth_sendRawTransaction', params: [B.rawHex] }));
  check('allow-list: the bytes in other case refused', refused(g, { method: 'eth_sendRawTransaction', params: [A.rawHex.toUpperCase().replace('0X', '0x')] }));
  check('allow-list: a second parameter refused', refused(g, { method: 'eth_sendRawTransaction', params: [A.rawHex, 'x'] }));
  check('allow-list: no parameter refused', refused(g, { method: 'eth_sendRawTransaction', params: [] }));
  check('allow-list: a truncated copy refused', refused(g, { method: 'eth_sendRawTransaction', params: [A.rawHex.slice(0, -2)] }));
  check('allow-list: nothing counted for refusals', g.sends === 0);
  check('allow-list: the proved bytes let through once', !refused(g, { method: 'eth_sendRawTransaction', params: [A.rawHex] }));
  check('allow-list: and twice', !refused(g, { method: 'eth_sendRawTransaction', params: [A.rawHex] }));
  check('allow-list: the limit is two', MAX_SENDS_PER_NODE === 2);
  check('allow-list: a third send refused', refused(g, { method: 'eth_sendRawTransaction', params: [A.rawHex] }));
  check('allow-list: two counted', g.sends === 2);
  check('allow-list: refusals kept for the rule path', g.refusals.length >= 10);
}
{
  // Integrated: a guard that has already used its sends; the rule's own send
  // is refused, and the probe says so rather than reporting an outcome.
  const node = await startNode();
  const g = makeGuard();
  armGuard(g, A.rawHex);
  g.sends = MAX_SENDS_PER_NODE;
  let threw = null;
  try {
    await probe.runAppRule(node.url, A.rawHex, A.hash, g, {});
  } catch (e) {
    threw = e;
  }
  check('allow-list: a refused send in the rule path is not reported as an outcome', threw instanceof RequestRefused, String(threw));
  check('allow-list: and nothing reached the node', node.seen.sends.length === 0);
  const g2 = makeGuard();
  armGuard(g2, B.rawHex);
  threw = null;
  try {
    await probe.runAppRule(node.url, A.rawHex, A.hash, g2, {});
  } catch (e) {
    threw = e;
  }
  check('allow-list: other bytes in the rule path refused', threw instanceof RequestRefused && node.seen.sends.length === 0, String(threw));
}

// ---------------------------------------------------------------------------
// 6. The live run against each way a node answers
// ---------------------------------------------------------------------------

const answerCases = [
  { name: 'already known', send: 'already-known', answer: /JSON-RPC error -32000: already known/, verdict: /\| accepted \|/, lookup: /its lookup: not asked/, right: /right: the app would say it was sent/ },
  { name: 'nonce too low, the lookup finds it', send: 'nonce-too-low', answer: /nonce too low: next nonce 6, tx nonce 5/, verdict: /\| accepted \|/, lookup: /its lookup: found, in block/, right: /right:/ },
  { name: 'nonce too low, the lookup fails', send: 'nonce-too-low', lookupAfterSend: 'http500', answer: /nonce too low/, verdict: /\| open \(nonce-used\) \|/, lookup: /its lookup: HTTP 500/, right: /safe but not informative/, title: /Not known whether the transaction was sent\./ },
  { name: 'nonce too low, the lookup is cut', send: 'nonce-too-low', lookupAfterSend: 'drop', answer: /nonce too low/, verdict: /\| open \(nonce-used\) \|/, lookup: /its lookup: failed/, right: /safe but not informative/ },
  { name: 'underpriced, the lookup finds it', send: 'underpriced', answer: /replacement transaction underpriced/, verdict: /\| accepted \|/, lookup: /found/, right: /right:/ },
  { name: 'underpriced, the lookup says null', send: 'underpriced', lookupAfterSend: 'null', answer: /replacement transaction underpriced/, verdict: /\| not sent \|/, lookup: /null \(the node does not know the hash\)/, right: /WRONG: the app would tell the user it was not sent/, closing: /The rule's verdict is WRONG for a transaction that is in fact included at: 127\.0\.0\.1:\d+\./ },
  { name: 'HTTP 429', send: '429', answer: /HTTP 429, body "Too Many Requests"/, verdict: /\| accepted \|/, lookup: /found/, right: /right:/ },
  { name: 'HTTP 429, the lookup fails', send: '429', lookupAfterSend: 'http500', answer: /HTTP 429/, verdict: /\| not sent \|/, lookup: /HTTP 500/, right: /WRONG/ },
  { name: 'HTTP 503', send: '503', answer: /HTTP 503, body "Service Unavailable"/, verdict: /\| unknown \(server-error\) \|/, lookup: /its lookup: not asked/, right: /safe but not informative/, title: /No usable answer from the network\./ },
  { name: 'a dropped connection', send: 'drop', answer: /no answer: /, verdict: /\| unknown \(connection\) \|/, lookup: /not asked/, right: /safe but not informative/ },
  { name: 'no answer in time', send: 'hang', answer: /no answer: .*(TimeoutError|aborted)/i, verdict: /\| unknown \(timeout\) \|/, lookup: /not asked/, right: /safe but not informative/, title: /No answer from the network in time\./ },
  { name: 'a result with the hash', send: 'result', answer: new RegExp(`result "${A.hash}" \\(the transaction's own hash\\)`), verdict: /\| accepted \|/, lookup: /not asked/, right: /right:/, returned: true },
];
for (const c of answerCases) {
  const node = await startNode({ send: c.send, lookupAfterSend: c.lookupAfterSend ?? 'normal' });
  const r = await run({ BROADCAST_PROBE_NODES: node.url, BROADCAST_PROBE_SEND: '1' }, [A.hash], { broadcastTimeoutMs: 400, plainTimeoutMs: 400 });
  const tag = `live (${c.name})`;
  check(`${tag}: exit 0`, r.code === 0, r.text);
  check(`${tag}: two sends, each the proved bytes`, node.seen.sends.length === 2 && node.seen.sends.every((p) => p.length === 1 && p[0] === A.rawHex), JSON.stringify(node.seen.sends.length));
  check(`${tag}: the node's answer recorded`, c.answer.test(r.text), r.text);
  check(`${tag}: the rule's verdict`, c.verdict.test(r.text), r.text);
  check(`${tag}: the rule's lookup`, c.lookup.test(r.text), r.text);
  check(`${tag}: the judgement`, c.right.test(r.text), r.text);
  if (c.title) check(`${tag}: the title the user would see`, c.title.test(r.text), r.text);
  const closing = c.closing ?? (/^right/.test(c.right.source)
    ? /For every node the rule's verdict is the right one for a transaction that is in fact included: accepted\./
    : /The rule's verdict (leaves the outcome unknown|is WRONG)/);
  check(`${tag}: the closing sentence`, closing.test(r.text), r.text);
  if (c.returned) check(`${tag}: the hash returned`, r.text.includes(`returned ${A.hash}`), r.text);
  const again = { normal: /\(c\) still the same included transaction/, http500: /\(c\) could not be read again: eth_getTransactionByHash: HTTP 500/, drop: /\(c\) could not be read again: eth_getTransactionByHash: no answer/, null: /\(c\) the node now answers null for the transaction/ }[c.lookupAfterSend ?? 'normal'];
  check(`${tag}: the second look`, again.test(r.text), r.text);
  check(`${tag}: the table`, /\| node host \| the node's answer \| the app rule's verdict \| for an included transaction \|/.test(r.text));
  check(`${tag}: rows`, r.rows.length === 1 && r.rows[0].sends === 2);
}
{
  // An unknown outcome at the first node does not stop the second node's
  // first hand-over (send.ts is loaded afresh for each node).
  const first = await startNode({ send: '503' });
  const second = await startNode({ send: 'already-known' });
  const r = await run({ BROADCAST_PROBE_NODES: `${first.url},${second.url.replace('127.0.0.1', 'localhost')}`, BROADCAST_PROBE_SEND: '1' }, [A.hash]);
  check('two nodes: exit 0', r.code === 0, r.text);
  check('two nodes: two rows', r.rows.length === 2, r.text);
  check('two nodes: the first unknown', r.rows[0]?.verdict === 'unknown (server-error)', JSON.stringify(r.rows[0]));
  check('two nodes: the second accepted, not refused as a second hand-over', r.rows[1]?.verdict === 'accepted', JSON.stringify(r.rows[1]));
  check('two nodes: two sends each', first.seen.sends.length === 2 && second.seen.sends.length === 2);
  check('two nodes: the closing sentence names the unknown one', /leaves the outcome unknown .* at: 127\.0\.0\.1:\d+\./.test(r.text), r.text);
}
{
  // Within ONE load of send.ts, the second hand-over is refused: the reason
  // for the fresh load per node.
  const node = await startNode({ send: '503' });
  const g = makeGuard();
  armGuard(g, A.rawHex);
  const one = await probe.runAppRule(node.url, A.rawHex, A.hash, g, { loadKey: 'same' });
  const two = await probe.runAppRule(node.url, A.rawHex, A.hash, g, { loadKey: 'same' });
  check('one load: first unknown', one.verdict === 'unknown');
  check('one load: second refused as a second hand-over', two.verdict === 'second hand-over refused' && node.seen.sends.length === 1, JSON.stringify(two.verdict));
}
{
  // The second look: the node answers differently after the sends.
  const otherBlock = '0x' + 'ef'.repeat(32);
  const looks = [
    ['the transaction in another block', { tx: nodeTxObject(A, { blockHash: otherBlock }) }, /\(c\) NOT the same included transaction as before/],
    ['the receipt in another block', { receipt: { transactionHash: A.hash, blockHash: otherBlock, blockNumber: q(BLOCK), status: '0x1' } }, /\(c\) NOT the same included transaction as before/],
    ['the receipt at another height', { receipt: { transactionHash: A.hash, blockHash: BLOCK_HASH, blockNumber: q(BLOCK + 1n), status: '0x1' } }, /\(c\) NOT the same included transaction as before/],
    ['the transaction answered null', { tx: null }, /\(c\) the node now answers null for the transaction/],
    ['the receipt answered null', { receipt: null }, /\(c\) the node now answers null for the receipt/],
  ];
  for (const [name, afterSend, line] of looks) {
    const n = await startNode({ send: 'already-known', afterSend });
    const r = await run({ BROADCAST_PROBE_NODES: n.url, BROADCAST_PROBE_SEND: '1' }, [A.hash]);
    check(`second look (${name}): the line`, r.code === 0 && line.test(r.text) && !/still the same included transaction/.test(r.text), r.text);
    check(`second look (${name}): the row says not the same`, r.rows.length === 1 && r.rows[0].still === false, JSON.stringify(r.rows[0]));
  }
  {
    const n = await startNode({ send: 'already-known' });
    const r = await run({ BROADCAST_PROBE_NODES: n.url, BROADCAST_PROBE_SEND: '1' }, [A.hash]);
    check('second look (unchanged): the row says the same', r.rows.length === 1 && r.rows[0].still === true, JSON.stringify(r.rows[0]));
  }
}
{
  // A node that echoes its own address in an error: only the host is printed.
  const node = await startNode({ send: 'echo-url' });
  const r = await run({ BROADCAST_PROBE_NODES: node.url, BROADCAST_PROBE_SEND: '1' }, [A.hash]);
  check('output: the first line names the node by its host', r.lines[0].endsWith(`1 node(s): 127.0.0.1:${node.server.address().port}`), r.lines[0]);
  check('mask: the echoed address appears as the host only', r.code === 0 && r.text.includes(`<node 127.0.0.1:${node.server.address().port}>`), r.text);
  check('mask: another URL in a node answer loses its path', r.text.includes('https://example.invalid/<path>') && !r.text.includes('key=abc'), r.text);
}

// ---------------------------------------------------------------------------
// 7. Nothing printed holds a node address; the header
// ---------------------------------------------------------------------------

check('output: something was printed', allOutput.length > 100);
check('output: no node address path anywhere', !allOutput.some((l) => l.includes(SECRET_PATH) || l.includes(SECRET_PATH.slice(4))), allOutput.find((l) => l.includes(SECRET_PATH)) ?? '');
check('output: no raw transaction printed', !allOutput.some((l) => l.includes(A.rawHex.slice(2, 60))));
{
  const source = fs.readFileSync(path.join(here, 'broadcast-error-probe.mjs'), 'utf8');
  const head = source.split('\n').slice(0, 12).join('\n');
  check('header: dry run by default, in the first lines', /DRY RUN BY DEFAULT/.test(head.split('\n').slice(0, 2).join('\n')));
  check('header: the dry-run command', /node scripts\/testnet\/broadcast-error-probe\.mjs 0x/.test(head));
  check('header: the live command', /BROADCAST_PROBE_SEND=1 BROADCAST_PROBE_NODES=/.test(head));
  check('header: says it calls eth_sendRawTransaction on a real node', /CALLS eth_sendRawTransaction ON A REAL NODE/.test(source.slice(0, 2000)));
  check('source: no .dev-wallet read', !/readFileSync\([^)]*dev-wallet/.test(source) && !/['"`]\.dev-wallet/.test(source));
  const envReads = source.match(/process\.env\b/g) ?? [];
  check('source: the environment read in one place', envReads.length === 2, String(envReads.length));
  check('source: no key variable', !/PRIVATE_KEY|MNEMONIC|ZERODEV|BUNDLER|PAYMASTER_URL/.test(source.replace(/^ \*.*$/gm, '')));
}

await stopAll();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
