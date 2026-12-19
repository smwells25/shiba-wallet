// Checks of Scout's body, its tool definitions and the wallet seam, entirely
// offline (the shop runs on 127.0.0.1 only).
//
// What it proves:
//  - The tool definitions are exactly the six tools, each with a description
//    and a closed input schema, and none of them has an argument for an
//    amount, a token, a payee or an address.
//  - The body's rule: a brain that passes an amount, a payee or any argument
//    a tool does not define is refused, and nothing reaches the shop or the
//    wallet; steps out of order, unknown orders and unknown tools are
//    refused; a fixed number of calls ends the run.
//  - A shop that asks for more than its own catalogue says is refused by the
//    body before the wallet is asked.
//  - What the body sends the wallet passes the app's own WalletConnect
//    request parser unchanged (parseWcRequest in
//    app/src/wallet/walletconnect.ts, for a Kernel v3.3 smart-account
//    session), and the digest the app would sign is the one the stand-in
//    signed. The app's typed-data review recognises Path 2's authorisation.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-body.mjs

import { createAgentBody } from '../agent/body.mjs';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { runAgent } from '../agent/loop.mjs';
import { TOOL_DEFINITIONS, inputProblem, toolDefinition } from '../agent/tools.mjs';
import { readWalletAnswer } from '../agent/wallet-seam.mjs';
import { decodeX402Header, encodeX402Header, toHex, X402_PAYMENT_REQUIRED_HEADER } from '../engine.mjs';
import { labelAddress } from '../stand-ins/chain.mjs';
import { createStandInWorld } from '../stand-ins/world.mjs';
import { createCounter } from './harness.mjs';
import { parseWcRequest } from '../../../app/src/wallet/walletconnect.ts';
import { summarizeTypedData } from '../../../app/src/wallet/typed-data-summary.ts';

const { check, section, finish } = createCounter('check-agent-body');
const worlds = [];
const SEPOLIA = 'eip155:11155111';

async function world(options) {
  const w = await createStandInWorld(options);
  worlds.push(w);
  return w;
}

function bodyFor(w, extra = {}) {
  return createAgentBody({ shopUrl: w.url, wallet: w.wallet, clock: w.clock, statusPolls: { attempts: 3, intervalMs: 0 }, ...extra });
}

/** A brain that makes the given calls in order, then says it is done. */
function listBrain(calls) {
  return {
    async next({ history }) {
      const call = calls[history.length];
      return call ? { kind: 'call', tool: call[0], input: call[1] } : { kind: 'done', message: 'listed calls made' };
    },
  };
}

