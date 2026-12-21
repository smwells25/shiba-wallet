// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The offline check of slices p32-5c and p32-5d (see README.md in this
// folder). It tests this project's own parts only and loads none of x402's
// code (nor viem nor Express): the stand-in JSON-RPC node against the stand-in
// chain, the adapter's mapping of Scout's routes, the facilitator wrapper's
// rules (the one network, the one chain; since p32-5d it holds no key and
// asks the settlement signer, whose rules check-x402-chain.mjs tests), and the
// sandbox profile's ports and denied files. The run with x402's reference
// code is run.mjs, which needs the p32-5b run folder and is not part of
// `npm test`.
//
// Usage: node scripts/prototypes/personal-agent/x402-reference/check-x402-reference.mjs
// It prints one line per check and ends with "N passed, M failed".

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StandInChain, labelAddress } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { createCounter } from '../../../../demo/agent-purchase/checks/harness.mjs';
import {
  evmAccountFromPrivateKey,
  isValidEvmPrivateKey,
  signEip1559,
  toHex,
  withEthereumV,
  x402SettlementCall,
  x402TransferAuthorizationDigest,
} from '../../../../demo/agent-purchase/engine.mjs';
import { BYTES_SELECTOR, VRS_SELECTOR, bytesFormOf, createStandInNode, revertData } from './stand-in-node.mjs';
// demo:agent-purchase end
// demo:agent-purchase begin
import {
  SEPOLIA,
  bodyRefusal,
  chainIdRefusal,
  formatEth,
  networkRefusal,
  settleLine,
  signatureKind,
  verifyLine,
} from './facilitator-policy.mjs';
import { createOrderBook, formatUnits, paymentOption, readShopConfig, readX402Header, x402Routes } from './shop-adapter.mjs';
import { portsOfProfile, sandboxProfile } from './sandbox-profile.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const t = createCounter('check-x402-reference');

function newKey() {
  for (;;) {
    const key = new Uint8Array(crypto.randomBytes(32));
    if (isValidEvmPrivateKey(key)) return key;
  }
}
const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const addressWord = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64');
const throws = (fn) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error.message;
  }
};

// ---------------------------------------------------------------------------
t.section('The stand-in node over the stand-in chain');
// ---------------------------------------------------------------------------

let now = Math.floor(Date.now() / 1000);
const chain = new StandInChain({ clock: () => now });
const TOKEN = chain.token;
const PAYEE = labelAddress('p32-5c check payee');
const payer = evmAccountFromPrivateKey(newKey(), 'p32-5c check payer');
const facilitator = evmAccountFromPrivateKey(newKey(), 'p32-5c check facilitator');
chain.setBalance(payer.address, 1_000_000n);
const node = createStandInNode({ chain, ethBalances: { [facilitator.address]: 5_000_000_000_000_000n } });
const rpc = async (method, params = []) => node.handle({ jsonrpc: '2.0', id: 1, method, params });

t.check('eth_chainId answers Sepolia', (await rpc('eth_chainId')).result === SEPOLIA.chainIdHex);
const unknown = await rpc('eth_sign', []);
t.check('a method it does not answer gets -32601 and is recorded', unknown.error?.code === -32601 && node.unanswered.includes('eth_sign'));
t.check("eth_getCode: the stand-in token's placeholder", (await rpc('eth_getCode', [TOKEN, 'latest'])).result === '0x6002');
t.check('eth_getCode: "0x" for an address without code', (await rpc('eth_getCode', [payer.address, 'latest'])).result === '0x');
t.check('eth_call to an address the chain does not know answers "0x"', (await rpc('eth_call', [{ to: '0xcA11bde05977b3631167028862bE2a173976CA11', data: '0x82ad56cb' }, 'latest'])).result === '0x');
const block = (await rpc('eth_getBlockByNumber', ['latest', false])).result;
t.check('eth_getBlockByNumber answers a block with a base fee', BigInt(block.baseFeePerGas) === 1_000_000_000n && block.number === `0x${chain.blockNumber.toString(16)}`);
t.check('eth_maxPriorityFeePerGas answers 0.1 gwei', BigInt((await rpc('eth_maxPriorityFeePerGas')).result) === 100_000_000n);
t.check('a batch is answered in order', (await node.handle([{ jsonrpc: '2.0', id: 7, method: 'eth_chainId' }, { jsonrpc: '2.0', id: 8, method: 'eth_blockNumber' }])).map((r) => r.id).join() === '7,8');

