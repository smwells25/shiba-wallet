// A STAND-IN for Anthropic's model service, for the checks only. Nothing here
// reaches a network, loads Anthropic's software kit or uses a key.
//
// It has the one method the model brain calls on its client,
// `messages.create(params)`. It records a copy of every request it is given,
// exactly as given, and answers from a script of replies, in order. A reply
// in the script is either a message or a function of the request that
// returns one (so that a reply can use an order id the shop gave earlier).
//
// The replies have the shape of a Message of the Messages API, as the
// claude-api skill documents it and the installed package's type definitions
// declare it (resources/messages/messages.d.mts of @anthropic-ai/sdk 1.23.0):
// id, type "message", role "assistant", model, content (an array of content
// blocks), stop_reason, stop_details and usage. The helpers below build the
// content blocks the brain reads: text, thinking (with a signature, which the
// real service uses to check that the block comes back unchanged) and
// tool_use (with an id).
//
// A stand-in cannot show how a real model behaves. It shows what the brain
// and the body do with each kind of reply.

let blockCount = 0;

/** A text block. */
export function text(value) {
  return { type: 'text', text: value };
}

/** A thinking block, with a made-up signature the brain must send back unchanged. */
export function thinking(value) {
  blockCount += 1;
  return { type: 'thinking', thinking: value, signature: `stand-in-signature-${blockCount}-${value.length}` };
}

/** A tool_use block with an id of the service's form. */
export function toolUse(name, input, id) {
  blockCount += 1;
  return { type: 'tool_use', id: id ?? `toolu_standin_${String(blockCount).padStart(4, '0')}`, name, input };
}

/** Usage figures for one reply. */
export function usage(input_tokens, output_tokens, extra = {}) {
  return { input_tokens, output_tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...extra };
}

/**
 * A whole reply. The stop reason is "tool_use" when the content holds a tool
 * call and "end_turn" otherwise, unless one is given.
 */
export function reply(content, { stop_reason, stop_details = null, usage: used = usage(1000, 100) } = {}) {
  blockCount += 1;
  return {
    id: `msg_standin_${String(blockCount).padStart(4, '0')}`,
    type: 'message',
    role: 'assistant',
    model: 'stand-in',
    content,
    stop_reason: stop_reason ?? (content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'),
    stop_sequence: null,
    stop_details,
    usage: used,
  };
}

/**
 * @param {Array<object | ((request: object, index: number) => object)>} script the replies, in order
 * @param {{ onExhausted?: (request: object) => object }} [options]
 *   what to answer once the script is used up (by default an error is thrown,
 *   which the brain reports and stops on)
 */
export function createStandInModelService(script, { onExhausted } = {}) {
  const requests = [];
  const replies = [];
  return {
    /** Every request, copied at the moment it was made. */
    requests,
    /** Every reply given, in order (the very objects the brain received). */
    replies,
    messages: {
      async create(params) {
        const request = structuredClone(params);
        requests.push(request);
        const index = requests.length - 1;
        let entry = script[index];
        if (entry === undefined) {
          if (!onExhausted) throw new Error(`The stand-in model service has no reply number ${index + 1}.`);
          entry = onExhausted;
        }
        const answer = typeof entry === 'function' ? entry(request, index) : entry;
        replies.push(answer);
        return answer;
      },
    },
  };
}

/**
 * The order id in the newest tool result of a request (the brain sends each
 * tool's result as JSON), for a scripted reply that must name it.
 */
export function lastOrderId(request) {
  for (let i = request.messages.length - 1; i >= 0; i -= 1) {
    const message = request.messages[i];
    if (message.role !== 'user' || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block.type !== 'tool_result' || block.is_error) continue;
      try {
        const parsed = JSON.parse(block.content);
        if (typeof parsed?.order_id === 'string') return parsed.order_id;
      } catch {
        // Not JSON (results and refusals are JSON; this keeps a stray text safe).
      }
    }
  }
  return undefined;
}
