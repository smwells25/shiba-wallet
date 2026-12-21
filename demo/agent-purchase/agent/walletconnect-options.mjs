// The checks run.mjs makes on the options of a run with the real wallet,
// before anything is loaded or contacted. Nothing here loads the WalletConnect
// library, reaches a network, or prints a value it reads.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The repository's root (the demonstration lives in demo/agent-purchase/). */
export const REPOSITORY_ROOT = path.resolve(here, '../../..');

/** The app's WalletConnect module, which holds the app's built-in project id. */
export const APP_WALLETCONNECT_SOURCE = path.join(REPOSITORY_ROOT, 'app', 'src', 'wallet', 'walletconnect.ts');

/**
 * The one line of the app's source that holds the built-in project id. The id
 * is read from there at run time when the caller asks for it (--wc-project-id
 * app); it is not copied into this folder.
 */
const APP_PROJECT_ID_LINE = /^export const DEFAULT_WC_PROJECT_ID = '([0-9a-f]{32})';$/gm;

const PROJECT_ID = /^[0-9a-f]{32}$/;

/**
 * Reads the app's built-in WalletConnect project id from the app's source.
 * Answers { ok: true, projectId } or { ok: false, reason }; never prints it.
 *
 * @param {string} [source] the source text (the checks pass one); read from the app when absent
 */
export function readAppProjectId(source = null) {
  let text = source;
  if (text === null) {
    try {
      text = fs.readFileSync(APP_WALLETCONNECT_SOURCE, 'utf8');
    } catch {
      return { ok: false, reason: `the app's source ${path.relative(REPOSITORY_ROOT, APP_WALLETCONNECT_SOURCE)} cannot be read` };
    }
  }
  const matches = [...text.matchAll(APP_PROJECT_ID_LINE)];
  if (matches.length !== 1) {
    return {
      ok: false,
      reason: `the app's source ${path.relative(REPOSITORY_ROOT, APP_WALLETCONNECT_SOURCE)} has ${matches.length} lines of the form "export const DEFAULT_WC_PROJECT_ID = '<32 hex digits>';" where exactly one was expected`,
    };
  }
  return { ok: true, projectId: matches[0][1] };
}

/**
 * The project id to use: "app" for the app's built-in id, or 32 lower-case
 * hex digits. Answers { ok: true, projectId, source } or { ok: false, reason }.
 */
export function resolveProjectId(option) {
  if (option === 'app') {
    const read = readAppProjectId();
    return read.ok ? { ok: true, projectId: read.projectId, source: "the app's built-in project id, read from app/src/wallet/walletconnect.ts" } : read;
  }
  if (typeof option === 'string' && PROJECT_ID.test(option)) return { ok: true, projectId: option, source: 'the project id given with --wc-project-id' };
  return { ok: false, reason: '--wc-project-id must be "app" (the app\'s built-in id) or a project id of 32 lower-case hex digits' };
}

/**
 * Reads the node address from a file of one line. The value is never part of
 * any answer's reason. Answers { ok: true, text } or { ok: false, reason }.
 */
export function readNodeAddressFile(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return { ok: false, reason: `there is no file ${file}` };
  }
  if (!stat.isFile()) return { ok: false, reason: `${file} is not a file` };
  if (stat.size > 2048) return { ok: false, reason: `${file} is larger than 2 KiB; it must hold the node address only` };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length !== 1) return { ok: false, reason: `${file} must hold exactly one line, the node address (it holds ${lines.length})` };
  return { ok: true, text: lines[0].trim() };
}

