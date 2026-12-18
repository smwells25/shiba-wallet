// Phase 29 item 2, slice p29-G: the "an earlier operation is still waiting"
// guard. Exercises, with FAKE transports only (no network, nothing signed
// against a live chain, nothing broadcast):
//
//  1. the pure rules of src/wallet/lanes.ts (which lane a record is on,
//     the state of a record from what was read, the verdict for a lane, the
//     "place used by another operation" classification);
//  2. the guard through src/wallet/aa.ts end to end: a real
//     createAaClient over a fake node and a fake bundler, the app's real
//     pending registry over an in-memory store, a first operation recorded
//     with its nonce before it is handed to the bundler, a second one
//     refused before anything is signed (at the check before the device
//     prompt, at the Review notice and at sendAa), and let through once the
//     lane moved on; the fail-closed and fail-open rules;
//  3. the bundlers' refusals for the same cause in describeAaError;
//  4. the guarded paths, by source;
//  5. mutants: each rule above broken on purpose in a scratch copy of the
//     module, and the check that would catch it.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-lanes.mjs
//
// The owner key derives from the standard BIP-39 test mnemonic
// ("abandon ... about"), whose addresses are public knowledge.

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import { ENTRYPOINT_V07, selector, toHex } from '@shiba-wallet/chains-evm';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as lanes from '../src/wallet/lanes.ts';
import * as aa from '../src/wallet/aa.ts';
import * as pending from '../src/wallet/pending-transactions.ts';
import { en } from '../src/i18n/en.ts';

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// ---------------------------------------------------------------------------
// Mutants: a scratch copy of a module with one rule changed, its relative
// imports pointed back at the real files (or at another mutant, `links`).
// ---------------------------------------------------------------------------
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MUTANT_DIR = join(dirname(fileURLToPath(import.meta.url)), `.mutants-lanes-${process.pid}`);
let mutantCount = 0;
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
function writeMutant(relPath, from, to, links = {}) {
  const original = readFileSync(join(APP_ROOT, relPath), 'utf8');
  if (!original.includes(from)) throw new Error(`mutation anchor not found in ${relPath}: ${from}`);
  let source = original.replace(from, to);
  for (const [spec, url] of Object.entries(links)) source = source.split(`from '${spec}'`).join(`from '${url}'`);
  const originalDir = dirname(join(APP_ROOT, relPath));
  source = source.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);
  mkdirSync(MUTANT_DIR, { recursive: true });
  mutantCount += 1;
  const file = join(MUTANT_DIR, `m${mutantCount}-${relPath.split('/').pop()}`);
  writeFileSync(file, source);
  return pathToFileURL(file).href;
}
const importMutant = (relPath, from, to, links) => import(writeMutant(relPath, from, to, links));
/** aa.ts running on a mutant of lanes.ts. */
async function aaOnMutantLanes(from, to) {
  const lanesUrl = writeMutant('src/wallet/lanes.ts', from, to);
  return { aaM: await importMutant('src/wallet/aa.ts', '', '', { './lanes.ts': lanesUrl }), lanesM: await import(lanesUrl) };
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const CHAIN = 'eip155:11155111';
const FACTORY = '0x' + '55'.repeat(20);
const IMPL = '0x' + '66'.repeat(20);
const SENDER = '0x' + '77'.repeat(20);
const OTHER_SENDER = '0x' + '78'.repeat(20);
const RECIPIENT = '0x' + 'aa'.repeat(20);
const AMOUNT = 123_456_789n;
const MIN = 60 * 1000;
const H = (n) => `0x${n.toString(16).padStart(64, '0')}`;
const sel = (signature) => toHex(selector(signature));
const pad32 = (address) => '0x' + '0'.repeat(24) + address.slice(2).toLowerCase();
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const KEY = 'shiba-wallet.pending-tx.v1';

const seed = mnemonicToSeed('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);

function memStore() {
  const map = new Map();
  return { map, getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
}
const opsIn = (store) => {
  const text = store.map.get(KEY);
  return text ? pending.parseRegistry(text).records.filter((r) => r.kind === 'userop') : [];
};
/** Moves every stored record's sentAt back by `ms` (the records age without waiting). */
function ageRecords(store, ms) {
  const reg = JSON.parse(store.map.get(KEY));
  for (const r of reg.records) r.sentAt -= ms;
  store.map.set(KEY, JSON.stringify(reg));
}

/**
 * A fake chain: the node serves what prepareAaSend reads, and
 * EntryPoint.getNonce from `state.sequence` (key 0; 'throw' makes the read
 * fail). The bundler estimates, accepts eth_sendUserOperation (answering the
 * hash this phone recorded for that nonce, as a real bundler answers the
 * operation's own hash), and answers the receipt and the by-hash lookup from
 * `state` ('throw' makes them fail).
 */
function fakeChain() {
  const state = { sequence: 7n, receipt: null, byHash: null, sent: [], calls: [], store: null };
  const node = async (method, params) => {
    state.calls.push(`node:${method}`);
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_getBalance') return '0x' + (10n ** 18n).toString(16);
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x3b9aca00';
    if (method === 'eth_getCode') {
      const [address] = params;
      if (same(address, FACTORY)) return '0x6001';
      if (same(address, IMPL)) return '0x6002';
      return '0x';
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, FACTORY) && data.startsWith(sel('accountImplementation()'))) return pad32(IMPL);
      if (same(to, FACTORY) && data.startsWith(sel('getAddress(address,uint256)'))) return pad32(SENDER);
      if (same(to, IMPL) && data.startsWith(sel('entryPoint()'))) return pad32(ENTRYPOINT_V07);
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        state.calls.push('getNonce');
        if (state.sequence === 'throw') throw new Error('fake node: getNonce unavailable');
        return '0x' + state.sequence.toString(16).padStart(2, '0');
      }
      throw new Error(`fake node: unexpected eth_call ${data.slice(0, 10)}`);
    }
    throw new Error(`fake node: unexpected method ${method}`);
  };
  const bundler = async (method, params) => {
    state.calls.push(`bundler:${method}`);
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_supportedEntryPoints') return [ENTRYPOINT_V07];
    if (method === 'eth_estimateUserOperationGas') return { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x333' };
    if (method === 'eth_sendUserOperation') {
      state.sent.push(params[0]);
      const nonce = BigInt(params[0].nonce).toString();
      const mine = state.store ? opsIn(state.store).find((r) => r.nonce === nonce) : null;
      return mine ? mine.userOpHash : H(0xabc);
    }
    if (method === 'eth_getUserOperationReceipt') {
      if (state.receipt === 'throw') throw new Error('fake bundler: receipt unavailable');
      return state.receipt;
    }
    if (method === 'eth_getUserOperationByHash') {
      if (state.byHash === 'throw') throw new Error('fake bundler: lookup unavailable');
      return state.byHash;
    }
    throw new Error(`fake bundler: unexpected method ${method}`);
  };
  return { state, node, bundler };
}
function bundleOn(chain, module = aa) {
  return module.createAaClient({
    nodeUrl: 'https://node.example',
    bundlerUrl: 'https://bundler.example',
    factory: FACTORY,
    chainId: 11155111n,
    transportFor: (url) => (url === 'https://node.example' ? chain.node : chain.bundler),
  });
}
const settle = (p) => p.then(() => null, (e) => e);

// ---------------------------------------------------------------------------
// 1. The pure rules (lanes.ts)
// ---------------------------------------------------------------------------
console.log('check-lanes: 1. the pure rules (src/wallet/lanes.ts)');
{
  const full = (5n << 64n) | 9n;
  check('a nonce splits into its key (upper 192 bits) and its sequence (lower 64 bits)',
    lanes.laneKeyOfNonce(full) === 5n && lanes.sequenceOfNonce(full) === 9n && lanes.laneKeyOfNonce(7n) === 0n && lanes.sequenceOfNonce(7n) === 7n);
  check('the lane moved past an operation only when its sequence is ABOVE the operation\'s (equal = not yet included)',
    lanes.laneMovedPast(8n, 7n) === true && lanes.laneMovedPast(7n, 7n) === false && lanes.laneMovedPast(6n, 7n) === false);
  check('the waiting age is the pending card\'s "most likely dropped" age (ten minutes)',
    lanes.LANE_WAITING_AGE_MS === pending.USEROP_UNKNOWN_AFTER_MS && pending.USEROP_UNKNOWN_AFTER_MS === 10 * MIN);

  const root = { chain: CHAIN, sender: SENDER, key: 0n };
  const rec = (over = {}) => ({ chain: CHAIN, sender: SENDER, origin: 'send', nonceKey: '0', nonce: '7', sentAt: 0, ...over });
  check('a record is on its lane: same network, sender (any case) and key',
    lanes.recordIsOnLane(rec({ sender: SENDER.toUpperCase().replace('0X', '0x') }), root) &&
      !lanes.recordIsOnLane(rec({ chain: 'eip155:84532' }), root) && !lanes.recordIsOnLane(rec({ sender: OTHER_SENDER }), root) &&
      !lanes.recordIsOnLane(rec({ nonceKey: '5', nonce: ((5n << 64n) | 1n).toString() }), root) &&
      lanes.recordIsOnLane(rec({ nonceKey: '5', nonce: ((5n << 64n) | 1n).toString() }), { ...root, key: 5n }));
  check('an OLD record (no nonce) is on the root lane, and on any other owner lane checked',
    lanes.recordIsOnLane(rec({ nonceKey: undefined, nonce: undefined }), root) && lanes.recordIsOnLane(rec({ nonceKey: undefined, nonce: undefined }), { ...root, key: 9n }));
  check('an OLD record of a session-key path (session-op, recurring-payment, dca-swap) is on no owner lane',
    ['session-op', 'recurring-payment', 'dca-swap'].every((origin) => !lanes.recordIsOnLane(rec({ origin, nonceKey: undefined, nonce: undefined }), root)));
  check('an inconsistent pair counts as on the lane (the stricter side)', lanes.recordIsOnLane(rec({ nonceKey: '1', nonce: '7' }), root));
  check('recordLaneNonce: key and sequence from a stored pair; null for none or an inconsistent pair',
    lanes.recordLaneNonce(rec())?.sequence === 7n && lanes.recordLaneNonce(rec())?.key === 0n &&
      lanes.recordLaneNonce({}) === null && lanes.recordLaneNonce({ nonceKey: '1', nonce: '7' }) === null);

  const T = 100 * MIN;
  const young = rec({ sentAt: T - 2 * MIN });
  const old = rec({ sentAt: T - 11 * MIN });
  const oldNoNonce = { sentAt: T - 11 * MIN };
  const youngNoNonce = { sentAt: T - 2 * MIN };
  const S = (r, reads) => lanes.laneRecordState(r, reads, T);
  const table = [
    ['a receipt read: included', S(young, { receipt: true, laneSequence: 7n }), 'included'],
    ['lane above, receipt null: place used by another operation', S(young, { laneSequence: 8n, receipt: false }), 'place-used'],
    ['lane above, receipt not read: moved past', S(young, { laneSequence: 8n }), 'moved-past'],
    ['lane equal, young: waiting', S(young, { laneSequence: 7n }), 'waiting'],
    ['lane equal, old, the bundler reports it: held', S(old, { laneSequence: 7n, bundlerReports: true }), 'held'],
    ['lane equal, old, the bundler does not: dropped', S(old, { laneSequence: 7n, bundlerReports: false }), 'dropped'],
    ['lane equal, old, the bundler read failed: unchecked-old', S(old, { laneSequence: 7n, bundlerReports: null }), 'unchecked-old'],
    ['lane read failed, receipt null, young: waiting', S(young, { laneSequence: null, receipt: false }), 'waiting'],
    ['lane and receipt reads failed, young: unchecked-young', S(young, { laneSequence: null, receipt: null }), 'unchecked-young'],
    ['old record, receipt null, young: waiting', S(youngNoNonce, { receipt: false }), 'waiting'],
    ['old record, receipt failed, young: unchecked-young', S(youngNoNonce, { receipt: null }), 'unchecked-young'],
    ['old record, receipt failed, the bundler reports it: held', S(youngNoNonce, { receipt: null, bundlerReports: true }), 'held'],
    ['old record, old, receipt null, the bundler does not report it: dropped', S(oldNoNonce, { receipt: false, bundlerReports: false }), 'dropped'],
    ['old record, old, every read failed: unchecked-old', S(oldNoNonce, { receipt: null, bundlerReports: null }), 'unchecked-old'],
  ];
  for (const [name, got, want] of table) check(`laneRecordState: ${name}`, got === want, `got ${got}`);
  check('only waiting and held occupy a lane',
    ['waiting', 'held'].every(lanes.stateOccupiesLane) && !['included', 'place-used', 'moved-past', 'dropped', 'unchecked-young', 'unchecked-old'].some(lanes.stateOccupiesLane));
  check('the age boundary: exactly ten minutes old is no longer young', !lanes.recordIsYoung({ sentAt: T - 10 * MIN }, T) && lanes.recordIsYoung({ sentAt: T - 10 * MIN + 1 }, T));

  const N = (r, reads) => lanes.nextLaneRead(r, reads, T);
  check('nextLaneRead: a record with a nonce asks the lane first, and nothing more when the lane decides',
    N(young, {}) === 'lane' && N(young, { laneSequence: 8n }) === null && N(young, { laneSequence: 7n }) === null);
  check('nextLaneRead: an old-enough record on an unmoved lane asks the bundler\'s lookup, once',
    N(old, { laneSequence: 7n }) === 'bundler' && N(old, { laneSequence: 7n, bundlerReports: false }) === null);
  check('nextLaneRead: a failed lane read or an old record asks the receipt, then the lookup only when old',
    N(young, { laneSequence: null }) === 'receipt' && N(young, { laneSequence: null, receipt: false }) === null &&
      N(oldNoNonce, {}) === 'receipt' && N(oldNoNonce, { receipt: false }) === 'bundler' && N(youngNoNonce, { receipt: null }) === null);

  const V = (...states) => lanes.laneVerdict(states.map((state, i) => ({ record: i, state })));
  check('laneVerdict: busy when any record occupies the lane (over an unchecked one)', V('unchecked-young', 'held').kind === 'busy' && V('unchecked-young', 'held').record === 1);
  check('laneVerdict: unchecked (fail closed) when a young record could not be checked', V('dropped', 'unchecked-young').kind === 'unchecked');
  check('laneVerdict: free when nothing occupies it and nothing young is unchecked (an unchecked-old record lets it through)',
    V().kind === 'free' && V('included', 'place-used', 'moved-past', 'dropped', 'unchecked-old').kind === 'free');
  check('placeUsedByAnother: only with a stored nonce and the lane above it',
    lanes.placeUsedByAnother(rec(), 8n) && !lanes.placeUsedByAnother(rec(), 7n) && !lanes.placeUsedByAnother({}, 8n));
}

// ---------------------------------------------------------------------------
// 2. The guard end to end (aa.ts with the real pending registry)
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 2. the guard through aa.ts (fake node and bundler, the real pending registry)');
const store = memStore();
const chain = fakeChain();
chain.state.store = store;
const stopRecorder = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(store));
const bundle = bundleOn(chain);
{
  const q0 = await aa.prepareAaSend(bundle, owner.address, RECIPIENT, AMOUNT);
  check('a quote made by prepareAaCalls carries its lane (registered beside it): the root lane of its sender',
    aa.aaQuoteLane(q0)?.key === 0n && same(aa.aaQuoteLane(q0)?.sender ?? '', SENDER) && aa.aaQuoteLane(q0)?.chain === CHAIN);
  check('nothing recorded: the check before approval passes, and makes no extra read', (await settle(aa.checkAaQuoteBeforeApproval(bundle.bundler, q0))) === null);
  const before = chain.state.calls.length;
  check('nothing recorded: the guard asks the network nothing', (await aa.checkAaLaneFree(aa.aaQuoteLane(q0))).kind === 'free' && chain.state.calls.length === before);
  const r0 = await aa.sendAa(bundle, owner, q0, { kind: 'send' });
  const recs = opsIn(store);
  check('the first operation is recorded with the nonce it was signed for (key "0", nonce "7"), before it was handed over',
    recs.length === 1 && recs[0].nonceKey === '0' && recs[0].nonce === '7' && recs[0].userOpHash === r0.userOpHash.toLowerCase() && chain.state.sent.length === 1);
}
let earlierHash = opsIn(store)[0]?.userOpHash ?? '';
{
  // The first is still waiting: the lane still reads 7, no receipt.
  const q1 = await aa.prepareAaSend(bundle, owner.address, RECIPIENT, AMOUNT + 1n);
  const estimatesBefore = chain.state.calls.filter((c) => c === 'bundler:eth_estimateUserOperationGas').length;
  const e1 = await settle(aa.checkAaQuoteBeforeApproval(bundle.bundler, q1));
  check('a second operation while the first waits: refused at the check before the device prompt (AaLaneBusyError, busy)',
    aa.isAaLaneBusyError(e1) && e1.reason === 'busy' && e1.signed === false && e1.earlier === earlierHash, String(e1?.message));
  check('…nothing estimated, signed or sent for it',
    chain.state.calls.filter((c) => c === 'bundler:eth_estimateUserOperationGas').length === estimatesBefore && chain.state.sent.length === 1);
  const notice = await aa.aaQuoteLaneNotice(q1);
  check('the Review notice says so before Approve (exact English)', notice === en['aa.lane.reviewNotice'] && notice.startsWith('An earlier operation from this account is still waiting to be included, so this one cannot be sent yet'));
  const e2 = await settle(aa.sendAa(bundle, owner, q1, { kind: 'send' }));
  check('sendAa refuses it too (the last line, before signing): nothing sent', aa.isAaLaneBusyError(e2) && chain.state.sent.length === 1);
  const d = aa.describeAaError(e2, { accountType: q1.accountType, deployed: q1.deployed, sender: q1.sender });
  check('describeAaError: the guard\'s title and sentence, "Nothing was signed or sent.", and the earlier operation\'s short hash',
    d?.title === 'An earlier operation is still waiting.' &&
      d.detail.startsWith('An earlier operation from this account is still waiting to be included. Check it under Activity and try again once it is included. Nothing was signed or sent.') &&
      d.detail.includes(`${earlierHash.slice(0, 6)}…${earlierHash.slice(-4)}`));
  check('no user-facing word "nonce" or "lane" in the refusal', !/nonce|lane/i.test(d.title + d.detail));
  // The first is included: the lane moves to 8.
  chain.state.sequence = 8n;
  check('…after inclusion (the lane reads 8): the check before approval passes for the SAME quote (the refusal did not use it up)', (await settle(aa.checkAaQuoteBeforeApproval(bundle.bundler, q1))) === null);
  check('…and the Review notice is gone', (await aa.aaQuoteLaneNotice(q1)) === null);
  const r1 = await aa.sendAa(bundle, owner, q1, { kind: 'send' });
  const second = opsIn(store).find((r) => r.userOpHash === r1.userOpHash.toLowerCase());
  check('…sendAa sends it, recorded with the next nonce ("8")', chain.state.sent.length === 2 && second?.nonce === '8' && second?.nonceKey === '0');
  earlierHash = second?.userOpHash ?? '';
}
{
  // Fail closed while young, open after the waiting age.
  chain.state.sequence = 'throw';
  chain.state.receipt = 'throw';
  const lane = aa.aaLaneOf(bundle, owner, SENDER);
  const young = await settle(aa.assertAaLaneFree(lane));
  check('the lane and receipt reads fail while the earlier operation is young: refused (unchecked), fail closed',
    aa.isAaLaneBusyError(young) && young.reason === 'unchecked' && young.title === 'The earlier operation could not be checked.' && young.message.includes('Nothing was signed or sent.'));
  const later = Date.now() + 11 * MIN;
  chain.state.byHash = 'throw';
  check('the same failures eleven minutes later: let through (the card already calls it most likely dropped)', (await settle(aa.assertAaLaneFree(lane, { nowMs: later }))) === null);
  chain.state.sequence = 8n;
  chain.state.receipt = null;
  chain.state.byHash = null;
  check('eleven minutes later, lane unmoved, the bundler does not report it: dropped, let through', (await settle(aa.assertAaLaneFree(lane, { nowMs: later }))) === null);
  chain.state.byHash = { userOperation: {} };
  const held = await settle(aa.assertAaLaneFree(lane, { nowMs: later }));
  check('eleven minutes later, the bundler still reports it: held, refused', aa.isAaLaneBusyError(held) && held.reason === 'busy');
  chain.state.byHash = null;
  chain.state.receipt = { success: true };
  check('the lane read authoritative: while it still reads the record\'s own place, a receipt is not even asked (busy)',
    aa.isAaLaneBusyError(await settle(aa.assertAaLaneFree(lane))));
  chain.state.sequence = 'throw';
  check('the lane read failed and a receipt for it: included, let through', (await settle(aa.assertAaLaneFree(lane))) === null);
  chain.state.sequence = 8n;
  chain.state.receipt = null;
  const signed = await settle(aa.assertAaLaneFree(lane, { signed: true }));
  check('the signed form (cold signing\'s Submit): only "Nothing was sent.", never "signed or sent"',
    aa.isAaLaneBusyError(signed) && signed.signed && signed.message.includes('Nothing was sent.') && !/signed or sent/i.test(signed.message));
}
{
  // Another account, another network, another key, an unreadable registry.
  const before = chain.state.calls.length;
  check('another sender\'s lane: free, nothing read', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, OTHER_SENDER) })).kind === 'free' && chain.state.calls.length === before);
  check('another network: free', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, SENDER), chain: 'eip155:84532' })).kind === 'free');
  check('another key (a passkey\'s lane): free while only root-lane records wait', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, SENDER), key: 5n })).kind === 'free');
  const broken = { getItem: async () => { throw new Error('storage unavailable'); }, setItem: async () => undefined, removeItem: async () => undefined };
  const stopBroken = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(broken));
  check('a registry that cannot be read adds no record (the guard never claims one it has not read)', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, OTHER_SENDER) })).kind === 'free');
  stopBroken();
}
{
  // An old record (stored before records carried a nonce).
  const oldStore = memStore();
  const now = Date.now();
  oldStore.map.set(KEY, JSON.stringify({ version: 1, records: [
    { kind: 'userop', chain: CHAIN, userOpHash: H(0x51), sender: OTHER_SENDER.toLowerCase(), owner: owner.address.toLowerCase(), sentAt: now - 2 * MIN, resend: null, origin: 'swap' },
    { kind: 'userop', chain: CHAIN, userOpHash: H(0x52), sender: '0x' + '79'.repeat(20), owner: owner.address.toLowerCase(), sentAt: now - 2 * MIN, resend: null, origin: 'session-op' },
  ] }));
  check('(the old-record fixture parses as a valid registry)', pending.parseRegistry(oldStore.map.get(KEY)).readOnly === false && pending.parseRegistry(oldStore.map.get(KEY)).records.length === 2);
  const stopOld = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(oldStore));
  const v = await aa.checkAaLaneFree(aa.aaLaneOf(bundle, owner, OTHER_SENDER));
  check('an old record without a nonce, young, no receipt: occupies the root lane (busy)', v.kind === 'busy' && v.record.userOpHash === H(0x51));
  check('an old session-key record without a nonce: occupies no owner lane', (await aa.checkAaLaneFree(aa.aaLaneOf(bundle, owner, '0x' + '79'.repeat(20)))).kind === 'free');
  check('the old record eleven minutes later, the bundler does not report it: free', (await aa.checkAaLaneFree(aa.aaLaneOf(bundle, owner, OTHER_SENDER), now + 11 * MIN)).kind === 'free');
  stopOld();
}

