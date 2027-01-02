// Exercises stuck and failed transactions (feature 95, the transaction half):
// src/wallet/pending-transactions.ts (the registry, the replacement fee rule,
// the resolution of a nonce, the smart-account status) and the replacement
// path in src/wallet/send.ts (prepareEvmReplacement,
// checkReplacementBeforeApproval, sendEvmReplacement and the recorder every
// sendEvm broadcast feeds), fully offline: a fake JSON-RPC node and an
// in-memory store. Nothing touches the network.
//
// Covered: the 10% bump in exact bigint against both clients' rules
// (go-ethereum: strictly higher and at least floor(old × 110 / 100); reth: at
// least ceil(old × 110 / 100)); the fee choice (max of the bumped minimum and
// the node's suggestion); the registry's strict parse and read-only state;
// the cap; the queue (a read right after a write sees it; a write never
// waits for itself); every nonce outcome (pending, mined, replaced,
// cancelled, the original first, the nonce used elsewhere, a null receipt
// for a listed transaction); the refusal of an included transaction before
// any fee read or prompt; speed-up keeps the transaction, cancel sends 0 to
// self; the claim-once rule; node refusals translated; spending limits
// count the fee and never the value; the smart-account sentence and status;
// the "Send again" pre-fill.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-pending.mjs

import { ethers } from 'ethers';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evmKeyProvider, mnemonicToSeed } from '@shiba-wallet/core';
import * as pending from '../src/wallet/pending-transactions.ts';
import { en as EN_TABLE } from '../src/i18n/en.ts';
import * as send from '../src/wallet/send.ts';
import {
  NATIVE_TOKEN,
  evaluateBeforeSigning,
  saveSpendingPolicy,
} from '../src/wallet/spending-policy.ts';
import { check, failed, memoryStore, mutantLoader, passed, valueReexportSpecifiers, writeModuleCopies } from './harness.mjs';
import { appSource } from './source-query.mjs';
import { walletProviderText } from './wallet-provider-source.mjs';

// The English of a string-table entry (src/i18n/en.ts read by structure), with its placeholders filled:
// the sentences of wallet/broadcast-outcome.ts live only in the table.
const catalogEnglish = (key, params) => appSource.catalogText(key, 'en', params);
import { partHolding, partsText, readScreen, screenParts } from './screen-parts.mjs';

const {
  MAX_PENDING_RECORDS,
  ORIGINAL_MINED_FIRST_SENTENCE,
  PENDING_TX_KEY,
  REPLACEMENT_FEES_STALE,
  REPLACEMENT_QUOTE_USED,
  REPLACEMENT_UNDERPRICED_SENTENCE,
  RESOLVED_KEEP_MS,
  SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE,
  USEROP_RESEND_OFFER,
  USEROP_UNKNOWN_AFTER_MS,
  alreadyIncludedSentence,
  bumpedMinimum,
  cancelRiskLine,
  checkUserOperation,
  groupStatus,
  loadPendingRegistry,
  meetsReplacementRule,
  nodeReader,
  nonceGroups,
  nonceUsedSentence,
  parseRegistry,
  pooledFees,
  pruneRecords,
  recordPendingTransaction,
  recordPendingUserOperation,
  refreshAccountPending,
  replacementFees,
  replacementPromptTitle,
  replacementRowLine,
  replacementSpendingInput,
  resetPendingRegistry,
  resolvedNotices,
  resolvedRecordFor,
  resolvedSentence,
  txRecordFromQuote,
  userOpResendFor,
  userOpStatusSentence,
  userOpsFor,
} = pending;

const shortHashOf = (h) => pending.shortHash(h);

