import { bigintToHex, toBytes, toHex } from './encoding.js';
import type { UserOperation } from './userop.js';
import { toRpcEip7702Auth, type RpcEip7702Auth } from './eip7702.js';

/**
 * Vendor-neutral JSON-RPC plumbing. The wallet injects a transport (usually
 * fetch against a user-configurable URL); nothing in this package hardcodes
 * a bundler, paymaster, or node provider. Vendors are configuration, not
 * code (ADR D5).
 */

export type JsonRpcTransport = (method: string, params: unknown[]) => Promise<unknown>;

/**
 * The JSON-RPC methods that hand a signed transaction or UserOperation to
 * the network. Only these are bounded in time by httpTransport (every other
 * request, the reads included, keeps no time limit, exactly as before).
 */
export const BROADCAST_METHODS: readonly string[] = ['eth_sendRawTransaction', 'eth_sendUserOperation'];

/**
 * How long httpTransport waits for the answer to a broadcast (a
 * BROADCAST_METHODS request) before giving up on it: 60 seconds. A
 * JUDGEMENT, not a protocol value or a measurement: long enough that a
 * slow but healthy endpoint answers, short enough that a user is not left
 * waiting on a spinner indefinitely (the platform fetch the app uses has no
 * time limit of its own; in phase 21 pass p21e a refusal arrived about 2
 * minutes after the prompt, most of it inferred, not measured, to be the
 * wallet's own key derivation before the request). Giving up does NOT mean the broadcast failed: the
 * request may already have reached the endpoint, so the caller must treat
 * the outcome as unknown (BroadcastTimeoutError).
 */
export const BROADCAST_TIMEOUT_MS = 60_000;

/**
 * A broadcast (eth_sendRawTransaction or eth_sendUserOperation) that got no
 * answer within the time limit. The outcome is UNKNOWN: the endpoint may
 * have received and forwarded it. Never retry it elsewhere automatically
 * (that would broadcast it a second time) and never report it as not sent.
 * The message avoids the words an endpoint-failure classifier looks for.
 */
export class BroadcastTimeoutError extends Error {
  readonly method: string;
  readonly timeoutMs: number;
  constructor(method: string, timeoutMs: number) {
    super(
      `No answer to ${method} within ${Math.round(timeoutMs / 1000)} seconds, so whether it was accepted is unknown.`,
    );
    this.name = 'BroadcastTimeoutError';
    this.method = method;
    this.timeoutMs = timeoutMs;
  }
}

/** True for a BroadcastTimeoutError (by name, so it survives module copies). */
export function isBroadcastTimeoutError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { name?: unknown }).name === 'BroadcastTimeoutError'
  );
}

/**
 * Why a broadcast's answer never arrived intact (BroadcastUnansweredError):
 *  - 'server-error': the endpoint answered with an HTTP 5xx status. The
 *    node (or a proxy in front of it) may have received and forwarded the
 *    transaction before the error, so this is NOT a refusal;
 *  - 'connection': the request failed below JSON-RPC (the platform fetch
 *    rejected: a dropped connection, a reset, a DNS failure after the
 *    request may have been written) or the answer's body could not be read
 *    or parsed as JSON. Nothing says the endpoint did not receive it.
 */
export type BroadcastUnansweredReason = 'server-error' | 'connection';

/**
 * A broadcast (BROADCAST_METHODS) whose answer never arrived intact: an
 * HTTP 5xx status, or a failure before a JSON-RPC answer was parsed (phase
 * 23, the bounded-broadcast follow-ups). Like BroadcastTimeoutError the
 * outcome is UNKNOWN: never retry it elsewhere automatically and never
 * report it as not sent. A parsed JSON-RPC error (the node answered:
 * "transaction underpriced", "nonce too low", AA2x…) and an HTTP 4xx stay
 * ordinary errors, i.e. definite refusals, exactly as before. `causeText`
 * keeps the raw cause (the HTTP status line or the platform's message); the
 * message carries it too, inside one sentence that never starts with the
 * platform's text (an anchored "fetch failed" classifier never matches it).
 */
export class BroadcastUnansweredError extends Error {
  readonly method: string;
  readonly reason: BroadcastUnansweredReason;
  /** The HTTP status for 'server-error'; null otherwise. */
  readonly status: number | null;
  readonly causeText: string;
  constructor(method: string, reason: BroadcastUnansweredReason, causeText: string, status: number | null = null) {
    // One sentence (screens that clean a technical line keep only the first
    // one), never starting with the platform's text, the cause inside it.
    super(
      `No usable answer to ${method} (${
        reason === 'server-error' ? 'the endpoint answered with a server error' : 'the connection failed'
      }; cause: ${causeText}), so whether it was accepted is unknown.`,
    );
    this.name = 'BroadcastUnansweredError';
    this.method = method;
    this.reason = reason;
    this.status = status;
    this.causeText = causeText;
  }
}

