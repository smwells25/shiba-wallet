// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// The wallet interface of slice p32-6e (see README.md in this folder): the one
// way the community agent's wrapper gets the two things only the user's wallet
// may make, the approval signature and the payment transaction. It runs in the
// runner's own process, OUTSIDE the sandbox in which the community agent runs,
// so the agent's process never holds a key, never sees the wallet and never
// signs for the user.
//
// What hands it work is the sandboxed process, which holds third-party code
// and can send it any "shop answer" it likes. So the interface trusts nothing
// it is handed, and asks the wallet only when every one of these holds, in
// this order:
//  1. (HTTP only) the request carries exactly one Host header, exactly
//     "127.0.0.1:<its port>", and no Origin header (loopbackRefusal, the rule
//     of slice p32-5d), decided on the headers alone: a web page on this Mac
//     cannot reach it, either by a cross-origin POST or through a name that
//     resolves to 127.0.0.1. The body of a refused request is thrown away
//     without being looked at (slice p32-6f, see serveWalletInterface);
//  2. the answer is a 403 approval_required that the engine's strict parser
//     reads (parsePersonalAgentApprovalRequired, on the chain of the run);
//  3. the operation matches the run's statement of what it buys, compared as
//     Scout's body compares an offer with the catalogue before it asks the
//     wallet (agent/body.mjs, startPurchase): the amount, the item and the
//     quantity, the token, the payee, and the company and the shop;
//  4. for a payment: the wallet approved that very operation (its id and
//     revision) through this interface, and it has not been paid through it;
//  5. the bounds: at most `approvalsPerScenario` approvals and
//     `paymentsPerScenario` payments for one scenario name, and at most
//     `total` approvals and payments in all. The scenario name is chosen by
//     the sandboxed process, so the per-scenario bound only tidies a well
//     behaved run; the total is the limit that holds against a loop.
// Then, as Scout's body does (askWalletToApprove, askWalletToPay), the
// engine's module builds the wallet request (buildWalletRequests), the wallet
// is asked through Scout's wallet seam, and the module's handBack writes what
// goes back to the shop: the Poppy-Approval header with this project's three
// signature members (encodePoppyApproval), or the JSON body
// { "transaction": "0x…" }. The payment is followed with
// wallet_getCallsStatus until it is included.
//
// The wallet is any implementation of the wallet seam (agent/wallet-seam.mjs):
// in the offline run the stand-in wallet; in the real mode (real-run.mjs, slice
// p32-6g), Scout's WalletConnect seam (agent/walletconnect-wallet.mjs). Every
// request handed to the wallet is recorded by scenario and purpose, for the
// comparison with Scout; a refused request is recorded nowhere but in the
// refusals. Every payment the wallet reported included is recorded in
// `payments` with the engine's reading of its operation, for the real mode's
// own reading of the transaction (slice p32-6g).

import http from 'node:http';
import { AgentPaymentRefusal, createPersonalAgentProtocol, parsePersonalAgentApprovalRequired } from '../../../../demo/agent-purchase/engine.mjs';
import { assertWallet, readWalletAnswer } from '../../../../demo/agent-purchase/agent/wallet-seam.mjs';
import { loopbackRefusal } from '../x402-reference/loopback-policy.mjs';
import { recordOf } from './compare.mjs';

const MAX_BODY_BYTES = 64 * 1024;
/**
 * How long a request refused for its Host or Origin header is given to
 * deliver the body it announced, before it is answered (slice p32-6f; see
 * serveWalletInterface).
 */
