// The rule the settlement signer and the node forwarder of slice p32-5d apply
// to every HTTP request before they read its body (see README.md in this
// folder, "Who can reach the signer and the forwarder"). Plain Node, no
// third-party code: signer.mjs and forwarder.mjs import it, and the offline
// check (check-x402-chain.mjs) tests it and both processes.
//
// Both processes listen on 127.0.0.1 only, so only a process on this Mac can
// reach them. That still includes a web browser on this Mac: a page can send
// a POST to http://127.0.0.1:<port>/ without asking anyone (a "simple"
// cross-origin request), and a page on a name the attacker controls can
// re-point that name at 127.0.0.1 (DNS rebinding) and then read the answers.
// A browser always sends an Origin header with a cross-origin POST, and in a
// rebinding attack the Host header names the attacker's name. This project's
// own callers send neither:
//  - x402's facilitator reaches the signer through the wrapper's
//    writeContract (facilitator.mjs), which calls Node's own fetch, and
//    reaches the forwarder through viem's http transport (viem 2.48.11,
//    _esm/utils/rpc/http.js lines 9-39: fetchFn defaults to the global fetch;
//    the headers are the URL's credentials, if any, and Content-Type).
//  - Node v24.21.0's fetch is undici 7.29.1. Its HTTP/1.1 client writes
//    `host: <the URL's hostname>:<the URL's port>` when the request carries
//    no Host header of its own (lib/dispatcher/client.js, where kHostHeader
//    is made, and lib/dispatcher/client-h1.js, writeH1, which writes it), so
//    http://127.0.0.1:4127/settle is sent with "Host: 127.0.0.1:4127". fetch
//    (lib/web/fetch/index.js) replaces a request origin of "client" by the
//    environment's origin, which is getGlobalOrigin()'s, undefined unless
//    setGlobalOrigin was called (lib/web/fetch/util.js,
//    EnvironmentSettingsObjectBase); appendRequestOriginHeader (the same
//    util.js) adds no Origin header when the origin is undefined.
//  The undici paths are the module names inside the copy built into Node
//  v24.21.0 (internal/deps/undici/undici), where the code was read. Both
//  facts were also observed: Node's fetch sent "host: 127.0.0.1:<port>" and
//  no Origin to a test listener on 127.0.0.1.
//
// What this rule does NOT stop: any other process of this user on this Mac.
// Such a process can send exactly the headers this project's callers send.
// What bounds it is what bounds a compromised facilitator: the signer's
// policy (signer-policy.mjs) and the forwarder's list (forwarder-policy.mjs).

/** The longest part of a Host header a refusal quotes, in characters. */
const QUOTED_MAX = 64;

const quoted = (value) => JSON.stringify(String(value).slice(0, QUOTED_MAX));

/**
 * Decides whether a request may be read at all, from its headers alone.
 * Answers null when it may, or the reason it may not (one phrase, without a
 * full stop). The request must carry exactly one Host header, whose value is
 * exactly "127.0.0.1:<port>", and no Origin header.
 *
 * @param {string[]} rawHeaders Node's req.rawHeaders: names and values in turn, as they came
 * @param {number} port the port the process listens on
 */
export function loopbackRefusal(rawHeaders, port) {
  const expected = `127.0.0.1:${port}`;
  const hosts = [];
  let origins = 0;
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    const name = String(rawHeaders[i]).toLowerCase();
    if (name === 'host') hosts.push(rawHeaders[i + 1]);
    else if (name === 'origin') origins += 1;
  }
  if (hosts.length === 0) return `the request has no Host header; only a request with "Host: ${expected}" is read`;
  if (hosts.length > 1) return `the request has ${hosts.length} Host headers; only a request with one, "${expected}", is read`;
  if (hosts[0] !== expected) return `the request's Host header is ${quoted(hosts[0])}, not "${expected}" (a request made through another name, as in DNS rebinding, is not read)`;
  if (origins > 0) return 'the request carries an Origin header, which a web browser sends and this project\'s own processes do not; a request from a web page is not read';
  return null;
}
