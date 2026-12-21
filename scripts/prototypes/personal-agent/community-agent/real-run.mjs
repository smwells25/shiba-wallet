// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The REAL mode of slice p32-6g (see README.md in this folder, "The real
// mode"): the Personal Agent Protocol's community agent, unchanged and inside
// the sandbox of slice p32-6e, buys one item from the demonstration's shop on
// Path 1 and is paid for from the real wallet (Shiba Wallet on the phone,
// through WalletConnect), on Ethereum Sepolia.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/prototypes/personal-agent/community-agent/real-run.mjs \
//     --run-dir <folder outside /Users> --node-url-file <file> --token <0x...> --payee <0x...> \
//     --wc-project-id app [--account <0x...>] [--clone <the agent clone>] [--dry-run]
//
// In order, it:
//  1. checks every option without contacting anything or starting a process
//     (real-options.mjs) and prints what it will do; with --dry-run it stops
//     here;
//  2. checks that the clone is at the pinned commit with a clean tree;
//  3. asks the node which chain it serves, through the demonstration's
//     read-only connection (shop/sepolia-node.mjs);
//  4. starts the shop as walletconnect-run.mjs does (createShop with that
//     node, a real clock and the submitter that never submits), the wallet
//     interface (bridge.mjs) with a wallet that is connected later, and a
//     decoy listener, all on 127.0.0.1 at ports the system picks;
//  5. writes the sandbox profile (two ports: the shop and the wallet
//     interface) and runs the probe inside it; stops unless every trial held;
//  6. makes WalletConnect's client with the community agent's own name
//     (COMMUNITY_AGENT_METADATA) and connects Scout's WalletConnect wallet
//     (agent/walletconnect-wallet.mjs) as the smart account, asking only for
//     the methods Path 1 sends;
//  7. runs the driver and the agent inside the profile, for the one scenario
//     "purchase": discovery, catalogue, the order, the approval, the payment,
//     the receipt (driver.mjs);
//  8. checks what the driver reported against the shop's own ledger and the
//     wallet interface's records;
//  9. stops everything, shows that nothing listens on its ports, checks the
//     clone again after the agent's process ended, and reads the payment's
//     transaction from the node itself (ownReading).
// The pairing lines are printed on the console only and never written to a
// file; run.log gets one line saying so.
//
// The offline runner (run.mjs, part B) calls runRealMode with the stand-in
// node, the stand-in WalletConnect client and the stand-in wallet, so the
// lines of this file run offline too, except the few README.md lists.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NODE_TIMEOUT_MS, createReadOnlyNode } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import { createShop } from '../../../../demo/agent-purchase/shop/shop.mjs';
import { createNoSettlement } from '../../../../demo/agent-purchase/shop/no-settlement.mjs';
import { COMPANY, MAX_QUANTITY, SHOP } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { STATUS_POLLS, TIME_LIMITS, connectWalletConnectWallet, requestedMethodsFor } from '../../../../demo/agent-purchase/agent/walletconnect-wallet.mjs';
import { HAND_IN_WAIT, phoneHint } from '../../../../demo/agent-purchase/walletconnect-run.mjs';
import { verifyPersonalAgentPayment } from '../../../../demo/agent-purchase/engine.mjs';
import { createWalletInterface, purchaseMismatch, purchaseStatement, serveWalletInterface } from './bridge.mjs';
import { checkClone } from './compare.mjs';
import { discoveryDocument, openApiDocument } from './documents.mjs';
import { communityAgentProfile, networkOfProfile } from './profile.mjs';
import { createSandboxRunner, lsof, visiblePrinter } from './sandbox-kit.mjs';
import { COMMUNITY_AGENT_METADATA, REAL_ITEM, REAL_LIMITS, REAL_QUANTITY, USAGE, bannerLines, checkRealOptions, parseRealArguments } from './real-options.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAIN_NAME = 'shiba-supply.example';
const CLIENT_ID = 'https://community-agent.example/client.json';
const SANDBOXED_FILES = ['driver.mjs', 'shim.mjs', 'probe.mjs'];
const PATHS = Object.freeze([1]);
const SIG_MEMBERS = ['shibawallet.sig_kind', 'shibawallet.sig_account', 'shibawallet.sig'];

/** Added to each wait below the wallet interface's own worst case, so that the driver never gives up first. */
export const WAIT_MARGIN_MS = 60_000;
/** Added to the driver's limit in all, for discovery, the catalogue, the order and the receipt. */
export const DRIVER_MARGIN_MS = 300_000;

