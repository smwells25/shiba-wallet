/**
 * The story of one mandate, step by step, shared by the keyless dry run
 * (dry-run.mjs, everything simulated) and the live program (live-run.mjs, the
 * same steps sent one at a time). Each step names who acts, what it calls,
 * what the chain is expected to answer, and when it may run.
 *
 * The numbers are the design's example of docs/AGENT_MANDATE.md, section 3
 * (5 USDC a day, 8 in all, one shop, three days), scaled down so that a whole
 * live run needs 0.80 test USDC and can be watched in one sitting: 0.50 test
 * USDC per period of 15 minutes, 0.80 in all, the mock company as the only
 * payee, and an end 45 minutes after the start. The order of the payments and
 * refusals follows section 3: 0.20 and 0.20 paid, a third 0.20 refused in the
 * same period, 0.10 paid (0.50 that period); in the next period 0.20 paid and
 * 0.20 more refused because the total of 0.80 would be passed.
 */
import {
  ADDRESSES,
  MODE_BATCH,
  approveCalldata,
  availableAmountCalldata,
  balanceOfCalldata,
  batchExecution,
  createAccountCalldata,
  disableThroughAccount,
  ZERO_SIGNATURE,
  disabledCalldata,
  ecdsaOwnerCalldata,
  inflateMandate,
  labelSigner,
  signMandate,
  withSignature,
  enableThroughAccount,
  installExecutorCalldata,
  isExecutorInstalledCalldata,
  ownerExecuteCalldata,
  periodicAllowanceCalldata,
  redeemOne,
  singleExecution,
  spentCalldata,
  transferCalldata,
  uninstallExecutorCalldata,
  usdc,
} from './mandate-lib.mjs';

export const NUMBERS = Object.freeze({
  /** Length of one period, in seconds (the period enforcer's periodDuration). */
  periodSeconds: 900n,
  /** At most this much per period (base units of the 6-decimal test USDC): 0.50. */
  periodAmount: usdc('0.50'),
  /** At most this much for the mandate's life: 0.80. */
  total: usdc('0.80'),
  /** The end time is the start plus this many seconds (45 minutes). */
  endAfterStart: 2700n,
  /** Test ETH the owner places in the mandate account, only so that the two ETH refusals show the account's ETH out of the agent's reach: 0.0001. */
  mandateEth: 100_000_000_000_000n,
  /** The delegation's salt; one mandate per run. */
  salt: 1n,
  /** The test ETH sent in the plain ETH payment the chain must refuse: 0.000001. */
  ethProbe: 1_000_000_000_000n,
});

const P = (amount) => usdc(amount);

/** The key that signs the forged mandate of "refuse-sig-other-signer": made from a public label, it holds nothing and is not the owner's. */
export const FORGER_LABEL = 'p34-16a: a key that is not the owner';
/** The factor by which "refuse-sig-other-terms" raises the period amount and the total. */
export const INFLATE_FACTOR = 10n;

/**
 * The steps, in the only order they may run. Fields:
 *  name     the step's name on the command line (--step NAME)
 *  actor    'owner' | 'agent' | null (null: nothing is sent)
 *  kind     'tx' (a transaction) | 'sign' (the owner signs the mandate; nothing is sent)
 *  window   when it may run: 'any', 'period-1' (the first period, with time
 *           left), 'period-2+' (the second period or later, before the end),
 *           'before-end', 'after-end'
 *  expect   { ok: true } or { revert: text } with the decoded revert text
 *  why      one sentence for the transcript
 *  spentAfter  for a redemption: the total the ERC20TransferAmountEnforcer holds afterwards
 */