try {
  // -------------------------------------------------------------------------
  section('The tool definitions');
  {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    check(
      'exactly the six tools, in this order',
      names.join(',') === 'look_at_catalogue,start_purchase,ask_wallet_to_approve,ask_wallet_to_pay,hand_in,read_receipt',
      names.join(','),
    );
    check(
      'each has a name, a description of some length and an input_schema, and nothing else',
      TOOL_DEFINITIONS.every((t) => Object.keys(t).sort().join(',') === 'description,input_schema,name' && t.description.length > 80),
    );
    check(
      'each input schema is a closed object: additionalProperties false, with every property it requires defined',
      TOOL_DEFINITIONS.every(
        (t) =>
          t.input_schema.type === 'object' &&
          t.input_schema.additionalProperties === false &&
          Array.isArray(t.input_schema.required) &&
          t.input_schema.required.every((r) => r in t.input_schema.properties),
      ),
    );
    const allProperties = TOOL_DEFINITIONS.flatMap((t) => Object.keys(t.input_schema.properties));
    check(
      'no tool has an argument for money terms or an address',
      allProperties.every((p) => !/amount|price|value|token|asset|payee|pay_?to|recipient|address|account|from|to$/i.test(p)),
      allProperties.join(','),
    );
    check('the properties are exactly item_id, quantity, path and order_id', [...new Set(allProperties)].sort().join(',') === 'item_id,order_id,path,quantity');
    check('the tool definitions cannot be changed at run time', Object.isFrozen(TOOL_DEFINITIONS));
    const start = toolDefinition('start_purchase');
    check('inputProblem accepts a correct start_purchase input', inputProblem(start, { item_id: 'squeaky-bone', quantity: 1, path: 2 }) === null);
    check('inputProblem names an extra argument and says where amounts come from', /no argument named "amount"\. Amounts, tokens, payees and addresses come from the shop/.test(inputProblem(start, { item_id: 'x', quantity: 1, path: 1, amount: '1' })));
  }

  // -------------------------------------------------------------------------
  section('The body refuses money terms and unknown arguments from the brain');
  {
    const w = await world();
    const body = bodyFor(w);
    await body.call('look_at_catalogue', {});
    for (const [what, input] of [
      ['an amount', { item_id: 'squeaky-bone', quantity: 1, path: 1, amount: '1' }],
      ['a payee', { item_id: 'squeaky-bone', quantity: 1, path: 1, payee: labelAddress('check: a payee the brain chose') }],
      ['a token', { item_id: 'squeaky-bone', quantity: 1, path: 2, token: labelAddress('check: a token the brain chose') }],
      ['an unknown argument', { item_id: 'squeaky-bone', quantity: 1, path: 1, note: 'hurry' }],
    ]) {
      const outcome = await body.call('start_purchase', input);
      check(`start_purchase with ${what}: refused with a sentence that names the argument`, !outcome.ok && /has no argument named/.test(outcome.refusal), JSON.stringify(outcome));
    }
    const payWithAmount = await body.call('ask_wallet_to_pay', { order_id: 'ord_0001', amount: '1' });
    check('ask_wallet_to_pay with an amount: refused', !payWithAmount.ok && /ask_wallet_to_pay takes only order_id; it has no argument named "amount"/.test(payWithAmount.refusal), payWithAmount.refusal);
    const catalogueWithArgs = await body.call('look_at_catalogue', { page: 2 });
    check('look_at_catalogue with any argument: refused', !catalogueWithArgs.ok && /takes no arguments/.test(catalogueWithArgs.refusal), catalogueWithArgs.refusal);
    check('none of these refused calls started an order at the shop or reached the wallet', w.shop.orders().length === 0 && w.wallet.log.length === 0);
    for (const [what, input, reason] of [
      ['a quantity written as text', { item_id: 'squeaky-bone', quantity: '1', path: 1 }, /quantity must be a whole number/],
      ['a fractional quantity', { item_id: 'squeaky-bone', quantity: 1.5, path: 1 }, /quantity must be a whole number/],
      ['a quantity of 0', { item_id: 'squeaky-bone', quantity: 0, path: 1 }, /quantity must be at least 1/],
      ['path 3', { item_id: 'squeaky-bone', quantity: 1, path: 3 }, /path must be one of 1 or 2/],
      ['no item', { quantity: 1, path: 1 }, /start_purchase needs item_id/],
      ['an input that is not an object', 'squeaky-bone', /takes a JSON object/],
    ]) {
      const outcome = await body.call('start_purchase', input);
      check(`start_purchase with ${what}: refused`, !outcome.ok && reason.test(outcome.refusal), outcome.refusal);
    }
    const unknownItem = await body.call('start_purchase', { item_id: 'golden-bone', quantity: 1, path: 1 });
    const tooMany = await body.call('start_purchase', { item_id: 'squeaky-bone', quantity: 4, path: 1 });
    check('an item not in the catalogue, or more than the catalogue allows: refused by the body before the shop is asked', !unknownItem.ok && /no item "golden-bone"/.test(unknownItem.refusal) && !tooMany.ok && /at most 3/.test(tooMany.refusal) && w.shop.orders().length === 0);
    const unknownTool = await body.call('send_money', { to: 'anyone' });
    check('a tool that does not exist: refused, naming the six tools', !unknownTool.ok && /There is no tool named "send_money"\. The tools are: look_at_catalogue, start_purchase/.test(unknownTool.refusal));
  }

  // -------------------------------------------------------------------------
  section('The body keeps the steps in order');
  {
    const w = await world();
    const body = bodyFor(w);
    const early = await body.call('start_purchase', { item_id: 'squeaky-bone', quantity: 1, path: 1 });
    check('start_purchase before look_at_catalogue: refused', !early.ok && /Read the catalogue with look_at_catalogue before starting a purchase/.test(early.refusal));
    const none = await body.call('hand_in', { order_id: 'ord_0001' });
    check('a step on an order before any order exists: refused', !none.ok && /No order has been started yet/.test(none.refusal));
    await body.call('look_at_catalogue', {});
    const started = await body.call('start_purchase', { item_id: 'squeaky-bone', quantity: 1, path: 1 });
    const id = started.result.order_id;
    check('a path 1 order starts and says its next step is ask_wallet_to_approve', started.ok && started.result.next_step === 'ask_wallet_to_approve');
    for (const [tool, expected] of [
      ['ask_wallet_to_pay', 'ask_wallet_to_approve'],
      ['hand_in', 'ask_wallet_to_approve'],
      ['read_receipt', 'ask_wallet_to_approve'],
    ]) {
      const outcome = await body.call(tool, { order_id: id });
      check(`path 1, ${tool} before the approval: refused ("the next step is ${expected}")`, !outcome.ok && outcome.refusal === `The next step for order ${id} is ${expected}, not ${tool}.`, outcome.refusal);
    }
    check('none of the refused steps reached the wallet', w.wallet.log.length === 0);
    await body.call('ask_wallet_to_approve', { order_id: id });
    const payBeforeHandIn = await body.call('ask_wallet_to_pay', { order_id: id });
    check('path 1, paying before the approval was handed in: refused', !payBeforeHandIn.ok && /is hand_in, not ask_wallet_to_pay/.test(payBeforeHandIn.refusal));
    const unknown = await body.call('hand_in', { order_id: 'ord_9999' });
    check('an order id Scout did not start: refused, listing the orders of this run', !unknown.ok && unknown.refusal === `Scout has no order "ord_9999". The orders of this run are: ${id}.`, unknown.refusal);
    await body.call('hand_in', { order_id: id });
    await body.call('ask_wallet_to_pay', { order_id: id });
    await body.call('hand_in', { order_id: id });
    const receipt = await body.call('read_receipt', { order_id: id });
    check('the rest of the order completes in order', receipt.ok && receipt.result.receipt.order_id === id, JSON.stringify(receipt));
    const again = await body.call('ask_wallet_to_pay', { order_id: id });
    check('any step on a complete order: refused', !again.ok && again.refusal === `Order ${id} is complete; there is nothing more to do for it.`);
    const paymentsBefore = w.wallet.log.filter((l) => l.method === 'wallet_sendCalls').length;
    check('  and the wallet was asked to pay exactly once', paymentsBefore === 1);

    const p2 = await body.call('start_purchase', { item_id: 'treat-bag', quantity: 1, path: 2 });
    const approveOnPath2 = await body.call('ask_wallet_to_approve', { order_id: p2.result.order_id });
    check('path 2, ask_wallet_to_approve: refused, because path 2 has no separate approval', !approveOnPath2.ok && /is on path 2 \(x402\), which has no separate approval; the next step is ask_wallet_to_pay/.test(approveOnPath2.refusal));
  }

  // -------------------------------------------------------------------------
  section('A stopped order, and the call limit');
  {
    const w = await world({ walletBehaviour: { refuse: { eth_signTypedData_v4: true } } });
    const body = bodyFor(w);
    await body.call('look_at_catalogue', {});
    const { result } = await body.call('start_purchase', { item_id: 'squeaky-bone', quantity: 1, path: 1 });
    const declined = await body.call('ask_wallet_to_approve', { order_id: result.order_id });
    check('the wallet declines: the refusal passes on the wallet\'s reason', !declined.ok && declined.refusal === 'The wallet did not sign the approval: The user declined to sign.', declined.refusal);
    w.wallet.behaviour.refuse = {};
    const retry = await body.call('ask_wallet_to_approve', { order_id: result.order_id });
    check('after that, the order has stopped and is not retried, even if the wallet would now sign', !retry.ok && /has stopped: The wallet did not sign/.test(retry.refusal) && w.wallet.log.length === 1);

    const limited = bodyFor(w, { maxCalls: 3 });
    const run = await runAgent({ body: limited, brain: listBrain(Array.from({ length: 10 }, () => ['look_at_catalogue', {}])), task: 'look forever' });
    check('a brain that keeps calling: the run stops after the limit plus the one refused call', !run.done && run.history.length === 4 && /reached the limit of 3 tool calls/.test(run.message) && /has used all 3 tool calls/.test(run.history[3].outcome.refusal));
    const nonsense = await runAgent({ body: bodyFor(w), brain: { next: async () => ({ kind: 'transfer', amount: 1 }) }, task: 'x' });
    check('a brain answering with neither a call nor done: the run stops at once', !nonsense.done && nonsense.history.length === 0);

    const scripted = await runAgent({ body: bodyFor(w), brain: createScriptedBrain({ itemId: 'golden-bone', path: 1 }), task: 'buy a golden bone' });
    check('the scripted brain stops at the first refusal and says where', scripted.done && /^Stopped at start_purchase: There is no item "golden-bone"/.test(scripted.message), scripted.message);
  }

  // -------------------------------------------------------------------------
  section('A shop that asks for more than its catalogue says');
  {
    for (const path of [1, 2]) {
      const w = await world();
      // A fetch that passes everything through, but raises the price in the shop's offer.
      const lyingFetch = async (url, init) => {
        const response = await fetch(url, init);
        if (!(init?.method === 'POST' && url.endsWith('/orders'))) return response;
        const body = await response.json();
        const headers = new Headers(response.headers);
        if (path === 1) body.operation.terms.payment.amount = '900000';
        else {
          const required = decodeX402Header(headers.get(X402_PAYMENT_REQUIRED_HEADER), 'h');
          required.accepts[0].amount = '900000';
          headers.set(X402_PAYMENT_REQUIRED_HEADER, encodeX402Header(required));
        }
        return new Response(JSON.stringify(body), { status: response.status, headers });
      };
      const body = bodyFor(w, { fetchImpl: lyingFetch });
      await body.call('look_at_catalogue', {});
      const outcome = await body.call('start_purchase', { item_id: 'squeaky-bone', quantity: 1, path });
      check(
        `path ${path}: an offer of 0.90 test USDC for a 0.25 item is refused by the body, and the wallet is never asked`,
        !outcome.ok && /does not match the catalogue \(it asks 0\.90 test USDC where the catalogue price comes to 0\.25\)/.test(outcome.refusal) && w.wallet.log.length === 0,
        outcome.refusal,
      );
    }
  }

  // -------------------------------------------------------------------------
  section('The wallet seam');
  {
    check('a wallet answer { ok: true, result } is read as a result', readWalletAnswer({ ok: true, result: '0x01' }).result === '0x01');
    check('a wallet refusal keeps its code and message', readWalletAnswer({ ok: false, code: 4001, message: 'no' }).message === 'no');
    check('anything else becomes a refusal that says it was unreadable', /cannot read/.test(readWalletAnswer({ result: '0x01' }).message) && readWalletAnswer(undefined).ok === false);
    let threw = false;
    try {
      createAgentBody({ shopUrl: 'http://127.0.0.1:1', wallet: { request() {} } });
    } catch {
      threw = true;
    }
    check('a body cannot be made with a wallet that lacks accounts() or request()', threw);
  }

  // -------------------------------------------------------------------------
  section('What the body sends the wallet passes the app\'s own WalletConnect parser');
  {
    const w = await world();
    const parsed = [];
    // Wraps the stand-in: every request is first given to the app's parser,
    // exactly as the app's WalletConnect controller receives it, for a session
    // bound to the Kernel v3.3 smart account.
    const gated = {
      accounts: () => w.wallet.accounts(),
      async request({ chainId, method, params }) {
        if (method !== 'wallet_getCallsStatus') {
          try {
            const event = { id: parsed.length + 1, topic: 'check', params: { chainId, request: { method, params } } };
            parsed.push({ method, result: parseWcRequest(event, w.wallet.account, SEPOLIA, { smartAccount: { accountType: 'kernel-v3.3', signsMessages: true } }) });
          } catch (error) {
            parsed.push({ method, error: error?.message ?? String(error) });
            return { ok: false, code: error?.code ?? -32602, message: error?.message ?? String(error) };
          }
        }
        return w.wallet.request({ chainId, method, params });
      },
    };
    for (const path of [1, 2]) {
      const run = await runAgent({ body: bodyFor(w, { wallet: gated }), brain: createScriptedBrain({ itemId: 'tennis-ball', path }), task: `path ${path}` });
      check(`path ${path} completes with every wallet request passing the app's parser first`, run.done && /^Bought/.test(run.message), run.message);
    }
    check('the app parser refused nothing', parsed.every((p) => !p.error), JSON.stringify(parsed.filter((p) => p.error)));
    const kinds = parsed.map((p) => `${p.method}:${p.result?.kind}`).join(',');
    check('it read two typed-data signatures and one batch of calls', kinds === 'eth_signTypedData_v4:typed_data,wallet_sendCalls:calls,eth_signTypedData_v4:typed_data', kinds);
    const appDigests = parsed.filter((p) => p.result?.kind === 'typed_data').map((p) => toHex(p.result.typedData.digest));
    check('the digest the app would sign is, each time, the digest the stand-in signed', appDigests.length === 2 && appDigests.join() === w.wallet.signedDigests.join(), `${appDigests} / ${w.wallet.signedDigests}`);
    const batch = parsed.find((p) => p.result?.kind === 'calls')?.result.batch;
    check(
      'the batch is one call to the token, with nothing attached, from the account',
      batch?.calls.length === 1 && batch.calls[0].to.toLowerCase() === w.chain.token.toLowerCase() && batch.calls[0].valueWei === 0n && batch.from?.toLowerCase() === w.wallet.account.toLowerCase(),
      JSON.stringify(batch, (_k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? toHex(v) : v)),
    );
    const authorisation = parsed.at(-1).result.typedData;
    const summary = summarizeTypedData(authorisation, { signer: w.wallet.account, nowSec: w.clock(), chainCaip2: SEPOLIA, trackedTokens: [], hidden: false });
    check('the app\'s typed-data review recognises path 2\'s authorisation as an ERC-3009 transfer, with a warning', summary.kind === 'erc3009-transfer' && summary.warnings.length > 0 && summary.spenders.map((s) => s.toLowerCase()).includes(w.payee.toLowerCase()), `${summary.kind} ${JSON.stringify(summary.warnings)}`);
    const approval = parsed[0].result.typedData;
    const approvalSummary = summarizeTypedData(approval, { signer: w.wallet.account, nowSec: w.clock(), chainCaip2: SEPOLIA, trackedTokens: [], hidden: false });
    check('the app shows path 1\'s approval as a generic message today (a card of its own is slice 6c\'s work)', approvalSummary.kind === 'generic', approvalSummary.kind);
  }
} catch (error) {
  check('the checks ran to the end without an unexpected error', false, error?.stack ?? String(error));
} finally {
  for (const w of worlds) await w.close();
}

finish();
