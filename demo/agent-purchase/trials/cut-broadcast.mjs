// THE TRIAL OF A LOST BROADCAST ANSWER (phase 32, slices p32-1 and p32-1f),
// for --trial-cut-broadcast only. run.mjs loads this file only when that
// option is given (and refuses the option without --settle); the company's
// node connection (shop/sepolia-sending-node.mjs) then hands the signed
// settlement transaction to sendThenCut below instead of sending it the usual
// way.
//
// What it does: it writes the JSON-RPC request (eth_sendRawTransaction with
// the signed transaction) to the node over a new connection of its own, waits
// until the node BEGINS TO ANSWER, and then closes the connection without
// reading the answer. The submitter is then told that the outcome is unknown,
// exactly as for an answer lost on the way back.
//
// Why it waits for the beginning of the answer (slice p32-1f). The first
// version (slice p32-1) closed the connection on the request's 'finish'
// event, that is when the request's last bytes had been handed to this Mac's
// operating system. On the device pass of 2026-12-20, against a public
// Ethereum Sepolia node behind a provider's front end, the transaction it
// sent that way reached no node at all: the trial lost the request, not the
// answer. A connection closed that early can be dropped before anything acts
// on the request.
//
// Where the cut is now, and what it proves. Node.js emits the request's
// 'response' event when the status line and the headers of the answer have
// been received and parsed. In the installed Node.js (v24.21.0), the source of
// lib/_http_common.js as embedded in the node binary builds the response in
// parserOnHeadersComplete and hands it on at its end (line 125,
// `return parser.onIncoming(incoming, shouldKeepAlive)`); for a client request
// onIncoming is parserOnIncomingClient (lib/_http_client.js, tickOnSocket,
// line 1104), which emits 'response' (line 971) and never does so for an
// informational 1xx answer (lines 908-929). The type documentation installed
// with the repository (node_modules/@types/node/http.d.ts, version 26.6.3,
// ClientRequest) says the same: "'response' will be emitted from the request
// object when the response headers have been received". So at the cut:
//  - the server at the node's address (the node itself, or a provider's
//    front end before it) has sent the status line and the headers of an
//    answer to this request, so the request reached it;
//  - the program has not read the answer: the 'response' handler below takes
//    no argument, so neither the status, nor a header, nor a byte of the body
//    is looked at. (Node's own parser has parsed the status line and the
//    headers to emit the event, and any body bytes that arrived in the same
//    packet are buffered inside Node and dropped when the connection is
//    closed; the program never sees them.)
// What it does NOT prove: that the node accepted the transaction, or passed
// it on (the answer, which would say, is not read), or that a provider's
// front end waited for the node before it began to answer. Whether the
// network took the transaction is then learned only by looking for its hash,
// which the shop does.
//
// Why at 'response' and not lower, at the socket's first byte of data. A
// first byte proves only that something came back on the connection: it may
// be the start of an answer that is never completed, or bytes that are not
// HTTP at all. The 'response' event proves that a complete status line and
// complete headers of an HTTP answer arrived, which is the earliest point at
// which "the server answered this request" is known; it is also Node's public
// interface, where the socket's data belongs to Node's own HTTP parser
// (lib/_http_client.js, tickOnSocket, line 1105 `socket.on('data',
// socketOnData)`). The cost is a few more bytes received before the cut,
// which are not read either.
//
// The ways a broadcast can end, told apart in what sendThenCut returns
// (CUT_OUTCOMES):
//  - "answer began": the request was handed over whole (the 'finish' event:
//    lib/_http_outgoing.js, onFinish, lines 1128-1141, called when the final
//    write to the connection completes) and then the answer began. The
//    expected case. Outcome unknown.
//  - "answered before the request was handed over": the answer began before
//    'finish' (a server that answers early). Outcome unknown.
//  - "no answer in time": the request was handed over whole, but no answer
//    began within the time limit. The node may have acted on it. Outcome
//    unknown.
//  - "closed without an answer": the request was handed over whole, then the
//    connection ended before any answer began. Outcome unknown.
//  - "cut while sending": the connection was made, but it ended (or the time
//    limit passed) before 'finish'. Part or all of the request may have left
//    this Mac. Outcome unknown.
//  - "not sent": the connection was never made (no 'connect' event on the
//    socket). Until a socket connects, Node keeps what is written to it in
//    memory (lib/net.js, Socket.prototype._writeGeneric, lines 1231-1244: "If
//    we are still connecting, then buffer this for later."), so no byte of
//    the request can have left this Mac. Also an address that is not an http
//    or https URL. Nothing was sent.
// For an https address the socket is a TLS socket, which connects its TCP
// connection itself (lib/_tls_wrap.js, connect, line 1902) and emits
// 'connect' then, before the TLS handshake. A handshake that fails therefore
// counts as "cut while sending" and not as "not sent": the request cannot
// have been encrypted and sent before the handshake, but that happens in
// Node's TLS layer (C++), which was not read, so the trial does not claim it.
// What 'finish' means for an https request (whether the TLS layer completes
// the write only when the encrypted bytes reach the operating system) was not
// read either; the cut does not depend on it.
//
// It guarantees that the request is sent once (no retry of any kind) and that
// the program never reads the node's answer. The node's address may hold a
// key: it is used only to open the connection, and no error text from the
// platform (which could repeat it) is passed on; every reason below is a fixed
// sentence.

