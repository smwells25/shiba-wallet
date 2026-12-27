/**
 * The submission funnel of the smart-account module (./aa.ts), the guard
 * that refuses an operation while an earlier operation of this phone still
 * holds its lane, and the planning of parallel sends:
 *  - submitWithPendingRecord, which hands a signed operation to the bundler
 *    after its pending record is written (sendAa in ./aa.ts and the
 *    session-key, guardian-recovery, passkey and cold-signing submissions
 *    call it), with the before-broadcast recorders it calls, the channel that
 *    reports an accepted operation, and the memory of the operations whose
 *    gas limits came from the pre-checked estimate. It requires a lane
 *    decision (AaLaneDecision), which only the lane guard makes, so no
 *    submission can reach the bundler without the guard having run for it;
 *  - the lane guard (checkAaLaneFree, assertAaLaneFree) and the reads it makes
 *    of this phone's pending records, of the EntryPoint and of the bundler;
 *  - planAaQuoteLanes, which places a quote on a lane of its account, and the
 *    refusals and signing guards that hold a quote to the place it was given.
 *
 * ./aa.ts exports every exported name of this module again, and the app's
 * modules import them from there. This module loads no other module of the
 * smart-account family at run time: it takes only types from it (whole
 * `import type` statements, which Node's type stripping and the bundle's
 * transform both erase), so it loads on its own and there is no import cycle
 * at run time. Its module-level state (the before-broadcast recorders, the
 * operation-sent listeners and the stand-in memory) exists once; the other
 * modules of the family reach it only through the functions of this module.
 */

// Explicit .ts extensions: this module is loaded by the check scripts under
// Node's type stripping, which resolves relative specifiers literally.
import type { DerivedAccount } from '@shiba-wallet/core';
import { ENTRYPOINT_V07, encodeFunctionCall, type JsonRpcTransport, type UserOperation } from '@shiba-wallet/chains-evm';
import { eip155Caip2 } from '../config/readiness.ts';
import {
  BroadcastOutcomeUnknownError,
  broadcastOutcomeReasonOf,
  isBroadcastOutcomeUnknown,
  lookUpOnceAfterError,
} from './broadcast-outcome.ts';
// A leaf module (no imports): the before-broadcast spending count.
import {
  countSpendBeforeBroadcast,
  releaseSpendAfterRefusal,
  spendAccepted,
  type BroadcastSpend,
  type BroadcastSpendStates,
} from './broadcast-spend.ts';
import { t } from '../i18n/index.ts';
// The pure lane rules.
import {
  MAX_WAITING_PER_ACCOUNT,
  NO_RESERVATION,
  ROOT_LANE_KEY,
  allocateRootLane,
  followRootLane,
  laneKeyOfNonce,
  laneRecordState,
  laneVerdict,
  nextLaneRead,
  recordIsOnLane,
  recordLaneNonce,
  revocationMustFollow,
  rootLaneClass,
  sequenceOfNonce,
  stateOccupiesLane,
  sumReservations,
  type LaneAllocation,
  type LaneId,
  type LaneReads,
  type LaneRecordState,
  type LaneReservation,
  type LaneVerdict,
  type RootLaneClass,
} from './lanes.ts';
import type { PendingUserOpRecord } from './pending-transactions.ts';
// Types only, so that loading this module never loads ./aa-client.ts.
import type { AaClientBundle, AaSendQuote } from './aa-client.ts';

// ---------------------------------------------------------------------------
// eth_call, shared with the factory verification in ./aa-config.ts
// ---------------------------------------------------------------------------

async function ethCall(node: JsonRpcTransport, to: string, data: Uint8Array): Promise<unknown> {
  return node('eth_call', [
    { to, data: '0x' + [...data].map((b) => b.toString(16).padStart(2, '0')).join('') },
    'latest',
  ]);
}

// ---------------------------------------------------------------------------
// The submission funnel: submitWithPendingRecord and what it records
// ---------------------------------------------------------------------------

/**
 * Where a smart-account operation was submitted from (phase 20 item 3): the
 * pending-operation registry (./pending-transactions.ts) records every
 * operation the bundler accepted, so Activity can show its status and "Check
 * status" whichever screen sent it, and say where to try again when the
 * bundler dropped it ("Send again" exists only for 'send').
 *  - 'send': the Send screen; 'swap': Swap; 'staking': Staking;
 *  - 'session-setup': a session key installed or revoked by the OWNER key
 *    (Sessions, subscriptions, recurring payments and swaps, and an
 *    ERC-7715 grant requested by a dApp is 'walletconnect' / 'browser');
 *  - 'session-op' / 'recurring-payment' / 'dca-swap': an operation signed by
 *    a session key held on this phone (sessions.ts sendSessionCalls);
 *  - 'walletconnect' / 'browser': a connected app's request, over
 *    WalletConnect or from the in-app browser;
 *  - 'multisig': a multi-signature account's operation this phone submitted;
 *  - 'bridge': a transfer sent from the Bridge screen (wallet/bridge.ts);
 *  - 'cold-aa': a watched owner's smart-account operation signed by an
 *    off-line signer (phase 23 item 5, wallet/cold-aa.ts);
 *  - 'handle': a step of a wallet handle (an ENS name) sent from the
 *    Wallet handle (ENS) screen by a smart account (phase 23 item 6,
 *    wallet/handle.ts; the kind added after pass p23-handle);
 *  - 'lending': a supply or withdrawal sent from the Lend screen by a smart
 *    account (phase 26 item 2, wallet/lending.ts);
 *  - 'other': every other sendAa caller (guardians, passkeys, owner change,
 *    inheritance), which passes no kind.
 */
export type AaOperationKind =
  | 'send'
  | 'swap'
  | 'staking'
  | 'session-setup'
  | 'session-op'
  | 'recurring-payment'
  | 'dca-swap'
  | 'walletconnect'
  | 'browser'
  | 'multisig'
  | 'bridge'
  | 'cold-aa'
  | 'handle'
  | 'lending'
  | 'other';

/** What the Send screen's "Send again" can pre-fill (public data only; see pending-transactions.ts). */
export interface AaOperationResend {
  recipient: string;
  /** Decimal base units. */
  amount: string;
  decimals: number;
  symbol: string;
  /** CAIP-19 id of a tracked token; null for the network's coin. */
  tokenId: string | null;
}

/** sendAa's optional fourth argument: where the operation comes from. */
export interface AaSendMeta {
  kind: AaOperationKind;
  /** Only the Send screen passes a pre-fill; everything else null. */
  resend?: AaOperationResend | null;
}

/**
 * One operation the bundler accepted, from ANY submission path of this
 * wallet: sendAa (Send, Swap, Staking, Sessions' installs and revokes,
 * WalletConnect and the in-app browser, multisig submits, guardians,
 * passkeys) and sessions.ts sendSessionCalls (operations signed by a
 * session key on this phone). Public data only: no key, no signer object,
 * no bundler URL (the URL can carry a project id). `bundler` is the
 * transport the operation went through, for listeners that read its status
 * at once; it is never stored.
 *
 * Unlike AaSentEvent (sendAa only, carrying the quote, which the spending
 * recorder counts), this event carries no amounts, so firing it from the
 * session-key path cannot count a payment twice.
 */
