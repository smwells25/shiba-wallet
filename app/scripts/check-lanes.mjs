// Phase 29 item 2, slice p29-G: the "an earlier operation is still waiting"
// guard, and slice p29-H: parallel sends from the Send screen on the root
// lanes (nonce keys 0 to 3). Exercises, with FAKE transports only (no
// network, nothing signed against a live chain, nothing broadcast):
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
//     module, and the check that would catch it;
//  6. slice p29-H: eligibility, allocation (lowest free lane, a dropped
//     lane's place first, the cap of four), reservations (the stored shape,
//     the sum, the balance check, Max), the deposit counted as zero, the
//     "Send again" pin, all end to end through aa.ts with the real pending
//     registry, the Send screen's wiring by source, and the slice's mutants;
//  7. slice p29-J: the Review line of a send that takes a dropped
//     operation's place (and none for a free lane or for "Send again" of
//     that same operation), the signing held to that place, and the
//     reserved amounts in the asset's own units; with their mutants;
//  8. slice p31-3 (phase 31 item 3): a session revocation (sessions.ts
//     prepareSessionRevoke, also for subscriptions, recurring payments and
//     recurring swaps) on a free root lane beside a waiting operation, under
//     every condition of a Send-screen send; kept behind a still-waiting
//     installation or earlier revocation of the same permission, on that
//     operation's lane; kept to lane 0 when that lane is not known; the cap
//     of four; the dropped-place handling; the phone-held key's deletion;
//     the revoke confirm's lines; with their mutants.
//  9. slice p33-15b: "Send again" held to the earlier operation's own nonce
//     key and nonce on every owner route (the eligible root path, a
//     SimpleAccount, a sponsored fee, an account not deployed yet), refused
//     before any estimate otherwise, and again before signing; the passkey and
//     USDC-fee routes are checked in check-passkeys.mjs and
//     check-token-gas.mjs; with their mutants.
// 10. slice p33-15d: the guard on the session-key paths (sessions.ts
//     sendSessionCalls) by source: its place before the fees, the estimate,
//     the session key and the submission, and its lane; with the order's
//     mutants. The behaviour is checked in check-sessions.mjs,
//     check-recurring.mjs and check-dca.mjs.
// 11. the lane decision submitWithPendingRecord requires: only an answer of
//     assertAaLaneFree, once; the dropped operations it carries as data;
//     readLaneSequence's refusal of a nonce for a different key, through the
//     guard; with their mutants (the guard removed from the funnel, the
//     requirement removed, a decision used twice, the dropped list emptied,
//     the key refusal removed).
//
// A mutant that cannot be built, or a block of mutant checks that throws, is
// one FAIL line naming the mutant (mutantBlock); the suite never ends with an
// uncaught error from one.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-lanes.mjs
//
// The owner key derives from the standard BIP-39 test mnemonic
// ("abandon ... about"), whose addresses are public knowledge.

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import { ENTRYPOINT_V07, ROOT_LANE_COUNT, selector, toHex } from '@shiba-wallet/chains-evm';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as lanes from '../src/wallet/lanes.ts';
import * as aa from '../src/wallet/aa.ts';
import * as pending from '../src/wallet/pending-transactions.ts';
import * as sessions from '../src/wallet/sessions.ts';
import { en } from '../src/i18n/en.ts';
import ts from 'typescript';
import { appSource } from './source-query.mjs';
import { callSites, elementsIn, guardsOf, mutantCaught, screenParts } from './screen-parts.mjs';
import { writeModuleCopies } from './harness.mjs';
import { es } from '../src/i18n/es.ts';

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
// A copy of aa.ts comes with a fresh copy of each file it re-exports values
// from (aa-submit.ts and the other modules split out of aa.ts), so that it has
// the lane guard's state and imports of its own and an anchor may lie in any
// of those files (harness.mjs writeModuleCopies).
const AA_REL = 'src/wallet/aa.ts';
function writeMutant(relPath, from, to, links = {}) {
  if (relPath === AA_REL) {
    mutantCount += 1;
    return writeModuleCopies({ root: APP_ROOT, dir: MUTANT_DIR, prefix: `m${mutantCount}`, rel: AA_REL, pairs: [[from, to]], links }).url;
  }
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
/** A copy of aa.ts (with the files it re-exports) with several replacements (each anchor must be found), its other relative imports pointed at the real files. */
async function aaMutantMany(pairs) {
  mutantCount += 1;
  return import(writeModuleCopies({ root: APP_ROOT, dir: MUTANT_DIR, prefix: `m${mutantCount}`, rel: AA_REL, pairs }).url);
}
/**
 * Runs one block of checks: a scenario, or the checks of one mutant. A
 * scenario that throws (an operation refused where the block expected it to
 * go out, say), a mutant that cannot be built (its anchor is gone, or the
 * helper that writes it fails), or any other throw is one FAIL line naming the
 * block, and the suite goes on to the next block and always reaches its
 * summary instead of ending with an uncaught error.
 */
async function runBlock(name, run) {
  try {
    await run();
  } catch (e) {
    check(`${name}: the block could be run to its end (its scenario completed, any mutant built)`, false, String(e && e.message));
  }
}
const mutantBlock = runBlock;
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
const TOKEN = '0x' + 'cc'.repeat(20);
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
 * EntryPoint.getNonce per key: key 0 from `state.sequence`, any other key
 * from `state.lanes` (default 0; slice p29-H), answered as the full nonce
 * (key << 64 | sequence) as the EntryPoint answers it; 'throw' makes the read
 * fail. `state.balance` is the sender's balance, `state.deployed` gives it
 * code, `state.deposit` (when set) its EntryPoint deposit (an unset deposit
 * fails the read, as before), `state.tokenBalance` its balance of TOKEN. The
 * bundler estimates (each estimated operation kept in `state.estimates`),
 * accepts eth_sendUserOperation (answering the hash this phone recorded for
 * that nonce, as a real bundler answers the operation's own hash), and
 * answers the receipt and the by-hash lookup from `state` ('throw' makes
 * them fail; a function answers per hash).
 */
function fakeChain() {
  const state = {
    sequence: 7n, lanes: new Map(), balance: 10n ** 18n, deployed: false, deposit: undefined, tokenBalance: 0n,
    receipt: null, byHash: null, sent: [], estimates: [], calls: [], store: null,
  };
  const node = async (method, params) => {
    state.calls.push(`node:${method}`);
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_getBalance') return '0x' + state.balance.toString(16);
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x3b9aca00';
    if (method === 'eth_getCode') {
      const [address] = params;
      if (same(address, FACTORY)) return '0x6001';
      if (same(address, IMPL)) return '0x6002';
      if (same(address, SENDER) && state.deployed) return '0x6003';
      return '0x';
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, FACTORY) && data.startsWith(sel('accountImplementation()'))) return pad32(IMPL);
      if (same(to, FACTORY) && data.startsWith(sel('getAddress(address,uint256)'))) return pad32(SENDER);
      if (same(to, IMPL) && data.startsWith(sel('entryPoint()'))) return pad32(ENTRYPOINT_V07);
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        const key = BigInt('0x' + data.slice(10 + 64, 10 + 128));
        state.calls.push(key === 0n ? 'getNonce' : `getNonce:${key}`);
        // Slice p33-15b: lane 0's sequence may be a function (asked at every read), to move it between two reads.
        const raw = key === 0n ? state.sequence : state.lanes.get(key) ?? 0n;
        const sequence = typeof raw === 'function' ? raw() : raw;
        if (sequence === 'throw') throw new Error('fake node: getNonce unavailable');
        return '0x' + ((key << 64n) | sequence).toString(16).padStart(2, '0');
      }
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('balanceOf(address)')) && state.deposit !== undefined) {
        return '0x' + state.deposit.toString(16).padStart(64, '0');
      }
      if (same(to, TOKEN) && data.startsWith(sel('balanceOf(address)'))) return '0x' + state.tokenBalance.toString(16).padStart(64, '0');
      throw new Error(`fake node: unexpected eth_call ${data.slice(0, 10)}`);
    }
    throw new Error(`fake node: unexpected method ${method}`);
  };
  const bundler = async (method, params) => {
    state.calls.push(`bundler:${method}`);
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_supportedEntryPoints') return [ENTRYPOINT_V07];
    if (method === 'eth_estimateUserOperationGas') {
      state.estimates.push(params[0]);
      return { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x333' };
    }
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
      return typeof state.byHash === 'function' ? state.byHash(params[0]) : state.byHash;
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
await runBlock("the block opening with the check: a nonce splits into its key (upper 192 bits) and its sequence (lower 64 bits)", async () => {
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
});

// ---------------------------------------------------------------------------
// 2. The guard end to end (aa.ts with the real pending registry)
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 2. the guard through aa.ts (fake node and bundler, the real pending registry)');
const store = memStore();
const chain = fakeChain();
chain.state.store = store;
const stopRecorder = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(store));
const bundle = bundleOn(chain);
await runBlock("the block opening with the check: a quote made by prepareAaCalls carries its lane (registered beside it): the root lane of i…", async () => {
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
});
let earlierHash = opsIn(store)[0]?.userOpHash ?? '';
await runBlock("the block opening with the check: a second operation while the first waits: refused at the check before the device prompt (A…", async () => {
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
});
await runBlock("the block opening with the check: the lane and receipt reads fail while the earlier operation is young: refused (unchecked),…", async () => {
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
});
await runBlock("the block opening with the check: another sender's lane: free, nothing read", async () => {
  // Another account, another network, another key, an unreadable registry.
  const before = chain.state.calls.length;
  check('another sender\'s lane: free, nothing read', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, OTHER_SENDER) })).kind === 'free' && chain.state.calls.length === before);
  check('another network: free', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, SENDER), chain: 'eip155:84532' })).kind === 'free');
  check('another key (a passkey\'s lane): free while only root-lane records wait', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, SENDER), key: 5n })).kind === 'free');
  const broken = { getItem: async () => { throw new Error('storage unavailable'); }, setItem: async () => undefined, removeItem: async () => undefined };
  const stopBroken = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(broken));
  check('a registry that cannot be read adds no record (the guard never claims one it has not read)', (await aa.checkAaLaneFree({ ...aa.aaLaneOf(bundle, owner, OTHER_SENDER) })).kind === 'free');
  stopBroken();
});
await runBlock("the block opening with the check: (the old-record fixture parses as a valid registry)", async () => {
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
});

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
await runBlock("the block opening with the check: sendAa: the used-quote refusal, then the guard, then the claim, all before submitWithPendi…", async () => {
  const src = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
  const body = (text, start, end) => {
    const a = text.indexOf(start);
    const b = text.indexOf(end, a + start.length);
    return a >= 0 && b > a ? text.slice(a, b) : '';
  };
  const aaSrc = src('src/wallet/aa.ts');
  const sendAaBody = body(aaSrc, 'export async function sendAa(', '\n}\n');
  // Slice p29-H: the guard runs on the quote's own root lane when it has one.
  const SEND_AA_GUARD = 'await assertAaLaneFree(aaLaneOf(bundle, owner, sender, quote.rootLane?.key));';
  check('sendAa: the used-quote refusal, then the guard, then the claim, all before submitWithPendingRecord',
    sendAaBody.indexOf('refuseUsedQuote(quote);') > 0 &&
      sendAaBody.indexOf('refuseUsedQuote(quote);') < sendAaBody.indexOf(SEND_AA_GUARD) &&
      sendAaBody.indexOf(SEND_AA_GUARD) < sendAaBody.indexOf('claimQuoteForSubmission(quote);') &&
      sendAaBody.indexOf('claimQuoteForSubmission(quote);') < sendAaBody.indexOf('submitWithPendingRecord('));
  check('checkAaQuoteBeforeApproval: the guard right after the used-quote check, for a quote with a registered lane',
    body(aaSrc, 'export async function checkAaQuoteBeforeApproval(', '\n}\n').includes("'used');\n  const lane = quoteLanes.get(quote);\n  if (lane) await assertAaLaneFree(lane);"));
  check('prepareAaCalls registers the lane of every quote it makes',
    body(aaSrc, 'export async function prepareAaCalls(', '\n}\n').includes('registerAaQuoteLane(quote, aaLaneOf(bundle, owner, sender, quote.rootLane?.key));'));
  const pk = src('src/wallet/passkeys.ts');
  const pkSend = body(pk, 'export async function sendPasskeyCalls(', '\n}\n');
  check('the passkey path: the guard on the passkey\'s own lane before the claim (and the passkey prompt), the lane carried to its quote',
    pkSend.indexOf('await assertAaLaneFree(aaLaneOf(bundle, bundle.passkey.spec.signer, quote.sender));') > 0 &&
      pkSend.indexOf('await assertAaLaneFree(') < pkSend.indexOf('claimQuoteForSubmission(quote);') && pk.includes('carryAaQuoteLane(base, quote)'));
  const cold = src('src/wallet/cold-aa.ts');
  check('cold signing\'s Submit: the guard, signed form, before anything is handed to the bundler',
    /await assertAaLaneFree\(\s*\{[^}]*key: ROOT_LANE_KEY[^}]*\},\s*\{ signed: true \},?\s*\)/.test(cold));
  check('the USDC-fee quotes register the root lane (token-gas.ts)', src('src/wallet/token-gas.ts').includes('registerAaQuoteLane(quote, {'));
  // Asked over all of Send's parts: the confirm's early notice is read for the quote.
  const laneNoticeOk = (q) => callSites(q, screenParts(q, 'Send'), 'aaQuoteLaneNotice').some((c) => c.args.join() === 'quote');
  check('the Send screen shows the Review notice', laneNoticeOk(appSource));
  check('…mutant caught: the Send screen no longer reads the notice',
    ...mutantCaught(appSource, [{ node: (q) => callSites(q, screenParts(q, 'Send'), 'aaQuoteLaneNotice').filter((c) => c.args.join() === 'quote').map((c) => c.node),
      to: 'Promise.resolve(null as string | null)', what: "Send's aaQuoteLaneNotice(quote)" }], (t) => !laneNoticeOk(t)));
});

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
/**
 * Send's check before the device prompt on `mod`: a first operation sent and still waiting (its recorder kept
 * registered, so that the guard can read it), a second quote prepared; the check's answer (null when it passes).
 */
async function prePromptAnswer(mod) {
  const st = memStore();
  const ch = fakeChain();
  ch.state.store = st;
  const stop = mod.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(st));
  try {
    const b = bundleOn(ch, mod);
    await mod.sendAa(b, owner, await mod.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT), { kind: 'send' });
    const qb = await mod.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT + 1n);
    return await settle(mod.checkAaQuoteBeforeApproval(b.bundler, qb));
  } finally {
    stop();
  }
}
await runBlock("the block opening with the check: (the scenario on the real modules: the second operation is refused, nothing sent)", async () => {
  const real = await secondRefused(aa);
  check('(the scenario on the real modules: the second operation is refused, nothing sent)', real.refused);
  const pre = await prePromptAnswer(aa);
  check('(the scenario on the real modules: Send\'s check before the device prompt refuses the second quote while the first waits)',
    aa.isAaLaneBusyError(pre) && pre.signed === false, String(pre?.message));
});
await mutantBlock("M1: the occupancy comparison off by one (an equal sequence taken as moved past)", async () => {
  // M1: the occupancy comparison off by one (an equal sequence taken as moved past).
  const { aaM, lanesM } = await aaOnMutantLanes('return laneSequence > sequence;', 'return laneSequence >= sequence;');
  const r = await secondRefused(aaM);
  check('M1 caught: off by one, the second operation would go out on the waiting one\'s nonce (the end-to-end refusal above fails)', !r.refused);
  check('M1 caught by the pure rule too (equal must not be moved past)', lanesM.laneMovedPast(7n, 7n) === true);
});
await mutantBlock("M2: the dropped-age rule removed (a record never ages out of \"waiting\")", async () => {
  // M2: the dropped-age rule removed (a record never ages out of "waiting").
  const { lanesM } = await aaOnMutantLanes('return nowMs - record.sentAt < LANE_WAITING_AGE_MS;', 'return true;');
  const T = 100 * MIN;
  const old = { nonceKey: '0', nonce: '7', sentAt: T - 11 * MIN };
  check('M2 caught: without the age rule an eleven-minute-old record the bundler does not report stays "waiting" (the table above fails)',
    lanesM.laneRecordState(old, { laneSequence: 7n, bundlerReports: false }, T) === 'waiting');
});
await mutantBlock("M3: fail closed turned into fail open (an unchecked young record lets it through)", async () => {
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
});
// M4: the guard removed from one path (sendAa). The funnel requires the guard's answer (aa-submit.ts
// AaLaneDecision), so a sendAa without the guard must hand it something else: here a decision of its own making for
// the same lane. The funnel refuses that before anything is recorded or sent (M4); only with the funnel's requirement
// removed as well does the second operation reach the bundler while the first waits (M4c, the earlier M4).
const SEND_AA_GUARD_LINE = '  const laneDecision = await assertAaLaneFree(aaLaneOf(bundle, owner, sender, quote.rootLane?.key));\n';
const SEND_AA_FORGED_LINE = "  const laneDecision = { chain: eip155Caip2(bundle.chainId), sender, key: aaLaneOf(bundle, owner, sender, quote.rootLane?.key).key, droppedOnLane: [] };\n";
const FUNNEL_REQUIREMENT = "  if (!laneDecisions.delete(lane)) throw new Error(t('aa.lanes.wrongPlace'));\n";
await mutantBlock("M4: the guard removed from one path (sendAa)", async () => {
  const m = await importMutant('src/wallet/aa.ts', SEND_AA_GUARD_LINE, SEND_AA_FORGED_LINE);
  const st = memStore();
  const ch = fakeChain();
  ch.state.store = st;
  const stop = m.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(st));
  const b = bundleOn(ch, m);
  const e = await settle(m.sendAa(b, owner, await m.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT), { kind: 'send' }));
  stop();
  check('M4 caught: sendAa handing the funnel a lane decision the guard did not make is refused by the funnel on a free lane (the first send of the end-to-end scenario fails): nothing recorded or sent',
    e?.message === en['aa.lanes.wrongPlace'] && ch.state.sent.length === 0 && opsIn(st).length === 0, String(e?.message));
});
await mutantBlock("M4c: the guard removed from sendAa and the funnel's requirement removed", async () => {
  const m = await aaMutantMany([[SEND_AA_GUARD_LINE, SEND_AA_FORGED_LINE], [FUNNEL_REQUIREMENT, '  laneDecisions.delete(lane);\n']]);
  const r = await secondRefused(m);
  check('M4c caught: without the guard in sendAa and without the funnel\'s requirement the second operation reaches the bundler', !r.refused && r.chain.state.sent.length === 2);
});
await mutantBlock("M4b: the guard removed from the check before approval", async () => {
  // M4b: the guard removed from the check before approval.
  // The first operation's recorder stays registered while the check runs (prePromptAnswer), so that the guard could
  // see it; the scenario's own copy (secondRefused) unregisters it before returning.
  const m = await importMutant('src/wallet/aa.ts', '  if (lane) await assertAaLaneFree(lane);\n', '');
  const e = await prePromptAnswer(m);
  check('M4b caught: without it the check before the device prompt passes while the first waits', e === null);
});
await mutantBlock("M5: the record written without the nonce", async () => {
  // M5: the record written without the nonce.
  const pm = await importMutant('src/wallet/pending-transactions.ts', '    ...noncePairOf(event.nonce),\n', '');
  const r = await secondRefused(aa, pm);
  check('M5 caught: the record lacks the nonce (the "recorded with key 0, nonce 7" check above fails)', r.records.length >= 1 && r.records[0].nonce === undefined);
  r.chain.state.sequence = 8n;
  const stop = aa.addAaBroadcastRecorder(pm.pendingUserOpBroadcastRecorder(r.store));
  const v = await aa.checkAaLaneFree(aa.aaLaneOf(r.bundle, owner, SENDER));
  stop();
  check('M5 caught: without the nonce an included operation still blocks the lane while young (the "after inclusion" check above fails)', v.kind === 'busy');
});
await mutantBlock("M6: an old record ignored", async () => {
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
});
await mutantBlock("M7: each describeAaError mapping removed, one alternative at a time", async () => {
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
});
await mutantBlock("M8: a mapping that claims nothing was signed", async () => {
  // M8: a mapping that claims nothing was signed.
  const m = await importMutant('src/wallet/aa.ts', 'detail: `${t(hit.sentence)}\\n\\n', 'detail: `${t(hit.sentence)} Nothing was signed.\\n\\n');
  check('M8 caught: a refusal that says "Nothing was signed." fails every mapping check above', refusalsMapped(m.describeAaError).every((r) => r.ok === false));
});

