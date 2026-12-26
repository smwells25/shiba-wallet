// A stand-in for a node address whose servers are not all at the same block
// (phase 33, slice p33-22c), put in front of the stand-in chain for the
// shop's reads. Nothing here reaches a network.
//
// It plays the explanation taken for what pass p33-22b saw on Ethereum
// Sepolia, where the shop refused an order the buyer had paid: a public,
// load-balanced node answers the settlement's receipt (included in block N)
// from a server that has block N, and the shop's read of the token's
// authorizationState at 'latest' from a server that is still at block N - 1,
// where the authorisation is not yet used. That the node behaved so was
// inferred from the refusal and from later reads of the state at blocks
// N - 1 and N; it was not observed.
//
// What it changes, and only for the token's authorizationState and for
// eth_blockNumber; every other request goes to the stand-in chain as it is:
//  - authorizationState at 'latest' answers as of `latestLag` blocks before
//    the chain's newest block (one by default): a settlement included in the
//    newest block is not yet seen there;
//  - authorizationState at a block number answers as of that block: the
//    authorisation is used only when the settlement's block is at or below
//    it and the chain reports it used. While `cannotServe(record)` holds, the
//    read is answered instead with the error a node gives for a block it
//    does not have ("header not found"; the wording a Geth node is expected
//    to use, which was not checked against a real node here);
//  - eth_blockNumber answers the chain's newest block, or the block before
//    it while `headBehind(record)` holds.
// The settlement's block is the block of the newest receipt of a
// transaction to the token (in these checks the settlement is the only one).
//
// `record` keeps every authorizationState read (its block tag, and whether a
// settlement had been included when it was asked), the number of
// eth_blockNumber questions, and the number of block-number reads answered
// with "header not found".

import { ERC3009_AUTHORIZATION_STATE_SELECTOR } from '../engine.mjs';

/** The error a node gives for a read at a block it does not have, in the read-only node connection's wording. */
export const HEADER_NOT_FOUND = 'RPC error -32000: header not found (eth_call)';

const word = (used) => '0x' + (used ? 1n : 0n).toString(16).padStart(64, '0');

/**
 * @param {object} [options]
 * @param {number} [options.latestLag] blocks by which 'latest' is behind for authorizationState (default 1)
 * @param {(record: object) => boolean} [options.cannotServe] true while a read at a block number is refused
 * @param {(record: object) => boolean} [options.headBehind] true while eth_blockNumber reports the block before the newest
 * @returns {{ make: (chain: object) => (method: string, params: unknown[]) => Promise<unknown>, record: object }}
 */
export function createLaggingNode({ latestLag = 1, cannotServe = () => false, headBehind = () => false } = {}) {
  const record = { stateReads: [], headQuestions: 0, refusedReads: 0, settledAt: null };
  const make = (chain) => {
    const settlementBlock = () => {
      let found = null;
      for (const receipt of chain.receipts.values()) {
        if (String(receipt.to ?? '').toLowerCase() !== chain.token.toLowerCase()) continue;
        const n = BigInt(receipt.blockNumber);
        if (found === null || n > found) found = n;
      }
      return found;
    };
    return async (method, params) => {
      if (method === 'eth_blockNumber') {
        record.headQuestions += 1;
        const newest = chain.blockNumber;
        return '0x' + (headBehind(record) ? newest - 1n : newest).toString(16);
      }
      const [call, tag] = params ?? [];
      const isStateRead =
        method === 'eth_call' &&
        typeof call?.to === 'string' &&
        call.to.toLowerCase() === chain.token.toLowerCase() &&
        typeof call.data === 'string' &&
        call.data.toLowerCase().startsWith(ERC3009_AUTHORIZATION_STATE_SELECTOR.toLowerCase());
      if (!isStateRead) return chain.transport(method, params);
      const settledAt = settlementBlock();
      record.settledAt = settledAt;
      record.stateReads.push({ tag, afterSettlement: settledAt !== null });
      let asOf;
      if (tag === undefined || tag === 'latest') {
        asOf = chain.blockNumber - BigInt(latestLag);
      } else {
        if (cannotServe(record)) {
          record.refusedReads += 1;
          throw Object.assign(new Error(HEADER_NOT_FOUND), { code: -32000 });
        }
        asOf = BigInt(tag);
      }
      const usedNow = BigInt(await chain.transport(method, params)) === 1n;
      return word(usedNow && settledAt !== null && settledAt <= asOf);
    };
  };
  return { make, record };
}
