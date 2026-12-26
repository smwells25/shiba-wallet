import { AsyncStorage, readStoreItem, writeStoreItem, removeStoreItem, STORE_KEYS } from './store-keys.ts';
// Explicit .ts extensions: scripts/check-pending.mjs and the live scratch
// script load this module under Node's type stripping, which resolves
// relative specifiers literally. Type-only imports are erased, so this module
// has no runtime dependency on send.ts (send.ts imports THIS module, and the
// graph must stay a DAG).
import type { KeyValueStore } from './tokens.ts';
import type { EvmSendQuote } from './send.ts';
import type { AaOperationKind, AaOperationSentEvent, AaSendQuote } from './aa.ts';
import { base58 } from '@scure/base';
import { formatUnits } from './balances.ts';
import { t } from '../i18n/index.ts';

/**
 * Stuck and failed transactions (feature 95, the transaction half): the
 * registry of transactions this wallet broadcast from a regular account that
 * are not yet known to be included, the replacement fee rule, and the
 * resolution of a nonce once something is included.
 *
 * WHY A REGISTRY. Activity is built from a history indexer
 * (alchemy_getAssetTransfers) or from token logs, and both list only
 * transactions that are already in a block; a transaction waiting in the
 * node's pool appears nowhere. The wallet therefore remembers, on this phone
 * only, what it broadcast: the fields needed to rebuild the same
 * transaction with higher fees (chain, hash, nonce, from, to, value, data,
 * gas limit, fees, the time it was sent). Nothing secret is stored — these
 * are the fields of a transaction that is already public in the mempool —
 * and the signing key is never involved.
 *
 * THE REPLACEMENT RULE (read from the clients' sources; see the two
 * functions below). A transaction with the same sender and nonce replaces
 * the pooled one only when BOTH its max fee per gas and its max priority fee
 * per gas clear a 10% bump:
 *  - go-ethereum, core/txpool/legacypool/list.go at commit 3a6c2e3b
 *    (master, 2026-10-10), lines 303–325 (list.Add): rejected when
 *    `old.GasFeeCapCmp(tx) >= 0 || old.GasTipCapCmp(tx) >= 0` (each must be
 *    STRICTLY higher) or when either is below
 *    `old * (100 + priceBump) / 100` (integer division, i.e. rounded down);
 *    legacypool.go lines 147 and 163 set PriceBump to 10 by default, and
 *    line 767 returns txpool.ErrReplaceUnderpriced ("replacement
 *    transaction underpriced", errors.go line 43).
 *  - reth, crates/transaction-pool/src/config.rs at commit 1a4dbbe1 (main,
 *    2026-10-11), lines 24 and 227–255: DEFAULT_PRICE_BUMP = 10 and the
 *    required fee is `existing * (100 + bump)` divided by 100 ROUNDED UP
 *    (div_ceil), for the max fee and (when both are non-zero) the priority
 *    fee.
 * The wallet's Sepolia default endpoint balances reth and geth backends
 * (phase 18), so the minimum used here satisfies both:
 * max(old + 1, ceil(old × 110 / 100)).
 *
 * The "cancel" idiom is the same rule applied to a different transaction:
 * a transfer of 0 to the account's own address with the same nonce and
 * bumped fees. Whichever of the two a block includes first uses the nonce;
 * the other can then never be included.
 *
 * SMART ACCOUNTS. A UserOperation is not replaceable by this wallet: see
 * SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE and checkUserOperation below.
 *
 * STORE DISCIPLINE (as the notes and contacts stores): one versioned JSON
 * document under PENDING_TX_KEY, strictly re-validated on every read. A
 * document that cannot be parsed, has an unknown version, or holds any
 * record that fails validation is READ-ONLY: the valid records are still
 * shown, every write is refused (recording after a broadcast is skipped,
 * never thrown), and "Reset the pending list" clears it. Writes go through
 * one queue per store.
 *
 * Free of React Native imports apart from AsyncStorage (the default store),
 * so the check scripts run it under plain Node with an in-memory store.
 */

/** AsyncStorage key of the registry. */
export const PENDING_TX_KEY = STORE_KEYS.pendingTx.name;
const STORE_VERSION = 1;

/**
 * At most this many records are kept (judgement). go-ethereum guarantees an
 * account 16 executable pool slots by default (legacypool.go AccountSlots),
 * so 64 covers several accounts on several networks with room for their
 * replacements. Over the cap, the oldest RESOLVED notices and replacement
 * markers go first, then the
 * oldest pending records; dropping a pending record only removes the
 * wallet's ability to speed it up from Activity, it changes nothing on-chain.
 */
export const MAX_PENDING_RECORDS = 64;

/**
 * A resolved notice ("Replaced by …", "Cancelled") is shown this long
 * (judgement: one day); after that it becomes a ReplacementMarker, which
 * keeps the Activity row's line until the cap evicts it.
 */
export const RESOLVED_KEEP_MS = 24 * 60 * 60 * 1000;

/** The pools' replacement bump (go-ethereum and reth default; see the file comment). */
export const PRICE_BUMP_PERCENT = 10n;

/**
 * A smart-account operation whose bundler has neither a receipt nor the
 * operation itself for this long is offered "Send again" (judgement: ten
 * minutes — about fifty Ethereum blocks; a bundler normally includes or
 * refuses an operation within a few blocks).
 */
export const USEROP_UNKNOWN_AFTER_MS = 10 * 60 * 1000;

/** How often the open Activity screen re-reads pending transactions (judgement). */
export const PENDING_POLL_MS = 15_000;

/**
 * How many smart-account operations one re-read asks the bundler about
 * (pass p24-solhist finding 6; judgement). Each check is at most two bundler
 * requests (the receipt, then the operation), so a re-read every
 * PENDING_POLL_MS makes at most six; the operations are taken in turn,
 * oldest first, so more than three are all reached within a few re-reads.
 */
export const PENDING_USEROP_CHECKS_PER_REFRESH = 3;

export type ReplacementAction = 'speed-up' | 'cancel';

/** One transaction this wallet broadcast from a regular (EOA) account. */
export interface PendingTxRecord {
  kind: 'tx';
  /** CAIP-2 id, e.g. 'eip155:11155111'. */
  chain: string;
  /** Lower-case 0x + 64 hex transaction hash. */
  hash: string;
  /** Decimal nonce. */
  nonce: string;
  /** Lower-case 0x + 40 hex sender. */
  from: string;
  /** Lower-case 0x + 40 hex recipient (the account itself for a cancellation). */
  to: string;
  /** Decimal wei. */
  value: string;
  /** Lower-case 0x calldata ('0x' when none). */
  data: string;
  /** Decimal wei per gas. */
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  /** Decimal gas. */
  gasLimit: string;
  /**
   * Unix milliseconds when it was handed to the node (since phase 23 item 8
   * the record is written just BEFORE the broadcast request).
   */
  sentAt: number;
  /** 'send' for the wallet's ordinary transaction, else the replacement's action. */
  action: 'send' | ReplacementAction;
  /** The hash this one replaced (null for an ordinary send). */
  replaces: string | null;
}

/**
 * A smart-account operation the bundler accepted from this wallet: from the
 * Send screen (since phase 19) and, since phase 20 item 3, from every other
 * submission path (aa.ts AaOperationSentEvent).
 */
export interface PendingUserOpRecord {
  kind: 'userop';
  chain: string;
  /** Lower-case 0x + 64 hex. */
  userOpHash: string;
  /** Lower-case smart-account address. */
  sender: string;
  /** Lower-case owner EOA (the account the Activity list belongs to). */
  owner: string;
  sentAt: number;
  /**
   * What "Send again" pre-fills (a plain native or token send from the
   * Send screen); null when the operation cannot be refilled.
   */
  resend: {
    recipient: string;
    /** Decimal base units. */
    amount: string;
    decimals: number;
    symbol: string;
    /** CAIP-19 id of a tracked token; null for the network's coin. */
    tokenId: string | null;
  } | null;
  /**
   * Where it was submitted from (aa.ts AaOperationKind). Absent in records
   * stored before phase 20, which only the Send screen wrote: read as 'send'
   * (userOpOrigin).
   */
  origin?: AaOperationKind;
  /**
   * Pass p28-emu2: present, and then always 'pre-checked', only when the
   * operation's gas limits came from the estimate checked before the device
   * prompt because the bundler's send-time estimate was impossible (aa.ts
   * AaOperationSentEvent.gasEstimate). Absent in every other record, and in
   * all records stored before it existed. Activity's pending card says so.
   */
  gasEstimate?: 'pre-checked';
  /**
   * Phase 29 item 2 (slice p29-G): the EntryPoint nonce the operation was
   * signed for, taken from the signed operation itself when the record is
   * written just before the broadcast (aa.ts submitWithPendingRecord, the
   * engine's beforeSend hook): `nonceKey` is its lane (the upper 192 bits,
   * decimal) and `nonce` the full uint256 (decimal), so `nonce >> 64` equals
   * `nonceKey`. Both present or both absent: absent in every record stored
   * before this slice, and in a record written only after acceptance whose
   * before-broadcast record could not be written. wallet/lanes.ts reads them.
   */
  nonceKey?: string;
  nonce?: string;
  /**
   * Slice p29-H: what the operation sets aside while it waits, so a send made
   * beside it cannot spend the same funds (wallet/lanes.ts sumReservations):
   * `native` is the coin its calls send plus its displayed worst-case fee (0
   * for the fee when a paymaster pays it), in wei; `tokens` what it spends of
   * each token (lower-case contract, base units), a token-paid fee's worst
   * case included. Decimal strings, at most MAX_RESERVED_TOKENS tokens, each
   * contract once. Absent in every record stored before this slice (which
   * then sets nothing aside), and when the operation sends nothing and pays
   * no fee of its own.
   */
  reserve?: StoredReservation;
}

/** PendingUserOpRecord.reserve as stored (slice p29-H). */
export interface StoredReservation {
  native: string;
  tokens: { contract: string; amount: string }[];
}

/** The most tokens one stored reservation names (a token send whose fee is paid in another token names two). */
export const MAX_RESERVED_TOKENS = 4;

/** Every submission path a stored record may name (the strict parse accepts only these). */
export const USEROP_ORIGINS: readonly AaOperationKind[] = [
  'send',
  'swap',
  'staking',
  'session-setup',
  'session-op',
  'recurring-payment',
  'dca-swap',
  'walletconnect',
  'browser',
  'multisig',
  'bridge',
  // Phase 26 item 2 (the Lend screen). Listed before 'cold-aa' so the lines
  // check-cold-aa's mutant reads ('cold-aa', 'handle', 'other') stay together.
  'lending',
  'cold-aa',
  'handle',
  'other',
];

/** Where a stored operation came from; records written before phase 20 came from Send. */
export function userOpOrigin(record: Pick<PendingUserOpRecord, 'origin'>): AaOperationKind {
  return record.origin ?? 'send';
}

/**
 * What happened to a nonce that had more than one broadcast, kept briefly
 * for display: a speed-up included ('replaced'), a cancellation included
 * ('cancelled'), the original included although a speed-up or cancellation
 * was sent ('original-first'), or — pass p22b — one ordinary send included
 * while another ordinary send with the same nonce was never included
 * ('superseded': for example a stuck minimum-fee rehearsal followed by a
 * fresh send that reused its nonce).
 */
export type ResolvedOutcome = 'replaced' | 'cancelled' | 'original-first' | 'superseded';

const RESOLVED_OUTCOMES: readonly ResolvedOutcome[] = ['replaced', 'cancelled', 'original-first', 'superseded'];

export interface ResolvedRecord {
  kind: 'resolved';
  chain: string;
  from: string;
  nonce: string;
  outcome: ResolvedOutcome;
  /** The hash a block included. */
  minedHash: string;
  /** Decimal block number. */
  block: string;
  /** False when the included transaction reverted; null when no receipt was returned. */
  success: boolean | null;
  /**
   * The transaction the included one stands in for: for 'replaced' and
   * 'cancelled' the ordinary send its replacement chain started from; for
   * 'original-first' the original itself (= minedHash); for 'superseded' the
   * ordinary send that will never be included.
   */
  original: string;
  /** Every hash broadcast for this nonce, oldest first. */
  hashes: string[];
  /** Unix milliseconds. */
  resolvedAt: number;
}

/**
 * What stays of a resolved nonce once its notice is no longer shown (the
 * user tapped Dismiss, or the notice is older than RESOLVED_KEEP_MS): only
 * the facts the Activity row of the included transaction needs for its
 * "Speed-up of …" / "Cancellation of …" line (replacementRowLine). Before
 * pass p21e the whole record was deleted on Dismiss, so that line vanished
 * from Activity once the notice was dismissed. A marker shows no notice. It
 * stays until the registry's cap (MAX_PENDING_RECORDS) evicts it — markers
 * and notices go first, oldest first — or the pending list is reset or the
 * wallet wiped; after that the row has no such line.
 */
export interface ReplacementMarker {
  kind: 'marker';
  chain: string;
  from: string;
  nonce: string;
  outcome: ResolvedOutcome;
  /** The hash a block included (the row the line belongs to). */
  minedHash: string;
  /** The wallet's original transaction for this nonce. */
  original: string;
  /** Unix milliseconds when the notice stopped being shown. */
  markedAt: number;
}

/**
 * A Solana token transfer this wallet broadcast from the Solana token send
 * (phase 25 item 0b; wallet/spl-tokens.ts runSplSend), written just BEFORE
 * the transaction is handed to the node, as the EVM paths are since phase
 * 23 item 8. Keyed by its signature (base58 of the fee payer's 64-byte
 * signature, which Solana uses as the transaction id and sendTransaction
 * returns). Nothing secret: these are the fields of a transaction that is
 * public once sent. A Solana transaction has no account nonce to replace it
 * under, so there is no speed-up or cancellation: the record only waits to
 * learn whether a block included it (SOLANA_NO_REPLACEMENT_SENTENCE).
 */
