/**
 * Which smart-account operations of this phone still hold their place in an
 * account's EntryPoint order (phase 29 item 2, slice p29-G: the "an earlier
 * operation is still waiting" guard).
 *
 * THE DEFECT THIS SERVES. Every owner operation of a smart account reads its
 * nonce from the EntryPoint at 'latest' (packages/chains-evm/src/
 * smart-account.ts getNonce), and an operation still waiting in a bundler is
 * not there yet, so a second operation made while the first waits gets the
 * same nonce. Live on 2026-12-18 (docs/phases/phase-29.md, slice p29-E, run
 * q3) ZeroDev's bundler on Ethereum Sepolia then refused the second one with
 * "AA25 invalid account nonce: Another UserOperation with same sender and
 * nonce is already being processed". In the source of the Alto bundler
 * (pimlicolabs/alto at 214b76b7, src/mempool/mempool.ts lines 379–422, read
 * 2026-12-18; NOT observed live) an operation still in the mempool and not
 * yet in a bundle is instead REPLACED by the second one when both of its fee
 * fields are at least 110 % of the first one's, which would drop the first
 * payment silently.
 *
 * THE MODEL. An EntryPoint v0.7 nonce is `key << 64 | sequence`: the upper
 * 192 bits name a lane (Kernel v3.3 routes the key to a validator; the owner
 * operations of every account type this wallet builds use key 0, the root
 * lane), the lower 64 bits are that lane's sequence, which the EntryPoint
 * moves by one each time an operation of the lane is included. An operation
 * signed for sequence s of a lane can be included only while the lane's
 * sequence is s; once it is above s, the place was used (by this operation or
 * by another one with the same place) and this operation can never be
 * included.
 *
 * This module is PURE: no React, no storage and no network of its own. Its
 * inputs (the pending records, the reads) are passed in by the callers:
 * aa.ts (the guard before the device prompt and before signing) and
 * components/PendingTransactions.tsx (Activity's pending card). It answers
 * one question for now, "is this lane occupied by an operation of this
 * phone?", and classifies a record whose place was used by another
 * operation.
 *
 * SLICE p29-H (phase 29 item 2, approved by the Chairperson on 2026-12-18):
 * parallel sends from the Send screen. Below the p29-G rules, this module
 * also decides, still without any network of its own:
 *  - which sends may use a root lane other than 0 (laneEligible);
 *  - which root lane a send gets (rootLaneClass, allocateRootLane): a lane
 *    whose records of this phone are only 'dropped' first, then the lowest
 *    free lane, and a refusal when all ROOT_LANE_COUNT (four) lanes hold a
 *    waiting operation;
 *  - what the account's waiting operations have set aside (the record's
 *    `reserve`, recordReservation, reservationEnded, sumReservations), so the
 *    next quote and the Max button leave it out of the balance.
 *
 * SLICE p31-3 (phase 31 item 3): a session revocation (sessions.ts
 * prepareSessionRevoke, which also revokes subscriptions, recurring payments
 * and recurring swaps) may use root lanes 1 to 3 under exactly the conditions
 * of a Send-screen send (laneEligible, `revocation`), so an unrelated
 * operation waiting on lane 0 no longer holds it back. The one exception
 * keeps the order safe: while an earlier operation of the same permission
 * (its installation, or an earlier revocation) may still be included, the
 * revocation is placed on that operation's lane (revocationFollowsOnLane),
 * where the EntryPoint includes operations one after another.
 */
import type { PendingUserOpRecord } from './pending-transactions.ts';
import type { AaAccountType, AaOperationKind } from './aa.ts';
import { USEROP_UNKNOWN_AFTER_MS } from './pending-transactions.ts';
import { ROOT_LANE_COUNT } from '@shiba-wallet/chains-evm';

/** The nonce key of the root lane: Kernel's root validator, and the only key of the other account types. */
export const ROOT_LANE_KEY = 0n;

/** Bits of an EntryPoint nonce that hold the lane's sequence (EntryPoint v0.7 NonceManager: `key << 64 | seq`). */
export const NONCE_SEQUENCE_BITS = 64n;

