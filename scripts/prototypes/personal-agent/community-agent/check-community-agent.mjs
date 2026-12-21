// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The offline check of slice p32-6e (see README.md in this folder). It tests
// this project's own parts of the run with the community agent and loads none
// of the agent's code (CI does not have the clone): the fetch function that
// stands in for the network (shim.mjs) against the stand-in shop, the two
// documents it serves against what the shop really answers, the wallet
// interface (bridge.mjs) with the stand-in wallet, the comparison with Scout
// for the same order, the clone check with throwaway git repositories, the
// sandbox profile's text, and what the files that run inside the sandbox may
// import. The run with the agent is run.mjs, which needs the clone and is not
// part of `npm test`.
//
// Slice p32-6g added the real mode's own parts (real-options.mjs, real-run.mjs,
// stand-in-node.mjs, and the wallet poster of shim.mjs): the options, the
// banner and the dry run (in a child process that counts every connection
// and every process and records every module it loads), the name the
// connection gives itself, the waits, the run's own reading of the payment
// with its negative controls, and the pairing display. The real mode's whole
// path, with the agent, runs offline in run.mjs's part B.
//
// Usage: node scripts/prototypes/personal-agent/community-agent/check-community-agent.mjs
// It prints one line per check and ends with "N passed, M failed".

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCounter } from '../../../../demo/agent-purchase/checks/harness.mjs';
import { createStandInWorld, manualClock } from '../../../../demo/agent-purchase/stand-ins/world.mjs';
import { labelAddress } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { CATALOGUE, COMPANY, MAX_QUANTITY, SHOP } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { createAgentBody } from '../../../../demo/agent-purchase/agent/body.mjs';
import { REFUSED_BODY_WAIT_MS, createWalletInterface, purchaseMismatch, purchaseStatement, serveWalletInterface } from './bridge.mjs';
import { PINNED_COMMIT, checkClone, compareWalletRequests, recordOf } from './compare.mjs';
import { discoveryDocument, openApiDocument } from './documents.mjs';
import { communityAgentProfile, networkOfProfile } from './profile.mjs';
import { DISCOVERY_PATH, OPENAPI_PATH, createShopFetch, postToWalletInterface } from './shim.mjs';
import { SCOUT_METADATA, STATUS_POLLS, TIME_LIMITS } from '../../../../demo/agent-purchase/agent/walletconnect-wallet.mjs';
import { visible, visiblePrinter } from './sandbox-kit.mjs';
import { signClientOptions } from '../../../../demo/agent-purchase/agent/walletconnect-client.mjs';
import { HAND_IN_WAIT } from '../../../../demo/agent-purchase/walletconnect-run.mjs';
import { NODE_TIMEOUT_MS } from '../../../../demo/agent-purchase/shop/sepolia-node.mjs';
import { createStandInWalletConnectClient } from '../../../../demo/agent-purchase/stand-ins/walletconnect-client.mjs';
import { COMMUNITY_AGENT_METADATA, REAL_LIMITS, REQUIRED, bannerLines, checkRealOptions, mainCheckoutOf, parseRealArguments } from './real-options.mjs';
import { DRIVER_MARGIN_MS, PAIRING_NOT_KEPT, REAL_WAITS, WAIT_MARGIN_MS, ownReading, pairingDisplay, pairingLines, realWaits } from './real-run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const t = createCounter('check-community-agent');
const NAME = 'shiba-supply.example';
const DECLARED = { 'Poppy-Extensions': '"operations";v="3"' };
const ORDER = JSON.stringify({ item_id: 'squeaky-bone', quantity: 1, path: 1 });

async function rejects(promise) {
  try {
    await promise;
    return null;
  } catch (error) {
    return String(error.message);
  }
}
function throws(fn) {
  try {
    fn();
    return null;
  } catch (error) {
    return String(error.message);
  }
}
async function jsonOf(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ---------------------------------------------------------------------------
t.section('The fetch function in place of the network (shim.mjs), against the stand-in shop');
// ---------------------------------------------------------------------------

const START = Math.floor(Date.parse('2026-12-21T12:00:00Z') / 1000);
const world = await createStandInWorld({ clock: manualClock(START) });
const discovery = discoveryDocument({ name: NAME, company: COMPANY, shop: SHOP });
const openapi = openApiDocument({ name: NAME, company: COMPANY, shop: SHOP, maxQuantity: MAX_QUANTITY });
let realCalls = 0;
const counted = (...args) => {
  realCalls += 1;
  return fetch(...args);
};
const recorded = [];
const shim = createShopFetch({ names: { [NAME]: { shopOrigin: world.url, discovery, openapi } }, realFetch: counted, record: (e) => recorded.push(e) });

const served = await shim(new URL(`https://${NAME}${DISCOVERY_PATH}`), { redirect: 'manual', headers: { accept: 'application/json' } });
t.check('it serves the discovery document itself, to GET, without asking the shop', served.status === 200 && JSON.stringify(await served.json()) === JSON.stringify(discovery) && realCalls === 0);
const servedApi = await shim(`https://${NAME}${OPENAPI_PATH}`);
t.check('it serves the OpenAPI description itself', servedApi.status === 200 && JSON.stringify(await servedApi.json()) === JSON.stringify(openapi) && realCalls === 0);
const posted = await shim(`https://${NAME}${DISCOVERY_PATH}`, { method: 'POST', body: '{}' });
t.check('a document path to another method than GET gets 405, from the function, not the shop', posted.status === 405 && realCalls === 0 && recorded.at(-1).answeredBy === 'shim');
const catalogue = await shim(`https://${NAME}/catalogue`, { redirect: 'manual' });
const catalogueBody = await jsonOf(catalogue);
t.check('any other path goes to the shop: GET /catalogue answers the shop\'s catalogue', catalogue.status === 200 && catalogueBody.company === COMPANY && realCalls === 1 && recorded.at(-1).answeredBy === 'shop');
const missing = await shim(`https://${NAME}/.well-known/oauth-protected-resource`);
t.check('the protected-resource address is answered by the shop with 404 (the shop has no issuer)', missing.status === 404 && (await jsonOf(missing)).reason === 'There is nothing at this address.');
const declared = await shim(`https://${NAME}/orders`, { method: 'POST', headers: new Headers({ ...DECLARED, 'content-type': 'application/json', 'poppy-session': 'not-verified' }), body: ORDER, redirect: 'manual' });
const declaredBody = await jsonOf(declared);
t.check('headers and the body reach the shop as given: a declared POST /orders gets 403 approval_required', declared.status === 403 && declaredBody.error === 'approval_required' && declaredBody.operation?.operation_id === 'ord_0001');
t.check(
  'the record keeps the method, the name, the path, the Poppy headers and whether a Session token was present (not its value)',
  recorded.at(-1).method === 'POST' && recorded.at(-1).path === '/orders' && recorded.at(-1).headers['poppy-extensions'] === '"operations";v="3"' && recorded.at(-1).sessionToken === true && !JSON.stringify(recorded.at(-1)).includes('not-verified'),
);
const undeclared = await shim(`https://${NAME}/orders`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: ORDER });
t.check('the function adds no declaration of its own: an undeclared POST /orders gets 403 extension_required', undeclared.status === 403 && (await jsonOf(undeclared)).error === 'extension_required' && world.shop.orders().length === 1);
const withQuery = await shim(`https://${NAME}/orders/ord_0001?x=1`);
t.check('the query string is passed on', withQuery.status === 200 && recorded.at(-1).query === '?x=1');
// A redirect from the shop is handed back, not followed.
const redirecting = http.createServer((req, res) => {
  res.writeHead(302, { Location: 'https://elsewhere.example/' });
  res.end();
});
await new Promise((resolve) => redirecting.listen(0, '127.0.0.1', resolve));
const redirectShim = createShopFetch({ names: { [NAME]: { shopOrigin: `http://127.0.0.1:${redirecting.address().port}`, discovery, openapi } }, realFetch: fetch });
const redirect = await redirectShim(`https://${NAME}/catalogue`);
t.check('a redirect from the shop is handed back as it came, not followed', redirect.status === 302 && redirect.headers.get('location') === 'https://elsewhere.example/');
await new Promise((resolve) => redirecting.close(resolve));

const callsBefore = realCalls;
const refusals = [
  ['plain http', () => shim(`http://${NAME}/catalogue`), /is not https/],
  ['another name', () => shim('https://other.example/catalogue'), /is not a name this function serves/],
  ['the loopback address', () => shim(`https://127.0.0.1:${new URL(world.url).port}/catalogue`), /names a port|is not a name/],
  ['a port', () => shim(`https://${NAME}:8443/catalogue`), /names a port/],
  ['a user name', () => shim(`https://someone@${NAME}/catalogue`), /user name or password/],
  ['a Request object', () => shim(new Request(`https://${NAME}/catalogue`)), /not a Request object/],
  ['not a URL', () => shim('catalogue'), /is not a URL/],
];
for (const [what, call, expected] of refusals) {
  const error = await rejects(call());
  t.check(`it refuses ${what}`, expected.test(error ?? ''), error ?? 'not refused');
}
t.check('no refused request reached the shop', realCalls === callsBefore);
const make = (names, realFetch = fetch) => throws(() => createShopFetch({ names, realFetch }));
t.check('a name outside .example is refused when the function is made', /under \.example/.test(make({ 'shop.com': { shopOrigin: world.url, discovery, openapi } }) ?? ''));
t.check('an upper-case name is refused', /under \.example/.test(make({ 'Shop.example': { shopOrigin: world.url, discovery, openapi } }) ?? ''));
for (const origin of ['https://127.0.0.1:4000', 'http://localhost:4000', 'http://127.0.0.1:4000/x', 'http://127.0.0.1', 'http://10.0.0.1:4000']) {
  t.check(`a shop address other than http://127.0.0.1:<port> is refused (${origin})`, /must be http:\/\/127\.0\.0\.1:<port>/.test(make({ [NAME]: { shopOrigin: origin, discovery, openapi } }) ?? ''));
}
t.check('no name, or no platform fetch, is refused', make({}) !== null && make({ [NAME]: { shopOrigin: world.url, discovery, openapi } }, null) !== null);

// ---------------------------------------------------------------------------
t.section('The two documents say what the shop really does (documents.mjs)');
// ---------------------------------------------------------------------------

