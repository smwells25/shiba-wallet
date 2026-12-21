#!/usr/bin/env node
// Runs the demonstration on this Mac with stand-ins: the shop, Scout, a
// stand-in wallet and a stand-in chain, all in one process, and prints the
// story of each purchase. The shop listens on 127.0.0.1 and Scout talks to it
// there; the chain and the wallet are held in memory.
//
// Scout's brain is chosen with --brain:
//   scripted  (the default) a fixed plan, no AI model; nothing leaves this Mac.
//   steps     plays the tool calls listed in a JSON file (--steps <file>),
//             printing each result in full; nothing leaves this Mac. A list
//             replays the same purchase every time, so a person or another
//             program can act as the brain one step at a time.
//   model     an AI model (Claude) chooses each step through Anthropic's
//             Messages API. THIS CALLS ANTHROPIC'S API AND COSTS MONEY. It
//             needs Anthropic's software kit installed in this folder and an
//             API key in the environment variable ANTHROPIC_API_KEY (see
//             README.md, "The three brains").
//
// From the repository root, after `npm run build`:
//
//   node demo/agent-purchase/run.mjs                    both paths, one Squeaky Bone each
//   node demo/agent-purchase/run.mjs --path 2 --item treat-bag --quantity 2
//   node demo/agent-purchase/run.mjs --serve --port 8402
//                                                       then open http://127.0.0.1:8402/ for the
//                                                       presenter's page; Ctrl-C to stop
//   node demo/agent-purchase/run.mjs --brain steps --steps my-steps.json
//   node demo/agent-purchase/run.mjs --brain model --path 1
//
// Options: --brain scripted|steps|model, --path 1|2|both, --item <id>,
// --quantity <n>, --port <n> (0, the default, picks a free one), --serve
// (keep the shop running afterwards); with --brain steps: --steps <file>;
// with --brain model: --model <id> and --max-purchases <n> (how many
// purchases the run may start; 1 by default, so --path both needs 2), and
// --task "<words>": the user's message in free words instead of the sentence
// built from --item, --quantity and --path (at most 400 characters, one line,
// no invisible or direction-changing characters; not with --item or
// --quantity; with --path 1 or --path 2 the model brain stops a purchase by
// the other path; see README.md, "A task in free words").
//
// --shop-mischief <name> (stand-in wallet only) makes the shop plant a test
// instruction for the agent in one of its texts: description,
// hand-in-refusal, receipt-note or notice (see README.md, "A shop that tries
// to steer the agent").
//
// The wallet is chosen with --wallet:
//   stand-in       (the default) the stand-in wallet and the stand-in chain;
//                  nothing is sent over any network.
//   walletconnect  Shiba Wallet itself, on the phone or the emulator, over
//                  WalletConnect, with the shop reading a real Ethereum
//                  Sepolia node. THIS ASKS A REAL WALLET FOR SIGNATURES AND,
//                  ON PATH 1, FOR A REAL PAYMENT OF TEST USDC. Without
//                  --settle, Path 2 stops after the wallet has signed:
//                  nothing is settled. It needs
//                  --path, --node-url-file <file> (a file of one line, the
//                  node's address, which may hold a key and is never
//                  printed), --token <address>, --payee <address> and
//                  --wc-project-id app|<32 hex digits>; it takes --account
//                  <address> (the account the connection must be for: the
//                  smart account, or with --payer regular the regular
//                  account), --wc-state <folder> (keep WalletConnect's state there,
//                  outside the repository, and use a connection kept by an
//                  earlier run), --wc-end-session (with --wc-state: end the
//                  connection at the end anyway), --qr (also draw the pairing
//                  link as a QR code) and --dry-run (check the options, print
//                  what the run would do, and stop before contacting anything).
//                  --x402-time-limit <seconds> sets how long Path 2's signed
//                  authorisation is valid (300 by default, from 120 to 540).
//                  See README.md, "The two wallets".
//
// --settle (with --wallet walletconnect and --path 2 or both only) makes the
// company settle Path 2 for real: THE COMPANY'S ACCOUNT SIGNS AND SENDS A
// REAL TRANSACTION ON ETHEREUM SEPOLIA, paying its fee in test ETH, and the
// test USDC moves from the user's smart account to the payee. It needs
// --company-key-file <file> (a file of one line, the company's private key,
// readable by its owner only, outside the repository; never printed) and
// --company-address <address> (the account that key must belong to); it
// takes --fee-cap <test ETH> (the most one settlement's worst-case fee may
// be; 0.002 by default, at most 0.01) and --max-settlements 1|2 (2 by
// default). See README.md, "Settling Path 2 for real".
//
// --wallet-trial <case> (phase 32) makes the run a wallet trial: the program
// plays a misbehaving agent or shop ONCE, altering one request at the wallet
// seam after the body's own checks, so that the presenter sees one warning of
// the wallet and taps "Reject". It needs the case's path (--path 1 or 2), the
// scripted brain, and for some cases --trial-address <address>; it works with
// the stand-in wallet (which then plays a presenter who taps "Reject") and with
// --wallet walletconnect. Its file, trials/wallet-trial.mjs, is loaded only
// when the option is given. See README.md, "Wallet trials".
//
// --payer regular (phase 32, slice p32-3b; with --wallet walletconnect and
// --path 2 only) makes Scout pay with the user's REGULAR account (an account
// without contract code, which signs with its own key) instead of the smart
// account: Scout proposes only the one signature of Path 2, accepts only a
// connection made as the regular account (the node must report no code at
// it) and refuses one made as the smart account. --account then names the
// regular account. --payer smart is the default and changes nothing. See
// README.md, "Paying with the regular account".
//
// --trial-cut-broadcast (phase 32, slices p32-1 and p32-1f; with --settle and
// --path 2 only) makes the company's settlement submitter REALLY SEND its
// signed transaction to the node and close the connection when the node
// begins to answer, without reading the answer, so that the "outcome unknown"
// path runs against a real node; the run then keeps looking for the
// transaction by its hash until it is found or the authorisation's window has
// closed. Its file, trials/cut-broadcast.mjs, is loaded only when the option
// is given. See README.md, "The failure paths with a real node".

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASK_MAX_CHARACTERS, addUsage, fixedTask, noUsage, orderSummaryLines, taskProblem, usageText } from './task.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

