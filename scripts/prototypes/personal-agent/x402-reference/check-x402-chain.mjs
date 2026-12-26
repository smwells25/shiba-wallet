// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The offline check of slice p32-5d (see README.md in this folder): this
// project's own parts of the chain of processes that lets x402's reference
// facilitator settle without holding a key. It loads none of x402's code, nor
// viem, Express or WalletConnect's library, and contacts nothing outside this
// Mac: every process it starts is this project's own, on 127.0.0.1, against
// the stand-in node.
//
//  - the settlement signer's rules (signer-policy.mjs) and the facilitator
//    wrapper's half of the exchange (facilitator-policy.mjs);
//  - the forwarder's list of methods and its refusals (forwarder-policy.mjs);
//  - the forwarder and the signer as processes against the stand-in node,
//    each with a node address and a key made here, in a temporary folder that
//    is deleted at the end;
//  - the Host and Origin rule both apply before reading a request
//    (loopback-policy.mjs), against both processes with hand-made requests;
//    text a caller chose in the forwarder's and the signer's lines; the
//    signer's queue (one decision at a time, two requests at once, and its
//    failed state after a decision that throws);
//  - the outside shop's own reading of an order x402 reported paid
//    (confirmPaid), against receipts that do and do not pay it;
//  - the lines of a sandboxed process (prefixed and made visible), the real
//    mode's reading of the signer's own output only, and the pairing link
//    shown on the console only;
//  - the outside shop the real mode hands the demonstration's run
//    (outside-shop.mjs), with a stand-in for the adapter's answers; since
//    phase 33, slice p33-22e, also its read of the token's state as of the
//    receipt's own block, against the demonstration's stand-in for a node
//    whose servers are not at the same block (stand-ins/lagging-node.mjs);
//  - the real mode's options, their checks, its banner and its dry run
//    (real-options.mjs, real-run.mjs), the dry run in a child process that
//    records every module it loads and every connection it opens.
//
// Usage: node scripts/prototypes/personal-agent/x402-reference/check-x402-chain.mjs
// It prints one line per check and ends with "N passed, M failed".

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { StandInChain, labelAddress } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { createCounter } from '../../../../demo/agent-purchase/checks/harness.mjs';
import { ERC3009_AUTHORIZATION_STATE_SELECTOR, evmAccountFromPrivateKey, isValidEvmPrivateKey, toHex, withEthereumV, x402SettlementCall, x402TransferAuthorizationDigest } from '../../../../demo/agent-purchase/engine.mjs';
import { VRS_SELECTOR, bytesFormOf, createStandInNode } from './stand-in-node.mjs';
import { FAILED_WHILE_DECIDING, SIGNATURE_MAX_BYTES, SIGNER_BODY_MAX_BYTES, authorizationKey, createAuthorizationLedger, createDecisionQueue, readSettleRequest } from './signer-policy.mjs';
import { loopbackRefusal } from './loopback-policy.mjs';
import { readSignerAnswer, serializeContractArgs, signerRequest } from './facilitator-policy.mjs';
import {
  ANSWER_MAX_BYTES,
  CODES,
  FORWARDED_METHODS,
  FORWARDED_METHOD_NAMES,
  REQUEST_MAX_BYTES,
  SENDING_OR_SIGNING,
  UNPRINTED_METHOD,
  createMethodLog,
  printableMethod,
  readForwardRequest,
  refusalAnswer,
} from './forwarder-policy.mjs';
import { createOutsideShop } from './outside-shop.mjs';
import { HEADER_NOT_FOUND, createLaggingNode } from '../../../../demo/agent-purchase/stand-ins/lagging-node.mjs';
import { STATE_READ_WAIT } from '../../../../demo/agent-purchase/shop/shop.mjs';
import { READ_METHODS, createReadOnlyNode } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import { REQUIRED, bannerLines, checkRealOptions, keyFileMetadataProblem, parseRealArguments } from './real-options.mjs';
import { LINE_HIDDEN_OR_CONTROL, X402_COMMIT, createKit, sandboxedPrefix, visibleLine } from './processes.mjs';
import { PAIRING_NOT_KEPT, pairingDisplay, transactionsSentBySigner } from './real-run.mjs';
import { HIDDEN_OR_CONTROL } from '../../../../demo/agent-purchase/task.mjs';
import { createStandInWalletConnectClient } from '../../../../demo/agent-purchase/stand-ins/walletconnect-client.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const t = createCounter('check-x402-chain');
const NODE = process.execPath;

function newKey() {
  for (;;) {
    const key = new Uint8Array(crypto.randomBytes(32));
    if (isValidEvmPrivateKey(key)) return key;
  }
}
const show = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x));
const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const addressWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p32-5d-check-')));
fs.chmodSync(TMP, 0o700);
const children = [];
// A watchdog: the check fails, and stops its children, rather than wait for ever on a process that never answers.
setTimeout(() => {
  console.log('  FAIL  the check did not finish within 120 seconds');
  process.exit(1);
}, 120_000).unref();
process.on('exit', () => {
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL');
  fs.rmSync(TMP, { recursive: true, force: true });
});

let now = Math.floor(Date.now() / 1000);
const chain = new StandInChain({ clock: () => now });
const TOKEN = chain.token;
const PAYEE = labelAddress('p32-5d check payee');
const AMOUNT = 250_000n;
const payer = evmAccountFromPrivateKey(newKey(), 'p32-5d check payer');
chain.setBalance(payer.address, 10_000_000n);
const req = { chainId: 11155111n, token: TOKEN, payTo: PAYEE, amount: AMOUNT, tokenName: chain.domainName, tokenVersion: chain.tokenVersion, maxTimeoutSeconds: 300 };
function authorization(overrides = {}) {
  return { from: payer.address, to: PAYEE, value: AMOUNT.toString(), validAfter: String(now - 30), validBefore: String(now + 300), nonce: toHex(new Uint8Array(crypto.randomBytes(32))), ...overrides };
}
const signed = (auth) => withEthereumV(payer.sign(x402TransferAuthorizationDigest(req, auth)));
/** The nine arguments x402 hands writeContract for a 65-byte signature, as the wrapper serializes them. */
function vrsArgs(auth, sig = signed(auth)) {
  const hex = toHex(sig).slice(2);
  return [auth.from, auth.to, auth.value, auth.validAfter, auth.validBefore, auth.nonce, sig[64], `0x${hex.slice(0, 64)}`, `0x${hex.slice(64, 128)}`];
}
const RUN = { token: TOKEN, payee: PAYEE, amount: AMOUNT };

// ---------------------------------------------------------------------------
t.section("The settlement signer's rules (signer-policy.mjs)");
// ---------------------------------------------------------------------------

const auth1 = authorization();
const sig1 = signed(auth1);
const good9 = { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(auth1, sig1) };
const read9 = readSettleRequest(good9, RUN);
t.check('a nine-argument request ((v, r, s) form) for the token, the payee and the amount is read', read9.ok && read9.form === '(v, r, s)', show(read9));
t.check("its call is the engine's seven-argument (bytes) settlement with r || s || v", read9.ok && read9.call.data === toHex(x402SettlementCall(TOKEN, auth1, sig1).data) && read9.call.to.toLowerCase() === TOKEN.toLowerCase() && read9.call.value === 0n);
const vrsData = VRS_SELECTOR + addressWord(auth1.from) + addressWord(auth1.to) + word(auth1.value) + word(auth1.validAfter) + word(auth1.validBefore) + auth1.nonce.slice(2) + word(sig1[64]) + toHex(sig1).slice(2, 66) + toHex(sig1).slice(66, 130);
t.check("...the same bytes the token's own (v, r, s) function builds (the stand-in node's rewrite, after EIP3009.sol lines 84-104)", read9.ok && bytesFormOf(vrsData).data === read9.call.data);
const good7 = { address: TOKEN, functionName: 'transferWithAuthorization', args: [...vrsArgs(auth1).slice(0, 6), toHex(sig1)], dataSuffix: '0x' };
const read7 = readSettleRequest(good7, RUN);
t.check('a seven-argument request (bytes form) is read, with "0x" as its dataSuffix, to the same call', read7.ok && read7.form === 'bytes' && read7.call.data === read9.call.data);
t.check('a dataSuffix of null is read as none', readSettleRequest({ ...good9, dataSuffix: null }, RUN).ok);
t.check('the authorization is handed back checksummed, with the nonce in lower case', read9.authorization.from === payer.address && read9.authorization.nonce === auth1.nonce.toLowerCase());
const fromWrapper = signerRequest({ address: TOKEN, abi: [{ name: 'ignored' }], functionName: 'transferWithAuthorization', args: [auth1.from, auth1.to, AMOUNT, BigInt(auth1.validAfter), BigInt(auth1.validBefore), auth1.nonce, sig1[64], vrsArgs(auth1, sig1)[7], vrsArgs(auth1, sig1)[8]] });
t.check("the wrapper's request (bigints written as decimal digits, the ABI dropped) is read to the same call", !('abi' in fromWrapper) && !('dataSuffix' in fromWrapper) && readSettleRequest(fromWrapper, RUN).call?.data === read9.call.data);

const refusals = [
  ['a request that is not an object', null, /not a JSON object/],
  ['a list', [good9], /not a JSON object/],
  ['a member the signer does not take (value)', { ...good9, value: '1' }, /members the signer does not take: "value"/],
  ['a member the signer does not take (gas)', { ...good9, gas: '1' }, /members the signer does not take: "gas"/],
  ['another function (transfer)', { ...good9, functionName: 'transfer' }, /signs transferWithAuthorization only, not "transfer"/],
  ['another function (receiveWithAuthorization)', { ...good9, functionName: 'receiveWithAuthorization' }, /only, not "receiveWithAuthorization"/],
  ['no function', { ...good9, functionName: undefined }, /only, not "undefined"/],
  ['another contract', { ...good9, address: labelAddress('another token') }, /to the token .* only, not to/],
  ['an address that is not one', { ...good9, address: 'token' }, /to the token .* only, not to/],
  ['appended data', { ...good9, dataSuffix: '0xdeadbeef' }, /appends no data/],
  ['an appended suffix that is not hex', { ...good9, dataSuffix: 'x' }, /appends no data/],
  ['eight arguments', { ...good9, args: good9.args.slice(0, 8) }, /must have 7 arguments .* or 9 .*not 8/],
  ['arguments that are not a list', { ...good9, args: 'x' }, /not none/],
  ['a payer that is not an address', { ...good9, args: ['x', ...good9.args.slice(1)] }, /payer \(argument 0\)/],
  ['a recipient that is not an address', { ...good9, args: [good9.args[0], 1, ...good9.args.slice(2)] }, /recipient \(argument 1\)/],
  ['a value written in hex', { ...good9, args: good9.args.map((v, i) => (i === 2 ? '0x3d090' : v)) }, /value \(argument 2\)/],
  ['a value of 2^256', { ...good9, args: good9.args.map((v, i) => (i === 2 ? (2n ** 256n).toString() : v)) }, /value \(argument 2\)/],
  ['a value given as a number', { ...good9, args: good9.args.map((v, i) => (i === 2 ? 250000 : v)) }, /value \(argument 2\)/],
  ['validAfter negative', { ...good9, args: good9.args.map((v, i) => (i === 3 ? '-1' : v)) }, /validAfter \(argument 3\)/],
  ['validBefore with a leading zero', { ...good9, args: good9.args.map((v, i) => (i === 4 ? `0${v}` : v)) }, /validBefore \(argument 4\)/],
  ['a nonce of 31 bytes', { ...good9, args: good9.args.map((v, i) => (i === 5 ? v.slice(0, 64) : v)) }, /nonce \(argument 5\)/],
  ['v of 29', { ...good9, args: good9.args.map((v, i) => (i === 6 ? 29 : v)) }, /v \(argument 6\) is not 27 or 28/],
  ['v written as a string', { ...good9, args: good9.args.map((v, i) => (i === 6 ? String(v) : v)) }, /v \(argument 6\) is not 27 or 28/],
  ['r of 31 bytes', { ...good9, args: good9.args.map((v, i) => (i === 7 ? v.slice(0, 64) : v)) }, /r and s/],
  ['s that is not hex', { ...good9, args: good9.args.map((v, i) => (i === 8 ? `0x${'zz'.repeat(32)}` : v)) }, /r and s/],
  ['a bytes signature that is not hex', { ...good7, args: [...good7.args.slice(0, 6), 'abc'] }, /signature \(argument 6\)/],
  ['an empty bytes signature', { ...good7, args: [...good7.args.slice(0, 6), '0x'] }, /signature \(argument 6\)/],
  [`a bytes signature above ${SIGNATURE_MAX_BYTES} bytes`, { ...good7, args: [...good7.args.slice(0, 6), `0x${'11'.repeat(SIGNATURE_MAX_BYTES + 1)}`] }, /signature \(argument 6\)/],
  ['another payee', { ...good9, args: good9.args.map((v, i) => (i === 1 ? labelAddress('another payee') : v)) }, /the authorization pays 0x[0-9a-fA-F]{40}, not 0x[0-9a-fA-F]{40}, the payee this run sells for/],
  ['another amount (one unit more)', { ...good9, args: good9.args.map((v, i) => (i === 2 ? (AMOUNT + 1n).toString() : v)) }, /is for 250001 base units, not 250000/],
  ['another amount (one unit less)', { ...good9, args: good9.args.map((v, i) => (i === 2 ? (AMOUNT - 1n).toString() : v)) }, /is for 249999 base units, not 250000/],
];
for (const [name, body, expected] of refusals) {
  const r = readSettleRequest(body, RUN);
  t.check(`refused: ${name}`, !r.ok && expected.test(r.refusal), show(r));
}
t.check(`the signer reads at most ${SIGNER_BODY_MAX_BYTES} bytes of a request`, SIGNER_BODY_MAX_BYTES === 16 * 1024);