const req = { chainId: 11155111n, token: TOKEN, payTo: PAYEE, amount: 250_000n, tokenName: chain.domainName, tokenVersion: chain.tokenVersion, maxTimeoutSeconds: 300 };
function authorizationAt(n) {
  return { from: payer.address, to: PAYEE, value: '250000', validAfter: String(n - 30), validBefore: String(n + 300), nonce: toHex(new Uint8Array(crypto.randomBytes(32))) };
}
const auth = authorizationAt(now);
const signature = withEthereumV(payer.sign(x402TransferAuthorizationDigest(req, auth)));
const sigHex = toHex(signature).slice(2);
const vrsData =
  VRS_SELECTOR +
  addressWord(auth.from) +
  addressWord(auth.to) +
  word(auth.value) +
  word(auth.validAfter) +
  word(auth.validBefore) +
  auth.nonce.slice(2) +
  word(signature[64]) +
  sigHex.slice(0, 64) +
  sigHex.slice(64, 128);
const rewritten = bytesFormOf(vrsData);
t.check(
  "the (v, r, s) form is rewritten into exactly the engine's bytes form with r || s || v",
  rewritten.rewritten && rewritten.data === toHex(x402SettlementCall(TOKEN, auth, signature).data),
);
t.check('other data is left as it is', bytesFormOf(`${BYTES_SELECTOR}00`).data === `${BYTES_SELECTOR}00` && !bytesFormOf(`${BYTES_SELECTOR}00`).rewritten);
t.check('the (v, r, s) selector is that of the nine-argument function', VRS_SELECTOR === '0xe3ee160e');

const simulated = await rpc('eth_call', [{ to: TOKEN, data: vrsData }, 'latest']);
t.check('eth_call of a good (v, r, s) authorization succeeds with no data', simulated.result === '0x', JSON.stringify(simulated));
t.check('eth_estimateGas of it answers 90,000', BigInt((await rpc('eth_estimateGas', [{ from: facilitator.address, to: TOKEN, data: vrsData }])).result) === 90_000n);

