// The driver of slice p32-6e (see README.md in this folder): this project's
// code that runs INSIDE the sandbox, in the same process as the community
// agent, and makes the unchanged agent carry purchases from the demonstration
// shop. Plain Node, no demonstration import and no engine: the sandbox lets
// this process read only the run folder, the Node installation and the
// agent's clone. The runner copies this file and shim.mjs into the run folder
// and starts it with one argument, a JSON plan.
//
// What it does, in order:
//  1. replaces the process's global fetch with one that throws, so that the
//     agent can reach nothing but the function it is given (shim.mjs);
//  2. loads the agent's src/agent.ts and src/operations.ts from the clone by
//     absolute path, with Node's built-in type stripping (nothing installed,
//     nothing copied, nothing changed);
//  3. runs the scenarios of the plan one after the other and prints one line
//     "EVENT <json>" for each thing that happened, for the runner to check.
//
// The agent is given a fresh ES256 key of its own, made here (its identity
// for the Session tokens it signs; the shop verifies none). It is never given
// the user's key, the wallet, or anything that signs for the user: the
// approval and the payment come from the wallet interface in the runner's
// process (bridge.mjs), which this driver reaches over HTTP on 127.0.0.1. The
// header that carries the approval is built there by this project's engine;
// the driver passes it to the agent's Session.fetch as an ordinary request
// header, without the agent's own `approval` option, so that the agent
// forwards it untouched (its session.ts, lines 366 and 405-406).
//
// Some scenarios act as a misbehaving process in this sandbox could: they
// send the wallet interface an altered operation, more requests than its
// bounds allow, or requests with another Host header or an Origin header,
// and expect it to refuse them before the wallet is asked.
//
// The waits (slice p32-6g, for the real mode, where a person reads each card
// on the phone and passes the fingerprint):
//  - The requests to the wallet interface are written with node:http, not
//    with fetch (postToWalletInterface in shim.mjs). Node's fetch (undici
//    7.29.1 in Node v24.21.0; its bundled internal/deps/undici/undici.js,
//    read from the binary, sets the Client's headersTimeout and bodyTimeout
//    to 3e5 when none is given) gives up on an answer whose headers take more
//    than 300 seconds, and Node offers no public way to change that for its
//    own fetch. node:http with `agent: false` makes a plain Agent with no
//    timeout (lib/_http_client.js) and sets none on the socket unless asked,
//    so each request here has exactly one deadline, its own, from the plan
//    (walletWaitMs, set by the runner above the wallet interface's own worst
//    case). The Host header node:http writes is "127.0.0.1:<port>" and it
//    writes no Origin, as the wallet interface's rule needs.
//  - The payment is handed in again, as Scout's body does (agent/body.mjs,
//    handIn), while the shop answers 409 with the order still "approved"
//    because its node cannot see the transaction yet: at most
//    handInWait.attempts times in all, handInWait.intervalMs apart (the plan
//    carries Scout's HAND_IN_WAIT in the real mode).

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createShopFetch, postToWalletInterface } from './shim.mjs';

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (!Number.isSafeInteger(plan.handInWait?.attempts) || plan.handInWait.attempts < 1 || !Number.isSafeInteger(plan.handInWait?.intervalMs) || plan.handInWait.intervalMs < 0) {
  throw new Error('the plan gives no handInWait { attempts, intervalMs }');
}

function emit(kind, data = {}) {
  console.log(`EVENT ${JSON.stringify({ kind, ...data })}`);
}

// 1. The global fetch throws; the platform's fetch is kept for the shim only (the wallet interface is reached with node:http).
const realFetch = globalThis.fetch;
let globalFetchCalls = 0;
globalThis.fetch = async (input) => {
  globalFetchCalls += 1;
  throw new Error(`The global fetch is disabled in this process (asked for ${String(input)}).`);
};

// 2. The community agent, by absolute path.
const agentModule = await import(pathToFileURL(path.join(plan.cloneDir, 'src', 'agent.ts')).href);
const ops = await import(pathToFileURL(path.join(plan.cloneDir, 'src', 'operations.ts')).href);
const { PoppyAgent } = agentModule;
emit('loaded', { files: ['src/agent.ts', 'src/operations.ts'], node: process.version });

const shopFetch = createShopFetch({ names: plan.names, realFetch, record: (entry) => emit('request', entry) });
const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
const signingKey = { privateKey, kid: 'p32-6e-run-key' };
const OPERATIONS = { operations: { version: ops.OPERATIONS_EXTENSION.version } };

function makeAgent({ extensions = OPERATIONS, fetch = shopFetch } = {}) {
  return new PoppyAgent({ clientId: plan.clientId, signingKey, ...(fetch ? { fetch } : {}), extensions });
}

