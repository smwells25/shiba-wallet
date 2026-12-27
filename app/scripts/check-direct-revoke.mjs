// Phase 31 item 3, slice p31-3b: revoking a session (also a subscription, a
// recurring payment or a recurring swap) with an ordinary transaction from the
// regular account, the smart account's owner, when the bundler is the
// obstacle. Exercises, with FAKE transports only (no network, nothing signed
// against a live chain, nothing broadcast):
//
//  1. the call: the transaction carries exactly the call the bundler path
//     sends (sessions.ts permissionRevokeCall), of the same form as the one
//     recorded in the phase 30 live run on Ethereum Sepolia (548 bytes of
//     uninstallValidation(bytes21,bytes,bytes) for a permission with
//     policyCount 4); only the permission id differs;
//  2. when it is offered: all four lanes full, the session's own revocation
//     waiting at the bundler longer than ten minutes, the revocation quote
//     failing because the bundler did not answer or because no bundler is
//     set; and that nothing else offers it;
//  3. every refusal of the design, each with its exact sentence and before
//     any fee is quoted: a set-up that may still be included, EIP-7702,
//     SimpleAccount, no code, an owner on chain that is not this regular
//     account (and a root validator that is not the ECDSA one, an owner that
//     cannot be read), a signer that cannot sign (watch-only, multisig, another
//     account), nothing to revoke, an earlier revoking transaction still
//     waiting;
//  4. the fee: the expected fee and who pays it, a balance too small for it,
//     a failed simulation (nothing offered for signing);
//  5. the whole path against fakes: offer, quote, signature through the
//     ordinary send path (send.ts sendEvm, with its pending record written
//     before the broadcast), the key deleted when the node accepts the
//     broadcast and not before, the record "being revoked" with the hash in
//     its new field, included, read back as removed, revoked; a node that
//     stays behind the including block does not hold the call past the
//     deadline its caller gave it (with the mutant that drops the deadline);
//  6. a dropped transaction leaves the session revocable; a waiting one is
//     not sent twice;
//  7. a revocation still waiting at the bundler is left alone, and the
//     confirm says so;
//  8. an older record without the new field still parses and behaves as
//     before; the session list's store round trip; the records backup does not
//     carry session records at all;
//  9. the exact English of every new line;
// 10. the Sessions screen's wiring (source);
// 11. mutants: the safety rule (rule 6) removed, the owner check removed, the
//     root-validator check removed.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-direct-revoke.mjs
//
// The owner key derives from the standard BIP-39 test mnemonic
// ("abandon ... about"), whose addresses are public knowledge.

import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import {
  ENTRYPOINT_V07,
  KERNEL_PERMISSION_MODULES,
  KERNEL_V3_3,
  encodePermissionRevoke,
  kernelValidatorId,
  permissionRevokeCall,
  selector,
  toHex,
} from '@shiba-wallet/chains-evm';
import { ethers } from 'ethers';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as aa from '../src/wallet/aa.ts';
import * as pending from '../src/wallet/pending-transactions.ts';
import * as sessions from '../src/wallet/sessions.ts';
import * as send from '../src/wallet/send.ts';
import { en } from '../src/i18n/en.ts';
import { mutantLoader } from './harness.mjs';
import { inclusionMutants, NULL_MEANS_PENDING, underFakeClock } from './inclusion-mutant.mjs';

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
const errOf = (p) => p.then(() => null, (e) => e);

// ---------------------------------------------------------------------------
// Mutants: a scratch copy of sessions.ts with one rule changed, its relative
// imports pointed back at the real files (so it shares aa.ts's recorders).
// ---------------------------------------------------------------------------
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mutants = mutantLoader({ root: APP_ROOT, tag: 'direct-revoke' });
const sessionsMutant = (pairs) => mutants.mutate('src/wallet/sessions.ts', pairs);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const CHAIN = 'eip155:11155111';
const URL = 'https://node.example';
const ACCOUNT = '0x' + '77'.repeat(20);
const OTHER = '0x' + '99'.repeat(20);
// The fake chain of section 2 (check-lanes.mjs's fixture): the factory, its implementation, the account it predicts.
const FACTORY = '0x' + '55'.repeat(20);
const IMPL = '0x' + '66'.repeat(20);
const LANES_SENDER = ACCOUNT;
const MIN = 60 * 1000;
const GWEI = 10n ** 9n;
const H = (n) => `0x${n.toString(16).padStart(64, '0')}`;
const sel = (signature) => toHex(selector(signature));
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const pad32 = (address) => '0x' + '0'.repeat(24) + address.slice(2).toLowerCase();
const abi = ethers.AbiCoder.defaultAbiCoder();
const ZERO = '0x' + '00'.repeat(20);
const short = (h) => `${h.slice(0, 6)}…${h.slice(-4)}`;

const seed = mnemonicToSeed('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
const owner = evmKeyProvider.deriveAccount(seed, 0, 0);
seed.fill(0);
const SESSION_KEY = '0x' + '5e'.repeat(20);
const PID = '0x0000c0de';
const POLICY_COUNT = 2;

function memStore() {
  const map = new Map();
  return { map, getItem: async (k) => map.get(k) ?? null, setItem: async (k, v) => void map.set(k, v), removeItem: async (k) => void map.delete(k) };
}
function fakeVault(ids = []) {
  const map = new Map(ids.map((id) => [id, 'aa'.repeat(32)]));
  return { map, save: async (id, v) => void map.set(id, v), load: async (id) => map.get(id) ?? null, remove: async (id) => void map.delete(id) };
}
/** A valid grant (parseSessionKeyGrant accepts it) for SESSION_KEY on ACCOUNT. */
const GRANT = {
  version: 1,
  account: ethers.getAddress(ACCOUNT),
  sessionKey: ethers.getAddress(SESSION_KEY),
  calls: [{ target: ethers.getAddress('0x' + 'ab'.repeat(20)), selector: null, valueLimit: '1000' }],
  validAfter: 0,
  validUntil: 4_000_000_000,
  gasBudget: null,
};
const sessionRecord = (over = {}) => ({
  chain: CHAIN, account: ethers.getAddress(ACCOUNT), owner: owner.address, accountIndex: 0, accountKind: 'kernel-v3.3',
  permissionId: PID, policyCount: POLICY_COUNT, grant: GRANT, label: 'Test', source: 'manual', dappUrl: null,
  createdAt: 1, installMode: 'explicit', keyHeld: true, installUserOpHash: H(0x1111), revokeUserOpHash: null, localStatus: 'installed',
  ...over,
});

/**
 * A fake node for a deployed Kernel v3.3 account: the ordinary send path's
 * reads (chain id, balance, nonce, fees, eth_estimateGas, eth_call), the
 * Kernel reads the checks make (rootValidator, the ECDSA validator's owner,
 * the permission views, ECDSASigner.signer, EntryPoint getNonce per lane),
 * eth_getCode, the broadcast (decoded with ethers, an independent
 * implementation) and the receipt and by-hash lookups.
 */
function fakeNode() {
  const state = {
    chainId: '0xaa36a7', ownerBalance: 10n ** 18n, txCount: 3n, estimate: 250_000n, estimateRevert: null, callRevert: null,
    code: '0x6001', rootValidator: toHex(kernelValidatorId(KERNEL_V3_3.ecdsaValidator)), rootReadFails: false, onChainOwner: owner.address,
    installed: true, signer: SESSION_KEY, lanes: new Map(), receipts: new Map(), byHash: new Map(), sent: [], refuseBroadcast: null,
    onBroadcast: null, blockNumber: 100n, calls: [],
  };
  const node = async (method, params) => {
    state.calls.push(method);
    if (method === 'eth_chainId') return state.chainId;
    if (method === 'eth_blockNumber') return '0x' + state.blockNumber.toString(16);
    if (method === 'eth_getBalance') return '0x' + (same(params[0], owner.address) ? state.ownerBalance : 0n).toString(16);
    if (method === 'eth_getTransactionCount') return '0x' + state.txCount.toString(16);
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x3b9aca00';
    if (method === 'eth_getCode') return same(params[0], ACCOUNT) ? state.code : '0x';
    if (method === 'eth_estimateGas') {
      if (state.estimateRevert) throw new Error(`RPC error 3: execution reverted: ${state.estimateRevert} (eth_estimateGas)`);
      return '0x' + state.estimate.toString(16);
    }
    if (method === 'eth_call') {
      const [{ to, data, from }] = params;
      const body = '0x' + (data ?? '0x').slice(10);
      if (from && same(from, owner.address) && same(to, ACCOUNT) && (data ?? '').startsWith(sel('uninstallValidation(bytes21,bytes,bytes)'))) {
        if (state.callRevert) throw new Error(`RPC error 3: execution reverted: ${state.callRevert} (eth_call)`);
        return '0x';
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('rootValidator()'))) {
        if (state.rootReadFails) return '0x';
        return state.rootValidator + '00'.repeat(11);
      }
      if (same(to, KERNEL_V3_3.ecdsaValidator) && data.startsWith(sel('ecdsaValidatorStorage(address)'))) return pad32(state.onChainOwner);
      if (same(to, ACCOUNT) && data.startsWith(sel('currentNonce()'))) return word(1);
      if (same(to, ACCOUNT) && data.startsWith(sel('validationConfig(bytes21)'))) {
        return abi.encode(['uint32', 'address'], [state.installed ? 1 : 0, state.installed ? '0x0000000000000000000000000000000000000001' : ZERO]);
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('permissionConfig(bytes4)'))) {
        return abi.encode(['tuple(bytes2,address,bytes22[])'], [[state.installed ? '0x0002' : '0x0000', state.installed ? KERNEL_PERMISSION_MODULES.ecdsaSigner : ZERO, []]]);
      }
      if (same(to, ACCOUNT) && data.startsWith(sel('isAllowedSelector(bytes21,bytes4)'))) return word(state.installed ? 1 : 0);
      if (same(to, KERNEL_PERMISSION_MODULES.ecdsaSigner) && data.startsWith(sel('signer(bytes32,address)'))) return pad32(state.installed ? state.signer : ZERO);
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        const [, key] = abi.decode(['address', 'uint192'], body);
        const sequence = state.lanes.get(BigInt(key)) ?? 0n;
        return word((BigInt(key) << 64n) | sequence);
      }
      throw new Error(`fake node: unexpected eth_call ${to} ${data.slice(0, 10)}`);
    }
    if (method === 'eth_sendRawTransaction') {
      const tx = ethers.Transaction.from(params[0]);
      if (state.onBroadcast) state.onBroadcast(tx);
      if (state.refuseBroadcast) throw new Error(`RPC error -32000: ${state.refuseBroadcast} (eth_sendRawTransaction)`);
      state.sent.push(tx);
      state.byHash.set(tx.hash.toLowerCase(), { blockNumber: null });
      return tx.hash;
    }
    if (method === 'eth_getTransactionReceipt') return state.receipts.get(String(params[0]).toLowerCase()) ?? null;
    if (method === 'eth_getTransactionByHash') return state.byHash.get(String(params[0]).toLowerCase()) ?? null;
    throw new Error(`fake node: unexpected method ${method}`);
  };
  return { state, node };
}
/** The fake node behind global fetch for URL (send.ts quotes and broadcasts through httpTransport(url) → fetch). */
let currentNode = null;
globalThis.fetch = async (url, init) => {
  if (url !== URL || !currentNode) throw new TypeError('fetch failed');
  const { method, params, id } = JSON.parse(init.body);
  let body;
  try {
    body = { jsonrpc: '2.0', id, result: await currentNode.node(method, params) };
  } catch (e) {
    const m = /^RPC error (-?\d+): (.*) \([a-zA-Z_]+\)$/.exec(e.message);
    body = { jsonrpc: '2.0', id, error: { code: m ? Number(m[1]) : -32000, message: m ? m[2] : e.message } };
  }
  return { ok: true, status: 200, json: async () => body };
};
/** The bundler for the registry reads: `byHash` answers eth_getUserOperationByHash per hash (true: reports it). */
function fakeBundler(byHash = new Map()) {
  return async (method, params) => {
    if (method === 'eth_getUserOperationReceipt') return null;
    if (method === 'eth_getUserOperationByHash') return byHash.get(String(params[0]).toLowerCase()) ? { userOperation: {} } : null;
    throw new Error(`fake bundler: unexpected method ${method}`);
  };
}
/** This phone's registry with the given userop records, its recorder registered with aa.ts and the send path. */
async function phoneRegistry(userops = []) {
  const store = memStore();
  if (userops.length > 0) store.map.set(pending.PENDING_TX_KEY, JSON.stringify({ version: 1, records: userops }));
  const stop = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(store));
  send.setPendingRecordStore(store);
  return { store, stop: () => { stop(); send.setPendingRecordStore(null); } };
}
const userop = (hash, { key = 0n, sequence = 5n, ageMs = 0 } = {}) => ({
  kind: 'userop', chain: CHAIN, userOpHash: hash.toLowerCase(), sender: ACCOUNT.toLowerCase(), owner: owner.address.toLowerCase(),
  sentAt: Date.now() - ageMs, resend: null, origin: 'session-setup', nonceKey: key.toString(), nonce: ((key << 64n) | sequence).toString(),
});
const checksFor = (env, over = {}) => ({
  node: env.node, bundler: env.bundler ?? fakeBundler(), accountType: 'kernel-v3.3', ecdsaValidator: KERNEL_V3_3.ecdsaValidator,
  signer: { address: owner.address, watchOnly: false, multisig: false }, pendingRecords: [], ...over,
});
/** A fresh world: fake node behind fetch, an empty registry. */
async function world(userops = [], bundlerReports = new Map()) {
  const n = fakeNode();
  currentNode = n;
  const reg = await phoneRegistry(userops);
  return { ...n, bundler: fakeBundler(bundlerReports), ...reg };
}

