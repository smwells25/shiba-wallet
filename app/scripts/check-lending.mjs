// Exercises the lending glue (src/wallet/lending.ts, phase 26 item 2, the
// app half; docs/LENDING_VAULTS.md sections 7 and 10) entirely OFFLINE: the
// engine's own recording of Aave v3's Arbitrum Sepolia market
// (packages/chains-evm/test/fixtures/lending-arbitrum-sepolia-2026-11-09.json,
// 22 read-only JSON-RPC answers at one block plus the logs of the live supply
// and withdrawal) replayed by method and parameters, so the engine's reader
// must ask exactly what it asked live; the fake Kernel node and bundler of
// fakes-kernel.mjs; and the REAL send paths (prepareEvmSend / prepareAaCalls
// / sendAa). Covered: the offer per network and the readiness gate, the
// owner refusals, the reserve and the position read at one block, the
// quotes against the recording, checkLendingCalls before anything is quoted,
// the approve-then-supply order, the one-batch form, the withdrawal, the
// prompt titles, the error wording, the receipt sentences, the screen's
// source pins and the Home link, every sentence of the screen's block in
// both tables, and mutants of lending.ts (each must be caught).
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-lending.mjs
//
// The signing keys derive from the standard BIP-39 test mnemonic
// ("abandon … about"), which is public knowledge.

import { Interface, getBytes } from 'ethers';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import { AAVE_WITHDRAW_ALL, KERNEL_V3_3, LENDING_DEPLOYMENTS, LENDING_REFUSALS, quoteLendingSupply, toHex } from '@shiba-wallet/chains-evm';
import * as L from '../src/wallet/lending.ts';
import * as G from '../src/wallet/pre-prompt-guard.ts';
import { GasEstimateRevertError } from '../src/wallet/send.ts';
import { addAaOperationSentListener, createAaClientFromConfig, sendAa } from '../src/wallet/aa.ts';
import { featureReadiness, isFeatureAllowed, readinessRefusal } from '../src/config/readiness.ts';
import { watchOnlyRouteRefusal } from '../src/wallet/watch-only.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { setActiveLanguage } from '../src/i18n/index.ts';
import { KERNEL_ACCOUNT_0, OWNER_0, TEST_MNEMONIC, decodeKernelExecute, fakeBundler, fakeKernelNode } from './fakes-kernel.mjs';
import { check, failed, passed } from './harness.mjs';
import ts from 'typescript';
import { appSource, createSourceQuery } from './source-query.mjs';
import { partHolding, partsText, screenParts } from './screen-parts.mjs';
import { runScenario as runStakingScenario, scenarios as stakingScenarios } from './staking-trace.mjs';
import { WORLD_CONSTANTS as LEND_WORLD, runScenario as runLendScenario, scenarios as lendScenarios } from './lend-trace.mjs';
import { runScenario as runHandleScenario, scenarios as handleScenarios } from './handle-trace.mjs';
import { runScenario as runBridgeScenario, scenarios as bridgeScenarios } from './bridge-trace.mjs';
import { runScenario as runMultisigScenario, scenarios as multisigScenarios } from './multisig-trace.mjs';

async function rejection(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, '..');
const REPO = resolve(APP_ROOT, '..');
const read = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');

// Mutants of src/wallet/lending.ts, loaded from a scratch directory with the
// relative imports rewritten to the real files (the check-staking pattern).
const MUTANT_DIR = join(HERE, `.mutants-lending-${process.pid}`);
let mutantCount = 0;
let mutantsCaught = 0;
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
const LENDING_SOURCE = read('src/wallet/lending.ts');
// Phase 27 item 2: the pre-prompt guard (src/wallet/pre-prompt-guard.ts) shared by the Lend and Wallet-handle confirms.
const GUARD_SOURCE = read('src/wallet/pre-prompt-guard.ts');
async function guardMutant(from, to) {
  if (!GUARD_SOURCE.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
  const rewritten = GUARD_SOURCE.replace(from, to).replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(join(APP_ROOT, 'src/wallet'), spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-guard.ts`);
  writeFileSync(file, rewritten);
  return import(pathToFileURL(file).href);
}
async function lendingMutant(from, to) {
  if (!LENDING_SOURCE.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
  const mutated = LENDING_SOURCE.replace(from, to);
  const originalDir = join(APP_ROOT, 'src/wallet');
  const rewritten = mutated.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-lending.ts`);
  writeFileSync(file, rewritten);
  return import(pathToFileURL(file).href);
}
function caught(name, condition) {
  if (condition) mutantsCaught += 1;
  check(`MUTANT (${name}) is caught`, condition);
}

// ---------------------------------------------------------------------------
// The recording and the fake node
// ---------------------------------------------------------------------------
const FIXTURE = JSON.parse(readFileSync(join(REPO, 'packages/chains-evm/test/fixtures/lending-arbitrum-sepolia-2026-11-09.json'), 'utf8'));
const ARB = 'eip155:421614';
const D = LENDING_DEPLOYMENTS[ARB];
const TAG = '0x' + BigInt(FIXTURE.block).toString(16);
const DEV = '0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C'; // the fixture's account (an address only)
const OTHER = '0x2222222222222222222222222222222222222222';
const RECORDED = new Map(FIXTURE.calls.map((c) => [JSON.stringify([c.method, c.params]), c.result]));
const word = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0');
const balanceKey = (token, holder) =>
  JSON.stringify(['eth_call', [{ to: token, data: '0x70a08231' + holder.toLowerCase().slice(2).padStart(64, '0') }, TAG]]);

/**
 * A node answering the recorded reads (method and params exactly), the
 * head as the recording's block, `overrides` by key, and the send flow's
 * queries (fees, nonce, estimate, the latest-block eth_call pre-flight and
 * the allowance read, broadcasts and receipts).
 */
function lendNode({ chainIdHex = '0x66eee', overrides = {}, allowance = 0n, heads = [TAG], preflight = null } = {}) {
  // `preflight`: the message a node gives for the latest-block eth_call (the send's pre-flight) when it reverts.
  const calls = [];
  let headIndex = 0;
  const transport = async (method, params) => {
    calls.push({ method, params });
    const key = JSON.stringify([method, params]);
    if (key in overrides) return overrides[key];
    switch (method) {
      case 'eth_chainId':
        return chainIdHex;
      case 'eth_blockNumber': {
        const head = heads[Math.min(headIndex, heads.length - 1)];
        headIndex += 1;
        return head;
      }
      case 'eth_getBalance':
        return '0x' + (10n ** 17n).toString(16);
      case 'eth_getTransactionCount':
        return '0x3';
      case 'eth_getBlockByNumber':
        return { baseFeePerGas: '0x1312d00' };
      case 'eth_maxPriorityFeePerGas':
        return '0x0';
      case 'eth_estimateGas':
        return '0x35000';
      case 'eth_sendRawTransaction':
        transport.lastRaw = params[0];
        return '0x' + 'cd'.repeat(32);
      case 'eth_getTransactionReceipt':
        return transport.receipt ?? null;
      case 'eth_call':
        if (params[1] === 'latest') {
          if (String(params[0].data).startsWith('0xdd62ed3e')) return word(allowance);
          if (preflight) throw new Error(preflight);
          return '0x';
        }
        break;
      default:
        break;
    }
    if (!RECORDED.has(key)) throw new Error(`the recording has no answer for ${key.slice(0, 160)}`);
    return RECORDED.get(key);
  };
  transport.calls = calls;
  return transport;
}

// The EOA paths build fetch-based transports from a URL; route them here.
const RPC_URL = 'https://lending-node.example/rpc';
let fetchNode = null;
let fetchCount = 0;
globalThis.fetch = async (_url, init) => {
  fetchCount += 1;
  const { method, params, id } = JSON.parse(init.body);
  let body;
  try {
    if (!fetchNode) throw new Error('no fake node installed');
    body = { jsonrpc: '2.0', id, result: await fetchNode(method, params) };
  } catch (e) {
    body = { jsonrpc: '2.0', id, error: { code: 3, message: e.message, ...(e.data ? { data: e.data } : {}) } };
  }
  return { ok: true, status: 200, json: async () => body };
};

const seed = mnemonicToSeed(TEST_MNEMONIC);
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);

const erc20 = new Interface(['function approve(address,uint256)']);
const pool = new Interface(['function supply(address,uint256,address,uint16)', 'function withdraw(address,uint256,address)']);
const supplyAction = (amount) => ({ kind: 'supply', amount });

// ---------------------------------------------------------------------------
console.log('check-lending: readiness and what is offered where');
// ---------------------------------------------------------------------------
{
  const row = featureReadiness('lending');
  check('readiness row "lending": "Lending (Aave v3 supply and withdraw)", testnet-only, enforced, evidence W1 W2 W9 W13 T-96',
    row.title === 'Lending (Aave v3 supply and withdraw)' && row.status === 'testnet-only' && row.enforced === true && row.evidence.join() === 'W1,W2,W9,W13,T-96');
  check('the row\'s title and reason are the table entries (English)', en['readiness.lending.title'] === row.title && en['readiness.lending.reason'] === row.reason);
  check('lending: refused on mainnet, allowed on Arbitrum Sepolia', !isFeatureAllowed('lending', 'eip155:1') && isFeatureAllowed('lending', ARB));

  const arb = L.lendingOfferFor(ARB);
  check('Arbitrum Sepolia: offered with the engine\'s deployment (Aave v3, the pinned Pool)', arb.ok === true && arb.deployment === D && D.pool === '0xBfC91D59fdAA134A4ED45f7B584cAf96D7792Eff');
  const main = L.lendingOfferFor('eip155:1');
  check('mainnet: the readiness refusal, word for word', main.ok === false && main.reason === 'readiness' && main.text === readinessRefusal('lending'));
  const expectNot = (caip2, label) => {
    const o = L.lendingOfferFor(caip2);
    return o.ok === false && o.reason === 'network' && o.text === LENDING_REFUSALS.notOffered(label) &&
      o.text === `Lending is offered only on Arbitrum Sepolia in this version: no Aave market is pinned for ${label}.`;
  };
  check('Ethereum Sepolia, Base Sepolia, OP Sepolia and Hoodi: the engine\'s "offered only on Arbitrum Sepolia" sentence',
    expectNot('eip155:11155111', 'Ethereum Sepolia') && expectNot('eip155:84532', 'Base Sepolia') && expectNot('eip155:11155420', 'OP Sepolia') && expectNot('eip155:560048', 'Hoodi'));
  check('an unknown network id is offered nothing (its CAIP-2 id named)', (() => {
    const o = L.lendingOfferFor('eip155:999999');
    return o.ok === false && o.reason === 'readiness';
  })());
  fetchCount = 0;
  const e = await rejection(async () => L.requireLendingDeployment('eip155:1'));
  check('requireLendingDeployment on mainnet: FeatureNotAllowedError, before any request', e?.name === 'FeatureNotAllowedError' && fetchCount === 0);
  const e2 = await rejection(async () => L.requireLendingDeployment('eip155:11155111'));
  check('…on Ethereum Sepolia: a LendingRefusal with the offer\'s sentence', e2 instanceof L.LendingRefusal && e2.message === LENDING_REFUSALS.notOffered('Ethereum Sepolia'));
}

// ---------------------------------------------------------------------------
console.log('check-lending: who may lend');
// ---------------------------------------------------------------------------
{
  check('no account: "There is no Ethereum account to lend from."', L.lendingAccountRefusal(null) === 'There is no Ethereum account to lend from.');
  check('a watch-only address is refused (exact)', L.lendingAccountRefusal({ watchOnly: true }) ===
    'A watch-only address cannot lend: supplying and withdrawing sign from the address, and this wallet holds no key for it.');
  check('a multi-signature account is refused (exact)', L.lendingAccountRefusal({ watchOnly: false, multisig: true }) ===
    'A multi-signature account cannot lend from this screen: no single key in this wallet signs for it.');
  check('a regular (phrase or imported) account may lend', L.lendingAccountRefusal({ watchOnly: false, multisig: false }) === null);
  check('the Home link: Arbitrum Sepolia for a regular account only; never on Sepolia or mainnet, never for watch-only or multisig',
    L.lendingLinkShown(ARB, { watchOnly: false }) && !L.lendingLinkShown(ARB, { watchOnly: true }) && !L.lendingLinkShown(ARB, { watchOnly: false, multisig: true }) &&
      !L.lendingLinkShown('eip155:11155111', { watchOnly: false }) && !L.lendingLinkShown('eip155:1', { watchOnly: false }) && !L.lendingLinkShown(ARB, null));
  const smart = (type, configured, chain = ARB) => L.lendingSmartAccountRefusal(chain, type, configured);
  check('the smart account: a configured Kernel v3.3 (factory-derived or recovered) may lend', smart('kernel-v3.3', true) === null);
  check('…an EIP-7702-upgraded owner is refused (exact)', smart('kernel-7702', true) ===
    'This account is upgraded with EIP-7702, so its smart account is the regular address itself: lend from the regular account.');
  check('…SimpleAccount is refused (exact)', smart('simple', true) === 'A SimpleAccount smart account is not offered for lending in this version; only a Kernel v3.3 smart account is.');
  check('…a multisig account type is refused with the multisig sentence', smart('kernel-multisig', true) === L.lendingAccountRefusal({ watchOnly: false, multisig: true }));
  check('…none set up (or not configured) is refused (exact)', smart(null, false) === smart('kernel-v3.3', false) &&
    smart(null, false) === 'Lending from a smart account needs a Kernel v3.3 smart account set up for this network in Settings → Smart account; the regular account can lend without one.');
  check('…a profile without verified Kernel contracts (Hoodi) is refused first', smart('kernel-v3.3', true, 'eip155:560048') ===
    'Lending from a smart account is offered only where the wallet has verified the Kernel smart-account contracts.');
}

