// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The REAL mode of slice p32-5d (see README.md in this folder): Scout pays
// x402's reference resource server from the real wallet (Shiba Wallet on the
// phone, through WalletConnect), on Ethereum Sepolia, and x402's reference
// facilitator settles the payment through this project's settlement signer.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/prototypes/personal-agent/x402-reference/real-run.mjs \
//     --run-dir <x402 run folder> --node-url-file <file> --company-key-file <file> \
//     --company-address <0x...> --token <0x...> --payee <0x...> --payer regular|smart \
//     --wc-project-id app [--account <0x...>] [--fee-cap <test ETH>] [--max-settlements 1|2] [--dry-run]
//
// In order, it:
//  1. checks every option without reading the key or contacting anything
//     (real-options.mjs) and prints what it will do; with --dry-run it stops
//     here;
//  2. asks the node which chain it serves (through the demonstration's
//     read-only connection) and reads the token's facts;
//  3. starts the forwarder, the signer, the probe in each sandbox profile, and
//     x402's facilitator and server in their sandboxes, and shows lsof's
//     lines (processes.mjs, startChain);
//  4. runs Scout with the real wallet against x402's server
//     (demo/agent-purchase/walletconnect-run.mjs with its outsideShop option,
//     outside-shop.mjs), one purchase by Path 2;
//  5. stops everything, shows that nothing is left listening, and has the
//     signer report whether its key appears in any file the run wrote;
//  6. does not believe x402's PAYMENT-RESPONSE alone: every transaction x402
//     named must be one the signer itself reported sending (read from the
//     signer's own output only), and for every order x402 reported paid the
//     run reads the receipt itself (outside-shop.mjs, confirmPaid) and counts
//     the result as a check.
// The pairing lines (the WalletConnect link) are printed on the console only
// and never written to a file; run.log gets one line saying so.
//
// The offline runner (run.mjs) calls runRealMode with the stand-in node, a key
// it made, and the stand-in WalletConnect client and wallet, so the lines of
// this file run offline too, except the few its README lists.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createReadOnlyNode } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import { runWithWalletConnect } from '../../../../demo/agent-purchase/walletconnect-run.mjs';
import { createScriptedBrain } from '../../../../demo/agent-purchase/agent/brains/scripted.mjs';
import { REGULAR_ACCOUNT_CHOICE } from '../../../../demo/agent-purchase/agent/walletconnect-wallet.mjs';
import { COMPANY, SHOP, TAGLINE } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { fixedTask } from '../../../../demo/agent-purchase/task.mjs';
import { REPOSITORY_ROOT } from '../../../../demo/agent-purchase/shop/settlement-submitter.mjs';
import { createOutsideShop, readTokenFacts } from './outside-shop.mjs';
import { formatUnits } from './shop-adapter.mjs';
import { REAL_ITEM, USAGE, bannerLines, checkRealOptions, parseRealArguments } from './real-options.mjs';
import { HOST, PORTS, checkBuiltPackages, createKit, prepareApp, startChain, stopChain } from './processes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The time limits of the real mode, in milliseconds, and why. */
export const REAL_TIMEOUTS = Object.freeze({
  // x402's wait for the settlement's receipt (toFacilitatorEvmSigner's
  // confirmationTimeoutMs; x402's default is 180 seconds, mechanisms/evm/src/signer.ts line 219):
  // five Ethereum slots of twelve seconds each, so that the resource server's
  // one retry still ends well inside the authorisation's window of 300 seconds.
  confirmationTimeoutMs: 60_000,
  // The facilitator wrapper's wait for the signer: the signer's own requests
  // to the node have their own limits (30 seconds each, and the engine's limit
  // for the broadcast), and a few lookups after an error answer.
  signerTimeoutMs: 240_000,
  // The resource server's wait for each request to the facilitator
  // (HTTPFacilitatorClient timeoutMs): above the signer's and the receipt's
  // waits together.
  facilitatorTimeoutMs: 330_000,
});

/** Path 2's time limit in this mode (the 402's maxTimeoutSeconds), as the demonstration's default. */
export const REAL_MAX_TIMEOUT_SECONDS = 300;