export interface AaOperationSentEvent {
  /** CAIP-2 id of the operation's network. */
  chain: string;
  userOpHash: string;
  /** The smart account (or upgraded EOA) that runs the operation. */
  sender: string;
  /** The account of this wallet the operation belongs to: the owner EOA, a session's owner, a multisig's local signer. */
  owner: string;
  bundler: JsonRpcTransport;
  /** Unix milliseconds when the bundler accepted it. */
  sentAt: number;
  kind: AaOperationKind;
  resend: AaOperationResend | null;
  /**
   * Present, and then always 'pre-checked', only when the operation's gas
   * limits came from the estimate checked before the device prompt because
   * the bundler's send-time estimate was impossible (pass p28-emu2; the
   * engine's GasEstimateSource). Absent for every other operation. The
   * pending registry keeps it with the record (pending-transactions.ts), so
   * Activity's pending card can say so.
   */
  gasEstimate?: 'pre-checked';
  /**
   * Slice p29-G: the full EntryPoint nonce of the signed operation (its lane
   * in the upper 192 bits, its sequence in the lower 64), set by
   * submitWithPendingRecord from the operation the engine's beforeSend hook
   * receives. The pending registry stores it with the record
   * (pending-transactions.ts), so ./lanes.ts can tell whether the operation
   * still holds its place. Absent on the acceptance events the callers fire
   * (the registry keeps the one the before-broadcast record stored).
   */
  nonce?: bigint;
  /**
   * Slice p29-H: what the operation sets aside while it waits (its coin
   * amount plus its displayed worst-case fee, and the tokens it spends; see
   * aaQuoteReservation). The pending registry stores it with the record, and
   * the next quote of the same account subtracts it from the balance until
   * the record is included, its place used, or dropped (./lanes.ts
   * sumReservations). Absent when the operation sets nothing aside or its
   * path does not say (an old record reserves nothing).
   */
  reserve?: { native: bigint; tokens: readonly { contract: string; amount: bigint }[] };
}

export type AaOperationSentListener = (event: AaOperationSentEvent) => void | Promise<unknown>;

const operationSentListeners = new Set<AaOperationSentListener>();

/**
 * Subscribes to every smart-account operation the bundler accepted (see
 * AaOperationSentEvent). WalletContext registers the pending-operation
 * recorder once (pending-transactions.ts pendingUserOpRecorder). Returns the
 * unsubscribe function.
 */
export function addAaOperationSentListener(listener: AaOperationSentListener): () => void {
  operationSentListeners.add(listener);
  return () => {
    operationSentListeners.delete(listener);
  };
}

/**
 * Best-effort fan-out of an accepted operation: a failing listener never
 * affects the operation, which the bundler already holds. Called by sendAa
 * and sessions.ts sendSessionCalls, exactly once per accepted operation and
 * never for a refused one (it runs only after eth_sendUserOperation
 * returned a hash).
 */
export function notifyAaOperationSent(event: AaOperationSentEvent): void {
  for (const listener of [...operationSentListeners]) {
    try {
      const result = listener(event);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      // Bookkeeping only.
    }
  }
}

/**
 * The operation an AaOperationSentEvent describes, minus what is only known
 * at the moment it is handed to the bundler (the userOpHash and the time).
 */
export type AaOperationBase = Omit<AaOperationSentEvent, 'userOpHash' | 'sentAt'>;

/** What a before-broadcast record found ('created' / 'existed' / 'failed'; pending-transactions.ts). */
export type AaBroadcastRecordState = 'created' | 'existed' | 'failed';

/**
 * Records an operation BEFORE it is handed to the bundler and removes that
 * record again when the bundler refuses it (phase 23 item 8). WalletContext
 * registers the pending registry's (pending-transactions.ts
 * pendingUserOpBroadcastRecorder). Separate from the operation-sent channel,
 * whose listeners keep their meaning: "the bundler accepted it".
 */
export interface AaBroadcastRecorder {
  record(event: AaOperationSentEvent): Promise<AaBroadcastRecordState>;
  forget(event: AaOperationSentEvent): Promise<void>;
  /**
   * The bundler returned this operation's receipt to the app (it is
   * included): the record may go (settleAaOperationIncluded). Optional, so a
   * recorder that keeps nothing pending need not implement it.
   */
  settle?(key: { chain: string; userOpHash: string }): Promise<void>;
  /**
   * Slice p29-G: the smart-account operations this recorder still lists as
   * pending on this phone, for the "an earlier operation is still waiting"
   * guard (checkAaLaneFree). Optional: a recorder that keeps nothing pending
   * need not implement it, and then the guard knows of no earlier operation.
   */
  pending?(): Promise<readonly PendingUserOpRecord[]>;
}

const broadcastRecorders = new Set<AaBroadcastRecorder>();

/** One recorder and what its before-broadcast record found. */
type RecorderState = [AaBroadcastRecorder, AaBroadcastRecordState];

/** Registers a before-broadcast recorder. Returns the unsubscribe function. */
export function addAaBroadcastRecorder(recorder: AaBroadcastRecorder): () => void {
  broadcastRecorders.add(recorder);
  return () => {
    broadcastRecorders.delete(recorder);
  };
}

/**
 * Tells every registered recorder that the bundler has returned the receipt
 * of this operation to the app, so its "Pending on this phone" record can go
 * (pass p28-emu5 finding 6). Until this existed a record was settled only by
 * Activity: its re-read (on focus and every PENDING_POLL_MS while Activity is
 * shown on that network and account, PENDING_USEROP_CHECKS_PER_REFRESH
 * operations per re-read) or the card's "Check status". An operation whose
 * own screen had already read the receipt (the Lend screen's "Supplied …"
 * line comes from it) therefore stayed listed until Activity was opened on
 * that network and got to it. The evidence is a receipt from
 * eth_getUserOperationReceipt, which those two accept too
 * (pending-transactions.ts checkUserOperation, which also settles an
 * operation whose lookup by hash names the block that included it), so
 * nothing is called settled without having been read.
 * Bookkeeping only: a recorder's error is ignored.
 */
export async function settleAaOperationIncluded(chain: string, userOpHash: string): Promise<void> {
  for (const recorder of [...broadcastRecorders]) {
    if (!recorder.settle) continue;
    try {
      await recorder.settle({ chain, userOpHash });
    } catch {
      // Bookkeeping only.
    }
  }
}

/** How many accepted operations that used the stand-in are remembered in memory (judgement: far more than one screen shows). */
const GAS_STAND_IN_MEMORY = 64;
/** Lower-case userOpHashes of accepted operations whose gas limits came from the pre-checked estimate, oldest first. */
const gasStandInHashes = new Set<string>();

/**
 * Records that the accepted operation `userOpHash` used the pre-checked
 * estimate (submitWithPendingRecord calls it). Memory only, at most
 * GAS_STAND_IN_MEMORY entries: the result screens read it right after the
 * send (aaGasStandInUsed); the lasting copy is the pending record's
 * `gasEstimate`.
 */
function rememberGasStandIn(userOpHash: string): void {
  const key = userOpHash.toLowerCase();
  gasStandInHashes.delete(key);
  gasStandInHashes.add(key);
  while (gasStandInHashes.size > GAS_STAND_IN_MEMORY) {
    const oldest = gasStandInHashes.values().next().value;
    if (oldest === undefined) break;
    gasStandInHashes.delete(oldest);
  }
}

/**
 * True when the operation this phone sent as `userOpHash` (since the app
 * started) had its gas limits from the pre-checked estimate, the stand-in
 * for an impossible send-time estimate (pass p28-emu2). The result screens
 * show AA_GAS_STAND_IN_SENTENCE then, and only then. Exported for the
 * screens and scripts/check-aa.mjs.
 */
