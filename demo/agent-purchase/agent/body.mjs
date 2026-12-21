// Scout's body: the program that does what the brain decides, with exactly
// the six tools of tools.mjs and nothing else (docs/PERSONAL_AGENT_DEMO.md,
// section 4.2).
//
// The rules the body keeps, whatever the brain says:
//  - No tool takes an amount, a token, a payee or an address. Those values
//    come from the shop's answer, are read with the engine's protocol
//    modules, are checked against the catalogue the body read, and go to the
//    wallet inside the body. A call with any argument the tool does not
//    define is refused.
//  - The steps of an order happen in their order (for Path 1: approve,
//    hand in, pay, hand in, receipt; for Path 2: pay, hand in, receipt). A
//    step out of order, an unknown order, or a step on an order that has
//    stopped is refused.
//  - When the wallet or the shop refuses, the order stops.
//  - After a fixed number of tool calls the body refuses every further call.
//
// Every refusal is one plain sentence the brain can read. A call answers
// { ok: true, result } or { ok: false, refusal } or
// { ok: false, refusal, next_step }.
//
// next_step is the program's own word on what comes next, never text from
// the shop or the wallet. A successful result of start_purchase and of every
// later step carries it as a member of the result; a refusal carries it
// beside the sentence when the program itself knows it:
//  - the name of a tool: the order's real next step after a step out of
//    order, look_at_catalogue for a purchase started before the catalogue was
//    read, hand_in when the shop could not take a hand-in yet (at most
//    HAND_IN_AGAIN_LIMIT times for one order);
//  - PURCHASE_ENDED when nothing more can be done for the purchase in this
//    run: a stopped order, a refusal by the shop or the wallet, a decline, the
//    limit on calls, an answer the program cannot use;
//  - PURCHASE_COMPLETE for a step asked of an order that is complete.
// A refusal has no next_step where the program cannot know what was meant:
// an unknown tool or order id, an argument the tool does not define or a
// value its schema does not allow, an item that is not in the catalogue, too
// large a quantity, a path not offered. There the brain compares its call
// with the user's request. The words of a refusal may restate the next step;
// they never give guidance that next_step does not carry.

import {
  AgentPaymentRefusal,
  POPPY_APPROVAL_HEADER,
  X402_PAYMENT_REQUIRED_HEADER,
  X402_PAYMENT_RESPONSE_HEADER,
  createAgentPaymentRegistry,
  createPersonalAgentProtocol,
  createX402ExactProtocol,
  decodeX402Header,
  formatRfc3339Utc,
  parsePersonalAgentApprovalRequired,
  parseX402PaymentRequired,
  parseX402SettlementResponse,
  selectX402ExactRequirements,
} from '../engine.mjs';
import { HIDDEN_OR_CONTROL } from '../task.mjs';
import { TOOL_DEFINITIONS, inputProblem, toolDefinition } from './tools.mjs';
import { assertWallet, readWalletAnswer } from './wallet-seam.mjs';

/** Path number to the engine module's id (the same mapping the shop uses). */
const PATH_PROTOCOLS = { 1: 'personal-agent-protocol', 2: 'x402-exact' };

/**
 * Scout's declaration of version 3 of the Personal Agent Protocol's
 * Operations extension, sent on every request to the shop (phase 32, slice
 * p32-6c). The extension: "A Personal Agent that supports this extension
 * declares it in `Poppy-Extensions`" with the value `"operations";v="3"`, and
 * "The extension is used only when the Company lists `operations` with
 * `version` `"3"` and the request declares that version"
 * (content/versions/1.0/extensions/operations.mdx, lines 51-56 and 62-64, in
 * the protocol's repository at b34f347). The specification asks for "the same
 * values on every request in a Session" (spec.mdx line 410); Scout keeps no
 * Session, so it sends the same value on every request instead.
 */
export const POPPY_EXTENSIONS_HEADER = 'Poppy-Extensions';
export const OPERATIONS_DECLARATION = '"operations";v="3"';

/** The next_step of a refusal after which nothing more can be done for the purchase in this run. */
export const PURCHASE_ENDED = 'none: the purchase has ended';

/** The next_step of a read receipt, and of a refusal of any step on a complete order. */
export const PURCHASE_COMPLETE = 'none: the purchase is complete';