/**
 * Runs steps 2 to 5 (see the header). Answers { exitCode, notStarted?, done?, chain?, stopped?, checks }.
 *
 * @param {object} o
 * @param {object} o.real checkRealOptions's answer
 * @param {(line: string) => void} o.print
 * @param {() => Promise<{ client: object, relayHost?: string }>} o.createClient WalletConnect's client
 * @param {(link: string) => Promise<void>} o.showPairingLink
 * @param {AbortSignal} [o.signal]
 * @param {string} [o.W] the work folder inside the run folder (default <run folder>/p32-5d-real)
 * @param {string} [o.OUT] where the processes' logs go (default W/runs/<n>)
 * @param {string} [o.label] a prefix for the lines and logs of this run (the offline runner runs several)
 * @param {object} [o.extra] the offline runner's shorter waits and its stand-ins: limits, statusPolls, handInWait,
 *   settlementWait, clock, timeouts, probe, notice, receiptNote
 */
export async function runRealMode({ real, print, createClient, showPairingLink, signal = null, W = null, OUT = null, label = '', extra = {} }) {
  const checks = [];
  const check = (name, ok, detail = '') => {
    checks.push({ name, ok: Boolean(ok) });
    print(`CHECK ${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` | ${detail}` : ''}`);
    return Boolean(ok);
  };
  const nodeDir = path.dirname(path.dirname(process.execPath));
  W ??= path.join(real.runDir, 'p32-5d-real');
  if (!OUT) {
    fs.mkdirSync(path.join(W, 'runs'), { recursive: true });
    const n = fs.readdirSync(path.join(W, 'runs')).filter((x) => /^\d+$/.test(x)).map(Number).reduce((a, b) => Math.max(a, b), 0) + 1;
    OUT = path.join(W, 'runs', String(n));
  }
  fs.mkdirSync(OUT, { recursive: true });
  for (const sub of ['config', 'sandbox', 'work']) {
    fs.rmSync(path.join(W, sub), { recursive: true, force: true });
    fs.mkdirSync(path.join(W, sub), { recursive: true });
  }
  const notStarted = (reason) => {
    print(`${label}Not started: ${reason}.`);
    return { exitCode: 2, notStarted: reason, checks };
  };

  // 2. The chain the node serves, then the token's facts.
  const node = createReadOnlyNode({ url: real.nodeUrl });
  print(`${label}Asking the node at ${node.host} which chain it serves.`);
  let wrongChain;
  try {
    wrongChain = await node.checkChain();
  } catch (error) {
    wrongChain = `the node at ${node.host} could not say which chain it serves (${error?.message ?? 'error'})`;
  }
  if (wrongChain) return notStarted(`${String(wrongChain).replace(/\.$/, '')}; no process was started and no key was read`);
  print(`${label}The node serves Ethereum Sepolia.`);
  let tokenFacts;
  try {
    tokenFacts = await readTokenFacts(node.transport, real.token);
  } catch (error) {
    return notStarted(`the token's facts could not be read from the node (${error?.message ?? 'error'})`);
  }
  if (tokenFacts.path2Unavailable) return notStarted(`x402's exact scheme cannot be offered with this token: ${tokenFacts.path2Unavailable}`);

  // 3. The chain of processes.
  const built = checkBuiltPackages(real.runDir);
  if (!built.ok) return notStarted(built.reason);
  prepareApp({ here: HERE, W, runDir: real.runDir, built });
  const kit = createKit({ runDir: real.runDir, W, OUT, nodeDir });
  const timeouts = { ...REAL_TIMEOUTS, ...(extra.timeouts ?? {}) };
  const chain = await startChain(kit, {
    here: HERE,
    runDir: real.runDir,
    W,
    OUT,
    nodeDir,
    say: print,
    check,
    label,
    nodeUrlFile: real.nodeUrlFile,
    keyFile: real.keyFile,
    companyAddress: real.companyAddress,
    token: real.token,
    payee: real.payee,
    amount: REAL_ITEM.price.toString(),
    feeCap: real.feeCapText,
    maxSettlements: String(real.maxSettlements),
    ...timeouts,
    server: {
      item: { id: REAL_ITEM.id, name: REAL_ITEM.name, description: REAL_ITEM.description, price: REAL_ITEM.price.toString() },
      tokenName: tokenFacts.name,
      tokenVersion: tokenFacts.version,
      decimals: tokenFacts.decimals,
      symbol: 'test USDC',
      company: COMPANY,
      shop: SHOP,
      tagline: TAGLINE,
      maxTimeoutSeconds: REAL_MAX_TIMEOUT_SECONDS,
      notice: extra.notice ?? "x402's reference resource server and facilitator, run on this Mac against Ethereum Sepolia, a test network. Nothing real is sold.",
      receiptNote: extra.receiptNote ?? 'On Ethereum Sepolia, a test network. Nothing real was sold.',
    },
    probe: extra.probe ?? {
      canary: path.join(REPOSITORY_ROOT, 'package.json'),
      homeFolder: os.homedir(),
      outsideWrite: path.join(path.dirname(real.runDir), 'p32-5d-probe-outside.txt'),
    },
  });
  if (!chain.ok) {
    const stopped = await stopChain(kit, chain.started, { say: print, label });
    check(`${label}after the failed start nothing listens on the ports of the run`, stopped.after.lines.length === 0);
    return { ...notStarted(`${chain.stage}: ${String(chain.reason).replace(/\.$/, '')}`), stopped };
  }
  extra.afterChainStarted?.(chain);

  // 4. Scout with the real wallet, against x402's server.
  const serverUrl = `http://${HOST}:${PORTS.server}`;
  const shop = createOutsideShop({
    serverUrl,
    token: real.token,
    payee: real.payee,
    amount: REAL_ITEM.price,
    company: chain.signerAddress,
    tokenFacts,
    shopName: SHOP,
    companyName: COMPANY,
    transport: node.transport,
    describe: [
      `Shop: x402's reference resource server at ${serverUrl} (127.0.0.1 only, in its sandbox), selling one ${REAL_ITEM.name} for ${REAL_ITEM.price} base units (${formatUnits(REAL_ITEM.price, tokenFacts.decimals)}) of the token.`,
      `Token: ${real.token}, read from the node as "${tokenFacts.name}" version "${tokenFacts.version}" with ${tokenFacts.decimals} decimals.`,
      `Payee: ${real.payee}.`,
      `Settlement: x402's reference facilitator at ${HOST}:${PORTS.facilitator} (in its sandbox, holding no key) asks this project's signer at ${HOST}:${PORTS.signer} to send each settlement from the company's account ${chain.signerAddress}; it reads the node only through the forwarder at ${HOST}:${PORTS.forwarder}.`,
    ],
  });
  let done = null;
  let stopped = null;
  try {
    done = await runWithWalletConnect({
      paths: [2],
      makeBrain: () => createScriptedBrain({ itemId: REAL_ITEM.id, quantity: 1, path: 2 }),
      taskFor: () => fixedTask({ item: REAL_ITEM.id, quantity: 1, path: 2 }),
      createClient,
      node,
      token: real.token,
      payee: real.payee,
      expectedAccount: real.account,
      signal,
      print: (line) => print(`${label}${line}`),
      showPairingLink,
      payer: real.payer,
      outsideShop: shop,
      x402TimeLimitSeconds: REAL_MAX_TIMEOUT_SECONDS,
      ...(extra.limits ? { limits: extra.limits } : {}),
      ...(extra.statusPolls ? { statusPolls: extra.statusPolls } : {}),
      ...(extra.handInWait ? { handInWait: extra.handInWait } : {}),
      ...(extra.settlementWait ? { settlementWait: extra.settlementWait } : {}),
      ...(extra.clock ? { clock: extra.clock } : {}),
    });
  } finally {
    // 5. Everything stops; nothing may be left listening; the signer scans for its key.
    stopped = await stopChain(kit, chain, { say: print, label });
  }
  // x402's PAYMENT-RESPONSE is not believed alone. First, every transaction it named for an order must be one the
  // signer itself reported sending: read from the signer's own output only (transactionsSentBySigner), never from a
  // sandboxed process's, whose lines a compromised facilitator could forge.
  const sentBySigner = transactionsSentBySigner(chain.signer);
  const named = shop.orders().map((o) => o.transaction).filter((h) => typeof h === 'string' && h.length > 0);
  check(
    `${label}every transaction x402 named for an order is one the signer reported sending`,
    named.every((h) => sentBySigner.has(h.toLowerCase())),
    `named: ${named.join(', ') || 'none'}; sent by the signer: ${[...sentBySigner].join(', ') || 'none'}`,
  );
  // Then, for every order x402 reported as paid, this run's own reading: one eth_getTransactionReceipt through the
  // run's read-only node connection and the engine's verifyX402SettlementReceipt (outside-shop.mjs, confirmPaid, the
  // same code as the lookup after settlement_pending).
  for (const orderId of shop.ordersPaidByX402()) {
    let own;
    try {
      own = await shop.confirmPaid(orderId, { payer: real.account ?? null });
    } catch (error) {
      own = { valid: false, transaction: null, sentence: `x402 reported order ${orderId} paid, but this run could not read the receipt from the node (${String(error?.message ?? error).slice(0, 200)})` };
    }
    print(`${label}[run] This run's own reading: ${own.sentence}`);
    check(
      `${label}this run's own reading of order ${orderId}, which x402 reported paid: the receipt shows success, sent by the company's account, to the token, the Transfer of exactly the amount from the payer to the payee, and the authorization used`,
      own.valid,
      own.transaction ?? 'no transaction',
    );
  }
  check(`${label}after the stop nothing listens on 127.0.0.1:${PORTS.server}, ${PORTS.facilitator}, ${PORTS.forwarder} or ${PORTS.signer}`, stopped.after.lines.length === 0, `${stopped.after.lines.length} line(s)`);
  check(`${label}the signer reports that its key appears in no file the run wrote`, typeof stopped.scan === 'string' && /appears in none of the \d+ files/.test(stopped.scan), stopped.scan ?? 'no scan line');
  const failed = checks.filter((c) => !c.ok);
  const exitCode = failed.length > 0 ? 1 : done.exitCode;
  print(`${label}${exitCode === 0 ? 'The run against x402\'s reference server ended as expected.' : 'The run against x402\'s reference server did not complete; see the lines above.'}`);
  return { exitCode, done, chain, stopped, checks, shop };
}