export function aaGasStandInUsed(userOpHash: string | null | undefined): boolean {
  return typeof userOpHash === 'string' && gasStandInHashes.has(userOpHash.toLowerCase());
}

/**
 * How submitWithPendingRecord's operation was accepted:
 *  - 'answer': the bundler accepted it; `result` is the submission's own
 *    result (the engine's, with the bundler's userOpHash);
 *  - 'found-after-error': the bundler answered with an error, and its lookup
 *    by the device's userOpHash then found the operation. Only that hash and
 *    the signed operation the beforeSend hook received are known; there is
 *    no submission result.
 */
export type AaSubmission<T> =
  | { accepted: 'answer'; result: T }
  | { accepted: 'found-after-error'; userOpHash: string; userOp: UserOperation };

/**
 * The lane guard's answer for one operation (assertAaLaneFree), which
 * submitWithPendingRecord requires. Only assertAaLaneFree makes one, after it
 * found the lane free, and the funnel accepts each one once, so every
 * submission is preceded by its own run of the guard. Each caller runs the
 * guard at its own place in its order of checks (before the quote is claimed,
 * so a refused quote stays usable), and hands the answer to the funnel; the
 * screens with a device prompt run the guard before the prompt as well
 * (checkAaQuoteBeforeApproval, for a quote whose lane was registered).
 *
 * `chain`, `sender` and `key` are the lane the guard was asked about.
 * `droppedOnLane` is what the guard read on the way, given to every caller as
 * data: this phone's operations on that lane in state 'dropped' (most likely
 * dropped, yet still includable until another operation takes their place),
 * each with its full nonce, oldest first. An operation signed for one of
 * those nonces takes that operation's place in the account's order
 * (droppedPlaceTaken names which). Only the Send screen and the revocation
 * confirm say so to the user, from the reads made for their quote
 * (aaQuoteDroppedNotice); nothing shows this field.
 */
export interface AaLaneDecision {
  readonly chain: string;
  readonly sender: string;
  readonly key: bigint;
  readonly droppedOnLane: readonly DroppedOnLane[];
}

/** The decisions assertAaLaneFree made that no submission has used yet. */
const laneDecisions = new WeakSet<AaLaneDecision>();

/**
 * Runs one smart-account submission with the pending record written BEFORE
 * eth_sendUserOperation (phase 23 item 8). `submit` receives the engine's
 * beforeSend hook (SmartAccountClient.sendCalls / submitPreparedUserOperation),
 * which the client calls with the signed operation and its userOpHash
 * (computed on the device) right before the request; every registered
 * recorder is awaited there, so the record exists before the request leaves
 * the device. Afterwards:
 *
 *  - accepted: the result is returned; the caller fires
 *    notifyAaOperationSent as before (the registry merges it into the record);
 *  - no answer in time (the engine's BroadcastTimeoutError): the record
 *    stays and BroadcastOutcomeUnknownError reports the outcome as unknown
 *    (never "not sent"); the quote was claimed before (claimQuoteForSubmission),
 *    so the same quote cannot go out again;
 *  - an HTTP 5xx or a connection that failed before an answer was parsed
 *    (the engine's BroadcastUnansweredError): handled as the timeout;
 *  - any other failure after the hook ran (the bundler answered with an
 *    error, an HTTP 4xx): since 2026-12-20 (slice p31-10) the bundler is
 *    first asked ONCE for the operation by the device's userOpHash
 *    (eth_getUserOperationByHash through the operation's own bundler
 *    transport, bounded by BROADCAST_LOOKUP_TIMEOUT_MS), because a bundler
 *    can refuse a repeated eth_sendUserOperation although the first copy was
 *    accepted. Found (any object, as the pending card's Check status reads
 *    it, pending-transactions.ts checkUserOperation): the operation counts as
 *    accepted; the records stay, the spend is re-keyed as for an acceptance,
 *    and the answer is `{ accepted: 'found-after-error', userOpHash, userOp }`
 *    (the device's hash and the signed operation the hook received). There
 *    is no submission result on this path, so nothing the engine's result
 *    would carry (such as `gasEstimateSource`, which estimate the gas limits
 *    came from) is known, and the type makes every caller say what it uses
 *    in its place.
 *    Null, or a lookup that failed or ran out of time: a refusal as before,
 *    because a bundler's null proves nothing either way (ERC-7769 lets it
 *    answer null for an operation still in its mempool) and no bundler
 *    wording is relied on; the records THIS attempt created are removed, the
 *    spend this attempt counted is released, and the error is rethrown
 *    unchanged;
 *  - a failure before the hook (estimate, fee checks, signing): nothing was
 *    recorded, nothing to undo.
 *
 * An accepted operation is answered `{ accepted: 'answer', result }` with
 * `submit`'s own result.
 *
 * Recording is best effort: a recorder that fails or throws counts as
 * 'failed' and never stops the submission.
 *
 * `spend`, when given, is what the operation counts against the app's
 * spending limits (./broadcast-spend.ts): counted in the same hook, under the
 * device's userOpHash, right after the pending record; released after a
 * definite refusal (only what this attempt counted); kept when the outcome
 * is unknown (no answer in time, an HTTP 5xx, a dropped connection); on
 * acceptance re-keyed to the bundler's userOpHash when it differs, so the
 * acceptance recorders (sendAa's sent listener, the screens'
 * recordAcceptedSpend) find it and add nothing.
 *
 * Pass p28-emu2: when the accepted result carries the engine's
 * `gasEstimateSource` and it is 'pre-checked', the accepted userOpHash is
 * remembered (aaGasStandInUsed), so the screen that shows the result can say
 * so. Nothing else about the submission depends on it.
 *
 * `lane` is the lane guard's answer for this operation (AaLaneDecision, made
 * by assertAaLaneFree and not used before). Anything else (none, a copy, an
 * answer already used) is refused before anything else happens, with the
 * sentence of an operation that is not for its reviewed place
 * ('aa.lanes.wrongPlace'): nothing is recorded, counted or handed over.
 */