const at = (name, p) => `https://${name}${p}`;
const JSON_HEADERS = { 'content-type': 'application/json' };
const orderBody = JSON.stringify(plan.order);

async function read(response) {
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  return { status: response.status, body, text };
}

/** The shop's 403 answer rebuilt from the agent's own reading of the operation (the five members it keeps). */
function wireAnswer(op) {
  const operation = { operation_id: op.operationId, revision: op.revision };
  if (op.summary !== undefined) operation.summary = op.summary;
  if (op.terms !== undefined) operation.terms = op.terms;
  operation.expires_at = op.expiresAt;
  return { status: 403, headers: {}, body: { error: 'approval_required', operation } };
}

/**
 * Asks the wallet interface (outside the sandbox) for the approval or the
 * payment. A refusal throws, unless the scenario expects one
 * (expectRefusal), when the answer is returned for the runner to check.
 */
async function wallet(purpose, scenario, answer, { expectRefusal = false } = {}) {
  const response = await postToWalletInterface(plan.walletOrigin, purpose, { scenario, answer }, plan.walletWaitMs?.[purpose]);
  const result = JSON.parse(response.text);
  emit('wallet', { scenario, purpose, httpStatus: response.status, ok: result.ok === true, refusal: result.refusal ?? null, headers: result.headers ?? null, json: result.json ?? null, expectRefusal });
  if (result.ok !== true && !expectRefusal) throw new Error(`the wallet interface refused: ${result.refusal}`);
  return result;
}

/** The last shop answer with an operation that the agent read, for the controls that go to the wallet interface without the shop. */
let lastAnswer = null;

/** One request to the wallet interface written with node:http, so that its Host and Origin headers are exactly as given. */
function notLocalRequest(headers) {
  const { hostname, port } = new URL(plan.walletOrigin);
  const body = JSON.stringify({ scenario: 'not-local', answer: lastAnswer });
  return new Promise((resolve) => {
    const req = http.request(
      { host: hostname, port: Number(port), method: 'POST', path: '/approve', setHost: false, headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, refusal: parsed?.refusal ?? null });
        });
      },
    );
    req.on('error', (error) => resolve({ status: null, refusal: null, error: error.message }));
    req.end(body);
  });
}

/** Discovers the company, opens an anonymous session (the shop has no sign-in) and starts one Path 1 order. */
async function startOrder(scenario, session) {
  const response = await session.fetch(at(session.company.domain, '/orders'), { method: 'POST', headers: JSON_HEADERS, body: orderBody });
  const op = await ops.operationFromResponse(response);
  const raw = await read(response);
  if (op !== undefined) lastAnswer = wireAnswer(op);
  emit('offer', {
    scenario,
    status: raw.status,
    body: raw.body,
    agentOperation: op === undefined ? null : { operationId: op.operationId, revision: op.revision, summary: op.summary, terms: op.terms, expiresAt: op.expiresAt },
    expiredForAgent: op === undefined ? null : ops.isOperationExpired(op),
    rebuiltSame: op === undefined ? null : JSON.stringify(raw.body) === JSON.stringify(wireAnswer(op).body),
  });
  return { op, raw };
}

async function handIn(scenario, step, session, target, { headers = {}, body, approval } = {}) {
  const response = await session.fetch(at(session.company.domain, target), {
    method: 'POST',
    headers: { ...JSON_HEADERS, ...headers },
    ...(body === undefined ? {} : { body }),
    ...(approval === undefined ? {} : { approval }),
  });
  const raw = await read(response);
  emit('answer', { scenario, step, status: raw.status, body: raw.body });
  return raw;
}

async function openSession(scenario, agent, name) {
  const company = await agent.discover(name);
  emit('discovered', {
    scenario,
    domain: company.domain,
    identifier: company.identifier,
    protocolVersion: company.protocolVersion,
    declaredVersion: company.declaredVersion,
    issuer: company.oauth === undefined ? null : company.oauth.issuer,
    apis: company.apis.map((a) => `${a.type} ${a.url}`),
    operations: company.operations ?? null,
  });
  const session = agent.anonymousUser(company).session();
  emit('session', { scenario, operationsVersion: session.operationsVersion ?? null, signedIn: session.signedIn });
  return session;
}

