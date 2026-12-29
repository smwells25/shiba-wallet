// Entirely OFFLINE: the wallet's one rule for "was this smart-account
// operation included?" (src/wallet/operation-inclusion.ts), against a
// stand-in bundler and a stand-in lane read.
//
//   1. the rule (readOperationInclusion): the receipt decides; only without
//      one the operation is looked up by its hash; a lookup with a block
//      number is "included, its outcome not known"; a lookup without one is
//      "waiting"; null is "not found", and only then the lane is read for a
//      record that stores its nonce; failed reads thrown or counted as "not
//      found" as asked;
//   2. planted mutations of operation-inclusion.ts, each caught by a named
//      check.
//
// The caller's own checks (pending-transactions.ts checkUserOperation: the
// card's status, "Send again", the re-read that settles a record) are in
// check-pending.mjs, with copies of the caller that pass other choices.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-operation-inclusion.mjs

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, errOf, failed, mutantLoader, passed } from './harness.mjs';
import * as rule from '../src/wallet/operation-inclusion.ts';

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RULE_REL = 'src/wallet/operation-inclusion.ts';
const H = (n) => '0x' + n.toString(16).padStart(64, '0');
const OP = H(0x0e1);
const TX = H(0x7a1);

/** A record with its nonce stored (the lane step applies) and one without (an older record). */
const WITH_NONCE = { userOpHash: OP, nonceKey: '0', nonce: '7' };
const NO_NONCE = { userOpHash: OP };

/** ERC-7769's answer for an included operation, and for one the bundler still holds. */
const INCLUDED_OP = { sender: H(0x5e), nonce: '0x7', entryPoint: H(0xe4), blockNumber: '0x64', blockHash: H(0xb10c), transactionHash: TX };
const PENDING_OP = { sender: H(0x5e), nonce: '0x7', entryPoint: H(0xe4), blockNumber: null, blockHash: null, transactionHash: null };

/**
 * A stand-in bundler answering eth_getUserOperationReceipt with `receipt` and
 * eth_getUserOperationByHash with `op`; `fail` names methods whose reads
 * throw. Every request, and every lane read made through `lane`, is recorded
 * in `calls` in order.
 */
