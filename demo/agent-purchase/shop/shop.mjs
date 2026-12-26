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
//                              Path 1 follows version 3 of the Personal Agent Protocol's
//                              Operations extension (phase 32, slice p32-6c): the request must
//                              declare the extension (Poppy-Extensions: "operations";v="3"), or
//                              it is refused with HTTP 403 extension_required and no operation;
//                              and the approval is taken on the SAME request repeated, with the
//                              same body and the approval in the Poppy-Approval header
//                              (approvalRequest below says how it is matched and answered).
//   POST /orders/<id>          the order's next step: Path 1, after its approval, the JSON body
//                              { "transaction": "0x…" }; Path 2 the PAYMENT-SIGNATURE header
//                              (repeated with nothing, a Path 2 order answers with its offer
//                              again). An approval sent here is refused, and the order stays
//                              as it was.
//   GET  /orders               every order (JSON)
//   GET  /orders/<id>          one order (JSON)
//   GET  /orders/<id>/receipt  the order's receipt, once it is paid (JSON)
//
// Path 2's settlement is believed from the chain only: the receipt of the
// transaction the shop's own submitter sent must show success, the token's
// Transfer of exactly the amount from the payer to the payee, and the token
// must report the authorisation as used (the engine's
// verifyX402SettlementReceipt). That last read is made as of the block that
// included the transaction, never at 'latest' (phase 33, slice p33-22c; see
// checkSettlementAtItsBlock below): a load-balanced node can serve the
// receipt from one server and 'latest' from another that is a block behind.
//
// A refusal is a JSON body { error, order_id?, state?, reason } whose reason
// is one plain sentence. The status codes of refusals are the shop's own
// choice: 400 a malformed request, 404 an unknown order or item, 409 a step
// out of order, 410 an expired order, 422 an approval or payment that does
// not hold, 413 a body over 64 KiB, 502 a settlement the network did not
// confirm in time (also one included in a block whose token state the node
// could not serve yet; the order stays open). Three answers on Path 1 are the Operations extension's own,
// not the shop's: 403 extension_required (a request that does not declare the
// extension), 403 approval_required with an operation (also the answer to an
// approval that does not match the request it came with), and 503 with
// Retry-After (an approval of an order whose approval is still being checked).

import http from 'node:http';
import {
  AgentPaymentRefusal,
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
  decodeX402SettlementCall,
  domainSeparator,
  encodeX402Header,
  encodeX402SettlementResponse,
  formatRfc3339Utc,
  isExecutionRevertError,
  parsePersonalAgentApprovalRequired,
  parseSfDictionary,
  parseX402PaymentPayload,
  selector,
  checksum,
  toHex,
  verifyX402SettlementReceipt,
} from '../engine.mjs';
import { CATALOGUE, COMPANY, MAX_QUANTITY, SHOP, TAGLINE, findItem, formatUnits } from './catalogue.mjs';
import { OPERATIONS_EXTENSION, OPERATIONS_VERSION, POPPY_EXTENSIONS_HEADER, declaresOperations } from './poppy-extensions.mjs';
import { PRESENTER_PAGE_CSP, renderPresenterPage } from './presenter-page.mjs';

/** The only address the shop ever listens on. */
export const SHOP_HOST = '127.0.0.1';

/** Path number (what the agent's tools and the order request use) to the engine module's id. */
export const PATHS = Object.freeze({ 1: PERSONAL_AGENT_PROTOCOL_ID, 2: X402_EXACT_PROTOCOL_ID });

const PATH_NAMES = { 1: 'Path 1, the Personal Agent Protocol (signed approval, then payment from the account)', 2: 'Path 2, x402 (one signed transfer authorisation, settled by the company)' };
const MAX_BODY_BYTES = 64 * 1024;
const TERMINAL = new Set(['paid', 'receipt issued', 'refused', 'expired']);