const ledger = createAuthorizationLedger();
t.check('the ledger: a new authorization has no earlier request', ledger.earlier(auth1) === 0 && ledger.size === 0);
ledger.record(auth1, 3);
t.check('the ledger: once recorded, the request that asked for it is named', ledger.earlier(auth1) === 3 && ledger.size === 1);
t.check('the ledger: the same payer and nonce in other letter cases are the same authorization', ledger.earlier({ ...auth1, from: auth1.from.toLowerCase(), nonce: auth1.nonce.toUpperCase().replace('0X', '0x') }) === 3);
t.check('the ledger: another nonce is another authorization', ledger.earlier(authorization()) === 0);
t.check('authorizationKey is the payer and the nonce, in lower case', authorizationKey(auth1) === `${auth1.from.toLowerCase()}:${auth1.nonce.toLowerCase()}`);

// The queue of decisions: one at a time, and a decision that throws ends all signing.
{
  const order = [];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const serial = createDecisionQueue(async (name, ms) => {
    order.push(`start ${name}`);
    await sleep(ms);
    order.push(`end ${name}`);
    return { ok: true, name };
  });
  const answers = await Promise.all([serial.ask('r1', 40), serial.ask('r2', 1), serial.ask('r3', 1)]);
  t.check(
    'the queue decides one request at a time, in the order they came, even when a later one would finish first',
    order.join() === 'start r1,end r1,start r2,end r2,start r3,end r3' && answers.map((a) => a.name).join() === 'r1,r2,r3',
    order.join(),
  );
  const told = [];
  let decided = 0;
  const failing = createDecisionQueue(
    async (n) => {
      decided += 1;
      if (n === 2) throw new Error('a bug while deciding');
      return { ok: true, outcome: 'accepted by the node', n };
    },
    { onFailure: (error, n) => told.push(`failed ${n}: ${error.message}`), onRefusedAfterFailure: (n) => told.push(`refused ${n}`) },
  );
  const [one, two, three] = await Promise.all([failing.ask(1), failing.ask(2), failing.ask(3)]);
  const four = await failing.ask(4);
  const refusedText = `The signer refused: ${FAILED_WHILE_DECIDING}.`;
  t.check(
    'a decision that throws is answered as refused ("the signer failed while deciding; nothing more is signed in this process"), and so is every later request, without deciding it',
    one.ok === true && two.ok === false && two.outcome === 'refused' && two.refusal === refusedText && three.refusal === refusedText && four.refusal === refusedText && decided === 2 && failing.failed === true,
    JSON.stringify([one, two, three, four, decided]),
  );
  t.check('the failure is told once, and each later request once', told.join() === 'failed 2: a bug while deciding,refused 3,refused 4', told.join());
  const loud = createDecisionQueue(async () => {
    throw new Error('x');
  }, { onFailure: () => {
    throw new Error('the hook fails too');
  } });
  t.check('even a hook that throws leaves no request without an answer', (await loud.ask()).refusal === refusedText);
}

// ---------------------------------------------------------------------------
t.section("The facilitator wrapper's half of the exchange (facilitator-policy.mjs)");
// ---------------------------------------------------------------------------

t.check('serializeContractArgs writes bigints as decimal digits and keeps numbers and strings', JSON.stringify(serializeContractArgs([1n, 27, '0xab'])) === '["1",27,"0xab"]');
const throwsMessage = (fn) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error.message;
  }
};
t.check('serializeContractArgs refuses an object, an unsafe number and a non-list', /Argument 0/.test(throwsMessage(() => serializeContractArgs([{}])) ?? '') && /Argument 0/.test(throwsMessage(() => serializeContractArgs([2 ** 60])) ?? '') && /not a list/.test(throwsMessage(() => serializeContractArgs('x')) ?? ''));
t.check('signerRequest keeps a dataSuffix it was given, so that the signer can refuse it', signerRequest({ ...good9, dataSuffix: '0xdead' }).dataSuffix === '0xdead');
const HASH = `0x${'ab'.repeat(32)}`;
t.check('readSignerAnswer hands back the hash of a settlement accepted by the node', readSignerAnswer(200, { ok: true, outcome: 'accepted by the node', transaction: HASH }) === HASH);
t.check('readSignerAnswer hands back the hash of an unknown outcome, so that x402 looks for it', readSignerAnswer(200, { ok: true, outcome: 'unknown', transaction: HASH }) === HASH);
t.check("readSignerAnswer throws with the signer's refusal", /did not settle \(refused\): The signer refused: x/.test(throwsMessage(() => readSignerAnswer(200, { ok: false, outcome: 'refused', refusal: 'The signer refused: x' })) ?? ''));
t.check('readSignerAnswer throws for another status, an unreadable body, a bad hash or another outcome', [
  () => readSignerAnswer(500, { ok: true, outcome: 'unknown', transaction: HASH }),
  () => readSignerAnswer(200, null),
  () => readSignerAnswer(200, { ok: true, outcome: 'accepted by the node', transaction: '0x12' }),
  () => readSignerAnswer(200, { ok: true, outcome: 'not sent', transaction: HASH }),
].every((fn) => throwsMessage(fn) !== null));

// ---------------------------------------------------------------------------
t.section("The forwarder's list and refusals (forwarder-policy.mjs)");
// ---------------------------------------------------------------------------

t.check(
  'the list is exactly the seven read methods the facilitator was found to send',
  FORWARDED_METHOD_NAMES.join() === 'eth_chainId,eth_getCode,eth_call,eth_getTransactionReceipt,eth_blockNumber,eth_getTransactionByHash,eth_getBlockByNumber',
);
t.check('each method on it has its reason, with a source', FORWARDED_METHODS.every(([, why]) => typeof why === 'string' && why.length > 60 && /\.(js|ts|mjs)/.test(why)));
t.check('no sending or signing method is on it', !SENDING_OR_SIGNING.some((m) => FORWARDED_METHOD_NAMES.includes(m)));
for (const method of SENDING_OR_SIGNING) {
  const r = readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }));
  t.check(`refused, as sending or signing: ${method}`, !r.ok && r.code === CODES.notForwarded && /it sends or signs/.test(r.message));
}
for (const method of ['eth_getBalance', 'eth_getLogs', 'eth_estimateGas', 'eth_getTransactionCount', 'debug_traceTransaction', 'txpool_content', 'eth_subscribe', 'ETH_CHAINID']) {
  const r = readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }));
  t.check(`refused, as not on the list: ${method}`, !r.ok && r.code === CODES.notForwarded && /not on the forwarder's list/.test(r.message));
}
const batch = readForwardRequest(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_chainId' }]));
t.check('a batch is refused, even of a method on the list', !batch.ok && batch.method === 'batch' && /batch is not passed on/.test(batch.message));
const filler = (bytes) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ data: '' }, 'latest'] }).replace('"data":""', `"data":"${'0'.repeat(bytes)}"`);
const base = filler(0).length;
t.check(`a request of exactly ${REQUEST_MAX_BYTES} bytes is read`, readForwardRequest(filler(REQUEST_MAX_BYTES - base)).ok);
t.check(`a request of ${REQUEST_MAX_BYTES + 1} bytes is refused for its size`, readForwardRequest(filler(REQUEST_MAX_BYTES - base + 1)).code === CODES.tooLarge);
t.check(`answers are bounded at ${ANSWER_MAX_BYTES} bytes`, ANSWER_MAX_BYTES === 8 * 1024 * 1024);
t.check('text that is not JSON is refused as a parse error', readForwardRequest('{').code === CODES.parse);
t.check('a number, a JSON-RPC 1.0 request, an empty or an overlong method are refused', [
  '5',
  JSON.stringify({ jsonrpc: '1.0', id: 1, method: 'eth_chainId' }),
  JSON.stringify({ jsonrpc: '2.0', id: 1, method: '' }),
  JSON.stringify({ jsonrpc: '2.0', id: 1, method: `eth_${'x'.repeat(70)}` }),
].every((text) => readForwardRequest(text).code === CODES.invalidRequest));
t.check('params that are not a list are refused', /params must be a list/.test(readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: { to: TOKEN } })).message ?? ''));
const rebuilt = readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 'a', method: 'eth_chainId', from: payer.address, extra: { x: 1 } }));
t.check('a request passed on is rebuilt with jsonrpc, id, method and params only (params [] when absent)', rebuilt.ok && JSON.stringify(rebuilt.request) === '{"jsonrpc":"2.0","id":"a","method":"eth_chainId","params":[]}');
t.check('an id that is an object is answered as null', readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: { x: 1 }, method: 'eth_chainId' })).request?.id === null);
const secretParam = `0x${'5e'.repeat(40)}`;
const refusedSend = readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'eth_sendRawTransaction', params: [secretParam] }));
const refusedAnswer = refusalAnswer(refusedSend);
t.check("a refusal's answer is a JSON-RPC error with the id, and never repeats the parameters", refusedAnswer.id === 9 && refusedAnswer.error.code === CODES.notForwarded && /^The forwarder refused: /.test(refusedAnswer.error.message) && !JSON.stringify(refusedAnswer).includes('5e5e5e'));
const injectedMethod = `eth_x\n[forwarder] eth_call: passed on (1) INJECTED\u001b[2K`;
const injected = readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 1, method: injectedMethod, params: [] }));
t.check(
  'a method name with a line break and an escape sequence is refused, and neither the refusal nor its method member repeats it (a fixed phrase instead)',
  !injected.ok && injected.method === UNPRINTED_METHOD && injected.message.startsWith(`${UNPRINTED_METHOD} is not passed on`) && !injected.message.includes('INJECTED') && !refusalAnswer(injected).error.message.includes('INJECTED'),
  JSON.stringify(injected),
);
t.check(
  'printableMethod keeps a name of 1 to 64 letters, digits and underscores, and nothing else',
  printableMethod('eth_getBalance') === 'eth_getBalance' &&
    printableMethod('a'.repeat(64)) === 'a'.repeat(64) &&
    [`a${'b'.repeat(64)}`, '', 'eth call', 'eth-call', 'eth_é', 'eth_x\r', '\u202eeth', 5, null].every((m) => printableMethod(m) === UNPRINTED_METHOD),
);
const methodLog = createMethodLog();
methodLog.count('eth_call', 'passed on');
methodLog.count('eth_call', 'passed on');
methodLog.count('eth_sign', 'REFUSED');
t.check('the method log keeps counts by method and outcome only', JSON.stringify(methodLog.entries()) === '[["eth_call passed on",2],["eth_sign REFUSED",1]]');

