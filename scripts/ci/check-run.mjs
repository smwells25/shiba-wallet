#!/usr/bin/env node
/**
 * Checks of the CI runner's choice of suites and its parallel mode
 * (scripts/ci/run.mjs, the options --suite and --jobs).
 *
 * The real runner and offline guard are copied into a stand-in repository
 * made in a temporary folder, beside a stand-in registry (suites.mjs) and
 * stand-in suites that only sleep, print counts and note which other
 * stand-in suites run at the same time. No real suite is run, and nothing
 * outside the temporary folder is written. The stand-in runner is started
 * without this process's NODE_OPTIONS, as `npm test` starts it; it loads its
 * own copy of the guard into every suite. The stand-in repository has its
 * own stand-in for the TypeScript compiler, which prints what a check tells
 * it to, and npm is told to stay offline there, so that `npx tsc` in the
 * stand-in app can only find the stand-in.
 *
 * Outside the temporary folder this suite only reads: the names of the real
 * engine packages (the folders of packages/), and what the real compiler
 * says about each package's tsconfig.test.json when asked only to list its
 * files and to show its settings (no type check is run).
 *
 * What is pinned:
 *  - --suite runs the engine build and the named suites only, under the
 *    offline guard; every accepted form of a name; repeated names in the
 *    registry's order; an unknown, ambiguous or helper name, and --suite
 *    with --only, stop the runner with exit code 2; a live-only suite is
 *    listed as skipped;
 *  - --jobs: invalid values stop the runner; with 3 jobs, suites do run
 *    together and never more than 3 at once, and the printed result (every
 *    line, the output of a failing and of a timed-out suite, the totals)
 *    and the exit code are those of a run with 1 job;
 *  - a suite listed in RUN_ALONE runs with no other suite beside it, and an
 *    unknown name in RUN_ALONE stops the runner;
 *  - every suite's time limit is its own: suites that each stay within it
 *    pass although together they take longer, and one that does not is
 *    stopped, with either number of jobs;
 *  - --verbose with several jobs shows each suite's whole output after its
 *    own line, and --help prints the usage text with both options;
 *  - the typecheck group: one step per engine package, for every folder of
 *    packages/ and for no other, each started as `tsc -p
 *    packages/<name>/tsconfig.test.json --noEmit --pretty false` from the
 *    repository root, then the app's step; each step's line and the summary
 *    name the package and its number of errors, and a step fails on an
 *    error line, on an exit code without one, and with several jobs prints
 *    what it prints with one; with the engine group as well, the summary
 *    counts the packages of tests and of types apart;
 *  - each real package's tsconfig.test.json takes in every TypeScript file
 *    of its src and test folders, sets noEmit, and has the compiler options
 *    of the package's tsconfig.json otherwise (rootDir apart).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `\n     ${String(detail).split('\n').join('\n     ')}` : ''}`);
  }
}

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'check-run-')));
const write = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ROOT, rel)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, rel), text);
};
for (const file of ['run.mjs', 'offline-guard.mjs']) write(`scripts/ci/${file}`, fs.readFileSync(path.join(HERE, file), 'utf8'));
write('package.json', `${JSON.stringify({ name: 'stand-in', private: true, workspaces: ['packages/*'], scripts: { build: 'node -e ""' } })}\n`);
// Stand-ins for the engine's packages, whose `npm run test` prints a vitest
// summary of two passed tests.
for (const pkg of ['core', 'chains-evm', 'chains-utxo', 'chains-solana', 'prices']) {
  write(`packages/${pkg}/package.json`, `${JSON.stringify({ name: `@shiba-wallet/${pkg}`, private: true, scripts: { test: 'node -e "console.log(\'      Tests  2 passed (2)\')"' } })}\n`);
}

// A stand-in for the engine's TypeScript compiler, where the runner starts it
// (node_modules/typescript/bin/tsc, run with Node). It notes its arguments
// and folder in STAND_IN_TSC_LOG under the package named by `-p`, prints the
// lines STAND_IN_TSC gives for that package and exits with its code.
write(
  'node_modules/typescript/bin/tsc',
  `const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const project = args[args.indexOf('-p') + 1] ?? '';
const pkg = path.basename(path.dirname(project)) || '(no -p)';
fs.writeFileSync(path.join(process.env.STAND_IN_TSC_LOG, pkg), JSON.stringify({ args, cwd: process.cwd() }));
const script = JSON.parse(process.env.STAND_IN_TSC || '{}')[pkg] ?? {};
for (const line of script.lines ?? []) console.log(line);
process.exitCode = script.exit ?? 0;
`,
);
// The app's `npx tsc --noEmit` finds this one in the stand-in app's own bin
// folder (npm is kept offline in every stand-in run, so it cannot fetch one).
write('app/package.json', `${JSON.stringify({ name: 'stand-in-app', private: true })}\n`);
write('app/node_modules/.bin/tsc', '#!/bin/sh\necho "stand-in app tsc $*"\nexit 0\n');
fs.chmodSync(path.join(ROOT, 'app/node_modules/.bin/tsc'), 0o755);

// The time limit of one suite in these runs: 4 seconds.
const LIMIT_SECONDS = 4;
const TIMEOUT_SCALE = String((LIMIT_SECONDS * 1000) / (5 * 60_000));

/**
 * A stand-in suite. While it runs it keeps a file of its name in the folder
 * RUNNING; it looks at the other files there every 20 ms, and records in the
 * folder SEEN which others it saw and the most it saw at one moment.
 */