export async function submitWithPendingRecord<T>(
  base: AaOperationBase,
  lane: AaLaneDecision,
  submit: (beforeSend: (op: UserOperation, userOpHash: string) => Promise<void>) => Promise<T>,
  spend: BroadcastSpend | null = null,
): Promise<AaSubmission<T>> {
  if (!laneDecisions.delete(lane)) throw new Error(t('aa.lanes.wrongPlace'));
  let announced: {
    event: AaOperationSentEvent;
    op: UserOperation;
    states: RecorderState[];
    spendStates: BroadcastSpendStates;
  } | null = null;
  const beforeSend = async (op: UserOperation, userOpHash: string): Promise<void> => {
    // Slice p29-G: the nonce the operation was signed for, from the signed
    // operation itself (the engine's BeforeSendHook passes the complete
    // UserOperation, whose `nonce` is a bigint), so the record knows its lane.
    const nonce = (op as { nonce?: unknown } | null)?.nonce;
    const event: AaOperationSentEvent = {
      ...base,
      userOpHash,
      sentAt: Date.now(),
      ...(typeof nonce === 'bigint' ? { nonce } : {}),
    };
    const states: RecorderState[] = [];
    for (const recorder of [...broadcastRecorders]) {
      let state: AaBroadcastRecordState;
      try {
        state = await recorder.record(event);
      } catch {
        state = 'failed';
      }
      states.push([recorder, state]);
    }
    const spendStates = await countSpendBeforeBroadcast(spend, userOpHash);
    announced = { event, op, states, spendStates };
  };
  let result: T;
  try {
    result = await submit(beforeSend);
  } catch (error) {
    const done = announced as { event: AaOperationSentEvent; op: UserOperation; states: RecorderState[]; spendStates: BroadcastSpendStates } | null;
    if (done) {
      if (isBroadcastOutcomeUnknown(error)) {
        // The spend stays counted: the operation may have gone through.
        throw new BroadcastOutcomeUnknownError({
          kind: 'userop',
          hash: done.event.userOpHash,
          chain: done.event.chain,
          recorded: done.states.some(([, state]) => state !== 'failed'),
          technical: error instanceof Error ? error.message : String(error),
          reason: broadcastOutcomeReasonOf(error) ?? 'timeout',
        });
      }
      // Slice p31-10: an error answer, but perhaps for an operation the bundler holds.
      const bundler = done.event.bundler;
      const lookup =
        typeof bundler === 'function'
          ? await lookUpOnceAfterError(() => bundler('eth_getUserOperationByHash', [done.event.userOpHash]), () => true)
          : { state: 'failed' as const, detail: 'no bundler transport' };
      if (lookup.state === 'found') {
        // Accepted: the records stay, the spend is the accepted operation's.
        await spendAccepted(spend, done.event.userOpHash, done.event.userOpHash, done.spendStates);
        return { accepted: 'found-after-error', userOpHash: done.event.userOpHash, userOp: done.op };
      }
      await releaseSpendAfterRefusal(spend, done.event.userOpHash, done.spendStates);
      for (const [recorder, state] of done.states) {
        if (state !== 'created') continue;
        try {
          await recorder.forget(done.event);
        } catch {
          // Bookkeeping only.
        }
      }
    }
    throw error;
  }
  const done = announced as { event: AaOperationSentEvent; op: UserOperation; states: RecorderState[]; spendStates: BroadcastSpendStates } | null;
  const returned = (result as { userOpHash?: unknown } | null)?.userOpHash;
  if (done) {
    await spendAccepted(spend, done.event.userOpHash, typeof returned === 'string' ? returned : done.event.userOpHash, done.spendStates);
  }
  if ((result as { gasEstimateSource?: unknown } | null)?.gasEstimateSource === 'pre-checked' && typeof returned === 'string') {
    rememberGasStandIn(returned);
  }
  return { accepted: 'answer', result };
}

// ---------------------------------------------------------------------------
// An earlier operation is still waiting: the lane guard
// ---------------------------------------------------------------------------

/**
 * One lane of one account as the guard reads it (./lanes.ts LaneId), with
 * the node its EntryPoint sequence is read from and the bundler asked about
 * this phone's earlier operations.
 */
export interface AaLaneContext extends LaneId {
  node: JsonRpcTransport;
  bundler: JsonRpcTransport;
}

/** EntryPoint v0.7 NonceManager.getNonce(address sender, uint192 key), as the engine's SmartAccountClient.getNonce calls it. */
const GET_NONCE_SIGNATURE = 'getNonce(address,uint192)';

/**
 * The sequence of `sender`'s lane `key`, read from the EntryPoint at
 * 'latest' (eth_call getNonce(sender, key), which returns `key << 64 |
 * sequence`). Throws when the answer is not a number or names another key
 * (the engine's getNonce refuses the same). Exported for the pending card
 * (components/PendingTransactions.tsx) and scripts/check-lanes.mjs.
 */
export async function readLaneSequence(node: JsonRpcTransport, sender: string, key: bigint): Promise<bigint> {
  const raw = await ethCall(
    node,
    ENTRYPOINT_V07,
    encodeFunctionCall(GET_NONCE_SIGNATURE, [
      { kind: 'address', value: sender },
      { kind: 'uint256', value: key },
    ]),
  );
  if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(raw)) {
    throw new Error('EntryPoint.getNonce did not return a number');
  }
  const nonce = BigInt(raw);
  if (laneKeyOfNonce(nonce) !== key) throw new Error('EntryPoint.getNonce returned a nonce for a different key');
  return sequenceOfNonce(nonce);
}

/** The nonce key a bundle's spec signs `owner`'s operations with: the spec's own (a passkey's) or the root lane. */
export function aaBundleLaneKey(bundle: Pick<AaClientBundle, 'spec'>, owner: DerivedAccount): bigint {
  return bundle.spec.getNonceKey ? bundle.spec.getNonceKey(owner) : ROOT_LANE_KEY;
}

/**
 * The lane a bundle's operations for `owner` from `sender` run on: `rootLane`
 * when a quote was given one (slice p29-H, AaSendQuote.rootLane), else the
 * spec's own key or the root lane 0.
 */
export function aaLaneOf(
  bundle: Pick<AaClientBundle, 'spec' | 'chainId' | 'node' | 'bundler'>,
  owner: DerivedAccount,
  sender: string,
  rootLane?: bigint,
): AaLaneContext {
  return {
    chain: eip155Caip2(bundle.chainId),
    sender,
    key: rootLane ?? aaBundleLaneKey(bundle, owner),
    node: bundle.node,
    bundler: bundle.bundler,
  };
}

/** This phone's pending smart-account records on `lane`, from every registered recorder, oldest first. */
async function phoneRecordsOnLane(lane: LaneId): Promise<PendingUserOpRecord[]> {
  return phoneRecordsWhere((record) => recordIsOnLane(record, lane));
}

/**
 * This phone's pending smart-account records for which `keep` is true, from
 * every registered recorder (each operation once), oldest first. A recorder
 * that cannot be read yields no record (see below).
 */
async function phoneRecordsWhere(keep: (record: PendingUserOpRecord) => boolean): Promise<PendingUserOpRecord[]> {
  const out: PendingUserOpRecord[] = [];
  const seen = new Set<string>();
  for (const recorder of [...broadcastRecorders]) {
    if (!recorder.pending) continue;
    let records: readonly PendingUserOpRecord[];
    try {
      records = await recorder.pending();
    } catch {
      // A registry that cannot be read at all yields no record: the guard
      // then knows of no earlier operation, as before this slice. It never
      // claims one it has not read.
      continue;
    }
    for (const record of records) {
      if (record.kind !== 'userop' || seen.has(record.userOpHash) || !keep(record)) continue;
      seen.add(record.userOpHash);
      out.push(record);
    }
  }
  return out.sort((a, b) => a.sentAt - b.sentAt);
}

/**
 * Whether an operation of THIS PHONE still occupies `lane` (./lanes.ts
 * laneVerdict). No network request at all when the registry lists nothing
 * on the lane (the common case). Otherwise, per record and only where it can
 * change the answer (./lanes.ts nextLaneRead): the lane's sequence at
 * 'latest' (read once per lane), the bundler's receipt, the bundler's own
 * lookup (eth_getUserOperationByHash). A failed read is recorded as failed,
 * never as an answer; the rules in ./lanes.ts decide what a failure means
 * (fail closed while the record is younger than the waiting age).
 */
export async function checkAaLaneFree(
  lane: AaLaneContext,
  nowMs: number = Date.now(),
): Promise<LaneVerdict<PendingUserOpRecord>> {
  return (await readLane(lane, nowMs)).verdict;
}

/**
 * checkAaLaneFree's reads and verdict, with the state of each of this phone's
 * records on `lane` (oldest first) that the verdict was taken from;
 * assertAaLaneFree also keeps the records in state 'dropped'. No network
 * request at all when the registry lists nothing on the lane.
 */