export const STEPS = Object.freeze([
  { name: 'deploy', actor: 'owner', kind: 'tx', window: 'any', expect: { ok: true }, why: 'The owner deploys the mandate account through the Kernel v3.3 factory.' },
  { name: 'fund-usdc', actor: 'owner', kind: 'tx', window: 'any', expect: { ok: true }, why: 'The owner moves the mandate total, and no more, to the mandate account.' },
  { name: 'fund-eth', actor: 'owner', kind: 'tx', window: 'any', expect: { ok: true }, why: 'The owner places 0.0001 test ETH in the mandate account, only so that the ETH refusals below mean something.' },
  { name: 'sign', actor: 'owner', kind: 'sign', window: 'any', expect: { ok: true }, why: 'The owner signs the mandate for the agent: the account\'s ERC-1271 signature. Nothing is sent; the period starts now.' },
  { name: 'refuse-not-installed', actor: 'agent', kind: 'tx', window: 'period-1', amount: P('0.20'), expect: { revert: 'InvalidExecutor()' }, why: 'Before the executor is installed, the signed mandate moves nothing.' },
  { name: 'install', actor: 'owner', kind: 'tx', window: 'period-1', expect: { ok: true }, why: 'The owner installs the DelegationManager on the mandate account as an executor (module type 2), by a plain transaction.' },
  { name: 'pay-1', actor: 'agent', kind: 'tx', window: 'period-1', amount: P('0.20'), expect: { ok: true }, spentAfter: P('0.20'), why: 'The agent pays 0.20 to the mock company by its own transaction, without any prompt.' },
  { name: 'pay-2', actor: 'agent', kind: 'tx', window: 'period-1', amount: P('0.20'), expect: { ok: true }, spentAfter: P('0.40'), why: 'The agent pays 0.20 more (0.40 this period).' },
  { name: 'refuse-period', actor: 'agent', kind: 'tx', window: 'period-1', amount: P('0.20'), expect: { revert: 'ERC20PeriodTransferEnforcer:transfer-amount-exceeded' }, why: 'A third 0.20 in the same period would make 0.60, more than 0.50 a period.' },
  { name: 'pay-3', actor: 'agent', kind: 'tx', window: 'period-1', amount: P('0.10'), expect: { ok: true }, spentAfter: P('0.50'), why: 'The agent pays 0.10 (exactly 0.50 this period).' },
  { name: 'pay-4', actor: 'agent', kind: 'tx', window: 'period-2+', amount: P('0.20'), expect: { ok: true }, spentAfter: P('0.70'), why: 'In the next period the agent pays 0.20 (0.70 in all): the period rolled over.' },
  { name: 'refuse-total', actor: 'agent', kind: 'tx', window: 'period-2+', amount: P('0.20'), expect: { revert: 'ERC20TransferAmountEnforcer:allowance-exceeded' }, why: 'One more purchase than the total holds: 0.20 more would make 0.90, more than 0.80 in all.' },
  { name: 'refuse-payee', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'AllowedCalldataEnforcer:invalid-calldata' }, why: 'A payee the mandate does not name (here the agent\'s own address).' },
  { name: 'refuse-approve', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'ERC20PeriodTransferEnforcer:invalid-method' }, why: 'An approve in place of a transfer.' },
  { name: 'refuse-batch', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.01'), expect: { revert: 'CaveatEnforcer:invalid-call-type' }, why: 'A batch of two transfers to the mock company (the enforcers accept single calls only).' },
  { name: 'refuse-value', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.01'), expect: { revert: 'reverted without data' }, why: 'A transfer to the mock company carrying 1 wei of the account\'s ETH (the token\'s transfer is not payable).' },
  { name: 'refuse-eth', actor: 'agent', kind: 'tx', window: 'before-end', expect: { revert: 'ERC20PeriodTransferEnforcer:invalid-execution-length' }, why: 'A plain payment of 0.000001 of the account\'s ETH to the mock company.' },
  { name: 'refuse-other-redeemer', actor: 'owner', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'InvalidDelegate()' }, why: 'Another address (here the owner\'s own, which holds test ETH) presents the agent\'s mandate.' },
  { name: 'refuse-sig-zeros', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'InvalidSignature()' }, why: 'The mandate presented with a signature of the right length (86 bytes) whose every byte is zero.' },
  { name: 'refuse-sig-other-signer', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'InvalidERC1271Signature()' }, why: 'The mandate signed, in the account\'s own form, by a key that is not the owner\'s.' },
  { name: 'refuse-sig-other-terms', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'InvalidERC1271Signature()' }, why: 'The owner\'s real signature on a mandate whose period amount and total were raised tenfold.' },
  { name: 'disable', actor: 'owner', kind: 'tx', window: 'before-end', expect: { ok: true }, why: 'The owner ends the mandate: disableDelegation through the account\'s execute, a plain transaction.' },
  { name: 'refuse-disabled', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'CannotUseADisabledDelegation()' }, why: 'After the disable, a payment that fits every limit.' },
  { name: 'enable', actor: 'owner', kind: 'tx', window: 'before-end', expect: { ok: true }, why: 'The owner enables it again through the account (rule 6: a call from the account undoes a disable). Done here so that the next ending can be seen alone.' },
  { name: 'uninstall', actor: 'owner', kind: 'tx', window: 'before-end', expect: { ok: true }, why: 'The other ending: the owner uninstalls the executor, a plain transaction.' },
  { name: 'refuse-uninstalled', actor: 'agent', kind: 'tx', window: 'before-end', amount: P('0.05'), expect: { revert: 'InvalidExecutor()' }, why: 'After the uninstall, a payment that fits every limit and whose delegation is enabled.' },
  { name: 'reinstall', actor: 'owner', kind: 'tx', window: 'before-end', expect: { ok: true }, why: 'The owner installs the executor again (rule 1: the old signature is live again), so that the end time can be seen alone.' },
  { name: 'refuse-expired', actor: 'agent', kind: 'tx', window: 'after-end', amount: P('0.05'), expect: { revert: 'TimestampEnforcer:expired-delegation' }, why: 'After the end time, a payment that fits every other limit, with the executor installed and the delegation enabled.' },
  { name: 'final-uninstall', actor: 'owner', kind: 'tx', window: 'any', expect: { ok: true }, why: 'The owner uninstalls the executor for good.' },
  { name: 'withdraw', actor: 'owner', kind: 'tx', window: 'any', expect: { ok: true }, why: 'The owner takes what is left (0.10 test USDC and the test ETH) back from the mandate account through its execute.' },
]);