// ---------------------------------------------------------------------------
// 6. Slice p29-H: parallel sends from the Send screen
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 6a. slice p29-H: the pure rules (eligibility, allocation, reservations)');
await runBlock("the block opening with the check: the cap is four waiting operations per account, one per root lane (the engine's ROOT_LANE_…", async () => {
  check('the cap is four waiting operations per account, one per root lane (the engine\'s ROOT_LANE_COUNT)',
    lanes.MAX_WAITING_PER_ACCOUNT === 4 && ROOT_LANE_COUNT === 4);
  const base = { sendScreen: true, accountType: 'kernel-v3.3', deployed: true, eip7702Upgrade: false, sponsored: false, tokenGas: false, passkey: false, specHasOwnKey: false, cold: false };
  check('eligible: a self-paid Send-screen send from a deployed Kernel v3.3 account or an already delegated EIP-7702 account',
    lanes.laneEligible(base) && lanes.laneEligible({ ...base, accountType: 'kernel-7702' }));
  const exclusions = [
    ['a quote not made by the Send screen', { sendScreen: false }],
    ['a SimpleAccount', { accountType: 'simple' }],
    ['a multi-signature account', { accountType: 'kernel-multisig' }],
    ['an operation that deploys the account (or a 7702 account not yet delegated)', { deployed: false }],
    ['an operation carrying an EIP-7702 authorization', { eip7702Upgrade: true }],
    ['a sponsored operation', { sponsored: true }],
    ['a USDC fee (either source)', { tokenGas: true }],
    ['a passkey signer', { passkey: true }],
    ['a signing spec with its own nonce key', { specHasOwnKey: true }],
    ['an off-line (cold) signer', { cold: true }],
  ];
  for (const [name, over] of exclusions) check(`not eligible: ${name}`, !lanes.laneEligible({ ...base, ...over }));

  const C = lanes.rootLaneClass;
  check('rootLaneClass: occupied by waiting, held or unchecked-young; dropped when one record is dropped and none occupies; else free',
    C([]) === 'free' && C(['included', 'place-used', 'moved-past', 'unchecked-old']) === 'free' && C(['dropped']) === 'dropped' &&
      C(['dropped', 'place-used']) === 'dropped' && C(['waiting']) === 'occupied' && C(['held', 'dropped']) === 'occupied' &&
      C(['unchecked-young']) === 'occupied' && C(['unchecked-young', 'dropped']) === 'occupied');
  const show = (a) => (a.kind === 'lane' ? `${a.key}${a.reusesDropped ? 'd' : ''}${a.othersWaiting ? 'w' : ''}` : a.kind);
  const F = 'free';
  const O = 'occupied';
  const D = 'dropped';
  const table = [
    ['four free lanes: lane 0, nothing else waiting', [F, F, F, F], {}, '0'],
    ['lane 0 occupied: lane 1, beside a waiting one', [O, F, F, F], {}, '1w'],
    ['the LOWEST free lane, not the one after the highest occupied', [O, F, O, F], {}, '1w'],
    ['lanes 0, 1 and 3 occupied: lane 2', [O, O, F, O], {}, '2w'],
    ['lane 0 free again while lane 1 waits: lane 0', [F, O, F, F], {}, '0w'],
    ['a dropped lane is reused first, before any free lane', [O, O, F, D], {}, '3dw'],
    ['the lowest dropped lane', [O, D, D, F], {}, '1dw'],
    ['a dropped lane first even when lane 0 is free (its place must be taken)', [F, D, F, F], {}, '1d'],
    ['all four occupied: full', [O, O, O, O], {}, 'full'],
    ['a missing entry counts as occupied (the stricter side)', [O], {}, 'full'],
    ['an occupying old record without a nonce: lane 0, as before this slice (the p29-G guard decides)', [F, O, F, F], { legacyOccupied: true }, '0w'],
  ];
  for (const [name, classes, options, want] of table) {
    const got = show(lanes.allocateRootLane(classes, options));
    check(`allocateRootLane: ${name}`, got === want, `got ${got}`);
  }

  check('reservationEnded: included, moved past, place used and dropped end it; waiting, held and both unchecked states keep it',
    ['included', 'moved-past', 'place-used', 'dropped'].every(lanes.reservationEnded) &&
      !['waiting', 'held', 'unchecked-young', 'unchecked-old'].some(lanes.reservationEnded));
  const T1 = '0x' + 'c1'.repeat(20);
  const R = (native, tokens = []) => ({ native: String(native), tokens });
  const on = (key, seq, reserve) => ({ nonceKey: String(key), nonce: String((BigInt(key) << 64n) | BigInt(seq)), ...(reserve ? { reserve } : {}) });
  const entries = [
    { record: on(0, 7, R(100, [{ contract: T1, amount: '5' }])), state: 'waiting' },
    { record: on(1, 0, R(10)), state: 'held' },
    { record: on(2, 0, R(1000)), state: 'included' },
    { record: on(3, 0, R(1000)), state: 'dropped' },
    { record: on(3, 1, R(1000)), state: 'place-used' },
    { record: { reserve: R(7) }, state: 'unchecked-young' },
    { record: on(1, 1), state: 'waiting' },
  ];
  const sum = (except) => {
    const r = lanes.sumReservations(entries, except);
    return `${r.native}|${[...r.tokens].map(([c, a]) => `${c}:${a}`).join(',')}`;
  };
  check('sumReservations: only records whose reservation has not ended, tokens added per contract; an old record without a reservation adds nothing',
    sum(null) === `117|${T1}:5`, sum(null));
  check('sumReservations: the new operation\'s own lane is left out (a record without a nonce never is)',
    sum(0n) === '17|' && sum(1n) === `107|${T1}:5`, `${sum(0n)} / ${sum(1n)}`);
  check('availableAfterReservation: the balance less the reservation, never below zero',
    lanes.availableAfterReservation(10n, 3n) === 7n && lanes.availableAfterReservation(5n, 7n) === 0n && lanes.availableAfterReservation(5n, 0n) === 5n);
  check('recordReservation: null for a record without one; the stored strings read back',
    lanes.recordReservation({}) === null && lanes.recordReservation({ reserve: R(9, [{ contract: T1, amount: '2' }]) })?.tokens.get(T1) === 2n);

  // The stored shape (pending-transactions.ts): strict, and optional.
  const now = Date.now();
  const stored = (reserve) => JSON.stringify({ version: 1, records: [{
    kind: 'userop', chain: CHAIN, userOpHash: H(0x71), sender: SENDER.toLowerCase(), owner: owner.address.toLowerCase(), sentAt: now,
    resend: null, origin: 'send', nonceKey: '1', nonce: String((1n << 64n) | 3n), ...(reserve === undefined ? {} : { reserve }),
  }] });
  const parses = (reserve) => {
    const reg = pending.parseRegistry(stored(reserve));
    return reg.readOnly === false && reg.records.length === 1;
  };
  check('the registry keeps a record with a reservation, and an old record without one is still valid',
    parses(R(5, [{ contract: T1, amount: '3' }])) && parses(undefined) && parses(R(5)) && parses(R(0, [{ contract: T1, amount: '1' }])) &&
      pending.parseRegistry(stored(R(5, [{ contract: T1, amount: '3' }]))).records[0].reserve?.tokens[0]?.amount === '3');
  const invalid = [
    ['an extra key', { native: '5', tokens: [], x: 1 }],
    ['a native amount that is not a canonical decimal', R('05')],
    ['a negative native amount', R('-5')],
    ['a contract in upper case', R(0, [{ contract: T1.toUpperCase().replace('0X', '0x'), amount: '1' }])],
    ['the same contract twice', R(0, [{ contract: T1, amount: '1' }, { contract: T1, amount: '2' }])],
    ['a zero token amount', R(1, [{ contract: T1, amount: '0' }])],
    ['five tokens', R(1, [1, 2, 3, 4, 5].map((i) => ({ contract: '0x' + String(i).repeat(40), amount: '1' })))],
    ['nothing set aside', R(0)],
    ['tokens not a list', { native: '1', tokens: {} }],
  ];
  for (const [name, reserve] of invalid) check(`the registry refuses a reservation with ${name}`, !parses(reserve));
  check('reservationOf: merges a token named twice (any case), leaves out zero amounts, stores nothing for an empty reservation',
    JSON.stringify(pending.reservationOf({ native: 4n, tokens: [{ contract: T1.toUpperCase().replace('0X', '0x'), amount: 2n }, { contract: T1, amount: 3n }, { contract: TOKEN, amount: 0n }] })) ===
      JSON.stringify({ reserve: { native: '4', tokens: [{ contract: T1, amount: '5' }] } }) &&
      Object.keys(pending.reservationOf({ native: 0n, tokens: [] })).length === 0 && Object.keys(pending.reservationOf(undefined)).length === 0);

  // What a quote sets aside (aa.ts aaQuoteReservation).
  const call = (value) => ({ to: RECIPIENT, value, data: new Uint8Array(0) });
  const res = (q) => JSON.stringify(aa.aaQuoteReservation(q), (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  check('aaQuoteReservation: the coin sent plus the displayed fee; a sponsored fee is not the account\'s; the token spent and a token fee\'s worst case',
    res({ calls: [call(5n), call(6n)], fee: 3n, sponsored: false }) === '{"native":"14","tokens":[]}' &&
      res({ calls: [call(5n)], fee: 3n, sponsored: true }) === '{"native":"5","tokens":[]}' &&
      res({ calls: [call(0n)], fee: 3n, sponsored: false, tokenSpend: { contract: TOKEN, amount: 9n, symbol: 'TKN' } }) === `{"native":"3","tokens":[{"contract":"${TOKEN}","amount":"9"}]}` &&
      res({ calls: [call(0n)], fee: 3n, sponsored: false, tokenGas: { token: T1, maxTokenCharge: 4n } }) === `{"native":"0","tokens":[{"contract":"${T1}","amount":"4"}]}` &&
      aa.aaQuoteReservation({ calls: [call(0n)], fee: 0n, sponsored: true }) === undefined);

  // sendAa's check of the signed operation for a quote on a root lane.
  const op = (nonce) => ({ nonce, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
  const throwsName = (fn) => { try { fn(); return null; } catch (e) { return e; } };
  const okGuard = () => undefined;
  const wrongPlace = throwsName(() => aa.rootLaneSignGuard({ key: 1n, pinnedNonce: null }, okGuard)(op(7n)));
  const moved = throwsName(() => aa.rootLaneSignGuard({ key: 0n, pinnedNonce: 7n }, okGuard)(op(8n)));
  const feeFirst = throwsName(() => aa.rootLaneSignGuard({ key: 1n, pinnedNonce: null }, () => { throw new Error('fee guard'); })(op(7n)));
  check('rootLaneSignGuard: the signed nonce must be on the quote\'s lane and, pinned, exactly the pinned nonce; signedFeeGuard runs first',
    wrongPlace?.message === en['aa.lanes.wrongPlace'] && aa.isAaLaneRefusalError(moved) && moved.reason === 'resend-moved' && feeFirst?.message === 'fee guard' &&
      throwsName(() => aa.rootLaneSignGuard({ key: 1n, pinnedNonce: null }, okGuard)(op((1n << 64n) | 3n))) === null);
  // Slice p33-15b: the route's own key is passed (0 for a USDC fee, the passkey's key for the passkey signer); until
  // then only a pin on lanes 1 to 3 was refused, so a lane-0 pin went out through the passkey on another lane.
  const PK = 5n << 64n;
  check('aaResendNeedsSameWay (the USDC-fee and passkey paths): refused whenever the pin\'s key is not the route\'s own key',
    aa.aaResendNeedsSameWay(null, 0n) === null && aa.aaResendNeedsSameWay({ sender: SENDER, nonceKey: 0n, nonce: 7n }, 0n) === null &&
      aa.aaResendNeedsSameWay({ sender: SENDER, nonceKey: PK, nonce: PK << 64n }, PK) === null &&
      aa.aaResendNeedsSameWay({ sender: SENDER, nonceKey: 0n, nonce: 7n }, PK)?.reason === 'resend-same-way' &&
      aa.aaResendNeedsSameWay({ sender: SENDER, nonceKey: PK, nonce: PK << 64n }, 0n)?.reason === 'resend-same-way' &&
      [1n, 2n, 3n].every((k) => aa.aaResendNeedsSameWay({ sender: SENDER, nonceKey: k, nonce: k << 64n }, 0n)?.reason === 'resend-same-way' &&
        aa.aaResendNeedsSameWay({ sender: SENDER, nonceKey: k, nonce: k << 64n }, PK)?.reason === 'resend-same-way'));
});

console.log('\ncheck-lanes: 6b. slice p29-H: parallel sends end to end (aa.ts over a fake node and bundler, the real pending registry)');
const LANES = { sendScreen: true };
const BAL = 10n ** 18n;
/**
 * A deployed account on a fresh fake chain, with this phone's registry. `kb`
 * is a bundle that says it is a Kernel v3.3 account: its spec is the
 * SimpleAccount one of bundleOn (the fake chain serves that factory), which
 * changes nothing that is checked here (eligibility reads only the account
 * type and whether the spec has its own nonce key; the operation's encoding
 * is not under test). `sb` is the same account as a SimpleAccount bundle,
 * which is never eligible.
 */
function parallelEnv(mod = aa, pendingModule = pending) {
  const st = memStore();
  const ch = fakeChain();
  ch.state.store = st;
  ch.state.deployed = true;
  const stop = mod.addAaBroadcastRecorder(pendingModule.pendingUserOpBroadcastRecorder(st));
  const sb = bundleOn(ch, mod);
  return { store: st, chain: ch, stop, sb, kb: { ...sb, accountType: 'kernel-v3.3' } };
}
const keyOf = (op) => lanes.laneKeyOfNonce(BigInt(op.nonce));
const errOf = (p) => p.then(() => null, (e) => e);
/** Four Send-screen sends while each earlier one still waits, then a fifth quote; on `mod` (an aa.ts copy). */
async function fourThenFifth(mod = aa, pendingModule = pending) {
  const env = parallelEnv(mod, pendingModule);
  const out = { env, quotes: [], keys: [], estimateKeys: [], errors: [], fifth: null, fifthEstimates: 0 };
  try {
    for (let i = 0; i < 4; i++) {
      const before = env.chain.state.estimates.length;
      const q = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + BigInt(i), { lanes: LANES }).catch((e) => e);
      if (q instanceof Error) {
        out.errors.push(q);
        out.keys.push('error');
        continue;
      }
      out.quotes.push(q);
      out.keys.push(q.rootLane?.key);
      const e = (await errOf(mod.checkAaQuoteBeforeApproval(env.kb.bundler, q))) ?? (await errOf(mod.sendAa(env.kb, owner, q, { kind: 'send' })));
      if (e) out.errors.push(e);
      out.estimateKeys.push(env.chain.state.estimates.slice(before).map(keyOf));
    }
    const before = env.chain.state.estimates.length;
    out.fifth = await errOf(mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 9n, { lanes: LANES }));
    out.fifthEstimates = env.chain.state.estimates.length - before;
    return out;
  } finally {
    env.stop();
  }
}
await runBlock("the block opening with the check: four Send-screen sends while each earlier one waits: lanes 0, 1, 2, 3 in turn, nothing ref…", async () => {
  const r = await fourThenFifth();
  const [q0, q1, q2, q3] = r.quotes;
  check('four Send-screen sends while each earlier one waits: lanes 0, 1, 2, 3 in turn, nothing refused', r.keys.join() === '0,1,2,3' && r.errors.length === 0, `${r.keys.join()} ${r.errors.map((e) => e.message).join(' | ')}`);
  check('the first (nothing waiting): lane 0, no Review line, the deposit counted as read', q0?.rootLane?.alongsideWaiting === false && q0.rootLane.depositAsZero === false && aa.aaQuoteAlongsideNotice(q0) === null);
  check('the others: beside a waiting one, the Review line (exact English), the deposit counted as zero',
    [q1, q2, q3].every((q) => q?.rootLane?.alongsideWaiting === true && q.rootLane.depositAsZero === true && aa.aaQuoteAlongsideNotice(q) === en['aa.lanes.alongside']) &&
      en['aa.lanes.alongside'] === 'An earlier operation from this account is still waiting to be included. This one goes out alongside it, and either of them may be included first.');
  check('each quote\'s registered lane (used by the check before the device prompt) is its own root lane',
    r.quotes.every((q, i) => aa.aaQuoteLane(q)?.key === BigInt(i)));
  check('the estimate is asked with the lane\'s own nonce at the quote, the check before the prompt and the send (never lane 0\'s for lanes 1 to 3)',
    r.estimateKeys.length === 4 && r.estimateKeys.every((keys, i) => keys.length === 3 && keys.every((k) => k === BigInt(i))), JSON.stringify(r.estimateKeys.map((k) => k.map(String))));
  const sent = r.env.chain.state.sent.map((op) => BigInt(op.nonce));
  check('signed and sent on lanes 0 to 3 with each lane\'s next sequence (lane 0 at 7, the others at 0)',
    sent.length === 4 && sent[0] === 7n && sent[1] === 1n << 64n && sent[2] === 2n << 64n && sent[3] === 3n << 64n, sent.map(String).join());
  const recs = opsIn(r.env.store);
  check('each record stores its lane and nonce from the signed operation, and what it sets aside (amount plus displayed fee)',
    recs.length === 4 && recs.every((rec, i) => rec.nonceKey === String(i) && rec.nonce === sent[i].toString() &&
      rec.reserve?.native === String(AMOUNT + BigInt(i) + r.quotes[i].fee) && rec.reserve.tokens.length === 0));
  check('a fifth while four wait: refused before any estimate, with the cap sentence (exact English); nothing sent',
    aa.isAaLaneRefusalError(r.fifth) && r.fifth.reason === 'full' && r.fifth.message === en['aa.lanes.full'] && r.fifthEstimates === 0 && r.env.chain.state.sent.length === 4,
    String(r.fifth?.message));
  const d = aa.describeAaError(r.fifth, { accountType: 'kernel-v3.3', deployed: true, sender: SENDER });
  check('describeAaError: the cap title and sentence, no "nonce" or "lane"',
    d?.title === en['aa.lanes.fullTitle'] && d.title === 'Four operations from this account are already waiting.' && d.detail === en['aa.lanes.full'] && !/nonce|lane/i.test(d.title + d.detail));
  // Lane 0's operation is included: lane 0 is free again, the others still wait.
  r.env.chain.state.sequence = 8n;
  const stop = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(r.env.store));
  const again = await aa.prepareAaSend(r.env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
  check('lane 0\'s operation included: the next send takes lane 0 again, beside the three still waiting (deposit counted as zero)',
    again.rootLane?.key === 0n && again.rootLane.alongsideWaiting === true && again.rootLane.depositAsZero === true);
  check('…and its reservation ended: only the three waiting operations are set aside',
    again.reservedForWaiting === [1, 2, 3].reduce((s, i) => s + AMOUNT + BigInt(i) + r.quotes[i].fee, 0n));
  for (const k of [1n, 2n, 3n]) r.env.chain.state.lanes.set(k, 1n);
  const quiet = await aa.prepareAaSend(r.env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
  check('all included: lane 0, no Review line, nothing set aside, the deposit counted as read',
    quiet.rootLane?.key === 0n && quiet.rootLane.alongsideWaiting === false && quiet.rootLane.depositAsZero === false && quiet.reservedForWaiting === undefined && aa.aaQuoteAlongsideNotice(quiet) === null);
  stop();
});
await runBlock("the block opening with the check: two quotes reviewed for lane 1; once the first is sent, the second is refused before the p…", async () => {
  // The lane is never switched silently: a second quote reviewed for the
  // same lane is refused once the first one took it.
  const env = parallelEnv();
  try {
    await aa.sendAa(env.kb, owner, await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES }), { kind: 'send' });
    const qa = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: LANES });
    const qb = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 2n, { lanes: LANES });
    await aa.sendAa(env.kb, owner, qa, { kind: 'send' });
    const sentBefore = env.chain.state.sent.length;
    const pre = await errOf(aa.checkAaQuoteBeforeApproval(env.kb.bundler, qb));
    const e = await errOf(aa.sendAa(env.kb, owner, qb, { kind: 'send' }));
    check('two quotes reviewed for lane 1; once the first is sent, the second is refused before the prompt and at sendAa (busy), never moved to lane 2',
      qa.rootLane?.key === 1n && qb.rootLane?.key === 1n && aa.isAaLaneBusyError(pre) && pre.reason === 'busy' && aa.isAaLaneBusyError(e) &&
        env.chain.state.sent.length === sentBefore);
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: lane 0 with nothing waiting and a deposit that covers the fee: the deposit shown, no top-u…", async () => {
  // The deposit counted as zero (the engine's RootLaneOption.depositAsZero).
  const env = parallelEnv();
  env.chain.state.deposit = 10n ** 17n;
  try {
    const q0 = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    await aa.sendAa(env.kb, owner, q0, { kind: 'send' });
    const q1 = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: LANES });
    await aa.checkAaQuoteBeforeApproval(env.kb.bundler, q1);
    await aa.sendAa(env.kb, owner, q1, { kind: 'send' });
    const [s0, s1] = env.chain.state.sent;
    check('lane 0 with nothing waiting and a deposit that covers the fee: the deposit shown, no top-up headroom (as before this slice)',
      q0.deposit === 10n ** 17n && q0.depositTopUpHeadroom === 0n && BigInt(s0.verificationGasLimit) === q0.verificationGasLimit);
    check('lane 1 beside it: the deposit counted as zero (not shown), the top-up headroom in the quote and in the signed operation',
      q1.deposit === undefined && q1.depositTopUpHeadroom === aa.AA_DEPOSIT_TOPUP_VERIFICATION_GAS &&
        BigInt(s1.verificationGasLimit) === q1.verificationGasLimit && q1.verificationGasLimit === q0.verificationGasLimit + aa.AA_DEPOSIT_TOPUP_VERIFICATION_GAS,
      `${q1.depositTopUpHeadroom} ${BigInt(s1.verificationGasLimit)} ${q1.verificationGasLimit}`);
    check('…and its displayed worst case covers what was signed (signedFeeGuard exact, so it went out)', env.chain.state.sent.length === 2 && q1.fee > q0.fee);
  } finally {
    env.stop();
  }
});
/** The balance scenario: 0.6 of 1 coin waits on lane 0, then a send of `second`; on `mod`. */
async function reservedBalance(mod = aa, pendingModule = pending) {
  const env = parallelEnv(mod, pendingModule);
  try {
    const q0 = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, 6n * 10n ** 17n, { lanes: LANES });
    await mod.sendAa(env.kb, owner, q0, { kind: 'send' });
    const estimatesBefore = env.chain.state.estimates.length;
    const big = await errOf(mod.prepareAaSend(env.kb, owner.address, RECIPIENT, 5n * 10n ** 17n, { lanes: LANES }));
    const bigEstimates = env.chain.state.estimates.length - estimatesBefore;
    const small = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, 3n * 10n ** 17n, { lanes: LANES });
    const probe = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, 1n, { lanes: LANES });
    const max = await mod.maxAaSendDetails(env.kb, owner.address, RECIPIENT, { lanes: LANES });
    return { env, q0, big, bigEstimates, small, probe, max, reserved: 6n * 10n ** 17n + q0.fee };
  } finally {
    env.stop();
  }
}
await runBlock("the block opening with the check: 0.6 of 1 coin waiting: a send of 0.5 is refused before any estimate (the balance less the …", async () => {
  const r = await reservedBalance();
  // Slice p29-J: the amount in the network's own coin (every digit), then the exact wei. Written out here without the
  // app's formatter: 18 decimals, trailing zeros dropped.
  const coinText = (wei) => {
    const frac = (wei % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
    return `${wei / 10n ** 18n}${frac ? `.${frac}` : ''}`;
  };
  const note = en['aa.lanes.reservedNote'].replace('{amount}', `${coinText(r.reserved)} test ETH (${r.reserved} wei)`);
  check('0.6 of 1 coin waiting: a send of 0.5 is refused before any estimate (the balance less the waiting amount and fee), the note says why in test ETH with the exact wei (exact English)',
    r.big?.name === 'AaFundingError' && r.bigEstimates === 0 && r.big.message.endsWith(`\n\n${note}`) && coinText(r.reserved).startsWith('0.6000') &&
      note === `The balance above leaves out ${coinText(r.reserved)} test ETH (${r.reserved} wei), set aside for this account’s operations that are still waiting to be included (their amounts and worst-case fees).`,
    String(r.big?.message));
  check('reservedNativeAmountText: the coin of the network entry (18 decimals, its symbol) and the wei; a network without an entry keeps wei only',
    aa.reservedNativeAmountText(600000123000000000n, 11155111n) === '0.600000123 test ETH (600000123000000000 wei)' &&
      aa.reservedNativeAmountText(5n, 1n) === '0.000000000000000005 ETH (5 wei)' && aa.reservedNativeAmountText(5n, 999999n) === '5 wei');
  check('…a send of 0.3 is quoted, on lane 1, with what is set aside on the quote', r.small.rootLane?.key === 1n && r.small.reservedForWaiting === r.reserved && r.small.senderBalance === BAL);
  check('Max leaves out what is set aside: the balance less the waiting amount and fee, less the fee of a 1-wei send on the same lane',
    r.max.amount === BAL - r.reserved - r.probe.fee, `${r.max.amount} vs ${BAL - r.reserved - r.probe.fee}`);
});
await runBlock("the block opening with the check: a quote that is not eligible (a SimpleAccount) gets no lane but has the waiting operations…", async () => {
  // Reservations of a quote that is not eligible, and their end.
  const env = parallelEnv();
  try {
    const q0 = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    await aa.sendAa(env.kb, owner, q0, { kind: 'send' });
    const q1 = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, 2n * AMOUNT, { lanes: LANES });
    await aa.sendAa(env.kb, owner, q1, { kind: 'send' });
    const simple = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    check('a quote that is not eligible (a SimpleAccount) gets no lane but has the waiting operations of OTHER lanes set aside (lane 1\'s; its own lane 0 is the guard\'s)',
      simple.rootLane === undefined && aa.aaQuoteLane(simple)?.key === 0n && simple.reservedForWaiting === 2n * AMOUNT + q1.fee);
    env.chain.state.lanes.set(1n, 1n);
    const afterInclusion = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    check('…lane 1\'s operation included: its reservation ends', afterInclusion.reservedForWaiting === undefined);
    env.chain.state.lanes.set(1n, 0n);
    ageRecords(env.store, 11 * MIN);
    env.chain.state.byHash = null;
    const afterDrop = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    check('…dropped (eleven minutes old, the bundler does not report it): its reservation ends too', afterDrop.reservedForWaiting === undefined);
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: a token send stores the tokens it spends and its fee in the coin", async () => {
  // Token reservations.
  const env = parallelEnv();
  env.chain.state.tokenBalance = 1000n;
  const tok = (amount) => ({ contract: TOKEN, recipient: RECIPIENT, amount, symbol: 'TKN', decimals: 6 });
  try {
    const q0 = await aa.prepareAaErc20Send(env.kb, owner.address, tok(600n), { lanes: LANES });
    await aa.sendAa(env.kb, owner, q0, { kind: 'send' });
    const rec = opsIn(env.store)[0];
    check('a token send stores the tokens it spends and its fee in the coin', rec?.reserve?.native === String(q0.fee) && rec.reserve.tokens.length === 1 && rec.reserve.tokens[0].contract === TOKEN && rec.reserve.tokens[0].amount === '600');
    const estimatesBefore = env.chain.state.estimates.length;
    const e = await errOf(aa.prepareAaErc20Send(env.kb, owner.address, tok(500n), { lanes: LANES }));
    check('600 of 1,000 waiting: a send of 500 is refused before any estimate, saying 400 can be sent (exact English)',
      e instanceof aa.AaReservedShortfallError && e.available === 400n && env.chain.state.estimates.length === estimatesBefore &&
        e.message === en['aa.lanes.tokenReserved'].replace('{symbol}', 'TKN').replace('{reserved}', '0.0006 TKN').replace('{available}', '0.0004 TKN') &&
        e.message === 'Part of this account’s TKN is set aside for its operations that are still waiting to be included: 0.0006 TKN. At most 0.0004 TKN can be sent now. Nothing was signed or sent.' &&
        aa.describeAaError(e, { accountType: 'kernel-v3.3', deployed: true, sender: SENDER })?.title === en['aa.lanes.reservedTitle']);
    const max = await aa.maxAaErc20Send(env.kb, owner.address, tok(0n), { lanes: LANES });
    const ok = await aa.prepareAaErc20Send(env.kb, owner.address, tok(400n), { lanes: LANES });
    check('the token Max is what is left (400), and 400 is quoted on lane 1', max === 400n && ok.rootLane?.key === 1n);
    // Slice p29-J: a quote that names the token without its decimals (tokenSpend only, as Swap, Lend, Stake, the Bridge
    // and the wallet handle pass it) keeps base units, in the string table's form. (The Send screen's option makes it
    // go out on lane 1, so lane 0's reservation counts.)
    const bare = await errOf(aa.prepareAaCalls(env.kb, owner.address, aa.aaErc20TransferCalls(TOKEN, RECIPIENT, 500n), { tokenSpend: { contract: TOKEN, amount: 500n, symbol: 'TKN' }, lanes: LANES }));
    check('slice p29-J: without the token\'s decimals the reserved amounts stay in base units (exact English)',
      bare instanceof aa.AaReservedShortfallError &&
        bare.message === 'Part of this account’s TKN is set aside for its operations that are still waiting to be included: 600 base units. At most 400 base units can be sent now. Nothing was signed or sent.',
      String(bare?.message));
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: while lane 0 waits, a Kernel quote made without the Send screen's option (every other path…", async () => {
  // Quotes that are not eligible behave exactly as before this slice.
  const env = parallelEnv();
  try {
    await aa.sendAa(env.kb, owner, await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES }), { kind: 'send' });
    const noOption = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 1n);
    const simple = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: LANES });
    const a = await errOf(aa.checkAaQuoteBeforeApproval(env.kb.bundler, noOption));
    const b = await errOf(aa.checkAaQuoteBeforeApproval(env.sb.bundler, simple));
    check('while lane 0 waits, a Kernel quote made without the Send screen\'s option (every other path) stays on lane 0 and is refused by the p29-G guard',
      noOption.rootLane === undefined && aa.aaQuoteLane(noOption)?.key === 0n && aa.isAaLaneBusyError(a) && a.reason === 'busy');
    check('…so is a SimpleAccount quote made with it', simple.rootLane === undefined && aa.aaQuoteLane(simple)?.key === 0n && aa.isAaLaneBusyError(b));
    check('…and their estimates asked with lane 0\'s nonce, as before', env.chain.state.estimates.slice(-2).every((op) => keyOf(op) === 0n));
  } finally {
    env.stop();
  }
  const fresh = parallelEnv();
  try {
    fresh.chain.state.deployed = false;
    const q = await aa.prepareAaSend(fresh.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    check('an account not deployed yet (the operation deploys it): no lane, as before', q.rootLane === undefined && aa.aaQuoteLane(q)?.key === 0n);
  } finally {
    fresh.stop();
  }
});
/** "Send again": lanes 0, 1 and 2 used, all eleven minutes old, the bundler holding 0 and 1 but not 2; then `then(env, records)`. */
async function droppedLaneTwo(mod = aa, then) {
  const env = parallelEnv(mod);
  try {
    for (let i = 0; i < 3; i++) {
      await mod.sendAa(env.kb, owner, await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + BigInt(i), { lanes: LANES }), { kind: 'send' });
    }
    ageRecords(env.store, 11 * MIN);
    const records = opsIn(env.store);
    const held = new Set(records.filter((r) => r.nonceKey !== '2').map((r) => r.userOpHash));
    env.chain.state.byHash = (hash) => (held.has(String(hash).toLowerCase()) ? { userOperation: {} } : null);
    return await then(env, records);
  } finally {
    env.stop();
  }
}
await runBlock("the block opening with the check: a dropped operation on lane 2 (lanes 0 and 1 held, lane 3 free): the next send reuses lane…", async () => {
  const r = await droppedLaneTwo(aa, async (env, records) => {
    const plain = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    const dropped = records.find((x) => x.nonceKey === '2');
    const pin = { sender: SENDER, nonceKey: 2n, nonce: BigInt(dropped.nonce) };
    const otherAccount = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: { ...pin, sender: OTHER_SENDER } } });
    const pinned = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: pin } });
    const sentBefore = env.chain.state.sent.length;
    await aa.checkAaQuoteBeforeApproval(env.kb.bundler, pinned);
    await aa.sendAa(env.kb, owner, pinned, { kind: 'send' });
    const sentNonce = BigInt(env.chain.state.sent[sentBefore].nonce);
    const sameWay = await errOf(aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: pin } }));
    const passkeyPin = await errOf(aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: { sender: SENDER, nonceKey: 5n << 64n, nonce: 5n << 128n } } }));
    return { plain, pinned, pin, sentNonce, sameWay, passkeyPin, otherAccount };
  });
  check('a dropped operation on lane 2 (lanes 0 and 1 held, lane 3 free): the next send reuses lane 2 first, so the dropped one can no longer go through',
    r.plain.rootLane?.key === 2n && r.plain.rootLane.alongsideWaiting === true);
  check('"Send again" pinned to it: lane 2, signed for exactly the dropped operation\'s nonce', r.pinned.rootLane?.key === 2n && r.pinned.rootLane.pinnedNonce === r.pin.nonce && r.sentNonce === r.pin.nonce);
  check('…the same pin on a quote that cannot take lane 2 (a SimpleAccount): refused before any estimate, "send it again the way it was first sent"',
    aa.isAaLaneRefusalError(r.sameWay) && r.sameWay.reason === 'resend-same-way' && r.sameWay.message === en['aa.lanes.resendSameWay']);
  check('…a pin on a key that is not a root lane (a passkey\'s) on the owner path: refused the same way',
    aa.isAaLaneRefusalError(r.passkeyPin) && r.passkeyPin.reason === 'resend-same-way');
  check('…a pin for another account is ignored', r.otherAccount.rootLane?.key === 2n && r.otherAccount.rootLane.pinnedNonce === null);
  const moved = await droppedLaneTwo(aa, async (env, records) => {
    const dropped = records.find((x) => x.nonceKey === '2');
    env.chain.state.lanes.set(2n, 1n);
    const before = env.chain.state.estimates.length;
    const e = await errOf(aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: { sender: SENDER, nonceKey: 2n, nonce: BigInt(dropped.nonce) } } }));
    return { e, estimates: env.chain.state.estimates.length - before };
  });
  check('"Send again" once the dropped operation\'s place was used: refused before any estimate (exact English), nothing signed',
    aa.isAaLaneRefusalError(moved.e) && moved.e.reason === 'resend-moved' && moved.e.message === en['aa.lanes.resendMoved'] && moved.estimates === 0 &&
      en['aa.lanes.resendMoved'].endsWith('Nothing was signed or sent. Check Activity before you send it again.'));
});