// ---------------------------------------------------------------------------
console.log('check-lending: the reserve and the position, replayed from the 2026-11-09 recording');
// ---------------------------------------------------------------------------
{
  const node = lendNode();
  const view = await L.readLendingView(node, ARB, DEV);
  const s = view.state;
  const f = FIXTURE.state;
  check('the reserve equals the engine\'s recorded state (block, flags, cap, supply counted against the cap, liquidity, rate)',
    s.block === BigInt(f.block) && s.active === f.active && s.frozen === f.frozen && s.paused === f.paused && s.supplyCapBaseUnits === BigInt(f.supplyCapBaseUnits) &&
      s.suppliedForCap === BigInt(f.suppliedForCap) && s.availableLiquidity === BigInt(f.availableLiquidity) && s.liquidityRateRay === BigInt(f.liquidityRateRay));
  check('the position equals the recording (0 supplied, 38 USDC held)', view.position.supplied === 0n && view.position.walletBalance === 38_000_000n);
  check('ONE head read: the position is read at the reserve\'s block, not a later one', node.calls.filter((c) => c.method === 'eth_blockNumber').length === 1 &&
    node.calls.filter((c) => c.method === 'eth_call' && String(c.params[0].data).startsWith('0x70a08231')).every((c) => c.params[1] === TAG));
  check('the chain id is checked before anything else is read', node.calls[0].method === 'eth_chainId');
  const lines = L.reserveStateLines(view);
  const WANT = [
    'Read just now, at block 327688948, with every pinned contract checked first.',
    'Active, not frozen and not paused: it accepts supply and withdrawal.',
    'Supply cap 10500000 USDC; about 5576905.511233 USDC is supplied, so about 4923094.488767 USDC more can be supplied (an estimate at this block).',
    'Withdrawable at once: 855825.783201 USDC (the rest is lent out).',
    'Supply rate when read: about 4.29% a year, variable.',
  ];
  check('the reserve card\'s lines (exact, from the recording)', JSON.stringify(lines) === JSON.stringify(WANT), JSON.stringify(lines));
  check('frozen / paused / inactive wording', L.reserveStateLines({ deployment: D, state: { ...s, frozen: true } })[1] === 'Frozen: it accepts no new supply; withdrawals are still allowed.' &&
    L.reserveStateLines({ deployment: D, state: { ...s, paused: true } })[1] === 'Paused: it accepts no supply and no withdrawal until it is unpaused.' &&
    L.reserveStateLines({ deployment: D, state: { ...s, active: false } })[1] === 'Not active: it accepts no supply and no withdrawal.');
  check('supplyRatePercent rounds down to hundredths', L.supplyRatePercent(42997965653710878940637341n) === '4.29' && L.supplyRatePercent(0n) === '0.00' && L.supplyRatePercent(10n ** 25n) === '1.00');

  const wrong = await rejection(() => L.readLendingView(lendNode({ chainIdHex: '0xaa36a7' }), ARB, DEV));
  check('an endpoint serving another chain is refused before any reserve read (exact)', wrong instanceof L.LendingRefusal &&
    wrong.message === 'The network endpoint serves chain id 11155111, not the network this screen is on. Nothing was quoted.');
  const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
  const replaced = await rejection(() =>
    L.readLendingView(lendNode({ overrides: { [JSON.stringify(['eth_getStorageAt', [D.pool, IMPL_SLOT, TAG]])]: word(OTHER) } }), ARB, DEV));
  check('a replaced Pool implementation: the engine\'s state check becomes a LendingRefusal naming it', replaced instanceof L.LendingRefusal &&
    replaced.message.startsWith('Aave’s contracts on this network are not what this wallet was checked against, so nothing is offered. ') &&
    replaced.message.includes(`now runs the implementation ${'0x2222222222222222222222222222222222222222'}`));
  const mainnet = await rejection(() => L.readLendingView(lendNode(), 'eip155:1', DEV));
  check('readLendingView on mainnet refuses before any request', mainnet?.name === 'FeatureNotAllowedError');
}

// ---------------------------------------------------------------------------
console.log('check-lending: plans — the engine\'s quotes, checked before anything is quoted');
// ---------------------------------------------------------------------------
{
  const plan = await L.planLending(lendNode(), ARB, DEV, supplyAction(100_000n));
  const view = await L.readLendingView(lendNode(), ARB, DEV);
  const direct = quoteLendingSupply({ deployment: D, state: view.state, account: DEV, amount: 100_000n, walletBalance: view.position.walletBalance });
  check('a 0.1 USDC supply: exactly the engine\'s quote ([exact approve, supply])',
    plan.calls.length === 2 && plan.calls.every((c, i) => c.to === direct.calls[i].to && toHex(c.data) === toHex(direct.calls[i].data) && c.value === 0n));
  check('…approve(Pool, 100000) on USDC and supply(USDC, 100000, the account, 0) on the Pool (ethers)',
    same(plan.calls[0].to, D.asset.address) && toHex(plan.calls[0].data) === erc20.encodeFunctionData('approve', [D.pool, 100_000n]) &&
      same(plan.calls[1].to, D.pool) && toHex(plan.calls[1].data) === pool.encodeFunctionData('supply', [D.asset.address, 100_000n, DEV, 0]));
  check('…the exact approval and the USDC outflow named on the plan', plan.approval?.amount === 100_000n && same(plan.approval?.spender, D.pool) && plan.tokenOutflow?.amount === 100_000n && plan.main === plan.calls[1]);

  const above = await rejection(() => L.planLending(lendNode(), ARB, DEV, supplyAction(39_000_000n)));
  check('more than the account holds: the engine\'s sentence, nothing quoted', above instanceof L.LendingRefusal &&
    above.message === 'This account holds 38 USDC, less than the 39 USDC to supply. Nothing was signed.');
  const zero = await rejection(() => L.planLending(lendNode(), ARB, DEV, supplyAction(0n)));
  check('zero: "Enter an amount greater than zero."', zero instanceof L.LendingRefusal && zero.message === 'Enter an amount greater than zero.');
  const none = await rejection(() => L.planLending(lendNode(), ARB, DEV, { kind: 'withdraw', amount: 'all' }));
  check('withdraw everything with no position: "…no USDC supplied to Aave on Arbitrum Sepolia, so there is nothing to withdraw."',
    none instanceof L.LendingRefusal && none.message === 'This account has no USDC supplied to Aave on Arbitrum Sepolia, so there is nothing to withdraw.');

  const withPosition = { [balanceKey(D.aToken.address, DEV)]: word(100_000n) };
  const w = await L.planLending(lendNode({ overrides: withPosition }), ARB, DEV, { kind: 'withdraw', amount: 40_000n });
  check('a withdrawal of 0.04 USDC with 0.1 supplied: one withdraw(USDC, 40000, the account), no approval', w.calls.length === 1 && w.approval === null && w.tokenOutflow === null &&
    toHex(w.calls[0].data) === pool.encodeFunctionData('withdraw', [D.asset.address, 40_000n, DEV]));
  const all = await L.planLending(lendNode({ overrides: withPosition }), ARB, DEV, { kind: 'withdraw', amount: 'all' });
  check('"Withdraw all": withdraw(USDC, the maximum value, the account), amount shown = the position read now',
    all.quote.all === true && all.quote.amount === 100_000n && toHex(all.calls[0].data) === pool.encodeFunctionData('withdraw', [D.asset.address, AAVE_WITHDRAW_ALL, DEV]));
  const tooMuch = await rejection(() => L.planLending(lendNode({ overrides: withPosition }), ARB, DEV, { kind: 'withdraw', amount: 100_001n }));
  check('more than the position: the engine\'s sentence', tooMuch instanceof L.LendingRefusal &&
    tooMuch.message === 'This account has 0.1 USDC supplied to Aave (its aArbSepUSDC balance), less than the 0.100001 USDC to withdraw. Nothing was signed.');

  // checkLendingCalls in planLending: the plan exists only after it ran (a source pin; the engine's quotes are always well formed).
  const body = LENDING_SOURCE.slice(LENDING_SOURCE.indexOf('export async function planLending'), LENDING_SOURCE.indexOf('// Reshaping into the existing send paths'));
  check('planLending runs checkLendingCalls on the quoted calls BEFORE the plan is returned',
    body.indexOf('checkLendingCalls(quote.calls, d, holder)') > body.indexOf('quoteLendingSupply(') && body.indexOf('checkLendingCalls(quote.calls, d, holder)') < body.indexOf('return {') &&
      /if \(problems\.length > 0\) throw new LendingRefusal/.test(body));
  check('…and its refusals come from the engine\'s quote (no sentence re-built here)', body.includes('if (quote.refusals.length > 0) throw new LendingRefusal(quote.refusals.join(\' \'));'));
  check('the call words: two numbered lines for a supply (exact)', JSON.stringify(L.lendingCallLines(plan)) === JSON.stringify([
    `1. Approve Aave’s Pool on Arbitrum Sepolia (${D.pool}) to take exactly 0.1 USDC from this account, never more (token contract ${D.asset.address}).`,
    `2. Supply 0.1 USDC to Aave’s Pool on Arbitrum Sepolia (${D.pool}), credited to this account ${DEV}, which receives aArbSepUSDC (supply, selector 0x617ba037).`,
  ]), JSON.stringify(L.lendingCallLines(plan)));
  check('…one unnumbered line for "Withdraw all" (exact)', L.lendingCallLines(all)[0] ===
    `Withdraw your whole USDC position from Aave’s Pool on Arbitrum Sepolia (${D.pool}), paid to this account ${DEV} (withdraw with the maximum amount, selector 0x69328dec).`);
}

