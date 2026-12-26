/**
 * Offline check of scripts/testnet/bundler-forwarder.mjs (phase 34, slice
 * p34-15). No network: the upstream bundler is a stand-in HTTP server on
 * 127.0.0.1 started here, whose address carries a made-up project id and key
 * and whose errors quote that address, so that the forwarder's redaction is
 * tested against a text that really contains it. No key, no file under
 * .dev-wallet/ and no real bundler is used.
 *
 * What it shows, requirement by requirement (the slice's brief):
 *  1. the address is read from FORWARDER_BUNDLER_URL only and never appears
 *     in any answer, printed line, log line or exit message, also when the
 *     upstream's errors, HTTP bodies, results and the start-time chain check
 *     quote it (plain, upper case, percent-encoded);
 *  2. it listens on 127.0.0.1 only and refuses every other --bind;
 *  3. the allow-list (and the parameter shapes, the paymaster context), and
 *     batches refused;
 *  4. the random token in the path, the Host and Origin rules, the content
 *     type, POST only, and no CORS header in any answer;
 *  5. the bounds: operations, requests, the request size, the upstream
 *     time-out and the run time;
 *  6. test networks only: the start-time chain check against the app's own
 *     chain table and the check before each operation;
 *  7. holding operations back: timed and manual, release and drop, what the
 *     app's own functions make of the lookups (checkUserOperation,
 *     userOpStatusSentence, laneRecordState), and the report at exit;
 *  8. the log: names, timings, outcomes and hashes only, mode 0600;
 *  and that the engine's own httpTransport takes each kind of answer as the
 *  app needs it (a refusal as a refusal, a lost upstream answer to a
 *  submission as an unknown outcome).
 *
 * Run: node scripts/testnet/check-bundler-forwarder.mjs [--verbose]
 * It prints "N passed, M failed" and exits non-zero on a failure. Registered
 * in scripts/ci/suites.mjs (repo group, offline).
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const SCRIPT = path.join(here, 'bundler-forwarder.mjs');
const fwd = await import(pathToFileURL(SCRIPT).href);
const engine = await import(pathToFileURL(path.join(root, 'packages/chains-evm/dist/index.js')).href);
const chainTable = await import(pathToFileURL(path.join(root, 'app/src/config/evm-chain.ts')).href);
const pending = await import(pathToFileURL(path.join(root, 'app/src/wallet/pending-transactions.ts')).href);
const lanes = await import(pathToFileURL(path.join(root, 'app/src/wallet/lanes.ts')).href);

const VERBOSE = process.argv.includes('--verbose');
const KEEP = process.argv.includes('--keep');
let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    if (VERBOSE) console.log(`ok   ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `: ${String(detail).slice(0, 400)}` : ''}`);
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Stops a forwarder, failing the check (not hanging it) when the stop does not end within 15 s. */
async function stopBounded(h, reason) {
  try {
    return await within(h.stop(reason), 15_000);
  } catch (e) {
    check('stop: the forwarder stops within 15 seconds', false, e.message);
    return null;
  }
}
/** The engine's own httpTransport (the app's), each call bounded by within(). */
function appTransport(url) {
  const inner = engine.httpTransport(url);
  return (method, params) => within(inner(method, params));
}
/** The promise, or a rejection after `ms` (so that a forwarder that never answers fails the check instead of hanging it). */
function within(promise, ms = 10_000) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('check time-out: no answer within ' + ms + ' ms')), ms); })]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// The stand-in upstream and its secret parts
// ---------------------------------------------------------------------------

const PROJECT_ID = crypto.randomUUID();
const API_KEY = crypto.randomBytes(20).toString('hex');
const EP = engine.ENTRYPOINT_V07;
const SEPOLIA = 11155111n;

/** Every part of the stand-in's address that must never be seen (the host 127.0.0.1 is the forwarder's own too). */
function secretParts(url) {
  const u = new URL(url);
  return [url, u.href, u.pathname, u.search, PROJECT_ID, PROJECT_ID.toUpperCase(), API_KEY, API_KEY.toUpperCase(), encodeURIComponent(url), `apikey=${API_KEY}`];
}
function leaks(text, url) {
  const t = String(text);
  return secretParts(url).filter((p) => t.includes(p));
}

