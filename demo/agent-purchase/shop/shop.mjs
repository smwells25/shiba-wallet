// "Bark & Mortar", the shop of the mock company "Shiba Supply Co.": a small
// HTTP server (Node's own http module, no framework) that sells made-up items
// for test USDC under either of two protocols, for the phase 31
// demonstration (docs/PERSONAL_AGENT_DEMO.md, sections 4.1, 5 and 6).
//
// It listens on 127.0.0.1 only. Everything it needs from the outside world is
// passed in when it is created: the chain (a JSON-RPC transport), the token,
// the payee, the clock and, for Path 2, the settlement submitter. The checks
// pass stand-ins for all of them.
//
// All protocol rules live in the engine's modules (personal-agent.ts and
// x402-exact.ts under packages/chains-evm/src/agent-payments/). The shop
// writes its offers with them and verifies every approval and payment with
// their `verify`, always against its OWN record of the order, never against
// anything the agent sends back. What the shop adds is its own business: the
// orders and their life, accepting a transaction or an authorisation once
// only, the order of the steps, the time limits, the trial run and the
// submission of the settlement, and its receipts.
//
// The HTTP interface (the shop's own design; neither protocol prescribes
// these paths):
//
//   GET  /                     the presenter's page (HTML)
//   GET  /catalogue            the catalogue (JSON)
//   POST /orders               start an order: { item_id, quantity, path } and nothing else.
//                              Answers as the chosen protocol asks: Path 1 with HTTP 403
//                              approval_required and the operation; Path 2 with HTTP 402
//                              and the PAYMENT-REQUIRED header.
//   POST /orders/<id>          the order's own request, repeated with what the protocol asks for:
//                              Path 1: the Poppy-Approval header, then later the JSON body
//                              { "transaction": "0x…" }; Path 2: the PAYMENT-SIGNATURE header.
//                              Repeated with nothing, it answers with the order's offer again.
//   GET  /orders               every order (JSON)
//   GET  /orders/<id>          one order (JSON)
//   GET  /orders/<id>/receipt  the order's receipt, once it is paid (JSON)
//
// Path 2's settlement is believed from the chain only: the receipt of the
// transaction the shop's own submitter sent must show success, the token's
// Transfer of exactly the amount from the payer to the payee, and the token
// must report the authorisation as used (the engine's
// verifyX402SettlementReceipt).
//
// A refusal is a JSON body { error, order_id?, state?, reason } whose reason
// is one plain sentence. The status codes of refusals are the shop's own
// choice: 400 a malformed request, 404 an unknown order or item, 409 a step
// out of order, 410 an expired order, 422 an approval or payment that does
// not hold, 413 a body over 64 KiB, 502 a settlement the network did not
// confirm in time.

import http from 'node:http';
import {
  ERC3009_AUTHORIZATION_STATE_SELECTOR,
  PERSONAL_AGENT_APPROVAL_REQUIRED_ERROR,
  PERSONAL_AGENT_APPROVAL_REQUIRED_STATUS,
  PERSONAL_AGENT_PROTOCOL_ID,
  POPPY_APPROVAL_HEADER,
  X402_EXACT_PROTOCOL_ID,
  X402_PAYMENT_REQUIRED_HEADER,
  X402_PAYMENT_REQUIRED_STATUS,
  X402_PAYMENT_RESPONSE_HEADER,
  X402_PAYMENT_SIGNATURE_HEADER,
  X402_VERSION,
  createAgentPaymentRegistry,
  createPersonalAgentProtocol,
  createX402ExactProtocol,
  decodeAbiString,
  decodeAuthorizationState,
  decodeUint256,
  decodeX402Header,
  domainSeparator,
  encodeX402Header,
  encodeX402SettlementResponse,
  formatRfc3339Utc,
  isExecutionRevertError,
  parsePersonalAgentApprovalRequired,
  parseX402PaymentPayload,
  selector,
  checksum,
  toHex,
  verifyX402SettlementReceipt,
} from '../engine.mjs';
import { CATALOGUE, COMPANY, MAX_QUANTITY, SHOP, TAGLINE, findItem, formatUnits } from './catalogue.mjs';
import { PRESENTER_PAGE_CSP, renderPresenterPage } from './presenter-page.mjs';

/** The only address the shop ever listens on. */
export const SHOP_HOST = '127.0.0.1';

/** Path number (what the agent's tools and the order request use) to the engine module's id. */
export const PATHS = Object.freeze({ 1: PERSONAL_AGENT_PROTOCOL_ID, 2: X402_EXACT_PROTOCOL_ID });