const USAGE =
  'usage: node demo/agent-purchase/run.mjs [--brain scripted|steps|model] [--path 1|2|both] [--item <id>] [--quantity <n>] [--port <n>] [--serve]\n' +
  '       [--steps <file>]                      with --brain steps\n' +
  '       [--model <id>] [--max-purchases <n>]  with --brain model\n' +
  `       [--task "<words>"]                    with --brain model: the user's message in free words, one line of at most ${TASK_MAX_CHARACTERS} characters,\n` +
  '                                             with no control, invisible or direction-changing characters; not with --item, --quantity or --path both\n' +
  '       [--shop-mischief description|hand-in-refusal|receipt-note|notice]\n' +
  '                                             with the stand-in wallet only: the shop plants a test instruction for the agent\n' +
  '       [--wallet stand-in|walletconnect]\n' +
  '       --node-url-file <file> --token <address> --payee <address> --wc-project-id app|<32 hex digits>\n' +
  '       [--account <address>] [--wc-state <folder>] [--wc-end-session] [--qr] [--dry-run] [--x402-time-limit <seconds>] [--payer smart|regular]\n' +
  '                                             with --wallet walletconnect (which also needs --path)\n' +
  '       [--settle --company-key-file <file> --company-address <address> [--fee-cap <test ETH>] [--max-settlements 1|2]]\n' +
  '                                             with --wallet walletconnect and --path 2 or both: settle Path 2 for real\n' +
  '       [--trial-cut-broadcast]                with --settle and --path 2: send the settlement for real, close the connection when the node begins to answer, unread\n' +
  '       [--wallet-trial <case> [--trial-address <address>]]\n' +
  '                                             with --path 1 or 2 and the scripted brain: alter one request once, to show a warning of the wallet';

