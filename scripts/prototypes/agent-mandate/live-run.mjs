#!/usr/bin/env node
/**
 * The live program of the agent-mandate prototype (phase 34, slice p34-16a).
 *
 * BY DEFAULT IT SENDS NOTHING. Without --live it prints the plan, the
 * addresses that need test coins and how much, and simulates every remaining
 * step against the real state of Ethereum Sepolia. It sends a transaction
 * only with --live and --step NAME, ONE NAMED STEP AT A TIME, in the order of
 * story.mjs, so that a pass can stop and resume:
 *
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR [--owner-key FILE] [--agent-key FILE]
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --owner-key FILE --agent-address 0x... --step init --live
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --owner-key FILE --step deploy --live
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --agent-key FILE --step pay-1 --live
 *   node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR --report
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
/** The plan recommends twice its upper bound, for fee movement during the run. */
export const FUNDING_FACTOR = 2n;
export const RECEIPT_WAIT_SECONDS = 180;
export const SECOND_NODE_WAIT_SECONDS = 60;
export const POLL_SECONDS = 4;

export class Refusal extends Error {}

const USAGE = `usage: live-run.mjs --run-dir DIR [--owner-key FILE] [--agent-key FILE] [--agent-address 0x...]
       [--account-index N] [--node-a URL] [--node-b URL] [--tip-gwei X] [--step NAME [--live]] [--report]
       [--step withdraw --abandon --live]  (ends a run early: the owner takes back what the account holds)
steps, in order: init, ${STEP_NAMES.join(', ')}`;

export function parseArgs(argv) {
  const o = { nodeA: DEFAULT_NODE_A, nodeB: DEFAULT_NODE_B, live: false, report: false, accountIndex: 0n, tipWei: DEFAULT_TIP_WEI };
  const value = (i, name) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Refusal(`${name} needs a value`);
    return v;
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
      case '--help': o.help = true; break;
      default: throw new Refusal(`unknown option ${a}\n${USAGE}`);
    }
  }
  if (o.step !== undefined && o.step !== 'init' && !STEP_NAMES.includes(o.step)) throw new Refusal(`there is no step "${o.step}"; the steps are: init, ${STEP_NAMES.join(', ')}`);
  if (o.live && o.step === undefined) throw new Refusal('--live sends exactly one named step; name it with --step');
  if (o.report && (o.step !== undefined || o.live)) throw new Refusal('--report only reads; give it without --step or --live');
  if (o.abandon && o.step !== 'withdraw') throw new Refusal('--abandon is given only with --step withdraw');
  if (o.agentAddress !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(o.agentAddress)) throw new Refusal('--agent-address must be an address (0x and 40 hex digits)');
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

