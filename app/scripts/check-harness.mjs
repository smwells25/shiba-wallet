// The suite of app/scripts/harness.mjs, the pieces the app's check scripts
// share. Entirely offline: no network, no app module loaded, no device.
//
// What it proves, for the real file and then for each of a list of broken
// copies of it (each copy must fail at least one of the same checks):
//
//  1. check prints exactly the lines the scripts printed before they shared
//     it, on the same streams, and counts the same, for a wide range of
//     conditions and details (compared with a verbatim copy of the old
//     function), and checkFailuresOnStdout prints the same lines, all on
//     standard output, counting into the script-wide counters;
//  2. the script-wide check, run in a child process as a suite runs it:
//     `passed` and `failed` are live bindings, cannot be assigned, the
//     closing line matches the runner's /(\d+) passed, (\d+) failed/, and a
//     failing check gives exit code 1 through the script's own closing code;
//     the same for checkFailuresOnStdout, whose lines stay on standard output;
//  3. separate suites from createSuite count separately;
//  4. checkRejects and errOf;
//  5. memoryStore behaves like the copies it replaces;
//  6. mutantLoader: the first occurrence of each anchor replaced, in order;
//     a missing anchor refused with its message and nothing written; the
//     relative imports of the copy (bare ones too) pointed at the real files;
//     the file names
//     and the count; the original never written; the folder removed when the
//     process ends, normally or by process.exit(1);
//  7. writeModuleCopies: a copy of a module with fresh copies of the modules
//     it re-exports values from (and only those), anchors searched in the
//     module and then in those modules in order, links applied in every
//     copy, a copy's import of another copied module reaching that copy (so
//     modules that import one another stay one instance together), bare
//     imports pointed at the real files, a missing anchor refused before
//     anything is written, the originals never written;
//  8. the mutant folders under app/scripts are ignored by git.
//
// This suite counts with a check function of its own, so that a broken
// harness cannot hide its own failures.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-harness.mjs

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const HARNESS_PATH = join(HERE, 'harness.mjs');
const HARNESS_URL = pathToFileURL(HARNESS_PATH).href;

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// Every mutant loader adds an exit listener, and this suite makes one per run
// of the battery (one run for the real harness and one for each copy).
process.setMaxListeners(100);

// The real path, because a module's import.meta.url names the real path of
// its file (on macOS the temporary folder lies behind a symbolic link).
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'shiba-harness-check-')));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

