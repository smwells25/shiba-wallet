#!/usr/bin/env node
// One command for every automated check in the repository: the engine build
// and its vitest suites, every app and repository suite, the app's lint, the
// type check of each engine package's sources together with its tests and of
// the app, and an Android bundle export as a smoke test. Used by
// `npm test` at the repository root and by .github/workflows/ci.yml.
//
// Usage (from anywhere; paths are resolved from this file):
//
//   node scripts/ci/run.mjs [--mode offline|live] [--only <groups>]
//                           [--suite <name>]... [--jobs <n>]
//                           [--skip-bundle] [--verbose] [--logs-dir <dir>]
//
//   --mode offline  (default) No network and no local secrets: test processes
//                   are started with scripts/ci/offline-guard.mjs preloaded,
//                   which refuses every non-loopback connection and hides the
//                   git-ignored .dev-wallet directory. Live-only suites are
//                   skipped and listed as such. This is what CI runs.
//   --mode live     For a developer machine: also runs the live-only suites,
//                   passes --live to the suites that support it, and leaves
//                   .dev-wallet visible so keyed live sections run.
//   --only          Comma-separated subset of: engine, app, repo, lint,
//                   typecheck, bundle. The engine build always runs first
//                   because every app and repo step consumes the built packages.
//                   The typecheck group checks each engine package's sources
//                   and tests (its tsconfig.test.json) and the app.
//   --suite         Run only the named app or repository suite, after the
//                   engine build and under the same offline guard as in a
//                   whole run. Repeatable. The name is the one in
//                   scripts/ci/suites.mjs, with or without `check-` and
//                   `.mjs` (a repository suite also by its file name alone;
//                   a name that is one suite's whole key means that suite);
//                   an unknown or ambiguous name stops the runner. Not
//                   together with --only.
//   --jobs          Run up to this many steps at a time (default 1). The
//                   printed result does not depend on it: every step's line
//                   appears in the order of the plan, the tail of a failing
//                   step's output follows its line in one piece, the totals
//                   and the exit code are the same, and every step keeps its
//                   own time limit. Steps that scripts/ci/suites.mjs lists in
//                   RUN_ALONE run afterwards, with nothing beside them.
//   --skip-bundle   Skip the `expo export` smoke test (same as setting
//                   SHIBA_CI_SKIP_BUNDLE=1).
//   --verbose       Show every step's whole output instead of only the tail
//                   of a failing step: streamed as it comes with one job, and
//                   after the step's line with more than one.
//   --logs-dir      Where to keep each step's full output (default: a fresh
//                   directory under the OS temp directory).
//   Environment: SHIBA_CI_MODE, SHIBA_CI_SKIP_BUNDLE, SHIBA_CI_TIMEOUT_SCALE.
//
// A step fails when its process exits non-zero, times out, or prints a
// summary with a non-zero failure count. Suites that are expected to print
// "N passed, M failed" also fail when that line is missing, and in offline
// mode a step fails when it attempted any network connection. Every step has a
// timeout, and a timed-out step's whole process group is killed, so the
// runner cannot hang.
//
// The runner imports nothing from the code under test; it only starts
// processes and reads their output. It has no dependencies beyond Node.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_SCRIPTS, REPO_SCRIPTS, RUN_ALONE } from './suites.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = path.join(ROOT, 'app');
const GUARD = path.join(ROOT, 'scripts', 'ci', 'offline-guard.mjs');
const ENGINE_PACKAGES = ['core', 'chains-evm', 'chains-utxo', 'chains-solana', 'prices'];
// The TypeScript compiler that `npm run build` uses (the workspaces' own, at
// the repository root), started directly with this script's Node.
const TSC = path.join('node_modules', 'typescript', 'bin', 'tsc');
const GROUPS = ['engine', 'app', 'repo', 'lint', 'typecheck', 'bundle'];

