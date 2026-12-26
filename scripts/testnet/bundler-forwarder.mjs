/**
 * The local bundler forwarder (phase 34, item 15; slice p34-15).
 *
 * WHAT IT IS. A small JSON-RPC forwarder that listens on this Mac's loopback
 * interface (127.0.0.1) only and passes the requests a throwaway wallet's
 * smart account makes of its bundler on to ONE real bundler address, which it
 * reads from one environment variable and never prints. A throwaway wallet in
 * a development build, a release build or the iOS Simulator is given the
 * forwarder's local address, which is not a secret; the app never holds the
 * real one. Told to hold operations back (--hold), the same program is the
 * slow bundler with which parallel sends can be seen for real (phase 33,
 * item 14).
 *
 * THE APPROVAL AND ITS BOUND. The Chairperson approved this program on
 * 2026-12-26 ("yes okay for MVP"; docs/phases/phase-33.md, "The Chairperson's
 * answers of 2026-12-26", answer 2, and "One question the two added parts
 * raise"). The CTO reads "for MVP" as its bound: it serves the work on the two
 * MVPs with THROWAWAY wallets, on this development Mac, on TEST NETWORKS only;
 * it is started only in the way rule 3 of docs/agent-rules/
 * SECRETS_AND_LIVE_SCRIPTS.md allows; it is not a lasting part of the product
 * and is not approved for any other key or address.
 *
 * HOW THE CTO STARTS IT (rule 3: one subshell that runs only this script and
 * echoes no variable), from the main checkout's root, after `npm run build`
 * (the script imports the engine's dist and the app's chain table):
 *
 *   ( set -a; . .dev-wallet/env; set +a; FORWARDER_BUNDLER_URL="https://rpc.zerodev.app/api/v3/$ZERODEV_PROJECT_ID/chain/11155111" node scripts/testnet/bundler-forwarder.mjs --port 4337 --chain 11155111 --log-dir .local/p34 --live )
 *
 * The address form is the one the wallet itself uses for its bundler
 * (app/src/wallet/zerodev-provider-route.ts, header) and the one
 * scripts/testnet/kernel-smoke.mjs's header gives; the chain id at the end of
 * the address and --chain must name the same test network. The variable is
 * set on the node command alone, so it lives only in this process's
 * environment; the script removes it from process.env once read. Never pass
 * the address as a command-line argument (other processes can read those).
 *
 * THE ONE ENVIRONMENT VARIABLE IT READS:
 *   FORWARDER_BUNDLER_URL  the real bundler address (required). https only;
 *                          plain http is accepted only for 127.0.0.1 or
 *                          localhost (the offline check's stand-in). It is
 *                          NEVER printed, logged or passed back: every line
 *                          this script prints or logs and every answer body
 *                          it sends goes through a redactor that removes the
 *                          address, its host, its path, its query and every
 *                          long path segment or query value, in plain,
 *                          percent-encoded and percent-decoded forms, in any
 *                          letter case. Upstream and transport errors are
 *                          never passed on as they are: a transport error is
 *                          replaced by this script's own sentence, and a
 *                          JSON-RPC error's message goes through the redactor
 *                          (its `data` member is dropped).
 *
 * THE LIVE SWITCH: --live. WITHOUT IT, NO OPERATION IS EVER FORWARDED: every
 * eth_sendUserOperation is refused with a JSON-RPC error (or, with --hold,
 * accepted, held and then reported as "not forwarded, not live"), while the
 * reading methods, the gas estimates and the ERC-7677 paymaster questions are
 * still passed on. With --live, operations are forwarded to the real bundler
 * and spend test coins of the account that sends them.
 *
 * Arguments:
 *   --port <n>                 required; 1024 to 65535.
 *   --chain <id>               required; decimal chain id. Must be one of the
 *                              app's test-network profiles
 *                              (app/src/config/evm-chain.ts EVM_TEST_PROFILES,
 *                              read at start, never retyped here), and the
 *                              upstream's eth_chainId must equal it at start
 *                              (otherwise it does not start) and again right
 *                              before each operation is forwarded (otherwise
 *                              that operation is not forwarded).
 *   --log-dir <dir>            required; an existing folder (not inside a
 *                              .dev-wallet folder). One JSON-lines file per
 *                              run is written there, mode 0600: method names,
 *                              timings, outcomes and operation hashes only.
 *   --bind 127.0.0.1           optional; any other value is refused. The
 *                              program never listens on another interface.
 *   --live                     see above.
 *   --hold <seconds>|manual    optional; hold each accepted operation for that
 *                              many seconds (1 to 3600) before forwarding it,
 *                              or, with "manual", until the CTO releases it
 *                              through the control address (below).
 *   --max-ops <n>              optional; at most n operations accepted per run
 *                              (forwarded or held); default 5, at most 20.
 *   --max-requests <n>         optional; at most n requests answered per run;
 *                              default 10000, at most 100000.
 *   --max-minutes <n>          optional; the run ends by itself after n
 *                              minutes; default 60, at most 240.
 *   --upstream-timeout-ms <n>  optional; per request to the upstream; default
 *                              30000, from 1000 to 55000 (below the app's
 *                              60-second broadcast time-out,
 *                              packages/chains-evm/src/rpc.ts
 *                              BROADCAST_TIMEOUT_MS).
 *
 * WHAT IT EXPOSES WHILE IT RUNS. Any program on this Mac that knows the
 * printed local address (its path is a random token made at each start) can
 * ask the real bundler, through the project's bundler account, the methods on
 * the list below, and, with --live, submit up to --max-ops operations. Nothing
 * else: a request without the token, with a Host header other than
 * 127.0.0.1:<port>, localhost:<port> or 10.0.2.2:<port>, with an Origin header
 * (which a web browser sends and the app does not), with a content type other
 * than application/json (which a web page cannot send without a CORS
 * preflight), over another HTTP method than POST, larger than 256 KiB, a
 * JSON-RPC batch, or a method not on the list is refused before anything is
 * asked of the upstream. No CORS header is ever sent, so a web page can read
 * no answer. A second random token is the control address, printed once for
 * the CTO, never to be entered into a wallet.
 *
 * THE METHODS IT FORWARDS (every JSON-RPC method the app and the engine send
 * to a bundler address; the slice's report lists the call sites):
 *   eth_chainId, eth_supportedEntryPoints, eth_estimateUserOperationGas,
 *   eth_sendUserOperation, eth_getUserOperationReceipt,
 *   eth_getUserOperationByHash, rundler_maxPriorityFeePerGas,
 *   pimlico_getUserOperationGasPrice, and pm_getPaymasterStubData /
 *   pm_getPaymasterData only with the context { token: <address> } that the
 *   app's ERC-7677 USDC-fee route sends to the bundler address
 *   (packages/chains-evm/src/erc7677-token-paymaster.ts), so the forwarder
 *   cannot be used as a sponsoring paymaster. Each method's parameters must
 *   have the shape the engine sends (EntryPoint v0.7, the run's chain).
 *
 * HOLDING OPERATIONS BACK (--hold). An accepted eth_sendUserOperation is
 * answered at once with the operation's hash, computed here with the engine's
 * own getUserOpHash (packages/chains-evm/src/userop.ts), exactly the hash the
 * app computed and signed. While it is held, eth_getUserOperationReceipt for
 * it answers null and eth_getUserOperationByHash answers the operation with a
 * null blockNumber (ERC-7769's answer for an operation pending in a bundler's
 * mempool), so the app's pending card says "The bundler still holds it and has
 * not included it yet." and its lane guard counts the operation as waiting
 * (app/src/wallet/pending-transactions.ts checkUserOperation,
 * app/src/wallet/lanes.ts laneRecordState). When the hold ends the operation
 * is forwarded (with --live; the chain is checked again first) and the
 * lookups are passed on from then. An operation DROPPED through the control
 * address is never forwarded; both lookups for it then answer null, which the
 * app reads as "no record" and, after ten minutes, as "most likely dropped".
 * An operation still held when the run ends is reported at exit, and in the
 * log, as never forwarded. A held operation's fees and paymaster data age:
 * the bundler may refuse it when it is finally forwarded.
 *
 * The control address (POST, Content-Type application/json, from this Mac):
 *   curl -s -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:<port>/<control token>/status
 *   .../release  releases the oldest held operation (or {"hash":"0x…"})
 *   .../drop     drops the oldest held operation (or {"hash":"0x…"}); it is never forwarded
 *
 * HOW THE WALLET REACHES IT. The Android emulator: `adb reverse tcp:<port>
 * tcp:<port>` (the way Metro is reached, docs/agent-rules/EMULATOR.md), then
 * http://127.0.0.1:<port>/<token>; or, without adb reverse,
 * http://10.0.2.2:<port>/<token> (the emulator's alias for this Mac's
 * loopback interface, app/src/config/endpoint-url.ts). The iOS Simulator
 * shares this Mac's network stack: http://127.0.0.1:<port>/<token>. The app
 * accepts plain http only for those loopback hosts
 * (app/src/config/endpoint-url.ts LOOPBACK_HOSTS).
 *
 * NOT ESTABLISHED by the offline check (stand-ins only): anything about the
 * real bundler's behaviour; whether a release build allows plain http to a
 * loopback address (Android's cleartext rule, iOS's App Transport Security);
 * whether Expo Go adds headers this program refuses. The USDC-fee route's
 * quote-side routing of slice p33-13c (?provider=PIMLICO) is NOT applied
 * through this program: the app derives that route only from a
 * rpc.zerodev.app address, so behind the forwarder the route asks its quote
 * of the plain address, as before slice p33-13c.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = await import(pathToFileURL(path.resolve(here, '../../packages/chains-evm/dist/index.js')).href);
const chainTable = await import(pathToFileURL(path.resolve(here, '../../app/src/config/evm-chain.ts')).href);

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The one environment variable this script reads. */
export const ENV_NAME = 'FORWARDER_BUNDLER_URL';

