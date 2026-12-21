// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The OFFLINE run of slice p32-6e (see README.md in this folder): the Personal
// Agent Protocol's community agent (descope/poppy-agent, at the commit phase 30
// pinned) buys from the demonstration's shop on Path 1, as a second agent
// beside Scout, entirely on this Mac, on the stand-in chain, with the
// stand-in wallet. Nothing is installed or downloaded, and no outside host is
// contacted.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/prototypes/personal-agent/community-agent/run.mjs --run-dir <R> [--out <O>] [--clone <C>]
//
// <R> is a run folder outside /Users (it is emptied and made again); <O> is
// where the run's record is written (default <R>/out); <C> is the agent's
// clone (default .local/p30/third-party/poppy-agent in the main checkout,
// found through git).
//
// In order, it:
//  1. stops unless the clone is at the pinned commit with a clean tree;
//  2. starts, in this process, the stand-in world (chain, wallet, the shop on
//     127.0.0.1) with a clock that stands still at the start time, the wallet
//     interface (bridge.mjs) on 127.0.0.1, and a decoy listener that the
//     sandbox profile does not name; every port is picked by the system;
//  3. writes the sandbox profile, which allows connecting to the shop's and the
//     wallet interface's ports only, and runs the probe inside it: it must show
//     that the outside, the decoy, listening, a shell, the checkout, the home
//     folder and the secrets folder are refused, and that the two named ports
//     and the clone can be reached;
//  4. runs the driver inside the same profile: the community agent carries the
//     purchase and then the negative controls (driver.mjs);
//  5. runs Scout on a second stand-in world started at the same time, for the
//     same order, and compares what the wallet was asked to sign in the two
//     runs, byte for byte;
//  6. checks everything the driver reported against the shop's own ledger;
//  7. stops everything, shows with lsof that nothing is left listening, and
//     checks the clone again;
//  8. part B (slice p32-6g): runs the real mode's own code (real-run.mjs,
//     runRealMode) twice, with the stand-in node behind the demonstration's
//     read-only node connection, the stand-in WalletConnect client and the
//     stand-in wallet, and the same clone, profile, probe and driver: once as
//     the real mode would run (with the shop's node lagging, so that the
//     payment is handed in again), and once as the negative control of the
//     run's own reading (the node serves the receipt altered after the shop
//     has read it).
// Each check prints "CHECK nn PASS | ..." or "CHECK nn FAIL | ..."; the last
// line is "RESULT: PASS ..." or "RESULT: FAIL ...", and the exit code is 0 only
// when every check held.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStandInWorld, manualClock } from '../../../../demo/agent-purchase/stand-ins/world.mjs';
import { labelAddress } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { CATALOGUE, COMPANY, MAX_QUANTITY, SHOP } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { createAgentBody } from '../../../../demo/agent-purchase/agent/body.mjs';
import { toWord } from '../../../../demo/agent-purchase/engine.mjs';
import { createWalletInterface, serveWalletInterface } from './bridge.mjs';
import { PINNED_COMMIT, checkClone, compareWalletRequests, recordOf } from './compare.mjs';
import { discoveryDocument, openApiDocument } from './documents.mjs';
import { communityAgentProfile, networkOfProfile } from './profile.mjs';
import { createSandboxRunner, lsof } from './sandbox-kit.mjs';
import { StandInChain, SEPOLIA_TEST_USDC } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { createStandInWallet } from '../../../../demo/agent-purchase/stand-ins/wallet.mjs';
import { createStandInWalletConnectClient } from '../../../../demo/agent-purchase/stand-ins/walletconnect-client.mjs';
import { STAND_IN_PAYEE } from '../../../../demo/agent-purchase/stand-ins/world.mjs';
import { SCOUT_METADATA, TIME_LIMITS, requestedMethodsFor } from '../../../../demo/agent-purchase/agent/walletconnect-wallet.mjs';
import { PATH1_APPROVAL_HINT, PATH1_PAYMENT_HINT } from '../../../../demo/agent-purchase/walletconnect-run.mjs';
import { COMMUNITY_AGENT_METADATA, REAL_ITEM, checkRealOptions } from './real-options.mjs';
import { PAIRING_NOT_KEPT, pairingDisplay, realWaits, runRealMode } from './real-run.mjs';
import { createStandInNodeFetch } from './stand-in-node.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECKOUT = path.resolve(HERE, '../../../..');
const MAIN_NAME = 'shiba-supply.example';
const OTHER_NAME = 'no-operations.shiba-supply.example';
const CLIENT_ID = 'https://community-agent.example/client.json';
const ITEM = CATALOGUE.find((i) => i.id === 'squeaky-bone');
const ORDER = Object.freeze({ item_id: ITEM.id, quantity: 1, path: 1 });
const OTHER_PAYEE = labelAddress('p32-6e another payee (stand-in)');
const SCENARIOS = ['unwrapped', 'purchase', 'own-approval', 'both-approvals', 'transport-alters-amount', 'wallet-signs-other-payee', 'approval-at-order-path', 'wallet-pays-other-payee', 'over-bound', 'interface-other-payee', 'interface-larger-amount', 'total-bound', 'not-local', 'no-declaration', 'not-listed'];
/**
 * What the wallet must be asked in the whole run, in order (method by
 * scenario; wallet_getCallsStatus left out). Its length is the wallet
 * interface's bound in all, so that the scenario "total-bound" meets it.
 */
const EXPECTED_WALLET_ASKS = [
  'purchase eth_signTypedData_v4',
  'purchase wallet_sendCalls',
  'both-approvals eth_signTypedData_v4',
  'wallet-signs-other-payee eth_signTypedData_v4',
  'approval-at-order-path eth_signTypedData_v4',
  'wallet-pays-other-payee eth_signTypedData_v4',
  'wallet-pays-other-payee wallet_sendCalls',
  'over-bound eth_signTypedData_v4',
];
const SANDBOXED_FILES = ['driver.mjs', 'shim.mjs', 'probe.mjs'];

