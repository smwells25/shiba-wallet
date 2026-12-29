/**
 * Was a smart-account operation (an ERC-4337 UserOperation) included? The
 * one rule the wallet uses to decide it from its bundler's answers. The
 * rule for a regular transaction is in ./inclusion.ts; this one is kept in a
 * module of its own because it reads a bundler, not a node, and so that a
 * check can load a broken copy of either rule without touching the other.
 *
 * THE RULE, in the order the reads are made:
 *  1. eth_getUserOperationReceipt. An object is the receipt: the operation
 *     is included, with the receipt's success flag (null when the flag is not
 *     one the wallet reads) and the bundle transaction's hash from the nested
 *     transaction receipt. Null, or an answer that is not an object, is no
 *     receipt. A read that fails throws.
 *  2. Only without a receipt, eth_getUserOperationByHash. ERC-7769 says that
 *     for an included operation the answer is the operation "with the
 *     addition of entryPoint, blockNumber, blockHash and transactionHash",
 *     and that for a pending one the bundler "MAY return null, or a full
 *     UserOperation, with the addition of the entryPoint field and a null
 *     value for blockNumber, blockHash and transactionHash". So an object
 *     whose blockNumber is a hex quantity means included, its outcome not
 *     known (success null), with the answer's transactionHash when it is a
 *     32-byte hash; any other object means the bundler holds it and has not
 *     included it ('waiting'); null means not found. What a given bundler
 *     (Alto included) actually answers has not been observed for
 *     this repository; the rule relies on ERC-7769's text only.
 *  3. Only when not found, and only for a record that stores its nonce, the
 *     caller's lane read (`placeUsed`): true means the account's sequence for
 *     the record's lane has moved past it while the bundler has neither a
 *     receipt nor the operation, so another operation took its place
 *     ('place-used', ./lanes.ts placeUsedByAnother). A lane read that fails
 *     counts as not moved past, so the bundler's answers decide.
 *
 * A failed lookup (step 2) is the caller's choice (`lookupErrors`): thrown
 * (the default), or counted as "not found" for a caller whose bundler may not
 * serve the method.
 *
 * Free of React Native imports and of any package, so the check scripts load
 * it under plain Node (explicit .ts specifiers elsewhere for the same reason).
 */

import { ethGetUserOperationReceipt } from './node-reads.ts';

/** A JSON-RPC transport to a bundler, as the wallet's readers use it. */
export type OperationTransport = (method: string, params: unknown[]) => Promise<unknown>;

/** What the rule needs of a record: its hash and, when stored, its nonce (the lane step). */
export interface OperationRecordRef {
  userOpHash: string;
  nonceKey?: string;
  nonce?: string;
}

/** One operation's inclusion as its bundler and the account's lane show it. */
export type OperationInclusion =
  /** The bundler returned a receipt. */
  | { state: 'included'; via: 'receipt'; success: boolean | null; txHash: string | null; receipt: Record<string, unknown> }
  /** No receipt, but the lookup names the block that included it: the outcome is not known. */
  | { state: 'included'; via: 'lookup'; success: null; txHash: string | null; blockNumber: bigint }
  /** No receipt; the lookup returned the operation without a block: the bundler holds it. */
  | { state: 'waiting' }
  /** Not found at the bundler, and the lane's sequence has moved past the record's nonce. */
  | { state: 'place-used' }
  /** Not found at the bundler (and, for a record with a nonce, its lane not seen past it). */
  | { state: 'not-found' };

export interface OperationInclusionOptions {
  /** What a failed lookup means (default 'throw'); see the rule at the top of this file. */
  lookupErrors?: 'throw' | 'not-found';
  /** The lane read of step 3, asked only for a record that stores its nonce. */
  placeUsed?: (record: OperationRecordRef) => Promise<boolean>;
}

const HASH32 = /^0x[0-9a-fA-F]{64}$/;
const HEX_QUANTITY = /^0x[0-9a-fA-F]+$/;

/** The receipt's success flag as the wallet reads it: a boolean, or 0x1 / 0x0; anything else is not known. */
function successOf(flag: unknown): boolean | null {
  if (typeof flag === 'boolean') return flag;
  if (flag === '0x1') return true;
  if (flag === '0x0') return false;
  return null;
}

/** Reads one operation's inclusion by the rule at the top of this file. */
export async function readOperationInclusion(
  bundler: OperationTransport,
  record: OperationRecordRef,
  options: OperationInclusionOptions = {},
): Promise<OperationInclusion> {
  const receipt = await ethGetUserOperationReceipt(bundler, record.userOpHash);
  if (receipt && typeof receipt === 'object') {
    const inner = receipt.receipt as Record<string, unknown> | undefined;
    const txHash = inner && typeof inner.transactionHash === 'string' && HASH32.test(inner.transactionHash) ? inner.transactionHash : null;
    return { state: 'included', via: 'receipt', success: successOf(receipt.success), txHash, receipt };
  }
  let op: unknown;
  try {
    op = await bundler('eth_getUserOperationByHash', [record.userOpHash]);
  } catch (error) {
    if (options.lookupErrors !== 'not-found') throw error;
    op = null;
  }
  if (op && typeof op === 'object') {
    const found = op as Record<string, unknown>;
    if (typeof found.blockNumber === 'string' && HEX_QUANTITY.test(found.blockNumber)) {
      const txHash = typeof found.transactionHash === 'string' && HASH32.test(found.transactionHash) ? found.transactionHash : null;
      return { state: 'included', via: 'lookup', success: null, txHash, blockNumber: BigInt(found.blockNumber) };
    }
    return { state: 'waiting' };
  }
  if (options.placeUsed && typeof record.nonce === 'string' && typeof record.nonceKey === 'string') {
    const used = await options.placeUsed(record).catch(() => false);
    if (used === true) return { state: 'place-used' };
  }
  return { state: 'not-found' };
}