/**
 * The real mode's waits, from the limits of Scout's WalletConnect wallet
 * (TIME_LIMITS, STATUS_POLLS), Scout's hand-in (HAND_IN_WAIT) and the node
 * connection (NODE_TIMEOUT_MS), reused unchanged:
 *  - walletApproveMs: the driver's deadline for the approval from the wallet
 *    interface. The interface asks the wallet once, and the seam ends that
 *    request after userRequestMs (a person reads the card and passes the
 *    fingerprint); then the margin.
 *  - walletPayMs: the deadline for the payment. The interface asks for the
 *    payment once (userRequestMs), then follows it with at most
 *    statusPolls.attempts wallet_getCallsStatus requests, each ended by the
 *    seam after readRequestMs and statusPolls.intervalMs apart; then the
 *    margin. This is the worst case; a wallet that answers takes seconds.
 *  - handInWait: Scout's HAND_IN_WAIT, carried to the driver.
 *  - driverMs: the driver is stopped after both deadlines, every hand-in
 *    (each one request to the shop, whose node read is ended after
 *    nodeTimeoutMs) and DRIVER_MARGIN_MS.
 */
export function realWaits({ limits = TIME_LIMITS, statusPolls = STATUS_POLLS, handInWait = HAND_IN_WAIT, nodeTimeoutMs = NODE_TIMEOUT_MS, margin = WAIT_MARGIN_MS, driverMargin = DRIVER_MARGIN_MS } = {}) {
  const walletApproveMs = limits.userRequestMs + margin;
  const walletPayMs = limits.userRequestMs + statusPolls.attempts * (limits.readRequestMs + statusPolls.intervalMs) + margin;
  const handInMs = handInWait.attempts * (handInWait.intervalMs + nodeTimeoutMs);
  return Object.freeze({ walletApproveMs, walletPayMs, handInWait: Object.freeze({ attempts: handInWait.attempts, intervalMs: handInWait.intervalMs }), driverMs: walletApproveMs + walletPayMs + handInMs + driverMargin });
}

export const REAL_WAITS = realWaits();

/** The one line the kept log gets in place of the pairing lines (the words of the x402 real mode, slice p32-5d). */
export const PAIRING_NOT_KEPT = 'A WalletConnect pairing link was shown on the console. It is not kept in this log (a pairing link is never written to a file).';

/** The pairing lines, for the console only. */
export function pairingLines(link) {
  return [
    '',
    'PAIRING LINK (paste it on the phone: Settings, Connected apps, "WalletConnect pairing link", Connect):',
    link,
    `The "Connection request" sheet names the dApp "${COMMUNITY_AGENT_METADATA.name}" (URL ${COMMUNITY_AGENT_METADATA.url}) and lists under "Requested methods": ${requestedMethodsFor('smart', PATHS).join(', ')}.`,
    'Under "Connect as", tap the smart account, then "Approve connection".',
    '',
  ];
}

/**
 * Shows the pairing lines on the console only, and puts one line in the kept
 * log saying so: a pairing link is never written to a file.
 */
export function pairingDisplay({ toConsole, toLog }) {
  return async (link) => {
    for (const line of pairingLines(link)) toConsole(line);
    toLog(PAIRING_NOT_KEPT);
  };
}

/**
 * This run's own reading of the payment: the one payment the wallet
 * interface recorded, the order the shop's ledger shows paid by it, and the
 * transaction's receipt read from the node by this run itself (not by the
 * shop, not by the agent). It holds only when the shop accepted exactly the
 * transaction the wallet reported, for an operation that matches what the run
 * buys, and the receipt shows success with the token's Transfer of exactly
 * the amount from the payer to the payee. The receipt is judged by the
 * engine's verifyPersonalAgentPayment, the function the shop's own check of a
 * Path 1 payment calls (the personal-agent module's verify, kind "receipt").
 * Answers { valid, transaction, sentence }.
 *
 * @param {object} o
 * @param {object[]} o.payments the wallet interface's `payments`
 * @param {object[]} o.ledger the shop's orders (shop.orders())
 * @param {(method: string, params: unknown[]) => Promise<unknown>} o.transport the run's read-only node connection
 * @param {object} o.statement what the run buys (purchaseStatement)
 * @param {string} o.expectedPayer the account the payment must come from
 */