const SEQUENCE_MASK = (1n << NONCE_SEQUENCE_BITS) - 1n;
/** The largest nonce key (uint192) and the largest full nonce (uint256). */
export const MAX_NONCE_KEY = (1n << 192n) - 1n;
export const MAX_NONCE = (1n << 256n) - 1n;

/**
 * How long a record without any other evidence counts as still waiting: the
 * existing "most likely dropped" age of the pending card
 * (pending-transactions.ts USEROP_UNKNOWN_AFTER_MS, ten minutes). One
 * constant for both, so the guard never lets an operation through while the
 * card still says the earlier one may be waiting.
 */
export const LANE_WAITING_AGE_MS = USEROP_UNKNOWN_AFTER_MS;

/**
 * The operations a session key signs (sessions.ts sessionOperationKind):
 * they run on the session permission's own nonce key, never on an owner
 * lane. An OLD record of these kinds, stored before records carried a nonce,
 * therefore never occupies an owner lane (see recordIsOnLane).
 */
export const SESSION_KEY_ORIGINS: readonly AaOperationKind[] = ['session-op', 'recurring-payment', 'dca-swap'];

/** The lane part of a full EntryPoint nonce. */
export function laneKeyOfNonce(nonce: bigint): bigint {
  return nonce >> NONCE_SEQUENCE_BITS;
}

/** The sequence part of a full EntryPoint nonce. */
export function sequenceOfNonce(nonce: bigint): bigint {
  return nonce & SEQUENCE_MASK;
}

/**
 * True when a lane whose sequence reads `laneSequence` at 'latest' has moved
 * past an operation signed for `sequence`: the EntryPoint has used that place
 * (by this operation or another one), so it can never be included again. NOT
 * above means it was not included at 'latest'. The one comparison every rule
 * below uses.
 */
export function laneMovedPast(laneSequence: bigint, sequence: bigint): boolean {
  return laneSequence > sequence;
}

/** One lane of one account on one network. `sender` is compared case-insensitively. */
export interface LaneId {
  /** CAIP-2 id, e.g. 'eip155:11155111'. */
  chain: string;
  sender: string;
  key: bigint;
}

/**
 * The lane and sequence a record was signed for, from its stored nonce, or
 * null for a record stored before records carried one (or a record whose
 * stored pair is inconsistent, which the registry's strict parse refuses
 * anyway).
 */
export function recordLaneNonce(record: Pick<PendingUserOpRecord, 'nonceKey' | 'nonce'>): { key: bigint; sequence: bigint } | null {
  if (typeof record.nonce !== 'string' || typeof record.nonceKey !== 'string') return null;
  let nonce: bigint;
  let key: bigint;
  try {
    nonce = BigInt(record.nonce);
    key = BigInt(record.nonceKey);
  } catch {
    return null;
  }
  if (nonce < 0n || nonce > MAX_NONCE || laneKeyOfNonce(nonce) !== key) return null;
  return { key, sequence: sequenceOfNonce(nonce) };
}

/**
 * True when `record` belongs to `lane`: the same network and sender and, for
 * a record with a nonce, the same key.
 *
 * AN OLD RECORD (no nonce; written before this slice) counts as on the lane
 * unless its origin is a session-key path (SESSION_KEY_ORIGINS). Why this
 * default and not a nonce read from the bundler: the engine's bundler client
 * has no eth_getUserOperationByHash method (packages/chains-evm/src/rpc.ts
 * BundlerClient: supportedEntryPoints, the estimates, sendUserOperation and
 * getUserOperationReceipt only); the app calls it through the raw transport
 * and reads only whether the answer is null and whether it names a block
 * (operation-inclusion.ts readOperationInclusion, for pending-transactions.ts
 * checkUserOperation); the rest of the answer's layout is not validated
 * anywhere in this repository; and in Alto's source (214b76b7,
 * src/rpc/methods/eth_getUserOperationByHash.ts) the method finds only
 * operations already in a block, so it would not return the nonce of an
 * operation that is still waiting, the one case that matters here. Taking
 * the root lane (and, conservatively, every other owner lane the guard
 * checks, such as the passkey's) for an old record can only refuse more; it
 * applies only while the record is younger than LANE_WAITING_AGE_MS or the
 * bundler still reports it, so it fades out ten minutes after the update for
 * every operation the bundler no longer holds.
 */