// Per-step timeouts, each counted from the moment that step's process starts.
// They are generous (the slowest app or repository suite takes about half a
// minute on a developer machine); SHIBA_CI_TIMEOUT_SCALE multiplies all of
// them, e.g. 2 for a slow machine.
const MINUTE = 60_000;
const SCALE = Number(process.env.SHIBA_CI_TIMEOUT_SCALE || '1') > 0 ? Number(process.env.SHIBA_CI_TIMEOUT_SCALE || '1') : 1;
const TIMEOUTS = Object.fromEntries(
  Object.entries({
    build: 10 * MINUTE,
    vitest: 10 * MINUTE,
    suite: 5 * MINUTE,
    lint: 10 * MINUTE,
    typecheck: 10 * MINUTE,
    bundle: 20 * MINUTE,
  }).map(([k, v]) => [k, Math.max(1_000, Math.round(v * SCALE))]),
);

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = {
    mode: process.env.SHIBA_CI_MODE || 'offline',
    only: null,
    skipBundle: /^(1|true|yes)$/i.test(process.env.SHIBA_CI_SKIP_BUNDLE || ''),
    verbose: false,
    logsDir: null,
    suites: [],
    jobs: 1,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined) usage(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === '--mode') options.mode = value();
    else if (arg.startsWith('--mode=')) options.mode = arg.slice(7);
    else if (arg === '--only') options.only = value().split(',');
    else if (arg.startsWith('--only=')) options.only = arg.slice(7).split(',');
    else if (arg === '--suite') options.suites.push(value());
    else if (arg.startsWith('--suite=')) options.suites.push(arg.slice(8));
    else if (arg === '--jobs') options.jobs = jobsValue(value());
    else if (arg.startsWith('--jobs=')) options.jobs = jobsValue(arg.slice(7));
    else if (arg === '--skip-bundle') options.skipBundle = true;
    else if (arg === '--verbose') options.verbose = true;
    else if (arg === '--logs-dir') options.logsDir = value();
    else if (arg === '--help' || arg === '-h') usage(null);
    else usage(`unknown argument ${arg}`);
  }
  if (options.mode !== 'offline' && options.mode !== 'live') usage(`--mode must be offline or live, got ${options.mode}`);
  if (options.only) {
    options.only = options.only.map((g) => g.trim()).filter(Boolean);
    for (const g of options.only) if (!GROUPS.includes(g)) usage(`unknown group ${g} (groups: ${GROUPS.join(', ')})`);
  }
  if (options.suites.length > 0 && options.only) usage('--suite and --only cannot be used together');
  options.suites = resolveSuites(options.suites);
  return options;
}

function jobsValue(text) {
  if (!/^[1-9][0-9]?$/.test(text)) usage(`--jobs must be a whole number from 1 to 99, got ${text}`);
  return Number(text);
}

// A suite's names: the registry key, and that key without `.mjs`, without a
// leading `check-`, or both; a repository suite also by its file name alone.
// When a name fits two suites, the one whose whole key it is wins; otherwise
// the name is ambiguous.
function suiteNames(key) {
  const file = key.split('/').pop();
  const bare = file.replace(/\.mjs$/, '');
  const names = new Set([key, key.replace(/\.mjs$/, ''), file, bare, bare.replace(/^check-/, '')]);
  return [...names];
}

// Turns the --suite names into registry keys ({ group, key }). An unknown,
// ambiguous or helper name stops the runner with exit code 2.
function resolveSuites(names) {
  if (names.length === 0) return null;
  const all = [
    ...Object.entries(APP_SCRIPTS).map(([key, info]) => ({ group: 'app', key, info })),
    ...Object.entries(REPO_SCRIPTS).map(([key, info]) => ({ group: 'repo', key, info })),
  ];
  const chosen = new Set();
  for (const name of names) {
    let matches = all.filter((s) => suiteNames(s.key).includes(name));
    // A name that is a whole registry key (with or without `.mjs`) means that suite.
    const whole = matches.filter((s) => s.key === name || s.key.replace(/\.mjs$/, '') === name);
    if (whole.length === 1) matches = whole;
    if (matches.length === 0) usage(`unknown suite ${name} (see scripts/ci/suites.mjs)`);
    if (matches.length > 1) usage(`suite name ${name} is ambiguous: ${matches.map((m) => m.key).join(', ')}; give the whole name`);
    if (matches[0].info.kind === 'helper') usage(`${matches[0].key} is a helper module, not a suite`);
    chosen.add(`${matches[0].group}:${matches[0].key}`);
  }
  return chosen;
}

