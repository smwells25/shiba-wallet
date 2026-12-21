// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The OFFLINE runner of slices p32-5c and p32-5d (see README.md in this
// folder): x402's REFERENCE facilitator and resource server, at the pinned
// commit, take payments from the project's agent Scout, entirely offline, on
// 127.0.0.1, against the stand-in chain, with throwaway keys made during the
// run. Since slice p32-5d the facilitator holds no key: it reads the node
// through this project's forwarder and has this project's settlement signer
// send each settlement.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/prototypes/personal-agent/x402-reference/run.mjs --run-dir <R>
//
// <R> is the run folder of slice p32-5b, outside /Users, in which x402's
// packages were installed and built (.local/p32/x402-ref/REPEAT.md). Nothing is
// installed or downloaded: if a built package is missing the runner stops.
//
// In order, it:
//  1. checks the built packages, starts from a clean R/p32-5d folder (earlier
//     runs' output under R/p32-5d/runs is kept), makes the company's key and
//     the payers' keys (new random keys; the company's is written to a file in
//     R/p32-5d/secrets, mode 0600 in a folder of mode 0700, which every
//     sandbox profile denies), writes the node-address file there too, and
//     starts the stand-in node on 127.0.0.1:4123;
//  2. the signer's start-up controls: a node of another chain (the key file
//     is not read, and the real mode's run does not start), a key file that is
//     a link, one others may read, and one holding another account's key;
//  3. part A, the p32-5c flows through the new chain of processes: Scout as
//     the regular account, x402's six refusals (each also as Scout states
//     it), Scout refused for a high-s signature, the fee cap, Scout as the
//     smart account, x402's refusals for it, the settlement limit; then a
//     process inside the facilitator's sandbox, standing in for a compromised
//     facilitator, asks the signer and the forwarder for what they must refuse,
//     sends what a web browser would (a foreign Host header, an Origin
//     header), a method name and a path chosen to write into the logs, and
//     prints forged "[signer] SENT" lines;
//  4. part C, a lost answer to the broadcast: the signer's outcome is unknown,
//     x402 finds the transaction, and the signer then signs nothing more;
//  5. part B, the real mode's own code (real-run.mjs, runRealMode) with the
//     stand-in WalletConnect client and wallet: the regular account, then the
//     smart account;
//  6. part D, the real mode again, with the node hiding receipts until x402
//     has answered "settlement_pending": the run's bounded wait finds the
//     transaction;
//  7. part E, the real mode again: after x402 reported the order paid, the
//     node shows its receipt with the Transfer paying another payee, and the
//     run's own reading must say so and end the run with exit code 1;
//  8. stops everything, shows that nothing is left listening, deletes the
//     secrets folder and searches every output for the keys and for a
//     WalletConnect pairing link.
// It exits 0 only when every check held. Each check prints one line, "CHECK
// PASS | ..." or "CHECK FAIL | ...".

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StandInChain, labelAddress } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { createStandInWallet } from '../../../../demo/agent-purchase/stand-ins/wallet.mjs';
import { createStandInWalletConnectClient } from '../../../../demo/agent-purchase/stand-ins/walletconnect-client.mjs';
import { STAND_IN_PAYEE } from '../../../../demo/agent-purchase/stand-ins/world.mjs';
import { CATALOGUE, COMPANY, SHOP, TAGLINE } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { createAgentBody, handInRefusalReason } from '../../../../demo/agent-purchase/agent/body.mjs';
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
import { HOST, PORTS, checkBuiltPackages, connectFromHere, createKit, lsofListening, prepareApp, startChain, stopChain } from './processes.mjs';
import { checkRealOptions } from './real-options.mjs';
import { PAIRING_NOT_KEPT, pairingDisplay, runRealMode, transactionsSentBySigner } from './real-run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const NETWORK = 'eip155:11155111';
const CHAIN_ID = 11155111n;
const ITEM = CATALOGUE.find((i) => i.id === 'squeaky-bone');
const PRICE = ITEM.price; // 250000 base units, 0.25 stand-in test USDC
const MAX_TIMEOUT_SECONDS = 300;
const COMPANY_ETH = 5_000_000_000_000_000n; // 0.005 test ETH, as the mock company's account held
const FEE_CAP = '0.00025'; // test ETH per settlement, worst case
const PAYER_START = 1_000_000n; // 1 stand-in test USDC for each payer
const SECP256K1_N = X402_SECP256K1_HALF_N * 2n + 1n;
const CANARY = path.join(REPO, 'package.json');
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const OFFLINE_TIMEOUTS = Object.freeze({ confirmationTimeoutMs: 6000, signerTimeoutMs: 30_000, facilitatorTimeoutMs: 60_000 });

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
const W = path.join(R, 'p32-5d');
for (const sub of ['app', 'config', 'sandbox', 'work', 'secrets']) fs.rmSync(path.join(W, sub), { recursive: true, force: true });
fs.mkdirSync(path.join(W, 'runs'), { recursive: true });
const runNumber = fs.readdirSync(path.join(W, 'runs')).filter((n) => /^\d+$/.test(n)).map(Number).reduce((a, b) => Math.max(a, b), 0) + 1;
const OUT = path.join(W, 'runs', String(runNumber));
fs.mkdirSync(OUT, { recursive: true });
for (const sub of ['config', 'sandbox', 'work']) fs.mkdirSync(path.join(W, sub), { recursive: true });
const SECRETS = path.join(W, 'secrets');
fs.mkdirSync(SECRETS, { mode: 0o700 });
fs.chmodSync(SECRETS, 0o700);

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
const companyKey = newKey();
const payerKeys = { A: newKey(), C: newKey(), B: newKey(), D: newKey(), E: newKey() };
const otherKey = newKey();
const strangerKey = newKey();
const secretsToScan = [companyKey, otherKey, strangerKey, ...Object.values(payerKeys)].map((k) => toHex(k).slice(2).toLowerCase());
const companyAddress = evmAccountFromPrivateKey(companyKey, 'p32-5d company (made by the run)').address;
const otherAccount = evmAccountFromPrivateKey(otherKey, 'p32-5d another key (made by the run)');
const KEY_FILE = path.join(SECRETS, 'company.key');
const NODE_URL_FILE = path.join(SECRETS, 'node-url.txt');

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
  const rawHeaders = {};
  for (const name of ['payment-required', 'payment-response']) if (response.headers.get(name) !== null) rawHeaders[name] = response.headers.get(name);
  return {
    status: response.status,
    body,
    headers: rawHeaders,
    paymentRequired: decodeHeader(response.headers.get('payment-required'), 'PAYMENT-REQUIRED'),
    paymentResponse: decodeHeader(response.headers.get('payment-response'), 'PAYMENT-RESPONSE'),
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
const node = createStandInNode({ chain, ethBalances: { [companyAddress]: COMPANY_ETH } });
const kit = createKit({ runDir: R, W, OUT, nodeDir: NODE_DIR });

function snapshot(payer) {
  return {
    payer: payer ? chain.balanceOf(payer) : null,
    payee: chain.balanceOf(PAYEE),
    companyEth: node.ethOf(companyAddress),
    transactions: node.transactions.length,
    usedNonces: chain.usedNonces.size,
  };
}
function unchanged(before, after) {
  return before.payer === after.payer && before.payee === after.payee && before.companyEth === after.companyEth && before.transactions === after.transactions && before.usedNonces === after.usedNonces;
}

const PROBE = { canary: CANARY, homeFolder: os.homedir(), outsideWrite: path.join(path.dirname(R), 'p32-5d-probe-outside.txt') };
const STAND_IN_SERVER = {
  item: { id: ITEM.id, name: ITEM.name, description: ITEM.description, price: PRICE.toString() },
  tokenName: chain.domainName,
  tokenVersion: chain.tokenVersion,
  decimals: chain.decimals,
  symbol: 'test USDC (stand-in)',
  company: COMPANY,
  shop: SHOP,
  tagline: TAGLINE,
  maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
};
const chainOptions = (label, extra = {}) => ({
  here: HERE,
  runDir: R,
  W,
  OUT,
  nodeDir: NODE_DIR,
  say,
  check,
  label,
  nodeUrlFile: NODE_URL_FILE,
  keyFile: KEY_FILE,
  companyAddress,
  token: TOKEN,
  payee: PAYEE,
  amount: PRICE.toString(),
  feeCap: FEE_CAP,
  maxSettlements: '2',
  ...OFFLINE_TIMEOUTS,
  server: STAND_IN_SERVER,
  probe: PROBE,
  ...extra,
});

/** The forwarder's per-request lines, counted by method and outcome. */
function forwarderCounts(proc, mark = 0) {
  const counts = new Map();
  for (const line of proc.since(mark)) {
    const m = /^\[forwarder\] (\S+): (passed on|REFUSED)/.exec(line);
    if (m) counts.set(`${m[1]} ${m[2]}`, (counts.get(`${m[1]} ${m[2]}`) ?? 0) + 1);
  }
  return counts;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

let exitCode = 1;
let current = null; // the chain that is up, if any
const results = { purchases: {}, controls: [], scoutReasons: [], signerControls: [], forwarderControls: [], startControls: [] };
/** Every pairing link the stand-in WalletConnect client gave the real mode's run (never written to a file; see finish). */
const pairingLinksShown = [];

async function main() {
  say(`== slice p32-5d offline run ${runNumber}, ${new Date().toISOString()}`);
  say(`run folder R = ${R}; this run's output: ${OUT}`);
  say(`Node ${process.version} from ${NODE_DIR}`);

  // 1. The built packages, the secrets folder, the stand-in node.
  const built = checkBuiltPackages(R);
  for (const line of built.lines) say(line);
  if (!check("x402's four packages are built in R, with the express and viem x402 locked", built.ok, built.reason ?? '')) throw new Error(built.reason);
  prepareApp({ here: HERE, W, runDir: R, built });
  for (const port of [PORTS.node, PORTS.unnamed, PORTS.unnamedListen]) {
    const r = await connectFromHere(port, 1000);
    if (!check(`port ${port} is free before the run`, !r.ok && r.code === 'ECONNREFUSED', r.ok ? 'something answers there' : r.code)) throw new Error(`port ${port} is in use`);
  }
  fs.writeFileSync(KEY_FILE, `${toHex(companyKey)}\n`, { mode: 0o600, flag: 'wx' });
  fs.writeFileSync(NODE_URL_FILE, `http://${HOST}:${PORTS.node}\n`, { mode: 0o600, flag: 'wx' });
  const modes = [SECRETS, KEY_FILE, NODE_URL_FILE].map((p) => (fs.statSync(p).mode & 0o777).toString(8));
  check('the secrets folder is 0700 and the key file and the node-address file are 0600', modes.join() === '700,600,600', `${SECRETS} ${modes.join(', ')}`);
  say(`company account (key made by this run, holds 0.005 test ETH on the stand-in node only): ${companyAddress}`);
  const nodeAt = await node.listen(PORTS.node);
  say(`stand-in node listening on ${nodeAt.url} (this project's code, not sandboxed)`);
  say(`the shop: ${ITEM.name} at ${PRICE} base units (0.25) of the stand-in test USDC ${TOKEN}, payee ${PAYEE}`);

  // 2. The signer's start-up controls.
  say('');
  say("== The signer's start-up controls (each starts the signer alone; it must not start, and nothing may move)");
  async function signerAlone(name, keyFile, expected, { address = companyAddress } = {}) {
    const before = snapshot(null);
    const p = kit.ours(`start-control-${name.replace(/[^a-z0-9]+/gi, '-')}`, path.join(HERE, 'signer.mjs'), [
      '--port', PORTS.signer, '--node-url-file', NODE_URL_FILE, '--key-file', keyFile, '--company-address', address,
      '--token', TOKEN, '--payee', PAYEE, '--amount', PRICE.toString(), '--fee-cap', FEE_CAP, '--max-settlements', '2',
    ]);
    const exit = await p.done;
    const line = p.lines.find((l) => /NOT STARTED/.test(l)) ?? p.lines.join(' | ');
    const listening = lsofListening([PORTS.signer]).lines.length;
    say(`  [start control] ${name}: exit ${show(exit)}; ${line}`);
    const ok = check(`signer start-up control / ${name}: it did not start, with the expected sentence, nothing listens and nothing moved`, exit.code === 1 && expected.test(line) && listening === 0 && unchanged(before, snapshot(null)), line);
    results.startControls.push({ name, line, ok });
    return line;
  }
  node.settings.chainIdOverride = '0x1';
  const missingKey = path.join(SECRETS, 'no-such.key');
  const wrongChainLine = await signerAlone('the node reports another chain id (and the key file named does not exist)', missingKey, /serves the chain "0x1", not Ethereum Sepolia \(0xaa36a7\)\. The key file was not read\./);
  check('  ...and the refusal is about the chain, not the missing key file (so the key file was not opened)', !/no file/.test(wrongChainLine));
  // The real mode's own run does not start either.
  const realWrong = checkRealOptions({ runDir: R, nodeUrlFile: NODE_URL_FILE, companyKeyFile: KEY_FILE, companyAddress, token: TOKEN, payee: PAYEE, feeCap: FEE_CAP, maxSettlements: '2', payer: 'regular', account: null, wcProjectId: 'app', dryRun: false });
  const wrongRun = await runRealMode({ real: realWrong.real, print: (l) => say(`  ${l}`), W, OUT, label: 'wrong-chain ', createClient: async () => { throw new Error('not reached'); }, showPairingLink: async () => {}, extra: { timeouts: OFFLINE_TIMEOUTS, probe: PROBE } });
  check(
    "the real mode's run does not start for a node of another chain: no process started, nothing listens",
    wrongRun.exitCode === 2 && /serves the chain "0x1"/.test(wrongRun.notStarted ?? '') && !wrongRun.chain && lsofListening([PORTS.server, PORTS.facilitator, PORTS.forwarder, PORTS.signer]).lines.length === 0,
    wrongRun.notStarted,
  );
  node.settings.chainIdOverride = null;
  const linkFile = path.join(SECRETS, 'link.key');
  fs.symlinkSync(KEY_FILE, linkFile);
  await signerAlone('the key file is a link', linkFile, /is a symbolic link/);
  const openFile = path.join(SECRETS, 'open.key');
  fs.copyFileSync(KEY_FILE, openFile);
  fs.chmodSync(openFile, 0o644);
  await signerAlone('the key file may be read by others (mode 644)', openFile, /can be read or changed by other users of this Mac \(its permissions are 644\)/);
  const otherFile = path.join(SECRETS, 'other.key');
  fs.writeFileSync(otherFile, `${toHex(strangerKey)}\n`, { mode: 0o600, flag: 'wx' });
  await signerAlone('the key file holds the key of another account than --company-address', otherFile, /belongs to 0x[0-9a-fA-F]{40}, not to .* named with --company-address/);
  for (const f of [linkFile, openFile, otherFile]) fs.rmSync(f, { force: true });

  // 3. Part A.
  say('');
  say('== Part A: the chain of processes (forwarder, signer, probes, x402 facilitator and server), then the p32-5c flows');
  current = await startChain(kit, chainOptions('A '));
  if (!check('part A: the chain started', current.ok, current.ok ? '' : `${current.stage}: ${current.reason}`)) throw new Error('part A did not start');
  const A = current;

  async function scout(label, wallet, { chainUp = A } = {}) {
    const exchanges = [];
    const fMark = chainUp.facilitator.lines.length;
    const sMark = chainUp.server.lines.length;
    const gMark = chainUp.signer.lines.length;
    const callMark = node.calls.length;
    const before = snapshot(wallet.account);
    const body = createAgentBody({ shopUrl: SHOP_URL, wallet, fetchImpl: recordingFetch(exchanges), chainId: CHAIN_ID, onEvent: (e) => say(`  [scout] ${e.text}`) });
    const brain = createScriptedBrain({ itemId: ITEM.id, quantity: 1, path: 2 });
    const outcome = await runAgent({
      body,
      brain,
      task: 'Buy one Squeaky Bone, paying by path 2 (x402).',
      onStep: (entry) => say(`  [scout] ${entry.tool}(${show(entry.input)}) -> ${show(entry.outcome).slice(0, 700)}`),
    });
    const handedIn = exchanges.find((x) => x.paymentSignature);
    const handedInOrder = handedIn ? handedIn.path.split('/')[2] : null;
    if (handedIn?.status === 200 || handedIn?.paymentResponse) {
      await chainUp.server.waitFor(new RegExp(`order ${handedInOrder}: (paid|not paid|still settling)`), 10_000).catch((e) => say(`  (no end line from the server: ${e.message})`));
    }
    const after = snapshot(wallet.account);
    const paid = outcome.history.some((e) => e.tool === 'read_receipt' && e.outcome?.ok === true);
    const handInStep = outcome.history.find((e) => e.tool === 'hand_in');
    const stoppedAtHandIn = handInStep?.outcome?.ok === false;
    say(`  [scout] ${paid ? 'PAID' : stoppedAtHandIn ? 'STOPPED AT hand_in' : 'ENDED'}: ${outcome.message}`);
    for (const x of exchanges) {
      say(`  [http] ${x.method} ${x.path}${x.paymentSignature ? ' with PAYMENT-SIGNATURE' : ''} -> ${x.status}${x.paymentRequired ? `; PAYMENT-REQUIRED ${show(x.paymentRequired)}` : ''}${x.paymentResponse ? `; PAYMENT-RESPONSE ${show(x.paymentResponse)}` : ''}; body ${x.body}`);
    }
    for (const line of chainUp.facilitator.since(fMark)) say(`  ${line}`);
    for (const line of chainUp.signer.since(gMark)) say(`  ${line}`);
    for (const line of chainUp.server.since(sMark)) say(`  ${line}`);
    return {
      label,
      outcome,
      paid,
      stoppedAtHandIn,
      handInRefusal: stoppedAtHandIn ? handInStep.outcome.refusal : null,
      exchanges,
      before,
      after,
      facilitatorLines: chainUp.facilitator.since(fMark),
      facilitatorTexts: chainUp.facilitator.textsSince(fMark),
      signerLines: chainUp.signer.since(gMark),
      calls: node.calls.slice(callMark),
    };
  }

  /** The checks of a purchase that x402 settled through the signer. */
  function checkPurchase(run, wallet, { fromForm }) {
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
    check(`${name}: it was sent from the company's key, held by the signer`, tx.sender.toLowerCase() === companyAddress.toLowerCase(), tx.sender);
    check(`${name}: to the token, in the bytes form (the signer's one form)`, tx.to.toLowerCase() === TOKEN.toLowerCase() && tx.form === 'transferWithAuthorization (bytes signature)', `${tx.to}, selector ${tx.selector}, ${tx.form}`);
    check(`${name}: x402 handed the signer the ${fromForm} form`, run.signerLines.some((l) => l.includes(`transferWithAuthorization in the ${fromForm} form from x402`)), run.signerLines.find((l) => l.includes('form from x402')) ?? 'no line');
    check(`${name}: it succeeded`, tx.status === '0x1', tx.status);
    const logs = tx.logs;
    const one = logs.length === 1 && logs[0].topics[0] === TRANSFER_TOPIC && logs[0].address.toLowerCase() === TOKEN.toLowerCase();
    const from = one ? `0x${logs[0].topics[1].slice(26)}` : null;
    const to = one ? `0x${logs[0].topics[2].slice(26)}` : null;
    const value = one ? BigInt(logs[0].data) : null;
    check(`${name}: its one token log is Transfer(payer -> payee, 250000)`, one && from.toLowerCase() === wallet.account.toLowerCase() && to.toLowerCase() === PAYEE.toLowerCase() && value === PRICE, `${logs.length} log(s); ${from} -> ${to}, ${value}`);
    check(`${name}: balances moved by exactly 0.25 once`, run.before.payer - run.after.payer === PRICE && run.after.payee - run.before.payee === PRICE, `payer ${run.before.payer} -> ${run.after.payer}; payee ${run.before.payee} -> ${run.after.payee}`);
    check(`${name}: the company paid the fee in test ETH`, run.before.companyEth - run.after.companyEth === tx.fee, `${tx.fee} wei (gas limit ${tx.gasLimit}, at most ${tx.maxFeePerGas} wei per gas, paid ${tx.effectiveGasPrice})`);
    const verified = run.facilitatorTexts.find((l) => l.startsWith('[facilitator] verify:') && l.endsWith(': valid'));
    const settledLine = run.facilitatorTexts.find((l) => l.startsWith('[facilitator] settle:') && l.includes(tx.hash));
    check(`${name}: the facilitator printed its verify and settle lines`, Boolean(verified && settledLine), `${verified} || ${settledLine}`);
    const receipt = run.exchanges.find((x) => x.path.endsWith('/receipt'));
    check(`${name}: Scout read the adapter's receipt for that transaction`, receipt?.status === 200 && receipt.body.includes(tx.hash), receipt?.body?.slice(0, 200));
    return { tx: { hash: tx.hash, form: tx.form, sender: tx.sender, gasLimit: tx.gasLimit, maxFeePerGas: tx.maxFeePerGas }, verified, settledLine, settled };
  }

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
  function freshAuthorization(wallet, req) {
    const now = clock();
    return { from: wallet.account, to: req.payTo, value: req.amount.toString(), validAfter: String(now - 30), validBefore: String(now + req.maxTimeoutSeconds), nonce: toHex(new Uint8Array(crypto.randomBytes(32))) };
  }

  /** One of x402's refusals: a fresh order, a payment made wrong in one way, handed in directly; also as Scout states it. */
  async function control(account, name, wallet, expected, { authorization: change = (a) => a, sign = null, header = null } = {}) {
    const { orderId, paymentRequired, req } = await openOrder();
    const authorization = change(freshAuthorization(wallet, req));
    let paymentHeader = header;
    if (!paymentHeader) {
      const signature = sign ? await sign(req, authorization) : await walletSigns(wallet, req, authorization);
      paymentHeader = encodeX402Header({ x402Version: 2, resource: paymentRequired.resource, accepted: req.wire, payload: { signature, authorization } });
    }
    const fMark = A.facilitator.lines.length;
    const gMark = A.signer.lines.length;
    const before = snapshot(wallet.account);
    const answer = await http('POST', `/orders/${orderId}`, { headers: { 'PAYMENT-SIGNATURE': paymentHeader } });
    const after = snapshot(wallet.account);
    const reason = answer.paymentRequired?.error;
    const refusedBy = A.facilitator.textsSince(fMark).find((l) => l.startsWith('[facilitator] verify:') && l.includes('NOT valid'));
    const scoutSays = `The shop refused: ${handInRefusalReason(answer)}`;
    say(`  [control] ${account}, ${name}: ${orderId} -> HTTP ${answer.status}; PAYMENT-REQUIRED.error ${show(reason)}; body ${show(answer.body)}`);
    say(`    Scout would say (its own handInRefusalReason on this answer): ${scoutSays}`);
    for (const l of A.facilitator.since(fMark)) say(`    ${l}`);
    const ok = check(
      `control ${account} / ${name}: refused by x402 with ${expected}, Scout states x402's reason, the signer was not asked, nothing moved`,
      answer.status === 402 &&
        reason === expected &&
        answer.body?.error === expected &&
        Boolean(refusedBy?.includes(`NOT valid: ${expected}`)) &&
        scoutSays.includes(`PAYMENT-REQUIRED "error" "${expected}"`) &&
        A.signer.since(gMark).length === 0 &&
        unchanged(before, after),
      `HTTP ${answer.status}, reason ${reason}, ${unchanged(before, after) ? 'nothing moved' : `MOVED: ${show(before)} -> ${show(after)}`}`,
    );
    results.controls.push({ account, name, expected, status: answer.status, reason, scoutSays, ok });
  }

  // --- The regular account.
  say('');
  say('== A: Scout as the REGULAR account (no contract code; a key made by this run)');
  const regularBehaviour = {};
  const regular = createStandInWallet({ chain, kind: 'regular', privateKey: payerKeys.A, balance: PAYER_START, behaviour: regularBehaviour });
  say(`payer ${regular.account} (${regular.description}), ${PAYER_START} base units`);
  const regularRun = await scout('A regular account', regular);
  results.purchases.regular = checkPurchase(regularRun, regular, { fromForm: '(v, r, s)' });
  check(
    'A regular account: x402 checked the signature without asking the account (no isValidSignature call)',
    !regularRun.calls.some((c) => c.selector === '0x1626ba7e'),
    regularRun.calls.map((c) => `${c.method} ${c.selector} -> ${c.to}: ${c.outcome}`).join('; '),
  );
  check("A regular account: x402's own simulation used the (v, r, s) form (the stand-in node rewrote it)", node.rewrites > 0, `${node.rewrites} rewrite(s) so far`);
  const regularHeader = regularRun.exchanges.find((x) => x.paymentSignature)?.paymentSignature;

  say('');
  say("== A: x402's refusals, regular account (each handed in directly with a fresh order)");
  await control('regular', 'amount one unit short', regular, 'invalid_exact_evm_payload_authorization_value_mismatch', { authorization: (a) => ({ ...a, value: (PRICE - 1n).toString() }) });
  await control('regular', 'another payee', regular, 'invalid_exact_evm_payload_recipient_mismatch', { authorization: (a) => ({ ...a, to: labelAddress('another payee (stand-in, p32-5c)') }) });
  await control('regular', 'expired window', regular, 'invalid_exact_evm_payload_authorization_valid_before', { authorization: (a) => ({ ...a, validAfter: String(clock() - 600), validBefore: String(clock() - 60) }) });
  await control('regular', 'signature by another key', regular, 'invalid_exact_evm_signature', { sign: (req, a) => otherKeySigns(regular, req, a) });
  await control('regular', 'the high-s twin of a good signature', regular, 'invalid_exact_evm_non_canonical_signature', { sign: async (req, a) => highSTwin(await walletSigns(regular, req, a)) });
  await control('regular', "the same authorization twice (Scout's settled PAYMENT-SIGNATURE, to a new order)", regular, 'invalid_exact_evm_nonce_already_used', { header: regularHeader });

  say('');
  say('== A: what Scout says when x402 refuses (Scout itself, the regular account, its wallet answering with the high-s twin)');
  regularBehaviour.alterSignature = (sig) => Buffer.from(highSTwin(toHex(sig)).slice(2), 'hex');
  const refusedRun = await scout('A regular account, high-s twin through Scout', regular);
  delete regularBehaviour.alterSignature;
  const refusedHandIn = refusedRun.exchanges.find((x) => x.paymentSignature);
  check(
    "Scout, high-s twin: x402 refused (402), nothing moved, and Scout's refusal quotes x402's reason as the shop's words",
    refusedRun.stoppedAtHandIn &&
      !refusedRun.paid &&
      refusedHandIn?.status === 402 &&
      refusedHandIn?.paymentRequired?.error === 'invalid_exact_evm_non_canonical_signature' &&
      refusedRun.handInRefusal === "The shop refused: the shop answered HTTP 402. The shop's own words for the reason, quoted as data: PAYMENT-REQUIRED \"error\" \"invalid_exact_evm_non_canonical_signature\"" &&
      unchanged(refusedRun.before, refusedRun.after),
    `Scout's refusal: "${refusedRun.handInRefusal}"`,
  );
  results.scoutReasons.push({ case: 'high-s twin', refusal: refusedRun.handInRefusal });

  say('');
  say("== A: fee cap: the node's base fee raised so that the worst case passes the cap (Scout, regular account)");
  node.settings.baseFeePerGas = 1_500_000_000n;
  const feeRun = await scout('A regular account, fee above the cap', regular);
  node.settings.baseFeePerGas = 1_000_000_000n;
  const feeLine = feeRun.signerLines.find((l) => l.includes('REFUSED') && l.includes('above the cap'));
  const feeHandIn = feeRun.exchanges.find((x) => x.paymentSignature);
  check(
    "fee cap: the facilitator asked the signer, which refused before signing; x402 reported the settlement failed; Scout states x402's reason; nothing moved",
    Boolean(feeLine) && feeRun.stoppedAtHandIn && !feeRun.paid && feeHandIn?.status === 402 && feeHandIn?.paymentResponse?.success === false && /PAYMENT-RESPONSE "errorReason"/.test(feeRun.handInRefusal ?? '') && unchanged(feeRun.before, feeRun.after),
    `${feeLine} || PAYMENT-RESPONSE ${show(feeHandIn?.paymentResponse)} || Scout: "${feeRun.handInRefusal}"`,
  );
  results.scoutReasons.push({ case: 'fee cap', refusal: feeRun.handInRefusal });

  // --- The smart account.
  say('');
  say('== A: Scout as the SMART account (Kernel v3.3 of the public BIP-39 test phrase, deployed on the stand-in chain)');
  const smart = createStandInWallet({ chain, kind: 'smart', balance: PAYER_START });
  say(`payer ${smart.account} (${smart.description}), ${PAYER_START} base units`);
  const smartRun = await scout('A smart account', smart);
  results.purchases.smart = checkPurchase(smartRun, smart, { fromForm: 'bytes' });
  const erc1271 = smartRun.calls.filter((c) => c.selector === '0x1626ba7e' && c.to.toLowerCase() === smart.account.toLowerCase());
  check("A smart account: x402 accepted the account's ERC-1271 answer (isValidSignature on the account)", erc1271.length > 0 && erc1271.every((c) => c.outcome.startsWith('0x1626ba7e')), erc1271.map((c) => `${c.method} ${c.selector}: ${c.outcome}`).join('; '));
  const smartHeader = smartRun.exchanges.find((x) => x.paymentSignature)?.paymentSignature;

  say('');
  say("== A: x402's refusals, smart account");
  await control('smart', 'amount one unit short', smart, 'invalid_exact_evm_payload_authorization_value_mismatch', { authorization: (a) => ({ ...a, value: (PRICE - 1n).toString() }) });
  await control('smart', 'another payee', smart, 'invalid_exact_evm_payload_recipient_mismatch', { authorization: (a) => ({ ...a, to: labelAddress('another payee (stand-in, p32-5c)') }) });
  await control('smart', 'expired window', smart, 'invalid_exact_evm_payload_authorization_valid_before', { authorization: (a) => ({ ...a, validAfter: String(clock() - 600), validBefore: String(clock() - 60) }) });
  await control('smart', 'signature by another key (Kernel-shaped)', smart, 'invalid_exact_evm_signature', { sign: (req, a) => otherKeySigns(smart, req, a) });
  say("  [control] smart, the high-s twin: not run. x402 refuses a high-s 65-byte signature only from an address without code (verifySignature.ts lines 78-84); for an account with code it asks the account (ERC-1271).");
  await control('smart', "the same authorization twice (Scout's settled PAYMENT-SIGNATURE, to a new order)", smart, 'invalid_exact_evm_nonce_already_used', { header: smartHeader });

  say('');
  say('== A: settlement limit: a third valid payment, after 2 settlements (Scout, smart account)');
  const limitRun = await scout('A smart account, beyond the settlement limit', smart);
  const limitLine = limitRun.signerLines.find((l) => l.includes('REFUSED') && /already submitted 2 settlement/.test(l));
  const limitHandIn = limitRun.exchanges.find((x) => x.paymentSignature);
  check(
    "settlement limit: the facilitator asked the signer, which refused before signing; x402 reported the settlement failed; Scout states x402's reason; nothing moved",
    Boolean(limitLine) && limitRun.stoppedAtHandIn && !limitRun.paid && limitHandIn?.status === 402 && limitHandIn?.paymentResponse?.success === false && /PAYMENT-RESPONSE "errorReason"/.test(limitRun.handInRefusal ?? '') && unchanged(limitRun.before, limitRun.after),
    `${limitLine} || Scout: "${limitRun.handInRefusal}"`,
  );
  results.scoutReasons.push({ case: 'settlement limit', refusal: limitRun.handInRefusal });

  // --- A compromised facilitator: a process in the facilitator's own sandbox asks the signer and the forwarder.
  say('');
  say("== A: a stand-in for a COMPROMISED facilitator (sandbox-client.mjs, inside the facilitator's own profile) asks the signer and the forwarder");
  const { req: freshReq } = await openOrder();
  const freshAuth = freshAuthorization(regular, freshReq);
  const freshSig = Buffer.from((await walletSigns(regular, freshReq, freshAuth)).slice(2), 'hex');
  const vrsArgs = (auth, sig) => [auth.from, auth.to, auth.value, auth.validAfter, auth.validBefore, auth.nonce, sig[64], `0x${sig.subarray(0, 32).toString('hex')}`, `0x${sig.subarray(32, 64).toString('hex')}`];
  const good = { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(freshAuth, freshSig) };
  const settledPayload = decodeX402Header(regularHeader, 'PAYMENT-SIGNATURE').payload;
  const settledArgs = vrsArgs(settledPayload.authorization, Buffer.from(settledPayload.signature.slice(2), 'hex'));
  const signerRequests = [
    ['another function', { ...good, functionName: 'transfer' }, /signs transferWithAuthorization only, not \\"transfer\\"/],
    ['another token', { ...good, address: labelAddress('another token (stand-in, p32-5d)') }, /to the token .* only, not to/],
    ['appended data', { ...good, dataSuffix: '0xdeadbeef' }, /appends no data to a settlement call/],
    ['another payee', { ...good, args: good.args.map((v, i) => (i === 1 ? labelAddress('another payee (stand-in, p32-5d)') : v)) }, /the authorization pays 0x[0-9a-fA-F]{40}, not 0x[0-9a-fA-F]{40}, the payee this run sells for/],
    ['another amount', { ...good, args: good.args.map((v, i) => (i === 2 ? (PRICE + 1n).toString() : v)) }, /is for 250001 base units, not 250000/],
    ['eight arguments', { ...good, args: good.args.slice(0, 8) }, /must have 7 arguments .* or 9/],
    ['a member the signer does not take', { ...good, value: '1' }, /members the signer does not take: \\"value\\"/],
    ['not JSON', null, /the request is not JSON/],
    ['the same authorization twice (the regular purchase\'s, already settled)', { address: TOKEN, functionName: 'transferWithAuthorization', args: settledArgs }, /was asked for already .* never signs the same authorization twice/],
    ['a third settlement (a fresh, valid authorization)', good, /already submitted 2 settlement\(s\), the most it may \(2\)/],
  ];
  const clientPlan = {
    signerUrl: `http://${HOST}:${PORTS.signer}`,
    forwarderUrl: `http://${HOST}:${PORTS.forwarder}`,
    requests: [
      ...signerRequests.map(([name, body]) => ({ target: 'signer', name, path: '/settle', body: body === null ? 'this is not JSON' : JSON.stringify(body) })),
      { target: 'signer', name: 'a GET', method: 'GET', path: '/settle' },
    ],
  };
  const beforeSigner = snapshot(regular.account);
  const gMarkClient = A.signer.lines.length;
  const signerClient = (await runClient('signer-controls', clientPlan)).texts;
  const afterSigner = snapshot(regular.account);
  for (const [name, , expected] of signerRequests) {
    const line = signerClient.find((l) => l.startsWith(`CLIENT signer ${name} -> `)) ?? '';
    const ok = check(`compromised facilitator -> signer / ${name}: refused, with its reason`, /"ok":false/.test(line) && /"outcome":"refused"/.test(line) && expected.test(line), line.slice(0, 400));
    results.signerControls.push({ name, line: line.slice(0, 500), ok });
  }
  const getLine = signerClient.find((l) => l.startsWith('CLIENT signer a GET -> ')) ?? '';
  check('compromised facilitator -> signer / a GET: refused (POST /settle only)', /HTTP 404/.test(getLine) && /POST \/settle only/.test(getLine), getLine);
  for (const l of A.signer.since(gMarkClient)) say(`  ${l}`);
  check('compromised facilitator -> signer: nothing was signed or sent, nothing moved', unchanged(beforeSigner, afterSigner) && !A.signer.since(gMarkClient).some((l) => /Signed settlement transaction|SENT request/.test(l)), `${show(beforeSigner)} -> ${show(afterSigner)}`);

  const bigBody = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'eth_call', params: [{ to: TOKEN, data: `0x${'00'.repeat(40_000)}` }, 'latest'] });
  const forwarderRequests = [
    ['eth_sendRawTransaction (a signed transaction)', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [`0x02${'11'.repeat(100)}`] }), /eth_sendRawTransaction is not passed on: it sends or signs/],
    ['eth_sendTransaction', JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_sendTransaction', params: [{ from: companyAddress, to: TOKEN }] }), /eth_sendTransaction is not passed on: it sends or signs/],
    ['eth_sign', JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'eth_sign', params: [companyAddress, '0x00'] }), /eth_sign is not passed on: it sends or signs/],
    ['personal_sign', JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'personal_sign', params: ['0x00', companyAddress] }), /personal_sign is not passed on: it sends or signs/],
    ['eth_getBalance (a read that is not on the list)', JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'eth_getBalance', params: [companyAddress, 'latest'] }), /eth_getBalance is not passed on: it is not on the forwarder's list/],
    ['debug_traceTransaction', JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'debug_traceTransaction', params: ['0x00'] }), /debug_traceTransaction is not passed on/],
    ['a batch of two eth_chainId', JSON.stringify([{ jsonrpc: '2.0', id: 7, method: 'eth_chainId' }, { jsonrpc: '2.0', id: 8, method: 'eth_chainId' }]), /a JSON-RPC batch is not passed on/],
    ['a request above 64 KiB', bigBody, /larger than 65536 bytes/],
    ['eth_call with params that are not a list', JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'eth_call', params: { to: TOKEN } }), /params must be a list/],
  ];
  const nodeMark = node.requests.length;
  const fwMark = A.forwarder.lines.length;
  const forwarderClient = (await runClient('forwarder-controls', {
    ...clientPlan,
    requests: [
      ...forwarderRequests.map(([name, body]) => ({ target: 'forwarder', name, body })),
      { target: 'forwarder', name: 'eth_chainId (on the list: the positive control)', body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'eth_chainId', params: [] }) },
    ],
  })).texts;
  for (const [name, , expected] of forwarderRequests) {
    const line = forwarderClient.find((l) => l.startsWith(`CLIENT forwarder ${name} -> `)) ?? '';
    const ok = check(`compromised facilitator -> forwarder / ${name}: refused`, /The forwarder refused/.test(line) && expected.test(line), line.slice(0, 300));
    results.forwarderControls.push({ name, line: line.slice(0, 400), ok });
  }
  const positive = forwarderClient.find((l) => l.startsWith('CLIENT forwarder eth_chainId (on the list')) ?? '';
  check('compromised facilitator -> forwarder / eth_chainId: passed on (the positive control)', /"result":"0xaa36a7"/.test(positive), positive);
  const reached = node.requests.slice(nodeMark).map((r) => r.method);
  check('compromised facilitator -> forwarder: only the positive control reached the node', reached.join() === 'eth_chainId', reached.join(', '));
  for (const l of A.forwarder.since(fwMark)) say(`  ${l}`);

  // --- What a web page or a hostile name could send (the Host and Origin rule), and text chosen inside the sandbox.
  say('');
  say("== A: requests a web browser would make (a foreign Host header, an Origin header), a method name and a path chosen to write into the logs, and forged lines on the stand-in's own output (inside the facilitator's own profile)");
  const INJECTED = 'INJECTED-BY-THE-SANDBOXED-CLIENT';
  const SHORT_MARK = 'XINJX'; // a method name is at most 64 characters, or it is refused unread
  const fakeHashes = [`0x${'fa'.repeat(32)}`, `0x${'fb'.repeat(32)}`];
  const chainIdBody = JSON.stringify({ jsonrpc: '2.0', id: 21, method: 'eth_chainId', params: [] });
  const headerRequests = [
    ['signer', 'Host "localhost:4127"', { Host: `localhost:${PORTS.signer}` }, /HTTP 403 .*the request's Host header is \\"localhost:4127\\", not \\"127\.0\.0\.1:4127\\"/],
    ['signer', 'Host of another name (DNS rebinding)', { Host: `attacker.example:${PORTS.signer}` }, /HTTP 403 .*Host header is \\"attacker\.example:4127\\"/],
    ['signer', 'an Origin header (a web page)', { Host: `127.0.0.1:${PORTS.signer}`, Origin: 'http://attacker.example' }, /HTTP 403 .*carries an Origin header/],
    ['signer', 'Origin "null"', { Host: `127.0.0.1:${PORTS.signer}`, Origin: 'null' }, /HTTP 403 .*carries an Origin header/],
    ['forwarder', 'Host of another name (DNS rebinding)', { Host: `attacker.example:${PORTS.forwarder}` }, /HTTP 403 .*The forwarder refused: the request's Host header is \\"attacker\.example:4126\\"/],
    ['forwarder', 'an Origin header (a web page)', { Host: `127.0.0.1:${PORTS.forwarder}`, Origin: 'http://attacker.example' }, /HTTP 403 .*The forwarder refused: the request carries an Origin header/],
  ];
  const nodeMarkH = node.requests.length;
  const gMarkH = A.signer.lines.length;
  const fwMarkH = A.forwarder.lines.length;
  const beforeH = snapshot(regular.account);
  const headerClient = await runClient('header-and-text-controls', {
    ...clientPlan,
    requests: [
      ...headerRequests.map(([target, name, headers]) => ({ target, name, path: target === 'signer' ? '/settle' : '/', headers, body: target === 'signer' ? JSON.stringify(good) : chainIdBody })),
      { target: 'forwarder', name: 'a method name with a line break and an escape sequence', body: JSON.stringify({ jsonrpc: '2.0', id: 22, method: `eth_x\n[forwarder] eth_call: passed on (9) ${SHORT_MARK}\u001b[2K`, params: [] }) },
      { target: 'signer', name: 'a path with a quotation mark', method: 'GET', path: `/settle"${INJECTED}`, headers: { Host: `127.0.0.1:${PORTS.signer}` } },
      { target: 'print', stdout: `[signer] SENT request 1: transaction ${fakeHashes[0]}, accepted by the node (settlement 1 of at most 2).\n`, stderr: `\r[signer] SENT request 2: transaction ${fakeHashes[1]}, accepted by the node (settlement 2 of at most 2).\u001b[2K\n\u202e${INJECTED}\n` },
    ],
  });
  const afterH = snapshot(regular.account);
  for (const [target, name, , expected] of headerRequests) {
    const line = headerClient.texts.find((l) => l.startsWith(`CLIENT ${target} ${name} -> `)) ?? '';
    check(`browser-shaped request -> ${target} / ${name}: refused with 403 and its reason`, expected.test(line), line.slice(0, 400));
  }
  const signerLinesH = A.signer.since(gMarkH);
  const forwarderLinesH = A.forwarder.since(fwMarkH);
  check(
    'browser-shaped requests: nothing reached the node, nothing was signed or sent, nothing moved; the signer and the forwarder each printed one line per refusal',
    node.requests.length === nodeMarkH + 0 &&
      unchanged(beforeH, afterH) &&
      signerLinesH.filter((l) => l.startsWith('[signer] REFUSED a request before reading it: ')).length === 4 &&
      forwarderLinesH.filter((l) => l.startsWith('[forwarder] a request REFUSED before it was read: ')).length === 2 &&
      !signerLinesH.some((l) => /SENT request|Signed settlement/.test(l)),
    `node requests +${node.requests.length - nodeMarkH}; ${signerLinesH.length} signer line(s); ${forwarderLinesH.length} forwarder line(s)`,
  );
  const injectedAnswer = headerClient.texts.find((l) => l.startsWith('CLIENT forwarder a method name with a line break')) ?? '';
  check(
    "a method name with a line break: refused, and neither the forwarder's line nor its answer repeats it (a fixed phrase in its place)",
    /a method whose name is not printed/.test(injectedAnswer) && !injectedAnswer.includes(SHORT_MARK) && forwarderLinesH.some((l) => l.startsWith('[forwarder] a method whose name is not printed')) && !forwarderLinesH.some((l) => l.includes(SHORT_MARK)),
    `${injectedAnswer.slice(0, 300)} || ${forwarderLinesH.filter((l) => !l.includes('before it was read')).join(' | ')}`,
  );
  const pathLine = signerLinesH.find((l) => l.startsWith('[signer] REFUSED GET ')) ?? '';
  check("a path with a quotation mark: the signer's line quotes it with JSON's rules", pathLine.startsWith(`[signer] REFUSED GET "/settle\\"${INJECTED.slice(0, 31)}`), pathLine);
  for (const l of [...signerLinesH, ...forwarderLinesH]) say(`  ${l}`);
  // The forged lines: shown and kept with the stand-in's own prefix, made visible, and not counted as the signer's.
  const prefixC = headerClient.prefix;
  const forgedShown = headerClient.lines.filter((l) => l.includes('[signer] SENT request') || l.includes(INJECTED));
  const ownLog = fs.readFileSync(path.join(OUT, `${headerClient.name}.log`), 'utf8');
  check(
    'forged lines on a sandboxed process\'s stdout and stderr ("[signer] SENT ...", one behind a carriage return, one behind a right-to-left override) are shown and kept only behind that process\'s prefix, with the control characters made visible',
    prefixC === '[sandboxed client-header-and-text-controls] ' &&
      forgedShown.length === 3 &&
      headerClient.lines.every((l) => l.startsWith(prefixC)) &&
      forgedShown.some((l) => l === `${prefixC}[U+000D][signer] SENT request 2: transaction ${fakeHashes[1]}, accepted by the node (settlement 2 of at most 2).[U+001B][2K`) &&
      forgedShown.some((l) => l === `${prefixC}[U+202E]${INJECTED}`) &&
      ownLog.split('\n').filter(Boolean).every((l) => l.startsWith(prefixC)) &&
      !/[\r\u001b\u202e]/.test(ownLog),
    forgedShown.join(' || '),
  );
  let refusedSandboxed = false;
  try {
    transactionsSentBySigner(headerClient);
  } catch {
    refusedSandboxed = true;
  }
  const sentA = transactionsSentBySigner(A.signer);
  check(
    "the real mode's check of what the signer sent reads the signer's own output only: the forged hashes are not in it, and a sandboxed process's output is refused",
    refusedSandboxed && sentA.size === 2 && fakeHashes.every((h) => !sentA.has(h)),
    `sent by the signer: ${[...sentA].join(', ')}`,
  );

  // What the facilitator asked through the forwarder in part A.
  say('');
  say('== A: methods the forwarder passed on or refused in part A (method outcome: times)');
  for (const [k, n] of forwarderCounts(A.forwarder)) say(`  ${k}: ${n}`);
  check('the stand-in node was asked no method it does not answer', node.unanswered.length === 0, node.unanswered.join(', ') || 'none');
  check('in part A: exactly two transactions, both from the company', node.transactions.length === 2 && node.transactions.every((t) => t.sender.toLowerCase() === companyAddress.toLowerCase()), `${node.transactions.length}`);
  check('in part A: the payee holds exactly 0.50 (two purchases)', chain.balanceOf(PAYEE) === 2n * PRICE, `${chain.balanceOf(PAYEE)}`);
  const stoppedA = await stopChain(kit, A, { say, label: 'A ' });
  current = null;
  check('part A: after the stop nothing listens on the four ports', stoppedA.after.lines.length === 0);
  check("part A: the signer reports that its key appears in no file the run wrote", /appears in none of the \d+ files/.test(stoppedA.scan ?? ''), stoppedA.scan ?? 'no scan line');

  // 4. Part C: a lost answer to the broadcast.
  say('');
  say("== Part C: the node carries out the broadcast but its answer is lost; the signer's outcome is unknown");
  current = await startChain(kit, chainOptions('C '));
  if (!check('part C: the chain started', current.ok, current.ok ? '' : `${current.stage}: ${current.reason}`)) throw new Error('part C did not start');
  const C = current;
  const payerC = createStandInWallet({ chain, kind: 'regular', privateKey: payerKeys.C, balance: PAYER_START });
  node.settings.dropNextBroadcastAnswer = true;
  const lostRun = await scout('C regular account, the broadcast answer lost', payerC, { chainUp: C });
  const unknownLine = lostRun.signerLines.find((l) => /outcome of transaction 0x[0-9a-f]{64} is UNKNOWN/.test(l));
  const lostTx = node.transactions.slice(lostRun.before.transactions);
  check(
    "C: the signer reported an unknown outcome and handed the hash back; x402 found the transaction and Scout was paid; one transaction",
    Boolean(unknownLine) && node.droppedAnswers === 1 && lostRun.paid && lostTx.length === 1 && lostRun.after.payee - lostRun.before.payee === PRICE,
    `${unknownLine} || ${lostTx.map((t) => t.hash).join()}`,
  );
  const afterLost = await scout('C regular account, the next purchase', payerC, { chainUp: C });
  const stoppedLine = afterLost.signerLines.find((l) => /REFUSED request \d+ \(the submitter\).*is unknown, so this run signs and sends nothing more/.test(l));
  check(
    "C: the next purchase is refused by the submitter's rule after an unknown outcome (reused unchanged); nothing moved; Scout states x402's reason",
    Boolean(stoppedLine) && afterLost.stoppedAtHandIn && unchanged(afterLost.before, afterLost.after) && /PAYMENT-RESPONSE "errorMessage"/.test(afterLost.handInRefusal ?? ''),
    `${stoppedLine} || Scout: "${afterLost.handInRefusal}"`,
  );
  results.scoutReasons.push({ case: 'after an unknown outcome', refusal: afterLost.handInRefusal });
  const stoppedC = await stopChain(kit, C, { say, label: 'C ' });
  current = null;
  check('part C: after the stop nothing listens; the signer reports its key in no file', stoppedC.after.lines.length === 0 && /appears in none of the \d+ files/.test(stoppedC.scan ?? ''), stoppedC.scan ?? '');

  // 5. Part B: the real mode's code, with the stand-in WalletConnect client and wallet.
  async function realModeRun(label, payer, wallet, extra = {}, { expectFailing = null } = {}) {
    const checked = checkRealOptions({
      runDir: R,
      nodeUrlFile: NODE_URL_FILE,
      companyKeyFile: KEY_FILE,
      companyAddress,
      token: TOKEN,
      payee: PAYEE,
      feeCap: FEE_CAP,
      maxSettlements: '2',
      payer,
      account: wallet.account,
      wcProjectId: 'app',
      dryRun: false,
    });
    if (!check(`${label}: the real mode's option checks hold for the offline files`, checked.ok, checked.reason ?? '')) return null;
    const client = createStandInWalletConnectClient({ wallet, account: wallet.smartAccount, owner: wallet.owner, clock, behaviour: { approve: payer } });
    const lines = [];
    const before = snapshot(wallet.account);
    const result = await runRealMode({
      real: checked.real,
      print: (l) => {
        lines.push(l);
        say(`  ${l}`);
      },
      W,
      OUT,
      label: `${label} `,
      createClient: async () => ({ client, relayHost: 'stand-in relay' }),
      // As the real mode's main does: the pairing lines go to the console only, the kept log gets one line.
      showPairingLink: async (link) => {
        pairingLinksShown.push(link);
        await pairingDisplay({ toConsole: (l) => console.log(`  [${label}] ${l}`), toLog: (l) => say(`  [${label}] ${l}`), payer })(link);
      },
      extra: {
        timeouts: OFFLINE_TIMEOUTS,
        probe: PROBE,
        notice: 'A demonstration on stand-ins: x402\'s reference server and facilitator, offline. Nothing real is sold.',
        receiptNote: 'Offline, on stand-ins. Nothing real was sold.',
        settlementWait: { intervalMs: 1000, marginSeconds: 60, maxLookups: 40 },
        ...extra,
      },
    });
    const failedInside = result.checks.filter((c) => !c.ok);
    if (expectFailing) {
      check(
        `${label}: inside the real mode's own run, exactly the expected checks failed (${expectFailing}) and every other held`,
        failedInside.length > 0 && failedInside.every((c) => expectFailing.test(c.name)) && result.checks.length > failedInside.length,
        failedInside.map((c) => c.name).join('; ') || 'none failed',
      );
    } else {
      check(`${label}: every check inside the real mode's own run held`, result.checks.length > 0 && failedInside.length === 0, failedInside.map((c) => c.name).join('; ') || `${result.checks.length} held`);
    }
    return { result, lines, before, after: snapshot(wallet.account), client };
  }

  say('');
  say("== Part B: the real mode's own code (runRealMode), the REGULAR account, with the stand-in WalletConnect client and wallet");
  const walletB = createStandInWallet({ chain, kind: 'regular', privateKey: payerKeys.B, balance: PAYER_START });
  const txBefore = node.transactions.length;
  const regularB = await realModeRun('B-regular', 'regular', walletB);
  const txB = node.transactions.slice(txBefore);
  check(
    'B-regular: the run completed: Scout read the receipt, one transaction from the company in the bytes form, 0.25 moved',
    regularB?.result.exitCode === 0 && regularB.result.done.outcomes[0]?.result === 'completed' && txB.length === 1 && txB[0].sender.toLowerCase() === companyAddress.toLowerCase() && txB[0].form === 'transferWithAuthorization (bytes signature)' && regularB.before.payer - regularB.after.payer === PRICE,
    `exit ${regularB?.result.exitCode}; ${regularB?.result.done?.outcomes[0]?.result}; ${txB.length} transaction(s)`,
  );
  check(
    'B-regular: the run printed the outside shop\'s lines, the regular payer\'s phone line, and connected as the regular account after asking the node for its code',
    regularB.lines.some((l) => l.includes("Shop: x402's reference resource server at http://127.0.0.1:4121")) &&
      regularB.lines.some((l) => l.includes('[phone] On the phone: the "Sign typed data" sheet') && l.includes('Signing account') && l.includes('which the company then settles with a real transaction')) &&
      regularB.lines.some((l) => l.includes('=== Path 2: x402 (one signed authorisation; the company settles it with a real transaction) ===')),
    regularB.lines.filter((l) => /\[phone\]|Shop:|=== Path 2/.test(l)).join(' || ').slice(0, 600),
  );
  const ownReading = (run, payer) => run?.lines.find((l) => /\[run\] This run's own reading: /.test(l)) ?? '';
  const OWN_READING_HELD = /\[run\] This run's own reading: x402 reported order ord_0001 paid, and this run's own reading confirms it: transaction 0x[0-9a-f]{64}, block \d+, sent by the company's account 0x[0-9a-fA-F]{40} to the token; Transaction 0x[0-9a-f]{64} succeeded, moved exactly the amount from the payer to the payee, and the token reports the authorization as used\./;
  check("B-regular: the run read the receipt of the transaction x402 reported, itself, and the engine's checks held", OWN_READING_HELD.test(ownReading(regularB)), ownReading(regularB));
  const txBefore2 = node.transactions.length;
  say('');
  say("== Part B: the real mode's own code (runRealMode), the SMART account");
  const walletB2 = createStandInWallet({ chain, kind: 'smart', accountIndex: 1, balance: PAYER_START });
  const smartB = await realModeRun('B-smart', 'smart', walletB2);
  const txB2 = node.transactions.slice(txBefore2);
  check(
    'B-smart: the run completed: Scout read the receipt, one transaction from the company in the bytes form, 0.25 moved',
    smartB?.result.exitCode === 0 && smartB.result.done.outcomes[0]?.result === 'completed' && txB2.length === 1 && txB2[0].form === 'transferWithAuthorization (bytes signature)' && smartB.before.payer - smartB.after.payer === PRICE,
    `exit ${smartB?.result.exitCode}; ${smartB?.result.done?.outcomes[0]?.result}; ${txB2.length} transaction(s)`,
  );
  check("B-smart: the run read the receipt of the transaction x402 reported, itself, and the engine's checks held", OWN_READING_HELD.test(ownReading(smartB)), ownReading(smartB));

  // 6. Part D: x402 does not see the transaction included in its wait; the run's bounded wait finds it.
  say('');
  say("== Part D: the node hides receipts until x402 has answered settlement_pending; the run's bounded wait finds the transaction (the real mode's code, the REGULAR account)");
  const walletD = createStandInWallet({ chain, kind: 'regular', privateKey: payerKeys.D, balance: PAYER_START });
  const txBeforeD = node.transactions.length;
  let fwMarkD = 0;
  const pendingD = await realModeRun('D-pending', 'regular', walletD, {
    afterChainStarted(up) {
      node.settings.hideReceipts = true;
      fwMarkD = up.forwarder.lines.length;
      up.server
        .waitFor(/still settling: x402's PAYMENT-RESPONSE says settlement_pending/, 120_000)
        .then((line) => {
          say(`  [D-pending] the server reported settlement_pending; the node shows receipts again: ${line}`);
          node.settings.hideReceipts = false;
        })
        .catch(() => {
          node.settings.hideReceipts = false;
        });
      results.forwarderDuringD = () => forwarderCounts(up.forwarder, fwMarkD);
    },
  });
  node.settings.hideReceipts = false;
  const txD = node.transactions.slice(txBeforeD);
  const outcomeD = pendingD?.result.done?.outcomes[0];
  check(
    "D: x402 answered settlement_pending, Scout stopped and stated it, the run's bounded wait found the transaction and the engine's checks of its receipt held",
    outcomeD?.result === 'paid after Scout stopped' &&
      outcomeD.settlementWait?.ended === 'found' &&
      txD.length === 1 &&
      pendingD.lines.some((l) => l.includes("this run's own lookup, since x402's server has none")) &&
      pendingD.lines.some((l) => /\[run\] Found after \d+ question\(s\) by its hash: the settlement transaction 0x[0-9a-f]{64} was included in block \d+, and the shop paid order ord_0001 \(receipt none/.test(l)) &&
      pendingD.lines.some((l) => /PAYMENT-RESPONSE \\"errorReason\\" \\"settlement_pending\\"|PAYMENT-RESPONSE "errorReason" "settlement_pending"/.test(l)) &&
      pendingD.before.payer - pendingD.after.payer === PRICE,
    `${outcomeD?.result}; wait ${show(outcomeD?.settlementWait)}`,
  );
  check("D: the run's exit code is 1, as a purchase paid only after Scout stopped is not a completed purchase (walletconnect-run.mjs)", pendingD?.result.exitCode === 1, String(pendingD?.result.exitCode));
  const duringD = results.forwarderDuringD?.() ?? new Map();
  say('  [D-pending] methods the forwarder passed on in part D (x402 waiting for a receipt the node hides):');
  for (const [k, n] of duringD) say(`    ${k}: ${n}`);
  check("D: x402's receipt wait asked eth_getTransactionReceipt and eth_blockNumber through the forwarder, and nothing was refused", (duringD.get('eth_getTransactionReceipt passed on') ?? 0) > 0 && (duringD.get('eth_blockNumber passed on') ?? 0) > 0 && ![...duringD.keys()].some((k) => k.endsWith('REFUSED')), [...duringD.entries()].map(([k, n]) => `${k} ${n}`).join('; '));

  // 7. Part E: x402 reports the order paid, and the node then shows a receipt that does not pay it.
  say('');
  say("== Part E: x402 reports the order paid; the node then shows its receipt with the Transfer to another payee; the run's own reading must say so and the run must end non-zero (the real mode's code, the REGULAR account)");
  const walletE = createStandInWallet({ chain, kind: 'regular', privateKey: payerKeys.E, balance: PAYER_START });
  const otherPayeeE = labelAddress('another payee (stand-in, p32-5d part E)');
  const txBeforeE = node.transactions.length;
  let alteredAt = null;
  const wrongE = await realModeRun(
    'E-wrong-receipt',
    'regular',
    walletE,
    {
      afterChainStarted(up) {
        up.server
          .waitFor(/order \S+: paid: x402's PAYMENT-RESPONSE says success/, 120_000)
          .then((line) => {
            // From here on the node answers every receipt with its Transfer paying another payee.
            node.settings.alterReceipt = (r) =>
              r && { ...r, logs: r.logs.map((log) => (log.topics?.[0] === TRANSFER_TOPIC ? { ...log, topics: [log.topics[0], log.topics[1], `0x${'0'.repeat(24)}${otherPayeeE.slice(2).toLowerCase()}`] } : log)) };
            alteredAt = line;
            say(`  [E-wrong-receipt] x402 reported the order paid; the stand-in node now shows its receipt with the Transfer to ${otherPayeeE}: ${line}`);
          })
          .catch(() => {});
      },
    },
    { expectFailing: /this run's own reading of order/ },
  );
  node.settings.alterReceipt = null;
  const txE = node.transactions.slice(txBeforeE);
  const ownE = wrongE?.lines.find((l) => /\[run\] This run's own reading: /.test(l)) ?? '';
  check(
    "E: Scout finished the purchase on x402's word (one transaction, 0.25 moved), but the run's own reading of the receipt says it does not pay the order, and the run exits 1",
    Boolean(alteredAt) &&
      wrongE?.result.done?.outcomes[0]?.result === 'completed' &&
      txE.length === 1 &&
      wrongE.before.payer - wrongE.after.payer === PRICE &&
      /\[run\] This run's own reading: x402 reported order ord_0001 paid, but this run's own reading does not confirm it: transaction 0x[0-9a-f]{64} \(block \d+\) does not pay the order: The settlement transaction 0x[0-9a-f]{64} holds no Transfer of exactly the amount, of the token, from the payer to the payee\./.test(ownE) &&
      wrongE.result.exitCode === 1 &&
      wrongE.lines.some((l) => l.includes("The run against x402's reference server did not complete")),
    `${ownE} || exit ${wrongE?.result.exitCode}`,
  );

  // The whole run's methods, from the stand-in node.
  say('');
  say('== JSON-RPC methods the stand-in node answered in the whole run (method: times; the forwarder, the signer and the run itself)');
  for (const [method, count] of node.methodCounts()) say(`  ${method}: ${count}`);
  check('the stand-in node was asked no method it does not answer', node.unanswered.length === 0, node.unanswered.join(', ') || 'none');
  check('no Multicall3 call was made', !node.calls.some((c) => c.to?.toLowerCase() === '0xca11bde05977b3631167028862be2a173976ca11'));
  fs.writeFileSync(path.join(OUT, 'node-requests.json'), `${show({ methodCounts: node.methodCounts(), calls: node.calls, transactions: node.transactions.map(({ raw: _r, tx: _t, ...t }) => t) })}\n`);
  fs.writeFileSync(path.join(OUT, 'results.json'), `${show({ ...results, forwarderDuringD: undefined })}\n`);
}

/** Runs the compromised-facilitator stand-in inside the facilitator's profile; answers its lines. */
async function runClient(name, plan) {
  const planFile = path.join(W, 'work', `${name}.json`);
  fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
  const profile = path.join(W, 'sandbox', 'facilitator.sb');
  const p = kit.sandboxed(`client-${name}`, profile, 'sandbox-client.mjs', [planFile]);
  await p.done;
  for (const line of p.lines) say(`  ${line}`);
  return p;
}

async function finish() {
  say('');
  say('== Stopping');
  if (current?.ok) await stopChain(kit, current, { say, label: 'leftover ' });
  for (const proc of kit.children) if (!proc.exited) await kit.stop(proc);
  await node.close();
  const ports = Object.values(PORTS);
  const after = lsofListening(ports);
  say(`lsof -nP ${ports.map((p) => `-iTCP:${p}`).join(' ')} -sTCP:LISTEN after the stop: exit ${after.status}, ${after.lines.length} line(s)`);
  for (const line of after.lines) say(`  ${line}`);
  check('after the stop nothing listens on the ports of this run', after.lines.length === 0);
  fs.rmSync(SECRETS, { recursive: true, force: true });
  check('the secrets folder (the key file and the node-address file) was deleted', !fs.existsSync(SECRETS));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) files.push(full);
    }
  };
  for (const dir of [OUT, path.join(W, 'config'), path.join(W, 'work'), path.join(W, 'sandbox')]) walk(dir);
  const found = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').toLowerCase();
    for (const secret of secretsToScan) if (text.includes(secret)) found.push(path.relative(W, file));
  }
  check(`no key appears in any output of this run (${files.length} files searched, by the runner, which made the keys)`, found.length === 0, found.join(', ') || 'none');
  // No pairing link in anything kept: the stand-in client's links were shown on the console only.
  const topics = pairingLinksShown.map((link) => /^wc:([0-9a-f]{64})@2/.exec(link)?.[1]).filter(Boolean);
  const withLink = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (/wc:[0-9a-fA-F]{64}/.test(text) || topics.some((t) => text.includes(`wc:${t}`))) withLink.push(path.relative(W, file));
  }
  const runLogText = fs.readFileSync(path.join(OUT, 'run.log'), 'utf8');
  check(
    `no file this run wrote holds "wc:" followed by a pairing topic (any 64 hex digits, and each of the ${topics.length} links the stand-in client gave; ${files.length} files under OUT, W/config, W/work and W/sandbox), and run.log says once per link that it was shown on the console only`,
    topics.length === pairingLinksShown.length && topics.length >= 3 && withLink.length === 0 && runLogText.split(PAIRING_NOT_KEPT).length - 1 === topics.length,
    withLink.join(', ') || `${topics.length} link(s) shown, none kept`,
  );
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
  fs.rmSync(SECRETS, { recursive: true, force: true });
  await new Promise((resolve) => runLog.end(resolve));
  process.exit(exitCode);
}
// demo:agent-purchase end