console.log('\ncheck-lanes: 7a. slice p29-J: the Review line of a send that takes a dropped operation\'s place');
const TAKES_PLACE_EN = 'An earlier operation from this account, {hash}, listed under Pending on this phone in Activity, has not been included and is most likely dropped. This send takes its place in the account’s order, so only one of the two can be included: once this send is included, the earlier one can never be included.';
const short = (h) => `${h.slice(0, 6)}…${h.slice(-4)}`;
/**
 * The slice p29-J scenario on `mod`: lanes 0, 1 and 2 used, lane 2's operation dropped (droppedLaneTwo). A plain
 * Send-screen quote, "Send again" of the dropped one (with and without its hash in the pin), then a plain quote
 * reviewed and the dropped operation included before Approve.
 */
async function takesPlaceScenario(mod = aa) {
  return droppedLaneTwo(mod, async (env, records) => {
    const dropped = records.find((x) => x.nonceKey === '2');
    const plain = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    const pin = { sender: SENDER, nonceKey: 2n, nonce: BigInt(dropped.nonce) };
    const again = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: { ...pin, userOpHash: dropped.userOpHash.toUpperCase().replace('0X', '0x') } } });
    const againNoHash = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: pin } });
    const againOther = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: { sendScreen: true, resendOf: { ...pin, userOpHash: H(0x999) } } });
    // Reviewed, then the dropped operation is included after all before Approve.
    const raced = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 5n, { lanes: LANES });
    env.chain.state.lanes.set(2n, 1n);
    const sentBefore = env.chain.state.sent.length;
    const racePre = await errOf(mod.checkAaQuoteBeforeApproval(env.kb.bundler, raced));
    const raceSend = await errOf(mod.sendAa(env.kb, owner, raced, { kind: 'send' }));
    const raceSent = env.chain.state.sent.length - sentBefore;
    // The dropped one still not included: the plain quote goes out, signed for exactly its place.
    env.chain.state.lanes.set(2n, 0n);
    const fresh = await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 6n, { lanes: LANES });
    await mod.checkAaQuoteBeforeApproval(env.kb.bundler, fresh);
    const before = env.chain.state.sent.length;
    const sendErr = await errOf(mod.sendAa(env.kb, owner, fresh, { kind: 'send' }));
    const sentNonce = env.chain.state.sent.length > before ? BigInt(env.chain.state.sent[before].nonce) : null;
    return { dropped, plain, again, againNoHash, againOther, raced, racePre, raceSend, raceSent, fresh, sendErr, sentNonce };
  });
}
await runBlock("the block opening with the check: a plain send reusing the dropped operation's lane: the quote says so and names that operat…", async () => {
  const r = await takesPlaceScenario();
  const want = TAKES_PLACE_EN.replace('{hash}', short(r.dropped.userOpHash));
  check('a plain send reusing the dropped operation\'s lane: the quote says so and names that operation (hash and nonce)',
    r.plain.rootLane?.key === 2n && r.plain.rootLane.reusesDropped === true && r.plain.rootLane.takesPlaceOf?.userOpHash === r.dropped.userOpHash &&
      r.plain.rootLane.takesPlaceOf.nonce === BigInt(r.dropped.nonce));
  check('…the Review line names it by its short hash, the way the guard\'s refusal does (exact English)',
    aa.aaQuoteDroppedNotice(r.plain) === want && en['aa.lanes.takesDroppedPlace'] === TAKES_PLACE_EN && aa.shortUserOpHash(r.dropped.userOpHash) === short(r.dropped.userOpHash) &&
      !/nonce|lane/i.test(want), String(aa.aaQuoteDroppedNotice(r.plain)));
  check('"Send again" of that same operation (its hash in the pin, any case): the same lane and place, no line',
    r.again.rootLane?.key === 2n && r.again.rootLane.reusesDropped === true && r.again.rootLane.takesPlaceOf === null && aa.aaQuoteDroppedNotice(r.again) === null);
  check('…a pin without its hash: every dropped operation of the place counts as the one sent again, no line',
    r.againNoHash.rootLane?.takesPlaceOf === null && aa.aaQuoteDroppedNotice(r.againNoHash) === null);
  check('…"Send again" of ANOTHER operation of the same place (another hash): the dropped one on it is named',
    r.againOther.rootLane?.takesPlaceOf?.userOpHash === r.dropped.userOpHash && aa.aaQuoteDroppedNotice(r.againOther) === want);
  check('the dropped operation included between Review and Approve: refused before the device prompt (the reviewed place), nothing sent',
    r.racePre?.message === en['aa.lanes.wrongPlace'] && r.raceSent === 0, String(r.racePre?.message));
  check('…and at sendAa, before anything is signed, with the same sentence',
    r.raceSend?.message === en['aa.lanes.wrongPlace'] && r.raceSent === 0, String(r.raceSend?.message));
  check('still dropped: the send goes out, signed for exactly the named operation\'s nonce',
    r.sendErr === null && r.fresh.rootLane?.takesPlaceOf !== null && r.sentNonce === BigInt(r.dropped.nonce), `${r.sendErr?.message} ${r.sentNonce}`);
});
await runBlock("the block opening with the check: no line on a free lane: four parallel sends, and an old record on lane 0 that could not be…", async () => {
  // No line on a free lane: nothing recorded, every lane of four parallel sends, and an old record that could not be
  // checked (unchecked-old counts as free) on lane 0.
  const four = await fourThenFifth();
  const env = parallelEnv();
  try {
    await aa.sendAa(env.kb, owner, await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES }), { kind: 'send' });
    ageRecords(env.store, 11 * MIN);
    env.chain.state.byHash = 'throw';
    const q = await aa.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: LANES });
    check('no line on a free lane: four parallel sends, and an old record on lane 0 that could not be checked',
      four.quotes.length === 4 && four.quotes.every((x) => x.rootLane?.reusesDropped === false && x.rootLane.takesPlaceOf === null && aa.aaQuoteDroppedNotice(x) === null) &&
        q.rootLane?.key === 0n && q.rootLane.reusesDropped === false && aa.aaQuoteDroppedNotice(q) === null);
  } finally {
    env.stop();
  }
  const simple = parallelEnv();
  try {
    const q = await aa.prepareAaSend(simple.sb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES });
    check('no line for a quote without a root lane (a SimpleAccount)', q.rootLane === undefined && aa.aaQuoteDroppedNotice(q) === null);
  } finally {
    simple.stop();
  }
});
await runBlock("the block opening with the check: droppedPlaceTaken: only an operation of exactly the quote's nonce, the most recent one nam…", async () => {
  const D = (h, n) => ({ userOpHash: h, nonce: n });
  const a = H(0xa1);
  const b = H(0xb2);
  const c = H(0xc3);
  const list = [D(a, 5n), D(b, 6n), D(c, 5n)];
  const name = (x) => x?.userOpHash ?? null;
  check('droppedPlaceTaken: only an operation of exactly the quote\'s nonce, the most recent one named; none for another nonce',
    name(aa.droppedPlaceTaken(list, 5n, null)) === c && name(aa.droppedPlaceTaken(list, 6n, null)) === b && aa.droppedPlaceTaken(list, 7n, null) === null && aa.droppedPlaceTaken([], 5n, null) === null);
  check('droppedPlaceTaken: "Send again" leaves out the operation sent again (hash in any case), names another of the same place; a pin without a hash names none',
    name(aa.droppedPlaceTaken(list, 5n, { userOpHash: c.toUpperCase().replace('0X', '0x') })) === a && aa.droppedPlaceTaken([D(a, 5n)], 5n, { userOpHash: a }) === null &&
      aa.droppedPlaceTaken(list, 5n, {}) === null);
  const op = (nonce) => ({ nonce, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
  const throwsMsg = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
  const lane2 = { key: 2n, pinnedNonce: null, takesPlaceOf: { userOpHash: a, nonce: (2n << 64n) | 3n } };
  check('rootLaneSignGuard: a quote that takes a dropped operation\'s place is signed only for that nonce',
    throwsMsg(() => aa.rootLaneSignGuard(lane2, () => undefined)(op((2n << 64n) | 4n))) === en['aa.lanes.wrongPlace'] &&
      throwsMsg(() => aa.rootLaneSignGuard(lane2, () => undefined)(op((2n << 64n) | 3n))) === null);
});

console.log('\ncheck-lanes: 6c. slice p29-H: where it is wired (source)');
await runBlock("the block opening with the check: the Send screen passes its lane option to exactly the owner smart-account quote and Max (f…", async () => {
  const src = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
  const send = src('src/screens/SendScreen.tsx');
  // Asked of the Send screen's parts as structure, so these hold when the
  // screen is split up. The lane option carries the "Send again" pin for the
  // owner's quotes, and resendOption() carries it for the USDC-fee and passkey
  // quotes: a quote without it would not take the dropped operation's place,
  // so both it and the new one could go through.
  const lastArg = (c) => c.args[c.args.length - 1] ?? '';
  const sendLanesOk = (q) => {
    const parts = screenParts(q, 'Send');
    // The owner's calls are the ones on the owner's bundle (`bundle`); the
    // passkey's Max (on `pbundle`) is quoted without the option.
    const owner = ['prepareAaSend', 'prepareAaErc20Send', 'maxAaErc20Send', 'maxAaSendDetails']
      .map((f) => callSites(q, parts, f).filter((c) => c.args[0] === 'bundle'));
    return owner.every((c) => c.length === 1) && owner.flat().every((c) => /(^|[{,] )lanes: sendScreenLanes\(\)(,| })/.test(lastArg(c))) &&
      callSites(q, parts, 'sendScreenLanes').length === 4;
  };
  const sendResendOk = (q) => {
    const parts = screenParts(q, 'Send');
    const quotes = ['prepareAaTokenGasErc20Send', 'prepareAaTokenGasSend', 'preparePasskeyCalls'].map((f) => callSites(q, parts, f));
    const same = callSites(q, parts, 'aaResendNeedsSameWay').map((c) => c.args.join(', '));
    return quotes[0].length === 1 && quotes[1].length === 1 && quotes[2].length === 2 &&
      quotes.flat().every((c) => lastArg(c) === 'resendOption()' || /(^|[{,] )\.\.\.resendOption\(\)(,| })/.test(lastArg(c))) &&
      callSites(q, parts, 'resendOption').length === 4 &&
      same.length === 4 && same.filter((a) => a === 'aaResendPin(), 0n').length === 2 &&
      same.filter((a) => a === 'aaResendPin(), passkeyLaneKey(pbundle)').length === 2;
  };
  check('the Send screen passes its lane option to exactly the owner smart-account quote and Max (four calls)', sendLanesOk(appSource));
  check('…mutant caught: the owner\'s Max quoted without the lane option (and so without the pin)',
    ...mutantCaught(appSource, [{ node: (q) => callSites(q, screenParts(q, 'Send'), 'maxAaSendDetails').filter((c) => c.args[0] === 'bundle').map((c) => c.node.arguments.at(-1)),
      to: '{}', what: "the owner's maxAaSendDetails call in Send" }], (t) => !sendLanesOk(t)));
  // Slice p33-15b: with the route's own key, and the pin passed to the USDC-fee and passkey quotes too.
  check('the passkey and USDC-fee paths refuse a "Send again" from another key before quoting (and before Max), and pass the pin to their quotes', sendResendOk(appSource));
  check('…mutant caught: the USDC-fee quote without the pin',
    ...mutantCaught(appSource, [{
      node: (q) => callSites(q, screenParts(q, 'Send'), 'prepareAaTokenGasSend').flatMap((c) => {
        const opts = c.node.arguments.at(-1);
        return opts && ts.isObjectLiteralExpression(opts) ? opts.properties.filter((p) => ts.isSpreadAssignment(p) && q.normalized(p.expression) === 'resendOption()') : [];
      }),
      to: '...{}', what: "the resendOption() spread of Send's USDC-fee quote (prepareAaTokenGasSend)",
    }], (t) => !sendResendOk(t)));
  // The two lines the mutation run found unpinned (the engine refuses either way; these keep the screen's order and
  // keep a second passkey send from the same screen from being refused for the first one's pin).
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the passkey Review throws its "Send again" refusal before quoting, and a passkey send that went out uses the pin up (as the owner path does)',
    /const passkeySameWay = aaResendNeedsSameWay\(aaResendPin\(\), passkeyLaneKey\(pbundle\)\);\n\s*if \(passkeySameWay\) throw passkeySameWay;/.test(send) &&
      /await sendPasskeyCalls\([\s\S]{0,900}?\);\n(?:\s*\/\/[^\n]*\n)*\s*setResendPinParam\(null\);/.test(send));
  // The Swap screen's steps and their hook (src/screens/swap/) are read with the screen.
  const sendScreenOptionFree = (read) => ['src/wallet/passkeys.ts', 'src/wallet/token-gas.ts', 'src/wallet/cold-aa.ts', 'src/screens/SwapScreen.tsx', 'src/screens/swap/swap-flow.ts', 'src/screens/swap/useSwapFlow.ts', 'src/wallet/sessions.ts']
    .every((rel) => !read(rel).includes('sendScreen: true'));
  check('no other file passes the Send screen\'s option', sendScreenOptionFree(src));
  check('…mutant caught: the Swap screen\'s smart-account step passing the Send screen\'s option',
    !sendScreenOptionFree((rel) => (rel === 'src/screens/swap/swap-flow.ts' ? src(rel).replace("{ kind: 'swap' }", "{ kind: 'swap', sendScreen: true }") : src(rel))));
  // The line about a parallel send, and the dropped operation's line in a
  // warning box, read off the confirm's elements over all of Send's parts.
  const alongsideOk = (q) => callSites(q, screenParts(q, 'Send'), 'aaQuoteAlongsideNotice')
    .some((c) => c.args.join() === 'quote' && c.node.parent && ts.isJsxExpression(c.node.parent));
  const droppedOk = (q) => elementsIn(q, screenParts(q, 'Send'), 'WarningBox')
    .some((e) => e.childText === '{aaQuoteDroppedNotice(quote)}' && !e.attributes.has('announce') &&
      guardsOf(q, e.node).some((g) => g.branch === 'then' && /(^|&& )aaQuoteDroppedNotice\(quote\)$/.test(g.condition)));
  // For the mutants: the rendered calls of the line, and the outermost {…} child of JSX around a node.
  const alongsideCalls = (q) => callSites(q, screenParts(q, 'Send'), 'aaQuoteAlongsideNotice').filter((c) => c.args.join() === 'quote' && c.node.parent && ts.isJsxExpression(c.node.parent)).map((c) => c.node);
  const jsxChildAround = (node) => {
    let found = null;
    for (let n = node.parent; n; n = n.parent) {
      if (ts.isJsxExpression(n) && n.parent && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent)) && n !== node.parent) {
        found = n;
        break;
      }
    }
    return found;
  };
  check('the Review shows the line for a parallel send', alongsideOk(appSource));
  check('…mutant caught: the parallel-send line no longer rendered',
    ...mutantCaught(appSource, [{ node: alongsideCalls, to: 'null', what: "Send's rendered aaQuoteAlongsideNotice(quote)" }], (t) => !alongsideOk(t)));
  check('…mutant caught: the parallel-send line removed',
    ...mutantCaught(appSource, [{ node: (q) => alongsideCalls(q).map(jsxChildAround), to: '', what: "the {…} around Send's parallel-send line" }], (t) => !alongsideOk(t)));
  check('slice p29-J: the Review shows the dropped operation\'s line in a warning box', droppedOk(appSource));
  check('…mutant caught: the dropped operation\'s line as plain text',
    ...mutantCaught(appSource, [{
      node: (q) => elementsIn(q, screenParts(q, 'Send'), 'WarningBox').filter((e) => e.childText === '{aaQuoteDroppedNotice(quote)}').map((e) => e.element),
      to: (text) => text.replaceAll('WarningBox', 'Text'), what: "Send's WarningBox with the dropped operation's line",
    }], (t) => !droppedOk(t)));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: slice p29-J: "Send again" carries the operation\'s hash to the pin',
    send.includes("...(typeof resendPinParam.userOpHash === 'string' ? { userOpHash: resendPinParam.userOpHash } : {}),") &&
      src('src/components/PendingTransactions.tsx').includes('nonceKey: record.nonceKey, nonce: record.nonce, userOpHash: record.userOpHash }'));
  const pt = src('src/components/PendingTransactions.tsx');
  check('"Send again" carries the dropped operation\'s place, and keeps a lane 1 to 3 record listed (so its place is offered first)',
    pt.includes('nonceKey: record.nonceKey, nonce: record.nonce') && /if \(own === null \|\| own\.key <= 0n \|\| own\.key >= BigInt\(MAX_WAITING_PER_ACCOUNT\)\) \{\s*await forgetUserOperation/.test(pt) &&
      src('src/screens/ActivityScreen.tsx').includes('resendOf: prefill.resendOf'));
  const aaSrc = src('src/wallet/aa.ts');
  check('sendAa passes the quote\'s lane to the engine with the deposit rule, and checks the signed nonce after signedFeeGuard',
    aaSrc.includes('...(lane ? { rootLane: { nonceKey: lane.key, depositAsZero: lane.depositAsZero } } : {}),') &&
      aaSrc.includes('beforeSign: resendPinSignGuard(quote.resendPin, lane ? rootLaneSignGuard(lane, feeGuard) : feeGuard),') &&
      aaSrc.includes('const feeGuard = signedFeeGuard(fees, quote.sponsored ? 0n : quote.fee);'));
  check('the pre-prompt comparison uses the signing limits with the deposit counted as zero for such a quote',
    aaSrc.includes('}, lane?.depositAsZero === true ? depositAsZeroSigningLimits(bundle.client) : bundle.client);'));
});