function usage(error) {
  const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n');
  const text = lines.slice(lines.indexOf('// Usage (from anywhere; paths are resolved from this file):'), lines.indexOf('// A step fails when its process exits non-zero, times out, or prints a') - 1).map((l) => l.replace(/^\/\/ ?/, ''));
  if (error) console.error(`error: ${error}\n`);
  console.error(text.join('\n'));
  process.exit(error ? 2 : 0);
}

// ---------------------------------------------------------------------------
// Process execution with a hard timeout
// ---------------------------------------------------------------------------

const NODE_BIN_DIR = path.dirname(process.execPath);

// Use the npm/npx that ship with the Node running this script, and put that
// Node first on PATH for children, so a machine whose default `node` is older
// still runs every step on the same Node version.
function tool(name) {
  const candidate = path.join(NODE_BIN_DIR, name);
  return fs.existsSync(candidate) ? candidate : name;
}

function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function runProcess({ command, args, cwd, env, timeoutMs, logFile, verbose }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const log = fs.createWriteStream(logFile);
    log.write(`$ (cd ${path.relative(ROOT, cwd) || '.'} && ${[command, ...args].join(' ')})\n\n`);
    let output = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      log.end();
      resolve({ code: null, signal: null, output: String(error), timedOut: false, ms: 0, spawnError: true });
      return;
    }
    const onData = (chunk) => {
      const text = chunk.toString();
      output += text;
      log.write(text);
      if (verbose) process.stdout.write(text);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    const killGroup = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          // Already gone.
        }
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup('SIGTERM');
      setTimeout(() => killGroup('SIGKILL'), 5_000).unref();
    }, timeoutMs);

    child.on('error', (error) => {
      output += `\n${String(error)}\n`;
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      // Make sure nothing the step started outlives it (e.g. a Metro worker).
      killGroup('SIGKILL');
      log.end();
      resolve({ code, signal, output: stripAnsi(output), timedOut, ms: Date.now() - started });
    });
  });
}

// ---------------------------------------------------------------------------
// Output parsers
// ---------------------------------------------------------------------------

// App suites print "N passed, M failed", sometimes prefixed with the suite
// name ("check-wc: 197 passed, 0 failed"). The last such line is the
// summary; any line with M > 0 fails the step even if the exit code was 0.
function parseSuiteCounts(output) {
  const matches = [...output.matchAll(/(\d+) passed, (\d+) failed/g)];
  if (matches.length === 0) return null;
  const last = matches[matches.length - 1];
  const anyFailed = matches.some((m) => Number(m[2]) > 0);
  return { passed: Number(last[1]), failed: Number(last[2]), anyFailed };
}

// Vitest prints e.g. "      Tests  359 passed (359)" or
// "      Tests  1 failed | 358 passed (359)".
function parseVitest(output) {
  const line = output.split('\n').find((l) => /^\s*Tests\s+\d/.test(l));
  if (!line) return null;
  const count = (word) => {
    const m = line.match(new RegExp(`(\\d+) ${word}`));
    return m ? Number(m[1]) : 0;
  };
  const total = line.match(/\((\d+)\)/);
  return {
    passed: count('passed'),
    failed: count('failed'),
    skipped: count('skipped') + count('todo'),
    total: total ? Number(total[1]) : null,
  };
}

