#!/usr/bin/env node
/**
 * The keyless dry run of the agent-mandate prototype's second story
 * (story-restore.mjs; phase 34, item 7, slice p34-7a).
 *
 * SENDS NOTHING. It holds no key with funds: the owner's and the agent's keys
 * are throwaway keys made in memory from fixed labels, and the test USDC the
 * owner would need is set by a state override inside the simulation. It makes
 * only reading calls (eth_chainId, eth_getBlockByNumber, eth_call,
 * eth_simulateV1) to two public Ethereum Sepolia nodes and refuses any other
 * chain.
 *
 *   node scripts/prototypes/agent-mandate/dry-run-restore.mjs [--node-a URL] [--node-b URL]
 *
 * What it shows, on top of the latest block of node A (and the same block on
 * node B): the whole story, simulated twice, once for each way the two races
 * can end (race-1 with the payment first and race-2 with the ending first,
 * then the other way round). Each race puts its two transactions into one
 * simulated block in the order named, and the race's verdict is drawn by the
 * same function the live program uses (story-restore.mjs, raceVerdict). Each
 * recover step is answered from the logs the simulation produced up to it,
 * filtered as the live recovery filters the chain's logs and decoded by the
 * same decoder (recover-mandate.mjs); the hash of each delegation found is
 * confirmed by the DelegationManager's getDelegationHash on both nodes; and
 * the expectation is the one the live program checks (recoveryExpectation).
 * The delegation recovered at recover-1 must be the first mandate byte for
 * byte, so that the disable built from it is the very call the step
 * end-disable sends; the second mandate must not be found at recover-2. It
 * exits non-zero if any outcome differs from what is expected or the two
 * nodes disagree.
 */
import {
  ADDRESSES,
  CHAIN_ID,
  DEFAULT_NODE_A,
  DEFAULT_NODE_B,
  assertSepolia,
  balanceOfCalldata,
  buildMandate,
  delegationHash,
  disableThroughAccount,
  disabledCalldata,
  encodeDelegation,
  formatEth,
  formatUsdc,
  getDelegationHashCalldata,
  httpTransport,
  isExecutorInstalledCalldata,
  labelAddress,
  labelSigner,
  latestBlock,
  lower,
  mandateAccountAddress,
  signMandate,
  simulate,
  spentCalldata,
  toQuantity,
  usdcBalanceOverride,
} from './mandate-lib.mjs';
import { expectationText, matchesExpectation, outcomeText } from './story.mjs';
import * as restore from './story-restore.mjs';
import { analyseLogs, describeDelegation, hasDisabledLog, hasTransferLog, historyCounts, logFilters, matchesFilter } from './recover-mandate.mjs';

/** Labels of this dry run's throwaway keys and addresses (pinned by the offline check). */
export const RESTORE_DRY_RUN_LABELS = Object.freeze({
  owner: 'p34-7a dry run: throwaway owner, simulation only',
  agent: 'p34-7a dry run: throwaway agent, simulation only',
  reader: 'p34-7a dry run: reader',
});

function parseArgs(argv) {
  const opts = { nodeA: DEFAULT_NODE_A, nodeB: DEFAULT_NODE_B };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--node-a') opts.nodeA = argv[++i];
    else if (a === '--node-b') opts.nodeB = argv[++i];
    else throw new Error(`unknown option ${a}`);
  }
  return opts;
}

/** The dry run's context for one way the races end: stand-in signers, the account (index 0), and the signer of mandate n. */
export function restoreDryRunContext(raceOrders) {
  const ownerSigner = labelSigner(RESTORE_DRY_RUN_LABELS.owner);
  const agentSigner = labelSigner(RESTORE_DRY_RUN_LABELS.agent);
  const account = mandateAccountAddress(ownerSigner.address, 0n);
  const ctx = { owner: ownerSigner.address, agent: agentSigner.address, account, index: 0n, mandate1: null, mandate2: null, recovered: null, withdraw: { usdc: restore.expectedRemainder(raceOrders), eth: 0n } };
  const signAt = (n, start) => signMandate(buildMandate({ account, agent: agentSigner.address, salt: restore.saltOf(n), terms: restore.mandateTerms(start) }), ownerSigner);
  return { ownerSigner, agentSigner, ctx, signAt, reader: labelAddress(RESTORE_DRY_RUN_LABELS.reader) };
}

