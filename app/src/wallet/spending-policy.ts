import { AsyncStorage, readStoreItem, removeStoreItem, writeStoreItem, STORE_KEYS } from './store-keys.ts';
import { encodeEnvelope, readEnvelope, type EnvelopeFormat } from './stored-envelope.ts';
import type { RemovableKeyValueStore } from './store-keys.ts';
import { base58 } from '@scure/base';
import { toChecksumAddress as checksumBytes } from '@shiba-wallet/core';
import type { FungibleAsset } from '@shiba-wallet/core';
import {
  SPENDING_LIMIT_NATIVE_TOKEN,
  SPENDING_POLICY_MAX_WINDOW_SECONDS,
  SPENDING_POLICY_MIN_WINDOW_SECONDS,
  balanceDeltasFromAssetChanges,
  evaluateSpendingPolicy,
  outflowsFromDeltas,
  simulateAssetChanges,
  toBytes,
  toHex,
  validateSpendingPolicy,
} from '@shiba-wallet/chains-evm';
import type {
  AssetChange,
  SpendingPolicyDecision,
  SpendingPolicyEntry,
  SpendingPolicyRule,
  SpendingRecord,
} from '@shiba-wallet/chains-evm';
import { SOLANA_DEVNET_CAIP2, SOLANA_MAINNET_CAIP2 } from '@shiba-wallet/chains-solana';
import { spendingWindowText } from './period-text.ts';
// Explicit .ts extensions: this module is imported by
// scripts/check-spending-policy.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { addEvmSentListener, evmQuoteSpendInput, type EvmSendQuote, type EvmSentEvent } from './send.ts';
import { aaQuoteSpendInput, addAaSentListener, type AaSendQuote, type AaSentEvent } from './aa.ts';
import {
  addBroadcastSpendRecorder,
  type BroadcastSpend,
  type BroadcastSpendRecorder,
  type BroadcastSpendState,
} from './broadcast-spend.ts';
import { addNonceSettledListener, type NonceSettledEvent } from './pending-transactions.ts';
import type { Erc20SendQuote } from './send-erc20.ts';
import type { NftSendQuote } from './send-nft.ts';
import type { KeyValueStore } from './tokens.ts';
import { knownTokensForChain } from './tokens.ts';
import { formatUnits, groupThousands } from './balances.ts';
import { simulationTransport } from './simulation.ts';
import { maskAmount } from '../config/prefs.ts';
import { localize, t } from '../i18n/index.ts';
import { spokenShortAddress } from '../a11y.ts';

/**
 * App-enforced spending policy (phase 12 item 3; feature 19 at the honest
 * level).
 *
 * WHAT THIS IS. Per-token caps over a rolling time window ("at most 0.1 ETH
 * per 24 hours"), set per account and per EVM network, checked by THIS APP
 * before it signs a send. The arithmetic is the engine's:
 * packages/chains-evm/src/kernel-spending.ts validateSpendingPolicy (every
 * saved list is validated by it), evaluateSpendingPolicy (the decision —
 * enforcement is always 'client-side'), balanceDeltasFromAssetChanges and
 * outflowsFromDeltas (what a simulated operation takes out of the account).
 *
 * WHAT THIS IS NOT. Nothing on-chain enforces it. Phase 11 item 1 found that
 * no deployed, audited module can enforce an account-wide limit on Kernel
 * v3.3 (ZeroDev's SpendingLimit hook implements the Kernel v3.0 postCheck
 * and reverts every operation on v3.1–v3.3; and the owner EOA can bypass any
 * validation hook with a direct transaction). So every screen says
 * SPENDING_HONESTY_SENTENCE, and nothing here claims more.
 *
 * SCOPE. A policy belongs to (CAIP-2 EVM chain, owner EOA address). The
 * owner is the active account's own Ethereum address — the key that signs
 * both its plain sends and its smart-account operations — so one policy
 * covers what leaves the EOA AND what leaves its smart account (both are
 * the same user-facing account). Bitcoin and Dogecoin are not covered.
 *
 * SOLANA (phase 26 item 3b). A second kind of scope: (Solana CAIP-2 chain —
 * mainnet or devnet, the two ids @shiba-wallet/chains-solana names —, the
 * account's own Solana address, base58), holding limits on Solana TOKENS
 * only, keyed by the mint (base58, kept exactly as written: base58 is
 * case-sensitive, so owner, mint and signature are never lower-cased). What
 * counts is the token amount a Solana token send takes out of the sender's
 * associated token account (wallet/spl-tokens.ts: the quote's `amount`, the
 * transferChecked amount; an issuer's transfer fee is withheld from what the
 * recipient receives, not added to it). The network fee and any rent are
 * lamports — SOL, a different asset — and are never counted against a
 * token limit; a limit on SOL itself cannot be saved in a Solana scope, nor
 * "Send anyway", nor "count network fees". The engine's rules take 20-byte
 * hex tokens only (packages/chains-evm/src/kernel-spending.ts
 * requireAddress), so every engine call for a Solana scope maps the scope's
 * mints to STAND-IN tokens (0x…01, 0x…02, in the order of the scope's
 * limits; solanaStandIns) for that call alone and maps the entries back to
 * the mint before anything is returned; nothing stand-in is ever stored. The
 * engine's arithmetic only compares tokens for equality, so the decision is
 * the same one it would make on the mints. A Solana send is checked by
 * evaluateSolanaTokenSend before the device check and counted under its
 * signature by solanaSpendingGate (record before the broadcast, release on a
 * definite refusal when this attempt created the records, kept on an open
 * outcome, re-keyed if the node returned another signature) — the
 * ./broadcast-spend.ts rules, wired through wallet/spl-tokens.ts runSplSend.
 * An OLDER build of this app reading a store that holds a Solana scope
 * finds a key it cannot parse and treats the whole store as damaged (it
 * then signs nothing until the limits are reset); a version bump would not
 * avoid that, since an older build refuses any other version too.
 *
 * WHAT COUNTS. The outflows of the transaction or operation from the
 * address that sends it: from the balance-change simulation (eth_simulateV1
 * through simulation.ts's transport and the engine's simulateAssetChanges —
 * the same computation as the confirm screen's preview card) when it is
 * available, combined with what the wallet itself can read from the
 * transaction (native value; ERC-20 transfer/transferFrom calldata; the
 * swap's quoted sell amount): per token, the LARGER of the two, so a
 * preview can add an outflow the calldata hides but can never lower what
 * the wallet knows leaves the account. Without a preview, only the
 * transaction's own amounts count, and the review says so. The network fee
 * counts only for a native-coin policy whose "count network fees" switch is
 * on (default off); the fee counted is the quote's worst case.
 *
 * HISTORY. A spend is counted BEFORE its broadcast (the bounded-broadcast
 * follow-ups of phase 23 item 8; ./broadcast-spend.ts): when send.ts
 * broadcastRecorded or aa.ts submitWithPendingRecord records the
 * transaction or operation in the pending registry, under the hash computed
 * on the device. A definite refusal (the node or bundler answered with an
 * error) releases what that attempt counted; a broadcast whose outcome is
 * unknown (no answer in time, an HTTP 5xx, a dropped connection) stays
 * counted, because it may have gone through. The acceptance recorders
 * (send.ts sendEvm → addEvmSentListener, aa.ts sendAa → addAaSentListener,
 * and the screens' recordAcceptedSpend calls) still run, but a spend whose
 * hash is already in the history is never added again: a send is counted
 * once. When the pending registry later learns that a counted transaction
 * can never be included (its nonce went to a cancellation or another send;
 * pending-transactions.ts addNonceSettledListener, without a new network
 * read), its records are released. Acceptance is not inclusion: an
 * accepted transaction that later fails still counts (the conservative
 * side). Only tokens that have a policy in the scope are recorded, and only
 * while one exists ("Sends made before a limit existed are not counted").
 * Records older than the scope's longest window are pruned.
 *
 * FAILURE MODES. Unreadable or malformed stored data fails CLOSED for the
 * check (the send is not signed; the message points at Settings, where the
 * data can be reset) — a limit that silently stops limiting would be worse.
 * A scope with no policy costs nothing: no simulation, no history.
 *
 * Deliberately free of React Native imports (AsyncStorage is injectable) so
 * scripts/check-spending-policy.mjs exercises the exact code the screens
 * run.
 */

// ---------------------------------------------------------------------------
// User-facing sentences (asserted by scripts/check-spending-policy.mjs)
// ---------------------------------------------------------------------------

/** Settings section title and screen title. */
export const SPENDING_SECTION_TITLE = 'Spending limits (this app only)';

/** Shown on every spending-limit surface (mirrors the readiness card's honesty). */
export const SPENDING_HONESTY_SENTENCE =
  'Enforced by this app only. Anyone with your recovery phrase, and keys used outside this app, ' +
  'are not limited.';

/** Settings hint above the button. */
export const SPENDING_SETTINGS_HINT =
  'Set a maximum per token over a time window (for example 0.1 ETH per 24 hours) for this ' +
  'account on this network. The app checks it before it signs a send, swap, smart-account ' +
  'operation or WalletConnect transaction.';