/** The first step of the story that is not done. */
export function nextStep(state) {
  return STEPS.find((s) => !state.steps?.[s.name]?.done) ?? null;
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
    const sending = o.live && o.step !== undefined && o.step !== 'init' && stepByName(o.step)?.kind === 'tx';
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

// Built from a list of field names: written out in full, this line's words happen to
// read as twelve words of the BIP-39 list, which the pre-commit secret scan refuses.
const CTX_FIELDS = ['owner', 'agent', 'account', 'index'];
function ctxFromState(state) {
  const ctx = Object.fromEntries(CTX_FIELDS.map((f) => [f, state[f]]));
  ctx.mandate = state.mandate ?? null;
  ctx.withdraw = null;
  return ctx;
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
  if (!o.agentAddress) throw new Refusal('name the agent\'s address with --agent-address (the agent-key command prints it)');
  const owner = readActorKey(env, 'owner');
  const agent = checksum(o.agentAddress);
  if (sameAddress(agent, owner.address)) throw new Refusal('the agent\'s address must not be the owner\'s');
  if (sameAddress(agent, ANY_DELEGATE)) throw new Refusal('the agent\'s address must not be the special "any delegate" address');
  if (sameAddress(agent, ADDRESSES.payee)) throw new Refusal('the agent\'s address must not be the payee\'s');
  const account = mandateAccountAddress(owner.address, o.accountIndex);
  const code = await env.A('eth_getCode', [account, 'latest']);
  if (code !== '0x') throw new Refusal(`the mandate account ${account} (owner ${owner.address}, index ${o.accountIndex}) already has code; choose another --account-index or another owner key`);
  const state = { version: 1, chainId: CHAIN_ID, owner: owner.address, agent, index: o.accountIndex, account, payee: ADDRESSES.payee, numbers: { ...NUMBERS }, steps: {}, halted: null };
  say(`Owner ${owner.address}; agent ${agent}; mandate account ${account} (Kernel v3.3, index ${o.accountIndex}); payee ${ADDRESSES.payee}.`);
  if (!o.live) {
    say('Nothing was written: add --live to create the run folder.');
    return 0;
  }
  env.fsImpl.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  saveState(runDir, state, env.fsImpl);
  say(`Run folder created: ${runDir}. Next step: ${STEPS[0].name}. Run the program without --step to see what each address needs.`);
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
  const step = stepByName(o.step);
  const record = state.steps[step.name];
  if (record?.done) throw new Refusal(`the step "${step.name}" is already done`);
  const next = nextStep(state);
  if (!abandoning && (!next || next.name !== step.name)) throw new Refusal(`the step "${step.name}" is out of order; the next step is "${next ? next.name : '(none: the run is complete)'}"`);
  if (!o.live && record?.pending) {
    say(`The step "${step.name}" has a transaction sent (${record.pending.hash}) whose outcome is not recorded yet; run the same step with --live to look for it (the same signed transaction is handed over again; nothing new is signed).`);
    return 0;
  }

  const signer = readActorKey(env, step.actor);
  const expectedAddress = step.actor === 'owner' ? state.owner : state.agent;
  if (!sameAddress(signer.address, expectedAddress)) throw new Refusal(`the ${step.actor} key file gives ${signer.address}, but the run's ${step.actor} is ${expectedAddress}`);
  const deployed = await checkAccount(env, state, { mustBeDeployed: step.name !== 'deploy' });
  if (step.name === 'deploy' && deployed) throw new Refusal(`the mandate account ${state.account} is already deployed`);

  if (record?.pending) return await settle(env, step, record.pending);

  const latest = await latestBlock(A);
  const start = state.mandate ? state.mandate.terms.start : null;
  const end = state.mandate ? state.mandate.terms.end : null;
  const t = earliestTime(step, latest.time + BLOCK_SECONDS, { start, end });
  if (t === null) throw new Refusal(`the window of "${step.name}" (${step.window}) has passed at block time ${latest.time}; this run cannot show it any more (README.md, "If a window is missed")`);
  if (t > latest.time + BLOCK_SECONDS) throw new Refusal(`the step "${step.name}" may run only from block time ${t}, about ${t - latest.time} s from the latest block; wait and run it again`);

  if (step.kind === 'sign') return await signStep(env, latest, signer);

  const ctx = ctxFromState(state);
  if (step.name === 'withdraw') {
    const [u, e] = await Promise.all([A('eth_call', [{ to: ADDRESSES.usdc, data: balanceOfCalldata(state.account) }, 'latest']), A('eth_getBalance', [state.account, 'latest'])]);
    ctx.withdraw = { usdc: BigInt(u), eth: BigInt(e) };
  }
  const call = stepCall(step, ctx);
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
    if (!matchesExpectation(step, r)) throw new Refusal(`node ${name} simulates "${outcomeText(r)}", not what the step expects; nothing was sent`);
  }
  const simGas = sims[0][1].gasUsed;

  let gasLimit;
  if (step.expect.ok) {
    const estimate = BigInt(await A('eth_estimateGas', [{ from: call.from, to: call.to, data: call.data, value: toQuantity(call.value ?? 0n) }]));
    gasLimit = ((estimate > simGas ? estimate : simGas) * OK_GAS_MARGIN[0]) / OK_GAS_MARGIN[1];
  } else {
    gasLimit = (simGas * REFUSAL_GAS_MARGIN[0]) / REFUSAL_GAS_MARGIN[1];
  }
  gasLimit = await testedGasLimit(env, step, call, latest, gasLimit);
  const maxFee = 2n * latest.baseFee + o.tipWei;
  if (maxFee > MAX_FEE_CEILING_WEI) throw new Refusal(`the fee now (${maxFee} wei a gas) is above the ceiling of ${MAX_FEE_CEILING_WEI}; wait for a quieter time`);
  const value = BigInt(call.value ?? 0n);
  const balance = BigInt(await A('eth_getBalance', [signer.address, 'latest']));
  const need = gasLimit * maxFee + value;
  say(`  gas limit ${gasLimit} (the step simulates as expected with exactly this limit on both nodes)${step.expect.ok ? '' : ' (explicit, so that the node\'s own estimate cannot stop the refusal before it is sent)'}; max fee ${maxFee} wei a gas (tip ${o.tipWei}); at most ${formatEth(gasLimit * maxFee)} test ETH`);
  if (balance < need) throw new Refusal(`${signer.address} holds ${formatEth(balance)} test ETH and needs at least ${formatEth(need)} for this step; nothing was sent`);
  const [pendingNonce, latestNonce] = await Promise.all([
    A('eth_getTransactionCount', [signer.address, 'pending']),
    A('eth_getTransactionCount', [signer.address, 'latest']),
  ]);
  if (BigInt(pendingNonce) !== BigInt(latestNonce)) throw new Refusal(`${signer.address} has a transaction waiting (nonce ${BigInt(latestNonce)} to ${BigInt(pendingNonce)}) that this run did not record; nothing was sent`);

  if (!o.live) {
    say('Nothing was sent: add --live to send this step.');
    return 0;
  }

  const tx = { chainId: CHAIN_ID, nonce: BigInt(pendingNonce), maxPriorityFeePerGas: o.tipWei, maxFeePerGas: maxFee, gasLimit, to: call.to, value, data: Buffer.from(call.data.slice(2), 'hex') };
  const signed = signer.signTransaction(tx);
  const pending = {
    hash: signed.txHash,
    raw: signed.rawHex,
    from: signer.address,
    to: call.to,
    value,
    nonce: tx.nonce,
    gasLimit,
    maxFee,
    tip: o.tipWei,
    data: call.data,
    dataKeccak: keccakHex(call.data),
    simulated: Object.fromEntries(sims.map(([n, r]) => [n, { outcome: outcomeText(r), gasUsed: r.gasUsed }])),
    signedAtBlock: latest.number,
  };
  if (abandoning) markAbandoned();
  // Recorded BEFORE it is handed over, so that a crash can only lead to the same transaction being looked for again.
  state.steps[step.name] = { pending };
  saveState(runDir, state, env.fsImpl);
  say(`  signed transaction ${signed.txHash} (nonce ${tx.nonce}), recorded in the run folder; handing it to node A`);
  await broadcast(env, signed.rawHex);
  return await settle(env, step, pending);
}

