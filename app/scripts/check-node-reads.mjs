// Entirely OFFLINE: the typed reads of a node's answers
// (src/wallet/node-reads.ts), one per JSON-RPC method the wallet modules ask
// directly, against stand-in transports.
//
//   1. each read sends exactly one request, with its method and its params
//      in order, to the transport it is given;
//   2. the quantity reads (eth_blockNumber, eth_chainId,
//      eth_getTransactionCount, eth_getBalance) answer BigInt(answer) for
//      every kind of answer: the same value, or an error of the same class
//      with the same message (a decimal string is read as decimal, null
//      throws "Cannot convert null to a BigInt"); a failed request rejects
//      them with the transport's own error;
//   3. the other reads hand the answer on unchanged (the very object the
//      transport answered, null and undefined included), and a transport
//      that throws synchronously throws out of them synchronously;
//   4. no wallet module asks one of these ten methods with a hand-cast
//      `(await transport('<method>', …)) as …` any more;
//   5. planted mutations of node-reads.ts, each caught by a named check;
//   6. eight call sites, each with a rule of its own: the request it sends
//      and what it does with an answer, with planted mutations of those
//      sites.
//
// Every call site of the ten reads, these eight included, is held against a
// recorded table by check-node-read-sites.mjs: the requests it sends and its
// outcome for each kind of answer. The table's rows, but for one probe added
// afterwards (the bridge's header read at a block of its own), are the rows
// taken on the tree before the reads moved into node-reads.ts, which were
// equal after the move.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-node-reads.mjs

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { check, failed, mutantLoader, passed } from './harness.mjs';
import * as reads from '../src/wallet/node-reads.ts';

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NODE_READS_REL = 'src/wallet/node-reads.ts';
const mutants = mutantLoader({ root: APP_ROOT, tag: 'node-reads' });

const ADDRESS = '0x' + '12'.repeat(20);
const HASH = '0x' + 'ab'.repeat(32);
const THROWN = Symbol('the transport throws synchronously');
const REJECTED = Symbol('the transport rejects');

/**
 * A stand-in transport that records each request as `method params-as-JSON`
 * and answers `answer` (THROWN: throws synchronously; REJECTED: a rejected
 * promise). `errors` keeps the error it threw or rejected with.
 */
function standIn(answer) {
  const requests = [];
  const errors = [];
  const transport = (method, params) => {
    requests.push(`${method} ${JSON.stringify(params)}`);
    if (answer === THROWN) {
      const e = new Error('stand-in transport threw');
      errors.push(e);
      throw e;
    }
    if (answer === REJECTED) {
      const e = new Error('stand-in transport rejected');
      errors.push(e);
      return Promise.reject(e);
    }
    return Promise.resolve(answer);
  };
  return { transport, requests, errors };
}

/** The outcome of an async call as text: the value, or the error's class and message. */
async function outcome(fn) {
  try {
    const v = await fn();
    return `value ${typeof v} ${typeof v === 'bigint' ? `${v}n` : JSON.stringify(v)}`;
  } catch (e) {
    return `error ${e?.constructor?.name}: ${e?.message}`;
  }
}

/** What BigInt itself does with `answer`, as outcome() writes it. */
function bigintOutcome(answer) {
  try {
    return `value bigint ${BigInt(answer)}n`;
  } catch (e) {
    return `error ${e.constructor.name}: ${e.message}`;
  }
}

/** The kinds of answer every read is given. */
const ANSWERS = [
  ['a hex quantity 0x10', '0x10'],
  ['a decimal string 12', '12'],
  ['an empty string', ''],
  ['bare 0x', '0x'],
  ['0x with spaces', ' 0x10 '],
  ['an upper-case 0X10', '0X10'],
  ['a string that is not a number', 'not hex'],
  ['null', null],
  ['no answer (undefined)', undefined],
  ['the number 5', 5],
  ['the number 1.5', 1.5],
  ['true', true],
  ['an empty object', {}],
  ['an empty array', []],
  ['an array holding 0x2', ['0x2']],
  ['an object with fields', { number: '0x1', logs: [] }],
];