export interface PendingSolanaRecord {
  kind: 'solana';
  /** CAIP-2 id of the Solana network ('solana:' + the first 32 characters of the genesis hash). */
  chain: string;
  /** Base58 transaction signature (decodes to 64 bytes). */
  signature: string;
  /** Base58 owner address that signed and paid (decodes to 32 bytes). */
  sender: string;
  /** Base58 token mint (decodes to 32 bytes). */
  mint: string;
  /** Decimal base units sent (more than 0). */
  amount: string;
  /** The mint's decimals as the quote read them (0–255). */
  decimals: number;
  /** The tracked token's symbol, for the card's sentence. */
  symbol: string;
  /** Base58 recipient OWNER address (not its token account). */
  recipient: string;
  /** Unix milliseconds just before the broadcast request. */
  sentAt: number;
}

export type PendingRecord = PendingTxRecord | PendingUserOpRecord | ResolvedRecord | ReplacementMarker | PendingSolanaRecord;

export interface PendingRegistry {
  records: PendingRecord[];
  /** True when the stored document could not be fully read; writes are refused. */
  readOnly: boolean;
}

/** The store: AsyncStorage satisfies it; removeItem is used by the reset when present. */
export type PendingStore = KeyValueStore & { removeItem?: (key: string) => Promise<void> };

/** Refusal for a write to a damaged registry. */
export const PENDING_READ_ONLY_MESSAGE =
  'The list of pending transactions on this phone could not be read, so it was not changed. ' +
  'Reset the pending list on the Activity screen to start a new one; nothing on the network changes.';

// ---------------------------------------------------------------------------
// The replacement fee rule
// ---------------------------------------------------------------------------

/**
 * The smallest fee a replacement may carry for one fee field: strictly above
 * the pooled one (go-ethereum) and at least 10% above it, rounded UP (reth;
 * go-ethereum's rounded-down threshold is then met too). Exact bigint.
 */
export function bumpedMinimum(old: bigint): bigint {
  if (old < 0n) throw new Error('A fee cannot be negative.');
  const ceilBump = (old * (100n + PRICE_BUMP_PERCENT) + 99n) / 100n;
  const plusOne = old + 1n;
  return ceilBump > plusOne ? ceilBump : plusOne;
}

/**
 * True when (maxFee, maxPriority) would replace (oldMaxFee, oldPriority)
 * under BOTH clients' rules (the check the pools make, mirrored exactly).
 */
export function meetsReplacementRule(
  old: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  next: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
): boolean {
  return (
    next.maxFeePerGas >= bumpedMinimum(old.maxFeePerGas) &&
    next.maxPriorityFeePerGas >= bumpedMinimum(old.maxPriorityFeePerGas)
  );
}

export interface ReplacementFees {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /** The bumped minimums over the pooled transaction. */
  minimum: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
  /** The node's current suggestion that was compared with them. */
  suggested: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
}

/**
 * Fees for a replacement: per field, the larger of the bumped minimum over
 * the transaction now in the pool (`pooled`: the highest fees broadcast for
 * this nonce so far) and the node's current suggestion. A transaction's
 * priority fee may not exceed its max fee (EIP-1559: "maxPriorityFeePerGas
 * <= maxFeePerGas"), so the max fee is raised to the priority fee when the
 * suggestion's priority is the larger figure.
 */
export function replacementFees(
  pooled: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  suggested: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
): ReplacementFees {
  const minimum = {
    maxFeePerGas: bumpedMinimum(pooled.maxFeePerGas),
    maxPriorityFeePerGas: bumpedMinimum(pooled.maxPriorityFeePerGas),
  };
  const maxPriorityFeePerGas =
    suggested.maxPriorityFeePerGas > minimum.maxPriorityFeePerGas
      ? suggested.maxPriorityFeePerGas
      : minimum.maxPriorityFeePerGas;
  let maxFeePerGas = suggested.maxFeePerGas > minimum.maxFeePerGas ? suggested.maxFeePerGas : minimum.maxFeePerGas;
  if (maxFeePerGas < maxPriorityFeePerGas) maxFeePerGas = maxPriorityFeePerGas;
  return {
    maxFeePerGas,
    maxPriorityFeePerGas,
    minimum,
    suggested: { maxFeePerGas: suggested.maxFeePerGas, maxPriorityFeePerGas: suggested.maxPriorityFeePerGas },
  };
}

/** The highest fees broadcast for one nonce (what the pool holds if it holds any of them). */
export function pooledFees(group: readonly PendingTxRecord[]): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  let maxFeePerGas = 0n;
  let maxPriorityFeePerGas = 0n;
  for (const r of group) {
    const fee = BigInt(r.maxFeePerGas);
    const tip = BigInt(r.maxPriorityFeePerGas);
    if (fee > maxFeePerGas) maxFeePerGas = fee;
    if (tip > maxPriorityFeePerGas) maxPriorityFeePerGas = tip;
  }
  return { maxFeePerGas, maxPriorityFeePerGas };
}

/**
 * What a replacement counts against the app's spending limits: its network
 * fee, never its value. A speed-up re-sends a value that was already counted
 * when the original was accepted (only one of the two can ever be included),
 * and a cancellation sends 0. The fee is counted in full, as for any send
 * (it matters only for a limit on the network's coin with "count network
 * fees" on); this is conservative, because at most one of the fees for a
 * nonce is ever paid.
 */
export function replacementSpendingInput(quote: Pick<EvmSendQuote, 'fee'> & { from: string }): {
  spender: string;
  calls: { to: string; value: bigint }[];
  fee: bigint;
} {
  return { spender: quote.from, calls: [], fee: quote.fee };
}

/** The biometric prompt for each action. */
export function replacementPromptTitle(action: ReplacementAction): string {
  return action === 'speed-up' ? 'Approve speeding up the transaction' : 'Approve cancelling the transaction';
}

// ---------------------------------------------------------------------------
// User-facing sentences
// ---------------------------------------------------------------------------

export function alreadyIncludedSentence(block: bigint | string): string {
  return `This transaction is already included in block ${block.toString()}.`;
}

export function nonceUsedSentence(nonce: bigint | string): string {
  return (
    `This transaction is no longer pending: the network already counts a transaction with nonce ${nonce.toString()} ` +
    'from this account, but did not return a receipt for any transaction this wallet sent with that nonce. ' +
    'It may have been replaced outside this wallet. Nothing was signed.'
  );
}

export const ORIGINAL_MINED_FIRST_SENTENCE =
  'The original transaction was included before the replacement; the replacement will be rejected by the network.';

export const REPLACEMENT_UNDERPRICED_SENTENCE =
  'The network refused the replacement because its fees were not high enough to replace the pending ' +
  'transaction (each fee must be at least 10% higher). Nothing else was sent. Review again to price it afresh.';

export const REPLACEMENT_QUOTE_USED =
  'This replacement was already submitted once with these fees. Nothing was signed; review it again so it is ' +
  'priced afresh.';

export const REPLACEMENT_FEES_STALE =
  'Another transaction for this nonce was sent since this replacement was priced, so its fees are no longer ' +
  'high enough to replace it. Nothing was signed; review it again.';

export const CANCEL_EXPLAINER =
  'Cancelling sends 0 to your own address with the same nonce and a higher fee. If a block includes the ' +
  'cancellation first, the original transaction can never be included. You pay the network fee of whichever ' +
  'one is included. It can fail: if the original is included first, the cancellation is rejected.';

export const SPEED_UP_EXPLAINER =
  'Speeding up signs the same transaction again — same nonce, recipient, amount, data and gas limit — with ' +
  'higher fees. Only one of the two can be included; you pay the network fee of that one.';

export function cancelRiskLine(address: string): string {
  return `This cancellation sends 0 to yourself (${address}), the account it comes from. Only the network fee is paid.`;
}

export const REPLACEMENT_SPENDING_NOTE =
  "Spending limits: the amount is not counted again (it was counted when the original was sent); this " +
  "replacement's network fee is counted like any send.";

export const SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE =
  'A smart-account operation cannot be sped up or cancelled from this wallet. Once the bundler accepted it, ' +
  'the bundler holds it and the account’s EntryPoint nonce decides what runs; replacing it would mean asking ' +
  'the same bundler to accept a new operation with the same nonce and fees at least 10% higher, which this ' +
  'wallet does not attempt.';

/**
 * Whether the card still shows SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE: only
 * while the operation may still be pending. Once the status reads
 * "Included …" there is nothing left to speed up or cancel (pass p20b
 * finding 10).
 */
export function userOpShowsNoReplacementSentence(status: Pick<UserOpStatus, 'state'> | null | undefined): boolean {
  // Slice p29-G: nor once its place was used (it can never be included).
  return status?.state !== 'included' && status?.state !== 'place-used';
}

export const USEROP_RESEND_OFFER =
  'The bundler has had no record of this operation for more than 10 minutes, so it was most likely dropped. ' +
  'You can send it again: the Send screen opens filled in and quotes it afresh; nothing is sent until you ' +
  'confirm. Turn on the smart account there to send it from the smart account again.';

export const USEROP_RESEND_LINE =
  'Filled in again from a smart-account operation the bundler no longer knows. Review it; nothing is sent until you confirm.';

// ---------------------------------------------------------------------------
// Validation and the store
// ---------------------------------------------------------------------------

const HASH = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const DATA = /^0x(?:[0-9a-f]{2})*$/;
const DECIMAL = /^(?:0|[1-9][0-9]*)$/;
const CHAIN = /^eip155:[1-9][0-9]*$/;
const MAX_DATA_HEX = 2 + 2 * 131072; // 128 KiB of calldata (go-ethereum's txMaxSize)

function isTime(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

function validTx(r: Record<string, unknown>): PendingTxRecord | null {
  const keys = [
    'kind', 'chain', 'hash', 'nonce', 'from', 'to', 'value', 'data',
    'maxFeePerGas', 'maxPriorityFeePerGas', 'gasLimit', 'sentAt', 'action', 'replaces',
  ];
  if (Object.keys(r).length !== keys.length || !keys.every((k) => k in r)) return null;
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : null);
  const chain = s('chain');
  const hash = s('hash');
  const from = s('from');
  const to = s('to');
  const data = s('data');
  if (!chain || !CHAIN.test(chain) || !hash || !HASH.test(hash) || !from || !ADDRESS.test(from)) return null;
  if (!to || !ADDRESS.test(to) || !data || !DATA.test(data) || data.length > MAX_DATA_HEX) return null;
  for (const k of ['nonce', 'value', 'maxFeePerGas', 'maxPriorityFeePerGas', 'gasLimit']) {
    const v = s(k);
    if (!v || !DECIMAL.test(v)) return null;
  }
  if (BigInt(r.maxPriorityFeePerGas as string) > BigInt(r.maxFeePerGas as string)) return null;
  if (!isTime(r.sentAt)) return null;
  if (r.action !== 'send' && r.action !== 'speed-up' && r.action !== 'cancel') return null;
  const replaces = r.replaces;
  if (r.action === 'send' ? replaces !== null : typeof replaces !== 'string' || !HASH.test(replaces)) return null;
  if (r.action === 'cancel' && (to !== from || r.value !== '0' || data !== '0x')) return null;
  return r as unknown as PendingTxRecord;
}

function validUserOp(r: Record<string, unknown>): PendingUserOpRecord | null {
  // Records stored before phase 20 have no `origin`; newer ones have exactly
  // one more key, which must name a known submission path.
  const keys = ['kind', 'chain', 'userOpHash', 'sender', 'owner', 'sentAt', 'resend'];
  if ('origin' in r) {
    if (typeof r.origin !== 'string' || !(USEROP_ORIGINS as readonly string[]).includes(r.origin)) return null;
    keys.push('origin');
  }
  // Pass p28-emu2: one more optional key, whose only value is 'pre-checked'.
  if ('gasEstimate' in r) {
    if (r.gasEstimate !== 'pre-checked') return null;
    keys.push('gasEstimate');
  }
  // Slice p29-G: the nonce pair, both or neither, consistent with each other.
  // A malformed pair fails the record like any other malformed field, so the
  // registry turns read-only (parseRegistry), as for every damaged record.
  if ('nonceKey' in r || 'nonce' in r) {
    if (!validNoncePair(r.nonceKey, r.nonce)) return null;
    keys.push('nonceKey', 'nonce');
  }
  // Slice p29-H: one more optional key, checked as strictly as the rest.
  if ('reserve' in r) {
    if (!validReservation(r.reserve)) return null;
    keys.push('reserve');
  }
  if (Object.keys(r).length !== keys.length || !keys.every((k) => k in r)) return null;
  if (typeof r.chain !== 'string' || !CHAIN.test(r.chain)) return null;
  if (typeof r.userOpHash !== 'string' || !HASH.test(r.userOpHash)) return null;
  if (typeof r.sender !== 'string' || !ADDRESS.test(r.sender)) return null;
  if (typeof r.owner !== 'string' || !ADDRESS.test(r.owner)) return null;
  if (!isTime(r.sentAt)) return null;
  const resend = r.resend;
  if (resend !== null) {
    if (typeof resend !== 'object' || Array.isArray(resend)) return null;
    const x = resend as Record<string, unknown>;
    const rk = ['recipient', 'amount', 'decimals', 'symbol', 'tokenId'];
    if (Object.keys(x).length !== rk.length || !rk.every((k) => k in x)) return null;
    if (typeof x.recipient !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(x.recipient)) return null;
    if (typeof x.amount !== 'string' || !DECIMAL.test(x.amount)) return null;
    if (typeof x.decimals !== 'number' || !Number.isInteger(x.decimals) || x.decimals < 0 || x.decimals > 36) return null;
    if (typeof x.symbol !== 'string' || x.symbol.length === 0 || x.symbol.length > 32) return null;
    if (x.tokenId !== null && (typeof x.tokenId !== 'string' || x.tokenId.length > 200)) return null;
  }
  return r as unknown as PendingUserOpRecord;
}

/** The largest uint192 (a nonce key) and uint256 (a full nonce). */
const MAX_UINT192 = (1n << 192n) - 1n;
const MAX_UINT256 = (1n << 256n) - 1n;

/**
 * A stored nonce pair (PendingUserOpRecord.nonceKey / nonce): two canonical
 * decimal strings, the key a uint192, the nonce a uint256 whose upper 192
 * bits are the key (EntryPoint v0.7: `key << 64 | sequence`).
 */