function startUpstream() {
  const state = {
    chainId: '0xaa36a7',
    mode: {}, // method -> 'error-address' | 'http500-address' | 'http429' | 'reset' | 'hang' | 'notjson' | 'huge' | 'result-address' | 'batch'
    received: [],
    receipts: new Map(),
    url: '',
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      state.received.push({ method: body.method, params: body.params, path: req.url, headers: req.headers });
      const reply = (obj, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
      };
      const mode = state.mode[body.method] ?? state.mode['*'];
      const quoted = `${state.url} (${PROJECT_ID.toUpperCase()}) ${encodeURIComponent(state.url)} path ${new URL(state.url).pathname} key ${API_KEY}`;
      if (mode === 'error-address') return reply({ jsonrpc: '2.0', id: body.id, error: { code: -32500, message: `upstream failure at ${quoted}`, data: quoted } });
      if (mode === 'http500-address') return reply(`{"error":"internal at ${quoted}"}`, 500);
      if (mode === 'http429') return reply({ error: `slow down ${quoted}` }, 429);
      if (mode === 'redirect') {
        res.writeHead(307, { location: state.redirectTo });
        return res.end();
      }
      if (mode === 'reset') return req.socket.destroy();
      if (mode === 'hang') return undefined;
      if (mode === 'notjson') return reply(`<html>${quoted}</html>`);
      if (mode === 'huge') return reply({ jsonrpc: '2.0', id: body.id, result: 'x'.repeat(fwd.ANSWER_MAX_BYTES + 10) });
      if (mode === 'result-address') return reply({ jsonrpc: '2.0', id: body.id, result: { note: quoted } });
      if (mode === 'batch') return reply([{ jsonrpc: '2.0', id: body.id, result: '0x1' }]);
      const ok = (result) => reply({ jsonrpc: '2.0', id: body.id, result });
      switch (body.method) {
        case 'eth_chainId':
          return ok(state.chainId);
        case 'eth_supportedEntryPoints':
          return ok([EP]);
        case 'eth_estimateUserOperationGas':
          return ok({ callGasLimit: '0x1', verificationGasLimit: '0x2', preVerificationGas: '0x3' });
        case 'eth_sendUserOperation': {
          const op = fwd.operationFromWire(body.params[0]);
          return ok(engine.toHex(engine.getUserOpHash(op, EP, BigInt(state.chainId))));
        }
        case 'eth_getUserOperationReceipt':
          return ok(state.receipts.get(String(body.params[0]).toLowerCase()) ?? null);
        case 'eth_getUserOperationByHash':
          return ok(null);
        case 'rundler_maxPriorityFeePerGas':
          return ok('0x5');
        case 'pimlico_getUserOperationGasPrice':
          return ok({ slow: { maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1' }, standard: { maxFeePerGas: '0x2', maxPriorityFeePerGas: '0x2' }, fast: { maxFeePerGas: '0x3', maxPriorityFeePerGas: '0x3' } });
        case 'pm_getPaymasterStubData':
        case 'pm_getPaymasterData':
          return ok({ paymaster: '0x777777777777AeC03fd955926DbF81597e66834C', paymasterData: '0x01' });
        default:
          return reply({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'method not found' } });
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      state.url = `http://127.0.0.1:${server.address().port}/api/v3/${PROJECT_ID}/chain/11155111?apikey=${API_KEY}`;
      resolve({ server, state, sends: () => state.received.filter((r) => r.method === 'eth_sendUserOperation').length });
    });
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** One raw HTTP request; answers { status, headers, text }. */
function raw({ port, path: p, method = 'POST', headers = {}, body = '' }) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers, setHost: false, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', (e) => resolve({ status: 0, headers: {}, text: '', error: e.code }));
    // A forwarder that never answers must fail the check, not hang it.
    req.setTimeout(10_000, () => req.destroy(Object.assign(new Error('check time-out'), { code: 'CHECK_TIMEOUT' })));
    req.end(body);
  });
}
const allAnswers = [];
async function rpc(h, method, params, extra = {}) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 7, method, params });
  const r = await raw({
    port: h.port,
    path: extra.path ?? `/${h.token}`,
    headers: { host: extra.host ?? `127.0.0.1:${h.port}`, 'content-type': extra.contentType ?? 'application/json', ...(extra.headers ?? {}) },
    body: extra.body ?? body,
    method: extra.method ?? 'POST',
  });
  allAnswers.push(r);
  let json = null;
  try {
    json = JSON.parse(r.text);
  } catch {
    json = null;
  }
  return { ...r, json };
}
async function ctl(h, action, body = '{}', extra = {}) {
  const r = await raw({
    port: h.port,
    path: `/${extra.token ?? h.controlToken}/${action}`,
    headers: { host: `127.0.0.1:${h.port}`, 'content-type': 'application/json', ...(extra.headers ?? {}) },
    body,
  });
  allAnswers.push(r);
  let json = null;
  try {
    json = JSON.parse(r.text);
  } catch {
    json = null;
  }
  return { ...r, json };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bundler-forwarder-check-'));
const lines = [];
const started = [];
async function start(up, overrides = {}) {
  const h = await fwd.startForwarder({
    upstreamUrl: up.state.url,
    port: 0,
    chainId: SEPOLIA,
    logDir: tmp,
    live: true,
    hold: null,
    maxOps: 5,
    maxRequests: 1000,
    maxMinutes: 60,
    upstreamTimeoutMs: 2000,
    write: (line) => lines.push(line),
    ...overrides,
  });
  started.push(h);
  return h;
}

/** A v0.7 operation in wire form, made with the engine's own encoder. */
let nonceCounter = 0n;
function makeOp(extra = {}) {
  const op = {
    sender: '0x1111111111111111111111111111111111111111',
    nonce: nonceCounter++,
    callData: engine.toBytes('0xb61d27f6'),
    callGasLimit: 100000n,
    verificationGasLimit: 200000n,
    preVerificationGas: 50000n,
    maxFeePerGas: 3000000000n,
    maxPriorityFeePerGas: 1000000000n,
    signature: engine.toBytes('0x' + 'ab'.repeat(65)),
    ...extra,
  };
  return { op, wire: engine.toRpcUserOperation(op), hash: engine.toHex(engine.getUserOpHash(op, EP, SEPOLIA)).toLowerCase() };
}

// ---------------------------------------------------------------------------
// 1. Options
// ---------------------------------------------------------------------------

const upstreamForOptions = 'https://rpc.example.invalid/api/v3/' + PROJECT_ID + '/chain/11155111?apikey=' + API_KEY;
const env = { [fwd.ENV_NAME]: upstreamForOptions };
const base = ['--port', '4337', '--chain', '11155111', '--log-dir', tmp];
{
  const ok = fwd.parseOptions(base, env);
  check('options: the plain start is accepted', ok.ok === true, ok.reason);
  check('options: not live by default', ok.ok && ok.options.live === false);
  check('options: defaults (5 operations, 10000 requests, 60 minutes, 30000 ms, no hold)', ok.ok && ok.options.maxOps === 5 && ok.options.maxRequests === 10000 && ok.options.maxMinutes === 60 && ok.options.upstreamTimeoutMs === 30000 && ok.options.hold === null);
  check('options: --live sets live', fwd.parseOptions([...base, '--live'], env).options?.live === true);
  const noEnv = fwd.parseOptions(base, {});
  check('options: no FORWARDER_BUNDLER_URL is refused', !noEnv.ok && /FORWARDER_BUNDLER_URL is not set/.test(noEnv.reason));
  const otherVar = fwd.parseOptions(base, { BUNDLER_URL: upstreamForOptions, ZERODEV_PROJECT_ID: PROJECT_ID });
  check('options: the address is read from FORWARDER_BUNDLER_URL only (BUNDLER_URL and ZERODEV_PROJECT_ID are ignored)', !otherVar.ok);
  for (const bind of ['0.0.0.0', '::', '::1', 'localhost', '127.0.0.2', '192.168.1.2']) {
    const r = fwd.parseOptions([...base, '--bind', bind], env);
    check(`options: --bind ${bind} is refused`, !r.ok && /--bind may only be 127\.0\.0\.1/.test(r.reason));
  }
  check('options: --bind 127.0.0.1 is accepted', fwd.parseOptions([...base, '--bind', '127.0.0.1'], env).ok);
  const expected = chainTable.EVM_TEST_PROFILES.map((p) => BigInt(p.caip2.split(':')[1]));
  check('options: the test networks are the app table\'s five test profiles', expected.length === 5 && expected.every((id) => fwd.TEST_CHAINS.has(id)) && fwd.TEST_CHAINS.size === 5, [...fwd.TEST_CHAINS.keys()].join(','));
  for (const id of expected) check(`options: --chain ${id} is accepted`, fwd.parseOptions(['--port', '4337', '--chain', String(id), '--log-dir', tmp], env).ok);
  for (const id of ['1', '8453', '10', '42161', '0', '-1', '0xaa36a7', 'sepolia']) {
    const r = fwd.parseOptions(['--port', '4337', '--chain', id, '--log-dir', tmp], env);
    check(`options: --chain ${id} is refused`, !r.ok);
  }
  for (const p of ['80', '1023', '65536', 'x', '']) check(`options: --port ${JSON.stringify(p)} is refused`, !fwd.parseOptions(['--port', p, '--chain', '11155111', '--log-dir', tmp], env).ok);
  check('options: --log-dir that does not exist is refused', !fwd.parseOptions(['--port', '4337', '--chain', '11155111', '--log-dir', path.join(tmp, 'nope')], env).ok);
  fs.mkdirSync(path.join(tmp, '.dev-wallet'), { recursive: true });
  check('options: --log-dir inside a .dev-wallet folder is refused', !fwd.parseOptions(['--port', '4337', '--chain', '11155111', '--log-dir', path.join(tmp, '.dev-wallet')], env).ok);
  check('options: --log-dir missing is refused', !fwd.parseOptions(['--port', '4337', '--chain', '11155111'], env).ok);
  const plain = fwd.parseOptions(base, { [fwd.ENV_NAME]: upstreamForOptions.replace('https:', 'http:') });
  check('options: plain http to a host that is not loopback is refused', !plain.ok);
  check('options: no refusal reason quotes the address', [noEnv, plain, fwd.parseOptions(base, { [fwd.ENV_NAME]: 'not a url ' + PROJECT_ID })].every((r) => !r.ok && leaks(r.reason, upstreamForOptions).length === 0 && !r.reason.includes(PROJECT_ID)));
  check('options: --hold 5 is a timed hold', fwd.parseOptions([...base, '--hold', '5'], env).options?.hold?.seconds === 5);
  check('options: --hold manual', fwd.parseOptions([...base, '--hold', 'manual'], env).options?.hold?.kind === 'manual');
  for (const h of ['0', '3601', 'forever', '1.5']) check(`options: --hold ${h} is refused`, !fwd.parseOptions([...base, '--hold', h], env).ok);
  check('options: --max-ops above 20 is refused', !fwd.parseOptions([...base, '--max-ops', '21'], env).ok);
  check('options: --max-ops 0 is refused', !fwd.parseOptions([...base, '--max-ops', '0'], env).ok);
  check('options: --max-minutes above 240 is refused', !fwd.parseOptions([...base, '--max-minutes', '241'], env).ok);
  check('options: --upstream-timeout-ms of 60000 (the app\'s own broadcast time-out) is refused', !fwd.parseOptions([...base, '--upstream-timeout-ms', '60000'], env).ok);
  check('options: --max-requests above 100000 is refused', !fwd.parseOptions([...base, '--max-requests', '100001'], env).ok);
  check('options: an unknown argument is refused', !fwd.parseOptions([...base, '--upstream', upstreamForOptions], env).ok);
  check('options: the address given as an argument is never accepted', !fwd.parseOptions([...base, upstreamForOptions], env).ok);
  {
    // The address is removed from the environment it was read from, accepted or not.
    const e1 = { ...env, OTHER: 'kept' };
    const taken = fwd.takeOptions(base, e1);
    const e2 = { ...env };
    const refused = fwd.takeOptions([...base, '--bind', '0.0.0.0'], e2);
    check('options: once read, the address is no longer in the environment', taken.ok === true && !(fwd.ENV_NAME in e1) && e1.OTHER === 'kept' && refused.ok === false && !(fwd.ENV_NAME in e2));
  }
  {
    // Two Host headers: refused even when the first is the listener's own.
    const two = fwd.headerRefusal(['Host', '127.0.0.1:4337', 'Host', 'evil.example', 'Content-Type', 'application/json'], 4337);
    const twoSame = fwd.headerRefusal(['Host', '127.0.0.1:4337', 'host', '127.0.0.1:4337', 'Content-Type', 'application/json'], 4337);
    const one = fwd.headerRefusal(['Host', '127.0.0.1:4337', 'Content-Type', 'application/json; charset=utf-8'], 4337);
    const twoTypes = fwd.headerRefusal(['Host', '127.0.0.1:4337', 'Content-Type', 'application/json', 'Content-Type', 'text/plain'], 4337);
    check('http: two Host headers are refused, whatever the first says', two?.status === 403 && twoSame?.status === 403 && one === null);
    check('http: two Content-Type headers are refused', twoTypes?.status === 415);
  }
  {
    // Given as an argument by mistake, the address is not echoed in the refusal, not even its beginning.
    const asArgument = [fwd.parseOptions([...base, upstreamForOptions], {}), fwd.parseOptions([upstreamForOptions, ...base], env), fwd.parseOptions([...base, '--upstream', upstreamForOptions], env)];
    check(
      'options: an address given as an argument is not echoed, in part either',
      asArgument.every((r) => !r.ok && leaks(r.reason, upstreamForOptions).length === 0 && !r.reason.includes('rpc.example') && !r.reason.includes('https:') && !r.reason.includes(PROJECT_ID.slice(0, 6))),
      asArgument.map((r) => r.reason).join(' | '),
    );
    check('options: an unknown option name is still named', /unknown argument --upstream$/.test(fwd.parseOptions([...base, '--upstream', 'x'], env).reason));
  }
}

// ---------------------------------------------------------------------------
// 2. The redactor (a realistic https address)
// ---------------------------------------------------------------------------

{
  const real = `https://rpc.zerodev.app/api/v3/${PROJECT_ID}/chain/11155111?provider=PIMLICO&key=${API_KEY}`;
  const redact = fwd.createRedactor(real);
  const texts = [
    real,
    real.toUpperCase(),
    encodeURIComponent(real),
    `Request to ${real} failed`,
    `project ${PROJECT_ID} not found`,
    `PROJECT ${PROJECT_ID.toUpperCase()}`,
    `key=${API_KEY}`,
    `host rpc.zerodev.app:443 path /api/v3/${PROJECT_ID}/chain/11155111`,
    JSON.stringify({ url: real }),
    real.replace(/&/g, '\\u0026'),
  ];
  for (const t of texts) {
    const out = redact(t);
    check(`redactor: removes the address from ${JSON.stringify(t.slice(0, 30))}…`, !out.includes(PROJECT_ID) && !out.toLowerCase().includes(PROJECT_ID) && !out.toLowerCase().includes(API_KEY) && !out.toLowerCase().includes('rpc.zerodev.app'), out);
  }
  const plainWords = 'AA25 invalid account nonce on chain 11155111 for api v3';
  check('redactor: ordinary words of an error stay readable', redact(plainWords) === plainWords, redact(plainWords));
}

// ---------------------------------------------------------------------------
// 3. Parameter shapes and the hash
// ---------------------------------------------------------------------------

{
  const a = makeOp();
  check('hash: the forwarder\'s hash equals the engine\'s getUserOpHash', fwd.operationHash(a.wire, SEPOLIA) === a.hash);
  const b = makeOp({
    factory: '0x2222222222222222222222222222222222222222',
    factoryData: engine.toBytes('0x1234'),
    paymaster: '0x3333333333333333333333333333333333333333',
    paymasterVerificationGasLimit: 70000n,
    paymasterPostOpGasLimit: 40000n,
    paymasterData: engine.toBytes('0xbeef'),
  });
  check('hash: equal with a factory and a paymaster too', fwd.operationHash(b.wire, SEPOLIA) === b.hash);
  check('hash: another chain gives another hash', fwd.operationHash(a.wire, 84532n) !== a.hash);
  check('hash: a malformed operation gives none', fwd.operationHash({ ...a.wire, nonce: 'seven' }, SEPOLIA) === null && fwd.operationHash({ ...a.wire, extra: 1 }, SEPOLIA) === null && fwd.operationHash(null, SEPOLIA) === null);
  const P = (m, p) => fwd.paramsProblem(m, p, SEPOLIA);
  const H = '0x' + 'cd'.repeat(32);
  const token = { token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' };
  check('params: the engine\'s shapes pass', [
    P('eth_chainId', []),
    P('eth_supportedEntryPoints', []),
    P('rundler_maxPriorityFeePerGas', []),
    P('pimlico_getUserOperationGasPrice', []),
    P('eth_getUserOperationReceipt', [H]),
    P('eth_getUserOperationByHash', [H]),
    P('eth_estimateUserOperationGas', [a.wire, EP]),
    P('eth_sendUserOperation', [a.wire, EP]),
    P('pm_getPaymasterStubData', [a.wire, EP, '0xaa36a7', token]),
    P('pm_getPaymasterData', [a.wire, EP.toLowerCase(), '0xaa36a7', token]),
  ].every((x) => x === null));
  check('params: other shapes are refused', [
    P('eth_chainId', [1]),
    P('eth_getUserOperationReceipt', ['0x12']),
    P('eth_getUserOperationReceipt', [H, H]),
    P('eth_estimateUserOperationGas', [a.wire, EP, {}]),
    P('eth_estimateUserOperationGas', [a.wire, '0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789']),
    P('eth_sendUserOperation', [a.wire, '0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789']),
    P('eth_sendUserOperation', [{ ...a.wire, signature: 'zz' }, EP]),
    P('eth_sendUserOperation', { 0: a.wire }),
  ].every((x) => typeof x === 'string'));
  check('params: a paymaster question with a sponsorship context is refused (never a sponsor)', [
    P('pm_getPaymasterStubData', [a.wire, EP, '0xaa36a7', null]),
    P('pm_getPaymasterStubData', [a.wire, EP, '0xaa36a7', { sponsorshipPolicyId: 'sp_x' }]),
    P('pm_getPaymasterData', [a.wire, EP, '0xaa36a7', { ...token, sponsorshipPolicyId: 'sp_x' }]),
    P('pm_getPaymasterData', [a.wire, EP, '0xaa36a7']),
  ].every((x) => typeof x === 'string'));
  check('params: a paymaster question for another chain is refused', typeof P('pm_getPaymasterStubData', [a.wire, EP, '0x14a34', token]) === 'string');
  check('allow-list: exactly the ten bundler methods', fwd.FORWARDED_METHODS.length === 10 && new Set(fwd.FORWARDED_METHODS).size === 10);
}

// ---------------------------------------------------------------------------
// 4. The running forwarder against the stand-in
// ---------------------------------------------------------------------------

const up = await startUpstream();
const URLX = up.state.url;

// --- Listening, token, headers -------------------------------------------
{
  const h = await start(up);
  check('listen: bound to 127.0.0.1 only', h.address === '127.0.0.1', h.address);
  check('token: at least 32 characters of base64url', /^[A-Za-z0-9_-]{32,}$/.test(h.token) && /^[A-Za-z0-9_-]{32,}$/.test(h.controlToken) && h.token !== h.controlToken);
  const h2 = await start(up);
  check('token: a new token at each start', h2.token !== h.token && h2.controlToken !== h.controlToken);
  await stopBounded(h2, 'check');
  const before = up.state.received.length;
  const ok = await rpc(h, 'eth_chainId', []);
  check('token: the right path is answered', ok.status === 200 && ok.json?.result === '0xaa36a7', ok.text);
  for (const p of ['/', `/${h.token.slice(0, -1)}`, `/${h.token}x`, `/${h.token}/`, `/${h.token}?a=1`, `/x/${h.token}`, `/${h.controlToken}`, `/${h.token}/status`]) {
    const r = await rpc(h, 'eth_chainId', [], { path: p });
    check(`token: path ${p === '/' ? '/' : p.replace(h.token, '<token>').replace(h.controlToken, '<control>')} is refused`, r.status === 404, r.status);
  }
  for (const host of ['evil.example', `evil.example:${h.port}`, `127.0.0.1:${h.port + 1}`, `[::1]:${h.port}`, `192.168.0.2:${h.port}`, '']) {
    const r = await rpc(h, 'eth_chainId', [], { host });
    check(`headers: Host ${JSON.stringify(host)} is refused`, r.status === 403, r.status);
  }
  for (const host of [`127.0.0.1:${h.port}`, `localhost:${h.port}`, `10.0.2.2:${h.port}`, `LOCALHOST:${h.port}`]) {
    const r = await rpc(h, 'eth_chainId', [], { host });
    check(`headers: Host ${host.replace(String(h.port), '<port>')} is accepted`, r.status === 200, r.status);
  }
  for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${h.port}`]) {
    const r = await rpc(h, 'eth_chainId', [], { headers: { origin } });
    check(`headers: Origin ${origin.replace(String(h.port), '<port>')} is refused`, r.status === 403, r.status);
  }
  for (const ct of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain; charset=utf-8', 'application/jsonx']) {
    const r = await rpc(h, 'eth_chainId', [], { contentType: ct });
    check(`headers: Content-Type ${ct} (a type a web page sends without a preflight) is refused`, r.status === 415, r.status);
  }
  {
    const r = await raw({ port: h.port, path: `/${h.token}`, headers: { host: `127.0.0.1:${h.port}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
    check('headers: no Content-Type is refused', r.status === 415, r.status);
    allAnswers.push(r);
  }
  const cs = await rpc(h, 'eth_chainId', [], { contentType: 'application/json; charset=utf-8' });
  check('headers: application/json; charset=utf-8 (what OkHttp sends) is accepted', cs.status === 200 && cs.json?.result === '0xaa36a7');
  for (const m of ['GET', 'PUT', 'DELETE']) {
    const r = await rpc(h, 'eth_chainId', [], { method: m });
    check(`http: ${m} is refused`, r.status === 405, `status ${r.status}`);
  }
  {
    // A browser's CORS preflight: OPTIONS without a body, with Origin and the Access-Control-Request headers.
    const r = await raw({
      port: h.port,
      path: `/${h.token}`,
      method: 'OPTIONS',
      headers: { host: `127.0.0.1:${h.port}`, origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    });
    allAnswers.push(r);
    check('http: a CORS preflight (OPTIONS) is refused without any Access-Control header', r.status === 405 && Object.keys(r.headers).every((k) => !k.startsWith('access-control-')), `status ${r.status}`);
  }
  // A real engine client (the app's own transport) gets through.
  const t = appTransport(h.appUrl);
  check('client: the engine\'s httpTransport reads eth_chainId through it', (await t('eth_chainId', [])) === '0xaa36a7');
  check('client: eth_supportedEntryPoints passes through', JSON.stringify(await new engine.BundlerClient(t, EP).supportedEntryPoints()) === JSON.stringify([EP]));
  const refusedBefore = up.state.received.length - before;
  check('token and headers: the upstream was asked only for the accepted requests', refusedBefore === 8, refusedBefore);
  // Size and batches.
  const n0 = up.state.received.length;
  const big = await rpc(h, 'eth_estimateUserOperationGas', [], { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: ['x'.repeat(fwd.REQUEST_MAX_BYTES)] }) });
  check('bounds: a request larger than 256 KiB is refused with HTTP 413', big.status === 413, big.status);
  const batch = await rpc(h, '', [], { body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, { jsonrpc: '2.0', id: 2, method: 'eth_chainId', params: [] }]) });
  check('batch: a JSON-RPC batch is refused', batch.status === 200 && batch.json?.error?.code === -32600, batch.text);
  const notJson = await rpc(h, '', [], { body: '{nope' });
  check('request: a body that is not JSON is refused', notJson.json?.error?.code === -32700);
  const not2 = await rpc(h, '', [], { body: JSON.stringify({ id: 1, method: 'eth_chainId', params: [] }) });
  check('request: a request without jsonrpc 2.0 is refused', not2.json?.error?.code === -32600);
  check('bounds and batch: nothing of those was asked of the upstream', up.state.received.length === n0);
  // The allow-list.
  for (const m of ['eth_call', 'eth_sendRawTransaction', 'eth_getBalance', 'eth_accounts', 'debug_traceCall', 'pm_sponsorUserOperation', 'zd_sponsorUserOperation', 'pimlico_sendUserOperationNow', 'eth_sendUserOperationNow', 'web3_clientVersion', 'ETH_CHAINID', 'eth_chainId ']) {
    const r = await rpc(h, m, []);
    check(`allow-list: ${JSON.stringify(m)} is refused`, r.json?.error?.code === -32601, r.text);
  }
  check('allow-list: nothing off the list reached the upstream', up.state.received.length === n0);
  // Every listed method passes, with the parameters as given.
  const a = makeOp();
  const H = '0x' + 'cd'.repeat(32);
  const token = { token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' };
  const calls = [
    ['eth_chainId', []],
    ['eth_supportedEntryPoints', []],
    ['eth_estimateUserOperationGas', [a.wire, EP]],
    ['eth_getUserOperationReceipt', [H]],
    ['eth_getUserOperationByHash', [H]],
    ['rundler_maxPriorityFeePerGas', []],
    ['pimlico_getUserOperationGasPrice', []],
    ['pm_getPaymasterStubData', [a.wire, EP, '0xaa36a7', token]],
    ['pm_getPaymasterData', [a.wire, EP, '0xaa36a7', token]],
  ];
  for (const [m, p] of calls) {
    const k = up.state.received.length;
    const r = await rpc(h, m, p);
    const got = up.state.received[k];
    check(`allow-list: ${m} is forwarded with its parameters unchanged`, r.status === 200 && r.json && 'result' in r.json && got?.method === m && JSON.stringify(got.params) === JSON.stringify(p), r.text);
  }
  const sp = await rpc(h, 'pm_getPaymasterStubData', [a.wire, EP, '0xaa36a7', { sponsorshipPolicyId: 'sp_x' }]);
  check('allow-list: a sponsorship request is refused, not forwarded', sp.json?.error?.code === -32602 && up.state.received.at(-1)?.method === 'pm_getPaymasterData');
  check('upstream: the forwarder sends only content-type and its own body (no Origin, no address in a header)', up.state.received.every((r) => r.headers.origin === undefined && r.headers['content-type'] === 'application/json'));
  check('upstream: the forwarder asks the upstream at its own path and query', up.state.received.every((r) => r.path === new URL(URLX).pathname + new URL(URLX).search));
  await stopBounded(h, 'check');
}

