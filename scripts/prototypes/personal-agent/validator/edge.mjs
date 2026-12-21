// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
// The outside layer of slice p32-6b (see README.md in this folder): the
// smallest thing that stands where a real company's edge would stand, in front
// of the demonstration shop, which it does not change, so that the Personal
// Agent Protocol's own validator can be pointed at it. (The shop itself was
// changed in slice p32-6c, to follow the Operations extension on Path 1; the
// description below was brought up to date with it.)
//
// It is a TLS listener on 127.0.0.1 only, with a certificate made at run time
// and kept outside the repository. It answers four paths itself, and only to
// GET:
//
//   /.well-known/poppy.json            the discovery document (poppyDocument below)
//   /openapi.json                      a description of what the shop serves (openApiDocument below)
//   <identity path>/agent.json         the validator's test identity, the bytes of
//   <identity path>/jwks.json          .poppy/agent.json and .poppy/jwks.json, unchanged
//
// Every other request, whatever its method, is forwarded to the shop as it
// came (method, target, headers other than hop-by-hop ones, body), and the
// shop's answer is passed back as it came (status, headers other than
// hop-by-hop ones, body). The layer verifies nothing, adds no header to a
// request, and does not change a status code or a body of the shop's.
//
// Usage:
//   node edge.mjs --port 18443 --shop http://127.0.0.1:18402 \
//     --cert <run>/local-cert.pem --key <run>/local-key.pem \
//     --identity-dir <run>/.poppy [--identity-path /validator-agent]

import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import { COMPANY, MAX_QUANTITY, SHOP } from '../../../../demo/agent-purchase/shop/catalogue.mjs';

const HOST = '127.0.0.1';
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

function usage(message) {
  if (message) console.error(`edge.mjs: ${message}`);
  console.error(
    'usage: node edge.mjs --port <n> --shop http://127.0.0.1:<n> --cert <pem> --key <pem> --identity-dir <dir> [--identity-path /validator-agent]',
  );
  process.exit(2);
}