// ---------------------------------------------------------------------------
console.log('check-lending: the regular account — the exact approve first, then the supply (through prepareEvmSend)');
// ---------------------------------------------------------------------------
{
  const plan = await L.planLending(lendNode(), ARB, DEV, supplyAction(100_000n));
  fetchNode = lendNode({ allowance: 0n });
  const step1 = await L.prepareLendingSend(RPC_URL, DEV, plan);
  check('allowance 0: step 1 is the EXACT approve (to USDC, value 0, approve(Pool, 100000)), pre-flight passed',
    step1.step === 'approve' && same(step1.quote.to, D.asset.address) && step1.quote.amount === 0n &&
      toHex(step1.quote.data) === erc20.encodeFunctionData('approve', [D.pool, 100_000n]) && step1.quote.simulation.ok === true);
  fetchNode = lendNode({ allowance: 99_999n });
  check('an allowance one unit short: still the approve', (await L.prepareLendingSend(RPC_URL, DEV, plan)).step === 'approve');
  fetchNode = lendNode({ allowance: 100_000n });
  const step2 = await L.prepareLendingSend(RPC_URL, DEV, plan);
  check('once the approval is in place: the supply (to the Pool, the supply calldata)',
    step2.step === 'main' && same(step2.quote.to, D.pool) && toHex(step2.quote.data) === toHex(plan.main.data) && step2.quote.amount === 0n);
  const other = await rejection(() => L.prepareLendingSend(RPC_URL, OTHER, plan));
  check('a plan read for another address is refused (exact)', other instanceof L.LendingRefusal && other.message === 'This lending plan was prepared for another address. Nothing was quoted.');
  // A tampered plan: the supply credited to another address. The check before the quote refuses it before any request.
  const tampered = { ...plan, main: { ...plan.main, data: getBytes(pool.encodeFunctionData('supply', [D.asset.address, 100_000n, OTHER, 0])) } };
  tampered.calls = [plan.calls[0], tampered.main];
  fetchNode = lendNode({ allowance: 100_000n });
  const before = fetchNode;
  const refused = await rejection(() => L.prepareLendingSend(RPC_URL, DEV, tampered));
  check('a tampered plan (supply credited to another address) is refused by checkLendingCalls before the quote',
    refused instanceof L.LendingRefusal && refused.message.startsWith('The calls failed the wallet’s check before signing, so nothing was quoted. ') &&
      refused.message.includes(LENDING_REFUSALS.supplyRecipient('0x2222222222222222222222222222222222222222')) &&
      !before.calls.some((c) => c.method === 'eth_estimateGas'));
  const withdraw = await L.planLending(lendNode({ overrides: { [balanceKey(D.aToken.address, DEV)]: word(100_000n) } }), ARB, DEV, { kind: 'withdraw', amount: 'all' });
  fetchNode = lendNode();
  const wq = await L.prepareLendingSend(RPC_URL, DEV, withdraw);
  check('a withdrawal: one step, no allowance read', wq.step === 'main' && same(wq.quote.to, D.pool) && !fetchNode.calls.some((c) => c.method === 'eth_call' && String(c.params[0].data).startsWith('0xdd62ed3e')));
  fetchNode = lendNode({ allowance: 100_000n, preflight: 'execution reverted: 51' });
  const failing = await L.prepareLendingSend(RPC_URL, DEV, plan);
  check('a supply the Pool would refuse with Aave\'s 51: quoted with a FAILED pre-flight, worded by the engine',
    failing.quote.simulation.ok === false && L.lendingSimulationText(failing.quote.simulation.reason).startsWith("Aave refused: the supply would take the reserve over its supply cap (Aave's error 51)."),
    failing.quote.simulation.reason);
  check('the action in words, in English (lendingActionTitle and lendingActionLabel)', L.lendingActionTitle(plan) === 'Supply 0.1 USDC to Aave' && L.lendingActionTitle(withdraw) === 'Withdraw all your USDC from Aave' &&
    L.lendingActionLabel(plan) === 'Supply 0.1 USDC to Aave' && L.lendingActionLabel(withdraw) === 'Withdraw all your USDC from Aave');
  setActiveLanguage('es');
  const es1 = L.lendingActionLabel(plan);
  const esTitle = L.lendingActionTitle(plan);
  setActiveLanguage('en');
  check('…lendingActionLabel follows the language; lendingActionTitle reads the same entries of the English table', es1 === 'Depositar 0.1 USDC en Aave' && esTitle === 'Supply 0.1 USDC to Aave');
  fetchNode = null;
}

// ---------------------------------------------------------------------------
console.log('check-lending: the smart account — one batch through the real prepareAaCalls / sendAa');
// ---------------------------------------------------------------------------
const kernelConfig = {
  bundlerUrl: 'https://bundler.example',
  bundlerVerifiedAt: 'x',
  accountType: 'kernel-v3.3',
  factory: KERNEL_V3_3.factory,
  factoryImplementation: KERNEL_V3_3.implementation,
  kernelMetaFactory: KERNEL_V3_3.metaFactory,
  kernelValidator: KERNEL_V3_3.ecdsaValidator,
  kernelAccountId: KERNEL_V3_3.accountId,
  factoryVerifiedAt: 'x',
  paymasterUrl: null,
  paymasterContext: null,
  paymasterVerifiedAt: null,
  chain: ARB,
  eip7702Owners: [],
  recoveredAccounts: [],
  bundlerUrlIgnoredReason: null,
  paymasterUrlIgnoredReason: null,
};
function arbBundle(overrides = {}) {
  const lend = lendNode({ overrides });
  const kernel = fakeKernelNode({ chainIdHex: '0x66eee', balance: 10n ** 16n, tokenBalances: { [`${D.asset.address.toLowerCase()}|${KERNEL_ACCOUNT_0.toLowerCase()}`]: 745_441n } });
  const node = async (method, params) => {
    if (method === 'eth_blockNumber' || method === 'eth_getStorageAt') return lend(method, params);
    if ((method === 'eth_call' || method === 'eth_getCode') && params[1] === TAG) return lend(method, params);
    return kernel(method, params);
  };
  const bundler = fakeBundler({ chainIdHex: '0x66eee' });
  const bundle = createAaClientFromConfig(kernelConfig, {
    nodeUrl: 'https://node.example',
    chainId: 421614n,
    accountIndex: 0,
    ownerAddress: OWNER_0,
    transportFor: (url) => (url === 'https://node.example' ? node : bundler),
  });
  return { bundle, bundler };
}
{
  const kernelHolds = { [balanceKey(D.asset.address, KERNEL_ACCOUNT_0)]: word(745_441n), [balanceKey(D.aToken.address, KERNEL_ACCOUNT_0)]: word(0n) };
  const { bundle, bundler } = arbBundle(kernelHolds);
  const plan = await L.planLending(bundle.node, ARB, KERNEL_ACCOUNT_0, supplyAction(100_000n));
  check('the Kernel account\'s position read (0.745441 USDC, as the record says it holds on Arbitrum Sepolia)', plan.position.walletBalance === 745_441n);
  const quote = await L.prepareLendingAa(bundle, OWNER_0, plan, 'kernel-v3.3', true);
  check('ONE operation: [approve(Pool, exact), supply(USDC, amount, the Kernel account, 0)], sender = the Kernel account, the USDC spend named',
    quote.calls.length === 2 && same(quote.sender, KERNEL_ACCOUNT_0) && toHex(quote.calls[0].data) === erc20.encodeFunctionData('approve', [D.pool, 100_000n]) &&
      toHex(quote.calls[1].data) === pool.encodeFunctionData('supply', [D.asset.address, 100_000n, KERNEL_ACCOUNT_0, 0]) && quote.tokenSpend?.amount === 100_000n);
  const events = [];
  const off = addAaOperationSentListener((e) => events.push(e));
  await sendAa(bundle, owner, quote, { kind: 'lending' });
  off();
  const exec = decodeKernelExecute(bundler.lastOp.callData);
  check('…submitted as exactly those two calls', exec.calls.length === 2 && exec.calls.every((c, i) => same(c.to, plan.calls[i].to) && c.data === toHex(plan.calls[i].data) && c.value === 0n));
  check('…recorded for the pending card as kind "lending"', events.length === 1 && events[0].kind === 'lending' && same(events[0].sender, KERNEL_ACCOUNT_0));
  const fresh = arbBundle(kernelHolds);
  const n0 = fresh.bundler.calls?.length ?? 0;
  const r7702 = await rejection(() => L.prepareLendingAa(fresh.bundle, OWNER_0, plan, 'kernel-7702', true));
  check('an EIP-7702 owner is refused before any bundler request', r7702 instanceof L.LendingRefusal && r7702.message.startsWith('This account is upgraded with EIP-7702') && (fresh.bundler.calls?.length ?? 0) === n0);
  const mismatch = await rejection(() => L.prepareLendingAa(arbBundle(kernelHolds).bundle, OWNER_0, { ...plan, holder: DEV, calls: plan.calls }, 'kernel-v3.3', true));
  check('a plan read for another address than the smart account is refused', mismatch instanceof L.LendingRefusal &&
    (mismatch.message === 'This lending plan was read for another address than the smart account. Nothing was quoted.' || mismatch.message.startsWith('The calls failed the wallet’s check before signing')));
  const tampered = { ...plan, calls: [plan.calls[0], { ...plan.calls[1], data: getBytes(pool.encodeFunctionData('supply', [D.asset.address, 100_000n, OTHER, 0])) }] };
  const t2 = arbBundle(kernelHolds);
  const tRefused = await rejection(() => L.prepareLendingAa(t2.bundle, OWNER_0, tampered, 'kernel-v3.3', true));
  check('a tampered batch (supply credited to another address) is refused by checkLendingCalls before any estimate',
    tRefused instanceof L.LendingRefusal && tRefused.message.includes(LENDING_REFUSALS.supplyRecipient('0x2222222222222222222222222222222222222222')) && t2.bundler.lastEstimated === undefined);
  const otherNet = await rejection(() => L.prepareLendingAa({ ...arbBundle(kernelHolds).bundle, chainId: 11155111n }, OWNER_0, plan, 'kernel-v3.3', true));
  check('a smart-account setup for another network is refused (exact)', otherNet instanceof L.LendingRefusal && otherNet.message === 'The smart-account setup is for another network than this lending plan. Nothing was quoted.');
}