// ---------------------------------------------------------------------------
// 1. The call
// ---------------------------------------------------------------------------
console.log('check-direct-revoke: 1. the call (the same one the bundler path sends; the recorded form)');
{
  const record = sessionRecord();
  const bundlerCall = permissionRevokeCall(record.account, record.permissionId, record.policyCount);
  check('the direct transaction\'s call data is exactly permissionRevokeCall(...).data, and its recipient the smart account itself',
    sessions.directRevokeData(record) === toHex(bundlerCall.data).toLowerCase() && same(bundlerCall.to, record.account) && bundlerCall.value === 0n);
  // The phase 30 live run (docs/phases/phase-30.md step (7)): permission 0x1f7741d6, policyCount 4, 548 bytes of
  // uninstallValidation. The raw bytes were not recorded, only their length and the decoded shape.
  const recorded = encodePermissionRevoke('0x1f7741d6', 4);
  const ours = encodePermissionRevoke('0x0000c0de', 4);
  const iface = new ethers.Interface(['function uninstallValidation(bytes21 vId, bytes deinitData, bytes hookDeinitData)']);
  const decode = (bytes) => iface.decodeFunctionData('uninstallValidation', toHex(bytes));
  const r = decode(recorded);
  const o = decode(ours);
  const deinit = (d) => abi.decode(['bytes[]'], d[1])[0];
  check('the recorded form: 548 bytes for policyCount 4, selector uninstallValidation(bytes21,bytes,bytes), vId 0x02 || permission id, five empty deinit entries, no hook data',
    recorded.length === 548 && toHex(recorded).startsWith(sel('uninstallValidation(bytes21,bytes,bytes)')) && r[0] === '0x021f7741d6' + '00'.repeat(16) &&
      deinit(r).length === 5 && deinit(r).every((b) => b === '0x') && r[2] === '0x', `${recorded.length} ${r[0]}`);
  check('…ours has the same form (same length, selector and layout); only the four bytes of the permission id differ',
    ours.length === recorded.length && [...ours].filter((b, i) => b !== recorded[i]).length <= 4 &&
      [...ours].every((b, i) => b === recorded[i] || (i >= 5 && i < 9)) && o[0] === '0x020000c0de' + '00'.repeat(16) && deinit(o).length === 5);
  check('policyCount 2 (this suite\'s record): three empty deinit entries, as policyCount + 1 requires', deinit(decode(bundlerCall.data)).length === 3);
}

// ---------------------------------------------------------------------------
// 2. When it is offered
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 2. when it is offered (and that nothing else offers it)');
{
  const T = sessions.directRevokeTriggerOfQuoteError;
  const full = new aa.AaLaneRefusalError('full');
  const moved = new aa.AaLaneRefusalError('resend-moved');
  const markedBundler = (method) => {
    const transport = sessions.markBundlerErrors(async () => { throw new TypeError('fetch failed'); });
    return transport(method, []).then(() => null, (e) => e);
  };
  const markedNode = await sessions.markNodeErrors(async () => { throw new TypeError('fetch failed'); })('eth_call', []).then(() => null, (e) => e);
  const beforeSubmit = await markedBundler('eth_estimateUserOperationGas');
  const atSubmit = await markedBundler('eth_sendUserOperation');
  const busy = new aa.AaLaneBusyError('busy', H(0xbeef));
  check('all four lanes full → "lanes-full"', T(full, { bundlerConfigured: true }) === 'lanes-full');
  check('the bundler did not answer before the submission → "bundler-unreachable"', T(beforeSubmit, { bundlerConfigured: true }) === 'bundler-unreachable');
  check('no bundler set → "no-bundler", whatever the error', T(new Error('anything'), { bundlerConfigured: false }) === 'no-bundler');
  check('NOT offered: another lane refusal, a busy lane, a node that did not answer, a transport failure AT the submission (outcome open), any other error',
    T(moved, { bundlerConfigured: true }) === null && T(busy, { bundlerConfigured: true }) === null && T(markedNode, { bundlerConfigured: true }) === null &&
      T(atSubmit, { bundlerConfigured: true }) === null && T(new Error('AA21 didn\'t pay prefund'), { bundlerConfigured: true }) === null &&
      T(new TypeError('fetch failed'), { bundlerConfigured: true }) === null);
  const R = { localStatus: 'revoking', revokeUserOpHash: H(0xa1) };
  const st = (state, ageMs) => [{ record: { userOpHash: H(0xa1), sentAt: Date.now() - ageMs }, state }];
  const now = Date.now();
  check('the revocation waiting at the bundler for more than ten minutes (held, dropped, or old and unchecked) → overdue',
    ['held', 'dropped', 'unchecked-old'].every((s) => sessions.revocationOverdue(R, st(s, 11 * MIN), now)));
  check('NOT overdue: ten minutes or less; included, moved past or its place used; not "revoking"; no revocation hash; not listed on this phone',
    !sessions.revocationOverdue(R, st('held', 9 * MIN), now) && !sessions.revocationOverdue(R, st('held', 10 * MIN), now) &&
      ['included', 'moved-past', 'place-used'].every((s) => !sessions.revocationOverdue(R, st(s, 11 * MIN), now)) &&
      !sessions.revocationOverdue({ ...R, localStatus: 'installed' }, st('held', 11 * MIN), now) &&
      !sessions.revocationOverdue({ ...R, revokeUserOpHash: null }, st('held', 11 * MIN), now) && !sessions.revocationOverdue(R, [], now));
}
{
  // End to end through aa.ts: four sends wait, the revocation quote is refused with 'full' → lanes-full.
  const env = lanesEnv();
  try {
    // Each send is expected to go out on its own lane (0 to 3); one refused is a FAIL naming it, not an uncaught error.
    const refused = [];
    for (let i = 0; i < 4; i++) refused.push(await errOf(sendOne(env, 1000n + BigInt(i))));
    check('(end to end: the four sends go out on the Send screen\'s lanes 0 to 3, none refused)', refused.every((e) => e === null), refused.map((e) => e?.message ?? 'sent').join(' | '));
    const e = await errOf(sessions.prepareSessionRevoke(env.kb, owner.address, sessionRecord({ account: LANES_SENDER })));
    check('end to end: four operations waiting, prepareSessionRevoke refused (AaLaneRefusalError full) → the card offers the direct transaction ("lanes-full")',
      aa.isAaLaneRefusalError(e) && sessions.directRevokeTriggerOfQuoteError(e, { bundlerConfigured: true }) === 'lanes-full', String(e?.message));
  } finally {
    env.stop();
  }
  const three = lanesEnv();
  try {
    const refused3 = [];
    for (let i = 0; i < 3; i++) refused3.push(await errOf(sendOne(three, 2000n + BigInt(i))));
    check('(…the three sends go out on lanes 0 to 2, none refused)', refused3.every((e) => e === null), refused3.map((e) => e?.message ?? 'sent').join(' | '));
    const q = await sessions.prepareSessionRevoke(three.kb, owner.address, sessionRecord({ account: LANES_SENDER })).then((x) => x, (e) => e);
    check('…three waiting: the revocation is quoted on the free lane through the bundler, so nothing is offered', q.rootLane?.key === 3n, JSON.stringify(q.rootLane, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  } finally {
    three.stop();
  }
}
{
  // End to end: the bundler does not answer during the revocation's quote.
  const chain = lanesChain();
  const down = async (method) => {
    chain.state.calls.push(`bundler:${method}`);
    throw new TypeError('fetch failed');
  };
  const base = (url) => (url === 'https://node.example' ? chain.node : down);
  const bundleWith = (transportFor) =>
    ({ ...aa.createAaClient({ nodeUrl: 'https://node.example', bundlerUrl: 'https://bundler.example', factory: FACTORY, chainId: 11155111n, transportFor }), accountType: 'kernel-v3.3' });
  chain.state.deployed = true;
  const e = await errOf(sessions.prepareSessionRevoke(bundleWith(sessions.sessionTransportFor('https://node.example', base, { bundlerUrl: 'https://bundler.example' })), owner.address, sessionRecord({ account: LANES_SENDER })));
  const unmarked = await errOf(sessions.prepareSessionRevoke(bundleWith(sessions.sessionTransportFor('https://node.example', base, {})), owner.address, sessionRecord({ account: LANES_SENDER })));
  check('end to end: the bundler does not answer during the revocation\'s quote, its errors marked (the screen passes bundlerUrl) → "bundler-unreachable"',
    e !== null && sessions.directRevokeTriggerOfQuoteError(e, { bundlerConfigured: true }) === 'bundler-unreachable', String(e?.message));
  check('…control: without the bundlerUrl option the same failure is not recognised (so the option is what the screen relies on)',
    unmarked !== null && sessions.directRevokeTriggerOfQuoteError(unmarked, { bundlerConfigured: true }) === null);
}
{
  // End to end: the session's own revocation in this phone's registry, eleven minutes old, still held by the bundler.
  const w = await world([userop(H(0xa1), { key: 1n, sequence: 0n, ageMs: 11 * MIN })], new Map([[H(0xa1), true]]));
  try {
    const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeUserOpHash: H(0xa1) });
    const overdue = await sessions.readRevocationOverdue({ node: w.node, bundler: w.bundler }, record);
    w.state.lanes.set(1n, 1n);
    const movedOn = await sessions.readRevocationOverdue({ node: w.node, bundler: w.bundler }, record);
    w.state.lanes.delete(1n);
    const noBundler = await sessions.readRevocationOverdue({ node: w.node, bundler: null }, record);
    check('end to end: the revocation listed eleven minutes ago and still held by the bundler → overdue; once its lane moved past it → not',
      overdue === true && movedOn === false, `${overdue} ${movedOn}`);
    check('…with no bundler set, the bundler\'s reads count as failed: eleven minutes old and not moved past → overdue', noBundler === true);
  } finally {
    w.stop();
  }
  const young = await world([userop(H(0xa1), { key: 1n, sequence: 0n, ageMs: 9 * MIN })], new Map([[H(0xa1), true]]));
  try {
    const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeUserOpHash: H(0xa1) });
    check('…nine minutes old → not overdue (no offer)', (await sessions.readRevocationOverdue({ node: young.node, bundler: young.bundler }, record)) === false);
  } finally {
    young.stop();
  }
}