/** True for a BroadcastUnansweredError (by name, so it survives module copies). */
export function isBroadcastUnansweredError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { name?: unknown }).name === 'BroadcastUnansweredError'
  );
}

/**
 * The error object of a JSON-RPC answer, as JsonRpcRequestError carries it:
 *  - `code`: the error's code when the node sent an integer (a safe integer,
 *    as JSON-RPC 2.0 requires), else null;
 *  - `message`: the node's own text, verbatim: the error's `message` when it
 *    is a string, or the error itself when the node sent a bare string as
 *    the error; else null;
 *  - `data`: the error's `data` member exactly as the node sent it (for an
 *    eth_call revert, usually the revert payload as a hex string, sometimes
 *    an object with its own `data`); undefined when the node sent none.
 */
export interface JsonRpcErrorObject {
  readonly code: number | null;
  readonly message: string | null;
  readonly data: unknown;
}

const JSON_RPC_REQUEST_ERROR_BRAND = Symbol.for('@shiba-wallet/chains-evm/JsonRpcRequestError');

/**
 * The error httpTransport throws when the endpoint answered a request with
 * a failure it could read: an HTTP status outside 2xx (`jsonRpcError` is
 * null; the body is not read, as before), or a JSON-RPC error object
 * (`jsonRpcError` holds its code, message and data; `httpStatus` is the
 * status the error came with, normally 200). A broadcast's HTTP 5xx is not
 * this error but a BroadcastUnansweredError, and failures before an answer
 * (a rejected fetch, a body that is not JSON) are thrown as before.
 *
 * It is a plain Error to every existing reader: the message is the one
 * httpTransport has always thrown, byte for byte ("RPC HTTP error <status>
 * for <method>", "RPC error <code>: <message> (<method>)"), because the
 * app's endpoint-failover rule, its broadcast-outcome rule and its error
 * describers read that text; `name` stays 'Error', so String(error) and the
 * stack's first line are unchanged; and the typed fields are non-enumerable
 * and use names no existing reader looks for. In particular the error has no
 * own `code` or `data` property: the engine's classifiers (isMethodNotFoundError,
 * isExecutionRevertError, revertDataOf, the simulation's revert reader, ...)
 * and the app's read those names on any error, and would change what they
 * decide if this error started to carry them. A reader that wants the
 * typed fields asks for them by these names (isJsonRpcRequestError first).
 */
export class JsonRpcRequestError extends Error {
  /** The JSON-RPC method of the request that failed. */
  declare readonly method: string;
  /** The answer's HTTP status; null only when the platform's response carried none. */
  declare readonly httpStatus: number | null;
  /** The JSON-RPC error object the endpoint answered with; null for an HTTP status failure. */
  declare readonly jsonRpcError: JsonRpcErrorObject | null;
  // No TypeScript parameter properties and no initialised class fields: the
  // fields are defined below as non-enumerable properties, and Node's type
  // stripping (used by the app's check scripts) rejects parameter properties.
  constructor(message: string, method: string, httpStatus: number | null, jsonRpcError: JsonRpcErrorObject | null) {
    super(message);
    Object.defineProperties(this, {
      method: { value: method, enumerable: false, writable: false, configurable: true },
      httpStatus: { value: httpStatus, enumerable: false, writable: false, configurable: true },
      jsonRpcError: {
        value: jsonRpcError === null ? null : Object.freeze({ ...jsonRpcError }),
        enumerable: false,
        writable: false,
        configurable: true,
      },
      [JSON_RPC_REQUEST_ERROR_BRAND]: { value: true, enumerable: false, writable: false, configurable: true },
    });
  }
}

/**
 * True for a JsonRpcRequestError, also one made by another copy of this
 * module (the class's name cannot be used for that, since `name` stays
 * 'Error'; a registered symbol marks it instead).
 */
export function isJsonRpcRequestError(error: unknown): error is JsonRpcRequestError {
  if (error instanceof JsonRpcRequestError) return true;
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { [JSON_RPC_REQUEST_ERROR_BRAND]?: unknown })[JSON_RPC_REQUEST_ERROR_BRAND] === true
  );
}

/** The status of a platform response, or null when it carries none (a test's stand-in, for example). */
function statusOf(response: Response): number | null {
  return typeof response.status === 'number' ? response.status : null;
}

/** The error for an answer whose HTTP status is outside 2xx; its message is the one httpTransport has always used. */
function httpStatusError(method: string, response: Response): JsonRpcRequestError {
  return new JsonRpcRequestError(`RPC HTTP error ${response.status} for ${method}`, method, statusOf(response), null);
}

/**
 * The error for a JSON-RPC error answer. `error` is the answer's `error`
 * member, whatever its type (the caller has checked only that it is
 * truthy); the message is built from it exactly as before, so a member that
 * is not an object still reads "RPC error undefined: undefined (<method>)".
 */