function suite(rel, { ms = 300, pass = 3, fail = 0, exit = fail > 0 ? 1 : 0, lines = [], readSecret = false } = {}) {
  write(
    rel,
    `import fs from 'node:fs';
import path from 'node:path';
const name = ${JSON.stringify((rel.startsWith('tools/') ? 'repo-' : '') + path.basename(rel, '.mjs'))};
const running = process.env.STAND_IN_RUNNING;
const mine = path.join(running, name);
fs.writeFileSync(mine, '');
// A suite stopped at its time limit takes its file away as it goes.
process.on('SIGTERM', () => {
  fs.rmSync(mine, { force: true });
  process.exit(143);
});
const others = () => fs.readdirSync(running).filter((n) => n !== name);
// Every 20 ms: which others run now (seen: all of them over the suite's
// life; most: the largest number at one moment).
const seen = new Set();
let most = 0;
const look = () => {
  const now = others();
  for (const n of now) seen.add(n);
  most = Math.max(most, now.length);
};
look();
const watcher = setInterval(look, 20);
${readSecret ? `try { fs.readFileSync(path.join(${JSON.stringify(ROOT)}, '.dev-wallet', 'env')); } catch {}` : ''}
console.log(name + ' started');
await new Promise((resolve) => setTimeout(resolve, ${ms}));
look();
clearInterval(watcher);
fs.rmSync(mine);
fs.writeFileSync(path.join(process.env.STAND_IN_SEEN, name), JSON.stringify({ seen: [...seen], most }));
${lines.map((l) => `console.log(${JSON.stringify(l)});`).join('\n')}
console.log('${pass} passed, ${fail} failed');
process.exitCode = ${exit};
`,
  );
}

// Durations differ, so that with several jobs the suites finish in another
// order than the plan's.
suite('app/scripts/check-one.mjs', { ms: 900, readSecret: true });
suite('app/scripts/check-two.mjs', { ms: 200 });
suite('app/scripts/check-fails.mjs', { ms: 500, pass: 2, fail: 1, lines: ['FAIL the first thing', '     its detail', 'FAIL the second thing'] });
suite('app/scripts/check-dup.mjs', { ms: 100 });
suite('app/scripts/check-solo.mjs', { ms: 700 });
for (let i = 1; i <= 5; i += 1) suite(`app/scripts/check-slow${i}.mjs`, { ms: 1200 });
suite('app/scripts/check-hangs.mjs', { ms: 60_000 });
suite('app/scripts/check-live.mjs', { ms: 100 });
write('app/scripts/helper.mjs', 'export const x = 1;\n');
suite('tools/check-rep.mjs', { ms: 400, readSecret: true });
suite('tools/check-dup.mjs', { ms: 100 });

