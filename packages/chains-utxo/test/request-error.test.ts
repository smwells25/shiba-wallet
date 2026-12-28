import { describe, expect, it } from 'vitest';
import * as index from '../src/index.js';
import { blockbookTransport } from '../src/blockbook.js';
import { UtxoRequestError, esploraTransport, isUtxoRequestError, type UtxoTransport } from '../src/transport.js';

/**
 * The failures of the two UTXO transports. An answer that is a failure (an
 * HTTP status outside 2xx; for Blockbook's broadcast also an answer that
 * names an error or carries no txid) is a UtxoRequestError that keeps the
 * call, the API path, the status and the backend's own error text, while
 * every existing reader still sees the plain Error it always saw: the same
 * message byte for byte, `name` 'Error', no enumerable own property and no
 * own property named like one an app describer reads on any error.
 */

const ESPLORA = 'https://esplora.example/api';
const BLOCKBOOK = 'https://blockbook.example';
const ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const TXID = 'ab'.repeat(32);

/** A fetch answering every request with `status` and `body` (read as JSON or as text); records the requests and the reads. */
function answering(status: number | undefined, body: unknown) {
  const reads = { json: 0, text: 0 };
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    return {
      ok: status === undefined ? false : status >= 200 && status < 300,
      ...(status === undefined ? {} : { status }),
      json: async () => {
        reads.json += 1;
        return body;
      },
      text: async () => {
        reads.text += 1;
        return typeof body === 'string' ? body : JSON.stringify(body);
      },
    };
  }) as unknown as typeof fetch;
  return { fetchFn, reads, requests };
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e,
  );
}

function esplora(status: number | undefined, body: unknown, base = ESPLORA) {
  const answer = answering(status, body);
  return { ...answer, transport: esploraTransport(base, answer.fetchFn) };
}

function blockbook(status: number | undefined, body: unknown, base = BLOCKBOOK, headers: Record<string, string> = {}) {
  const answer = answering(status, body);
  return { ...answer, transport: blockbookTransport(base, { fetchFn: answer.fetchFn, headers }) };
}

async function failure(transport: UtxoTransport, operation: 'getUtxos' | 'broadcastTx'): Promise<UtxoRequestError> {
  const thrown = await rejectionOf(operation === 'getUtxos' ? transport.getUtxos(ADDRESS) : transport.broadcastTx('0200'));
  expect(isUtxoRequestError(thrown)).toBe(true);
  return thrown as UtxoRequestError;
}

/** What every existing reader sees: a plain Error with this message and nothing else of its own. */
function looksLikeThePlainError(e: UtxoRequestError, message: string) {
  expect(e.message).toBe(message);
  expect(e).toBeInstanceOf(Error);
  expect(e).toBeInstanceOf(UtxoRequestError);
  expect(e.name).toBe('Error');
  expect(String(e)).toBe(`Error: ${message}`);
  expect(e.stack?.startsWith(`Error: ${message}`)).toBe(true);
  expect(Object.keys(e)).toEqual([]);
  expect(JSON.stringify(e)).toBe('{}');
  expect({ ...e }).toEqual({});
  for (const name of ['code', 'data', 'status', 'reason', 'technical', 'cause', 'detail', 'kind', 'method']) {
    expect(name in e).toBe(false);
  }
}

const STATUSES = [400, 401, 403, 404, 408, 429, 500, 502, 503];