function jsonRpcAnswerError(method: string, response: Response, error: unknown): JsonRpcRequestError {
  const member = error as { code?: unknown; message?: unknown; data?: unknown };
  const message = `RPC error ${member.code}: ${member.message} (${method})`;
  const isObject = typeof error === 'object' && error !== null;
  const code = isObject && typeof member.code === 'number' && Number.isSafeInteger(member.code) ? member.code : null;
  const text = isObject ? (typeof member.message === 'string' ? member.message : null) : typeof error === 'string' ? error : null;
  const data = isObject ? member.data : undefined;
  return new JsonRpcRequestError(message, method, statusOf(response), { code, message: text, data });
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.name && error.name !== 'Error' ? `${error.name}: ${error.message}` : error.message;
  return String(error);
}

/**
 * Builds a fetch-based transport. Kept tiny so tests can inject fakes.
 *
 * Broadcasts (BROADCAST_METHODS) are bounded by `broadcastTimeoutMs`
 * (default BROADCAST_TIMEOUT_MS): after that the request is aborted (when
 * the platform has AbortController) and the call rejects with a
 * BroadcastTimeoutError. Every other method is sent exactly as before: no
 * signal, no timer.
 *
 * A broadcast whose answer never arrives intact — the platform fetch
 * rejects (a dropped connection), the endpoint answers HTTP 5xx, or the
 * body cannot be read or parsed — rejects with BroadcastUnansweredError (the
 * outcome is open, as for the timeout). An HTTP 4xx and a parsed JSON-RPC
 * error are definite refusals with the same messages as before. Every other
 * method keeps exactly its old error behaviour.
 *
 * Every answer the endpoint gave that is a failure (an HTTP status outside
 * 2xx, a JSON-RPC error object) is thrown as a JsonRpcRequestError, which
 * keeps the status, the method and the error's code, message and data
 * beside the unchanged message; a broadcast's HTTP 5xx stays a
 * BroadcastUnansweredError.
 */