export function recordIsOnLane(
  record: Pick<PendingUserOpRecord, 'chain' | 'sender' | 'nonceKey' | 'nonce' | 'origin'>,
  lane: LaneId,
): boolean {
  if (record.chain !== lane.chain || record.sender.toLowerCase() !== lane.sender.toLowerCase()) return false;
  const own = recordLaneNonce(record);
  if (own) return own.key === lane.key;
  if (typeof record.nonce === 'string' || typeof record.nonceKey === 'string') return true; // inconsistent: the stricter side
  return !SESSION_KEY_ORIGINS.includes(record.origin ?? 'send');
}

/**
 * What the caller has read about one record so far. For each read:
 * `undefined` means not asked, `null` means the read failed.
 *  - laneSequence: the sequence of the record's lane, from
 *    EntryPoint.getNonce(sender, key) at 'latest';
 *  - receipt: eth_getUserOperationReceipt returned a receipt (true) or null (false);
 *  - bundlerReports: eth_getUserOperationByHash returned an object (true) or null (false).
 */
export interface LaneReads {
  laneSequence?: bigint | null;
  receipt?: boolean | null;
  bundlerReports?: boolean | null;
}

/**
 * The state of one record of this phone on its lane:
 *  - 'included'        a receipt for its hash was read;
 *  - 'place-used'      the lane's sequence is above the record's AND the
 *                      bundler returned no receipt for its hash: another
 *                      operation took its place and it can never be included
 *                      (see the caveat on placeUsedByAnother);
 *  - 'moved-past'      the lane's sequence is above the record's, and no
 *                      receipt was read either way: it can no longer be
 *                      included (it was included, or its place was used);
 *  - 'waiting'         not included as far as the reads show, and younger
 *                      than LANE_WAITING_AGE_MS;
 *  - 'held'            older than that, and the bundler still reports it;
 *  - 'dropped'         older than that, not included as far as the reads
 *                      show, and the bundler does not report it ("most likely
 *                      dropped"; until another operation takes its place it
 *                      could still be included);
 *  - 'unchecked-young' younger than LANE_WAITING_AGE_MS and the reads that
 *                      could tell were not possible;
 *  - 'unchecked-old'   older than that and the reads that could tell were
 *                      not possible.
 */
export type LaneRecordState =
  | 'included'
  | 'place-used'
  | 'moved-past'
  | 'waiting'
  | 'held'
  | 'dropped'
  | 'unchecked-young'
  | 'unchecked-old';

/** True when the record is younger than LANE_WAITING_AGE_MS at `nowMs`. */
export function recordIsYoung(record: Pick<PendingUserOpRecord, 'sentAt'>, nowMs: number): boolean {
  return nowMs - record.sentAt < LANE_WAITING_AGE_MS;
}

/**
 * The state of `record` given `reads` (see LaneRecordState). The rule, in
 * the order it is applied:
 *  1. a receipt read for its hash: 'included';
 *  2. with a stored nonce and a lane read: a sequence ABOVE the record's
 *     ('place-used' when the receipt read null, else 'moved-past'); a
 *     sequence NOT above it means not included at 'latest', so 'waiting'
 *     while young, then 'held' / 'dropped' / 'unchecked-old' by the bundler;
 *  3. otherwise (an old record, or the lane read failed): a receipt read as
 *     null stands for "not included", with the same young / bundler rule; no
 *     receipt answer either: 'held' when the bundler reports it, else
 *     'unchecked-young' while young, then 'dropped' (the bundler read null)
 *     or 'unchecked-old'.
 */
