/**
 * The second story of the agent-mandate prototype (phase 34, item 7, slice
 * p34-7a), in the form of story.mjs: the steps, who acts in each, what the
 * chain must answer, and when each may run. Shared by the keyless dry run
 * (dry-run-restore.mjs) and the live program (live-run.mjs, which runs it with
 * `--story restore`).
 *
 * It tries the two things the first story left untried (docs/phases/phase-34.md,
 * entry p34-16b, "Item 7's list"):
 *
 *  1. AN ENDING AND A PAYMENT SENT TO RACE EACH OTHER (race-1, race-2). The
 *     owner's disableDelegation and the agent's payment of 0.05 are both signed
 *     first and handed to the node together. Each run shows one order and what
 *     the chain did with it; the claim tested is only that the outcome always
 *     matches the order: a payment before the ending is paid, a payment after
 *     it is refused with CannotUseADisabledDelegation(). After each race the
 *     owner enables the delegation again, so that the race can be run twice,
 *     with the priority fees the other way round.
 *
 *  2. ENDING A MANDATE FROM A WALLET THAT NO LONGER HOLDS IT. After one
 *     payment and the two races, the run folder is set aside (set-aside), and
 *     the owner continues from a FRESH folder that holds only what a wallet
 *     restored from its recovery phrase would have: the owner's key and the
 *     account index. From there the owner recovers the mandate from the
 *     chain's logs (recover-1, keyless), disables the recovered delegation
 *     (end-disable), and the agent's next payment is refused
 *     (refuse-disabled). Then the never-redeemed case: the owner signs a
 *     SECOND mandate in the first folder, which is never redeemed
 *     (sign-second); recovery from the fresh folder must not find it
 *     (recover-2); the owner uninstalls the executor from the fresh folder
 *     (end-uninstall); the agent's redemption of the second mandate is refused
 *     with InvalidExecutor() (refuse-second); the owner takes back what is left
 *     from the fresh folder (withdraw).
 *
 * The two folders. The first ("main") folder stands for two things at once in
 * this prototype: the owner's records of the run until it is set aside, and
 * the agent's own copy of its mandates, which the agent keeps throughout (an
 * agent's copy is not the owner's to lose). After set-aside, only the agent's
 * steps and the signing of the second mandate run from it. The fresh folder
 * never reads the first: every step of it is one of the owner's, or keyless.
 * Each folder keeps its own order. Where a step of one folder must wait for a
 * step of the other, the chain itself holds the order: each such step is
 * simulated on both nodes first and is not sent when the chain does not yet
 * answer what it expects (for example refuse-disabled simulates as a payment
 * until end-disable has been included); its `waitsFor` names the step.
 *
 * The numbers (chosen for this slice; the brief's were 0.20 per 15 minutes and
 * 0.30 in all, which the two races do not fit): 0.30 test USDC per 15 minutes,
 * 0.40 in all, the mock company as the only payee, an end 45 minutes after
 * each signing. The payments: 0.10 (pay-1), then 0.05 in each race in which
 * the payment comes first. At most 0.20 is paid, which stays within one
 * period's 0.30, so the refused payment of 0.10 after the ending (0.30 at
 * most) still fits every limit the mandate names: it is refused for the
 * ending alone. The owner funds 0.40 and takes back 0.20 to 0.30.
 */
import { ADDRESSES, sameAddress, lower, usdc } from './mandate-lib.mjs';
import { BLOCK_SECONDS, earliestTime, mandateTerms as baseMandateTerms, stepCall as baseStepCall } from './story.mjs';

export const STORY_ID = 'restore';

export const NUMBERS = Object.freeze({
  /** Length of one period, in seconds. */
  periodSeconds: 900n,
  /** At most this much per period: 0.30 test USDC. */
  periodAmount: usdc('0.30'),
  /** At most this much for each mandate's life, and what the owner moves to the account: 0.40. */
  total: usdc('0.40'),
  /** The end time is the signing plus this many seconds (45 minutes). */
  endAfterStart: 2700n,
  /** No test ETH is placed in the mandate account in this story. */
  mandateEth: 0n,
  /** The first mandate's salt; the second mandate's is secondSalt. */
  salt: 1n,
  secondSalt: 2n,
  /** Not used in this story (story.mjs's refuse-eth). */
  ethProbe: 0n,
});

const P = (amount) => usdc(amount);

