// Checks of phase 32, slice p32-6c: the shop and Scout follow version 3 of
// the Personal Agent Protocol's Operations extension in the two places where
// the reading of slice p32-6b found that they did not. Entirely offline: the
// stand-in chain and wallet, real HTTP on 127.0.0.1 only.
//
// The two rules (content/versions/1.0/extensions/operations.mdx in the
// protocol's repository at b34f347ff3db8d9403cde67292febe4699620a71):
//  1. "A Company MUST NOT return operations in response to a request that
//     doesn't declare it. It handles approval itself [...] or refuses the
//     request with `extension_required` and `extension` set to `operations`"
//     (lines 64-66). The declaration is `Poppy-Extensions: "operations";v="3"`
//     (lines 51-56), an RFC 9651 List (spec.mdx lines 406-409).
//  2. "The Personal Agent sends the same request again, with the same method,
//     target URI [...], and content, and the approval in the `Poppy-Approval`
//     header" (lines 426-431), and the Company makes the checks of lines
//     555-573 and answers a repeat as section 7 says (lines 626-639).
//
// What it proves: the shop's reader of the declaration (against fixed cases
// and, on the RFC 8941 subset, against an independent implementation); the
// shop's answers to a request without the declaration, with a wrong one, and
// with the approval on the repeated request, in the good case and in every
// negative control the slice's brief lists, each with nothing paid; that
// Scout declares the extension on every request and hands its approval in on
// the repeated request; and that what the wallet is asked to sign is built
// from an operation of exactly the phase 31 shape.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-operations.mjs

import http from 'node:http';
import { createRequire } from 'node:module';
import { createAgentBody, OPERATIONS_DECLARATION, POPPY_EXTENSIONS_HEADER as SCOUT_EXTENSIONS_HEADER } from '../agent/body.mjs';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { runAgent } from '../agent/loop.mjs';
import { POPPY_APPROVAL_HEADER, personalAgentApprovalTypedData, parsePersonalAgentApprovalRequired } from '../engine.mjs';
import { COMPANY, SHOP } from '../shop/catalogue.mjs';
import { OPERATIONS_EXTENSION, OPERATIONS_VERSION, POPPY_EXTENSIONS_HEADER, declaresOperations, parseSfList } from '../shop/poppy-extensions.mjs';
import { createShop } from '../shop/shop.mjs';
import { createStandInWorld } from '../stand-ins/world.mjs';
import { DECLARES_OPERATIONS, approvalHeaders, createCounter, handInApproval, http as request, payWithWallet, startOrder } from './harness.mjs';

const { check, section, finish } = createCounter('check-agent-operations');
const worlds = [];

async function world(options) {
  const w = await createStandInWorld(options);
  worlds.push(w);
  return w;
}

const orderOf = async (w, id) => (await request(`${w.url}/orders/${id}`)).body;
const noReceipt = async (w, id) => (await request(`${w.url}/orders/${id}/receipt`)).status === 404;
const nothingPaid = (w) => w.chain.balanceOf(w.payee) === 0n;
const startBody = (path = 1, itemId = 'squeaky-bone', quantity = 1) => ({ item_id: itemId, quantity, path });

/** The answer the extension asks for when the declaration is missing: exactly these members. */
function isExtensionRequired(answer) {
  return (
    answer.status === 403 &&
    Object.keys(answer.body ?? {}).sort().join(',') === 'error,extension,reason' &&
    answer.body.error === 'extension_required' &&
    answer.body.extension === 'operations' &&
    typeof answer.body.reason === 'string'
  );
}

