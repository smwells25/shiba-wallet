// This project's own resource-server wrapper around x402's REFERENCE server
// packages (the Express middleware of @x402/express, @x402/core's
// x402ResourceServer, x402HTTPResourceServer and HTTPFacilitatorClient, and
// @x402/evm's ExactEvmScheme for servers, built unchanged from x402 commit
// 60254227619f7a4e9d4462db1d40e31f23f813fa), for slice p32-5c (see README.md
// in this folder).
//
// It is modelled on x402's published example,
// examples/typescript/servers/express/index.ts at that commit, and differs
// from it as follows:
//  - Ethereum Sepolia (eip155:11155111) only, no Solana.
//  - It listens on 127.0.0.1 only (the example gives no host).
//  - The facilitator's address is always given: the local facilitator of this
//    run. (The library's default is the hosted https://x402.org/facilitator,
//    core/src/http/httpFacilitatorClient.ts lines 15 and 379.) Its time limit
//    is set above the facilitator's own wait for a receipt.
//  - It calls x402's own initialize() before it listens, so its ready line
//    means that the facilitator's /supported answer was read and the routes
//    were validated against it (x402HTTPResourceServer.ts lines 504-513); the
//    middleware is then told not to initialise again.
//  - The price is an exact amount of one token (an AssetAmount), not a dollar
//    string.
//  - The routes and everything around them are this project's thin adapter
//    for Scout (shop-adapter.mjs): a catalogue, orders and receipts. x402's
//    code alone builds the 402 and its PAYMENT-REQUIRED header, verifies the
//    payment through the facilitator, settles it and writes PAYMENT-RESPONSE.
//
// It is run only inside the macOS sandbox of this slice, from a copy in the
// run folder, with its configuration file as the one argument:
//   node server.mjs <run folder>/p32-5d/config/server.json

import fs from 'node:fs';
import express from 'express';
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer, x402ResourceServer } from '@x402/express';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { createOrderBook, x402Routes } from './shop-adapter.mjs';

const configFile = process.argv[2];
if (!configFile) {
  console.error('usage: node server.mjs <config.json>');
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
const HOST = '127.0.0.1';

const book = createOrderBook(config, { log: (line) => console.log(line) });
const facilitatorClient = new HTTPFacilitatorClient({ url: config.facilitatorUrl, timeoutMs: config.facilitatorTimeoutMs });
const resourceServer = new x402ResourceServer(facilitatorClient).register(config.network, new ExactEvmScheme());
const httpServer = new x402HTTPResourceServer(resourceServer, x402Routes(config, book));
// x402's own start-up: reads the facilitator's /supported and validates the routes against it.
await httpServer.initialize();
const supported = await facilitatorClient.getSupported();

const app = express();
app.use(express.json());

// The adapter's own routes and refusals, before x402's middleware.
app.get('/catalogue', (req, res) => res.json(book.catalogue()));
app.post('/orders', (req, res, next) => {
  const refusal = book.startRefusal(req.body);
  if (refusal) return res.status(refusal.status).json(refusal.body);
  return next();
});
app.post('/orders/:id', (req, res, next) => {
  const refusal = book.handInRefusal(req.params.id);
  if (refusal) return res.status(refusal.status).json(refusal.body);
  // Read the authorization in PAYMENT-SIGNATURE (never changed), then x402's
  // PAYMENT-RESPONSE header once the answer has been sent (never changed).
  book.handInReceived(req.params.id, req.get('payment-signature'));
  res.on('finish', () => {
    const header = res.getHeader('PAYMENT-RESPONSE');
    book.handInSent(req.params.id, res.statusCode, typeof header === 'string' ? header : undefined);
  });
  return next();
});

// The adapter's view of the orders (slice p32-5d), for a run that looks for a settling order's transaction.
app.get('/orders', (req, res) => res.json({ orders: book.views() }));
app.get('/orders/:id', (req, res) => {
  const view = book.view(req.params.id);
  if (!view) return res.status(404).json({ reason: `There is no order "${req.params.id}".` });
  return res.json(view);
});

// x402's middleware, unchanged: the 402, verification, settlement, PAYMENT-RESPONSE.
app.use(paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false));

// Reached only for a request x402 has verified (or one it does not protect).
app.post('/orders', (req, res) => res.status(400).json({ reason: 'A payment is handed in at /orders/<id>, not at /orders.' }));
app.post('/orders/:id', (req, res) => {
  const answer = book.paidHandler(req.params.id);
  res.status(answer.status).json(answer.body);
});
app.get('/orders/:id/receipt', (req, res) => {
  const answer = book.receipt(req.params.id);
  res.status(answer.status).json(answer.body);
});
app.use((req, res) => res.status(404).json({ reason: `No route ${req.method} ${req.path}.` }));

const server = app.listen(config.port, HOST, () => {
  const a = server.address();
  console.log(
    `SERVER READY: listening on ${a.address}:${a.port} (pid ${process.pid}); facilitator ${config.facilitatorUrl}; ` +
      `x402 initialize() read its /supported: ${JSON.stringify(supported.kinds)}; protected: POST /orders, POST /orders/:id`,
  );
});
const stop = (signal) => {
  server.close(() => {
    console.log(`[server] stopped on ${signal}; orders: ${book.orders().map((o) => `${o.id} ${o.state}`).join(', ') || 'none'}`);
    process.exit(0);
  });
  server.closeAllConnections?.();
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
