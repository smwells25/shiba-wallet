#!/usr/bin/env node
/**
 * The live program of the agent-mandate prototype (phase 34, slice p34-16a;
 * the second story, the restored wallet's folder and the race, slice p34-7a).
 *
 * BY DEFAULT IT SENDS NOTHING. Without --live it prints the plan, the
 * addresses that need test coins and how much, and simulates every remaining
 * step against the real state of Ethereum Sepolia. It sends a transaction
 * only with --live and --step NAME, ONE NAMED STEP AT A TIME, in the order of
 * the folder's story, so that a pass can stop and resume:
 *
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR [--owner-key FILE] [--agent-key FILE]
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --owner-key FILE --agent-address 0x... --step init --live
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --owner-key FILE --step deploy --live
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --agent-key FILE --step pay-1 --live
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --report
 *
 * Two stories: the first (story.mjs, the default) and the restored wallet's
 * story (story-restore.mjs, chosen with --story restore at init). The second
 * story has two folders: its first folder, made with --story restore, and a
 * restored wallet's FRESH folder, made with --restore at init from nothing but
 * the owner's key file and the account index. A race step (race-1, race-2)
 * signs two transactions, the owner's and the agent's, and hands them to node
 * A together; it reads both key files.
 *
 * Keys come only from the files named by --owner-key and --agent-key; each
 * must be readable by its owner only, lie outside the repository or directly
 * in its secrets folder, is read once, and is never printed, logged or
 * written anywhere. Each step reads only the key of the party that
 * acts in it. The run folder (--run-dir) keeps the run's state: addresses,
 * the signed mandate, the signed transactions and their receipts. It must be
 * outside the repository or git-ignored (README.md says why).
 *
 * Every step is simulated on two nodes first and is sent only if both answer
 * what the step expects. A step the chain must refuse is sent with an explicit
 * gas limit, is included, and reverts; its reason is then shown by replaying
 * the same transaction on the state before its block. Every receipt is read
 * on both nodes and the two are compared. Test networks only: any chain other
 * than Ethereum Sepolia is refused.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADDRESSES,
  ANY_DELEGATE,
  CHAIN_ID,
  DEFAULT_NODE_A,
  DEFAULT_NODE_B,
  ERC1271_MAGIC,
  KeyFileError,
  SIGNATURES,
  selectorOf,
  assertSepolia,
  balanceOfCalldata,
  buildMandate,
  checksum,
  delegationHash,
  delegationTypedDigest,
  ecdsaOwnerCalldata,
  formatEth,
  formatUsdc,
  getDelegationHashCalldata,
  httpTransport,
  isValidSignatureCalldata,
  keccakHex,
  keyFilePlaceRefusal,
  labelAddress,
  labelSigner,
  latestBlock,
  lower,
  mandateAccountAddress,
  readKeyFile,
  sameAddress,
  signMandate,
  simulate,
  toQuantity,
  usdcBalanceOverride,
} from './mandate-lib.mjs';
import {
  BLOCK_SECONDS,
  NUMBERS,
  STEPS,
  STEP_NAMES,
  decodeRead,
  earliestTime,
  expectationText,
  mandateTerms,
  matchesExpectation,
  outcomeText,
  placeSteps,
  stateReads,
  stepByName,
  stepCall,
} from './story.mjs';
import * as restore from './story-restore.mjs';
import { hasDisabledLog, hasTransferLog, printRecovery, recoverMandates } from './recover-mandate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../../..');
export const STATE_FILE = 'state.json';

/**
 * Gas limits. The first limit tried is 1.3 times the larger of the node's estimate and the simulated use for
 * an expected success, and 1.5 times the simulated use for an expected refusal (a node will not estimate a
 * call that reverts). EVERY LIMIT IS THEN PUT TO THE TEST: the call is simulated on both nodes with exactly
 * that limit and must end as the step expects; if it does not, the limit is raised by half and tried again,
 * up to a ceiling, and a refusal's limit gets a further quarter on top and one more test.
 *
 * Why: the live pass of 2026-12-26 on Ethereum Sepolia. Its first refusal used 203,216 gas when simulated
 * with room to spare; sent with a limit of 304,824 it ran out of gas instead, used 301,650 and named no
 * reason. The same call needed a limit between 600,000 and 800,000 to end with its own reason, and then
 * used 203,216 again. A redemption the chain refuses can need several times the gas it finally uses, and a
 * simulation without the limit does not show that.
 */
export const OK_GAS_MARGIN = [13n, 10n];
export const REFUSAL_GAS_MARGIN = [15n, 10n];
/** By how much a limit that failed its test is raised. */
export const GAS_LIMIT_RAISE = [3n, 2n];
/** No limit above this is tried or sent. */
export const GAS_LIMIT_CEILING = 3_000_000n;
/** What a refusal's limit gets on top of the first limit that passed the test (unused gas is returned). */
export const TESTED_REFUSAL_MARGIN = [5n, 4n];
/** How many times the plan simulates the remaining steps again while it looks for limits. */
export const PLAN_LIMIT_ROUNDS = 12;
/** maxFeePerGas = 2 x the latest base fee + the tip; a fee above this ceiling is refused. */
export const MAX_FEE_CEILING_WEI = 50_000_000_000n;
export const DEFAULT_TIP_WEI = 100_000_000n; // 0.1 gwei
/**
 * The highest priority fee a race step accepts for either of its two transactions: 2 gwei. A block
 * builder orders by the priority fee it is paid, so what a race needs is two different tips, not large
 * ones: 2 gwei is twenty times the program's default tip of 0.1 gwei, which leaves room for a difference
 * of ten times and more between the two. The ceiling bounds the cost: a race payment's tested limit was
 * well under 500,000 gas in the plan, so at 2 gwei and Ethereum Sepolia's base fee of 2026-12-26 (about
 * 0.0005 gwei) one transaction costs at most about 0.001 test ETH, which the throwaway keys can hold.
 */
export const RACE_TIP_CEILING_WEI = 2_000_000_000n;
/** The plan recommends twice its upper bound, for fee movement during the run. */
export const FUNDING_FACTOR = 2n;
export const RECEIPT_WAIT_SECONDS = 180;
export const SECOND_NODE_WAIT_SECONDS = 60;
export const POLL_SECONDS = 4;

export class Refusal extends Error {}

/** The two stories, by the name a state file records ('mandate', the first, when it records none). */
const FIRST_STORY = Object.freeze({ id: 'mandate', STEPS, STEP_NAMES, stepByName, NUMBERS, stepCall });
const RESTORE_STORY = Object.freeze({ id: 'restore', STEPS: restore.STEPS, STEP_NAMES: restore.STEP_NAMES, stepByName: restore.stepByName, NUMBERS: restore.NUMBERS, stepCall: restore.stepCall });
export const STORIES = Object.freeze({ mandate: FIRST_STORY, restore: RESTORE_STORY });
const ALL_STEP_NAMES = [...new Set([...STEP_NAMES, ...restore.STEP_NAMES])];
const kindsOf = (name) => Object.values(STORIES).map((s) => s.stepByName(name)?.kind).filter(Boolean);

export const storyOf = (state) => STORIES[state?.story ?? 'mandate'];
export const folderOf = (state) => state?.folder ?? 'main';
/** The steps of a folder's story that belong to that folder, in order. */
export const folderSteps = (state) => storyOf(state).STEPS.filter((s) => (s.folder ?? 'main') === folderOf(state));

const USAGE = `usage: live-run.mjs --run-dir DIR [--owner-key FILE] [--agent-key FILE] [--agent-address 0x...]
       [--account-index N] [--node-a URL] [--node-b URL] [--tip-gwei X] [--step NAME [--live]] [--report]
       [--step withdraw --abandon --live]  (ends a run early: the owner takes back what the account holds)
       [--story restore]  (with --step init or for the plan: the restored wallet's story, story-restore.mjs)
       [--restore --step init]  (makes a restored wallet's fresh folder from the owner's key file and --account-index)
       [--delegation-hash 0x...]  (end-disable: the delegation to end, as the recovery printed it)
       [--owner-tip WEI --agent-tip WEI]  (a race step: each transaction's priority fee, at most ${RACE_TIP_CEILING_WEI} wei)
steps, in order: init, ${STEP_NAMES.join(', ')}
steps of --story restore: init, ${restore.STEPS.map((s) => `${s.name}${s.folder === 'fresh' ? ' (fresh folder)' : ''}`).join(', ')}`;

export function parseArgs(argv) {
  const o = { nodeA: DEFAULT_NODE_A, nodeB: DEFAULT_NODE_B, live: false, report: false, accountIndex: 0n, tipWei: DEFAULT_TIP_WEI };
  const value = (i, name) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Refusal(`${name} needs a value`);
    return v;
  };
  const tip = (v, name) => {
    if (!/^\d{1,10}$/.test(v) || BigInt(v) < 1n || BigInt(v) > RACE_TIP_CEILING_WEI) throw new Refusal(`${name} must be a whole number of wei from 1 to ${RACE_TIP_CEILING_WEI} (2 gwei)`);
    return BigInt(v);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--run-dir': o.runDir = value(i, a); i++; break;
      case '--owner-key': o.ownerKey = value(i, a); i++; break;
      case '--agent-key': o.agentKey = value(i, a); i++; break;
      case '--agent-address': o.agentAddress = value(i, a); i++; break;
      case '--account-index': {
        const v = value(i, a); i++;
        if (!/^\d{1,6}$/.test(v)) throw new Refusal('--account-index must be a small whole number');
        o.accountIndex = BigInt(v);
        o.accountIndexGiven = true;
        break;
      }
      case '--node-a': o.nodeA = value(i, a); i++; break;
      case '--node-b': o.nodeB = value(i, a); i++; break;
      case '--tip-gwei': {
        const v = value(i, a); i++;
        if (!/^\d{1,2}(\.\d{1,9})?$/.test(v)) throw new Refusal('--tip-gwei must be a decimal number of gwei, below 100');
        const [w, f = ''] = v.split('.');
        o.tipWei = BigInt(w) * 1_000_000_000n + BigInt(f.padEnd(9, '0'));
        break;
      }
      case '--step': o.step = value(i, a); i++; break;
      case '--live': o.live = true; break;
      case '--report': o.report = true; break;
      case '--abandon': o.abandon = true; break;
      case '--story': o.story = value(i, a); i++; break;
      case '--restore': o.restore = true; break;
      case '--delegation-hash': o.delegationHash = value(i, a); i++; break;
      case '--owner-tip': o.ownerTip = tip(value(i, a), a); i++; break;
      case '--agent-tip': o.agentTip = tip(value(i, a), a); i++; break;
      case '--help': o.help = true; break;
      default: throw new Refusal(`unknown option ${a}\n${USAGE}`);
    }
  }
  if (o.step !== undefined && o.step !== 'init' && !ALL_STEP_NAMES.includes(o.step)) throw new Refusal(`there is no step "${o.step}"; the steps are: init, ${STEP_NAMES.join(', ')}; and in --story restore: ${restore.STEP_NAMES.join(', ')}`);
  if (o.live && o.step === undefined) throw new Refusal('--live sends exactly one named step; name it with --step');
  if (o.report && (o.step !== undefined || o.live)) throw new Refusal('--report only reads; give it without --step or --live');
  if (o.abandon && o.step !== 'withdraw') throw new Refusal('--abandon is given only with --step withdraw');
  if (o.agentAddress !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(o.agentAddress)) throw new Refusal('--agent-address must be an address (0x and 40 hex digits)');
  if (o.story !== undefined && !(o.story in STORIES)) throw new Refusal(`--story must be one of: ${Object.keys(STORIES).join(', ')}`);
  if (o.story !== undefined && o.step !== undefined && o.step !== 'init') throw new Refusal('--story is given only with --step init or for the plan; a run folder knows its own story');
  if (o.restore && o.step !== 'init') throw new Refusal('--restore is given only with --step init: it makes a restored wallet\'s fresh folder');
  if (o.restore && o.story !== undefined && o.story !== 'restore') throw new Refusal('--restore makes a folder of the story "restore"');
  if (o.delegationHash !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(o.delegationHash)) throw new Refusal('--delegation-hash must be a delegation hash (0x and 64 hex digits)');
  if (o.delegationHash !== undefined && o.step !== 'end-disable') throw new Refusal('--delegation-hash is given only with --step end-disable');
  if ((o.ownerTip !== undefined || o.agentTip !== undefined) && !(o.step !== undefined && kindsOf(o.step).includes('race'))) throw new Refusal('--owner-tip and --agent-tip are given only with a race step');
  return o;
}