export const STEP_NAMES = STEPS.map((s) => s.name);
export const stepByName = (name) => STEPS.find((s) => s.name === name);

/** The mandate's terms for a start time. */
export function mandateTerms(start, numbers = NUMBERS, payee = ADDRESSES.payee) {
  return {
    periodAmount: numbers.periodAmount,
    periodSeconds: numbers.periodSeconds,
    start: BigInt(start),
    total: numbers.total,
    payee,
    end: BigInt(start) + numbers.endAfterStart,
  };
}

/**
 * The call a transaction step makes. ctx: { owner, agent, account, index,
 * mandate (signed; needed from refuse-not-installed on), withdraw: { usdc, eth }
 * (only for 'withdraw') }.
 */
export function stepCall(step, ctx) {
  const DM = ADDRESSES.delegationManager;
  // The numbers of the story the step belongs to: this story's by default; story-restore.mjs passes its own.
  const N = ctx.numbers ?? NUMBERS;
  const pay = (to, amount) => singleExecution(ADDRESSES.usdc, 0n, transferCalldata(to, amount));
  const redeem = (from, execution, mode) => ({ from, to: DM, data: redeemOne(ctx.mandate, execution, mode), value: 0n });
  // A forged mandate, presented by the agent, paying 0.05 to the mock company.
  const redeemWith = (forged) => ({ from: ctx.agent, to: DM, data: redeemOne(forged, pay(ADDRESSES.payee, step.amount)), value: 0n });
  switch (step.name) {
    case 'deploy':
      return { from: ctx.owner, to: ADDRESSES.kernelFactory, data: createAccountCalldata(ctx.owner, ctx.index ?? 0n), value: 0n };
    case 'fund-usdc':
      return { from: ctx.owner, to: ADDRESSES.usdc, data: transferCalldata(ctx.account, N.total), value: 0n };
    case 'fund-eth':
      return { from: ctx.owner, to: ctx.account, data: '0x', value: N.mandateEth };
    case 'install':
    case 'reinstall':
      return { from: ctx.owner, to: ctx.account, data: installExecutorCalldata(), value: 0n };
    case 'uninstall':
    case 'final-uninstall':
      return { from: ctx.owner, to: ctx.account, data: uninstallExecutorCalldata(), value: 0n };
    case 'disable':
      return { from: ctx.owner, to: ctx.account, data: disableThroughAccount(ctx.mandate), value: 0n };
    case 'enable':
      return { from: ctx.owner, to: ctx.account, data: enableThroughAccount(ctx.mandate), value: 0n };
    case 'refuse-not-installed':
    case 'pay-1':
    case 'pay-2':
    case 'refuse-period':
    case 'pay-3':
    case 'pay-4':
    case 'refuse-total':
    case 'refuse-disabled':
    case 'refuse-uninstalled':
    case 'refuse-expired':
      return redeem(ctx.agent, pay(ADDRESSES.payee, step.amount));
    case 'refuse-payee':
      return redeem(ctx.agent, pay(ctx.agent, step.amount));
    case 'refuse-approve':
      return redeem(ctx.agent, singleExecution(ADDRESSES.usdc, 0n, approveCalldata(ctx.agent, step.amount)));
    case 'refuse-batch':
      return redeem(
        ctx.agent,
        batchExecution([
          { to: ADDRESSES.usdc, value: 0n, data: transferCalldata(ADDRESSES.payee, step.amount) },
          { to: ADDRESSES.usdc, value: 0n, data: transferCalldata(ADDRESSES.payee, step.amount) },
        ]),
        MODE_BATCH,
      );
    case 'refuse-value':
      return redeem(ctx.agent, singleExecution(ADDRESSES.usdc, 1n, transferCalldata(ADDRESSES.payee, step.amount)));
    case 'refuse-eth':
      return redeem(ctx.agent, singleExecution(ADDRESSES.payee, N.ethProbe, '0x'));
    case 'refuse-other-redeemer':
      return redeem(ctx.owner, pay(ADDRESSES.payee, step.amount));
    case 'refuse-sig-zeros':
      return redeemWith(withSignature(ctx.mandate, ZERO_SIGNATURE));
    case 'refuse-sig-other-signer':
      return redeemWith(signMandate(withSignature(ctx.mandate, '0x'), labelSigner(FORGER_LABEL)));
    case 'refuse-sig-other-terms':
      return redeemWith(inflateMandate(ctx.mandate, INFLATE_FACTOR));
    case 'withdraw': {
      const calls = [];
      if (ctx.withdraw.usdc > 0n) calls.push({ to: ADDRESSES.usdc, value: 0n, data: transferCalldata(ctx.owner, ctx.withdraw.usdc) });
      if (ctx.withdraw.eth > 0n) calls.push({ to: ctx.owner, value: ctx.withdraw.eth, data: '0x' });
      if (calls.length === 0) return null;
      return { from: ctx.owner, to: ctx.account, data: ownerExecuteCalldata(calls), value: 0n };
    }
    default:
      throw new Error(`step ${step.name} sends no transaction`);
  }
}

