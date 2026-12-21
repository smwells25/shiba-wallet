// This project's own thin adapter between Scout and x402's reference resource
// server, for slice p32-5c (see README.md in this folder). Plain Node, no
// third-party code: server.mjs mounts these functions around x402's Express
// middleware, and the offline check (check-x402-reference.mjs) tests them
// without loading any of x402's packages.
//
// Why it is needed (the p32-5a reading, section 3.3, rows 3 to 6 and 11):
// x402's reference server protects routes the operator lists and has no
// catalogue, no orders and no receipts, and its unpaid 402 carries no order id;
// Scout reads a catalogue, starts an order with POST /orders, hands the payment
// in at POST /orders/<id> and reads GET /orders/<id>/receipt.
//
// What the adapter does, and only this:
//  - It serves the catalogue (one item, at one price, to one payee) and the
//    receipt of a paid order itself.
//  - It refuses, before x402's middleware sees the request, an order for
//    anything but the one item, in a quantity other than 1, by a path other
//    than 2, and a hand-in for an order it does not know or that is not open.
//  - It gives x402 the route configuration: both POST /orders and POST
//    /orders/<id> are protected by x402's middleware with the SAME payment
//    option (the exact scheme on Ethereum Sepolia, a fixed amount of the
//    token, the payee, a fixed time limit), so x402 builds the same
//    requirement on both and its deep comparison of the client's "accepted"
//    member holds.
//  - Through x402's own hook for the body of an unpaid 402
//    (RouteConfig.unpaidResponseBody, x402HTTPResourceServer.ts lines 181-194
//    and 619-623 at x402 commit 6025422), it opens an order and puts its id in
//    that body. The 402 status and the PAYMENT-REQUIRED header are x402's.
//  - For a paid hand-in that x402 has verified, it answers 200 with the
//    order's id; x402's middleware holds that answer back, settles, and sends
//    it only if the settlement succeeded (http/express/src/index.ts lines
//    384-459), adding its PAYMENT-RESPONSE header. When the response has been
//    sent, the adapter READS that header (it never writes or changes it) to
//    learn whether the order was paid and by which transaction, for the
//    receipt.
//  - Since slice p32-5d: it READS the authorization in the PAYMENT-SIGNATURE
//    header of a hand-in (never changes it), to know the payer and the
//    window of the order's authorization; when x402 answers a hand-in with
//    the failure "settlement_pending" and a transaction hash (x402 broadcast
//    the settlement but did not see it included within its wait;
//    mechanisms/evm/src/shared/settleReceipt.ts, and the resource server's
//    one retry, core/src/server/x402ResourceServer.ts lines 1672-1708), it
//    keeps the order "settling" with that transaction instead of opening it
//    again; and it shows an order's state at GET /orders/<id> (and every
//    order at GET /orders), so that a run can look for that transaction.
//    x402's server is never told of a transaction included after it
//    answered, so the adapter never pays such an order itself.
//
// What the adapter does NOT do: it builds no payment requirement, verifies no
// payment, settles nothing, and writes none of the three x402 headers. Those
// are x402's code, unchanged.

/** The member of an order start that Scout sends, and nothing else. */
const START_MEMBERS = ['item_id', 'quantity', 'path'];