/** Screen explainer (below the honesty sentence). */
export const SPENDING_SCREEN_EXPLAINER =
  'A limit covers what leaves this account on this network: your own address and its smart ' +
  'account. Amounts come from the balance-change preview when the network supports it, ' +
  'otherwise from the transaction itself. Network fees count only if you switch that on for ' +
  'the network’s own coin. Only sends made in this app while a limit exists are counted. ' +
  'Bitcoin and Dogecoin are not covered; Solana tokens have their own section below.';

/** Why on-chain limits are not offered (phase 11 item 1 finding). */
export const SPENDING_NO_ONCHAIN_NOTE =
  'Limits enforced by the blockchain are not offered: no audited module that works with this ' +
  'wallet’s smart accounts exists today, and the account’s own key could bypass one anyway.';

export const SPENDING_BLOCK_TITLE = 'Over your spending limit';
export const SPENDING_UNREADABLE_TITLE = 'Spending limits could not be checked';
export const SPENDING_UNREADABLE_MESSAGE =
  'Your spending limits could not be read, so this app did not sign anything. Try again; if it ' +
  'keeps happening, open Settings → Spending limits (this app only) and reset them.';
export const SPENDING_OVERRIDE_ALLOWED_SENTENCE =
  'This limit was set up to allow “Send anyway”. Choosing it still asks for the same device ' +
  'check (fingerprint, face or passcode) as every send.';
export const SPENDING_OVERRIDE_OFF_SENTENCE =
  'To send it, raise or remove the limit in Settings → Spending limits (this app only).';
export const SPENDING_QUOTE_BASIS_NOTE =
  'The balance-change preview was not available, so only the amounts this app could read from ' +
  'the transaction itself were counted; tokens a contract call might move were not.';
export const SPENDING_REVIEW_CHECKED_NOTE = 'Checked against this send when you confirm.';
export const SPENDING_NOT_COUNTED_BEFORE_NOTE = 'Sends made before a limit existed are not counted.';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Native coin of the EVM chain, as the engine names it (the zero address). */
export const NATIVE_TOKEN = SPENDING_LIMIT_NATIVE_TOKEN;

/** App choice (not a standard): at most this many limits per account and network. */
export const MAX_SPENDING_POLICIES = 8;

/**
 * App choice: at most this many history records per account and network
 * (newest kept). At one send a minute for 30 days that is far below the
 * real rate of any wallet; it bounds storage, not the check.
 */
export const MAX_SPENDING_RECORDS = 2000;

/** Staged checks are matched to a send for this long (milliseconds). */
export const STAGE_TTL_MS = 15 * 60 * 1000;

export interface SpendingScope {
  /** CAIP-2 EVM chain id, e.g. 'eip155:11155111', or a Solana CAIP-2 id (isSolanaScopeChain). */
  chain: string;
  /** The account's own EOA address (owner of its smart account), or its Solana address (base58) in a Solana scope. */
  owner: string;
}

export interface SpendingPolicy {
  id: string;
  /** EIP-55 ERC-20 contract, or NATIVE_TOKEN for the chain's coin. */
  token: string;
  symbol: string;
  decimals: number;
  /** Maximum outflow per window, in the token's base units. */
  cap: bigint;
  windowSeconds: number;
  /** Offer "Send anyway" (behind the device check) when this limit blocks. Default off. */
  allowOverride: boolean;
  /** Native coin only: count the worst-case network fee too. Default off. */
  countFees: boolean;
  /** Unix seconds. */
  createdAt: number;
}

export interface SpendingPolicyInput {
  token: string;
  symbol: string;
  decimals: number;
  cap: bigint;
  windowSeconds: number;
  allowOverride?: boolean;
  countFees?: boolean;
}

export interface SpendRecord {
  token: string;
  amount: bigint;
  /** Unix seconds when the node or bundler accepted the send. */
  at: number;
  /** 'fee' records count only for native policies with countFees. */
  kind: 'transfer' | 'fee';
  /** Transaction hash or userOpHash. */
  ref: string;
}

export interface Outflow {
  token: string;
  amount: bigint;
}

export interface SpendingCall {
  to: string;
  value: bigint;
  data?: Uint8Array;
}