function rawTx(fields) {
  return signEip1559(
    { chainId: 11155111n, nonce: 0n, maxPriorityFeePerGas: 100_000_000n, maxFeePerGas: 2_100_000_000n, gasLimit: 108_000n, to: TOKEN, value: 0n, data: new Uint8Array(Buffer.from(vrsData.slice(2), 'hex')), ...fields },
    facilitator,
  ).rawHex;
}
const otherChain = await rpc('eth_sendRawTransaction', [rawTx({ chainId: 1n })]);
t.check('a transaction for another chain is refused', /chain id 1 is not 11155111/.test(otherChain.error?.message ?? ''), JSON.stringify(otherChain));
const wrongNonce = await rpc('eth_sendRawTransaction', [rawTx({ nonce: 5n })]);
t.check("a nonce that is not the sender's next is refused", /nonce 5 is not the sender's next nonce 0/.test(wrongNonce.error?.message ?? ''), JSON.stringify(wrongNonce));
const tooDear = await rpc('eth_sendRawTransaction', [rawTx({ maxFeePerGas: 10n ** 15n })]);
t.check('a sender who cannot pay gas limit x max fee is refused', /less than gas limit x max fee/.test(tooDear.error?.message ?? ''), JSON.stringify(tooDear));
t.check('nothing was included by the refusals', node.transactions.length === 0 && chain.balanceOf(PAYEE) === 0n);

const sent = await rpc('eth_sendRawTransaction', [rawTx({})]);
const tx = node.transactions[0];
t.check('a good transaction is included under its own hash', typeof sent.result === 'string' && tx?.hash === sent.result);
t.check('it is recorded as sent from the signing key, in the (v, r, s) form', tx?.sender === facilitator.address && tx?.form === 'transferWithAuthorization (v, r, s)');
const receipt = (await rpc('eth_getTransactionReceipt', [sent.result])).result;
t.check(
  'its receipt: success, one Transfer log, the members a node adds',
  receipt?.status === '0x1' && receipt.logs.length === 1 && receipt.type === '0x2' && receipt.effectiveGasPrice === `0x${(1_100_000_000n).toString(16)}` && receipt.contractAddress === null,
  JSON.stringify(receipt),
);
t.check('0.25 moved from the payer to the payee', chain.balanceOf(PAYEE) === 250_000n && chain.balanceOf(payer.address) === 750_000n);
t.check("the sender's nonce counts up", BigInt((await rpc('eth_getTransactionCount', [facilitator.address, 'pending'])).result) === 1n);
t.check('the fee (60,000 gas x 1.1 gwei) is charged in test ETH', BigInt((await rpc('eth_getBalance', [facilitator.address, 'latest'])).result) === 5_000_000_000_000_000n - 60_000n * 1_100_000_000n);
const byHash = (await rpc('eth_getTransactionByHash', [sent.result])).result;
t.check('eth_getTransactionByHash answers the transaction as sent', byHash?.from === facilitator.address && byHash?.input === vrsData && byHash?.nonce === '0x0');

const replay = await rpc('eth_call', [{ to: TOKEN, data: vrsData }, 'latest']);
t.check(
  "a used authorization reverts as a node answers it: code 3, the reason, Error(string) as data",
  replay.error?.code === 3 && replay.error.message === 'execution reverted: authorization is used or canceled' && replay.error.data === revertData('authorization is used or canceled'),
  JSON.stringify(replay),
);
const replaySent = await rpc('eth_sendRawTransaction', [rawTx({ nonce: 1n })]);
const replayReceipt = (await rpc('eth_getTransactionReceipt', [replaySent.result])).result;
t.check('a transaction that reverts is still included, with status 0x0 and no log', replayReceipt?.status === '0x0' && replayReceipt.logs.length === 0 && chain.balanceOf(PAYEE) === 250_000n);
t.check('revertData encodes Error(string)', revertData('abc') === `0x08c379a0${word(32)}${word(3)}${'616263'.padEnd(64, '0')}`);

const listening = await node.listen(0);
t.check('the node listens on 127.0.0.1 only', listening.address.address === '127.0.0.1');
const overHttp = await fetch(listening.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'eth_chainId' }) }).then((r) => r.json());
t.check('JSON-RPC over HTTP POST works', overHttp.result === SEPOLIA.chainIdHex && overHttp.id === 3);
t.check('a GET is refused', (await fetch(listening.url)).status === 405);
node.settings.chainIdOverride = '0x1';
t.check('chainIdOverride: eth_chainId answers another chain', (await rpc('eth_chainId')).result === '0x1');
node.settings.chainIdOverride = null;
node.settings.hideReceipts = true;
t.check('hideReceipts: a receipt is answered as null, as for a transaction not yet included', (await rpc('eth_getTransactionReceipt', [sent.result])).result === null);
node.settings.hideReceipts = false;
node.settings.dropNextBroadcastAnswer = true;
const droppedRaw = rawTx({ nonce: 2n, data: new Uint8Array(Buffer.from(`${BYTES_SELECTOR.slice(2)}00`, 'hex')) });
const dropped = await fetch(listening.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'eth_sendRawTransaction', params: [droppedRaw] }) }).then(
  () => 'answered',
  (error) => error?.cause?.code ?? 'failed',
);
t.check('dropNextBroadcastAnswer: the broadcast is carried out, then the connection closes without an answer, once', dropped !== 'answered' && node.droppedAnswers === 1 && node.transactions.length === 3 && node.settings.dropNextBroadcastAnswer === false, `${dropped}, ${node.transactions.length} transactions`);
await node.close();
t.check('every request was recorded by method', node.methodCounts().some(([m, n]) => m === 'eth_chainId' && n >= 3));

// ---------------------------------------------------------------------------
t.section("The adapter between Scout's routes and x402's middleware");
// ---------------------------------------------------------------------------