export const REFUSED_BODY_WAIT_MS = 300;
const SCENARIO = /^[a-z0-9-]{1,64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const sameAddress = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * Checks a statement of what a run buys and returns a frozen copy:
 * { company, shop, item, quantity (a positive integer), amount (a positive
 * bigint, in the token's smallest unit), token, payee (addresses) }.
 */
export function purchaseStatement({ company, shop, item, quantity, amount, token, payee } = {}) {
  for (const [name, value] of [['company', company], ['shop', shop], ['item', item]]) {
    if (typeof value !== 'string' || value === '') throw new Error(`The statement of the purchase needs the ${name} as text.`);
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('The statement of the purchase needs a quantity of 1 or more.');
  if (typeof amount !== 'bigint' || amount <= 0n) throw new Error('The statement of the purchase needs the amount as a positive bigint.');
  if (!ADDRESS.test(token ?? '') || !ADDRESS.test(payee ?? '')) throw new Error('The statement of the purchase needs the token and the payee as addresses.');
  return Object.freeze({ company, shop, item, quantity, amount, token, payee });
}

/**
 * What differs between an operation (as parsePersonalAgentApprovalRequired
 * reads it) and the statement: null when nothing does, otherwise one phrase.
 * It compares what Scout's body compares (agent/body.mjs, startPurchase):
 * the amount, the item and the quantity, the token, the payee, and the
 * company and the shop. The chain is compared by the parser itself.
 */
export function purchaseMismatch(op, statement) {
  if (op.amount !== statement.amount) return `it asks ${op.amount} where this run buys for ${statement.amount}, in the token's smallest unit`;
  if (op.item !== statement.item || op.quantity !== BigInt(statement.quantity)) return 'the item or the quantity differs';
  if (!sameAddress(op.token, statement.token)) return 'it asks for another token';
  if (!sameAddress(op.payee, statement.payee)) return 'it names another payee';
  if (op.company !== statement.company || op.shop !== statement.shop) return 'it names another company or shop';
  return null;
}

function checkLimits(limits) {
  const { approvalsPerScenario, paymentsPerScenario, total } = limits ?? {};
  if (![approvalsPerScenario, paymentsPerScenario, total].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('The wallet interface needs its bounds: approvalsPerScenario, paymentsPerScenario and total, each a whole number.');
  }
  return Object.freeze({ approvalsPerScenario, paymentsPerScenario, total });
}

/**
 * The wallet interface itself, without HTTP.
 *
 * @param {object} options
 * @param {object} options.wallet an implementation of the wallet seam
 * @param {bigint} [options.chainId]
 * @param {() => number} options.clock Unix seconds
 * @param {object} options.purchase what the run buys (purchaseStatement)
 * @param {{ approvalsPerScenario: number, paymentsPerScenario: number, total: number }} options.limits
 * @param {{ attempts: number, intervalMs: number }} [options.statusPolls] how long to follow the payment
 */
export function createWalletInterface({ wallet, chainId = 11155111n, clock, purchase, limits, statusPolls = { attempts: 60, intervalMs: 2000 } }) {
  assertWallet(wallet);
  if (typeof clock !== 'function') throw new Error('The wallet interface needs a clock.');
  const statement = purchaseStatement(purchase);
  const bounds = checkLimits(limits);
  const chain = `eip155:${chainId}`;
  const module = createPersonalAgentProtocol({ chainId });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** scenario -> purpose -> the requests handed to the wallet */
  const records = {};
  /** scenario -> purpose -> how many times the wallet was asked */
  const asked = {};
  let askedInAll = 0;
  /** operation id + revision -> 'approved' | 'paid' */
  const operations = new Map();
  const refusals = [];
  /** Every payment the wallet reported included: { scenario, operationId, revision, op, payer, transaction }. */
  const payments = [];

  async function payer() {
    const accounts = await wallet.accounts();
    const mine = (accounts ?? []).find((a) => typeof a === 'string' && a.startsWith(`${chain}:`));
    if (!mine) throw new AgentPaymentRefusal(`The wallet has no account on ${chain} in this session.`);
    return mine.slice(chain.length + 1);
  }

  async function ask(request) {
    return readWalletAnswer(await wallet.request({ chainId: chain, method: request.method, params: request.params }));
  }

  /**
   * Every check that comes before the wallet (points 2 to 5 above). Answers
   * the request to hand to the wallet and its context, or throws
   * AgentPaymentRefusal. Counts the ask only when every check held.
   */
  async function prepare(scenario, answer, purpose) {
    if (answer?.status !== 403) throw new AgentPaymentRefusal(`The answer is HTTP ${answer?.status}, not the shop's 403 approval_required.`);
    const op = parsePersonalAgentApprovalRequired(answer.body, chainId);
    const mismatch = purchaseMismatch(op, statement);
    if (mismatch) throw new AgentPaymentRefusal(`The operation does not match what this run buys (${mismatch}).`);
    const key = `${op.operationId} ${op.revision}`;
    if (purpose === 'pay' && operations.get(key) !== 'approved') {
      throw new AgentPaymentRefusal(
        operations.get(key) === 'paid' ? `Operation ${op.operationId} has been paid through this interface already.` : `The wallet has not approved operation ${op.operationId} through this interface.`,
      );
    }
    if (purpose === 'approve' && operations.has(key)) throw new AgentPaymentRefusal(`The wallet has approved operation ${op.operationId} through this interface already.`);
    const done = asked[scenario]?.[purpose] ?? 0;
    const perScenario = purpose === 'approve' ? bounds.approvalsPerScenario : bounds.paymentsPerScenario;
    if (done >= perScenario) throw new AgentPaymentRefusal(`The bound of ${perScenario} ${purpose === 'approve' ? 'approval(s)' : 'payment(s)'} for scenario ${scenario} is reached.`);
    if (askedInAll >= bounds.total) throw new AgentPaymentRefusal(`The bound of ${bounds.total} approvals and payments in all is reached.`);
    const context = { payer: await payer(), now: clock() };
    const request = module.buildWalletRequests(answer, context).find((r) => r.purpose === purpose);
    asked[scenario] ??= {};
    asked[scenario][purpose] = done + 1;
    askedInAll += 1;
    (records[scenario] ??= {})[purpose] ??= [];
    records[scenario][purpose].push(recordOf(request));
    return { request, context, key, op };
  }

  function refused(scenario, purpose, error) {
    if (!(error instanceof AgentPaymentRefusal)) throw error;
    const refusal = `The wallet was not asked: ${error.message}`;
    refusals.push({ scenario, purpose, refusal });
    return { ok: false, refusal };
  }

  return {
    records,
    refusals,
    payments,
    asked: () => askedInAll,
    /** The approval: { ok: true, headers } with the Poppy-Approval header, or { ok: false, refusal }. */
    async approve(scenario, answer) {
      let prepared;
      try {
        prepared = await prepare(scenario, answer, 'approve');
      } catch (error) {
        return refused(scenario, 'approve', error);
      }
      const { request, context, key } = prepared;
      const signed = await ask(request);
      if (!signed.ok) return { ok: false, refusal: `The wallet did not sign the approval: ${signed.message}` };
      operations.set(key, 'approved');
      return { ok: true, headers: module.handBack(answer, request, signed.result, context).headers };
    },
    /** The payment: { ok: true, json, status } with the transaction hash, or { ok: false, refusal }. */
    async pay(scenario, answer) {
      let prepared;
      try {
        prepared = await prepare(scenario, answer, 'pay');
      } catch (error) {
        return refused(scenario, 'pay', error);
      }
      const { request, context, key, op } = prepared;
      const sent = await ask(request);
      if (!sent.ok) return { ok: false, refusal: `The wallet did not pay: ${sent.message}` };
      // From here a transaction may exist, so the operation is never paid through this interface again.
      operations.set(key, 'paid');
      const id = sent.result?.id;
      if (typeof id !== 'string') return { ok: false, refusal: 'The wallet accepted the payment but gave no batch id to follow it by.' };
      let status = null;
      for (let attempt = 0; attempt < statusPolls.attempts; attempt += 1) {
        const polled = await ask({ method: 'wallet_getCallsStatus', params: [id] });
        if (!polled.ok) return { ok: false, refusal: `The wallet could not say what became of the payment: ${polled.message}` };
        if (polled.result?.status === 200 || polled.result?.status === 500) {
          status = polled.result;
          break;
        }
        await sleep(statusPolls.intervalMs);
      }
      if (!status) return { ok: false, refusal: 'The payment was not included while the wrapper waited for it.' };
      const transaction = status.receipts?.[0]?.transactionHash;
      if (typeof transaction !== 'string') return { ok: false, refusal: 'The wallet reported the payment without its transaction.' };
      payments.push({ scenario, operationId: op.operationId, revision: op.revision, op, payer: context.payer, transaction });
      return { ok: true, status: status.status, json: module.handBack(answer, request, transaction, context).json };
    },
  };
}

/**
 * Serves a wallet interface to the driver on 127.0.0.1, at a port the system
 * picks. `beforeRequest(scenario, purpose)` and `afterRequest(scenario,
 * purpose)` let the runner set the stand-in wallet's behaviour for a negative
 * control and clear it again (a real wallet has none); `onRequest` is told of
 * every request: { accepted, host, origin, purpose, scenario, refusal }.
 */
export async function serveWalletInterface(walletInterface, { beforeRequest = () => {}, afterRequest = () => {}, onRequest = () => {} } = {}) {
  let port = 0;
  const server = http.createServer((req, res) => {
    const send = (status, body, extra = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
      res.end(JSON.stringify(body));
    };
    const seen = { host: req.headers.host ?? null, origin: req.headers.origin ?? null };
    // Before anything else, on the headers alone: the Host and Origin rule (x402-reference/loopback-policy.mjs).
    const notLocal = loopbackRefusal(req.rawHeaders, port);
    if (notLocal) {
      onRequest({ accepted: false, ...seen, purpose: null, scenario: null, refusal: notLocal });
      // Slice p32-6f. The refusal is decided, and the runner told, before any
      // byte of the body is taken. The 403 itself is sent only once the body
      // the request announced has arrived and been thrown away, or after
      // REFUSED_BODY_WAIT_MS, whichever comes first: answering at once and
      // closing made the operating system reset the connection when the body
      // arrived afterwards, and the caller could then lose the 403 (the
      // offline check met that once in 40 runs). No byte of the body is kept
      // or looked at.
      let answered = false;
      const answer = () => {
        if (answered) return;
        answered = true;
        clearTimeout(timer);
        send(403, { ok: false, refusal: `The wallet interface refused: ${notLocal}. Its body was not looked at, and the wallet was not asked.` }, { Connection: 'close' });
      };
      const timer = setTimeout(answer, REFUSED_BODY_WAIT_MS);
      req.resume();
      req.on('end', answer);
      req.on('error', answer);
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on('end', async () => {
      const purpose = req.url === '/approve' ? 'approve' : req.url === '/pay' ? 'pay' : null;
      if (req.method !== 'POST' || purpose === null) return send(404, { ok: false, refusal: 'The wallet interface answers POST /approve and POST /pay only.' });
      if (size > MAX_BODY_BYTES) return send(413, { ok: false, refusal: 'The request is larger than 64 KiB.' });
      let input;
      try {
        input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return send(400, { ok: false, refusal: 'The request is not JSON.' });
      }
      const { scenario, answer } = input ?? {};
      if (typeof scenario !== 'string' || !SCENARIO.test(scenario)) return send(400, { ok: false, refusal: 'The request names no scenario.' });
      if (typeof answer !== 'object' || answer === null || !Number.isInteger(answer.status) || typeof answer.body !== 'object') {
        return send(400, { ok: false, refusal: 'The request carries no shop answer { status, headers, body }.' });
      }
      onRequest({ accepted: true, ...seen, purpose, scenario, refusal: null });
      beforeRequest(scenario, purpose);
      try {
        const result = await walletInterface[purpose](scenario, { status: answer.status, headers: answer.headers ?? {}, body: answer.body });
        send(200, result);
      } catch (error) {
        send(500, { ok: false, refusal: `The wallet interface met an error it did not expect: ${error?.message ?? error}` });
      } finally {
        afterRequest(scenario, purpose);
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: 0, host: '127.0.0.1' }, resolve);
  });
  port = server.address().port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
// demo:agent-purchase end