/**
 * The transactions the signer reported sending (its SENT lines and its lines
 * for an unknown outcome), read from the signer's own output. Refuses a
 * sandboxed process's output: a compromised facilitator can print any line,
 * "[signer] SENT ..." included, and only the signer's own stream counts.
 * Answers a Set of lower-case hashes.
 *
 * @param {{ sandboxed?: boolean, texts?: string[], lines: string[] }} signerProc the signer's process, as processes.mjs tracks it
 */
export function transactionsSentBySigner(signerProc) {
  if (!signerProc || signerProc.sandboxed) throw new Error('transactionsSentBySigner reads the signer\'s own output only, never a sandboxed process\'s');
  return new Set(
    (signerProc.texts ?? signerProc.lines)
      .map((l) => /^\[signer\] (?:SENT request \d+: transaction|request \d+: the outcome of transaction) (0x[0-9a-fA-F]{64})/.exec(l)?.[1]?.toLowerCase())
      .filter(Boolean),
  );
}

/** The one line the kept log gets in place of the pairing lines. */
export const PAIRING_NOT_KEPT = 'A WalletConnect pairing link was shown on the console. It is not kept in this log (a pairing link is never written to a file).';

/**
 * Shows the pairing lines on the console only, and puts one line in the kept
 * log saying so: a pairing link is never written to a file.
 *
 * @param {object} o
 * @param {(line: string) => void} o.toConsole
 * @param {(line: string) => void} o.toLog
 * @param {'regular'|'smart'} o.payer
 */