describe('esploraTransport: an answered failure is a UtxoRequestError with the old message', () => {
  for (const status of STATUSES) {
    it(`getUtxos, HTTP ${status}: the message is as before, the status is kept and the body is not read`, async () => {
      const { transport, reads } = esplora(status, 'Invalid Bitcoin address');
      const e = await failure(transport, 'getUtxos');
      looksLikeThePlainError(e, `UTXO fetch failed: HTTP ${status} for ${ADDRESS}`);
      expect(e.operation).toBe('getUtxos');
      expect(e.path).toBe('/address/:address/utxo');
      expect(e.httpStatus).toBe(status);
      expect(e.apiError).toBeNull();
      expect(reads).toEqual({ json: 0, text: 0 });
    });

    it(`broadcastTx, HTTP ${status}: the message is as before and the node's refusal is kept verbatim`, async () => {
      const refusal = 'sendrawtransaction RPC error: {"code":-26,"message":"min relay fee not met, 100 < 141"}\n';
      const e = await failure(esplora(status, refusal).transport, 'broadcastTx');
      looksLikeThePlainError(e, `Broadcast failed: HTTP ${status}: ${refusal}`);
      expect(e.operation).toBe('broadcastTx');
      expect(e.path).toBe('/tx');
      expect(e.httpStatus).toBe(status);
      expect(e.apiError).toEqual({ message: refusal });
      expect(Object.isFrozen(e.apiError)).toBe(true);
    });

    it(`broadcastTx, HTTP ${status} with an empty body: the message is as before and there is no API error`, async () => {
      const e = await failure(esplora(status, '').transport, 'broadcastTx');
      looksLikeThePlainError(e, `Broadcast failed: HTTP ${status}: `);
      expect(e.httpStatus).toBe(status);
      expect(e.apiError).toBeNull();
    });
  }

  it('a response without a status keeps the old wording and carries a null status', async () => {
    const utxos = await failure(esplora(undefined, 'x').transport, 'getUtxos');
    looksLikeThePlainError(utxos, `UTXO fetch failed: HTTP undefined for ${ADDRESS}`);
    expect(utxos.httpStatus).toBeNull();
    const broadcast = await failure(esplora(undefined, 'refused').transport, 'broadcastTx');
    looksLikeThePlainError(broadcast, 'Broadcast failed: HTTP undefined: refused');
    expect(broadcast.httpStatus).toBeNull();
    expect(broadcast.apiError).toEqual({ message: 'refused' });
  });

  it('a status that is not a number keeps the old wording and carries a null status', async () => {
    // No platform sends one; the field promises a number or null whatever a stand-in sends.
    const text = '503' as unknown as number;
    const utxos = await failure(esplora(text, 'x').transport, 'getUtxos');
    looksLikeThePlainError(utxos, `UTXO fetch failed: HTTP 503 for ${ADDRESS}`);
    expect(utxos.httpStatus).toBeNull();
    const broadcast = await failure(blockbook(text, {}).transport, 'broadcastTx');
    looksLikeThePlainError(broadcast, 'Blockbook broadcast rejected: HTTP 503');
    expect(broadcast.httpStatus).toBeNull();
  });

  it('answers that are not failures are returned as before', async () => {
    expect(await esplora(200, `${TXID}\n`).transport.broadcastTx('0200')).toBe(TXID);
    expect(await esplora(200, '').transport.broadcastTx('0200')).toBe('');
    expect(await esplora(200, [{ txid: TXID, vout: 1, value: 5 }]).transport.getUtxos(ADDRESS)).toEqual([{ txid: TXID, vout: 1, value: 5n }]);
  });

  it('a failure before an answer, or an answer of the wrong shape, is not typed: it passes through as before', async () => {
    const refusal = new TypeError('fetch failed');
    const rejecting = (async () => {
      throw refusal;
    }) as unknown as typeof fetch;
    expect(await rejectionOf(esploraTransport(ESPLORA, rejecting).getUtxos(ADDRESS))).toBe(refusal);
    expect(await rejectionOf(esploraTransport(ESPLORA, rejecting).broadcastTx('00'))).toBe(refusal);
    const notAList = await rejectionOf(esplora(200, {}).transport.getUtxos(ADDRESS));
    expect(notAList).toBeInstanceOf(TypeError);
    expect(isUtxoRequestError(notAList)).toBe(false);
  });
});