function validNoncePair(nonceKey: unknown, nonce: unknown): boolean {
  if (typeof nonceKey !== 'string' || typeof nonce !== 'string') return false;
  if (!DECIMAL.test(nonceKey) || !DECIMAL.test(nonce) || nonceKey.length > 78 || nonce.length > 78) return false;
  const key = BigInt(nonceKey);
  const full = BigInt(nonce);
  return key <= MAX_UINT192 && full <= MAX_UINT256 && full >> 64n === key;
}

/**
 * A stored reservation (PendingUserOpRecord.reserve, slice p29-H): exactly the
 * keys `native` and `tokens`; `native` a canonical decimal uint256; `tokens`
 * an array of at most MAX_RESERVED_TOKENS entries, each exactly `contract`
 * (a lower-case address, no contract twice) and `amount` (a canonical
 * decimal uint256 above zero); and something set aside (a native amount above
 * zero or at least one token), since an empty reservation is never stored.
 */
function validReservation(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).length !== 2 || !('native' in r) || !('tokens' in r)) return false;
  const uint = (v: unknown): v is string => typeof v === 'string' && DECIMAL.test(v) && v.length <= 78 && BigInt(v) <= MAX_UINT256;
  if (!uint(r.native)) return false;
  if (!Array.isArray(r.tokens) || r.tokens.length > MAX_RESERVED_TOKENS) return false;
  const seen = new Set<string>();
  for (const t of r.tokens as unknown[]) {
    if (typeof t !== 'object' || t === null || Array.isArray(t)) return false;
    const x = t as Record<string, unknown>;
    if (Object.keys(x).length !== 2 || typeof x.contract !== 'string' || !ADDRESS.test(x.contract) || seen.has(x.contract)) return false;
    if (!uint(x.amount) || x.amount === '0') return false;
    seen.add(x.contract);
  }
  return r.native !== '0' || r.tokens.length > 0;
}

/**
 * The record's reservation from what an operation sets aside (slice p29-H),
 * or nothing when it sets nothing aside or anything is out of range, so a
 * record keeps its earlier shape rather than failing the strict parse.
 * Amounts of the same token are added together; zero token amounts are left
 * out.
 */
export function reservationOf(
  reserve: { native: bigint; tokens: readonly { contract: string; amount: bigint }[] } | undefined,
): { reserve: StoredReservation } | Record<string, never> {
  if (!reserve || typeof reserve.native !== 'bigint' || reserve.native < 0n || reserve.native > MAX_UINT256) return {};
  const tokens = new Map<string, bigint>();
  for (const t of reserve.tokens) {
    if (typeof t.amount !== 'bigint' || t.amount < 0n || typeof t.contract !== 'string') return {};
    const contract = t.contract.toLowerCase();
    if (!ADDRESS.test(contract)) return {};
    if (t.amount > 0n) tokens.set(contract, (tokens.get(contract) ?? 0n) + t.amount);
  }
  if (tokens.size > MAX_RESERVED_TOKENS || [...tokens.values()].some((v) => v > MAX_UINT256)) return {};
  if (reserve.native === 0n && tokens.size === 0) return {};
  return {
    reserve: {
      native: reserve.native.toString(),
      tokens: [...tokens].map(([contract, amount]) => ({ contract, amount: amount.toString() })),
    },
  };
}

/**
 * The record's nonce pair from an operation's full nonce (slice p29-G), or
 * nothing when it is absent or out of range, so a record keeps its earlier
 * shape rather than failing the strict parse.
 */
export function noncePairOf(nonce: bigint | undefined): { nonceKey: string; nonce: string } | Record<string, never> {
  if (typeof nonce !== 'bigint' || nonce < 0n || nonce > MAX_UINT256) return {};
  return { nonceKey: (nonce >> 64n).toString(), nonce: nonce.toString() };
}

function validResolved(r: Record<string, unknown>): ResolvedRecord | null {
  const keys = ['kind', 'chain', 'from', 'nonce', 'outcome', 'minedHash', 'block', 'success', 'original', 'hashes', 'resolvedAt'];
  if (Object.keys(r).length !== keys.length || !keys.every((k) => k in r)) return null;
  if (typeof r.chain !== 'string' || !CHAIN.test(r.chain)) return null;
  if (typeof r.from !== 'string' || !ADDRESS.test(r.from)) return null;
  if (typeof r.nonce !== 'string' || !DECIMAL.test(r.nonce)) return null;
  if (!RESOLVED_OUTCOMES.includes(r.outcome as ResolvedOutcome)) return null;
  if (typeof r.minedHash !== 'string' || !HASH.test(r.minedHash)) return null;
  if (typeof r.block !== 'string' || !DECIMAL.test(r.block)) return null;
  if (typeof r.success !== 'boolean' && r.success !== null) return null;
  if (typeof r.original !== 'string' || !HASH.test(r.original)) return null;
  if (!Array.isArray(r.hashes) || r.hashes.length < 2 || r.hashes.length > MAX_PENDING_RECORDS) return null;
  if (!r.hashes.every((h) => typeof h === 'string' && HASH.test(h))) return null;
  if (!r.hashes.includes(r.minedHash) || !r.hashes.includes(r.original)) return null;
  if (!isTime(r.resolvedAt)) return null;
  return r as unknown as ResolvedRecord;
}

function validMarker(r: Record<string, unknown>): ReplacementMarker | null {
  const keys = ['kind', 'chain', 'from', 'nonce', 'outcome', 'minedHash', 'original', 'markedAt'];
  if (Object.keys(r).length !== keys.length || !keys.every((k) => k in r)) return null;
  if (typeof r.chain !== 'string' || !CHAIN.test(r.chain)) return null;
  if (typeof r.from !== 'string' || !ADDRESS.test(r.from)) return null;
  if (typeof r.nonce !== 'string' || !DECIMAL.test(r.nonce)) return null;
  if (!RESOLVED_OUTCOMES.includes(r.outcome as ResolvedOutcome)) return null;
  if (typeof r.minedHash !== 'string' || !HASH.test(r.minedHash)) return null;
  if (typeof r.original !== 'string' || !HASH.test(r.original)) return null;
  if (!isTime(r.markedAt)) return null;
  return r as unknown as ReplacementMarker;
}

const SOLANA_CHAIN = /^solana:[1-9A-HJ-NP-Za-km-z]{32}$/;

/** True when the text is base58 that decodes to exactly `bytes` bytes. */
function isBase58Of(value: unknown, bytes: number): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 100) return false;
  try {
    return base58.decode(value).length === bytes;
  } catch {
    return false;
  }
}

function validSolana(r: Record<string, unknown>): PendingSolanaRecord | null {
  const keys = ['kind', 'chain', 'signature', 'sender', 'mint', 'amount', 'decimals', 'symbol', 'recipient', 'sentAt'];
  if (Object.keys(r).length !== keys.length || !keys.every((k) => k in r)) return null;
  if (typeof r.chain !== 'string' || !SOLANA_CHAIN.test(r.chain)) return null;
  if (!isBase58Of(r.signature, 64)) return null;
  if (!isBase58Of(r.sender, 32) || !isBase58Of(r.mint, 32) || !isBase58Of(r.recipient, 32)) return null;
  if (typeof r.amount !== 'string' || !DECIMAL.test(r.amount) || r.amount === '0') return null;
  if (typeof r.decimals !== 'number' || !Number.isInteger(r.decimals) || r.decimals < 0 || r.decimals > 255) return null;
  if (typeof r.symbol !== 'string' || r.symbol.length === 0 || r.symbol.length > 32) return null;
  if (!isTime(r.sentAt)) return null;
  return r as unknown as PendingSolanaRecord;
}

/** Strict validation of one stored record; null when anything is off. */
export function validateRecord(value: unknown): PendingRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (r.kind === 'tx') return validTx(r);
  if (r.kind === 'userop') return validUserOp(r);
  if (r.kind === 'resolved') return validResolved(r);
  if (r.kind === 'marker') return validMarker(r);
  if (r.kind === 'solana') return validSolana(r);
  return null;
}

/** Parses the stored document: the valid records and whether anything was unreadable. */
export function parseRegistry(raw: string | null): PendingRegistry {
  if (raw === null) return { records: [], readOnly: false };
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return { records: [], readOnly: true };
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return { records: [], readOnly: true };
  const d = doc as Record<string, unknown>;
  if (d.version !== STORE_VERSION || !Array.isArray(d.records) || Object.keys(d).length !== 2) {
    return { records: [], readOnly: true };
  }
  const records: PendingRecord[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const item of d.records) {
    const record = validateRecord(item);
    const id = record ? recordId(record) : null;
    if (!record || id === null || seen.has(id)) {
      dropped += 1;
      continue;
    }
    seen.add(id);
    records.push(record);
  }
  if (records.length > MAX_PENDING_RECORDS) return { records: records.slice(0, MAX_PENDING_RECORDS), readOnly: true };
  return { records, readOnly: dropped > 0 };
}

function recordId(r: PendingRecord): string {
  if (r.kind === 'tx') return `tx:${r.chain}:${r.hash}`;
  if (r.kind === 'userop') return `op:${r.chain}:${r.userOpHash}`;
  if (r.kind === 'marker') return `marker:${r.chain}:${r.minedHash}`;
  if (r.kind === 'solana') return `sol:${r.chain}:${r.signature}`;
  return `resolved:${r.chain}:${r.from}:${r.nonce}`;
}

const queues = new WeakMap<object, Promise<unknown>>();

/**
 * Reads the registry after every write queued so far has finished, so a
 * screen opened right after a broadcast sees the record the broadcast wrote.
 */
export async function loadPendingRegistry(store: PendingStore = AsyncStorage): Promise<PendingRegistry> {
  await (queues.get(store) ?? Promise.resolve());
  return readRegistry(store);
}

/** The read itself, without waiting for the queue (used INSIDE queued writes, which must not wait for themselves). */
async function readRegistry(store: PendingStore): Promise<PendingRegistry> {
  return parseRegistry(await readStoreItem(store, PENDING_TX_KEY));
}