export function pairingDisplay({ toConsole, toLog, payer }) {
  return async (link) => {
    for (const line of pairingLines(link, payer)) toConsole(line);
    toLog(PAIRING_NOT_KEPT);
  };
}

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

/** The phone lines of the pairing (as the demonstration's run.mjs prints them, without the QR code). */
export function pairingLines(link, payer) {
  return [
    '',
    'PAIRING LINK (paste it on the phone: Settings, Connected apps, "WalletConnect pairing link", Connect):',
    link,
    payer === 'regular'
      ? `On the "Connection request" sheet, under "Connect as", leave "${REGULAR_ACCOUNT_CHOICE}" chosen (the default; tap it if the smart account is chosen), then "Approve connection". (The sheet offers "Connect as" only when the app has a verified smart-account configuration for the active network; without the choice, the connection is the regular account's.)`
      : 'On the "Connection request" sheet, under "Connect as", tap the smart account, then "Approve connection".',
    '',
  ];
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
  for (const line of bannerLines(real)) print(line);
  if (real.dryRun) {
    for (const line of real.builtLines) print(`Dry run: ${line} (its package.json read; none of its code loaded).`);
    print(
      "Dry run: the options are complete. The key file's place, kind, owner and permissions were checked; its content was not read. " +
        "Nothing was contacted, no process was started, and no third-party code was loaded.",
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
  const W = path.join(real.runDir, 'p32-5d-real');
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
    createClient: async () => {
      const { createWalletConnectClient } = await import('../../../../demo/agent-purchase/agent/walletconnect-client.mjs');
      return createWalletConnectClient({ projectId: real.projectId, stateFolder: null });
    },
    // The pairing lines go to the console only; run.log gets one line saying so.
    showPairingLink: pairingDisplay({ toConsole: print, toLog: (line) => runLog.write(`${line}\n`), payer: real.payer }),
  });
  await new Promise((resolve) => runLog.end(resolve));
  return result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(await main(process.argv.slice(2)));
}
// demo:agent-purchase end