// ---------------------------------------------------------------------------
// 3. The refusals
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 3. the refusals (exact sentences, before any fee is quoted)');
/** Runs prepareDirectSessionRevoke in a fresh world after `setup`; returns the outcome and what the node was asked. */
async function attempt({ record = sessionRecord(), setup = () => undefined, over = {}, userops = [], reports = new Map(), mod = sessions } = {}) {
  const w = await world(userops, reports);
  try {
    setup(w);
    const out = await mod.prepareDirectSessionRevoke({ url: URL, record, trigger: 'lanes-full', checks: checksFor(w, over) }).then((v) => ({ v }), (e) => ({ e }));
    return { ...out, w, estimates: w.state.calls.filter((m) => m === 'eth_estimateGas').length, sent: w.state.sent.length };
  } finally {
    w.stop();
  }
}
const refusedWith = (r, reason, sentence) =>
  sessions.isDirectRevokeRefusedError(r.e) && r.e.reason === reason && r.e.message === sentence && r.estimates === 0 && r.sent === 0;
{
  const r = await attempt({
    record: sessionRecord({ localStatus: 'installing' }),
    setup: (w) => { w.state.installed = false; },
    userops: [userop(H(0x1111), { key: 0n, sequence: 5n, ageMs: 1 * MIN })],
  });
  check('RULE 6: the set-up still waiting (listed, young, its lane not moved past; not installed on chain) → refused, exact sentence, nothing quoted or sent',
    refusedWith(r, 'install-may-be-included', en['sessions.direct.refuse.installPending']), `${r.e?.reason} ${r.e?.message}`);
  const dropped = await attempt({
    record: sessionRecord({ localStatus: 'installing' }),
    setup: (w) => { w.state.installed = false; },
    userops: [userop(H(0x1111), { key: 0n, sequence: 5n, ageMs: 11 * MIN })],
  });
  check('RULE 6: the set-up most likely dropped (eleven minutes, the bundler no longer reports it, its place free) → still refused: it may still be included',
    refusedWith(dropped, 'install-may-be-included', en['sessions.direct.refuse.installPending']), dropped.e?.reason);
  const unlisted = await attempt({ record: sessionRecord({ localStatus: 'failed' }), setup: (w) => { w.state.installed = false; } });
  const noHash = await attempt({ record: sessionRecord({ localStatus: 'installing', installUserOpHash: null }), setup: (w) => { w.state.installed = false; } });
  check('RULE 6: a set-up this phone does not list, or a record naming none, and not installed on chain → refused (not known to be out of the way)',
    refusedWith(unlisted, 'install-may-be-included', en['sessions.direct.refuse.installPending']) &&
      refusedWith(noHash, 'install-may-be-included', en['sessions.direct.refuse.installPending']));
  const placeUsed = await attempt({
    record: sessionRecord({ localStatus: 'installing' }),
    setup: (w) => { w.state.lanes.set(0n, 6n); },
    userops: [userop(H(0x1111), { key: 0n, sequence: 5n, ageMs: 1 * MIN })],
  });
  check('…the set-up\'s place in the account\'s order used (lane moved past) and the permission installed on chain → not refused by rule 6 (ready)',
    placeUsed.v?.kind === 'ready', placeUsed.e?.message);
  const revokingActive = await attempt({ record: sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeUserOpHash: H(0xa1) }) });
  check('…a record that was installed and is now "revoking" (its set-up no longer listed), the permission still installed on chain → ready (the set-up was included)',
    revokingActive.v?.kind === 'ready', revokingActive.e?.message);
}
{
  const a = await attempt({ record: sessionRecord({ accountKind: 'kernel-7702' }) });
  const b = await attempt({ setup: (w) => { w.state.code = '0xef0100' + '11'.repeat(20); } });
  const c = await attempt({ over: { accountType: 'kernel-7702' } });
  check('EIP-7702: a record of an upgraded account, an account whose code is a delegation designator, a bundle of type kernel-7702 → refused, exact sentence',
    [a, b, c].every((r) => refusedWith(r, 'eip7702', en['sessions.direct.refuse.eip7702'])), [a, b, c].map((r) => r.e?.reason).join());
  const s = await attempt({ over: { accountType: 'simple' } });
  check('SimpleAccount network → refused, exact sentence', refusedWith(s, 'simple-account', en['sessions.direct.refuse.simple']));
  const nd = await attempt({ setup: (w) => { w.state.code = '0x'; } });
  check('not deployed (no code) → refused, exact sentence naming the account', refusedWith(nd, 'not-deployed', en['sessions.direct.refuse.notDeployed'].replace('{account}', sessionRecord().account)));
  const od = await attempt({ setup: (w) => { w.state.onChainOwner = OTHER; } });
  check('the owner on chain is another address → refused, exact sentence naming both',
    refusedWith(od, 'owner-differs', en['sessions.direct.refuse.ownerDiffers'].replace('{account}', sessionRecord().account).replace('{onChain}', ethers.getAddress(OTHER)).replace('{owner}', owner.address)), od.e?.message);
  const root = toHex(kernelValidatorId(OTHER));
  const nr = await attempt({ setup: (w) => { w.state.rootValidator = root; } });
  check('the root validator is not the ECDSA validator → refused, exact sentence naming it', refusedWith(nr, 'not-ecdsa-root', en['sessions.direct.refuse.notEcdsaRoot'].replace('{root}', root)), nr.e?.message);
  const ur = await attempt({ setup: (w) => { w.state.rootReadFails = true; } });
  check('the owner cannot be read (no Kernel answer) → refused, exact sentence with the engine\'s reason',
    refusedWith(ur, 'owner-unreadable', en['sessions.direct.refuse.ownerUnreadable'].replace('{reason}', 'rootValidator() did not return one word; is this a Kernel v3 account?')), ur.e?.message);
}
{
  const wo = await attempt({ over: { signer: { address: owner.address, watchOnly: true, multisig: false } } });
  const ms = await attempt({ over: { signer: { address: owner.address, watchOnly: false, multisig: true } } });
  check('a signer that cannot sign: watch-only (which is also how an off-line signer is held) or multisig → refused, exact sentence',
    refusedWith(wo, 'signer', en['sessions.direct.refuse.signer']) && refusedWith(ms, 'signer', en['sessions.direct.refuse.signer']));
  const oa = await attempt({ over: { signer: { address: ethers.getAddress(OTHER), watchOnly: false, multisig: false } } });
  check('another regular account than the one that granted it → refused, exact sentence', refusedWith(oa, 'other-account', en['sessions.direct.refuse.otherAccount'].replace('{owner}', owner.address)));
  const gone = await attempt({ setup: (w) => { w.state.installed = false; } });
  check('installed and read back, but the chain shows it removed → nothing to revoke, exact sentence', refusedWith(gone, 'nothing-to-revoke', en['sessions.direct.refuse.nothingToRevoke']));
  const unk = await attempt({ setup: (w) => { w.state.signer = OTHER; } });
  check('the state cannot be read consistently (another signer stored) → refused with the reason, exact sentence',
    sessions.isDirectRevokeRefusedError(unk.e) && unk.e.reason === 'status-unknown' && unk.e.message.startsWith(en['sessions.direct.refuse.statusUnknown'].split('{reason}')[0]) && unk.estimates === 0);
}