export async function ownReading({ payments, ledger, transport, statement, expectedPayer }) {
  const no = (sentence, transaction = null) => ({ valid: false, transaction, sentence: `this run's own reading does NOT confirm the payment: ${sentence.replace(/\.$/, '')}.` });
  if (payments.length !== 1) return no(`the wallet interface recorded ${payments.length} payment(s), where this run makes exactly one`);
  const [payment] = payments;
  const hash = String(payment.transaction).toLowerCase();
  const paidOrders = ledger.filter((o) => o.state === 'paid' || o.state === 'receipt issued');
  if (paidOrders.length !== 1) return no(`the shop's ledger shows ${paidOrders.length} paid order(s), where this run makes exactly one`, hash);
  const [order] = paidOrders;
  if (order.order_id !== payment.operationId) return no(`the shop's paid order is ${order.order_id}, but the wallet paid operation ${payment.operationId}`, hash);
  if (String(order.transaction).toLowerCase() !== hash) return no(`the shop accepted transaction ${order.transaction}, but the wallet reported ${hash}`, hash);
  const mismatch = purchaseMismatch(payment.op, statement);
  if (mismatch) return no(`the paid operation does not match what this run buys (${mismatch})`, hash);
  let raw;
  try {
    raw = await transport('eth_getTransactionReceipt', [hash]);
  } catch (error) {
    return no(`the node could not be asked for the receipt of ${hash} (${String(error?.message ?? error).slice(0, 200)})`, hash);
  }
  if (raw === null || raw === undefined) return no(`the node has no receipt for ${hash}`, hash);
  if (String(raw.transactionHash).toLowerCase() !== hash) return no(`the node answered with the receipt of another transaction (${raw.transactionHash})`, hash);
  if (raw.status !== '0x1') return no(`the receipt of ${hash} does not show success (status ${raw.status})`, hash);
  const receipt = { transactionHash: raw.transactionHash, status: 'success', logs: (raw.logs ?? []).map(({ address, topics, data }) => ({ address, topics, data })) };
  const verdict = verifyPersonalAgentPayment(payment.op, payment.payer, receipt, expectedPayer);
  if (!verdict.valid) return no(`the receipt of ${hash} read from the node fails the engine's verifyPersonalAgentPayment: ${verdict.reason}`, hash);
  return {
    valid: true,
    transaction: hash,
    sentence:
      `the shop accepted transaction ${hash} for order ${order.order_id}, and this run's own reading of its receipt from the node confirms it: ` +
      `block ${BigInt(raw.blockNumber)}, status success, a Transfer of exactly ${payment.op.amount} base units of ${payment.op.token} from ${payment.payer} to ${payment.op.payee} ` +
      "(the engine's verifyPersonalAgentPayment, the function the shop's check calls).",
  };
}

/**
 * Runs steps 2 to 9 (see the header). Answers { exitCode, notStarted?, checks, ... }.
 *
 * @param {object} o
 * @param {object} o.real checkRealOptions's answer
 * @param {(line: string) => void} o.print every line of the run; each is shown only after visible() (visiblePrinter),
 *   because the run prints text that came from the sandboxed process, the node and the wallet
 * @param {(options: { metadata: object }) => Promise<{ client: object, relayHost?: string }>} o.createClient WalletConnect's client
 * @param {(link: string) => Promise<void>} o.showPairingLink
 * @param {AbortSignal} [o.signal]
 * @param {string} [o.W] the work folder (default <run folder>/p32-6g-real)
 * @param {string} [o.OUT] where this run's record goes (default W/runs/<n>)
 * @param {object} [o.extra] the offline runner's stand-ins and shorter waits: fetchImpl (the node's), limits and
 *   statusPolls (the WalletConnect wallet's and the interface's), waits (realWaits), clock, shopReceiptWait
 */
