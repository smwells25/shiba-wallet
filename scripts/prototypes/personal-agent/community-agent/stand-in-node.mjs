// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
//
// A STAND-IN for the node's HTTP address, for the offline run of the real mode
// (run.mjs, part B, slice p32-6g): a fetch function that the demonstration's
// read-only node connection (shop/sepolia-node.mjs, createReadOnlyNode with
// its fetchImpl option) calls in place of the network. It answers each
// JSON-RPC request from the stand-in chain the demonstration's checks use
// (stand-ins/chain.mjs, StandInChain.transport), so the shop and the run's own
// reading read the same chain the stand-in wallet pays on. Nothing here
// reaches a network.
//
// Two settings serve the offline run's cases:
//  - hideReceiptReads: the first N receipts the chain has are answered as
//    null ("not yet seen"), as a node that lags behind the bundler would, so
//    that the shop answers the first hand-ins with 409 and the driver hands
//    the payment in again (driver.mjs);
//  - alterPayeeAfter: from the (N+1)th time a receipt is served, its Transfer
//    log names `alterPayee` as the recipient. With N = 1 the shop sees the
//    true receipt and accepts the payment, and the run's own reading, which
//    comes after, sees the altered one: the negative control of the run's own
//    reading.

import { StandInRevert } from '../../../../demo/agent-purchase/stand-ins/chain.mjs';
import { TRANSFER_TOPIC } from '../../../../demo/agent-purchase/engine.mjs';

/**
 * @param {object} chain a StandInChain
 * @param {{ hideReceiptReads?: number, alterPayeeAfter?: number | null, alterPayee?: string | null }} [options]
 * @returns {{ fetchImpl: typeof fetch, stats: object }}
 */
export function createStandInNodeFetch(chain, { hideReceiptReads = 0, alterPayeeAfter = null, alterPayee = null } = {}) {
  const stats = { requests: 0, methods: [], hidden: 0, altered: 0, served: new Map() };
  const payeeTopic = alterPayee ? `0x${'0'.repeat(24)}${alterPayee.slice(2).toLowerCase()}` : null;

  async function fetchImpl(_url, init) {
    const { id, method, params } = JSON.parse(init.body);
    stats.requests += 1;
    stats.methods.push(method);
    let body;
    try {
      let result = await chain.transport(method, params);
      if (method === 'eth_getTransactionReceipt' && result) {
        if (stats.hidden < hideReceiptReads) {
          stats.hidden += 1;
          result = null;
        } else {
          const key = String(params[0]).toLowerCase();
          const n = (stats.served.get(key) ?? 0) + 1;
          stats.served.set(key, n);
          if (payeeTopic && alterPayeeAfter !== null && n > alterPayeeAfter) {
            result = {
              ...result,
              logs: result.logs.map((log) => (log.topics?.[0]?.toLowerCase() === TRANSFER_TOPIC && log.topics.length === 3 ? { ...log, topics: [log.topics[0], log.topics[1], payeeTopic] } : log)),
            };
            stats.altered += 1;
          }
        }
      }
      body = { jsonrpc: '2.0', id, result };
    } catch (error) {
      body = {
        jsonrpc: '2.0',
        id,
        error: error instanceof StandInRevert ? { code: 3, message: `execution reverted: ${error.message}` } : { code: -32601, message: String(error?.message ?? error) },
      };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  return { fetchImpl, stats };
}
// demo:agent-purchase end
