import { formatAssetId, parseAssetId } from '@shiba-wallet/core';
import { checksumAddress } from '../bridge/util.js';
import type { TypedDataDomain } from '../eip712.js';
import type { AgentTypedData, PurchaseTerms } from './types.js';

/**
 * Small strict helpers shared by the agent-payment modules. Internal to the
 * folder; nothing here names a protocol. Every reader refuses what it does
 * not fully understand rather than guessing.
 */

export const MAX_UINT256 = (1n << 256n) - 1n;

/** An error raised when a message from another party is malformed or not acceptable. */
export class AgentPaymentRefusal extends Error {
  override name = 'AgentPaymentRefusal';
}

export function refuse(message: string): never {
  throw new AgentPaymentRefusal(message);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks that `value` is a JSON object whose members are exactly the
 * required ones plus any of the optional ones. Refuses an unknown member,
 * a missing member, and anything that is not an object.
 */
export function exactMembers(
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
  what: string,
): Record<string, unknown> {
  if (!isPlainObject(value)) refuse(`${what} must be a JSON object.`);
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) refuse(`${what} has an unknown member "${key}".`);
  }
  for (const key of required) {
    if (!(key in value) || value[key] === undefined) refuse(`${what} is missing its "${key}" member.`);
  }
  return value;
}

/** A non-empty string of at most `max` characters with no control characters. */
export function plainText(value: unknown, what: string, max = 200): string {
  if (typeof value !== 'string' || value.length === 0) refuse(`${what} must be a non-empty string.`);
  if (value.length > max) refuse(`${what} is longer than ${max} characters.`);
  // C0 controls, DEL and C1 controls are refused so that a value cannot rearrange a card.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) refuse(`${what} contains a control character.`);
  return value;
}

/** Printable ASCII only (what an RFC 9651 sf-string can hold), 1 to `max` characters. */
export function printableAscii(value: unknown, what: string, max = 128): string {
  if (typeof value !== 'string' || !/^[\x20-\x7e]+$/.test(value) || value.length > max) {
    refuse(`${what} must be 1 to ${max} printable ASCII characters.`);
  }
  return value;
}

/** A base-10 unsigned integer string with no sign, no leading zero and no spaces, within uint256. */
export function decimalUint(value: unknown, what: string): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(value)) {
    refuse(`${what} must be a decimal integer string (digits only, no leading zero).`);
  }
  const n = BigInt(value);
  if (n > MAX_UINT256) refuse(`${what} does not fit in 256 bits.`);
  return n;
}

/** A positive safe integer. */
export function positiveSafeInteger(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    refuse(`${what} must be a positive whole number.`);
  }
  return value;
}

/** An EIP-55 address; refuses anything that is not 20 bytes of hex or carries a wrong checksum. */
export function address(value: unknown, what: string): string {
  if (typeof value !== 'string') refuse(`${what} must be an address string.`);
  try {
    return checksumAddress(value, what);
  } catch (error) {
    refuse((error as Error).message);
  }
}