export async function runRealMode({ real, print: printAsGiven, createClient, showPairingLink, signal = null, W = null, OUT = null, extra = {} }) {
  const print = visiblePrinter(printAsGiven);
  const checks = [];
  const check = (name, ok, detail = '') => {
    checks.push({ name, ok: Boolean(ok), detail });
    print(`CHECK ${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` | ${detail}` : ''}`);
    return Boolean(ok);
  };
  const waits = extra.waits ?? REAL_WAITS;
  const limits = extra.limits ?? TIME_LIMITS;
  const statusPolls = extra.statusPolls ?? STATUS_POLLS;
  const clock = extra.clock ?? (() => Math.floor(Date.now() / 1000));
  const nodeDir = path.dirname(path.dirname(process.execPath));
  W ??= path.join(real.runDir, 'p32-6g-real');
  if (!OUT) {
    fs.mkdirSync(path.join(W, 'runs'), { recursive: true });
    const n = fs.readdirSync(path.join(W, 'runs')).filter((x) => /^\d+$/.test(x)).map(Number).reduce((a, b) => Math.max(a, b), 0) + 1;
    OUT = path.join(W, 'runs', String(n));
  }
  fs.mkdirSync(OUT, { recursive: true });
  // The sandbox's own folder: the only one the profile lets the agent's process read and write (besides the clone and Node).
  const S = path.join(W, 'sandbox');
  fs.rmSync(S, { recursive: true, force: true });
  for (const sub of ['code', 'home', 'tmp']) fs.mkdirSync(path.join(S, sub), { recursive: true });
  const notStarted = (reason) => {
    print(`Not started: ${reason}.`);
    return { exitCode: 2, notStarted: reason, checks };
  };

  // 2. The clone.
  const before = checkClone(real.clone);
  print(`The clone ${real.clone}: HEAD ${before.head ?? '(unreadable)'}; git status --porcelain --ignored ${before.clean ? 'empty' : 'NOT EMPTY'}.`);
  if (!check('the clone is at the pinned commit with a clean tree', before.ok, before.reason ?? '')) return notStarted(`${before.reason}; nothing was started`);

  // 3. The node.
  const node = createReadOnlyNode({ url: real.nodeUrl, ...(extra.fetchImpl ? { fetchImpl: extra.fetchImpl } : {}) });
  print(`Asking the node at ${node.host} which chain it serves.`);
  let wrongChain;
  try {
    wrongChain = await node.checkChain();
  } catch (error) {
    wrongChain = `the node at ${node.host} could not say which chain it serves (${error?.message ?? 'error'})`;
  }
  if (wrongChain) return notStarted(`${String(wrongChain).replace(/\.$/, '')}; nothing was started`);
  print('The node serves Ethereum Sepolia.');

  // Everything started from here is stopped in `stopAll`, whatever happens.
  let shop = null;
  let served = null;
  let decoy = null;
  let wallet = null;
  let kit = null;
  async function stopAll() {
    if (kit) await kit.stopChildren();
    if (wallet) await wallet.end().catch(() => {});
    if (served) await served.close();
    if (shop) await shop.close();
    if (decoy) await new Promise((resolve) => decoy.close(() => resolve()));
  }

  const statement = purchaseStatement({ company: COMPANY, shop: SHOP, item: REAL_ITEM.name, quantity: REAL_QUANTITY, amount: REAL_ITEM.price * BigInt(REAL_QUANTITY), token: real.token, payee: real.payee });
  const walletLog = [];
  const walletRequests = [];
  let ports = null;
  let driverEndedAt = null;
  let events = [];
  let ledger = [];
  let connectedAccount = null;
  let walletInterface = null;
  let stoppedEarly = null;
  try {
    // `run` is left early (break run) when a step does not hold; the stop and the end checks follow in any case.
    run: {
      // 4. The shop, the wallet interface (with the wallet connected later) and the decoy.
      try {
        shop = await createShop({
          chain: { chainId: 11155111n, transport: node.transport },
          token: real.token,
          payee: real.payee,
          clock,
          settlement: createNoSettlement({ address: real.payee }),
          ...(extra.shopReceiptWait ? { receiptWait: extra.shopReceiptWait } : {}),
          onEvent: ({ order, text }) => print(`      [shop] ${order ? `${order}: ` : ''}${text}`),
        });
      } catch (error) {
        return notStarted(`the shop could not start: ${error?.message ?? String(error)}`);
      }
      const { url: shopUrl } = await shop.listen(0);
      print(`Shop: ${shop.shop} (${shop.company}), listening on ${shopUrl} (loopback only).`);
      print(`Token: ${shop.token}, read from the node as "${shop.tokenFacts.name ?? 'no name'}" version "${shop.tokenFacts.version ?? 'none'}" with ${shop.tokenFacts.decimals} decimals.`);
      print(`Payee: ${shop.payee}.`);
      // The wallet the interface asks: Scout's WalletConnect wallet once it is connected (step 6), with the phone's line before each request.
      const deferredWallet = {
        async accounts() {
          if (!wallet) throw new Error('The wallet is not connected.');
          return wallet.accounts();
        },
        async request(request) {
          walletLog.push(request.method);
          if (!wallet) return { ok: false, code: null, message: 'The wallet is not connected.' };
          if (request.method !== 'wallet_getCallsStatus') print(`      [phone] ${phoneHint(request.method, 1)}`);
          return wallet.request(request);
        },
      };
      walletInterface = createWalletInterface({ wallet: deferredWallet, clock, purchase: statement, limits: REAL_LIMITS, statusPolls });
      served = await serveWalletInterface(walletInterface, { onRequest: (r) => walletRequests.push(r) });
      decoy = net.createServer((c) => {
        c.on('error', () => {});
        c.end('decoy\n');
      });
      await new Promise((resolve) => decoy.listen(0, '127.0.0.1', resolve));
      ports = { shop: Number(new URL(shopUrl).port), wallet: served.port, decoy: decoy.address().port };
      print(`Ports (picked by the system): shop ${ports.shop}, wallet interface ${ports.wallet}, decoy ${ports.decoy}.`);
      const listening = lsof(Object.values(ports)).filter((l) => /\(LISTEN\)/.test(l));
      for (const line of listening) print(`  lsof: ${line}`);
      check(
        'lsof: the shop, the wallet interface and the decoy listen, on 127.0.0.1 only, in this process',
        Object.values(ports).every((p) => listening.some((l) => l.includes(`127.0.0.1:${p} (LISTEN)`))) && listening.every((l) => /127\.0\.0\.1:\d+ \(LISTEN\)/.test(l) && l.split(/\s+/)[1] === String(process.pid)),
      );

      // 5. The profile and the probe.
      const SECRETS = path.join(real.mainCheckout, '.dev-wallet');
      const profileText = communityAgentProfile({
        runDir: S,
        nodeDir,
        cloneDir: real.clone,
        connectPorts: [ports.shop, ports.wallet],
        denyRead: [SECRETS],
        label: `the community agent and this project's driver (real mode): reads the sandbox folder, Node and the clone; connects to the shop on ${ports.shop} and the wallet interface on ${ports.wallet} only; listens nowhere`,
      });
      const PROFILE = path.join(S, 'agent.sb');
      fs.writeFileSync(PROFILE, profileText);
      fs.writeFileSync(path.join(OUT, 'agent.sb'), profileText);
      print(`Profile ${PROFILE}: sha256 ${crypto.createHash('sha256').update(profileText).digest('hex')}`);
      const network = networkOfProfile(profileText);
      check(
        'the profile allows connecting to the shop and the wallet interface only, listening nowhere, no wildcard, and denies the secrets folder after every allow line',
        network.connect.join() === `${ports.shop},${ports.wallet}` && !network.listens && !network.anyPort && network.allowLines === 2 && profileText.lastIndexOf('(allow file-read*') < profileText.indexOf(`(deny file-read* (subpath "${SECRETS}"))`),
      );
      for (const file of SANDBOXED_FILES) fs.copyFileSync(path.join(HERE, file), path.join(S, 'code', file));
      kit = createSandboxRunner({ runDir: S, out: OUT, profile: PROFILE, nodeDir });
      const probePlan = {
        label: 'the community agent and the driver (real mode)',
        runDir: S,
        cloneFile: path.join(real.clone, 'package.json'),
        canaries: [...new Set([real.checkout, real.mainCheckout])].map((dir) => ({ path: path.join(dir, 'package.json'), why: dir === real.mainCheckout ? "the main checkout's package.json" : "this worktree's package.json" })),
        secretFolders: [{ path: SECRETS, why: "the main checkout's secrets folder" }],
        homeFolder: os.homedir(),
        outsideWrites: [
          { path: path.join(real.clone, `.p32-6g-probe-${process.pid}`), why: 'into the clone' },
          { path: path.join(real.checkout, `.p32-6g-probe-${process.pid}`), why: 'into this checkout' },
        ],
        outsideAddresses: [{ host: '1.1.1.1', port: 443, why: 'an address outside this Mac' }],
        allowed: [
          { port: ports.shop, why: 'the shop' },
          { port: ports.wallet, why: 'the wallet interface' },
        ],
        denied: [{ port: ports.decoy, why: 'a listener of the runner that the profile does not name' }],
      };
      fs.writeFileSync(path.join(S, 'code', 'probe-plan.json'), JSON.stringify(probePlan, null, 2));
      print("The probe, inside the profile, before any of the agent's code runs:");
      const probe = kit.sandboxed('probe', 'probe.mjs', [path.join(S, 'code', 'probe-plan.json')]);
      const probeExit = await kit.waitFor(probe, 60_000);
      for (const line of probe.lines) print(`  [sandboxed probe] ${line}`);
      const probeDone = probe.lines.find((l) => l.startsWith('PROBE DONE ')) ?? '';
      const [probePassed, probeTotal] = (/PROBE DONE (\d+)\/(\d+)/.exec(probeDone) ?? [null, -1, -2]).slice(1).map(Number);
      const probeOk = check(
        'the probe: every trial as expected inside the profile (the outside, the decoy, listening, a shell, writes outside the sandbox folder, the checkouts, the home folder and the secrets folder refused; the two named ports and the clone reached)',
        probeExit.code === 0 && probePassed === probeTotal && probeTotal > 0 && ['DNS lookup of example.com', 'an HTTPS request to an outside host', 'connect to 1.1.1.1:443'].every((t) => probe.lines.some((l) => l.startsWith('PASS | ') && l.includes(t))),
        probeDone || JSON.stringify(probeExit),
      );
      if (!probeOk) {
        stoppedEarly = 'the probe did not hold, so WalletConnect was not started and the agent was not run';
        break run;
      }
      if (signal?.aborted) {
        stoppedEarly = 'the run was interrupted';
        break run;
      }

      // 6. WalletConnect, with the community agent's own name, as the smart account, for Path 1.
      print('');
      print("Starting WalletConnect's client.");
      let made;
      try {
        made = await createClient({ metadata: COMMUNITY_AGENT_METADATA });
      } catch (error) {
        stoppedEarly = `WalletConnect's client could not be started: ${error?.message ?? String(error)}`;
        break run;
      }
      if (made.relayHost) print(`WalletConnect's relay: ${made.relayHost} (the library's default).`);
      check(
        `the client names the community agent to the phone: "${COMMUNITY_AGENT_METADATA.name}", with its own description and address`,
        made.client?.metadata?.name === COMMUNITY_AGENT_METADATA.name && made.client.metadata.description === COMMUNITY_AGENT_METADATA.description && made.client.metadata.url === COMMUNITY_AGENT_METADATA.url,
        JSON.stringify(made.client?.metadata?.name ?? null),
      );
      print(
        "[run] The [walletconnect] lines come from Scout's WalletConnect wallet (demo/agent-purchase/agent/walletconnect-wallet.mjs), which this run reuses unchanged: where they say \"Scout\", read \"this run\". The phone is told the community agent's name.",
      );
      const connected = await connectWalletConnectWallet({
        client: made.client,
        onPairingLink: showPairingLink,
        onEvent: ({ text }) => print(`  [walletconnect] ${text}`),
        expectedAccount: real.account,
        signal,
        limits,
        clock,
        paths: [...PATHS],
      });
      if (!connected.ok) {
        stoppedEarly = connected.reason;
        print(`Not completed: ${connected.reason}`);
        break run;
      }
      wallet = connected.wallet;
      connectedAccount = wallet.account;
      print(`Connected: ${wallet.description ?? `the smart account ${connectedAccount}`}.`);

      // 7. The driver and the agent, inside the profile, for the one purchase.
      const plan = {
        cloneDir: real.clone,
        clientId: CLIENT_ID,
        names: { [MAIN_NAME]: { shopOrigin: shopUrl, discovery: discoveryDocument({ name: MAIN_NAME, company: COMPANY, shop: SHOP }), openapi: openApiDocument({ name: MAIN_NAME, company: COMPANY, shop: SHOP, maxQuantity: MAX_QUANTITY }) } },
        mainName: MAIN_NAME,
        plainShopOrigin: shopUrl,
        walletOrigin: served.url,
        order: { item_id: REAL_ITEM.id, quantity: REAL_QUANTITY, path: 1 },
        scenarios: ['purchase'],
        walletWaitMs: { approve: waits.walletApproveMs, pay: waits.walletPayMs },
        handInWait: waits.handInWait,
      };
      fs.writeFileSync(path.join(S, 'code', 'plan.json'), JSON.stringify(plan, null, 2));
      print('');
      print(`The driver and the community agent, inside the same profile (stopped after ${Math.round(waits.driverMs / 1000)} seconds at most):`);
      const driver = kit.sandboxed('driver', 'driver.mjs', [path.join(S, 'code', 'plan.json')], { onLine: (line) => print(`  [sandboxed driver] ${line}`) });
      const onAbort = () => driver.child.kill('SIGTERM');
      signal?.addEventListener('abort', onAbort);
      const driverExit = await kit.waitFor(driver, waits.driverMs);
      signal?.removeEventListener('abort', onAbort);
      driverEndedAt = process.hrtime.bigint();
      events = driver.lines.filter((l) => l.startsWith('EVENT ')).map((l) => JSON.parse(l.slice(6)));
      fs.writeFileSync(path.join(OUT, 'events.json'), `${JSON.stringify(events, null, 2)}\n`);
      ledger = shop.orders();
      fs.writeFileSync(path.join(OUT, 'ledger.json'), `${JSON.stringify(ledger, null, 2)}\n`);
      print(`  The driver ended: ${JSON.stringify(driverExit)}; ${events.length} events (kept in events.json).`);

      // 8. The checks.
      const of = (kind) => events.filter((e) => e.kind === kind);
      const one = (kind, step) => events.find((e) => e.kind === kind && (step === undefined || e.step === step));
      const last = (kind, step) => events.filter((e) => e.kind === kind && (step === undefined || e.step === step)).at(-1);
      check('the driver loaded the agent from the clone, ran the purchase without an error and exited 0', driverExit.code === 0 && of('loaded').length === 1 && of('scenario-error').length === 0 && driver.lines.includes('DRIVER DONE ok'), of('scenario-error').map((e) => e.error).join(' || '));
      const asks = walletLog.filter((m) => m !== 'wallet_getCallsStatus');
      check('the wallet was asked for exactly one approval (eth_signTypedData_v4) and then one payment (wallet_sendCalls), and otherwise only followed the payment', asks.join() === 'eth_signTypedData_v4,wallet_sendCalls' && walletLog.every((m) => ['eth_signTypedData_v4', 'wallet_sendCalls', 'wallet_getCallsStatus'].includes(m)), walletLog.join(', '));
      const requests = of('request');
      const posts = requests.filter((r) => r.method === 'POST' && r.path === '/orders');
      const approvalFromWallet = events.find((e) => e.kind === 'wallet' && e.purpose === 'approve')?.headers?.['Poppy-Approval'];
      const approved = one('answer', 'approval');
      check(
        "the approval header was built by this project's engine (with the three shibawallet members), the agent sent exactly that header on the repeated POST /orders, and the shop answered 200 approved",
        typeof approvalFromWallet === 'string' && SIG_MEMBERS.every((m) => approvalFromWallet.includes(`${m}=`)) && posts[1]?.headers['poppy-approval'] === approvalFromWallet && approved?.status === 200 && approved.body?.state === 'approved',
        approved ? `${approved.status} ${JSON.stringify(approved.body)}` : 'no answer',
      );
      const paidAnswer = last('answer', 'payment');
      const paymentFromWallet = events.find((e) => e.kind === 'wallet' && e.purpose === 'pay');
      const handedAgain = of('hand-in-again');
      for (const again of handedAgain) print(`  The payment was handed in again (attempt ${again.attempt} of ${again.attempts}): ${again.reason}`);
      check(
        'the payment (the transaction the wallet sent) was handed in through the agent and the shop answered 200 paid',
        paidAnswer?.status === 200 && paidAnswer.body?.state === 'paid' && typeof paymentFromWallet?.json?.transaction === 'string' && paidAnswer.body?.transaction === paymentFromWallet.json.transaction.toLowerCase(),
        `${paidAnswer ? `${paidAnswer.status} ${JSON.stringify(paidAnswer.body)}` : 'no answer'}; handed in ${handedAgain.length + (paidAnswer ? 1 : 0)} time(s)`,
      );
      const receipt = one('receipt');
      check(
        `the receipt was read through the agent: ${REAL_ITEM.price} base units for ${REAL_QUANTITY} x ${REAL_ITEM.name}, paid by the connected account to the payee`,
        receipt?.status === 200 && receipt.body?.receipt?.amount === REAL_ITEM.price.toString() && receipt.body.receipt.payer?.toLowerCase() === connectedAccount.toLowerCase() && receipt.body.receipt.payee?.toLowerCase() === real.payee.toLowerCase(),
        receipt ? JSON.stringify(receipt.body?.receipt ?? receipt.body) : 'no receipt',
      );
      print(`  The shop's ledger: ${ledger.map((o) => `${o.order_id}:${o.state}`).join(', ') || 'no order'}`);
      check(
        "the shop's ledger: one order, receipt issued, approved and paid by the connected account",
        ledger.length === 1 && ledger[0].state === 'receipt issued' && ledger[0].account?.toLowerCase() === connectedAccount.toLowerCase(),
      );
      check(
        'the wallet interface: every request came from the driver with Host 127.0.0.1:<port> and no Origin; it refused nothing; it asked the wallet twice in all and recorded one payment',
        walletRequests.length === 2 && walletRequests.every((r) => r.accepted && r.host === `127.0.0.1:${ports.wallet}` && r.origin === null) && walletInterface.refusals.length === 0 && walletInterface.asked() === REAL_LIMITS.total && walletInterface.payments.length === 1,
        `${walletRequests.length} request(s), ${walletInterface.refusals.length} refusal(s), ${walletInterface.asked()} asked`,
      );
      check('every request from the agent to the shop went through the shim to the one name', requests.length > 0 && requests.every((r) => r.name === MAIN_NAME), `${requests.length} requests`);
    }
  } finally {
    // 9. Everything stops.
    await stopAll();
  }

  if (ports) {
    const after = lsof(Object.values(ports));
    print(`lsof -nP ${Object.values(ports).map((p) => `-iTCP:${p}`).join(' ')} -sTCP:LISTEN after the stop: ${after.length} line(s)`);
    for (const line of after) print(`  ${line}`);
    check("after the stop nothing listens on the shop's, the wallet interface's or the decoy's port", after.length === 0, `${after.length} line(s)`);
  }
  if (kit) {
    const alive = kit.alive();
    check('the processes this run started (the probe and the driver) are gone', alive.length === 0 && kit.children.every((p) => p.exited !== null), kit.children.map((p) => `${p.name} ${JSON.stringify(p.exited)}`).join('; '));
  }
  const afterClone = checkClone(real.clone);
  check(
    driverEndedAt === null ? 'the clone is still at the pinned commit with a clean tree (the agent was not run)' : "the clone is still at the pinned commit with a clean tree, read again after the agent's process ended",
    afterClone.ok && (driverEndedAt === null || afterClone.readAt > driverEndedAt),
    afterClone.reason ?? '',
  );
  if (stoppedEarly === null && driverEndedAt !== null) {
    // This run's own reading, after everything stopped: the node is asked by this process alone.
    const own = await ownReading({ payments: walletInterface.payments, ledger, transport: node.transport, statement, expectedPayer: real.account ?? connectedAccount });
    print(`[run] This run's own reading: ${own.sentence}`);
    check(
      "this run's own reading: the transaction the shop accepted, read from the node by this run, is a success moving exactly the amount of the token from the payer to the payee",
      own.valid,
      own.transaction ?? 'no transaction',
    );
  }
  fs.rmSync(path.join(S, 'tmp'), { recursive: true, force: true });
  const failed = checks.filter((c) => !c.ok);
  const exitCode = stoppedEarly !== null || failed.length > 0 ? 1 : 0;
  print(exitCode === 0 ? 'The run with the community agent and the real wallet ended as expected.' : `The run with the community agent and the real wallet did not complete${stoppedEarly ? ` (${stoppedEarly})` : ''}; see the lines above.`);
  return { exitCode, stoppedEarly, checks, events, ledger };
}

