// Small shared pieces of the demonstration's checks: the pass and fail
// counter (the runner reads the closing "N passed, M failed" line), plain
// HTTP to the shop on loopback, and a "raw agent" that speaks to the shop
// directly with the engine's modules, so a check can play a dishonest agent
// that does not go through Scout's body.

import { createPersonalAgentProtocol, createX402ExactProtocol } from '../engine.mjs';

export function createCounter(suite) {
  let passed = 0;
  let failed = 0;
  return {
    check(name, ok, detail = '') {
      if (ok) {
        passed += 1;
        console.log(`  ok    ${name}`);
      } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`);
      }
      return ok;
    },
    section(title) {
      console.log(`\n${title}`);
    },
    finish() {
      console.log(`\n${suite}: ${passed} passed, ${failed} failed`);
      process.exitCode = failed > 0 ? 1 : 0;
    },
  };
}

/** One HTTP request to the shop; answers { status, headers (lower-case names), body (parsed JSON or text) }. */
export async function http(url, method = 'GET', { headers = {}, json, text } = {}) {
  const response = await fetch(url, {
    method,
    headers: { ...headers, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: json !== undefined ? JSON.stringify(json) : text,
  });
  const raw = await response.text();
  let body = raw;
  try {
    body = raw ? JSON.parse(raw) : undefined;
  } catch {
    // Not JSON (the presenter's page): keep the text.
  }
  const plain = {};
  response.headers.forEach((value, name) => {
    plain[name] = value;
  });
  return { status: response.status, headers: plain, body };
}

export const personalAgent = createPersonalAgentProtocol();
export const x402 = createX402ExactProtocol();

/**
 * The declaration of version 3 of the Operations extension, which the shop
 * needs on Path 1 since phase 32 slice p32-6c (shop/poppy-extensions.mjs).
 */
export const DECLARES_OPERATIONS = Object.freeze({ 'Poppy-Extensions': '"operations";v="3"' });

/** Starts an order directly, as any HTTP client could, declaring the Operations extension. */
export async function startOrder(world, itemId, quantity, path) {
  const request = { item_id: itemId, quantity, path };
  const answer = await http(`${world.url}/orders`, 'POST', { headers: DECLARES_OPERATIONS, json: request });
  const id = path === 1 ? answer.body?.operation?.operation_id : answer.body?.order_id;
  return { id, answer, request };
}

/**
 * Path 1, handing in an approval as the Operations extension has it: the
 * request that started the order (`started`, from startOrder), repeated with
 * the approval's headers. `request` replaces the repeated body when a check
 * sends another one.
 */
export async function handInApproval(world, started, approval, { request = started.request, headers = DECLARES_OPERATIONS } = {}) {
  return http(`${world.url}/orders`, 'POST', { headers: { ...headers, ...approval }, json: request });
}

/** Asks the (stand-in) wallet, as an agent would, and returns the result or throws with the refusal. */
export async function ask(world, request) {
  const answer = await world.wallet.request({ chainId: 'eip155:11155111', method: request.method, params: request.params });
  if (!answer.ok) throw new Error(`wallet refused: ${answer.message}`);
  return answer.result;
}

/**
 * Path 1, the approval: builds it with the module from `offerBody` (the
 * shop's offer, possibly changed by a dishonest agent), has the stand-in
 * wallet sign it, and returns the Poppy-Approval headers.
 */
export async function approvalHeaders(world, offerBody) {
  const answer = { status: 403, headers: {}, body: offerBody };
  const context = { payer: world.wallet.account, now: world.clock() };
  const [approve] = personalAgent.buildWalletRequests(answer, context);
  const signature = await ask(world, approve);
  return personalAgent.handBack(answer, approve, signature, context).headers;
}

/** Path 1, the payment the account sends itself; returns the transaction hash. */
export async function payWithWallet(world, offerBody) {
  const answer = { status: 403, headers: {}, body: offerBody };
  const context = { payer: world.wallet.account, now: world.clock() };
  const [, pay] = personalAgent.buildWalletRequests(answer, context);
  const { id } = await ask(world, pay);
  const status = await ask(world, { method: 'wallet_getCallsStatus', params: [id] });
  return status.receipts[0].transactionHash;
}

/** Path 2, the signed authorisation; returns the PAYMENT-SIGNATURE headers. */
export async function authorizationHeaders(world, offerAnswer, nonceByte = 7) {
  const answer = { status: offerAnswer.status, headers: offerAnswer.headers, body: offerAnswer.body };
  const now = world.clock();
  const context = { payer: world.wallet.account, now, nonce: new Uint8Array(32).fill(nonceByte), window: { validAfter: now - 30, validBefore: now + 60 } };
  const [request] = x402.buildWalletRequests(answer, context);
  const signature = await ask(world, request);
  return x402.handBack(answer, request, signature, context).headers;
}
