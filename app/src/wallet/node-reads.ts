/**
 * Typed reads of a node's answers: one function per JSON-RPC method that the
 * wallet modules ask a node or a bundler for directly (eth_call reads go
 * through the engine's readers instead).
 *
 * Each function sends exactly one request, with the method and the params
 * written out here, to the transport it is given, and does with the answer
 * exactly what the call sites did before they used these functions. Nothing
 * else about the answer is checked here; each caller still checks what it
 * checked before, and a reader that should check more is a change of
 * behaviour for its own slice, not something to add here.
 *
 * Two kinds of read:
 *
 * - The quantity reads (eth_blockNumber, eth_chainId, eth_getTransactionCount,
 *   eth_getBalance) return `BigInt(answer)`. BigInt accepts more than a
 *   JSON-RPC quantity: a decimal string ("12" is 12n), an empty string or
 *   one of spaces (0n), surrounding spaces, an upper-case "0X" prefix, a
 *   number that is an integer, a boolean, and an array whose text is one of
 *   these (an empty array is 0n). It throws a TypeError for null and
 *   undefined ("Cannot convert null to a BigInt"), a SyntaxError for a
 *   string that is not a number and for another object, and a RangeError
 *   for a number that is not an integer. These are the errors the reads
 *   throw.
 * - The other reads return the answer unchanged, typed as `Unchecked<T>`:
 *   the shape the caller expects, which nothing has checked.
 *
 * A request that fails rejects the read with the transport's own error. A
 * transport that throws synchronously throws out of the pass-through reads
 * synchronously too (they are not async functions, so the caller sees what
 * it saw when it called the transport itself), and rejects the quantity
 * reads (which are async functions).
 *
 * Free of React Native imports and of any package (the transport type is
 * written out here, the same shape as the engine's JsonRpcTransport), so
 * that modules the check scripts load under plain Node, such as
 * inclusion.ts, can use it.
 */

/** A JSON-RPC transport: the engine's JsonRpcTransport, written out. */
export type NodeTransport = (method: string, params: unknown[]) => Promise<unknown>;

/**
 * A node's answer exactly as the endpoint sent it, typed as the shape the
 * caller expects. Nothing in it has been checked: at run time it can be
 * null, undefined, a value of another type, an object without the fields the
 * type names, or a string that is not hexadecimal.
 */
export type Unchecked<T> = T;

/** eth_blockNumber with no params; the answer through BigInt(). */
export async function ethBlockNumber(transport: NodeTransport): Promise<bigint> {
  return BigInt((await transport('eth_blockNumber', [])) as string);
}

/** eth_chainId with no params; the answer through BigInt(). */
export async function ethChainId(transport: NodeTransport): Promise<bigint> {
  return BigInt((await transport('eth_chainId', [])) as string);
}

/** eth_getTransactionCount with the params [address, block]; the answer through BigInt(). */
export async function ethGetTransactionCount(transport: NodeTransport, address: string, block: string): Promise<bigint> {
  return BigInt((await transport('eth_getTransactionCount', [address, block])) as string);
}

/** eth_getBalance with the params [address, block]; the answer through BigInt(). */
export async function ethGetBalance(transport: NodeTransport, address: string, block: string): Promise<bigint> {
  return BigInt((await transport('eth_getBalance', [address, block])) as string);
}

/** eth_getCode with the params [address, block]; the answer unchanged. */
export function ethGetCode(transport: NodeTransport, address: string, block: string): Promise<Unchecked<string>> {
  return transport('eth_getCode', [address, block]) as Promise<Unchecked<string>>;
}

/** eth_getBlockByNumber with the params [block, fullTransactions]; the answer unchanged. */
export function ethGetBlockByNumber<T = Record<string, unknown>>(
  transport: NodeTransport,
  block: string,
  fullTransactions: boolean,
): Promise<Unchecked<T | null>> {
  return transport('eth_getBlockByNumber', [block, fullTransactions]) as Promise<Unchecked<T | null>>;
}

/** eth_getTransactionReceipt with the params [hash]; the answer unchanged. */
export function ethGetTransactionReceipt<T = Record<string, unknown>>(transport: NodeTransport, hash: string): Promise<Unchecked<T | null>> {
  return transport('eth_getTransactionReceipt', [hash]) as Promise<Unchecked<T | null>>;
}

/** eth_getTransactionByHash with the params [hash]; the answer unchanged. */
export function ethGetTransactionByHash<T = Record<string, unknown>>(transport: NodeTransport, hash: string): Promise<Unchecked<T | null>> {
  return transport('eth_getTransactionByHash', [hash]) as Promise<Unchecked<T | null>>;
}

/** eth_getUserOperationReceipt (ERC-4337, asked of a bundler) with the params [userOpHash]; the answer unchanged. */
export function ethGetUserOperationReceipt<T = Record<string, unknown>>(
  bundler: NodeTransport,
  userOpHash: string,
): Promise<Unchecked<T | null>> {
  return bundler('eth_getUserOperationReceipt', [userOpHash]) as Promise<Unchecked<T | null>>;
}

/** eth_getLogs with the params [filter]; the answer unchanged. */
export function ethGetLogs<T = Record<string, unknown>>(transport: NodeTransport, filter: Record<string, unknown>): Promise<Unchecked<T[] | null>> {
  return transport('eth_getLogs', [filter]) as Promise<Unchecked<T[] | null>>;
}
