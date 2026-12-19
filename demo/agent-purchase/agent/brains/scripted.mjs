// The scripted brain: it buys one named item, in one named quantity, by one
// named path, calling the tools in their fixed order, and stops at the first
// refusal. The checks use it, and a presenter can fall back on it when no
// model is available. It implements the brain seam described in ../loop.mjs.

const PLANS = {
  1: ['look_at_catalogue', 'start_purchase', 'ask_wallet_to_approve', 'hand_in', 'ask_wallet_to_pay', 'hand_in', 'read_receipt'],
  2: ['look_at_catalogue', 'start_purchase', 'ask_wallet_to_pay', 'hand_in', 'read_receipt'],
};

/**
 * @param {{ itemId: string, quantity?: number, path: 1 | 2 }} order
 */
export function createScriptedBrain({ itemId, quantity = 1, path }) {
  const plan = PLANS[path];
  if (!plan) throw new Error('The scripted brain knows path 1 and path 2 only.');
  return {
    name: 'scripted brain',
    async next({ history }) {
      const last = history[history.length - 1];
      if (last && !last.outcome.ok) return { kind: 'done', message: `Stopped at ${last.tool}: ${last.outcome.refusal}` };
      if (history.length >= plan.length) {
        const receipt = last.outcome.result.receipt;
        return {
          kind: 'done',
          message: `Bought ${receipt.quantity} x ${receipt.item} for ${receipt.amount_text}; receipt ${receipt.receipt_id}, transaction ${receipt.transaction}.`,
        };
      }
      const tool = plan[history.length];
      if (tool === 'look_at_catalogue') return { kind: 'call', tool, input: {} };
      if (tool === 'start_purchase') return { kind: 'call', tool, input: { item_id: itemId, quantity, path } };
      const started = history.find((h) => h.tool === 'start_purchase');
      return { kind: 'call', tool, input: { order_id: started.outcome.result.order_id } };
    },
  };
}