t.check('the discovery document names the domain that serves it, version 1.0, one OpenAPI entry and the Operations extension at version 3', discovery.protocol_version === '1.0' && discovery.organization.domain === NAME && discovery.organization.name === COMPANY && discovery.apis.length === 1 && discovery.apis[0].type === 'openapi' && discovery.apis[0].url === `https://${NAME}/openapi.json` && JSON.stringify(discovery.extensions) === '{"operations":[{"version":"3"}]}');
t.check('it names no issuer, no sign-in, no Company Agent and no website flow (the shop has none)', ['auth', 'agent', 'web', 'tasks'].every((k) => discovery[k] === undefined) && discovery.extensions.operations[0].endpoint === undefined);
t.check('listOperations: false leaves the extension out and nothing else', JSON.stringify({ ...discoveryDocument({ name: NAME, company: COMPANY, shop: SHOP, listOperations: false }), extensions: discovery.extensions }) === JSON.stringify(discovery));
t.check('the OpenAPI description\'s first server is https://<name>, under which every request goes', openapi.servers.length === 1 && openapi.servers[0].url === `https://${NAME}`);
t.check('the largest quantity it states is the catalogue\'s', openapi.paths['/orders'].post.requestBody.content['application/json'].schema.properties.quantity.maximum === MAX_QUANTITY);
const documented = Object.entries(openapi.paths).flatMap(([p, item]) => ['get', 'post'].filter((m) => item[m]).map((m) => `${m.toUpperCase()} ${p}`));
t.check('it documents exactly the shop\'s API routes', JSON.stringify(documented) === JSON.stringify(['GET /catalogue', 'GET /orders', 'POST /orders', 'GET /orders/{order_id}', 'POST /orders/{order_id}', 'GET /orders/{order_id}/receipt']));
for (const route of documented) {
  const [method, template] = route.split(' ');
  const target = template.replace('{order_id}', 'ord_0001');
  const answer = await fetch(`${world.url}${target}`, { method, headers: { 'content-type': 'application/json', ...DECLARED }, ...(method === 'POST' ? { body: template === '/orders' ? ORDER : '' } : {}) });
  const body = await jsonOf(answer);
  t.check(`the shop serves ${route} (not 405, not "nothing at this address")`, answer.status !== 405 && body?.reason !== 'There is nothing at this address.', `${answer.status} ${JSON.stringify(body).slice(0, 120)}`);
}
const undocumented = await fetch(`${world.url}/openapi.json`);
t.check('the shop itself serves no OpenAPI description and no discovery document (which is why the function serves them)', undocumented.status === 404 && (await fetch(`${world.url}${DISCOVERY_PATH}`)).status === 404);
await world.close();

// ---------------------------------------------------------------------------
t.section('The wallet interface (bridge.mjs) with the stand-in wallet');
// ---------------------------------------------------------------------------

async function freshWorld(options = {}) {
  return createStandInWorld({ clock: manualClock(START), ...options });
}
async function startOrderAt(w) {
  const response = await fetch(`${w.url}/orders`, { method: 'POST', headers: { 'content-type': 'application/json', ...DECLARED }, body: ORDER });
  return { status: response.status, headers: {}, body: await response.json() };
}
async function handIn(w, target, headers, body) {
  const response = await fetch(`${w.url}${target}`, { method: 'POST', headers: { 'content-type': 'application/json', ...DECLARED, ...headers }, body });
  return { status: response.status, body: await response.json() };
}
const ITEM = CATALOGUE.find((i) => i.id === 'squeaky-bone');
/** What the run buys at a world: one Squeaky Bone, from the shop's company, to its payee, in its token. */
const statementFor = (w, overrides = {}) => ({ company: COMPANY, shop: SHOP, item: ITEM.name, quantity: 1, amount: BigInt(ITEM.price), token: w.chain.token, payee: w.payee, ...overrides });
const LIMITS = { approvalsPerScenario: 1, paymentsPerScenario: 1, total: 50 };
/** The stand-in wallet with a count of what it was asked (every method). */
function countingWallet(w, handler = null) {
  const calls = [];
  return {
    calls,
    accounts: () => w.wallet.accounts(),
    request: (r) => {
      calls.push(r.method);
      return handler && r.method !== 'eth_signTypedData_v4' ? handler(r) : w.wallet.request(r);
    },
  };
}
function makeInterface(w, { wallet = countingWallet(w), purchase = statementFor(w), limits = LIMITS, clock = w.clock, attempts = 3 } = {}) {
  const made = createWalletInterface({ wallet, clock, purchase, limits, statusPolls: { attempts, intervalMs: 0 } });
  return Object.assign(made, { wallet });
}
/** The same 403 with one thing of its terms changed. */
function altered(answer, change) {
  const copy = structuredClone(answer);
  change(copy.body.operation.terms);
  return copy;
}

const w1 = await freshWorld();
const iface = makeInterface(w1);
const offer = await startOrderAt(w1);
const approval = await iface.approve('purchase', offer);
const header = approval.headers?.['Poppy-Approval'] ?? '';
t.check('approve: the Poppy-Approval header carries the standard members and this project\'s three signature members', approval.ok && /^operation_id="ord_0001", revision="r1", approver="user", approved_at=\d+, shibawallet\.sig_kind="erc1271", shibawallet\.sig_account="eip155:11155111:0x[0-9a-fA-F]{40}", shibawallet\.sig=:[A-Za-z0-9+/=]+:$/.test(header), header);
const accepted = await handIn(w1, '/orders', approval.headers, ORDER);
t.check('the shop accepts that approval on the repeated POST /orders', accepted.status === 200 && accepted.body.state === 'approved');
const payment = await iface.pay('purchase', offer);
t.check('pay: the wallet sends the transfer, the interface follows it until included and hands back { transaction }', payment.ok && payment.status === 200 && /^0x[0-9a-f]{64}$/.test(payment.json?.transaction ?? '') && Object.keys(payment.json).join() === 'transaction');
const paid = await handIn(w1, '/orders/ord_0001', {}, JSON.stringify(payment.json));
t.check('the shop accepts that payment', paid.status === 200 && paid.body.state === 'paid');
t.check('every request handed to the wallet is recorded by scenario and purpose, exactly as handed', iface.records.purchase?.approve?.length === 1 && iface.records.purchase?.pay?.length === 1 && JSON.parse(iface.records.purchase.approve[0].params)[0] === w1.wallet.account && iface.records.purchase.approve[0].method === 'eth_signTypedData_v4' && iface.asked() === 2);