async function readLane(
  lane: AaLaneContext,
  nowMs: number,
): Promise<{ verdict: LaneVerdict<PendingUserOpRecord>; states: { record: PendingUserOpRecord; state: LaneRecordState }[] }> {
  const records = await phoneRecordsOnLane(lane);
  if (records.length === 0) return { verdict: { kind: 'free' }, states: [] };
  const states = await readRecordStates(lane, records, nowMs);
  return { verdict: laneVerdict(states), states };
}

/**
 * The state of each of `records` (this phone's records of `account`), read
 * as checkAaLaneFree reads them: per record only the reads that can change
 * the answer (./lanes.ts nextLaneRead), each lane's sequence read once (a
 * record's own stored key; a record without one never asks for it), a failed
 * read recorded as failed.
 */
async function readRecordStates(
  account: Pick<AaLaneContext, 'node' | 'bundler' | 'sender'>,
  records: readonly PendingUserOpRecord[],
  nowMs: number,
): Promise<{ record: PendingUserOpRecord; state: LaneRecordState }[]> {
  const sequences = new Map<bigint, bigint | null>();
  const states: { record: PendingUserOpRecord; state: LaneRecordState }[] = [];
  for (const record of records) {
    const reads: LaneReads = {};
    for (let next = nextLaneRead(record, reads, nowMs); next !== null; next = nextLaneRead(record, reads, nowMs)) {
      if (next === 'lane') {
        // nextLaneRead asks for the lane only for a record with its own nonce.
        const key = recordLaneNonce(record)!.key;
        if (!sequences.has(key)) {
          sequences.set(key, await readLaneSequence(account.node, account.sender, key).catch(() => null));
        }
        reads.laneSequence = sequences.get(key) ?? null;
      } else if (next === 'receipt') {
        reads.receipt = await account.bundler('eth_getUserOperationReceipt', [record.userOpHash]).then(
          (receipt) => receipt !== null && typeof receipt === 'object',
          () => null,
        );
      } else {
        reads.bundlerReports = await account.bundler('eth_getUserOperationByHash', [record.userOpHash]).then(
          (op) => op !== null && typeof op === 'object',
          () => null,
        );
      }
    }
    states.push({ record, state: laneRecordState(record, reads, nowMs) });
  }
  return states;
}

/**
 * Slice p31-3b: the state of this phone's pending records whose userOpHash
 * is one of `userOpHashes`, read exactly as the guard reads them
 * (readRecordStates: the lane's sequence, the bundler's receipt and its own
 * lookup, each only where it can change the answer, a failed read recorded
 * as failed). A hash this phone holds no pending record of is simply absent
 * from the result. The Sessions screen uses it to tell whether a
 * permission's set-up can still be included and whether its revocation has
 * waited at the bundler longer than LANE_WAITING_AGE_MS. When no bundler is
 * configured, `account.bundler` may be a transport that always fails: the
 * bundler's reads then count as failed reads.
 */
export async function readPhoneOperationStates(
  account: Pick<AaLaneContext, 'node' | 'bundler' | 'sender'>,
  userOpHashes: readonly string[],
  nowMs: number = Date.now(),
): Promise<{ record: PendingUserOpRecord; state: LaneRecordState }[]> {
  const wanted = new Set(userOpHashes.map((h) => h.toLowerCase()));
  if (wanted.size === 0) return [];
  const records = await phoneRecordsWhere((record) => wanted.has(record.userOpHash.toLowerCase()));
  return records.length === 0 ? [] : readRecordStates(account, records, nowMs);
}

/**
 * An operation's userOpHash as the app's sentences name it: its first six
 * characters ("0x" and four hex digits) and its last four, joined by an
 * ellipsis. The guard's refusal (AaLaneBusyError) and the Review line of a
 * send that takes a dropped operation's place (aaQuoteDroppedNotice) both
 * use it, so the two name an operation the same way.
 */
export function shortUserOpHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

/**
 * The guard's refusal: an earlier operation of this phone still occupies the
 * lane ('busy'), or one younger than the waiting age could not be checked
 * ('unchecked'). `signed` says whether the operation being refused was
 * already signed (an off-line signature at cold-signing's Submit): then the
 * sentence says only that nothing was sent. describeAaError shows `title`
 * and the message.
 */
export class AaLaneBusyError extends Error {
  readonly title: string;
  readonly reason: 'busy' | 'unchecked';
  readonly signed: boolean;
  /** The earlier operation's userOpHash (lower-case), as Pending on this phone lists it. */
  readonly earlier: string;
  /** The earlier operation's full nonce (decimal) when its record stores one, else null (cold-aa.ts compares it). */
  readonly earlierNonce: string | null;
  constructor(reason: 'busy' | 'unchecked', earlier: string, signed = false, earlierNonce: string | null = null) {
    const sentence =
      reason === 'busy'
        ? t(signed ? 'aa.lane.busySigned' : 'aa.lane.busy')
        : t(signed ? 'aa.lane.uncheckedSigned' : 'aa.lane.unchecked');
    super(`${sentence}\n\n${t('aa.lane.earlier', { hash: shortUserOpHash(earlier) })}`);
    this.name = 'AaLaneBusyError';
    this.title = t(reason === 'busy' ? 'aa.lane.busyTitle' : 'aa.lane.uncheckedTitle');
    this.reason = reason;
    this.signed = signed;
    this.earlier = earlier;
    this.earlierNonce = earlierNonce;
  }
}

/** True for the guard's refusal (by name too, so a copy of this module loaded by a check script is recognised). */
export function isAaLaneBusyError(error: unknown): error is AaLaneBusyError {
  return error instanceof AaLaneBusyError || (error as { name?: unknown } | null)?.name === 'AaLaneBusyError';
}

/**
 * Refuses, with an AaLaneBusyError, an operation for `lane` while an earlier
 * operation of this phone still occupies it, or while one younger than the
 * waiting age could not be checked (checkAaLaneFree). Otherwise resolves with
 * the lane decision submitWithPendingRecord requires for the operation
 * (AaLaneDecision), which carries this phone's records on the lane that the
 * reads found 'dropped'.
 */
export async function assertAaLaneFree(
  lane: AaLaneContext,
  options: { signed?: boolean; nowMs?: number } = {},
): Promise<AaLaneDecision> {
  const { verdict, states } = await readLane(lane, options.nowMs ?? Date.now());
  if (verdict.kind !== 'free') {
    throw new AaLaneBusyError(verdict.kind, verdict.record.userOpHash, options.signed === true, verdict.record.nonce ?? null);
  }
  const decision: AaLaneDecision = Object.freeze({
    chain: lane.chain,
    sender: lane.sender,
    key: lane.key,
    droppedOnLane: Object.freeze(
      states
        .filter((s) => s.state === 'dropped' && recordLaneNonce(s.record) !== null)
        .map((s) => ({ userOpHash: s.record.userOpHash.toLowerCase(), nonce: BigInt(s.record.nonce!) })),
    ),
  });
  laneDecisions.add(decision);
  return decision;
}

// ---------------------------------------------------------------------------
// Parallel sends: the lane a quote is planned on, and the checks that hold
// a quote to the place it was given
// ---------------------------------------------------------------------------

/**
 * The "Send again" pin (slice p29-H): the account and the full nonce of the
 * dropped operation being sent again, from its pending record (only a record
 * that stores its nonce gives one). A quote for another account ignores it.
 */