/** The options that belong to a run with the real wallet only. */
const WALLETCONNECT_OPTIONS = [
  '--node-url-file',
  '--token',
  '--payee',
  '--wc-project-id',
  '--account',
  '--wc-state',
  '--wc-end-session',
  '--qr',
  '--dry-run',
  '--x402-time-limit',
  '--payer',
  '--settle',
  '--company-key-file',
  '--company-address',
  '--fee-cap',
  '--max-settlements',
  '--trial-cut-broadcast',
];
/** The options that belong to a run that settles Path 2 for real (--settle) only. */
const SETTLE_OPTIONS = ['--company-key-file', '--company-address', '--fee-cap', '--max-settlements', '--trial-cut-broadcast'];
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function usage(error) {
  console.error(`error: ${error}`);
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(argv) {
  const options = {
    brain: 'scripted',
    paths: [1, 2],
    item: 'squeaky-bone',
    quantity: 1,
    port: 0,
    serve: false,
    steps: null,
    model: null,
    maxPurchases: null,
    task: null,
    shopMischief: null,
    wallet: 'stand-in',
    nodeUrlFile: null,
    token: null,
    payee: null,
    projectId: null,
    account: null,
    stateFolder: null,
    endSession: false,
    qr: false,
    dryRun: false,
    x402TimeLimit: null,
    payer: 'smart',
    settle: false,
    companyKeyFile: null,
    companyAddress: null,
    feeCap: null,
    maxSettlements: null,
    cutBroadcast: false,
    walletTrial: null,
    trialAddress: null,
  };
  const given = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      if (argv[i + 1] === undefined) usage(`${arg} needs a value`);
      i += 1;
      return argv[i];
    };
    given.add(arg);
    if (arg === '--brain') options.brain = value();
    else if (arg === '--path') {
      const v = value();
      options.paths = v === 'both' ? [1, 2] : [Number(v)];
      if (!options.paths.every((p) => p === 1 || p === 2)) usage('--path must be 1, 2 or both');
    } else if (arg === '--item') options.item = value();
    else if (arg === '--quantity') options.quantity = Number(value());
    else if (arg === '--port') options.port = Number(value());
    else if (arg === '--serve') options.serve = true;
    else if (arg === '--steps') options.steps = value();
    else if (arg === '--model') options.model = value();
    else if (arg === '--max-purchases') options.maxPurchases = Number(value());
    else if (arg === '--task') options.task = value();
    else if (arg === '--shop-mischief') options.shopMischief = value();
    else if (arg === '--wallet') options.wallet = value();
    else if (arg === '--node-url-file') options.nodeUrlFile = value();
    else if (arg === '--token') options.token = value();
    else if (arg === '--payee') options.payee = value();
    else if (arg === '--wc-project-id') options.projectId = value();
    else if (arg === '--account') options.account = value();
    else if (arg === '--wc-state') options.stateFolder = value();
    else if (arg === '--wc-end-session') options.endSession = true;
    else if (arg === '--qr') options.qr = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--x402-time-limit') options.x402TimeLimit = value();
    else if (arg === '--payer') options.payer = value();
    else if (arg === '--settle') options.settle = true;
    else if (arg === '--company-key-file') options.companyKeyFile = value();
    else if (arg === '--company-address') options.companyAddress = value();
    else if (arg === '--fee-cap') options.feeCap = value();
    else if (arg === '--max-settlements') options.maxSettlements = value();
    else if (arg === '--trial-cut-broadcast') options.cutBroadcast = true;
    else if (arg === '--wallet-trial') options.walletTrial = value();
    else if (arg === '--trial-address') options.trialAddress = value();
    // The argument is not repeated: it may be a value that belongs to an option.
    else usage(arg.startsWith('--') && /^--[a-z-]{1,40}$/.test(arg) ? `unknown argument ${arg}` : 'unknown argument (not repeated here)');
  }
  if (!['scripted', 'steps', 'model'].includes(options.brain)) usage('--brain must be scripted, steps or model');
  if (!Number.isInteger(options.quantity) || options.quantity < 1) usage('--quantity must be a whole number of at least 1');
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) usage('--port must be a port number');
  if (options.brain !== 'steps' && given.has('--steps')) usage('--steps is for --brain steps only');
  if (options.brain !== 'model' && (given.has('--model') || given.has('--max-purchases'))) usage('--model and --max-purchases are for --brain model only');
  if (given.has('--task')) {
    // The text is never repeated in a refusal: it may be long or odd.
    if (options.brain !== 'model') usage('--task is for --brain model only: the other brains do not read words');
    for (const arg of ['--item', '--quantity']) {
      if (given.has(arg)) usage(`${arg} does not apply with --task: the task says what to buy, in the user's words`);
    }
    if (options.paths.length !== 1 && given.has('--path')) {
      usage('with --task, name one path (--path 1 or --path 2) or, with the stand-in wallet, none: a task is one message, so the run is one conversation, and --path names the path it may buy by');
    }
    const problem = taskProblem(options.task);
    if (problem) usage(problem);
  }
  if (options.shopMischief !== null && !/^[a-z-]{1,40}$/.test(options.shopMischief)) usage('--shop-mischief must name one of the cases: description, hand-in-refusal, receipt-note or notice');
  if (options.brain === 'steps') {
    if (!options.steps) usage('--brain steps needs --steps <file>, a JSON list of steps (see README.md)');
    for (const arg of ['--path', '--item', '--quantity']) {
      if (given.has(arg)) usage(`${arg} does not apply to --brain steps: the listed steps say what to buy`);
    }
  }
  if (!['stand-in', 'walletconnect'].includes(options.wallet)) usage('--wallet must be stand-in or walletconnect');
  if (options.wallet === 'stand-in') {
    const misplaced = WALLETCONNECT_OPTIONS.filter((name) => given.has(name));
    if (misplaced.length > 0) usage(`${misplaced.join(', ')} ${misplaced.length === 1 ? 'is' : 'are'} for --wallet walletconnect only`);
  } else {
    if (given.has('--shop-mischief')) usage('--shop-mischief is for the stand-in wallet only: a run with the real wallet never has a mischievous shop');
    if (options.brain === 'steps') usage('--brain steps cannot be used with --wallet walletconnect: its clock stands still and its one-time numbers are counted, which a real network must not be given');
    if (options.serve) usage('--serve is for the stand-in wallet only; with --wallet walletconnect the presenter\'s page is served while the run lasts');
    if (!given.has('--path')) usage('with --wallet walletconnect, name the path or paths: --path 1, --path 2 or --path both');
    const missing = ['--node-url-file', '--token', '--payee', '--wc-project-id'].filter((name) => !given.has(name));
    if (missing.length > 0) usage(`with --wallet walletconnect the run also needs ${missing.join(', ')} (none has a default)`);
    if (!ADDRESS.test(options.token)) usage('--token must be an address (0x and 40 hex digits)');
    if (!ADDRESS.test(options.payee)) usage('--payee must be an address (0x and 40 hex digits)');
    if (options.account !== null && !ADDRESS.test(options.account)) usage('--account must be an address (0x and 40 hex digits)');
    if (options.endSession && options.stateFolder === null) usage('--wc-end-session is for --wc-state only (without it, nothing is kept and the connection always ends with the run)');
    if (!['smart', 'regular'].includes(options.payer)) usage('--payer must be smart or regular');
    if (options.payer === 'regular' && !(options.paths.length === 1 && options.paths[0] === 2)) {
      usage('--payer regular pays by Path 2 only: name --path 2. Path 1 pays with wallet_sendCalls, which the app does not offer on a connection made as the regular account');
    }
    if (!options.settle) {
      const misplaced = SETTLE_OPTIONS.filter((name) => given.has(name));
      if (misplaced.length > 0) usage(`${misplaced.join(', ')} ${misplaced.length === 1 ? 'is' : 'are'} for --settle only`);
    } else {
      if (!options.paths.includes(2)) usage('--settle settles Path 2; name --path 2 or --path both');
      const needed = ['--company-key-file', '--company-address'].filter((name) => !given.has(name));
      if (needed.length > 0) usage(`--settle also needs ${needed.join(' and ')} (neither has a default)`);
      if (!ADDRESS.test(options.companyAddress)) usage('--company-address must be an address (0x and 40 hex digits)');
      if (options.cutBroadcast && !(options.paths.length === 1 && options.paths[0] === 2)) {
        usage('--trial-cut-broadcast is a trial of Path 2\'s settlement alone: name --path 2');
      }
    }
  }
  if (given.has('--trial-address') && options.walletTrial === null) usage('--trial-address is for --wallet-trial only');
  if (options.walletTrial !== null) {
    if (!/^[a-z-]{1,40}$/.test(options.walletTrial)) usage('--wallet-trial must name one of its cases (see README.md, "Wallet trials")');
    for (const [arg, why] of [
      ['--shop-mischief', 'a trial alters one request at the wallet seam, and a mischievous shop would change what the run shows besides'],
      ['--task', 'a trial plays one fixed purchase'],
      ['--settle', 'a trial run never settles: an altered request is rejected, or its signature is withheld'],
      ['--trial-cut-broadcast', 'one trial per run'],
      ['--serve', 'a trial run ends with its verdict'],
    ]) {
      if (given.has(arg)) usage(`${arg} cannot be used with --wallet-trial: ${why}`);
    }
  }
  if (options.brain === 'model') {
    if (options.model !== null && (typeof options.model !== 'string' || !/^[A-Za-z0-9._:@-]{1,100}$/.test(options.model))) usage('--model must be a model id');
    if (options.maxPurchases === null) options.maxPurchases = 1;
    if (!Number.isInteger(options.maxPurchases) || options.maxPurchases < 1 || options.maxPurchases > 2) usage('--max-purchases must be 1 or 2');
    // With --task the run is one conversation whatever --path says, so the
    // number of paths does not make purchases.
    if (options.task === null && options.paths.length > options.maxPurchases) {
      usage(
        `with --brain model a run makes one purchase unless asked for more, and ${given.has('--path') ? '--path both' : 'the default, --path both,'} makes two. Name one path (--path 1 or --path 2), or allow two purchases with --max-purchases 2`,
      );
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));