// tsc, with --pretty false, prints each error on a line of its own:
// "packages/core/test/x.test.ts(12,5): error TS2345: ...", or, for an error
// of the configuration itself, "error TS5058: ...". The lines that continue a
// message are indented and are not counted.
function parseTsc(output) {
  const errors = output.split('\n').filter((l) => /^error TS\d+: /.test(l) || /^\S.*\(\d+,\d+\): error TS\d+: /.test(l));
  const files = new Set(errors.map((l) => l.match(/^(\S.*)\(\d+,\d+\): error TS/)?.[1] ?? '(configuration)'));
  return { errors: errors.length, files: files.size };
}

// ESLint's stylish formatter ends with "✖ N problems (E errors, W warnings)"
// when there is anything to report and prints nothing otherwise.
function parseEslint(output) {
  const m = output.match(/(\d+) problems? \((\d+) errors?, (\d+) warnings?\)/);
  if (!m) return { problems: 0, errors: 0, warnings: 0 };
  return { problems: Number(m[1]), errors: Number(m[2]), warnings: Number(m[3]) };
}

function readGuardLog(file) {
  const counts = { network: 0, 'dev-wallet-hidden': 0, hosts: new Set() };
  if (!fs.existsSync(file)) return counts;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line);
      counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
      if (entry.kind === 'network') counts.hosts.add(entry.target);
    } catch {
      // A torn line from a killed process; ignore it.
    }
  }
  return counts;
}

function directorySize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? directorySize(full) : fs.statSync(full).size;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

function checkSuiteTable() {
  const present = fs.readdirSync(path.join(APP, 'scripts')).filter((f) => f.endsWith('.mjs'));
  const unclassified = present.filter((f) => !(f in APP_SCRIPTS));
  const missing = Object.keys(APP_SCRIPTS).filter((f) => !present.includes(f));
  if (unclassified.length || missing.length) {
    if (unclassified.length) console.error(`Unclassified app scripts (add them to scripts/ci/suites.mjs): ${unclassified.join(', ')}`);
    if (missing.length) console.error(`scripts/ci/suites.mjs lists scripts that do not exist: ${missing.join(', ')}`);
    process.exit(2);
  }
  const unknownAlone = Object.keys(RUN_ALONE).filter((k) => !Object.hasOwn(APP_SCRIPTS, k) && !Object.hasOwn(REPO_SCRIPTS, k) && !GROUPS.includes(k));
  if (unknownAlone.length) {
    console.error(`scripts/ci/suites.mjs lists in RUN_ALONE what is neither a suite nor a group: ${unknownAlone.join(', ')}`);
    process.exit(2);
  }
  const absent = Object.keys(REPO_SCRIPTS).filter((f) => !fs.existsSync(path.join(ROOT, f)));
  const unknownKind = Object.entries(REPO_SCRIPTS).filter(([, info]) => !['offline', 'live'].includes(info.kind) || info.summary !== 'counts');
  if (absent.length || unknownKind.length) {
    if (absent.length) console.error(`scripts/ci/suites.mjs lists repository suites that do not exist: ${absent.join(', ')}`);
    if (unknownKind.length) console.error(`Repository suites must be kind offline or live with summary counts: ${unknownKind.map(([f]) => f).join(', ')}`);
    process.exit(2);
  }
}

