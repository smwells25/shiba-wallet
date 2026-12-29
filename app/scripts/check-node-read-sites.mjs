// Entirely OFFLINE: every call site of the typed reads of a node's answers
// (src/wallet/node-reads.ts) in the wallet modules, held against a recorded
// table (scripts/fixtures/node-read-sites.tsv).
//
// For each call site, the exported function that makes the read is called
// with stand-in transports, once for each kind of answer the read can get:
// its valid answer, null, no answer (undefined), numbers, true, an empty
// object or array, strings that are not hexadecimal or are written another
// way ('12', '', '0x', ' 0x10 ', '0X10', '0x123'), a rejected request, a
// transport that throws synchronously, and kinds of the read's own (a receipt
// without logs, a block without a number, and so on). A row of the table is:
// the call site, the kind of answer, every request the function sent (in
// order, with the method, the params and the transport it went to), and the
// outcome (the value returned, or the error's class, name and message).
//
//   1. the call sites in src/ are exactly the ones probed here: each call of
//      a typed read, named by its file, its enclosing function, the method
//      and its occurrence in that function (never by a line number, so that
//      moving code does not change a label), has its probe, and no probe is
//      left without its call site;
//   2. each probe reaches its read with the valid answer;
//   3. for each call site, the rows built now equal the recorded rows: the
//      same requests and the same outcome for every kind of answer;
//   4. planted mutations of the call sites, each caught by the named check
//      of its call site.
//
// A change that is meant to change what a call site asks or does records the
// table again, and the difference is reviewed:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-node-read-sites.mjs            (the check)
//   node scripts/check-node-read-sites.mjs --record   (writes the fixture)
//
// --record is refused when src/wallet/node-reads.ts is absent, when the call
// sites and the probes do not match (check 1), or when a probe does not reach
// its read (check 2).

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { ethers } from 'ethers';
import * as engine from '@shiba-wallet/chains-evm';
import { check, failed, memoryStore, mutantLoader, passed } from './harness.mjs';
import * as fakes from './fakes-kernel.mjs';

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NODE_READS_REL = 'src/wallet/node-reads.ts';
const FIXTURE = join(APP_ROOT, 'scripts', 'fixtures', 'node-read-sites.tsv');
const RECORD = process.argv.includes('--record');
const mutants = mutantLoader({ root: APP_ROOT, tag: 'node-read-sites' });

if (!existsSync(join(APP_ROOT, NODE_READS_REL))) {
  console.error(`check-node-read-sites: ${NODE_READS_REL} is absent; nothing to check${RECORD ? ', and nothing is recorded' : ''}.`);
  process.exit(1);
}

// The modules whose call sites are probed, by their path in the app.
const FILES = [
  'inclusion', 'inheritance', 'activity-sentences', 'aa', 'balances', 'operation-inclusion', 'send-nft', 'aa-config',
  'passkeys', 'send', 'handle', 'multisig', 'recovery', 'staking', 'sessions', 'nfts', 'token-gas', 'bridge',
].map((f) => `src/wallet/${f}.ts`);
const REAL = {};
for (const rel of FILES) REAL[rel] = await import(pathToFileURL(join(APP_ROOT, rel)).href);
const aaClient = await import(pathToFileURL(join(APP_ROOT, 'src/wallet/aa-client.ts')).href);

const FIXED_NOW = 2_000_000_000_000;
Date.now = () => FIXED_NOW;

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

const THROWN = Symbol('thrown synchronously');
const REJECTED = Symbol('rejected');
/** The kinds of answer every read is given, besides its own valid answer and its object kinds. */
const COMMON_KINDS = [
  ['null', null],
  ['missing (undefined)', undefined],
  ['number 5', 5],
  ['number 1.5', 1.5],
  ['boolean true', true],
  ['empty object', {}],
  ['empty array', []],
  ['string not hex', 'not hex'],
  ['string decimal 12', '12'],
  ['empty string', ''],
  ['bare 0x', '0x'],
  ['0x with spaces', ' 0x10 '],
  ['upper-case 0X10', '0X10'],
  ['odd hex 0x123', '0x123'],
  ['transport rejects', REJECTED],
  ['transport throws synchronously', THROWN],
];

function produce(answer, label) {
  if (answer === THROWN) throw new Error(`stand-in transport threw (${label})`);
  if (answer === REJECTED) return Promise.reject(new Error(`stand-in transport rejected (${label})`));
  return Promise.resolve(typeof answer === 'function' ? answer() : answer);
}

// ---------------------------------------------------------------------------
// Serialisation (stable, no stacks, no paths)
// ---------------------------------------------------------------------------

function ser(v, seen = new Set()) {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'symbol') return v.toString();
  if (typeof v === 'function') return `[function ${v.name || 'anonymous'}]`;
  if (seen.has(v)) return '[circular]';
  seen.add(v);
  try {
    if (v instanceof Error) {
      const own = Object.keys(v).filter((k) => k !== 'stack').sort();
      const extra = own.length ? ' ' + own.map((k) => `${k}=${ser(v[k], seen)}`).join(' ') : '';
      return `${v.constructor?.name}(${v.name}): ${JSON.stringify(v.message)}${extra}`;
    }
    if (v instanceof Uint8Array) return `bytes(0x${Buffer.from(v).toString('hex')})`;
    if (Array.isArray(v)) return `[${v.map((x) => ser(x, seen)).join(',')}]`;
    if (v instanceof Map) return `Map{${[...v.entries()].map(([k, x]) => `${ser(k, seen)}=>${ser(x, seen)}`).join(',')}}`;
    if (v instanceof Set) return `Set{${[...v].map((x) => ser(x, seen)).join(',')}}`;
    if (v instanceof Promise) return '[promise]';
    const name = v.constructor && v.constructor !== Object ? v.constructor.name : '';
    const keys = Object.keys(v).sort();
    return `${name}{${keys.map((k) => `${k}:${ser(v[k], seen)}`).join(',')}}`;
  } finally {
    seen.delete(v);
  }
}

// ---------------------------------------------------------------------------
// Stand-in transports
// ---------------------------------------------------------------------------

const ADDR = (b) => '0x' + b.repeat(20);
const HASH = (b) => '0x' + b.repeat(32);
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');

