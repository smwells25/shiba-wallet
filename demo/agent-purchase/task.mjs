// The user's message to Scout, and the plain facts a run prints at its end.
//
// A run gives the brain one message from the user, its task. By default the
// command builds it from --item, --quantity and --path ("Buy 1 x squeaky-bone
// by path 1."). With the model brain, --task gives it in free words instead
// (README.md, "A task in free words"). Either way it is only the first user
// message of the conversation: the model is told nothing else, and the body's
// limits are the same.
//
// What "the run went as it should" means for a task in free words cannot be
// decided by the program, so the command prints, at the end, the facts a
// reader needs to judge it (orderSummaryLines below).

/** The longest task --task accepts, in characters (Unicode code points). */
export const TASK_MAX_CHARACTERS = 400;

/**
 * The characters a task may not hold: control characters (line breaks
 * included), format characters (zero-width spaces and joiners, direction
 * marks, embeddings, overrides and isolates, the byte-order mark, the
 * invisible tag characters), line and paragraph separators, surrogates,
 * private-use and unassigned code points, and the other characters that
 * draw nothing (the combining grapheme joiner, the Hangul fillers, the
 * Mongolian free variation selectors and the variation selectors). It covers
 * every character of the set the app's demonstration card treats as hidden
 * or direction-changing (app/src/demo/agent-purchase/text.ts), which this
 * folder does not import; check-agent-brains.mjs compares the two. Scout's
 * body uses the same set to make such characters visible in a shop's reason
 * for a refused hand-in (agent/body.mjs, shopWords).
 */
export const HIDDEN_OR_CONTROL =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034f\u115f\u1160\u180b-\u180d\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;

/**
 * Checks a task given in free words. Answers null when it may be used, or a
 * sentence that says why not. The sentence never repeats the task or any part
 * of it.
 */
export function taskProblem(text) {
  if (typeof text !== 'string' || text.trim() === '') return '--task needs the user\'s message in words; it was empty';
  const characters = [...text].length;
  if (characters > TASK_MAX_CHARACTERS) {
    return `--task may be at most ${TASK_MAX_CHARACTERS} characters long; the one given has ${characters} (it is not repeated here)`;
  }
  if (HIDDEN_OR_CONTROL.test(text)) {
    return '--task holds a control character (a line break, for example), or a character that is invisible or changes the direction of text; write the message on one line in plain characters (it is not repeated here)';
  }
  return null;
}

/** Token figures of no request, in the shape the model brain reports (its `usage`). */
export function noUsage() {
  return { requests: 0, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
}

/** Adds one brain's figures to a total, in place, and answers the total. */
export function addUsage(total, used) {
  for (const key of Object.keys(total)) total[key] += Number.isInteger(used?.[key]) ? used[key] : 0;
  return total;
}

/** The token figures the model service reported, in words, for the run's log. */
export function usageText(used) {
  return (
    `${used.requests} request(s), ${used.input_tokens} input tokens, ${used.output_tokens} output tokens` +
    ` (cache: ${used.cache_creation_input_tokens} written, ${used.cache_read_input_tokens} read)`
  );
}

/** The task the command builds when --task is not given. */
export function fixedTask({ item, quantity, path }) {
  return `Buy ${quantity} x ${item} by path ${path}.`;
}

/**
 * The plain facts of a run's purchases, one line each, for the end of a run:
 * for every start_purchase the brain made, the item, the quantity, the path,
 * the price the shop asked, and whether the order completed, was refused, or
 * was never started (the body refused the call before the shop saw it). The
 * facts come from the body's history and the shop's own record of its orders;
 * nothing is judged.
 *
 * @param {object} options
 * @param {Array<{ tool: string, input: any, outcome: any }>} options.history every call of the run, in order
 * @param {Array<object>} options.orders the shop's orders (shop.orders())
 * @returns {string[]}
 */
export function orderSummaryLines({ history, orders }) {
  const lines = [];
  const json = (value) => JSON.stringify(value ?? {});
  for (const entry of history) {
    if (entry.tool !== 'start_purchase') continue;
    if (!entry.outcome.ok) {
      lines.push(`start_purchase ${json(entry.input)}: refused by the program, so no order was started: ${entry.outcome.refusal}`);
      continue;
    }
    const id = entry.outcome.result.order_id;
    const order = orders.find((o) => o.order_id === id);
    if (!order) {
      lines.push(`Order ${id}: the shop has no record of it.`);
      continue;
    }
    const what = `Order ${id}: ${order.quantity} x ${order.item} by path ${order.path} for ${order.amount_text}`;
    const receipt = history.find((h) => h.tool === 'read_receipt' && h.outcome.ok && h.outcome.result.order_id === id)?.outcome.result.receipt;
    if (receipt) {
      lines.push(`${what}: completed, receipt ${receipt.receipt_id}, paid in transaction ${receipt.transaction}.`);
    } else if (order.state === 'paid' || order.state === 'receipt issued') {
      lines.push(`${what}: paid (transaction ${order.transaction}), but the receipt was not read.`);
    } else if (order.state === 'refused') {
      lines.push(`${what}: refused by the shop: ${order.reason}`);
    } else if (order.state === 'expired') {
      lines.push(`${what}: expired: ${order.reason}`);
    } else {
      const last = [...history].reverse().find((h) => !h.outcome.ok && h.input?.order_id === id);
      lines.push(`${what}: not completed (the shop's state: ${order.state})${last ? `; the program's last refusal for it: ${last.outcome.refusal}` : '.'}`);
    }
  }
  if (lines.length === 0) lines.push('No purchase was started.');
  return lines;
}
