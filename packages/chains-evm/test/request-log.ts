import { id } from 'ethers';
import type { JsonRpcTransport } from '../src/rpc.js';

/**
 * One request as a reader sent it. For eth_call: the target, the first four
 * bytes of the call data (the selector) and the block parameter. For any
 * other method: its params as sent.
 */
export type LoggedRequest =
  | { method: 'eth_call'; to: string; selector: string; block: unknown }
  | { method: string; params: unknown[] };

/**
 * Wraps a fake node so that every request is recorded, in the order the
 * reader sent it, before the fake answers it. Tests compare the record with
 * the exact requests expected, so that a read sent to the wrong contract or
 * at the wrong block fails even when the fake would answer it anyway.
 */
export function recordRequests(inner: JsonRpcTransport): { node: JsonRpcTransport; requests: LoggedRequest[] } {
  const requests: LoggedRequest[] = [];
  const node: JsonRpcTransport = (method, params) => {
    if (method === 'eth_call') {
      const { to, data } = params[0] as { to: string; data: string };
      requests.push({ method, to, selector: data.slice(0, 10), block: params[1] });
    } else {
      requests.push({ method, params });
    }
    return inner(method, params);
  };
  return { node, requests };
}

/**
 * The selector of a function signature, computed with ethers (keccak-256 of
 * the signature, first four bytes) so that it does not depend on the
 * engine's own encoder.
 */
export function selectorOf(signature: string): string {
  return id(signature).slice(0, 10);
}

/** The expected record of one eth_call of `signature` sent to `to` at `block`. */
export function ethCallRequest(to: string, signature: string, block: unknown = 'latest'): LoggedRequest {
  return { method: 'eth_call', to, selector: selectorOf(signature), block };
}
