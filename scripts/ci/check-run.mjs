#!/usr/bin/env node
/**
 * Checks of the CI runner's choice of suites and its parallel mode
 * (scripts/ci/run.mjs, the options --suite and --jobs).
 *
 * The real runner and offline guard are copied into a stand-in repository
 * made in a temporary folder, beside a stand-in registry (suites.mjs) and
 * stand-in suites that only sleep, print counts and note which other
 * stand-in suites run at the same time. No real suite is run, and nothing
 * outside the temporary folder is read or written. The stand-in runner is
 * started without this process's NODE_OPTIONS, as `npm test` starts it; it
 * loads its own copy of the guard into every suite.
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
 *    own line, and --help prints the usage text with both options.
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
write('package.json', `${JSON.stringify({ name: 'stand-in', private: true, scripts: { build: 'node -e ""' } })}\n`);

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
/** Runs the stand-in runner; answers { code, output, seen: Map(name -> { seen, most }), logs }. */
function runner(...args) {
  runNo += 1;
  const running = path.join(ROOT, `running-${runNo}`);
  const seenDir = path.join(ROOT, `seen-${runNo}`);
  const logs = path.join(ROOT, `logs-${runNo}`);
  fs.mkdirSync(running);
  fs.mkdirSync(seenDir);
  const env = { ...process.env, STAND_IN_RUNNING: running, STAND_IN_SEEN: seenDir, SHIBA_CI_TIMEOUT_SCALE: TIMEOUT_SCALE };
  delete env.NODE_OPTIONS;
  delete env.SHIBA_CI_GUARD_LOG;
  delete env.SHIBA_CI_MODE;
  delete env.SHIBA_CI_SKIP_BUNDLE;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'run.mjs'), '--logs-dir', logs, ...args], { cwd: ROOT, env, encoding: 'utf8' });
  const seen = new Map(fs.readdirSync(seenDir).map((n) => [n, JSON.parse(fs.readFileSync(path.join(seenDir, n), 'utf8'))]));
  return { code: r.status, output: `${r.stdout}${r.stderr}`, seen, logs };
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

// RUN_ALONE may only name suites or groups.
write('scripts/ci/suites.mjs', REGISTRY({ ...ALONE, 'check-nothing.mjs': 'not a suite' }));
const badAlone = runner('--suite', 'one');
check('RUN_ALONE naming something that is neither a suite nor a group stops the runner', badAlone.code === 2 && /RUN_ALONE what is neither a suite nor a group: check-nothing\.mjs/.test(badAlone.output), badAlone.output);
write('scripts/ci/suites.mjs', REGISTRY(ALONE));

fs.rmSync(ROOT, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
