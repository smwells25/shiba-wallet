import type { Utxo } from './coinselect.js';
import { UtxoRequestError, responseStatusOf, type UtxoApiError, type UtxoTransport } from './transport.js';

/** Blockbook's documented paths, as UtxoRequestError names them. */
const BLOCKBOOK_UTXO_PATH = '/api/v2/utxo/:address';
const BLOCKBOOK_BROADCAST_PATH = '/api/v2/sendtx/';

/**
 * The error text of a Blockbook answer's `error` member, whatever its type:
 * its `message` when that is a string, the member itself when Blockbook sent
 * a bare string, else no text. Null when the answer named no error.
 */
function blockbookApiError(error: unknown): UtxoApiError | null {
  if (!error) return null;
  if (typeof error === 'string') return { message: error };
  if (typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    return { message: typeof message === 'string' ? message : null };
  }
  return { message: null };
}

/**
 * Blockbook-backed UtxoTransport. Blockbook (Trezor's indexer) is the
 * de-facto public API for Dogecoin, where no Esplora instances exist;
 * hosted instances (NOWNodes, QuickNode, self-hosted) typically require
 * an API key, passed here as extra headers. Shapes verified against the
 * Blockbook API reference (trezor/blockbook docs/api.md at v0.4.0):
 *  - GET /api/v2/utxo/{address}: [{ txid: string, vout: number,
 *    value: string (base units), confirmations: number, ... }]
 *  - POST /api/v2/sendtx/ with the raw hex as the request body:
 *    { result: "<txid>" } on success, { error: { message } } on failure.
 */
export function blockbookTransport(
  baseUrl: string,
  options: { headers?: Record<string, string>; fetchFn?: typeof fetch } = {},
): UtxoTransport {
  const base = baseUrl.replace(/\/$/, '');
  const fetchFn = options.fetchFn ?? fetch;
  const headers = options.headers ?? {};

  return {
    async getUtxos(address: string): Promise<Utxo[]> {
      const response = await fetchFn(`${base}/api/v2/utxo/${address}`, { headers });
      if (!response.ok) {
        throw new UtxoRequestError(
          `Blockbook UTXO fetch failed: HTTP ${response.status}`,
          'getUtxos',
          BLOCKBOOK_UTXO_PATH,
          responseStatusOf(response),
          null,
        );
      }
      const list = (await response.json()) as Array<{
        txid: string;
        vout: number;
        value: string;
      }>;
      // Blockbook serializes values as strings because Dogecoin amounts
      // overflow double-precision floats routinely.
      return list.map((u) => ({ txid: u.txid, vout: u.vout, value: BigInt(u.value) }));
    },

    async broadcastTx(rawTxHex: string): Promise<string> {
      const response = await fetchFn(`${base}/api/v2/sendtx/`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', ...headers },
        body: rawTxHex,
      });
      const body = (await response.json()) as {
        result?: string;
        error?: { message?: string };
      };
      if (!response.ok || body.error || !body.result) {
        // The message is built before the typed fields, from the same
        // expression the readers of the text rely on (an answer that is JSON
        // null throws a TypeError on reading its `error`, in the condition
        // above or in this expression, before any field is made).
        const message = `Blockbook broadcast rejected: ${body.error?.message ?? `HTTP ${response.status}`}`;
        throw new UtxoRequestError(
          message,
          'broadcastTx',
          BLOCKBOOK_BROADCAST_PATH,
          responseStatusOf(response),
          blockbookApiError(body.error),
        );
      }
      return body.result;
    },
  };
}