// ---------------------------------------------------------------------------
console.log('check-lending: errors and the receipt');
// ---------------------------------------------------------------------------
{
  const cap = L.describeLendingError(new GasEstimateRevertError('execution reverted: 51', false, '51'), 'test ETH');
  check('a gas estimate Aave reverted with 51: "Aave refused this" + the engine\'s sentence + the technical line',
    cap.title === 'Aave refused this' && cap.detail.startsWith("Aave refused: the supply would take the reserve over its supply cap (Aave's error 51).\nTechnical detail: "));
  const refusal = L.describeLendingError(new L.LendingRefusal('Plain sentence.'), 'test ETH');
  check('a refusal of this module: "Not quoted" + the sentence as it is', refusal.title === 'Not quoted' && refusal.detail === 'Plain sentence.');
  const gate = await rejection(async () => L.requireLendingDeployment('eip155:1'));
  const gated = L.describeLendingError(gate, 'test ETH');
  check('the readiness refusal: "Not quoted" + the readiness sentence', gated.title === 'Not quoted' && gated.detail === readinessRefusal('lending'));
  const other = L.describeLendingError(new Error('something unrelated happened'), 'test ETH');
  check('anything else keeps the Send screen\'s wording (describeSendError)', other.title !== 'Aave refused this' && other.title !== 'Not quoted');

  const supplyLogs = FIXTURE.liveReceipts.supply.logs;
  const withdrawLogs = FIXTURE.liveReceipts.withdraw.logs;
  check('receiptLogsOf: a transaction receipt\'s logs, and a UserOperation receipt\'s nested receipt logs',
    L.receiptLogsOf({ logs: supplyLogs }).length === supplyLogs.length && L.receiptLogsOf({ logs: [], receipt: { logs: supplyLogs } }).length === supplyLogs.length &&
      L.receiptLogsOf(null).length === 0 && L.receiptLogsOf({ logs: [{ address: 1 }] }).length === 0);
  const holder = { deployment: D, holder: DEV };
  check('the live supply\'s receipt: "Supplied 0.1 USDC; your position is now 0.1 USDC (the aArbSepUSDC balance, read after the transaction)."',
    JSON.stringify(L.lendingOutcomeLines(supplyLogs, holder, 100_000n)) === JSON.stringify(['Supplied 0.1 USDC; your position is now 0.1 USDC (the aArbSepUSDC balance, read after the transaction).']));
  check('the live withdrawal\'s receipt: "Withdrawn 0.1 USDC to this account; your position is now 0 USDC (…)."',
    JSON.stringify(L.lendingOutcomeLines(withdrawLogs, holder, 0n)) === JSON.stringify(['Withdrawn 0.1 USDC to this account; your position is now 0 USDC (the aArbSepUSDC balance, read after the transaction).']));
  check('a position not read after it is said plainly', L.lendingOutcomeLines(supplyLogs, holder, null)[0] === 'Supplied 0.1 USDC; the position after it could not be read just now.');
  check('another holder: no event is claimed for it', JSON.stringify(L.lendingOutcomeLines(supplyLogs, { deployment: D, holder: OTHER }, 0n)) ===
    JSON.stringify(['The receipt holds no Supply or Withdraw event from Aave’s Pool for this account.']));
  let sleeps = 0;
  // The receipt answers on the third read; until then the endpoint does not know the transaction (the lookup that
  // follows a null receipt answers null).
  const answers = [null, null, { blockNumber: '0x64', status: '0x1', logs: supplyLogs }];
  const receiptNode = async (method) => (method === 'eth_getTransactionReceipt' ? answers.shift() : method === 'eth_getTransactionByHash' ? null : undefined);
  // The pauses are stand-ins, so the three reads take no time of their own; the wait is given five seconds of real
  // time, not ten milliseconds, so that a busy machine cannot end it before the third read.
  const r = await L.waitForTransactionReceipt(receiptNode, '0x' + '11'.repeat(32), { pollMs: 1, timeoutMs: 5_000, sleep: async () => { sleeps += 1; } });
  check('waitForTransactionReceipt: polls until the receipt answers', r !== null && Array.isArray(r.logs) && sleeps === 2);
  const t = await L.waitForTransactionReceipt(async () => { throw new Error('down'); }, '0x' + '11'.repeat(32), { pollMs: 5, timeoutMs: 10, sleep: async () => {} });
  check('…a failed read is "not yet", and the wait ends with null at the limit', t === null);
  // A NULL receipt while the endpoint lists the transaction in block 100 (the wallet's inclusion rule,
  // src/wallet/inclusion.ts): included, but with no receipt there are no logs to describe, so the decision stays
  // what it was: the wait reads on for the receipt until the time is up and answers null (the screen's "No receipt
  // yet" line). The rule broken back to "a null receipt means not included" gives the same answer here by design, so
  // no mutant can tell the two apart in this caller; what is checked is that the wait goes on to the end and that a
  // receipt arriving meanwhile is still taken.
  {
    const H11 = '0x' + '11'.repeat(32);
    let reads = 0;
    const listedNode = async (method) => {
      if (method === 'eth_getTransactionReceipt') { reads += 1; return null; }
      if (method === 'eth_getTransactionByHash') return { blockNumber: '0x64' };
      return undefined;
    };
    // Seconds with a stand-in pause, not milliseconds: the wait counts the larger of the time paused and the real
    // time gone by, so with a wait of 9 ms a busy machine could end it before the fourth read.
    const listed = await L.waitForTransactionReceipt(listedNode, H11, { pollMs: 3_000, timeoutMs: 9_000, sleep: async () => {} });
    check('waitForTransactionReceipt: a NULL receipt but listed in block 100 → null (no logs to describe) after reading to the end of the wait (4 reads in 9 s, 3 s apart, the pauses stand-ins)', listed === null && reads === 4);
    let n = 0;
    const later = await L.waitForTransactionReceipt(async (method) => {
      if (method === 'eth_getTransactionReceipt') return (n += 1) < 3 ? null : { blockNumber: '0x64', status: '0x1', logs: supplyLogs };
      return method === 'eth_getTransactionByHash' ? { blockNumber: '0x64' } : undefined;
    }, H11, { pollMs: 3_000, timeoutMs: 9_000, sleep: async () => {} });
    check('…and a receipt that comes during the wait is returned, logs and all', later !== null && Array.isArray(later.logs) && later.logs.length === supplyLogs.length);
  }
  // What waitForTransactionReceipt asks of the wait (its options to waitForInclusion), each shown by behaviour with a
  // stand-in pause that records what it is asked, and each with a copy of lending.ts that passes another value and
  // fails the check named for it.
  {
    const H11 = '0x' + '11'.repeat(32);
    const counted = (receipt, lookup = () => null) => {
      const count = { receipt: 0, lookup: 0 };
      const node = async (method) => {
        if (method === 'eth_getTransactionReceipt') return receipt(count.receipt++);
        if (method === 'eth_getTransactionByHash') return lookup(count.lookup++);
        return undefined;
      };
      node.count = count;
      return node;
    };
    const pauses = () => {
      const asked = [];
      return { asked, pause: async (ms) => { asked.push(ms); } };
    };
    const RECEIPT_WAIT = {
      async 'waitForTransactionReceipt (options): its defaults are two minutes, one read every three seconds (never shown: 41 reads, 40 pauses of 3 s, then null)'(mod) {
        const n = counted(() => null);
        const p = pauses();
        return (await mod.waitForTransactionReceipt(n, H11, { sleep: p.pause })) === null && n.count.receipt === 41 && p.asked.length === 40 && p.asked.every((ms) => ms === 3_000);
      },
      async 'waitForTransactionReceipt (options): the caller\'s timeoutMs and pollMs are used (8 s, 2 s apart: 5 reads, 4 pauses of 2 s)'(mod) {
        const n = counted(() => null);
        const p = pauses();
        return (await mod.waitForTransactionReceipt(n, H11, { sleep: p.pause, timeoutMs: 8_000, pollMs: 2_000 })) === null && n.count.receipt === 5 && p.asked.length === 4 && p.asked.every((ms) => ms === 2_000);
      },
      async 'waitForTransactionReceipt (options): the caller\'s sleep is the pause used (40 ms, 20 ms apart: 2 pauses through it)'(mod) {
        const p = pauses();
        return (await mod.waitForTransactionReceipt(counted(() => null), H11, { sleep: p.pause, timeoutMs: 40, pollMs: 20 })) === null && p.asked.length === 2;
      },
      async 'waitForTransactionReceipt (options): a failed receipt read, and a failed lookup, are "not yet" and the wait goes on (the receipt at the third read is returned)'(mod) {
        const p = pauses();
        const n = counted((seen) => {
          if (seen === 0) throw new Error('receipt down');
          return seen === 1 ? null : { blockNumber: '0x64', status: '0x1', logs: supplyLogs };
        }, () => { throw new Error('lookup down'); });
        const got = await mod.waitForTransactionReceipt(n, H11, { sleep: p.pause, timeoutMs: 60_000 }).catch(() => 'threw');
        return got !== null && got !== 'threw' && Array.isArray(got.logs) && n.count.receipt === 3 && p.asked.length === 2;
      },
      async 'waitForTransactionReceipt (options): listed in a block with no receipt → it keeps reading for the receipt to the end (8 s, 4 s apart: 3 reads, 2 pauses), then null'(mod) {
        const n = counted(() => null, () => ({ blockNumber: '0x64' }));
        const p = pauses();
        return (await mod.waitForTransactionReceipt(n, H11, { sleep: p.pause, timeoutMs: 8_000, pollMs: 4_000 })) === null && n.count.receipt === 3 && p.asked.length === 2;
      },
    };
    for (const [name, rule] of Object.entries(RECEIPT_WAIT)) check(name, await rule(L));
    const RECEIPT_WAIT_MUTANTS = [
      ['a default of one minute', 'timeoutMs: options.timeoutMs ?? 120_000,\n    pollMs: options.pollMs ?? 3_000,\n    readErrors', 'timeoutMs: options.timeoutMs ?? 60_000,\n    pollMs: options.pollMs ?? 3_000,\n    readErrors', 'waitForTransactionReceipt (options): its defaults'],
      ['a default pause of four seconds', 'pollMs: options.pollMs ?? 3_000,\n    readErrors', 'pollMs: options.pollMs ?? 4_000,\n    readErrors', 'waitForTransactionReceipt (options): its defaults'],
      ['the caller\'s timeoutMs ignored', 'timeoutMs: options.timeoutMs ?? 120_000,\n    pollMs: options.pollMs ?? 3_000,\n    readErrors', 'timeoutMs: 120_000,\n    pollMs: options.pollMs ?? 3_000,\n    readErrors', 'waitForTransactionReceipt (options): the caller\'s timeoutMs'],
      ['the caller\'s pollMs ignored', 'pollMs: options.pollMs ?? 3_000,\n    readErrors', 'pollMs: 3_000,\n    readErrors', 'waitForTransactionReceipt (options): the caller\'s timeoutMs'],
      ['the caller\'s sleep not passed on (the real pause used)', '    ...(options.sleep ? { sleep: options.sleep } : {}),\n  });\n  return waited', '  });\n  return waited', 'waitForTransactionReceipt (options): the caller\'s sleep'],
      ['a failed read ending the wait (readErrors \'throw\')', "readErrors: 'retry',\n    withoutReceipt: 'wait-for-receipt',\n    ...(options.sleep ? { sleep: options.sleep } : {}),\n  });\n  return waited", "readErrors: 'throw',\n    withoutReceipt: 'wait-for-receipt',\n    ...(options.sleep ? { sleep: options.sleep } : {}),\n  });\n  return waited", 'waitForTransactionReceipt (options): a failed receipt read'],
      ['a failed receipt read ending the wait (readErrors \'lookup-retry\')', "readErrors: 'retry',\n    withoutReceipt: 'wait-for-receipt',\n    ...(options.sleep ? { sleep: options.sleep } : {}),\n  });\n  return waited", "readErrors: 'lookup-retry',\n    withoutReceipt: 'wait-for-receipt',\n    ...(options.sleep ? { sleep: options.sleep } : {}),\n  });\n  return waited", 'waitForTransactionReceipt (options): a failed receipt read'],
      ['an inclusion without a receipt answered at once (withoutReceipt \'return\')', "withoutReceipt: 'wait-for-receipt',\n    ...(options.sleep ? { sleep: options.sleep } : {}),\n  });\n  return waited", "withoutReceipt: 'return',\n    ...(options.sleep ? { sleep: options.sleep } : {}),\n  });\n  return waited", 'waitForTransactionReceipt (options): listed in a block'],
    ];
    for (const [label, from, to, prefix] of RECEIPT_WAIT_MUTANTS) {
      const [name, rule] = Object.entries(RECEIPT_WAIT).find(([n]) => n.startsWith(prefix));
      caught(`waitForTransactionReceipt with ${label}, by "${name}"`, !(await rule(await lendingMutant(from, to))));
    }
  }
}