// ---------------------------------------------------------------------------
t.section('Who may be read at all: the Host and Origin rule (loopback-policy.mjs)');
// ---------------------------------------------------------------------------

t.check('a request with "Host: 127.0.0.1:<port>" and no Origin, as Node\'s fetch sends it, may be read', loopbackRefusal(['host', '127.0.0.1:4127', 'content-type', 'application/json'], 4127) === null);
t.check('the Host header name is matched in any letter case', loopbackRefusal(['HoSt', '127.0.0.1:4127'], 4127) === null);
for (const [name, headers, expected] of [
  ['no Host header', ['content-type', 'application/json'], /has no Host header/],
  ['two Host headers', ['host', '127.0.0.1:4127', 'host', '127.0.0.1:4127'], /has 2 Host headers/],
  ['"localhost:<port>"', ['host', 'localhost:4127'], /Host header is "localhost:4127", not "127\.0\.0\.1:4127"/],
  ['another port', ['host', '127.0.0.1:4126'], /Host header is "127\.0\.0\.1:4126"/],
  ['no port', ['host', '127.0.0.1'], /Host header is "127\.0\.0\.1"/],
  ['another name (DNS rebinding)', ['host', 'attacker.example:4127'], /Host header is "attacker\.example:4127".*DNS rebinding/],
  ['an IPv6 loopback', ['host', '[::1]:4127'], /Host header is "\[::1\]:4127"/],
  ['an Origin header', ['host', '127.0.0.1:4127', 'origin', 'http://attacker.example'], /carries an Origin header/],
  ['an Origin of "null"', ['host', '127.0.0.1:4127', 'Origin', 'null'], /carries an Origin header/],
]) {
  t.check(`refused before reading: ${name}`, expected.test(loopbackRefusal(headers, 4127) ?? ''), loopbackRefusal(headers, 4127));
}
const longHost = loopbackRefusal(['host', `${'a'.repeat(200)}\u0007`], 4127);
t.check('a Host header is quoted with JSON\'s rules and at most 64 characters of it', longHost.includes(`"${'a'.repeat(64)}"`) && !longHost.includes('a'.repeat(65)) && !/[\u0000-\u001f]/.test(longHost), longHost);

// ---------------------------------------------------------------------------
t.section('The forwarder and the signer as processes, against the stand-in node (127.0.0.1 only)');
// ---------------------------------------------------------------------------

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}
/** Starts one of this folder's scripts with a small environment; collects its lines. */
function start(script, args) {
  const child = spawn(NODE, [path.join(HERE, script), ...args.map(String)], { cwd: HERE, env: { PATH: `${path.dirname(NODE)}:/usr/bin:/bin`, HOME: os.homedir(), LANG: 'en_US.UTF-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const lines = [];
  const waiters = [];
  for (const stream of [child.stdout, child.stderr]) {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        lines.push(line);
        for (const w of [...waiters]) if (w.re.test(line)) waiters.splice(waiters.indexOf(w), 1) && w.resolve(line);
      }
    });
  }
  const done = new Promise((resolve) => child.on('exit', (code) => setTimeout(() => resolve(code), 50)));
  return {
    child,
    lines,
    done,
    waitFor(re, ms = 20_000) {
      const found = lines.find((l) => re.test(l));
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const w = { re, resolve };
        waiters.push(w);
        setTimeout(() => reject(new Error(`no line matching ${re} within ${ms} ms; lines: ${lines.join(' | ')}`)), ms).unref();
        done.then(() => setTimeout(() => reject(new Error(`exited; lines: ${lines.join(' | ')}`)), 100));
      });
    },
    async stop() {
      if (child.exitCode !== null) return child.exitCode;
      child.kill('SIGTERM');
      return done;
    },
  };
}
async function post(port, body, urlPath = '/') {
  const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const companyKey = newKey();
const company = evmAccountFromPrivateKey(companyKey, 'p32-5d check company');
const companyKeyHex = toHex(companyKey).slice(2);
const node = createStandInNode({ chain, ethBalances: { [company.address]: 5_000_000_000_000_000n } });
const nodeAt = await node.listen(0);
const PATH_MARK = 'path-that-stands-for-a-provider-key';
const nodeUrlFile = path.join(TMP, 'node-url.txt');
fs.writeFileSync(nodeUrlFile, `${nodeAt.url}/${PATH_MARK}\n`, { mode: 0o600 });
const keyFile = path.join(TMP, 'company.key');
fs.writeFileSync(keyFile, `${toHex(companyKey)}\n`, { mode: 0o600 });
const scanDir = path.join(TMP, 'scan');
fs.mkdirSync(scanDir);
fs.writeFileSync(path.join(scanDir, 'a-log.txt'), 'a line of a log\n');

// The forwarder.
const fPort = await freePort();
const forwarder = start('forwarder.mjs', ['--port', fPort, '--node-url-file', nodeUrlFile, '--max-requests', '4']);
const fReady = await forwarder.waitFor(/^FORWARDER READY: /);
t.check('the forwarder starts on 127.0.0.1 and names the node by its host only', fReady.includes(`127.0.0.1:${fPort}`) && fReady.includes(`node at ${nodeAt.address.address}:${nodeAt.address.port}`) && !fReady.includes(PATH_MARK), fReady);
const nodeMark = node.requests.length;
const chainId = await post(fPort, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
t.check('a method on the list is passed on and answered', chainId.body?.result === '0xaa36a7' && chainId.body?.id === 1, JSON.stringify(chainId));
const sendRaw = await post(fPort, { jsonrpc: '2.0', id: 2, method: 'eth_sendRawTransaction', params: [`0x02${'5e'.repeat(60)}`] });
t.check('eth_sendRawTransaction is refused and does not reach the node', /eth_sendRawTransaction is not passed on/.test(sendRaw.body?.error?.message ?? ''));
const batchAnswer = await post(fPort, [{ jsonrpc: '2.0', id: 3, method: 'eth_chainId' }]);
t.check('a batch is refused and does not reach the node', /batch is not passed on/.test(batchAnswer.body?.error?.message ?? ''));
const big = await post(fPort, filler(REQUEST_MAX_BYTES));
t.check('a request above the size limit is refused, and the forwarder stopped reading it at the limit', /larger than 65536 bytes; the forwarder stopped reading it at that size/.test(big.body?.error?.message ?? ''), JSON.stringify(big.body));
const getAnswer = await fetch(`http://127.0.0.1:${fPort}/`);
t.check('a GET is refused with 405 (JSON-RPC over POST only)', getAnswer.status === 405 && /POST only/.test(await getAnswer.text()));
t.check('only the method on the list reached the node', node.requests.slice(nodeMark).map((r) => r.method).join() === 'eth_chainId');
for (let i = 0; i < 3; i += 1) await post(fPort, { jsonrpc: '2.0', id: 10 + i, method: 'eth_blockNumber', params: [] });
const overLimit = await post(fPort, { jsonrpc: '2.0', id: 20, method: 'eth_chainId', params: [] });
t.check('after --max-requests (4) requests passed on, the forwarder refuses', /has passed on 4 requests, its limit/.test(overLimit.body?.error?.message ?? ''), JSON.stringify(overLimit.body));
await forwarder.stop();
t.check('every line of the forwarder names a method and a count, never parameters, the node address or a key', forwarder.lines.length > 0 && !forwarder.lines.some((l) => l.includes(PATH_MARK) || l.includes('5e5e5e') || l.includes(companyKeyHex)), forwarder.lines.join(' | '));
t.check('one line per request, with its running count', forwarder.lines.some((l) => l === '[forwarder] eth_chainId: passed on (1)') && forwarder.lines.some((l) => /^\[forwarder\] eth_sendRawTransaction: REFUSED, .* \(1\)$/.test(l)), forwarder.lines.join(' | '));
t.check('it prints its counts when it stops', forwarder.lines.some((l) => /^\[forwarder\] stopped on SIGTERM; requests: /.test(l)));

// A node that answers too much, and one whose error text repeats its own address.
const http = await import('node:http');
const odd = http.createServer((q, s) => {
  let text = '';
  q.on('data', (d) => (text += d));
  q.on('end', () => {
    const { method } = JSON.parse(text);
    s.writeHead(200, { 'content-type': 'application/json' });
    if (method === 'eth_call') s.end(`{"jsonrpc":"2.0","id":1,"result":"0x${'00'.repeat(ANSWER_MAX_BYTES / 2)}"}`);
    else s.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: `the key in http://127.0.0.1:${odd.address().port}/${PATH_MARK} is not valid` } }));
  });
});
await new Promise((resolve) => odd.listen(0, '127.0.0.1', resolve));
const oddUrlFile = path.join(TMP, 'odd-node-url.txt');
fs.writeFileSync(oddUrlFile, `http://127.0.0.1:${odd.address().port}/${PATH_MARK}\n`, { mode: 0o600 });
const oPort = await freePort();
const oddForwarder = start('forwarder.mjs', ['--port', oPort, '--node-url-file', oddUrlFile]);
await oddForwarder.waitFor(/^FORWARDER READY: /);
const tooBig = await post(oPort, { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: TOKEN, data: '0x' }, 'latest'] });
t.check(`an answer above ${ANSWER_MAX_BYTES} bytes is not passed back`, /answer is larger than 8388608 bytes, so it is not passed on/.test(tooBig.body?.error?.message ?? '') && !('result' in (tooBig.body ?? {})), JSON.stringify(tooBig.body).slice(0, 200));
const nodeError = await post(oPort, { jsonrpc: '2.0', id: 2, method: 'eth_chainId', params: [] });
t.check("a node's error is passed back with the node's address taken out of its text", nodeError.body?.error?.code === -32000 && /is not valid/.test(nodeError.body.error.message) && !nodeError.body.error.message.includes(PATH_MARK), JSON.stringify(nodeError.body));
await oddForwarder.stop();
await new Promise((resolve) => odd.close(resolve));
t.check('the forwarder printed neither address in either case', !oddForwarder.lines.some((l) => l.includes(PATH_MARK)));

// The signer: the chain first.
const signerArgs = (port, extra = []) => [
  '--port', port, '--node-url-file', nodeUrlFile, '--key-file', keyFile, '--company-address', company.address,
  '--token', TOKEN, '--payee', PAYEE, '--amount', AMOUNT.toString(), '--fee-cap', '0.00025', '--scan-dir', scanDir, ...extra,
];
node.settings.chainIdOverride = '0x1';
const missing = path.join(TMP, 'no-such.key');
const wrongChain = start('signer.mjs', signerArgs(await freePort()).map((a) => (a === keyFile ? missing : a)));
const wrongCode = await wrongChain.done;
const wrongLine = wrongChain.lines.find((l) => /NOT STARTED/.test(l)) ?? '';
t.check('the signer does not start for a node of another chain, and says it did not read the key file (which does not exist)', wrongCode === 1 && /serves the chain "0x1", not Ethereum Sepolia \(0xaa36a7\)\. The key file was not read\./.test(wrongLine) && !/no file/.test(wrongLine), wrongLine);
t.check("...and its sentence names the node's host, not its address", !wrongLine.includes(PATH_MARK));
node.settings.chainIdOverride = null;
const keyRefusals = [
  ['a key file that others may read', () => fs.chmodSync(keyFile, 0o640), () => fs.chmodSync(keyFile, 0o600), /permissions are 640/],
  ['a key file that is a link', null, null, /is a symbolic link/],
  ['the key of another account', null, null, /belongs to 0x[0-9a-fA-F]{40}, not to/],
];
for (const [name, before, after, expected] of keyRefusals) {
  let file = keyFile;
  if (name.includes('link')) {
    file = path.join(TMP, 'link.key');
    fs.symlinkSync(keyFile, file);
  } else if (name.includes('another account')) {
    file = path.join(TMP, 'other.key');
    fs.writeFileSync(file, `${toHex(newKey())}\n`, { mode: 0o600 });
  }
  before?.();
  const p = start('signer.mjs', signerArgs(await freePort()).map((a) => (a === keyFile ? file : a)));
  const code = await Promise.race([p.done, new Promise((resolve) => setTimeout(() => resolve('still running after 15 seconds'), 15_000).unref())]);
  if (code === 'still running after 15 seconds') await p.stop();
  after?.();
  const line = p.lines.find((l) => /NOT STARTED/.test(l)) ?? '';
  t.check(`the signer does not start with ${name}`, code === 1 && expected.test(line) && !p.lines.some((l) => l.toLowerCase().includes(companyKeyHex.toLowerCase())), line);
}