describe('blockbookTransport: an answered failure is a UtxoRequestError with the old message', () => {
  for (const status of STATUSES) {
    it(`getUtxos, HTTP ${status}: the message is as before, the status is kept and the body is not read`, async () => {
      const { transport, reads } = blockbook(status, { error: 'Invalid address' });
      const e = await failure(transport, 'getUtxos');
      looksLikeThePlainError(e, `Blockbook UTXO fetch failed: HTTP ${status}`);
      expect(e.operation).toBe('getUtxos');
      expect(e.path).toBe('/api/v2/utxo/:address');
      expect(e.httpStatus).toBe(status);
      expect(e.apiError).toBeNull();
      expect(reads).toEqual({ json: 0, text: 0 });
    });
  }

  const broadcasts: Array<{ what: string; status: number; body: unknown; message: string; apiError: unknown }> = [
    { what: 'a refusal with a message', status: 400, body: { error: { message: 'txn-mempool-conflict' } }, message: 'Blockbook broadcast rejected: txn-mempool-conflict', apiError: { message: 'txn-mempool-conflict' } },
    { what: 'a refusal answered with HTTP 200', status: 200, body: { error: { message: '-26: min relay fee not met' } }, message: 'Blockbook broadcast rejected: -26: min relay fee not met', apiError: { message: '-26: min relay fee not met' } },
    { what: 'a server error with a message', status: 503, body: { error: { message: 'backend unavailable' } }, message: 'Blockbook broadcast rejected: backend unavailable', apiError: { message: 'backend unavailable' } },
    { what: 'a server error without a body that names an error', status: 502, body: {}, message: 'Blockbook broadcast rejected: HTTP 502', apiError: null },
    { what: 'an error without a message', status: 400, body: { error: {} }, message: 'Blockbook broadcast rejected: HTTP 400', apiError: { message: null } },
    { what: 'an error that is a bare string', status: 500, body: { error: 'text' }, message: 'Blockbook broadcast rejected: HTTP 500', apiError: { message: 'text' } },
    { what: 'an error that is a number', status: 200, body: { error: 7 }, message: 'Blockbook broadcast rejected: HTTP 200', apiError: { message: null } },
    { what: 'an error with an empty message', status: 200, body: { error: { message: '' } }, message: 'Blockbook broadcast rejected: ', apiError: { message: '' } },
    { what: 'an error whose message is a number', status: 200, body: { error: { message: 5 } }, message: 'Blockbook broadcast rejected: 5', apiError: { message: null } },
    { what: 'a result beside an error', status: 200, body: { result: TXID, error: { message: 'both' } }, message: 'Blockbook broadcast rejected: both', apiError: { message: 'both' } },
    { what: 'no result and no error', status: 200, body: {}, message: 'Blockbook broadcast rejected: HTTP 200', apiError: null },
    { what: 'an empty result', status: 200, body: { result: '' }, message: 'Blockbook broadcast rejected: HTTP 200', apiError: null },
    { what: 'a falsy error and no result', status: 200, body: { error: '' }, message: 'Blockbook broadcast rejected: HTTP 200', apiError: null },
  ];
  for (const b of broadcasts) {
    it(`broadcastTx, ${b.what}: the message is as before and the API's error is kept`, async () => {
      const e = await failure(blockbook(b.status, b.body).transport, 'broadcastTx');
      looksLikeThePlainError(e, b.message);
      expect(e.operation).toBe('broadcastTx');
      expect(e.path).toBe('/api/v2/sendtx/');
      expect(e.httpStatus).toBe(b.status);
      expect(e.apiError).toEqual(b.apiError);
      if (e.apiError !== null) expect(Object.isFrozen(e.apiError)).toBe(true);
    });
  }

  it('a response without a status keeps the old wording and carries a null status', async () => {
    const utxos = await failure(blockbook(undefined, null).transport, 'getUtxos');
    looksLikeThePlainError(utxos, 'Blockbook UTXO fetch failed: HTTP undefined');
    expect(utxos.httpStatus).toBeNull();
    const broadcast = await failure(blockbook(undefined, {}).transport, 'broadcastTx');
    looksLikeThePlainError(broadcast, 'Blockbook broadcast rejected: HTTP undefined');
    expect(broadcast.httpStatus).toBeNull();
  });

  it('a broadcast answered with a result is returned as before', async () => {
    expect(await blockbook(200, { result: TXID }).transport.broadcastTx('0200')).toBe(TXID);
  });

  it('a failure before an answer, an answer that is not JSON and an answer of JSON null are not typed: they pass through as before', async () => {
    const refusal = new TypeError('Network request failed');
    const rejecting = (async () => {
      throw refusal;
    }) as unknown as typeof fetch;
    expect(await rejectionOf(blockbookTransport(BLOCKBOOK, { fetchFn: rejecting }).broadcastTx('00'))).toBe(refusal);
    const unparsable = new SyntaxError('Unexpected token < in JSON at position 0');
    const html = (async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw unparsable;
      },
    })) as unknown as typeof fetch;
    expect(await rejectionOf(blockbookTransport(BLOCKBOOK, { fetchFn: html }).broadcastTx('00'))).toBe(unparsable);
    for (const status of [200, 500]) {
      const nothing = await rejectionOf(blockbook(status, null).transport.broadcastTx('00'));
      expect(nothing).toBeInstanceOf(TypeError);
      expect(isUtxoRequestError(nothing)).toBe(false);
    }
  });
});