// ---------------------------------------------------------------------------
// 3. The bundlers' refusals for the same cause (describeAaError)
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 3. the bundlers\' refusals in describeAaError');
const ctx = { accountType: 'kernel-v3.3', deployed: true, sender: SENDER };
const err = (code, message, method = 'eth_sendUserOperation') => new Error(`RPC error ${code}: ${message} (${method})`);
const REFUSALS = [
  // [name, error, title id, sentence id]
  ['AA25 same sender and nonce already being processed (ZeroDev, observed live 2026-12-18; Alto createMempoolStore)', err(-32602, 'AA25 invalid account nonce: Another UserOperation with same sender and nonce is already being processed'), 'aa.refused.earlierTitle', 'aa.refused.sameNonceProcessing'],
  ['AA25 already present in mempool (Alto mempool.ts, with its 10 % suffix)', err(-32602, 'AA25 invalid account nonce: User operation already present in mempool, bump the gas price by minimum 10%'), 'aa.refused.earlierTitle', 'aa.refused.sameNonceWaiting'],
  ['Rundler replacement underpriced (RPC form)', err(-32602, 'replacement underpriced'), 'aa.refused.earlierTitle', 'aa.refused.sameNonceWaiting'],
  ['Rundler replacement underpriced (pool form)', err(-32602, 'Replacement operation underpriced. Existing priority fee: 1. Existing fee: 2'), 'aa.refused.earlierTitle', 'aa.refused.sameNonceWaiting'],
  ['AA10 conflicting initCode (Alto mempool.ts)', err(-32602, 'AA10 sender already constructed: A conflicting userOperation with initCode for this sender is already in the mempool, bump the gas price by minimum 10%'), 'aa.refused.earlierTitle', 'aa.refused.deployWaiting'],
  ['AA10 another deployment being processed (Alto createMempoolStore)', err(-32602, 'AA10 invalid account deployment: Another deployment operation for this sender is already being processed'), 'aa.refused.earlierTitle', 'aa.refused.deployWaiting'],
  ['AA10 inflight EIP-7702 authorization (Alto)', err(-32602, 'AA10 sender already constructed: Sender already has an inflight EIP-7702 authorization'), 'aa.refused.earlierTitle', 'aa.refused.upgradeWaiting'],
  ['Rundler Max operations (RPC form)', err(-32505, 'Max operations (4) reached for 0x7777777777777777777777777777777777777777 due to being unstaked'), 'aa.refused.tooManyTitle', 'aa.refused.tooMany'],
  ['Alto maximum parallel operations', err(-32602, 'AA25 invalid account nonce: Maximum number of parallel user operations for that is allowed for this sender reached'), 'aa.refused.tooManyTitle', 'aa.refused.tooMany'],
  ['Alto maximum queued operations', err(-32602, 'AA25 invalid account nonce: Maximum number of queued user operations reached for this sender and nonce key'), 'aa.refused.tooManyTitle', 'aa.refused.tooMany'],
];
function refusalsMapped(describe) {
  return REFUSALS.map(([name, e, title, sentence]) => {
    const d = describe(e, ctx);
    return { name, ok: d?.title === en[title] && d.detail.startsWith(en[sentence]) && d.detail.includes(e.message) && !/nothing was signed|not signed/i.test(d.title + d.detail) && d.detail.includes('Nothing was sent.') };
  });
}
for (const r of refusalsMapped(aa.describeAaError)) check(`describeAaError: ${r.name} → its title, a sentence saying nothing was sent (never "nothing was signed"), the bundler's text kept`, r.ok);
check('an unrelated refusal is not mapped as a waiting-operation refusal (AA21 keeps the funding title)',
  aa.describeAaError(err(-32500, "AA21 didn't pay prefund"), ctx)?.title === aa.AA_FUNDING_TITLE && aa.describeBundlerLaneRefusal('AA21 didn\'t pay prefund') === null);