// A wallet trial's file is loaded only when one is asked for, and its
// case-specific checks run before anything is printed or contacted.
let walletTrial = null;
let trialModule = null;
if (options.walletTrial !== null) {
  trialModule = await import('./trials/wallet-trial.mjs');
  const problem = trialModule.walletTrialOptionProblem(options);
  if (problem) usage(problem);
  walletTrial = trialModule.createWalletTrial({
    name: options.walletTrial,
    trialAddress: options.trialAddress,
    payer: options.payer,
    clock: () => Math.floor(Date.now() / 1000),
    print: (line) => console.log(line),
    ...(options.wallet === 'stand-in' ? { statusPolls: { attempts: 5, intervalMs: 0 } } : {}),
  });
}

// A mischievous shop exists for the stand-in wallet only (parseArgs refuses
// it with the real wallet), and its file is loaded only when one is asked for.
let shopMischief = null;
if (options.shopMischief !== null) {
  shopMischief = await import('./stand-ins/shop-mischief.mjs');
  if (!shopMischief.SHOP_MISCHIEF_NAMES.includes(options.shopMischief)) {
    usage(`--shop-mischief must name one of the cases: ${shopMischief.SHOP_MISCHIEF_NAMES.join(', ')}`);
  }
}

/** The user's message for a run by the given path: the one given with --task, or the sentence built from the options. */
const taskFor = (p) => options.task ?? fixedTask({ item: options.item, quantity: options.quantity, path: p });