function buildPlan(options) {
  const want = (group) => (options.suites ? group === 'app' || group === 'repo' : options.only === null || options.only.includes(group));
  const wantSuite = (group, key) => options.suites === null || options.suites.has(`${group}:${key}`);
  const offline = options.mode === 'offline';
  const steps = [];

  steps.push({
    name: 'engine: build (all five packages)',
    group: 'build',
    command: tool('npm'),
    args: ['run', 'build'],
    cwd: ROOT,
    timeoutMs: TIMEOUTS.build,
    parse: 'exit',
    prerequisite: true,
  });

  if (want('engine')) {
    for (const pkg of ENGINE_PACKAGES) {
      steps.push({
        name: `engine: vitest ${pkg}`,
        group: 'engine',
        command: tool('npm'),
        args: ['run', 'test', '-w', `@shiba-wallet/${pkg}`],
        cwd: ROOT,
        timeoutMs: TIMEOUTS.vitest,
        parse: 'vitest',
        guarded: offline,
      });
    }
  }

  if (want('app')) {
    for (const [file, info] of Object.entries(APP_SCRIPTS)) {
      if (info.kind === 'helper' || !wantSuite('app', file)) continue;
      const name = `app: ${file.replace(/\.mjs$/, '')}`;
      if (info.kind === 'live' && offline) {
        steps.push({ name, group: 'app', skip: 'live-only suite (run with --mode live)' });
        continue;
      }
      const args = [path.join('scripts', file)];
      if (info.kind === 'flag-live' && !offline) args.push('--live');
      steps.push({
        name: info.kind === 'flag-live' && !offline ? `${name} --live` : name,
        group: 'app',
        command: process.execPath,
        args,
        cwd: APP,
        timeoutMs: TIMEOUTS.suite,
        parse: info.summary === 'counts' ? 'counts' : 'exit',
        guarded: offline,
        alone: Object.hasOwn(RUN_ALONE, file) ? RUN_ALONE[file] : null,
      });
    }
  }

  if (want('repo')) {
    for (const [file, info] of Object.entries(REPO_SCRIPTS)) {
      if (!wantSuite('repo', file)) continue;
      const name = `repo: ${file.replace(/\.mjs$/, '')}`;
      if (info.kind === 'live' && offline) {
        steps.push({ name, group: 'repo', skip: 'live-only suite (run with --mode live)' });
        continue;
      }
      steps.push({
        name,
        group: 'repo',
        command: process.execPath,
        args: [file],
        cwd: ROOT,
        timeoutMs: TIMEOUTS.suite,
        parse: 'counts',
        guarded: offline,
        alone: Object.hasOwn(RUN_ALONE, file) ? RUN_ALONE[file] : null,
      });
    }
  }

  if (want('lint')) {
    steps.push({
      name: 'app: expo lint (zero warnings allowed)',
      group: 'lint',
      command: tool('npx'),
      args: ['expo', 'lint', '--max-warnings', '0'],
      cwd: APP,
      timeoutMs: TIMEOUTS.lint,
      parse: 'eslint',
    });
  }

  if (want('typecheck')) {
    // Each engine package's sources and tests together, under the build's
    // compiler options (packages/<name>/tsconfig.test.json extends the
    // package's tsconfig.json). Vitest strips types without checking them,
    // and the build's tsconfig.json includes src only. --noEmit is given here
    // as well as in the file, so that nothing is ever written into dist.
    for (const pkg of ENGINE_PACKAGES) {
      steps.push({
        name: `engine: tsc --noEmit ${pkg} (src and test)`,
        group: 'typecheck',
        command: process.execPath,
        args: [TSC, '-p', path.join('packages', pkg, 'tsconfig.test.json'), '--noEmit', '--pretty', 'false'],
        cwd: ROOT,
        timeoutMs: TIMEOUTS.typecheck,
        parse: 'tsc',
        package: pkg,
      });
    }
    steps.push({
      name: 'app: tsc --noEmit',
      group: 'typecheck',
      command: tool('npx'),
      args: ['tsc', '--noEmit'],
      cwd: APP,
      timeoutMs: TIMEOUTS.typecheck,
      parse: 'exit',
    });
  }

  if (want('bundle')) {
    const name = 'app: expo export --platform android (bundle smoke test)';
    if (options.skipBundle) {
      steps.push({ name, group: 'bundle', skip: 'skipped by --skip-bundle / SHIBA_CI_SKIP_BUNDLE' });
    } else {
      steps.push({
        name,
        group: 'bundle',
        command: tool('npx'),
        // The output directory is created just before the step runs.
        args: ['expo', 'export', '--platform', 'android', '--output-dir'],
        cwd: APP,
        timeoutMs: TIMEOUTS.bundle,
        parse: 'bundle',
        extraEnv: offline ? { EXPO_OFFLINE: '1' } : {},
      });
    }
  }
  for (const step of steps) if (!('alone' in step)) step.alone = Object.hasOwn(RUN_ALONE, step.group) ? RUN_ALONE[step.group] : null;
  return steps;
}