describe('UtxoRequestError', () => {
  it('no field holds any part of an endpoint URL or a header that carries a key', async () => {
    const secret = 'made-up-secret';
    const base = `https://user:${secret}-password@node.example/${secret}-path/api`;
    const cases: Array<{ run: () => Promise<unknown>; requests: Array<{ url: string; init: RequestInit | undefined }> }> = [];
    for (const [status, body] of [
      [503, 'refused'],
      [400, { error: { message: 'refused' } }],
    ] as const) {
      const e1 = esplora(status, body, base);
      cases.push({ run: () => e1.transport.getUtxos(ADDRESS), requests: e1.requests });
      const e2 = esplora(status, body, base);
      cases.push({ run: () => e2.transport.broadcastTx('00'), requests: e2.requests });
      const b1 = blockbook(status, body, base, { 'api-key': `${secret}-header` });
      cases.push({ run: () => b1.transport.getUtxos(ADDRESS), requests: b1.requests });
      const b2 = blockbook(status, body, base, { 'api-key': `${secret}-header` });
      cases.push({ run: () => b2.transport.broadcastTx('00'), requests: b2.requests });
    }
    for (const c of cases) {
      const e = await rejectionOf(c.run());
      expect(isUtxoRequestError(e)).toBe(true);
      expect(c.requests[0]!.url.startsWith(base)).toBe(true);
      const everything = Reflect.ownKeys(e as object)
        .map((key) => {
          const value = (e as Record<PropertyKey, unknown>)[key];
          return `${String(key)}=${typeof value === 'string' ? value : JSON.stringify(value)}`;
        })
        .join('\n');
      expect(everything).not.toContain(secret);
      expect(everything).not.toContain('node.example');
      expect((e as UtxoRequestError).path).not.toContain(ADDRESS);
    }
  });

  it('isUtxoRequestError: true for the class and for a copy marked by the registered symbol, false otherwise', () => {
    expect(isUtxoRequestError(new UtxoRequestError('m', 'getUtxos', '/tx', 400, null))).toBe(true);
    const copy = new Error('m');
    Object.defineProperty(copy, Symbol.for('@shiba-wallet/chains-utxo/UtxoRequestError'), { value: true });
    expect(isUtxoRequestError(copy)).toBe(true);
    expect(isUtxoRequestError(new Error('Broadcast failed: HTTP 400: x'))).toBe(false);
    expect(isUtxoRequestError(Object.assign(new Error('x'), { name: 'UtxoRequestError' }))).toBe(false);
    for (const other of [null, undefined, 'Broadcast failed: HTTP 400: x', 3]) expect(isUtxoRequestError(other)).toBe(false);
  });

  it('isUtxoRequestError: an error a transport threw is recognised by its mark alone, as one from another copy of the module would be', async () => {
    for (const transport of [esplora(503, '').transport, blockbook(503, {}).transport]) {
      const e = await failure(transport, 'broadcastTx');
      Object.setPrototypeOf(e, Error.prototype);
      expect(e instanceof UtxoRequestError).toBe(false);
      expect(isUtxoRequestError(e)).toBe(true);
    }
  });

  it('the typed fields cannot be overwritten', () => {
    const e = new UtxoRequestError('m', 'broadcastTx', '/tx', 400, { message: 'x' });
    expect(() => {
      (e as unknown as { operation: string }).operation = 'getUtxos';
    }).toThrow(TypeError);
    expect(() => {
      (e as unknown as { httpStatus: number }).httpStatus = 500;
    }).toThrow(TypeError);
    expect(() => {
      (e.apiError as unknown as { message: string }).message = 'y';
    }).toThrow(TypeError);
    expect(e.operation).toBe('broadcastTx');
    expect(e.httpStatus).toBe(400);
    expect(e.apiError?.message).toBe('x');
  });

  it("the package's index exports the error and its type guard", () => {
    expect(index.UtxoRequestError).toBe(UtxoRequestError);
    expect(index.isUtxoRequestError).toBe(isUtxoRequestError);
  });
});