// ---------------------------------------------------------------------------
console.log('check-lending: the screen, the route and the Home link (source pins)');
// ---------------------------------------------------------------------------
{
  const screen = read('src/screens/LendScreen.tsx');
  const views = read('src/screens/LendViews.tsx');
  const home = read('src/screens/HomeScreen.tsx');
  // The screen's parts (the route file, its views and the files under src/screens/lend/), read as one text where a
  // check asks only whether something is written somewhere in the screen.
  const LEND_PARTS = screenParts(appSource, 'Lend');
  const lendText = partsText(appSource, LEND_PARTS);
  check('the readiness gate card where refused', screen.includes("const gate = readinessGate('lending', caip2);") && screen.includes('<TestNetworksOnlyCard feature={gate.feature} hint={gate.hint} />'));
  // The regular account's and the smart account's calls, by behaviour, wherever the steps are written: the screen run
  // under Node (lend-trace.mjs, the table check-lend-flow.mjs holds to its record), its calls in order with their
  // arguments.
  const lendCalls = async (name, overlay = null) => {
    const trace = await runLendScenario(lendScenarios()[name], { overlay });
    const bad = trace.find((e) => e[0] === 'error');
    if (bad) throw new Error(`the scenario "${name}" did not run: ${JSON.stringify(bad)}`);
    return trace;
  };
  const callsNamed = (trace, names) => trace.filter((e) => e[0] === 'call' && names.includes(e[1])).map((e) => [e[1], ...e[2]]);
  const { OWNER: LEND_OWNER, SMART: LEND_SMART, USDC: LEND_USDC, POOL: LEND_POOL, NODE_URL: LEND_NODE, ARBITRUM_SEPOLIA: LEND_CHAIN } = LEND_WORLD;
  const regularProblem = async (overlay = null) => {
    const approved = await lendCalls('approve then supply: success, then Done', overlay);
    const steps = callsNamed(approved, ['callWithFailover', 'planLending', 'prepareLendingSend', 'waitForAllowance']);
    const planned = (trace, i) => trace[i]?.[0] === 'planLending' && trace[i][1] === `#node(${LEND_NODE})` && trace[i][2] === LEND_CHAIN && trace[i][3] === LEND_OWNER;
    const prepared = (trace, i) => trace[i]?.[0] === 'prepareLendingSend' && trace[i][1] === LEND_NODE && trace[i][2] === LEND_OWNER;
    const ok = steps.length === 7 && steps[0][0] === 'callWithFailover' && planned(steps, 1) && prepared(steps, 2) &&
      steps[3][0] === 'waitForAllowance' && steps[3][1] === LEND_USDC && steps[3][2] === LEND_OWNER && steps[3][3] === LEND_POOL &&
      steps[4][0] === 'callWithFailover' && planned(steps, 5) && prepared(steps, 6);
    if (!ok) return `the approval's run: ${JSON.stringify(steps).slice(0, 400)}`;
    const short = await lendCalls('approve: the allowance still short when quoted again', overlay);
    const refused = callsNamed(short, ['describeLendingError']);
    const phases = short.filter((e) => e[0] === 'set' && e[1] === 'phase').map((e) => e[2]);
    return refused.length === 1 && JSON.stringify(refused[0][1]) === JSON.stringify({ error: en['lend.approve.notInPlace'] }) && phases.at(-1) === 'approve' &&
      !callsNamed(short, ['spendingGateForQuote']).length
      ? '' : `still short: ${JSON.stringify(refused)} ${JSON.stringify(phases)}`;
  };
  const regular = await regularProblem();
  check('the regular account: planLending then prepareLendingSend for the account through callWithFailover; the approval waited for (USDC, the account, the Pool), then quoted again; an allowance still short is refused with its sentence (behaviour)',
    regular === '', regular);
  const smartProblem = async (overlay = null) => {
    const trace = await lendCalls('smart: success, sponsored', overlay);
    const steps = callsNamed(trace, ['planLending', 'prepareLendingAa', 'sendAa']);
    const plan = trace.filter((e) => e[0] === 'set' && e[1] === 'plan').at(-1)?.[2];
    const aaQuote = trace.filter((e) => e[0] === 'set' && e[1] === 'aaQuote').at(-1)?.[2];
    const good = steps.length === 3 && steps[0][0] === 'planLending' && steps[0][1] === '#bundleNode' && steps[0][2] === LEND_CHAIN && steps[0][3] === LEND_SMART &&
      steps[1][0] === 'prepareLendingAa' && /^#bundle\d+$/.test(steps[1][1]) && steps[1][2] === LEND_OWNER && steps[1][3] === plan && steps[1][4] === 'kernel-v3.3' && steps[1][5] === true &&
      steps[2][0] === 'sendAa' && steps[2][1] === steps[1][1] && steps[2][3] === aaQuote && JSON.stringify(steps[2][4]) === JSON.stringify({ kind: 'lending' });
    return good ? '' : JSON.stringify(steps).slice(0, 400);
  };
  const smart = await smartProblem();
  check('the smart account: the plan for the smart account, prepareLendingAa for the owner with the account kind and set-up, then sendAa of that session with kind "lending" (behaviour)',
    smart === '', smart);
  {
    // Mutants of the two behaviour checks above, in whichever part of the screen holds the code they change. A mutant
    // names the code as each way of writing the screen has it (the handlers in the route file, or the steps in
    // src/screens/lend/lend-flow.ts); the one way found exactly once in the screen's parts is changed.
    const mutantOf = (...ways) => {
      for (const [anchor, to] of ways) {
        const holding = LEND_PARTS.filter((f) => read(f).includes(anchor));
        if (holding.length !== 1) continue;
        const text = read(holding[0]);
        if (text.split(anchor).length === 2) return { [holding[0]]: text.replace(anchor, () => to) };
      }
      return null;
    };
    const m1 = mutantOf(
      ["if (step !== 'main') throw new LendingRefusal(t('lend.approve.notInPlace'));", "if (step !== 'main' && false) throw new LendingRefusal(t('lend.approve.notInPlace'));"],
      ["if (step !== 'main') return { kind: 'not-in-place' };", "if (step !== 'main' && false) return { kind: 'not-in-place' };"],
    );
    const f1 = m1 === null ? 'mutant not built' : await regularProblem(m1).catch((e) => `threw: ${e.message}`);
    check('MUTANT (an allowance still short after the approval accepted on the Lend screen) is caught (behaviour)', m1 !== null && f1 !== '' && !f1.startsWith('threw'), f1);
    const m2 = mutantOf(["sendAa(bundle, signer, aaQuote, { kind: 'lending' })", "sendAa(bundle, signer, aaQuote, { kind: 'other' } as never)"]);
    const f2 = m2 === null ? 'mutant not built' : await smartProblem(m2).catch((e) => `threw: ${e.message}`);
    check('MUTANT (the Lend smart-account operation submitted without the kind "lending") is caught (behaviour)', m2 !== null && f2 !== '' && !f2.startsWith('threw'), f2);
  }
  // The device prompts' titles, by behaviour (the screen run under Node), with the app in English: the approval's exact
  // amount for Aave's Pool, the action as the buttons name it, and the smart account's with "from your smart account".
  const LEND_PROMPT_SCENARIOS = ['approve: the prompt refused', 'regular: the prompt refused', 'smart: the prompt refused'];
  const lendPromptsAsked = async (overlay = null) => {
    const out = [];
    for (const name of LEND_PROMPT_SCENARIOS) out.push(callsNamed(await lendCalls(name, overlay), ['requireLocalAuth']).map((c) => c[1]));
    return out;
  };
  const ENGLISH_PROMPTS = [['Approve exactly 1.234567 USDC for Aave’s Pool'], ['Withdraw 0.500001 USDC from Aave'], ['Supply 1.234567 USDC to Aave from your smart account']];
  const englishPrompts = await lendPromptsAsked();
  check('the device prompts in English: the approval\'s exact amount for Aave\'s Pool, the action, the smart account\'s with "from your smart account" (behaviour)',
    JSON.stringify(englishPrompts) === JSON.stringify(ENGLISH_PROMPTS),
    JSON.stringify(englishPrompts));
  // In Spanish: the app's language is switched to Spanish just before the last step (the tap that asks for the prompt),
  // so the buttons are still found by their English titles and the prompt is asked in the app's language. The drafts of
  // the table: the approval's entry, the action's label, and the smart account's entry around the label.
  const lendPromptsAskedInSpanish = async (overlay = null) => {
    const all = lendScenarios();
    const out = [];
    for (const name of LEND_PROMPT_SCENARIOS) {
      const scenario = all[name];
      let views = 0;
      let trace;
      try {
        trace = await runLendScenario(scenario, { overlay, onView: () => { views += 1; if (views === scenario.steps.length) setActiveLanguage('es'); } });
      } finally {
        setActiveLanguage('en');
      }
      const bad = trace.find((e) => e[0] === 'error');
      if (bad) throw new Error(`the scenario "${name}" did not run: ${JSON.stringify(bad)}`);
      out.push(callsNamed(trace, ['requireLocalAuth']).map((c) => c[1]));
    }
    return out;
  };
  const SPANISH_PROMPTS = [['Aprobar exactamente 1.234567 USDC para el Pool de Aave'], ['Retirar 0.500001 USDC de Aave'], ['Depositar 1.234567 USDC en Aave desde tu cuenta inteligente']];
  const spanishPrompts = await lendPromptsAskedInSpanish();
  check('the device prompts follow the app\'s language: in Spanish, the drafts of the approval\'s entry, the action\'s label, and the smart account\'s entry (behaviour)',
    JSON.stringify(spanishPrompts) === JSON.stringify(SPANISH_PROMPTS), JSON.stringify(spanishPrompts));
  {
    // Mutants of the two prompt checks above, each a copy of the flow's hook in memory: every anchor found exactly once.
    const HOOK = 'src/screens/lend/useLendFlow.ts';
    const hookMutant = (pairs) => {
      let text = read(HOOK);
      for (const [from, to] of pairs) {
        if (text.split(from).length !== 2) return null;
        text = text.replace(from, () => to);
      }
      return { [HOOK]: text };
    };
    const APPROVE_VALUES = "'lend.prompt.approve', { amount: formatLending(approval.amount, deployment), symbol: approval.symbol })";
    const WITH_ENGLISH_IMPORTS = [["import { t, tx } from '../../i18n/index';", "import { t, tx, translateIn } from '../../i18n/index';"], ['  lendingActionLabel,\n', '  lendingActionLabel,\n  lendingActionTitle,\n']];
    const promptMutant = async (what, pairs, inSpanish) => {
      const overlay = hookMutant(pairs);
      const got = overlay === null ? 'mutant not built' : await (inSpanish ? lendPromptsAskedInSpanish(overlay) : lendPromptsAsked(overlay)).then((p) => JSON.stringify(p), (e) => `threw: ${e.message}`);
      const want = JSON.stringify(inSpanish ? SPANISH_PROMPTS : ENGLISH_PROMPTS);
      check(`MUTANT (${what}) is caught by the ${inSpanish ? 'Spanish' : 'English'} prompts (behaviour)`, overlay !== null && got !== want && !got.startsWith('threw'), got);
    };
    await promptMutant("the approval's prompt asked of the English table again", [...WITH_ENGLISH_IMPORTS, [`t(${APPROVE_VALUES}`, `translateIn('en', ${APPROVE_VALUES}`]], true);
    await promptMutant("the regular account's prompt named by lendingActionTitle, the English reading", [...WITH_ENGLISH_IMPORTS, ['requireLocalAuth(lendingActionLabel(plan))', 'requireLocalAuth(lendingActionTitle(plan))']], true);
    await promptMutant("the smart account's prompt built around lendingActionTitle", [...WITH_ENGLISH_IMPORTS, ["t('prompt.lend.fromSmart', { action: lendingActionLabel(plan) })", "t('prompt.lend.fromSmart', { action: lendingActionTitle(plan) })"]], true);
    await promptMutant("the approval's prompt asked with another entry (the Approve button's)", [[APPROVE_VALUES, APPROVE_VALUES.replace("'lend.prompt.approve'", "'lend.approve.button'")]], false);
  }
  // Since pass p26-emu2 finding 7 the approve step has its own preview too: three previews (approve, confirm, smart-account confirm).
  check('the confirm: the preview, the risk card, the spending limits and the pre-flight gate on every confirm',
    (screen.match(/<BalanceChangePreview/g) ?? []).length === 3 && (screen.match(/<RiskWarnings/g) ?? []).length === 3 && (screen.match(/<SpendingPolicyNotice/g) ?? []).length === 2 &&
      screen.includes('disabled={!eoaQuote.simulation.ok}'));
  // Pass p26-emu2 finding 7: the approve step (regular account, step 1 of 2) previews the approval it sends, as the renewal's approval step does.
  const approveOk = (src) => {
    const view = src.slice(src.indexOf("if ((phase === 'approve' || phase === 'approving') && plan?.approval && eoaQuote)"), src.indexOf("if ((phase === 'confirm' || phase === 'sending') && plan && eoaQuote)"));
    return /<BalanceChangePreview\s+url=\{quotedUrl\}\s+request=\{\{ from: account\.address, to: eoaQuote\.to, value: eoaQuote\.amount, \.\.\.\(eoaQuote\.data \? \{ data: eoaQuote\.data \} : \{\}\) \}\}\s*\/>/.test(view) &&
      view.indexOf('<BalanceChangePreview') > view.indexOf("t('send.row.maxFeePaidIn'") && view.indexOf('<BalanceChangePreview') < view.indexOf('<RiskWarnings');
  };
  check('finding 7: the approve step shows the balance-change preview of the approval (from the account, to the token, its calldata), between the fee and the risk card', approveOk(screen));
  check('…mutant caught: the approve step without its preview', !approveOk(screen.replace(/\s*\{\/\* Pass p26-emu2 finding 7[^\n]*\n\s*<BalanceChangePreview\s+url=\{quotedUrl\}[\s\S]*?\/>/, '')));
  check('the success view: the explorer button gated on explorerTxBase, the note field for both paths',
    screen.includes("result?.explorerUrl && evmChain.explorerTxBase ?") && (screen.match(/<TransactionNoteField/g) ?? []).length === 2);
  // The receipt read of the success view, run from the screen's own source: onSend hands readOutcome a reader that
  // waits for the receipt of the transaction just sent, on the endpoint it was sent through; readOutcome shows "no
  // receipt yet" for a null answer and otherwise the lines of the receipt's logs. Both are read from the part of the
  // screen that defines readOutcome (the route file, or the hook under src/screens/lend/ that binds the steps).
  const SCREEN = partHolding(appSource, LEND_PARTS, 'const readOutcome = async (');
  const successView = async (q) => {
    const onSend = q.findFunction(SCREEN, 'onSend');
    const call = q.calls(onSend).find((c) => c.name === 'readOutcome');
    const readerText = call.node.arguments[1].getText();
    const asked = [];
    // eslint-disable-next-line no-new-func
    const reader = new Function('waitForTransactionReceipt', 'node', 'sent', `return (${readerText});`)(async (...args) => { asked.push(args); return { logs: ['L'] }; }, 'NODE', { txid: '0xabc' });
    await reader();
    // readOutcome carries TypeScript annotations: compiled to plain JavaScript before it is run.
    const readOutcome = ts.transpileModule(`const __readOutcome = ${q.findFunction(SCREEN, 'readOutcome').node.getText()};`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/^export \{\};?\s*$/m, '');
    const run = async (receipt) => {
      const outcomes = [];
      const linesFrom = [];
      // eslint-disable-next-line no-new-func
      const fn = new Function('setOutcome', 'readLendingPosition', 'lendingOutcomeLines', 'receiptLogsOf', `${readOutcome}\nreturn __readOutcome;`)(
        (o) => outcomes.push(o),
        async () => ({ supplied: 5n }),
        (logs, plan, after) => { linesFrom.push({ logs, after }); return ['line']; },
        (r) => (r === null ? [] : r.logs),
      );
      await fn({ deployment: 'D', holder: 'H' }, async () => receipt, () => 'NODE');
      return { outcomes, linesFrom };
    };
    const none = await run(null);
    const some = await run({ logs: ['L1'] });
    return asked.length === 1 && asked[0][0] === 'NODE' && asked[0][1] === '0xabc' &&
      none.outcomes.at(-1)?.state === 'timeout' && none.linesFrom.length === 0 &&
      some.outcomes.at(-1)?.state === 'done' && some.linesFrom.length === 1 && some.linesFrom[0].logs[0] === 'L1' && some.linesFrom[0].after === 5n;
  };
  check('the success view\'s receipt read: the receipt of the transaction just sent (on its endpoint) is waited for; no receipt → "no receipt yet"; a receipt → its logs described with the position read after it',
    await successView(appSource));
  const screenText = read(SCREEN);
  const mutatedView = async (from, to) => screenText.includes(from) && !(await successView(createSourceQuery({ overlay: { [SCREEN]: screenText.replace(from, to) } })));
  check('…mutant caught: the success view without the receipt read (the reader answers nothing)',
    await mutatedView('void readOutcome(plan, () => waitForTransactionReceipt(node, sent.txid), () => node);', 'void readOutcome(plan, async () => null, () => node);'));
  check('…mutant caught: the success view not describing the receipt\'s logs',
    await mutatedView('lendingOutcomeLines(receiptLogsOf(receipt), p, after)', 'lendingOutcomeLines([], p, after)'));
  check('Max fills the USDC held (exact), "Withdraw all" is a switch for a withdrawal', screen.includes('setAmountText(formatLending(position.walletBalance, deployment))') &&
    lendText.includes("action = { kind: 'withdraw', amount: 'all' };"));
  check('the intro and the honesty lines come first on the form (LendIntro) and name the single key, freeze, liquidity, interest, no borrowing, own account, audits',
    screen.includes('<LendIntro deployment={deployment} theme={theme} />') &&
      ['lend.intro', 'lend.honesty.market', 'lend.honesty.frozen', 'lend.honesty.liquidity', 'lend.honesty.interest', 'lend.honesty.noBorrow', 'lend.honesty.ownAccount', 'lend.honesty.audit'].every((id) => views.includes(`t('${id}'`)));
  check('the route Lend: navigation.ts, App.tsx', read('src/navigation.ts').includes('  Lend: undefined;') &&
    read('App.tsx').includes(`<Stack.Screen name="Lend" component={LendScreen} options={{ title: 'Lend (test networks)' }} />`));
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the Home link "Lend (Aave)" beside Staking, shown by lendingLinkShown', home.includes("lendingLinkShown(evmChain.caip2, activeAccount ?? null)") &&
    home.includes("cardLink('lend', 'Lend (Aave)', () => navigation.navigate('Lend'), 'Supplies test USDC to Aave on Arbitrum Sepolia, and withdraws it')") &&
    home.indexOf("cardLink('lend'") > home.indexOf("cardLink('staking'"));
  check('a watch-only account is refused the route by name', watchOnlyRouteRefusal('Lend')?.startsWith('Lending (Aave) is not available for a watch-only account'));
  check('the readiness gate in the module names the row (check-readiness scans it)', LENDING_SOURCE.includes("assertFeatureAllowed('lending', "));
}