export interface AaResendPin {
  /** The dropped operation's smart account (or upgraded EOA). */
  sender: string;
  /** Its nonce key (its lane). */
  nonceKey: bigint;
  /** Its full EntryPoint nonce (key and sequence). */
  nonce: bigint;
  /**
   * Slice p29-J: the dropped operation's userOpHash (lower case), so the
   * Review tells apart the operation being sent again, about which it says
   * nothing, from ANOTHER dropped operation of the same place, which it
   * names (aaQuoteDroppedNotice). Without it every dropped operation of the
   * pinned place counts as the one being sent again.
   */
  userOpHash?: string;
}

/**
 * prepareAaCalls option `lanes`: set only by the Send screen for its own
 * smart-account send. `resendOf` is the "Send again" pin: on an eligible
 * quote the new operation takes exactly the dropped operation's place (its
 * lane and nonce), so the dropped one can never also be included.
 */
export interface AaSendScreenLanes {
  sendScreen: true;
  resendOf?: AaResendPin;
}

/** AaSendQuote.rootLane: where an eligible Send-screen quote goes out (see planAaQuoteLanes). */
export interface AaQuoteRootLane {
  /** The root lane's nonce key, 0 to 3. */
  key: bigint;
  /**
   * The deposit counts as zero for the deposit top-up headroom and the
   * funding checks (the engine's RootLaneOption.depositAsZero): above lane
   * 0, or whenever another root lane of the account holds a waiting
   * operation, whose fee the EntryPoint may take from the same deposit first.
   */
  depositAsZero: boolean;
  /** Another root lane of the account holds an operation of this phone that is still waiting (the Review line). */
  alongsideWaiting: boolean;
  /** "Send again": the full nonce the operation must be signed for; null when not pinned to one. */
  pinnedNonce: bigint | null;
  /**
   * Slice p29-J: the lane was allocated because this phone's only record on
   * it is 'dropped' (./lanes.ts allocateRootLane, `reusesDropped`; for "Send
   * again", the pinned lane's class is 'dropped').
   */
  reusesDropped: boolean;
  /**
   * Slice p29-J: the dropped operation of this phone whose place in the
   * account's order this quote takes, when it is NOT the operation being
   * sent again: a record on this lane in state 'dropped' whose full nonce is
   * exactly the nonce read for this quote (`nonce`). The Review names it
   * (aaQuoteDroppedNotice), and the operation is then signed only for that
   * nonce (the check before the device prompt and rootLaneSignGuard), so
   * what the Review said stays true. Null otherwise.
   */
  takesPlaceOf: { userOpHash: string; nonce: bigint } | null;
  /**
   * Slice p31-3: the userOpHash (lower case) of the earlier operation of the
   * same permission this revocation was placed behind, when the reads at the
   * quote showed that operation still waiting or held (lanes.ts
   * stateOccupiesLane): the guard then refuses the revocation until it is
   * included, and the revoke confirm says why. Null otherwise, including
   * while that operation is too young to check (the guard then refuses with
   * its own sentence), and for every quote that is not a revocation.
   */
  follows: string | null;
}

/** Why a parallel-send rule refused a quote or a send (AaLaneRefusalError). */
export type AaLaneRefusalReason = 'full' | 'resend-moved' | 'resend-same-way';

/**
 * Refusal of the parallel-send rules (slice p29-H), always before anything
 * is signed:
 *  - 'full': every root lane of the account holds an operation of this
 *    phone that is still waiting (MAX_WAITING_PER_ACCOUNT of them);
 *  - 'resend-moved': "Send again" is pinned to the dropped operation's place
 *    in the account's order, and that place has been used since (the dropped
 *    operation may have been included after all);
 *  - 'resend-same-way': "Send again" of an operation from a lane this send
 *    would not take (sent another way: another fee payment or signer), which
 *    would leave the dropped operation able to go through as well.
 * describeAaError shows `title` and the message.
 */
export class AaLaneRefusalError extends Error {
  readonly title: string;
  readonly reason: AaLaneRefusalReason;
  constructor(reason: AaLaneRefusalReason) {
    // The sentences say "four": MAX_WAITING_PER_ACCOUNT, the approved cap
    // (app/scripts/check-lanes.mjs checks that they agree).
    super(t(reason === 'full' ? 'aa.lanes.full' : reason === 'resend-moved' ? 'aa.lanes.resendMoved' : 'aa.lanes.resendSameWay'));
    this.name = 'AaLaneRefusalError';
    this.reason = reason;
    this.title = t(
      reason === 'full' ? 'aa.lanes.fullTitle' : reason === 'resend-moved' ? 'aa.lanes.resendMovedTitle' : 'aa.lanes.resendSameWayTitle',
    );
  }
}

/** True for AaLaneRefusalError (by name too, so a copy of this module loaded by a check script is recognised). */
export function isAaLaneRefusalError(error: unknown): error is AaLaneRefusalError {
  return error instanceof AaLaneRefusalError || (error as { name?: unknown } | null)?.name === 'AaLaneRefusalError';
}

/**
 * The Send screen's refusal, before any quote, of a "Send again" whose
 * earlier operation went out on another nonce key than the one the new send
 * would be signed on (`routeKey`: 0 for a fee paid in USDC, the passkey
 * validator's key for the passkey signer): such a send cannot take that
 * operation's place, so the earlier operation would stay able to go through
 * as well. Null when nothing needs refusing (no pin, or a pin on the route's
 * own key). Slice p33-15b: until then a pin on lane 0, or on a passkey's key,
 * was let through here (only lanes 1 to 3 were refused), so a lane-0 "Send
 * again" through the passkey signer went out on the passkey's lane beside
 * the earlier operation. The quote functions hold the same rule themselves
 * (prepareAaCalls, ./token-gas.ts, ./passkeys.ts), and so does the signing
 * (sendAa, sendPasskeyCalls); this is only the earliest refusal.
 */
export function aaResendNeedsSameWay(resendOf: AaResendPin | null | undefined, routeKey: bigint): AaLaneRefusalError | null {
  if (!resendOf) return null;
  return resendOf.nonceKey !== routeKey ? new AaLaneRefusalError('resend-same-way') : null;
}

/**
 * Slice p33-15b: what a quote made for "Send again" carries
 * (AaSendQuote.resendPin): the nonce key and the full nonce the new operation
 * must be signed for.
 */
export interface AaQuoteResendPin {
  nonceKey: bigint;
  nonce: bigint;
}

/**
 * Slice p33-15b: the "Send again" rule for a route that signs on exactly one
 * nonce key (`routeKey`), checked when the quote is made, before any bundler
 * request. `pin` is ignored (null is returned) when it names another sender,
 * as planAaQuoteLanes ignores it. Otherwise the pin's key must be the route's
 * key ('resend-same-way') and the nonce read now for that key must be the
 * pin's nonce ('resend-moved'); `readNonce` is asked only then. Returns what
 * the quote carries (AaSendQuote.resendPin). Exported for ./token-gas.ts.
 */
export async function resendPinForRoute(
  pin: AaResendPin | null | undefined,
  sender: string,
  routeKey: bigint,
  readNonce: () => Promise<bigint>,
): Promise<AaQuoteResendPin | null> {
  if (!pin || pin.sender.toLowerCase() !== sender.toLowerCase()) return null;
  if (pin.nonceKey !== routeKey) throw new AaLaneRefusalError('resend-same-way');
  if ((await readNonce()) !== pin.nonce) throw new AaLaneRefusalError('resend-moved');
  return { nonceKey: pin.nonceKey, nonce: pin.nonce };
}