// The signer, started.
const sPort = await freePort();
const signer = start('signer.mjs', signerArgs(sPort, ['--max-settlements', '2']));
const sReady = await signer.waitFor(/^SIGNER READY: /);
t.check('the signer starts after the node said Sepolia, on 127.0.0.1, naming the company account', sReady.includes(`127.0.0.1:${sPort}`) && sReady.includes(company.address) && signer.lines.some((l) => /asked before the key file is read/.test(l)), sReady);
const txBefore = node.transactions.length;
const settled = await post(sPort, good9, '/settle');
const tx = node.transactions[txBefore];
t.check('a good request is settled: one transaction, from the company, to the token, in the bytes form', settled.body?.ok === true && settled.body.outcome === 'accepted by the node' && tx?.hash === settled.body.transaction && tx.sender === company.address && tx.form === 'transferWithAuthorization (bytes signature)', JSON.stringify(settled.body));
t.check('...that paid the payee exactly the amount', tx?.status === '0x1' && chain.balanceOf(PAYEE) === AMOUNT);
t.check('the signer simulated it from the company account before signing it', node.calls.some((c) => c.method === 'eth_call' && c.selector === toHex(x402SettlementCall(TOKEN, auth1, sig1).data).slice(0, 10)));
const twice = await post(sPort, good9, '/settle');
t.check('the same authorization again is refused by the ledger, before the node is asked', twice.body?.outcome === 'refused' && /was asked for already \(request 1 of this signer\)/.test(twice.body.refusal), JSON.stringify(twice.body));
const twice7 = await post(sPort, good7, '/settle');
t.check('...also in the other form', twice7.body?.outcome === 'refused' && /asked for already/.test(twice7.body.refusal));
const badAuth = authorization();
const badSig = withEthereumV(evmAccountFromPrivateKey(newKey(), 'p32-5d check stranger').sign(x402TransferAuthorizationDigest(req, badAuth)));
const reverted = await post(sPort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(badAuth, badSig) }, '/settle');
t.check('a request whose simulation reverts (a signature by another key) is refused, nothing sent', reverted.body?.outcome === 'refused' && /simulation .* reverted/.test(reverted.body.refusal) && node.transactions.length === txBefore + 1, JSON.stringify(reverted.body));
node.settings.baseFeePerGas = 1_500_000_000n;
const dear = await post(sPort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) }, '/settle');
node.settings.baseFeePerGas = 1_000_000_000n;
t.check('a worst-case fee above the cap is refused by the submitter, nothing sent', dear.body?.outcome === 'refused' && /above the cap of 0\.00025 test ETH/.test(dear.body.refusal) && node.transactions.length === txBefore + 1, JSON.stringify(dear.body));
const second = await post(sPort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) }, '/settle');
const third = await post(sPort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) }, '/settle');
t.check('the second settlement is sent; a third is refused at the limit of 2', second.body?.ok === true && third.body?.outcome === 'refused' && /already submitted 2 settlement\(s\), the most it may \(2\)/.test(third.body.refusal) && node.transactions.length === txBefore + 2, JSON.stringify(third.body));
const getSigner = await fetch(`http://127.0.0.1:${sPort}/settle`);
t.check('a GET is refused (POST /settle only)', getSigner.status === 404);
const bigSigner = await post(sPort, 'x'.repeat(SIGNER_BODY_MAX_BYTES + 1), '/settle');
t.check('a body above the limit is refused', bigSigner.body?.outcome === 'refused' && /larger than 16384 bytes/.test(bigSigner.body.refusal));
const settledHash = settled.body.transaction;
await signer.stop();
t.check('when it stops it scans the folders it was given and finds no key', signer.lines.some((l) => /^\[signer\] key scan: the key appears in none of the 1 files under /.test(l)), signer.lines.filter((l) => /key scan/.test(l)).join(''));
t.check('...and names the transactions it signed', signer.lines.some((l) => /stopped on SIGTERM; requests: 8; .*transactions signed: 2/.test(l)), signer.lines.slice(-1)[0]);
t.check('no line of the signer holds the key', !signer.lines.some((l) => l.toLowerCase().includes(companyKeyHex.toLowerCase())));
// The scan finds the key in a file that holds it (in upper case).
fs.writeFileSync(path.join(scanDir, 'leaked.txt'), `oops ${companyKeyHex.toUpperCase()}\n`, { mode: 0o600 });
const scanning = start('signer.mjs', signerArgs(await freePort()));
await scanning.waitFor(/^SIGNER READY: /);
await scanning.stop();
t.check("the scan finds the key in any letter case, and names only the file", scanning.lines.some((l) => /^\[signer\] key scan: THE KEY APPEARS in 1 file\(s\): .*leaked\.txt$/.test(l)) && !scanning.lines.some((l) => l.toLowerCase().includes(companyKeyHex.toLowerCase())));
fs.rmSync(path.join(scanDir, 'leaked.txt'));

// The lost answer: the signer reports the outcome as unknown, hands the hash back, and then signs nothing more.
const lostSigner = start('signer.mjs', signerArgs(await freePort(), ['--max-settlements', '2']));
const lostPort = Number(/127\.0\.0\.1:(\d+)/.exec(await lostSigner.waitFor(/^SIGNER READY: /))[1]);
node.settings.dropNextBroadcastAnswer = true;
const lost = await post(lostPort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) }, '/settle');
const after = await post(lostPort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) }, '/settle');
await lostSigner.stop();
t.check('a broadcast whose answer is lost: outcome unknown, the hash handed back', lost.body?.ok === true && lost.body.outcome === 'unknown' && /^0x[0-9a-f]{64}$/.test(lost.body.transaction), JSON.stringify(lost.body));
t.check("after it, the submitter's rule refuses every settlement (reused unchanged)", after.body?.outcome === 'refused' && /is unknown, so this run signs and sends nothing more/.test(after.body.refusal), JSON.stringify(after.body));

// Requests a web browser would make, sent as raw HTTP so that every header is exactly as written.
function rawHttp(port, text) {
  return new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.end(text));
    let d = '';
    c.setEncoding('utf8');
    c.on('data', (x) => (d += x));
    c.on('error', () => {});
    c.on('close', () => resolve({ status: Number(/^HTTP\/1\.[01] (\d{3})/.exec(d)?.[1] ?? 0), body: d.split('\r\n\r\n').slice(1).join('\r\n\r\n') }));
    setTimeout(() => c.destroy(), 10_000).unref();
  });
}
const rawPost = (p, headerLines, body, version = '1.1') => rawHttp(p, `POST ${p === hostPorts.signer ? '/settle' : '/'} HTTP/${version}\r\n${headerLines.map((l) => `${l}\r\n`).join('')}content-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`);
const hostPorts = { signer: await freePort(), forwarder: await freePort() };
const hostSigner = start('signer.mjs', signerArgs(hostPorts.signer, ['--max-settlements', '2']));
const hostForwarder = start('forwarder.mjs', ['--port', hostPorts.forwarder, '--node-url-file', nodeUrlFile]);
await hostSigner.waitFor(/^SIGNER READY: /);
await hostForwarder.waitFor(/^FORWARDER READY: /);
const hostBody = JSON.stringify({ address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) });
const chainIdText = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
const nodeMarkHost = node.requests.length;
const txMarkHost = node.transactions.length;
for (const [target, port, body] of [['signer', hostPorts.signer, hostBody], ['forwarder', hostPorts.forwarder, chainIdText]]) {
  for (const [name, lines, expected, version] of [
    ['Host "localhost:<port>"', [`Host: localhost:${port}`], /the request's Host header is \\"localhost:\d+\\", not \\"127\.0\.0\.1:\d+\\"/],
    ['Host of another name (DNS rebinding)', [`Host: attacker.example:${port}`], /Host header is \\"attacker\.example:\d+\\"/],
    ['two Host headers', [`Host: 127.0.0.1:${port}`, `Host: 127.0.0.1:${port}`], /has 2 Host headers/],
    ['no Host header (HTTP/1.0)', [], /has no Host header/, '1.0'],
    ['an Origin header', [`Host: 127.0.0.1:${port}`, 'Origin: http://attacker.example'], /carries an Origin header/],
    ['an Origin of "null"', [`Host: 127.0.0.1:${port}`, 'Origin: null'], /carries an Origin header/],
  ]) {
    const answer = await rawPost(port, lines, body, version);
    t.check(`the ${target} refuses ${name} with 403 and its reason`, answer.status === 403 && expected.test(answer.body) && /refused/.test(answer.body), `${answer.status} ${answer.body.slice(0, 300)}`);
  }
}
t.check('...and none of those requests reached the node or was signed', node.requests.length === nodeMarkHost && node.transactions.length === txMarkHost, `node requests +${node.requests.length - nodeMarkHost}`);
// Before the body is read: only the headers are sent (a body of 1000 bytes is announced and never sent); the answer must come anyway.
function headersOnly(port, hostLine) {
  return new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.write(`POST ${port === hostPorts.signer ? '/settle' : '/'} HTTP/1.1\r\n${hostLine}\r\ncontent-type: application/json\r\ncontent-length: 1000\r\n\r\n`));
    let d = '';
    c.setEncoding('utf8');
    c.on('data', (x) => (d += x));
    c.on('error', () => {});
    const timer = setTimeout(() => {
      c.destroy();
      resolve('no answer within 5 seconds');
    }, 5000);
    c.on('close', () => {
      clearTimeout(timer);
      resolve(d.split('\r\n')[0]);
    });
  });
}
for (const [target, port] of [['signer', hostPorts.signer], ['forwarder', hostPorts.forwarder]]) {
  const first = await headersOnly(port, 'Host: attacker.example');
  t.check(`the ${target} answers 403 to a foreign Host before reading the body (the body announced is never sent)`, first === 'HTTP/1.1 403 Forbidden', first);
}
t.check('the signer printed one line for each, and asked the node nothing', hostSigner.lines.filter((l) => l.startsWith('[signer] REFUSED a request before reading it: ')).length === 7);
t.check('the forwarder printed one line for each', hostForwarder.lines.filter((l) => l.startsWith('[forwarder] a request REFUSED before it was read: ')).length === 7, hostForwarder.lines.join(' | '));
const honest = await post(hostPorts.forwarder, chainIdText);
t.check("the honest path still passes: Node's fetch (as viem's transport and the wrapper send) is read and answered", honest.body?.result === '0xaa36a7', JSON.stringify(honest));
// Text chosen by the caller: a method name and a path.
const injectedAnswer = await post(hostPorts.forwarder, JSON.stringify({ jsonrpc: '2.0', id: 2, method: injectedMethod, params: [] }));
t.check(
  "the forwarder's line and answer for a method name with a line break carry the fixed phrase, never the name",
  !JSON.stringify(injectedAnswer.body).includes('INJECTED') && hostForwarder.lines.some((l) => l.startsWith(`[forwarder] ${UNPRINTED_METHOD}: REFUSED`)) && !hostForwarder.lines.some((l) => l.includes('INJECTED')),
  hostForwarder.lines.slice(-2).join(' | '),
);
const oddPath = await rawHttp(hostPorts.signer, `GET /settle"INJECTED\\x HTTP/1.1\r\nHost: 127.0.0.1:${hostPorts.signer}\r\nconnection: close\r\n\r\n`);
t.check(
  "the signer's line for another path quotes it with JSON's rules",
  oddPath.status === 404 && hostSigner.lines.some((l) => l === '[signer] REFUSED GET "/settle\\"INJECTED\\\\x": the signer offers POST /settle only.'),
  hostSigner.lines.find((l) => l.startsWith('[signer] REFUSED GET')) ?? hostSigner.lines.slice(-1)[0],
);
await hostSigner.stop();
await hostForwarder.stop();