const shopConfig = {
  network: SEPOLIA.caip2,
  token: TOKEN,
  payee: PAYEE,
  tokenName: 'USDC',
  tokenVersion: '2',
  decimals: 6,
  symbol: 'test USDC (stand-in)',
  company: 'Shiba Supply Co.',
  shop: 'Bark & Mortar',
  tagline: 'Much supply. Very checkout.',
  maxTimeoutSeconds: 300,
  item: { id: 'squeaky-bone', name: 'Squeaky Bone', description: 'A chew toy.', price: '250000' },
};
t.check('the configuration is read with the price as a whole number', readShopConfig(shopConfig).price === 250_000n);
t.check('a configuration without a payee is refused', /payee/.test(throws(() => readShopConfig({ ...shopConfig, payee: 'nobody' })) ?? ''));
t.check('a price that is not base units is refused', /price/.test(throws(() => readShopConfig({ ...shopConfig, item: { ...shopConfig.item, price: '0.25' } })) ?? ''));
const option = paymentOption(shopConfig);
t.check(
  "x402 is given an exact amount of the one token, to the payee, with the token's EIP-712 name and version",
  option.scheme === 'exact' && option.network === SEPOLIA.caip2 && option.payTo === PAYEE && option.price.amount === '250000' && option.price.asset === TOKEN && option.price.extra.name === 'USDC' && option.price.extra.version === '2' && option.maxTimeoutSeconds === 300,
);
const book = createOrderBook(shopConfig, { now: () => 1_800_000_000 });
const routes = x402Routes(shopConfig, book);
t.check('x402 protects exactly POST /orders and POST /orders/:id', Object.keys(routes).sort().join() === 'POST /orders,POST /orders/:id');
t.check('with the same payment option on both (so x402 matches the "accepted" member)', JSON.stringify(routes['POST /orders'].accepts) === JSON.stringify(routes['POST /orders/:id'].accepts));
t.check('no x402 extension is declared', !('extensions' in routes['POST /orders']));
const catalogue = book.catalogue();
t.check('the catalogue: one item at 0.25, path 2 only, at most 1', catalogue.items.length === 1 && catalogue.items[0].price === '250000' && catalogue.items[0].price_text === '0.25' && catalogue.max_quantity === 1 && catalogue.paths.find((p) => p.path === 2).available && !catalogue.paths.find((p) => p.path === 1).available);
t.check('another item is refused before x402', book.startRefusal({ item_id: 'treat-bag', quantity: 1, path: 2 })?.status === 400);
t.check('a quantity other than 1 is refused before x402', book.startRefusal({ item_id: 'squeaky-bone', quantity: 2, path: 2 })?.status === 400);
t.check('path 1 is refused before x402', book.startRefusal({ item_id: 'squeaky-bone', quantity: 1, path: 1 })?.status === 400);
t.check('an extra member is refused before x402', /"note"/.test(book.startRefusal({ item_id: 'squeaky-bone', quantity: 1, path: 2, note: 'x' })?.body.reason ?? ''));
t.check("Scout's order start goes on to x402", book.startRefusal({ item_id: 'squeaky-bone', quantity: 1, path: 2 }) === null);
const unpaid = routes['POST /orders'].unpaidResponseBody({ path: '/orders' });
t.check("x402's unpaid-body hook opens an order and names it (the 402 and its header stay x402's)", unpaid.contentType === 'application/json' && unpaid.body.order_id === 'ord_0001' && book.order('ord_0001')?.state === 'offered');
t.check('on /orders/<id> the hook names that order and opens none', routes['POST /orders/:id'].unpaidResponseBody({ path: '/orders/ord_0001' }).body.order_id === 'ord_0001' && book.orders().length === 1);
t.check('a hand-in for an unknown order is refused (404)', book.handInRefusal('ord_9999')?.status === 404);
t.check('a hand-in for an open order goes on to x402', book.handInRefusal('ord_0001') === null);
t.check('there is no receipt before payment (409)', book.receipt('ord_0001').status === 409);
const paidAnswer = book.paidHandler('ord_0001');
t.check('behind x402 the paid handler answers 200 and the order is settling', paidAnswer.status === 200 && book.order('ord_0001').state === 'settling');
t.check('a second hand-in while settling is refused (409)', book.handInRefusal('ord_0001')?.status === 409);
const failedHeader = Buffer.from(JSON.stringify({ success: false, errorReason: 'invalid_exact_evm_transaction_failed', transaction: '', network: SEPOLIA.caip2 })).toString('base64');
book.handInSent('ord_0001', 402, failedHeader);
t.check("x402's failed PAYMENT-RESPONSE (read, not changed) leaves the order open with its reason", book.order('ord_0001').state === 'offered' && book.order('ord_0001').failures[0] === 'invalid_exact_evm_transaction_failed');
book.paidHandler('ord_0001');
const okHeader = Buffer.from(JSON.stringify({ success: true, transaction: `0x${'ab'.repeat(32)}`, network: SEPOLIA.caip2, payer: payer.address })).toString('base64');
book.handInSent('ord_0001', 200, okHeader);
const paidReceipt = book.receipt('ord_0001');
t.check("x402's successful PAYMENT-RESPONSE makes the order paid, and the receipt names its transaction", paidReceipt.status === 200 && paidReceipt.body.receipt.transaction === `0x${'ab'.repeat(32)}` && paidReceipt.body.receipt.payer === payer.address && paidReceipt.body.receipt.amount_text === '0.25');
t.check('a 200 without a success header does not make an order paid', (() => {
  routes['POST /orders'].unpaidResponseBody({ path: '/orders' });
  book.paidHandler('ord_0002');
  book.handInSent('ord_0002', 200, undefined);
  return book.order('ord_0002').state === 'offered';
})());
routes['POST /orders'].unpaidResponseBody({ path: '/orders' });
const auth3 = { from: payer.address, to: PAYEE, value: '250000', validAfter: '1', validBefore: '2000000000', nonce: `0x${'cd'.repeat(32)}` };
const kept = book.handInReceived('ord_0003', encode({ x402Version: 2, payload: { signature: '0x00', authorization: { ...auth3, extra: 'not kept' } } }));
t.check("handInReceived keeps the authorization's six members, each of its exact shape, and nothing else", JSON.stringify(kept) === JSON.stringify(auth3) && book.view('ord_0003').authorization.nonce === auth3.nonce);
t.check('handInReceived keeps nothing of an authorization of another shape, or of an unreadable header', book.handInReceived('ord_0003', encode({ payload: { authorization: { ...auth3, value: '0x10' } } })) === null && book.handInReceived('ord_0003', 'not base64!') === null && book.view('ord_0003').authorization === null);
t.check('handInReceived ignores an order that is not open', book.handInReceived('ord_0001', encode({ payload: { authorization: auth3 } })) === null && book.handInReceived('ord_9999', undefined) === null);
book.handInReceived('ord_0003', encode({ payload: { authorization: auth3 } }));
book.paidHandler('ord_0003');
const pendingHash = `0x${'EF'.repeat(32)}`;
book.handInSent('ord_0003', 402, encode({ success: false, errorReason: 'settlement_pending', errorMessage: 'Timed out', transaction: pendingHash, network: SEPOLIA.caip2 }));
const pendingView = book.view('ord_0003');
t.check(
  "x402's settlement_pending with a transaction keeps the order settling, with that transaction (lower case) and the reason",
  pendingView.state === 'settling' && pendingView.transaction === pendingHash.toLowerCase() && pendingView.failures.join() === 'settlement_pending' && /x402's server is not told/.test(pendingView.reason),
  JSON.stringify(pendingView),
);
t.check('a second hand-in while it waits is refused (409)', book.handInRefusal('ord_0003')?.status === 409);
routes['POST /orders'].unpaidResponseBody({ path: '/orders' });
book.paidHandler('ord_0004');
book.handInSent('ord_0004', 402, encode({ success: false, errorReason: 'settlement_pending', transaction: '' }));
t.check('settlement_pending without a transaction hash opens the order again', book.view('ord_0004').state === 'offered');
t.check('view: the order as GET /orders/<id> shows it; null for an unknown order', book.view('ord_0001').state === 'paid' && book.view('ord_0001').amount_text === '0.25' && book.view('ord_9999') === null);
t.check('views: every order', Array.isArray(book.views()) && book.views().length === 4);
t.check('readX402Header reads base64 JSON and nothing else', readX402Header(okHeader)?.success === true && readX402Header('not base64!') === null && readX402Header(undefined) === null);
t.check('formatUnits writes 250000 at 6 decimals as 0.25 and 1000000 as 1.00', formatUnits(250_000n, 6) === '0.25' && formatUnits(1_000_000n, 6) === '1.00');

