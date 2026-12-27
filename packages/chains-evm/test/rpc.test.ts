import { afterEach, describe, expect, it, vi } from 'vitest';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { ENTRYPOINT_V07, type UserOperation } from '../src/userop.js';
import {
  BROADCAST_METHODS,
  BROADCAST_TIMEOUT_MS,
  BroadcastTimeoutError,
  BroadcastUnansweredError,
  BundlerClient,
  NodeClient,
  httpTransport,
  isBroadcastTimeoutError,
  isBroadcastUnansweredError,
  isJsonRpcRequestError,
  JsonRpcRequestError,
  PaymasterClient,
  toRpcUserOperation,
  type JsonRpcTransport,
} from '../src/rpc.js';
import { isMethodNotFoundError } from '../src/asset-diff.js';
import { isExecutionRevertError } from '../src/erc1271.js';
import { revertDataOf } from '../src/ens.js';
import { isMethodUnsupportedError } from '../src/token-discovery.js';
import { isPrunedHistoryError } from '../src/bridge/search.js';
import { simulateCall } from '../src/simulate.js';

const op: UserOperation = {
  sender: '0x1111111111111111111111111111111111111111',
  nonce: 1n,
  callData: utf8ToBytes('call'),
  callGasLimit: 1n,
  verificationGasLimit: 2n,
  preVerificationGas: 3n,
  maxFeePerGas: 4n,
  maxPriorityFeePerGas: 5n,
  signature: new Uint8Array([0xaa]),
};

function fakeTransport(
  handler: (method: string, params: unknown[]) => unknown,
): { transport: JsonRpcTransport; calls: Array<{ method: string; params: unknown[] }> } {
  const calls: Array<{ method: string; params: unknown[] }> = [];
  return {
    calls,
    transport: async (method, params) => {
      calls.push({ method, params });
      return handler(method, params);
    },
  };
}

describe('toRpcUserOperation', () => {
  it('hex-encodes numeric fields and omits absent optionals', () => {
    const rpc = toRpcUserOperation(op);
    expect(rpc.nonce).toBe('0x1');
    expect(rpc.maxFeePerGas).toBe('0x4');
    expect(rpc.callData).toBe('0x63616c6c');
    expect(rpc.signature).toBe('0xaa');
    expect('factory' in rpc).toBe(false);
    expect('paymaster' in rpc).toBe(false);
  });
});

describe('BundlerClient', () => {
  it('sends the op and entry point, returns the userOpHash', async () => {
    const { transport, calls } = fakeTransport(() => '0xhash');
    const bundler = new BundlerClient(transport, ENTRYPOINT_V07);
    const hash = await bundler.sendUserOperation(op);
    expect(hash).toBe('0xhash');
    expect(calls[0]!.method).toBe('eth_sendUserOperation');
    expect(calls[0]!.params[1]).toBe(ENTRYPOINT_V07);
  });

  it('parses gas estimates into bigints', async () => {
    const { transport } = fakeTransport(() => ({
      callGasLimit: '0x100',
      verificationGasLimit: '0x200',
      preVerificationGas: '0x300',
    }));
    const bundler = new BundlerClient(transport, ENTRYPOINT_V07);
    const estimate = await bundler.estimateUserOperationGas(op);
    expect(estimate).toEqual({
      callGasLimit: 256n,
      verificationGasLimit: 512n,
      preVerificationGas: 768n,
    });
  });
});

describe('PaymasterClient (ERC-7677)', () => {
  it('passes chain id and opaque context through and decodes the result', async () => {
    const { transport, calls } = fakeTransport(() => ({
      paymaster: '0x3333333333333333333333333333333333333333',
      paymasterData: '0xdeadbeef',
      paymasterPostOpGasLimit: '0x10',
    }));
    const paymaster = new PaymasterClient(transport, ENTRYPOINT_V07);
    const result = await paymaster.getPaymasterData(op, 8453n, { policyId: 'sponsor-1' });
    expect(calls[0]!.method).toBe('pm_getPaymasterData');
    expect(calls[0]!.params[2]).toBe('0x2105');
    expect(calls[0]!.params[3]).toEqual({ policyId: 'sponsor-1' });
    expect(result.paymaster).toBe('0x3333333333333333333333333333333333333333');
    expect([...result.paymasterData]).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect(result.paymasterPostOpGasLimit).toBe(16n);
  });

  it('throws when the service returns no paymaster data', async () => {
    const { transport } = fakeTransport(() => ({}));
    const paymaster = new PaymasterClient(transport, ENTRYPOINT_V07);
    await expect(paymaster.getPaymasterStubData(op, 1n)).rejects.toThrow(
      /returned no paymaster data/,
    );
  });
});