// One request at a time, in the signer process: two at once.
const oneSigner = start('signer.mjs', signerArgs(await freePort(), ['--max-settlements', '1']));
const onePort = Number(/127\.0\.0\.1:(\d+)/.exec(await oneSigner.waitFor(/^SIGNER READY: /))[1]);
const txMarkOne = node.transactions.length;
const [ra, rb] = await Promise.all([
  post(onePort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) }, '/settle'),
  post(onePort, { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(authorization()) }, '/settle'),
]);
const settledOne = [ra, rb].filter((r) => r.body?.ok === true);
const refusedOne = [ra, rb].filter((r) => r.body?.outcome === 'refused');
t.check(
  'two requests at once for two different valid authorizations, with a limit of 1: exactly one is settled, the other is refused at the limit',
  settledOne.length === 1 && refusedOne.length === 1 && /already submitted 1 settlement\(s\), the most it may \(1\)/.test(refusedOne[0].body.refusal) && node.transactions.length === txMarkOne + 1,
  JSON.stringify([ra.body, rb.body]),
);
await oneSigner.stop();
const sameSigner = start('signer.mjs', signerArgs(await freePort(), ['--max-settlements', '2']));
const samePort = Number(/127\.0\.0\.1:(\d+)/.exec(await sameSigner.waitFor(/^SIGNER READY: /))[1]);
const sameAuth = authorization();
const sameBody = { address: TOKEN, functionName: 'transferWithAuthorization', args: vrsArgs(sameAuth) };
const settlementSelector = toHex(x402SettlementCall(TOKEN, sameAuth, signed(sameAuth)).data).slice(0, 10);
const simMark = node.calls.length;
const txMarkSame = node.transactions.length;
const [sa, sb] = await Promise.all([post(samePort, sameBody, '/settle'), post(samePort, sameBody, '/settle')]);
const simulations = node.calls.slice(simMark).filter((c) => c.method === 'eth_call' && c.selector === settlementSelector).length;
t.check(
  'two requests at once for the SAME authorization: exactly one is tried (one simulation, one transaction), the other is refused by the ledger',
  [sa, sb].filter((r) => r.body?.ok === true).length === 1 &&
    [sa, sb].some((r) => /was asked for already \(request 1 of this signer\)/.test(r.body?.refusal ?? '')) &&
    simulations === 1 &&
    node.transactions.length === txMarkSame + 1,
  `${simulations} simulation(s); ${JSON.stringify([sa.body, sb.body])}`,
);
await sameSigner.stop();

// ---------------------------------------------------------------------------
t.section('The outside shop (outside-shop.mjs), with a stand-in for the adapter');
// ---------------------------------------------------------------------------