/** What the outcome of a call was, as text comparable with step.expect. */
export function outcomeText(result) {
  return result.ok ? 'ok' : result.revert.text;
}
export function matchesExpectation(step, result) {
  if (step.expect.ok) return result.ok === true;
  return result.ok === false && result.revert.text === step.expect.revert;
}
export function expectationText(step) {
  return step.expect.ok ? 'ok' : `refused: ${step.expect.revert}`;
}

/** The read-only calls that show the state after a step (made inside a simulation or by eth_call). */
export function stateReads(ctx, hash, periodTermsHex) {
  const reads = [
    { label: 'mandate account test USDC', to: ADDRESSES.usdc, data: balanceOfCalldata(ctx.account), decode: 'uint' },
    { label: 'mock company test USDC', to: ADDRESSES.usdc, data: balanceOfCalldata(ADDRESSES.payee), decode: 'uint' },
    { label: 'executor installed', to: ctx.account, data: isExecutorInstalledCalldata(), decode: 'bool' },
    { label: 'account owner (ECDSA validator)', to: ADDRESSES.ecdsaValidator, data: ecdsaOwnerCalldata(ctx.account), decode: 'address' },
  ];
  if (hash) {
    reads.push(
      { label: 'spent in all (ERC20TransferAmountEnforcer.spentMap)', to: ADDRESSES.totalEnforcer, data: spentCalldata(hash), decode: 'uint' },
      { label: 'period state (ERC20PeriodTransferEnforcer.periodicAllowances)', to: ADDRESSES.periodEnforcer, data: periodicAllowanceCalldata(hash), decode: 'period' },
      { label: 'available this period (getAvailableAmount)', to: ADDRESSES.periodEnforcer, data: availableAmountCalldata(hash, periodTermsHex), decode: 'available' },
      { label: 'disabled (DelegationManager.disabledDelegations)', to: ADDRESSES.delegationManager, data: disabledCalldata(hash), decode: 'bool' },
    );
  }
  return reads;
}