console.log('\ncheck-lanes: 6d. slice p29-H: mutants');
await mutantBlock("MH1: the lowest free lane off by one", async () => {
  // MH1: the lowest free lane off by one.
  const { aaM, lanesM } = await aaOnMutantLanes(
    "  for (let i = 0; i < MAX_WAITING_PER_ACCOUNT; i++) {\n    if (classOf(i) === 'free')",
    "  for (let i = 1; i < MAX_WAITING_PER_ACCOUNT; i++) {\n    if (classOf(i) === 'free')",
  );
  const r = await fourThenFifth(aaM);
  check('MH1 caught: the lowest free lane off by one, the first send no longer goes on lane 0 (the "lanes 0, 1, 2, 3" check fails)', r.keys.join() !== '0,1,2,3', r.keys.join());
  check('MH1 caught by the allocation table too', lanesM.allocateRootLane(['free', 'free', 'free', 'free']).key !== 0n);
});
await mutantBlock("MH2: a dropped lane not preferred", async () => {
  // MH2: a dropped lane not preferred.
  const { aaM } = await aaOnMutantLanes(
    "    if (classOf(i) === 'dropped') return { kind: 'lane', key: BigInt(i), reusesDropped: true, othersWaiting: othersWaiting(i) };\n",
    '',
  );
  const key = await droppedLaneTwo(aaM, async (env) => (await aaM.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES })).rootLane?.key);
  check('MH2 caught: without the dropped-first rule the next send takes free lane 3 and leaves the dropped one able to go through', key === 3n, String(key));
});
await mutantBlock("MH3: a cap of five", async () => {
  // MH3: a cap of five.
  const { aaM } = await aaOnMutantLanes('export const MAX_WAITING_PER_ACCOUNT = ROOT_LANE_COUNT;', 'export const MAX_WAITING_PER_ACCOUNT = ROOT_LANE_COUNT + 1;');
  const r = await fourThenFifth(aaM);
  check('MH3 caught: with a cap of five the fifth quote is not refused with the cap sentence (the "a fifth while four wait" check fails)',
    !(aaM.isAaLaneRefusalError(r.fifth) && r.fifth.reason === 'full'), String(r.fifth?.message));
});
await mutantBlock("MH4: the reservation left out of the balance check", async () => {
  // MH4: the reservation left out of the balance check.
  const m = await importMutant('src/wallet/aa.ts', '  const balance = availableAfterReservation(senderBalance, reserved.native);', '  const balance = senderBalance;');
  const r = await reservedBalance(m);
  check('MH4 caught: without the reservation in the balance check the 0.5 send is quoted while 0.6 waits', r.big === null || r.big?.name !== 'AaFundingError');
});
await mutantBlock("MH5: the reservation left out of Max", async () => {
  // MH5: the reservation left out of Max.
  const m = await importMutant('src/wallet/aa.ts', 'const available = availableAfterReservation(probe.senderBalance, probe.reservedForWaiting ?? 0n);', 'const available = probe.senderBalance;');
  const r = await reservedBalance(m);
  check('MH5 caught: without it Max offers the waiting operation\'s amount and fee again', r.max.amount === BAL - r.probe.fee);
});
await mutantBlock("MH5b: the reservation not stored with the record", async () => {
  // MH5b: the reservation not stored with the record.
  const pm = await importMutant('src/wallet/pending-transactions.ts', '    ...reservationOf(event.reserve),\n', '');
  const r = await reservedBalance(aa, pm);
  check('MH5b caught: a record without its reservation sets nothing aside (the 0.5 send is quoted)', r.big === null);
});
await mutantBlock("MH6: an ineligible send given a lane (every path treated as the Send screen's)", async () => {
  // MH6: an ineligible send given a lane (every path treated as the Send screen's).
  const m = await importMutant('src/wallet/aa.ts', '      sendScreen: options.lanes?.sendScreen === true,', '      sendScreen: true,');
  const env = parallelEnv(m);
  try {
    await m.sendAa(env.kb, owner, await m.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT), { kind: 'send' });
    const q = await m.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 1n);
    const e = await errOf(m.checkAaQuoteBeforeApproval(env.kb.bundler, q));
    check('MH6 caught: a quote of another path goes out beside the waiting one instead of being refused (the "stays on lane 0" check fails)', q.rootLane?.key === 1n && e === null);
  } finally {
    env.stop();
  }
});
await mutantBlock("MH6b: eligibility that ignores the account type", async () => {
  // MH6b: eligibility that ignores the account type.
  const { aaM } = await aaOnMutantLanes("    (f.accountType === 'kernel-v3.3' || f.accountType === 'kernel-7702') &&\n", '');
  const env = parallelEnv(aaM);
  try {
    await aaM.sendAa(env.sb, owner, await aaM.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT), { kind: 'send' });
    const q = await aaM.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: LANES });
    check('MH6b caught: a SimpleAccount quote given lane 1 (the SimpleAccount check fails)', q.rootLane?.key === 1n);
  } finally {
    env.stop();
  }
});
await mutantBlock("MH7: the estimate asked with lane 0's nonce at the quote", async () => {
  // MH7: the estimate asked with lane 0's nonce at the quote.
  const m = await importMutant('src/wallet/aa.ts',
    '  const nonce = lane !== null && lane.key !== ROOT_LANE_KEY ? await bundle.client.getNonce(owner, { rootLane: lane.key }) : nonceRead;',
    '  const nonce = nonceRead;');
  const r = await fourThenFifth(m);
  check('MH7 caught: the quote\'s estimate asked with lane 0\'s nonce for lanes 1 to 3 (the "lane\'s own nonce" check fails)',
    r.estimateKeys.slice(1).some((keys) => keys.some((k) => k === 0n)), JSON.stringify(r.estimateKeys.map((k) => k.map(String))));
});
await mutantBlock("MH7b: the same at the check before the device prompt", async () => {
  // MH7b: the same at the check before the device prompt.
  const m = await importMutant('src/wallet/aa.ts', '      bundle.client.getNonce(owner, lane !== null ? { rootLane: lane.key } : {}),', '      bundle.client.getNonce(owner),');
  const r = await fourThenFifth(m);
  check('MH7b caught: the pre-prompt estimate asked with lane 0\'s nonce (the same check fails)',
    r.estimateKeys.slice(1).some((keys) => keys.some((k) => k === 0n)), JSON.stringify(r.estimateKeys.map((k) => k.map(String))));
});
await mutantBlock("MH8: the deposit counted as read beside a waiting operation", async () => {
  // MH8: the deposit counted as read beside a waiting operation.
  const m = await importMutant('src/wallet/aa.ts', '  const deposit = lane?.depositAsZero === true ? 0n : depositRead;', '  const deposit = depositRead;');
  const env = parallelEnv(m);
  env.chain.state.deposit = 10n ** 17n;
  try {
    await m.sendAa(env.kb, owner, await m.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES }), { kind: 'send' });
    const q1 = await m.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: LANES });
    const e = await errOf(m.checkAaQuoteBeforeApproval(env.kb.bundler, q1));
    check('MH8 caught: the quote leaves out the headroom the engine signs on lane 1, so the check before the prompt refuses the fee (the deposit check fails)',
      q1.depositTopUpHeadroom === 0n && e?.name === 'AaFeeRoseError', String(e?.message));
  } finally {
    env.stop();
  }
});