const PATH_NAMES = { 1: 'Path 1, the Personal Agent Protocol (signed approval, then payment from the account)', 2: 'Path 2, x402 (one signed transfer authorisation, settled by the company)' };
const MAX_BODY_BYTES = 64 * 1024;
const TERMINAL = new Set(['paid', 'receipt issued', 'refused', 'expired']);

class HttpRefusal extends Error {
  constructor(status, reason) {
    super(reason);
    this.status = status;
  }
}

/** Reads the token's facts through the transport. Path 2 depends on its EIP-712 name and version. */
async function readTokenFacts(transport, token, chainId) {
  const read = (signature) => transport('eth_call', [{ to: token, data: toHex(selector(signature)) }, 'latest']);
  const decimals = Number(decodeUint256(await read('decimals()')));
  const facts = { decimals, name: null, version: null, domainSeparatorChecked: false, path2Unavailable: null };
  try {
    facts.name = decodeAbiString(await read('name()'));
    facts.version = decodeAbiString(await read('version()'));
  } catch (error) {
    if (!isExecutionRevertError(error)) throw error;
    facts.path2Unavailable = 'the token does not answer name() and version(), which the signed authorisation depends on';
    return facts;
  }
  // The authorisation is signed over the token's EIP-712 domain. name() and
  // version() are assumed to be that domain's name and version; where the
  // token publishes its domain separator, the assumption is checked.
  try {
    const published = String(await read('DOMAIN_SEPARATOR()')).toLowerCase();
    const expected = toHex(domainSeparator({ name: facts.name, version: facts.version, chainId, verifyingContract: token }));
    if (published !== expected) {
      facts.path2Unavailable = `the token's DOMAIN_SEPARATOR() does not match its name() "${facts.name}" and version() "${facts.version}", so the shop cannot know what the user would sign`;
    } else {
      facts.domainSeparatorChecked = true;
    }
  } catch (error) {
    if (!isExecutionRevertError(error)) throw error;
  }
  return facts;
}

function readJsonBody(text) {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpRefusal(400, 'The request body is not valid JSON.');
  }
}

function plainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Creates the shop. Call `listen()` to start serving.
 *
 * @param {object} options
 * @param {{ chainId: bigint, transport: (method: string, params: unknown[]) => Promise<unknown> }} options.chain
 *   the network the shop reads; only read methods are called on it.
 * @param {string} options.token the token prices are in (the test USDC on Ethereum Sepolia in the real run).
 * @param {string} options.payee the company's account that receives payments.
 * @param {() => number} options.clock the time, in Unix seconds.
 * @param {{ address: string, submit: (call: { to: string, data: string, value: string }) => Promise<string> } | null} [options.settlement]
 *   Path 2's submitter (see stand-ins/settlement.mjs for the shape). Without one, the shop does not offer Path 2.
 *   One with `neverSubmits: true` (no-settlement.mjs) makes the shop refuse every Path 2 order after the trial run,
 *   with the submitter's `notSubmittedSentence`, before anything could be submitted.
 *   When `submit` throws, the error's `settlementOutcome` says what happened (settlement-submitter.mjs,
 *   SettlementError): "unknown" with a `transactionHash` makes the shop look for that transaction as if it had been
 *   accepted; anything else refuses the order with the error's sentence. The shop never calls `submit` twice for one
 *   order.
 * @param {number} [options.orderLifetimeSeconds] how long an order stays open (default ten minutes).
 * @param {number} [options.x402MaxTimeoutSeconds] Path 2's maxTimeoutSeconds (default two minutes).
 * @param {{ attempts: number, intervalMs: number, sleep?: (ms: number) => Promise<void> }} [options.receiptWait]
 *   how long to wait for a submitted settlement to be included.
 * @param {(event: { order: string, text: string }) => void} [options.onEvent] told of every step of every order.
 */
