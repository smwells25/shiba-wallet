// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The options of the real mode (real-run.mjs, slice p32-5d; see README.md in
// this folder), their checks, and the banner. Nothing here reads the key,
// contacts anything or loads third-party code: the checks look at the key
// file's place, kind, owner and permissions only (its content is read by the
// signer alone, after the node has said which chain it serves), read the
// node-address file (never printed; only its host is shown), and read x402's
// package.json files in the run folder to see that the packages are built.

import fs from 'node:fs';
import path from 'node:path';
import { parseNodeAddress } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import { readNodeAddressFile, resolveProjectId } from '../../../../demo/agent-purchase/agent/walletconnect-options.mjs';
import { DEFAULT_FEE_CAP_WEI, MAX_SETTLEMENTS, REPOSITORY_ROOT, formatTestEth, keyFileLocationProblem, parseFeeCap, parseMaxSettlements } from '../../../../demo/agent-purchase/shop/settlement-submitter.mjs';
import { CATALOGUE } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { checkBuiltPackages, PORTS, X402_COMMIT } from './processes.mjs';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Every option, each with whether it takes a value. */
export const REAL_OPTIONS = Object.freeze({
  '--run-dir': true,
  '--node-url-file': true,
  '--company-key-file': true,
  '--company-address': true,
  '--token': true,
  '--payee': true,
  '--fee-cap': true,
  '--max-settlements': true,
  '--payer': true,
  '--account': true,
  '--wc-project-id': true,
  '--dry-run': false,
});

/** The options that must be given. */
export const REQUIRED = Object.freeze(['--run-dir', '--node-url-file', '--company-key-file', '--company-address', '--token', '--payee', '--payer', '--wc-project-id']);

export const USAGE =
  'usage: node scripts/prototypes/personal-agent/x402-reference/real-run.mjs --run-dir <x402 run folder> --node-url-file <file> ' +
  '--company-key-file <file> --company-address <0x...> --token <0x...> --payee <0x...> --payer regular|smart --wc-project-id app|<32 hex digits> ' +
  '[--account <0x...>] [--fee-cap <test ETH>] [--max-settlements 1|2] [--dry-run]';

/** The one item x402's server sells in this mode, and its price in base units (the demonstration's catalogue). */
export const REAL_ITEM = CATALOGUE.find((i) => i.id === 'squeaky-bone');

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
      companyKeyFile: options['--company-key-file'],
      companyAddress: options['--company-address'],
      token: options['--token'],
      payee: options['--payee'],
      feeCap: options['--fee-cap'] ?? null,
      maxSettlements: options['--max-settlements'] ?? null,
      payer: options['--payer'],
      account: options['--account'] ?? null,
      wcProjectId: options['--wc-project-id'],
      dryRun: options['--dry-run'] === true,
    },
  };
}

/**
 * The key file's place, kind, owner and permissions, by the rules of the
 * demonstration's settlement submitter (settlement-submitter.mjs,
 * readKeyBytes, rules 1 to 3), WITHOUT reading its content. Answers null or
 * the sentence that says why not.
 */
export function keyFileMetadataProblem(file, repositoryRoot = REPOSITORY_ROOT) {
  const resolved = path.resolve(file);
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    return `there is no file ${resolved}`;
  }
  if (stat.isSymbolicLink()) return `${resolved} is a symbolic link; name the key file itself, so that where it lies can be checked`;
  if (!stat.isFile()) return `${resolved} is not a regular file`;
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) return `${resolved} belongs to another user of this Mac; the key file must be your own`;
  if ((stat.mode & 0o077) !== 0) return `${resolved} can be read or changed by other users of this Mac (its permissions are ${(stat.mode & 0o777).toString(8)}); make it readable by its owner only (chmod 600)`;
  return keyFileLocationProblem(fs.realpathSync(resolved), fs.realpathSync(repositoryRoot));
}

/**
 * Checks every option without reading the key or contacting anything.
 * Answers { ok: true, real } or { ok: false, reason }.
 */