// ---------------------------------------------------------------------------
// 4. The fee
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 4. the fee, a balance too small for it, a failed simulation');
{
  const r = await attempt();
  // Fees: base fee 1 gwei × 2 + priority 1 gwei (NodeClient.suggestFees) = 3 gwei; gas = the node's estimate, unchanged.
  const q = r.v?.quote;
  check('ready: the expected fee is the estimate × the max fee per gas (250,000 × 3 gwei), the balance read, to the smart account, value 0, the revoking call',
    r.v?.kind === 'ready' && q.fee === 250_000n * 3n * GWEI && q.gasLimit === 250_000n && q.balance === 10n ** 18n && same(q.to, ACCOUNT) && q.amount === 0n &&
      toHex(q.data).toLowerCase() === sessions.directRevokeData(sessionRecord()) && q.simulation.ok && r.sent === 0, r.e?.message);
  check('…the facts for the confirm: the owner read from the chain, no earlier revocation listed', same(r.v?.facts.owner, owner.address) && r.v?.facts.earlierRevocation === null);
  const small = await attempt({ setup: (w) => { w.state.ownerBalance = 1000n; } });
  check('a balance smaller than the worst-case fee → "balance-too-small" with that fee and the balance, nothing to sign, nothing sent',
    small.v?.kind === 'balance-too-small' && small.v.fee === 250_000n * 3n * GWEI && small.v.balance === 1000n && small.sent === 0, small.e?.message);
  const sentence = en['sessions.direct.balanceTooSmall'].replace(/\{owner\}/g, owner.address).replace('{balance}', '0.000000000000001').replace('{fee}', '0.00075').replace(/\{symbol\}/g, 'ETH');
  check('…the sentence names the regular account, its balance, the fee and what to do (exact English)',
    sentence === `Your regular account ${owner.address} holds 0.000000000000001 ETH, which is less than the most this transaction may cost (0.00075 ETH). Send at least that much ETH to ${owner.address} first, then try again. Nothing was signed.`);
  const est = await attempt({ setup: (w) => { w.state.estimateRevert = 'Nope'; } });
  check('the estimate reverts → "simulation-failed" with the reason, nothing to sign', est.v?.kind === 'simulation-failed' && est.v.reason === 'execution reverted: Nope' && est.sent === 0, est.e?.message);
  const sim = await attempt({ setup: (w) => { w.state.callRevert = 'Later'; } });
  check('the estimate passes but the eth_call simulation reverts → "simulation-failed", nothing to sign', sim.v?.kind === 'simulation-failed' && /revert/i.test(sim.v.reason) && sim.sent === 0, sim.e?.message);
  const wrongChain = await attempt({ setup: (w) => { w.state.chainId = '0x1'; } });
  check('an endpoint on another chain → refused by the send path\'s own chain check, nothing sent', wrongChain.e && /expected 11155111/.test(wrongChain.e.message) && wrongChain.sent === 0, wrongChain.e?.message);
}