function bundler({ receipt = null, op = null, fail = {} } = {}) {
  const calls = [];
  const fn = async (method) => {
    calls.push(method);
    if (fail[method]) throw new Error(`stand-in: ${method} failed`);
    if (method === 'eth_getUserOperationReceipt') return receipt;
    if (method === 'eth_getUserOperationByHash') return op;
    throw new Error(`stand-in: unexpected ${method}`);
  };
  fn.calls = calls;
  /** A lane read that answers `answer` (an Error is thrown) and is recorded as "lane". */
  fn.lane = (answer) => async () => {
    calls.push('lane');
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return fn;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The checks of section 1, run against a module `m` (the real rule or a
 * mutant). Each returns true when the module behaves as written; the names
 * are those the mutation table below refers to.
 */
const RULES = {
  async 'receipt: a receipt decides it (included via the receipt, its success flag and bundle transaction), and neither the lookup nor the lane is asked'(m) {
    const receipt = { success: true, receipt: { transactionHash: TX } };
    const b = bundler({ receipt, op: PENDING_OP });
    const r = await m.readOperationInclusion(b, WITH_NONCE, { placeUsed: b.lane(true) });
    return r.state === 'included' && r.via === 'receipt' && r.success === true && r.txHash === TX && r.receipt === receipt &&
      same(b.calls, ['eth_getUserOperationReceipt']);
  },
  async 'receipt: the success flag is read as a boolean, "0x1" or "0x0"; any other value is not known (null)'(m) {
    const flags = [[true, true], [false, false], ['0x1', true], ['0x0', false], ['0x2', null], [1, null], [undefined, null]];
    for (const [flag, want] of flags) {
      const r = await m.readOperationInclusion(bundler({ receipt: { success: flag, receipt: { transactionHash: TX } } }), NO_NONCE);
      if (r.state !== 'included' || r.success !== want) return false;
    }
    return true;
  },
  async 'receipt: an answer that is not an object is no receipt; a bundle transaction hash that is not a 32-byte hash, or missing, is dropped'(m) {
    const a = await m.readOperationInclusion(bundler({ receipt: '0x1' }), NO_NONCE);
    const b = await m.readOperationInclusion(bundler({ receipt: { success: true, receipt: { transactionHash: '0x12' } } }), NO_NONCE);
    const c = await m.readOperationInclusion(bundler({ receipt: { success: true } }), NO_NONCE);
    return a.state === 'not-found' && b.state === 'included' && b.txHash === null && c.state === 'included' && c.txHash === null;
  },
  async 'receipt: a failed receipt read is thrown, even when failed lookups count as not found, and the lookup is not asked in its place'(m) {
    const b = bundler({ op: INCLUDED_OP, fail: { eth_getUserOperationReceipt: true } });
    const e = await errOf(m.readOperationInclusion(b, NO_NONCE, { lookupErrors: 'not-found' }));
    return e?.message === 'stand-in: eth_getUserOperationReceipt failed' && same(b.calls, ['eth_getUserOperationReceipt']);
  },
  async 'lookup: no receipt, and the operation in block 0x64 (ERC-7769\'s included shape) → included via the lookup, block 100, its success not known (null), its transaction hash; the lane is not asked'(m) {
    const b = bundler({ op: INCLUDED_OP });
    const r = await m.readOperationInclusion(b, WITH_NONCE, { placeUsed: b.lane(true) });
    return r.state === 'included' && r.via === 'lookup' && r.success === null && r.txHash === TX && r.blockNumber === 100n &&
      same(b.calls, ['eth_getUserOperationReceipt', 'eth_getUserOperationByHash']);
  },
  async 'lookup: block 0x0 is a block; a transaction hash that is not a 32-byte hash is dropped and the inclusion stands'(m) {
    const a = await m.readOperationInclusion(bundler({ op: { ...INCLUDED_OP, blockNumber: '0x0' } }), NO_NONCE);
    const b = await m.readOperationInclusion(bundler({ op: { ...INCLUDED_OP, transactionHash: '0xabc' } }), NO_NONCE);
    return a.state === 'included' && a.via === 'lookup' && a.blockNumber === 0n && b.state === 'included' && b.via === 'lookup' && b.txHash === null;
  },
  async 'lookup: the operation with a null block (ERC-7769\'s pending shape), with no block field, or with a block that is not a hex quantity ("100") → waiting; the lane is not asked even when it has moved past'(m) {
    const { blockNumber: _drop, ...noBlockField } = INCLUDED_OP;
    for (const op of [PENDING_OP, noBlockField, { ...INCLUDED_OP, blockNumber: '100' }]) {
      const b = bundler({ op });
      const r = await m.readOperationInclusion(b, WITH_NONCE, { placeUsed: b.lane(true) });
      if (r.state !== 'waiting' || b.calls.includes('lane')) return false;
    }
    return true;
  },
  async 'lookup: null, or an answer that is not an object, → not found'(m) {
    const a = await m.readOperationInclusion(bundler({ op: null }), NO_NONCE);
    const b = await m.readOperationInclusion(bundler({ op: '0x64' }), NO_NONCE);
    return a.state === 'not-found' && b.state === 'not-found';
  },
  async 'lookup: a failed lookup is thrown by default ("throw")'(m) {
    const a = await errOf(m.readOperationInclusion(bundler({ fail: { eth_getUserOperationByHash: true } }), NO_NONCE));
    const b = await errOf(m.readOperationInclusion(bundler({ fail: { eth_getUserOperationByHash: true } }), NO_NONCE, { lookupErrors: 'throw' }));
    return a?.message === 'stand-in: eth_getUserOperationByHash failed' && b?.message === 'stand-in: eth_getUserOperationByHash failed';
  },
  async 'lookup: with "not-found", a failed lookup counts as not found (never included), and the lane read follows for a record with its nonce'(m) {
    const a = await m.readOperationInclusion(bundler({ fail: { eth_getUserOperationByHash: true } }), NO_NONCE, { lookupErrors: 'not-found' });
    const b = bundler({ fail: { eth_getUserOperationByHash: true } });
    const c = await m.readOperationInclusion(b, WITH_NONCE, { lookupErrors: 'not-found', placeUsed: b.lane(true) });
    return a.state === 'not-found' && c.state === 'place-used' && b.calls.at(-1) === 'lane';
  },
  async 'lane: asked only after nothing was found, and only for a record that stores both nonceKey and nonce; true → place-used'(m) {
    const a = bundler();
    const ra = await m.readOperationInclusion(a, WITH_NONCE, { placeUsed: a.lane(true) });
    const partial = [NO_NONCE, { userOpHash: OP, nonce: '7' }, { userOpHash: OP, nonceKey: '0' }, { userOpHash: OP, nonceKey: 0, nonce: 7 }];
    for (const record of partial) {
      const b = bundler();
      const r = await m.readOperationInclusion(b, record, { placeUsed: b.lane(true) });
      if (r.state !== 'not-found' || b.calls.includes('lane')) return false;
    }
    return ra.state === 'place-used';
  },
  async 'lane: false, a failed lane read, or an answer that is not exactly true → not found'(m) {
    for (const answer of [false, new Error('node down'), 1, 'yes', null]) {
      const b = bundler();
      const r = await m.readOperationInclusion(b, WITH_NONCE, { placeUsed: b.lane(answer) });
      if (r.state !== 'not-found' || !b.calls.includes('lane')) return false;
    }
    return true;
  },
  async 'lane: without a placeUsed option → not found, and nothing but the two bundler reads is asked'(m) {
    const b = bundler();
    const r = await m.readOperationInclusion(b, WITH_NONCE);
    return r.state === 'not-found' && same(b.calls, ['eth_getUserOperationReceipt', 'eth_getUserOperationByHash']);
  },
  async 'order: the reads are made in the order receipt, lookup, lane, each only after the one before found nothing, and each once'(m) {
    const b = bundler();
    await m.readOperationInclusion(b, WITH_NONCE, { placeUsed: b.lane(false) });
    return same(b.calls, ['eth_getUserOperationReceipt', 'eth_getUserOperationByHash', 'lane']);
  },
};

/** Runs every rule against `m`; returns the names of those that did not hold (a throw counts as not holding). */
async function brokenRules(m) {
  const broken = [];
  for (const [name, check1] of Object.entries(RULES)) {
    let ok = false;
    try {
      ok = await check1(m);
    } catch {
      ok = false;
    }
    if (!ok) broken.push(name);
  }
  return broken;
}

// ---------------------------------------------------------------------------
console.log('check-operation-inclusion: 1. the rule');
// ---------------------------------------------------------------------------
for (const [name, check1] of Object.entries(RULES)) {
  let ok = false;
  let detail = '';
  try {
    ok = await check1(rule);
  } catch (e) {
    detail = e instanceof Error ? e.message : String(e);
  }
  check(name, ok, detail);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-operation-inclusion: 2. planted mutations of operation-inclusion.ts, each caught');
// ---------------------------------------------------------------------------
const mutants = mutantLoader({ root: APP_ROOT, tag: 'operation-inclusion' });
const RULE_NAME = (prefix) => {
  const found = Object.keys(RULES).filter((n) => n.startsWith(prefix));
  if (found.length !== 1) throw new Error(`the mutation table names ${found.length} checks for "${prefix}"`);
  return found[0];
};
const MUTATIONS = [
  ['M1 a lookup with a block read as waiting (the defect this rule repairs)',
    [["if (typeof found.blockNumber === 'string' && HEX_QUANTITY.test(found.blockNumber)) {", 'if (false) {']],
    'lookup: no receipt, and the operation in block 0x64'],
  ['M2 a lookup without a block read as included',
    [["if (typeof found.blockNumber === 'string' && HEX_QUANTITY.test(found.blockNumber)) {", "if ('blockNumber' in found) {"],
      ['blockNumber: BigInt(found.blockNumber) }', 'blockNumber: BigInt((found.blockNumber as string | null) ?? 0) }']],
    'lookup: the operation with a null block'],
  ['M3 a decimal block number accepted', [['const HEX_QUANTITY = /^0x[0-9a-fA-F]+$/;', 'const HEX_QUANTITY = /^(0x)?[0-9a-fA-F]+$/;']],
    'lookup: the operation with a null block'],
  ['M4 a failed lookup read as included', [['    op = null;\n  }', "    op = { blockNumber: '0x0' };\n  }"]],
    'lookup: with "not-found"'],
  ['M5 a failed lookup counted as not found by default', [["if (options.lookupErrors !== 'not-found') throw error;", "if (options.lookupErrors === 'throw') throw error;"]],
    'lookup: a failed lookup is thrown by default'],
  ['M6 the lookup asked before the receipt decides', [['): Promise<OperationInclusion> {\n', "): Promise<OperationInclusion> {\n  await bundler('eth_getUserOperationByHash', [record.userOpHash]).catch(() => null);\n"]],
    'receipt: a receipt decides it'],
  ['M7 the lane read moved before the lookup',
    [['  let op: unknown;\n', "  if (options.placeUsed && typeof record.nonce === 'string' && typeof record.nonceKey === 'string' && (await options.placeUsed(record).catch(() => false)) === true) return { state: 'place-used' };\n  let op: unknown;\n"]],
    'lookup: the operation with a null block'],
  ['M8 the lane asked for a record without its nonce', [[" && typeof record.nonce === 'string' && typeof record.nonceKey === 'string'", '']],
    'lane: asked only after nothing was found'],
  ['M9 a failed lane read thrown', [['await options.placeUsed(record).catch(() => false);', 'await options.placeUsed(record);']],
    'lane: false, a failed lane read'],
  ['M10 a lane answer that is merely truthy taken as moved past', [['if (used === true)', 'if (used)']],
    'lane: false, a failed lane read'],
  ['M11 a failed receipt read counted as no receipt', [['ethGetUserOperationReceipt(bundler, record.userOpHash);', 'ethGetUserOperationReceipt(bundler, record.userOpHash).catch(() => null);']],
    'receipt: a failed receipt read is thrown'],
  ['M12 the receipt\'s "0x1" not read', [["if (flag === '0x1') return true;", "if (flag === '0x1') return null;"]],
    'receipt: the success flag'],
  ['M13 the lookup\'s transaction hash not checked',
    [["const txHash = typeof found.transactionHash === 'string' && HASH32.test(found.transactionHash) ? found.transactionHash : null;", "const txHash = typeof found.transactionHash === 'string' ? found.transactionHash : null;"]],
    'lookup: block 0x0 is a block'],
  ['M14 a receipt that is not an object taken as one', [["if (receipt && typeof receipt === 'object') {", 'if (receipt) {']],
    'receipt: an answer that is not an object'],
];
for (const [label, pairs, prefix] of MUTATIONS) {
  let expected;
  let broken;
  try {
    expected = RULE_NAME(prefix);
    broken = await brokenRules(await mutants.mutate(RULE_REL, pairs));
  } catch (e) {
    check(`${label}: caught`, false, `the mutant could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  check(`${label}: caught by "${expected}"`, broken.includes(expected), `broken: ${broken.join(' | ') || 'none'}`);
}

console.log('');
console.log(`check-operation-inclusion: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