export function httpTransport(
  url: string,
  fetchFn: typeof fetch = fetch,
  options: { broadcastTimeoutMs?: number } = {},
): JsonRpcTransport {
  let id = 0;
  // The exchange every method other than a broadcast uses, byte for byte as
  // before (the endpoint failover rules read its errors).
  const exchange = async (method: string, params: unknown[], signal?: AbortSignal): Promise<unknown> => {
    const response = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      throw httpStatusError(method, response);
    }
    const body = (await response.json()) as {
      result?: unknown;
      error?: unknown;
    };
    if (body.error) {
      throw jsonRpcAnswerError(method, response, body.error);
    }
    return body.result;
  };
  // A broadcast's exchange: the same request, but everything that happens
  // BEFORE a JSON-RPC answer is parsed leaves the outcome open
  // (BroadcastUnansweredError): the platform fetch rejecting, an HTTP 5xx
  // status, a body that cannot be read or parsed. An HTTP 4xx and a parsed
  // JSON-RPC error are thrown exactly as `exchange` throws them.
  const broadcastExchange = async (method: string, params: unknown[], signal?: AbortSignal): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      throw new BroadcastUnansweredError(method, 'connection', errorText(error));
    }
    if (!response.ok) {
      if (response.status >= 500 && response.status <= 599) {
        throw new BroadcastUnansweredError(method, 'server-error', `RPC HTTP error ${response.status} for ${method}`, response.status);
      }
      throw httpStatusError(method, response);
    }
    let body: { result?: unknown; error?: unknown };
    try {
      body = (await response.json()) as typeof body;
    } catch (error) {
      throw new BroadcastUnansweredError(method, 'connection', `the answer could not be read: ${errorText(error)}`);
    }
    if (body === null || typeof body !== 'object') {
      throw new BroadcastUnansweredError(method, 'connection', 'the answer was not a JSON-RPC object');
    }
    if (body.error) {
      throw jsonRpcAnswerError(method, response, body.error);
    }
    return body.result;
  };
  const timeoutMs = options.broadcastTimeoutMs ?? BROADCAST_TIMEOUT_MS;
  return async (method, params) => {
    if (!BROADCAST_METHODS.includes(method)) return exchange(method, params);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // Rejected BEFORE the abort, so the race settles with this error
        // whatever the platform fetch does when it is aborted.
        reject(new BroadcastTimeoutError(method, timeoutMs));
        controller?.abort();
      }, timeoutMs);
    });
    const attempt = broadcastExchange(method, params, controller?.signal);
    // The losing promise's rejection (an abort after the deadline) is not
    // an unhandled rejection.
    attempt.catch(() => undefined);
    try {
      return await Promise.race([attempt, deadline]);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Wire form of a v0.7 UserOperation, as bundler RPCs expect it. */
export interface RpcUserOperation {
  sender: string;
  nonce: string;
  factory?: string;
  factoryData?: string;
  callData: string;
  callGasLimit: string;
  verificationGasLimit: string;
  preVerificationGas: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  paymaster?: string;
  paymasterVerificationGasLimit?: string;
  paymasterPostOpGasLimit?: string;
  paymasterData?: string;
  signature: string;
  /** EIP-7702 authorization tuple, when the operation carries one (see ./eip7702.ts). */
  eip7702Auth?: RpcEip7702Auth;
}

export function toRpcUserOperation(op: UserOperation): RpcUserOperation {
  return {
    ...(op.eip7702Auth ? { eip7702Auth: toRpcEip7702Auth(op.eip7702Auth) } : {}),
    sender: op.sender,
    nonce: bigintToHex(op.nonce),
    ...(op.factory ? { factory: op.factory } : {}),
    ...(op.factoryData ? { factoryData: toHex(op.factoryData) } : {}),
    callData: toHex(op.callData),
    callGasLimit: bigintToHex(op.callGasLimit),
    verificationGasLimit: bigintToHex(op.verificationGasLimit),
    preVerificationGas: bigintToHex(op.preVerificationGas),
    maxFeePerGas: bigintToHex(op.maxFeePerGas),
    maxPriorityFeePerGas: bigintToHex(op.maxPriorityFeePerGas),
    ...(op.paymaster ? { paymaster: op.paymaster } : {}),
    ...(op.paymasterVerificationGasLimit !== undefined
      ? { paymasterVerificationGasLimit: bigintToHex(op.paymasterVerificationGasLimit) }
      : {}),
    ...(op.paymasterPostOpGasLimit !== undefined
      ? { paymasterPostOpGasLimit: bigintToHex(op.paymasterPostOpGasLimit) }
      : {}),
    ...(op.paymasterData ? { paymasterData: toHex(op.paymasterData) } : {}),
    signature: toHex(op.signature),
  };
}

export interface GasEstimate {
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  paymasterVerificationGasLimit?: bigint;
}

// ---------------------------------------------------------------------------
// Impossible gas limits
// ---------------------------------------------------------------------------

/**
 * The gas limits a UserOperation is about to carry, as checked by
 * gasLimitProblems. `paymasterVerificationGasLimit` is the value that would
 * be signed (undefined packs as 0 in paymasterAndData, see
 * packPaymasterAndData in ./userop.ts).
 */
export interface GasLimitFields {
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  paymasterVerificationGasLimit?: bigint | undefined;
  paymasterPostOpGasLimit?: bigint | undefined;
}

/**
 * The reasons a set of gas limits cannot belong to any operation that
 * EntryPoint v0.7 would execute and an ERC-4337 bundler would accept; empty
 * means none was found. Only zero values are judged here: whether a
 * non-zero limit is high enough is the bundler's and the EntryPoint's
 * business, and a limit that is too low still fails safely at estimation.
 *
 * Why each zero is impossible (sources: eth-infinitism/account-abstraction
 * v0.7.0 contracts/core/EntryPoint.sol, and ERC-4337 as published in
 * ethereum/ERCs at commit f4df3d05, both read 2026-10-09):
 *
 *  - verificationGasLimit: _validateAccountPrepayment calls
 *    `IAccount(sender).validateUserOp{gas: verificationGasLimit}`, and for a
 *    first operation _createSenderIfNeeded runs the factory with
 *    `createSender{gas: verificationGasLimit}`. Every account validation
 *    executes code (at least the signature check), so with 0 gas it reverts.
 *  - callGasLimit: the EntryPoint itself makes the execution call only when
 *    callData is non-empty (innerHandleOp: `if (callData.length > 0)`), so
 *    0 would be harmless on-chain for empty callData. It is refused anyway,
 *    whatever the callData: ERC-4337's bundler sanity checks require "The
 *    callGasLimit is at least the cost of a CALL with non-zero value", so a
 *    bundler cannot accept an operation it estimated at 0, and the
 *    SmartAccountClient never builds empty callData (every spec's
 *    encodeCalls returns an execute call).
 *  - preVerificationGas: ERC-4337 ("Estimating preVerificationGas") requires
 *    it to cover at least the operation's calldata cost (EIP-2028) and the
 *    bundle transaction's base cost share, and the sanity checks require it
 *    to pay for the calldata of the serialized operation plus
 *    PRE_VERIFICATION_OVERHEAD_GAS. An operation's calldata is never empty,
 *    so 0 is never a real estimate. (The EntryPoint does not enforce a
 *    minimum; the bundler would refuse it at submission instead.)
 *  - paymasterVerificationGasLimit, only when the operation names a
 *    paymaster: _validatePaymasterPrepayment calls
 *    `IPaymaster(paymaster).validatePaymasterUserOp{gas: pmVerificationGasLimit}`,
 *    which cannot run with 0 gas.
 *  - paymasterPostOpGasLimit is NOT checked: _postExecution calls postOp only
 *    `if (context.length > 0)`, so a paymaster whose validation returns an
 *    empty context legitimately uses 0.
 */
export function gasLimitProblems(fields: GasLimitFields, hasPaymaster: boolean): string[] {
  const problems: string[] = [];
  if (fields.verificationGasLimit === 0n) {
    problems.push('verificationGasLimit is 0, but the account\'s validation (and any deployment) runs with exactly that much gas');
  }
  if (fields.callGasLimit === 0n) {
    problems.push('callGasLimit is 0, below the cost of the execution call');
  }
  if (fields.preVerificationGas === 0n) {
    problems.push('preVerificationGas is 0, but it must at least pay for the operation\'s calldata');
  }
  if (hasPaymaster && (fields.paymasterVerificationGasLimit ?? 0n) === 0n) {
    problems.push(
      'paymasterVerificationGasLimit is 0 although the operation names a paymaster, whose validation runs with exactly that much gas',
    );
  }
  return problems;
}

/**
 * The problems with a bundler's eth_estimateUserOperationGas answer for
 * `op`. The paymaster verification limit judged is the estimate's when it
 * gives one, else the one the operation already carries (from the paymaster
 * stub), because that is the value the client would keep and sign.
 */
export function gasEstimateProblems(estimate: GasEstimate, op: UserOperation): string[] {
  return gasLimitProblems(
    {
      callGasLimit: estimate.callGasLimit,
      verificationGasLimit: estimate.verificationGasLimit,
      preVerificationGas: estimate.preVerificationGas,
      paymasterVerificationGasLimit: estimate.paymasterVerificationGasLimit ?? op.paymasterVerificationGasLimit,
    },
    Boolean(op.paymaster),
  );
}

/**
 * Thrown when gas limits that no operation can execute with would otherwise
 * be signed: a bundler estimate with a zero limit (observed 2026-10-09 on
 * ZeroDev's Arbitrum Sepolia endpoint: verificationGasLimit and
 * paymasterVerificationGasLimit 0x0 in bursts), or paymaster data that
 * would carry a zero paymasterVerificationGasLimit. Thrown before the
 * operation is signed, so the UserOperation was neither signed nor
 * submitted. `fields` are the raw limits that were refused (the last
 * attempt's when the estimate was retried); `attempts` is how many
 * estimates were asked for.
 */
export class ImpossibleGasEstimateError extends Error {
  readonly problems: string[];
  readonly fields: GasLimitFields;
  readonly attempts: number;
  readonly source: 'estimate' | 'paymaster' | 'operation';
  // No TypeScript parameter properties: Node's type stripping rejects them
  // in the app's check scripts.
  constructor(
    problems: string[],
    fields: GasLimitFields,
    options: { attempts?: number; source?: 'estimate' | 'paymaster' | 'operation' } = {},
  ) {
    const attempts = options.attempts ?? 1;
    const source = options.source ?? 'estimate';
    const what =
      source === 'estimate'
        ? attempts > 1
          ? `The bundler answered an impossible gas estimate on all ${attempts} attempts`
          : 'The bundler answered an impossible gas estimate'
        : source === 'paymaster'
          ? 'The paymaster data would carry an impossible gas limit'
          : 'The operation would carry an impossible gas limit';
    super(`${what} (${problems.join('; ')}). The operation was not signed or submitted.`);
    this.name = 'ImpossibleGasEstimateError';
    this.problems = problems;
    this.fields = fields;
    this.attempts = attempts;
    this.source = source;
  }
}

/** How often an impossible estimate is asked for again, and how long to wait between asks. */
export interface EstimateRetryPolicy {
  /** Total estimates asked for, including the first (at least 1). */
  attempts: number;
  /** Wait between two attempts, in milliseconds (none after the last). */
  delayMs: number;
}

/**
 * The default for SmartAccountClient and
 * BundlerClient.estimateUserOperationGasChecked: 4 attempts 2 s apart, so a
 * person waiting on a Review or Approve button waits at most about 6 s plus
 * four round trips before being told to try again. The testnet scripts use
 * 24 attempts 5 s apart because nobody is waiting on them. The bursts
 * observed on 2026-10-09 lasted tens of seconds, so this short retry rides
 * out a brief burst only; its main job is the refusal, not the recovery.
 */
export const DEFAULT_ESTIMATE_RETRIES: EstimateRetryPolicy = { attempts: 4, delayMs: 2_000 };

/** ERC-4337 bundler RPC client (eth_* userOperation namespace). */
export class BundlerClient {
  constructor(
    private transport: JsonRpcTransport,
    private entryPoint: string,
  ) {}

  async supportedEntryPoints(): Promise<string[]> {
    return (await this.transport('eth_supportedEntryPoints', [])) as string[];
  }

  async estimateUserOperationGas(op: UserOperation): Promise<GasEstimate> {
    const result = (await this.transport('eth_estimateUserOperationGas', [
      toRpcUserOperation(op),
      this.entryPoint,
    ])) as Record<string, string>;
    return {
      callGasLimit: BigInt(result.callGasLimit ?? '0x0'),
      verificationGasLimit: BigInt(result.verificationGasLimit ?? '0x0'),
      preVerificationGas: BigInt(result.preVerificationGas ?? '0x0'),
      ...(result.paymasterVerificationGasLimit !== undefined
        ? { paymasterVerificationGasLimit: BigInt(result.paymasterVerificationGasLimit) }
        : {}),
    };
  }

  /**
   * estimateUserOperationGas, refusing an answer with impossible limits
   * (gasEstimateProblems) and asking again up to `retries.attempts` times,
   * `retries.delayMs` apart. Throws ImpossibleGasEstimateError, carrying the
   * last answer, when every attempt was impossible. Errors from the bundler
   * itself (a revert, an HTTP failure) are thrown at once, not retried.
   */
  async estimateUserOperationGasChecked(
    op: UserOperation,
    retries: EstimateRetryPolicy = DEFAULT_ESTIMATE_RETRIES,
  ): Promise<GasEstimate> {
    const attempts = Math.max(1, Math.floor(retries.attempts));
    for (let attempt = 1; ; attempt++) {
      const estimate = await this.estimateUserOperationGas(op);
      const problems = gasEstimateProblems(estimate, op);
      if (problems.length === 0) return estimate;
      if (attempt >= attempts) {
        throw new ImpossibleGasEstimateError(
          problems,
          {
            ...estimate,
            ...(estimate.paymasterVerificationGasLimit === undefined && op.paymasterVerificationGasLimit !== undefined
              ? { paymasterVerificationGasLimit: op.paymasterVerificationGasLimit }
              : {}),
          },
          { attempts, source: 'estimate' },
        );
      }
      if (retries.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, retries.delayMs));
    }
  }

  /** Submits the signed operation; resolves to the userOpHash. */
  async sendUserOperation(op: UserOperation): Promise<string> {
    return (await this.transport('eth_sendUserOperation', [
      toRpcUserOperation(op),
      this.entryPoint,
    ])) as string;
  }

  async getUserOperationReceipt(userOpHash: string): Promise<unknown | null> {
    return this.transport('eth_getUserOperationReceipt', [userOpHash]);
  }
}

