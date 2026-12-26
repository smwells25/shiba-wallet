// Checks of the trial of a lost broadcast answer (--trial-cut-broadcast) as
// slice p32-1f of phase 32 repaired it, entirely offline.
//
// Every server here is a stand-in that this check starts on 127.0.0.1; no
// other network is reached, no WalletConnect library is loaded, and the only
// key is the company's key made at random inside this check and written to a
// temporary file outside the repository.
//
// What it proves:
//  - The cut (trials/cut-broadcast.mjs, sendThenCut) against servers that
//    behave in each of the ways a node can: it closes the connection when the
//    answer's status line and headers arrive, reads nothing of the answer,
//    and tells apart "answer began", "answered before the request was handed
//    over", "no answer in time", "closed without an answer", "cut while
//    sending" and "not sent". A server that reads the request whole, records
//    it and only then begins to answer slowly shows that the request arrived
//    whole before the cut.
//  - The cut of slice p32-1, which closed the connection on 'finish' (copied
//    below, for this check only), fails the check that the request was acted
//    on, against a server that acts on a request only when it begins to
//    answer and drops one whose client has gone; the new cut passes it.
//  - The company's real submitter with the real cut, over HTTP to a server
//    that passes the request to the stand-in node: one transaction signed,
//    the "outcome unknown" path (or "not sent" when nothing left this Mac),
//    nothing signed again; the shop finds the transaction by its hash.
//  - The run with the trial (walletconnect-run.mjs): when Scout stops before
//    the transaction is found, the run keeps looking for it by its hash within
//    its bounds, and says how the order ended; the verdict lines, word for
//    word, for each ending; the shop's "verified" line comes before the
//    company's "Signed" line; no line claims a transfer is being submitted
//    before a transaction is signed.
//  - An ordinary run with --settle (no trial; slice p32-3d): the same bounded
//    wait after Scout stops while the order still waits for its transaction,
//    with lines marked [run] that do not speak of a trial, for each ending
//    (found and paid, also after an inclusion slower than the shop's own
//    wait; found but not paid; not found after the window closed;
//    interrupted), and no wait at all in a run that completes in time, a run
//    without --settle, and a run whose order was refused.
//  - An ordinary run with --settle in which the node answers the broadcast
//    with an error and says to every question by hash that it does not know
//    the transaction (phase 33, slice p33-21b): the order is not refused; the
//    run keeps looking until the authorisation's window has closed, and the
//    order ends paid when the transaction is included inside the window,
//    "can no longer be paid" when it never is, or "not found yet" when the
//    run's questions run out first; the same when the questions by hash
//    fail. One transaction, one broadcast, in every case.
//  - A run with --settle whose shop reads through a node that cannot yet
//    serve the block that included the settlement (phase 33, slice p33-22c,
//    stand-ins/lagging-node.mjs): the order is never refused; the run's
//    lines say that the transaction was included and not yet confirmed, the
//    authorisation's window does not end the wait, and the order is paid
//    once the node serves the block; the trial's verdict for that ending.
//
// Robustness: no fixed sleep decides a check. Where the order of events
// matters, the check waits for the event itself (a server's record, a
// connection's close). The time limits passed to the cut are the behaviour
// under test ("no answer in time"), and are generous where they are not.
//
// Run from the repository root after `npm run build`:
//   node demo/agent-purchase/checks/check-agent-cut-broadcast.mjs

import fs from 'node:fs';
import net from 'node:net';
import nodeHttp from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SETTLEMENT_WAIT, X402_TIME_LIMIT } from '../agent/walletconnect-options.mjs';
import { createScriptedBrain } from '../agent/brains/scripted.mjs';
import { createAgentBody } from '../agent/body.mjs';
import { runAgent } from '../agent/loop.mjs';
import { decodeX402SettlementCall, evmAccountFromPrivateKey, formatRfc3339Utc, toHex } from '../engine.mjs';
import { CUT_OUTCOME_NAMES } from '../shop/sepolia-sending-node.mjs';
import { createSettlementSubmitter } from '../shop/settlement-submitter.mjs';
import { createStandInSendingNode } from '../stand-ins/sending-node.mjs';
import { createStandInWalletConnectClient } from '../stand-ins/walletconnect-client.mjs';
import { HEADER_NOT_FOUND, createLaggingNode } from '../stand-ins/lagging-node.mjs';
import { STAND_IN_PAYEE, createStandInWorld, manualClock } from '../stand-ins/world.mjs';
import { CUT_BROADCAST_OPTION, CUT_OUTCOMES, sendThenCut } from '../trials/cut-broadcast.mjs';
import { cutBroadcastVerdict, runWithWalletConnect } from '../walletconnect-run.mjs';
import { createCounter } from './harness.mjs';

const { check, section, finish } = createCounter('check-agent-cut-broadcast');
const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(FOLDER, '../..');
const closers = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const HOST = 'sepolia.node.stand-in.invalid';

// The company's key for these checks: 32 random bytes made now, written only to a temporary file outside the repository.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-purchase-cut-'));
let companyKey;
let companyAddress;
for (;;) {
  companyKey = new Uint8Array(nodeRandomBytes(32));
  try {
    companyAddress = evmAccountFromPrivateKey(companyKey, 'check').address;
    break;
  } catch {
    // Not a valid key: draw again.
  }
}
const KEY_HEX = toHex(companyKey).slice(2);
const keyFile = path.join(dir, 'company-key');
fs.writeFileSync(keyFile, `0x${KEY_HEX}\n`, { mode: 0o600 });
fs.chmodSync(keyFile, 0o600);
const leaksKey = (text) => String(text).toLowerCase().includes(KEY_HEX);

/** A body like the submitter's: one JSON-RPC eth_sendRawTransaction. */
const BODY = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'eth_sendRawTransaction', params: ['0x02' + 'ab'.repeat(150)] });

/** Resolves when `emitter` emits `name` (and `test` holds), at once if `already()` holds. */
function when(already, subscribe) {
  return new Promise((resolve) => {
    if (already()) resolve();
    else subscribe(resolve);
  });
}

/**
 * A stand-in node server on 127.0.0.1. Every request is read whole and
 * RECORDED before anything else happens; then `mode` decides:
 *  - 'answer': answers at once (status, headers and a body);
 *  - 'slow': begins to answer (status line and headers, flushed) and holds the body back until the connection
 *    closes; a body byte is written only if the connection is still open after `slowBodyAfter` (never, by default);
 *  - 'hold': never answers;
 *  - 'close': closes the connection without answering;
 *  - 'gate': waits for release(), then, if the connection is still open, ACTS on the request (counted in `acted`) and
 *    begins to answer; if the client has gone, it drops the request (counted in `dropped`). This is a front end that
 *    passes a request on only when it begins to answer.
 * `onRecorded(body)` is called with each recorded body before the mode acts (the checks pass the stand-in node there).
 */
