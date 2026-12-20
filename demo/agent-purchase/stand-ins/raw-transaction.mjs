// Reads a signed EIP-1559 transaction (the bytes eth_sendRawTransaction
// carries) back into its fields, for the stand-in node and the checks only.
//
// The engine encodes transactions but has no decoder (packages/chains-evm/src/
// rlp.ts: "Only encoding is needed"), so this file reads the RLP itself, and
// then lets the engine prove the reading right: the fields read are encoded
// again with the engine's serializeSignedEip1559 and must give exactly the
// same bytes, and the engine's recoverEip1559Signer names the account that
// signed. A reading that is wrong in any field therefore fails here instead
// of passing a check by accident.
//
// The layout (EIP-1559, as packages/chains-evm/src/eoa-tx.ts writes it):
//   0x02 || rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas,
//     gasLimit, to, value, data, accessList, yParity, r, s])

import { keccak_256 } from '@noble/hashes/sha3.js';
import { checksum, recoverEip1559Signer, serializeSignedEip1559, toBytes, toHex } from '../engine.mjs';

function fail(reason) {
  throw new Error(`Not a signed EIP-1559 transaction: ${reason}.`);
}

function lengthOf(bytes, start, count) {
  if (start + count > bytes.length) fail('a length runs past the end');
  if (bytes[start] === 0) fail('a length has a leading zero');
  let n = 0;
  for (let i = 0; i < count; i += 1) n = n * 256 + bytes[start + i];
  if (n <= 55) fail('a long length is used for a short item');
  return n;
}

/** One RLP item at `pos`: { item: Uint8Array | item[], next }. Strict: the shortest form only. */
function decodeItem(bytes, pos) {
  if (pos >= bytes.length) fail('an item runs past the end');
  const b = bytes[pos];
  if (b < 0x80) return { item: bytes.slice(pos, pos + 1), next: pos + 1 };
  if (b <= 0xb7) {
    const length = b - 0x80;
    const item = bytes.slice(pos + 1, pos + 1 + length);
    if (item.length !== length) fail('a string runs past the end');
    if (length === 1 && item[0] < 0x80) fail('a single small byte is wrapped');
    return { item, next: pos + 1 + length };
  }
  if (b <= 0xbf) {
    const lengthBytes = b - 0xb7;
    const length = lengthOf(bytes, pos + 1, lengthBytes);
    const start = pos + 1 + lengthBytes;
    const item = bytes.slice(start, start + length);
    if (item.length !== length) fail('a string runs past the end');
    return { item, next: start + length };
  }
  let start;
  let length;
  if (b <= 0xf7) {
    length = b - 0xc0;
    start = pos + 1;
  } else {
    const lengthBytes = b - 0xf7;
    length = lengthOf(bytes, pos + 1, lengthBytes);
    start = pos + 1 + lengthBytes;
  }
  const end = start + length;
  if (end > bytes.length) fail('a list runs past the end');
  const items = [];
  let at = start;
  while (at < end) {
    const { item, next } = decodeItem(bytes, at);
    items.push(item);
    at = next;
  }
  if (at !== end) fail('a list does not end where it says');
  return { item: items, next: end };
}

function integer(bytes, what) {
  if (!(bytes instanceof Uint8Array)) fail(`${what} is a list`);
  if (bytes.length > 0 && bytes[0] === 0) fail(`${what} has a leading zero`);
  return bytes.length === 0 ? 0n : BigInt(toHex(bytes));
}

/** An RLP integer as 32 big-endian bytes (r and s). */
function word32(bytes, what) {
  integer(bytes, what);
  if (bytes.length > 32) fail(`${what} is longer than 32 bytes`);
  const out = new Uint8Array(32);
  out.set(bytes, 32 - bytes.length);
  return out;
}

/**
 * Reads `rawHex`. Answers { tx, signature, sender, hash, accessList } where
 * tx has the engine's Eip1559Transaction shape. Throws when the bytes are
 * not exactly what the engine would write for those fields.
 */
export function decodeSignedEip1559(rawHex) {
  if (typeof rawHex !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(rawHex)) fail('not 0x-hex');
  const bytes = toBytes(rawHex.toLowerCase());
  if (bytes[0] !== 0x02) fail('the type byte is not 0x02');
  const { item: fields, next } = decodeItem(bytes, 1);
  if (next !== bytes.length) fail('bytes follow the transaction');
  if (!Array.isArray(fields) || fields.length !== 12) fail('it does not hold twelve fields');
  const [chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit, to, value, data, accessList, yParity, r, s] = fields;
  if (!(to instanceof Uint8Array) || to.length !== 20) fail('the recipient is not 20 bytes');
  if (!(data instanceof Uint8Array)) fail('the data is a list');
  if (!Array.isArray(accessList)) fail('the access list is not a list');
  const parity = integer(yParity, 'yParity');
  if (parity !== 0n && parity !== 1n) fail('yParity is not 0 or 1');
  const tx = {
    chainId: integer(chainId, 'chainId'),
    nonce: integer(nonce, 'nonce'),
    maxPriorityFeePerGas: integer(maxPriorityFeePerGas, 'maxPriorityFeePerGas'),
    maxFeePerGas: integer(maxFeePerGas, 'maxFeePerGas'),
    gasLimit: integer(gasLimit, 'gasLimit'),
    to: checksum(toHex(to)),
    value: integer(value, 'value'),
    data,
    ...(accessList.length > 0 ? { accessList: accessList.map(([address, keys]) => ({ address: toHex(address), storageKeys: keys.map(toHex) })) } : {}),
  };
  const signature = { yParity: Number(parity), r: word32(r, 'r'), s: word32(s, 's') };
  const again = serializeSignedEip1559(tx, signature);
  if (again.rawHex.toLowerCase() !== rawHex.toLowerCase()) fail('the engine does not write these fields as these bytes');
  const hash = toHex(keccak_256(bytes));
  if (hash !== again.txHash.toLowerCase()) fail('the hash differs');
  return { tx, signature, sender: recoverEip1559Signer(tx, signature), hash, accessList };
}