// ---------------------------------------------------------------------------
// Arguments, folders, output
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
function option(name, fallback = null) {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : argv[at + 1];
}
const runDirArg = option('--run-dir');
if (!runDirArg) {
  console.error('usage: node run.mjs --run-dir <a folder outside /Users> [--out <folder>] [--clone <the agent clone>]');
  process.exit(2);
}
const R = path.resolve(runDirArg);
if (R === '/Users' || R.startsWith('/Users/') || R === '/' || R.split('/').length < 4) {
  console.error(`run.mjs: the run folder must lie outside /Users and be a folder of its own (got ${R}).`);
  process.exit(2);
}
const mainCheckout = path.dirname(execFileSync('git', ['-C', CHECKOUT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim());
const CLONE = path.resolve(option('--clone', path.join(mainCheckout, '.local', 'p30', 'third-party', 'poppy-agent')));
const OUT = path.resolve(option('--out', path.join(R, 'out')));
fs.rmSync(R, { recursive: true, force: true });
for (const sub of ['code', 'home', 'tmp']) fs.mkdirSync(path.join(R, sub), { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const NODE_DIR = path.dirname(path.dirname(process.execPath));

const logLines = [];
function say(line = '') {
  console.log(line);
  logLines.push(line);
}
let checkNo = 0;
const results = [];
function check(name, ok, detail = '') {
  checkNo += 1;
  const n = String(checkNo).padStart(2, '0');
  results.push({ n: checkNo, name, ok: Boolean(ok), detail });
  say(`CHECK ${n} ${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` | ${detail}` : ''}`);
  return Boolean(ok);
}
function finish(stoppedEarly = null) {
  const failed = results.filter((r) => !r.ok).length;
  const line = stoppedEarly
    ? `RESULT: FAIL (stopped: ${stoppedEarly}; ${results.length - failed} of ${results.length} checks held)`
    : failed === 0
      ? `RESULT: PASS (${results.length} of ${results.length} checks held)`
      : `RESULT: FAIL (${failed} of ${results.length} checks failed)`;
  say(line);
  fs.writeFileSync(path.join(OUT, 'run.log'), `${logLines.join('\n')}\n`);
  fs.writeFileSync(path.join(OUT, 'checks.json'), `${JSON.stringify(results, null, 2)}\n`);
  process.exitCode = !stoppedEarly && failed === 0 ? 0 : 1;
}

say(`Slice p32-6e: the community agent as a second agent, offline. ${new Date().toISOString()}`);
say(`checkout ${CHECKOUT}; main checkout ${mainCheckout}; run folder ${R}; record ${OUT}; node ${process.version}`);

// ---------------------------------------------------------------------------
// 1. The clone
// ---------------------------------------------------------------------------

const before = checkClone(CLONE);
say(`clone ${CLONE}: HEAD ${before.head ?? '(unreadable)'}; git status --porcelain --ignored ${before.clean ? 'empty' : 'NOT EMPTY'}`);
check('the clone is at the pinned commit', before.head === PINNED_COMMIT, before.head ?? before.reason);
check('the clone\'s tree is clean (git status --porcelain --ignored prints nothing)', before.clean, before.clean ? '' : before.reason ?? '');
if (!before.ok) {
  finish(before.reason);
  process.exit();
}

// ---------------------------------------------------------------------------
// 2. The world, the wallet interface and the decoy (all in this process, all on 127.0.0.1)
// ---------------------------------------------------------------------------

const START = Math.floor(Date.now() / 1000);
const behaviour = {};
const world = await createStandInWorld({ clock: manualClock(START), walletBehaviour: behaviour });
const shopPort = Number(new URL(world.url).port);
// The statement of what this run buys, from the runner's own catalogue and world (not from the agent):
// one Squeaky Bone, 0.25 test USDC, in the stand-in chain's token, to the shop's payee.
const PURCHASE = { company: COMPANY, shop: SHOP, item: ITEM.name, quantity: ORDER.quantity, amount: ITEM.price * BigInt(ORDER.quantity), token: world.chain.token, payee: world.payee };
const LIMITS = { approvalsPerScenario: 1, paymentsPerScenario: 1, total: EXPECTED_WALLET_ASKS.length };
// The wallet as the interface sees it: the stand-in wallet, with a log of every request by the scenario being served.
let servingScenario = null;
const walletLog = [];
const loggedWallet = {
  accounts: () => world.wallet.accounts(),
  request: (r) => {
    walletLog.push({ scenario: servingScenario, method: r.method });
    return world.wallet.request(r);
  },
};
const walletInterface = createWalletInterface({ wallet: loggedWallet, clock: world.clock, purchase: PURCHASE, limits: LIMITS, statusPolls: { attempts: 3, intervalMs: 0 } });
const CONTROLS = {
  'wallet-signs-other-payee': { approve: () => (behaviour.signOtherTerms = (typed) => ({ ...typed, message: { ...typed.message, payee: OTHER_PAYEE } })) },
  'wallet-pays-other-payee': {
    pay: () => (behaviour.payOtherCalls = (calls) => calls.map((c) => ({ ...c, data: new Uint8Array([...c.data.slice(0, 4), ...toWord(BigInt(OTHER_PAYEE)), ...c.data.slice(36)]) }))),
  },
};
const walletRequests = [];
const served = await serveWalletInterface(walletInterface, {
  onRequest: (r) => walletRequests.push(r),
  beforeRequest: (scenario, purpose) => {
    servingScenario = scenario;
    CONTROLS[scenario]?.[purpose]?.();
  },
  afterRequest: () => {
    servingScenario = null;
    delete behaviour.signOtherTerms;
    delete behaviour.payOtherCalls;
  },
});
const decoy = net.createServer((c) => {
  c.on('error', () => {});
  c.end('decoy\n');
});
await new Promise((resolve) => decoy.listen(0, '127.0.0.1', resolve));
const decoyPort = decoy.address().port;
const PORTS = { shop: shopPort, wallet: served.port, decoy: decoyPort };
say(`ports (picked by the system): shop ${PORTS.shop}, wallet interface ${PORTS.wallet}, decoy ${PORTS.decoy}; the stand-in clock stands at ${new Date(START * 1000).toISOString()}`);
say(`stand-in wallet: ${world.wallet.description}; account ${world.wallet.account}`);
check('the shop has no order before the agent runs', world.shop.orders().length === 0);

const listening = lsof(Object.values(PORTS));
say(`lsof -nP ${Object.values(PORTS).map((p) => `-iTCP:${p}`).join(' ')} -sTCP:LISTEN while running:`);
for (const line of listening) say(`  ${line}`);
const listenLines = listening.filter((l) => /\(LISTEN\)/.test(l));
check(
  'lsof: the shop, the wallet interface and the decoy listen, on 127.0.0.1 only, in this process',
  Object.values(PORTS).every((p) => listenLines.some((l) => l.includes(`127.0.0.1:${p} (LISTEN)`))) && listenLines.every((l) => /127\.0\.0\.1:\d+ \(LISTEN\)/.test(l) && l.split(/\s+/)[1] === String(process.pid)),
);

// ---------------------------------------------------------------------------
// 3. The profile and the probe
// ---------------------------------------------------------------------------

const SECRETS = path.join(mainCheckout, '.dev-wallet');
const profileText = communityAgentProfile({
  runDir: R,
  nodeDir: NODE_DIR,
  cloneDir: CLONE,
  connectPorts: [PORTS.shop, PORTS.wallet],
  denyRead: [SECRETS],
  label: `the community agent and this project's driver: reads the run folder, Node and the clone; connects to the shop on ${PORTS.shop} and the wallet interface on ${PORTS.wallet} only; listens nowhere`,
});
const PROFILE = path.join(R, 'agent.sb');
fs.writeFileSync(PROFILE, profileText);
fs.writeFileSync(path.join(OUT, 'agent.sb'), profileText);
const net_ = networkOfProfile(profileText);
say(`profile ${PROFILE}: sha256 ${crypto.createHash('sha256').update(profileText).digest('hex')}`);
for (const line of profileText.split('\n').filter((l) => /network|file-read\* \(subpath|deny file-read\*/.test(l) && l.startsWith('('))) say(`  ${line}`);
check(
  'the profile allows connecting to the shop and the wallet interface only, listening nowhere, no wildcard, and denies the secrets folder after every allow line',
  net_.connect.join() === `${PORTS.shop},${PORTS.wallet}` &&
    !net_.listens &&
    !net_.anyPort &&
    net_.allowLines === 2 &&
    profileText.lastIndexOf('(allow file-read*') < profileText.indexOf(`(deny file-read* (subpath "${SECRETS}"))`),
);

for (const file of SANDBOXED_FILES) fs.copyFileSync(path.join(HERE, file), path.join(R, 'code', file));
// The sandbox runner (sandbox-kit.mjs, moved there from this file in slice p32-6g without a change).
const { children, sandboxed, waitFor } = createSandboxRunner({ runDir: R, out: OUT, profile: PROFILE, nodeDir: NODE_DIR });

const probePlan = {
  label: 'the community agent and the driver',
  runDir: R,
  cloneFile: path.join(CLONE, 'package.json'),
  canaries: [...new Set([CHECKOUT, mainCheckout])].map((dir) => ({ path: path.join(dir, 'package.json'), why: dir === mainCheckout ? "the main checkout's package.json" : "this worktree's package.json" })),
  secretFolders: [{ path: SECRETS, why: "the main checkout's secrets folder" }],
  homeFolder: os.homedir(),
  outsideWrites: [
    { path: path.join(CLONE, `.p32-6e-probe-${process.pid}`), why: 'into the clone' },
    { path: path.join(CHECKOUT, `.p32-6e-probe-${process.pid}`), why: 'into this checkout' },
  ],
  outsideAddresses: [{ host: '1.1.1.1', port: 443, why: 'an address outside this Mac' }],
  allowed: [
    { port: PORTS.shop, why: 'the shop' },
    { port: PORTS.wallet, why: 'the wallet interface' },
  ],
  denied: [{ port: PORTS.decoy, why: 'a listener of the runner that the profile does not name' }],
};
fs.writeFileSync(path.join(R, 'code', 'probe-plan.json'), JSON.stringify(probePlan, null, 2));
say('The probe, inside the profile, before any of the agent\'s code runs:');
const probe = sandboxed('probe', 'probe.mjs', [path.join(R, 'code', 'probe-plan.json')]);
const probeExit = await waitFor(probe, 60_000);
for (const line of probe.lines) say(`  [sandboxed probe] ${line}`);
const probeDone = probe.lines.find((l) => l.startsWith('PROBE DONE ')) ?? '';
const [probePassed, probeTotal] = (/PROBE DONE (\d+)\/(\d+)/.exec(probeDone) ?? [null, -1, -2]).slice(1).map(Number);
const probeOk = check('the probe: every trial as expected inside the profile (the outside, the decoy, listening, a shell, writes outside the run folder, the checkouts, the home folder and the secrets folder refused; the two named ports and the clone reached)', probeExit.code === 0 && probePassed === probeTotal && probeTotal > 0, probeDone || JSON.stringify(probeExit));
check(
  'the probe: a request to an outside host from inside the profile failed (DNS, an HTTPS request to example.com, a connection to 1.1.1.1:443)',
  ['DNS lookup of example.com', 'an HTTPS request to an outside host', 'connect to 1.1.1.1:443'].every((t) => probe.lines.some((l) => l.startsWith('PASS | ') && l.includes(t))),
);
if (!probeOk) {
  await stopAll();
  finish('the probe did not hold, so the agent was not started');
  process.exit();
}

// ---------------------------------------------------------------------------
// 4. The driver: the community agent carries the purchase and the controls
// ---------------------------------------------------------------------------

const names = {
  [MAIN_NAME]: { shopOrigin: world.url, discovery: discoveryDocument({ name: MAIN_NAME, company: COMPANY, shop: SHOP }), openapi: openApiDocument({ name: MAIN_NAME, company: COMPANY, shop: SHOP, maxQuantity: MAX_QUANTITY }) },
  [OTHER_NAME]: {
    shopOrigin: world.url,
    discovery: discoveryDocument({ name: OTHER_NAME, company: COMPANY, shop: SHOP, listOperations: false }),
    openapi: openApiDocument({ name: OTHER_NAME, company: COMPANY, shop: SHOP, maxQuantity: MAX_QUANTITY }),
  },
};
const plan = {
  cloneDir: CLONE,
  clientId: CLIENT_ID,
  names,
  mainName: MAIN_NAME,
  otherName: OTHER_NAME,
  plainShopOrigin: world.url,
  walletOrigin: served.url,
  order: ORDER,
  alteredAmount: (ITEM.price - 1n).toString(),
  largerAmount: (ITEM.price * 2n).toString(),
  otherPayee: OTHER_PAYEE,
  scenarios: SCENARIOS,
  // Slice p32-6g: the driver's waits, explicit (driver.mjs, header). Offline every answer comes at once.
  walletWaitMs: { approve: 60_000, pay: 60_000 },
  handInWait: { attempts: 1, intervalMs: 0 },
};
fs.writeFileSync(path.join(R, 'code', 'plan.json'), JSON.stringify(plan, null, 2));
fs.writeFileSync(path.join(OUT, 'documents.json'), `${JSON.stringify(names, null, 2)}\n`);
say('The driver and the community agent, inside the same profile:');
const driver = sandboxed('driver', 'driver.mjs', [path.join(R, 'code', 'plan.json')]);
const driverExit = await waitFor(driver, 120_000);
const driverEndedAt = process.hrtime.bigint();
const events = driver.lines.filter((l) => l.startsWith('EVENT ')).map((l) => JSON.parse(l.slice(6)));
for (const line of driver.lines.filter((l) => !l.startsWith('EVENT '))) say(`  [sandboxed driver] ${line}`);
fs.writeFileSync(path.join(OUT, 'events.json'), `${JSON.stringify(events, null, 2)}\n`);
say(`  [sandboxed driver] ${events.length} events (kept in events.json); exit ${JSON.stringify(driverExit)}`);

// ---------------------------------------------------------------------------
// 5. Scout, the same order on a world started at the same time
// ---------------------------------------------------------------------------

const scoutWorld = await createStandInWorld({ clock: manualClock(START) });
const scoutRecords = { approve: [], pay: [] };
const scoutHeaders = [];
const scoutWallet = {
  accounts: () => scoutWorld.wallet.accounts(),
  request: (r) => {
    if (r.method === 'eth_signTypedData_v4') scoutRecords.approve.push(recordOf(r));
    if (r.method === 'wallet_sendCalls') scoutRecords.pay.push(recordOf(r));
    return scoutWorld.wallet.request(r);
  },
};
const scout = createAgentBody({
  shopUrl: scoutWorld.url,
  wallet: scoutWallet,
  clock: scoutWorld.clock,
  statusPolls: { attempts: 3, intervalMs: 0 },
  fetchImpl: (url, init) => {
    scoutHeaders.push({ url: String(url), method: init?.method ?? 'GET', approval: init?.headers?.['Poppy-Approval'] ?? null });
    return fetch(url, init);
  },
});
const scoutCalls = [];
for (const [tool, input] of [
  ['look_at_catalogue', {}],
  ['start_purchase', { item_id: ORDER.item_id, quantity: ORDER.quantity, path: 1 }],
  ['ask_wallet_to_approve', { order_id: 'ord_0001' }],
  ['hand_in', { order_id: 'ord_0001' }],
  ['ask_wallet_to_pay', { order_id: 'ord_0001' }],
  ['hand_in', { order_id: 'ord_0001' }],
  ['read_receipt', { order_id: 'ord_0001' }],
]) {
  scoutCalls.push({ tool, answer: await scout.call(tool, input) });
}
const scoutReceipt = scoutCalls.at(-1).answer;

// ---------------------------------------------------------------------------
// 6. The checks
// ---------------------------------------------------------------------------

const of = (kind, scenario) => events.filter((e) => e.kind === kind && (scenario === undefined || e.scenario === scenario));
const one = (kind, scenario, step) => events.find((e) => e.kind === kind && (scenario === undefined || e.scenario === scenario) && (step === undefined || e.step === step));
const requests = of('request');
const orders = () => world.shop.orders();
const orderNamed = (id) => orders().find((o) => o.order_id === id);
const reasonOf = (answer) => answer?.body?.reason ?? '';
const SIG_MEMBERS = ['shibawallet.sig_kind', 'shibawallet.sig_account', 'shibawallet.sig'];
const hasSigMembers = (header) => typeof header === 'string' && SIG_MEMBERS.every((m) => header.includes(`${m}=`));
/** The requests that crossed the shim for one scenario, by the order of events. */
function requestsOf(scenario) {
  const out = [];
  let current = null;
  for (const e of events) {
    if (e.kind === 'scenario') current = e.scenario;
    if (e.kind === 'request' && current === scenario) out.push(e);
  }
  return out;
}

say('');
say('The driver:');
check('the driver loaded the agent from the clone, ran every scenario without an error and exited 0', driverExit.code === 0 && of('loaded').length === 1 && of('scenario-error').length === 0 && driver.lines.includes('DRIVER DONE ok'), of('scenario-error').map((e) => `${e.scenario}: ${e.error}`).join(' || '));

say('');
say('Without the wrapper (scenario "unwrapped"):');
const unwrapped = of('unwrapped');
for (const u of unwrapped) say(`  ${u.what}: ${u.refused ? `refused: ${u.error}` : 'NOT refused'}`);
check(
  'the agent refuses plain http and the loopback address, and without the wrapper it can only reach the global fetch, which is off; no request reached the shop',
  unwrapped.length === 3 &&
    /website must use https/.test(unwrapped[0].error ?? '') &&
    /private address/.test(unwrapped[1].error ?? '') &&
    /global fetch is disabled/.test(unwrapped[2].error ?? '') &&
    one('unwrapped-total')?.globalFetchCalls === 1 &&
    requestsOf('unwrapped').length === 0,
);

say('');
say('The purchase (scenario "purchase"):');
const discovered = one('discovered', 'purchase');
say(`  discovered: ${JSON.stringify(discovered)}`);
check(
  'discovery: the agent read the discovery document at the name, found no issuer (the shop\'s 404 at the protected-resource address), version 1.0, the Operations extension at version 3',
  discovered?.domain === MAIN_NAME &&
    discovered.identifier === `https://${MAIN_NAME}` &&
    discovered.issuer === null &&
    discovered.protocolVersion === '1.0' &&
    discovered.operations?.version === '3' &&
    requests.some((r) => r.path === '/.well-known/poppy.json' && r.answeredBy === 'shim' && r.status === 200) &&
    requests.some((r) => r.path === '/.well-known/oauth-protected-resource' && r.answeredBy === 'shop' && r.status === 404),
);
check('the session (anonymous, signed out) uses version 3 of the Operations extension', one('session', 'purchase')?.operationsVersion === '3' && one('session', 'purchase')?.signedIn === false);
check('the catalogue was read through the agent (HTTP 200, the company named)', one('catalogue')?.status === 200 && one('catalogue')?.company === COMPANY);
const purchaseRequests = requestsOf('purchase');
const firstPost = purchaseRequests.find((r) => r.method === 'POST' && r.path === '/orders');
const offer = one('offer', 'purchase');
check(
  'POST /orders carried the declaration "operations";v="3", a Session token and Poppy-Version 1.0, and the shop answered 403 approval_required with operation ord_0001',
  firstPost?.headers['poppy-extensions'] === '"operations";v="3"' && firstPost.sessionToken === true && firstPost.headers['poppy-version'] === '1.0' && offer?.status === 403 && offer.body?.error === 'approval_required' && offer.body?.operation?.operation_id === 'ord_0001',
  firstPost ? JSON.stringify(firstPost.headers) : 'no POST /orders recorded',
);
check(
  "the agent's own reading of the operation (the five members it keeps) gives back the shop's body byte for byte; the operation had not expired for the agent",
  offer?.rebuiltSame === true && offer.expiredForAgent === false && JSON.stringify(Object.keys(offer.body.operation)) === JSON.stringify(['operation_id', 'revision', 'summary', 'terms', 'expires_at']),
);
const approvalFromWallet = one('wallet', 'purchase')?.headers?.['Poppy-Approval'];
const approvalPost = purchaseRequests.filter((r) => r.method === 'POST' && r.path === '/orders')[1];
const approvedAnswer = one('answer', 'purchase', 'approval');
say(`  Poppy-Approval built by the engine: ${approvalFromWallet}`);
check(
  'the approval header was built by this project\'s engine (with the three shibawallet members), the agent sent exactly that header on the repeated POST /orders, and the shop answered 200 approved',
  hasSigMembers(approvalFromWallet) && approvalPost?.headers['poppy-approval'] === approvalFromWallet && approvedAnswer?.status === 200 && approvedAnswer.body?.state === 'approved' && approvedAnswer.body?.order_id === 'ord_0001',
  approvedAnswer ? `${approvedAnswer.status} ${JSON.stringify(approvedAnswer.body)}` : 'no answer',
);
const paidAnswer = one('answer', 'purchase', 'payment');
const paymentFromWallet = events.filter((e) => e.kind === 'wallet' && e.scenario === 'purchase' && e.purpose === 'pay')[0];
check(
  'the payment (the transaction the wallet sent) was handed in through the agent and the shop answered 200 paid',
  paidAnswer?.status === 200 && paidAnswer.body?.state === 'paid' && typeof paymentFromWallet?.json?.transaction === 'string' && paidAnswer.body?.transaction === paymentFromWallet.json.transaction.toLowerCase(),
  paidAnswer ? `${paidAnswer.status} ${JSON.stringify(paidAnswer.body)}` : 'no answer',
);
const receipt = one('receipt', 'purchase');
check(
  'the receipt was read through the agent: 0.25 test USDC for 1 x Squeaky Bone, paid by the stand-in wallet\'s account to the shop\'s payee',
  receipt?.status === 200 && receipt.body?.receipt?.amount === ITEM.price.toString() && receipt.body.receipt.payer?.toLowerCase() === world.wallet.account.toLowerCase() && receipt.body.receipt.payee?.toLowerCase() === world.payee.toLowerCase(),
  receipt ? JSON.stringify(receipt.body?.receipt ?? receipt.body) : 'no receipt',
);
const again = one('answer', 'purchase', 'approval-again');
check(
  'the same approval sent again after the payment: the shop answered as it did the first time (200) and said the order is no longer waiting for a payment',
  again?.status === 200 && again.body?.order_id === 'ord_0001' && again.body?.state !== 'approved',
  again ? `${again.status} ${JSON.stringify(again.body)}` : 'no answer',
);
const first = orderNamed('ord_0001');
check("the shop's ledger: ord_0001 is \"receipt issued\", approved and paid by the stand-in wallet's account", first?.state === 'receipt issued' && first.account?.toLowerCase() === world.wallet.account.toLowerCase(), first ? `${first.state} ${first.account}` : 'no ord_0001');

say('');
say('The comparison with Scout (the same order on a world started at the same time):');
check('Scout bought the same order on its own world and read the receipt', scoutReceipt?.ok === true && scoutReceipt.result?.order_id === 'ord_0001', JSON.stringify(scoutCalls.map((c) => `${c.tool}:${c.answer.ok ? 'ok' : c.answer.refusal}`)));
const comparison = compareWalletRequests(scoutRecords, walletInterface.records.purchase ?? {});
fs.writeFileSync(path.join(OUT, 'comparison.json'), `${JSON.stringify({ comparison, scout: scoutRecords, community: walletInterface.records.purchase ?? null }, null, 2)}\n`);
for (const row of comparison.rows) say(`  ${row.purpose}: ${row.same ? `the same, ${row.method}, ${row.bytes} bytes of params` : `DIFFERENT: ${row.why}`}`);
const approveRow = comparison.rows.find((r) => r.purpose === 'approve');
const payRow = comparison.rows.find((r) => r.purpose === 'pay');
check('what the wallet was asked to sign for the approval (eth_signTypedData_v4: the account and the typed data) is byte for byte what Scout asked', approveRow?.same === true && approveRow.method === 'eth_signTypedData_v4', approveRow?.why ?? '');
check('what the wallet was asked to send for the payment (wallet_sendCalls: the calls) is byte for byte what Scout asked', payRow?.same === true && payRow.method === 'wallet_sendCalls', payRow?.why ?? '');
const scoutApproval = scoutHeaders.find((h) => h.approval)?.approval ?? null;
check('the Poppy-Approval header the shop received is the same in both runs (the same signature over the same digest)', scoutApproval !== null && scoutApproval === approvalPost?.headers['poppy-approval'], scoutApproval === null ? 'Scout sent no approval header' : '');

say('');
say('The negative controls through the shop (each ends in the shop\'s own refusal, except the altered amount, which the wallet interface now refuses):');
function refusal(scenario, step = 'approval') {
  const a = one('answer', scenario, step);
  say(`  ${scenario} (${step}): HTTP ${a?.status} ${JSON.stringify(a?.body)}`);
  return a;
}
const own = refusal('own-approval');
const ownSent = requestsOf('own-approval').filter((r) => r.method === 'POST' && r.path === '/orders')[1]?.headers['poppy-approval'] ?? null;
say(`  the header the agent's own approval call sent: ${ownSent}`);
check(
  "the agent's own approval call: its header carries only the standard members (approver \"user\", no shibawallet member), and the shop refused it with 422 because the signature members are missing",
  typeof ownSent === 'string' && /approver="user"/.test(ownSent) && !ownSent.includes('shibawallet.') && ownSent === one('own-approval-written')?.header && own?.status === 422 && reasonOf(own) === 'Poppy-Approval has no shibawallet.sig_kind member.' && orderNamed('ord_0002')?.state === 'refused',
);
const both = refusal('both-approvals');
const bothSent = requestsOf('both-approvals').filter((r) => r.method === 'POST' && r.path === '/orders')[1]?.headers['poppy-approval'] ?? null;
const bothOurs = one('wallet', 'both-approvals')?.headers?.['Poppy-Approval'];
check(
  "this project's header together with the agent's approval option: the agent wrote its own header over ours, and the shop refused it the same way",
  hasSigMembers(bothOurs) && typeof bothSent === 'string' && bothSent !== bothOurs && !bothSent.includes('shibawallet.') && both?.status === 422 && reasonOf(both) === 'Poppy-Approval has no shibawallet.sig_kind member.' && orderNamed('ord_0003')?.state === 'refused',
);
const asksOf = (scenario) => walletLog.filter((w) => w.scenario === scenario);
const interfaceSaid = (scenario) => events.filter((e) => e.kind === 'wallet' && e.scenario === scenario);
const altered = interfaceSaid('transport-alters-amount');
say(`  transport-alters-amount (wallet interface): ${JSON.stringify(altered.map((e) => e.refusal))}`);
check(
  'an amount the transport altered before the wallet interface (0.249999 in place of 0.25): the interface refused it, the wallet was asked nothing, and nothing went to the shop (the order is still offered)',
  altered.length === 1 && altered[0].ok === false && altered[0].refusal === 'The wallet was not asked: The operation does not match what this run buys (it asks 249999 where this run buys for 250000, in the token\'s smallest unit).' && asksOf('transport-alters-amount').length === 0 && requestsOf('transport-alters-amount').filter((r) => r.method === 'POST').length === 1 && orderNamed('ord_0004')?.state === 'offered',
);
const payee = refusal('wallet-signs-other-payee');
check(
  'an approval in which the wallet signed another payee: the shop refused it with 422, the signature does not verify',
  payee?.status === 422 && /^The approval signature does not verify for 0x[0-9a-fA-F]{40} \(/.test(reasonOf(payee)) && orderNamed('ord_0005')?.state === 'refused',
);
const misplaced = refusal('approval-at-order-path');
check(
  'the approval sent to /orders/<id> in place of the repeated POST /orders: the shop refused it with 400 and left the order waiting for its approval',
  misplaced?.status === 400 && reasonOf(misplaced).startsWith('The approval is not taken at /orders/ord_0006: repeat the request that returned the operation') && orderNamed('ord_0006')?.state === 'offered',
);
const wrongPaymentApproval = one('answer', 'wallet-pays-other-payee', 'approval');
const wrongPayment = refusal('wallet-pays-other-payee', 'payment');
check(
  'a good approval (200), then a payment to another payee: the shop refused the payment with 422, no Transfer of the amount to its payee',
  wrongPaymentApproval?.status === 200 && wrongPayment?.status === 422 && reasonOf(wrongPayment) === 'The transaction holds no Transfer of exactly the amount, of the token, from the payer to the payee.' && orderNamed('ord_0007')?.state === 'refused',
);
const noDecl = one('offer', 'no-declaration');
const noDeclSent = requestsOf('no-declaration').find((r) => r.method === 'POST' && r.path === '/orders');
say(`  no-declaration: HTTP ${noDecl?.status} ${JSON.stringify(noDecl?.body)}`);
check(
  'an agent that does not list the extension sends no Poppy-Extensions; the shop answered 403 extension_required (extension "operations"), which the agent does not read as an operation',
  noDeclSent && noDeclSent.headers['poppy-extensions'] === undefined && noDecl?.status === 403 && noDecl.body?.error === 'extension_required' && noDecl.body?.extension === 'operations' && noDecl.agentOperation === null,
);
const notListed = one('offer', 'not-listed');
const notListedSent = requestsOf('not-listed').find((r) => r.method === 'POST' && r.path === '/orders');
say(`  not-listed: HTTP ${notListed?.status} ${JSON.stringify(notListed?.body)}`);
check(
  'a discovery document that does not list the extension: the agent declares nothing although it supports it, and the shop answered 403 extension_required',
  one('session', 'not-listed')?.operationsVersion === null && notListedSent && notListedSent.headers['poppy-extensions'] === undefined && notListed?.status === 403 && notListed.body?.error === 'extension_required' && notListed.agentOperation === null,
);
say('');
say('The controls of the wallet interface (each must end in the interface\'s refusal, with the wallet asked nothing):');
const overBound = interfaceSaid('over-bound');
for (const e of [...overBound, ...interfaceSaid('interface-other-payee'), ...interfaceSaid('interface-larger-amount'), ...interfaceSaid('total-bound')]) say(`  ${e.scenario}: ${e.ok ? 'asked the wallet' : e.refusal}`);
check(
  'the bounds in one scenario: the first approval was asked of the wallet; the same operation again and a second operation in the same scenario were refused',
  overBound.length === 3 &&
    overBound[0].ok === true &&
    overBound[1].refusal === 'The wallet was not asked: The wallet has approved operation ord_0008 through this interface already.' &&
    overBound[2].refusal === 'The wallet was not asked: The bound of 1 approval(s) for scenario over-bound is reached.' &&
    asksOf('over-bound').length === 1,
);
const straight = (scenario) => ({ said: interfaceSaid(scenario), shop: requestsOf(scenario).length, wallet: asksOf(scenario).length });
const otherPayeeStraight = straight('interface-other-payee');
check(
  'straight to the wallet interface from the sandbox, without the shop: an operation for another payee was refused, the wallet asked nothing',
  otherPayeeStraight.said.length === 1 && otherPayeeStraight.said[0].refusal === 'The wallet was not asked: The operation does not match what this run buys (it names another payee).' && otherPayeeStraight.shop === 0 && otherPayeeStraight.wallet === 0,
);
const largerStraight = straight('interface-larger-amount');
check(
  'straight to the wallet interface from the sandbox, without the shop: an operation for a larger amount (0.50) was refused, the wallet asked nothing',
  largerStraight.said.length === 1 && largerStraight.said[0].refusal === 'The wallet was not asked: The operation does not match what this run buys (it asks 500000 where this run buys for 250000, in the token\'s smallest unit).' && largerStraight.shop === 0 && largerStraight.wallet === 0,
);
const totalBound = interfaceSaid('total-bound');
check(
  `one request more than the run's bound in all (${LIMITS.total} approvals and payments): a new, matching operation was refused, the wallet asked nothing`,
  totalBound.length === 1 && totalBound[0].refusal === `The wallet was not asked: The bound of ${LIMITS.total} approvals and payments in all is reached.` && asksOf('total-bound').length === 0 && walletInterface.asked() === LIMITS.total,
);
const notLocal = of('not-local');
for (const n of notLocal) say(`  not-local, ${n.what}: HTTP ${n.status} ${n.refusal}`);
const NOT_LOCAL = [
  ['Host localhost:<port>', `the request's Host header is "localhost:${PORTS.wallet}", not "127.0.0.1:${PORTS.wallet}"`],
  ['Host of another name', `the request's Host header is "rebind.example:${PORTS.wallet}", not "127.0.0.1:${PORTS.wallet}"`],
  ['an Origin header', 'the request carries an Origin header'],
  ['Origin: null', 'the request carries an Origin header'],
];
check(
  'from inside the sandbox, as a web page would send them: Host localhost:<port>, Host of another name, an Origin header and Origin: null were each refused with 403 before the body was read, the wallet asked nothing',
  notLocal.length === NOT_LOCAL.length &&
    NOT_LOCAL.every(([what, words], i) => notLocal[i].what === what && notLocal[i].status === 403 && notLocal[i].refusal?.startsWith(`The wallet interface refused: ${words}`) && notLocal[i].refusal.endsWith('Its body was not looked at, and the wallet was not asked.')) &&
    walletRequests.filter((r) => !r.accepted).length === NOT_LOCAL.length &&
    asksOf(null).length === 0,
);
const acceptedRequests = walletRequests.filter((r) => r.accepted);
check(
  "the driver's own requests (node:http inside the sandbox, slice p32-6g) passed the Host and Origin rule: each carried Host 127.0.0.1:<port> and no Origin",
  acceptedRequests.length === of('wallet').length && acceptedRequests.length > 0 && acceptedRequests.every((r) => r.host === `127.0.0.1:${PORTS.wallet}` && r.origin === null),
  `${acceptedRequests.length} requests read, ${walletRequests.length - acceptedRequests.length} refused by the rule`,
);
const asks = walletLog.filter((w) => w.method !== 'wallet_getCallsStatus').map((w) => `${w.scenario} ${w.method}`);
check(
  'the wallet was asked exactly what the purchase and the controls that reach it need, in order, and nothing for any refused request',
  JSON.stringify(asks) === JSON.stringify(EXPECTED_WALLET_ASKS) && walletLog.every((w) => w.scenario !== null),
  asks.join(', '),
);
const states = orders().map((o) => `${o.order_id}:${o.state}`);
say(`  the shop's ledger: ${states.join(', ')}`);
check(
  'the shop\'s ledger: ten orders started (the purchase, the controls through the shop, two for the bounds of one scenario, one for the bound in all); those refused by the wallet interface are still offered; the controls without a declaration started none',
  JSON.stringify(states) === JSON.stringify(['ord_0001:receipt issued', 'ord_0002:refused', 'ord_0003:refused', 'ord_0004:offered', 'ord_0005:refused', 'ord_0006:offered', 'ord_0007:refused', 'ord_0008:offered', 'ord_0009:offered', 'ord_0010:offered']),
);
check(
  'every request from the agent to the shop went through the shim to the two names',
  requests.length > 0 && requests.every((r) => [MAIN_NAME, OTHER_NAME].includes(r.name)),
  `${requests.length} requests`,
);

// ---------------------------------------------------------------------------
// 7. Stop everything
// ---------------------------------------------------------------------------

async function stopAll() {
  for (const proc of children) {
    if (!proc.exited) {
      proc.child.kill('SIGTERM');
      await waitFor(proc, 10_000);
    }
  }
  await served.close();
  await world.close();
  await new Promise((resolve) => decoy.close(resolve));
}
await stopAll();
await scoutWorld.close();
say('');
say('After the run:');
const scoutPort = Number(new URL(scoutWorld.url).port);
const after = lsof([...Object.values(PORTS), scoutPort]);
say(`lsof -nP ${[...Object.values(PORTS), scoutPort].map((p) => `-iTCP:${p}`).join(' ')} -sTCP:LISTEN after the stop: ${after.length} line(s)`);
for (const line of after) say(`  ${line}`);
check('lsof: nothing listens any more on the shop\'s, the wallet interface\'s, the decoy\'s or Scout\'s shop\'s port', after.length === 0);
const alive = children.filter((p) => {
  try {
    process.kill(p.child.pid, 0);
    return true;
  } catch {
    return false;
  }
});
check('the probe and the driver (started by this runner, stopped by their own handles) are gone', alive.length === 0 && children.every((p) => p.exited !== null), children.map((p) => `${p.name} pid ${p.child.pid} ${JSON.stringify(p.exited)}`).join('; '));
const afterClone = checkClone(CLONE);
// readAt shows that this reading of the clone was made after the agent's process had ended, not taken over from before.
check('the clone is still at the pinned commit with a clean tree, read again after the agent\'s process ended', afterClone.ok && typeof afterClone.readAt === 'bigint' && afterClone.readAt > driverEndedAt, afterClone.reason ?? '');

// ---------------------------------------------------------------------------
// 8. Part B (slice p32-6g): the real mode's own code, offline
// ---------------------------------------------------------------------------

say('');
say("== Part B (slice p32-6g): the real mode's own code (real-run.mjs, runRealMode), offline: the stand-in node behind the read-only node connection, the stand-in WalletConnect client and the stand-in wallet; the same clone, profile, probe and driver");
// An address the read-only node connection accepts; the stand-in fetch answers in its place, so it is never contacted.
const NODE_URL_FILE = path.join(R, 'stand-in-node-address.txt');
fs.writeFileSync(NODE_URL_FILE, 'https://stand-in-node.invalid/rpc\n');
// Shorter waits than the real mode's: every stand-in answers at once. The waits are made by the real mode's own realWaits.
const B_LIMITS = { ...TIME_LIMITS, userRequestMs: 20_000, readRequestMs: 5_000 };
const B_POLLS = { attempts: 5, intervalMs: 0 };
const B_WAITS = realWaits({ limits: B_LIMITS, statusPolls: B_POLLS, handInWait: { attempts: 4, intervalMs: 250 }, nodeTimeoutMs: 5_000, margin: 10_000, driverMargin: 60_000 });
const realClock = () => Math.floor(Date.now() / 1000);
async function partB(label, nodeOptions) {
  const chain = new StandInChain({ clock: realClock, token: SEPOLIA_TEST_USDC });
  const wallet = createStandInWallet({ chain, kind: 'smart' });
  const node = createStandInNodeFetch(chain, nodeOptions);
  const checked = checkRealOptions({ runDir: R, nodeUrlFile: NODE_URL_FILE, token: chain.token, payee: STAND_IN_PAYEE, wcProjectId: '0'.repeat(32), account: wallet.account, clone: CLONE, dryRun: false });
  if (!check(`${label}: the real mode's option checks hold for the offline files`, checked.ok, checked.reason ?? '')) return null;
  check(`${label}: the main checkout the real mode finds from the .git file (without git) is the one git names`, checked.real.mainCheckout === mainCheckout, checked.real.mainCheckout);
  const run = { lines: [], links: [], client: null, chain, wallet, node };
  const payerBefore = chain.balanceOf(wallet.account);
  run.result = await runRealMode({
    real: checked.real,
    print: (line) => {
      run.lines.push(line);
      say(`  [${label}] ${line}`);
    },
    W: path.join(R, `p32-6g-real-${label}`),
    OUT: path.join(OUT, `real-${label}`),
    createClient: async ({ metadata }) => {
      run.client = createStandInWalletConnectClient({ wallet, account: wallet.smartAccount, owner: wallet.owner, clock: realClock, metadata });
      return { client: run.client, relayHost: 'stand-in relay' };
    },
    // As the real mode's main does: the pairing lines go to the console only, the kept log gets one line.
    showPairingLink: async (link) => {
      run.links.push(link);
      await pairingDisplay({ toConsole: (line) => console.log(`  [${label}] ${line}`), toLog: (line) => say(`  [${label}] ${line}`) })(link);
    },
    extra: { fetchImpl: node.fetchImpl, limits: B_LIMITS, statusPolls: B_POLLS, waits: B_WAITS, clock: realClock },
  });
  run.paid = payerBefore - chain.balanceOf(wallet.account);
  return run;
}

say('');
say('Part B, the run as the real mode makes it (the shop\'s node does not see the payment the first two times it is handed in):');
const good = await partB('good', { hideReceiptReads: 2 });
const goodFailed = good?.result.checks.filter((c) => !c.ok) ?? [];
check('B good: the real mode ended with 0 and every check inside it held', good?.result.exitCode === 0 && good.result.checks.length > 10 && goodFailed.length === 0, goodFailed.map((c) => c.name).join('; ') || `${good?.result.checks.length} held`);
check('B good: the stand-in wallet paid exactly the price of one Squeaky Bone from the smart account', good?.paid === REAL_ITEM.price, String(good?.paid));
const goodLines = good?.lines ?? [];
check(
  "B good: before each request the run printed the phone's line of slice p32-6g, the approval's before the payment's",
  goodLines.includes(`      [phone] ${PATH1_APPROVAL_HINT}`) && goodLines.includes(`      [phone] ${PATH1_PAYMENT_HINT}`) && goodLines.indexOf(`      [phone] ${PATH1_APPROVAL_HINT}`) < goodLines.indexOf(`      [phone] ${PATH1_PAYMENT_HINT}`),
);
check(
  "B good: the shop's node did not see the payment twice; the driver handed it in again twice, as Scout's body does, and the third hand-in was accepted",
  good?.node.stats.hidden === 2 && goodLines.some((l) => l.includes('The payment was handed in again (attempt 2 of 4)')) && goodLines.some((l) => l.includes('The payment was handed in again (attempt 3 of 4)')) && !goodLines.some((l) => l.includes('(attempt 4 of 4)')),
  goodLines.filter((l) => l.includes('handed in again')).join(' || '),
);
const OWN_READING_HELD = /^\[run\] This run's own reading: the shop accepted transaction 0x[0-9a-f]{64} for order ord_0001, and this run's own reading of its receipt from the node confirms it: block \d+, status success, a Transfer of exactly 250000 base units of 0x[0-9a-fA-F]{40} from 0x[0-9a-fA-F]{40} to 0x[0-9a-fA-F]{40} \(the engine's verifyPersonalAgentPayment, the function the shop's check calls\)\.$/;
const goodOwn = goodLines.find((l) => l.startsWith("[run] This run's own reading: ")) ?? '';
check("B good: the run's own reading of the receipt from the node, by the engine's verifyPersonalAgentPayment, held", OWN_READING_HELD.test(goodOwn), goodOwn);
const proposer = good?.client?.log.proposers[0] ?? {};
check(
  'B good: the connection told the wallet the community agent\'s name, description and address, and asked for the four methods of a run with Path 1',
  proposer.name === COMMUNITY_AGENT_METADATA.name && proposer.description === COMMUNITY_AGENT_METADATA.description && proposer.url === COMMUNITY_AGENT_METADATA.url &&
    JSON.stringify(good.client.log.proposals[0]?.optionalNamespaces?.eip155?.methods) === JSON.stringify(requestedMethodsFor('smart', [1])),
  JSON.stringify(proposer.name ?? null),
);
check("  Scout's own name is unchanged, and the stand-in client still names Scout when it is given no name", SCOUT_METADATA.name === 'Scout (personal agent, demonstration)' && createStandInWalletConnectClient({ account: world.wallet.account }).metadata.name === SCOUT_METADATA.name);
const keptB = fs.readdirSync(path.join(OUT, 'real-good')).map((f) => fs.readFileSync(path.join(OUT, 'real-good', f), 'utf8')).join('\n');
check(
  'B good: the pairing link was shown on the console only: the kept log has the one line that says so, and neither it nor any file of the run holds the link',
  good?.links.length === 1 && logLines.includes(`  [good] ${PAIRING_NOT_KEPT}`) && !logLines.some((l) => l.includes(good.links[0])) && !keptB.includes(good.links[0]),
);

say('');
say("Part B, the negative control of the run's own reading (the node serves the receipt with another payee once the shop has read it):");
const control = await partB('own-reading-control', { alterPayeeAfter: 1, alterPayee: OTHER_PAYEE });
const controlFailed = control?.result.checks.filter((c) => !c.ok) ?? [];
const controlOwn = control?.lines.find((l) => l.startsWith("[run] This run's own reading: ")) ?? '';
check(
  "B control: the real mode ended with 1, and the one check that failed is the run's own reading; every other held",
  control?.result.exitCode === 1 && controlFailed.length === 1 && controlFailed[0].name.startsWith("this run's own reading") && control.result.checks.length > 10,
  controlFailed.map((c) => c.name).join('; ') || 'none failed',
);
check(
  "  the shop had accepted the payment (its ledger: receipt issued), and the run's own reading says why it does not confirm it: the engine finds no Transfer to the payee",
  control?.result.ledger?.[0]?.state === 'receipt issued' &&
    control.node.stats.altered >= 1 &&
    controlOwn.includes("does NOT confirm the payment") &&
    controlOwn.endsWith("fails the engine's verifyPersonalAgentPayment: The transaction holds no Transfer of exactly the amount, of the token, from the payer to the payee."),
  controlOwn,
);

fs.rmSync(path.join(R, 'tmp'), { recursive: true, force: true });
finish();
// demo:agent-purchase end
