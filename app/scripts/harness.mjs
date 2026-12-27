// The pieces that the app's check scripts share (a helper, not a suite):
//
//   check, passed, failed, counts   one check function for a whole script,
//                                   with its two counters exported as live
//                                   bindings, so a script that imports them
//                                   reads `passed` and `failed` exactly as it
//                                   read its own variables
//   createSuite()                   the same thing as a separate instance,
//                                   for a script (or this helper's own suite)
//                                   that needs counters of its own
//   errOf, checkRejects             reading the error of a promise, and a
//                                   check that a call is refused
//   memoryStore(initial)            an in-memory stand-in for AsyncStorage
//   mutantLoader({ root, tag })     loads a deliberately broken copy of an
//                                   app module for a mutation check
//
// The output of check is exactly what every script printed before it was
// shared: "  ok   <name>" on standard output for a check that holds, and
// "  FAIL <name>" (followed by " — <detail>" when a detail is given) on
// standard error for one that does not. The closing "N passed, M failed"
// line, which the CI runner (scripts/ci/run.mjs) requires, and the exit code
// stay with each script, so that a script's output does not change when it
// starts to use this file.
//
// Its own suite is check-harness.mjs.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * A check function that counts through `tally` and prints one line per
 * check. The counter is updated before the line is printed.
 */
function makeCheck(tally) {
  return function check(name, condition, detail = '') {
    if (condition) {
      tally.pass();
      console.log(`  ok   ${name}`);
    } else {
      tally.fail();
      console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
    }
  };
}

/** A value for a failure line: JSON (with bigints as decimal text) when possible, else String(value). */
function describeValue(value) {
  try {
    const json = JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

/**
 * A check that `fn()` is refused: it passes when the returned promise
 * rejects (or `fn` throws) with a message that matches `expected` (a RegExp
 * is tested, a string must be contained; undefined accepts any message), and
 * fails when it resolves. Returns the error, or null when there was none.
 */
function makeCheckRejects(check) {
  return async function checkRejects(name, fn, expected) {
    let value;
    try {
      value = await fn();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const matches = expected === undefined || (expected instanceof RegExp ? expected.test(message) : message.includes(expected));
      check(name, matches, `error was: ${message}`);
      return e;
    }
    check(name, false, `expected a rejection, got ${describeValue(value)}`);
    return null;
  };
}

// ---------------------------------------------------------------------------
// The script-wide suite
// ---------------------------------------------------------------------------

/** Checks that held so far in this process (a live binding). */
export let passed = 0;
/** Checks that failed so far in this process (a live binding). */
export let failed = 0;

/** Records one check: `condition` truthy passes; `detail` is printed only on a failure. */
export const check = makeCheck({
  pass: () => {
    passed += 1;
  },
  fail: () => {
    failed += 1;
  },
});

/** The two counters as plain numbers. */
export function counts() {
  return { passed, failed };
}

export const checkRejects = makeCheckRejects(check);

// ---------------------------------------------------------------------------
// Separate suites
// ---------------------------------------------------------------------------

/**
 * A suite with counters of its own: `{ check, checkRejects, counts, passed,
 * failed }`, where `passed` and `failed` are read-only properties that follow
 * the counters. Its output lines are the same as those of the script-wide
 * check.
 */
export function createSuite() {
  let ownPassed = 0;
  let ownFailed = 0;
  const ownCheck = makeCheck({
    pass: () => {
      ownPassed += 1;
    },
    fail: () => {
      ownFailed += 1;
    },
  });
  return {
    check: ownCheck,
    checkRejects: makeCheckRejects(ownCheck),
    counts: () => ({ passed: ownPassed, failed: ownFailed }),
    get passed() {
      return ownPassed;
    },
    get failed() {
      return ownFailed;
    },
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Settles a promise into its rejection reason, or null when it resolves. */
export const errOf = (p) => p.then(() => null, (e) => e);

/**
 * An in-memory stand-in for AsyncStorage: getItem answers null for a key
 * never written, setItem and removeItem change the map, and `map` exposes the
 * contents to the check. `initial` is an object of key to stored string.
 */
export function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    async getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    async setItem(k, v) {
      map.set(k, v);
    },
    async removeItem(k) {
      map.delete(k);
    },
  };
}

// ---------------------------------------------------------------------------
// Mutants
// ---------------------------------------------------------------------------

/**
 * Loads deliberately broken copies of app modules for mutation checks.
 *
 * `mutate(rel, pairs)` reads `rel` under `root`, replaces the first
 * occurrence of each `from` with its `to` in order (throwing "mutation anchor
 * not found in <rel>: <from>" when an anchor is missing, so a mutation can
 * never pass vacuously), points the copy's relative imports at the real files
 * beside the original, writes it as m<n>-<file name> into a scratch folder
 * next to this file (.mutants-<tag>-<process id>, which git ignores), and
 * imports it. Only the copy differs; the original is only read. The folder is
 * removed when the process exits. `count` is the number of copies written.
 */
export function mutantLoader({ root, tag }) {
  if (typeof root !== 'string' || root === '') throw new Error('mutantLoader needs a root folder');
  if (typeof tag !== 'string' || !/^[A-Za-z0-9-]+$/.test(tag)) throw new Error('mutantLoader needs a tag of letters, digits and dashes');
  const dir = join(HERE, `.mutants-${tag}-${process.pid}`);
  let count = 0;
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    get count() {
      return count;
    },
    async mutate(rel, pairs) {
      let source = readFileSync(join(root, rel), 'utf8');
      for (const [from, to] of pairs) {
        if (!source.includes(from)) throw new Error(`mutation anchor not found in ${rel}: ${from}`);
        source = source.replace(from, to);
      }
      const originalDir = dirname(join(root, rel));
      const rewritten = source.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);
      mkdirSync(dir, { recursive: true });
      count += 1;
      const file = join(dir, `m${count}-${rel.split('/').pop()}`);
      writeFileSync(file, rewritten);
      return import(pathToFileURL(file).href);
    },
  };
}