describe('NodeClient', () => {
  const responses: Record<string, unknown> = {
    eth_getBalance: '0xde0b6b3a7640000',
    eth_getTransactionCount: '0x5',
    eth_chainId: '0x2105',
    eth_getBlockByNumber: { baseFeePerGas: '0x3b9aca00' },
    eth_maxPriorityFeePerGas: '0x5f5e100',
    eth_estimateGas: '0x5208',
    eth_sendRawTransaction: '0xtxhash',
  };
  const calls: Array<{ method: string; params: unknown[] }> = [];
  const node = new NodeClient(async (method, params) => {
    calls.push({ method, params });
    if (method in responses) return responses[method];
    throw new Error(`unexpected ${method}`);
  });

  it('parses balances, nonces, and chain id as bigints', async () => {
    expect(await node.getBalance('0xabc')).toBe(1_000_000_000_000_000_000n);
    expect(await node.getTransactionCount('0xabc')).toBe(5n);
    expect(await node.chainId()).toBe(8453n);
    expect(calls.find((c) => c.method === 'eth_getTransactionCount')!.params[1]).toBe(
      'pending',
    );
  });

  it('suggests fees as 2x base fee plus priority', async () => {
    const fees = await node.suggestFees();
    expect(fees.maxPriorityFeePerGas).toBe(100_000_000n);
    expect(fees.maxFeePerGas).toBe(2_000_000_000n + 100_000_000n);
  });

  it('estimates gas and broadcasts raw transactions', async () => {
    expect(await node.estimateGas({ from: '0xabc', to: '0xdef', value: 1n })).toBe(21_000n);
    expect(await node.sendRawTransaction('0x02f8...')).toBe('0xtxhash');
  });

  it('looks a transaction up by its hash: the object, null, or an error for any other answer', async () => {
    const hash = `0x${'ab'.repeat(32)}`;
    const answers: unknown[] = [{ hash, blockNumber: null }, null, '0x1234', [hash]];
    const asked: unknown[][] = [];
    const lookup = new NodeClient(async (method, params) => {
      expect(method).toBe('eth_getTransactionByHash');
      asked.push(params);
      return answers.shift();
    });
    expect(await lookup.getTransactionByHash(hash)).toEqual({ hash, blockNumber: null });
    expect(await lookup.getTransactionByHash(hash)).toBeNull();
    await expect(lookup.getTransactionByHash(hash)).rejects.toThrow('neither a transaction object nor null');
    await expect(lookup.getTransactionByHash(hash)).rejects.toThrow('neither a transaction object nor null');
    expect(asked).toEqual([[hash], [hash], [hash], [hash]]);
  });
});


