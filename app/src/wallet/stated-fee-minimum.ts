// The minimum fee a bundler STATED when it refused a submission (slice
// p33-13b), remembered for a short while so that the next quote of the same
// kind is priced over it.
//
// Why this exists (pass p33-1a, docs/phases/phase-33.md): a smart-account
// send with "Pay the network fee in USDC" (the ERC-7677 source,
// ./token-gas.ts) was quoted over the fee floor that the wallet's bundler
// address advertises (pimlico_getUserOperationGasPrice; aa.ts
// bundlerFeeFloor), at 54 wei per gas. The submission was refused with
// "maxFeePerGas must be at least 275000027 (current maxFeePerGas: 54)". The
// app said "Review it again: the new quote shows the higher fee", but the
// next quote was priced over the same advertised floor (52 wei) and was
// refused again. So the bundler that answered the submission of an operation
// carrying that paymaster did not honour the floor the address advertised.
// How the provider decides which bundler answers is not established, and
// nothing here relies on it: the wallet only takes the figure the refusal
// itself states.
//
// What this module keeps, and what it does not:
//  - memory only: nothing is written to any store, and a restart forgets
//    everything;
//  - a figure only from a refusal that states one as a whole number of wei,
//    only when it is above the value the refused operation carried in that
//    field, and only up to AA_STATED_FEE_MINIMUM_CAP_WEI (the bundler's text
//    is untrusted input);
//  - only for the scope it was learnt in: the same chain, the same bundler
//    address (a hash of its URL, see bundlerKeyFor) and the same kind of
//    operation (the paymaster the operation carried, or none for a self-paid
//    one). A minimum learnt with a paymaster never raises a self-paid quote:
//    by the CTO's reading of pass p33-1a (stated in the slice's brief, not in
//    the pass record), a self-paid operation was accepted on the same bundler
//    address at about 21 wei per gas minutes before;
//  - for AA_STATED_FEE_MINIMUM_TTL_MS, after which quotes return to the
//    advertised floor;
//  - each fee field separately, as the refusal names it (see
//    floorWithStatedMinimum for why the other field is not raised with it).
//
// The figure never lowers a quote: floorWithStatedMinimum takes the higher
// of it and the advertised floor, and the quote is then priced over that
// with the headroom every quote uses (aa.ts quoteFeesOverFloor). Which quotes
// use it is decided by the callers; in this slice only the ERC-7677 USDC-fee
// quotes of ./token-gas.ts (the Review and the Max that precedes it) read it,
// and only aa.ts sendAa, for such an operation, learns it.
//
// A module with no app imports (only type imports and @noble/hashes), so
// aa.ts and token-gas.ts can both use it without a cycle, and so a check
// script that loads a changed copy of either one still shares this memory.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { BundlerFeeFloor } from './aa.ts';

/** The two fee fields of a UserOperation a bundler can state a minimum for. */
export type StatedFeeField = 'maxFeePerGas' | 'maxPriorityFeePerGas';

/**
 * How long a stated minimum is used, in milliseconds: two minutes. A
 * judgement call, not a measured figure.
 *
 * Long enough for the person who saw the refusal to go back and review again
 * (the Review's own reads take seconds). Short, because of how fast these
 * floors move by the project's records (aa.ts, the comments above
 * bundlerFeeFloor and AA_FEE_FLOOR_HEADROOM_PERCENT): Alto refuses an
 * operation below the LOWEST gas price it observed during its last
 * gas-price-expiry window, 20 seconds by default (pimlicolabs/alto at
 * 96529592, src/cli/config/options.ts, read 2026-10-04), so a stated minimum
 * describes the bundler's prices of the last tens of seconds; read-only probes
 * of 2026-10-04 saw the advertised price change with almost every block and
 * rise by up to 90.7 percent within 10 seconds. A figure much older than the
 * window says little about the floor now, and while it is used it can only
 * make a quote higher than needed (never lower). After this time a quote is
 * priced over the advertised floor again; if the bundler refuses it, the new
 * refusal states a fresh figure.
 */
export const AA_STATED_FEE_MINIMUM_TTL_MS = 120_000;