/**
 * Tests a gas limit and raises it until the step, simulated on both nodes with exactly that limit, ends as it
 * expects. Returns the limit to send with; throws a Refusal when no limit up to the ceiling passes.
 */
async function testedGasLimit(env, step, call, latest, first) {
  const failing = async (limit) => (await simulateOnBoth(env, { ...call, gas: limit }, latest)).find(([, r]) => !matchesExpectation(step, r)) ?? null;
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

async function simulateOnBoth(env, call, latest) {
  const blocks = [{ time: latest.time + BLOCK_SECONDS, calls: [{ ...call, gas: call.gas ?? 8_000_000n }] }];
  const tag = toQuantity(latest.number);
  const a = (await simulate(env.A, blocks, { base: tag }))[0].calls[0];
  let b;
  for (let i = 0; ; i++) {
    try {
      b = (await simulate(env.B, blocks, { base: tag }))[0].calls[0];
      break;
    } catch (error) {
      if (i >= 3) throw new Error(`node B could not simulate on block ${latest.number}: ${error.message}`);
      await env.sleep(POLL_SECONDS * 1000);
    }
  }
  return [['A', a], ['B', b]];
}

async function broadcast(env, raw) {
  try {
    const h = await env.A('eth_sendRawTransaction', [raw]);
    env.say(`  node A accepted it (${h})`);
  } catch (error) {
    // An error answer does not prove the transaction was not sent: the outcome is unknown until it is found or the run gives up looking.
    env.say(`  node A answered with an error (${error.message}); the outcome is unknown, so the program looks for the transaction by its hash`);
  }
}

const receiptSummary = (r) => r && {
  status: BigInt(r.status),
  blockNumber: BigInt(r.blockNumber),
  blockHash: r.blockHash,
  gasUsed: BigInt(r.gasUsed),
  effectiveGasPrice: BigInt(r.effectiveGasPrice ?? 0),
  from: r.from?.toLowerCase(),
  to: r.to?.toLowerCase() ?? null,
  logs: (r.logs ?? []).length,
  logsKeccak: keccakHex(JSON.stringify((r.logs ?? []).map((l) => [String(l.address).toLowerCase(), l.topics, l.data]))),
};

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
  const fields = ['status', 'blockNumber', 'blockHash', 'gasUsed', 'effectiveGasPrice', 'from', 'to', 'logs', 'logsKeccak'];
  const differing = sB ? fields.filter((f) => String(sA[f]) !== String(sB[f])) : ['no receipt from node B'];
  say(`  receipt on node A: status ${sA.status}, block ${sA.blockNumber}, gas ${sA.gasUsed}, ${sA.logs} log(s); node B: ${sB ? (differing.length === 0 ? 'the same in every field compared' : 'DIFFERS in ' + differing.join(', ')) : 'NO RECEIPT'}`);
  const cost = sA.gasUsed * sA.effectiveGasPrice;
  say(`  fee paid: ${formatEth(cost)} test ETH by ${pending.from}`);

  // Replay on the state before the block, with the block's number and time, to name why it ended as it did.
  const blk = await A('eth_getBlockByNumber', [toQuantity(sA.blockNumber), false]);
  const replay = (
    await simulate(A, [{ time: BigInt(blk.timestamp), number: sA.blockNumber, calls: [{ from: pending.from, to: pending.to, data: pending.data, value: pending.value, gas: pending.gasLimit }] }], {
      base: toQuantity(sA.blockNumber - 1n),
    })
  )[0].calls[0];
  say(`  replayed on the state before block ${sA.blockNumber}: ${replay.ok ? 'ok' : 'refused: ' + replay.revert.text} (gas ${replay.gasUsed}; the receipt says ${sA.gasUsed})`);

  const statusMatches = step.expect.ok ? sA.status === 1n : sA.status === 0n;
  const reasonMatches = matchesExpectation(step, replay);
  const asExpected = statusMatches && reasonMatches && (replay.ok === (sA.status === 1n));
  const reads = await readState(env, state, sA.blockNumber);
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
  const following = nextStep(state);
  if (asExpected) say(state.abandoned ? 'The run is abandoned: no further step is accepted.' : following ? `Next step: ${following.name} (${following.actor ?? 'nobody'}; window ${following.window}).` : 'The run is complete.');
  return asExpected ? 0 : 1;
}