describe('httpTransport: only broadcasts are bounded in time (phase 23 item 8)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A fetch that never answers; records each request's method and whether it carried a signal. */
  function silentFetch() {
    const requests: Array<{ method: string; signal: AbortSignal | undefined; aborted: () => boolean }> = [];
    const fetchFn = ((_url: string, init: RequestInit) => {
      const { method } = JSON.parse(String(init.body)) as { method: string };
      const signal = init.signal ?? undefined;
      requests.push({ method, signal, aborted: () => signal?.aborted === true });
      return new Promise<Response>(() => undefined);
    }) as unknown as typeof fetch;
    return { fetchFn, requests };
  }

  async function settledWithin(promise: Promise<unknown>): Promise<'pending' | 'resolved' | 'rejected'> {
    let state: 'pending' | 'resolved' | 'rejected' = 'pending';
    promise.then(
      () => (state = 'resolved'),
      () => (state = 'rejected'),
    );
    for (let i = 0; i < 10; i++) await Promise.resolve();
    return state;
  }

  it('names the two broadcast methods and 60 seconds', () => {
    expect([...BROADCAST_METHODS]).toEqual(['eth_sendRawTransaction', 'eth_sendUserOperation']);
    expect(BROADCAST_TIMEOUT_MS).toBe(60_000);
  });

  for (const method of ['eth_sendRawTransaction', 'eth_sendUserOperation']) {
    it(`${method}: rejects with BroadcastTimeoutError at 60 s and aborts the request`, async () => {
      vi.useFakeTimers();
      const { fetchFn, requests } = silentFetch();
      const call = httpTransport('https://node.example', fetchFn)(method, ['0x00']);
      const caught = call.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(BROADCAST_TIMEOUT_MS - 1);
      expect(await settledWithin(call)).toBe('pending');
      expect(requests[0]!.aborted()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const error = await caught;
      expect(error).toBeInstanceOf(BroadcastTimeoutError);
      expect(isBroadcastTimeoutError(error)).toBe(true);
      expect((error as BroadcastTimeoutError).method).toBe(method);
      // Never worded as a failure the endpoint classifier would retry elsewhere.
      expect((error as Error).message).not.toMatch(/timed out|timeout|aborted|not sent|nothing was sent/i);
      expect(requests[0]!.signal).toBeDefined();
      expect(requests[0]!.aborted()).toBe(true);
    });
  }

  it('reads carry no signal and no timer: still waiting after ten minutes', async () => {
    vi.useFakeTimers();
    const { fetchFn, requests } = silentFetch();
    const transport = httpTransport('https://node.example', fetchFn);
    const reads = ['eth_call', 'eth_getTransactionReceipt', 'eth_estimateUserOperationGas', 'eth_chainId'].map((m) =>
      transport(m, []),
    );
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    for (const r of reads) expect(await settledWithin(r)).toBe('pending');
    expect(requests.every((r) => r.signal === undefined)).toBe(true);
  });

  it('an answer before the limit passes through and clears the timer', async () => {
    vi.useFakeTimers();
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const { id } = JSON.parse(String(init.body)) as { id: number };
      return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id, result: '0xabc' }) } as unknown as Response;
    }) as unknown as typeof fetch;
    const result = await httpTransport('https://node.example', fetchFn)('eth_sendRawTransaction', ['0x00']);
    expect(result).toBe('0xabc');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a node refusal before the limit is the node error, not a timeout', async () => {
    vi.useFakeTimers();
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const { id } = JSON.parse(String(init.body)) as { id: number };
      return {
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: '2.0', id, error: { code: -32000, message: 'transaction underpriced' } }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const error = await httpTransport('https://node.example', fetchFn)('eth_sendRawTransaction', ['0x00']).catch((e) => e);
    expect(isBroadcastTimeoutError(error)).toBe(false);
    expect((error as Error).message).toBe('RPC error -32000: transaction underpriced (eth_sendRawTransaction)');
  });

  it('a shorter limit can be set per transport', async () => {
    vi.useFakeTimers();
    const { fetchFn } = silentFetch();
    const call = httpTransport('https://node.example', fetchFn, { broadcastTimeoutMs: 5_000 })('eth_sendUserOperation', []);
    const caught = call.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(isBroadcastTimeoutError(await caught)).toBe(true);
  });
});