// ---------------------------------------------------------------------------
console.log('check-lending: every sentence of the screen\'s block, in both tables');
// ---------------------------------------------------------------------------
{
  const ids = Object.keys(en).filter((id) => id.startsWith('lend.') || id === 'readiness.lending.title' || id === 'readiness.lending.reason');
  check(`the Lend block: ${ids.length} ids, each with a Spanish draft that differs from the English`, ids.length >= 80 && ids.every((id) => typeof es[id] === 'string' && es[id] !== en[id]));
  const sources = [read('src/wallet/lending.ts'), partsText(appSource, screenParts(appSource, 'Lend'))].join('\n');
  const unnamed = ids.filter((id) => !id.startsWith('readiness.') && !id.startsWith('lend.home.') && id !== 'lend.screenTitle' && !sources.includes(`'${id}'`));
  check('every lend.* id is used by the module or the screen (the Home link\'s two by their English, the title by App.tsx)', unnamed.length === 0, unnamed.join(', '));
  check('the Home link\'s English entries equal the literals Home passes', en['lend.home.link'] === 'Lend (Aave)' && en['lend.home.hint'] === 'Supplies test USDC to Aave on Arbitrum Sepolia, and withdraws it' && en['lend.screenTitle'] === 'Lend (test networks)');
  check('the honesty lines (exact English)',
    en['lend.honesty.frozen'] === 'A frozen reserve accepts no new supply but still allows withdrawals; a paused reserve allows neither.' &&
      en['lend.honesty.noBorrow'] === 'No borrowing is offered. Aave switches supplied USDC on as collateral automatically; with nothing borrowed, nothing can be liquidated.' &&
      en['lend.honesty.market'].startsWith('This is Aave’s {network} test market. One key administers it'));
}

