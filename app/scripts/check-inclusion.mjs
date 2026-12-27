// Entirely OFFLINE: the wallet's one rule for "was this regular transaction
// included?" and the one wait built on it (src/wallet/inclusion.ts), against
// stand-in endpoints, with the helper scripts/inclusion-mutant.mjs that the
// callers' suites use to load a caller against a broken rule.
//
//   1. the names that moved keep working where they were (pending-transactions.ts
//      exports the same functions);
//   2. the receipt read (readTransactionReceipt), with every malformed answer;
//   3. the rule (readInclusion, transactionInclusion, readInclusionOnce): the
//      receipt first, the lookup only after a null receipt, a block from the
//      lookup counted as included with its outcome unknown, failures thrown or
//      counted as "not seen" as asked;
//   4. the wait (waitForInclusion): rounds, the deadline measured once and
//      returned, the caller's own deadline, what an inclusion without a receipt
//      does, several broadcasts, what a failed read means;
//   5. planted mutations of inclusion.ts, each caught by a named check;
//   6. the helper inclusion-mutant.mjs.
//
// The callers' own checks of the case this module changes (a null receipt for
// a transaction the endpoint lists in a block) are in their suites:
// check-handle, check-lending, check-7702, check-recovery, check-direct-revoke.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-inclusion.mjs

import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { check, errOf, failed, mutantLoader, passed } from './harness.mjs';
import { inclusionMutants, NULL_MEANS_PENDING, INCLUSION_REL, underFakeClock } from './inclusion-mutant.mjs';
import * as inclusion from '../src/wallet/inclusion.ts';
import * as pending from '../src/wallet/pending-transactions.ts';

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const H = (n) => '0x' + n.toString(16).padStart(64, '0');
const A = H(0xa1);
const B = H(0xb2);

/**
 * A stand-in endpoint. `receipts` and `txs` map a hash to the answer of
 * eth_getTransactionReceipt and eth_getTransactionByHash (a function of the
 * number of earlier reads of that method gives a different answer per read);
 * `fail` names methods whose reads throw. Every request is recorded.
 */
function endpoint({ receipts = {}, txs = {}, fail = {} } = {}) {
  const calls = [];
  const transport = async (method, params) => {
    const seen = calls.filter((c) => c.method === method).length;
    calls.push({ method, hash: params[0] });
    const f = fail[method];
    if (f === true || (typeof f === 'function' && f(seen))) throw new Error(`stand-in: ${method} failed`);
    const table = method === 'eth_getTransactionReceipt' ? receipts : method === 'eth_getTransactionByHash' ? txs : null;
    if (table === null) throw new Error(`stand-in: unexpected ${method}`);
    const answer = table[params[0]];
    return typeof answer === 'function' ? answer(seen) : (answer ?? null);
  };
  transport.calls = calls;
  transport.count = (method) => calls.filter((c) => c.method === method).length;
  return transport;
}

/** A clock that only moves when told, and a pause that moves nothing (the wait counts its pauses itself). */
function stillClock(start = 1_000_000) {
  const clock = { t: start, sleeps: [] };
  clock.now = () => clock.t;
  clock.sleep = async (ms) => {
    clock.sleeps.push(ms);
    // A wait that never ends would hang the suite; stop it loudly instead.
    if (clock.sleeps.length > 1000) throw new Error('stand-in clock: more than 1000 pauses');
  };
  return clock;
}

const RECEIPT_OK = { blockNumber: '0x64', status: '0x1', logs: [] };
const RECEIPT_REVERTED = { blockNumber: '0x65', status: '0x0', logs: [] };

/**
 * The checks of sections 2 to 4, run against a module `m` (the real one or a
 * mutant). Each returns true when the module behaves as written; the names are
 * those the mutation table below refers to.
 */