console.log('\ncheck-lanes: 7b. slice p29-J: mutants');
await mutantBlock("MJ1: the Review line shown for a free lane (the notice no longer asks whether the lane reuses a dropped place)", async () => {
  // MJ1: the Review line shown for a free lane (the notice no longer asks whether the lane reuses a dropped place).
  const m = await importMutant('src/wallet/aa.ts',
    "  if (!lane || lane.reusesDropped !== true || !lane.takesPlaceOf) return null;\n  return t('aa.lanes.takesDroppedPlace', { hash: shortUserOpHash(lane.takesPlaceOf.userOpHash) });",
    "  if (!lane) return null;\n  return t('aa.lanes.takesDroppedPlace', { hash: shortUserOpHash(lane.takesPlaceOf?.userOpHash ?? '') });");
  const r = await fourThenFifth(m);
  check('MJ1 caught: the line shown for a free lane (the "no line on a free lane" check fails)', r.quotes.some((q) => m.aaQuoteDroppedNotice(q) !== null));
});
await mutantBlock("MJ1b: the same through the planner: every record on the allocated lane that does not occupy it named, whatever the class", async () => {
  // MJ1b: the same through the planner: every record on the allocated lane that does not occupy it named, whatever the class.
  const m = await aaMutantMany([
    ["  const droppedOnLane = allocation.reusesDropped\n    ? states\n        .filter((s) => s.state === 'dropped' &&", "  const droppedOnLane = true\n    ? states\n        .filter((s) => s.state !== 'waiting' &&"],
    ['  if (!lane || lane.reusesDropped !== true || !lane.takesPlaceOf) return null;', '  if (!lane || !lane.takesPlaceOf) return null;'],
  ]);
  const env = parallelEnv(m);
  try {
    await m.sendAa(env.kb, owner, await m.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES }), { kind: 'send' });
    ageRecords(env.store, 11 * MIN);
    env.chain.state.byHash = 'throw';
    const q = await m.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: LANES });
    check('MJ1b caught: an old record that could not be checked named on a free lane (the same check fails)', m.aaQuoteDroppedNotice(q) !== null);
  } finally {
    env.stop();
  }
});
await mutantBlock("MJ2: the line shown for \"Send again\" of that same operation", async () => {
  // MJ2: the line shown for "Send again" of that same operation.
  const m = await importMutant('src/wallet/aa.ts', '  const others = resendOf\n', '  const others = null\n');
  const r = await takesPlaceScenario(m);
  check('MJ2 caught: the line shown for "Send again" of the same operation (the "Send again … no line" check fails)', m.aaQuoteDroppedNotice(r.again) !== null);
});
await mutantBlock("MJ3: the line missing when a dropped lane is reused (allocation no longer says it reuses a dropped place)", async () => {
  // MJ3: the line missing when a dropped lane is reused (allocation no longer says it reuses a dropped place).
  const { aaM } = await aaOnMutantLanes(
    "    if (classOf(i) === 'dropped') return { kind: 'lane', key: BigInt(i), reusesDropped: true, othersWaiting: othersWaiting(i) };",
    "    if (classOf(i) === 'dropped') return { kind: 'lane', key: BigInt(i), reusesDropped: false, othersWaiting: othersWaiting(i) };",
  );
  const r = await takesPlaceScenario(aaM);
  check('MJ3 caught: the line missing when the dropped operation\'s lane is reused (the "plain send … names that operation" check fails)',
    r.plain.rootLane?.key === 2n && aaM.aaQuoteDroppedNotice(r.plain) === null);
});
await mutantBlock("MJ3b: the line missing because the quote never names the operation (no nonce match kept)", async () => {
  // MJ3b: the line missing because the quote never names the operation (no nonce match kept).
  const m = await importMutant('src/wallet/aa.ts', '  const samePlace = dropped.filter((d) => d.nonce === nonce);', '  const samePlace = dropped.filter((d) => d.nonce !== d.nonce);');
  const r = await takesPlaceScenario(m);
  check('MJ3b caught: the dropped operation never named (the same check fails)', m.aaQuoteDroppedNotice(r.plain) === null);
});
await mutantBlock("MJ4 / MJ5: the place not held at the check before the prompt, or at signing", async () => {
  // MJ4 / MJ5: the place not held at the check before the prompt, or at signing.
  const pre = await importMutant('src/wallet/aa.ts', "    if (takesPlaceOf !== null && nonceNow !== takesPlaceOf.nonce) throw new Error(t('aa.lanes.wrongPlace'));\n", '');
  const rp = await takesPlaceScenario(pre);
  check('MJ4 caught: without the check before the prompt the raced quote passes it (the "refused before the device prompt" check fails)', rp.racePre === null);
  const sign = await importMutant('src/wallet/aa.ts', "    if (lane.takesPlaceOf != null && op.nonce !== lane.takesPlaceOf.nonce) throw new Error(t('aa.lanes.wrongPlace'));\n", '');
  const rs = await takesPlaceScenario(sign);
  check('MJ5 caught: without the check at signing the raced quote is signed and sent for the next place (the "at sendAa" check fails)', rs.raceSent > 0);
});
await mutantBlock("MJ6: the token's amounts formatted with the wrong decimals (18 in place of the token's own)", async () => {
  // MJ6: the token's amounts formatted with the wrong decimals (18 in place of the token's own).
  const m = await importMutant('src/wallet/aa.ts', '.toLowerCase() ? options.token.decimals : null;', '.toLowerCase() ? 18 : null;');
  const env = parallelEnv(m);
  env.chain.state.tokenBalance = 1000n;
  const tok = (amount) => ({ contract: TOKEN, recipient: RECIPIENT, amount, symbol: 'TKN', decimals: 6 });
  try {
    await m.sendAa(env.kb, owner, await m.prepareAaErc20Send(env.kb, owner.address, tok(600n), { lanes: LANES }), { kind: 'send' });
    const e = await errOf(m.prepareAaErc20Send(env.kb, owner.address, tok(500n), { lanes: LANES }));
    check('MJ6 caught: the token amounts with the wrong decimals (the "600 of 1,000 waiting" sentence check fails)',
      e !== null && !e.message.includes(': 0.0006 TKN.'), String(e?.message));
  } finally {
    env.stop();
  }
});
await mutantBlock("MJ7: the coin's amount formatted with the wrong decimals (6 in place of the network entry's 18)", async () => {
  // MJ7: the coin's amount formatted with the wrong decimals (6 in place of the network entry's 18).
  const m = await importMutant('src/wallet/aa.ts', '  return `${exactAmountText(reserved, network.decimals)} ${network.symbol} (${reserved} wei)`;', '  return `${exactAmountText(reserved, 6)} ${network.symbol} (${reserved} wei)`;');
  const r = await reservedBalance(m);
  check('MJ7 caught: the coin\'s amount with the wrong decimals (the note check fails)', !r.big?.message.includes(`leaves out 0.6000`), String(r.big?.message).slice(-200));
});

// ---------------------------------------------------------------------------
// 8. Slice p31-3: a session revocation that another waiting operation cannot hold back
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 8a. slice p31-3: the pure rules (eligibility of a revocation, the order it keeps)');
await runBlock("the block opening with the check: eligible: a self-paid session revocation from a deployed Kernel v3.3 account or an already…", async () => {
  const base = { sendScreen: false, revocation: true, accountType: 'kernel-v3.3', deployed: true, eip7702Upgrade: false, sponsored: false, tokenGas: false, passkey: false, specHasOwnKey: false, cold: false };
  check('eligible: a self-paid session revocation from a deployed Kernel v3.3 account or an already delegated EIP-7702 account',
    lanes.laneEligible(base) && lanes.laneEligible({ ...base, accountType: 'kernel-7702' }));
  const exclusions = [
    ['a quote that is neither a Send-screen send nor a revocation', { revocation: false }],
    ['a SimpleAccount', { accountType: 'simple' }],
    ['a multi-signature account', { accountType: 'kernel-multisig' }],
    ['an operation that deploys the account (or a 7702 account not yet delegated)', { deployed: false }],
    ['an operation carrying an EIP-7702 authorization', { eip7702Upgrade: true }],
    ['a sponsored operation', { sponsored: true }],
    ['a USDC fee (either source)', { tokenGas: true }],
    ['a passkey signer', { passkey: true }],
    ['a signing spec with its own nonce key', { specHasOwnKey: true }],
    ['an off-line (cold) signer', { cold: true }],
  ];
  for (const [name, over] of exclusions) check(`a revocation is not eligible: ${name} (every condition of a send kept)`, !lanes.laneEligible({ ...base, ...over }));
  const must = ['waiting', 'held', 'dropped', 'unchecked-young', 'unchecked-old'];
  const ended = ['included', 'moved-past', 'place-used'];
  check('revocationMustFollow: true while the earlier operation may still be included (waiting, held, dropped, both unchecked states), false once it never can',
    must.every(lanes.revocationMustFollow) && !ended.some(lanes.revocationMustFollow));
  const show = (a) => `${a.key}${a.reusesDropped ? 'd' : ''}${a.othersWaiting ? 'w' : ''}`;
  check('followRootLane: the earlier operation\'s lane whatever its class, saying whether it reuses a dropped place and whether another lane waits',
    show(lanes.followRootLane(['occupied', 'free', 'free', 'free'], 0n)) === '0' && show(lanes.followRootLane(['occupied', 'occupied', 'free', 'free'], 0n)) === '0w' &&
      show(lanes.followRootLane(['dropped', 'dropped', 'free', 'free'], 1n)) === '1d' && show(lanes.followRootLane(['occupied', 'free', 'occupied', 'free'], 2n)) === '2w' &&
      show(lanes.followRootLane(['free', 'free', 'free', 'free'], 3n)) === '3');
  const O = (localStatus, installUserOpHash = null, revokeUserOpHash = null) => JSON.stringify(sessions.revocationOrder({ localStatus, installUserOpHash, revokeUserOpHash }));
  check('revocationOrder: installed and revoked name nothing; installing and failed name the installation; revoking names the earlier revocation',
    O('installed', H(1)) === '{"kind":"lanes","after":null}' && O('revoked', H(1), H(2)) === '{"kind":"lanes","after":null}' &&
      O('installing', H(1)) === `{"kind":"lanes","after":"${H(1)}"}` && O('failed', H(1)) === `{"kind":"lanes","after":"${H(1)}"}` &&
      O('revoking', H(1), H(2)) === `{"kind":"lanes","after":"${H(2)}"}`);
  check('revocationOrder: an installation (or revocation) the record does not name keeps the revocation to lane 0',
    O('installing') === '{"kind":"lane-0"}' && O('failed') === '{"kind":"lane-0"}' && O('revoking', H(1)) === '{"kind":"lane-0"}');
});

console.log('\ncheck-lanes: 8b. slice p31-3: revocations end to end (sessions.ts over aa.ts, a fake node and bundler, the real pending registry)');
const PERM = (n) => '0x' + n.toString(16).padStart(8, '0');
/** A session record of the fake account; only what prepareSessionRevoke, revocationOrder and revokeSession read matters. */
const sessionRecord = (over = {}) => ({
  chain: CHAIN, account: SENDER, owner: owner.address, accountIndex: 0, accountKind: 'kernel-v3.3', permissionId: PERM(1), policyCount: 2,
  grant: {}, label: 'Test', source: 'manual', dappUrl: null, createdAt: 0, installMode: 'explicit', keyHeld: true,
  installUserOpHash: H(0x1111), revokeUserOpHash: null, localStatus: 'installed', ...over,
});
function fakeVault(ids = []) {
  const map = new Map(ids.map((id) => [id, 'aa'.repeat(32)]));
  return { map, save: async (id, v) => void map.set(id, v), load: async (id) => map.get(id) ?? null, remove: async (id) => void map.delete(id) };
}
/** A Send-screen send of `amount`, sent; returns its record. */
async function sendOne(env, mod = aa, amount = AMOUNT) {
  const before = new Set(opsIn(env.store).map((r) => r.userOpHash));
  await mod.sendAa(env.kb, owner, await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, amount, { lanes: LANES }), { kind: 'send' });
  return opsIn(env.store).find((r) => !before.has(r.userOpHash));
}
/** An owner operation recorded as a session set-up (kind 'session-setup'), sent; `options` as prepareAaCalls takes them. */
async function setupOne(env, options = {}, mod = aa) {
  const before = new Set(opsIn(env.store).map((r) => r.userOpHash));
  const q = await mod.prepareAaCalls(env.kb, owner.address, [{ to: SENDER, value: 0n, data: new Uint8Array([1, 2, 3, 4]) }], options);
  await mod.sendAa(env.kb, owner, q, { kind: 'session-setup' });
  return opsIn(env.store).find((r) => !before.has(r.userOpHash));
}
const FOLLOWS_INSTALL_EN = 'This permission’s set-up, {hash}, listed under Pending on this phone in Activity, has not been included yet. Its revocation must come after it in the account’s order: a revocation included first could find nothing to remove, and the set-up could then take effect. So this revocation cannot be sent until the set-up is included, and approving now stops before anything is signed.';
const FOLLOWS_REVOCATION_EN = 'An earlier revocation of this permission, {hash}, listed under Pending on this phone in Activity, has not been included yet. This one comes after it in the account’s order, not beside it, so it cannot be sent until the earlier one is included, and approving now stops before anything is signed.';
const REVOKE_DROPPED_EN = 'An earlier operation from this account, {hash}, listed under Pending on this phone in Activity, has not been included and is most likely dropped. This revocation takes its place in the account’s order, so only one of the two can be included: once this revocation is included, the earlier one can never be included.';
check('the three new English lines are the string table\'s (exact English), with no "nonce" or "lane"',
  en['sessions.revoke.followsInstall'] === FOLLOWS_INSTALL_EN && en['sessions.revoke.followsRevocation'] === FOLLOWS_REVOCATION_EN &&
    en['sessions.revoke.takesDroppedPlace'] === REVOKE_DROPPED_EN && ![FOLLOWS_INSTALL_EN, FOLLOWS_REVOCATION_EN, REVOKE_DROPPED_EN].some((s) => /nonce|lane/i.test(s)));