const transport = async (method, params) => {
  const answer = await node.handle({ jsonrpc: '2.0', id: 1, method, params });
  if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code, data: answer.error.data });
  return answer.result;
};
function shopWith(views, extra = {}) {
  const asked = [];
  const fetchImpl = async (url, init) => {
    asked.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
    const id = decodeURIComponent(new URL(url).pathname.split('/')[2] ?? '');
    const view = views[id];
    return new Response(JSON.stringify(view ?? { reason: 'no such order' }), { status: view ? 200 : 404 });
  };
  const shop = createOutsideShop({
    serverUrl: 'http://127.0.0.1:1',
    token: TOKEN,
    payee: PAYEE,
    amount: AMOUNT,
    company: company.address,
    tokenFacts: { decimals: 6, name: chain.domainName, version: chain.tokenVersion, path2Unavailable: null },
    shopName: 'Bark & Mortar',
    companyName: 'Shiba Supply Co.',
    describe: ['a line'],
    transport,
    fetchImpl,
    ...extra,
  });
  return { shop, asked };
}
const settlingView = { order_id: 'ord_0001', state: 'settling', item: 'Squeaky Bone', quantity: 1, amount_text: '0.25', transaction: settledHash, authorization: auth1, failures: ['settlement_pending'], reason: 'x402 answered settlement_pending.' };
const s1 = shopWith({ ord_0001: settlingView });
t.check('it settles, holds no catalogue of its own and describes itself by the lines it was given', s1.shop.settles === true && s1.shop.describeLines().join() === 'a line' && s1.shop.path2Unavailable === null);
node.settings.hideReceipts = true;
const notYet = await s1.shop.lookForSettlement('ord_0001');
t.check('while the node has no receipt, the order is still settling', notYet.state === 'settling' && notYet.block === null && notYet.transaction === settledHash);
node.settings.hideReceipts = false;
const foundIt = await s1.shop.lookForSettlement('ord_0001');
t.check("when the receipt is there and the engine's checks hold, the order is paid, with its block, and no receipt from x402", foundIt.state === 'paid' && /^\d+$/.test(foundIt.block) && /none \(x402's server was not told/.test(foundIt.receiptId) && /x402's server was not told/.test(foundIt.reason), JSON.stringify(foundIt));
t.check('it asked the adapter GET /orders/<id> only', s1.asked.every((a) => a === 'GET /orders/ord_0001'));
const s2 = shopWith({ ord_0001: { ...settlingView, authorization: { ...auth1, from: labelAddress('another payer') } } });
const wrongPayer = await s2.shop.lookForSettlement('ord_0001');
t.check("a transaction whose receipt does not pay the order's authorization is not taken as payment", wrongPayer.state === 'refused' && /does not pay the order/.test(wrongPayer.reason), JSON.stringify(wrongPayer));
const s3 = shopWith({ ord_0001: { ...settlingView, authorization: null } });
t.check('without the authorization the run cannot check the receipt, and says so', (await s3.shop.lookForSettlement('ord_0001')).state === 'refused');
const s4 = shopWith({ ord_0001: { ...settlingView, state: 'paid', failures: [], reason: null } });
const paidFacts = await s4.shop.settlementOf('ord_0001');
t.check("an order the adapter reports paid has x402's receipt id", paidFacts.state === 'paid' && paidFacts.receiptId === 'rcpt_ord_0001');
t.check('an order the adapter does not know answers null', (await shopWith({}).shop.settlementOf('ord_0009')) === null);
t.check('orders() lists what was read', s4.shop.orders().length === 1 && s4.shop.orders()[0].state === 'paid');
t.check("an open order with x402's refusals names them", (await shopWith({ ord_0001: { ...settlingView, state: 'offered', reason: null, failures: ['invalid_exact_evm_signature'] } }).shop.settlementOf('ord_0001')).reason === 'x402 refused the payment: invalid_exact_evm_signature');
// The run's own reading of an order x402 reported as paid (confirmPaid), the same lookup and checks as above.
const paidView = { ...settlingView, state: 'paid', failures: [], reason: null };
const p1 = shopWith({ ord_0001: paidView });
await p1.shop.settlementOf('ord_0001');
t.check('ordersPaidByX402 lists the orders the adapter reports paid', p1.shop.ordersPaidByX402().join() === 'ord_0001');
const confirmed = await p1.shop.confirmPaid('ord_0001', { payer: payer.address });
t.check(
  "confirmPaid: x402's paid order is confirmed by this run's own reading of the receipt (success, from the company, to the token, the Transfer, the authorization used)",
  confirmed.valid && /this run's own reading confirms it: transaction 0x[0-9a-f]{64}, block \d+, sent by the company's account .* succeeded, moved exactly the amount from the payer to the payee, and the token reports the authorization as used/.test(confirmed.sentence),
  confirmed.sentence,
);
const receiptsBefore = node.requests.filter((r) => r.method === 'eth_getTransactionReceipt').length;
const p1b = shopWith({ ord_0001: paidView });
await p1b.shop.settlementOf('ord_0001');
await p1b.shop.confirmPaid('ord_0001');
t.check('confirmPaid asks the node exactly one eth_getTransactionReceipt', node.requests.filter((r) => r.method === 'eth_getTransactionReceipt').length === receiptsBefore + 1);
const OTHER = labelAddress('p32-5d check another payee');
node.settings.alterReceipt = (r) => r && { ...r, logs: r.logs.map((log) => ({ ...log, topics: log.topics.map((topic, i) => (i === 2 ? `0x${OTHER.slice(2).toLowerCase().padStart(64, '0')}` : topic)) })) };
const otherPayee = await p1.shop.confirmPaid('ord_0001');
node.settings.alterReceipt = (r) => r && { ...r, status: '0x0' };
const revertedReceipt = await p1.shop.confirmPaid('ord_0001');
node.settings.alterReceipt = (r) => r && { ...r, from: labelAddress('p32-5d check another sender') };
const otherSender = await p1.shop.confirmPaid('ord_0001');
node.settings.alterReceipt = (r) => r && { ...r, transactionHash: `0x${'cd'.repeat(32)}` };
const otherHash = await p1.shop.confirmPaid('ord_0001');
node.settings.alterReceipt = null;
node.settings.hideReceipts = true;
const noReceipt = await p1.shop.confirmPaid('ord_0001');
node.settings.hideReceipts = false;
t.check(
  'confirmPaid does not confirm a receipt whose Transfer pays another payee, a reverted receipt, one sent by another account, the receipt of another transaction, or no receipt',
  !otherPayee.valid && /holds no Transfer of exactly the amount/.test(otherPayee.sentence) &&
    !revertedReceipt.valid && /reverted, so it moved nothing/.test(revertedReceipt.sentence) &&
    !otherSender.valid && /was not sent by the merchant's submitter/.test(otherSender.sentence) &&
    !otherHash.valid && /the receipt of another transaction/.test(otherHash.sentence) &&
    !noReceipt.valid && /has no receipt for transaction/.test(noReceipt.sentence),
  [otherPayee, revertedReceipt, otherSender, otherHash, noReceipt].map((r) => r.sentence).join(' || '),
);
t.check(
  'confirmPaid does not confirm an order whose authorization is from another account than the one the wallet connected, nor an order not reported paid',
  !(await p1.shop.confirmPaid('ord_0001', { payer: labelAddress('p32-5d check another payer') })).valid &&
    !(await shopWith({ ord_0001: settlingView }).shop.confirmPaid('ord_0001')).valid,
);

// The token's state is read as of the block that included the transaction, never at 'latest' (phase 33, slice
// p33-22e; the demonstration's shop has the same rules since slice p33-22c). The demonstration's stand-in for a node
// whose servers are not at the same block (stand-ins/lagging-node.mjs) is put in front of this check's node, over a
// view of the stand-in chain that holds the one settlement (settledHash) and whose newest block is its block, as in
// pass p33-22b: 'latest' answers the authorization's state as of the block before, a read at a block number as of
// that block, and it can refuse such reads ("header not found") or report an older newest block for a while.
const settledRaw = chain.receipts.get(settledHash.toLowerCase());
const SETTLED_AT = BigInt(settledRaw.blockNumber);
const SETTLED_TAG = '0x' + SETTLED_AT.toString(16);
const laggingChainView = {
  token: TOKEN,
  receipts: new Map([[settledHash.toLowerCase(), settledRaw]]),
  get blockNumber() {
    return SETTLED_AT;
  },
  transport,
};
/** An outside shop reading through a lagging node; its waits between attempts are recorded, never slept. */
function laggingShop(views, nodeOptions = {}, wait = STATE_READ_WAIT) {
  const lag = createLaggingNode(nodeOptions);
  const pauses = [];
  const { shop } = shopWith(views, { transport: lag.make(laggingChainView), stateReadWait: { ...wait, sleep: async (ms) => void pauses.push(ms) } });
  return { shop, record: lag.record, pauses };
}
const atReceiptBlock = (record, tag = SETTLED_TAG) => record.stateReads.length > 0 && record.stateReads.every((r) => r.tag === tag);
const NOT_A_REFUSAL = /refus|not found|can no longer be paid|does not pay|did not pay|did not settle/i;
/** The words of a sentence outside the node's own error text it quotes ("header not found"). */
const ownWords = (sentence) => String(sentence).split(HEADER_NOT_FOUND).join('');
const authorizationStateData = (nonce) => ERC3009_AUTHORIZATION_STATE_SELECTOR + addressWord(auth1.from) + nonce.slice(2);
const latestWord = await laggingShopTransportRead('latest');
const atBlockWord = await laggingShopTransportRead(SETTLED_TAG);
async function laggingShopTransportRead(tag) {
  const lag = createLaggingNode();
  return BigInt(await lag.make(laggingChainView)('eth_call', [{ to: TOKEN, data: authorizationStateData(auth1.nonce) }, tag]));
}
t.check(
  "the stand-in plays the case of pass p33-22b: through it the authorization reads unused at 'latest' and used as of the settlement's block",
  latestWord === 0n && atBlockWord === 1n,
  `latest ${latestWord}, at block ${SETTLED_AT} ${atBlockWord}`,
);

// 'latest' one block behind, the receipt's block served: confirmed and paid, each read at the receipt's block.
const lagPaid = laggingShop({ ord_0001: paidView });
await lagPaid.shop.settlementOf('ord_0001');
const lagConfirmed = await lagPaid.shop.confirmPaid('ord_0001', { payer: payer.address });
t.check(
  "with 'latest' a block behind, confirmPaid confirms x402's paid order: the state was read once, as of the receipt's block, without waiting",
  lagConfirmed.valid && lagPaid.record.stateReads.length === 1 && atReceiptBlock(lagPaid.record) && lagPaid.pauses.length === 0 && new RegExp(`block ${SETTLED_AT}, sent by the company's account`).test(lagConfirmed.sentence),
  `${lagConfirmed.sentence} | ${show(lagPaid.record)}`,
);
const lagSettling = laggingShop({ ord_0001: settlingView });
const lagFound = await lagSettling.shop.lookForSettlement('ord_0001');
t.check(
  "with 'latest' a block behind, a transaction x402 left settling is found and the order paid, its state read as of the receipt's block",
  lagFound.state === 'paid' && lagFound.block === String(SETTLED_AT) && lagFound.includedIn === null && atReceiptBlock(lagSettling.record),
  `${show(lagFound)} | ${show(lagSettling.record)}`,
);
t.check('the node is asked for its newest block before each read of the state', lagPaid.record.headQuestions === 1 && lagSettling.record.headQuestions === 1, show([lagPaid.record, lagSettling.record]));

// "header not found" three times, then served.
const lagHeader = laggingShop({ ord_0001: paidView }, { cannotServe: (r) => r.refusedReads < 3 });
await lagHeader.shop.settlementOf('ord_0001');
const headerConfirmed = await lagHeader.shop.confirmPaid('ord_0001');
t.check(
  'a node that answers "header not found" three times and then serves the block: confirmPaid confirms the order, after three waits of 2 seconds, every read at the receipt\'s block',
  headerConfirmed.valid && lagHeader.record.refusedReads === 3 && lagHeader.record.stateReads.length === 4 && atReceiptBlock(lagHeader.record) && lagHeader.pauses.join() === '2000,2000,2000',
  `${headerConfirmed.sentence} | ${show(lagHeader.record)} | ${lagHeader.pauses.join()}`,
);

// The node's newest block behind, then caught up: no read while it is behind.
const lagHead = laggingShop({ ord_0001: paidView }, { headBehind: (r) => r.headQuestions <= 2 });
await lagHead.shop.settlementOf('ord_0001');
const headConfirmed = await lagHead.shop.confirmPaid('ord_0001');
t.check(
  "a node whose newest block is behind the receipt's for two questions: the state is not read until it has caught up, then the order is confirmed",
  headConfirmed.valid && lagHead.record.headQuestions === 3 && lagHead.record.stateReads.length === 1 && atReceiptBlock(lagHead.record) && lagHead.pauses.join() === '2000,2000',
  `${headConfirmed.sentence} | ${show(lagHead.record)} | ${lagHead.pauses.join()}`,
);
const lagHeadLook = laggingShop({ ord_0001: settlingView }, { headBehind: () => true });
const headLook = await lagHeadLook.shop.lookForSettlement('ord_0001');
t.check(
  "...and at a look while the node's newest block is behind, no read is made and the order stays settling, included in the receipt's block",
  headLook.state === 'settling' && headLook.includedIn === String(SETTLED_AT) && lagHeadLook.record.stateReads.length === 0 && /newest block was \d+, before block \d+/.test(headLook.unconfirmed ?? ''),
  `${show(headLook)} | ${show(lagHeadLook.record)}`,
);

// Never served within the bound: not refused, nothing kept as a refusal, a later reading pays.
let serving = false;
const lagNever = laggingShop({ ord_0001: paidView }, { cannotServe: () => !serving });
await lagNever.shop.settlementOf('ord_0001');
const neverConfirmed = await lagNever.shop.confirmPaid('ord_0001');
t.check(
  `a block the node never serves within the bound: confirmPaid tries ${STATE_READ_WAIT.attempts} times, ${STATE_READ_WAIT.intervalMs} ms apart, and does not confirm the order`,
  !neverConfirmed.valid && lagNever.record.refusedReads === STATE_READ_WAIT.attempts && lagNever.pauses.length === STATE_READ_WAIT.attempts - 1 && lagNever.pauses.every((ms) => ms === STATE_READ_WAIT.intervalMs) && atReceiptBlock(lagNever.record),
  `${show(lagNever.record)} | ${lagNever.pauses.length}`,
);
t.check(
  "...and its words say the transaction was included and the reading is not established, never that it was refused, not found or did not pay",
  new RegExp(`included in block ${SETTLED_AT} with a receipt that shows success`).test(neverConfirmed.sentence) &&
    /could not read the token's state of the authorization as of that block \(16 attempt\(s\) over about 30 seconds; the last reason: RPC error -32000: header not found \(eth_call\)\)/.test(neverConfirmed.sentence) &&
    /whether it is paid is not established/.test(neverConfirmed.sentence) &&
    !NOT_A_REFUSAL.test(ownWords(neverConfirmed.sentence)),
  neverConfirmed.sentence,
);
serving = true;
const laterConfirmed = await lagNever.shop.confirmPaid('ord_0001');
t.check('...and once the node serves the block, the same order is confirmed by the next reading', laterConfirmed.valid, laterConfirmed.sentence);

serving = false;
const lagNeverLook = laggingShop({ ord_0001: settlingView }, { cannotServe: () => !serving });
const look1 = await lagNeverLook.shop.lookForSettlement('ord_0001');
const look2 = await lagNeverLook.shop.lookForSettlement('ord_0001');
const viewNotYet = await lagNeverLook.shop.settlementOf('ord_0001');
t.check(
  "a look at an order x402 left settling, whose block the node does not serve: one read at the receipt's block, no wait, the order still settling with includedIn and the last reason, as the run's wait reads them",
  look1.state === 'settling' && look1.includedIn === String(SETTLED_AT) && look1.unconfirmed === HEADER_NOT_FOUND && look1.block === null &&
    look2.state === 'settling' && look2.includedIn === String(SETTLED_AT) &&
    viewNotYet.state === 'settling' && viewNotYet.includedIn === String(SETTLED_AT) &&
    lagNeverLook.record.refusedReads === 2 && lagNeverLook.pauses.length === 0 && atReceiptBlock(lagNeverLook.record),
  `${show(look1)} | ${show(lagNeverLook.record)}`,
);
t.check(
  "...and the order's reason says it was found included and is not established yet, not that it was refused",
  new RegExp(`found transaction ${settledHash} included in block ${SETTLED_AT}`).test(look1.reason) && /not established yet: it is neither paid nor shown unpaid/.test(look1.reason) && !NOT_A_REFUSAL.test(ownWords(look1.reason)) &&
    lagNeverLook.shop.orders()[0].state === 'settling',
  look1.reason,
);
{
  // "Included in block N" is said only of an order x402's own view still shows settling.
  const views = { ord_0001: settlingView };
  const lag = createLaggingNode({ cannotServe: () => true });
  const { shop } = shopWith(views, { transport: lag.make(laggingChainView), stateReadWait: { ...STATE_READ_WAIT, sleep: async () => {} } });
  const before = await shop.lookForSettlement('ord_0001');
  views.ord_0001 = { ...paidView };
  const after = await shop.settlementOf('ord_0001');
  t.check(
    "...and once x402's own view no longer shows the order settling, the run's facts no longer say it was included and not confirmed",
    before.includedIn === String(SETTLED_AT) && after.state === 'paid' && after.includedIn === null && after.unconfirmed === null && after.receiptId === 'rcpt_ord_0001',
    show([before, after]),
  );
}
serving = true;
const look3 = await lagNeverLook.shop.lookForSettlement('ord_0001');
t.check(
  '...and nothing was kept as a refusal: the next look, once the block is served, pays the order, and includedIn is gone',
  look3.state === 'paid' && look3.block === String(SETTLED_AT) && look3.includedIn === null && look3.unconfirmed === null && /engine's checks of its receipt held/.test(look3.reason) && atReceiptBlock(lagNeverLook.record),
  show(look3),
);

// A node that answers the state read with something that is not one 32-byte word (the engine's
// decodeAuthorizationState then throws): a read not made, as in the demonstration's shop; never a refusal, never thrown.
{
  let garbled = true;
  const lag = createLaggingNode();
  const inner = lag.make(laggingChainView);
  const garbling = async (method, params) => {
    const answer = await inner(method, params);
    return garbled && method === 'eth_call' ? '0x' : answer;
  };
  const pauses = [];
  const wait = { ...STATE_READ_WAIT, sleep: async (ms) => void pauses.push(ms) };
  const { shop: lookShop } = shopWith({ ord_0001: settlingView }, { transport: garbling, stateReadWait: wait });
  const garbledLook = await lookShop.lookForSettlement('ord_0001');
  const { shop: paidShop } = shopWith({ ord_0001: paidView }, { transport: garbling, stateReadWait: wait });
  await paidShop.settlementOf('ord_0001');
  const garbledConfirm = await paidShop.confirmPaid('ord_0001');
  garbled = false;
  const garbledLater = await lookShop.lookForSettlement('ord_0001');
  t.check(
    'a state read answered with something that is not one 32-byte word is not established yet: the look leaves the order settling, included in its block, confirmPaid says it is not established, and a later look pays',
    garbledLook.state === 'settling' && garbledLook.includedIn === String(SETTLED_AT) && /did not return one 32-byte word/.test(garbledLook.unconfirmed ?? '') &&
      !garbledConfirm.valid && /whether it is paid is not established/.test(garbledConfirm.sentence) && !NOT_A_REFUSAL.test(garbledConfirm.sentence) && pauses.length === STATE_READ_WAIT.attempts - 1 &&
      garbledLater.state === 'paid' && atReceiptBlock(lag.record),
    `${show(garbledLook)} | ${garbledConfirm.sentence} | ${show(garbledLater)}`,
  );
}

// A node that does not answer the question for its newest block (an error, twice), then does: a read not made, tried
// again within the bound; never thrown and never a refusal.
{
  let failures = 2;
  const lag = createLaggingNode();
  const inner = lag.make(laggingChainView);
  const headFailing = async (method, params) => {
    if (method === 'eth_blockNumber' && failures > 0) {
      failures -= 1;
      throw new Error('the node did not answer eth_blockNumber');
    }
    return inner(method, params);
  };
  const pauses = [];
  const { shop } = shopWith({ ord_0001: paidView }, { transport: headFailing, stateReadWait: { ...STATE_READ_WAIT, sleep: async (ms) => void pauses.push(ms) } });
  await shop.settlementOf('ord_0001');
  let thrown = null;
  const confirmed = await shop.confirmPaid('ord_0001').catch((error) => { thrown = String(error?.message ?? error); return null; });
  t.check(
    'a node that fails the question for its newest block twice, then answers: confirmPaid does not throw, waits twice and confirms the order, with one state read, at the receipt\'s block',
    thrown === null && confirmed?.valid === true && pauses.length === 2 && pauses.every((ms) => ms === STATE_READ_WAIT.intervalMs) && lag.record.stateReads.length === 1 && atReceiptBlock(lag.record),
    `${thrown} | ${confirmed?.sentence} | ${show(pauses)}`,
  );
}

// A state that is really unused at that block is still refused, at once. The order's authorization has another
// nonce, which the token never marked used, so the receipt passes every other check and the read says unused.
const unusedAuth = { ...auth1, nonce: toHex(new Uint8Array(crypto.randomBytes(32))) };
const lagUnused = laggingShop({ ord_0001: { ...paidView, authorization: unusedAuth } });
await lagUnused.shop.settlementOf('ord_0001');
const unusedConfirmed = await lagUnused.shop.confirmPaid('ord_0001');
const lagUnusedLook = laggingShop({ ord_0001: { ...settlingView, authorization: unusedAuth } });
const unusedLook = await lagUnusedLook.shop.lookForSettlement('ord_0001');
t.check(
  "a state that is unused as of the receipt's block is not taken as payment, at the first read, without waiting: confirmPaid does not confirm it and a look refuses the order",
  !unusedConfirmed.valid && /does not pay the order: The token does not report the authorization as used/.test(unusedConfirmed.sentence) && lagUnused.record.stateReads.length === 1 && atReceiptBlock(lagUnused.record) && lagUnused.pauses.length === 0 &&
    unusedLook.state === 'refused' && /does not report the authorization as used/.test(unusedLook.reason) && atReceiptBlock(lagUnusedLook.record),
  `${unusedConfirmed.sentence} | ${show(unusedLook)}`,
);
// The same, for a receipt that names the block before the one whose state holds the settlement.
node.settings.alterReceipt = (r) => r && { ...r, blockNumber: '0x' + (SETTLED_AT - 1n).toString(16) };
const lagEarly = laggingShop({ ord_0001: paidView });
await lagEarly.shop.settlementOf('ord_0001');
const earlyConfirmed = await lagEarly.shop.confirmPaid('ord_0001');
node.settings.alterReceipt = null;
t.check(
  "the read is made at the block the receipt names: one that names the block before reads the authorization unused there and is not confirmed",
  !earlyConfirmed.valid && /The token does not report the authorization as used/.test(earlyConfirmed.sentence) && atReceiptBlock(lagEarly.record, '0x' + (SETTLED_AT - 1n).toString(16)),
  `${earlyConfirmed.sentence} | ${show(lagEarly.record)}`,
);
// A receipt that fails the engine's checks is answered at once: the state is not read at all.
node.settings.alterReceipt = (r) => r && { ...r, status: '0x0' };
const lagReverted = laggingShop({ ord_0001: paidView }, { cannotServe: () => true });
await lagReverted.shop.settlementOf('ord_0001');
const revertedLag = await lagReverted.shop.confirmPaid('ord_0001');
node.settings.alterReceipt = null;
t.check(
  'a reverted receipt is not confirmed at the first attempt, with no state read and no wait, even from a node that serves no block',
  !revertedLag.valid && /reverted, so it moved nothing/.test(revertedLag.sentence) && lagReverted.record.stateReads.length === 0 && lagReverted.record.headQuestions === 0 && lagReverted.pauses.length === 0,
  revertedLag.sentence,
);

// A receipt that does not name its block is taken as not found yet: no read, nothing kept.
for (const [label, value] of [['null', null], ['missing', undefined], ['a decimal string', String(SETTLED_AT)], ["'latest'", 'latest'], ['a bare "0x"', '0x']]) {
  node.settings.alterReceipt = (r) => {
    if (!r) return r;
    const copy = { ...r, blockNumber: value };
    if (value === undefined) delete copy.blockNumber;
    return copy;
  };
  const lagNoBlock = laggingShop({ ord_0001: settlingView });
  const noBlockLook = await lagNoBlock.shop.lookForSettlement('ord_0001');
  const lagNoBlockPaid = laggingShop({ ord_0001: paidView });
  await lagNoBlockPaid.shop.settlementOf('ord_0001');
  const noBlockConfirmed = await lagNoBlockPaid.shop.confirmPaid('ord_0001');
  node.settings.alterReceipt = null;
  const afterLook = await lagNoBlock.shop.lookForSettlement('ord_0001');
  t.check(
    `a receipt whose block number is ${label} is taken as not found yet: the order stays settling with no includedIn, confirmPaid does not confirm it, no state is read, and a later look with a full receipt pays`,
    noBlockLook.state === 'settling' && noBlockLook.includedIn === null && noBlockLook.block === null &&
      !noBlockConfirmed.valid && /receipt for transaction 0x[0-9a-f]{64} does not name its block, so it is taken as not found yet$/.test(noBlockConfirmed.sentence) &&
      lagNoBlockPaid.record.stateReads.length === 0 && lagNoBlockPaid.record.headQuestions === 0 &&
      afterLook.state === 'paid' && atReceiptBlock(lagNoBlock.record),
    `${show(noBlockLook)} | ${noBlockConfirmed.sentence} | ${show(afterLook)}`,
  );
}

// The default bound is the demonstration's (16 attempts, 2 seconds apart): one real wait of about 2 seconds.
{
  const lag = createLaggingNode({ cannotServe: (r) => r.refusedReads < 1 });
  const { shop } = shopWith({ ord_0001: paidView }, { transport: lag.make(laggingChainView) });
  await shop.settlementOf('ord_0001');
  const started = Date.now();
  const answer = await shop.confirmPaid('ord_0001');
  const waited = Date.now() - started;
  t.check(
    `without a stateReadWait the bound is the demonstration's STATE_READ_WAIT (${STATE_READ_WAIT.attempts} attempts, ${STATE_READ_WAIT.intervalMs} ms apart): a block refused once is read again after about 2 seconds`,
    STATE_READ_WAIT.attempts === 16 && STATE_READ_WAIT.intervalMs === 2000 && answer.valid && lag.record.refusedReads === 1 && waited >= 1900 && waited < 10_000,
    `${waited} ms`,
  );
  t.check('a stateReadWait without an attempt is refused', /needs at least one attempt/.test(String((() => { try { shopWith({}, { stateReadWait: { attempts: 0, intervalMs: 1 } }); return ''; } catch (error) { return error.message; } })())));
}

// The connections that carry these reads: the run's read-only node connection (the outside shop's transport) sends
// eth_blockNumber and an eth_call at a block number as they are; x402's forwarder, which the outside shop does not
// use, would pass both too.
{
  const sent = [];
  const readOnly = createReadOnlyNode({
    url: 'http://127.0.0.1:1',
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: body.method === 'eth_blockNumber' ? SETTLED_TAG : '0x' + word(1) }), { status: 200 });
    },
  });
  const head = await readOnly.transport('eth_blockNumber', []);
  await readOnly.transport('eth_call', [{ to: TOKEN, data: authorizationStateData(auth1.nonce) }, SETTLED_TAG]);
  t.check(
    "the run's read-only node connection allows eth_blockNumber and eth_call, and sends an eth_call's block number unchanged",
    READ_METHODS.includes('eth_blockNumber') && READ_METHODS.includes('eth_call') && head === SETTLED_TAG && sent.length === 2 && sent[1].method === 'eth_call' && sent[1].params[1] === SETTLED_TAG,
    show(sent),
  );
  const forwardedCall = readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: TOKEN, data: '0x' }, SETTLED_TAG] }));
  const forwardedHead = readForwardRequest(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }));
  t.check("x402's forwarder passes eth_blockNumber and an eth_call at a block number on unchanged (it is not on the outside shop's path)", forwardedCall.ok && forwardedCall.request.params[1] === SETTLED_TAG && forwardedHead.ok, show([forwardedCall, forwardedHead]));
}
await node.close();

