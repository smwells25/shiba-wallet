// The loop that joins a brain to Scout's body.
//
// THE BRAIN SEAM. A brain is an object with one function:
//
//   brain.next({ task, tools, history }): Promise<BrainStep>
//
//   task     the user's request in words, for example
//            "Buy one squeaky bone by path 1."
//   tools    the tool definitions of tools.mjs (name, description,
//            input_schema), exactly what a model is given
//   history  every call so far, in order:
//            [{ tool, input, outcome }], where outcome is
//            { ok: true, result } or { ok: false, refusal } (one sentence)
//
//   BrainStep is either
//     { kind: 'call', tool, input }   call this tool with this input next
//     { kind: 'done', message }       stop; the message is said to the user
//
// The scripted brain (brains/scripted.mjs) follows a fixed plan. A model
// brain (slice 6d) fits the same shape: it sends the task and the tool
// definitions to the model, turns each history entry into the model's tool
// call and its tool result (a refusal as a result marked as an error), and
// answers with the model's next tool call, or `done` when the model stops
// calling tools. The brain sees results; it never sees a key, and it can only
// ask the body for one of the six tools.
//
// The loop ends when the brain says it is done, or when the body has used
// all its calls; it never runs more than the body's limit plus one step.

/**
 * @param {object} options
 * @param {ReturnType<import('./body.mjs').createAgentBody>} options.body
 * @param {{ next: Function }} options.brain
 * @param {string} options.task
 * @param {(step: { tool: string, input: unknown, outcome: object }) => void} [options.onStep]
 * @returns {Promise<{ done: boolean, message: string, history: object[] }>}
 */
export async function runAgent({ body, brain, task, onStep = () => {} }) {
  const history = [];
  for (let steps = 0; steps <= body.maxCalls; steps += 1) {
    const step = await brain.next({ task, tools: body.tools, history: history.slice() });
    if (step?.kind === 'done') return { done: true, message: String(step.message ?? ''), history };
    if (step?.kind !== 'call') return { done: false, message: 'The brain answered with something that is neither a tool call nor done.', history };
    const outcome = await body.call(step.tool, step.input);
    const entry = { tool: step.tool, input: step.input, outcome };
    history.push(entry);
    onStep(entry);
    if (body.exhausted) {
      return { done: false, message: `Scout stopped: it reached the limit of ${body.maxCalls} tool calls for one run.`, history };
    }
  }
  return { done: false, message: 'Scout stopped: the brain did not finish within the call limit.', history };
}