/** Plain answers for the methods the functions ask around the probed read. */
function plainAnswer(method, chainIdHex) {
  switch (method) {
    case 'eth_chainId': return chainIdHex;
    case 'eth_blockNumber': return '0x100';
    case 'eth_getCode': return '0x6001';
    case 'eth_getBlockByNumber': return { number: '0x100', timestamp: '0x65', hash: HASH('11'), baseFeePerGas: '0x3b9aca00', transactions: [] };
    case 'eth_getTransactionReceipt': return { status: '0x1', blockNumber: '0x64', transactionHash: HASH('22'), logs: [] };
    case 'eth_getTransactionByHash': return { blockNumber: '0x64', hash: HASH('22'), input: '0x', to: ADDR('33'), value: '0x0' };
    case 'eth_getLogs': return [];
    case 'eth_getTransactionCount': return '0x9';
    case 'eth_getBalance': return '0xde0b6b3a7640000';
    case 'eth_maxPriorityFeePerGas': return '0x3b9aca00';
    case 'eth_getUserOperationReceipt': return null;
    case 'eth_getUserOperationByHash': return null;
    default: return undefined;
  }
}

/**
 * A recording transport. `base(method, params)` answers everything; the
 * `nth` request of `target` (counted from 1 on this transport) gets `answer`
 * instead. Every request is logged as `<tag> <method> <params>`.
 */
function recording(log, tag, base, target, nth, answer, label) {
  let seen = 0;
  return (method, params) => {
    log.push(`${tag} ${method} ${ser(params)}`);
    if (method === target) {
      seen += 1;
      if (seen === nth) return produce(answer, label);
    }
    return base(method, params);
  };
}

/** A base transport from plain answers, refusing what it does not know. */
function plainBase(chainIdHex = '0xaa36a7', over = {}) {
  return async (method, params) => {
    if (method in over) return typeof over[method] === 'function' ? over[method](params) : over[method];
    const a = plainAnswer(method, chainIdHex);
    if (a === undefined) throw new Error(`stand-in: no answer for ${method}`);
    return a;
  };
}

const SEPOLIA = 'eip155:11155111';
const CHAIN_ID = 11155111n;
const OWNER_0 = fakes.OWNER_0;
const KERNEL_ACCOUNT_0 = fakes.KERNEL_ACCOUNT_0;

/** A Kernel v3.3 bundle over a stand-in node and bundler (as check-passkeys builds it). */
function kernelBundle(node, bundler, accountType = 'kernel-v3.3') {
  return aaClient.createAaClient({
    nodeUrl: 'https://node.invalid',
    bundlerUrl: 'https://bundler.invalid',
    factory: engine.KERNEL_V3_3.factory,
    chainId: CHAIN_ID,
    accountIndex: 0,
    accountType,
    transportFor: (url) => (url.includes('bundler') ? bundler : node),
  });
}

/** An EIP-7702 bundle (as check-7702 builds it). */
function bundle7702(node, bundler) {
  const cfg = {
    bundlerUrl: 'https://bundler.example', bundlerVerifiedAt: 'x', accountType: 'simple', factory: null,
    factoryImplementation: null, kernelMetaFactory: null, kernelValidator: null, kernelAccountId: null,
    factoryVerifiedAt: null, paymasterUrl: null, paymasterContext: null, paymasterVerifiedAt: null, eip7702Owners: [OWNER_0],
  };
  return aaClient.createAaClientFromConfig(cfg, {
    nodeUrl: 'https://node.example', chainId: CHAIN_ID, accountIndex: 0, ownerAddress: OWNER_0,
    transportFor: (url) => (url === 'https://node.example' ? node : bundler),
  });
}

/** The node of check-7702 (fake7702Node), reduced to what a quote asks. */
function node7702Base() {
  const PINNED = engine.KERNEL_V3_3_7702_DELEGATE;
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  return async (method, params) => {
    if (method === 'eth_chainId') return '0xaa36a7';
    if (method === 'eth_getCode') return same(params[0], PINNED) ? '0x60806040526004361015610013575b' : '0x';
    if (method === 'eth_getBalance') return '0x' + (10n ** 18n).toString(16);
    if (method === 'eth_getTransactionCount') return '0x9';
    if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x3b9aca00' };
    if (method === 'eth_maxPriorityFeePerGas') return '0x3b9aca00';
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, engine.ENTRYPOINT_V07) && data.startsWith(ethers.id('getNonce(address,uint192)').slice(0, 10))) return '0x' + '0'.repeat(63) + '3';
      throw new Error(`stand-in 7702 node: unexpected eth_call to ${to}`);
    }
    throw new Error(`stand-in 7702 node: unexpected method ${method}`);
  };
}

const kernelNodeBase = (opts = {}) => fakes.fakeKernelNode({ chainIdHex: '0xaa36a7', ...opts });

async function outcomeOf(fn) {
  try {
    return `returned ${ser(await fn())}`;
  } catch (e) {
    return `threw ${ser(e)}`;
  }
}

/** A probe over one transport: `make(t, m)` calls the function with transport t and the module m. */
function oneTransport({ base, target, nth = 1, make }) {
  return async (answer, label, m) => {
    const log = [];
    const t = recording(log, 'node', base(), target, nth, answer, label);
    const outcome = await outcomeOf(() => make(t, m));
    return { log, outcome };
  };
}

const RECEIPT_VALID = { status: '0x1', blockNumber: '0x64', transactionHash: HASH('22'), logs: [] };
const TX_VALID = { blockNumber: '0x64', hash: HASH('22'), input: '0x', to: ADDR('33'), value: '0x0' };
const BLOCK_VALID = { number: '0x100', timestamp: '0x65', hash: HASH('11'), baseFeePerGas: '0x3b9aca00', transactions: [] };

// Object kinds for the reads whose answer is an object.
const receiptKinds = [
  ['receipt without blockNumber', { status: '0x1', logs: [] }],
  ['receipt with blockNumber null', { status: '0x1', blockNumber: null, logs: [] }],
  ['receipt with decimal blockNumber', { status: '0x1', blockNumber: '100', logs: [] }],
  ['receipt with numeric blockNumber', { status: '0x1', blockNumber: 100, logs: [] }],
  ['receipt without logs', { status: '0x1', blockNumber: '0x64' }],
  ['receipt with logs not an array', { status: '0x1', blockNumber: '0x64', logs: 'x' }],
  ['receipt with status 0x0', { status: '0x0', blockNumber: '0x64', logs: [] }],
  ['receipt with status 1 (number)', { status: 1, blockNumber: '0x64', logs: [] }],
  ['receipt without status', { blockNumber: '0x64', logs: [] }],
];
const txKinds = [
  ['transaction without blockNumber', { hash: HASH('22'), input: '0x', to: ADDR('33'), value: '0x0' }],
  ['transaction with blockNumber null', { blockNumber: null, input: '0x', to: ADDR('33'), value: '0x0' }],
  ['transaction with decimal blockNumber', { blockNumber: '100', input: '0x', to: ADDR('33'), value: '0x0' }],
  ['transaction without input', { blockNumber: '0x64', to: ADDR('33'), value: '0x0' }],
  ['transaction with numeric value', { blockNumber: '0x64', input: '0x', to: ADDR('33'), value: 0 }],
  ['transaction without to', { blockNumber: '0x64', input: '0x', value: '0x0' }],
];
const blockKinds = [
  ['block without number', { timestamp: '0x65', hash: HASH('11'), baseFeePerGas: '0x3b9aca00' }],
  ['block without timestamp', { number: '0x100', hash: HASH('11'), baseFeePerGas: '0x3b9aca00' }],
  ['block with numeric number', { number: 256, timestamp: '0x65', hash: HASH('11'), baseFeePerGas: '0x3b9aca00' }],
  ['block with decimal number', { number: '256', timestamp: '101', hash: HASH('11'), baseFeePerGas: '1000000000' }],
  ['block without baseFeePerGas', { number: '0x100', timestamp: '0x65', hash: HASH('11') }],
  ['block with baseFeePerGas 0x0', { number: '0x100', timestamp: '0x65', hash: HASH('11'), baseFeePerGas: '0x0' }],
  ['block with numeric baseFeePerGas', { number: '0x100', timestamp: '0x65', hash: HASH('11'), baseFeePerGas: 7 }],
  ['block without hash', { number: '0x100', timestamp: '0x65', baseFeePerGas: '0x3b9aca00' }],
];