/**
 * Plain node RPC client: the calls an EOA send flow needs, and the typed
 * reads of a transaction's receipt, an address's code, a call's result and
 * the latest block number. Deliberately small: anything richer (logs,
 * tracing) is out of its scope.
 */
export class NodeClient {
  constructor(private transport: JsonRpcTransport) {}

  async getBalance(address: string): Promise<bigint> {
    return BigInt(
      (await this.transport('eth_getBalance', [address, 'latest'])) as string,
    );
  }

  /** Pending-inclusive nonce, so consecutive sends do not collide. */
  async getTransactionCount(address: string): Promise<bigint> {
    return BigInt(
      (await this.transport('eth_getTransactionCount', [address, 'pending'])) as string,
    );
  }

  async chainId(): Promise<bigint> {
    return BigInt((await this.transport('eth_chainId', [])) as string);
  }

  /**
   * Suggests EIP-1559 fees: the latest block's base fee doubled (headroom
   * for six consecutive full blocks) plus the node's suggested priority fee.
   */
  async suggestFees(): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    const block = (await this.transport('eth_getBlockByNumber', [
      'latest',
      false,
    ])) as { baseFeePerGas?: string };
    if (!block?.baseFeePerGas) {
      throw new Error('Node returned no baseFeePerGas; chain may not support EIP-1559');
    }
    const baseFee = BigInt(block.baseFeePerGas);
    const priority = BigInt(
      (await this.transport('eth_maxPriorityFeePerGas', [])) as string,
    );
    return { maxFeePerGas: baseFee * 2n + priority, maxPriorityFeePerGas: priority };
  }

  async estimateGas(tx: {
    from: string;
    to?: string;
    value?: bigint;
    data?: string;
  }): Promise<bigint> {
    const params: Record<string, string> = { from: tx.from };
    if (tx.to) params.to = tx.to;
    if (tx.value !== undefined) params.value = bigintToHex(tx.value);
    if (tx.data) params.data = tx.data;
    return BigInt((await this.transport('eth_estimateGas', [params])) as string);
  }

  /** Broadcasts raw signed bytes; resolves to the transaction hash. */
  async sendRawTransaction(rawHex: string): Promise<string> {
    return (await this.transport('eth_sendRawTransaction', [rawHex])) as string;
  }

  /**
   * eth_getTransactionByHash: the node's transaction object (pending in its
   * pool, or included), or null when the node does not know the hash. The
   * object is returned as the node sent it; callers read the fields they
   * need. An answer that is neither an object nor null throws. Like every
   * method other than a broadcast, the request has no time limit of its own;
   * a caller that needs one bounds it itself.
   */
  async getTransactionByHash(hash: string): Promise<Record<string, unknown> | null> {
    const result = await this.transport('eth_getTransactionByHash', [hash]);
    if (result === null) return null;
    if (typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('eth_getTransactionByHash answered with neither a transaction object nor null');
    }
    return result as Record<string, unknown>;
  }

  /**
   * eth_blockNumber: the number of the node's latest block. An answer that
   * is not a hex quantity throws.
   */
  async blockNumber(): Promise<bigint> {
    return quantityAnswer(await this.transport('eth_blockNumber', []), 'eth_blockNumber');
  }

  /**
   * eth_getCode: the code at `address` in `block` (the latest block by
   * default), as the node's hex string; "0x" when the address has no code.
   * An answer that is not a hex byte string (null included) throws, so a
   * caller is never told "no code" by an answer it could not read.
   */
  async getCode(address: string, block: BlockTag = 'latest'): Promise<string> {
    return bytesAnswer(await this.transport('eth_getCode', [address, blockParam(block)]), 'eth_getCode');
  }

  /**
   * eth_call: what the call `request` returns when run against `block` (the
   * latest block by default), as the node's hex string ("0x" when it returns
   * nothing). A revert is the transport's error, thrown unchanged (with
   * httpTransport, a JsonRpcRequestError whose jsonRpcError.data usually
   * holds the revert payload). An answer that is not a hex byte string
   * throws.
   */
  async call(request: CallRequest, block: BlockTag = 'latest'): Promise<string> {
    const params: Record<string, string> = { to: request.to };
    if (request.from !== undefined) params.from = request.from;
    if (request.data !== undefined) params.data = request.data;
    if (request.value !== undefined) params.value = bigintToHex(request.value);
    if (request.gas !== undefined) params.gas = bigintToHex(request.gas);
    return bytesAnswer(await this.transport('eth_call', [params, blockParam(block)]), 'eth_call');
  }

  /**
   * eth_getTransactionReceipt: the receipt of the transaction `hash`, or
   * null when the node has none for it, that is when it answers null, or
   * answers a receipt whose blockNumber is null (some nodes do that for a
   * transaction still waiting in their pool). Null does NOT prove that the
   * transaction is not included: some endpoints answer null for a
   * transaction they list in a block (eth_getTransactionByHash), so a caller
   * that must know asks that too.
   *
   * Every other answer must be a whole receipt or the read throws: an
   * object (not an array) whose transactionHash is `hash` (compared without
   * regard to case), with a 32-byte blockHash, a quantity blockNumber and
   * gasUsed, a status of 0x0 or 0x1 (a receipt from before Byzantium,
   * which carries a state root instead, is refused), and logs that are an
   * array of objects with a 20-byte address, 32-byte topics and hex data.
   * The node's object is kept as `raw` for the fields not typed here.
   */
  async getTransactionReceipt(hash: string): Promise<TransactionReceipt | null> {
    const answer = await this.transport('eth_getTransactionReceipt', [hash]);
    if (answer === null) return null;
    if (typeof answer !== 'object' || Array.isArray(answer)) {
      throw new Error('eth_getTransactionReceipt answered with neither a receipt object nor null');
    }
    const raw = answer as Record<string, unknown>;
    if (raw.blockNumber === null) return null;
    const malformed = (what: string) => new Error(`eth_getTransactionReceipt answered with a receipt whose ${what}`);
    if (typeof raw.transactionHash !== 'string' || raw.transactionHash.toLowerCase() !== hash.toLowerCase()) {
      throw malformed('transactionHash is not the hash asked for');
    }
    if (typeof raw.blockHash !== 'string' || !HASH32_RE.test(raw.blockHash)) {
      throw malformed('blockHash is not a 32-byte hex string');
    }
    if (typeof raw.blockNumber !== 'string' || !QUANTITY_RE.test(raw.blockNumber)) {
      throw malformed('blockNumber is not a hex quantity');
    }
    if (typeof raw.gasUsed !== 'string' || !QUANTITY_RE.test(raw.gasUsed)) {
      throw malformed('gasUsed is not a hex quantity');
    }
    const status = typeof raw.status === 'string' && QUANTITY_RE.test(raw.status) ? BigInt(raw.status) : null;
    if (status !== 0n && status !== 1n) {
      throw malformed('status is neither 0x0 nor 0x1');
    }
    if (!Array.isArray(raw.logs)) {
      throw malformed('logs are not a list');
    }
    const logs = raw.logs.map((entry: unknown): TransactionReceiptLog => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw malformed('logs hold something other than a log object');
      const log = entry as Record<string, unknown>;
      if (typeof log.address !== 'string' || !ADDRESS_RE.test(log.address)) throw malformed('logs hold an address that is not 20 bytes of hex');
      if (!Array.isArray(log.topics) || !log.topics.every((topic) => typeof topic === 'string' && HASH32_RE.test(topic))) {
        throw malformed('logs hold topics that are not 32-byte hex strings');
      }
      if (typeof log.data !== 'string' || !BYTES_RE.test(log.data)) throw malformed('logs hold data that is not a hex byte string');
      return { address: log.address, topics: [...(log.topics as string[])], data: log.data };
    });
    return {
      transactionHash: raw.transactionHash,
      blockHash: raw.blockHash,
      blockNumber: BigInt(raw.blockNumber),
      success: status === 1n,
      gasUsed: BigInt(raw.gasUsed),
      logs,
      raw,
    };
  }
}