/** Seconds kept free at the edges of a window, so that a transaction sent now is included inside it. */
export const WINDOW_MARGIN_SECONDS = 120n;
/** Seconds between two simulated blocks (Ethereum's slot time). */
export const BLOCK_SECONDS = 12n;

/**
 * The earliest time at or after `cur` at which `step` may run, or null when
 * its window has passed. `start` and `end` are the mandate's (null before it
 * is signed: every window then opens at the signing time, which is `cur`).
 */
export function earliestTime(step, cur, { start, end, periodSeconds = NUMBERS.periodSeconds, margin = WINDOW_MARGIN_SECONDS }) {
  const t = BigInt(cur);
  const s = start ?? t;
  const e = end ?? s + NUMBERS.endAfterStart;
  switch (step.window) {
    case 'any':
      return t;
    case 'period-1': {
      const at = t < s ? s : t;
      return at + margin <= s + periodSeconds ? at : null;
    }
    case 'period-2+': {
      const at = t < s + periodSeconds ? s + periodSeconds + BLOCK_SECONDS : t;
      return at + margin <= e ? at : null;
    }
    case 'before-end':
      return t + margin <= e ? t : null;
    case 'after-end':
      return t < e + BLOCK_SECONDS ? e + BLOCK_SECONDS : t;
    default:
      throw new Error(`unknown window ${step.window}`);
  }
}

/**
 * Places a run of steps into simulated blocks. `ctx` is the stepCall context;
 * `signAt(start)` returns the signed mandate for a start time (called when the
 * 'sign' step is reached); `readsAfter(step, ctx)` returns read calls to add
 * after a step. Returns { blocks, entries, start, end } or { missed: step }.
 * Each entry: { step, blockIndex, callIndex } for the step's own call, so
 * results can be matched back. `from` of every read is `reader`.
 */
export function placeSteps(steps, { ctx, now, start = null, end = null, signAt, readsAfter = () => [], reader, firstBlockOverrides }) {
  let cur = BigInt(now) + BLOCK_SECONDS;
  const blocks = [{ time: cur, overrides: firstBlockOverrides, calls: [] }];
  const entries = [];
  let s = start;
  let e = end;
  for (const step of steps) {
    const t = earliestTime(step, cur, { start: s, end: e });
    if (t === null) return { missed: step, at: cur, start: s, end: e };
    if (t > blocks[blocks.length - 1].time) blocks.push({ time: t, calls: [] });
    cur = t;
    const block = blocks[blocks.length - 1];
    if (step.kind === 'sign') {
      s = cur;
      e = cur + NUMBERS.endAfterStart;
      ctx.mandate = signAt(cur);
      entries.push({ step, blockIndex: blocks.length - 1, callIndex: null });
      continue;
    }
    const call = stepCall(step, ctx);
    if (call === null) {
      entries.push({ step, blockIndex: blocks.length - 1, callIndex: null, nothingToDo: true });
      continue;
    }
    block.calls.push({ ...call, label: step.name });
    entries.push({ step, blockIndex: blocks.length - 1, callIndex: block.calls.length - 1, call });
    for (const r of readsAfter(step, ctx)) block.calls.push({ from: reader, to: r.to, data: r.data, label: `read: ${r.label}`, read: r });
  }
  return { blocks, entries, start: s, end: e };
}

/** Decodes a read's return data by its kind. */
export function decodeRead(read, returnData) {
  const d = (returnData ?? '0x').slice(2);
  const w = (i) => BigInt('0x' + (d.slice(i * 64, i * 64 + 64) || '0'));
  switch (read.decode) {
    case 'uint':
      return w(0);
    case 'bool':
      return w(0) === 1n;
    case 'address':
      return '0x' + d.slice(24, 64);
    case 'period':
      return { periodAmount: w(0), periodDuration: w(1), startDate: w(2), lastTransferPeriod: w(3), transferredInCurrentPeriod: w(4) };
    case 'available':
      return { availableAmount: w(0), isNewPeriod: w(1) === 1n, currentPeriod: w(2) };
    default:
      return returnData;
  }
}

/** Is `step` a redemption by the agent (or by another address presenting the mandate)? */
export const isRedemption = (step) => step.kind === 'tx' && (step.name.startsWith('pay-') || step.name.startsWith('refuse-'));