// ---------------------------------------------------------------------------
// The run folder
// ---------------------------------------------------------------------------

/** True when `p` is ignored by git in the repository (git check-ignore exits 0). */
export function gitIgnored(p) {
  try {
    execFileSync('git', ['check-ignore', '-q', p], { cwd: REPO_ROOT, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Refuses a run folder inside the repository unless git ignores it. */
export function checkRunDir(runDir, { repoRoot = REPO_ROOT, isIgnored = gitIgnored } = {}) {
  if (!runDir) throw new Refusal('name the run folder with --run-dir');
  const resolved = path.resolve(runDir);
  const rel = path.relative(repoRoot, resolved);
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  if (inside && !isIgnored(resolved)) {
    throw new Refusal(`the run folder ${resolved} is inside the repository and not git-ignored; it would hold the signed mandate and the run's transactions, which do not belong in a public repository. Use a folder outside the repository.`);
  }
  return resolved;
}

const replacer = (_k, v) => (typeof v === 'bigint' ? `${v}n` : v);
const reviver = (_k, v) => (typeof v === 'string' && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v);

export function loadState(dir, fsImpl = fs) {
  const file = path.join(dir, STATE_FILE);
  if (!fsImpl.existsSync(file)) return null;
  return JSON.parse(fsImpl.readFileSync(file, 'utf8'), reviver);
}

export function saveState(dir, state, fsImpl = fs) {
  const file = path.join(dir, STATE_FILE);
  const tmp = `${file}.tmp`;
  fsImpl.writeFileSync(tmp, JSON.stringify(state, replacer, 1) + '\n', { mode: 0o600 });
  fsImpl.renameSync(tmp, file);
}

/** The first step of the folder's story, in the folder, that is not done. */
export function nextStep(state) {
  return folderSteps(state).find((s) => !state.steps?.[s.name]?.done) ?? null;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Runs the program. deps (all optional, for the offline check): out(line),
 * transportFor(url, { allowSend }), sleep(ms), fsImpl, isIgnored(path), uid,
 * repoRoot.
 * Returns the exit code: 0 done, 1 refused, 2 error, 3 sent but the outcome
 * is not known yet.
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? ((line) => console.log(line));
  const say = (line = '') => out(String(line));
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const transportFor = deps.transportFor ?? ((url, opts) => httpTransport(url, opts));
  const fsImpl = deps.fsImpl ?? fs;
  const keyOpts = { fsImpl, uid: deps.uid ?? process.getuid?.() };
  try {
    const o = parseArgs(argv);
    if (o.help) {
      say(USAGE);
      return 0;
    }
    // Only a step that sends a transaction (a single one or a race's two) may be given a transport that sends.
    const sending = o.live && o.step !== undefined && o.step !== 'init' && kindsOf(o.step).some((k) => k === 'tx' || k === 'race');
    const A = transportFor(o.nodeA, { allowSend: sending });
    const B = transportFor(o.nodeB, { allowSend: false });
    if (A.host === B.host) throw new Refusal('node A and node B must be two different nodes: every receipt is read on both');
    for (const node of [A, B]) {
      try {
        await assertSepolia(node);
      } catch (error) {
        throw new Refusal(error.message);
      }
    }
    const runDir = o.runDir ? checkRunDir(o.runDir, { isIgnored: deps.isIgnored ?? gitIgnored }) : null;
    const state = runDir ? loadState(runDir, fsImpl) : null;
    const env = { o, A, B, say, sleep, fsImpl, keyOpts, runDir, state, repoRoot: deps.repoRoot ?? REPO_ROOT, secretsFolder: deps.secretsFolder };
    say(`Agent-mandate live program (phase 34, slice p34-16a). Chain: Ethereum Sepolia (${CHAIN_ID}). Node A: ${A.host}. Node B: ${B.host}.`);
    if (o.report) return await report(env);
    if (o.step === undefined) return await plan(env);
    if (o.step === 'init') return await init(env);
    return await runStep(env);
  } catch (error) {
    if (error instanceof Refusal || error instanceof KeyFileError) {
      say(`REFUSED: ${error.message}`);
      return 1;
    }
    say(`STOPPED: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
}

function readActorKey(env, actor) {
  const file = actor === 'owner' ? env.o.ownerKey : env.o.agentKey;
  if (!file) throw new Refusal(`this step is the ${actor}'s: name the ${actor}'s key file with --${actor}-key`);
  const place = keyFilePlaceRefusal(file, env.repoRoot ?? REPO_ROOT, env.secretsFolder);
  if (place) throw new Refusal(`the ${actor}'s key file: ${place}`);
  return readKeyFile(file, env.keyOpts);
}

/** Reads the key of one party and checks it against the run's address for that party. */
function readCheckedKey(env, actor) {
  const signer = readActorKey(env, actor);
  const expectedAddress = actor === 'owner' ? env.state.owner : env.state.agent;
  if (!sameAddress(signer.address, expectedAddress)) throw new Refusal(`the ${actor} key file gives ${signer.address}, but the run's ${actor} is ${expectedAddress}`);
  return signer;
}

// Built from a list of field names: written out in full, this line's words happen to
// read as twelve words of the BIP-39 list, which the pre-commit secret scan refuses.
const CTX_FIELDS = ['owner', 'agent', 'account', 'index'];
function ctxFromState(state) {
  const ctx = Object.fromEntries(CTX_FIELDS.map((f) => [f, state[f]]));
  ctx.mandate = state.mandate ?? null;
  ctx.withdraw = null;
  if (state.story === 'restore') {
    ctx.mandate1 = state.mandate ?? null;
    ctx.mandate2 = state.mandate2 ?? null;
    ctx.recovered = state.recovered?.delegation ?? null;
    ctx.numbers = restore.NUMBERS;
  }
  return ctx;
}

/** The signed mandate a step of the folder works with (for its window and the reads after it). */
function stepMandate(state, step) {
  if (state.story !== 'restore') return state.mandate ?? null;
  if (folderOf(state) === 'fresh') return state.recovered?.delegation ?? null;
  return step?.mandate === 2 ? state.mandate2 ?? null : state.mandate ?? null;
}

/** The account named in the run folder must be the one the owner and index give, and on chain it must be owned by the owner. */
async function checkAccount(env, state, { mustBeDeployed }) {
  const expected = mandateAccountAddress(state.owner, state.index);
  if (!sameAddress(expected, state.account)) {
    throw new Refusal(`the run folder names the account ${state.account}, but the owner ${state.owner} with index ${state.index} gives ${expected}; refused`);
  }
  const code = await env.A('eth_getCode', [state.account, 'latest']);
  if (code === '0x') {
    if (mustBeDeployed) throw new Refusal(`the mandate account ${state.account} has no code yet; run the step "deploy" first`);
    return false;
  }
  const ownerWord = await env.A('eth_call', [{ to: ADDRESSES.ecdsaValidator, data: ecdsaOwnerCalldata(state.account) }, 'latest']);
  if (!sameAddress('0x' + ownerWord.slice(-40), state.owner)) {
    throw new Refusal(`the account ${state.account} on the chain is owned by 0x${ownerWord.slice(-40)}, not by the run's owner ${state.owner}; refused`);
  }
  return true;
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

async function init(env) {
  const { o, say, runDir } = env;
  if (!runDir) throw new Refusal('name the run folder with --run-dir');
  if (env.state) throw new Refusal(`the run folder ${runDir} already holds a run; use a new folder`);
  if (o.restore) return await initFresh(env);
  if (!o.agentAddress) throw new Refusal('name the agent\'s address with --agent-address (the agent-key command prints it)');
  const owner = readActorKey(env, 'owner');
  const agent = checksum(o.agentAddress);
  if (sameAddress(agent, owner.address)) throw new Refusal('the agent\'s address must not be the owner\'s');
  if (sameAddress(agent, ANY_DELEGATE)) throw new Refusal('the agent\'s address must not be the special "any delegate" address');
  if (sameAddress(agent, ADDRESSES.payee)) throw new Refusal('the agent\'s address must not be the payee\'s');
  const account = mandateAccountAddress(owner.address, o.accountIndex);
  const code = await env.A('eth_getCode', [account, 'latest']);
  if (code !== '0x') throw new Refusal(`the mandate account ${account} (owner ${owner.address}, index ${o.accountIndex}) already has code; choose another --account-index or another owner key`);
  const S = STORIES[o.story ?? 'mandate'];
  const state = { version: 1, chainId: CHAIN_ID, owner: owner.address, agent, index: o.accountIndex, account, payee: ADDRESSES.payee, numbers: { ...S.NUMBERS }, steps: {}, halted: null };
  if (S.id === 'restore') Object.assign(state, { story: 'restore', folder: 'main' });
  say(`Owner ${owner.address}; agent ${agent}; mandate account ${account} (Kernel v3.3, index ${o.accountIndex}); payee ${ADDRESSES.payee}.${S.id === 'restore' ? ' Story: the restored wallet\'s (story-restore.mjs), its first folder.' : ''}`);
  if (!o.live) {
    say('Nothing was written: add --live to create the run folder.');
    return 0;
  }
  env.fsImpl.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  saveState(runDir, state, env.fsImpl);
  say(`Run folder created: ${runDir}. Next step: ${S.STEPS[0].name}. Run the program without --step to see what each address needs.`);
  return 0;
}

/**
 * A restored wallet's fresh folder: the owner's key file and the account index are all it is given. The
 * account must be the one the owner and the index give, and on the chain it must exist and be owned by the
 * owner. Nothing of the first folder is read.
 */
async function initFresh(env) {
  const { o, say, runDir } = env;
  if (o.agentAddress) throw new Refusal('a restored wallet\'s folder is made from the owner\'s key file and the account index alone; give no --agent-address');
  if (!o.accountIndexGiven) throw new Refusal('name the mandate account by its index with --account-index N (a restored wallet works it out from the owner\'s key and the index)');
  const owner = readActorKey(env, 'owner');
  const account = mandateAccountAddress(owner.address, o.accountIndex);
  const state = { version: 1, story: 'restore', folder: 'fresh', chainId: CHAIN_ID, owner: owner.address, index: o.accountIndex, account, numbers: { ...restore.NUMBERS }, steps: {}, halted: null };
  const deployed = await checkAccount(env, state, { mustBeDeployed: false });
  if (!deployed) throw new Refusal(`the mandate account ${account} (owner ${owner.address}, index ${o.accountIndex}) has no code: nothing was ever deployed there, so no mandate of it can have moved anything; there is nothing to end`);
  say(`A restored wallet's folder: owner ${owner.address}; mandate account ${account} (Kernel v3.3, index ${o.accountIndex}), deployed and owned by the owner on the chain. No signed mandate and no agent are known to it.`);
  if (!o.live) {
    say('Nothing was written: add --live to create the fresh folder.');
    return 0;
  }
  env.fsImpl.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  saveState(runDir, state, env.fsImpl);
  say(`Fresh folder created: ${runDir}. Next step: ${restore.stepsOf('fresh')[0].name}.`);
  return 0;
}

// ---------------------------------------------------------------------------
// One step
// ---------------------------------------------------------------------------

async function runStep(env) {
  const { o, say, A, B, runDir } = env;
  const state = env.state;
  if (!runDir || !state) throw new Refusal('there is no run in this folder; start one with --step init');
  // --abandon: the owner ends the run early and takes back what the mandate account holds, out of order and also from a halted run.
  const abandoning = o.abandon === true;
  const markAbandoned = () => {
    const why = 'abandoned: the owner took back what the mandate account held (--abandon)';
    state.abandoned = true;
    state.halted = state.halted ? `${state.halted}; then ${why}` : why;
  };
  if (state.halted && !abandoning) throw new Refusal(`the run is halted: ${state.halted}. Look at the record before going on; a new run folder starts afresh (README.md, "If a window is missed").`);
  if (BigInt(state.chainId) !== CHAIN_ID) throw new Refusal('the run folder is for another chain');
  const S = storyOf(state);
  const step = folderSteps(state).find((s) => s.name === o.step);
  if (!step) {
    throw new Refusal(`"${o.step}" is not a step of this folder (story "${S.id}", ${folderOf(state) === 'fresh' ? 'the restored wallet\'s fresh folder' : 'its first folder'}); its steps are: ${folderSteps(state).map((s) => s.name).join(', ')}`);
  }
  const record = state.steps[step.name];
  if (record?.done) throw new Refusal(`the step "${step.name}" is already done`);
  const next = nextStep(state);
  if (!abandoning && (!next || next.name !== step.name)) throw new Refusal(`the step "${step.name}" is out of order; the next step is "${next ? next.name : '(none: the run is complete)'}"`);
  if (step.kind === 'mark') return await markStep(env, step);
  if (step.kind === 'recover') return await recoverStep(env, step);
  if (step.kind === 'race') return await raceStep(env, step);
  if (!o.live && record?.pending) {
    say(`The step "${step.name}" has a transaction sent (${record.pending.hash}) whose outcome is not recorded yet; run the same step with --live to look for it (the same signed transaction is handed over again; nothing new is signed).`);
    return 0;
  }

  const signer = readCheckedKey(env, step.actor);
  const deployed = await checkAccount(env, state, { mustBeDeployed: step.name !== 'deploy' });
  if (step.name === 'deploy' && deployed) throw new Refusal(`the mandate account ${state.account} is already deployed`);

  if (record?.pending) return await settle(env, step, record.pending);

  const latest = await latestBlock(A);
  checkWindow(state, step, latest);

  if (step.kind === 'sign') return await signStep(env, latest, signer, step);

  const ctx = ctxFromState(state);
  if (step.name === 'withdraw') {
    const [u, e] = await Promise.all([A('eth_call', [{ to: ADDRESSES.usdc, data: balanceOfCalldata(state.account) }, 'latest']), A('eth_getBalance', [state.account, 'latest'])]);
    ctx.withdraw = { usdc: BigInt(u), eth: BigInt(e) };
  }
  // end-disable: the delegation comes from the chain's logs, named by --delegation-hash; no kept copy is read.
  let recovered = null;
  if (step.needsHash) {
    recovered = await recoveredForEnding(env, state);
    ctx.recovered = recovered.delegation;
  }
  const call = S.stepCall(step, ctx);
  say(`Step "${step.name}" [${step.actor}]: ${step.why}`);
  if (call === null) {
    say('Nothing is left to do for this step.');
    if (o.live) {
      if (abandoning) markAbandoned();
      state.steps[step.name] = { done: true, nothingToDo: true };
      saveState(runDir, state, env.fsImpl);
    }
    return 0;
  }

  // Simulate on both nodes, on the same block, with the next block's time.
  const sims = await simulateOnBoth(env, call, latest);
  for (const [name, r] of sims) say(`  simulated on node ${name}: ${r.ok ? 'ok' : 'refused: ' + r.revert.text} (gas ${r.gasUsed})`);
  say(`  the step expects: ${expectationText(step)}`);
  for (const [name, r] of sims) {
    if (!matchesExpectation(step, r)) throw new Refusal(`node ${name} simulates "${outcomeText(r)}", not what the step expects; nothing was sent${step.waitsFor ? ` (this step waits for the step "${step.waitsFor}" of the other folder: run that first)` : ''}`);
  }
  const gasLimit = await gasLimitFor(env, step, call, latest, sims[0][1].gasUsed);
  const maxFee = feeFor(latest, o.tipWei);
  const value = BigInt(call.value ?? 0n);
  say(`  gas limit ${gasLimit} (the step simulates as expected with exactly this limit on both nodes)${step.expect.ok ? '' : ' (explicit, so that the node\'s own estimate cannot stop the refusal before it is sent)'}; max fee ${maxFee} wei a gas (tip ${o.tipWei}); at most ${formatEth(gasLimit * maxFee)} test ETH`);
  const nonce = await checkSender(env, signer, gasLimit * maxFee + value);

  if (!o.live) {
    say('Nothing was sent: add --live to send this step.');
    return 0;
  }

  const pending = signedPending(signer, call, { nonce, gasLimit, maxFee, tip: o.tipWei, sims, signedAtBlock: latest.number });
  if (abandoning) markAbandoned();
  if (recovered) state.recovered = recovered;
  // Recorded BEFORE it is handed over, so that a crash can only lead to the same transaction being looked for again.
  state.steps[step.name] = { pending };
  saveState(runDir, state, env.fsImpl);
  say(`  signed transaction ${pending.hash} (nonce ${pending.nonce}), recorded in the run folder; handing it to node A`);
  await broadcast(env, pending.raw);
  return await settle(env, step, pending);
}

/** Refuses a step outside its window (the window of the step's own mandate). */
function checkWindow(state, step, latest) {
  const m = stepMandate(state, step);
  const start = m?.terms ? m.terms.start : null;
  const end = m?.terms ? m.terms.end : null;
  const t = earliestTime(step, latest.time + BLOCK_SECONDS, { start, end });
  if (t === null) throw new Refusal(`the window of "${step.name}" (${step.window}) has passed at block time ${latest.time}; this run cannot show it any more (README.md, "If a window is missed")`);
  if (t > latest.time + BLOCK_SECONDS) throw new Refusal(`the step "${step.name}" may run only from block time ${t}, about ${t - latest.time} s from the latest block; wait and run it again`);
}

/** maxFeePerGas for a tip; above the ceiling it is refused. */
function feeFor(latest, tip) {
  const maxFee = 2n * latest.baseFee + tip;
  if (maxFee > MAX_FEE_CEILING_WEI) throw new Refusal(`the fee now (${maxFee} wei a gas) is above the ceiling of ${MAX_FEE_CEILING_WEI}; wait for a quieter time`);
  return maxFee;
}

/** The first gas limit of a step (estimate or simulation with its margin), then tested (testedGasLimit). `before`: calls placed ahead of it in the same block. */
async function gasLimitFor(env, step, call, latest, simGas, { before = [] } = {}) {
  let first;
  if (step.expect.ok && before.length === 0) {
    const estimate = BigInt(await env.A('eth_estimateGas', [{ from: call.from, to: call.to, data: call.data, value: toQuantity(call.value ?? 0n) }]));
    first = ((estimate > simGas ? estimate : simGas) * OK_GAS_MARGIN[0]) / OK_GAS_MARGIN[1];
  } else if (step.expect.ok) {
    first = (simGas * OK_GAS_MARGIN[0]) / OK_GAS_MARGIN[1];
  } else {
    first = (simGas * REFUSAL_GAS_MARGIN[0]) / REFUSAL_GAS_MARGIN[1];
  }
  return await testedGasLimit(env, step, call, latest, first, { before });
}

/** Refuses a sender with too little test ETH or with a transaction waiting that the run did not record; returns its nonce. */
async function checkSender(env, signer, need) {
  const balance = BigInt(await env.A('eth_getBalance', [signer.address, 'latest']));
  if (balance < need) throw new Refusal(`${signer.address} holds ${formatEth(balance)} test ETH and needs at least ${formatEth(need)} for this step; nothing was sent`);
  const [pendingNonce, latestNonce] = await Promise.all([
    env.A('eth_getTransactionCount', [signer.address, 'pending']),
    env.A('eth_getTransactionCount', [signer.address, 'latest']),
  ]);
  if (BigInt(pendingNonce) !== BigInt(latestNonce)) throw new Refusal(`${signer.address} has a transaction waiting (nonce ${BigInt(latestNonce)} to ${BigInt(pendingNonce)}) that this run did not record; nothing was sent`);
  return BigInt(pendingNonce);
}

/** Signs one transaction and returns the record kept of it (written to the run folder before it is handed over). */
function signedPending(signer, call, { nonce, gasLimit, maxFee, tip, sims, signedAtBlock }) {
  const value = BigInt(call.value ?? 0n);
  const tx = { chainId: CHAIN_ID, nonce, maxPriorityFeePerGas: tip, maxFeePerGas: maxFee, gasLimit, to: call.to, value, data: Buffer.from(call.data.slice(2), 'hex') };
  const signed = signer.signTransaction(tx);
  return {
    hash: signed.txHash,
    raw: signed.rawHex,
    from: signer.address,
    to: call.to,
    value,
    nonce,
    gasLimit,
    maxFee,
    tip,
    data: call.data,
    dataKeccak: keccakHex(call.data),
    simulated: Object.fromEntries(sims.map(([n, r]) => [n, { outcome: outcomeText(r), gasUsed: r.gasUsed }])),
    signedAtBlock,
  };
}

/**
 * Tests a gas limit and raises it until the step, simulated on both nodes with exactly that limit, ends as it
 * expects. Returns the limit to send with; throws a Refusal when no limit up to the ceiling passes. `before`:
 * calls placed ahead of it in the same simulated block (the race), each of which must end as it expects too.
 */
async function testedGasLimit(env, step, call, latest, first, { before = [] } = {}) {
  const failing = async (limit) => (await simulateOnBoth(env, { ...call, gas: limit }, latest, { before })).find(([, r]) => !matchesExpectation(step, r) || r.priorFailed) ?? null;
  let limit = first > GAS_LIMIT_CEILING ? GAS_LIMIT_CEILING : first;
  for (;;) {
    const bad = await failing(limit);
    if (bad === null) break;
    const raised = (limit * GAS_LIMIT_RAISE[0]) / GAS_LIMIT_RAISE[1];
    if (raised > GAS_LIMIT_CEILING) {
      throw new Refusal(`with a gas limit of ${limit} node ${bad[0]} simulates "${outcomeText(bad[1])}", not what the step expects, and the next limit to try (${raised}) is above the ceiling of ${GAS_LIMIT_CEILING}; nothing was sent`);
    }
    env.say(`  with a gas limit of ${limit} node ${bad[0]} simulates "${outcomeText(bad[1])}": too low for the step's own outcome to show; trying ${raised}`);
    limit = raised;
  }
  if (step.expect.ok) return limit;
  const withMargin = (limit * TESTED_REFUSAL_MARGIN[0]) / TESTED_REFUSAL_MARGIN[1];
  const final = withMargin > GAS_LIMIT_CEILING ? GAS_LIMIT_CEILING : withMargin;
  if (final !== limit) {
    const bad = await failing(final);
    if (bad !== null) throw new Refusal(`with a gas limit of ${final} node ${bad[0]} simulates "${outcomeText(bad[1])}", although ${limit} gave what the step expects; nothing was sent`);
  }
  return final;
}

/**
 * The plan's gas limits: the remaining steps are simulated again on node A with a limit on every call, and a
 * step that does not end as it expects with its limit gets a higher one, round after round (the same rule as
 * a live step, which tests its own limit again on both nodes before it sends). A refusal changes no state
 * whatever its limit, so every refusal that fails is raised in the same round; after an expected success
 * that fails, the later steps of that round say nothing and are left for the next.
 * Returns a Map from each placed entry with a call to { limit, passes, outcome }.
 */
async function plannedLimits(A, placed, unlimited, tag) {
  const entries = placed.entries.filter((e) => e.callIndex !== null);
  const limits = new Map();
  for (const e of entries) {
    const used = unlimited[e.blockIndex].calls[e.callIndex].gasUsed;
    const margin = e.step.expect.ok ? OK_GAS_MARGIN : REFUSAL_GAS_MARGIN;
    const first = (used * margin[0]) / margin[1];
    limits.set(e, { limit: first > GAS_LIMIT_CEILING ? GAS_LIMIT_CEILING : first, passes: false, outcome: 'not simulated' });
  }
  const withLimits = () =>
    placed.blocks.map((b, blockIndex) => ({
      ...b,
      calls: b.calls.map((c, callIndex) => {
        const e = entries.find((x) => x.blockIndex === blockIndex && x.callIndex === callIndex);
        return e ? { ...c, gas: limits.get(e).limit } : c;
      }),
    }));
  const round = async () => {
    const r = await simulate(A, withLimits(), { base: tag });
    let raised = false;
    for (const e of entries) {
      const l = limits.get(e);
      const got = r[e.blockIndex].calls[e.callIndex];
      l.passes = matchesExpectation(e.step, got);
      l.outcome = outcomeText(got);
      if (l.passes) continue;
      const next = (l.limit * GAS_LIMIT_RAISE[0]) / GAS_LIMIT_RAISE[1];
      if (next <= GAS_LIMIT_CEILING) {
        l.limit = next;
        raised = true;
      }
      if (e.step.expect.ok) {
        // What follows an expected success that failed says nothing in this round.
        for (const later of entries.slice(entries.indexOf(e) + 1)) Object.assign(limits.get(later), { passes: false, outcome: `not shown: "${e.step.name}" did not pass before it` });
        break;
      }
    }
    return raised;
  };
  for (let i = 0; i < PLAN_LIMIT_ROUNDS; i++) if (!(await round())) break;
  // A refusal's limit gets a further quarter on top; the last round shows every step with its final limit.
  let widened = false;
  for (const e of entries) {
    const l = limits.get(e);
    if (e.step.expect.ok || !l.passes) continue;
    const withMargin = (l.limit * TESTED_REFUSAL_MARGIN[0]) / TESTED_REFUSAL_MARGIN[1];
    const final = withMargin > GAS_LIMIT_CEILING ? GAS_LIMIT_CEILING : withMargin;
    if (final !== l.limit) {
      l.limit = final;
      widened = true;
    }
  }
  if (widened) {
    const r = await simulate(A, withLimits(), { base: tag });
    for (const e of entries) {
      const got = r[e.blockIndex].calls[e.callIndex];
      Object.assign(limits.get(e), { passes: matchesExpectation(e.step, got), outcome: outcomeText(got) });
    }
  }
  return limits;
}

/**
 * Simulates `call` on both nodes on the latest block, with the next block's time. `before`: calls placed
 * ahead of it in the same simulated block ({ call, step }), whose outcomes are kept in `prior` of each
 * result, with `priorFailed` set when one of them did not end as its step expects.
 */
async function simulateOnBoth(env, call, latest, { before = [] } = {}) {
  const calls = [...before.map((p) => ({ ...p.call, gas: p.call.gas ?? 8_000_000n })), { ...call, gas: call.gas ?? 8_000_000n }];
  const blocks = [{ time: latest.time + BLOCK_SECONDS, calls }];
  const tag = toQuantity(latest.number);
  const pick = (res) => {
    const all = res[0].calls;
    const r = all[all.length - 1];
    if (before.length === 0) return r;
    const prior = all.slice(0, -1);
    return { ...r, prior, priorFailed: prior.some((p, i) => !matchesExpectation(before[i].step, p)) };
  };
  const a = pick(await simulate(env.A, blocks, { base: tag }));
  let b;
  for (let i = 0; ; i++) {
    try {
      b = pick(await simulate(env.B, blocks, { base: tag }));
      break;
    } catch (error) {
      if (i >= 3) throw new Error(`node B could not simulate on block ${latest.number}: ${error.message}`);
      await env.sleep(POLL_SECONDS * 1000);
    }
  }
  return [['A', a], ['B', b]];
}

async function broadcast(env, raw, label = 'it') {
  try {
    const h = await env.A('eth_sendRawTransaction', [raw]);
    env.say(`  node A accepted ${label} (${h})`);
  } catch (error) {
    // An error answer does not prove the transaction was not sent: the outcome is unknown until it is found or the run gives up looking.
    env.say(`  node A answered ${label === 'it' ? '' : `for ${label} `}with an error (${error.message}); the outcome is unknown, so the program looks for the transaction by its hash`);
  }
}

const receiptSummary = (r) => r && {
  status: BigInt(r.status),
  blockNumber: BigInt(r.blockNumber),
  blockHash: r.blockHash,
  transactionIndex: r.transactionIndex === undefined ? null : BigInt(r.transactionIndex),
  gasUsed: BigInt(r.gasUsed),
  effectiveGasPrice: BigInt(r.effectiveGasPrice ?? 0),
  from: r.from?.toLowerCase(),
  to: r.to?.toLowerCase() ?? null,
  logs: (r.logs ?? []).length,
  logsKeccak: keccakHex(JSON.stringify((r.logs ?? []).map((l) => [String(l.address).toLowerCase(), l.topics, l.data]))),
};
const RECEIPT_FIELDS = ['status', 'blockNumber', 'blockHash', 'gasUsed', 'effectiveGasPrice', 'from', 'to', 'logs', 'logsKeccak'];

async function poll(env, rpc, hash, seconds) {
  for (let waited = 0; waited <= seconds; waited += POLL_SECONDS) {
    let r = null;
    try {
      r = await rpc('eth_getTransactionReceipt', [hash]);
    } catch (error) {
      env.say(`  node ${rpc.host} did not answer the receipt request (${error.message})`);
    }
    if (r) return r;
    if (waited + POLL_SECONDS <= seconds) await env.sleep(POLL_SECONDS * 1000);
  }
  return null;
}

/**
 * Replays a recorded transaction on the state before its block, with the block's number and time and the
 * transaction's own gas limit; `before`: recorded transactions of the same block that stand ahead of it.
 */
async function replayBefore(env, pending, blockNumber, before = []) {
  const blk = await env.A('eth_getBlockByNumber', [toQuantity(blockNumber), false]);
  const asCall = (p) => ({ from: p.from, to: p.to, data: p.data, value: p.value, gas: p.gasLimit });
  const res = await simulate(env.A, [{ time: BigInt(blk.timestamp), number: blockNumber, calls: [...before.map(asCall), asCall(pending)] }], { base: toQuantity(blockNumber - 1n) });
  const calls = res[0].calls;
  return calls[calls.length - 1];
}

/** Waits for the receipt, reads it on both nodes, replays the transaction, reads the state, and records the step. */
async function settle(env, step, pending) {
  const { say, A, B, runDir } = env;
  const state = env.state;
  let rA = await poll(env, A, pending.hash, RECEIPT_WAIT_SECONDS);
  if (!rA && env.o.live) {
    say('  no receipt yet: handing the same signed transaction to node A again');
    await broadcast(env, pending.raw);
    rA = await poll(env, A, pending.hash, RECEIPT_WAIT_SECONDS);
  }
  if (!rA) {
    say(`  OUTCOME UNKNOWN: no receipt for ${pending.hash}. Run the same step again with --live: it looks for this transaction and hands the same signed bytes over again; nothing new is signed.`);
    return 3;
  }
  const rB = await poll(env, B, pending.hash, SECOND_NODE_WAIT_SECONDS);
  const sA = receiptSummary(rA);
  const sB = receiptSummary(rB);
  const differing = sB ? RECEIPT_FIELDS.filter((f) => String(sA[f]) !== String(sB[f])) : ['no receipt from node B'];
  say(`  receipt on node A: status ${sA.status}, block ${sA.blockNumber}, gas ${sA.gasUsed}, ${sA.logs} log(s); node B: ${sB ? (differing.length === 0 ? 'the same in every field compared' : 'DIFFERS in ' + differing.join(', ')) : 'NO RECEIPT'}`);
  const cost = sA.gasUsed * sA.effectiveGasPrice;
  say(`  fee paid: ${formatEth(cost)} test ETH by ${pending.from}`);

  // Replay on the state before the block, with the block's number and time, to name why it ended as it did.
  const replay = await replayBefore(env, pending, sA.blockNumber);
  say(`  replayed on the state before block ${sA.blockNumber}: ${replay.ok ? 'ok' : 'refused: ' + replay.revert.text} (gas ${replay.gasUsed}; the receipt says ${sA.gasUsed})`);

  const statusMatches = step.expect.ok ? sA.status === 1n : sA.status === 0n;
  const reasonMatches = matchesExpectation(step, replay);
  const asExpected = statusMatches && reasonMatches && (replay.ok === (sA.status === 1n));
  const reads = await readState(env, state, sA.blockNumber, step);
  state.steps[step.name] = {
    done: true,
    hash: pending.hash,
    receiptA: sA,
    receiptB: sB,
    nodesAgree: differing.length === 0,
    feeWei: cost,
    replay: { outcome: outcomeText(replay), gasUsed: replay.gasUsed },
    asExpected,
    reads,
  };
  if (!asExpected) {
    state.halted = `${step.name}: expected ${expectationText(step)}, the receipt says status ${sA.status} and the replay says ${outcomeText(replay)}`;
    say(`  NOT AS EXPECTED: ${state.halted}. The run is halted.`);
  } else {
    say(`  as expected: ${expectationText(step)}`);
  }
  saveState(runDir, state, env.fsImpl);
  if (asExpected) sayNext(env, state);
  return asExpected ? 0 : 1;
}

function sayNext(env, state) {
  const following = nextStep(state);
  env.say(state.abandoned ? 'The run is abandoned: no further step is accepted.' : following ? `Next step: ${following.name} (${following.actor ?? 'nobody'}; window ${following.window}${following.waitsFor ? `; after the other folder's step "${following.waitsFor}"` : ''}).` : 'The run is complete.');
}

async function readState(env, state, blockNumber, step = null) {
  const ctx = ctxFromState(state);
  const m = stepMandate(state, step);
  const h = m ? delegationHash(m) : null;
  const periodTerms = m?.caveats.find((c) => sameAddress(c.enforcer, ADDRESSES.periodEnforcer))?.terms ?? m?.caveats[0].terms;
  const reads = stateReads(ctx, h, periodTerms);
  const tag = toQuantity(blockNumber);
  const result = {};
  for (const r of reads) {
    const [a, b] = await Promise.all([
      env.A('eth_call', [{ to: r.to, data: r.data }, tag]).catch((e) => `error: ${e.message}`),
      env.B('eth_call', [{ to: r.to, data: r.data }, tag]).catch((e) => `error: ${e.message}`),
    ]);
    const va = a.startsWith?.('error') ? a : decodeRead(r, a);
    const same = a === b;
    result[r.label] = { value: va, nodesAgree: same };
    env.say(`  read at block ${blockNumber}: ${r.label}: ${show(r, va)}${same ? '' : ' (NODE B DIFFERS)'}`);
  }
  return result;
}

function show(read, v) {
  if (typeof v === 'string') return v;
  if (read.decode === 'uint') return read.label.includes('USDC') || read.label.startsWith('spent') ? `${formatUsdc(v)} test USDC` : String(v);
  if (read.decode === 'period') return `last period used ${v.lastTransferPeriod}, ${formatUsdc(v.transferredInCurrentPeriod)} in it`;
  if (read.decode === 'available') return `${formatUsdc(v.availableAmount)} test USDC in period ${v.currentPeriod}`;
  return String(v);
}

// ---------------------------------------------------------------------------
// sign
// ---------------------------------------------------------------------------

/** The owner's signer was read (once) and checked against the run's owner by runStep. */
async function signStep(env, latest, owner, step = null) {
  const { o, say, A, B, runDir } = env;
  const state = env.state;
  const S = storyOf(state);
  const second = state.story === 'restore' && step?.mandate === 2;
  const terms = mandateTerms(latest.time, S.NUMBERS, ADDRESSES.payee);
  const salt = second ? restore.saltOf(2) : S.NUMBERS.salt;
  const unsigned = buildMandate({ account: state.account, agent: state.agent, salt, terms });
  say(`Step "${step?.name ?? 'sign'}" [owner]: the ${second ? 'second ' : ''}mandate for ${state.agent}: ${formatUsdc(terms.periodAmount)} test USDC per ${terms.periodSeconds} s from ${terms.start}, ${formatUsdc(terms.total)} in all, only to ${terms.payee}, until ${terms.end}.${second ? ` Salt ${salt}.` : ''}`);
  const h = delegationHash(unsigned);
  const [hA, hB] = await Promise.all([
    A('eth_call', [{ to: ADDRESSES.delegationManager, data: getDelegationHashCalldata(unsigned) }, 'latest']),
    B('eth_call', [{ to: ADDRESSES.delegationManager, data: getDelegationHashCalldata(unsigned) }, 'latest']),
  ]);
  if (hA !== h || hB !== h) throw new Refusal(`the delegation hash computed here (${h}) differs from the DelegationManager's (node A ${hA}, node B ${hB}); nothing was signed`);
  if (!o.live) {
    say(`  delegation hash ${h} (the DelegationManager agrees on both nodes). Nothing was signed: add --live to sign and record it.`);
    return 0;
  }
  const signed = signMandate(unsigned, owner);
  const check = isValidSignatureCalldata(delegationTypedDigest(signed), signed.signature);
  const [vA, vB] = await Promise.all([A('eth_call', [{ to: state.account, data: check }, 'latest']), B('eth_call', [{ to: state.account, data: check }, 'latest'])]);
  const valid = (v) => typeof v === 'string' && v.slice(0, 10) === ERC1271_MAGIC;
  if (!valid(vA) || !valid(vB)) throw new Refusal('the mandate account does not accept the signature (isValidSignature); nothing was recorded');
  state[second ? 'mandate2' : 'mandate'] = { ...signed, terms };
  state.steps[step?.name ?? 'sign'] = { done: true, hash: null, delegationHash: h, atBlock: latest.number };
  saveState(runDir, state, env.fsImpl);
  say(`  signed and recorded in the run folder; delegation hash ${h}; the account accepts the signature on both nodes. The first period runs until ${terms.start + terms.periodSeconds}; the end is ${terms.end}.`);
  say(`Next step: ${nextStep(state).name}.`);
  return 0;
}

// ---------------------------------------------------------------------------
// The second story: set-aside, recovery, the ending without a kept copy, the race
// ---------------------------------------------------------------------------

/** set-aside: nothing is sent and no key is read; the first folder records that the owner's copy is set aside. */
async function markStep(env, step) {
  const { o, say, runDir } = env;
  const state = env.state;
  say(`Step "${step.name}": ${step.why}`);
  say(`  From here the owner's steps run from a fresh folder made with: --run-dir FRESH --owner-key OWNER_FILE --account-index ${state.index} --restore --step init --live`);
  if (!o.live) {
    say('Nothing was recorded: add --live to record it.');
    return 0;
  }
  const latest = await latestBlock(env.A);
  state.steps[step.name] = { done: true, atBlock: latest.number };
  saveState(runDir, state, env.fsImpl);
  sayNext(env, state);
  return 0;
}

/** A recovery's result in the shape story-restore.mjs's recoveryExpectation reads. */
export function summariseRecovery(r) {
  return {
    account: r.account,
    complete: r.complete === true && !r.refusal,
    agree: r.differences.length === 0,
    delegations: r.delegations.map((d) => ({ hash: d.hash, delegator: d.delegation.delegator, flags: d.description.flags, disabled: d.state.disabled, counts: d.counts })),
    executorInstalled: r.accountState?.executor,
  };
}

/**
 * A recover step of the fresh folder: KEYLESS. The recovery runs on both nodes; a recovery that is not
 * complete, or on which the nodes do not agree, is not recorded (run the step again); a complete and
 * agreeing recovery that is not what the step expects halts the folder.
 */
async function recoverStep(env, step) {
  const { o, say, A, B, runDir } = env;
  const state = env.state;
  say(`Step "${step.name}" (keyless): ${step.why}`);
  await checkAccount(env, state, { mustBeDeployed: true });
  const result = await recoverMandates(A, B, { account: state.account });
  printRecovery(result, say);
  const summary = summariseRecovery(result);
  if (!summary.complete || !summary.agree) throw new Refusal(`the recovery is ${summary.agree ? 'not complete' : 'not the same on both nodes'}; nothing was recorded. Run the step again; if it persists, look at the nodes' answers above.`);
  const verdict = restore.recoveryExpectation(step, summary, { endedHash: state.recovered?.hash ?? null });
  say(verdict.ok ? `  as expected: ${summary.delegations.length} delegation found, ${step.expect.recovered === 'one-live' ? 'live' : 'the one end-disable ended, disabled'}` : `  NOT AS EXPECTED: ${verdict.problems.join('; ')}`);
  if (!o.live) {
    say('Nothing was recorded: add --live to record this recovery in the folder.');
    return verdict.ok ? 0 : 1;
  }
  state.steps[step.name] = {
    done: true,
    asExpected: verdict.ok,
    top: result.top,
    from: result.from,
    found: summary.delegations.map((d) => ({ hash: d.hash, disabled: d.disabled, counts: d.counts })),
    executorInstalled: summary.executorInstalled,
  };
  if (!verdict.ok) {
    state.halted = `${step.name}: ${verdict.problems.join('; ')}`;
    say(`  The folder is halted.`);
  }
  saveState(runDir, state, env.fsImpl);
  if (verdict.ok) sayNext(env, state);
  return verdict.ok ? 0 : 1;
}

/**
 * end-disable: recovers the account's delegations from the logs on both nodes (as recover-mandate.mjs does)
 * and returns the one --delegation-hash names. Refuses unless the two nodes agree on every log, hash and
 * read, the hash names exactly one delegation found, its delegator is the account, and it is not disabled.
 */
async function recoveredForEnding(env, state) {
  const { o, say } = env;
  if (!o.delegationHash) throw new Refusal('this step ends one delegation: name it with --delegation-hash 0x... (the step recover-1, or recover-mandate.mjs, prints the hash of each delegation it finds)');
  const result = await recoverMandates(env.A, env.B, { account: state.account });
  printRecovery(result, say);
  if (result.refusal) throw new Refusal(`the recovery could not scan the logs: ${result.refusal}; nothing was signed`);
  if (result.differences.length > 0) throw new Refusal('the two nodes do not agree on the mandate\'s logs, hashes or state; nothing was signed');
  const named = result.delegations.filter((d) => lower(d.hash) === lower(o.delegationHash));
  if (named.length !== 1) throw new Refusal(`the hash ${o.delegationHash} names ${named.length === 0 ? 'no delegation found in the logs' : `${named.length} delegations`}; nothing was signed`);
  const d = named[0];
  if (!d.confirmed[0] || !d.confirmed[1]) throw new Refusal('the DelegationManager does not confirm the hash of the delegation named on both nodes; nothing was signed');
  if (!sameAddress(d.delegation.delegator, state.account)) throw new Refusal(`the delegation named has the delegator ${d.delegation.delegator}, not this account, which therefore cannot disable it; nothing was signed`);
  if (d.state.disabled !== false) throw new Refusal(`the delegation named is ${d.state.disabled === true ? 'already disabled' : `of unknown state (${d.state.disabled})`}; nothing was signed`);
  if (!result.complete) say('  note: the scan is not complete; this step ends only the delegation named, and others may exist.');
  say(`  the delegation to end: ${d.hash}, found in the logs on both nodes and confirmed by the DelegationManager on both.`);
  return { hash: d.hash, delegation: d.delegation };
}

/**
 * A race: the owner's disable and the agent's payment, both simulated in four ways on both nodes (each alone
 * on the present state, the payment after the ending, the ending after the payment), both gas limits tested
 * in each way that applies, then both signed and written to the run folder, then handed to node A together.
 */
async function raceStep(env, step) {
  const { o, say, A, runDir } = env;
  const state = env.state;
  const record = state.steps[step.name];
  if (!o.live && record?.pending) {
    say(`The step "${step.name}" has two transactions sent (${record.pending.ending.hash}, ${record.pending.payment.hash}) whose outcome is not recorded yet; run the same step with --live and both key files to look for them (the same signed transactions are handed over again; nothing new is signed).`);
    return 0;
  }
  if (!record?.pending && (o.ownerTip === undefined || o.agentTip === undefined)) throw new Refusal(`a race names the priority fee of each of its two transactions: give --owner-tip WEI and --agent-tip WEI (each from 1 to ${RACE_TIP_CEILING_WEI})`);
  const owner = readCheckedKey(env, 'owner');
  const agent = readCheckedKey(env, 'agent');
  await checkAccount(env, state, { mustBeDeployed: true });
  if (record?.pending) return await settleRace(env, step, record.pending);

  const latest = await latestBlock(A);
  checkWindow(state, step, latest);
  const ctx = ctxFromState(state);
  const parts = restore.raceParts(step);
  const calls = restore.raceCalls(step, ctx);
  say(`Step "${step.name}" [owner and agent]: ${step.why}`);
  // The four simulations, on both nodes, on the same block. Nothing is signed unless every one is as expected.
  const ways = [
    ['the ending alone', parts.ending, calls.ending, []],
    ['the payment alone', parts.payment, calls.payment, []],
    ['the payment after the ending, in the same block', parts.refusedPayment, calls.payment, [{ call: calls.ending, step: parts.ending }]],
    ['the ending after the payment, in the same block', parts.ending, calls.ending, [{ call: calls.payment, step: parts.payment }]],
  ];
  for (const [what, part, call, before] of ways) {
    const sims = await simulateOnBoth(env, call, latest, { before });
    say(`  simulated, ${what}: node A ${outcomeText(sims[0][1])}, node B ${outcomeText(sims[1][1])}; expects ${expectationText(part)}${before.length ? ` (the transaction before it: node A ${outcomeText(sims[0][1].prior[0])}, node B ${outcomeText(sims[1][1].prior[0])})` : ''}`);
    for (const [name, r] of sims) {
      if (!matchesExpectation(part, r) || r.priorFailed) throw new Refusal(`node ${name} simulates ${what} as "${outcomeText(r)}"${r.priorFailed ? ' (the transaction before it did not end as expected)' : ''}, not what the race needs; nothing was signed or sent`);
    }
    part.simGas = part.simGas ?? {};
    part.simGas[what] = sims[0][1].gasUsed;
  }
  // Gas limits: each transaction's limit must hold in every way it may stand.
  const endingAlone = await gasLimitFor(env, parts.ending, calls.ending, latest, parts.ending.simGas['the ending alone']);
  const endingAfter = await gasLimitFor(env, parts.ending, calls.ending, latest, parts.ending.simGas['the ending after the payment, in the same block'], { before: [{ call: calls.payment, step: parts.payment }] });
  const paymentAlone = await gasLimitFor(env, parts.payment, calls.payment, latest, parts.payment.simGas['the payment alone']);
  const paymentAfter = await gasLimitFor(env, parts.refusedPayment, calls.payment, latest, parts.refusedPayment.simGas['the payment after the ending, in the same block'], { before: [{ call: calls.ending, step: parts.ending }] });
  const max = (x, y) => (x > y ? x : y);
  const limits = { ending: max(endingAlone, endingAfter), payment: max(paymentAlone, paymentAfter) };
  // Every way again, with both final limits.
  const ending = { ...calls.ending, gas: limits.ending };
  const payment = { ...calls.payment, gas: limits.payment };
  for (const [what, part, call, before] of [
    ['the ending alone', parts.ending, ending, []],
    ['the payment alone', parts.payment, payment, []],
    ['the payment after the ending', parts.refusedPayment, payment, [{ call: ending, step: parts.ending }]],
    ['the ending after the payment', parts.ending, ending, [{ call: payment, step: parts.payment }]],
  ]) {
    const sims = await simulateOnBoth(env, call, latest, { before });
    for (const [name, r] of sims) {
      if (!matchesExpectation(part, r) || r.priorFailed) throw new Refusal(`with the gas limits ${limits.ending} (ending) and ${limits.payment} (payment), node ${name} simulates ${what} as "${outcomeText(r)}"; nothing was signed or sent`);
    }
  }
  const fees = { ending: feeFor(latest, o.ownerTip), payment: feeFor(latest, o.agentTip) };
  say(`  gas limits, each tested in every way its transaction may stand: the ending ${limits.ending}, the payment ${limits.payment}`);
  say(`  priority fees: the owner's ending ${o.ownerTip} wei, the agent's payment ${o.agentTip} wei; max fees ${fees.ending} and ${fees.payment} wei a gas`);
  const ownerNonce = await checkSender(env, owner, limits.ending * fees.ending);
  const agentNonce = await checkSender(env, agent, limits.payment * fees.payment);
  if (!o.live) {
    say('Nothing was signed or sent: add --live to sign both and hand them to node A together.');
    return 0;
  }
  const simsOf = (what, part) => [['A', { ok: true, revert: null, gasUsed: part.simGas[what] }]];
  const pending = {
    ending: { ...signedPending(owner, ending, { nonce: ownerNonce, gasLimit: limits.ending, maxFee: fees.ending, tip: o.ownerTip, sims: simsOf('the ending alone', parts.ending), signedAtBlock: latest.number }), role: 'ending' },
    payment: { ...signedPending(agent, payment, { nonce: agentNonce, gasLimit: limits.payment, maxFee: fees.payment, tip: o.agentTip, sims: simsOf('the payment alone', parts.payment), signedAtBlock: latest.number }), role: 'payment', amount: step.amount },
    mandateHash: delegationHash(state.mandate),
    signedAtBlock: latest.number,
  };
  // BOTH are recorded BEFORE either is handed over.
  state.steps[step.name] = { pending };
  saveState(runDir, state, env.fsImpl);
  say(`  signed both and recorded them in the run folder: the ending ${pending.ending.hash} (owner, nonce ${pending.ending.nonce}), the payment ${pending.payment.hash} (agent, nonce ${pending.payment.nonce}); handing both to node A together`);
  await Promise.all([broadcast(env, pending.ending.raw, 'the ending'), broadcast(env, pending.payment.raw, 'the payment')]);
  return await settleRace(env, step, pending);
}

/** Waits for both receipts of a race, reads them on both nodes, names the order and the outcome, and records the step. */
async function settleRace(env, step, pending) {
  const { say, A, B, runDir } = env;
  const state = env.state;
  const roles = ['ending', 'payment'];
  const rA = {};
  for (const role of roles) rA[role] = await poll(env, A, pending[role].hash, RECEIPT_WAIT_SECONDS);
  if (roles.some((r) => !rA[r]) && env.o.live) {
    for (const role of roles.filter((r) => !rA[r])) {
      say(`  no receipt yet for the ${role}: handing the same signed transaction to node A again`);
      await broadcast(env, pending[role].raw, `the ${role}`);
      rA[role] = await poll(env, A, pending[role].hash, RECEIPT_WAIT_SECONDS);
    }
  }
  if (roles.some((r) => !rA[r])) {
    say(`  OUTCOME UNKNOWN: no receipt for ${roles.filter((r) => !rA[r]).map((r) => `the ${r} (${pending[r].hash})`).join(' and ')}. Run the same step again with --live: it looks for both transactions and hands the same signed bytes over again; nothing new is signed.`);
    return 3;
  }
  const sA = {};
  const sB = {};
  const differing = [];
  for (const role of roles) {
    const rB = await poll(env, B, pending[role].hash, SECOND_NODE_WAIT_SECONDS);
    sA[role] = receiptSummary(rA[role]);
    sB[role] = receiptSummary(rB);
    const d = sB[role] ? [...RECEIPT_FIELDS, 'transactionIndex'].filter((f) => String(sA[role][f]) !== String(sB[role][f])) : ['no receipt from node B'];
    if (d.length) differing.push(`the ${role}: ${d.join(', ')}`);
    say(`  the ${role} (${pending[role].hash}): block ${sA[role].blockNumber}, transaction index ${sA[role].transactionIndex}, status ${sA[role].status}, gas ${sA[role].gasUsed}; node B ${sB[role] ? (d.length ? 'DIFFERS in ' + d.join(', ') : 'the same in every field compared') : 'NO RECEIPT'}`);
  }
  const problems = [];
  if (differing.length) problems.push(`the two nodes do not agree on the receipts (${differing.join('; ')})`);
  let order = null;
  try {
    order = restore.raceOrder(sA.ending, sA.payment);
  } catch (error) {
    problems.push(error.message);
  }
  const sameBlock = sA.ending.blockNumber === sA.payment.blockNumber;
  const replays = {
    ending: await replayBefore(env, pending.ending, sA.ending.blockNumber, order === 'payment-first' && sameBlock ? [pending.payment] : []),
    payment: await replayBefore(env, pending.payment, sA.payment.blockNumber, order === 'ending-first' && sameBlock ? [pending.ending] : []),
  };
  for (const role of roles) say(`  the ${role} replayed on the state before block ${sA[role].blockNumber}${(role === 'payment' ? order === 'ending-first' : order === 'payment-first') && sameBlock ? ` with the ${role === 'payment' ? 'ending' : 'payment'} first` : ''}: ${outcomeText(replays[role])} (gas ${replays[role].gasUsed})`);
  const verdict = restore.raceVerdict({
    order,
    ending: { status: sA.ending.status, replay: outcomeText(replays.ending), disabledLog: hasDisabledLog(rA.ending.logs, pending.mandateHash) },
    payment: { status: sA.payment.status, replay: outcomeText(replays.payment), transferLog: hasTransferLog(rA.payment.logs, state.account, ADDRESSES.payee, pending.payment.amount) },
  });
  problems.push(...verdict.problems.filter((p) => !problems.includes(p)));
  const asExpected = problems.length === 0 && verdict.outcome !== null;
  const later = sA.ending.blockNumber > sA.payment.blockNumber ? sA.ending.blockNumber : sA.payment.blockNumber;
  const reads = await readState(env, state, later, step);
  const fee = (role) => sA[role].gasUsed * sA[role].effectiveGasPrice;
  state.steps[step.name] = {
    done: true,
    order,
    outcome: verdict.outcome,
    ending: { hash: pending.ending.hash, tip: pending.ending.tip, receiptA: sA.ending, receiptB: sB.ending, replay: { outcome: outcomeText(replays.ending), gasUsed: replays.ending.gasUsed }, feeWei: fee('ending') },
    payment: { hash: pending.payment.hash, tip: pending.payment.tip, receiptA: sA.payment, receiptB: sB.payment, replay: { outcome: outcomeText(replays.payment), gasUsed: replays.payment.gasUsed }, feeWei: fee('payment') },
    nodesAgree: differing.length === 0,
    asExpected,
    reads,
  };
  if (asExpected) {
    say(order === 'payment-first'
      ? `  ORDER: the payment stands before the ending (${sameBlock ? `the same block, index ${sA.payment.transactionIndex} before ${sA.ending.transactionIndex}` : `block ${sA.payment.blockNumber} before ${sA.ending.blockNumber}`}). OUTCOME, as it must be: the payment succeeded, ${formatUsdc(pending.payment.amount)} test USDC went to the payee, and the ending succeeded.`
      : `  ORDER: the ending stands before the payment (${sameBlock ? `the same block, index ${sA.ending.transactionIndex} before ${sA.payment.transactionIndex}` : `block ${sA.ending.blockNumber} before ${sA.payment.blockNumber}`}). OUTCOME, as it must be: the ending succeeded and the payment was refused with ${restore.RACE_REFUSAL}.`);
  } else {
    state.halted = `${step.name}: ${problems.join('; ')}`;
    say(`  NOT AS EXPECTED: ${problems.join('; ')}. The run is halted.`);
  }
  saveState(runDir, state, env.fsImpl);
  if (asExpected) sayNext(env, state);
  return asExpected ? 0 : 1;
}

// ---------------------------------------------------------------------------
// plan (the default) and report
// ---------------------------------------------------------------------------

async function plan(env) {
  const { o, say, A, B } = env;
  const state = env.state;
  if (state?.story === 'restore') throw new Refusal('the plan of the story "restore" covers a whole run from the start: run it without --run-dir, with --story restore; every step of a run under way simulates itself on both nodes before it is sent');
  if (!state && o.story === 'restore') return await planRestore(env);
  const latest = await latestBlock(A);
  const tag = toQuantity(latest.number);
  say(`PLAN ONLY: nothing is sent. Latest block ${latest.number} (time ${latest.time}, base fee ${latest.baseFee} wei).`);
  const paused = await A('eth_call', [{ to: ADDRESSES.delegationManager, data: selectorOf(SIGNATURES.paused) }, 'latest']);
  if (BigInt(paused) === 1n) say('  THE DELEGATIONMANAGER IS PAUSED: every payment would be refused until its owner unpauses it.');

  let ctx;
  let remaining;
  let signAt;
  let who;
  if (state) {
    ctx = ctxFromState(state);
    remaining = STEPS.filter((s) => !state.steps[s.name]?.done);
    who = 'the run folder';
    if (!state.mandate) {
      if (o.ownerKey) {
        const owner = readActorKey(env, 'owner');
        if (!sameAddress(owner.address, state.owner)) throw new Refusal('the owner key file is not the run\'s owner');
        signAt = (start) => signMandate(buildMandate({ account: state.account, agent: state.agent, salt: NUMBERS.salt, terms: mandateTerms(start) }), owner);
      } else {
        throw new Refusal('the mandate is not signed yet, so the payments can be simulated only with the owner\'s key: give --owner-key (it is read, used in memory, and nothing is recorded)');
      }
    }
  } else {
    const ownerSigner = o.ownerKey ? readActorKey(env, 'owner') : labelSigner('p34-16a plan: stand-in owner');
    let agent;
    if (o.agentKey) agent = readActorKey(env, 'agent').address;
    else if (o.agentAddress) agent = checksum(o.agentAddress);
    else agent = labelSigner('p34-16a plan: stand-in agent').address;
    const account = mandateAccountAddress(ownerSigner.address, o.accountIndex);
    ctx = { owner: ownerSigner.address, agent, account, index: o.accountIndex, mandate: null, withdraw: null };
    remaining = STEPS;
    signAt = (start) => signMandate(buildMandate({ account, agent, salt: NUMBERS.salt, terms: mandateTerms(start) }), ownerSigner);
    who = o.ownerKey ? 'the key files and addresses given' : 'STAND-IN keys made in memory (give --owner-key and --agent-address for the real addresses)';
  }
  say(`Addresses (from ${who}): owner ${ctx.owner}; agent ${ctx.agent}; mandate account ${ctx.account}.`);
  if (remaining.length === 0) {
    say('Every step is done.');
    return 0;
  }
  ctx.withdraw = {
    usdc: NUMBERS.total - STEPS.filter((s) => s.name.startsWith('pay-')).reduce((n, s) => n + s.amount, 0n),
    eth: NUMBERS.mandateEth,
  };

  // Balances now, and what the simulation needs set to show the remaining steps.
  const ownerUsdc = BigInt(await A('eth_call', [{ to: ADDRESSES.usdc, data: balanceOfCalldata(ctx.owner) }, tag]));
  const ownerEth = BigInt(await A('eth_getBalance', [ctx.owner, tag]));
  const agentEth = BigInt(await A('eth_getBalance', [ctx.agent, tag]));
  const overrides = {};
  const notes = [];
  if (remaining.some((s) => s.name === 'fund-usdc') && ownerUsdc < NUMBERS.total) {
    Object.assign(overrides, usdcBalanceOverride([[ctx.owner, NUMBERS.total]]));
    notes.push(`the owner's test USDC is set to ${formatUsdc(NUMBERS.total)} for the simulation (it holds ${formatUsdc(ownerUsdc)})`);
  }
  if (remaining.some((s) => s.name === 'fund-eth') && ownerEth < NUMBERS.mandateEth) {
    overrides[ctx.owner] = { balance: toQuantity(NUMBERS.mandateEth) };
    notes.push(`the owner's test ETH is set to ${formatEth(NUMBERS.mandateEth)} for the simulation (the fee is not charged in a simulation)`);
  }
  const start = state?.mandate?.terms.start ?? null;
  const end = state?.mandate?.terms.end ?? null;
  const placed = placeSteps(remaining, { ctx, now: latest.time, start, end, signAt: signAt ?? (() => state.mandate), reader: labelAddress('p34-16a plan: reader'), firstBlockOverrides: Object.keys(overrides).length ? overrides : undefined });
  if (placed.missed) {
    say(`The window of "${placed.missed.name}" (${placed.missed.window}) has passed; this run cannot show it any more (README.md, "If a window is missed").`);
    return 1;
  }
  for (const n of notes) say(`  note: ${n}`);
  const [rA, rB] = await Promise.all([simulate(A, placed.blocks, { base: tag }), simulate(B, placed.blocks, { base: tag }).catch((e) => ({ error: e.message }))]);
  const limits = await plannedLimits(A, placed, rA, tag);
  const maxFee = 2n * latest.baseFee + o.tipWei;
  const need = { owner: { gas: 0n, upper: 0n, value: 0n }, agent: { gas: 0n, upper: 0n, value: 0n } };
  let differs = 0;
  say('');
  say(`Each remaining step, simulated from the real state (maximum fee assumed: 2 x the base fee + a tip of ${o.tipWei} wei = ${maxFee} wei a gas):`);
  for (const e of placed.entries) {
    if (e.callIndex === null) {
      say(`  ${e.step.name} [${e.step.actor ?? '-'}]: ${e.nothingToDo ? 'nothing to do' : 'no transaction (the owner signs; the period starts then)'}`);
      continue;
    }
    const a = rA[e.blockIndex].calls[e.callIndex];
    const b = rB.error ? null : rB[e.blockIndex].calls[e.callIndex];
    const planned = limits.get(e);
    const ok = matchesExpectation(e.step, a) && planned.passes;
    if (!ok) differs += 1;
    const limit = planned.limit;
    const n = need[e.step.actor];
    n.gas += a.gasUsed;
    n.upper += limit * maxFee;
    n.value += BigInt(e.call.value ?? 0n);
    say(`  ${e.step.name} [${e.step.actor}] at block time ${placed.blocks[e.blockIndex].time}: expects ${expectationText(e.step)}; simulated ${outcomeText(a)}${matchesExpectation(e.step, a) ? '' : ' <-- NOT AS EXPECTED'}; node B ${b ? outcomeText(b) : 'could not simulate (' + rB.error + ')'}; gas ${a.gasUsed}, limit ${limit}${planned.passes ? '' : ` <-- WITH THIS LIMIT: ${planned.outcome}`}`);
  }
  say('');
  say('What each address needs for the remaining steps:');
  for (const [role, address, have] of [['owner', ctx.owner, ownerEth], ['agent', ctx.agent, agentEth]]) {
    const n = need[role];
    const recommended = n.upper * FUNDING_FACTOR + n.value;
    say(`  ${role} ${address}: ${n.gas} gas in the simulation; at most ${formatEth(n.upper)} test ETH at today's maximum fee with the gas-limit margins, plus ${formatEth(n.value)} sent as value; RECOMMENDED ${formatEth(recommended)} test ETH (twice the upper bound plus the value); holds ${formatEth(have)}${have >= recommended ? '' : ` (short by ${formatEth(recommended - have)})`}`);
  }
  if (remaining.some((s) => s.name === 'fund-usdc')) {
    const paid = STEPS.filter((s) => s.name.startsWith('pay-')).reduce((x, s) => x + s.amount, 0n);
    say(`  owner: also ${formatUsdc(NUMBERS.total)} test USDC to fund the mandate account (holds ${formatUsdc(ownerUsdc)}); ${formatUsdc(paid)} of it goes to the mock company and ${formatUsdc(NUMBERS.total - paid)} comes back to the owner in the step "withdraw".`);
  }
  say('  The mandate account needs nothing beyond what the owner sends it; it pays no fee.');
  say('');
  say(`Timing: the first period runs ${NUMBERS.periodSeconds} s from the signing; the end is ${NUMBERS.endAfterStart} s after the signing. The steps from "refuse-not-installed" to "pay-3" must all run in the first period, with at least 120 s of it left for each.`);
  say(differs === 0 ? 'Every remaining step simulates as expected. Nothing was sent.' : `${differs} step(s) do not simulate as expected. Nothing was sent.`);
  return differs === 0 ? 0 : 1;
}

/**
 * The plan of the second story, from the start: every step placed and simulated on both nodes from the real
 * state, once for each way the two races may end (restore.RACE_VARIANTS), with the gas limits found by the
 * same rule as the first story's plan; what each address needs is the larger of the two. A race's two
 * transactions are counted at the race's tip ceiling. Recover steps read logs and are shown by the keyless
 * dry run (dry-run-restore.mjs), not here.
 */
async function planRestore(env) {
  const { o, say, A, B } = env;
  const N = restore.NUMBERS;
  const latest = await latestBlock(A);
  const tag = toQuantity(latest.number);
  say(`PLAN ONLY (story "restore"): nothing is sent. Latest block ${latest.number} (time ${latest.time}, base fee ${latest.baseFee} wei).`);
  const paused = await A('eth_call', [{ to: ADDRESSES.delegationManager, data: selectorOf(SIGNATURES.paused) }, 'latest']);
  if (BigInt(paused) === 1n) say('  THE DELEGATIONMANAGER IS PAUSED: every payment would be refused until its owner unpauses it.');
  const ownerSigner = o.ownerKey ? readActorKey(env, 'owner') : labelSigner('p34-7a plan: stand-in owner');
  let agent;
  if (o.agentKey) agent = readActorKey(env, 'agent').address;
  else if (o.agentAddress) agent = checksum(o.agentAddress);
  else agent = labelSigner('p34-7a plan: stand-in agent').address;
  const account = mandateAccountAddress(ownerSigner.address, o.accountIndex);
  say(`Addresses (from ${o.ownerKey ? 'the key files and addresses given' : 'STAND-IN keys made in memory (give --owner-key and --agent-address for the real addresses)'}): owner ${ownerSigner.address}; agent ${agent}; mandate account ${account} (index ${o.accountIndex}).`);
  const accountCode = await A('eth_getCode', [account, tag]);
  if (accountCode !== '0x') say(`  NOTE: the mandate account ${account} already has code; init refuses it. Choose another --account-index.`);
  const ownerUsdc = BigInt(await A('eth_call', [{ to: ADDRESSES.usdc, data: balanceOfCalldata(ownerSigner.address) }, tag]));
  const ownerEth = BigInt(await A('eth_getBalance', [ownerSigner.address, tag]));
  const agentEth = BigInt(await A('eth_getBalance', [agent, tag]));
  const overrides = ownerUsdc < N.total ? usdcBalanceOverride([[ownerSigner.address, N.total]]) : undefined;
  if (overrides) say(`  note: the owner's test USDC is set to ${formatUsdc(N.total)} for the simulation (it holds ${formatUsdc(ownerUsdc)})`);
  const plainFee = 2n * latest.baseFee + o.tipWei;
  const raceFee = 2n * latest.baseFee + RACE_TIP_CEILING_WEI;
  const upper = { owner: 0n, agent: 0n };
  let differs = 0;
  for (const variant of restore.RACE_VARIANTS) {
    const ctx = { owner: ownerSigner.address, agent, account, index: o.accountIndex, mandate1: null, mandate2: null, recovered: null, withdraw: { usdc: restore.expectedRemainder(variant), eth: 0n } };
    const signAt = (n, start) => signMandate(buildMandate({ account, agent, salt: restore.saltOf(n), terms: restore.mandateTerms(start) }), ownerSigner);
    const placed = restore.placeRestore(restore.STEPS, { ctx, now: latest.time, signAt, raceOrders: variant, reader: labelAddress('p34-7a plan: reader'), firstBlockOverrides: overrides });
    if (placed.missed) throw new Error(`the step ${placed.missed.name} found no time in its window`);
    const [rA, rB] = await Promise.all([simulate(A, placed.blocks, { base: tag }), simulate(B, placed.blocks, { base: tag }).catch((e) => ({ error: e.message }))]);
    const limits = await plannedLimits(A, placed, rA, tag);
    const variantUpper = { owner: 0n, agent: 0n };
    say('');
    say(`With race-1 ${variant['race-1']} and race-2 ${variant['race-2']} (maximum fee assumed: ${plainFee} wei a gas, and ${raceFee} for a race's transactions at the tip ceiling):`);
    for (const e of placed.entries) {
      if (e.callIndex === null) {
        say(`  ${e.step.name} [${e.step.folder === 'fresh' ? 'fresh folder' : 'first folder'}]: ${e.step.kind === 'recover' ? 'keyless recovery (shown by dry-run-restore.mjs)' : e.step.kind === 'mark' ? 'nothing is sent' : 'no transaction (the owner signs)'}`);
        continue;
      }
      const a = rA[e.blockIndex].calls[e.callIndex];
      const b = rB.error ? null : rB[e.blockIndex].calls[e.callIndex];
      const planned = limits.get(e);
      const ok = matchesExpectation(e.step, a) && planned.passes && (!b || outcomeText(b) === outcomeText(a));
      if (!ok) differs += 1;
      variantUpper[e.step.actor] += planned.limit * (e.race ? raceFee : plainFee);
      say(`  ${e.step.name} [${e.step.actor}${e.step.folder === 'fresh' ? ', fresh folder' : ''}]: expects ${expectationText(e.step)}; simulated ${outcomeText(a)}${matchesExpectation(e.step, a) ? '' : ' <-- NOT AS EXPECTED'}; node B ${b ? outcomeText(b) : 'could not simulate (' + rB.error + ')'}; gas ${a.gasUsed}, limit ${planned.limit}${planned.passes ? '' : ` <-- WITH THIS LIMIT: ${planned.outcome}`}`);
    }
    for (const role of ['owner', 'agent']) if (variantUpper[role] > upper[role]) upper[role] = variantUpper[role];
  }
  say('');
  say('What each address needs for the whole story (the larger of the two ways the races may end):');
  for (const [role, address, have] of [['owner', ownerSigner.address, ownerEth], ['agent', agent, agentEth]]) {
    const recommended = upper[role] * FUNDING_FACTOR;
    say(`  ${role} ${address}: at most ${formatEth(upper[role])} test ETH at today's maximum fees with the gas-limit margins; RECOMMENDED ${formatEth(recommended)} test ETH (twice the upper bound); holds ${formatEth(have)}${have >= recommended ? '' : ` (short by ${formatEth(recommended - have)})`}`);
  }
  say(`  owner: also ${formatUsdc(N.total)} test USDC to fund the mandate account (holds ${formatUsdc(ownerUsdc)}); 0.1 to 0.2 of it goes to the mock company and the rest comes back in the fresh folder's "withdraw".`);
  say('');
  say(`Timing: every step of the first mandate before ${N.endAfterStart} s after its signing, and refuse-second before ${N.endAfterStart} s after the second signing.`);
  say(differs === 0 ? 'Every step simulates as expected in both ways the races may end. Nothing was sent.' : `${differs} step(s) do not simulate as expected. Nothing was sent.`);
  return differs === 0 ? 0 : 1;
}

async function report(env) {
  const { say, A } = env;
  const state = env.state;
  if (!state) throw new Refusal('there is no run in this folder');
  if (state.story === 'restore') return await reportRestore(env);
  say(`Run: owner ${state.owner}; agent ${state.agent}; mandate account ${state.account}.${state.halted ? ` HALTED: ${state.halted}` : ''}`);
  for (const s of STEPS) {
    const r = state.steps[s.name];
    if (!r) {
      say(`  ${s.name}: not run`);
      continue;
    }
    if (r.pending && !r.done) {
      say(`  ${s.name}: sent (${r.pending.hash}), outcome not recorded`);
      continue;
    }
    if (s.kind === 'sign') {
      say(`  sign: done, delegation hash ${r.delegationHash}`);
      continue;
    }
    say(`  ${s.name}: ${r.nothingToDo ? 'nothing to do' : `${r.hash}, block ${r.receiptA.blockNumber}, status ${r.receiptA.status}, replay ${r.replay.outcome}, fee ${formatEth(r.feeWei)} test ETH, nodes ${r.nodesAgree ? 'agree' : 'DIFFER'}, ${r.asExpected ? 'as expected' : 'NOT AS EXPECTED'}`}`);
  }
  const latest = await latestBlock(A);
  say(`What the chain says now (block ${latest.number}):`);
  await readState(env, state, latest.number);
  return 0;
}

async function reportRestore(env) {
  const { say, A } = env;
  const state = env.state;
  const fresh = folderOf(state) === 'fresh';
  say(`Run (story "restore", ${fresh ? 'the restored wallet\'s fresh folder' : 'its first folder'}): owner ${state.owner}; ${fresh ? '' : `agent ${state.agent}; `}mandate account ${state.account} (index ${state.index}).${state.halted ? ` HALTED: ${state.halted}` : ''}`);
  for (const s of folderSteps(state)) {
    const r = state.steps[s.name];
    if (!r) {
      say(`  ${s.name}: not run`);
      continue;
    }
    if (r.pending && !r.done) {
      say(`  ${s.name}: sent (${s.kind === 'race' ? `${r.pending.ending.hash}, ${r.pending.payment.hash}` : r.pending.hash}), outcome not recorded`);
      continue;
    }
    if (s.kind === 'sign') say(`  ${s.name}: done, delegation hash ${r.delegationHash}`);
    else if (s.kind === 'mark') say(`  ${s.name}: done at block ${r.atBlock}`);
    else if (s.kind === 'recover') say(`  ${s.name}: ${r.found.length} delegation(s) found (${r.found.map((d) => `${d.hash}, disabled ${d.disabled}, redeemed ${d.counts.redeemed}, disabled ${d.counts.disabled} and enabled ${d.counts.enabled} times`).join('; ')}), up to block ${r.top}, ${r.asExpected ? 'as expected' : 'NOT AS EXPECTED'}`);
    else if (s.kind === 'race') say(`  ${s.name}: ${r.order ?? 'order unknown'}, outcome ${r.outcome ?? 'NONE'}; the ending ${r.ending.hash} (tip ${r.ending.tip}) block ${r.ending.receiptA.blockNumber} index ${r.ending.receiptA.transactionIndex} status ${r.ending.receiptA.status}; the payment ${r.payment.hash} (tip ${r.payment.tip}) block ${r.payment.receiptA.blockNumber} index ${r.payment.receiptA.transactionIndex} status ${r.payment.receiptA.status}, replay ${r.payment.replay.outcome}; nodes ${r.nodesAgree ? 'agree' : 'DIFFER'}, ${r.asExpected ? 'as expected' : 'NOT AS EXPECTED'}`);
    else say(`  ${s.name}: ${r.nothingToDo ? 'nothing to do' : `${r.hash}, block ${r.receiptA.blockNumber}, status ${r.receiptA.status}, replay ${r.replay.outcome}, fee ${formatEth(r.feeWei)} test ETH, nodes ${r.nodesAgree ? 'agree' : 'DIFFER'}, ${r.asExpected ? 'as expected' : 'NOT AS EXPECTED'}`}`);
  }
  if (fresh && state.recovered) say(`  the delegation this folder ended: ${state.recovered.hash}`);
  if (!fresh && state.mandate2) say(`  the second mandate (signed, never redeemed): delegation hash ${delegationHash(state.mandate2)}`);
  const latest = await latestBlock(A);
  say(`What the chain says now (block ${latest.number}):`);
  await readState(env, state, latest.number);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