import http from 'node:http';
import https from 'node:https';

/** The option that switches this trial on. */
export const CUT_BROADCAST_OPTION = '--trial-cut-broadcast';

/**
 * How a cut broadcast ended (the `outcome` member of sendThenCut's answer).
 * Every one but NOT_SENT leaves the outcome of the broadcast unknown.
 * shop/sepolia-sending-node.mjs, which must not load this file, keeps the same
 * strings; a check compares the two lists.
 */
export const CUT_OUTCOMES = Object.freeze({
  ANSWER_BEGAN: 'answer began',
  ANSWERED_EARLY: 'answered before the request was handed over',
  NO_ANSWER_IN_TIME: 'no answer in time',
  CLOSED_WITHOUT_ANSWER: 'closed without an answer',
  CUT_WHILE_SENDING: 'cut while sending',
  NOT_SENT: 'not sent',
});

function seconds(ms) {
  return Math.max(0, Math.round(ms / 1000));
}

/** The fixed sentence for each way a broadcast ended; no platform text. */
function reasonFor(outcome, { timedOut, timeoutMs, detail = null }) {
  switch (outcome) {
    case CUT_OUTCOMES.ANSWER_BEGAN:
      return 'the request was handed over whole, and the node began to answer (the status line and the headers of its answer arrived); the connection was then closed without reading the answer';
    case CUT_OUTCOMES.ANSWERED_EARLY:
      return 'the node began to answer before the whole request had been handed over; the connection was then closed without reading the answer';
    case CUT_OUTCOMES.NO_ANSWER_IN_TIME:
      return `the request was handed over whole, but the node did not begin to answer within ${seconds(timeoutMs)} seconds, so the connection was closed`;
    case CUT_OUTCOMES.CLOSED_WITHOUT_ANSWER:
      return 'the request was handed over whole, but the connection ended before the node began to answer';
    case CUT_OUTCOMES.CUT_WHILE_SENDING:
      return timedOut
        ? `the connection was made, but the whole request had not been handed over within ${seconds(timeoutMs)} seconds, so the connection was closed; part or all of the request may have left this Mac`
        : 'the connection was made, but it ended before the whole request had been handed over; part or all of the request may have left this Mac';
    case CUT_OUTCOMES.NOT_SENT:
      return (
        detail ??
        (timedOut
          ? `the connection to the node could not be made within ${seconds(timeoutMs)} seconds, so no byte of the request left this Mac`
          : 'the connection to the node could not be made, so no byte of the request left this Mac')
      );
    default:
      throw new Error(`no sentence for ${outcome}`);
  }
}