async function rejection(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = mnemonicToSeed(TEST_MNEMONIC);
const signer = evmKeyProvider.deriveAccount(seed, 0, 0);
const other = evmKeyProvider.deriveAccount(seed, 1, 0);
seed.fill(0);
const FROM = signer.address;
const FROM_L = FROM.toLowerCase();
const TO = '0x69F0B8C9b3a0d6B5f5e1fE8a2E5D3b0F2C17E8aA'.toLowerCase();
const CHAIN = 'eip155:11155111';
const URL = 'https://pending-node.example/rpc';
const H = (n) => `0x${n.toString(16).padStart(64, '0')}`;
const T0 = 1_791_700_000_000; // ms
// Slice p29-G: every "most likely dropped" line adds that the operation could
// still be included until another operation takes its place (exact English).
const STILL_INCLUDABLE = 'Until another operation from this account takes its place, it could still be included.';

function quoteLike(over = {}) {
  return {
    chainId: 11155111n,
    nonce: 5n,
    to: TO,
    amount: 100_000_000_000_000n,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
    gasLimit: 21_000n,
    ...over,
  };
}

// A fake node. `state` decides every answer; `calls` lists the methods asked.
function fakeNode(over = {}) {
  const state = {
    chainId: 11155111n,
    receipts: new Map(),
    txs: new Map(),
    latestNonce: 5n,
    pendingNonce: 6n,
    baseFee: 14n,
    priority: 1_000_004n,
    balance: 10n ** 18n,
    estimate: 12_000n,
    callResult: '0x',
    sendRaw: (raw) => ethers.Transaction.from(raw).hash,
    ...over,
  };
  const calls = [];
  const transport = async (method, params) => {
    calls.push(method);
    switch (method) {
      case 'eth_chainId':
        return '0x' + state.chainId.toString(16);
      case 'eth_getTransactionReceipt': {
        const r = state.receipts.get(params[0]);
        return r ? { blockNumber: '0x' + r.block.toString(16), status: r.status ?? '0x1' } : null;
      }
      case 'eth_getTransactionByHash': {
        if (!state.txs.has(params[0])) return null;
        const b = state.txs.get(params[0]);
        return { hash: params[0], blockNumber: b === null ? null : '0x' + b.toString(16) };
      }
      case 'eth_getTransactionCount':
        return '0x' + (params[1] === 'latest' ? state.latestNonce : state.pendingNonce).toString(16);
      case 'eth_getBlockByNumber':
        return { number: '0x10', baseFeePerGas: '0x' + state.baseFee.toString(16) };
      case 'eth_maxPriorityFeePerGas':
        return '0x' + state.priority.toString(16);
      case 'eth_estimateGas':
        return '0x' + state.estimate.toString(16);
      case 'eth_getBalance':
        return '0x' + state.balance.toString(16);
      case 'eth_call':
        if (state.callResult instanceof Error) throw state.callResult;
        return state.callResult;
      case 'eth_sendRawTransaction':
        state.lastRaw = params[0];
        return state.sendRaw(params[0]);
      default:
        throw new Error(`unexpected ${method}`);
    }
  };
  return { state, calls, transport };
}

// ---------------------------------------------------------------------------
console.log('check-pending: the replacement fee rule (exact bigint)');
// ---------------------------------------------------------------------------
{
  const pinned = [
    [0n, 1n],
    [1n, 2n],
    [7n, 8n],
    [9n, 10n],
    [10n, 11n],
    [11n, 13n],
    [100n, 110n],
    [101n, 112n],
    [1_000_004n, 1_100_005n],
    [10n ** 30n, 11n * 10n ** 29n],
  ];
  for (const [old, want] of pinned) {
    check(`bumpedMinimum(${old}) = ${want}`, bumpedMinimum(old) === want, String(bumpedMinimum(old)));
  }
  // The clients' rules, mirrored from their sources (see the module comment).
  const gethAccepts = (old, next) => next > old && next >= (old * 110n) / 100n;
  const rethAccepts = (old, next) => old === 0n || next >= (old * 110n + 99n) / 100n;
  let ok = true;
  let tight = true;
  let rnd = 0x1234567n;
  for (let i = 0; i < 3000; i++) {
    rnd = (rnd * 6364136223846793005n + 1442695040888963407n) % (1n << 64n);
    const old = i < 200 ? BigInt(i) : rnd % (i % 2 ? 10n ** 12n : 10n ** 24n);
    const m = bumpedMinimum(old);
    if (!(gethAccepts(old, m) && rethAccepts(old, m))) ok = false;
    if (gethAccepts(old, m - 1n) && rethAccepts(old, m - 1n)) tight = false;
  }
  check('3,000 fees: the minimum satisfies go-ethereum AND reth', ok);
  check('3,000 fees: one wei less fails at least one of them (the minimum is tight)', tight);
  check('a geth-only floor (1,100,004 over 1,000,004) is refused by the rule (reth needs 1,100,005)', !meetsReplacementRule({ maxFeePerGas: 1_000_004n, maxPriorityFeePerGas: 1n }, { maxFeePerGas: 1_100_004n, maxPriorityFeePerGas: 2n }));
  check('both fields must clear the bump (max fee only is refused)', !meetsReplacementRule({ maxFeePerGas: 100n, maxPriorityFeePerGas: 100n }, { maxFeePerGas: 110n, maxPriorityFeePerGas: 109n }));
  check('both fields at the minimum is accepted', meetsReplacementRule({ maxFeePerGas: 100n, maxPriorityFeePerGas: 100n }, { maxFeePerGas: 110n, maxPriorityFeePerGas: 110n }));
  check('a negative fee is refused', (() => { try { bumpedMinimum(-1n); return false; } catch { return true; } })());

  const low = replacementFees({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }, { maxFeePerGas: 1_000_034n, maxPriorityFeePerGas: 1_000_004n });
  check('fees: the node suggestion wins when it is higher (the live speed-up figures)', low.maxFeePerGas === 1_000_034n && low.maxPriorityFeePerGas === 1_000_004n && low.minimum.maxFeePerGas === 2n && low.minimum.maxPriorityFeePerGas === 2n);
  const high = replacementFees({ maxFeePerGas: 50n * 10n ** 9n, maxPriorityFeePerGas: 2n * 10n ** 9n }, { maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n });
  check('fees: the bumped minimum wins when the suggestion is lower', high.maxFeePerGas === 55n * 10n ** 9n && high.maxPriorityFeePerGas === 2_200_000_000n);
  const tipOver = replacementFees({ maxFeePerGas: 10n, maxPriorityFeePerGas: 1n }, { maxFeePerGas: 20n, maxPriorityFeePerGas: 50n });
  check('fees: the max fee is raised to the priority fee (EIP-1559 tip ≤ cap)', tipOver.maxFeePerGas === 50n && tipOver.maxPriorityFeePerGas === 50n);
  const group = [
    { maxFeePerGas: '7', maxPriorityFeePerGas: '3' },
    { maxFeePerGas: '20', maxPriorityFeePerGas: '2' },
  ];
  const pf = pooledFees(group);
  check('pooledFees: the highest of each field over every broadcast', pf.maxFeePerGas === 20n && pf.maxPriorityFeePerGas === 3n);
  check('prompt titles name the action', replacementPromptTitle('speed-up') === 'Approve speeding up the transaction' && replacementPromptTitle('cancel') === 'Approve cancelling the transaction');
}

// ---------------------------------------------------------------------------
console.log('check-pending: the registry (strict parse, read-only, cap, queue)');
// ---------------------------------------------------------------------------
const rec = (n, over = {}, replacement = null) =>
  txRecordFromQuote(FROM, quoteLike({ nonce: BigInt(n), ...over }), over.hash ?? H(1000 + n), over.sentAt ?? T0 + n, replacement);
{
  const r = rec(5);
  check('a record is secret-free, lower-case and exact', r.kind === 'tx' && r.from === FROM_L && r.to === TO && r.value === '100000000000000' && r.data === '0x' && r.nonce === '5' && r.chain === CHAIN && r.action === 'send' && r.replaces === null);
  check('the record keeps only the 14 transaction fields', Object.keys(r).length === 14 && !JSON.stringify(r).match(/key|seed|mnemonic|sign/i));
  const withData = rec(6, { data: new Uint8Array([0xa9, 0x05, 0x9c, 0xbb]) });
  check('calldata is stored as lower-case hex', withData.data === '0xa9059cbb');
  const doc = (records) => JSON.stringify({ version: 1, records });
  check('an empty store reads as an empty, writable registry', JSON.stringify(parseRegistry(null)) === JSON.stringify({ records: [], readOnly: false }));
  check('a valid document round-trips', parseRegistry(doc([r])).records.length === 1 && !parseRegistry(doc([r])).readOnly);
  check('unparsable JSON → read-only', parseRegistry('{').readOnly);
  check('an unknown version → read-only', parseRegistry(JSON.stringify({ version: 2, records: [] })).readOnly);
  check('an extra top-level key → read-only', parseRegistry(JSON.stringify({ version: 1, records: [], x: 1 })).readOnly);
  const bad = [
    ['an extra field', { ...r, secret: 'x' }],
    ['a short hash', { ...r, hash: '0x12' }],
    ['an upper-case hash', { ...r, hash: r.hash.toUpperCase().replace('0X', '0x') }],
    ['a fractional fee', { ...r, maxFeePerGas: '1.5' }],
    ['a priority above the max fee', { ...r, maxPriorityFeePerGas: '2', maxFeePerGas: '1' }],
    ['an unknown action', { ...r, action: 'boost' }],
    ['a send that replaces something', { ...r, replaces: H(1) }],
    ['a replacement without its link', { ...r, action: 'speed-up', replaces: null }],
    ['a cancellation with a value', { ...r, action: 'cancel', replaces: H(1), to: FROM_L, value: '1', data: '0x' }],
    ['a cancellation to someone else', { ...r, action: 'cancel', replaces: H(1), value: '0', data: '0x' }],
    ['a mainnet-looking chain id string', { ...r, chain: 'eip155:01' }],
  ];
  for (const [what, record] of bad) {
    const p = parseRegistry(doc([r, record]));
    check(`${what} → read-only, the valid record still shown`, p.readOnly && p.records.length === 1, JSON.stringify(p).slice(0, 120));
  }
  check('a duplicate record → read-only', parseRegistry(doc([r, r])).readOnly);
  const okCancel = { ...r, hash: H(9), action: 'cancel', replaces: r.hash, to: FROM_L, value: '0', data: '0x' };
  check('a well-formed cancellation is accepted', !parseRegistry(doc([r, okCancel])).readOnly);

  // Writes refused on a damaged store; nothing overwritten.
  const damaged = memoryStore({ [PENDING_TX_KEY]: doc([r, { ...r, hash: 'nope' }]) });
  const before = damaged.map.get(PENDING_TX_KEY);
  const wrote = await recordPendingTransaction(rec(7), damaged);
  check('a damaged registry refuses the recorder (false) and keeps the stored text', wrote === false && damaged.map.get(PENDING_TX_KEY) === before);
  const refusal = await pending.forgetPendingTransaction({ chain: r.chain, hash: r.hash }, damaged).then(() => null, (e) => e);
  check('the read-only sentence names the reset', refusal?.message === catalogEnglish('pending.unreadable') && refusal.message.includes('Reset the pending list') &&
    damaged.map.get(PENDING_TX_KEY) === before, String(refusal?.message));
  await resetPendingRegistry(damaged);
  check('reset clears it', (await loadPendingRegistry(damaged)).records.length === 0 && !(await loadPendingRegistry(damaged)).readOnly);

  // Queue: a read right after a fire-and-forget write sees it, and a write
  // never waits for itself (the 2026-10-11 live run deadlocked on that).
  const store = memoryStore();
  void recordPendingTransaction(rec(8), store);
  const raced = await Promise.race([loadPendingRegistry(store), new Promise((res) => setTimeout(() => res('timeout'), 1000))]);
  check('a read queued behind a write sees the record (no deadlock)', raced !== 'timeout' && raced.records.length === 1, String(raced));
  const twice = await Promise.race([
    (async () => {
      await recordPendingTransaction(rec(9), store);
      await recordPendingTransaction(rec(10), store);
      return loadPendingRegistry(store);
    })(),
    new Promise((res) => setTimeout(() => res('timeout'), 1000)),
  ]);
  check('consecutive writes complete', twice !== 'timeout' && twice.records.length === 3);

  // The cap: expired notices go, then resolved notices, then the oldest pending.
  const resolved = (i, at) => ({ kind: 'resolved', chain: CHAIN, from: FROM_L, nonce: String(500 + i), outcome: 'replaced', minedHash: H(2), block: '9', success: true, original: H(1), hashes: [H(1), H(2)], resolvedAt: at });
  const now = T0 + 10 * RESOLVED_KEEP_MS;
  const aged = pruneRecords([resolved(1, now - RESOLVED_KEEP_MS - 1), resolved(2, now - 5)], now);
  check(
    'a notice older than a day stops showing but leaves its marker (pass p21e A1)',
    aged.length === 2 &&
      aged.filter((x) => x.kind === 'resolved').length === 1 &&
      aged.some((x) => x.kind === 'marker' && x.nonce === '501' && x.minedHash === H(2) && x.original === H(1) && x.markedAt === now),
  );
  const many = [];
  for (let i = 0; i < MAX_PENDING_RECORDS; i++) many.push(rec(i, { hash: H(5000 + i), sentAt: now - 1000 + i }));
  const withNotice = pruneRecords([resolved(3, now - 10), ...many], now);
  check(`over the cap (${MAX_PENDING_RECORDS}) the resolved notice goes first`, withNotice.length === MAX_PENDING_RECORDS && withNotice.every((x) => x.kind === 'tx'));
  const marker = { kind: 'marker', chain: CHAIN, from: FROM_L, nonce: '600', outcome: 'replaced', minedHash: H(2), original: H(1), markedAt: now - 10 };
  const withMarker = pruneRecords([marker, ...many], now);
  check('… and so does a replacement marker (eviction drops the row line)', withMarker.length === MAX_PENDING_RECORDS && withMarker.every((x) => x.kind === 'tx') && replacementRowLine(withMarker, CHAIN, H(2), FROM) === null);
  check('a marker is never aged out by itself', pruneRecords([{ ...marker, markedAt: now - 100 * RESOLVED_KEEP_MS }], now).length === 1);
  check('the strict parse accepts a marker and refuses one with an extra or a missing key',
    parseRegistry(JSON.stringify({ version: 1, records: [marker] })).records.length === 1 &&
    parseRegistry(JSON.stringify({ version: 1, records: [{ ...marker, block: '9' }] })).readOnly &&
    parseRegistry(JSON.stringify({ version: 1, records: [{ ...marker, original: undefined }] })).readOnly);
  const overflow = pruneRecords([...many, rec(999, { hash: H(9999), sentAt: now })], now);
  check('then the oldest pending record', overflow.length === MAX_PENDING_RECORDS && !overflow.some((x) => x.hash === H(5000)) && overflow.some((x) => x.hash === H(9999)));
}

// ---------------------------------------------------------------------------
console.log('check-pending: where a nonce stands');
// ---------------------------------------------------------------------------
{
  const orig = rec(5, { hash: H(1) });
  const speed = rec(5, { hash: H(2), sentAt: T0 + 100, maxFeePerGas: 1_000_034n, maxPriorityFeePerGas: 1_000_004n }, { action: 'speed-up', replaces: H(1) });
  const cancel = txRecordFromQuote(FROM, quoteLike({ to: FROM, amount: 0n, maxFeePerGas: 9n, maxPriorityFeePerGas: 9n, gasLimit: 12_000n }), H(3), T0 + 200, { action: 'cancel', replaces: H(2) });
  const records = [orig, speed, cancel];
  const [group] = nonceGroups(records, CHAIN, FROM);
  check('one group per nonce, oldest first, the original found', group.txs.length === 3 && group.original.hash === H(1) && group.latest.hash === H(3));
  check('other accounts and chains are not grouped in', nonceGroups(records, CHAIN, other.address).length === 0 && nonceGroups(records, 'eip155:1', FROM).length === 0);

  const node = fakeNode({ latestNonce: 5n, pendingNonce: 6n });
  node.state.txs.set(H(2), null);
  let st = await groupStatus(nodeReader(node.transport), group);
  check('pending: no receipt, latest nonce not past it; the pool lists the speed-up', st.state === 'pending' && st.inPool.length === 1 && st.inPool[0] === H(2) && st.latestNonce === 5n && st.pendingNonce === 6n);

  node.state.receipts.set(H(2), { block: 77n });
  st = await groupStatus(nodeReader(node.transport), group);
  check('the speed-up included → outcome "replaced"', st.state === 'mined' && st.outcome === 'replaced' && st.block === 77n && st.hash === H(2));
  node.state.receipts.clear();
  node.state.receipts.set(H(3), { block: 78n, status: '0x1' });
  st = await groupStatus(nodeReader(node.transport), group);
  check('the cancellation included → outcome "cancelled"', st.state === 'mined' && st.outcome === 'cancelled');
  node.state.receipts.clear();
  node.state.receipts.set(H(1), { block: 79n, status: '0x0' });
  st = await groupStatus(nodeReader(node.transport), group);
  check('the original included first → outcome "original-first" (reverted reported)', st.state === 'mined' && st.outcome === 'original-first' && st.success === false);
  const n = resolvedRecordFor(group, st, T0 + 999);
  check('… whose notice says the replacement will be rejected, exactly', resolvedSentence(n).startsWith(ORIGINAL_MINED_FIRST_SENTENCE) && ORIGINAL_MINED_FIRST_SENTENCE === 'The original transaction was included before the replacement; the replacement will be rejected by the network.');
  check('… and that it reverted', resolvedSentence(n).endsWith('It reverted, so it changed nothing except the fee it paid.'));

  const single = nonceGroups([orig], CHAIN, FROM)[0];
  st = await groupStatus(nodeReader(node.transport), single);
  check('a lone transaction included → plain "mined", no notice kept', st.state === 'mined' && st.outcome === 'mined' && resolvedRecordFor(single, st, T0) === null);

  // Pass p22b: a FRESH ordinary send that reused a stuck nonce. Live facts:
  // the watched address's cold-signed 1-wei rehearsal at nonce 6
  // (0x23bf…3686) was never included; a second cold-signed send of 0.0001
  // test ETH at nonce 6 (0x9d6f9dc0…) was included in block 11952645. The
  // notice named the stuck one as "the original … included before the
  // replacement" — the reverse of the chain. Rebuilt with full hashes that
  // carry the reported prefixes and suffixes.
  {
    const WATCHED = '0x8E1dEaF5d88e60DBdabcC79d8EFA570f40fb0cDF';
    const STUCK = `0x23bf${'1'.repeat(56)}3686`;
    const FRESH = `0x9d6f9dc0${'2'.repeat(52)}abcd`;
    const stuck = txRecordFromQuote(WATCHED, quoteLike({ nonce: 6n, amount: 10n ** 13n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, gasLimit: 21_000n }), STUCK, T0);
    const fresh = txRecordFromQuote(WATCHED, quoteLike({ nonce: 6n, amount: 10n ** 14n, maxFeePerGas: 33n, maxPriorityFeePerGas: 2n, gasLimit: 21_000n }), FRESH, T0 + 60_000);
    const [g6] = nonceGroups([stuck, fresh], CHAIN, WATCHED);
    const live = fakeNode();
    live.state.receipts.set(FRESH, { block: 11952645n });
    const st6 = await groupStatus(nodeReader(live.transport), g6);
    check('p22b: a fresh ordinary send included at a stuck nonce → outcome "superseded" (not "original-first")',
      g6.original.hash === STUCK && st6.state === 'mined' && st6.hash === FRESH && st6.outcome === 'superseded', JSON.stringify(st6, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    const n6 = resolvedRecordFor(g6, st6, T0 + 120_000);
    check('…its notice names the included hash as the one that superseded the stuck one (exact)',
      n6.original === STUCK && n6.minedHash === FRESH &&
        resolvedSentence(n6) === 'Transaction 0x23bf…3686 (nonce 6) was superseded by 0x9d6f…abcd, included in block 11952645; 0x23bf…3686 will never be included.' &&
        !resolvedSentence(n6).includes(ORIGINAL_MINED_FIRST_SENTENCE), resolvedSentence(n6));
    check('…and the included row\'s Activity line says it was sent in place of the stuck one',
      replacementRowLine([n6], CHAIN, FRESH, WATCHED) === 'Sent in place of transaction 0x23bf…3686 (nonce 6), which will never be included.' && replacementRowLine([n6], CHAIN, STUCK, WATCHED) === null);
    const stored6 = memoryStore();
    for (const r of [stuck, fresh]) await recordPendingTransaction(r, stored6);
    await refreshAccountPending({ reader: nodeReader(live.transport), chain: CHAIN, from: WATCHED, store: stored6, nowMs: T0 + 120_000 });
    const reg6 = await loadPendingRegistry(stored6);
    check('…refresh stores it (the strict parse accepts "superseded"); Dismiss keeps a marker and the row line',
      !reg6.readOnly && resolvedNotices(reg6.records, CHAIN, WATCHED)[0]?.outcome === 'superseded');
    await pending.dismissResolvedNotice(resolvedNotices(reg6.records, CHAIN, WATCHED)[0], stored6, T0 + 130_000);
    const after6 = await loadPendingRegistry(stored6);
    check('…after Dismiss: no notice, the marker with outcome "superseded", the row line unchanged',
      resolvedNotices(after6.records, CHAIN, WATCHED).length === 0 && after6.records.length === 1 && after6.records[0].kind === 'marker' &&
        after6.records[0].outcome === 'superseded' && replacementRowLine(after6.records, CHAIN, FRESH, WATCHED) === 'Sent in place of transaction 0x23bf…3686 (nonce 6), which will never be included.');
    const inbox6 = await import('../src/wallet/inbox.ts');
    check('…the inbox lists it as "Transaction superseded"',
      inbox6.replacementNoticeInboxEvent({ chain: CHAIN, from: WATCHED, nonce: '6', minedHash: FRESH, outcome: 'superseded', resolvedAt: T0, text: resolvedSentence(n6) }).title === 'Transaction superseded');
    // The other way round: the stuck one (the original) included after all,
    // beside only another ordinary send → the other is superseded.
    const back = fakeNode();
    back.state.receipts.set(STUCK, { block: 11952646n });
    const stBack = await groupStatus(nodeReader(back.transport), g6);
    const nBack = resolvedRecordFor(g6, stBack, T0);
    check('…the original included beside only another ordinary send → "superseded", naming the other send',
      stBack.outcome === 'superseded' && nBack.minedHash === STUCK && nBack.original === FRESH);
    // e55e5ce / f297e8b leftover (phase 24 item B): before inclusion the
    // stuck nonce with a second ORDINARY send read "1 replacement sent
    // since.", although nothing replaced it; the count is now worded from
    // each record's action.
    const line6 = pending.pendingGroupSentence(g6, { nativeSymbol: 'test ETH', nowMs: T0 + 120_000 });
    check('a nonce with two plain sends: "1 more transaction sent at this nonce since." (not "1 replacement sent since.")',
      line6.endsWith(' 1 more transaction sent at this nonce since.') && !line6.includes('replacement'), line6);
    const spOfStuck = txRecordFromQuote(WATCHED, quoteLike({ nonce: 6n, amount: 10n ** 14n, maxFeePerGas: 40n, maxPriorityFeePerGas: 3n, gasLimit: 21_000n }), H(0x6010), T0 + 60_000, { action: 'speed-up', replaces: STUCK });
    const cxOfStuck = txRecordFromQuote(WATCHED, quoteLike({ nonce: 6n, to: WATCHED, amount: 0n, maxFeePerGas: 50n, maxPriorityFeePerGas: 4n, gasLimit: 12_000n }), H(0x6011), T0 + 70_000, { action: 'cancel', replaces: STUCK });
    const [gSp] = nonceGroups([stuck, spOfStuck], CHAIN, WATCHED);
    const [gTwo] = nonceGroups([stuck, spOfStuck, cxOfStuck], CHAIN, WATCHED);
    const [gMix] = nonceGroups([stuck, fresh, spOfStuck], CHAIN, WATCHED);
    check('…a speed-up keeps the existing wording "1 replacement sent since."',
      pending.laterBroadcastsSentence(gSp) === ' 1 replacement sent since.', pending.laterBroadcastsSentence(gSp));
    check('…a speed-up and a cancellation: "2 replacements sent since."', pending.laterBroadcastsSentence(gTwo) === ' 2 replacements sent since.', pending.laterBroadcastsSentence(gTwo));
    check('…a speed-up and a plain send: both clauses, each counted by its action',
      pending.laterBroadcastsSentence(gMix) === ' 1 replacement sent since. 1 more transaction sent at this nonce since.', pending.laterBroadcastsSentence(gMix));
    check('…the original alone: nothing', pending.laterBroadcastsSentence(nonceGroups([stuck], CHAIN, WATCHED)[0]) === '');
    {
      // Mutant: the old count over every later broadcast, whatever its action.
      const oldWording = (g) => (g.txs.length > 1 ? ` ${g.txs.length - 1} replacement${g.txs.length > 2 ? 's' : ''} sent since.` : '');
      check('mutant caught: the old wording calls a second plain send a replacement', oldWording(g6) !== pending.laterBroadcastsSentence(g6) && oldWording(g6) === ' 1 replacement sent since.');
    }

    // A speed-up of the SECOND send names the second send, not the first.
    const sp = txRecordFromQuote(WATCHED, quoteLike({ nonce: 6n, amount: 10n ** 14n, maxFeePerGas: 40n, maxPriorityFeePerGas: 3n, gasLimit: 21_000n }), H(0x6006), T0 + 90_000, { action: 'speed-up', replaces: FRESH });
    const [g6b] = nonceGroups([stuck, fresh, sp], CHAIN, WATCHED);
    const spNode = fakeNode();
    spNode.state.receipts.set(H(0x6006), { block: 11952647n });
    const stSp = await groupStatus(nodeReader(spNode.transport), g6b);
    const nSp = resolvedRecordFor(g6b, stSp, T0);
    check('…a speed-up of the second send included → "replaced", naming the send it replaced (its replaces chain), not the stuck one',
      stSp.outcome === 'replaced' && nSp.original === FRESH && resolvedSentence(nSp).startsWith('Sped up: transaction 0x9d6f…abcd (nonce 6) was replaced by'));
    check('…and the original with a real replacement beside it is still "original-first" (unchanged)', pending.minedOutcome(g6b, stuck) === 'original-first');
  }

  // Pass p22b: a pending token send read "calls 0x1c7d…7238" (the token
  // contract). Both paths record a token send the same way — the Send
  // screen's sendErc20 and the cold-signing screen's coldSignBroadcastQuote
  // both hand sendEvm / sendEvmWithSignature a quote whose `to` is the
  // contract, value 0 and data the transfer call — so the line decodes the
  // transfer from the record, for both.
  {
    const erc20Src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/wallet/send-erc20.ts'), 'utf8');
    const coldSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/wallet/cold-signing.ts'), 'utf8');
    const mapping = /to: quote\.contract,\s*amount: 0n,[\s\S]{0,400}?data: quote\.data,/;
    check('p22b: the hot token send (sendErc20) and the cold one (coldSignBroadcastQuote) record the same shape: to = contract, value 0, data = transfer',
      mapping.test(erc20Src) && mapping.test(coldSrc));
    const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
    const RECIP = '0xb6990A39A8B4cD6Fc6a0dC1d2E5dCE4dF27681fE';
    const amountWord = (500_000n).toString(16).padStart(64, '0');
    const data = `0xa9059cbb${'0'.repeat(24)}${RECIP.slice(2).toLowerCase()}${amountWord}`;
    const tokenTx = txRecordFromQuote(FROM, quoteLike({ nonce: 5n, to: USDC, amount: 0n, data: Uint8Array.from(Buffer.from(data.slice(2), 'hex')) }), `0x71bf${'3'.repeat(56)}16d9`, T0);
    const [tg] = nonceGroups([tokenTx], CHAIN, FROM);
    const line = pending.pendingGroupSentence(tg, { nativeSymbol: 'test ETH', nowMs: T0, tokens: [{ contract: USDC, symbol: 'USDC', decimals: 6 }] });
    check('…a pending USDC send reads as its transfer: amount, symbol, recipient, then the contract (exact)',
      line === `Waiting to be included: transaction 0x71bf…16d9 (nonce 5) sends 0.5 USDC to ${RECIP.toLowerCase()} (token contract ${USDC.toLowerCase()}), sent less than a minute ago.`, line);
    const unknown = pending.pendingGroupSentence(tg, { nativeSymbol: 'test ETH', nowMs: T0 });
    check('…a token the network does not track: the amount in base units and the contract, never a guessed symbol',
      unknown === `Waiting to be included: transaction 0x71bf…16d9 (nonce 5) sends 500000 base units of the token at ${USDC.toLowerCase()} to ${RECIP.toLowerCase()}, sent less than a minute ago.`, unknown);
    check('…anything that is not exactly transfer(address,uint256) still reads as a call',
      pending.decodeTokenTransferData(`${data}00`) === null && pending.decodeTokenTransferData(data.replace('a9059cbb', '095ea7b3')) === null &&
        pending.decodeTokenTransferData(`0xa9059cbb${'f'.repeat(24)}${RECIP.slice(2)}${amountWord}`) === null);
    const pcs22 = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/components/PendingTransactions.tsx'), 'utf8');
    check('…the card passes the network\'s tracked tokens (listTokens) to the line, on screen and in the spoken label',
      (pcs22.match(/pendingGroupSentence\(group, \{ nativeSymbol: symbol, nowMs, tokens: lineTokens \}\)/g) ?? []).length === 2 && pcs22.includes('listTokens(chain).then('));
  }

  const nullReceipt = fakeNode();
  nullReceipt.state.txs.set(H(1), 80n);
  st = await groupStatus(nodeReader(nullReceipt.transport), single);
  check('a null receipt for a transaction listed in a block still counts as included (success unknown)', st.state === 'mined' && st.block === 80n && st.success === null);

  // Slice p33-15c: the fallback groupStatus uses, shared with the inheritance scan and the direct session revocation
  // (pending.transactionInclusion). A reader that records which reads were made, each answer set per case.
  {
    const reader = (receipt, transaction) => {
      const asked = [];
      return {
        asked,
        async receipt() {
          asked.push('receipt');
          if (receipt instanceof Error) throw receipt;
          return receipt;
        },
        async transaction() {
          asked.push('transaction');
          if (transaction instanceof Error) throw transaction;
          return transaction;
        },
      };
    };
    const inc = (r) => pending.transactionInclusion(r, H(1)).then((v) => ({ v }), (e) => ({ e }));
    const ok = reader({ blockNumber: 70n, success: true }, { blockNumber: 70n });
    const a = await inc(ok);
    check('p33-15c inclusion: a receipt decides it as it is (block, success) and the transaction lookup is not asked',
      a.v?.blockNumber === 70n && a.v.success === true && ok.asked.join() === 'receipt');
    const reverted = reader({ blockNumber: 71n, success: false }, null);
    const b = await inc(reverted);
    check('p33-15c inclusion: a reverted receipt stays reverted (success false, not unknown)', b.v?.blockNumber === 71n && b.v.success === false && reverted.asked.join() === 'receipt');
    const listed = reader(null, { blockNumber: 80n });
    const c = await inc(listed);
    check('p33-15c inclusion: a null receipt and the transaction listed in block 80 → included in block 80, success unknown (null, not true)',
      c.v?.blockNumber === 80n && c.v.success === null && listed.asked.join() === 'receipt,transaction');
    const waiting = reader(null, { blockNumber: null });
    const d = await inc(waiting);
    check('p33-15c inclusion: a null receipt and the transaction listed without a block (waiting) → not included (null)', d.v === null && !('e' in d));
    const unknownTx = reader(null, null);
    const e = await inc(unknownTx);
    check('p33-15c inclusion: a null receipt and a null lookup → not included (null)', e.v === null && !('e' in e));
    const lookupFails = reader(null, new Error('lookup timed out'));
    const f = await inc(lookupFails);
    check('p33-15c inclusion: a lookup that fails is thrown, not taken as "not included"', f.e?.message === 'lookup timed out' && !('v' in f));
    const receiptFails = reader(new Error('receipt timed out'), { blockNumber: 80n });
    const g = await inc(receiptFails);
    check('p33-15c inclusion: a receipt read that fails is thrown, and the lookup is not asked in its place',
      g.e?.message === 'receipt timed out' && receiptFails.asked.join() === 'receipt');
    const zero = reader(null, { blockNumber: 0n });
    const z = await inc(zero);
    check('p33-15c inclusion: block 0 is a block (not read as "no block")', z.v?.blockNumber === 0n && z.v.success === null);
  }

  const used = fakeNode({ latestNonce: 6n });
  st = await groupStatus(nodeReader(used.transport), group);
  check('no receipt but the latest nonce is past it → "nonce-used"', st.state === 'nonce-used' && st.latestNonce === 6n);

  // refreshAccountPending settles and keeps the notice.
  const store = memoryStore();
  for (const r of records) await recordPendingTransaction(r, store);
  const decided = fakeNode();
  decided.state.receipts.set(H(3), { block: 81n });
  const out = await refreshAccountPending({ reader: nodeReader(decided.transport), chain: CHAIN, from: FROM, store, nowMs: T0 + 5000 });
  const after = await loadPendingRegistry(store);
  check('refresh: the decided nonce is settled (its records removed)', out[0].status.state === 'mined' && after.records.every((x) => x.kind !== 'tx'));
  const notices = resolvedNotices(after.records, CHAIN, FROM);
  check('refresh: a "cancelled" notice is kept with every hash', notices.length === 1 && notices[0].outcome === 'cancelled' && notices[0].hashes.join() === [H(1), H(2), H(3)].join());
  check('cancelled sentence', resolvedSentence(notices[0]) === `Cancelled: the cancellation 0x0000…0003 was included in block 81, so transaction 0x0000…0001 (nonce 5) will never be included.`, resolvedSentence(notices[0]));
  check('the included cancellation\'s Activity row says what it was', replacementRowLine(after.records, CHAIN, H(3), FROM) === 'Cancellation of transaction 0x0000…0001 (nonce 5).');
  check('other rows get no line', replacementRowLine(after.records, CHAIN, H(1), FROM) === null && replacementRowLine(after.records, 'eip155:1', H(3), FROM) === null);

  // Pass p21e finding A1: Dismiss hides the notice only; the included
  // transaction's Activity row keeps its line after Activity is reopened.
  await pending.dismissResolvedNotice(notices[0], store, T0 + 6000);
  const dismissed = await loadPendingRegistry(store);
  check('after Dismiss the notice is gone', resolvedNotices(dismissed.records, CHAIN, FROM).length === 0 && !dismissed.readOnly);
  check('after Dismiss the row line is still produced for the cancellation hash', replacementRowLine(dismissed.records, CHAIN, H(3), FROM) === 'Cancellation of transaction 0x0000…0001 (nonce 5).');
  check('the marker is compact: replacement hash, original hash, nonce, kind',
    dismissed.records.length === 1 &&
    JSON.stringify(dismissed.records[0]) === JSON.stringify({ kind: 'marker', chain: CHAIN, from: FROM_L, nonce: '5', outcome: 'cancelled', minedHash: H(3), original: H(1), markedAt: T0 + 6000 }));
  const sped = { ...notices[0], outcome: 'replaced', minedHash: H(2) };
  check('a dismissed speed-up keeps "Speed-up of …"', replacementRowLine([pending.markerFor(sped, T0)], CHAIN, H(2), FROM) === 'Speed-up of transaction 0x0000…0001 (nonce 5).');
  // Pass p23-coldaa finding 3: the registry holds every account's records,
  // so the RECIPIENT's Activity (another account of the wallet, or anyone
  // the line is computed for) must not carry the sender's line.
  const RECIPIENT = '0xb6994c4EFAC1C7fC4C2D1B1aE2A3E1d0a4c581fE';
  const spedMarker = pending.markerFor(sped, T0);
  check('the line is given only on the sender\'s own Activity: never on the recipient\'s row of the same hash, for a notice or a marker, in any letter case',
    replacementRowLine([spedMarker], CHAIN, H(2), RECIPIENT) === null && replacementRowLine([sped], CHAIN, H(2), RECIPIENT) === null &&
      replacementRowLine([spedMarker], CHAIN, H(2), FROM.toUpperCase().replace('0X', '0x')) === 'Speed-up of transaction 0x0000…0001 (nonce 5).' &&
      replacementRowLine([spedMarker], CHAIN, H(2).toUpperCase().replace('0X', '0x'), FROM_L) === 'Speed-up of transaction 0x0000…0001 (nonce 5).');
  check('…when the list holds two accounts\' records for the same hash, each viewer sees only the line of its own record',
    replacementRowLine([{ ...spedMarker, from: RECIPIENT.toLowerCase(), outcome: 'cancelled' }, spedMarker], CHAIN, H(2), FROM) === 'Speed-up of transaction 0x0000…0001 (nonce 5).' &&
      replacementRowLine([{ ...spedMarker, from: RECIPIENT.toLowerCase(), outcome: 'cancelled' }, spedMarker], CHAIN, H(2), RECIPIENT) === 'Cancellation of transaction 0x0000…0001 (nonce 5).');
  const pcs = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/components/PendingTransactions.tsx'), 'utf8');
  check('the notice\'s Dismiss button keeps the marker (dismissResolvedNotice, not settleNonce)',
    pcs.includes('onPress={() => void dismissResolvedNotice(n).then(refresh, refresh)}') && !pcs.includes('settleNonce(n, null)'));
  await resetPendingRegistry(store);
  check('reset drops the marker and its line', replacementRowLine((await loadPendingRegistry(store)).records, CHAIN, H(3), FROM) === null);
}

// ---------------------------------------------------------------------------
console.log('check-pending: pricing a replacement (send.ts prepareEvmReplacement)');
// ---------------------------------------------------------------------------
const orig = rec(5, { hash: H(1), data: new Uint8Array([0xde, 0xad]), gasLimit: 45_000n, amount: 7n });
const group1 = nonceGroups([orig], CHAIN, FROM)[0];
{
  const mined = fakeNode();
  mined.state.receipts.set(H(1), { block: 123n });
  const e = await rejection(() => send.prepareEvmReplacement(URL, group1, 'speed-up', CHAIN, { transport: mined.transport }));
  check('an included transaction is refused with the exact sentence', e?.message === 'This transaction is already included in block 123.' && e.message === alreadyIncludedSentence(123n), String(e?.message));
  check('… before any fee read, estimate, balance or signing', !mined.calls.some((m) => ['eth_maxPriorityFeePerGas', 'eth_getBlockByNumber', 'eth_estimateGas', 'eth_getBalance', 'eth_sendRawTransaction'].includes(m)), mined.calls.join());

  const used = fakeNode({ latestNonce: 6n });
  const u = await rejection(() => send.prepareEvmReplacement(URL, group1, 'cancel', CHAIN, { transport: used.transport }));
  check('a nonce already used is refused as no longer pending', u?.message === nonceUsedSentence(5n) && u.message.startsWith('This transaction is no longer pending:'), String(u?.message));

  const wrong = fakeNode({ chainId: 1n });
  const w = await rejection(() => send.prepareEvmReplacement(URL, group1, 'speed-up', CHAIN, { transport: wrong.transport }));
  check('an endpoint on another chain is refused', w?.name === 'ReplacementRefusedError' && /chain id 1\b/.test(w.message));

  const node = fakeNode();
  const q = await send.prepareEvmReplacement(URL, group1, 'speed-up', CHAIN, { transport: node.transport });
  check('speed-up keeps nonce, recipient, value, calldata and gas limit', q.nonce === 5n && q.to === TO && q.amount === 7n && ethers.hexlify(q.data) === '0xdead' && q.gasLimit === 45_000n);
  check('speed-up fees = max(bumped minimum, node suggestion)', q.maxFeePerGas === 14n * 2n + 1_000_004n && q.maxPriorityFeePerGas === 1_000_004n && q.replacement.fees.minimum.maxFeePerGas === 2n);
  check('worst case = gas limit × max fee; total adds the value', q.fee === 45_000n * q.maxFeePerGas && q.total === q.fee + 7n);
  check('the eth_call pre-flight ran on the replacement', node.calls.includes('eth_call') && q.simulation.ok === true);
  check('the quote names what it replaces', q.replacement.replaces === H(1) && q.replacement.original === H(1) && q.replacement.recordedAction === 'speed-up' && q.replacement.from === FROM_L);

  const c = fakeNode({ estimate: 12_000n });
  const cq = await send.prepareEvmReplacement(URL, group1, 'cancel', CHAIN, { transport: c.transport });
  check('cancel: 0 to the sender itself, no calldata, the estimated gas', cq.to === FROM_L && cq.amount === 0n && cq.data === undefined && cq.gasLimit === 12_000n && cq.replacement.recordedAction === 'cancel');

  const reverting = fakeNode();
  reverting.state.callResult = new Error('execution reverted: nope');
  const rq = await send.prepareEvmReplacement(URL, group1, 'speed-up', CHAIN, { transport: reverting.transport });
  check('a reverting speed-up is priced with the failed pre-flight (the screen blocks Approve)', rq.simulation.ok === false);

  const poor = fakeNode({ balance: 7n + 45_000n * (14n * 2n + 1_000_004n) - 1n });
  const p = await rejection(() => send.prepareEvmReplacement(URL, group1, 'speed-up', CHAIN, { transport: poor.transport }));
  check('a balance one wei short of value + worst case is refused as insufficient funds', /^Insufficient funds/.test(p?.message ?? ''), String(p?.message));
  check('… worded "Not enough … plus the network fee" by describeSendError', send.describeSendError(p, 'test ETH').title === 'Not enough test ETH to cover this amount plus the network fee.');

  // A speed-up of a cancellation stays a cancellation.
  const cancelRec = txRecordFromQuote(FROM, quoteLike({ to: FROM, amount: 0n, maxFeePerGas: 9n, maxPriorityFeePerGas: 9n, gasLimit: 12_000n }), H(4), T0 + 50, { action: 'cancel', replaces: H(1) });
  const g2 = nonceGroups([orig, cancelRec], CHAIN, FROM)[0];
  const sc = await send.prepareEvmReplacement(URL, g2, 'speed-up', CHAIN, { transport: fakeNode({ priority: 1n, baseFee: 1n }).transport });
  check('speed-up of a cancellation: still 0 to self, recorded as a cancellation, bumped over the cancellation', sc.to === FROM_L && sc.amount === 0n && sc.replacement.recordedAction === 'cancel' && sc.maxFeePerGas === 10n && sc.maxPriorityFeePerGas === 10n && sc.replacement.replaces === H(4));
}

// ---------------------------------------------------------------------------
console.log('check-pending: before approval, and the broadcast (sendEvmReplacement)');
// ---------------------------------------------------------------------------
{
  const node = fakeNode();
  const quote = await send.prepareEvmReplacement(URL, group1, 'speed-up', CHAIN, { transport: node.transport });
  await send.checkReplacementBeforeApproval(URL, quote, group1, { transport: node.transport });
  check('the check before approval passes for a fresh quote', true);
  const newer = rec(5, { hash: H(6), sentAt: T0 + 300, maxFeePerGas: quote.maxFeePerGas, maxPriorityFeePerGas: quote.maxPriorityFeePerGas }, { action: 'speed-up', replaces: H(1) });
  const grown = nonceGroups([orig, newer], CHAIN, FROM)[0];
  const stale = await rejection(() => send.checkReplacementBeforeApproval(URL, quote, grown, { transport: node.transport }));
  check('a replacement sent meanwhile (same fees) makes the quote stale before the prompt', stale?.message === REPLACEMENT_FEES_STALE);
  const minedNow = fakeNode();
  minedNow.state.receipts.set(H(1), { block: 200n });
  const m = await rejection(() => send.checkReplacementBeforeApproval(URL, quote, group1, { transport: minedNow.transport }));
  check('included in the meantime → refused before the prompt with the block', m?.message === 'This transaction is already included in block 200.');

  // Broadcast: nothing reaches the spending recorder (sent listeners).
  let listenerCalls = 0;
  const off = send.addEvmSentListener(() => {
    listenerCalls += 1;
  });
  const store = memoryStore();
  await recordPendingTransaction(orig, store);
  const sent = await send.sendEvmReplacement(URL, signer, quote, 'https://sepolia.etherscan.io/tx/', { transport: node.transport, store, now: () => T0 + 400 });
  const decoded = ethers.Transaction.from(node.state.lastRaw);
  check('the signed replacement: same nonce, recipient, value, data, gas limit; the quoted fees; type 2', decoded.nonce === 5 && decoded.to.toLowerCase() === TO && decoded.value === 7n && decoded.data === '0xdead' && decoded.gasLimit === 45_000n && decoded.maxFeePerGas === quote.maxFeePerGas && decoded.maxPriorityFeePerGas === quote.maxPriorityFeePerGas && decoded.type === 2 && decoded.chainId === 11155111n);
  check('signed by the original sender', decoded.from.toLowerCase() === FROM_L);
  check('the result carries the hash and the explorer link', sent.txid === decoded.hash && sent.explorerUrl === `https://sepolia.etherscan.io/tx/${decoded.hash}`);
  check('the replacement does NOT fan out to the sent listeners (its value is never counted again)', listenerCalls === 0);
  const reg = await loadPendingRegistry(store);
  const linked = reg.records.find((x) => x.kind === 'tx' && x.hash === decoded.hash.toLowerCase());
  check('the registry links new → old', linked?.action === 'speed-up' && linked.replaces === H(1) && linked.nonce === '5');
  const again = await rejection(() => send.sendEvmReplacement(URL, signer, quote, null, { transport: node.transport, store }));
  check('a quote goes out at most once', again?.message === REPLACEMENT_QUOTE_USED && send.replacementQuoteUsed(quote));
  const usedCheck = await rejection(() => send.checkReplacementBeforeApproval(URL, quote, group1, { transport: node.transport }));
  check('… and the check before approval refuses a used quote', usedCheck?.message === REPLACEMENT_QUOTE_USED);

  const q2 = await send.prepareEvmReplacement(URL, group1, 'cancel', CHAIN, { transport: node.transport });
  const wrongSigner = await rejection(() => send.sendEvmReplacement(URL, other, q2, null, { transport: node.transport, store }));
  check('another account cannot sign it', /not the one that sent this transaction/.test(wrongSigner?.message ?? ''));

  const underpriced = fakeNode({ sendRaw: () => { throw new Error('RPC error -32000: replacement transaction underpriced (eth_sendRawTransaction)'); } });
  const q3 = await send.prepareEvmReplacement(URL, group1, 'speed-up', CHAIN, { transport: underpriced.transport });
  const up = await rejection(() => send.sendEvmReplacement(URL, signer, q3, null, { transport: underpriced.transport, store }));
  check('node "replacement transaction underpriced" → the plain sentence, node text kept', up?.message === REPLACEMENT_UNDERPRICED_SENTENCE && /underpriced/.test(up.technical));
  const tooLow = fakeNode({ sendRaw: () => { throw new Error('RPC error -32000: nonce too low: next nonce 6, tx nonce 5 (eth_sendRawTransaction)'); } });
  const q4 = await send.prepareEvmReplacement(URL, group1, 'cancel', CHAIN, { transport: tooLow.transport });
  const tl = await rejection(() => send.sendEvmReplacement(URL, signer, q4, null, { transport: tooLow.transport, store }));
  check('node "nonce too low" → nonce already used, nothing more sent', /nonce 5 was already used/.test(tl?.message ?? ''));
  off();
}

// ---------------------------------------------------------------------------
console.log('check-pending: every sendEvm broadcast is recorded');
// ---------------------------------------------------------------------------
{
  const node = fakeNode();
  globalThis.fetch = async (_url, init) => {
    const { method, params, id } = JSON.parse(init.body);
    let body;
    try {
      body = { jsonrpc: '2.0', id, result: await node.transport(method, params) };
    } catch (e) {
      body = { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const store = memoryStore();
  send.setPendingRecordStore(store);
  const quote = { kind: 'evm', ...quoteLike({ nonce: 9n }), balance: 10n ** 18n, fee: 21_000n, total: 0n, simulation: { ok: true, returnData: '0x' } };
  const res = await send.sendEvm(URL, signer, quote, null);
  const reg = await loadPendingRegistry(store);
  const r = reg.records[0];
  check('sendEvm records the broadcast (hash, nonce, fees, gas, sender)', reg.records.length === 1 && r.hash === res.txid.toLowerCase() && r.nonce === '9' && r.maxFeePerGas === '1' && r.gasLimit === '21000' && r.from === FROM_L && r.action === 'send');
  send.setPendingRecordStore(null);
}

// ---------------------------------------------------------------------------
console.log('check-pending: the bounded broadcast (phase 23 item 8)');
// ---------------------------------------------------------------------------
// eth_sendRawTransaction gets at most BROADCAST_TIMEOUT_MS (engine
// httpTransport); the transaction is recorded BEFORE the request leaves the
// device; no answer = an unknown outcome (never "not sent"), the record
// stays and the quote is never broadcast again; a node refusal removes the
// record this attempt created. Fake timers (node:test mock.timers) and a
// fake fetch that never answers the broadcast.
{
  const { mock } = await import('node:test');
  const { httpTransport, BROADCAST_TIMEOUT_MS } = await import('@shiba-wallet/chains-evm');
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const { isEndpointFailure } = await import('../src/config/endpoint-probe.ts');
  const realSetTimeout = globalThis.setTimeout;
  const realDelay = (ms) => new Promise((r) => realSetTimeout(r, ms));
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const NOT_SENT = /not sent|nothing was sent|could not be sent|was not sent/i;

  // A fetch over a fake node: `broadcast` decides eth_sendRawTransaction
  // ('silent' never answers; else a function returning a result or throwing a
  // JSON-RPC error); every request's method and signal are recorded.
  function fetchOver(node, broadcast, store) {
    const seen = [];
    let reachedResolve;
    const reached = new Promise((r) => (reachedResolve = r));
    const fetchFn = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      const entry = { method, hasSignal: init.signal !== undefined, signal: init.signal, registryAtSend: null, raw: null };
      seen.push(entry);
      if (method === 'eth_sendRawTransaction') {
        entry.registryAtSend = store ? store.map.get(PENDING_TX_KEY) ?? null : null;
        entry.raw = params[0];
        reachedResolve(entry);
        if (broadcast === 'silent') return new Promise(() => undefined);
        let body;
        try {
          body = { jsonrpc: '2.0', id, result: broadcast(params[0]) };
        } catch (e) {
          body = { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } };
        }
        return { ok: true, status: 200, json: async () => body };
      }
      let body;
      try {
        body = { jsonrpc: '2.0', id, result: await node.transport(method, params) };
      } catch (e) {
        body = { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } };
      }
      return { ok: true, status: 200, json: async () => body };
    };
    return { fetchFn, seen, reached };
  }
  const recordsOf = (store) => parseRegistry(store.map.get(PENDING_TX_KEY) ?? null).records;
  const evmQuote = (nonce) => ({ kind: 'evm', ...quoteLike({ nonce }), balance: 10n ** 18n, fee: 21_000n, total: 0n, simulation: { ok: true, returnData: '0x' } });

  check('BROADCAST_TIMEOUT_MS is 60 seconds and every sentence names it',
    BROADCAST_TIMEOUT_MS === 60_000 &&
      [catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 }), catalogEnglish('broadcast.tx.unknownUnlisted', { seconds: 60 }), catalogEnglish('broadcast.userop.unknown', { seconds: 60 }), catalogEnglish('broadcast.userop.unknownUnlisted', { seconds: 60 }), catalogEnglish('broadcast.unknown', { seconds: 60 })].every((x) => x.includes('within 60 seconds')));
  check('no outcome-unknown sentence says "not sent" or "nothing was sent"',
    [catalogEnglish('broadcast.unknown.title'), catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 }), catalogEnglish('broadcast.tx.unknownUnlisted', { seconds: 60 }), catalogEnglish('broadcast.userop.unknown', { seconds: 60 }), catalogEnglish('broadcast.userop.unknownUnlisted', { seconds: 60 }), catalogEnglish('broadcast.unknown', { seconds: 60 }), catalogEnglish('broadcast.handedOver')].every((x) => !NOT_SENT.test(x)));
  check('the listed sentence points at Pending on this phone and its 15-second check',
    catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 }).includes('Pending on this phone') && catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 }).includes('every 15 seconds') && /do not send it again/.test(catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 })));

  // 1. sendEvm, a node that never answers the broadcast.
  const node = fakeNode();
  const store = memoryStore();
  send.setPendingRecordStore(store);
  const events = [];
  const offSent = send.addEvmSentListener((e) => void events.push(e));
  const silent = fetchOver(node, 'silent', store);
  const savedFetch = globalThis.fetch;
  globalThis.fetch = silent.fetchFn;
  const quote = evmQuote(11n);
  mock.timers.enable({ apis: ['setTimeout'] });
  let err;
  let entry;
  try {
    const p = send.sendEvm(URL, signer, quote, null).then(() => null, (e) => e);
    entry = await Promise.race([silent.reached, realDelay(5_000).then(() => null)]);
    const hash = entry ? ethers.Transaction.from(entry.raw).hash.toLowerCase() : null;
    const atSend = entry?.registryAtSend ? parseRegistry(entry.registryAtSend).records : [];
    check('the transaction is recorded BEFORE the broadcast request is sent (the registry at the moment of the fetch)',
      atSend.length === 1 && atSend[0].hash === hash && atSend[0].nonce === '11' && atSend[0].action === 'send');
    check('the broadcast request carries an abort signal; nothing aborted yet', entry?.hasSignal === true && entry.signal.aborted === false);
    mock.timers.tick(BROADCAST_TIMEOUT_MS - 1);
    await flush();
    let settled = false;
    p.then(() => (settled = true));
    await flush();
    check('…still waiting one millisecond before the limit', settled === false);
    mock.timers.tick(1);
    err = await p;
    check('at 60 s: BroadcastOutcomeUnknownError for the transaction, listed', err?.name === 'BroadcastOutcomeUnknownError' && err.kind === 'tx' && err.hash === hash && err.recorded === true && err.chain === CHAIN);
    check('…its message is the outcome-unknown sentence', err?.message === catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 }));
    check('…the request was aborted', entry?.signal.aborted === true);
  } finally {
    mock.timers.reset();
  }
  check('the record stays (the card lists it)', recordsOf(store).length === 1 && recordsOf(store)[0].hash === err?.hash);
  const groups = nonceGroups(recordsOf(store), CHAIN, FROM);
  const shown = pending.pendingSectionView(parseRegistry(store.map.get(PENDING_TX_KEY)), CHAIN, FROM, []);
  check('…Pending on this phone shows its nonce group (Speed up / Cancel offered there)', groups.length === 1 && groups[0].nonce === '11' && shown.groups.length === 1 && shown.groups[0].group.latest.hash === err?.hash);
  const poolNode = fakeNode({ latestNonce: 11n, pendingNonce: 12n });
  poolNode.state.txs.set(err?.hash, null);
  const st = await groupStatus(nodeReader(poolNode.transport), groups[0]);
  check('…and the card\'s poll settles it as usual (here: waiting in the pool)', st.state === 'pending');
  const minedNode = fakeNode({ latestNonce: 12n, pendingNonce: 12n });
  minedNode.state.receipts.set(err?.hash, { block: 77n });
  const st2 = await groupStatus(nodeReader(minedNode.transport), groups[0]);
  check('…(or: included in block 77)', st2.state === 'mined' && st2.block === 77n);
  check('no sent listener fired (the spending recorder counts accepted sends only)', events.length === 0);
  const described = send.describeSendError(err, 'test ETH', 'test ETH');
  check('describeSendError: the outcome-unknown title and sentence, the hash in the technical line',
    described.title === catalogEnglish('broadcast.unknown.title') && described.detail.startsWith(catalogEnglish('broadcast.tx.unknown', { seconds: 60, poll: 15 })) && described.detail.includes(err?.hash ?? '#'));
  check('…never worded as not sent', !NOT_SENT.test(described.title) && !NOT_SENT.test(described.detail));
  check('isEndpointFailure is false for an unknown outcome (no failover = no second broadcast)', !isEndpointFailure(err) && !isEndpointFailure(new (await import('@shiba-wallet/chains-evm')).BroadcastTimeoutError('eth_sendRawTransaction', 60_000)));
  const worded = Object.assign(new Error('request timed out (aborted)'), { name: 'BroadcastTimeoutError' });
  check('…by name, whatever the wording: an unknown-outcome error that says "timed out" is still never an endpoint failure',
    !isEndpointFailure(worded) && !isEndpointFailure(Object.assign(new Error('timeout'), { name: 'BroadcastOutcomeUnknownError' })) &&
      !isEndpointFailure(Object.assign(new Error('aborted'), { name: 'BroadcastAlreadyHandedOverError' })) && isEndpointFailure(new Error('request timed out')));
  check('isBroadcastOutcomeUnknown recognises the wrapper and the engine\'s bare timeout', outcome.isBroadcastOutcomeUnknown(err) && outcome.isBroadcastOutcomeUnknown(new (await import('@shiba-wallet/chains-evm')).BroadcastTimeoutError('eth_sendRawTransaction', 60_000)) && !outcome.isBroadcastOutcomeUnknown(new Error('x')));

  // 2. The same quote is never broadcast again (nor an identical one).
  const before = silent.seen.filter((x) => x.method === 'eth_sendRawTransaction').length;
  const again = await send.sendEvm(URL, signer, quote, null).then(() => null, (e) => e);
  check('the same quote a second time: refused, no second broadcast request', again?.name === 'BroadcastAlreadyHandedOverError' && silent.seen.filter((x) => x.method === 'eth_sendRawTransaction').length === before);
  const twin = await send.sendEvm(URL, signer, evmQuote(11n), null).then(() => null, (e) => e);
  check('…nor a new quote object for the identical transaction (same signed hash)', twin?.name === 'BroadcastAlreadyHandedOverError' && silent.seen.filter((x) => x.method === 'eth_sendRawTransaction').length === before);
  check('…and the screens can ask before the device check', send.broadcastOutcomeUnknownFor(quote) === true && send.broadcastOutcomeUnknownFor(evmQuote(11n)) === false);
  const dAgain = send.describeSendError(again, 'test ETH', 'test ETH');
  check('…described with its own title, never as not sent', dAgain.title === catalogEnglish('broadcast.handedOver.title') && dAgain.detail === catalogEnglish('broadcast.handedOver') && !NOT_SENT.test(dAgain.detail));
  check('…and the record is untouched', recordsOf(store).length === 1);

  // 3. A node refusal leaves no record of the refused transaction.
  const refStore = memoryStore();
  send.setPendingRecordStore(refStore);
  const refusing = fetchOver(node, () => {
    throw new Error('transaction underpriced');
  }, refStore);
  globalThis.fetch = refusing.fetchFn;
  const q2 = evmQuote(12n);
  const refused = await send.sendEvm(URL, signer, q2, null).then(() => null, (e) => e);
  const rEntry = refusing.seen.find((x) => x.method === 'eth_sendRawTransaction');
  const rHash = ethers.Transaction.from(rEntry.raw).hash.toLowerCase();
  check('a refused broadcast: it WAS recorded before the request…', parseRegistry(rEntry.registryAtSend).records.some((r) => r.hash === rHash));
  check('…and the record is removed after the refusal: no card claims it was sent', recordsOf(refStore).length === 0);
  check('…the node\'s error is unchanged (its existing translation applies)', refused?.message === 'RPC error -32000: transaction underpriced (eth_sendRawTransaction)' && send.describeSendError(refused, 'test ETH', 'test ETH').title === send.TX_UNDERPRICED_TITLE);
  check('…no sent listener fired', events.length === 0);
  const okFetch = fetchOver(node, (raw) => ethers.Transaction.from(raw).hash, refStore);
  globalThis.fetch = okFetch.fetchFn;
  const retried = await send.sendEvm(URL, signer, q2, null);
  check('a refused quote stays usable (the rehearsal retry): accepted on the second approval, recorded once, one sent event',
    retried.txid.toLowerCase() === rHash && recordsOf(refStore).length === 1 && recordsOf(refStore)[0].hash === rHash && events.length === 1);
  check('…and the accepted broadcast also carried the signal; the reads did not', okFetch.seen.every((x) => x.hasSignal === (x.method === 'eth_sendRawTransaction')));

  // 4. A record that already existed (an earlier attempt with an unknown
  // outcome) is never removed by a later refusal of the same transaction.
  const keepStore = memoryStore({ [PENDING_TX_KEY]: store.map.get(PENDING_TX_KEY) });
  send.setPendingRecordStore(keepStore);
  const knownFetch = fetchOver(node, () => {
    throw new Error('already known');
  }, keepStore);
  globalThis.fetch = knownFetch.fetchFn;
  const otherSigner = await send.sendEvmWithSignature(URL, FROM, quote, (() => {
    const tx = ethers.Transaction.from(entry.raw);
    return { yParity: tx.signature.yParity, r: ethers.getBytes(tx.signature.r), s: ethers.getBytes(tx.signature.s) };
  })(), null).then(() => null, (e) => e);
  check('a quote marked unknown is refused on the cold path too (same quote object)', otherSigner?.name === 'BroadcastAlreadyHandedOverError', String(otherSigner?.message));
  const sameTx = (() => {
    const tx = ethers.Transaction.from(entry.raw);
    return { yParity: tx.signature.yParity, r: ethers.getBytes(tx.signature.r), s: ethers.getBytes(tx.signature.s) };
  })();
  const coldTwin = await send.sendEvmWithSignature(URL, FROM, evmQuote(11n), sameTx, null).then(() => null, (e) => e);
  check('…and by its hash with a fresh quote object', coldTwin?.name === 'BroadcastAlreadyHandedOverError' && knownFetch.seen.filter((x) => x.method === 'eth_sendRawTransaction').length === 0);
  const q13 = evmQuote(13n);
  const pre = txRecordFromQuote(FROM, q13, ethers.Transaction.from((await (async () => {
    // The hash sendEvm will produce for q13 (deterministic RFC 6979 signing): from an accepted twin run on a scratch store.
    const scratch = memoryStore();
    send.setPendingRecordStore(scratch);
    const f = fetchOver(node, (raw) => ethers.Transaction.from(raw).hash, scratch);
    globalThis.fetch = f.fetchFn;
    await send.sendEvm(URL, signer, evmQuote(13n), null);
    return f.seen.find((x) => x.method === 'eth_sendRawTransaction').raw;
  })())).hash, T0);
  const existedStore = memoryStore({ [PENDING_TX_KEY]: JSON.stringify({ version: 1, records: [pre] }) });
  send.setPendingRecordStore(existedStore);
  // Slice p31-10: "already known" is no longer a refusal (it is go-ethereum's answer when the node holds this very
  // transaction, so it counts as an acceptance); the refusal here is "transaction underpriced", and the node does not
  // know the transaction by its hash (the fake node answers null), so it stays a refusal.
  globalThis.fetch = fetchOver(node, () => {
    throw new Error('transaction underpriced');
  }, existedStore).fetchFn;
  const knownErr = await send.sendEvm(URL, signer, q13, null).then(() => null, (e) => e);
  check('a refusal of a transaction whose record already existed keeps that record (it may be pending)', /transaction underpriced/.test(knownErr?.message ?? '') && recordsOf(existedStore).length === 1 && recordsOf(existedStore)[0].hash === pre.hash && recordsOf(existedStore)[0].sentAt === T0);

  // 5. A speed-up whose broadcast never gets an answer.
  const rStore = memoryStore();
  const origR = rec(20, { hash: H(20) });
  await recordPendingTransaction(origR, rStore);
  const rGroup = nonceGroups([origR], CHAIN, FROM)[0];
  const rNode = fakeNode({ latestNonce: 20n, pendingNonce: 21n });
  rNode.state.txs.set(H(20), null);
  const rQuote = await send.prepareEvmReplacement(URL, rGroup, 'speed-up', CHAIN, { transport: rNode.transport });
  const rSilent = fetchOver(rNode, 'silent', rStore);
  mock.timers.enable({ apis: ['setTimeout'] });
  let rErr;
  try {
    const p = send.sendEvmReplacement(URL, signer, rQuote, null, { transport: httpTransport(URL, rSilent.fetchFn), store: rStore, now: () => T0 + 900 }).then(() => null, (e) => e);
    const e = await Promise.race([rSilent.reached, realDelay(5_000).then(() => null)]);
    const at = e?.registryAtSend ? parseRegistry(e.registryAtSend).records : [];
    check('a speed-up is recorded, linked to the original, before its broadcast', at.length === 2 && at.some((r) => r.action === 'speed-up' && r.replaces === H(20)));
    mock.timers.tick(BROADCAST_TIMEOUT_MS);
    rErr = await p;
  } finally {
    mock.timers.reset();
  }
  check('…no answer: outcome unknown (not a "Not replaced" refusal), the speed-up stays listed', rErr?.name === 'BroadcastOutcomeUnknownError' && recordsOf(rStore).length === 2);
  check('…the card shows both hashes (the waiting line)', /^Speed-up sent: /.test(pending.replacementWaitingSentence(nonceGroups(recordsOf(rStore), CHAIN, FROM)[0]) ?? ''));
  const rAgain = await send.sendEvmReplacement(URL, signer, rQuote, null, { transport: rNode.transport, store: rStore }).then(() => null, (e) => e);
  check('…and the replacement quote is not sendable again', rAgain?.message === REPLACEMENT_QUOTE_USED);
  // The identical speed-up again (a new quote, the same signed transaction): refused by its hash.
  const rTwin = await send.prepareEvmReplacement(URL, rGroup, 'speed-up', CHAIN, { transport: rNode.transport });
  const rTwinErr = await send.sendEvmReplacement(URL, signer, rTwin, null, { transport: httpTransport(URL, rSilent.fetchFn), store: rStore }).then(() => null, (e) => e);
  check('…nor an identical speed-up from a fresh quote (same signed hash)', rTwinErr?.name === 'BroadcastAlreadyHandedOverError');
  // A refused speed-up leaves the original only.
  const uStore = memoryStore();
  const origU = rec(21, { hash: H(21) });
  await recordPendingTransaction(origU, uStore);
  const uGroup = nonceGroups([origU], CHAIN, FROM)[0];
  const uNode = fakeNode({ latestNonce: 21n, pendingNonce: 22n });
  uNode.state.txs.set(H(21), null);
  const uQuote = await send.prepareEvmReplacement(URL, uGroup, 'speed-up', CHAIN, { transport: uNode.transport });
  const under = fetchOver(uNode, () => {
    throw new Error('replacement transaction underpriced');
  }, uStore);
  const uErr = await send.sendEvmReplacement(URL, signer, uQuote, null, { transport: httpTransport(URL, under.fetchFn), store: uStore }).then(() => null, (e) => e);
  check('a refused speed-up: recorded before the request, removed after, the original kept, "Not replaced" sentence',
    parseRegistry(under.seen.find((x) => x.method === 'eth_sendRawTransaction').registryAtSend).records.length === 2 &&
      recordsOf(uStore).length === 1 && recordsOf(uStore)[0].hash === H(21) && uErr?.message === REPLACEMENT_UNDERPRICED_SENTENCE);

  // 6. Reads keep no time limit: a receipt read that never answers is still
  // waiting after ten minutes, with no signal on its request.
  const readFetch = { seen: [] };
  const neverRead = async (url, init) => {
    readFetch.seen.push({ method: JSON.parse(init.body).method, hasSignal: init.signal !== undefined });
    return new Promise(() => undefined);
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  let readSettled = false;
  try {
    const t = httpTransport(URL, neverRead);
    t('eth_call', [{ to: TO, data: '0x' }, 'latest']).then(() => (readSettled = true), () => (readSettled = true));
    t('eth_getTransactionReceipt', [H(1)]).then(() => (readSettled = true), () => (readSettled = true));
    await flush();
    mock.timers.tick(10 * 60_000);
    await flush();
  } finally {
    mock.timers.reset();
  }
  check('reads (eth_call, a receipt) keep no time limit: still waiting after ten minutes, no signal', readSettled === false && readFetch.seen.length >= 2 && readFetch.seen.every((x) => x.hasSignal === false));

  offSent();
  send.setPendingRecordStore(null);
  globalThis.fetch = savedFetch;
}