export function laneRecordState(
  record: Pick<PendingUserOpRecord, 'sentAt' | 'nonceKey' | 'nonce'>,
  reads: LaneReads,
  nowMs: number,
): LaneRecordState {
  if (reads.receipt === true) return 'included';
  const young = recordIsYoung(record, nowMs);
  const own = recordLaneNonce(record);
  const byBundler = (): LaneRecordState =>
    reads.bundlerReports === true ? 'held' : reads.bundlerReports === false ? 'dropped' : 'unchecked-old';
  if (own && typeof reads.laneSequence === 'bigint') {
    if (laneMovedPast(reads.laneSequence, own.sequence)) return reads.receipt === false ? 'place-used' : 'moved-past';
    return young ? 'waiting' : byBundler();
  }
  if (reads.receipt === false) return young ? 'waiting' : byBundler();
  if (reads.bundlerReports === true) return 'held';
  return young ? 'unchecked-young' : byBundler();
}

/** The states in which a record of this phone occupies its lane. */
export function stateOccupiesLane(state: LaneRecordState): boolean {
  return state === 'waiting' || state === 'held';
}

/**
 * The next read the guard should make for `record`, or null when `reads`
 * already decide it (laneRecordState). Reads are asked only where they can
 * change the answer: the lane's sequence for a record with a nonce; the
 * receipt only when the lane read cannot decide (an old record, or a failed
 * lane read); the bundler's own lookup only for a record older than
 * LANE_WAITING_AGE_MS that is not known to be past.
 */
export function nextLaneRead(
  record: Pick<PendingUserOpRecord, 'sentAt' | 'nonceKey' | 'nonce'>,
  reads: LaneReads,
  nowMs: number,
): 'lane' | 'receipt' | 'bundler' | null {
  if (reads.receipt === true) return null;
  const own = recordLaneNonce(record);
  if (own && reads.laneSequence === undefined) return 'lane';
  if (own && typeof reads.laneSequence === 'bigint') {
    if (laneMovedPast(reads.laneSequence, own.sequence)) return null;
    if (recordIsYoung(record, nowMs)) return null;
    return reads.bundlerReports === undefined ? 'bundler' : null;
  }
  if (reads.receipt === undefined) return 'receipt';
  if (recordIsYoung(record, nowMs)) return null;
  return reads.bundlerReports === undefined ? 'bundler' : null;
}

/** What the guard decided for one lane. */
export type LaneVerdict<R> =
  | { kind: 'free' }
  /** A record of this phone still occupies the lane. */
  | { kind: 'busy'; record: R; state: LaneRecordState }
  /** A record younger than LANE_WAITING_AGE_MS could not be checked: fail closed. */
  | { kind: 'unchecked'; record: R; state: LaneRecordState };

/**
 * The verdict for a lane from the states of this phone's records on it: busy
 * when any record occupies it (stateOccupiesLane); else unchecked when any
 * record is 'unchecked-young' (the check could not be made while the earlier
 * operation may still be waiting, so the guard fails closed); else free. An
 * 'unchecked-old' record lets the operation through: after
 * LANE_WAITING_AGE_MS the pending card already calls it most likely dropped.
 */
export function laneVerdict<R>(states: readonly { record: R; state: LaneRecordState }[]): LaneVerdict<R> {
  const busy = states.find((s) => stateOccupiesLane(s.state));
  if (busy) return { kind: 'busy', record: busy.record, state: busy.state };
  const unchecked = states.find((s) => s.state === 'unchecked-young');
  if (unchecked) return { kind: 'unchecked', record: unchecked.record, state: unchecked.state };
  return { kind: 'free' };
}

/**
 * Activity's pending card (pending-transactions.ts checkUserOperation): true
 * only when `record` has a stored nonce and the lane's sequence read now is
 * above it, for a record whose receipt and bundler lookup the caller has
 * already read as null. Then its place was used and it can never be
 * included.
 *
 * CAVEAT, why the card's sentence keeps a hedge: a bundler may look for a
 * receipt only in recent blocks (Alto, 214b76b7, src/executor/
 * bundleManager.ts getUserOpReceipt bounds its log search by its
 * maxBlockRange setting when one is configured), so for an operation
 * included long ago a null receipt does not prove it was not included.
 */
export function placeUsedByAnother(record: Pick<PendingUserOpRecord, 'nonceKey' | 'nonce'>, laneSequence: bigint): boolean {
  return recordLaneNonce(record) !== null && laneRecordState({ nonceKey: record.nonceKey, nonce: record.nonce, sentAt: 0 }, { laneSequence, receipt: false, bundlerReports: false }, 0) === 'place-used';
}