/**
 * Slice p33-15b: the last checks of a "Send again" quote before the signing
 * starts (sendAa, ./passkeys.ts sendPasskeyCalls), for a quote made by any
 * route. `routeKey` is the key the operation is about to be signed on. The
 * pin's key must be that key ('resend-same-way'); for a quote without a root
 * lane (whose sign guard does not already hold the pinned nonce, and whose
 * signing may start with a permit or an EIP-7702 authorization before the
 * operation itself is signed) the nonce of that key is read now and must be
 * the pin's ('resend-moved'). Nothing is checked for a quote without a pin.
 */
export async function assertResendPinBeforeSigning(
  quote: Pick<AaSendQuote, 'resendPin' | 'rootLane'>,
  routeKey: bigint,
  readNonce: () => Promise<bigint>,
): Promise<void> {
  const pin = quote.resendPin;
  if (!pin) return;
  if (pin.nonceKey !== routeKey) throw new AaLaneRefusalError('resend-same-way');
  if (quote.rootLane === undefined && (await readNonce()) !== pin.nonce) throw new AaLaneRefusalError('resend-moved');
}

/**
 * Slice p33-15b: the signing guard of a "Send again" quote (any route): after
 * `inner` (signedFeeGuard, or rootLaneSignGuard around it), the operation
 * about to be signed must carry exactly the pin's nonce key and nonce.
 * `inner` itself for a quote without a pin.
 */
export function resendPinSignGuard(
  pin: AaQuoteResendPin | undefined,
  inner: (op: UserOperation) => void,
): (op: UserOperation) => void {
  if (!pin) return inner;
  return (op) => {
    inner(op);
    if (laneKeyOfNonce(op.nonce) !== pin.nonceKey) throw new AaLaneRefusalError('resend-same-way');
    if (op.nonce !== pin.nonce) throw new AaLaneRefusalError('resend-moved');
  };
}

/** The root-lane classes of an account's records (index = nonce key 0 to 3), and whether an old record without a nonce occupies a lane. */
function rootLaneClassesOf(
  states: readonly { record: PendingUserOpRecord; state: LaneRecordState }[],
): { classes: RootLaneClass[]; legacyOccupied: boolean } {
  const classes: RootLaneClass[] = [];
  for (let i = 0; i < MAX_WAITING_PER_ACCOUNT; i++) {
    const key = BigInt(i);
    classes.push(rootLaneClass(states.filter((s) => recordLaneNonce(s.record)?.key === key).map((s) => s.state)));
  }
  const legacyOccupied = states.some(
    (s) => recordLaneNonce(s.record) === null && rootLaneClass([s.state]) === 'occupied',
  );
  return { classes, legacyOccupied };
}

/**
 * The lane and the reservations of one smart-account quote (slice p29-H),
 * read before the bundler is asked anything. Without any record of this
 * phone for the account it makes no request at all.
 *
 * Reservations, for EVERY quote: what this phone's operations of the same
 * account set aside while they wait (./lanes.ts sumReservations), leaving
 * out the quote's own lane. For a quote that is not eligible only the
 * records that store a reservation and sit on another lane are read, so a
 * phone that never sent in parallel reads nothing new.
 *
 * The lane, for an eligible Send-screen quote (./lanes.ts laneEligible):
 *  - "Send again" pinned to a root lane: that lane (its nonce is checked
 *    against the pin by the caller); pinned to a key that is not a root lane
 *    (a passkey's): refused ('resend-same-way');
 *  - otherwise allocateRootLane over the four root lanes' classes: a dropped
 *    operation's lane first, then the lowest free one; 'full' is refused here,
 *    before any prompt.
 * A quote that is not eligible gets no lane (the spec's own key, as before),
 * except that a "Send again" pinned to any other key than the spec's own is
 * refused ('resend-same-way'): it could not take that place (until slice
 * p33-15b only a pin on a root lane above 0 was refused here). The pin that
 * applies (`pin`) is returned, and prepareAaCalls compares its nonce with the
 * nonce read for the quote.
 *
 * Slice p31-3, a session revocation (`follow`, prepareAaCalls option
 * `revocation`): eligible like a Send-screen send, with one exception. When
 * `follow` names an earlier operation of the same permission, this phone's
 * record of it is looked up first (the registry only, no request):
 *  - no such record, no stored nonce, or a key that is not a root lane: its
 *    lane is not known, so the revocation is treated as not eligible and
 *    keeps to lane 0, exactly as before this slice (every installation is
 *    quoted on lane 0: sessions.ts prepareSessionInstall passes no lane
 *    option);
 *  - otherwise, while that operation may still be included (./lanes.ts
 *    revocationMustFollow), the revocation is placed on its lane
 *    (followRootLane), so the EntryPoint can include it only after that
 *    operation or in its place; once that operation can no longer be
 *    included, the lane is allocated as for a send.
 */
