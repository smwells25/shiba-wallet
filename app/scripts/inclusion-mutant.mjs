// A helper for the check suites (not a suite): loads an app module against a
// deliberately broken copy of src/wallet/inclusion.ts, the wallet's one rule
// for "was this transaction included?".
//
// A mutant written by harness.mjs's mutantLoader is a copy of one file whose
// relative imports point at the real files; a module that imports
// ./inclusion.ts would still load the real rule. So the caller is copied too,
// with its import of ./inclusion.ts pointed at the broken copy, and a check
// can show that the caller's own behaviour depends on the rule.
//
//   NULL_MEANS_PENDING             the mutation that restores the defect the rule
//                                  repairs: the transaction lookup after a null
//                                  receipt is still asked, but its answer is
//                                  ignored, so a transaction the endpoint lists
//                                  in a block reads as "not found"
//   inclusionMutants({ root, tag })
//     .rule(pairs)                 the broken copy of inclusion.ts: { module, url }
//     .callerWith(rel, url, pairs) a copy of the app module `rel` (which must
//                                  import './inclusion.ts' directly) that loads
//                                  the broken copy at `url`; `pairs` are further
//                                  mutations of the caller itself
//   underFakeClock(run)            runs `run()` with setTimeout and Date
//                                  replaced by node:test's fake timers; each
//                                  time the code has nothing left to do but
//                                  wait, the clock is moved on to the timers
//                                  due next and they run. Answers { value,
//                                  error, pauses, elapsedMs }: the number of
//                                  such moves and the fake time they took. For
//                                  callers that take no `sleep` option, so
//                                  that their own defaults (minutes long) can
//                                  be checked without waiting for them.
//
// Its own checks are in check-inclusion.mjs.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mutantLoader } from './harness.mjs';

export const INCLUSION_REL = 'src/wallet/inclusion.ts';

/** The rule broken back to "a null receipt means not included" (the lookup's answer is dropped). */
export const NULL_MEANS_PENDING = [['  const listed = await lookup();\n', '  const listed = await lookup().then(() => null);\n']];

export function inclusionMutants({ root, tag }) {
  const loader = mutantLoader({ root, tag });
  return {
    loader,
    async rule(pairs = NULL_MEANS_PENDING) {
      const module = await loader.mutate(INCLUSION_REL, pairs);
      // mutantLoader writes the copy as m<count>-<file name> in its folder.
      const url = pathToFileURL(join(loader.dir, `m${loader.count}-inclusion.ts`)).href;
      return { module, url };
    },
    async callerWith(rel, url, pairs = []) {
      return loader.mutate(rel, [["from './inclusion.ts'", `from '${url}'`], ...pairs]);
    },
  };
}

/** Lets every pending promise step run (setImmediate is left real by underFakeClock). */
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

export async function underFakeClock(run, { maxPauses = 1000 } = {}) {
  const { mock } = await import('node:test');
  const START = 1_000_000;
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: START });
  try {
    const out = { value: undefined, error: undefined, pauses: 0, elapsedMs: 0 };
    let done = false;
    Promise.resolve()
      .then(run)
      .then(
        (value) => { out.value = value; },
        (error) => { out.error = error; },
      )
      .finally(() => { done = true; });
    for (;;) {
      await settle();
      if (done) {
        out.elapsedMs = Date.now() - START;
        return out;
      }
      if (out.pauses >= maxPauses) throw new Error(`underFakeClock: still waiting after ${maxPauses} moves of the clock`);
      // Moves the fake clock to the timers pending now and runs them (a pause ends exactly when it was due).
      mock.timers.runAll();
      out.pauses += 1;
    }
  } finally {
    mock.timers.reset();
  }
}