// ---------------------------------------------------------------------------
// 5. The whole path
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 5. the whole path against fakes: offer → quote → signed by the send path → accepted → included → read back → revoked');
{
  const w = await world();
  try {
    const st = memStore();
    const record = sessionRecord();
    await sessions.saveSessionRecord(record, st);
    const vaultId = sessions.sessionVaultId(record.chain, record.account, record.permissionId);
    const vault = fakeVault([vaultId]);
    let keyAtBroadcast = null;
    w.state.onBroadcast = () => { keyAtBroadcast = vault.map.has(vaultId); };
    const prepared = await sessions.prepareDirectSessionRevoke({ url: URL, record, trigger: 'lanes-full', checks: checksFor(w) });
    const keyAfterQuote = vault.map.has(vaultId);
    const out = await sessions.revokeSessionDirect({ prepared, store: st, vault, send: (quote) => send.sendEvm(URL, owner, quote, null) });
    const tx = w.state.sent[0];
    check('signed by the ordinary send path and broadcast once: to the smart account, value 0, the revoking call, from the regular account, chain 11155111, type 2, nonce from the node',
      w.state.sent.length === 1 && same(tx.to, ACCOUNT) && tx.value === 0n && tx.data.toLowerCase() === sessions.directRevokeData(record) &&
        same(tx.from, owner.address) && tx.chainId === 11155111n && tx.type === 2 && tx.nonce === 3 && tx.gasLimit === 250_000n);
    check('the key is still in the vault after the quote and at the broadcast; deleted once the node accepted it',
      keyAfterQuote === true && keyAtBroadcast === true && !vault.map.has(vaultId));
    const reg = pending.parseRegistry(w.store.map.get(pending.PENDING_TX_KEY)).records;
    check('the send path listed it under Pending on this phone (its record written before the broadcast)', reg.some((r) => r.kind === 'tx' && r.hash === tx.hash.toLowerCase() && same(r.to, ACCOUNT)));
    const stored = (await sessions.loadSessions(st)).records[0];
    check('the record: "revoking", key no longer held, the transaction hash in the new field, and the card says "being revoked" (exact English)',
      out.txHash === tx.hash && stored.localStatus === 'revoking' && stored.keyHeld === false && stored.revokeTxHash === tx.hash &&
        sessions.sessionLocalStatusText(stored) === en['sessions.direct.local.beingRevoked'] && sessions.pendingDirectRevocation(stored)?.txHash === tx.hash);
    const notYet = await errOf(sessions.finalizeSessionDirectRevoke(w.node, stored, st, { timeoutMs: 0, pollMs: 1 }));
    check('not included yet: finalize says so and the record stays "being revoked"', notYet !== null && (await sessions.loadSessions(st)).records[0].localStatus === 'revoking');
    // Included, but the read-back still shows the permission (an endpoint behind): not revoked yet.
    w.state.receipts.set(tx.hash.toLowerCase(), { blockNumber: '0x64', status: '0x1', transactionHash: tx.hash });
    const early = await sessions.finalizeSessionDirectRevoke(w.node, stored, st, { pollMs: 1, timeoutMs: 0 });
    check('included, but the permission still reads as installed → the record is NOT marked revoked', early.record.localStatus === 'revoking' && early.status.kind === 'active');
    w.state.installed = false;
    const done = await sessions.finalizeSessionDirectRevoke(w.node, stored, st, { pollMs: 1, timeoutMs: 0 });
    const final = (await sessions.loadSessions(st)).records[0];
    check('included with status 1 and read back as removed → "revoked", the hash kept, the card\'s line the usual "included and read back"',
      done.receipt.success === true && done.status.kind === 'revoked' && final.localStatus === 'revoked' && final.revokeTxHash === tx.hash &&
        sessions.sessionLocalStatusText(final) === en['sessions.local.revocationIncluded'] && sessions.pendingDirectRevocation(final) === null);
  } finally {
    w.stop();
  }
}
{
  // A refused broadcast: nothing deleted, nothing written.
  const w = await world();
  try {
    const st = memStore();
    const record = sessionRecord();
    await sessions.saveSessionRecord(record, st);
    const vaultId = sessions.sessionVaultId(record.chain, record.account, record.permissionId);
    const vault = fakeVault([vaultId]);
    const prepared = await sessions.prepareDirectSessionRevoke({ url: URL, record, trigger: 'no-bundler', checks: checksFor(w) });
    w.state.refuseBroadcast = 'nonce too low';
    const e = await errOf(sessions.revokeSessionDirect({ prepared, store: st, vault, send: (quote) => send.sendEvm(URL, owner, quote, null) }));
    const stored = (await sessions.loadSessions(st)).records[0];
    check('the node refuses the broadcast → the key is NOT deleted and the record is unchanged (no "being revoked", no hash)',
      e !== null && vault.map.has(vaultId) && stored.localStatus === 'installed' && stored.revokeTxHash === undefined && stored.keyHeld === true, e?.message);
  } finally {
    w.stop();
  }
}
{
  // Reverted on chain: stays "being revoked".
  const w = await world();
  try {
    const st = memStore();
    const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeTxHash: H(0xdd) });
    await sessions.saveSessionRecord(record, st);
    w.state.receipts.set(H(0xdd), { blockNumber: '0x64', status: '0x0' });
    w.state.installed = false;
    const out = await sessions.finalizeSessionDirectRevoke(w.node, record, st, { pollMs: 1, timeoutMs: 0 });
    check('included but reverted (status 0) → not marked revoked', out.receipt.success === false && (await sessions.loadSessions(st)).records[0].localStatus === 'revoking');
    // A speed-up from Activity (same nonce, recipient and call data) included instead of the original.
    const sp = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeTxHash: H(0xe1) });
    await sessions.saveSessionRecord(sp, st);
    const txRec = (hash, action, replaces = null) => ({
      kind: 'tx', chain: CHAIN, hash, nonce: '3', from: owner.address.toLowerCase(), to: ACCOUNT.toLowerCase(), value: '0',
      data: sessions.directRevokeData(sp), maxFeePerGas: '3000000000', maxPriorityFeePerGas: '1000000000', gasLimit: '250000', sentAt: Date.now(), action, replaces,
    });
    w.state.receipts.set(H(0xe2), { blockNumber: '0x65', status: '0x1' });
    // Run against `mod` from the record as saved above (revoking, its own hash 0xe1); a rejection is returned as `e`,
    // so that a module that does not follow the speed-up fails the named check below instead of ending the suite.
    const followSpeedUp = async (mod) => {
      await sessions.saveSessionRecord(sp, st);
      return mod.finalizeSessionDirectRevoke(w.node, sp, st, { pollMs: 1, timeoutMs: 0, pendingRecords: [txRec(H(0xe1), 'send'), txRec(H(0xe2), 'speed-up', H(0xe1))] })
        .then((v) => ({ v }), (e) => ({ e }));
    };
    const followed = (r) => r.v?.record.localStatus === 'revoked' && r.v.receipt.txHash === H(0xe2) && r.v.record.revokeTxHash === H(0xe2);
    const viaSpeedUp = await followSpeedUp(sessions);
    check('a speed-up of it from Activity (listed in the pending list) is included instead → followed, read back, revoked, its hash kept',
      followed(viaSpeedUp), viaSpeedUp.e?.message);
    const ownHashOnly = await followSpeedUp(await mutants.mutate('src/wallet/sessions.ts', [['waitForInclusion(node, hashes, {', 'waitForInclusion(node, hashes.slice(0, 1), {']]));
    check('MUTANT caught: only the record\'s own hash waited on (the replacement broadcast that carries the same revocation, the one included, not read) → not followed',
      !followed(ownHashOnly), ownHashOnly.e?.message ?? ownHashOnly.v?.record.localStatus);
  } finally {
    w.stop();
  }
}
{
  // Slice p33-15c: a node that answers a NULL receipt for an included transaction while still listing it with its
  // block (a public Sepolia node did so for transactions about 32,000 blocks old, p33-21c). The lookup alone never
  // makes the record revoked: the permission read back from the chain decides.
  console.log('\ncheck-direct-revoke: 5b. a null receipt for an included revoking transaction (p33-15c)');
  const TX = H(0xd5);
  const run = async ({ receipt = null, byHash, installed, wrap = null, pendingRecords = [], mod = sessions, opts = { pollMs: 1, timeoutMs: 0 }, fakeClock = false }) => {
    const w = await world();
    try {
      const st = memStore();
      const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeTxHash: TX });
      await sessions.saveSessionRecord(record, st);
      if (receipt) w.state.receipts.set(TX, receipt);
      if (byHash !== undefined) w.state.byHash.set(TX, byHash);
      w.state.installed = installed;
      const node = wrap ? wrap(w.node) : w.node;
      const call = () => mod.finalizeSessionDirectRevoke(node, record, st, { ...opts, pendingRecords });
      // With fakeClock the call runs under underFakeClock (setTimeout and Date faked), so its own defaults can be
      // seen in full: `pauses` and `elapsedMs` are the pauses it took and the fake time they lasted.
      const clocked = fakeClock ? await underFakeClock(call) : null;
      const out = clocked ? (clocked.error !== undefined ? { e: clocked.error } : { v: clocked.value }) : await call().then((v) => ({ v }), (e) => ({ e }));
      const stored = (await sessions.loadSessions(st)).records[0];
      return { ...out, stored, calls: w.state.calls, record, pauses: clocked?.pauses ?? null, elapsedMs: clocked?.elapsedMs ?? null };
    } finally {
      w.stop();
    }
  };
  const asked = (r, method) => r.calls.filter((m) => m === method).length;
  const a = await run({ receipt: { blockNumber: '0x64', status: '0x1' }, byHash: { blockNumber: '0x64' }, installed: false });
  check('5b: a receipt (status 1) and the permission read back as removed → "revoked" as before; the transaction lookup is not asked',
    a.v?.record.localStatus === 'revoked' && a.v.receipt.success === true && a.v.receipt.blockNumber === 100n && a.stored.localStatus === 'revoked' &&
      asked(a, 'eth_getTransactionByHash') === 0, a.e?.message);
  const b = await run({ byHash: { blockNumber: '0x64' }, installed: false });
  check('5b: a NULL receipt, the transaction listed in block 100, and the permission read back as removed → included with its success unknown, "revoked", the hash kept, the usual line',
    b.v?.record.localStatus === 'revoked' && b.v.receipt.success === null && b.v.receipt.blockNumber === 100n && b.v.receipt.txHash === TX &&
      b.v.status.kind === 'revoked' && b.stored.localStatus === 'revoked' && b.stored.revokeTxHash === TX &&
      sessions.sessionLocalStatusText(b.stored) === en['sessions.local.revocationIncluded'] && sessions.pendingDirectRevocation(b.stored) === null,
    b.e?.message);
  const c = await run({ byHash: { blockNumber: '0x64' }, installed: true });
  check('5b: a null receipt, the transaction in a block, but the permission STILL INSTALLED (a reverted revocation is included too) → NOT revoked: the record is left as it is, the outcome returned with success unknown',
    c.v?.record.localStatus === 'revoking' && c.v.receipt.success === null && c.v.status.kind === 'active' && c.stored.localStatus === 'revoking' &&
      c.stored.revokeTxHash === TX && sessions.pendingDirectRevocation(c.stored)?.txHash === TX, c.e?.message);
  const d = await run({ byHash: { blockNumber: null }, installed: false });
  check('5b: a null receipt and the transaction listed WITHOUT a block (still waiting) → not included yet, as before, even with the permission removed; the record unchanged',
    d.e?.message === 'The revoking transaction is not included yet.' && d.stored.localStatus === 'revoking', d.e?.message);
  const e = await run({ byHash: null, installed: false });
  check('5b: a null receipt and a null lookup (the node does not know it) → not included yet, as before; the record unchanged',
    e.e?.message === 'The revoking transaction is not included yet.' && e.stored.localStatus === 'revoking', e.e?.message);
  const failingLookup = (node) => async (method, params) => {
    if (method === 'eth_getTransactionByHash') throw new Error('fake: lookup timed out');
    return node(method, params);
  };
  const f = await run({ byHash: { blockNumber: '0x64' }, installed: false, wrap: failingLookup });
  check('5b: a null receipt and a lookup that FAILS → the failure is thrown (not "not included yet", not revoked); the record unchanged',
    f.e?.message === 'fake: lookup timed out' && f.stored.localStatus === 'revoking', f.e?.message);
  const failingReceipt = (node) => async (method, params) => {
    if (method === 'eth_getTransactionReceipt') throw new Error('fake: receipt timed out');
    return node(method, params);
  };
  const g = await run({ byHash: { blockNumber: '0x64' }, installed: false, wrap: failingReceipt });
  check('5b: a receipt read that FAILS → thrown as before, the lookup not asked in its place; the record unchanged',
    g.e?.message === 'fake: receipt timed out' && asked(g, 'eth_getTransactionByHash') === 0 && g.stored.localStatus === 'revoking', g.e?.message);
  // A speed-up from Activity, its receipt null but listed in a block; the original unknown to the node.
  const txRec = (hash, action, replaces = null) => ({
    kind: 'tx', chain: CHAIN, hash, nonce: '3', from: owner.address.toLowerCase(), to: ACCOUNT.toLowerCase(), value: '0',
    data: sessions.directRevokeData(sessionRecord()), maxFeePerGas: '3000000000', maxPriorityFeePerGas: '1000000000', gasLimit: '250000', sentAt: Date.now(), action, replaces,
  });
  const speedUp = H(0xd6);
  const listSpeedUp = (node) => async (method, params) => {
    if (method === 'eth_getTransactionByHash' && same(params[0], speedUp)) return { blockNumber: '0x63' };
    return node(method, params);
  };
  const h = await run({ byHash: null, installed: false, wrap: listSpeedUp, pendingRecords: [txRec(TX, 'send'), txRec(speedUp, 'speed-up', TX)] });
  check('5b: a speed-up of it, its receipt null but listed in block 99, the permission removed → followed: "revoked" with the speed-up\'s hash',
    h.v?.record.localStatus === 'revoked' && h.v.receipt.txHash === speedUp && h.v.receipt.success === null && h.v.receipt.blockNumber === 99n && h.stored.revokeTxHash === speedUp,
    h.e?.message);
  // The permission's state as of the including block decides, as after a successful receipt (readAtInclusionBlock).
  const pinnedReads = [];
  const recordPinned = (node) => async (method, params) => {
    if (method === 'eth_call') pinnedReads.push(params[1]);
    return node(method, params);
  };
  const i = await run({ byHash: { blockNumber: '0x64' }, installed: false, wrap: recordPinned });
  check('5b: with success unknown the permission is read as of the including block (eth_call at 0x64), as after a successful receipt',
    i.v?.record.localStatus === 'revoked' && pinnedReads.length > 0 && pinnedReads.every((tag) => tag === '0x64'), JSON.stringify(pinnedReads));
  // The same case against a copy of sessions.ts whose inclusion rule (src/wallet/inclusion.ts) is broken back to
  // "a null receipt means not included": the copy must fail it, so the case above depends on the shared rule.
  const ruleCopies = inclusionMutants({ root: APP_ROOT, tag: 'direct-revoke-inclusion' });
  const brokenRule = await ruleCopies.rule(NULL_MEANS_PENDING);
  const brokenSessions = await ruleCopies.callerWith('src/wallet/sessions.ts', brokenRule.url);
  const bm = await run({ byHash: { blockNumber: '0x64' }, installed: false, mod: brokenSessions });
  check('5b: MUTANT caught: with the inclusion rule broken back to "a null receipt means not included", the listed revocation reads as not included yet and the record is not revoked',
    bm.e?.message === 'The revoking transaction is not included yet.' && bm.stored.localStatus === 'revoking', bm.e?.message ?? bm.v?.record.localStatus);

  // What finalizeSessionDirectRevoke asks of the wait (its options to waitForInclusion), each shown by behaviour on a
  // fake clock (its own two-minute default then runs in no real time), and each with a copy of sessions.ts that
  // passes another value and fails the check named for it.
  const NOT_YET = 'The revoking transaction is not included yet.';
  const receiptReads = (r) => asked(r, 'eth_getTransactionReceipt');
  const REVOKE_WAIT = {
    async 'finalize (options): a null receipt and the transaction listed in block 100 → answered after the first round of reads (one receipt read, one lookup, no pause), not after the whole wait'(mod) {
      const r = await run({ byHash: { blockNumber: '0x64' }, installed: false, mod, opts: {}, fakeClock: true });
      return r.v?.record.localStatus === 'revoked' && r.v.receipt.success === null && r.pauses === 0 && receiptReads(r) === 1 && asked(r, 'eth_getTransactionByHash') === 1;
    },
    async 'finalize (options): a FAILED lookup after a null receipt is thrown at once (no pause), not read as "not included yet"'(mod) {
      const r = await run({ byHash: { blockNumber: '0x64' }, installed: false, wrap: failingLookup, mod, opts: {}, fakeClock: true });
      return r.e?.message === 'fake: lookup timed out' && r.pauses === 0;
    },
    async 'finalize (options): a FAILED receipt read is thrown at once (no pause)'(mod) {
      const r = await run({ byHash: { blockNumber: '0x64' }, installed: false, wrap: failingReceipt, mod, opts: {}, fakeClock: true });
      return r.e?.message === 'fake: receipt timed out' && r.pauses === 0;
    },
    async 'finalize (options): its defaults are two minutes, one read every three seconds (never shown: 41 receipt reads, 40 pauses, 120 s, then "not included yet")'(mod) {
      const r = await run({ byHash: null, installed: false, mod, opts: {}, fakeClock: true });
      return r.e?.message === NOT_YET && r.pauses === 40 && r.elapsedMs === 120_000 && receiptReads(r) === 41;
    },
    async 'finalize (options): the caller\'s timeoutMs and pollMs are used (8 s, 2 s apart: 5 receipt reads, 4 pauses, then "not included yet")'(mod) {
      const r = await run({ byHash: null, installed: false, mod, opts: { timeoutMs: 8_000, pollMs: 2_000 }, fakeClock: true });
      return r.e?.message === NOT_YET && r.pauses === 4 && receiptReads(r) === 5;
    },
  };
  for (const [name, rule] of Object.entries(REVOKE_WAIT)) check(name, await rule(sessions));
  const REVOKE_WAIT_MUTANTS = [
    ['an inclusion without a receipt waited on to the end (withoutReceipt \'wait-for-receipt\')', [["withoutReceipt: 'return',", "withoutReceipt: 'wait-for-receipt',"]], 'finalize (options): a null receipt and the transaction listed'],
    ['a failed lookup read as "not seen" (readErrors \'lookup-retry\')', [["readErrors: 'throw',", "readErrors: 'lookup-retry',"]], 'finalize (options): a FAILED lookup'],
    ['every failed read read as "not seen" (readErrors \'retry\')', [["readErrors: 'throw',", "readErrors: 'retry',"]], 'finalize (options): a FAILED receipt read'],
    ['a default of one minute', [['timeoutMs: options.timeoutMs ?? 120_000,', 'timeoutMs: options.timeoutMs ?? 60_000,']], 'finalize (options): its defaults'],
    ['a default pause of four seconds', [['timeoutMs: options.timeoutMs ?? 120_000,\n    pollMs: options.pollMs ?? 3_000,', 'timeoutMs: options.timeoutMs ?? 120_000,\n    pollMs: options.pollMs ?? 4_000,']], 'finalize (options): its defaults'],
    ['the caller\'s timeoutMs ignored', [['timeoutMs: options.timeoutMs ?? 120_000,', 'timeoutMs: 120_000,']], 'finalize (options): the caller\'s timeoutMs'],
    ['the caller\'s pollMs ignored', [['timeoutMs: options.timeoutMs ?? 120_000,\n    pollMs: options.pollMs ?? 3_000,', 'timeoutMs: options.timeoutMs ?? 120_000,\n    pollMs: 3_000,']], 'finalize (options): the caller\'s timeoutMs'],
  ];
  for (const [label, pairs, prefix] of REVOKE_WAIT_MUTANTS) {
    const mod = await ruleCopies.loader.mutate('src/wallet/sessions.ts', pairs);
    const [name, rule] = Object.entries(REVOKE_WAIT).find(([n]) => n.startsWith(prefix));
    check(`MUTANT caught: ${label}, by "${name}"`, !(await rule(mod)));
  }
}
{
  // The read back as of the including block waits for a node that is behind that block, but never past the
  // deadline the caller gave finalizeSessionDirectRevoke (timeoutMs); without that, the read's own default of
  // 30 seconds applied on top of it.
  console.log('\ncheck-direct-revoke: 5c. a node behind the including block does not hold the call past its own deadline');
  const DEADLINE_MS = 200;
  const TX = H(0xd7);
  // The fake node's head is block 100; the receipt puts the transaction in block 101, which it never reaches
  // until `release` is called.
  const setUp = async () => {
    const w = await world();
    const st = memStore();
    const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeTxHash: TX });
    await sessions.saveSessionRecord(record, st);
    w.state.receipts.set(TX, { blockNumber: '0x65', status: '0x1' });
    w.state.installed = false;
    const tags = [];
    const node = async (method, params) => {
      if (method === 'eth_call') tags.push(params[1]);
      return w.node(method, params);
    };
    return { w, st, record, tags, node, release: () => { w.state.blockNumber = 101n; } };
  };
  const finalizeWith = (mod, s) => mod.finalizeSessionDirectRevoke(s.node, s.record, s.st, { pollMs: 5, timeoutMs: DEADLINE_MS });
  {
    const s = await setUp();
    try {
      const t0 = Date.now();
      const out = await finalizeWith(sessions, s).then((v) => ({ v }), (e) => ({ e }));
      const ms = Date.now() - t0;
      const polls = s.w.state.calls.filter((m) => m === 'eth_blockNumber').length;
      check(`5c: timeoutMs ${DEADLINE_MS} and the node stays at block 100 → the call returns within its own deadline (well under the read's default of 30 s), after waiting for the block (several polls), reading at "latest" in the end`,
        ms < DEADLINE_MS + 4000 && polls >= 2 && s.tags.length > 0 && s.tags.every((tag) => tag === 'latest') && out.v?.record.localStatus === 'revoked',
        `${ms} ms, ${polls} polls, ${JSON.stringify(s.tags)} ${out.e?.message ?? ''}`);
    } finally {
      s.w.stop();
    }
  }
  {
    // The mutant drops the deadline passed to the read. It is caught when it is still waiting well after the
    // deadline; the node then reaches the block, so the mutant's wait ends at its next poll instead of 30 s later.
    const m = await sessionsMutant([['          notAfter: deadline,\n', '']]);
    const s = await setUp();
    try {
      const call = finalizeWith(m, s).then(() => 'returned', () => 'returned');
      const first = await Promise.race([call, new Promise((r) => setTimeout(() => r('still waiting'), DEADLINE_MS + 5000))]);
      s.release();
      await call;
      check('MT1 caught: without the deadline passed on, the call is still waiting for the node more than 5 s after its own deadline', first === 'still waiting', first);
    } finally {
      s.w.stop();
    }
  }
}