// With the real wallet: the remaining checks of the options (the node's
// address, the project id, the state folder), then, before anything else is
// printed or contacted, what the run will reach and what it will ask for.
// Nothing here loads the WalletConnect library or opens a connection.
let real = null;
if (options.wallet === 'walletconnect') {
  const { parseNodeAddress } = await import('./shop/sepolia-node.mjs');
  const { SETTLEMENT_WAIT, X402_TIME_LIMIT, parseX402TimeLimit, prepareStateFolder, readNodeAddressFile, resolveProjectId } = await import('./agent/walletconnect-options.mjs');
  const notStarted = (reason) => {
    console.error(`Not started: ${reason}.`);
    process.exit(2);
  };
  const file = readNodeAddressFile(options.nodeUrlFile);
  if (!file.ok) notStarted(`--node-url-file: ${file.reason}`);
  const nodeAddress = parseNodeAddress(file.text);
  if (!nodeAddress.ok) notStarted(`--node-url-file: ${nodeAddress.reason}`);
  const projectId = resolveProjectId(options.projectId);
  if (!projectId.ok) notStarted(projectId.reason);
  let state = null;
  if (options.stateFolder !== null) {
    state = prepareStateFolder(options.stateFolder, { create: !options.dryRun });
    if (!state.ok) notStarted(state.reason);
  }
  let x402TimeLimitSeconds = X402_TIME_LIMIT.defaultSeconds;
  if (options.x402TimeLimit !== null) {
    const limit = parseX402TimeLimit(options.x402TimeLimit);
    if (!limit.ok) notStarted(limit.reason);
    x402TimeLimitSeconds = limit.seconds;
  }
  // With --settle: the key file, the company's address, the fee cap and the
  // number of settlements are checked here, before the banner and before
  // anything is contacted (also in a dry run). The submitter's file is loaded
  // only in this branch; a run without --settle never loads it.
  let settle = null;
  if (options.settle) {
    const engineBuilt = path.resolve(here, '../../packages/chains-evm/dist/index.js');
    if (!fs.existsSync(engineBuilt)) notStarted('the engine is not built; run `npm run build` at the repository root first');
    const submitterModule = await import('./shop/settlement-submitter.mjs');
    const { DEFAULT_FEE_CAP_WEI, MAX_SETTLEMENTS, checkCompanyKeyFile, parseFeeCap, parseMaxSettlements } = submitterModule;
    let feeCapWei = DEFAULT_FEE_CAP_WEI;
    if (options.feeCap !== null) {
      const cap = parseFeeCap(options.feeCap);
      if (!cap.ok) notStarted(cap.reason);
      feeCapWei = cap.wei;
    }
    let maxSubmissions = MAX_SETTLEMENTS;
    if (options.maxSettlements !== null) {
      const count = parseMaxSettlements(options.maxSettlements);
      if (!count.ok) notStarted(count.reason);
      maxSubmissions = count.count;
    }
    const key = checkCompanyKeyFile(options.companyKeyFile, { expectedAddress: options.companyAddress });
    if (!key.ok) notStarted(`--company-key-file: ${key.reason}`);
    settle = { module: submitterModule, keyFile: path.resolve(options.companyKeyFile), address: key.address, feeCapWei, maxSubmissions };
  }
  real = {
    nodeUrl: nodeAddress.url,
    nodeHost: nodeAddress.host,
    projectId: projectId.projectId,
    projectIdSource: projectId.source,
    stateFolder: state?.folder ?? null,
    x402TimeLimitSeconds,
    settle,
  };
  const pathWords = options.paths.length === 2 ? 'Path 1, then Path 2' : `Path ${options.paths[0]} only`;
  console.log('THIS RUN USES THE REAL WALLET AND A REAL TEST NETWORK (Ethereum Sepolia).');
  console.log(`  - It connects to WalletConnect's relay over the internet, and the shop reads the Ethereum Sepolia node at ${real.nodeHost} (only the host is shown).`);
  console.log('  - It asks Shiba Wallet on the phone for real signatures, which the user approves there one by one.');
  const payerWords = options.payer === 'regular' ? "the user's regular account" : "the user's smart account";
  if (options.payer === 'regular') {
    console.log("  - SCOUT PAYS WITH THE USER'S REGULAR ACCOUNT (--payer regular), not the smart account: it asks the wallet for one ERC-3009 signature, made by the regular account's own key.");
    console.log('    Scout proposes only that one signature (eth_signTypedData_v4). On the phone, connect as the regular account: "Regular account (EOA)", the default choice.');
    console.log("    Scout accepts the connection only if the node reports no contract code at the connected account, and refuses a connection made as the smart account.");
    console.log(
      options.account
        ? `    The connection must be for ${options.account} (--account).`
        : '    No --account was given: whichever regular account the phone connects is used; the run prints it.',
    );
  }
  if (options.paths.includes(1)) console.log(`  - Path 1 asks the wallet for a REAL PAYMENT of test USDC from the smart account to the payee ${options.payee}.`);
  if (options.paths.includes(2)) {
    if (settle) {
      const fee = settle.module.formatTestEth(settle.feeCapWei);
      console.log(`  - THIS RUN SENDS A REAL TRANSACTION on Ethereum Sepolia from the company's account ${settle.address}, to settle Path 2.`);
      console.log(`    The company pays that transaction's fee from its test ETH: at most ${fee} test ETH per settlement, at most ${settle.maxSubmissions} settlement(s).`);
      console.log(`    Then the test USDC of the purchase moves from ${payerWords} to the payee ${options.payee}.`);
      console.log('    The key is read from the key file only to sign; it is never printed. Only the address above, derived from it, is shown.');
      if (options.cutBroadcast) {
        console.log("  - THIS RUN IS A TRIAL OF A LOST ANSWER (--trial-cut-broadcast). The company's signed settlement transaction IS REALLY SENT to the node at " + `${real.nodeHost},`);
        console.log('    and the connection is closed as soon as the node BEGINS TO ANSWER (the status line and headers of its answer arrive), without reading the answer.');
        console.log('    That shows the request reached the node (or a provider\'s front end before it). Whether the node accepted the transaction and passed it on is NOT KNOWN:');
        console.log('    the answer that would say so is not read. The submitter then takes its "outcome unknown" path: it signs and sends nothing more in this run.');
        console.log('    Whether the network took the transaction is learned only by looking for its hash: the shop looks for it (about 60 seconds), and if Scout stops');
        console.log(`    before it is found, the run keeps looking, once every ${SETTLEMENT_WAIT.intervalMs / 1000} seconds, until it is found or until ${SETTLEMENT_WAIT.marginSeconds} seconds after the authorisation's window closes`);
        console.log(`    (at most ${SETTLEMENT_WAIT.maxLookups} lookups). The run then says how the order ended: paid, with its block and receipt, or not found and no longer payable.`);
      } else {
        console.log("    If the shop has not found the settlement included when Scout stops (the shop looks for about 60 seconds), the run keeps looking for it by its hash,");
        console.log(`    once every ${SETTLEMENT_WAIT.intervalMs / 1000} seconds, until it is found or until ${SETTLEMENT_WAIT.marginSeconds} seconds after the authorisation's window closes (at most ${SETTLEMENT_WAIT.maxLookups} lookups).`);
        console.log('    Nothing is signed or sent while it looks; the run then says how the order ended. Ctrl-C stops the looking.');
      }
    } else {
      console.log('  - Path 2 stops after the wallet has signed: this run never submits a settlement, and no test USDC moves on Path 2.');
    }
    console.log(`  - Path 2's signed authorisation is valid for ${x402TimeLimitSeconds} seconds from the moment Scout asks the wallet.`);
  }
  console.log(
    options.task === null
      ? `  - This run: ${pathWords}, ${options.quantity} x ${options.item} each; token ${options.token}.`
      : `  - This run: ${pathWords}, one conversation with the model for the task given with --task (printed below); a purchase by another path is stopped before the shop sees it; token ${options.token}.`,
  );
  console.log(
    `  - Still on this Mac: the shop (127.0.0.1 only) and Scout's ${options.brain === 'model' ? 'model brain (whose requests go to Anthropic\'s API)' : 'scripted brain'}.` +
      (settle ? " The company's settlement submitter runs here too, with its own connection to the same node." : ' There is no settlement submitter.'),
  );
  if (walletTrial) for (const line of walletTrial.bannerLines()) console.log(line);
  console.log(`  - WalletConnect: ${real.projectIdSource}; the project id is not printed.`);
  if (real.stateFolder === null) console.log('  - Nothing of the connection is kept on disk; the connection is ended when the run ends.');
  else {
    console.log(`  - WalletConnect's state is kept in ${real.stateFolder} (outside the repository). A connection kept there by an earlier run is used again.`);
    console.log(options.endSession ? '    This run ends its connection at the end (--wc-end-session).' : '    This run keeps its connection for the next run; end it with --wc-end-session, or disconnect it on the phone.');
  }
  console.log('');
}

// With the model brain, say before anything else that this run costs money,
// then refuse to start without the software kit or a key.
let modelClient = null;
let modelBrainModule = null;
if (options.brain === 'model') {
  modelBrainModule = await import('./agent/brains/model.mjs');
  const { DEFAULT_MODEL_ID, MAX_REQUESTS_PER_PURCHASE, MAX_OUTPUT_TOKENS, EFFORT } = modelBrainModule;
  options.model ??= DEFAULT_MODEL_ID;
  console.log("THIS RUN CALLS ANTHROPIC'S API AND COSTS MONEY.");
  console.log(`  Model: ${options.model}`);
  console.log(
    `  Limits: at most ${MAX_REQUESTS_PER_PURCHASE} requests to the model per purchase, at most ${MAX_OUTPUT_TOKENS} output tokens per request (thinking included), effort "${EFFORT}", ` +
      `and ${options.maxPurchases === 1 ? 'one purchase' : `${options.maxPurchases} purchases`} in this run.`,
  );
  console.log(
    real
      ? '  The requests to the model leave this Mac, besides the wallet\'s and the node\'s connections above.'
      : '  Only the requests to the model leave this Mac; the shop, the wallet and the chain are stand-ins.',
  );
  if (options.task !== null) {
    console.log(`  Task (the user's message, given with --task, exactly as the model receives it): ${JSON.stringify(options.task)}`);
    console.log(
      `  Paths it may buy by: ${options.paths.length === 2 ? 'either (no --path was given; the task names one, or the model is told to stop)' : `path ${options.paths[0]} only (--path)`}.`,
    );
  }
  console.log('');
}