/** A request with header field lines given as they go on the wire (several lines of one name allowed). */
function rawPost(url, path, headerLines, json) {
  return new Promise((resolve, reject) => {
    const target = new URL(path, url);
    const body = JSON.stringify(json);
    const headers = {};
    for (const [name, value] of headerLines) headers[name] = name in headers ? [].concat(headers[name], value) : value;
    const req = http.request(
      { host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : undefined }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

try {
  // -------------------------------------------------------------------------
  section('The declaration: what Scout sends, and how the shop reads Poppy-Extensions');
  {
    check(
      'Scout sends Poppy-Extensions: "operations";v="3", the value of the extension\'s own example (operations.mdx line 55), and the checks\' harness sends the same',
      SCOUT_EXTENSIONS_HEADER === 'Poppy-Extensions' && POPPY_EXTENSIONS_HEADER === 'Poppy-Extensions' && OPERATIONS_DECLARATION === '"operations";v="3"' && DECLARES_OPERATIONS['Poppy-Extensions'] === OPERATIONS_DECLARATION,
    );
    check('the shop implements the extension "operations" at version "3"', OPERATIONS_EXTENSION === 'operations' && OPERATIONS_VERSION === '3');

    const declares = [
      ['the extension\'s own example', '"operations";v="3"'],
      ['the specification\'s example with two extensions (spec.mdx line 416)', '"operations";v="3", "links";v="1"'],
      ['another extension first', '"links";v="1", "operations";v="3"'],
      ['spaces and a tab around the comma, spaces before and after', '  "links";v="1" ,\t"operations";v="3"  '],
      ['another parameter before v', '"operations";x=1;v="3"'],
      ['a space after the semicolon', '"operations"; v="3"'],
      ['v given twice, the last "3" (RFC 9651: a repeated parameter keeps the last value)', '"operations";v="2";v="3"'],
      ['beside members of every other item type, inner list, date and display string', '?1, 1.5, -7, tok/en:x, :aGk=:, ("a" b);p, @1659578233, %"f%c3%bc", "operations";v="3"'],
      ['also declaring version 2 of it (a version the shop does not use is ignored)', '"operations";v="2", "operations";v="3"'],
    ];
    for (const [what, value] of declares) check(`declares: ${what}`, declaresOperations(value) === true, value);

    const declaresNothing = [
      ['no header', undefined],
      ['an empty value', ''],
      ['another version', '"operations";v="2"'],
      ['no version', '"operations"'],
      ['the name as a Token, not a String', 'operations;v="3"'],
      ['the version as an Integer, not a String', '"operations";v=3'],
      ['the version as a Token', '"operations";v=three'],
      ['the version as a Display String, not a String (RFC 9651 %"...")', '"operations";v=%"3"'],
      ['the name as a Display String', '%"operations";v="3"'],
      ['another name (case matters)', '"Operations";v="3"'],
      ['only another extension', '"links";v="1"'],
      ['inside an inner list', '("operations";v="3")'],
      ['a trailing comma (does not parse)', '"operations";v="3",'],
      ['an upper-case parameter key (does not parse)', '"operations";V="3"'],
      ['text after the member (does not parse)', '"operations";v="3" x'],
      ['an unterminated string (does not parse)', '"operations;v="3"'],
      ['a non-ASCII character (does not parse)', '"operations";v="3", "ä"'],
      ['a declaration in a Dictionary\'s form (does not parse as a List member it uses)', 'operations="3"'],
    ];
    for (const [what, value] of declaresNothing) check(`declares nothing the shop uses: ${what}`, declaresOperations(value) === false, String(value));

    // The RFC 8941 subset compared with an independent implementation: the
    // structured-headers package already installed in app/node_modules (it
    // implements RFC 8941; dates and display strings came with RFC 9651).
    const require = createRequire(new URL('../../../app/package.json', import.meta.url));
    const sf = require('structured-headers');
    const asOracle = (bare) => {
      if (typeof bare === 'string') return ['string', bare];
      if (typeof bare === 'boolean') return ['boolean', bare];
      if (typeof bare === 'number') return [Number.isInteger(bare) ? 'number' : 'decimal', String(bare)];
      if (bare instanceof sf.Token) return ['token', bare.toString()];
      if (bare instanceof sf.ByteSequence) return ['bytes', bare.toBase64()];
      return ['other', String(bare)];
    };
    const asMine = (value) => {
      if (value.type === 'integer') return ['number', String(value.value)];
      if (value.type === 'decimal') {
        const n = Number(value.value);
        return [Number.isInteger(n) ? 'number' : 'decimal', String(n)];
      }
      return [value.type, value.value];
    };
    const shapeOracle = (list) => list.map(([value, params]) => [Array.isArray(value) ? ['inner', value.map(([v, p]) => [asOracle(v), [...p].map(([k, x]) => [k, asOracle(x)])])] : asOracle(value), [...params].map(([k, x]) => [k, asOracle(x)])]);
    const shapeMine = (list) => list.map((m) => [m.inner ? ['inner', m.items.map((it) => [asMine(it.value), [...it.params].map(([k, x]) => [k, asMine(x)])])] : asMine(m.value), [...m.params].map(([k, x]) => [k, asMine(x)])]);
    const vectors = [
      '"operations";v="3"', '"operations";v="3", "links";v="1"', 'a, b;c=?0;d, "e\\"f"', '1, -2, 3.25, -0.5', '(1 2);x, ()', '( a  b )', 'a;b;c=1',
      'tok:en/x', ':aGVsbG8=:', '?1;a=?0', ' a ,\tb ', 'a,', ',a', 'a b', '"unterminated', '1.2345', '1234567890123456', '12345678901234.5', '"\\x"', 'A', 'a;B=1', '(a', 'a;', '"a"b',
      '"operations";v="2";v="3"', '1.', '-', '?2', ':a$:', '"', '', '   ',
    ];
    const disagreements = [];
    for (const v of vectors) {
      let mine;
      let theirs;
      try {
        mine = JSON.stringify(shapeMine(parseSfList(v)));
      } catch (e) {
        mine = 'fail';
      }
      try {
        theirs = JSON.stringify(shapeOracle(sf.parseList(v)));
      } catch (e) {
        theirs = 'fail';
      }
      if (mine !== theirs) disagreements.push(`${JSON.stringify(v)}: mine ${mine} / theirs ${theirs}`);
    }
    check(`the shop's List reader agrees with structured-headers ${require('structured-headers/package.json').version} (RFC 8941) on ${vectors.length} inputs, parsed or refused`, disagreements.length === 0, disagreements.join(' | '));
  }

  // -------------------------------------------------------------------------
  section('Rule 1: no operation for a request that does not declare the extension');
  {
    const w = await world();
    const cases = [
      ['no Poppy-Extensions header', {}],
      ['another version', { 'Poppy-Extensions': '"operations";v="2"' }],
      ['the name as a Token', { 'Poppy-Extensions': 'operations;v="3"' }],
      ['the version as an Integer', { 'Poppy-Extensions': '"operations";v=3' }],
      ['a value that does not parse', { 'Poppy-Extensions': '"operations";v="3",' }],
      ['an unknown extension only', { 'Poppy-Extensions': '"example.com/gift-wrap";v="1"' }],
    ];
    for (const [what, headers] of cases) {
      const answer = await request(`${w.url}/orders`, 'POST', { headers, json: startBody(1) });
      check(`Path 1, ${what}: 403 extension_required naming "operations", no operation in the answer, and no order started`, isExtensionRequired(answer) && !('operation' in answer.body) && w.shop.orders().length === 0, JSON.stringify(answer.body));
    }
    const declared = await request(`${w.url}/orders`, 'POST', { headers: DECLARES_OPERATIONS, json: startBody(1) });
    check('Path 1, declared: 403 approval_required with the operation, and one order started', declared.status === 403 && declared.body.error === 'approval_required' && declared.body.operation?.operation_id === 'ord_0001' && w.shop.orders().length === 1);
    const lines = await rawPost(w.url, '/orders', [['Poppy-Extensions', '"links";v="1"'], ['Poppy-Extensions', '"operations";v="3"']], startBody(1));
    check('Path 1, declared on the second of two Poppy-Extensions field lines (Node joins them with ", ", as RFC 9651 combines lines): taken as declared', lines.status === 403 && lines.body.error === 'approval_required' && w.shop.orders().length === 2, JSON.stringify(lines.body));
    const path2 = await request(`${w.url}/orders`, 'POST', { json: startBody(2) });
    check('Path 2 (x402) needs no declaration: 402 as before', path2.status === 402 && w.shop.orders().length === 3);
    const path2Approval = await request(`${w.url}/orders`, 'POST', { headers: { ...DECLARES_OPERATIONS, [POPPY_APPROVAL_HEADER]: 'operation_id="ord_0001", revision="r1", approver="user"' }, json: startBody(2) });
    check('Path 2 with a Poppy-Approval header: refused (400), no order started', path2Approval.status === 400 && /takes no Poppy-Approval/.test(path2Approval.body.reason) && w.shop.orders().length === 3);
    const started = { request: startBody(1), answer: declared };
    const approval = await approvalHeaders(w, declared.body);
    const undeclared = await handInApproval(w, started, approval, { headers: {} });
    check('an approval on a request that does not declare the extension: 403 extension_required; the order stays offered, nothing paid', isExtensionRequired(undeclared) && (await orderOf(w, 'ord_0001')).state === 'offered' && nothingPaid(w), JSON.stringify(undeclared.body));
    const wrongDeclaration = await handInApproval(w, started, approval, { headers: { 'Poppy-Extensions': '"operations";v="2"' } });
    check('  the same with a declaration of another version: the same answer, the order still offered', isExtensionRequired(wrongDeclaration) && (await orderOf(w, 'ord_0001')).state === 'offered');
    check('  and no order was started by either', w.shop.orders().length === 3);
    // Requests that never return an operation do not need the declaration.
    check('the catalogue and an order\'s own view need no declaration', (await request(`${w.url}/catalogue`)).status === 200 && (await request(`${w.url}/orders/ord_0001`)).status === 200);
  }

  // -------------------------------------------------------------------------
  section('Rule 2: the approval, on the same request repeated');
  {
    const w = await world();
    const a = await startOrder(w, 'squeaky-bone', 2, 1);
    const headersA = await approvalHeaders(w, a.answer.body);
    // The old route first: refused, and the order is untouched.
    const old = await request(`${w.url}/orders/${a.id}`, 'POST', { headers: { ...DECLARES_OPERATIONS, ...headersA } });
    check(
      'an approval at the old route, POST /orders/<id>: refused (400) with a sentence naming the right request; the order stays offered, nothing paid',
      old.status === 400 && /not taken at \/orders\/ord_0001: repeat the request that returned the operation \(POST \/orders with the same body\)/.test(old.body.reason) && (await orderOf(w, a.id)).state === 'offered' && nothingPaid(w),
      JSON.stringify(old.body),
    );
    const nothing = await request(`${w.url}/orders/${a.id}`, 'POST', { headers: DECLARES_OPERATIONS });
    check('the old route with nothing no longer answers with the operation: 409, with a sentence naming the right request', nothing.status === 409 && !('operation' in nothing.body) && /POST \/orders with the same body/.test(nothing.body.reason), JSON.stringify(nothing.body));
    const accepted = await handInApproval(w, a, headersA);
    check(
      'the same request repeated with the approval: 200, approved, for this order; the shop records the approval once, and nothing is paid yet',
      accepted.status === 200 && accepted.body.order_id === a.id && accepted.body.state === 'approved' && (await orderOf(w, a.id)).history.filter((h) => /^Approved/.test(h.text)).length === 1 && nothingPaid(w),
      JSON.stringify(accepted.body),
    );
    const again = await handInApproval(w, a, headersA);
    check('the approval again: the first answer, unchanged; still one approval', again.status === 200 && JSON.stringify(again.body) === JSON.stringify(accepted.body) && (await orderOf(w, a.id)).history.filter((h) => /^Approved/.test(h.text)).length === 1);
    const memberOrder = { item_id: a.request.item_id, path: a.request.path, quantity: a.request.quantity };
    const reordered = await handInApproval(w, a, headersA, { request: memberOrder });
    check('  with the body\'s members in another order (the same request by meaning): the first answer again', reordered.status === 200 && JSON.stringify(reordered.body) === JSON.stringify(accepted.body));
    const tx = await payWithWallet(w, a.answer.body);
    const paid = await request(`${w.url}/orders/${a.id}`, 'POST', { json: { transaction: tx } });
    const afterPaid = await handInApproval(w, a, headersA);
    check(
      'after the payment, the approval again: 200, says the approval was accepted earlier and the order is paid; nothing paid twice',
      paid.status === 200 && afterPaid.status === 200 && afterPaid.body.state === 'paid' && /accepted earlier, and nothing was done again/.test(afterPaid.body.message) && w.chain.balanceOf(w.payee) === 500_000n,
      JSON.stringify(afterPaid.body),
    );
    check('  and the shop never told an agent to pay an order that is already paid', !/Pay /.test(afterPaid.body.message));
  }

  // -------------------------------------------------------------------------
  section('Rule 2: approvals that do not hold for the request are not taken, and nothing is paid');
  {
    const w = await world();
    const operationAgain = (answer) => answer.status === 403 && answer.body?.error === 'approval_required' && parsePersonalAgentApprovalRequired(answer.body);

    const a = await startOrder(w, 'squeaky-bone', 2, 1);
    const headersA = await approvalHeaders(w, a.answer.body);

    // Another operation: one the shop never returned.
    const unknown = { ...headersA, [POPPY_APPROVAL_HEADER]: headersA[POPPY_APPROVAL_HEADER].replace(`operation_id="${a.id}"`, 'operation_id="ord_9999"') };
    let answer = await handInApproval(w, a, unknown);
    let op = operationAgain(answer);
    check(
      'an approval of an operation the shop never returned: 403 approval_required with a new order for what the request asks; the named order stays offered',
      op && op.operationId !== 'ord_9999' && op.operationId !== a.id && op.quantity === 2n && (await orderOf(w, a.id)).state === 'offered',
      JSON.stringify(answer.body),
    );

    // Another order of other terms: A's approval with a request for another item.
    answer = await handInApproval(w, a, headersA, { request: startBody(1, 'tennis-ball', 1) });
    op = operationAgain(answer);
    check(
      'A\'s approval with the request of another order (another item): 403 approval_required with a new order for that item; A stays offered',
      op && op.item === 'Tennis Ball' && op.operationId !== a.id && (await orderOf(w, a.id)).state === 'offered',
      JSON.stringify(answer.body),
    );

    // A different request body: the same item, another quantity.
    answer = await handInApproval(w, a, headersA, { request: startBody(1, 'squeaky-bone', 3) });
    op = operationAgain(answer);
    check(
      'A\'s approval with a request for another quantity: 403 approval_required with a new order for 3; A stays offered',
      op && op.quantity === 3n && op.amount === 750_000n && op.operationId !== a.id && (await orderOf(w, a.id)).state === 'offered',
      JSON.stringify(answer.body),
    );

    // Another revision of the same operation, with the request it describes.
    const otherRevision = { [POPPY_APPROVAL_HEADER]: headersA[POPPY_APPROVAL_HEADER].replace('revision="r1"', 'revision="r2"') };
    answer = await handInApproval(w, a, otherRevision);
    op = operationAgain(answer);
    check(
      'an approval naming a revision the shop never returned: 403 approval_required with the order\'s own operation, revision r1 (never the revision named); A stays offered',
      op && op.operationId === a.id && op.revision === 'r1' && (await orderOf(w, a.id)).state === 'offered',
      JSON.stringify(answer.body),
    );

    // An approval naming a Path 2 order.
    const p2 = await startOrder(w, 'red-bandana', 1, 2);
    const onPath2 = { [POPPY_APPROVAL_HEADER]: headersA[POPPY_APPROVAL_HEADER].replace(`operation_id="${a.id}"`, `operation_id="${p2.id}"`) };
    answer = await handInApproval(w, a, onPath2);
    op = operationAgain(answer);
    check('an approval naming a Path 2 order: 403 approval_required with a new Path 1 order; the Path 2 order is untouched', op && op.operationId !== p2.id && (await orderOf(w, p2.id)).state === 'offered', JSON.stringify(answer.body));
    // The same once that Path 2 order has been refused (an authorisation that does not hold).
    const refusedP2 = await request(`${w.url}/orders/${p2.id}`, 'POST', { headers: { 'PAYMENT-SIGNATURE': 'e30=' } });
    answer = await handInApproval(w, a, onPath2);
    op = operationAgain(answer);
    check('  and once that Path 2 order was refused: still a new Path 1 order (a Path 2 order is never an operation of the extension)', refusedP2.status === 422 && (await orderOf(w, p2.id)).state === 'refused' && op && op.operationId !== p2.id, JSON.stringify(answer.body));

    // Malformed headers: refused, and nothing is started.
    const before = w.shop.orders().length;
    const unreadable = await handInApproval(w, a, { [POPPY_APPROVAL_HEADER]: 'operation_id="ord_0001' });
    const tokenId = await handInApproval(w, a, { [POPPY_APPROVAL_HEADER]: headersA[POPPY_APPROVAL_HEADER].replace(`operation_id="${a.id}"`, `operation_id=${a.id}`) });
    const noRevision = await handInApproval(w, a, { [POPPY_APPROVAL_HEADER]: headersA[POPPY_APPROVAL_HEADER].replace('revision="r1", ', '') });
    check(
      'a Poppy-Approval that does not parse, one whose operation_id is not a String, and one without a revision: each refused (400), no order started, A still offered',
      unreadable.status === 400 && /cannot be read/.test(unreadable.body.reason) && tokenId.status === 400 && noRevision.status === 400 && /operation_id and the revision, each as a String/.test(tokenId.body.reason) && w.shop.orders().length === before && (await orderOf(w, a.id)).state === 'offered',
      `${JSON.stringify(unreadable.body)} ${JSON.stringify(tokenId.body)} ${JSON.stringify(noRevision.body)}`,
    );

    // Another amount: an approval signed over other terms (the signature does
    // not verify against the shop's own record). The shop's own 422, kept.
    const b = await startOrder(w, 'squeaky-bone', 2, 1);
    const otherAmount = structuredClone(b.answer.body);
    otherAmount.operation.terms.payment.amount = '1';
    answer = await handInApproval(w, b, await approvalHeaders(w, otherAmount));
    check(
      'an approval signed over another amount: refused (422, "does not verify"), the order ends refused, no receipt',
      answer.status === 422 && /does not verify/.test(answer.body.reason) && answer.body.order_id === b.id && (await orderOf(w, b.id)).state === 'refused' && (await noReceipt(w, b.id)),
      JSON.stringify(answer.body),
    );
    // An order refused before its approval was accepted takes none.
    answer = await handInApproval(w, b, await approvalHeaders(w, b.answer.body));
    check('then a good approval of that refused order: refused (409), the order still refused', answer.status === 409 && /was refused and takes no approval/.test(answer.body.reason) && answer.body.order_id === b.id && (await orderOf(w, b.id)).state === 'refused', JSON.stringify(answer.body));

    // Expired.
    const c = await startOrder(w, 'walkies-lead', 1, 1);
    const headersC = await approvalHeaders(w, c.answer.body);
    w.clock.advance(601);
    answer = await handInApproval(w, c, headersC);
    op = operationAgain(answer);
    check(
      'an approval of an order that has expired: 403 approval_required with a new order (a later expiry); the old one expired, no receipt',
      op && op.operationId !== c.id && op.item === 'Walkies Lead' && (await orderOf(w, c.id)).state === 'expired' && (await noReceipt(w, c.id)),
      JSON.stringify(answer.body),
    );
    check('  an approval is never answered with the revision of the operation it names', op && !(op.operationId === c.id && op.revision === 'r1'));

    check('after every case above, nothing was paid and the wallet made no transaction', nothingPaid(w) && w.chain.receipts.size === 0 && w.wallet.log.every((l) => l.method === 'eth_signTypedData_v4'));
    const aNow = await orderOf(w, a.id);
    check('A was never approved: its history has no approval, and it ended expired when the clock moved past its ten minutes', aNow.state === 'expired' && !aNow.history.some((h) => /^Approved/.test(h.text)), JSON.stringify(aNow.history));
  }

  // -------------------------------------------------------------------------
  section('Rule 2: an approval while the same approval is still being checked');
  {
    const w = await world();
    let armed = false;
    let entered;
    const enteredOnce = new Promise((resolve) => (entered = resolve));
    let release;
    const released = new Promise((resolve) => (release = resolve));
    const transport = async (method, params) => {
      if (armed) {
        armed = false;
        entered();
        await released;
      }
      return w.chain.transport(method, params);
    };
    const shop = await createShop({ chain: { chainId: w.chain.chainId, transport }, token: w.chain.token, payee: w.payee, clock: w.clock, settlement: w.submitter, receiptWait: { attempts: 1, intervalMs: 0 } });
    const { url } = await shop.listen(0);
    worlds.push({ close: () => shop.close() });
    const sw = { ...w, url };
    const a = await startOrder(sw, 'squeaky-bone', 1, 1);
    const headersA = await approvalHeaders(sw, a.answer.body);
    armed = true;
    const first = handInApproval(sw, a, headersA);
    await enteredOnce;
    const meanwhile = await handInApproval(sw, a, headersA);
    release();
    const firstAnswer = await first;
    check(
      'the same approval while the first is still being checked: 503 with Retry-After, the order still offered (Operations 7: not answered as a failure)',
      meanwhile.status === 503 && meanwhile.headers['retry-after'] === '1' && meanwhile.body.order_id === a.id && meanwhile.body.state === 'offered',
      JSON.stringify({ status: meanwhile.status, headers: meanwhile.headers['retry-after'], body: meanwhile.body }),
    );
    const after = await handInApproval(sw, a, headersA);
    check('  the first was accepted, and the repeat after it gets the first answer', firstAnswer.status === 200 && after.status === 200 && JSON.stringify(after.body) === JSON.stringify(firstAnswer.body));
  }

  // -------------------------------------------------------------------------
  section('Scout: the declaration on every request, and the approval on the repeated request');
  {
    const w = await world();
    const sent = [];
    const recording = async (url, init) => {
      sent.push({ method: init?.method ?? 'GET', path: new URL(url).pathname, headers: new Headers(init?.headers ?? {}), body: init?.body });
      return fetch(url, init);
    };
    const body = createAgentBody({ shopUrl: w.url, wallet: w.wallet, clock: w.clock, fetchImpl: recording, statusPolls: { attempts: 3, intervalMs: 0 } });
    const run = await runAgent({ body, brain: createScriptedBrain({ itemId: 'squeaky-bone', quantity: 2, path: 1 }), task: 'Buy 2 x squeaky-bone by path 1.' });
    check('Path 1 completes with Scout', run.done && /^Bought 2 x Squeaky Bone/.test(run.message), run.message);
    check('every request Scout sent the shop declared "operations";v="3"', sent.length >= 5 && sent.every((s) => s.headers.get('poppy-extensions') === '"operations";v="3"'), JSON.stringify(sent.map((s) => s.headers.get('poppy-extensions'))));
    const posts = sent.filter((s) => s.method === 'POST');
    const [start, approve, pay] = posts;
    check(
      'the approval went on a repeat of the start: the same method, address and body, with the Poppy-Approval header that the start did not carry',
      posts.length === 3 && start.path === '/orders' && approve.path === '/orders' && approve.body === start.body && !start.headers.has('poppy-approval') && approve.headers.has('poppy-approval'),
      JSON.stringify(posts.map((p) => [p.path, p.body, p.headers.has('poppy-approval')])),
    );
    check('the payment went to the order\'s own address, without an approval', pay.path === '/orders/ord_0001' && JSON.parse(pay.body).transaction?.startsWith('0x') && !pay.headers.has('poppy-approval'));
    check('Scout sent nothing to /orders/<id> before the payment', sent.findIndex((s) => s.method === 'POST' && s.path.startsWith('/orders/')) === sent.indexOf(pay));

    // A shop that answers the approval 503 once (busy): Scout hands in again, as the extension asks.
    const w2 = await world();
    let busyOnce = true;
    const busy = async (url, init) => {
      if (busyOnce && init?.method === 'POST' && new URL(url).pathname === '/orders' && new Headers(init.headers).has('poppy-approval')) {
        busyOnce = false;
        return new Response(JSON.stringify({ error: 'refused', order_id: 'ord_0001', state: 'offered', reason: 'The shop is still checking an approval of order ord_0001.' }), { status: 503, headers: { 'Retry-After': '1', 'Content-Type': 'application/json' } });
      }
      return fetch(url, init);
    };
    const b2 = createAgentBody({ shopUrl: w2.url, wallet: w2.wallet, clock: w2.clock, fetchImpl: busy, statusPolls: { attempts: 3, intervalMs: 0 } });
    await b2.call('look_at_catalogue', {});
    await b2.call('start_purchase', { item_id: 'squeaky-bone', quantity: 1, path: 1 });
    await b2.call('ask_wallet_to_approve', { order_id: 'ord_0001' });
    const notYet = await b2.call('hand_in', { order_id: 'ord_0001' });
    const second = await b2.call('hand_in', { order_id: 'ord_0001' });
    check('the shop answers the approval 503 once: Scout\'s next_step is hand_in, and the second hand-in is taken; the wallet signed once', !notYet.ok && notYet.next_step === 'hand_in' && second.ok && second.result.next_step === 'ask_wallet_to_pay' && w2.wallet.log.length === 1, JSON.stringify([notYet, second]));

    // Scout against the shop on the stand-ins, every path: Path 2 is unaffected.
    const w3 = await world();
    const run2 = await runAgent({ body: createAgentBody({ shopUrl: w3.url, wallet: w3.wallet, clock: w3.clock, statusPolls: { attempts: 3, intervalMs: 0 } }), brain: createScriptedBrain({ itemId: 'tennis-ball', quantity: 1, path: 2 }), task: 'path 2' });
    check('Path 2 completes with Scout as before', run2.done && /^Bought 1 x Tennis Ball/.test(run2.message), run2.message);
  }

  // -------------------------------------------------------------------------
  section('What the wallet is asked to sign has not changed');
  {
    const w = await world();
    const { answer } = await startOrder(w, 'squeaky-bone', 2, 1);
    // The phase 31 operation, written out by hand: the shop's offer must be
    // exactly this, member for member, so the typed data built from it is
    // the one the app's checks and the phase 31 device runs pinned.
    const expires = '2026-12-19T12:10:00Z';
    const phase31 = {
      error: 'approval_required',
      operation: {
        operation_id: 'ord_0001',
        revision: 'r1',
        summary: `Buy 2 x Squeaky Bone from ${SHOP} for 0.50 test USDC.`,
        terms: {
          company: COMPANY,
          shop: SHOP,
          item: 'Squeaky Bone',
          quantity: 2,
          payment: { chain: 'eip155:11155111', token: w.chain.token, amount: '500000', payee: w.payee },
          approval_signature: 'required',
        },
        expires_at: expires,
      },
    };
    check('the shop\'s offer is the phase 31 operation, member for member and in the same order', JSON.stringify(answer.body) === JSON.stringify(phase31), JSON.stringify(answer.body));
    const typed = personalAgentApprovalTypedData(parsePersonalAgentApprovalRequired(answer.body));
    check(
      'the approval\'s typed data is the PersonalAgentApproval of domain version "0.2" over those terms',
      typed.primaryType === 'PersonalAgentApproval' && typed.domain.version === '0.2' && typed.message.operationId === 'ord_0001' && typed.message.revision === 'r1' && typed.message.amount === '500000',
      JSON.stringify(typed.message),
    );
  }
} catch (error) {
  check('the checks ran to the end without an unexpected error', false, error?.stack ?? String(error));
} finally {
  for (const w of worlds) await w.close();
}

finish();