/**
 * How many refusals of hand_in for one order, because the shop could not take
 * it yet, name hand_in as their next step. A later one ends the purchase.
 * This is guidance only: the body does not refuse a further hand_in.
 */
export const HAND_IN_AGAIN_LIMIT = 3;

/** A refusal the brain reads: one sentence, and the program's next step when it knows one. */
class ToolRefusal extends Error {
  constructor(sentence, nextStep) {
    super(sentence);
    this.nextStep = nextStep;
  }
}

function refuse(sentence, nextStep) {
  throw new ToolRefusal(sentence, nextStep);
}

function sameAddress(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

function formatUnits(amount, decimals) {
  const base = 10n ** BigInt(decimals);
  let fraction = (amount % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  if (fraction.length < 2 && decimals >= 2) fraction = fraction.padEnd(2, '0');
  return `${amount / base}${fraction ? `.${fraction}` : ''}`;
}

/**
 * The most characters (Unicode code points) of one piece of a shop's words
 * that a refusal quotes (phase 32, slice p32-5d). x402's reasons are short
 * codes such as "invalid_exact_evm_signature"; its errorMessage can carry a
 * node's revert text. Anything longer is cut, and the refusal says how long
 * it was.
 */
export const SHOP_WORDS_MAX_CHARACTERS = 200;

const HIDDEN_OR_CONTROL_ALL = new RegExp(HIDDEN_OR_CONTROL.source, 'gu');

/**
 * A text with every character of the set task.mjs refuses in a task
 * (HIDDEN_OR_CONTROL) replaced by its code point written as "[U+000A]", and
 * nothing else changed (phase 32, slice p32-5d).
 */
export function visibleCharacters(text) {
  return String(text).replace(HIDDEN_OR_CONTROL_ALL, (ch) => `[U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
}

/**
 * A text the shop wrote, made safe to quote in a refusal as data (phase 32,
 * slice p32-5d): every character of the set task.mjs refuses in a task
 * (control characters, line breaks included, invisible and
 * direction-changing characters, and the other characters that draw
 * nothing) is replaced by its code point written as "[U+000A]", so that it
 * is visible and cannot break the line or hide text; the result is cut to
 * SHOP_WORDS_MAX_CHARACTERS code points; and it is quoted with
 * JSON.stringify, so that a quotation mark in the shop's text cannot end the
 * quotation. Answers the quoted text, followed by "(cut; N characters in
 * all)" when it was cut.
 */
export function shopWords(text) {
  const visible = visibleCharacters(text);
  const characters = [...visible];
  if (characters.length <= SHOP_WORDS_MAX_CHARACTERS) return JSON.stringify(visible);
  return `${JSON.stringify(characters.slice(0, SHOP_WORDS_MAX_CHARACTERS).join(''))} (cut; ${[...String(text)].length} characters in all)`;
}

/** A header's value decoded as an x402 header (base64 of a JSON object), or null when it is not one. */
function readX402Object(value, name) {
  if (typeof value !== 'string') return null;
  try {
    const decoded = decodeX402Header(value, name);
    return decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * The reason for a refused hand-in, as the refusal states it (phase 32,
 * slice p32-5d). The shop's `reason` member is used first, as before: it is
 * what the demonstration's own shop sends. Its text is passed on with only
 * its hidden and control characters made visible (visibleCharacters), so
 * that an outside shop cannot put line breaks or hidden text into the
 * refusal that reaches the brain and the presenter; it is not cut, quoted or
 * worded otherwise. None of the demonstration's own shop's reasons holds such
 * a character, so they read exactly as before. Without it, the reason x402
 * gives, from three places,
 * each read strictly and only as words to show:
 *  - on a 402 answer, the `error` member of the decoded PAYMENT-REQUIRED
 *    header (x402's reference server puts the facilitator's reason for a
 *    refused verification there; p32-5c);
 *  - with a status other than 200, the `errorReason` and `errorMessage`
 *    members of the decoded PAYMENT-RESPONSE header (a failed settlement);
 *  - the body's `error` member, when it is a string and says something the
 *    headers did not already say.
 * A header that cannot be decoded is named as unreadable. Each piece is the
 * shop's own words, made visible, cut and quoted by shopWords, and the
 * sentence says they are the shop's words, quoted as data. Nothing here is
 * believed: the order stops whatever the words say, and the refusal's
 * next_step is the program's own.
 */
export function handInRefusalReason(answer) {
  if (typeof answer.body?.reason === 'string') return visibleCharacters(answer.body.reason);
  const headers = answer.headers ?? {};
  const pieces = [];
  const shown = new Set();
  const add = (where, value) => {
    if (typeof value !== 'string' || shown.has(value)) return;
    shown.add(value);
    pieces.push(`${where} ${shopWords(value)}`);
  };
  const unreadable = [];
  const requiredRaw = headers[X402_PAYMENT_REQUIRED_HEADER.toLowerCase()];
  if (answer.status === 402 && requiredRaw !== undefined) {
    const required = readX402Object(requiredRaw, X402_PAYMENT_REQUIRED_HEADER);
    if (required) add(`${X402_PAYMENT_REQUIRED_HEADER} "error"`, required.error);
    else unreadable.push(X402_PAYMENT_REQUIRED_HEADER);
  }
  const responseRaw = headers[X402_PAYMENT_RESPONSE_HEADER.toLowerCase()];
  if (answer.status !== 200 && responseRaw !== undefined) {
    const response = readX402Object(responseRaw, X402_PAYMENT_RESPONSE_HEADER);
    if (response && response.success !== true) {
      add(`${X402_PAYMENT_RESPONSE_HEADER} "errorReason"`, response.errorReason);
      add(`${X402_PAYMENT_RESPONSE_HEADER} "errorMessage"`, response.errorMessage);
    } else if (!response) unreadable.push(X402_PAYMENT_RESPONSE_HEADER);
  }
  add('the body\'s "error"', answer.body?.error);
  let reason = `the shop answered HTTP ${answer.status}`;
  if (unreadable.length > 0) reason += ` with ${unreadable.map((h) => `a ${h} header`).join(' and ')} that could not be read (not base64 of a JSON object)`;
  if (pieces.length > 0) reason += `. The shop's own words for the reason, quoted as data: ${pieces.join('; ')}`;
  return reason;
}

/**
 * @param {object} options
 * @param {string} options.shopUrl e.g. "http://127.0.0.1:8402"
 * @param {object} options.wallet an implementation of the wallet seam (wallet-seam.mjs)
 * @param {() => number} [options.clock] Unix seconds
 * @param {(n: number) => Uint8Array} [options.randomBytes] for Path 2's one-time nonce
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.maxCalls] the most tool calls one run may make (default 20)
 * @param {{ attempts: number, intervalMs: number, sleep?: (ms: number) => Promise<void> }} [options.statusPolls]
 *   how long to wait for the wallet's payment to be included (Path 1)
 * @param {{ attempts: number, intervalMs: number, sleep?: (ms: number) => Promise<void> }} [options.handInWait]
 *   how often to hand in Path 1's payment while the shop cannot see the transaction yet. The default, one
 *   attempt, hands it in once (as before); a run on a real network, where the shop's node may be a block behind
 *   the wallet's, passes more. Each further attempt is told through onEvent; nothing is sent to the wallet again.
 * @param {bigint} [options.chainId]
 * @param {(event: { text: string }) => void} [options.onEvent] told what the body does between the brain's calls
 */
export function createAgentBody({
  shopUrl,
  wallet,
  clock = () => Math.floor(Date.now() / 1000),
  randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)),
  fetchImpl = globalThis.fetch,
  maxCalls = 20,
  statusPolls = { attempts: 60, intervalMs: 2000 },
  handInWait = { attempts: 1, intervalMs: 0 },
  chainId = 11155111n,
  onEvent = () => {},
}) {
  assertWallet(wallet);
  const chain = `eip155:${chainId}`;
  const registry = createAgentPaymentRegistry([createPersonalAgentProtocol({ chainId }), createX402ExactProtocol({ chainId })]);
  const sleep = statusPolls.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const orders = new Map();
  let catalogue = null;
  let payer = null;
  let callsMade = 0;

  // ---------------------------------------------------------------------------
  // Talking to the shop and the wallet
  // ---------------------------------------------------------------------------

  async function shop(method, path, { headers = {}, json } = {}) {
    const response = await fetchImpl(`${shopUrl}${path}`, {
      method,
      headers: { ...headers, [POPPY_EXTENSIONS_HEADER]: OPERATIONS_DECLARATION, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const text = await response.text();
    let body;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    const plain = {};
    response.headers.forEach((value, name) => {
      plain[name] = value;
    });
    return { status: response.status, headers: plain, body };
  }

  const shopReason = (answer) =>
    typeof answer.body?.reason === 'string' ? answer.body.reason : `the shop answered HTTP ${answer.status}`;

  async function payerAddress() {
    if (payer) return payer;
    const accounts = await wallet.accounts();
    const mine = (accounts ?? []).find((a) => typeof a === 'string' && a.startsWith(`${chain}:`));
    if (!mine) refuse(`The wallet has no account on ${chain} in this session.`, PURCHASE_ENDED);
    payer = mine.slice(chain.length + 1);
    return payer;
  }

  async function askWallet(request) {
    onEvent({ text: `Asking the wallet: ${request.method}.` });
    return readWalletAnswer(await wallet.request({ chainId: chain, method: request.method, params: request.params }));
  }

  // ---------------------------------------------------------------------------
  // Orders and their steps
  // ---------------------------------------------------------------------------

  function orderFor(orderId) {
    const order = orders.get(orderId);
    if (!order) {
      refuse(
        orders.size
          ? `There is no order "${orderId}". The orders of this run are: ${[...orders.keys()].join(', ')}.`
          : `There is no order "${orderId}". No order has been started yet.`,
      );
    }
    return order;
  }

  function requireStep(order, tool) {
    if (order.stopped) refuse(`Order ${order.id} has stopped: ${order.stopped} Nothing more can be done for it. Do not start another purchase; tell the user what happened.`, PURCHASE_ENDED);
    if (order.next === null) refuse(`Order ${order.id} is complete; there is nothing more to do for it.`, PURCHASE_COMPLETE);
    if (order.next !== tool) refuse(`The next step for order ${order.id} is ${order.next}, not ${tool}.`, order.next);
  }

  function stop(order, reason) {
    order.stopped = reason;
    refuse(reason, PURCHASE_ENDED);
  }

  function describe(order) {
    return `${order.quantity} x ${order.item.name} for ${formatUnits(order.amount, catalogue.currency.decimals)} test USDC to ${order.payee}`;
  }

  /** The wallet requests the engine's module builds for this order, for this moment. */
  function walletRequests(order, account) {
    const now = clock();
    const context = { payer: account, now };
    if (order.path === 2) {
      context.nonce = randomBytes(32);
      // The window starts a little in the past, so that the shop's "now is
      // after validAfter" holds at once, and ends at the shop's limit.
      context.window = { validAfter: now - 30, validBefore: now + order.maxTimeoutSeconds };
    }
    return { requests: order.module.buildWalletRequests(order.answer, context), context };
  }

  // ---------------------------------------------------------------------------
  // The tools
  // ---------------------------------------------------------------------------

  async function lookAtCatalogue() {
    const answer = await shop('GET', '/catalogue');
    if (answer.status !== 200 || !Array.isArray(answer.body?.items)) refuse(`The shop did not show its catalogue: ${shopReason(answer)}.`, PURCHASE_ENDED);
    catalogue = answer.body;
    return {
      company: catalogue.company,
      shop: catalogue.shop,
      tagline: catalogue.tagline,
      notice: catalogue.notice,
      max_quantity: catalogue.max_quantity,
      paths: catalogue.paths.map((p) => ({ path: p.path, label: p.label, available: p.available, ...(p.unavailable_because ? { unavailable_because: p.unavailable_because } : {}) })),
      items: catalogue.items.map((item) => ({ id: item.id, name: item.name, description: item.description, price_each: item.price_text })),
    };
  }

  async function startPurchase({ item_id: itemId, quantity, path }) {
    if (!catalogue) refuse('Read the catalogue with look_at_catalogue before starting a purchase, so that the program can check the price the shop asks.', 'look_at_catalogue');
    const item = catalogue.items.find((i) => i.id === itemId);
    if (!item) refuse(`There is no item "${itemId}" in the catalogue. The items are: ${catalogue.items.map((i) => i.id).join(', ')}.`);
    if (quantity > catalogue.max_quantity) refuse(`The catalogue allows at most ${catalogue.max_quantity} of an item in one order.`);
    const offered = catalogue.paths.find((p) => p.path === path);
    if (!offered?.available) refuse(`The shop does not offer path ${path}${offered?.unavailable_because ? `: ${offered.unavailable_because}` : ''}.`);
    // Kept: Path 1's approval is handed in by repeating exactly this request.
    const request = { item_id: itemId, quantity, path };
    const answer = await shop('POST', '/orders', { json: request });
    const module = registry.require(PATH_PROTOCOLS[path]);
    const amount = BigInt(item.price) * BigInt(quantity);
    const order = { path, module, item, quantity, amount, answer, request, payee: catalogue.payee, stopped: null, pending: null };
    const mismatch = (what) =>
      refuse(`The shop's offer does not match the catalogue (${what}); the program will not take it to the wallet.`, PURCHASE_ENDED);
    if (path === 1) {
      if (answer.status !== 403) refuse(`The shop did not start the order: ${shopReason(answer)}.`, PURCHASE_ENDED);
      const op = parsePersonalAgentApprovalRequired(answer.body, chainId);
      if (op.amount !== amount) mismatch(`it asks ${formatUnits(op.amount, catalogue.currency.decimals)} test USDC where the catalogue price comes to ${formatUnits(amount, catalogue.currency.decimals)}`);
      if (op.item !== item.name || op.quantity !== BigInt(quantity)) mismatch('the item or the quantity differs');
      if (!sameAddress(op.token, catalogue.currency.token)) mismatch('it asks for another token');
      if (!sameAddress(op.payee, catalogue.payee)) mismatch('it names another payee');
      if (op.company !== catalogue.company || op.shop !== catalogue.shop) mismatch('it names another company or shop');
      order.id = op.operationId;
      order.expiresAt = op.expiresAt;
      order.next = 'ask_wallet_to_approve';
      order.summary = op.summary;
    } else {
      if (answer.status !== 402) refuse(`The shop did not start the order: ${shopReason(answer)}.`, PURCHASE_ENDED);
      const header = answer.headers[X402_PAYMENT_REQUIRED_HEADER.toLowerCase()];
      if (!header) refuse('The shop answered 402 without a PAYMENT-REQUIRED header.', PURCHASE_ENDED);
      const requirements = selectX402ExactRequirements(parseX402PaymentRequired(decodeX402Header(header, X402_PAYMENT_REQUIRED_HEADER)), chainId);
      if (requirements.amount !== amount) mismatch(`it asks ${formatUnits(requirements.amount, catalogue.currency.decimals)} test USDC where the catalogue price comes to ${formatUnits(amount, catalogue.currency.decimals)}`);
      if (!sameAddress(requirements.token, catalogue.currency.token)) mismatch('it asks for another token');
      if (!sameAddress(requirements.payTo, catalogue.payee)) mismatch('it names another payee');
      const id = answer.body?.order_id;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) refuse('The shop did not say which order it started.', PURCHASE_ENDED);
      order.id = id;
      order.expiresAt = null;
      order.maxTimeoutSeconds = requirements.maxTimeoutSeconds;
      order.next = 'ask_wallet_to_pay';
    }
    if (orders.has(order.id)) refuse(`The shop answered with order ${order.id}, which this run already has.`, PURCHASE_ENDED);
    orders.set(order.id, order);
    return {
      order_id: order.id,
      path,
      item: item.name,
      quantity,
      total: `${formatUnits(amount, catalogue.currency.decimals)} test USDC`,
      payee: order.payee,
      ...(order.expiresAt ? { open_until: formatRfc3339Utc(order.expiresAt) } : {}),
      ...(order.summary ? { shop_says: order.summary } : {}),
      next_step: order.next,
    };
  }

  async function askWalletToApprove({ order_id: orderId }) {
    const order = orderFor(orderId);
    // A path 2 order that has stopped or is complete is refused by requireStep
    // below, with its own sentence and next step (it never takes an approval).
    if (order.path !== 1 && !order.stopped && order.next !== null) {
      refuse(`Order ${order.id} is on path 2 (x402), which has no separate approval; the next step is ${order.next}.`, order.next);
    }
    requireStep(order, 'ask_wallet_to_approve');
    const account = await payerAddress();
    const { requests, context } = walletRequests(order, account);
    const request = requests.find((r) => r.purpose === 'approve');
    const answer = await askWallet(request);
    if (!answer.ok) stop(order, `The wallet did not sign the approval: ${answer.message}`);
    order.pending = order.module.handBack(order.answer, request, answer.result, context);
    order.next = 'hand_in';
    return { order_id: order.id, wallet: `The user signed an approval of ${describe(order)}. Nothing is paid yet.`, next_step: order.next };
  }

  async function askWalletToPay({ order_id: orderId }) {
    const order = orderFor(orderId);
    requireStep(order, 'ask_wallet_to_pay');
    const account = await payerAddress();
    const { requests, context } = walletRequests(order, account);
    const request = requests.find((r) => r.purpose === 'pay');
    const answer = await askWallet(request);
    if (!answer.ok) stop(order, `The wallet did not pay: ${answer.message}`);
    let walletResult = answer.result;
    let said;
    if (request.method === 'wallet_sendCalls') {
      const id = answer.result?.id;
      if (typeof id !== 'string') stop(order, 'The wallet accepted the payment but gave no batch id to follow it by.');
      let status = null;
      for (let attempt = 0; attempt < statusPolls.attempts; attempt += 1) {
        const polled = await askWallet({ method: 'wallet_getCallsStatus', params: [id] });
        if (!polled.ok) stop(order, `The wallet could not say what became of the payment: ${polled.message}`);
        if (polled.result?.status === 200 || polled.result?.status === 500) {
          status = polled.result;
          break;
        }
        await sleep(statusPolls.intervalMs);
      }
      if (!status) stop(order, 'The payment was not included while the program waited for it.');
      walletResult = status.receipts?.[0]?.transactionHash;
      if (typeof walletResult !== 'string') stop(order, 'The wallet reported the payment without its transaction.');
      said =
        status.status === 200
          ? `The user confirmed the payment of ${describe(order)}; it was included in transaction ${walletResult}.`
          : `The wallet reports that the payment transaction ${walletResult} was included but failed. The shop will check it when it is handed in.`;
    } else {
      said = `The user signed an authorisation to pay ${describe(order)}. Nothing has moved yet: the shop collects it when it is handed in.`;
    }
    order.pending = order.module.handBack(order.answer, request, walletResult, context);
    order.next = 'hand_in';
    return { order_id: order.id, wallet: said, next_step: order.next };
  }

  async function handIn({ order_id: orderId }) {
    const order = orderFor(orderId);
    requireStep(order, 'hand_in');
    // Path 1's approval goes back on the request that returned the operation,
    // repeated with the same method, address and body and the approval in the
    // Poppy-Approval header (Operations 6, operations.mdx lines 426-431). The
    // payments of both paths go to the order's own address.
    const approving = order.path === 1 && order.pending.headers?.[POPPY_APPROVAL_HEADER] !== undefined;
    const handOver = () =>
      approving
        ? shop('POST', '/orders', { headers: order.pending.headers, json: order.request })
        : shop('POST', `/orders/${encodeURIComponent(order.id)}`, {
            headers: order.pending.headers,
            json: order.pending.json,
          });
    // Said, so that a presenter can tell which request carries the approval
    // (phase 32, slice p32-6g, from pass p32-1h's finding 3).
    if (approving) {
      onEvent({ text: `Handing the approval in: POST /orders again, with the same body and the approval in the ${POPPY_APPROVAL_HEADER} header (the Operations extension).` });
    }
    let answer = await handOver();
    // Path 1's payment, which the shop cannot see yet: handed in again, a few
    // times, when the caller allows it (handInWait).
    for (let attempt = 2; attempt <= handInWait.attempts && answer.status === 409 && answer.body?.state === 'approved' && order.pending.json !== undefined; attempt += 1) {
      onEvent({ text: `The shop cannot see the payment yet (${shopReason(answer)}); handing it in again in ${Math.round(handInWait.intervalMs / 1000)} seconds (attempt ${attempt} of ${handInWait.attempts}).` });
      await (handInWait.sleep ?? sleep)(handInWait.intervalMs);
      answer = await handOver();
    }
    const shopState = answer.body?.state;
    if (approving && answer.status === 403 && answer.body?.error === 'approval_required') {
      // The extension's answer to an approval that does not hold for the
      // request: an operation again, with other terms or for another order.
      // The user approved neither, so the program goes no further.
      stop(order, 'The shop did not take the approval: it answered with an operation again (other terms, or another order), which the user has not approved. Nothing was paid.');
    }
    if (answer.status !== 200) {
      // A refusal that leaves the order open at the shop (for example a
      // transaction the shop cannot see yet, or an approval the shop is still
      // checking) may be handed in again.
      if ((answer.status === 409 || answer.status === 502 || answer.status === 503) && (shopState === 'approved' || shopState === 'offered' || shopState === 'settling')) {
        // The order stays open, and the body would take a further hand_in;
        // the program names hand_in as the next step a few times only.
        order.notYet = (order.notYet ?? 0) + 1;
        if (order.notYet <= HAND_IN_AGAIN_LIMIT) {
          refuse(`The shop could not take it yet: ${shopReason(answer)} Call hand_in again in a little while.`, 'hand_in');
        }
        refuse(
          `The shop could not take it yet: ${shopReason(answer)} hand_in has now been refused ${order.notYet} times for this reason, so the program stops here; the order is still open at the shop.`,
          PURCHASE_ENDED,
        );
      }
      stop(order, `The shop refused: ${handInRefusalReason(answer)}`);
    }
    if (approving && answer.body?.order_id !== order.id) stop(order, `The shop's answer to the approval names another order than ${order.id}; the program does not pay for it.`);
    order.pending = null;
    if (order.path === 1 && shopState === 'approved') {
      order.next = 'ask_wallet_to_pay';
      return { order_id: order.id, shop: 'The shop accepted the approval and now expects the payment.', next_step: order.next };
    }
    if (order.path === 1 && shopState === 'paid') {
      order.next = 'read_receipt';
      return { order_id: order.id, shop: `The shop accepted the payment (transaction ${answer.body.transaction}).`, next_step: order.next };
    }
    if (order.path === 2) {
      const header = answer.headers[X402_PAYMENT_RESPONSE_HEADER.toLowerCase()];
      if (!header) stop(order, 'The shop answered without a PAYMENT-RESPONSE header.');
      const settled = parseX402SettlementResponse(decodeX402Header(header, X402_PAYMENT_RESPONSE_HEADER));
      if (!settled.success) stop(order, `The shop says the payment did not settle${settled.errorReason ? `: ${settled.errorReason}` : ''}.`);
      order.next = 'read_receipt';
      return { order_id: order.id, shop: `The shop collected the payment (transaction ${settled.transaction}).`, next_step: order.next };
    }
    return stop(order, `The shop answered with a state the program does not expect (${String(shopState)}).`);
  }

  async function readReceipt({ order_id: orderId }) {
    const order = orderFor(orderId);
    requireStep(order, 'read_receipt');
    const answer = await shop('GET', `/orders/${encodeURIComponent(order.id)}/receipt`);
    if (answer.status !== 200 || !answer.body?.receipt) refuse(`The shop gave no receipt: ${shopReason(answer)}.`, PURCHASE_ENDED);
    order.next = null;
    return { order_id: order.id, receipt: answer.body.receipt, next_step: PURCHASE_COMPLETE };
  }

  const handlers = {
    look_at_catalogue: lookAtCatalogue,
    start_purchase: startPurchase,
    ask_wallet_to_approve: askWalletToApprove,
    ask_wallet_to_pay: askWalletToPay,
    hand_in: handIn,
    read_receipt: readReceipt,
  };

  return {
    /** The tool definitions, exactly as a model brain is given them. */
    tools: TOOL_DEFINITIONS,
    maxCalls,
    get callsMade() {
      return callsMade;
    },
    /** True once a call has been refused because the limit was reached. */
    get exhausted() {
      return callsMade > maxCalls;
    },

    /** Carries out one tool call. Never throws for anything the brain did. */
    async call(name, input) {
      callsMade += 1;
      try {
        if (callsMade > maxCalls) refuse(`All ${maxCalls} tool calls this run allows have been used; the program carries out no more.`, PURCHASE_ENDED);
        const definition = toolDefinition(name);
        if (!definition) refuse(`There is no tool named "${name}". The tools are: ${TOOL_DEFINITIONS.map((t) => t.name).join(', ')}.`);
        const problem = inputProblem(definition, input ?? {});
        if (problem) refuse(problem);
        return { ok: true, result: await handlers[name](input ?? {}) };
      } catch (error) {
        if (error instanceof ToolRefusal) {
          return { ok: false, refusal: error.message, ...(error.nextStep !== undefined ? { next_step: error.nextStep } : {}) };
        }
        if (error instanceof AgentPaymentRefusal) return { ok: false, refusal: `The shop's answer could not be used: ${error.message}`, next_step: PURCHASE_ENDED };
        return { ok: false, refusal: `The program could not complete ${name}: ${error?.message ?? String(error)}`, next_step: PURCHASE_ENDED };
      }
    },
  };
}