describe('httpTransport: a broadcast whose answer never arrives intact is an open outcome', () => {
  /** A fetch answering every request with `answer` (a Response-like object, or a rejection). */
  function fetchAnswering(answer: () => Promise<unknown>) {
    const methods: string[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      methods.push((JSON.parse(String(init.body)) as { method: string }).method);
      return answer();
    }) as unknown as typeof fetch;
    return { fetchFn, methods };
  }
  const status = (code: number) => async () =>
    ({ ok: code >= 200 && code < 300, status: code, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'upstream' } }) });

  for (const method of ['eth_sendRawTransaction', 'eth_sendUserOperation']) {
    for (const code of [500, 502, 503, 504, 599]) {
      it(`${method}: HTTP ${code} is BroadcastUnansweredError (server-error), not a refusal`, async () => {
        const { fetchFn } = fetchAnswering(status(code));
        const error = await httpTransport('https://node.example', fetchFn)(method, ['0x00']).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BroadcastUnansweredError);
        expect(isBroadcastUnansweredError(error)).toBe(true);
        expect(isBroadcastTimeoutError(error)).toBe(false);
        const e = error as BroadcastUnansweredError;
        expect(e.reason).toBe('server-error');
        expect(e.status).toBe(code);
        expect(e.method).toBe(method);
        expect(e.causeText).toBe(`RPC HTTP error ${code} for ${method}`);
        expect(e.message).toBe(
          `No usable answer to ${method} (the endpoint answered with a server error; cause: RPC HTTP error ${code} for ${method}), so whether it was accepted is unknown.`,
        );
        expect(e.message).not.toMatch(/^fetch failed|not sent|nothing was sent/i);
      });
    }
    it(`${method}: a rejected fetch (a dropped connection) is BroadcastUnansweredError (connection) with the raw cause`, async () => {
      const dropped = Object.assign(new Error('fetch failed: java.net.SocketException: Connection reset'), { name: 'FetchError' });
      const { fetchFn } = fetchAnswering(async () => {
        throw dropped;
      });
      const e = (await httpTransport('https://node.example', fetchFn)(method, ['0x00']).catch((x: unknown) => x)) as BroadcastUnansweredError;
      expect(isBroadcastUnansweredError(e)).toBe(true);
      expect(e.reason).toBe('connection');
      expect(e.status).toBeNull();
      expect(e.causeText).toBe('FetchError: fetch failed: java.net.SocketException: Connection reset');
      expect(e.message).toBe(
        `No usable answer to ${method} (the connection failed; cause: FetchError: fetch failed: java.net.SocketException: Connection reset), so whether it was accepted is unknown.`,
      );
      expect(/^fetch failed/.test(e.message)).toBe(false);
    });
    it(`${method}: an answer that is not JSON is BroadcastUnansweredError (connection)`, async () => {
      const { fetchFn } = fetchAnswering(async () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>') }));
      const e = (await httpTransport('https://node.example', fetchFn)(method, ['0x00']).catch((x: unknown) => x)) as BroadcastUnansweredError;
      expect(isBroadcastUnansweredError(e)).toBe(true);
      expect(e.reason).toBe('connection');
      expect(e.causeText.startsWith('the answer could not be read: SyntaxError')).toBe(true);
    });
    it(`${method}: an HTTP 4xx and a parsed JSON-RPC error stay definite refusals, worded as before`, async () => {
      for (const code of [400, 403, 429]) {
        const { fetchFn } = fetchAnswering(status(code));
        const e = await httpTransport('https://node.example', fetchFn)(method, ['0x00']).catch((x: unknown) => x);
        expect(isBroadcastUnansweredError(e)).toBe(false);
        expect((e as Error).message).toBe(`RPC HTTP error ${code} for ${method}`);
      }
      const { fetchFn } = fetchAnswering(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'nonce too low' } }),
      }));
      const e = await httpTransport('https://node.example', fetchFn)(method, ['0x00']).catch((x: unknown) => x);
      expect(isBroadcastUnansweredError(e)).toBe(false);
      expect((e as Error).message).toBe(`RPC error -32000: nonce too low (${method})`);
    });
  }

  it('every other method keeps its old errors: a 502 and a dropped connection are thrown unchanged', async () => {
    const dropped = new TypeError('fetch failed');
    for (const method of ['eth_call', 'eth_getTransactionReceipt', 'eth_estimateUserOperationGas', 'eth_chainId']) {
      const { fetchFn } = fetchAnswering(status(502));
      const e = await httpTransport('https://node.example', fetchFn)(method, []).catch((x: unknown) => x);
      expect(isBroadcastUnansweredError(e)).toBe(false);
      expect((e as Error).message).toBe(`RPC HTTP error 502 for ${method}`);
      const drop = fetchAnswering(async () => {
        throw dropped;
      });
      expect(await httpTransport('https://node.example', drop.fetchFn)(method, []).catch((x: unknown) => x)).toBe(dropped);
      const html = fetchAnswering(async () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>') }));
      const syntax = await httpTransport('https://node.example', html.fetchFn)(method, []).catch((x: unknown) => x);
      expect(syntax).toBeInstanceOf(SyntaxError);
    }
  });
});