/** A NameRenewed log of the pinned registrar (IETHRenewer.NameRenewed; tokenId and referrer indexed). */
function renewedLogFor(registrar) {
  return {
    address: registrar,
    topics: [ethers.id(engine.ENS_NAME_RENEWED_EVENT), word(5n), word(0n)],
    data: ethers.AbiCoder.defaultAbiCoder().encode(['string', 'uint64', 'uint64', 'address', 'uint256'], ['qzv7hk2wmt', 2419200n, 1790000000n, ADDR('00'), 1n]),
  };
}

// ---------------------------------------------------------------------------
// Probes: one (or more) per call site. A call site is named by its file, the
// function that encloses the call, the method and its occurrence in that
// function; `via` names the exported function the probe calls, `variant` a
// second probe of the same call site.
// ---------------------------------------------------------------------------

const PROBES = [];
function probe({ file, fn, method, nth = 1, via, variant = '' }, valid, run, extraKinds = []) {
  const rel = `src/wallet/${file}`;
  const site = `${file} ${fn} ${method}#${nth}`;
  const label = `${site} via ${via}${variant ? ` (${variant})` : ''}`;
  PROBES.push({ rel, site, label, valid, run, extraKinds });
}
const R = 'eth_getTransactionReceipt';
const T = 'eth_getTransactionByHash';
const B = 'eth_getBlockByNumber';
const N = 'eth_blockNumber';
const C = 'eth_chainId';
const G = 'eth_getCode';

probe({ file: 'inclusion.ts', fn: 'readTransactionReceipt', method: R, via: 'readTransactionReceipt' }, RECEIPT_VALID,
  oneTransport({ base: () => plainBase(), target: R, make: (t, m) => m.readTransactionReceipt(t, HASH('aa')) }), receiptKinds);
probe({ file: 'inclusion.ts', fn: 'transaction', method: T, via: 'nodeReader().transaction' }, TX_VALID,
  oneTransport({ base: () => plainBase(), target: T, make: (t, m) => m.nodeReader(t).transaction(HASH('aa')) }), txKinds);
probe({ file: 'inheritance.ts', fn: 'checkTakeoverAttempts', method: N, via: 'checkTakeoverAttempts' }, '0x100',
  oneTransport({ base: () => plainBase(), target: N, make: (t, m) => m.checkTakeoverAttempts({ node: t, chain: SEPOLIA, chainId: CHAIN_ID, account: KERNEL_ACCOUNT_0, threshold: 1, store: memoryStore(), now: FIXED_NOW, blocksPerCheck: 2 }) }));

// activity-sentences.ts: the bridge send's transaction
{
  const pool = engine.STARGATE_V2_TESTNET_NATIVE_POOLS.find((d) => d.chainId === 11155111 && d.kind === 'stargate-pool-native');
  const description = { hash: HASH('aa'), userOps: [], call: { kind: 'contract-call', to: pool.address, selector: engine.OFT_SEND_SELECTOR, value: 1000n } };
  // OFT send calldata: SendParam pointer 0x80, dstEid 40232 (OP Sepolia) at word 4, amountLD 900 at word 6.
  const words = Array.from({ length: 12 }, () => 0n);
  words[0] = 0x80n; words[4] = 40232n; words[6] = 900n;
  const validTx = { input: engine.OFT_SEND_SELECTOR + words.map((w) => word(w).slice(2)).join(''), to: pool.address, value: '0x3e8' };
  probe({ file: 'activity-sentences.ts', fn: 'bridgeSendForDescription', method: T, via: 'bridgeSendForDescription' }, validTx,
    oneTransport({ base: () => plainBase(), target: T, make: (t, m) => m.bridgeSendForDescription(t, SEPOLIA, description) }),
    [
      ['transaction without input', { to: pool.address, value: '0x3e8' }],
      ['transaction with another to', { input: validTx.input, to: ADDR('44'), value: '0x3e8' }],
      ['transaction with decimal value 1000', { input: validTx.input, to: pool.address, value: '1000' }],
      ['transaction with numeric value', { input: validTx.input, to: pool.address, value: 1000 }],
      ['transaction with upper-case to', { input: validTx.input, to: pool.address.toUpperCase().replace('0X', '0x'), value: '0x3e8' }],
    ]);
}
// activity-sentences.ts: the ENS renewal's transaction and receipt
{
  const registrar = engine.ENS_V2_SEPOLIA.ethRegistrar;
  const renewInput = '0x' + Buffer.from(engine.encodeEnsRenew('qzv7hk2wmt', 2419200n, ADDR('0d'))).toString('hex');
  const ENS_RENEW_SELECTOR = REAL['src/wallet/activity-sentences.ts'].ENS_RENEW_SELECTOR;
  const direct = { hash: HASH('aa'), userOps: [], call: { kind: 'contract-call', to: registrar, selector: ENS_RENEW_SELECTOR, value: 0n } };
  probe({ file: 'activity-sentences.ts', fn: 'ensRenewalForDescription', method: T, via: 'ensRenewalForDescription' }, { input: renewInput, to: registrar },
    oneTransport({ base: () => plainBase(), target: T, make: (t, m) => m.ensRenewalForDescription(t, SEPOLIA, direct) }),
    [
      ['transaction without input', { to: registrar }],
      ['transaction with another to', { input: renewInput, to: ADDR('44') }],
      ['transaction with numeric input', { input: 5, to: registrar }],
    ]);
  const viaOp = { hash: HASH('aa'), call: { kind: 'contract-call', to: engine.ENTRYPOINT_V07, selector: '0x765e827f', value: 0n },
    userOps: [{ success: true, calls: [{ decoded: { kind: 'contract-call', to: registrar, selector: ENS_RENEW_SELECTOR, value: 0n } }] }] };
  const renewedLog = renewedLogFor(registrar);
  probe({ file: 'activity-sentences.ts', fn: 'ensRenewalForDescription', method: R, via: 'ensRenewalForDescription' }, { logs: [renewedLog] },
    oneTransport({ base: () => plainBase(), target: R, make: (t, m) => m.ensRenewalForDescription(t, SEPOLIA, viaOp) }),
    [
      ['receipt without logs', { status: '0x1' }],
      ['receipt with logs not an array', { logs: 'x' }],
      ['receipt with empty logs', { logs: [] }],
      ['receipt with a malformed log', { logs: [{ address: registrar }] }],
    ]);
}