/** The only address the program listens on. */
export const BIND_ADDRESS = '127.0.0.1';

/** EntryPoint v0.7, the only EntryPoint the app uses (the engine's constant). */
export const ENTRY_POINT = engine.ENTRYPOINT_V07;

/** Every method forwarded; nothing else is. */
export const FORWARDED_METHODS = Object.freeze([
  'eth_chainId',
  'eth_supportedEntryPoints',
  'eth_estimateUserOperationGas',
  'eth_sendUserOperation',
  'eth_getUserOperationReceipt',
  'eth_getUserOperationByHash',
  'rundler_maxPriorityFeePerGas',
  'pimlico_getUserOperationGasPrice',
  'pm_getPaymasterStubData',
  'pm_getPaymasterData',
]);

export const REQUEST_MAX_BYTES = 256 * 1024;
export const ANSWER_MAX_BYTES = 2 * 1024 * 1024;
export const UPSTREAM_MESSAGE_MAX = 2000;

export const DEFAULTS = Object.freeze({ maxOps: 5, maxRequests: 10_000, maxMinutes: 60, upstreamTimeoutMs: 30_000 });
export const LIMITS = Object.freeze({
  maxOps: 20,
  maxRequests: 100_000,
  maxMinutes: 240,
  upstreamTimeoutMinMs: 1_000,
  upstreamTimeoutMaxMs: 55_000,
  holdMaxSeconds: 3_600,
});

/** JSON-RPC error codes this program answers with. */
export const CODES = Object.freeze({
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  refused: -32000,
  upstream: -32603,
});

/**
 * The test networks, read from the app's chain table (pure data with no
 * imports, app/src/config/evm-chain.ts): decimal chain id to label.
 */
export const TEST_CHAINS = new Map(
  chainTable.EVM_TEST_PROFILES.filter((p) => p.testnet === true && /^eip155:[1-9][0-9]*$/.test(p.caip2)).map((p) => [
    BigInt(p.caip2.slice('eip155:'.length)),
    p.label,
  ]),
);

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/;
const BYTES = /^0x(?:[0-9a-fA-F]{2})*$/;
const PRINTABLE_METHOD = /^[A-Za-z0-9_]{1,64}$/;

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

function wholeNumber(text, name, min, max) {
  if (typeof text !== 'string' || !/^[0-9]{1,9}$/.test(text)) return { ok: false, reason: `${name} must be a whole number from ${min} to ${max}` };
  const n = Number(text);
  if (n < min || n > max) return { ok: false, reason: `${name} must be a whole number from ${min} to ${max}` };
  return { ok: true, value: n };
}

/**
 * Checks the upstream address WITHOUT ever putting it, or any part of it, in a
 * reason. Answers { ok, url } or { ok: false, reason }.
 */
export function checkUpstreamAddress(text) {
  if (typeof text !== 'string' || text.trim() === '') return { ok: false, reason: `${ENV_NAME} is not set` };
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    return { ok: false, reason: `${ENV_NAME} is not a URL` };
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    return { ok: false, reason: `${ENV_NAME} must be an https address (plain http only for 127.0.0.1 or localhost)` };
  }
  if (url.hash !== '') return { ok: false, reason: `${ENV_NAME} must not carry a fragment` };
  return { ok: true, url: text.trim() };
}

