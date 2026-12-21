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
// Usage: node scripts/prototypes/personal-agent/community-agent/check-community-agent.mjs
// It prints one line per check and ends with "N passed, M failed".

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCounter } from '../../../../demo/agent-purchase/checks/harness.mjs';
import { createStandInWorld, manualClock } from '../../../../demo/agent-purchase/stand-ins/world.mjs';
import { labelAddress } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { CATALOGUE, COMPANY, MAX_QUANTITY, SHOP } from '../../../../demo/agent-purchase/shop/catalogue.mjs';
import { createAgentBody } from '../../../../demo/agent-purchase/agent/body.mjs';
import { REFUSED_BODY_WAIT_MS, createWalletInterface, purchaseMismatch, purchaseStatement, serveWalletInterface } from './bridge.mjs';
import { PINNED_COMMIT, checkClone, compareWalletRequests, recordOf } from './compare.mjs';
import { discoveryDocument, openApiDocument } from './documents.mjs';
import { communityAgentProfile, networkOfProfile } from './profile.mjs';
import { DISCOVERY_PATH, OPENAPI_PATH, createShopFetch } from './shim.mjs';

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
t.check('the driver reaches the wallet interface with the platform fetch, never through the agent', /async function wallet\([\s\S]*?await realFetch\(`\$\{plan\.walletOrigin\}/.test(driverSource));
const runSource = fs.readFileSync(path.join(HERE, 'run.mjs'), 'utf8');
const runScenarios = JSON.parse((/const SCENARIOS = (\[[^\]]+\])/.exec(runSource)?.[1] ?? '[]').replaceAll("'", '"'));
const driverScenarios = [...driverSource.matchAll(/^ {2}(?:async )?'?([a-z-]+)'?(?:\(session\)|\(\)|: \(\) =>)/gm)].map((m) => m[1]);
t.check('every scenario the runner asks for is one the driver has', runScenarios.length === 15 && runScenarios.every((s) => driverScenarios.includes(s)), `runner: ${runScenarios.join(', ')}; driver: ${driverScenarios.join(', ')}`);
t.check('the runner checks the clone before it starts anything, and stops when it does not hold', runSource.indexOf('checkClone(CLONE)') < runSource.indexOf('createStandInWorld(') && /if \(!before\.ok\) \{\n\s+finish\(before\.reason\);\n\s+process\.exit\(\);/.test(runSource));
t.check('the runner reads the clone again after the driver ended, and checks that the reading is from after it', /const driverEndedAt = process\.hrtime\.bigint\(\);/.test(runSource) && runSource.indexOf('const driverEndedAt') < runSource.indexOf('const afterClone = checkClone(CLONE);') && runSource.includes('afterClone.readAt > driverEndedAt'));
t.check('the runner starts the driver only after the probe held', runSource.indexOf("sandboxed('probe'") < runSource.indexOf("sandboxed('driver'") && /if \(!probeOk\) \{[\s\S]*?process\.exit\(\);/.test(runSource));
t.check('the files the runner copies into the run folder exist', ['driver.mjs', 'shim.mjs', 'probe.mjs'].every((f) => fs.existsSync(path.join(HERE, f))) && runSource.includes("const SANDBOXED_FILES = ['driver.mjs', 'shim.mjs', 'probe.mjs'];"));

t.finish();
// demo:agent-purchase end
