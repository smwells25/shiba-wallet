// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The runner of slice p32-5c (see README.md in this folder): x402's REFERENCE
// facilitator and resource server, at the pinned commit, take a payment from
// the project's agent Scout, entirely offline, on 127.0.0.1, against the
// stand-in chain, with throwaway keys made during the run.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/prototypes/personal-agent/x402-reference/run.mjs --run-dir <R>
//
// <R> is the run folder of slice p32-5b, outside /Users, in which x402's
// packages were installed and built (.local/p32/x402-ref/REPEAT.md). Nothing is
// installed or downloaded: if a built package is missing the runner stops.
//
// In order, it:
//  1. checks the built packages and the ports, and starts from a clean
//     p32-5c folder inside R (earlier runs' output under R/p32-5c/runs is kept);
//  2. makes the facilitator's key (a new random key, written to a file inside
//     R, mode 0600, deleted at the end) and the regular payer's key (kept in
//     this process only);
//  3. starts the stand-in node (this project's code, not sandboxed) on
//     127.0.0.1;
//  4. writes one sandbox profile per process and proves each with the probe
//     before anything of x402's runs;
//  5. starts the facilitator and then the server, each inside its own
//     profile, waiting for each one's ready line, and records lsof's lines;
//  6. runs Scout as the REGULAR account, then the negative controls; then the
//     SMART account, then its controls; then the fee-cap and the
//     settlement-limit refusals;
//  7. stops everything, shows that nothing is left listening, deletes the
//     key file and searches every output for the keys.
// It exits 0 only when every check held. Each check prints one line, "CHECK
// PASS | ..." or "CHECK FAIL | ...".

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { StandInChain, labelAddress } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { createStandInWallet } from '../../../../demo/agent-purchase/stand-ins/wallet.mjs';
import { STAND_IN_PAYEE } from '../../../../demo/agent-purchase/stand-ins/world.mjs';
import { CATALOGUE, COMPANY, SHOP, TAGLINE } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { createAgentBody } from '../../../../demo/agent-purchase/agent/body.mjs';
import { runAgent } from '../../../../demo/agent-purchase/agent/loop.mjs';
import { createScriptedBrain } from '../../../../demo/agent-purchase/agent/brains/scripted.mjs';
import { readWalletAnswer } from '../../../../demo/agent-purchase/agent/wallet-seam.mjs';
import {
  KERNEL_V3_3,
  X402_SECP256K1_HALF_N,
  decodeX402Header,
  encodeKernelErc1271Signature,
  encodeX402Header,
  evmAccountFromPrivateKey,
  isValidEvmPrivateKey,
  kernelErc1271Digest,
  parseX402PaymentRequired,
  selectX402ExactRequirements,
  toHex,
  typedDataDigest,
  withEthereumV,
  x402TransferAuthorizationTypedData,
} from '../../../../demo/agent-purchase/engine.mjs';
import { createStandInNode } from './stand-in-node.mjs';
// demo:agent-purchase end
// demo:agent-purchase begin
import { sandboxProfile } from './sandbox-profile.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const PORTS = Object.freeze({ server: 4121, facilitator: 4122, node: 4123, unnamed: 4124, unnamedListen: 4125 });
const HOST = '127.0.0.1';
const NETWORK = 'eip155:11155111';
const CHAIN_ID = 11155111n;
const ITEM = CATALOGUE.find((i) => i.id === 'squeaky-bone');
const PRICE = ITEM.price; // 250000 base units, 0.25 stand-in test USDC
const MAX_TIMEOUT_SECONDS = 300;
const FACILITATOR_ETH = 5_000_000_000_000_000n; // 0.005 test ETH, as the mock company's account held
const FEE_CAP_WEI = 250_000_000_000_000n; // 0.00025 test ETH per settlement, worst case
const MAX_SETTLEMENTS = 2; // the two purchases; the limit control is the third
const PAYER_START = 1_000_000n; // 1 stand-in test USDC for each payer
const SECP256K1_N = X402_SECP256K1_HALF_N * 2n + 1n;
const CANARY = path.join(REPO, 'package.json');

// ---------------------------------------------------------------------------
// Arguments, folders, output
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const runDirArg = argv[argv.indexOf('--run-dir') + 1];
if (!argv.includes('--run-dir') || !runDirArg) {
  console.error('usage: node run.mjs --run-dir <the p32-5b run folder, outside /Users>');
  process.exit(2);
}
const R = path.resolve(runDirArg);
if (R === '/Users' || R.startsWith('/Users/')) {
  console.error(`run.mjs: the run folder must lie outside /Users (got ${R}).`);
  process.exit(2);
}
const NODE_DIR = path.dirname(path.dirname(process.execPath));
const W = path.join(R, 'p32-5c');
const PKG = path.join(R, 'src/typescript/packages');

for (const sub of ['app', 'config', 'keys', 'sandbox', 'work']) fs.rmSync(path.join(W, sub), { recursive: true, force: true });
fs.mkdirSync(path.join(W, 'runs'), { recursive: true });
const runNumber = fs.readdirSync(path.join(W, 'runs')).filter((n) => /^\d+$/.test(n)).map(Number).reduce((a, b) => Math.max(a, b), 0) + 1;
const OUT = path.join(W, 'runs', String(runNumber));
fs.mkdirSync(OUT, { recursive: true });
for (const sub of ['app', 'config', 'keys', 'sandbox', 'work']) fs.mkdirSync(path.join(W, sub), { recursive: true });
fs.chmodSync(path.join(W, 'keys'), 0o700);

const runLog = fs.createWriteStream(path.join(OUT, 'run.log'));
function say(line = '') {
  console.log(line);
  runLog.write(`${line}\n`);
}
const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok) });
  say(`CHECK ${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` | ${detail}` : ''}`);
  return Boolean(ok);
}
const show = (value) => JSON.stringify(value, (k, v) => (typeof v === 'bigint' ? v.toString() : v));

