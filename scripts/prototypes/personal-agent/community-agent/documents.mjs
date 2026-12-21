// The two documents the community agent asks for before it sends anything to
// the shop (slice p32-6e; see README.md in this folder): the discovery
// document and an OpenAPI description. The shop serves neither, so the fetch
// function of shim.mjs serves them in its place. Plain Node, no third-party
// code and no demonstration import: the company's and the shop's names and the
// largest quantity are passed in by the runner, which reads them from the
// shop's catalogue.
//
// Both say only what the shop really does. They are the documents of the
// validator's outside layer of slice p32-6b (../validator/edge.mjs), written
// for a name under .example instead of 127.0.0.1:<port>, because the community
// agent refuses a private address (its http.ts, checkPublicHost) and the
// validator's layer is reached by a private address. The OpenAPI description
// is shorter than the layer's: it names the same paths, methods and answers.
//
// What the community agent reads from them (its discovery.ts and
// resources.ts at the pinned commit): organization.domain, which must equal
// the host that served the document (discovery.ts lines 785-797); the apis
// list, of which an openapi entry's description is fetched for its first
// servers URL (resources.ts lines 31-43 and 136-153), under which every
// request it sends must lie (resources.ts lines 83-107, session.ts lines
// 336-342); and the operations extension's entry (discovery.ts lines
// 591-605), without which it does not declare the extension (session.ts
// lines 91-105).

/**
 * The discovery document (version 1.0 of the specification, section 3.1). No
 * issuer, no sign-in, no Company Agent, no website flow: the shop has none of
 * them. `listOperations: false` leaves the Operations extension out, for the
 * negative control in which the agent then does not declare it.
 */
export function discoveryDocument({ name, company, shop, listOperations = true }) {
  return {
    protocol_version: '1.0',
    organization: { name: company, domain: name },
    apis: [
      {
        type: 'openapi',
        url: `https://${name}/openapi.json`,
        description: `${shop}, a demonstration shop on a test network: its catalogue, and orders paid in test USDC after a signed approval (Path 1) or by x402 (Path 2). Nothing real is sold.`,
      },
    ],
    ...(listOperations ? { extensions: { operations: [{ version: '3' }] } } : {}),
  };
}

const json = (description) => ({ description, content: { 'application/json': { schema: { type: 'object' } } } });

/** The OpenAPI description of the shop's API paths (the presenter's HTML page at / is not an API and is left out). */
export function openApiDocument({ name, company, shop, maxQuantity }) {
  return {
    openapi: '3.1.0',
    info: {
      title: `${shop} (${company}): the demonstration shop's API`,
      version: 'phase-32',
      description:
        'A demonstration on a test network: nothing real is sold. Prices are in test USDC. The shop reads no Poppy-Session or Poppy-Version header and has no sign-in. On Path 1 it reads Poppy-Extensions (the Operations extension must be declared) and takes the approval on a repeat of POST /orders with the Poppy-Approval header.',
    },
    servers: [{ url: `https://${name}` }],
    paths: {
      '/catalogue': { get: { operationId: 'getCatalogue', responses: { 200: json('The catalogue: items, prices, the largest quantity, the paths offered, the token and the payee.') } } },
      '/orders': {
        get: { operationId: 'listOrders', responses: { 200: json('Every order, with its state and history.') } },
        post: {
          operationId: 'startOrder',
          parameters: [
            { name: 'Poppy-Extensions', in: 'header', required: false, schema: { type: 'string' }, description: 'Path 1 needs "operations";v="3"; without it the shop answers 403 extension_required and starts no order.' },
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
                  properties: { item_id: { type: 'string' }, quantity: { type: 'integer', minimum: 1, maximum: maxQuantity }, path: { type: 'integer', enum: [1, 2] } },
                },
              },
            },
          },
          responses: {
            200: json('Path 1, the repeated request with the approval: accepted (or, repeated, the first answer again).'),
            400: json('A malformed request or a Poppy-Approval that cannot be read.'),
            402: json('Path 2 (x402): the PAYMENT-REQUIRED header carries the offer.'),
            403: json('Path 1: approval_required with the operation; or extension_required.'),
            404: json('There is no such item.'),
            409: json('Path 2 is not available, or an approval of an order that was refused.'),
            422: json('An approval that does not hold; the order is refused.'),
            503: json('An approval still being checked; Retry-After says when to send it again.'),
          },
        },
      },
      '/orders/{order_id}': {
        parameters: [{ name: 'order_id', in: 'path', required: true, schema: { type: 'string' } }],
        get: { operationId: 'getOrder', responses: { 200: json('One order.'), 404: json('There is no such order.') } },
        post: {
          operationId: 'handInForOrder',
          responses: {
            200: json('The payment was accepted (Path 1: the body { "transaction": "0x..." }), or the Path 2 settlement confirmed.'),
            400: json('A malformed request, or an approval (it is taken on a repeat of POST /orders); the order is unchanged.'),
            404: json('There is no such order.'),
            409: json('A step out of order.'),
            410: json('The order expired.'),
            422: json('A payment that does not hold; the order is refused.'),
            502: json('The settlement was not confirmed in time.'),
          },
        },
      },
      '/orders/{order_id}/receipt': {
        parameters: [{ name: 'order_id', in: 'path', required: true, schema: { type: 'string' } }],
        get: { operationId: 'getReceipt', responses: { 200: json('The receipt of a paid order.'), 404: json('No such order, or no receipt yet.') } },
      },
    },
  };
}
