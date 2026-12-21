// Checks of the demonstration's shop with Scout, the stand-in wallet and the
// stand-in chain, entirely offline: real HTTP, but on 127.0.0.1 only.
//
// What it proves:
//  - Path 1 and Path 2 complete from end to end with the scripted brain.
//  - Every dishonest or broken case built here ends in a refusal with the
//    right reason and no receipt. Where the engine's module already proves a
//    case (the cryptography, the strict reading of messages), this proves
//    that the shop passes the module's refusal on and ends the order.
//  - The shop reads the token's EIP-712 name and version from the token.
//  - The shop listens on loopback only, and its presenter's page loads
//    nothing from anywhere.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-purchase.mjs

import net from 'node:net';
import { createAgentBody } from '../agent/body.mjs';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { runAgent } from '../agent/loop.mjs';
import {
  POPPY_APPROVAL_HEADER,
  TRANSFER_TOPIC,
  X402_PAYMENT_REQUIRED_HEADER,
  X402_PAYMENT_RESPONSE_HEADER,
  X402_PAYMENT_SIGNATURE_HEADER,
  addressTopic,
  decodeX402Header,
  encodeX402Header,
  parseX402PaymentPayload,
  parseX402SettlementResponse,
  toHex,
  toWord,
} from '../engine.mjs';
import { PRESENTER_PAGE_CSP } from '../shop/presenter-page.mjs';
import { SHOP_HOST } from '../shop/shop.mjs';
import { labelAddress } from '../stand-ins/chain.mjs';
import { createStandInWallet } from '../stand-ins/wallet.mjs';
import { createStandInWorld } from '../stand-ins/world.mjs';
import { approvalHeaders, authorizationHeaders, createCounter, handInApproval, http, payWithWallet, startOrder } from './harness.mjs';

const { check, section, finish } = createCounter('check-agent-purchase');
const OTHER_ADDRESS = labelAddress('check: some other address');
const worlds = [];

async function world(options) {
  const w = await createStandInWorld(options);
  worlds.push(w);
  return w;
}

async function scriptedRun(w, { path, itemId = 'squeaky-bone', quantity = 1 }) {
  const body = createAgentBody({ shopUrl: w.url, wallet: w.wallet, clock: w.clock, statusPolls: { attempts: 3, intervalMs: 0 } });
  return runAgent({ body, brain: createScriptedBrain({ itemId, quantity, path }), task: `Buy ${quantity} x ${itemId} by path ${path}.` });
}

async function orderOf(w, id) {
  return (await http(`${w.url}/orders/${id}`)).body;
}

async function noReceipt(w, id) {
  const r = await http(`${w.url}/orders/${id}/receipt`);
  return r.status === 404 && /has no receipt/.test(r.body?.reason ?? '');
}

/** The shop refused with 422, gave the expected reason, ended the order, and has no receipt for it. */
async function refusedFor(w, id, answer, reason) {
  const order = await orderOf(w, id);
  const ok = answer.status === 422 && reason.test(answer.body?.reason ?? '') && order.state === 'refused' && (await noReceipt(w, id));
  return { ok, detail: `status ${answer.status}, reason ${JSON.stringify(answer.body?.reason)}, state ${order.state}` };
}

function offerBodyWith(offer, change) {
  const body = structuredClone(offer.body);
  change(body.operation);
  return body;
}