class HttpRefusal extends Error {
  /**
   * @param {number} status
   * @param {string} reason one plain sentence
   * @param {{ order?: object, headers?: Record<string, string> }} [options] the order the refusal is about, when the
   *   request's address does not name it (an approval at POST /orders), and headers to send with it
   */
  constructor(status, reason, { order = null, headers = {} } = {}) {
    super(reason);
    this.status = status;
    this.order = order;
    this.headers = headers;
  }
}

/**
 * How long the shop tries to read the token's state as of the block that
 * included a settlement, when the node cannot serve that block yet (phase 33,
 * slice p33-22c): sixteen attempts, two seconds apart, so about 30 seconds.
 * Ethereum Sepolia has 12-second slots, at most one block in each
 * (app/src/config/endpoint-probe.ts), so a server behind a load-balanced address
 * that is one or two blocks behind the one that answered the receipt
 * normally catches up within this time; it is also the bound the
 * app uses for the same kind of read (app/src/wallet/recovery.ts,
 * readAtInclusionBlock, 30 seconds). When the read still cannot be made, the
 * order is not refused: it stays "settling", as for a settlement whose
 * outcome is unknown, and the read is made again each time the order is
 * looked at.
 */
export const STATE_READ_WAIT = Object.freeze({ attempts: 16, intervalMs: 2000 });