/** The ten reads: how each is called, and the request it must send. */
const QUANTITY_READS = [
  ['ethBlockNumber', (m, t) => m.ethBlockNumber(t), 'eth_blockNumber []'],
  ['ethChainId', (m, t) => m.ethChainId(t), 'eth_chainId []'],
  ['ethGetTransactionCount', (m, t) => m.ethGetTransactionCount(t, ADDRESS, 'pending'), `eth_getTransactionCount ["${ADDRESS}","pending"]`],
  ['ethGetBalance', (m, t) => m.ethGetBalance(t, ADDRESS, 'latest'), `eth_getBalance ["${ADDRESS}","latest"]`],
];
const PASS_THROUGH_READS = [
  ['ethGetCode', (m, t) => m.ethGetCode(t, ADDRESS, 'latest'), `eth_getCode ["${ADDRESS}","latest"]`],
  ['ethGetBlockByNumber', (m, t) => m.ethGetBlockByNumber(t, '0x100', false), 'eth_getBlockByNumber ["0x100",false]'],
  ['ethGetTransactionReceipt', (m, t) => m.ethGetTransactionReceipt(t, HASH), `eth_getTransactionReceipt ["${HASH}"]`],
  ['ethGetTransactionByHash', (m, t) => m.ethGetTransactionByHash(t, HASH), `eth_getTransactionByHash ["${HASH}"]`],
  ['ethGetUserOperationReceipt', (m, t) => m.ethGetUserOperationReceipt(t, HASH), `eth_getUserOperationReceipt ["${HASH}"]`],
  ['ethGetLogs', (m, t) => m.ethGetLogs(t, { address: ADDRESS, fromBlock: '0x1', toBlock: '0x2' }), `eth_getLogs [{"address":"${ADDRESS}","fromBlock":"0x1","toBlock":"0x2"}]`],
];

// ---------------------------------------------------------------------------
// The rules, each a named check that a module (the real one, or a mutant)
// either keeps or breaks.
// ---------------------------------------------------------------------------

const RULES = [];
const rule = (name, holds) => RULES.push({ name, holds });

for (const [name, call, request] of [...QUANTITY_READS, ...PASS_THROUGH_READS]) {
  rule(`${name}: one request, ${request}`, async (m) => {
    for (const [, answer] of ANSWERS) {
      const s = standIn(answer);
      await outcome(() => call(m, s.transport));
      if (s.requests.length !== 1 || s.requests[0] !== request) return false;
    }
    return true;
  });
}

for (const [name, call] of QUANTITY_READS) {
  rule(`${name}: BigInt(answer) for every kind of answer (a decimal string read as decimal; null, undefined, an object and a fraction refused with BigInt's own error)`, async (m) => {
    for (const [, answer] of ANSWERS) {
      const s = standIn(answer);
      if ((await outcome(() => call(m, s.transport))) !== bigintOutcome(answer)) return false;
    }
    return true;
  });
  rule(`${name}: a failed request rejects it with the transport's own error (rejected, or thrown synchronously)`, async (m) => {
    for (const kind of [REJECTED, THROWN]) {
      const s = standIn(kind);
      let caught = null;
      try {
        await call(m, s.transport);
      } catch (e) {
        caught = e;
      }
      if (caught === null || caught !== s.errors[0]) return false;
    }
    return true;
  });
}

for (const [name, call] of PASS_THROUGH_READS) {
  rule(`${name}: the answer handed on unchanged (the same object; null and undefined too)`, async (m) => {
    for (const [, answer] of ANSWERS) {
      const s = standIn(answer);
      if ((await call(m, s.transport)) !== answer) return false;
    }
    return true;
  });
  rule(`${name}: a rejected request rejects it with the transport's own error; a synchronous throw comes out synchronously`, async (m) => {
    const rejected = standIn(REJECTED);
    let caught = null;
    try {
      await call(m, rejected.transport);
    } catch (e) {
      caught = e;
    }
    if (caught === null || caught !== rejected.errors[0]) return false;
    const thrown = standIn(THROWN);
    let sync = null;
    try {
      const p = call(m, thrown.transport);
      // A promise came back instead of a synchronous throw.
      if (p && typeof p.then === 'function') p.catch(() => {});
    } catch (e) {
      sync = e;
    }
    return sync !== null && sync === thrown.errors[0];
  });
}

