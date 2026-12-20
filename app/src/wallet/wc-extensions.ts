// Explicit .ts extensions: this module is imported by check scripts under
// Node's type stripping, which resolves relative specifiers literally.
import type { TrackedTokenRef, TypedDataInput } from './typed-data-summary.ts';

/**
 * Two extension points for the WalletConnect approval sheet that let an
 * optional module add information without touching what the wallet does:
 *
 *  1. Annotators for a wallet_sendCalls request (a batch of calls from the
 *     connected smart account). An annotator is shown the parsed calls and
 *     the connection and may return at most one line, either a plain
 *     statement or a warning. The sheet shows the line; nothing else reads
 *     it. An annotator cannot change the calls, the fee, the simulation, the
 *     risk checks or the buttons: it receives copies, and its line is only
 *     ever rendered as text.
 *
 *  2. Observers of what the user actually did on a connection: a typed-data
 *     request signed and handed back to the dApp, a batch of calls sent, a
 *     connection that ended. Observers are told after the fact and receive
 *     copies; they cannot change or stop anything.
 *
 * Neither extension point stores anything. With nothing registered, the
 * sheet and the request handling behave exactly as before: no line is
 * shown and no observer is called.
 *
 * A module that throws is treated as having nothing to say: an annotator
 * that throws adds no line, and an observer that throws does not stop the
 * other observers or the request it was told about.
 */

/** A connection as the extension points see it. */
export interface WcConnectionRef {
  /** The WalletConnect session topic (or the in-app browser's topic). */
  topic: string;
  /** The CAIP-2 chain the request was checked against on arrival, for example "eip155:11155111". */
  chain: string;
  /** The account the dApp sees: the smart account on a smart-account connection, otherwise the regular account. */
  account: string;
  /** The owner key's address on a smart-account connection; null on a regular-account connection. */
  owner: string | null;
}

/**
 * The connection of a queued request (wc-controller.ts WcQueueItem): its
 * topic, the chain it was checked against, the bound address and, on a
 * smart-account connection, the owner.
 */
export function connectionRefOf(item: {
  event: { topic: string };
  chain: string;
  address: string;
  smart: { owner: string } | null;
}): WcConnectionRef {
  return { topic: item.event.topic, chain: item.chain, account: item.address, owner: item.smart ? item.smart.owner : null };
}

/** One call of a batch, as walletconnect.ts parseSendCalls reads it. */
export interface WcCallRef {
  to: string;
  valueWei: bigint;
  data: Uint8Array;
}

export interface SendCallsAnnotationInput {
  /** The batch's calls, in order. A copy: changing it changes nothing. */
  calls: WcCallRef[];
  connection: WcConnectionRef;
  /** The current time, seconds since the epoch. */
  nowSec: number;
  /** The tracked tokens of the request's chain (for symbols and decimals). */
  trackedTokens: TrackedTokenRef[];
  /** The Hide amounts preference: an annotator masks any amount it shows when true. */
  hidden: boolean;
}

/** A plain statement, or a warning shown in the sheet's warning style. */
export type SendCallsAnnotationTone = 'statement' | 'warning';

export interface SendCallsAnnotation {
  tone: SendCallsAnnotationTone;
  text: string;
}

/** Returns one line for the sheet, or null for nothing. */
export type SendCallsAnnotator = (input: SendCallsAnnotationInput) => SendCallsAnnotation | null;

/** The longest line an annotator may return; a longer one is not shown. */
export const MAX_ANNOTATION_LENGTH = 1200;

/** Control characters and the characters that change text direction or are invisible. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;

/** A deep copy of plain data, including bigints and byte arrays. */
function copyPlain<T>(value: T): T {
  if (value instanceof Uint8Array) return value.slice() as T;
  if (Array.isArray(value)) return value.map((item) => copyPlain(item)) as T;
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = copyPlain(item);
    return out as T;
  }
  return value;
}

const annotators: SendCallsAnnotator[] = [];

/** Adds an annotator. Returns a function that removes it again. */
export function registerSendCallsAnnotator(annotator: SendCallsAnnotator): () => void {
  annotators.push(annotator);
  return () => {
    const at = annotators.indexOf(annotator);
    if (at >= 0) annotators.splice(at, 1);
  };
}

/** True when at least one annotator is registered (the sheet loads tracked tokens only then). */
export function hasSendCallsAnnotators(): boolean {
  return annotators.length > 0;
}

function checkedAnnotation(value: unknown): SendCallsAnnotation | null {
  if (typeof value !== 'object' || value === null) return null;
  const a = value as Record<string, unknown>;
  if (a.tone !== 'statement' && a.tone !== 'warning') return null;
  const text = a.text;
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_ANNOTATION_LENGTH) return null;
  if (UNSAFE_TEXT.test(text)) return null;
  return { tone: a.tone, text };
}

/**
 * The lines every annotator returns for one batch, in the order the
 * annotators were added: at most one line each. A line that is empty, too
 * long, contains control or direction-changing characters or has an
 * unknown tone is dropped, as is the answer of an annotator that throws.
 */
export function annotateSendCalls(input: SendCallsAnnotationInput): SendCallsAnnotation[] {
  const out: SendCallsAnnotation[] = [];
  for (const annotator of [...annotators]) {
    try {
      const line = checkedAnnotation(annotator(copyPlain(input)));
      if (line) out.push(line);
    } catch {
      // An annotator that throws adds nothing.
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// What happened on a connection
// ---------------------------------------------------------------------------

export type WcEvent =
  /**
   * The user approved an eth_signTypedData_v4 request, the wallet signed it
   * and the signature was handed back to the dApp. Not sent for a request
   * that was rejected, declined, or whose signing or reply failed.
   */
  | { kind: 'typed-data-signed'; connection: WcConnectionRef; typedData: TypedDataInput; nowSec: number }
  /**
   * The user approved a wallet_sendCalls batch and the wallet sent it (or its
   * outcome is open: the wallet cannot tell whether the network received it,
   * and the request is completed as if it had been).
   */
  | { kind: 'calls-sent'; connection: WcConnectionRef; calls: WcCallRef[]; nowSec: number }
  /** A connection is no longer among the active ones (disconnected from either side, or expired). */
  | { kind: 'connection-ended'; topic: string };

export type WcEventObserver = (event: WcEvent) => void;

const observers: WcEventObserver[] = [];

/** Adds an observer. Returns a function that removes it again. */
export function registerWcEventObserver(observer: WcEventObserver): () => void {
  observers.push(observer);
  return () => {
    const at = observers.indexOf(observer);
    if (at >= 0) observers.splice(at, 1);
  };
}

/** Tells every observer, each with its own copy. Never throws. */
export function notifyWcEvent(event: WcEvent): void {
  for (const observer of [...observers]) {
    try {
      observer(copyPlain(event));
    } catch {
      // An observer that throws changes nothing.
    }
  }
}