function readOptions(argv) {
  const options = { port: 18443, shop: 'http://127.0.0.1:18402', cert: null, key: null, identityDir: null, identityPath: '/validator-agent' };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]];
    if (value === undefined) usage(`${name} needs a value`);
    if (name === '--port') options.port = Number(value);
    else if (name === '--shop') options.shop = value;
    else if (name === '--cert') options.cert = value;
    else if (name === '--key') options.key = value;
    else if (name === '--identity-dir') options.identityDir = value;
    else if (name === '--identity-path') options.identityPath = value.replace(/\/+$/, '');
    else usage(`unknown option ${name}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) usage('--port must be 1 to 65535');
  if (!options.cert || !options.key || !options.identityDir) usage('--cert, --key and --identity-dir are required');
  const shop = new URL(options.shop);
  // The layer forwards to this Mac's loopback address only.
  if (shop.protocol !== 'http:' || shop.hostname !== HOST || shop.pathname !== '/' || shop.search) usage('--shop must be http://127.0.0.1:<port>');
  if (!/^\/[A-Za-z0-9._~\-/]*$/.test(options.identityPath)) usage('--identity-path must be a plain absolute path');
  options.shopPort = Number(shop.port || 80);
  return options;
}

const options = readOptions(process.argv.slice(2));
const domain = `${HOST}:${options.port}`;
const origin = `https://${domain}`;

/**
 * The discovery document, for the simplest setup the specification allows that
 * is true of the shop (content/versions/1.0/spec.mdx section 3.1, lines
 * 178-194 of the clone at b34f347; README.md in this folder says why each
 * member is true).
 */
export const poppyDocument = {
  protocol_version: '1.0',
  organization: { name: COMPANY, domain },
  apis: [
    {
      type: 'openapi',
      url: `${origin}/openapi.json`,
      description: `${SHOP}, a demonstration shop on a test network: its catalogue, and orders paid in test USDC after a signed approval (Path 1) or by x402 (Path 2). Nothing real is sold.`,
    },
  ],
  extensions: { operations: [{ version: '3' }] },
};

const refusal = {
  type: 'object',
  required: ['error', 'reason'],
  properties: {
    error: { type: 'string', description: '"refused" for a refusal by the shop; "internal" for an error it did not expect (HTTP 500).' },
    order_id: { type: 'string' },
    state: { type: 'string' },
    reason: { type: 'string', description: 'One plain sentence.' },
  },
};
const refused = (description) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Refusal' } } } });
const json = (description, schema = { type: 'object' }) => ({ description, content: { 'application/json': { schema } } });
const orderId = { name: 'order_id', in: 'path', required: true, schema: { type: 'string' }, description: 'The order id the shop gave, such as ord_0001.' };
const declaration = {
  name: 'Poppy-Extensions',
  in: 'header',
  required: false,
  schema: { type: 'string' },
  description: 'Path 1 needs "operations";v="3" (the Operations extension, version 3); without it the shop answers 403 extension_required and starts no order. Path 2 needs none.',
};
const common = { 413: refused('The request body is larger than 64 KiB.'), 500: refused('The shop met an error it did not expect.') };

/**
 * A description of what the shop serves at the API paths, and nothing more
 * (demo/agent-purchase/shop/shop.mjs: route(), orderRequest(),
 * approvalRequest(), handOrder() and the refusals they throw). The presenter's
 * HTML page at / is a web page, not an API, and is left out.
 */
export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: `${SHOP} (${COMPANY}): the demonstration shop's API`,
    version: 'phase-32',
    description:
      'A demonstration on a test network: nothing real is sold. Prices are in test USDC. The shop reads no Poppy-Session or Poppy-Version header and has no sign-in; it describes no security scheme because it has none. On Path 1 it reads Poppy-Extensions (the Operations extension must be declared) and takes the approval on a repeat of POST /orders with the Poppy-Approval header.',
  },
  servers: [{ url: origin }],
  paths: {
    '/catalogue': {
      get: {
        operationId: 'getCatalogue',
        summary: 'The catalogue: items, prices in base units and in words, the largest quantity, the paths offered, the token and the payee.',
        responses: { 200: json('The catalogue.'), ...common },
      },
    },
    '/orders': {
      get: {
        operationId: 'listOrders',
        summary: 'Every order, with its state and history.',
        responses: { 200: json('The orders.', { type: 'object', properties: { orders: { type: 'array', items: { type: 'object' } } } }), ...common },
      },
      post: {
        operationId: 'startOrder',
        summary:
          'Start an order. Path 1 answers 403 approval_required with an operation, to a request that declares the Operations extension; Path 2 answers 402 with the PAYMENT-REQUIRED header. Path 1\'s approval: the same request repeated, with the same body and the Poppy-Approval header.',
        parameters: [
          declaration,
          { name: 'Poppy-Approval', in: 'header', required: false, schema: { type: 'string' }, description: 'Path 1, on the repeated request: the approval, an RFC 9651 Dictionary.' },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['item_id', 'quantity', 'path'],
                additionalProperties: false,
                properties: {
                  item_id: { type: 'string' },
                  quantity: { type: 'integer', minimum: 1, maximum: MAX_QUANTITY },
                  path: { type: 'integer', enum: [1, 2] },
                },
              },
            },
          },
        },
        responses: {
          200: json('Path 1, the repeated request with the approval: the approval was accepted (or, repeated, the first answer again).'),
          400: refused(
            'A malformed request: not JSON, a member other than item_id, quantity and path, a bad quantity or a bad path; a Poppy-Approval that cannot be read; a Poppy-Approval on Path 2.',
          ),
          402: json('Path 2 (x402): payment required; the PAYMENT-REQUIRED header carries the offer.'),
          403: json(
            'Path 1: approval_required with the operation (the Operations extension, version 3), also the answer to an approval that does not hold for the request; or extension_required when the request does not declare the extension.',
            {
              type: 'object',
              required: ['error'],
              properties: { error: { enum: ['approval_required', 'extension_required'] }, operation: { type: 'object' }, extension: { const: 'operations' }, reason: { type: 'string' } },
            },
          ),
          404: refused('There is no such item.'),
          409: refused('Path 2 is not available at this shop; or an approval of an order that was refused.'),
          422: refused('An approval that does not hold; the order is refused.'),
          503: refused('An approval of an order whose approval is still being checked; the Retry-After header says when to send it again.'),
          ...common,
        },
      },
    },
    '/orders/{order_id}': {
      parameters: [orderId],
      get: {
        operationId: 'getOrder',
        summary: 'One order, with its state and history.',
        responses: { 200: json('The order.'), 404: refused('There is no such order.'), ...common },
      },
      post: {
        operationId: 'handInForOrder',
        summary:
          "The order's next step: Path 1, after its approval, the body { \"transaction\": \"0x...\" }; Path 2 the PAYMENT-SIGNATURE header (with nothing, a Path 2 order answers with its offer again). An approval sent here is refused.",
        parameters: [{ name: 'PAYMENT-SIGNATURE', in: 'header', required: false, schema: { type: 'string' }, description: 'Path 2: the x402 payment payload.' }],
        requestBody: {
          required: false,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['transaction'],
                additionalProperties: false,
                properties: { transaction: { type: 'string', pattern: '^0x[0-9a-fA-F]{64}$' } },
              },
            },
          },
        },
        responses: {
          200: json('The payment was accepted, (Path 2) the settlement was confirmed with the PAYMENT-RESPONSE header, or (Path 1, with nothing) the order is approved and waits for its payment.'),
          400: refused('A malformed request, or an approval (it is taken on a repeat of POST /orders); the order is left as it was.'),
          402: json('Path 2: the offer again.'),
          404: refused('There is no such order.'),
          409: refused('A step out of order, such as a Path 1 order that waits for its approval; the order stays open.'),
          410: refused('The order expired.'),
          422: refused('An approval or a payment that does not hold; the order is refused.'),
          502: refused('The settlement was not confirmed while the shop waited.'),
          ...common,
        },
      },
    },
    '/orders/{order_id}/receipt': {
      parameters: [orderId],
      get: {
        operationId: 'getReceipt',
        summary: "The receipt of a paid order.",
        responses: { 200: json('The receipt.'), 404: refused('There is no such order, or it has no receipt yet.'), ...common },
      },
    },
  },
  components: { schemas: { Refusal: refusal } },
};