check('a node\'s "replacement transaction underpriced" (an ordinary transaction) is not taken for the bundler\'s', aa.describeBundlerLaneRefusal('replacement transaction underpriced') === null);
check('the AA10 conflicting-deployment refusal is not taken for a refused Kernel deployment (mapped before it)',
  aa.describeAaError(REFUSALS[4][1], ctx)?.title === en['aa.refused.earlierTitle']);

stopRecorder();

// ---------------------------------------------------------------------------
// 4. The guarded paths, by source
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 4. where the guard runs (source)');
{
  const src = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
  const body = (text, start, end) => {
    const a = text.indexOf(start);
    const b = text.indexOf(end, a + start.length);
    return a >= 0 && b > a ? text.slice(a, b) : '';
  };
  const aaSrc = src('src/wallet/aa.ts');
  const sendAaBody = body(aaSrc, 'export async function sendAa(', '\n}\n');
  check('sendAa: the used-quote refusal, then the guard, then the claim, all before submitWithPendingRecord',
    sendAaBody.indexOf('refuseUsedQuote(quote);') > 0 &&
      sendAaBody.indexOf('refuseUsedQuote(quote);') < sendAaBody.indexOf('await assertAaLaneFree(aaLaneOf(bundle, owner, sender));') &&
      sendAaBody.indexOf('await assertAaLaneFree(aaLaneOf(bundle, owner, sender));') < sendAaBody.indexOf('claimQuoteForSubmission(quote);') &&
      sendAaBody.indexOf('claimQuoteForSubmission(quote);') < sendAaBody.indexOf('submitWithPendingRecord('));
  check('checkAaQuoteBeforeApproval: the guard right after the used-quote check, for a quote with a registered lane',
    body(aaSrc, 'export async function checkAaQuoteBeforeApproval(', '\n}\n').includes("'used');\n  const lane = quoteLanes.get(quote);\n  if (lane) await assertAaLaneFree(lane);"));
  check('prepareAaCalls registers the lane of every quote it makes',
    body(aaSrc, 'export async function prepareAaCalls(', '\n}\n').includes('registerAaQuoteLane(quote, aaLaneOf(bundle, owner, sender));'));
  const pk = src('src/wallet/passkeys.ts');
  const pkSend = body(pk, 'export async function sendPasskeyCalls(', '\n}\n');
  check('the passkey path: the guard on the passkey\'s own lane before the claim (and the passkey prompt), the lane carried to its quote',
    pkSend.indexOf('await assertAaLaneFree(aaLaneOf(bundle, bundle.passkey.spec.signer, quote.sender));') > 0 &&
      pkSend.indexOf('await assertAaLaneFree(') < pkSend.indexOf('claimQuoteForSubmission(quote);') && pk.includes('carryAaQuoteLane(base, quote)'));
  const cold = src('src/wallet/cold-aa.ts');
  check('cold signing\'s Submit: the guard, signed form, before anything is handed to the bundler',
    /await assertAaLaneFree\(\s*\{[^}]*key: ROOT_LANE_KEY[^}]*\},\s*\{ signed: true \},?\s*\)/.test(cold));
  check('the USDC-fee quotes register the root lane (token-gas.ts)', src('src/wallet/token-gas.ts').includes('registerAaQuoteLane(quote, {'));
  check('the Send screen shows the Review notice', src('src/screens/SendScreen.tsx').includes('aaQuoteLaneNotice('));
}

