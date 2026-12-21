// THE TRIAL OF A LOST BROADCAST ANSWER (phase 32, slice p32-1), for
// --trial-cut-broadcast only. run.mjs loads this file only when that option is
// given (and refuses the option without --settle); the company's node
// connection (shop/sepolia-sending-node.mjs) then hands the signed settlement
// transaction to sendThenCut below instead of sending it the usual way.
//
// What it does: it writes the JSON-RPC request (eth_sendRawTransaction with
// the signed transaction) to the node over a new connection of its own, and
// as soon as Node.js reports that the request's last bytes have been handed
// to the operating system for sending (the request's 'finish' event, as
// Node.js documents it for http.ClientRequest), it closes the connection
// without reading any answer. The submitter is then told that the outcome is
// unknown, exactly as for an answer lost on the way back.
//
// What it can honestly guarantee, and what it cannot:
//  - It guarantees that the program never reads the node's answer, and that
//    the request is sent once (no retry of any kind).
//  - It does NOT guarantee that the bytes reached the node. 'finish' means
//    that the operating system has them, not that they left this Mac or
//    arrived; closing the connection at once may in some cases stop the last
//    of them.
//  - It does NOT guarantee what the node did with a request whose connection
//    closed before it answered: a node, or a provider's proxy in front of it,
//    may still pass the transaction on, or may drop the request.
// So after this trial the transaction may or may not be on its way, which is
// exactly the case the submitter's "outcome unknown" path is for: it sends
// nothing more, and the shop looks for the transaction by its hash.
//
// The node's address may hold a key: it is used only to open the connection,
// and no error text from the platform (which could repeat it) is passed on;
// every reason below is a fixed sentence.

import http from 'node:http';
import https from 'node:https';

/** The option that switches this trial on. */
export const CUT_BROADCAST_OPTION = '--trial-cut-broadcast';

/**
 * Sends `body` (a JSON-RPC request) to `url` with POST, once, and closes the
 * connection as soon as the request has been handed to the operating system.
 * Resolves with { handedOver: true }. Rejects with an Error whose
 * `trialReason` is a fixed sentence when the connection ended, failed or ran
 * out of time before that.
 *
 * @param {string} url an http or https address (the node's)
 * @param {string} body
 * @param {{ timeoutMs?: number }} [options]
 */
export function sendThenCut(url, body, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    let address;
    try {
      address = new URL(url);
    } catch {
      const error = new Error('the node address is not a URL');
      error.trialReason = 'the node address is not a URL';
      reject(error);
      return;
    }
    const library = address.protocol === 'https:' ? https : address.protocol === 'http:' ? http : null;
    if (!library) {
      const error = new Error('the node address is neither http nor https');
      error.trialReason = 'the node address is neither http nor https';
      reject(error);
      return;
    }
    const payload = Buffer.from(body, 'utf8');
    let settled = false;
    // agent: false, so that the connection is this request's own and closing it touches nothing else.
    const request = library.request(address, {
      method: 'POST',
      agent: false,
      headers: { 'content-type': 'application/json', 'content-length': String(payload.length) },
    });
    const timer = setTimeout(() => end(false, `the request was not handed over within ${Math.round(timeoutMs / 1000)} seconds`), timeoutMs);
    function end(handedOver, reason) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Closed at once; nothing that arrives is read.
      request.destroy();
      if (handedOver) {
        resolve({ handedOver: true });
      } else {
        const error = new Error(reason);
        error.trialReason = reason;
        reject(error);
      }
    }
    request.on('finish', () => end(true, null));
    // An answer that arrives before 'finish' (a node that answers early) is not read either.
    request.on('response', (response) => response.destroy());
    request.on('error', () => end(false, 'the connection failed'));
    request.on('close', () => end(false, 'the connection closed before the request was handed over'));
    request.end(payload);
  });
}