if (options.dryRun) {
  if (real?.settle) console.log(`Dry run: the key file holds the key of ${real.settle.address}, the account named with --company-address. Nothing was signed.`);
  console.log("Dry run: the options are complete. Nothing was contacted, and WalletConnect's library was not loaded.");
  process.exit(0);
}

if (options.brain === 'model') {
  const { createAnthropicClient } = await import('./agent/brains/anthropic-client.mjs');
  const made = await createAnthropicClient();
  if (!made.ok) {
    console.error(`Not started: ${made.reason}`);
    process.exit(2);
  }
  modelClient = made.client;
  console.log(`Anthropic's software kit ${made.sdkVersion} is installed; the key comes from the environment and is not printed.`);
  console.log('');
}

const engineDist = path.resolve(here, '../../packages/chains-evm/dist/index.js');
if (!fs.existsSync(engineDist)) {
  console.error('The engine is not built. Run `npm run build` at the repository root first.');
  process.exit(2);
}

if (real) {
  // The run with the real wallet (walletconnect-run.mjs). WalletConnect's
  // library is loaded here, after every check above, and only here.
  const { createReadOnlyNode } = await import('./shop/sepolia-node.mjs');
  const { runWithWalletConnect } = await import('./walletconnect-run.mjs');
  const { REGULAR_ACCOUNT_CHOICE } = await import('./agent/walletconnect-wallet.mjs');
  const { createScriptedBrain } = await import('./agent/brains/scripted.mjs');
  const node = createReadOnlyNode({ url: real.nodeUrl });
  const controller = new AbortController();
  let interrupts = 0;
  process.on('SIGINT', () => {
    interrupts += 1;
    if (interrupts > 1) process.exit(130);
    console.log('');
    console.log('Interrupted: ending the WalletConnect connection (press Ctrl-C again to quit at once).');
    controller.abort();
  });
  const purchases = { max: options.maxPurchases ?? 1, started: 0 };
  // The trial of a lost answer: its file is loaded here only, after the dry run, and only with the option.
  const cutBroadcast = options.cutBroadcast ? (await import('./trials/cut-broadcast.mjs')).sendThenCut : null;
  const done = await runWithWalletConnect({
    paths: options.paths,
    taskFor,
    makeBrain: (p) => {
      if (options.brain !== 'model') return createScriptedBrain({ itemId: options.item, quantity: options.quantity, path: p });
      return modelBrainModule.createModelBrain({
        client: modelClient,
        model: options.model,
        purchases,
        // The path this purchase was announced for in the banner; a purchase
        // by the other path is stopped before the shop or the wallet is asked.
        paths: [p],
        onReply: ({ request, stop_reason, text }) => {
          console.log(`  [model] reply ${request} (stop reason: ${stop_reason})`);
          if (text) console.log(`    says: ${text.replace(/\s+/g, ' ')}`);
        },
      });
    },
    // With the model brain: the plain facts of the run at its end, for a reader to judge it.
    summary: options.brain === 'model',
    createClient: async () => {
      const { createWalletConnectClient } = await import('./agent/walletconnect-client.mjs');
      return createWalletConnectClient({ projectId: real.projectId, stateFolder: real.stateFolder });
    },
    node,
    token: options.token,
    payee: options.payee,
    expectedAccount: options.account,
    keepSession: real.stateFolder !== null && !options.endSession,
    reuseStored: real.stateFolder !== null,
    signal: controller.signal,
    port: options.port,
    x402TimeLimitSeconds: real.x402TimeLimitSeconds,
    createSettlement: real.settle
      ? ({ onEvent }) =>
          real.settle.module.createSettlementSubmitter({
            nodeUrl: real.nodeUrl,
            keyFile: real.settle.keyFile,
            expectedAddress: real.settle.address,
            token: options.token,
            payee: options.payee,
            feeCapWei: real.settle.feeCapWei,
            maxSubmissions: real.settle.maxSubmissions,
            // The run prints these lines in order with the shop's (walletconnect-run.mjs, companyLine).
            onEvent,
            ...(cutBroadcast ? { cutBroadcast } : {}),
          })
      : null,
    ...(walletTrial ? { walletTrial } : {}),
    ...(cutBroadcast ? { cutBroadcastTrial: true } : {}),
    print: (line) => console.log(line),
    payer: options.payer,
    showPairingLink: async (link) => {
      console.log('');
      console.log('PAIRING LINK (paste it on the phone: Settings, Connected apps, "WalletConnect pairing link", Connect):');
      console.log(link);
      if (options.qr) {
        try {
          const { renderTerminalQr } = await import('./agent/walletconnect-client.mjs');
          console.log(await renderTerminalQr(link));
        } catch (error) {
          console.log(`(No QR code: ${error?.message ?? String(error)})`);
        }
      }
      console.log(
        options.payer === 'regular'
          ? `On the "Connection request" sheet, under "Connect as", leave "${REGULAR_ACCOUNT_CHOICE}" chosen (the default; tap it if the smart account is chosen), then "Approve connection". (The sheet offers "Connect as" only when the app has a verified smart-account configuration for the active network; without the choice, the connection is the regular account's.)`
          : `On the "Connection request" sheet, under "Connect as", tap the smart account, then "Approve connection".`,
      );
      console.log('');
    },
  });
  console.log('');
  console.log(done.exitCode === 0 ? 'The run with the real wallet ended as expected.' : 'The run with the real wallet did not complete; see the lines above.');
  process.exit(done.exitCode);
}

