import { utf8ToBytes } from '@noble/hashes/utils.js';
import { toChecksumAddress } from '@shiba-wallet/core';
import { keccak, toBytes, toHex } from './encoding.js';
import type { JsonRpcTransport } from './rpc.js';

/**
 * Small reading helpers shared by the feature modules of this package: the
 * eth_call request, 32-byte words and addresses in returned data, and the
 * address checks that many modules make. The error messages are part of the
 * behaviour, because they can reach a user: change one only together with
 * every caller's tests. Where callers need different behaviour at an edge
 * (what to do with an answer that is not a string, for example), the choice
 * is an explicit option of the helper, so that each call site states it.
 *
 * This module is internal to the package; index.ts does not export it.
 */

/** The largest value of a uint256, 2^256 - 1. */
export const MAX_UINT256 = (1n << 256n) - 1n;

/** True when two address strings name the same address, ignoring letter case. Both must be strings. */
export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** True when the value is a string of 0x followed by exactly 40 hex digits, in any letter case. */
export function isAddress(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value);
}

/** Throws `<what> must be a 20-byte hex address` unless the value is a 0x-prefixed 40-hex-digit string. */
export function requireAddress(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error(`${what} must be a 20-byte hex address`);
}

/**
 * The EIP-55 checksummed form of a 0x-prefixed hex address. The hex may be
 * in any letter case; a missing 0x prefix, an odd length or a non-hex digit
 * throws (from toBytes), and a length other than 20 bytes throws (from
 * toChecksumAddress).
 */
export function checksum(address: string): string {
  return toChecksumAddress(toBytes(address));
}

/** topic0 of an event: the keccak-256 hash of its canonical signature, as 0x-hex. */
export function eventTopic(signature: string): string {
  return toHex(keccak(utf8ToBytes(signature)));
}

/** The message ethCall throws, with nonString 'refuse', when the node's answer is not a string. */
export const ETH_CALL_NO_RESULT = 'The node returned no eth_call result.';

/** What ethCall does with a node answer that is not a string. */
export type EthCallNonString =
  /** Throw an Error with the message ETH_CALL_NO_RESULT. */
  | 'refuse'
  /**
   * Hand the answer on unchanged, typed as a string though it is not
   * checked. A null or non-string answer then fails, or not, wherever the
   * caller first uses it.
   */
  | 'cast';

/**
 * The block parameter of a read. When the `block` property is absent the
 * read asks for 'latest'; when it is present its value is sent exactly as
 * given. The type does not allow an explicit undefined; should one arrive
 * at run time it is sent as given too, not replaced by 'latest'.
 */
export interface BlockOption {
  block?: string;
}

function blockOf(options: BlockOption | undefined): unknown {
  return options !== undefined && 'block' in options ? options.block : 'latest';
}

export interface EthCallOptions extends BlockOption {
  nonString: EthCallNonString;
}

/**
 * Sends `eth_call` with the params `[{ to, data: toHex(data) }, block]` and
 * returns the node's answer. Only the answer's type is looked at, and only
 * with nonString 'refuse': the hex itself is not checked here.
 */
export async function ethCall(node: JsonRpcTransport, to: string, data: Uint8Array, options: EthCallOptions): Promise<string> {
  const result = await node('eth_call', [{ to, data: toHex(data) }, blockOf(options)]);
  if (options.nonString === 'refuse' && typeof result !== 'string') throw new Error(ETH_CALL_NO_RESULT);
  return result as string;
}

/**
 * ethCall with nonString 'cast', then the answer decoded to bytes by toBytes:
 * an answer without the 0x prefix, of odd length or with a non-hex digit
 * throws from toBytes, and a non-string answer throws a TypeError there.
 */
export async function ethCallBytes(node: JsonRpcTransport, to: string, data: Uint8Array, options?: BlockOption): Promise<Uint8Array> {
  return toBytes(await ethCall(node, to, data, { ...options, nonString: 'cast' }));
}

/** eth_getCode at the block: true when the answer is a string other than 0x followed only by zeros. */
export async function hasCode(node: JsonRpcTransport, address: string, options?: BlockOption): Promise<boolean> {
  const code = await node('eth_getCode', [address, blockOf(options)]);
  return typeof code === 'string' && !/^0x0*$/i.test(code);
}

/**
 * The 32-byte word number `index` (counted in words, from 0) of returned
 * data, as an unsigned integer. Throws `Return data too short` when the data
 * does not hold the whole word.
 */
export function wordAt(bytes: Uint8Array, index: number): bigint {
  const start = index * 32;
  if (start + 32 > bytes.length) throw new Error('Return data too short');
  return BigInt(toHex(bytes.slice(start, start + 32)));
}

/**
 * The address in the low 20 bytes of word number `index`, checksummed.
 * Throws `Return data too short` like wordAt. The word's upper twelve bytes
 * are NOT checked: a word whose upper bytes are not zero still yields the
 * address in its low 20 bytes. A caller that must refuse such a word checks
 * it itself.
 */
export function addressAt(bytes: Uint8Array, index: number): string {
  const start = index * 32;
  if (start + 32 > bytes.length) throw new Error('Return data too short');
  return toChecksumAddress(bytes.slice(start + 12, start + 32));
}