async function planAaQuoteLanes(args: {
  bundle: AaClientBundle;
  owner: DerivedAccount;
  sender: string;
  eligible: boolean;
  resendOf: AaResendPin | null;
  /** Slice p31-3: the userOpHash a revocation must not overtake (AaRevocationLanes.after), else null. */
  follow: string | null;
  nowMs: number;
}): Promise<{
  lane: AaQuoteRootLane | null;
  reserved: LaneReservation;
  droppedOnLane: readonly DroppedOnLane[];
  /** Slice p33-15b: the "Send again" pin this quote is held to (one for this sender), else null. */
  pin: AaResendPin | null;
}> {
  const { bundle, owner, sender } = args;
  // A pin for another account says nothing about this one.
  const resendOf = args.resendOf !== null && args.resendOf.sender.toLowerCase() === sender.toLowerCase() ? args.resendOf : null;
  const chain = eip155Caip2(bundle.chainId);
  const rootKeys = (key: bigint | undefined) => key !== undefined && key >= 0n && key < BigInt(MAX_WAITING_PER_ACCOUNT);
  // Slice p31-3: the lane of the operation a revocation must not overtake.
  const followHash = args.follow === null ? null : args.follow.toLowerCase();
  let eligible = args.eligible;
  let followKey: bigint | null = null;
  if (eligible && followHash !== null) {
    const [earlier] = await phoneRecordsWhere(
      (r) => r.userOpHash.toLowerCase() === followHash && r.chain === chain && r.sender.toLowerCase() === sender.toLowerCase(),
    );
    const own = earlier ? recordLaneNonce(earlier) : null;
    if (own === null || !rootKeys(own.key)) eligible = false;
    else followKey = own.key;
  }
  if (!eligible) {
    const ownKey = aaBundleLaneKey(bundle, owner);
    // Slice p33-15b: such a quote goes out on its own key only (lane 0, or
    // the passkey's), so a "Send again" of an operation from any other key
    // (lanes 1 to 3, as before this slice; and now also a passkey's key on
    // the owner path, or lane 0 on the passkey path) could not take its
    // place. The nonce is compared by the caller (prepareAaCalls).
    if (resendOf && resendOf.nonceKey !== ownKey) throw new AaLaneRefusalError('resend-same-way');
    const reserving = await phoneRecordsWhere(
      (r) =>
        r.chain === chain &&
        r.sender.toLowerCase() === sender.toLowerCase() &&
        r.reserve !== undefined &&
        recordLaneNonce(r)?.key !== ownKey,
    );
    if (reserving.length === 0) return { lane: null, reserved: NO_RESERVATION, droppedOnLane: [], pin: resendOf };
    const states = await readRecordStates({ node: bundle.node, bundler: bundle.bundler, sender }, reserving, args.nowMs);
    return { lane: null, reserved: sumReservations(states, ownKey), droppedOnLane: [], pin: resendOf };
  }
  if (resendOf && !rootKeys(resendOf.nonceKey)) throw new AaLaneRefusalError('resend-same-way');
  // Every record of this phone for the account that sits on a root lane (or
  // has no stored nonce, so may), or that sets something aside.
  const records = await phoneRecordsWhere((r) => {
    if (r.chain !== chain || r.sender.toLowerCase() !== sender.toLowerCase()) return false;
    const own = recordLaneNonce(r);
    return own === null ? recordIsOnLane(r, { chain, sender, key: ROOT_LANE_KEY }) : rootKeys(own.key) || r.reserve !== undefined;
  });
  const states =
    records.length === 0 ? [] : await readRecordStates({ node: bundle.node, bundler: bundle.bundler, sender }, records, args.nowMs);
  const { classes, legacyOccupied } = rootLaneClassesOf(states);
  let allocation: LaneAllocation;
  // Slice p31-3: the state of the operation a revocation must not overtake
  // (its record was found above; should it have left the registry since, the
  // stricter side: it may still be included).
  const followState = followKey === null ? null : states.find((s) => s.record.userOpHash.toLowerCase() === followHash)?.state;
  let follows: string | null = null;
  if (resendOf) {
    const i = Number(resendOf.nonceKey);
    allocation = {
      kind: 'lane',
      key: resendOf.nonceKey,
      reusesDropped: classes[i] === 'dropped',
      othersWaiting: classes.some((c, j) => j !== i && c === 'occupied'),
    };
  } else if (followKey !== null && (followState === undefined || (followState !== null && revocationMustFollow(followState)))) {
    allocation = followRootLane(classes, followKey);
    // The notice says the earlier operation "has not been included yet", so
    // it is named only when the reads show exactly that (waiting or held).
    // While it is too young to check, the guard refuses with its own
    // sentence, and a record that left the registry has no state to name.
    if (followState !== undefined && followState !== null && stateOccupiesLane(followState)) follows = followHash;
  } else {
    allocation = allocateRootLane(classes, { legacyOccupied });
  }
  if (allocation.kind === 'full') throw new AaLaneRefusalError('full');
  // Slice p29-J: the records of this phone on the allocated lane that are
  // 'dropped', oldest first. prepareAaCalls keeps the ones whose nonce is the
  // nonce read for the quote: those are the operations whose place it takes.
  const lane = allocation.key;
  const droppedOnLane = allocation.reusesDropped
    ? states
        .filter((s) => s.state === 'dropped' && recordLaneNonce(s.record)?.key === lane)
        .map((s) => ({ userOpHash: s.record.userOpHash.toLowerCase(), nonce: BigInt(s.record.nonce!) }))
    : [];
  return {
    lane: {
      key: allocation.key,
      depositAsZero: allocation.key > 0n || allocation.othersWaiting,
      alongsideWaiting: allocation.othersWaiting,
      pinnedNonce: resendOf ? resendOf.nonce : null,
      reusesDropped: allocation.reusesDropped,
      takesPlaceOf: null,
      follows,
    },
    reserved: sumReservations(states, allocation.key),
    droppedOnLane,
    pin: resendOf,
  };
}

/** A record of this phone in state 'dropped' on a quote's root lane (planAaQuoteLanes). */
export interface DroppedOnLane {
  /** Its userOpHash, lower case. */
  userOpHash: string;
  /** Its full EntryPoint nonce. */
  nonce: bigint;
}

/**
 * The dropped operation whose place in the account's order a quote takes
 * (AaQuoteRootLane.takesPlaceOf), or null (slice p29-J). Of the dropped
 * records on the quote's lane (`dropped`, oldest first) only those signed for
 * exactly `nonce`, the nonce read for the quote, share its place: an
 * operation can be included only while its lane's sequence is its own
 * (./lanes.ts, THE MODEL), so once one of them is included the others never
 * can be. For "Send again" (`resendOf`) the operation being sent again is not
 * named (that is the point of sending again); another dropped operation of
 * the same place still is. A pin without its hash counts every dropped
 * operation of its place as the one being sent again. When several remain,
 * the most recently sent one is named.
 */
export function droppedPlaceTaken(
  dropped: readonly DroppedOnLane[],
  nonce: bigint,
  resendOf: Pick<AaResendPin, 'userOpHash'> | null,
): { userOpHash: string; nonce: bigint } | null {
  const samePlace = dropped.filter((d) => d.nonce === nonce);
  const others = resendOf
    ? resendOf.userOpHash === undefined
      ? []
      : samePlace.filter((d) => d.userOpHash !== resendOf.userOpHash!.toLowerCase())
    : samePlace;
  const named = others[others.length - 1];
  return named ? { userOpHash: named.userOpHash, nonce: named.nonce } : null;
}

/**
 * The Review line of a send that takes the place of a dropped operation of
 * this phone (slice p29-J; AaQuoteRootLane.takesPlaceOf): it names the
 * earlier operation by its short hash, says it has not been included and is
 * most likely dropped, and that this send takes its place, so that once this
 * send is included the earlier one never can be. Null for a quote on a free
 * lane, for "Send again" of that same operation, and for every quote without
 * a root lane.
 *
 * WHEN THE EARLIER OPERATION STOPS BEING INCLUDABLE, as established from the
 * code and the model it relies on (./lanes.ts, THE MODEL; EntryPoint v0.7
 * NonceManager as read in slice p29-C): an operation signed for sequence s of
 * a lane can be included only while that lane's sequence is s, and including
 * one moves it to s + 1. The new operation is signed for the same s
 * (rootLaneSignGuard refuses any other), so the two can never both be
 * included; signing it or handing it to a bundler does not by itself stop the
 * earlier one, which stays includable until one of the two is included. If
 * the earlier one is included first, this send cannot be included. The line
 * therefore says only that once this send is included the earlier one never
 * can be.
 */
export function aaQuoteDroppedNotice(quote: Pick<AaSendQuote, 'rootLane'>): string | null {
  const lane = quote.rootLane;
  if (!lane || lane.reusesDropped !== true || !lane.takesPlaceOf) return null;
  return t('aa.lanes.takesDroppedPlace', { hash: shortUserOpHash(lane.takesPlaceOf.userOpHash) });
}

/**
 * sendAa's check of the signed operation for a quote on a root lane (slice
 * p29-H), run with signedFeeGuard before anything is signed: the operation's
 * nonce must be on the quote's lane and, for "Send again", exactly the
 * pinned nonce. signedFeeGuard runs first and unchanged.
 */
export function rootLaneSignGuard(lane: AaQuoteRootLane, feeGuard: (op: UserOperation) => void): (op: UserOperation) => void {
  return (op) => {
    feeGuard(op);
    if (laneKeyOfNonce(op.nonce) !== lane.key) {
      throw new Error(t('aa.lanes.wrongPlace'));
    }
    if (lane.pinnedNonce !== null && op.nonce !== lane.pinnedNonce) throw new AaLaneRefusalError('resend-moved');
    // Slice p29-J: a quote that takes a dropped operation's place (the Review
    // named it) is signed only for exactly that place.
    if (lane.takesPlaceOf != null && op.nonce !== lane.takesPlaceOf.nonce) throw new Error(t('aa.lanes.wrongPlace'));
  };
}

// ./aa-config.ts calls the first of these two and ./aa.ts the second; ./aa.ts
// does not export them, so they are exported here for the modules of the
// smart-account family alone.
export { ethCall, planAaQuoteLanes };