// ---------------------------------------------------------------------------
// 6. Dropped, and waiting
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 6. a dropped transaction leaves the session revocable; a waiting one is not sent twice');
{
  const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeTxHash: H(0xdd) });
  const waiting = await attempt({ record, setup: (w) => { w.state.byHash.set(H(0xdd), { blockNumber: null }); } });
  check('the earlier revoking transaction is still waiting at the node → refused (a second one would only wait behind it), exact sentence',
    refusedWith(waiting, 'earlier-transaction-waiting', en['sessions.direct.refuse.earlierTransaction'].replace('{hash}', short(H(0xdd)))), waiting.e?.message);
  const listedOnly = await attempt({
    record: sessionRecord(),
    setup: (w) => { w.state.byHash.set(H(0xde), { blockNumber: null }); },
    over: { pendingRecords: [{ kind: 'tx', chain: CHAIN, hash: H(0xde), nonce: '2', from: owner.address.toLowerCase(), to: ACCOUNT.toLowerCase(), value: '0', data: sessions.directRevokeData(sessionRecord()), maxFeePerGas: '1', maxPriorityFeePerGas: '1', gasLimit: '1', sentAt: 1, action: 'send', replaces: null }] },
  });
  check('…also when only the pending list knows it (an earlier attempt whose answer never came, recorded before its broadcast)',
    refusedWith(listedOnly, 'earlier-transaction-waiting', en['sessions.direct.refuse.earlierTransaction'].replace('{hash}', short(H(0xde)))));
  const dropped = await attempt({ record });
  check('the node no longer knows it (dropped) and the permission is still installed → the record still says "being revoked" and it can be revoked again (ready)',
    dropped.v?.kind === 'ready' && sessions.sessionLocalStatusText(record) === en['sessions.direct.local.beingRevoked'], dropped.e?.message);
}

// ---------------------------------------------------------------------------
// 7. The bundler's revocation left alone
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 7. a revocation still waiting at the bundler is left alone');
{
  const w = await world([userop(H(0xa1), { key: 1n, sequence: 0n, ageMs: 11 * MIN })], new Map([[H(0xa1), true]]));
  try {
    const st = memStore();
    const record = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeUserOpHash: H(0xa1) });
    await sessions.saveSessionRecord(record, st);
    const prepared = await sessions.prepareDirectSessionRevoke({ url: URL, record, trigger: 'revocation-overdue', checks: checksFor(w) });
    check('the confirm names the earlier revocation, still listed, left alone and unable to undo this one (exact English)',
      prepared.kind === 'ready' && prepared.facts.earlierRevocation === H(0xa1) &&
        sessions.directRevokeEarlierNotice(prepared.facts) === en['sessions.direct.earlierRevocation'].replace('{hash}', short(H(0xa1))));
    check('…and the card\'s reason for the offer says it waited more than ten minutes (exact English)',
      sessions.directRevokeTriggerSentence('revocation-overdue', record) === en['sessions.direct.why.overdue'].replace('{hash}', short(H(0xa1))));
    const out = await sessions.revokeSessionDirect({ prepared, store: st, vault: null, send: (quote) => send.sendEvm(URL, owner, quote, null) });
    const ops = pending.parseRegistry(w.store.map.get(pending.PENDING_TX_KEY)).records.filter((r) => r.kind === 'userop');
    check('after the transaction: the bundler revocation\'s hash kept on the record, its pending record untouched, the bundler path still waits on it',
      out.record.revokeUserOpHash === H(0xa1) && ops.length === 1 && ops[0].userOpHash === H(0xa1) &&
        sessions.pendingSessionOperation(out.record)?.userOpHash === H(0xa1) && sessions.pendingDirectRevocation(out.record)?.txHash === out.txHash);
  } finally {
    w.stop();
  }
  const fresh = await attempt({ record: sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeUserOpHash: H(0xa1) }), userops: [userop(H(0xa1), { key: 1n, sequence: 0n })], setup: (w) => { w.state.lanes.set(1n, 1n); } });
  check('…an earlier revocation whose place was used (moved past) is not named', fresh.v?.kind === 'ready' && fresh.v.facts.earlierRevocation === null, fresh.e?.message);
}