// ---------------------------------------------------------------------------
// Evaluate one finished step
// ---------------------------------------------------------------------------

function evaluate(step, result, guardCounts) {
  const notes = [];
  let ok = result.code === 0 && !result.timedOut;
  let detail = '';

  if (result.timedOut) notes.push(`timed out after ${Math.round(step.timeoutMs / 1000)} s (process group killed)`);
  else if (result.code !== 0) notes.push(`exit code ${result.code ?? `signal ${result.signal}`}`);

  if (step.parse === 'counts') {
    const counts = parseSuiteCounts(result.output);
    if (!counts) {
      ok = false;
      notes.push('no "N passed, M failed" summary line');
    } else {
      detail = `${counts.passed} passed, ${counts.failed} failed`;
      if (counts.anyFailed) ok = false;
      step.counts = counts;
    }
  } else if (step.parse === 'vitest') {
    const counts = parseVitest(result.output);
    if (!counts) {
      ok = false;
      notes.push('no vitest "Tests" summary line');
    } else {
      detail = `${counts.passed} passed, ${counts.failed} failed${counts.skipped ? `, ${counts.skipped} skipped` : ''}`;
      if (counts.failed > 0 || counts.passed === 0) ok = false;
      step.counts = counts;
    }
  } else if (step.parse === 'tsc') {
    const counts = parseTsc(result.output);
    detail = counts.errors === 0 ? '0 errors' : `${counts.errors} error(s) in ${counts.files} file(s)`;
    if (counts.errors > 0) ok = false;
    else if (!ok && !result.timedOut) notes.push('tsc printed no error line');
    step.counts = { errors: counts.errors };
  } else if (step.parse === 'eslint') {
    const counts = parseEslint(result.output);
    detail = `${counts.errors} errors, ${counts.warnings} warnings`;
    if (counts.problems > 0) ok = false;
  } else if (step.parse === 'bundle') {
    if (ok) {
      const jsDir = path.join(step.outDir, '_expo', 'static', 'js', 'android');
      const files = fs.existsSync(jsDir) ? fs.readdirSync(jsDir).filter((f) => f.endsWith('.hbc') || f.endsWith('.js')) : [];
      if (files.length === 0) {
        ok = false;
        notes.push('export finished but produced no Android bundle');
      } else {
        const bytes = files.reduce((sum, f) => sum + fs.statSync(path.join(jsDir, f)).size, 0);
        const modules = result.output.match(/Android Bundled \d+ms .*?\((\d+) modules\)/);
        detail = `${files.length} bundle file(s), ${(bytes / 1024 / 1024).toFixed(1)} MB${modules ? `, ${modules[1]} modules` : ''}; export dir ${(directorySize(step.outDir) / 1024 / 1024).toFixed(1)} MB`;
      }
    }
    fs.rmSync(step.outDir, { recursive: true, force: true });
  }

  if (guardCounts) {
    // Offline steps must not even try the network: a suite that swallows the
    // refusal would otherwise pass while depending on a live endpoint.
    if (guardCounts.network > 0) {
      ok = false;
      notes.push(`offline guard blocked ${guardCounts.network} network attempt(s): ${[...guardCounts.hosts].join(', ')}`);
    }
    if (guardCounts['dev-wallet-hidden'] > 0) notes.push(`offline guard hid .dev-wallet ${guardCounts['dev-wallet-hidden']} time(s)`);
  }
  return { ok, detail, notes };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const options = parseArgs(process.argv.slice(2));
checkSuiteTable();

const logsDir = options.logsDir
  ? path.resolve(options.logsDir)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'shiba-ci-logs-'));
fs.mkdirSync(logsDir, { recursive: true });

