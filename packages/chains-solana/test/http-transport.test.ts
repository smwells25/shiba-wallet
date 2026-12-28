import { describe, expect, it } from 'vitest';
import * as index from '../src/index.js';
import {
  SolanaRpcClient,
  SolanaRpcRequestError,
  httpTransport,
  isSolanaRpcRequestError,
} from '../src/rpc.js';

/**
 * httpTransport's failures. An answer that is a failure (an HTTP status
 * outside 2xx, a JSON-RPC error object) is a SolanaRpcRequestError that
 * keeps the method, the status and the node's error object, while every
 * existing reader still sees the plain Error it always saw: the same
 * message byte for byte, `name` 'Error', no enumerable own property and no
 * own property named like one an app describer reads on any error.
 */

const NODE = 'https://solana.example/rpc';

/** A fetch answering every request with `status` and `body`; records the requests and how often the body was read. */
function answering(status: number | undefined, body: unknown) {
  const reads = { json: 0 };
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

async function failure(method: string, status: number | undefined, body: unknown, url = NODE): Promise<SolanaRpcRequestError> {
  const { fetchFn } = answering(status, body);
  const thrown = await rejectionOf(httpTransport(url, fetchFn)(method, []));
  expect(isSolanaRpcRequestError(thrown)).toBe(true);
  return thrown as SolanaRpcRequestError;
}

/** What every existing reader sees: a plain Error with this message and nothing else of its own. */
function looksLikeThePlainError(e: SolanaRpcRequestError, message: string) {
  expect(e.message).toBe(message);
  expect(e).toBeInstanceOf(Error);
  expect(e).toBeInstanceOf(SolanaRpcRequestError);
  expect(e.name).toBe('Error');
  expect(String(e)).toBe(`Error: ${message}`);
  expect(e.stack?.startsWith(`Error: ${message}`)).toBe(true);
  expect(Object.keys(e)).toEqual([]);
  expect(JSON.stringify(e)).toBe('{}');
  expect({ ...e }).toEqual({});
  for (const name of ['code', 'data', 'status', 'reason', 'technical', 'cause', 'detail', 'kind', 'rpcMessage']) {
    expect(name in e).toBe(false);
  }
}

const preflight = {
  accounts: null,
  err: { InstructionError: [0, { Custom: 1 }] },
  logs: ['Program 11111111111111111111111111111111 invoke [1]', 'Transfer: insufficient lamports 5, need 10'],
  unitsConsumed: 150,
};

const shapes: Array<{ what: string; error: unknown; message: (m: string) => string; typed: unknown }> = [
  {
    what: 'a pre-flight refusal with its simulation',
    error: { code: -32002, message: 'Transaction simulation failed: Error processing Instruction 0: custom program error: 0x1', data: preflight },
    message: (m) => `RPC error -32002: Transaction simulation failed: Error processing Instruction 0: custom program error: 0x1 (${m})`,
    typed: { code: -32002, message: 'Transaction simulation failed: Error processing Instruction 0: custom program error: 0x1', data: preflight },
  },
  {
    what: 'a node that is behind',
    error: { code: -32005, message: 'Node is behind by 42 slots', data: { numSlotsBehind: 42 } },
    message: (m) => `RPC error -32005: Node is behind by 42 slots (${m})`,
    typed: { code: -32005, message: 'Node is behind by 42 slots', data: { numSlotsBehind: 42 } },
  },
  {
    what: 'an error without data',
    error: { code: -32601, message: 'Method not found' },
    message: (m) => `RPC error -32601: Method not found (${m})`,
    typed: { code: -32601, message: 'Method not found', data: undefined },
  },
  {
    what: 'data that is null',
    error: { code: -32009, message: 'Slot 5 was skipped', data: null },
    message: (m) => `RPC error -32009: Slot 5 was skipped (${m})`,
    typed: { code: -32009, message: 'Slot 5 was skipped', data: null },
  },
  {
    what: 'a code that is a string',
    error: { code: '-32003', message: 'Transaction signature verification failure' },
    message: (m) => `RPC error -32003: Transaction signature verification failure (${m})`,
    typed: { code: null, message: 'Transaction signature verification failure', data: undefined },
  },
  {
    what: 'a code that is not an integer',
    error: { code: 1.5, message: 'odd' },
    message: (m) => `RPC error 1.5: odd (${m})`,
    typed: { code: null, message: 'odd', data: undefined },
  },
  {
    what: 'a code too large to be a safe integer',
    error: { code: 1e20, message: 'huge' },
    message: (m) => `RPC error 100000000000000000000: huge (${m})`,
    typed: { code: null, message: 'huge', data: undefined },
  },
  {
    what: 'a message that is not a string',
    error: { code: -32000, message: 7 },
    message: (m) => `RPC error -32000: 7 (${m})`,
    typed: { code: -32000, message: null, data: undefined },
  },
  {
    what: 'no code and no message',
    error: { data: 'x' },
    message: (m) => `RPC error undefined: undefined (${m})`,
    typed: { code: null, message: null, data: 'x' },
  },
  {
    what: 'a bare string as the error',
    error: 'Access denied',
    message: (m) => `RPC error undefined: undefined (${m})`,
    typed: { code: null, message: 'Access denied', data: undefined },
  },
  {
    what: 'true as the error',
    error: true,
    message: (m) => `RPC error undefined: undefined (${m})`,
    typed: { code: null, message: null, data: undefined },
  },
];

describe('httpTransport: an answered failure is a SolanaRpcRequestError with the old message', () => {
  for (const method of ['getBalance', 'getLatestBlockhash', 'sendTransaction', 'getSignatureStatuses']) {
    for (const shape of shapes) {
      it(`${method}, ${shape.what}: the message is as before and the error object is kept`, async () => {
        const e = await failure(method, 200, { jsonrpc: '2.0', id: 1, error: shape.error });
        looksLikeThePlainError(e, shape.message(method));
        expect(e.method).toBe(method);
        expect(e.httpStatus).toBe(200);
        expect(e.jsonRpcError).toEqual(shape.typed);
        expect(Object.isFrozen(e.jsonRpcError)).toBe(true);
      });
    }
    for (const status of [400, 401, 403, 404, 408, 429, 500, 502, 503]) {
      it(`${method}, HTTP ${status}: the message is as before, the status is kept and the body is not read`, async () => {
        const { fetchFn, reads } = answering(status, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'in the body' } });
        const e = (await rejectionOf(httpTransport(NODE, fetchFn)(method, []))) as SolanaRpcRequestError;
        expect(isSolanaRpcRequestError(e)).toBe(true);
        looksLikeThePlainError(e, `RPC HTTP error ${status} for ${method}`);
        expect(e.method).toBe(method);
        expect(e.httpStatus).toBe(status);
        expect(e.jsonRpcError).toBeNull();
        expect(reads.json).toBe(0);
      });
    }
  }

  it('a JSON-RPC error that comes with an HTTP status outside 2xx is an HTTP status failure, as before', async () => {
    const e = await failure('sendTransaction', 400, { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'Invalid request' } });
    looksLikeThePlainError(e, 'RPC HTTP error 400 for sendTransaction');
    expect(e.jsonRpcError).toBeNull();
  });

  it('a JSON-RPC error that comes with another 2xx status keeps that status', async () => {
    const e = await failure('getBalance', 203, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'x' } });
    looksLikeThePlainError(e, 'RPC error -32000: x (getBalance)');
    expect(e.httpStatus).toBe(203);
  });

  it('a response without a status keeps the old wording and carries a null status', async () => {
    const e = await failure('getBalance', undefined, null);
    looksLikeThePlainError(e, 'RPC HTTP error undefined for getBalance');
    expect(e.httpStatus).toBeNull();
    expect(e.jsonRpcError).toBeNull();
  });

  it('a status that is not a number keeps the old wording and carries a null status', async () => {
    // No platform sends one; the field promises a number or null whatever a stand-in sends.
    const e = await failure('getBalance', '503' as unknown as number, null);
    looksLikeThePlainError(e, 'RPC HTTP error 503 for getBalance');
    expect(e.httpStatus).toBeNull();
    expect(e.jsonRpcError).toBeNull();
  });

  it('a falsy error member is not an error, as before: the result is returned', async () => {
    for (const error of [0, false, '', null]) {
      const { fetchFn } = answering(200, { jsonrpc: '2.0', id: 1, error, result: 7 });
      expect(await httpTransport(NODE, fetchFn)('getBalance', [])).toBe(7);
    }
  });

  it('a failure before an answer is not typed: the platform error passes through unchanged', async () => {
    const refusal = new TypeError('fetch failed');
    const rejecting = (async () => {
      throw refusal;
    }) as unknown as typeof fetch;
    expect(await rejectionOf(httpTransport(NODE, rejecting)('sendTransaction', []))).toBe(refusal);

    const unparsable = new SyntaxError('Unexpected token < in JSON at position 0');
    const html = (async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw unparsable;
      },
    })) as unknown as typeof fetch;
    expect(await rejectionOf(httpTransport(NODE, html)('sendTransaction', []))).toBe(unparsable);

    const nothing = await rejectionOf(httpTransport(NODE, answering(200, null).fetchFn)('getBalance', []));
    expect(nothing).toBeInstanceOf(TypeError);
    expect(isSolanaRpcRequestError(nothing)).toBe(false);
  });

  it("the client's methods pass the transport's typed error on unchanged", async () => {
    const { fetchFn } = answering(200, { jsonrpc: '2.0', id: 1, error: shapes[0]!.error });
    const client = new SolanaRpcClient(httpTransport(NODE, fetchFn));
    const e = await rejectionOf(client.sendTransaction(new Uint8Array([1, 2, 3])));
    expect(isSolanaRpcRequestError(e)).toBe(true);
    looksLikeThePlainError(e as SolanaRpcRequestError, shapes[0]!.message('sendTransaction'));
    expect((e as SolanaRpcRequestError).jsonRpcError).toEqual(shapes[0]!.typed);
  });

  it('no field holds any part of an endpoint URL that carries a key', async () => {
    const secret = 'made-up-secret';
    const url = `https://user:${secret}-password@solana.example/v1/${secret}-path/?api-key=${secret}-query`;
    for (const [status, body] of [
      [503, null],
      [200, { jsonrpc: '2.0', id: 1, error: { code: -32002, message: 'refused', data: { logs: [] } } }],
    ] as const) {
      const { fetchFn, requests } = answering(status, body);
      const e = (await rejectionOf(httpTransport(url, fetchFn)('sendTransaction', []))) as SolanaRpcRequestError;
      expect(requests[0]!.url).toBe(url);
      expect(isSolanaRpcRequestError(e)).toBe(true);
      const everything = Reflect.ownKeys(e).map((key) => {
        const value = (e as unknown as Record<PropertyKey, unknown>)[key];
        return `${String(key)}=${typeof value === 'string' ? value : JSON.stringify(value)}`;
      });
      expect(everything.join('\n')).not.toContain(secret);
      expect(everything.join('\n')).not.toContain('solana.example');
      expect(e.message).not.toContain(secret);
    }
  });

  it('isSolanaRpcRequestError: true for the class and for a copy marked by the registered symbol, false otherwise', () => {
    expect(isSolanaRpcRequestError(new SolanaRpcRequestError('m', 'getBalance', 200, null))).toBe(true);
    const copy = new Error('m');
    Object.defineProperty(copy, Symbol.for('@shiba-wallet/chains-solana/SolanaRpcRequestError'), { value: true });
    expect(isSolanaRpcRequestError(copy)).toBe(true);
    expect(isSolanaRpcRequestError(new Error('RPC error -32002: x (sendTransaction)'))).toBe(false);
    expect(isSolanaRpcRequestError(Object.assign(new Error('x'), { name: 'SolanaRpcRequestError' }))).toBe(false);
    const evmCopy = new Error('m');
    Object.defineProperty(evmCopy, Symbol.for('@shiba-wallet/chains-evm/JsonRpcRequestError'), { value: true });
    expect(isSolanaRpcRequestError(evmCopy)).toBe(false);
    for (const other of [null, undefined, 'RPC error -32002: x (sendTransaction)', 3]) expect(isSolanaRpcRequestError(other)).toBe(false);
  });

  it('isSolanaRpcRequestError: an error the transport threw is recognised by its mark alone, as one from another copy of the module would be', async () => {
    const e = await failure('getBalance', 503, null);
    Object.setPrototypeOf(e, Error.prototype);
    expect(e instanceof SolanaRpcRequestError).toBe(false);
    expect(isSolanaRpcRequestError(e)).toBe(true);
  });

  it('the typed fields cannot be overwritten', () => {
    const e = new SolanaRpcRequestError('m', 'getBalance', 200, { code: -32002, message: 'x', data: null });
    expect(() => {
      (e as unknown as { method: string }).method = 'sendTransaction';
    }).toThrow(TypeError);
    expect(() => {
      (e as unknown as { httpStatus: number }).httpStatus = 500;
    }).toThrow(TypeError);
    expect(() => {
      (e.jsonRpcError as unknown as { code: number }).code = 4;
    }).toThrow(TypeError);
    expect(e.method).toBe('getBalance');
    expect(e.httpStatus).toBe(200);
    expect(e.jsonRpcError?.code).toBe(-32002);
  });

  it("the package's index exports the error and its type guard", () => {
    expect(index.SolanaRpcRequestError).toBe(SolanaRpcRequestError);
    expect(index.isSolanaRpcRequestError).toBe(isSolanaRpcRequestError);
  });
});