describe('httpTransport: an answered failure is a JsonRpcRequestError with the old message', () => {
  /** A fetch answering every request with `status` and `body`; counts how often the body was read. */
  function answering(status: number | undefined, body: unknown) {
    const reads = { json: 0 };
    const fetchFn = (async () => ({
      ok: status === undefined ? false : status >= 200 && status < 300,
      ...(status === undefined ? {} : { status }),
      json: async () => {
        reads.json += 1;
        return body;
      },
    })) as unknown as typeof fetch;
    return { fetchFn, reads };
  }
  async function failure(method: string, status: number | undefined, body: unknown): Promise<JsonRpcRequestError> {
    const { fetchFn } = answering(status, body);
    const thrown = await httpTransport('https://node.example', fetchFn)(method, []).then(
      () => {
        throw new Error('expected a rejection');
      },
      (e: unknown) => e,
    );
    expect(isJsonRpcRequestError(thrown)).toBe(true);
    return thrown as JsonRpcRequestError;
  }
  /** What every existing reader sees: a plain Error with this message and nothing else of its own. */
  function looksLikeThePlainError(e: JsonRpcRequestError, message: string) {
    expect(e.message).toBe(message);
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(JsonRpcRequestError);
    expect(e.name).toBe('Error');
    expect(String(e)).toBe(`Error: ${message}`);
    expect(e.stack?.startsWith(`Error: ${message}`)).toBe(true);
    expect(Object.keys(e)).toEqual([]);
    expect(JSON.stringify(e)).toBe('{}');
    expect({ ...e }).toEqual({});
    for (const name of ['code', 'data', 'status', 'reason', 'rpcMessage']) expect(name in e).toBe(false);
  }

  const revert = `0x08c379a0${'00'.repeat(31)}20${'00'.repeat(31)}02${'6e6f'.padEnd(64, '0')}`;
  const shapes: Array<{ what: string; error: unknown; message: (m: string) => string; typed: unknown }> = [
    {
      what: 'a revert with its payload',
      error: { code: 3, message: 'execution reverted: no', data: revert },
      message: (m) => `RPC error 3: execution reverted: no (${m})`,
      typed: { code: 3, message: 'execution reverted: no', data: revert },
    },
    {
      what: 'an error without data',
      error: { code: -32601, message: 'Method not found' },
      message: (m) => `RPC error -32601: Method not found (${m})`,
      typed: { code: -32601, message: 'Method not found', data: undefined },
    },
    {
      what: 'data that is an object',
      error: { code: -32000, message: 'reverted', data: { data: '0xabcd', note: 'x' } },
      message: (m) => `RPC error -32000: reverted (${m})`,
      typed: { code: -32000, message: 'reverted', data: { data: '0xabcd', note: 'x' } },
    },
    {
      what: 'data that is null',
      error: { code: 4444, message: 'pruned history unavailable', data: null },
      message: (m) => `RPC error 4444: pruned history unavailable (${m})`,
      typed: { code: 4444, message: 'pruned history unavailable', data: null },
    },
    {
      what: 'a code that is a string',
      error: { code: '-32000', message: 'nonce too low' },
      message: (m) => `RPC error -32000: nonce too low (${m})`,
      typed: { code: null, message: 'nonce too low', data: undefined },
    },
    {
      what: 'a code that is not an integer',
      error: { code: 1.5, message: 'odd' },
      message: (m) => `RPC error 1.5: odd (${m})`,
      typed: { code: null, message: 'odd', data: undefined },
    },
    {
      what: 'no code and no message',
      error: { data: '0x01' },
      message: (m) => `RPC error undefined: undefined (${m})`,
      typed: { code: null, message: null, data: '0x01' },
    },
    {
      what: 'a bare string as the error',
      error: 'Access denied',
      message: (m) => `RPC error undefined: undefined (${m})`,
      typed: { code: null, message: 'Access denied', data: undefined },
    },
  ];

  for (const method of ['eth_call', 'eth_getTransactionReceipt', 'eth_sendRawTransaction', 'eth_sendUserOperation']) {
    for (const shape of shapes) {
      it(`${method}, ${shape.what}: the message is as before and the error object is kept`, async () => {
        const e = await failure(method, 200, { jsonrpc: '2.0', id: 1, error: shape.error });
        looksLikeThePlainError(e, shape.message(method));
        // The message is also what the old expression makes of the same answer.
        const old = shape.error as { code?: unknown; message?: unknown };
        expect(e.message).toBe(`RPC error ${old.code}: ${old.message} (${method})`);
        expect(e.method).toBe(method);
        expect(e.httpStatus).toBe(200);
        expect(e.jsonRpcError).toEqual(shape.typed);
        expect(Object.isFrozen(e.jsonRpcError)).toBe(true);
      });
    }
    for (const status of [400, 401, 403, 404, 429]) {
      it(`${method}, HTTP ${status}: the message is as before, the status is kept and the body is not read`, async () => {
        const { fetchFn, reads } = answering(status, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'in the body' } });
        const e = (await httpTransport('https://node.example', fetchFn)(method, []).catch((x: unknown) => x)) as JsonRpcRequestError;
        expect(isJsonRpcRequestError(e)).toBe(true);
        looksLikeThePlainError(e, `RPC HTTP error ${status} for ${method}`);
        expect(e.method).toBe(method);
        expect(e.httpStatus).toBe(status);
        expect(e.jsonRpcError).toBeNull();
        expect(reads.json).toBe(0);
      });
    }
  }

  it('a read answered HTTP 5xx is a JsonRpcRequestError too; a broadcast answered 5xx stays BroadcastUnansweredError', async () => {
    const read = await failure('eth_chainId', 503, null);
    looksLikeThePlainError(read, 'RPC HTTP error 503 for eth_chainId');
    expect(read.httpStatus).toBe(503);
    const { fetchFn } = answering(503, null);
    const broadcast = await httpTransport('https://node.example', fetchFn)('eth_sendRawTransaction', []).catch((x: unknown) => x);
    expect(isBroadcastUnansweredError(broadcast)).toBe(true);
    expect(isJsonRpcRequestError(broadcast)).toBe(false);
  });

  it('a response without a status keeps the old wording and carries a null status', async () => {
    const e = await failure('eth_call', undefined, null);
    looksLikeThePlainError(e, 'RPC HTTP error undefined for eth_call');
    expect(e.httpStatus).toBeNull();
  });

  it('a falsy error member is not an error, as before: the result is returned', async () => {
    for (const error of [0, false, '', null]) {
      const { fetchFn } = answering(200, { jsonrpc: '2.0', id: 1, error, result: '0x1' });
      expect(await httpTransport('https://node.example', fetchFn)('eth_call', [])).toBe('0x1');
    }
  });

  it("the engine's classifiers decide the typed error exactly as the plain error with its message", async () => {
    for (const shape of shapes) {
      const typed = await failure('eth_call', 200, { jsonrpc: '2.0', id: 1, error: shape.error });
      const plain = new Error(typed.message);
      expect(isMethodNotFoundError(typed)).toBe(isMethodNotFoundError(plain));
      expect(isExecutionRevertError(typed)).toBe(isExecutionRevertError(plain));
      expect(revertDataOf(typed)).toBe(revertDataOf(plain));
      expect(isMethodUnsupportedError(typed)).toBe(isMethodUnsupportedError(plain));
      expect(isPrunedHistoryError(typed)).toBe(isPrunedHistoryError(plain));
    }
  });

  it('a simulated call that reverts reads as before: the reason is the message, the payload is not taken from the typed fields', async () => {
    const { fetchFn } = answering(200, { jsonrpc: '2.0', id: 1, error: shapes[0]!.error });
    const result = await simulateCall(httpTransport('https://node.example', fetchFn), { from: '0x01', to: '0x02' });
    expect(result).toEqual({ ok: false, reason: 'RPC error 3: execution reverted: no (eth_call)' });
  });

  it('isJsonRpcRequestError: true for the class and for a copy marked by the registered symbol, false otherwise', () => {
    expect(isJsonRpcRequestError(new JsonRpcRequestError('m', 'eth_call', 200, null))).toBe(true);
    const copy = new Error('m');
    Object.defineProperty(copy, Symbol.for('@shiba-wallet/chains-evm/JsonRpcRequestError'), { value: true });
    expect(isJsonRpcRequestError(copy)).toBe(true);
    expect(isJsonRpcRequestError(new Error('RPC error 3: execution reverted (eth_call)'))).toBe(false);
    expect(isJsonRpcRequestError(Object.assign(new Error('x'), { name: 'JsonRpcRequestError' }))).toBe(false);
    for (const other of [null, undefined, 'RPC error 3: x (eth_call)', 3]) expect(isJsonRpcRequestError(other)).toBe(false);
  });

  it('the typed fields cannot be overwritten', () => {
    const e = new JsonRpcRequestError('m', 'eth_call', 200, { code: 3, message: 'x', data: '0x' });
    expect(() => {
      (e as unknown as { method: string }).method = 'eth_other';
    }).toThrow(TypeError);
    expect(() => {
      (e.jsonRpcError as unknown as { code: number }).code = 4;
    }).toThrow(TypeError);
    expect(e.method).toBe('eth_call');
    expect(e.jsonRpcError?.code).toBe(3);
  });
});