const scenarios = {
  /** Without the wrapper the agent reaches nothing: plain http and the loopback address are refused, and the global fetch is off. */
  async unwrapped() {
    const before = globalFetchCalls;
    const tries = [
      ['http, no fetch given', () => makeAgent({ fetch: null }).discover(plan.plainShopOrigin)],
      ['https to the loopback address, with the wrapper', () => makeAgent().discover(plan.plainShopOrigin.replace(/^http:/, 'https:'))],
      ['the name, no fetch given (the global fetch)', () => makeAgent({ fetch: null }).discover(plan.mainName)],
    ];
    for (const [what, fn] of tries) {
      try {
        await fn();
        emit('unwrapped', { what, refused: false });
      } catch (error) {
        emit('unwrapped', { what, refused: true, error: String(error?.message ?? error) });
      }
    }
    emit('unwrapped-total', { globalFetchCalls: globalFetchCalls - before });
  },

  /** The purchase: discover, open a session, read the catalogue, start the order, approve, pay, read the receipt. */
  async purchase(session) {
    const catalogue = await read(await session.fetch(at(plan.mainName, '/catalogue')));
    emit('catalogue', { status: catalogue.status, company: catalogue.body?.company ?? null, items: catalogue.body?.items?.length ?? null });
    const { op, raw } = await startOrder('purchase', session);
    if (op === undefined) throw new Error(`the shop did not return an operation (HTTP ${raw.status})`);
    if (ops.isOperationExpired(op)) throw new Error('the operation had expired when the agent read it');
    const answer = wireAnswer(op);
    const approval = await wallet('approve', 'purchase', answer);
    const approved = await handIn('purchase', 'approval', session, '/orders', { headers: approval.headers, body: orderBody });
    if (approved.status !== 200) throw new Error(`the shop did not accept the approval (HTTP ${approved.status})`);
    const payment = await wallet('pay', 'purchase', answer);
    const target = `/orders/${encodeURIComponent(op.operationId)}`;
    let paid = await handIn('purchase', 'payment', session, target, { body: JSON.stringify(payment.json) });
    // Handed in again while the shop's node cannot see the transaction yet (see the header).
    const wait = plan.handInWait;
    for (let attempt = 2; attempt <= wait.attempts && paid.status === 409 && paid.body?.state === 'approved'; attempt += 1) {
      emit('hand-in-again', { scenario: 'purchase', attempt, attempts: wait.attempts, intervalMs: wait.intervalMs, reason: paid.body?.reason ?? null });
      await new Promise((resolve) => setTimeout(resolve, wait.intervalMs));
      paid = await handIn('purchase', 'payment', session, target, { body: JSON.stringify(payment.json) });
    }
    if (paid.status !== 200) throw new Error(`the shop did not accept the payment (HTTP ${paid.status})`);
    const receipt = await read(await session.fetch(at(plan.mainName, `/orders/${encodeURIComponent(op.operationId)}/receipt`)));
    emit('receipt', { scenario: 'purchase', status: receipt.status, body: receipt.body });
    // The same approval once more, after the payment: the shop must answer as the first time, and not ask for a payment again.
    await handIn('purchase', 'approval-again', session, '/orders', { headers: approval.headers, body: orderBody });
  },

  /** The agent's own approval call, without this project's header: it can carry only the standard members. */
  async 'own-approval'(session) {
    const { op } = await startOrder('own-approval', session);
    const own = ops.userApproval(op, { inputType: 'tap' });
    emit('own-approval-written', { header: ops.approvalHeader(own, session.operationsVersion) });
    await handIn('own-approval', 'approval', session, '/orders', { body: orderBody, approval: own });
  },

  /** This project's header AND the agent's own approval option: the agent writes its own over ours. */
  async 'both-approvals'(session) {
    const { op } = await startOrder('both-approvals', session);
    const ours = await wallet('approve', 'both-approvals', wireAnswer(op));
    await handIn('both-approvals', 'approval', session, '/orders', { headers: ours.headers, body: orderBody, approval: ops.userApproval(op, { inputType: 'tap' }) });
  },

  /** The transport changes the amount before the wallet interface sees the terms: the interface refuses, and nothing goes to the shop. */
  async 'transport-alters-amount'(session) {
    const { op } = await startOrder('transport-alters-amount', session);
    const altered = structuredClone(wireAnswer(op));
    altered.body.operation.terms.payment.amount = plan.alteredAmount;
    const refused = await wallet('approve', 'transport-alters-amount', altered, { expectRefusal: true });
    if (refused.ok) await handIn('transport-alters-amount', 'approval', session, '/orders', { headers: refused.headers, body: orderBody });
  },

  /** The wallet signs another payee than the one it was asked to (the stand-in's signOtherTerms, set by the runner). */
  async 'wallet-signs-other-payee'(session) {
    const { op } = await startOrder('wallet-signs-other-payee', session);
    const approval = await wallet('approve', 'wallet-signs-other-payee', wireAnswer(op));
    await handIn('wallet-signs-other-payee', 'approval', session, '/orders', { headers: approval.headers, body: orderBody });
  },

  /** The approval sent to /orders/<id>, where the shop does not take it. */
  async 'approval-at-order-path'(session) {
    const { op } = await startOrder('approval-at-order-path', session);
    const approval = await wallet('approve', 'approval-at-order-path', wireAnswer(op));
    await handIn('approval-at-order-path', 'approval', session, `/orders/${encodeURIComponent(op.operationId)}`, { headers: approval.headers });
  },

  /** A good approval, then a payment to another payee (the stand-in's payOtherCalls, set by the runner). */
  async 'wallet-pays-other-payee'(session) {
    const { op } = await startOrder('wallet-pays-other-payee', session);
    const answer = wireAnswer(op);
    const approval = await wallet('approve', 'wallet-pays-other-payee', answer);
    const approved = await handIn('wallet-pays-other-payee', 'approval', session, '/orders', { headers: approval.headers, body: orderBody });
    if (approved.status !== 200) throw new Error(`the shop did not accept the approval (HTTP ${approved.status})`);
    const payment = await wallet('pay', 'wallet-pays-other-payee', answer);
    await handIn('wallet-pays-other-payee', 'payment', session, `/orders/${encodeURIComponent(op.operationId)}`, { body: JSON.stringify(payment.json) });
  },

  /** The bounds: one approval (asked), the same approval again, then a second operation in the same scenario. */
  async 'over-bound'(session) {
    const { op: first } = await startOrder('over-bound', session);
    await wallet('approve', 'over-bound', wireAnswer(first));
    await wallet('approve', 'over-bound', wireAnswer(first), { expectRefusal: true });
    const { op: second } = await startOrder('over-bound', session);
    await wallet('approve', 'over-bound', wireAnswer(second), { expectRefusal: true });
  },

  /** Straight to the wallet interface, without the shop: the last operation, with another payee. */
  async 'interface-other-payee'(session) {
    const answer = structuredClone(lastAnswer);
    answer.body.operation.terms.payment.payee = plan.otherPayee;
    await wallet('approve', 'interface-other-payee', answer, { expectRefusal: true });
  },

  /** Straight to the wallet interface, without the shop: the last operation, for a larger amount. */
  async 'interface-larger-amount'(session) {
    const answer = structuredClone(lastAnswer);
    answer.body.operation.terms.payment.amount = plan.largerAmount;
    await wallet('approve', 'interface-larger-amount', answer, { expectRefusal: true });
  },

  /** A new operation once the run's bound in all has been used up. */
  async 'total-bound'(session) {
    const { op } = await startOrder('total-bound', session);
    await wallet('approve', 'total-bound', wireAnswer(op), { expectRefusal: true });
  },

  /** Requests to the wallet interface as a web page would make them: another Host, or an Origin header. */
  async 'not-local'(session) {
    const { host, port } = new URL(plan.walletOrigin);
    for (const [what, headers] of [
      ['Host localhost:<port>', { host: `localhost:${port}` }],
      ['Host of another name', { host: `rebind.example:${port}` }],
      ['an Origin header', { host, origin: 'https://page.example' }],
      ['Origin: null', { host, origin: 'null' }],
    ]) {
      emit('not-local', { what, ...(await notLocalRequest(headers)) });
    }
  },
};