const RULES = {
  async 'receipt: a receipt in a block is read with its block, its status and the answer itself'(m) {
    const node = endpoint({ receipts: { [A]: RECEIPT_OK } });
    const r = await m.readTransactionReceipt(node, A);
    return r?.blockNumber === 100n && r.success === true && r.raw === (await node('eth_getTransactionReceipt', [A]));
  },
  async 'receipt: status 0x0 is a failure; any other status is not a success'(m) {
    const a = await m.readTransactionReceipt(endpoint({ receipts: { [A]: RECEIPT_REVERTED } }), A);
    const b = await m.readTransactionReceipt(endpoint({ receipts: { [A]: { blockNumber: '0x1' } } }), A);
    return a?.success === false && b?.success === false;
  },
  async 'receipt: null, and a receipt without a block number (a waiting one), are no receipt'(m) {
    const a = await m.readTransactionReceipt(endpoint(), A);
    const b = await m.readTransactionReceipt(endpoint({ receipts: { [A]: { blockNumber: null, status: null } } }), A);
    return a === null && b === null;
  },
  async 'receipt: an answer that is not an object, or a block number that is not a hex quantity, is refused'(m) {
    const a = await errOf(m.readTransactionReceipt(endpoint({ receipts: { [A]: '0x1' } }), A));
    const b = await errOf(m.readTransactionReceipt(endpoint({ receipts: { [A]: { blockNumber: '100', status: '0x1' } } }), A));
    return a?.message === 'Malformed receipt from the endpoint.' && b?.message === 'Malformed receipt block number from the endpoint.';
  },
  async 'rule: a receipt decides it, and the lookup is not asked'(m) {
    const node = endpoint({ receipts: { [A]: RECEIPT_OK }, txs: { [A]: { blockNumber: '0x64' } } });
    const r = await m.readInclusion(node, A);
    return r.state === 'included' && r.success === true && r.blockNumber === 100n && r.receipt?.status === '0x1' && node.count('eth_getTransactionByHash') === 0;
  },
  async 'rule: a reverted receipt stays reverted (success false, not unknown)'(m) {
    const r = await m.readInclusion(endpoint({ receipts: { [A]: RECEIPT_REVERTED } }), A);
    return r.state === 'included' && r.success === false && r.blockNumber === 101n;
  },
  async 'rule: a NULL receipt and the transaction listed in block 100 → included in block 100, its outcome unknown (no receipt)'(m) {
    const node = endpoint({ txs: { [A]: { blockNumber: '0x64' } } });
    const r = await m.readInclusion(node, A);
    return r.state === 'included' && r.blockNumber === 100n && r.success === null && r.receipt === null && node.count('eth_getTransactionByHash') === 1;
  },
  async 'rule: block 0 from the lookup is a block'(m) {
    const r = await m.readInclusion(endpoint({ txs: { [A]: { blockNumber: '0x0' } } }), A);
    return r.state === 'included' && r.blockNumber === 0n && r.success === null;
  },
  async 'rule: listed without a block → waiting; unknown to the endpoint → not found'(m) {
    const w = await m.readInclusion(endpoint({ txs: { [A]: { blockNumber: null } } }), A);
    const n = await m.readInclusion(endpoint(), A);
    return w.state === 'waiting' && n.state === 'not-found';
  },
  async 'rule: a failed receipt read is thrown and the lookup is not asked in its place; a failed lookup is thrown'(m) {
    const r = endpoint({ txs: { [A]: { blockNumber: '0x64' } }, fail: { eth_getTransactionReceipt: true } });
    const e1 = await errOf(m.readInclusion(r, A));
    const e2 = await errOf(m.readInclusion(endpoint({ fail: { eth_getTransactionByHash: true } }), A));
    return e1?.message === 'stand-in: eth_getTransactionReceipt failed' && r.count('eth_getTransactionByHash') === 0 && e2?.message === 'stand-in: eth_getTransactionByHash failed';
  },
  async 'rule: transactionInclusion over a ChainReader answers the same (receipt as is; listed → success null; else null)'(m) {
    const reader = (receipt, tx) => ({ receipt: async () => receipt, transaction: async () => tx });
    const ok = { blockNumber: 7n, success: true };
    const a = await m.transactionInclusion(reader(ok, null), A);
    const b = await m.transactionInclusion(reader(null, { blockNumber: 8n }), A);
    const c = await m.transactionInclusion(reader(null, { blockNumber: null }), A);
    const d = await m.transactionInclusion(reader(null, null), A);
    return a === ok && b?.blockNumber === 8n && b.success === null && c === null && d === null;
  },
  async 'one read: "retry" counts any failed read as not seen; "lookup-retry" throws a failed receipt read and counts a failed lookup as not seen'(m) {
    const both = endpoint({ fail: { eth_getTransactionReceipt: true } });
    const look = endpoint({ txs: { [A]: { blockNumber: '0x64' } }, fail: { eth_getTransactionByHash: true } });
    const a = await m.readInclusionOnce(both, A, 'retry');
    const b = await errOf(m.readInclusionOnce(both, A, 'lookup-retry'));
    const c = await m.readInclusionOnce(look, A, 'lookup-retry');
    const d = await errOf(m.readInclusionOnce(look, A, 'throw'));
    const e = await m.readInclusionOnce(endpoint({ txs: { [A]: { blockNumber: '0x64' } } }), A, 'lookup-retry');
    return a === null && b?.message === 'stand-in: eth_getTransactionReceipt failed' && c === null && d?.message === 'stand-in: eth_getTransactionByHash failed' &&
      e?.state === 'included' && e.success === null;
  },
  async 'wait: a receipt on the third read → included with it; two pauses of pollMs between'(m) {
    const clock = stillClock();
    const node = endpoint({ receipts: { [A]: (seen) => (seen < 2 ? null : RECEIPT_OK) } });
    const r = await m.waitForInclusion(node, A, { timeoutMs: 60_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    return r.state === 'included' && r.success === true && r.hash === A && node.count('eth_getTransactionReceipt') === 3 && clock.sleeps.join() === '4000,4000';
  },
  async 'wait: nothing ever shown → timeout after the last round that ends by the deadline (8 s, 4 s apart: reads at 0, 4 and 8 s), "not-found"'(m) {
    const clock = stillClock();
    const node = endpoint();
    const r = await m.waitForInclusion(node, A, { timeoutMs: 8_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    return r.state === 'timeout' && r.last === 'not-found' && node.count('eth_getTransactionReceipt') === 3 && clock.sleeps.length === 2;
  },
  async 'wait: 10 s, 4 s apart → reads at 0, 4 and 8 s only (no pause that would end after the deadline)'(m) {
    const clock = stillClock();
    const node = endpoint();
    const r = await m.waitForInclusion(node, A, { timeoutMs: 10_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    return r.state === 'timeout' && node.count('eth_getTransactionReceipt') === 3;
  },
  async 'wait: timeoutMs 0 → exactly one round; a transaction listed without a block → timeout, "waiting"'(m) {
    const clock = stillClock();
    const node = endpoint({ txs: { [A]: { blockNumber: null } } });
    const r = await m.waitForInclusion(node, A, { timeoutMs: 0, pollMs: 1, now: clock.now, sleep: clock.sleep });
    return r.state === 'timeout' && r.last === 'waiting' && node.count('eth_getTransactionReceipt') === 1 && clock.sleeps.length === 0;
  },
  async 'wait: the deadline is measured once from the start and returned; an earlier notAfter of the caller wins'(m) {
    const clock = stillClock(5_000);
    const a = await m.waitForInclusion(endpoint(), A, { timeoutMs: 8_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    const clock2 = stillClock(5_000);
    const node = endpoint();
    const b = await m.waitForInclusion(node, A, { timeoutMs: 60_000, pollMs: 4_000, notAfter: 9_000, now: clock2.now, sleep: clock2.sleep });
    return a.deadline === 13_000 && b.deadline === 9_000 && node.count('eth_getTransactionReceipt') === 2;
  },
  async 'wait: time spent in slow reads counts (the clock moves 5 s per read: 10 s, 1 s apart → three reads, not eleven)'(m) {
    const clock = stillClock();
    const inner = endpoint();
    const slow = async (method, params) => {
      if (method === 'eth_getTransactionReceipt') clock.t += 5_000;
      return inner(method, params);
    };
    const r = await m.waitForInclusion(slow, A, { timeoutMs: 10_000, pollMs: 1_000, now: clock.now, sleep: clock.sleep });
    return r.state === 'timeout' && inner.count('eth_getTransactionReceipt') === 2;
  },
  async 'wait: listed in a block without a receipt, "wait-for-receipt" → the reads go on to the deadline, then the answer is the inclusion with its outcome unknown (never a time-out)'(m) {
    const clock = stillClock();
    const node = endpoint({ txs: { [A]: { blockNumber: '0x64' } } });
    const r = await m.waitForInclusion(node, A, { timeoutMs: 8_000, pollMs: 4_000, withoutReceipt: 'wait-for-receipt', now: clock.now, sleep: clock.sleep });
    return r.state === 'included' && r.success === null && r.blockNumber === 100n && r.hash === A && node.count('eth_getTransactionReceipt') === 3;
  },
  async 'wait: listed without a receipt, and the receipt comes on the second read → the receipt'(m) {
    const clock = stillClock();
    const node = endpoint({ receipts: { [A]: (seen) => (seen < 1 ? null : RECEIPT_REVERTED) }, txs: { [A]: { blockNumber: '0x65' } } });
    const r = await m.waitForInclusion(node, A, { timeoutMs: 60_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    return r.state === 'included' && r.success === false && r.receipt?.status === '0x0' && node.count('eth_getTransactionReceipt') === 2;
  },
  async 'wait: listed in a block once, then unknown to a later backend → still the inclusion at the deadline'(m) {
    const clock = stillClock();
    const node = endpoint({ txs: { [A]: (seen) => (seen === 0 ? { blockNumber: '0x64' } : null) } });
    const r = await m.waitForInclusion(node, A, { timeoutMs: 8_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    return r.state === 'included' && r.success === null && r.blockNumber === 100n;
  },
  async 'wait: "return" → an inclusion without a receipt is the answer at once (one read)'(m) {
    const clock = stillClock();
    const node = endpoint({ txs: { [A]: { blockNumber: '0x64' } } });
    const r = await m.waitForInclusion(node, A, { timeoutMs: 60_000, pollMs: 4_000, withoutReceipt: 'return', now: clock.now, sleep: clock.sleep });
    return r.state === 'included' && r.success === null && node.count('eth_getTransactionReceipt') === 1 && clock.sleeps.length === 0;
  },
  async 'wait: several broadcasts are read in order each round; the first one included is the answer, with its hash'(m) {
    const clock = stillClock();
    const node = endpoint({ receipts: { [B]: RECEIPT_OK }, txs: { [A]: { blockNumber: null } } });
    const r = await m.waitForInclusion(node, [A, B], { now: clock.now, sleep: clock.sleep });
    const both = endpoint({ receipts: { [A]: RECEIPT_REVERTED, [B]: RECEIPT_OK } });
    const s = await m.waitForInclusion(both, [A, B], { now: clock.now, sleep: clock.sleep });
    return r.state === 'included' && r.hash === B && r.success === true && s.state === 'included' && s.hash === A && both.calls.map((c) => c.hash).join() === A;
  },
  async 'wait: one broadcast listed without a receipt and the other with a receipt in the same round → the receipt'(m) {
    const clock = stillClock();
    const node = endpoint({ receipts: { [B]: RECEIPT_OK }, txs: { [A]: { blockNumber: '0x64' } } });
    const r = await m.waitForInclusion(node, [A, B], { now: clock.now, sleep: clock.sleep });
    return r.state === 'included' && r.hash === B && r.success === true;
  },
  async 'wait: "throw" (the default) ends the wait with a failed read'(m) {
    const clock = stillClock();
    const e = await errOf(m.waitForInclusion(endpoint({ fail: { eth_getTransactionByHash: true } }), A, { now: clock.now, sleep: clock.sleep }));
    return e?.message === 'stand-in: eth_getTransactionByHash failed';
  },
  async 'wait: "retry" counts failed reads as not seen and goes on; a round with nothing read ends as "unread"'(m) {
    const clock = stillClock();
    const node = endpoint({ receipts: { [A]: (seen) => (seen < 2 ? null : RECEIPT_OK) }, fail: { eth_getTransactionReceipt: (seen) => seen < 2 } });
    const r = await m.waitForInclusion(node, A, { readErrors: 'retry', timeoutMs: 60_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    const clock2 = stillClock();
    const t = await m.waitForInclusion(endpoint({ fail: { eth_getTransactionReceipt: true } }), A, { readErrors: 'retry', timeoutMs: 8_000, pollMs: 4_000, now: clock2.now, sleep: clock2.sleep });
    return r.state === 'included' && r.success === true && t.state === 'timeout' && t.last === 'unread';
  },
  async 'wait: "lookup-retry" ends the wait on a failed receipt read but goes on past a failed lookup'(m) {
    const clock = stillClock();
    const e = await errOf(m.waitForInclusion(endpoint({ fail: { eth_getTransactionReceipt: true } }), A, { readErrors: 'lookup-retry', now: clock.now, sleep: clock.sleep }));
    const node = endpoint({ receipts: { [A]: (seen) => (seen < 2 ? null : RECEIPT_OK) }, fail: { eth_getTransactionByHash: true } });
    const r = await m.waitForInclusion(node, A, { readErrors: 'lookup-retry', timeoutMs: 60_000, pollMs: 4_000, now: clock.now, sleep: clock.sleep });
    return e?.message === 'stand-in: eth_getTransactionReceipt failed' && r.state === 'included' && r.success === true;
  },
  async 'wait: the defaults are two minutes, one read every four seconds (31 reads of a transaction never shown)'(m) {
    const clock = stillClock();
    const node = endpoint();
    const r = await m.waitForInclusion(node, A, { now: clock.now, sleep: clock.sleep });
    return m.INCLUSION_TIMEOUT_MS === 120_000 && m.INCLUSION_POLL_MS === 4_000 && r.state === 'timeout' && node.count('eth_getTransactionReceipt') === 31 && clock.sleeps.every((s) => s === 4_000);
  },
  async 'wait: no hash at all is refused'(m) {
    // The stand-in clock keeps a mutant that does not refuse (and so waits) from pausing in real time.
    const clock = stillClock();
    const e = await errOf(m.waitForInclusion(endpoint(), [], { now: clock.now, sleep: clock.sleep }));
    return e?.message === 'waitForInclusion needs at least one transaction hash.';
  },
};

/** Runs every rule against `m`; returns the names of those that did not hold (a throw counts as not holding). */
async function brokenRules(m) {
  const broken = [];
  for (const [name, rule] of Object.entries(RULES)) {
    let ok = false;
    try {
      ok = await rule(m);
    } catch {
      ok = false;
    }
    if (!ok) broken.push(name);
  }
  return broken;
}

// ---------------------------------------------------------------------------
console.log('check-inclusion: 1. the moved names keep working where they were');
// ---------------------------------------------------------------------------
check('pending-transactions.ts exports transactionInclusion and nodeReader as the same functions inclusion.ts defines',
  pending.transactionInclusion === inclusion.transactionInclusion && pending.nodeReader === inclusion.nodeReader);
{
  const node = endpoint({ txs: { [A]: { blockNumber: '0x64' } } });
  const viaPending = await pending.transactionInclusion(pending.nodeReader(node), A);
  check('…and the registry\'s reader still answers a null receipt with the lookup\'s block, its success unknown', viaPending?.blockNumber === 100n && viaPending.success === null);
  const r = await pending.nodeReader(endpoint({ receipts: { [A]: RECEIPT_OK } })).receipt(A);
  check('…nodeReader\'s receipt keeps its shape: block and success, nothing else', JSON.stringify(Object.keys(r)) === '["blockNumber","success"]' && r.blockNumber === 100n && r.success === true);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-inclusion: 2-4. the receipt read, the rule and the wait');
// ---------------------------------------------------------------------------
for (const [name, rule] of Object.entries(RULES)) {
  let ok = false;
  let detail = '';
  try {
    ok = await rule(inclusion);
  } catch (e) {
    detail = e instanceof Error ? e.message : String(e);
  }
  check(name, ok, detail);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-inclusion: 5. planted mutations of inclusion.ts, each caught');
// ---------------------------------------------------------------------------
const mutants = mutantLoader({ root: APP_ROOT, tag: 'inclusion' });
const MUTATIONS = [
  ['M1 the lookup\'s answer dropped (a null receipt means not included)', NULL_MEANS_PENDING,
    'rule: a NULL receipt and the transaction listed in block 100 → included in block 100, its outcome unknown (no receipt)'],
  ['M2 a transaction listed WITHOUT a block counted as included', [['return listed.blockNumber === null ? { kind: \'waiting\' } : { kind: \'listed\', blockNumber: listed.blockNumber };', 'return { kind: \'listed\', blockNumber: listed.blockNumber ?? 0n };']],
    'rule: listed without a block → waiting; unknown to the endpoint → not found'],
  ['M3 the lookup asked before the receipt decides', [['  const r = await receipt();\n  if (r) return { kind: \'receipt\', receipt: r };\n  const listed = await lookup();', '  const listed = await lookup();\n  const r = await receipt();\n  if (r) return { kind: \'receipt\', receipt: r };']],
    'rule: a receipt decides it, and the lookup is not asked'],
  ['M4 a receipt\'s status not read (every receipt a success)', [["success: r.status === '0x1', raw: r", 'success: true, raw: r']],
    'rule: a reverted receipt stays reverted (success false, not unknown)'],
  ['M5 a decimal block number accepted', [["!/^0x[0-9a-fA-F]+$/.test(v)", "!/^(0x)?[0-9a-fA-F]+$/.test(v)"]],
    'receipt: an answer that is not an object, or a block number that is not a hex quantity, is refused'],
  ['M6 "wait-for-receipt" ignored: an inclusion without a receipt returned at once', [["if (found.success !== null || withoutReceipt === 'return')", 'if (true)']],
    'wait: listed in a block without a receipt, "wait-for-receipt" → the reads go on to the deadline, then the answer is the inclusion with its outcome unknown (never a time-out)'],
  ['M7 at the deadline an inclusion without a receipt reported as a time-out', [['return listed ? { ...listed, deadline } : { state: \'timeout\', last, deadline };', 'return { state: \'timeout\', last, deadline };']],
    'wait: listed in a block without a receipt, "wait-for-receipt" → the reads go on to the deadline, then the answer is the inclusion with its outcome unknown (never a time-out)'],
  ['M8 a pause that ends after the deadline allowed (one read more)', [['if (elapsedTo() + pollMs > deadline)', 'if (elapsedTo() > deadline)']],
    'wait: 10 s, 4 s apart → reads at 0, 4 and 8 s only (no pause that would end after the deadline)'],
  ['M9 the caller\'s own deadline (notAfter) ignored', [['options.notAfter ?? Number.POSITIVE_INFINITY', 'Number.POSITIVE_INFINITY']],
    'wait: the deadline is measured once from the start and returned; an earlier notAfter of the caller wins'],
  ['M10 the pauses not counted as time (a stand-in pause never ends the wait)', [['const elapsedTo = () => Math.max(now(), start + slept);', 'const elapsedTo = () => now();']],
    'wait: nothing ever shown → timeout after the last round that ends by the deadline (8 s, 4 s apart: reads at 0, 4 and 8 s), "not-found"'],
  ['M11 the clock not read (slow reads do not count)', [['const elapsedTo = () => Math.max(now(), start + slept);', 'const elapsedTo = () => start + slept;']],
    'wait: time spent in slow reads counts (the clock moves 5 s per read: 10 s, 1 s apart → three reads, not eleven)'],
  ['M12 an inclusion seen in one round forgotten when a later round does not show it', [['  let listed: (InclusionWithoutReceipt & { hash: string }) | null = null;\n  for (;;) {\n', '  let listed: (InclusionWithoutReceipt & { hash: string }) | null = null;\n  for (;;) {\n    listed = null;\n']],
    'wait: listed in a block once, then unknown to a later backend → still the inclusion at the deadline'],
  ['M13 "lookup-retry" throws a failed lookup', [['      lookup(hash).catch(() => {\n        lookupFailed = true;\n        return null;\n      }),', '      lookup(hash),']],
    'one read: "retry" counts any failed read as not seen; "lookup-retry" throws a failed receipt read and counts a failed lookup as not seen'],
  ['M14 "retry" throws a failed read', [["if (readErrors === 'retry') return readInclusion(transport, hash).catch(() => null);", "if (readErrors === 'retry') return readInclusion(transport, hash);"]],
    'wait: "retry" counts failed reads as not seen and goes on; a round with nothing read ends as "unread"'],
  ['M15 the default pause changed', [['export const INCLUSION_POLL_MS = 4_000;', 'export const INCLUSION_POLL_MS = 3_000;']],
    'wait: the defaults are two minutes, one read every four seconds (31 reads of a transaction never shown)'],
  ['M16 only the first of several broadcasts read', [['  const list = typeof hashes === \'string\' ? [hashes] : [...hashes];', '  const list = typeof hashes === \'string\' ? [hashes] : [hashes[0]!];']],
    'wait: several broadcasts are read in order each round; the first one included is the answer, with its hash'],
];
for (const [label, pairs, expected] of MUTATIONS) {
  let broken;
  try {
    broken = await brokenRules(await mutants.mutate(INCLUSION_REL, pairs));
  } catch (e) {
    check(`${label}: caught`, false, `the mutant could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  check(`${label}: caught by "${expected}"`, broken.includes(expected), `broken: ${broken.join(' | ') || 'none'}`);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-inclusion: 6. the helper inclusion-mutant.mjs');
// ---------------------------------------------------------------------------
{
  const helper = inclusionMutants({ root: APP_ROOT, tag: 'inclusion-helper' });
  const { module: broken, url } = await helper.rule();
  const listedNode = () => endpoint({ txs: { [A]: { blockNumber: '0x64' } } });
  check('rule(): the broken copy reads a transaction listed in a block as not found (the real rule: included)',
    (await broken.readInclusion(listedNode(), A)).state === 'not-found' && (await inclusion.readInclusion(listedNode(), A)).state === 'included');
  check('…and still asks the lookup (the mutation drops only its answer)', await (async () => { const n = listedNode(); await broken.readInclusion(n, A); return n.count('eth_getTransactionByHash') === 1; })());
  check('…its url names the copy the loader wrote', url.endsWith(`/m${helper.loader.count}-inclusion.ts`) && url.startsWith('file:'));
  // A caller copy follows the broken rule; the real caller follows the real one.
  const handle = await helper.callerWith('src/wallet/handle.ts', url);
  const realHandle = await import('../src/wallet/handle.ts');
  const brokenStatus = await handle.waitForTx(listedNode(), A, { timeoutMs: 0, pollMs: 1, sleep: stillClock().sleep });
  const realStatus = await realHandle.waitForTx(listedNode(), A, { timeoutMs: 0, pollMs: 1, sleep: stillClock().sleep });
  check('callerWith(): a caller copy loads the broken rule (handle.waitForTx: "timeout" for a transaction listed in a block, where the real module says "included")',
    brokenStatus === 'timeout' && realStatus === 'included', `${brokenStatus} / ${realStatus}`);
  // With the REAL rule's url, a mutation of the caller alone shows (an inclusion without a receipt read as a success).
  const realUrl = pathToFileURL(join(APP_ROOT, INCLUSION_REL)).href;
  const twice = await helper.callerWith('src/wallet/handle.ts', realUrl, [["if (waited.success === null) return 'included';", "if (waited.success === null) return 'success';"]]);
  check('callerWith(): further mutations of the caller itself are applied too', (await twice.waitForTx(listedNode(), A, { timeoutMs: 0, pollMs: 1 })) === 'success');
  const anchor = await errOf(helper.callerWith('src/wallet/inclusion.ts', url));
  check('callerWith(): a module that does not import ./inclusion.ts is refused (the anchor is missing), so a check cannot pass vacuously',
    anchor instanceof Error && /mutation anchor not found/.test(anchor.message));
  // underFakeClock: the real wait with its real pause (setTimeout) and clock (Date.now), both faked.
  const never = endpoint();
  const slow = await underFakeClock(() => inclusion.waitForInclusion(never, A));
  check('underFakeClock(): the wait\'s own defaults run on the fake clock: "timeout" after 30 pauses of four seconds (120 s of fake time) and 31 reads, in no real time',
    slow.value?.state === 'timeout' && slow.pauses === 30 && slow.elapsedMs === 120_000 && never.count('eth_getTransactionReceipt') === 31 && slow.error === undefined,
    JSON.stringify({ state: slow.value?.state, pauses: slow.pauses, reads: never.count('eth_getTransactionReceipt') }));
  const quick = await underFakeClock(() => inclusion.waitForInclusion(endpoint({ receipts: { [A]: RECEIPT_OK } }), A));
  check('underFakeClock(): an answer in the first round takes no pause', quick.value?.state === 'included' && quick.pauses === 0 && quick.elapsedMs === 0);
  const odd = endpoint();
  const oddPauses = await underFakeClock(() => inclusion.waitForInclusion(odd, A, { timeoutMs: 9_000, pollMs: 3_000 }));
  check('underFakeClock(): each pause ends exactly when it was due (9 s, 3 s apart: 3 pauses, 9 s of fake time, 4 reads)',
    oddPauses.pauses === 3 && oddPauses.elapsedMs === 9_000 && odd.count('eth_getTransactionReceipt') === 4, JSON.stringify(oddPauses));
  const thrown = await underFakeClock(() => inclusion.waitForInclusion(endpoint({ fail: { eth_getTransactionReceipt: true } }), A));
  check('underFakeClock(): a failure is reported as `error`, not thrown', thrown.error?.message === 'stand-in: eth_getTransactionReceipt failed' && thrown.value === undefined);
  const stuck = await errOf(underFakeClock(() => new Promise(() => {}), { maxPauses: 3 }));
  check('underFakeClock(): something that never answers is refused after maxPauses, not waited for', /still waiting after 3 moves/.test(stuck?.message ?? ''));
  check('underFakeClock(): the real clock and setTimeout are back afterwards', Date.now() > 1_700_000_000_000 &&
    (await new Promise((resolve) => { setTimeout(() => resolve(true), 1); })) === true);
}

console.log('');
console.log(`check-inclusion: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