/** Names of the rules that `m` breaks. */
async function brokenRules(m) {
  const broken = [];
  for (const r of RULES) {
    let ok;
    try {
      ok = await r.holds(m);
    } catch {
      ok = false;
    }
    if (!ok) broken.push(r.name);
  }
  return broken;
}

// ---------------------------------------------------------------------------
console.log('check-node-reads: 1 to 3. the reads, against every kind of answer');
// ---------------------------------------------------------------------------
check('node-reads.ts exports the ten reads and nothing else that runs', JSON.stringify(Object.keys(reads).sort()) === JSON.stringify([...QUANTITY_READS, ...PASS_THROUGH_READS].map(([n]) => n).sort()), Object.keys(reads).sort().join(', '));
for (const r of RULES) check(r.name, await r.holds(reads));

// ---------------------------------------------------------------------------
console.log('\ncheck-node-reads: 4. no hand-cast read of these methods left in the wallet modules');
// ---------------------------------------------------------------------------
{
  const METHODS = new Set([...QUANTITY_READS, ...PASS_THROUGH_READS].map(([, , request]) => request.split(' ')[0]));
  const found = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && relative(APP_ROOT, p) !== NODE_READS_REL) {
        const sf = ts.createSourceFile(p, readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true, e.name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
        const visit = (n) => {
          if (ts.isAsExpression(n)) {
            let x = n.expression;
            while (ts.isParenthesizedExpression(x)) x = x.expression;
            if (ts.isAwaitExpression(x) && ts.isCallExpression(x.expression)) {
              const first = x.expression.arguments[0];
              if (first && ts.isStringLiteral(first) && METHODS.has(first.text)) {
                found.push(`${relative(APP_ROOT, p)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${first.text}`);
              }
            }
          }
          ts.forEachChild(n, visit);
        };
        visit(sf);
      }
    }
  };
  walk(join(APP_ROOT, 'src'));
  check(`no \`(await transport('<method>', …)) as …\` of the ten methods outside ${NODE_READS_REL}`, found.length === 0, found.join('; '));
}