const steps = buildPlan(options);
const total = steps.length;
const width = Math.max(...steps.map((s) => s.name.length)) + 2;
const fmtSeconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

console.log(`Shiba Wallet CI runner — mode: ${options.mode.toUpperCase()}, Node ${process.version}`);
console.log(`Repository: ${ROOT}`);
console.log(`Step logs:  ${logsDir}`);
if (options.mode === 'offline') {
  console.log('Offline guard: network (non-loopback) and .dev-wallet are blocked for engine tests, app suites and repo suites.');
}
console.log('');

const baseEnv = {
  ...process.env,
  PATH: `${NODE_BIN_DIR}${path.delimiter}${process.env.PATH ?? ''}`,
  FORCE_COLOR: '0',
  NO_COLOR: '1',
  CI: process.env.CI ?? '1',
  EXPO_NO_TELEMETRY: '1',
};
delete baseEnv.SHIBA_CI_GUARD_LOG;

const runStarted = Date.now();
let prerequisiteFailed = false;
// With one job, --verbose streams each step's output as it comes; with more,
// the output of steps running together would interleave, so it is shown
// whole after the step's line instead.
const stream = options.verbose && options.jobs === 1;

// Runs one step (or skips it) and answers the lines to print for it and its
// entry in the results. Nothing is printed here, except the streamed output
// of --verbose with one job.
async function runStep(index) {
  const step = steps[index];
  const label = `[${String(index + 1).padStart(2)}/${total}] ${step.name}`.padEnd(width + 8, ' ');

  if (step.skip) return { lines: [`${label} SKIP  ${step.skip}`], entry: { step, status: 'SKIP', detail: step.skip, ms: 0 } };
  if (prerequisiteFailed) return { lines: [`${label} SKIP  engine build failed`], entry: { step, status: 'FAIL', detail: 'not run: engine build failed', ms: 0 } };

  const slug = `${String(index + 1).padStart(2, '0')}-${step.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}`;
  const logFile = path.join(logsDir, `${slug}.log`);
  const env = { ...baseEnv, ...(step.extraEnv ?? {}) };
  let guardLog = null;
  if (step.guarded) {
    guardLog = path.join(logsDir, `${slug}.guard.jsonl`);
    env.SHIBA_CI_GUARD_LOG = guardLog;
    env.NODE_OPTIONS = `${env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ` : ''}--import=${GUARD}`;
  }

  if (step.parse === 'bundle') {
    step.outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiba-ci-export-'));
    step.args = [...step.args, step.outDir];
  }

  if (stream) console.log(`${label} ...`);
  const result = await runProcess({
    command: step.command,
    args: step.args,
    cwd: step.cwd,
    env,
    timeoutMs: step.timeoutMs,
    logFile,
    verbose: stream,
  });
  const verdict = evaluate(step, result, guardLog ? readGuardLog(guardLog) : null);
  const status = verdict.ok ? 'PASS' : 'FAIL';
  const parts = [verdict.detail, ...verdict.notes].filter(Boolean).join('; ');
  const lines = [`${label} ${status}  ${parts}${parts ? '  ' : ''}(${fmtSeconds(result.ms)})`];
  if (options.verbose && !stream) {
    lines.push(`        --- output of ${logFile} ---`);
    for (const line of result.output.trimEnd().split('\n')) lines.push(`        | ${line}`);
    lines.push('        ---');
  }
  if (!verdict.ok) {
    const tail = result.output.trimEnd().split('\n').slice(-60);
    lines.push(`        --- last ${tail.length} lines of ${logFile} ---`);
    for (const line of tail) lines.push(`        | ${line}`);
    lines.push('        ---');
    if (step.prerequisite) prerequisiteFailed = true;
  }
  return { lines, entry: { step, status, detail: parts, ms: result.ms } };
}

// Every step's lines are printed in the order of the plan, whatever order
// the steps finish in: a finished step's lines wait for those before it.
const results = new Array(steps.length);
const finished = new Array(steps.length);
let nextToPrint = 0;
async function complete(index) {
  const { lines, entry } = await runStep(index);
  results[index] = entry;
  finished[index] = lines;
  while (nextToPrint < steps.length && finished[nextToPrint] !== undefined) {
    for (const line of finished[nextToPrint]) console.log(line);
    nextToPrint += 1;
  }
}

// The engine build comes first, by itself: every other step uses its output.
const first = steps.map((s, i) => i).filter((i) => steps[i].prerequisite);
const rest = steps.map((s, i) => i).filter((i) => !steps[i].prerequisite);
for (const index of first) await complete(index);
if (options.jobs === 1) {
  for (const index of rest) await complete(index);
} else {
  // Up to --jobs steps at a time; the long steps (bundle, lint, typecheck,
  // the engine's tests) are started first. Steps listed in RUN_ALONE run
  // afterwards, one at a time, with nothing beside them.
  const LONG_FIRST = ['bundle', 'lint', 'typecheck', 'engine'];
  const rank = (i) => (LONG_FIRST.includes(steps[i].group) ? LONG_FIRST.indexOf(steps[i].group) : LONG_FIRST.length);
  const together = rest.filter((i) => !steps[i].alone).sort((a, b) => rank(a) - rank(b) || a - b);
  const alone = rest.filter((i) => steps[i].alone);
  let next = 0;
  const lane = async () => {
    while (next < together.length) {
      const index = together[next];
      next += 1;
      await complete(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.jobs, together.length) }, lane));
  for (const index of alone) await complete(index);
}

// Summary
const failed = results.filter((r) => r.status === 'FAIL');
const skipped = results.filter((r) => r.status === 'SKIP');
const sum = (group, key) =>
  results.filter((r) => r.step.group === group && r.step.counts).reduce((acc, r) => acc + (r.step.counts[key] ?? 0), 0);

console.log('');
console.log('Summary');
const ran = (group) => results.filter((r) => r.step.group === group && r.status !== 'SKIP').length;
if (ran('engine') > 0) {
  console.log(`  engine vitest: ${sum('engine', 'passed')} passed, ${sum('engine', 'failed')} failed across ${ran('engine')} packages`);
}
if (results.some((r) => r.step.group === 'app')) console.log(
  `  app suites:    ${sum('app', 'passed')} passed, ${sum('app', 'failed')} failed across ${ran('app')} suites` +
    `${skipped.some((r) => r.step.group === 'app') ? ` (${skipped.filter((r) => r.step.group === 'app').length} live-only skipped)` : ''}`,
);
if (results.some((r) => r.step.group === 'repo')) {
  console.log(`  repo suites:   ${sum('repo', 'passed')} passed, ${sum('repo', 'failed')} failed across ${ran('repo')} suites`);
}
const typed = results.filter((r) => r.step.parse === 'tsc' && r.status !== 'SKIP');
if (typed.length > 0) {
  // Each package that failed is named, with its number of errors, or with
  // what stopped it when it printed no error (a time limit, a crash, the
  // engine build).
  const named = typed
    .filter((r) => r.status === 'FAIL')
    .map((r) => (r.step.counts?.errors ? `${r.step.package} ${r.step.counts.errors}` : `${r.step.package}: ${r.detail || 'failed'}`));
  console.log(`  engine types:  ${typed.reduce((acc, r) => acc + (r.step.counts?.errors ?? 0), 0)} errors across ${typed.length} packages${named.length ? ` (${named.join('; ')})` : ''}`);
}
console.log(`  steps:         ${results.length - failed.length - skipped.length} passed, ${failed.length} failed, ${skipped.length} skipped`);
console.log(`  wall time:     ${fmtSeconds(Date.now() - runStarted)}`);
console.log(`  logs:          ${logsDir}`);
if (failed.length > 0) {
  console.log('');
  console.log('FAILED:');
  for (const r of failed) console.log(`  - ${r.step.name}: ${r.detail}`);
  process.exit(1);
}
console.log('');
console.log('ALL GREEN');