/** What the payment of a race is refused with when the ending stands before it ([MM] src/interfaces/IDelegationManager.sol line 34). */
export const RACE_REFUSAL = 'CannotUseADisabledDelegation()';
/** The two orders a race may end in, and the only two acceptable outcomes. */
export const RACE_ORDERS = Object.freeze(['payment-first', 'ending-first']);

/**
 * The steps, in the only order they may run. Fields as in story.mjs, and:
 *  folder    'main' (the first folder) or 'fresh' (the restored wallet's folder)
 *  call      the name of the call in story.mjs's stepCall that this step makes
 *  mandate   1 or 2 (which signed mandate the step uses), 'recovered' (the
 *            delegation recovered from the chain, named by --delegation-hash),
 *            or null
 *  kind      also 'race' (two transactions, owner and agent), 'mark' (nothing
 *            is sent; the folder records it), 'recover' (keyless; reads the logs)
 *  waitsFor  the step of the other folder that must have been included first
 */
export const STEPS = Object.freeze([
  { name: 'deploy', folder: 'main', actor: 'owner', kind: 'tx', call: 'deploy', mandate: null, window: 'any', expect: { ok: true }, why: 'The owner deploys a new mandate account through the Kernel v3.3 factory.' },
  { name: 'fund-usdc', folder: 'main', actor: 'owner', kind: 'tx', call: 'fund-usdc', mandate: null, window: 'any', expect: { ok: true }, why: 'The owner moves 0.40 test USDC, the mandate\'s total, to the mandate account.' },
  { name: 'sign', folder: 'main', actor: 'owner', kind: 'sign', mandate: 1, window: 'any', expect: { ok: true }, why: 'The owner signs the first mandate for the agent: 0.30 per 15 minutes, 0.40 in all, only to the mock company, ending 45 minutes from now. Nothing is sent.' },
  { name: 'install', folder: 'main', actor: 'owner', kind: 'tx', call: 'install', mandate: 1, window: 'before-end', expect: { ok: true }, why: 'The owner installs the DelegationManager on the mandate account as an executor.' },
  { name: 'pay-1', folder: 'main', actor: 'agent', kind: 'tx', call: 'pay-1', mandate: 1, window: 'before-end', amount: P('0.10'), expect: { ok: true }, why: 'The agent pays 0.10 to the mock company: the mandate is now in the chain\'s logs.' },
  { name: 'race-1', folder: 'main', actor: 'both', kind: 'race', mandate: 1, window: 'before-end', amount: P('0.05'), expect: { race: true }, why: 'The owner\'s disable and the agent\'s payment of 0.05, both signed first and handed to node A together, each with the priority fee the command names.' },
  { name: 'enable-1', folder: 'main', actor: 'owner', kind: 'tx', call: 'enable', mandate: 1, window: 'before-end', expect: { ok: true }, why: 'The owner enables the mandate again (a call from the account undoes a disable), so that the race can be run a second time.' },
  { name: 'race-2', folder: 'main', actor: 'both', kind: 'race', mandate: 1, window: 'before-end', amount: P('0.05'), expect: { race: true }, why: 'The race again, with the priority fees the other way round.' },
  { name: 'enable-2', folder: 'main', actor: 'owner', kind: 'tx', call: 'enable', mandate: 1, window: 'before-end', expect: { ok: true }, why: 'The owner enables the mandate again: it is live when the run folder is set aside.' },
  { name: 'set-aside', folder: 'main', actor: null, kind: 'mark', mandate: null, window: 'any', expect: { ok: true }, why: 'THE RUN FOLDER IS SET ASIDE: from here the owner works only from a fresh folder that holds the key file and the account index. This folder keeps serving as the agent\'s copy of its mandates.' },
  { name: 'recover-1', folder: 'fresh', actor: null, kind: 'recover', mandate: null, window: 'any', expect: { recovered: 'one-live' }, why: 'Keyless: the fresh folder recovers the mandate from the DelegationManager\'s logs on both nodes. It must find exactly one delegation, live, with nothing unrecognised.' },
  { name: 'end-disable', folder: 'fresh', actor: 'owner', kind: 'tx', call: 'disable', mandate: 'recovered', needsHash: true, window: 'any', expect: { ok: true }, why: 'The owner disables the recovered delegation, named by --delegation-hash, through the account\'s execute: a plain transaction, with no copy of the signed mandate kept anywhere.' },
  { name: 'refuse-disabled', folder: 'main', actor: 'agent', kind: 'tx', call: 'refuse-disabled', mandate: 1, window: 'before-end', amount: P('0.10'), waitsFor: 'end-disable', expect: { revert: RACE_REFUSAL }, why: 'The agent\'s next payment of 0.10, which fits every limit the mandate names, is refused: the restored wallet\'s ending holds.' },
  { name: 'sign-second', folder: 'main', actor: 'owner', kind: 'sign', mandate: 2, window: 'any', expect: { ok: true }, why: 'The owner signs a SECOND mandate (salt 2, the same terms) for the agent, which is never redeemed. Nothing is sent.' },
  { name: 'recover-2', folder: 'fresh', actor: null, kind: 'recover', mandate: null, window: 'any', waitsFor: 'sign-second', expect: { recovered: 'one-ended' }, why: 'Keyless: recovery from the fresh folder finds only the delegation it ended. The second mandate, signed and never redeemed, left no trace on the chain.' },
  { name: 'end-uninstall', folder: 'fresh', actor: 'owner', kind: 'tx', call: 'uninstall', mandate: null, window: 'any', expect: { ok: true }, why: 'The owner uninstalls the executor from the fresh folder: the only ending that covers a mandate the chain does not show.' },
  { name: 'refuse-second', folder: 'main', actor: 'agent', kind: 'tx', call: 'refuse-uninstalled', mandate: 2, window: 'before-end', amount: P('0.10'), waitsFor: 'end-uninstall', expect: { revert: 'InvalidExecutor()' }, why: 'The agent presents the second mandate, which fits every limit and was never disabled: refused, because the executor is gone.' },
  { name: 'withdraw', folder: 'fresh', actor: 'owner', kind: 'tx', call: 'withdraw', mandate: null, window: 'any', expect: { ok: true }, why: 'The owner takes back what is left (0.20 to 0.30 test USDC, by the races\' outcomes) from the fresh folder.' },
]);