// aa.ts: the authority's nonce in an EIP-7702 upgrade, at the quote and again before approval
probe({ file: 'aa.ts', fn: 'prepareAaCalls', method: 'eth_getTransactionCount', nth: 1, via: 'prepareAaSend', variant: '7702 upgrade' }, '0x9', async (answer, label, m) => {
  const log = [];
  const node = recording(log, 'node', node7702Base(), 'eth_getTransactionCount', 1, answer, label);
  const bundlerBase = fakes.fakeBundler();
  const bundler = recording(log, 'bundler', bundlerBase, '', 0, null, label);
  const bundle = bundle7702(node, bundler);
  const outcome = await outcomeOf(async () => {
    const q = await m.prepareAaSend(bundle, OWNER_0, ethers.getAddress(ADDR('aa')), 1000n);
    return { sender: q.sender, eip7702: q.eip7702, deployed: q.deployed, auth: bundlerBase.lastEstimated?.eip7702Auth ?? null, nonce: q.nonce };
  });
  return { log, outcome };
});
probe({ file: 'aa.ts', fn: 'prepareAaCalls', method: 'eth_getTransactionCount', nth: 2, via: 'checkAaQuoteBeforeApproval', variant: '7702 upgrade' }, '0x9', async (answer, label, m) => {
  const log = [];
  const bundlerBase = fakes.fakeBundler();
  const node = recording(log, 'node', node7702Base(), 'eth_getTransactionCount', 2, answer, label);
  const bundler = recording(log, 'bundler', bundlerBase, '', 0, null, label);
  const bundle = bundle7702(node, bundler);
  const outcome = await outcomeOf(async () => {
    const q = await m.prepareAaSend(bundle, OWNER_0, ethers.getAddress(ADDR('aa')), 1000n);
    log.push('-- quote made; the check before approval follows');
    const r = await m.checkAaQuoteBeforeApproval(bundler, q);
    return { checked: r ?? null, auth: bundlerBase.lastEstimated?.eip7702Auth ?? null };
  });
  return { log, outcome };
});

// balances.ts: the balance, over the engine's HTTP transport (fetch stood in)
probe({ file: 'balances.ts', fn: 'fetchEvmBalance', method: 'eth_getBalance', via: 'fetchNativeBalance' }, '0xde0b6b3a7640000', async (answer, label, m) => {
  const log = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    log.push(`http ${body.method} ${ser(body.params)}`);
    if (answer === THROWN) throw new Error(`stand-in fetch threw (${label})`);
    if (answer === REJECTED) return new Response('oops', { status: 500 });
    const payload = answer === undefined ? { jsonrpc: '2.0', id: body.id } : { jsonrpc: '2.0', id: body.id, result: answer };
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const outcome = await outcomeOf(() => m.fetchNativeBalance('evm-jsonrpc', 'https://node.invalid', OWNER_0, undefined, 0));
    return { log, outcome };
  } finally {
    globalThis.fetch = realFetch;
  }
});

probe({ file: 'operation-inclusion.ts', fn: 'readOperationInclusion', method: 'eth_getUserOperationReceipt', via: 'readOperationInclusion' }, { success: true, receipt: { transactionHash: HASH('cd') } },
  oneTransport({ base: () => plainBase(), target: 'eth_getUserOperationReceipt', make: (t, m) => m.readOperationInclusion(t, { userOpHash: HASH('ab') }) }),
  [
    ['receipt without receipt', { success: true }],
    ['receipt with success 0x0', { success: '0x0', receipt: { transactionHash: HASH('cd') } }],
    ['receipt with a short transactionHash', { success: true, receipt: { transactionHash: '0x12' } }],
    ['receipt with inner receipt null', { success: false, receipt: null }],
  ]);

probe({ file: 'send-nft.ts', fn: 'readEnsNameTokenState', method: C, via: 'readEnsNameTokenState' }, '0xaa36a7',
  oneTransport({ base: () => plainBase(), target: C, make: (t, m) => m.readEnsNameTokenState(t, 1n) }),
  [['decimal chain id 11155111', '11155111'], ['another chain 0x1', '0x1']]);

// aa-config.ts: the factory's code, then its implementation's
{
  const impl = ADDR('66');
  const factoryNode = () => plainBase('0xaa36a7', {
    eth_call: ([{ data }]) => (data.startsWith(ethers.id('accountImplementation()').slice(0, 10)) ? word(BigInt(impl)) : word(BigInt(engine.ENTRYPOINT_V07))),
  });
  probe({ file: 'aa-config.ts', fn: 'verifyAaFactory', method: G, nth: 1, via: 'verifyAaFactory' }, '0x6001',
    oneTransport({ base: factoryNode, target: G, nth: 1, make: (t, m) => m.verifyAaFactory(t, ADDR('55')) }));
  probe({ file: 'aa-config.ts', fn: 'verifyAaFactory', method: G, nth: 2, via: 'verifyAaFactory' }, '0x6001',
    oneTransport({ base: factoryNode, target: G, nth: 2, make: (t, m) => m.verifyAaFactory(t, ADDR('55')) }));
}

// The account's code before a passkey, guardians or a session key is set up
const deployedKernelNode = () => kernelNodeBase({ deployedAccounts: new Set([KERNEL_ACCOUNT_0]) });
const codeKinds = [['a 7702 designator', '0xef0100' + 'ab'.repeat(20)], ['upper-case 7702 designator', '0xEF0100' + 'AB'.repeat(20)], ['0x0', '0x0'], ['0x00', '0x00']];
for (const [file, fn, call] of [
  ['passkeys.ts', 'resolvePasskeyAccount', (m, b) => m.resolvePasskeyAccount(b, OWNER_0)],
  ['recovery.ts', 'resolveGuardianAccount', (m, b) => m.resolveGuardianAccount(b, OWNER_0)],
  ['sessions.ts', 'resolveSessionAccount', (m, b) => m.resolveSessionAccount(b, OWNER_0)],
]) {
  probe({ file, fn, method: G, via: fn }, '0x6001', async (answer, label, m) => {
    const log = [];
    const node = recording(log, 'node', deployedKernelNode(), G, 1, answer, label);
    const bundler = recording(log, 'bundler', fakes.fakeBundler(), '', 0, null, label);
    const outcome = await outcomeOf(() => call(m, kernelBundle(node, bundler)));
    return { log, outcome };
  }, codeKinds);
}

