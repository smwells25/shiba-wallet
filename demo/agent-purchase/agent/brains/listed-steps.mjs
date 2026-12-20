// The listed-steps brain: it plays a list of tool calls given in a JSON file,
// one call per step, and stops at the end of the list or at the first call
// the body refuses. It implements the brain seam of ../loop.mjs. A refusal is
// reported as the model brain gives it to a model: JSON with the body's
// sentence and, when the body gave one, its next_step.
//
// Its purpose: a person, or another program, can act as Scout's brain one
// step at a time without any API key. Write the first step in a file, run
// it, read the result, append the next step, and run the list again. The
// stand-ins answer the same way every time (the command line gives this
// brain a clock that stands still and one-time numbers that are counted, not
// random), so a list replays the same purchase up to its last step, with the
// same order ids, transaction hashes and times.
//
// The file holds a JSON array. Each element is an object with the tool's
// name and, if the tool takes any, its input:
//
//   [
//     { "tool": "look_at_catalogue" },
//     { "tool": "start_purchase", "input": { "item_id": "squeaky-bone", "quantity": 1, "path": 2 } },
//     { "tool": "ask_wallet_to_pay", "input": { "order_id": "ord_0001" } }
//   ]
//
// The inputs go to the body exactly as written, so the body's rules apply to
// them as to any brain's: an argument a tool does not define, a step out of
// order or an unknown order is refused, and the run stops there.

import fs from 'node:fs';
import { refusalForBrain } from '../loop.mjs';

/** The most steps one list may hold; the body refuses more calls than this anyway. */
export const MAX_LISTED_STEPS = 20;

/**
 * Reads and checks a list of steps (the text of the file). Throws an Error
 * with one plain sentence when the list is not in the shape above.
 * @returns {{ tool: string, input: unknown }[]}
 */
export function parseListedSteps(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch (error) {
    throw new Error(`The list of steps is not valid JSON: ${error.message}`);
  }
  if (!Array.isArray(list)) throw new Error('The list of steps must be a JSON array.');
  if (list.length === 0) throw new Error('The list of steps is empty.');
  if (list.length > MAX_LISTED_STEPS) throw new Error(`The list holds ${list.length} steps; at most ${MAX_LISTED_STEPS} are played.`);
  return list.map((step, index) => {
    const where = `Step ${index + 1}`;
    if (typeof step !== 'object' || step === null || Array.isArray(step)) throw new Error(`${where} must be an object with "tool" and, optionally, "input".`);
    const extra = Object.keys(step).filter((key) => key !== 'tool' && key !== 'input');
    if (extra.length) throw new Error(`${where} has ${extra.map((k) => `"${k}"`).join(', ')}; a step has only "tool" and "input".`);
    if (typeof step.tool !== 'string' || step.tool === '') throw new Error(`${where} needs "tool", the name of a tool.`);
    return { tool: step.tool, input: step.input === undefined ? {} : step.input };
  });
}

/** Reads a list of steps from a file. */
export function readListedSteps(file) {
  return parseListedSteps(fs.readFileSync(file, 'utf8'));
}

/**
 * @param {{ steps: { tool: string, input: unknown }[] }} options
 */
export function createListedStepsBrain({ steps }) {
  if (!Array.isArray(steps) || steps.length === 0) throw new Error('The listed-steps brain needs at least one step.');
  return {
    name: 'listed-steps brain',
    async next({ history }) {
      const last = history[history.length - 1];
      if (last && !last.outcome.ok) {
        return { kind: 'stop', message: `Stopped at step ${history.length} (${last.tool}), which was refused: ${JSON.stringify(refusalForBrain(last.outcome))}` };
      }
      if (history.length >= steps.length) {
        return { kind: 'done', message: `All ${steps.length} listed step${steps.length === 1 ? ' was' : 's were'} played.` };
      }
      const step = steps[history.length];
      return { kind: 'call', tool: step.tool, input: step.input };
    },
  };
}