// Every refusal below must leave the wallet unasked and nothing recorded.
const asking = async (label, call, expected, { on = iface } = {}) => {
  const before = on.wallet.calls.length;
  const askedBefore = on.asked();
  const result = await call();
  t.check(`${label}: refused before the wallet is asked`, result.ok === false && expected.test(result.refusal ?? '') && /^The wallet was not asked: /.test(result.refusal ?? '') && on.wallet.calls.length === before && on.asked() === askedBefore, result.refusal ?? JSON.stringify(result));
};
await asking('an answer that is not a 403', () => iface.approve('x1', { status: 200, headers: {}, body: { ok: true } }), /The answer is HTTP 200, not the shop's 403/);
await asking('a 403 that the engine cannot read as an operation', () => iface.approve('x2', { status: 403, headers: {}, body: { error: 'approval_required', operation: { operation_id: 'a' } } }), /The operation/);
const second = await startOrderAt(w1);
await asking('an operation for a larger amount', () => iface.approve('x3', altered(second, (terms) => (terms.payment.amount = (BigInt(ITEM.price) + 1n).toString()))), /does not match what this run buys \(it asks 250001 where this run buys for 250000/);
await asking('an operation for a smaller amount', () => iface.approve('x4', altered(second, (terms) => (terms.payment.amount = (BigInt(ITEM.price) - 1n).toString()))), /it asks 249999 where this run buys for 250000/);
await asking('an operation for another item', () => iface.approve('x5', altered(second, (terms) => (terms.item = 'Chew Rope'))), /the item or the quantity differs/);
await asking('an operation for another quantity', () => iface.approve('x6', altered(second, (terms) => (terms.quantity = 2))), /the item or the quantity differs/);
await asking('an operation in another token', () => iface.approve('x7', altered(second, (terms) => (terms.payment.token = labelAddress('check: another token')))), /it asks for another token/);
await asking('an operation for another payee', () => iface.approve('x8', altered(second, (terms) => (terms.payment.payee = labelAddress('check: another payee')))), /it names another payee/);
await asking('an operation of another company', () => iface.approve('x9', altered(second, (terms) => (terms.company = 'Another Co.'))), /another company or shop/);
await asking('an operation of another shop', () => iface.approve('x10', altered(second, (terms) => (terms.shop = 'Another Shop'))), /another company or shop/);
await asking('an operation on another chain', () => iface.approve('x11', altered(second, (terms) => (terms.payment.chain = 'eip155:1'))), /only eip155:11155111/);
await asking('a payment for an operation the wallet has not approved here', () => iface.pay('x12', second), /has not approved operation ord_0002 through this interface/);
await asking('a second payment for an operation paid here', () => iface.pay('x13', offer), /has been paid through this interface already/);
await asking('a second approval of an operation approved here', () => iface.approve('x14', offer), /has approved operation ord_0001 through this interface already/);
t.check('purchaseMismatch: the matching operation is no difference', purchaseMismatch({ amount: BigInt(ITEM.price), item: ITEM.name, quantity: 1n, token: w1.chain.token.toLowerCase(), payee: w1.payee, company: COMPANY, shop: SHOP }, purchaseStatement(statementFor(w1))) === null);
for (const [what, fields] of [['company', { company: '' }], ['quantity', { quantity: 0 }], ['amount (not a bigint)', { amount: 250000 }], ['amount (zero)', { amount: 0n }], ['payee', { payee: 'nobody' }], ['token', { token: undefined }]]) {
  t.check(`a statement of the purchase without a good ${what} is refused`, throws(() => purchaseStatement(statementFor(w1, fields))) !== null);
}
t.check('a wallet interface needs a wallet seam, a clock, a statement and its bounds', [
  () => createWalletInterface({ wallet: {}, clock: w1.clock, purchase: statementFor(w1), limits: LIMITS }),
  () => createWalletInterface({ wallet: w1.wallet, purchase: statementFor(w1), limits: LIMITS }),
  () => createWalletInterface({ wallet: w1.wallet, clock: w1.clock, limits: LIMITS }),
  () => createWalletInterface({ wallet: w1.wallet, clock: w1.clock, purchase: statementFor(w1) }),
  () => createWalletInterface({ wallet: w1.wallet, clock: w1.clock, purchase: statementFor(w1), limits: { approvalsPerScenario: 1, paymentsPerScenario: 1 } }),
].every((make) => throws(make) !== null));

// The bounds.
const bounded = makeInterface(w1, { limits: { approvalsPerScenario: 1, paymentsPerScenario: 1, total: 3 } });
const [b1, b2, b3] = [await startOrderAt(w1), await startOrderAt(w1), await startOrderAt(w1)];
t.check('the first approval of a scenario is asked of the wallet', (await bounded.approve('one', b1)).ok === true);
await asking('a second approval in the same scenario (another operation)', () => bounded.approve('one', b2), /The bound of 1 approval\(s\) for scenario one is reached/, { on: bounded });
t.check('an approval in another scenario is asked', (await bounded.approve('two', b2)).ok === true);
t.check('a payment of an approved operation is asked', (await bounded.pay('one', b1)).ok === true);
await asking('a second payment in the same scenario', () => bounded.pay('one', b2), /The bound of 1 payment\(s\) for scenario one is reached/, { on: bounded });
await asking('one more ask than the bound in all (three asked already)', () => bounded.approve('three', b3), /The bound of 3 approvals and payments in all is reached/, { on: bounded });
t.check('the bounded interface asked the wallet exactly three times for approvals and payments', bounded.asked() === 3 && bounded.wallet.calls.filter((m) => m !== 'wallet_getCallsStatus').length === 3);
const none = makeInterface(w1, { limits: { approvalsPerScenario: 1, paymentsPerScenario: 1, total: 0 } });
await asking('any ask when the bound in all is 0', () => none.approve('z', b3), /The bound of 0 approvals and payments in all is reached/, { on: none });

// The wallet's own answers.
w1.wallet.behaviour.refuse = { eth_signTypedData_v4: true };
const declined = await iface.approve('declined', await startOrderAt(w1));
t.check('a wallet that declines to sign: the interface says so and hands back no header', declined.ok === false && /did not sign the approval: The user declined to sign\./.test(declined.refusal) && declined.headers === undefined);
delete w1.wallet.behaviour.refuse;
const toDecline = await startOrderAt(w1);
await iface.approve('declined-pay', toDecline);
w1.wallet.behaviour.refuse = { wallet_sendCalls: true };
const unpaid = await iface.pay('declined-pay', toDecline);
t.check('a wallet that declines to pay: the interface says so and hands back no transaction', unpaid.ok === false && /did not pay: The user declined the payment\./.test(unpaid.refusal) && unpaid.json === undefined);
delete w1.wallet.behaviour.refuse;
const later = makeInterface(w1, { clock: () => START + 3600, attempts: 1 });
await asking('an operation that has expired by the wallet interface\'s clock', () => later.approve('expired', toDecline), /already expired/, { on: later });
/** A wallet that signs with the stand-in wallet and answers the payment methods as `handler` says. */
async function paidWith(handler, attempts = 2) {
  const w = makeInterface(w1, { wallet: countingWallet(w1, handler), attempts });
  const fresh = await startOrderAt(w1);
  await w.approve('s', fresh);
  return w.pay('s', fresh);
}
t.check('a payment without a batch id is refused', /gave no batch id/.test((await paidWith(async () => ({ ok: true, result: {} }))).refusal ?? ''));
t.check('a payment that is not included while the interface waits is refused', /was not included while the wrapper waited/.test((await paidWith(async ({ method }) => (method === 'wallet_sendCalls' ? { ok: true, result: { id: 'b1' } } : { ok: true, result: { status: 100 } }))).refusal ?? ''));
t.check('a payment reported without its transaction is refused', /without its transaction/.test((await paidWith(async ({ method }) => (method === 'wallet_sendCalls' ? { ok: true, result: { id: 'b1' } } : { ok: true, result: { status: 200, receipts: [{}] } }), 1)).refusal ?? ''));
const lost = await paidWith(async ({ method }) => (method === 'wallet_sendCalls' ? { ok: true, result: { id: 'b1' } } : { ok: false, code: -32000, message: 'Status unknown.' }));
t.check('a wallet that cannot say what became of the payment: the interface says so and hands back no transaction', lost.ok === false && /could not say what became of the payment: Status unknown\./.test(lost.refusal ?? '') && lost.json === undefined);
const otherChainWallet = { calls: [], accounts: async () => ['eip155:1:0x0000000000000000000000000000000000000001'], request: async () => ({ ok: true, result: '0x' }) };
const otherChain = makeInterface(w1, { wallet: otherChainWallet });
await asking('a wallet with no account on the chain', () => otherChain.approve('s', toDecline), /no account on eip155:11155111/, { on: otherChain });

const brokenWallet = { calls: [], accounts: async () => { throw new Error('the wallet seam broke'); }, request: async () => ({ ok: true, result: '0x' }) };
const broken = makeInterface(w1, { wallet: brokenWallet });
t.check('an error that is not a refusal is not turned into one: it reaches the caller (and over HTTP becomes a 500)', /the wallet seam broke/.test((await rejects(broken.approve('s', toDecline))) ?? '') && broken.refusals.length === 0);

// Served over HTTP, as the driver reaches it.
const calls = [];
const seenRequests = [];
const httpIface = makeInterface(w1);
const servedIface = await serveWalletInterface(httpIface, {
  beforeRequest: (s, p) => calls.push(`before ${s} ${p}`),
  afterRequest: (s, p) => calls.push(`after ${s} ${p}`),
  onRequest: (r) => seenRequests.push(r),
});
t.check('the interface listens on 127.0.0.1 at a port the system picked', /^http:\/\/127\.0\.0\.1:\d+$/.test(servedIface.url) && servedIface.port > 0);
const post = (p, body, method = 'POST') => fetch(`${servedIface.url}${p}`, { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body } : {}) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const freshOffer = await startOrderAt(w1);
const overHttp = await post('/approve', JSON.stringify({ scenario: 'over-http', answer: freshOffer }));
t.check('POST /approve answers the header, with the runner told before and after', overHttp.status === 200 && overHttp.body.ok === true && typeof overHttp.body.headers['Poppy-Approval'] === 'string' && calls.join('|') === 'before over-http approve|after over-http approve');
t.check(
  "Node's own fetch sends exactly what the Host and Origin rule expects: Host 127.0.0.1:<port> and no Origin",
  seenRequests.length === 1 && seenRequests[0].accepted === true && seenRequests[0].host === `127.0.0.1:${servedIface.port}` && seenRequests[0].origin === null,
);
t.check('GET, or another path, is refused', (await post('/approve', null, 'GET')).status === 404 && (await post('/sign', JSON.stringify({ scenario: 'a', answer: freshOffer }))).status === 404);
t.check('a body that is not JSON is refused', (await post('/approve', 'not json')).status === 400);
t.check('a request without a scenario, or with a scenario of other characters, is refused', (await post('/approve', JSON.stringify({ answer: freshOffer }))).status === 400 && (await post('/approve', JSON.stringify({ scenario: 'A B', answer: freshOffer }))).status === 400);
t.check('a request without a shop answer is refused', (await post('/pay', JSON.stringify({ scenario: 'a' }))).status === 400 && (await post('/pay', JSON.stringify({ scenario: 'a', answer: { status: '403', body: {} } }))).status === 400);
t.check('a body over 64 KiB is refused', (await post('/approve', JSON.stringify({ scenario: 'a', answer: freshOffer, pad: 'x'.repeat(70 * 1024) }))).status === 413);
const overOffer = await post('/approve', JSON.stringify({ scenario: 'a', answer: altered(await startOrderAt(w1), (terms) => (terms.payment.payee = labelAddress('check: another payee'))) }));
t.check('over HTTP, an operation for another payee is answered 200 with the refusal, and the wallet is not asked', overOffer.status === 200 && overOffer.body.ok === false && /it names another payee/.test(overOffer.body.refusal) && httpIface.wallet.calls.length === 1);

/** One request written by hand, so that its Host and Origin headers are exactly as given. Answers { status, body } or { error }. */
function rawRequest(port, headerLines, { body = '{}', contentLength = Buffer.byteLength(body), bodyAfterMs = 0 } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    let text = '';
    let failure = null;
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ error: 'no answer within 2 s' });
    }, 2000);
    socket.on('data', (chunk) => (text += chunk));
    // An error does not end the reading by itself: what arrived before it is still the answer ('close' follows).
    socket.on('error', (error) => (failure = error.message));
    socket.on('close', () => {
      clearTimeout(timer);
      if (text === '' && failure !== null) return resolve({ error: failure });
      const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1] ?? 0);
      // The answer may come in chunks; the one JSON object runs from the first "{" to the last "}".
      const rest = text.slice(text.indexOf('\r\n\r\n') + 4);
      let parsed = null;
      try {
        parsed = JSON.parse(rest.slice(rest.indexOf('{'), rest.lastIndexOf('}') + 1));
      } catch {}
      resolve({ status, body: parsed });
    });
    socket.write(['POST /approve HTTP/1.1', ...headerLines, 'Content-Type: application/json', `Content-Length: ${contentLength}`, 'Connection: close', '', ''].join('\r\n'));
    if (body === null) return;
    // With bodyAfterMs the body leaves in a later write, as a slow or a large request's body does.
    if (bodyAfterMs > 0) setTimeout(() => socket.destroyed || socket.write(body), bodyAfterMs);
    else socket.write(body);
  });
}
const goodHost = `Host: 127.0.0.1:${servedIface.port}`;
const rawBody = JSON.stringify({ scenario: 'raw', answer: freshOffer });
const callsBeforeRaw = httpIface.wallet.calls.length;
const rawAccepted = await rawRequest(servedIface.port, [goodHost], { body: rawBody });
t.check('a request written by hand with Host 127.0.0.1:<port> and no Origin is read (the rule refuses no more than it says)', rawAccepted.status === 200 && rawAccepted.body?.ok === false && /already/.test(rawAccepted.body?.refusal ?? ''), JSON.stringify(rawAccepted));
const notLocal = [
  ['Host localhost:<port>', [`Host: localhost:${servedIface.port}`], /Host header is "localhost:\d+", not "127\.0\.0\.1:\d+"/],
  ['Host of another name (as in DNS rebinding)', [`Host: rebind.example:${servedIface.port}`], /Host header is "rebind\.example:\d+"/],
  ['Host without the port', ['Host: 127.0.0.1'], /Host header is "127\.0\.0\.1", not/],
  ['two Host headers', [goodHost, goodHost], /has 2 Host headers/],
  ['an Origin header', [goodHost, 'Origin: https://page.example'], /carries an Origin header/],
  ['Origin: null', [goodHost, 'Origin: null'], /carries an Origin header/],
];
for (const [what, lines, expected] of notLocal) {
  const answer = await rawRequest(servedIface.port, lines, { body: rawBody });
  t.check(`the Host and Origin rule refuses ${what} with 403, and the wallet is not asked`, answer.status === 403 && answer.body?.ok === false && expected.test(answer.body?.refusal ?? '') && /Its body was not looked at, and the wallet was not asked\.$/.test(answer.body?.refusal ?? ''), JSON.stringify(answer));
}
// An HTTP/1.1 request without a Host header never reaches the rule: Node's own server answers it 400 (its requireHostHeader).
const hostless = await rawRequest(servedIface.port, [], { body: rawBody });
t.check('a request without a Host header is answered 400 by Node itself, before the interface sees it', hostless.status === 400, JSON.stringify(hostless));
// Slice p32-6f. The interface used to answer a refused request at once and close, and a body that arrived after
// that made the operating system reset the connection, so that now and then the caller lost its 403 (seen once in
// 40 runs of this file). The refusal is still decided on the headers alone, but the answer now waits until the
// body has arrived and been thrown away, or for REFUSED_BODY_WAIT_MS at most.
const LATE_BODIES = [30, 30, 60];
for (const delay of LATE_BODIES) {
  const lateFrom = Date.now();
  const late = await rawRequest(servedIface.port, ['Origin: https://page.example', goodHost], { body: rawBody, bodyAfterMs: delay });
  const lateTook = Date.now() - lateFrom;
  t.check(
    `a refused request whose body leaves ${delay} ms after its headers gets its 403 once the body has arrived, not before and not a reset connection`,
    late.status === 403 && late.error === undefined && lateTook >= delay - 5 && lateTook < REFUSED_BODY_WAIT_MS,
    `${JSON.stringify(late).slice(0, 160)} after ${lateTook} ms`,
  );
}
const unreadFrom = Date.now();
const unread = await rawRequest(servedIface.port, ['Origin: https://page.example', goodHost], { body: null, contentLength: 100 });
const unreadTook = Date.now() - unreadFrom;
t.check(
  'a refused request is refused on its headers alone: a body announced and never sent still gets its 403, once the short wait for it is over',
  unread.status === 403 && unreadTook >= REFUSED_BODY_WAIT_MS - 20 && unreadTook < 1500,
  `status ${unread.status} after ${unreadTook} ms`,
);
t.check('no refused request reached the wallet, and the runner was told of each one as refused', httpIface.wallet.calls.length === callsBeforeRaw && seenRequests.filter((r) => r.accepted === false).length === notLocal.length + LATE_BODIES.length + 1 && seenRequests.filter((r) => r.accepted === false).every((r) => r.scenario === null && typeof r.refusal === 'string'));
await servedIface.close();
const failing = await serveWalletInterface({ approve: async () => { throw new Error('unexpected'); }, pay: async () => ({ ok: true }) });
const failed = await fetch(`${failing.url}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario: 'a', answer: freshOffer }) }).then(async (r) => ({ status: r.status, body: await r.json() }));
t.check('an error the interface did not expect is answered 500, never as a result', failed.status === 500 && failed.body.ok === false && /did not expect: unexpected/.test(failed.body.refusal));
await failing.close();
await w1.close();

// ---------------------------------------------------------------------------
t.section('The comparison with Scout for the same order (compare.mjs), without the community agent');
// ---------------------------------------------------------------------------

// Scout on one world; the wallet interface on another started at the same time,
// handed the shop's answer as the agent would hand it. The community agent's
// part (its transport) is exercised only by run.mjs.
const scoutWorld = await freshWorld();
const scoutRecords = { approve: [], pay: [] };
const scout = createAgentBody({
  shopUrl: scoutWorld.url,
  wallet: {
    accounts: () => scoutWorld.wallet.accounts(),
    request: (r) => {
      if (r.method === 'eth_signTypedData_v4') scoutRecords.approve.push(recordOf(r));
      if (r.method === 'wallet_sendCalls') scoutRecords.pay.push(recordOf(r));
      return scoutWorld.wallet.request(r);
    },
  },
  clock: scoutWorld.clock,
  statusPolls: { attempts: 3, intervalMs: 0 },
});
for (const [tool, input] of [
  ['look_at_catalogue', {}],
  ['start_purchase', { item_id: 'squeaky-bone', quantity: 1, path: 1 }],
  ['ask_wallet_to_approve', { order_id: 'ord_0001' }],
  ['hand_in', { order_id: 'ord_0001' }],
  ['ask_wallet_to_pay', { order_id: 'ord_0001' }],
]) await scout.call(tool, input);
const otherWorld = await freshWorld();
const otherIface = makeInterface(otherWorld);
const otherOffer = await startOrderAt(otherWorld);
await otherIface.approve('purchase', otherOffer);
await otherIface.pay('purchase', otherOffer);
const same = compareWalletRequests(scoutRecords, otherIface.records.purchase);
t.check('the same order on two worlds started at the same time: Scout and the wallet interface ask the wallet for the same bytes', same.same && same.rows.map((r) => `${r.purpose}:${r.method}`).join() === 'approve:eth_signTypedData_v4,pay:wallet_sendCalls');
const flipped = structuredClone(otherIface.records.purchase);
const flippedParams = JSON.parse(flipped.approve[0].params);
const flippedTyped = JSON.parse(flippedParams[1]);
flippedTyped.message.quantity = '2';
flippedParams[1] = JSON.stringify(flippedTyped);
flipped.approve[0].params = JSON.stringify(flippedParams);
const diff = compareWalletRequests(scoutRecords, flipped);
t.check('one character changed in the typed data is found, with the byte where it starts', !diff.same && diff.rows[0].same === false && /differ from byte \d+/.test(diff.rows[0].why) && diff.rows[1].same === true);
const reordered = structuredClone(otherIface.records.purchase);
reordered.pay[0].params = JSON.stringify(JSON.parse(reordered.pay[0].params).map((p) => Object.fromEntries(Object.entries(p).reverse())));
t.check('the same members in another order are a difference too (byte for byte, not by meaning)', compareWalletRequests(scoutRecords, reordered).rows[1].same === false);
t.check('another method is a difference', compareWalletRequests(scoutRecords, { ...otherIface.records.purchase, pay: [{ ...otherIface.records.purchase.pay[0], method: 'eth_sendTransaction' }] }).rows[1].same === false);
t.check('a missing purpose, or one asked twice, is a difference', !compareWalletRequests(scoutRecords, { approve: otherIface.records.purchase.approve }).same && !compareWalletRequests(scoutRecords, { ...otherIface.records.purchase, approve: [...otherIface.records.purchase.approve, ...otherIface.records.purchase.approve] }).same);
const shifted = await freshWorld({ clock: manualClock(START + 1) });
const shiftedIface = makeInterface(shifted);
const shiftedOffer = await startOrderAt(shifted);
await shiftedIface.approve('purchase', shiftedOffer);
await shiftedIface.pay('purchase', shiftedOffer);
const shiftedDiff = compareWalletRequests(scoutRecords, shiftedIface.records.purchase);
t.check('a world started one second later asks other typed data (its expiry) and the same calls', !shiftedDiff.same && shiftedDiff.rows[0].same === false && shiftedDiff.rows[1].same === true);
const otherPayeeWorld = await freshWorld({ shopOptions: { payee: labelAddress('check: another payee') } });
const opIface = makeInterface(otherPayeeWorld, { purchase: statementFor(otherPayeeWorld, { payee: labelAddress('check: another payee') }) });
const opOffer = await startOrderAt(otherPayeeWorld);
await opIface.approve('purchase', opOffer);
await opIface.pay('purchase', opOffer);
const payeeDiff = compareWalletRequests(scoutRecords, opIface.records.purchase);
t.check('a shop with another payee asks other typed data and other calls', !payeeDiff.same && payeeDiff.rows.every((r) => r.same === false));
for (const w of [scoutWorld, otherWorld, shifted, otherPayeeWorld]) await w.close();

// ---------------------------------------------------------------------------
t.section('The clone check (compare.mjs, checkClone) on throwaway git repositories');
// ---------------------------------------------------------------------------

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p32-6e-check-'));
const git = (...args) => execFileSync('git', ['-C', tmp, '-c', 'user.name=check', '-c', 'user.email=check@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q');
fs.writeFileSync(path.join(tmp, 'a.txt'), 'a\n');
fs.writeFileSync(path.join(tmp, '.gitignore'), 'ignored.txt\n');
git('add', 'a.txt', '.gitignore');
git('commit', '-q', '-m', 'one');
const head = git('rev-parse', 'HEAD').trim();
t.check('the pinned commit is the one phase 30 pinned', PINNED_COMMIT === '91b685682f37190755e04694a8317497c130fefa');
const firstRead = checkClone(tmp, head);
const secondRead = checkClone(tmp, head);
t.check('a clean tree at the given commit passes', firstRead.ok === true);
t.check('each reading says when it was made (readAt), later for a later reading', typeof firstRead.readAt === 'bigint' && secondRead.readAt > firstRead.readAt);
t.check('another commit is refused, and says which', checkClone(tmp, PINNED_COMMIT).ok === false && checkClone(tmp, PINNED_COMMIT).reason.includes(`at ${head}, not at the pinned commit`));
fs.writeFileSync(path.join(tmp, 'b.txt'), 'b\n');
t.check('an untracked file makes the tree not clean', checkClone(tmp, head).ok === false && checkClone(tmp, head).clean === false);
fs.rmSync(path.join(tmp, 'b.txt'));
fs.writeFileSync(path.join(tmp, 'ignored.txt'), 'i\n');
t.check('an ignored file makes the tree not clean too (--ignored)', checkClone(tmp, head).ok === false);
fs.rmSync(path.join(tmp, 'ignored.txt'));
fs.writeFileSync(path.join(tmp, 'a.txt'), 'changed\n');
t.check('a changed file makes the tree not clean', checkClone(tmp, head).ok === false);
fs.rmSync(tmp, { recursive: true, force: true });
t.check('a folder that is not a repository is refused', checkClone(tmp, head).ok === false && /git could not read/.test(checkClone(tmp, head).reason));

// ---------------------------------------------------------------------------
t.section('The sandbox profile (profile.mjs)');
// ---------------------------------------------------------------------------

const base = { runDir: '/private/tmp/p32-6e-run', nodeDir: '/opt/node', cloneDir: '/Users/someone/repo/.local/p30/third-party/poppy-agent', connectPorts: [50001, 50002], denyRead: ['/Users/someone/repo/.dev-wallet'], label: 'agent' };
const profile = communityAgentProfile(base);
const network = networkOfProfile(profile);
t.check('it allows connecting to the two named ports only, listening nowhere, with no wildcard', network.connect.join() === '50001,50002' && !network.listens && !network.anyPort && network.allowLines === 2);
t.check('it denies the network before allowing the two ports', profile.indexOf('(deny network*)') < profile.indexOf('(allow network-outbound'));
t.check('reads are denied under /Users and /private/tmp, except the run folder, Node and the clone', profile.includes('  (subpath "/Users")') && profile.includes('  (subpath "/private/tmp")') && ['/private/tmp/p32-6e-run', '/opt/node', base.cloneDir].every((p) => profile.includes(`(allow file-read* (subpath "${p}"))`)));
t.check('the secrets folder is denied after every allow line, so the deny wins', profile.lastIndexOf('(allow file-read*') < profile.indexOf('(deny file-read* (subpath "/Users/someone/repo/.dev-wallet"))'));
t.check('the clone is readable but not writable: writes only in the run folder', profile.includes('(deny file-write*)\n(allow file-write* (subpath "/private/tmp/p32-6e-run"))') && !/allow file-write\* \(subpath "\/Users/.test(profile));
t.check('programs only from Node and the run folder; no Mach lookups, no Apple events', profile.includes('(deny process-exec)\n(allow process-exec (subpath "/opt/node") (subpath "/private/tmp/p32-6e-run"))') && profile.includes('(deny mach-lookup)') && profile.includes('(deny appleevent-send)'));
t.check('only the ancestors of the three folders are open to metadata reads, not to listing', profile.includes('  (literal "/Users/someone/repo")') && !profile.includes('(allow file-read* (subpath "/Users/someone/repo"))'));
const refusedProfile = (patch) => throws(() => communityAgentProfile({ ...base, ...patch }));
t.check('a run folder under /Users is refused', /outside \/Users/.test(refusedProfile({ runDir: '/Users/someone/run' }) ?? ''));
t.check('a clone folder of /, /Users or a whole home folder is refused', [{ cloneDir: '/' }, { cloneDir: '/Users' }, { cloneDir: '/Users/someone' }].every((p) => refusedProfile(p) !== null));
t.check('no port, a port below 1024, or a wildcard is refused', [{ connectPorts: [] }, { connectPorts: [80] }, { connectPorts: ['*'] }].every((p) => refusedProfile(p) !== null));
t.check('a path with a quote, a relative path or a deny list that is not a list is refused', [{ runDir: '/private/tmp/r")(allow default' }, { cloneDir: 'relative/clone' }, { denyRead: '/a' }, { denyRead: ['/a"b'] }].every((p) => refusedProfile(p) !== null));

// ---------------------------------------------------------------------------
t.section('The files that run inside the sandbox, and the runner');
// ---------------------------------------------------------------------------

const importsOf = (file) => [...fs.readFileSync(path.join(HERE, file), 'utf8').matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
for (const file of ['driver.mjs', 'shim.mjs', 'probe.mjs']) {
  const imports = importsOf(file);
  t.check(`${file} imports only Node's own modules${file === 'driver.mjs' ? ' and ./shim.mjs' : ''} (the sandbox lets it read nothing else of this project)`, imports.every((s) => s.startsWith('node:') || (file === 'driver.mjs' && s === './shim.mjs')), imports.join(', '));
}
const driverSource = fs.readFileSync(path.join(HERE, 'driver.mjs'), 'utf8');
t.check('the driver turns the global fetch off before it loads the agent', driverSource.indexOf('globalThis.fetch = async') > 0 && driverSource.indexOf('globalThis.fetch = async') < driverSource.indexOf("path.join(plan.cloneDir, 'src', 'agent.ts')"));
t.check('the driver loads only src/agent.ts and src/operations.ts of the clone, by absolute path from the plan', (driverSource.match(/path\.join\(plan\.cloneDir, 'src', '[a-z]+\.ts'\)/g) ?? []).join() === "path.join(plan.cloneDir, 'src', 'agent.ts'),path.join(plan.cloneDir, 'src', 'operations.ts')");
t.check(
  "the driver reaches the wallet interface with node:http (shim.mjs's postToWalletInterface, with the plan's wait for each purpose), never through the agent and never with fetch (slice p32-6g)",
  /async function wallet\([\s\S]*?await postToWalletInterface\(plan\.walletOrigin, purpose, \{ scenario, answer \}, plan\.walletWaitMs\?\.\[purpose\]\)/.test(driverSource) &&
    !/realFetch\(`\$\{plan\.walletOrigin\}/.test(driverSource) &&
    /const realFetch = globalThis\.fetch;\nlet globalFetchCalls = 0;/.test(driverSource),
);
t.check(
  "the driver hands the payment in again while the shop answers 409 with the order still approved, at most the plan's handInWait.attempts in all (slice p32-6g)",
  /for \(let attempt = 2; attempt <= wait\.attempts && paid\.status === 409 && paid\.body\?\.state === 'approved'; attempt \+= 1\)/.test(driverSource) && driverSource.includes("emit('hand-in-again'"),
);
const runSource = fs.readFileSync(path.join(HERE, 'run.mjs'), 'utf8');
const runScenarios = JSON.parse((/const SCENARIOS = (\[[^\]]+\])/.exec(runSource)?.[1] ?? '[]').replaceAll("'", '"'));
const driverScenarios = [...driverSource.matchAll(/^ {2}(?:async )?'?([a-z-]+)'?(?:\(session\)|\(\)|: \(\) =>)/gm)].map((m) => m[1]);
t.check('every scenario the runner asks for is one the driver has', runScenarios.length === 15 && runScenarios.every((s) => driverScenarios.includes(s)), `runner: ${runScenarios.join(', ')}; driver: ${driverScenarios.join(', ')}`);
t.check('the runner checks the clone before it starts anything, and stops when it does not hold', runSource.indexOf('checkClone(CLONE)') < runSource.indexOf('createStandInWorld(') && /if \(!before\.ok\) \{\n\s+finish\(before\.reason\);\n\s+process\.exit\(\);/.test(runSource));
t.check('the runner reads the clone again after the driver ended, and checks that the reading is from after it', /const driverEndedAt = process\.hrtime\.bigint\(\);/.test(runSource) && runSource.indexOf('const driverEndedAt') < runSource.indexOf('const afterClone = checkClone(CLONE);') && runSource.includes('afterClone.readAt > driverEndedAt'));
t.check('the runner starts the driver only after the probe held', runSource.indexOf("sandboxed('probe'") < runSource.indexOf("sandboxed('driver'") && /if \(!probeOk\) \{[\s\S]*?process\.exit\(\);/.test(runSource));
t.check('the files the runner copies into the run folder exist', ['driver.mjs', 'shim.mjs', 'probe.mjs'].every((f) => fs.existsSync(path.join(HERE, f))) && runSource.includes("const SANDBOXED_FILES = ['driver.mjs', 'shim.mjs', 'probe.mjs'];"));

// ---------------------------------------------------------------------------
t.section("The wallet poster (shim.mjs, postToWalletInterface): node:http, one deadline of its own (slice p32-6g)");
// ---------------------------------------------------------------------------

{
  // A server with http.Server's own limits made short (requestTimeout and the check of them), to show that they do not end
  // a request that has fully arrived while the answer takes longer; and that the poster's own deadline does end it.
  const seen = [];
  const slow = http.createServer({ requestTimeout: 1000, headersTimeout: 1000, connectionsCheckingInterval: 100 }, (req, res) => {
    seen.push({ host: req.headers.host ?? null, origin: req.headers.origin ?? null, url: req.url, method: req.method });
    req.resume();
    req.on('end', () => setTimeout(() => res.end(JSON.stringify({ ok: true, late: true })), Number(req.url === '/approve' ? 1500 : 3000)));
  });
  await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${slow.address().port}`;
  const started = Date.now();
  const late = await postToWalletInterface(origin, 'approve', { scenario: 'x' }, 10_000);
  const tookMs = Date.now() - started;
  t.check('an answer that comes 1.5 seconds after the whole request, past the server\'s requestTimeout of 1 second, still arrives', late.status === 200 && JSON.parse(late.text).late === true && tookMs >= 1400, `${tookMs} ms`);
  t.check('  the request carried Host 127.0.0.1:<port> and no Origin, as the wallet interface\'s rule needs', seen[0]?.host === `127.0.0.1:${slow.address().port}` && seen[0].origin === null && seen[0].method === 'POST' && seen[0].url === '/approve');
  const cut = await rejects(postToWalletInterface(origin, 'pay', { scenario: 'x' }, 400));
  t.check("the poster's own deadline ends a request whose answer takes longer, with its sentence", cut === 'the wallet interface did not answer the pay request within 0.4 seconds', cut);
  t.check('  a request without a wait is refused before anything is sent', (await rejects(postToWalletInterface(origin, 'pay', {}, undefined))) === "no wait is given for the wallet interface's pay" && seen.length === 2);
  slow.closeAllConnections();
  await new Promise((resolve) => slow.close(resolve));
}

// ---------------------------------------------------------------------------
t.section('The real mode: its waits and bounds (real-run.mjs, real-options.mjs)');
// ---------------------------------------------------------------------------

t.check('the bounds of the real mode: one approval, one payment, two requests in all', JSON.stringify(REAL_LIMITS) === JSON.stringify({ approvalsPerScenario: 1, paymentsPerScenario: 1, total: 2 }));
t.check(
  '  runRealMode hands exactly those bounds, and the statement, to the wallet interface',
  /createWalletInterface\(\{ wallet: deferredWallet, clock, purchase: statement, limits: REAL_LIMITS, statusPolls \}\)/.test(fs.readFileSync(path.join(HERE, 'real-run.mjs'), 'utf8')),
);
t.check(
  "the waits are made from Scout's limits, reused (TIME_LIMITS, STATUS_POLLS, HAND_IN_WAIT, NODE_TIMEOUT_MS)",
  TIME_LIMITS.userRequestMs === 300_000 && TIME_LIMITS.readRequestMs === 60_000 && STATUS_POLLS.attempts === 60 && STATUS_POLLS.intervalMs === 3_000 && HAND_IN_WAIT.attempts === 10 && HAND_IN_WAIT.intervalMs === 3_000 && NODE_TIMEOUT_MS === 30_000,
);
t.check(
  '  the approval: the wallet seam\'s limit for a request the user answers, plus one minute (6 minutes)',
  REAL_WAITS.walletApproveMs === TIME_LIMITS.userRequestMs + WAIT_MARGIN_MS && REAL_WAITS.walletApproveMs === 360_000,
  String(REAL_WAITS.walletApproveMs),
);
t.check(
  '  the payment: that limit, then every status request at its own limit and interval, plus one minute (69 minutes, the worst case)',
  REAL_WAITS.walletPayMs === TIME_LIMITS.userRequestMs + STATUS_POLLS.attempts * (TIME_LIMITS.readRequestMs + STATUS_POLLS.intervalMs) + WAIT_MARGIN_MS && REAL_WAITS.walletPayMs === 4_140_000,
  String(REAL_WAITS.walletPayMs),
);
t.check(
  "  the hand-in: Scout's HAND_IN_WAIT; the driver in all: both waits, every hand-in with the node's limit, and five minutes (85.5 minutes)",
  JSON.stringify(REAL_WAITS.handInWait) === JSON.stringify(HAND_IN_WAIT) && REAL_WAITS.driverMs === 360_000 + 4_140_000 + 10 * (3_000 + 30_000) + DRIVER_MARGIN_MS && REAL_WAITS.driverMs === 5_130_000,
  String(REAL_WAITS.driverMs),
);
t.check(
  "  each wait outlasts the 300 seconds after which Node's fetch would give up waiting for an answer's headers",
  REAL_WAITS.walletApproveMs > 300_000 && REAL_WAITS.walletPayMs > 300_000,
);
const shortWaits = realWaits({ limits: { userRequestMs: 1000, readRequestMs: 100 }, statusPolls: { attempts: 2, intervalMs: 10 }, handInWait: { attempts: 3, intervalMs: 5 }, nodeTimeoutMs: 50, margin: 7, driverMargin: 11 });
t.check('realWaits follows its inputs (the offline run passes shorter ones)', shortWaits.walletApproveMs === 1007 && shortWaits.walletPayMs === 1000 + 2 * 110 + 7 && shortWaits.driverMs === 1007 + 1227 + 3 * 55 + 11, JSON.stringify(shortWaits));

// ---------------------------------------------------------------------------
t.section("The connection's name (COMMUNITY_AGENT_METADATA) and WalletConnect's client options");
// ---------------------------------------------------------------------------

t.check('the name, description, address and no icon, nothing else', JSON.stringify(Object.keys(COMMUNITY_AGENT_METADATA)) === JSON.stringify(['name', 'description', 'url', 'icons']) && COMMUNITY_AGENT_METADATA.icons.length === 0);
t.check('  the name says what it is: the Personal Agent Protocol\'s community agent, a demonstration, and not Scout', COMMUNITY_AGENT_METADATA.name === 'Community agent (Personal Agent Protocol, demonstration)' && !/Scout/.test(COMMUNITY_AGENT_METADATA.name + COMMUNITY_AGENT_METADATA.description));
t.check(
  '  the description says it is the protocol\'s community agent run by this project\'s wrapper on a test network, and that the name is what the app says about itself',
  /test network/.test(COMMUNITY_AGENT_METADATA.description) && /community agent/.test(COMMUNITY_AGENT_METADATA.description) && /wrapper/.test(COMMUNITY_AGENT_METADATA.description) && /this name is what the app says about itself/.test(COMMUNITY_AGENT_METADATA.description),
);
const agentHost = new URL(COMMUNITY_AGENT_METADATA.url).host;
t.check('  its address is under .example (RFC 2606) and differs from Scout\'s', COMMUNITY_AGENT_METADATA.url.startsWith('https://') && agentHost.endsWith('.example') && COMMUNITY_AGENT_METADATA.url !== SCOUT_METADATA.url, agentHost);
const wcOptions = signClientOptions({ projectId: '0'.repeat(32), metadata: COMMUNITY_AGENT_METADATA });
t.check(
  "signClientOptions hands WalletConnect's client the community agent's metadata, telemetry off, the logger silent, no relay address and no folder",
  JSON.stringify(wcOptions.metadata) === JSON.stringify({ name: COMMUNITY_AGENT_METADATA.name, description: COMMUNITY_AGENT_METADATA.description, url: COMMUNITY_AGENT_METADATA.url, icons: [] }) && wcOptions.telemetryEnabled === false && wcOptions.logger === 'silent' && !('relayUrl' in wcOptions) && !('storageOptions' in wcOptions),
);
t.check("  without a name it gives Scout's, as before (Scout's runs are unchanged)", JSON.stringify(signClientOptions({ projectId: '0'.repeat(32) }).metadata) === JSON.stringify({ name: SCOUT_METADATA.name, description: SCOUT_METADATA.description, url: SCOUT_METADATA.url, icons: [] }));
t.check("  importing that file for signClientOptions loaded none of WalletConnect's packages (CommonJS's module cache holds none)", !Object.keys(createRequire(import.meta.url).cache).some((f) => f.includes(`${path.sep}@walletconnect${path.sep}`)));
t.check('  metadata without a name is refused', throws(() => signClientOptions({ projectId: '0'.repeat(32), metadata: { description: 'x', url: 'https://x.example' } })) === "The connecting app's metadata needs a name.");
const namedClient = createStandInWalletConnectClient({ account: labelAddress('check: a smart account'), metadata: COMMUNITY_AGENT_METADATA });
await namedClient.connect({ optionalNamespaces: {} });
t.check("the stand-in client holds the metadata it is given and hands it with the proposal, as the library's connect does", namedClient.metadata.name === COMMUNITY_AGENT_METADATA.name && namedClient.log.proposers[0]?.name === COMMUNITY_AGENT_METADATA.name);
{
  // The app's purchase card and payment line, read at source: neither takes the dApp's name or address.
  const appDemo = path.resolve(HERE, '../../../../app/src/demo/agent-purchase');
  const sources = ['approval-card.ts', 'payment-line.ts', 'register.ts'].map((f) => fs.readFileSync(path.join(appDemo, f), 'utf8'));
  t.check(
    "the app's purchase card and payment line (approval-card.ts, payment-line.ts, register.ts) name no dApp metadata, name or address: what they show does not depend on what the connection calls itself",
    sources.every((text) => !/metadata|dappName|dapp\.|proposer|\burl\b/i.test(text)),
  );
}

// ---------------------------------------------------------------------------
t.section("The wallet interface's record of payments, and the real mode's own reading of the payment (ownReading)");
// ---------------------------------------------------------------------------

{
  const w = await freshWorld();
  const made = makeInterface(w);
  const offer2 = await startOrderAt(w);
  const approval2 = await made.approve('purchase', offer2);
  await handIn(w, '/orders', approval2.headers, ORDER);
  const payment2 = await made.pay('purchase', offer2);
  const paid2 = await handIn(w, '/orders/ord_0001', {}, JSON.stringify(payment2.json));
  const [record] = made.payments;
  t.check(
    'the interface records the one payment it reported: the operation and its revision, the engine\'s reading of it, the payer and the transaction',
    paid2.status === 200 && made.payments.length === 1 && record.scenario === 'purchase' && record.operationId === 'ord_0001' && record.revision === 'r1' && record.op.amount === BigInt(ITEM.price) && record.payer === w.wallet.account && record.transaction === payment2.json.transaction,
  );
  const statement = purchaseStatement(statementFor(w));
  const base = { payments: made.payments, ledger: w.shop.orders(), transport: w.chain.transport, statement, expectedPayer: w.wallet.account };
  const held = await ownReading(base);
  t.check(
    "the run's own reading holds: the order the shop accepted, the transaction the wallet reported, and the receipt read from the chain, judged by the engine's verifyPersonalAgentPayment",
    held.valid && held.transaction === payment2.json.transaction.toLowerCase() && /^the shop accepted transaction 0x[0-9a-f]{64} for order ord_0001, and this run's own reading of its receipt from the node confirms it: block \d+, status success, a Transfer of exactly 250000 base units/.test(held.sentence),
    held.sentence,
  );
  /** A transport that changes the receipt the chain gives. */
  const receiptAs = (change) => async (method, params) => {
    const answer = await w.chain.transport(method, params);
    return method === 'eth_getTransactionReceipt' && answer ? change(structuredClone(answer)) : answer;
  };
  const otherTopic = `0x${'0'.repeat(24)}${labelAddress('check: another payee').slice(2).toLowerCase()}`;
  const CONTROLS = [
    ['the receipt names another payee', { transport: receiptAs((r) => ({ ...r, logs: r.logs.map((l) => (l.topics.length === 3 ? { ...l, topics: [l.topics[0], l.topics[1], otherTopic] } : l)) })) }, /fails the engine's verifyPersonalAgentPayment: The transaction holds no Transfer of exactly the amount, of the token, from the payer to the payee\.$/],
    ['the receipt moves another amount', { transport: receiptAs((r) => ({ ...r, logs: r.logs.map((l) => (l.topics.length === 3 ? { ...l, data: `0x${(BigInt(ITEM.price) - 1n).toString(16).padStart(64, '0')}` } : l)) })) }, /The transaction holds no Transfer of exactly the amount/],
    ['the Transfer comes from another contract', { transport: receiptAs((r) => ({ ...r, logs: r.logs.map((l) => ({ ...l, address: labelAddress('check: another token') })) })) }, /The transaction holds no Transfer of exactly the amount/],
    ['the receipt shows a revert', { transport: receiptAs((r) => ({ ...r, status: '0x0' })) }, /does not show success \(status 0x0\)\.$/],
    ['the node has no receipt', { transport: receiptAs(() => null) }, /the node has no receipt for 0x[0-9a-f]{64}\.$/],
    ['the node answers with another transaction\'s receipt', { transport: receiptAs((r) => ({ ...r, transactionHash: `0x${'ab'.repeat(32)}` })) }, /the receipt of another transaction/],
    ['the node cannot be asked', { transport: async () => Promise.reject(new Error('stand-in: the node timed out')) }, /could not be asked for the receipt of 0x[0-9a-f]{64} \(stand-in: the node timed out\)\.$/],
    ['the shop accepted another transaction', { ledger: w.shop.orders().map((o) => ({ ...o, transaction: `0x${'cd'.repeat(32)}` })) }, /the shop accepted transaction 0x(cd){32}, but the wallet reported 0x[0-9a-f]{64}\.$/],
    ['the shop shows two paid orders', { ledger: [...w.shop.orders(), { ...w.shop.orders()[0], order_id: 'ord_0099' }] }, /the shop's ledger shows 2 paid order\(s\)/],
    ['the shop shows no paid order', { ledger: w.shop.orders().map((o) => ({ ...o, state: 'approved' })) }, /the shop's ledger shows 0 paid order\(s\)/],
    ['the paid order is another one than the operation the wallet paid', { ledger: w.shop.orders().map((o) => ({ ...o, order_id: 'ord_0042' })) }, /the shop's paid order is ord_0042, but the wallet paid operation ord_0001/],
    ['no payment was recorded', { payments: [] }, /the wallet interface recorded 0 payment\(s\)/],
    ['two payments were recorded', { payments: [record, record] }, /the wallet interface recorded 2 payment\(s\)/],
    ['the paid operation does not match what the run buys', { statement: purchaseStatement(statementFor(w, { payee: labelAddress('check: another payee') })) }, /the paid operation does not match what this run buys \(it names another payee\)/],
    ['another payer was expected', { expectedPayer: labelAddress('check: another account') }, /The payer is not the account this order expects\.$/],
  ];
  for (const [what, change, expected] of CONTROLS) {
    const verdict = await ownReading({ ...base, ...change });
    t.check(`a negative control of the own reading, ${what}: it does not hold, and says why`, verdict.valid === false && verdict.sentence.startsWith("this run's own reading does NOT confirm the payment: ") && expected.test(verdict.sentence), verdict.sentence);
  }
  await w.close();
}

// ---------------------------------------------------------------------------
t.section('The pairing display: the link on the console only');
// ---------------------------------------------------------------------------

{
  const consoleLines = [];
  const kept = [];
  const link = `wc:${'0'.repeat(63)}1@2?relay-protocol=irn&symKey=${'ab'.repeat(32)}`;
  await pairingDisplay({ toConsole: (l) => consoleLines.push(l), toLog: (l) => kept.push(l) })(link);
  t.check('the link and the lines about the sheet go to the console, and the kept log gets the one line that says so, without the link', consoleLines.includes(link) && kept.length === 1 && kept[0] === PAIRING_NOT_KEPT && !kept.some((l) => l.includes(link)));
  const lines = pairingLines(link);
  t.check(
    '  the lines name the agent and the methods the phone will list, and say to connect as the smart account',
    lines.some((l) => l.includes(`names the dApp "${COMMUNITY_AGENT_METADATA.name}"`) && l.includes('eth_signTypedData_v4, wallet_sendCalls, wallet_getCallsStatus, wallet_getCapabilities')) && lines.some((l) => l === 'Under "Connect as", tap the smart account, then "Approve connection".'),
  );
}

// ---------------------------------------------------------------------------
t.section("The real mode's options, banner and dry run (real-options.mjs, real-run.mjs)");
// ---------------------------------------------------------------------------

const RTMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p32-6g-check-')));
try {
  const PATH_MARK = 'path-that-stands-for-a-provider-key';
  const runDir = path.join(RTMP, 'run');
  fs.mkdirSync(runDir);
  const nodeFile = path.join(RTMP, 'node-url.txt');
  fs.writeFileSync(nodeFile, `https://sepolia.node.invalid/v1/${PATH_MARK}\n`);
  const fakeClone = path.join(RTMP, 'clone');
  fs.mkdirSync(path.join(fakeClone, 'src'), { recursive: true });
  fs.mkdirSync(path.join(fakeClone, '.git'));
  fs.writeFileSync(path.join(fakeClone, 'src', 'agent.ts'), '// not the agent: a file the dry run must not load\nthrow new Error("loaded");\n');
  const TOKEN = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const PAYEE = labelAddress('check: the payee');
  const FAKE_PROJECT_ID = '0'.repeat(32);
  const argv = ['--run-dir', runDir, '--node-url-file', nodeFile, '--token', TOKEN, '--payee', PAYEE, '--wc-project-id', FAKE_PROJECT_ID, '--clone', fakeClone];
  const parsedR = parseRealArguments(argv);
  t.check('the options are read', parsedR.ok && parsedR.options.account === null && parsedR.options.dryRun === false && parsedR.options.clone === fakeClone);
  t.check('--dry-run takes no value', parseRealArguments([...argv, '--dry-run']).options?.dryRun === true);
  t.check('an unknown option is refused (there is no option to send, settle or pay more)', /"--settle" is not an option/.test(parseRealArguments([...argv, '--settle']).reason ?? '') && /"--payer" is not an option/.test(parseRealArguments([...argv, '--payer', 'regular']).reason ?? ''));
  t.check('an option given twice is refused', /--token is given twice/.test(parseRealArguments([...argv, '--token', TOKEN]).reason ?? ''));
  t.check('an option without its value is refused', /--account needs a value/.test(parseRealArguments([...argv, '--account']).reason ?? '') && /--account needs a value/.test(parseRealArguments([...argv, '--account', '--dry-run']).reason ?? ''));
  for (const name of REQUIRED) {
    const at = argv.indexOf(name);
    t.check(`${name} is required`, parseRealArguments([...argv.slice(0, at), ...argv.slice(at + 2)]).reason === `${name} must be given`);
  }
  const checkedR = checkRealOptions(parsedR.options);
  t.check('the options are checked without contacting anything; the node is shown by its host only', checkedR.ok && checkedR.real.nodeHost === 'sepolia.node.invalid' && checkedR.real.clone === fakeClone && checkedR.real.projectIdSource === 'the project id given with --wc-project-id', JSON.stringify(checkedR.reason ?? checkedR.real?.nodeHost));
  const faultR = (change, expected, name) => {
    const r = checkRealOptions({ ...parsedR.options, ...change });
    t.check(`refused: ${name}`, !r.ok && expected.test(r.reason) && !r.reason.includes(PATH_MARK), r.reason ?? 'accepted');
  };
  faultR({ runDir: '/Users/someone/community-run' }, /must lie outside \/Users/, 'a run folder under /Users');
  faultR({ runDir: '/private/tmp' }, /must be a folder of its own/, 'a run folder too near /');
  faultR({ runDir: path.join(RTMP, 'none') }, /there is no folder/, 'a run folder that does not exist');
  faultR({ runDir: nodeFile }, /is not a folder/, 'a run folder that is a file');
  const twoLinesR = path.join(RTMP, 'two.txt');
  fs.writeFileSync(twoLinesR, 'https://a.invalid\nhttps://b.invalid\n');
  faultR({ nodeUrlFile: twoLinesR }, /must hold exactly one line/, 'a node-address file of two lines');
  const plainR = path.join(RTMP, 'plain.txt');
  fs.writeFileSync(plainR, `http://node.invalid/${PATH_MARK}\n`);
  faultR({ nodeUrlFile: plainR }, /uses http:\/\/ for node\.invalid/, 'http:// to a node not on this Mac');
  faultR({ nodeUrlFile: path.join(RTMP, 'none.txt') }, /there is no file/, 'a node-address file that does not exist');
  faultR({ token: 'usdc' }, /--token must be an address/, 'a token that is not an address');
  faultR({ payee: '0x12' }, /--payee must be an address/, 'a payee that is not an address');
  faultR({ account: '0x1' }, /--account must be an address/, 'an account that is not an address');
  faultR({ clone: runDir }, /is not the community agent's clone/, 'a clone folder without src/agent.ts and .git');
  const halfClone = path.join(RTMP, 'half-clone');
  fs.mkdirSync(path.join(halfClone, 'src'), { recursive: true });
  fs.writeFileSync(path.join(halfClone, 'src', 'agent.ts'), '// not the agent\n');
  faultR({ clone: halfClone }, /is not the community agent's clone/, 'a clone folder with src/agent.ts but no .git');
  const gitOnly = path.join(RTMP, 'git-only');
  fs.mkdirSync(path.join(gitOnly, '.git'), { recursive: true });
  faultR({ clone: gitOnly }, /is not the community agent's clone/, 'a clone folder with .git but no src/agent.ts');
  faultR({ wcProjectId: 'my-id' }, /--wc-project-id must be "app"/, 'a project id of another shape');
  t.check('without --clone, the clone is looked for in the main checkout\'s .local/p30/third-party/poppy-agent', (() => {
    const r = checkRealOptions({ ...parsedR.options, clone: null });
    return r.ok ? r.real.clone === path.join(r.real.mainCheckout, '.local', 'p30', 'third-party', 'poppy-agent') : /\.local\/p30\/third-party\/poppy-agent is not the community agent's clone/.test(r.reason);
  })());
  // mainCheckoutOf, on throwaway folders shaped as a checkout and as a worktree.
  const fakeMain = path.join(RTMP, 'main');
  fs.mkdirSync(path.join(fakeMain, '.git', 'worktrees', 'wt'), { recursive: true });
  fs.writeFileSync(path.join(fakeMain, '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
  const fakeWt = path.join(RTMP, 'wt');
  fs.mkdirSync(fakeWt);
  fs.writeFileSync(path.join(fakeWt, '.git'), `gitdir: ${path.join(fakeMain, '.git', 'worktrees', 'wt')}\n`);
  t.check('mainCheckoutOf: a checkout is its own main checkout; a worktree\'s is read from its .git file and commondir; a folder without .git has none', mainCheckoutOf(fakeMain) === fakeMain && mainCheckoutOf(fakeWt) === fakeMain && mainCheckoutOf(RTMP) === null);
  const banner = bannerLines(checkedR.real, REAL_WAITS);
  t.check('the banner says the run asks for one approval and one REAL PAYMENT of test USDC from the smart account to the payee, through the bundler', banner.some((l) => l.includes('ONE APPROVAL AND ONE REAL PAYMENT of test USDC') && l.includes("SMART account") && l.includes(PAYEE) && l.includes('bundler')));
  t.check('  that no key of this project is used, that it contacts WalletConnect\'s relay, and the node by its host only', banner.some((l) => l.includes('No key of this project is used')) && banner.some((l) => l.includes("WalletConnect's relay")) && banner.some((l) => l.includes('sepolia.node.invalid (only the host is shown)')) && !banner.some((l) => l.includes(PATH_MARK)));
  t.check('  the agent\'s name on the phone, the pinned commit, the two ports, the bounds and the waits in minutes; never the project id', banner.some((l) => l.includes(COMMUNITY_AGENT_METADATA.name)) && banner.some((l) => l.includes(PINNED_COMMIT) && l.includes('two ports of 127.0.0.1')) && banner.some((l) => l.includes('at most 1 approval and 1 payment, 2 requests in all')) && banner.some((l) => l.includes('6 minutes for the approval and 69 minutes for the payment') && l.includes('after 86 minutes')) && !banner.some((l) => l.includes(FAKE_PROJECT_ID)));
  t.check('  with --account, the account the connection must be for', bannerLines({ ...checkedR.real, account: PAYEE }, REAL_WAITS).some((l) => l.includes(`It must be for ${PAYEE}.`)));

  // The dry run, in a child process that records every module it resolves, every connection it opens and every process it starts.
  const probeFile = path.join(RTMP, 'dry-run-probe.mjs');
  fs.writeFileSync(
    probeFile,
    [
      "import { registerHooks, syncBuiltinESMExports } from 'node:module';",
      "import net from 'node:net';",
      "import cp from 'node:child_process';",
      'const loaded = [];',
      'registerHooks({ resolve(specifier, context, next) { const r = next(specifier, context); loaded.push(r.url); return r; } });',
      'let connections = 0;',
      'let processes = 0;',
      'const original = net.Socket.prototype.connect;',
      'net.Socket.prototype.connect = function (...a) { connections += 1; return original.apply(this, a); };',
      'globalThis.fetch = async () => { connections += 1; throw new Error("no fetch in a dry run"); };',
      "for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) { const f = cp[name]; cp[name] = function (...a) { processes += 1; return f.apply(this, a); }; }",
      'syncBuiltinESMExports();',
      `const { main } = await import(${JSON.stringify(pathToFileURL(path.join(HERE, 'real-run.mjs')).href)});`,
      'const code = await main(process.argv.slice(2));',
      'console.log("PROBE " + JSON.stringify({ code, connections, processes, loaded }));',
    ].join('\n'),
  );
  const runProbe = (args) => {
    const r = spawnSync(process.execPath, [probeFile, ...args], { encoding: 'utf8', env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: os.homedir(), LANG: 'en_US.UTF-8' } });
    const lines = `${r.stdout}${r.stderr}`.split('\n').filter((l) => l !== '');
    return { lines, report: JSON.parse((lines.find((l) => l.startsWith('PROBE ')) ?? 'PROBE {}').slice(6)), printed: lines.filter((l) => !l.startsWith('PROBE ')) };
  };
  const dry = runProbe([...argv, '--dry-run']);
  const DRY_LAST =
    'Dry run: the options are complete. The clone was looked at by its files only (src/agent.ts and .git); git was not run. ' +
    "Nothing was contacted, no process was started, and none of the community agent's code nor WalletConnect's library was loaded.";
  t.check('the dry run ends with 0 after the banner and its last line', dry.report.code === 0 && dry.printed[0]?.startsWith('THIS RUN USES THE REAL WALLET') && dry.printed.at(-1) === DRY_LAST, dry.printed.at(-1));
  t.check('  it printed the banner as bannerLines makes it, word for word', JSON.stringify(dry.printed.slice(0, -1)) === JSON.stringify(banner.filter((l) => l !== '')), dry.printed.length);
  t.check('  it opened no connection, called fetch never and started no process', dry.report.connections === 0 && dry.report.processes === 0, `${dry.report.connections} connection(s), ${dry.report.processes} process(es)`);
  const dryFiles = (dry.report.loaded ?? []).filter((u) => u.startsWith('file:'));
  const dryPackages = [...new Set(dryFiles.map((u) => /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(u)?.[1]).filter(Boolean))].sort();
  const repoRoot = path.resolve(HERE, '../../../..');
  t.check(
    "  it loaded none of the agent's code (nothing from the clone), not WalletConnect's library or the file that loads it, and nothing from the run folder",
    dryFiles.length > 10 && !dryFiles.some((u) => u.startsWith(pathToFileURL(fakeClone).href) || u.startsWith(pathToFileURL(runDir).href) || u.endsWith('/walletconnect-client.mjs')) && !dryPackages.some((p) => /^@walletconnect\//.test(p)),
    `packages: ${dryPackages.join(', ') || 'none'}`,
  );
  t.check('  every module it loaded is a built-in or a file of this repository', dryFiles.every((u) => u.startsWith(pathToFileURL(repoRoot).href) || u === pathToFileURL(probeFile).href), dryFiles.filter((u) => !u.startsWith(pathToFileURL(repoRoot).href)).join(', '));
  t.check('  it printed neither the node address nor the project id', !dry.printed.some((l) => l.includes(PATH_MARK) || l.includes(FAKE_PROJECT_ID)));
  const badDry = runProbe([...argv.filter((a) => a !== '--payee' && a !== PAYEE), '--dry-run']);
  t.check('a missing option ends the command with 2 and the usage, before the banner', badDry.report.code === 2 && badDry.printed[0] === 'Not started: --payee must be given.' && badDry.printed[1]?.startsWith('usage: ') && !badDry.printed.some((l) => l.startsWith('THIS RUN')));
  const badCheck = runProbe([...argv.map((a) => (a === TOKEN ? 'usdc' : a)), '--dry-run']);
  t.check('an option that fails its check ends the command with 2, before the banner', badCheck.report.code === 2 && badCheck.printed[0] === 'Not started: --token must be an address (0x and 40 hex digits).' && badCheck.report.connections === 0 && badCheck.report.processes === 0);
} finally {
  fs.rmSync(RTMP, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
t.section('The lines of sandboxed processes: their prefix kept, their control characters made visible (sandbox-kit.mjs)');
// ---------------------------------------------------------------------------

t.check(
  'visible() replaces escape, carriage return, a bidirectional override, a line separator and a zero-width space by their code points',
  visible('a\u001b[2Jb\rc\u202ed\u2028e\u200bf\u0007') === 'a[U+001B][2Jb[U+000D]c[U+202E]d[U+2028]e[U+200B]f[U+0007]',
  visible('a\u001b[2Jb\rc\u202ed\u2028e\u200bf\u0007'),
);
t.check('  and leaves ordinary text, accents and other scripts included, as it is', visible('PASS | 17/17 — ok; é, ü, 日本') === 'PASS | 17/17 — ok; é, ü, 日本');
{
  const kit = fs.readFileSync(path.join(HERE, 'sandbox-kit.mjs'), 'utf8');
  const realRun = fs.readFileSync(path.join(HERE, 'real-run.mjs'), 'utf8');
  t.check(
    "the runner keeps, logs and passes on each line only after visible(), and logs it behind '[sandboxed <name>] '",
    /const text = visible\(raw\);\s*proc\.lines\.push\(text\);\s*log\.write\(`\[sandboxed \$\{name\}\] \$\{text\}\\n`\);\s*onLine\?\.\(text\);/.test(kit),
  );
  t.check(
    '  the real mode prints the probe\'s and the driver\'s lines behind their prefix, and the shop\'s, the phone\'s and WalletConnect\'s behind theirs',
    realRun.includes("print(`  [sandboxed probe] ${line}`)") && realRun.includes("onLine: (line) => print(`  [sandboxed driver] ${line}`)") && realRun.includes("print(`      [shop] ") && realRun.includes("print(`      [phone] ") && realRun.includes("print(`  [walletconnect] ${text}`)"),
  );
}
{
  // The CTO's review of slice p32-6g: text that reaches the run's own lines by way of a parsed EVENT line.
  const escaped = 'EVENT {"kind":"scenario-error","error":"x\\u001b[2Jy\\u202ez\\u009bw"}';
  const parsed = JSON.parse(visible(escaped).slice(6)).error;
  t.check(
    "an EVENT line that writes its control characters as JSON escapes passes visible() unchanged, and parsing it gives the characters themselves",
    visible(escaped) === escaped && parsed === 'x\u001b[2Jy\u202ez\u009bw',
  );
  const shown = [];
  const printer = visiblePrinter((line) => shown.push(line));
  printer(`CHECK FAIL | the driver ran | ${parsed}`);
  printer(`CHECK FAIL | the answer | ${JSON.stringify({ reason: 'y\u202ez\u009bw' })}`);
  printer();
  t.check(
    '  visiblePrinter shows such text, alone or inside JSON.stringify (which leaves U+202E and U+009B as they are), by its code points, and an empty line as an empty line',
    shown.length === 3 && shown[0] === 'CHECK FAIL | the driver ran | x[U+001B][2Jy[U+202E]z[U+009B]w' && shown[1] === 'CHECK FAIL | the answer | {"reason":"y[U+202E]z[U+009B]w"}' && shown[2] === '',
    JSON.stringify(shown),
  );
  const realRun = fs.readFileSync(path.join(HERE, 'real-run.mjs'), 'utf8');
  t.check(
    '  the real mode prints every line of its own through visiblePrinter: the printer it is given is used for nothing else',
    /export async function runRealMode\(\{ real, print: printAsGiven, [^)]*\}\) \{\n  const print = visiblePrinter\(printAsGiven\);\n/.test(realRun) && realRun.split('printAsGiven').length - 1 === 2,
  );
}

t.finish();
// demo:agent-purchase end