export const STEP_NAMES = STEPS.map((s) => s.name);
export const stepByName = (name) => STEPS.find((s) => s.name === name);
export const stepsOf = (folder) => STEPS.filter((s) => s.folder === folder);

/** A mandate's terms for a signing time (story.mjs's function with this story's numbers). */
export const mandateTerms = (start) => baseMandateTerms(start, NUMBERS, ADDRESSES.payee);

/** The salt of mandate 1 or 2. */
export const saltOf = (n) => (n === 2 ? NUMBERS.secondSalt : NUMBERS.salt);

/** The mandate a step uses, from a context that holds mandate1, mandate2 and recovered. */
export function mandateOf(step, ctx) {
  if (step.mandate === 1) return ctx.mandate1 ?? null;
  if (step.mandate === 2) return ctx.mandate2 ?? null;
  if (step.mandate === 'recovered') return ctx.recovered ?? null;
  return null;
}

/** The call a transaction step makes: story.mjs's stepCall under the step's `call` name, with this story's numbers and the step's mandate. */
export function stepCall(step, ctx) {
  if (!step.call) throw new Error(`step ${step.name} sends no single transaction`);
  return baseStepCall({ ...step, name: step.call }, { ...ctx, numbers: NUMBERS, mandate: mandateOf(step, ctx) });
}

/**
 * The race's two parts as steps of their own (for the simulations and the gas
 * limits): the ending (the owner's disable, which must succeed in either order)
 * and the payment (the agent's 0.05, which succeeds alone and is refused after
 * the ending).
 */
export function raceParts(step) {
  return {
    ending: { name: `${step.name} (ending)`, actor: 'owner', kind: 'tx', call: 'disable', mandate: step.mandate, expect: { ok: true }, why: 'The owner\'s disable of the race.' },
    payment: { name: `${step.name} (payment)`, actor: 'agent', kind: 'tx', call: 'pay-1', mandate: step.mandate, amount: step.amount, expect: { ok: true }, why: 'The agent\'s payment of the race.' },
    refusedPayment: { name: `${step.name} (payment after the ending)`, actor: 'agent', kind: 'tx', call: 'pay-1', mandate: step.mandate, amount: step.amount, expect: { revert: RACE_REFUSAL }, why: 'The agent\'s payment of the race, standing after the ending.' },
  };
}

/** The race's two calls. */
export function raceCalls(step, ctx) {
  const p = raceParts(step);
  return { ending: stepCall(p.ending, ctx), payment: stepCall(p.payment, ctx) };
}

/**
 * Which of the two transactions of a race stands first in chain order, from
 * their receipts: an earlier block, or the same block and a lower transaction
 * index. Returns 'payment-first' or 'ending-first'; throws when the two are the
 * same position (which no chain can produce).
 */
