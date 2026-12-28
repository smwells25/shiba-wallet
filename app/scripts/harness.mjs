// The pieces that the app's check scripts share (a helper, not a suite):
//
//   check, passed, failed, counts   one check function for a whole script,
//                                   with its two counters exported as live
//                                   bindings, so a script that imports them
//                                   reads `passed` and `failed` exactly as it
//                                   read its own variables
//   checkFailuresOnStdout           the same check, counting into the same
//                                   two counters, with its failure lines on
//                                   standard output instead of standard error
//   createSuite()                   check and its counters as a separate
//                                   instance, for a script (or this helper's
//                                   own suite) that needs counters of its own
//   errOf, checkRejects             reading the error of a promise, and a
//                                   check that a call is refused
//   memoryStore(initial)            an in-memory stand-in for AsyncStorage
//   mutantLoader({ root, tag })     loads a deliberately broken copy of an
//                                   app module for a mutation check
//   writeModuleCopies(...)          writes such a copy of a module together
//                                   with fresh copies of the modules it
//                                   re-exports values from
//
// The output of check is exactly what every script printed before it was
// shared: "  ok   <name>" on standard output for a check that holds, and
// "  FAIL <name>" (followed by " — <detail>" when a detail is given) on
// standard error for one that does not. checkFailuresOnStdout prints the same
// lines, with the FAIL line on standard output, which is where some suites
// printed it before they used this file. The closing "N passed, M failed"
// line, which the CI runner (scripts/ci/run.mjs) requires, and the exit code
// stay with each script, so that a script's output does not change when it
// starts to use this file.
//
// Its own suite is check-harness.mjs.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * A relative module specifier in an import or export statement: after `from`
 * (`import { a } from './x.ts'`, `export { a } from './x.ts'`) or directly
 * after `import` (a bare `import './x.ts'`, which loads a module for its
 * evaluation alone). Group 1 is the keyword with its spacing, group 2 the
 * specifier.
 */
const RELATIVE_IMPORT = /((?:from|import)\s+)'(\.{1,2}\/[^']+)'/g;

/**
 * A check function that counts through `tally` and prints one line per
 * check. The counter is updated before the line is printed. A failure line
 * goes to standard error, or to standard output when `failuresOnStdout` is
 * true (the stream that some suites printed their failures on before they
 * shared this function).
 */
function makeCheck(tally, failuresOnStdout = false) {
  return function check(name, condition, detail = '') {
    if (condition) {
      tally.pass();
      console.log(`  ok   ${name}`);
    } else {
      tally.fail();
      const line = `  FAIL ${name}${detail ? ` — ${detail}` : ''}`;
      if (failuresOnStdout) console.log(line);
      else console.error(line);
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

/** The script-wide counters, shared by the two script-wide check functions below. */
const scriptWideTally = {
  pass: () => {
    passed += 1;
  },
  fail: () => {
    failed += 1;
  },
};

/** Records one check: `condition` truthy passes; `detail` is printed only on a failure. */
export const check = makeCheck(scriptWideTally);

/**
 * The same as `check`, counting into the same script-wide counters, except
 * that a failure line goes to standard output instead of standard error. It
 * is for the suites that printed their failures on standard output before
 * they shared this file, so that their output stays exactly as it was.
 */
export const checkFailuresOnStdout = makeCheck(scriptWideTally, true);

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
 * never pass vacuously), points the copy's relative imports (bare ones
 * included) at the real files beside the original, writes it as m<n>-<file name> into a scratch folder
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
      const rewritten = source.replace(RELATIVE_IMPORT, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);
      mkdirSync(dir, { recursive: true });
      count += 1;
      const file = join(dir, `m${count}-${rel.split('/').pop()}`);
      writeFileSync(file, rewritten);
      return import(pathToFileURL(file).href);
    },
  };
}

/**
 * The relative modules that the module text `source` re-exports values from
 * ("export { a, b } from './x.ts'" or "export * from './x.ts'"), in the order
 * the text names them, each once. A re-export of types alone
 * ("export type { … } from") is left out: Node erases it, so it loads nothing.
 */