// ---------------------------------------------------------------------------
// 5. Mutants
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 5. mutants');
/** Runs the end-to-end "second operation while the first waits" scenario on `mod` (an aa.ts copy); true when it is refused before anything is sent. */
async function secondRefused(mod, recorderModule = pending) {
  const st = memStore();
  const ch = fakeChain();
  ch.state.store = st;
  const stop = mod.addAaBroadcastRecorder(recorderModule.pendingUserOpBroadcastRecorder(st));
  try {
    const b = bundleOn(ch, mod);
    const qa = await mod.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT);
    await mod.sendAa(b, owner, qa, { kind: 'send' });
    const qb = await mod.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT + 1n);
    const e = await settle(mod.sendAa(b, owner, qb, { kind: 'send' }));
    return { refused: mod.isAaLaneBusyError(e) && ch.state.sent.length === 1, records: opsIn(st), chain: ch, bundle: b, store: st, qb };
  } finally {
    stop();
  }
}
{
  const real = await secondRefused(aa);
  check('(the scenario on the real modules: the second operation is refused, nothing sent)', real.refused);
}
{
  // M1: the occupancy comparison off by one (an equal sequence taken as moved past).
  const { aaM, lanesM } = await aaOnMutantLanes('return laneSequence > sequence;', 'return laneSequence >= sequence;');
  const r = await secondRefused(aaM);
  check('M1 caught: off by one, the second operation would go out on the waiting one\'s nonce (the end-to-end refusal above fails)', !r.refused);
  check('M1 caught by the pure rule too (equal must not be moved past)', lanesM.laneMovedPast(7n, 7n) === true);
}
{
  // M2: the dropped-age rule removed (a record never ages out of "waiting").
  const { lanesM } = await aaOnMutantLanes('return nowMs - record.sentAt < LANE_WAITING_AGE_MS;', 'return true;');
  const T = 100 * MIN;
  const old = { nonceKey: '0', nonce: '7', sentAt: T - 11 * MIN };
  check('M2 caught: without the age rule an eleven-minute-old record the bundler does not report stays "waiting" (the table above fails)',
    lanesM.laneRecordState(old, { laneSequence: 7n, bundlerReports: false }, T) === 'waiting');
}
{
  // M3: fail closed turned into fail open (an unchecked young record lets it through).
  const { aaM } = await aaOnMutantLanes(
    "  if (unchecked) return { kind: 'unchecked', record: unchecked.record, state: unchecked.state };\n",
    '',
  );
  const st = memStore();
  const ch = fakeChain();
  ch.state.store = st;
  const stop = aaM.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(st));
  const b = bundleOn(ch, aaM);
  await aaM.sendAa(b, owner, await aaM.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT), { kind: 'send' });
  ch.state.sequence = 'throw';
  ch.state.receipt = 'throw';
  const e = await settle(aaM.assertAaLaneFree(aaM.aaLaneOf(b, owner, SENDER)));
  stop();
  check('M3 caught: fail open, a young record that could not be checked no longer refuses (the fail-closed check above fails)', e === null);
}
{
  // M4: the guard removed from one path (sendAa).
  const m = await importMutant('src/wallet/aa.ts', '  await assertAaLaneFree(aaLaneOf(bundle, owner, sender));\n', '');
  const r = await secondRefused(m);
  check('M4 caught: without the guard in sendAa the second operation reaches the bundler', !r.refused && r.chain.state.sent.length === 2);
}
{
  // M4b: the guard removed from the check before approval.
  const m = await importMutant('src/wallet/aa.ts', '  if (lane) await assertAaLaneFree(lane);\n', '');
  const r = await secondRefused(m);
  const e = await settle(m.checkAaQuoteBeforeApproval(r.bundle.bundler, r.qb));
  check('M4b caught: without it the check before the device prompt passes while the first waits', e === null);
}
{
  // M5: the record written without the nonce.
  const pm = await importMutant('src/wallet/pending-transactions.ts', '    ...noncePairOf(event.nonce),\n', '');
  const r = await secondRefused(aa, pm);
  check('M5 caught: the record lacks the nonce (the "recorded with key 0, nonce 7" check above fails)', r.records.length >= 1 && r.records[0].nonce === undefined);
  r.chain.state.sequence = 8n;
  const stop = aa.addAaBroadcastRecorder(pm.pendingUserOpBroadcastRecorder(r.store));
  const v = await aa.checkAaLaneFree(aa.aaLaneOf(r.bundle, owner, SENDER));
  stop();
  check('M5 caught: without the nonce an included operation still blocks the lane while young (the "after inclusion" check above fails)', v.kind === 'busy');
}
{
  // M6: an old record ignored.
  const { aaM } = await aaOnMutantLanes('  return !SESSION_KEY_ORIGINS.includes(record.origin ?? \'send\');\n', '  return false;\n');
  const oldStore = memStore();
  oldStore.map.set(KEY, JSON.stringify({ version: 1, records: [
    { kind: 'userop', chain: CHAIN, userOpHash: H(0x61), sender: SENDER.toLowerCase(), owner: owner.address.toLowerCase(), sentAt: Date.now() - MIN, resend: null, origin: 'swap' },
  ] }));
  const ch = fakeChain();
  const stop = aaM.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(oldStore));
  const v = await aaM.checkAaLaneFree(aaM.aaLaneOf(bundleOn(ch, aaM), owner, SENDER));
  stop();
  check('M6 caught: an old record ignored, the lane looks free while it may still wait (the old-record check above fails)', v.kind === 'free');
}
{
  // M7: each describeAaError mapping removed, one alternative at a time.
  const removals = [
    ['another useroperation with (the )?same sender and nonce is already being processed', 0],
    ['user ?operation already present in (the )?mempool', 1],
    ['replacement (operation )?underpriced', 2],
    ['conflicting useroperation with initcode for this sender', 4],
    ['another deployment operation for this sender', 5],
    ['already has an inflight eip-?7702 authori[sz]ation', 6],
    ['max operations \\(\\d+\\) reached for', 7],
    ['maximum number of (parallel|queued) user ?operations', 8],
  ];
  for (const [alternative, index] of removals) {
    const m = await importMutant('src/wallet/aa.ts', alternative, '(?!)never');
    const r = refusalsMapped(m.describeAaError)[index];
    check(`M7 caught: the mapping for "${REFUSALS[index][0]}" removed, its check above fails`, r.ok === false);
  }
}
{
  // M8: a mapping that claims nothing was signed.
  const m = await importMutant('src/wallet/aa.ts', 'detail: `${t(hit.sentence)}\\n\\n', 'detail: `${t(hit.sentence)} Nothing was signed.\\n\\n');
  check('M8 caught: a refusal that says "Nothing was signed." fails every mapping check above', refusalsMapped(m.describeAaError).every((r) => r.ok === false));
}

console.log(`\ncheck-lanes: ${passed} passed, ${failed} failed (${mutantCount} mutant files)`);
if (failed > 0) process.exit(1);