async function standInServer(mode, { onRecorded = async () => {} } = {}) {
  const state = { mode, recorded: [], closedConnections: 0, acted: 0, dropped: 0, bodyBytesWritten: 0, listeners: new Set() };
  const changed = () => {
    for (const listener of [...state.listeners]) listener();
  };
  let release = null;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const server = nodeHttp.createServer((request, response) => {
    let connectionClosed = false;
    request.socket.once('close', () => {
      connectionClosed = true;
      state.closedConnections += 1;
      changed();
    });
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', async () => {
      const body = Buffer.concat(chunks).toString('utf8');
      state.recorded.push({ method: request.method, url: request.url, type: request.headers['content-type'], body, whole: request.complete });
      await onRecorded(body);
      changed();
      if (state.mode === 'answer') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ jsonrpc: '2.0', id: 9, result: '0x' + '11'.repeat(32), note: 'ANSWER-BODY-NEVER-READ' }));
      } else if (state.mode === 'slow') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.flushHeaders();
      } else if (state.mode === 'close') {
        request.socket.destroy();
      } else if (state.mode === 'gate') {
        await released;
        if (connectionClosed) {
          state.dropped += 1;
        } else {
          state.acted += 1;
          response.writeHead(200, { 'content-type': 'application/json' });
          response.flushHeaders();
        }
        changed();
      }
      // 'hold': nothing.
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  };
  closers.push(close);
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}/v3/StandInKeyStandInKey`,
    port: server.address().port,
    release,
    /** Resolves when `test()` holds, checked now and after every change of the server's state. */
    until(test) {
      return when(test, (resolve) => {
        const listener = () => {
          if (test()) {
            state.listeners.delete(listener);
            resolve();
          }
        };
        state.listeners.add(listener);
      });
    },
    close,
  };
}

/**
 * The cut of slice p32-1 (commit 0e89028, trials/cut-broadcast.mjs), copied
 * here only to show that it fails the new check: it closed the connection on
 * the request's 'finish' event, when the request's last bytes had been handed
 * to the operating system.
 */
function oldSendThenCut(url, body) {
  return new Promise((resolve) => {
    const payload = Buffer.from(body, 'utf8');
    let settled = false;
    const request = nodeHttp.request(new URL(url), {
      method: 'POST',
      agent: false,
      headers: { 'content-type': 'application/json', 'content-length': String(payload.length) },
    });
    const end = (handedOver) => {
      if (settled) return;
      settled = true;
      request.destroy();
      resolve({ handedOver });
    };
    request.on('finish', () => end(true));
    request.on('response', (response) => response.destroy());
    request.on('error', () => end(false));
    request.on('close', () => end(false));
    request.end(payload);
  });
}

/** A port on 127.0.0.1 with nothing listening: a server is opened there and closed again. */
async function closedPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const KEYS = ['answerBegan', 'connected', 'handedOver', 'outcome', 'reason'];

try {
  // -------------------------------------------------------------------------
  section('The cut: sendThenCut against stand-in servers on 127.0.0.1');
  {
    check(
      'the node connection keeps the same outcome names as the trial (CUT_OUTCOME_NAMES and CUT_OUTCOMES)',
      same([...CUT_OUTCOME_NAMES].sort(), Object.values(CUT_OUTCOMES).sort()) && CUT_OUTCOME_NAMES.length === 6,
      JSON.stringify(CUT_OUTCOME_NAMES),
    );

    // A server that answers at once.
    const answering = await standInServer('answer');
    const began = await sendThenCut(answering.url, BODY, { timeoutMs: 10_000 });
    check(
      'a node that answers: "answer began"; the request was handed over whole, then the answer began, then the connection was closed',
      began.outcome === CUT_OUTCOMES.ANSWER_BEGAN && began.connected && began.handedOver && began.answerBegan,
      JSON.stringify(began),
    );
    check(
      '  what it returns holds nothing of the answer: five members, no status, no header, no byte of the body',
      same(Object.keys(began).sort(), KEYS) && !JSON.stringify(began).includes('ANSWER-BODY-NEVER-READ') && !/200|application\/json/.test(JSON.stringify(began)),
      JSON.stringify(began),
    );
    check(
      '  its sentence says what is known and what is not',
      began.reason ===
        'the request was handed over whole, and the node began to answer (the status line and the headers of its answer arrived); the connection was then closed without reading the answer',
      began.reason,
    );
    check(
      '  the server received the request once, whole: POST, the path, JSON, the exact body',
      answering.state.recorded.length === 1 &&
        answering.state.recorded[0].whole &&
        answering.state.recorded[0].method === 'POST' &&
        answering.state.recorded[0].url === '/v3/StandInKeyStandInKey' &&
        answering.state.recorded[0].type === 'application/json' &&
        answering.state.recorded[0].body === BODY,
      JSON.stringify(answering.state.recorded.map((r) => [r.method, r.url, r.body.length])),
    );

    // A server that records the request whole and only then begins to answer, slowly (the body never comes).
    const slow = await standInServer('slow');
    let recordedWhenCut = null;
    const slowCut = sendThenCut(slow.url, BODY, { timeoutMs: 10_000 }).then((r) => {
      recordedWhenCut = slow.state.recorded.length;
      return r;
    });
    const slowResult = await slowCut;
    await slow.until(() => slow.state.closedConnections === 1);
    check(
      'a node that records the request and then begins to answer slowly: "answer began" as soon as the headers arrive, without waiting for the body',
      slowResult.outcome === CUT_OUTCOMES.ANSWER_BEGAN && slowResult.handedOver && slowResult.answerBegan,
      JSON.stringify(slowResult),
    );
    check(
      '  when the cut returned, the server had already recorded the request, whole and exact (the request arrived whole before the cut)',
      recordedWhenCut === 1 && slow.state.recorded[0].whole && slow.state.recorded[0].body === BODY,
      `${recordedWhenCut}`,
    );
    check('  the client then closed the connection while the server was still holding the body back', slow.state.closedConnections === 1);

    // A server that never answers.
    const holding = await standInServer('hold');
    const held = await sendThenCut(holding.url, BODY, { timeoutMs: 1500 });
    await holding.until(() => holding.state.closedConnections === 1);
    check(
      'a node that never answers: "no answer in time" after the time limit, an unknown outcome (the request was handed over whole)',
      held.outcome === CUT_OUTCOMES.NO_ANSWER_IN_TIME &&
        held.connected &&
        held.handedOver &&
        !held.answerBegan &&
        held.reason === 'the request was handed over whole, but the node did not begin to answer within 2 seconds, so the connection was closed',
      JSON.stringify(held),
    );
    check('  the server had the request whole, and the client closed the connection', holding.state.recorded.length === 1 && holding.state.recorded[0].body === BODY && holding.state.closedConnections === 1);

    // A server that closes the connection after reading the request, without answering.
    const closing = await standInServer('close');
    const closed = await sendThenCut(closing.url, BODY, { timeoutMs: 10_000 });
    check(
      'a node that closes the connection after the request, before any answer: "closed without an answer", an unknown outcome',
      closed.outcome === CUT_OUTCOMES.CLOSED_WITHOUT_ANSWER &&
        closed.connected &&
        closed.handedOver &&
        !closed.answerBegan &&
        closed.reason === 'the request was handed over whole, but the connection ended before the node began to answer',
      JSON.stringify(closed),
    );
    check('  the server had the request whole', closing.state.recorded.length === 1 && closing.state.recorded[0].body === BODY);

    // Nothing listening: the connection is never made.
    const port = await closedPort();
    const notSent = await sendThenCut(`http://127.0.0.1:${port}/v3/StandInKeyStandInKey`, BODY, { timeoutMs: 10_000 });
    check(
      'a connection that cannot be made: "not sent" (no byte of the request left this Mac), with a fixed sentence that does not repeat the address',
      notSent.outcome === CUT_OUTCOMES.NOT_SENT &&
        !notSent.connected &&
        !notSent.handedOver &&
        notSent.reason === 'the connection to the node could not be made, so no byte of the request left this Mac',
      JSON.stringify(notSent),
    );
    const notUrl = await sendThenCut('not an address', BODY);
    const notHttp = await sendThenCut('ftp://127.0.0.1/', BODY);
    check(
      '  an address that is not a URL, or not http or https: "not sent", each with its fixed sentence',
      notUrl.outcome === CUT_OUTCOMES.NOT_SENT &&
        notUrl.reason === 'the node address is not a URL, so nothing was sent' &&
        notHttp.outcome === CUT_OUTCOMES.NOT_SENT &&
        notHttp.reason === 'the node address is neither http nor https, so nothing was sent',
    );

    // A server that closes the connection while the request is still being sent: a body far larger than the
    // operating system's buffers (32 MB; this Mac's TCP buffers grow to at most 4 MB each way), and a raw server that closes after its first megabyte.
    const big = Buffer.alloc(32 * 1024 * 1024, 0x61).toString('utf8');
    let firstMegabyte = 0;
    const cutter = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        firstMegabyte += chunk.length;
        if (firstMegabyte >= 1024 * 1024) socket.destroy();
      });
      socket.on('error', () => {});
    });
    await new Promise((resolve) => cutter.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise((resolve) => cutter.close(() => resolve())));
    const whileSending = await sendThenCut(`http://127.0.0.1:${cutter.address().port}/`, big, { timeoutMs: 30_000 });
    check(
      'a connection that ends while the request is still being handed over: "cut while sending", an unknown outcome (part of it may have left)',
      whileSending.outcome === CUT_OUTCOMES.CUT_WHILE_SENDING &&
        whileSending.connected &&
        !whileSending.handedOver &&
        whileSending.reason === 'the connection was made, but it ended before the whole request had been handed over; part or all of the request may have left this Mac',
      JSON.stringify(whileSending),
    );

    // A server that answers as soon as it has the request's headers, before it has read the body.
    const early = nodeHttp.createServer((request, response) => {
      response.writeHead(413, { connection: 'close' });
      response.flushHeaders();
      request.on('error', () => {});
    });
    await new Promise((resolve) => early.listen(0, '127.0.0.1', resolve));
    closers.push(async () => {
      early.closeAllConnections?.();
      await new Promise((resolve) => early.close(() => resolve()));
    });
    const answeredEarly = await sendThenCut(`http://127.0.0.1:${early.address().port}/`, big, { timeoutMs: 30_000 });
    check(
      'a node that begins to answer before it has the whole request: "answered before the request was handed over", an unknown outcome',
      answeredEarly.outcome === CUT_OUTCOMES.ANSWERED_EARLY &&
        answeredEarly.answerBegan &&
        !answeredEarly.handedOver &&
        answeredEarly.reason === 'the node began to answer before the whole request had been handed over; the connection was then closed without reading the answer',
      JSON.stringify(answeredEarly),
    );

    // An https address whose server does not speak TLS: the TCP connection is made, the handshake fails.
    const plain = [];
    const notTls = net.createServer((socket) => {
      socket.on('data', (chunk) => {
        plain.push(chunk);
        socket.destroy();
      });
      socket.on('error', () => {});
    });
    await new Promise((resolve) => notTls.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise((resolve) => notTls.close(() => resolve())));
    const tlsFailed = await sendThenCut(`https://127.0.0.1:${notTls.address().port}/`, BODY, { timeoutMs: 10_000 });
    check(
      'an https address whose handshake fails after the TCP connection: "cut while sending" (the trial does not claim "not sent" once a connection was made), and the server saw no byte of the request in clear',
      tlsFailed.outcome === CUT_OUTCOMES.CUT_WHILE_SENDING && tlsFailed.connected && !tlsFailed.handedOver && !Buffer.concat(plain).includes('eth_sendRawTransaction'),
      JSON.stringify(tlsFailed),
    );

    // The source: one request, one end, the 'response' handler takes no argument, every way out closes the request.
    const source = fs.readFileSync(path.join(FOLDER, 'trials', 'cut-broadcast.mjs'), 'utf8');
    check(
      'the cut has no retry and reads nothing of the answer: request() once, end() once, one \'response\' handler with no argument, destroy() on every way out',
      source.split('library.request(').length === 2 &&
        source.split('request.end(').length === 2 &&
        source.split(".on('response'").length === 2 &&
        source.includes("request.on('response', () => {") &&
        !/\.on\('response',\s*\(\s*[a-z]/i.test(source) &&
        !/statusCode|\.headers\b|\.on\('data'/.test(source.replace(/\/\/.*$/gm, '')) &&
        source.split('request?.destroy();').length === 2,
    );
  }

  // -------------------------------------------------------------------------
  section("The old cut (slice p32-1, closing on 'finish') against a front end that acts only when it begins to answer");
  {
    const oldGate = await standInServer('gate');
    const oldResult = await oldSendThenCut(oldGate.url, BODY);
    await oldGate.until(() => oldGate.state.closedConnections === 1);
    oldGate.release();
    await oldGate.until(() => oldGate.state.acted + oldGate.state.dropped === 1);
    check(
      "the old cut: the request arrived whole, but the client had gone before the front end answered, so the request was DROPPED: it fails the check that the request was acted on",
      oldResult.handedOver === true && oldGate.state.recorded.length === 1 && oldGate.state.recorded[0].body === BODY && oldGate.state.acted === 0 && oldGate.state.dropped === 1,
      JSON.stringify({ oldResult, acted: oldGate.state.acted, dropped: oldGate.state.dropped }),
    );
    const newGate = await standInServer('gate');
    const pending = sendThenCut(newGate.url, BODY, { timeoutMs: 30_000 });
    await newGate.until(() => newGate.state.recorded.length === 1);
    newGate.release();
    const newResult = await pending;
    await newGate.until(() => newGate.state.acted + newGate.state.dropped === 1);
    check(
      'the new cut: the connection was still open when the front end answered, so the request was ACTED ON, and the cut came at the headers',
      newResult.outcome === CUT_OUTCOMES.ANSWER_BEGAN && newGate.state.acted === 1 && newGate.state.dropped === 0 && newGate.state.recorded[0].body === BODY,
      JSON.stringify({ newResult, acted: newGate.state.acted, dropped: newGate.state.dropped }),
    );
  }

  // -------------------------------------------------------------------------
  // The company's real submitter, with the real cut over HTTP to a stand-in server that passes the request on to the
  // stand-in node (which includes the transaction at once, later, or never, as each case says).
  async function cutWorld({ mode = 'answer', passOn = true, behaviour = {}, timeoutMs = 10_000, address = null } = {}) {
    const clock = manualClock();
    let node = null;
    let server = null;
    const events = [];
    const w = await createStandInWorld({
      clock,
      makeSubmitter: async (chain) => {
        node = createStandInSendingNode({ chain, behaviour });
        server = await standInServer(mode, {
          onRecorded: async (body) => {
            if (passOn) await node.fetchImpl(node.url, { method: 'POST', body });
          },
        });
        return createSettlementSubmitter({
          nodeUrl: node.url,
          keyFile,
          expectedAddress: companyAddress,
          token: chain.token,
          payee: STAND_IN_PAYEE,
          clock,
          repositoryRoot: ROOT,
          fetchImpl: node.fetchImpl,
          broadcastTimeoutMs: timeoutMs,
          onEvent: (text) => events.push(text),
          // The real function, sent to the stand-in server instead of the made-up node address.
          cutBroadcast: (url, body, options) => sendThenCut(address ?? server.url, body, options),
        });
      },
    });
    closers.push(() => w.close());
    return Object.assign(w, { node, server, events });
  }

  async function buyByPath2(w) {
    const body = createAgentBody({ shopUrl: w.url, wallet: w.wallet, clock: w.clock, statusPolls: { attempts: 5, intervalMs: 0 } });
    const run = await runAgent({ body, brain: createScriptedBrain({ itemId: 'tennis-ball', path: 2 }), task: 'Buy 1 x tennis-ball by path 2.' });
    const started = run.history.find((h) => h.tool === 'start_purchase' && h.outcome.ok)?.outcome.result.order_id;
    const order = started ? w.shop.orders().find((o) => o.order_id === started) : null;
    return { run, order, completed: run.history.some((h) => h.tool === 'read_receipt' && h.outcome.ok) };
  }

  async function laterRefusal(w) {
    try {
      await w.submitter.submit({ to: w.chain.token, data: '0x00', value: '0x0' });
      return null;
    } catch (error) {
      return error;
    }
  }

  section("The company's submitter with the real cut, against a stand-in node behind a server on 127.0.0.1");
  {
    for (const [mode, outcome, timeoutMs] of [
      ['answer', CUT_OUTCOMES.ANSWER_BEGAN, 10_000],
      ['slow', CUT_OUTCOMES.ANSWER_BEGAN, 10_000],
      ['hold', CUT_OUTCOMES.NO_ANSWER_IN_TIME, 1500],
      ['close', CUT_OUTCOMES.CLOSED_WITHOUT_ANSWER, 10_000],
    ]) {
      const w = await cutWorld({ mode, timeoutMs });
      const { order, completed } = await buyByPath2(w);
      const hash = w.node.decoded[0]?.hash;
      const record = w.submitter.broadcastTrial;
      check(
        `a node server that ${mode === 'answer' ? 'answers' : mode === 'slow' ? 'begins to answer slowly' : mode === 'hold' ? 'never answers' : 'closes without answering'}: one transaction signed and handed over once; "${outcome}"; the "outcome unknown" path`,
        w.submitter.transactions.length === 1 &&
          w.submitter.transactions[0].outcome === 'unknown' &&
          w.node.raws.length === 1 &&
          w.server.state.recorded.length === 1 &&
          record?.outcome === outcome &&
          order?.history.some((h) => h.text.startsWith(`The company's settlement transaction ${hash} was signed, and the trial ${CUT_BROADCAST_OPTION} ended its broadcast to the node at ${HOST} so: ${record.reason}. So whether the network received it is unknown, and is learned only by looking for its hash.`)),
        JSON.stringify({ record, history: order?.history.map((h) => h.text) }),
      );
      check('  the shop found the transaction by its hash and the order ended paid, with a receipt', completed && order.state === 'receipt issued' && order.transaction === hash);
      const later = await laterRefusal(w);
      check(
        '  nothing is signed again: a further settlement is refused before anything is signed, and the node has one transaction',
        later?.settlementOutcome === 'refused' && /is unknown, so this run signs and sends nothing more/.test(later.message) && w.submitter.transactions.length === 1 && w.node.raws.length === 1,
        later?.message,
      );
    }
    {
      const port = await closedPort();
      const w = await cutWorld({ address: `http://127.0.0.1:${port}/v3/StandInKeyStandInKey` });
      const { order } = await buyByPath2(w);
      const hash = w.submitter.transactions[0]?.hash;
      check(
        'a node that cannot be reached: one transaction signed, "not sent" (not an unknown outcome), the order refused, nothing reached the node',
        w.submitter.transactions.length === 1 &&
          w.submitter.transactions[0].outcome === 'not sent' &&
          w.node.raws.length === 0 &&
          order?.state === 'refused' &&
          order.reason ===
            `The company's settlement transaction ${hash} was signed but never left this Mac: the trial ${CUT_BROADCAST_OPTION} could not hand it to the node at ${HOST} (the connection to the node could not be made, so no byte of the request left this Mac). ` +
              'It is not sent again, and the submitter signs and sends nothing more in this run; the authorisation was not used.',
        JSON.stringify(order),
      );
      const later = await laterRefusal(w);
      check('  nothing is signed again', later?.settlementOutcome === 'refused' && /was signed but could not be sent, so this run signs and sends nothing more/.test(later.message) && w.submitter.transactions.length === 1, later?.message);
      check('  neither the node\'s address nor its key part is in the order', !JSON.stringify(order).includes('StandInKey') && !JSON.stringify(order).includes('/v3/'));
    }
    {
      const w = await cutWorld({ mode: 'answer', passOn: false });
      const { order, completed } = await buyByPath2(w);
      check(
        'a node server that answers but never passes the request on: "answer began", the outcome unknown, the order stays open ("settling"), nothing sent again',
        !completed && order?.state === 'settling' && w.node.raws.length === 0 && w.submitter.transactions.length === 1 && w.submitter.broadcastTrial?.outcome === CUT_OUTCOMES.ANSWER_BEGAN,
        JSON.stringify(order?.state),
      );
    }
    {
      // Finding 3: no line says a transfer is being submitted before a transaction is signed.
      const clock = manualClock();
      const capped = await createStandInWorld({
        clock,
        makeSubmitter: async (chain) => {
          const node = createStandInSendingNode({ chain });
          return createSettlementSubmitter({ nodeUrl: node.url, keyFile, expectedAddress: companyAddress, token: chain.token, payee: STAND_IN_PAYEE, clock, repositoryRoot: ROOT, fetchImpl: node.fetchImpl, feeCapWei: 1n });
        },
      });
      closers.push(() => capped.close());
      const { order } = await buyByPath2(capped);
      const texts = order?.history.map((h) => h.text) ?? [];
      const passed = texts.findIndex((t) => t.endsWith("The trial run passed; handing the settlement to the company's submitter."));
      check(
        'a refused settlement (a fee cap of one wei): the shop says it hands the settlement to the submitter, and the next line says nothing was signed or sent',
        passed >= 0 && texts[passed + 1]?.startsWith('Refused: The company did not submit the settlement: ') && texts[passed + 1].endsWith('Nothing was signed or sent.') && !texts.some((t) => /submitting the transfer/.test(t)),
        JSON.stringify(texts),
      );
      const shopSource = fs.readFileSync(path.join(FOLDER, 'shop', 'shop.mjs'), 'utf8');
      check('  the shop\'s source has no line that says it is submitting a transfer', !/submitting/i.test(shopSource.replace(/\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '')));
    }
  }

  // -------------------------------------------------------------------------
  section('The run with the trial (walletconnect-run.mjs): the wait, how the order ended, and the verdict, word for word');

  /**
   * A run through the WalletConnect seam with --trial-cut-broadcast's wiring: the stand-in wallet and chain, the
   * company's real submitter with the real cut to a stand-in server. `include`: 'at once' (the stand-in node includes
   * the transaction when it receives it), 'later' (after `includeAfterSleeps` pauses of the run's wait), 'never', or
   * 'reverted later'. `advanceSeconds`: how far each pause of the run's wait moves the manual clock.
   * `shopTransport` (chain -> transport) is what the shop reads the chain through, in place of the stand-in chain's own;
   * `stateReadWait` is passed to the shop (shop.mjs, stateReadWait); `onSleep(n)` is told of each pause of the run's wait.
   */
  async function trialRun({
    include = 'at once',
    includeAfterSleeps = 2,
    advanceSeconds = 5,
    maxLookups = 20,
    unreachable = false,
    abortAtSleep = null,
    trial = true,
    settle = true,
    behaviour: extra = {},
    shopTransport = null,
    stateReadWait = null,
    onSleep = () => {},
  } = {}) {
    const w = await createStandInWorld({ clock: manualClock(), withSubmitter: false });
    closers.push(() => w.close());
    let later = null;
    const behaviour =
      include === 'at once'
        ? { ...extra }
        : {
            ...extra,
            include: (chain, { sender, call, hash }) => {
              if (include === 'later') later = () => chain.sendTransaction(sender, call, { hash });
              if (include === 'reverted later') later = () => chain.mine({ from: sender, to: call.to, status: false, logs: [], hash });
            },
          };
    const node = createStandInSendingNode({ chain: w.chain, behaviour });
    const server = await standInServer('answer', { onRecorded: async (body) => node.fetchImpl(node.url, { method: 'POST', body }) });
    const address = unreachable ? `http://127.0.0.1:${await closedPort()}/` : server.url;
    const client = createStandInWalletConnectClient({ wallet: w.wallet, account: w.wallet.account, owner: w.wallet.owner, clock: w.clock, behaviour: {} });
    const controller = new AbortController();
    const lines = [];
    let sleeps = 0;
    const done = await runWithWalletConnect({
      paths: [2],
      makeBrain: (p) => createScriptedBrain({ itemId: 'tennis-ball', quantity: 1, path: p }),
      taskFor: (p) => `Buy 1 x tennis-ball by path ${p}.`,
      createClient: async () => ({ client, relayHost: 'stand-in relay' }),
      node: { transport: shopTransport ? shopTransport(w.chain) : w.chain.transport, host: 'stand-in chain', checkChain: async () => null },
      token: w.chain.token,
      payee: STAND_IN_PAYEE,
      print: (line) => lines.push(line),
      showPairingLink: async () => {},
      clock: w.clock,
      signal: controller.signal,
      limits: { publishProposalMs: 400, approvalMs: 400, userRequestMs: 600, readRequestMs: 300, pingMs: 300, reconnectGraceMs: 250, endSessionMs: 250 },
      statusPolls: { attempts: 5, intervalMs: 0 },
      handInWait: { attempts: 1, intervalMs: 0 },
      x402TimeLimitSeconds: 300,
      cutBroadcastTrial: trial,
      shopReceiptWait: { attempts: 2, intervalMs: 0 },
      shopStateReadWait: stateReadWait,
      settlementWait: {
        intervalMs: 5000,
        marginSeconds: 60,
        maxLookups,
        sleep: async (ms) => {
          sleeps += 1;
          w.clock.advance(advanceSeconds);
          if (sleeps === includeAfterSleeps) later?.();
          if (sleeps === abortAtSleep) controller.abort();
          onSleep(sleeps);
          void ms;
        },
      },
      createSettlement: !settle
        ? null
        : async ({ onEvent }) =>
        createSettlementSubmitter({
          nodeUrl: node.url,
          keyFile,
          expectedAddress: companyAddress,
          token: w.chain.token,
          payee: STAND_IN_PAYEE,
          clock: w.clock,
          repositoryRoot: ROOT,
          fetchImpl: node.fetchImpl,
          broadcastTimeoutMs: 10_000,
          lookupsAfterError: { attempts: 3, intervalMs: 0 },
          onEvent,
          ...(trial ? { cutBroadcast: (url, body, options) => sendThenCut(address, body, options) } : {}),
        }),
    });
    const hash = done.settlement?.transactions?.[0]?.hash ?? null;
    return { w, node, done, lines, hash, sleeps, text: lines.join('\n') };
  }

  // The window: Scout asks the wallet at the manual clock's start, 2026-12-19T12:00:00Z, for 300 seconds.
  const VALID_BEFORE = '2026-12-19T12:05:00Z';
  const DEADLINE = '2026-12-19T12:06:00Z';
  const cutSentence = 'the request was handed over whole, and the node began to answer (the status line and the headers of its answer arrived); the connection was then closed without reading the answer';
  const pathPart = (hash) =>
    `the company's submitter signed one transaction, ${hash}, and broadcast it once; the broadcast ended so: ${cutSentence}. ` +
    'The submitter took its "outcome unknown" path and signed and sent nothing more. Whether the network had taken the transaction could then be learned only by looking for its hash';
  const verdictOf = (r) => r.lines[r.lines.findIndex((l) => l.startsWith('The trial of a lost broadcast answer'))] ?? null;

  {
    const r = await trialRun({ include: 'at once' });
    const block = r.w.chain.receipts.get(r.hash)?.blockNumber;
    check(
      'found during the shop\'s own wait: Scout completes the purchase, no [trial] wait is needed, exit 0',
      r.done.exitCode === 0 && r.done.outcomes[0].result === 'completed' && !r.lines.some((l) => l.includes('[trial]')),
      r.text.slice(-1500),
    );
    check(
      '  the verdict, word for word',
      verdictOf(r) === `The trial of a lost broadcast answer went as it should: ${pathPart(r.hash)}, and the shop found it included in block ${BigInt(block)} and paid order ord_0001 (receipt rcpt_ord_0001).`,
      verdictOf(r),
    );
    const verified = r.lines.findIndex((l) => l.includes("[shop] ord_0001: Authorisation from") && l.endsWith("The trial run passed; handing the settlement to the company's submitter."));
    const signed = r.lines.findIndex((l) => l.startsWith(`      [company] Signed settlement transaction ${r.hash}`));
    check("finding 5: the shop's \"verified\" line is printed before the company's \"Signed\" line, as they happened", verified >= 0 && signed > verified, `${verified} ${signed}`);
    check('  no line says a transfer is being submitted, and the key and the node\'s key part are in no line', !/submitting the transfer/.test(r.text) && !leaksKey(r.text) && !r.text.includes('StandInKey'));
  }
  {
    const r = await trialRun({ include: 'later', includeAfterSleeps: 2 });
    const block = r.w.chain.receipts.get(r.hash)?.blockNumber;
    const begins = r.lines.find((l) => l.startsWith('  [trial] Scout has stopped'));
    check(
      'found after Scout stopped: the run says it keeps looking, with its bounds and the window, and that nothing is sent again',
      begins ===
        `  [trial] Scout has stopped, but the shop's order ord_0001 still waits for the settlement transaction ${r.hash}. ` +
          `The run keeps looking for it by its hash (the shop's own lookup: one question to the node every 5 seconds, at most 20 questions) until it is found or until ${DEADLINE}, 60 seconds after the authorisation's window closes at ${VALID_BEFORE}. Nothing is signed or sent again.`,
      begins,
    );
    check(
      '  then, word for word, how the order ended: found and paid, with the block and the receipt',
      r.lines.includes(`  [trial] Found after 3 question(s) by its hash: the settlement transaction ${r.hash} was included in block ${BigInt(block)}, and the shop paid order ord_0001 (receipt rcpt_ord_0001).`) &&
        r.lines.includes("Path 2 did not complete for Scout, which stopped before the settlement was found and did not read the receipt; the shop's order ord_0001 was paid afterwards (the [trial] line above)."),
      r.text.slice(-2500),
    );
    check(
      '  the verdict, word for word, and exit 0; one transaction, one broadcast',
      verdictOf(r) === `The trial of a lost broadcast answer went as it should: ${pathPart(r.hash)}, and the shop found it included in block ${BigInt(block)} and paid order ord_0001 (receipt rcpt_ord_0001).` &&
        r.done.exitCode === 0 &&
        r.node.raws.length === 1 &&
        r.done.settlement.transactions.length === 1,
      verdictOf(r),
    );
  }
  {
    const r = await trialRun({ include: 'never', advanceSeconds: 200 });
    check(
      'never found: the run looks until the window has closed plus the margin, then says, word for word, that the order can no longer be paid',
      r.lines.includes(
        `  [trial] Not found: the shop did not find the settlement transaction ${r.hash} after 3 question(s) by its hash, the last at 2026-12-19T12:06:40Z, after the authorisation's window closed at ${VALID_BEFORE}. ` +
          'The token refuses the authorisation from then on: a transaction included now fails at the token and still costs the company its fee, so order ord_0001 can no longer be paid.',
      ),
      r.text.slice(-2500),
    );
    check(
      '  the verdict, word for word: the submitter\'s path went as it should, the transaction was not found, so the inclusion after a lost answer was NOT shown; exit 1',
      verdictOf(r) ===
        `The trial of a lost broadcast answer did not show all it is for. The submitter's lost-answer path went as it should: ${pathPart(r.hash)}, and the transaction was not found (3 question(s) by its hash, the last at 2026-12-19T12:06:40Z, after the authorisation's window closed at ${VALID_BEFORE}). ` +
          'So a transaction included after its answer was lost was not shown. Order ord_0001 can no longer be paid.' &&
        r.done.exitCode === 1 &&
        !(verdictOf(r) ?? '').startsWith('The trial of a lost broadcast answer went as it should'),
      verdictOf(r),
    );
  }
  {
    const r = await trialRun({ include: 'never', advanceSeconds: 5, maxLookups: 3 });
    check(
      'not found before the questions ran out (the window still open): the line says so, word for word, and that it may still be included',
      r.lines.includes(
        `  [trial] Not found yet: the run used up its questions after 3 question(s) by its hash, the last at 2026-12-19T12:00:10Z, before the authorisation's window closes at ${VALID_BEFORE}. ` +
          'The transaction may still be included: look its hash up on Ethereum Sepolia. It is never sent again.',
      ),
      r.text.slice(-2500),
    );
    check(
      '  the verdict, word for word, exit 1',
      verdictOf(r) ===
        `The trial of a lost broadcast answer did not show all it is for. The submitter's lost-answer path went as it should: ${pathPart(r.hash)}, and the transaction was not found while the run looked (3 question(s) by its hash, the last at 2026-12-19T12:00:10Z, before the authorisation's window closes at ${VALID_BEFORE}). ` +
          'So a transaction included after its answer was lost was not shown. It may still be included: look the hash up on Ethereum Sepolia.' &&
        r.done.exitCode === 1,
      verdictOf(r),
    );
    check('  the run made exactly its bounded number of lookups (3 questions, 2 pauses)', r.sleeps === 2, String(r.sleeps));
  }
  {
    const r = await trialRun({ include: 'reverted later', includeAfterSleeps: 1 });
    check(
      'found but reverted: the shop does not pay; the line and the verdict say so, word for word, exit 1',
      r.lines.includes(`  [trial] Found after 2 question(s) by its hash, but the shop did not pay order ord_0001: The settlement transaction ${r.hash} reverted; no payment was taken.`) &&
        verdictOf(r) ===
          `The trial of a lost broadcast answer did not show all it is for. The submitter's lost-answer path went as it should: ${pathPart(r.hash)}. The shop found the transaction, but refused order ord_0001: The settlement transaction ${r.hash} reverted; no payment was taken.` &&
        r.done.exitCode === 1,
      r.text.slice(-2500),
    );
  }
  {
    const r = await trialRun({ include: 'never', abortAtSleep: 1 });
    check(
      'interrupted while looking (Ctrl-C): the line says so, nothing more is asked, exit 1',
      r.lines.includes(
        `  [trial] Not found yet: the run was interrupted after 1 question(s) by its hash, the last at 2026-12-19T12:00:05Z, before the authorisation's window closes at ${VALID_BEFORE}. ` +
          'The transaction may still be included: look its hash up on Ethereum Sepolia. It is never sent again.',
      ) && r.done.exitCode === 1,
      r.text.slice(-2500),
    );
  }
  {
    const r = await trialRun({ unreachable: true });
    check(
      'the node cannot be reached: the order is refused, no [trial] wait, and the verdict, word for word, says the trial did not run; exit 1',
      !r.lines.some((l) => l.includes('[trial]')) &&
        verdictOf(r) ===
          `The trial of a lost broadcast answer did not run: the company's submitter signed one transaction, ${r.hash}, but no byte of it left this Mac (the connection to the node could not be made, so no byte of the request left this Mac). ` +
            'Nothing was sent to the node, nothing was signed again, and the shop refused the order; the authorisation was not used.' &&
        r.done.exitCode === 1 &&
        r.node.raws.length === 0,
      r.text.slice(-2500),
    );
  }

  // -------------------------------------------------------------------------
  section('An ordinary run with --settle (no trial, slice p32-3d): the same bounded wait, its lines marked [run], and no wait where none is needed');

  /** The lines of an ordinary run that mention a trial (there must be none). */
  const trialWords = (r) => r.lines.filter((l) => /trial/i.test(l) && !l.includes('The trial run passed'));
  const unknownLine = (r) =>
    `The company's settlement transaction ${r.hash} was signed and its one broadcast was attempted, but the node at sepolia.node.stand-in.invalid gave no usable answer to eth_sendRawTransaction (the connection failed), so whether the network received it is unknown.`;
  {
    const r = await trialRun({ trial: false, include: 'later', includeAfterSleeps: 2, behaviour: { broadcast: 'answer lost, included' } });
    const found = r.w.chain.receipts.get(r.hash)?.blockNumber;
    const block = found === undefined ? 'none' : String(BigInt(found));
    check(
      'ordinary run, the broadcast\'s answer lost and the transaction included later: the run says, word for word, that it keeps looking, marked [run]',
      r.lines.includes(
        `  [run] Scout has stopped, but the shop's order ord_0001 still waits for the settlement transaction ${r.hash}. ` +
          `The run keeps looking for it by its hash (the shop's own lookup: one question to the node every 5 seconds, at most 20 questions) until it is found or until ${DEADLINE}, 60 seconds after the authorisation's window closes at ${VALID_BEFORE}. Nothing is signed or sent again.`,
      ) && r.text.includes(unknownLine(r)),
      r.text.slice(-2500),
    );
    check(
      '  found and paid, word for word, with the block and the receipt; Scout did not complete, so exit 1; no verdict and no word "trial" in any line',
      r.lines.includes(`  [run] Found after 3 question(s) by its hash: the settlement transaction ${r.hash} was included in block ${block}, and the shop paid order ord_0001 (receipt rcpt_ord_0001).`) &&
        r.lines.includes("Path 2 did not complete for Scout, which stopped before the settlement was found and did not read the receipt; the shop's order ord_0001 was paid afterwards (the [run] line above).") &&
        r.done.outcomes[0].result === 'paid after Scout stopped' &&
        r.done.exitCode === 1 &&
        trialWords(r).length === 0 &&
        r.sleeps === 2 &&
        r.node.raws.length === 1 &&
        r.done.settlement.transactions.length === 1,
      JSON.stringify(trialWords(r)) + ' ' + r.text.slice(-1500),
    );
  }
  {
    // The node accepts the broadcast (its answer is read), but the inclusion is slower than the shop's own wait.
    const r = await trialRun({ trial: false, include: 'later', includeAfterSleeps: 1 });
    const found = r.w.chain.receipts.get(r.hash)?.blockNumber;
    const block = found === undefined ? 'none' : String(BigInt(found));
    check(
      'ordinary run, a slow inclusion after an accepted broadcast: the run keeps looking and the order is found paid, marked [run]; one transaction, one broadcast',
      r.text.includes(`The settlement ${r.hash} was submitted but not included while the shop waited; the order stays open until it is.`) &&
        r.lines.includes(`  [run] Found after 2 question(s) by its hash: the settlement transaction ${r.hash} was included in block ${block}, and the shop paid order ord_0001 (receipt rcpt_ord_0001).`) &&
        r.done.settlement.transactions[0]?.outcome === 'accepted by the node' &&
        r.node.raws.length === 1 &&
        r.done.exitCode === 1 &&
        trialWords(r).length === 0,
      r.text.slice(-2500),
    );
  }
  {
    const r = await trialRun({ trial: false, include: 'reverted later', includeAfterSleeps: 1, behaviour: { broadcast: 'answer lost, included' } });
    check(
      'ordinary run, found but reverted: the shop does not pay; the [run] line says so word for word; "did not complete", exit 1',
      r.lines.includes(`  [run] Found after 2 question(s) by its hash, but the shop did not pay order ord_0001: The settlement transaction ${r.hash} reverted; no payment was taken.`) &&
        r.lines.includes('Path 2 did not complete.') &&
        r.done.exitCode === 1 &&
        trialWords(r).length === 0,
      r.text.slice(-2500),
    );
  }
  {
    const r = await trialRun({ trial: false, include: 'never', advanceSeconds: 200, behaviour: { broadcast: 'answer lost, not received' } });
    check(
      'ordinary run, never found: the run looks until the window has closed plus the margin, then says, word for word, that the order can no longer be paid; exit 1, no verdict',
      r.lines.includes(
        `  [run] Not found: the shop did not find the settlement transaction ${r.hash} after 3 question(s) by its hash, the last at 2026-12-19T12:06:40Z, after the authorisation's window closed at ${VALID_BEFORE}. ` +
          'The token refuses the authorisation from then on: a transaction included now fails at the token and still costs the company its fee, so order ord_0001 can no longer be paid.',
      ) &&
        r.done.exitCode === 1 &&
        trialWords(r).length === 0 &&
        r.node.raws.length === 1,
      r.text.slice(-2500),
    );
  }
  {
    const r = await trialRun({ trial: false, include: 'never', abortAtSleep: 1, behaviour: { broadcast: 'answer lost, not received' } });
    check(
      'ordinary run, interrupted while looking (Ctrl-C): the [run] line says so word for word, nothing more is asked, exit 1',
      r.lines.includes(
        `  [run] Not found yet: the run was interrupted after 1 question(s) by its hash, the last at 2026-12-19T12:00:05Z, before the authorisation's window closes at ${VALID_BEFORE}. ` +
          'The transaction may still be included: look its hash up on Ethereum Sepolia. It is never sent again.',
      ) &&
        r.done.exitCode === 1 &&
        r.sleeps === 1 &&
        trialWords(r).length === 0,
      r.text.slice(-2500),
    );
  }
  {
    const r = await trialRun({ trial: false, include: 'at once' });
    check(
      'ordinary run, included while the shop waits: Scout completes, no [run] wait, exit 0',
      r.done.exitCode === 0 && r.done.outcomes[0].result === 'completed' && !r.lines.some((l) => l.includes('[run]')) && r.sleeps === 0,
      r.text.slice(-1500),
    );
  }
  {
    const r = await trialRun({ trial: false, settle: false });
    check(
      'a run without --settle: signed, not settled, no wait, exit 0',
      r.done.exitCode === 0 && r.done.outcomes[0].result === 'signed, not settled' && !r.lines.some((l) => l.includes('[run]') || l.includes('[trial]')) && r.sleeps === 0 && r.hash === null,
      r.text.slice(-1500),
    );
  }
  {
    const r = await trialRun({ trial: false, behaviour: { gasEstimate: 'revert' } });
    check(
      'ordinary run, a refused settlement (the gas estimate fails): the order is refused before anything is signed, no wait, exit 1',
      r.done.exitCode === 1 && r.hash === null && r.node.raws.length === 0 && !r.lines.some((l) => l.includes('[run]')) && r.sleeps === 0 && r.text.includes('Nothing was signed or sent.'),
      r.text.slice(-1500),
    );
  }

  // -------------------------------------------------------------------------
  section('An ordinary run with --settle, an error answer to the broadcast and "not known" to every question by hash (slice p33-21b): never taken as a refusal');

  /** The authorisation's validBefore, read from the transaction the stand-in node received (not from the shop or the run). */
  const signedValidBefore = (r) => Number(decodeX402SettlementCall(r.node.decoded[0].tx.data).authorization.validBefore);
  /** One transaction signed, one broadcast, and nothing but questions by hash after it, from the node's own record. */
  const sentOnceOnly = (r) => {
    const methods = r.node.methods;
    const at = methods.indexOf('eth_sendRawTransaction');
    return (
      r.node.raws.length === 1 &&
      methods.filter((m) => m === 'eth_sendRawTransaction').length === 1 &&
      r.done.settlement.transactions.length === 1 &&
      at >= 0 &&
      methods.slice(at + 1).every((m) => m === 'eth_getTransactionByHash')
    );
  };
  const notKnownStart = (r, said) =>
    `The node at ${HOST} answered the company's settlement transaction ${r.hash} with an error (${said}), and, asked for it by its hash 3 times, it said each time that it does not know it. ` +
    'That is not taken as proof that the transaction will not be included (another server behind the same address may have passed it on), ' +
    `so whether the network received it is unknown until the authorisation's window closes at ${VALID_BEFORE}: ` +
    'after that the token refuses the authorisation, and the transaction can no longer pay.';
  const STAND_IN_SAID = 'RPC error -32000: the stand-in answers this broadcast with an error (eth_sendRawTransaction)';
  {
    // (a) The node says "not known" every time, but includes the transaction later, inside the window.
    const r = await trialRun({ trial: false, include: 'later', includeAfterSleeps: 2, behaviour: { broadcast: 'rpc error, included', lookupNullFirst: Number.POSITIVE_INFINITY } });
    const found = r.w.chain.receipts.get(r.hash)?.blockNumber;
    const block = found === undefined ? 'none' : String(BigInt(found));
    const order = r.done.shop.orders().find((o) => o.order_id === 'ord_0001');
    check(
      'an error answer and "not known" to all 3 questions by hash, then included inside the window: the submitter\'s outcome is unknown, the shop keeps the order open, and the run says it keeps looking until after the window closes',
      r.done.settlement.transactions[0]?.outcome === 'unknown' &&
        r.node.lookups === 3 &&
        r.text.includes(notKnownStart(r, STAND_IN_SAID)) &&
        r.lines.includes(
          `  [run] Scout has stopped, but the shop's order ord_0001 still waits for the settlement transaction ${r.hash}. ` +
            `The run keeps looking for it by its hash (the shop's own lookup: one question to the node every 5 seconds, at most 20 questions) until it is found or until ${DEADLINE}, 60 seconds after the authorisation's window closes at ${VALID_BEFORE}. Nothing is signed or sent again.`,
        ),
      r.text.slice(-3000),
    );
    check(
      '  found and paid, word for word, with the block and the receipt; "paid after Scout stopped", exit 1 (Scout did not complete); one transaction, one broadcast',
      found !== undefined &&
        r.lines.includes(`  [run] Found after 3 question(s) by its hash: the settlement transaction ${r.hash} was included in block ${block}, and the shop paid order ord_0001 (receipt rcpt_ord_0001).`) &&
        r.done.outcomes[0].result === 'paid after Scout stopped' &&
        (order?.state === 'paid' || order?.state === 'receipt issued') &&
        r.done.exitCode === 1 &&
        sentOnceOnly(r),
      r.text.slice(-2500),
    );
    check('  the shop never refused the order', Array.isArray(order?.history) && order.history.length > 0 && !order.history.some((h) => h.text.startsWith('Refused:')), JSON.stringify(order?.history));
  }
  {
    // (b) The node says "not known" every time, and the transaction is never included: the run looks until the window has closed.
    const r = await trialRun({ trial: false, include: 'never', advanceSeconds: 200, behaviour: { broadcast: 'rpc error' } });
    const wait = r.done.outcomes[0]?.settlementWait;
    const order = r.done.shop.orders().find((o) => o.order_id === 'ord_0001');
    check(
      'an error answer, "not known" to all 3 questions, never included: the order is not refused; the run looks until the window has closed plus the margin and then says, word for word, that the order can no longer be paid; exit 1',
      r.done.settlement.transactions[0]?.outcome === 'unknown' &&
        r.text.includes(notKnownStart(r, 'RPC error -32000: nonce too low (eth_sendRawTransaction)')) &&
        r.lines.includes(
          `  [run] Not found: the shop did not find the settlement transaction ${r.hash} after 3 question(s) by its hash, the last at 2026-12-19T12:06:40Z, after the authorisation's window closed at ${VALID_BEFORE}. ` +
            'The token refuses the authorisation from then on: a transaction included now fails at the token and still costs the company its fee, so order ord_0001 can no longer be paid.',
        ) &&
        r.done.outcomes[0].result === 'stopped' &&
        order?.state === 'settling' &&
        r.done.exitCode === 1 &&
        sentOnceOnly(r),
      r.text.slice(-2500),
    );
    check(
      "  the run's last question came after the authorisation's validBefore (read from the signed transaction) plus the margin, never before",
      wait?.ended === 'window closed' && wait.validBefore === signedValidBefore(r) && wait.at > signedValidBefore(r) + 60 && wait.deadline === signedValidBefore(r) + 60,
      JSON.stringify(wait),
    );
  }
  {
    // (b2) The run's questions run out while the window is still open: the run says the outcome is still open.
    const r = await trialRun({ trial: false, include: 'never', advanceSeconds: 5, maxLookups: 3, behaviour: { broadcast: 'rpc error' } });
    check(
      'an error answer, "not known", and the run\'s questions run out before the window closes: "Not found yet", word for word, the transaction may still be included; exit 1; nothing sent again',
      r.done.settlement.transactions[0]?.outcome === 'unknown' &&
        r.lines.includes(
          `  [run] Not found yet: the run used up its questions after 3 question(s) by its hash, the last at 2026-12-19T12:00:10Z, before the authorisation's window closes at ${VALID_BEFORE}. ` +
            'The transaction may still be included: look its hash up on Ethereum Sepolia. It is never sent again.',
        ) &&
        r.done.outcomes[0].result === 'stopped' &&
        r.done.exitCode === 1 &&
        r.sleeps === 2 &&
        sentOnceOnly(r),
      r.text.slice(-2500),
    );
  }
  {
    // (c) The questions by hash fail, and the transaction is included later, inside the window.
    const r = await trialRun({ trial: false, include: 'later', includeAfterSleeps: 1, behaviour: { broadcast: 'rpc error, included', lookup: 'rpc error' } });
    const found = r.w.chain.receipts.get(r.hash)?.blockNumber;
    const block = found === undefined ? 'none' : String(BigInt(found));
    check(
      'an error answer and a failed question by hash, then included inside the window: "unknown", found and paid after Scout stopped, word for word; one transaction, one broadcast',
      r.done.settlement.transactions[0]?.outcome === 'unknown' &&
        r.node.lookups === 1 &&
        r.text.includes(
          `The node at ${HOST} answered the company's settlement transaction ${r.hash} with an error (${STAND_IN_SAID}), but asking it for the transaction by its hash failed (RPC error -32603: the stand-in cannot look this up (eth_getTransactionByHash)), so whether the network received it is unknown.`,
        ) &&
        r.lines.includes(`  [run] Found after 2 question(s) by its hash: the settlement transaction ${r.hash} was included in block ${block}, and the shop paid order ord_0001 (receipt rcpt_ord_0001).`) &&
        r.done.outcomes[0].result === 'paid after Scout stopped' &&
        sentOnceOnly(r),
      r.text.slice(-2500),
    );
  }
  {
    // (c2) The questions by hash fail, and the transaction is never included.
    const r = await trialRun({ trial: false, include: 'never', advanceSeconds: 200, behaviour: { broadcast: 'rpc error', lookup: 'connection fails' } });
    check(
      'an error answer, a failed question by hash, never included: the run looks until the window has closed and says the order can no longer be paid; exit 1',
      r.done.settlement.transactions[0]?.outcome === 'unknown' &&
        r.lines.some((l) => l.startsWith(`  [run] Not found: the shop did not find the settlement transaction ${r.hash} after 3 question(s) by its hash`) && l.endsWith('so order ord_0001 can no longer be paid.')) &&
        r.done.outcomes[0]?.settlementWait?.at > signedValidBefore(r) + 60 &&
        r.done.exitCode === 1 &&
        sentOnceOnly(r),
      r.text.slice(-2500),
    );
  }


  // -------------------------------------------------------------------------
  section("A run with --settle whose node cannot yet serve the block that included the settlement (slice p33-22c): never a refusal, and the run's words");

  /** The shop's state read without waiting: the default number of attempts, the pauses counted. */
  const quickStateReads = () => {
    const pauses = [];
    return { pauses, wait: { attempts: 16, intervalMs: 2000, sleep: async (ms) => void pauses.push(ms) } };
  };
  const notSettledYet = (r, n, maxLookups) =>
    `  [run] Scout has stopped, but the shop's order ord_0001 is not settled yet: its settlement transaction ${r.hash} was included in block ${n}, but the shop could not yet read the token's state of the authorisation as of that block. ` +
    `The run keeps asking (the shop's own lookup: one question to the node every 5 seconds, at most ${maxLookups} questions) until the shop pays or refuses the order; the authorisation's window does not end this, because the transaction is already included. Nothing is signed or sent again.`;
  const includedBlock = (r) => {
    const found = r.hash ? r.w.chain.receipts.get(r.hash)?.blockNumber : undefined;
    return found === undefined ? null : BigInt(found);
  };
  {
    // (a) Included at once; the node serves the block only after the run's second pause.
    let serving = false;
    const lagging = createLaggingNode({ cannotServe: () => !serving });
    const reads = quickStateReads();
    const r = await trialRun({ trial: false, include: 'at once', shopTransport: lagging.make, stateReadWait: reads.wait, onSleep: (n) => { if (n === 2) serving = true; } });
    const n = includedBlock(r);
    const order = r.done.shop.orders().find((o) => o.order_id === 'ord_0001');
    check(
      "the node cannot serve the settlement's block during the hand-in: the shop's line says it was included and is neither paid nor refused, and Scout is told the shop could not take it yet",
      n !== null &&
        r.lines.some((l) => l.startsWith(`      [shop] ord_0001: The settlement transaction ${r.hash} was included in block ${n}, and its receipt shows the token's Transfer of exactly `) && l.includes(`(it tried for about 30 seconds; the last reason: ${HEADER_NOT_FOUND}). Whether the order is paid is not established yet: it is neither paid nor refused`)) &&
        r.text.includes(`The shop could not take it yet: The settlement transaction ${r.hash} was included in block ${n}, and its receipt shows`) &&
        reads.pauses.length === 15,
      r.text.slice(-3000),
    );
    check(
      '  the run says, word for word, that the order is not settled yet and that the window does not end its wait',
      r.lines.includes(notSettledYet(r, n, 20)),
      r.text.slice(-2500),
    );
    check(
      '  once the node serves the block, the run finds the order paid, word for word; "paid after Scout stopped", exit 1; never refused; one transaction, one broadcast',
      r.lines.includes(`  [run] Found after 3 question(s) by its hash: the settlement transaction ${r.hash} was included in block ${n}, and the shop paid order ord_0001 (receipt rcpt_ord_0001).`) &&
        r.done.outcomes[0].result === 'paid after Scout stopped' &&
        r.done.exitCode === 1 &&
        !order?.history.some((h) => h.text.startsWith('Refused:')) &&
        r.node.raws.length === 1 &&
        r.done.settlement.transactions.length === 1,
      r.text.slice(-2500),
    );
    check(
      "  every read of the token's state after the settlement was at exactly the block that included it",
      lagging.record.stateReads.filter((x) => x.afterSettlement).length > 16 && lagging.record.stateReads.filter((x) => x.afterSettlement).every((x) => x.tag === '0x' + n.toString(16)),
      JSON.stringify(lagging.record.stateReads.filter((x) => x.afterSettlement).map((x) => x.tag)),
    );
  }
  {
    // (b) The node never serves the block, and the authorisation's window passes while the run asks.
    const lagging = createLaggingNode({ cannotServe: () => true });
    const reads = quickStateReads();
    const r = await trialRun({ trial: false, include: 'at once', advanceSeconds: 200, maxLookups: 3, shopTransport: lagging.make, stateReadWait: reads.wait });
    const n = includedBlock(r);
    const wait = r.done.outcomes[0]?.settlementWait;
    const order = r.done.shop.orders().find((o) => o.order_id === 'ord_0001');
    check(
      "a node that never serves the block: the window's close does not end the wait (the transaction is included); the run asks until its questions run out and says, word for word, that the order is neither paid nor refused",
      n !== null &&
        r.lines.includes(notSettledYet(r, n, 3)) &&
        r.lines.includes(
          `  [run] Included, not confirmed: the settlement transaction ${r.hash} was included in block ${n}, but after 3 question(s) by its hash, the last at 2026-12-19T12:06:40Z, ` +
            `the shop still could not read the token's state of the authorisation as of that block (the last reason: ${HEADER_NOT_FOUND}), so order ord_0001 is neither paid nor refused. ` +
            'The run used up its questions. Look the hash up on Ethereum Sepolia. It is never sent again.',
        ) &&
        !r.lines.some((l) => l.includes('can no longer be paid') || l.includes('[run] Not found')),
      r.text.slice(-2500),
    );
    check(
      '  the order stays "settling", never refused; the wait ended with its questions used up after the window had closed; "Path 2 did not complete.", exit 1; one transaction, one broadcast',
      order?.state === 'settling' &&
        !order.history.some((h) => h.text.startsWith('Refused:')) &&
        wait?.ended === 'lookups used up' &&
        wait.at > wait.deadline &&
        wait.includedIn === String(n) &&
        r.lines.includes('Path 2 did not complete.') &&
        r.done.outcomes[0].result === 'stopped' &&
        r.done.exitCode === 1 &&
        r.node.raws.length === 1,
      JSON.stringify(wait) + ' ' + order?.state,
    );
  }
  {
    // (b2) The transaction is included only after the run began to wait (so the run's first reading of the order names
    // no block), the node never serves that block, and the authorisation's window passes afterwards.
    const lagging = createLaggingNode({ cannotServe: () => true });
    const reads = quickStateReads();
    const r = await trialRun({ trial: false, include: 'later', includeAfterSleeps: 1, advanceSeconds: 200, maxLookups: 4, shopTransport: lagging.make, stateReadWait: reads.wait });
    const n = includedBlock(r);
    const wait = r.done.outcomes[0]?.settlementWait;
    const order = r.done.shop.orders().find((o) => o.order_id === 'ord_0001');
    check(
      "an inclusion the shop learns of only while the run waits: from then on the window's close does not end the wait either; all four questions are asked and the order is neither paid nor refused",
      n !== null &&
        wait?.ended === 'lookups used up' &&
        wait.lookups === 4 &&
        wait.at > wait.deadline &&
        wait.includedIn === String(n) &&
        order?.state === 'settling' &&
        !order.history.some((h) => h.text.startsWith('Refused:')) &&
        r.lines.some((l) => l.startsWith(`  [run] Included, not confirmed: the settlement transaction ${r.hash} was included in block ${n}, but after 4 question(s) by its hash`)) &&
        !r.lines.some((l) => l.includes('can no longer be paid') || l.includes('[run] Not found')) &&
        r.node.raws.length === 1,
      JSON.stringify(wait) + ' ' + order?.state + ' ' + r.text.slice(-1500),
    );
  }
  {
    // (c) The trial of a lost answer, whose transaction is included but whose block the node never serves.
    const lagging = createLaggingNode({ cannotServe: () => true });
    const reads = quickStateReads();
    const r = await trialRun({ trial: true, include: 'at once', advanceSeconds: 200, maxLookups: 3, shopTransport: lagging.make, stateReadWait: reads.wait });
    const n = includedBlock(r);
    check(
      "the trial's verdict for that ending, word for word: not as it should, the transaction included, the order neither paid nor refused; exit 1",
      n !== null &&
        verdictOf(r) ===
          'The trial of a lost broadcast answer did not show all it is for. The submitter\'s lost-answer path went as it should: ' +
            `${pathPart(r.hash)}, and the shop found it included in block ${n}, but could not read the token's state of the authorisation as of that block, ` +
            'so order ord_0001 is neither paid nor refused. Look the hash up on Ethereum Sepolia.' &&
        r.done.exitCode === 1,
      verdictOf(r),
    );
  }

  // -------------------------------------------------------------------------
  section('The verdict on its own, and the bounds of the wait');
  {
    const tx = (outcome) => ({ transactions: [{ hash: '0xab', outcome }], methodsSent: ['eth_sendRawTransaction'], broadcastTrial: { outcome: 'answer began', reason: 'r' } });
    const shopWith = (facts) => ({ settlementOf: () => facts, orders: () => [] });
    const paid = cutBroadcastVerdict(tx('unknown'), { order: 'ord_0001' }, shopWith({ orderId: 'ord_0001', state: 'receipt issued', block: '7', receiptId: 'rcpt_ord_0001' }));
    check('a paid order after an unknown outcome: as it should', paid.asItShould && paid.sentence.endsWith('and the shop found it included in block 7 and paid order ord_0001 (receipt rcpt_ord_0001).'), paid.sentence);
    const accepted = cutBroadcastVerdict(tx('accepted by the node'), { order: 'ord_0001' }, shopWith({ orderId: 'ord_0001', state: 'receipt issued', block: '7', receiptId: 'r' }));
    check('  a paid order whose answer WAS read (accepted by the node): not as it should, whatever the order', !accepted.asItShould && accepted.sentence.includes('not an unknown one'), accepted.sentence);
    const noOrder = cutBroadcastVerdict(tx('unknown'), { order: null }, shopWith(null));
    check('  an unknown outcome and no order the run knows: not as it should', !noOrder.asItShould && noOrder.sentence.includes('how the shop\'s order ended is not known to the run'), noOrder.sentence);
    const twice = cutBroadcastVerdict({ ...tx('unknown'), methodsSent: ['eth_sendRawTransaction', 'eth_sendRawTransaction'] }, { order: 'ord_0001' }, shopWith({ orderId: 'ord_0001', state: 'receipt issued', block: '7', receiptId: 'r' }));
    check('  two broadcasts: not as it should, even with a paid order', !twice.asItShould && twice.sentence.includes('2 broadcast(s)'), twice.sentence);
    const two = cutBroadcastVerdict({ ...tx('unknown'), transactions: [{ hash: '0xab', outcome: 'unknown' }, { hash: '0xcd', outcome: 'unknown' }] }, { order: 'ord_0001' }, shopWith({ orderId: 'ord_0001', state: 'receipt issued', block: '7', receiptId: 'r' }));
    check('  two transactions signed: not as it should, even with a paid order', !two.asItShould && two.sentence.includes('2 transaction(s) signed'), two.sentence);
    check(
      'the bounds of the wait: one question every 5 seconds, a margin of 60 seconds, and at most enough questions for the longest window a run allows plus the margin',
      SETTLEMENT_WAIT.intervalMs === 5000 && SETTLEMENT_WAIT.marginSeconds === 60 && SETTLEMENT_WAIT.maxLookups === Math.ceil(((X402_TIME_LIMIT.maxSeconds + 60) * 1000) / 5000) + 1 && SETTLEMENT_WAIT.maxLookups === 121,
      JSON.stringify(SETTLEMENT_WAIT),
    );
    const runSource = fs.readFileSync(path.join(FOLDER, 'run.mjs'), 'utf8');
    check(
      "run.mjs prints the company's lines through the run (in order with the shop's), not with a console.log of its own",
      !/onEvent: \(text\) => console\.log\(`\s*\[company\]/.test(runSource) && /createSettlement: real\.settle\s*\? \(\{ onEvent \}\) =>/.test(runSource),
    );
    check('formatRfc3339Utc reads the window as the checks expect', formatRfc3339Utc(Date.parse(VALID_BEFORE) / 1000) === VALID_BEFORE);
  }
} catch (error) {
  check('the checks ran to the end without an unexpected error', false, error?.stack ?? String(error));
} finally {
  for (const close of closers.reverse()) await close().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
  companyKey.fill(0);
  finish();
}
