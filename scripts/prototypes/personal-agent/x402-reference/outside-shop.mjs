// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// x402's reference resource server, as the demonstration's run with the real
// wallet sees a shop (slice p32-5d; see README.md in this folder). This is the
// `outsideShop` option of runWithWalletConnect
// (demo/agent-purchase/walletconnect-run.mjs): Scout buys at the server's
// address exactly as it buys from the demonstration's shop, and the run reads
// an order's state through this object.
//
// What it reads, and from where:
//  - an order's state, its transaction and its authorization's window: the
//    adapter's GET /orders/<id> (shop-adapter.mjs, view), which reports what
//    x402's middleware answered and never decides anything itself;
//  - whether a transaction x402 broadcast but did not see included
//    ("settlement_pending") was included after all: THIS RUN's own lookup, one
//    eth_getTransactionReceipt through the run's own read-only node
//    connection, and the engine's checks of a receipt it finds
//    (verifyX402SettlementReceipt: success, sent by the company's account, to
//    the token, the token's Transfer of exactly the amount from the payer to
//    the payee, and the authorization reported as used). x402's server is
//    never told; when the run finds the transaction it says so, and that no
//    receipt was issued by x402's server;
//  - whether an order x402 reported as PAID was paid (confirmPaid, which the
//    real mode calls for every such order at its end): the same one lookup
//    and the same engine checks (readAndCheck), so that x402's
//    PAYMENT-RESPONSE is not believed alone.
// It changes nothing at the server and sends nothing to the node but reads.

import {
  decodeAbiString,
  decodeUint256,
  domainSeparator,
  isExecutionRevertError,
  selector,
  toHex,
  verifyX402SettlementReceipt,
  x402SettlementCall,
} from '../../../../demo/agent-purchase/engine.mjs';

/**
 * Reads the token's facts (its decimals, and the EIP-712 name and version
 * Path 2's authorization is signed over), the way the demonstration's shop
 * reads them (demo/agent-purchase/shop/shop.mjs, readTokenFacts), so that
 * x402's server is given the same name and version the demonstration's shop
 * would offer. Answers { decimals, name, version, domainSeparatorChecked,
 * path2Unavailable }.
 */
export async function readTokenFacts(transport, token, chainId = 11155111n) {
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
  try {
    const published = String(await read('DOMAIN_SEPARATOR()')).toLowerCase();
    const expected = toHex(domainSeparator({ name: facts.name, version: facts.version, chainId, verifyingContract: token }));
    if (published !== expected) {
      facts.path2Unavailable = `the token's DOMAIN_SEPARATOR() does not match its name() "${facts.name}" and version() "${facts.version}", so the run cannot know what the user would sign`;
    } else {
      facts.domainSeparatorChecked = true;
    }
  } catch (error) {
    if (!isExecutionRevertError(error)) throw error;
  }
  return facts;
}

/** What the receipt check is told of the call: only its authorization is read (verifyX402SettlementReceipt decodes nothing else). */
const PLACEHOLDER_SIGNATURE = new Uint8Array(65);