// ---------------------------------------------------------------------------
console.log('check-pending: an HTTP 5xx or a dropped connection is an open outcome, and spending limits count before the broadcast (bounded-broadcast follow-ups)');
// ---------------------------------------------------------------------------
// The engine's real httpTransport over a fake fetch: a 502 answer, a fetch
// that rejects (a dropped connection) and an answer that is not JSON on
// eth_sendRawTransaction are open outcomes (the record stays, the spend stays
// counted); a JSON-RPC error and an HTTP 400 stay definite refusals (the
// record and the count this attempt made are removed). The app's spending
// recorder (spending-policy.ts installSpendingRecorder) is installed over an
// in-memory store with a native-coin limit that counts fees.
{
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const { isEndpointFailure } = await import('../src/config/endpoint-probe.ts');
  const { httpTransport } = await import('@shiba-wallet/chains-evm');
  const spending = await import('../src/wallet/spending-policy.ts');
  const NOT_SENT = /not sent|nothing was sent|could not be sent|was not sent/i;
  const recordsOf = (store) => parseRegistry(store.map.get(PENDING_TX_KEY) ?? null).records;
  const evmQuote = (nonce) => ({ kind: 'evm', ...quoteLike({ nonce }), balance: 10n ** 18n, fee: 21_000n, total: 0n, simulation: { ok: true, returnData: '0x' } });
  const answer = (id, body) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, ...body }) });
  const spendStore = memoryStore();
  const scope = { chain: CHAIN, owner: FROM };
  await saveSpendingPolicy(scope, { token: NATIVE_TOKEN, symbol: 'test ETH', decimals: 18, cap: 10n ** 18n, windowSeconds: 86400, countFees: true }, [NATIVE_TOKEN], { store: spendStore });
  const uninstall = spending.installSpendingRecorder(spendStore);
  const spendRecords = async () => (await spending.listSpendRecords(scope, spendStore)).records;
  const countedFor = async (hash) => (await spendRecords()).filter((r) => r.ref.toLowerCase() === hash.toLowerCase());
  // A fetch over a fake node; `onBroadcast(raw, id)` answers eth_sendRawTransaction
  // (a Response-like object, or it throws). The spend history at the moment
  // of the broadcast request is captured.
  function fetchWith(node, onBroadcast) {
    const seen = [];
    const fetchFn = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      if (method === 'eth_sendRawTransaction') {
        const hash = ethers.Transaction.from(params[0]).hash.toLowerCase();
        seen.push({ raw: params[0], hash, countedAtSend: await countedFor(hash) });
        return onBroadcast(params[0], id);
      }
      try {
        return answer(id, { result: await node.transport(method, params) });
      } catch (e) {
        return answer(id, { error: { code: -32000, message: e.message } });
      }
    };
    return { fetchFn, seen };
  }
  const savedFetch = globalThis.fetch;
  const store = memoryStore();
  send.setPendingRecordStore(store);
  const node = fakeNode();
  const sentEvents = [];
  const offSent = send.addEvmSentListener((e) => void sentEvents.push(e));

  // A. HTTP 502.
  const f502 = fetchWith(node, async () => ({ ok: false, status: 502, json: async () => ({}) }));
  globalThis.fetch = f502.fetchFn;
  const q1 = evmQuote(31n);
  const e1 = await send.sendEvm(URL, signer, q1, null).then(() => null, (e) => e);
  const h1 = f502.seen[0]?.hash;
  check('HTTP 502 on eth_sendRawTransaction: BroadcastOutcomeUnknownError (reason server-error) under the device hash, listed',
    e1?.name === 'BroadcastOutcomeUnknownError' && e1.reason === 'server-error' && e1.hash === h1 && e1.kind === 'tx' && e1.recorded === true, String(e1?.message));
  check('…its message is the open sentence (a server error or a dropped connection; the endpoint may have accepted it), never the 60-second one',
    e1?.message === catalogEnglish('broadcast.tx.open', { poll: 15 }) && /may have accepted it/.test(e1.message) && !/within 60 seconds/.test(e1.message) && !NOT_SENT.test(e1.message));
  check('…the record stays (Pending on this phone lists it)', recordsOf(store).some((r) => r.hash === h1));
  const d1 = send.describeSendError(e1, 'test ETH', 'test ETH');
  check('describeSendError: "No usable answer from the network.", the open sentence, the hash and the raw cause (HTTP 502) in the technical line, never "not sent"',
    d1.title === catalogEnglish('broadcast.open.title') && d1.title === 'No usable answer from the network.' && d1.detail.startsWith(catalogEnglish('broadcast.tx.open', { poll: 15 })) &&
      d1.detail.includes('RPC HTTP error 502 for eth_sendRawTransaction') && d1.detail.includes(h1 ?? '#') && !NOT_SENT.test(d1.title + d1.detail), d1.detail);
  check('…no endpoint failover (by name, the engine\'s error and the wrapper)', !isEndpointFailure(e1) &&
    !isEndpointFailure(Object.assign(new Error('RPC HTTP error 502 for eth_sendRawTransaction'), { name: 'BroadcastUnansweredError' })));
  const e1again = await send.sendEvm(URL, signer, q1, null).then(() => null, (e) => e);
  check('…and the same quote is never broadcast again', e1again?.name === 'BroadcastAlreadyHandedOverError' && f502.seen.length === 1);
  const c1 = await countedFor(h1);
  check('SPENDING: the open outcome is counted before the broadcast (value and worst-case fee, under the device hash) and stays counted',
    f502.seen[0]?.countedAtSend.length === 2 && c1.length === 2 && c1.find((r) => r.kind === 'transfer')?.amount === q1.amount && c1.find((r) => r.kind === 'fee')?.amount === q1.fee);
  check('…no sent listener fired (the acceptance channel still means "accepted")', sentEvents.length === 0);

  // B. A dropped connection (Expo's FetchError: "fetch failed: …").
  const fDrop = fetchWith(node, async () => {
    throw Object.assign(new Error('fetch failed: java.net.SocketException: Connection reset'), { name: 'FetchError' });
  });
  globalThis.fetch = fDrop.fetchFn;
  const e2 = await send.sendEvm(URL, signer, evmQuote(32n), null).then(() => null, (e) => e);
  const h2 = fDrop.seen[0]?.hash;
  check('a dropped connection on the broadcast: open outcome (reason connection), listed, the raw cause kept', e2?.name === 'BroadcastOutcomeUnknownError' && e2.reason === 'connection' &&
    recordsOf(store).some((r) => r.hash === h2) && /Connection reset/.test(e2.technical) && e2.message === catalogEnglish('broadcast.tx.open', { poll: 15 }));
  check('…counted and kept', (await countedFor(h2)).length === 2);
  check('…never an endpoint failure (no second broadcast elsewhere)', !isEndpointFailure(e2));

  // C. An answer that is not JSON (a proxy's HTML page on a 200).
  const fHtml = fetchWith(node, async () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>') }));
  globalThis.fetch = fHtml.fetchFn;
  const e3 = await send.sendEvm(URL, signer, evmQuote(33n), null).then(() => null, (e) => e);
  check('an unreadable answer: open outcome (reason connection), listed, counted', e3?.name === 'BroadcastOutcomeUnknownError' && e3.reason === 'connection' &&
    recordsOf(store).some((r) => r.hash === fHtml.seen[0]?.hash) && (await countedFor(fHtml.seen[0]?.hash ?? '#')).length === 2);

  // D. HTTP 400 and E. a JSON-RPC error stay definite refusals: the record and the count are removed.
  const f400 = fetchWith(node, async () => ({ ok: false, status: 400, json: async () => ({}) }));
  globalThis.fetch = f400.fetchFn;
  const e4 = await send.sendEvm(URL, signer, evmQuote(34n), null).then(() => null, (e) => e);
  const h4 = f400.seen[0]?.hash;
  check('HTTP 400: a definite refusal worded as before (record removed)', e4?.message === 'RPC HTTP error 400 for eth_sendRawTransaction' && e4.name === 'Error' && !recordsOf(store).some((r) => r.hash === h4));
  check('…the spend WAS counted at the broadcast request, and is released after the refusal', f400.seen[0]?.countedAtSend.length === 2 && (await countedFor(h4)).length === 0);
  const fRpc = fetchWith(node, async (_raw, id) => answer(id, { error: { code: -32000, message: 'nonce too low' } }));
  globalThis.fetch = fRpc.fetchFn;
  const e5 = await send.sendEvm(URL, signer, evmQuote(35n), null).then(() => null, (e) => e);
  const h5 = fRpc.seen[0]?.hash;
  check('a parsed JSON-RPC error: a definite refusal (the node answered), record removed, spend released',
    e5?.message === 'RPC error -32000: nonce too low (eth_sendRawTransaction)' && !recordsOf(store).some((r) => r.hash === h5) &&
      fRpc.seen[0]?.countedAtSend.length === 2 && (await countedFor(h5)).length === 0);

  // F. Accepted: counted once although the sent listener records too, also
  // when the node returns the hash in another case or a different hash.
  const fOk = fetchWith(node, async (raw, id) => answer(id, { result: ethers.Transaction.from(raw).hash }));
  globalThis.fetch = fOk.fetchFn;
  const q6 = evmQuote(36n);
  const r6 = await send.sendEvm(URL, signer, q6, null);
  await spending.flushSpendingWrites();
  check('accepted: counted ONCE (before the broadcast; the sent listener finds it and adds nothing)', sentEvents.length === 1 && (await countedFor(r6.txid)).length === 2);
  const fUpper = fetchWith(node, async (raw, id) => answer(id, { result: `0x${ethers.Transaction.from(raw).hash.slice(2).toUpperCase()}` }));
  globalThis.fetch = fUpper.fetchFn;
  const r7 = await send.sendEvm(URL, signer, evmQuote(37n), null);
  await spending.flushSpendingWrites();
  check('…the node\'s hash in upper case: still once', sentEvents.length === 2 && (await countedFor(r7.txid)).length === 2);
  const OTHER = H(424242);
  const fOther = fetchWith(node, async (_raw, id) => answer(id, { result: OTHER }));
  globalThis.fetch = fOther.fetchFn;
  await send.sendEvm(URL, signer, evmQuote(38n), null);
  await spending.flushSpendingWrites();
  check('…a node that returns a DIFFERENT hash: the count moves to it, still once (no record left under the device hash)',
    sentEvents.length === 3 && (await countedFor(OTHER)).length === 2 && (await countedFor(fOther.seen[0]?.hash ?? '#')).length === 0);

  // G. A replacement counts its fee only, before its broadcast, kept on an open outcome.
  const rStore = memoryStore();
  const orig = rec(40, { hash: H(40) });
  await recordPendingTransaction(orig, rStore);
  const rGroup = nonceGroups([orig], CHAIN, FROM)[0];
  const rNode = fakeNode({ latestNonce: 40n, pendingNonce: 41n });
  rNode.state.txs.set(H(40), null);
  const rQuote = await send.prepareEvmReplacement(URL, rGroup, 'speed-up', CHAIN, { transport: rNode.transport });
  const rFetch = fetchWith(rNode, async () => ({ ok: false, status: 503, json: async () => ({}) }));
  const rErr = await send.sendEvmReplacement(URL, signer, rQuote, null, { transport: httpTransport(URL, rFetch.fetchFn), store: rStore }).then(() => null, (e) => e);
  const rHash = rFetch.seen[0]?.hash;
  const rc = await countedFor(rHash ?? '#');
  check('a speed-up answered HTTP 503: open outcome (not "Not replaced"), listed, its FEE counted (never the value again)',
    rErr?.name === 'BroadcastOutcomeUnknownError' && rErr.reason === 'server-error' && recordsOf(rStore).length === 2 &&
      rc.length === 1 && rc[0].kind === 'fee' && rc[0].amount === rQuote.fee);
  const aStore = memoryStore();
  const origA = rec(41, { hash: H(41) });
  await recordPendingTransaction(origA, aStore);
  const aNode = fakeNode({ latestNonce: 41n, pendingNonce: 42n });
  aNode.state.txs.set(H(41), null);
  const aQuote = await send.prepareEvmReplacement(URL, nonceGroups([origA], CHAIN, FROM)[0], 'cancel', CHAIN, { transport: aNode.transport });
  const aSent = await send.sendEvmReplacement(URL, signer, aQuote, null, { transport: aNode.transport, store: aStore });
  const aIn = replacementSpendingInput({ fee: aQuote.fee, from: FROM });
  await spending.recordAcceptedSpend({ scope, spender: aIn.spender, calls: aIn.calls, fee: aIn.fee, ref: aSent.txid, store: spendStore });
  check('an accepted cancellation + the screen\'s own recordAcceptedSpend: its fee counted once', (await countedFor(aSent.txid)).length === 1);

  // H. A settled nonce releases what can never be included (no network read of its own).
  const settle = async (outcomeTx, txs) => {
    const pStore = memoryStore();
    for (const t of txs) await recordPendingTransaction(t, pStore);
    const sNode = fakeNode({ latestNonce: 61n, pendingNonce: 61n });
    sNode.state.receipts.set(outcomeTx, { block: 99n });
    sNode.state.txs.set(outcomeTx, 99n);
    const before = sNode.calls.length;
    await refreshAccountPending({ reader: nodeReader(sNode.transport), chain: CHAIN, from: FROM, store: pStore });
    return sNode.calls.length - before;
  };
  const spendAs = (ref, value, fee) => spending.recordAcceptedSpend({ scope, spender: FROM, calls: value > 0n ? [{ to: TO, value }] : [], fee, ref, store: spendStore });
  // Cancelled: the original (value 7, fee 3) and its cancellation (fee 5) mined.
  await spendAs(H(50), 7n, 3n);
  await spendAs(H(51), 0n, 5n);
  const cOrig = rec(60, { hash: H(50) });
  const cCancel = rec(60, { hash: H(51), to: FROM_L, amount: 0n, sentAt: T0 + 61 }, { action: 'cancel', replaces: H(50) });
  await settle(H(51), [cOrig, cCancel]);
  check('a nonce that went to the CANCELLATION: every record of the original is released, the cancellation\'s fee stays',
    (await countedFor(H(50))).length === 0 && (await countedFor(H(51))).length === 1);
  // Replaced: the original (value 7, fee 3) and a speed-up (fee 5) mined.
  await spendAs(H(52), 7n, 3n);
  await spendAs(H(53), 0n, 5n);
  const sOrig = rec(60, { hash: H(52) });
  const sUp = rec(60, { hash: H(53), sentAt: T0 + 61 }, { action: 'speed-up', replaces: H(52) });
  await settle(H(53), [sOrig, sUp]);
  const kept52 = await countedFor(H(52));
  check('a nonce that went to the SPEED-UP: the original\'s value stays counted (the speed-up re-sent it), only its fee is released',
    kept52.length === 1 && kept52[0].kind === 'transfer' && kept52[0].amount === 7n && (await countedFor(H(53))).length === 1);
  // Superseded: two ordinary sends, the second mined.
  await spendAs(H(54), 7n, 3n);
  await spendAs(H(55), 9n, 3n);
  await settle(H(55), [rec(60, { hash: H(54) }), rec(60, { hash: H(55), sentAt: T0 + 61 })]);
  check('a nonce that went to ANOTHER ordinary send: the losing send is released entirely, the included one stays',
    (await countedFor(H(54))).length === 0 && (await countedFor(H(55))).length === 2);
  // A single broadcast included: nothing released.
  await spendAs(H(56), 7n, 3n);
  await settle(H(56), [rec(60, { hash: H(56) })]);
  check('a nonce with a single broadcast included: nothing released', (await countedFor(H(56))).length === 2);
  check('…the release reads nothing from the network beyond the settle\'s own reads (releaseSettledSpend takes only the event)',
    spending.releaseSettledSpend.length >= 1 && !/fetch|transport|reader/.test(spending.releaseSettledSpend.toString()));

  uninstall();
  offSent();
  send.setPendingRecordStore(null);
  globalThis.fetch = savedFetch;
}

