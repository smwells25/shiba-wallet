// Broadcasts whose answer never came (phase 23 item 8), or came broken
// (the bounded-broadcast follow-ups: an HTTP 5xx or a dropped connection).
//
// The engine's httpTransport gives up on eth_sendRawTransaction and
// eth_sendUserOperation after BROADCAST_TIMEOUT_MS (chains-evm rpc.ts) and
// throws BroadcastTimeoutError. That does NOT mean the broadcast failed: the
// request may have reached the endpoint, which may have forwarded it. So the
// send paths record the transaction (or UserOperation) in the pending
// registry BEFORE the request leaves the device, keep that record when the
// answer never comes, and report the outcome as UNKNOWN — never "not sent".
// Activity's "Pending on this phone" then settles it (included, dropped or
// replaced). Since the follow-ups the same holds when the endpoint answered
// HTTP 5xx or the connection failed before a JSON-RPC answer was parsed
// (the engine's BroadcastUnansweredError): the node may have accepted the
// transaction before its answer was lost.
//
// An answer that IS an error (a parsed JSON-RPC error, an HTTP 4xx) is a
// refusal only when nothing shows that the endpoint holds the transaction
// (2026-12-20, slice p31-10). Before that slice every such answer was a
// definite refusal; but a node can answer with an error although it holds
// the very transaction ("already known" when the same signed transaction is
// already in its pool, for example after a provider forwarded the request
// twice; "nonce too low" when this transaction was included a moment ago),
// and a bundler can refuse a repeated eth_sendUserOperation although the
// first copy was accepted. Forgetting the record and releasing the spend
// then invites the user to send again and pay twice. So:
//  - a regular transaction (send.ts broadcastRecorded): "already known" is
//    an acceptance; any other error answer is followed by ONE lookup of the
//    device-computed hash on the same node (eth_getTransactionByHash,
//    bounded by BROADCAST_LOOKUP_TIMEOUT_MS): found = accepted, null = a
//    refusal as before, a failed lookup = a refusal as before, except after
//    "nonce too low", where the outcome is open (reason 'nonce-used');
//  - a smart-account operation (aa.ts submitWithPendingRecord): ONE lookup
//    at the bundler (eth_getUserOperationByHash, the same bound): found =
//    accepted; null or a failed lookup = a refusal as before (a bundler's
//    null proves nothing either way, and no bundler wording is relied on).
// A refusal rethrows the original error unchanged, so every existing
// translation still applies. Since slice p33-21a (2026-12-25) the EIP-7702
// set-code transaction and the guardian approveWithSig transaction follow the
// regular transaction's rules too (send.ts broadcastUnlisted), without a
// pending record, so they take the sentences for a transaction that is not
// listed. This module holds the error types, the
// sentences and the one bounded lookup (lookUpOnceAfterError); it imports
// only the engine and the pending registry's constants, so send.ts, aa.ts,
// sessions.ts and the describers can all use it without a cycle.

import { BROADCAST_TIMEOUT_MS, isBroadcastTimeoutError, isBroadcastUnansweredError } from '@shiba-wallet/chains-evm';
import { PENDING_POLL_MS } from './pending-transactions.ts';
import { t } from '../i18n/index.ts';

/** What was handed over: a regular transaction or a smart-account operation. */
export type BroadcastKind = 'tx' | 'userop';

/**
 * Why the outcome is open: no answer within BROADCAST_TIMEOUT_MS
 * ('timeout'), an HTTP 5xx answer ('server-error'), a connection that
 * failed before a JSON-RPC answer was parsed ('connection'), or (slice
 * p31-10, regular transactions only) a "nonce too low" answer after which
 * the lookup of the transaction by its hash failed ('nonce-used'): the nonce
 * may have been used by this very transaction.
 */
export type BroadcastOutcomeReason = 'timeout' | 'server-error' | 'connection' | 'nonce-used';

/**
 * How long the ONE lookup after an error answer may take (slice p31-10):
 * eth_getTransactionByHash at the node, eth_getUserOperationByHash at the
 * bundler. Five seconds is a JUDGEMENT, not a protocol value or a
 * measurement: the lookup is a single read of one hash, which a healthy
 * endpoint answers well within a second even over a slow mobile link, and
 * every ordinary refusal (insufficient funds, an underpriced fee) now waits
 * for it before the user sees it, so the bound must stay short. It is
 * deliberately separate from, and far below, BROADCAST_TIMEOUT_MS (60 s):
 * the lookup is not a broadcast. When it runs out, the lookup counts as
 * failed; the request itself is not aborted (the engine's reads take no
 * abort signal), its late answer is ignored.
 */