// ---------------------------------------------------------------------------
// Slice p29-H: parallel sends from the Send screen
// ---------------------------------------------------------------------------

/**
 * The most operations of one account that may wait at the same time, one per
 * root lane: the nonce keys 0 to 3 (the engine's ROOT_LANE_COUNT, approved as
 * the cap by the Chairperson on 2026-12-18). Allocation never offers a key at
 * or above it, and the engine refuses one.
 */
export const MAX_WAITING_PER_ACCOUNT = ROOT_LANE_COUNT;

/**
 * What decides whether a smart-account quote may go out on a root lane
 * other than 0 (laneEligible). Every field is what the quote itself was made
 * with; the caller reads nothing extra for it.
 */
export interface LaneEligibilityFacts {
  /** True only for a quote the Send screen made for its own send (prepareAaCalls option `lanes`). */
  sendScreen: boolean;
  /**
   * Slice p31-3: true only for a session revocation quoted by sessions.ts
   * prepareSessionRevoke (prepareAaCalls option `revocation`). It stands in
   * for `sendScreen` and nothing else: every other condition below applies
   * to it unchanged.
   */
  revocation: boolean;
  accountType: AaAccountType;
  /** The account has code: a deployed Kernel, or an EOA already delegated with EIP-7702. */
  deployed: boolean;
  /** The operation carries an EIP-7702 authorization (it upgrades the account). */
  eip7702Upgrade: boolean;
  /** An ERC-7677 paymaster sponsors the gas. */
  sponsored: boolean;
  /** The fee is paid in a token through a token paymaster (either source). */
  tokenGas: boolean;
  /** The operation is signed by a passkey. */
  passkey: boolean;
  /** The signing spec chooses its own nonce key (getNonceKey). */
  specHasOwnKey: boolean;
  /** The operation is prepared for an off-line signer. */
  cold: boolean;
}

/**
 * True when a quote may use a root lane other than 0 (slice p29-H, the
 * approved design): a self-paid send from the Send screen, from a deployed
 * Kernel v3.3 account (recovered ones included: they validate on the same
 * root validator) or an already delegated EIP-7702 account. Never a
 * multi-signature account (another account type), a token-paid fee, a
 * sponsored operation, a passkey or any spec with its own nonce key, an
 * off-line signature, an operation that deploys the account, or one that
 * carries an EIP-7702 authorization. A quote that is not eligible goes out
 * exactly as before this slice: on the spec's own key (lane 0 for an owner
 * operation), under the p29-G guard.
 *
 * WHY THE EXCLUSIONS. Sponsored and token-paid fees: how a paymaster treats
 * two waiting operations of one account was not observed (slice p29-C,
 * UNVERIFIED), so they stay out. Passkey and other own-key specs: their
 * operations already run on their own lane. Off-line signing: the signature
 * is made elsewhere for a nonce fixed at Show. Deployment and the EIP-7702
 * authorization: they change the account itself, and a later operation on
 * another lane could be included before them.
 *
 * Slice p31-3: a session revocation (`revocation`) is eligible under the
 * same conditions and for the same reasons; a revocation that does not meet
 * them keeps to lane 0 exactly as before.
 */
export function laneEligible(f: LaneEligibilityFacts): boolean {
  return (
    (f.sendScreen || f.revocation === true) &&
    (f.accountType === 'kernel-v3.3' || f.accountType === 'kernel-7702') &&
    f.deployed &&
    !f.eip7702Upgrade &&
    !f.sponsored &&
    !f.tokenGas &&
    !f.passkey &&
    !f.specHasOwnKey &&
    !f.cold
  );
}

/**
 * One root lane as allocation sees it, from the states of this phone's
 * records on it (laneRecordState):
 *  - 'occupied' a record occupies it ('waiting', 'held') or a young record
 *               could not be checked ('unchecked-young'): the guard would
 *               refuse an operation on it;
 *  - 'dropped'  not occupied, and at least one record on it is 'dropped':
 *               that operation could still be included until another
 *               operation takes its place;
 *  - 'free'     anything else (no record, or records that are included,
 *               place-used, moved past or 'unchecked-old').
 */