// send.ts: the rehearsal's base fee
probe({ file: 'send.ts', fn: 'read', method: B, via: 'repriceTokenQuoteAtMinimumFee' }, BLOCK_VALID,
  oneTransport({ base: () => plainBase(), target: B, make: (t, m) => m.repriceTokenQuoteAtMinimumFee('https://node.invalid',
    { chainId: CHAIN_ID, nonce: 3n, gasLimit: 65000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, fee: 130_000_000_000_000n, ethBalance: 10n ** 18n },
    { to: ADDR('77'), value: 0n, data: new Uint8Array([0xa9, 0x05, 0x9c, 0xbb]) }, { transport: t }) }),
  blockKinds);

// handle.ts
probe({ file: 'handle.ts', fn: 'readLatestBlock', method: B, via: 'readLatestBlock' }, BLOCK_VALID,
  oneTransport({ base: () => plainBase(), target: B, make: (t, m) => m.readLatestBlock(t) }), blockKinds);
probe({ file: 'handle.ts', fn: 'readHandleProgress', method: C, via: 'readHandleProgress' }, '0xaa36a7',
  oneTransport({ base: () => plainBase(), target: C, make: (t, m) => m.readHandleProgress(t, { label: 'qzv7hk2wmt', owner: OWNER_0, signer: OWNER_0, chain: SEPOLIA }) }),
  [['decimal chain id 11155111', '11155111'], ['another chain 0x1', '0x1']]);
{
  const registrar = engine.ENS_V2_SEPOLIA.ethRegistrar;
  const renewedLog = renewedLogFor(registrar);
  probe({ file: 'handle.ts', fn: 'readHandleRenewalResult', method: R, via: 'readHandleRenewalResult' }, { status: '0x1', logs: [renewedLog] },
    oneTransport({ base: () => plainBase(), target: R, make: (t, m) => m.readHandleRenewalResult(t, { label: 'qzv7hk2wmt', newExpiry: 1n }, HASH('aa')) }),
    [['receipt without logs', { status: '0x1' }], ['receipt with logs not an array', { logs: 'x' }], ['receipt with a malformed log', { logs: [{ address: registrar }] }]]);
}

// multisig.ts
probe({ file: 'multisig.ts', fn: 'checkMultisigNetwork', method: G, via: 'checkMultisigNetwork' }, '0x6001', async (answer, label, m) => {
  const log = [];
  const node = recording(log, 'node', kernelNodeBase(), G, 1, answer, label);
  return { log, outcome: await outcomeOf(() => m.checkMultisigNetwork(node, SEPOLIA)) };
}, codeKinds);
probe({ file: 'multisig.ts', fn: 'readMultisigOnChain', method: G, via: 'readMultisigOnChain' }, '0x6001',
  oneTransport({ base: () => plainBase(), target: G, make: (t, m) => m.readMultisigOnChain(t, { address: ADDR('88'), deployment: m.MULTISIG_DEPLOYMENT }) }), codeKinds);

// recovery.ts
probe({ file: 'recovery.ts', fn: 'readAtInclusionBlock', method: N, via: 'readAtInclusionBlock' }, '0x100', async (answer, label, m) => {
  const log = [];
  const node = recording(log, 'node', plainBase('0xaa36a7', { eth_call: () => word(7n) }), N, 1, answer, label);
  const outcome = await outcomeOf(() => m.readAtInclusionBlock(node, { receipt: { blockNumber: '0x80' } },
    async (n) => n('eth_call', [{ to: ADDR('99'), data: '0x12345678' }, 'latest']), { timeoutMs: 0, pollMs: 0 }));
  return { log, outcome };
}, [['head below the block 0x7f', '0x7f'], ['decimal head 200', '200'], ['decimal head 100', '100']]);
probe({ file: 'recovery.ts', fn: 'findRecoveryTransaction', method: N, via: 'findRecoveryTransaction' }, '0x100',
  oneTransport({ base: () => plainBase(), target: N, make: (t, m) => m.findRecoveryTransaction(t, KERNEL_ACCOUNT_0, ADDR('12')) }),
  [['decimal head 10000', '10000'], ['head 0x0', '0x0']]);
probe({ file: 'recovery.ts', fn: 'findRecoveryTransaction', method: 'eth_getLogs', via: 'findRecoveryTransaction' }, [{ transactionHash: HASH('ef'), blockNumber: '0x64' }],
  oneTransport({ base: () => plainBase(), target: 'eth_getLogs', make: (t, m) => m.findRecoveryTransaction(t, KERNEL_ACCOUNT_0, ADDR('12')) }),
  [
    ['logs: one without transactionHash', [{ blockNumber: '0x64' }]],
    ['logs: one with a short transactionHash', [{ transactionHash: '0x12', blockNumber: '0x64' }]],
    ['logs: one without blockNumber', [{ transactionHash: HASH('ef') }]],
    ['logs: one with decimal blockNumber', [{ transactionHash: HASH('ef'), blockNumber: '100' }]],
    ['logs: one with numeric blockNumber', [{ transactionHash: HASH('ef'), blockNumber: 100 }]],
    ['logs: two, upper-case hash last', [{ transactionHash: HASH('ef'), blockNumber: '0x64' }, { transactionHash: '0x' + 'AB'.repeat(32), blockNumber: '0x65' }]],
    ['logs: a null entry', [null]],
    ['logs: a string', 'x'],
  ]);
probe({ file: 'recovery.ts', fn: 'searchOwnedKernelAccounts', method: N, via: 'searchOwnedKernelAccounts' }, '0x100',
  oneTransport({ base: () => plainBase(), target: N, make: (t, m) => m.searchOwnedKernelAccounts(t, OWNER_0, 50) }),
  [['decimal head 10000', '10000'], ['head 0x0', '0x0']]);

probe({ file: 'staking.ts', fn: 'planStakingAction', method: C, via: 'planStakingAction' }, '0xaa36a7',
  oneTransport({ base: () => plainBase(), target: C, make: (t, m) => m.planStakingAction(t, SEPOLIA, OWNER_0, { kind: 'stake', protocol: 'lido', receive: 'stETH', amount: 10n ** 16n }, 'ETH') }),
  [['decimal chain id 11155111', '11155111'], ['another chain 0x1', '0x1']]);