function serialized<T>(store: object, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(store) ?? Promise.resolve();
  const next = previous.then(task, task);
  queues.set(
    store,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

/** The marker a resolved notice leaves behind when it is no longer shown. */
export function markerFor(r: ResolvedRecord, nowMs: number): ReplacementMarker {
  return {
    kind: 'marker',
    chain: r.chain,
    from: r.from,
    nonce: r.nonce,
    outcome: r.outcome,
    minedHash: r.minedHash,
    original: r.original,
    markedAt: nowMs,
  };
}

/**
 * Turns notices older than RESOLVED_KEEP_MS into markers (the notice stops
 * showing; the Activity line stays), then enforces the cap: notices and
 * markers go first, oldest first, then the oldest pending record.
 */
export function pruneRecords(records: readonly PendingRecord[], nowMs: number): PendingRecord[] {
  let kept = records.map((r) => (r.kind === 'resolved' && nowMs - r.resolvedAt > RESOLVED_KEEP_MS ? markerFor(r, nowMs) : r));
  if (kept.length <= MAX_PENDING_RECORDS) return kept;
  const timeOf = (r: PendingRecord) => (r.kind === 'resolved' ? r.resolvedAt : r.kind === 'marker' ? r.markedAt : r.sentAt);
  const resolvedOldestFirst = kept
    .filter((r) => r.kind === 'resolved' || r.kind === 'marker')
    .sort((a, b) => timeOf(a) - timeOf(b));
  const drop = new Set<PendingRecord>();
  for (const r of resolvedOldestFirst) {
    if (kept.length - drop.size <= MAX_PENDING_RECORDS) break;
    drop.add(r);
  }
  kept = kept.filter((r) => !drop.has(r));
  if (kept.length <= MAX_PENDING_RECORDS) return kept;
  const oldestFirst = [...kept].sort((a, b) => timeOf(a) - timeOf(b));
  const excess = new Set(oldestFirst.slice(0, kept.length - MAX_PENDING_RECORDS));
  return kept.filter((r) => !excess.has(r));
}

/**
 * Read-modify-write under the store's queue. Refuses (throws
 * PENDING_READ_ONLY_MESSAGE) when the stored document is damaged.
 */
async function update(
  store: PendingStore,
  change: (records: PendingRecord[]) => PendingRecord[],
  nowMs: number,
): Promise<PendingRecord[]> {
  return serialized(store, async () => {
    const current = await readRegistry(store);
    if (current.readOnly) throw new Error(PENDING_READ_ONLY_MESSAGE);
    const next = pruneRecords(change(current.records), nowMs);
    await writeStoreItem(store, PENDING_TX_KEY, JSON.stringify({ version: STORE_VERSION, records: next }));
    return next;
  });
}

function lower(value: string): string {
  return value.toLowerCase();
}

function hexData(data: Uint8Array | undefined): string {
  if (!data || data.length === 0) return '0x';
  let out = '0x';
  for (const b of data) out += b.toString(16).padStart(2, '0');
  return out;
}

/** The record for a transaction the node just accepted (sendEvm or a replacement). */
export function txRecordFromQuote(
  from: string,
  quote: Pick<
    EvmSendQuote,
    'chainId' | 'nonce' | 'to' | 'amount' | 'data' | 'maxFeePerGas' | 'maxPriorityFeePerGas' | 'gasLimit'
  >,
  hash: string,
  sentAt: number,
  replacement: { action: ReplacementAction; replaces: string } | null = null,
): PendingTxRecord {
  const record = {
    kind: 'tx' as const,
    chain: `eip155:${quote.chainId.toString()}`,
    hash: lower(hash),
    nonce: quote.nonce.toString(),
    from: lower(from),
    to: lower(quote.to),
    value: quote.amount.toString(),
    data: hexData(quote.data),
    maxFeePerGas: quote.maxFeePerGas.toString(),
    maxPriorityFeePerGas: quote.maxPriorityFeePerGas.toString(),
    gasLimit: quote.gasLimit.toString(),
    sentAt,
    action: replacement ? replacement.action : ('send' as const),
    replaces: replacement ? lower(replacement.replaces) : null,
  };
  if (!validateRecord(record)) throw new Error('The pending transaction could not be recorded (malformed fields).');
  return record;
}

/**
 * Records a broadcast transaction. Best effort: a damaged registry or a
 * storage failure is swallowed (the transaction is already on its way; the
 * Activity screen states that the pending list is damaged).
 */
export async function recordPendingTransaction(
  record: PendingTxRecord,
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<boolean> {
  try {
    await update(
      store,
      (records) => [...records.filter((r) => !(r.kind === 'tx' && r.chain === record.chain && r.hash === record.hash)), record],
      nowMs,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * What a record written BEFORE a broadcast found (phase 23 item 8):
 * 'created' — this call added it, so a refused broadcast removes it again;
 * 'existed' — a record of the same hash was already there (an earlier
 * attempt whose outcome is unknown), so a refusal never removes it;
 * 'failed' — nothing could be written (damaged registry, storage failure).
 */
export type BroadcastRecordState = 'created' | 'existed' | 'failed';

/**
 * Records a transaction BEFORE eth_sendRawTransaction is sent (phase 23 item
 * 8: an answer that never arrives must still leave it listed), awaiting the
 * write so the record exists before the request leaves the device. Best
 * effort like recordPendingTransaction: a failure resolves 'failed' and the
 * broadcast still goes ahead. An existing record of the same hash is kept as
 * it is (never overwritten by a second attempt).
 */
export async function recordPendingTransactionBeforeBroadcast(
  record: PendingTxRecord,
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<BroadcastRecordState> {
  let state: BroadcastRecordState = 'created';
  try {
    await update(
      store,
      (records) => {
        if (records.some((r) => r.kind === 'tx' && r.chain === record.chain && r.hash === record.hash)) {
          state = 'existed';
          return records;
        }
        return [...records, record];
      },
      nowMs,
    );
    return state;
  } catch {
    return 'failed';
  }
}

/**
 * Removes the record of ONE transaction (by hash), when the node refused the
 * broadcast that recorded it, so the pending card never lists a transaction
 * the node answered with an error. Other broadcasts for the same nonce stay.
 */
export async function forgetPendingTransaction(
  key: { chain: string; hash: string },
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<void> {
  const hash = lower(key.hash);
  await update(store, (records) => records.filter((r) => !(r.kind === 'tx' && r.chain === key.chain && r.hash === hash)), nowMs);
}

/**
 * Records a smart-account operation BEFORE eth_sendUserOperation is sent
 * (the userOpHash is computed on the device), awaiting the write. Same
 * states and rules as recordPendingTransactionBeforeBroadcast; the record is
 * the one pendingUserOpRecorder writes once the bundler accepts (which then
 * merges into it).
 */
export async function recordPendingUserOperationBeforeBroadcast(
  event: AaOperationSentEvent,
  store: PendingStore = AsyncStorage,
): Promise<BroadcastRecordState> {
  const full: PendingUserOpRecord = {
    kind: 'userop',
    chain: event.chain,
    userOpHash: lower(event.userOpHash),
    sender: lower(event.sender),
    owner: lower(event.owner),
    sentAt: event.sentAt,
    resend: event.kind === 'send' ? event.resend : null,
    origin: event.kind,
    ...(event.gasEstimate === 'pre-checked' ? { gasEstimate: 'pre-checked' as const } : {}),
    // Slice p29-G: the nonce the operation was signed for (lanes.ts).
    ...noncePairOf(event.nonce),
    // Slice p29-H: what it sets aside while it waits (lanes.ts sumReservations).
    ...reservationOf(event.reserve),
  };
  if (!validateRecord(full)) return 'failed';
  let state: BroadcastRecordState = 'created';
  try {
    await update(
      store,
      (records) => {
        if (records.some((r) => r.kind === 'userop' && r.chain === full.chain && r.userOpHash === full.userOpHash)) {
          state = 'existed';
          return records;
        }
        return [...records, full];
      },
      event.sentAt,
    );
    return state;
  } catch {
    return 'failed';
  }
}

/**
 * The recorder WalletContext registers with aa.ts addAaBroadcastRecorder:
 * every smart-account operation is listed before it is handed to the
 * bundler, removed again when the bundler refuses it (only when this
 * attempt created the record), and removed once the app has read its
 * receipt (aa.ts settleAaOperationIncluded, called by waitForAaReceipt;
 * pass p28-emu5 finding 6), as Activity's "Check status" removes it.
 */
export function pendingUserOpBroadcastRecorder(store: PendingStore = AsyncStorage): {
  record: (event: AaOperationSentEvent) => Promise<BroadcastRecordState>;
  forget: (event: AaOperationSentEvent) => Promise<void>;
  settle: (key: { chain: string; userOpHash: string }) => Promise<void>;
  pending: () => Promise<PendingUserOpRecord[]>;
} {
  return {
    record: (event) => recordPendingUserOperationBeforeBroadcast(event, store),
    forget: (event) => forgetUserOperation({ chain: event.chain, userOpHash: event.userOpHash }, store),
    settle: (key) => forgetUserOperation(key, store),
    // Slice p29-G: the smart-account operations this phone still lists, for
    // the "an earlier operation is still waiting" guard (aa.ts
    // checkAaLaneFree). A damaged registry still yields its valid records
    // (parseRegistry), so the guard sees every record Activity shows.
    pending: async () => (await loadPendingRegistry(store)).records.filter((r): r is PendingUserOpRecord => r.kind === 'userop'),
  };
}

/**
 * Records a smart-account operation the bundler accepted (best effort, as
 * above). `origin` defaults to 'send' (the Send screen's own passkey path
 * calls this directly). A second record of the same operation replaces the
 * first but never loses what the first knew: a non-null "Send again"
 * pre-fill and a specific origin are kept over null / 'other', and (pass
 * p28-emu2) a `gasEstimate` of 'pre-checked' is kept when either has it.
 */
export async function recordPendingUserOperation(
  record: Omit<PendingUserOpRecord, 'kind' | 'sentAt' | 'origin' | 'gasEstimate' | 'nonceKey' | 'nonce' | 'reserve'> & {
    sentAt?: number;
    origin?: AaOperationKind;
    gasEstimate?: 'pre-checked';
    /** Slice p29-G: the full nonce the operation was signed for, when the caller has it. */
    nonce?: bigint;
    /** Slice p29-H: what the operation sets aside while it waits, when the caller has it. */
    reserve?: { native: bigint; tokens: readonly { contract: string; amount: bigint }[] };
  },
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const full: PendingUserOpRecord = {
    kind: 'userop',
    chain: record.chain,
    userOpHash: lower(record.userOpHash),
    sender: lower(record.sender),
    owner: lower(record.owner),
    sentAt: record.sentAt ?? nowMs,
    resend: record.resend,
    origin: record.origin ?? 'send',
    ...(record.gasEstimate === 'pre-checked' ? { gasEstimate: 'pre-checked' as const } : {}),
    ...noncePairOf(record.nonce),
    ...reservationOf(record.reserve),
  };
  if (!validateRecord(full)) return false;
  try {
    await update(
      store,
      (records) => {
        const same = (r: PendingRecord): r is PendingUserOpRecord =>
          r.kind === 'userop' && r.chain === full.chain && r.userOpHash === full.userOpHash;
        const earlier = records.find(same);
        const merged: PendingUserOpRecord = earlier
          ? {
              ...full,
              resend: full.resend ?? earlier.resend,
              origin: full.origin === 'other' ? userOpOrigin(earlier) : full.origin,
              ...(full.gasEstimate === 'pre-checked' || earlier.gasEstimate === 'pre-checked'
                ? { gasEstimate: 'pre-checked' as const }
                : {}),
              // Slice p29-G: the nonce the before-broadcast record stored is
              // kept when the acceptance record has none (every caller of
              // notifyAaOperationSent today).
              ...(full.nonce === undefined && earlier.nonce !== undefined && earlier.nonceKey !== undefined
                ? { nonceKey: earlier.nonceKey, nonce: earlier.nonce }
                : {}),
              // Slice p29-H: likewise the reservation.
              ...(full.reserve === undefined && earlier.reserve !== undefined ? { reserve: earlier.reserve } : {}),
            }
          : full;
        return [...records.filter((r) => !same(r)), merged];
      },
      nowMs,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The listener WalletContext registers once with aa.ts
 * addAaOperationSentListener: every smart-account operation the bundler
 * accepted, from any screen, is recorded under the account it belongs to
 * (the event's owner), so Activity's "Pending on this phone" shows its
 * status. Secret-free: the bundler transport in the event is not stored
 * (its URL may carry a project id); "Check status" asks the network's
 * configured bundler. The registry's cap (MAX_PENDING_RECORDS) applies.
 */
export function pendingUserOpRecorder(
  store: PendingStore = AsyncStorage,
): (event: AaOperationSentEvent) => Promise<boolean> {
  return (event) =>
    recordPendingUserOperation(
      {
        chain: event.chain,
        userOpHash: event.userOpHash,
        sender: event.sender,
        owner: event.owner,
        sentAt: event.sentAt,
        resend: event.kind === 'send' ? event.resend : null,
        origin: event.kind,
        ...(event.gasEstimate === 'pre-checked' ? { gasEstimate: 'pre-checked' as const } : {}),
        ...(event.nonce !== undefined ? { nonce: event.nonce } : {}),
        ...(event.reserve !== undefined ? { reserve: event.reserve } : {}),
      },
      store,
      event.sentAt,
    );
}

/** Removes every record of one nonce and, when given, stores its resolved notice. */
export async function settleNonce(
  key: { chain: string; from: string; nonce: string },
  resolved: ResolvedRecord | null,
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<void> {
  const from = lower(key.from);
  await update(
    store,
    (records) => [
      ...records.filter(
        (r) => !((r.kind === 'tx' || r.kind === 'resolved') && r.chain === key.chain && r.from === from && r.nonce === key.nonce),
      ),
      ...(resolved ? [resolved] : []),
    ],
    nowMs,
  );
}

/**
 * The notice's Dismiss: hides the notice but keeps the replacement fact
 * (the notice becomes a ReplacementMarker), so the included transaction's
 * Activity row keeps its "Speed-up of …" / "Cancellation of …" line.
 */
export async function dismissResolvedNotice(
  key: { chain: string; from: string; nonce: string; minedHash: string },
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<void> {
  const from = lower(key.from);
  const mined = lower(key.minedHash);
  await update(
    store,
    (records) =>
      records.map((r) =>
        r.kind === 'resolved' && r.chain === key.chain && r.from === from && r.nonce === key.nonce && r.minedHash === mined
          ? markerFor(r, nowMs)
          : r,
      ),
    nowMs,
  );
}

/** Removes one smart-account operation record. */
export async function forgetUserOperation(
  key: { chain: string; userOpHash: string },
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<void> {
  const hash = lower(key.userOpHash);
  await update(store, (records) => records.filter((r) => !(r.kind === 'userop' && r.chain === key.chain && r.userOpHash === hash)), nowMs);
}

/**
 * Records a Solana token transfer BEFORE sendTransaction is sent (phase 25
 * item 0b), awaiting the write so the record exists before the request
 * leaves the device. Same states and rules as
 * recordPendingTransactionBeforeBroadcast: best effort (a damaged registry
 * or a storage failure resolves 'failed' and the broadcast still goes
 * ahead), and an existing record of the same signature is kept as it is.
 */
export async function recordPendingSolanaTransferBeforeBroadcast(
  record: PendingSolanaRecord,
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<BroadcastRecordState> {
  if (!validateRecord(record)) return 'failed';
  let state: BroadcastRecordState = 'created';
  try {
    await update(
      store,
      (records) => {
        if (records.some((r) => r.kind === 'solana' && r.chain === record.chain && r.signature === record.signature)) {
          state = 'existed';
          return records;
        }
        return [...records, record];
      },
      nowMs,
    );
    return state;
  } catch {
    return 'failed';
  }
}

/**
 * Removes the record of one Solana transfer (by signature): when the node
 * refused its broadcast and this attempt created the record, when a block
 * included it (the card shows it once more, then Activity lists it), or when
 * the user removes a transfer the node has long stopped knowing.
 */
export async function forgetSolanaTransfer(
  key: { chain: string; signature: string },
  store: PendingStore = AsyncStorage,
  nowMs: number = Date.now(),
): Promise<void> {
  await update(store, (records) => records.filter((r) => !(r.kind === 'solana' && r.chain === key.chain && r.signature === key.signature)), nowMs);
}

/** The recorder the Solana token send passes to runSplSend (wallet/spl-tokens.ts SplSendDeps.pending). */
export function pendingSolanaBroadcastRecorder(store: PendingStore = AsyncStorage): {
  record: (record: PendingSolanaRecord) => Promise<BroadcastRecordState>;
  forget: (key: { chain: string; signature: string }) => Promise<void>;
  openLike: (like: SolanaTransferLike, nowMs: number) => Promise<PendingSolanaRecord | null>;
} {
  return {
    record: (record) => recordPendingSolanaTransferBeforeBroadcast(record, store, record.sentAt),
    forget: (key) => forgetSolanaTransfer(key, store),
    openLike: async (like, nowMs) => openSolanaTransferLike((await loadPendingRegistry(store)).records, like, nowMs),
  };
}

// ---------------------------------------------------------------------------
// Removing an account (phase 26 item 4)
// ---------------------------------------------------------------------------

/**
 * Whether a stored record belongs to the account at `address`: a regular-
 * account transaction, a resolved notice or a marker sent FROM it; a smart-
 * account operation whose SENDER is it (a multisig's operations, whose owner
 * is this wallet's local signer) or whose OWNER is it (the operations of an
 * imported key's or a watched owner's smart account, listed under that
 * owner: insights.ts pendingPlaces and Activity's card both key them by
 * owner); a Solana transfer whose sender is it. An 0x address is compared
 * without regard to case (the registry stores lower case); a base58 Solana
 * address is case-sensitive and compared exactly.
 */
export function pendingRecordOfAddress(record: PendingRecord, address: string): boolean {
  const evm = /^0x[0-9a-fA-F]{40}$/.test(address) ? address.toLowerCase() : null;
  if (record.kind === 'solana') return record.sender === address;
  if (evm === null) return false;
  if (record.kind === 'userop') return record.sender === evm || record.owner === evm;
  return record.from === evm;
}

/** What forgetPendingRecordsOfSender did. It never throws. */
export type ForgetSenderOutcome =
  /** These records were deleted (one write). */
  | { state: 'forgotten'; removed: number }
  /** The registry held nothing of this address; nothing was written. */
  | { state: 'none' }
  /** Another account of this wallet has the same address, so its records are its records too; nothing was written. */
  | { state: 'shared' }
  /** The stored list is damaged (the strict parse), so it was not changed (PENDING_READ_ONLY_MESSAGE). */
  | { state: 'read-only'; message: string }
  /** The storage refused the read or the write. */
  | { state: 'failed'; message: string };

/**
 * Forgets every pending-list record of an account the user removed from this
 * wallet (an imported key, a watched address, a multisig record): regular-
 * account transactions, smart-account operations, resolved notices, markers
 * and Solana transfers (pendingRecordOfAddress), on every network — so the
 * risk overview never lists them as "not an account in this wallet now" for
 * good, which nothing in the UI could clear. Hiding a phrase account is not
 * removal and does not call this.
 *
 * `stillHeldBy`: the EVM addresses of the accounts that REMAIN in the wallet;
 * when the removed address is among them (an imported key equal to a phrase
 * account, a watched address that became a phrase account) nothing is
 * forgotten ('shared'). `exceptChains`: networks whose records are kept
 * because another record of the same address remains there (a multisig at
 * the same CREATE2 address on another network).
 *
 * Writes only when something is removed, under the store's queue, without
 * pruning anything else; a damaged list is refused as every write refuses it.
 * Best effort: the removal itself never waits on this to succeed.
 */
export async function forgetPendingRecordsOfSender(
  store: PendingStore,
  address: string,
  options: { stillHeldBy?: readonly string[]; exceptChains?: readonly string[] } = {},
): Promise<ForgetSenderOutcome> {
  const lowerHeld = (options.stillHeldBy ?? []).map((a) => a.toLowerCase());
  if (lowerHeld.includes(address.toLowerCase())) return { state: 'shared' };
  const except = new Set(options.exceptChains ?? []);
  try {
    return await serialized(store, async (): Promise<ForgetSenderOutcome> => {
      const current = await readRegistry(store);
      if (current.readOnly) return { state: 'read-only', message: PENDING_READ_ONLY_MESSAGE };
      const kept = current.records.filter((r) => except.has(r.chain) || !pendingRecordOfAddress(r, address));
      const removed = current.records.length - kept.length;
      if (removed === 0) return { state: 'none' };
      await writeStoreItem(store, PENDING_TX_KEY, JSON.stringify({ version: STORE_VERSION, records: kept }));
      return { state: 'forgotten', removed };
    });
  } catch (e) {
    return { state: 'failed', message: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The sentence every account-removal dialog ends with (phase 26 item 4): an
 * imported key's, a watched address's and a multisig record's.
 */
export function removalPendingSentence(): string {
  return t('accounts.remove.pendingForgotten');
}

/**
 * What to tell the user after a removal whose pending-list step did not
 * complete (the removal itself stands): null when the entries were forgotten,
 * there were none, or another account has the same address.
 */
export function removalPendingFailure(outcome: ForgetSenderOutcome): { title: string; body: string } | null {
  if (outcome.state !== 'read-only' && outcome.state !== 'failed') return null;
  return {
    title: t('accounts.remove.pendingNotForgottenTitle'),
    body: t('accounts.remove.pendingNotForgotten', { reason: outcome.message }),
  };
}

/** Clears the whole registry (the "Reset the pending list" action and the wallet wipe). */
export async function resetPendingRegistry(store: PendingStore = AsyncStorage): Promise<void> {
  await serialized(store, async () => {
    if (store.removeItem) await removeStoreItem(store, PENDING_TX_KEY);
    else await writeStoreItem(store, PENDING_TX_KEY, JSON.stringify({ version: STORE_VERSION, records: [] }));
  });
}

// ---------------------------------------------------------------------------
// Groups and resolution
// ---------------------------------------------------------------------------

/** All transactions broadcast for one (chain, sender, nonce), oldest first. */
export interface NonceGroup {
  chain: string;
  from: string;
  nonce: string;
  /** The wallet's original transaction (the oldest 'send'; else the oldest record). */
  original: PendingTxRecord;
  /** Every broadcast, oldest first (original included). */
  txs: PendingTxRecord[];
  /** The newest broadcast (what a further replacement must outbid, with pooledFees). */
  latest: PendingTxRecord;
}

/** The account's pending groups on one chain, lowest nonce first. */
export function nonceGroups(records: readonly PendingRecord[], chain: string, from: string): NonceGroup[] {
  const owner = lower(from);
  const byNonce = new Map<string, PendingTxRecord[]>();
  for (const r of records) {
    if (r.kind !== 'tx' || r.chain !== chain || r.from !== owner) continue;
    const list = byNonce.get(r.nonce) ?? [];
    list.push(r);
    byNonce.set(r.nonce, list);
  }
  const groups: NonceGroup[] = [];
  for (const [nonce, list] of byNonce) {
    const txs = [...list].sort((a, b) => a.sentAt - b.sentAt);
    const original = txs.find((t) => t.action === 'send') ?? txs[0]!;
    groups.push({ chain, from: owner, nonce, original, txs, latest: txs[txs.length - 1]! });
  }
  return groups.sort((a, b) => (BigInt(a.nonce) < BigInt(b.nonce) ? -1 : BigInt(a.nonce) > BigInt(b.nonce) ? 1 : 0));
}

/** The group a hash belongs to (any of its broadcasts). */
export function groupForHash(groups: readonly NonceGroup[], hash: string): NonceGroup | null {
  const h = lower(hash);
  return groups.find((g) => g.txs.some((t) => t.hash === h)) ?? null;
}

/** Read-only chain access the resolution needs (a JSON-RPC transport satisfies it through nodeReader). */
export interface ChainReader {
  /** eth_getTransactionReceipt: null while not included. */
  receipt(hash: string): Promise<{ blockNumber: bigint; success: boolean } | null>;
  /** eth_getTransactionByHash: null when the endpoint does not know it; blockNumber null while pending. */
  transaction(hash: string): Promise<{ blockNumber: bigint | null } | null>;
  /** eth_getTransactionCount(address, tag). */
  nonce(address: string, tag: 'latest' | 'pending'): Promise<bigint>;
}

/** A ChainReader over a JSON-RPC transport. Malformed answers throw. */
export function nodeReader(transport: (method: string, params: unknown[]) => Promise<unknown>): ChainReader {
  const quantity = (v: unknown, what: string): bigint => {
    if (typeof v !== 'string' || !/^0x[0-9a-fA-F]+$/.test(v)) throw new Error(`Malformed ${what} from the endpoint.`);
    return BigInt(v);
  };
  return {
    async receipt(hash) {
      const r = (await transport('eth_getTransactionReceipt', [hash])) as Record<string, unknown> | null;
      if (r === null || r === undefined) return null;
      if (typeof r !== 'object') throw new Error('Malformed receipt from the endpoint.');
      if (r.blockNumber === null || r.blockNumber === undefined) return null;
      return { blockNumber: quantity(r.blockNumber, 'receipt block number'), success: r.status === '0x1' };
    },
    async transaction(hash) {
      const t = (await transport('eth_getTransactionByHash', [hash])) as Record<string, unknown> | null;
      if (t === null || t === undefined) return null;
      if (typeof t !== 'object') throw new Error('Malformed transaction from the endpoint.');
      return { blockNumber: t.blockNumber === null || t.blockNumber === undefined ? null : quantity(t.blockNumber, 'block number') };
    },
    async nonce(address, tag) {
      return quantity(await transport('eth_getTransactionCount', [address, tag]), 'nonce');
    },
  };
}

export type GroupStatus =
  | {
      state: 'pending';
      /** Hashes the endpoint lists as waiting in its pool. */
      inPool: string[];
      /** eth_getTransactionCount(from, 'latest'): the next nonce a block will use. */
      latestNonce: bigint;
      /** eth_getTransactionCount(from, 'pending'): includes what the endpoint's pool holds. */
      pendingNonce: bigint;
    }
  | {
      state: 'mined';
      hash: string;
      block: bigint;
      /** Null when the endpoint listed the transaction in a block but returned no receipt. */
      success: boolean | null;
      /** Which broadcast a block included, and what that means for the others. */
      outcome: 'mined' | ResolvedOutcome;
      action: PendingTxRecord['action'];
    }
  | { state: 'nonce-used'; latestNonce: bigint };

/**
 * The ordinary send a broadcast stands for: a speed-up or cancellation's
 * `replaces` chain followed back (within the group) to the first 'send'.
 * Falls back to the group's original when the chain leaves the group.
 */
export function rootSendOf(group: NonceGroup, tx: PendingTxRecord): PendingTxRecord {
  let current: PendingTxRecord = tx;
  for (let i = 0; i <= group.txs.length && current.action !== 'send'; i += 1) {
    const previous = current.replaces ? group.txs.find((t) => t.hash === current.replaces) : undefined;
    if (!previous) return group.original;
    current = previous;
  }
  return current.action === 'send' ? current : group.original;
}

/**
 * What it means that a block included `mined`, decided by WHICH broadcast
 * it was (pass p22b: the outcome used to follow only the included
 * broadcast's action, so a fresh ordinary send that reused a stuck nonce was
 * reported as "the original was included before the replacement", naming
 * the stuck one — the reverse of the chain):
 *  - the only broadcast of its nonce → 'mined' (nothing to say);
 *  - a speed-up → 'replaced'; a cancellation → 'cancelled';
 *  - the original (oldest ordinary send) while a speed-up or cancellation
 *    was also sent → 'original-first';
 *  - any other case of an ordinary send included while another ordinary
 *    send of the same nonce exists → 'superseded' (the original itself
 *    included with only other ordinary sends beside it too: those can then
 *    never be included, which deserves the same notice).
 */
export function minedOutcome(group: NonceGroup, mined: PendingTxRecord): 'mined' | ResolvedOutcome {
  if (group.txs.length < 2) return 'mined';
  if (mined.action === 'speed-up') return 'replaced';
  if (mined.action === 'cancel') return 'cancelled';
  if (mined.hash === group.original.hash && group.txs.some((t) => t.action !== 'send')) return 'original-first';
  return 'superseded';
}

/**
 * The broadcast a resolved notice names besides the included one (its
 * `original` field): see ResolvedRecord.original.
 */
export function resolvedOriginalFor(group: NonceGroup, mined: PendingTxRecord, outcome: ResolvedOutcome): string {
  if (outcome === 'original-first') return group.original.hash;
  if (outcome === 'superseded') {
    if (mined.hash !== group.original.hash) return group.original.hash;
    // The original was included: name the newest other ordinary send.
    const others = group.txs.filter((t) => t.hash !== mined.hash && t.action === 'send');
    return (others[others.length - 1] ?? group.txs.find((t) => t.hash !== mined.hash) ?? group.original).hash;
  }
  return rootSendOf(group, mined).hash;
}

/**
 * Whether one endpoint shows a transaction as included, and with what
 * outcome. The receipt decides it when the endpoint returns one. Some
 * endpoints answer a null receipt for a transaction they list as included
 * (the phase 18 finding: one backend of the Sepolia default endpoint does;
 * phase 33 slice p33-21c saw a public Sepolia node do it for transactions
 * about 32,000 blocks old), so when the receipt is null, a transaction that
 * eth_getTransactionByHash lists with a block number counts as included too,
 * its success then unknown (null). Null when neither read shows it in a
 * block: the endpoint does not know it, or lists it as still waiting. A read
 * that fails throws, so a caller can tell "the endpoint does not know" from
 * "the endpoint did not answer". A caller that needs the outcome must decide
 * a null success from the chain's state, never from this lookup alone: a
 * reverted transaction is included too.
 */
export async function transactionInclusion(
  reader: Pick<ChainReader, 'receipt' | 'transaction'>,
  hash: string,
): Promise<{ blockNumber: bigint; success: boolean | null } | null> {
  const receipt = await reader.receipt(hash);
  if (receipt) return receipt;
  const listed = await reader.transaction(hash);
  return listed && listed.blockNumber !== null ? { blockNumber: listed.blockNumber, success: null } : null;
}

/**
 * Where one nonce stands: a receipt for any of its broadcasts decides it
 * ('mined', with the outcome from minedOutcome); without one, a 'latest'
 * nonce above it means the nonce was used by something this wallet has no
 * receipt for ('nonce-used'); otherwise it is 'pending'.
 */
export async function groupStatus(reader: ChainReader, group: NonceGroup): Promise<GroupStatus> {
  for (const tx of [...group.txs].reverse()) {
    // A receipt decides it. Some endpoints answer a null receipt for a
    // transaction they list as included (the phase 18 finding: one backend
    // of the Sepolia default endpoint does), so a transaction with a block
    // number counts as included too, its success then unknown (transactionInclusion).
    const receipt = await transactionInclusion(reader, tx.hash);
    if (receipt) {
      const outcome = minedOutcome(group, tx);
      return { state: 'mined', hash: tx.hash, block: receipt.blockNumber, success: receipt.success, outcome, action: tx.action };
    }
  }
  const latestNonce = await reader.nonce(group.from, 'latest');
  if (latestNonce > BigInt(group.nonce)) return { state: 'nonce-used', latestNonce };
  const pendingNonce = await reader.nonce(group.from, 'pending');
  const inPool: string[] = [];
  for (const tx of group.txs) {
    const t = await reader.transaction(tx.hash);
    if (t && t.blockNumber === null) inPool.push(tx.hash);
  }
  return { state: 'pending', inPool, latestNonce, pendingNonce };
}

/** The notice kept after a nonce with a replacement was decided (null when nothing needs saying). */
export function resolvedRecordFor(
  group: NonceGroup,
  status: Extract<GroupStatus, { state: 'mined' }>,
  nowMs: number,
): ResolvedRecord | null {
  if (status.outcome === 'mined') return null;
  const minedHash = lower(status.hash);
  const mined = group.txs.find((t) => t.hash === minedHash) ?? group.original;
  return {
    kind: 'resolved',
    chain: group.chain,
    from: group.from,
    nonce: group.nonce,
    outcome: status.outcome,
    minedHash,
    block: status.block.toString(),
    success: status.success,
    original: resolvedOriginalFor(group, mined, status.outcome),
    hashes: group.txs.map((t) => t.hash),
    resolvedAt: nowMs,
  };
}

/**
 * A nonce the pending registry settled because a block included one of its
 * broadcasts (refreshAccountPending): every broadcast the wallet made for it,
 * which one was included and what that means (minedOutcome). Known from the
 * reads the settle already made; listeners make no network request of their
 * own. spending-policy.ts releases the counts of the broadcasts that can now
 * never be included.
 */
export interface NonceSettledEvent {
  chain: string;
  /** Lower-case sender. */
  from: string;
  nonce: string;
  minedHash: string;
  outcome: 'mined' | ResolvedOutcome;
  txs: { hash: string; action: PendingTxRecord['action'] }[];
}

const nonceSettledListeners = new Set<(event: NonceSettledEvent) => unknown>();

/** Called after each settled nonce (bookkeeping; a failing listener changes nothing). Returns the unsubscribe function. */
export function addNonceSettledListener(listener: (event: NonceSettledEvent) => unknown): () => void {
  nonceSettledListeners.add(listener);
  return () => {
    nonceSettledListeners.delete(listener);
  };
}

async function notifyNonceSettled(event: NonceSettledEvent): Promise<void> {
  for (const listener of [...nonceSettledListeners]) {
    try {
      await listener(event);
    } catch {
      // Bookkeeping only.
    }
  }
}

/**
 * Re-reads every pending nonce of one account on one chain, settles the
 * decided ones in the store (removing their records; keeping a notice when
 * a replacement was involved) and returns the statuses. A read failure for
 * one group leaves it untouched (status 'error').
 */
export async function refreshAccountPending(options: {
  reader: ChainReader;
  chain: string;
  from: string;
  store?: PendingStore;
  nowMs?: number;
}): Promise<{ group: NonceGroup; status: GroupStatus | { state: 'error'; message: string } }[]> {
  const store = options.store ?? AsyncStorage;
  const nowMs = options.nowMs ?? Date.now();
  const registry = await loadPendingRegistry(store);
  const groups = nonceGroups(registry.records, options.chain, options.from);
  const out: { group: NonceGroup; status: GroupStatus | { state: 'error'; message: string } }[] = [];
  for (const group of groups) {
    let status: GroupStatus;
    try {
      status = await groupStatus(options.reader, group);
    } catch (e) {
      out.push({ group, status: { state: 'error', message: e instanceof Error ? e.message : String(e) } });
      continue;
    }
    if (status.state === 'mined' && !registry.readOnly) {
      let settled = false;
      try {
        await settleNonce(group, resolvedRecordFor(group, status, nowMs), store, nowMs);
        settled = true;
      } catch {
        // The notice is display only; the next refresh tries again.
      }
      // Announced once per settle: the records are gone afterwards, so the
      // next refresh does not find this nonce again.
      if (settled) {
        await notifyNonceSettled({
          chain: group.chain,
          from: group.from,
          nonce: group.nonce,
          minedHash: lower(status.hash),
          outcome: status.outcome,
          txs: group.txs.map((t) => ({ hash: t.hash, action: t.action })),
        });
      }
    }
    out.push({ group, status });
  }
  return out;
}

/** The resolved notices for one account on one chain, newest first. */
export function resolvedNotices(records: readonly PendingRecord[], chain: string, from: string): ResolvedRecord[] {
  const owner = lower(from);
  return records
    .filter((r): r is ResolvedRecord => r.kind === 'resolved' && r.chain === chain && r.from === owner)
    .sort((a, b) => b.resolvedAt - a.resolvedAt);
}

// ---------------------------------------------------------------------------
// The pending section's view (what Activity and the Send success view draw)
// ---------------------------------------------------------------------------

/** A nonce group's status as the section shows it (null while not read yet for its newest broadcast). */
export type PendingCardStatus = GroupStatus | { state: 'error'; message: string } | null;

/** One card: a nonce group and the status last read for it. */
export interface PendingGroupView {
  group: NonceGroup;
  status: PendingCardStatus;
}

/** What the section draws, all from one registry snapshot. */
export interface PendingSectionView {
  registry: PendingRegistry;
  groups: PendingGroupView[];
  notices: ResolvedRecord[];
  /**
   * Smart-account statuses read by this re-read, by userOpHash (only on a
   * draw after the bundler was asked; an operation not asked, or whose
   * check failed, has none).
   */
  userOpStatuses?: Readonly<Record<string, UserOpStatus>>;
  /**
   * Operations this re-read found included and removed from the registry,
   * shown once more with their status — as after a "Check status" tap.
   */
  settledUserOps?: readonly PendingUserOpRecord[];
}

/**
 * The cards and the notices of one account on one chain, BOTH taken from
 * the same registry snapshot: a nonce whose records are stored has a card,
 * a stored notice is shown, and nothing else. A status read earlier is kept
 * only for the same nonce with the same newest broadcast, so after a
 * replacement is recorded the card shows the replacement at once with its
 * status "not read yet" rather than the original's old pool line.
 *
 * Pass p21g observation: after "Speed-up sent" the card vanished and the
 * "Sped up: …" notice appeared only after a pull-to-refresh. The section
 * used to drop every group whose fresh status was 'mined' from its cards
 * and only then read the registry again for the notice, as two separate
 * steps, so a 'mined' answer whose settle was not stored (its failure is
 * swallowed in refreshAccountPending) could leave neither a card nor a
 * notice. That is the only path in the code that hides the card of a nonce
 * whose records are still stored, and the notice appearing only on a later
 * refresh says the nonce was not yet settled while the card was gone
 * (inferred from the code; not reproduced). Refreshes could also finish
 * out of order and draw an older answer over a newer one. Now a group
 * leaves the cards only when its records have left the registry, which is
 * the same write that stores its notice.
 */
export function pendingSectionView(
  registry: PendingRegistry,
  chain: string,
  from: string,
  statuses: readonly PendingGroupView[],
  userOps?: { statuses: Readonly<Record<string, UserOpStatus>>; settled: readonly PendingUserOpRecord[] },
): PendingSectionView {
  const groups = nonceGroups(registry.records, chain, from).map((group) => {
    const known = statuses.find((s) => s.group.nonce === group.nonce && s.group.latest.hash === group.latest.hash);
    return { group, status: known ? known.status : null };
  });
  const view: PendingSectionView = { registry, groups, notices: resolvedNotices(registry.records, chain, from) };
  if (userOps) {
    view.userOpStatuses = userOps.statuses;
    view.settledUserOps = userOps.settled;
  }
  return view;
}

/**
 * The line a card shows while a replacement this wallet sent waits to be
 * included: both hashes and the nonce. Null when the nonce has no
 * replacement.
 */
export function replacementWaitingSentence(group: NonceGroup): string | null {
  if (group.txs.length < 2) return null;
  const latest = group.latest;
  const what = latest.action === 'cancel' ? 'Cancellation' : latest.action === 'speed-up' ? 'Speed-up' : 'Replacement';
  const seconds = Math.round(PENDING_POLL_MS / 1000);
  return (
    `${what} sent: ${shortHash(latest.hash)} replaces ${shortHash(group.original.hash)} (nonce ${group.nonce}). ` +
    `Waiting for a block to include one of them; this list checks again every ${seconds} seconds and then says which one was included.`
  );
}

/** The line a card shows when a block included one of its broadcasts but the result is not stored yet. */
export function minedNotRecordedSentence(status: Extract<GroupStatus, { state: 'mined' }>): string {
  return `A block included transaction ${shortHash(status.hash)} (block ${status.block.toString()}). This list records the result on its next check.`;
}

/** Re-reads the pending section; see createPendingSectionRefresher. */
export interface PendingSectionRefresher {
  refresh(): Promise<void>;
}

/**
 * The section's re-read, shared by its focus, its 15-second poll and the
 * re-read after a replacement is broadcast. Each refresh draws twice: at
 * once from the registry (so a replacement just recorded shows on its card
 * with both hashes before any network answer), then again after the
 * network was asked and the decided nonces settled, from the registry read
 * AFTER the settles (pendingSectionView). Refreshes can overlap (an
 * endpoint answer has no time limit) and finish in any order, so a
 * refresh's network result is drawn only when no later-started refresh has
 * drawn its own, and its first draw only when no later-started refresh has
 * drawn anything: an old answer never overwrites a newer one.
 */
export function createPendingSectionRefresher(options: {
  chain: string;
  from: string;
  /** The reader for the network endpoint in use now; null when none is configured. */
  reader: () => Promise<ChainReader | null>;
  /**
   * The bundler configured NOW for this network (the one "Check status"
   * asks — the URL is read at each re-read and never stored in a record);
   * null when none is configured. Without it smart-account operations are
   * settled only by "Check status", as before (pass p24-solhist finding 6).
   */
  bundler?: () => Promise<((method: string, params: unknown[]) => Promise<unknown>) | null>;
  /**
   * Slice p29-G: checkUserOperation's `placeUsed` (the lane read for a
   * record that stores its nonce). Without it a card never reads
   * 'place-used', as before.
   */
  placeUsed?: (record: Pick<PendingUserOpRecord, 'chain' | 'sender' | 'nonceKey' | 'nonce'>) => Promise<boolean>;
  /** Draws a view. */
  apply: (view: PendingSectionView) => void;
  /** Called after a network re-read that may have settled a nonce. */
  onSettled?: () => void;
  store?: PendingStore;
  now?: () => number;
}): PendingSectionRefresher {
  const store = options.store ?? AsyncStorage;
  const now = options.now ?? Date.now;
  let started = 0;
  let drawnFirst = 0;
  let drawnFinal = 0;
  let userOpTurn = 0;
  let shown: PendingGroupView[] = [];
  const draw = (view: PendingSectionView) => {
    shown = view.groups;
    options.apply(view);
  };
  return {
    async refresh() {
      const seq = ++started;
      let registry: PendingRegistry;
      try {
        registry = await loadPendingRegistry(store);
      } catch {
        registry = { records: [], readOnly: true };
      }
      if (seq > drawnFinal && seq > drawnFirst) {
        drawnFirst = seq;
        draw(pendingSectionView(registry, options.chain, options.from, shown));
      }
      const hasGroups = nonceGroups(registry.records, options.chain, options.from).length > 0;
      const ops = userOpsFor(registry.records, options.chain, options.from);
      if (!hasGroups && (ops.length === 0 || !options.bundler)) return;
      let nodeAsked = false;
      let results: Awaited<ReturnType<typeof refreshAccountPending>> = [];
      if (hasGroups) {
        let reader: ChainReader | null = null;
        try {
          reader = await options.reader();
        } catch {
          reader = null;
        }
        if (reader) {
          results = await refreshAccountPending({ reader, chain: options.chain, from: options.from, store, nowMs: now() });
          nodeAsked = true;
        }
      }
      // Smart-account operations: the same read and the same settle as the
      // card's "Check status" (an included operation leaves the registry;
      // anything else only shows its status), a few per re-read, in turn.
      let bundlerAsked = false;
      const userOpStatuses: Record<string, UserOpStatus> = {};
      const settledUserOps: PendingUserOpRecord[] = [];
      if (ops.length > 0 && options.bundler) {
        let bundler: ((method: string, params: unknown[]) => Promise<unknown>) | null = null;
        try {
          bundler = await options.bundler();
        } catch {
          bundler = null;
        }
        if (bundler) {
          bundlerAsked = true;
          const oldestFirst = [...ops].reverse();
          const count = Math.min(PENDING_USEROP_CHECKS_PER_REFRESH, oldestFirst.length);
          const start = userOpTurn % oldestFirst.length;
          userOpTurn += count;
          for (let i = 0; i < count; i++) {
            const record = oldestFirst[(start + i) % oldestFirst.length]!;
            try {
              const placeUsed = options.placeUsed;
              const status = await checkUserOperation(bundler, record, now(), placeUsed ? { placeUsed: () => placeUsed(record) } : {});
              userOpStatuses[record.userOpHash] = status;
              if (status.state === 'included') {
                await forgetUserOperation({ chain: options.chain, userOpHash: record.userOpHash }, store, now()).catch(() => undefined);
                settledUserOps.push(record);
              }
            } catch {
              // A bundler error leaves the record and its shown status as they were.
            }
          }
        }
      }
      if (!nodeAsked && !bundlerAsked) return;
      let after: PendingRegistry;
      try {
        after = await loadPendingRegistry(store);
      } catch {
        return;
      }
      if (seq <= drawnFinal) return;
      drawnFinal = seq;
      // Without a network answer for the nonces this re-read keeps the cards'
      // earlier statuses, as its first draw did.
      draw(pendingSectionView(after, options.chain, options.from, nodeAsked ? results : shown, { statuses: userOpStatuses, settled: settledUserOps }));
      options.onSettled?.();
    },
  };
}

/** Short form of a hash for sentences ("0x1234…abcd"). */
export function shortHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

/** The sentence of a resolved notice. */
export function resolvedSentence(r: ResolvedRecord): string {
  const reverted = r.success === false ? ' It reverted, so it changed nothing except the fee it paid.' : '';
  if (r.outcome === 'replaced') {
    return (
      `Sped up: transaction ${shortHash(r.original)} (nonce ${r.nonce}) was replaced by ${shortHash(r.minedHash)}, ` +
      `included in block ${r.block}.${reverted}`
    );
  }
  if (r.outcome === 'cancelled') {
    return (
      `Cancelled: the cancellation ${shortHash(r.minedHash)} was included in block ${r.block}, so transaction ` +
      `${shortHash(r.original)} (nonce ${r.nonce}) will never be included.${reverted}`
    );
  }
  if (r.outcome === 'superseded') {
    return (
      `Transaction ${shortHash(r.original)} (nonce ${r.nonce}) was superseded by ${shortHash(r.minedHash)}, included in ` +
      `block ${r.block}; ${shortHash(r.original)} will never be included.${reverted}`
    );
  }
  return (
    `${ORIGINAL_MINED_FIRST_SENTENCE} Transaction ${shortHash(r.original)} (nonce ${r.nonce}) was included in ` +
    `block ${r.block}.${reverted}`
  );
}

/**
 * The extra line an Activity row of an included replacement carries
 * ("Replaced by …" is said on the original's notice; the row itself, which
 * the history lists, says what it was). Read from a shown notice or from the
 * marker a dismissed or expired notice leaves, so it lasts until the
 * registry's cap evicts the record. Null for any other row.
 *
 * `viewer` is the account whose Activity shows the row. The line is given
 * only when that account SENT the replacement (the record's `from`): the
 * registry is shared by every account of the wallet, so before pass
 * p23-coldaa finding 3 the recipient's Activity — Account 2's, for a
 * speed-up Account 1 sent to it — carried "Speed-up of transaction …" for a
 * transaction it never sent.
 */
export function replacementRowLine(records: readonly PendingRecord[], chain: string, id: string, viewer: string): string | null {
  const h = lower(id);
  const me = lower(viewer);
  for (const r of records) {
    if ((r.kind !== 'resolved' && r.kind !== 'marker') || r.chain !== chain || r.minedHash !== h || r.from !== me) continue;
    if (r.outcome === 'replaced') return `Speed-up of transaction ${shortHash(r.original)} (nonce ${r.nonce}).`;
    if (r.outcome === 'cancelled') return `Cancellation of transaction ${shortHash(r.original)} (nonce ${r.nonce}).`;
    if (r.outcome === 'superseded') return `Sent in place of transaction ${shortHash(r.original)} (nonce ${r.nonce}), which will never be included.`;
    return `Included before its replacement (nonce ${r.nonce}); the replacement was rejected.`;
  }
  return null;
}

/** A token the pending line may name (the active network's tracked tokens). */
export interface PendingLineToken {
  /** The token contract (any case). */
  contract: string;
  symbol: string;
  decimals: number;
}

/**
 * transfer(address,uint256) calldata (selector 0xa9059cbb, exactly two
 * words, the address word's top 12 bytes zero): its recipient and amount.
 * Null for any other data.
 */
export function decodeTokenTransferData(data: string): { recipient: string; amount: bigint } | null {
  const d = data.toLowerCase();
  if (!/^0xa9059cbb[0-9a-f]{128}$/.test(d)) return null;
  const addressWord = d.slice(10, 74);
  if (!/^0{24}/.test(addressWord)) return null;
  return { recipient: `0x${addressWord.slice(24)}`, amount: BigInt(`0x${d.slice(74)}`) };
}

/**
 * "Pending: …" line for a group, from the original transaction (amounts exact).
 *
 * Pass p22b: a token send (an ERC-20 transfer, value 0) is described by its
 * transfer — the amount and the recipient — instead of "calls <the token
 * contract>". Every token send is recorded the same way, from the Send
 * screen (send-erc20.ts sendErc20 → sendEvm) and from the cold-signing
 * screen (sendEvmWithSignature): `to` is the token contract and `data` the
 * transfer call, so the line is decoded here, for both, from the record
 * itself. `tokens` (the network's tracked tokens) give the symbol and
 * decimals; a token not among them is named by its contract and the amount
 * in base units.
 */
export function pendingGroupSentence(
  group: NonceGroup,
  options: { nativeSymbol: string; nowMs: number; tokens?: readonly PendingLineToken[] },
): string {
  const tx = group.original;
  const minutes = Math.max(0, Math.floor((options.nowMs - tx.sentAt) / 60_000));
  const age = minutes === 0 ? 'less than a minute ago' : minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const transfer = BigInt(tx.value) === 0n ? decodeTokenTransferData(tx.data) : null;
  const token = transfer ? (options.tokens ?? []).find((t) => t.contract.toLowerCase() === tx.to) : undefined;
  const what = transfer
    ? token
      ? `sends ${formatUnits(transfer.amount, token.decimals, token.decimals)} ${token.symbol} to ${transfer.recipient} (token contract ${tx.to})`
      : `sends ${transfer.amount.toString()} base units of the token at ${tx.to} to ${transfer.recipient}`
    : tx.data === '0x'
      ? `sends ${formatUnits(BigInt(tx.value), 18, 18)} ${options.nativeSymbol} to ${tx.to}`
      : BigInt(tx.value) > 0n
        ? `calls ${tx.to} with ${formatUnits(BigInt(tx.value), 18, 18)} ${options.nativeSymbol}`
        : `calls ${tx.to}`;
  return `Waiting to be included: transaction ${shortHash(tx.hash)} (nonce ${group.nonce}) ${what}, sent ${age}.${laterBroadcastsSentence(group)}`;
}

/**
 * What else was broadcast at the group's nonce after its original, worded
 * from each record's action (the e55e5ce / f297e8b leftover, phase 24 item
 * B): a speed-up or a cancellation is a "replacement"; another ordinary
 * send at the same nonce (the stuck-nonce case of pass p22b, a fresh send
 * reviewed at a nonce the endpoint still reported as pending) is not, and
 * reads "1 more transaction sent at this nonce since.". Empty when the
 * original is the only broadcast; both clauses when both kinds exist.
 */
export function laterBroadcastsSentence(group: NonceGroup): string {
  const later = group.txs.filter((t) => t !== group.original);
  const replacements = later.filter((t) => t.action !== 'send').length;
  const sends = later.length - replacements;
  let out = '';
  if (replacements > 0) out += ` ${replacements} replacement${replacements > 1 ? 's' : ''} sent since.`;
  if (sends > 0) out += ` ${sends} more transaction${sends > 1 ? 's' : ''} sent at this nonce since.`;
  return out;
}

/** The pool line under a pending group. */
export function poolSentence(status: Extract<GroupStatus, { state: 'pending' }>, group: NonceGroup): string {
  const latest = group.latest.hash;
  if (status.inPool.includes(latest)) return 'The network endpoint lists it as waiting in its pool.';
  if (status.inPool.length > 0) return 'The network endpoint lists an earlier version of it as waiting in its pool.';
  return (
    'The network endpoint does not list it right now. It may still be waiting elsewhere in the network, or it ' +
    'may have been dropped; a speed-up sends it again with higher fees.'
  );
}

/** Fee line ("Max fee 0.000000001 gwei per gas, priority 0.000000001 gwei") for a record. */
export function feeLine(maxFeePerGas: bigint, maxPriorityFeePerGas: bigint): string {
  return `max fee ${formatUnits(maxFeePerGas, 9, 9)} gwei per gas, priority fee ${formatUnits(maxPriorityFeePerGas, 9, 9)} gwei`;
}

// ---------------------------------------------------------------------------
// Smart-account operations
// ---------------------------------------------------------------------------

export type UserOpStatus =
  | { state: 'included'; success: boolean | null; txHash: string | null }
  | { state: 'in-bundler' }
  | { state: 'unknown'; resendOffered: boolean }
  /**
   * Slice p29-G: the bundler has neither a receipt nor the operation, and
   * the account's EntryPoint sequence for the record's lane, read now, is
   * above the one it was signed for (wallet/lanes.ts placeUsedByAnother):
   * another operation took its place and it can never be included. Only for
   * a record that stores its nonce, and only from those reads.
   */
  | { state: 'place-used' };

/**
 * One status read for a smart-account operation through its bundler:
 * eth_getUserOperationReceipt (null "in case the UserOperation is not yet
 * included in a block"), then eth_getUserOperationByHash, which per
 * ERC-7769 (ethereum/ERCs 0578f46b, ERCS/erc-7769.md lines 218–235) returns
 * the operation with a null blockNumber while it is pending in the bundler's
 * mempool — or MAY return null then — and null otherwise. So a null answer
 * cannot prove the operation was dropped; only after
 * USEROP_UNKNOWN_AFTER_MS of no record at all is "Send again" offered.
 */
export async function checkUserOperation(
  bundler: (method: string, params: unknown[]) => Promise<unknown>,
  record: Pick<PendingUserOpRecord, 'userOpHash' | 'sentAt'> & Partial<Pick<PendingUserOpRecord, 'nonceKey' | 'nonce'>>,
  nowMs: number,
  options: {
    /**
     * Slice p29-G: asked only when the bundler has neither a receipt nor the
     * operation and the record stores its nonce. Resolves true when the
     * account's lane has moved past the record (the caller reads the
     * EntryPoint sequence and decides with wallet/lanes.ts
     * placeUsedByAnother), false otherwise; a failure (a rejection) counts
     * as false, so the status stays what the bundler's answers say.
     */
    placeUsed?: (record: Pick<PendingUserOpRecord, 'nonceKey' | 'nonce'>) => Promise<boolean>;
  } = {},
): Promise<UserOpStatus> {
  const receipt = (await bundler('eth_getUserOperationReceipt', [record.userOpHash])) as Record<string, unknown> | null;
  if (receipt && typeof receipt === 'object') {
    const success = typeof receipt.success === 'boolean' ? receipt.success : receipt.success === '0x1' ? true : receipt.success === '0x0' ? false : null;
    const inner = receipt.receipt as Record<string, unknown> | undefined;
    const txHash =
      inner && typeof inner.transactionHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(inner.transactionHash)
        ? inner.transactionHash
        : null;
    return { state: 'included', success, txHash };
  }
  let op: unknown = null;
  try {
    op = await bundler('eth_getUserOperationByHash', [record.userOpHash]);
  } catch {
    // Some bundlers do not serve the lookup; treat as "no record".
    op = null;
  }
  if (op && typeof op === 'object') return { state: 'in-bundler' };
  if (options.placeUsed && typeof record.nonce === 'string' && typeof record.nonceKey === 'string') {
    const used = await options.placeUsed(record).catch(() => false);
    if (used === true) return { state: 'place-used' };
  }
  return { state: 'unknown', resendOffered: nowMs - record.sentAt >= USEROP_UNKNOWN_AFTER_MS };
}

/**
 * The status line for a smart-account operation. For a dropped one, "Send
 * again" is offered only for an operation from the Send screen with a
 * pre-fill (userOpCanBeSentAgain); every other operation's line says where
 * to try again instead (USEROP_RETRY_SENTENCES). Without `record` the old
 * Send-screen wording is kept.
 */
export function userOpStatusSentence(
  status: UserOpStatus,
  record?: Pick<PendingUserOpRecord, 'origin' | 'resend'>,
): string {
  if (status.state === 'included') {
    return status.success === false
      ? 'Included, but the operation reverted.'
      : `Included${status.txHash ? ` in transaction ${shortHash(status.txHash)}` : ''}.`;
  }
  if (status.state === 'in-bundler') return 'The bundler still holds it and has not included it yet.';
  if (status.state === 'place-used') return t('pending.userop.placeUsed');
  if (!status.resendOffered) {
    return 'The bundler has no record of it right now. That can mean it is still waiting or that it was dropped; check again in a few minutes.';
  }
  // Slice p29-G: a "most likely dropped" operation is still a signed
  // operation for its place in the account's order; it stays includable
  // until another operation takes that place, and the card says so.
  const stillPossible = t('pending.userop.couldStillBeIncluded');
  if (!record || userOpCanBeSentAgain(record)) return `${USEROP_RESEND_OFFER} ${stillPossible}`;
  return `${USEROP_DROPPED_SENTENCE} ${stillPossible} ${USEROP_RETRY_SENTENCES[userOpOrigin(record)]}`;
}

/** True only where a re-quote path exists: an operation from the Send screen that it can fill in again. */
export function userOpCanBeSentAgain(record: Pick<PendingUserOpRecord, 'origin' | 'resend'>): boolean {
  return userOpOrigin(record) === 'send' && record.resend !== null;
}

export const USEROP_DROPPED_SENTENCE =
  'The bundler has had no record of this operation for more than 10 minutes, so it was most likely dropped.';

/** Where to try again, per submission path (shown after USEROP_DROPPED_SENTENCE). */
export const USEROP_RETRY_SENTENCES: Readonly<Record<AaOperationKind, string>> = {
  send: 'To try again, open Send and enter it again; this operation cannot be filled in again automatically.',
  swap: 'To try again, open Swap and get a new quote; nothing is resent from here.',
  staking: 'To try again, open Staking and review it again; nothing is resent from here.',
  'session-setup':
    'To try again, open Sessions and check the key there before setting it up or revoking it again; nothing is resent from here.',
  'session-op': 'To try again, open Sessions and send it again from the session; nothing is resent from here.',
  'recurring-payment':
    'Open Sessions: it reads from the chain whether the payment counted and offers it again while it is due. Nothing is resent from here.',
  'dca-swap':
    'Open Sessions: it reads from the chain whether the swap counted and offers it again while it is due. Nothing is resent from here.',
  walletconnect: 'To try again, ask the app to send the request again; this wallet cannot resend an app’s request from here.',
  browser: 'To try again, open the app in the in-app browser (Apps) and send it again from there; nothing is resent from here.',
  multisig:
    'To try again, open Multisig and build the operation again; the co-signers approve the new request. Nothing is resent from here.',
  bridge: 'To try again, open Bridge and get a new quote; nothing is resent from here.',
  'cold-aa':
    'To try again, open Send with an off-line signer, review the send again and have the new request signed; nothing is resent from here.',
  handle:
    'To try again, open Wallet handle (ENS): it reads from the chain which step of the registration is done and offers the next one. Nothing is resent from here.',
  lending: 'To try again, open Lend: it reads your position and the reserve again before a new quote; nothing is resent from here.',
  other: 'To try again, go back to the screen you sent it from and review it again; nothing is resent from here.',
};

/** How the card names where an operation came from (none for 'other'). */
export const USEROP_ORIGIN_PHRASES: Readonly<Record<AaOperationKind, string>> = {
  send: 'from Send',
  swap: 'from Swap',
  staking: 'from Staking',
  'session-setup': 'from Sessions (setting up or revoking a key)',
  'session-op': 'signed by a session key from Sessions',
  'recurring-payment': 'a recurring payment signed by its payment key',
  'dca-swap': 'a recurring swap signed by its swap key',
  walletconnect: 'requested by an app connected through WalletConnect',
  browser: 'requested by an app in the in-app browser',
  multisig: 'submitted for a multisig account',
  bridge: 'from Bridge',
  'cold-aa': 'from an off-line signer',
  handle: 'from Wallet handle (ENS)',
  lending: 'from Lend',
  other: '',
};

/**
 * The card's first line. An operation from Send with a pre-fill keeps the
 * phase 19 wording ("…: 0.5 USDC to 0x…"); every other one names where it
 * came from, e.g. "Smart-account operation 0x1234…abcd from Swap."
 */
export function userOpCardTitle(record: Pick<PendingUserOpRecord, 'userOpHash' | 'origin' | 'resend'>): string {
  const head = `Smart-account operation ${shortHash(record.userOpHash)}`;
  if (record.resend) {
    return `${head}: ${formatUnits(BigInt(record.resend.amount), record.resend.decimals, record.resend.decimals)} ${record.resend.symbol} to ${record.resend.recipient}.`;
  }
  const phrase = USEROP_ORIGIN_PHRASES[userOpOrigin(record)];
  return phrase ? `${head} ${phrase}.` : `${head}.`;
}

/**
 * What "Send again" can pre-fill for a smart-account operation from the Send
 * screen: a token transfer (its recipient and amount) or a plain native
 * transfer (one call, no calldata). Null for anything else (an NFT, a
 * batch), which then offers no "Send again".
 */
export function userOpResendFor(
  quote: Pick<AaSendQuote, 'to' | 'amount' | 'calls' | 'token'>,
  options: { nativeSymbol: string; nativeDecimals: number; tokenId: string | null; nft: boolean },
): PendingUserOpRecord['resend'] {
  if (options.nft) return null;
  if (quote.token) {
    if (!options.tokenId) return null;
    return {
      recipient: quote.token.recipient,
      amount: quote.token.amount.toString(),
      decimals: quote.token.decimals,
      symbol: quote.token.symbol,
      tokenId: options.tokenId,
    };
  }
  const userCalls = quote.calls.filter((c) => !(c.data && c.data.length > 0));
  if (userCalls.length !== 1 || quote.calls.length !== 1 || quote.amount <= 0n) return null;
  return {
    recipient: quote.to,
    amount: quote.amount.toString(),
    decimals: options.nativeDecimals,
    symbol: options.nativeSymbol,
    tokenId: null,
  };
}

/** Smart-account records of one owner on one chain, newest first. */
export function userOpsFor(records: readonly PendingRecord[], chain: string, owner: string): PendingUserOpRecord[] {
  const o = lower(owner);
  return records
    .filter((r): r is PendingUserOpRecord => r.kind === 'userop' && r.chain === chain && r.owner === o)
    .sort((a, b) => b.sentAt - a.sentAt);
}

// ---------------------------------------------------------------------------
// Solana token transfers (phase 25 item 0b)
// ---------------------------------------------------------------------------

/**
 * A Solana transfer the node does not know for this long is offered as
 * "most likely dropped" (judgement: ten minutes, as for a smart-account
 * operation). A Solana transaction names a recent blockhash, and Solana's
 * documentation (solana-foundation/solana-com at 31f66e08,
 * apps/docs/content/docs/en/core/transactions/transaction-structure.mdx line
 * 215, read 2026-11-09) says: "A blockhash expires after 150 slots. If the
 * blockhash is no longer valid when the transaction arrives, it is rejected
 * with BlockhashNotFound" — so a transaction still unknown long after its
 * blockhash was fetched can no longer be included. Ten minutes is many times
 * 150 slots at the slot times the documentation states (its
 * tools/transaction-landing.mdx line 253: "roughly 30 seconds at 200ms slot
 * times"); the wallet does not read block heights to decide it exactly.
 */
export const SOLANA_UNKNOWN_AFTER_MS = 10 * 60 * 1000;

/** Shown on every Solana card while its transfer may still be pending. */
export const SOLANA_NO_REPLACEMENT_SENTENCE =
  'A Solana transaction cannot be sped up or cancelled: Solana has no account nonce to send a replacement under, ' +
  'and once its recent blockhash expires (after 150 slots) it can no longer be included.';

export const SOLANA_NOT_SEEN_SENTENCE =
  'The network endpoint does not list this transaction yet. This list checks again every 15 seconds.';

export const SOLANA_PROCESSED_SENTENCE =
  'The network endpoint has seen this transaction in a block that is not confirmed yet. This list checks again every 15 seconds.';

export const SOLANA_DROPPED_SENTENCE =
  'The network endpoint has had no record of this transaction for more than 10 minutes, so it was most likely dropped: ' +
  'its recent blockhash has expired, so it can no longer be included.';

export const SOLANA_RETRY_SENTENCE =
  'Nothing is resent from here. To try again, open the token’s Send screen from Home and review the send again.';

/** The fields that make two Solana token sends "the same send" for the double-send guard. */
export interface SolanaTransferLike {
  chain: string;
  sender: string;
  mint: string;
  recipient: string;
  amount: string;
}

/**
 * The newest listed Solana transfer with the same network, sender, mint,
 * recipient and amount that is younger than SOLANA_UNKNOWN_AFTER_MS, or null.
 * A Solana send signed again gets a fresh blockhash and so a NEW signature:
 * unlike an EVM transaction (whose second broadcast of the same nonce
 * replaces the first), both could be included. The token send therefore
 * refuses to sign the same send again while such a record waits
 * (wallet/spl-tokens.ts SplSendStillPendingError).
 */
export function openSolanaTransferLike(
  records: readonly PendingRecord[],
  like: SolanaTransferLike,
  nowMs: number,
): PendingSolanaRecord | null {
  const found = records
    .filter(
      (r): r is PendingSolanaRecord =>
        r.kind === 'solana' &&
        r.chain === like.chain &&
        r.sender === like.sender &&
        r.mint === like.mint &&
        r.recipient === like.recipient &&
        r.amount === like.amount &&
        nowMs - r.sentAt < SOLANA_UNKNOWN_AFTER_MS,
    )
    .sort((a, b) => b.sentAt - a.sentAt);
  return found[0] ?? null;
}

/** The Solana transfers of one sender on one network, newest first. */
export function solanaTransfersFor(records: readonly PendingRecord[], chain: string, sender: string): PendingSolanaRecord[] {
  return records
    .filter((r): r is PendingSolanaRecord => r.kind === 'solana' && r.chain === chain && r.sender === sender)
    .sort((a, b) => b.sentAt - a.sentAt);
}

/** What getSignatureStatuses answered for one signature (the engine's SignatureStatus, read structurally). */
export interface SolanaSignatureStatus {
  slot: number;
  confirmations: number | null;
  err: unknown;
  confirmationStatus: string | null;
}

/** The part of the engine's SolanaRpcClient the status check uses. */
export interface SolanaStatusReader {
  getSignatureStatuses(signatures: string[], searchTransactionHistory?: boolean): Promise<(SolanaSignatureStatus | null)[]>;
}

export type SolanaTransferStatus =
  | { state: 'included'; ok: boolean; slot: number; confirmationStatus: 'confirmed' | 'finalized'; err: string | null }
  | { state: 'processed'; slot: number }
  | { state: 'not-seen'; dropped: boolean };

/**
 * One status from getSignatureStatuses. Solana's documentation
 * (rpc/http/getsignaturestatuses.mdx at 31f66e08, lines 199–202): a null
 * `confirmations` "means the transaction is rooted and finalized by a
 * supermajority of stake", `err` is null when it succeeded, and
 * `confirmationStatus` is processed, confirmed or finalized. Confirmed or
 * finalized (or a null confirmations count) counts as included; processed
 * does not yet.
 */
export function solanaStatusFrom(status: SolanaSignatureStatus | null, record: Pick<PendingSolanaRecord, 'sentAt'>, nowMs: number): SolanaTransferStatus {
  if (status === null || status === undefined) {
    return { state: 'not-seen', dropped: nowMs - record.sentAt > SOLANA_UNKNOWN_AFTER_MS };
  }
  const finalized = status.confirmations === null || status.confirmationStatus === 'finalized';
  if (finalized || status.confirmationStatus === 'confirmed') {
    const failed = status.err !== null && status.err !== undefined;
    return {
      state: 'included',
      ok: !failed,
      slot: status.slot,
      confirmationStatus: finalized ? 'finalized' : 'confirmed',
      err: failed ? JSON.stringify(status.err) : null,
    };
  }
  return { state: 'processed', slot: status.slot };
}

/**
 * Reads the statuses of several Solana transfers in ONE getSignatureStatuses
 * request (the method takes up to 256 signatures), with
 * searchTransactionHistory on, because without it the method "only searches
 * the recent status cache of signatures" (getsignaturestatuses.mdx lines
 * 19–22) and an older transfer would read as unknown.
 */
export async function checkSolanaTransfers(
  reader: SolanaStatusReader,
  records: readonly PendingSolanaRecord[],
  nowMs: number,
): Promise<Record<string, SolanaTransferStatus>> {
  const out: Record<string, SolanaTransferStatus> = {};
  if (records.length === 0) return out;
  const batch = records.slice(0, 256);
  const answers = await reader.getSignatureStatuses(batch.map((r) => r.signature), true);
  if (!Array.isArray(answers) || answers.length !== batch.length) {
    throw new Error('The network endpoint answered getSignatureStatuses with a list of the wrong length.');
  }
  batch.forEach((r, i) => {
    out[r.signature] = solanaStatusFrom(answers[i] ?? null, r, nowMs);
  });
  return out;
}

function shortSolana(text: string): string {
  return text.length > 12 ? `${text.slice(0, 4)}…${text.slice(-4)}` : text;
}

/** The card's first line: what was sent, from the record alone. */
export function solanaCardTitle(record: PendingSolanaRecord, nowMs: number): string {
  return (
    `Solana token send ${shortSolana(record.signature)}: ${formatUnits(BigInt(record.amount), record.decimals, record.decimals)} ` +
    `${record.symbol} to ${shortSolana(record.recipient)}, sent ${ageText(nowMs - record.sentAt)}.`
  );
}

function ageText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'less than a minute ago';
  if (minutes === 1) return '1 minute ago';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
}

/** The card's status line for a Solana transfer. */
export function solanaStatusSentence(status: SolanaTransferStatus): string {
  if (status.state === 'included') {
    return status.ok
      ? `Included: the network endpoint reports it ${status.confirmationStatus} (slot ${status.slot}).`
      : `Included in slot ${status.slot}, but it failed on-chain, so no tokens moved; the network fee was still paid. Technical detail: ${status.err}`;
  }
  if (status.state === 'processed') return SOLANA_PROCESSED_SENTENCE;
  return status.dropped ? `${SOLANA_DROPPED_SENTENCE} ${SOLANA_RETRY_SENTENCE}` : SOLANA_NOT_SEEN_SENTENCE;
}

/** Whether the card still shows SOLANA_NO_REPLACEMENT_SENTENCE (not once it reads "Included …"). */
export function solanaShowsNoReplacementSentence(status: SolanaTransferStatus | null | undefined): boolean {
  return status?.state !== 'included';
}

/** What the Solana part of the pending section draws, from one registry snapshot. */
export interface SolanaPendingView {
  registry: PendingRegistry;
  transfers: PendingSolanaRecord[];
  statuses: Readonly<Record<string, SolanaTransferStatus>>;
  /** Transfers this re-read found included and removed from the registry, shown once more. */
  settled: readonly PendingSolanaRecord[];
  /** When this view was drawn (Unix milliseconds; the card's "sent … ago"). */
  nowMs: number;
}

/**
 * The Solana section's re-read (its focus and its 15-second poll): draws at
 * once from the registry, then asks the network endpoint about every listed
 * transfer of this sender on this network in one request, removes the ones
 * a block included (shown once more with "Included …", as an included
 * smart-account operation is), and draws again. A failed read leaves every
 * record and its shown status as they were. Refreshes may overlap: an older
 * answer never draws over a newer one.
 */
export function createSolanaPendingRefresher(options: {
  sender: string;
  /** The Solana network serving the slot now and a status reader for it; null when no endpoint is configured. */
  reader: () => Promise<{ chain: string; reader: SolanaStatusReader } | null>;
  apply: (view: SolanaPendingView) => void;
  store?: PendingStore;
  now?: () => number;
}): PendingSectionRefresher {
  const store = options.store ?? AsyncStorage;
  const now = options.now ?? Date.now;
  let started = 0;
  let drawnFirst = 0;
  let drawnFinal = 0;
  let shown: Record<string, SolanaTransferStatus> = {};
  const draw = (view: SolanaPendingView) => {
    shown = { ...view.statuses };
    options.apply(view);
  };
  return {
    async refresh() {
      const seq = ++started;
      let source: { chain: string; reader: SolanaStatusReader } | null = null;
      try {
        source = await options.reader();
      } catch {
        source = null;
      }
      if (!source) return;
      const { chain } = source;
      let registry: PendingRegistry;
      try {
        registry = await loadPendingRegistry(store);
      } catch {
        registry = { records: [], readOnly: true };
      }
      const listed = solanaTransfersFor(registry.records, chain, options.sender);
      if (seq > drawnFinal && seq > drawnFirst) {
        drawnFirst = seq;
        draw({ registry, transfers: listed, statuses: pick(shown, listed), settled: [], nowMs: now() });
      }
      if (listed.length === 0) return;
      let statuses: Record<string, SolanaTransferStatus>;
      try {
        statuses = await checkSolanaTransfers(source.reader, listed, now());
      } catch {
        return;
      }
      const settled: PendingSolanaRecord[] = [];
      for (const record of listed) {
        if (statuses[record.signature]?.state === 'included' && !registry.readOnly) {
          try {
            await forgetSolanaTransfer({ chain, signature: record.signature }, store, now());
            settled.push(record);
          } catch {
            // The next re-read tries again.
          }
        }
      }
      let after: PendingRegistry;
      try {
        after = await loadPendingRegistry(store);
      } catch {
        return;
      }
      if (seq <= drawnFinal) return;
      drawnFinal = seq;
      const transfers = solanaTransfersFor(after.records, chain, options.sender);
      draw({ registry: after, transfers, statuses: { ...pick(shown, transfers), ...statuses }, settled, nowMs: now() });
    },
  };
}

function pick(statuses: Readonly<Record<string, SolanaTransferStatus>>, records: readonly PendingSolanaRecord[]): Record<string, SolanaTransferStatus> {
  const out: Record<string, SolanaTransferStatus> = {};
  for (const r of records) if (statuses[r.signature]) out[r.signature] = statuses[r.signature]!;
  return out;
}