export function raceOrder(ending, payment) {
  const eb = BigInt(ending.blockNumber);
  const pb = BigInt(payment.blockNumber);
  if (eb === pb && BigInt(ending.transactionIndex) === BigInt(payment.transactionIndex)) throw new Error('the two transactions of the race claim the same position in the chain');
  return pb < eb || (pb === eb && BigInt(payment.transactionIndex) < BigInt(ending.transactionIndex)) ? 'payment-first' : 'ending-first';
}

/**
 * The race's verdict from what the chain did: `order` from raceOrder; for each
 * transaction its receipt status, the outcome of its replay on the state
 * before it, and for the payment whether its receipt holds the transfer of the
 * race's amount from the account to the payee; for the ending whether its
 * receipt holds the DisabledDelegation event of the mandate. Returns
 * { outcome: 'payment-first' | 'ending-first' | null, problems }: null with
 * the problems named for anything else, which halts the run.
 */
export function raceVerdict({ order, ending, payment }) {
  const problems = [];
  if (ending.status !== 1n) problems.push(`the ending's receipt says status ${ending.status}: the owner's disable did not happen`);
  else if (ending.replay !== 'ok') problems.push(`the ending's replay says "${ending.replay}"`);
  if (!ending.disabledLog) problems.push('the ending\'s receipt holds no DisabledDelegation event for the mandate');
  if (order === 'payment-first') {
    if (payment.status !== 1n) problems.push(`the payment stands before the ending but its receipt says status ${payment.status}`);
    if (payment.replay !== 'ok') problems.push(`the payment stands before the ending but its replay says "${payment.replay}"`);
    if (!payment.transferLog) problems.push('the payment stands before the ending but its receipt holds no transfer of the amount to the payee');
  } else if (order === 'ending-first') {
    if (payment.status === 1n) problems.push('A PAYMENT SUCCEEDED AFTER THE ENDING IN CHAIN ORDER. This would be a real finding: the ending did not hold.');
    if (payment.replay !== RACE_REFUSAL) problems.push(`the payment stands after the ending and its replay says "${payment.replay}", not ${RACE_REFUSAL}`);
    if (payment.transferLog) problems.push('the payment stands after the ending and its receipt holds a transfer to the payee');
  } else {
    problems.push(`the order of the race is not known (${order})`);
  }
  return { outcome: problems.length === 0 ? order : null, problems };
}

/**
 * Whether a recovery is what a recover step expects. `s` is a summary:
 * { account, complete, agree, delegations: [{ hash, delegator, flags, disabled,
 * counts: { redeemed, disabled, enabled } }], executorInstalled }. `endedHash`
 * is the hash the fresh folder's end-disable ended (for recover-2).
 */
