// Exercises the wallet handle's glue (src/wallet/handle.ts, phase 23 item 6,
// feature 75; docs/WALLET_HANDLES.md) entirely OFFLINE: the engine's own
// recording of Ethereum Sepolia answers at block 11991433 (captured
// read-only on 2026-10-25 and embedded in packages/chains-evm/test/
// ens-register.test.ts — read from there, not copied) for the quote, plus a
// fake node for everything that changes with time (the latest block, the
// commitment, the allowance, the name's state, the reverse record, the
// register pre-flight). Covered: the offer (mainnet refused by the readiness
// row, other test networks by the network sentence, watch-only and multisig
// accounts), the label refusals, the quote and the USDC shortfall, the plan
// equal to the engine's for a fixed owner and secret, the exact approval and
// the exact-zero revoke, the stored record (strict, wallet-scoped through
// the storage seam, the decoy profile's own copy), the resume path read from
// the chain, the readiness rule from the LATEST BLOCK with one slot of
// margin, the pre-flight before the prompt (a CommitmentTooNew answer is a
// wait), the secret never in a sentence, a source file or a log, the
// record-only sub-name in the live shape smart.shibawalletdemo.eth, the
// primary-name line and its cache, source pins on the screen, Home and
// Receive, and mutation checks.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-handle.mjs

import { ethers } from 'ethers';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ENS_V2_SEPOLIA,
  ENS_V2_SEPOLIA_USDC,
  ENS_REGISTER_ERROR_SELECTORS,
  ensOwnedResolverSalt,
  ensRegisterWindow,
  planEnsRegistration,
  planEnsRenewal,
  planEnsSubname,
  predictVerifiableProxyAddress,
  quoteEnsRenewal,
  toHex,
} from '@shiba-wallet/chains-evm';
import * as H from '../src/wallet/handle.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { readinessRefusal, featureReadiness } from '../src/config/readiness.ts';
import { multisigRouteRefusal, watchOnlyRouteRefusal, MULTISIG_ALLOWED_ROUTES, WATCH_ONLY_ALLOWED_ROUTES } from '../src/wallet/watch-only.ts';
import { STORE_KEYS, profileBoundStore, scopedStoreKey } from '../src/wallet/store-keys.ts';
import { simulationTransport, describeAssetChanges, ENS_NAME_TOKEN_PHRASE } from '../src/wallet/simulation.ts';
import { recordKindOfKey } from '../src/wallet/records-backup.ts';
import { check, failed, memoryStore, passed } from './harness.mjs';
import { inclusionMutants } from './inclusion-mutant.mjs';
import { appSource } from './source-query.mjs';
import { walletProviderText } from './wallet-provider-source.mjs';
import { partsText, screenParts } from './screen-parts.mjs';
import { WORLD_CONSTANTS as HANDLE_WORLD, runScenario as runHandleScenario, scenarios as handleScenarios } from './handle-trace.mjs';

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
const source = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');

