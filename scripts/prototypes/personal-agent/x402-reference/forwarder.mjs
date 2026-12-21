// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The node forwarder of slice p32-5d (see README.md in this folder): this
// project's own process, NOT sandboxed, on 127.0.0.1 at one named port. It
// passes the read requests of x402's sandboxed facilitator on to ONE Ethereum
// Sepolia node, whose address it reads from a file, and refuses everything
// else (forwarder-policy.mjs). The facilitator's sandbox profile names this
// port; it never learns the node's address, which may hold a provider's key.
//
//   node forwarder.mjs --port 4126 --node-url-file <file> [--max-requests <n>] [--timeout-ms <n>]
//
// What it prints: one ready line naming the node's HOST only (never the
// address), one line per request with the method, whether it was passed on
// or refused, and a running count (never the parameters or the answer), and
// on SIGTERM or SIGINT the counts by method. The node's own error text is
// passed back with the address and its parts taken out (the redaction of the
// demonstration's node connection, nodeAddressRedactor). A method name is
// printed, and repeated in a refusal, only when it is 1 to 64 letters,
// digits and underscores (forwarder-policy.mjs, printableMethod).
//
// Before a request's body is read, a request whose Host header is not exactly
// 127.0.0.1:<port>, or that carries an Origin header, is refused with HTTP
// 403 and nothing is asked of the node (loopback-policy.mjs: the rule is there
// for web browsers on this Mac; any other process of this user can still ask
// the forwarder, and only the methods on its list are passed on).

import http from 'node:http';
import { readNodeAddressFile } from '../../../../demo/agent-purchase/agent/walletconnect-options.mjs';
import { nodeAddressRedactor, parseNodeAddress } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import { ANSWER_MAX_BYTES, CODES, FORWARDED_METHOD_NAMES, MAX_REQUESTS, REQUEST_MAX_BYTES, createMethodLog, printableMethod, readForwardRequest, refusalAnswer } from './forwarder-policy.mjs';
import { loopbackRefusal } from './loopback-policy.mjs';

const HOST = '127.0.0.1';

function argument(name, fallback = null) {
  const at = process.argv.indexOf(name);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1] : fallback;
}

function fail(sentence) {
  console.error(`[forwarder] NOT STARTED: ${sentence}`);
  process.exit(1);
}

const port = Number(argument('--port'));
if (!Number.isInteger(port) || port < 1024 || port > 65535) fail('--port must be a port number from 1024 to 65535.');
const maxRequests = Number(argument('--max-requests', String(MAX_REQUESTS)));
if (!Number.isInteger(maxRequests) || maxRequests < 1) fail('--max-requests must be a whole number above 0.');
const timeoutMs = Number(argument('--timeout-ms', '30000'));
if (!Number.isInteger(timeoutMs) || timeoutMs < 100) fail('--timeout-ms must be a whole number of at least 100.');
const file = readNodeAddressFile(argument('--node-url-file', ''));
if (!file.ok) fail(`--node-url-file: ${file.reason}.`);
const parsed = parseNodeAddress(file.text);
if (!parsed.ok) fail(`--node-url-file: ${parsed.reason}.`);
const nodeUrl = parsed.url;
const { host } = parsed;
const clean = nodeAddressRedactor(parsed);

const log = createMethodLog();
let passedOn = 0;

function say(method, outcome) {
  const n = log.count(method, outcome);
  console.log(`[forwarder] ${method}: ${outcome} (${n})`);
}

/** Reads a body, at most `limit` bytes; answers the text, or null when it was longer. */
function readBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        return;
      }
      if (!over) chunks.push(chunk);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