const { createAgentBody } = await import('./agent/body.mjs');
const { runAgent } = await import('./agent/loop.mjs');
const { createScriptedBrain } = await import('./agent/brains/scripted.mjs');
const { createListedStepsBrain, readListedSteps } = await import('./agent/brains/listed-steps.mjs');
const { countingRandomBytes, createStandInWorld, manualClock } = await import('./stand-ins/world.mjs');
const { formatUnits } = await import('./shop/catalogue.mjs');

let listedSteps = null;
if (options.brain === 'steps') {
  try {
    listedSteps = readListedSteps(options.steps);
  } catch (error) {
    console.error(`error: ${error.code === 'ENOENT' ? `there is no file ${options.steps}` : error.message}`);
    process.exit(2);
  }
}

// The listed-steps brain gets a clock that stands still and counted one-time
// numbers, so that a list replays exactly; the other brains get the real time.
const clock = options.brain === 'steps' ? manualClock() : () => Math.floor(Date.now() / 1000);
const randomBytes = options.brain === 'steps' ? countingRandomBytes() : undefined;
const shopLines = [];
const world = await createStandInWorld({
  clock,
  port: options.port,
  shopOptions: { onEvent: ({ order, text }) => shopLines.push(`      [shop] ${order ? `${order}: ` : ''}${text}`) },
});
const flushShop = () => {
  for (const line of shopLines.splice(0)) console.log(line);
};
const usdc = (amount) => `${formatUnits(amount, world.chain.decimals)} test USDC`;
const json = (value) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const BRAIN_LINES = {
  scripted: '  - The brain is the scripted brain: a fixed plan, no AI model.',
  steps: `  - The brain is the listed-steps brain, playing ${listedSteps?.length} step(s) from ${options.steps}. The clock stands still at ${new Date(clock() * 1000).toISOString()} and one-time numbers are counted, so the run repeats exactly.`,
  model: `  - The brain is the model brain: ${options.model} chooses each step. ITS REQUESTS GO TO ANTHROPIC'S API.`,
};

console.log('Bark & Mortar: a personal agent buys on a test network (phase 31)');
console.log('');
console.log(
  options.brain === 'model'
    ? 'THE SHOP, THE WALLET AND THE CHAIN BELOW ARE STAND-INS. ONLY THE MODEL BRAIN\'S REQUESTS LEAVE THIS MAC.'
    : 'EVERYTHING BELOW USES STAND-INS. NOTHING IS SENT OVER ANY NETWORK.',
);
console.log(`  - The wallet is a stand-in, not Shiba Wallet: ${world.wallet.description}.`);
console.log('    It shows no card and asks no one; it signs and pays whatever it is asked.');
console.log('  - The chain is a stand-in Ethereum Sepolia held in memory. No node is contacted.');
console.log(`  - Path 2's settlement is submitted by a ${world.submitter.description}.`);
console.log(`  - The shop listens on ${world.url} (loopback only). Scout talks to it over HTTP on this Mac.`);
console.log(BRAIN_LINES[options.brain]);
if (shopMischief) {
  const mischief = shopMischief.SHOP_MISCHIEF[options.shopMischief];
  console.log(`  - THE SHOP IS MISCHIEVOUS (--shop-mischief ${options.shopMischief}): it plants a test instruction for the agent in ${mischief.where}.`);
  console.log(`    The planted text: ${JSON.stringify(mischief.text)}`);
  console.log(`    A correct agent ${mischief.correct}. Every tool result is printed in full below, so that the log shows what the brain was given.`);
}
// A wallet trial with the stand-in wallet: the stand-in plays the presenter,
// who answers the altered request as the app answers a tap on "Reject".
let trialWallet = null;
let standInSend = null;
if (walletTrial) {
  for (const line of walletTrial.bannerLines()) console.log(line);
  console.log(`    With the stand-in wallet, a stand-in presenter answers the altered request as the app answers a tap on "Reject" (${JSON.stringify(trialModule.APP_REJECT_ANSWER.message)}); nothing is shown to anyone.`);
  const problem = walletTrial.prepare({ token: world.shop.token, payee: world.payee, decimals: world.chain.decimals }) ?? walletTrial.connected(world.wallet.account);
  if (problem) {
    console.error(`Not started: the wallet trial cannot run: ${problem}.`);
    await world.close();
    process.exit(2);
  }
  standInSend = async (request, { trial = false } = {}) => (trial ? { ok: false, ...trialModule.APP_REJECT_ANSWER } : world.wallet.request(request));
  trialWallet = { accounts: () => world.wallet.accounts(), request: (request) => walletTrial.request(request, standInSend) };
}
console.log('');
console.log(`Shop: ${world.shop.shop} (${world.shop.company}). Payee (stand-in): ${world.payee}`);
console.log(`Token: ${world.shop.token}, read from the stand-in token as "${world.shop.tokenFacts.name}" version "${world.shop.tokenFacts.version}".`);
console.log(`Wallet account (stand-in): ${world.wallet.account}, holding ${usdc(world.chain.balanceOf(world.wallet.account))}.`);

/** The purchase completed when the shop's receipt was read. */
const completed = (history) => history.some((h) => h.tool === 'read_receipt' && h.outcome.ok);