// ---------------------------------------------------------------------------
t.section("The facilitator wrapper's rules");
// ---------------------------------------------------------------------------

t.check('Sepolia is served', networkRefusal({ network: 'eip155:11155111' }) === null);
t.check('Ethereum mainnet is refused', /serves only eip155:11155111; the request names eip155:1\./.test(networkRefusal({ network: 'eip155:1' }) ?? ''));
t.check('Base Sepolia is refused', networkRefusal({ network: 'eip155:84532' }) !== null);
t.check('a request naming no network is refused', /names no network/.test(networkRefusal({}) ?? ''));
t.check("a node reporting Sepolia's chain id is accepted", chainIdRefusal('0xaa36a7') === null);
t.check('a node reporting another chain stops the start', /does not start/.test(chainIdRefusal('0x1') ?? '') && chainIdRefusal(undefined) !== null);

t.check('formatEth keeps every digit', formatEth(226_800_000_000_000n) === '0.0002268' && formatEth(5n * 10n ** 18n) === '5');

t.check('signatureKind tells 65 bytes from a longer smart-account signature', signatureKind(`0x${'11'.repeat(65)}`) === '65 bytes' && signatureKind(`0x${'11'.repeat(86)}`) === '86 bytes, longer than 65');
const logBody = {
  privateKey: `0x${'7'.repeat(64)}`,
  paymentPayload: { payload: { signature: `0x${'11'.repeat(65)}`, authorization: { from: payer.address, to: PAYEE, value: '250000' } } },
};
const vLine = verifyLine(logBody, { isValid: false, invalidReason: 'invalid_exact_evm_signature' });
const sLine = settleLine(logBody, { success: true, transaction: `0x${'ab'.repeat(32)}` });
t.check('the verify line names payer, payee, amount, signature kind and the answer', vLine === `[facilitator] verify: payer ${payer.address}, payee ${PAYEE}, amount 250000 base units, signature 65 bytes: NOT valid: invalid_exact_evm_signature`);
t.check('the settle line names the transaction', sLine.endsWith(`settled in transaction 0x${'ab'.repeat(32)}`));
t.check('neither line prints anything it was not asked to (no key, no signature)', ![vLine, sLine].some((l) => l.includes('7777777777') || l.includes('1111111111')));
t.check("the example's body checks are kept", bodyRefusal({}) === 'Missing paymentPayload or paymentRequirements' && bodyRefusal({ paymentPayload: { payload: 'x' }, paymentRequirements: {} }) === 'paymentPayload.payload must be an object');