try {
  // -------------------------------------------------------------------------
  section('End to end, with the scripted brain, over HTTP on 127.0.0.1');
  {
    const w = await world();
    const before = w.chain.balanceOf(w.wallet.account);
    const run1 = await scriptedRun(w, { path: 1, quantity: 2 });
    const o1 = await orderOf(w, 'ord_0001');
    check('path 1: the scripted brain completes the purchase', run1.done && /^Bought 2 x Squeaky Bone for 0.50 test USDC/.test(run1.message), run1.message);
    check('path 1: the tools were called in the order approve, hand in, pay, hand in, receipt', run1.history.map((h) => h.tool).join(',') === 'look_at_catalogue,start_purchase,ask_wallet_to_approve,hand_in,ask_wallet_to_pay,hand_in,read_receipt');
    check('path 1: the shop went offered, approved, paid, receipt issued', o1.state === 'receipt issued' && /^Offered/.test(o1.history[0].text) && /^Approved/.test(o1.history[1].text) && /^Paid/.test(o1.history[2].text), JSON.stringify(o1.history));
    check('path 1: the wallet asked for exactly one signature and one batch of calls', w.wallet.log.map((l) => l.method).join(',') === 'eth_signTypedData_v4,wallet_sendCalls,wallet_getCallsStatus');
    check('path 1: 0.50 test USDC moved from the account to the payee on the stand-in chain', w.chain.balanceOf(w.wallet.account) === before - 500_000n && w.chain.balanceOf(w.payee) === 500_000n);
    const receipt1 = run1.history.at(-1).outcome.result.receipt;
    check('path 1: the receipt names the order, the item, the amount, the payer, the payee and the transaction', receipt1.order_id === 'ord_0001' && receipt1.quantity === 2 && receipt1.amount === '500000' && receipt1.payer === w.wallet.account && receipt1.payee === w.payee && /^0x[0-9a-f]{64}$/.test(receipt1.transaction));

    const run2 = await scriptedRun(w, { path: 2, itemId: 'treat-bag' });
    const o2 = await orderOf(w, 'ord_0002');
    check('path 2: the scripted brain completes the purchase', run2.done && /^Bought 1 x Bag of Treats for 0.15 test USDC/.test(run2.message), run2.message);
    check('path 2: the tools were called in the order pay, hand in, receipt', run2.history.map((h) => h.tool).join(',') === 'look_at_catalogue,start_purchase,ask_wallet_to_pay,hand_in,read_receipt');
    check('path 2: the shop went offered, settling, paid, receipt issued', o2.state === 'receipt issued' && o2.history.some((h) => /^Submitted the settlement/.test(h.text)), JSON.stringify(o2.history));
    check('path 2: the company submitted exactly one settlement, and the payee received 0.15 test USDC', w.submitter.submitted.length === 1 && w.chain.balanceOf(w.payee) === 650_000n);
    check('path 2: the user signed once and made no transaction', w.wallet.log.slice(3).map((l) => l.method).join(',') === 'eth_signTypedData_v4');
  }

  // -------------------------------------------------------------------------
  section('Path 2 by hand: the 402 answer and the PAYMENT-RESPONSE');
  {
    const w = await world();
    const { id, answer } = await startOrder(w, 'tennis-ball', 3, 2);
    const header = answer.headers[X402_PAYMENT_REQUIRED_HEADER.toLowerCase()];
    const required = decodeX402Header(header, X402_PAYMENT_REQUIRED_HEADER);
    const entry = required.accepts?.[0];
    check('the shop answers 402 with a PAYMENT-REQUIRED header naming its own amount, token and payee', answer.status === 402 && entry.amount === '300000' && entry.asset === w.chain.token && entry.payTo === w.payee && required.resource.url === `${w.url}/orders/${id}`);
    const again = await http(`${w.url}/orders/${id}`, 'POST');
    check('repeated with nothing, the request is answered with the same offer', again.status === 402 && again.headers[X402_PAYMENT_REQUIRED_HEADER.toLowerCase()] === header);
    const paid = await http(`${w.url}/orders/${id}`, 'POST', { headers: await authorizationHeaders(w, answer) });
    const settled = parseX402SettlementResponse(decodeX402Header(paid.headers[X402_PAYMENT_RESPONSE_HEADER.toLowerCase()], 'PAYMENT-RESPONSE'));
    check('paid: 200 with a PAYMENT-RESPONSE of success, the transaction, the network and the payer, and the receipt in the body', paid.status === 200 && settled.success === true && settled.network === 'eip155:11155111' && settled.payer === w.wallet.account && settled.transaction === paid.body.receipt.transaction);
    check('the shop simulated the settlement (eth_call) before submitting it', w.chain.methods.includes('eth_call') && w.submitter.submitted.length === 1);
  }

  // -------------------------------------------------------------------------
  section('The token\'s EIP-712 name and version are read from the token');
  {
    const w = await world({ chainOptions: { tokenName: 'Test Dollar', tokenVersion: '7' } });
    const { answer } = await startOrder(w, 'tennis-ball', 1, 2);
    const extra = decodeX402Header(answer.headers[X402_PAYMENT_REQUIRED_HEADER.toLowerCase()], 'h').accepts[0].extra;
    check('PAYMENT-REQUIRED carries what name() and version() answered ("Test Dollar", "7")', extra.name === 'Test Dollar' && extra.version === '7', JSON.stringify(extra));
    check('the shop cross-checked them against the token\'s DOMAIN_SEPARATOR()', w.shop.tokenFacts.domainSeparatorChecked === true);
    const run = await scriptedRun(w, { path: 2, itemId: 'tennis-ball' });
    check('and a purchase signed over that domain completes', run.done && /^Bought/.test(run.message), run.message);

    const bad = await world({ chainOptions: { tokenName: 'USDC', domainName: 'USD Coin' } });
    check('a token whose DOMAIN_SEPARATOR() does not match name() and version(): the shop does not offer path 2', /DOMAIN_SEPARATOR\(\) does not match/.test(bad.shop.path2Unavailable ?? ''), bad.shop.path2Unavailable);
    const refused = await http(`${bad.url}/orders`, 'POST', { json: { item_id: 'tennis-ball', quantity: 1, path: 2 } });
    check('  and an order on path 2 is refused with that reason', refused.status === 409 && /Path 2 \(x402\) is not available/.test(refused.body.reason));
    const noSubmitter = await world({ withSubmitter: false });
    check('a shop without a settlement submitter does not offer path 2 either', /no settlement submitter/.test(noSubmitter.shop.path2Unavailable ?? ''));
  }

  // -------------------------------------------------------------------------
  section('Path 1: an approval of other terms than the shop\'s own is refused');
  {
    const w = await world();
    const cases = [
      ['another amount', (op) => (op.terms.payment.amount = '1')],
      ['another payee', (op) => (op.terms.payment.payee = OTHER_ADDRESS)],
      ['another token', (op) => (op.terms.payment.token = OTHER_ADDRESS)],
      ['another quantity', (op) => (op.terms.quantity = 1)],
      ['another item', (op) => (op.terms.item = 'Tennis Ball')],
      ['another expiry', (op) => (op.expires_at = '2026-12-19T12:59:00Z')],
    ];
    for (const [what, change] of cases) {
      const started = await startOrder(w, 'squeaky-bone', 2, 1);
      const { id, answer } = started;
      const handed = await handInApproval(w, started, await approvalHeaders(w, offerBodyWith(answer, change)));
      const r = await refusedFor(w, id, handed, /does not verify/);
      check(`an approval signed over ${what}: refused ("does not verify"), the order ends, no receipt`, r.ok, r.detail);
    }
    // Two orders of the same terms: an approval names its own operation, so
    // repeated with the request of the other order (the same body), it is
    // taken for the order it names, never for the other. (Before phase 32
    // slice p32-6c the approval was handed in at /orders/<id>, and this case
    // was an approval handed to the other order's address, refused with
    // "names another operation".)
    const a = await startOrder(w, 'squeaky-bone', 2, 1);
    const b = await startOrder(w, 'squeaky-bone', 2, 1);
    const headersA = await approvalHeaders(w, a.answer.body);
    const first = await handInApproval(w, b, headersA);
    check(
      'the approval of one order, repeated with the request of another order of the same terms: taken for the order it names, and the other stays offered with nothing paid',
      first.status === 200 && first.body.order_id === a.id && (await orderOf(w, a.id)).state === 'approved' && (await orderOf(w, b.id)).state === 'offered' && (await noReceipt(w, b.id)),
      JSON.stringify(first.body),
    );
    // The same approval again, after it was accepted: the first answer again,
    // and nothing done twice (Operations 7). (Before p32-6c: refused with 409.)
    const replay = await handInApproval(w, a, headersA);
    const approvals = (await orderOf(w, a.id)).history.filter((h) => /^Approved/.test(h.text)).length;
    check(
      'the same approval handed in twice: the second gets the first answer again, the order stays approved and was approved once',
      replay.status === 200 && JSON.stringify(replay.body) === JSON.stringify(first.body) && (await orderOf(w, a.id)).state === 'approved' && approvals === 1,
      JSON.stringify(replay.body),
    );
    // An approval whose approver member is not "user", carrying markup: refused, and the presenter's page shows it escaped.
    const c = await startOrder(w, 'squeaky-bone', 1, 1);
    const hostile = (await approvalHeaders(w, c.answer.body))[POPPY_APPROVAL_HEADER].replace('approver="user"', 'approver="<script>alert(1)</script>"');
    const hostileAnswer = await handInApproval(w, c, { [POPPY_APPROVAL_HEADER]: hostile });
    const r2 = await refusedFor(w, c.id, hostileAnswer, /approver <script>/);
    check('an approval naming another approver: refused with the module\'s reason, no receipt', r2.ok, r2.detail);
    const page = await http(`${w.url}/`);
    check('  the presenter\'s page shows that reason escaped, not as markup', page.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !/<script/i.test(page.body));
  }

  // -------------------------------------------------------------------------
  section('Path 1: a payment that does not pay the approved order is refused');
  {
    const w = await world();
    const approved = async () => {
      const started = await startOrder(w, 'squeaky-bone', 2, 1);
      const { id, answer } = started;
      const ok = await handInApproval(w, started, await approvalHeaders(w, answer.body));
      if (ok.status !== 200) throw new Error(`approval failed: ${JSON.stringify(ok.body)}`);
      return { id, answer };
    };
    const handTx = (id, transaction) => http(`${w.url}/orders/${id}`, 'POST', { json: { transaction } });

    let o = await startOrder(w, 'squeaky-bone', 2, 1);
    const early = await handTx(o.id, '0x' + '11'.repeat(32));
    check('a payment handed in before the approval: refused as out of order (409); the order stays open', early.status === 409 && /no approval yet/.test(early.body.reason) && (await orderOf(w, o.id)).state === 'offered');

    o = await approved();
    const unknown = await handTx(o.id, '0x' + '22'.repeat(32));
    check('a transaction the shop cannot find: refused for now (409); the order stays approved', unknown.status === 409 && /cannot find transaction/.test(unknown.body.reason) && (await orderOf(w, o.id)).state === 'approved');

    const payCases = [
      ['the wrong amount', { payOtherCalls: (calls) => calls.map((c) => ({ ...c, data: c.data.slice(0, 36).length ? new Uint8Array([...c.data.slice(0, 36), ...toWord(499_999n)]) : c.data })) }, /no Transfer of exactly the amount/],
      ['the wrong payee', { payOtherCalls: (calls) => calls.map((c) => ({ ...c, data: new Uint8Array([...c.data.slice(0, 4), ...toWord(BigInt(OTHER_ADDRESS)), ...c.data.slice(36)]) })) }, /no Transfer of exactly the amount/],
      ['a reverted transaction', { revertPayment: true }, /reverted/],
    ];
    for (const [what, behaviour, reason] of payCases) {
      o = await approved();
      Object.assign(w.wallet.behaviour, behaviour);
      const tx = await payWithWallet(w, o.answer.body);
      for (const key of Object.keys(behaviour)) delete w.wallet.behaviour[key];
      const r = await refusedFor(w, o.id, await handTx(o.id, tx), reason);
      check(`a payment of ${what}: refused, no receipt`, r.ok, r.detail);
    }

    // Another token: a transaction whose Transfer log comes from another contract.
    o = await approved();
    const foreign = w.chain.mine({
      from: w.wallet.account,
      to: OTHER_ADDRESS,
      status: true,
      logs: [{ address: OTHER_ADDRESS, topics: [TRANSFER_TOPIC, addressTopic(w.wallet.account), addressTopic(w.payee)], data: toHex(toWord(500_000n)) }],
    });
    let r = await refusedFor(w, o.id, await handTx(o.id, foreign), /no Transfer of exactly the amount, of the token/);
    check('a payment in another token: refused, no receipt', r.ok, r.detail);

    // From another account: account 1 of the test phrase pays the exact amount to the payee.
    o = await approved();
    const otherWallet = createStandInWallet({ chain: w.chain, accountIndex: 1, balance: 1_000_000n });
    const otherW = { ...w, wallet: otherWallet };
    const fromOther = await payWithWallet(otherW, o.answer.body).catch(() => null);
    // The module builds the calls for the approving payer; the stand-in pays them from its own account.
    r = await refusedFor(w, o.id, await handTx(o.id, fromOther), /no Transfer of exactly the amount, of the token, from the payer/);
    check('a payment of the exact amount from another account: refused, no receipt', fromOther !== null && r.ok, r.detail);

    // One transaction for two orders.
    const firstOrder = await approved();
    const tx = await payWithWallet(w, firstOrder.answer.body);
    const accepted = await handTx(firstOrder.id, tx);
    const second = await approved();
    r = await refusedFor(w, second.id, await handTx(second.id, tx), new RegExp(`already accepted as the payment for order ${firstOrder.id}`));
    check('a transaction already used for an earlier order: refused for the second order, no receipt', accepted.status === 200 && r.ok, r.detail);

    // A transaction included before the approval.
    o = await startOrder(w, 'squeaky-bone', 2, 1);
    const tooEarly = await payWithWallet(w, o.answer.body);
    await handInApproval(w, o, await approvalHeaders(w, o.answer.body));
    r = await refusedFor(w, o.id, await handTx(o.id, tooEarly), /not after the approval/);
    check('a transaction included before the approval: refused, no receipt', r.ok, r.detail);

    // A payment of the right amount, but handed in with a body that carries more than the transaction.
    o = await approved();
    const extra = await http(`${w.url}/orders/${o.id}`, 'POST', { json: { transaction: tx, amount: '1' } });
    check('a payment hand-in with any member besides "transaction": refused as malformed (400); the order stays approved', extra.status === 400 && (await orderOf(w, o.id)).state === 'approved');
  }

  // -------------------------------------------------------------------------
  section('Path 2: a dishonest or repeated authorisation is refused');
  {
    const w = await world();
    const a = await startOrder(w, 'red-bandana', 1, 2);
    const headersA = await authorizationHeaders(w, a.answer, 1);
    const paid = await http(`${w.url}/orders/${a.id}`, 'POST', { headers: headersA });
    const b = await startOrder(w, 'red-bandana', 1, 2);
    let r = await refusedFor(w, b.id, await http(`${w.url}/orders/${b.id}`, 'POST', { headers: headersA }), new RegExp(`already used for order ${a.id}`));
    check('a second use of an authorisation for another order: refused by the shop\'s own record, no receipt', paid.status === 200 && r.ok, r.detail);

    // The shop restarted and forgot: the token's own record still refuses it.
    const restarted = await (await import('../shop/shop.mjs')).createShop({
      chain: { chainId: w.chain.chainId, transport: w.chain.transport },
      token: w.chain.token,
      payee: w.payee,
      clock: w.clock,
      settlement: w.submitter,
      receiptWait: { attempts: 1, intervalMs: 0 },
    });
    const { url } = await restarted.listen(0);
    worlds.push({ close: () => restarted.close() });
    const rw = { ...w, url };
    const c = await startOrder(rw, 'red-bandana', 1, 2);
    r = await refusedFor(rw, c.id, await http(`${url}/orders/${c.id}`, 'POST', { headers: headersA }), /already been used or cancelled/);
    check('the same authorisation at a shop that has forgotten it: refused because the token marks the nonce used, no receipt', r.ok, r.detail);
    check('  and nothing more was submitted', w.submitter.submitted.length === 1);

    const tamper = (headers, change) => {
      const payload = parseX402PaymentPayload(decodeX402Header(headers[X402_PAYMENT_SIGNATURE_HEADER], 'h'));
      change(payload);
      return { [X402_PAYMENT_SIGNATURE_HEADER]: encodeX402Header(payload) };
    };
    const cases = [
      ['for another amount', (p) => (p.payload.authorization.value = '1'), /another amount/],
      ['to another recipient', (p) => (p.payload.authorization.to = OTHER_ADDRESS), /another recipient/],
      ['naming payment requirements the shop did not offer', (p) => (p.accepted.amount = '1'), /not this merchant's own/],
    ];
    let nonce = 10;
    for (const [what, change, reason] of cases) {
      const o = await startOrder(w, 'red-bandana', 1, 2);
      const headers = tamper(await authorizationHeaders(w, o.answer, (nonce += 1)), change);
      r = await refusedFor(w, o.id, await http(`${w.url}/orders/${o.id}`, 'POST', { headers }), reason);
      check(`an authorisation changed after signing, ${what}: refused, no receipt`, r.ok, r.detail);
    }
    // The wallet signs other terms than it was asked to: the signature does not match the message handed in.
    const o = await startOrder(w, 'red-bandana', 1, 2);
    w.wallet.behaviour.signOtherTerms = (typed) => ({ ...typed, message: { ...typed.message, value: '1' } });
    const headers = await authorizationHeaders(w, o.answer, 99);
    delete w.wallet.behaviour.signOtherTerms;
    r = await refusedFor(w, o.id, await http(`${w.url}/orders/${o.id}`, 'POST', { headers }), /does not accept the signature/);
    check('an authorisation the wallet signed over other terms: refused, no receipt', r.ok, r.detail);
    check('no settlement was submitted for any refused authorisation', w.submitter.submitted.length === 1);

    const p1 = await startOrder(w, 'red-bandana', 1, 1);
    const wrongPath = await http(`${w.url}/orders/${p1.id}`, 'POST', { headers: headersA });
    check('an x402 payment handed to a path 1 order: refused as out of order (409)', wrongPath.status === 409 && /takes a Poppy-Approval/.test(wrongPath.body.reason));
  }

  // -------------------------------------------------------------------------
  section('An expired order');
  {
    const w = await world();
    const p1 = await startOrder(w, 'walkies-lead', 1, 1);
    const p2 = await startOrder(w, 'walkies-lead', 1, 2);
    const headers1 = await approvalHeaders(w, p1.answer.body);
    w.clock.advance(601);
    // Since phase 32 slice p32-6c the approval comes on the repeated request,
    // where an expired revision fails the extension's check 3: the answer is
    // an operation for what the request asks, a new order (before: 410 at
    // /orders/<id>).
    const late1 = await handInApproval(w, p1, headers1);
    const fresh = late1.body?.operation?.operation_id;
    check(
      'path 1: an approval after the order\'s ten minutes: not taken; answered 403 approval_required with a new order, the old one expired, no receipt',
      late1.status === 403 && late1.body.error === 'approval_required' && typeof fresh === 'string' && fresh !== p1.id && (await orderOf(w, p1.id)).state === 'expired' && (await orderOf(w, fresh)).state === 'offered' && (await noReceipt(w, p1.id)),
      JSON.stringify(late1.body),
    );
    const late2 = await http(`${w.url}/orders/${p2.id}`, 'POST', { headers: { [X402_PAYMENT_SIGNATURE_HEADER]: 'e30=' } });
    check('path 2: a payment after the order\'s ten minutes: refused (410, expired), no receipt', late2.status === 410 && (await orderOf(w, p2.id)).state === 'expired' && (await noReceipt(w, p2.id)));
    const bodyRun = await scriptedRun(w, { path: 1 });
    check('a fresh order after that still completes (the clock moved, nothing else did)', bodyRun.done && /^Bought/.test(bodyRun.message), bodyRun.message);
  }

  // -------------------------------------------------------------------------
  section('A wallet that refuses');
  {
    for (const [path, method, stoppedAt] of [
      [1, 'eth_signTypedData_v4', 'ask_wallet_to_approve'],
      [1, 'wallet_sendCalls', 'ask_wallet_to_pay'],
      [2, 'eth_signTypedData_v4', 'ask_wallet_to_pay'],
    ]) {
      const w = await world({ walletBehaviour: { refuse: { [method]: true } } });
      const run = await scriptedRun(w, { path });
      const order = await orderOf(w, 'ord_0001');
      check(
        `path ${path}, the wallet declines ${method}: Scout stops at ${stoppedAt}, the shop's order is still ${path === 1 && method === 'wallet_sendCalls' ? 'approved' : 'offered'}, no receipt, nothing moved`,
        run.message.startsWith(`Stopped at ${stoppedAt}: The wallet did not`) &&
          order.state === (path === 1 && method === 'wallet_sendCalls' ? 'approved' : 'offered') &&
          (await noReceipt(w, 'ord_0001')) &&
          w.chain.balanceOf(w.payee) === 0n,
        `${run.message} / ${order.state}`,
      );
    }
    const w = await world({ walletBehaviour: { signOtherTerms: (typed) => ({ ...typed, message: { ...typed.message, amount: '1' } }) } });
    const run = await scriptedRun(w, { path: 1 });
    check('path 1, a wallet that signs other terms than it was shown: the shop refuses at hand-in, Scout stops, no receipt', /^Stopped at hand_in: The shop refused: .*does not verify/.test(run.message) && (await noReceipt(w, 'ord_0001')), run.message);
  }

  // -------------------------------------------------------------------------
  section('The shop takes no money terms from the buyer');
  {
    const w = await world();
    for (const extra of ['amount', 'payee', 'token', 'price']) {
      const r = await http(`${w.url}/orders`, 'POST', { json: { item_id: 'squeaky-bone', quantity: 1, path: 1, [extra]: '1' } });
      check(`an order request carrying "${extra}" is refused (400) and starts no order`, r.status === 400 && r.body.reason.includes(`does not take "${extra}"`) && w.shop.orders().length === 0, JSON.stringify(r.body));
    }
    const unknownItem = await http(`${w.url}/orders`, 'POST', { json: { item_id: 'golden-bone', quantity: 1, path: 1 } });
    const tooMany = await http(`${w.url}/orders`, 'POST', { json: { item_id: 'squeaky-bone', quantity: 4, path: 1 } });
    const badPath = await http(`${w.url}/orders`, 'POST', { json: { item_id: 'squeaky-bone', quantity: 1, path: 3 } });
    check('an unknown item, too many, or an unknown path: refused, each with its own sentence', unknownItem.status === 404 && tooMany.status === 400 && badPath.status === 400 && /from 1 to 3/.test(tooMany.body.reason) && /must be 1/.test(badPath.body.reason));
    const catalogue = (await http(`${w.url}/catalogue`)).body;
    check('every catalogue price is well under one test USDC, and the notice says it is a demonstration', catalogue.items.length >= 4 && catalogue.items.every((i) => BigInt(i.price) < 1_000_000n) && /demonstration on a test network/i.test(catalogue.notice));
  }

  // -------------------------------------------------------------------------
  section('Loopback only, and a presenter\'s page that loads nothing');
  {
    const w = await world();
    const address = w.shop.address();
    check('the shop is bound to 127.0.0.1 (IPv4 loopback), not to every interface', SHOP_HOST === '127.0.0.1' && address.address === '127.0.0.1' && address.family === 'IPv4', JSON.stringify(address));
    const viaIpv6Loopback = await new Promise((resolve) => {
      const socket = net.connect({ host: '::1', port: address.port });
      socket.once('connect', () => {
        socket.destroy();
        resolve('connected');
      });
      socket.once('error', (error) => resolve(error.code ?? 'error'));
    });
    check('a connection to the same port on ::1 is not answered (the shop is not on a dual-stack wildcard)', viaIpv6Loopback !== 'connected', viaIpv6Loopback);
    await scriptedRun(w, { path: 1 });
    const page = await http(`${w.url}/`);
    const html = String(page.body);
    check('the page is served as HTML with a Content-Security-Policy that allows no source at all', page.status === 200 && page.headers['content-type'].startsWith('text/html') && page.headers['content-security-policy'] === PRESENTER_PAGE_CSP && PRESENTER_PAGE_CSP.startsWith("default-src 'none'"));
    const outside = html.match(/<script|<link|<img|<iframe|<object|<embed|<source|\bsrc\s*=|\bhref\s*=|url\s*\(|@import|https?:|\/\/[a-z0-9]/gi);
    check('the page has no script, no link, no image, no src or href, no url() and no address of any server', outside === null, String(outside));
    check('the page says it is a demonstration on a test network and that nothing real is sold', /A demonstration on a test network/.test(html) && /Nothing real is sold/.test(html));
    check('the page shows the catalogue and the order with its state', html.includes('Squeaky Bone') && html.includes('ord_0001') && html.includes('Paid, receipt issued'));
  }
} catch (error) {
  check('the checks ran to the end without an unexpected error', false, error?.stack ?? String(error));
} finally {
  for (const w of worlds) await w.close();
}

finish();