export function recoveryExpectation(step, s, { endedHash = null } = {}) {
  const problems = [];
  if (!s.agree) problems.push('the two nodes do not agree on the logs, hashes or reads');
  if (!s.complete) problems.push('the scan is not complete');
  if (s.delegations.length !== 1) problems.push(`${s.delegations.length} delegations were found, not exactly one`);
  const d = s.delegations[0];
  if (d) {
    if (!sameAddress(d.delegator, s.account)) problems.push('the delegation found is not the account\'s own');
    if (d.flags.length > 0) problems.push(`the delegation found holds what is not recognised: ${d.flags.join('; ')}`);
    if (d.counts.redeemed < 1) problems.push('the delegation found was never redeemed');
    if (step.expect.recovered === 'one-live') {
      if (d.disabled !== false) problems.push('the delegation found is disabled, where it should be live');
      if (d.counts.disabled !== d.counts.enabled) problems.push(`the delegation found was disabled ${d.counts.disabled} times and enabled ${d.counts.enabled} times, where every disable should have been undone`);
      if (s.executorInstalled !== true) problems.push('the executor is not installed');
    } else if (step.expect.recovered === 'one-ended') {
      if (d.disabled !== true) problems.push('the delegation found is not disabled');
      if (d.counts.disabled !== d.counts.enabled + 1) problems.push(`the delegation found was disabled ${d.counts.disabled} times and enabled ${d.counts.enabled} times, where the last event should be a disable`);
      if (!endedHash) problems.push('the fresh folder records no delegation ended by end-disable');
      else if (lower(d.hash) !== lower(endedHash)) problems.push(`the delegation found (${d.hash}) is not the one end-disable ended (${endedHash})`);
    } else {
      problems.push(`unknown expectation ${step.expect.recovered}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/** The test USDC the story leaves in the account: the total less pay-1 and each race whose payment comes first. */
export function expectedRemainder(raceOrders) {
  const paid = stepByName('pay-1').amount + STEPS.filter((s) => s.kind === 'race' && raceOrders[s.name] === 'payment-first').reduce((n, s) => n + s.amount, 0n);
  return NUMBERS.total - paid;
}

/** The two ways the dry run and the plan place the races: each race in each order, once. */
export const RACE_VARIANTS = Object.freeze([
  Object.freeze({ 'race-1': 'payment-first', 'race-2': 'ending-first' }),
  Object.freeze({ 'race-1': 'ending-first', 'race-2': 'payment-first' }),
]);

/**
 * Places the steps into simulated blocks, for the dry run and the plan. Every
 * transaction step gets a block of its own; a race puts its two transactions
 * into one block in the order `raceOrders` names. `signAt(n, time)` returns
 * mandate n signed at `time`; `readsAfter(step, ctx)` adds read calls at the
 * end of the step's block (for a recover step, the block of the step before
 * it). Returns { blocks, entries, mandates } or { missed: step }. Each entry:
 * { step, blockIndex, callIndex, call } with, for a race, the part's step
 * (raceParts) and { race, role }; a step without a call has callIndex null.
 * end-disable uses ctx.recovered when the caller sets it, else mandate 1 (the
 * dry run then checks that the recovered delegation is that mandate, byte for
 * byte).
 */
export function placeRestore(steps, { ctx, now, signAt, raceOrders, reader, firstBlockOverrides, readsAfter = () => [] }) {
  let cur = BigInt(now) + BLOCK_SECONDS;
  const blocks = [{ time: cur, overrides: firstBlockOverrides, calls: [] }];
  const entries = [];
  const terms = {};
  const blockFor = (t) => {
    const last = blocks[blocks.length - 1];
    if (last.calls.length === 0 && last.time >= t) return blocks.length - 1;
    const time = t > last.time + BLOCK_SECONDS ? t : last.time + BLOCK_SECONDS;
    blocks.push({ time, calls: [] });
    cur = time;
    return blocks.length - 1;
  };
  const addReads = (step, bi) => {
    for (const r of readsAfter(step, ctx)) blocks[bi].calls.push({ from: reader, to: r.to, data: r.data, label: `read: ${r.label}`, read: r });
  };
  for (const step of steps) {
    const m = typeof step.mandate === 'number' ? terms[step.mandate] : terms[1];
    const t = earliestTime(step, cur, { start: m?.start ?? null, end: m?.end ?? null, periodSeconds: NUMBERS.periodSeconds });
    if (t === null) return { missed: step, at: cur };
    if (step.kind === 'sign') {
      if (t > cur) cur = t;
      const signed = signAt(step.mandate, cur);
      ctx[`mandate${step.mandate}`] = signed;
      terms[step.mandate] = { start: cur, end: cur + NUMBERS.endAfterStart };
      entries.push({ step, blockIndex: blocks.length - 1, callIndex: null });
      continue;
    }
    if (step.kind === 'mark' || step.kind === 'recover') {
      const bi = blocks.length - 1;
      entries.push({ step, blockIndex: bi, callIndex: null, recover: step.kind === 'recover' });
      addReads(step, bi);
      continue;
    }
    const bi = blockFor(t);
    const block = blocks[bi];
    if (step.kind === 'race') {
      const order = raceOrders?.[step.name];
      if (!RACE_ORDERS.includes(order)) throw new Error(`no order given for ${step.name}`);
      const parts = raceParts(step);
      const calls = raceCalls(step, ctx);
      const sequence = order === 'payment-first'
        ? [['payment', parts.payment, calls.payment], ['ending', parts.ending, calls.ending]]
        : [['ending', parts.ending, calls.ending], ['payment', parts.refusedPayment, calls.payment]];
      for (const [role, part, call] of sequence) {
        block.calls.push({ ...call, label: part.name });
        entries.push({ step: part, blockIndex: bi, callIndex: block.calls.length - 1, call, race: step.name, role, order });
      }
      addReads(step, bi);
      continue;
    }
    const useCtx = step.mandate === 'recovered' && !ctx.recovered ? { ...ctx, recovered: ctx.mandate1 } : ctx;
    const call = stepCall(step, useCtx);
    if (call === null) {
      entries.push({ step, blockIndex: bi, callIndex: null, nothingToDo: true });
      continue;
    }
    block.calls.push({ ...call, label: step.name });
    entries.push({ step, blockIndex: bi, callIndex: block.calls.length - 1, call });
    addReads(step, bi);
  }
  return { blocks, entries, mandates: terms };
}