export type RootLaneClass = 'free' | 'dropped' | 'occupied';

/** The class of one root lane from the states of this phone's records on it (see RootLaneClass). */
export function rootLaneClass(states: readonly LaneRecordState[]): RootLaneClass {
  if (states.some((s) => stateOccupiesLane(s) || s === 'unchecked-young')) return 'occupied';
  if (states.some((s) => s === 'dropped')) return 'dropped';
  return 'free';
}

/**
 * Where a parallel-eligible send goes:
 *  - 'lane': the root lane `key`; `reusesDropped` when its record is
 *    'dropped' (the new operation takes that place, so the dropped one can
 *    never be included and pay a second time); `othersWaiting` when another
 *    root lane of the account is occupied (the Review line says the send
 *    goes out beside an earlier one, and the deposit counts as zero);
 *  - 'full': every root lane is occupied (MAX_WAITING_PER_ACCOUNT operations
 *    wait): refused before any prompt.
 */
export type LaneAllocation =
  | { kind: 'lane'; key: bigint; reusesDropped: boolean; othersWaiting: boolean }
  | { kind: 'full' };

/**
 * The root lane for a parallel-eligible send, from the class of each root
 * lane (index = nonce key, MAX_WAITING_PER_ACCOUNT entries; a missing entry
 * counts as 'occupied', the stricter side):
 *  1. the lowest lane whose class is 'dropped' (reusing its place is what
 *     invalidates the dropped operation);
 *  2. else the lowest 'free' lane (so a user who never sends in parallel
 *     always gets lane 0, as before this slice);
 *  3. else 'full'.
 * `legacyOccupied`: an occupying record stored before records carried a
 * nonce (its lane is not known, ./lanes.ts recordIsOnLane counts it on every
 * owner lane): lane 0 is returned, so the operation behaves exactly as
 * before this slice and the p29-G guard decides.
 */
export function allocateRootLane(
  classes: readonly RootLaneClass[],
  options: { legacyOccupied?: boolean } = {},
): LaneAllocation {
  const classOf = (i: number): RootLaneClass => classes[i] ?? 'occupied';
  const othersWaiting = (key: number) =>
    Array.from({ length: MAX_WAITING_PER_ACCOUNT }, (_v, i) => i).some((i) => i !== key && classOf(i) === 'occupied');
  if (options.legacyOccupied === true) return { kind: 'lane', key: ROOT_LANE_KEY, reusesDropped: false, othersWaiting: othersWaiting(0) };
  for (let i = 0; i < MAX_WAITING_PER_ACCOUNT; i++) {
    if (classOf(i) === 'dropped') return { kind: 'lane', key: BigInt(i), reusesDropped: true, othersWaiting: othersWaiting(i) };
  }
  for (let i = 0; i < MAX_WAITING_PER_ACCOUNT; i++) {
    if (classOf(i) === 'free') return { kind: 'lane', key: BigInt(i), reusesDropped: false, othersWaiting: othersWaiting(i) };
  }
  return { kind: 'full' };
}

/**
 * Slice p31-3: whether a session revocation must be placed on the lane of an
 * earlier operation of the same permission (its installation, or an earlier
 * revocation), given that operation's state (laneRecordState). True while
 * that operation may still be included: waiting, held, dropped (it can still
 * be included until another operation takes its place) and both unchecked
 * states. False only once it can never be included again: 'included',
 * 'moved-past' (included, or its place used) and 'place-used'.
 *
 * WHY. Operations of one lane are included strictly in the order of their
 * sequence (THE MODEL above), operations of different lanes in no fixed
 * order. A revocation included before the installation of its permission
 * could find nothing to remove, and the installation could then take effect:
 * the session key would work after the user was told it was revoked. What
 * Kernel does with an uninstall of a permission that was never installed is
 * not established in this repository, so the rule takes the safe side
 * whichever it is. On the
 * same lane the revocation either comes after the installation or takes its
 * place, in which case the installation can never be included.
 */
export function revocationMustFollow(state: LaneRecordState): boolean {
  return !(state === 'included' || state === 'moved-past' || state === 'place-used');
}