// ---------------------------------------------------------------------------
console.log('check-pending: an error answer is "not sent" only without evidence that the node holds the transaction (slice p31-10)');
// ---------------------------------------------------------------------------
// send.ts broadcastRecorded after a JSON-RPC error or an HTTP 4xx answer to
// eth_sendRawTransaction: "already known" is an acceptance; any other error
// is followed by ONE eth_getTransactionByHash for the device-computed hash at
// the same node (bounded by BROADCAST_LOOKUP_TIMEOUT_MS): found = accepted,
// null = a refusal as before, a failed lookup = a refusal as before except
// after "nonce too low" (an open outcome, reason 'nonce-used'). The engine's
// real httpTransport over a fake fetch; the app's real spending recorder over
// an in-memory store, with a native-coin limit that counts fees.
{
  const { mock } = await import('node:test');
  const { httpTransport, BROADCAST_TIMEOUT_MS } = await import('@shiba-wallet/chains-evm');
  const outcome = await import('../src/wallet/broadcast-outcome.ts');
  const { isEndpointFailure } = await import('../src/config/endpoint-probe.ts');
  const spending = await import('../src/wallet/spending-policy.ts');
  const realSetTimeout = globalThis.setTimeout;
  const realDelay = (ms) => new Promise((r) => realSetTimeout(r, ms));
  const flush = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  };
  const NOT_SENT = /not sent|nothing was sent|could not be sent|was not sent/i;
  const recordsOf = (store) => parseRegistry(store.map.get(PENDING_TX_KEY) ?? null).records;
  const evmQuote = (nonce) => ({ kind: 'evm', ...quoteLike({ nonce }), balance: 10n ** 18n, fee: 21_000n, total: 0n, simulation: { ok: true, returnData: '0x' } });
  const spendStore = memoryStore();
  const scope = { chain: CHAIN, owner: FROM };
  await saveSpendingPolicy(scope, { token: NATIVE_TOKEN, symbol: 'test ETH', decimals: 18, cap: 10n ** 18n, windowSeconds: 86400, countFees: true }, [NATIVE_TOKEN], { store: spendStore });
  const uninstall = spending.installSpendingRecorder(spendStore);
  const countedFor = async (hash) => {
    await spending.flushSpendingWrites();
    return (await spending.listSpendRecords(scope, spendStore)).records.filter((r) => r.ref.toLowerCase() === hash.toLowerCase());
  };
  const rpcError = (message) => ({ error: { code: -32000, message } });
  // A fetch over a fake node. `onBroadcast(hash)` answers eth_sendRawTransaction
  // ({ result } or { error }); `onLookup(hash)` answers eth_getTransactionByHash
  // ({ result } or { error }, or 'silent' = never answers). Every other method
  // goes to the fake node. Each request is recorded with its method, its
  // parameters, whether it carried an abort signal, and (for the broadcast)
  // the spend history at that moment.
  function nodeFetch(node, onBroadcast, onLookup) {
    const seen = [];
    let lookupResolve;
    const lookupReached = new Promise((r) => (lookupResolve = r));
    const fetchFn = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      const entry = { method, params, hasSignal: init.signal !== undefined };
      seen.push(entry);
      let body;
      if (method === 'eth_sendRawTransaction') {
        entry.hash = ethers.Transaction.from(params[0]).hash.toLowerCase();
        entry.countedAtSend = await countedFor(entry.hash);
        body = onBroadcast(entry.hash);
      } else if (method === 'eth_getTransactionByHash') {
        lookupResolve(entry);
        if (onLookup === 'silent') return new Promise(() => undefined);
        body = onLookup(params[0]);
      } else {
        try {
          body = { result: await node.transport(method, params) };
        } catch (e) {
          body = rpcError(e.message);
        }
      }
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, ...body }) };
    };
    const lookups = () => seen.filter((x) => x.method === 'eth_getTransactionByHash');
    const broadcastHash = () => seen.find((x) => x.method === 'eth_sendRawTransaction')?.hash;
    return { fetchFn, seen, lookups, broadcastHash, lookupReached };
  }
  const found = (hash) => ({ result: { hash, blockNumber: null, nonce: '0x0' } });
  const savedFetch = globalThis.fetch;
  const store = memoryStore();
  send.setPendingRecordStore(store);
  const node = fakeNode();
  const sentEvents = [];
  const offSent = send.addEvmSentListener((e) => void sentEvents.push(e));
  const run = async (nonce, onBroadcast, onLookup) => {
    const f = nodeFetch(node, onBroadcast, onLookup);
    globalThis.fetch = f.fetchFn;
    const quote = evmQuote(nonce);
    const before = sentEvents.length;
    let result = null;
    let error = null;
    try {
      result = await send.sendEvm(URL, signer, quote, null);
    } catch (e) {
      error = e;
    }
    return { f, quote, result, error, hash: f.broadcastHash(), sent: sentEvents.length - before };
  };

  check('BROADCAST_LOOKUP_TIMEOUT_MS is 5 seconds, far below the 60-second broadcast bound',
    outcome.BROADCAST_LOOKUP_TIMEOUT_MS === 5_000 && outcome.BROADCAST_LOOKUP_TIMEOUT_MS < BROADCAST_TIMEOUT_MS);
  check('nodeSaysAlreadyKnown: exactly go-ethereum\'s and reth\'s whole message "already known", bare or as the engine throws it',
    send.nodeSaysAlreadyKnown(new Error('RPC error -32000: already known (eth_sendRawTransaction)')) &&
      send.nodeSaysAlreadyKnown(new Error('already known')) && send.nodeSaysAlreadyKnown(new Error('RPC error -32000: Already Known (eth_sendRawTransaction)')) &&
      !send.nodeSaysAlreadyKnown(new Error('RPC error -32000: transaction already known to peer (eth_sendRawTransaction)')) &&
      !send.nodeSaysAlreadyKnown(new Error('RPC error -32000: nonce too low (eth_sendRawTransaction)')) &&
      !send.nodeSaysAlreadyKnown(new Error('RPC error -32000: already known (eth_call)')) && !send.nodeSaysAlreadyKnown(null));
  check('nodeSaysNonceTooLow: go-ethereum\'s wording, also with its detail', send.nodeSaysNonceTooLow(new Error('RPC error -32000: nonce too low: next nonce 6, tx nonce 5 (eth_sendRawTransaction)')) &&
    !send.nodeSaysNonceTooLow(new Error('RPC error -32000: nonce too high (eth_sendRawTransaction)')));

  // 1. "already known": accepted, without a lookup.
  const a = await run(201n, () => rpcError('already known'), () => { throw new Error('no lookup expected'); });
  check('"already known": sendEvm returns the device-computed hash (no error), the sent listeners fire once',
    a.error === null && a.result?.txid === a.hash && a.sent === 1, String(a.error?.message));
  check('…no lookup was made (the wording alone is evidence)', a.f.lookups().length === 0);
  check('…the record stays', recordsOf(store).some((r) => r.hash === a.hash));
  const ca = await countedFor(a.hash);
  check('…SPENDING: counted at the broadcast, counted ONCE after (the acceptance bookkeeping; the sent listener adds nothing)',
    a.f.seen.find((x) => x.method === 'eth_sendRawTransaction')?.countedAtSend.length === 2 && ca.length === 2);

  // 2. Another error, the transaction found by its hash: accepted.
  const b = await run(202n, () => rpcError('internal error'), (h) => found(h));
  check('an error answer, then the transaction found by its hash: accepted (the device hash, one sent event)',
    b.error === null && b.result?.txid === b.hash && b.sent === 1, String(b.error?.message));
  check('…exactly ONE lookup, of the device-computed hash, at the same node, with no abort signal of its own',
    b.f.lookups().length === 1 && b.f.lookups()[0].params[0] === b.hash && b.f.lookups()[0].hasSignal === false);
  check('…the record stays, the spend is counted once', recordsOf(store).some((r) => r.hash === b.hash) && (await countedFor(b.hash)).length === 2);

  // 3. Another error, null: a refusal exactly as before.
  const c = await run(203n, () => rpcError('transaction underpriced'), () => ({ result: null }));
  check('an error answer, then null: the original error unchanged, its translation applies',
    c.error?.message === 'RPC error -32000: transaction underpriced (eth_sendRawTransaction)' && c.error.name === 'Error' &&
      send.describeSendError(c.error, 'test ETH', 'test ETH').title === send.TX_UNDERPRICED_TITLE && c.sent === 0);
  check('…one lookup was made; the record this attempt created is removed', c.f.lookups().length === 1 && !recordsOf(store).some((r) => r.hash === c.hash));
  check('…SPENDING: counted at the broadcast, released after the refusal',
    c.f.seen.find((x) => x.method === 'eth_sendRawTransaction')?.countedAtSend.length === 2 && (await countedFor(c.hash)).length === 0);
  const cAgain = await (async () => {
    const f = nodeFetch(node, (h) => ({ result: h }), () => ({ result: null }));
    globalThis.fetch = f.fetchFn;
    return send.sendEvm(URL, signer, c.quote, null).then((r) => r, (e) => e);
  })();
  check('…and the refused quote stays usable (it was not marked as handed over)', cAgain?.txid === c.hash);

  // 4. "nonce too low", found: accepted.
  const d = await run(204n, () => rpcError('nonce too low: next nonce 205, tx nonce 204'), (h) => found(h));
  check('"nonce too low", then found by its hash: accepted (this very transaction used the nonce)',
    d.error === null && d.result?.txid === d.hash && d.sent === 1 && recordsOf(store).some((r) => r.hash === d.hash) && (await countedFor(d.hash)).length === 2, String(d.error?.message));

  // 5. "nonce too low", null: a refusal as before.
  const e5 = await run(205n, () => rpcError('nonce too low: next nonce 206, tx nonce 205'), () => ({ result: null }));
  check('"nonce too low", then null: a refusal as before (error unchanged, record removed, spend released)',
    e5.error?.message === 'RPC error -32000: nonce too low: next nonce 206, tx nonce 205 (eth_sendRawTransaction)' && e5.sent === 0 &&
      !recordsOf(store).some((r) => r.hash === e5.hash) && (await countedFor(e5.hash)).length === 0);

  // 6. "nonce too low", the lookup failed: an open outcome.
  const f6 = await run(206n, () => rpcError('nonce too low: next nonce 207, tx nonce 206'), () => rpcError('header not found'));
  check('"nonce too low", then the lookup failed: BroadcastOutcomeUnknownError (reason nonce-used), listed, under the device hash',
    f6.error?.name === 'BroadcastOutcomeUnknownError' && f6.error.reason === 'nonce-used' && f6.error.kind === 'tx' && f6.error.recorded === true &&
      f6.error.hash === f6.hash && f6.error.chain === CHAIN && f6.sent === 0, String(f6.error?.message));
  check('…its message is the nonce-used sentence; the technical line keeps the node\'s answer and why the lookup failed',
    f6.error?.message === catalogEnglish('broadcast.tx.nonceUsed', { poll: 15 }) && /nonce too low/.test(f6.error.technical) && /header not found/.test(f6.error.technical));
  check('…the record stays and the spend stays counted', recordsOf(store).some((r) => r.hash === f6.hash) && (await countedFor(f6.hash)).length === 2);
  const d6 = send.describeSendError(f6.error, 'test ETH', 'test ETH');
  check('…describeSendError: its own title and sentence, the hash in the technical line, never "not sent"',
    d6.title === catalogEnglish('broadcast.nonceUsed.title') && d6.detail.startsWith(catalogEnglish('broadcast.tx.nonceUsed', { poll: 15 })) && d6.detail.includes(f6.hash ?? '#') &&
      !NOT_SENT.test(d6.title + d6.detail), d6.detail);
  check('…never an endpoint failure (no failover, no second broadcast elsewhere)', !isEndpointFailure(f6.error));
  const f6again = await (async () => {
    const f = nodeFetch(node, (h) => ({ result: h }), () => ({ result: null }));
    globalThis.fetch = f.fetchFn;
    const r = await send.sendEvm(URL, signer, f6.quote, null).then(() => null, (e) => e);
    return { r, broadcasts: f.seen.filter((x) => x.method === 'eth_sendRawTransaction').length };
  })();
  check('…and the same quote is never broadcast again', f6again.r?.name === 'BroadcastAlreadyHandedOverError' && f6again.broadcasts === 0);

  // 7. Another error, the lookup failed: a refusal as before.
  const g = await run(207n, () => rpcError('insufficient funds for gas * price + value'), () => rpcError('header not found'));
  check('another error, then the lookup failed: a refusal as before (error unchanged, record removed, spend released)',
    g.error?.message === 'RPC error -32000: insufficient funds for gas * price + value (eth_sendRawTransaction)' && g.f.lookups().length === 1 &&
      !recordsOf(store).some((r) => r.hash === g.hash) && (await countedFor(g.hash)).length === 0);
  // HTTP 400, the lookup failed with an HTTP error too.
  const h400 = nodeFetch(node, () => null, () => rpcError('x'));
  globalThis.fetch = async (url, init) => {
    const { method } = JSON.parse(init.body);
    if (method === 'eth_sendRawTransaction') {
      await h400.fetchFn(url, init);
      return { ok: false, status: 400, json: async () => ({}) };
    }
    if (method === 'eth_getTransactionByHash') {
      await h400.fetchFn(url, init);
      return { ok: false, status: 429, json: async () => ({}) };
    }
    return h400.fetchFn(url, init);
  };
  const e400 = await send.sendEvm(URL, signer, evmQuote(208n), null).then(() => null, (e) => e);
  const hash400 = h400.broadcastHash();
  check('HTTP 400, then a lookup answered HTTP 429: a refusal worded as before (record removed, spend released)',
    e400?.message === 'RPC HTTP error 400 for eth_sendRawTransaction' && h400.lookups().length === 1 &&
      !recordsOf(store).some((r) => r.hash === hash400) && (await countedFor(hash400 ?? '#')).length === 0);

  // 8. An answer to the lookup that is not this transaction counts as a failed lookup.
  const i8 = await run(209n, () => rpcError('nonce too low'), () => found(H(777)));
  check('"nonce too low", then a transaction object with ANOTHER hash: a failed lookup (open outcome, never accepted)',
    i8.error?.name === 'BroadcastOutcomeUnknownError' && i8.error.reason === 'nonce-used' && i8.sent === 0);
  const j8 = await run(210n, () => rpcError('internal error'), () => ({ result: '0x1234' }));
  check('another error, then an answer that is not a transaction object: a refusal as before', j8.error?.message === 'RPC error -32000: internal error (eth_sendRawTransaction)' &&
    !recordsOf(store).some((r) => r.hash === j8.hash) && (await countedFor(j8.hash)).length === 0);

  // 9. The lookup's own time limit.
  const timed = async (nonce, message) => {
    const f = nodeFetch(node, () => rpcError(message), 'silent');
    globalThis.fetch = f.fetchFn;
    mock.timers.enable({ apis: ['setTimeout'] });
    let error;
    let early;
    try {
      const p = send.sendEvm(URL, signer, evmQuote(nonce), null).then(() => null, (e) => e);
      await Promise.race([f.lookupReached, realDelay(5_000)]);
      await flush();
      mock.timers.tick(outcome.BROADCAST_LOOKUP_TIMEOUT_MS - 1);
      await flush();
      let settled = false;
      p.then(() => (settled = true));
      await flush();
      early = settled;
      mock.timers.tick(1);
      error = await p;
    } finally {
      mock.timers.reset();
    }
    return { f, error, early, hash: f.broadcastHash() };
  };
  const k9 = await timed(211n, 'nonce too low');
  check('the lookup never answers: still waiting one millisecond before BROADCAST_LOOKUP_TIMEOUT_MS', k9.early === false);
  check('…at 5 s, after "nonce too low": the open outcome (nonce-used), listed, counted',
    k9.error?.name === 'BroadcastOutcomeUnknownError' && k9.error.reason === 'nonce-used' && /no answer within 5 seconds/.test(k9.error.technical) &&
      recordsOf(store).some((r) => r.hash === k9.hash) && (await countedFor(k9.hash ?? '#')).length === 2, String(k9.error?.message));
  const l9 = await timed(212n, 'transaction underpriced');
  check('…at 5 s, after another error: a refusal as before (error unchanged, record removed, spend released)',
    l9.early === false && l9.error?.message === 'RPC error -32000: transaction underpriced (eth_sendRawTransaction)' &&
      !recordsOf(store).some((r) => r.hash === l9.hash) && (await countedFor(l9.hash ?? '#')).length === 0);

  // 10. The cold-signed path (sendEvmWithSignature) goes through the same rule.
  const coldQuote = evmQuote(213n);
  // The signature sendEvm would make for this quote (deterministic RFC 6979), from a scratch run.
  const scratch = memoryStore();
  send.setPendingRecordStore(scratch);
  const scratchFetch = nodeFetch(node, (h) => ({ result: h }), () => ({ result: null }));
  globalThis.fetch = scratchFetch.fetchFn;
  await send.sendEvm(URL, signer, evmQuote(213n), null);
  const rawTx = ethers.Transaction.from(scratchFetch.seen.find((x) => x.method === 'eth_sendRawTransaction').params[0]);
  const signature = { yParity: rawTx.signature.yParity, r: ethers.getBytes(rawTx.signature.r), s: ethers.getBytes(rawTx.signature.s) };
  send.setPendingRecordStore(store);
  const coldFetch = nodeFetch(node, () => rpcError('already known'), () => ({ result: null }));
  globalThis.fetch = coldFetch.fetchFn;
  const cold = await send.sendEvmWithSignature(URL, FROM, coldQuote, signature, null).then((r) => r, (e) => e);
  check('cold-signed (sendEvmWithSignature): "already known" is accepted, listed, counted once',
    cold?.txid === coldFetch.broadcastHash() && recordsOf(store).some((r) => r.hash === cold.txid) && (await countedFor(cold.txid)).length === 2, String(cold?.message));

  // 11. Replacements (sendEvmReplacement and its cold-signed counterpart).
  const replacementCase = async (n, onBroadcast, onLookup, signed = false) => {
    const rStore = memoryStore();
    const orig = rec(n, { hash: H(n) });
    await recordPendingTransaction(orig, rStore);
    const rNode = fakeNode({ latestNonce: BigInt(n), pendingNonce: BigInt(n + 1) });
    rNode.state.txs.set(H(n), null);
    const quote = await send.prepareEvmReplacement(URL, nonceGroups([orig], CHAIN, FROM)[0], 'speed-up', CHAIN, { transport: rNode.transport });
    const f = nodeFetch(rNode, onBroadcast, onLookup);
    const transport = httpTransport(URL, f.fetchFn);
    let result;
    if (!signed) {
      result = await send.sendEvmReplacement(URL, signer, quote, null, { transport, store: rStore }).then((r) => r, (e) => e);
    } else {
      // The signature the signer would make for this replacement, from a scratch quote of the same transaction.
      const twin = await send.prepareEvmReplacement(URL, nonceGroups([orig], CHAIN, FROM)[0], 'speed-up', CHAIN, { transport: rNode.transport });
      const sf = nodeFetch(rNode, (h) => ({ result: h }), () => ({ result: null }));
      await send.sendEvmReplacement(URL, signer, twin, null, { transport: httpTransport(URL, sf.fetchFn), store: memoryStore() });
      const raw = ethers.Transaction.from(sf.seen.find((x) => x.method === 'eth_sendRawTransaction').params[0]);
      const sig = { yParity: raw.signature.yParity, r: ethers.getBytes(raw.signature.r), s: ethers.getBytes(raw.signature.s) };
      result = await send.sendEvmReplacementWithSignature(URL, FROM, quote, sig, null, { transport, store: rStore }).then((r) => r, (e) => e);
    }
    return { result, f, hash: f.broadcastHash(), records: recordsOf(rStore), quote };
  };
  const r1 = await replacementCase(220, () => rpcError('nonce too low: next nonce 221, tx nonce 220'), (h) => found(h));
  check('a speed-up answered "nonce too low" but found by its hash: accepted, no "Not replaced" refusal, both records kept, its fee counted',
    r1.result?.txid === r1.hash && r1.records.length === 2 && r1.records.some((r) => r.hash === r1.hash && r.action === 'speed-up') &&
      (await countedFor(r1.hash ?? '#')).length === 1, String(r1.result?.message));
  const r2 = await replacementCase(221, () => rpcError('nonce too low: next nonce 222, tx nonce 221'), () => ({ result: null }));
  check('…"nonce too low" and null: "Not replaced" with the nonce-used sentence, as before; the speed-up record removed, its fee released',
    r2.result?.name === 'ReplacementRefusedError' && /nonce 221 was already used/.test(r2.result.message) && r2.records.length === 1 &&
      (await countedFor(r2.hash ?? '#')).length === 0);
  const r3 = await replacementCase(222, () => rpcError('nonce too low: next nonce 223, tx nonce 222'), () => rpcError('header not found'));
  check('…"nonce too low" and a failed lookup: the open outcome (never "Not replaced"), the speed-up stays listed, its fee stays counted',
    r3.result?.name === 'BroadcastOutcomeUnknownError' && r3.result.reason === 'nonce-used' && r3.records.length === 2 &&
      (await countedFor(r3.hash ?? '#')).length === 1);
  const r4 = await replacementCase(223, () => rpcError('already known'), () => { throw new Error('no lookup expected'); });
  check('…"already known": accepted, no lookup, the speed-up listed', r4.result?.txid === r4.hash && r4.f.lookups().length === 0 && r4.records.length === 2);
  const r5 = await replacementCase(224, () => rpcError('nonce too low'), (h) => found(h), true);
  check('cold-signed replacement (sendEvmReplacementWithSignature): "nonce too low" but found: accepted, listed',
    r5.result?.txid === r5.hash && r5.records.length === 2, String(r5.result?.message));
  const r6 = await replacementCase(225, () => rpcError('replacement transaction underpriced'), () => ({ result: null }), true);
  check('…underpriced and null: "Not replaced" with the underpriced sentence, as before', r6.result?.message === REPLACEMENT_UNDERPRICED_SENTENCE && r6.records.length === 1);

  uninstall();
  offSent();
  send.setPendingRecordStore(null);
  globalThis.fetch = savedFetch;
}

