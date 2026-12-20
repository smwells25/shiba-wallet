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
//            or { ok: false, refusal, next_step } (the program's own next
//            step, when it knows one; see body.mjs)
//
//   BrainStep is one of
//     { kind: 'call', tool, input }   call this tool with this input next
//     { kind: 'done', message }       the brain has finished; the message is
//                                     said to the user
//     { kind: 'stop', message }       the brain gives up before finishing,
//                                     for example because one of its own
//                                     limits was reached; the message says why
//
// The scripted brain (brains/scripted.mjs) follows a fixed plan. The model
// brain (brains/model.mjs) sends the task and the tool definitions to a
// model, turns each history entry into the model's tool call and its tool
// result (a refusal as a result marked as an error, holding refusalForBrain's
// JSON), and answers with the model's next tool call, `done` when the model
// stops calling tools, or
// `stop` when one of its limits ends the run. The listed-steps brain
// (brains/listed-steps.mjs) plays a list of calls from a file. A brain sees
// results; it never sees a key, and it can only ask the body for one of the
// six tools.
//
// The loop ends when the brain says it is done or stops, or when the body has
// used all its calls; it never runs more than the body's limit plus one step.
// `done` in the loop's answer is true only when the brain said it was done.

/**
 * A refused call's outcome as a brain shows it: { refusal } or
 * { refusal, next_step }, nothing else. The model brain sends it as JSON, and
 * the listed-steps brain and run.mjs print the same, so that a person at the
 * terminal sees what a model sees.
 */
export function refusalForBrain(outcome) {
  return { refusal: outcome.refusal, ...(typeof outcome.next_step === 'string' ? { next_step: outcome.next_step } : {}) };
}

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
    if (step?.kind === 'stop') return { done: false, message: String(step.message ?? ''), history };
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