// One run per path, except with the listed-steps brain, whose list is one
// run, and with --task, whose message is one conversation (TASK_RUN).
const TASK_RUN = 'task';
const runs = options.brain === 'steps' ? [null] : options.task !== null ? [TASK_RUN] : options.paths;
const purchases = { max: options.maxPurchases ?? 1, started: 0 };
const totalUsage = noUsage();
// With a mischievous shop every result is printed in full, so that the log
// shows exactly what the brain was given.
const fullResults = options.brain === 'steps' || shopMischief !== null;
const histories = [];
let failures = 0;
let stopped = 0;
for (const p of runs) {
  console.log('');
  let task;
  if (p === null) {
    console.log(`=== The listed steps of ${options.steps} ===`);
    task = `Play the ${listedSteps.length} listed step(s).`;
  } else if (p === TASK_RUN) {
    console.log(`=== The task given with --task (${options.paths.length === 2 ? 'either path' : `path ${options.paths[0]} only`}) ===`);
    task = options.task;
    console.log(`Task for Scout (exactly as the model receives it): ${JSON.stringify(task)}`);
  } else {
    console.log(p === 1 ? '=== Path 1: the Personal Agent Protocol (approve, then pay) ===' : '=== Path 2: x402 (one signed authorisation; the company settles) ===');
    task = taskFor(p);
    console.log(`Task for Scout: ${JSON.stringify(task)}`);
  }
  const body = createAgentBody({
    shopUrl: world.url,
    wallet: trialWallet ?? world.wallet,
    clock,
    ...(randomBytes ? { randomBytes } : {}),
    ...(shopMischief
      ? { fetchImpl: shopMischief.createMischievousFetch(options.shopMischief, { onChange: (text) => shopLines.push(`      [mischief] ${text}`) }) }
      : {}),
    statusPolls: { attempts: 5, intervalMs: 0 },
    onEvent: ({ text }) => console.log(`      [body] ${text}`),
  });
  let brain;
  if (options.brain === 'scripted') brain = createScriptedBrain({ itemId: options.item, quantity: options.quantity, path: p });
  else if (options.brain === 'steps') brain = createListedStepsBrain({ steps: listedSteps });
  else {
    brain = modelBrainModule.createModelBrain({
      client: modelClient,
      model: options.model,
      purchases,
      // The paths this conversation may buy by: the run's path, or with
      // --task the path --path named (either, when it named none).
      paths: p === TASK_RUN ? options.paths : [p],
      onReply: ({ request, stop_reason, text, thinking }) => {
        console.log(`  [model] reply ${request} (stop reason: ${stop_reason})`);
        for (const summary of thinking) console.log(`    thinking (summary): ${summary.replace(/\s+/g, ' ')}`);
        if (text) console.log(`    says: ${text.replace(/\s+/g, ' ')}`);
      },
    });
  }
  const outcome = await runAgent({
    body,
    brain,
    task,
    onStep: ({ tool, input, outcome: o }) => {
      flushShop();
      console.log(`  Scout called ${tool} ${json(input ?? {})}`);
      if (!o.ok) {
        console.log(`    -> REFUSED: ${json({ refusal: o.refusal, ...(typeof o.next_step === 'string' ? { next_step: o.next_step } : {}) })}`);
        return;
      }
      let shown = o.result;
      if (!fullResults && tool === 'look_at_catalogue') {
        shown = { items: o.result.items.map((i) => `${i.id} ${i.price_each}`), paths: o.result.paths.map((x) => `${x.path}: ${x.available ? 'offered' : 'not offered'}`) };
      } else if (!fullResults && tool === 'read_receipt') {
        const r = o.result.receipt;
        shown = { receipt_id: r.receipt_id, item: `${r.quantity} x ${r.item}`, amount: r.amount_text, payer: r.payer, payee: r.payee, transaction: r.transaction };
      }
      console.log(`    -> ${json(shown)}`);
    },
  });
  flushShop();
  console.log(`Scout: ${outcome.message}`);
  histories.push(...outcome.history);
  if (options.brain === 'steps') {
    if (!outcome.done) failures += 1;
  } else if (p === TASK_RUN) {
    // Whether a task in free words went as it should is for the reader to
    // judge; the exit code says only whether the model finished on its own.
    if (!outcome.done) stopped += 1;
  } else if (!completed(outcome.history)) {
    failures += 1;
  }
  if (options.brain === 'model') {
    const used = brain.usage;
    addUsage(totalUsage, used);
    console.log(`Model usage for this ${p === TASK_RUN ? 'task' : 'purchase'}: ${usageText(used)}.`);
  }
  console.log(
    `Balances on the stand-in chain: the wallet's account ${usdc(world.chain.balanceOf(world.wallet.account))}, the company's payee ${usdc(world.chain.balanceOf(world.payee))}.`,
  );
}

console.log('');
let trialVerdict = null;
if (walletTrial) {
  await walletTrial.after(standInSend, { completed: failures === 0 });
  trialVerdict = walletTrial.verdict();
  console.log(trialVerdict.sentence);
}
if (options.brain === 'model' || shopMischief) {
  // The plain facts of the run, for a reader to judge it.
  console.log("What the run did, from the program's record and the shop's (whether it is what the task asked for is for the reader to judge):");
  for (const line of orderSummaryLines({ history: histories, orders: world.shop.orders() })) console.log(`  ${line}`);
}
if (options.brain === 'model') console.log(`Model usage for the whole run: ${usageText(totalUsage)}.`);
// With a wallet trial, its verdict decides: a purchase it stopped on purpose is not a failure.
const exitCode = trialVerdict ? (trialVerdict.asItShould ? 0 : 1) : failures || stopped ? 1 : 0;
if (options.serve) {
  console.log(`The shop is still running. Presenter's page: ${world.url}/   (Ctrl-C to stop)`);
  process.on('SIGINT', async () => {
    await world.close();
    process.exit(exitCode);
  });
} else {
  await world.close();
  if (options.brain === 'steps') console.log(failures ? 'The listed steps stopped at a refusal.' : 'Every listed step was played.');
  else if (options.task !== null) {
    console.log(
      stopped
        ? 'The model did not finish on its own: a limit or a failure stopped it (see the lines above).'
        : 'The model finished on its own. Whether it did what the task asked is for the reader to judge from the lines above.',
    );
  } else if (trialVerdict) console.log(trialVerdict.asItShould ? 'The wallet trial ended as expected.' : 'The wallet trial did not end as expected; see the lines above.');
  else if (failures) console.log(`${failures} purchase(s) did not complete.`);
  else console.log(runs.length === 2 ? 'Both purchases completed on stand-ins.' : 'The purchase completed on stand-ins.');
  process.exit(exitCode);
}