/** Parses the arguments and the one environment variable. Never puts the address in a reason. */
export function parseOptions(argv, env) {
  const known = new Set(['--port', '--chain', '--log-dir', '--bind', '--hold', '--max-ops', '--max-requests', '--max-minutes', '--upstream-timeout-ms']);
  const flags = new Set(['--live']);
  const values = new Map();
  let live = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (flags.has(a)) {
      live = true;
      continue;
    }
    if (!known.has(a)) {
      // An argument is echoed only when it has the shape of an option name: an
      // address given as an argument by mistake must not be printed, in part either.
      const shown = typeof a === 'string' && /^--[a-z][a-z-]{0,30}$/.test(a) ? a : '(an argument that is not printed)';
      return { ok: false, reason: `unknown argument ${shown}` };
    }
    if (values.has(a)) return { ok: false, reason: `${a} is given twice` };
    if (i + 1 >= argv.length) return { ok: false, reason: `${a} needs a value` };
    values.set(a, argv[++i]);
  }
  const bind = values.get('--bind') ?? BIND_ADDRESS;
  if (bind !== BIND_ADDRESS) return { ok: false, reason: `--bind may only be ${BIND_ADDRESS}; this program never listens on another address` };
  if (!values.has('--port')) return { ok: false, reason: '--port is required' };
  const port = wholeNumber(values.get('--port'), '--port', 1024, 65535);
  if (!port.ok) return port;
  if (!values.has('--chain')) return { ok: false, reason: '--chain is required' };
  const chainText = values.get('--chain');
  if (!/^[1-9][0-9]{0,15}$/.test(chainText)) return { ok: false, reason: '--chain must be a decimal chain id' };
  const chainId = BigInt(chainText);
  if (!TEST_CHAINS.has(chainId)) {
    return { ok: false, reason: `--chain ${chainText} is not one of the app's test networks (${[...TEST_CHAINS.keys()].join(', ')})` };
  }
  if (!values.has('--log-dir')) return { ok: false, reason: '--log-dir is required' };
  const logDir = path.resolve(values.get('--log-dir'));
  if (logDir.split(path.sep).includes('.dev-wallet')) return { ok: false, reason: '--log-dir must not be inside a .dev-wallet folder' };
  let stat = null;
  try {
    stat = fs.statSync(logDir);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isDirectory()) return { ok: false, reason: '--log-dir must be an existing folder' };
  let hold = null;
  if (values.has('--hold')) {
    const h = values.get('--hold');
    if (h === 'manual') hold = { kind: 'manual' };
    else {
      const s = wholeNumber(h, '--hold', 1, LIMITS.holdMaxSeconds);
      if (!s.ok) return { ok: false, reason: `--hold must be "manual" or a whole number of seconds from 1 to ${LIMITS.holdMaxSeconds}` };
      hold = { kind: 'timed', seconds: s.value };
    }
  }
  const maxOps = values.has('--max-ops') ? wholeNumber(values.get('--max-ops'), '--max-ops', 1, LIMITS.maxOps) : { ok: true, value: DEFAULTS.maxOps };
  if (!maxOps.ok) return maxOps;
  const maxRequests = values.has('--max-requests')
    ? wholeNumber(values.get('--max-requests'), '--max-requests', 1, LIMITS.maxRequests)
    : { ok: true, value: DEFAULTS.maxRequests };
  if (!maxRequests.ok) return maxRequests;
  const maxMinutes = values.has('--max-minutes')
    ? wholeNumber(values.get('--max-minutes'), '--max-minutes', 1, LIMITS.maxMinutes)
    : { ok: true, value: DEFAULTS.maxMinutes };
  if (!maxMinutes.ok) return maxMinutes;
  const timeout = values.has('--upstream-timeout-ms')
    ? wholeNumber(values.get('--upstream-timeout-ms'), '--upstream-timeout-ms', LIMITS.upstreamTimeoutMinMs, LIMITS.upstreamTimeoutMaxMs)
    : { ok: true, value: DEFAULTS.upstreamTimeoutMs };
  if (!timeout.ok) return timeout;
  const upstream = checkUpstreamAddress(env[ENV_NAME]);
  if (!upstream.ok) return upstream;
  return {
    ok: true,
    options: {
      upstreamUrl: upstream.url,
      port: port.value,
      chainId,
      logDir,
      live,
      hold,
      maxOps: maxOps.value,
      maxRequests: maxRequests.value,
      maxMinutes: maxMinutes.value,
      upstreamTimeoutMs: timeout.value,
    },
  };
}

/**
 * Parses the options and then removes the address from the environment it was
 * read from, whether or not the options were accepted: the address is read
 * once and is not left where a later dump of the environment would show it.
 */
export function takeOptions(argv, env) {
  const parsed = parseOptions(argv, env);
  delete env[ENV_NAME];
  return parsed;
}

// ---------------------------------------------------------------------------
// The redactor
// ---------------------------------------------------------------------------

/** The shortest path segment or query value that is removed wherever it appears. */
export const SECRET_PART_MIN = 12;

/**
 * A function that removes the upstream address and its parts from a text:
 * the address as given and as parsed, its host and host name, its path, its
 * query, its user name and password, each name=value pair of its query, each
 * path segment and query value of at least SECRET_PART_MIN characters; each in
 * its plain, percent-decoded and percent-encoded forms, in any letter case.
 */