/** Asks the node; answers the JSON-RPC answer object to pass back (with the caller's id). */
async function ask(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const failed = (message) => ({ jsonrpc: '2.0', id: request.id, error: { code: CODES.node, message: `The forwarder could not pass ${request.method} on: ${message}.` } });
  try {
    let response;
    try {
      response = await fetch(nodeUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: request.method, params: request.params }),
        signal: controller.signal,
      });
    } catch {
      // The platform's text may repeat the address, so it is not passed on.
      return failed(controller.signal.aborted ? `the node at ${host} gave no answer within ${Math.round(timeoutMs / 1000)} seconds` : `the connection to the node at ${host} failed`);
    }
    if (!response.ok) return failed(`the node at ${host} answered HTTP ${response.status}`);
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > ANSWER_MAX_BYTES) {
        controller.abort();
        return failed(`the node's answer is larger than ${ANSWER_MAX_BYTES} bytes, so it is not passed on`);
      }
      chunks.push(value);
    }
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return failed(`the node at ${host} answered with something that is not JSON`);
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return failed(`the node at ${host} did not answer with one JSON-RPC answer`);
    if (body.error && typeof body.error === 'object') {
      const error = { code: Number.isInteger(body.error.code) ? body.error.code : CODES.node, message: clean(body.error.message) };
      if (typeof body.error.data === 'string' && body.error.data.length <= 64 * 1024) error.data = body.error.data;
      return { jsonrpc: '2.0', id: request.id, error };
    }
    if (!('result' in body)) return failed(`the node at ${host} answered with neither a result nor an error`);
    return { jsonrpc: '2.0', id: request.id, result: body.result };
  } finally {
    clearTimeout(timer);
  }
}

const server = http.createServer(async (req, res) => {
  const send = (answer) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(answer));
  };
  // Before anything else, and before the body is read: the Host and Origin rule (loopback-policy.mjs).
  const notLocal = loopbackRefusal(req.rawHeaders, port);
  if (notLocal) {
    const n = log.count('(a request not read)', 'REFUSED for its Host or Origin header');
    console.log(`[forwarder] a request REFUSED before it was read: ${notLocal}; nothing was passed on (${n})`);
    res.writeHead(403, { 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify(refusalAnswer({ id: null, code: CODES.notLocal, message: notLocal })));
    return;
  }
  if (req.method !== 'POST') {
    say(/^[A-Z]{1,20}$/.test(String(req.method)) ? `HTTP ${req.method}` : 'HTTP (a method that is not printed)', 'refused (JSON-RPC over POST only)');
    res.writeHead(405, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'JSON-RPC over POST only' }));
    return;
  }
  const text = await readBody(req, REQUEST_MAX_BYTES);
  const read = text === null ? { ok: false, id: null, code: CODES.tooLarge, message: `the request is larger than ${REQUEST_MAX_BYTES} bytes; the forwarder stopped reading it at that size and does not pass it on`, method: null } : readForwardRequest(text);
  if (!read.ok) {
    say(read.method === null ? '(no method)' : read.method === 'batch' ? 'batch' : printableMethod(read.method), `REFUSED, ${read.message}`);
    send(refusalAnswer(read));
    return;
  }
  const { request } = read;
  if (passedOn >= maxRequests) {
    say(request.method, `REFUSED, the forwarder has passed on ${maxRequests} requests, its limit for this run`);
    send(refusalAnswer({ id: request.id, code: CODES.limit, message: `the forwarder has passed on ${maxRequests} requests, its limit for this run` }));
    return;
  }
  passedOn += 1;
  const answer = await ask(request);
  say(request.method, answer.error ? 'passed on, the node answered with an error' : 'passed on');
  send(answer);
});

server.listen(port, HOST, () => {
  const a = server.address();
  console.log(
    `FORWARDER READY: listening on ${a.address}:${a.port} (pid ${process.pid}); passes reads on to the node at ${host} (only the host is shown); ` +
      `methods: ${FORWARDED_METHOD_NAMES.join(', ')}; batches refused; a request at most ${REQUEST_MAX_BYTES} bytes, an answer at most ${ANSWER_MAX_BYTES} bytes; at most ${maxRequests} requests`,
  );
});
server.on('error', (error) => fail(`it could not listen on ${HOST}:${port} (${error.code ?? 'error'}).`));

const stop = (signal) => {
  server.close(() => {
    const counts = log.entries().map(([key, n]) => `${key}: ${n}`);
    console.log(`[forwarder] stopped on ${signal}; requests: ${counts.join('; ') || 'none'}`);
    process.exit(0);
  });
  server.closeAllConnections?.();
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
// demo:agent-purchase end