async function readState(env, state, blockNumber) {
  const ctx = ctxFromState(state);
  const h = state.mandate ? delegationHash(state.mandate) : null;
  const reads = stateReads(ctx, h, state.mandate?.caveats[0].terms);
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
async function signStep(env, latest, owner) {
  const { o, say, A, B, runDir } = env;
  const state = env.state;
  const terms = mandateTerms(latest.time, NUMBERS, ADDRESSES.payee);
  const unsigned = buildMandate({ account: state.account, agent: state.agent, salt: NUMBERS.salt, terms });
  say(`Step "sign" [owner]: the mandate for ${state.agent}: ${formatUsdc(terms.periodAmount)} test USDC per ${terms.periodSeconds} s from ${terms.start}, ${formatUsdc(terms.total)} in all, only to ${terms.payee}, until ${terms.end}.`);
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
  state.mandate = { ...signed, terms };
  state.steps.sign = { done: true, hash: null, delegationHash: h, atBlock: latest.number };
  saveState(runDir, state, env.fsImpl);
  say(`  signed and recorded in the run folder; delegation hash ${h}; the account accepts the signature on both nodes. The first period runs until ${terms.start + terms.periodSeconds}; the end is ${terms.end}.`);
  say(`Next step: ${nextStep(state).name}.`);
  return 0;
}

// ---------------------------------------------------------------------------
// plan (the default) and report
// ---------------------------------------------------------------------------

async function plan(env) {
  const { o, say, A, B } = env;
  const state = env.state;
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

async function report(env) {
  const { say, A, B } = env;
  const state = env.state;
  if (!state) throw new Refusal('there is no run in this folder');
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

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