export async function createShop({
  chain,
  token,
  payee,
  clock,
  settlement = null,
  catalogue = CATALOGUE,
  orderLifetimeSeconds = 600,
  x402MaxTimeoutSeconds = 120,
  receiptWait = { attempts: 30, intervalMs: 2000 },
  onEvent = () => {},
}) {
  if (!chain || typeof chain.transport !== 'function' || typeof chain.chainId !== 'bigint') {
    throw new Error('The shop needs a chain: { chainId (a bigint), transport }.');
  }
  if (typeof clock !== 'function') throw new Error('The shop needs a clock.');
  token = checksum(token);
  payee = checksum(payee);
  const { transport, chainId } = chain;
  const network = `eip155:${chainId}`;
  const registry = createAgentPaymentRegistry([
    createPersonalAgentProtocol({ chainId }),
    createX402ExactProtocol({ chainId }),
  ]);
  const facts = await readTokenFacts(transport, token, chainId);
  const path2Unavailable = settlement
    ? facts.path2Unavailable
    : 'the shop has no settlement submitter, so it cannot submit the transfer the user would authorise';
  const sleep = receiptWait.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  /** @type {Map<string, any>} */
  const orders = new Map();
  /** Transaction hashes accepted as payment (lower case) -> order id. */
  const acceptedTransactions = new Map();
  /** x402 authorisations accepted ("from:nonce", lower case) -> order id. */
  const usedAuthorizations = new Map();
  let orderCount = 0;
  let baseUrl = null;

  const money = (amount) => `${formatUnits(amount, facts.decimals)} test USDC`;

  function event(order, text) {
    order.history.push({ at: clock(), text });
    onEvent({ order: order.id, text });
  }

  function refreshExpiry(order) {
    if ((order.state === 'offered' || order.state === 'approved') && clock() > order.expiresAt) {
      order.state = 'expired';
      order.reason = `The order expired at ${formatRfc3339Utc(order.expiresAt)} before the shop accepted a payment.`;
      event(order, order.reason);
    }
  }

  function refuseOrder(order, reason) {
    order.state = 'refused';
    order.reason = reason;
    event(order, `Refused: ${reason}`);
    return new HttpRefusal(422, reason);
  }

  function makeReceipt(order) {
    return {
      receipt_id: `rcpt_${order.id}`,
      company: COMPANY,
      shop: SHOP,
      order_id: order.id,
      item: order.item.name,
      quantity: order.quantity,
      amount: order.amount.toString(),
      amount_text: money(order.amount),
      token,
      chain: network,
      payee,
      payer: order.account,
      transaction: order.transaction,
      path: order.path,
      protocol: registry.require(order.protocolId).label,
      paid_at: formatRfc3339Utc(order.paidAt),
      note: 'A demonstration on a test network. Nothing real was sold and nothing will be delivered.',
    };
  }

  function orderView(order) {
    refreshExpiry(order);
    return {
      order_id: order.id,
      path: order.path,
      protocol: order.protocolId,
      item_id: order.item.id,
      item: order.item.name,
      quantity: order.quantity,
      amount: order.amount.toString(),
      amount_text: money(order.amount),
      state: order.state,
      reason: order.reason,
      account: order.account,
      transaction: order.transaction,
      created_at: formatRfc3339Utc(order.createdAt),
      expires_at: formatRfc3339Utc(order.expiresAt),
      history: order.history.map((h) => ({ at: formatRfc3339Utc(h.at), text: h.text })),
    };
  }

  // -------------------------------------------------------------------------
  // Offers, written with the engine's modules' own shapes
  // -------------------------------------------------------------------------

  function personalAgentOffer(order) {
    const body = {
      error: PERSONAL_AGENT_APPROVAL_REQUIRED_ERROR,
      operation: {
        operation_id: order.id,
        revision: 'r1',
        summary: `Buy ${order.quantity} x ${order.item.name} from ${SHOP} for ${money(order.amount)}.`,
        terms: {
          company: COMPANY,
          shop: SHOP,
          item: order.item.name,
          quantity: order.quantity,
          payment: { chain: network, token, amount: order.amount.toString(), payee },
          approval_signature: 'required',
        },
        expires_at: formatRfc3339Utc(order.expiresAt),
      },
    };
    // The shop's own offer must read back through the module, or it is not offered at all.
    parsePersonalAgentApprovalRequired(body, chainId);
    return { status: PERSONAL_AGENT_APPROVAL_REQUIRED_STATUS, headers: {}, body };
  }

  function x402Offer(order) {
    const paymentRequired = {
      x402Version: X402_VERSION,
      error: `${X402_PAYMENT_SIGNATURE_HEADER} header is required`,
      resource: {
        url: `${baseUrl}/orders/${order.id}`,
        description: `${order.quantity} x ${order.item.name} from ${SHOP}`,
        mimeType: 'application/json',
      },
      accepts: [
        {
          scheme: 'exact',
          network,
          amount: order.amount.toString(),
          asset: token,
          payTo: payee,
          maxTimeoutSeconds: x402MaxTimeoutSeconds,
          extra: { name: facts.name, version: facts.version },
        },
      ],
    };
    return {
      status: X402_PAYMENT_REQUIRED_STATUS,
      headers: { [X402_PAYMENT_REQUIRED_HEADER]: encodeX402Header(paymentRequired) },
      body: {
        order_id: order.id,
        state: 'offered',
        message: `Payment of ${money(order.amount)} is required; repeat this request with a ${X402_PAYMENT_SIGNATURE_HEADER} header.`,
      },
    };
  }

  function startOrder(input) {
    if (!plainObject(input)) throw new HttpRefusal(400, 'Start an order with a JSON object: { "item_id", "quantity", "path" }.');
    const extra = Object.keys(input).filter((k) => !['item_id', 'quantity', 'path'].includes(k));
    if (extra.length > 0) {
      throw new HttpRefusal(
        400,
        `The shop takes only item_id, quantity and path when an order is started; it does not take ${extra.map((k) => `"${k}"`).join(', ')}. The shop sets the price, the token and the payee itself.`,
      );
    }
    const item = typeof input.item_id === 'string' ? findItem(input.item_id, catalogue) : undefined;
    if (!item) throw new HttpRefusal(404, `There is no item ${JSON.stringify(input.item_id ?? null)} in the catalogue.`);
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_QUANTITY) {
      throw new HttpRefusal(400, `The quantity must be a whole number from 1 to ${MAX_QUANTITY}.`);
    }
    if (input.path !== 1 && input.path !== 2) {
      throw new HttpRefusal(400, 'The path must be 1 (the Personal Agent Protocol) or 2 (x402).');
    }
    if (input.path === 2 && path2Unavailable) throw new HttpRefusal(409, `Path 2 (x402) is not available at this shop: ${path2Unavailable}.`);
    orderCount += 1;
    const now = clock();
    const order = {
      id: `ord_${String(orderCount).padStart(4, '0')}`,
      path: input.path,
      protocolId: PATHS[input.path],
      item,
      quantity: input.quantity,
      amount: item.price * BigInt(input.quantity),
      createdAt: now,
      expiresAt: now + orderLifetimeSeconds,
      state: 'offered',
      reason: null,
      account: null,
      approvalBlock: null,
      transaction: null,
      paidAt: null,
      receipt: null,
      busy: false,
      history: [],
    };
    order.offer = input.path === 1 ? personalAgentOffer(order) : x402Offer(order);
    orders.set(order.id, order);
    event(
      order,
      `Offered ${order.quantity} x ${item.name} for ${money(order.amount)} by ${PATH_NAMES[order.path]}; open until ${formatRfc3339Utc(order.expiresAt)}.`,
    );
    return order;
  }

  // -------------------------------------------------------------------------
  // Path 1: the approval, then the payment the account sent itself
  // -------------------------------------------------------------------------

  async function acceptApproval(order, headerValue) {
    if (order.state !== 'offered') {
      throw new HttpRefusal(409, `Order ${order.id} is already ${order.state}; an approval is accepted once.`);
    }
    const module = registry.require(order.protocolId);
    const verification = await module.verify(
      order.offer,
      { kind: 'headers', headers: { [POPPY_APPROVAL_HEADER]: headerValue } },
      { transport, now: clock() },
    );
    if (!verification.valid) throw refuseOrder(order, verification.reason);
    // "After the approval" is established by block number: the newest block
    // the shop's node reports now. A payment must be included in a later block.
    order.approvalBlock = BigInt(await transport('eth_blockNumber', []));
    order.account = verification.payer;
    order.state = 'approved';
    event(order, `Approved by the account ${order.account}. ${verification.detail} The shop now accepts one payment of ${money(order.amount)} from that account, included after block ${order.approvalBlock}.`);
    return {
      status: 200,
      body: {
        order_id: order.id,
        state: order.state,
        account: order.account,
        message: `Approved. Pay ${money(order.amount)} from ${order.account} to ${payee}, then hand in the transaction.`,
      },
    };
  }

  async function acceptPayment(order, body) {
    if (order.state === 'offered') {
      throw new HttpRefusal(409, `Order ${order.id} has no approval yet; hand in the approval before the payment.`);
    }
    if (order.state !== 'approved') throw new HttpRefusal(409, `Order ${order.id} is ${order.state}; it takes no payment.`);
    if (!plainObject(body) || Object.keys(body).length !== 1 || typeof body.transaction !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(body.transaction)) {
      throw new HttpRefusal(400, 'Hand in a payment as the JSON body { "transaction": "0x…" } with a 32-byte transaction hash and nothing else.');
    }
    const hash = body.transaction.toLowerCase();
    const earlier = acceptedTransactions.get(hash);
    if (earlier) {
      throw refuseOrder(order, `Transaction ${hash} was already accepted as the payment for order ${earlier}; a transaction pays for one order only.`);
    }
    const raw = await transport('eth_getTransactionReceipt', [hash]);
    if (raw === null || raw === undefined) {
      throw new HttpRefusal(409, `The shop cannot find transaction ${hash} on the network yet; hand it in again once it is included.`);
    }
    if (raw.status !== '0x1' && raw.status !== '0x0') throw refuseOrder(order, `The receipt of transaction ${hash} has no readable status.`);
    const included = BigInt(raw.blockNumber);
    if (included <= order.approvalBlock) {
      throw refuseOrder(
        order,
        `Transaction ${hash} was included in block ${included}, which is not after the approval (the newest block when the order was approved was ${order.approvalBlock}).`,
      );
    }
    const receipt = {
      transactionHash: raw.transactionHash,
      status: raw.status === '0x1' ? 'success' : 'reverted',
      logs: (raw.logs ?? []).map(({ address, topics, data }) => ({ address, topics, data })),
    };
    const module = registry.require(order.protocolId);
    const verification = await module.verify(
      order.offer,
      { kind: 'receipt', payer: order.account, receipt },
      { transport, now: clock(), expectedPayer: order.account },
    );
    if (!verification.valid) throw refuseOrder(order, verification.reason);
    acceptedTransactions.set(hash, order.id);
    order.transaction = hash;
    order.paidAt = clock();
    order.state = 'paid';
    order.receipt = makeReceipt(order);
    event(order, `Paid by transaction ${hash}, included in block ${included}. Receipt ${order.receipt.receipt_id} is ready.`);
    return {
      status: 200,
      body: { order_id: order.id, state: order.state, transaction: hash, receipt_url: `/orders/${order.id}/receipt` },
    };
  }

  // -------------------------------------------------------------------------
  // Path 2: the signed authorisation, verified, tried, submitted and confirmed
  // -------------------------------------------------------------------------

  async function waitForReceipt(hash) {
    for (let attempt = 0; attempt < receiptWait.attempts; attempt += 1) {
      const raw = await transport('eth_getTransactionReceipt', [hash]);
      if (raw) return raw;
      await sleep(receiptWait.intervalMs);
    }
    return null;
  }

  /**
   * Believes the settlement from the chain only (the engine's
   * verifyX402SettlementReceipt): the receipt of the transaction the shop's
   * own submitter sent must show success, a call to the token from the
   * submitter, the token's Transfer of exactly the amount from the buyer to
   * the payee, and the token must report the authorisation as used.
   */
  async function finishSettlement(order, raw) {
    if (raw.status !== '0x1' && raw.status !== '0x0') {
      throw refuseOrder(order, `The receipt of the settlement transaction ${order.transaction} has no readable status.`);
    }
    if (raw.status !== '0x1') {
      throw refuseOrder(order, `The settlement transaction ${order.transaction} reverted; no payment was taken.`);
    }
    const check = await verifyX402SettlementReceipt(
      { call: order.settlementCall, sender: settlement.address, payer: order.account, payee, amount: order.amount },
      {
        transactionHash: raw.transactionHash,
        status: 'success',
        from: raw.from,
        to: raw.to ?? null,
        logs: (raw.logs ?? []).map(({ address, topics, data }) => ({ address, topics, data })),
      },
      { transport },
    );
    if (!check.valid) {
      throw refuseOrder(order, `The settlement transaction ${order.transaction} did not pay ${money(order.amount)} from the buyer to the company as the shop requires: ${check.reason}`);
    }
    order.paidAt = clock();
    order.state = 'paid';
    order.receipt = makeReceipt(order);
    event(order, `Paid: the settlement ${order.transaction} was included in block ${BigInt(raw.blockNumber)}. Receipt ${order.receipt.receipt_id} is ready.`);
  }

  /**
   * Which kind of payer the engine verified, in words, from its payerKind
   * (phase 32, slice p32-3b). The engine decides it by the code at the
   * payer's address, read from the shop's own node, whatever the agent
   * believed about the connection.
   */
  function payerKindWords(kind) {
    if (kind === 'regular-account') return 'verified as a regular account (no contract code at the address; the signature recovers to it)';
    if (kind === 'smart-account') return "verified as a smart account (contract code at the address; its ERC-1271 check accepts the signature)";
    return 'verified (the engine did not say which kind of payer)';
  }

  async function acceptAuthorization(order, headerValue) {
    if (order.state !== 'offered') throw new HttpRefusal(409, `Order ${order.id} is ${order.state}; it takes no payment.`);
    // The shop's own record first: an authorisation is accepted once, whatever the token says.
    let key = null;
    try {
      const payload = parseX402PaymentPayload(decodeX402Header(headerValue, X402_PAYMENT_SIGNATURE_HEADER));
      key = `${payload.payload.authorization.from}:${payload.payload.authorization.nonce}`.toLowerCase();
    } catch {
      // Unreadable: the module's verify below says why.
    }
    if (key && usedAuthorizations.has(key)) {
      throw refuseOrder(order, `This transfer authorisation was already used for order ${usedAuthorizations.get(key)}; each one is accepted once.`);
    }
    const module = registry.require(order.protocolId);
    const verification = await module.verify(
      order.offer,
      { kind: 'headers', headers: { [X402_PAYMENT_SIGNATURE_HEADER]: headerValue } },
      { transport, now: clock() },
    );
    if (!verification.valid) throw refuseOrder(order, verification.reason);
    const { settlement: plan } = verification;
    if (!plan) throw refuseOrder(order, 'The verified authorisation came without a settlement to submit.');
    const call = { to: plan.call.to, data: toHex(plan.call.data), value: '0x' + plan.call.value.toString(16) };
    // A trial run of the settlement (eth_call) before anything is submitted.
    try {
      await transport('eth_call', [{ from: settlement.address, ...call }, 'latest']);
    } catch (error) {
      if (!isExecutionRevertError(error)) throw error;
      throw refuseOrder(order, `The transfer would fail if submitted: the token refused it in a trial run (${error.message}).`);
    }
    // The module's last-moment reads. The only kind it asks for today is the
    // ERC-3009 nonce state; any other kind is refused rather than guessed at.
    for (const check of plan.checks) {
      if (toHex(check.data.slice(0, 4)) !== ERC3009_AUTHORIZATION_STATE_SELECTOR) {
        throw refuseOrder(order, `The settlement asks for a check the shop does not know how to read: ${check.description}`);
      }
      const used = decodeAuthorizationState(await transport('eth_call', [{ to: check.to, data: toHex(check.data) }, 'latest']));
      if (used) throw refuseOrder(order, 'The token says this authorisation has already been used or cancelled.');
    }
    // A run that must not settle (slice 6c with the real wallet; see
    // no-settlement.mjs) stops here, before anything could be submitted.
    if (settlement.neverSubmits === true) {
      throw refuseOrder(order, `Authorisation from ${verification.payer} ${payerKindWords(verification.payerKind)}: ${verification.detail} The trial run passed. ${settlement.notSubmittedSentence}`);
    }
    usedAuthorizations.set(key, order.id);
    order.account = verification.payer;
    order.settlementCall = plan.call;
    order.state = 'settling';
    event(order, `Authorisation from ${order.account} ${payerKindWords(verification.payerKind)}: ${verification.detail} The trial run passed; submitting the transfer.`);
    // The one call to the submitter for this order. Whatever it answers,
    // the shop never calls it again for this order.
    let outcomeUnknown = false;
    try {
      order.transaction = String(await settlement.submit(call)).toLowerCase();
      event(order, `Submitted the settlement as transaction ${order.transaction}; waiting for it to be included.`);
    } catch (error) {
      const hash = typeof error?.transactionHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(error.transactionHash) ? error.transactionHash.toLowerCase() : null;
      if (error?.settlementOutcome === 'unknown' && hash) {
        // Signed and handed to the node, but no usable answer came back (or an
        // error answer, after which the node reported having the transaction or
        // could not be asked): the transaction may be on its way. The shop
        // looks for it by its hash, exactly as for an accepted one, and nothing
        // is sent again.
        outcomeUnknown = true;
        order.transaction = hash;
        event(order, error.message);
      } else if (typeof error?.settlementOutcome === 'string') {
        throw refuseOrder(order, error.message);
      } else {
        throw refuseOrder(order, `The settlement submitter failed without saying whether it sent anything (${error?.message ?? String(error)}); the shop does not try again.`);
      }
    }
    const raw = await waitForReceipt(order.transaction);
    if (!raw) {
      const waited = Math.round((receiptWait.attempts * receiptWait.intervalMs) / 1000);
      throw new HttpRefusal(
        502,
        outcomeUnknown
          ? `The settlement transaction ${order.transaction} was signed and handed to the node, but the node's answer did not show whether it was received, and the shop did not find the transaction while it waited (about ${waited} seconds). ` +
              'It may still be included, or it may never have reached the network; nothing will be sent again. The order stays open and is paid if the transaction is included and settles it.'
          : `The settlement ${order.transaction} was submitted but not included while the shop waited; the order stays open until it is.`,
      );
    }
    await finishSettlement(order, raw);
    order.state = 'receipt issued';
    event(order, `Receipt ${order.receipt.receipt_id} handed to the buyer with the ${X402_PAYMENT_RESPONSE_HEADER} header.`);
    return {
      status: 200,
      headers: {
        [X402_PAYMENT_RESPONSE_HEADER]: encodeX402SettlementResponse({
          success: true,
          transaction: order.transaction,
          network,
          payer: order.account,
          amount: order.amount.toString(),
        }),
      },
      body: { order_id: order.id, state: order.state, receipt: order.receipt },
    };
  }

  async function refreshSettling(order) {
    if (order.state !== 'settling' || order.busy) return;
    const raw = await transport('eth_getTransactionReceipt', [order.transaction]);
    if (!raw) return;
    try {
      await finishSettlement(order, raw);
    } catch (error) {
      if (!(error instanceof HttpRefusal)) throw error;
    }
  }

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  function offerAnswer(order) {
    return { status: order.offer.status, headers: order.offer.headers, body: order.offer.body };
  }

  async function handOrder(order, headers, bodyText) {
    refreshExpiry(order);
    if (order.state === 'expired') throw new HttpRefusal(410, order.reason);
    if (order.busy) throw new HttpRefusal(409, `The shop is still handling an earlier request for order ${order.id}.`);
    if (TERMINAL.has(order.state) || order.state === 'settling') {
      throw new HttpRefusal(409, `Order ${order.id} is ${order.state}; nothing more can be handed in for it.`);
    }
    const body = readJsonBody(bodyText);
    order.busy = true;
    try {
      if (order.path === 1) {
        const approval = headers[POPPY_APPROVAL_HEADER.toLowerCase()];
        if (approval !== undefined && body !== undefined) {
          throw new HttpRefusal(400, 'Hand in one thing at a time: an approval or a payment, not both.');
        }
        if (approval !== undefined) return await acceptApproval(order, approval);
        if (body !== undefined) return await acceptPayment(order, body);
        if (headers[X402_PAYMENT_SIGNATURE_HEADER.toLowerCase()] !== undefined) {
          throw new HttpRefusal(409, `Order ${order.id} was started on Path 1; it takes a Poppy-Approval, not an x402 payment.`);
        }
        return order.state === 'offered'
          ? offerAnswer(order)
          : { status: 200, body: { order_id: order.id, state: order.state, message: 'Approved; waiting for the payment.' } };
      }
      const signature = headers[X402_PAYMENT_SIGNATURE_HEADER.toLowerCase()];
      if (signature !== undefined) {
        if (body !== undefined) throw new HttpRefusal(400, `A ${X402_PAYMENT_SIGNATURE_HEADER} request carries no body.`);
        return await acceptAuthorization(order, signature);
      }
      if (headers[POPPY_APPROVAL_HEADER.toLowerCase()] !== undefined || body !== undefined) {
        throw new HttpRefusal(409, `Order ${order.id} was started on Path 2; it takes only a ${X402_PAYMENT_SIGNATURE_HEADER} header.`);
      }
      return offerAnswer(order);
    } finally {
      order.busy = false;
    }
  }

  function catalogueView() {
    return {
      company: COMPANY,
      shop: SHOP,
      tagline: TAGLINE,
      notice: 'A demonstration on a test network. Nothing real is sold.',
      currency: { symbol: 'test USDC', decimals: facts.decimals, token, chain: network },
      payee,
      max_quantity: MAX_QUANTITY,
      paths: [
        { path: 1, protocol: PERSONAL_AGENT_PROTOCOL_ID, label: registry.require(PERSONAL_AGENT_PROTOCOL_ID).label, available: true },
        {
          path: 2,
          protocol: X402_EXACT_PROTOCOL_ID,
          label: registry.require(X402_EXACT_PROTOCOL_ID).label,
          available: !path2Unavailable,
          ...(path2Unavailable ? { unavailable_because: path2Unavailable } : {}),
        },
      ],
      items: catalogue.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        price: item.price.toString(),
        price_text: money(item.price),
      })),
    };
  }

  function presenterPage() {
    const time = (seconds) => formatRfc3339Utc(seconds).slice(11, 19);
    return renderPresenterPage({
      company: COMPANY,
      shop: SHOP,
      tagline: TAGLINE,
      chainLabel: chainId === 11155111n ? 'Ethereum Sepolia' : network,
      symbol: 'test USDC',
      items: catalogue.map((item) => ({ ...item, priceText: formatUnits(item.price, facts.decimals) })),
      orders: [...orders.values()].map((order) => {
        refreshExpiry(order);
        return {
          id: order.id,
          pathLabel: PATH_NAMES[order.path],
          itemText: `${order.quantity} x ${order.item.name}`,
          totalText: formatUnits(order.amount, facts.decimals),
          state: order.state,
          reason: order.reason,
          account: order.account,
          transaction: order.transaction,
          history: order.history.map((h) => ({ time: time(h.at), text: h.text })),
        };
      }),
    });
  }

  async function route(req, bodyText) {
    const url = new URL(req.url, 'http://shop.invalid');
    const parts = url.pathname.split('/').filter(Boolean);
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers[name.toLowerCase()] = value;
    const method = req.method;
    const only = (allowed) => {
      if (method !== allowed) throw new HttpRefusal(405, `Use ${allowed} here.`);
    };
    if (parts.length === 0) {
      only('GET');
      return { status: 200, html: presenterPage() };
    }
    if (parts[0] === 'catalogue' && parts.length === 1) {
      only('GET');
      return { status: 200, body: catalogueView() };
    }
    if (parts[0] === 'orders') {
      if (parts.length === 1) {
        if (method === 'GET') return { status: 200, body: { orders: [...orders.values()].map(orderView) } };
        only('POST');
        const order = startOrder(readJsonBody(bodyText));
        return offerAnswer(order);
      }
      const order = orders.get(parts[1]);
      if (!order) throw new HttpRefusal(404, `There is no order ${JSON.stringify(parts[1])}.`);
      if (parts.length === 2) {
        if (method === 'GET') {
          await refreshSettling(order);
          return { status: 200, body: orderView(order) };
        }
        only('POST');
        return handOrder(order, headers, bodyText);
      }
      if (parts.length === 3 && parts[2] === 'receipt') {
        only('GET');
        await refreshSettling(order);
        refreshExpiry(order);
        if (!order.receipt) throw new HttpRefusal(404, `Order ${order.id} has no receipt: it is ${order.state}.`);
        if (order.state === 'paid') {
          order.state = 'receipt issued';
          event(order, `Receipt ${order.receipt.receipt_id} handed to the buyer.`);
        }
        return { status: 200, body: { order_id: order.id, state: order.state, receipt: order.receipt } };
      }
    }
    throw new HttpRefusal(404, 'There is nothing at this address.');
  }

  function send(res, answer) {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(answer.headers ?? {}) };
    if (answer.html !== undefined) {
      res.writeHead(answer.status, { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PRESENTER_PAGE_CSP });
      res.end(answer.html);
      return;
    }
    res.writeHead(answer.status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(answer.body ?? {}));
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) tooBig = true;
      else chunks.push(chunk);
    });
    req.on('end', async () => {
      try {
        if (tooBig) throw new HttpRefusal(413, 'The request body is larger than 64 KiB.');
        send(res, await route(req, Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        if (error instanceof HttpRefusal) {
          const orderId = new URL(req.url, 'http://shop.invalid').pathname.split('/').filter(Boolean)[1];
          const order = orderId ? orders.get(orderId) : undefined;
          send(res, {
            status: error.status,
            body: { error: 'refused', ...(order ? { order_id: order.id, state: order.state } : {}), reason: error.message },
          });
        } else {
          onEvent({ order: null, text: `Internal error: ${error?.message ?? error}` });
          send(res, { status: 500, body: { error: 'internal', reason: 'The shop met an error it did not expect; see its log.' } });
        }
      }
    });
  });

  return {
    company: COMPANY,
    shop: SHOP,
    token,
    payee,
    tokenFacts: facts,
    path2Unavailable,
    /** Starts serving on 127.0.0.1 only. Port 0 (the default) picks a free port. */
    async listen(port = 0) {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen({ port, host: SHOP_HOST }, resolve);
      });
      const address = server.address();
      baseUrl = `http://${SHOP_HOST}:${address.port}`;
      return { url: baseUrl, address };
    },
    address: () => server.address(),
    get url() {
      return baseUrl;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
    /** A JSON view of every order (for the command line and the checks). */
    orders: () => [...orders.values()].map(orderView),
  };
}