// ---------------------------------------------------------------------------
// 8. Older records, the store, the records backup
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 8. records stored before this slice, the store round trip, the records backup');
{
  const st = memStore();
  const old = sessionRecord({ localStatus: 'revoking', keyHeld: false, revokeUserOpHash: H(0xa1) });
  const key = sessions.sessionRecordKey(old.chain, old.account, old.permissionId);
  st.map.set('shiba-wallet.sessions.v1', JSON.stringify({ version: 1, records: { [key]: old } }));
  const load = await sessions.loadSessions(st);
  const r = load.records[0];
  check('a record stored before this slice (no revokeTxHash) still parses, unchanged, with no new field added',
    load.corrupt === false && load.records.length === 1 && !('revokeTxHash' in r) && JSON.stringify(r) === JSON.stringify({ ...old, permissionId: old.permissionId.toLowerCase() }));
  check('…and behaves as before: the bundler path\'s line, its pending operation, no direct revocation pending',
    sessions.sessionLocalStatusText(r) === en['sessions.local.revocationSent'] && sessions.pendingSessionOperation(r)?.userOpHash === H(0xa1) && sessions.pendingDirectRevocation(r) === null);
  const withHash = { ...old, revokeTxHash: H(0xdd) };
  const withNull = { ...old, revokeTxHash: null };
  const bad = { ...old, permissionId: '0x0000beef', revokeTxHash: '0x1234' };
  st.map.set('shiba-wallet.sessions.v1', JSON.stringify({ version: 1, records: {
    [key]: withHash,
    [sessions.sessionRecordKey(old.chain, old.account, '0x0000aaaa')]: { ...withNull, permissionId: '0x0000aaaa' },
    [sessions.sessionRecordKey(old.chain, old.account, '0x0000beef')]: bad,
  } }));
  const mixed = await sessions.loadSessions(st);
  const byPid = (pid) => mixed.records.find((x) => x.permissionId === pid);
  check('a stored hash is revived; null is accepted (as absent); a malformed one drops that record as unreadable',
    byPid(PID)?.revokeTxHash === H(0xdd) && byPid('0x0000aaaa') !== undefined && !('revokeTxHash' in byPid('0x0000aaaa')) && byPid('0x0000beef') === undefined && mixed.corrupt === true);
  const st2 = memStore();
  await sessions.saveSessionRecord(withHash, st2);
  const back = (await sessions.loadSessions(st2)).records[0];
  const want = { ...withHash, permissionId: withHash.permissionId.toLowerCase() };
  const diff = [...new Set([...Object.keys(want), ...Object.keys(back ?? {})])].filter((k) => JSON.stringify(want[k]) !== JSON.stringify(back?.[k]));
  check('store round trip: saved with the hash, loaded with the same hash and every other field', back?.revokeTxHash === H(0xdd) && diff.length === 0, diff.join(', '));
  const backupSrc = readFileSync(join(APP_ROOT, 'src/wallet/records-backup.ts'), 'utf8');
  const backupCheck = readFileSync(join(APP_ROOT, 'scripts/check-records-backup.mjs'), 'utf8');
  check('the records backup carries no session records (no backup round trip exists to keep): records-backup.ts names no sessions key, and check-records-backup.mjs refuses a sessions document',
    !/STORE_KEYS\.sessions\b/.test(backupSrc) && !backupSrc.includes('shiba-wallet.sessions.v1') &&
      backupCheck.includes("['a document under a wallet key that is not a record kind (session keys)', { ...good, documents: { 'shiba-wallet.sessions.v1': '{}' } }],"));
}

// ---------------------------------------------------------------------------
// 9. The exact English
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 9. the exact English of every new line');
const WANT = {
  'sessions.direct.local.beingRevoked': 'Being revoked: a transaction from your regular account carries the revocation. The network endpoint accepted it and it is waiting to be included. The permission counts as revoked once the transaction is included and the permission reads back as removed.',
  'sessions.direct.row.txHash': 'Revocation transaction hash',
  'sessions.direct.offer': 'Revoke with a transaction from your regular account',
  'sessions.direct.why.lanesFull': 'Four operations from this account are already waiting, so the revocation cannot be sent through the bundler now. Your regular account can send the same revocation as an ordinary transaction instead, without a bundler.',
  'sessions.direct.why.overdue': 'This permission’s revocation, {hash}, has waited at the bundler for more than 10 minutes without being included. Your regular account can send the same revocation as an ordinary transaction instead, without a bundler.',
  'sessions.direct.why.unreachable': 'The bundler did not answer, so the revocation could not be prepared through it. Your regular account can send the same revocation as an ordinary transaction instead, without a bundler.',
  'sessions.direct.why.noBundler': 'No bundler is set for this network, so the revocation cannot be sent through one. Your regular account can send the same revocation as an ordinary transaction instead, without a bundler.',
  'sessions.direct.what': 'An ordinary transaction from your regular account {owner} to your smart account {account}, carrying the same revoking call as the bundler would (uninstallValidation for this permission). It does not go through a bundler: the network endpoint receives it directly.',
  'sessions.direct.row.from': 'From (your regular account, the smart account’s owner)',
  'sessions.direct.row.to': 'To (your smart account)',
  'sessions.direct.payer': 'Paid by your regular account from its own balance, not by the smart account and not by a paymaster. The actual fee is usually lower.',
  'sessions.direct.balance': 'Your regular account holds {balance} {symbol}.',
  'sessions.direct.effect': 'What it does: once this transaction is included, the session key can no longer sign for your smart account. What it does not do: operations the key already had included are not undone, and until this transaction is included the key still works.',
  'sessions.direct.key.held': 'The session key is deleted from this phone as soon as the network endpoint accepts the transaction.',
  'sessions.direct.key.notHeld': 'This phone does not hold the session key. Whoever holds a copy of it can use it until this transaction is included.',
  'sessions.direct.earlierRevocation': 'The earlier revocation sent to the bundler, {hash}, is still listed under Pending on this phone in Activity. It is left alone. If it is included later, it cannot undo this revocation.',
  'sessions.direct.balanceTooSmall': 'Your regular account {owner} holds {balance} {symbol}, which is less than the most this transaction may cost ({fee} {symbol}). Send at least that much {symbol} to {owner} first, then try again. Nothing was signed.',
  'sessions.direct.simulationFailed': 'The network’s trial run of this transaction failed ({reason}), so it is not offered for signing. Nothing was signed.',
  'sessions.direct.button': 'Sign and send the transaction',
  'sessions.direct.prompt': 'Approve revoking with a transaction from your regular account',
  'sessions.direct.sentTitle': 'Revocation transaction sent',
  'sessions.direct.sent': 'The network endpoint accepted transaction {hash}. The card says “being revoked” until the transaction is included and the permission reads back as removed.',
  'sessions.direct.refusedTitle': 'Revoking with a transaction is not offered',
  'sessions.direct.refuse.signer': 'Only your regular account can send this transaction, signed with its key on this phone. A watch-only account, an off-line signer and a multi-signature account cannot. Switch to the regular account that owns this smart account. Nothing was signed.',
  'sessions.direct.refuse.otherAccount': 'This permission was granted by {owner}. Only that regular account can send this transaction, so switch to it first. Nothing was signed.',
  'sessions.direct.refuse.eip7702': 'This permission is on an account upgraded with EIP-7702. Revoking with a direct transaction is offered only for a deployed Kernel v3.3 smart account. Nothing was signed.',
  'sessions.direct.refuse.simple': 'This network’s smart-account type is SimpleAccount. Revoking with a direct transaction is offered only for a deployed Kernel v3.3 smart account. Nothing was signed.',
  'sessions.direct.refuse.notDeployed': 'The smart account {account} has no code on this network, so there is nothing to call. Nothing was signed.',
  'sessions.direct.refuse.ownerUnreadable': 'The smart account’s owner could not be read from the chain ({reason}), so the transaction is not offered. Nothing was signed.',
  'sessions.direct.refuse.ownerDiffers': 'The chain says the smart account {account} is owned by {onChain}, not by your regular account {owner}. Only the owner can revoke this way, so the transaction is not offered. Nothing was signed.',
  'sessions.direct.refuse.notEcdsaRoot': 'The smart account’s main signer is no longer the regular account’s key (its root validator is {root}), so the account would refuse this transaction. Nothing was signed.',
  'sessions.direct.refuse.installPending': 'This permission’s set-up has not been included yet, and it still may be. A revocation sent as a direct transaction could be included before it and find nothing to remove, and the set-up could then still take effect. Wait until the set-up is included (Activity lists it under Pending on this phone), then revoke. Nothing was signed.',
  'sessions.direct.refuse.nothingToRevoke': 'The chain shows this permission is not installed, so there is nothing to revoke. Nothing was signed.',
  'sessions.direct.refuse.statusUnknown': 'This permission’s state could not be read from the chain ({reason}), so the transaction is not offered. Nothing was signed.',
  'sessions.direct.refuse.earlierTransaction': 'An earlier revoking transaction from your regular account, {hash}, is still waiting to be included. A second one would only wait behind it. Speed it up or cancel it from Activity (Pending on this phone). Nothing was signed.',
  'sessions.direct.noBundler.heading': 'Permissions this account granted on this network',
  'sessions.direct.noBundler.hint': 'Without a bundler, the only thing offered here is revoking a permission with an ordinary transaction from your regular account.',
};
{
  const ids = Object.keys(WANT);
  const wrong = ids.filter((id) => en[id] !== WANT[id]);
  check(`the ${ids.length} new English lines are the string table's, word for word`, wrong.length === 0, wrong.join(', '));
  check('…the slice\'s block in en.ts holds exactly these ids', (() => {
    const src = readFileSync(join(APP_ROOT, 'src/i18n/en.ts'), 'utf8');
    const b = src.indexOf('// ---- BEGIN phase 31 item 3, slice p31-3b:');
    const e = src.indexOf('// ---- END phase 31 item 3, slice p31-3b ----');
    const inBlock = [...src.slice(b, e).matchAll(/^\s+'([a-zA-Z0-9.]+)':/gm)].map((m) => m[1]);
    return b > 0 && e > b && inBlock.length === ids.length && inBlock.every((id) => ids.includes(id));
  })());
  check('…the regular account is called "your regular account" and the smart account "your smart account"; no line says "nonce" or "lane"',
    !ids.some((id) => /nonce|\blane\b/i.test(WANT[id])) && WANT['sessions.direct.what'].includes('your regular account {owner}') && WANT['sessions.direct.what'].includes('your smart account {account}'));
}