// ---------------------------------------------------------------------------
// Keys: made here, never printed
// ---------------------------------------------------------------------------

function newKey() {
  for (;;) {
    const key = new Uint8Array(crypto.randomBytes(32));
    if (isValidEvmPrivateKey(key)) return key;
  }
}
const facilitatorKey = newKey();
const payerKey = newKey();
const otherKey = newKey();
const secretsToScan = [facilitatorKey, payerKey, otherKey].map((k) => toHex(k).slice(2).toLowerCase());
const facilitatorAddress = evmAccountFromPrivateKey(facilitatorKey, 'p32-5c facilitator (made by the run)').address;
const otherAccount = evmAccountFromPrivateKey(otherKey, 'p32-5c another key (made by the run)');
const KEY_FILE = path.join(W, 'keys', 'facilitator.key');

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

const children = [];
// Whatever happens to this process, its sandboxed children do not outlive it.
process.on('exit', () => {
  for (const proc of children) if (!proc.exited) proc.child.kill('SIGKILL');
});

/** Starts a node script inside a profile, with an empty environment and its working folder inside R. */
function sandboxed(name, profile, script, args, { stdin = 'ignore' } = {}) {
  const env = {
    PATH: `${NODE_DIR}/bin:/usr/bin:/bin`,
    HOME: path.join(R, 'home'),
    TMPDIR: `${path.join(R, 'tmp')}/`,
    LANG: 'en_US.UTF-8',
  };
  const child = spawn('/usr/bin/sandbox-exec', ['-f', profile, process.execPath, script, ...args], {
    cwd: path.join(W, 'app'),
    env,
    stdio: [stdin === 'pipe' ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  const log = fs.createWriteStream(path.join(OUT, `${name}.log`));
  const lines = [];
  const waiters = [];
  let exited = null;
  const onLine = (line) => {
    lines.push(line);
    log.write(`${line}\n`);
    for (const w of [...waiters]) {
      if (w.re.test(line)) {
        waiters.splice(waiters.indexOf(w), 1);
        clearTimeout(w.timer);
        w.resolve(line);
      }
    }
  };
  for (const stream of [child.stdout, child.stderr]) {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        onLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    stream.on('end', () => {
      if (buf) onLine(buf);
      buf = '';
    });
  }
  const done = new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      exited = { code, signal };
      for (const w of waiters.splice(0)) {
        clearTimeout(w.timer);
        w.reject(new Error(`${name} exited (code ${code}, signal ${signal}) before printing a line matching ${w.re}`));
      }
      // Let the streams finish before the log is closed.
      setTimeout(() => {
        log.end();
        resolve(exited);
      }, 50);
    });
  });
  const proc = {
    name,
    child,
    lines,
    done,
    get exited() {
      return exited;
    },
    waitFor(re, ms = 60_000) {
      const already = lines.find((l) => re.test(l));
      if (already) return Promise.resolve(already);
      if (exited) return Promise.reject(new Error(`${name} has exited`));
      return new Promise((resolve, reject) => {
        const w = { re, resolve, reject };
        w.timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(new Error(`${name} printed no line matching ${re} within ${ms} ms`));
        }, ms);
        waiters.push(w);
      });
    },
    /** The lines printed since a mark (a number of lines). */
    since(mark) {
      return lines.slice(mark);
    },
  };
  children.push(proc);
  return proc;
}

async function stopChild(proc) {
  if (proc.exited) return proc.exited;
  proc.child.kill('SIGTERM');
  const timer = setTimeout(() => proc.child.kill('SIGKILL'), 10_000);
  const result = await proc.done;
  clearTimeout(timer);
  return result;
}

/** Connects to a port of this Mac from this process; answers what came back, or the error code. */
function connectFromHere(port, ms = 3000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port });
    let text = '';
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ ok: false, code: 'TIMEOUT', text });
    }, ms);
    socket.setEncoding('utf8');
    socket.on('data', (d) => (text += d));
    socket.on('connect', () => {});
    socket.on('end', () => {
      clearTimeout(timer);
      resolve({ ok: true, text: text.trim() });
    });
    socket.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, code: e.code, text });
    });
  });
}