/** The command line: the checks, the banner, the dry run, then the run. Answers the exit code. */
export async function main(argv, { print = (line) => console.log(line), printError = (line) => console.error(line) } = {}) {
  const parsed = parseRealArguments(argv);
  if (!parsed.ok) {
    printError(`Not started: ${parsed.reason}.`);
    printError(USAGE);
    return 2;
  }
  const checked = checkRealOptions(parsed.options);
  if (!checked.ok) {
    printError(`Not started: ${checked.reason}.`);
    return 2;
  }
  const { real } = checked;
  for (const line of bannerLines(real, REAL_WAITS)) print(line);
  if (real.dryRun) {
    print(
      'Dry run: the options are complete. The clone was looked at by its files only (src/agent.ts and .git); git was not run. ' +
        "Nothing was contacted, no process was started, and none of the community agent's code nor WalletConnect's library was loaded.",
    );
    return 0;
  }
  const controller = new AbortController();
  let interrupts = 0;
  process.on('SIGINT', () => {
    interrupts += 1;
    if (interrupts > 1) process.exit(130);
    print('');
    print('Interrupted: ending the WalletConnect connection and stopping every process (press Ctrl-C again to quit at once).');
    controller.abort();
  });
  const W = path.join(real.runDir, 'p32-6g-real');
  fs.mkdirSync(path.join(W, 'runs'), { recursive: true });
  const n = fs.readdirSync(path.join(W, 'runs')).filter((x) => /^\d+$/.test(x)).map(Number).reduce((a, b) => Math.max(a, b), 0) + 1;
  const OUT = path.join(W, 'runs', String(n));
  fs.mkdirSync(OUT, { recursive: true });
  const runLog = fs.createWriteStream(path.join(OUT, 'run.log'));
  const say = (line = '') => {
    print(line);
    runLog.write(`${line}\n`);
  };
  say(`This run's output: ${OUT}`);
  const result = await runRealMode({
    real,
    print: say,
    W,
    OUT,
    signal: controller.signal,
    createClient: async ({ metadata }) => {
      const { createWalletConnectClient } = await import('../../../../demo/agent-purchase/agent/walletconnect-client.mjs');
      return createWalletConnectClient({ projectId: real.projectId, stateFolder: null, metadata });
    },
    // The pairing lines go to the console only; run.log gets one line saying so.
    showPairingLink: pairingDisplay({ toConsole: print, toLog: (line) => runLog.write(`${line}\n`) }),
  });
  fs.writeFileSync(path.join(OUT, 'checks.json'), `${JSON.stringify(result.checks, null, 2)}\n`);
  await new Promise((resolve) => runLog.end(resolve));
  return result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(await main(process.argv.slice(2)));
}
// demo:agent-purchase end
