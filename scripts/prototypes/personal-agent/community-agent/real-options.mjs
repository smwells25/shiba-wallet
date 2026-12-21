// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The options of the community agent's real mode (real-run.mjs, slice
// p32-6g; see README.md in this folder), their checks, the name the
// connection gives itself, and the banner. Nothing here contacts anything,
// starts a process or loads third-party code: the node-address file is read
// (its value is never printed; only its host is shown), and the clone is
// looked at by its files only (src/agent.ts and .git), without git.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNodeAddress } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import { readNodeAddressFile, resolveProjectId } from '../../../../demo/agent-purchase/agent/walletconnect-options.mjs';
import { CATALOGUE, COMPANY, SHOP } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { PINNED_COMMIT } from './compare.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** This checkout (a worktree or the main checkout). */
export const CHECKOUT = path.resolve(HERE, '../../../..');
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * The name, description and address the connection gives the phone (the
 * proposer's metadata; see signClientOptions in
 * demo/agent-purchase/agent/walletconnect-client.mjs). The phone's
 * "Connection request" sheet shows the name, the address and the
 * description, and every later sheet shows the name as "From dApp". None of
 * the three is checked by anyone: the app says so in its own line ("Its name
 * and URL are what the dApp says about itself", describeVerifyContext in
 * app/src/wallet/walletconnect.ts). The address is under .example, a name
 * reserved for examples (RFC 2606), so it names no real site; no icon.
 */
export const COMMUNITY_AGENT_METADATA = Object.freeze({
  name: 'Community agent (Personal Agent Protocol, demonstration)',
  description:
    "A demonstration on a test network: the Personal Agent Protocol's community agent, run by the Shiba Wallet project's wrapper, " +
    'buys at Bark & Mortar, the shop of Shiba Supply Co. The shop and company names are made up, and this name is what the app says about itself.',
  url: 'https://community-agent.shiba-supply-co.example',
  icons: Object.freeze([]),
});

/** The one item the real mode buys, one of it, by Path 1 (the demonstration's catalogue). */
export const REAL_ITEM = CATALOGUE.find((i) => i.id === 'squeaky-bone');
export const REAL_QUANTITY = 1;

/**
 * The wallet interface's bounds in the real mode: one approval and one
 * payment, for the one scenario the driver runs ("purchase"), two requests
 * in all.
 */
export const REAL_LIMITS = Object.freeze({ approvalsPerScenario: 1, paymentsPerScenario: 1, total: 2 });

/** Every option, each with whether it takes a value. */
export const REAL_OPTIONS = Object.freeze({
  '--run-dir': true,
  '--node-url-file': true,
  '--token': true,
  '--payee': true,
  '--wc-project-id': true,
  '--account': true,
  '--clone': true,
  '--dry-run': false,
});

/** The options that must be given. */
export const REQUIRED = Object.freeze(['--run-dir', '--node-url-file', '--token', '--payee', '--wc-project-id']);

export const USAGE =
  'usage: node scripts/prototypes/personal-agent/community-agent/real-run.mjs --run-dir <folder outside /Users> --node-url-file <file> ' +
  '--token <0x...> --payee <0x...> --wc-project-id app|<32 hex digits> [--account <0x...>] [--clone <the agent clone>] [--dry-run]';

/** Reads the command line. Answers { ok: true, options } or { ok: false, reason }. */
export function parseRealArguments(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i];
    if (!(name in REAL_OPTIONS)) return { ok: false, reason: `${JSON.stringify(name)} is not an option of the real mode` };
    if (name in options) return { ok: false, reason: `${name} is given twice` };
    if (REAL_OPTIONS[name]) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return { ok: false, reason: `${name} needs a value` };
      options[name] = value;
      i += 1;
    } else options[name] = true;
  }
  for (const name of REQUIRED) if (!(name in options)) return { ok: false, reason: `${name} must be given` };
  return {
    ok: true,
    options: {
      runDir: options['--run-dir'],
      nodeUrlFile: options['--node-url-file'],
      token: options['--token'],
      payee: options['--payee'],
      wcProjectId: options['--wc-project-id'],
      account: options['--account'] ?? null,
      clone: options['--clone'] ?? null,
      dryRun: options['--dry-run'] === true,
    },
  };
}

/**
 * The main checkout of a checkout, read from its files without git: the
 * checkout itself when its .git is a folder; for a worktree, whose .git is a
 * file "gitdir: <path>", the folder above the common git folder that the
 * worktree's commondir file names. Answers the path or null.
 */
export function mainCheckoutOf(checkout) {
  const dotGit = path.join(checkout, '.git');
  let stat;
  try {
    stat = fs.statSync(dotGit);
  } catch {
    return null;
  }
  if (stat.isDirectory()) return checkout;
  const gitdir = /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim();
  if (!gitdir) return null;
  const absoluteGitdir = path.resolve(checkout, gitdir);
  let common;
  try {
    common = fs.readFileSync(path.join(absoluteGitdir, 'commondir'), 'utf8').trim();
  } catch {
    return null;
  }
  return path.dirname(path.resolve(absoluteGitdir, common));
}

/**
 * Checks every option without contacting anything or starting a process.
 * Answers { ok: true, real } or { ok: false, reason }.
 */