// --- Not live --------------------------------------------------------------
{
  const h = await start(up, { live: false });
  const before = up.sends();
  const a = makeOp();
  const t = appTransport(h.appUrl);
  let error = null;
  try {
    await t('eth_sendUserOperation', [a.wire, EP]);
  } catch (e) {
    error = e;
  }
  check('not live: eth_sendUserOperation is refused as a JSON-RPC error (the app reads it as not sent)', error && !engine.isBroadcastUnansweredError(error) && /RPC error -32000: The local bundler forwarder refused this request: it was started without --live/.test(error.message), error?.message);
  check('not live: nothing was submitted to the upstream', up.sends() === before);
  check('not live: reads and estimates still pass', (await t('eth_estimateUserOperationGas', [a.wire, EP])).callGasLimit === '0x1');
  await stopBounded(h, 'check');
}

// --- Live: forwarding, the operation and request limits, repeats -------------
{
  const h = await start(up, { maxOps: 2, maxRequests: 12 });
  const t = appTransport(h.appUrl);
  const client = new engine.BundlerClient(t, EP);
  const before = up.sends();
  const a = makeOp();
  const b = makeOp();
  const c = makeOp();
  const ha = await client.sendUserOperation(a.op);
  check('live: an operation is forwarded and its hash comes back', ha.toLowerCase() === a.hash && up.sends() === before + 1, ha);
  let rep = null;
  try {
    await t('eth_sendUserOperation', [a.wire, EP]);
  } catch (e) {
    rep = e;
  }
  check('live: the same operation handed in again is refused', rep && /already handed in/.test(rep.message) && up.sends() === before + 1, rep?.message);
  await client.sendUserOperation(b.op);
  let over = null;
  try {
    await client.sendUserOperation(c.op);
  } catch (e) {
    over = e;
  }
  check('bounds: the third operation over --max-ops 2 is refused, not sent', over && /limit of 2 operations/.test(over.message) && !engine.isBroadcastUnansweredError(over) && up.sends() === before + 2, over?.message);
  // Requests so far: 4 (sends). The limit is 12.
  for (let i = 0; i < 8; i++) await t('eth_chainId', []);
  let reqOver = null;
  try {
    await t('eth_chainId', []);
  } catch (e) {
    reqOver = e;
  }
  check('bounds: the request over --max-requests 12 is refused', reqOver && /limit of 12 requests/.test(reqOver.message), reqOver?.message);
  const summary = await stopBounded(h, 'check');
  check('stop: the summary lists the two forwarded operations', summary.forwarded.length === 2 && summary.accepted === 2);
}