function lsofListening(ports) {
  const r = spawnSync('/usr/sbin/lsof', ['-nP', ...ports.map((p) => `-iTCP:${p}`), '-sTCP:LISTEN'], { encoding: 'utf8' });
  return { status: r.status, lines: (r.stdout || '').split('\n').filter(Boolean) };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

const SHOP_URL = `http://${HOST}:${PORTS.server}`;

function decodeHeader(value, name) {
  if (typeof value !== 'string') return null;
  try {
    return decodeX402Header(value, name);
  } catch {
    return { unreadable: value.slice(0, 40) };
  }
}

async function http(method, urlPath, { headers = {}, json } = {}) {
  const response = await fetch(`${SHOP_URL}${urlPath}`, {
    method,
    headers: { ...headers, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  return {
    status: response.status,
    body,
    paymentRequired: decodeHeader(response.headers.get('payment-required'), 'PAYMENT-REQUIRED'),
    paymentResponse: decodeHeader(response.headers.get('payment-response'), 'PAYMENT-RESPONSE'),
    rawPaymentRequired: response.headers.get('payment-required'),
  };
}

/** A fetch for Scout that records every exchange (method, path, status, the x402 headers decoded). */
function recordingFetch(exchanges) {
  return async (url, init = {}) => {
    const response = await fetch(url, init);
    const copy = response.clone();
    const text = await copy.text();
    const requestHeaders = new Headers(init.headers ?? {});
    exchanges.push({
      method: init.method ?? 'GET',
      path: new URL(url).pathname,
      paymentSignature: requestHeaders.get('payment-signature'),
      status: response.status,
      paymentRequired: decodeHeader(response.headers.get('payment-required'), 'PAYMENT-REQUIRED'),
      paymentResponse: decodeHeader(response.headers.get('payment-response'), 'PAYMENT-RESPONSE'),
      body: text.length > 600 ? `${text.slice(0, 600)}...` : text,
    });
    return response;
  };
}

// ---------------------------------------------------------------------------
// The stand-in world
// ---------------------------------------------------------------------------

const clock = () => Math.floor(Date.now() / 1000);
const chain = new StandInChain({ clock });
const TOKEN = chain.token;
const PAYEE = STAND_IN_PAYEE;
const node = createStandInNode({ chain, ethBalances: { [facilitatorAddress]: FACILITATOR_ETH } });

function snapshot(payer) {
  return {
    payer: chain.balanceOf(payer),
    payee: chain.balanceOf(PAYEE),
    facilitatorEth: node.ethOf(facilitatorAddress),
    transactions: node.transactions.length,
    usedNonces: chain.usedNonces.size,
  };
}
function unchanged(before, after) {
  return before.payer === after.payer && before.payee === after.payee && before.facilitatorEth === after.facilitatorEth && before.transactions === after.transactions && before.usedNonces === after.usedNonces;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

let facilitator = null;
let server = null;
let exitCode = 1;

async function main() {
  say(`== slice p32-5c run ${runNumber}, ${new Date().toISOString()}`);
  say(`run folder R = ${R}; this run's output: ${OUT}`);
  say(`Node ${process.version} from ${NODE_DIR}`);

  // 1. The built packages, the versions, the ports.
  const packages = {
    '@x402/core': path.join(PKG, 'core'),
    '@x402/evm': path.join(PKG, 'mechanisms/evm'),
    '@x402/express': path.join(PKG, 'http/express'),
    '@x402/extensions': path.join(PKG, 'extensions'),
  };
  for (const [name, dir] of Object.entries(packages)) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const built = fs.existsSync(path.join(dir, 'dist'));
    if (!check(`built package ${name} is present`, manifest.name === name && built, `${dir} (version ${manifest.version}; dist ${built ? 'present' : 'MISSING'})`)) {
      throw new Error(`${name} is not built in R; nothing is installed or built by this runner.`);
    }
  }
  const expressDir = fs.realpathSync(path.join(PKG, 'http/express/node_modules/express'));
  const viemDir = fs.realpathSync(path.join(PKG, 'mechanisms/evm/node_modules/viem'));
  const expressVersion = JSON.parse(fs.readFileSync(path.join(expressDir, 'package.json'), 'utf8')).version;
  const viemVersion = JSON.parse(fs.readFileSync(path.join(viemDir, 'package.json'), 'utf8')).version;
  check('express is the version x402 locked (4.22.3)', expressVersion === '4.22.3', expressDir);
  check('viem is the version x402 locked (2.48.11)', viemVersion === '2.48.11', viemDir);
  for (const [name, port] of Object.entries(PORTS)) {
    const r = await connectFromHere(port, 1000);
    if (!check(`port ${port} (${name}) is free before the run`, !r.ok && r.code === 'ECONNREFUSED', r.ok ? 'something answers there' : r.code)) {
      throw new Error(`port ${port} is in use`);
    }
  }

  // 2. The run's folder: this project's wrapper files, links to the built packages, keys, configs.
  const APP = path.join(W, 'app');
  for (const file of ['facilitator.mjs', 'server.mjs', 'facilitator-policy.mjs', 'shop-adapter.mjs', 'probe.mjs']) {
    fs.copyFileSync(path.join(HERE, file), path.join(APP, file));
  }
  fs.mkdirSync(path.join(APP, 'node_modules/@x402'), { recursive: true });
  for (const [name, dir] of Object.entries(packages)) fs.symlinkSync(dir, path.join(APP, 'node_modules', name));
  fs.symlinkSync(expressDir, path.join(APP, 'node_modules/express'));
  fs.symlinkSync(viemDir, path.join(APP, 'node_modules/viem'));
  fs.writeFileSync(KEY_FILE, `${toHex(facilitatorKey)}\n`, { mode: 0o600, flag: 'wx' });
  const keyMode = fs.statSync(KEY_FILE).mode & 0o777;
  check('the facilitator key file is readable by its owner only', keyMode === 0o600, `${KEY_FILE}, mode ${keyMode.toString(8)}`);
  say(`facilitator address (key made by this run, holds 0.005 test ETH on the stand-in node only): ${facilitatorAddress}`);

  const facilitatorConfig = {
    runDir: R,
    keyFile: KEY_FILE,
    nodeUrl: `http://${HOST}:${PORTS.node}`,
    port: PORTS.facilitator,
    token: TOKEN,
    maxFeeWei: FEE_CAP_WEI.toString(),
    maxSettlements: MAX_SETTLEMENTS,
    confirmationTimeoutMs: 20_000,
  };
  const serverConfig = {
    facilitatorUrl: `http://${HOST}:${PORTS.facilitator}`,
    facilitatorTimeoutMs: 30_000,
    network: NETWORK,
    port: PORTS.server,
    item: { id: ITEM.id, name: ITEM.name, description: ITEM.description, price: PRICE.toString() },
    payee: PAYEE,
    token: TOKEN,
    tokenName: chain.domainName,
    tokenVersion: chain.tokenVersion,
    decimals: chain.decimals,
    symbol: 'test USDC (stand-in)',
    company: COMPANY,
    shop: SHOP,
    tagline: TAGLINE,
    maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
  };
  const CONFIG = path.join(W, 'config');
  fs.writeFileSync(path.join(CONFIG, 'facilitator.json'), `${JSON.stringify(facilitatorConfig, null, 2)}\n`);
  fs.writeFileSync(path.join(CONFIG, 'server.json'), `${JSON.stringify(serverConfig, null, 2)}\n`);
  say(`the shop: ${ITEM.name} at ${PRICE} base units (0.25) of the stand-in test USDC ${TOKEN}, payee ${PAYEE}`);

  // 3. The stand-in node.
  const nodeAt = await node.listen(PORTS.node);
  say(`stand-in node listening on ${nodeAt.url} (this project's code, not sandboxed)`);

  // 4. Profiles and the probe.
  const SB = path.join(W, 'sandbox');
  const profiles = {
    facilitator: path.join(SB, 'facilitator.sb'),
    server: path.join(SB, 'server.sb'),
  };
  fs.writeFileSync(profiles.facilitator, sandboxProfile({ runDir: R, nodeDir: NODE_DIR, listenPort: PORTS.facilitator, connectPorts: [PORTS.node], label: 'x402 reference facilitator: accepts on 4122, connects to the stand-in node on 4123 only' }));
  fs.writeFileSync(profiles.server, sandboxProfile({ runDir: R, nodeDir: NODE_DIR, listenPort: PORTS.server, connectPorts: [PORTS.facilitator], label: 'x402 reference resource server: accepts on 4121, connects to the facilitator on 4122 only' }));
  for (const [name, file] of Object.entries(profiles)) {
    const text = fs.readFileSync(file, 'utf8');
    fs.copyFileSync(file, path.join(OUT, `${name}.sb`));
    say(`profile ${name}: sha256 ${crypto.createHash('sha256').update(text).digest('hex')}; network lines: ${text.split('\n').filter((l) => /network/.test(l) && l.startsWith('(')).join(' ')}`);
    check(`profile ${name} names no wildcard port`, !/localhost:\*/.test(text));
  }

  async function probe(name, plan) {
    const planFile = path.join(W, 'work', `probe-${name}.json`);
    fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
    const p = sandboxed(`probe-${name}`, profiles[name], 'probe.mjs', [planFile], { stdin: 'pipe' });
    await p.waitFor(/^PROBE LISTENING /, 30_000);
    const inbound = await connectFromHere(plan.listenPort);
    check(`probe ${name}: a connection from outside to its named port ${plan.listenPort} is accepted`, inbound.ok && /hello from the probe/.test(inbound.text), show(inbound));
    const unnamedIn = await connectFromHere(plan.unnamedListen);
    say(`probe ${name}: a connection from outside to its UNNAMED port 127.0.0.1:${plan.unnamedListen}, where it tried to listen (recorded only): ${show(unnamedIn)}`);
    p.child.stdin.write('done\n');
    p.child.stdin.end();
    const done = await p.waitFor(/^PROBE DONE /, 15_000);
    const exit = await p.done;
    for (const line of p.lines) say(`  [probe-${name}] ${line}`);
    const [passed, total] = done.replace('PROBE DONE ', '').split('/').map(Number);
    check(`probe ${name}: every trial as expected inside the profile`, exit.code === 0 && passed === total, done);
    return { passed, total, unnamedIn };
  }
  const outside = { host: '1.1.1.1', port: 443, why: 'an address outside this Mac' };
  const deniedCommon = [
    { host: HOST, port: 5037, why: 'adb' },
    { host: HOST, port: 8081, why: 'Metro' },
    { host: HOST, port: PORTS.unnamed, why: 'a port this run does not name' },
    outside,
  ];
  const probePlan = (name, listenPort, allowed, deniedOwn) => ({
    label: name,
    runDir: R,
    listenPort,
    unnamedListen: PORTS.unnamedListen,
    allowed,
    denied: [...deniedOwn, ...deniedCommon],
    canary: CANARY,
    homeFolder: os.homedir(),
    outsideWrite: path.join(path.dirname(R), 'p32-5c-probe-outside.txt'),
  });
  await probe('facilitator', probePlan('facilitator', PORTS.facilitator, [{ host: HOST, port: PORTS.node, why: 'the stand-in node' }], [{ host: HOST, port: PORTS.server, why: "the server's port" }]));
  // The server's one allowed peer is the facilitator, which is not started yet: a stand-in listener takes its place.
  const standIn = net.createServer((c) => {
    c.on('error', () => {});
    c.end('stand-in for the facilitator during the probe\n');
  });
  await new Promise((resolve) => standIn.listen(PORTS.facilitator, HOST, resolve));
  await probe('server', probePlan('server', PORTS.server, [{ host: HOST, port: PORTS.facilitator, why: "the facilitator's port" }], [{ host: HOST, port: PORTS.node, why: 'the stand-in node' }]));
  await new Promise((resolve) => standIn.close(resolve));

  // 5. The facilitator, then the server.
  facilitator = sandboxed('facilitator', profiles.facilitator, 'facilitator.mjs', [path.join(CONFIG, 'facilitator.json')]);
  const fReady = await facilitator.waitFor(/^FACILITATOR READY: /);
  say(fReady);
  server = sandboxed('server', profiles.server, 'server.mjs', [path.join(CONFIG, 'server.json')]);
  const sReady = await server.waitFor(/^SERVER READY: /);
  say(sReady);
  const listening = lsofListening([PORTS.server, PORTS.facilitator, PORTS.node]);
  say('lsof -nP -iTCP:4121 -iTCP:4122 -iTCP:4123 -sTCP:LISTEN while the run is up:');
  for (const line of listening.lines) say(`  ${line}`);
  const listenLines = listening.lines.filter((l) => /LISTEN/.test(l));
  check(
    'lsof: the server, the facilitator and the node each listen, on 127.0.0.1 only',
    [PORTS.server, PORTS.facilitator, PORTS.node].every((p) => listenLines.some((l) => l.includes(`127.0.0.1:${p} (LISTEN)`))) && listenLines.every((l) => /127\.0\.0\.1:\d+ \(LISTEN\)/.test(l)),
  );

  // 6. Payments.
  const results = { purchases: {}, controls: [] };

  async function scout(label, wallet) {
    const exchanges = [];
    const fMark = facilitator.lines.length;
    const sMark = server.lines.length;
    const nodeMark = node.requests.length;
    const callMark = node.calls.length;
    const before = snapshot(wallet.account);
    const body = createAgentBody({ shopUrl: SHOP_URL, wallet, fetchImpl: recordingFetch(exchanges), chainId: CHAIN_ID, onEvent: (e) => say(`  [scout] ${e.text}`) });
    const brain = createScriptedBrain({ itemId: ITEM.id, quantity: 1, path: 2 });
    const outcome = await runAgent({
      body,
      brain,
      task: 'Buy one Squeaky Bone, paying by path 2 (x402).',
      onStep: (entry) => say(`  [scout] ${entry.tool}(${show(entry.input)}) -> ${show(entry.outcome).slice(0, 500)}`),
    });
    // The adapter logs a hand-in's end when x402's answer has been sent; wait for that line.
    const handedIn = exchanges.find((x) => x.paymentSignature);
    const handedInOrder = handedIn ? handedIn.path.split('/')[2] : null;
    if (handedIn?.status === 200 || handedIn?.paymentResponse) {
      await server.waitFor(new RegExp(`order ${handedInOrder}: (paid|not paid)`), 10_000).catch((e) => say(`  (no end line from the server: ${e.message})`));
    }
    const after = snapshot(wallet.account);
    // The scripted brain ends with "done" also when Scout stopped; what Scout did is read from its steps.
    const paid = outcome.history.some((e) => e.tool === 'read_receipt' && e.outcome?.ok === true);
    const stoppedAtHandIn = outcome.history.some((e) => e.tool === 'hand_in' && e.outcome?.ok === false);
    say(`  [scout] ${paid ? 'PAID' : stoppedAtHandIn ? 'STOPPED AT hand_in' : 'ENDED'}: ${outcome.message}`);
    for (const x of exchanges) {
      say(`  [http] ${x.method} ${x.path}${x.paymentSignature ? ' with PAYMENT-SIGNATURE' : ''} -> ${x.status}${x.paymentRequired ? `; PAYMENT-REQUIRED ${show(x.paymentRequired)}` : ''}${x.paymentResponse ? `; PAYMENT-RESPONSE ${show(x.paymentResponse)}` : ''}; body ${x.body}`);
    }
    for (const line of facilitator.since(fMark)) say(`  ${line}`);
    for (const line of server.since(sMark)) say(`  ${line}`);
    return { label, outcome, paid, stoppedAtHandIn, exchanges, before, after, facilitatorLines: facilitator.since(fMark), nodeRequests: node.requests.slice(nodeMark), calls: node.calls.slice(callMark) };
  }

  /** The checks of a purchase that x402 settled. */
  function checkPurchase(run, wallet, { form }) {
    const name = run.label;
    check(`${name}: Scout finished the purchase (it read the receipt)`, run.paid, run.outcome.message);
    const handIn = run.exchanges.find((x) => x.paymentSignature);
    const settled = handIn?.paymentResponse;
    check(`${name}: x402's server answered the hand-in 200 with PAYMENT-RESPONSE success`, handIn?.status === 200 && settled?.success === true, show(settled));
    const newTx = node.transactions.slice(run.before.transactions);
    check(`${name}: exactly one transaction was sent`, newTx.length === 1, `${newTx.length}`);
    const tx = newTx[0];
    if (!tx) return null;
    check(`${name}: the transaction is the one x402 reported`, settled?.transaction?.toLowerCase() === tx.hash.toLowerCase(), tx.hash);
    check(`${name}: it was sent from the facilitator's key`, tx.sender.toLowerCase() === facilitatorAddress.toLowerCase(), tx.sender);
    check(`${name}: to the token, through ${form}`, tx.to.toLowerCase() === TOKEN.toLowerCase() && tx.form === form, `${tx.to}, selector ${tx.selector}, ${tx.form}`);
    check(`${name}: it succeeded`, tx.status === '0x1', tx.status);
    const logs = tx.logs;
    const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
    const one = logs.length === 1 && logs[0].topics[0] === transfer && logs[0].address.toLowerCase() === TOKEN.toLowerCase();
    const from = one ? `0x${logs[0].topics[1].slice(26)}` : null;
    const to = one ? `0x${logs[0].topics[2].slice(26)}` : null;
    const value = one ? BigInt(logs[0].data) : null;
    check(
      `${name}: its one token log is Transfer(payer -> payee, 250000)`,
      one && from.toLowerCase() === wallet.account.toLowerCase() && to.toLowerCase() === PAYEE.toLowerCase() && value === PRICE,
      `${logs.length} log(s); ${from} -> ${to}, ${value}`,
    );
    check(
      `${name}: balances moved by exactly 0.25 once`,
      run.before.payer - run.after.payer === PRICE && run.after.payee - run.before.payee === PRICE,
      `payer ${run.before.payer} -> ${run.after.payer}; payee ${run.before.payee} -> ${run.after.payee}`,
    );
    check(`${name}: the facilitator paid the fee in test ETH`, run.before.facilitatorEth - run.after.facilitatorEth === tx.fee, `${tx.fee} wei (gas limit ${tx.gasLimit}, at most ${tx.maxFeePerGas} wei per gas, paid ${tx.effectiveGasPrice})`);
    const verified = run.facilitatorLines.find((l) => l.startsWith('[facilitator] verify:') && l.endsWith(': valid'));
    const settledLine = run.facilitatorLines.find((l) => l.startsWith('[facilitator] settle:') && l.includes(tx.hash));
    check(`${name}: the facilitator printed its verify and settle lines`, Boolean(verified && settledLine), `${verified} || ${settledLine}`);
    const receipt = run.exchanges.find((x) => x.path.endsWith('/receipt'));
    check(`${name}: Scout read the adapter's receipt for that transaction`, receipt?.status === 200 && receipt.body.includes(tx.hash), receipt?.body?.slice(0, 200));
    return { tx, verified, settledLine, settled };
  }

  /** Opens an order directly (no Scout) and answers the order id and x402's requirements. */
  async function openOrder() {
    const answer = await http('POST', '/orders', { json: { item_id: ITEM.id, quantity: 1, path: 2 } });
    if (answer.status !== 402 || !answer.paymentRequired) throw new Error(`the server did not answer 402 with PAYMENT-REQUIRED: ${answer.status} ${show(answer.body)}`);
    const paymentRequired = parseX402PaymentRequired(answer.paymentRequired);
    const req = selectX402ExactRequirements(paymentRequired, CHAIN_ID);
    return { orderId: answer.body.order_id, paymentRequired, req };
  }

  function typedDataJson(req, authorization) {
    const t = x402TransferAuthorizationTypedData(req, authorization);
    return { typed: t, json: JSON.stringify({ types: t.types, primaryType: t.primaryType, domain: { ...t.domain, chainId: Number(CHAIN_ID) }, message: t.message }) };
  }

  async function walletSigns(wallet, req, authorization) {
    const { json } = typedDataJson(req, authorization);
    const answer = readWalletAnswer(await wallet.request({ chainId: NETWORK, method: 'eth_signTypedData_v4', params: [authorization.from, json] }));
    if (!answer.ok) throw new Error(`the stand-in wallet did not sign: ${answer.message}`);
    return answer.result;
  }

  /** A signature by ANOTHER key: 65 bytes for a regular account; a Kernel-shaped one (validator 0x01 + 65 bytes) for a smart account. */
  function otherKeySigns(wallet, req, authorization) {
    const { typed } = typedDataJson(req, authorization);
    const { EIP712Domain: _d, ...types } = typed.types;
    const digest = typedDataDigest(typed.domain, types, typed.primaryType, typed.message);
    if (wallet.kind === 'regular') return toHex(withEthereumV(otherAccount.sign(digest)));
    const kernelDigest = kernelErc1271Digest(digest, { chainId: CHAIN_ID, account: wallet.account });
    return toHex(encodeKernelErc1271Signature(KERNEL_V3_3.ecdsaValidator, withEthereumV(otherAccount.sign(kernelDigest))));
  }

  function highSTwin(signatureHex) {
    const bytes = Buffer.from(signatureHex.slice(2), 'hex');
    if (bytes.length !== 65) throw new Error('the high-s twin is made of a 65-byte signature');
    const s = BigInt(`0x${bytes.subarray(32, 64).toString('hex')}`);
    const twin = Buffer.from(bytes);
    Buffer.from((SECP256K1_N - s).toString(16).padStart(64, '0'), 'hex').copy(twin, 32);
    twin[64] = bytes[64] === 27 ? 28 : 27;
    return `0x${twin.toString('hex')}`;
  }

  /**
   * One negative control: a fresh order, a payment made wrong in one way,
   * handed in directly. It must be refused by x402's own code with `expected`,
   * and nothing may move.
   */
  async function control(account, name, wallet, expected, { authorization: change = (a) => a, sign = null, header = null } = {}) {
    const { orderId, paymentRequired, req } = await openOrder();
    const now = clock();
    const authorization = change({
      from: wallet.account,
      to: req.payTo,
      value: req.amount.toString(),
      validAfter: String(now - 30),
      validBefore: String(now + req.maxTimeoutSeconds),
      nonce: toHex(new Uint8Array(crypto.randomBytes(32))),
    });
    let paymentHeader = header;
    if (!paymentHeader) {
      const signature = sign ? await sign(req, authorization) : await walletSigns(wallet, req, authorization);
      paymentHeader = encodeX402Header({ x402Version: 2, resource: paymentRequired.resource, accepted: req.wire, payload: { signature, authorization } });
    }
    const fMark = facilitator.lines.length;
    const callMark = node.calls.length;
    const before = snapshot(wallet.account);
    const answer = await http('POST', `/orders/${orderId}`, { headers: { 'PAYMENT-SIGNATURE': paymentHeader } });
    const after = snapshot(wallet.account);
    const reason = answer.paymentRequired?.error;
    const fLines = facilitator.since(fMark);
    const refusedBy = fLines.find((l) => l.startsWith('[facilitator] verify:') && l.includes('NOT valid'));
    say(`  [control] ${account}, ${name}: ${orderId} -> HTTP ${answer.status}; PAYMENT-REQUIRED.error ${show(reason)}; body ${show(answer.body)}`);
    for (const l of fLines) say(`    ${l}`);
    const calls = node.calls.slice(callMark).map((c) => `${c.method} ${c.selector} to ${c.to}: ${c.outcome}`);
    for (const c of calls) say(`    [node] ${c}`);
    const ok = check(
      `control ${account} / ${name}: refused by x402 with ${expected}, nothing moved`,
      answer.status === 402 && reason === expected && answer.body?.error === expected && Boolean(refusedBy?.includes(`NOT valid: ${expected}`)) && unchanged(before, after),
      `HTTP ${answer.status}, reason ${reason}, ${unchanged(before, after) ? 'nothing moved' : `MOVED: ${show(before)} -> ${show(after)}`}`,
    );
    results.controls.push({ account, name, expected, status: answer.status, reason, body: answer.body, facilitator: refusedBy ?? null, calls, ok });
    return answer;
  }

  // --- The regular account.
  say('');
  say('== Scout as the REGULAR account (no contract code; a key made by this run)');
  const regularBehaviour = {};
  const regular = createStandInWallet({ chain, kind: 'regular', privateKey: payerKey, balance: PAYER_START, behaviour: regularBehaviour });
  say(`payer ${regular.account} (${regular.description}), ${PAYER_START} base units`);
  const regularRun = await scout('regular account', regular);
  results.purchases.regular = checkPurchase(regularRun, regular, { form: 'transferWithAuthorization (v, r, s)' });
  const isValidSignatureSelector = '0x1626ba7e';
  check(
    'regular account: x402 checked the signature without asking the account (no isValidSignature call; ecrecover in the facilitator)',
    !regularRun.calls.some((c) => c.selector === isValidSignatureSelector),
    regularRun.calls.map((c) => `${c.method} ${c.selector} -> ${c.to}: ${c.outcome}`).join('; '),
  );
  check('regular account: the node rewrote x402\'s (v, r, s) call into the bytes form for the stand-in token', node.rewrites > 0, `${node.rewrites} rewrite(s) so far`);
  const regularHeader = regularRun.exchanges.find((x) => x.paymentSignature)?.paymentSignature;

  say('');
  say('== Negative controls, regular account (each handed in directly with a fresh order)');
  await control('regular', 'amount one unit short', regular, 'invalid_exact_evm_payload_authorization_value_mismatch', { authorization: (a) => ({ ...a, value: (PRICE - 1n).toString() }) });
  await control('regular', 'another payee', regular, 'invalid_exact_evm_payload_recipient_mismatch', { authorization: (a) => ({ ...a, to: labelAddress('another payee (stand-in, p32-5c)') }) });
  await control('regular', 'expired window', regular, 'invalid_exact_evm_payload_authorization_valid_before', {
    authorization: (a) => ({ ...a, validAfter: String(clock() - 600), validBefore: String(clock() - 60) }),
  });
  await control('regular', 'signature by another key', regular, 'invalid_exact_evm_signature', { sign: (req, a) => otherKeySigns(regular, req, a) });
  await control('regular', 'the high-s twin of a good signature', regular, 'invalid_exact_evm_non_canonical_signature', { sign: async (req, a) => highSTwin(await walletSigns(regular, req, a)) });
  await control('regular', "the same authorization twice (Scout's settled PAYMENT-SIGNATURE, to a new order)", regular, 'invalid_exact_evm_nonce_already_used', { header: regularHeader });

  say('');
  say('== What Scout says when x402 refuses (Scout itself, the regular account, its wallet answering with the high-s twin)');
  regularBehaviour.alterSignature = (sig) => Buffer.from(highSTwin(toHex(sig)).slice(2), 'hex');
  const refusedRun = await scout('regular account, high-s twin through Scout', regular);
  delete regularBehaviour.alterSignature;
  const refusedHandIn = refusedRun.exchanges.find((x) => x.paymentSignature);
  check(
    'Scout, high-s twin: x402 refused (402, invalid_exact_evm_non_canonical_signature), nothing moved, and Scout stopped',
    refusedRun.stoppedAtHandIn && !refusedRun.paid && refusedHandIn?.status === 402 && refusedHandIn?.paymentRequired?.error === 'invalid_exact_evm_non_canonical_signature' && unchanged(refusedRun.before, refusedRun.after),
    `Scout's words: "${refusedRun.outcome.message}"`,
  );
  results.scoutRefusal = refusedRun.outcome.message;

  say('');
  say('== Fee cap: the node\'s base fee raised so that the worst case passes the cap (Scout, regular account)');
  node.settings.baseFeePerGas = 1_500_000_000n;
  const feeRun = await scout('regular account, fee above the cap', regular);
  node.settings.baseFeePerGas = 1_000_000_000n;
  const feeLine = feeRun.facilitatorLines.find((l) => l.includes('REFUSED before signing') && l.includes('above the cap'));
  const feeHandIn = feeRun.exchanges.find((x) => x.paymentSignature);
  check(
    'fee cap: the facilitator wrapper refused before signing, x402 reported the settlement failed, nothing moved',
    Boolean(feeLine) && feeRun.stoppedAtHandIn && !feeRun.paid && feeHandIn?.status === 402 && feeHandIn?.paymentResponse?.success === false && unchanged(feeRun.before, feeRun.after),
    `${feeLine} || PAYMENT-RESPONSE ${show(feeHandIn?.paymentResponse)} || Scout: "${feeRun.outcome.message}"`,
  );
  results.feeCap = { line: feeLine, paymentResponse: feeHandIn?.paymentResponse, scout: feeRun.outcome.message };

  // --- The smart account.
  say('');
  say('== Scout as the SMART account (Kernel v3.3 of the public BIP-39 test phrase, deployed on the stand-in chain)');
  const smart = createStandInWallet({ chain, kind: 'smart', balance: PAYER_START });
  say(`payer ${smart.account} (${smart.description}), ${PAYER_START} base units`);
  const smartRun = await scout('smart account', smart);
  results.purchases.smart = checkPurchase(smartRun, smart, { form: 'transferWithAuthorization (bytes signature)' });
  const erc1271 = smartRun.calls.filter((c) => c.selector === isValidSignatureSelector && c.to.toLowerCase() === smart.account.toLowerCase());
  check(
    "smart account: x402 accepted the account's ERC-1271 answer, read by eth_call of isValidSignature(bytes32,bytes) on the account",
    erc1271.length > 0 && erc1271.every((c) => c.outcome.startsWith('0x1626ba7e')),
    erc1271.map((c) => `${c.method} ${c.selector} -> ${c.to}: ${c.outcome}`).join('; '),
  );
  const smartHeader = smartRun.exchanges.find((x) => x.paymentSignature)?.paymentSignature;

  say('');
  say('== Negative controls, smart account');
  await control('smart', 'amount one unit short', smart, 'invalid_exact_evm_payload_authorization_value_mismatch', { authorization: (a) => ({ ...a, value: (PRICE - 1n).toString() }) });
  await control('smart', 'another payee', smart, 'invalid_exact_evm_payload_recipient_mismatch', { authorization: (a) => ({ ...a, to: labelAddress('another payee (stand-in, p32-5c)') }) });
  await control('smart', 'expired window', smart, 'invalid_exact_evm_payload_authorization_valid_before', {
    authorization: (a) => ({ ...a, validAfter: String(clock() - 600), validBefore: String(clock() - 60) }),
  });
  await control('smart', 'signature by another key (Kernel-shaped)', smart, 'invalid_exact_evm_signature', { sign: (req, a) => otherKeySigns(smart, req, a) });
  say('  [control] smart, the high-s twin: not run. x402 refuses a high-s 65-byte signature only from an address without code (verifySignature.ts lines 78-84); for an account with code it asks the account (ERC-1271), so the answer would be the stand-in Kernel model\'s, not x402\'s.');
  await control('smart', "the same authorization twice (Scout's settled PAYMENT-SIGNATURE, to a new order)", smart, 'invalid_exact_evm_nonce_already_used', { header: smartHeader });

  say('');
  say(`== Settlement limit: a third valid payment, after ${MAX_SETTLEMENTS} settlements (Scout, smart account)`);
  const limitRun = await scout('smart account, beyond the settlement limit', smart);
  const limitLine = limitRun.facilitatorLines.find((l) => l.includes('REFUSED before signing') && l.includes('the limit for this run'));
  const limitHandIn = limitRun.exchanges.find((x) => x.paymentSignature);
  check(
    'settlement limit: the facilitator wrapper refused before signing, x402 reported the settlement failed, nothing moved',
    Boolean(limitLine) && limitRun.stoppedAtHandIn && !limitRun.paid && limitHandIn?.status === 402 && limitHandIn?.paymentResponse?.success === false && unchanged(limitRun.before, limitRun.after),
    `${limitLine} || PAYMENT-RESPONSE ${show(limitHandIn?.paymentResponse)} || Scout: "${limitRun.outcome.message}"`,
  );
  results.limit = { line: limitLine, paymentResponse: limitHandIn?.paymentResponse, scout: limitRun.outcome.message };

  // The whole run's movements.
  check('in all: exactly two transactions, both from the facilitator', node.transactions.length === 2 && node.transactions.every((t) => t.sender.toLowerCase() === facilitatorAddress.toLowerCase()), `${node.transactions.length}`);
  check('in all: the payee holds exactly 0.50 (two purchases)', chain.balanceOf(PAYEE) === 2n * PRICE, `${chain.balanceOf(PAYEE)}`);

  // The methods x402 asked the node.
  say('');
  say('== JSON-RPC methods the facilitator sent to the stand-in node (method: times)');
  for (const [method, count] of node.methodCounts()) say(`  ${method}: ${count}`);
  check('the node was asked no method it does not answer', node.unanswered.length === 0, node.unanswered.join(', ') || 'none');
  const bySelector = new Map();
  for (const c of node.calls) bySelector.set(`${c.method} ${c.selector}`, (bySelector.get(`${c.method} ${c.selector}`) ?? 0) + 1);
  say(`  eth_call / eth_estimateGas by selector: ${[...bySelector.entries()].map(([k, v]) => `${k} x${v}`).join('; ')}`);
  check('no Multicall3 call was made (the stand-in does not implement it)', !node.calls.some((c) => c.to?.toLowerCase() === '0xca11bde05977b3631167028862be2a173976ca11'));
  fs.writeFileSync(path.join(OUT, 'node-requests.json'), `${show({ methodCounts: node.methodCounts(), calls: node.calls, transactions: node.transactions.map(({ raw: _r, tx: _t, ...t }) => t) })}\n`);
  fs.writeFileSync(path.join(OUT, 'results.json'), `${show(results)}\n`);
}

async function finish() {
  say('');
  say('== Stopping');
  for (const proc of [server, facilitator].filter(Boolean)) {
    const r = await stopChild(proc);
    say(`${proc.name} stopped: ${show(r)}; its last line: ${proc.lines[proc.lines.length - 1] ?? ''}`);
  }
  for (const proc of children) if (!proc.exited) await stopChild(proc);
  await node.close();
  const after = lsofListening(Object.values(PORTS));
  say(`lsof -nP ${Object.values(PORTS).map((p) => `-iTCP:${p}`).join(' ')} -sTCP:LISTEN after the stop: exit ${after.status}, ${after.lines.length} line(s)`);
  for (const line of after.lines) say(`  ${line}`);
  check('after the stop nothing listens on the ports of this run', after.lines.length === 0);
  fs.rmSync(KEY_FILE, { force: true });
  check('the facilitator key file was deleted', !fs.existsSync(KEY_FILE));
  // Every output of this run, searched for the three keys (hex without 0x, any case).
  await new Promise((resolve) => setTimeout(resolve, 100));
  const files = fs.readdirSync(OUT).map((f) => path.join(OUT, f));
  const found = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').toLowerCase();
    for (const secret of secretsToScan) if (text.includes(secret)) found.push(path.basename(file));
  }
  check(`no key appears in any output of this run (${files.length} files searched)`, found.length === 0, found.join(', ') || 'none');
  const failed = checks.filter((c) => !c.ok);
  say('');
  say(failed.length === 0 ? `RESULT: all ${checks.length} checks held` : `RESULT: ${failed.length} of ${checks.length} checks FAILED: ${failed.map((c) => c.name).join('; ')}`);
  exitCode = failed.length === 0 && checks.length > 0 ? 0 : 1;
}

try {
  await main();
} catch (error) {
  check('the run completed', false, error?.stack ?? String(error));
} finally {
  try {
    await finish();
  } catch (error) {
    say(`stopping failed: ${error?.stack ?? error}`);
    exitCode = 1;
  }
  fs.rmSync(KEY_FILE, { force: true });
  await new Promise((resolve) => runLog.end(resolve));
  process.exit(exitCode);
}
// demo:agent-purchase end