export function valueReexportSpecifiers(source) {
  const found = [];
  for (const match of source.matchAll(/^export\s*(?:\*|\{[^}]*\})\s*from\s*'(\.{1,2}\/[^']+)'/gm)) {
    if (!found.includes(match[1])) found.push(match[1]);
  }
  return found;
}

/**
 * Writes a deliberately broken copy of the module `rel` (a path under
 * `root`) into the folder `dir`, together with a fresh copy of every module
 * that `rel` re-exports values from, and returns the file URL of the copy of
 * `rel` (to import) with the paths of all the files written.
 *
 * Why the re-exported modules are copied too: when the code of a module is
 * split into a second file that the first re-exports, a copy of the first
 * that pointed at the real second file would share the second file's state
 * (its listeners and registries) and its imports with the real module, where
 * a copy made before the split had state and imports of its own. Copying both
 * keeps a mutant what it was: a separate instance of the whole module.
 *
 * Each [from, to] pair replaces the first occurrence of `from` with `to`
 * (as String.prototype.replace does, so "$&" stands for the anchor), in order,
 * searched first in `rel` and then in each re-exported module in the order
 * `rel` names them. An anchor found in none of them is refused with
 * "mutation anchor not found in <rel> or <re-exported files>: <from>" (or
 * "in <rel>: <from>" when there is none), and nothing is written.
 *
 * `links` maps an import specifier, exactly as the files write it, to the
 * URL to use instead, in every copy (for a mutant that must reach another
 * mutant). Every other relative import (`from '...'`, and a bare
 * `import '...'`) of every copy that names one of the copied modules reaches
 * that module's copy, so the copies of modules that import one another (a
 * family of modules split out of one file) form one instance together; every
 * remaining relative import points at the real file beside the original. The
 * files are named <prefix>-<file name>.
 */
export function writeModuleCopies({ root, dir, prefix, rel, pairs = [], links = {} }) {
  if (typeof root !== 'string' || root === '') throw new Error('writeModuleCopies needs a root folder');
  if (typeof prefix !== 'string' || !/^[A-Za-z0-9-]+$/.test(prefix)) throw new Error('writeModuleCopies needs a prefix of letters, digits and dashes');
  const mainPath = join(root, rel);
  const mainDir = dirname(mainPath);
  const texts = [readFileSync(mainPath, 'utf8')];
  const specs = valueReexportSpecifiers(texts[0]);
  const paths = [mainPath, ...specs.map((spec) => resolve(mainDir, spec))];
  for (const path of paths.slice(1)) texts.push(readFileSync(path, 'utf8'));
  const names = [rel, ...paths.slice(1).map((path) => relative(root, path))];
  for (const [from, to] of pairs) {
    const at = texts.findIndex((text) => text.includes(from));
    if (at < 0) {
      const where = names.length > 1 ? `${names[0]} or ${names.slice(1).join(', ')}` : names[0];
      throw new Error(`mutation anchor not found in ${where}: ${from}`);
    }
    texts[at] = texts[at].replace(from, to);
  }
  const files = paths.map((path) => join(dir, `${prefix}-${path.split('/').pop()}`));
  const copyOf = new Map(paths.map((path, i) => [path, pathToFileURL(files[i]).href]));
  const pointed = texts.map((text, i) => {
    let out = text;
    for (const [spec, url] of Object.entries(links)) out = out.split(`from '${spec}'`).join(`from '${url}'`);
    const originalDir = dirname(paths[i]);
    return out.replace(RELATIVE_IMPORT, (_m, kw, spec) => {
      const target = resolve(originalDir, spec);
      return `${kw}'${copyOf.get(target) ?? pathToFileURL(target).href}'`;
    });
  });
  mkdirSync(dir, { recursive: true });
  pointed.forEach((text, i) => writeFileSync(files[i], text));
  return { url: pathToFileURL(files[0]).href, files };
}