describe('NodeClient: the typed reads', () => {
  const hash = `0x${'ab'.repeat(32)}`;
  const blockHash = `0x${'cd'.repeat(32)}`;
  /** A NodeClient whose transport answers `answers` in turn and records each request. */
  function nodeAnswering(...answers: unknown[]) {
    const asked: Array<{ method: string; params: unknown[] }> = [];
    const node = new NodeClient(async (method, params) => {
      asked.push({ method, params });
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    });
    return { node, asked };
  }

  it('blockNumber: a quantity as a bigint; anything else throws', async () => {
    const { node, asked } = nodeAnswering('0xbc614e', '0x0');
    expect(await node.blockNumber()).toBe(12_345_678n);
    expect(await node.blockNumber()).toBe(0n);
    expect(asked).toEqual([
      { method: 'eth_blockNumber', params: [] },
      { method: 'eth_blockNumber', params: [] },
    ]);
    for (const bad of [null, undefined, 12, '0x', '12', '0xzz', '', { number: '0x1' }]) {
      await expect(nodeAnswering(bad).node.blockNumber()).rejects.toThrow('eth_blockNumber answered with something other than a hex quantity');
    }
  });

  it('getCode: the code as sent, "0x" for none, the latest block by default or the block asked for; anything else throws', async () => {
    const { node, asked } = nodeAnswering('0x6001600155', '0x', '0xEF0100');
    expect(await node.getCode('0xabc')).toBe('0x6001600155');
    expect(await node.getCode('0xabc', 255n)).toBe('0x');
    expect(await node.getCode('0xabc', 'pending')).toBe('0xEF0100');
    expect(asked.map((a) => a.params)).toEqual([
      ['0xabc', 'latest'],
      ['0xabc', '0xff'],
      ['0xabc', 'pending'],
    ]);
    expect(asked.every((a) => a.method === 'eth_getCode')).toBe(true);
    for (const bad of [null, undefined, '', '0x1', '0x123', '6001', '0xgg', 0, ['0x']]) {
      await expect(nodeAnswering(bad).node.getCode('0xabc')).rejects.toThrow('eth_getCode answered with something other than a hex byte string');
    }
  });

  it('call: the request as the node expects it, the returned bytes as sent; a revert is the transport error unchanged', async () => {
    const { node, asked } = nodeAnswering('0x' + '00'.repeat(31) + '01', '0x');
    expect(await node.call({ to: '0x02', data: '0x70a08231' })).toBe('0x' + '00'.repeat(31) + '01');
    expect(await node.call({ to: '0x02', from: '0x01', data: '0x', value: 16n, gas: 100_000n }, 7n)).toBe('0x');
    expect(asked).toEqual([
      { method: 'eth_call', params: [{ to: '0x02', data: '0x70a08231' }, 'latest'] },
      { method: 'eth_call', params: [{ to: '0x02', from: '0x01', data: '0x', value: '0x10', gas: '0x186a0' }, '0x7'] },
    ]);
    const revert = new JsonRpcRequestError('RPC error 3: execution reverted (eth_call)', 'eth_call', 200, { code: 3, message: 'execution reverted', data: '0x' });
    await expect(nodeAnswering(revert).node.call({ to: '0x02' })).rejects.toBe(revert);
    for (const bad of [null, undefined, '0x1', 'abcd', 1, { result: '0x' }]) {
      await expect(nodeAnswering(bad).node.call({ to: '0x02' })).rejects.toThrow('eth_call answered with something other than a hex byte string');
    }
  });

  function receipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      transactionHash: hash,
      blockHash,
      blockNumber: '0x10',
      gasUsed: '0x5208',
      status: '0x1',
      logs: [{ address: `0x${'11'.repeat(20)}`, topics: [`0x${'22'.repeat(32)}`], data: '0x', logIndex: '0x0' }],
      effectiveGasPrice: '0x3b9aca00',
      ...overrides,
    };
  }

  it('getTransactionReceipt: a whole receipt is typed and kept as sent', async () => {
    const answer = receipt();
    const { node, asked } = nodeAnswering(answer, receipt({ status: '0x0', logs: [], transactionHash: hash.toUpperCase().replace('0X', '0x') }));
    expect(await node.getTransactionReceipt(hash)).toEqual({
      transactionHash: hash,
      blockHash,
      blockNumber: 16n,
      success: true,
      gasUsed: 21_000n,
      logs: [{ address: `0x${'11'.repeat(20)}`, topics: [`0x${'22'.repeat(32)}`], data: '0x' }],
      raw: answer,
    });
    const reverted = await node.getTransactionReceipt(hash);
    expect(reverted?.success).toBe(false);
    expect(reverted?.logs).toEqual([]);
    expect(asked).toEqual([
      { method: 'eth_getTransactionReceipt', params: [hash] },
      { method: 'eth_getTransactionReceipt', params: [hash] },
    ]);
  });

  it('getTransactionReceipt: null for no receipt and for a receipt with a null block number', async () => {
    const { node } = nodeAnswering(null, receipt({ blockNumber: null, blockHash: null }));
    expect(await node.getTransactionReceipt(hash)).toBeNull();
    expect(await node.getTransactionReceipt(hash)).toBeNull();
  });

  it('getTransactionReceipt: every malformed answer throws, none reads as "no receipt"', async () => {
    const bad: Array<[unknown, string]> = [
      [undefined, 'neither a receipt object nor null'],
      ['0x1', 'neither a receipt object nor null'],
      [[receipt()], 'neither a receipt object nor null'],
      [receipt({ transactionHash: `0x${'ef'.repeat(32)}` }), 'transactionHash is not the hash asked for'],
      [receipt({ transactionHash: undefined }), 'transactionHash is not the hash asked for'],
      [receipt({ blockHash: undefined }), 'blockHash is not a 32-byte hex string'],
      [receipt({ blockHash: '0x1234' }), 'blockHash is not a 32-byte hex string'],
      [receipt({ blockNumber: undefined }), 'blockNumber is not a hex quantity'],
      [receipt({ blockNumber: 16 }), 'blockNumber is not a hex quantity'],
      [receipt({ gasUsed: undefined }), 'gasUsed is not a hex quantity'],
      [receipt({ status: undefined, root: blockHash }), 'status is neither 0x0 nor 0x1'],
      [receipt({ status: '0x2' }), 'status is neither 0x0 nor 0x1'],
      [receipt({ status: 1 }), 'status is neither 0x0 nor 0x1'],
      [receipt({ logs: undefined }), 'logs are not a list'],
      [receipt({ logs: [null] }), 'logs hold something other than a log object'],
      [receipt({ logs: [{ address: '0x11', topics: [], data: '0x' }] }), 'logs hold an address that is not 20 bytes of hex'],
      [receipt({ logs: [{ address: `0x${'11'.repeat(20)}`, topics: ['0x22'], data: '0x' }] }), 'logs hold topics that are not 32-byte hex strings'],
      [receipt({ logs: [{ address: `0x${'11'.repeat(20)}`, data: '0x' }] }), 'logs hold topics that are not 32-byte hex strings'],
      [receipt({ logs: [{ address: `0x${'11'.repeat(20)}`, topics: [], data: '0x1' }] }), 'logs hold data that is not a hex byte string'],
    ];
    for (const [answer, words] of bad) {
      await expect(nodeAnswering(answer).node.getTransactionReceipt(hash)).rejects.toThrow(words);
    }
  });

  it('a transport failure reaches the caller of every typed read unchanged', async () => {
    const down = new TypeError('fetch failed');
    const node = new NodeClient(async () => {
      throw down;
    });
    await expect(node.blockNumber()).rejects.toBe(down);
    await expect(node.getCode('0x01')).rejects.toBe(down);
    await expect(node.call({ to: '0x01' })).rejects.toBe(down);
    await expect(node.getTransactionReceipt(hash)).rejects.toBe(down);
  });
});