const served = new Map([
  ['/.well-known/poppy.json', () => Buffer.from(JSON.stringify(poppyDocument, null, 2) + '\n')],
  ['/openapi.json', () => Buffer.from(JSON.stringify(openApiDocument, null, 2) + '\n')],
  // The two public files keygen writes, read at each request so that keygen can
  // run after the layer starts. Never the private key files beside them.
  [`${options.identityPath}/agent.json`, () => readFileSync(join(options.identityDir, 'agent.json'))],
  [`${options.identityPath}/jwks.json`, () => readFileSync(join(options.identityDir, 'jwks.json'))],
]);

function log(line) {
  console.log(`[edge] ${new Date().toISOString()} ${line}`);
}

function stripHopByHop(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i += 2) if (!HOP_BY_HOP.has(raw[i].toLowerCase())) out.push(raw[i], raw[i + 1]);
  return out;
}

function serveOwn(req, res, path) {
  if (req.method !== 'GET') {
    res.writeHead(405, { Allow: 'GET', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'method_not_allowed' }));
    log(`${req.method} ${path} -> 405 (layer)`);
    return;
  }
  let body;
  try {
    body = served.get(path)();
  } catch (error) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'not_ready', reason: 'The test identity has not been generated yet (run keygen).' }));
    log(`GET ${path} -> 503 (layer: ${error.code ?? error.message})`);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': body.length });
  res.end(body);
  log(`GET ${path} -> 200 (layer)`);
}

function forward(req, res) {
  const upstream = http.request(
    { host: HOST, port: options.shopPort, method: req.method, path: req.url, headers: stripHopByHop(req.rawHeaders) },
    (answer) => {
      res.writeHead(answer.statusCode, answer.statusMessage, stripHopByHop(answer.rawHeaders));
      answer.pipe(res);
      log(`${req.method} ${req.url.split('?')[0]} -> ${answer.statusCode} (shop)`);
    },
  );
  upstream.on('error', (error) => {
    log(`${req.method} ${req.url.split('?')[0]} -> 502 (layer: the shop did not answer: ${error.code ?? error.message})`);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'bad_gateway', reason: 'The layer could not reach the shop.' }));
    } else res.destroy();
  });
  req.pipe(upstream);
}

const server = https.createServer({ cert: readFileSync(options.cert), key: readFileSync(options.key) }, (req, res) => {
  const path = new URL(req.url, origin).pathname;
  if (served.has(path)) serveOwn(req, res, path);
  else forward(req, res);
});

server.listen({ port: options.port, host: HOST }, () => {
  log(`listening on ${origin} (TLS, loopback only); forwarding everything else to http://${HOST}:${options.shopPort}`);
  log(`serving itself: ${[...served.keys()].join(', ')}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
  });
}
// demo:agent-purchase end