// sessions.ts: the install's code read, and the direct revoke's
{
  const NOW = 1_790_000_000;
  const grant = { sessionKey: ADDR('5e'), calls: [{ target: ADDR('7a'), selector: null, valueLimit: 0n }], validAfter: 0, validUntil: NOW + 3600 };
  probe({ file: 'sessions.ts', fn: 'prepareSessionInstall', method: G, via: 'prepareSessionInstall' }, '0x6001', async (answer, label, m) => {
    const log = [];
    const node = recording(log, 'node', deployedKernelNode(), G, 1, answer, label);
    const bundler = recording(log, 'bundler', fakes.fakeBundler(), '', 0, null, label);
    const outcome = await outcomeOf(async () => {
      const r = await m.prepareSessionInstall(kernelBundle(node, bundler), OWNER_0, KERNEL_ACCOUNT_0, grant, { now: NOW });
      return { permissionId: r.install.permissionId };
    });
    return { log, outcome };
  }, codeKinds);
}
probe({ file: 'sessions.ts', fn: 'checkDirectSessionRevoke', method: G, via: 'checkDirectSessionRevoke' }, '0x6001',
  oneTransport({ base: () => plainBase(), target: G, make: (t, m) => m.checkDirectSessionRevoke(
    { owner: OWNER_0, account: KERNEL_ACCOUNT_0, accountKind: 'kernel-v3.3', chain: SEPOLIA },
    { node: t, bundler: null, accountType: 'kernel-v3.3', signer: { address: OWNER_0, watchOnly: false, multisig: false } }) }), codeKinds);

// nfts.ts: the indexer's block, then the head when the node has no such block
probe({ file: 'nfts.ts', fn: 'confirmIndexerChain', method: B, via: 'confirmIndexerChain' }, { hash: HASH('11'), timestamp: '0x65' },
  oneTransport({ base: () => plainBase(), target: B, make: (t, m) => m.confirmIndexerChain({ blockNumber: 256n, blockHash: HASH('11'), blockTimestamp: null }, t, 'Sepolia') }),
  [['block with another hash', { hash: HASH('12'), timestamp: '0x65' }], ['block without hash', { timestamp: '0x65' }], ['block with upper-case hash', { hash: '0x' + '1A'.repeat(32) }]]);
probe({ file: 'nfts.ts', fn: 'confirmIndexerChain', method: N, via: 'confirmIndexerChain' }, '0x100',
  oneTransport({ base: () => plainBase('0xaa36a7', { eth_getBlockByNumber: null }), target: N, make: (t, m) => m.confirmIndexerChain({ blockNumber: 256n, blockHash: HASH('11'), blockTimestamp: null }, t, 'Sepolia') }),
  [['head far below 0x1', '0x1'], ['decimal head 1', '1'], ['decimal head 200', '200']]);

// token-gas.ts: the bundler's chain id (an ERC-7677 token paymaster)
{
  const tokenGas = REAL['src/wallet/token-gas.ts'];
  const candidates = ['eip155:11155111', 'eip155:84532', 'eip155:421614', 'eip155:11155420', 'eip155:80002', 'eip155:1', 'eip155:8453', 'eip155:42161', 'eip155:10'];
  const chain = candidates.find((c) => tokenGas.tokenGasSourceFor(c, { acceptsErc7677: true })?.kind === 'erc7677');
  const chainHex = '0x' + BigInt(chain.split(':')[1]).toString(16);
  probe({ file: 'token-gas.ts', fn: 'checkErc7677TokenGas', method: C, via: 'checkTokenGasPaymaster' }, chainHex, async (answer, label, m) => {
    const log = [];
    const node = recording(log, 'node', plainBase(chainHex), '', 0, null, label);
    const bundler = recording(log, 'bundler', plainBase(chainHex), C, 1, answer, label);
    const outcome = await outcomeOf(() => m.checkTokenGasPaymaster('https://node.invalid', chain, {
      acceptsErc7677: true, bundlerUrl: 'https://bundler.invalid', force: true, now: () => FIXED_NOW,
      transportFor: (url) => (url.includes('bundler') ? bundler : node),
    }));
    return { log, outcome };
  }, [['decimal chain id', String(BigInt(chain.split(':')[1]))], ['another chain 0x1', '0x1']]);
}

// bridge.ts: the source receipt, and the block header (the latest, and a numbered block)
probe({ file: 'bridge.ts', fn: 'sourceReceiptReader', method: R, via: 'sourceReceiptReader' }, RECEIPT_VALID, async (answer, label, m) => {
  const log = [];
  const t = recording(log, 'node', plainBase(), R, 1, answer, label);
  const outcome = await outcomeOf(() => m.sourceReceiptReader({ transportFor: () => t })({ chainId: 11155111, txHash: HASH('aa') }));
  return { log, outcome };
}, receiptKinds);
probe({ file: 'bridge.ts', fn: 'blockHeaderReader', method: B, via: 'blockHeaderReader', variant: 'latest' }, BLOCK_VALID, async (answer, label, m) => {
  const log = [];
  const t = recording(log, 'node', plainBase(), B, 1, answer, label);
  const outcome = await outcomeOf(() => m.blockHeaderReader({ transportFor: () => t })({ chainId: 11155111, block: 'latest' }));
  return { log, outcome };
}, blockKinds);
{
  // The reader keeps a numbered block's timestamp by chain and number, so
  // each answer is asked for on a chain of its own: no answer is served from
  // what an earlier one left behind. The module of a mutant starts empty.
  let chainOfRun = 900_000;
  const BLOCK_1234 = { number: '0x1234', timestamp: '0x65', hash: HASH('11') };
  probe({ file: 'bridge.ts', fn: 'blockHeaderReader', method: B, via: 'blockHeaderReader', variant: 'block 0x1234' }, BLOCK_1234, async (answer, label, m) => {
    const log = [];
    chainOfRun += 1;
    const t = recording(log, 'node', plainBase(), B, 1, answer, label);
    const outcome = await outcomeOf(() => m.blockHeaderReader({ transportFor: () => t })({ chainId: chainOfRun, block: 0x1234n }));
    return { log, outcome };
  }, [
    ['block with another number 0x1235', { number: '0x1235', timestamp: '0x65' }],
    ['block without timestamp', { number: '0x1234' }],
    ['block with decimal number', { number: '4660', timestamp: '0x65' }],
  ]);
}

// ---------------------------------------------------------------------------
// Running the probes
// ---------------------------------------------------------------------------

/** The rows of one probe, built with the module `m` of its file. */
async function rowsOf(p, m) {
  const kinds = [['valid', p.valid], ...COMMON_KINDS, ...p.extraKinds];
  const rows = [];
  let reached = false;
  for (const [kind, answer] of kinds) {
    const { log, outcome } = await p.run(answer, kind, m);
    rows.push([p.label, kind, log.join(' | '), outcome].join('\t'));
    if (kind === 'valid') reached = log.length > 0;
  }
  return { rows, reached };
}