/**
 * The largest stated minimum the wallet takes from a bundler's refusal, in wei
 * per gas: 1,000 gwei. A judgement call, proposed in slice p33-13b; no fee
 * limit of this kind existed in the app or the engine to reuse.
 *
 * The refusal's text is untrusted input. A figure above this cap is ignored,
 * which leaves the wallet exactly as it was before this slice (the next quote
 * is priced over the advertised floor). The highest bundler minimum in the
 * project's records is 275,000,027 wei per gas (pass p33-1a, Ethereum
 * Sepolia); others recorded are 100,000,000 (Alchemy's bundler, 2026-10-01,
 * docs/HISTORY.md) and 32,305,086 (ZeroDev's, phase 13,
 * docs/HISTORY-phases-13-27.md). The cap is more than 3,600 times the highest
 * of them. Even below the cap nothing is paid without the person's approval:
 * the higher fee is in the quote the Review shows, and nothing above that
 * Review is signed (aa.ts signedFeeGuard, the ERC-7677 final-terms check and
 * approval). Nothing was measured on a main network.
 */
export const AA_STATED_FEE_MINIMUM_CAP_WEI = 1_000_000_000_000n;

/**
 * The figures a bundler's fee-floor refusal states, one per field it names.
 * Alto's two forms ("maxFeePerGas must be at least N", "maxPriorityFeePerGas
 * must be at least N"; aa.ts isBundlerFeeFloorRefusal) and Rundler's
 * ("maxPriorityFeePerGas is X but must be at least N") are read. N must be a
 * whole decimal number of wei: a figure followed by a letter, a digit beyond
 * the limit, or a decimal point and a digit ("0x10", "1.5 gwei") is not
 * read, and neither is 0. Nothing here applies the cap (see
 * rememberStatedFeeMinimum).
 */
export function parseStatedFeeMinimums(message: string): { field: StatedFeeField; minimum: bigint }[] {
  const found: { field: StatedFeeField; minimum: bigint }[] = [];
  const pattern = /\b(maxFeePerGas|maxPriorityFeePerGas) (?:must be at least|is \d+ but must be at least) (\d{1,78})(?!\w|\.\d)/gi;
  for (const match of message.matchAll(pattern)) {
    const field: StatedFeeField = match[1]!.toLowerCase() === 'maxfeepergas' ? 'maxFeePerGas' : 'maxPriorityFeePerGas';
    const minimum = BigInt(match[2]!);
    if (minimum > 0n) found.push({ field, minimum });
  }
  return found;
}

/**
 * Where a stated minimum applies: the chain, the bundler address (its
 * bundlerKeyFor) and the paymaster the operation carried (null for a
 * self-paid operation).
 */
export interface StatedFeeMinimumScope {
  chainId: bigint;
  bundlerKey: string;
  paymaster: string | null;
}

/**
 * The key of a bundler address: the first 128 bits of sha256 of its URL, in
 * hex. The URL usually carries the user's API key, so it is not kept as
 * such; the hash is enough to tell two addresses apart.
 */
export function bundlerKeyFor(url: string): string {
  return bytesToHex(sha256(utf8ToBytes(url))).slice(0, 32);
}

function scopeKey(scope: StatedFeeMinimumScope): string {
  return `${scope.chainId}|${scope.bundlerKey}|${scope.paymaster === null ? 'self-paid' : scope.paymaster.toLowerCase()}`;
}

type Remembered = Partial<Record<StatedFeeField, { minimum: bigint; at: number }>>;

const remembered = new Map<string, Remembered>();

/**
 * Learns from a refusal of the operation `sent` (its two fee fields) in
 * `scope`: each figure the message states (parseStatedFeeMinimums) that is
 * above the operation's own value of that field and not above
 * AA_STATED_FEE_MINIMUM_CAP_WEI is remembered, replacing a remembered figure
 * of that field only when it is higher or that one has expired. Returns what
 * was taken (empty when nothing was).
 */