// ---------------------------------------------------------------------------
console.log('check-lending: mutation checks (each mutant must be caught)');
// ---------------------------------------------------------------------------
{
  const plan = await L.planLending(lendNode(), ARB, DEV, supplyAction(100_000n));
  const tampered = { ...plan, calls: [plan.calls[0], { ...plan.calls[1], data: getBytes(pool.encodeFunctionData('supply', [D.asset.address, 100_000n, OTHER, 0])) }] };
  tampered.main = tampered.calls[1];

  const m1 = await lendingMutant('  checkBeforeQuote([plan.main], plan);\n', '');
  fetchNode = lendNode({ allowance: 100_000n });
  const r1 = await rejection(() => m1.prepareLendingSend(RPC_URL, DEV, tampered));
  caught('the check before the regular-account quote removed: a tampered supply is quoted', r1 === null);

  const m2 = await lendingMutant('  checkBeforeQuote(plan.calls, plan);\n', '');
  const b2 = arbBundle({ [balanceKey(D.asset.address, KERNEL_ACCOUNT_0)]: word(745_441n), [balanceKey(D.aToken.address, KERNEL_ACCOUNT_0)]: word(0n) });
  const kPlan = await L.planLending(b2.bundle.node, ARB, KERNEL_ACCOUNT_0, supplyAction(100_000n));
  const kTampered = { ...kPlan, calls: [kPlan.calls[0], { ...kPlan.calls[1], data: getBytes(pool.encodeFunctionData('supply', [D.asset.address, 100_000n, OTHER, 0])) }] };
  await rejection(() => m2.prepareLendingAa(b2.bundle, OWNER_0, kTampered, 'kernel-v3.3', true));
  caught('the check before the smart-account quote removed: a tampered batch reaches the bundler', b2.bundler.lastEstimated !== undefined);

  const m3 = await lendingMutant('    if (allowance < plan.approval.amount) {', '    if (false) {');
  fetchNode = lendNode({ allowance: 0n });
  caught('the approval skipped: the supply quoted with no allowance', (await m3.prepareLendingSend(RPC_URL, DEV, plan)).step === 'main');

  const m4 = await lendingMutant("  if (!isFeatureAllowed('lending', caip2)) return { ok: false, reason: 'readiness', text: readinessRefusal('lending') };\n", '');
  const o4 = m4.lendingOfferFor('eip155:1');
  caught('the readiness check removed from the offer: mainnet no longer gets the readiness sentence', o4.ok === false && o4.text !== readinessRefusal('lending'));

  const m5 = await lendingMutant("  if (accountType === 'kernel-7702') return t('lend.smart.refused7702');\n  if (accountType === 'simple')", "  if (accountType === 'simple')");
  const m5b = await lendingMutant("  if (!configured || accountType !== 'kernel-v3.3') return t('lend.smart.unavailable');", "  if (!configured) return t('lend.smart.unavailable');");
  caught('the EIP-7702 refusal removed: a 7702 owner no longer told to use the regular account',
    m5.lendingSmartAccountRefusal(ARB, 'kernel-7702', true) !== L.lendingSmartAccountRefusal(ARB, 'kernel-7702', true));
  caught('the Kernel v3.3 type test removed: any configured account type accepted', m5b.lendingSmartAccountRefusal(ARB, 'simple-x', true) === null);

  const m6 = await lendingMutant("  if (account.watchOnly) return t('lend.refusal.watchOnly');\n", '');
  caught('the watch-only refusal removed', m6.lendingAccountRefusal({ watchOnly: true }) === null && m6.lendingLinkShown(ARB, { watchOnly: true }));

  const m7 = await lendingMutant('  await assertEndpointChain(node, caip2);\n', '');
  caught('the chain-id check removed: another chain\'s endpoint is read', (await rejection(() => m7.readLendingView(lendNode({ chainIdHex: '0xaa36a7' }), ARB, DEV))) === null);

  const m8 = await lendingMutant('readLendingPosition(node, deployment, holder, { blockTag: state.block })', 'readLendingPosition(node, deployment, holder)');
  const n8 = lendNode();
  await m8.readLendingView(n8, ARB, DEV);
  caught('the position read at a later head instead of the reserve\'s block', n8.calls.filter((c) => c.method === 'eth_blockNumber').length === 2);

  const m9 = await lendingMutant('    if (s.onBehalfOf.toLowerCase() === me) lines.push(', '    if (s.onBehalfOf.toLowerCase() !== "") lines.push(');
  caught('the receipt not filtered to the holder: another account\'s supply claimed', m9.lendingOutcomeLines(FIXTURE.liveReceipts.supply.logs, { deployment: D, holder: OTHER }, 0n)[0].startsWith('Supplied'));

  const m10 = await lendingMutant("  if (aave) return { title: t('lend.error.aaveTitle')", "  if (false) return { title: t('lend.error.aaveTitle')");
  caught('Aave\'s errors no longer worded', m10.describeLendingError(new GasEstimateRevertError('execution reverted: 51', false, '51'), 'test ETH').title !== 'Aave refused this');

  const m11 = await lendingMutant("  return actionText(plan, (id, params) => translateIn('en', id, params));", '  return actionText(plan, t);');
  setActiveLanguage('es');
  const t11 = m11.lendingActionTitle(plan);
  setActiveLanguage('en');
  caught('lendingActionTitle made to follow the language (it reads the English table)', t11 !== 'Supply 0.1 USDC to Aave');

  const m12 = await lendingMutant('  const deployment = isBuiltInEvmChain(caip2) ? lendingDeploymentFor(caip2) : null;', '  const deployment = lendingDeploymentFor(\'eip155:421614\');');
  const o12 = m12.lendingOfferFor('eip155:11155111');
  caught('the offer not keyed on the network (Sepolia offered Arbitrum\'s market)', o12.ok === true);

  // -------------------------------------------------------------------------
  // Phase 27 item 2: the busy state while the checks before the device prompt
  // run (the guard with injected tasks, then the screen's source)
  // -------------------------------------------------------------------------
  {
    // Two taps in one frame: both calls are made before any await; only the first runs its task.
    const exercise = async (mod) => {
      const guard = mod.createPrePromptGuard();
      const seen = [];
      guard.subscribe(() => seen.push(guard.stage()));
      let release;
      const gate = new Promise((r) => { release = r; });
      let starts = 0;
      const task = async (step) => {
        starts += 1;
        await gate;
        step('final');
        await Promise.resolve();
      };
      const first = guard.run(task);
      const second = guard.run(task);
      const duringStage = guard.stage();
      const duringHeld = guard.held();
      release();
      const [firstResult, secondResult] = await Promise.all([first, second]);
      return { starts, duringStage, duringHeld, secondResult, firstResult, afterStage: guard.stage(), afterHeld: guard.held(), seen };
    };
    const r = await exercise(G);
    check('phase 27 item 2: two taps in one frame start ONE approval (the second run returns false and its task never starts)',
      r.starts === 1 && r.secondResult === false && r.firstResult === true);
    check('phase 27 item 2: the guard is held with stage "bundler" from the tap, moves to "final", and is back to "idle" when the handler returns',
      r.duringHeld === true && r.duringStage === 'bundler' && r.afterHeld === false && r.afterStage === 'idle' && r.seen.join(',') === 'bundler,final,idle');
    {
      const guard = G.createPrePromptGuard();
      let err = null;
      try {
        await guard.run(async () => { throw new Error('refused'); });
      } catch (e) {
        err = e;
      }
      const again = await guard.run(async () => {});
      check('phase 27 item 2: a handler that throws still releases the guard (stage "idle", a later tap runs) and the error is passed on',
        err?.message === 'refused' && guard.stage() === 'idle' && again === true);
    }
    check('phase 27 item 2: the busy line per stage (none when idle)',
      G.prePromptStageText('idle') === null &&
        G.prePromptStageText('bundler') === 'Checking the bundler’s gas estimate before asking you to approve. This can take up to about half a minute; nothing has been signed.' &&
        G.prePromptStageText('final') === 'Running the last checks, then waiting for your approval on this device; nothing has been signed.');

    const screen = read('src/screens/LendScreen.tsx');
    // The order by behaviour, wherever the smart-account step is written: the screen run under Node (lend-trace.mjs,
    // the table check-lend-flow.mjs holds to its record). After the press: the guard runs the handler, the bundler's
    // check, the guard's "final" stage, then the device prompt.
    const LEND_GUARDED_RUN = 'smart: success, sponsored';
    const lendGuardOrder = async (overlay = null) => {
      const trace = await runLendScenario(lendScenarios()[LEND_GUARDED_RUN], { overlay });
      if (trace.some((e) => e[0] === 'error')) return 'the scenario did not run';
      const pressed = trace.findIndex((e) => e[0] === 'press' && String(e[1]).endsWith('from smart account'));
      const events = trace.slice(pressed).filter((e) => e[0] === 'call').map((e) => (e[1] === 'step' ? `step:${e[2][0]}` : e[1]));
      const order = ['guard.run', 'checkAaQuoteBeforeApproval', 'step:final', 'requireLocalAuth'].map((n) => events.indexOf(n));
      return pressed > 0 && order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])) ? '' : JSON.stringify(events.slice(0, 12));
    };
    const lendOrder = await lendGuardOrder();
    check('phase 27 item 2: Lend\'s smart-account approval runs under the guard, the bundler check first, then "final", then the device prompt (the order by behaviour)',
      screen.includes('const prePrompt = usePrePromptGuard();') &&
        screen.includes('const onAaSend = () => void prePrompt.guard.run((step) => aaSendGuarded(step));') && lendOrder === '', lendOrder);
    {
      // Mutants of that order, in whichever part of the screen holds the code they change.
      const lendParts = screenParts(appSource, 'Lend');
      const mutated = async (anchor, to) => {
        const rel = partHolding(appSource, lendParts, anchor);
        const text = read(rel);
        return text.split(anchor).length === 2 ? lendGuardOrder({ [rel]: text.replace(anchor, () => to) }) : 'mutant not built';
      };
      for (const [what, anchor, to] of [
        ['the confirm calling the handler outside the guard', 'const onAaSend = () => void prePrompt.guard.run((step) => aaSendGuarded(step));', 'const onAaSend = () => void aaSendGuarded(() => {});'],
        ['"final" never set', "step('final');", 'void step;'],
        ['the bundler check dropped', 'await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);', 'await Promise.resolve();'],
      ]) {
        const found = await mutated(anchor, to);
        check(`MUTANT (${what}, on the Lend screen) is caught (behaviour)`, found !== '' && found !== 'mutant not built' && found !== 'the scenario did not run', found);
      }
    }
    check('phase 27 item 2: Lend\'s smart-account confirm disables Approve (and Back) while the guard runs and shows the busy line under it',
      screen.includes("onPress={onAaSend} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />") &&
        screen.includes("onPress={() => backToForm('')} disabled={prePrompt.stage !== 'idle'} />") &&
        !screen.includes('onPress={() => void onAaSend()}'));
    const note = read('src/components/PrePromptCheckNote.tsx');
    // Pass p27-emu2 finding 2 (TalkBack announced the line twice per check): one announcement per
    // distinct sentence on both platforms, no live region (the pin changed in place from the live-region form).
    check('phase 27 item 2 / pass p27-emu2 finding 2: the busy line is ONE accessible element, announced through createPrePromptAnnouncer on both platforms, with no live region and no other announcement path',
      note.includes('<View accessible accessibilityLabel={text}') && note.includes('useSyncExternalStore(guard.subscribe, guard.stage, guard.stage)') &&
        note.includes('createPrePromptAnnouncer((sentence) => AccessibilityInfo.announceForAccessibility(sentence)),') &&
        note.includes('    announce(text);\n  }, [announce, text]);') &&
        !/accessibilityLiveRegion|Platform\.OS/.test(note) && (note.match(/announceForAccessibility/g) ?? []).length === 2);
    {
      // The announcer: once per distinct sentence while it stays on screen; again after it went away.
      const run = (mod, shownSequence) => {
        const said = [];
        const announce = mod.createPrePromptAnnouncer((sentence) => said.push(sentence));
        for (const shown of shownSequence) announce(shown);
        return said;
      };
      const B = G.prePromptStageText('bundler');
      const F = G.prePromptStageText('final');
      // One check as the screens render it: idle, the tap ('bundler', drawn on several renders while the
      // estimate runs and the buttons disable), 'final', back to idle; then a second check.
      const sequence = [null, B, B, B, F, F, null, B, B, null];
      const said = run(G, sequence);
      check('pass p27-emu2 finding 2: one check is announced once per distinct sentence (bundler once, final once); a re-render with the same line says nothing',
        said.length === 3 && said[0] === B && said[1] === F && said[2] === B, JSON.stringify(said));
      check('pass p27-emu2 finding 2: the same sentence drawn again while it stays on screen is never announced a second time',
        run(G, [B, B, B, B]).length === 1 && run(G, [null, null]).length === 0);
      // A refusal during the bundler check (back to idle), then a second tap: the same sentence is a new check.
      const retry = [null, B, null, B];
      check('pass p27-emu2 finding 2: a check refused during "bundler" and tapped again is announced again (the line went away in between)',
        run(G, retry).length === 2);
      const m4 = await guardMutant('    if (shown === last) return;\n', '');
      caught('the same-sentence test removed: the line is announced on every render (the double announcement)', run(m4, sequence).length !== 3);
      const m5 = await guardMutant('      last = null;\n      return;', '      return;');
      caught('the sentence never forgotten: the next check after the line went away is not announced', run(m5, retry).length !== 2);
    }

    const m1 = await guardMutant('      if (holding) return false;\n', '');
    const r1 = await exercise(m1);
    caught('the second-tap test removed: two taps in one frame start two approvals', r1.starts === 2 || r1.secondResult !== false);
    const m2 = await guardMutant("        holding = false;\n        set('idle');", '        set(\'idle\');');
    const g2 = m2.createPrePromptGuard();
    await g2.run(async () => {});
    caught('the guard never released: a later tap after a refusal starts nothing', (await g2.run(async () => {})) === false);
    const m3 = await guardMutant("      holding = true;\n      set('bundler');", '      holding = true;');
    const r3 = await exercise(m3);
    caught('no busy stage at the tap: the line does not show while the bundler check runs', r3.duringStage !== 'bundler');
  }

  // -------------------------------------------------------------------------
  // Phase 29 item 1 (b) (pass p28-emu5 finding 2): the 'approved' stage. Once the
  // device prompt has returned with an approval, afterDeviceApproval moves the
  // guard to 'approved' and lets the current task end, so the line is drawn
  // before the handler sets its sending phase and signWith derives the key
  // (React Native draws only between tasks; pre-prompt-guard.ts explains).
  // -------------------------------------------------------------------------
  {
    const A = 'Approved. Preparing your signing key; this can take several seconds. Nothing has been signed yet.';
    check('phase 29 item 1 (b): the busy line of the "approved" stage', G.prePromptStageText('approved') === A);
    // A timer queued before the call must have run before afterDeviceApproval resolves (the task ended in between),
    // and the guard must already be at 'approved' while it waits.
    const exerciseApproved = async (mod) => {
      const guard = mod.createPrePromptGuard();
      const seen = [];
      guard.subscribe(() => seen.push(guard.stage()));
      const r = { stageDuringWait: null, timerRanFirst: null };
      await guard.run(async (step) => {
        step('final');
        let timerRan = false;
        setTimeout(() => { timerRan = true; }, 0);
        const waiting = mod.afterDeviceApproval(step);
        r.stageDuringWait = guard.stage();
        await waiting;
        r.timerRanFirst = timerRan;
      });
      return { ...r, seen: seen.join(',') };
    };
    const ra = await exerciseApproved(G);
    check('phase 29 item 1 (b): afterDeviceApproval moves the guard to "approved" at once and resolves only after the current task has ended (a timer queued before it has run); the guard is "idle" again when the handler returns',
      ra.stageDuringWait === 'approved' && ra.timerRanFirst === true && ra.seen === 'bundler,final,approved,idle', JSON.stringify(ra));
    {
      // After the handler has returned (the guard released), a late call moves nothing.
      const guard = G.createPrePromptGuard();
      let kept = null;
      await guard.run(async (step) => { kept = step; });
      await G.afterDeviceApproval(kept);
      check('phase 29 item 1 (b): a late afterDeviceApproval after the handler returned leaves the guard "idle"', guard.stage() === 'idle');
    }
    {
      // The announcer: bundler, final and approved are three distinct sentences, each announced once.
      const said = [];
      const announce = G.createPrePromptAnnouncer((sentence) => said.push(sentence));
      const B = G.prePromptStageText('bundler');
      const F = G.prePromptStageText('final');
      for (const shown of [null, B, B, F, F, A, A, A, null]) announce(shown);
      check('phase 29 item 1 (b): one approval is announced once per stage (bundler, final, approved); the "approved" line drawn again says nothing',
        said.length === 3 && said[0] === B && said[1] === F && said[2] === A, JSON.stringify(said));
    }
    const ma1 = await guardMutant("  step('approved');\n  await yieldToScreen();", '  await yieldToScreen();');
    const ra1 = await exerciseApproved(ma1);
    caught('the "approved" stage never set: the "final" line stays after the approval', ra1.stageDuringWait !== 'approved');
    const ma2 = await guardMutant('  return new Promise<void>((resolve) => setTimeout(resolve, 0));', '  return Promise.resolve();');
    const ra2 = await exerciseApproved(ma2);
    caught('the wait made a microtask: the task never ends, so the line is not drawn before the key derivation', ra2.timerRanFirst !== true);
    const ma3 = await guardMutant("  if (stage === 'approved') return t('aa.prePrompt.approved');\n", '');
    caught('no line for the "approved" stage', ma3.prePromptStageText('approved') !== A);

    // Every guarded device prompt: right after the approval check, afterDeviceApproval and nothing else before the
    // handler's own next step (the phase change that hides the confirm, or the WalletConnect hand-over).
    const GUARDED_PROMPTS = [
      // The Lend screen's smart-account confirm is checked by behaviour below, as the Staking screen's is.
      // The Bridge screen's smart-account confirm is checked by behaviour below too (its step is
      // bridge/bridge-flow.ts sendFromSmartAccount since slice 36-11).
      // The Swap screen's smart-account step: its 'signing' progress is what moves the screen to 'aa-sending'
      // (SWAP_PHASE_AFTER.smartSwap.signing; check-swap-flow.mjs checks that mapping by behaviour).
      ['src/screens/swap/swap-flow.ts', 'export async function swapFromSmartAccount(', 'await requireLocalAuth(', "progress({ kind: 'signing' });"],
      // The Staking screen's smart-account confirm is checked by behaviour below (stakingApprovedProblem), wherever
      // its step is written, and its call is counted over the screen's parts.
      // The Handle screen's smart-account confirm is checked by behaviour below, as the Staking and Lend screens' are.
      // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
      // The Send screen's device prompt is in its send step (send/send-flow.ts), which the screen's onSend calls.
      ['src/screens/send/send-flow.ts', 'export async function sendStep(', 'const auth = await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/GuardiansScreen.tsx', 'const onConfirm = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/InheritanceScreen.tsx', 'const onConfirm = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/OwnerRotationScreen.tsx', 'const onConfirm = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/PasskeyScreen.tsx', 'const onInstall = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/PasskeyScreen.tsx', 'const onRemove = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/SessionsScreen.tsx', 'const onInstall = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/SessionsScreen.tsx', 'const onSubInstall = async (step: PrePromptStep) => {', ": await requireLocalAuth(t('prompt.subscription.approve'));", "setSubSendStage('signing');"],
      ['src/screens/SessionsScreen.tsx', 'const onDcaInstall = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setSubSendStage('signing');"],
      ['src/screens/SessionsScreen.tsx', 'const onRevoke = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      ['src/screens/ApproveRecoveryScreen.tsx', 'const onSubmit = async (step: PrePromptStep) => {', 'await requireLocalAuth(', "setPhase('sending');"],
      // The Multisig screen's submission is checked by behaviour below (its prompt is in multisig/useMultisigFlow.ts).
      ['src/wallet/WalletConnectContext.tsx', "prePromptStep?.('final');\n      const dapp", 'const auth = await requireLocalAuth(promptTitle);', 'if (!controller.beginApproval(item.key)) return;'],
    ];
    const sitesOk = (readFile) => {
      const bad = [];
      for (const [file, from, auth, marker] of GUARDED_PROMPTS) {
        const src = readFile(file);
        const f = src.indexOf(from);
        const a = f < 0 ? -1 : src.indexOf(auth, f);
        const m = a < 0 ? -1 : src.indexOf(marker, a);
        const seg = m < 0 ? '' : src.slice(a, m);
        const call = file.endsWith('WalletConnectContext.tsx') ? 'await afterDeviceApproval(prePromptStep);' : 'await afterDeviceApproval(step);';
        const c = seg.indexOf(call);
        // Nothing but white space between the call and the handler's next step, and the call only once there.
        if (c < 0 || seg.slice(c + call.length).trim() !== '' || seg.indexOf('afterDeviceApproval', c + call.length) >= 0) bad.push(`${file}: ${from.slice(0, 40)}`);
      }
      return bad;
    };
    const readApp = (f) => read(f);
    const badSites = sitesOk(readApp);
    check('phase 29 item 1 (b): every guarded device prompt (13 sites in 9 files, and the Staking, Lend, Handle, Bridge and Multisig screens\' below) is followed by afterDeviceApproval right before the handler\'s next step',
      badSites.length === 0, badSites.join('; '));
    // The Staking, Lend, Handle and Bridge screens' smart-account confirms and the Multisig screen's submission, by
    // behaviour: each screen run under Node (staking-trace.mjs, lend-trace.mjs, handle-trace.mjs, bridge-trace.mjs and
    // multisig-trace.mjs, the tables check-staking-flow.mjs, check-lend-flow.mjs, check-handle-flow.mjs,
    // check-bridge-flow.mjs and check-multisig-flow.mjs hold to their records). Right after the device prompt comes
    // afterDeviceApproval with the guard's step, and right after it the phase change that hides the confirm
    // ('aa-sending', or 'sending' for the Multisig screen); nothing the run records (a call or a state set) comes between.
    const BY_BEHAVIOUR = [
      { screen: 'Staking', run: runStakingScenario, scenario: () => stakingScenarios()['smart: success, the receipt found, then the explorer and Done'] },
      { screen: 'Lend', run: runLendScenario, scenario: () => lendScenarios()['smart: success, the receipt found, then the explorer and Done'] },
      { screen: 'Handle', run: runHandleScenario, scenario: () => handleScenarios()['prepare (smart): one operation, then the wait'] },
      { screen: 'Bridge', run: runBridgeScenario, scenario: () => bridgeScenarios()['smart: test ETH, one operation, the receipt found, then Done'] },
      { screen: 'Multisig', run: runMultisigScenario, scenario: () => multisigScenarios()['submit: the confirm, approved, the receipt found, Back to the multisig'], phase: 'sending' },
    ];
    const approvedProblem = async ({ run, scenario, phase = 'aa-sending' }, overlay = null) => {
      const trace = (await run(scenario(), { overlay })).filter((e) => e[0] !== 'drawn');
      const bad = trace.find((e) => e[0] === 'error');
      if (bad) return `the scenario did not run: ${JSON.stringify(bad)}`;
      const prompt = trace.findIndex((e) => e[0] === 'call' && e[1] === 'requireLocalAuth');
      const next = trace.slice(prompt + 1, prompt + 3);
      const ok = prompt >= 0 && JSON.stringify(next) === JSON.stringify([['call', 'afterDeviceApproval', ['ƒ']], ['set', 'phase', phase]]) &&
        trace.filter((e) => e[0] === 'call' && e[1] === 'afterDeviceApproval').length === 1;
      return ok ? '' : `after the prompt: ${JSON.stringify(next)}`;
    };
    for (const entry of BY_BEHAVIOUR) {
      const problem = await approvedProblem(entry);
      const what = entry.screen === 'Multisig' ? 'Multisig submission' : `${entry.screen} smart-account confirm`;
      check(`phase 29 item 1 (b): the ${what}: the device prompt, then afterDeviceApproval, then the phase change (behaviour)`, problem === '', problem);
      const anchor = 'await afterDeviceApproval(step);';
      const rel = partHolding(appSource, screenParts(appSource, entry.screen), anchor);
      const text = read(rel);
      const found = text.split(anchor).length === 2 ? await approvedProblem(entry, { [rel]: text.replace(anchor, () => 'void step;') }) : 'mutant not built';
      check(`MUTANT (the "approved" stage removed from the ${what}) is caught (behaviour)`, found !== '' && !found.startsWith('the scenario did not run') && found !== 'mutant not built', found);
    }
    {
      // Completeness: each screen under the guard (except the off-line signing screen, which has no device prompt)
      // carries as many afterDeviceApproval calls as the table lists for it, so a new guarded prompt is noticed.
      // Folders too: a screen split into parts keeps them in src/screens/<name>/, and the steps of a screen's flow
      // kept apart from React (src/screens/<name>/*.ts, such as swap/swap-flow.ts) are counted as well.
      const screens = readdirSync(join(APP_ROOT, 'src/screens'), { recursive: true }).filter((n) => n.endsWith('.tsx')).sort().map((n) => `src/screens/${n}`);
      const flowFiles = readdirSync(join(APP_ROOT, 'src/screens'), { recursive: true }).filter((n) => n.endsWith('.ts')).sort().map((n) => `src/screens/${n}`);
      const guarded = screens.filter((f) => read(f).includes('usePrePromptGuard()') && !f.endsWith('ColdSignScreen.tsx'));
      // The Staking, Lend, Handle, Bridge and Multisig screens' parts are counted together, screen by screen: one call in all of a screen's parts
      // (its one guarded prompt, checked by behaviour above), wherever it is written.
      const byBehaviour = BY_BEHAVIOUR.map((e) => ({ screen: e.screen, parts: screenParts(appSource, e.screen) }));
      const files = [...guarded, ...flowFiles, 'src/wallet/WalletConnectContext.tsx'].filter((f) => !byBehaviour.some((b) => b.parts.includes(f)));
      const callsIn = (readFile, f) => (readFile(f).match(/await afterDeviceApproval\(/g) ?? []).length;
      const mismatchedWith = (readFile) => [
        ...files.filter((f) => callsIn(readFile, f) !== GUARDED_PROMPTS.filter(([file]) => file === f).length),
        ...byBehaviour.filter((b) => b.parts.reduce((n, f) => n + callsIn(readFile, f), 0) !== 1).map((b) => `the ${b.screen} screen's parts`),
      ];
      const mismatched = mismatchedWith(read);
      check('phase 29 item 1 (b): the table covers every screen under the guard (and the WalletConnect provider), call for call',
        // The Multisig screen's guard is called in its flow hook (multisig/useMultisigFlow.ts), not in its .tsx file.
        guarded.length === 12 && guarded.includes('src/screens/StakingScreen.tsx') && guarded.includes('src/screens/LendScreen.tsx') && flowFiles.includes('src/screens/swap/swap-flow.ts') &&
          mismatched.length === 0, mismatched.join(', '));
      check('MUTANT (a second guarded prompt in the Staking screen, not counted) is caught (source)',
        mismatchedWith((f) => (f === 'src/screens/StakingScreen.tsx' ? `${read(f)}\nawait afterDeviceApproval(step);\n` : read(f))).join() === 'the Staking screen\'s parts');
      check('MUTANT (a second guarded prompt in the Lend screen, not counted) is caught (source)',
        mismatchedWith((f) => (f === 'src/screens/LendScreen.tsx' ? `${read(f)}\nawait afterDeviceApproval(step);\n` : read(f))).join() === 'the Lend screen\'s parts');
      check('MUTANT (a second guarded prompt in the Swap flow, not in the table) is caught (source)',
        mismatchedWith((f) => (f === 'src/screens/swap/swap-flow.ts' ? `${read(f)}\nawait afterDeviceApproval(step);\n` : read(f))).join() === 'src/screens/swap/swap-flow.ts');
    }
    {
      // The passkey-signed paths: the platform passkey prompt runs inside sendPasskeyCalls, after the screen has
      // already set its sending phase, so the screen cannot observe that prompt returning and shows no stage for it.
      const passkey = read('src/screens/PasskeyScreen.tsx');
      const test = passkey.slice(passkey.indexOf('const onTest = async (step: PrePromptStep) => {'), passkey.indexOf('const onRemove'));
      // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
      // The branch is read in the one part of the Send screen that holds its start (the send step), and ends at the
      // device prompt in that same part.
      const SEND_PASSKEY_AT = "if (quote.kind === 'aa' && quote.passkey) {";
      const send = read(partHolding(appSource, screenParts(appSource, 'Send'), SEND_PASSKEY_AT));
      const passkeyAt = send.indexOf(SEND_PASSKEY_AT);
      const promptAt = passkeyAt < 0 ? -1 : send.indexOf('const auth = await requireLocalAuth(', passkeyAt);
      const branch = promptAt > passkeyAt ? send.slice(passkeyAt, promptAt) : '';
      check('phase 29 item 1 (b): the passkey-signed paths (Passkey test, Send with a passkey) claim no "approved" stage',
        test.length > 0 && branch.length > 0 && !test.includes('afterDeviceApproval') && !branch.includes('afterDeviceApproval') &&
          test.includes("setPhase('sending');") && branch.includes("setPhase('sending');"));
    }
    // Source mutants of the sweep (text replaced in memory, not counted with the module mutants above): the call
    // removed from one site, moved after the phase change at another, and removed from the WalletConnect provider.
    // (The Lend confirm's "approved" stage removed is caught by behaviour above.)
    // The Bridge confirm's, by behaviour since slice 36-11 (its step moved to bridge/bridge-flow.ts): the screen's
    // hook hands the step an "approved" stage that does nothing, in place of the guard's afterDeviceApproval.
    {
      const BRIDGE_HOOK = 'src/screens/bridge/useBridgeFlow.ts';
      const hookSrc = read(BRIDGE_HOOK);
      const from = '        requireLocalAuth,\n        afterDeviceApproval,\n';
      const found = hookSrc.split(from).length === 2
        ? await approvedProblem(BY_BEHAVIOUR.find((e) => e.screen === 'Bridge'), { [BRIDGE_HOOK]: hookSrc.replace(from, () => '        requireLocalAuth,\n        afterDeviceApproval: async () => undefined,\n') })
        : 'mutant not built';
      check(`MUTANT (${'the "approved" stage removed from the Bridge confirm'}) is caught (behaviour)`, found !== '' && !found.startsWith('the scenario did not run') && found !== 'mutant not built', found);
    }
    // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
    const sendSrc = read('src/screens/send/send-flow.ts');
    check(`MUTANT (${'the Send confirm\'s phase set before the "approved" line is drawn'}) is caught (source)`, sitesOk((f) => f === 'src/screens/send/send-flow.ts' ? sendSrc.replace("  if (quote.kind === 'aa') await afterDeviceApproval(step);\n  setPhase('sending');", "  setPhase('sending');\n  if (quote.kind === 'aa') await afterDeviceApproval(step);") : read(f)).length === 1);
    const swapFlowSrc = read('src/screens/swap/swap-flow.ts');
    check(`MUTANT (${'the Swap smart-account step that moves to "aa-sending" before the "approved" line is drawn'}) is caught (source)`, sitesOk((f) => f === 'src/screens/swap/swap-flow.ts' ? swapFlowSrc.replace("  await afterDeviceApproval(step);\n  progress({ kind: 'signing' });", "  progress({ kind: 'signing' });\n  await afterDeviceApproval(step);") : read(f)).length === 1);
    const wcSrc = read('src/wallet/WalletConnectContext.tsx');
    check(`MUTANT (${'the WalletConnect provider without the "approved" stage'}) is caught (source)`, sitesOk((f) => f === 'src/wallet/WalletConnectContext.tsx' ? wcSrc.replace('      if (prePromptStep) await afterDeviceApproval(prePromptStep);\n', '') : read(f)).length === 1);
  }
  fetchNode = null;
  check(`${mutantsCaught} of ${mutantCount} in-suite mutants caught`, mutantsCaught === mutantCount && mutantCount >= 14);
}

console.log(`\ncheck-lending: ${passed} passed, ${failed} failed (${mutantCount} mutants)`);
process.exit(failed === 0 ? 0 : 1);