export function checkRealOptions(options, { repositoryRoot = REPOSITORY_ROOT } = {}) {
  const no = (reason) => ({ ok: false, reason });
  const runDir = path.resolve(options.runDir);
  if (runDir === '/Users' || runDir.startsWith('/Users/')) return no(`--run-dir must lie outside /Users (the sandbox denies reads under /Users), not ${runDir}`);
  if (!fs.existsSync(runDir)) return no(`--run-dir: there is no folder ${runDir}`);
  const built = checkBuiltPackages(runDir);
  if (!built.ok) return no(`--run-dir: ${built.reason}`);
  // The same file for both would have the key read as a node address: refused before either is opened.
  const samePlace = (a, b) => {
    if (path.resolve(a) === path.resolve(b)) return true;
    try {
      return fs.realpathSync(a) === fs.realpathSync(b);
    } catch {
      return false;
    }
  };
  if (samePlace(options.companyKeyFile, options.nodeUrlFile)) return no('--company-key-file and --node-url-file name the same file');
  const file = readNodeAddressFile(options.nodeUrlFile);
  if (!file.ok) return no(`--node-url-file: ${file.reason}`);
  const node = parseNodeAddress(file.text);
  if (!node.ok) return no(`--node-url-file: ${node.reason}`);
  const keyProblem = keyFileMetadataProblem(options.companyKeyFile, repositoryRoot);
  if (keyProblem) return no(`--company-key-file: ${keyProblem}`);
  for (const [name, value] of [
    ['--company-address', options.companyAddress],
    ['--token', options.token],
    ['--payee', options.payee],
  ]) {
    if (!ADDRESS.test(value)) return no(`${name} must be an address (0x and 40 hex digits)`);
  }
  if (options.account !== null && !ADDRESS.test(options.account)) return no('--account must be an address (0x and 40 hex digits)');
  if (options.payer !== 'regular' && options.payer !== 'smart') return no('--payer must be "regular" or "smart"');
  let feeCapWei = DEFAULT_FEE_CAP_WEI;
  if (options.feeCap !== null) {
    const cap = parseFeeCap(options.feeCap);
    if (!cap.ok) return no(cap.reason);
    feeCapWei = cap.wei;
  }
  let maxSettlements = MAX_SETTLEMENTS;
  if (options.maxSettlements !== null) {
    const count = parseMaxSettlements(options.maxSettlements);
    if (!count.ok) return no(count.reason);
    maxSettlements = count.count;
  }
  const projectId = resolveProjectId(options.wcProjectId);
  if (!projectId.ok) return no(projectId.reason);
  return {
    ok: true,
    real: {
      runDir,
      builtLines: built.lines,
      nodeUrlFile: path.resolve(options.nodeUrlFile),
      nodeUrl: node.url,
      nodeHost: node.host,
      keyFile: path.resolve(options.companyKeyFile),
      companyAddress: options.companyAddress,
      token: options.token,
      payee: options.payee,
      feeCapText: formatTestEth(feeCapWei),
      feeCapWei,
      maxSettlements,
      payer: options.payer,
      account: options.account,
      projectId: projectId.projectId,
      projectIdSource: projectId.source,
      dryRun: options.dryRun,
    },
  };
}

/** What the real mode will do, said before anything is contacted. Every line is true of the code that follows. */
export function bannerLines(real) {
  const payer = real.payer === 'regular' ? "the user's REGULAR account" : "the user's SMART account";
  return [
    "THIS RUN USES THE REAL WALLET, A REAL TEST NETWORK (Ethereum Sepolia) AND x402's REFERENCE FACILITATOR AND SERVER.",
    `  - x402's packages: the build of x402 commit ${X402_COMMIT} in ${real.runDir} (slice p32-5b); their code runs only inside macOS sandboxes, on this Mac.`,
    `  - The node: ${real.nodeHost} (only the host is shown). This run reads it directly, and x402's facilitator reads it only through this project's forwarder on 127.0.0.1:${PORTS.forwarder}, which passes reads on and refuses sending and signing.`,
    `  - The company's key is read by this project's settlement signer alone (127.0.0.1:${PORTS.signer}, not sandboxed), and only after the node has said it serves Ethereum Sepolia. It is never printed; only the account ${real.companyAddress} is shown. x402's facilitator holds no key and cannot read the key file.`,
    `  - THIS RUN SENDS A REAL TRANSACTION on Ethereum Sepolia from the company's account ${real.companyAddress}, if the wallet signs and x402 verifies the payment: at most ${real.maxSettlements} settlement(s), each with a worst-case fee of at most ${real.feeCapText} test ETH, paid by the company in test ETH.`,
    `  - Scout buys one ${REAL_ITEM.name} for ${REAL_ITEM.price} base units of the token ${real.token}, paid to ${real.payee}, from ${payer}, through x402's exact scheme (an ERC-3009 authorisation the wallet signs).`,
    real.payer === 'regular'
      ? `    On the phone, connect as the regular account ("Regular account (EOA)"); Scout accepts the connection only if the node reports no contract code at it.${real.account ? ` The connection must be for ${real.account}.` : ''}`
      : `    On the phone, connect as the smart account.${real.account ? ` The connection must be for ${real.account}.` : ''}`,
    "    If x402 broadcasts the settlement but does not see it included in its wait, x402's server answers Scout with a refusal (settlement_pending); this run then keeps looking for that transaction by its hash, at most until the authorisation's window has closed, and says how the order ended. Nothing is signed or sent while it looks.",
    `  - It connects to WalletConnect's relay over the internet (${real.projectIdSource}; the project id is not printed), and asks Shiba Wallet on the phone for one signature.`,
    `  - When it ends it stops every process it started, shows that nothing listens on 127.0.0.1:${PORTS.server}, ${PORTS.facilitator}, ${PORTS.forwarder} or ${PORTS.signer}, and has the signer report whether its key appears in any file the run wrote.`,
    '',
  ];
}
// demo:agent-purchase end