/** Writes an amount in base units as a decimal number of the token, at least two decimals. */
export function formatUnits(amount, decimals) {
  const base = 10n ** BigInt(decimals);
  let fraction = (amount % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  if (fraction.length < 2 && decimals >= 2) fraction = fraction.padEnd(2, '0');
  return `${amount / base}${fraction ? `.${fraction}` : ''}`;
}

/** Reads the JSON of an x402 header (base64 of UTF-8 JSON); null when it is not one. Read only. */
export function readX402Header(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    return JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Checks the adapter's configuration; answers it with the price as a bigint.
 * @param {object} config
 */
export function readShopConfig(config) {
  const need = (cond, what) => {
    if (!cond) throw new Error(`The shop configuration is missing or has a wrong ${what}.`);
  };
  need(config && typeof config === 'object', 'object');
  need(typeof config.network === 'string' && /^eip155:\d+$/.test(config.network), 'network');
  need(typeof config.token === 'string' && /^0x[0-9a-fA-F]{40}$/.test(config.token), 'token');
  need(typeof config.payee === 'string' && /^0x[0-9a-fA-F]{40}$/.test(config.payee), 'payee');
  need(typeof config.tokenName === 'string' && config.tokenName !== '', 'tokenName');
  need(typeof config.tokenVersion === 'string' && config.tokenVersion !== '', 'tokenVersion');
  need(Number.isInteger(config.decimals) && config.decimals >= 0, 'decimals');
  need(Number.isInteger(config.maxTimeoutSeconds) && config.maxTimeoutSeconds > 0, 'maxTimeoutSeconds');
  const item = config.item;
  need(item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.description === 'string', 'item');
  need(typeof item.price === 'string' && /^[1-9][0-9]*$/.test(item.price), 'item price (base units, a decimal string)');
  return { ...config, price: BigInt(item.price) };
}

/**
 * The payment option x402's middleware is given for both protected routes:
 * the exact scheme, the network, the payee, and the price as an AssetAmount
 * (amount in base units, the token, and the token's EIP-712 name and version
 * in `extra`), which x402's ExactEvmScheme server uses as given
 * (mechanisms/evm/src/exact/server/scheme.ts lines 84-97).
 */
export function paymentOption(config) {
  const c = readShopConfig(config);
  return {
    scheme: 'exact',
    network: c.network,
    payTo: c.payee,
    price: { amount: c.item.price, asset: c.token, extra: { name: c.tokenName, version: c.tokenVersion } },
    maxTimeoutSeconds: c.maxTimeoutSeconds,
  };
}

/**
 * The order book: the adapter's whole state. Orders are kept in memory.
 * @param {object} config see readShopConfig
 * @param {{ now?: () => number, log?: (line: string) => void }} [options]
 */
export function createOrderBook(config, { now = () => Math.floor(Date.now() / 1000), log = () => {} } = {}) {
  const c = readShopConfig(config);
  const orders = new Map();
  let count = 0;

  function sayOrder(order, text) {
    log(`[server] order ${order.id}: ${text}`);
  }

  function catalogue() {
    return {
      company: c.company,
      shop: c.shop,
      tagline: c.tagline,
      notice: typeof c.notice === 'string' ? c.notice : 'A demonstration on stand-ins: x402\'s reference server and facilitator, offline. Nothing real is sold.',
      currency: { symbol: c.symbol, decimals: c.decimals, token: c.token, chain: c.network },
      payee: c.payee,
      max_quantity: 1,
      paths: [
        { path: 1, protocol: 'personal-agent-protocol', label: 'Personal Agent Protocol', available: false, unavailable_because: 'This shop is x402\'s reference server; it takes x402 payments only.' },
        { path: 2, protocol: 'x402-exact', label: 'x402, exact scheme on EVM (ERC-3009 transfer authorisation), through x402\'s reference server and facilitator', available: true },
      ],
      items: [
        {
          id: c.item.id,
          name: c.item.name,
          description: c.item.description,
          price: c.item.price,
          price_text: formatUnits(c.price, c.decimals),
        },
      ],
    };
  }

  /** The adapter's refusal of an order start, as { status, body }, or null when it may go on to x402. */
  function startRefusal(body) {
    const refuse = (reason) => ({ status: 400, body: { reason } });
    if (!body || typeof body !== 'object' || Array.isArray(body)) return refuse('An order is started with a JSON object: item_id, quantity and path.');
    const extra = Object.keys(body).filter((k) => !START_MEMBERS.includes(k));
    if (extra.length) return refuse(`An order takes only item_id, quantity and path, not ${extra.map((k) => `"${k}"`).join(', ')}.`);
    if (body.item_id !== c.item.id) return refuse(`This shop sells "${c.item.id}" only.`);
    if (body.quantity !== 1) return refuse('This shop sells one at a time (quantity 1).');
    if (body.path !== 2) return refuse('This shop takes x402 payments only (path 2).');
    return null;
  }

  function openOrder() {
    count += 1;
    const id = `ord_${String(count).padStart(4, '0')}`;
    const order = { id, item: c.item.name, quantity: 1, amount: c.price, state: 'offered', openedAt: now(), transaction: null, payer: null, failures: [], authorization: null, reason: null };
    orders.set(id, order);
    sayOrder(order, `opened for 1 x ${c.item.name} at ${formatUnits(c.price, c.decimals)} ${c.symbol}; x402's middleware answers 402 with its PAYMENT-REQUIRED header.`);
    return order;
  }

  /**
   * x402's unpaidResponseBody hook for both protected routes: on POST /orders
   * it opens an order and names it; on POST /orders/<id> it names that order.
   */
  function unpaidResponse(path) {
    if (path === '/orders') {
      const order = openOrder();
      return { contentType: 'application/json', body: { order_id: order.id, state: order.state, pay_at: `/orders/${order.id}` } };
    }
    const id = orderIdOf(path);
    const order = id ? orders.get(id) : undefined;
    return { contentType: 'application/json', body: order ? { order_id: order.id, state: order.state } : {} };
  }

  /** The order id of a path /orders/<id>, or null. */
  function orderIdOf(path) {
    const m = /^\/orders\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    return m ? m[1] : null;
  }

  /** The adapter's refusal of a hand-in, before x402's middleware, or null. */
  function handInRefusal(id) {
    const order = orders.get(id);
    if (!order) return { status: 404, body: { reason: `There is no order "${id}".` } };
    if (order.state !== 'offered') return { status: 409, body: { reason: `Order ${id} is ${order.state}; it takes no payment.`, state: order.state } };
    return null;
  }

  /**
   * The handler behind x402's middleware for a hand-in it has VERIFIED. The
   * middleware sends this answer only after a successful settlement.
   */
  function paidHandler(id) {
    const refusal = handInRefusal(id);
    if (refusal) return refusal;
    const order = orders.get(id);
    order.state = 'settling';
    sayOrder(order, 'x402\'s middleware verified the payment through the facilitator; it now settles before this answer is sent.');
    return { status: 200, body: { order_id: id, state: 'paid', receipt_url: `/orders/${id}/receipt` } };
  }

  /**
   * Told the PAYMENT-SIGNATURE header of a hand-in before x402's middleware
   * reads it (read, never changed): keeps the authorization's members when
   * each has its exact shape, or null. Nothing is decided from it.
   */
  function handInReceived(id, paymentSignatureHeader) {
    const order = orders.get(id);
    if (!order || order.state !== 'offered') return null;
    const auth = readX402Header(paymentSignatureHeader)?.payload?.authorization;
    const address = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);
    const digits = (v) => typeof v === 'string' && /^(0|[1-9][0-9]{0,77})$/.test(v);
    order.authorization =
      auth && address(auth.from) && address(auth.to) && digits(auth.value) && digits(auth.validAfter) && digits(auth.validBefore) && typeof auth.nonce === 'string' && /^0x[0-9a-fA-F]{64}$/.test(auth.nonce)
        ? { from: auth.from, to: auth.to, value: auth.value, validAfter: auth.validAfter, validBefore: auth.validBefore, nonce: auth.nonce }
        : null;
    return order.authorization;
  }

  /**
   * Told what was sent for a hand-in, after it was sent: the status and
   * x402's PAYMENT-RESPONSE header, which is read and never changed.
   */
  function handInSent(id, status, paymentResponseHeader) {
    const order = orders.get(id);
    if (!order || order.state !== 'settling') return null;
    const settled = readX402Header(paymentResponseHeader);
    if (status === 200 && settled?.success === true && typeof settled.transaction === 'string') {
      order.state = 'paid';
      order.transaction = settled.transaction;
      order.payer = typeof settled.payer === 'string' ? settled.payer : null;
      order.paidAt = now();
      sayOrder(order, `paid: x402's PAYMENT-RESPONSE says success, transaction ${settled.transaction}, payer ${order.payer}.`);
      return order;
    }
    if (settled?.errorReason === 'settlement_pending' && typeof settled.transaction === 'string' && /^0x[0-9a-fA-F]{64}$/.test(settled.transaction)) {
      // x402 broadcast the settlement but did not see it included in its wait: the order is not open again.
      order.transaction = settled.transaction.toLowerCase();
      order.reason = `x402 answered settlement_pending: it broadcast transaction ${order.transaction} but did not see it included within its wait. x402's server is not told if it is included later.`;
      order.failures.push('settlement_pending');
      sayOrder(order, `still settling: x402's PAYMENT-RESPONSE says settlement_pending, transaction ${order.transaction}; the order stays settling, waiting for that transaction.`);
      return order;
    }
    order.state = 'offered';
    const reason = settled?.errorReason ?? `HTTP ${status} without a readable PAYMENT-RESPONSE`;
    order.failures.push(reason);
    sayOrder(order, `not paid: ${reason}; the order stays open.`);
    return order;
  }

  /** What the adapter knows of an order, as GET /orders/<id> shows it; null for an unknown order. */
  function view(id) {
    const order = orders.get(id);
    if (!order) return null;
    return {
      order_id: order.id,
      state: order.state,
      item: order.item,
      quantity: order.quantity,
      path: 2,
      amount: order.amount.toString(),
      amount_text: formatUnits(order.amount, c.decimals),
      transaction: order.transaction,
      payer: order.payer,
      authorization: order.authorization,
      failures: [...order.failures],
      reason: order.reason,
    };
  }

  function receipt(id) {
    const order = orders.get(id);
    if (!order) return { status: 404, body: { reason: `There is no order "${id}".` } };
    if (order.state !== 'paid') return { status: 409, body: { reason: `Order ${id} has no receipt: it is ${order.state}.`, state: order.state } };
    return {
      status: 200,
      body: {
        order_id: order.id,
        state: order.state,
        receipt: {
          receipt_id: `rcpt_${order.id}`,
          company: c.company,
          shop: c.shop,
          order_id: order.id,
          item: order.item,
          quantity: order.quantity,
          amount: order.amount.toString(),
          amount_text: formatUnits(order.amount, c.decimals),
          token: c.token,
          chain: c.network,
          payee: c.payee,
          payer: order.payer,
          transaction: order.transaction,
          path: 2,
          protocol: 'x402 exact scheme, settled by x402\'s reference facilitator (this receipt is the adapter\'s, built from x402\'s PAYMENT-RESPONSE)',
          paid_at: new Date(order.paidAt * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
          note: typeof c.receiptNote === 'string' ? c.receiptNote : 'Offline, on stand-ins. Nothing real was sold.',
        },
      },
    };
  }

  return {
    catalogue,
    startRefusal,
    unpaidResponse,
    orderIdOf,
    handInRefusal,
    paidHandler,
    handInReceived,
    handInSent,
    view,
    views: () => [...orders.keys()].map(view),
    receipt,
    order: (id) => orders.get(id),
    orders: () => [...orders.values()],
  };
}

/**
 * The route configuration handed to x402's x402HTTPResourceServer: the same
 * payment option on both protected routes, and the adapter's body for an
 * unpaid 402. No extensions are declared (Scout refuses any).
 */
export function x402Routes(config, book) {
  const c = readShopConfig(config);
  const accepts = paymentOption(config);
  const route = {
    accepts,
    description: `${c.item.name}, from ${c.shop}`,
    mimeType: 'application/json',
    unpaidResponseBody: (context) => book.unpaidResponse(context.path),
  };
  return {
    'POST /orders': route,
    'POST /orders/:id': { ...route },
  };
}