/**
 * The logs a simulation produced up to and including block `upTo`, filtered as the live recovery filters the
 * chain's logs, each given the block number and a log index (the simulated blocks' own numbers).
 */
export function simulatedLogs(result, upTo, account) {
  const filters = logFilters(account);
  const logs = [];
  for (let bi = 0; bi <= upTo; bi++) {
    let index = 0;
    for (const call of result[bi].calls) {
      for (const l of call.logs ?? []) {
        const log = { address: l.address, topics: l.topics, data: l.data, blockNumber: toQuantity(result[bi].number), logIndex: toQuantity(index++), transactionHash: l.transactionHash ?? null, blockHash: l.blockHash ?? null };
        if (filters.some((f) => matchesFilter(log, f))) logs.push(log);
      }
    }
  }
  return logs;
}

const logsText = (logs) => logs.map((l) => `${lower(l.address)}|${l.topics.map(lower).join(',')}|${lower(l.data)}`).join('\n');

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const A = httpTransport(opts.nodeA);
  const B = httpTransport(opts.nodeB);
  const say = (line = '') => console.log(line);
  let problems = 0;
  const problem = (text) => {
    problems += 1;
    say(`  DIFFERS: ${text}`);
  };

  await assertSepolia(A);
  await assertSepolia(B);
  const base = await latestBlock(A);
  const baseTag = toQuantity(base.number);
  say('Agent-mandate dry run of the second story (phase 34, slice p34-7a). Nothing is sent; every key is a throwaway made in memory.');
  say(`Chain: Ethereum Sepolia (${CHAIN_ID}). Node A: ${A.host}. Node B: ${B.host}.`);
  say(`Simulated on top of block ${base.number} (time ${base.time}, base fee ${base.baseFee} wei), on both nodes.`);
  const N = restore.NUMBERS;
  say(`The numbers: ${formatUsdc(N.periodAmount)} test USDC per ${N.periodSeconds} s, ${formatUsdc(N.total)} in all, only to ${ADDRESSES.payee}, ending ${N.endAfterStart} s after each signing; salts ${N.salt} and ${N.secondSalt}.`);

  for (const variant of restore.RACE_VARIANTS) {
    const { ownerSigner, agentSigner, ctx, signAt, reader } = restoreDryRunContext(variant);
    say('');
    say(`== race-1 ${variant['race-1']}, race-2 ${variant['race-2']}`);
    say(`  owner ${ownerSigner.address}; agent ${agentSigner.address}; mandate account ${ctx.account} (index 0, predicted locally, deployed only inside the simulation)`);
    // Reads at a recover step and after each race: the first mandate's disabled flag and spending, the executor, the account's test USDC.
    const readsAfter = (step, c) => {
      if (step.kind !== 'recover' && step.kind !== 'race') return [];
      const h = delegationHash(c.mandate1);
      return [
        { key: 'disabled', label: 'mandate 1 disabled', to: ADDRESSES.delegationManager, data: disabledCalldata(h) },
        { key: 'spent', label: 'mandate 1 spent in all', to: ADDRESSES.totalEnforcer, data: spentCalldata(h) },
        { key: 'executor', label: 'executor installed', to: c.account, data: isExecutorInstalledCalldata() },
        { key: 'usdc', label: 'mandate account test USDC', to: ADDRESSES.usdc, data: balanceOfCalldata(c.account) },
      ].map((r) => ({ ...r, step: step.name }));
    };
    const overrides = { ...usdcBalanceOverride([[ctx.owner, N.total]]), [ctx.owner]: { balance: toQuantity(10n ** 18n) } };
    const placed = restore.placeRestore(restore.STEPS, { ctx, now: base.time, signAt, raceOrders: variant, reader, firstBlockOverrides: overrides, readsAfter });
    if (placed.missed) throw new Error(`the step ${placed.missed.name} found no time in its window`);
    const [rA, rB] = await Promise.all([simulate(A, placed.blocks, { base: baseTag }), simulate(B, placed.blocks, { base: baseTag })]);
    const h1 = delegationHash(ctx.mandate1);
    const h2 = delegationHash(ctx.mandate2);
    say(`  mandate 1: hash ${h1}; mandate 2 (signed, never redeemed): hash ${h2}`);
    const gasBy = { owner: 0n, agent: 0n };
    const readValues = {};
    for (const [bi, block] of placed.blocks.entries()) {
      for (const [ci, call] of block.calls.entries()) {
        const a = rA[bi].calls[ci];
        const b = rB[bi].calls[ci];
        const agree = a.ok === b.ok && (a.ok ? a.returnData === b.returnData : a.revert.text === b.revert.text) && a.gasUsed === b.gasUsed && logsText(a.logs) === logsText(b.logs);
        if (!agree) problem(`node A and node B differ on "${call.label}" (A: ${outcomeText(a)}, gas ${a.gasUsed}; B: ${outcomeText(b)}, gas ${b.gasUsed})`);
        if (call.read) {
          readValues[`${call.read.step}:${call.read.key}`] = a.ok ? BigInt(a.returnData) : null;
          continue;
        }
        const e = placed.entries.find((x) => x.blockIndex === bi && x.callIndex === ci);
        const ok = matchesExpectation(e.step, a);
        if (!ok) problem(`${e.step.name}: expected ${expectationText(e.step)}, node A answered ${outcomeText(a)}`);
        gasBy[e.step.actor] += a.gasUsed;
        say(`  block ${rA[bi].number}${e.race ? `, position ${ci}` : ''}: ${e.step.name} [${e.step.actor}]: expected ${expectationText(e.step)}; node A ${outcomeText(a)}; node B ${outcomeText(b)}; gas ${a.gasUsed}${ok ? '' : '  <-- NOT AS EXPECTED'}`);
      }
      // A race's verdict, from the simulated block, by the live program's own rule.
      const raceEntries = placed.entries.filter((x) => x.blockIndex === bi && x.race);
      if (raceEntries.length === 2) {
        const role = (r) => raceEntries.find((x) => x.role === r);
        const pos = (x) => ({ blockNumber: rA[bi].number, transactionIndex: BigInt(x.callIndex) });
        const order = restore.raceOrder(pos(role('ending')), pos(role('payment')));
        const er = rA[bi].calls[role('ending').callIndex];
        const pr = rA[bi].calls[role('payment').callIndex];
        const raceStep = restore.stepByName(role('ending').race);
        const verdict = restore.raceVerdict({
          order,
          ending: { status: er.ok ? 1n : 0n, replay: outcomeText(er), disabledLog: hasDisabledLog(er.logs, h1) },
          payment: { status: pr.ok ? 1n : 0n, replay: outcomeText(pr), transferLog: hasTransferLog(pr.logs, ctx.account, ADDRESSES.payee, raceStep.amount) },
        });
        say(`    ${raceStep.name}: order ${order}; verdict ${verdict.outcome ?? 'NONE: ' + verdict.problems.join('; ')}; afterwards mandate 1 is disabled ${readValues[`${raceStep.name}:disabled`] === 1n}, spent ${formatUsdc(readValues[`${raceStep.name}:spent`] ?? 0n)}`);
        if (verdict.outcome !== variant[raceStep.name]) problem(`${raceStep.name}: the verdict is ${verdict.outcome}, the order placed was ${variant[raceStep.name]}`);
      }
    }
    // The recover steps, from the simulated logs.
    for (const e of placed.entries.filter((x) => x.recover)) {
      const logs = simulatedLogs(rA, e.blockIndex, ctx.account);
      const logsB = simulatedLogs(rB, e.blockIndex, ctx.account);
      if (logsText(logs) !== logsText(logsB)) problem(`${e.step.name}: the two nodes' simulated logs differ`);
      const analysis = analyseLogs(logs, ctx.account);
      for (const p of analysis.problems) problem(`${e.step.name}: ${p}`);
      const found = [];
      for (const d of analysis.delegations) {
        const call = getDelegationHashCalldata(d.delegation);
        const [ha, hb] = await Promise.all([A, B].map((rpc) => rpc('eth_call', [{ to: ADDRESSES.delegationManager, data: call }, baseTag])));
        const confirmed = lower(ha) === lower(d.hash) && lower(hb) === lower(d.hash);
        if (!confirmed) problem(`${e.step.name}: getDelegationHash does not confirm ${d.hash} (node A ${ha}, node B ${hb})`);
        const description = describeDelegation(d.delegation, ctx.account);
        const disabled = lower(d.hash) === lower(h1) ? readValues[`${e.step.name}:disabled`] === 1n : null;
        found.push({ hash: d.hash, delegator: d.delegation.delegator, flags: description.flags, disabled, counts: historyCounts(d), delegation: d.delegation, confirmed });
        const c = historyCounts(d);
        say(`  ${e.step.name}: found ${d.hash} (${lower(d.hash) === lower(h1) ? 'mandate 1' : lower(d.hash) === lower(h2) ? 'MANDATE 2' : 'UNKNOWN'}); confirmed by getDelegationHash on both nodes: ${confirmed}; redeemed ${c.redeemed}, disabled ${c.disabled}, enabled ${c.enabled}; disabled now ${disabled}; not recognised: ${description.flags.length === 0 ? 'nothing' : description.flags.join('; ')}`);
      }
      const summary = { account: ctx.account, complete: true, agree: true, delegations: found, executorInstalled: readValues[`${e.step.name}:executor`] === 1n };
      const verdict = restore.recoveryExpectation(e.step, summary, { endedHash: h1 });
      say(`  ${e.step.name}: ${found.length} delegation(s) found; the executor installed ${summary.executorInstalled}; ${verdict.ok ? 'as the step expects' : 'NOT AS EXPECTED: ' + verdict.problems.join('; ')}`);
      if (!verdict.ok) problem(`${e.step.name}: ${verdict.problems.join('; ')}`);
      if (found.some((f) => lower(f.hash) === lower(h2))) problem(`${e.step.name}: the second mandate, never redeemed, was found`);
      if (e.step.name === 'recover-1') {
        const recovered = found.find((f) => lower(f.hash) === lower(h1))?.delegation;
        const same = recovered && encodeDelegation(recovered) === encodeDelegation(ctx.mandate1) && disableThroughAccount(recovered) === disableThroughAccount(ctx.mandate1);
        say(`  recover-1: the delegation recovered is the first mandate byte for byte, so end-disable sends the very call simulated: ${same === true}`);
        if (!same) problem('recover-1: the recovered delegation is not the first mandate byte for byte');
      }
    }
    const left = readValues['recover-2:usdc'];
    say(`  gas used in the simulation: owner ${gasBy.owner} (${formatEth(gasBy.owner * (base.baseFee + 100_000_000n))} test ETH at the base fee plus 0.1 gwei), agent ${gasBy.agent}; test USDC left in the account before withdraw: ${left === undefined || left === null ? '?' : formatUsdc(left)} (expected ${formatUsdc(restore.expectedRemainder(variant))})`);
    if (left !== restore.expectedRemainder(variant)) problem(`the account holds ${left} before withdraw, not ${restore.expectedRemainder(variant)}`);
  }
  say('');
  say(problems === 0 ? 'RESULT: every outcome is as the story expects, in both ways the races can end, and node A and node B agree on every call and log.' : `RESULT: ${problems} difference(s); see the DIFFERS lines.`);
  process.exitCode = problems === 0 ? 0 : 1;
}

if (process.argv[1]?.endsWith('dry-run-restore.mjs')) {
  main().catch((error) => {
    console.error(`dry run stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}