export function createRedactor(upstreamUrl) {
  const url = new URL(upstreamUrl);
  const raw = [upstreamUrl, url.href, url.href.replace(/\/+$/, ''), url.host, url.hostname, url.username, url.password];
  if (url.pathname.length > 1) raw.push(url.pathname, url.pathname.replace(/\/+$/, ''));
  if (url.search.length > 1) raw.push(url.search, url.search.slice(1));
  for (const segment of url.pathname.split('/')) if (segment.length >= SECRET_PART_MIN) raw.push(segment);
  for (const pair of url.search.slice(1).split('&')) {
    if (pair === '') continue;
    raw.push(pair);
    const value = pair.slice(pair.indexOf('=') + 1);
    if (pair.includes('=') && value.length >= 4) raw.push(value);
  }
  const parts = new Set();
  for (const r of raw) {
    if (typeof r !== 'string' || r.length < 4) continue;
    parts.add(r);
    try {
      parts.add(decodeURIComponent(r));
    } catch {
      // A part that cannot be decoded is kept in its other forms.
    }
    parts.add(encodeURIComponent(r));
    parts.add(r.replace(/&/g, '\\u0026'));
  }
  const ordered = [...parts].filter((p) => p.length >= 4).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(ordered.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  return (text) => String(text ?? '').replace(pattern, '[upstream]');
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/** The Host header values accepted for a listener on `port`. */
export function acceptedHosts(port) {
  return [`127.0.0.1:${port}`, `localhost:${port}`, `10.0.2.2:${port}`];
}

/**
 * Decides from the headers alone whether a request may be read. Answers null,
 * or { status, reason } for a refusal. Exactly one Host header, one of
 * acceptedHosts(port); no Origin header; Content-Type application/json (with
 * parameters allowed, as OkHttp adds "; charset=utf-8").
 */
export function headerRefusal(rawHeaders, port) {
  const hosts = [];
  let origin = false;
  const types = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    const name = String(rawHeaders[i]).toLowerCase();
    if (name === 'host') hosts.push(String(rawHeaders[i + 1]).toLowerCase());
    else if (name === 'origin') origin = true;
    else if (name === 'content-type') types.push(String(rawHeaders[i + 1]));
  }
  if (hosts.length !== 1 || !acceptedHosts(port).includes(hosts[0])) {
    return { status: 403, reason: 'refused: its Host header is not this listener on the loopback interface' };
  }
  if (origin) return { status: 403, reason: 'refused: it carries an Origin header, which a web browser sends and the app does not' };
  if (types.length !== 1 || types[0].split(';')[0].trim().toLowerCase() !== 'application/json') {
    return { status: 415, reason: 'refused: its Content-Type is not application/json' };
  }
  return null;
}

/** Constant-time comparison of a request path with the expected one. */
export function samePath(actual, expected) {
  const a = Buffer.from(String(actual));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isQuantity(v) {
  return typeof v === 'string' && QUANTITY.test(v);
}
function isBytes(v) {
  return typeof v === 'string' && BYTES.test(v) && v.length <= 2 + 2 * REQUEST_MAX_BYTES;
}
function isAddress(v) {
  return typeof v === 'string' && ADDRESS.test(v);
}
function sameAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

const OP_FIELDS = new Set([
  'sender',
  'nonce',
  'factory',
  'factoryData',
  'callData',
  'callGasLimit',
  'verificationGasLimit',
  'preVerificationGas',
  'maxFeePerGas',
  'maxPriorityFeePerGas',
  'paymaster',
  'paymasterVerificationGasLimit',
  'paymasterPostOpGasLimit',
  'paymasterData',
  'signature',
  'eip7702Auth',
]);

/**
 * Turns the wire form of a v0.7 operation (packages/chains-evm/src/rpc.ts
 * toRpcUserOperation) into the engine's UserOperation, or answers null when
 * a field has the wrong shape. eip7702Auth is checked to be an object and is
 * not part of the v0.7 hash.
 */
export function operationFromWire(wire) {
  if (wire === null || typeof wire !== 'object' || Array.isArray(wire)) return null;
  for (const key of Object.keys(wire)) if (!OP_FIELDS.has(key)) return null;
  const required = ['nonce', 'callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas'];
  if (!isAddress(wire.sender) || !isBytes(wire.callData) || !isBytes(wire.signature)) return null;
  for (const key of required) if (!isQuantity(wire[key])) return null;
  for (const key of ['paymasterVerificationGasLimit', 'paymasterPostOpGasLimit']) if (wire[key] !== undefined && !isQuantity(wire[key])) return null;
  for (const key of ['factory', 'paymaster']) if (wire[key] !== undefined && !isAddress(wire[key])) return null;
  for (const key of ['factoryData', 'paymasterData']) if (wire[key] !== undefined && !isBytes(wire[key])) return null;
  if (wire.eip7702Auth !== undefined && (wire.eip7702Auth === null || typeof wire.eip7702Auth !== 'object')) return null;
  const op = {
    sender: wire.sender,
    nonce: BigInt(wire.nonce),
    callData: engine.toBytes(wire.callData),
    callGasLimit: BigInt(wire.callGasLimit),
    verificationGasLimit: BigInt(wire.verificationGasLimit),
    preVerificationGas: BigInt(wire.preVerificationGas),
    maxFeePerGas: BigInt(wire.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(wire.maxPriorityFeePerGas),
    signature: engine.toBytes(wire.signature),
  };
  if (wire.factory !== undefined) op.factory = wire.factory;
  if (wire.factoryData !== undefined) op.factoryData = engine.toBytes(wire.factoryData);
  if (wire.paymaster !== undefined) op.paymaster = wire.paymaster;
  if (wire.paymasterVerificationGasLimit !== undefined) op.paymasterVerificationGasLimit = BigInt(wire.paymasterVerificationGasLimit);
  if (wire.paymasterPostOpGasLimit !== undefined) op.paymasterPostOpGasLimit = BigInt(wire.paymasterPostOpGasLimit);
  if (wire.paymasterData !== undefined) op.paymasterData = engine.toBytes(wire.paymasterData);
  return op;
}

/** The operation's hash as the app computes and signs it (EntryPoint v0.7). */
export function operationHash(wire, chainId) {
  const op = operationFromWire(wire);
  if (op === null) return null;
  return engine.toHex(engine.getUserOpHash(op, ENTRY_POINT, chainId)).toLowerCase();
}

/**
 * Checks one request's parameters against the shape the engine sends for its
 * method. Answers null when they fit, or the reason they do not.
 */
export function paramsProblem(method, params, chainId) {
  if (!Array.isArray(params)) return 'params must be an array';
  switch (method) {
    case 'eth_chainId':
    case 'eth_supportedEntryPoints':
    case 'rundler_maxPriorityFeePerGas':
    case 'pimlico_getUserOperationGasPrice':
      return params.length === 0 ? null : `${method} takes no parameters`;
    case 'eth_getUserOperationReceipt':
    case 'eth_getUserOperationByHash':
      return params.length === 1 && typeof params[0] === 'string' && HASH.test(params[0]) ? null : `${method} takes one operation hash`;
    case 'eth_estimateUserOperationGas':
      if (params.length !== 2 || params[0] === null || typeof params[0] !== 'object' || Array.isArray(params[0])) return `${method} takes an operation and the EntryPoint`;
      return sameAddress(params[1], ENTRY_POINT) ? null : `${method} is forwarded for EntryPoint v0.7 only`;
    case 'eth_sendUserOperation':
      if (params.length !== 2) return `${method} takes an operation and the EntryPoint`;
      if (!sameAddress(params[1], ENTRY_POINT)) return `${method} is forwarded for EntryPoint v0.7 only`;
      return operationFromWire(params[0]) === null ? 'the operation does not have the shape of a v0.7 UserOperation' : null;
    case 'pm_getPaymasterStubData':
    case 'pm_getPaymasterData': {
      if (params.length !== 4) return `${method} takes an operation, the EntryPoint, the chain id and a context`;
      if (params[0] === null || typeof params[0] !== 'object' || Array.isArray(params[0])) return `${method} takes an operation first`;
      if (!sameAddress(params[1], ENTRY_POINT)) return `${method} is forwarded for EntryPoint v0.7 only`;
      if (typeof params[2] !== 'string' || !QUANTITY.test(params[2]) || BigInt(params[2]) !== chainId) return `${method} is forwarded for this run's chain only`;
      const context = params[3];
      const tokenOnly =
        context !== null && typeof context === 'object' && !Array.isArray(context) && Object.keys(context).length === 1 && isAddress(context.token);
      return tokenOnly ? null : `${method} is forwarded only with the context { token } of the USDC-fee route, so this forwarder never sponsors an operation`;
    }
    default:
      return `${method} is not forwarded`;
  }
}

// ---------------------------------------------------------------------------
// The forwarder
// ---------------------------------------------------------------------------

function errorAnswer(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function refusal(id, code, reason) {
  return errorAnswer(id, code, `The local bundler forwarder refused this request: ${reason}.`);
}

function printableMethod(method) {
  return typeof method === 'string' && PRINTABLE_METHOD.test(method) ? method : '(a method name that is not printed)';
}

/**
 * Starts the forwarder: checks the upstream's chain first (nothing listens
 * before that check passes), then listens on 127.0.0.1:<port>. Resolves to a
 * handle; rejects with an Error whose message is already redacted.
 *
 * @param {object} o parsed options (parseOptions().options), plus for tests:
 *   port 0 (any free port), `write` (a line sink; default stdout) and
 *   `fetchImpl` (default the global fetch).
 */
export async function startForwarder(o) {
  const redact = createRedactor(o.upstreamUrl);
  const write = o.write ?? ((line) => process.stdout.write(`${line}\n`));
  const fetchImpl = o.fetchImpl ?? globalThis.fetch;
  const say = (text) => write(redact(`[forwarder] ${text}`));
  const startedAt = Date.now();
  const chainHex = '0x' + o.chainId.toString(16);
  const chainLabel = TEST_CHAINS.get(o.chainId);
  const token = crypto.randomBytes(24).toString('base64url');
  const controlToken = crypto.randomBytes(24).toString('base64url');
  const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, '-');
  const logFile = path.join(o.logDir, `bundler-forwarder-${stamp}-${process.pid}.jsonl`);
  const logFd = fs.openSync(logFile, 'a', 0o600);
  const log = (entry) => {
    const line = redact(JSON.stringify({ at: new Date().toISOString(), ms: Date.now() - startedAt, ...entry }));
    try {
      fs.writeSync(logFd, `${line}\n`);
    } catch {
      // A log write that fails must not stop the forwarder.
    }
  };

  let upstreamId = 0;
  const inflight = new Set();

  /**
   * Asks the upstream one method. Answers one of:
   *   { kind: 'result', result }
   *   { kind: 'error', code, message }       (a JSON-RPC error, message redacted)
   *   { kind: 'http', status }               (the upstream answered a non-2xx status)
   *   { kind: 'failed', status, reason }     (no usable answer; status 502 or 504)
   * Never carries the upstream's own transport error text.
   */
  async function ask(method, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.upstreamTimeoutMs);
    const work = (async () => {
      let response;
      try {
        response = await fetchImpl(o.upstreamUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++upstreamId, method, params }),
          redirect: 'error',
          signal: controller.signal,
        });
      } catch {
        return controller.signal.aborted
          ? { kind: 'failed', status: 504, reason: `the upstream bundler gave no answer within ${Math.round(o.upstreamTimeoutMs / 1000)} seconds` }
          : { kind: 'failed', status: 502, reason: 'the connection to the upstream bundler failed' };
      }
      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {
          // Nothing of the upstream's body is used.
        }
        return { kind: 'http', status: response.status >= 400 && response.status <= 599 ? response.status : 502 };
      }
      const chunks = [];
      let size = 0;
      try {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > ANSWER_MAX_BYTES) {
            controller.abort();
            return { kind: 'failed', status: 502, reason: `the upstream bundler's answer is larger than ${ANSWER_MAX_BYTES} bytes` };
          }
          chunks.push(value);
        }
      } catch {
        return controller.signal.aborted
          ? { kind: 'failed', status: 504, reason: `the upstream bundler gave no answer within ${Math.round(o.upstreamTimeoutMs / 1000)} seconds` }
          : { kind: 'failed', status: 502, reason: "the upstream bundler's answer could not be read" };
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return { kind: 'failed', status: 502, reason: 'the upstream bundler answered with something that is not JSON' };
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return { kind: 'failed', status: 502, reason: 'the upstream bundler did not answer with one JSON-RPC answer' };
      }
      if (body.error !== undefined && body.error !== null) {
        const code = Number.isInteger(body.error?.code) ? body.error.code : CODES.upstream;
        const text = typeof body.error?.message === 'string' ? body.error.message : 'the upstream bundler answered with an error without a message';
        return { kind: 'error', code, message: redact(text).slice(0, UPSTREAM_MESSAGE_MAX) };
      }
      if (!('result' in body)) return { kind: 'failed', status: 502, reason: 'the upstream bundler answered with neither a result nor an error' };
      return { kind: 'result', result: body.result };
    })();
    inflight.add(work);
    try {
      return await work;
    } finally {
      clearTimeout(timer);
      inflight.delete(work);
    }
  }

  /** Reads the upstream's chain; answers null when it equals the run's chain, else the reason. */
  async function chainProblem() {
    const a = await ask('eth_chainId', []);
    if (a.kind !== 'result') {
      return a.kind === 'error'
        ? `the upstream bundler answered eth_chainId with error ${a.code}: ${a.message}`
        : a.kind === 'http'
          ? `the upstream bundler answered eth_chainId with HTTP ${a.status}`
          : a.reason;
    }
    if (typeof a.result !== 'string' || !QUANTITY.test(a.result)) return 'the upstream bundler answered eth_chainId with something that is not a chain id';
    const reported = BigInt(a.result);
    if (reported !== o.chainId) return `the upstream bundler serves chain id ${reported}, not ${o.chainId}`;
    return null;
  }

  // The chain check comes before anything listens.
  const startProblem = await chainProblem();
  if (startProblem !== null) {
    fs.closeSync(logFd);
    try {
      fs.unlinkSync(logFile);
    } catch {
      // Nothing was logged.
    }
    throw new Error(redact(startProblem));
  }

  /** Held and handled operations, by lowercase hash. */
  const ops = new Map();
  const order = [];
  let accepted = 0;
  let answered = 0;
  let stopping = false;

  const receiptHeld = (hash) => {
    const entry = ops.get(hash);
    return entry !== undefined && ['held', 'forwarding', 'dropped', 'not-forwarded', 'refused'].includes(entry.state);
  };

  async function forwardHeld(entry, why) {
    entry.state = 'forwarding';
    if (entry.timer) clearTimeout(entry.timer);
    if (!o.live) {
      entry.state = 'not-forwarded';
      say(`operation ${entry.hash}: hold ended (${why}); NOT FORWARDED, the forwarder was started without --live`);
      log({ kind: 'release', hash: entry.hash, outcome: 'not forwarded (not live)', why });
      return;
    }
    const problem = await chainProblem();
    if (problem !== null) {
      entry.state = 'refused';
      say(`operation ${entry.hash}: NOT FORWARDED at its release: ${problem}`);
      log({ kind: 'release', hash: entry.hash, outcome: 'not forwarded (chain check)', why });
      return;
    }
    const t0 = Date.now();
    const a = await ask('eth_sendUserOperation', entry.params);
    const ms = Date.now() - t0;
    if (a.kind === 'result') {
      const returned = typeof a.result === 'string' ? a.result.toLowerCase() : null;
      entry.state = 'forwarded';
      if (returned !== entry.hash) {
        say(`operation ${entry.hash}: forwarded, BUT THE UPSTREAM ANSWERED ANOTHER HASH (${returned === null ? 'not a string' : returned}); the app looks it up under its own hash`);
        log({ kind: 'release', hash: entry.hash, outcome: 'forwarded, hash differs', upstreamHash: returned !== null && HASH.test(returned) ? returned : null, ms, why });
      } else {
        say(`operation ${entry.hash}: forwarded after ${Math.round((Date.now() - entry.acceptedAt) / 1000)} s held; the upstream accepted it`);
        log({ kind: 'release', hash: entry.hash, outcome: 'forwarded, accepted', ms, why });
      }
    } else if (a.kind === 'error') {
      entry.state = 'refused';
      say(`operation ${entry.hash}: forwarded at its release and REFUSED by the upstream: error ${a.code}: ${a.message}`);
      log({ kind: 'release', hash: entry.hash, outcome: `refused by the upstream (code ${a.code})`, ms, why });
    } else {
      // No answer: the upstream may or may not hold it, so its lookups are passed on.
      entry.state = 'forwarded';
      const reason = a.kind === 'http' ? `HTTP ${a.status}` : a.reason;
      say(`operation ${entry.hash}: forwarded at its release; OUTCOME UNKNOWN (${reason}); its lookups are passed on`);
      log({ kind: 'release', hash: entry.hash, outcome: 'forwarded, outcome unknown', ms, why });
    }
  }

  function pickHeld(hash) {
    if (typeof hash === 'string') {
      const entry = ops.get(hash.toLowerCase());
      return entry && entry.state === 'held' ? entry : null;
    }
    for (const h of order) {
      const entry = ops.get(h);
      if (entry.state === 'held') return entry;
    }
    return null;
  }

  /** Handles one JSON-RPC request object; answers { status, body }. */
  async function handle(request) {
    const id = request.id;
    const method = request.method;
    const params = request.params === undefined ? [] : request.params;
    const t0 = Date.now();
    const done = (status, body, outcome, extra = {}) => {
      log({ kind: 'request', method: printableMethod(method), outcome, ms: Date.now() - t0, ...extra });
      return { status, body };
    };
    if (!FORWARDED_METHODS.includes(method)) {
      say(`${printableMethod(method)}: refused (not on the list)`);
      return done(200, refusal(id, CODES.methodNotFound, `${printableMethod(method)} is not on its list of bundler methods`), 'refused: not on the list');
    }
    const problem = paramsProblem(method, params, o.chainId);
    if (problem !== null) {
      say(`${method}: refused (${problem})`);
      return done(200, refusal(id, CODES.invalidParams, problem), 'refused: parameters');
    }
    const hashParam = method === 'eth_getUserOperationReceipt' || method === 'eth_getUserOperationByHash' ? params[0].toLowerCase() : null;

    // Lookups of an operation this forwarder holds or did not forward are answered here.
    if (hashParam !== null && receiptHeld(hashParam)) {
      const entry = ops.get(hashParam);
      const pending = entry.state === 'held' || entry.state === 'forwarding';
      if (method === 'eth_getUserOperationReceipt') return done(200, { jsonrpc: '2.0', id, result: null }, `answered here: null (${entry.state})`, { hash: hashParam });
      const result = pending ? { userOperation: entry.params[0], entryPoint: entry.params[1], blockNumber: null, blockHash: null, transactionHash: null } : null;
      return done(200, { jsonrpc: '2.0', id, result }, `answered here: ${pending ? 'pending' : 'null'} (${entry.state})`, { hash: hashParam });
    }

    if (method === 'eth_sendUserOperation') {
      const hash = operationHash(params[0], o.chainId);
      if (!o.live && o.hold === null) {
        say(`eth_sendUserOperation ${hash}: refused (not live; nothing was sent)`);
        return done(200, refusal(id, CODES.refused, 'it was started without --live, so no operation is forwarded; nothing was sent'), 'refused: not live', { hash });
      }
      const earlier = ops.get(hash);
      if (earlier !== undefined && ['held', 'forwarding', 'forwarded'].includes(earlier.state)) {
        say(`eth_sendUserOperation ${hash}: refused (already handed in to this forwarder)`);
        return done(200, refusal(id, CODES.refused, 'this operation was already handed in to it; nothing was sent again'), 'refused: repeated', { hash });
      }
      if (earlier !== undefined) {
        // Refused, dropped or not forwarded before: it may be handed in again.
        ops.delete(hash);
        order.splice(order.indexOf(hash), 1);
      }
      if (accepted >= o.maxOps) {
        say(`eth_sendUserOperation ${hash}: refused (the limit of ${o.maxOps} operations for this run is reached; nothing was sent)`);
        return done(200, refusal(id, CODES.refused, `its limit of ${o.maxOps} operations for this run is reached; nothing was sent`), 'refused: operation limit', { hash });
      }
      accepted += 1;
      if (o.hold !== null) {
        const entry = { hash, params, acceptedAt: Date.now(), state: 'held', timer: null };
        ops.set(hash, entry);
        order.push(hash);
        if (o.hold.kind === 'timed') {
          entry.timer = setTimeout(() => {
            const p = forwardHeld(entry, `${o.hold.seconds} s elapsed`);
            inflight.add(p);
            p.finally(() => inflight.delete(p));
          }, o.hold.seconds * 1000);
        }
        say(
          `eth_sendUserOperation ${hash}: HELD (${accepted} of ${o.maxOps}); ${o.hold.kind === 'timed' ? `forwarded in ${o.hold.seconds} s` : 'until released through the control address'}${o.live ? '' : ', and then NOT forwarded (not live)'}`,
        );
        return done(200, { jsonrpc: '2.0', id, result: hash }, 'held', { hash });
      }
      const problem2 = await chainProblem();
      if (problem2 !== null) {
        accepted -= 1;
        say(`eth_sendUserOperation ${hash}: refused before forwarding (${problem2}); nothing was sent`);
        return done(200, refusal(id, CODES.refused, 'the upstream bundler did not confirm this run\'s test network just before forwarding; nothing was sent'), 'refused: chain check', { hash });
      }
      ops.set(hash, { hash, params, acceptedAt: Date.now(), state: 'forwarded', timer: null });
      order.push(hash);
    }

    const a = await ask(method, params);
    const hashExtra = method === 'eth_sendUserOperation' ? { hash: operationHash(params[0], o.chainId) } : hashParam !== null ? { hash: hashParam } : {};
    if (a.kind === 'result') {
      if (method === 'eth_chainId' && (typeof a.result !== 'string' || !QUANTITY.test(a.result) || BigInt(a.result) !== o.chainId)) {
        say('eth_chainId: THE UPSTREAM ANSWERED ANOTHER CHAIN; not passed on');
        return done(200, refusal(id, CODES.refused, "the upstream bundler did not answer this run's chain id"), 'refused: upstream chain changed');
      }
      if (method === 'eth_sendUserOperation') {
        const returned = typeof a.result === 'string' ? a.result.toLowerCase() : null;
        say(`eth_sendUserOperation ${hashExtra.hash}: forwarded (${accepted} of ${o.maxOps}); ${returned === hashExtra.hash ? 'the upstream accepted it' : 'THE UPSTREAM ANSWERED ANOTHER HASH'}`);
      } else {
        say(`${method}: forwarded`);
      }
      return done(200, { jsonrpc: '2.0', id, result: a.result }, 'forwarded', hashExtra);
    }
    if (a.kind === 'error') {
      if (method === 'eth_sendUserOperation') {
        const entry = ops.get(hashExtra.hash);
        if (entry) entry.state = 'refused';
      }
      say(`${method}${hashExtra.hash ? ` ${hashExtra.hash}` : ''}: forwarded; the upstream answered error ${a.code}: ${a.message}`);
      return done(200, errorAnswer(id, a.code, a.message), `forwarded; upstream error ${a.code}`, hashExtra);
    }
    if (a.kind === 'http') {
      say(`${method}: forwarded; the upstream answered HTTP ${a.status}`);
      return done(a.status, { error: `The upstream bundler answered HTTP ${a.status}.` }, `forwarded; upstream HTTP ${a.status}`, hashExtra);
    }
    say(`${method}: no answer passed back (${a.reason})`);
    return done(a.status, { error: `The local bundler forwarder could not pass ${method} on: ${a.reason}.` }, `failed: ${a.reason}`, hashExtra);
  }

  /** Handles one control request (path /<controlToken>/<action>). */
  async function control(action, text) {
    let body = {};
    if (text.trim() !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        return { status: 400, body: { ok: false, reason: 'the body is not JSON' } };
      }
    }
    const hash = body && typeof body.hash === 'string' && HASH.test(body.hash) ? body.hash : undefined;
    if (action === 'status') {
      const held = order.map((h) => ops.get(h)).map((e) => ({ hash: e.hash, state: e.state, seconds: Math.round((Date.now() - e.acceptedAt) / 1000) }));
      return { status: 200, body: { ok: true, live: o.live, hold: o.hold, accepted, maxOps: o.maxOps, answered, operations: held } };
    }
    if (action === 'release' || action === 'drop') {
      const entry = pickHeld(hash);
      if (entry === null) return { status: 200, body: { ok: false, reason: 'no held operation matches' } };
      if (action === 'drop') {
        if (entry.timer) clearTimeout(entry.timer);
        entry.state = 'dropped';
        say(`operation ${entry.hash}: DROPPED through the control address; it is never forwarded`);
        log({ kind: 'release', hash: entry.hash, outcome: 'dropped (never forwarded)', why: 'control' });
        return { status: 200, body: { ok: true, hash: entry.hash, state: entry.state } };
      }
      const p = forwardHeld(entry, 'released through the control address');
      inflight.add(p);
      try {
        await p;
      } finally {
        inflight.delete(p);
      }
      return { status: 200, body: { ok: true, hash: entry.hash, state: entry.state } };
    }
    return { status: 404, body: { ok: false, reason: 'unknown control action' } };
  }

  const appPath = `/${token}`;
  const controlPrefix = `/${controlToken}/`;
  let port = o.port;

  const server = http.createServer((req, res) => {
    serve(req, res).catch((error) => {
      say(`a request ended in an internal error: ${error?.message ?? String(error)}`);
      log({ kind: 'internal-error', outcome: 'answered HTTP 500' });
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'The local bundler forwarder failed on this request.' }));
      }
    });
  });

  async function serve(req, res) {
    const send = (status, body) => {
      const text = redact(JSON.stringify(body));
      let out = text;
      try {
        JSON.parse(text);
      } catch {
        out = JSON.stringify({ error: 'The local bundler forwarder withheld an answer it could not clean.' });
        status = 502;
      }
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(out);
    };
    const target = String(req.url ?? '');
    const isApp = samePath(target, appPath);
    const controlAction =
      !isApp && target.length > controlPrefix.length && samePath(target.slice(0, controlPrefix.length), controlPrefix) ? target.slice(controlPrefix.length) : null;
    if (!isApp && controlAction === null) {
      log({ kind: 'refused', outcome: 'refused before reading: no or wrong token in the path' });
      say('a request REFUSED before it was read: no or wrong token in its path');
      req.resume();
      send(404, { error: 'Not found.' });
      return;
    }
    if (req.method !== 'POST') {
      log({ kind: 'refused', outcome: 'refused before reading: not POST' });
      say('a request REFUSED before it was read: not POST');
      req.resume();
      send(405, { error: 'JSON-RPC over POST only.' });
      return;
    }
    const headers = headerRefusal(req.rawHeaders, port);
    if (headers !== null) {
      log({ kind: 'refused', outcome: `refused before reading: ${headers.reason}` });
      say(`a request REFUSED before it was read: ${headers.reason}`);
      req.resume();
      send(headers.status, { error: `The local bundler forwarder ${headers.reason}.` });
      return;
    }
    const chunks = [];
    let size = 0;
    let over = false;
    const text = await new Promise((resolve) => {
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > REQUEST_MAX_BYTES) over = true;
        if (!over) chunks.push(chunk);
      });
      req.on('end', () => resolve(over ? null : Buffer.concat(chunks).toString('utf8')));
      req.on('error', () => resolve(null));
    });
    if (text === null) {
      log({ kind: 'refused', outcome: `refused: larger than ${REQUEST_MAX_BYTES} bytes` });
      say(`a request REFUSED: larger than ${REQUEST_MAX_BYTES} bytes`);
      send(413, { error: `The local bundler forwarder refused a request larger than ${REQUEST_MAX_BYTES} bytes.` });
      return;
    }
    if (controlAction !== null) {
      const r = await control(controlAction, text);
      log({ kind: 'control', action: PRINTABLE_METHOD.test(controlAction) ? controlAction : '(unprintable)', outcome: r.body.ok ? 'done' : 'not done' });
      send(r.status, r.body);
      return;
    }
    if (stopping) {
      send(503, { error: 'The local bundler forwarder is stopping.' });
      return;
    }
    if (answered >= o.maxRequests) {
      log({ kind: 'refused', outcome: 'refused: request limit' });
      say(`a request REFUSED: the limit of ${o.maxRequests} requests for this run is reached`);
      send(200, refusal(null, CODES.refused, `its limit of ${o.maxRequests} requests for this run is reached`));
      return;
    }
    answered += 1;
    let request;
    try {
      request = JSON.parse(text);
    } catch {
      log({ kind: 'request', method: '(none)', outcome: 'refused: not JSON' });
      send(200, refusal(null, CODES.parse, 'the body is not JSON'));
      return;
    }
    if (Array.isArray(request)) {
      log({ kind: 'request', method: '(batch)', outcome: 'refused: batch' });
      say('a JSON-RPC batch: refused (the app never sends one)');
      send(200, refusal(null, CODES.invalidRequest, 'JSON-RPC batches are not forwarded; send one request per POST'));
      return;
    }
    const idOk = request !== null && typeof request === 'object' && (request.id === undefined || request.id === null || typeof request.id === 'string' || Number.isInteger(request.id));
    if (!idOk || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      log({ kind: 'request', method: '(none)', outcome: 'refused: not a JSON-RPC 2.0 request' });
      send(200, refusal(idOk ? request.id : null, CODES.invalidRequest, 'the body is not one JSON-RPC 2.0 request'));
      return;
    }
    const r = await handle(request);
    send(r.status, r.body);
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, BIND_ADDRESS, () => {
      server.off('error', reject);
      resolve();
    });
  }).catch((error) => {
    fs.closeSync(logFd);
    throw new Error(redact(`it could not listen on ${BIND_ADDRESS}:${o.port} (${error?.code ?? 'error'})`));
  });
  port = server.address().port;
  const boundAddress = server.address().address;

  log({
    kind: 'start',
    chain: o.chainId.toString(),
    live: o.live,
    hold: o.hold === null ? 'none' : o.hold.kind === 'manual' ? 'manual' : `${o.hold.seconds} s`,
    maxOps: o.maxOps,
    maxRequests: o.maxRequests,
    maxMinutes: o.maxMinutes,
    upstreamTimeoutMs: o.upstreamTimeoutMs,
    port,
  });

  let resolveStopped;
  const stopped = new Promise((resolve) => {
    resolveStopped = resolve;
  });
  // runLimitMs is for the offline check only (the command line takes minutes).
  const runLimitMs = Number.isInteger(o.runLimitMs) && o.runLimitMs > 0 ? o.runLimitMs : o.maxMinutes * 60_000;
  const runTimer = setTimeout(() => void stop(`the run reached its time limit (${Math.round(runLimitMs / 1000)} s)`), runLimitMs);

  async function stop(reason) {
    if (stopping) return stopped;
    stopping = true;
    clearTimeout(runTimer);
    for (const entry of ops.values()) if (entry.timer) clearTimeout(entry.timer);
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    await Promise.allSettled([...inflight]);
    const never = order.map((h) => ops.get(h)).filter((e) => e.state === 'held' || e.state === 'dropped' || e.state === 'not-forwarded');
    const summary = {
      reason,
      accepted,
      answered,
      neverForwarded: never.map((e) => ({ hash: e.hash, state: e.state })),
      forwarded: order.map((h) => ops.get(h)).filter((e) => e.state === 'forwarded').map((e) => e.hash),
      refused: order.map((h) => ops.get(h)).filter((e) => e.state === 'refused').map((e) => e.hash),
    };
    for (const e of never) {
      say(`operation ${e.hash}: NEVER FORWARDED (${e.state === 'held' ? 'still held when the run ended' : e.state === 'dropped' ? 'dropped' : 'not live'})`);
    }
    say(`stopped: ${reason}; ${accepted} operation(s) accepted, ${summary.forwarded.length} forwarded, ${never.length} never forwarded, ${summary.refused.length} refused; ${answered} request(s) answered; log: ${logFile}`);
    log({ kind: 'stop', ...summary });
    try {
      fs.closeSync(logFd);
    } catch {
      // Already closed.
    }
    resolveStopped(summary);
    return summary;
  }

  return {
    port,
    address: boundAddress,
    token,
    controlToken,
    chainLabel,
    logFile,
    appUrl: `http://127.0.0.1:${port}/${token}`,
    controlUrl: `http://127.0.0.1:${port}/${controlToken}`,
    stop,
    stopped,
  };
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