export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** 0x followed by exactly 2 * `bytes` hex digits. */
export function hexBytes(value: unknown, bytes: number, what: string): string {
  if (typeof value !== 'string' || !new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`).test(value)) {
    refuse(`${what} must be ${bytes} bytes as 0x-hex.`);
  }
  return value.toLowerCase();
}

/** "eip155:<id>" for a positive chain id. */
export function eip155Chain(chainId: bigint): string {
  return `eip155:${chainId.toString(10)}`;
}

/** Reads "eip155:<id>" strictly (no leading zero). */
export function parseEip155Chain(value: unknown, what: string): bigint {
  if (typeof value !== 'string' || !/^eip155:[1-9][0-9]{0,30}$/.test(value)) {
    refuse(`${what} must be a CAIP-2 chain id of the form eip155:<number>.`);
  }
  return BigInt(value.slice('eip155:'.length));
}

/** The CAIP-19 id of an ERC-20 token, with its EIP-55 address as the reference. */
export function erc20AssetId(chainId: bigint, token: string): string {
  return formatAssetId({ chainId: eip155Chain(chainId), namespace: 'erc20', reference: checksumAddress(token) });
}

/** The token address of terms whose asset is an ERC-20 on an eip155 chain, or null. */
export function termsTokenAddress(terms: PurchaseTerms): string | null {
  try {
    const asset = parseAssetId(terms.asset);
    if (asset.namespace !== 'erc20' || asset.chainId !== terms.chain || asset.tokenId !== undefined) return null;
    return checksumAddress(asset.reference);
  } catch {
    return null;
  }
}

/**
 * A uint value as typed data carries it in JSON: a bigint, a safe integer,
 * or a decimal string. Hex strings are not accepted (a reader that does not
 * accept them returns null and the wallet falls back to its generic card).
 */
export function readUint(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value >= 0n && value <= MAX_UINT256 ? value : null;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^(0|[1-9][0-9]{0,77})$/.test(value)) {
    const n = BigInt(value);
    return n <= MAX_UINT256 ? n : null;
  }
  return null;
}

/** A uint that must also be a safe integer (times), or null. */
export function readSafeUint(value: unknown): number | null {
  const n = readUint(value);
  return n !== null && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

/** An address as typed data carries it, or null. */
export function readAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    return checksumAddress(value);
  } catch {
    return null;
  }
}

type FieldSig = readonly (readonly [type: string, name: string])[];

const DOMAIN_FIELDS: FieldSig = [
  ['string', 'name'],
  ['string', 'version'],
  ['uint256', 'chainId'],
  ['address', 'verifyingContract'],
  ['bytes32', 'salt'],
];

function fieldsAre(fields: unknown, sig: FieldSig): boolean {
  if (!Array.isArray(fields) || fields.length !== sig.length) return false;
  return sig.every(([type, name], i) => {
    const field = fields[i] as unknown;
    if (!isPlainObject(field)) return false;
    const keys = Object.keys(field);
    return keys.length === 2 && field.type === type && field.name === name;
  });
}

/**
 * True when a typed-data request has exactly the expected shape: the
 * primary type's name; its fields with these names, these types, in this
 * order and nothing else; no other struct type; an EIP712Domain
 * declaration, when present, that lists exactly the domain fields in their
 * EIP-712 order; a domain object with exactly `domainFields`; and a message
 * with exactly the primary type's members.
 */
export function typedDataHasShape(
  request: AgentTypedData,
  primaryType: string,
  fields: FieldSig,
  domainFields: readonly string[],
): boolean {
  if (!isPlainObject(request) || request.primaryType !== primaryType) return false;
  const types = request.types as unknown;
  if (!isPlainObject(types)) return false;
  for (const name of Object.keys(types)) {
    if (name !== primaryType && name !== 'EIP712Domain') return false;
  }
  if (!fieldsAre(types[primaryType], fields)) return false;
  const expectedDomain = DOMAIN_FIELDS.filter(([, name]) => domainFields.includes(name));
  if ('EIP712Domain' in types && !fieldsAre(types.EIP712Domain, expectedDomain)) return false;
  const domain = request.domain as unknown;
  if (!isPlainObject(domain)) return false;
  const present = Object.keys(domain).filter((key) => domain[key] !== undefined);
  if (present.length !== domainFields.length || !domainFields.every((name) => present.includes(name))) return false;
  const message = request.message as unknown;
  if (!isPlainObject(message)) return false;
  const keys = Object.keys(message);
  return keys.length === fields.length && fields.every(([, name]) => keys.includes(name));
}

/** The domain's chain id as a bigint, or null when absent or unreadable. */
export function domainChainId(domain: TypedDataDomain): bigint | null {
  const value = domain.chainId as unknown;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)) return BigInt(value);
  return null;
}

/** Looks a header up without regard to case. Refuses two spellings of the same header. */
export function headerValue(headers: Readonly<Record<string, string>>, name: string): string | null {
  const wanted = name.toLowerCase();
  let found: string | null = null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (found !== null) refuse(`The ${name} header appears more than once.`);
    if (typeof value !== 'string') refuse(`The ${name} header is not a string.`);
    found = value;
  }
  return found;
}

// ---------------------------------------------------------------------------
// Base64 (RFC 4648 section 4, the standard alphabet, with padding)
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_SHAPE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    out += B64[b0 >> 2]!;
    out += B64[((b0 & 0x03) << 4) | (b1 >> 4)]!;
    out += i + 1 < bytes.length ? B64[((b1 & 0x0f) << 2) | (b2 >> 6)]! : '=';
    out += i + 2 < bytes.length ? B64[b2 & 0x3f]! : '=';
  }
  return out;
}

/**
 * Strict decoder: the standard alphabet, padding to a multiple of four
 * characters, no whitespace, and the unused bits of the last group zero (the
 * input must be the canonical encoding of its bytes).
 */
export function base64Decode(text: string, what: string): Uint8Array {
  if (typeof text !== 'string' || !B64_SHAPE.test(text)) refuse(`${what} is not base64 (standard alphabet, padded).`);
  const clean = text.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 6) / 8));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (const ch of clean) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  if (base64Encode(out) !== text) refuse(`${what} is not the canonical base64 encoding of its bytes.`);
  return out;
}

/** UTF-8 decoding that refuses malformed input. */
export function utf8Decode(bytes: Uint8Array, what: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    refuse(`${what} is not valid UTF-8.`);
  }
}

/** JSON.parse that turns a syntax error into a refusal. */
export function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    refuse(`${what} is not valid JSON.`);
  }
}