/** The call sites of the typed reads in src/: `file fn method#nth`, from the source. */
function callSites() {
  const READS = new Map(Object.entries({
    ethBlockNumber: N, ethChainId: C, ethGetTransactionCount: 'eth_getTransactionCount', ethGetBalance: 'eth_getBalance', ethGetCode: G,
    ethGetBlockByNumber: B, ethGetTransactionReceipt: R, ethGetTransactionByHash: T, ethGetUserOperationReceipt: 'eth_getUserOperationReceipt', ethGetLogs: 'eth_getLogs',
  }));
  const enclosing = (n) => {
    for (let p = n.parent; p; p = p.parent) {
      if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText();
      if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && p.parent && (ts.isVariableDeclaration(p.parent) || ts.isPropertyAssignment(p.parent))) return p.parent.name.getText();
    }
    return '(top level)';
  };
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && relative(APP_ROOT, p) !== NODE_READS_REL) {
        const sf = ts.createSourceFile(p, readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true, e.name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
        const counts = new Map();
        const visit = (n) => {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && READS.has(n.expression.text)) {
            const method = READS.get(n.expression.text);
            const key = `${relative(join(APP_ROOT, 'src/wallet'), p)} ${enclosing(n)} ${method}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
            out.push(`${key}#${counts.get(key)}`);
          }
          ts.forEachChild(n, visit);
        };
        visit(sf);
      }
    }
  };
  walk(join(APP_ROOT, 'src'));
  return out.sort();
}

// ---------------------------------------------------------------------------
console.log('check-node-read-sites: 1 and 2. every call site has its probe, and each probe reaches its read');
// ---------------------------------------------------------------------------
const sites = callSites();
const probed = [...new Set(PROBES.map((p) => p.site))].sort();
const missing = sites.filter((s) => !probed.includes(s));
const extra = probed.filter((s) => !sites.includes(s));
check(`the ${sites.length} call sites of the typed reads in src/ are exactly the ${probed.length} probed here`, missing.length === 0 && extra.length === 0,
  `${missing.length ? `not probed: ${missing.join('; ')}` : ''}${missing.length && extra.length ? ' — ' : ''}${extra.length ? `probed but not found: ${extra.join('; ')}` : ''}`);
const labels = PROBES.map((p) => p.label);
check('no two probes have the same label', new Set(labels).size === labels.length);

const NOW_ROWS = new Map();
const unreached = [];
for (const p of PROBES) {
  const { rows, reached } = await rowsOf(p, REAL[p.rel]);
  NOW_ROWS.set(p.label, rows);
  if (!reached) unreached.push(p.label);
}
check('each probe sends a request with the valid answer (it reaches the function that makes the read)', unreached.length === 0, unreached.join('; '));