/** The defect's scenario on `mod` and `sessionsMod`: a Send-screen send waits on lane 0, then a revocation is quoted and checked. */
async function revokeBesideWaitingSend(mod = aa, sessionsMod = sessions) {
  const env = parallelEnv(mod);
  try {
    const waiting = await sendOne(env, mod);
    const before = env.chain.state.estimates.length;
    const quote = await sessionsMod.prepareSessionRevoke(env.kb, owner.address, sessionRecord());
    const estimateKey = keyOf(env.chain.state.estimates[before]);
    const pre = await errOf(mod.checkAaQuoteBeforeApproval(env.kb.bundler, quote));
    return { env, waiting, quote, estimateKey, pre };
  } finally {
    env.stop();
  }
}
await runBlock("the block opening with the check: THE DEFECT, FIXED: a send waits on lane 0, and a session revocation is quoted on lane 1, b…", async () => {
  const r = await revokeBesideWaitingSend();
  check('THE DEFECT, FIXED: a send waits on lane 0, and a session revocation is quoted on lane 1, beside it (the deposit counted as zero), its estimate asked with lane 1\'s nonce',
    r.waiting?.nonceKey === '0' && r.quote.rootLane?.key === 1n && r.quote.rootLane.alongsideWaiting === true && r.quote.rootLane.depositAsZero === true &&
      r.quote.rootLane.follows === null && aa.aaQuoteLane(r.quote)?.key === 1n && r.estimateKey === 1n, String(r.quote.rootLane?.key));
  check('…the check before the device prompt lets it through (no "an earlier operation is still waiting")', r.pre === null, String(r.pre?.message));
  check('…the confirm\'s line is the parallel send\'s (exact English), and neither revocation line shows',
    aa.aaQuoteAlongsideNotice(r.quote) === en['aa.lanes.alongside'] && sessions.revokeFollowsNotice(sessionRecord(), r.quote) === null && sessions.revokeDroppedNotice(r.quote) === null);
});
await runBlock("the block opening with the check: the revocation is signed and sent on lane 1 (its next sequence), and recorded with that la…", async () => {
  // Sent through revokeSession: on lane 1, recorded with its lane, and the phone-held key deleted once the bundler accepted it.
  const env = parallelEnv();
  try {
    await sendOne(env);
    const record = sessionRecord();
    const st = memStore();
    const vaultId = sessions.sessionVaultId(record.chain, record.account, record.permissionId);
    const vault = fakeVault([vaultId]);
    const quote = await sessions.prepareSessionRevoke(env.kb, owner.address, record);
    const out = await sessions.revokeSession({ record, quote, store: st, vault, submit: (q) => aa.sendAa(env.kb, owner, q, { kind: 'session-setup' }) });
    const rec = opsIn(env.store).find((x) => x.userOpHash === out.userOpHash.toLowerCase());
    const sentNonce = BigInt(env.chain.state.sent.at(-1).nonce);
    check('the revocation is signed and sent on lane 1 (its next sequence), and recorded with that lane as a session set-up',
      sentNonce === 1n << 64n && rec?.nonceKey === '1' && rec.origin === 'session-setup' && env.chain.state.sent.length === 2, `${sentNonce}`);
    check('…once the bundler accepted it: the phone-held key deleted, the record "revoking" with the revocation\'s hash (unchanged by this slice)',
      !vault.map.has(vaultId) && out.record.keyHeld === false && out.record.localStatus === 'revoking' && out.record.revokeUserOpHash === out.userOpHash);
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: nothing waiting: the revocation goes out on lane 0 with no line, the deposit counted as re…", async () => {
  const env = parallelEnv();
  try {
    const q = await sessions.prepareSessionRevoke(env.kb, owner.address, sessionRecord());
    check('nothing waiting: the revocation goes out on lane 0 with no line, the deposit counted as read (as before this slice)',
      q.rootLane?.key === 0n && q.rootLane.alongsideWaiting === false && q.rootLane.depositAsZero === false && aa.aaQuoteAlongsideNotice(q) === null);
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: two revocations sent one after the other while a send waits: lanes 1 and 2, never the same…", async () => {
  // Two revocations of two permissions, one after the other, while a send waits on lane 0.
  const env = parallelEnv();
  try {
    await sendOne(env);
    const r1 = sessionRecord({ permissionId: PERM(1) });
    const r2 = sessionRecord({ permissionId: PERM(2) });
    const q1 = await sessions.prepareSessionRevoke(env.kb, owner.address, r1);
    await aa.checkAaQuoteBeforeApproval(env.kb.bundler, q1);
    await aa.sendAa(env.kb, owner, q1, { kind: 'session-setup' });
    const q2 = await sessions.prepareSessionRevoke(env.kb, owner.address, r2);
    await aa.checkAaQuoteBeforeApproval(env.kb.bundler, q2);
    await aa.sendAa(env.kb, owner, q2, { kind: 'session-setup' });
    const keys = env.chain.state.sent.map(keyOf);
    check('two revocations sent one after the other while a send waits: lanes 1 and 2, never the same lane', q1.rootLane?.key === 1n && q2.rootLane?.key === 2n && keys.join() === '0,1,2', keys.join());
  } finally {
    env.stop();
  }
  const env2 = parallelEnv();
  try {
    await sendOne(env2);
    const qa = await sessions.prepareSessionRevoke(env2.kb, owner.address, sessionRecord({ permissionId: PERM(1) }));
    const qb = await sessions.prepareSessionRevoke(env2.kb, owner.address, sessionRecord({ permissionId: PERM(2) }));
    await aa.sendAa(env2.kb, owner, qa, { kind: 'session-setup' });
    const sentBefore = env2.chain.state.sent.length;
    const pre = await errOf(aa.checkAaQuoteBeforeApproval(env2.kb.bundler, qb));
    const at = await errOf(aa.sendAa(env2.kb, owner, qb, { kind: 'session-setup' }));
    check('two revocations quoted before either is sent: both for lane 1; once the first is sent the second is refused (busy) before the prompt and at sendAa, never moved',
      qa.rootLane?.key === 1n && qb.rootLane?.key === 1n && aa.isAaLaneBusyError(pre) && aa.isAaLaneBusyError(at) && env2.chain.state.sent.length === sentBefore);
  } finally {
    env2.stop();
  }
});
await runBlock("the block opening with the check: all four lanes waiting: the revocation is refused before any estimate with the cap sentenc…", async () => {
  // All four lanes hold a waiting operation.
  const env = parallelEnv();
  try {
    for (let i = 0; i < 4; i++) await sendOne(env, aa, AMOUNT + BigInt(i));
    const before = env.chain.state.estimates.length;
    const e = await errOf(sessions.prepareSessionRevoke(env.kb, owner.address, sessionRecord()));
    const d = aa.describeAaError(e, { accountType: 'kernel-v3.3', deployed: true, sender: SENDER });
    check('all four lanes waiting: the revocation is refused before any estimate with the cap sentence, which is still true for it (exact English); nothing sent',
      aa.isAaLaneRefusalError(e) && e.reason === 'full' && e.message === en['aa.lanes.full'] && env.chain.state.estimates.length === before &&
        env.chain.state.sent.length === 4 && d?.title === en['aa.lanes.fullTitle'], String(e?.message));
  } finally {
    env.stop();
  }
});
/** The installation waits on lane 0 and an unrelated send on lane 1; then the revocation of that permission. */
async function revokeBehindWaitingInstall(mod = aa, sessionsMod = sessions) {
  const env = parallelEnv(mod);
  try {
    const install = await setupOne(env, {}, mod);
    const other = await sendOne(env, mod);
    const record = sessionRecord({ localStatus: 'installing', installUserOpHash: install.userOpHash });
    const st = memStore();
    const vaultId = sessions.sessionVaultId(record.chain, record.account, record.permissionId);
    const vault = fakeVault([vaultId]);
    const quote = await sessionsMod.prepareSessionRevoke(env.kb, owner.address, record);
    const sentBefore = env.chain.state.sent.length;
    const notice = await mod.aaQuoteLaneNotice(quote);
    const pre = await errOf(mod.checkAaQuoteBeforeApproval(env.kb.bundler, quote));
    const viaRevoke = await errOf(sessionsMod.revokeSession({ record, quote, store: st, vault, submit: (q) => mod.sendAa(env.kb, owner, q, { kind: 'session-setup' }) }));
    const sentAfter = env.chain.state.sent.length;
    // The installation is included (lane 0 moves on): the next revocation is allocated as a send's.
    env.chain.state.sequence = 8n;
    const after = await sessionsMod.prepareSessionRevoke(env.kb, owner.address, record);
    return { env, install, other, record, quote, notice, pre, viaRevoke, sentBefore, sentAfter, after, vault, vaultId, st };
  } finally {
    env.stop();
  }
}
await runBlock("the block opening with the check: THE EXCEPTION: the permission's installation waits on lane 0 (an unrelated send on lane 1,…", async () => {
  const r = await revokeBehindWaitingInstall();
  check('THE EXCEPTION: the permission\'s installation waits on lane 0 (an unrelated send on lane 1, lanes 2 and 3 free): the revocation is placed on lane 0, behind it, not on lane 2',
    r.install?.nonceKey === '0' && r.install.origin === 'session-setup' && r.other?.nonceKey === '1' && r.quote.rootLane?.key === 0n &&
      r.quote.rootLane.follows === r.install.userOpHash && aa.aaQuoteLane(r.quote)?.key === 0n, String(r.quote.rootLane?.key));
  check('…refused before the device prompt (busy, naming the installation) and through revokeSession: nothing signed or sent',
    aa.isAaLaneBusyError(r.pre) && r.pre.reason === 'busy' && r.pre.earlier === r.install.userOpHash && aa.isAaLaneBusyError(r.viaRevoke) && r.sentAfter === r.sentBefore);
  check('…so the phone-held key is NOT deleted and the record is not written (the deletion still waits for the bundler\'s acceptance)',
    r.vault.map.has(r.vaultId) && r.st.map.size === 0);
  check('…the confirm says why (exact English, the installation\'s short hash), the guard\'s generic notice also answers busy, and no "beside it" line shows',
    sessions.revokeFollowsNotice(r.record, r.quote) === FOLLOWS_INSTALL_EN.replace('{hash}', short(r.install.userOpHash)) &&
      r.notice === en['aa.lane.reviewNotice'] && r.quote.rootLane.alongsideWaiting === true);
  check('…once the installation is included: the revocation is allocated as a send\'s (lane 0, now free), with no line about the installation',
    r.after.rootLane?.key === 0n && r.after.rootLane.follows === null && sessions.revokeFollowsNotice(r.record, r.after) === null);
});
await runBlock("the block opening with the check: an installation waiting on lane 2 (constructed; lanes 0 and 1 also waiting, lane 3 free): …", async () => {
  // Can an installation wait on a lane other than 0 today? Every installation is quoted by prepareSessionInstall, which
  // passes no lane option (checked in 8c), so no. The rule does not depend on it: an operation of the same permission on
  // lane 2 (constructed here with the Send screen's option, which no installation uses) keeps the revocation on lane 2.
  const env = parallelEnv();
  try {
    await sendOne(env);
    await sendOne(env, aa, AMOUNT + 1n);
    const install = await setupOne(env, { lanes: LANES });
    const record = sessionRecord({ localStatus: 'installing', installUserOpHash: install.userOpHash });
    const q = await sessions.prepareSessionRevoke(env.kb, owner.address, record);
    const pre = await errOf(aa.checkAaQuoteBeforeApproval(env.kb.bundler, q));
    check('an installation waiting on lane 2 (constructed; lanes 0 and 1 also waiting, lane 3 free): the revocation is placed on lane 2, not lane 3, and refused (busy)',
      install?.nonceKey === '2' && q.rootLane?.key === 2n && q.rootLane.follows === install.userOpHash && aa.isAaLaneBusyError(pre) && pre.earlier === install.userOpHash);
    // The installation cannot be checked at the quote (its lane read fails once, the receipt read fails, it is young):
    // the revocation still keeps to its lane, but the confirm does not say it "has not been included yet", which the
    // reads did not show.
    class FailsOnce extends Map {
      constructor(src, key) {
        super(src);
        this.failKey = key;
        this.failures = 1;
      }
      get(k) {
        if (k === this.failKey && this.failures > 0) {
          this.failures -= 1;
          return 'throw';
        }
        return super.get(k);
      }
    }
    env.chain.state.lanes = new FailsOnce(env.chain.state.lanes, 2n);
    env.chain.state.receipt = 'throw';
    const young = await sessions.prepareSessionRevoke(env.kb, owner.address, record);
    const failuresLeft = env.chain.state.lanes.failures;
    env.chain.state.receipt = null;
    check('…the same installation too young to check at the quote: the revocation stays on lane 2, but names no installation (no "has not been included yet" line)',
      failuresLeft === 0 && young.rootLane?.key === 2n && young.rootLane.follows === null && sessions.revokeFollowsNotice(record, young) === null,
      `${failuresLeft} ${young.rootLane?.key} ${young.rootLane?.follows}`);
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: an installation whose record this phone does not hold, or a record naming no installation:…", async () => {
  // The installation's lane is not known: its record is not in this phone's registry, or the record names no hash.
  const env = parallelEnv();
  try {
    await sendOne(env);
    const missing = await sessions.prepareSessionRevoke(env.kb, owner.address, sessionRecord({ localStatus: 'installing', installUserOpHash: H(0x7777) }));
    const noHash = await sessions.prepareSessionRevoke(env.kb, owner.address, sessionRecord({ localStatus: 'failed', installUserOpHash: null }));
    const e1 = await errOf(aa.checkAaQuoteBeforeApproval(env.kb.bundler, missing));
    const e2 = await errOf(aa.checkAaQuoteBeforeApproval(env.kb.bundler, noHash));
    check('an installation whose record this phone does not hold, or a record naming no installation: the revocation keeps to lane 0 exactly as before this slice (here refused, busy)',
      missing.rootLane === undefined && aa.aaQuoteLane(missing)?.key === 0n && noHash.rootLane === undefined && aa.aaQuoteLane(noHash)?.key === 0n &&
        aa.isAaLaneBusyError(e1) && aa.isAaLaneBusyError(e2));
  } finally {
    env.stop();
  }
});
/**
 * A second revocation of the same permission: a send on lane 0 and the first revocation on lane 1, both dropped (eleven
 * minutes old, the bundler reports neither) or, with `held`, both still held by the bundler.
 */
async function secondRevocation(mod = aa, sessionsMod = sessions, { held = false } = {}) {
  const env = parallelEnv(mod);
  try {
    const send = await sendOne(env, mod);
    const first = await sessionsMod.prepareSessionRevoke(env.kb, owner.address, sessionRecord());
    await mod.sendAa(env.kb, owner, first, { kind: 'session-setup' });
    const firstRec = opsIn(env.store).find((x) => x.nonceKey === '1');
    ageRecords(env.store, 11 * MIN);
    env.chain.state.byHash = held ? { userOperation: {} } : null;
    const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeUserOpHash: firstRec.userOpHash });
    const quote = await sessionsMod.prepareSessionRevoke(env.kb, owner.address, record);
    const pre = await errOf(mod.checkAaQuoteBeforeApproval(env.kb.bundler, quote));
    const before = env.chain.state.sent.length;
    const at = pre === null ? await errOf(mod.sendAa(env.kb, owner, quote, { kind: 'session-setup' })) : pre;
    const sentNonce = env.chain.state.sent.length > before ? BigInt(env.chain.state.sent[before].nonce) : null;
    return { send, firstRec, record, quote, pre, at, sentNonce };
  } finally {
    env.stop();
  }
}
await runBlock("the block opening with the check: a second revocation of the same permission while the first one (lane 1) is most likely dro…", async () => {
  const r = await secondRevocation();
  check('a second revocation of the same permission while the first one (lane 1) is most likely dropped, and lane 0\'s send too: it takes the first one\'s place on lane 1, not lane 0',
    r.firstRec?.nonceKey === '1' && r.quote.rootLane?.key === 1n && r.quote.rootLane.reusesDropped === true && r.quote.rootLane.follows === null &&
      r.quote.rootLane.takesPlaceOf?.userOpHash === r.firstRec.userOpHash, String(r.quote.rootLane?.key));
  check('…the confirm names the dropped revocation in a revocation\'s words (exact English); the Send screen\'s line would say "this send"',
    sessions.revokeDroppedNotice(r.quote) === REVOKE_DROPPED_EN.replace('{hash}', short(r.firstRec.userOpHash)) && aa.aaQuoteDroppedNotice(r.quote) !== sessions.revokeDroppedNotice(r.quote));
  check('…it goes out signed for exactly the first one\'s nonce (the dropped-place handling of sends applies unchanged)', r.at === null && r.sentNonce === BigInt(r.firstRec.nonce), `${r.at?.message} ${r.sentNonce}`);
  const h = await secondRevocation(aa, sessions, { held: true });
  check('the same while the bundler still holds the first revocation: placed behind it on lane 1, refused (busy), and the confirm says why (exact English)',
    h.quote.rootLane?.key === 1n && h.quote.rootLane.follows === h.firstRec.userOpHash && aa.isAaLaneBusyError(h.pre) && h.sentNonce === null &&
      sessions.revokeFollowsNotice(h.record, h.quote) === FOLLOWS_REVOCATION_EN.replace('{hash}', short(h.firstRec.userOpHash)));
});
await runBlock("the block opening with the check: not eligible, so on lane 0 and refused while lane 0 waits, as before: a SimpleAccount bund…", async () => {
  // Revocations that are not eligible keep to lane 0, exactly as before this slice.
  const env = parallelEnv();
  try {
    await sendOne(env);
    const simple = await sessions.prepareSessionRevoke(env.sb, owner.address, sessionRecord());
    const sponsored = await sessions.prepareSessionRevoke({ ...env.kb, sponsored: true }, owner.address, sessionRecord());
    const e = await errOf(aa.checkAaQuoteBeforeApproval(env.sb.bundler, simple));
    const f = await errOf(aa.checkAaQuoteBeforeApproval(env.kb.bundler, sponsored));
    check('not eligible, so on lane 0 and refused while lane 0 waits, as before: a SimpleAccount bundle, a sponsored fee',
      simple.rootLane === undefined && aa.aaQuoteLane(simple)?.key === 0n && aa.isAaLaneBusyError(e) &&
        sponsored.rootLane === undefined && aa.aaQuoteLane(sponsored)?.key === 0n && aa.isAaLaneBusyError(f));
  } finally {
    env.stop();
  }
  const fresh = parallelEnv();
  try {
    fresh.chain.state.deployed = false;
    const q = await sessions.prepareSessionRevoke(fresh.kb, owner.address, sessionRecord());
    check('…an account not deployed (the operation would deploy it): no lane, as before', q.rootLane === undefined && aa.aaQuoteLane(q)?.key === 0n);
  } finally {
    fresh.stop();
  }
});

console.log('\ncheck-lanes: 8c. slice p31-3: where it is wired (source)');
await runBlock("the block opening with the check: prepareSessionRevoke passes the revocation option only when revocationOrder allows lanes, …", async () => {
  const src = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8');
  const sess = src('src/wallet/sessions.ts');
  check('prepareSessionRevoke passes the revocation option only when revocationOrder allows lanes, with the operation it must follow',
    sess.includes("...(order.kind === 'lanes' ? { revocation: { revocation: true, after: order.after } } : {}),") && (sess.match(/revocation: true/g) ?? []).length === 1);
  check('every installation is quoted on lane 0: prepareSessionInstall passes no lane option (so an installation never waits on lanes 1 to 3 today)',
    sess.includes('const quote = await prepareAaCalls(bundle, ownerAddress, install.installCalls, { displayTo: account });'));
  const wcApproval = src('src/components/WcApprovalSheet.tsx');
  check('…and the ERC-7715 installation of the WalletConnect sheet goes through prepareSessionInstall', wcApproval.includes('await prepareSessionInstall(loaded.bundle, smart.owner, smart.address, grant)'));
  // Every part of the Send screen, so a split-out part of it is searched too.
  const files = ['src/wallet/passkeys.ts', 'src/wallet/token-gas.ts', 'src/wallet/cold-aa.ts', 'src/screens/SwapScreen.tsx', 'src/screens/swap/swap-flow.ts', 'src/screens/swap/useSwapFlow.ts', ...screenParts(appSource, 'Send'), 'src/wallet/subscriptions.ts', 'src/wallet/recurring.ts', 'src/wallet/dca.ts', 'src/screens/SessionsScreen.tsx'];
  check('no other file passes the revocation option', files.every((rel) => !src(rel).includes('revocation: true')));
  check('…mutant caught: the Swap screen\'s hook passing the revocation option',
    !files.every((rel) => !(rel === 'src/screens/swap/useSwapFlow.ts' ? `${src(rel)}\nconst o = { revocation: true };\n` : src(rel)).includes('revocation: true')));
  const screen = src('src/screens/SessionsScreen.tsx');
  check('subscriptions, recurring payments and recurring swaps are revoked through the same quote (every Revoke button calls onRevokeQuote, which calls prepareSessionRevoke)',
    (screen.match(/onRevokeQuote\(r/g) ?? []).length === 5 && screen.includes('await quoteOnNode((b) => prepareSessionRevoke(b, owner, record));') &&
      (screen.match(/prepareSessionRevoke\(/g) ?? []).length === 1);
  check('the revoke confirm shows the line about the earlier operation, the guard\'s early notice, the "beside it" line and the dropped-place line',
    screen.includes('const followsNotice = revokeFollowsNotice(revokeTarget.record, q);') && screen.includes('const alongsideNotice = followsNotice ? null : aaQuoteAlongsideNotice(q);') &&
      screen.includes('const droppedNotice = revokeDroppedNotice(q);') && screen.includes('void aaQuoteLaneNotice(revokeQuote).then((text) => {') &&
      screen.includes('{droppedNotice ? <WarningBox>{droppedNotice}</WarningBox> : null}'));
});

console.log('\ncheck-lanes: 8d. slice p31-3: mutants');
await mutantBlock("MR1: a revocation not eligible for lanes 1 to 3 (the defect back)", async () => {
  // MR1: a revocation not eligible for lanes 1 to 3 (the defect back).
  const { aaM } = await aaOnMutantLanes('    (f.sendScreen || f.revocation === true) &&\n', '    f.sendScreen &&\n');
  const sessM = await importMutant('src/wallet/sessions.ts', '', '', { './aa.ts': pathToFileURL(join(MUTANT_DIR, `m${mutantCount}-aa.ts`)).href });
  const r = await revokeBesideWaitingSend(aaM, sessM);
  check('MR1 caught: without the revocation\'s eligibility it stays on lane 0 and is refused (the "THE DEFECT, FIXED" check fails)', r.quote.rootLane === undefined && aaM.isAaLaneBusyError(r.pre));
});
await mutantBlock("MR2: the exception removed (the operation to follow ignored)", async () => {
  // MR2: the exception removed (the operation to follow ignored).
  const m = await importMutant('src/wallet/aa.ts', '  } else if (followKey !== null && (', '  } else if (false && followKey !== null && (');
  const sessM = await importMutant('src/wallet/sessions.ts', '', '', { './aa.ts': pathToFileURL(join(MUTANT_DIR, `m${mutantCount}-aa.ts`)).href });
  const r = await revokeBehindWaitingInstall(m, sessM);
  check('MR2 caught: without the exception the revocation goes out on lane 2 beside its waiting installation (the "THE EXCEPTION" check fails)', r.quote.rootLane?.key === 2n && r.pre === null, String(r.quote.rootLane?.key));
});
await mutantBlock("MR3: a dropped earlier operation treated as one that can never be included", async () => {
  // MR3: a dropped earlier operation treated as one that can never be included.
  const { aaM } = await aaOnMutantLanes("  return !(state === 'included' || state === 'moved-past' || state === 'place-used');", "  return !(state === 'included' || state === 'moved-past' || state === 'place-used' || state === 'dropped');");
  const sessM = await importMutant('src/wallet/sessions.ts', '', '', { './aa.ts': pathToFileURL(join(MUTANT_DIR, `m${mutantCount}-aa.ts`)).href });
  const r = await secondRevocation(aaM, sessM);
  check('MR3 caught: a dropped first revocation no longer followed, the second takes lane 0\'s dropped send\'s place instead (the "takes the first one\'s place" check fails)', r.quote.rootLane?.key === 0n, String(r.quote.rootLane?.key));
});
await mutantBlock("MR4: a second revocation that names no earlier revocation", async () => {
  // MR4: a second revocation that names no earlier revocation.
  const sessM = await importMutant('src/wallet/sessions.ts',
    "      return record.revokeUserOpHash ? { kind: 'lanes', after: record.revokeUserOpHash } : { kind: 'lane-0' };",
    "      return { kind: 'lanes', after: null };");
  const r = await secondRevocation(aa, sessM, { held: true });
  check('MR4 caught: the second revocation goes out on lane 2 beside the first, still held (the "placed behind it on lane 1" check fails)', r.quote.rootLane?.key === 2n && r.pre === null, String(r.quote.rootLane?.key));
});
await mutantBlock("MR5: an installation of unknown lane treated as no installation at all", async () => {
  // MR5: an installation of unknown lane treated as no installation at all.
  const m = await importMutant('src/wallet/aa.ts', '    if (own === null || !rootKeys(own.key)) eligible = false;\n    else followKey = own.key;', '    if (own !== null && rootKeys(own.key)) followKey = own.key;');
  const sessM = await importMutant('src/wallet/sessions.ts', '', '', { './aa.ts': pathToFileURL(join(MUTANT_DIR, `m${mutantCount}-aa.ts`)).href });
  const env = parallelEnv(m);
  try {
    await sendOne(env, m);
    const q = await sessM.prepareSessionRevoke(env.kb, owner.address, sessionRecord({ localStatus: 'installing', installUserOpHash: H(0x7777) }));
    check('MR5 caught: an installation this phone holds no record of no longer keeps the revocation on lane 0 (the "keeps to lane 0" check fails)', q.rootLane?.key === 1n, String(q.rootLane?.key));
  } finally {
    env.stop();
  }
});

console.log('\ncheck-lanes: 9. slice p33-15b: "Send again" held to the earlier operation\'s own place on every owner route');
// A key that is not a root lane, as a passkey's is (any key above 3 behaves the same here).
const P15_PASSKEY_KEY = 5n << 64n;
/**
 * The defect's start on `mod`: a Send-screen operation on lane 0 (nonce 7), then "Send again" forgets its record, as
 * PendingTransactions.tsx sendAgain forgets every lane-0 record. Returns the pin resendPrefill makes of it.
 */
async function p15LaneZeroPin(env, mod = aa) {
  await mod.sendAa(env.kb, owner, await mod.prepareAaSend(env.kb, owner.address, RECIPIENT, AMOUNT, { lanes: LANES }), { kind: 'send' });
  const [rec] = opsIn(env.store);
  await pending.forgetUserOperation({ chain: CHAIN, userOpHash: rec.userOpHash }, env.store);
  return { sender: SENDER, nonceKey: BigInt(rec.nonceKey), nonce: BigInt(rec.nonce), userOpHash: rec.userOpHash };
}
/** The owner routes "Send again" can reach from the Send screen, as bundles of `env` (the eligible one and three that are not). */
const P15_ROUTES = [
  ['the eligible root path (a deployed Kernel account)', (env) => env.kb, () => undefined],
  ['a SimpleAccount (not eligible)', (env) => env.sb, () => undefined],
  ['a sponsored fee (not eligible)', (env) => ({ ...env.kb, sponsored: true }), () => undefined],
  ['an account not deployed yet (not eligible)', (env) => env.kb, (env) => { env.chain.state.deployed = false; }],
];
/** One quote on `route` with `pin` (or none), after `setup`; what it took. */
async function p15Quote(mod, route, pin, setup) {
  const env = parallelEnv(mod);
  try {
    const laneZero = await p15LaneZeroPin(env, mod);
    const usePin = pin === 'lane-0' ? laneZero : pin;
    route[2](env);
    if (setup) setup(env);
    const estimatesBefore = env.chain.state.estimates.length;
    const callsBefore = env.chain.state.calls.length;
    const lanesOption = usePin ? { sendScreen: true, resendOf: usePin } : LANES;
    const q = await mod.prepareAaSend(route[1](env), owner.address, RECIPIENT, AMOUNT + 1n, { lanes: lanesOption }).catch((e) => e);
    return {
      env, q, laneZero, error: q instanceof Error ? q : null,
      estimates: env.chain.state.estimates.slice(estimatesBefore),
      calls: env.chain.state.calls.slice(callsBefore),
    };
  } finally {
    env.stop();
  }
}
const p15Json = (q) => JSON.stringify(q, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? toHex(v) : v));
await runBlock("the block opening with the check: a lane-0 \"Send again\" on each route, the lane's nonce still the pin's: quoted, estimated …", async () => {
  for (const route of P15_ROUTES) {
    const same = await p15Quote(aa, route, 'lane-0');
    check(`a lane-0 "Send again" on ${route[0]}, the lane's nonce still the pin's: quoted, estimated and held to exactly that key and nonce`,
      same.error === null && same.q.resendPin?.nonceKey === 0n && same.q.resendPin.nonce === same.laneZero.nonce && same.laneZero.nonce === 7n &&
        same.estimates.length > 0 && same.estimates.every((op) => BigInt(op.nonce) === 7n),
      String(same.error?.message ?? p15Json(same.q.resendPin)));
    const moved = await p15Quote(aa, route, 'lane-0', (env) => { env.chain.state.sequence = 8n; });
    check(`…the lane's nonce moved on (the earlier operation, or another, was included): refused 'resend-moved' (exact English) before any estimate on ${route[0]}`,
      aa.isAaLaneRefusalError(moved.error) && moved.error.reason === 'resend-moved' && moved.error.message === en['aa.lanes.resendMoved'] && moved.estimates.length === 0,
      String(moved.error?.message));
    const pk = await p15Quote(aa, route, { sender: SENDER, nonceKey: P15_PASSKEY_KEY, nonce: P15_PASSKEY_KEY << 64n });
    check(`a passkey's "Send again" (another key) on ${route[0]}: refused 'resend-same-way' (exact English) before any estimate`,
      aa.isAaLaneRefusalError(pk.error) && pk.error.reason === 'resend-same-way' && pk.error.message === en['aa.lanes.resendSameWay'] && pk.estimates.length === 0,
      String(pk.error?.message));
    const other = await p15Quote(aa, route, { sender: OTHER_SENDER, nonceKey: P15_PASSKEY_KEY, nonce: P15_PASSKEY_KEY << 64n });
    check(`…a pin for another account is ignored on ${route[0]}: quoted, no pin on the quote`, other.error === null && !('resendPin' in other.q), String(other.error?.message));
  }
  // Lanes 1 to 3: unchanged. A pin on lane 2 is refused on every route that is not eligible (the eligible root path
  // takes lane 2 itself: section 6b).
  for (const route of P15_ROUTES.slice(1)) {
    const l2 = await p15Quote(aa, route, { sender: SENDER, nonceKey: 2n, nonce: (2n << 64n) | 3n });
    check(`a lane-2 "Send again" on ${route[0]}: refused 'resend-same-way' before any estimate, as before this slice`,
      aa.isAaLaneRefusalError(l2.error) && l2.error.reason === 'resend-same-way' && l2.estimates.length === 0, String(l2.error?.message));
  }
});
await runBlock("the block opening with the check: no pin, ${route[0]}: the same requests in the same order and the same quote as at f66a560", async () => {
  // No pin: every owner route quotes exactly as at f66a560. The request sequence and the quote (bigints written out) were
  // recorded by running these same scenarios on the sources of f66a560, before this slice; the check also passes there.
  const P15_NO_PIN_AT_F66A560 = {
    "the eligible root path (a deployed Kernel account)": {
      calls: "node:eth_chainId,node:eth_getBalance,node:eth_getBlockByNumber,node:eth_call,node:eth_getCode,node:eth_call,getNonce,node:eth_maxPriorityFeePerGas,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:eth_estimateUserOperationGas",
      quote: "{\"kind\":\"aa\",\"calls\":[{\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"value\":\"123456790n\",\"data\":\"0x\"}],\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"amount\":\"123456790n\",\"sender\":\"0x7777777777777777777777777777777777777777\",\"senderBalance\":\"1000000000000000000n\",\"deployed\":true,\"callGasLimit\":\"273n\",\"verificationGasLimit\":\"546n\",\"depositTopUpHeadroom\":\"0n\",\"preVerificationGas\":\"819n\",\"maxFeePerGas\":\"3000000000n\",\"maxPriorityFeePerGas\":\"1000000000n\",\"fee\":\"4965000000000n\",\"gasMargin\":{\"estimateGasTotal\":\"1638n\",\"margin\":\"17n\",\"percent\":\"1n\"},\"total\":\"4965123456790n\",\"sponsored\":false,\"accountType\":\"kernel-v3.3\",\"rootLane\":{\"key\":\"0n\",\"depositAsZero\":false,\"alongsideWaiting\":false,\"pinnedNonce\":null,\"reusesDropped\":false,\"takesPlaceOf\":null,\"follows\":null}}",
    },
    "a SimpleAccount (not eligible)": {
      calls: "node:eth_chainId,node:eth_getBalance,node:eth_getBlockByNumber,node:eth_call,node:eth_getCode,node:eth_call,getNonce,node:eth_maxPriorityFeePerGas,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:eth_estimateUserOperationGas",
      quote: "{\"kind\":\"aa\",\"calls\":[{\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"value\":\"123456790n\",\"data\":\"0x\"}],\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"amount\":\"123456790n\",\"sender\":\"0x7777777777777777777777777777777777777777\",\"senderBalance\":\"1000000000000000000n\",\"deployed\":true,\"callGasLimit\":\"273n\",\"verificationGasLimit\":\"546n\",\"depositTopUpHeadroom\":\"0n\",\"preVerificationGas\":\"819n\",\"maxFeePerGas\":\"3000000000n\",\"maxPriorityFeePerGas\":\"1000000000n\",\"fee\":\"4965000000000n\",\"gasMargin\":{\"estimateGasTotal\":\"1638n\",\"margin\":\"17n\",\"percent\":\"1n\"},\"total\":\"4965123456790n\",\"sponsored\":false,\"accountType\":\"simple\"}",
    },
    "a sponsored fee (not eligible)": {
      calls: "node:eth_chainId,node:eth_getBalance,node:eth_getBlockByNumber,node:eth_getCode,node:eth_call,getNonce,node:eth_maxPriorityFeePerGas,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:eth_estimateUserOperationGas",
      quote: "{\"kind\":\"aa\",\"calls\":[{\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"value\":\"123456790n\",\"data\":\"0x\"}],\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"amount\":\"123456790n\",\"sender\":\"0x7777777777777777777777777777777777777777\",\"senderBalance\":\"1000000000000000000n\",\"deployed\":true,\"callGasLimit\":\"273n\",\"verificationGasLimit\":\"546n\",\"depositTopUpHeadroom\":\"0n\",\"preVerificationGas\":\"819n\",\"maxFeePerGas\":\"3000000000n\",\"maxPriorityFeePerGas\":\"1000000000n\",\"fee\":\"0n\",\"total\":\"123456790n\",\"sponsored\":true,\"accountType\":\"kernel-v3.3\"}",
    },
    "an account not deployed yet (not eligible)": {
      calls: "node:eth_chainId,node:eth_getBalance,node:eth_getBlockByNumber,node:eth_call,node:eth_getCode,node:eth_call,getNonce,node:eth_maxPriorityFeePerGas,bundler:rundler_maxPriorityFeePerGas,bundler:pimlico_getUserOperationGasPrice,bundler:eth_estimateUserOperationGas",
      quote: "{\"kind\":\"aa\",\"calls\":[{\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"value\":\"123456790n\",\"data\":\"0x\"}],\"to\":\"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"amount\":\"123456790n\",\"sender\":\"0x7777777777777777777777777777777777777777\",\"senderBalance\":\"1000000000000000000n\",\"deployed\":false,\"callGasLimit\":\"273n\",\"verificationGasLimit\":\"546n\",\"depositTopUpHeadroom\":\"0n\",\"preVerificationGas\":\"819n\",\"maxFeePerGas\":\"3000000000n\",\"maxPriorityFeePerGas\":\"1000000000n\",\"fee\":\"4965000000000n\",\"gasMargin\":{\"estimateGasTotal\":\"1638n\",\"margin\":\"17n\",\"percent\":\"1n\"},\"total\":\"4965123456790n\",\"sponsored\":false,\"accountType\":\"kernel-v3.3\"}",
    },
  };
  const got = {};
  for (const route of P15_ROUTES) {
    const r = await p15Quote(aa, route, null);
    got[route[0]] = { calls: r.calls.join(','), quote: r.error ? `error: ${r.error.message}` : p15Json(r.q) };
  }
  for (const route of P15_ROUTES) {
    const want = P15_NO_PIN_AT_F66A560[route[0]];
    check(`no pin, ${route[0]}: the same requests in the same order and the same quote as at f66a560`,
      want !== undefined && got[route[0]].calls === want.calls && got[route[0]].quote === want.quote,
      `${got[route[0]].calls}\n${got[route[0]].quote}`);
  }
  if (process.env.P15_RECORD === '1') console.log(`P15_NO_PIN_RECORD ${JSON.stringify(got)}`);
});
await runBlock("the block opening with the check: a SimpleAccount \"Send again\" quoted, then the lane moves before Approve: refused 'resend-m…", async () => {
  // The checks before signing: the quote was made under the pin, then the lane moves before Approve.
  const env = parallelEnv();
  try {
    const pin = await p15LaneZeroPin(env);
    const q = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: { sendScreen: true, resendOf: pin } });
    env.chain.state.sequence = 8n;
    const sentBefore = env.chain.state.sent.length;
    const estimatesBefore = env.chain.state.estimates.length;
    const pre = await errOf(aa.checkAaQuoteBeforeApproval(env.sb.bundler, q));
    const atSend = await errOf(aa.sendAa(env.sb, owner, q, { kind: 'send' }));
    check('a SimpleAccount "Send again" quoted, then the lane moves before Approve: refused \'resend-moved\' before the device prompt',
      aa.isAaLaneRefusalError(pre) && pre.reason === 'resend-moved', String(pre?.message));
    check('…and by sendAa itself (a caller that skipped the check before the prompt), before any estimate, nothing signed or sent',
      aa.isAaLaneRefusalError(atSend) && atSend.reason === 'resend-moved' && env.chain.state.sent.length === sentBefore &&
        env.chain.state.estimates.length === estimatesBefore && opsIn(env.store).length === 0, String(atSend?.message));
    // Still the pin's: the operation goes out signed for exactly the earlier one's nonce.
    env.chain.state.sequence = 7n;
    const q2 = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT + 2n, { lanes: { sendScreen: true, resendOf: pin } });
    const pre2 = await errOf(aa.checkAaQuoteBeforeApproval(env.sb.bundler, q2));
    const sent = await errOf(aa.sendAa(env.sb, owner, q2, { kind: 'send' }));
    check('…the lane still at the pin\'s nonce: the SimpleAccount operation is sent, signed for exactly the earlier operation\'s nonce on lane 0',
      pre2 === null && sent === null && env.chain.state.sent.length === sentBefore + 1 && BigInt(env.chain.state.sent[sentBefore].nonce) === pin.nonce, String(sent?.message));
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: the lane moves after sendAa's read and before the operation is signed: the signing guard r…", async () => {
  // The lane moves between sendAa's own read and the operation the engine builds: the signing guard refuses it.
  const env = parallelEnv();
  try {
    const pin = await p15LaneZeroPin(env);
    const q = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: { sendScreen: true, resendOf: pin } });
    let reads = 0;
    env.chain.state.sequence = () => (reads++ === 0 ? 7n : 8n);
    const sentBefore = env.chain.state.sent.length;
    const e = await errOf(aa.sendAa(env.sb, owner, q, { kind: 'send' }));
    check('the lane moves after sendAa\'s read and before the operation is signed: the signing guard refuses \'resend-moved\', nothing sent',
      aa.isAaLaneRefusalError(e) && e.reason === 'resend-moved' && reads >= 2 && env.chain.state.sent.length === sentBefore, `${e?.message} after ${reads} reads`);
  } finally {
    env.stop();
  }
});
await runBlock("the block opening with the check: a quote whose pin names another key than the one it would be signed on: sendAa refuses 're…", async () => {
  // A quote carrying a pin on another key (assembled any other way): sendAa refuses it before anything is signed.
  const env = parallelEnv();
  try {
    const pin = await p15LaneZeroPin(env);
    const q = await aa.prepareAaSend(env.sb, owner.address, RECIPIENT, AMOUNT + 1n, { lanes: { sendScreen: true, resendOf: pin } });
    const forged = { ...q, resendPin: { nonceKey: P15_PASSKEY_KEY, nonce: P15_PASSKEY_KEY << 64n } };
    const sentBefore = env.chain.state.sent.length;
    const e = await errOf(aa.sendAa(env.sb, owner, forged, { kind: 'send' }));
    check('a quote whose pin names another key than the one it would be signed on: sendAa refuses \'resend-same-way\', nothing sent',
      aa.isAaLaneRefusalError(e) && e.reason === 'resend-same-way' && env.chain.state.sent.length === sentBefore, String(e?.message));
  } finally {
    env.stop();
  }
  const op = (nonce) => ({ nonce, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
  const throwsErr = (fn) => { try { fn(); return null; } catch (e) { return e; } };
  const okGuardP15 = () => undefined;
  const pin = { nonceKey: 0n, nonce: 7n };
  const wrongKey = throwsErr(() => aa.resendPinSignGuard(pin, () => undefined)(op((P15_PASSKEY_KEY << 64n) | 7n)));
  const wrongNonce = throwsErr(() => aa.resendPinSignGuard(pin, () => undefined)(op(8n)));
  const innerFirst = throwsErr(() => aa.resendPinSignGuard(pin, () => { throw new Error('fee guard'); })(op(8n)));
  check('resendPinSignGuard: another key is \'resend-same-way\', another nonce \'resend-moved\', the pin\'s nonce passes; the inner guard runs first; no pin, the inner guard alone',
    aa.isAaLaneRefusalError(wrongKey) && wrongKey.reason === 'resend-same-way' && aa.isAaLaneRefusalError(wrongNonce) && wrongNonce.reason === 'resend-moved' &&
      innerFirst?.message === 'fee guard' && throwsErr(() => aa.resendPinSignGuard(pin, () => undefined)(op(7n))) === null &&
      typeof aa.resendPinSignGuard === 'function' && aa.resendPinSignGuard(undefined, okGuardP15) === okGuardP15);
});
await runBlock("the block opening with the check: the two sentences used for the new cases, English and Spanish, are the existing ones", async () => {
  // Both sentences say what happened in every new case (read once here; no new string): the earlier operation's
  // place was used since ("moved"), and this route could not take its place ("same way": another fee payment or signer).
  check('the two sentences used for the new cases, English and Spanish, are the existing ones',
    en['aa.lanes.resendMoved'].includes('that place in the account’s order has been used since') &&
      en['aa.lanes.resendSameWay'].startsWith('Prepared this way (another fee payment or another signer), this send could not take the place of the dropped operation') &&
      es['aa.lanes.resendMoved']?.includes('ese lugar en el orden de la cuenta se ha usado desde entonces') === true &&
      es['aa.lanes.resendSameWay']?.startsWith('Preparado de esta forma (otro pago de la comisión u otro firmante), este envío no podría ocupar el lugar de la operación descartada') === true);
});

console.log('\ncheck-lanes: 9b. slice p33-15b: mutants');
try {
  // MP1: the defect back in the planner (only a pin on lanes 1 to 3 refused on a route that is not eligible).
  const m = await importMutant('src/wallet/aa.ts', '    if (resendOf && resendOf.nonceKey !== ownKey) throw', '    if (resendOf && resendOf.nonceKey > 0n && rootKeys(resendOf.nonceKey)) throw');
  const r = await p15Quote(m, P15_ROUTES[1], { sender: SENDER, nonceKey: P15_PASSKEY_KEY, nonce: P15_PASSKEY_KEY << 64n });
  // Not quoted even then (the nonce comparison refuses it too, with the wrong sentence), but no longer as 'resend-same-way'.
  check('MP1 caught: with only lanes 1 to 3 refused in the planner, a passkey\'s "Send again" on a SimpleAccount is no longer refused as sent another way (the "another key" check fails)',
    !(aa.isAaLaneRefusalError(r.error) && r.error.reason === 'resend-same-way'), String(r.error?.message));
} catch (e) {
  check('MP1 caught', false, e.message);
}
try {
  // MP2: the nonce of a quote that is not eligible no longer compared with the pin's.
  const m = await importMutant('src/wallet/aa.ts', '  if (lane === null && rootLane.pin !== null && nonce !== rootLane.pin.nonce) throw', '  if (false && lane === null && rootLane.pin !== null && nonce !== rootLane.pin.nonce) throw');
  const r = await p15Quote(m, P15_ROUTES[1], 'lane-0', (env) => { env.chain.state.sequence = 8n; });
  check('MP2 caught: without the comparison a SimpleAccount "Send again" is quoted for nonce 8 after the place was used (the "moved on" check fails)',
    r.error === null && r.estimates.some((op) => BigInt(op.nonce) === 8n), String(r.error?.message));
} catch (e) {
  check('MP2 caught', false, e.message);
}

// ---------------------------------------------------------------------------
// 10. Slice p33-15d: the guard on the session-key paths (sessions.ts
//     sendSessionCalls). The behaviour is checked end to end in
//     check-sessions.mjs (a session's test operation), check-recurring.mjs (a
//     recurring payment) and check-dca.mjs (a recurring swap); here, where it
//     sits in the source, on which lane, and the order's mutants.
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 10. slice p33-15d: the guard on the session-key paths (source)');
await runBlock("the block opening with the check: sendSessionCalls: the guard runs once, after the endpoint's chain check (and the local spe…", async () => {
  const sessSrc = readFileSync(join(APP_ROOT, 'src/wallet/sessions.ts'), 'utf8');
  const GUARD = 'await assertAaLaneFree({ chain: record.chain, sender: record.account, key: spec.getNonceKey(), node, bundler });';
  const sendBodyOf = (text) => {
    const a = text.indexOf('export async function sendSessionCalls(');
    const b = text.indexOf('export function sessionOperationKind(', a);
    return a >= 0 && b > a ? text.slice(a, b) : '';
  };
  /** True when the guard runs once, after the chain check and the spec, before the fees, the estimate, the key and the submission. */
  const guardOrderOk = (text) => {
    const b = sendBodyOf(text);
    const at = b.indexOf(GUARD);
    const chainCheck = b.indexOf('if (reported !== bundle.chainId) {');
    const specAt = b.indexOf('const spec = dcaTerms');
    const fees = b.indexOf('suggestFeesRetryingOnce(nodeClient)');
    const estimate = b.indexOf('client.estimateBeforeSigning(');
    const key = b.indexOf('args.vault.load(');
    const submit = b.indexOf('submitWithPendingRecord(');
    return at > 0 && b.indexOf(GUARD, at + 1) === -1 && chainCheck > 0 && chainCheck < at && specAt > 0 && specAt < at &&
      at < fees && at < estimate && at < key && at < submit;
  };
  check('sendSessionCalls: the guard runs once, after the endpoint\'s chain check (and the local spec), before the fees, the bundler estimate, the session key and the submission',
    guardOrderOk(sessSrc));
  check('sendSessionCalls: the guard\'s lane is the one signed for: neither spec is given an enable payload or a parallel key there, so spec.getNonceKey() is sessionNonceKey(record.permissionId)',
    !/parallelKey|enable:/.test(sendBodyOf(sessSrc)) && sessSrc.includes("  assertAaLaneFree,\n"));
  const { kernelSessionSpec, sessionNonceKey: nonceKeyOf } = await import('@shiba-wallet/chains-evm');
  const PID = '0x1234abcd';
  const specKey = kernelSessionSpec({ account: SENDER, sessionKey: RECIPIENT, permissionId: PID }).getNonceKey();
  check('the engine: a session spec built as sendSessionCalls builds it signs on sessionNonceKey(permissionId) (default mode, parallel key 0), never a root lane (the recurring swap\'s spec is checked end to end in check-dca.mjs)',
    specKey === nonceKeyOf(PID) && specKey === nonceKeyOf(PID, { mode: 'default', parallelKey: 0 }) && specKey >= BigInt(ROOT_LANE_COUNT));
  check('the existing words: the refusal reaches a session path through describeAaError (aa.lane.busy), and sessions.ts adds no sentence of its own for it',
    !/lane\.busy|still waiting to be included/.test(sendBodyOf(sessSrc)));
  // Mutants of the order (the source predicate must reject each). Each replacement's anchor must be found; a
  // mutant that cannot be built is a FAIL line naming it.
  const strictReplace = (text, from, to) => {
    if (!text.includes(from)) throw new Error(`mutation anchor not found in sessions.ts: ${from.slice(0, 60)}`);
    return text.replace(from, to);
  };
  const guardLine = `  const laneDecision = ${GUARD}\n`;
  const orderMutant = (name, build) => {
    let text;
    try {
      text = build();
    } catch (e) {
      check(`${name}: the mutant could be built`, false, String(e && e.message));
      return;
    }
    check(name, !guardOrderOk(text));
  };
  const without = () => strictReplace(sessSrc, guardLine, '');
  orderMutant('mutant caught: the guard removed', without);
  orderMutant('mutant caught: the guard moved after the key is read',
    () => strictReplace(without(), '  const keyBytes = toBytes(stored);\n', `  const keyBytes = toBytes(stored);\n${guardLine}`));
  orderMutant('mutant caught: the guard moved after the fees are read',
    () => strictReplace(without(), '  const fees = quoteFeesOverFloor(suggested, floor);\n', `  const fees = quoteFeesOverFloor(suggested, floor);\n${guardLine}`));
  orderMutant('mutant caught: the guard moved before the chain check',
    () => strictReplace(without(), '  const reported = await nodeClient.chainId();\n', `${guardLine}  const reported = await nodeClient.chainId();\n`));
});

// ---------------------------------------------------------------------------
// 11. The lane decision the funnel requires (aa-submit.ts AaLaneDecision):
//     submitWithPendingRecord accepts only an answer of assertAaLaneFree, once;
//     the decision's data (droppedOnLane); readLaneSequence's refusal of a
//     nonce for another key, through the guard; with their mutants. Each
//     caller's own checks of the guard live in its suite (check-passkeys,
//     check-cold-aa, check-sessions, check-recovery); Send's two paths are
//     sections 2, 5 and 11 here.
// ---------------------------------------------------------------------------
console.log('\ncheck-lanes: 11. the lane decision the funnel requires (aa-submit.ts)');
/** A lane on which nothing is recorded: the guard answers free without a read. */
const unreadLane = (mod = aa) => ({ chain: CHAIN, sender: OTHER_SENDER, key: 0n, node: async () => { throw new Error('no read expected'); }, bundler: async () => { throw new Error('no read expected'); } });
/** The funnel's answer to `decision` (any value), with what it did: whether `submit` ran and what was recorded. */
async function funnelGiven(mod, decision) {
  const st = memStore();
  const stop = mod.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(st));
  let submitted = 0;
  const base = { chain: CHAIN, sender: OTHER_SENDER, owner: owner.address, kind: 'send', resend: null, bundler: async () => null };
  const e = await settle(mod.submitWithPendingRecord(base, decision, async () => {
    submitted += 1;
    return { userOpHash: H(0xd1), userOp: { sender: OTHER_SENDER, nonce: 1n } };
  }));
  stop();
  return { refused: e?.message === en['aa.lanes.wrongPlace'], error: e, submitted, recorded: opsIn(st).length };
}
const refusedCleanly = (r) => r.refused && r.submitted === 0 && r.recorded === 0;
await mutantBlock("11: the decision and the funnel's refusals", async () => {
  const d = await aa.assertAaLaneFree(unreadLane());
  check('assertAaLaneFree on a free lane resolves with a frozen decision naming the lane asked about (chain, sender, key) and no dropped operation',
    Object.isFrozen(d) && Object.isFrozen(d.droppedOnLane) && d.chain === CHAIN && d.sender === OTHER_SENDER && d.key === 0n && d.droppedOnLane.length === 0);
  const none = await funnelGiven(aa, undefined);
  check('the funnel refuses a submission without a lane decision (aa.lanes.wrongPlace), before submit runs and before anything is recorded', refusedCleanly(none), String(none.error?.message));
  const forged = await funnelGiven(aa, { ...d });
  check('the funnel refuses a copy of a decision (same fields, not made by the guard), before submit runs and before anything is recorded', refusedCleanly(forged), String(forged.error?.message));
  const first = await funnelGiven(aa, d);
  check('the funnel accepts a decision made by the guard: submit runs once', first.error === null && first.submitted === 1, String(first.error?.message));
  const again = await funnelGiven(aa, d);
  check('the funnel refuses a decision already used by one submission, before submit runs and before anything is recorded', refusedCleanly(again), String(again.error?.message));
  const literal = await funnelGiven(aa, Object.freeze({ chain: CHAIN, sender: OTHER_SENDER, key: 0n, droppedOnLane: Object.freeze([]) }));
  check('the funnel refuses a frozen literal shaped like a decision', refusedCleanly(literal), String(literal.error?.message));
});
/** A first send recorded on lane 0 at nonce 7, aged by eleven minutes, the lane unmoved and the bundler not reporting it: 'dropped'. The decision for the lane then. */
async function droppedDecision(mod = aa) {
  const st = memStore();
  const ch = fakeChain();
  ch.state.store = st;
  const stop = mod.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(st));
  try {
    const b = bundleOn(ch, mod);
    await mod.sendAa(b, owner, await mod.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT), { kind: 'send' });
    ageRecords(st, 11 * MIN);
    ch.state.byHash = null;
    ch.state.receipt = null;
    const decision = await mod.assertAaLaneFree(mod.aaLaneOf(b, owner, SENDER, 0n));
    return { decision, records: opsIn(st) };
  } finally {
    stop();
  }
}
await mutantBlock('11: the dropped operations in the decision', async () => {
  const { decision, records } = await droppedDecision();
  const hash = records[0]?.userOpHash?.toLowerCase();
  check('the decision carries, as data, this phone\'s operation on the lane read as dropped, with its full nonce (key 0, nonce 7)',
    records.length === 1 && decision.droppedOnLane.length === 1 && decision.droppedOnLane[0].userOpHash === hash && decision.droppedOnLane[0].nonce === 7n);
  const named = aa.droppedPlaceTaken(decision.droppedOnLane, 7n, null);
  check('droppedPlaceTaken names, from the decision\'s data, the dropped operation an operation at nonce 7 takes the place of (and none at nonce 8)',
    named?.userOpHash === hash && named?.nonce === 7n && aa.droppedPlaceTaken(decision.droppedOnLane, 8n, null) === null);
});
/** A node that answers EntryPoint.getNonce, for any key asked, with sequence 8 on key 9 (a nonce for a different key). */
const otherKeyNode = (ch) => async (method, params) => {
  if (method === 'eth_call' && same(params[0].to, ENTRYPOINT_V07) && params[0].data.startsWith(sel('getNonce(address,uint192)'))) {
    return '0x' + ((9n << 64n) | 8n).toString(16);
  }
  return ch.node(method, params);
};
/** A young record at nonce 7 on lane 0, then the guard asked with a node whose getNonce answers for key 9 (sequence 8), the bundler finding neither a receipt nor the operation. */
async function otherKeyGuard(mod = aa) {
  const st = memStore();
  const ch = fakeChain();
  ch.state.store = st;
  const stop = mod.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(st));
  try {
    const b = bundleOn(ch, mod);
    await mod.sendAa(b, owner, await mod.prepareAaSend(b, owner.address, RECIPIENT, AMOUNT), { kind: 'send' });
    const lane = { ...mod.aaLaneOf(b, owner, SENDER, 0n), node: otherKeyNode(ch) };
    const direct = await mod.readLaneSequence(lane.node, SENDER, 0n).then((v) => v, (e) => e);
    const e = await settle(mod.assertAaLaneFree(lane));
    return { direct, e, isBusy: mod.isAaLaneBusyError(e) };
  } finally {
    stop();
  }
}
await mutantBlock("11: readLaneSequence's key refusal through the guard", async () => {
  const r = await otherKeyGuard();
  check('readLaneSequence refuses a nonce for a different key ("EntryPoint.getNonce returned a nonce for a different key")',
    r.direct?.message === 'EntryPoint.getNonce returned a nonce for a different key', String(r.direct?.message));
  check('through the guard: a young operation whose lane read answers for another key (sequence 8 on key 9) is not taken as moved past: refused (the lane read counted as failed), not let through',
    r.isBusy && r.e.signed === false, String(r.e?.message));
});
// Mutants of the decision.
await mutantBlock('F1: the guard removed from the funnel (assertAaLaneFree issues a decision whatever the verdict)', async () => {
  const m = await aaMutantMany([["  if (verdict.kind !== 'free') {\n", '  if (false) {\n']]);
  const r = await secondRefused(m);
  check('F1 caught by Send\'s submission (sendAa): the second operation reaches the bundler while the first waits (the end-to-end refusal fails)',
    !r.refused && r.chain.state.sent.length === 2);
  const pre = await prePromptAnswer(m);
  check('F1 caught by Send\'s check before the device prompt (checkAaQuoteBeforeApproval): it passes while an earlier operation waits', pre === null);
});
await mutantBlock("F2: the funnel's requirement removed (any value taken as a decision)", async () => {
  const m = await aaMutantMany([[FUNNEL_REQUIREMENT, '  laneDecisions.delete(lane);\n']]);
  const none = await funnelGiven(m, undefined);
  const forged = await funnelGiven(m, { chain: CHAIN, sender: OTHER_SENDER, key: 0n, droppedOnLane: [] });
  check('F2 caught: without the requirement a submission without a decision, or with a forged one, reaches submit (the refusals above fail)',
    none.submitted === 1 && forged.submitted === 1);
});
await mutantBlock('F3: a decision usable more than once', async () => {
  const m = await aaMutantMany([[FUNNEL_REQUIREMENT, "  if (!laneDecisions.has(lane)) throw new Error(t('aa.lanes.wrongPlace'));\n"]]);
  const d = await m.assertAaLaneFree(unreadLane());
  const first = await funnelGiven(m, d);
  const again = await funnelGiven(m, d);
  check('F3 caught: a used decision is accepted a second time (the single-use refusal above fails)', first.submitted === 1 && again.submitted === 1);
});
await mutantBlock('F4: the dropped operations left out of the decision', async () => {
  const m = await aaMutantMany([[".filter((s) => s.state === 'dropped' && recordLaneNonce(s.record) !== null)\n", '.filter(() => false)\n']]);
  const { decision } = await droppedDecision(m);
  check('F4 caught: the decision carries no dropped operation (the droppedOnLane check above fails)', decision.droppedOnLane.length === 0);
});
await mutantBlock("RS: readLaneSequence's refusal of a nonce for a different key removed", async () => {
  const m = await aaMutantMany([["  if (laneKeyOfNonce(nonce) !== key) throw new Error('EntryPoint.getNonce returned a nonce for a different key');\n", '']]);
  const r = await otherKeyGuard(m);
  check('RS caught: the other key\'s sequence 8 is read as lane 0 having moved past nonce 7 and the guard lets the operation through (both checks above fail)',
    r.direct === 8n && r.e === null, String(r.direct));
});

console.log(`\ncheck-lanes: ${passed} passed, ${failed} failed (${mutantCount} mutant files)`);
if (failed > 0) process.exit(1);
