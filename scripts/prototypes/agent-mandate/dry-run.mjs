#!/usr/bin/env node
/**
 * The keyless dry run of the agent-mandate prototype (phase 34, slice
 * p34-16a): the committed, runnable form of the phase 33 simulations that
 * docs/AGENT_MANDATE.md rests on (its section 13).
 *
 * SENDS NOTHING. It holds no key with funds: the owner's and the agent's keys
 * are throwaway keys made in memory from fixed labels, and the test USDC and
 * test ETH they would need are set by state overrides inside the simulation.
 * It makes only reading calls (eth_chainId, eth_getBlockByNumber, eth_getCode,
 * eth_call, eth_simulateV1) to public Ethereum Sepolia nodes, and refuses any
 * other chain.
 *
 *   node scripts/prototypes/agent-mandate/dry-run.mjs [--node-a URL] [--node-b URL]
 *
 * Defaults: node A https://ethereum-sepolia-rpc.publicnode.com, node B
 * https://eth-sepolia-testnet.api.pocket.network. Use node addresses without
 * a key in them; only their hosts are printed.
 *
 * What it shows, on top of the latest block of node A (and the same block on
 * node B, so the two are compared on the same state): the mandate account
 * deployed through the Kernel v3.3 factory; the DelegationManager installed as
 * an executor by a plain call from the owner; the whole story of story.mjs
 * (payments inside the mandate, the period rolling over, and every refusal),
 * each outcome with its revert reason decoded and compared with what the step
 * expects; what was spent, read back from the enforcers' public storage; the
 * gas each address would use; and two cases simulated only (the old signature
 * live again after a reinstall; a signature made for one account presented
 * for another). It exits non-zero if any outcome differs from what is expected
 * or the two nodes disagree.
 */
import {
  ADDRESSES,
  CHAIN_ID,
  ZERO_SIGNATURE,
  inflateMandate,
  withSignature,
  zeroEnvelopeSignature,
  SIGNATURES,
  createAccountCalldata,
  installExecutorCalldata,
  selectorOf,
  DEFAULT_NODE_A,
  DEFAULT_NODE_B,
  assertSepolia,
  buildMandate,
  delegationDomainHash,
  delegationHash,
  delegationTypedDigest,
  formatEth,
  formatUsdc,
  getDelegationHashCalldata,
  httpTransport,
  isValidSignatureCalldata,
  keccakHex,
  labelAddress,
  labelSigner,
  latestBlock,
  mandateAccountAddress,
  ownerDigestForMandate,
  redeemOne,
  signMandate,
  simulate,
  singleExecution,
  toQuantity,
  transferCalldata,
  usdcBalanceOverride,
} from './mandate-lib.mjs';
import {
  INFLATE_FACTOR,
  NUMBERS,
  STEPS,
  decodeRead,
  expectationText,
  isRedemption,
  mandateTerms,
  matchesExpectation,
  outcomeText,
  placeSteps,
  stateReads,
} from './story.mjs';