/** Runs `fn` with console.log and console.error recorded instead of printed; returns [stream, text] pairs. */
async function capture(fn) {
  const lines = [];
  const { log, error } = console;
  console.log = (...args) => lines.push(['out', args.join(' ')]);
  console.error = (...args) => lines.push(['err', args.join(' ')]);
  try {
    await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
  return lines;
}

/** Runs a module text in a child Node process; returns its stdout, stderr and exit code. */
function runChild(name, text, args = []) {
  const file = join(SCRATCH, name);
  writeFileSync(file, text);
  const r = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', timeout: 60_000 });
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

const same = (a, b) => isDeepStrictEqual(a, b);

// The check function as the app's suites wrote it before they shared one,
// verbatim except for the names of its two counters.
let refPassed = 0;
let refFailed = 0;
function refCheck(name, condition, detail = '') {
  if (condition) {
    refPassed += 1;
    console.log(`  ok   ${name}`);
  } else {
    refFailed += 1;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// Two of the in-memory stores the suites wrote before they shared one,
// verbatim except for their names: one without and one with initial contents.
function refStoreBare() {
  const map = new Map();
  return {
    map,
    getItem: async (k) => (map.has(k) ? map.get(k) : null),
    setItem: async (k, v) => {
      map.set(k, v);
    },
    removeItem: async (k) => {
      map.delete(k);
    },
  };
}
function refStoreInitial(initial = {}) {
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

/** One sequence of store operations; returns what each step answered and the final contents. */
async function storeStory(store) {
  const out = [];
  const step = async (p) => {
    const promise = p();
    out.push(promise instanceof Promise);
    out.push(await promise);
  };
  await step(() => store.getItem('absent'));
  await step(() => store.setItem('a', '1'));
  await step(() => store.getItem('a'));
  await step(() => store.setItem('empty', ''));
  await step(() => store.getItem('empty'));
  await step(() => store.setItem('a', '2'));
  await step(() => store.getItem('a'));
  await step(() => store.removeItem('a'));
  await step(() => store.getItem('a'));
  await step(() => store.removeItem('never'));
  out.push([...store.map.entries()]);
  out.push(Object.keys(store).sort());
  return out;
}

// A small tree of modules for the mutant loader: main.mjs imports a sibling
// and a module in another folder, and holds one anchor twice.
const FIXTURE_ROOT = join(SCRATCH, 'fixture');
mkdirSync(join(FIXTURE_ROOT, 'pkg'), { recursive: true });
mkdirSync(join(FIXTURE_ROOT, 'lib'), { recursive: true });
const MAIN_TEXT = [
  "import './side.mjs';",
  "import { shared } from './dep.mjs';",
  "import { other } from '../lib/other.mjs';",
  "export const value = () => 'ANCHOR-1';",
  "export const again = () => 'ANCHOR-1';",
  'export { shared, other };',
  '',
].join('\n');
writeFileSync(join(FIXTURE_ROOT, 'pkg', 'main.mjs'), MAIN_TEXT);
writeFileSync(join(FIXTURE_ROOT, 'pkg', 'dep.mjs'), "export const shared = { id: 'dep' };\n");
// A module loaded for its evaluation alone (a bare import): it counts how often it is evaluated.
writeFileSync(join(FIXTURE_ROOT, 'pkg', 'side.mjs'), 'globalThis.__harnessSideRuns = (globalThis.__harnessSideRuns ?? 0) + 1;\n');
writeFileSync(join(FIXTURE_ROOT, 'lib', 'other.mjs'), "export const other = { id: 'other' };\n");

// A module split in two: split/main.mjs re-exports values from split/part.mjs
// (twice, to show that each file is copied once) and from split/sub/star.mjs,
// which lies in another folder so that a copy resolving its imports from the
// wrong folder fails to load.
mkdirSync(join(FIXTURE_ROOT, 'split', 'sub'), { recursive: true });
const SPLIT_MAIN_TEXT = [
  "import '../pkg/side.mjs';",
  "import { register } from './part.mjs';",
  "import { shared } from '../pkg/dep.mjs';",
  "import { linked as mainLinkedValue } from './linked.mjs';",
  "export const MAIN_MARK = 'MAIN-ANCHOR';",
  "export const MAIN_BOTH = 'BOTH-ANCHOR';",
  'export const viaMain = (x) => register(x);',
  'export const mainShared = shared;',
  'export const mainLinked = mainLinkedValue;',
  "export { register, count, PART_MARK, PART_BOTH, PART_SIDE } from './part.mjs';",
  "export { partShared, partLinked, partSeesStar } from './part.mjs';",
  "export * from './sub/star.mjs';",
  '',
].join('\n');
const SPLIT_PART_TEXT = [
  "import { shared } from '../pkg/dep.mjs';",
  "import { linked } from './linked.mjs';",
  "import { STAR_MARK as starMarkSeen } from './sub/star.mjs';",
  'const items = new Set();',
  "export const PART_MARK = 'PART-ANCHOR';",
  "export const PART_BOTH = 'BOTH-ANCHOR';",
  "export const PART_SIDE = 'SIDE-ANCHOR';",
  'export const register = (x) => {',
  '  items.add(x);',
  '  return items.size;',
  '};',
  'export const count = () => items.size;',
  'export const partShared = shared;',
  'export const partLinked = linked;',
  'export const partSeesStar = () => starMarkSeen;',
  '',
].join('\n');
const SPLIT_STAR_TEXT = [
  "import { shared } from '../../pkg/dep.mjs';",
  "export const STAR_MARK = 'STAR-ANCHOR';",
  "export const STAR_AGAIN = 'STAR-ANCHOR';",
  "export const STAR_SIDE = 'SIDE-ANCHOR';",
  'export const starShared = shared;',
  '',
].join('\n');
writeFileSync(join(FIXTURE_ROOT, 'split', 'main.mjs'), SPLIT_MAIN_TEXT);
writeFileSync(join(FIXTURE_ROOT, 'split', 'part.mjs'), SPLIT_PART_TEXT);
writeFileSync(join(FIXTURE_ROOT, 'split', 'sub', 'star.mjs'), SPLIT_STAR_TEXT);
writeFileSync(join(FIXTURE_ROOT, 'split', 'linked.mjs'), "export const linked = { id: 'linked' };\n");
writeFileSync(join(FIXTURE_ROOT, 'split', 'linked-alt.mjs'), "export const linked = { id: 'linked-alt' };\n");

// ---------------------------------------------------------------------------
// The battery: every check of points 1 to 7, run against one copy of the
// harness. Returns [name, ok, detail] triples instead of counting them, so
// that it can be run against broken copies too.
// ---------------------------------------------------------------------------

let batteryRuns = 0;

async function battery(h, url) {
  batteryRuns += 1;
  const run = batteryRuns;
  const results = [];
  const expect = (name, ok, detail = '') => results.push([name, Boolean(ok), detail]);
  const attempt = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      expect(`${name} (ran without throwing)`, false, e instanceof Error ? e.message : String(e));
    }
  };

  // 1. The output lines and the counting, against the verbatim old function.
  await attempt('check against the old function', async () => {
    const names = ['a name', 'with — a dash', 42, ''];
    const conditions = [true, 1, 'x', {}, [], false, 0, '', null, undefined, Number.NaN];
    const details = [[], [undefined], [''], ['why'], [0], [7], [{ a: 1 }], [null], [false]];
    const suite = h.createSuite();
    refPassed = 0;
    refFailed = 0;
    const calls = [];
    for (const n of names) for (const c of conditions) for (const d of details) calls.push([n, c, ...d]);
    const mine = await capture(() => {
      for (const args of calls) suite.check(...args);
    });
    const theirs = await capture(() => {
      for (const args of calls) refCheck(...args);
    });
    expect(`check: ${calls.length} calls print the same lines on the same streams as the old function`, same(mine, theirs),
      `first difference at ${mine.findIndex((l, i) => !same(l, theirs[i]))}`);
    expect('check: the same counts as the old function', same(suite.counts(), { passed: refPassed, failed: refFailed }) && suite.passed === refPassed && suite.failed === refFailed,
      JSON.stringify(suite.counts()));
    const exact = await capture(() => {
      const s = h.createSuite();
      s.check('holds', true);
      s.check('does not hold', false);
      s.check('does not hold, with a reason', false, 'the reason');
    });
    expect('check: the exact lines "  ok   holds", "  FAIL does not hold", "  FAIL … — the reason"',
      same(exact, [['out', '  ok   holds'], ['err', '  FAIL does not hold'], ['err', '  FAIL does not hold, with a reason — the reason']]), JSON.stringify(exact));
    // checkFailuresOnStdout: the same lines, all of them on standard output,
    // counted into the script-wide counters.
    const wideBefore = h.counts();
    const onStdout = await capture(() => {
      for (const args of calls) h.checkFailuresOnStdout(...args);
    });
    const wideAfter = h.counts();
    expect(`checkFailuresOnStdout: ${calls.length} calls print the same lines as the old function, every one on standard output`,
      same(onStdout, theirs.map(([, text]) => ['out', text])), `first difference at ${onStdout.findIndex((l, i) => !same(l, ['out', theirs[i]?.[1]]))}`);
    expect('checkFailuresOnStdout: counts as the old function, into the script-wide counters',
      wideAfter.passed - wideBefore.passed === refPassed && wideAfter.failed - wideBefore.failed === refFailed, JSON.stringify([wideBefore, wideAfter]));
  });

  // 2. The script-wide check in a child process, as a suite uses it.
  await attempt('the script-wide check', async () => {
    const child = runChild(`child-wide-${run}.mjs`, [
      `import { check, passed, failed, counts } from '${url}';`,
      "check('first', true);",
      "check('second', 1 === 1);",
      "check('third', false, 'because');",
      'console.log(`during: ${passed}/${failed}`);',
      "let assignment = 'allowed';",
      'try {',
      '  passed = 9;',
      '} catch (e) {',
      "  assignment = e instanceof TypeError ? 'refused' : 'other';",
      '}',
      'console.log(`assignment: ${assignment}`);',
      'console.log(JSON.stringify(counts()));',
      'console.log(`\\nchild: ${passed} passed, ${failed} failed`);',
      'if (failed > 0) process.exit(1);',
      '',
    ].join('\n'));
    expect('script-wide: standard output is exactly the ok lines, the live counts and the closing line',
      child.stdout === '  ok   first\n  ok   second\nduring: 2/1\nassignment: refused\n{"passed":2,"failed":1}\n\nchild: 2 passed, 1 failed\n', JSON.stringify(child.stdout));
    expect('script-wide: standard error is exactly the FAIL line', child.stderr === '  FAIL third — because\n', JSON.stringify(child.stderr));
    expect('script-wide: a failing check gives exit code 1 through the script\'s own closing code', child.status === 1, String(child.status));
    const matches = [...child.stdout.matchAll(/(\d+) passed, (\d+) failed/g)];
    expect('script-wide: the runner\'s pattern reads 2 passed and 1 failed from the last closing line',
      matches.length === 1 && matches[0][1] === '2' && matches[0][2] === '1');
    const green = runChild(`child-green-${run}.mjs`, [
      `import { check, passed, failed } from '${url}';`,
      "for (const n of ['one', 'two', 'three']) check(n, true, 'never printed');",
      'console.log(`${passed} passed, ${failed} failed`);',
      'if (failed > 0) process.exit(1);',
      '',
    ].join('\n'));
    expect('script-wide: all checks holding gives exit code 0, nothing on standard error and "3 passed, 0 failed"',
      green.status === 0 && green.stderr === '' && green.stdout === '  ok   one\n  ok   two\n  ok   three\n3 passed, 0 failed\n', JSON.stringify(green));
    const onOut = runChild(`child-stdout-${run}.mjs`, [
      `import { check, checkFailuresOnStdout, passed, failed } from '${url}';`,
      "checkFailuresOnStdout('first', true, 'never printed');",
      "checkFailuresOnStdout('second', false, 'because');",
      "checkFailuresOnStdout('third', false);",
      "check('fourth', false, 'on standard error');",
      'console.log(`\\nchild: ${passed} passed, ${failed} failed`);',
      'if (failed > 0) process.exit(1);',
      '',
    ].join('\n'));
    expect('checkFailuresOnStdout: in a script, its ok and FAIL lines and the closing line are on standard output, in order, with the counters shared with check',
      onOut.stdout === '  ok   first\n  FAIL second — because\n  FAIL third\n\nchild: 1 passed, 3 failed\n', JSON.stringify(onOut.stdout));
    expect('checkFailuresOnStdout: in a script, standard error holds only check\'s own FAIL line, and a failure gives exit code 1',
      onOut.stderr === '  FAIL fourth — on standard error\n' && onOut.status === 1, JSON.stringify(onOut));
  });

  // 3. Separate suites.
  await attempt('separate suites', async () => {
    const one = h.createSuite();
    const two = h.createSuite();
    const before = h.counts();
    await capture(() => {
      one.check('a', true);
      one.check('b', false);
      two.check('c', true);
    });
    expect('createSuite: two suites count separately', same(one.counts(), { passed: 1, failed: 1 }) && same(two.counts(), { passed: 1, failed: 0 }),
      JSON.stringify([one.counts(), two.counts()]));
    expect('createSuite: a separate suite leaves the script-wide counters alone', same(h.counts(), before), JSON.stringify([before, h.counts()]));
  });

  // 4. checkRejects and errOf.
  await attempt('checkRejects', async () => {
    const s = h.createSuite();
    const boom = new Error('refused: the amount is too large');
    let returned = [];
    const lines = await capture(async () => {
      returned.push(await s.checkRejects('regexp matches', () => Promise.reject(boom), /too large/));
      returned.push(await s.checkRejects('text is contained', async () => { throw boom; }, 'the amount'));
      returned.push(await s.checkRejects('a synchronous throw counts', () => { throw boom; }, 'refused'));
      returned.push(await s.checkRejects('any message without a pattern', () => Promise.reject(boom)));
      returned.push(await s.checkRejects('a thrown string is read as its message', () => Promise.reject('plain words'), 'plain'));
      returned.push(await s.checkRejects('another message', () => Promise.reject(boom), /something else/));
      returned.push(await s.checkRejects('resolved', async () => ({ amount: 5n, to: 'x' }), /anything/));
    });
    expect('checkRejects: five refusals pass, a wrong message and a resolution fail', same(s.counts(), { passed: 5, failed: 2 }), JSON.stringify(s.counts()));
    expect('checkRejects: the failure lines say what happened',
      same(lines.slice(5), [['err', '  FAIL another message — error was: refused: the amount is too large'], ['err', '  FAIL resolved — expected a rejection, got {"amount":"5","to":"x"}']]),
      JSON.stringify(lines.slice(5)));
    expect('checkRejects: returns the error, or null after a resolution',
      returned.slice(0, 4).every((e) => e === boom) && returned[4] === 'plain words' && returned[5] === boom && returned[6] === null);
    const wide = await capture(async () => {
      await h.checkRejects('script-wide checkRejects', () => Promise.reject(boom), 'refused');
    });
    expect('checkRejects: the script-wide one prints through the script-wide check', same(wide, [['out', '  ok   script-wide checkRejects']]), JSON.stringify(wide));
  });
  await attempt('errOf', async () => {
    const boom = new Error('x');
    expect('errOf: null for a promise that resolves', (await h.errOf(Promise.resolve(5))) === null);
    expect('errOf: the reason itself for a promise that rejects', (await h.errOf(Promise.reject(boom))) === boom);
  });

  // 5. memoryStore.
  await attempt('memoryStore', async () => {
    const mine = await storeStory(h.memoryStore());
    expect('memoryStore: behaves like the copies without initial contents', same(mine, await storeStory(refStoreBare())), JSON.stringify(mine));
    expect('memoryStore: behaves like the copies with initial contents',
      same(await storeStory(h.memoryStore({ seeded: 's', a: '0' })), await storeStory(refStoreInitial({ seeded: 's', a: '0' }))));
    const a = h.memoryStore();
    const b = h.memoryStore();
    await a.setItem('k', 'v');
    expect('memoryStore: two stores share nothing', (await b.getItem('k')) === null && a.map.get('k') === 'v');
  });

  // 6. mutantLoader.
  await attempt('mutantLoader', async () => {
    const tag = `harness-${run}`;
    const loader = h.mutantLoader({ root: FIXTURE_ROOT, tag });
    const expectedDir = join(dirname(fileURLToPath(url)), `.mutants-${tag}-${process.pid}`);
    expect('mutantLoader: the folder is .mutants-<tag>-<process id> beside the harness', loader.dir === expectedDir, loader.dir);
    expect('mutantLoader: no folder before the first mutant', !existsSync(loader.dir) && loader.count === 0);
    const realDep = await import(pathToFileURL(join(FIXTURE_ROOT, 'pkg', 'dep.mjs')).href);
    const realOther = await import(pathToFileURL(join(FIXTURE_ROOT, 'lib', 'other.mjs')).href);

    const m1 = await loader.mutate('pkg/main.mjs', [["'ANCHOR-1'", "'CHANGED'"]]);
    expect('mutate: the first occurrence of the anchor is replaced, the second is not', m1.value() === 'CHANGED' && m1.again() === 'ANCHOR-1');
    expect('mutate: the copy\'s relative imports reach the real modules (same instances)', m1.shared === realDep.shared && m1.other === realOther.other);
    expect('mutate: the copy\'s bare import reaches the real module, which is evaluated once', globalThis.__harnessSideRuns === 1, String(globalThis.__harnessSideRuns));
    const m2 = await loader.mutate('pkg/main.mjs', [["'ANCHOR-1'", "'STEP-1'"], ["'STEP-1'", "'STEP-2'"]]);
    expect('mutate: pairs apply in order, each to the text the previous one left', m2.value() === 'STEP-2' && m2.again() === 'ANCHOR-1');
    const m3 = await loader.mutate('pkg/main.mjs', [['ANCHOR-1', '$&-X']]);
    expect('mutate: the replacement text follows String.prototype.replace ("$&" is the anchor)', m3.value() === 'ANCHOR-1-X');
    const missing = await h.errOf(loader.mutate('pkg/main.mjs', [["'ANCHOR-1'", "'Y'"], ['no such text', 'z']]));
    expect('mutate: a missing anchor is refused with "mutation anchor not found in <rel>: <from>"',
      missing instanceof Error && missing.message === 'mutation anchor not found in pkg/main.mjs: no such text', missing?.message);
    expect('mutate: the count is 3 and the files are m1-main.mjs to m3-main.mjs (nothing written for the refused one)',
      loader.count === 3 && same(readdirSync(loader.dir).sort(), ['m1-main.mjs', 'm2-main.mjs', 'm3-main.mjs']), JSON.stringify([loader.count, existsSync(loader.dir) && readdirSync(loader.dir)]));
    expect('mutate: the original file is unchanged', readFileSync(join(FIXTURE_ROOT, 'pkg', 'main.mjs'), 'utf8') === MAIN_TEXT);
    expect('mutantLoader: refuses a tag that is not letters, digits and dashes', (await h.errOf((async () => h.mutantLoader({ root: FIXTURE_ROOT, tag: '../x' }))())) instanceof Error);
    expect('mutantLoader: refuses a missing root', (await h.errOf((async () => h.mutantLoader({ tag: 'x' }))())) instanceof Error);

    for (const [how, ending] of [['ends normally', ''], ['calls process.exit(1)', 'process.exit(1);']]) {
      const child = runChild(`child-exit-${run}-${ending ? 'exit' : 'end'}.mjs`, [
        "import { existsSync } from 'node:fs';",
        `import { mutantLoader } from '${url}';`,
        `const loader = mutantLoader({ root: ${JSON.stringify(FIXTURE_ROOT)}, tag: 'harness-exit' });`,
        "const m = await loader.mutate('pkg/main.mjs', [[\"'ANCHOR-1'\", \"'IN-CHILD'\"]]);",
        'console.log(JSON.stringify({ dir: loader.dir, existed: existsSync(loader.dir), value: m.value() }));',
        ending,
        '',
      ].join('\n'));
      let report = null;
      try {
        report = JSON.parse(child.stdout.trim());
      } catch {
        report = null;
      }
      expect(`mutantLoader: the folder existed while the process ran and is gone after it ${how}`,
        report !== null && report.existed && report.value === 'IN-CHILD' && !existsSync(report.dir), JSON.stringify(child));
    }
  });

  // 7. writeModuleCopies.
  await attempt('writeModuleCopies', async () => {
    expect('valueReexportSpecifiers: the re-exported modules in order, each once, imports left out',
      same(h.valueReexportSpecifiers(SPLIT_MAIN_TEXT), ['./part.mjs', './sub/star.mjs']), JSON.stringify(h.valueReexportSpecifiers(SPLIT_MAIN_TEXT)));
    const typeOnly = "export type { A } from './types.ts';\nexport {\n  b,\n  type C,\n} from './b.ts';\nexport { d };\n";
    expect('valueReexportSpecifiers: a re-export of types alone is left out, a multi-line one with a value is kept',
      same(h.valueReexportSpecifiers(typeOnly), ['./b.ts']), JSON.stringify(h.valueReexportSpecifiers(typeOnly)));
    const dir = join(SCRATCH, `copies-${run}`);
    const realMain = await import(pathToFileURL(join(FIXTURE_ROOT, 'split', 'main.mjs')).href);
    const realDep = await import(pathToFileURL(join(FIXTURE_ROOT, 'pkg', 'dep.mjs')).href);
    const alt = await import(pathToFileURL(join(FIXTURE_ROOT, 'split', 'linked-alt.mjs')).href);
    const realLinked = await import(pathToFileURL(join(FIXTURE_ROOT, 'split', 'linked.mjs')).href);
    realMain.register('real');

    const w1 = h.writeModuleCopies({
      root: FIXTURE_ROOT, dir, prefix: `w${run}a`, rel: 'split/main.mjs',
      pairs: [["'PART-ANCHOR'", "'PART-CHANGED'"], ["'MAIN-ANCHOR'", "'MAIN-CHANGED'"], ["'BOTH-ANCHOR'", "'BOTH-CHANGED'"], ["'SIDE-ANCHOR'", "'SIDE-CHANGED'"], ['STAR-ANCHOR', '$&-X']],
    });
    expect('writeModuleCopies: the copy of the module and one copy of each re-exported module, named <prefix>-<file name>',
      same(w1.files, [join(dir, `w${run}a-main.mjs`), join(dir, `w${run}a-part.mjs`), join(dir, `w${run}a-star.mjs`)]) && w1.url === pathToFileURL(w1.files[0]).href,
      JSON.stringify(w1.files));
    const c1 = await import(w1.url);
    expect('writeModuleCopies: an anchor in the module is replaced there, one in a re-exported module is replaced there',
      c1.MAIN_MARK === 'MAIN-CHANGED' && c1.PART_MARK === 'PART-CHANGED', `${c1.MAIN_MARK} ${c1.PART_MARK}`);
    expect('writeModuleCopies: an anchor in the module and in a re-exported one is replaced in the module only',
      c1.MAIN_BOTH === 'BOTH-CHANGED' && c1.PART_BOTH === 'BOTH-ANCHOR', `${c1.MAIN_BOTH} ${c1.PART_BOTH}`);
    expect('writeModuleCopies: re-exported modules are searched in the order the module names them',
      c1.PART_SIDE === 'SIDE-CHANGED' && c1.STAR_SIDE === 'SIDE-ANCHOR', `${c1.PART_SIDE} ${c1.STAR_SIDE}`);
    expect('writeModuleCopies: only the first occurrence is replaced, and "$&" is the anchor (String.prototype.replace)',
      c1.STAR_MARK === 'STAR-ANCHOR-X' && c1.STAR_AGAIN === 'STAR-ANCHOR', `${c1.STAR_MARK} ${c1.STAR_AGAIN}`);
    expect('writeModuleCopies: the copy has state of its own, shared by its own code and the re-exported copy',
      c1.count() === 0 && c1.viaMain('x') === 1 && c1.count() === 1 && realMain.count() === 1, `${c1.count()} ${realMain.count()}`);
    expect('writeModuleCopies: a re-exported copy\'s import of another copied module reaches that copy (part.mjs sees the changed STAR_MARK)',
      c1.partSeesStar() === 'STAR-ANCHOR-X' && realMain.partSeesStar() === 'STAR-ANCHOR', `${c1.partSeesStar()} ${realMain.partSeesStar()}`);
    expect('writeModuleCopies: a bare import reaches the real module, which is evaluated once', globalThis.__harnessSideRuns === 1, String(globalThis.__harnessSideRuns));
    expect('writeModuleCopies: every other relative import, in every copy, reaches the real module beside the original',
      c1.mainShared === realDep.shared && c1.partShared === realDep.shared && c1.starShared === realDep.shared && c1.partLinked === realLinked.linked);
    const w2 = h.writeModuleCopies({ root: FIXTURE_ROOT, dir, prefix: `w${run}b`, rel: 'split/main.mjs', links: { './linked.mjs': pathToFileURL(join(FIXTURE_ROOT, 'split', 'linked-alt.mjs')).href } });
    const c2 = await import(w2.url);
    expect('writeModuleCopies: links apply in the module and in the re-exported modules',
      c2.mainLinked === alt.linked && c2.partLinked === alt.linked && c2.MAIN_MARK === 'MAIN-ANCHOR');
    const before = readdirSync(dir).length;
    const missing = (() => {
      try {
        h.writeModuleCopies({ root: FIXTURE_ROOT, dir, prefix: `w${run}c`, rel: 'split/main.mjs', pairs: [["'MAIN-ANCHOR'", "'Y'"], ['no such text', 'z']] });
        return null;
      } catch (e) {
        return e;
      }
    })();
    expect('writeModuleCopies: a missing anchor is refused with "mutation anchor not found in <rel> or <re-exported files>: <from>", nothing written',
      missing instanceof Error && missing.message === 'mutation anchor not found in split/main.mjs or split/part.mjs, split/sub/star.mjs: no such text' && readdirSync(dir).length === before,
      missing?.message);
    const plain = (() => {
      try {
        h.writeModuleCopies({ root: FIXTURE_ROOT, dir, prefix: `w${run}d`, rel: 'pkg/main.mjs', pairs: [['no such text', 'z']] });
        return null;
      } catch (e) {
        return e;
      }
    })();
    expect('writeModuleCopies: for a module that re-exports nothing the refusal names it alone',
      plain instanceof Error && plain.message === 'mutation anchor not found in pkg/main.mjs: no such text', plain?.message);
    const w3 = h.writeModuleCopies({ root: FIXTURE_ROOT, dir, prefix: `w${run}e`, rel: 'pkg/main.mjs', pairs: [["'ANCHOR-1'", "'ONE'"]] });
    const c3 = await import(w3.url);
    expect('writeModuleCopies: a module that re-exports nothing is copied alone',
      w3.files.length === 1 && c3.value() === 'ONE' && c3.shared === realDep.shared, JSON.stringify(w3.files));
    expect('writeModuleCopies: the originals are unchanged',
      readFileSync(join(FIXTURE_ROOT, 'split', 'main.mjs'), 'utf8') === SPLIT_MAIN_TEXT && readFileSync(join(FIXTURE_ROOT, 'split', 'part.mjs'), 'utf8') === SPLIT_PART_TEXT &&
        readFileSync(join(FIXTURE_ROOT, 'split', 'sub', 'star.mjs'), 'utf8') === SPLIT_STAR_TEXT);
    let badPrefix = null;
    try {
      h.writeModuleCopies({ root: FIXTURE_ROOT, dir, prefix: '../x', rel: 'split/main.mjs' });
    } catch (e) {
      badPrefix = e;
    }
    expect('writeModuleCopies: refuses a prefix that is not letters, digits and dashes', badPrefix instanceof Error);
  });

  return results;
}

// ---------------------------------------------------------------------------
console.log('check-harness: the real harness');
// ---------------------------------------------------------------------------
const real = await import(HARNESS_URL);
for (const [name, ok, detail] of await battery(real, HARNESS_URL)) check(name, ok, detail);

// ---------------------------------------------------------------------------
console.log('check-harness: the mutant folders are ignored by git');
// ---------------------------------------------------------------------------
{
  const ignore = readFileSync(join(HERE, '..', '.gitignore'), 'utf8').split('\n');
  check('app/.gitignore ignores /scripts/.mutants-*/', ignore.includes('/scripts/.mutants-*/'));
  const loader = real.mutantLoader({ root: HERE, tag: 'harness-name' });
  check('a loader\'s folder is directly under app/scripts and named .mutants-…', dirname(loader.dir) === HERE && /^\.mutants-[A-Za-z0-9-]+-\d+$/.test(loader.dir.split('/').pop()), loader.dir);
}

// ---------------------------------------------------------------------------
console.log('check-harness: broken copies of the harness (each must be caught)');
// ---------------------------------------------------------------------------
// Each copy changes one thing; the battery above must fail at least once on
// it. The anchor must occur exactly once in the harness.
const HARNESS_TEXT = readFileSync(HARNESS_PATH, 'utf8');
const MUTANT_ROOT = join(SCRATCH, 'harness-mutants');
mkdirSync(MUTANT_ROOT, { recursive: true });
const MUTANTS = [
  ['the ok line loses a space', 'console.log(`  ok   ${name}`);', 'console.log(`  ok  ${name}`);'],
  ['a failure printed on standard output', 'else console.error(line);', 'else console.log(line);'],
  ['checkFailuresOnStdout prints its failures on standard error', 'if (failuresOnStdout) console.log(line);', 'if (failuresOnStdout) console.error(line);'],
  ['checkFailuresOnStdout counts into counters of its own', 'export const checkFailuresOnStdout = makeCheck(scriptWideTally, true);', 'export const checkFailuresOnStdout = makeCheck({ pass() {}, fail() {} }, true);'],
  ['another separator before the detail', "` — ${detail}`", "` - ${detail}`"],
  ['an empty detail printed', "${detail ? ` — ${detail}` : ''}", "${detail !== undefined ? ` — ${detail}` : ''}"],
  ['the script-wide passed counter not counted', '    passed += 1;\n', '\n'],
  ['the script-wide failed counter not counted', '    failed += 1;\n', '\n'],
  ['a separate suite counts into the script-wide counters', '      ownPassed += 1;\n', '      ownPassed += 1;\n      passed += 1;\n'],
  ['counts() swaps the counters', 'return { passed, failed };', 'return { passed: failed, failed: passed };'],
  ['checkRejects passes a resolution', 'check(name, false, `expected a rejection', 'check(name, true, `expected a rejection'],
  ['checkRejects ignores the message', 'const matches = expected === undefined ||', 'const matches = true ||'],
  ['checkRejects returns nothing for a refusal', '      return e;\n', '      return undefined;\n'],
  ['errOf answers undefined for a resolution', 'p.then(() => null, (e) => e)', 'p.then(() => undefined, (e) => e)'],
  ['memoryStore answers undefined for a missing key', 'return map.has(k) ? map.get(k) : null;', 'return map.get(k);'],
  ['memoryStore cannot remove', '      map.delete(k);\n', '\n'],
  ['memoryStore ignores its initial contents', 'new Map(Object.entries(initial))', 'new Map()'],
  ['mutate does not check its anchors', "if (!source.includes(from)) throw new Error(`mutation anchor not found in ${rel}: ${from}`);", ''],
  ['mutate replaces every occurrence', 'source = source.replace(from, to);', 'source = source.split(from).join(to);'],
  ['mutate leaves relative imports as they are', "const rewritten = source.replace(RELATIVE_IMPORT, (_m, kw, spec) => `${kw}'${pathToFileURL(resolve(originalDir, spec)).href}'`);", 'const rewritten = source;'],
  ['bare imports left as they are', "const RELATIVE_IMPORT = /((?:from|import)\\s+)'(\\.{1,2}\\/[^']+)'/g;", "const RELATIVE_IMPORT = /(from\\s+)'(\\.{1,2}\\/[^']+)'/g;"],
  ['the folder is not removed at exit', "process.on('exit', () => rmSync(dir, { recursive: true, force: true }));", ''],
  ['the count is not kept', '      count += 1;\n', '\n'],
  ['the copy keeps the name of the original only', 'join(dir, `m${count}-${rel.split(\'/\').pop()}`)', 'join(dir, `${count}-${rel.split(\'/\').pop()}`)'],
  ['the folder is not named by the process', '`.mutants-${tag}-${process.pid}`', '`.mutants-${tag}`'],
  ['writeModuleCopies copies no re-exported module', 'const specs = valueReexportSpecifiers(texts[0]);', 'const specs = [];'],
  ['every copy reaches the real modules, none the copies', "return `${kw}'${copyOf.get(target) ?? pathToFileURL(target).href}'`;", "return `${kw}'${pathToFileURL(target).href}'`;"],
  ['only the copy of the module reaches the copies', "return `${kw}'${copyOf.get(target) ?? pathToFileURL(target).href}'`;", "return `${kw}'${(i === 0 ? copyOf.get(target) : undefined) ?? pathToFileURL(target).href}'`;"],
  ['anchors searched in the module only', 'const at = texts.findIndex((text) => text.includes(from));', 'const at = texts[0].includes(from) ? 0 : -1;'],
  ['anchors searched from the last re-exported module back', 'const at = texts.findIndex((text) => text.includes(from));', 'const at = texts.findLastIndex((text) => text.includes(from));'],
  ['links applied to the module only', '    for (const [spec, url] of Object.entries(links)) out =', '    if (i === 0) for (const [spec, url] of Object.entries(links)) out ='],
  ['a re-export of types alone counted', "/^export\\s*(?:\\*|\\{[^}]*\\})\\s*from", "/^export\\s*(?:type\\s*)?(?:\\*|\\{[^}]*\\})\\s*from"],
  ['a re-exported module named twice is listed twice', '    if (!found.includes(match[1])) found.push(match[1]);', '    found.push(match[1]);'],
  ['writeModuleCopies replaces every occurrence', 'texts[at] = texts[at].replace(from, to);', 'texts[at] = texts[at].split(from).join(to);'],
  ['each copy resolves its imports from the folder of the module', 'const originalDir = dirname(paths[i]);', 'const originalDir = dirname(paths[0]);'],
  ['writeModuleCopies writes before it checks its anchors', '  const names = [rel, ...paths.slice(1).map((path) => relative(root, path))];\n', "  const names = [rel, ...paths.slice(1).map((path) => relative(root, path))];\n  mkdirSync(dir, { recursive: true });\n  writeFileSync(join(dir, `${prefix}-early.mjs`), '');\n"],
];
/** Loads a copy of the harness text from MUTANT_ROOT and runs the battery on it; returns the failing checks. */
async function batteryOnCopy(name, text) {
  const file = join(MUTANT_ROOT, name);
  writeFileSync(file, text);
  const url = pathToFileURL(file).href;
  try {
    const copy = await import(url);
    return (await battery(copy, url)).filter(([, ok]) => !ok);
  } catch (e) {
    return [[`the copy could not be loaded: ${e instanceof Error ? e.message : String(e)}`, false, '']];
  }
}
{
  // The control: an unchanged copy in the same folder passes everything, so a
  // broken copy's failures come from its change and not from where it lies.
  const failures = await batteryOnCopy('m0-harness.mjs', HARNESS_TEXT);
  check('an unchanged copy beside the broken ones passes every check of the battery', failures.length === 0, failures.map(([n]) => n).join('; '));
}
let caught = 0;
for (let i = 0; i < MUTANTS.length; i += 1) {
  const [label, from, to] = MUTANTS[i];
  const occurrences = HARNESS_TEXT.split(from).length - 1;
  if (occurrences !== 1) {
    check(`mutant anchor occurs exactly once: ${label}`, false, `${occurrences} occurrences of ${from}`);
    continue;
  }
  const failures = await batteryOnCopy(`m${i + 1}-harness.mjs`, HARNESS_TEXT.replace(from, () => to));
  if (failures.length > 0) caught += 1;
  check(`mutant caught: ${label}`, failures.length > 0, 'every check of the battery held');
}
check(`all ${MUTANTS.length} broken copies were caught`, caught === MUTANTS.length, `${caught} caught`);

console.log(`\ncheck-harness: ${passed} passed, ${failed} failed (${MUTANTS.length} mutants)`);
if (failed > 0) process.exit(1);