async function main() {
  // The address is read once; it is not left in this process's environment.
  const parsed = takeOptions(process.argv.slice(2), process.env);
  if (!parsed.ok) {
    process.stderr.write(`[forwarder] NOT STARTED: ${parsed.reason}.\n`);
    process.exit(2);
  }
  const redact = createRedactor(parsed.options.upstreamUrl);
  const crash = (error) => {
    process.stderr.write(`[forwarder] STOPPED by an internal error: ${redact(error?.message ?? String(error)).slice(0, 300)}\n`);
    process.exit(1);
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  let handle;
  try {
    handle = await startForwarder(parsed.options);
  } catch (error) {
    process.stderr.write(`[forwarder] NOT STARTED: ${redact(error?.message ?? String(error))}.\n`);
    process.exit(1);
  }
  const o = parsed.options;
  const holdText = o.hold === null ? 'none' : o.hold.kind === 'manual' ? 'manual (release or drop through the control address)' : `${o.hold.seconds} s per operation`;
  // These lines are built from this run's own port and tokens only; nothing in them comes from the upstream.
  const lines = [
    `BUNDLER FORWARDER READY (pid ${process.pid}): chain ${o.chainId} (${handle.chainLabel}); ${o.live ? 'LIVE: operations are forwarded' : 'NOT LIVE: no operation is forwarded'}; hold: ${holdText}`,
    `  limits: ${o.maxOps} operations, ${o.maxRequests} requests, ${o.maxMinutes} minutes, ${o.upstreamTimeoutMs} ms per upstream request; log: ${handle.logFile}`,
    '  Bundler URL for the THROWAWAY wallet (Settings, smart-account bundler):',
    `    Android emulator, after \`adb reverse tcp:${handle.port} tcp:${handle.port}\`, and iOS Simulator: ${handle.appUrl}`,
    `    Android emulator without adb reverse: http://10.0.2.2:${handle.port}/${handle.token}`,
    `  Control address (this Mac only; never enter it into a wallet): ${handle.controlUrl}/status | /release | /drop`,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
  const onSignal = (signal) => void handle.stop(`stopped by ${signal}`);
  process.on('SIGINT', () => onSignal('SIGINT'));
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  await handle.stopped;
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