// ---------------------------------------------------------------------------
console.log('\ncheck-node-reads: 5. planted mutations of node-reads.ts, each caught by a named check');
// ---------------------------------------------------------------------------
const R = (prefix) => {
  const r = RULES.find((x) => x.name.startsWith(prefix));
  if (!r) throw new Error(`no rule starts with ${prefix}`);
  return r.name;
};
const MUTATIONS = [
  ['N1 eth_blockNumber sent with a parameter', [["transport('eth_blockNumber', [])", "transport('eth_blockNumber', ['latest'])"]], R('ethBlockNumber: one request')],
  ['N2 eth_getCode sent at another block tag', [["transport('eth_getCode', [address, block])", "transport('eth_getCode', [address, 'pending'])"]], R('ethGetCode: one request')],
  ['N3 eth_getTransactionCount with its params swapped', [["transport('eth_getTransactionCount', [address, block])", "transport('eth_getTransactionCount', [block, address])"]], R('ethGetTransactionCount: one request')],
  ['N4 the balance made from a decimal reading of the hex digits', [["return BigInt((await transport('eth_getBalance', [address, block])) as string);", "return BigInt(String(await transport('eth_getBalance', [address, block])).replace(/^0x/i, ''));"]], R('ethGetBalance: BigInt(answer)')],
  ['N5 a null chain id let through as 0', [["return BigInt((await transport('eth_chainId', [])) as string);", "return BigInt(((await transport('eth_chainId', [])) ?? '0x0') as string);"]], R('ethChainId: BigInt(answer)')],
  ['N6 a null receipt refused where it is handed on today', [["return transport('eth_getTransactionReceipt', [hash]) as Promise<Unchecked<T | null>>;", "return transport('eth_getTransactionReceipt', [hash]).then((r) => { if (r === null) throw new Error('no receipt'); return r; }) as Promise<Unchecked<T | null>>;"]], R('ethGetTransactionReceipt: the answer handed on unchanged')],
  ['N7 a missing code answer replaced by 0x', [["return transport('eth_getCode', [address, block]) as Promise<Unchecked<string>>;", "return transport('eth_getCode', [address, block]).then((c) => c ?? '0x') as Promise<Unchecked<string>>;"]], R('ethGetCode: the answer handed on unchanged')],
  ['N8 eth_getBlockByNumber always asks for full transactions', [["transport('eth_getBlockByNumber', [block, fullTransactions])", "transport('eth_getBlockByNumber', [block, true])"]], R('ethGetBlockByNumber: one request')],
  ['N9 eth_getLogs sent with a block tag after the filter', [["transport('eth_getLogs', [filter])", "transport('eth_getLogs', [filter, 'latest'])"]], R('ethGetLogs: one request')],
  ['N10 the operation receipt asked as eth_getUserOperationByHash', [["bundler('eth_getUserOperationReceipt', [userOpHash])", "bundler('eth_getUserOperationByHash', [userOpHash])"]], R('ethGetUserOperationReceipt: one request')],
  ['N11 eth_getTransactionByHash made async (a synchronous throw becomes a rejection)', [['export function ethGetTransactionByHash<', 'export async function ethGetTransactionByHash<']], R('ethGetTransactionByHash: a rejected request')],
  ['N12 the block number read through Number (null read as 0, a string that is not a number refused with another error)', [["return BigInt((await transport('eth_blockNumber', [])) as string);", "return BigInt(Number((await transport('eth_blockNumber', [])) as string));"]], R('ethBlockNumber: BigInt(answer)')],
  ['N13 a failed nonce read answered as 0', [["return BigInt((await transport('eth_getTransactionCount', [address, block])) as string);", "return BigInt((await Promise.resolve().then(() => transport('eth_getTransactionCount', [address, block])).catch(() => '0x0')) as string);"]], R('ethGetTransactionCount: a failed request')],
];
const NODE_READS_TEXT = readFileSync(join(APP_ROOT, NODE_READS_REL), 'utf8');
for (const [label, pairs, expected] of MUTATIONS) {
  const counts = pairs.map(([from]) => NODE_READS_TEXT.split(from).length - 1);
  if (counts.some((n) => n !== 1)) {
    check(`${label}: its anchor is found exactly once`, false, `found ${counts.join(', ')} times`);
    continue;
  }
  let broken;
  try {
    broken = await brokenRules(await mutants.mutate(NODE_READS_REL, pairs));
  } catch (e) {
    check(`${label}: caught`, false, `the mutant could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  check(`${label}: caught by "${expected}"`, broken.includes(expected), `broken: ${broken.join(' | ') || 'none'}`);
}

// ---------------------------------------------------------------------------
console.log('\ncheck-node-reads: 6. eight call sites, each with a rule of its own: the request it sends, and what it does with an answer');
// ---------------------------------------------------------------------------
// Each rule takes the module of its own file (the real one, or a mutant of
// it) and calls the exported function that makes the read, with stand-in
// transports. These rules were written when the reads moved, for the eight
// sites where a mutation planted then was caught by no suite of the site's
// own module; later mutations showed that other sites have such gaps too.
// Every call site of the ten reads, these eight included, is held against a
// recorded table of its requests and outcomes by check-node-read-sites.mjs;
// the suites of the modules pin some of the sites as well, not all.
const SITE = '0x' + '34'.repeat(20);
const BLOCK = { number: '0x100', timestamp: '0x65', hash: '0x' + '11'.repeat(32), baseFeePerGas: '0x3b9aca00', transactions: [] };

/** A recording transport answering `answers[method]` (a function of the params, a value, or REJECTED); anything else is refused. */
function siteTransport(answers, requests = []) {
  const transport = (method, params) => {
    requests.push(`${method} ${JSON.stringify(params)}`);
    if (!(method in answers)) return Promise.reject(new Error(`stand-in: no answer for ${method}`));
    const a = typeof answers[method] === 'function' ? answers[method](params) : answers[method];
    if (a === REJECTED) return Promise.reject(new Error(`stand-in ${method} rejected`));
    return Promise.resolve(a);
  };
  return { transport, requests };
}

/** The EIP-7702 node of check-7702, reduced to what a quote and its check before approval ask. */
function node7702(requests) {
  const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  return (method, params) => {
    requests.push(`${method} ${JSON.stringify(params)}`);
    if (method === 'eth_chainId') return Promise.resolve('0xaa36a7');
    if (method === 'eth_getCode') return Promise.resolve(same(params[0], engine.KERNEL_V3_3_7702_DELEGATE) ? '0x60806040526004361015610013575b' : '0x');
    if (method === 'eth_getBalance') return Promise.resolve('0x' + (10n ** 18n).toString(16));
    if (method === 'eth_getTransactionCount') return Promise.resolve('0x9');
    if (method === 'eth_getBlockByNumber') return Promise.resolve({ baseFeePerGas: '0x3b9aca00' });
    if (method === 'eth_maxPriorityFeePerGas') return Promise.resolve('0x3b9aca00');
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      if (same(to, engine.ENTRYPOINT_V07) && data.startsWith(ethers.id('getNonce(address,uint192)').slice(0, 10))) return Promise.resolve('0x' + '0'.repeat(63) + '3');
    }
    return Promise.reject(new Error(`stand-in 7702 node: unexpected ${method}`));
  };
}

const SITE_RULES = [];
const siteRule = (file, name, holds) => SITE_RULES.push({ file, name, holds });

siteRule('src/wallet/inclusion.ts', 'inclusion.ts readTransactionReceipt: one request for the hash; no answer (undefined) and null both read as no receipt', async (m) => {
  for (const answer of [undefined, null]) {
    const s = siteTransport({ eth_getTransactionReceipt: answer });
    if ((await m.readTransactionReceipt(s.transport, HASH)) !== null) return false;
    if (s.requests.join(' | ') !== `eth_getTransactionReceipt ["${HASH}"]`) return false;
  }
  return true;
});
siteRule('src/wallet/handle.ts', 'handle.ts readLatestBlock: asks for the latest block without its transactions, and reads its number and timestamp', async (m) => {
  const s = siteTransport({ eth_getBlockByNumber: BLOCK });
  const b = await m.readLatestBlock(s.transport);
  return s.requests.join(' | ') === 'eth_getBlockByNumber ["latest",false]' && b.number === 256n && b.timestamp === 101n;
});
siteRule('src/wallet/balances.ts', "balances.ts fetchNativeBalance: one eth_getBalance of the address at 'latest', read as BigInt", async (m) => {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(`${body.method} ${JSON.stringify(body.params)}`);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: '0xde0b6b3a7640000' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const v = await m.fetchNativeBalance('evm-jsonrpc', 'https://node.invalid', SITE, undefined, 0);
    return v === 10n ** 18n && requests.join(' | ') === `eth_getBalance ["${SITE}","latest"]`;
  } finally {
    globalThis.fetch = realFetch;
  }
});
siteRule('src/wallet/nfts.ts', "nfts.ts confirmIndexerChain: with no block from the node, the head read's failure (rejected, or null) is thrown, never read as a head", async (m) => {
  const validAt = { blockNumber: 256n, blockHash: '0x' + '11'.repeat(32), blockTimestamp: null };
  const rejected = siteTransport({ eth_getBlockByNumber: null, eth_blockNumber: REJECTED });
  const a = await outcome(() => m.confirmIndexerChain(validAt, rejected.transport, 'Sepolia'));
  const nulled = siteTransport({ eth_getBlockByNumber: null, eth_blockNumber: null });
  const b = await outcome(() => m.confirmIndexerChain(validAt, nulled.transport, 'Sepolia'));
  return a === 'error Error: stand-in eth_blockNumber rejected' && b === 'error TypeError: Cannot convert null to a BigInt'
    && rejected.requests.join(' | ') === 'eth_getBlockByNumber ["0x100",false] | eth_blockNumber []';
});
siteRule('src/wallet/recovery.ts', "recovery.ts findRecoveryTransaction: the logs are asked from the head less the lookback up to the head read just before", async (m) => {
  const s = siteTransport({ eth_blockNumber: '0x2400', eth_getLogs: [] });
  const r = await m.findRecoveryTransaction(s.transport, fakes.KERNEL_ACCOUNT_0, SITE, { lookbackBlocks: 0x100 });
  const filter = s.requests[1] ? JSON.parse(s.requests[1].slice('eth_getLogs '.length))[0] : null;
  return r === null && s.requests.length === 2 && s.requests[0] === 'eth_blockNumber []' && filter?.fromBlock === '0x2300' && filter?.toBlock === '0x2400';
});
siteRule('src/wallet/send-nft.ts', "send-nft.ts readEnsNameTokenState: the network is checked by eth_chainId first, and another chain is refused before any other request", async (m) => {
  const s = siteTransport({ eth_chainId: '0x1' });
  const o = await outcome(() => m.readEnsNameTokenState(s.transport, 1n));
  return s.requests.join(' | ') === 'eth_chainId []' && o === 'error Error: The endpoint serves chain 1, not Ethereum Sepolia (11155111).';
});
siteRule('src/wallet/passkeys.ts', "passkeys.ts resolvePasskeyAccount: no code (null, undefined or '') is the refusal for an account not deployed yet", async (m) => {
  for (const code of [null, undefined, '']) {
    const requests = [];
    const base = fakes.fakeKernelNode({ chainIdHex: '0xaa36a7', deployedAccounts: new Set([fakes.KERNEL_ACCOUNT_0]) });
    const node = (method, params) => {
      requests.push(method);
      return method === 'eth_getCode' ? Promise.resolve(code) : base(method, params);
    };
    const bundle = aaClient.createAaClient({
      nodeUrl: 'https://node.invalid', bundlerUrl: 'https://bundler.invalid', factory: engine.KERNEL_V3_3.factory, chainId: 11155111n,
      accountIndex: 0, accountType: 'kernel-v3.3', transportFor: (url) => (url.includes('bundler') ? fakes.fakeBundler() : node),
    });
    const r = await m.resolvePasskeyAccount(bundle, fakes.OWNER_0);
    if (r.ok !== false || r.reason !== m.PASSKEY_UNDEPLOYED_REFUSAL || requests[requests.length - 1] !== 'eth_getCode') return false;
  }
  return true;
});
siteRule('src/wallet/aa.ts', "aa.ts an EIP-7702 upgrade: the quote and the check before approval each read the authority's nonce at 'pending', once", async (m) => {
  const requests = [];
  const node = node7702(requests);
  const bundler = fakes.fakeBundler();
  const cfg = {
    bundlerUrl: 'https://bundler.example', bundlerVerifiedAt: 'x', accountType: 'simple', factory: null,
    factoryImplementation: null, kernelMetaFactory: null, kernelValidator: null, kernelAccountId: null,
    factoryVerifiedAt: null, paymasterUrl: null, paymasterContext: null, paymasterVerifiedAt: null, eip7702Owners: [fakes.OWNER_0],
  };
  const bundle = aaClient.createAaClientFromConfig(cfg, {
    nodeUrl: 'https://node.example', chainId: 11155111n, accountIndex: 0, ownerAddress: fakes.OWNER_0,
    transportFor: (url) => (url === 'https://node.example' ? node : bundler),
  });
  const q = await m.prepareAaSend(bundle, fakes.OWNER_0, '0x' + 'aa'.repeat(20), 1000n);
  const atQuote = requests.filter((r) => r.startsWith('eth_getTransactionCount '));
  await m.checkAaQuoteBeforeApproval(bundler, q);
  const all = requests.filter((r) => r.startsWith('eth_getTransactionCount '));
  const expected = `eth_getTransactionCount ["${fakes.OWNER_0}","pending"]`;
  return q.eip7702?.upgrade === true && atQuote.length === 1 && atQuote[0] === expected && all.length === 2 && all[1] === expected;
});

const engine = await import('@shiba-wallet/chains-evm');
const { ethers } = await import('ethers');
const fakes = await import('./fakes-kernel.mjs');
const aaClient = await import('../src/wallet/aa-client.ts');
const realSites = new Map();
for (const r of SITE_RULES) {
  if (!realSites.has(r.file)) realSites.set(r.file, await import(join(APP_ROOT, r.file)));
  let ok;
  let detail = '';
  try {
    ok = await r.holds(realSites.get(r.file));
  } catch (e) {
    ok = false;
    detail = e instanceof Error ? e.message : String(e);
  }
  check(r.name, ok, detail);
}

const SITE_MUTATIONS = [
  ['S1 handle.ts the latest block asked as the pending block', 'src/wallet/handle.ts',
    [["ethGetBlockByNumber<{ number?: unknown; timestamp?: unknown }>(node, 'latest', false);", "ethGetBlockByNumber<{ number?: unknown; timestamp?: unknown }>(node, 'pending', false);"]], 'handle.ts readLatestBlock'],
  ["S2 aa.ts the quote's nonce of the authority read at 'latest'", 'src/wallet/aa.ts',
    [["          await ethGetTransactionCount(bundle.node, sender, 'pending'),\n        )\n      : undefined;\n  // The stub-signed operation", "          await ethGetTransactionCount(bundle.node, sender, 'latest'),\n        )\n      : undefined;\n  // The stub-signed operation"]], 'aa.ts an EIP-7702 upgrade'],
  ["S3 aa.ts the nonce read again before approval at 'latest'", 'src/wallet/aa.ts',
    [["            await ethGetTransactionCount(bundle.node, sender, 'pending'),\n          )\n        : undefined;\n    const stubNow", "            await ethGetTransactionCount(bundle.node, sender, 'latest'),\n          )\n        : undefined;\n    const stubNow"]], 'aa.ts an EIP-7702 upgrade'],
  ["S4 balances.ts the balance read at 'pending'", 'src/wallet/balances.ts',
    [["return ethGetBalance(transport, address, 'latest');", "return ethGetBalance(transport, address, 'pending');"]], 'balances.ts fetchNativeBalance'],
  ['S5 inclusion.ts no answer (undefined) no longer read as no receipt', 'src/wallet/inclusion.ts',
    [['if (r === null || r === undefined) return null;', 'if (r === null) return null;']], 'inclusion.ts readTransactionReceipt'],
  ['S6 nfts.ts a failed head read let through as block 0', 'src/wallet/nfts.ts',
    [['const head = await ethBlockNumber(node);', 'const head = await ethBlockNumber(node).catch(() => 0n);']], 'nfts.ts confirmIndexerChain'],
  ['S7 passkeys.ts a null code let through to the code checks (thrown where it is refused today)', 'src/wallet/passkeys.ts',
    [["if (!code || code === '0x' || code === '0x0') return { ok: false, reason: PASSKEY_UNDEPLOYED_REFUSAL };", "if (code === '0x' || code === '0x0') return { ok: false, reason: PASSKEY_UNDEPLOYED_REFUSAL };"]], 'passkeys.ts resolvePasskeyAccount'],
  ['S8 recovery.ts the logs asked up to the start block (a field from the wrong place)', 'src/wallet/recovery.ts',
    [["    toBlock: '0x' + latest.toString(16),\n    topics: [ECDSA_OWNER_REGISTERED_TOPIC, topicFor(account), topicFor(newOwner)],", "    toBlock: '0x' + from.toString(16),\n    topics: [ECDSA_OWNER_REGISTERED_TOPIC, topicFor(account), topicFor(newOwner)],"]], 'recovery.ts findRecoveryTransaction'],
  ['S9 send-nft.ts the chain id asked as the block number', 'src/wallet/send-nft.ts',
    [['const chainId = await ethChainId(transport);', 'const chainId = await ethBlockNumber(transport);'], ["import { ethChainId } from './node-reads.ts';", "import { ethBlockNumber, ethChainId } from './node-reads.ts';"]], 'send-nft.ts readEnsNameTokenState'],
];
for (const [label, file, pairs, prefix] of SITE_MUTATIONS) {
  const expected = SITE_RULES.find((r) => r.name.startsWith(prefix))?.name;
  const text = readFileSync(join(APP_ROOT, file), 'utf8');
  const counts = pairs.map(([from]) => text.split(from).length - 1);
  if (!expected || counts.some((n) => n !== 1)) {
    check(`${label}: its anchor is found exactly once and its rule exists`, false, `found ${counts.join(', ')} times; rule ${expected ?? 'missing'}`);
    continue;
  }
  let m;
  try {
    m = await mutants.mutate(file, pairs);
  } catch (e) {
    check(`${label}: caught`, false, `the mutant could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  const broken = [];
  for (const r of SITE_RULES.filter((x) => x.file === file)) {
    let ok;
    try {
      ok = await r.holds(m);
    } catch {
      ok = false;
    }
    if (!ok) broken.push(r.name);
  }
  check(`${label}: caught by "${expected}"`, broken.includes(expected), `broken: ${broken.join(' | ') || 'none'}`);
}

console.log('');
console.log(`check-node-reads: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