const tableText = [...NOW_ROWS.values()].flat().join('\n') + '\n';
if (RECORD) {
  if (failed > 0) {
    console.error('\ncheck-node-read-sites: --record refused: the checks above must pass first (call sites and probes matched, every probe reaching its read).');
    process.exit(1);
  }
  writeFileSync(FIXTURE, tableText);
  console.log(`\ncheck-node-read-sites: recorded ${PROBES.length} probes, ${tableText.split('\n').length - 1} rows, sha256 ${createHash('sha256').update(tableText).digest('hex')} into scripts/fixtures/node-read-sites.tsv`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-node-read-sites: 3. each call site sends the recorded requests and does the recorded thing with each kind of answer');
// ---------------------------------------------------------------------------
const RECORDED = new Map();
for (const line of readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean)) {
  const label = line.split('\t')[0];
  if (!RECORDED.has(label)) RECORDED.set(label, []);
  RECORDED.get(label).push(line);
}
check('the recorded table holds exactly the probes of this suite', JSON.stringify([...RECORDED.keys()].sort()) === JSON.stringify([...labels].sort()),
  `recorded only: ${[...RECORDED.keys()].filter((l) => !labels.includes(l)).join('; ') || 'none'}; probed only: ${labels.filter((l) => !RECORDED.has(l)).join('; ') || 'none'}`);

/** The kinds of answer whose row differs from the recorded one, as text. */
function differences(label, rows) {
  const recorded = RECORDED.get(label) ?? [];
  const out = [];
  for (let i = 0; i < Math.max(rows.length, recorded.length); i++) {
    if (rows[i] === recorded[i]) continue;
    const kind = (rows[i] ?? recorded[i]).split('\t')[1];
    out.push(`${kind}: now ${JSON.stringify((rows[i] ?? 'no row').split('\t').slice(2).join(' => ').slice(0, 300))}, recorded ${JSON.stringify((recorded[i] ?? 'no row').split('\t').slice(2).join(' => ').slice(0, 300))}`);
  }
  return out;
}
const checkName = (label) => `${label}: the recorded requests and outcome for each of its ${(RECORDED.get(label) ?? []).length} kinds of answer`;
for (const [label, rows] of NOW_ROWS) {
  const d = differences(label, rows);
  check(checkName(label), d.length === 0, `${d.length} differ: ${d.slice(0, 3).join(' | ')}`);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-node-read-sites: 4. planted mutations of the call sites, each caught by the named check of its call site');
// ---------------------------------------------------------------------------
// [label, file, [[anchor, replacement], ...], the label of the probe that must catch it]
const W = (f) => `src/wallet/${f}`;
const SITE_MUTATIONS = [
  ['M1 sessions.ts the install reads the account code at pending (another block tag)', W('sessions.ts'),
    [["  const code = await ethGetCode(bundle.node, account, 'latest');\n  if (!code || code === '0x' || code === '0x0') throw new Error(SESSION_UNDEPLOYED_REFUSAL);",
      "  const code = await ethGetCode(bundle.node, account, 'pending');\n  if (!code || code === '0x' || code === '0x0') throw new Error(SESSION_UNDEPLOYED_REFUSAL);"]],
    'sessions.ts prepareSessionInstall eth_getCode#1 via prepareSessionInstall'],
  ['M2 sessions.ts the direct revoke reads the code at pending (another block tag)', W('sessions.ts'),
    [["const code: unknown = await ethGetCode(checks.node, record.account, 'latest');", "const code: unknown = await ethGetCode(checks.node, record.account, 'pending');"]],
    'sessions.ts checkDirectSessionRevoke eth_getCode#1 via checkDirectSessionRevoke'],
  ['M3 recovery.ts the guardian account\'s code read at pending (another block tag)', W('recovery.ts'),
    [["  const code = await ethGetCode(bundle.node, account, 'latest');\n  if (!code || code === '0x' || code === '0x0') return { ok: false, reason: GUARDIAN_UNDEPLOYED_REFUSAL };",
      "  const code = await ethGetCode(bundle.node, account, 'pending');\n  if (!code || code === '0x' || code === '0x0') return { ok: false, reason: GUARDIAN_UNDEPLOYED_REFUSAL };"]],
    'recovery.ts resolveGuardianAccount eth_getCode#1 via resolveGuardianAccount'],
  ['M4 multisig.ts the validator\'s code read at pending (another block tag)', W('multisig.ts'),
    [["ethGetCode(node, MULTISIG_DEPLOYMENT.weightedValidator, 'latest');", "ethGetCode(node, MULTISIG_DEPLOYMENT.weightedValidator, 'pending');"]],
    'multisig.ts checkMultisigNetwork eth_getCode#1 via checkMultisigNetwork'],
  ['M5 multisig.ts the account\'s code read at earliest (another block tag)', W('multisig.ts'),
    [["const code = await ethGetCode(node, record.address, 'latest');", "const code = await ethGetCode(node, record.address, 'earliest');"]],
    'multisig.ts readMultisigOnChain eth_getCode#1 via readMultisigOnChain'],
  ['M6 send.ts the base fee read from the pending block (another block tag)', W('send.ts'),
    [["ethGetBlockByNumber<{ baseFeePerGas?: string }>(transport, 'latest', false);", "ethGetBlockByNumber<{ baseFeePerGas?: string }>(transport, 'pending', false);"]],
    'send.ts read eth_getBlockByNumber#1 via repriceTokenQuoteAtMinimumFee'],
  ['M7 passkeys.ts the account\'s code read at pending (another block tag)', W('passkeys.ts'),
    [["const code = await ethGetCode(bundle.node, account, 'latest');", "const code = await ethGetCode(bundle.node, account, 'pending');"]],
    'passkeys.ts resolvePasskeyAccount eth_getCode#1 via resolvePasskeyAccount'],
  ['M8 bridge.ts the block header always asked at latest (another block tag)', W('bridge.ts'),
    [['(readers.transportFor(chainId), tag, false);', "(readers.transportFor(chainId), 'latest', false);"]],
    'bridge.ts blockHeaderReader eth_getBlockByNumber#1 via blockHeaderReader (block 0x1234)'],
  ['M9 staking.ts the node\'s chain id taken as one more', W('staking.ts'),
    [['const chainId = await ethChainId(node);', 'const chainId = (await ethChainId(node)) + 1n;']],
    'staking.ts planStakingAction eth_chainId#1 via planStakingAction'],
  ['M10 bridge.ts the timestamp read from the number field (a field read from the wrong place)', W('bridge.ts'),
    [['timestamp: BigInt(answer.timestamp as string) };', 'timestamp: BigInt(answer.number as string) };']],
    'bridge.ts blockHeaderReader eth_getBlockByNumber#1 via blockHeaderReader (latest)'],
  ['M11 operation-inclusion.ts a failed receipt read let through as no receipt', W('operation-inclusion.ts'),
    [['const receipt = await ethGetUserOperationReceipt(bundler, record.userOpHash);', 'const receipt = await ethGetUserOperationReceipt(bundler, record.userOpHash).catch(() => null);']],
    'operation-inclusion.ts readOperationInclusion eth_getUserOperationReceipt#1 via readOperationInclusion'],
  ['M12 inclusion.ts no answer (undefined) no longer read as no receipt', W('inclusion.ts'),
    [['if (r === null || r === undefined) return null;', 'if (r === null) return null;']],
    'inclusion.ts readTransactionReceipt eth_getTransactionReceipt#1 via readTransactionReceipt'],
  ['M13 activity-sentences.ts the bridge send\'s transaction asked as its receipt (another method)', W('activity-sentences.ts'),
    [['const tx = await ethGetTransactionByHash<{ input?: unknown; to?: unknown; value?: unknown }>(transport, description.hash);',
      'const tx = await ethGetTransactionReceipt<{ input?: unknown; to?: unknown; value?: unknown }>(transport, description.hash);']],
    'activity-sentences.ts bridgeSendForDescription eth_getTransactionByHash#1 via bridgeSendForDescription'],
  ['M14 token-gas.ts the bundler\'s chain id asked of the node (the read sent to the wrong endpoint)', W('token-gas.ts'),
    [['const bundlerChain = await ethChainId(bundler);', 'const bundlerChain = await ethChainId(node);']],
    'token-gas.ts checkErc7677TokenGas eth_chainId#1 via checkTokenGasPaymaster'],
  ['M15 inheritance.ts the head read one block short', W('inheritance.ts'),
    [['const head = await ethBlockNumber(args.node);', 'const head = (await ethBlockNumber(args.node)) - 1n;']],
    'inheritance.ts checkTakeoverAttempts eth_blockNumber#1 via checkTakeoverAttempts'],
];
/** The checks of `rel`'s probes that the module `m` breaks. */
async function brokenBy(rel, m) {
  const broken = [];
  for (const p of PROBES.filter((x) => x.rel === rel)) {
    const { rows } = await rowsOf(p, m);
    if (differences(p.label, rows).length > 0) broken.push(checkName(p.label));
  }
  return broken;
}
// A control for each mutated file: an unchanged copy, loaded the way a
// mutant is, answers every probe of its file as recorded. A mutant is then
// caught by what it changed, not by being loaded apart from the other modules.
for (const rel of [...new Set(SITE_MUTATIONS.map(([, r]) => r))]) {
  const firstLine = readFileSync(join(APP_ROOT, rel), 'utf8').split('\n')[0];
  let broken;
  try {
    broken = await brokenBy(rel, await mutants.mutate(rel, [[firstLine, firstLine]]));
  } catch (e) {
    broken = [`the copy could not be loaded: ${e instanceof Error ? e.message : String(e)}`];
  }
  check(`control: an unchanged copy of ${rel}, loaded as a mutant is, answers every probe of its file as recorded`, broken.length === 0, broken.join(' | '));
}
for (const [label, rel, pairs, expected] of SITE_MUTATIONS) {
  const text = readFileSync(join(APP_ROOT, rel), 'utf8');
  const counts = pairs.map(([from]) => text.split(from).length - 1);
  const target = PROBES.find((p) => p.label === expected);
  if (!target || counts.some((n) => n !== 1)) {
    check(`${label}: its anchor is found exactly once and its call site is probed`, false, `anchor found ${counts.join(', ')} times; probe ${target ? 'found' : 'missing'}`);
    continue;
  }
  let m;
  try {
    m = await mutants.mutate(rel, pairs);
  } catch (e) {
    check(`${label}: caught`, false, `the mutant could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  const broken = await brokenBy(rel, m);
  check(`${label}: caught by "${checkName(expected)}"`, broken.includes(checkName(expected)), `broken: ${broken.join(' | ') || 'none'}`);
}

console.log('');
console.log(`check-node-read-sites: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