/** A block named by its number or by one of the tags every node accepts. */
export type BlockTag = bigint | 'latest' | 'pending' | 'earliest' | 'safe' | 'finalized';

/** The call NodeClient.call runs; `data` is hex. */
export interface CallRequest {
  to: string;
  from?: string;
  data?: string;
  value?: bigint;
  gas?: bigint;
}

/** One log of a TransactionReceipt. */
export interface TransactionReceiptLog {
  address: string;
  topics: string[];
  data: string;
}

/** A transaction receipt as NodeClient.getTransactionReceipt reads it. */
export interface TransactionReceipt {
  transactionHash: string;
  blockHash: string;
  blockNumber: bigint;
  /** True for status 0x1, false for 0x0 (the transaction reverted, and is included all the same). */
  success: boolean;
  gasUsed: bigint;
  logs: TransactionReceiptLog[];
  /** The node's receipt object as it answered, for the fields not typed here. */
  raw: Record<string, unknown>;
}

const QUANTITY_RE = /^0x[0-9a-fA-F]+$/;
const BYTES_RE = /^0x(?:[0-9a-fA-F]{2})*$/;
const HASH32_RE = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function blockParam(block: BlockTag): string {
  return typeof block === 'bigint' ? bigintToHex(block) : block;
}

/** A node's answer that must be a hex quantity, as a bigint; anything else throws. */
function quantityAnswer(answer: unknown, method: string): bigint {
  if (typeof answer !== 'string' || !QUANTITY_RE.test(answer)) {
    throw new Error(`${method} answered with something other than a hex quantity`);
  }
  return BigInt(answer);
}