// --- Test networks only ------------------------------------------------------
{
  up.state.chainId = '0x1';
  let e1 = null;
  try {
    await start(up);
  } catch (e) {
    e1 = e;
  }
  check('chain: it does not start when the upstream serves Ethereum mainnet', e1 && /serves chain id 1, not 11155111/.test(e1.message), e1?.message);
  up.state.chainId = '0x14a34';
  let e2 = null;
  try {
    await start(up);
  } catch (e) {
    e2 = e;
  }
  check('chain: it does not start when the upstream serves another test network than --chain', e2 && /serves chain id 84532/.test(e2.message), e2?.message);
  up.state.chainId = '0xaa36a7';
  up.state.mode.eth_chainId = 'error-address';
  let e3 = null;
  try {
    await start(up);
  } catch (e) {
    e3 = e;
  }
  check('chain: it does not start when the upstream answers eth_chainId with an error', e3 && /answered eth_chainId with error/.test(e3.message), e3?.message);
  check('sanitise: that start-time error does not quote the address', e3 && leaks(e3.message, URLX).length === 0, e3?.message);
  delete up.state.mode.eth_chainId;
  const h = await start(up);
  const t = appTransport(h.appUrl);
  up.state.chainId = '0x1';
  const before = up.sends();
  let e4 = null;
  try {
    await t('eth_sendUserOperation', [makeOp().wire, EP]);
  } catch (e) {
    e4 = e;
  }
  check('chain: an operation is not forwarded when the upstream changed chain after the start', e4 && /did not confirm this run's test network/.test(e4.message) && up.sends() === before, e4?.message);
  let e5 = null;
  try {
    await t('eth_chainId', []);
  } catch (e) {
    e5 = e;
  }
  check('chain: an eth_chainId answer for another chain is not passed on', e5 && /did not answer this run's chain id/.test(e5.message), e5?.message);
  up.state.chainId = '0xaa36a7';
  await stopBounded(h, 'check');
  // An operation refused by the chain check just before forwarding does not use up the run's limit.
  const hOne = await start(up, { maxOps: 1 });
  const tOne = appTransport(hOne.appUrl);
  up.state.chainId = '0x1';
  let e6 = null;
  try {
    await tOne('eth_sendUserOperation', [makeOp().wire, EP]);
  } catch (e) {
    e6 = e;
  }
  up.state.chainId = '0xaa36a7';
  const beforeOne = up.sends();
  const later = makeOp();
  let e7 = null;
  let got = null;
  try {
    got = await tOne('eth_sendUserOperation', [later.wire, EP]);
  } catch (e) {
    e7 = e;
  }
  check('chain: an operation refused by the chain check does not count toward the limit of the run', e6 !== null && e7 === null && String(got).toLowerCase() === later.hash && up.sends() === beforeOne + 1, e7?.message);
  await stopBounded(hOne, 'check');
}

// --- A redirect by the upstream is never followed -----------------------------
{
  let reached = 0;
  const elsewhere = http.createServer((req, res) => {
    reached += 1;
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"jsonrpc":"2.0","id":1,"result":"0x5"}');
  });
  await new Promise((resolve) => elsewhere.listen(0, '127.0.0.1', resolve));
  const h = await start(up);
  up.state.redirectTo = `http://127.0.0.1:${elsewhere.address().port}/elsewhere`;
  up.state.mode.rundler_maxPriorityFeePerGas = 'redirect';
  const r = await rpc(h, 'rundler_maxPriorityFeePerGas', []);
  check('redirect: a redirect by the upstream is not followed: nothing reaches its target, and the answer is HTTP 502 in this program\'s own words', r.status === 502 && reached === 0 && leaks(r.text, URLX).length === 0 && !r.text.includes('elsewhere'), `${r.status} ${r.text}`);
  delete up.state.mode.rundler_maxPriorityFeePerGas;
  await stopBounded(h, 'check');
  await new Promise((resolve) => elsewhere.close(resolve));
}

// --- Sanitising every answer, line and log line -------------------------------
{
  const h = await start(up, { upstreamTimeoutMs: 1000 });
  const t = appTransport(h.appUrl);
  const a = makeOp();
  const cases = [
    ['error-address', 'eth_estimateUserOperationGas', [a.wire, EP]],
    ['http500-address', 'eth_supportedEntryPoints', []],
    ['http429', 'rundler_maxPriorityFeePerGas', []],
    ['reset', 'pimlico_getUserOperationGasPrice', []],
    ['hang', 'eth_getUserOperationByHash', ['0x' + 'a1'.repeat(32)]],
    ['notjson', 'eth_getUserOperationReceipt', ['0x' + '22'.repeat(32)]],
    ['huge', 'eth_supportedEntryPoints', []],
    ['result-address', 'pimlico_getUserOperationGasPrice', []],
    ['batch', 'rundler_maxPriorityFeePerGas', []],
  ];
  for (const [mode, method, params] of cases) {
    up.state.mode = { [method]: mode };
    const r = await rpc(h, method, params);
    const leaked = leaks(r.text, URLX);
    check(`sanitise: ${mode} on ${method}: the answer quotes no part of the address`, leaked.length === 0, leaked.join(' | '));
    let thrown = null;
    let value;
    try {
      value = await within(t(method, params));
    } catch (e) {
      thrown = e;
    }
    check(`sanitise: ${mode} on ${method}: what the app's transport throws quotes no part of it`, !/check time-out/.test(thrown?.message ?? '') && (thrown === null ? leaks(JSON.stringify(value), URLX).length === 0 : leaks(thrown.message, URLX).length === 0), thrown?.message);
    if (mode === 'error-address') check('sanitise: a JSON-RPC error keeps its code and its words, without the address, and loses its data', r.json?.error?.code === -32500 && /upstream failure at \[upstream\]/.test(r.json.error.message) && r.json.error.data === undefined, r.text);
    if (mode === 'http500-address') check('sanitise: an upstream HTTP 500 is passed as HTTP 500 with this program\'s own words', r.status === 500 && /answered HTTP 500/.test(r.text), r.text);
    if (mode === 'http429') check('sanitise: an upstream HTTP 429 is passed as HTTP 429', r.status === 429, r.status);
    if (mode === 'reset') check('transport: a dropped upstream connection is HTTP 502 with this program\'s words', r.status === 502 && /connection to the upstream bundler failed/.test(r.text), r.text);
    if (mode === 'hang') check('bounds: an upstream that does not answer is cut at the time-out (HTTP 504)', r.status === 504 && /no answer within 1 seconds/.test(r.text), r.text);
    if (mode === 'notjson') check('transport: an answer that is not JSON is HTTP 502', r.status === 502, r.status);
    if (mode === 'huge') check('bounds: an answer larger than 2 MiB is not passed on (HTTP 502)', r.status === 502 && /larger than/.test(r.text), r.text.slice(0, 200));
    if (mode === 'result-address') check('sanitise: a result that quotes the address is passed on without it', r.status === 200 && /\[upstream\]/.test(r.text), r.text);
    if (mode === 'batch') check('transport: an upstream answer that is a batch is not passed on', r.status === 502, r.status);
  }
  // A submission whose upstream answer is lost: the app must read "unknown", not "not sent".
  up.state.mode = { eth_sendUserOperation: 'reset' };
  let lost = null;
  try {
    await t('eth_sendUserOperation', [makeOp().wire, EP]);
  } catch (e) {
    lost = e;
  }
  check('transport: a submission whose upstream answer was lost reaches the app as an unknown outcome (BroadcastUnansweredError)', lost && engine.isBroadcastUnansweredError(lost) && leaks(lost.message, URLX).length === 0, lost?.message);
  up.state.mode = { eth_sendUserOperation: 'error-address' };
  let refused = null;
  try {
    await t('eth_sendUserOperation', [makeOp().wire, EP]);
  } catch (e) {
    refused = e;
  }
  check('transport: a submission the upstream refused reaches the app as a refusal, without the address', refused && !engine.isBroadcastUnansweredError(refused) && /RPC error -32500/.test(refused.message) && leaks(refused.message, URLX).length === 0, refused?.message);
  up.state.mode = {};
  await stopBounded(h, 'check');
}

// --- Holding operations back --------------------------------------------------
{
  // Timed hold.
  const h = await start(up, { hold: { kind: 'timed', seconds: 1 } });
  const t = appTransport(h.appUrl);
  const before = up.sends();
  const a = makeOp();
  const t0 = Date.now();
  const hash = await new engine.BundlerClient(t, EP).sendUserOperation(a.op);
  check('hold: the operation is answered at once with the hash the app computed', hash === a.hash && Date.now() - t0 < 900 && up.sends() === before);
  const receipt = await t('eth_getUserOperationReceipt', [hash]);
  const byHash = await t('eth_getUserOperationByHash', [hash]);
  check('hold: while held, the receipt is null', receipt === null);
  check('hold: while held, the lookup answers the operation with a null blockNumber', byHash && byHash.blockNumber === null && byHash.entryPoint === EP && byHash.userOperation?.sender === a.wire.sender);
  const record = { userOpHash: hash, sentAt: Date.now() };
  const status = await pending.checkUserOperation(t, record, Date.now());
  check('app: while held, the pending card reads "in-bundler"', status.state === 'in-bundler', JSON.stringify(status));
  check('app: the card\'s sentence', pending.userOpStatusSentence(status) === 'The bundler still holds it and has not included it yet.', pending.userOpStatusSentence(status));
  const old = { sentAt: Date.now() - 11 * 60_000 };
  check('app: the lane guard counts a held operation older than ten minutes as "held" (it occupies its lane)', lanes.laneRecordState(old, { receipt: receipt !== null, bundlerReports: byHash !== null }, Date.now()) === 'held' && lanes.stateOccupiesLane('held'));
  check('app: a young record is "waiting"', lanes.laneRecordState({ sentAt: Date.now() }, { receipt: false }, Date.now()) === 'waiting');
  await sleep(1400);
  check('hold: after its time the operation is forwarded', up.sends() === before + 1 && up.state.received.filter((r) => r.method === 'eth_sendUserOperation').at(-1)?.params?.[0]?.nonce === a.wire.nonce);
  const n = up.state.received.length;
  await t('eth_getUserOperationReceipt', [hash]);
  check('hold: once forwarded, its lookups are passed on to the upstream', up.state.received.length === n + 1 && up.state.received.at(-1).method === 'eth_getUserOperationReceipt');
  up.state.receipts.set(hash, { success: true, receipt: { transactionHash: '0x' + 'ef'.repeat(32) } });
  const included = await pending.checkUserOperation(t, record, Date.now());
  check('app: once included upstream, the card reads included', included.state === 'included' && included.success === true);
  await stopBounded(h, 'check');
}
{
  // Manual hold: release, drop, report at exit.
  const h = await start(up, { hold: { kind: 'manual' } });
  const t = appTransport(h.appUrl);
  const before = up.sends();
  const ops = [makeOp(), makeOp(), makeOp(), makeOp()];
  for (const o of ops) await t('eth_sendUserOperation', [o.wire, EP]);
  check('manual hold: four operations held at once, none submitted', up.sends() === before);
  const st = await ctl(h, 'status');
  check('control: status lists the four held operations', st.json?.ok === true && st.json.operations.length === 4 && st.json.operations.every((x) => x.state === 'held'), st.text);
  const fifth = await rpc(h, 'eth_sendUserOperation', [makeOp().wire, EP]);
  check('manual hold: a fifth is still accepted up to --max-ops 5 (the app refuses a fifth itself)', fifth.json?.result !== undefined);
  const sixth = await rpc(h, 'eth_sendUserOperation', [makeOp().wire, EP]);
  check('bounds: a sixth over --max-ops 5 is refused, also when held', sixth.json?.error?.code === -32000 && /limit of 5/.test(sixth.json.error.message));
  const rel = await ctl(h, 'release');
  check('control: release forwards the oldest held operation', rel.json?.ok === true && rel.json.hash === ops[0].hash && rel.json.state === 'forwarded' && up.sends() === before + 1, rel.text);
  const drop = await ctl(h, 'drop', JSON.stringify({ hash: ops[2].hash }));
  check('control: drop by hash drops that operation', drop.json?.ok === true && drop.json.hash === ops[2].hash && drop.json.state === 'dropped', drop.text);
  const n = up.state.received.length;
  const dr = await t('eth_getUserOperationReceipt', [ops[2].hash]);
  const db = await t('eth_getUserOperationByHash', [ops[2].hash]);
  check('drop: both lookups of a dropped operation answer null, here', dr === null && db === null && up.state.received.length === n);
  const youngStatus = await pending.checkUserOperation(t, { userOpHash: ops[2].hash, sentAt: Date.now() }, Date.now());
  const oldStatus = await pending.checkUserOperation(t, { userOpHash: ops[2].hash, sentAt: Date.now() - 11 * 60_000 }, Date.now());
  check('app: a dropped operation reads "no record" and, after ten minutes, "most likely dropped"', youngStatus.state === 'unknown' && youngStatus.resendOffered === false && oldStatus.state === 'unknown' && oldStatus.resendOffered === true);
  check('app: the lane guard frees the lane of a dropped operation after ten minutes', lanes.laneRecordState({ sentAt: Date.now() - 11 * 60_000 }, { receipt: false, bundlerReports: false }, Date.now()) === 'dropped');
  const again = await ctl(h, 'drop', JSON.stringify({ hash: ops[2].hash }));
  check('control: a dropped operation cannot be dropped or released again', again.json?.ok === false);
  const noToken = await ctl(h, 'status', '{}', { token: h.token });
  check('control: the app\'s token does not open the control address', noToken.status === 404);
  const wrong = await ctl(h, 'release', '{}', { token: crypto.randomBytes(24).toString('base64url') });
  check('control: a wrong control token is refused', wrong.status === 404);
  const originCtl = await ctl(h, 'release', '{}', { headers: { origin: 'https://evil.example' } });
  check('control: the Origin rule holds for the control address too', originCtl.status === 403 && up.sends() === before + 1);
  const summary = await stopBounded(h, 'check');
  const neverHashes = summary.neverForwarded.map((x) => x.hash).sort();
  const expectedNever = [ops[1].hash, ops[2].hash, ops[3].hash, fifth.json.result].sort();
  check('exit: every operation still held or dropped is reported as never forwarded', JSON.stringify(neverHashes) === JSON.stringify(expectedNever), JSON.stringify(summary));
  check('exit: none of them was submitted', up.sends() === before + 1);
  check('exit: the printed lines say NEVER FORWARDED for each', expectedNever.every((x) => lines.some((l) => l.includes(x) && l.includes('NEVER FORWARDED'))));
  const logText = fs.readFileSync(h.logFile, 'utf8');
  const stopEntry = logText.trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.kind === 'stop');
  check('log: the stop entry lists the operations never forwarded', stopEntry && stopEntry.neverForwarded.length === 4);
}
{
  // Hold without --live: accepted, held and then not forwarded.
  const h = await start(up, { hold: { kind: 'timed', seconds: 1 }, live: false });
  const t = appTransport(h.appUrl);
  const before = up.sends();
  const a = makeOp();
  const hash = await t('eth_sendUserOperation', [a.wire, EP]);
  await sleep(1300);
  const byHash = await t('eth_getUserOperationByHash', [hash]);
  check('hold without --live: the operation is never submitted and then reads as no record', up.sends() === before && byHash === null);
  const summary = await stopBounded(h, 'check');
  check('hold without --live: reported as never forwarded', summary.neverForwarded.some((x) => x.hash === a.hash && x.state === 'not-forwarded'));
}
{
  // Hold, then the chain changes before the release.
  const h = await start(up, { hold: { kind: 'manual' } });
  const t = appTransport(h.appUrl);
  const before = up.sends();
  await t('eth_sendUserOperation', [makeOp().wire, EP]);
  up.state.chainId = '0x1';
  const rel = await ctl(h, 'release');
  up.state.chainId = '0xaa36a7';
  check('chain: a held operation is not forwarded when the upstream changed chain before its release', rel.json?.state === 'refused' && up.sends() === before, rel.text);
  await stopBounded(h, 'check');
}
{
  // The run's time limit.
  const h = await start(up, { hold: { kind: 'manual' }, runLimitMs: 600 });
  const t = appTransport(h.appUrl);
  const a = makeOp();
  await t('eth_sendUserOperation', [a.wire, EP]);
  const summary = await Promise.race([h.stopped, sleep(3000).then(() => null)]);
  check('bounds: the run ends by itself at its time limit', summary !== null && /time limit/.test(summary.reason), JSON.stringify(summary));
  check('bounds: an operation held at that moment is reported as never forwarded', summary?.neverForwarded?.some((x) => x.hash === a.hash && x.state === 'held'));
  const after = await rpc(h, 'eth_chainId', []);
  check('bounds: nothing answers after the run ended', after.status === 0, after.status);
}