/**
 * Sends `body` (a JSON-RPC request) to `url` with POST, once, waits until the
 * node begins to answer, and closes the connection without reading the
 * answer. Never rejects: it resolves with what is known of the broadcast,
 *
 *   { outcome, connected, handedOver, answerBegan, reason }
 *
 * where `outcome` is one of CUT_OUTCOMES, `connected` says whether the
 * connection was made, `handedOver` whether the whole request was handed over
 * (the request's 'finish' event), `answerBegan` whether the answer's status
 * line and headers arrived, and `reason` is a fixed sentence that says what is
 * and is not known.
 *
 * @param {string} url an http or https address (the node's)
 * @param {string} body
 * @param {{ timeoutMs?: number }} [options] how long to wait for the connection, the hand-over and the beginning of
 *   the answer, together
 */
export function sendThenCut(url, body, { timeoutMs = 60_000 } = {}) {
  const notSent = (detail) => ({ outcome: CUT_OUTCOMES.NOT_SENT, connected: false, handedOver: false, answerBegan: false, reason: detail });
  let address;
  try {
    address = new URL(url);
  } catch {
    return Promise.resolve(notSent('the node address is not a URL, so nothing was sent'));
  }
  const library = address.protocol === 'https:' ? https : address.protocol === 'http:' ? http : null;
  if (!library) return Promise.resolve(notSent('the node address is neither http nor https, so nothing was sent'));
  const payload = Buffer.from(body, 'utf8');
  return new Promise((resolve) => {
    const seen = { connected: false, handedOver: false, answerBegan: false };
    let settled = false;
    let request = null;
    let timer = null;
    function end(outcome, { timedOut = false } = {}) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Closed at once; nothing that arrived is read.
      request?.destroy();
      resolve({ ...seen, outcome, reason: reasonFor(outcome, { timedOut, timeoutMs }) });
    }
    /** What a connection that ended (or a time limit that passed) means, by how far the request had come. */
    function endedBeforeAnswer({ timedOut = false } = {}) {
      if (seen.handedOver) return end(timedOut ? CUT_OUTCOMES.NO_ANSWER_IN_TIME : CUT_OUTCOMES.CLOSED_WITHOUT_ANSWER, { timedOut });
      if (seen.connected) return end(CUT_OUTCOMES.CUT_WHILE_SENDING, { timedOut });
      return end(CUT_OUTCOMES.NOT_SENT, { timedOut });
    }
    try {
      // agent: false, so that the connection is this request's own and closing it touches nothing else.
      request = library.request(address, {
        method: 'POST',
        agent: false,
        headers: { 'content-type': 'application/json', 'content-length': String(payload.length) },
      });
    } catch {
      // No request object, so no socket: nothing can have been sent.
      resolve(notSent('the request to the node could not be made, so nothing was sent'));
      return;
    }
    timer = setTimeout(() => endedBeforeAnswer({ timedOut: true }), timeoutMs);
    request.on('socket', (socket) => {
      // The connection is made when the socket emits 'connect' (lib/net.js, afterConnect); until then
      // nothing written to it leaves this Mac. With agent: false the socket is new and still connecting here.
      if (socket.connecting) socket.once('connect', () => (seen.connected = true));
      else if (!socket.destroyed) seen.connected = true;
    });
    request.on('finish', () => {
      seen.handedOver = true;
    });
    // The cut. The handler takes no argument: nothing of the answer is read.
    request.on('response', () => {
      seen.answerBegan = true;
      end(seen.handedOver ? CUT_OUTCOMES.ANSWER_BEGAN : CUT_OUTCOMES.ANSWERED_EARLY);
    });
    request.on('error', () => endedBeforeAnswer());
    request.on('close', () => endedBeforeAnswer());
    request.end(payload);
  });
}