// The wrappers' own source, read as text (they import x402's code, so they are not loaded here).
const facilitatorSource = fs.readFileSync(path.join(HERE, 'facilitator.mjs'), 'utf8');
const serverSource = fs.readFileSync(path.join(HERE, 'server.mjs'), 'utf8');
t.check('both wrappers bind 127.0.0.1 and read nothing from the environment', [facilitatorSource, serverSource].every((s) => s.includes("const HOST = '127.0.0.1';") && /app\.listen\(config\.port, HOST,/.test(s) && !/process\.env/.test(s)));
t.check('the facilitator registers no ERC-6492 factory and refuses sendTransaction', facilitatorSource.includes('eip6492AllowedFactories: []') && /sendTransaction: refuseAlways\(/.test(facilitatorSource));
t.check(
  'the facilitator holds no key: no key file, no local account, no signing of its own',
  !/keyFile|privateKey|privateKeyToAccount|createWalletClient|signTransaction|viem\/accounts/.test(facilitatorSource.replace(/^\s*\/\/.*$/gm, '')),
);
t.check(
  "its writeContract only forwards the call to the signer's /settle and hands back what the signer answered",
  /async function writeContract\(args\) \{[\s\S]*signerRequest\(args\)[\s\S]*fetch\(`\$\{config\.signerUrl\}\/settle`[\s\S]*readSignerAnswer\(response\.status, body\)/.test(facilitatorSource),
);
t.check('the facilitator checks the chain before anything else', facilitatorSource.indexOf('chainIdRefusal(reported)') > 0 && facilitatorSource.indexOf('chainIdRefusal(reported)') < facilitatorSource.indexOf('toFacilitatorEvmSigner('));
t.check("the server's facilitator is always the local one given (never the library's hosted default)", /new HTTPFacilitatorClient\(\{ url: config\.facilitatorUrl/.test(serverSource));

// ---------------------------------------------------------------------------
t.section('The sandbox profile');
// ---------------------------------------------------------------------------

const profile = sandboxProfile({ runDir: '/private/tmp/p32-5c-run', nodeDir: '/opt/node', listenPort: 4122, connectPorts: [4123], label: 'facilitator' });
const ports = portsOfProfile(profile);
t.check('it names the one listening port and the one peer, and no wildcard', ports.listen.join() === '4122' && ports.connect.join() === '4123' && !ports.anyPort);
t.check('it denies the network first, then allows only those', profile.indexOf('(deny network*)') < profile.indexOf('(allow network-inbound') && (profile.match(/\(allow network/g) ?? []).length === 3);
t.check('reads are denied under /Users and /private/tmp, except the run folder and Node', profile.includes('(subpath "/Users")') && profile.includes('(subpath "/private/tmp")') && profile.includes('(allow file-read* (subpath "/private/tmp/p32-5c-run"))') && profile.includes('(allow file-read* (subpath "/opt/node"))'));
t.check('writes only in the run folder; programs only from Node and the run folder; no Mach lookups', profile.includes('(deny file-write*)\n(allow file-write* (subpath "/private/tmp/p32-5c-run"))') && profile.includes('(deny process-exec)') && profile.includes('(deny mach-lookup)'));
t.check('a server profile allows only its peer', portsOfProfile(sandboxProfile({ runDir: '/private/tmp/r', nodeDir: '/opt/node', listenPort: 4121, connectPorts: [4122], label: 'server' })).connect.join() === '4122');
t.check('a run folder under /Users is refused', /outside \/Users/.test(throws(() => sandboxProfile({ runDir: '/Users/someone/run', nodeDir: '/opt/node', listenPort: 4121, label: 'x' })) ?? ''));
t.check('a port below 1024 or not a number is refused', throws(() => sandboxProfile({ runDir: '/private/tmp/r', nodeDir: '/opt/node', listenPort: 80, label: 'x' })) !== null && throws(() => sandboxProfile({ runDir: '/private/tmp/r', nodeDir: '/opt/node', connectPorts: ['*'], label: 'x' })) !== null);
const denying = sandboxProfile({ runDir: '/private/tmp/r', nodeDir: '/opt/node', listenPort: 4122, connectPorts: [4126, 4127], label: 'x', denyRead: ['/private/tmp/r/secrets/company.key', '/private/tmp/r/secrets/node-url.txt'] });
t.check(
  'denyRead: the files are denied after every allow line, so the deny wins inside the run folder',
  denying.includes('(deny file-read* (subpath "/private/tmp/r/secrets/company.key") (subpath "/private/tmp/r/secrets/node-url.txt"))') &&
    denying.lastIndexOf('(allow file-read*') < denying.indexOf('(deny file-read* (subpath "/private/tmp/r/secrets/company.key")'),
);
t.check('denyRead: a path with a quote, or not a list, is refused', throws(() => sandboxProfile({ runDir: '/private/tmp/r', nodeDir: '/opt/node', label: 'x', denyRead: ['/a"b'] })) !== null && throws(() => sandboxProfile({ runDir: '/private/tmp/r', nodeDir: '/opt/node', label: 'x', denyRead: '/a' })) !== null);
t.check('a path with a quote is refused', throws(() => sandboxProfile({ runDir: '/private/tmp/r")(allow default', nodeDir: '/opt/node', label: 'x' })) !== null);

t.finish();
// demo:agent-purchase end
