// The fetch function slice p32-6e gives the community agent (see README.md in
// this folder). Plain Node, no third-party code, no demonstration import: the
// runner copies it into the run folder, where the driver loads it inside the
// sandbox, and the offline check tests it.
//
// The community agent sends requests only to https URLs on a public host name
// (its http.ts, httpsUrl and checkPublicHost), and the demonstration's shop
// listens on plain HTTP on 127.0.0.1. This function stands between them, in
// the agent's own process, in place of a network:
//
//  - It answers only https URLs whose host is one of the names it was given
//    (a name under the reserved top-level domain .example), with no port, no
//    user name and no password. Every other URL is refused with an error and
//    never reaches anything.
//  - For each name it serves two documents itself, to GET only: the discovery
//    document at /.well-known/poppy.json and the OpenAPI description at
//    /openapi.json. They are written by documents.mjs and say what the shop
//    really does; the shop serves neither.
//  - Every other request to a name is sent, with its method, path and query,
//    headers and body, to that name's shop at http://127.0.0.1:<port> with
//    redirect "manual", and the shop's answer is handed back as it came. The
//    function adds no header, removes none and changes no answer.
//  - Each request is recorded (method, name, path, the Poppy-* headers it
//    carried, the status), so that the run can show what crossed.
//
// Since slice p32-6g it also holds postToWalletInterface, the one way the
// driver reaches the wallet interface (see its comment and driver.mjs's
// header): it is here, and not in driver.mjs, so that the offline check can
// test it without loading the agent.

import http from 'node:http';

/** The reserved top-level domain the names must use (RFC 6761, section 6.5). */
export const NAME_SUFFIX = '.example';

/** The two paths the function answers itself, to GET only. */
export const DISCOVERY_PATH = '/.well-known/poppy.json';
export const OPENAPI_PATH = '/openapi.json';

/** The request headers the record keeps the value of (lower case). The Session token is recorded as present or not, not by value. */
const RECORDED_HEADERS = ['poppy-version', 'poppy-extensions', 'poppy-approval', 'content-type'];

function checkName(name) {
  if (typeof name !== 'string' || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(name) || !name.endsWith(NAME_SUFFIX)) {
    throw new Error(`A shop name must be a lower-case host name under ${NAME_SUFFIX}, not ${JSON.stringify(name)}.`);
  }
  return name;
}

function checkShopOrigin(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Error(`The shop's address must be http://127.0.0.1:<port>, not ${JSON.stringify(origin)}.`);
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.search || url.username || url.password || `${url.origin}` !== origin) {
    throw new Error(`The shop's address must be http://127.0.0.1:<port>, not ${JSON.stringify(origin)}.`);
  }
  return url.origin;
}

/**
 * Makes the fetch function.
 *
 * @param {object} options
 * @param {Record<string, { shopOrigin: string, discovery: object, openapi: object }>} options.names
 *   for each name, the shop it stands for and the two documents it serves
 * @param {typeof fetch} options.realFetch the platform's fetch, used only for http://127.0.0.1:<port>
 * @param {(entry: object) => void} [options.record] told of every request and its answer
 * @returns {typeof fetch}
 */
export function createShopFetch({ names, realFetch, record = () => {} }) {
  if (typeof realFetch !== 'function') throw new Error('The function needs the platform fetch.');
  const table = new Map();
  for (const [name, entry] of Object.entries(names ?? {})) {
    checkName(name);
    table.set(name, {
      shopOrigin: checkShopOrigin(entry.shopOrigin),
      documents: new Map([
        [DISCOVERY_PATH, JSON.stringify(entry.discovery)],
        [OPENAPI_PATH, JSON.stringify(entry.openapi)],
      ]),
    });
  }
  if (table.size === 0) throw new Error('The function needs at least one name.');

  return async function shopFetch(input, init = {}) {
    if (input instanceof Request) throw new Error('The function takes a URL and options, not a Request object.');
    let url;
    try {
      url = new URL(String(input));
    } catch {
      throw new Error(`Refused: ${JSON.stringify(String(input))} is not a URL.`);
    }
    if (url.protocol !== 'https:') throw new Error(`Refused: ${url.href} is not https.`);
    if (url.username || url.password) throw new Error('Refused: a URL with a user name or password.');
    if (url.port !== '') throw new Error(`Refused: ${url.host} names a port; the names this function serves have none.`);
    const entry = table.get(url.hostname);
    if (!entry) throw new Error(`Refused: ${url.hostname} is not a name this function serves (${[...table.keys()].join(', ')}).`);
    const method = String(init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const seen = Object.fromEntries(RECORDED_HEADERS.filter((h) => headers.has(h)).map((h) => [h, headers.get(h)]));
    const base = { method, name: url.hostname, path: url.pathname, query: url.search, headers: seen, sessionToken: headers.has('poppy-session') };

    const document = entry.documents.get(url.pathname);
    if (document !== undefined) {
      if (method !== 'GET') {
        record({ ...base, status: 405, answeredBy: 'shim' });
        return new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405, headers: { Allow: 'GET', 'Content-Type': 'application/json' } });
      }
      record({ ...base, status: 200, answeredBy: 'shim' });
      return new Response(document, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }

    const target = `${entry.shopOrigin}${url.pathname}${url.search}`;
    const response = await realFetch(target, {
      method,
      headers,
      ...(init.body === undefined || init.body === null ? {} : { body: init.body }),
      redirect: 'manual',
      ...(init.signal ? { signal: init.signal } : {}),
    });
    record({ ...base, status: response.status, answeredBy: 'shop' });
    return response;
  };
}

/**
 * One POST of a JSON payload to the wallet interface at `walletOrigin`
 * (http://127.0.0.1:<port>), at /<purpose>, written with node:http and not
 * with fetch: Node's fetch gives up on an answer whose headers take more than
 * 300 seconds (see driver.mjs's header), and in the real mode a person reads
 * each card on the phone and passes the fingerprint first. With
 * `agent: false` node:http makes a plain Agent of its own, so no socket is
 * pooled and no timeout is set but the one here: the request is destroyed
 * when `deadlineMs` has passed without the whole answer. node:http writes the
 * Host header "127.0.0.1:<port>" and no Origin header, as the wallet
 * interface's rule needs. Answers { status, text }, or rejects with the
 * deadline's sentence or the connection's error.
 */
export function postToWalletInterface(walletOrigin, purpose, payload, deadlineMs) {
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0) return Promise.reject(new Error(`no wait is given for the wallet interface's ${purpose}`));
  const { hostname, port } = new URL(walletOrigin);
  const body = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    let timer = null;
    const req = http.request(
      { host: hostname, port: Number(port), method: 'POST', path: `/${purpose}`, agent: false, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode, text });
        });
        res.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      },
    );
    timer = setTimeout(() => req.destroy(new Error(`the wallet interface did not answer the ${purpose} request within ${deadlineMs / 1000} seconds`)), deadlineMs);
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.end(body);
  });
}