// ---------------------------------------------------------------------------
t.section("Lines of sandboxed processes, the signer's own output, and the pairing link (processes.mjs, real-run.mjs)");
// ---------------------------------------------------------------------------

t.check("the characters a child's line may not carry as they are are exactly the set task.mjs refuses in a task", LINE_HIDDEN_OR_CONTROL.source === HIDDEN_OR_CONTROL.source && LINE_HIDDEN_OR_CONTROL.flags === HIDDEN_OR_CONTROL.flags);
t.check('visibleLine writes them as [U+XXXX] and keeps everything else', visibleLine('a\rb\u001b[2K\u202ec … "d"') === 'a[U+000D]b[U+001B][2K[U+202E]c … "d"');
{
  const KIT_OUT = path.join(TMP, 'kit-out');
  fs.mkdirSync(KIT_OUT);
  const kit = createKit({ runDir: TMP, W: TMP, OUT: KIT_OUT, nodeDir: path.dirname(path.dirname(NODE)) });
  const fakeHash = `0x${'fa'.repeat(32)}`;
  const realHash = `0x${'ab'.repeat(32)}`;
  const forging = [
    `process.stdout.write(${JSON.stringify(`[signer] SENT request 1: transaction ${fakeHash}, accepted by the node (settlement 1 of at most 2).\n`)});`,
    `process.stderr.write(${JSON.stringify(`\r[signer] SENT request 2: transaction ${fakeHash}\u001b[2K\n\u202eFORGED\n`)});`,
  ].join('\n');
  const facilitatorLike = kit.track('A facilitator', spawn(NODE, ['-e', forging], { stdio: ['ignore', 'pipe', 'pipe'] }), { sandboxed: true });
  const signerLike = kit.track('A signer', spawn(NODE, ['-e', `console.log(${JSON.stringify(`[signer] SENT request 1: transaction ${realHash}, accepted by the node (settlement 1 of at most 2).`)})`], { stdio: ['ignore', 'pipe', 'pipe'] }));
  await facilitatorLike.done;
  await signerLike.done;
  const prefix = sandboxedPrefix('A facilitator');
  const kept = fs.readFileSync(path.join(KIT_OUT, 'A facilitator.log'), 'utf8');
  t.check(
    "every line of a sandboxed process is shown and kept behind its prefix, with its control characters made visible, and its texts keep the line without the prefix",
    facilitatorLike.lines.length === 3 &&
      facilitatorLike.lines.every((l) => l.startsWith(prefix)) &&
      facilitatorLike.lines.includes(`${prefix}[U+000D][signer] SENT request 2: transaction ${fakeHash}[U+001B][2K`) &&
      facilitatorLike.lines.includes(`${prefix}[U+202E]FORGED`) &&
      facilitatorLike.texts.includes(`[signer] SENT request 1: transaction ${fakeHash}, accepted by the node (settlement 1 of at most 2).`) &&
      kept.split('\n').filter(Boolean).every((l) => l.startsWith(prefix)) &&
      !/[\r\u001b\u202e]/.test(kept),
    facilitatorLike.lines.join(' || '),
  );
  t.check("a process of this project's own (not sandboxed) keeps its lines without a prefix", signerLike.lines[0]?.startsWith('[signer] SENT request 1:') && signerLike.prefix === '');
  let refused = null;
  try {
    transactionsSentBySigner(facilitatorLike);
  } catch (error) {
    refused = error.message;
  }
  const sent = transactionsSentBySigner(signerLike);
  t.check(
    'a forged "[signer] SENT" line on a sandboxed process\'s output does not count as sent: the check reads the signer\'s own output only, and refuses a sandboxed one',
    /the signer's own output only/.test(refused ?? '') && sent.size === 1 && sent.has(realHash) && !sent.has(fakeHash),
    `${refused}; ${[...sent].join()}`,
  );
}
{
  const client = createStandInWalletConnectClient({ account: payer.address });
  const { uri } = await client.connect({ requiredNamespaces: {} });
  const topic = /^wc:([0-9a-f]{64})@2/.exec(uri)?.[1];
  const shown = [];
  const kept = [];
  await pairingDisplay({ toConsole: (l) => shown.push(l), toLog: (l) => kept.push(l), payer: 'regular' })(uri);
  t.check(
    "the pairing lines, with the stand-in client's link, go to the console only; the kept log gets one line that says so and holds no \"wc:\" link or pairing topic",
    Boolean(topic) && shown.includes(uri) && kept.length === 1 && kept[0] === PAIRING_NOT_KEPT && !kept.some((l) => /wc:[0-9a-fA-F]{64}/.test(l) || l.includes(`wc:${topic}`)),
    `${kept.join(' | ')}`,
  );
  const mainSource = fs.readFileSync(path.join(HERE, 'real-run.mjs'), 'utf8');
  const mainBody = mainSource.slice(mainSource.indexOf('export async function main('));
  t.check(
    "the real mode's main shows the pairing link through pairingDisplay, to the console (print) only, and writes only the one line to run.log",
    /showPairingLink: pairingDisplay\(\{ toConsole: print, toLog: \(line\) => runLog\.write\(`\$\{line\}\\n`\), payer: real\.payer \}\)/.test(mainBody) && !/pairingLines\(/.test(mainBody),
  );
}


// ---------------------------------------------------------------------------
t.section("The real mode's options, banner and dry run (real-options.mjs, real-run.mjs)");
// ---------------------------------------------------------------------------

/** A run folder with the shape of p32-5b's: package files and dist folders only, no code. */
function fakeRunDir(root) {
  const pkg = path.join(root, 'src/typescript/packages');
  for (const [name, dir] of [['@x402/core', 'core'], ['@x402/evm', 'mechanisms/evm'], ['@x402/express', 'http/express'], ['@x402/extensions', 'extensions']]) {
    fs.mkdirSync(path.join(pkg, dir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(pkg, dir, 'package.json'), JSON.stringify({ name, version: '0.0.0-check-fake' }));
  }
  for (const [dir, version] of [['http/express/node_modules/express', '4.22.3'], ['mechanisms/evm/node_modules/viem', '2.48.11']]) {
    fs.mkdirSync(path.join(pkg, dir), { recursive: true });
    fs.writeFileSync(path.join(pkg, dir, 'package.json'), JSON.stringify({ name: path.basename(dir), version }));
  }
  return root;
}
const runDir = fakeRunDir(path.join(TMP, 'run'));
const realUrlFile = path.join(TMP, 'real-node-url.txt');
fs.writeFileSync(realUrlFile, `https://sepolia.node.invalid/v1/${PATH_MARK}\n`, { mode: 0o600 });
const realKeyFile = path.join(TMP, 'real.key');
fs.writeFileSync(realKeyFile, 'this file is not read by the checks of the options, so it need not hold a key\n', { mode: 0o600 });
const FAKE_PROJECT_ID = '0'.repeat(32);
const argv = [
  '--run-dir', runDir, '--node-url-file', realUrlFile, '--company-key-file', realKeyFile, '--company-address', company.address,
  '--token', TOKEN, '--payee', PAYEE, '--payer', 'regular', '--wc-project-id', FAKE_PROJECT_ID,
];
const parsed = parseRealArguments(argv);
t.check('the options are read', parsed.ok && parsed.options.payer === 'regular' && parsed.options.feeCap === null && parsed.options.dryRun === false);
t.check('--dry-run takes no value', parseRealArguments([...argv, '--dry-run']).options?.dryRun === true);
t.check('an unknown option is refused', /"--send" is not an option/.test(parseRealArguments([...argv, '--send']).reason ?? ''));
t.check('an option given twice is refused', /--payer is given twice/.test(parseRealArguments([...argv, '--payer', 'smart']).reason ?? ''));
t.check('an option without its value is refused', /--fee-cap needs a value/.test(parseRealArguments([...argv, '--fee-cap']).reason ?? '') && /--account needs a value/.test(parseRealArguments([...argv, '--account', '--dry-run']).reason ?? ''));
for (const name of REQUIRED) {
  const at = argv.indexOf(name);
  const without = [...argv.slice(0, at), ...argv.slice(at + 2)];
  t.check(`${name} is required`, parseRealArguments(without).reason === `${name} must be given`);
}
const checked = checkRealOptions(parsed.options);
t.check('the options are checked without reading the key', checked.ok && checked.real.nodeHost === 'sepolia.node.invalid' && checked.real.feeCapText === '0.002' && checked.real.maxSettlements === 2 && checked.real.projectIdSource === 'the project id given with --wc-project-id', JSON.stringify(checked.reason ?? checked.real?.nodeHost));
const fault = (change, expected, name) => {
  const r = checkRealOptions({ ...parsed.options, ...change });
  t.check(`refused: ${name}`, !r.ok && expected.test(r.reason) && !r.reason.includes(PATH_MARK), r.reason ?? 'accepted');
};
fault({ runDir: '/Users/someone/x402-ref-run' }, /must lie outside \/Users/, 'a run folder under /Users');
fault({ runDir: path.join(TMP, 'no-such-run') }, /there is no folder/, 'a run folder that does not exist');
fault({ runDir: TMP }, /@x402\/core is not built/, 'a run folder without the built packages');
const twoLines = path.join(TMP, 'two-lines.txt');
fs.writeFileSync(twoLines, 'https://a.invalid\nhttps://b.invalid\n');
fault({ nodeUrlFile: twoLines }, /must hold exactly one line/, 'a node-address file of two lines');
const plainHttp = path.join(TMP, 'plain-http.txt');
fs.writeFileSync(plainHttp, `http://node.invalid/${PATH_MARK}\n`);
fault({ nodeUrlFile: plainHttp }, /uses http:\/\/ for node\.invalid/, 'http:// to a node not on this Mac');
const openKey = path.join(TMP, 'open.key');
fs.writeFileSync(openKey, 'x\n', { mode: 0o644 });
fs.chmodSync(openKey, 0o644);
fault({ companyKeyFile: openKey }, /permissions are 644/, 'a key file others may read');
const linkKey = path.join(TMP, 'real-link.key');
fs.symlinkSync(realKeyFile, linkKey);
fault({ companyKeyFile: linkKey }, /is a symbolic link/, 'a key file that is a link');
fault({ companyKeyFile: path.join(TMP, 'none.key') }, /there is no file/, 'a key file that does not exist');
fault({ nodeUrlFile: realKeyFile, companyKeyFile: realKeyFile }, /name the same file/, 'the same file for both');
fault({ companyAddress: '0x12' }, /--company-address must be an address/, 'a company address that is not one');
fault({ token: 'usdc' }, /--token must be an address/, 'a token that is not an address');
fault({ payee: '' }, /--payee must be an address/, 'a payee that is not an address');
fault({ account: '0x1' }, /--account must be an address/, 'an account that is not an address');
fault({ payer: 'both' }, /--payer must be "regular" or "smart"/, 'a payer kind that does not exist');
fault({ feeCap: '0.5' }, /--fee-cap may be at most/, 'a fee cap above the most the submitter allows');
fault({ feeCap: 'lots' }, /--fee-cap must be an amount/, 'a fee cap that is not a number');
fault({ maxSettlements: '3' }, /max-settlements/, 'more than two settlements');
fault({ wcProjectId: 'my-id' }, /--wc-project-id must be "app"/, 'a project id of another shape');
const fakeRepo = path.join(TMP, 'repo');
fs.mkdirSync(path.join(fakeRepo, 'docs'), { recursive: true });
const inRepo = path.join(fakeRepo, 'docs', 'company.key');
fs.writeFileSync(inRepo, 'x\n', { mode: 0o600 });
t.check('a key file inside the repository (not in its secrets folder) is refused', /lies inside the repository/.test(keyFileMetadataProblem(inRepo, fakeRepo) ?? ''));
t.check('a key file outside the repository, the owner\'s, mode 600, is accepted by its place and kind', keyFileMetadataProblem(realKeyFile, fakeRepo) === null);
const banner = bannerLines({ ...checked.real, account: null });
t.check('the banner says a real transaction is sent, by whom, at most how many and at what worst-case fee', banner.some((l) => l.includes('THIS RUN SENDS A REAL TRANSACTION') && l.includes(company.address) && l.includes('at most 2 settlement(s)') && l.includes('at most 0.002 test ETH')));
t.check("the banner names x402's commit, the node's host only, and that the facilitator holds no key", banner.some((l) => l.includes(X402_COMMIT)) && banner.some((l) => l.includes('sepolia.node.invalid')) && !banner.some((l) => l.includes(PATH_MARK)) && banner.some((l) => l.includes('holds no key and cannot read the key file')));
t.check('the banner tells the regular payer how to connect, and never prints the project id', banner.some((l) => l.includes('Regular account (EOA)')) && !banner.some((l) => l.includes(FAKE_PROJECT_ID)));

// The dry run, in a child process that records every module it resolves and every connection it opens.
const probe = path.join(TMP, 'dry-run-probe.mjs');
fs.writeFileSync(
  probe,
  [
    "import { registerHooks } from 'node:module';",
    "import net from 'node:net';",
    'const loaded = [];',
    'registerHooks({ resolve(specifier, context, next) { const r = next(specifier, context); loaded.push(r.url); return r; } });',
    'let connections = 0;',
    'const original = net.Socket.prototype.connect;',
    'net.Socket.prototype.connect = function (...a) { connections += 1; return original.apply(this, a); };',
    'globalThis.fetch = async () => { connections += 1; throw new Error("no fetch in a dry run"); };',
    `const { main } = await import(${JSON.stringify(pathToFileURL(path.join(HERE, 'real-run.mjs')).href)});`,
    'const code = await main(process.argv.slice(2));',
    'console.log("PROBE " + JSON.stringify({ code, connections, loaded }));',
  ].join('\n'),
);
const dry = start(path.relative(HERE, probe), [...argv, '--dry-run']);
await dry.done;
const report = JSON.parse((dry.lines.find((l) => l.startsWith('PROBE ')) ?? 'PROBE {}').slice(6));
const printed = dry.lines.filter((l) => !l.startsWith('PROBE '));
t.check('the dry run ends with 0 after the banner and its last line', report.code === 0 && printed.some((l) => l.includes('THIS RUN SENDS A REAL TRANSACTION')) && printed[printed.length - 1] === "Dry run: the options are complete. The key file's place, kind, owner and permissions were checked; its content was not read. Nothing was contacted, no process was started, and no third-party code was loaded.", printed.slice(-1)[0]);
t.check('the dry run names each built package it found (by its package file only)', printed.filter((l) => /^Dry run: built package @x402\//.test(l)).length === 4);
t.check('the dry run opened no connection and called fetch never', report.connections === 0, String(report.connections));
const loadedFiles = (report.loaded ?? []).filter((u) => u.startsWith('file:'));
const fromRunDir = loadedFiles.filter((u) => u.startsWith(pathToFileURL(runDir).href));
const packagesLoaded = [...new Set(loadedFiles.map((u) => /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(u)?.[1]).filter(Boolean))].sort();
const forbidden = packagesLoaded.filter((name) => /^@x402\/|^@walletconnect\/|^viem$|^express$|^@anthropic-ai\//.test(name));
const repoRoot = path.resolve(HERE, '../../../..');
const outsideRepo = loadedFiles.filter((u) => !u.startsWith(pathToFileURL(repoRoot).href) && !u.startsWith(pathToFileURL(TMP).href));
t.check(
  "the dry run loaded nothing from x402's run folder, and none of x402's packages, viem, Express, WalletConnect's library or the model brain's kit",
  loadedFiles.length > 10 && fromRunDir.length === 0 && forbidden.length === 0,
  `from the run folder: ${fromRunDir.join(', ') || 'none'}; packages: ${packagesLoaded.join(', ') || 'none'}`,
);
console.log(`        (packages the dry run loaded, through the wallet's engine: ${packagesLoaded.join(', ') || 'none'})`);
t.check("every module it loaded is a built-in or a file of this repository (its own code and the engine's installed dependencies)", outsideRepo.length === 0, outsideRepo.join(', '));
t.check('the dry run printed neither the node address nor the project id, and the key file was not read (it holds no key, and the run did not mind)', !printed.some((l) => l.includes(PATH_MARK) || l.includes(FAKE_PROJECT_ID)));
const badDry = start(path.relative(HERE, probe), [...argv.filter((a) => a !== '--payer' && a !== 'regular'), '--dry-run']);
await badDry.done;
t.check('a missing option ends the command with 2 and the usage', badDry.lines.some((l) => l === 'Not started: --payer must be given.') && badDry.lines.some((l) => l.startsWith('usage: ')) && badDry.lines.some((l) => l.startsWith('PROBE {"code":2')));

t.finish();
// demo:agent-purchase end