const REGISTRY = (alone) => `export const APP_SCRIPTS = {
  'check-one.mjs': { kind: 'offline', summary: 'counts' },
  'check-two.mjs': { kind: 'offline', summary: 'counts' },
  'check-fails.mjs': { kind: 'offline', summary: 'counts' },
  'check-dup.mjs': { kind: 'offline', summary: 'counts' },
  'check-solo.mjs': { kind: 'offline', summary: 'counts' },
  'check-slow1.mjs': { kind: 'offline', summary: 'counts' },
  'check-slow2.mjs': { kind: 'offline', summary: 'counts' },
  'check-slow3.mjs': { kind: 'offline', summary: 'counts' },
  'check-slow4.mjs': { kind: 'offline', summary: 'counts' },
  'check-slow5.mjs': { kind: 'offline', summary: 'counts' },
  'check-hangs.mjs': { kind: 'offline', summary: 'counts' },
  'check-live.mjs': { kind: 'live', summary: 'counts' },
  'helper.mjs': { kind: 'helper' },
};
export const REPO_SCRIPTS = {
  'tools/check-rep.mjs': { kind: 'offline', summary: 'counts' },
  'tools/check-dup.mjs': { kind: 'offline', summary: 'counts' },
};
export const RUN_ALONE = ${JSON.stringify(alone)};
`;
const ALONE = { 'check-solo.mjs': 'a stand-in that must run alone' };
write('scripts/ci/suites.mjs', REGISTRY(ALONE));

let runNo = 0;
// What the stand-in compiler prints for each package in the next runs (see
// the stand-in above); the checks of the typecheck group set it.
let tscScript = {};
/**
 * Runs the stand-in runner; answers { code, output, seen: Map(name -> { seen, most }), logs,
 * tsc: Map(package -> { args, cwd }) }.
 */
function runner(...args) {
  runNo += 1;
  const running = path.join(ROOT, `running-${runNo}`);
  const seenDir = path.join(ROOT, `seen-${runNo}`);
  const logs = path.join(ROOT, `logs-${runNo}`);
  const tscLog = path.join(ROOT, `tsc-${runNo}`);
  fs.mkdirSync(running);
  fs.mkdirSync(seenDir);
  fs.mkdirSync(tscLog);
  const env = {
    ...process.env,
    STAND_IN_RUNNING: running,
    STAND_IN_SEEN: seenDir,
    STAND_IN_TSC_LOG: tscLog,
    STAND_IN_TSC: JSON.stringify(tscScript),
    SHIBA_CI_TIMEOUT_SCALE: TIMEOUT_SCALE,
    npm_config_offline: 'true',
  };
  delete env.NODE_OPTIONS;
  delete env.SHIBA_CI_GUARD_LOG;
  delete env.SHIBA_CI_MODE;
  delete env.SHIBA_CI_SKIP_BUNDLE;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'run.mjs'), '--logs-dir', logs, ...args], { cwd: ROOT, env, encoding: 'utf8' });
  const seen = new Map(fs.readdirSync(seenDir).map((n) => [n, JSON.parse(fs.readFileSync(path.join(seenDir, n), 'utf8'))]));
  const tsc = new Map(fs.readdirSync(tscLog).map((n) => [n, JSON.parse(fs.readFileSync(path.join(tscLog, n), 'utf8'))]));
  return { code: r.status, output: `${r.stdout}${r.stderr}`, seen, logs, tsc };
}
const stepLines = (output) => output.split('\n').filter((l) => /^\[\s*\d+\/\d+\] /.test(l));
const stepNames = (output) => stepLines(output).map((l) => l.replace(/^\[\s*\d+\/\d+\] /, '').split(/\s{2,}/)[0]);
/** The output without what may differ between two runs: times and the logs folder. */
const normal = (r) =>
  r.output
    .split(r.logs)
    .join('<logs>')
    .replace(/\(\d+\.\d s\)/g, '(T)')
    .replace(/wall time: .*/, 'wall time: T');