/** The one revision each order's operation has: the shop never changes an order's terms (it starts a new order). */
const REVISION = 'r1';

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
 * @param {{ attempts: number, intervalMs: number, sleep?: (ms: number) => Promise<void> }} [options.stateReadWait]
 *   how often, and how far apart, the shop tries to read the token's state as of the block that included a
 *   settlement while handing in the authorisation (STATE_READ_WAIT by default; the checks pass a sleep that does not
 *   wait). A later look at the order (a GET, lookForSettlement) tries once.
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
  stateReadWait = STATE_READ_WAIT,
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
  const stateReadSleep = stateReadWait.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  if (!Number.isInteger(stateReadWait.attempts) || stateReadWait.attempts < 1) throw new Error('The shop\'s stateReadWait needs at least one attempt.');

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
    return new HttpRefusal(422, reason, { order });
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
        revision: REVISION,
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

  /** Reads the body of POST /orders strictly: { item_id, quantity, path } and nothing else. */
  function readOrderRequest(input) {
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
    return { item, quantity: input.quantity, path: input.path };
  }

  /** Starts an order for a request readOrderRequest has read. `why`, when given, is added to its first event. */
  function startOrder(request, why = null) {
    orderCount += 1;
    const now = clock();
    const { item } = request;
    const order = {
      id: `ord_${String(orderCount).padStart(4, '0')}`,
      path: request.path,
      protocolId: PATHS[request.path],
      revision: REVISION,
      item,
      quantity: request.quantity,
      amount: item.price * BigInt(request.quantity),
      createdAt: now,
      expiresAt: now + orderLifetimeSeconds,
      state: 'offered',
      reason: null,
      account: null,
      approvalBlock: null,
      approvalAnswer: null,
      transaction: null,
      settledBlock: null,
      includedBlock: null,
      unconfirmed: null,
      paidAt: null,
      receipt: null,
      busy: false,
      history: [],
    };
    order.offer = request.path === 1 ? personalAgentOffer(order) : x402Offer(order);
    orders.set(order.id, order);
    event(
      order,
      `Offered ${order.quantity} x ${item.name} for ${money(order.amount)} by ${PATH_NAMES[order.path]}; open until ${formatRfc3339Utc(order.expiresAt)}.${why ? ` ${why}` : ''}`,
    );
    return order;
  }

  // -------------------------------------------------------------------------
  // Path 1: the approval, then the payment the account sent itself
  // -------------------------------------------------------------------------

  async function acceptApproval(order, headerValue) {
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
    // Kept, because a repeat of the same approval gets this answer again (Operations 7).
    order.approvalAnswer = {
      status: 200,
      body: {
        order_id: order.id,
        state: order.state,
        account: order.account,
        message: `Approved. Pay ${money(order.amount)} from ${order.account} to ${payee}, then hand in the transaction at /orders/${order.id}.`,
      },
    };
    return order.approvalAnswer;
  }

  async function acceptPayment(order, body) {
    if (order.state === 'offered') {
      throw new HttpRefusal(409, `Order ${order.id} has no approval yet; hand in the approval before the payment, by repeating POST /orders with it.`);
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

  /** Whether a receipt names the block that included it, as a hex quantity (the state read is made as of that block). */
  function namesItsBlock(raw) {
    return typeof raw?.blockNumber === 'string' && /^0x[0-9a-fA-F]+$/.test(raw.blockNumber);
  }

  async function waitForReceipt(hash) {
    for (let attempt = 0; attempt < receiptWait.attempts; attempt += 1) {
      const raw = await transport('eth_getTransactionReceipt', [hash]);
      // A receipt that does not name its block is taken as not found yet: the
      // state read below could not be pinned to it.
      if (raw && namesItsBlock(raw)) return raw;
      await sleep(receiptWait.intervalMs);
    }
    return null;
  }

  /**
   * The engine's verifyX402SettlementReceipt, with its one read of the chain
   * (the token's authorizationState for the authorisation) made AS OF THE
   * BLOCK THAT INCLUDED THE SETTLEMENT, the receipt's own blockNumber, never
   * at 'latest' and never at an earlier block (phase 33, slice p33-22c). In
   * pass p33-22b the shop refused an order the buyer had paid: the receipt
   * showed the settlement included, and the read at 'latest' said the
   * authorisation was not yet used. The explanation taken (inferred, not
   * observed) is that a public node answered the receipt from a server that
   * had the including block and the read from one that was a block behind.
   *
   * The state at a block is the state after every transaction of that
   * block, so it holds the settlement's own change. Before the read, the
   * node is asked for its newest block; when it reports one below the
   * receipt's, the read is not made (that server cannot have the block's
   * state). A node that does not have the block is expected to answer the
   * read with an error; either way the attempt counts as "cannot serve the
   * block yet", and the shop tries again, `attempts` times in all,
   * stateReadWait.intervalMs apart.
   *
   * Answers { check } with the engine's answer (valid or not) once the read
   * was made, or { notYet } with the last reason the read could not be made.
   * The engine makes its checks of the receipt itself before its read, so a
   * receipt that does not show the payment is refused at the first attempt,
   * without waiting.
   */
  async function checkSettlementAtItsBlock(order, raw, attempts) {
    const block = BigInt(raw.blockNumber);
    const blockTag = '0x' + block.toString(16);
    const pinned = async (method, params) => {
      if (method === 'eth_call') {
        const head = BigInt(await transport('eth_blockNumber', []));
        if (head < block) throw new Error(`the node's newest block was ${head}, before block ${block}`);
      }
      return transport(method, params);
    };
    const expected = { call: order.settlementCall, sender: settlement.address, payer: order.account, payee, amount: order.amount };
    const receipt = {
      transactionHash: raw.transactionHash,
      status: 'success',
      from: raw.from,
      to: raw.to ?? null,
      logs: (raw.logs ?? []).map(({ address, topics, data }) => ({ address, topics, data })),
    };
    let problem = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return { check: await verifyX402SettlementReceipt(expected, receipt, { transport: pinned, blockTag }) };
      } catch (error) {
        problem = String(error?.message ?? error).slice(0, 300);
      }
      if (attempt < attempts) await stateReadSleep(stateReadWait.intervalMs);
    }
    return { notYet: problem };
  }

  /**
   * Believes the settlement from the chain only (the engine's
   * verifyX402SettlementReceipt): the receipt of the transaction the shop's
   * own submitter sent must show success, a call to the token from the
   * submitter, the token's Transfer of exactly the amount from the buyer to
   * the payee, and the token must report the authorisation as used, as of
   * the block that included the transaction (checkSettlementAtItsBlock).
   *
   * Answers true when the order is paid. Answers false when the token's
   * state as of that block could not be read within `attempts` attempts: the
   * order is then NOT refused, it stays "settling" (the state of a
   * settlement whose outcome is unknown, slice p33-21b), with the block and
   * the reason kept for settlementOf and the answer, and the read is made
   * again the next time the order is looked at (refreshSettling). Throws a
   * refusal when the chain shows that the transaction did not pay.
   */
  async function finishSettlement(order, raw, attempts) {
    if (raw.status !== '0x1' && raw.status !== '0x0') {
      throw refuseOrder(order, `The receipt of the settlement transaction ${order.transaction} has no readable status.`);
    }
    if (raw.status !== '0x1') {
      throw refuseOrder(order, `The settlement transaction ${order.transaction} reverted; no payment was taken.`);
    }
    const included = BigInt(raw.blockNumber);
    const read = await checkSettlementAtItsBlock(order, raw, attempts);
    if (read.notYet !== undefined) {
      order.includedBlock = included;
      order.unconfirmed = read.notYet;
      return false;
    }
    const { check } = read;
    if (!check.valid) {
      throw refuseOrder(order, `The settlement transaction ${order.transaction} did not pay ${money(order.amount)} from the buyer to the company as the shop requires: ${check.reason}`);
    }
    order.paidAt = clock();
    order.state = 'paid';
    order.settledBlock = included;
    order.includedBlock = included;
    order.unconfirmed = null;
    order.receipt = makeReceipt(order);
    event(order, `Paid: the settlement ${order.transaction} was included in block ${order.settledBlock}. Receipt ${order.receipt.receipt_id} is ready.`);
    return true;
  }

  /**
   * The sentence for a settlement included in a block whose state the shop
   * could not read yet (finishSettlement answered false). It may say that the
   * receipt shows the Transfer because the engine refuses a receipt that does
   * not before it reads the state (x402-exact.ts, verifyX402SettlementReceipt:
   * every check of the receipt comes before its one read), so only the read
   * can have failed.
   */
  function notConfirmedSentence(order, seconds) {
    return (
      `The settlement transaction ${order.transaction} was included in block ${order.includedBlock}, and its receipt shows the token's Transfer of exactly ${money(order.amount)} from the buyer to the company, ` +
      `but the shop could not read the token's state of the authorisation as of that block (it tried for about ${seconds} seconds; the last reason: ${order.unconfirmed}). ` +
      'Whether the order is paid is not established yet: it is neither paid nor refused, it stays open, and the shop reads again each time the order is looked at. Nothing will be sent again.'
    );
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
    event(order, `Authorisation from ${order.account} ${payerKindWords(verification.payerKind)}: ${verification.detail} The trial run passed; handing the settlement to the company's submitter.`);
    // The one call to the submitter for this order. Whatever it answers,
    // the shop never calls it again for this order.
    let outcomeUnknown = false;
    try {
      order.transaction = String(await settlement.submit(call)).toLowerCase();
      event(order, `Submitted the settlement as transaction ${order.transaction}; waiting for it to be included.`);
    } catch (error) {
      const hash = typeof error?.transactionHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(error.transactionHash) ? error.transactionHash.toLowerCase() : null;
      if (error?.settlementOutcome === 'unknown' && hash) {
        // Signed and its one broadcast attempted, but no usable answer came
        // back, or the node answered with an error (whatever it then said when
        // asked for the transaction by its hash, "not known" included: since
        // slice p33-21b that is not taken as proof): the transaction may be on
        // its way. The shop looks for it by its hash, exactly as for an
        // accepted one, and nothing is sent again.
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
          ? `The settlement transaction ${order.transaction} was signed and its one broadcast was made, but whether the network received it is unknown, and the shop did not find the transaction while it waited (about ${waited} seconds). ` +
              'It may still be included, or it may never have reached the network; nothing will be sent again. The order stays open and is paid if the transaction is included and settles it.'
          : `The settlement ${order.transaction} was submitted but not included while the shop waited; the order stays open until it is.`,
      );
    }
    if (!(await finishSettlement(order, raw, stateReadWait.attempts))) {
      const sentence = notConfirmedSentence(order, Math.round(((stateReadWait.attempts - 1) * stateReadWait.intervalMs) / 1000));
      event(order, sentence);
      throw new HttpRefusal(502, sentence);
    }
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

  /**
   * What the shop knows of a Path 2 order's settlement, for the run (the trial
   * of a lost answer, walletconnect-run.mjs): its state, the transaction, the
   * block it was included in once the shop paid the order, the receipt's id,
   * the order's reason, and the authorisation's validBefore (Unix seconds,
   * read from the settlement call the shop verified), after which the token
   * refuses the authorisation. Null for an unknown order or a Path 1 order.
   * While the order is still "settling" because its transaction was found
   * included but the token's state as of that block could not be read yet
   * (slice p33-22c), `includedIn` is that block and `unconfirmed` the last
   * reason; otherwise both are null.
   */
  function settlementOf(orderId) {
    const order = orders.get(orderId);
    if (!order || order.path !== 2) return null;
    let validBefore = null;
    if (order.settlementCall) {
      try {
        validBefore = Number(decodeX402SettlementCall(order.settlementCall.data).authorization.validBefore);
      } catch {
        validBefore = null;
      }
    }
    return {
      orderId: order.id,
      state: order.state,
      transaction: order.transaction,
      block: order.settledBlock === null ? null : String(order.settledBlock),
      receiptId: order.receipt?.receipt_id ?? null,
      reason: order.reason,
      validBefore,
      includedIn: order.state === 'settling' && order.includedBlock !== null ? String(order.includedBlock) : null,
      unconfirmed: order.state === 'settling' ? order.unconfirmed : null,
    };
  }

  async function refreshSettling(order) {
    if (order.state !== 'settling' || order.busy) return;
    const raw = await transport('eth_getTransactionReceipt', [order.transaction]);
    if (!raw || !namesItsBlock(raw)) return;
    try {
      // One attempt: whoever looks at the order looks again later.
      await finishSettlement(order, raw, 1);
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

  /**
   * The answer to a Path 1 request that does not declare the Operations
   * extension: "A Company MUST NOT return operations in response to a request
   * that doesn't declare it. It handles approval itself [...] or refuses the
   * request with `extension_required` and `extension` set to `operations`"
   * (operations.mdx lines 64-66), which is HTTP 403 "with the extension's name
   * in `extension`, in a JSON body" (spec.mdx lines 365-368). The shop has no
   * approval of its own, so it refuses. No order is started. The `reason`
   * member is the shop's own sentence; "Personal Agents [...] MUST ignore
   * [...] fields they don't recognize" (spec.mdx lines 360-361).
   */
  function extensionRequired() {
    return {
      status: 403,
      body: {
        error: 'extension_required',
        extension: OPERATIONS_EXTENSION,
        reason:
          `Path 1 needs the Operations extension, version ${OPERATIONS_VERSION}: declare it with the header ${POPPY_EXTENSIONS_HEADER}: "${OPERATIONS_EXTENSION}";v="${OPERATIONS_VERSION}". ` +
          'The shop returns the terms to approve only to a request that declares it, and takes an approval in no other way. No order was started.',
      },
    };
  }

  /** The members of a Poppy-Approval value the shop matches on before it verifies anything (Operations 6). */
  function namedOperation(headerValue) {
    let members;
    try {
      members = parseSfDictionary(headerValue);
    } catch (error) {
      if (!(error instanceof AgentPaymentRefusal)) throw error;
      throw new HttpRefusal(400, `The Poppy-Approval header cannot be read: ${error.message}`);
    }
    const operationId = members.get('operation_id');
    const revision = members.get('revision');
    if (operationId?.type !== 'string' || revision?.type !== 'string') {
      throw new HttpRefusal(400, 'The Poppy-Approval header must name the operation_id and the revision, each as a String.');
    }
    return { operationId: operationId.value, revision: revision.value };
  }

  /** Whether a request asks for exactly what an order describes: the same item, quantity and path (Operations 6, check 3). */
  function asksFor(order, request) {
    return order.item.id === request.item.id && order.quantity === request.quantity && order.path === request.path;
  }

  /**
   * The answer to a repeat of an approval the shop has already accepted
   * (Operations 6, check 2, and 7: "A request with the approval of an
   * operation already performed gets the response the Company gave the first
   * time, or one that says the same"). Nothing is done again. While the order
   * still waits for its payment the first answer is given unchanged; after
   * that it says the same with the order's state of now, so that an agent is
   * never told to pay an order that is already paid.
   */
  function repeatedApproval(order) {
    event(order, 'The accepted approval was presented again; nothing was done again, and the first answer was repeated.');
    const first = order.approvalAnswer;
    if (order.state === 'approved') return { status: first.status, body: first.body };
    return {
      status: first.status,
      body: { ...first.body, state: order.state, message: `The approval of operation ${order.id} was accepted earlier, and nothing was done again. The order is now ${order.state}.` },
    };
  }

  /**
   * POST /orders for Path 1 with a Poppy-Approval header: the approval, on
   * the same request repeated, as the Operations extension has it (operations.mdx
   * lines 426-431: "The Personal Agent sends the same request again, with the
   * same method, target URI [...], and content, and the approval in the
   * `Poppy-Approval` header"). The shop finds the order by the approval's
   * operation_id (an order's id is its operation's id) and makes the
   * extension's checks 2 and 3 (lines 555-573; check 1, the Session, does not
   * apply: the shop verifies no Session):
   *
   *  - check 2, performed already: an approval of an order whose approval was
   *    accepted gets the first answer again (repeatedApproval); one that
   *    arrives while the same order's approval is still being checked gets
   *    HTTP 503 with Retry-After (Operations 7: "An API or MCP server responds
   *    with HTTP 503 and a `Retry-After` header");
   *  - check 3, the revision is one the shop returned for this operation, it
   *    has not expired, and the request asks for exactly what it describes.
   *    When it fails, the shop "performs nothing and returns the operation with
   *    a revision for what the request asks, as in section 4" (lines 571-572):
   *    the named order's own operation when the request asks for what that
   *    order describes and only the revision differs; otherwise a new order
   *    for what the request asks (another item, quantity or path, an operation
   *    the shop never returned, an order that has expired). Either way the
   *    revision answered is never the one the approval named.
   *
   * When both hold, the engine's module verifies the approval against the
   * order's own operation (acceptApproval). An approval that does not verify
   * is refused with the shop's own 422 and ends the order, as before this
   * slice: the extension's answer for an approval the Company will not act on
   * would be 403 approval_declined (lines 575-593), but that is a "MAY", and
   * whether a signature that does not verify is a decline is this project's
   * own question (its signature is its own extension). An order refused
   * before its approval was accepted takes no approval (409).
   */
  async function approvalRequest(request, headerValue) {
    const named = namedOperation(headerValue);
    const order = orders.get(named.operationId);
    const known = order !== undefined && order.path === 1;
    if (known) {
      refreshExpiry(order);
      if (order.busy && order.state === 'offered') {
        throw new HttpRefusal(503, `The shop is still checking an approval of order ${order.id}; send the same request again in a moment.`, {
          order,
          headers: { 'Retry-After': '1' },
        });
      }
      if (order.approvalAnswer && order.state !== 'expired') return repeatedApproval(order);
      if (order.state === 'refused') throw new HttpRefusal(409, `Order ${order.id} was refused and takes no approval: ${order.reason}`, { order });
    }
    if (known && order.state === 'offered' && asksFor(order, request)) {
      if (named.revision !== order.revision) {
        event(order, `An approval of revision ${JSON.stringify(named.revision)}, which the shop never returned for this order, was answered with the order's operation (revision ${order.revision}); nothing was done.`);
        return offerAnswer(order);
      }
      order.busy = true;
      try {
        return await acceptApproval(order, headerValue);
      } finally {
        order.busy = false;
      }
    }
    const why = !known
      ? `It answers an approval of operation ${JSON.stringify(named.operationId)}, which this shop never returned on Path 1; nothing was done for that approval.`
      : order.state === 'expired'
        ? `It answers an approval of order ${order.id}, which had expired; nothing was done for that approval.`
        : `It answers an approval of order ${order.id} that came with a request for something else (${request.quantity} x ${request.item.name} by Path ${request.path}); nothing was done for that approval.`;
    if (known) event(order, `An approval of this order came with a request it does not hold for (${order.state === 'expired' ? 'the order had expired' : 'the request asks for something else'}); nothing was done, and the request was answered with a new order.`);
    return offerAnswer(startOrder(request, why));
  }

  /** POST /orders: starts an order, or on Path 1 takes the approval of one (approvalRequest). */
  async function orderRequest(input, headers) {
    const request = readOrderRequest(input);
    const approval = headers[POPPY_APPROVAL_HEADER.toLowerCase()];
    if (request.path === 2) {
      if (approval !== undefined) {
        throw new HttpRefusal(400, 'A Path 2 (x402) order takes no Poppy-Approval header; the approval belongs to Path 1. No order was started.');
      }
      return offerAnswer(startOrder(request));
    }
    if (!declaresOperations(headers[POPPY_EXTENSIONS_HEADER.toLowerCase()])) return extensionRequired();
    if (approval === undefined) return offerAnswer(startOrder(request));
    return approvalRequest(request, approval);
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
        if (headers[POPPY_APPROVAL_HEADER.toLowerCase()] !== undefined) {
          // Phase 31 took the approval here. The Operations extension has the
          // agent repeat the request that returned the operation, so the shop
          // takes it only there (approvalRequest), and refuses it here
          // without touching the order.
          throw new HttpRefusal(
            400,
            `The approval is not taken at /orders/${order.id}: repeat the request that returned the operation (POST /orders with the same body) with the Poppy-Approval header, as the Operations extension says. Order ${order.id} is unchanged.`,
          );
        }
        if (body !== undefined) return await acceptPayment(order, body);
        if (headers[X402_PAYMENT_SIGNATURE_HEADER.toLowerCase()] !== undefined) {
          throw new HttpRefusal(409, `Order ${order.id} was started on Path 1; it takes a Poppy-Approval, not an x402 payment.`);
        }
        if (order.state === 'offered') {
          throw new HttpRefusal(409, `Order ${order.id} waits for its approval, which the shop takes on a repeat of POST /orders with the same body and the Poppy-Approval header.`);
        }
        return { status: 200, body: { order_id: order.id, state: order.state, message: 'Approved; waiting for the payment.' } };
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
        return orderRequest(readJsonBody(bodyText), headers);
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
          const order = error.order ?? (orderId ? orders.get(orderId) : undefined);
          send(res, {
            status: error.status,
            headers: error.headers,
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
    /** What the shop knows of a Path 2 order's settlement (settlementOf above), without asking the node. */
    settlementOf,
    /**
     * Looks once for a settling Path 2 order's transaction by its hash, with
     * the same lookup a GET of the order makes (one eth_getTransactionReceipt;
     * when the receipt is there, the shop's own checks of it), and answers
     * settlementOf. Only reads; nothing is signed or sent. A failure of the
     * node is thrown.
     */
    async lookForSettlement(orderId) {
      const order = orders.get(orderId);
      if (order && order.path === 2) await refreshSettling(order);
      return settlementOf(orderId);
    },
  };
}