export function checkRealOptions(options, { checkout = CHECKOUT } = {}) {
  const no = (reason) => ({ ok: false, reason });
  const runDir = path.resolve(options.runDir);
  if (runDir === '/Users' || runDir.startsWith('/Users/')) return no(`--run-dir must lie outside /Users (the sandbox denies reads under /Users), not ${runDir}`);
  if (runDir === '/' || runDir.split('/').length < 4) return no(`--run-dir must be a folder of its own, at least three levels below / (got ${runDir})`);
  let runStat;
  try {
    runStat = fs.statSync(runDir);
  } catch {
    return no(`--run-dir: there is no folder ${runDir}`);
  }
  if (!runStat.isDirectory()) return no(`--run-dir: ${runDir} is not a folder`);
  const file = readNodeAddressFile(options.nodeUrlFile);
  if (!file.ok) return no(`--node-url-file: ${file.reason}`);
  const node = parseNodeAddress(file.text);
  if (!node.ok) return no(`--node-url-file: ${node.reason}`);
  for (const [name, value] of [
    ['--token', options.token],
    ['--payee', options.payee],
  ]) {
    if (!ADDRESS.test(value ?? '')) return no(`${name} must be an address (0x and 40 hex digits)`);
  }
  if (options.account !== null && !ADDRESS.test(options.account)) return no('--account must be an address (0x and 40 hex digits)');
  const mainCheckout = mainCheckoutOf(checkout);
  if (!mainCheckout) return no(`the main checkout of ${checkout} cannot be found from its .git file`);
  const clone = path.resolve(options.clone ?? path.join(mainCheckout, '.local', 'p30', 'third-party', 'poppy-agent'));
  if (!fs.existsSync(path.join(clone, 'src', 'agent.ts')) || !fs.existsSync(path.join(clone, '.git'))) {
    return no(`--clone: ${clone} is not the community agent's clone (it has no src/agent.ts or no .git)`);
  }
  const projectId = resolveProjectId(options.wcProjectId);
  if (!projectId.ok) return no(projectId.reason);
  return {
    ok: true,
    real: {
      runDir,
      nodeUrl: node.url,
      nodeHost: node.host,
      token: options.token,
      payee: options.payee,
      account: options.account,
      clone,
      checkout,
      mainCheckout,
      projectId: projectId.projectId,
      projectIdSource: projectId.source,
      dryRun: options.dryRun,
    },
  };
}

/** Minutes, rounded up, for the banner. */
const minutes = (ms) => Math.ceil(ms / 60_000);

/**
 * What the real mode will do, said before anything is contacted. Every line
 * is true of the code that follows (real-run.mjs, runRealMode).
 *
 * @param {object} real checkRealOptions's answer
 * @param {{ walletApproveMs: number, walletPayMs: number, driverMs: number }} waits the real mode's waits (REAL_WAITS)
 */
export function bannerLines(real, waits) {
  return [
    "THIS RUN USES THE REAL WALLET AND A REAL TEST NETWORK (Ethereum Sepolia), WITH THE PERSONAL AGENT PROTOCOL'S COMMUNITY AGENT AS THE BUYER.",
    `  - The community agent: the clone in ${real.clone}, which must be at commit ${PINNED_COMMIT} with a clean tree before the run and again after the agent's process has ended. Its code runs only inside a macOS sandbox, on this Mac, that lets it connect to two ports of 127.0.0.1 (the shop and this run's wallet interface) and nothing else; a probe in the same profile proves that before the agent starts.`,
    `  - The node: ${real.nodeHost} (only the host is shown). The shop and this run read it directly, with read methods only; nothing is sent through it.`,
    `  - The shop: the demonstration's ${SHOP} (${COMPANY}), on 127.0.0.1, selling ${REAL_QUANTITY} ${REAL_ITEM.name} for ${REAL_ITEM.price} base units of the token ${real.token}, paid to ${real.payee}. It submits nothing.`,
    `  - THIS RUN ASKS THE WALLET FOR ONE APPROVAL AND ONE REAL PAYMENT of test USDC (the token above) from the user's SMART account to ${real.payee}, which the wallet sends through its bundler (Path 1 of the Personal Agent Protocol). The wallet interface asks the wallet for at most ${REAL_LIMITS.approvalsPerScenario} approval and ${REAL_LIMITS.paymentsPerScenario} payment, ${REAL_LIMITS.total} requests in all, and only for an operation that matches the line above.`,
    `    On the phone, connect as the smart account. The connection calls itself "${COMMUNITY_AGENT_METADATA.name}".${real.account ? ` It must be for ${real.account}.` : ''}`,
    "  - No key of this project is used: the company sends nothing (no settlement submitter), and the community agent signs its own requests with a key it makes for this run and does not keep.",
    `  - It connects to WalletConnect's relay over the internet (${real.projectIdSource}; the project id is not printed). The pairing link is shown on this console only and never written to a file.`,
    `  - The waits: the agent's driver waits at most ${minutes(waits.walletApproveMs)} minutes for the approval and ${minutes(waits.walletPayMs)} minutes for the payment from the wallet interface, and the driver is stopped after ${minutes(waits.driverMs)} minutes in all.`,
    '  - When it ends it stops every process and listener it started, shows that nothing listens on their ports, checks the clone again, and reads the payment\'s transaction from the node itself.',
    '',
  ];
}
// demo:agent-purchase end