// --- The log ---------------------------------------------------------------
{
  const files = fs.readdirSync(tmp).filter((f) => f.startsWith('bundler-forwarder-') && f.endsWith('.jsonl'));
  check('log: one file per started run', files.length === started.length, `${files.length} files, ${started.length} runs`);
  let allText = '';
  let parsedOk = true;
  for (const f of files) {
    const full = path.join(tmp, f);
    const mode = fs.statSync(full).mode & 0o777;
    if (mode !== 0o600) check(`log: ${f} is mode 0600`, false, mode.toString(8));
    const text = fs.readFileSync(full, 'utf8');
    allText += text;
    for (const l of text.trim().split('\n')) {
      try {
        JSON.parse(l);
      } catch {
        parsedOk = false;
      }
    }
  }
  check('log: every file is mode 0600', files.every((f) => (fs.statSync(path.join(tmp, f)).mode & 0o777) === 0o600));
  check('log: every line is JSON', parsedOk);
  check('log: no part of the upstream address', leaks(allText, URLX).length === 0, leaks(allText, URLX).join(' | '));
  check('log: no token and no control token', started.every((h) => !allText.includes(h.token) && !allText.includes(h.controlToken)));
  check('log: no parameter (the operations\' sender address never appears)', !allText.toLowerCase().includes('0x1111111111111111111111111111111111111111'));
  check('log: method names, outcomes, timings and hashes are there', /"method":"eth_sendUserOperation"/.test(allText) && /"outcome":"held"/.test(allText) && /"ms":\d+/.test(allText) && /"hash":"0x[0-9a-f]{64}"/.test(allText));
}