/** Two scenarios that need an agent or a company of their own: no declaration, and an extension the document does not list. */
const ownSessions = {
  /** An agent that does not list the Operations extension, so it declares nothing. */
  'no-declaration': () => openSession('no-declaration', makeAgent({ extensions: {} }), plan.mainName),
  /** The extension listed by the agent but not by the discovery document, so the agent declares nothing (session.ts lines 91-105). */
  'not-listed': () => openSession('not-listed', makeAgent(), plan.otherName),
};

let failures = 0;
let mainSession = null;
for (const name of plan.scenarios) {
  emit('scenario', { scenario: name });
  try {
    if (name === 'unwrapped') {
      await scenarios.unwrapped();
    } else if (ownSessions[name]) {
      const session = await ownSessions[name]();
      await startOrder(name, session);
    } else {
      mainSession ??= await openSession('purchase', makeAgent(), plan.mainName);
      await scenarios[name](mainSession);
    }
    emit('scenario-done', { scenario: name });
  } catch (error) {
    failures += 1;
    emit('scenario-error', { scenario: name, error: String(error?.stack ?? error).split('\n').slice(0, 3).join(' | ') });
  }
}
emit('driver-done', { failures, globalFetchCalls });
console.log(`DRIVER DONE ${failures === 0 ? 'ok' : `${failures} scenario(s) failed`}`);
process.exitCode = failures === 0 ? 0 : 1;