// ---------------------------------------------------------------------------
// 10. The Sessions screen's wiring
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 10. where it is wired (source)');
{
  const screen = readFileSync(join(APP_ROOT, 'src/screens/SessionsScreen.tsx'), 'utf8');
  const dca = readFileSync(join(APP_ROOT, 'src/screens/DcaViews.tsx'), 'utf8');
  const sess = readFileSync(join(APP_ROOT, 'src/wallet/sessions.ts'), 'utf8');
  const section = sess.slice(sess.indexOf('// Revocation by the owner\'s direct transaction (phase 31 item 3, slice p31-3b)'), sess.indexOf('export async function forgetSession('));
  check('an offer is set in three places only: a failed revocation quote (directRevokeTriggerOfQuoteError), an overdue revocation (readRevocationOverdue), and the no-bundler list',
    (screen.match(/setDirectOffers\(/g) ?? []).length === 3 &&
      screen.includes('const trigger = directRevokeTriggerOfQuoteError(e, { bundlerConfigured: config.bundlerUrl !== null });') &&
      screen.includes("if (overdue) setDirectOffers((prev) => (prev[key] ? prev : { ...prev, [key]: 'revocation-overdue' }));") &&
      screen.includes("setDirectOffers((prev) => (prev[key] ? prev : { ...prev, [key]: 'no-bundler' }));"));
  check('the offer shows on every card kind (sessions, subscriptions, recurring payments, recurring swaps, the no-bundler list) and only while the permission reads as active',
    (screen.match(/\{directOffer\(r, status\)\}/g) ?? []).length === 4 && screen.includes('directRevoke={directOffer(r, statuses[key])}') &&
      dca.includes('{props.directRevoke ?? null}') && screen.includes("if (!trigger || status === undefined || status === 'loading' || status.kind !== 'active') return null;"));
  check('the revocation quote marks the bundler\'s errors (bundlerUrl), so "the bundler did not answer" can be told apart', screen.includes('bundlerUrl: config.bundlerUrl,'));
  check('the confirm is the revoke confirm\'s phase, its sign button only for a ready quote, the device prompt before anything is signed',
    screen.includes("if ((phase === 'revoke-confirm' || phase === 'sending') && directTarget) {") &&
      screen.includes("{d.kind === 'ready' ? (\n              <Button title={t('sessions.direct.button')}") &&
      screen.indexOf("const auth = await requireLocalAuth(t('sessions.direct.prompt'));") < screen.indexOf('const { record, txHash } = await revokeSessionDirect({') &&
      screen.indexOf("const auth = await requireLocalAuth(t('sessions.direct.prompt'));") > 0);
  check('signed and broadcast only through the ordinary send path (signWith → sendEvm), on the endpoint it was quoted on',
    screen.includes('send: (quote) => signWith(EVM_CHAIN_ID, target.record.owner, (signer) => sendEvm(target.url, signer, quote, evmChain.explorerTxBase)),') &&
      screen.includes('const changed = quoteEndpointChange(target.url, currentUrl);') &&
      !/signEip1559|eth_sendRawTransaction|sendRawTransaction/.test(section) && section.includes('quote = await prepareEvmSend(url, record.owner, record.account, 0n, call.data, record.chain);'));
  check('revoking stays an undo path: the slice adds no readiness gate (session keys are test-network only for granting and using, not for revoking)',
    !section.includes('assertFeatureAllowed') && !section.includes('readinessGate'));
  check('a second tap on "Sign and send" starts nothing: the handler returns at once while an earlier tap is still being handled (a ref set before the first await and cleared when the handler returns)',
    screen.includes("if (!target || target.kind !== 'ready' || directBusy || directSending.current) return;\n    directSending.current = true;\n    try {\n      await sendDirect(target);\n    } finally {\n      directSending.current = false;\n    }") &&
      screen.includes('const directSending = useRef(false);') &&
      (screen.match(/sendDirect\(/g) ?? []).length === 1 && (screen.match(/onDirectSend\(\)/g) ?? []).length === 1);
  check('the bundler path\'s wiring is unchanged (check-lanes.mjs 8c pins it): five onRevokeQuote(r, one prepareSessionRevoke(, no "revocation: true" in the screen',
    (screen.match(/onRevokeQuote\(r/g) ?? []).length === 5 && (screen.match(/prepareSessionRevoke\(/g) ?? []).length === 1 && !screen.includes('revocation: true'));
}

// ---------------------------------------------------------------------------
// 11. Mutants
// ---------------------------------------------------------------------------
console.log('\ncheck-direct-revoke: 11. mutants');
const RULE6 = `  if (!installCanNoLongerBeIncluded(record, status, stateOf(record.installUserOpHash))) {
    refuse('install-may-be-included', t('sessions.direct.refuse.installPending'));
  }`;
const ACTIVE_ONLY = `  if (status.kind !== 'active') refuse('nothing-to-revoke', t('sessions.direct.refuse.nothingToRevoke'));`;
const installWaiting = (mod) => attempt({
  mod,
  record: sessionRecord({ localStatus: 'installing' }),
  setup: (w) => { w.state.installed = false; },
  userops: [userop(H(0x1111), { key: 0n, sequence: 5n, ageMs: 1 * MIN })],
});
{
  const m = await sessionsMutant([[RULE6, '']]);
  const r = await installWaiting(m);
  check('MD1 caught: without rule 6 the waiting set-up is no longer refused with its own sentence (the "RULE 6" check fails)',
    !(r.e?.reason === 'install-may-be-included' && r.e?.message === en['sessions.direct.refuse.installPending']), r.e?.reason);
}
{
  const m = await sessionsMutant([[RULE6, ''], [ACTIVE_ONLY, '']]);
  const r = await installWaiting(m);
  check('MD2 caught: without rule 6 (and the "nothing to revoke" check after it) a revocation is prepared for signing while the set-up still waits — the hazard rule 6 exists for',
    r.v?.kind === 'ready', r.e?.message);
}
{
  const m = await sessionsMutant([['  if (!same(ownerState.owner, checks.signer.address)) {', '  if (false) {']]);
  const r = await attempt({ mod: m, setup: (w) => { w.state.onChainOwner = OTHER; } });
  check('MO1 caught: without the owner check a smart account owned by another address gets a transaction ready to sign (the "owner on chain" check fails)', r.v?.kind === 'ready', r.e?.message);
}
{
  const m = await sessionsMutant([["  if (!ownerState.ecdsaRoot) refuse('not-ecdsa-root',", "  if (false) refuse('not-ecdsa-root',"]]);
  const r = await attempt({ mod: m, setup: (w) => { w.state.rootValidator = toHex(kernelValidatorId(OTHER)); } });
  check('MO2 caught: without the root-validator check a transaction is readied for an account whose main signer is no longer the owner key', r.v?.kind === 'ready', r.e?.message);
}
{
  const m = await sessionsMutant([["  if (record.localStatus === 'installed') return true;\n  if (status.kind === 'active') return true;\n  return installState !== null && !revocationMustFollow(installState);",
    "  if (record.localStatus === 'installed') return true;\n  if (status.kind === 'active') return true;\n  return installState !== null;"]]);
  const r = await installWaiting(m);
  check('MD3 caught: a set-up whose pending record says it is still waiting counted as out of the way → rule 6\'s sentence is lost (the "RULE 6" check fails)',
    r.e?.reason !== 'install-may-be-included', r.e?.reason);
}

// ---------------------------------------------------------------------------
// Fixtures for section 2's end-to-end runs through aa.ts (the fake chain of check-lanes.mjs, trimmed): a node and a
// bundler for a SimpleAccount-shaped account labelled as Kernel v3.3, which changes nothing checked here.
// ---------------------------------------------------------------------------
function lanesChain() {
  const state = { sequence: 7n, lanes: new Map(), balance: 10n ** 18n, deployed: false, sent: [], calls: [], store: null };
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
      if (same(address, LANES_SENDER) && state.deployed) return '0x6003';
      return '0x';
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, FACTORY) && data.startsWith(sel('accountImplementation()'))) return pad32(IMPL);
      if (same(to, FACTORY) && data.startsWith(sel('getAddress(address,uint256)'))) return pad32(LANES_SENDER);
      if (same(to, IMPL) && data.startsWith(sel('entryPoint()'))) return pad32(ENTRYPOINT_V07);
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('getNonce(address,uint192)'))) {
        const key = BigInt('0x' + data.slice(10 + 64, 10 + 128));
        const sequence = key === 0n ? state.sequence : state.lanes.get(key) ?? 0n;
        return '0x' + ((key << 64n) | sequence).toString(16).padStart(2, '0');
      }
      if (same(to, ENTRYPOINT_V07) && data.startsWith(sel('balanceOf(address)'))) return word(0);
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
      const text = state.store?.map.get(pending.PENDING_TX_KEY);
      const mine = text ? pending.parseRegistry(text).records.find((r) => r.kind === 'userop' && r.nonce === nonce) : null;
      return mine ? mine.userOpHash : H(0xabc);
    }
    if (method === 'eth_getUserOperationReceipt') return null;
    if (method === 'eth_getUserOperationByHash') return null;
    throw new Error(`fake bundler: unexpected method ${method}`);
  };
  return { state, node, bundler };
}
function lanesEnv() {
  const st = memStore();
  const ch = lanesChain();
  ch.state.store = st;
  ch.state.deployed = true;
  const stop = aa.addAaBroadcastRecorder(pending.pendingUserOpBroadcastRecorder(st));
  const sb = aa.createAaClient({
    nodeUrl: 'https://node.example', bundlerUrl: 'https://bundler.example', factory: FACTORY, chainId: 11155111n,
    transportFor: (url) => (url === 'https://node.example' ? ch.node : ch.bundler),
  });
  return { store: st, chain: ch, stop, kb: { ...sb, accountType: 'kernel-v3.3' } };
}
async function sendOne(env, amount) {
  const q = await aa.prepareAaSend(env.kb, owner.address, '0x' + 'aa'.repeat(20), amount, { lanes: { sendScreen: true } });
  await aa.sendAa(env.kb, owner, q, { kind: 'send' });
}

console.log(`\ncheck-direct-revoke: ${passed} passed, ${failed} failed (${mutants.count} mutant files)`);
if (failed > 0) process.exitCode = 1;