/** Labels of the dry run's throwaway keys and addresses (pinned by the offline check). */
export const DRY_RUN_LABELS = Object.freeze({
  owner: 'p34-16a dry run: throwaway owner, simulation only',
  agent: 'p34-16a dry run: throwaway agent, simulation only',
  reader: 'p34-16a dry run: reader',
  third: 'p34-16a dry run: a third key that does not hold the agent\'s key',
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

/** The dry run's context: stand-in signers, the account, and the mandate signer for a start time. */
export function dryRunContext() {
  const ownerSigner = labelSigner(DRY_RUN_LABELS.owner);
  const agentSigner = labelSigner(DRY_RUN_LABELS.agent);
  const account = mandateAccountAddress(ownerSigner.address, 0n);
  const ctx = { owner: ownerSigner.address, agent: agentSigner.address, account, index: 0n, mandate: null, withdraw: null };
  const signAt = (start) => signMandate(buildMandate({ account, agent: agentSigner.address, salt: NUMBERS.salt, terms: mandateTerms(start) }), ownerSigner);
  return { ownerSigner, agentSigner, ctx, signAt, reader: labelAddress(DRY_RUN_LABELS.reader) };
}

/** Test USDC the story leaves in the mandate account: the total less the payments that are expected to pass. */
export function expectedRemainder() {
  const paid = STEPS.filter((s) => s.name.startsWith('pay-')).reduce((sum, s) => sum + s.amount, 0n);
  return NUMBERS.total - paid;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const A = httpTransport(opts.nodeA);
  const B = httpTransport(opts.nodeB);
  const out = [];
  const say = (line = '') => {
    out.push(line);
    console.log(line);
  };
  let problems = 0;
  const problem = (text) => {
    problems += 1;
    say(`  DIFFERS: ${text}`);
  };

  await assertSepolia(A);
  await assertSepolia(B);
  const base = await latestBlock(A);
  const baseTag = toQuantity(base.number);
  say(`Agent-mandate dry run (phase 34, slice p34-16a). Nothing is sent; every key is a throwaway made in memory.`);
  say(`Chain: Ethereum Sepolia (${CHAIN_ID}). Node A: ${A.host}. Node B: ${B.host}.`);
  say(`Simulated on top of block ${base.number} (time ${base.time}, base fee ${base.baseFee} wei), on both nodes.`);

  // --- the deployed contracts --------------------------------------------------------------
  say('');
  say('== The deployed contracts (eth_getCode and eth_call at that block)');
  const named = [
    ['DelegationManager ("1.3.0", built from 2125bb6)', ADDRESSES.delegationManager],
    ['ERC20PeriodTransferEnforcer', ADDRESSES.periodEnforcer],
    ['ERC20TransferAmountEnforcer', ADDRESSES.totalEnforcer],
    ['AllowedCalldataEnforcer', ADDRESSES.calldataEnforcer],
    ['TimestampEnforcer', ADDRESSES.timestampEnforcer],
    ['test USDC', ADDRESSES.usdc],
    ['Kernel v3.3 factory', ADDRESSES.kernelFactory],
    ['Kernel v3.3 implementation', ADDRESSES.kernelImplementation],
    ['Kernel ECDSA validator', ADDRESSES.ecdsaValidator],
  ];
  for (const [name, address] of named) {
    const [ca, cb] = await Promise.all([A('eth_getCode', [address, baseTag]), B('eth_getCode', [address, baseTag])]);
    const same = ca === cb;
    say(`  ${name} ${address}: ${(ca.length - 2) / 2} bytes of code, keccak ${keccakHex(ca).slice(0, 18)}...; node B ${same ? 'the same' : 'DIFFERENT'}`);
    if (ca === '0x') problem(`${name} has no code`);
    if (!same) problem(`${name}: the two nodes hold different code`);
  }
  const dmCall = (rpc, data) => rpc('eth_call', [{ to: ADDRESSES.delegationManager, data }, baseTag]);
  const paused = await dmCall(A, selectorOf(SIGNATURES.paused));
  const dmOwner = await dmCall(A, selectorOf(SIGNATURES.owner));
  say(`  DelegationManager.paused() = ${BigInt(paused) === 1n}; owner() = 0x${dmOwner.slice(-40)} (the one key that can pause every redemption)`);
  if (BigInt(paused) === 1n) problem('the DelegationManager is paused');
  const domainOnChain = await dmCall(A, selectorOf(SIGNATURES.getDomainHash));
  say(`  getDomainHash(): contract ${domainOnChain}; computed here ${delegationDomainHash()}; ${domainOnChain === delegationDomainHash() ? 'equal' : 'DIFFERENT'}`);
  if (domainOnChain !== delegationDomainHash()) problem('the domain hash differs');

  // --- the story -----------------------------------------------------------------------------
  const { ownerSigner, agentSigner, ctx, signAt, reader } = dryRunContext();
  say('');
  say('== Who is who (throwaway keys made in memory from fixed labels; none holds anything on the chain)');
  say(`  owner ${ownerSigner.address}; agent ${agentSigner.address}; mandate account ${ctx.account} (Kernel v3.3, index 0, predicted locally)`);
  say(`  payee: the mock company ${ADDRESSES.payee}; token: test USDC ${ADDRESSES.usdc}`);
  const accountCode = await A('eth_getCode', [ctx.account, baseTag]);
  say(`  mandate account code before the simulation: ${accountCode === '0x' ? 'none (it is deployed only inside the simulation)' : 'PRESENT'}`);
  ctx.withdraw = { usdc: expectedRemainder(), eth: NUMBERS.mandateEth };

  const readsAfter = (step, c) => {
    if (!isRedemption(step) || !c.mandate) return [];
    const reads = [];
    if (step.name === 'refuse-not-installed') {
      // The signature as the account itself judges it (the account exists by now).
      reads.push({ to: c.account, data: isValidSignatureCalldata(delegationTypedDigest(c.mandate), c.mandate.signature), label: 'the account\'s isValidSignature(EIP-712 digest, signature)', decode: 'raw' });
    }
    const h = delegationHash(c.mandate);
    return reads.concat(stateReads(c, h, c.mandate.caveats[0].terms).filter((r) => r.label.startsWith('spent in all') || r.label.startsWith('mandate account test USDC')));
  };
  const overrides = {
    ...usdcBalanceOverride([[ctx.owner, NUMBERS.total]]),
    [ctx.owner]: { balance: toQuantity(10n ** 18n) },
  };
  const placed = placeSteps(STEPS, { ctx, now: base.time, signAt, readsAfter, reader, firstBlockOverrides: overrides });
  if (placed.missed) throw new Error(`the step ${placed.missed.name} found no time in its window`);
  // Full reads at the end of every block.
  const h = delegationHash(ctx.mandate);
  for (const block of placed.blocks) {
    for (const r of stateReads(ctx, h, ctx.mandate.caveats[0].terms)) block.calls.push({ from: reader, to: r.to, data: r.data, label: `end of block: ${r.label}`, read: r });
  }
  say('');
  say('== The mandate');
  say(`  start ${placed.start} (the first simulated block's time), period ${NUMBERS.periodSeconds} s, at most ${formatUsdc(NUMBERS.periodAmount)} test USDC a period, ${formatUsdc(NUMBERS.total)} in all, end ${placed.end} (start + ${NUMBERS.endAfterStart} s), salt ${NUMBERS.salt}`);
  const hashOnChain = await dmCall(A, getDelegationHashCalldata(ctx.mandate));
  say(`  delegation hash: computed here ${h}; DelegationManager.getDelegationHash() ${hashOnChain}; ${hashOnChain === h ? 'equal' : 'DIFFERENT'}`);
  if (hashOnChain !== h) problem('the delegation hash differs');
  say(`  EIP-712 digest the DelegationManager hands to the account: ${delegationTypedDigest(ctx.mandate)}`);
  say(`  digest the owner signs (Kernel's wrapper, bound to the account and the chain): ${ownerDigestForMandate(ctx.mandate)}`);
  say(`  the account's ERC-1271 signature (0x01, validator, r, s, v): ${ctx.mandate.signature}`);
  for (const [i, c] of ctx.mandate.caveats.entries()) say(`  caveat ${i + 1}: enforcer ${c.enforcer}, terms ${c.terms}`);
  const [resA, resB] = await Promise.all([simulate(A, placed.blocks, { base: baseTag }), simulate(B, placed.blocks, { base: baseTag })]);

  say('');
  say('== The story (each step: who acts, what the step expects, what node A and node B answered, gas used)');
  const gasBy = { owner: 0n, agent: 0n };
  for (const [bi, block] of placed.blocks.entries()) {
    say(`  -- simulated block ${resA[bi].number}, time ${resA[bi].time}${bi === 0 ? ' (start of the mandate)' : ''}`);
    for (const [ci, call] of block.calls.entries()) {
      const a = resA[bi].calls[ci];
      const b = resB[bi].calls[ci];
      const nodesAgree = a.ok === b.ok && (a.ok ? a.returnData === b.returnData : a.revert.text === b.revert.text) && a.gasUsed === b.gasUsed;
      if (!nodesAgree) problem(`node A and node B differ on "${call.label}" (A: ${outcomeText(a)}, gas ${a.gasUsed}; B: ${outcomeText(b)}, gas ${b.gasUsed})`);
      if (call.read) {
        const value = a.ok ? decodeRead(call.read, a.returnData) : `call failed: ${outcomeText(a)}`;
        say(`      ${call.label}: ${showValue(call.read, value)}`);
        continue;
      }
      const entry = placed.entries.find((e) => e.blockIndex === bi && e.callIndex === ci);
      const step = entry.step;
      const ok = matchesExpectation(step, a);
      if (!ok) problem(`${step.name}: expected ${expectationText(step)}, node A answered ${outcomeText(a)}`);
      if (step.actor) gasBy[step.actor] += a.gasUsed;
      say(`    ${step.name} [${step.actor}] ${step.why}`);
      say(`      expected ${expectationText(step)}; node A: ${a.ok ? 'ok' : 'refused: ' + a.revert.text}; node B: ${b.ok ? 'ok' : 'refused: ' + b.revert.text}; gas ${a.gasUsed}${ok ? '' : '  <-- NOT AS EXPECTED'}`);
    }
  }
  for (const e of placed.entries.filter((x) => x.callIndex === null)) say(`  (${e.step.name}: ${e.step.why})`);

  // --- cases simulated only ------------------------------------------------------------------
  say('');
  say('== Cases simulated only (not steps of a live run)');
  const upTo = (name) => STEPS.slice(0, STEPS.findIndex((s) => s.name === name) + 1);
  {
    const ctx2 = { ...dryRunContext().ctx, withdraw: ctx.withdraw };
    const { signAt: signAt2 } = dryRunContext();
    const p = placeSteps(upTo('reinstall'), { ctx: ctx2, now: base.time, signAt: signAt2, reader, firstBlockOverrides: overrides });
    const last = p.blocks[p.blocks.length - 1];
    last.calls.push({ from: ctx2.agent, to: ADDRESSES.delegationManager, data: redeemOne(ctx2.mandate, singleExecution(ADDRESSES.usdc, 0n, transferCalldata(ADDRESSES.payee, 50_000n))), label: 'X1' });
    const r = await simulate(A, p.blocks, { base: baseTag });
    const x = r[r.length - 1].calls[last.calls.length - 1];
    say(`  X1 after the reinstall, before the end time, the same signed mandate pays 0.05 again: ${x.ok ? 'ok (paid)' : 'refused: ' + x.revert.text} (gas ${x.gasUsed})`);
    say('     This is rule 1 of docs/AGENT_MANDATE.md section 7: a signature made earlier is a power whenever the executor is installed.');
    if (!x.ok) problem('X1 was expected to pass');
  }
  {
    const second = mandateAccountAddress(ownerSigner.address, 1n);
    const ctx3 = { ...dryRunContext().ctx, withdraw: ctx.withdraw };
    const { signAt: signAt3 } = dryRunContext();
    const p = placeSteps(upTo('install'), { ctx: ctx3, now: base.time, signAt: signAt3, reader, firstBlockOverrides: overrides });
    const moved = { ...ctx3.mandate, delegator: second };
    const last = p.blocks[p.blocks.length - 1];
    last.calls.push({ from: ownerSigner.address, to: ADDRESSES.kernelFactory, data: createAccountCalldata(ownerSigner.address, 1n), label: 'deploy second' });
    last.calls.push({ from: ownerSigner.address, to: second, data: installExecutorCalldata(), label: 'install on second' });
    last.calls.push({ from: ctx3.agent, to: ADDRESSES.delegationManager, data: redeemOne(moved, singleExecution(ADDRESSES.usdc, 0n, transferCalldata(ADDRESSES.payee, 50_000n))), label: 'X2' });
    const r = await simulate(A, p.blocks, { base: baseTag });
    const x = r[r.length - 1].calls[last.calls.length - 1];
    say(`  X2 the mandate's signature presented for a second account of the same owner (index 1, ${second}, executor installed there too): ${x.ok ? 'PAID' : 'refused: ' + x.revert.text}`);
    say('     Kernel\'s ERC-1271 wrapper binds the signature to the one account it was made for.');
    if (x.ok || x.revert.text !== 'InvalidERC1271Signature()') problem('X2 was expected to be refused with InvalidERC1271Signature()');
  }

  {
    // X3: forged mandates presented by a THIRD key that names itself as the delegate (one that does not
    // hold the agent's key), and the zero-filled envelope; each with the executor installed. The three
    // forgeries by the agent are steps of the story above (refuse-sig-zeros to refuse-sig-other-terms).
    const ctx4 = { ...dryRunContext().ctx, withdraw: ctx.withdraw };
    const { signAt: signAt4 } = dryRunContext();
    const p = placeSteps(upTo('install'), { ctx: ctx4, now: base.time, signAt: signAt4, reader, firstBlockOverrides: overrides });
    const m = ctx4.mandate;
    const third = labelSigner(DRY_RUN_LABELS.third);
    const forThird = { ...m, delegate: third.address };
    const cases = [
      ['X3b', '86 zero bytes, delegate and redeemer the third key', third.address, withSignature(forThird, ZERO_SIGNATURE), 'InvalidSignature()'],
      ['X3c', 'the third key\'s own signature in the account\'s form, delegate and redeemer the third key', third.address, signMandate(withSignature(forThird, '0x'), third), 'InvalidERC1271Signature()'],
      ['X3d', 'the owner\'s real signature on the mandate re-addressed to the third key with tenfold amounts', third.address, inflateMandate({ ...forThird, signature: m.signature }, INFLATE_FACTOR), 'InvalidERC1271Signature()'],
      ['X3e', 'the account\'s envelope (0x01, validator) around 65 zero bytes, presented by the agent', ctx4.agent, withSignature(m, zeroEnvelopeSignature()), 'InvalidSignature()'],
    ];
    const last = p.blocks[p.blocks.length - 1];
    const first = last.calls.length;
    const pay = singleExecution(ADDRESSES.usdc, 0n, transferCalldata(ADDRESSES.payee, 50_000n));
    for (const [label, , from, d] of cases) {
      last.calls.push({ from, to: ADDRESSES.delegationManager, data: redeemOne(d, pay), label });
      last.calls.push({ from: reader, to: d.delegator, data: isValidSignatureCalldata(delegationTypedDigest(d), d.signature), gas: 8_000_000n, label: `${label} isValidSignature` });
    }
    const [rA2, rB2] = await Promise.all([simulate(A, p.blocks, { base: baseTag }), simulate(B, p.blocks, { base: baseTag })]);
    const ca = rA2[rA2.length - 1].calls;
    const cb = rB2[rB2.length - 1].calls;
    for (const [i, [label, what, , , expected]] of cases.entries()) {
      const x = ca[first + 2 * i];
      const y = cb[first + 2 * i];
      const v = ca[first + 2 * i + 1];
      const account = v.ok ? (v.returnData.slice(0, 10) === '0x1626ba7e' ? 'VALID (magic value)' : `not valid (${v.returnData.slice(0, 10)})`) : `reverts: ${v.revert.text}`;
      say(`  ${label} ${what}: ${x.ok ? 'PAID' : 'refused: ' + x.revert.text} (gas ${x.gasUsed}); node B ${y.ok ? 'PAID' : 'refused: ' + y.revert.text}; the account's isValidSignature: ${account}`);
      if (x.ok || y.ok) problem(`${label} WAS PAID: a forged mandate moved funds. THIS IS A FINDING OF THE FIRST ORDER.`);
      else if (x.revert.text !== expected || y.revert.text !== expected) problem(`${label}: expected refused: ${expected}`);
    }
    say('     The DelegationManager hands every signature to the account\'s isValidSignature; Kernel v3.3 refuses each of these itself.');
  }

  // --- gas and cost --------------------------------------------------------------------------
  say('');
  say('== Gas used in the simulation, by who pays it (node A)');
  const tipWei = 100_000_000n; // 0.1 gwei, the live program's default tip
  const feeNow = base.baseFee + tipWei;
  for (const who of ['owner', 'agent']) {
    say(`  ${who}: ${gasBy[who]} gas; at the base fee of this block plus a tip of 0.1 gwei (${feeNow} wei a gas) that is ${formatEth(gasBy[who] * feeNow)} test ETH`);
  }
  say('  The mandate account pays no fee for any step. A refusal sent for real costs about the gas shown for it, because a revert returns the gas it did not use.');

  // --- recorded values for the offline check -----------------------------------------------
  say('');
  say('== Recorded for the offline check (check-agent-mandate.mjs pins these with the block above)');
  say(`  block ${base.number}; start ${placed.start}; end ${placed.end}`);
  say(`  delegation hash ${h}`);
  for (const e of placed.entries.filter((x) => x.call)) say(`  ${e.step.name}: calldata keccak ${keccakHex(e.call.data)}, ${(e.call.data.length - 2) / 2} bytes, to ${e.call.to}`);

  say('');
  say(problems === 0 ? 'RESULT: every outcome is as the step expects, and node A and node B agree on every call.' : `RESULT: ${problems} difference(s); see the DIFFERS lines.`);
  process.exitCode = problems === 0 ? 0 : 1;
}

function showValue(read, value) {
  if (typeof value === 'string') return value;
  if (read.decode === 'uint') {
    return read.label.includes('USDC') || read.label.startsWith('spent') ? `${formatUsdc(value)} test USDC` : String(value);
  }
  if (read.decode === 'period') {
    return `last period used ${value.lastTransferPeriod}, ${formatUsdc(value.transferredInCurrentPeriod)} transferred in it (start ${value.startDate}, every ${value.periodDuration} s, ${formatUsdc(value.periodAmount)} a period)`;
  }
  if (read.decode === 'available') return `${formatUsdc(value.availableAmount)} test USDC in period ${value.currentPeriod}`;
  if (read.decode === 'raw') return value === '0x1626ba7e' + '0'.repeat(56) ? 'the ERC-1271 magic value 0x1626ba7e (valid)' : `NOT valid (${value})`;
  return String(value);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('dry-run.mjs')) {
  main().catch((error) => {
    console.error(`dry run stopped: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}