// ---------------------------------------------------------------------------
console.log('check-pending: the minimum-fee rehearsal (Settings → Developer, phase 21 item 3)');
// ---------------------------------------------------------------------------
{
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const { resolve: resolvePath } = await import('node:path');
  const evm = await import('../src/config/evm-chain.ts');
  const HERE_M = dirname(fileURLToPath(import.meta.url));
  const SEPOLIA = 'eip155:11155111';
  const MAINNET = 'eip155:1';
  const useNode = (node) => {
    globalThis.fetch = async (_url, init) => {
      const { method, params, id } = JSON.parse(init.body);
      let body;
      try {
        body = { jsonrpc: '2.0', id, result: await node.transport(method, params) };
      } catch (e) {
        body = { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } };
      }
      return { ok: true, status: 200, json: async () => body };
    };
  };
  const json = (o) => JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? Array.from(v) : v));
  // Custom networks the user added: one MAIN network, one allow-listed test network.
  const customMain = { ...evm.EVM_SEPOLIA, caip2: 'eip155:59144', chainIdDecimal: '59144', label: 'My chain', testnet: false, kernelV33Verified: false,
    custom: { rpcUrl: 'https://rpc.mychain.example', nativeSymbol: 'ETH', explorerBase: null, blockTimeMs: null, testnetRequested: false } };
  const customTest = { ...evm.EVM_SEPOLIA, caip2: 'eip155:59141', chainIdDecimal: '59141', label: 'Linea Sepolia', testnet: true, kernelV33Verified: false,
    custom: { rpcUrl: 'https://rpc.linea-sepolia.example', nativeSymbol: 'ETH', explorerBase: null, blockTimeMs: null, testnetRequested: true } };
  evm.setCustomEvmProfiles([customMain, customTest]);

  send.setMinimumFeeRehearsal(SEPOLIA, false);
  let notified = 0;
  const unsub = send.subscribeMinimumFeeRehearsal(() => { notified += 1; });
  check('the switch is offered on test networks (Sepolia, a built-in L2 test network, an allow-listed network you added) only',
    send.minimumFeeRehearsalOffered(SEPOLIA) && send.minimumFeeRehearsalOffered('eip155:84532') && send.minimumFeeRehearsalOffered(customTest.caip2) &&
      !send.minimumFeeRehearsalOffered(MAINNET) && !send.minimumFeeRehearsalOffered(customMain.caip2) && !send.minimumFeeRehearsalOffered('eip155:8453'));
  check('turning it on is refused on Ethereum mainnet (stays off)', send.setMinimumFeeRehearsal(MAINNET, true) === false && !send.minimumFeeRehearsalArmed(MAINNET) && notified === 0);
  check('…and on a network the user added as a MAIN network (stays off)', send.setMinimumFeeRehearsal(customMain.caip2, true) === false && !send.minimumFeeRehearsalArmed(customMain.caip2) && notified === 0);
  check('on Sepolia it arms, for Sepolia only (not for another network)', send.setMinimumFeeRehearsal(SEPOLIA, true) === true && send.minimumFeeRehearsalArmed(SEPOLIA) && !send.minimumFeeRehearsalArmed('eip155:84532') && notified === 1);

  // The native quote at the minimum fee (fake node: base fee 16 wei — the
  // live Sepolia figure of pass p21c — and node priority 1,000,004).
  const BASE = 16n;
  const PRIORITY = 1_000_004n;
  const node = fakeNode({ estimate: 21_000n, baseFee: BASE });
  useNode(node);
  const ordinary = await send.prepareEvmSend(URL, FROM, TO, 10n ** 14n, undefined, SEPOLIA);
  const rehearsal = await send.prepareEvmSend(URL, FROM, TO, 10n ** 14n, undefined, SEPOLIA, { minimumFee: true });
  check('an ordinary Sepolia quote is unchanged (2 × base + node priority, no marker)',
    ordinary.maxFeePerGas === 2n * BASE + PRIORITY && ordinary.maxPriorityFeePerGas === PRIORITY && !('minimumFee' in ordinary));
  // EIP-1559: a block may include a transaction only if max_fee_per_gas >= base_fee_per_gas.
  const rehearsalPriced = (q) => q.maxPriorityFeePerGas === 1n && q.maxFeePerGas === 1n && q.minimumFee?.baseFeePerGas === BASE && q.maxFeePerGas < BASE;
  check('the rehearsal quote: max fee exactly 1 wei and priority fee exactly 1 wei, BELOW the 16-wei base fee (no block can include it)',
    rehearsalPriced(rehearsal) && send.MINIMUM_FEE_MAX_FEE_WEI === 1n && send.MINIMUM_FEE_PRIORITY_WEI === 1n, `${rehearsal.maxFeePerGas}/${rehearsal.maxPriorityFeePerGas}`);
  check('…its worst-case fee and total follow (21,000 × 1 wei)', rehearsal.fee === 21_000n && rehearsal.total === 10n ** 14n + 21_000n && rehearsal.gasLimit === 21_000n);
  check('…every other field equals the ordinary quote', json({ ...rehearsal, maxFeePerGas: 0, maxPriorityFeePerGas: 0, fee: 0, total: 0, minimumFee: 0 }) === json({ ...ordinary, maxFeePerGas: 0, maxPriorityFeePerGas: 0, fee: 0, total: 0, minimumFee: 0 }));
  check('preparing (and so cancelling) a rehearsal quote leaves the option on', send.minimumFeeRehearsalArmed(SEPOLIA));
  check('the confirm fee line (exact, the base fee read live)', send.minimumFeeRehearsalFeeLine(rehearsal) ===
    "Priced at the minimum fee: a max fee of 1 wei and a priority fee of 1 wei per gas, below the latest block's base fee (16 wei), so no block can include it until you speed it up or cancel it.",
    send.minimumFeeRehearsalFeeLine(rehearsal));
  {
    // A base fee not above 1 wei: the line must not claim it cannot be included.
    useNode(fakeNode({ estimate: 21_000n, baseFee: 1n }));
    const lowBase = await send.prepareEvmSend(URL, FROM, TO, 10n ** 14n, undefined, SEPOLIA, { minimumFee: true });
    check('…with a base fee of 1 wei the line says a block may include it at once (exact)',
      lowBase.maxFeePerGas === 1n && send.minimumFeeRehearsalFeeLine(lowBase) ===
        "Priced at the minimum fee: a max fee of 1 wei and a priority fee of 1 wei per gas. The latest block's base fee (1 wei) is not above that, so a block may include it at once and it may never show as pending.",
      send.minimumFeeRehearsalFeeLine(lowBase));
    useNode(node);
  }
  check('the confirm warning (exact)', EN_TABLE['send.minimumFeeRehearsal.warning'] ===
    'Minimum-fee rehearsal: this transaction offers a max fee of only 1 wei per gas, so while the network’s base fee is above that it stays pending until you speed it up or cancel it from Activity. The node may also refuse it outright.');
  check('the switch label (exact)', EN_TABLE['settings.dev.minFee.switch'] ===
    'Send the next regular-account transaction at the minimum fee (to rehearse Speed up / Cancel)');
  check('the Developer note says a node may refuse it outright ("transaction underpriced") and that this is expected',
    EN_TABLE['settings.dev.minFee.hint'].includes('The node may refuse such an under-priced transaction outright ("transaction underpriced"); that is expected') &&
      EN_TABLE['settings.dev.minFee.hint'].startsWith('Test networks only.'));
  check('the Developer note (exact)', EN_TABLE['settings.dev.minFee.hint'] ===
    'Test networks only. The next native-coin or token send from the Send screen, with the smart account off, is priced at a max fee of 1 wei and a priority fee of 1 wei per gas. ' +
    'A block can include a transaction only if its max fee is at least the block’s base fee, so while the base fee is above 1 wei this one stays in the network’s pool until you speed it up or cancel it from Activity; ' +
    'the speed-up or cancellation is priced at the node’s normal fee suggestion, so a block can include it. The option turns itself off once that transaction is sent; going back from the confirm screen leaves it on, ' +
    'and it is off again whenever the app restarts. NFT sends, swaps, staking, app requests and smart-account operations are always priced normally. ' +
    'The node may refuse such an under-priced transaction outright ("transaction underpriced"); that is expected, because the nodes behind one endpoint address can apply different minimums, ' +
    'and the option then stays on until a send goes through or you turn it off. On the layer-2 test networks the transaction goes to the network’s sequencer, which may refuse it rather than hold it; that has not been tried.');
  check('…and no longer says the max fee is the base fee plus 1 wei, nor that Arbitrum includes it anyway',
    !/plus 1 wei|base fee \+ 1|likely to be included/.test(EN_TABLE['settings.dev.minFee.hint'] + EN_TABLE['send.minimumFeeRehearsal.warning']));

  // Refused on a main network: the option is ignored and the quote is the ordinary one.
  for (const [label, caip2, chainId] of [['Ethereum mainnet', MAINNET, 1n], ['a network the user added as a main network', customMain.caip2, 59144n]]) {
    useNode(fakeNode({ chainId, estimate: 21_000n }));
    const plain = await send.prepareEvmSend(URL, FROM, TO, 10n ** 14n, undefined, caip2);
    const asked = await send.prepareEvmSend(URL, FROM, TO, 10n ** 14n, undefined, caip2, { minimumFee: true });
    check(`${label}: minimumFee is ignored — the quote is key-for-key the ordinary one, no marker`, json(asked) === json(plain) && !('minimumFee' in asked) && asked.maxPriorityFeePerGas === 1_000_004n);
  }
  // A token quote re-priced (send-erc20.ts prepareErc20Send takes no options).
  useNode(node);
  const tokenQuote = { kind: 'erc20', to: TO, contract: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', symbol: 'USDC', decimals: 6, amount: 5n, tokenBalance: 10n,
    ethBalance: 10n ** 18n, nonce: 7n, chainId: 11155111n, gasLimit: 45_000n, maxFeePerGas: 1_000_032n, maxPriorityFeePerGas: 1_000_004n, fee: 45_000n * 1_000_032n,
    data: new Uint8Array([0xa9, 0x05, 0x9c, 0xbb]), simulation: { ok: true, returnData: '0x' }, returnedFalse: false, gasIsFallback: false };
  const tokenRehearsal = await send.repriceTokenQuoteAtMinimumFee(URL, tokenQuote, { to: tokenQuote.contract, value: 0n, data: tokenQuote.data });
  check('token send: max fee 1 wei and priority 1 wei (below the base fee), fee = gas × 1 wei, marker; every other field unchanged',
    rehearsalPriced(tokenRehearsal) && tokenRehearsal.fee === 45_000n &&
      json({ ...tokenRehearsal, maxFeePerGas: 0, maxPriorityFeePerGas: 0, fee: 0, minimumFee: 0 }) === json({ ...tokenQuote, maxFeePerGas: 0, maxPriorityFeePerGas: 0, fee: 0, minimumFee: 0 }));
  const mainnetToken = { ...tokenQuote, chainId: 1n };
  check('token send on mainnet: returned unchanged (the same object, no request made)',
    (await send.repriceTokenQuoteAtMinimumFee(URL, mainnetToken, { to: tokenQuote.contract, value: 0n, data: tokenQuote.data })) === mainnetToken);

  // One-shot.
  check('an ORDINARY quote that was sent does not turn it off', send.consumeMinimumFeeRehearsal(ordinary) === false && send.minimumFeeRehearsalArmed(SEPOLIA));
  const before = notified;
  check('the rehearsal quote that was sent turns it off (once), and listeners hear it',
    send.consumeMinimumFeeRehearsal(rehearsal) === true && !send.minimumFeeRehearsalArmed(SEPOLIA) && notified === before + 1 &&
      send.consumeMinimumFeeRehearsal(rehearsal) === false);
  send.setMinimumFeeRehearsal(SEPOLIA, true);
  check('a sent token rehearsal quote turns it off too', send.consumeMinimumFeeRehearsal(tokenRehearsal) === true && !send.minimumFeeRehearsalArmed(SEPOLIA));
  send.setMinimumFeeRehearsal(SEPOLIA, true);
  check('switching it off from Settings works for any network', send.setMinimumFeeRehearsal(SEPOLIA, false) === false && !send.minimumFeeRehearsalArmed(SEPOLIA));

  // The broadcast is recorded at those fees, and the replacement rule of
  // 516c023 applies to it unchanged: max(old + 1, ceil(old × 1.1)) per field.
  const store = memoryStore();
  send.setPendingRecordStore(store);
  const sent = await send.sendEvm(URL, signer, rehearsal, null);
  const recorded = (await loadPendingRegistry(store)).records[0];
  check('the rehearsal broadcast is recorded as pending with max fee 1 wei and priority 1 wei',
    recorded?.hash === sent.txid.toLowerCase() && recorded.maxFeePerGas === '1' && recorded.maxPriorityFeePerGas === '1');
  const speedUp = replacementFees(pooledFees([recorded]), { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
  check('…the replacement rule alone would allow 2 / 2 wei — still below the base fee, so never used by itself',
    speedUp.minimum.maxPriorityFeePerGas === 2n && speedUp.minimum.maxFeePerGas === 2n && speedUp.minimum.maxFeePerGas < BASE);
  send.setPendingRecordStore(null);

  // Speed up and Cancel of that 1 / 1 wei broadcast are priced at the node's
  // suggestion (base × 2 + priority), never below the base fee, and still
  // clear the 10% / +1 wei rule against the original.
  const rehearsalGroup = nonceGroups([recorded], SEPOLIA, FROM)[0];
  const includable = (q, base, priority) =>
    q.maxFeePerGas === 2n * base + priority && q.maxPriorityFeePerGas === (priority > 2n ? priority : 2n) &&
    q.maxFeePerGas >= base && pending.meetsReplacementRule({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }, q);
  const speedUpQuote = await send.prepareEvmReplacement(URL, rehearsalGroup, 'speed-up', SEPOLIA, { transport: fakeNode({ baseFee: BASE }).transport });
  check('Speed up of the 1 / 1 wei rehearsal: priced at the node suggestion (32 + 1,000,004 / 1,000,004 wei), ≥ the base fee and ≥ the rule',
    includable(speedUpQuote, BASE, PRIORITY) && speedUpQuote.to === TO && speedUpQuote.amount === 10n ** 14n,
    `${speedUpQuote.maxFeePerGas}/${speedUpQuote.maxPriorityFeePerGas}`);
  const cancelQuote = await send.prepareEvmReplacement(URL, rehearsalGroup, 'cancel', SEPOLIA, { transport: fakeNode({ baseFee: BASE }).transport });
  check('Cancel of the 1 / 1 wei rehearsal: likewise priced at the suggestion, 0 to the sender itself',
    includable(cancelQuote, BASE, PRIORITY) && cancelQuote.to === FROM_L && cancelQuote.amount === 0n && cancelQuote.replacement.recordedAction === 'cancel',
    `${cancelQuote.maxFeePerGas}/${cancelQuote.maxPriorityFeePerGas}`);
  const tiplessQuote = await send.prepareEvmReplacement(URL, rehearsalGroup, 'speed-up', SEPOLIA, { transport: fakeNode({ baseFee: BASE, priority: 0n }).transport });
  check('…with a node suggesting a 0 priority fee: max fee 2 × base (32 wei), priority the rule’s 2 wei',
    includable(tiplessQuote, BASE, 0n) && tiplessQuote.maxFeePerGas === 32n && tiplessQuote.maxPriorityFeePerGas === 2n,
    `${tiplessQuote.maxFeePerGas}/${tiplessQuote.maxPriorityFeePerGas}`);

  // Mutant: a consume that never turns the option off must be caught.
  const sendSrc = readFileSync(join(HERE_M, '../src/wallet/send.ts'), 'utf8');
  const RESET = '  minimumFeeArmedFor = null;\n  notifyMinimumFeeListeners();\n  return true;';
  // Inside scripts/ (as check-aa's mutants) so the copy resolves the app's packages.
  const mutantDir = join(HERE_M, `.mutants-pending-${process.pid}`);
  mkdirSync(mutantDir, { recursive: true });
  try {
    const rewritten = sendSrc.replace(RESET, '  notifyMinimumFeeListeners();\n  return true;')
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(join(HERE_M, '../src/wallet'), spec)).href}'`);
    const file = join(mutantDir, 'send-mutant.ts');
    writeFileSync(file, rewritten);
    const mutant = await import(pathToFileURL(file).href);
    mutant.setMinimumFeeRehearsal(SEPOLIA, true);
    mutant.consumeMinimumFeeRehearsal(rehearsal);
    check('mutant caught: the option left on after the rehearsal quote was sent', sendSrc.includes(RESET) && mutant.minimumFeeRehearsalArmed(SEPOLIA) === true);
    mutant.setMinimumFeeRehearsal(SEPOLIA, false);

    // Mutant: the first version's pricing (max fee = base fee + 1 wei), which
    // Sepolia included in the next block (pass p21c).
    const PRICED = '    maxFeePerGas: MINIMUM_FEE_MAX_FEE_WEI,\n';
    const oldPricing = sendSrc.replace(PRICED, '    maxFeePerGas: baseFeePerGas + MINIMUM_FEE_PRIORITY_WEI,\n')
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(join(HERE_M, '../src/wallet'), spec)).href}'`);
    const oldFile = join(mutantDir, 'send-mutant-base-plus-one.ts');
    writeFileSync(oldFile, oldPricing);
    const oldMutant = await import(pathToFileURL(oldFile).href);
    useNode(node);
    const oldQuote = await oldMutant.prepareEvmSend(URL, FROM, TO, 10n ** 14n, undefined, SEPOLIA, { minimumFee: true });
    check('mutant caught: the old base fee + 1 wei pricing (17 wei, includable) fails the 1 / 1 wei pin',
      sendSrc.includes(PRICED) && oldQuote.maxFeePerGas === BASE + 1n && !rehearsalPriced(oldQuote), `${oldQuote.maxFeePerGas}`);

    // Mutant: a speed-up priced at the bare replacement minimum (2 / 2 wei),
    // below the base fee — replacementFees ignoring the node's suggestion.
    const pendingSrc = readFileSync(join(HERE_M, '../src/wallet/pending-transactions.ts'), 'utf8');
    const CHOOSE = '  let maxFeePerGas = suggested.maxFeePerGas > minimum.maxFeePerGas ? suggested.maxFeePerGas : minimum.maxFeePerGas;';
    const PRIORITY_CHOICE = /  const maxPriorityFeePerGas =\n    suggested\.maxPriorityFeePerGas > minimum\.maxPriorityFeePerGas\n      \? suggested\.maxPriorityFeePerGas\n      : minimum\.maxPriorityFeePerGas;/;
    const toUrls = (src, dir) => src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(join(HERE_M, dir), spec)).href}'`);
    const bareFile = join(mutantDir, 'pending-mutant-bare-minimum.ts');
    writeFileSync(bareFile, toUrls(pendingSrc.replace(CHOOSE, '  let maxFeePerGas = minimum.maxFeePerGas;')
      .replace(PRIORITY_CHOICE, '  const maxPriorityFeePerGas = minimum.maxPriorityFeePerGas;'), '../src/wallet'));
    const bareSendFile = join(mutantDir, 'send-mutant-bare-minimum.ts');
    writeFileSync(bareSendFile, toUrls(sendSrc, '../src/wallet').replace(
      `'${pathToFileURL(resolvePath(join(HERE_M, '../src/wallet'), './pending-transactions.ts')).href}'`, `'${pathToFileURL(bareFile).href}'`));
    const bareSend = await import(pathToFileURL(bareSendFile).href);
    const bareQuote = await bareSend.prepareEvmReplacement(URL, rehearsalGroup, 'speed-up', SEPOLIA, { transport: fakeNode({ baseFee: BASE }).transport });
    check('mutant caught: a speed-up at the bare minimum (2 / 2 wei, below the base fee) fails the suggestion pin',
      pendingSrc.includes(CHOOSE) && PRIORITY_CHOICE.test(pendingSrc) &&
        bareQuote.maxFeePerGas === 2n && bareQuote.maxPriorityFeePerGas === 2n && !includable(bareQuote, BASE, PRIORITY),
      `${bareQuote.maxFeePerGas}/${bareQuote.maxPriorityFeePerGas}`);
  } finally {
    rmSync(mutantDir, { recursive: true, force: true });
  }

  // Wiring (source): only the Send screen's regular-account native and token
  // branches ask for it; the sent quote turns it off; the confirm shows the
  // warning and the exact fees; Settings renders the switch on test networks only.
  // The counts below are over all of the Send screen's parts; the orders are read in the one part that holds their
  // anchors.
  const sendParts = screenParts(appSource, 'Send');
  const sendScreen = partsText(appSource, sendParts);
  // The Review quote's branches (the Max handler above it has the same shape, so search from the AA branch on).
  const REVIEW_AA_AT = '      } else if (aaActive) {';
  const reviewPart = appSource.text(partHolding(appSource, sendParts, REVIEW_AA_AT));
  const aaAt = reviewPart.indexOf(REVIEW_AA_AT);
  const tokenAt = reviewPart.indexOf('      } else if (token) {', aaAt);
  const nativeAt = reviewPart.indexOf("      } else if (start.network.kind === 'evm-jsonrpc') {", tokenAt);
  const solanaAt = reviewPart.indexOf("      } else if (start.network.kind === 'solana-jsonrpc') {", nativeAt);
  const aaBranch = aaAt > 0 && tokenAt > aaAt ? reviewPart.slice(aaAt, tokenAt) : '';
  const tokenBranch = nativeAt > tokenAt ? reviewPart.slice(tokenAt, nativeAt) : '';
  const nativeBranch = solanaAt > nativeAt ? reviewPart.slice(nativeAt, solanaAt) : '';
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Send: the native EOA quote passes minimumFee from the armed state for the active network',
    nativeBranch.includes('const minimumFee = minimumFeeRehearsalArmed(evmChain.caip2);') && nativeBranch.includes('...(minimumFee ? { minimumFee } : {}),'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Send: the token EOA quote is re-priced only when armed',
    tokenBranch.includes('const rehearse = minimumFeeRehearsalArmed(evmChain.caip2);') && tokenBranch.includes('repriceTokenQuoteAtMinimumFee(ep.url, tokenQuote, { to: tokenQuote.contract, value: 0n, data: tokenQuote.data })'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Send: the smart-account branch and the NFT branch never read the option',
    aaBranch.length > 0 && !/minimumFee|MinimumFee/.test(aaBranch) && (sendScreen.match(/minimumFeeRehearsalArmed\(/g) ?? []).length === 2 && (sendScreen.match(/repriceTokenQuoteAtMinimumFee\(/g) ?? []).length === 1);
  // The send step (send/send-flow.ts), which the screen's onSend calls, holds the success and its catch.
  const SEND_SUCCESS_AT = '    setResult(sent);';
  const stepPart = appSource.text(partHolding(appSource, sendParts, SEND_SUCCESS_AT));
  const successAt = stepPart.indexOf(SEND_SUCCESS_AT);
  const consumeAt = stepPart.indexOf('    consumeMinimumFeeRehearsal(quote);');
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Send: the option is consumed exactly once, right after a regular-account send succeeded (never on the error path)',
    (sendScreen.match(/consumeMinimumFeeRehearsal\(/g) ?? []).length === 1 && successAt > 0 && consumeAt > successAt && consumeAt < stepPart.indexOf('\n  } catch (e) {', successAt));
  // The warning is asked of the Send screen's parts as structure (screen-parts.mjs), so it holds when the screen is
  // split up: two WarningBoxes with the warning, each under a rehearsal-quote condition, and the exact-fee line twice.
  const { callSites, elementsIn, guardsOf, mutantCaught, removed } = await import('./screen-parts.mjs');
  const rehearsalWarningOk = (q) => {
    const parts = screenParts(q, 'Send');
    const boxes = elementsIn(q, parts, 'WarningBox').filter((e) => e.childText === "{t('send.minimumFeeRehearsal.warning')}");
    return boxes.length === 2 &&
      boxes.every((e) => guardsOf(q, e.node).some((g) => g.branch === 'then' && /(^|&& )minimumFeeRehearsalOf\(quote\)$/.test(g.condition))) &&
      callSites(q, parts, 'minimumFeeRehearsalFeeLine').filter((c) => c.args.join() === 'quote').length === 2;
  };
  check('Send: both regular-account confirms show the warning and the exact-fee line on a rehearsal quote', rehearsalWarningOk(appSource));
  check('…mutant caught: the native confirm without the warning',
    ...mutantCaught(appSource, [{
      node: (q) => elementsIn(q, screenParts(q, 'Send'), 'WarningBox').filter((e) => e.childText === "{t('send.minimumFeeRehearsal.warning')}" &&
        guardsOf(q, e.node).some((g) => g.branch === 'then' && g.condition === "quote.kind === 'evm' && minimumFeeRehearsalOf(quote)")).map((e) => e.element),
      to: removed, what: "the native confirm's rehearsal WarningBox in Send",
    }], (t) => !rehearsalWarningOk(t)));
  const settingsSrc = readScreen(appSource, 'Settings', 'ScrollView');
  // Phase 23 item 8: the label and the hint are shown through the string table (asked for by key).
  const gateOk = (src) => /\{minimumFeeRehearsalOffered\(evmChain\.caip2\) \? \(\s*<>\s*<View style=\{styles\.toggleRow\}>[\s\S]*?\{t\('settings\.dev\.minFee\.switch'\)\}[\s\S]*?onValueChange=\{\(v\) => void setMinimumFeeRehearsal\(evmChain\.caip2, v\)\}[\s\S]*?\{t\('settings\.dev\.minFee\.hint'\)\}<\/Text>\s*<\/>\s*\) : null\}/.test(src) &&
    (src.match(/t\('settings\.dev\.minFee\.switch'\)/g) ?? []).length === 2;
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings → Developer renders the switch and its note only where minimumFeeRehearsalOffered (test networks)', gateOk(settingsSrc));
  const ungated = settingsSrc.replace('{minimumFeeRehearsalOffered(evmChain.caip2) ? (', '{true ? (');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: …mutant caught: the switch rendered on every network', ungated !== settingsSrc && !gateOk(ungated));
  // aa.ts is read with the files it re-exports values from (aa-submit.ts), which are part of the module it offers.
  const aaSrc = readFileSync(join(HERE_M, '../src/wallet/aa.ts'), 'utf8');
  const aaPartSpecs = valueReexportSpecifiers(aaSrc);
  const aaTexts = [aaSrc, ...aaPartSpecs.map((spec) => readFileSync(join(HERE_M, '../src/wallet', spec), 'utf8'))];
  const neverReadsRehearsal = (texts) => texts.every((text) => !/MinimumFee|minimumFee/.test(text));
  check('aa.ts (every smart-account quote) never reads the rehearsal (aa.ts and the files it re-exports, aa-submit.ts among them)',
    aaPartSpecs.includes('./aa-submit.ts') && neverReadsRehearsal(aaTexts));
  const aaFileNames = ['aa.ts', ...aaPartSpecs.map((spec) => spec.slice(2))];
  const rehearsalMissed = aaFileNames.filter((_name, i) => neverReadsRehearsal(aaTexts.map((text, j) => (j === i ? `${text}\nconst rehearsal = minimumFeeRehearsalOffered(chain);\n` : text))));
  check(`…mutant caught: a read of the rehearsal in any of ${aaFileNames.join(', ')} is refused`,
    aaFileNames.length > 1 && rehearsalMissed.length === 0, rehearsalMissed.length > 0 ? `not caught in ${rehearsalMissed.join(', ')}` : '');

  unsub();
  evm.setCustomEvmProfiles([]);
}

// ---------------------------------------------------------------------------
console.log('check-pending: spending limits count the fee, never the value');
// ---------------------------------------------------------------------------
{
  const store = memoryStore();
  const scope = { chain: CHAIN, owner: FROM };
  await saveSpendingPolicy(scope, { token: NATIVE_TOKEN, symbol: 'test ETH', decimals: 18, cap: 1000n, windowSeconds: 86400, countFees: true }, [NATIVE_TOKEN], { store, now: 1000 });
  const input = replacementSpendingInput({ fee: 500n, from: FROM });
  check('the spending input has no calls (no value) and the full fee', input.calls.length === 0 && input.fee === 500n && input.spender === FROM);
  const ok = await evaluateBeforeSigning({ scope, spender: input.spender, calls: input.calls, fee: input.fee, url: null, store, now: 1001, stage: false });
  check('a replacement of a 10 ETH send under a 1000-wei limit: allowed (the value is not counted)', ok.status === 'allowed', ok.status);
  const overFee = replacementSpendingInput({ fee: 1001n, from: FROM });
  const blocked = await evaluateBeforeSigning({ scope, spender: overFee.spender, calls: overFee.calls, fee: overFee.fee, url: null, store, now: 1001, stage: false });
  check('a replacement whose fee alone exceeds a fee-counting limit is blocked', blocked.status === 'blocked', blocked.status);
  const asSend = await evaluateBeforeSigning({ scope, spender: FROM, calls: [{ to: TO, value: 10n ** 19n }], fee: 500n, url: null, store, now: 1001, stage: false });
  check('control: counting the value (as an ordinary send would) blocks', asSend.status === 'blocked');
}

// ---------------------------------------------------------------------------
console.log('check-pending: smart-account operations');
// ---------------------------------------------------------------------------
{
  check('the sentence says the wallet cannot replace it and why', SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE.startsWith('A smart-account operation cannot be sped up or cancelled from this wallet.') && /same bundler/.test(SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE) && /at least 10% higher/.test(SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE) && /does not attempt/.test(SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE));
  const record = { userOpHash: H(77), sentAt: T0 };
  const calls = [];
  const bundler = (answers) => async (method, params) => {
    calls.push(method);
    if (method in answers) {
      const a = answers[method];
      if (a instanceof Error) throw a;
      return a;
    }
    throw new Error(`unexpected ${method}`);
  };
  let s = await checkUserOperation(bundler({ eth_getUserOperationReceipt: { success: true, receipt: { transactionHash: H(78) } } }), record, T0 + 1);
  check('a receipt → included with the bundle transaction', s.state === 'included' && s.success === true && s.txHash === H(78));
  check('… and no replacement method is ever called', !calls.some((m) => m === 'eth_sendUserOperation'));
  s = await checkUserOperation(bundler({ eth_getUserOperationReceipt: null, eth_getUserOperationByHash: { sender: '0x', blockNumber: null } }), record, T0 + USEROP_UNKNOWN_AFTER_MS * 5);
  check('no receipt but the bundler has it → still in the bundler, never "Send again"', s.state === 'in-bundler');
  s = await checkUserOperation(bundler({ eth_getUserOperationReceipt: null, eth_getUserOperationByHash: null }), record, T0 + USEROP_UNKNOWN_AFTER_MS - 1);
  check('no record before 10 minutes → unknown, no resend offered', s.state === 'unknown' && s.resendOffered === false);
  s = await checkUserOperation(bundler({ eth_getUserOperationReceipt: null, eth_getUserOperationByHash: null }), record, T0 + USEROP_UNKNOWN_AFTER_MS);
  check('no record after 10 minutes → "Send again" offered', s.state === 'unknown' && s.resendOffered === true && userOpStatusSentence(s) === `${USEROP_RESEND_OFFER} ${STILL_INCLUDABLE}`);
  s = await checkUserOperation(bundler({ eth_getUserOperationReceipt: null, eth_getUserOperationByHash: new Error('method not found') }), record, T0 + USEROP_UNKNOWN_AFTER_MS)
    // A caller that throws here is a named failure of the next check, not the end of the suite.
    .catch((error) => ({ state: 'threw', message: String(error) }));
  check('a bundler without eth_getUserOperationByHash counts as no record', s.state === 'unknown' && s.resendOffered === true);

  const native = userOpResendFor({ to: TO, amount: 5n, calls: [{ to: TO, value: 5n }] }, { nativeSymbol: 'test ETH', nativeDecimals: 18, tokenId: null, nft: false });
  check('Send again pre-fill: a plain native transfer', native?.recipient === TO && native.amount === '5' && native.tokenId === null && native.symbol === 'test ETH');
  const token = userOpResendFor({ to: TO, amount: 0n, calls: [{ to: TO, value: 0n, data: new Uint8Array(68) }], token: { contract: TO, recipient: FROM, amount: 1_500_000n, symbol: 'USDC', decimals: 6 } }, { nativeSymbol: 'test ETH', nativeDecimals: 18, tokenId: 'eip155:11155111/erc20:0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', nft: false });
  check('Send again pre-fill: a token transfer keeps the token and its recipient', token?.recipient === FROM && token.amount === '1500000' && token.decimals === 6 && token.tokenId?.startsWith('eip155:'));
  check('no pre-fill for an NFT or a batch', userOpResendFor({ to: TO, amount: 1n, calls: [{ to: TO, value: 1n }] }, { nativeSymbol: 'x', nativeDecimals: 18, tokenId: null, nft: true }) === null && userOpResendFor({ to: TO, amount: 2n, calls: [{ to: TO, value: 1n }, { to: TO, value: 1n }] }, { nativeSymbol: 'x', nativeDecimals: 18, tokenId: null, nft: false }) === null);

  const store = memoryStore();
  const ok = await recordPendingUserOperation({ chain: CHAIN, userOpHash: H(77).toUpperCase().replace('0X', '0x'), sender: TO, owner: FROM, resend: native }, store, T0);
  const listed = userOpsFor((await loadPendingRegistry(store)).records, CHAIN, FROM);
  check('a smart-account operation is recorded under its owner (lower-case, time filled in)', ok && listed.length === 1 && listed[0].userOpHash === H(77) && listed[0].sentAt === T0);
  check("a direct record (the Send screen's passkey path) defaults to origin 'send'", listed[0].origin === 'send');
}

// ---------------------------------------------------------------------------
console.log('check-pending: every smart-account path is recorded (phase 20 item 3)');
// ---------------------------------------------------------------------------
{
  const {
    USEROP_DROPPED_SENTENCE,
    USEROP_ORIGINS,
    USEROP_ORIGIN_PHRASES,
    USEROP_RETRY_SENTENCES,
    pendingUserOpRecorder,
    userOpCanBeSentAgain,
    userOpCardTitle,
    userOpOrigin,
  } = pending;
  const native = { recipient: TO, amount: '5', decimals: 18, symbol: 'test ETH', tokenId: null };
  const event = (n, kind, over = {}) => ({
    chain: CHAIN,
    userOpHash: H(n),
    sender: TO,
    owner: FROM,
    bundler: async () => null,
    sentAt: T0 + n,
    kind,
    resend: null,
    ...over,
  });

  // The strict parse: a pre-phase-20 record (no origin) still reads, as 'send'.
  const legacy = { kind: 'userop', chain: CHAIN, userOpHash: H(90), sender: TO, owner: FROM_L, sentAt: T0, resend: null };
  const legacyReg = parseRegistry(JSON.stringify({ version: 1, records: [legacy] }));
  check('a record stored before phase 20 (no origin) still parses, read as from Send', !legacyReg.readOnly && legacyReg.records.length === 1 && userOpOrigin(legacyReg.records[0]) === 'send');
  for (const origin of USEROP_ORIGINS) {
    const r = parseRegistry(JSON.stringify({ version: 1, records: [{ ...legacy, origin }] }));
    if (r.readOnly || r.records.length !== 1) check(`origin ${origin} parses`, false);
  }
  check('every known origin parses (15, incl. phase 21\'s bridge, phase 23\'s cold-aa, the handle screen\'s handle and phase 26\'s lending)', USEROP_ORIGINS.length === 15 && USEROP_ORIGINS.includes('bridge') && USEROP_ORIGINS.includes('cold-aa') && USEROP_ORIGINS.includes('handle') && USEROP_ORIGINS.includes('lending'));
  check('an unknown origin makes the registry read-only', parseRegistry(JSON.stringify({ version: 1, records: [{ ...legacy, origin: 'teleport' }] })).readOnly);
  check('a non-string origin makes the registry read-only', parseRegistry(JSON.stringify({ version: 1, records: [{ ...legacy, origin: 7 }] })).readOnly);
  check('an extra unknown key still makes it read-only', parseRegistry(JSON.stringify({ version: 1, records: [{ ...legacy, origin: 'swap', bundlerUrl: 'https://x' }] })).readOnly);

  // The recorder WalletContext registers.
  const store = memoryStore();
  const recorder = pendingUserOpRecorder(store);
  const kinds = ['swap', 'staking', 'session-setup', 'recurring-payment', 'dca-swap', 'session-op', 'walletconnect', 'browser', 'multisig', 'bridge', 'handle', 'lending', 'other'];
  for (const [i, kind] of kinds.entries()) await recorder(event(200 + i, kind, { resend: native }));
  let ops = userOpsFor((await loadPendingRegistry(store)).records, CHAIN, FROM);
  check('the recorder stores one record per path, each with its origin', ops.length === kinds.length && kinds.every((k) => ops.some((o) => o.origin === k)), ops.map((o) => o.origin).join());
  check('…and keeps a "Send again" pre-fill only for the Send screen (dropped for every other path)', ops.every((o) => o.resend === null));
  check('…under the event owner, sentAt = the event time, no bundler stored', ops.every((o) => o.owner === FROM_L && o.sentAt === T0 + Number(BigInt(o.userOpHash))) && !store.map.get(PENDING_TX_KEY).includes('bundler'));
  await recorder(event(300, 'send', { resend: native }));
  ops = userOpsFor((await loadPendingRegistry(store)).records, CHAIN, FROM);
  check("a Send operation keeps its pre-fill", ops.find((o) => o.userOpHash === H(300))?.resend?.amount === '5');

  // Merge: whichever write lands last, the pre-fill and a specific origin survive.
  const m1 = memoryStore();
  await pendingUserOpRecorder(m1)(event(310, 'send', { resend: native }));
  await recordPendingUserOperation({ chain: CHAIN, userOpHash: H(310), sender: TO, owner: FROM, resend: null, origin: 'other' }, m1, T0);
  let merged = userOpsFor((await loadPendingRegistry(m1)).records, CHAIN, FROM);
  check('a second record of the same operation never drops the pre-fill or the specific origin', merged.length === 1 && merged[0].resend?.amount === '5' && merged[0].origin === 'send');
  await recordPendingUserOperation({ chain: CHAIN, userOpHash: H(310), sender: TO, owner: FROM, resend: null, origin: 'swap' }, m1, T0);
  merged = userOpsFor((await loadPendingRegistry(m1)).records, CHAIN, FROM);
  check('…but a later specific origin replaces an earlier one', merged.length === 1 && merged[0].origin === 'swap');

  // Pass p28-emu2: one more optional key, `gasEstimate`, present only as 'pre-checked' when the operation's gas limits
  // came from the estimate checked before the device prompt. Records without it keep exactly their old shape.
  const withStandIn = { ...legacy, origin: 'swap', gasEstimate: 'pre-checked' };
  const standInReg = parseRegistry(JSON.stringify({ version: 1, records: [withStandIn] }));
  check('pass p28-emu2: a record with gasEstimate "pre-checked" parses and keeps it',
    !standInReg.readOnly && standInReg.records.length === 1 && standInReg.records[0].gasEstimate === 'pre-checked');
  check('pass p28-emu2: …any other value of it makes the registry read-only ("send-time", true, null, "")',
    ['send-time', true, null, ''].every((v) => parseRegistry(JSON.stringify({ version: 1, records: [{ ...legacy, gasEstimate: v }] })).readOnly));
  check('pass p28-emu2: …and it is accepted on a record without an origin too (old shape plus the key)',
    !parseRegistry(JSON.stringify({ version: 1, records: [{ ...legacy, gasEstimate: 'pre-checked' }] })).readOnly);
  {
    const sStore = memoryStore();
    await pendingUserOpRecorder(sStore)(event(320, 'swap', { gasEstimate: 'pre-checked' }));
    await pendingUserOpRecorder(sStore)(event(321, 'swap'));
    const sOps = userOpsFor((await loadPendingRegistry(sStore)).records, CHAIN, FROM);
    check('pass p28-emu2: the recorder keeps gasEstimate "pre-checked" from the event, and writes no such key otherwise',
      sOps.find((o) => o.userOpHash === H(320))?.gasEstimate === 'pre-checked' && !('gasEstimate' in (sOps.find((o) => o.userOpHash === H(321)) ?? { gasEstimate: 1 })));
    // Merge: the before-broadcast record has no source yet; the accepted one brings it — and a later write without it
    // (the Send screen's passkey path records again) never drops it.
    const mStore = memoryStore();
    check('pass p28-emu2: the before-broadcast record is written as before (no key)',
      (await pending.recordPendingUserOperationBeforeBroadcast(event(330, 'send'), mStore)) === 'created' &&
        !('gasEstimate' in userOpsFor((await loadPendingRegistry(mStore)).records, CHAIN, FROM)[0]));
    await pendingUserOpRecorder(mStore)(event(330, 'send', { gasEstimate: 'pre-checked' }));
    let mOps = userOpsFor((await loadPendingRegistry(mStore)).records, CHAIN, FROM);
    check('pass p28-emu2: …the accepted event merges gasEstimate into it', mOps.length === 1 && mOps[0].gasEstimate === 'pre-checked');
    await recordPendingUserOperation({ chain: CHAIN, userOpHash: H(330), sender: TO, owner: FROM, resend: null, origin: 'send' }, mStore, T0);
    mOps = userOpsFor((await loadPendingRegistry(mStore)).records, CHAIN, FROM);
    check('pass p28-emu2: …and a later record of the same operation without it never drops it', mOps.length === 1 && mOps[0].gasEstimate === 'pre-checked');
    const m2 = memoryStore();
    await recordPendingUserOperation({ chain: CHAIN, userOpHash: H(331), sender: TO, owner: FROM, resend: null, origin: 'send', gasEstimate: 'pre-checked' }, m2, T0);
    check('pass p28-emu2: recordPendingUserOperation (the Send screen\'s passkey path) writes it when given',
      userOpsFor((await loadPendingRegistry(m2)).records, CHAIN, FROM)[0]?.gasEstimate === 'pre-checked');
  }

  // The cap: the listener can never grow the registry past MAX_PENDING_RECORDS.
  const capStore = memoryStore();
  const capRecorder = pendingUserOpRecorder(capStore);
  for (let i = 0; i < MAX_PENDING_RECORDS + 6; i += 1) await capRecorder(event(1000 + i, 'swap'));
  const capped = (await loadPendingRegistry(capStore)).records;
  check('the registry stays capped (oldest operations dropped first)', capped.length === MAX_PENDING_RECORDS && !capped.some((r) => r.userOpHash === H(1000)) && capped.some((r) => r.userOpHash === H(1000 + MAX_PENDING_RECORDS + 5)), String(capped.length));
  check('a malformed event is not recorded', (await pendingUserOpRecorder(memoryStore())(event(5, 'swap', { userOpHash: '0x12' }))) === false);

  // The card: Check status for all, Send again only where a re-quote exists.
  const dropped = { state: 'unknown', resendOffered: true };
  check('Send with a pre-fill: "Send again" and the old offer sentence', userOpCanBeSentAgain({ origin: 'send', resend: native }) && userOpStatusSentence(dropped, { origin: 'send', resend: native }) === `${USEROP_RESEND_OFFER} ${STILL_INCLUDABLE}`);
  check('legacy record with a pre-fill: still "Send again"', userOpCanBeSentAgain({ resend: native }));
  for (const kind of kinds) {
    const line = userOpStatusSentence(dropped, { origin: kind, resend: null });
    if (userOpCanBeSentAgain({ origin: kind, resend: native }) || line !== `${USEROP_DROPPED_SENTENCE} ${STILL_INCLUDABLE} ${USEROP_RETRY_SENTENCES[kind]}` || line.includes('Send screen opens')) {
      check(`no Send again for ${kind}; the line says where to retry`, false, line);
    }
  }
  check('no "Send again" for any non-Send path; each line names where to retry', true);
  check('Send without a pre-fill (an NFT or a batch): no Send again, says to enter it again', !userOpCanBeSentAgain({ origin: 'send', resend: null }) && userOpStatusSentence(dropped, { origin: 'send', resend: null }).endsWith('open Send and enter it again; this operation cannot be filled in again automatically.'));
  check('retry sentences exact (Swap, WalletConnect, browser, multisig)',
    USEROP_RETRY_SENTENCES.swap === 'To try again, open Swap and get a new quote; nothing is resent from here.' &&
    USEROP_RETRY_SENTENCES.walletconnect === 'To try again, ask the app to send the request again; this wallet cannot resend an app’s request from here.' &&
    USEROP_RETRY_SENTENCES.browser === 'To try again, open the app in the in-app browser (Apps) and send it again from there; nothing is resent from here.' &&
    USEROP_RETRY_SENTENCES.multisig === 'To try again, open Multisig and build the operation again; the co-signers approve the new request. Nothing is resent from here.');
  check('pending / included lines are the same for every path', userOpStatusSentence({ state: 'in-bundler' }, { origin: 'swap', resend: null }) === 'The bundler still holds it and has not included it yet.' && userOpStatusSentence({ state: 'unknown', resendOffered: false }, { origin: 'browser', resend: null }).startsWith('The bundler has no record of it right now.'));
  check('card title names the path', userOpCardTitle({ userOpHash: H(200), origin: 'swap', resend: null }) === `Smart-account operation ${shortHashOf(H(200))} from Swap.` &&
    userOpCardTitle({ userOpHash: H(201), origin: 'browser', resend: null }) === `Smart-account operation ${shortHashOf(H(201))} requested by an app in the in-app browser.` &&
    userOpCardTitle({ userOpHash: H(202), origin: 'other', resend: null }) === `Smart-account operation ${shortHashOf(H(202))}.`);
  check('a bridge operation (Bridge screen, phase 21): its title and its retry sentence (exact)',
    userOpCardTitle({ userOpHash: H(204), origin: 'bridge', resend: null }) === `Smart-account operation ${shortHashOf(H(204))} from Bridge.` &&
      USEROP_RETRY_SENTENCES.bridge === 'To try again, open Bridge and get a new quote; nothing is resent from here.' &&
      userOpStatusSentence(dropped, { origin: 'bridge', resend: null }) === `${USEROP_DROPPED_SENTENCE} ${STILL_INCLUDABLE} To try again, open Bridge and get a new quote; nothing is resent from here.`);
  check('a handle operation (Wallet handle (ENS) screen, after pass p23-handle): its title and its retry sentence (exact)',
    userOpCardTitle({ userOpHash: H(205), origin: 'handle', resend: null }) === `Smart-account operation ${shortHashOf(H(205))} from Wallet handle (ENS).` &&
      USEROP_RETRY_SENTENCES.handle === 'To try again, open Wallet handle (ENS): it reads from the chain which step of the registration is done and offers the next one. Nothing is resent from here.' &&
      userOpStatusSentence(dropped, { origin: 'handle', resend: null }) === `${USEROP_DROPPED_SENTENCE} ${STILL_INCLUDABLE} ${USEROP_RETRY_SENTENCES.handle}`);
  check('a lending operation (Lend screen, phase 26 item 2): its title and its retry sentence (exact)',
    userOpCardTitle({ userOpHash: H(206), origin: 'lending', resend: null }) === `Smart-account operation ${shortHashOf(H(206))} from Lend.` &&
      USEROP_RETRY_SENTENCES.lending === 'To try again, open Lend: it reads your position and the reserve again before a new quote; nothing is resent from here.' &&
      userOpStatusSentence(dropped, { origin: 'lending', resend: null }) === `${USEROP_DROPPED_SENTENCE} ${STILL_INCLUDABLE} ${USEROP_RETRY_SENTENCES.lending}`);
  check('card title keeps the Send wording with a pre-fill', userOpCardTitle({ userOpHash: H(203), origin: 'send', resend: native }) === `Smart-account operation ${shortHashOf(H(203))}: 0.000000000000000005 test ETH to ${TO}.`);
  check('every path has a phrase entry and a retry sentence', USEROP_ORIGINS.every((k) => typeof USEROP_ORIGIN_PHRASES[k] === 'string' && USEROP_RETRY_SENTENCES[k].length > 20));
}

// ---------------------------------------------------------------------------
console.log('check-pending: user-facing copy');
// ---------------------------------------------------------------------------
{
  check('cancel explainer says it can fail', catalogEnglish('pending.replace.cancelExplainer').includes('if the original is included first, the cancellation is rejected'));
  check('the cancel risk line calls the recipient "yourself"', cancelRiskLine(FROM) === `This cancellation sends 0 to yourself (${FROM}), the account it comes from. Only the network fee is paid.`);
}

// ---------------------------------------------------------------------------
console.log('check-pending: the screens wire the gates in order (source)');
// ---------------------------------------------------------------------------
{
  const HERE = dirname(fileURLToPath(import.meta.url));
  const view = readFileSync(join(HERE, '../src/components/PendingTransactions.tsx'), 'utf8');
  const approve = view.slice(view.indexOf('const approve = async'), view.indexOf('const checkOp = async'));
  const order = ['quoteEndpointChange(', 'checkReplacementBeforeApproval(', 'evaluateBeforeSigning(', 'confirmSpendingCheck(', 'requireLocalAuth(replacementPromptTitle(action))', 'signWith(', 'sendEvmReplacement(', 'recordAcceptedSpend('];
  const at = order.map((t) => approve.indexOf(t));
  check('Approve: endpoint pinning → still pending + fees → spending limits → device check (titled) → sign → record the fee', at.every((i) => i >= 0) && at.every((i, k) => k === 0 || i > at[k - 1]), at.join());
  check('the spending check passes no URL (no simulation of the value) and the replacement input', /calls: input\.calls,\s*fee: input\.fee,\s*url: null/.test(approve));
  check('Approve is disabled while the pre-flight fails', /disabled=\{!q\.simulation\.ok\}/.test(view));
  check('the cancel confirm shows the "yourself" line, a speed-up the risk card', view.includes('cancelRiskLine(from)') && view.includes('<RiskWarnings url={s.url} wallet={from} to={q.to} data={q.data} transfersSubmittedByOthers={false} />'));
  check('smart-account rows show the sentence and Check status, never a replacement', view.includes('{SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE}') && view.includes('title="Check status"') && !/sendUserOperation/.test(view));
  check('Send again asks the bundler once more first', /const sendAgain = async[\s\S]*checkUserOperation\([\s\S]*onSendAgain\?\.\(record\)/.test(view));
  // Pass p20b finding 10: after "Included in transaction …" the card kept
  // the "cannot be sped up or cancelled…" paragraph, which only applies
  // while the operation may still be pending.
  const show = pending.userOpShowsNoReplacementSentence;
  check('the no-replacement paragraph shows before a status read, while in the bundler and while unknown',
    show(null) && show(undefined) && show({ state: 'in-bundler' }) && show({ state: 'unknown', resendOffered: false }) && show({ state: 'unknown', resendOffered: true }));
  check('…and is dropped once the status reads "Included …" (succeeded or reverted)',
    !show({ state: 'included', success: true, txHash: H(78) }) && !show({ state: 'included', success: false, txHash: null }));
  const gatedOk = (src) => /\{userOpShowsNoReplacementSentence\(status\) \? \(\s*<Text[^>]*>\{SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE\}<\/Text>\s*\) : null\}/.test(src) &&
    (src.match(/\{SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE\}/g) ?? []).length === 1;
  check('the card renders the paragraph only through that rule (source)', gatedOk(view));
  const oldView = view.replace(/\{userOpShowsNoReplacementSentence\(status\) \? \(\s*(<Text[^>]*>\{SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE\}<\/Text>)\s*\) : null\}/, '$1');
  check('mutant caught: the paragraph shown unconditionally (the old card)', oldView !== view && !gatedOk(oldView));
  const sendScreen = partsText(appSource, screenParts(appSource, 'Send'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Send success view offers it for the transaction just sent', sendScreen.includes('<PendingTransactionsSection from={quotedFrom} onlyHash={result.txid} />'));
  // Pass p28-emu2: the call also hands over which estimate the gas limits came from (the pin changed in place).
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the passkey submit path remembers the operation itself (origin send)', (sendScreen.match(/rememberUserOperation\(quote, userOpHash, gasEstimateSource\)/g) ?? []).length === 1 && sendScreen.includes("origin: 'send',"));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the sendAa submit path hands its pre-fill to the shared listener', sendScreen.includes("sendAa(bundle, signer, quote, { kind: 'send', resend: resendFor(quote) })"));
  check('Activity cards: the path title, the per-path status line, Send again only where a re-quote exists',
    view.includes('{userOpCardTitle(record)}') && view.includes('userOpStatusSentence(status, record)') && view.includes('userOpCanBeSentAgain(record) && onSendAgain'));
  // Pass p20d finding 7: a card title can carry a full 42-character
  // recipient (a multisig's address); it is spoken short, shown in full.
  const { withShortAddresses } = await import('../src/a11y.ts');
  const { userOpCardTitle: cardTitle } = await import('../src/wallet/pending-transactions.ts');
  const MULTISIG = '0x944caA404e389b18b2fe251e969EdD7A220d0d38';
  const multisigTitle = cardTitle({ userOpHash: H(204), origin: 'send', resend: { recipient: MULTISIG, amount: '5', decimals: 18, symbol: 'test ETH', tokenId: null } });
  check('the card title with a multisig recipient is spoken with the short address and nothing else changed (exact)',
    withShortAddresses(multisigTitle) === `Smart-account operation ${shortHashOf(H(204))}: 0.000000000000000005 test ETH to 0x944c…0d38.` && multisigTitle.includes(MULTISIG));
  const spokenOk = (src) =>
    src.includes('<Text accessibilityLabel={withShortAddresses(userOpCardTitle(record))} style={[styles.text, { color: theme.text }]}>') &&
    src.includes('accessibilityLabel={withShortAddresses(pendingGroupSentence(group, { nativeSymbol: symbol, nowMs, tokens: lineTokens }))}');
  check('the user-operation card title and the pending-transaction sentence are spoken through withShortAddresses (source)', spokenOk(view));
  check('…mutant caught: the title spoken in full again',
    !spokenOk(view.replace('<Text accessibilityLabel={withShortAddresses(userOpCardTitle(record))} style=', '<Text style=')));
  const activity = readFileSync(join(HERE, '../src/screens/ActivityScreen.tsx'), 'utf8');
  check('Activity shows the section in the list, the unavailable and the error states', (activity.match(/\{pendingSection\}/g) ?? []).length === 3 && activity.includes('replacementLine={isEvmSlot && account ? replacementRowLine(pendingRecords, evmChain.caip2, item.id, account.address) : null}'));
  // Pass p22b: a stuck cold-signed transaction could not be sped up or
  // cancelled once its success view was closed, because Activity hid this
  // section for a watch-only account. It is shown for a watch-only account
  // now (a multisig still sends nothing through sendEvm), and its Speed up /
  // Cancel open the cold-signing screen in replacement mode — the same
  // component and routing the cold success view uses.
  const pendingCond = (src) => /const pendingSection =\s*isEvmSlot && account && activeAccount\?\.multisig !== true \? \(\s*<PendingTransactionsSection/.test(src);
  // Phase 25 item 0b: the Solana token sends this phone broadcast are listed on
  // Activity too — only on the Solana slot, never for a multisig or a watched
  // account (neither can have sent one), with the owner's address as the key.
  check('Activity mounts SolanaPendingTransactionsSection on the Solana slot only, not for a multisig or watch-only account',
    /isSolanaSlot && account && activeAccount\?\.multisig !== true && activeAccount\?\.watchOnly !== true \? \(\s*(?:\/\/[^\n]*\n\s*)*<SolanaPendingTransactionsSection owner=\{account\.address\} \/>/.test(activity));
  check('Activity imports SolanaPendingTransactionsSection from the shared component', /import \{[^}]*SolanaPendingTransactionsSection[^}]*\} from '\.\.\/components\/PendingTransactions'/.test(activity));
  check('p22b: Activity shows "Pending on this phone" for a watch-only account (only a multisig is left out)', pendingCond(activity));
  check('…mutant caught: the old condition that hid it for a watch-only account',
    !pendingCond(activity.replace('isEvmSlot && account && activeAccount?.multisig !== true ? (', 'isEvmSlot && account && activeAccount?.watchOnly !== true && activeAccount?.multisig !== true ? (')));
  check('…its Speed up and Cancel route a watch-only account to the cold-signing screen in replacement mode (as the cold success view, the same component)',
    view.includes('const coldReplace = activeAccount?.watchOnly === true;') &&
      view.includes("? navigation.navigate('ColdSign', { replace: { hash: group.latest.hash, action: 'speed-up' } })") &&
      view.includes("? navigation.navigate('ColdSign', { replace: { hash: group.latest.hash, action: 'cancel' } })") &&
      readFileSync(join(HERE, '../src/screens/ColdSignScreen.tsx'), 'utf8').includes('<PendingTransactionsSection from={from} onlyHash={result.txid} />'));
  // A wipe forgets the registry with the rest of the wallet's on-device state (CTO, phase 19 item 3).
  // The wallet provider: WalletContext.tsx and the hooks it is composed of (wallet-provider-source.mjs).
  const walletContext = walletProviderText();
  check('WalletContext registers the pending recorder once on the operation-sent channel', (walletContext.match(/addAaOperationSentListener\(pendingUserOpRecorder\(AsyncStorage\)\)/g) ?? []).length === 1);
  check('the wallet wipe resets the pending-transaction registry', /import \{[^}]*\bresetPendingRegistry\b[^}]*\} from '\.\.\/pending-transactions';/.test(walletContext) && walletContext.includes('await resetPendingRegistry(AsyncStorage).catch(() => undefined);'));
}

// ---------------------------------------------------------------------------
console.log('check-pending: a broadcast refused for its fee is said plainly (pass p21e finding A2)');
// ---------------------------------------------------------------------------
{
  const RAW = 'RPC error -32000: transaction underpriced (eth_sendRawTransaction)';
  const sentence =
    'The network endpoint refused this transaction because its fee is below what that node accepts ' +
    '("transaction underpriced"). Nothing was sent. Try again, or review the transaction again for a fresh fee.';
  const note =
    'The minimum-fee rehearsal is still on and this screen still holds its quote: approve again to retry, ' +
    'or go back and turn the rehearsal off in Settings → Developer to send at the usual fee.';
  check('the exact sentences', send.TX_UNDERPRICED_TITLE === 'The network endpoint refused the fee.' && send.TX_UNDERPRICED_SENTENCE === sentence && send.TX_UNDERPRICED_REHEARSAL_NOTE === note);
  const d = send.describeSendError(new Error(RAW), 'test ETH', 'test ETH');
  check('the live p21e refusal: plain title, the sentence, then the technical line', d.title === send.TX_UNDERPRICED_TITLE && d.detail === `${sentence}\n\nTechnical detail: ${RAW}`, JSON.stringify(d));
  const dr = send.describeSendError(new Error(RAW), 'test ETH', 'test ETH', { minimumFeeRehearsal: true });
  check('a minimum-fee rehearsal adds that the option stays on', dr.detail === `${sentence} ${note}\n\nTechnical detail: ${RAW}`);
  for (const raw of [
    'transaction underpriced: gas tip cap 0, minimum needed 1',
    'gas tip cap 0, minimum needed 1',
    'max fee per gas less than block base fee: address 0x772e, maxFeePerGas: 1, baseFee: 15',
  ]) {
    check(`matched: "${raw}"`, send.describeSendError(new Error(raw), 'ETH').title === send.TX_UNDERPRICED_TITLE);
  }
  const REPL = 'RPC error -32000: replacement transaction underpriced (eth_sendRawTransaction)';
  const rd = send.describeSendError(new Error(REPL), 'test ETH', 'test ETH', { minimumFeeRehearsal: true });
  check('"replacement transaction underpriced" gets its own sentence (no rehearsal note)',
    rd.title === 'Another transaction with the same nonce is waiting.' &&
      rd.detail ===
        'The network endpoint refused this transaction because it already holds a pending transaction from this ' +
          "account with the same nonce, and this one's fee is not high enough to replace it (\"replacement " +
          'transaction underpriced"). Nothing was sent. Wait for the pending transaction to be included, or speed it ' +
          `up or cancel it from Activity.\n\nTechnical detail: ${REPL}`, JSON.stringify(rd));
  // Every other error is worded exactly as before.
  for (const raw of ['RPC error -32000: nonce too low (eth_sendRawTransaction)', 'RPC error -32000: already known', 'execution reverted', 'underpriced']) {
    const x = send.describeSendError(new Error(raw), 'ETH');
    check(`unchanged: "${raw}"`, x.title === 'The transaction could not be sent.' && x.detail === raw, JSON.stringify(x));
  }
  check('unchanged: an insufficient-funds refusal keeps its fee title', send.describeSendError(new Error('insufficient funds for gas * price + value'), 'test ETH', 'test ETH').title === 'Not enough test ETH to pay the network fee.');
  const sendSrc = partsText(appSource, screenParts(appSource, 'Send'));
  // wiring pin (SendScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: the Send screen passes the rehearsal flag at the broadcast catch (source)',
    sendSrc.includes('?? describeError(e, minimumFeeRehearsalOf(quote) !== null);') &&
      sendSrc.includes('describeSendError(e, symbol, evmChain.displaySymbol, { minimumFeeRehearsal })'));
  const sendTs = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/wallet/send.ts'), 'utf8');
  check('a replacement refused as underpriced keeps its own plain sentence (sendEvmReplacement)',
    sendTs.includes('if (/underpriced/i.test(message)) throw new ReplacementRefusedError(REPLACEMENT_UNDERPRICED_SENTENCE, message);'));
}

// ---------------------------------------------------------------------------
console.log('check-pending: the section after a replacement is sent (pass p21g: the card vanished until a pull-to-refresh)');
// ---------------------------------------------------------------------------
{
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const { resolve: resolvePath } = await import('node:path');
  const HERE_S = dirname(fileURLToPath(import.meta.url));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const gate = () => {
    let open;
    const p = new Promise((r) => {
      open = r;
    });
    return { p, open };
  };
  // A store whose next write can be made to fail (a settle that is not stored).
  const flakyStore = () => {
    const base = memoryStore();
    return {
      ...base,
      failNext: false,
      async setItem(k, v) {
        if (this.failNext) {
          this.failNext = false;
          throw new Error('storage full');
        }
        return base.setItem(k, v);
      },
    };
  };
  // Neither a card nor a notice for nonce 5 while its records are stored is the gap.
  const gapIn = (views) => views.filter((v) => v.groups.length === 0 && v.notices.length === 0 && v.registry.records.some((r) => r.kind === 'tx' && r.nonce === '5'));

  const run = async (mod) => {
    const store = flakyStore();
    const ORIG = H(0x5001);
    await mod.recordPendingTransaction(rec(5, { hash: ORIG }), store);
    const node = fakeNode({ latestNonce: 5n, pendingNonce: 6n });
    node.state.txs.set(ORIG, null);
    const views = [];
    let readerGate = null;
    const refresher = mod.createPendingSectionRefresher({
      chain: CHAIN,
      from: FROM,
      store,
      now: () => T0 + 10_000,
      reader: async () => {
        if (readerGate) await readerGate.p;
        return mod.nodeReader(node.transport);
      },
      apply: (v) => views.push(v),
    });
    await refresher.refresh();
    const before = views.at(-1);
    // Broadcast the speed-up through the real send path (it records it).
    const group = mod.nonceGroups((await mod.loadPendingRegistry(store)).records, CHAIN, FROM)[0];
    const quote = await send.prepareEvmReplacement(URL, group, 'speed-up', CHAIN, { transport: node.transport });
    const sent = await send.sendEvmReplacement(URL, signer, quote, null, { transport: node.transport, store, now: () => T0 + 20_000 });
    node.state.txs.set(sent.txid, null);
    // The re-read right after the broadcast, with the network not answering yet.
    readerGate = gate();
    const drawnBefore = views.length;
    const first = refresher.refresh();
    for (let i = 0; i < 20 && views.length === drawnBefore; i++) await tick();
    const atOnce = views.length > drawnBefore ? views.at(-1) : null;
    readerGate.open();
    readerGate = null;
    await first;
    const waiting = views.at(-1);
    // The 15-second poll after a block included the replacement; the first
    // poll's settle is not stored, the next one's is.
    node.state.receipts.set(sent.txid, { block: 90n });
    node.state.txs.set(sent.txid, 90n);
    node.state.txs.delete(ORIG);
    node.state.latestNonce = 6n;
    store.failNext = true;
    const polled = views.length;
    await refresher.refresh();
    const afterFailedSettle = views.slice(polled);
    await refresher.refresh();
    const final = views.at(-1);
    return { before, sent, atOnce, waiting, afterFailedSettle, final, views, ORIG };
  };

  const r = await run(pending);
  check('before the speed-up: one card, the original read as pending', r.before.groups.length === 1 && r.before.groups[0].status?.state === 'pending' && pending.replacementWaitingSentence(r.before.groups[0].group) === null);
  const g = r.atOnce?.groups[0];
  check('right after the broadcast, BEFORE the network answers, the card shows the replacement (both broadcasts, the new one newest, its status not read yet)',
    r.atOnce !== null && r.atOnce.groups.length === 1 && g.group.txs.length === 2 && g.group.latest.hash === r.sent.txid && g.status === null && r.atOnce.notices.length === 0,
    JSON.stringify(r.atOnce?.groups.map((x) => [x.group.txs.length, x.status])));
  const line = g ? pending.replacementWaitingSentence(g.group) : null;
  check('…with the waiting line naming both hashes and the nonce (exact)',
    line === `Speed-up sent: ${shortHashOf(r.sent.txid)} replaces ${shortHashOf(r.ORIG)} (nonce 5). Waiting for a block to include one of them; this list checks again every 15 seconds and then says which one was included.`,
    String(line));
  check('…then the network answer: still pending, read for the replacement', r.waiting.groups.length === 1 && r.waiting.groups[0].status?.state === 'pending' && r.waiting.groups[0].group.latest.hash === r.sent.txid);
  check('the poll that finds the replacement included but cannot store the result keeps the card (status "mined", its own line), never a view with neither card nor notice',
    r.afterFailedSettle.length > 0 && r.afterFailedSettle.every((v) => v.groups.length === 1 || v.notices.length === 1) &&
      r.afterFailedSettle.at(-1).groups[0]?.status?.state === 'mined' &&
      pending.minedNotRecordedSentence(r.afterFailedSettle.at(-1).groups[0].status) === `A block included transaction ${shortHashOf(r.sent.txid)} (block 90). This list records the result on its next check.`,
    JSON.stringify(r.afterFailedSettle.map((v) => [v.groups.length, v.notices.length])));
  check('the next poll stores the result: the card leaves and the "Sped up" notice appears in the SAME draw, no reload',
    r.final.groups.length === 0 && r.final.notices.length === 1 && r.final.notices[0].outcome === 'replaced' && r.final.notices[0].minedHash === r.sent.txid &&
      resolvedSentence(r.final.notices[0]) === `Sped up: transaction ${shortHashOf(r.ORIG)} (nonce 5) was replaced by ${shortHashOf(r.sent.txid)}, included in block 90.`,
    JSON.stringify([r.final.groups.length, r.final.notices.length]));
  check('in the whole sequence there is no draw with neither the card nor the notice while the nonce is stored', gapIn(r.views).length === 0);

  // Refreshes that overlap: an older network answer is never drawn over a newer one.
  {
    const store = memoryStore();
    const ORIG = H(0x5101);
    await recordPendingTransaction(rec(5, { hash: ORIG }), store);
    const stale = fakeNode({ latestNonce: 5n });
    stale.state.txs.set(ORIG, null);
    const fresh = fakeNode({ latestNonce: 6n });
    fresh.state.receipts.set(ORIG, { block: 91n });
    const slow = gate();
    const views = [];
    let calls = 0;
    const refresher = pending.createPendingSectionRefresher({
      chain: CHAIN,
      from: FROM,
      store,
      now: () => T0,
      reader: async () => {
        calls += 1;
        if (calls === 1) {
          // The first refresh's endpoint answers late, with what it saw before the block.
          return nodeReader(async (m, params) => {
            await slow.p;
            return stale.transport(m, params);
          });
        }
        return nodeReader(fresh.transport);
      },
      apply: (v) => views.push(v),
    });
    const a = refresher.refresh();
    for (let i = 0; i < 20 && calls === 0; i++) await tick();
    await refresher.refresh();
    const drawnAfterB = views.length;
    const bView = views.at(-1);
    slow.open();
    await a;
    check('overlapping refreshes: the later one draws the included transaction (no card; a plain send keeps no notice)', bView.groups.length === 0 && bView.registry.records.length === 0);
    check('…and the earlier one, answering late with "pending", draws nothing over it', views.length === drawnAfterB, `${views.length} vs ${drawnAfterB}`);
  }

  // Pass p24-solhist finding 6: smart-account operations included long ago
  // stayed listed because only "Check status" settled them. The re-read now
  // asks the configured bundler too (a few per re-read) and settles exactly
  // as "Check status" does.
  {
    const RECEIPT_TX = H(0x7e57);
    const fakeBundler = (state) => {
      const calls = [];
      const fn = async (method, params) => {
        calls.push([method, params[0]]);
        if (state.error) throw new Error('bundler down');
        if (method === 'eth_getUserOperationReceipt') return state.receipts.get(params[0]) ?? null;
        if (method === 'eth_getUserOperationByHash') return state.ops.get(params[0]) ?? null;
        throw new Error(`unexpected ${method}`);
      };
      return { fn, calls };
    };
    const opSection = async (mod, { hashes, state, bundlerOff = false, noOption = false }) => {
      const store = memoryStore();
      for (const [i, h] of hashes.entries()) {
        await mod.recordPendingUserOperation({ chain: CHAIN, userOpHash: h, sender: TO, owner: FROM, resend: null, origin: 'other', sentAt: T0 + i }, store, T0 + i);
      }
      const b = fakeBundler(state);
      const views = [];
      let bundlerReads = 0;
      const refresher = mod.createPendingSectionRefresher({
        chain: CHAIN,
        from: FROM,
        store,
        now: () => T0 + 60_000,
        reader: async () => null,
        ...(noOption ? {} : {
          bundler: async () => {
            bundlerReads += 1;
            return bundlerOff ? null : b.fn;
          },
        }),
        apply: (v) => views.push(v),
      });
      return { store, b, views, refresher, bundlerReads: () => bundlerReads, mod };
    };
    const opsIn = async (mod, store) => mod.userOpsFor((await mod.loadPendingRegistry(store)).records, CHAIN, FROM).map((r) => r.userOpHash);
    const A = H(0xa0491), B = H(0xa0cea);
    const includedRun = async (mod) => {
      const state = { receipts: new Map([[A, { success: true, receipt: { transactionHash: RECEIPT_TX } }]]), ops: new Map(), error: false };
      const sec = await opSection(mod, { hashes: [A, B], state });
      await sec.refresher.refresh();
      return { sec, left: await opsIn(mod, sec.store), last: sec.views.at(-1) };
    };
    const inc = await includedRun(pending);
    check('a receipt answered: the poll settles the operation with no tap — it leaves the registry, exactly as after "Check status"',
      !inc.left.includes(A) && inc.left.includes(B), JSON.stringify(inc.left));
    check('…and the draw shows it once more as included, with the "Check status" sentence (exact)',
      inc.last.settledUserOps?.length === 1 && inc.last.settledUserOps[0].userOpHash === A &&
        inc.last.userOpStatuses?.[A]?.state === 'included' &&
        pending.userOpStatusSentence(inc.last.userOpStatuses[A], inc.last.settledUserOps[0]) === `Included in transaction ${shortHashOf(RECEIPT_TX)}.`,
      JSON.stringify(inc.last.userOpStatuses));
    check('…the other operation (no receipt, the bundler has no record, one minute old) stays, read as unknown with no "Send again"',
      inc.last.userOpStatuses?.[B]?.state === 'unknown' && inc.last.userOpStatuses[B].resendOffered === false);
    {
      const state = { receipts: new Map([[A, { success: false, receipt: { transactionHash: RECEIPT_TX } }]]), ops: new Map(), error: false };
      const sec = await opSection(pending, { hashes: [A], state });
      await sec.refresher.refresh();
      const st = sec.views.at(-1).userOpStatuses?.[A];
      check('a reverted operation is settled the same way: removed and shown "Included, but the operation reverted." (exact)',
        (await opsIn(pending, sec.store)).length === 0 && pending.userOpStatusSentence(st) === 'Included, but the operation reverted.');
    }
    {
      const state = { receipts: new Map(), ops: new Map([[A, { userOpHash: A }]]), error: false };
      const sec = await opSection(pending, { hashes: [A], state });
      const before = (await sec.store.getItem('shiba-wallet.pending-tx.v1'));
      await sec.refresher.refresh();
      check('a null receipt with the operation still in the bundler: the record is unchanged (byte for byte) and the card reads "The bundler still holds it…"',
        before !== null && (await sec.store.getItem('shiba-wallet.pending-tx.v1')) === before && sec.views.at(-1).userOpStatuses?.[A]?.state === 'in-bundler');
    }
    {
      const state = { receipts: new Map(), ops: new Map(), error: true };
      const sec = await opSection(pending, { hashes: [A], state });
      const before = (await sec.store.getItem('shiba-wallet.pending-tx.v1'));
      await sec.refresher.refresh();
      const last = sec.views.at(-1);
      check('a bundler error: the record is unchanged and no status is drawn for it (the card keeps what it showed)',
        before !== null && (await sec.store.getItem('shiba-wallet.pending-tx.v1')) === before && sec.b.calls.length === 1 && last.userOpStatuses?.[A] === undefined);
    }
    {
      const state = { receipts: new Map(), ops: new Map(), error: false };
      const off = await opSection(pending, { hashes: [A], state, bundlerOff: true });
      await off.refresher.refresh();
      const none = await opSection(pending, { hashes: [A], state, noOption: true });
      await none.refresher.refresh();
      check('no bundler configured for the network: no bundler request, the record kept, one draw only (from the registry)',
        off.bundlerReads() === 1 && off.b.calls.length === 0 && off.views.length === 1 && (await opsIn(pending, off.store)).length === 1 &&
          none.views.length === 1 && none.b.calls.length === 0);
    }
    {
      const hashes = [1, 2, 3, 4, 5].map((n) => H(0xb000 + n));
      const state = { receipts: new Map(), ops: new Map(), error: false };
      const sec = await opSection(pending, { hashes, state });
      await sec.refresher.refresh();
      const first = sec.b.calls.filter((c) => c[0] === 'eth_getUserOperationReceipt').map((c) => c[1]);
      await sec.refresher.refresh();
      const both = sec.b.calls.filter((c) => c[0] === 'eth_getUserOperationReceipt').map((c) => c[1]);
      check(`bounded: one re-read asks about at most ${pending.PENDING_USEROP_CHECKS_PER_REFRESH} operations (oldest first), and the next re-read takes the others in turn`,
        pending.PENDING_USEROP_CHECKS_PER_REFRESH === 3 && first.join() === hashes.slice(0, 3).join() &&
          new Set(both).size === 5 && both.length === 6,
        JSON.stringify([first.length, both.length]));
    }
    // In-suite mutant: the refresher without the smart-account read (the old code).
    const srcP = readFileSync(join(HERE_S, '../src/wallet/pending-transactions.ts'), 'utf8');
    const POLL = '      if (ops.length > 0 && options.bundler) {';
    const toUrlsP = (src) => src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(join(HERE_S, '../src/wallet'), spec)).href}'`);
    const mDir = join(HERE_S, `.mutants-pending-userop-${process.pid}`);
    mkdirSync(mDir, { recursive: true });
    try {
      const f = join(mDir, 'pending-no-userop-poll.ts');
      writeFileSync(f, toUrlsP(srcP.replace(POLL, '      if (false) {')));
      const mod = await import(pathToFileURL(f).href);
      const m = await includedRun(mod);
      check('MUTANT caught: without the bundler read on the re-read, the included operation stays listed until a tap',
        srcP.includes(POLL) && m.left.includes(A));
    } finally {
      rmSync(mDir, { recursive: true, force: true });
    }
    const pcsU = readFileSync(join(HERE_S, '../src/components/PendingTransactions.tsx'), 'utf8');
    check('the section hands the refresher the bundler configured now (getAaConfig at each re-read, never stored) and draws the statuses and settled operations (source)',
      /bundler: async \(\) => \{\n\s+const aa = await getAaConfig\(chain\);\n\s+return aa\.bundlerUrl \? httpTransport\(aa\.bundlerUrl\) : null;\n\s+\},/.test(pcsU) &&
        pcsU.includes('view.settledUserOps ?? []') && pcsU.includes('const fresh = view.userOpStatuses?.[record.userOpHash];'));
  }

  // The component draws through the refresher and renders the new lines (source).
  const pcs = readFileSync(join(HERE_S, '../src/components/PendingTransactions.tsx'), 'utf8');
  check('the section re-reads through createPendingSectionRefresher (no own copy of the old two-step refresh)',
    pcs.includes('createPendingSectionRefresher({') && pcs.includes('const refresh = useCallback(() => refresher.refresh(), [refresher]);') &&
      !pcs.includes('refreshAccountPending(') && !/results\.filter\(\(r\) => r\.status\.state !== 'mined'\)/.test(pcs));
  check('the card renders the waiting line and the included-not-yet-recorded line',
    pcs.includes("{replacementWaitingSentence(group) && status?.state !== 'mined' ? (") && pcs.includes('{minedNotRecordedSentence(status)}'));

  // Mutants of pending-transactions.ts, run through the same sequence.
  const pendingSrc = readFileSync(join(HERE_S, '../src/wallet/pending-transactions.ts'), 'utf8');
  const toUrls = (src) => src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(join(HERE_S, '../src/wallet'), spec)).href}'`);
  const mutantDir = join(HERE_S, `.mutants-pending-section-${process.pid}`);
  mkdirSync(mutantDir, { recursive: true });
  try {
    // (Since pass p24-solhist finding 6 the final draw also carries the
    // smart-account statuses and keeps the earlier group statuses when no
    // node answered; the mutant is the same old step order.)
    const FINAL = '      draw(pendingSectionView(after, options.chain, options.from, nodeAsked ? results : shown, { statuses: userOpStatuses, settled: settledUserOps }));';
    const GAP = "      draw({ ...pendingSectionView(after, options.chain, options.from, nodeAsked ? results : shown, { statuses: userOpStatuses, settled: settledUserOps }), groups: results.filter((x) => x.status.state !== 'mined').map((x) => ({ group: x.group, status: x.status })) });";
    const gapFile = join(mutantDir, 'pending-gap.ts');
    writeFileSync(gapFile, toUrls(pendingSrc.replace(FINAL, GAP)));
    const gapMod = await import(pathToFileURL(gapFile).href);
    const gr = await run(gapMod);
    check('MUTANT caught: the old step order (drop "mined" groups, then read the notice) leaves a draw with neither card nor notice when the settle is not stored',
      pendingSrc.includes(FINAL) && gapIn(gr.views).length > 0, String(gapIn(gr.views).length));

    const FIRST = '        draw(pendingSectionView(registry, options.chain, options.from, shown));';
    const lateFile = join(mutantDir, 'pending-no-first-draw.ts');
    writeFileSync(lateFile, toUrls(pendingSrc.replace(FIRST, '        void shown;')));
    const lateMod = await import(pathToFileURL(lateFile).href);
    const lr = await run(lateMod);
    check('MUTANT caught: without the first draw from the registry the replacement is not shown until the network answers',
      pendingSrc.includes(FIRST) && lr.atOnce === null);
  } finally {
    rmSync(mutantDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
console.log('check-pending: phase 25 item 0b — Solana token transfers in the registry');
// ---------------------------------------------------------------------------
{
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const { resolve: resolvePath } = await import('node:path');
  const { base58 } = await import('@scure/base');
  const HERE_Z = dirname(fileURLToPath(import.meta.url));
  const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
  const MAINNET_SOL = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
  // Public addresses from the record (Account 1's and Account 2's devnet addresses, Circle's devnet USDC mint).
  const SENDER = 'EK5jKrBRwvQXXsSERGN6jEoYaofE2PNiZWQoaCLtrYPv';
  const RECIPIENT = '9WMgKdmRJBZy8WQ6Q9T6VjJN4wyT9jQenDvfvLFe471n';
  const MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
  const sig = (n) => base58.encode(new Uint8Array(64).fill(n));
  const sol = (over = {}) => ({
    kind: 'solana', chain: DEVNET, signature: sig(1), sender: SENDER, mint: MINT, amount: '1000000', decimals: 6, symbol: 'USDC', recipient: RECIPIENT, sentAt: T0, ...over,
  });
  check('the fixtures are well formed (64-byte signature, 32-byte addresses)',
    base58.decode(sig(1)).length === 64 && [SENDER, RECIPIENT, MINT].every((a) => base58.decode(a).length === 32));
  check('a Solana record passes the strict parser', pending.validateRecord(sol()) !== null);

  // Old stores load byte for byte, and keep doing so beside a Solana record.
  const txRec = txRecordFromQuote(FROM, quoteLike(), H(0xa1), T0);
  const opOld = { kind: 'userop', chain: CHAIN, userOpHash: H(0xb1), sender: TO, owner: FROM_L, sentAt: T0, resend: null };
  const opNew = { ...opOld, userOpHash: H(0xb2), origin: 'bridge' };
  const resolved = { kind: 'resolved', chain: CHAIN, from: FROM_L, nonce: '7', outcome: 'replaced', minedHash: H(0xc2), block: '100', success: true, original: H(0xc1), hashes: [H(0xc1), H(0xc2)], resolvedAt: T0 };
  const marker = { kind: 'marker', chain: CHAIN, from: FROM_L, nonce: '8', outcome: 'cancelled', minedHash: H(0xd2), original: H(0xd1), markedAt: T0 };
  const oldDoc = JSON.stringify({ version: 1, records: [txRec, opOld, opNew, resolved, marker] });
  const oldParsed = parseRegistry(oldDoc);
  check('a store written before this slice (tx, both userop shapes, a notice, a marker) loads as before: nothing dropped, writable, every record byte for byte',
    oldParsed.readOnly === false && oldParsed.records.length === 5 && JSON.stringify({ version: 1, records: oldParsed.records }) === oldDoc);
  const store = memoryStore({ [PENDING_TX_KEY]: oldDoc });
  const state = await pending.recordPendingSolanaTransferBeforeBroadcast(sol(), store, T0);
  const written = JSON.parse(store.map.get(PENDING_TX_KEY));
  check('recording a Solana transfer into that store: created, appended, and the five old records written back byte for byte',
    state === 'created' && written.records.length === 6 &&
      JSON.stringify(written.records.slice(0, 5)) === JSON.stringify(JSON.parse(oldDoc).records) && JSON.stringify(written.records[5]) === JSON.stringify(sol()));
  check('…the document still parses writable with all six', (() => {
    const r = parseRegistry(store.map.get(PENDING_TX_KEY));
    return r.readOnly === false && r.records.length === 6;
  })());
  check('…a second record of the same signature: existed, nothing written twice',
    (await pending.recordPendingSolanaTransferBeforeBroadcast(sol(), store, T0)) === 'existed' &&
      JSON.parse(store.map.get(PENDING_TX_KEY)).records.length === 6);
  check('…the EVM views never see it (nonce groups, smart-account operations, notices)',
    nonceGroups(written.records, CHAIN, FROM).length === 1 && userOpsFor(written.records, CHAIN, FROM).length === 2 &&
      resolvedNotices(written.records, CHAIN, FROM).length === 1 && pending.solanaTransfersFor(written.records, DEVNET, SENDER).length === 1 &&
      pending.solanaTransfersFor(written.records, MAINNET_SOL, SENDER).length === 0);
  check('…and the cap still applies to it (pruneRecords keeps it like any pending record)',
    pruneRecords([...written.records], T0).length === 6);

  // A malformed Solana record is refused as a malformed EVM one is: the document turns read-only.
  const bad = [
    ['an EVM chain id', { chain: CHAIN }],
    ['a chain that is not CAIP-2 Solana', { chain: 'solana:short' }],
    ['a signature that is not 64 bytes', { signature: base58.encode(new Uint8Array(32).fill(1)) }],
    ['a signature that is not base58', { signature: '0OIl' + sig(1).slice(4) }],
    ['a sender that is not 32 bytes', { sender: sig(2) }],
    ['a 0x mint', { mint: '0x' + 'ab'.repeat(20) }],
    ['a recipient that is not base58', { recipient: 'not a key' }],
    ['an amount of 0', { amount: '0' }],
    ['a fractional amount', { amount: '1.5' }],
    ['a leading-zero amount', { amount: '01' }],
    ['decimals 256', { decimals: 256 }],
    ['decimals as text', { decimals: '6' }],
    ['an empty symbol', { symbol: '' }],
    ['a sent time of 0', { sentAt: 0 }],
  ];
  const refusedAll = bad.every(([, over]) => pending.validateRecord(sol(over)) === null);
  check(`the strict parser refuses each of ${bad.length} malformed Solana records`, refusedAll,
    bad.filter(([, over]) => pending.validateRecord(sol(over)) !== null).map(([n]) => n).join(', '));
  const extra = { ...sol(), note: 'x' };
  const missing = { ...sol() };
  delete missing.symbol;
  check('…an extra key and a missing key are refused too', pending.validateRecord(extra) === null && pending.validateRecord(missing) === null);
  const damaged = parseRegistry(JSON.stringify({ version: 1, records: [txRec, sol({ amount: '0' })] }));
  check('…and a document holding one turns read-only with the valid records still shown (the EVM rule)',
    damaged.readOnly === true && damaged.records.length === 1 && damaged.records[0].kind === 'tx');
  const dup = parseRegistry(JSON.stringify({ version: 1, records: [sol(), sol()] }));
  check('…a duplicated signature is refused like a duplicated hash', dup.readOnly === true && dup.records.length === 1);
  const ro = memoryStore({ [PENDING_TX_KEY]: JSON.stringify({ version: 1, records: [sol({ amount: '0' })] }) });
  check('recording into a damaged registry resolves "failed" and writes nothing',
    (await pending.recordPendingSolanaTransferBeforeBroadcast(sol({ signature: sig(9) }), ro, T0)) === 'failed' &&
      ro.map.get(PENDING_TX_KEY) === JSON.stringify({ version: 1, records: [sol({ amount: '0' })] }));

  // The status of a signature (getSignatureStatuses).
  const from = (st) => pending.solanaStatusFrom(st, { sentAt: T0 }, T0 + 5_000);
  check('statuses: confirmed or finalized = included; processed = not yet; err = included but failed; null = not seen; null after 10 minutes = dropped',
    JSON.stringify(from({ slot: 5, confirmations: 3, err: null, confirmationStatus: 'confirmed' })) === JSON.stringify({ state: 'included', ok: true, slot: 5, confirmationStatus: 'confirmed', err: null }) &&
      from({ slot: 5, confirmations: null, err: null, confirmationStatus: 'finalized' }).confirmationStatus === 'finalized' &&
      from({ slot: 5, confirmations: null, err: null, confirmationStatus: null }).state === 'included' &&
      from({ slot: 5, confirmations: 0, err: null, confirmationStatus: 'processed' }).state === 'processed' &&
      JSON.stringify(from({ slot: 6, confirmations: 2, err: { InstructionError: [1, 'Custom'] }, confirmationStatus: 'confirmed' })) ===
        JSON.stringify({ state: 'included', ok: false, slot: 6, confirmationStatus: 'confirmed', err: '{"InstructionError":[1,"Custom"]}' }) &&
      JSON.stringify(from(null)) === JSON.stringify({ state: 'not-seen', dropped: false }) &&
      pending.solanaStatusFrom(null, { sentAt: T0 }, T0 + pending.SOLANA_UNKNOWN_AFTER_MS + 1).dropped === true &&
      pending.solanaStatusFrom(null, { sentAt: T0 }, T0 + pending.SOLANA_UNKNOWN_AFTER_MS).dropped === false);
  const asked = [];
  const reader = (answers) => ({
    getSignatureStatuses: async (sigs, history) => {
      asked.push([sigs, history]);
      if (answers instanceof Error) throw answers;
      return answers;
    },
  });
  const two = await pending.checkSolanaTransfers(reader([null, { slot: 9, confirmations: null, err: null, confirmationStatus: 'finalized' }]), [sol(), sol({ signature: sig(2) })], T0);
  check('checkSolanaTransfers: ONE request for every listed signature, with searchTransactionHistory on',
    asked.length === 1 && asked[0][0].join() === [sig(1), sig(2)].join() && asked[0][1] === true &&
      two[sig(1)].state === 'not-seen' && two[sig(2)].state === 'included');
  check('…a list of the wrong length is refused (never matched up by guess)',
    (await rejection(() => pending.checkSolanaTransfers(reader([null]), [sol(), sol({ signature: sig(2) })], T0))) !== null);

  // Sentences, exact.
  check('the card sentences, exact',
    catalogEnglish('pending.solana.cannotReplace') ===
      'A Solana transaction cannot be sped up or cancelled: Solana has no account nonce to send a replacement under, and once its recent blockhash expires (after 150 slots) it can no longer be included.' &&
      pending.solanaCardTitle(sol(), T0 + 30_000) === `Solana token send ${sig(1).slice(0, 4)}…${sig(1).slice(-4)}: 1 USDC to 9WMg…471n, sent less than a minute ago.` &&
      pending.solanaCardTitle(sol({ amount: '1500000' }), T0 + 125_000).endsWith('1.5 USDC to 9WMg…471n, sent 2 minutes ago.') &&
      pending.solanaStatusSentence({ state: 'included', ok: true, slot: 5, confirmationStatus: 'finalized', err: null }) === 'Included: the network endpoint reports it finalized (slot 5).' &&
      pending.solanaStatusSentence({ state: 'included', ok: false, slot: 6, confirmationStatus: 'confirmed', err: '"X"' }) ===
        'Included in slot 6, but it failed on-chain, so no tokens moved; the network fee was still paid. Technical detail: "X"' &&
      pending.solanaStatusSentence({ state: 'processed', slot: 5 }) ===
        'The network endpoint has seen this transaction in a block that is not confirmed yet. This list checks again every 15 seconds.' &&
      pending.solanaStatusSentence({ state: 'not-seen', dropped: false }) === 'The network endpoint does not list this transaction yet. This list checks again every 15 seconds.' &&
      pending.solanaStatusSentence({ state: 'not-seen', dropped: true }) ===
        'The network endpoint has had no record of this transaction for more than 10 minutes, so it was most likely dropped: its recent blockhash has expired, so it can no longer be included. Nothing is resent from here. To try again, open the token’s Send screen from Home and review the send again.');
  check('…the no-replacement sentence shows until the status reads "Included"',
    pending.solanaShowsNoReplacementSentence(null) && pending.solanaShowsNoReplacementSentence({ state: 'processed', slot: 1 }) &&
      !pending.solanaShowsNoReplacementSentence({ state: 'included', ok: true, slot: 1, confirmationStatus: 'confirmed', err: null }));
  check('the same-send guard: the newest matching transfer younger than ten minutes, else none',
    pending.openSolanaTransferLike([sol()], { chain: DEVNET, sender: SENDER, mint: MINT, recipient: RECIPIENT, amount: '1000000' }, T0 + 1000)?.signature === sig(1) &&
      pending.openSolanaTransferLike([sol()], { chain: DEVNET, sender: SENDER, mint: MINT, recipient: RECIPIENT, amount: '1000001' }, T0 + 1000) === null &&
      pending.openSolanaTransferLike([sol()], { chain: MAINNET_SOL, sender: SENDER, mint: MINT, recipient: RECIPIENT, amount: '1000000' }, T0 + 1000) === null &&
      pending.openSolanaTransferLike([sol()], { chain: DEVNET, sender: SENDER, mint: MINT, recipient: RECIPIENT, amount: '1000000' }, T0 + pending.SOLANA_UNKNOWN_AFTER_MS) === null);

  // The refresher: a first draw from the registry, then one status request; an included transfer leaves the list and is shown once more.
  const runRefresh = async (mod, answers, recs = [sol(), sol({ signature: sig(2) })]) => {
    const st = memoryStore({ [PENDING_TX_KEY]: JSON.stringify({ version: 1, records: recs }) });
    const views = [];
    asked.length = 0;
    const r = mod.createSolanaPendingRefresher({ sender: SENDER, reader: async () => ({ chain: DEVNET, reader: reader(answers) }), apply: (v) => views.push(v), store: st, now: () => T0 + 5_000 });
    await r.refresh();
    return { st, views, r };
  };
  const ok1 = await runRefresh(pending, [{ slot: 9, confirmations: null, err: null, confirmationStatus: 'finalized' }, null]);
  const left = parseRegistry(ok1.st.map.get(PENDING_TX_KEY)).records;
  check('refresh: drawn at once from the registry (two transfers, no status yet), then after one request',
    ok1.views.length === 2 && ok1.views[0].transfers.length === 2 && Object.keys(ok1.views[0].statuses).length === 0 && asked.length === 1 &&
      ok1.views[0].nowMs === T0 + 5_000);
  check('…the included transfer is removed from the registry and shown once more as settled with its status; the other stays, "not seen"',
    left.length === 1 && left[0].signature === sig(2) && ok1.views[1].transfers.length === 1 && ok1.views[1].settled.length === 1 &&
      ok1.views[1].settled[0].signature === sig(1) && ok1.views[1].statuses[sig(1)].state === 'included' && ok1.views[1].statuses[sig(2)].state === 'not-seen');
  const err1 = await runRefresh(pending, new Error('fetch failed'));
  check('…a failed status read leaves every record and draws nothing more',
    err1.views.length === 1 && parseRegistry(err1.st.map.get(PENDING_TX_KEY)).records.length === 2);
  const none = memoryStore();
  let drew = 0;
  await pending.createSolanaPendingRefresher({ sender: SENDER, reader: async () => null, apply: () => (drew += 1), store: none }).refresh();
  check('…with no Solana endpoint configured: no request, no draw', drew === 0);
  const other = await runRefresh(pending, [], [sol({ sender: RECIPIENT })]);
  check('…another sender’s transfer is neither drawn nor asked about', other.views[0].transfers.length === 0 && asked.length === 0);

  // The card component: no Speed up or Cancel, the no-replacement sentence, Remove only once dropped.
  const comp = readFileSync(join(HERE_Z, '../src/components/PendingTransactions.tsx'), 'utf8');
  const solComp = comp.slice(comp.indexOf('export function SolanaPendingTransactionsSection('), comp.indexOf('function ReplacementConfirm('));
  check('the Solana card: the sentence, the status, "Remove from this list" only for a dropped transfer, and no Speed up, Cancel or Send again',
    solComp.length > 0 && solComp.includes("{t('pending.solana.cannotReplace')}") && solComp.includes('solanaStatusSentence(status)') &&
      solComp.includes("status?.state === 'not-seen' && status.dropped ? (") && solComp.includes('title="Remove from this list"') &&
      !/Speed up|title="Cancel"|Send again|startReplacement|signWith|requireLocalAuth/.test(solComp));
  check('…re-read on focus and every PENDING_POLL_MS through createSolanaPendingRefresher on the slot’s endpoint',
    solComp.includes('createSolanaPendingRefresher({') && solComp.includes('setInterval(() => void refresher.refresh(), PENDING_POLL_MS)') &&
      solComp.includes('getEndpoint(SOLANA_SLOT_CHAIN_ID)'));

  // Mutants of pending-transactions.ts.
  const pendingSrc = readFileSync(join(HERE_Z, '../src/wallet/pending-transactions.ts'), 'utf8');
  const toUrls = (src) => src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(join(HERE_Z, '../src/wallet'), spec)).href}'`);
  const mutantDir = join(HERE_Z, `.mutants-pending-solana-${process.pid}`);
  mkdirSync(mutantDir, { recursive: true });
  try {
    const load = async (name, from, to) => {
      if (!pendingSrc.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
      const file = join(mutantDir, `${name}.ts`);
      writeFileSync(file, toUrls(pendingSrc.replace(from, to)));
      return import(pathToFileURL(file).href);
    };
    const m1 = await load('no-solana-branch', "  if (r.kind === 'solana') return validSolana(r);\n", '');
    check('MUTANT caught: a parser that does not know the Solana kind turns every store holding one read-only',
      m1.parseRegistry(JSON.stringify({ version: 1, records: [sol()] })).readOnly === true);
    const m2 = await load('lenient-amount', "  if (typeof r.amount !== 'string' || !DECIMAL.test(r.amount) || r.amount === '0') return null;\n", '');
    check('MUTANT caught: a lenient Solana parser accepts an amount of 0', m2.validateRecord(sol({ amount: '0' })) !== null);
    const m3 = await load('processed-included', "  if (finalized || status.confirmationStatus === 'confirmed') {", "  if (finalized || status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'processed') {");
    check('MUTANT caught: a processed (unconfirmed) transfer counted as included',
      m3.solanaStatusFrom({ slot: 1, confirmations: 0, err: null, confirmationStatus: 'processed' }, { sentAt: T0 }, T0).state === 'included');
    const m4 = await load('no-history', "  const answers = await reader.getSignatureStatuses(batch.map((r) => r.signature), true);", '  const answers = await reader.getSignatureStatuses(batch.map((r) => r.signature));');
    asked.length = 0;
    await m4.checkSolanaTransfers(reader([null]), [sol()], T0);
    check('MUTANT caught: statuses read without searchTransactionHistory (only the recent status cache)', asked[0][1] !== true);
    const m5 = await load('settle-forgets-nothing', '            await forgetSolanaTransfer({ chain, signature: record.signature }, store, now());\n', '');
    const mr = await runRefresh(m5, [{ slot: 9, confirmations: null, err: null, confirmationStatus: 'finalized' }, null]);
    check('MUTANT caught: an included transfer left listed as pending for ever',
      parseRegistry(mr.st.map.get(PENDING_TX_KEY)).records.length === 2);
    const m6 = await load('never-dropped', '    return { state: \'not-seen\', dropped: nowMs - record.sentAt > SOLANA_UNKNOWN_AFTER_MS };', "    return { state: 'not-seen', dropped: false };");
    check('MUTANT caught: a transfer the node has not known for hours never offered as dropped',
      m6.solanaStatusFrom(null, { sentAt: T0 }, T0 + 3_600_000).dropped === false);
  } finally {
    rmSync(mutantDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
console.log('check-pending: phase 26 item 4 — a removed account\'s records are forgotten with it');
// ---------------------------------------------------------------------------
{
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const { resolve: resolvePath } = await import('node:path');
  const { base58 } = await import('@scure/base');
  const HERE_R = dirname(fileURLToPath(import.meta.url));
  const { forgetPendingRecordsOfSender, pendingRecordOfAddress, removalPendingFailure, removalPendingSentence } = pending;
  const BASE = 'eip155:84532';
  const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
  const X = FROM; // the removed account, checksummed as the account list holds it
  const O = other.address.toLowerCase(); // another account that stays
  const KERNEL_X = '0x96e96e31123abb64597eda1074fa907ede7a00c9'; // a smart account owned by X
  const SOL_SENDER = 'EK5jKrBRwvQXXsSERGN6jEoYaofE2PNiZWQoaCLtrYPv';
  const sol = { kind: 'solana', chain: DEVNET, signature: base58.encode(new Uint8Array(64).fill(7)), sender: SOL_SENDER, mint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', amount: '1000000', decimals: 6, symbol: 'USDC', recipient: '9WMgKdmRJBZy8WQ6Q9T6VjJN4wyT9jQenDvfvLFe471n', sentAt: T0 };
  const ofX = [
    txRecordFromQuote(X, quoteLike(), H(0xd1), T0),
    { ...txRecordFromQuote(X, quoteLike({ chainId: 84532n }), H(0xd2), T0), chain: BASE },
    { kind: 'userop', chain: CHAIN, userOpHash: H(0xd3), sender: KERNEL_X, owner: FROM_L, sentAt: T0, resend: null, origin: 'send' },
    { kind: 'userop', chain: BASE, userOpHash: H(0xd4), sender: FROM_L, owner: O, sentAt: T0, resend: null, origin: 'multisig' },
    { kind: 'resolved', chain: CHAIN, from: FROM_L, nonce: '7', outcome: 'replaced', minedHash: H(0xd6), block: '100', success: true, original: H(0xd5), hashes: [H(0xd5), H(0xd6)], resolvedAt: T0 },
    { kind: 'marker', chain: BASE, from: FROM_L, nonce: '8', outcome: 'cancelled', minedHash: H(0xd8), original: H(0xd7), markedAt: T0 },
  ];
  const ofOthers = [
    txRecordFromQuote(other.address, quoteLike(), H(0xe1), T0),
    { kind: 'userop', chain: CHAIN, userOpHash: H(0xe2), sender: TO, owner: O, sentAt: T0, resend: null, origin: 'swap' },
    { kind: 'resolved', chain: CHAIN, from: O, nonce: '3', outcome: 'cancelled', minedHash: H(0xe4), block: '9', success: true, original: H(0xe3), hashes: [H(0xe3), H(0xe4)], resolvedAt: T0 },
    sol,
  ];
  check('the fixture records all pass the strict parser', [...ofX, ...ofOthers].every((r) => pending.validateRecord(r) !== null));
  const doc = (records) => JSON.stringify({ version: 1, records });
  const counting = (initial) => {
    const st = memoryStore(initial);
    let writes = 0;
    const setItem = st.setItem.bind(st);
    st.setItem = async (k, v) => {
      writes += 1;
      return setItem(k, v);
    };
    return { st, writes: () => writes };
  };

  {
    const { st, writes } = counting({ [PENDING_TX_KEY]: doc([...ofOthers.slice(0, 2), ...ofX, ...ofOthers.slice(2)]) });
    const out = await forgetPendingRecordsOfSender(st, X);
    const left = parseRegistry(st.map.get(PENDING_TX_KEY));
    check('removal forgets exactly that sender\'s six records, on both networks and of every EVM kind (tx, userop as owner, userop as sender, resolved, marker)',
      out.state === 'forgotten' && out.removed === 6 && writes() === 1 && !left.readOnly &&
        JSON.stringify(left.records) === JSON.stringify(ofOthers), JSON.stringify(out));
    check('…the other accounts\' records and the Solana record are untouched, in their order', left.records.length === 4 && left.records[3].kind === 'solana');
  }
  {
    const { st } = counting({ [PENDING_TX_KEY]: doc([...ofX, ...ofOthers]) });
    const out = await forgetPendingRecordsOfSender(st, `0x${FROM_L.slice(2).toUpperCase()}`);
    check('the address is compared without regard to case (upper-case hex forgets the lower-case records)', out.state === 'forgotten' && out.removed === 6);
  }
  {
    const { st } = counting({ [PENDING_TX_KEY]: doc([...ofX, ...ofOthers]) });
    const out = await forgetPendingRecordsOfSender(st, SOL_SENDER.toLowerCase());
    const out2 = await forgetPendingRecordsOfSender(st, SOL_SENDER);
    check('a base58 Solana sender is case-sensitive: the lower-cased form forgets nothing, the exact form its one record',
      out.state === 'none' && out2.state === 'forgotten' && out2.removed === 1 && pendingRecordOfAddress(sol, SOL_SENDER) && !pendingRecordOfAddress(sol, FROM));
  }
  {
    const damaged = JSON.stringify({ version: 1, records: [...ofX, { kind: 'tx', chain: CHAIN }] });
    const { st, writes } = counting({ [PENDING_TX_KEY]: damaged });
    const out = await forgetPendingRecordsOfSender(st, X);
    check('a damaged (read-only) list is refused: nothing written, the stored text byte for byte, the read-only message returned',
      out.state === 'read-only' && out.message === catalogEnglish('pending.unreadable') && writes() === 0 && st.map.get(PENDING_TX_KEY) === damaged);
  }
  {
    const empty = counting({});
    const none = await forgetPendingRecordsOfSender(empty.st, X);
    const others = counting({ [PENDING_TX_KEY]: doc(ofOthers) });
    const none2 = await forgetPendingRecordsOfSender(others.st, X);
    check('an empty store writes nothing (no key created); a list without that sender writes nothing either',
      none.state === 'none' && empty.writes() === 0 && !empty.st.map.has(PENDING_TX_KEY) && none2.state === 'none' && others.writes() === 0);
  }
  {
    const { st, writes } = counting({ [PENDING_TX_KEY]: doc([...ofX, ...ofOthers]) });
    const out = await forgetPendingRecordsOfSender(st, X, { stillHeldBy: [O, FROM_L] });
    check('another remaining account with the same address keeps the records ("shared"; nothing read or written)', out.state === 'shared' && writes() === 0);
    const kept = await forgetPendingRecordsOfSender(st, X, { exceptChains: [BASE] });
    const left = parseRegistry(st.map.get(PENDING_TX_KEY)).records;
    check('exceptChains keeps that network\'s records (a multisig at the same address elsewhere): 3 forgotten, the 3 Base ones kept',
      kept.state === 'forgotten' && kept.removed === 3 && left.filter((r) => r.chain === BASE).length === 3);
  }
  {
    const st = memoryStore({ [PENDING_TX_KEY]: doc(ofX) });
    st.setItem = async () => {
      throw new Error('disk full');
    };
    const out = await forgetPendingRecordsOfSender(st, X);
    check('a failed write never throws: "failed" with the storage error', out.state === 'failed' && out.message === 'disk full');
    const failure = removalPendingFailure(out);
    check('…and the screen\'s notice names it (title and the reason inside the sentence)',
      failure !== null && failure.title === 'Pending list not updated' &&
        failure.body === 'The account was removed, but its entries in the list of pending transactions on this phone could not be forgotten, so the risk overview may still list them. disk full');
    check('no notice when the entries were forgotten, there were none, or the address is shared; a notice for a read-only list',
      [{ state: 'forgotten', removed: 1 }, { state: 'none' }, { state: 'shared' }].every((o) => removalPendingFailure(o) === null) &&
        removalPendingFailure({ state: 'read-only', message: catalogEnglish('pending.unreadable') })?.body.endsWith(catalogEnglish('pending.unreadable')));
  }
  check('the removal dialogs\' sentence', removalPendingSentence() ===
    'Its entries in the list of pending transactions on this phone are forgotten too, on every network, except where another account in this wallet has the same address.');

  // Where it is called: both WalletContext removals (after the account is gone, with the remaining accounts' addresses), the
  // multisig record's removal (with the networks of other records at the same address) — and NOT hiding a phrase account.
  // The account actions of the wallet provider (src/wallet/wallet-provider/useAccountActions.ts).
  const wc = readFileSync(join(HERE_R, '../src/wallet/wallet-provider/useAccountActions.ts'), 'utf8');
  // Right after the account list is committed: only comments, the guard for an address that could not be read, then the forget.
  const FORGET_AFTER_COMMIT =
    /commitAccounts\(next\);\s*(\/\/[^\n]*\n\s*)*if \(removedAddress === null\) \{\s*return \{ state: 'failed', message: '[^']*' \} as ForgetSenderOutcome;\s*\}\s*return forgetPendingRecordsOfSender\(AsyncStorage, removedAddress, \{ stillHeldBy: await remainingEvmAddresses\(next\) \}\);/;
  const body = (name) => {
    const head = `const ${name} = useCallback(`;
    const at = wc.indexOf(head);
    return at < 0 ? '' : wc.slice(at, wc.indexOf('useCallback(', at + head.length));
  };
  const removalCalls = (b) => FORGET_AFTER_COMMIT.test(b);
  check('WalletContext: removing an imported key forgets its records after the removal, keeping them when another account has the address',
    removalCalls(body('removeImportedAccount')) && body('removeImportedAccount').indexOf('importedKeyVault.list()') < body('removeImportedAccount').indexOf('importedKeyVault.remove(slot)'));
  check('WalletContext: removing a watched address does the same', removalCalls(body('removeWatchOnly')));
  check('WalletContext: hiding (and unhiding) a phrase account is not removal and forgets nothing',
    body('hideAccount').length > 0 && body('unhideAccount').length > 0 && !/forgetPendingRecordsOfSender/.test(body('hideAccount')) && !/forgetPendingRecordsOfSender/.test(body('unhideAccount')));
  const ms = readFileSync(join(HERE_R, '../src/wallet/multisig.ts'), 'utf8');
  check('multisig.ts: removeMultisigRecord forgets the record\'s entries except on networks where another record has the same address',
    /return forgetPendingRecordsOfSender\(pendingStore, removed\.address, \{ exceptChains: sameAddressChains \}\);/.test(ms));
  const accountsSrc = readFileSync(join(HERE_R, '../src/components/AccountsSection.tsx'), 'utf8');
  // The Multisig screen's code is its route file and its parts (screen-parts.mjs): the removal's step and the alert
  // it opens are in its flow and hook under src/screens/multisig/.
  const msScreen = partsText(appSource, screenParts(appSource, 'Multisig'));
  check('the three removal dialogs end with the sentence, and each removal names a step that did not complete',
    accountsSrc.includes("`${removeWatchOnlyMessage(account.name, account.evmAddress ?? tx('unknown address'))} ${removalPendingSentence()}`") &&
      accountsSrc.includes("`${removeImportedMessage(account.name, account.evmAddress ?? tx('unknown address'), stranded)} ${removalPendingSentence()}`") &&
      msScreen.includes('`${removeMultisigMessage(selected)} ${removalPendingSentence()}`') &&
      accountsSrc.includes('notePendingOutcome(await removeWatchOnly(account.index))') &&
      accountsSrc.includes('notePendingOutcome(await removeImportedAccount(account.index))') &&
      msScreen.includes("return { kind: 'removed', failure: effects.removalPendingFailure(pending) };") && msScreen.includes('if (outcome.failure) present(outcome.failure.title, outcome.failure.body);') &&
      msScreen.includes('present: (title, detail) => Alert.alert(title, detail)'));

  // Mutants of pending-transactions.ts.
  const pendingSrc = readFileSync(join(HERE_R, '../src/wallet/pending-transactions.ts'), 'utf8');
  const toUrls = (src) => src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(join(HERE_R, '../src/wallet'), spec)).href}'`);
  const mutantDir = join(HERE_R, `.mutants-pending-forget-${process.pid}`);
  mkdirSync(mutantDir, { recursive: true });
  try {
    const load = async (name, from, to) => {
      if (!pendingSrc.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
      const file = join(mutantDir, `${name}.ts`);
      writeFileSync(file, toUrls(pendingSrc.replace(from, to)));
      return import(pathToFileURL(file).href);
    };
    const fresh = () => counting({ [PENDING_TX_KEY]: doc([...ofX, ...ofOthers]) });
    const m1 = await load('no-owner', "  if (record.kind === 'userop') return record.sender === evm || record.owner === evm;", "  if (record.kind === 'userop') return record.sender === evm;");
    const r1 = fresh();
    const o1 = await m1.forgetPendingRecordsOfSender(r1.st, X);
    check('MUTANT caught: a match on the operation\'s sender only leaves the imported key\'s smart-account operation listed for ever', o1.removed === 5);
    const m2 = await load('case-sensitive', "  const evm = /^0x[0-9a-fA-F]{40}$/.test(address) ? address.toLowerCase() : null;", "  const evm = /^0x[0-9a-fA-F]{40}$/.test(address) ? address : null;");
    const r2 = fresh();
    const o2 = await m2.forgetPendingRecordsOfSender(r2.st, X);
    check('MUTANT caught: a case-sensitive match forgets nothing for a checksummed address', o2.state === 'none');
    const m3 = await load('always-write', "      if (removed === 0) return { state: 'none' };\n", '');
    const r3 = counting({ [PENDING_TX_KEY]: doc(ofOthers) });
    await m3.forgetPendingRecordsOfSender(r3.st, X);
    check('MUTANT caught: a forget that writes although nothing changed', r3.writes() === 1);
    const m4 = await load('ignore-read-only', "      if (current.readOnly) return { state: 'read-only', message: pendingReadOnlyMessage() };\n", '');
    const dmg = counting({ [PENDING_TX_KEY]: JSON.stringify({ version: 1, records: [...ofX, { kind: 'tx' }] }) });
    await m4.forgetPendingRecordsOfSender(dmg.st, X);
    check('MUTANT caught: a damaged list rewritten (its unreadable record silently dropped)', dmg.writes() === 1);
    const m5 = await load('no-except', '      const kept = current.records.filter((r) => except.has(r.chain) || !pendingRecordOfAddress(r, address));', '      const kept = current.records.filter((r) => !pendingRecordOfAddress(r, address));');
    const r5 = fresh();
    const o5 = await m5.forgetPendingRecordsOfSender(r5.st, X, { exceptChains: [BASE] });
    check('MUTANT caught: another multisig\'s network not kept', o5.removed === 6);
    const m6 = await load('no-shared', "  if (lowerHeld.includes(address.toLowerCase())) return { state: 'shared' };\n", '');
    const r6 = fresh();
    const o6 = await m6.forgetPendingRecordsOfSender(r6.st, X, { stillHeldBy: [FROM_L] });
    check('MUTANT caught: an address another account still has loses its records', o6.state === 'forgotten');
  } finally {
    rmSync(mutantDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Phase 29 item 1 (d) (pass p28-emu5 finding 6): an operation whose receipt the
// app has read (aa.ts waitForAaReceipt, used by the Lend, Swap, Bridge,
// Staking, Handle, Multisig, Send, off-line signing and WalletConnect paths)
// leaves "Pending on this phone" at once, through the recorder's settle, as
// Activity's "Check status" removes it. No receipt (a timeout) leaves it.
// ---------------------------------------------------------------------------
{
  const aaMod = await import('../src/wallet/aa.ts');
  const ARB = 'eip155:421614';
  const op = (n, chain = ARB) => ({ kind: 'userop', chain, userOpHash: H(n), sender: TO, owner: FROM_L, sentAt: T0, resend: null, origin: 'lending' });
  const seeded = () => memoryStore({ [PENDING_TX_KEY]: JSON.stringify({ version: 1, records: [op(0xe1), op(0xe2), op(0xe1, CHAIN)] }) });
  const hashesIn = async (store) => (await loadPendingRegistry(store)).records.map((r) => `${r.chain}/${r.userOpHash.slice(-2)}`).sort().join(',');
  const RECEIPT = { success: true, receipt: { transactionHash: '0x' + 'ab'.repeat(32) } };
  const bundleWith = (waitForReceipt) => ({ chainId: 421614n, client: { waitForReceipt } });
  const runWith = async (mod, recorderOf, store, waitForReceipt) => {
    const off = mod.addAaBroadcastRecorder(recorderOf(store));
    let result = null;
    let error = null;
    try {
      result = await mod.waitForAaReceipt(bundleWith(waitForReceipt), H(0xe1), { timeoutMs: 1, pollMs: 1 });
    } catch (e) {
      error = e;
    } finally {
      off();
    }
    return { result, error, left: await hashesIn(store) };
  };
  {
    const store = seeded();
    const recorder = pending.pendingUserOpBroadcastRecorder(store);
    if (typeof recorder.settle === 'function') await recorder.settle({ chain: ARB, userOpHash: H(0xe1).toUpperCase().replace('0X', '0x') });
    check('phase 29 item 1 (d): the recorder\'s settle removes exactly that operation on that network (the hash compared in lower case)',
      typeof recorder.settle === 'function' && (await hashesIn(store)) === `${CHAIN}/e1,${ARB}/e2`, await hashesIn(store));
  }
  const found = await runWith(aaMod, pending.pendingUserOpBroadcastRecorder, seeded(), async () => RECEIPT);
  check('phase 29 item 1 (d): waitForAaReceipt settles the operation once the bundler returned its receipt, and still returns the receipt and its summary',
    found.error === null && found.result?.raw === RECEIPT && found.result.summary.success === true && found.left === `${CHAIN}/e1,${ARB}/e2`, JSON.stringify(found.left));
  const reverted = await runWith(aaMod, pending.pendingUserOpBroadcastRecorder, seeded(), async () => ({ success: false, receipt: {} }));
  check('phase 29 item 1 (d): a reverted operation\'s receipt settles it too (it is included; Activity\'s check settles it the same way)',
    reverted.error === null && reverted.result.summary.success === false && reverted.left === `${CHAIN}/e1,${ARB}/e2`);
  const timedOut = await runWith(aaMod, pending.pendingUserOpBroadcastRecorder, seeded(), async () => { throw new Error('Timed out waiting for UserOperation'); });
  check('phase 29 item 1 (d): no receipt (a timeout) settles nothing and the timeout is passed on',
    timedOut.error?.message === 'Timed out waiting for UserOperation' && timedOut.left === `${CHAIN}/e1,${ARB}/e1,${ARB}/e2`);
  const failing = await runWith(aaMod, () => ({ record: async () => 'created', forget: async () => {}, settle: async () => { throw new Error('storage full'); } }), seeded(), async () => RECEIPT);
  check('phase 29 item 1 (d): a recorder whose settle fails does not cost the screen its receipt (bookkeeping only)',
    failing.error === null && failing.result?.raw === RECEIPT);
  const without = await runWith(aaMod, () => ({ record: async () => 'created', forget: async () => {} }), seeded(), async () => RECEIPT);
  check('phase 29 item 1 (d): a recorder without settle is skipped', without.error === null && without.result?.raw === RECEIPT);

  // Mutants: the settle call removed from waitForAaReceipt (aa.ts), and the recorder without settle
  // (pending-transactions.ts); each leaves the read operation listed.
  const HERE_P = dirname(fileURLToPath(import.meta.url));
  const { mkdirSync: mk, writeFileSync: wr, rmSync: rm } = await import('node:fs');
  const { pathToFileURL: toUrl } = await import('node:url');
  const { resolve: res } = await import('node:path');
  const toUrls = (src) => src.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${toUrl(res(join(HERE_P, '../src/wallet'), spec)).href}'`);
  const dir = join(HERE_P, `.mutants-pending-settle-${process.pid}`);
  mk(dir, { recursive: true });
  try {
    // The anchor may lie in aa.ts or in a module it re-exports values from (where writeModuleCopies looks for it).
    const aaSrc = readFileSync(join(HERE_P, '../src/wallet/aa.ts'), 'utf8');
    const aaFamilyTexts = [aaSrc, ...valueReexportSpecifiers(aaSrc).map((spec) => readFileSync(join(HERE_P, '../src/wallet', spec), 'utf8'))];
    const SETTLE = '  await settleAaOperationIncluded(eip155Caip2(bundle.chainId), userOpHash);\n';
    // The copy of aa.ts comes with a fresh copy of each file it re-exports values from (aa-submit.ts, where the
    // recorders live, and the other modules split out of aa.ts), so that it has state and imports of its own.
    // A mutant that cannot be built (its anchor gone) is a FAIL line, not an error that stops the suite.
    let m1 = null;
    let m1Error = null;
    try {
      m1 = await import(writeModuleCopies({ root: join(HERE_P, '..'), dir, prefix: 'no-settle', rel: 'src/wallet/aa.ts', pairs: [[SETTLE, '']] }).url);
    } catch (e) {
      m1Error = e;
    }
    const r1 = m1 === null ? null : await runWith(m1, pending.pendingUserOpBroadcastRecorder, seeded(), async () => RECEIPT);
    check('MUTANT caught: waitForAaReceipt without the settle leaves the read operation listed',
      r1 !== null && aaFamilyTexts.some((text) => text.includes(SETTLE)) && r1.left === `${CHAIN}/e1,${ARB}/e1,${ARB}/e2`,
      m1Error ? `the mutant could not be built: ${m1Error.message}` : r1.left);
    const pSrc = readFileSync(join(HERE_P, '../src/wallet/pending-transactions.ts'), 'utf8');
    const SETTLE_REC = '    settle: (key) => forgetUserOperation(key, store),\n';
    wr(join(dir, 'pending-no-settle.ts'), toUrls(pSrc.replace(SETTLE_REC, '')));
    const m2 = await import(toUrl(join(dir, 'pending-no-settle.ts')).href);
    const r2 = await runWith(aaMod, m2.pendingUserOpBroadcastRecorder, seeded(), async () => RECEIPT);
    check('MUTANT caught: the pending registry\'s recorder without settle leaves the read operation listed', pSrc.includes(SETTLE_REC) && r2.left === `${CHAIN}/e1,${ARB}/e1,${ARB}/e2`, r2.left);
  } finally {
    rm(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Phase 29 item 2, slice p29-G: the nonce a smart-account record stores, and
// the card's "its place was used by another operation".
// ---------------------------------------------------------------------------
console.log('\ncheck-pending: slice p29-G, the stored nonce and "its place was used"');
{
  const PKEY = 'shiba-wallet.pending-tx.v1';
  const base = { kind: 'userop', chain: CHAIN, userOpHash: H(901), sender: TO, owner: FROM_L, sentAt: T0, resend: null, origin: 'swap' };
  const parsed = (records) => pending.parseRegistry(JSON.stringify({ version: 1, records }));
  const k5 = (5n << 64n) | 3n;
  check('a record with a consistent nonce pair parses (root lane, and key 5)',
    !parsed([{ ...base, nonceKey: '0', nonce: '7' }]).readOnly && parsed([{ ...base, nonceKey: '5', nonce: k5.toString() }]).records[0]?.nonce === k5.toString());
  check('an old record without the pair still parses (records stored before this slice stay valid)', !parsed([base]).readOnly && parsed([base]).records.length === 1);
  const malformed = [
    ['only the key', { nonceKey: '0' }],
    ['only the nonce', { nonce: '7' }],
    ['a key that does not match the nonce', { nonceKey: '1', nonce: '7' }],
    ['a hex string', { nonceKey: '0', nonce: '0x7' }],
    ['a number', { nonceKey: 0, nonce: 7 }],
    ['a leading zero', { nonceKey: '0', nonce: '07' }],
    ['a nonce above uint256', { nonceKey: (1n << 192n).toString(), nonce: (1n << 256n).toString() }],
  ];
  for (const [name, pair] of malformed) {
    const r = parsed([{ ...base, ...pair }]);
    check(`a malformed pair (${name}) drops the record and turns the registry read-only`, r.readOnly === true && r.records.length === 0);
  }
  check('noncePairOf: decimal key and nonce from a full nonce; nothing for none or out of range',
    JSON.stringify(pending.noncePairOf(k5)) === JSON.stringify({ nonceKey: '5', nonce: k5.toString() }) &&
      Object.keys(pending.noncePairOf(undefined)).length === 0 && Object.keys(pending.noncePairOf(-1n)).length === 0 && Object.keys(pending.noncePairOf(1n << 256n)).length === 0);

  // The before-broadcast record carries the nonce; the acceptance record (without one) keeps it.
  const st = memoryStore();
  const recorder = pending.pendingUserOpBroadcastRecorder(st);
  const event = { chain: CHAIN, userOpHash: H(902), sender: TO, owner: FROM, sentAt: T0, kind: 'swap', resend: null, nonce: 7n };
  check('the before-broadcast record is created with the nonce pair', (await recorder.record(event)) === 'created');
  const one = pending.userOpsFor((await pending.loadPendingRegistry(st)).records, CHAIN, FROM)[0];
  check('…stored as nonceKey "0", nonce "7"', one?.nonceKey === '0' && one?.nonce === '7');
  check('the recorder lists it for the guard (pending())', (await recorder.pending()).some((r) => r.userOpHash === H(902)));
  await pending.recordPendingUserOperation({ chain: CHAIN, userOpHash: H(902), sender: TO, owner: FROM, resend: null, origin: 'swap' }, st, T0 + 5);
  const merged = pending.userOpsFor((await pending.loadPendingRegistry(st)).records, CHAIN, FROM).filter((r) => r.userOpHash === H(902));
  check('the acceptance record (no nonce) merges and keeps the stored pair', merged.length === 1 && merged[0].nonce === '7' && merged[0].nonceKey === '0');
  check('a damaged registry still lists its valid records to the guard',
    (await pending.pendingUserOpBroadcastRecorder(memoryStore({ [PKEY]: JSON.stringify({ version: 1, records: [{ ...base, nonceKey: '1', nonce: '7' }, { ...base, userOpHash: H(903) }] }) })).pending()).map((r) => r.userOpHash).join() === H(903));

  // pending.checkUserOperation's placeUsed, and the card's sentences.
  const none = async (method) => {
    if (method === 'eth_getUserOperationReceipt' || method === 'eth_getUserOperationByHash') return null;
    throw new Error(`unexpected ${method}`);
  };
  const withNonce = { userOpHash: H(904), sentAt: T0, nonceKey: '0', nonce: '7' };
  let asked = 0;
  let s = await pending.checkUserOperation(none, withNonce, T0 + 1, { placeUsed: async () => ((asked += 1), true) });
  check('no receipt, no record at the bundler, the lane moved past: "place-used"', s.state === 'place-used' && asked === 1);
  check('…its sentence (exact English) and no "Send again"; the no-replacement sentence is not shown',
    pending.userOpStatusSentence(s, { origin: 'send', resend: null }) === 'It can no longer be included: this account has already used its place in the account’s order, and the bundler has no receipt for it, so another operation most likely took its place. A bundler looks back only so far, so if it was sent long ago, check the included transactions in Activity before sending it again.' &&
      !pending.userOpShowsNoReplacementSentence(s));
  s = await pending.checkUserOperation(none, withNonce, T0 + pending.USEROP_UNKNOWN_AFTER_MS, { placeUsed: async () => false });
  check('the lane not past: still "most likely dropped" after 10 minutes, with the still-includable sentence', s.state === 'unknown' && s.resendOffered === true &&
    pending.userOpStatusSentence(s, { origin: 'swap', resend: null }) === `${pending.USEROP_DROPPED_SENTENCE} ${STILL_INCLUDABLE} ${pending.USEROP_RETRY_SENTENCES.swap}`);
  s = await pending.checkUserOperation(none, withNonce, T0 + 1, { placeUsed: async () => { throw new Error('node down'); } });
  check('a failed lane read counts as not past (the bundler\'s answers decide)', s.state === 'unknown');
  asked = 0;
  s = await pending.checkUserOperation(none, { userOpHash: H(905), sentAt: T0 }, T0 + 1, { placeUsed: async () => ((asked += 1), true) });
  check('an old record (no nonce) is never "place-used", and the lane is not asked', s.state === 'unknown' && asked === 0);
  asked = 0;
  s = await pending.checkUserOperation(async (m) => (m === 'eth_getUserOperationReceipt' ? null : { sender: TO }), withNonce, T0 + 1, { placeUsed: async () => ((asked += 1), true) });
  check('the bundler still holds it: in-bundler, the lane is not asked', s.state === 'in-bundler' && asked === 0);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-pending: a smart-account operation that the lookup shows in a block (the wallet\'s operation rule)');
// ---------------------------------------------------------------------------
{
  // checkUserOperation reads through src/wallet/operation-inclusion.ts with two
  // choices of its own (a failed lookup counts as "not found"; its lane read is
  // passed on) and maps each answer of the rule to a card status. Each is shown
  // here by behaviour against the real module, and against copies of
  // pending-transactions.ts that choose otherwise (some loading a broken copy of
  // the rule), each copy failing the check named for it.
  const { pathToFileURL } = await import('node:url');
  const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
  const OPH = H(0x0e1b);
  const BUNDLE_TX = H(0x0e1c);
  // ERC-7769's answers for an included operation and for one the bundler still holds.
  const INCLUDED_LOOKUP = { sender: TO, nonce: '0x7', entryPoint: TO, blockNumber: '0x64', blockHash: H(0x0e1d), transactionHash: BUNDLE_TX };
  const PENDING_LOOKUP = { sender: TO, nonce: '0x7', entryPoint: TO, blockNumber: null, blockHash: null, transactionHash: null };
  const withNonce = { userOpHash: OPH, sentAt: T0, nonceKey: '0', nonce: '7' };
  const noNonce = { userOpHash: OPH, sentAt: T0 };
  const LATER = T0 + pending.USEROP_UNKNOWN_AFTER_MS * 5;
  const opBundler = ({ receipt = null, op = null, lookupFails = false } = {}) => {
    const calls = [];
    const fn = async (method) => {
      calls.push(method);
      if (method === 'eth_getUserOperationReceipt') return receipt;
      if (method === 'eth_getUserOperationByHash') {
        if (lookupFails) throw new Error('method not found');
        return op;
      }
      throw new Error(`unexpected ${method}`);
    };
    fn.calls = calls;
    fn.lane = (answer) => async () => {
      calls.push('lane');
      return answer;
    };
    return fn;
  };
  const CALLER = {
    async 'checkUserOperation: no receipt, the lookup names block 0x64 → "included", its success not known (null), with the lookup\'s transaction hash; the lane is not asked'(mod) {
      const b = opBundler({ op: INCLUDED_LOOKUP });
      const s = await mod.checkUserOperation(b, withNonce, T0 + 1, { placeUsed: b.lane(true) });
      return s.state === 'included' && s.success === null && s.txHash === BUNDLE_TX &&
        JSON.stringify(b.calls) === '["eth_getUserOperationReceipt","eth_getUserOperationByHash"]';
    },
    async 'checkUserOperation: …the card says the sentence of an inclusion, "Included in transaction 0x…." (exact; "Included." without a usable hash), and drops the no-replacement paragraph'(mod) {
      const s = await mod.checkUserOperation(opBundler({ op: INCLUDED_LOOKUP }), withNonce, T0 + 1);
      const bare = await mod.checkUserOperation(opBundler({ op: { ...INCLUDED_LOOKUP, transactionHash: '0xabc' } }), withNonce, T0 + 1);
      return mod.userOpStatusSentence(s, { origin: 'send', resend: null }) === `Included in transaction ${shortHashOf(BUNDLE_TX)}.` &&
        mod.userOpStatusSentence(bare, { origin: 'send', resend: null }) === 'Included.' && !mod.userOpShowsNoReplacementSentence(s);
    },
    async 'checkUserOperation: …never "Send again": 50 minutes after sending, a lookup with a block is still "included", not "unknown"'(mod) {
      const s = await mod.checkUserOperation(opBundler({ op: INCLUDED_LOOKUP }), noNonce, LATER);
      return s.state === 'included' && !(s.state === 'unknown' && s.resendOffered);
    },
    async 'checkUserOperation: the operation still in the bundler (ERC-7769\'s pending shape) → "in-bundler" 50 minutes on, and the lane is not asked even when it has moved past'(mod) {
      const b = opBundler({ op: PENDING_LOOKUP });
      const s = await mod.checkUserOperation(b, { ...withNonce }, LATER, { placeUsed: b.lane(true) });
      return s.state === 'in-bundler' && !b.calls.includes('lane');
    },
    async 'checkUserOperation: a failed lookup counts as no record ("unknown", "Send again" after 10 minutes), never included'(mod) {
      const s = await mod.checkUserOperation(opBundler({ lookupFails: true }), noNonce, T0 + pending.USEROP_UNKNOWN_AFTER_MS);
      return s.state === 'unknown' && s.resendOffered === true;
    },
    async 'checkUserOperation: its lane read is passed on: nothing found at the bundler and the lane moved past → "place-used", the lane asked last'(mod) {
      const b = opBundler();
      const s = await mod.checkUserOperation(b, withNonce, T0 + 1, { placeUsed: b.lane(true) });
      return s.state === 'place-used' && b.calls.at(-1) === 'lane';
    },
    async 'the re-read settles it with no tap, as for a receipt: the record leaves the registry and is drawn once more as included with the lookup\'s transaction'(mod) {
      const store = memoryStore();
      await mod.recordPendingUserOperation({ chain: CHAIN, userOpHash: OPH, sender: TO, owner: FROM, resend: null, origin: 'other', sentAt: T0 }, store, T0);
      const b = opBundler({ op: INCLUDED_LOOKUP });
      const views = [];
      const refresher = mod.createPendingSectionRefresher({
        chain: CHAIN, from: FROM, store, now: () => T0 + 60_000, reader: async () => null, bundler: async () => b, apply: (v) => views.push(v),
      });
      await refresher.refresh();
      const left = mod.userOpsFor((await mod.loadPendingRegistry(store)).records, CHAIN, FROM);
      const last = views.at(-1);
      return left.length === 0 && last?.settledUserOps?.length === 1 && last.userOpStatuses?.[OPH]?.state === 'included' &&
        mod.userOpStatusSentence(last.userOpStatuses[OPH], last.settledUserOps[0]) === `Included in transaction ${shortHashOf(BUNDLE_TX)}.`;
    },
  };
  /** Runs every caller check against `mod`; answers { name: true | detail of the failure }. */
  const runCaller = async (mod) => {
    const out = {};
    for (const [name, rule] of Object.entries(CALLER)) {
      try {
        out[name] = (await rule(mod)) === true ? true : 'did not hold';
      } catch (e) {
        out[name] = `threw: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    return out;
  };
  const real = await runCaller(pending);
  for (const [name, result] of Object.entries(real)) check(name, result === true, result === true ? '' : result);

  const loader = mutantLoader({ root: APP_ROOT, tag: 'pending-operation-inclusion' });
  const CALLER_REL = 'src/wallet/pending-transactions.ts';
  /** A copy of the caller, with `pairs` applied to it, loading a copy of the rule with `rulePairs` applied (none: the real rule). */
  const callerCopy = async (pairs, rulePairs = null) => {
    if (rulePairs === null) return loader.mutate(CALLER_REL, pairs);
    await loader.mutate('src/wallet/operation-inclusion.ts', rulePairs);
    const ruleUrl = pathToFileURL(join(loader.dir, `m${loader.count}-operation-inclusion.ts`)).href;
    return loader.mutate(CALLER_REL, [["from './operation-inclusion.ts'", `from '${ruleUrl}'`], ...pairs]);
  };
  const named = (prefix) => {
    const found = Object.keys(CALLER).filter((n) => n.startsWith(prefix));
    if (found.length !== 1) throw new Error(`the mutation table names ${found.length} checks for "${prefix}"`);
    return found[0];
  };
  const INCLUDED_CASE = "    case 'included':\n      return { state: 'included', success: found.success, txHash: found.txHash };\n";
  const LOOKUP_BLOCK_CONDITION = "if (typeof found.blockNumber === 'string' && HEX_QUANTITY.test(found.blockNumber)) {";
  const CALLER_MUTANTS = [
    ['a lookup with a block read as "in-bundler" (the card as it was)',
      [[INCLUDED_CASE, "    case 'included':\n      if (found.via === 'lookup') return { state: 'in-bundler' };\n      return { state: 'included', success: found.success, txHash: found.txHash };\n"]], null,
      'checkUserOperation: no receipt, the lookup names block 0x64'],
    ['the rule\'s block in the lookup ignored (a broken copy of the rule, the caller unchanged)',
      [], [[LOOKUP_BLOCK_CONDITION, 'if (false) {']],
      'checkUserOperation: no receipt, the lookup names block 0x64'],
    ['"Send again" offered for a lookup with a block',
      [[INCLUDED_CASE, "    case 'included':\n      if (found.via === 'lookup') return { state: 'unknown', resendOffered: nowMs - record.sentAt >= USEROP_UNKNOWN_AFTER_MS };\n      return { state: 'included', success: found.success, txHash: found.txHash };\n"]], null,
      'checkUserOperation: …never "Send again"'],
    ['the lane read moved before the lookup',
      [['  const found = await readOperationInclusion(bundler, record, {\n', "  if (options.placeUsed && typeof record.nonce === 'string' && typeof record.nonceKey === 'string' && (await options.placeUsed(record).catch(() => false)) === true) return { state: 'place-used' };\n  const found = await readOperationInclusion(bundler, record, {\n"]], null,
      'checkUserOperation: the operation still in the bundler'],
    ['a lookup without a block read as included (the caller\'s mapping)',
      [["    case 'waiting':\n      return { state: 'in-bundler' };\n", "    case 'waiting':\n      return { state: 'included', success: null, txHash: null };\n"]], null,
      'checkUserOperation: the operation still in the bundler'],
    ['a lookup without a block read as included (a broken copy of the rule)',
      [], [[LOOKUP_BLOCK_CONDITION, "if ('blockNumber' in found) {"], ['blockNumber: BigInt(found.blockNumber) }', 'blockNumber: BigInt((found.blockNumber as string | null) ?? 0) }']],
      'checkUserOperation: the operation still in the bundler'],
    ['a failed lookup read as included (a broken copy of the rule)',
      [], [['    op = null;\n  }', "    op = { blockNumber: '0x0' };\n  }"]],
      'checkUserOperation: a failed lookup counts as no record'],
    ['a failed lookup thrown (lookupErrors \'throw\')',
      [["lookupErrors: 'not-found',", "lookupErrors: 'throw',"]], null,
      'checkUserOperation: a failed lookup counts as no record'],
    ['the lane read not passed on',
      [['    ...(options.placeUsed ? { placeUsed: options.placeUsed } : {}),\n', '']], null,
      'checkUserOperation: its lane read is passed on'],
    ['the re-read keeping an operation included without a receipt listed',
      [["userOpStatuses[record.userOpHash] = status;\n              if (status.state === 'included') {", "userOpStatuses[record.userOpHash] = status;\n              if (status.state === 'included' && status.success !== null) {"]], null,
      'the re-read settles it with no tap'],
  ];
  for (const [label, pairs, rulePairs, prefix] of CALLER_MUTANTS) {
    let name;
    let results;
    try {
      name = named(prefix);
      results = await runCaller(await callerCopy(pairs, rulePairs));
    } catch (e) {
      check(`mutant caught: ${label}`, false, `the mutant could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    check(`mutant caught: ${label}, by "${name}"`, results[name] !== true,
      `checks that failed: ${Object.entries(results).filter(([, r]) => r !== true).map(([n]) => n).join(' | ') || 'none'}`);
  }
}

console.log(`\ncheck-pending: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