/** True when `inner` is `outer` or lies inside it. */
function inside(outer, inner) {
  const relative = path.relative(outer, inner);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Checks the folder a run keeps WalletConnect's state in (--wc-state), and
 * creates it, private to the user, when it does not exist (unless `create`
 * is false, as in a dry run). The folder must
 * lie outside the repository, so that nothing of a session can be committed.
 * Answers { ok: true, folder, created } or { ok: false, reason }.
 */
export function prepareStateFolder(option, { repositoryRoot = REPOSITORY_ROOT, create = true } = {}) {
  if (typeof option !== 'string' || option.trim() === '') return { ok: false, reason: '--wc-state needs a folder' };
  const folder = path.resolve(option);
  let real = folder;
  try {
    real = fs.realpathSync(folder);
  } catch {
    // Not there yet: checked by its resolved path, then created.
  }
  const root = fs.realpathSync(repositoryRoot);
  if (inside(root, real) || inside(repositoryRoot, folder)) {
    return { ok: false, reason: `--wc-state must name a folder outside the repository (${folder} is inside it), so that nothing of a WalletConnect session can be committed` };
  }
  if (fs.existsSync(folder)) {
    const stat = fs.statSync(folder);
    if (!stat.isDirectory()) return { ok: false, reason: `--wc-state: ${folder} is not a folder` };
    if ((stat.mode & 0o077) !== 0) {
      return { ok: false, reason: `--wc-state: ${folder} can be read by other users of this Mac; make it private first (chmod 700 on it)` };
    }
    return { ok: true, folder, created: false };
  }
  if (!create) return { ok: true, folder, created: false, wouldCreate: true };
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.chmodSync(folder, 0o700);
  return { ok: true, folder, created: true };
}

/**
 * How long Path 2's signed authorisation stays valid in a run with the real
 * wallet: the shop's x402 time limit (maxTimeoutSeconds), counted from the
 * moment Scout asks the wallet. The stand-in runs keep the shop's own default
 * of two minutes (shop.mjs).
 *  - Default five minutes: at the first pairing (docs/phases/phase-31.md,
 *    "p31-6c, the first pairing") the two minutes ran out while Path 1's
 *    result sheet was still up and the card was being read. Five minutes is
 *    also how long Scout waits for the wallet's answer to a request
 *    (agent/walletconnect-wallet.mjs, TIME_LIMITS.userRequestMs).
 *  - At least two minutes, the shop's own default; less would leave almost no
 *    time to read the card, since the company's submitter also refuses to sign
 *    in the last minute of the window (shop/settlement-submitter.mjs,
 *    MIN_WINDOW_LEFT_SECONDS).
 *  - At most nine minutes: an order is open for ten minutes from the moment it
 *    is started (shop.mjs, orderLifetimeSeconds), and the window starts later,
 *    when Scout asks the wallet; nine minutes leaves Scout a minute between
 *    the two, so that in an ordinary run the authorisation does not outlive
 *    the order it pays for. That is far below the thirty days after which the
 *    wallet's ERC-3009 card warns about a long window
 *    (app/src/wallet/typed-data-summary.ts, FAR_FUTURE_SECONDS).
 */
export const X402_TIME_LIMIT = Object.freeze({ defaultSeconds: 300, minSeconds: 120, maxSeconds: 540 });

/**
 * A run with --settle: how long the run keeps looking for Path 2's settlement
 * transaction by its hash after Scout has stopped while the shop's order
 * still waits for it (made for the trial of a lost answer,
 * --trial-cut-broadcast, in phase 32, slice p32-1f, and used by every run with
 * --settle since slice p32-3d).
 *
 * The run keeps looking until the shop finds the transaction, or until the
 * authorisation's window has closed (its validBefore) plus `marginSeconds`,
 * whichever comes first. The token refuses an authorisation once its window
 * has closed (it requires now < validBefore, as the engine's x402-exact.ts
 * reads the token's source, verifyX402Payment's comment), so a transaction
 * included after that moment cannot pay the order. The margin, 60 seconds or five of
 * Ethereum's twelve-second slots (the same figure as the submitter's
 * MIN_WINDOW_LEFT_SECONDS), allows for a block made just before validBefore
 * that reaches the shop's node a little later, and for a clock on this Mac
 * that differs a little from the chain's.
 *
 * One lookup every `intervalMs` (5 seconds: one question to the node, less
 * than one per Ethereum slot), and never more than `maxLookups`: enough for
 * the longest window a run allows (X402_TIME_LIMIT.maxSeconds, 540 seconds)
 * plus the margin, at that interval, plus the first lookup. The bound holds
 * even if the clock were wrong.
 */
export const SETTLEMENT_WAIT = Object.freeze({
  intervalMs: 5000,
  marginSeconds: 60,
  maxLookups: Math.ceil(((X402_TIME_LIMIT.maxSeconds + 60) * 1000) / 5000) + 1,
});

/** Reads --x402-time-limit: whole seconds within X402_TIME_LIMIT. Answers { ok: true, seconds } or { ok: false, reason }. */
export function parseX402TimeLimit(text) {
  const { minSeconds, maxSeconds } = X402_TIME_LIMIT;
  if (typeof text !== 'string' || !/^\d{1,6}$/.test(text) || Number(text) < minSeconds || Number(text) > maxSeconds) {
    return {
      ok: false,
      reason: `--x402-time-limit must be a whole number of seconds from ${minSeconds} to ${maxSeconds} (an order is open for ten minutes, and the authorisation must not outlive it)`,
    };
  }
  return { ok: true, seconds: Number(text) };
}