/**
 * @param {object} options
 * @param {string} options.serverUrl x402's reference server, e.g. http://127.0.0.1:4121
 * @param {string} options.token
 * @param {string} options.payee
 * @param {bigint} options.amount the one item's price in base units
 * @param {string} options.company the company's account, which sends the settlements (the signer's)
 * @param {object} options.tokenFacts readTokenFacts's answer
 * @param {string} options.shopName
 * @param {string} options.companyName
 * @param {string[]} options.describe the lines printed in place of the demonstration's shop lines
 * @param {(method: string, params: unknown[]) => Promise<unknown>} options.transport the run's own read-only node connection
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createOutsideShop({ serverUrl, token, payee, amount, company, tokenFacts, shopName, companyName, describe, transport, fetchImpl = globalThis.fetch }) {
  /** The adapter's views, by order id, as last read. */
  const views = new Map();
  /** What this run found itself for an order x402 left settling: { state, block, reason }. */
  const found = new Map();

  async function getJson(urlPath) {
    const response = await fetchImpl(`${serverUrl}${urlPath}`, { method: 'GET' });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    return { status: response.status, body };
  }

  async function readView(orderId) {
    const { status, body } = await getJson(`/orders/${encodeURIComponent(orderId)}`);
    if (status !== 200 || body === null || typeof body !== 'object' || body.order_id !== orderId) return null;
    views.set(orderId, body);
    return body;
  }

  function facts(orderId) {
    const view = views.get(orderId);
    if (!view) return null;
    const own = found.get(orderId);
    const validBefore = view.authorization && /^[0-9]+$/.test(view.authorization.validBefore) ? Number(view.authorization.validBefore) : null;
    return {
      orderId,
      state: own?.state ?? view.state,
      transaction: view.transaction ?? null,
      block: own?.block ?? null,
      receiptId: own?.state === 'paid' ? "none (x402's server was not told of the late inclusion and issued no receipt)" : view.state === 'paid' ? `rcpt_${orderId}` : null,
      reason: own?.reason ?? view.reason ?? (view.failures?.length ? `x402 refused the payment: ${view.failures.join(', ')}` : null),
      validBefore,
    };
  }

  /**
   * The one lookup and the engine's checks of a receipt, for an order's view:
   * one eth_getTransactionReceipt of view.transaction through the run's own
   * read-only node connection, then verifyX402SettlementReceipt (success,
   * sent by the company's account, to the token, the token's Transfer of
   * exactly the amount from the payer to the payee, the authorization
   * reported as used by the token). Answers { notFound: true } when the node
   * has no receipt, or { valid, block, detail?, reason? }.
   */
  async function readAndCheck(view) {
    const raw = await transport('eth_getTransactionReceipt', [view.transaction]);
    if (!raw) return { notFound: true };
    const block = typeof raw.blockNumber === 'string' ? BigInt(raw.blockNumber).toString() : null;
    if (!view.authorization) {
      return { valid: false, block, noAuthorization: true, reason: `transaction ${view.transaction} was found, but the adapter did not read the order's authorization, so this run cannot check what it paid` };
    }
    if (typeof raw.transactionHash !== 'string' || raw.transactionHash.toLowerCase() !== view.transaction.toLowerCase()) {
      return { valid: false, block, reason: `the node answered with the receipt of another transaction (${String(raw.transactionHash).slice(0, 80)})` };
    }
    const receipt = {
      transactionHash: raw.transactionHash,
      status: raw.status === '0x1' ? 'success' : 'reverted',
      from: raw.from,
      to: raw.to ?? null,
      logs: (raw.logs ?? []).map(({ address, topics, data }) => ({ address, topics, data })),
    };
    const expected = { call: x402SettlementCall(token, view.authorization, PLACEHOLDER_SIGNATURE), sender: company, payer: view.authorization.from, payee, amount };
    const checked = await verifyX402SettlementReceipt(expected, receipt, { transport });
    return checked.valid ? { valid: true, block, detail: checked.detail } : { valid: false, block, reason: checked.reason };
  }

  return {
    shop: shopName,
    company: companyName,
    token,
    payee,
    tokenFacts,
    path2Unavailable: tokenFacts.path2Unavailable ?? null,
    settles: true,
    lookupDescription: "this run's own lookup, since x402's server has none: one eth_getTransactionReceipt through the run's read-only node connection, and the engine's checks of a receipt it finds",
    async listen() {
      return { url: serverUrl };
    },
    describeLines() {
      return [...describe];
    },
    async settlementOf(orderId) {
      if (!found.has(orderId)) await readView(orderId);
      return facts(orderId);
    },
    async lookForSettlement(orderId) {
      const view = await readView(orderId);
      if (!view || found.has(orderId)) return facts(orderId);
      if (view.state !== 'settling' || typeof view.transaction !== 'string') return facts(orderId);
      const checked = await readAndCheck(view);
      if (checked.notFound) return facts(orderId);
      if (checked.noAuthorization) {
        found.set(orderId, { state: 'refused', block: null, reason: checked.reason });
        return facts(orderId);
      }
      found.set(
        orderId,
        checked.valid
          ? { state: 'paid', block: checked.block, reason: `this run found transaction ${view.transaction} included in block ${checked.block} and the engine's checks of its receipt held: ${checked.detail} x402's server was not told.` }
          : { state: 'refused', block: checked.block, reason: `this run found transaction ${view.transaction}, but its receipt does not pay the order: ${checked.reason}` },
      );
      return facts(orderId);
    },
    /** The orders x402 reported as paid (its PAYMENT-RESPONSE with success), as last read; not those this run found itself. */
    ordersPaidByX402() {
      return [...views.keys()].filter((id) => views.get(id).state === 'paid' && !found.has(id));
    },
    /**
     * This run's own reading of an order x402 reported as paid: the same
     * lookup and the same engine checks as after settlement_pending (one
     * eth_getTransactionReceipt through the run's read-only node connection,
     * then verifyX402SettlementReceipt), from the adapter's view as last read.
     * With `payer`, the order's authorization must also be that account's.
     * Answers { orderId, transaction, valid, sentence }; never throws for a
     * receipt that does not pay (a node that does not answer still throws).
     */
    async confirmPaid(orderId, { payer = null } = {}) {
      const view = views.get(orderId);
      const transaction = typeof view?.transaction === 'string' ? view.transaction : null;
      const no = (why) => ({ orderId, transaction, valid: false, sentence: `x402 reported order ${orderId} paid, but this run's own reading does not confirm it: ${why}` });
      if (!view || view.state !== 'paid') return no('the adapter does not report the order as paid');
      if (!transaction) return no('x402 named no transaction for it');
      if (payer && view.authorization && view.authorization.from?.toLowerCase() !== payer.toLowerCase()) {
        return no(`the order's authorization is from ${view.authorization.from}, not from the account the wallet connected, ${payer}`);
      }
      const checked = await readAndCheck(view);
      if (checked.notFound) return no(`the node has no receipt for transaction ${transaction}`);
      if (!checked.valid) return no(`transaction ${transaction}${checked.block ? ` (block ${checked.block})` : ''} does not pay the order: ${checked.reason}`);
      return { orderId, transaction, valid: true, sentence: `x402 reported order ${orderId} paid, and this run's own reading confirms it: transaction ${transaction}, block ${checked.block}, sent by the company's account ${company} to the token; ${checked.detail}` };
    },
    orders() {
      return [...views.keys()].map((id) => {
        const view = views.get(id);
        const own = facts(id);
        return { order_id: id, item: view.item, quantity: view.quantity, path: 2, amount_text: view.amount_text, state: own.state, transaction: view.transaction, reason: own.reason };
      });
    },
    async close() {
      // The orders of the server as they stand, for the run's summary; the server is stopped by the runner.
      try {
        const { status, body } = await getJson('/orders');
        if (status === 200 && Array.isArray(body?.orders)) for (const view of body.orders) if (view?.order_id) views.set(view.order_id, view);
      } catch {
        // The summary then shows what was read before.
      }
    },
  };
}
// demo:agent-purchase end