check('sanitise: no printed line quotes any part of the address', lines.every((l) => leaks(l, URLX).length === 0), lines.filter((l) => leaks(l, URLX).length > 0).slice(0, 2).join(' || '));
check('sanitise: no printed line carries a token', started.every((h) => lines.every((l) => !l.includes(h.token) && !l.includes(h.controlToken))));
check('cors: no answer carried an Access-Control header', allAnswers.length > 50 && allAnswers.every((r) => Object.keys(r.headers ?? {}).every((k) => !k.toLowerCase().startsWith('access-control-'))));
check('sanitise: no answer of any kind quoted the address', allAnswers.every((r) => leaks(r.text, URLX).length === 0));

// ---------------------------------------------------------------------------
// 5. The command line, as a process
// ---------------------------------------------------------------------------

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}
function run(args, envExtra, { untilReady = false, timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: root, env: { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', ...envExtra }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let readyResolve;
    const ready = new Promise((r) => {
      readyResolve = r;
    });
    child.stdout.on('data', (d) => {
      out += d;
      if (untilReady && out.includes('Control address')) readyResolve(true);
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const exited = new Promise((r) => child.on('exit', (code, signal) => {
      clearTimeout(timer);
      readyResolve(false);
      r({ code, signal });
    }));
    resolve({ child, ready, exited, out: () => out, err: () => err });
  });
}
function canConnect(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => resolve(false));
  });
}
{
  const port = await freePort();
  const envOk = { [fwd.ENV_NAME]: URLX };
  // Refusals to start.
  const bind = await run(['--port', String(port), '--chain', '11155111', '--log-dir', tmp, '--bind', '0.0.0.0'], envOk);
  const bindExit = await bind.exited;
  check('process: --bind 0.0.0.0 does not start', bindExit.code === 2 && /NOT STARTED: --bind may only be 127\.0\.0\.1/.test(bind.err()) && !(await canConnect(port)), bind.err());
  const main = await run(['--port', String(port), '--chain', '1', '--log-dir', tmp], envOk);
  const mainExit = await main.exited;
  check('process: --chain 1 (mainnet) does not start', mainExit.code === 2 && /NOT STARTED: --chain 1 is not one of the app's test networks/.test(main.err()), main.err());
  up.state.mode = { eth_chainId: 'error-address' };
  const bad = await run(['--port', String(port), '--chain', '11155111', '--log-dir', tmp], envOk);
  const badExit = await bad.exited;
  check('process: an upstream whose chain check fails does not start, and nothing listens', badExit.code === 1 && /NOT STARTED: the upstream bundler answered eth_chainId with error/.test(bad.err()) && !(await canConnect(port)), bad.err());
  check('process: that refusal quotes no part of the address', leaks(bad.out() + bad.err(), URLX).length === 0, bad.err());
  up.state.mode = {};
  const other = await run(['--port', String(port), '--chain', '84532', '--log-dir', tmp], envOk);
  const otherExit = await other.exited;
  check('process: --chain 84532 against an Ethereum Sepolia upstream does not start', otherExit.code === 1 && /serves chain id 11155111, not 84532/.test(other.err()), other.err());
  const noEnvRun = await run(['--port', String(port), '--chain', '11155111', '--log-dir', tmp], { BUNDLER_URL: URLX });
  const noEnvExit = await noEnvRun.exited;
  check('process: without FORWARDER_BUNDLER_URL it does not start (BUNDLER_URL is not read)', noEnvExit.code === 2 && /FORWARDER_BUNDLER_URL is not set/.test(noEnvRun.err()));
  // A real run.
  const p = await run(['--port', String(port), '--chain', '11155111', '--log-dir', tmp, '--live', '--hold', 'manual', '--max-ops', '3'], envOk, { untilReady: true });
  const ready = await p.ready;
  check('process: it starts and prints its local address', ready === true && /BUNDLER FORWARDER READY/.test(p.out()), p.out() + p.err());
  const m = /(http:\/\/127\.0\.0\.1:\d+\/)([A-Za-z0-9_-]{32,})\n/.exec(p.out());
  const c = /Control address[^:]*: (http:\/\/127\.0\.0\.1:\d+\/)([A-Za-z0-9_-]{32,})\/status /.exec(p.out());
  check('process: the printed address and control address carry the port and two tokens', m && c && m[1] === `http://127.0.0.1:${port}/` && m[2] !== c[2], p.out());
  check('process: the 10.0.2.2 form is printed for the emulator', p.out().includes(`http://10.0.2.2:${port}/${m?.[2]}`));
  if (m && c) {
    const h = { port, token: m[2], controlToken: c[2] };
    const t = appTransport(`http://127.0.0.1:${port}/${m[2]}`);
    check('process: the engine\'s transport is answered', (await t('eth_chainId', [])) === '0xaa36a7');
    up.state.mode = { eth_estimateUserOperationGas: 'error-address' };
    const e = await t('eth_estimateUserOperationGas', [makeOp().wire, EP]).catch((x) => x);
    check('process: an upstream error is passed on without the address', e instanceof Error && leaks(e.message, URLX).length === 0 && /\[upstream\]/.test(e.message), e?.message);
    up.state.mode = {};
    const held = makeOp();
    await t('eth_sendUserOperation', [held.wire, EP]);
    const st = await ctl(h, 'status');
    check('process: the control address answers', st.json?.operations?.length === 1);
  }
  p.child.kill('SIGTERM');
  const ex = await p.exited;
  const all = p.out() + p.err();
  check('process: SIGTERM stops it with exit code 0 and nothing listens afterwards', ex.code === 0 && !(await canConnect(port)), JSON.stringify(ex));
  check('process: at exit the held operation is reported as NEVER FORWARDED', /NEVER FORWARDED \(still held when the run ended\)/.test(all), all.slice(-600));
  check('process: nothing printed quotes any part of the address', leaks(all, URLX).length === 0, leaks(all, URLX).join(' | '));
  check('process: the tokens are printed in the ready lines only', m !== null && c !== null && all.split(m[2]).length - 1 === 2 && all.split(c[2]).length - 1 === 1, m && c ? `${all.split(m[2]).length - 1}, ${all.split(c[2]).length - 1}` : 'no ready lines');
}

// ---------------------------------------------------------------------------

for (const h of started) await stopBounded(h, 'check end');
const upClosed = new Promise((resolve) => up.server.close(() => resolve()));
up.server.closeAllConnections?.();
await upClosed;
if (KEEP) console.log(`kept: ${tmp}`);
else fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