/** A node's answer that must be a hex byte string (an even number of digits after 0x); anything else throws. */
function bytesAnswer(answer: unknown, method: string): string {
  if (typeof answer !== 'string' || !BYTES_RE.test(answer)) {
    throw new Error(`${method} answered with something other than a hex byte string`);
  }
  return answer;
}

/**
 * ERC-7677 paymaster client. Sponsorship (or ERC-20 gas payment) context is
 * an opaque vendor-defined object passed through untouched, so switching
 * paymaster services is a URL + context change only.
 */
export interface PaymasterResult {
  paymaster: string;
  paymasterData: Uint8Array;
  paymasterVerificationGasLimit?: bigint;
  paymasterPostOpGasLimit?: bigint;
}

export class PaymasterClient {
  constructor(
    private transport: JsonRpcTransport,
    private entryPoint: string,
  ) {}

  async getPaymasterStubData(
    op: UserOperation,
    chainId: bigint,
    context: unknown = null,
  ): Promise<PaymasterResult> {
    return this.call('pm_getPaymasterStubData', op, chainId, context);
  }

  async getPaymasterData(
    op: UserOperation,
    chainId: bigint,
    context: unknown = null,
  ): Promise<PaymasterResult> {
    return this.call('pm_getPaymasterData', op, chainId, context);
  }

  private async call(
    method: string,
    op: UserOperation,
    chainId: bigint,
    context: unknown,
  ): Promise<PaymasterResult> {
    const result = (await this.transport(method, [
      toRpcUserOperation(op),
      this.entryPoint,
      bigintToHex(chainId),
      context,
    ])) as Record<string, string>;
    if (!result.paymaster || !result.paymasterData) {
      throw new Error(`${method} returned no paymaster data`);
    }
    return {
      paymaster: result.paymaster,
      paymasterData: toBytes(result.paymasterData),
      ...(result.paymasterVerificationGasLimit !== undefined
        ? { paymasterVerificationGasLimit: BigInt(result.paymasterVerificationGasLimit) }
        : {}),
      ...(result.paymasterPostOpGasLimit !== undefined
        ? { paymasterPostOpGasLimit: BigInt(result.paymasterPostOpGasLimit) }
        : {}),
    };
  }
}