export interface SpendingTokenOption {
  token: string;
  symbol: string;
  decimals: number;
  /** "ETH (network coin)" / "USDC · 0xA0b8…eB48". */
  label: string;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const POLICIES_KEY = STORE_KEYS.spendingPolicies.name;
const HISTORY_KEY = STORE_KEYS.spendingHistory.name;
/**
 * Both stores (the policies and the history) keep { version: 1, entries: {
 * <scope key>: [entry, …] } }. The body is the entries object (an array is let
 * through here, as it always was; each of its keys must then name a scope).
 */
const BLOB_FORMAT: EnvelopeFormat<object> = {
  versionField: 'version',
  version: 1,
  clean: (envelope) => (typeof envelope.entries === 'object' && envelope.entries !== null ? envelope.entries : null),
};
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** EIP-55 form of a 0x-prefixed 20-byte hex address (core's toChecksumAddress over its bytes). */
function toChecksumAddress(address: string): string {
  return checksumBytes(toBytes(address.toLowerCase()));
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** The storage key of one account+network. */
export function scopeKey(scope: SpendingScope): string {
  if (isSolanaScopeChain(scope.chain)) {
    if (!isSolanaKey(scope.owner)) throw new Error(`Not a Solana address: ${scope.owner}`);
    return `${scope.chain}|${scope.owner}`;
  }
  if (!/^eip155:[1-9][0-9]*$/.test(scope.chain)) throw new Error(`Not an EVM chain id: ${scope.chain}`);
  if (!ADDRESS.test(scope.owner)) throw new Error(`Not an address: ${scope.owner}`);
  return `${scope.chain}|${scope.owner.toLowerCase()}`;
}

function parseScopeKey(key: string): SpendingScope | null {
  const [chain, owner, extra] = key.split('|');
  if (extra !== undefined || !chain || !owner) return null;
  if (isSolanaScopeChain(chain)) return isSolanaKey(owner) ? { chain, owner } : null;
  if (!/^eip155:[1-9][0-9]*$/.test(chain) || !ADDRESS.test(owner)) return null;
  return { chain, owner: toChecksumAddress(owner) };
}

/** The Solana networks a spending scope may name (phase 26 item 3b): mainnet and devnet. */
export const SOLANA_SPENDING_CHAINS: readonly string[] = [SOLANA_MAINNET_CAIP2, SOLANA_DEVNET_CAIP2];

/** True for a Solana CAIP-2 id a spending scope may name. */
export function isSolanaScopeChain(chain: string): boolean {
  return SOLANA_SPENDING_CHAINS.includes(chain);
}

/** A base58 Solana public key (an owner or a mint): decodes to exactly 32 bytes and re-encodes to the same text. */
export function isSolanaKey(text: unknown): text is string {
  if (typeof text !== 'string' || text.length < 32 || text.length > 44) return false;
  try {
    const bytes = base58.decode(text);
    return bytes.length === 32 && base58.encode(bytes) === text;
  } catch {
    return false;
  }
}

/** A token as a scope's kind writes it: an EVM address (0x + 40 hex) or, in a Solana scope, a base58 mint. */
function isScopeToken(scope: SpendingScope, token: unknown): token is string {
  return isSolanaScopeChain(scope.chain) ? isSolanaKey(token) : typeof token === 'string' && ADDRESS.test(token);
}

/** A token as stored: EIP-55 for an EVM scope, exactly as written for a Solana mint. */
function storedToken(scope: SpendingScope, token: string): string {
  return isSolanaScopeChain(scope.chain) ? token : toChecksumAddress(token);
}

/** Two refs (hashes, userOpHashes or Solana signatures) of one scope: exact in a Solana scope (base58), case-insensitive otherwise. */
function sameScopeRef(scope: SpendingScope, a: string, b: string): boolean {
  return isSolanaScopeChain(scope.chain) ? a === b : a.toLowerCase() === b.toLowerCase();
}

/**
 * The engine's view of a Solana scope's limits: each distinct mint gets a
 * stand-in 20-byte token (0x…01, 0x…02, … in the order of the limits; never
 * the zero address, which is the engine's native coin) for ONE engine call.
 * `toEngine` maps a mint to its stand-in (undefined for a mint no limit
 * names), `fromEngine` maps back.
 */
export function solanaStandIns(mints: readonly string[]): { toEngine: Map<string, string>; fromEngine: Map<string, string> } {
  const toEngine = new Map<string, string>();
  const fromEngine = new Map<string, string>();
  for (const mint of mints) {
    if (toEngine.has(mint)) continue;
    const standIn = `0x${(toEngine.size + 1).toString(16).padStart(40, '0')}`;
    toEngine.set(mint, standIn);
    fromEngine.set(standIn, mint);
  }
  return { toEngine, fromEngine };
}

function sameToken(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Full-precision amount with thousands grouping ("1,234.5"). */
export function formatSpendAmount(amount: bigint, decimals: number): string {
  return groupThousands(formatUnits(amount, decimals, decimals));
}

/**
 * "1 hour", "24 hours", "7 days", "30 days", "90 minutes", "36 hours"… in the
 * chosen language (phase 28 item 5): the wallet-side period describer
 * (period-text.ts spendingWindowText) with this function's own rule, which
 * keeps one day as "24 hours"; in English byte-identical to before.
 */
export function windowLabel(seconds: number): string {
  return spendingWindowText(seconds);
}

/** The window picker's presets (1 h / 24 h / 7 d / 30 d); "Custom" is separate. */
export const WINDOW_PRESETS: readonly { label: string; seconds: number }[] = [
  { label: '1 hour', seconds: 3600 },
  { label: '24 hours', seconds: 86400 },
  { label: '7 days', seconds: 7 * 86400 },
  { label: '30 days', seconds: 30 * 86400 },
];

export type WindowUnit = 'minutes' | 'hours' | 'days';

/** A custom window from "N" + unit, within the engine's bounds (60 s to 366 days). */
export function parseCustomWindow(text: string, unit: WindowUnit): number {
  const trimmed = text.trim();
  if (!/^[0-9]{1,6}$/.test(trimmed)) throw new Error(t('limits.window.wholeNumber'));
  const n = Number(trimmed);
  const seconds = n * (unit === 'minutes' ? 60 : unit === 'hours' ? 3600 : 86400);
  if (seconds < SPENDING_POLICY_MIN_WINDOW_SECONDS || seconds > SPENDING_POLICY_MAX_WINDOW_SECONDS) {
    throw new Error(t('limits.window.range'));
  }
  return seconds;
}

/**
 * Tokens a policy may name on `chain`: the network's coin, the tracked
 * ERC-20 tokens on that chain (pass listTokens(chain)), and the known test-network
 * tokens (tokens.ts KNOWN_TEST_NETWORK_TOKENS). The same list is the
 * engine's `knownTokens` at save time.
 */
export function spendingTokenOptions(
  chain: string,
  nativeSymbol: string,
  tracked: readonly FungibleAsset[],
): SpendingTokenOption[] {
  const out: SpendingTokenOption[] = [
    // Through the string table (pass p28-emu2); the symbol itself ("test ETH") is kept as given.
    { token: NATIVE_TOKEN, symbol: nativeSymbol, decimals: 18, label: t('limits.token.native', { symbol: nativeSymbol }) },
  ];
  const seen = new Set<string>();
  for (const asset of [...tracked, ...knownTokensForChain(chain)]) {
    if (asset.assetId.chainId !== chain || asset.assetId.namespace !== 'erc20') continue;
    const ref = asset.assetId.reference;
    if (!ADDRESS.test(ref) || seen.has(ref.toLowerCase())) continue;
    seen.add(ref.toLowerCase());
    const token = toChecksumAddress(ref);
    out.push({
      token,
      symbol: asset.symbol,
      decimals: asset.decimals,
      label: `${asset.symbol} · ${token.slice(0, 6)}…${token.slice(-4)}`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

type ReadOutcome<T> = { ok: true; data: Record<string, T[]> } | { ok: false; reason: 'damaged' | 'unreadable' };

function isPolicyJson(v: unknown, scope: SpendingScope): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  if (isSolanaScopeChain(scope.chain) && (p.allowOverride !== false || p.countFees !== false)) return false;
  return (
    typeof p.id === 'string' &&
    isScopeToken(scope, p.token) &&
    typeof p.symbol === 'string' &&
    typeof p.decimals === 'number' &&
    Number.isInteger(p.decimals) &&
    p.decimals >= 0 &&
    p.decimals <= 255 &&
    typeof p.cap === 'string' &&
    /^[0-9]{1,78}$/.test(p.cap) &&
    typeof p.windowSeconds === 'number' &&
    Number.isSafeInteger(p.windowSeconds) &&
    typeof p.allowOverride === 'boolean' &&
    typeof p.countFees === 'boolean' &&
    typeof p.createdAt === 'number' &&
    Number.isSafeInteger(p.createdAt)
  );
}

function isRecordJson(v: unknown, scope: SpendingScope): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  if (isSolanaScopeChain(scope.chain) && r.kind !== 'transfer') return false;
  return (
    isScopeToken(scope, r.token) &&
    typeof r.amount === 'string' &&
    /^[0-9]{1,78}$/.test(r.amount) &&
    typeof r.at === 'number' &&
    Number.isSafeInteger(r.at) &&
    (r.kind === 'transfer' || r.kind === 'fee') &&
    typeof r.ref === 'string'
  );
}

async function readBlob<T>(
  store: KeyValueStore,
  key: string,
  isEntry: (v: unknown, scope: SpendingScope) => boolean,
  revive: (v: Record<string, unknown>, scope: SpendingScope) => T,
): Promise<ReadOutcome<T>> {
  // A failed read is 'unreadable'; text that is not JSON, another version and
  // a body of the wrong shape are 'damaged'.
  const read = await readEnvelope(() => readStoreItem(store, key), BLOB_FORMAT);
  if (read.state === 'absent') return { ok: true, data: {} };
  if (read.state === 'unreadable') return { ok: false, reason: read.reason === 'storage' ? 'unreadable' : 'damaged' };
  const data: Record<string, T[]> = {};
  for (const [k, list] of Object.entries(read.body as Record<string, unknown>)) {
    const scope = parseScopeKey(k);
    if (!scope || !Array.isArray(list)) return { ok: false, reason: 'damaged' };
    // Strict: one malformed entry marks the whole store damaged, because a
    // limit that silently disappeared would stop limiting.
    if (!list.every((v) => isEntry(v, scope))) return { ok: false, reason: 'damaged' };
    data[k] = list.map((v) => revive(v as Record<string, unknown>, scope));
  }
  return { ok: true, data };
}

function revivePolicy(p: Record<string, unknown>, scope: SpendingScope): SpendingPolicy {
  return {
    id: p.id as string,
    token: storedToken(scope, p.token as string),
    symbol: p.symbol as string,
    decimals: p.decimals as number,
    cap: BigInt(p.cap as string),
    windowSeconds: p.windowSeconds as number,
    allowOverride: p.allowOverride as boolean,
    countFees: p.countFees as boolean,
    createdAt: p.createdAt as number,
  };
}

function reviveRecord(r: Record<string, unknown>, scope: SpendingScope): SpendRecord {
  return {
    token: storedToken(scope, r.token as string),
    amount: BigInt(r.amount as string),
    at: r.at as number,
    kind: r.kind as 'transfer' | 'fee',
    ref: r.ref as string,
  };
}

const readPolicyBlob = (store: KeyValueStore) => readBlob(store, POLICIES_KEY, isPolicyJson, revivePolicy);
const readHistoryBlob = (store: KeyValueStore) => readBlob(store, HISTORY_KEY, isRecordJson, reviveRecord);

async function writePolicyBlob(store: KeyValueStore, data: Record<string, SpendingPolicy[]>): Promise<void> {
  const entries: Record<string, unknown[]> = {};
  for (const [k, list] of Object.entries(data)) {
    if (list.length === 0) continue;
    entries[k] = list.map((p) => ({ ...p, cap: p.cap.toString() }));
  }
  await writeStoreItem(store, POLICIES_KEY, encodeEnvelope(BLOB_FORMAT, { entries }));
}

async function writeHistoryBlob(store: KeyValueStore, data: Record<string, SpendRecord[]>): Promise<void> {
  const entries: Record<string, unknown[]> = {};
  for (const [k, list] of Object.entries(data)) {
    if (list.length === 0) continue;
    entries[k] = list.map((r) => ({ ...r, amount: r.amount.toString() }));
  }
  await writeStoreItem(store, HISTORY_KEY, encodeEnvelope(BLOB_FORMAT, { entries }));
}

// Every write goes through one queue: two sends accepted back to back must
// both land in the history (read-modify-write races would drop one).
let writeQueue: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task);
  writeQueue = run.catch(() => undefined);
  return run;
}

/** Resolves once every queued write (including recordings) has finished. */
export async function flushSpendingWrites(): Promise<void> {
  await writeQueue;
}

export class SpendingStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpendingStoreError';
  }
}

const DAMAGED_WRITE_MESSAGE =
  'The saved spending limits could not be read, so nothing was changed. Reset them on this screen first.';

export interface PolicyListing {
  policies: SpendingPolicy[];
  /** True when stored data could not be read (writes refused until reset). */
  damaged: boolean;
}

/** The policies of one account+network. */
export async function listSpendingPolicies(
  scope: SpendingScope,
  store: KeyValueStore = AsyncStorage,
): Promise<PolicyListing> {
  const read = await readPolicyBlob(store);
  if (!read.ok) return { policies: [], damaged: true };
  return { policies: read.data[scopeKey(scope)] ?? [], damaged: false };
}

/** Every account+network that has at least one policy (for the screen's "elsewhere" list). */
export async function listSpendingScopes(
  store: KeyValueStore = AsyncStorage,
): Promise<{ scopes: { scope: SpendingScope; count: number }[]; damaged: boolean }> {
  const read = await readPolicyBlob(store);
  if (!read.ok) return { scopes: [], damaged: true };
  const scopes = Object.entries(read.data)
    .map(([k, list]) => ({ scope: parseScopeKey(k)!, count: list.length }))
    .filter((s) => s.count > 0);
  return { scopes, damaged: false };
}

function toRule(p: Pick<SpendingPolicy, 'token' | 'cap' | 'windowSeconds'>): SpendingPolicyRule {
  return { token: p.token, cap: p.cap, windowSeconds: p.windowSeconds };
}

/**
 * Validates a full list for one scope: the engine's validateSpendingPolicy
 * (non-empty, addresses, the account itself as a token, unknown tokens,
 * cap in 1..2^256−1, window in 60 s..366 days, one rule per token and
 * window) plus the app's own rules: at most MAX_SPENDING_POLICIES, fees only
 * on the native coin, symbol/decimals present.
 */
export function validatePolicyList(
  scope: SpendingScope,
  policies: SpendingPolicy[],
  knownTokens: readonly string[],
): void {
  if (policies.length > MAX_SPENDING_POLICIES) {
    throw new Error(`At most ${MAX_SPENDING_POLICIES} spending limits per account and network.`);
  }
  for (const p of policies) {
    if (p.countFees && !sameToken(p.token, NATIVE_TOKEN)) {
      throw new Error('Network fees can only be counted in a limit on the network’s own coin.');
    }
    if (!p.symbol.trim()) throw new Error('The token has no symbol.');
  }
  if (policies.length === 0) return;
  if (isSolanaScopeChain(scope.chain)) {
    // The engine validates 20-byte hex tokens only, so the mints are checked
    // here (exact base58: a tracked Solana token's mint, never the account
    // itself) and the engine's cap, window and one-rule-per-(token, window)
    // checks run on the stand-ins.
    for (const p of policies) {
      if (!isSolanaKey(p.token) || p.token === scope.owner || !knownTokens.includes(p.token)) {
        throw new Error(t('spendingSol.err.token'));
      }
      if (p.allowOverride) throw new Error(t('spendingSol.err.override'));
    }
    const { toEngine } = solanaStandIns(policies.map((p) => p.token));
    validateSpendingPolicy(policies.map((p) => ({ ...toRule(p), token: toEngine.get(p.token)! })));
    return;
  }
  validateSpendingPolicy(policies.map(toRule), {
    account: scope.owner,
    knownTokens: knownTokens.filter((t) => !sameToken(t, NATIVE_TOKEN)),
  });
}

function newPolicyId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Adds a policy (no `id`) or replaces the one with `id`. `knownTokens` are
 * the token addresses offered by spendingTokenOptions for this chain. Throws
 * (persisting nothing) when the engine or the app rules refuse the new list.
 */
export async function saveSpendingPolicy(
  scope: SpendingScope,
  input: SpendingPolicyInput & { id?: string },
  knownTokens: readonly string[],
  options: { store?: KeyValueStore; now?: number } = {},
): Promise<SpendingPolicy> {
  const store = options.store ?? AsyncStorage;
  return serialized(async () => {
    const read = await readPolicyBlob(store);
    if (!read.ok) throw new SpendingStoreError(DAMAGED_WRITE_MESSAGE);
    const key = scopeKey(scope);
    const current = read.data[key] ?? [];
    if (isSolanaScopeChain(scope.chain)) {
      // A Solana scope (phase 26 item 3b): Solana TOKEN limits only.
      if (!isSolanaKey(input.token)) throw new Error(t('spendingSol.err.token'));
      if (input.allowOverride) throw new Error(t('spendingSol.err.override'));
      if (input.countFees) throw new Error(t('spendingSol.err.fees'));
    } else if (!ADDRESS.test(input.token)) throw new Error('Choose a token.');
    const existing = input.id ? current.find((p) => p.id === input.id) : undefined;
    if (input.id && !existing) throw new Error('That limit no longer exists.');
    const policy: SpendingPolicy = {
      id: existing?.id ?? newPolicyId(),
      token: storedToken(scope, input.token),
      symbol: input.symbol,
      decimals: input.decimals,
      cap: input.cap,
      windowSeconds: input.windowSeconds,
      allowOverride: input.allowOverride ?? false,
      countFees: input.countFees ?? false,
      createdAt: existing?.createdAt ?? options.now ?? nowSeconds(),
    };
    const next = existing ? current.map((p) => (p.id === policy.id ? policy : p)) : [...current, policy];
    // Tokens of the OTHER saved limits stay valid even if they have since
    // left the tracked list (they were known when saved); the new or edited
    // limit must name a token offered now.
    const others = current.filter((p) => p.id !== policy.id).map((p) => p.token);
    validatePolicyList(scope, next, [...knownTokens, ...others]);
    await writePolicyBlob(store, { ...read.data, [key]: next });
    await pruneScopeHistory(store, scope, next, options.now ?? nowSeconds());
    return policy;
  });
}

/**
 * What makes an edit LOOSER than the saved limit (finding 10 of the
 * rehearsal): a higher cap, a shorter window (the same cap then allows more
 * per unit of time), turning on "Send anyway", or no longer counting network
 * fees. Each such change — and removing a limit — asks for the device check
 * first, like "Send anyway" does; tightening needs none. Which changes count
 * as loosening is a judgement call recorded here. Returns plain reasons
 * (empty when nothing loosens).
 */
export function policyLooseningReasons(
  previous: Pick<SpendingPolicy, 'cap' | 'windowSeconds' | 'allowOverride' | 'countFees'>,
  next: Pick<SpendingPolicy, 'cap' | 'windowSeconds' | 'allowOverride' | 'countFees'>,
): string[] {
  const reasons: string[] = [];
  if (next.cap > previous.cap) reasons.push('raises the limit');
  if (next.windowSeconds < previous.windowSeconds) reasons.push('shortens the time window');
  if (next.allowOverride && !previous.allowOverride) reasons.push('allows "Send anyway"');
  if (previous.countFees && !next.countFees) reasons.push('stops counting network fees');
  return reasons;
}

/** The device-check prompt for loosening an existing limit. */
export const SPENDING_LOOSEN_PROMPT = 'Loosen your spending limit';
/** The device-check prompt for removing a limit. */
export const SPENDING_REMOVE_PROMPT = 'Remove your spending limit';
/** The device-check prompt for resetting every limit. */
export const SPENDING_RESET_PROMPT = 'Reset your spending limits';

/** Removes one policy; its scope's history is pruned to what the remaining limits need. */
export async function removeSpendingPolicy(
  scope: SpendingScope,
  id: string,
  options: { store?: KeyValueStore; now?: number } = {},
): Promise<boolean> {
  const store = options.store ?? AsyncStorage;
  return serialized(async () => {
    const read = await readPolicyBlob(store);
    if (!read.ok) throw new SpendingStoreError(DAMAGED_WRITE_MESSAGE);
    const key = scopeKey(scope);
    const current = read.data[key] ?? [];
    const next = current.filter((p) => p.id !== id);
    if (next.length === current.length) return false;
    await writePolicyBlob(store, { ...read.data, [key]: next });
    await pruneScopeHistory(store, scope, next, options.now ?? nowSeconds());
    return true;
  });
}

/**
 * Clears every policy and the whole history (Settings "Reset", and the
 * wallet wipe).
 * The wipe REMOVES the key (pass p23-devbuild-recheck follow-up 1: an empty
 * document was left behind) when the store can delete keys, as AsyncStorage
 * can; a store without removeItem (some test fakes) gets the empty document
 * as before. The reader treats an absent key as nothing stored (readBlob returns
 * { ok: true, data: {} } for a null read of either key).
 */
export async function resetSpendingLimits(store: RemovableKeyValueStore = AsyncStorage): Promise<void> {
  return serialized(async () => {
    if (store.removeItem) {
      await removeStoreItem(store, POLICIES_KEY);
      await removeStoreItem(store, HISTORY_KEY);
    } else {
      await writeStoreItem(store, POLICIES_KEY, encodeEnvelope(BLOB_FORMAT, { entries: {} }));
      await writeStoreItem(store, HISTORY_KEY, encodeEnvelope(BLOB_FORMAT, { entries: {} }));
    }
  });
}

/** True when the stored history is unreadable (the screen offers the reset). */
export async function spendingHistoryDamaged(store: KeyValueStore = AsyncStorage): Promise<boolean> {
  return !(await readHistoryBlob(store)).ok;
}

/** Drops records older than the scope's longest window, and all of them with no policy left. */
export function pruneRecords(records: SpendRecord[], policies: SpendingPolicy[], now: number): SpendRecord[] {
  if (policies.length === 0) return [];
  const longest = Math.max(...policies.map((p) => p.windowSeconds));
  const kept = records.filter((r) => r.at > now - longest);
  return kept.length > MAX_SPENDING_RECORDS ? kept.slice(kept.length - MAX_SPENDING_RECORDS) : kept;
}

async function pruneScopeHistory(
  store: KeyValueStore,
  scope: SpendingScope,
  policies: SpendingPolicy[],
  now: number,
): Promise<void> {
  const read = await readHistoryBlob(store);
  if (!read.ok) return; // left for the explicit reset
  const key = scopeKey(scope);
  const before = read.data[key] ?? [];
  const after = pruneRecords(before, policies, now);
  if (after.length === before.length) return;
  await writeHistoryBlob(store, { ...read.data, [key]: after });
}

/** The recorded spends of one scope (pruned view; nothing is written). */
export async function listSpendRecords(
  scope: SpendingScope,
  store: KeyValueStore = AsyncStorage,
): Promise<{ records: SpendRecord[]; damaged: boolean }> {
  const read = await readHistoryBlob(store);
  if (!read.ok) return { records: [], damaged: true };
  return { records: read.data[scopeKey(scope)] ?? [], damaged: false };
}

// ---------------------------------------------------------------------------
// What a transaction or operation takes out of the account
// ---------------------------------------------------------------------------

const TRANSFER_SELECTOR = 'a9059cbb'; // transfer(address,uint256)
const TRANSFER_FROM_SELECTOR = '23b872dd'; // transferFrom(address,address,uint256)

function word(hex: string, index: number): string | null {
  const start = 8 + index * 64;
  const w = hex.slice(start, start + 64);
  return w.length === 64 ? w : null;
}

/**
 * Outflows the wallet can read from the calls themselves: native value, and
 * ERC-20 transfer(to, amount) / transferFrom(spender, to, amount) calldata
 * (an NFT transferFrom has the same selector; it is counted only for a
 * contract that has a policy, where it is an ERC-20). `unreadable` is true
 * when some call carries calldata that is none of these, so its token
 * effects are unknown without a simulation.
 */
export function outflowsFromCalls(
  calls: readonly SpendingCall[],
  spender: string,
): { outflows: Outflow[]; unreadable: boolean } {
  const out = new Map<string, bigint>();
  const add = (token: string, amount: bigint) => {
    if (amount <= 0n) return;
    const key = token.toLowerCase();
    out.set(key, (out.get(key) ?? 0n) + amount);
  };
  let unreadable = false;
  for (const call of calls) {
    add(NATIVE_TOKEN, call.value);
    const data = call.data && call.data.length > 0 ? toHex(call.data).slice(2).toLowerCase() : '';
    if (!data) continue;
    const sel = data.slice(0, 8);
    if (sel === TRANSFER_SELECTOR && data.length === 8 + 128) {
      add(call.to, BigInt(`0x${word(data, 1)}`));
    } else if (sel === TRANSFER_FROM_SELECTOR && data.length === 8 + 192) {
      const from = `0x${word(data, 0)!.slice(24)}`;
      if (sameToken(from, spender)) add(call.to, BigInt(`0x${word(data, 2)}`));
    } else {
      unreadable = true;
    }
  }
  return {
    outflows: [...out.entries()].map(([token, amount]) => ({ token: toChecksumAddress(token), amount })),
    unreadable,
  };
}

/** Per token, the larger amount of the two lists. */
export function mergeOutflowsMax(a: readonly Outflow[], b: readonly Outflow[]): Outflow[] {
  const out = new Map<string, Outflow>();
  for (const o of [...a, ...b]) {
    const key = o.token.toLowerCase();
    const prev = out.get(key);
    if (!prev || o.amount > prev.amount) out.set(key, { token: toChecksumAddress(o.token), amount: o.amount });
  }
  return [...out.values()];
}

/** The engine's view of what simulated changes take out of `spender`. */
export function outflowsFromPreview(changes: AssetChange[], spender: string): Outflow[] {
  return outflowsFromDeltas(balanceDeltasFromAssetChanges(changes, spender));
}

/** The calls, sender and fee of any EVM confirm-screen quote. */
export function spendingInputForQuote(
  quote: EvmSendQuote | Erc20SendQuote | NftSendQuote | AaSendQuote,
  from: string,
): { spender: string; calls: SpendingCall[]; fee: bigint } {
  if (quote.kind === 'aa') {
    // A USDC-fee quote (quote.tokenGas, ./token-gas.ts) carries fee 0n: no
    // ETH pays for its gas, and its USDC fee is deliberately not counted,
    // because fees count only under countFees, which validatePolicyList
    // allows only on a limit for the network's own coin. (aa.ts
    // aaQuoteSpendInput: the same input the before-broadcast count uses.)
    return aaQuoteSpendInput(quote);
  }
  if (quote.kind === 'evm') {
    // send.ts evmQuoteSpendInput: the same input the before-broadcast count uses.
    return evmQuoteSpendInput(quote, from);
  }
  // ERC-20 and NFT: value 0 to the contract, carrying the transfer calldata.
  return { spender: from, calls: [{ to: quote.contract, value: 0n, data: quote.data }], fee: quote.fee };
}

function callsFingerprint(chain: string, spender: string, calls: readonly SpendingCall[]): string {
  return (
    `${chain}|${spender.toLowerCase()}|` +
    calls
      .map((c) => `${c.to.toLowerCase()}:${c.value}:${c.data && c.data.length > 0 ? toHex(c.data) : '0x'}`)
      .join(',')
  );
}

// ---------------------------------------------------------------------------
// Staging: what the check counted, matched to the send that follows
// ---------------------------------------------------------------------------

interface StagedSpend {
  outflows: Outflow[];
  fee: bigint;
  stagedAt: number;
}

// In memory only. Keyed by the exact calls (chain, sender, to, value, data),
// so a staged check can only ever be recorded for the very transaction or
// operation it evaluated.
const staged = new Map<string, StagedSpend>();

function stage(fingerprint: string, spend: Omit<StagedSpend, 'stagedAt'>): void {
  const nowMs = Date.now();
  for (const [k, v] of staged) if (nowMs - v.stagedAt > STAGE_TTL_MS) staged.delete(k);
  staged.set(fingerprint, { ...spend, stagedAt: nowMs });
}

function takeStaged(fingerprint: string): StagedSpend | null {
  const s = staged.get(fingerprint);
  staged.delete(fingerprint);
  if (!s || Date.now() - s.stagedAt > STAGE_TTL_MS) return null;
  return s;
}

/** Test hook: forget every staged check. */
export function clearStagedSpends(): void {
  staged.clear();
}

// ---------------------------------------------------------------------------
// Recording (before the broadcast, and again — without a second count — after acceptance)
// ---------------------------------------------------------------------------

function sameRef(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * The staged check each before-broadcast count took, by the hash it counted
 * under: put back when a refusal releases the count, so approving the same
 * quote again (when its screen allows that without a new check) counts the
 * same outflows. In memory only.
 */
const countedStaged = new Map<string, { fingerprint: string; spend: StagedSpend }>();

/**
 * Appends a spend to the history under `ref`: the outflows the check staged
 * for exactly these calls, else what the calls themselves show. Only tokens
 * with a policy in the scope are kept; a fee record is added when the scope
 * has a native-coin policy (so switching "count network fees" on later has
 * data). Nothing is added when records with this `ref` are already there
 * (a send is counted once: before its broadcast, then found again on
 * acceptance). Returns what it did; never throws.
 */
async function writeSpend(options: {
  scope: SpendingScope;
  spender: string;
  calls: readonly SpendingCall[];
  fee: bigint;
  ref: string;
  store: KeyValueStore;
  now?: number;
}): Promise<{ state: BroadcastSpendState; staged: { fingerprint: string; spend: StagedSpend } | null }> {
  const store = options.store;
  let staged: { fingerprint: string; spend: StagedSpend } | null = null;
  try {
    const key = scopeKey(options.scope);
    const state = await serialized(async (): Promise<BroadcastSpendState> => {
      const policiesRead = await readPolicyBlob(store);
      if (!policiesRead.ok) return 'failed';
      const policies = policiesRead.data[key] ?? [];
      if (policies.length === 0) return 'none';
      const historyRead = await readHistoryBlob(store);
      if (!historyRead.ok) return 'failed'; // fail-closed at check time already covers this
      if ((historyRead.data[key] ?? []).some((r) => sameRef(r.ref, options.ref))) return 'existed';
      const fingerprint = callsFingerprint(options.scope.chain, options.spender, options.calls);
      const stagedSpend = takeStaged(fingerprint);
      if (stagedSpend) staged = { fingerprint, spend: stagedSpend };
      const now = options.now ?? nowSeconds();
      const outflows = stagedSpend?.outflows ?? outflowsFromCalls(options.calls, options.spender).outflows;
      const fee = stagedSpend?.fee ?? options.fee;
      const covered = (token: string) => policies.some((p) => sameToken(p.token, token));
      const fresh: SpendRecord[] = outflows
        .filter((o) => o.amount > 0n && covered(o.token))
        .map((o) => ({ token: toChecksumAddress(o.token), amount: o.amount, at: now, kind: 'transfer' as const, ref: options.ref }));
      if (fee > 0n && covered(NATIVE_TOKEN)) {
        fresh.push({ token: NATIVE_TOKEN, amount: fee, at: now, kind: 'fee', ref: options.ref });
      }
      if (fresh.length === 0) return 'none';
      const merged = pruneRecords([...(historyRead.data[key] ?? []), ...fresh], policies, now);
      await writeHistoryBlob(store, { ...historyRead.data, [key]: merged });
      return 'created';
    });
    return { state, staged };
  } catch {
    // Best effort, see above.
    return { state: 'failed', staged };
  }
}

/**
 * Appends an ACCEPTED send to the history (see writeSpend). Does nothing
 * when the scope has no policy or when the send was already counted before
 * its broadcast under the same hash, and never throws (bookkeeping must not
 * turn an accepted send into an error).
 */
export async function recordAcceptedSpend(options: {
  scope: SpendingScope;
  spender: string;
  calls: readonly SpendingCall[];
  fee: bigint;
  ref: string;
  store?: KeyValueStore;
  now?: number;
}): Promise<void> {
  await writeSpend({ ...options, store: options.store ?? AsyncStorage });
}

/**
 * Removes the records of one hash from a scope's history (`kinds`: all, or
 * only the fee records). Returns how many were removed; never throws.
 */
export async function releaseSpend(options: {
  scope: SpendingScope;
  ref: string;
  kinds?: readonly SpendRecord['kind'][];
  store?: KeyValueStore;
}): Promise<number> {
  const store = options.store ?? AsyncStorage;
  try {
    const key = scopeKey(options.scope);
    return await serialized(async () => {
      const historyRead = await readHistoryBlob(store);
      if (!historyRead.ok) return 0;
      const before = historyRead.data[key] ?? [];
      const kinds = options.kinds ?? ['transfer', 'fee'];
      const after = before.filter((r) => !(sameScopeRef(options.scope, r.ref, options.ref) && kinds.includes(r.kind)));
      if (after.length === before.length) return 0;
      await writeHistoryBlob(store, { ...historyRead.data, [key]: after });
      return before.length - after.length;
    });
  } catch {
    return 0;
  }
}

/** Moves a scope's records from one hash to another (the hash the node or bundler returned). Never throws. */
async function rekeySpend(scope: SpendingScope, from: string, to: string, store: KeyValueStore): Promise<void> {
  if (sameScopeRef(scope, from, to)) return;
  try {
    const key = scopeKey(scope);
    await serialized(async () => {
      const historyRead = await readHistoryBlob(store);
      if (!historyRead.ok) return;
      const before = historyRead.data[key] ?? [];
      if (!before.some((r) => sameScopeRef(scope, r.ref, from))) return;
      const after = before.map((r) => (sameScopeRef(scope, r.ref, from) ? { ...r, ref: to } : r));
      await writeHistoryBlob(store, { ...historyRead.data, [key]: after });
    });
  } catch {
    // Bookkeeping only.
  }
}

/**
 * The before-broadcast recorder (./broadcast-spend.ts): counts a spend when
 * the transaction or operation is recorded as pending, releases it after a
 * definite refusal (putting the staged check back), and re-keys it to the
 * returned hash on acceptance. `store` is the default for spends that name
 * none.
 */
export function broadcastSpendRecorder(store: KeyValueStore = AsyncStorage): BroadcastSpendRecorder {
  const storeOf = (spend: BroadcastSpend) => (spend.store as KeyValueStore | undefined) ?? store;
  const scopeOf = (spend: BroadcastSpend): SpendingScope => ({ chain: spend.chain, owner: spend.owner });
  return {
    async record(spend, ref) {
      const { state, staged } = await writeSpend({
        scope: scopeOf(spend),
        spender: spend.spender,
        calls: spend.calls,
        fee: spend.fee,
        ref,
        store: storeOf(spend),
        ...(spend.now !== undefined ? { now: spend.now } : {}),
      });
      if (staged) countedStaged.set(ref.toLowerCase(), staged);
      return state;
    },
    async release(spend, ref) {
      await releaseSpend({ scope: scopeOf(spend), ref, store: storeOf(spend) });
      const staged = countedStaged.get(ref.toLowerCase());
      countedStaged.delete(ref.toLowerCase());
      if (staged) stage(staged.fingerprint, { outflows: staged.spend.outflows, fee: staged.spend.fee });
    },
    async accepted(spend, ref, acceptedRef) {
      countedStaged.delete(ref.toLowerCase());
      await rekeySpend(scopeOf(spend), ref, acceptedRef, storeOf(spend));
    },
  };
}

/**
 * What a settled nonce means for the counts (pending-transactions.ts
 * NonceSettledEvent; no network read of its own): the broadcasts a block
 * can never include now are released — every record of each one when the
 * nonce went to a cancellation, to another ordinary send or to the original
 * before its replacement; only the FEE records when a speed-up was included
 * (the speed-up re-sent the original's value, which stays counted under the
 * original, and counts only its own fee). A nonce with a single broadcast
 * releases nothing. Returns the number of records released.
 */
export async function releaseSettledSpend(event: NonceSettledEvent, store: KeyValueStore = AsyncStorage): Promise<number> {
  if (event.outcome === 'mined') return 0;
  const scope = { chain: event.chain, owner: event.from };
  let released = 0;
  for (const tx of event.txs) {
    if (sameRef(tx.hash, event.minedHash)) continue;
    released += await releaseSpend({
      scope,
      ref: tx.hash,
      kinds: event.outcome === 'replaced' ? ['fee'] : ['transfer', 'fee'],
      store,
    });
  }
  return released;
}

/** sendEvm listener: the EOA's own transaction, accepted by the node. */
export function evmSentRecorder(store: KeyValueStore = AsyncStorage): (event: EvmSentEvent) => Promise<void> {
  return (event) => {
    const input = spendingInputForQuote(event.quote, event.from);
    return recordAcceptedSpend({
      scope: { chain: `eip155:${event.quote.chainId}`, owner: event.from },
      spender: input.spender,
      calls: input.calls,
      fee: input.fee,
      ref: event.txid,
      store,
    });
  };
}

/** sendAa listener: the smart account's operation, accepted by the bundler. */
export function aaSentRecorder(store: KeyValueStore = AsyncStorage): (event: AaSentEvent) => Promise<void> {
  return (event) => {
    const input = spendingInputForQuote(event.quote, event.owner.address);
    return recordAcceptedSpend({
      scope: { chain: `eip155:${event.bundle.chainId}`, owner: event.owner.address },
      spender: input.spender,
      calls: input.calls,
      fee: input.fee,
      ref: event.userOpHash,
      store,
    });
  };
}

/**
 * Subscribes the recorders to send.ts and aa.ts (once, at app start —
 * WalletContext): the acceptance recorders, the before-broadcast recorder
 * (./broadcast-spend.ts) and the settled-nonce release
 * (pending-transactions.ts). Returns the unsubscribe function.
 */
export function installSpendingRecorder(store: KeyValueStore = AsyncStorage): () => void {
  const offEvm = addEvmSentListener(evmSentRecorder(store));
  const offAa = addAaSentListener(aaSentRecorder(store));
  const offBroadcast = addBroadcastSpendRecorder(broadcastSpendRecorder(store));
  const offSettled = addNonceSettledListener((event) => releaseSettledSpend(event, store));
  return () => {
    offEvm();
    offAa();
    offBroadcast();
    offSettled();
  };
}

// ---------------------------------------------------------------------------
// The check (before signing)
// ---------------------------------------------------------------------------

export interface SpendingPolicyResult {
  policy: SpendingPolicy;
  /** The engine's entry (spentInWindow, proposed, remainingAfter, exceeds). */
  entry: SpendingPolicyEntry;
}

export type SpendingCheck =
  | { status: 'no-policy' }
  | { status: 'unreadable'; title: string; message: string }
  | {
      status: 'allowed' | 'blocked';
      /** The engine decision(s), merged in policy order; enforcement is always 'client-side'. */
      decision: SpendingPolicyDecision;
      results: SpendingPolicyResult[];
      /** 'preview' when the simulation's changes were used, else 'quote'. */
      basis: 'preview' | 'quote';
      outflows: Outflow[];
      /** True only when every exceeding policy allows "Send anyway". */
      overrideAllowed: boolean;
      /** Plain sentences for the alert (blocked) — null when allowed. */
      title: string | null;
      message: string | null;
      /** SPENDING_QUOTE_BASIS_NOTE when the basis is 'quote' and some calldata was unreadable. */
      note: string | null;
    };

export interface SpendingCheckInput {
  scope: SpendingScope;
  /** Address the value leaves from: the EOA, or the smart account. */
  spender: string;
  /** The exact calls that will be signed. */
  calls: readonly SpendingCall[];
  /** Worst-case network fee in native base units (0 when sponsored). */
  fee: bigint;
  /** Simulated changes from the preview, when the caller already has them. */
  previewChanges?: AssetChange[] | null;
  /** Extra outflows the caller knows (the swap's quoted sell amount). */
  quoteOutflows?: readonly Outflow[];
  /**
   * The quote's endpoint: when no previewChanges are given and a policy
   * exists, the check runs the same eth_simulateV1 preview against it.
   */
  url?: string | null;
  store?: KeyValueStore;
  now?: number;
  fetchFn?: typeof fetch;
  /**
   * False for a look-ahead that is not followed by signing (the confirm
   * screen's early warning): the counted outflows are then NOT staged for
   * the recorder. Default true.
   */
  stage?: boolean;
}

async function simulateOutflows(
  url: string,
  spender: string,
  calls: readonly SpendingCall[],
  fetchFn?: typeof fetch,
): Promise<AssetChange[] | null> {
  try {
    const result = await simulateAssetChanges(
      simulationTransport(url, fetchFn),
      calls.map((c) => ({
        from: spender,
        to: c.to,
        value: c.value,
        ...(c.data && c.data.length > 0 ? { data: c.data } : {}),
      })),
      spender,
    );
    // A reverted call's changes are discarded by the engine; such a
    // simulation says nothing reliable about the real outflow.
    if (!result.ok) return null;
    return result.changes;
  } catch {
    return null;
  }
}

/** The sentence for one exceeding policy (exact amounts; the alert follows an explicit tap). */
export function overLimitSentence(policy: SpendingPolicy, entry: SpendingPolicyEntry): string {
  const s = policy.symbol;
  const fmt = (n: bigint) => formatSpendAmount(n, policy.decimals);
  const params = {
    symbol: s,
    cap: fmt(policy.cap),
    window: windowLabel(policy.windowSeconds),
    spent: fmt(entry.spentInWindow),
    amount: fmt(entry.proposed),
  };
  return policy.countFees ? t('limits.overWithFee', params) : t('limits.over', params);
}

/**
 * The decision before signing. Order at the call sites: after the eth_call
 * (or bundler-estimate) gate, before the biometric gate. Uses the engine's
 * evaluateSpendingPolicy, once for the policies that ignore fees and once
 * (with fee records and the quoted fee) for native policies that count them.
 * Also stages the counted outflows for the recorder (in memory; recorded
 * only if the node or bundler accepts the send).
 */
export async function evaluateBeforeSigning(input: SpendingCheckInput): Promise<SpendingCheck> {
  // EVM calls only: a Solana scope is checked by evaluateSolanaTokenSend.
  if (isSolanaScopeChain(input.scope.chain)) throw new Error(`Not an EVM chain id: ${input.scope.chain}`);
  const store = input.store ?? AsyncStorage;
  const now = input.now ?? nowSeconds();
  const key = scopeKey(input.scope);
  const policiesRead = await readPolicyBlob(store);
  if (!policiesRead.ok) {
    return { status: 'unreadable', title: SPENDING_UNREADABLE_TITLE, message: SPENDING_UNREADABLE_MESSAGE };
  }
  const policies = policiesRead.data[key] ?? [];
  if (policies.length === 0) return { status: 'no-policy' };
  const historyRead = await readHistoryBlob(store);
  if (!historyRead.ok) {
    return { status: 'unreadable', title: SPENDING_UNREADABLE_TITLE, message: SPENDING_UNREADABLE_MESSAGE };
  }
  const history = historyRead.data[key] ?? [];

  const fromCalls = outflowsFromCalls(input.calls, input.spender);
  const known = mergeOutflowsMax(fromCalls.outflows, input.quoteOutflows ?? []);
  let changes = input.previewChanges ?? null;
  if (!changes && input.url) changes = await simulateOutflows(input.url, input.spender, input.calls, input.fetchFn);
  const basis: 'preview' | 'quote' = changes ? 'preview' : 'quote';
  const outflows = changes ? mergeOutflowsMax(outflowsFromPreview(changes, input.spender), known) : known;

  const asRecord = (r: SpendRecord): SpendingRecord => ({ token: r.token, amount: r.amount, at: r.at });
  const transferHistory = history.filter((r) => r.kind === 'transfer').map(asRecord);
  const allHistory = history.map(asRecord);
  const plain = policies.filter((p) => !p.countFees);
  const withFees = policies.filter((p) => p.countFees);
  const entryOf = new Map<string, SpendingPolicyEntry>();
  if (plain.length > 0) {
    const d = evaluateSpendingPolicy(plain.map(toRule), transferHistory, outflows, now);
    plain.forEach((p, i) => entryOf.set(p.id, d.entries[i]!));
  }
  if (withFees.length > 0) {
    const proposed = input.fee > 0n ? [...outflows, { token: NATIVE_TOKEN, amount: input.fee }] : outflows;
    const d = evaluateSpendingPolicy(withFees.map(toRule), allHistory, proposed, now);
    withFees.forEach((p, i) => entryOf.set(p.id, d.entries[i]!));
  }
  const results = policies.map((policy) => ({ policy, entry: entryOf.get(policy.id)! }));
  const decision: SpendingPolicyDecision = {
    allowed: !results.some((r) => r.entry.exceeds),
    enforcement: 'client-side',
    entries: results.map((r) => r.entry),
  };
  if (input.stage !== false) {
    stage(callsFingerprint(input.scope.chain, input.spender, input.calls), { outflows, fee: input.fee });
  }

  const note = basis === 'quote' && fromCalls.unreadable ? SPENDING_QUOTE_BASIS_NOTE : null;
  if (decision.allowed) {
    return { status: 'allowed', decision, results, basis, outflows, overrideAllowed: false, title: null, message: null, note };
  }
  const exceeding = results.filter((r) => r.entry.exceeds);
  const overrideAllowed = exceeding.every((r) => r.policy.allowOverride);
  const message = [
    ...exceeding.map((r) => overLimitSentence(r.policy, r.entry)),
    localize(SPENDING_HONESTY_SENTENCE),
    ...(note ? [localize(note)] : []),
    localize(overrideAllowed ? SPENDING_OVERRIDE_ALLOWED_SENTENCE : SPENDING_OVERRIDE_OFF_SENTENCE),
  ].join('\n\n');
  return {
    status: 'blocked',
    decision,
    results,
    basis,
    outflows,
    overrideAllowed,
    title: SPENDING_BLOCK_TITLE,
    message,
    note,
  };
}

/**
 * The confirm screen's early warning (finding 12 of the rehearsal): one line
 * per limit this send would exceed, shown BEFORE the user taps Send. Amounts
 * are masked under Hide amounts (the line is passive; the alert after the tap
 * keeps exact figures). The look-ahead counts only the amounts the quote
 * itself carries (no simulation), so the tap's check — which also uses the
 * preview — can still find more; the line says so.
 */
export function overLimitPreviewLines(check: SpendingCheck, hidden: boolean): string[] {
  if (check.status !== 'blocked') return [];
  return check.results
    .filter((r) => r.entry.exceeds)
    .map((r) => {
      const s = r.policy.symbol;
      const fmt = (n: bigint) => maskAmount(formatSpendAmount(n, r.policy.decimals), hidden);
      const params = {
        symbol: s,
        cap: fmt(r.policy.cap),
        window: windowLabel(r.policy.windowSeconds),
        spent: fmt(r.entry.spentInWindow),
        amount: fmt(r.entry.proposed),
      };
      return (
        (r.policy.countFees ? t('limits.preview.overWithFee', params) : t('limits.preview.over', params)) +
        ' ' +
        (r.policy.allowOverride ? t('limits.preview.askAnyway') : t('limits.preview.stopped'))
      );
    });
}

/**
 * The over-limit alert's title and text (SpendingPolicyViews
 * confirmSpendingCheck; pass p28-emu1 finding 5): the check's own text, in
 * the chosen language, and — for a hard refusal (no "Send anyway") —
 * closing with "Nothing was signed.", as the Solana refusal does
 * (spl-tokens.ts runSplSend, the same id). True at every caller: the gate
 * runs before the device prompt and before any signature of the step it
 * guards (SendScreen, Swap, Staking, Bridge, Lend, Wallet handle, the
 * WalletConnect sheet, Activity's speed-up / cancel and the off-line
 * signing screen, where nothing is prepared either). With "Send anyway"
 * offered the sentence is left out: the user may still choose to sign.
 */
export function spendingBlockAlertText(check: { title: string | null; message: string | null; overrideAllowed: boolean }): {
  title: string;
  message: string;
} {
  const message = check.message ?? '';
  return {
    title: localize(check.title ?? SPENDING_BLOCK_TITLE),
    message: check.overrideAllowed ? message : `${message}\n\n${t('spendingSol.notSigned')}`.trim(),
  };
}

// ---------------------------------------------------------------------------
// Readouts ("Spent in the current window")
// ---------------------------------------------------------------------------

export interface SpendingReadout {
  policy: SpendingPolicy;
  spentInWindow: bigint;
}

/** Spent per policy right now (the engine with nothing proposed). */
export async function spendingReadouts(
  scope: SpendingScope,
  options: { store?: KeyValueStore; now?: number } = {},
): Promise<{ readouts: SpendingReadout[]; damaged: boolean }> {
  const store = options.store ?? AsyncStorage;
  const now = options.now ?? nowSeconds();
  const policiesRead = await readPolicyBlob(store);
  const historyRead = await readHistoryBlob(store);
  if (!policiesRead.ok || !historyRead.ok) return { readouts: [], damaged: true };
  const key = scopeKey(scope);
  const policies = policiesRead.data[key] ?? [];
  const history = historyRead.data[key] ?? [];
  const solana = isSolanaScopeChain(scope.chain);
  const readouts = policies.map((policy) => {
    if (solana) {
      // Stand-in token for the engine (see solanaStandIns); exact mint match.
      const standIn = solanaStandIns([policy.token]).toEngine.get(policy.token)!;
      const relevant = history
        .filter((r) => r.kind === 'transfer' && r.token === policy.token)
        .map((r) => ({ token: standIn, amount: r.amount, at: r.at }));
      const d = evaluateSpendingPolicy([{ ...toRule(policy), token: standIn }], relevant, [], now);
      return { policy, spentInWindow: d.entries[0]!.spentInWindow };
    }
    const relevant = history
      .filter((r) => policy.countFees || r.kind === 'transfer')
      .map((r) => ({ token: r.token, amount: r.amount, at: r.at }));
    const d = evaluateSpendingPolicy([toRule(policy)], relevant, [], now);
    return { policy, spentInWindow: d.entries[0]!.spentInWindow };
  });
  return { readouts, damaged: false };
}

/** "Spent in the current window: 0.03 of 0.1 ETH" — amounts masked under Hide amounts. */
export function spentReadoutText(readout: SpendingReadout, hidden: boolean): string {
  const { policy } = readout;
  const spent = maskAmount(formatSpendAmount(readout.spentInWindow, policy.decimals), hidden);
  const cap = maskAmount(formatSpendAmount(policy.cap, policy.decimals), hidden);
  return t('limits.spent', { spent, cap, symbol: policy.symbol });
}

/** "0.1 ETH per 24 hours" — masked under Hide amounts. */
export function policySummary(policy: SpendingPolicy, hidden: boolean): string {
  return t('limits.summary', {
    amount: maskAmount(formatSpendAmount(policy.cap, policy.decimals), hidden),
    symbol: policy.symbol,
    window: windowLabel(policy.windowSeconds),
  });
}

// ---------------------------------------------------------------------------
// Solana token sends (phase 26 item 3b)
// ---------------------------------------------------------------------------

/** One Solana token send as the limits see it: the scope, the mint and the amount it takes out (base units). */
export interface SolanaSpendInput {
  /** A Solana CAIP-2 id (isSolanaScopeChain). */
  chain: string;
  /** The sending account's Solana address (base58). */
  owner: string;
  /** The token's mint (base58). */
  mint: string;
  /** The transferChecked amount: what leaves the sender's token account. */
  amount: bigint;
}

function solanaScopeOf(input: SolanaSpendInput): SpendingScope {
  if (!isSolanaScopeChain(input.chain)) throw new Error(`Not a Solana chain id: ${input.chain}`);
  return { chain: input.chain, owner: input.owner };
}

/**
 * The decision before the device check for a Solana token send: the
 * scope's limits on this mint against the recorded sends in their windows
 * plus this send's amount — the engine's evaluateSpendingPolicy on the
 * stand-in tokens (solanaStandIns), entries mapped back to the mints. The
 * network fee is never part of it (it is SOL; a Solana scope holds token
 * limits only). Unreadable stored data fails closed, as for EVM sends.
 * "Send anyway" is never offered (a Solana limit cannot allow it).
 */
export async function evaluateSolanaTokenSend(
  input: SolanaSpendInput,
  options: { store?: KeyValueStore; now?: number } = {},
): Promise<SpendingCheck> {
  const store = options.store ?? AsyncStorage;
  const now = options.now ?? nowSeconds();
  const scope = solanaScopeOf(input);
  const key = scopeKey(scope);
  const policiesRead = await readPolicyBlob(store);
  if (!policiesRead.ok) {
    return { status: 'unreadable', title: SPENDING_UNREADABLE_TITLE, message: SPENDING_UNREADABLE_MESSAGE };
  }
  const policies = policiesRead.data[key] ?? [];
  if (!policies.some((p) => p.token === input.mint)) return { status: 'no-policy' };
  const historyRead = await readHistoryBlob(store);
  if (!historyRead.ok) {
    return { status: 'unreadable', title: SPENDING_UNREADABLE_TITLE, message: SPENDING_UNREADABLE_MESSAGE };
  }
  const { toEngine, fromEngine } = solanaStandIns(policies.map((p) => p.token));
  const history: SpendingRecord[] = (historyRead.data[key] ?? [])
    .filter((r) => r.kind === 'transfer' && toEngine.has(r.token))
    .map((r) => ({ token: toEngine.get(r.token)!, amount: r.amount, at: r.at }));
  const outflows: Outflow[] = input.amount > 0n ? [{ token: input.mint, amount: input.amount }] : [];
  const proposed = outflows.map((o) => ({ token: toEngine.get(o.token)!, amount: o.amount }));
  const d = evaluateSpendingPolicy(
    policies.map((p) => ({ ...toRule(p), token: toEngine.get(p.token)! })),
    history,
    proposed,
    now,
  );
  const entries = d.entries.map((e) => ({ ...e, token: fromEngine.get(e.token.toLowerCase()) ?? e.token }));
  const results = policies.map((policy, i) => ({ policy, entry: entries[i]! }));
  const decision: SpendingPolicyDecision = { allowed: d.allowed, enforcement: 'client-side', entries };
  if (decision.allowed) {
    return { status: 'allowed', decision, results, basis: 'quote', outflows, overrideAllowed: false, title: null, message: null, note: null };
  }
  const exceeding = results.filter((r) => r.entry.exceeds);
  const message = [
    ...exceeding.map((r) => overLimitSentence(r.policy, r.entry)),
    localize(SPENDING_HONESTY_SENTENCE),
    localize(SPENDING_OVERRIDE_OFF_SENTENCE),
  ].join('\n\n');
  return {
    status: 'blocked',
    decision,
    results,
    basis: 'quote',
    outflows,
    overrideAllowed: false,
    title: SPENDING_BLOCK_TITLE,
    message,
    note: null,
  };
}

/**
 * Counts a Solana token send under its signature (`ref`), BEFORE the
 * broadcast: only while the scope has a limit on the mint, and nothing when
 * records with this exact signature are already there ('existed'). Returns
 * the ./broadcast-spend.ts state; never throws.
 */
export async function recordSolanaSpend(
  input: SolanaSpendInput & { ref: string },
  options: { store?: KeyValueStore; now?: number } = {},
): Promise<BroadcastSpendState> {
  const store = options.store ?? AsyncStorage;
  try {
    const scope = solanaScopeOf(input);
    const key = scopeKey(scope);
    return await serialized(async (): Promise<BroadcastSpendState> => {
      const policiesRead = await readPolicyBlob(store);
      if (!policiesRead.ok) return 'failed';
      const policies = policiesRead.data[key] ?? [];
      if (!policies.some((p) => p.token === input.mint)) return 'none';
      const historyRead = await readHistoryBlob(store);
      if (!historyRead.ok) return 'failed';
      const before = historyRead.data[key] ?? [];
      if (before.some((r) => r.ref === input.ref)) return 'existed';
      if (input.amount <= 0n) return 'none';
      const now = options.now ?? nowSeconds();
      const fresh: SpendRecord = { token: input.mint, amount: input.amount, at: now, kind: 'transfer', ref: input.ref };
      const merged = pruneRecords([...before, fresh], policies, now);
      await writeHistoryBlob(store, { ...historyRead.data, [key]: merged });
      return 'created';
    });
  } catch {
    return 'failed';
  }
}

/**
 * What wallet/spl-tokens.ts runSplSend needs from the limits (its SplSpendingGate):
 * the check before the device check, the count before the broadcast under
 * the signature, its release after a definite refusal (only what this
 * attempt created — runSplSend passes the state back), and the re-key when
 * the node returned another signature. An open outcome keeps the count.
 */
export function solanaSpendingGate(options: { store?: KeyValueStore } = {}) {
  const store = options.store ?? AsyncStorage;
  return {
    // Never throws: anything unexpected fails closed like unreadable data.
    check: async (input: SolanaSpendInput, now?: number): Promise<SpendingCheck> => {
      try {
        return await evaluateSolanaTokenSend(input, { store, ...(now !== undefined ? { now } : {}) });
      } catch {
        return { status: 'unreadable', title: SPENDING_UNREADABLE_TITLE, message: SPENDING_UNREADABLE_MESSAGE };
      }
    },
    record: (input: SolanaSpendInput, ref: string, now?: number) =>
      recordSolanaSpend({ ...input, ref }, { store, ...(now !== undefined ? { now } : {}) }),
    release: async (input: SolanaSpendInput, ref: string): Promise<void> => {
      await releaseSpend({ scope: solanaScopeOf(input), ref, store });
    },
    accepted: (input: SolanaSpendInput, ref: string, acceptedRef: string) =>
      rekeySpend(solanaScopeOf(input), ref, acceptedRef, store),
  };
}

/**
 * Tokens a Solana scope's limit may name: the network's tracked Solana
 * tokens (tokens.ts listSolanaTokens), by mint — the same list is the
 * `knownTokens` at save time. Never the network's coin.
 */
export function solanaSpendingTokenOptions(chain: string, tracked: readonly FungibleAsset[]): SpendingTokenOption[] {
  const out: SpendingTokenOption[] = [];
  const seen = new Set<string>();
  for (const asset of tracked) {
    if (asset.assetId.chainId !== chain || asset.assetId.namespace !== 'token') continue;
    const mint = asset.assetId.reference;
    if (!isSolanaKey(mint) || seen.has(mint)) continue;
    seen.add(mint);
    out.push({ token: mint, symbol: asset.symbol, decimals: asset.decimals, label: `${asset.symbol} · ${mint.slice(0, 4)}…${mint.slice(-4)}` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pass p26-emu2 finding 9: the Solana limit card under TalkBack
// ---------------------------------------------------------------------------

/**
 * The spoken label of a Solana limit card's Remove button, "Remove the USDC
 * limit on Solana devnet" (pass p26-emu2 finding 9: TalkBack read a bare
 * "Remove. Button" that named no limit). The visible title stays "Remove".
 */
export function solanaLimitRemoveLabel(symbol: string, network: string): string {
  return t('limits.solana.removeLabel', { symbol, network });
}

/**
 * The spoken label of an Ethereum-network limit card's Remove button (phase
 * 27 item 2: TalkBack read a bare "Remove. Button" there too), "Remove the
 * test ETH limit on Ethereum Sepolia". The sentence is the Solana card's
 * (limits.solana.removeLabel, "Remove the {symbol} limit on {network}"),
 * reused rather than copied: it names no Solana fact. The visible title
 * stays "Remove".
 */
export function evmLimitRemoveLabel(symbol: string, network: string): string {
  return t('limits.solana.removeLabel', { symbol, network });
}

/**
 * The spoken form of a Solana limit card's mint line, "Mint 4zMMC9…ncDU"
 * (pass p26-emu2 finding 9: the 44-character base58 mint was read in full).
 * The first six and last four characters through a11y.ts spokenShortAddress,
 * which slices characters and so shortens a base58 mint exactly as it does a
 * hex address; the full mint stays visible.
 */
export function solanaLimitMintSpoken(mint: string): string {
  return t('spendingSol.mint', { mint: spokenShortAddress(mint) });
}