/**
 * Slice p31-3: the allocation of a revocation that must follow an earlier
 * operation on root lane `key` (revocationMustFollow): that lane, whatever
 * its class, as "Send again" takes its pinned lane. `reusesDropped` when the
 * lane's class is 'dropped' (the revocation then takes the dropped
 * operation's place), `othersWaiting` when another root lane is occupied.
 * When the lane is occupied, the guard (assertAaLaneFree) refuses the
 * revocation before anything is signed, so it waits behind that operation
 * instead of going out beside it.
 */
export function followRootLane(classes: readonly RootLaneClass[], key: bigint): Extract<LaneAllocation, { kind: 'lane' }> {
  const i = Number(key);
  const classOf = (j: number): RootLaneClass => classes[j] ?? 'occupied';
  return {
    kind: 'lane',
    key,
    reusesDropped: classOf(i) === 'dropped',
    othersWaiting: Array.from({ length: MAX_WAITING_PER_ACCOUNT }, (_v, j) => j).some((j) => j !== i && classOf(j) === 'occupied'),
  };
}

/**
 * What one operation of this phone sets aside while it waits (the record's
 * `reserve`, pending-transactions.ts): `native` is the coin it sends plus its
 * displayed worst-case fee (0 for the fee when a paymaster pays it), in wei;
 * `tokens` what it spends of each token (lower-case contract → base units),
 * a token-paid fee's worst case included.
 */
export interface LaneReservation {
  native: bigint;
  tokens: ReadonlyMap<string, bigint>;
}

/** No reservation at all. */
export const NO_RESERVATION: LaneReservation = { native: 0n, tokens: new Map() };

/**
 * The reservation a record stores, or null when it stores none (every record
 * written before this slice, and operations that send nothing and pay no
 * fee of their own). The registry's strict parse has already checked the
 * shape; anything unreadable here counts as no reservation.
 */
export function recordReservation(record: Pick<PendingUserOpRecord, 'reserve'>): LaneReservation | null {
  const r = record.reserve;
  if (!r) return null;
  try {
    const tokens = new Map<string, bigint>();
    for (const t of r.tokens) tokens.set(t.contract.toLowerCase(), (tokens.get(t.contract.toLowerCase()) ?? 0n) + BigInt(t.amount));
    return { native: BigInt(r.native), tokens };
  } catch {
    return null;
  }
}

/**
 * True when a record in `state` no longer sets anything aside: it was
 * included ('included', or 'moved-past', which means included or its place
 * used), its place was used by another operation ('place-used'), or it is
 * 'dropped' (the approved rule: a reservation ends when its record is
 * included, place-used or dropped). Every other state keeps it, the
 * unchecked ones included (the stricter side).
 */
export function reservationEnded(state: LaneRecordState): boolean {
  return state === 'included' || state === 'moved-past' || state === 'place-used' || state === 'dropped';
}

/**
 * The sum of what this phone's records set aside, over the records whose
 * reservation has not ended, leaving out the records on `exceptKey` (the
 * lane the new operation itself goes out on: a record still occupying it
 * makes the guard refuse the new one anyway, and one that does not occupy it
 * holds nothing the new operation could add to). A record without a stored
 * nonce has no known lane and is never left out.
 */
export function sumReservations(
  entries: readonly { record: Pick<PendingUserOpRecord, 'reserve' | 'nonceKey' | 'nonce'>; state: LaneRecordState }[],
  exceptKey: bigint | null,
): LaneReservation {
  let native = 0n;
  const tokens = new Map<string, bigint>();
  for (const { record, state } of entries) {
    if (reservationEnded(state)) continue;
    const own = recordLaneNonce(record);
    if (exceptKey !== null && own !== null && own.key === exceptKey) continue;
    const r = recordReservation(record);
    if (!r) continue;
    native += r.native;
    for (const [contract, amount] of r.tokens) tokens.set(contract, (tokens.get(contract) ?? 0n) + amount);
  }
  return { native, tokens };
}

/** `balance` less `reserved`, never below zero. */
export function availableAfterReservation(balance: bigint, reserved: bigint): bigint {
  return balance > reserved ? balance - reserved : 0n;
}