// Mutation checks load a deliberately broken copy of src/wallet/handle.ts
// from a scratch directory (relative imports rewritten to the real files),
// the check-bridge.mjs pattern. The directory is removed on exit.
const MUTANT_DIR = join(HERE, `.mutants-handle-${process.pid}`);
let mutantCount = 0;
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
const HANDLE_SOURCE = source('src/wallet/handle.ts');
async function handleMutant(from, to) {
  if (!HANDLE_SOURCE.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
  const mutated = HANDLE_SOURCE.replace(from, to);
  const originalDir = join(APP_ROOT, 'src/wallet');
  const rewritten = mutated.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-handle.ts`);
  writeFileSync(file, rewritten);
  return import(pathToFileURL(file).href);
}
let mutantsCaught = 0;
function caught(name, wasCaught) {
  if (wasCaught) mutantsCaught += 1;
  check(`mutant caught: ${name}`, wasCaught);
}

// What the Wallet handle screen does is read from runs of the screen under Node (handle-trace.mjs, the table that
// check-handle-flow.mjs holds to its record), wherever its steps are written: the route file, its views or the files
// under src/screens/handle/ (the screen's parts). A check that asks only whether something is written somewhere in
// the screen reads the parts as one text.
const HANDLE_PARTS = screenParts(appSource, 'Handle');
const handleText = partsText(appSource, HANDLE_PARTS);
const HW = HANDLE_WORLD;
/** The transaction id of the n-th send of a run (handle-trace.mjs numbers them in order). */
const txOf = (n) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;
/** One scenario of handle-trace.mjs run, without its drawn views; `overlay` replaces the text of a part (a mutant). */
async function handleRun(name, overlay = null) {
  const scenario = handleScenarios()[name];
  if (!scenario) throw new Error(`no handle-trace scenario "${name}"`);
  const trace = (await runHandleScenario(scenario, { overlay })).filter((e) => e[0] !== 'drawn');
  const bad = trace.find((e) => e[0] === 'error');
  if (bad) throw new Error(`the scenario "${name}" did not run: ${JSON.stringify(bad)}`);
  return trace;
}
/** The calls of a trace named in `names`, each as [name, ...arguments]. */
const callsNamed = (trace, names) => trace.filter((e) => e[0] === 'call' && names.includes(e[1])).map((e) => [e[1], ...e[2]]);
/** The values a trace sets the state `name` to, in order. */
const setsOf = (trace, name) => trace.filter((e) => e[0] === 'set' && e[1] === name).map((e) => e[2]);
/** The trace after the n-th press of the button titled `title` (n from 1). */
const afterPress = (trace, title, n = 1) => {
  let seen = 0;
  const at = trace.findIndex((e) => e[0] === 'press' && e[1] === title && ++seen === n);
  return at < 0 ? [] : trace.slice(at + 1);
};
/** The anchors the main view scrolled to in a run (each onLayout names its anchor; handle-trace.mjs lays them out 100 apart). */
async function handleScrolls(name, overlay = null) {
  const layouts = [];
  const trace = await runHandleScenario(handleScenarios()[name], {
    overlay,
    onView: (els) => layouts.push(els.filter((e) => typeof e.props?.onLayout === 'function').map((e) => /onAnchorLayout\(\s*['"]([a-z]+)['"]/.exec(String(e.props.onLayout))?.[1] ?? '?')),
  });
  const out = [];
  let k = -1;
  for (const e of trace) {
    if (e[0] === 'view') k += 1;
    if (e[0] === 'call' && e[1] === 'scrollTo') out.push(layouts[k]?.[(e[2][0].y + 8) / 100 - 1] ?? `y=${e[2][0].y}`);
  }
  return out;
}
/**
 * A mutant of the screen's code: each way names the code as one way of writing the screen has it ([anchor, the text
 * in its place]); the first way found exactly once in exactly one part is used. Null when none is (not built).
 */
const handleScreenMutant = (...ways) => {
  for (const [anchor, to] of ways) {
    const holding = HANDLE_PARTS.filter((f) => source(f).includes(anchor));
    if (holding.length !== 1) continue;
    const text = source(holding[0]);
    if (text.split(anchor).length === 2) return { [holding[0]]: text.replace(anchor, () => to) };
  }
  return null;
};
/** Runs a behaviour check (`problem`, '' when it holds) against a mutant; caught when it then names a problem. */
async function caughtByBehaviour(label, problem, ...ways) {
  const overlay = handleScreenMutant(...ways);
  const found = overlay === null ? 'mutant not built' : await problem(overlay).catch((e) => `threw: ${e.message}`);
  caught(`${label} (behaviour): ${found.slice(0, 160)}`, overlay !== null && found !== '' && !found.startsWith('threw'));
}

// ---------------------------------------------------------------------------
// The engine's recording (Sepolia, block 11991433), read from its test file
// ---------------------------------------------------------------------------

const TEST_SOURCE = readFileSync(join(APP_ROOT, '../packages/chains-evm/test/ens-register.test.ts'), 'utf8');
const literal = /JSON\.parse\(\s*'((?:[^'\\]|\\.)*)',\s*\)/.exec(TEST_SOURCE);
if (!literal) throw new Error('The engine test recording was not found in ens-register.test.ts');
const RECORDING = JSON.parse(literal[1].replace(/\\(.)/g, '$1'));
check('the engine test recording loads (Sepolia answers at block 0xb6f989)', Object.keys(RECORDING).length >= 20 && RECORDING['eth_chainId []'].result === '0xaa36a7');

const DEV = '0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C';
const DEV_RESOLVER = '0x599AE46486BC988C5bA9b98CdB1f7cF167dD6059';
const DEV_KERNEL = '0xc995E49acA5C888F4FF1E50E8467E9fFc31CC5AC';
const LABEL = 'shibawallet-fixture';
const FEE = 613_701n;
const SECRET = new Uint8Array(32).fill(0x5a);
const fixedRandom = (n) => SECRET.slice(0, n);
const coder = ethers.AbiCoder.defaultAbiCoder();
const sel = (sig) => ethers.id(sig).slice(0, 10);
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const SEL = {
  balanceOf: sel('balanceOf(address)'),
  allowance: sel('allowance(address,address)'),
  commitmentAt: sel('commitmentAt(bytes32)'),
  getState: sel('getState(uint256)'),
  isAvailable: sel('isAvailable(string)'),
  register: sel('register(string,address,bytes32,address,address,uint64,address,bytes32)'),
  reverse: sel('reverse(bytes,uint256)'),
  verifyContract: sel('verifyContract(address)'),
  hasRootRoles: sel('hasRootRoles(uint256,address)'),
};

/**
 * A fake Sepolia node: the recording for the quote, the state below for
 * everything that moves. `state.now` is the latest block's time.
 */
function fakeNode(over = {}) {
  const state = {
    chainId: '0xaa36a7',
    now: 0x6ade10c4n,
    number: 0xb6f989n,
    usdc: 20_000_000n,
    allowance: 0n,
    commitTime: 0n,
    code: {},
    receipts: {},
    txs: {}, // eth_getTransactionByHash answers by hash (null when absent)
    nameState: null, // { status, owner }
    reverse: null, // name string
    registerRevert: null, // revert data or null
    resolverDeployed: false,
    ...over,
  };
  const calls = [];
  const transport = async (method, params) => {
    calls.push(method === 'eth_call' ? `eth_call ${params[0].data.slice(0, 10)}` : method);
    if (method === 'eth_chainId') return state.chainId;
    if (method === 'eth_getBlockByNumber') return { number: '0x' + state.number.toString(16), timestamp: '0x' + state.now.toString(16) };
    if (method === 'eth_getCode') {
      const key = `eth_getCode ${JSON.stringify(params)}`;
      if (state.code[params[0].toLowerCase()] !== undefined) return state.code[params[0].toLowerCase()];
      if (RECORDING[key]) return RECORDING[key].result;
      return '0x';
    }
    if (method === 'eth_getTransactionReceipt') return state.receipts[params[0]] ?? null;
    if (method === 'eth_getTransactionByHash') return state.txs[params[0]] ?? null;
    if (method !== 'eth_call') throw new Error(`fake node: unexpected ${method}`);
    const { to, data } = params[0];
    const s = data.slice(0, 10);
    if (s === SEL.balanceOf && same(to, ENS_V2_SEPOLIA_USDC.address)) return word(state.usdc);
    if (s === SEL.allowance && same(to, ENS_V2_SEPOLIA_USDC.address)) return word(state.allowance);
    if (s === SEL.commitmentAt) return word(state.commitTime);
    if (s === SEL.getState && state.nameState) {
      const ns = state.nameState;
      return coder.encode(['uint256', 'uint256', 'address', 'uint256', 'uint256'], [ns.status, ns.expiry ?? 1_800_000_000n, ns.owner ?? ethers.ZeroAddress, 1n, 1n]);
    }
    if (s === SEL.isAvailable && state.available !== undefined) return word(state.available ? 1n : 0n);
    if (s === SEL.register) {
      if (state.registerRevert) {
        const err = new Error('RPC error 3: execution reverted (eth_call)');
        err.data = state.registerRevert;
        throw err;
      }
      return word(1n);
    }
    if (s === SEL.reverse) return coder.encode(['string', 'address', 'address'], [state.reverse ?? '', ethers.ZeroAddress, ENS_V2_SEPOLIA.reverseMirrorResolver]);
    if (s === SEL.verifyContract) return state.resolverDeployed ? word(BigInt(ENS_V2_SEPOLIA.permissionedResolverImpl)) : word(0n);
    if (s === SEL.hasRootRoles) return word(state.resolverDeployed ? 1n : 0n);
    const key = `eth_call ${JSON.stringify(params)}`;
    if (RECORDING[key]) {
      const hit = RECORDING[key];
      if (hit.error) {
        const e = new Error(hit.error.message);
        if (hit.error.data) e.data = hit.error.data;
        throw e;
      }
      return hit.result;
    }
    throw new Error(`fake node: no answer for ${key.slice(0, 160)}`);
  };
  transport.calls = calls;
  transport.state = state;
  return transport;
}

// ---------------------------------------------------------------------------
console.log('check-handle: where handles are offered, and for whom');
// ---------------------------------------------------------------------------
{
  const main = H.handleOfferFor('eip155:1');
  check('mainnet: refused by the readiness row, with its sentence (readinessRefusal)', !main.ok && main.reason === 'readiness' && main.text === readinessRefusal('wallet-handle'));
  const base = H.handleOfferFor('eip155:84532');
  check('Base Sepolia (a test network the readiness row allows): refused by the network sentence, naming it',
    !base.ok && base.reason === 'network' && base.text === en['handle.refusal.network'].replace('{network}', 'Base Sepolia'), JSON.stringify(base));
  check('Hoodi and OP Sepolia: refused the same way', !H.handleOfferFor('eip155:560048').ok && !H.handleOfferFor('eip155:11155420').ok);
  check('Ethereum Sepolia: offered', H.handleOfferFor('eip155:11155111').ok === true);
  check('the row is testnet-only and enforced', featureReadiness('wallet-handle').status === 'testnet-only' && featureReadiness('wallet-handle').enforced === true);
  check('Home link: Sepolia with a phrase or imported account only',
    H.handleLinkShown('eip155:11155111', { watchOnly: false, multisig: false }) &&
      !H.handleLinkShown('eip155:1', { watchOnly: false }) && !H.handleLinkShown('eip155:84532', { watchOnly: false }) &&
      !H.handleLinkShown('eip155:11155111', { watchOnly: true }) && !H.handleLinkShown('eip155:11155111', { watchOnly: false, multisig: true }));
  check('watch-only and multisig refusals (exact)',
    H.handleAccountRefusal({ watchOnly: true }) === en['handle.refusal.watchOnly'] && H.handleAccountRefusal({ watchOnly: false, multisig: true }) === en['handle.refusal.multisig']);
  check('the route gate refuses Handle for a watch-only and a multisig account, by name',
    !WATCH_ONLY_ALLOWED_ROUTES.includes('Handle') && !MULTISIG_ALLOWED_ROUTES.includes('Handle') &&
      /^Wallet handles \(ENS names\) is not available for a watch-only account/.test(watchOnlyRouteRefusal('Handle')) &&
      /^Wallet handles \(ENS names\) is not available for a multi-signature account/.test(multisigRouteRefusal('Handle')));
  check('the smart account as owner: Kernel v3.3 set up on this network only (not 7702, SimpleAccount, multisig, or unconfigured)',
    H.smartOwnerRefusal('kernel-v3.3', true) === null && H.smartOwnerRefusal('kernel-7702', true) === en['handle.owner.smartUnavailable'] &&
      H.smartOwnerRefusal('simple-account', true) !== null && H.smartOwnerRefusal('kernel-multisig', true) !== null && H.smartOwnerRefusal('kernel-v3.3', false) !== null);
}

// ---------------------------------------------------------------------------
console.log('check-handle: the label refusals (the engine rule, as sentences)');
// ---------------------------------------------------------------------------
{
  const cases = [
    ['', 'handle.label.empty'],
    ['  ', 'handle.label.empty'],
    ['ab', null, en['handle.label.tooShort'].replace('{min}', '3')],
    ['ab.eth', null, en['handle.label.tooShort'].replace('{min}', '3')],
    ['alice.com', 'handle.label.notEth'],
    ['a.b.eth', 'handle.label.notSecondLevel'],
    ['ålice', 'handle.label.notAscii'],
    ['ali ce', 'handle.label.notAscii'],
    ['ab--c', 'handle.label.labelExtension'],
    ['a'.repeat(300), 'handle.label.tooLong'],
  ];
  const bad = cases.filter(([input, id, text]) => {
    const r = H.checkHandleLabel(input);
    return r.ok || r.text !== (text ?? en[id]);
  });
  check(`every refusal is its sentence (${cases.length} inputs)`, bad.length === 0, bad.map((c) => JSON.stringify(H.checkHandleLabel(c[0]))).join('; '));
  const ok = H.checkHandleLabel('  ShibaWalletDemo.ETH ');
  check('"ShibaWalletDemo.ETH" → shibawalletdemo / shibawalletdemo.eth', ok.ok && ok.label === 'shibawalletdemo' && ok.name === 'shibawalletdemo.eth');
  check('sub-label: "smart" ok; "a.b" and "" refused with the sentence',
    H.checkHandleSubLabel('smart').ok && H.checkHandleSubLabel('a.b').text === en['handle.sub.invalid'] && H.checkHandleSubLabel('').text === en['handle.sub.invalid']);
}

// ---------------------------------------------------------------------------
console.log('check-handle: the quote, the plan equal to the engine’s, the exact approval');
// ---------------------------------------------------------------------------
let RECORD;
let QUOTED;
{
  const node = fakeNode();
  QUOTED = await H.quoteHandle(node, { label: LABEL, owner: DEV, ownerLabel: 'Account 1 ' + DEV });
  check('quote: the recorded fee 613,701 base units = 0.613701 USDC for 28 days; resolver not deployed at the conventional address',
    QUOTED.quote.total === FEE && H.formatUsdc(QUOTED.quote.total) === '0.613701' && QUOTED.quote.duration === 2_419_200n &&
      QUOTED.resolver.deployed === false && QUOTED.resolver.address === DEV_RESOLVER && QUOTED.usdcBalance === 20_000_000n);
  check('the term is the registrar minimum, 28 days, grace 28 days', H.HANDLE_DURATION_DAYS === 28 && H.HANDLE_GRACE_DAYS === 28);

  const { plan, record } = H.newHandlePlan({ quoted: QUOTED, signer: DEV, ownerKind: 'regular', createdAt: 1_793_000_000_000, random: fixedRandom });
  const engine = planEnsRegistration({ quote: QUOTED.quote, resolver: QUOTED.resolver, secret: SECRET, setReverse: true });
  const callsHex = (calls) => calls.map((c) => `${c.to}|${c.value}|${toHex(c.data)}`).join(',');
  check('the plan equals the engine’s planEnsRegistration for the fixed owner and secret (both steps, byte for byte)',
    callsHex(plan.prepare.calls) === callsHex(engine.prepare.calls) && callsHex(plan.register.calls) === callsHex(engine.register.calls) && plan.commitment === engine.commitment);
  check('the plan always sets the reverse record (setName in the register step)', plan.setsReverse === true && plan.register.calls.length === 2 && same(plan.register.calls[1].to, ENS_V2_SEPOLIA.v1ReverseRegistrar));
  const approve = new ethers.Interface(['function approve(address,uint256)']).decodeFunctionData('approve', toHex(plan.prepare.calls[1].data));
  check('the approval is EXACTLY the fee to the ENS registrar, on Circle’s USDC, value 0',
    same(plan.prepare.calls[1].to, ENS_V2_SEPOLIA_USDC.address) && same(approve[0], ENS_V2_SEPOLIA.ethRegistrar) && approve[1] === FEE && plan.prepare.calls[1].value === 0n);
  const revoke = H.revokeRegistrarApprovalCall();
  const revoked = new ethers.Interface(['function approve(address,uint256)']).decodeFunctionData('approve', toHex(revoke.data));
  check('the revoke is an approval of EXACTLY 0 to the ENS registrar on USDC', same(revoke.to, ENS_V2_SEPOLIA_USDC.address) && same(revoked[0], ENS_V2_SEPOLIA.ethRegistrar) && revoked[1] === 0n && revoke.value === 0n);
  check('the record: regular owner = signer, the fee, the commitment, no setAddress hash yet',
    record.owner === DEV && record.signer === DEV && record.total === '613701' && record.duration === '2419200' && record.commitment === plan.commitment &&
      record.deploysResolver === true && record.recordTx === null && record.secret === toHex(SECRET));
  const rebuilt = H.planFromPending(record);
  check('planFromPending rebuilds exactly the same calls and commitment from the stored record (the resume path)',
    callsHex(rebuilt.prepare.calls) === callsHex(plan.prepare.calls) && callsHex(rebuilt.register.calls) === callsHex(plan.register.calls) && rebuilt.commitment === plan.commitment);
  const fresh = H.newHandlePlan({ quoted: QUOTED, signer: DEV, ownerKind: 'regular' });
  check('without an injected generator every plan gets a fresh secret (and so another commitment)', fresh.record.secret !== record.secret && fresh.record.commitment !== record.commitment);
  RECORD = record;

  const poor = await rejection(() => H.quoteHandle(fakeNode({ usdc: 500_000n }), { label: LABEL, owner: DEV, ownerLabel: 'Account 1' }));
  check('USDC below the fee: refused with the exact figures (fee, held, short), nothing sent',
    poor instanceof H.HandleRefusal && poor.message === 'Not enough USDC: the registration fee is 0.613701 USDC and Account 1 holds 0.5 USDC (0.113701 USDC short). Nothing was sent.', poor?.message);
  const taken = await rejection(() => H.quoteHandle(fakeNode({ available: false }), { label: LABEL, owner: DEV, ownerLabel: 'x' }));
  check('a taken name: the engine refuses (unavailable) and the screen says so',
    taken?.reason === 'unavailable' && H.describeHandleError(taken, 'shibawallet-fixture.eth') === en['handle.refusal.taken'].replace('{name}', 'shibawallet-fixture.eth'));
  const premiumKey = Object.keys(RECORDING).find((k) => k.includes('0x61907b12') && k.includes('24ea00') && k.includes('736869626177616c6c65742d66697874757265'));
  const premiumNode = fakeNode();
  const savedPrice = RECORDING[premiumKey];
  RECORDING[premiumKey] = { result: word(FEE) + word(5n).slice(2) };
  const premium = await rejection(() => H.quoteHandle(premiumNode, { label: LABEL, owner: DEV, ownerLabel: 'x' }));
  RECORDING[premiumKey] = savedPrice;
  check('a name with a premium: the engine refuses and the screen says so', premium?.reason === 'premium' && H.describeHandleError(premium, 'x.eth') === en['handle.refusal.premium'].replace('{name}', 'x.eth'));
  const wrong = await rejection(() => H.quoteHandle(fakeNode({ chainId: '0x14a34' }), { label: LABEL, owner: DEV, ownerLabel: 'x' }));
  check('an endpoint on another chain: refused (wrong-chain) with the technical detail', wrong?.reason === 'wrong-chain' && H.describeHandleError(wrong).startsWith('The network endpoint does not serve Ethereum Sepolia'));
}

// ---------------------------------------------------------------------------
console.log('check-handle: the stored record (one wallet-scoped key, strict)');
// ---------------------------------------------------------------------------
{
  check('the key is declared wallet-scoped in the storage seam, AsyncStorage-backed',
    H.HANDLE_PENDING_KEY === 'shiba-wallet.handle-pending.v1' && STORE_KEYS.handlePending.scope === 'wallet' && STORE_KEYS.handlePending.backing === 'async-storage');
  const store = memoryStore();
  await H.savePendingHandle(store, RECORD);
  const loaded = await H.loadPendingHandles(store);
  check('save → load round-trips the record exactly', !loaded.damaged && loaded.records.length === 1 && JSON.stringify(loaded.records[0]) === JSON.stringify(RECORD));
  check('pendingFor finds it by signer (any case), and not for another account',
    H.pendingFor(loaded, DEV.toLowerCase())?.name === 'shibawallet-fixture.eth' && H.pendingFor(loaded, DEV_KERNEL) === null);
  check('the stored document is only under the declared key', [...store.map.keys()].join() === 'shiba-wallet.handle-pending.v1');
  const decoy = memoryStore();
  await H.savePendingHandle(profileBoundStore(decoy, { id: 'decoy', keyPrefix: 'w2' }), RECORD);
  check('the decoy profile keeps its own copy under its prefix (scopedStoreKey)',
    [...decoy.map.keys()].join() === scopedStoreKey('shiba-wallet.handle-pending.v1', { id: 'decoy', keyPrefix: 'w2' }) &&
      [...decoy.map.keys()][0].startsWith('shiba-wallet.profile-w2.'));
  const tamper = (patch) => H.parsePendingHandle({ ...RECORD, ...patch });
  check('strict: an extra key, another chain, a regular owner that is not the signer, a zero secret, a changed commitment or secret are refused',
    H.parsePendingHandle({ ...RECORD, extra: 1 }) === null && tamper({ chain: 'eip155:1' }) === null && tamper({ owner: DEV_KERNEL }) === null &&
      tamper({ secret: '0x' + '00'.repeat(32) }) === null && tamper({ commitment: '0x' + '11'.repeat(32) }) === null &&
      tamper({ secret: '0x' + '5b'.repeat(32) }) === null && tamper({ label: 'other-label', name: 'other-label.eth' }) === null);
  check('…and the record itself is accepted', H.parsePendingHandle(RECORD) !== null && H.parsePendingHandle({ ...RECORD, recordTx: '0x' + 'ab'.repeat(32) }) !== null);
  const damaged = memoryStore();
  damaged.map.set('shiba-wallet.handle-pending.v1', '{"v":1,"pending":[{"v":1}]}');
  const d = await H.loadPendingHandles(damaged);
  check('a damaged document reads as damaged, and nothing is written over it', d.damaged === true && (await rejection(() => H.savePendingHandle(damaged, RECORD)))?.message === en['handle.store.damaged']);
  await H.resetPendingHandles(damaged);
  check('reset removes the key (the damaged store’s reset, and the wallet wipe)', !damaged.map.has('shiba-wallet.handle-pending.v1'));
  await H.forgetPendingHandle(store, DEV);
  check('forget deletes the record — and with it the secret', !(store.map.get('shiba-wallet.handle-pending.v1') ?? '').includes(RECORD.secret.slice(2)) && (await H.loadPendingHandles(store)).records.length === 0);
  const full = memoryStore();
  for (let i = 0; i < H.MAX_PENDING_HANDLES; i++) {
    const signer = ethers.getAddress('0x' + (i + 1).toString(16).padStart(40, '0'));
    const { record } = H.newHandlePlan({ quoted: { ...QUOTED, quote: { ...QUOTED.quote, owner: signer }, resolver: { ...QUOTED.resolver, address: predictVerifiableProxyAddress(signer, ensOwnedResolverSalt(signer)), salt: ensOwnedResolverSalt(signer) } }, signer, ownerKind: 'regular', createdAt: 1 });
    await H.savePendingHandle(full, record);
  }
  check(`at most ${H.MAX_PENDING_HANDLES} prepared registrations are kept`, (await rejection(() => H.savePendingHandle(full, RECORD)))?.message === en['handle.store.full'].replace('{max}', '8'));
}

// ---------------------------------------------------------------------------
console.log('check-handle: readiness from the LATEST BLOCK, one slot of margin');
// ---------------------------------------------------------------------------
const C = 1_700_000_000n; // a commitment time far from this computer's clock, on purpose
{
  const w = ensRegisterWindow(C);
  const r = (now) => H.handleRegisterReadiness(w, now);
  check('the margin is one Sepolia slot, 12 s (the smoke script’s READY_MARGIN_SECONDS)', H.HANDLE_READY_MARGIN_SECONDS === 12n);
  check('latest block exactly at notBefore (commit + 60): still waiting, 12 s left — the live run’s case',
    r(C + 60n).state === 'too-new' && r(C + 60n).secondsLeft === 12n && r(C + 60n).readyAt === C + 72n);
  check('notBefore + 11: waiting 1 s; notBefore + 12: ready', r(C + 71n).state === 'too-new' && r(C + 71n).secondsLeft === 1n && r(C + 72n).state === 'ready');
  check('expiry: ready until the next block could fall past commit + 86,400; then expired',
    r(C + 86_400n - 13n).state === 'ready' && r(C + 86_400n - 12n).state === 'expired' && r(C + 90_000n).state === 'expired');
  const record = RECORD;
  const node = fakeNode({ now: C + 60n, commitTime: C, allowance: FEE, code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' }, nameState: { status: 0 } });
  const p = await H.readHandleProgress(node, record);
  check('readHandleProgress: committed, the latest block at commit + 60 → wait, ready from block time commit + 72', p.kind === 'wait' && p.readiness.readyAt === C + 72n && p.latest === C + 60n, JSON.stringify(p, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  check('…it read the latest block on the node it was given', node.calls.includes('eth_getBlockByNumber'));
  check('the waiting sentence (exact): block times, about N s, until',
    H.waitingSentence(record.name, p.readiness) ===
      'Registration prepared: shibawallet-fixture.eth can be registered from block time 2023-11-14 22:14:32 UTC (about 12 s from now) until 2023-11-15 22:13:20 UTC.',
    H.waitingSentence(record.name, p.readiness));
  node.state.now = C + 72n;
  check('the latest block at commit + 72 → ready', (await H.readHandleProgress(node, record)).kind === 'ready');
  const m = await handleMutant('const readiness = handleRegisterReadiness(ensRegisterWindow(committedAt), latest.timestamp);',
    'const readiness = handleRegisterReadiness(ensRegisterWindow(committedAt), BigInt(Math.floor(Date.now() / 1000)));');
  node.state.now = C + 60n;
  caught('readiness from this phone’s clock (Date.now) instead of the latest block', (await m.readHandleProgress(node, record)).kind !== 'wait');
  const m0 = await handleMutant('export const HANDLE_READY_MARGIN_SECONDS = 12n;', 'export const HANDLE_READY_MARGIN_SECONDS = 0n;');
  caught('no margin (ready at exactly notBefore, the live run’s failure)', m0.handleRegisterReadiness(ensRegisterWindow(C), C + 60n).state === 'ready');
}

// ---------------------------------------------------------------------------
console.log('check-handle: the resume path, read from the chain');
// ---------------------------------------------------------------------------
{
  const base = { nameState: { status: 0 } };
  const at = async (over, record = RECORD) => H.readHandleProgress(fakeNode({ ...base, now: C + 100n, ...over }), record);
  let p = await at({});
  check('nothing on-chain yet → prepare, next call 0 (the resolver)', p.kind === 'prepare' && p.next === 0 && p.done === 0);
  p = await at({ code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' } });
  check('resolver deployed → next call 1 (the approval)', p.kind === 'prepare' && p.next === 1 && p.done === 1);
  p = await at({ code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' }, allowance: FEE });
  check('approval in place → next call 2 (the commit)', p.kind === 'prepare' && p.next === 2 && p.done === 2);
  p = await at({ code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' }, allowance: FEE - 1n });
  check('an approval one unit short does not count', p.kind === 'prepare' && p.next === 1);
  p = await at({ code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' }, allowance: FEE, commitTime: C });
  check('committed → the wait (or ready), decided from the latest block', p.kind === 'ready');
  const existing = { ...RECORD, deploysResolver: false };
  const ex = H.newHandlePlan({ quoted: { ...QUOTED, resolver: { ...QUOTED.resolver, deployed: true } }, signer: DEV, ownerKind: 'regular', createdAt: 1, random: fixedRandom }).record;
  check('a resolver that already existed: the record says setAddress', ex.deploysResolver === false && existing.deploysResolver === false);
  const hash = '0x' + 'cd'.repeat(32);
  p = await at({ allowance: 0n }, ex);
  check('…setAddress with no stored hash → next call 0', p.kind === 'prepare' && p.next === 0);
  p = await at({ receipts: { [hash]: { status: '0x1', blockNumber: '0x64' } } }, { ...ex, recordTx: hash });
  check('…its stored hash mined successfully → next call 1', p.kind === 'prepare' && p.next === 1);
  p = await at({ receipts: { [hash]: { status: '0x0', blockNumber: '0x64' } } }, { ...ex, recordTx: hash });
  check('…its stored hash reverted → call 0 again', p.kind === 'prepare' && p.next === 0);
  // The node answers a NULL receipt for the stored setAddress hash but lists it in block 100 (the wallet's inclusion
  // rule, src/wallet/inclusion.ts): included, its outcome unknown. The decision stays what it always was: only a receipt
  // says the step is done, so step 0 is offered again (the step can be called done only from the resolver's own
  // address record, which no verified read reaches before the name is registered). The lookup is asked: the decision
  // is taken on the rule's answer, in handleStepStatus.
  {
    const node = fakeNode({ ...base, now: C + 100n, txs: { [hash]: { blockNumber: '0x64' } } });
    p = await H.readHandleProgress(node, { ...ex, recordTx: hash });
    check('…its stored hash with a NULL receipt but listed in block 100 → call 0 again (the kept decision: only a receipt says the step is done); the lookup was asked',
      p.kind === 'prepare' && p.next === 0 && node.calls.includes('eth_getTransactionByHash') && (await H.readTxStatus(node, hash)) === 'pending');
    check('…the decision on the rule\'s answer: a receipt\'s success or failure decides, anything else (in a block without a receipt, waiting, unknown, unread) is "pending"',
      H.handleStepStatus({ state: 'included', blockNumber: 1n, success: true, receipt: {} }) === 'success' &&
        H.handleStepStatus({ state: 'included', blockNumber: 1n, success: false, receipt: {} }) === 'reverted' &&
        H.handleStepStatus({ state: 'included', blockNumber: 1n, success: null, receipt: null }) === 'pending' &&
        H.handleStepStatus({ state: 'waiting' }) === 'pending' && H.handleStepStatus({ state: 'not-found' }) === 'pending' && H.handleStepStatus(null) === 'pending');
    const m = await handleMutant("if (found === null || found.state !== 'included' || found.success === null) return 'pending';", "if (found === null || found.state !== 'included') return 'pending';\n  if (found.success === null) return 'success';");
    const mp = await m.readHandleProgress(fakeNode({ ...base, now: C + 100n, txs: { [hash]: { blockNumber: '0x64' } } }), { ...ex, recordTx: hash });
    caught('an inclusion without a receipt counted as the setAddress step done (the kept decision changed)', mp.kind === 'prepare' && mp.next === 1);
    const failingLookup = fakeNode({ ...base, now: C + 100n });
    const realTransport = failingLookup;
    const flaky = async (method, params) => {
      if (method === 'eth_getTransactionByHash') throw new Error('lookup down');
      return realTransport(method, params);
    };
    check('…a failed lookup after a null receipt leaves the step "pending" (as before the lookup was asked); a failed receipt read still throws',
      (await H.readTxStatus(flaky, hash)) === 'pending' &&
        (await rejection(() => H.readTxStatus(async () => { throw new Error('receipt down'); }, hash)))?.message === 'receipt down');
    // The read's choice of what a failed read means (readErrors 'lookup-retry'), each other value failing the check above.
    const failedReads = async (mod) => (await mod.readTxStatus(flaky, hash).catch(() => 'threw')) === 'pending' &&
      (await rejection(() => mod.readTxStatus(async () => { throw new Error('receipt down'); }, hash)))?.message === 'receipt down';
    caught('readTxStatus reading every failed read as "not seen" (readErrors \'retry\'): a failed receipt read becomes "pending"',
      !(await failedReads(await handleMutant("readInclusionOnce(node, hash, 'lookup-retry')", "readInclusionOnce(node, hash, 'retry')"))));
    caught('readTxStatus throwing a failed lookup (readErrors \'throw\')',
      !(await failedReads(await handleMutant("readInclusionOnce(node, hash, 'lookup-retry')", "readInclusionOnce(node, hash, 'throw')"))));
  }
  p = await at({ nameState: { status: 2, owner: DEV }, reverse: '' });
  check('registered to the owner, no reverse record → reverse', p.kind === 'reverse');
  p = await at({ nameState: { status: 2, owner: DEV }, reverse: 'shibawallet-fixture.eth' });
  check('registered to the owner and shown for it → done', p.kind === 'done');
  p = await at({ nameState: { status: 2, owner: DEV_KERNEL } });
  check('registered to someone else → taken', p.kind === 'taken');
  p = await at({ nameState: { status: 1 } });
  check('reserved → taken', p.kind === 'taken');
  p = await at({ code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' }, allowance: FEE, commitTime: C, now: C + 86_400n });
  check('committed more than a day ago → expired', p.kind === 'expired');
  const smart = H.newHandlePlan({
    quoted: { ...QUOTED, quote: { ...QUOTED.quote, owner: DEV_KERNEL }, resolver: { address: predictVerifiableProxyAddress(DEV_KERNEL, ensOwnedResolverSalt(DEV_KERNEL)), salt: ensOwnedResolverSalt(DEV_KERNEL), deployed: false } },
    signer: DEV, ownerKind: 'smart', createdAt: 1, random: fixedRandom,
  }).record;
  check('a smart owner’s record: owner = the smart account, signer = the regular account', smart.owner === DEV_KERNEL && smart.signer === DEV && smart.ownerKind === 'smart');
  p = await at({ allowance: FEE }, smart);
  check('…its prepare step is one operation: not committed → prepare from call 0', p.kind === 'prepare' && p.next === 0);
  p = await at({ allowance: FEE, commitTime: C }, smart);
  check('…committed (the whole batch went through) → ready', p.kind === 'ready');
  const m = await handleMutant('approvalDone = (await readRegistrarAllowance(node, record.owner)) >= total;', 'approvalDone = true;');
  caught('the approval assumed instead of read', (await m.readHandleProgress(fakeNode({ ...base, now: C, code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' } }), RECORD)).next !== 1);
}

// ---------------------------------------------------------------------------
console.log('check-handle: the register pre-flight BEFORE the prompt');
// ---------------------------------------------------------------------------
{
  const tooNew = ENS_REGISTER_ERROR_SELECTORS.commitmentTooNew + '0'.repeat(192);
  const tooOld = ENS_REGISTER_ERROR_SELECTORS.commitmentTooOld + '0'.repeat(192);
  const pf = async (revert) => H.preflightRegister(fakeNode({ registerRevert: revert }), RECORD);
  check('pre-flight ok / CommitmentTooNew → too-new / CommitmentTooOld → expired / NameNotAvailable → taken / other → failed',
    (await pf(null)).kind === 'ok' && (await pf(tooNew)).kind === 'too-new' && (await pf(tooOld)).kind === 'expired' &&
      (await pf(ENS_REGISTER_ERROR_SELECTORS.nameNotAvailable + '0'.repeat(64))).kind === 'taken' && (await pf('0xdeadbeef')).kind === 'failed');
  const preNode = fakeNode();
  await H.preflightRegister(preNode, RECORD);
  check('…it is an eth_call of exactly the plan’s register calldata', preNode.calls.includes(`eth_call ${SEL.register}`));
  // Through the app's simulationTransport, which keeps the JSON-RPC error's data.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted', data: tooNew } }) });
  const viaHttp = await H.preflightRegister(simulationTransport('https://sepolia.example/rpc'), RECORD);
  globalThis.fetch = realFetch;
  check('…through simulationTransport a CommitmentTooNew revert (error.data) is recognised as a wait', viaHttp.kind === 'too-new');

  const run = async (progress, preflight) => {
    const order = [];
    const out = await H.gateRegister({
      name: 'x.eth',
      progress: async () => {
        order.push('progress');
        return progress;
      },
      preflight: async () => {
        order.push('preflight');
        return preflight;
      },
      authorize: async () => {
        order.push('prompt');
        return true;
      },
    });
    return { out, order: order.join('>') };
  };
  const wait = { kind: 'wait', readiness: { state: 'too-new', readyAt: 1n, secondsLeft: 1n, expiresAt: 2n }, latest: 0n };
  const ready = { kind: 'ready', expiresAt: 9n, latest: 1n };
  let r = await run(ready, { kind: 'ok' });
  check('ready + pre-flight ok: progress, then pre-flight, THEN the prompt', r.out.kind === 'authorized' && r.order === 'progress>preflight>prompt');
  r = await run(wait, { kind: 'ok' });
  check('the latest block says too new: a wait, no pre-flight, no prompt', r.out.kind === 'wait' && r.order === 'progress');
  r = await run(ready, { kind: 'too-new' });
  check('ready by the block but the pre-flight says CommitmentTooNew: a wait (re-read), never an error, no prompt', r.out.kind === 'wait' && r.order === 'progress>preflight');
  r = await run(ready, { kind: 'failed', reason: 'NotValid' });
  check('a failed pre-flight: stopped with the sentence, no prompt', r.out.kind === 'stopped' && r.out.text === 'The registrar would refuse Register (NotValid). Nothing was signed or sent.' && r.order === 'progress>preflight');
  r = await run({ kind: 'expired', expiresAt: 1n }, { kind: 'ok' });
  check('expired / taken: stopped, no prompt', r.out.kind === 'stopped' && r.order === 'progress' && (await run({ kind: 'taken' }, { kind: 'ok' })).out.kind === 'stopped');
  const m = await handleMutant(
    "  const pre = await deps.preflight();\n  if (pre.kind === 'too-new') return { kind: 'wait', progress };",
    "  if (!(await deps.authorize())) return { kind: 'not-authorized' };\n  const pre = await deps.preflight();\n  if (pre.kind === 'too-new') return { kind: 'wait', progress };",
  );
  const order = [];
  await m.gateRegister({ name: 'x', progress: async () => (order.push('p'), ready), preflight: async () => (order.push('f'), { kind: 'too-new' }), authorize: async () => (order.push('a'), true) });
  caught('the prompt before the pre-flight', order.join('') !== 'pf');
  const m2 = await handleMutant("if (kind === 'commitmentTooNew') return { kind: 'too-new' };", "if (kind === 'commitmentTooNew') return { kind: 'failed', reason: 'too new' };");
  caught('a CommitmentTooNew pre-flight treated as an error', (await m2.preflightRegister(fakeNode({ registerRevert: tooNew }), RECORD)).kind !== 'too-new');
}

// ---------------------------------------------------------------------------
console.log('check-handle: the secret never in a sentence, a source file or a log');
// ---------------------------------------------------------------------------
{
  const secretHex = RECORD.secret.slice(2).toLowerCase();
  const readiness = H.handleRegisterReadiness(ensRegisterWindow(C), C + 60n);
  const sentences = [
    H.waitingSentence(RECORD.name, readiness),
    ...H.handleCallLines(RECORD, 'prepare'),
    ...H.handleCallLines(RECORD, 'register'),
    ...['prepare', 'register', 'reverse', 'subname', 'targetReverse', 'revoke'].flatMap((k) => [H.handlePromptTitle(k, { name: RECORD.name }), H.handlePromptTitle(k, { name: RECORD.name, smart: true })]),
    H.describeHandleError(new Error(`boom ${RECORD.commitment}`)),
    ...['ok', 'none', 'offchain', 'unsupported'].map((s) => H.primaryNameLine({ status: s, name: 'a.eth', resolver: DEV }) ?? ''),
  ];
  check(`no sentence the screen shows carries the secret (${sentences.length} sentences)`, sentences.every((s) => !s.toLowerCase().includes(secretHex)));
  check('the call lines name every pinned contract in full (factory, USDC, registrar, reverse registrar)',
    H.handleCallLines(RECORD, 'prepare').join(' ').includes(ENS_V2_SEPOLIA.verifiableFactory) && H.handleCallLines(RECORD, 'prepare').join(' ').includes(ENS_V2_SEPOLIA.ethRegistrar) &&
      H.handleCallLines(RECORD, 'register').join(' ').includes(ENS_V2_SEPOLIA.v1ReverseRegistrar) && H.handleCallLines(RECORD, 'prepare')[1].includes('0.613701 USDC (613701 base units)'));
  // Every part of the screen (the route file, its views and the files under src/screens/handle/).
  check(`the screen and its views never read \`.secret\` (nothing renders or passes it on; ${HANDLE_PARTS.length} parts)`, HANDLE_PARTS.length >= 2 && !/\.secret\b/.test(handleText));
  check('no console call in handle.ts, the screen or its views', ![HANDLE_SOURCE, handleText].some((s) => /\bconsole\./.test(s)));
  check('no string table entry has a {secret} placeholder', ![...Object.values(en), ...Object.values(es)].some((v) => /\{secret\}/.test(v)));
  const secretLines = HANDLE_SOURCE.split('\n').filter((l) => /\.secret\b/.test(l)).map((l) => l.trim());
  const allowedSecretLines = [
    "if (typeof r.secret !== 'string' || !HASH.test(r.secret) || /^0x0{64}$/.test(r.secret)) return null;",
    'secret: plan.secret,',
    'const secret = toBytes(record.secret);',
  ];
  check('handle.ts reads the secret only in the strict parse, when building the record and when rebuilding the plan — never in a sentence',
    secretLines.length === 3 && secretLines.every((l) => allowedSecretLines.includes(l)) && !/\bt\('[^']*',[^)]*secret/i.test(HANDLE_SOURCE), secretLines.join(' | '));
}

// ---------------------------------------------------------------------------
console.log('check-handle: the record-only sub-name (the live shape smart.shibawalletdemo.eth)');
// ---------------------------------------------------------------------------
{
  const node = fakeNode({ nameState: { status: 2, owner: DEV }, resolverDeployed: true, code: { [DEV_RESOLVER.toLowerCase()]: '0x6001' } });
  const plan = await H.planHandleSubname(node, { parentLabel: 'shibawalletdemo', subLabel: 'smart', owner: DEV, target: DEV_KERNEL });
  const engine = planEnsSubname({
    parentLabel: 'shibawalletdemo', subLabel: 'smart', owner: DEV, target: DEV_KERNEL,
    resolver: { address: DEV_RESOLVER, salt: ensOwnedResolverSalt(DEV), deployed: true }, mode: 'record-only', targetReverse: true,
  });
  const setAddr = new ethers.Interface(['function setAddress(bytes name, uint256 coinType, bytes addressBytes)']).encodeFunctionData('setAddress', [
    ethers.dnsEncode('smart.shibawalletdemo.eth', 255), 60n, DEV_KERNEL.toLowerCase(),
  ]);
  check('one call: setAddress(smart.shibawalletdemo.eth, 60, the Kernel) on the owner’s resolver 0x599A…6059 — the live run’s shape, equal to ethers',
    plan.mode === 'record-only' && plan.name === 'smart.shibawalletdemo.eth' && plan.step.calls.length === 1 && same(plan.step.calls[0].to, DEV_RESOLVER) &&
      toHex(plan.step.calls[0].data) === setAddr && plan.userRegistry === null);
  check('…equal to the engine’s planEnsSubname, with the target’s own setName planned (sent only by the smart account)',
    toHex(plan.step.calls[0].data) === toHex(engine.step.calls[0].data) && same(plan.targetReverseCall.to, ENS_V2_SEPOLIA.v1ReverseRegistrar) &&
      toHex(plan.targetReverseCall.data) === new ethers.Interface(['function setName(string)']).encodeFunctionData('setName', ['smart.shibawalletdemo.eth']));
  const notOwned = await rejection(() => H.planHandleSubname(fakeNode({ nameState: { status: 2, owner: DEV_KERNEL } }), { parentLabel: 'shibawalletdemo', subLabel: 'smart', owner: DEV, target: DEV_KERNEL }));
  check('a parent this account does not own: refused', notOwned instanceof H.HandleRefusal && notOwned.message === 'shibawalletdemo.eth is not registered to this account, so no sub-name can be added under it.');
}

// ---------------------------------------------------------------------------
console.log('check-handle: the primary name on Home and Receive');
// ---------------------------------------------------------------------------
{
  check('the line: "ENS name: …", the off-chain and unsupported notes, nothing for none',
    H.primaryNameLine({ status: 'ok', name: 'shibawalletdemo.eth', resolver: DEV }) === 'ENS name: shibawalletdemo.eth' &&
      H.primaryNameLine({ status: 'offchain' }) === en['handle.primary.offchain'] && H.primaryNameLine({ status: 'unsupported', name: 'x' }) === en['handle.primary.unsupported'] &&
      H.primaryNameLine({ status: 'none' }) === null && H.primaryNameLine(null) === null);
  check('read on mainnet and Ethereum Sepolia only', H.primaryNameChainId('eip155:1') === 1n && H.primaryNameChainId('eip155:11155111') === 11155111n && H.primaryNameChainId('eip155:84532') === null);
  let reads = 0;
  let fail = false;
  const cache = H.createPrimaryNameCache(async () => {
    reads += 1;
    if (fail) throw new Error('down');
    return { status: 'ok', name: 'a.eth', resolver: DEV };
  });
  let notified = 0;
  cache.subscribe(() => (notified += 1));
  await cache.refresh('eip155:11155111', DEV);
  fail = true;
  await cache.refresh('eip155:11155111', DEV.toLowerCase());
  check('a failed re-read keeps the previous answer; addresses are matched in any case', cache.get('eip155:11155111', DEV)?.name === 'a.eth' && reads === 2 && notified === 1);
  await cache.refresh('eip155:84532', DEV);
  check('no read at all on a network without names', reads === 2);
  cache.forget('eip155:11155111', DEV);
  check('forget clears it (after a registration the next focus reads again)', cache.get('eip155:11155111', DEV) === null);
  // readEnsPrimaryName against the fake node, through the cache's own reader shape
  const node = fakeNode({ reverse: 'shibawalletdemo.eth' });
  const { readEnsPrimaryName } = await import('@shiba-wallet/chains-evm');
  check('the engine’s reverse read decodes the fake answer (the shape the Universal Resolver returns)', (await readEnsPrimaryName(node, DEV, 11155111n)).name === 'shibawalletdemo.eth');
}

// ---------------------------------------------------------------------------
console.log('check-handle: waiting for a transaction');
// ---------------------------------------------------------------------------
{
  const h = '0x' + 'ee'.repeat(32);
  const sleep = async () => undefined;
  check('mined → success; reverted → reverted; never → timeout',
    (await H.waitForTx(fakeNode({ receipts: { [h]: { status: '0x1', blockNumber: '0x64' } } }), h, { sleep })) === 'success' &&
      (await H.waitForTx(fakeNode({ receipts: { [h]: { status: '0x0', blockNumber: '0x64' } } }), h, { sleep })) === 'reverted' &&
      (await H.waitForTx(fakeNode(), h, { sleep, timeoutMs: 8_000, pollMs: 4_000 })) === 'timeout');
  // A NULL receipt while the node lists the transaction in block 100 (the wallet's inclusion rule,
  // src/wallet/inclusion.ts): the reads go on for the receipt until the time is up, then the answer is 'included'
  // (its outcome unknown), never 'timeout'. A copy of handle.ts loaded against the rule broken back to "a null receipt
  // means not included" says 'timeout'.
  const listed = () => fakeNode({ txs: { [h]: { blockNumber: '0x64' } } });
  const listedNode = listed();
  check('a NULL receipt but listed in block 100 → "included" (outcome unknown) after reading to the end of the wait (3 reads in 8 s, 4 s apart), not "timeout"',
    (await H.waitForTx(listedNode, h, { sleep, timeoutMs: 8_000, pollMs: 4_000 })) === 'included' && listedNode.calls.filter((c) => c === 'eth_getTransactionReceipt').length === 3);
  check('…and a receipt that comes during the wait still decides it', (await H.waitForTx(fakeNode({ txs: { [h]: { blockNumber: '0x64' } }, receipts: { [h]: { status: '0x0', blockNumber: '0x64' } } }), h, { sleep })) === 'reverted');
  const copies = inclusionMutants({ root: APP_ROOT, tag: 'handle-inclusion' });
  const broken = await copies.rule();
  const mh = await copies.callerWith('src/wallet/handle.ts', broken.url);
  caught('waitForTx with the inclusion rule broken back ("a null receipt means not included") says "timeout" for the listed transaction',
    (await mh.waitForTx(listed(), h, { sleep, timeoutMs: 8_000, pollMs: 4_000 })) === 'timeout');

  // What waitForTx asks of the wait (its options to waitForInclusion), each shown by behaviour with a stand-in pause
  // that records what it is asked, and each with a copy of handle.ts that passes another value and fails the check
  // named for it.
  const pauses = () => {
    const asked = [];
    const pause = async (ms) => { asked.push(ms); };
    return { asked, pause };
  };
  const receiptReads = (n) => n.calls.filter((c) => c === 'eth_getTransactionReceipt').length;
  const TX_WAIT = {
    async 'waitForTx (options): its defaults are three minutes, one read every four seconds (never shown: 46 reads, 45 pauses of 4 s, then "timeout")'(mod) {
      const n = fakeNode();
      const p = pauses();
      return (await mod.waitForTx(n, h, { sleep: p.pause })) === 'timeout' && receiptReads(n) === 46 && p.asked.length === 45 && p.asked.every((ms) => ms === 4_000);
    },
    async 'waitForTx (options): the caller\'s sleep is the pause used (40 ms, 20 ms apart: 2 pauses through it)'(mod) {
      const p = pauses();
      return (await mod.waitForTx(fakeNode(), h, { sleep: p.pause, timeoutMs: 40, pollMs: 20 })) === 'timeout' && p.asked.length === 2;
    },
    async 'waitForTx (options): the caller\'s timeoutMs and pollMs are used (8 s, 2 s apart: 5 reads, 4 pauses of 2 s)'(mod) {
      const n = fakeNode();
      const p = pauses();
      return (await mod.waitForTx(n, h, { sleep: p.pause, timeoutMs: 8_000, pollMs: 2_000 })) === 'timeout' && receiptReads(n) === 5 && p.asked.length === 4 && p.asked.every((ms) => ms === 2_000);
    },
    async 'waitForTx (options): a failed receipt read, and a failed lookup, are "not seen yet" and the wait goes on (the receipt at the third read: success)'(mod) {
      const p = pauses();
      let reads = 0;
      const flaky = async (method) => {
        if (method === 'eth_getTransactionReceipt') {
          reads += 1;
          if (reads === 1) throw new Error('receipt down');
          return reads === 2 ? null : { status: '0x1', blockNumber: '0x64' };
        }
        if (method === 'eth_getTransactionByHash') throw new Error('lookup down');
        throw new Error(`unexpected ${method}`);
      };
      return (await mod.waitForTx(flaky, h, { sleep: p.pause, timeoutMs: 60_000 }).catch(() => 'threw')) === 'success' && reads === 3 && p.asked.length === 2;
    },
    async 'waitForTx (options): listed in a block with no receipt → it keeps reading for the receipt to the end (8 s, 4 s apart: 3 reads, 2 pauses), then "included"'(mod) {
      const n = listed();
      const p = pauses();
      return (await mod.waitForTx(n, h, { sleep: p.pause, timeoutMs: 8_000, pollMs: 4_000 })) === 'included' && receiptReads(n) === 3 && p.asked.length === 2;
    },
  };
  for (const [name, rule] of Object.entries(TX_WAIT)) check(name, await rule(H));
  const TX_WAIT_MUTANTS = [
    ['a default of two minutes', 'timeoutMs: options.timeoutMs ?? 180_000,', 'timeoutMs: options.timeoutMs ?? 120_000,', 'waitForTx (options): its defaults'],
    ['a default pause of three seconds', 'pollMs: options.pollMs ?? 4_000,', 'pollMs: options.pollMs ?? 3_000,', 'waitForTx (options): its defaults'],
    ['the caller\'s timeoutMs ignored', 'timeoutMs: options.timeoutMs ?? 180_000,', 'timeoutMs: 180_000,', 'waitForTx (options): the caller\'s timeoutMs'],
    ['the caller\'s pollMs ignored', 'pollMs: options.pollMs ?? 4_000,', 'pollMs: 4_000,', 'waitForTx (options): the caller\'s timeoutMs'],
    ['the caller\'s sleep not passed on (the real pause used)', '    ...(options.sleep ? { sleep: options.sleep } : {}),\n', '', 'waitForTx (options): the caller\'s sleep'],
    ['a failed read ending the wait (readErrors \'throw\')', "readErrors: 'retry',", "readErrors: 'throw',", 'waitForTx (options): a failed receipt read'],
    ['a failed receipt read ending the wait (readErrors \'lookup-retry\')', "readErrors: 'retry',", "readErrors: 'lookup-retry',", 'waitForTx (options): a failed receipt read'],
    ['an inclusion without a receipt answered at once (withoutReceipt \'return\')', "withoutReceipt: 'wait-for-receipt',\n    ...(options.sleep", "withoutReceipt: 'return',\n    ...(options.sleep", 'waitForTx (options): listed in a block'],
  ];
  for (const [label, from, to, prefix] of TX_WAIT_MUTANTS) {
    const [name, rule] = Object.entries(TX_WAIT).find(([n]) => n.startsWith(prefix));
    caught(`waitForTx with ${label}, by "${name}"`, !(await rule(await handleMutant(from, to))));
  }

  // The Handle screen's answer to the wait, by behaviour: the screen run under Node through a step whose
  // transaction is included (the next step is quoted), reverted, not included in time, or listed in a block with no
  // receipt; what follows the wait is the next step's quote or the sentence the main view shows.
  const afterWait = async (name, overlay = null) => {
    const trace = await handleRun(name, overlay);
    const waited = trace.findIndex((e) => e[0] === 'call' && e[1] === 'waitForTx');
    const next = trace.slice(waited + 1).find((e) => (e[0] === 'set' && e[1] === 'notice' && e[2] !== null) || (e[0] === 'call' && e[1] === 'prepareEvmSend'));
    if (waited < 0 || !next) return `nothing after the wait in "${name}"`;
    return next[0] === 'call' ? `quoted ${next[2][2]}` : next[2];
  };
  const TX1 = txOf(1);
  const WAIT_OUTCOMES = [
    ['prepare (regular): the record stored first, then transactions 1, 2 and 3 of 3, then the wait', `quoted ${HW.USDC}`],
    ['prepare (regular): reverted', en['handle.tx.reverted'].replace('{hash}', TX1)],
    ['prepare (regular): not included in time', en['handle.tx.timeout'].replace('{hash}', TX1)],
    ['prepare (regular): listed in a block with no receipt', en['handle.tx.notSeen'].replace('{hash}', TX1)],
  ];
  const waitProblem = async (overlay = null) => {
    for (const [name, want] of WAIT_OUTCOMES) {
      const got = await afterWait(name, overlay);
      if (got !== want) return `${name}: ${got}`;
    }
    return '';
  };
  const waitFound = await waitProblem();
  check('the Handle screen after waitForTx: success → the next step; reverted → "included but failed"; timeout → "not included yet"; included with its outcome unknown → "was included … Tap Check now" (behaviour)',
    waitFound === '', waitFound);
  await caughtByBehaviour('the Handle screen without its "included" branch (an inclusion without a receipt told as "not included yet")', waitProblem,
    ["else if (status === 'included') backToMain(t('handle.tx.notSeen', { hash: sent.txid }));", "else if (status === 'included' && false) backToMain(t('handle.tx.notSeen', { hash: sent.txid }));"]);
}

// ---------------------------------------------------------------------------
console.log('check-handle: strings (English in en.ts, a Spanish line for each)');
// ---------------------------------------------------------------------------
{
  const ids = [...new Set([...HANDLE_SOURCE.matchAll(/\bt\('([a-zA-Z0-9.-]+)'/g), ...handleText.matchAll(/\bt\('([a-zA-Z0-9.-]+)'/g)].map((m) => m[1]))];
  const missing = ids.filter((id) => !(id in en) || !(id in es));
  check(`every t('…') id in handle.ts and the screen is in en.ts and es.ts (${ids.length} ids)`, ids.length >= 80 && missing.length === 0, missing.join(', '));
  check('the intro’s redeploy sentence (exact, from WALLET_HANDLES.md section 1)',
    en['handle.intro.redeploy'] === 'ENS has redeployed its Sepolia test contracts before: a name registered today may not survive a future redeploy by ENS, and nothing this wallet can do prevents that.');
  check('the intro states test networks only, public, rented for the 28-day minimum, paid in USDC',
    /only on Ethereum Sepolia, a test network/.test(en['handle.intro']) && /public on-chain/.test(en['handle.intro.public']) &&
      /\{days\} days, the shortest term the registrar allows/.test(en['handle.intro.term']) && /paid in USDC/.test(en['handle.intro.fee']));
  check('the readiness row’s title and reason are in both tables, the English equal to the row',
    en['readiness.wallet-handle.title'] === featureReadiness('wallet-handle').title && en['readiness.wallet-handle.reason'] === featureReadiness('wallet-handle').reason &&
      typeof es['readiness.wallet-handle.reason'] === 'string');
}

// ---------------------------------------------------------------------------
console.log('check-handle: source pins (screen, Home, Receive, route)');
// ---------------------------------------------------------------------------
{
  const screen = source('src/screens/HandleScreen.tsx');
  // The register path, by behaviour: after "Approve and send" on Register, the register gate reads the progress and
  // the register pre-flight, then the spending limits (the fee counted) and the device prompt titled for the job; a
  // gate that stops it, or reads the wait again, leaves no prompt and nothing signed.
  const REGISTER_RUN = 'register (regular): register, then the reverse record, then Done';
  const registerProblem = async (overlay = null) => {
    const after = afterPress(await handleRun(REGISTER_RUN, overlay), 'Approve and send');
    const steps = callsNamed(after, ['gateRegister', 'readHandleProgress', 'preflightRegister', 'spendingGateForQuote', 'requireLocalAuth', 'signWith']).slice(0, 6).map((c) => c[0]);
    if (steps.join() !== 'gateRegister,readHandleProgress,preflightRegister,spendingGateForQuote,requireLocalAuth,signWith') return `the order: ${steps.join()}`;
    const prompt = callsNamed(after, ['requireLocalAuth'])[0];
    if (prompt[1] !== 'Approve registering shibatrace.eth') return `the prompt: ${prompt[1]}`;
    for (const name of ["register (regular): the gate's pre-flight fails, no prompt", 'register (regular): the gate reads the wait again, no prompt']) {
      const stopped = afterPress(await handleRun(name, overlay), 'Approve and send');
      const late = callsNamed(stopped, ['spendingGateForQuote', 'requireLocalAuth', 'signWith', 'sendEvm']);
      if (!callsNamed(stopped, ['gateRegister']).length || late.length) return `${name}: ${JSON.stringify(late).slice(0, 200)}`;
    }
    return '';
  };
  const registerFound = await registerProblem();
  check('the register path goes through gateRegister (progress → pre-flight → spending limits and the prompt; a stop or a wait leaves no prompt) (behaviour)',
    registerFound === '' && (handleText.match(/requireLocalAuth\(/g) ?? []).length === 1 && handleText.includes('requireLocalAuth(j.title)'), registerFound);
  await caughtByBehaviour('the register gate\'s pre-flight not asked before the prompt', registerProblem,
    ['preflight: () => preflightRegister(node, rec),', "preflight: async () => ({ kind: 'ok' }),"]);
  // Prepare, by behaviour: the record (with the secret) is stored before anything is quoted or sent, and a record
  // that cannot be stored leaves nothing quoted or sent.
  const prepareProblem = async (overlay = null) => {
    const trace = await handleRun('prepare (regular): the record stored first, then transactions 1, 2 and 3 of 3, then the wait', overlay);
    const saved = trace.findIndex((e) => e[0] === 'call' && e[1] === 'savePendingHandle');
    const quoted = trace.findIndex((e) => e[0] === 'call' && ['prepareEvmSend', 'prepareAaCalls', 'signWith'].includes(e[1]));
    if (!(saved > 0 && quoted > saved)) return `stored at ${saved}, first quote at ${quoted}`;
    const record = trace[saved][2][1];
    if (trace[saved][2][0] !== '#AsyncStorage' || record?.label !== HW.LABEL || record?.recordTx !== null) return `stored: ${JSON.stringify(trace[saved][2]).slice(0, 200)}`;
    const failing = await handleRun('review: the record cannot be stored, nothing is sent', overlay);
    const sent = callsNamed(failing, ['prepareEvmSend', 'prepareAaCalls', 'signWith']);
    return sent.length === 0 ? '' : `a record not stored, yet: ${JSON.stringify(sent).slice(0, 200)}`;
  };
  const prepareFound = await prepareProblem();
  check('Prepare stores the record (with the secret) BEFORE anything is quoted or sent (behaviour)', prepareFound === '', prepareFound);
  await caughtByBehaviour('Prepare quoting the first step without storing the record', prepareProblem,
    ['await savePendingHandle(AsyncStorage, rec);', 'void rec;'],
    ['{ newHandlePlan, saveRecord: (r) => savePendingHandle(AsyncStorage, r) }', '{ newHandlePlan, saveRecord: async (r) => void r }']);
  check('the wait polls the latest block every half slot while the card shows it', screen.includes("current?.value?.kind !== 'wait'") && screen.includes('setTimeout(() => setPollTick((n) => n + 1), HANDLE_WAIT_POLL_MS)'));
  // The calls themselves, by behaviour: a regular account sends one call per transaction (prepareEvmSend through the
  // endpoint of the moment, for the account, on the screen's network; sendEvm through the endpoint of the quote); a
  // smart account one operation of all three calls (prepareAaCalls, then sendAa of that session as kind "handle").
  const callsProblem = async (overlay = null) => {
    const regular = await handleRun('prepare (regular): the record stored first, then transactions 1, 2 and 3 of 3, then the wait', overlay);
    const prepared = callsNamed(regular, ['prepareEvmSend']);
    const sent = callsNamed(regular, ['sendEvm']);
    const targets = [[HW.RESOLVER, HW.DATA.setAddress], [HW.USDC, HW.DATA.approve], [HW.REGISTRAR, HW.DATA.commit]];
    const regularOk = prepared.length === 3 && sent.length === 3 &&
      prepared.every((c, i) => c[1] === HW.NODE_URL && c[2] === HW.OWNER && c[3] === targets[i][0] && c[4] === '0n' && c[5] === targets[i][1] && c[6] === HW.SEPOLIA) &&
      sent.every((c, i) => c[1] === HW.NODE_URL && c[2] === '#signer' && c[3] === `#eoaQuote${i + 1}` && c[4] === 'https://sepolia.etherscan.io/tx/');
    if (!regularOk) return `regular: ${JSON.stringify([prepared, sent]).slice(0, 300)}`;
    const smart = await handleRun('prepare (smart): one operation, then the wait', overlay);
    const ops = callsNamed(smart, ['prepareAaCalls', 'sendAa']);
    const quote = setsOf(smart, 'aaQuote').filter((q) => q !== null).at(-1);
    const smartOk = ops.length === 2 && ops[0][0] === 'prepareAaCalls' && ops[0][1] === '#bundle1' && ops[0][2] === HW.OWNER && ops[0][3].length === 3 &&
      ops[1][0] === 'sendAa' && ops[1][1] === '#bundle1' && ops[1][2] === '#signer' && ops[1][3] === quote && JSON.stringify(ops[1][4]) === JSON.stringify({ kind: 'handle' });
    return smartOk ? '' : `smart: ${JSON.stringify(ops).slice(0, 300)}`;
  };
  const callsFound = await callsProblem();
  check('a regular account sends one call per transaction through prepareEvmSend / sendEvm; a smart account one operation through prepareAaCalls / sendAa (behaviour)', callsFound === '', callsFound);
  await caughtByBehaviour('the smart account\'s operation sent without the kind "handle"', callsProblem,
    ["sendAa(bundle, signer, aaQuote, { kind: 'handle' })", "sendAa(bundle, signer, aaQuote, { kind: 'other' } as never)"]);
  // The resume path, by behaviour: the setAddress transaction's hash is stored with the record before the wait.
  const resumeProblem = async (overlay = null) => {
    const trace = await handleRun('prepare (regular): the record stored first, then transactions 1, 2 and 3 of 3, then the wait', overlay);
    const saves = callsNamed(trace, ['savePendingHandle']);
    const second = trace.findIndex((e, i) => e[0] === 'call' && e[1] === 'savePendingHandle' && trace.slice(0, i).some((x) => x[0] === 'call' && x[1] === 'sendEvm'));
    const waited = trace.findIndex((e) => e[0] === 'call' && e[1] === 'waitForTx');
    return saves.length === 2 && saves[1][2]?.recordTx === txOf(1) && second > 0 && second < waited ? '' : `stored: ${JSON.stringify(saves.map((c) => c[2]?.recordTx))}, at ${second}, the wait at ${waited}`;
  };
  const resumeFound = await resumeProblem();
  check('a setAddress hash is stored with the record at once (the resume path) (behaviour)', resumeFound === '', resumeFound);
  await caughtByBehaviour('the setAddress hash not kept with the record', resumeProblem, ['{ ...job.record, recordTx: sent.txid }', '{ ...job.record, recordTx: null }']);
  // Reads keep revert data: every node a read or pre-flight is given in the runs is simulationTransport's.
  {
    const reads = ['readHandleProgress', 'preflightRegister', 'quoteHandle', 'readOwnedHandle', 'waitForTx', 'quoteHandleRenewal', 'preflightRenewal', 'readHandleRenewalResult', 'readRegistrarAllowance'];
    const seen = [];
    for (const name of ['prepare (regular): the record stored first, then transactions 1, 2 and 3 of 3, then the wait', 'register (regular): register, then the reverse record, then Done',
      'renew (regular): the review, the approval, the renewal, then Done', 'check: a taken name this wallet holds joins "Your names"']) {
      seen.push(...callsNamed(await handleRun(name), reads));
    }
    const bare = seen.filter((c) => !/^#sim\(/.test(c[1]));
    check(`reads keep revert data (simulationTransport), never the bare httpTransport (${seen.length} reads in 4 runs, behaviour)`,
      seen.length > 20 && new Set(seen.map((c) => c[0])).size === reads.length && bare.length === 0 && !/httpTransport/.test(handleText), JSON.stringify(bare).slice(0, 200));
  }
  check('the screen stores through the seam’s AsyncStorage re-export only (no direct storage import)', !/@react-native-async-storage|expo-secure-store/.test(handleText + source('src/wallet/handle.ts')));
  const home = source('src/screens/HomeScreen.tsx');
  // wiring pin (HomeScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Home: the link "Wallet handle (ENS)" behind handleLinkShown, and the name line under the EVM address',
    home.includes("handleLinkShown(evmChain.caip2, activeAccount ?? null)") && home.includes("cardLink('handle', 'Wallet handle (ENS)', () => navigation.navigate('Handle')") &&
      home.includes('usePrimaryNameLine(evmAccount?.address ?? null, evmChain.caip2)') && home.includes('{isEvm && evmNameLine ? ('));
  check('Receive: the name line under the address', source('src/screens/ReceiveScreen.tsx').includes('{evmNameLine ? <Text style={[styles.path, { color: theme.textMuted }]}>{evmNameLine}</Text> : null}'));
  check('route Handle registered (navigation.ts, App.tsx)', source('src/navigation.ts').includes('  Handle: undefined;') && source('App.tsx').includes('<Stack.Screen name="Handle" component={HandleScreen}'));
}

// ---------------------------------------------------------------------------
console.log('check-handle: more mutants');
// ---------------------------------------------------------------------------
{
  const m1 = await handleMutant("  if (caip2 !== HANDLE_CHAIN) {", '  if (false) {');
  caught('the network check removed (Base Sepolia offered)', m1.handleOfferFor('eip155:84532').ok === true);
  const m2 = await handleMutant("if (!configured || accountType !== 'kernel-v3.3')", 'if (!configured)');
  caught('an EIP-7702 owner accepted as the smart owner', m2.smartOwnerRefusal('kernel-7702', true) === null);
  const m3 = await handleMutant('    if (planFromPending(record).commitment.toLowerCase() !== record.commitment.toLowerCase()) return null;', '');
  caught('the stored commitment trusted without rebuilding it', m3.parsePendingHandle({ ...RECORD, commitment: '0x' + '11'.repeat(32) }) !== null);
  const m4 = await handleMutant('encodeErc20Approve(ENS_V2_SEPOLIA.ethRegistrar, 0n)', 'encodeErc20Approve(ENS_V2_SEPOLIA.ethRegistrar, 1n)');
  const d = new ethers.Interface(['function approve(address,uint256)']).decodeFunctionData('approve', toHex(m4.revokeRegistrarApprovalCall().data));
  caught('a revoke that is not exactly zero', d[1] !== 0n);
  const m5 = await handleMutant('  if (usdcBalance < quote.total) {', '  if (false) {');
  caught('the USDC check removed', (await rejection(() => m5.quoteHandle(fakeNode({ usdc: 1n }), { label: LABEL, owner: DEV, ownerLabel: 'x' }))) === null);
  const m6 = await handleMutant('  await writeAll(store, current.records.filter((r) => !sameAddress(r.signer, signer)));', '  await writeAll(store, current.records);');
  const kept = memoryStore();
  await m6.savePendingHandle(kept, RECORD);
  await m6.forgetPendingHandle(kept, DEV);
  caught('Forget that keeps the record (and its secret)', (kept.map.get('shiba-wallet.handle-pending.v1') ?? '').includes(RECORD.secret.slice(2)));
}

// ---------------------------------------------------------------------------
console.log('check-handle: the fourteen findings of emulator pass p23-handle');
// ---------------------------------------------------------------------------
{
  const screen = source('src/screens/HandleScreen.tsx');
  const views = source('src/screens/HandleViews.tsx');

  // (1) The primary name is read again right after a registration.
  {
    const answers = [{ status: 'none' }, { status: 'none' }, { status: 'ok', name: 'qzv7hk2wmt.eth', resolver: DEV_RESOLVER }];
    let reads = 0;
    const cache = H.createPrimaryNameCache(async () => answers[Math.min(reads++, answers.length - 1)]);
    let notified = 0;
    cache.subscribe(() => (notified += 1));
    const slept = [];
    const got = await H.refreshPrimaryNameUntil(cache, 'eip155:11155111', DEV, 'qzv7hk2wmt.eth', { sleep: async (ms) => void slept.push(ms) });
    check('(1) refreshPrimaryNameUntil reads until the new name answers (3 reads, 4 s apart) and the cache then holds it, telling its listeners',
      got?.name === 'qzv7hk2wmt.eth' && reads === 3 && slept.join() === '4000,4000' && cache.get('eip155:11155111', DEV)?.name === 'qzv7hk2wmt.eth' && notified >= 1);
    let r2 = 0;
    const never = H.createPrimaryNameCache(async () => (r2++, { status: 'none' }));
    const last = await H.refreshPrimaryNameUntil(never, 'eip155:11155111', DEV, 'x.eth', { sleep: async () => undefined });
    check('(1) …bounded: at most 4 reads when the name never shows, the last answer returned', r2 === 4 && last?.status === 'none');
    // By behaviour: the runs of a registration (regular and smart), of the card's Done and of the smart account's
    // own name each re-read that name for its owner.
    const refreshProblem = async (overlay = null) => {
      for (const [name, owner, handle] of [
        ['register (regular): register, then the reverse record, then Done', HW.OWNER, `${HW.LABEL}.eth`],
        ['register (smart): one operation with the reverse record, then Done', HW.SMART, `${HW.LABEL}.eth`],
        ['card: registered and shown, then Done', HW.OWNER, `${HW.LABEL}.eth`],
        ['sub-name: shown for the smart account (its own reverse record)', HW.SMART, `smart.${HW.OWNED_LABEL}.eth`],
      ]) {
        const got = callsNamed(await handleRun(name, overlay), ['refreshPrimaryNameUntil']);
        if (JSON.stringify(got) !== JSON.stringify([['refreshPrimaryNameUntil', '#primaryNames', HW.SEPOLIA, owner, handle]])) return `${name}: ${JSON.stringify(got)}`;
      }
      return '';
    };
    const refreshFound = await refreshProblem();
    check('(1) the screen re-reads the owner’s name after a registration (and after the card’s Done and the smart account’s own name), never only clearing the cache (behaviour)',
      refreshFound === '' && !handleText.includes('primaryNames.forget('), refreshFound);
    await caughtByBehaviour('(1) no re-read of the name after a registration', refreshProblem, ['void refreshPrimaryNameUntil(primaryNames, caip2, rec.owner, rec.name);', 'void rec;']);
    const m = await handleMutant("    if (answer?.status === 'ok' && answer.name === name) return answer;", '    return answer;');
    let r3 = 0;
    const lag = H.createPrimaryNameCache(async () => (r3++ === 0 ? { status: 'none' } : { status: 'ok', name: 'a.eth', resolver: DEV }));
    await m.refreshPrimaryNameUntil(lag, 'eip155:11155111', DEV, 'a.eth', { sleep: async () => undefined });
    caught('(1) a refresh that stops after the first (lagging) answer', lag.get('eip155:11155111', DEV)?.status !== 'ok');
  }

  // (2) The main view scrolls to what it was opened for.
  {
    check('(2) every phase has its own ScrollView key, so a confirm or the review opens at its top',
      ['handle-success', 'handle-tx-confirm', 'handle-aa-confirm', 'handle-review', 'handle-main'].every((k) => screen.includes(`key="${k}"`)));
    const answerScrolls = await handleScrolls('check: the name is taken');
    check('(2) a refused Check brings the main view back scrolled to the answer (the refusal is wrapped in its anchor; the scroll by behaviour)',
      answerScrolls.join() === 'answer' &&
        /<View onLayout=\{\(e\) => onAnchorLayout\('answer', e\.nativeEvent\.layout\.y\)\}>\s*<WarningBox announce>\{formError\}<\/WarningBox>/.test(screen));
    check('(2) the main ScrollView scrolls to its pending anchor on layout (notice, card, answer, sub-name card) and a drag ends it',
      screen.includes('ref={mainScroll}') && /onScrollBeginDrag=\{\(\) => \{\s*pendingAnchor\.current = null;/.test(screen) &&
        ['notice', 'card', 'answer', 'sub'].every((a) => screen.includes(`onLayout={(e) => onAnchorLayout('${a}', e.nativeEvent.layout.y)}`)) &&
        screen.includes('    if (!pending || pending.anchor !== anchor) return;') && screen.includes('    mainScroll.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });') &&
        screen.includes('const ANCHOR_SETTLE_MS = 3_000;') && screen.includes('    else if (now > pending.until) {'));
    // By behaviour: where the main view scrolls when the screen returns to it, and the anchor a registration's
    // success view keeps for its Done.
    const anchorsProblem = async (overlay = null) => {
      for (const [name, want] of [
        ['prepare (regular): reverted', 'notice'],
        ['prepare (regular): Back from transaction 1', 'card'],
        ['check: the name is taken', 'answer'],
        ['card: registered and shown, then Done', 'sub'],
        ['renew (regular): the review, the approval, the renewal, then Done', 'names'],
      ]) {
        const got = (await handleScrolls(name, overlay)).join();
        if (got !== want) return `${name}: ${got}`;
      }
      const registered = setsOf(await handleRun('register (regular): register, then the reverse record, then Done', overlay), 'result').find((r) => r !== null);
      return registered?.anchor === 'sub' ? '' : `the registration's result: ${JSON.stringify(registered)}`;
    };
    const anchorsFound = await anchorsProblem();
    check('(2) returning to the main view sets its anchor (the notice when there is one, else the card); a failed Check anchors the answer; Done after a registration the sub-name card (behaviour)',
      anchorsFound === '', anchorsFound);
    await caughtByBehaviour('(2) every return to the main view anchored on the card', anchorsProblem,
      ["anchor: ScrollAnchor = message ? 'notice' : 'card'", "anchor: ScrollAnchor = message ? 'card' : 'card'"]);
  }

  // (3) After a step, the progress is read until it shows the step (bounded).
  {
    const stale = (p) => p.kind === 'prepare' && p.next === 0;
    const seq = (list) => { let i = 0; return async () => { const v = list[Math.min(i++, list.length - 1)]; if (v instanceof Error) throw v; return v; }; };
    const behind = { kind: 'prepare', next: 0, done: 0 };
    const ahead = { kind: 'prepare', next: 1, done: 1 };
    let slept = [];
    const sleep = async (ms) => void slept.push(ms);
    let out = await H.readProgressUntil(seq([behind, behind, behind, behind, behind, ahead]), stale, { sleep });
    check('(3) the endpoint catches up after 5 stale reads: read 6 times, 4 s apart, then stop at once',
      out.stale === false && out.progress.next === 1 && out.reads === 6 && slept.join() === '4000,4000,4000,4000,4000');
    slept = [];
    out = await H.readProgressUntil(seq([behind]), stale, { sleep });
    check('(3) never caught up: it keeps reading every 4 s for the whole 2 minutes (31 reads, 120 s of waiting), then says so — it no longer gives up after 16 s',
      out.stale === true && out.reads === 31 && slept.length === 30 && slept.reduce((a, b) => a + b, 0) === 120_000 && H.HANDLE_STEP_POLL_MS === 4_000 && H.HANDLE_STEP_POLL_MAX_MS === 120_000);
    slept = [];
    out = await H.readProgressUntil(seq([new Error('down'), new Error('down'), ahead]), stale, { sleep });
    check('(3) a failed read counts as not yet (a load-balanced endpoint can fail one read)', out.stale === false && out.reads === 3);
    const allFail = await rejection(() => H.readProgressUntil(seq([new Error('endpoint down')]), stale, { sleep: async () => undefined, maxMs: 8_000 }));
    check('(3) …and if no read ever succeeds, the last error is thrown (shown as a sentence)', allFail?.message === 'endpoint down');
    // By behaviour: after an included step the progress is read through readProgressUntil, and an endpoint that still
    // lags at its end is said so (the sentence names the transaction).
    {
      const trace = await handleRun('prepare (regular): included, but the endpoint has not caught up');
      const waited = trace.findIndex((e) => e[0] === 'call' && e[1] === 'waitForTx');
      const after = trace.slice(waited + 1);
      const polled = after.findIndex((e) => e[0] === 'call' && e[1] === 'readProgressUntil');
      const said = after.findIndex((e) => e[0] === 'set' && e[1] === 'notice' && e[2] === en['handle.tx.notSeen'].replace('{hash}', txOf(1)));
      check('(3) the screen polls with readProgressUntil and says when the endpoint still lags after 2 minutes (behaviour)',
        waited > 0 && polled >= 0 && said > polled && !/attempt < 4/.test(handleText), `${polled} ${said}`);
    }
    const m = await handleMutant('    if (waited + intervalMs > maxMs) break;', '    if (waited + intervalMs > 16_000) break;');
    const mo = await m.readProgressUntil(seq([behind]), stale, { sleep: async () => undefined });
    caught('(3) the old 4-read limit (giving up after 16 s)', mo.reads !== 31);
  }

  // (4) Call lines numbered by position only in a batch.
  {
    const prep = H.handleCallLines(RECORD, 'prepare');
    check('(4) a step with one call shows its line without a number (transaction 2 of 3 no longer reads "1.")',
      H.callLineTexts([prep[1]]).join() === prep[1] && H.callLineTexts([prep[2]])[0] === prep[2]);
    check('(4) a batch of several calls is numbered 1, 2, 3 in the order they run', H.callLineTexts(prep).map((l) => l.slice(0, 3)).join() === '1. ,2. ,3. ');
    // CallLines draws the lines above the fold, and the screen's folded call lines go through the same callLineTexts.
    check('(4) the confirm screens render the lines through callLineTexts',
      views.includes('{callLineTexts(lines).map((line, i) =>') && screen.includes('callLineTexts(j.lines)') && !views.includes('`${i + 1}. ${line}`') && !screen.includes('`${i + 1}. ${line}`'));
    const m = await handleMutant('  return lines.length === 1 ? [...lines] : lines.map((line, i) => `${i + 1}. ${line}`);', '  return lines.map((line, i) => `${i + 1}. ${line}`);');
    caught('(4) every line numbered "1." again', m.callLineTexts(['only']).join() !== 'only');
  }

  // (5) The screen gives the risk card the name's owner (risk.ts derives the resolver; check-approvals pins the lines).
  check('(5) both confirm screens pass the name’s owner to the risk card, so it can name that owner’s own resolver',
    screen.includes('<RiskWarnings url={quotedUrl} wallet={address} to={eoaQuote.to} data={eoaQuote.data} ensResolverOwner={jobNameOwner(job)} transfersSubmittedByOthers={false} />') &&
      // Since pass p26-emu2 finding 3 the smart-account card is aimed through aaRiskCall (a renewal's renew call); the owner is still passed.
      screen.includes('<RiskWarnings url={url} wallet={aaQuote.sender} to={aaRiskCall(job).to} data={aaRiskCall(job).data} ensResolverOwner={jobNameOwner(job)} transfersSubmittedByOthers={true} />'));

  // (6) The name's ownership token, not its 75–78-digit id.
  {
    const tokenId = BigInt('0x' + 'ab'.repeat(32));
    const change = (over) => ({ type: 'erc1155', callIndex: 0, direction: 'in', token: ENS_V2_SEPOLIA.ethRegistry, operator: ENS_V2_SEPOLIA.ethRegistrar, from: ethers.ZeroAddress, to: DEV, tokenId, amount: 1n, ...over });
    const line = (c, chainCaip2 = 'eip155:11155111') => describeAssetChanges([c], {}, { nativeSymbol: 'test ETH', hidden: false, chainCaip2 })[0].text;
    check('(6) the register preview says "You receive the name’s ownership token (ERC-1155) from ENS’s .eth registry (0xD4eB…A8B4)", with no token id',
      line(change({})) === `You receive ${ENS_NAME_TOKEN_PHRASE} (0xD4eB…A8B4)` && !line(change({})).includes(tokenId.toString()));
    check('(6) control: the same contract on mainnet, another contract, or 2 tokens keep the generic NFT line with its id',
      line(change({}), 'eip155:1').includes(`NFT #${tokenId}`) && line(change({ token: DEV_KERNEL })).includes(`NFT #${tokenId}`) && line(change({ amount: 2n })).includes(`2 × NFT #${tokenId}`));
  }

  // (7) The smart-account register review shows the pre-flight line; the pre-flight runs from the owner (the smart account).
  {
    const smart = H.newHandlePlan({
      quoted: { ...QUOTED, quote: { ...QUOTED.quote, owner: DEV_KERNEL }, resolver: { address: predictVerifiableProxyAddress(DEV_KERNEL, ensOwnedResolverSalt(DEV_KERNEL)), salt: ensOwnedResolverSalt(DEV_KERNEL), deployed: false } },
      signer: DEV, ownerKind: 'smart', createdAt: 1, random: fixedRandom,
    }).record;
    const seen = [];
    await H.preflightRegister(async (method, params) => { seen.push({ method, from: params[0]?.from }); return word(1n); }, smart);
    check('(7) for a smart owner the register pre-flight is an eth_call FROM the smart account’s address', seen.length === 1 && seen[0].method === 'eth_call' && same(seen[0].from, DEV_KERNEL));
    const markedProblem = async (overlay = null) => {
      const jobs = setsOf(await handleRun('register (smart): one operation with the reverse record, then Done', overlay), 'job').filter((j) => j !== null);
      return jobs[0]?.kind === 'register' && jobs[0].preflightOk === true ? '' : JSON.stringify(jobs[0] ?? null).slice(0, 200);
    };
    const markedFound = await markedProblem();
    check('(7) a register job opened after a passing pre-flight is marked (behaviour), and the smart-account review shows "Pre-flight passed…" (the regular one already did)',
      markedFound === '' &&
        /\.\.\.\(job\.kind === 'register' && job\.preflightOk \? \[\{ kind: 'line', text: t\('handle\.preflight\.ok'\) \} as const\] : \[\]\)/.test(screen), markedFound);
    await caughtByBehaviour('(7) a register job not marked after its pre-flight passed', markedProblem, ['{ ...next, preflightOk: true }', '{ ...next }']);
  }

  // (8) The Forget dialog: remove the approval afterwards.
  check('(8) the Forget dialog says the approval can be removed AFTERWARDS with the button this screen then offers (not "first")',
    /remove it afterwards with "Remove the USDC approval", which this screen offers once the registration is forgotten\./.test(en['handle.forget.body']) && !/Remove it first/.test(en['handle.forget.body']) &&
      en['handle.forget.body'].includes(`"${en['handle.button.revoke']}"`) && es['handle.forget.body'].includes(`«${es['handle.button.revoke']}»`) && !/antes con/.test(es['handle.forget.body']));

  // (9) The zero-approval Sent view states the result.
  // By behaviour: the regular account's revoke and the smart account's each name the account whose approval it was.
  const revokeProblem = async (overlay = null) => {
    for (const [name, who] of [['revoke (regular): the open approval set to 0, then Done', HW.OWNER], ["revoke (smart): the smart account's open approval set to 0", HW.SMART]]) {
      const shown = setsOf(await handleRun(name, overlay), 'result').find((r) => r !== null);
      if (shown?.body !== en['handle.revoke.done'].replace('{who}', who)) return `${name}: ${shown?.body}`;
    }
    return '';
  };
  const revokeFound = await revokeProblem();
  check('(9) the Sent view after "Remove the USDC approval" states what was done, for the account whose approval it was (behaviour)',
    en['handle.revoke.done'] === 'The USDC approval for the ENS registrar was set to 0: the registrar may no longer take USDC from {who}.' && revokeFound === '', revokeFound);
  await caughtByBehaviour('(9) the smart account\'s revoke named as the regular account\'s', revokeProblem, ['revokeOwner: owner,', 'revokeOwner: undefined,']);

  // (10) A sub-name that already points to the smart account.
  {
    const SUB = 'smart.shibawalletdemo.eth';
    // The Universal Resolver's resolve() answer: abi.encode(bytes result, address resolver), result = abi.encode(address).
    const answer = (addr) => coder.encode(['bytes', 'address'], [coder.encode(['address'], [addr]), DEV_RESOLVER]);
    const node = (addr) => async (method) => (method === 'eth_chainId' ? '0xaa36a7' : answer(addr));
    check('(10) readSubnameState: the record points to the smart account → points; elsewhere → that address',
      (await H.readSubnameState(node(DEV_KERNEL), SUB, DEV_KERNEL)).kind === 'points' &&
        (await H.readSubnameState(node(DEV), SUB, DEV_KERNEL)).address?.toLowerCase() === DEV.toLowerCase());
    const noResolver = async (method) => {
      if (method === 'eth_chainId') return '0xaa36a7';
      const e = new Error('execution reverted');
      e.data = sel('ResolverNotFound(bytes)') + coder.encode(['bytes'], ['0x1234']).slice(2);
      throw e;
    };
    check('(10) …no resolver (ResolverNotFound) or no address record (the zero address) → none (offered), a transport failure is thrown (the button stays)',
      (await H.readSubnameState(noResolver, SUB, DEV_KERNEL)).kind === 'none' && (await H.readSubnameState(node(ethers.ZeroAddress), SUB, DEV_KERNEL)).kind === 'none' &&
        (await rejection(() => H.readSubnameState(async () => { throw new Error('down'); }, SUB, DEV_KERNEL)))?.message === 'down');
    const mSub = await handleMutant("    if (reason === 'no-resolver' || reason === 'no-address') return { kind: 'none' };\n    throw e;", "    return { kind: 'none' };");
    caught('(10) a failed read taken as "no record" (it must keep the button and not claim anything)', (await rejection(() => mSub.readSubnameState(async () => { throw new Error('down'); }, SUB, DEV_KERNEL))) === null);
    check('(10) the screen shows "… already points to your smart account." instead of "Add the sub-name" when it does',
      /subName && subPoints\?\.kind === 'points' \? \(\s*\/\/ [^\n]*\n\s*<Note text=\{t\('handle\.sub\.already', \{ sub: subName \}\)\} theme=\{theme\} \/>\s*\) : \(/.test(screen) &&
        en['handle.sub.already'] === '{sub} already points to your smart account.');
  }

  // (11) One live region, changing only at the end of the wait.
  {
    const w = ensRegisterWindow(C);
    const wait = (now) => ({ kind: 'wait', readiness: H.handleRegisterReadiness(w, now), latest: now });
    const ready = { kind: 'ready', expiresAt: w.expiresAt, latest: C + 80n };
    check('(11) the live text is the same for every step of the wait (48 s and 12 s left), and changes once, to "… can be registered now"',
      H.handleCardLiveText(wait(C + 24n), 'x.eth') === H.handleCardLiveText(wait(C + 60n), 'x.eth') &&
        H.handleCardLiveText(ready, 'x.eth') === en['handle.card.ready'].replace('{name}', 'x.eth').replace('{until}', H.formatBlockTime(w.expiresAt)) &&
        H.handleCardLiveText(wait(C + 60n), 'x.eth') !== H.handleCardLiveText(ready, 'x.eth') && H.handleCardLiveText({ kind: 'prepare', next: 0, done: 0 }, 'x.eth') === null);
    const card = screen.slice(screen.indexOf('{record ? ('), screen.indexOf("{!record || p?.kind === 'expired'"));
    check('(11) the card has exactly one polite live region, holding that text; the countdown is a plain Text',
      (card.match(/accessibilityLiveRegion=/g) ?? []).length === 1 && /accessibilityLiveRegion="polite"[^>]*>\s*\{liveText\}/.test(card) &&
        card.includes('<Text style={[styles.hint, { color: theme.text }]}>{waitingSentence(record.name, p.readiness)}</Text>'));
    const m = await handleMutant("  if (progress?.kind === 'wait') return t('handle.card.waitingLive', { name });", "  if (progress?.kind === 'wait') return waitingSentence(name, progress.readiness);");
    caught('(11) the countdown back in the live region (re-announced every step)', m.handleCardLiveText(wait(C + 24n), 'x.eth') !== m.handleCardLiveText(wait(C + 60n), 'x.eth'));
  }

  // (12) Addresses said short, contracts on the confirm in full, the transaction id short.
  {
    const prep = H.handleCallLines({ ...RECORD, deploysResolver: false }, 'prepare');
    const spokenSet = H.spokenCallLine(prep[0], RECORD.resolver);
    check('(12) a call line is spoken with the owner short and the resolver (a contract) in full',
      spokenSet.includes('0x16DA…aC5C') && !spokenSet.includes(DEV) && spokenSet.includes(RECORD.resolver));
    const reg = H.spokenCallLine(H.handleCallLines(RECORD, 'register')[0], RECORD.resolver);
    check('(12) …the pinned registrar and reverse registrar stay in full (the confirm-screen rule)',
      reg.includes(ENS_V2_SEPOLIA.ethRegistrar) && H.spokenCallLine(H.handleCallLines(RECORD, 'register')[1]).includes(ENS_V2_SEPOLIA.v1ReverseRegistrar) && !reg.includes(DEV));
    check('(12) the revoke line and the Sent view say the account short', !H.spokenWithShortAddresses(en['handle.revoke.done'].replace('{who}', DEV)).includes(DEV));
    check('(12) the transaction id is spoken "Transaction id 0x1234…abcd"', H.spokenTxId('0x' + '12'.repeat(30) + 'abcd') === 'Transaction id 0x1212…abcd');
    check('(12) the screen speaks the short forms (call lines, owner rows, card sentences, sub-name notes, Sent body and transaction id) and keeps the visible text',
      views.includes('accessibilityLabel={spokenCallLine(line, resolver)}') &&
        screen.includes("<Row label={t('handle.row.owner')} value={record.owner} mono spoken={`${t('handle.row.owner')}: ${spokenShortAddress(record.owner)}`} theme={theme} />") &&
        // Phase 27 item 2: the smart-account confirm's owner row is spoken through handleOwnerRowSpoken (label + short address).
        screen.includes("spoken={handleOwnerRowSpoken('smart', activeAccount?.name, aaQuote.sender)}") &&
        screen.includes('<Text accessibilityLabel={spokenWithShortAddresses(result.body)}') && screen.includes('<View accessible accessibilityLabel={spokenTxId(result.txid)}>') &&
        (screen.match(/spoken=\{spokenWithShortAddresses\(t\('handle\.sub\.(intro|reverseNote)'/g) ?? []).length === 2);
    const m = await handleMutant('  if (keepFull.length === 0) return withShortAddresses(text);', '  if (keepFull.length >= 0) return text;');
    caught('(12) addresses spoken in full again', m.spokenCallLine(prep[0], RECORD.resolver).includes(DEV));
  }

  // (13) The sub-name placeholder no longer repeats the value or the caption.
  check('(13) the sub-name placeholder is not the pre-filled value and repeats no word of the caption',
    en['handle.sub.placeholder'] === 'One word: letters, digits or hyphens' && !en['handle.sub.placeholder'].toLowerCase().includes(H.HANDLE_SUB_LABEL_DEFAULT) &&
      !en['handle.sub.placeholder'].toLowerCase().includes('sub-name'));

  // (14) No change: Android's Alert title (see the report).

  // Follow-ups: the operation kind, the backup exclusion, the wipe.
  {
    // By behaviour: every operation the smart-account runs submit (a registration's steps, the sub-name, the renewal).
    const kinds = [];
    for (const name of ['prepare (smart): one operation, then the wait', 'register (smart): one operation with the reverse record, then Done', 'sub-name: shown for the smart account (its own reverse record)', 'renew (smart): the review, one batch, then Done']) {
      kinds.push(...callsNamed(await handleRun(name), ['sendAa']).map((c) => JSON.stringify(c[4])));
    }
    check('follow-up: a smart owner’s steps are sent as operation kind "handle" (the pending card: "from Wallet handle (ENS)") (behaviour)',
      kinds.length >= 4 && kinds.every((k) => k === '{"kind":"handle"}') && !handleText.includes("{ kind: 'other' }"), kinds.join());
  }
  check('follow-up: the prepared registration (with its secret) is never in a records backup', recordKindOfKey(H.HANDLE_PENDING_KEY) === null && !source('src/wallet/records-backup.ts').includes('handlePending'));
  // The wallet provider: WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const wallet = walletProviderText();
  check('follow-up: both wipe paths delete the prepared registrations',
    (wallet.match(/await resetPendingHandles\((store|AsyncStorage)\)\.catch\(\(\) => undefined\);/g) ?? []).length === 2 && wallet.includes("import { resetPendingHandles } from '../handle';"));
}

// ---------------------------------------------------------------------------
console.log('check-handle: renewing a name (phase 26 item 1, the app half)');
// ---------------------------------------------------------------------------
{
  // The engine's recorded renewal session (Sepolia, block 12100610 = 0xb8a402,
  // 2026-11-09; packages/chains-evm/test/fixtures/ens-renew-sepolia-2026-11-09.json),
  // read from there, with the payer's USDC balance and allowance and every
  // later answer from the fake state below.
  const RENEW_FIXTURE = JSON.parse(readFileSync(join(APP_ROOT, '../packages/chains-evm/test/fixtures/ens-renew-sepolia-2026-11-09.json'), 'utf8'));
  const ACCOUNT_1 = '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F';
  const KERNEL = '0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA';
  const GRACE = 2_419_200n;
  const DAYS28 = 2_419_200n;
  const SIM = 'eth_simulateV1';
  const renewer = new ethers.Interface([
    'function renew((string label, uint64 duration, bytes32 referrer) rd, address paymentToken)',
    'event NameRenewed(uint256 indexed tokenId, string label, uint64 duration, uint64 newExpiry, address paymentToken, bytes32 indexed referrer, uint256 amount)',
  ]);
  const erc20 = new ethers.Interface(['function approve(address spender, uint256 amount)']);
  const nameNotRenewable = ENS_REGISTER_ERROR_SELECTORS.nameNotRenewable + coder.encode(['string'], ['x']).slice(2);
  function renewNode(over = {}) {
    const st = { usdc: 59_465_902n, allowance: 0n, renewRevert: null, simulate: null, receipts: {}, stateAfter: null, ...over };
    const calls = [];
    const transport = async (method, params) => {
      calls.push(method === 'eth_call' ? `eth_call ${params[0].data.slice(0, 10)} ${params[1]}` : method);
      if (method === 'eth_getTransactionReceipt') return st.receipts[params[0]] ?? null;
      if (method === SIM) {
        if (!st.simulate) throw new Error('fake node: no simulation set');
        return st.simulate(params);
      }
      if (method === 'eth_call' && params[1] === 'latest') {
        const { to, data } = params[0];
        const s = data.slice(0, 10);
        if (s === SEL.balanceOf && same(to, ENS_V2_SEPOLIA_USDC.address)) return word(st.usdc);
        if (s === SEL.allowance && same(to, ENS_V2_SEPOLIA_USDC.address)) return word(st.allowance);
        if (s === sel('renew((string,uint64,bytes32),address)')) {
          if (st.renewRevert) {
            const err = new Error('RPC error 3: execution reverted (eth_call)');
            err.data = st.renewRevert;
            throw err;
          }
          return '0x';
        }
        if (s === SEL.getState && st.stateAfter) {
          const a = st.stateAfter;
          return coder.encode(['uint256', 'uint256', 'address', 'uint256', 'uint256'], [a.status, a.expiry, a.owner, 1n, 1n]);
        }
      }
      // getState read by readOwnedHandle / readEnsRenewalResult goes through sepoliaBlock: answer from the recording at its block.
      const key = `${method} ${JSON.stringify(params)}`;
      if (method === 'eth_call' && params[0].data.slice(0, 10) === SEL.getState && st.stateAfter) {
        const a = st.stateAfter;
        return coder.encode(['uint256', 'uint256', 'address', 'uint256', 'uint256'], [a.status, a.expiry, a.owner, 1n, 1n]);
      }
      const hit = RENEW_FIXTURE.recording[key];
      if (!hit) throw new Error(`fake node: no answer for ${key.slice(0, 160)}`);
      if (hit.error) throw Object.assign(new Error(hit.error.message), hit.error);
      return hit.result;
    };
    transport.calls = calls;
    transport.state = st;
    return transport;
  }

  // The quote, through the engine's own quoteEnsRenewal on the recording.
  const QZ = 'qzv7hk2wmt';
  const XK = 'xk9fdq4rvz';
  const qz = await H.quoteHandleRenewal(renewNode(), { label: QZ, payer: ACCOUNT_1, payerLabel: `Account 1 ${ACCOUNT_1}` });
  const engineQz = await quoteEnsRenewal(renewNode(), { label: QZ, duration: H.HANDLE_DURATION_SECONDS });
  check('renewal quote for qzv7hk2wmt.eth: the engine’s quote unchanged (price 613,701, expiry 1795492140 → 1797911340, holder Account 1), 28 days',
    H.HANDLE_DURATION_SECONDS === DAYS28 && qz.quote.total === FEE && qz.quote.currentExpiry === 1_795_492_140n && qz.quote.newExpiry === 1_797_911_340n &&
      same(qz.quote.holder, ACCOUNT_1) && qz.quote.duration === DAYS28 && JSON.stringify(qz.quote, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) ===
      JSON.stringify(engineQz, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) && qz.usdcBalance === 59_465_902n && qz.allowance === 0n);
  const xk = await H.quoteHandleRenewal(renewNode({ usdc: 24_298_753n }), { label: XK, payer: KERNEL, payerLabel: `Smart account ${KERNEL}` });
  check('renewal quote for xk9fdq4rvz.eth: held by the Kernel, 613,701, expiry 1795493244 → 1797912444',
    same(xk.quote.holder, KERNEL) && xk.quote.total === FEE && xk.quote.currentExpiry === 1_795_493_244n && xk.quote.newExpiry === 1_797_912_444n);
  check('a balance of exactly the price is enough', (await H.quoteHandleRenewal(renewNode({ usdc: FEE }), { label: QZ, payer: ACCOUNT_1, payerLabel: 'A' })).quote.total === FEE);
  const short = await rejection(() => H.quoteHandleRenewal(renewNode({ usdc: 500_000n }), { label: QZ, payer: ACCOUNT_1, payerLabel: `Account 1 ${ACCOUNT_1}` }));
  check('the USDC shortfall is refused with its exact sentence (ending "Nothing was sent.")',
    short instanceof H.HandleRefusal && short.message === `Not enough USDC: the renewal costs 0.613701 USDC and Account 1 ${ACCOUNT_1} holds 0.5 USDC (0.113701 USDC short). Nothing was sent.`,
    short?.message);
  const notRenewable = await rejection(() => H.quoteHandleRenewal(renewNode(), { label: 'shibawallet-fixture', payer: ACCOUNT_1, payerLabel: 'A' }));
  check('a never-registered name: the engine refuses (not-renewable) and the screen’s sentence says so',
    notRenewable?.reason === 'not-renewable' && H.describeRenewalError(notRenewable, 'shibawallet-fixture.eth') === 'shibawallet-fixture.eth cannot be renewed: the registry says it is not registered, or its grace period has ended. Nothing was sent.');

  // The plan, for both owner kinds, equal to the engine's planEnsRenewal.
  const regular = H.planHandleRenewal(qz, ACCOUNT_1, 'regular');
  const engineRegular = planEnsRenewal({ quote: qz.quote, payer: ACCOUNT_1 });
  const approveData = erc20.encodeFunctionData('approve', [ENS_V2_SEPOLIA.ethRegistrar, FEE]);
  const renewData = renewer.encodeFunctionData('renew', [[QZ, DAYS28, ethers.ZeroHash], ENS_V2_SEPOLIA_USDC.address]);
  const hexOf = (call) => (call ? toHex(call.data) : 'missing');
  check('regular account: the engine’s plan (payer = the account), sent as two transactions [[approve], [renew]]',
    JSON.stringify(regular.plan, (_k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? toHex(v) : v)) ===
      JSON.stringify(engineRegular, (_k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? toHex(v) : v)) &&
      regular.sends.length === 2 && regular.sends[0].length === 1 && regular.sends[1].length === 1 &&
      same(regular.sends[0][0].to, ENS_V2_SEPOLIA_USDC.address) && hexOf(regular.sends[0][0]) === approveData &&
      same(regular.sends[1][0].to, ENS_V2_SEPOLIA.ethRegistrar) && hexOf(regular.sends[1][0]) === renewData && regular.plan.payerIsHolder);
  const smart = H.planHandleRenewal(xk, KERNEL, 'smart');
  const engineSmart = planEnsRenewal({ quote: xk.quote, payer: KERNEL });
  check('smart account: the engine’s plan (payer = the Kernel), sent as ONE batch [[approve, renew]] in that order',
    smart.sends.length === 1 && smart.sends[0].length === 2 && hexOf(smart.sends[0][0]) === hexOf(engineSmart.renew.calls[0]) &&
      hexOf(smart.sends[0][1]) === hexOf(engineSmart.renew.calls[1]) && hexOf(smart.sends[0][1]) === renewer.encodeFunctionData('renew', [[XK, DAYS28, ethers.ZeroHash], ENS_V2_SEPOLIA_USDC.address]) &&
      same(smart.plan.payer, KERNEL) && smart.plan.payerIsHolder);
  check('the two call lines (exact approval; renew with the expiry moving)',
    regular.lines.length === 2 &&
      regular.lines[0] === `Approve exactly 0.613701 USDC (613701 base units) for the ENS registrar ${ENS_V2_SEPOLIA.ethRegistrar}, never more; Renew uses all of it` &&
      regular.lines[1] === `Renew ${QZ}.eth for 28 days at the ENS registrar ${ENS_V2_SEPOLIA.ethRegistrar}, which takes exactly 0.613701 USDC; its expiry moves from 2026-11-24 03:49:00 UTC to 2026-12-22 03:49:00 UTC`,
    JSON.stringify(regular.lines));
  check('the prompt titles', H.handlePromptTitle('renewApprove', { name: 'qzv7hk2wmt.eth' }) === 'Approve the USDC for renewing qzv7hk2wmt.eth (transaction 1 of 2)' &&
    H.handlePromptTitle('renew', { name: 'qzv7hk2wmt.eth' }) === 'Approve renewing qzv7hk2wmt.eth (transaction 2 of 2)' &&
    H.handlePromptTitle('renew', { name: 'xk9fdq4rvz.eth', smart: true }) === 'Approve renewing xk9fdq4rvz.eth from your smart account');

  // Every engine reason as a sentence.
  const want = {
    'not-renewable': 'a.eth cannot be renewed: the registry says it is not registered, or its grace period has ended. Nothing was sent.',
    duration: 'a.eth cannot be renewed for 28 days: the new expiry would not be valid (D). Nothing was sent.',
    'price-mismatch': 'The registrar’s renewal price for a.eth did not match the wallet’s own calculation (D), so the renewal was not offered. Nothing was sent.',
    'payment-token': 'The ENS registrar does not accept Circle’s Sepolia USDC for this renewal (D). Nothing was sent.',
    'wrong-chain': 'The network endpoint does not serve Ethereum Sepolia (D), so nothing was read further. Nothing was sent.',
    'deployment-mismatch': 'The ENS contracts on Sepolia no longer match what this wallet was written against (D). Nothing was sent.',
    'invalid-label': 'a.eth is not a name this wallet can renew: the registrar does not price it. Nothing was sent.',
  };
  const { EnsRegisterError } = await import('@shiba-wallet/chains-evm');
  const badReasons = Object.entries(want).filter(([reason, text]) => H.describeRenewalError(new EnsRegisterError(reason, 'D'), 'a.eth') !== text);
  check('the seven engine reasons, each a full sentence ending "Nothing was sent."', badReasons.length === 0 && Object.values(want).every((s) => s.endsWith('Nothing was sent.')), JSON.stringify(badReasons));
  check('…and their Spanish drafts exist with the same placeholders',
    Object.keys(en).filter((k) => k.startsWith('handle.renew.')).every((k) => typeof es[k] === 'string' && es[k] !== k &&
      JSON.stringify([...en[k].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()) === JSON.stringify([...es[k].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort())));

  // The expiry line, registered and in grace.
  check('the expiry line of a registered name', H.handleExpiryLine({ state: 'registered', expiry: 1_795_492_140n, graceEndsAt: 1_795_492_140n + GRACE }) === 'Expires on 2026-11-24 03:49:00 UTC.');
  check('the expiry line inside the grace period', H.handleExpiryLine({ state: 'grace', expiry: 1_795_492_140n, graceEndsAt: 1_795_492_140n + GRACE }) === 'Expired on 2026-11-24 03:49:00 UTC; it can still be renewed until 2026-12-22 03:49:00 UTC.');
  const owners = [{ address: ACCOUNT_1, kind: 'regular' }, { address: KERNEL, kind: 'smart' }];
  const now = BigInt(RENEW_FIXTURE.block.timestamp);
  const ownedAs = async (stateAfter) => H.readOwnedHandle(renewNode({ stateAfter }), QZ, owners);
  const reg = await ownedAs({ status: 2, expiry: 1_795_492_140n, owner: ACCOUNT_1 });
  const grace = await ownedAs({ status: 0, expiry: now - 86_400n, owner: KERNEL });
  check('readOwnedHandle: registered to Account 1 → its expiry and grace end; in grace held by the Kernel → the grace line, owner kind smart',
    reg?.state === 'registered' && reg.ownerKind === 'regular' && reg.expiry === 1_795_492_140n && reg.graceEndsAt === 1_795_492_140n + GRACE &&
      grace?.state === 'grace' && grace.ownerKind === 'smart' && same(grace.owner, KERNEL));
  check('readOwnedHandle: past the grace period, or held by someone else → not listed',
    (await ownedAs({ status: 0, expiry: now - GRACE - 1n, owner: ACCOUNT_1 })) === null && (await ownedAs({ status: 2, expiry: now + 10n, owner: DEV })) === null);
  check('the label of a primary name: second-level .eth only', H.ownedLabelOfName('qzv7hk2wmt.eth') === QZ && H.ownedLabelOfName('smart.qzv7hk2wmt.eth') === null && H.ownedLabelOfName(null) === null);

  // The pre-flight: one call → eth_call; approve + renew → eth_simulateV1.
  const okSim = (params) => [{ calls: params[0].blockStateCalls[0].calls.map(() => ({ status: '0x1', returnData: '0x', gasUsed: '0x1', logs: [] })) }];
  const node1 = renewNode();
  const p1 = await H.preflightRenewal(node1, ACCOUNT_1, regular.sends[1]);
  check('pre-flight of renew alone: an eth_call of renew from the payer against the latest block', p1.kind === 'ok' && p1.via === 'eth_call' &&
    node1.calls.includes(`eth_call ${renewData.slice(0, 10)} latest`) && !node1.calls.includes(SIM));
  const p2 = await H.preflightRenewal(renewNode({ renewRevert: nameNotRenewable }), ACCOUNT_1, regular.sends[1]);
  check('…a NameNotRenewable revert is told apart', p2.kind === 'not-renewable' && H.renewPreflightSentence(p2, 'a.eth') === want['not-renewable']);
  let simParams = null;
  const node3 = renewNode({ simulate: (params) => { simParams = params; return okSim(params); } });
  const p3 = await H.preflightRenewal(node3, KERNEL, smart.sends[0]);
  check('pre-flight of the batch: approve then renew simulated together from the payer (eth_simulateV1, one block)', p3.kind === 'ok' && p3.via === 'eth_simulateV1' &&
    simParams[0].blockStateCalls[0].calls.length === 2 && simParams[0].blockStateCalls[0].calls.every((c) => same(c.from, KERNEL)) &&
    simParams[0].blockStateCalls[0].calls[1].input === toHex(smart.sends[0][1].data));
  const p4 = await H.preflightRenewal(renewNode({ simulate: (params) => [{ calls: [{ status: '0x1', returnData: '0x', gasUsed: '0x1', logs: [] }, { status: '0x0', returnData: nameNotRenewable, gasUsed: '0x1' }] }] }), KERNEL, smart.sends[0]);
  check('…a reverting renew in the batch is not-renewable (custom error data)', p4.kind === 'not-renewable', JSON.stringify(p4));
  const p5 = await H.preflightRenewal(renewNode(), ACCOUNT_1, [regular.sends[0][0]]);
  check('…a call list that does not end in renew is refused', p5.kind === 'failed');

  // The gate: no prompt when the pre-flight fails.
  let prompted = 0;
  const g1 = await H.gateRenewal({ name: 'a.eth', preflight: async () => ({ kind: 'failed', reason: 'R' }), authorize: async () => { prompted += 1; return true; } });
  const g2 = await H.gateRenewal({ name: 'a.eth', preflight: async () => ({ kind: 'ok', via: 'eth_call' }), authorize: async () => { prompted += 1; return true; } });
  check('the gate: a failed pre-flight stops before the prompt with its sentence; a passing one prompts once',
    g1.kind === 'stopped' && g1.text === 'The renewal of a.eth did not pass its pre-flight in the latest block, so no device check was shown. Nothing was sent. Technical detail: R' && g2.kind === 'authorized' && prompted === 1);

  // The read-back: the receipt's NameRenewed log and the registry's new expiry.
  const TX = '0x' + 'ab'.repeat(32);
  const tokenId = BigInt(ethers.id(QZ));
  const mkLog = (label, newExpiry) => {
    const enc = renewer.encodeEventLog('NameRenewed', [tokenId, label, DAYS28, newExpiry, ENS_V2_SEPOLIA_USDC.address, ethers.ZeroHash, FEE]);
    return { address: ENS_V2_SEPOLIA.ethRegistrar, topics: enc.topics, data: enc.data };
  };
  const readNode = renewNode({ receipts: { [TX]: { status: '0x1', logs: [mkLog('other-name', 1n), mkLog(QZ, 1_797_911_340n)] } }, stateAfter: { status: 2, expiry: 1_797_911_340n, owner: ACCOUNT_1 } });
  const out = await H.readHandleRenewalResult(readNode, regular.plan, TX);
  check('read-back: the NameRenewed log for this label (another label’s skipped) and the expiry read again, exact',
    out.logged?.label === QZ && out.logged.newExpiry === 1_797_911_340n && out.logged.amount === FEE && out.result.extended && out.result.exact && out.result.expiry === 1_797_911_340n);
  check('the success sentence', H.renewalDoneSentence('qzv7hk2wmt.eth', regular.plan, out) ===
    'qzv7hk2wmt.eth now expires on 2026-12-22 03:49:00 UTC, read back from the .eth registry (before this renewal: 2026-11-24 03:49:00 UTC). The registrar’s NameRenewed log in the transaction: 28 days for 0.613701 USDC, new expiry 2026-12-22 03:49:00 UTC.');
  const stale = await H.readHandleRenewalResult(renewNode({ receipts: { [TX]: { status: '0x1', logs: [] } }, stateAfter: { status: 2, expiry: 1_795_492_140n, owner: ACCOUNT_1 } }), regular.plan, TX);
  check('…a registry that does not show the new expiry yet is "not extended" (the screen reads again, then says so)', !stale.result.extended && stale.logged === null);

  // The screen's renewal, by behaviour (the screen run under Node, handle-trace.mjs), and its views by their text.
  const screen = source('src/screens/HandleScreen.tsx');
  const RENEW_REGULAR = 'renew (regular): the review, the approval, the renewal, then Done';
  const RENEW_SMART = 'renew (smart): the review, one batch, then Done';
  // A renew job: the renewal gate (its pre-flight against the latest block) before the spending check and the
  // prompt, on both paths; a gate that stops it leaves no prompt and nothing signed.
  const renewGateProblem = async (overlay = null) => {
    const order = (trace) => callsNamed(trace, ['gateRenewal', 'preflightRenewal', 'spendingGateForQuote', 'requireLocalAuth', 'signWith']).map((c) => c[0]).join();
    const regular = afterPress(await handleRun(RENEW_REGULAR, overlay), 'Approve and send', 2);
    if (!order(regular).startsWith('gateRenewal,preflightRenewal,spendingGateForQuote,requireLocalAuth,signWith')) return `regular, step 2: ${order(regular)}`;
    const smart = afterPress(await handleRun(RENEW_SMART, overlay), 'Approve and send');
    if (!order(smart).startsWith('gateRenewal,preflightRenewal,spendingGateForQuote,requireLocalAuth,signWith')) return `smart: ${order(smart)}`;
    for (const name of ["renew (regular): the renewal's gate stops it, no prompt", 'renew (smart): the gate stops it, no prompt']) {
      const trace = await handleRun(name, overlay);
      const last = afterPress(trace, 'Approve and send', name.includes('(regular)') ? 2 : 1);
      if (!callsNamed(last, ['gateRenewal']).length || callsNamed(last, ['spendingGateForQuote', 'requireLocalAuth', 'signWith']).length) return `${name}: ${order(last)}`;
    }
    return '';
  };
  const renewGateFound = await renewGateProblem();
  check('screen: a renew job runs the renewal gate (pre-flight, then the spending check and prompt) before anything else (behaviour)', renewGateFound === '', renewGateFound);
  await caughtByBehaviour('screen: the renewal\'s pre-flight not asked before the prompt', renewGateProblem,
    ['preflight: () => preflightRenewal(node, payer, j.calls)', "preflight: async () => ({ kind: 'ok', via: 'eth_call' })"]);
  // The smart account renews in ONE operation of both calls; the regular account approves first (transaction 1 of 2),
  // then renews (2 of 2), each its own transaction.
  const batchProblem = async (overlay = null) => {
    const smart = await handleRun(RENEW_SMART, overlay);
    const ops = callsNamed(smart, ['prepareAaCalls', 'sendAa']);
    const datas = (calls) => calls.map((c) => c.data).join();
    if (ops.length !== 2 || datas(ops[0][3]) !== `${HW.DATA.renewApprove},${HW.DATA.renew}` || ops[0][2] !== HW.OWNER) return `smart: ${JSON.stringify(ops).slice(0, 300)}`;
    const regular = await handleRun(RENEW_REGULAR, overlay);
    const sends = callsNamed(regular, ['prepareEvmSend']).map((c) => [c[3], c[5]].join());
    const jobs = setsOf(regular, 'job').filter((j) => j !== null).map((j) => `${j.kind}:${j.path}:${j.position?.index}/${j.position?.count}:${j.calls.length}`);
    return sends.join(';') === `${HW.USDC},${HW.DATA.renewApprove};${HW.REGISTRAR},${HW.DATA.renew}` && jobs.join() === 'renewApprove:eoa:1/2:1,renew:eoa:2/2:1'
      ? '' : `regular: ${sends.join(';')} ${jobs.join()}`;
  };
  const batchFound = await batchProblem();
  check('screen: the smart account renews in ONE batch, the regular account approves first (transaction 1 of 2) (behaviour)', batchFound === '', batchFound);
  await caughtByBehaviour('screen: the smart account\'s renewal opened as the regular account\'s two transactions', batchProblem,
    ["kind: 'renew', path: 'aa'", "kind: 'renew', path: 'eoa'"]);
  {
    // Nothing stored by a renewal, and no key read but inside the device prompt's approval: in both renewal runs, no
    // stored registration is written or removed from the press of "Renew", and every signature follows a prompt
    // approved since the last press.
    const problems = [];
    for (const name of [RENEW_REGULAR, RENEW_SMART]) {
      const trace = await handleRun(name);
      const from = afterPress(trace, 'Renew for 28 days');
      const stored = callsNamed(from, ['savePendingHandle', 'forgetPendingHandle', 'resetPendingHandles']);
      if (stored.length) problems.push(`${name}: ${JSON.stringify(stored).slice(0, 120)}`);
      let prompted = false;
      for (const e of from) {
        if (e[0] === 'press') prompted = false;
        if (e[0] === 'call' && e[1] === 'requireLocalAuth') prompted = true;
        if (e[0] === 'call' && e[1] === 'signWith' && !prompted) problems.push(`${name}: a signature with no prompt`);
      }
    }
    check('screen: the renewal stores nothing (no pending record, no secure store, no vault) and reads no key outside the prompt (behaviour)',
      problems.length === 0 && !/readSecureItem|createKeyVault|SecureStore/.test(handleText), problems.join('; '));
  }
  check('screen: the renewal review shows the price, both expiries, the payer, the calls, the pre-flight, the preview and the risk card, and Continue only after the pre-flight passed',
    /phase === 'renew-review' && renewal/.test(screen) && screen.includes("t('handle.renew.price'") && screen.includes("t('handle.renew.row.new')") &&
      screen.includes("t('handle.renew.row.payer')") && screen.includes('<CallLines lines={rp.lines}') && screen.includes('renewPreflightSentence(preflight, q.name)') &&
      /<RiskWarnings url=\{renewal\.url\} wallet=\{rp\.plan\.payer\} to=\{rp\.plan\.renew\.calls\[1\]!\.to\}/.test(screen) && screen.includes('batch={rp.plan.renew.calls.map(') &&
      screen.includes("disabled={preflight.kind !== 'ok'}"));
  {
    // The review, by behaviour: quoted from the engine for the account that holds the name, planned, and
    // pre-flighted from that account, before the review opens.
    const trace = await handleRun(RENEW_REGULAR);
    const steps = callsNamed(afterPress(trace, 'Renew for 28 days'), ['quoteHandleRenewal', 'planHandleRenewal', 'preflightRenewal']).slice(0, 3);
    const opened = trace.findIndex((e) => e[0] === 'set' && e[1] === 'phase' && e[2] === 'renew-review');
    const preflighted = trace.findIndex((e) => e[0] === 'call' && e[1] === 'preflightRenewal');
    check('screen: "Your names" shows the expiry line and "Renew for 28 days"; the review is quoted from the engine and pre-flighted before it opens (the order by behaviour)',
      screen.includes('{handleExpiryLine(row.value)}') && screen.includes("t('handle.renew.button', { days: HANDLE_DURATION_DAYS })") &&
        steps.map((c) => c[0]).join() === 'quoteHandleRenewal,planHandleRenewal,preflightRenewal' && steps[0][2]?.payer === HW.OWNER && steps[2][2] === HW.OWNER &&
        preflighted > 0 && opened > preflighted, JSON.stringify(steps).slice(0, 300));
  }
  // The USDC a register or a renew takes is counted by the spending check; a smart batch prepared from another
  // account than the payer is refused before any prompt.
  const outflowProblem = async (overlay = null) => {
    const counted = async (name, n) => callsNamed(afterPress(await handleRun(name, overlay), 'Approve and send', n), ['spendingGateForQuote'])[0]?.[1]?.quoteOutflows;
    const want = (amount) => JSON.stringify([{ amount: `${amount}n`, token: HW.USDC }]);
    const register = JSON.stringify(await counted('register (regular): register, then the reverse record, then Done', 1));
    const renew = JSON.stringify(await counted(RENEW_REGULAR, 2));
    const approve = await counted(RENEW_REGULAR, 1);
    if (register !== want(HW.FEE) || renew !== want(HW.RENEW_FEE) || approve !== undefined) return `register ${register}, renew ${renew}, its approval ${JSON.stringify(approve)}`;
    const other = await handleRun('renew (smart): the batch prepared from another sender is refused', overlay);
    const notices = setsOf(other, 'notice').filter((n) => n !== null);
    return callsNamed(other, ['requireLocalAuth', 'signWith']).length === 0 && typeof notices.at(-1) === 'string' && notices.at(-1).endsWith(`\n${en['handle.renew.smartUnavailable'].replace('{name}', `${HW.SMART_OWNED_LABEL}.eth`)}`)
      ? '' : `another sender: ${JSON.stringify(notices)}`;
  };
  const outflowFound = await outflowProblem();
  check('screen: the renewal counts its USDC against the spending check (register and renew) and its smart batch is checked against the payer (behaviour)', outflowFound === '', outflowFound);
  await caughtByBehaviour('screen: the renewal\'s USDC not counted by the spending check', outflowProblem,
    ["if (j.kind === 'renew' && j.renewal) return j.renewal.plan.total;", "if (j.kind === 'renew' && j.renewal) return null;"]);
  await caughtByBehaviour('screen: a smart batch from another sender than the payer accepted', outflowProblem, ['q.sender.toLowerCase() !== ', 'false && q.sender.toLowerCase() !== ']);
  const handleSrc = source('src/wallet/handle.ts');
  const renewalSrc = handleSrc.slice(handleSrc.indexOf('// Renewal (phase 26 item 1, the app half)'));
  check('handle.ts: the renewal section calls the engine (quoteEnsRenewal, planEnsRenewal, readEnsRenewalResult, decodeEnsNameRenewedLogs) and writes nothing to storage',
    ['quoteEnsRenewal(', 'planEnsRenewal(', 'readEnsRenewalResult(', 'decodeEnsNameRenewedLogs(', 'ensIsRenewableState(', 'simulateAssetChanges('].every((f) => renewalSrc.includes(f)) &&
      !/writeStoreItem|removeStoreItem|STORE_KEYS|savePendingHandle/.test(renewalSrc.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));

  // In-suite mutants (each must be caught).
  {
    const m = await handleMutant('  if (usdcBalance < quote.total) {\n    throw new HandleRefusal(\n      t(\'handle.renew.usdc\'', '  if (false) {\n    throw new HandleRefusal(\n      t(\'handle.renew.usdc\'');
    caught('renewal: the USDC shortfall check removed', (await rejection(() => m.quoteHandleRenewal(renewNode({ usdc: 1n }), { label: QZ, payer: ACCOUNT_1, payerLabel: 'A' }))) === null);
  }
  {
    const m = await handleMutant("    sends: payerKind === 'smart' ? [[approve, renew]] : [[approve], [renew]],", '    sends: [[approve], [renew]],');
    caught('renewal: the smart account sends two operations instead of one batch', m.planHandleRenewal(xk, KERNEL, 'smart').sends.length !== 1);
  }
  {
    const m = await handleMutant("      return { kind: 'ok', via: 'eth_call' };\n    } catch (e) {", "      return { kind: 'ok', via: 'eth_call' };\n    } catch (e) {\n      return { kind: 'ok', via: 'eth_call' };");
    caught('renewal: a reverting eth_call pre-flight treated as passed', (await m.preflightRenewal(renewNode({ renewRevert: nameNotRenewable }), ACCOUNT_1, regular.sends[1])).kind === 'ok');
  }
  {
    const m = await handleMutant("  const pre = await deps.preflight();\n  if (pre.kind !== 'ok') return { kind: 'stopped', text: renewPreflightSentence(pre, deps.name) };",
      "  await deps.authorize();\n  const pre = await deps.preflight();\n  if (pre.kind !== 'ok') return { kind: 'stopped', text: renewPreflightSentence(pre, deps.name) };");
    let n = 0;
    await m.gateRenewal({ name: 'a', preflight: async () => ({ kind: 'failed', reason: 'R' }), authorize: async () => { n += 1; return true; } });
    caught('renewal: the device prompt shown before the pre-flight', n > 0);
  }
  {
    const m = await handleMutant("    ? t('handle.renew.expired', { date: formatBlockTime(owned.expiry), until: formatBlockTime(owned.graceEndsAt) })", "    ? t('handle.renew.expired', { date: formatBlockTime(owned.expiry), until: formatBlockTime(owned.expiry) })");
    caught('renewal: the grace line names the expiry as the last renewal time', m.handleExpiryLine({ state: 'grace', expiry: 1_795_492_140n, graceEndsAt: 1_795_492_140n + GRACE }) !== H.handleExpiryLine({ state: 'grace', expiry: 1_795_492_140n, graceEndsAt: 1_795_492_140n + GRACE }));
  }
  {
    const m = await handleMutant('  const holder = owners.find((o) => sameAddress(o.address, state.latestOwner));', '  const holder = owners[0];');
    caught('renewal: a name held by someone else listed as this wallet’s', (await m.readOwnedHandle(renewNode({ stateAfter: { status: 2, expiry: now + 10n, owner: DEV } }), QZ, owners)) !== null);
  }
  {
    const m = await handleMutant('  const logged = decodeEnsNameRenewedLogs(logs).find((l) => l.label === plan.label) ?? null;', '  const logged = decodeEnsNameRenewedLogs(logs)[0] ?? null;');
    caught('renewal: another label’s NameRenewed log read as this one', (await m.readHandleRenewalResult(readNode, regular.plan, TX)).logged?.label !== QZ);
  }
  {
    const m = await handleMutant("      case 'not-renewable':\n        return t('handle.renew.refusal.notRenewable', { name });", "      case 'not-renewable':\n        return t('handle.renew.refusal.other', { name, detail: '' });");
    caught('renewal: the not-renewable reason shown as a generic failure', m.describeRenewalError(new EnsRegisterError('not-renewable', 'D'), 'a.eth') !== want['not-renewable']);
  }
  {
    const m = await handleMutant("  if (calls.length === 1) {\n    try {\n      await node('eth_call'", "  if (calls.length === 0) {\n    try {\n      await node('eth_call'");
    caught('renewal: the batch pre-flight used for renew alone (no eth_call)', (await m.preflightRenewal(renewNode({ simulate: okSim }), ACCOUNT_1, regular.sends[1])).via !== 'eth_call');
  }

  // -------------------------------------------------------------------------
  // Pass p26-emu2 findings 2, 3, 5, 8 and 10 (the renewal's views).
  console.log('check-handle: the p26-emu2 findings on the renewal’s views');
  const HASH = '0x' + 'ab'.repeat(32);
  // Finding 2: the Kernel renewal's success view shows the UserOperation hash beside the bundle transaction.
  check('finding 2: the operation hash spoken short, "UserOperation hash 0xabab…abab"', H.spokenUserOpHash(HASH) === 'UserOperation hash 0xabab…abab', H.spokenUserOpHash(HASH));
  // By behaviour: the smart account's renewal shows the bundle's transaction and the operation's hash.
  const userOpProblem = async (overlay = null) => {
    const shown = setsOf(await handleRun(RENEW_SMART, overlay), 'result').find((r) => r !== null);
    return shown?.txid === HW.BUNDLE_TX_HASH && shown?.userOpHash === HW.USER_OP_HASH && shown?.explorerUrl === `https://sepolia.etherscan.io/tx/${HW.BUNDLE_TX_HASH}`
      ? '' : JSON.stringify(shown).slice(0, 300);
  };
  const userOpFound = await userOpProblem();
  check('finding 2 (screen): onAaApprove hands the userOpHash to afterStep, the result keeps it (behaviour), and the success view shows it (label, value, one short spoken stop) and gives it to the note field',
    userOpFound === '' &&
      handleText.includes('useState<{ txid: string; explorerUrl: string | null; userOpHash?: string; title: string; body: string; anchor?: ScrollAnchor } | null>(null)') &&
      /\{result\.userOpHash \? \(\s*<View accessible accessibilityLabel=\{spokenUserOpHash\(result\.userOpHash\)\}>[\s\S]{0,300}\{t\('send\.aa\.userOpHash'\)\}[\s\S]{0,400}\{result\.userOpHash\}/.test(screen) &&
      screen.includes('<TransactionNoteField network={caip2} txid={result.txid} userOpHash={result.userOpHash ?? null} />'), userOpFound);
  await caughtByBehaviour('finding 2: the operation hash not kept with the result', userOpProblem, [': null, userOpHash });', ': null });']);
  // Finding 3: the smart-account renewal confirm's one-operation heading and the risk card on the renew call.
  check('finding 3: the batch heading, exact ("One operation, all-or-nothing: (1) approve exactly 0.613701 USDC for ENS’s registrar, (2) the renewal of xk9fdq4rvz.eth for 28 days. …")',
    H.renewalBatchHeading(smart.plan) === 'One operation, all-or-nothing: (1) approve exactly 0.613701 USDC for ENS’s registrar, (2) the renewal of xk9fdq4rvz.eth for 28 days. If the renewal would fail, the approval is undone with it.',
    H.renewalBatchHeading(smart.plan));
  const riskCall = H.renewalRiskCall(smart.sends[0]);
  check('finding 3: the risk card describes the renew call to ENS’s pinned registrar (selector 0x2d06649b), not the batch’s first call (the USDC approval)',
    smart.sends[0].length === 2 && same(smart.sends[0][0].to, ENS_V2_SEPOLIA_USDC.address) && riskCall === smart.sends[0][1] &&
      same(riskCall.to, ENS_V2_SEPOLIA.ethRegistrar) && toHex(riskCall.data.slice(0, 4)) === '0x2d06649b' &&
      H.renewalRiskCall([smart.sends[0][0]]) === null);
  check('finding 3 (screen): the smart-account confirm shows the heading for a renewal batch and aims RiskWarnings at aaRiskCall (renewalRiskCall for a renewal)',
    /\{job\.kind === 'renew' && job\.renewal && job\.calls\.length > 1 \? \(\s*<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>\{renewalBatchHeading\(job\.renewal\.plan\)\}<\/Text>/.test(screen) &&
      screen.includes("const aaRiskCall = (j: Job): Call => (j.kind === 'renew' ? renewalRiskCall(j.calls) ?? j.calls[0]! : j.calls[0]!);") &&
      screen.includes('<RiskWarnings url={url} wallet={aaQuote.sender} to={aaRiskCall(job).to} data={aaRiskCall(job).data} ensResolverOwner={jobNameOwner(job)} transfersSubmittedByOthers={true} />') &&
      !screen.includes('to={job.calls[0]!.to} data={job.calls[0]!.data}'));
  // Finding 5: "Your names" names the holder as Activity does, with the short address.
  const activitySrc = source('src/wallet/activity-sentences.ts');
  check('finding 5: the holder’s label — "Account 1" for the regular account, "Account 1’s smart account" for its Kernel (the wording Activity uses), null without a name',
    H.handleOwnerAccountLabel('regular', 'Account 1') === 'Account 1' && H.handleOwnerAccountLabel('smart', 'Account 1') === 'Account 1’s smart account' &&
      H.handleOwnerAccountLabel('smart', '') === null && H.handleOwnerAccountLabel('regular', undefined) === null &&
      activitySrc.includes('add(smart, `${a.name}’s smart account`)'));
  check('finding 5: one spoken stop with the short address ("Owner of the name: Account 1’s smart account, 0xD31c…D8FA"; without a name the short address alone)',
    H.handleOwnerRowSpoken('smart', 'Account 1', KERNEL) === 'Owner of the name: Account 1’s smart account, 0xD31c…D8FA' &&
      H.handleOwnerRowSpoken('regular', 'Account 1', ACCOUNT_1) === 'Owner of the name: Account 1, 0x772e…F44F' &&
      H.handleOwnerRowSpoken('regular', null, ACCOUNT_1) === 'Owner of the name: 0x772e…F44F');
  check('finding 5 (screen): the "Your names" owner row shows the label with the short address under it and is spoken through handleOwnerRowSpoken; the full 42-character value is gone',
    screen.includes('value={handleOwnerAccountLabel(row.value.ownerKind, activeAccount?.name) ?? spokenShortAddress(row.value.owner)}') &&
      screen.includes('sub={handleOwnerAccountLabel(row.value.ownerKind, activeAccount?.name) === null ? null : spokenShortAddress(row.value.owner)}') &&
      screen.includes('spoken={handleOwnerRowSpoken(row.value.ownerKind, activeAccount?.name, row.value.owner)}') &&
      !screen.includes('value={row.value.owner}'));
  // Finding 8: the renewal's approval transaction on step 2 and on the success view.
  check('finding 8: the approval hash spoken short, "Approval transaction: 0xabab…abab"', H.spokenApprovalTx(HASH) === 'Approval transaction: 0xabab…abab');
  // By behaviour: the approval's hash is set once it is included, before the renew step is quoted, and set back to
  // null on the way back to the main view.
  const approvalProblem = async (overlay = null) => {
    const trace = await handleRun(RENEW_REGULAR, overlay);
    const set = trace.findIndex((e) => e[0] === 'set' && e[1] === 'renewApproveTxid' && e[2] === txOf(1));
    const renewQuoted = trace.findIndex((e) => e[0] === 'call' && e[1] === 'prepareEvmSend' && e[2][2] === HW.REGISTRAR);
    const forgotten = afterPress(trace, 'Done').some((e) => e[0] === 'set' && e[1] === 'renewApproveTxid' && e[2] === null);
    return set > 0 && renewQuoted > set && forgotten ? '' : `set at ${set}, the renew step quoted at ${renewQuoted}, forgotten ${forgotten}`;
  };
  const approvalFound = await approvalProblem();
  check('finding 8 (screen): the approval is remembered when it is included (before the renew step opens), shown on the renew step and on the success view, and forgotten on the way back (the state by behaviour)',
    approvalFound === '' &&
      /\{job\.kind === 'renew' && renewApproveTxid \? \(\s*<Text accessibilityLabel=\{spokenApprovalTx\(renewApproveTxid\)\}[^>]*>\{t\('staking\.success\.approvalTx', \{ hash: renewApproveTxid \}\)\}<\/Text>/.test(screen) &&
      /\{renewApproveTxid \? \(\s*<Text accessibilityLabel=\{spokenApprovalTx\(renewApproveTxid\)\}[^>]*>\{t\('staking\.success\.approvalTx', \{ hash: renewApproveTxid \}\)\}<\/Text>/.test(screen.slice(screen.indexOf("phase === 'success' && result"))), approvalFound);
  await caughtByBehaviour('finding 8: the approval\'s hash not remembered', approvalProblem, ['setRenewApproveTxid(sent.txid);', 'void sent;']);
  await caughtByBehaviour('finding 8: the approval\'s hash kept on the way back', approvalProblem, ['setRenewApproveTxid(null);', 'void 0;']);
  // Finding 10: each renewal review row is one spoken stop.
  check('finding 10: a review row spoken as one stop, "label: value"', H.reviewRowSpoken('New expiry', '2026-12-22 03:49:00 UTC') === 'New expiry: 2026-12-22 03:49:00 UTC');
  {
    const review = screen.slice(screen.indexOf("if (phase === 'renew-review' && renewal)"), screen.indexOf("if (phase === 'review' && quoted)"));
    const rows = review.match(/<Row [^\n]*/g) ?? [];
    check('finding 10 (screen): every Row of the renewal review carries a spoken label (expiry rows via reviewRowSpoken, the pinned contracts in full)',
      rows.length === 6 && rows.every((r) => r.includes('spoken={')) &&
        review.includes("spoken={reviewRowSpoken(t('handle.row.registrar'), ENS_V2_SEPOLIA.ethRegistrar)}") &&
        review.includes("spoken={reviewRowSpoken(t('handle.row.usdc'), HANDLE_USDC.address)}"), `${rows.length} rows`);
  }
  // In-suite mutants for these findings.
  {
    const m = await handleMutant('  return calls.find((c) => c.to.toLowerCase() === registrar) ?? null;', '  return calls[0] ?? null;');
    caught('finding 3: the risk card aimed at the batch’s first call again (the approval)', m.renewalRiskCall(smart.sends[0]) !== smart.sends[0][1]);
  }
  {
    const m = await handleMutant("  return kind === 'smart' ? t('handle.renew.ownerSmart', { name }) : name;", '  return name;');
    caught('finding 5: the Kernel named as the regular account', m.handleOwnerAccountLabel('smart', 'Account 1') === 'Account 1');
  }
  {
    const m = await handleMutant("  return `${t('send.aa.userOpHash')} ${short}`;", "  return `${t('send.aa.userOpHash')} ${hash}`;");
    caught('finding 2: the operation hash spoken in full again', m.spokenUserOpHash(HASH) !== H.spokenUserOpHash(HASH));
  }
  {
    const m = await handleMutant("  return t('staking.success.approvalTx', { hash: short });", "  return t('staking.success.approvalTx', { hash });");
    caught('finding 8: the approval hash spoken in full again', m.spokenApprovalTx(HASH) !== H.spokenApprovalTx(HASH));
  }
  {
    const m = await handleMutant('  return `${label}: ${value}`;', '  return value;');
    caught('finding 10: a review row spoken without its label (two stops again)', m.reviewRowSpoken('New expiry', 'x') !== 'New expiry: x');
  }
}

// ---------------------------------------------------------------------------
// Phase 27 item 2: the busy state, the account labels on the renewal's rows,
// the spoken "Renew" buttons (pass p27-emu1 findings 3, 4 and 5)
// ---------------------------------------------------------------------------
{
  console.log('check-handle: phase 27 item 2 (the busy state, the account labels, the spoken Renew buttons)');
  const ACCOUNT_1 = '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F';
  const KERNEL = '0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA';
  const screen = source('src/screens/HandleScreen.tsx');
  // Finding 3: the smart-account confirm's Approve under the pre-prompt guard. The order by behaviour (the screen run
  // under Node, handle-trace.mjs): after the press, the guard runs the handler, the bundler's check (with the session's
  // bundler and the quote of the confirm), the guard's "final" stage, then the gates of the job (a registration's
  // register gate, a renewal's renewal gate), the spending check and the device prompt.
  const guardOrder = async (overlay = null) => {
    const problems = [];
    for (const [name, gate] of [['prepare (smart): one operation, then the wait', null], ['register (smart): one operation with the reverse record, then Done', 'gateRegister'],
      ['renew (smart): the review, one batch, then Done', 'gateRenewal']]) {
      const trace = await handleRun(name, overlay);
      const quote = setsOf(trace, 'aaQuote').filter((q) => q !== null).at(-1);
      const after = afterPress(trace, 'Approve and send');
      const events = after.filter((e) => e[0] === 'call').map((e) => (e[1] === 'step' ? `step:${e[2][0]}` : e[1]));
      const want = ['guard.run', 'checkAaQuoteBeforeApproval', 'step:final', ...(gate ? [gate] : []), 'spendingGateForQuote', 'requireLocalAuth'];
      const at = want.map((n) => events.indexOf(n));
      const asked = callsNamed(after, ['checkAaQuoteBeforeApproval']);
      if (!at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])) || JSON.stringify(asked) !== JSON.stringify([['checkAaQuoteBeforeApproval', '#bundler', quote]])) {
        problems.push(`${name}: ${events.slice(0, 10).join()}`);
      }
    }
    return problems.join('; ');
  };
  const guardFound = await guardOrder();
  check('finding 3: the smart-account step runs under the guard — the bundler check, then "final", then the pre-flight, spending check and prompt (the order by behaviour)',
    screen.includes('const prePrompt = usePrePromptGuard();') &&
      screen.includes('const onAaApprove = () => void prePrompt.guard.run((step) => aaApproveGuarded(step));') && guardFound === '', guardFound);
  for (const [what, ...ways] of [
    ['the confirm calling the handler outside the guard', ['const onAaApprove = () => void prePrompt.guard.run((step) => aaApproveGuarded(step));', 'const onAaApprove = () => void aaApproveGuarded(() => {});']],
    ['"final" never set', ["step('final');", 'void step;']],
    ['the bundler check dropped', ['await checkAaQuoteBeforeApproval(bundle.bundler, aaQuote);', 'await Promise.resolve();']],
  ]) {
    await caughtByBehaviour(`finding 3: ${what}`, guardOrder, ...ways);
  }
  check('finding 3: the smart-account confirm disables Approve and Back while the guard runs and shows the busy line under Approve',
    screen.includes("<Button title={t('handle.tx.send')} onPress={onAaApprove} disabled={prePrompt.stage !== 'idle'} />\n            <PrePromptCheckNote stage={prePrompt.stage} />") &&
      screen.includes("onPress={() => backToMain(null)} disabled={prePrompt.stage !== 'idle'} />") && !screen.includes('onPress={() => void onAaApprove()}'));
  // Finding 4: the rows that name an account.
  check('finding 4: an account row shows the label with the short address under it ("Account 1’s smart account" / "0xD31c…D8FA"), or the short address alone without a name',
    JSON.stringify(H.handleAccountRowParts('smart', 'Account 1', KERNEL)) === JSON.stringify({ value: 'Account 1’s smart account', sub: '0xD31c…D8FA' }) &&
      JSON.stringify(H.handleAccountRowParts('regular', 'Account 1', ACCOUNT_1)) === JSON.stringify({ value: 'Account 1', sub: '0x772e…F44F' }) &&
      JSON.stringify(H.handleAccountRowParts('regular', '', ACCOUNT_1)) === JSON.stringify({ value: '0x772e…F44F', sub: null }));
  check('finding 4: "Paid by" is one spoken stop with the label and the short address; the owner row’s sentence unchanged',
    H.handleAccountRowSpoken('Paid by', 'smart', 'Account 1', KERNEL) === 'Paid by: Account 1’s smart account, 0xD31c…D8FA' &&
      H.handleAccountRowSpoken('Paid by', 'regular', 'Account 1', ACCOUNT_1) === 'Paid by: Account 1, 0x772e…F44F' &&
      H.handleAccountRowSpoken('Paid by', 'regular', null, ACCOUNT_1) === 'Paid by: 0x772e…F44F' &&
      H.handleOwnerRowSpoken('smart', 'Account 1', KERNEL) === 'Owner of the name: Account 1’s smart account, 0xD31c…D8FA');
  check('finding 4 (screen): the smart-account confirm’s owner row and the review’s "Paid by" row use the label (no bare full address as their value)',
    screen.includes("{...handleAccountRowParts('smart', activeAccount?.name, aaQuote.sender)}") &&
      screen.includes("spoken={handleOwnerRowSpoken('smart', activeAccount?.name, aaQuote.sender)}") &&
      screen.includes('{...handleAccountRowParts(rp.payerKind, activeAccount?.name, rp.plan.payer)}') &&
      screen.includes("spoken={handleAccountRowSpoken(t('handle.renew.row.payer'), rp.payerKind, activeAccount?.name, rp.plan.payer)}") &&
      !screen.includes("<Row label={t('handle.row.owner')} value={aaQuote.sender} mono") &&
      !screen.includes("<Row label={t('handle.renew.row.payer')} value={rp.plan.payer} mono") &&
      // The pinned contracts on the review stay in full.
      screen.includes("<Row label={t('handle.row.registrar')} value={ENS_V2_SEPOLIA.ethRegistrar} mono spoken={reviewRowSpoken(t('handle.row.registrar'), ENS_V2_SEPOLIA.ethRegistrar)} theme={theme} />"));
  // Finding 5: each "Renew for 28 days" button names its name for screen readers.
  check('finding 5: the spoken label names the name ("Renew qzv7hk2wmt.eth for 28 days"; visible text unchanged)',
    H.handleRenewButtonLabel('qzv7hk2wmt.eth') === 'Renew qzv7hk2wmt.eth for 28 days' && H.handleRenewButtonLabel('xk9fdq4rvz.eth') === 'Renew xk9fdq4rvz.eth for 28 days' &&
      en['handle.renew.button'] === 'Renew for {days} days');
  check('finding 5 (screen): the "Your names" button keeps its title and gets the per-name spoken label',
    screen.includes("title={t('handle.renew.button', { days: HANDLE_DURATION_DAYS })}\n                      accessibilityLabel={handleRenewButtonLabel(row.value.name)}"));
  {
    const m = await handleMutant("  return t('handle.renew.buttonLabel', { name, days: HANDLE_DURATION_DAYS });", "  return t('handle.renew.button', { days: HANDLE_DURATION_DAYS });");
    caught('finding 5: the two Renew buttons spoken the same again', m.handleRenewButtonLabel('qzv7hk2wmt.eth') === m.handleRenewButtonLabel('xk9fdq4rvz.eth'));
  }
  {
    const m = await handleMutant("  return label === null ? { value: spokenShortAddress(address), sub: null } : { value: label, sub: spokenShortAddress(address) };",
      '  return { value: address, sub: null };');
    caught('finding 4: the row shows the bare full address again', m.handleAccountRowParts('smart', 'Account 1', KERNEL).value === KERNEL);
  }
}

// Pass p27-emu2 finding 5: a cancelled device prompt on the Wallet handle
// screen showed an alert titled "Back" ("Authentication cancelled.") where
// Send, Staking, Swap, Bridge and Lend title it "Not sent". The screen now
// uses the same title through the existing table entry sessions.notSent
// (tx('Not sent')), and no alert on the screen is titled "Back" any more.
{
  // By behaviour (the screen run under Node, handle-trace.mjs): a cancelled device prompt on the regular account's
  // and on the smart account's confirm, for a registration step and for a renewal, shows the one alert titled "Not
  // sent" with the prompt's message, and no run of the screen shows an alert titled "Back".
  const cancelProblem = async (overlay = null) => {
    for (const name of ['prepare (regular): the prompt cancelled', 'prepare (smart): the prompt cancelled', 'register (regular): the prompt cancelled', 'renew (smart): the prompt cancelled']) {
      const alerts = callsNamed(await handleRun(name, overlay), ['Alert.alert']).map((c) => [c[1], c[2]]);
      if (JSON.stringify(alerts) !== JSON.stringify([[en['sessions.notSent'], 'Authentication cancelled.']])) return `${name}: ${JSON.stringify(alerts)}`;
    }
    const titledBack = [];
    for (const [name, scenario] of Object.entries(handleScenarios())) {
      const trace = (await runHandleScenario(scenario, { overlay })).filter((e) => e[0] === 'call' && e[1] === 'Alert.alert' && e[2][0] === en['send.back']);
      if (trace.length) titledBack.push(name);
    }
    return titledBack.length ? `titled "Back": ${titledBack.join(', ')}` : '';
  };
  const cancelFound = await cancelProblem();
  check('finding 5 (pass p27-emu2): a cancelled device prompt is titled "Not sent" like Send, Staking, Swap, Bridge and Lend, and no alert on the screen is titled "Back" (behaviour)',
    cancelFound === '' && !handleText.includes("t('send.back'), auth.message"), cancelFound);
  check('finding 5 (pass p27-emu2): the title is the existing table entry ("Not sent" / Spanish "No se envió"), no new string id',
    en['sessions.notSent'] === 'Not sent' && es['sessions.notSent'] === 'No se envió');
  await caughtByBehaviour('finding 5 — the cancel alert titled "Back" again', cancelProblem,
    ["if (!auth.ok) Alert.alert(tx('Not sent'), auth.message);", "if (!auth.ok) Alert.alert(t('send.back'), auth.message);"],
    ["present(tx('Not sent'), outcome.message);", "present(t('send.back'), outcome.message);"]);
}

console.log(`\ncheck-handle: ${passed} passed, ${failed} failed (${mutantsCaught} mutants)`);
process.exit(failed === 0 ? 0 : 1);