export function rememberStatedFeeMinimum(
  scope: StatedFeeMinimumScope,
  message: string,
  sent: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
  now: number = Date.now(),
): { field: StatedFeeField; minimum: bigint }[] {
  const taken: { field: StatedFeeField; minimum: bigint }[] = [];
  const key = scopeKey(scope);
  const entry: Remembered = { ...(remembered.get(key) ?? {}) };
  for (const { field, minimum } of parseStatedFeeMinimums(message)) {
    if (minimum <= sent[field] || minimum > AA_STATED_FEE_MINIMUM_CAP_WEI) continue;
    const old = entry[field];
    if (old && now - old.at < AA_STATED_FEE_MINIMUM_TTL_MS && old.minimum >= minimum) continue;
    entry[field] = { minimum, at: now };
    taken.push({ field, minimum });
  }
  if (taken.length > 0) remembered.set(key, entry);
  return taken;
}

/**
 * The minimums remembered for `scope` that are still within
 * AA_STATED_FEE_MINIMUM_TTL_MS, or null when there are none (a null scope,
 * for a bundle without a bundler key, has none). Expired figures are dropped.
 */
export function statedFeeMinimumFor(
  scope: StatedFeeMinimumScope | null,
  now: number = Date.now(),
): { maxFeePerGas: bigint | null; maxPriorityFeePerGas: bigint | null } | null {
  if (scope === null) return null;
  const key = scopeKey(scope);
  const entry = remembered.get(key);
  if (!entry) return null;
  const live = (field: StatedFeeField): bigint | null => {
    const value = entry[field];
    if (!value) return null;
    if (now - value.at >= AA_STATED_FEE_MINIMUM_TTL_MS) {
      delete entry[field];
      return null;
    }
    return value.minimum;
  };
  const maxFeePerGas = live('maxFeePerGas');
  const maxPriorityFeePerGas = live('maxPriorityFeePerGas');
  if (maxFeePerGas === null && maxPriorityFeePerGas === null) {
    remembered.delete(key);
    return null;
  }
  return { maxFeePerGas, maxPriorityFeePerGas };
}

/** Forgets every remembered minimum (for the check scripts). */
export function forgetStatedFeeMinimums(): void {
  remembered.clear();
}

/**
 * The floor a quote is priced over (with aa.ts quoteFeesOverFloor, so with
 * the same AA_FEE_FLOOR_HEADROOM_PERCENT as any floor): each field the higher
 * of the advertised floor and the remembered minimum. With nothing
 * remembered the advertised floor is returned as it is (the same object, or
 * null). `lowest` is kept from the advertised floor; quoteFeesOverFloor does
 * not read it.
 *
 * The two fields are kept apart on purpose. Alto refuses an operation when
 * EITHER field is below its lowest price, and its message names one field
 * (aa.ts, the comment above bundlerFeeFloor), so a refusal naming
 * maxFeePerGas says nothing about the lowest priority fee it would accept.
 * Raising the priority fee as well would avoid a possible second refusal, but
 * the fee the EntryPoint charges is gas used times min(maxFeePerGas, base fee
 * + maxPriorityFeePerGas) (aa.ts, the comment above
 * AA_FEE_FLOOR_HEADROOM_PERCENT): a raised priority fee raises the charge
 * itself, possibly far above what the bundler demands, while a raised
 * maxFeePerGas only raises the cap. Nothing in this code or in the sources it
 * cites establishes how Alto's two lowest prices relate, so only what was
 * stated is raised. If the bundler then refuses the priority fee, that
 * refusal states its own figure, which is remembered beside the first, and
 * the next quote meets both.
 */
export function floorWithStatedMinimum(
  floor: BundlerFeeFloor | null,
  stated: { maxFeePerGas: bigint | null; maxPriorityFeePerGas: bigint | null } | null,
): BundlerFeeFloor | null {
  if (stated === null) return floor;
  const higher = (a: bigint | null, b: bigint | null): bigint | null => (a === null ? b : b === null ? a : a > b ? a : b);
  return {
    maxPriorityFeePerGas: higher(floor?.maxPriorityFeePerGas ?? null, stated.maxPriorityFeePerGas) ?? 0n,
    maxFeePerGas: higher(floor?.maxFeePerGas ?? null, stated.maxFeePerGas),
    ...(floor?.lowest ? { lowest: floor.lowest } : {}),
  };
}
