import type { Utxo } from './coinselect.js';

/**
 * Vendor-neutral backend plumbing, mirroring chains-evm's injected
 * JsonRpcTransport pattern. UTXO chains are usually served over REST
 * (Esplora / Blockstream-API style) rather than JSON-RPC, so the injected
 * surface is the two calls the wallet actually needs. Vendors are
 * configuration, not code (ADR D5): nothing here hardcodes a provider.
 */
export interface UtxoTransport {
  /** Unspent outputs currently funding the address. */
  getUtxos(address: string): Promise<Utxo[]>;
  /** Submits a raw transaction (hex); resolves to the txid on acceptance. */
  broadcastTx(rawTxHex: string): Promise<string>;
}

/** The UtxoTransport call a UtxoRequestError comes from. */
export type UtxoOperation = 'getUtxos' | 'broadcastTx';

/**
 * The error text the backend answered with, as UtxoRequestError carries it:
 * `message` is the backend's own text, verbatim (Esplora's body, which names
 * the node's rejection; Blockbook's `error.message`, or the error itself when
 * Blockbook sent a bare string), or null when the error it sent holds no
 * text.
 */
export interface UtxoApiError {
  readonly message: string | null;
}

const UTXO_REQUEST_ERROR_BRAND = Symbol.for('@shiba-wallet/chains-utxo/UtxoRequestError');

/**
 * The error esploraTransport and blockbookTransport throw when the backend
 * answered a request with a failure they could read: an HTTP status outside
 * 2xx, or (Blockbook's broadcast) an answer that names an error or carries
 * no txid. Failures before an answer (a rejected fetch, a body that is not
 * JSON) are not this error: they pass through as the platform threw them.
 *
 * It is a plain Error to every existing reader: the message is the one the
 * transports have always thrown, byte for byte ("UTXO fetch failed: HTTP
 * <status> for <address>", "Broadcast failed: HTTP <status>: <body>",
 * "Blockbook UTXO fetch failed: HTTP <status>", "Blockbook broadcast
 * rejected: <message or HTTP status>"), because the app's endpoint-failover
 * rule and its send describer read that text; `name` stays 'Error', so
 * String(error) and the stack's first line are unchanged; and the typed
 * fields are non-enumerable and use names no existing reader looks for (no
 * own `code`, `data`, `status` or `reason`, which the app's describers read
 * on any error). A reader that wants the typed fields asks for them by
 * these names (isUtxoRequestError first).
 *
 * No field holds any part of the endpoint's URL or of the headers sent with
 * the request: `operation` names the transport call, `path` is the API's
 * documented path with its placeholder (a constant of this package, never
 * the requested URL), `httpStatus` is the answer's status and `apiError`
 * the backend's own text.
 */
export class UtxoRequestError extends Error {
  /** The transport call that failed. */
  declare readonly operation: UtxoOperation;
  /** The API path as the backend's documentation writes it, e.g. '/address/:address/utxo'. */
  declare readonly path: string;
  /** The answer's HTTP status; null only when the platform's response carried none. */
  declare readonly httpStatus: number | null;
  /** The error text the backend sent; null when it sent none (or its body was not read). */
  declare readonly apiError: UtxoApiError | null;
  // No TypeScript parameter properties and no initialised class fields: the
  // fields are defined below as non-enumerable properties, and Node's type
  // stripping (used by the app's check scripts) rejects parameter properties.
  constructor(message: string, operation: UtxoOperation, path: string, httpStatus: number | null, apiError: UtxoApiError | null) {
    super(message);
    Object.defineProperties(this, {
      operation: { value: operation, enumerable: false, writable: false, configurable: true },
      path: { value: path, enumerable: false, writable: false, configurable: true },
      httpStatus: { value: httpStatus, enumerable: false, writable: false, configurable: true },
      apiError: {
        value: apiError === null ? null : Object.freeze({ ...apiError }),
        enumerable: false,
        writable: false,
        configurable: true,
      },
      [UTXO_REQUEST_ERROR_BRAND]: { value: true, enumerable: false, writable: false, configurable: true },
    });
  }
}

/**
 * True for a UtxoRequestError, also one made by another copy of this module
 * (the class's name cannot be used for that, since `name` stays 'Error'; a
 * registered symbol marks it instead).
 */
export function isUtxoRequestError(error: unknown): error is UtxoRequestError {
  if (error instanceof UtxoRequestError) return true;
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { [UTXO_REQUEST_ERROR_BRAND]?: unknown })[UTXO_REQUEST_ERROR_BRAND] === true
  );
}

/** The status of a platform response, or null when it carries none (a test's stand-in, for example). */
export function responseStatusOf(response: Response): number | null {
  return typeof response.status === 'number' ? response.status : null;
}

/** Esplora's documented paths, as UtxoRequestError names them. */
const ESPLORA_UTXO_PATH = '/address/:address/utxo';
const ESPLORA_BROADCAST_PATH = '/tx';

/** Shape of one entry in Esplora's address UTXO listing. */
interface EsploraUtxo {
  txid: string;
  vout: number;
  value: number;
}

/**
 * Transport for any Esplora-compatible backend (Blockstream's esplora,
 * mempool.space, self-hosted instances). Endpoints per the Esplora HTTP API
 * documentation (github.com/Blockstream/esplora, API.md):
 *   GET  /address/:address/utxo  -> [{ txid, vout, value, status }]
 *   POST /tx  (raw tx hex body)  -> txid as plain text
 * Kept tiny so tests can inject fakes, exactly like chains-evm's
 * httpTransport.
 */
export function esploraTransport(baseUrl: string, fetchFn: typeof fetch = fetch): UtxoTransport {
  const base = baseUrl.replace(/\/$/, '');
  return {
    async getUtxos(address: string): Promise<Utxo[]> {
      const response = await fetchFn(`${base}/address/${address}/utxo`);
      if (!response.ok) {
        throw new UtxoRequestError(
          `UTXO fetch failed: HTTP ${response.status} for ${address}`,
          'getUtxos',
          ESPLORA_UTXO_PATH,
          responseStatusOf(response),
          null,
        );
      }
      const list = (await response.json()) as EsploraUtxo[];
      return list.map((u) => ({ txid: u.txid, vout: u.vout, value: BigInt(u.value) }));
    },

    async broadcastTx(rawTxHex: string): Promise<string> {
      const response = await fetchFn(`${base}/tx`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: rawTxHex,
      });
      const body = await response.text();
      if (!response.ok) {
        // Esplora returns the node's rejection reason in the body; surface
        // it verbatim because it names the exact consensus/policy failure.
        throw new UtxoRequestError(
          `Broadcast failed: HTTP ${response.status}: ${body}`,
          'broadcastTx',
          ESPLORA_BROADCAST_PATH,
          responseStatusOf(response),
          body === '' ? null : { message: body },
        );
      }
      return body.trim();
    },
  };
}