// --suite
const one = runner('--suite', 'check-one.mjs');
check('--suite: the engine build and the one suite are run, and nothing else', one.code === 0 && JSON.stringify(stepNames(one.output)) === JSON.stringify(['engine: build (all five packages)', 'app: check-one']), one.output);
check('--suite: the steps are numbered among themselves', /\[ 1\/2\] engine: build/.test(one.output) && /\[ 2\/2\] app: check-one/.test(one.output));
check('--suite: the suite runs under the offline guard, which hid the secrets folder from it', /app: check-one\s+PASS\s+3 passed, 0 failed; offline guard hid \.dev-wallet 1 time\(s\)/.test(one.output), one.output);
check('--suite: only that suite was started', [...one.seen.keys()].join() === 'check-one');
for (const form of ['check-one', 'one']) {
  const r = runner('--suite', form);
  check(`--suite: the name "${form}" is accepted`, r.code === 0 && stepNames(r.output).join() === 'engine: build (all five packages),app: check-one', r.output);
}
for (const form of ['tools/check-rep.mjs', 'tools/check-rep', 'check-rep.mjs', 'check-rep', 'rep']) {
  const r = runner(`--suite=${form}`);
  check(`--suite: the repository suite's name "${form}" is accepted`, r.code === 0 && stepNames(r.output).join() === 'engine: build (all five packages),repo: tools/check-rep', r.output);
}
{
  // A repository suite named by --suite is guarded too: the two groups are planned by separate code.
  const r = runner('--suite', 'rep');
  check('--suite: a repository suite runs under the offline guard too, which hid the secrets folder from it', /repo: tools\/check-rep\s+PASS\s+3 passed, 0 failed; offline guard hid \.dev-wallet 1 time\(s\)/.test(r.output), r.output);
}
const two = runner('--suite', 'rep', '--suite', 'two', '--suite', 'one');
check('--suite: repeated, the suites run in the registry\'s order', two.code === 0 && stepNames(two.output).join() === 'engine: build (all five packages),app: check-one,app: check-two,repo: tools/check-rep', two.output);
const refusals = [
  [['--suite', 'nothing'], /unknown suite nothing/],
  [['--suite', 'dup'], /ambiguous: check-dup\.mjs, tools\/check-dup\.mjs/],
  [['--suite', 'helper'], /helper module, not a suite/],
  [['--suite', 'one', '--only', 'app'], /--suite and --only cannot be used together/],
  [['--jobs', '0'], /--jobs must be a whole number/],
  [['--jobs', 'x'], /--jobs must be a whole number/],
  [['--jobs', '100'], /--jobs must be a whole number/],
];
for (const [args, message] of refusals) {
  const r = runner(...args);
  check(`refused with exit code 2: ${args.join(' ')}`, r.code === 2 && message.test(r.output) && stepLines(r.output).length === 0, r.output);
}
const help = runner('--help');
check('--help: the usage text names both options and ends before the notes on failures', help.code === 0 && /^Usage \(from anywhere/.test(help.output) && /\[--suite <name>\]\.\.\. \[--jobs <n>\]/.test(help.output) && /\n {2}--jobs {10}Run up to/.test(help.output) && /SHIBA_CI_TIMEOUT_SCALE\.\n*$/.test(help.output), help.output);
const dupApp = runner('--suite', 'check-dup.mjs');
check('--suite: an ambiguous name is accepted in its whole form', dupApp.code === 0 && stepNames(dupApp.output).join() === 'engine: build (all five packages),app: check-dup', dupApp.output);
const live = runner('--suite', 'live');
check('--suite: a live-only suite is listed as skipped in offline mode', live.code === 0 && /app: check-live\s+SKIP\s+live-only suite/.test(live.output) && !live.seen.has('check-live'), live.output);

// --jobs
const serial = runner('--only', 'app,repo');
const parallel = runner('--only', 'app,repo', '--jobs', '3');
check('one job: the run fails because one suite fails and one runs out of time', serial.code === 1, serial.output);
check('three jobs: the same exit code', parallel.code === serial.code, `${serial.code} ${parallel.code}`);
check('three jobs: the printed result is the same as with one job, line for line (times apart)', normal(parallel) === normal(serial), `--- one job ---\n${normal(serial)}\n--- three jobs ---\n${normal(parallel)}`);
const failBlock = (r) => {
  const lines = normal(r).split('\n');
  const at = lines.findIndex((l) => /app: check-fails\s+FAIL/.test(l));
  return lines.slice(at + 1, at + 8).join('\n');
};
const expectedBlock = [
  '        --- last 5 lines of <logs>/04-app-check-fails.log ---',
  '        | check-fails started',
  '        | FAIL the first thing',
  '        |      its detail',
  '        | FAIL the second thing',
  '        | 2 passed, 1 failed',
  '        ---',
].join('\n');
check('both: the failing suite\'s output follows its line, whole and not interleaved', failBlock(serial) === expectedBlock && failBlock(parallel) === expectedBlock, failBlock(parallel));
check('both: the suite that runs out of time is stopped at its own limit', [serial, parallel].every((r) => new RegExp(`app: check-hangs\\s+FAIL\\s+no "N passed, M failed" summary line; timed out after ${LIMIT_SECONDS} s`).test(r.output) || new RegExp(`app: check-hangs\\s+FAIL\\s+timed out after ${LIMIT_SECONDS} s`).test(r.output)), parallel.output);
check('both: five suites that each stay within the limit pass, although together they take longer than it', [serial, parallel].every((r) => [1, 2, 3, 4, 5].every((i) => new RegExp(`app: check-slow${i}\\s+PASS`).test(r.output))));
check('both: the totals', [serial, parallel].every((r) => /app suites: {4}29 passed, 1 failed across 11 suites \(1 live-only skipped\)/.test(r.output) && /repo suites: {3}6 passed, 0 failed across 2 suites/.test(r.output)), parallel.output.split('Summary')[1]);
const maxBeside = (r) => Math.max(...[...r.seen.values()].map((s) => s.most));
check('one job: no suite ever ran beside another', maxBeside(serial) === 0, maxBeside(serial));
check('three jobs: suites ran beside others, never more than three at once', maxBeside(parallel) >= 1 && maxBeside(parallel) <= 2, JSON.stringify([...parallel.seen]));
check('three jobs: the suite listed in RUN_ALONE saw no other suite', parallel.seen.get('check-solo')?.seen.length === 0, JSON.stringify(parallel.seen.get('check-solo')));
check('three jobs: no other suite saw the one listed in RUN_ALONE', [...parallel.seen.entries()].every(([n, s]) => n === 'check-solo' || !s.seen.includes('check-solo')));

// --verbose with several jobs: each step's whole output follows its line.
const verbose = runner('--suite', 'one', '--suite', 'two', '--jobs=2', '--verbose');
const verboseLines = normal(verbose).split('\n');
const blockAfter = (name) => verboseLines.slice(verboseLines.findIndex((l) => new RegExp(`app: ${name}\\s+PASS`).test(l)) + 1).slice(0, 4).join('\n');
check('--verbose with two jobs: each suite\'s whole output follows its own line', verbose.code === 0 && ['one', 'two'].every((n) => blockAfter(`check-${n}`) === [`        --- output of <logs>/0${n === 'one' ? 2 : 3}-app-check-${n}.log ---`, `        | check-${n} started`, '        | 3 passed, 0 failed', '        ---'].join('\n')), verbose.output);

// The typecheck group. The engine's packages are the folders of the real
// repository's packages/ that hold a package.json; the runner must have a
// step for each of them and for no other.
const REAL_ROOT = fs.realpathSync(path.resolve(HERE, '..', '..'));
const PACKAGES = fs
  .readdirSync(path.join(REAL_ROOT, 'packages'))
  .filter((n) => fs.existsSync(path.join(REAL_ROOT, 'packages', n, 'package.json')))
  .sort();
const TSC_STEP = (pkg) => `engine: tsc --noEmit ${pkg} (src and test)`;
const tscLine = (r, pkg) => stepLines(r.output).find((l) => l.includes(` ${TSC_STEP(pkg)} `)) ?? '';
const summaryOf = (r) => r.output.split('\nSummary\n')[1] ?? '';
{
  tscScript = {};
  const r = runner('--only', 'typecheck');
  const names = stepNames(r.output);
  const tscNames = names.filter((n) => n.startsWith('engine: tsc'));
  check('typecheck: the run passes when no package has an error', r.code === 0, r.output);
  check(
    'typecheck: one step per folder of packages/, and for no other',
    PACKAGES.length >= 5 && JSON.stringify([...tscNames].sort()) === JSON.stringify(PACKAGES.map(TSC_STEP).sort()),
    `packages/: ${PACKAGES.join(', ')}\nsteps: ${tscNames.join(', ')}`,
  );
  check(
    'typecheck: the engine build, then the engine packages in the runner\'s order, then the app',
    JSON.stringify(names) === JSON.stringify(['engine: build (all five packages)', ...['core', 'chains-evm', 'chains-utxo', 'chains-solana', 'prices'].map(TSC_STEP), 'app: tsc --noEmit']),
    names.join('\n'),
  );
  for (const pkg of PACKAGES) {
    const seen = r.tsc.get(pkg);
    check(
      `typecheck: ${pkg}'s compiler is started from the repository root on its tsconfig.test.json, without emitting and without colours`,
      seen !== undefined && seen.cwd === ROOT && JSON.stringify(seen.args) === JSON.stringify(['-p', path.join('packages', pkg, 'tsconfig.test.json'), '--noEmit', '--pretty', 'false']),
      JSON.stringify(seen),
    );
    check(`typecheck: ${pkg}'s line says it passed with 0 errors`, /\sPASS {2}0 errors {2}\(/.test(tscLine(r, pkg)), tscLine(r, pkg));
  }
  check('typecheck: the app\'s step runs too, and passes', /app: tsc --noEmit\s+PASS/.test(r.output), r.output);
  check('typecheck: the summary gives the engine\'s errors and the number of packages', /\n {2}engine types: {2}0 errors across 5 packages\n/.test(`\n${summaryOf(r)}`), summaryOf(r));
}
{
  // With the engine's tests: the type checks are not counted among the
  // packages whose tests ran, and each summary line counts its own steps.
  tscScript = {};
  const r = runner('--only', 'engine,typecheck');
  check(
    'typecheck with engine: the vitest steps, then the type checks, then the app',
    r.code === 0 && JSON.stringify(stepNames(r.output)) === JSON.stringify(['engine: build (all five packages)', ...['core', 'chains-evm', 'chains-utxo', 'chains-solana', 'prices'].map((p) => `engine: vitest ${p}`), ...['core', 'chains-evm', 'chains-utxo', 'chains-solana', 'prices'].map(TSC_STEP), 'app: tsc --noEmit']),
    r.output,
  );
  check(
    'typecheck with engine: the summary counts five packages of tests and five of types',
    /\n {2}engine vitest: 10 passed, 0 failed across 5 packages\n/.test(`\n${summaryOf(r)}`) && /\n {2}engine types: {2}0 errors across 5 packages\n/.test(`\n${summaryOf(r)}`),
    summaryOf(r),
  );
}
const TSC_ERRORS = {
  'chains-utxo': {
    exit: 2,
    lines: [
      "packages/chains-utxo/test/a.test.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      "packages/chains-utxo/test/a.test.ts(9,1): error TS2345: Argument of type 'undefined' is not assignable to parameter of type 'string'.",
      "  Type 'undefined' is not assignable to type 'string'.",
      "packages/chains-utxo/test/b.test.ts(1,10): error TS2305: Module '\"x\"' has no exported member 'y'.",
    ],
  },
  prices: { exit: 1, lines: ["error TS5058: The specified path does not exist: 'packages/prices/tsconfig.test.json'."] },
  core: { exit: 1, lines: ['Something went wrong inside the compiler.'] },
  'chains-solana': { exit: 0, lines: ["packages/chains-solana/test/c.test.ts(2,2): error TS2304: Cannot find name 'z'."] },
};
{
  tscScript = TSC_ERRORS;
  const serialTsc = runner('--only', 'typecheck');
  const parallelTsc = runner('--only', 'typecheck', '--jobs', '3');
  check('typecheck: a package with errors fails the run', serialTsc.code === 1, serialTsc.output);
  check(
    'typecheck: the line of a package with errors names their number and the number of files, not the message\'s second line',
    /\sFAIL {2}3 error\(s\) in 2 file\(s\); exit code 2 {2}\(/.test(tscLine(serialTsc, 'chains-utxo')),
    tscLine(serialTsc, 'chains-utxo'),
  );
  check('typecheck: an error of the configuration itself is counted', /\sFAIL {2}1 error\(s\) in 1 file\(s\); exit code 1 {2}\(/.test(tscLine(serialTsc, 'prices')), tscLine(serialTsc, 'prices'));
  check('typecheck: an exit code without an error line fails, and says so', /\sFAIL {2}0 errors; exit code 1; tsc printed no error line {2}\(/.test(tscLine(serialTsc, 'core')), tscLine(serialTsc, 'core'));
  check('typecheck: an error line fails the step although the compiler exited with 0', /\sFAIL {2}1 error\(s\) in 1 file\(s\) {2}\(/.test(tscLine(serialTsc, 'chains-solana')), tscLine(serialTsc, 'chains-solana'));
  check('typecheck: a package without errors still passes', /\sPASS {2}0 errors {2}\(/.test(tscLine(serialTsc, 'chains-evm')), tscLine(serialTsc, 'chains-evm'));
  check(
    'typecheck: the failing package\'s error lines follow its line',
    normal(serialTsc).includes(`        | ${TSC_ERRORS['chains-utxo'].lines[0]}\n        | ${TSC_ERRORS['chains-utxo'].lines[1]}`),
    normal(serialTsc),
  );
  check(
    'typecheck: the summary names each failing package with its errors, or with what stopped it',
    /\n {2}engine types: {2}5 errors across 5 packages \(core: 0 errors; exit code 1; tsc printed no error line; chains-utxo 3; chains-solana 1; prices 1\)\n/.test(`\n${summaryOf(serialTsc)}`),
    summaryOf(serialTsc),
  );
  check(
    'typecheck: the FAILED list names the steps of the four failing packages',
    ['core', 'chains-utxo', 'chains-solana', 'prices'].every((p) => new RegExp(`\\n {2}- ${TSC_STEP(p).replace(/[()]/g, '\\$&')}: `).test(serialTsc.output)) && !serialTsc.output.includes(`  - ${TSC_STEP('chains-evm')}`),
    serialTsc.output.split('FAILED:')[1],
  );
  check('typecheck: three jobs print what one job prints, with the same exit code', parallelTsc.code === serialTsc.code && normal(parallelTsc) === normal(serialTsc), `--- one job ---\n${normal(serialTsc)}\n--- three jobs ---\n${normal(parallelTsc)}`);
  tscScript = {};
}

// Each real package's tsconfig.test.json, as the real compiler reads it: every
// TypeScript file of the package's src and test folders is in it, it emits
// nothing, and its other compiler options are those of the package's
// tsconfig.json, which the build uses (rootDir apart, which has to take in the
// test folder).
const REAL_TSC = path.join(REAL_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const tsFilesUnder = (dir) =>
  !fs.existsSync(dir)
    ? []
    : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsFilesUnder(path.join(dir, e.name)) : /\.(ts|tsx|mts|cts)$/.test(e.name) ? [path.join(dir, e.name)] : []));
const realTsc = (...args) => spawnSync(process.execPath, [REAL_TSC, ...args], { cwd: REAL_ROOT, encoding: 'utf8' });
for (const pkg of PACKAGES) {
  const config = path.join('packages', pkg, 'tsconfig.test.json');
  const listed = realTsc('-p', config, '--listFilesOnly');
  const inConfig = new Set(listed.stdout.split('\n').filter(Boolean).map((f) => path.relative(REAL_ROOT, f)));
  const onDisk = ['src', 'test'].flatMap((d) => tsFilesUnder(path.join(REAL_ROOT, 'packages', pkg, d))).map((f) => path.relative(REAL_ROOT, f));
  const missing = onDisk.filter((f) => !inConfig.has(f));
  const tests = onDisk.filter((f) => f.startsWith(path.join('packages', pkg, 'test') + path.sep));
  check(
    `tsconfig.test.json of ${pkg}: every TypeScript file of src and test is checked`,
    listed.status === 0 && tests.length > 0 && missing.length === 0,
    `${listed.stderr}${listed.status !== 0 ? listed.stdout : ''}test files: ${tests.length}; not in the config: ${missing.join(', ') || 'none'}`,
  );
  const shown = (file) => {
    const r = realTsc('-p', file, '--showConfig');
    try {
      return JSON.parse(r.stdout).compilerOptions ?? null;
    } catch {
      return null;
    }
  };
  const test = shown(config);
  const build = shown(path.join('packages', pkg, 'tsconfig.json'));
  const without = (o) => JSON.stringify(Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => k !== 'noEmit' && k !== 'rootDir').sort(([a], [b]) => a.localeCompare(b))));
  check(
    `tsconfig.test.json of ${pkg}: noEmit, and the compiler options of the package's tsconfig.json otherwise`,
    test !== null && build !== null && test.noEmit === true && build.noEmit !== true && without(test) === without(build),
    `test: ${JSON.stringify(test)}\nbuild: ${JSON.stringify(build)}`,
  );
}

// RUN_ALONE may only name suites or groups.
write('scripts/ci/suites.mjs', REGISTRY({ ...ALONE, 'check-nothing.mjs': 'not a suite' }));
const badAlone = runner('--suite', 'one');
check('RUN_ALONE naming something that is neither a suite nor a group stops the runner', badAlone.code === 2 && /RUN_ALONE what is neither a suite nor a group: check-nothing\.mjs/.test(badAlone.output), badAlone.output);
write('scripts/ci/suites.mjs', REGISTRY(ALONE));

fs.rmSync(ROOT, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