export const BROADCAST_LOOKUP_TIMEOUT_MS = 5_000;

/** What the one lookup after an error answer found (lookUpOnceAfterError). */
export type BroadcastLookup = { state: 'found' } | { state: 'absent' } | { state: 'failed'; detail: string };

/**
 * Asks `lookup` ONCE, bounded by `timeoutMs` (BROADCAST_LOOKUP_TIMEOUT_MS by
 * default), and says what it found: 'found' for an object `isFound`
 * accepts, 'absent' for null, and 'failed' for everything else (the request
 * threw, it ran out of time, or the answer was neither null nor an object
 * `isFound` accepts). Never throws.
 */
export async function lookUpOnceAfterError(
  lookup: () => Promise<unknown>,
  isFound: (answer: Record<string, unknown>) => boolean,
  timeoutMs: number = BROADCAST_LOOKUP_TIMEOUT_MS,
): Promise<BroadcastLookup> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<{ late: true }>((resolve) => {
    timer = setTimeout(() => resolve({ late: true }), timeoutMs);
  });
  let attempt: Promise<{ answer: unknown } | { error: unknown }>;
  try {
    attempt = lookup().then(
      (answer) => ({ answer }),
      (error) => ({ error }),
    );
  } catch (error) {
    attempt = Promise.resolve({ error });
  }
  let outcome: { answer: unknown } | { error: unknown } | { late: true };
  try {
    outcome = await Promise.race([attempt, deadline]);
  } finally {
    clearTimeout(timer);
  }
  if ('late' in outcome) return { state: 'failed', detail: `no answer within ${Math.round(timeoutMs / 1000)} seconds` };
  if ('error' in outcome) {
    const e = outcome.error;
    return { state: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
  const answer = outcome.answer;
  if (answer === null) return { state: 'absent' };
  if (typeof answer === 'object' && answer !== undefined && !Array.isArray(answer)) {
    let found = false;
    try {
      found = isFound(answer as Record<string, unknown>);
    } catch {
      found = false;
    }
    if (found) return { state: 'found' };
  }
  return { state: 'failed', detail: 'the answer could not be read as the item asked for' };
}

const WAIT_SECONDS = Math.round(BROADCAST_TIMEOUT_MS / 1000);
const POLL_SECONDS = Math.round(PENDING_POLL_MS / 1000);

export const BROADCAST_OUTCOME_UNKNOWN_TITLE = 'No answer from the network in time.';

/** A regular transaction, listed under Pending on this phone (the usual case). */
export const BROADCAST_TX_UNKNOWN_SENTENCE =
  `The network endpoint did not answer within ${WAIT_SECONDS} seconds, so this wallet does not know whether ` +
  'the transaction was sent. It is listed under Pending on this phone in Activity, which checks it every ' +
  `${POLL_SECONDS} seconds; do not send it again until that list says what happened.`;

/** A regular transaction whose pending record could not be written. */
export const BROADCAST_TX_UNKNOWN_UNLISTED_SENTENCE =
  `The network endpoint did not answer within ${WAIT_SECONDS} seconds, so this wallet does not know whether ` +
  'the transaction was sent, and it could not add it to Pending on this phone. Look the transaction up in a ' +
  'block explorer before sending anything again.';

/** A smart-account operation, listed under Pending on this phone. */
export const BROADCAST_USEROP_UNKNOWN_SENTENCE =
  `The bundler did not answer within ${WAIT_SECONDS} seconds, so this wallet does not know whether it ` +
  'received the operation. It is listed under Pending on this phone in Activity; tap Check status there, and ' +
  'do not send it again until that list says what happened.';

/** A smart-account operation whose pending record could not be written. */
export const BROADCAST_USEROP_UNKNOWN_UNLISTED_SENTENCE =
  `The bundler did not answer within ${WAIT_SECONDS} seconds, so this wallet does not know whether it ` +
  'received the operation, and it could not add it to Pending on this phone. Look the operation up in an ' +
  'ERC-4337 explorer before sending anything again.';

/** A broadcast that timed out on a path that keeps no pending record (the engine's bare error). */
export const BROADCAST_UNKNOWN_SENTENCE =
  `The network did not answer within ${WAIT_SECONDS} seconds, so this wallet does not know whether it was ` +
  'sent. Check this account in a block explorer before sending anything again.';

/**
 * The title when the answer arrived broken (an HTTP 5xx, a dropped
 * connection): "in time" would be wrong, the endpoint may have answered at
 * once.
 */
export const BROADCAST_OUTCOME_OPEN_TITLE = 'No usable answer from the network.';

/** A regular transaction whose answer was a server error or never arrived intact, listed under Pending on this phone. */
export const BROADCAST_TX_OPEN_SENTENCE =
  'The network endpoint answered with a server error, or the connection failed before its answer arrived, so ' +
  'this wallet does not know whether the transaction was sent: the endpoint may have accepted it. It is listed ' +
  `under Pending on this phone in Activity, which checks it every ${POLL_SECONDS} seconds; do not send it again ` +
  'until that list says what happened.';

/** The same, when its pending record could not be written. */
export const BROADCAST_TX_OPEN_UNLISTED_SENTENCE =
  'The network endpoint answered with a server error, or the connection failed before its answer arrived, so ' +
  'this wallet does not know whether the transaction was sent: the endpoint may have accepted it, and this wallet ' +
  'could not add it to Pending on this phone. Look the transaction up in a block explorer before sending anything ' +
  'again.';

/** A smart-account operation whose answer was a server error or never arrived intact, listed under Pending on this phone. */
export const BROADCAST_USEROP_OPEN_SENTENCE =
  'The bundler answered with a server error, or the connection failed before its answer arrived, so this wallet ' +
  'does not know whether it received the operation: it may have accepted it. It is listed under Pending on this ' +
  'phone in Activity; tap Check status there, and do not send it again until that list says what happened.';

/** The same, when its pending record could not be written. */
export const BROADCAST_USEROP_OPEN_UNLISTED_SENTENCE =
  'The bundler answered with a server error, or the connection failed before its answer arrived, so this wallet ' +
  'does not know whether it received the operation: it may have accepted it, and this wallet could not add it to ' +
  'Pending on this phone. Look the operation up in an ERC-4337 explorer before sending anything again.';

/** The engine's bare error (a path that keeps no pending record). */
export const BROADCAST_OPEN_SENTENCE =
  'The network answered with a server error, or the connection failed before its answer arrived, so this wallet ' +
  'does not know whether it was sent: it may have been accepted. Check this account in a block explorer before ' +
  'sending anything again.';

/**
 * Slice p31-10: the title when the endpoint answered "nonce too low" and
 * could not then be asked for the transaction by its hash. "No answer" and
 * "No usable answer" would both be wrong: it answered, but the answer does
 * not settle whether this transaction went through.
 */
export const BROADCAST_OUTCOME_NONCE_USED_TITLE = 'Not known whether the transaction was sent.';

/** The same case, a regular transaction listed under Pending on this phone. */
export const BROADCAST_TX_NONCE_USED_SENTENCE =
  'The network endpoint answered that this transaction\'s nonce is already used. That also happens when this very ' +
  'transaction was included moments ago, and asking the endpoint for the transaction by its hash failed, so this ' +
  'wallet does not know whether the transaction was sent. It is listed under Pending on this phone in Activity, ' +
  `which checks it every ${POLL_SECONDS} seconds; do not send it again until that list says what happened.`;

/** The same, when its pending record could not be written. */
export const BROADCAST_TX_NONCE_USED_UNLISTED_SENTENCE =
  'The network endpoint answered that this transaction\'s nonce is already used. That also happens when this very ' +
  'transaction was included moments ago, and asking the endpoint for the transaction by its hash failed, so this ' +
  'wallet does not know whether the transaction was sent, and it could not add it to Pending on this phone. Look ' +
  'the transaction up in a block explorer before sending anything again.';

export const BROADCAST_ALREADY_HANDED_OVER_TITLE = 'Already handed to the network once.';

/** The same quote approved again after its broadcast got no answer. */
export const BROADCAST_ALREADY_HANDED_OVER_SENTENCE =
  'This transaction was already handed to the network endpoint once and whether it was accepted is still ' +
  'unknown, so this wallet did not hand it over a second time. Check Pending on this phone in Activity; ' +
  'review a new send only if that list says it was dropped.';

/**
 * The same refusal for a transaction that no list on this phone holds (slice
 * p33-21a): the EIP-7702 set-code transaction and the guardian approveWithSig
 * transaction (send.ts broadcastUnlisted), which are not listed under Pending
 * on this phone, so the sentence above would point at a list that does not
 * show them.
 */
export const BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE =
  'This transaction was already handed to the network endpoint once and whether it was accepted is still ' +
  'unknown, so this wallet did not hand it over a second time. Look the transaction up in a block explorer ' +
  'before sending anything again.';

/**
 * A broadcast that got no answer in time, after the send path recorded it
 * (or tried to). `hash` is the transaction hash or userOpHash computed on the
 * device before the request left it; `recorded` says whether the pending
 * registry holds it. `technical` keeps the engine's message.
 */
export class BroadcastOutcomeUnknownError extends Error {
  readonly kind: BroadcastKind;
  readonly hash: string;
  readonly chain: string;
  readonly recorded: boolean;
  readonly technical: string;
  /** Why the outcome is open ('timeout' when not given, the original case). */
  readonly reason: BroadcastOutcomeReason;
  // No TS parameter properties: Node's strip-only type stripping rejects them.
  constructor(args: {
    kind: BroadcastKind;
    hash: string;
    chain: string;
    recorded: boolean;
    technical: string;
    reason?: BroadcastOutcomeReason;
  }) {
    const reason = args.reason ?? 'timeout';
    super(broadcastOutcomeSentence(args.kind, args.recorded, reason));
    this.name = 'BroadcastOutcomeUnknownError';
    this.kind = args.kind;
    this.hash = args.hash;
    this.chain = args.chain;
    this.recorded = args.recorded;
    this.technical = args.technical;
    this.reason = reason;
  }
}

/**
 * Refusal of a quote (or signed transaction) whose earlier broadcast has an
 * unknown outcome. `listed` is false only for a path that keeps no pending
 * record (slice p33-21a, send.ts broadcastUnlisted); it chooses the sentence.
 */
export class BroadcastAlreadyHandedOverError extends Error {
  readonly hash: string;
  readonly listed: boolean;
  constructor(hash: string, options: { listed?: boolean } = {}) {
    const listed = options.listed !== false;
    super(listed ? BROADCAST_ALREADY_HANDED_OVER_SENTENCE : BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE);
    this.name = 'BroadcastAlreadyHandedOverError';
    this.hash = hash;
    this.listed = listed;
  }
}

export function broadcastOutcomeSentence(
  kind: BroadcastKind,
  recorded: boolean,
  reason: BroadcastOutcomeReason = 'timeout',
): string {
  // 'nonce-used' is raised for regular transactions only (send.ts
  // broadcastRecorded); an operation given it would take the open sentences.
  if (reason === 'nonce-used' && kind === 'tx') {
    return recorded ? BROADCAST_TX_NONCE_USED_SENTENCE : BROADCAST_TX_NONCE_USED_UNLISTED_SENTENCE;
  }
  if (reason !== 'timeout') {
    if (kind === 'tx') return recorded ? BROADCAST_TX_OPEN_SENTENCE : BROADCAST_TX_OPEN_UNLISTED_SENTENCE;
    return recorded ? BROADCAST_USEROP_OPEN_SENTENCE : BROADCAST_USEROP_OPEN_UNLISTED_SENTENCE;
  }
  if (kind === 'tx') return recorded ? BROADCAST_TX_UNKNOWN_SENTENCE : BROADCAST_TX_UNKNOWN_UNLISTED_SENTENCE;
  return recorded ? BROADCAST_USEROP_UNKNOWN_SENTENCE : BROADCAST_USEROP_UNKNOWN_UNLISTED_SENTENCE;
}

function nameOf(error: unknown): string | null {
  if (error === null || typeof error !== 'object') return null;
  const name = (error as { name?: unknown }).name;
  return typeof name === 'string' ? name : null;
}

/**
 * True for a broadcast whose outcome is unknown: the app's wrapper, the
 * engine's bare timeout, or the engine's broken answer (an HTTP 5xx, a
 * connection that failed before a JSON-RPC answer was parsed).
 */
export function isBroadcastOutcomeUnknown(error: unknown): boolean {
  return nameOf(error) === 'BroadcastOutcomeUnknownError' || isBroadcastTimeoutError(error) || isBroadcastUnansweredError(error);
}

/** Why a broadcast's outcome is open (isBroadcastOutcomeUnknown); null for any other error. */
export function broadcastOutcomeReasonOf(error: unknown): BroadcastOutcomeReason | null {
  if (nameOf(error) === 'BroadcastOutcomeUnknownError') {
    const reason = (error as { reason?: unknown }).reason;
    return reason === 'server-error' || reason === 'connection' || reason === 'nonce-used' ? reason : 'timeout';
  }
  if (isBroadcastTimeoutError(error)) return 'timeout';
  if (isBroadcastUnansweredError(error)) {
    return (error as { reason?: unknown }).reason === 'server-error' ? 'server-error' : 'connection';
  }
  return null;
}

/** True for the refusal of a quote whose earlier broadcast has an unknown outcome. */
export function isBroadcastAlreadyHandedOver(error: unknown): boolean {
  return nameOf(error) === 'BroadcastAlreadyHandedOverError';
}

/**
 * The title and sentence for an unknown outcome or for the second-attempt
 * refusal; null for every other error. Used first by describeSendError,
 * describeAaError and the recurring-payment and recurring-swap describers.
 */
export function describeBroadcastOutcome(error: unknown): { title: string; detail: string; technical?: string } | null {
  // The title and the sentence through the string table (phase 23 item 8):
  // in English exactly the constants above (scripts/check-i18n.mjs); the
  // technical line (the hash and the engine's own message) stays as written.
  if (isBroadcastAlreadyHandedOver(error)) {
    // Slice p33-21a: a transaction that no list on this phone holds gets the sentence that does not name one.
    const unlisted = (error as { listed?: unknown }).listed === false;
    return { title: t('broadcast.handedOver.title'), detail: unlisted ? t('broadcast.handedOverUnlisted') : t('broadcast.handedOver') };
  }
  if (nameOf(error) === 'BroadcastOutcomeUnknownError') {
    const e = error as BroadcastOutcomeUnknownError;
    const reason = broadcastOutcomeReasonOf(e) ?? 'timeout';
    const label = e.kind === 'tx' ? 'Transaction hash' : 'UserOperation hash';
    const technical = `${label}: ${e.hash}. ${e.technical}`;
    return {
      title: outcomeTitle(e.kind, reason),
      detail: t('broadcast.detail', { sentence: localizedOutcomeSentence(e.kind, e.recorded, reason), technical }),
      technical,
    };
  }
  if (isBroadcastTimeoutError(error)) {
    const technical = (error as Error).message;
    return {
      title: t('broadcast.unknown.title'),
      detail: t('broadcast.detail', { sentence: t('broadcast.unknown', { seconds: WAIT_SECONDS }), technical }),
      technical,
    };
  }
  if (isBroadcastUnansweredError(error)) {
    const technical = (error as Error).message;
    return {
      title: t('broadcast.open.title'),
      detail: t('broadcast.detail', { sentence: t('broadcast.open'), technical }),
      technical,
    };
  }
  return null;
}

/** The title for an open outcome: "in time" only for the timeout; its own for a regular transaction's 'nonce-used'. */
function outcomeTitle(kind: BroadcastKind, reason: BroadcastOutcomeReason): string {
  if (reason === 'nonce-used' && kind === 'tx') return t('broadcast.nonceUsed.title');
  return reason === 'timeout' ? t('broadcast.unknown.title') : t('broadcast.open.title');
}

/** broadcastOutcomeSentence in the chosen language (the same English). */
function localizedOutcomeSentence(kind: BroadcastKind, recorded: boolean, reason: BroadcastOutcomeReason): string {
  if (reason === 'nonce-used' && kind === 'tx') {
    return recorded ? t('broadcast.tx.nonceUsed', { poll: POLL_SECONDS }) : t('broadcast.tx.nonceUsedUnlisted');
  }
  if (reason !== 'timeout') {
    if (kind === 'tx') return recorded ? t('broadcast.tx.open', { poll: POLL_SECONDS }) : t('broadcast.tx.openUnlisted');
    return recorded ? t('broadcast.userop.open') : t('broadcast.userop.openUnlisted');
  }
  if (kind === 'tx') {
    return recorded
      ? t('broadcast.tx.unknown', { seconds: WAIT_SECONDS, poll: POLL_SECONDS })
      : t('broadcast.tx.unknownUnlisted', { seconds: WAIT_SECONDS });
  }
  return recorded ? t('broadcast.userop.unknown', { seconds: WAIT_SECONDS }) : t('broadcast.userop.unknownUnlisted', { seconds: WAIT_SECONDS });
}
